import type {
  CardLocale,
  ProofIndex,
  ProofIndexEntry,
  StatsOnlyLedger,
  UpstreamStatus,
} from '@gitreceipt/protocol';

import { sanitizeText } from './escape.js';
import type {
  AppliedFilterResult,
  FeaturedPrItem,
  FilterCriteria,
  RepoAggregate,
  RepoHealthSummary,
  UnsignedStatsMetrics,
} from './types.js';

const UPSTREAM_SEVERITY: Readonly<Record<UpstreamStatus, number>> = {
  gone: 3,
  archived: 2,
  alive: 1,
  unknown: 0,
};

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Apply display-layer filters (`minStars`, `excludeSelfMerged`, `blacklistedRepoIds`)
 * to the proof index and generate the mandatory filter disclosure text whenever
 * `shownCount < activeTotal` (RFC §11.3 & IMPLEMENTATION_PLAN §2.8).
 */
export function applyDisplayFilters(
  index: ProofIndex,
  filters: FilterCriteria,
  locale: CardLocale = 'en',
): AppliedFilterResult {
  const zh = locale === 'zh-CN';
  const activeTotal = index.length;
  const blacklist = new Set<number>(filters.blacklistedRepoIds);

  let excludedByMinStars = false;
  let excludedBySelfMerged = false;
  let excludedByYear = false;
  let excludedByOrg = false;
  let excludedByLanguage = false;
  const hiddenBlacklistedRepos = new Set<number>();
  const yearPrefix =
    filters.year !== null && filters.year !== undefined && Number.isFinite(filters.year)
      ? `${String(Math.trunc(filters.year))}-`
      : null;
  const orgList = (filters.orgs ?? [])
    .map((o) => o.trim().replace(/^@/, '').toLowerCase())
    .filter((o) => o.length > 0);
  const orgSet = new Set<string>(orgList);
  const languageDisplayList = (filters.languages ?? [])
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const languageSet = new Set<string>(languageDisplayList.map((l) => l.toLowerCase()));

  const filteredEntries: ProofIndexEntry[] = [];

  for (const entry of index) {
    const failsStars = filters.minStars > 0 && entry.starsAtCapture < filters.minStars;
    const failsSelfMerged = filters.excludeSelfMerged && entry.selfMerged;
    const failsBlacklist = blacklist.has(entry.repoId);
    const failsYear = yearPrefix !== null && !entry.mergedAt.startsWith(yearPrefix);
    const repoOwner = (entry.repoFullName.split('/')[0] ?? '').toLowerCase();
    const failsOrg = orgSet.size > 0 && !orgSet.has(repoOwner);
    const entryLang = (entry.primaryLanguage ?? '').trim().toLowerCase();
    const failsLanguage = languageSet.size > 0 && !languageSet.has(entryLang);

    if (failsStars) {
      excludedByMinStars = true;
    }
    if (failsSelfMerged) {
      excludedBySelfMerged = true;
    }
    if (failsBlacklist) {
      hiddenBlacklistedRepos.add(entry.repoId);
    }
    if (failsYear) {
      excludedByYear = true;
    }
    if (failsOrg) {
      excludedByOrg = true;
    }
    if (failsLanguage) {
      excludedByLanguage = true;
    }

    if (!failsStars && !failsSelfMerged && !failsBlacklist && !failsYear && !failsOrg && !failsLanguage) {
      filteredEntries.push(entry);
    }
  }

  const shownCount = filteredEntries.length;
  const disclosureParts: string[] = [];

  if (shownCount < activeTotal) {
    if (excludedByYear && filters.year !== null && filters.year !== undefined) {
      const y = String(Math.trunc(filters.year));
      disclosureParts.push(zh ? `仅 ${y} 年` : `year ${y}`);
    }
    if (excludedByOrg && orgList.length > 0) {
      const shownOrgs = orgList.length <= 3 ? orgList.join(', ') : `${orgList.slice(0, 2).join(', ')} +${String(orgList.length - 2)}`;
      disclosureParts.push(zh ? `仅组织: ${shownOrgs}` : `org: ${shownOrgs}`);
    }
    if (excludedByLanguage && languageDisplayList.length > 0) {
      const shownLangs =
        languageDisplayList.length <= 3
          ? languageDisplayList.join(', ')
          : `${languageDisplayList.slice(0, 2).join(', ')} +${String(languageDisplayList.length - 2)}`;
      disclosureParts.push(zh ? `仅语言: ${shownLangs}` : `lang: ${shownLangs}`);
    }
    if (excludedByMinStars) {
      disclosureParts.push(`${zh ? '星标' : 'stars'} ≥ ${formatInt(filters.minStars)}`);
    }
    if (excludedBySelfMerged) {
      disclosureParts.push(zh ? '排除自行合并' : 'self-merged excluded');
    }
    if (hiddenBlacklistedRepos.size > 0) {
      const count = hiddenBlacklistedRepos.size;
      disclosureParts.push(zh ? `隐藏 ${count} 个仓库` : `${count} ${count === 1 ? 'repo' : 'repos'} hidden`);
    }
    // Invariant safeguard: whenever shownCount < activeTotal, disclosure must never be empty.
    if (disclosureParts.length === 0) {
      disclosureParts.push(zh ? '已应用筛选' : 'display filters active');
    }
  }

  const disclosureText = disclosureParts.length > 0 ? disclosureParts.join(' · ') : null;

  return {
    activeTotal,
    shownCount,
    filteredEntries,
    disclosureParts,
    disclosureText,
  };
}

/**
 * Aggregate filtered PR entries into Top N external repositories sorted by:
 * 1. PR count descending
 * 2. Stars descending
 * 3. Repository full name ascending (code-unit order)
 */
export function aggregateTopRepos(
  entries: readonly ProofIndexEntry[],
  topN: number,
): readonly RepoAggregate[] {
  const byRepo = new Map<
    number,
    {
      repoId: number;
      repoFullName: string;
      latestMergedAt: string;
      prCount: number;
      stars: number;
      primaryLanguage: string | null;
      upstreamStatus: UpstreamStatus;
      additions: number;
      deletions: number;
    }
  >();

  for (const entry of entries) {
    const existing = byRepo.get(entry.repoId);
    if (existing === undefined) {
      byRepo.set(entry.repoId, {
        repoId: entry.repoId,
        repoFullName: entry.repoFullName,
        latestMergedAt: entry.mergedAt,
        prCount: 1,
        stars: entry.starsAtCapture,
        primaryLanguage: entry.primaryLanguage,
        upstreamStatus: entry.upstreamStatus,
        additions: entry.additions,
        deletions: entry.deletions,
      });
      continue;
    }

    existing.prCount += 1;
    existing.additions += entry.additions;
    existing.deletions += entry.deletions;

    if (entry.starsAtCapture > existing.stars) {
      existing.stars = entry.starsAtCapture;
    }

    if (entry.mergedAt >= existing.latestMergedAt) {
      existing.latestMergedAt = entry.mergedAt;
      existing.repoFullName = entry.repoFullName;
      if (entry.primaryLanguage !== null) {
        existing.primaryLanguage = entry.primaryLanguage;
      }
    } else if (existing.primaryLanguage === null && entry.primaryLanguage !== null) {
      existing.primaryLanguage = entry.primaryLanguage;
    }

    if (UPSTREAM_SEVERITY[entry.upstreamStatus] > UPSTREAM_SEVERITY[existing.upstreamStatus]) {
      existing.upstreamStatus = entry.upstreamStatus;
    }
  }

  const all = [...byRepo.values()].map<RepoAggregate>((item) => ({
    repoId: item.repoId,
    repoFullName: item.repoFullName,
    prCount: item.prCount,
    stars: item.stars,
    primaryLanguage: item.primaryLanguage,
    upstreamStatus: item.upstreamStatus,
    additions: item.additions,
    deletions: item.deletions,
  }));

  all.sort((a, b) => {
    if (b.prCount !== a.prCount) {
      return b.prCount - a.prCount;
    }
    if (b.stars !== a.stars) {
      return b.stars - a.stars;
    }
    return compareCodeUnits(a.repoFullName, b.repoFullName);
  });

  const clampedTop = Math.max(1, Math.min(20, Math.floor(topN)));
  return all.slice(0, clampedTop);
}

/**
 * Compute unique repository count and upstream health breakdown across entries.
 */
export function computeRepoHealthSummary(
  entries: readonly ProofIndexEntry[],
): RepoHealthSummary {
  const statusByRepo = new Map<number, UpstreamStatus>();

  for (const entry of entries) {
    const prev = statusByRepo.get(entry.repoId);
    if (prev === undefined || UPSTREAM_SEVERITY[entry.upstreamStatus] > UPSTREAM_SEVERITY[prev]) {
      statusByRepo.set(entry.repoId, entry.upstreamStatus);
    }
  }

  let aliveRepos = 0;
  let archivedRepos = 0;
  let goneRepos = 0;
  let unknownRepos = 0;

  for (const status of statusByRepo.values()) {
    switch (status) {
      case 'alive':
        aliveRepos += 1;
        break;
      case 'archived':
        archivedRepos += 1;
        break;
      case 'gone':
        goneRepos += 1;
        break;
      case 'unknown':
        unknownRepos += 1;
        break;
    }
  }

  return {
    uniqueRepos: statusByRepo.size,
    aliveRepos,
    archivedRepos,
    goneRepos,
    unknownRepos,
  };
}

/**
 * Compute optional unsigned author metrics per RFC §11.4:
 * - mergeRate = MERGED / (MERGED + CLOSED), strictly excluding OPEN
 * - medianMergeTimeHours = median(mergedAt - createdAt) across MERGED PRs
 */
export function computeUnsignedStats(
  index: ProofIndex,
  statsOnly: StatsOnlyLedger,
): UnsignedStatsMetrics {
  const mergedCount = index.length;

  let openCount = 0;
  let closedUnmergedCount = 0;
  if (statsOnly.entries.length > 0) {
    for (const entry of statsOnly.entries) {
      if (entry.state === 'OPEN') {
        openCount += 1;
      } else if (entry.state === 'CLOSED') {
        closedUnmergedCount += 1;
      }
    }
  } else {
    openCount = statsOnly.summary.openCount;
    closedUnmergedCount = statsOnly.summary.closedUnmergedCount;
  }

  const resolvedDenominator = mergedCount + closedUnmergedCount;
  const mergeRate = resolvedDenominator > 0 ? mergedCount / resolvedDenominator : null;

  const durationsMs: number[] = [];
  for (const entry of index) {
    const createdMs = Date.parse(entry.createdAt);
    const mergedMs = Date.parse(entry.mergedAt);
    if (Number.isFinite(createdMs) && Number.isFinite(mergedMs)) {
      durationsMs.push(Math.max(0, mergedMs - createdMs));
    }
  }

  let medianMergeTimeHours: number | null = null;
  if (durationsMs.length > 0) {
    durationsMs.sort((a, b) => a - b);
    const mid = Math.floor(durationsMs.length / 2);
    const medianMs =
      durationsMs.length % 2 === 1
        ? (durationsMs[mid] ?? 0)
        : ((durationsMs[mid - 1] ?? 0) + (durationsMs[mid] ?? 0)) / 2;
    medianMergeTimeHours = medianMs / 3_600_000;
  } else if (statsOnly.summary.medianMergeTimeHours !== null) {
    medianMergeTimeHours = statsOnly.summary.medianMergeTimeHours;
  }

  return {
    mergedCount,
    closedUnmergedCount,
    openCount,
    mergeRate,
    medianMergeTimeHours,
  };
}

/**
 * Extract `YYYY-MM-DD` from an ISO-8601 timestamp deterministically.
 */
export function extractSyncDate(isoTimestamp: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(isoTimestamp.trim());
  return match?.[1] ?? 'unknown';
}

/**
 * Deterministic locale-independent integer formatting (e.g. `1234` -> `1,234`).
 */
export function formatInt(value: number): string {
  const n = Math.trunc(value);
  const sign = n < 0 ? '-' : '';
  const digits = String(Math.abs(n));
  let result = '';
  for (let i = 0; i < digits.length; i += 1) {
    if (i > 0 && (digits.length - i) % 3 === 0) {
      result += ',';
    }
    result += digits.charAt(i);
  }
  return `${sign}${result}`;
}

/**
 * Compact star / count formatter (`999` -> `999`, `14200` -> `14.2k`, `1500000` -> `1.5M`).
 */
export function formatCompactCount(value: number): string {
  const n = Math.max(0, Math.trunc(value));
  if (n < 1_000) {
    return String(n);
  }
  if (n < 1_000_000) {
    const k = n / 1_000;
    const formatted = n >= 100_000 ? Math.round(k).toString() : k.toFixed(1).replace(/\.0$/, '');
    return `${formatted}k`;
  }
  const m = n / 1_000_000;
  return `${m.toFixed(1).replace(/\.0$/, '')}M`;
}

/**
 * Format merge rate ratio in `[0, 1]` as percentage string (`0.842` -> `84.2%`, `0.8` -> `80%`).
 */
export function formatMergeRate(rate: number | null): string {
  if (rate === null || !Number.isFinite(rate)) {
    return '—';
  }
  const pct = Math.max(0, Math.min(100, rate * 100));
  const rounded = Math.round(pct * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}%`;
}

/**
 * Format median merge duration in hours into compact engineering notation (`42m`, `6.5h`, `3.2d`).
 */
export function formatDurationHours(hours: number | null, locale: CardLocale = 'en'): string {
  const zh = locale === 'zh-CN';
  if (hours === null || !Number.isFinite(hours) || hours < 0) {
    return '—';
  }
  if (hours < 1) {
    const mins = Math.round(hours * 60);
    if (zh) return mins < 1 ? '不足 1 分钟' : `${mins} 分钟`;
    return mins < 1 ? '<1m' : `${mins}m`;
  }
  if (hours < 48) {
    const rounded = Math.round(hours * 10) / 10;
    return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}${zh ? ' 小时' : 'h'}`;
  }
  const days = hours / 24;
  const rounded = Math.round(days * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)}${zh ? ' 天' : 'd'}`;
}

function toFeaturedPrItem(entry: ProofIndexEntry, pinned: boolean): FeaturedPrItem {
  const mergedDate = extractSyncDate(entry.mergedAt);
  const mergedMonth = /^\d{4}-\d{2}/.exec(mergedDate)?.[0] ?? mergedDate;
  return {
    recordId: entry.recordId,
    repoFullName: entry.repoFullName,
    prNumber: entry.prNumber,
    title: entry.title,
    stars: entry.starsAtCapture,
    primaryLanguage: entry.primaryLanguage,
    additions: entry.additions,
    deletions: entry.deletions,
    mergedDate,
    mergedMonth,
    upstreamStatus: entry.upstreamStatus,
    hasWebFlowReceipt: entry.hasWebFlowReceipt,
    pinned,
    url: `https://github.com/${entry.repoFullName}/pull/${String(entry.prNumber)}`,
  };
}

function scoreFeaturedCandidate(entry: ProofIndexEntry): number {
  const starsScore = Math.log10(Math.max(10, entry.starsAtCapture + 10)) * 22;
  const changedLines = Math.max(0, entry.additions) + Math.max(0, entry.deletions);
  const deltaScore = Math.min(24, Math.log2(changedLines + 1) * 3.5);
  const titleLower = entry.title.trim().toLowerCase();
  const substantiveBonus = /^(feat|fix|perf|refactor|sec|security|crypto|core)\b/.test(titleLower)
    ? 6
    : /^(docs|typo|chore)\b/.test(titleLower)
      ? -4
      : 0;
  const aliveBonus = entry.upstreamStatus === 'alive' ? 4 : 0;
  const receiptBonus = entry.hasWebFlowReceipt ? 2 : 0;
  return starsScore + deltaScore + substantiveBonus + aliveBonus + receiptBonus;
}

/**
 * Deterministically pick standout merged PRs from verified filtered entries.
 * - Explicitly pinned `owner/repo#number` entries appear first (only if present in `entries`).
 * - Remaining slots are auto-selected by impact score while preferring distinct repositories.
 */
export function selectFeaturedPrs(
  entries: readonly ProofIndexEntry[],
  count: number,
  pinnedPrs: readonly string[] = [],
): readonly FeaturedPrItem[] {
  const limit = Math.max(0, Math.min(5, Math.floor(count)));
  if (limit === 0 || entries.length === 0) {
    return [];
  }

  const byRef = new Map<string, ProofIndexEntry>();
  for (const entry of entries) {
    byRef.set(`${entry.repoFullName.toLowerCase()}#${String(entry.prNumber)}`, entry);
  }

  const chosen: FeaturedPrItem[] = [];
  const usedIds = new Set<string>();
  const usedRepoIds = new Set<number>();

  for (const pin of pinnedPrs) {
    if (chosen.length >= limit) break;
    const matched = byRef.get(pin.trim().toLowerCase());
    if (matched !== undefined && !usedIds.has(matched.recordId)) {
      chosen.push(toFeaturedPrItem(matched, true));
      usedIds.add(matched.recordId);
      usedRepoIds.add(matched.repoId);
    }
  }

  if (chosen.length >= limit) {
    return chosen;
  }

  const scored = entries
    .filter((entry) => !usedIds.has(entry.recordId))
    .map((entry) => ({ entry, score: scoreFeaturedCandidate(entry) }))
    .sort((a, b) => {
      if (Math.abs(b.score - a.score) > 1e-6) {
        return b.score - a.score;
      }
      if (b.entry.mergedAt !== a.entry.mergedAt) {
        return compareCodeUnits(b.entry.mergedAt, a.entry.mergedAt);
      }
      return compareCodeUnits(a.entry.recordId, b.entry.recordId);
    });

  // Pass 1: maximize repository diversity
  for (const item of scored) {
    if (chosen.length >= limit) break;
    if (!usedRepoIds.has(item.entry.repoId)) {
      chosen.push(toFeaturedPrItem(item.entry, false));
      usedIds.add(item.entry.recordId);
      usedRepoIds.add(item.entry.repoId);
    }
  }

  // Pass 2: fill any remaining slots if contributor has fewer unique repos than limit
  for (const item of scored) {
    if (chosen.length >= limit) break;
    if (!usedIds.has(item.entry.recordId)) {
      chosen.push(toFeaturedPrItem(item.entry, false));
      usedIds.add(item.entry.recordId);
    }
  }

  return chosen;
}

const SAFE_GITHUB_PR_URL_REGEX =
  /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/[1-9]\d*$/;

function sanitizeMarkdownInline(raw: string): string {
  return sanitizeText(raw)
    .replaceAll('\\', '\\\\')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('[', '\\[')
    .replaceAll(']', '\\]')
    .replaceAll('(', '\\(')
    .replaceAll(')', '\\)')
    .replaceAll('|', '\\|')
    .replaceAll('*', '\\*')
    .replaceAll('_', '\\_')
    .replaceAll('~', '\\~')
    .replaceAll('`', "'");
}

function buildFeaturedPrMarkdownItems(featured: readonly FeaturedPrItem[]): readonly string[] {
  const items: string[] = [];
  for (const pr of featured) {
    if (!SAFE_GITHUB_PR_URL_REGEX.test(pr.url)) continue;
    const cleanTitle = sanitizeMarkdownInline(pr.title);
    const safeRepo = sanitizeMarkdownInline(pr.repoFullName);
    const stars = formatCompactCount(pr.stars);
    const delta = `+${formatInt(pr.additions)} / -${formatInt(pr.deletions)}`;
    items.push(
      `- **[${safeRepo}#${String(pr.prNumber)}](${pr.url})** — ${cleanTitle} (\`★ ${stars}\` · \`${delta}\` · ${pr.mergedMonth})`,
    );
  }
  return items;
}

/**
 * Format featured merged PRs as clean, clickable Markdown links (usable right beneath
 * a GitReceipt profile card in README.md or published to `cards/featured-prs.md`).
 */
export function formatFeaturedPrsMarkdown(
  featured: readonly FeaturedPrItem[],
  locale: CardLocale = 'en',
): string {
  const items = buildFeaturedPrMarkdownItems(featured);
  if (items.length === 0) {
    return '';
  }
  const zh = locale === 'zh-CN';
  const heading = zh ? '### 代表性外部开源 PR' : '### Featured External PRs';
  return [heading, '', ...items, ''].join('\n');
}

/**
 * Format featured merged PRs inside a GitHub-safe collapsible `<details>` block
 * for embedding between `<!-- GITRECEIPT:FEATURED:START -->` and `<!-- GITRECEIPT:FEATURED:END -->`.
 */
export function formatFeaturedPrsCollapsibleBlock(
  featured: readonly FeaturedPrItem[],
  locale: CardLocale = 'en',
): string {
  const items = buildFeaturedPrMarkdownItems(featured);
  if (items.length === 0) {
    return '';
  }
  const zh = locale === 'zh-CN';
  const summary = zh
    ? `代表性外部开源 PR（${String(items.length)} 条，点击展开直达原 PR）`
    : `Featured external PRs (${String(items.length)} — click to open directly on GitHub)`;
  return [
    '<details>',
    `<summary>${summary}</summary>`,
    '',
    ...items,
    '',
    '</details>',
  ].join('\n');
}
