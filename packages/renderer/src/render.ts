import type { UpstreamStatus } from '@gitreceipt/protocol';

import { escapeXml, formatSafeText, sanitizeText } from './escape.js';
import {
  aggregateTopRepos,
  applyDisplayFilters,
  computeRepoHealthSummary,
  computeUnsignedStats,
  extractSyncDate,
  formatCompactCount,
  formatDurationHours,
  formatInt,
  formatMergeRate,
} from './metrics.js';
import { getTheme, resolveLanguageColor, type ThemeDefinition, type ThemePalette } from './themes/index.js';
import type {
  AppliedFilterResult,
  ColorMode,
  RenderCardInput,
  RenderCardOutput,
  RepoAggregate,
  UnsignedStatsMetrics,
} from './types.js';

const CARD_WIDTH = 560;
const PAD_X = 24;
const INNER_WIDTH = CARD_WIDTH - PAD_X * 2; // 512

/**
 * Estimate pill rectangle width with safe breathing room across system fonts.
 */
function estimatePillWidth(label: string, hasDot: boolean, charWidth = 6.6): number {
  const textWidth = Math.ceil(label.length * charWidth);
  return textWidth + (hasDot ? 28 : 18);
}

/**
 * Crisp 16x16 GitHub PR-Merged vector path (pure inline SVG, zero external assets).
 */
function renderMergeIcon(x: number, y: number, color: string): string {
  return [
    `<g transform="translate(${x}, ${y})" fill="${color}">`,
    `<path fill-rule="evenodd" d="M5.45 5.154A4.25 4.25 0 0 0 9.25 7.5h1.378a2.251 2.251 0 1 1 0 1.5H9.25A5.734 5.734 0 0 1 5 7.123v3.505a2.25 2.25 0 1 1-1.5 0V5.372a2.25 2.25 0 1 1 1.95-.218ZM4.25 13.5a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5Zm8.5-4.5a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5ZM5 3.25a.75.75 0 1 0-1.5 0 .75.75 0 0 0 1.5 0Z"/>`,
    `</g>`,
  ].join('');
}

function renderStatusPill(options: {
  rightX: number;
  centerY: number;
  label: string;
  bg: string;
  border: string | null;
  textColor: string;
  dotColor: string | null;
  radius: number;
  fontFamily: string;
  fontSize?: number;
  charWidth?: number;
}): string {
  const fontSize = options.fontSize ?? 10.5;
  const height = fontSize <= 10 ? 18 : 22;
  const width = estimatePillWidth(options.label, options.dotColor !== null, options.charWidth ?? 6.5);
  const x = options.rightX - width;
  const y = options.centerY - height / 2;
  const strokeAttr = options.border !== null ? ` stroke="${options.border}" stroke-width="1"` : '';

  const parts: string[] = [
    `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${options.radius}" fill="${options.bg}"${strokeAttr}/>`,
  ];

  if (options.dotColor !== null) {
    parts.push(`<circle cx="${x + 11}" cy="${options.centerY}" r="3" fill="${options.dotColor}"/>`);
    parts.push(
      `<text x="${x + 19}" y="${options.centerY + 3.5}" font-family="${options.fontFamily}" font-size="${fontSize}" font-weight="500" fill="${options.textColor}">${escapeXml(options.label)}</text>`,
    );
  } else {
    parts.push(
      `<text x="${x + width / 2}" y="${options.centerY + 3.4}" text-anchor="middle" font-family="${options.fontFamily}" font-size="${fontSize}" font-weight="500" fill="${options.textColor}">${escapeXml(options.label)}</text>`,
    );
  }

  return parts.join('');
}

function renderRepoUpstreamBadge(
  status: UpstreamStatus,
  rightX: number,
  centerY: number,
  palette: ThemePalette,
  theme: ThemeDefinition,
): string {
  if (status === 'archived') {
    return renderStatusPill({
      rightX,
      centerY,
      label: 'archived',
      bg: palette.statusWarnBg,
      border: null,
      textColor: palette.statusWarn,
      dotColor: null,
      radius: theme.pillRadius,
      fontFamily: theme.monoFont,
      fontSize: 9.5,
      charWidth: 6.1,
    });
  }
  if (status === 'gone') {
    return renderStatusPill({
      rightX,
      centerY,
      label: 'unavailable',
      bg: palette.statusGoneBg,
      border: null,
      textColor: palette.statusGone,
      dotColor: null,
      radius: theme.pillRadius,
      fontFamily: theme.monoFont,
      fontSize: 9.5,
      charWidth: 6.1,
    });
  }
  return '';
}

function renderHeader(options: {
  theme: ThemeDefinition;
  palette: ThemePalette;
  safeLogin: string;
  modeBadgeLabel: string;
  isAttested: boolean;
}): { readonly svg: string; readonly nextY: number } {
  const { theme, palette, safeLogin, modeBadgeLabel, isAttested } = options;
  const primaryFont = theme.primaryFont === 'mono' ? theme.monoFont : theme.sansFont;
  const dotColor = isAttested ? palette.statusOk : palette.textMuted;

  if (theme.headerStyle === 'terminal') {
    const barH = 34;
    const cmdText = `$ gitreceipt status @${safeLogin}`;
    const svg = [
      `<rect x="0" y="0" width="${CARD_WIDTH}" height="${barH}" fill="${palette.chromeBg}"/>`,
      `<line x1="0" y1="${barH}" x2="${CARD_WIDTH}" y2="${barH}" stroke="${palette.border}" stroke-width="1"/>`,
      `<circle cx="18" cy="17" r="4" fill="${palette.border}"/>`,
      `<circle cx="31" cy="17" r="4" fill="${palette.border}"/>`,
      `<circle cx="44" cy="17" r="4" fill="${palette.border}"/>`,
      `<text x="60" y="21" font-family="${theme.monoFont}" font-size="11.5" font-weight="600" fill="${palette.textPrimary}">${cmdText}</text>`,
      renderStatusPill({
        rightX: CARD_WIDTH - 14,
        centerY: 17,
        label: modeBadgeLabel,
        bg: palette.bg,
        border: palette.border,
        textColor: palette.textSecondary,
        dotColor,
        radius: theme.pillRadius,
        fontFamily: theme.monoFont,
        fontSize: 9.5,
        charWidth: 6.2,
      }),
    ].join('');

    return { svg, nextY: barH + 18 };
  }

  if (theme.headerStyle === 'swiss') {
    const svg = [
      `<rect x="0" y="0" width="${CARD_WIDTH}" height="3" fill="${palette.accent}"/>`,
      `<text x="${PAD_X}" y="27" font-family="${theme.monoFont}" font-size="9.5" font-weight="600" letter-spacing="1.2" fill="${palette.textMuted}">GITRECEIPT · OPEN-SOURCE LEDGER</text>`,
      `<text x="${PAD_X}" y="49" font-family="${primaryFont}" font-size="17" font-weight="700" fill="${palette.textPrimary}">@${safeLogin}</text>`,
      renderStatusPill({
        rightX: CARD_WIDTH - PAD_X,
        centerY: 42,
        label: modeBadgeLabel,
        bg: palette.badgeBg,
        border: palette.badgeBorder,
        textColor: palette.badgeText,
        dotColor,
        radius: theme.pillRadius,
        fontFamily: theme.monoFont,
        fontSize: 10,
        charWidth: 6.3,
      }),
    ].join('');

    return { svg, nextY: 64 };
  }

  // GitHub Native header
  const svg = [
    `<rect x="${PAD_X}" y="20" width="30" height="30" rx="8" fill="${palette.accentSoft}"/>`,
    renderMergeIcon(PAD_X + 7, 27, palette.accent),
    `<text x="${PAD_X + 40}" y="33" font-family="${primaryFont}" font-size="15" font-weight="600" fill="${palette.textPrimary}">@${safeLogin}</text>`,
    `<text x="${PAD_X + 40}" y="48" font-family="${primaryFont}" font-size="11" font-weight="400" fill="${palette.textMuted}">GitReceipt · Open-source PR ledger</text>`,
    renderStatusPill({
      rightX: CARD_WIDTH - PAD_X,
      centerY: 35,
      label: modeBadgeLabel,
      bg: palette.badgeBg,
      border: palette.badgeBorder,
      textColor: palette.badgeText,
      dotColor,
      radius: theme.pillRadius,
      fontFamily: primaryFont,
      fontSize: 10.5,
      charWidth: 6.3,
    }),
  ].join('');

  return { svg, nextY: 64 };
}

function renderKpiStrip(options: {
  y: number;
  theme: ThemeDefinition;
  palette: ThemePalette;
  shownCount: number;
  activeTotal: number;
  isAttested: boolean;
  uniqueRepos: number;
  aliveRepos: number;
  archivedRepos: number;
  goneRepos: number;
}): { readonly svg: string; readonly nextY: number } {
  const {
    y,
    theme,
    palette,
    shownCount,
    activeTotal,
    isAttested,
    uniqueRepos,
    aliveRepos,
    archivedRepos,
    goneRepos,
  } = options;

  const primaryFont = theme.primaryFont === 'mono' ? theme.monoFont : theme.sansFont;
  const boxH = 74;

  const isFiltered = shownCount < activeTotal;
  const prSubLabel = isFiltered
    ? `of ${formatInt(activeTotal)} ${isAttested ? 'attested' : 'collected'}`
    : isAttested
      ? 'attested records'
      : 'collected records';

  const repoSubLabel = uniqueRepos === 1 ? 'unique upstream' : 'unique upstreams';

  const alivePctText =
    uniqueRepos === 0 ? '—' : `${Math.round((aliveRepos / uniqueRepos) * 100)}%`;
  const aliveSubLabel =
    uniqueRepos === 0
      ? 'no repos yet'
      : goneRepos > 0
        ? `${aliveRepos}/${uniqueRepos} · ${goneRepos} unavail.`
        : archivedRepos > 0
          ? `${aliveRepos}/${uniqueRepos} · ${archivedRepos} arch.`
          : `${aliveRepos}/${uniqueRepos} active`;

  const aliveValueColor =
    uniqueRepos > 0 && aliveRepos === uniqueRepos ? palette.statusOk : palette.textPrimary;

  if (theme.headerStyle === 'swiss') {
    const col1End = PAD_X + 224;
    const col2End = col1End + 144;
    const svg = [
      `<rect x="${PAD_X}" y="${y}" width="${INNER_WIDTH}" height="${boxH}" rx="${theme.innerRadius}" fill="${palette.surface}" stroke="${palette.divider}" stroke-width="1"/>`,
      `<line x1="${col1End}" y1="${y}" x2="${col1End}" y2="${y + boxH}" stroke="${palette.divider}" stroke-width="1"/>`,
      `<line x1="${col2End}" y1="${y}" x2="${col2End}" y2="${y + boxH}" stroke="${palette.divider}" stroke-width="1"/>`,
      // Col 1: External Merged PRs
      `<text x="${PAD_X + 14}" y="${y + 20}" font-family="${theme.monoFont}" font-size="10" font-weight="600" fill="${palette.textSecondary}">External Merged PRs</text>`,
      `<text x="${PAD_X + 14}" y="${y + 48}" font-family="${primaryFont}" font-size="25" font-weight="700" fill="${palette.textPrimary}">${formatInt(shownCount)}</text>`,
      `<text x="${PAD_X + 14}" y="${y + 64}" font-family="${theme.monoFont}" font-size="9.5" fill="${palette.textMuted}">${escapeXml(prSubLabel)}</text>`,
      // Col 2: External Repos
      `<text x="${col1End + 14}" y="${y + 20}" font-family="${theme.monoFont}" font-size="10" font-weight="600" fill="${palette.textSecondary}">External Repos</text>`,
      `<text x="${col1End + 14}" y="${y + 48}" font-family="${primaryFont}" font-size="22" font-weight="700" fill="${palette.textPrimary}">${formatInt(uniqueRepos)}</text>`,
      `<text x="${col1End + 14}" y="${y + 64}" font-family="${theme.monoFont}" font-size="9.5" fill="${palette.textMuted}">${escapeXml(repoSubLabel)}</text>`,
      // Col 3: Upstream Alive
      `<text x="${col2End + 14}" y="${y + 20}" font-family="${theme.monoFont}" font-size="10" font-weight="600" fill="${palette.textSecondary}">Upstream Alive</text>`,
      `<text x="${col2End + 14}" y="${y + 48}" font-family="${primaryFont}" font-size="22" font-weight="700" fill="${aliveValueColor}">${escapeXml(alivePctText)}</text>`,
      `<text x="${col2End + 14}" y="${y + 64}" font-family="${theme.monoFont}" font-size="9.5" fill="${palette.textMuted}">${escapeXml(aliveSubLabel)}</text>`,
    ].join('');
    return { svg, nextY: y + boxH + 16 };
  }

  // GitHub Native & Terminal tiled KPI cards
  const gap = 10;
  const col1W = 218;
  const col2W = 137;
  const col3W = INNER_WIDTH - col1W - col2W - gap * 2; // 137
  const x1 = PAD_X;
  const x2 = x1 + col1W + gap;
  const x3 = x2 + col2W + gap;

  const svg = [
    // Tile 1
    `<rect x="${x1}" y="${y}" width="${col1W}" height="${boxH}" rx="${theme.innerRadius}" fill="${palette.surface}" stroke="${palette.divider}" stroke-width="1"/>`,
    `<text x="${x1 + 14}" y="${y + 21}" font-family="${primaryFont}" font-size="11" font-weight="500" fill="${palette.textSecondary}">External Merged PRs</text>`,
    `<text x="${x1 + 14}" y="${y + 48}" font-family="${primaryFont}" font-size="25" font-weight="700" fill="${palette.textPrimary}">${formatInt(shownCount)}</text>`,
    `<text x="${x1 + 14}" y="${y + 64}" font-family="${theme.monoFont}" font-size="10" fill="${palette.textMuted}">${escapeXml(prSubLabel)}</text>`,
    // Tile 2
    `<rect x="${x2}" y="${y}" width="${col2W}" height="${boxH}" rx="${theme.innerRadius}" fill="${palette.surface}" stroke="${palette.divider}" stroke-width="1"/>`,
    `<text x="${x2 + 12}" y="${y + 21}" font-family="${primaryFont}" font-size="11" font-weight="500" fill="${palette.textSecondary}">External Repos</text>`,
    `<text x="${x2 + 12}" y="${y + 48}" font-family="${primaryFont}" font-size="22" font-weight="700" fill="${palette.textPrimary}">${formatInt(uniqueRepos)}</text>`,
    `<text x="${x2 + 12}" y="${y + 64}" font-family="${theme.monoFont}" font-size="10" fill="${palette.textMuted}">${escapeXml(repoSubLabel)}</text>`,
    // Tile 3
    `<rect x="${x3}" y="${y}" width="${col3W}" height="${boxH}" rx="${theme.innerRadius}" fill="${palette.surface}" stroke="${palette.divider}" stroke-width="1"/>`,
    `<text x="${x3 + 12}" y="${y + 21}" font-family="${primaryFont}" font-size="11" font-weight="500" fill="${palette.textSecondary}">Upstream Alive</text>`,
    `<text x="${x3 + 12}" y="${y + 48}" font-family="${primaryFont}" font-size="22" font-weight="700" fill="${aliveValueColor}">${escapeXml(alivePctText)}</text>`,
    `<text x="${x3 + 12}" y="${y + 64}" font-family="${theme.monoFont}" font-size="10" fill="${palette.textMuted}">${escapeXml(aliveSubLabel)}</text>`,
  ].join('');

  return { svg, nextY: y + boxH + 16 };
}

function renderUnsignedStatsBar(options: {
  y: number;
  theme: ThemeDefinition;
  palette: ThemePalette;
  stats: UnsignedStatsMetrics;
}): { readonly svg: string; readonly nextY: number } {
  const { y, theme, palette, stats } = options;
  const barH = 34;
  const centerY = y + barH / 2;
  const mergeRateStr = formatMergeRate(stats.mergeRate);
  const medianStr = formatDurationHours(stats.medianMergeTimeHours);
  const openStr = `${formatInt(stats.openCount)} open`;

  const svg = [
    `<rect x="${PAD_X}" y="${y}" width="${INNER_WIDTH}" height="${barH}" rx="${theme.innerRadius}" fill="${palette.surfaceSubtle}" stroke="${palette.divider}" stroke-width="1"/>`,
    `<text x="${PAD_X + 12}" y="${centerY + 4}" font-family="${theme.monoFont}" font-size="10.5" fill="${palette.textSecondary}">`,
    `<tspan fill="${palette.textMuted}">Merge rate </tspan>`,
    `<tspan font-weight="600" fill="${palette.textPrimary}">${escapeXml(mergeRateStr)}</tspan>`,
    `<tspan fill="${palette.textMuted}"> · Median merge </tspan>`,
    `<tspan font-weight="600" fill="${palette.textPrimary}">${escapeXml(medianStr)}</tspan>`,
    `<tspan fill="${palette.textMuted}"> · ${escapeXml(openStr)}</tspan>`,
    `</text>`,
    renderStatusPill({
      rightX: CARD_WIDTH - PAD_X - 8,
      centerY,
      label: 'Unsigned stats',
      bg: palette.statusWarnBg,
      border: null,
      textColor: palette.statusWarn,
      dotColor: null,
      radius: theme.pillRadius,
      fontFamily: theme.monoFont,
      fontSize: 9.5,
      charWidth: 6.1,
    }),
  ].join('');

  return { svg, nextY: y + barH + 14 };
}

function renderTopReposSection(options: {
  y: number;
  theme: ThemeDefinition;
  palette: ThemePalette;
  topRepos: readonly RepoAggregate[];
  activeTotal: number;
}): { readonly svg: string; readonly nextY: number } {
  const { y, theme, palette, topRepos, activeTotal } = options;
  const primaryFont = theme.primaryFont === 'mono' ? theme.monoFont : theme.sansFont;
  const parts: string[] = [];

  // Section header
  parts.push(
    `<text x="${PAD_X}" y="${y + 10}" font-family="${theme.monoFont}" font-size="10" font-weight="600" letter-spacing="0.7" fill="${palette.textMuted}">TOP EXTERNAL REPOSITORIES</text>`,
  );
  parts.push(
    `<text x="${CARD_WIDTH - PAD_X}" y="${y + 10}" text-anchor="end" font-family="${theme.monoFont}" font-size="10" fill="${palette.textMuted}">PRs · Stars</text>`,
  );
  parts.push(
    `<line x1="${PAD_X}" y1="${y + 18}" x2="${CARD_WIDTH - PAD_X}" y2="${y + 18}" stroke="${palette.divider}" stroke-width="1"/>`,
  );

  let cursorY = y + 22;

  if (topRepos.length === 0) {
    const emptyH = 44;
    const emptyMsg =
      activeTotal > 0
        ? 'No external merged PRs match the active display filters.'
        : 'No external merged PRs recorded yet.';
    parts.push(
      `<rect x="${PAD_X}" y="${cursorY + 4}" width="${INNER_WIDTH}" height="${emptyH}" rx="${theme.innerRadius}" fill="${palette.surfaceSubtle}" stroke="${palette.divider}" stroke-width="1"/>`,
    );
    parts.push(
      `<text x="${CARD_WIDTH / 2}" y="${cursorY + 4 + emptyH / 2 + 4}" text-anchor="middle" font-family="${primaryFont}" font-size="11.5" fill="${palette.textMuted}">${escapeXml(emptyMsg)}</text>`,
    );
    return { svg: parts.join(''), nextY: cursorY + emptyH + 16 };
  }

  const maxPrCount = Math.max(1, topRepos[0]?.prCount ?? 1);
  const rowH = 32;
  const barX = 346;
  const barW = 54;
  const prRightX = 468;
  const starRightX = CARD_WIDTH - PAD_X; // 536

  for (let idx = 0; idx < topRepos.length; idx += 1) {
    const repo = topRepos[idx];
    if (repo === undefined) {
      continue;
    }

    const rowTop = cursorY + idx * rowH;
    const centerY = rowTop + rowH / 2;
    const langColor = resolveLanguageColor(repo.primaryLanguage, palette.accent);

    // Reserve fixed right slot for optional upstream tag so text never collides.
    const hasTag = repo.upstreamStatus === 'archived' || repo.upstreamStatus === 'gone';
    const maxRepoCols =
      repo.upstreamStatus === 'gone' ? 23 : repo.upstreamStatus === 'archived' ? 25 : 35;
    const safeRepoName = formatSafeText(repo.repoFullName, maxRepoCols);

    const fillW = Math.max(4, Math.round((repo.prCount / maxPrCount) * barW));
    const prText = `${formatInt(repo.prCount)} ${repo.prCount === 1 ? 'PR' : 'PRs'}`;
    const starText = `★ ${formatCompactCount(repo.stars)}`;

    parts.push(`<circle cx="${PAD_X + 7}" cy="${centerY}" r="3.5" fill="${langColor}"/>`);
    parts.push(
      `<text x="${PAD_X + 19}" y="${centerY + 4}" font-family="${primaryFont}" font-size="12" font-weight="500" fill="${palette.textPrimary}">${safeRepoName}</text>`,
    );

    if (hasTag) {
      parts.push(renderRepoUpstreamBadge(repo.upstreamStatus, barX - 10, centerY, palette, theme));
    }

    // Proportional activity bar
    parts.push(
      `<rect x="${barX}" y="${centerY - 2.5}" width="${barW}" height="5" rx="2.5" fill="${palette.barTrack}"/>`,
    );
    parts.push(
      `<rect x="${barX}" y="${centerY - 2.5}" width="${fillW}" height="5" rx="2.5" fill="${palette.barFill}"/>`,
    );

    // PR count & stars (tabular monospace)
    parts.push(
      `<text x="${prRightX}" y="${centerY + 4}" text-anchor="end" font-family="${theme.monoFont}" font-size="11.5" font-weight="600" fill="${palette.textPrimary}">${escapeXml(prText)}</text>`,
    );
    parts.push(
      `<text x="${starRightX}" y="${centerY + 4}" text-anchor="end" font-family="${theme.monoFont}" font-size="11" fill="${palette.textSecondary}">${escapeXml(starText)}</text>`,
    );

    if (idx < topRepos.length - 1) {
      parts.push(
        `<line x1="${PAD_X}" y1="${rowTop + rowH}" x2="${CARD_WIDTH - PAD_X}" y2="${rowTop + rowH}" stroke="${palette.divider}" stroke-width="1"/>`,
      );
    }
  }

  return { svg: parts.join(''), nextY: cursorY + topRepos.length * rowH + 10 };
}

function renderFilterDisclosure(options: {
  y: number;
  theme: ThemeDefinition;
  palette: ThemePalette;
  appliedFilters: AppliedFilterResult;
}): { readonly svg: string; readonly nextY: number } {
  const { y, theme, palette, appliedFilters } = options;
  if (appliedFilters.disclosureText === null) {
    return { svg: '', nextY: y };
  }

  const barH = 24;
  const disclosureLine = `Filtered ${formatInt(appliedFilters.shownCount)}/${formatInt(appliedFilters.activeTotal)} · ${appliedFilters.disclosureText}`;
  const safeLine = escapeXml(sanitizeText(disclosureLine));

  const svg = [
    `<rect x="${PAD_X}" y="${y}" width="${INNER_WIDTH}" height="${barH}" rx="${theme.innerRadius}" fill="${palette.disclosureBg}"/>`,
    `<text x="${PAD_X + 10}" y="${y + 15.5}" font-family="${theme.monoFont}" font-size="10" fill="${palette.disclosureText}">${safeLine}</text>`,
  ].join('');

  return { svg, nextY: y + barH + 8 };
}

function renderFooter(options: {
  y: number;
  theme: ThemeDefinition;
  palette: ThemePalette;
  syncStatusText: string;
  isBackfilling: boolean;
  footerRightText: string;
}): { readonly svg: string; readonly totalHeight: number } {
  const { y, theme, palette, syncStatusText, isBackfilling, footerRightText } = options;
  const centerY = y + 20;
  const dotColor = isBackfilling ? palette.statusWarn : palette.statusOk;

  const svg = [
    `<line x1="${PAD_X}" y1="${y}" x2="${CARD_WIDTH - PAD_X}" y2="${y}" stroke="${palette.divider}" stroke-width="1"/>`,
    `<circle cx="${PAD_X + 4}" cy="${centerY}" r="3.5" fill="${dotColor}"/>`,
    `<text x="${PAD_X + 14}" y="${centerY + 3.5}" font-family="${theme.monoFont}" font-size="10.5" fill="${palette.textSecondary}">${escapeXml(syncStatusText)}</text>`,
    `<text x="${CARD_WIDTH - PAD_X}" y="${centerY + 3.5}" text-anchor="end" font-family="${theme.monoFont}" font-size="10.5" fill="${palette.textMuted}">${escapeXml(footerRightText)}</text>`,
  ].join('');

  return { svg, totalHeight: y + 36 };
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

  if (options.appliedFilters.disclosureText !== null) {
    segments.push(`Filters: ${options.appliedFilters.disclosureText}`);
  }

  return escapeXml(sanitizeText(segments.join(' | ')));
}

function renderCardVariant(
  input: RenderCardInput,
  mode: ColorMode,
  appliedFilters: AppliedFilterResult,
): string {
  const { manifest, index, statsOnly, headMeta } = input;
  const theme = getTheme(input.theme);
  const palette = theme.palettes[mode];

  const safeLogin = formatSafeText(manifest.contributor.login, 28);
  const syncDate = extractSyncDate(manifest.generatedAt);
  const isBackfilling = manifest.syncState.backfillCompleted === false;
  const backfillProcessed = manifest.syncState.backfillProgress.processed;
  const backfillDiscovered = manifest.syncState.backfillProgress.discovered;

  const syncStatusText = isBackfilling
    ? `Backfilling ${formatInt(backfillProcessed)}/${formatInt(backfillDiscovered)}`
    : `Synced ${syncDate}`;

  const isAttested = manifest.attestationMode === 'p1-attested';
  const modeLabel = isAttested ? 'Attested' : 'P0 Collected';

  const sanitizedDigestPrefix =
    headMeta !== null && headMeta !== undefined
      ? Array.from(sanitizeText(headMeta.headDigestPrefix)).slice(0, 8).join('')
      : null;
  const headSeq =
    headMeta !== null && headMeta !== undefined && Number.isFinite(headMeta.headSeq)
      ? Math.trunc(headMeta.headSeq)
      : null;

  const footerRightText =
    headSeq !== null && sanitizedDigestPrefix !== null && sanitizedDigestPrefix.length > 0
      ? `${modeLabel} · #${headSeq} · ${sanitizedDigestPrefix}`
      : `${modeLabel} · GitReceipt`;

  const health = computeRepoHealthSummary(appliedFilters.filteredEntries);
  const topRepos = aggregateTopRepos(
    appliedFilters.filteredEntries,
    manifest.displayFilters.topRepos,
  );

  const showUnsignedStats =
    manifest.displayFilters.showStats === true && statsOnly !== null && statsOnly !== undefined;
  const unsignedStats = showUnsignedStats ? computeUnsignedStats(index, statsOnly) : null;

  // Assemble vertical layout sections cleanly
  const header = renderHeader({
    theme,
    palette,
    safeLogin,
    modeBadgeLabel: modeLabel,
    isAttested,
  });

  const kpis = renderKpiStrip({
    y: header.nextY,
    theme,
    palette,
    shownCount: appliedFilters.shownCount,
    activeTotal: appliedFilters.activeTotal,
    isAttested,
    uniqueRepos: health.uniqueRepos,
    aliveRepos: health.aliveRepos,
    archivedRepos: health.archivedRepos,
    goneRepos: health.goneRepos,
  });

  const statsSection =
    unsignedStats !== null
      ? renderUnsignedStatsBar({
          y: kpis.nextY,
          theme,
          palette,
          stats: unsignedStats,
        })
      : { svg: '', nextY: kpis.nextY };

  const reposSection = renderTopReposSection({
    y: statsSection.nextY,
    theme,
    palette,
    topRepos,
    activeTotal: appliedFilters.activeTotal,
  });

  const disclosureSection = renderFilterDisclosure({
    y: reposSection.nextY,
    theme,
    palette,
    appliedFilters,
  });

  const footer = renderFooter({
    y: disclosureSection.nextY,
    theme,
    palette,
    syncStatusText,
    isBackfilling,
    footerRightText,
  });

  const totalHeight = footer.totalHeight;
  const clipId = `gr-clip-${theme.name}-${mode}`;

  const titleText = escapeXml(
    sanitizeText(`GitReceipt — @${manifest.contributor.login} External Merged PRs`),
  );
  const descText = buildDescription({
    safeLogin: sanitizeText(manifest.contributor.login),
    appliedFilters,
    syncDate,
    isBackfilling,
    backfillProcessed,
    backfillDiscovered,
    attestationMode: manifest.attestationMode,
    headSeq,
    headDigestPrefix: sanitizedDigestPrefix,
  });

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_WIDTH}" height="${totalHeight}" viewBox="0 0 ${CARD_WIDTH} ${totalHeight}" role="img" aria-label="${titleText}">`,
    `<title>${titleText}</title>`,
    `<desc>${descText}</desc>`,
    `<defs><clipPath id="${clipId}"><rect x="0" y="0" width="${CARD_WIDTH}" height="${totalHeight}" rx="${theme.cardRadius}"/></clipPath></defs>`,
    `<g clip-path="url(#${clipId})">`,
    `<rect x="0" y="0" width="${CARD_WIDTH}" height="${totalHeight}" rx="${theme.cardRadius}" fill="${palette.bg}"/>`,
    header.svg,
    kpis.svg,
    statsSection.svg,
    reposSection.svg,
    disclosureSection.svg,
    footer.svg,
    `</g>`,
    `<rect x="0.5" y="0.5" width="${CARD_WIDTH - 1}" height="${totalHeight - 1}" rx="${theme.cardRadius}" fill="none" stroke="${palette.border}" stroke-width="1"/>`,
    `</svg>`,
  ].join('');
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

  const lightSvg = renderCardVariant(input, 'light', appliedFilters);
  const darkSvg = renderCardVariant(input, 'dark', appliedFilters);

  return {
    lightSvg,
    darkSvg,
    appliedFilters,
  };
}
