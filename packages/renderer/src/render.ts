import type { CardLocale } from '@gitreceipt/protocol';

import { escapeXml, sanitizeText } from './escape.js';
import { CARD_LABELS } from './labels.js';
import {
  aggregateTopRepos,
  applyDisplayFilters,
  computeRepoHealthSummary,
  computeUnsignedStats,
  extractSyncDate,
  formatInt,
  selectFeaturedPrs,
} from './metrics.js';
import { getTheme, resolveAccentColor, type PreparedRenderContext } from './themes/index.js';
import type {
  AppliedFilterResult,
  CardAnchorStatus,
  ColorMode,
  FeaturedPrItem,
  RenderCardInput,
  RenderCardOutput,
} from './types.js';

function resolveAnchorState(input: RenderCardInput): {
  readonly anchorStatus: CardAnchorStatus;
  readonly bitcoinBlockHeight: number | null;
} {
  const explicit = input.anchorMeta;
  if (explicit !== null && explicit !== undefined) {
    if (
      explicit.status === 'confirmed' &&
      explicit.bitcoinBlockHeight !== null &&
      explicit.bitcoinBlockHeight !== undefined &&
      Number.isFinite(explicit.bitcoinBlockHeight) &&
      explicit.bitcoinBlockHeight > 0
    ) {
      return {
        anchorStatus: 'confirmed',
        bitcoinBlockHeight: Math.trunc(explicit.bitcoinBlockHeight),
      };
    }
    if (explicit.status === 'pending') {
      return { anchorStatus: 'pending', bitcoinBlockHeight: null };
    }
    return { anchorStatus: 'none', bitcoinBlockHeight: null };
  }

  const manifestHeight = input.manifest.stats.latestConfirmedBitcoinBlock;
  if (manifestHeight !== null && Number.isFinite(manifestHeight) && manifestHeight > 0) {
    return { anchorStatus: 'confirmed', bitcoinBlockHeight: Math.trunc(manifestHeight) };
  }

  let maxEntryHeight: number | null = null;
  let hasPendingEntry = false;
  for (const entry of input.index) {
    if (
      entry.anchorStatus === 'confirmed' &&
      entry.bitcoinBlockHeight !== null &&
      Number.isFinite(entry.bitcoinBlockHeight) &&
      entry.bitcoinBlockHeight > 0
    ) {
      const h = Math.trunc(entry.bitcoinBlockHeight);
      if (maxEntryHeight === null || h > maxEntryHeight) {
        maxEntryHeight = h;
      }
    } else if (entry.anchorStatus === 'pending') {
      hasPendingEntry = true;
    }
  }

  if (maxEntryHeight !== null) {
    return { anchorStatus: 'confirmed', bitcoinBlockHeight: maxEntryHeight };
  }
  if (input.manifest.stats.pendingAnchorRecords > 0 || hasPendingEntry) {
    return { anchorStatus: 'pending', bitcoinBlockHeight: null };
  }
  return { anchorStatus: 'none', bitcoinBlockHeight: null };
}

function resolveOriginReceiptCount(
  input: RenderCardInput,
  appliedFilters: AppliedFilterResult,
): number {
  if (appliedFilters.shownCount <= 0) {
    return 0;
  }
  if (
    input.originReceiptCount !== null &&
    input.originReceiptCount !== undefined &&
    Number.isFinite(input.originReceiptCount)
  ) {
    return Math.max(0, Math.trunc(input.originReceiptCount));
  }
  let count = 0;
  for (const entry of appliedFilters.filteredEntries) {
    if (entry.hasWebFlowReceipt) {
      count += 1;
    }
  }
  return count;
}

function buildDescription(options: {
  locale: CardLocale;
  safeLogin: string;
  appliedFilters: AppliedFilterResult;
  syncDate: string;
  isBackfilling: boolean;
  backfillProcessed: number;
  backfillDiscovered: number;
  attestationMode: string;
  headSeq: number | null;
  headDigestPrefix: string | null;
  anchorStatus: CardAnchorStatus;
  bitcoinBlockHeight: number | null;
  originReceiptCount: number;
}): string {
  const zh = options.locale === 'zh-CN';
  const labels = CARD_LABELS[options.locale];
  const segments: string[] = [
    zh ? `@${options.safeLogin} 的 GitReceipt 贡献凭条` : `GitReceipt card for @${options.safeLogin}`,
    `${labels.merged}: ${options.appliedFilters.shownCount}/${options.appliedFilters.activeTotal}`,
    options.isBackfilling
      ? `${labels.backfilling}: ${options.backfillProcessed}/${options.backfillDiscovered}`
      : `${labels.synced}: ${options.syncDate}`,
    `${zh ? '模式' : 'Mode'}: ${options.attestationMode}`,
  ];

  if (
    options.headSeq !== null &&
    options.headDigestPrefix !== null &&
    options.headDigestPrefix.length > 0
  ) {
    segments.push(`${labels.head}: #${options.headSeq} (${options.headDigestPrefix})`);
  }

  if (options.anchorStatus === 'confirmed' && options.bitcoinBlockHeight !== null) {
    segments.push(`${zh ? '锚定' : 'Anchor'}: OTS #${options.bitcoinBlockHeight}`);
  } else if (options.anchorStatus === 'pending') {
    segments.push(zh ? '锚定中' : 'Anchor: pending');
  }

  if (options.originReceiptCount > 0) {
    const ratio =
      options.originReceiptCount <= options.appliedFilters.shownCount
        ? `${options.originReceiptCount}/${options.appliedFilters.shownCount}`
        : String(options.originReceiptCount);
    segments.push(`${zh ? '来源回执' : 'Origin Receipts'}: ${ratio}`);
  }

  if (options.appliedFilters.disclosureText !== null) {
    segments.push(`${zh ? '筛选条件' : 'Filters'}: ${options.appliedFilters.disclosureText}`);
  }

  return escapeXml(sanitizeText(segments.join(' | ')));
}

function prepareContext(
  input: RenderCardInput,
  mode: ColorMode,
  appliedFilters: AppliedFilterResult,
  featuredPrs: readonly FeaturedPrItem[],
): PreparedRenderContext {
  const { manifest, index, statsOnly, headMeta, locale = 'en' } = input;
  const labels = CARD_LABELS[locale];
  const syncDate = extractSyncDate(manifest.generatedAt);
  const isBackfilling = manifest.syncState.backfillCompleted === false;
  const backfillProcessed = manifest.syncState.backfillProgress.processed;
  const backfillDiscovered = manifest.syncState.backfillProgress.discovered;

  const syncStatusText = isBackfilling
    ? `${labels.backfilling} ${formatInt(backfillProcessed)}/${formatInt(backfillDiscovered)}`
    : `${labels.synced} ${syncDate}`;

  const isPreview = input.preview === true;
  const isAttested = !isPreview && manifest.attestationMode === 'p1-attested';

  // Code-point-safe 8-character prefix slice so surrogate pairs are never torn apart.
  const headDigestPrefix =
    !isPreview && headMeta !== null && headMeta !== undefined
      ? Array.from(sanitizeText(headMeta.headDigestPrefix)).slice(0, 8).join('')
      : null;
  const headSeq =
    !isPreview && headMeta !== null && headMeta !== undefined && Number.isFinite(headMeta.headSeq)
      ? Math.trunc(headMeta.headSeq)
      : null;

  const { anchorStatus, bitcoinBlockHeight } = isPreview
    ? { anchorStatus: 'none' as const, bitcoinBlockHeight: null }
    : resolveAnchorState(input);
  const originReceiptCount = isPreview ? 0 : resolveOriginReceiptCount(input, appliedFilters);

  const health = computeRepoHealthSummary(appliedFilters.filteredEntries);
  const topRepos = aggregateTopRepos(
    appliedFilters.filteredEntries,
    manifest.displayFilters.topRepos,
  );

  let totalAdditions = 0;
  let totalDeletions = 0;
  const langCounts = new Map<string, number>();
  for (const entry of appliedFilters.filteredEntries) {
    totalAdditions += Math.max(0, entry.additions);
    totalDeletions += Math.max(0, entry.deletions);
    if (entry.primaryLanguage) {
      langCounts.set(entry.primaryLanguage, (langCounts.get(entry.primaryLanguage) ?? 0) + 1);
    }
  }
  const topLanguages = [...langCounts.entries()]
    .sort((a, b) => (b[1] !== a[1] ? b[1] - a[1] : a[0] < b[0] ? -1 : 1))
    .map(([lang]) => lang);

  const rawAccent = input.accent !== undefined ? input.accent : manifest.displayFilters.accent;
  const accent = resolveAccentColor(rawAccent, mode);

  const rawCustomTitle =
    input.customTitle !== undefined ? input.customTitle : manifest.displayFilters.customTitle;
  const customTitle =
    rawCustomTitle !== null && rawCustomTitle !== undefined && sanitizeText(rawCustomTitle).length > 0
      ? sanitizeText(rawCustomTitle)
      : null;

  const showUnsignedStats =
    manifest.displayFilters.showStats === true && statsOnly !== null && statsOnly !== undefined;
  const unsignedStats = showUnsignedStats ? computeUnsignedStats(index, statsOnly) : null;

  const sanitizedLogin = sanitizeText(manifest.contributor.login);
  const titleText = escapeXml(
    sanitizeText(`GitReceipt — @${manifest.contributor.login} ${labels.merged}`),
  );
  const descText = buildDescription({
    locale,
    safeLogin: sanitizedLogin,
    appliedFilters,
    syncDate,
    isBackfilling,
    backfillProcessed,
    backfillDiscovered,
    attestationMode: isPreview ? 'unsigned-preview' : manifest.attestationMode,
    headSeq,
    headDigestPrefix,
    anchorStatus,
    bitcoinBlockHeight,
    originReceiptCount,
  });

  return {
    mode,
    locale,
    labels,
    loginRaw: manifest.contributor.login,
    generatedAt: manifest.generatedAt,
    syncDate,
    isBackfilling,
    backfillProcessed,
    backfillDiscovered,
    syncStatusText,
    attestationMode: manifest.attestationMode,
    isAttested,
    isPreview,
    headSeq,
    headDigestPrefix,
    anchorStatus,
    bitcoinBlockHeight,
    originReceiptCount,
    appliedFilters,
    health,
    topRepos,
    featuredPrs,
    accent,
    customTitle,
    totalAdditions,
    totalDeletions,
    topLanguages,
    unsignedStats,
    titleText,
    descText,
  };
}

/**
 * Pure-function static light/dark SVG card renderer for GitReceipt.
 * Produces paired self-contained `lightSvg` and `darkSvg` strings along with
 * exact `appliedFilters` metadata, mandatory filter disclosure text, and selected featured PRs.
 */
export function renderCards(input: RenderCardInput): RenderCardOutput {
  const effectiveYear = input.year !== undefined ? input.year : manifestYear(input);
  const effectiveOrgs =
    input.orgs !== undefined ? input.orgs : (input.manifest.displayFilters.orgs ?? []);
  const effectiveLanguages =
    input.languages !== undefined
      ? input.languages
      : (input.manifest.displayFilters.languages ?? []);
  const appliedFilters = applyDisplayFilters(
    input.index,
    {
      minStars: input.manifest.displayFilters.minStars,
      excludeSelfMerged: input.manifest.displayFilters.excludeSelfMerged,
      blacklistedRepoIds: input.manifest.displayFilters.blacklistedRepoIds,
      year: effectiveYear,
      orgs: effectiveOrgs,
      languages: effectiveLanguages,
    },
    input.locale,
  );

  const pinnedPrs =
    input.pinnedPrs !== undefined
      ? input.pinnedPrs
      : (input.manifest.displayFilters.pinnedPrs ?? []);
  const explicitFeatured =
    input.featuredPrs !== undefined ? input.featuredPrs : input.manifest.displayFilters.featuredPrs;
  const featuredCount =
    explicitFeatured !== undefined
      ? explicitFeatured
      : pinnedPrs.length > 0
        ? pinnedPrs.length
        : input.theme === 'portfolio'
          ? 3
          : 0;
  const featuredPrs = selectFeaturedPrs(appliedFilters.filteredEntries, featuredCount, pinnedPrs);

  const theme = getTheme(input.theme);
  const lightSvg = theme.render(prepareContext(input, 'light', appliedFilters, featuredPrs));
  const darkSvg = theme.render(prepareContext(input, 'dark', appliedFilters, featuredPrs));

  return {
    lightSvg,
    darkSvg,
    appliedFilters,
    featuredPrs,
  };
}

function manifestYear(input: RenderCardInput): number | null {
  return input.manifest.displayFilters.year ?? null;
}
