import {
  escapeXml,
  formatCompactCount,
  formatInt,
  formatSafeText,
  RECEIPT_PALETTES,
  validateSvgSafety,
  type CardLocale,
  type ColorMode,
} from '@gitreceipt/renderer';

import { buildRawSnapshotUrls, isValidGitHubLogin } from './format.js';
import { LivePreviewError } from './live-preview.js';

export const ANNUAL_RECEIPT_YEAR = 2026;
export const ANNUAL_SUPPORTED_YEARS = [2026, 2025, 2024, 2023] as const;
export const MIN_ANNUAL_RECEIPT_YEAR = 2008;

const ANNUAL_CACHE_PREFIX = 'gitreceipt-annual-v2:';
const ANNUAL_CACHE_TTL_MS = 15 * 60 * 1000;

const RECEIPT_WIDTH = 348;
const PAD_X = 24;
const RIGHT_X = RECEIPT_WIDTH - PAD_X;
const CENTER_X = RECEIPT_WIDTH / 2;
const LANG_RIGHT_X = 274;
const TOOTH_COUNT = 22;
const TOOTH_DEPTH = 6;
const SYSTEM_MONO =
  "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace";

const NIBBLE_BARS: readonly (readonly [number, number, number, number])[] = [
  [2, 1, 2, 2],
  [2, 2, 2, 1],
  [1, 2, 2, 2],
  [1, 2, 1, 3],
  [1, 3, 1, 2],
  [1, 1, 3, 2],
  [2, 2, 1, 2],
  [2, 1, 1, 3],
  [3, 1, 1, 2],
  [2, 3, 1, 1],
  [1, 1, 2, 3],
  [1, 2, 3, 1],
  [3, 1, 2, 1],
  [2, 1, 3, 1],
  [1, 3, 2, 1],
  [3, 2, 1, 1],
];
const START_GUARD: readonly number[] = [2, 1, 1, 2, 1, 1];
const STOP_GUARD: readonly number[] = [2, 1, 2, 1, 1, 2];

export interface AnnualRepoItem {
  readonly fullName: string;
  readonly name: string;
  readonly language: string | null;
  readonly stars: number;
  readonly activeInYear: boolean;
}

export interface AnnualLanguageStat {
  readonly name: string;
  readonly count: number;
}

export interface AnnualYearComparison {
  readonly prevYear: number;
  readonly prevCommitsCount: number | null;
  readonly prevMergedPrsCount: number | null;
  readonly prevExternalMergedPrsCount: number | null;
  readonly prevActiveReposCount: number;
}

export interface AnnualReceiptData {
  readonly login: string;
  readonly year: number;
  readonly fetchedAt: string;
  readonly scopeEndDate: string;
  readonly publicReposTotal: number;
  readonly activeReposCount: number;
  readonly createdReposCount: number;
  readonly totalStars: number;
  readonly totalForks: number;
  readonly commitsCount: number | null;
  readonly mergedPrsCount: number | null;
  readonly externalMergedPrsCount: number | null;
  readonly topLanguages: readonly AnnualLanguageStat[];
  readonly topRepos: readonly AnnualRepoItem[];
  readonly hasVerifiedSnapshot: boolean;
  readonly comparison?: AnnualYearComparison | null | undefined;
  readonly isSample?: boolean;
}

export const SAMPLE_ANNUAL_RECEIPT: AnnualReceiptData = {
  login: 'octocat-demo',
  year: ANNUAL_RECEIPT_YEAR,
  fetchedAt: '2026-12-20T00:00:00.000Z',
  scopeEndDate: '2026-12-20',
  publicReposTotal: 14,
  activeReposCount: 9,
  createdReposCount: 5,
  totalStars: 1284,
  totalForks: 142,
  commitsCount: 618,
  mergedPrsCount: 24,
  externalMergedPrsCount: 11,
  topLanguages: [
    { name: 'TypeScript', count: 5 },
    { name: 'Go', count: 2 },
    { name: 'Rust', count: 2 },
  ],
  topRepos: [
    { fullName: 'octocat-demo/term-canvas', name: 'term-canvas', language: 'TypeScript', stars: 842, activeInYear: true },
    { fullName: 'octocat-demo/fast-diff', name: 'fast-diff', language: 'Rust', stars: 265, activeInYear: true },
    { fullName: 'octocat-demo/proxy-kit', name: 'proxy-kit', language: 'Go', stars: 118, activeInYear: true },
    { fullName: 'octocat-demo/svg-press', name: 'svg-press', language: 'TypeScript', stars: 46, activeInYear: true },
    { fullName: 'octocat-demo/dotfiles', name: 'dotfiles', language: 'Shell', stars: 13, activeInYear: true },
  ],
  hasVerifiedSnapshot: false,
  comparison: {
    prevYear: 2025,
    prevCommitsCount: 442,
    prevMergedPrsCount: 16,
    prevExternalMergedPrsCount: 7,
    prevActiveReposCount: 7,
  },
  isSample: true,
};

export function normalizeAnnualYear(year: number | null | undefined): number {
  if (typeof year === 'number' && Number.isInteger(year) && year >= MIN_ANNUAL_RECEIPT_YEAR && year <= ANNUAL_RECEIPT_YEAR) {
    return year;
  }
  return ANNUAL_RECEIPT_YEAR;
}

export function getSampleAnnualReceipt(year: number = ANNUAL_RECEIPT_YEAR): AnnualReceiptData {
  const y = normalizeAnnualYear(year);
  if (y === ANNUAL_RECEIPT_YEAR) return SAMPLE_ANNUAL_RECEIPT;
  const offset = ANNUAL_RECEIPT_YEAR - y;
  const commits = Math.max(120, 618 - offset * 145);
  const prs = Math.max(5, 24 - offset * 6);
  const extPrs = Math.max(2, 11 - offset * 3);
  const activeRepos = Math.max(3, 9 - offset * 2);
  return {
    ...SAMPLE_ANNUAL_RECEIPT,
    year: y,
    scopeEndDate: `${y}-12-31`,
    activeReposCount: activeRepos,
    createdReposCount: Math.max(1, 5 - offset),
    commitsCount: commits,
    mergedPrsCount: prs,
    externalMergedPrsCount: extPrs,
    comparison: {
      prevYear: y - 1,
      prevCommitsCount: Math.max(80, commits - 96),
      prevMergedPrsCount: Math.max(3, prs - 4),
      prevExternalMergedPrsCount: Math.max(1, extPrs - 2),
      prevActiveReposCount: Math.max(2, activeRepos - 1),
    },
  };
}

interface SearchRepoItem {
  readonly name?: unknown;
  readonly full_name?: unknown;
  readonly fork?: unknown;
  readonly stargazers_count?: unknown;
  readonly forks_count?: unknown;
  readonly language?: unknown;
  readonly created_at?: unknown;
  readonly pushed_at?: unknown;
}

interface SearchIssueItem {
  readonly repository_url?: unknown;
}

function readAnnualCache(login: string, year: number): AnnualReceiptData | null {
  try {
    if (typeof sessionStorage === 'undefined') return null;
    const raw = sessionStorage.getItem(`${ANNUAL_CACHE_PREFIX}${year}:${login.toLowerCase()}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { readonly data?: AnnualReceiptData; readonly cachedAt?: unknown };
    if (
      parsed.data &&
      typeof parsed.cachedAt === 'number' &&
      Date.now() - parsed.cachedAt < ANNUAL_CACHE_TTL_MS
    ) {
      return parsed.data;
    }
  } catch {
    // Ignore storage unavailability
  }
  return null;
}

function writeAnnualCache(login: string, year: number, data: AnnualReceiptData): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.setItem(
      `${ANNUAL_CACHE_PREFIX}${year}:${login.toLowerCase()}`,
      JSON.stringify({ data, cachedAt: Date.now() }),
    );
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

function isInYear(iso: unknown, year: number): boolean {
  if (typeof iso !== 'string') return false;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return false;
  return new Date(ms).getUTCFullYear() === year;
}

function extractOwner(repositoryUrl: unknown): string {
  if (typeof repositoryUrl !== 'string') return '';
  const m = /\/repos\/([^/]+)\/[^/]+$/.exec(repositoryUrl.trim());
  return m?.[1]?.toLowerCase() ?? '';
}

function computeScopeEndDate(year: number, now: Date): string {
  const currentYear = now.getUTCFullYear();
  if (currentYear > year) return `${year}-12-31`;
  if (currentYear < year) return `${year}-01-01`;
  return now.toISOString().slice(0, 10);
}

export interface FetchAnnualReceiptOptions {
  readonly year?: number | undefined;
  readonly fetchFn?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}

/**
 * Fetches a contributor's public GitHub Year-in-Review summary for any supported year
 * (plus non-fatal previous-year comparison counts) using only public GitHub Search API
 * endpoints (per-minute Search bucket, zero backend, zero token).
 */
export async function fetchAnnualReceipt(
  rawLogin: string,
  fetchOrOptions: typeof fetch | FetchAnnualReceiptOptions = fetch,
  signalArg?: AbortSignal,
): Promise<AnnualReceiptData> {
  const opts: FetchAnnualReceiptOptions =
    typeof fetchOrOptions === 'function'
      ? { fetchFn: fetchOrOptions, signal: signalArg }
      : fetchOrOptions;
  const fetchFn = opts.fetchFn ?? fetch;
  const signal = opts.signal ?? signalArg;
  const year = normalizeAnnualYear(opts.year);
  const prevYear = year - 1;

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
    const cached = readAnnualCache(login, year);
    if (cached) return cached;
  }

  const timeout = AbortSignal.timeout(15_000);
  const reqSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const headers = { Accept: 'application/vnd.github+json' };

  const reposUrl = `https://api.github.com/search/repositories?q=${encodeURIComponent(`user:${login}`)}&sort=updated&order=desc&per_page=100`;
  const prsUrl = `https://api.github.com/search/issues?q=${encodeURIComponent(`type:pr is:merged is:public author:${login} merged:${year}-01-01..${year}-12-31`)}&per_page=100`;
  const commitsUrl = `https://api.github.com/search/commits?q=${encodeURIComponent(`author:${login} committer-date:${year}-01-01..${year}-12-31`)}&per_page=1`;
  const prevPrsUrl =
    prevYear >= MIN_ANNUAL_RECEIPT_YEAR
      ? `https://api.github.com/search/issues?q=${encodeURIComponent(`type:pr is:merged is:public author:${login} merged:${prevYear}-01-01..${prevYear}-12-31`)}&per_page=100`
      : null;
  const prevCommitsUrl =
    prevYear >= MIN_ANNUAL_RECEIPT_YEAR
      ? `https://api.github.com/search/commits?q=${encodeURIComponent(`author:${login} committer-date:${prevYear}-01-01..${prevYear}-12-31`)}&per_page=1`
      : null;

  const [reposRes, prsRes, commitsRes, prevPrsRes, prevCommitsRes, hasVerifiedSnapshot] =
    await Promise.all([
      fetchFn(reposUrl, { method: 'GET', headers, signal: reqSignal }).catch((err: unknown) => {
        throw new LivePreviewError(
          'NETWORK_ERROR',
          login,
          err instanceof Error ? err.message : String(err),
        );
      }),
      fetchFn(prsUrl, { method: 'GET', headers, signal: reqSignal }).catch(() => null),
      fetchFn(commitsUrl, { method: 'GET', headers, signal: reqSignal }).catch(() => null),
      prevPrsUrl ? fetchFn(prevPrsUrl, { method: 'GET', headers, signal: reqSignal }).catch(() => null) : Promise.resolve(null),
      prevCommitsUrl ? fetchFn(prevCommitsUrl, { method: 'GET', headers, signal: reqSignal }).catch(() => null) : Promise.resolve(null),
      checkHasVerifiedSnapshot(login, fetchFn, signal),
    ]);

  if (reposRes.status === 422) {
    throw new LivePreviewError('USER_NOT_FOUND', login, `GitHub user @${login} was not found.`);
  }
  if (reposRes.status === 403 || reposRes.status === 429) {
    throw new LivePreviewError(
      'RATE_LIMITED',
      login,
      'GitHub public API rate limit reached for this network.',
    );
  }
  if (!reposRes.ok) {
    throw new LivePreviewError(
      'NETWORK_ERROR',
      login,
      `GitHub API returned HTTP ${reposRes.status}.`,
    );
  }

  const reposJson = (await reposRes.json()) as {
    readonly total_count?: unknown;
    readonly items?: unknown;
  };
  const rawRepos = Array.isArray(reposJson.items) ? (reposJson.items as SearchRepoItem[]) : [];
  const loginLower = login.toLowerCase();

  const parsedRepos = rawRepos
    .filter((r) => typeof r.name === 'string' && r.name.length > 0)
    .map((r) => ({
      name: r.name as string,
      fullName: typeof r.full_name === 'string' ? r.full_name : `${login}/${r.name as string}`,
      fork: r.fork === true,
      stars: typeof r.stargazers_count === 'number' && r.stargazers_count >= 0 ? Math.trunc(r.stargazers_count) : 0,
      forks: typeof r.forks_count === 'number' && r.forks_count >= 0 ? Math.trunc(r.forks_count) : 0,
      language: typeof r.language === 'string' && r.language.trim() ? r.language.trim() : null,
      createdInYear: isInYear(r.created_at, year),
      activeInYear: isInYear(r.pushed_at, year) || isInYear(r.created_at, year),
      activeInPrevYear: isInYear(r.pushed_at, prevYear) || isInYear(r.created_at, prevYear),
      pushedAt: typeof r.pushed_at === 'string' ? r.pushed_at : '',
    }));

  const originalRepos = parsedRepos.filter((r) => !r.fork);
  const basisRepos = originalRepos.length > 0 ? originalRepos : parsedRepos;

  let activeReposCount = 0;
  let prevActiveReposCount = 0;
  let createdReposCount = 0;
  let totalStars = 0;
  let totalForks = 0;
  for (const r of basisRepos) {
    if (r.activeInYear) activeReposCount += 1;
    if (r.activeInPrevYear) prevActiveReposCount += 1;
    if (r.createdInYear) createdReposCount += 1;
    totalStars += r.stars;
    totalForks += r.forks;
  }

  // Language distribution from active-in-year original repos (fallback to all original repos)
  const langBasis = basisRepos.filter((r) => r.activeInYear && r.language);
  const effectiveLangBasis = langBasis.length > 0 ? langBasis : basisRepos.filter((r) => r.language);
  const langCounts = new Map<string, { count: number; stars: number }>();
  for (const r of effectiveLangBasis) {
    if (!r.language) continue;
    const prev = langCounts.get(r.language);
    if (prev) {
      prev.count += 1;
      prev.stars += r.stars;
    } else {
      langCounts.set(r.language, { count: 1, stars: r.stars });
    }
  }
  const topLanguages: AnnualLanguageStat[] = [...langCounts.entries()]
    .sort((a, b) => b[1].count - a[1].count || b[1].stars - a[1].stars || a[0].localeCompare(b[0]))
    .slice(0, 3)
    .map(([name, info]) => ({ name, count: info.count }));

  // Exclude profile README repo (<login>/<login>) from topRepos when other repos exist
  const nonProfileRepos = basisRepos.filter((r) => r.name.toLowerCase() !== loginLower);
  const repoPool = nonProfileRepos.length > 0 ? nonProfileRepos : basisRepos;
  const topRepos: AnnualRepoItem[] = [...repoPool]
    .sort(
      (a, b) =>
        Number(b.activeInYear) - Number(a.activeInYear) ||
        b.stars - a.stars ||
        b.pushedAt.localeCompare(a.pushedAt),
    )
    .slice(0, 5)
    .map((r) => ({
      fullName: r.fullName,
      name: r.name,
      language: r.language,
      stars: r.stars,
      activeInYear: r.activeInYear,
    }));

  // Optional PR stats in 2026
  let mergedPrsCount: number | null = null;
  let externalMergedPrsCount: number | null = null;
  if (prsRes && prsRes.ok) {
    try {
      const prsJson = (await prsRes.json()) as { readonly total_count?: unknown; readonly items?: unknown };
      const items = Array.isArray(prsJson.items) ? (prsJson.items as SearchIssueItem[]) : [];
      mergedPrsCount =
        typeof prsJson.total_count === 'number' && prsJson.total_count >= 0
          ? Math.trunc(prsJson.total_count)
          : items.length;
      externalMergedPrsCount = items.filter((item) => {
        const owner = extractOwner(item.repository_url);
        return owner.length > 0 && owner !== loginLower;
      }).length;
    } catch {
      // Gracefully keep null on parse error
    }
  }

  // Optional public commits count in target year
  let commitsCount: number | null = null;
  if (commitsRes && commitsRes.ok) {
    try {
      const commitsJson = (await commitsRes.json()) as { readonly total_count?: unknown };
      if (typeof commitsJson.total_count === 'number' && commitsJson.total_count >= 0) {
        commitsCount = Math.trunc(commitsJson.total_count);
      }
    } catch {
      // Gracefully keep null on parse error
    }
  }

  // Optional previous-year comparison metrics (strictly non-fatal)
  let prevMergedPrsCount: number | null = null;
  let prevExternalMergedPrsCount: number | null = null;
  if (prevPrsRes && prevPrsRes.ok) {
    try {
      const prevPrsJson = (await prevPrsRes.json()) as { readonly total_count?: unknown; readonly items?: unknown };
      const items = Array.isArray(prevPrsJson.items) ? (prevPrsJson.items as SearchIssueItem[]) : [];
      prevMergedPrsCount =
        typeof prevPrsJson.total_count === 'number' && prevPrsJson.total_count >= 0
          ? Math.trunc(prevPrsJson.total_count)
          : items.length;
      prevExternalMergedPrsCount = items.filter((item) => {
        const owner = extractOwner(item.repository_url);
        return owner.length > 0 && owner !== loginLower;
      }).length;
    } catch {
      // Non-fatal
    }
  }
  let prevCommitsCount: number | null = null;
  if (prevCommitsRes && prevCommitsRes.ok) {
    try {
      const prevCommitsJson = (await prevCommitsRes.json()) as { readonly total_count?: unknown };
      if (typeof prevCommitsJson.total_count === 'number' && prevCommitsJson.total_count >= 0) {
        prevCommitsCount = Math.trunc(prevCommitsJson.total_count);
      }
    } catch {
      // Non-fatal
    }
  }
  const comparison: AnnualYearComparison | null =
    prevYear >= MIN_ANNUAL_RECEIPT_YEAR &&
    (prevCommitsCount !== null || prevMergedPrsCount !== null || prevActiveReposCount > 0)
      ? {
          prevYear,
          prevCommitsCount,
          prevMergedPrsCount,
          prevExternalMergedPrsCount,
          prevActiveReposCount,
        }
      : null;

  const now = new Date();
  const data: AnnualReceiptData = {
    login,
    year,
    fetchedAt: now.toISOString(),
    scopeEndDate: computeScopeEndDate(year, now),
    publicReposTotal:
      typeof reposJson.total_count === 'number' && reposJson.total_count >= parsedRepos.length
        ? Math.trunc(reposJson.total_count)
        : parsedRepos.length,
    activeReposCount,
    createdReposCount,
    totalStars,
    totalForks,
    commitsCount,
    mergedPrsCount,
    externalMergedPrsCount,
    topLanguages,
    topRepos,
    hasVerifiedSnapshot,
    comparison,
  };

  if (useCache) writeAnnualCache(login, year, data);
  return data;
}

function fmtCoord(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

function buildSawtoothPath(height: number): string {
  const left = 0.5;
  const right = RECEIPT_WIDTH - 0.5;
  const topPeak = 0.5;
  const topValley = topPeak + TOOTH_DEPTH;
  const bottomPeak = height - 0.5;
  const bottomValley = bottomPeak - TOOTH_DEPTH;
  const step = (right - left) / TOOTH_COUNT;

  const segs: string[] = [`M ${fmtCoord(left)} ${fmtCoord(topValley)}`];
  for (let i = 0; i < TOOTH_COUNT; i += 1) {
    const peakX = left + (i + 0.5) * step;
    const valleyX = i === TOOTH_COUNT - 1 ? right : left + (i + 1) * step;
    segs.push(
      `L ${fmtCoord(peakX)} ${fmtCoord(topPeak)} L ${fmtCoord(valleyX)} ${fmtCoord(topValley)}`,
    );
  }
  segs.push(`L ${fmtCoord(right)} ${fmtCoord(bottomValley)}`);
  for (let i = TOOTH_COUNT - 1; i >= 0; i -= 1) {
    const peakX = left + (i + 0.5) * step;
    const valleyX = i === 0 ? left : left + i * step;
    segs.push(
      `L ${fmtCoord(peakX)} ${fmtCoord(bottomPeak)} L ${fmtCoord(valleyX)} ${fmtCoord(bottomValley)}`,
    );
  }
  segs.push('Z');
  return segs.join(' ');
}

function deterministicHex8(seed: string): string {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0').toUpperCase();
}

function renderBarcode(code: string, y: number, fill: string): string {
  const chars = Array.from(code).slice(0, 8);
  const runs: number[] = [...START_GUARD];
  for (let i = 0; i < 8; i += 1) {
    const ch = chars[i] ?? '0';
    const parsed = parseInt(ch, 16);
    const nibble = Number.isNaN(parsed) ? ch.charCodeAt(0) & 0x0f : parsed & 0x0f;
    const pattern = NIBBLE_BARS[nibble] ?? NIBBLE_BARS[0]!;
    runs.push(...pattern);
  }
  runs.push(...STOP_GUARD);

  const totalUnits = runs.reduce((acc, n) => acc + n, 0);
  const startX = 44;
  const totalWidth = 260;
  const unit = totalWidth / totalUnits;
  const barHeight = 30;
  const rects: string[] = [];
  let cursor = 0;
  for (let i = 0; i < runs.length; i += 1) {
    const run = runs[i] ?? 1;
    if (i % 2 === 0) {
      const x = startX + cursor * unit;
      const w = Math.max(1, run * unit - 0.1);
      rects.push(
        `<rect x="${x.toFixed(2)}" y="${y}" width="${w.toFixed(2)}" height="${barHeight}" fill="${fill}"/>`,
      );
    }
    cursor += run;
  }
  return rects.join('');
}

function formatPaddedCount(n: number): string {
  return n >= 0 && n < 10 ? String(n).padStart(2, '0') : formatInt(n);
}

/**
 * Renders an archival thermal-paper SVG for a developer's 2026 GitHub Year-in-Review receipt.
 * Strictly labeled as an unsigned live preview; never claims Sigstore attestation or BTC anchoring.
 */
export function renderAnnualReceiptSvg(
  data: AnnualReceiptData,
  mode: ColorMode,
  locale: CardLocale = 'en',
): string {
  const p = RECEIPT_PALETTES[mode];
  const isZh = locale === 'zh-CN';
  const parts: string[] = [];

  const titleText = escapeXml(
    isZh
      ? `GitReceipt — @${data.login} 的 ${data.year} 年度 GitHub 小票`
      : `GitReceipt — @${data.login} ${data.year} GitHub Year in Review`,
  );
  const descText = escapeXml(
    isZh
      ? `@${data.login} 的 ${data.year} 年度公开 GitHub 纪念凭条（未签名实时预览）`
      : `Public ${data.year} GitHub Year-in-Review receipt for @${data.login} (unsigned live preview)`,
  );

  // Masthead
  parts.push(
    `<text x="${CENTER_X}" y="38" text-anchor="middle" font-family="${SYSTEM_MONO}" font-size="15" font-weight="700" letter-spacing="4" fill="${p.ink}">GITRECEIPT</text>`,
  );
  parts.push(
    `<text x="${CENTER_X}" y="53" text-anchor="middle" font-family="${SYSTEM_MONO}" font-size="9" font-weight="700" letter-spacing="1.4" fill="${p.stamp}">${isZh ? `${data.year} 年度 GITHUB 开发凭条` : `${data.year} GITHUB YEAR IN REVIEW`}</text>`,
  );
  parts.push(
    `<line x1="${PAD_X}" y1="66" x2="${RIGHT_X}" y2="66" stroke="${p.rule}" stroke-width="1" stroke-dasharray="3 3"/>`,
  );

  // Developer & headline metric
  const safeLogin = formatSafeText(data.login, 22);
  parts.push(
    `<text x="${PAD_X}" y="84" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.secondary}">${isZh ? '开发者' : 'DEVELOPER'}</text>`,
  );
  parts.push(
    `<text x="${RIGHT_X}" y="84" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="10.5" font-weight="600" fill="${p.ink}">@${safeLogin}</text>`,
  );

  // Primary big figure: 2026 commits (if available) or active repos
  const primaryLabel =
    data.commitsCount !== null
      ? isZh
        ? `${data.year} 公开提交`
        : `${data.year} PUBLIC COMMITS`
      : isZh
        ? `${data.year} 活跃仓库`
        : `${data.year} ACTIVE REPOS`;
  const primaryValue =
    data.commitsCount !== null
      ? formatInt(data.commitsCount)
      : formatPaddedCount(data.activeReposCount);

  parts.push(
    `<text x="${PAD_X}" y="106" font-family="${SYSTEM_MONO}" font-size="11.5" font-weight="700" fill="${p.ink}">${escapeXml(primaryLabel)}</text>`,
  );
  parts.push(
    `<text x="${RIGHT_X}" y="106" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="16" font-weight="700" fill="${p.stamp}">${escapeXml(primaryValue)}</text>`,
  );

  let y = 124;
  // Active & created repos
  const reposValue =
    data.createdReposCount > 0
      ? isZh
        ? `${formatPaddedCount(data.activeReposCount)} (新建 ${formatInt(data.createdReposCount)})`
        : `${formatPaddedCount(data.activeReposCount)} (${formatInt(data.createdReposCount)} new)`
      : formatPaddedCount(data.activeReposCount);
  parts.push(
    `<text x="${PAD_X}" y="${y}" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.secondary}">${isZh ? `${data.year} 活跃仓库` : `${data.year} ACTIVE REPOS`}</text>`,
  );
  parts.push(
    `<text x="${RIGHT_X}" y="${y}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="10.5" fill="${p.ink}">${escapeXml(reposValue)}</text>`,
  );
  y += 17;

  // Merged PRs (highlighting external open-source PRs!)
  if (data.mergedPrsCount !== null) {
    const extCount = data.externalMergedPrsCount ?? 0;
    const prValue =
      extCount > 0
        ? isZh
          ? `${formatPaddedCount(data.mergedPrsCount)} (外部开源 ${formatInt(extCount)})`
          : `${formatPaddedCount(data.mergedPrsCount)} (${formatInt(extCount)} ext)`
        : formatPaddedCount(data.mergedPrsCount);
    parts.push(
      `<text x="${PAD_X}" y="${y}" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.secondary}">${isZh ? `${data.year} 已合并 PR` : `${data.year} MERGED PRS`}</text>`,
    );
    parts.push(
      `<text x="${RIGHT_X}" y="${y}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="10.5" fill="${p.ink}">${escapeXml(prValue)}</text>`,
    );
    y += 17;
  }

  // Original repo stars
  parts.push(
    `<text x="${PAD_X}" y="${y}" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.secondary}">${isZh ? '原创项目星标' : 'ORIGINAL STARS'}</text>`,
  );
  parts.push(
    `<text x="${RIGHT_X}" y="${y}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="10.5" font-weight="600" fill="${p.ink}">${escapeXml(formatCompactCount(data.totalStars))}</text>`,
  );
  y += 17;

  // Top languages
  if (data.topLanguages.length > 0) {
    const langsStr = data.topLanguages.map((l) => l.name).join(' · ');
    parts.push(
      `<text x="${PAD_X}" y="${y}" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.secondary}">${isZh ? '主力语言' : 'TOP LANGUAGES'}</text>`,
    );
    parts.push(
      `<text x="${RIGHT_X}" y="${y}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.ink}">${formatSafeText(langsStr, 26)}</text>`,
    );
    y += 16;
  }

  const metaPerfY = y + 2;
  parts.push(
    `<line x1="${PAD_X}" y1="${metaPerfY}" x2="${RIGHT_X}" y2="${metaPerfY}" stroke="${p.rule}" stroke-width="1" stroke-dasharray="3 3"/>`,
  );

  // Itemized top repositories table
  const tableHeaderY = metaPerfY + 15;
  const tableRuleY = metaPerfY + 22;
  parts.push(
    `<text x="${PAD_X}" y="${tableHeaderY}" font-family="${SYSTEM_MONO}" font-size="9" letter-spacing="0.8" fill="${p.muted}">${isZh ? `${data.year} 代表仓库` : `${data.year} TOP REPOS`}</text>`,
  );
  parts.push(
    `<text x="${LANG_RIGHT_X}" y="${tableHeaderY}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="9" letter-spacing="0.8" fill="${p.muted}">${isZh ? '语言' : 'LANG'}</text>`,
  );
  parts.push(
    `<text x="${RIGHT_X}" y="${tableHeaderY}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="9" letter-spacing="0.8" fill="${p.muted}">${isZh ? '星标' : 'STARS'}</text>`,
  );
  parts.push(
    `<line x1="${PAD_X}" y1="${tableRuleY}" x2="${RIGHT_X}" y2="${tableRuleY}" stroke="${p.rule}" stroke-width="0.75"/>`,
  );

  let doubleRuleY: number;
  if (data.topRepos.length === 0) {
    parts.push(
      `<text x="${CENTER_X}" y="${tableRuleY + 26}" text-anchor="middle" font-family="${SYSTEM_MONO}" font-size="9.5" fill="${p.secondary}">${escapeXml(isZh ? '暂未查到公开原创仓库' : 'No public repositories found')}</text>`,
    );
    doubleRuleY = tableRuleY + 48;
  } else {
    const rowStartY = tableRuleY + 17;
    const rowStep = 24;
    for (let i = 0; i < data.topRepos.length; i += 1) {
      const repo = data.topRepos[i]!;
      const rowY = rowStartY + i * rowStep;
      const safeName = formatSafeText(repo.name, 26);
      const safeLang = repo.language ? formatSafeText(repo.language, 10) : '—';
      const starStr = formatCompactCount(repo.stars);

      parts.push(
        `<text x="${PAD_X}" y="${rowY}" font-family="${SYSTEM_MONO}" font-size="10.5" fill="${p.ink}">${safeName}</text>`,
      );
      parts.push(
        `<text x="${LANG_RIGHT_X}" y="${rowY}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="9.5" fill="${p.muted}">${safeLang}</text>`,
      );
      parts.push(
        `<text x="${RIGHT_X}" y="${rowY}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="10" font-weight="600" fill="${p.secondary}">${escapeXml(starStr)}</text>`,
      );
    }
    doubleRuleY = rowStartY + data.topRepos.length * rowStep;
  }

  // Double-rule summary footer
  parts.push(
    `<line x1="${PAD_X}" y1="${doubleRuleY}" x2="${RIGHT_X}" y2="${doubleRuleY}" stroke="${p.ink}" stroke-width="0.75" opacity="0.35"/>`,
  );
  parts.push(
    `<line x1="${PAD_X}" y1="${doubleRuleY + 3}" x2="${RIGHT_X}" y2="${doubleRuleY + 3}" stroke="${p.ink}" stroke-width="0.75" opacity="0.35"/>`,
  );

  const rangeY = doubleRuleY + 21;
  const sourceY = rangeY + 16;
  parts.push(
    `<text x="${PAD_X}" y="${rangeY}" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.secondary}">${isZh ? '统计区间' : 'PERIOD'}</text>`,
  );
  parts.push(
    `<text x="${RIGHT_X}" y="${rangeY}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.ink}">${escapeXml(`${data.year}-01-01 ~ ${data.scopeEndDate}`)}</text>`,
  );
  parts.push(
    `<text x="${PAD_X}" y="${sourceY}" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.secondary}">${isZh ? '凭证类型' : 'MODE'}</text>`,
  );
  parts.push(
    `<text x="${RIGHT_X}" y="${sourceY}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="10" font-weight="600" fill="${p.secondary}">${isZh ? '公开数据实时预览' : 'PUBLIC LIVE PREVIEW'}</text>`,
  );

  // Perforation + deterministic barcode + GITRECEIPT.ORG signature footer
  const perfY = sourceY + 18;
  const hexCode = deterministicHex8(
    `${data.year}\0${data.login}\0${data.commitsCount ?? 0}\0${data.totalStars}\0${data.activeReposCount}`,
  );
  const barcodeCaption = `${data.year}-${hexCode.slice(0, 4)} · GITRECEIPT.ORG`;

  parts.push(
    `<line x1="${PAD_X}" y1="${perfY}" x2="${RIGHT_X}" y2="${perfY}" stroke="${p.rule}" stroke-width="1" stroke-dasharray="3 3"/>`,
  );
  parts.push(
    `<text x="${CENTER_X}" y="${perfY + 14}" text-anchor="middle" font-family="${SYSTEM_MONO}" font-size="8.5" letter-spacing="1" fill="${p.muted}">${isZh ? `${data.year} 年度开发纪念凭条 · 非签名快照` : `${data.year} YEAR IN REVIEW · UNSIGNED PREVIEW`}</text>`,
  );
  parts.push(renderBarcode(hexCode, perfY + 24, p.ink));
  parts.push(
    `<text x="${CENTER_X}" y="${perfY + 70}" text-anchor="middle" font-family="${SYSTEM_MONO}" font-size="9.5" letter-spacing="1.8" fill="${p.secondary}">${escapeXml(barcodeCaption)}</text>`,
  );

  const totalHeight = perfY + 92;
  const sawtoothPath = buildSawtoothPath(totalHeight);

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${RECEIPT_WIDTH}" height="${totalHeight}" viewBox="0 0 ${RECEIPT_WIDTH} ${totalHeight}" role="img"${isZh ? ' lang="zh-CN"' : ''} aria-label="${titleText}">`,
    `<title>${titleText}</title>`,
    `<desc>${descText}</desc>`,
    `<path d="${sawtoothPath}" fill="${p.paper}" stroke="${p.rule}" stroke-width="1"/>`,
    ...parts,
    `</svg>`,
  ].join('');

  const check = validateSvgSafety(svg);
  if (!check.ok) {
    throw new Error(`Unsafe SVG generated for annual receipt: ${check.errors.join(', ')}`);
  }
  return svg;
}
