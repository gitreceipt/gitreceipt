import { GITHUB_API_ORIGIN } from '@gitreceipt/protocol';

export type FetchLike = typeof globalThis.fetch;

export interface RateLimitBucket {
  readonly remaining: number | null;
  readonly resetAtMs: number | null;
  readonly limit: number | null;
}

export interface RateLimitState {
  readonly core: RateLimitBucket;
  readonly graphql: RateLimitBucket;
  readonly search: RateLimitBucket;
  readonly lowestRemaining: number | null;
}

export interface GraphQLErrorItem {
  readonly message: string;
  readonly type?: string;
  readonly path?: readonly (string | number)[];
}

export interface GraphQLResponseBody<TData> {
  readonly data?: TData | null;
  readonly errors?: readonly GraphQLErrorItem[];
}

export interface ResolvedContributorAccount {
  readonly userId: number;
  readonly login: string;
  readonly createdAt: string;
  readonly accountType: 'User';
}

export class GitHubApiError extends Error {
  readonly status: number | null;
  readonly endpoint: string;
  readonly retryable: boolean;

  constructor(
    message: string,
    options: {
      readonly status?: number | null;
      readonly endpoint: string;
      readonly retryable?: boolean;
      readonly cause?: unknown;
    },
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'GitHubApiError';
    this.status = options.status ?? null;
    this.endpoint = options.endpoint;
    this.retryable = options.retryable ?? false;
  }
}

export class GitHubGraphQLError extends GitHubApiError {
  readonly graphqlErrors: readonly GraphQLErrorItem[];

  constructor(
    message: string,
    graphqlErrors: readonly GraphQLErrorItem[],
    endpoint = '/graphql',
  ) {
    super(message, { status: 200, endpoint, retryable: false });
    this.name = 'GitHubGraphQLError';
    this.graphqlErrors = graphqlErrors;
  }
}

export interface GitHubClientOptions {
  readonly token: string;
  readonly fetchFn?: FetchLike;
  readonly sleepFn?: (ms: number) => Promise<void>;
  readonly nowFn?: () => number;
  readonly maxRetries?: number;
  readonly baseRetryDelayMs?: number;
  readonly maxRetryDelayMs?: number;
  readonly userAgent?: string;
}

const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_BASE_RETRY_DELAY_MS = 1_000;
const DEFAULT_MAX_RETRY_DELAY_MS = 30_000;
const DEFAULT_USER_AGENT = 'gitreceipt-collector/0.3.0';
const GITHUB_API_VERSION = '2022-11-28';

const ALLOWED_PARTIAL_NODE_ERROR_TYPES = new Set(['NOT_FOUND', 'FORBIDDEN']);

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function parseHeaderInt(headers: Headers, name: string): number | null {
  const raw = headers.get(name);
  if (raw === null) {
    return null;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const value = Number(trimmed);
  return Number.isSafeInteger(value) ? value : null;
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

/**
 * GraphQL partial error policy (IMPLEMENTATION_PLAN §1.3):
 * HTTP 200 responses with top-level `errors` are ONLY accepted when EVERY error has
 * `type` in `['NOT_FOUND', 'FORBIDDEN']` AND `path?.[0] === 'nodes'`.
 */
export function areAllowedPartialNodesErrors(
  errors: readonly GraphQLErrorItem[],
): boolean {
  if (errors.length === 0) {
    return true;
  }
  return errors.every(
    (err) =>
      typeof err.type === 'string' &&
      ALLOWED_PARTIAL_NODE_ERROR_TYPES.has(err.type) &&
      Array.isArray(err.path) &&
      err.path[0] === 'nodes',
  );
}

export class GitHubClient {
  readonly apiOrigin = GITHUB_API_ORIGIN;
  private readonly token: string;
  private readonly fetchFn: FetchLike;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly nowFn: () => number;
  private readonly maxRetries: number;
  private readonly baseRetryDelayMs: number;
  private readonly maxRetryDelayMs: number;
  private readonly userAgent: string;

  private buckets: Record<'core' | 'graphql' | 'search', RateLimitBucket> = {
    core: { remaining: null, resetAtMs: null, limit: null },
    graphql: { remaining: null, resetAtMs: null, limit: null },
    search: { remaining: null, resetAtMs: null, limit: null },
  };

  constructor(options: GitHubClientOptions) {
    if (options.token.trim().length === 0) {
      throw new Error('GitHubClient requires a non-empty token');
    }
    this.token = options.token;
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
    this.sleepFn = options.sleepFn ?? defaultSleep;
    this.nowFn = options.nowFn ?? Date.now;
    this.maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    this.baseRetryDelayMs = options.baseRetryDelayMs ?? DEFAULT_BASE_RETRY_DELAY_MS;
    this.maxRetryDelayMs = options.maxRetryDelayMs ?? DEFAULT_MAX_RETRY_DELAY_MS;
    this.userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
  }

  getRateLimitState(): RateLimitState {
    const candidates = [
      this.buckets.core.remaining,
      this.buckets.graphql.remaining,
      this.buckets.search.remaining,
    ].filter((value): value is number => value !== null);

    return {
      core: { ...this.buckets.core },
      graphql: { ...this.buckets.graphql },
      search: { ...this.buckets.search },
      lowestRemaining: candidates.length > 0 ? Math.min(...candidates) : null,
    };
  }

  isRateLimitLow(threshold: number, resource?: 'core' | 'graphql' | 'search'): boolean {
    if (resource !== undefined) {
      const rem = this.buckets[resource].remaining;
      return rem !== null && rem <= threshold;
    }
    const lowest = this.getRateLimitState().lowestRemaining;
    return lowest !== null && lowest <= threshold;
  }

  private resolveBucketName(path: string, headers: Headers): 'core' | 'graphql' | 'search' {
    const resourceHeader = headers.get('x-ratelimit-resource')?.trim().toLowerCase();
    if (resourceHeader === 'graphql') {
      return 'graphql';
    }
    if (resourceHeader === 'search') {
      return 'search';
    }
    if (resourceHeader === 'core') {
      return 'core';
    }
    if (path === '/graphql' || path.startsWith('/graphql?')) {
      return 'graphql';
    }
    if (path.startsWith('/search/')) {
      return 'search';
    }
    return 'core';
  }

  private recordRateLimitHeaders(path: string, headers: Headers): void {
    const remaining = parseHeaderInt(headers, 'x-ratelimit-remaining');
    const resetSec = parseHeaderInt(headers, 'x-ratelimit-reset');
    const limit = parseHeaderInt(headers, 'x-ratelimit-limit');

    if (remaining === null && resetSec === null && limit === null) {
      return;
    }

    const bucketName = this.resolveBucketName(path, headers);
    const prev = this.buckets[bucketName];
    this.buckets[bucketName] = {
      remaining: remaining ?? prev.remaining,
      resetAtMs: resetSec !== null ? resetSec * 1000 : prev.resetAtMs,
      limit: limit ?? prev.limit,
    };
  }

  private computeRetryDelayMs(attempt: number, headers?: Headers): number {
    if (headers !== undefined) {
      const retryAfterSec = parseHeaderInt(headers, 'retry-after');
      if (retryAfterSec !== null && retryAfterSec >= 0) {
        return Math.min(retryAfterSec * 1000, this.maxRetryDelayMs);
      }
      const remaining = parseHeaderInt(headers, 'x-ratelimit-remaining');
      const resetSec = parseHeaderInt(headers, 'x-ratelimit-reset');
      if (remaining === 0 && resetSec !== null) {
        const untilResetMs = resetSec * 1000 - this.nowFn();
        if (untilResetMs > 0) {
          return Math.min(untilResetMs, this.maxRetryDelayMs);
        }
      }
    }
    const exp = this.baseRetryDelayMs * 2 ** attempt;
    return Math.min(exp, this.maxRetryDelayMs);
  }

  private buildUrl(path: string): string {
    if (!path.startsWith('/')) {
      throw new Error(`GitHubClient path must start with "/", got "${path}"`);
    }
    const url = `${this.apiOrigin}${path}`;
    const parsed = new URL(url);
    if (parsed.origin !== GITHUB_API_ORIGIN) {
      throw new Error(`Refusing non-canonical GitHub API origin: "${parsed.origin}"`);
    }
    return parsed.toString();
  }

  /**
   * Perform an HTTP request to `https://api.github.com<path>` with exponential backoff retries
   * on 429, 5xx, and transient network errors. Returns the final `Response` so callers can
   * classify HTTP status codes explicitly (e.g. 406/404/451/5xx).
   */
  async requestRaw(
    path: string,
    options?: {
      readonly method?: 'GET' | 'POST' | 'PUT';
      readonly accept?: string;
      readonly body?: string;
      readonly contentType?: string;
      readonly maxRetries?: number;
    },
  ): Promise<Response> {
    const url = this.buildUrl(path);
    const method = options?.method ?? 'GET';
    const maxRetries = options?.maxRetries ?? this.maxRetries;

    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.token}`,
      Accept: options?.accept ?? 'application/vnd.github+json',
      'User-Agent': this.userAgent,
      'X-GitHub-Api-Version': GITHUB_API_VERSION,
    };
    if (options?.contentType !== undefined) {
      headers['Content-Type'] = options.contentType;
    }

    let lastNetworkError: unknown = null;

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      let response: Response;
      try {
        response = await this.fetchFn(url, {
          signal: AbortSignal.timeout(30_000),
          method,
          headers,
          ...(options?.body !== undefined ? { body: options.body } : {}),
        });
      } catch (error) {
        lastNetworkError = error;
        if (attempt < maxRetries) {
          await this.sleepFn(this.computeRetryDelayMs(attempt));
          continue;
        }
        throw new GitHubApiError(
          `Network error calling GitHub API ${path} after ${attempt + 1} attempts`,
          { endpoint: path, retryable: true, cause: lastNetworkError },
        );
      }

      this.recordRateLimitHeaders(path, response.headers);

      if (isRetryableStatus(response.status) && attempt < maxRetries) {
        // Cancel unread body before retrying to avoid leaking sockets.
        try {
          await response.body?.cancel();
        } catch {
          // Ignore cancel errors on already-closed or synthetic streams.
        }
        await this.sleepFn(this.computeRetryDelayMs(attempt, response.headers));
        continue;
      }

      return response;
    }

    throw new GitHubApiError(`Exhausted retries calling GitHub API ${path}`, {
      endpoint: path,
      retryable: true,
      cause: lastNetworkError,
    });
  }

  /**
   * Perform a REST JSON request and throw `GitHubApiError` on any non-2xx HTTP status.
   */
  async restJson<T>(path: string): Promise<T> {
    const response = await this.requestRaw(path, {
      method: 'GET',
      accept: 'application/vnd.github+json',
    });

    if (!response.ok) {
      let detail = '';
      try {
        detail = (await response.text()).slice(0, 200);
      } catch {
        // Ignore body read error.
      }
      throw new GitHubApiError(
        `GitHub REST request ${path} failed with HTTP ${response.status}${detail ? `: ${detail}` : ''}`,
        {
          status: response.status,
          endpoint: path,
          retryable: isRetryableStatus(response.status),
        },
      );
    }

    return (await response.json()) as T;
  }

  /**
   * Execute a GitHub GraphQL query.
   *
   * Strictly enforces IMPLEMENTATION_PLAN §1.3:
   * - Non-200 HTTP responses throw `GitHubApiError`.
   * - HTTP 200 responses containing top-level `errors` are ACCEPTED ONLY when EVERY error has
   *   `type` in `['NOT_FOUND', 'FORBIDDEN']` AND `path?.[0] === 'nodes'`.
   * - All other GraphQL errors or missing `data` throw `GitHubGraphQLError`.
   */
  async graphql<TData>(
    query: string,
    variables: Readonly<Record<string, unknown>> = {},
  ): Promise<TData> {
    const response = await this.requestRaw('/graphql', {
      method: 'POST',
      accept: 'application/vnd.github+json',
      contentType: 'application/json',
      body: JSON.stringify({ query, variables }),
    });

    if (!response.ok) {
      let detail = '';
      try {
        detail = (await response.text()).slice(0, 200);
      } catch {
        // Ignore body read error.
      }
      throw new GitHubApiError(
        `GitHub GraphQL request failed with HTTP ${response.status}${detail ? `: ${detail}` : ''}`,
        {
          status: response.status,
          endpoint: '/graphql',
          retryable: isRetryableStatus(response.status),
        },
      );
    }

    let parsed: GraphQLResponseBody<TData>;
    try {
      parsed = (await response.json()) as GraphQLResponseBody<TData>;
    } catch (error) {
      throw new GitHubApiError('Failed to parse GitHub GraphQL JSON response', {
        status: response.status,
        endpoint: '/graphql',
        retryable: false,
        cause: error,
      });
    }

    const errors = parsed.errors ?? [];
    if (errors.length > 0 && !areAllowedPartialNodesErrors(errors)) {
      const summary = errors
        .map((e) => `${e.type ?? 'UNKNOWN'}(${(e.path ?? []).join('.')}): ${e.message}`)
        .join('; ');
      throw new GitHubGraphQLError(`GitHub GraphQL returned fatal errors: ${summary}`, errors);
    }

    if (parsed.data === undefined || parsed.data === null) {
      throw new GitHubGraphQLError('GitHub GraphQL response missing `data` payload', errors);
    }

    return parsed.data;
  }

  /**
   * Resolve and verify the immutable repository owner account via `GET /user/<ownerId>`.
   * Rejects Organizations, Bots, or any account where `type !== 'User'`.
   */
  async resolveContributorAccount(ownerId: number): Promise<ResolvedContributorAccount> {
    if (!Number.isSafeInteger(ownerId) || ownerId <= 0) {
      throw new Error(`Invalid ownerId: expected positive safe integer, got ${ownerId}`);
    }

    interface GitHubUserResponse {
      readonly id?: unknown;
      readonly login?: unknown;
      readonly type?: unknown;
      readonly created_at?: unknown;
    }

    const payload = await this.restJson<GitHubUserResponse>(`/user/${ownerId}`);

    if (typeof payload.id !== 'number' || payload.id !== ownerId) {
      throw new GitHubApiError(
        `Resolved GitHub account ID mismatch: expected ${ownerId}, got ${String(payload.id)}`,
        { status: 200, endpoint: `/user/${ownerId}` },
      );
    }

    if (payload.type !== 'User') {
      throw new GitHubApiError(
        `GitReceipt only supports personal User accounts; owner ${ownerId} has type "${String(payload.type)}"`,
        { status: 200, endpoint: `/user/${ownerId}` },
      );
    }

    if (typeof payload.login !== 'string' || payload.login.trim().length === 0) {
      throw new GitHubApiError(`Resolved GitHub user ${ownerId} missing login`, {
        status: 200,
        endpoint: `/user/${ownerId}`,
      });
    }

    if (
      typeof payload.created_at !== 'string' ||
      Number.isNaN(Date.parse(payload.created_at))
    ) {
      throw new GitHubApiError(
        `Resolved GitHub user ${ownerId} has invalid created_at "${String(payload.created_at)}"`,
        { status: 200, endpoint: `/user/${ownerId}` },
      );
    }

    return {
      userId: payload.id,
      login: payload.login,
      createdAt: payload.created_at,
      accountType: 'User',
    };
  }

  /**
   * Read the default-branch README via GitHub's case-insensitive `/readme` endpoint.
   * Returns `null` when no README exists (HTTP 404).
   */
  async getRepositoryReadme(
    owner: string,
    repo: string,
  ): Promise<{ readonly path: string; readonly sha: string; readonly content: string } | null> {
    const endpoint = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/readme`;
    const response = await this.requestRaw(endpoint, {
      method: 'GET',
      accept: 'application/vnd.github+json',
    });
    if (response.status === 404) {
      return null;
    }
    if (!response.ok) {
      throw new GitHubApiError(`Failed to read README (HTTP ${response.status})`, {
        status: response.status,
        endpoint,
        retryable: isRetryableStatus(response.status),
      });
    }
    const payload = (await response.json()) as {
      readonly path?: unknown;
      readonly sha?: unknown;
      readonly content?: unknown;
      readonly encoding?: unknown;
    };
    if (
      typeof payload.sha !== 'string' ||
      typeof payload.content !== 'string' ||
      payload.encoding !== 'base64'
    ) {
      throw new GitHubApiError('Unexpected README Contents API payload', {
        status: response.status,
        endpoint,
      });
    }
    const decoded = Buffer.from(payload.content.replace(/\s+/g, ''), 'base64').toString('utf8');
    const resolvedPath =
      typeof payload.path === 'string' &&
      /^[A-Za-z0-9._-]+$/.test(payload.path)
        ? payload.path
        : 'README.md';
    return {
      path: resolvedPath,
      sha: payload.sha,
      content: decoded,
    };
  }

  /**
   * Update README on the repository default branch via GitHub Contents API (opt-in only).
   */
  async updateRepositoryReadme(params: {
    readonly owner: string;
    readonly repo: string;
    readonly path?: string;
    readonly sha: string;
    readonly content: string;
    readonly message: string;
  }): Promise<void> {
    const filePath = params.path ?? 'README.md';
    if (!/^[A-Za-z0-9._-]+$/.test(filePath)) {
      throw new GitHubApiError(`Refusing unsafe README path: "${filePath}"`, {
        status: 400,
        endpoint: '/repos/.../contents',
      });
    }
    const endpoint = `/repos/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}/contents/${encodeURIComponent(filePath)}`;
    const response = await this.requestRaw(endpoint, {
      method: 'PUT',
      accept: 'application/vnd.github+json',
      contentType: 'application/json',
      body: JSON.stringify({
        message: params.message,
        content: Buffer.from(params.content, 'utf8').toString('base64'),
        sha: params.sha,
      }),
    });
    if (!response.ok) {
      let detail = '';
      try {
        detail = (await response.text()).slice(0, 200);
      } catch {
        // Ignore
      }
      throw new GitHubApiError(
        `Failed to update ${filePath} (HTTP ${response.status})${detail ? `: ${detail}` : ''}`,
        {
          status: response.status,
          endpoint,
          retryable: isRetryableStatus(response.status),
        },
      );
    }
  }
}
