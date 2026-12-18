import {
  DATA_BRANCH_NAME,
  GITHUB_API_ORIGIN,
  MAX_DIFF_BYTES,
  OFFICIAL_WORKFLOW_USES_PREFIX,
  parseSyncWorkflowInputsFromEnv,
  type SyncWorkflowInputs,
} from '@gitreceipt/protocol';

/**
 * Hardcoded GitHub API origin. Never configurable from workflow inputs or env (RFC §4.1).
 */
export const COLLECTOR_GITHUB_API_ORIGIN = GITHUB_API_ORIGIN;

export const DEFAULT_SOFT_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes
export const DEFAULT_MIN_RATE_LIMIT_REMAINING = 50;

const POSITIVE_INT_REGEX = /^[1-9]\d*$/;
const REPOSITORY_REGEX = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const GIT_SHA_REGEX = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

const FORBIDDEN_INPUT_ENV_KEYS = [
  'INPUT_USERNAME',
  'INPUT_USER',
  'INPUT_TARGET_USER',
  'INPUT_TARGET_USERNAME',
  'INPUT_LOGIN',
  'INPUT_API_ORIGIN',
  'INPUT_GITHUB_API_ORIGIN',
  'INPUT_GITHUB_API_URL',
] as const;

export interface CollectorConfig {
  readonly apiOrigin: typeof GITHUB_API_ORIGIN;
  readonly ownerId: number;
  readonly repository: string;
  readonly repositoryOwner: string;
  readonly repositoryName: string;
  readonly githubToken: string;
  readonly workflowRef: string;
  readonly workflowSha: string | null;
  readonly dataBranch: string;
  readonly inputs: SyncWorkflowInputs;
  readonly softTimeoutMs: number;
  readonly minRateLimitRemaining: number;
  readonly maxDiffBytes: number;
}

export class CollectorConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CollectorConfigError';
  }
}

function requireNonEmptyEnv(
  env: Readonly<Record<string, string | undefined>>,
  key: string,
): string {
  const value = env[key]?.trim();
  if (value === undefined || value.length === 0) {
    throw new CollectorConfigError(`Missing required environment variable: ${key}`);
  }
  return value;
}

function parsePositiveIntEnv(
  env: Readonly<Record<string, string | undefined>>,
  key: string,
): number {
  const raw = requireNonEmptyEnv(env, key);
  if (!POSITIVE_INT_REGEX.test(raw)) {
    throw new CollectorConfigError(
      `Invalid ${key}: expected a positive integer, got "${raw}"`,
    );
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new CollectorConfigError(`Invalid ${key}: integer out of safe range "${raw}"`);
  }
  return value;
}

function parseWorkflowSha(raw: string | undefined): string | null {
  if (raw === undefined || raw.trim() === '') {
    return null;
  }
  const normalized = raw.trim().toLowerCase();
  if (!GIT_SHA_REGEX.test(normalized)) {
    throw new CollectorConfigError(
      `Invalid GITHUB_WORKFLOW_SHA: expected 40-char (or 64-char) hex SHA, got "${raw}"`,
    );
  }
  return normalized;
}

/**
 * Load and strictly validate collector configuration from process environment variables.
 *
 * Security invariants (RFC §4.1 & IMPLEMENTATION_PLAN §5.1.3):
 * - Hardcodes `GITHUB_API_ORIGIN = 'https://api.github.com'`.
 * - Never accepts a target username or API origin override from inputs.
 * - Requires immutable `GITHUB_REPOSITORY_OWNER_ID` (positive int), `GITHUB_REPOSITORY` (`owner/repo`),
 *   and `GITHUB_TOKEN`.
 * - Whitelist-validates all 7 workflow inputs via `parseSyncWorkflowInputsFromEnv`.
 */
export function loadCollectorConfig(
  env: Readonly<Record<string, string | undefined>>,
): CollectorConfig {
  for (const forbiddenKey of FORBIDDEN_INPUT_ENV_KEYS) {
    const val = env[forbiddenKey];
    if (val !== undefined && val.trim() !== '') {
      throw new CollectorConfigError(
        `Forbidden input environment variable "${forbiddenKey}": target identity and API origin cannot be overridden by inputs`,
      );
    }
  }

  const ownerId = parsePositiveIntEnv(env, 'GITHUB_REPOSITORY_OWNER_ID');
  const repository = requireNonEmptyEnv(env, 'GITHUB_REPOSITORY');
  if (!REPOSITORY_REGEX.test(repository)) {
    throw new CollectorConfigError(
      `Invalid GITHUB_REPOSITORY: expected "owner/repo", got "${repository}"`,
    );
  }
  const slashIndex = repository.indexOf('/');
  const repositoryOwner = repository.slice(0, slashIndex);
  const repositoryName = repository.slice(slashIndex + 1);

  const githubToken = requireNonEmptyEnv(env, 'GITHUB_TOKEN');
  const rawWorkflowRef = env['GITHUB_WORKFLOW_REF']?.trim();
  const workflowRef =
    rawWorkflowRef !== undefined && rawWorkflowRef.length > 0
      ? rawWorkflowRef
      : `${OFFICIAL_WORKFLOW_USES_PREFIX}local`;
  const workflowSha = parseWorkflowSha(env['GITHUB_WORKFLOW_SHA']);

  let inputs: SyncWorkflowInputs;
  try {
    inputs = parseSyncWorkflowInputsFromEnv(env);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new CollectorConfigError(`Invalid workflow inputs: ${message}`);
  }

  return {
    apiOrigin: COLLECTOR_GITHUB_API_ORIGIN,
    ownerId,
    repository,
    repositoryOwner,
    repositoryName,
    githubToken,
    workflowRef,
    workflowSha,
    dataBranch: DATA_BRANCH_NAME,
    inputs,
    softTimeoutMs: DEFAULT_SOFT_TIMEOUT_MS,
    minRateLimitRemaining: DEFAULT_MIN_RATE_LIMIT_REMAINING,
    maxDiffBytes: MAX_DIFF_BYTES,
  };
}
