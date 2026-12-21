import {
  SCHEMA_URIS,
  type AuthorAssociation,
  type Manifest,
  type ProofIndex,
  type ProofIndexEntry,
  type ThemeName,
} from '@gitreceipt/protocol';
import {
  renderCards,
  validateSvgSafety,
  type CardLocale,
  type ColorMode,
  type RenderCardOutput,
} from '@gitreceipt/renderer';

import { buildRawSnapshotUrls, isValidGitHubLogin } from './format.js';

const PREVIEW_CACHE_PREFIX = 'gitreceipt-live-preview-v2:';
const REPO_CACHE_PREFIX = 'gitreceipt-preview-repo-v1:';
const PREVIEW_CACHE_TTL_MS = 15 * 60 * 1000;
const REPO_CACHE_TTL_MS = 30 * 60 * 1000;
const MAX_REPO_META_FETCH = 6;
const MAX_REPO_SEARCH_QUERY_LEN = 230;

const ALLOWED_AUTHOR_ASSOCIATIONS = new Set<AuthorAssociation>([
  'COLLABORATOR',
  'CONTRIBUTOR',
  'FIRST_TIMER',
  'FIRST_TIME_CONTRIBUTOR',
  'MANNEQUIN',
  'MEMBER',
  'NONE',
  'OWNER',
]);

export type LivePreviewErrorCode =
  | 'INVALID_LOGIN'
  | 'USER_NOT_FOUND'
  | 'RATE_LIMITED'
  | 'NETWORK_ERROR';

export class LivePreviewError extends Error {
  readonly code: LivePreviewErrorCode;
  readonly login: string;

  constructor(code: LivePreviewErrorCode, login: string, message: string) {
    super(message);
    this.name = 'LivePreviewError';
    this.code = code;
    this.login = login;
  }
}

export interface LivePreviewData {
  readonly login: string;
  readonly fetchedAt: string;
  readonly totalCount: number;
  readonly sampledCount: number;
  readonly truncated: boolean;
  readonly repoMetaPartial: boolean;
  readonly hasVerifiedSnapshot: boolean;
  readonly manifest: Manifest;
  readonly index: ProofIndex;
}

interface CachedRepoMeta {
  readonly id: number;
  readonly stars: number;
  readonly primaryLanguage: string | null;
  readonly archived: boolean;
  readonly createdAt: string;
  readonly isFork: boolean;
  readonly cachedAt: number;
}

interface SearchIssueItem {
  readonly id?: unknown;
  readonly node_id?: unknown;
  readonly number?: unknown;
  readonly title?: unknown;
  readonly repository_url?: unknown;
  readonly created_at?: unknown;
  readonly closed_at?: unknown;
  readonly author_association?: unknown;
  readonly pull_request?: {
    readonly merged_at?: unknown;
  } | null;
}

interface SearchIssuesResponse {
  readonly total_count?: unknown;
  readonly items?: unknown;
}

function stablePositiveId(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 2_000_000_000 + 1;
}

function extractRepoFullName(repositoryUrl: unknown): string | null {
  if (typeof repositoryUrl !== 'string') return null;
  const match = /\/repos\/([^/]+\/[^/]+)$/.exec(repositoryUrl.trim());
  return match?.[1] ?? null;
}

function normalizeIsoTimestamp(value: unknown, fallback: string): string {
  if (typeof value === 'string' && !Number.isNaN(Date.parse(value))) {
    return new Date(Date.parse(value)).toISOString();
  }
  return fallback;
}

function normalizeAuthorAssociation(value: unknown): AuthorAssociation {
  if (typeof value === 'string' && ALLOWED_AUTHOR_ASSOCIATIONS.has(value as AuthorAssociation)) {
    return value as AuthorAssociation;
  }
  return 'CONTRIBUTOR';
}

function readPreviewCache(login: string): LivePreviewData | null {
  try {
    if (typeof sessionStorage === 'undefined') return null;
    const raw = sessionStorage.getItem(`${PREVIEW_CACHE_PREFIX}${login.toLowerCase()}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { readonly data?: LivePreviewData; readonly cachedAt?: unknown };
    if (
      parsed.data &&
      typeof parsed.cachedAt === 'number' &&
      Date.now() - parsed.cachedAt < PREVIEW_CACHE_TTL_MS
    ) {
      return parsed.data;
    }
  } catch {
    // Ignore storage unavailability
  }
  return null;
}

function writePreviewCache(login: string, data: LivePreviewData): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.setItem(
      `${PREVIEW_CACHE_PREFIX}${login.toLowerCase()}`,
      JSON.stringify({ data, cachedAt: Date.now() }),
    );
  } catch {
    // Ignore storage unavailability
  }
}

function readRepoMetaCache(repoFullName: string): CachedRepoMeta | null {
  try {
    if (typeof sessionStorage === 'undefined') return null;
    const raw = sessionStorage.getItem(`${REPO_CACHE_PREFIX}${repoFullName.toLowerCase()}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedRepoMeta;
    if (
      typeof parsed.id === 'number' &&
      typeof parsed.stars === 'number' &&
      typeof parsed.cachedAt === 'number' &&
      Date.now() - parsed.cachedAt < REPO_CACHE_TTL_MS
    ) {
      return parsed;
    }
  } catch {
    // Ignore storage unavailability
  }
  return null;
}

function writeRepoMetaCache(repoFullName: string, meta: CachedRepoMeta): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.setItem(`${REPO_CACHE_PREFIX}${repoFullName.toLowerCase()}`, JSON.stringify(meta));
  } catch {
    // Ignore storage unavailability
  }
}

async function checkHasVerifiedSnapshot(
  login: string,
  fetchFn: typeof fetch,
  signal?: AbortSignal,
): Promise<boolean> {
  try {
    const timeout = AbortSignal.timeout(8_000);
    const res = await fetchFn(buildRawSnapshotUrls(login).snapshotBundle, {
      method: 'HEAD',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    return res.ok;
  } catch {
    return false;
  }
}

function parseRepoMetaBody(
  repoFullName: string,
  body: {
    readonly id?: unknown;
    readonly stargazers_count?: unknown;
    readonly language?: unknown;
    readonly archived?: unknown;
    readonly created_at?: unknown;
    readonly fork?: unknown;
  },
): CachedRepoMeta {
  return {
    id: typeof body.id === 'number' && body.id > 0 ? Math.trunc(body.id) : stablePositiveId(repoFullName),
    stars:
      typeof body.stargazers_count === 'number' && body.stargazers_count >= 0
        ? Math.trunc(body.stargazers_count)
        : 0,
    primaryLanguage:
      typeof body.language === 'string' && /^[A-Za-z0-9+#._ -]{1,40}$/.test(body.language.trim())
        ? body.language.trim()
        : null,
    archived: body.archived === true,
    createdAt: normalizeIsoTimestamp(body.created_at, '2020-01-01T00:00:00.000Z'),
    isFork: body.fork === true,
    cachedAt: Date.now(),
  };
}

async function fetchRepoMetaSingle(
  repoFullName: string,
  fetchFn: typeof fetch,
  useCache: boolean,
  signal?: AbortSignal,
): Promise<CachedRepoMeta | null> {
  try {
    const timeout = AbortSignal.timeout(10_000);
    const res = await fetchFn(`https://api.github.com/repos/${repoFullName}`, {
      method: 'GET',
      headers: { Accept: 'application/vnd.github+json' },
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!res.ok) return null;
    const body = (await res.json()) as {
      readonly id?: unknown;
      readonly stargazers_count?: unknown;
      readonly language?: unknown;
      readonly archived?: unknown;
      readonly created_at?: unknown;
      readonly fork?: unknown;
    };
    const meta = parseRepoMetaBody(repoFullName, body);
    if (useCache) writeRepoMetaCache(repoFullName, meta);
    return meta;
  } catch {
    return null;
  }
}

/**
 * Batch-fetches repository metadata via GitHub's `/search/repositories` endpoint
 * (1 single HTTP request using the per-minute Search quota instead of N calls against
 * the heavily contested 60/hr Core REST quota), falling back to `/repos/{owner}/{repo}`
 * only for any repos not returned by the batch query.
 */
async function fetchRepoMetaBatch(
  repoFullNames: readonly string[],
  fetchFn: typeof fetch,
  useCache: boolean,
  signal?: AbortSignal,
): Promise<{ readonly map: Map<string, CachedRepoMeta>; readonly missedCount: number }> {
  const result = new Map<string, CachedRepoMeta>();
  const uncached: string[] = [];

  for (const name of repoFullNames) {
    if (useCache) {
      const cached = readRepoMetaCache(name);
      if (cached) {
        result.set(name, cached);
        continue;
      }
    }
    uncached.push(name);
  }

  if (uncached.length === 0) {
    return { map: result, missedCount: 0 };
  }

  // Pack as many `repo:owner/name` qualifiers as fit under GitHub's 256-char search query limit.
  const batchNames: string[] = [];
  let qLen = 0;
  for (const name of uncached) {
    const part = `repo:${name}`;
    const nextLen = qLen === 0 ? part.length : qLen + 1 + part.length;
    if (nextLen > MAX_REPO_SEARCH_QUERY_LEN && batchNames.length > 0) break;
    batchNames.push(name);
    qLen = nextLen;
  }

  const query = batchNames.map((n) => `repo:${n}`).join(' ');
  const batchUrl = `https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&per_page=${batchNames.length}`;

  try {
    const timeout = AbortSignal.timeout(10_000);
    const res = await fetchFn(batchUrl, {
      method: 'GET',
      headers: { Accept: 'application/vnd.github+json' },
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (res.ok) {
      const payload = (await res.json()) as {
        readonly items?: ReadonlyArray<{
          readonly full_name?: unknown;
          readonly id?: unknown;
          readonly stargazers_count?: unknown;
          readonly language?: unknown;
          readonly archived?: unknown;
          readonly created_at?: unknown;
          readonly fork?: unknown;
        }>;
      };
      const requestedByLower = new Map(uncached.map((n) => [n.toLowerCase(), n]));
      for (const item of payload.items ?? []) {
        if (typeof item.full_name !== 'string') continue;
        const canonical = requestedByLower.get(item.full_name.toLowerCase());
        if (!canonical) continue;
        const meta = parseRepoMetaBody(canonical, item);
        result.set(canonical, meta);
        if (useCache) writeRepoMetaCache(canonical, meta);
      }
    }
  } catch {
    // Fall through to single-repo fallback for remaining items
  }

  const missing = uncached.filter((name) => !result.has(name));
  if (missing.length > 0) {
    const fallbackEntries = await Promise.all(
      missing.map(async (name) => [name, await fetchRepoMetaSingle(name, fetchFn, useCache, signal)] as const),
    );
    for (const [name, meta] of fallbackEntries) {
      if (meta) result.set(name, meta);
    }
  }

  const missedCount = repoFullNames.filter((name) => !result.has(name)).length;
  return { map: result, missedCount };
}

/**
 * Fetches a contributor's public external merged PRs directly from the GitHub REST API
 * in the browser (zero backend, zero token) to render an honest unsigned live preview.
 */
export async function fetchLivePreview(
  rawLogin: string,
  fetchFn: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<LivePreviewData> {
  const login = rawLogin.trim().replace(/^@/, '');
  if (!isValidGitHubLogin(login)) {
    throw new LivePreviewError(
      'INVALID_LOGIN',
      login,
      `"${rawLogin}" is not a valid GitHub username.`,
    );
  }

  const useCache = fetchFn === fetch;
  if (useCache) {
    const cached = readPreviewCache(login);
    if (cached) return cached;
  }

  const query = `type:pr is:merged is:public author:${login} -user:${login}`;
  const searchUrl = `https://api.github.com/search/issues?q=${encodeURIComponent(query)}&per_page=100&sort=updated&order=desc`;

  const timeout = AbortSignal.timeout(15_000);
  const searchSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;

  const [searchResult, hasVerifiedSnapshot] = await Promise.all([
    fetchFn(searchUrl, {
      method: 'GET',
      headers: { Accept: 'application/vnd.github+json' },
      signal: searchSignal,
    }).catch((err: unknown) => {
      throw new LivePreviewError(
        'NETWORK_ERROR',
        login,
        err instanceof Error ? err.message : String(err),
      );
    }),
    checkHasVerifiedSnapshot(login, fetchFn, signal),
  ]);

  if (searchResult.status === 422) {
    throw new LivePreviewError('USER_NOT_FOUND', login, `GitHub user @${login} was not found.`);
  }
  if (searchResult.status === 403 || searchResult.status === 429) {
    throw new LivePreviewError(
      'RATE_LIMITED',
      login,
      'GitHub public API rate limit reached for this network.',
    );
  }
  if (!searchResult.ok) {
    throw new LivePreviewError(
      'NETWORK_ERROR',
      login,
      `GitHub API returned HTTP ${searchResult.status}.`,
    );
  }

  const payload = (await searchResult.json()) as SearchIssuesResponse;
  const rawItems = Array.isArray(payload.items) ? (payload.items as SearchIssueItem[]) : [];
  const nowIso = new Date().toISOString();
  const loginLower = login.toLowerCase();

  interface ParsedPrItem {
    readonly recordId: string;
    readonly repoFullName: string;
    readonly prNumber: number;
    readonly title: string;
    readonly createdAt: string;
    readonly mergedAt: string;
    readonly authorAssociation: AuthorAssociation;
  }

  const parsedItems: ParsedPrItem[] = [];
  const repoGroups = new Map<string, { count: number; latestMergedAt: string }>();

  for (const item of rawItems) {
    const repoFullName = extractRepoFullName(item.repository_url);
    if (!repoFullName) continue;
    const owner = repoFullName.split('/')[0]?.toLowerCase() ?? '';
    if (owner === loginLower) continue;

    const prNumber = typeof item.number === 'number' && item.number > 0 ? Math.trunc(item.number) : 0;
    if (prNumber <= 0) continue;

    const recordId =
      typeof item.node_id === 'string' && item.node_id.trim().length > 0
        ? item.node_id.trim()
        : `preview_${stablePositiveId(`${repoFullName}#${prNumber}`)}`;
    const createdAt = normalizeIsoTimestamp(item.created_at, nowIso);
    const mergedAt = normalizeIsoTimestamp(item.pull_request?.merged_at ?? item.closed_at, createdAt);

    parsedItems.push({
      recordId,
      repoFullName,
      prNumber,
      title: typeof item.title === 'string' ? item.title : `PR #${prNumber}`,
      createdAt,
      mergedAt,
      authorAssociation: normalizeAuthorAssociation(item.author_association),
    });

    const existing = repoGroups.get(repoFullName);
    if (existing) {
      existing.count += 1;
      if (mergedAt > existing.latestMergedAt) existing.latestMergedAt = mergedAt;
    } else {
      repoGroups.set(repoFullName, { count: 1, latestMergedAt: mergedAt });
    }
  }

  // Enrich top 6 displayed repos in 1 single Search API batch call (plus fallback).
  const rankedRepos = [...repoGroups.entries()]
    .sort((a, b) => b[1].count - a[1].count || b[1].latestMergedAt.localeCompare(a[1].latestMergedAt))
    .map(([repoFullName]) => repoFullName);

  const reposToFetch = rankedRepos.slice(0, MAX_REPO_META_FETCH);
  const { map: repoMetaMap, missedCount } = await fetchRepoMetaBatch(
    reposToFetch,
    fetchFn,
    useCache,
    signal,
  );

  const repoMetaPartial = missedCount > 0;

  let archivedRepos = 0;
  let aliveRepos = 0;
  for (const repoFullName of rankedRepos) {
    const meta = repoMetaMap.get(repoFullName);
    if (meta?.archived) archivedRepos += 1;
    else aliveRepos += 1;
  }

  const index: ProofIndex = parsedItems.map((pr) => {
    const meta = repoMetaMap.get(pr.repoFullName);
    const isArchived = meta?.archived === true;
    const entry: ProofIndexEntry = {
      recordId: pr.recordId,
      repoFullName: pr.repoFullName,
      repoId: meta?.id ?? stablePositiveId(pr.repoFullName),
      repoCreatedAt: meta?.createdAt ?? pr.createdAt,
      isFork: meta?.isFork ?? false,
      starsAtCapture: meta?.stars ?? 0,
      primaryLanguage: meta?.primaryLanguage ?? null,
      prNumber: pr.prNumber,
      title: pr.title,
      state: 'MERGED',
      createdAt: pr.createdAt,
      mergedAt: pr.mergedAt,
      additions: 0,
      deletions: 0,
      authorAssociation: pr.authorAssociation,
      selfMerged: false,
      attested: false,
      anchorStatus: 'none',
      bitcoinBlockHeight: null,
      hasWebFlowReceipt: false,
      upstreamStatus: isArchived ? 'archived' : 'alive',
      upstreamDetail: isArchived ? 'archived' : 'ok',
      recordPath: `ledger/records/${pr.recordId}.json`,
    };
    return entry;
  });

  const apiTotalCount =
    typeof payload.total_count === 'number' && payload.total_count >= parsedItems.length
      ? Math.trunc(payload.total_count)
      : parsedItems.length;

  const manifest: Manifest = {
    schema: SCHEMA_URIS.manifest,
    generatedAt: nowIso,
    attestationMode: 'p0-collected',
    contributor: {
      userId: stablePositiveId(`user:${loginLower}`),
      login,
    },
    syncState: {
      backfillCompleted: true,
      backfillCursorYear: null,
      backfillProgress: {
        discovered: parsedItems.length,
        processed: parsedItems.length,
      },
      lastIncrementalCursor: nowIso,
      lastHeartbeatAt: nowIso,
      lastProbeAt: nowIso,
    },
    stats: {
      totalExternalMergedPRs: parsedItems.length,
      attestedMergedPRs: 0,
      retainedUnverifiedCount: 0,
      uniqueExternalRepos: rankedRepos.length,
      anchoredRecords: 0,
      pendingAnchorRecords: 0,
      upstreamAliveRepos: aliveRepos,
      upstreamArchivedRepos: archivedRepos,
      upstreamGoneRepos: 0,
      latestConfirmedBitcoinBlock: null,
    },
    displayFilters: {
      theme: 'receipt',
      minStars: 0,
      topRepos: 6,
      excludeSelfMerged: false,
      blacklistedRepoIds: [],
      showStats: false,
      shownCount: parsedItems.length,
      collectedCount: parsedItems.length,
      attestedCount: 0,
    },
    policyVersion: 'preview',
  };

  const data: LivePreviewData = {
    login,
    fetchedAt: nowIso,
    totalCount: apiTotalCount,
    sampledCount: parsedItems.length,
    truncated: apiTotalCount > parsedItems.length,
    repoMetaPartial,
    hasVerifiedSnapshot,
    manifest,
    index,
  };

  if (useCache) writePreviewCache(login, data);
  return data;
}

import type { CardCustomOptions } from './specimen.js';

const previewRenderCache = new WeakMap<LivePreviewData, Map<string, RenderCardOutput>>();

export function renderLivePreviewCards(
  preview: LivePreviewData,
  theme: ThemeName,
  locale: CardLocale = 'en',
  custom?: CardCustomOptions,
): RenderCardOutput {
  let byKey = previewRenderCache.get(preview);
  if (!byKey) {
    byKey = new Map();
    previewRenderCache.set(preview, byKey);
  }
  const customSig = custom
    ? [
        custom.accent ?? '',
        custom.featuredPrs !== undefined ? String(custom.featuredPrs) : '',
        custom.pinnedPrs?.join(',') ?? '',
        custom.year !== null && custom.year !== undefined ? String(custom.year) : '',
        custom.orgs?.join(',') ?? '',
        custom.languages?.join(',') ?? '',
        custom.customTitle ?? '',
      ].join('|')
    : '';
  const key = `${theme}:${locale}:${customSig}`;
  const cached = byKey.get(key);
  if (cached) return cached;

  const rendered = renderCards({
    manifest: preview.manifest,
    index: preview.index,
    theme,
    locale,
    preview: true,
    ...(custom?.accent !== undefined ? { accent: custom.accent } : {}),
    ...(custom?.featuredPrs !== undefined ? { featuredPrs: custom.featuredPrs } : {}),
    ...(custom?.pinnedPrs !== undefined ? { pinnedPrs: custom.pinnedPrs } : {}),
    ...(custom?.year !== undefined ? { year: custom.year } : {}),
    ...(custom?.orgs !== undefined ? { orgs: custom.orgs } : {}),
    ...(custom?.languages !== undefined ? { languages: custom.languages } : {}),
    ...(custom?.customTitle !== undefined ? { customTitle: custom.customTitle } : {}),
  });

  const lightCheck = validateSvgSafety(rendered.lightSvg);
  const darkCheck = validateSvgSafety(rendered.darkSvg);
  if (!lightCheck.ok || !darkCheck.ok) {
    throw new Error(`Unsafe SVG generated for preview theme "${theme}"`);
  }

  if (byKey.size > 48) {
    byKey.clear();
  }
  byKey.set(key, rendered);
  return rendered;
}

export function formatLivePreviewError(
  err: unknown,
  locale: CardLocale,
): string {
  const isZh = locale === 'zh-CN';
  if (err instanceof LivePreviewError) {
    switch (err.code) {
      case 'INVALID_LOGIN':
        return isZh
          ? `「${err.login || '空'}」不是有效的 GitHub 用户名。`
          : `"${err.login}" is not a valid GitHub username.`;
      case 'USER_NOT_FOUND':
        return isZh
          ? `GitHub 上找不到用户 @${err.login}，请检查拼写。`
          : `GitHub user @${err.login} was not found.`;
      case 'RATE_LIMITED':
        return isZh
          ? '当前网络触发 GitHub 公开接口限流，请约 1 分钟后再试，或直接按左侧安装正式版。'
          : 'GitHub public API rate limit reached for this network. Try again in ~1 minute, or install the workflow on the left.';
      case 'NETWORK_ERROR':
        return isZh
          ? '连接 GitHub 公开接口失败，请稍后重试。'
          : 'Could not reach the GitHub public API. Please try again.';
    }
  }
  return isZh ? '预览生成失败，请稍后重试。' : 'Could not generate preview. Please try again.';
}

/**
 * Renders an SVG card markup string to a crisp 2× Retina PNG Blob with breathing margin,
 * entirely inside the browser without external services.
 */
export async function renderSvgToPngBlob(
  svgMarkup: string,
  mode: ColorMode,
): Promise<Blob> {
  const widthMatch = /\bwidth="(\d+(?:\.\d+)?)"/.exec(svgMarkup);
  const heightMatch = /\bheight="(\d+(?:\.\d+)?)"/.exec(svgMarkup);
  const svgWidth = widthMatch ? Math.ceil(Number(widthMatch[1])) : 348;
  const svgHeight = heightMatch ? Math.ceil(Number(heightMatch[1])) : 480;

  const pad = 24;
  const scale = 2;
  const canvasWidth = (svgWidth + pad * 2) * scale;
  const canvasHeight = (svgHeight + pad * 2) * scale;

  const svgBlob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode SVG for PNG export'));
      el.src = url;
    });

    const canvas = document.createElement('canvas');
    canvas.width = canvasWidth;
    canvas.height = canvasHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context unavailable');
    }

    ctx.fillStyle = mode === 'dark' ? '#0d1117' : '#f6f8fa';
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);
    ctx.drawImage(img, pad * scale, pad * scale, svgWidth * scale, svgHeight * scale);

    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Failed to encode PNG blob'));
      }, 'image/png');
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}
