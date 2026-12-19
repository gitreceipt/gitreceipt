import { escapeXml, sanitizeText } from './escape.js';
import {
  aggregateTopRepos,
  applyDisplayFilters,
  computeRepoHealthSummary,
  computeUnsignedStats,
  extractSyncDate,
  formatInt,
} from './metrics.js';
import { getTheme, type PreparedRenderContext } from './themes/index.js';
import type {
  AppliedFilterResult,
  CardAnchorStatus,
  ColorMode,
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
  const segments: string[] = [
    `GitReceipt card for @${options.safeLogin}`,
    `External Merged PRs: ${options.appliedFilters.shownCount}/${options.appliedFilters.activeTotal}`,
    options.isBackfilling
      ? `Backfilling: ${options.backfillProcessed}/${options.backfillDiscovered}`
      : `Synced: ${options.syncDate}`,
    `Mode: ${options.attestationMode}`,
  ];

  if (
    options.headSeq !== null &&
    options.headDigestPrefix !== null &&
    options.headDigestPrefix.length > 0
  ) {
    segments.push(`Head: #${options.headSeq} (${options.headDigestPrefix})`);
  }

  if (options.anchorStatus === 'confirmed' && options.bitcoinBlockHeight !== null) {
    segments.push(`Anchor: BTC #${options.bitcoinBlockHeight}`);
  } else if (options.anchorStatus === 'pending') {
    segments.push('Anchor: pending');
  }

  if (options.originReceiptCount > 0) {
    const ratio =
      options.originReceiptCount <= options.appliedFilters.shownCount
        ? `${options.originReceiptCount}/${options.appliedFilters.shownCount}`
        : String(options.originReceiptCount);
    segments.push(`Origin Receipts: ${ratio}`);
  }

  if (options.appliedFilters.disclosureText !== null) {
    segments.push(`Filters: ${options.appliedFilters.disclosureText}`);
  }

  return escapeXml(sanitizeText(segments.join(' | ')));
}

function prepareContext(
  input: RenderCardInput,
  mode: ColorMode,
  appliedFilters: AppliedFilterResult,
): PreparedRenderContext {
  const { manifest, index, statsOnly, headMeta } = input;
  const syncDate = extractSyncDate(manifest.generatedAt);
  const isBackfilling = manifest.syncState.backfillCompleted === false;
  const backfillProcessed = manifest.syncState.backfillProgress.processed;
  const backfillDiscovered = manifest.syncState.backfillProgress.discovered;

  const syncStatusText = isBackfilling
    ? `Backfilling ${formatInt(backfillProcessed)}/${formatInt(backfillDiscovered)}`
    : `Synced ${syncDate}`;

  const isAttested = manifest.attestationMode === 'p1-attested';

  // Code-point-safe 8-character prefix slice so surrogate pairs are never torn apart.
  const headDigestPrefix =
    headMeta !== null && headMeta !== undefined
      ? Array.from(sanitizeText(headMeta.headDigestPrefix)).slice(0, 8).join('')
      : null;
  const headSeq =
    headMeta !== null && headMeta !== undefined && Number.isFinite(headMeta.headSeq)
      ? Math.trunc(headMeta.headSeq)
      : null;

  const { anchorStatus, bitcoinBlockHeight } = resolveAnchorState(input);
  const originReceiptCount = resolveOriginReceiptCount(input, appliedFilters);

  const health = computeRepoHealthSummary(appliedFilters.filteredEntries);
  const topRepos = aggregateTopRepos(
    appliedFilters.filteredEntries,
    manifest.displayFilters.topRepos,
  );

  const showUnsignedStats =
    manifest.displayFilters.showStats === true && statsOnly !== null && statsOnly !== undefined;
  const unsignedStats = showUnsignedStats ? computeUnsignedStats(index, statsOnly) : null;

  const sanitizedLogin = sanitizeText(manifest.contributor.login);
  const titleText = escapeXml(
    sanitizeText(`GitReceipt — @${manifest.contributor.login} External Merged PRs`),
  );
  const descText = buildDescription({
    safeLogin: sanitizedLogin,
    appliedFilters,
    syncDate,
    isBackfilling,
    backfillProcessed,
    backfillDiscovered,
    attestationMode: manifest.attestationMode,
    headSeq,
    headDigestPrefix,
    anchorStatus,
    bitcoinBlockHeight,
    originReceiptCount,
  });

  return {
    mode,
    loginRaw: manifest.contributor.login,
    generatedAt: manifest.generatedAt,
    syncDate,
    isBackfilling,
    backfillProcessed,
    backfillDiscovered,
    syncStatusText,
    attestationMode: manifest.attestationMode,
    isAttested,
    headSeq,
    headDigestPrefix,
    anchorStatus,
    bitcoinBlockHeight,
    originReceiptCount,
    appliedFilters,
    health,
    topRepos,
    unsignedStats,
    titleText,
    descText,
  };
}

/**
 * Pure-function static light/dark SVG card renderer for GitReceipt.
 * Produces paired self-contained `lightSvg` and `darkSvg` strings along with
 * exact `appliedFilters` metadata and mandatory filter disclosure text.
 */
export function renderCards(input: RenderCardInput): RenderCardOutput {
  const appliedFilters = applyDisplayFilters(input.index, {
    minStars: input.manifest.displayFilters.minStars,
    excludeSelfMerged: input.manifest.displayFilters.excludeSelfMerged,
    blacklistedRepoIds: input.manifest.displayFilters.blacklistedRepoIds,
  });

  const theme = getTheme(input.theme);
  const lightSvg = theme.render(prepareContext(input, 'light', appliedFilters));
  const darkSvg = theme.render(prepareContext(input, 'dark', appliedFilters));

  return {
    lightSvg,
    darkSvg,
    appliedFilters,
  };
}
