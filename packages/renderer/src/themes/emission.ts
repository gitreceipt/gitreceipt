import { escapeXml, formatSafeText, measureDisplayWidth, sanitizeText, truncateByDisplayWidth } from '../escape.js';
import {
  formatCompactCount,
  formatDurationHours,
  formatInt,
  formatMergeRate,
} from '../metrics.js';
import type { ColorMode } from '../types.js';
import { renderGeometricStarIcon } from './icons.js';
import { resolveSpectralEmission } from './languages.js';
import { SYSTEM_MONO, SYSTEM_SANS, type PreparedRenderContext, type ThemeDefinition } from './types.js';

const EMISSION_WIDTH = 780;
const RAIL_LEFT = 24;
const RAIL_RIGHT = 756;
const TICK_STEP = 12;
const RAIL_BASELINE_Y = 88;

export interface EmissionPalette {
  readonly bg: string;
  readonly border: string;
  readonly bandBg: string;
  readonly bandInner: string;
  readonly divider: string;
  readonly railStroke: string;
  readonly ink: string;
  readonly secondary: string;
  readonly muted: string;
  readonly leadGold: string;
}

export const EMISSION_PALETTES: Readonly<Record<ColorMode, EmissionPalette>> = {
  light: {
    bg: '#f7f6f2',
    border: '#dcd8ce',
    bandBg: '#efede6',
    bandInner: '#f9f8f4',
    divider: '#e4e0d5',
    railStroke: '#b4afa2',
    ink: '#18191c',
    secondary: '#4b4942',
    muted: '#646159',
    leadGold: '#8f5400',
  },
  dark: {
    bg: '#0f1115',
    border: '#252932',
    bandBg: '#13161c',
    bandInner: '#0b0d11',
    divider: '#1d2129',
    railStroke: '#3c4352',
    ink: '#e8e4dc',
    secondary: '#a3aab8',
    muted: '#868d9b',
    leadGold: '#f5c451',
  },
};

/**
 * Compute emission line x-coordinates snapped strictly to the 12px millimeter tick grid
 * (`RAIL_LEFT + 12 * k`, symmetric around `k = 30` -> `x = 384`).
 */
function computeEmissionPositions(count: number): readonly number[] {
  if (count <= 0) {
    return [];
  }
  if (count === 1) {
    return [RAIL_LEFT + 30 * TICK_STEP]; // 384
  }
  if (count === 2) {
    return [RAIL_LEFT + 16 * TICK_STEP, RAIL_LEFT + 44 * TICK_STEP]; // 216, 552
  }
  if (count === 3) {
    return [RAIL_LEFT + 12 * TICK_STEP, RAIL_LEFT + 30 * TICK_STEP, RAIL_LEFT + 48 * TICK_STEP]; // 168, 384, 600
  }
  if (count === 4) {
    return [
      RAIL_LEFT + 10 * TICK_STEP,
      RAIL_LEFT + 23 * TICK_STEP,
      RAIL_LEFT + 37 * TICK_STEP,
      RAIL_LEFT + 50 * TICK_STEP,
    ]; // 144, 300, 468, 624
  }
  const leftTick = Math.max(3, 8 - (count - 5));
  const rightTick = 60 - leftTick;
  const positions: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const k = Math.round(leftTick + (i / (count - 1)) * (rightTick - leftTick));
    positions.push(RAIL_LEFT + k * TICK_STEP);
  }
  return positions;
}

function renderMillimeterTicks(stroke: string): string {
  const ticks: string[] = [];
  for (let x = RAIL_LEFT; x <= RAIL_RIGHT; x += TICK_STEP) {
    const isMajor = (x - RAIL_LEFT) % 72 === 0;
    const y1 = isMajor ? RAIL_BASELINE_Y - 4 : RAIL_BASELINE_Y - 2;
    const opacity = isMajor ? '0.9' : '0.4';
    ticks.push(
      `<line x1="${x}" y1="${y1}" x2="${x}" y2="${RAIL_BASELINE_Y}" stroke="${stroke}" stroke-width="0.75" opacity="${opacity}"/>`,
    );
  }
  return ticks.join('');
}

function renderEmission(ctx: PreparedRenderContext): string {
  const p = EMISSION_PALETTES[ctx.mode];
  const { labels, locale } = ctx;
  const parts: string[] = [];

  // Separated top header (y=0..34)
  const truncatedLogin = truncateByDisplayWidth(sanitizeText(ctx.loginRaw), 22);
  const loginDisplayCols = measureDisplayWidth(truncatedLogin) + 1;
  const summaryX = Math.max(148, Math.round(24 + loginDisplayCols * 7.4 + 14));

  const repoWord = ctx.health.uniqueRepos === 1 ? labels.repo : labels.repos;
  const aliveSegment =
    ctx.health.uniqueRepos > 0
      ? ` · ${formatInt(ctx.health.aliveRepos)}/${formatInt(ctx.health.uniqueRepos)} ${labels.alive}`
      : '';
  const count = formatInt(ctx.appliedFilters.shownCount);
  const merged = locale === 'zh-CN' ? `${labels.merged} ${count} 个` : `${count} ${labels.merged}`;
  const summaryText = `${merged} · ${formatInt(ctx.health.uniqueRepos)} ${repoWord}${aliveSegment}`;

  parts.push(
    `<text x="24" y="24" font-family="${SYSTEM_MONO}" font-size="12" font-weight="600" fill="${p.ink}">@${escapeXml(truncatedLogin)}</text>`,
  );
  parts.push(
    `<text x="${summaryX}" y="24" font-family="${SYSTEM_MONO}" font-size="10.5" fill="${p.secondary}">${escapeXml(summaryText)}</text>`,
  );
  const emissionHeaderRight = ctx.customTitle
    ? formatSafeText(ctx.customTitle, 22)
    : 'GITRECEIPT';
  parts.push(
    `<text x="756" y="24" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="10" letter-spacing="${ctx.customTitle ? '0.2' : '0.8'}" fill="${ctx.customTitle ? (ctx.accent?.ink ?? p.secondary) : p.muted}">${emissionHeaderRight}</text>`,
  );

  // Calibrated millimeter continuum band (y=34..88)
  parts.push(`<rect x="1" y="34" width="778" height="54" fill="${p.bandBg}"/>`);
  parts.push(`<rect x="1" y="54" width="778" height="18" fill="${p.bandInner}" opacity="0.55"/>`);
  parts.push(`<line x1="1" y1="34" x2="779" y2="34" stroke="${p.divider}" stroke-width="0.75"/>`);
  parts.push(
    `<line x1="${RAIL_LEFT}" y1="${RAIL_BASELINE_Y}" x2="${RAIL_RIGHT}" y2="${RAIL_BASELINE_Y}" stroke="${p.railStroke}" stroke-width="1"/>`,
  );
  parts.push(renderMillimeterTicks(p.railStroke));

  // Emission lines across the calibrated rail, heights proportional to PR count
  const positions = computeEmissionPositions(ctx.topRepos.length);
  const maxPrCount = Math.max(1, ctx.topRepos[0]?.prCount ?? 1);
  const repoColors: string[] = [];
  let lastCodeLabelX = -100;
  let lastTopLabelX = -100;

  for (let i = 0; i < ctx.topRepos.length; i += 1) {
    const repo = ctx.topRepos[i];
    const x = positions[i];
    if (repo === undefined || x === undefined) {
      continue;
    }

    const spectral = resolveSpectralEmission(repo.primaryLanguage, i);
    const lineColor = i === 0 ? p.leadGold : spectral.color;
    repoColors.push(lineColor);

    const isArchived = repo.upstreamStatus === 'archived';
    const isGone = repo.upstreamStatus === 'gone';
    const dashAttr = isArchived ? ' stroke-dasharray="3 2.5"' : '';
    const opacityAttr = isGone ? ' opacity="0.75"' : '';

    if (i === 0) {
      const leadHeight = isGone ? 19 : 38;
      const topY = RAIL_BASELINE_Y - leadHeight;
      parts.push(
        `<line x1="${x - 2}" y1="${topY}" x2="${x - 2}" y2="${RAIL_BASELINE_Y}" stroke="${lineColor}" stroke-width="1.5"${dashAttr}${opacityAttr}/>`,
      );
      parts.push(
        `<line x1="${x + 2}" y1="${topY}" x2="${x + 2}" y2="${RAIL_BASELINE_Y}" stroke="${lineColor}" stroke-width="1.5"${dashAttr}${opacityAttr}/>`,
      );
      const leadTag = `${formatInt(repo.prCount)} ${locale === 'zh-CN' || repo.prCount === 1 ? 'PR' : 'PRs'}`;
      parts.push(
        `<text x="${x}" y="${topY - 4}" text-anchor="middle" font-family="${SYSTEM_MONO}" font-size="8" font-weight="600" fill="${lineColor}">${escapeXml(leadTag)}</text>`,
      );
      lastTopLabelX = x;
    } else {
      const ratio = Math.max(0, Math.min(1, repo.prCount / maxPrCount));
      const baseHeight = Math.round(14 + ratio * (36 - 14)); // 14..36px -> y=52..74
      const lineHeight = isGone ? Math.max(10, Math.round(baseHeight * 0.5)) : baseHeight;
      const topY = RAIL_BASELINE_Y - lineHeight;
      parts.push(
        `<line x1="${x}" y1="${topY}" x2="${x}" y2="${RAIL_BASELINE_Y}" stroke="${lineColor}" stroke-width="1.25"${dashAttr}${opacityAttr}/>`,
      );
      if ((isArchived || isGone) && x - lastTopLabelX >= 36) {
        const tag = isArchived ? labels.archivedTag : labels.goneTag;
        parts.push(
          `<text x="${x}" y="${topY - 5}" text-anchor="middle" font-family="${SYSTEM_MONO}" font-size="7.5" fill="${p.secondary}">${tag}</text>`,
        );
        lastTopLabelX = x;
      }
    }

    // Gracefully skip overlapping below-rail code labels when >12 repos
    if (ctx.topRepos.length <= 12 || x - lastCodeLabelX >= 44) {
      parts.push(
        `<text x="${x}" y="99" text-anchor="middle" font-family="${SYSTEM_MONO}" font-size="8" fill="${p.muted}">${escapeXml(spectral.code)}</text>`,
      );
      lastCodeLabelX = x;
    }
  }

  // Tabular ledger rows below the rail
  let cursorY: number;

  if (ctx.topRepos.length === 0) {
    const emptyMsg =
      ctx.appliedFilters.activeTotal > 0
        ? labels.filteredEmpty
        : labels.empty;
    parts.push(
      `<text x="${EMISSION_WIDTH / 2}" y="128" text-anchor="middle" font-family="${SYSTEM_MONO}" font-size="11" fill="${p.secondary}">${escapeXml(emptyMsg)}</text>`,
    );
    cursorY = 148;
  } else {
    const firstRowY = 126;
    const rowStep = 23;
    const starIconSize = 9.5;

    for (let i = 0; i < ctx.topRepos.length; i += 1) {
      const repo = ctx.topRepos[i];
      if (repo === undefined) {
        continue;
      }
      const rowY = firstRowY + i * rowStep;
      const lineColor = repoColors[i] ?? p.leadGold;
      const isArchived = repo.upstreamStatus === 'archived';
      const isGone = repo.upstreamStatus === 'gone';

      if (i > 0) {
        parts.push(
          `<line x1="24" y1="${rowY - 15}" x2="756" y2="${rowY - 15}" stroke="${p.divider}" stroke-width="0.75"/>`,
        );
      }

      const barTop = rowY - 9;
      const barBottom = rowY + 2;
      const barDash = isArchived ? ' stroke-dasharray="2.5 2"' : '';
      const barOpacity = isGone ? ' opacity="0.55"' : '';

      if (i === 0) {
        parts.push(
          `<line x1="24" y1="${barTop}" x2="24" y2="${barBottom}" stroke="${lineColor}" stroke-width="1.5"${barDash}${barOpacity}/>`,
        );
        parts.push(
          `<line x1="27.5" y1="${barTop}" x2="27.5" y2="${barBottom}" stroke="${lineColor}" stroke-width="1.5"${barDash}${barOpacity}/>`,
        );
      } else {
        parts.push(
          `<line x1="25" y1="${barTop}" x2="25" y2="${barBottom}" stroke="${lineColor}" stroke-width="1.5"${barDash}${barOpacity}/>`,
        );
      }

      const safeRepo = formatSafeText(repo.repoFullName, 54);
      const statusText = isArchived ? labels.archived : isGone ? labels.unavailable : null;
      const prText = `${formatInt(repo.prCount)} ${locale === 'zh-CN' || repo.prCount === 1 ? 'PR' : 'PRs'}`;
      const statusEndX = Math.min(636, 688 - Math.ceil(prText.length * 7) - 10);
      const statusWidthPx = statusText !== null ? statusText.length * (locale === 'zh-CN' ? 10 : 6.1) : 0;
      const langMaxCols =
        statusText !== null
          ? Math.max(8, Math.floor((statusEndX - statusWidthPx - 480 - 8) / 6.4))
          : 14;
      const langText =
        repo.primaryLanguage !== null && repo.primaryLanguage.trim().length > 0
          ? formatSafeText(repo.primaryLanguage, langMaxCols)
          : '—';
      const starCount = formatCompactCount(repo.stars);
      const starTextW = Math.ceil(starCount.length * 6.4);
      const starIconX = 756 - starTextW - 4 - starIconSize;

      parts.push(
        `<text x="38" y="${rowY}" font-family="${SYSTEM_MONO}" font-size="11.5" font-weight="${i === 0 ? '600' : '400'}" fill="${p.ink}">${safeRepo}</text>`,
      );
      parts.push(
        `<text x="480" y="${rowY}" font-family="${SYSTEM_MONO}" font-size="10.5" fill="${p.secondary}">${langText}</text>`,
      );
      if (statusText !== null) {
        parts.push(
          `<text x="${statusEndX}" y="${rowY}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.muted}">${statusText}</text>`,
        );
      }
      parts.push(
        `<text x="688" y="${rowY}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="11" font-weight="600" fill="${i === 0 ? p.leadGold : p.ink}">${escapeXml(prText)}</text>`,
      );
      parts.push(renderGeometricStarIcon(starIconX, rowY - 8.5, starIconSize, p.secondary));
      parts.push(
        `<text x="756" y="${rowY}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="10.5" fill="${p.secondary}">${escapeXml(starCount)}</text>`,
      );
    }
    cursorY = firstRowY + (ctx.topRepos.length - 1) * rowStep + 18;
  }

  // Optional Featured PRs rows
  if (ctx.featuredPrs.length > 0) {
    const accent = ctx.accent?.ink ?? p.ink;
    parts.push(
      `<line x1="24" y1="${cursorY}" x2="756" y2="${cursorY}" stroke="${p.divider}" stroke-width="0.75"/>`,
    );
    parts.push(
      `<text x="24" y="${cursorY + 16}" font-family="${SYSTEM_MONO}" font-size="9" font-weight="700" letter-spacing="0.9" fill="${accent}">${escapeXml(labels.featured.heading)}</text>`,
    );
    cursorY += 24;
    for (const pr of ctx.featuredPrs) {
      const refStr = `${formatSafeText(pr.repoFullName, 26)} #${String(pr.prNumber)}`;
      const titleStr = formatSafeText(pr.title, 48);
      const deltaStr = `+${formatCompactCount(pr.additions)}/-${formatCompactCount(pr.deletions)}`;
      parts.push(
        `<text x="24" y="${cursorY + 11}" font-family="${SYSTEM_MONO}" font-size="10.5" font-weight="600" fill="${p.ink}">${refStr}</text>`,
      );
      parts.push(
        `<text x="276" y="${cursorY + 11}" font-family="${SYSTEM_SANS}" font-size="11" fill="${p.secondary}">${titleStr}</text>`,
      );
      parts.push(
        `<text x="756" y="${cursorY + 11}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.muted}">${escapeXml(deltaStr)}</text>`,
      );
      cursorY += 20;
    }
    cursorY += 6;
  }

  // Optional unsigned stats hairline row
  if (ctx.unsignedStats !== null) {
    parts.push(
      `<line x1="24" y1="${cursorY}" x2="756" y2="${cursorY}" stroke="${p.divider}" stroke-width="0.75"/>`,
    );
    const mergeRateStr = escapeXml(formatMergeRate(ctx.unsignedStats.mergeRate));
    const medianStr = escapeXml(formatDurationHours(ctx.unsignedStats.medianMergeTimeHours, locale));
    const openStr = escapeXml(`${formatInt(ctx.unsignedStats.openCount)} ${labels.open}`);

    parts.push(
      `<text x="24" y="${cursorY + 17}" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.secondary}">${labels.rate} <tspan font-weight="600" fill="${p.ink}">${mergeRateStr}</tspan> · ${labels.median} <tspan font-weight="600" fill="${p.ink}">${medianStr}</tspan> · ${openStr}</text>`,
    );
    parts.push(
      `<text x="756" y="${cursorY + 17}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="9.5" letter-spacing="0.4" fill="${p.muted}">${labels.unsigned.toUpperCase()}</text>`,
    );
    cursorY += 26;
  }

  // Mandatory filter disclosure hairline row
  if (ctx.appliedFilters.disclosureText !== null) {
    parts.push(
      `<line x1="24" y1="${cursorY}" x2="756" y2="${cursorY}" stroke="${p.divider}" stroke-width="0.75"/>`,
    );
    const prefix = `${labels.filtered} ${formatInt(ctx.appliedFilters.shownCount)}/${formatInt(ctx.appliedFilters.activeTotal)} · `;
    parts.push(
      `<text x="24" y="${cursorY + 16}" font-family="${SYSTEM_MONO}" font-size="9.5" fill="${p.muted}">${escapeXml(prefix)}${formatSafeText(ctx.appliedFilters.disclosureText, 86)}</text>`,
    );
    cursorY += 24;
  }

  // Hairline footer
  const footerY = cursorY;
  const totalHeight = footerY + 30;
  const receiptSegment =
    ctx.originReceiptCount > 0
      ? ctx.originReceiptCount <= ctx.appliedFilters.shownCount
        ? ` · ${formatInt(ctx.originReceiptCount)}/${formatInt(ctx.appliedFilters.shownCount)} GPG`
        : ` · ${formatInt(ctx.originReceiptCount)} GPG`
      : '';
  const footerLeft = `${ctx.syncStatusText}${receiptSegment}`;
  const anchorSegment =
    ctx.anchorStatus === 'confirmed' && ctx.bitcoinBlockHeight !== null
      ? ` · OTS #${ctx.bitcoinBlockHeight}`
      : ctx.anchorStatus === 'pending'
        ? ` · ${labels.anchoring}`
        : '';
  const footerRightBase = ctx.isPreview
    ? labels.preview.toUpperCase()
    : ctx.isAttested
      ? ctx.headSeq !== null && ctx.headDigestPrefix !== null && ctx.headDigestPrefix.length > 0
        ? `SIGSTORE ${labels.head.toUpperCase()} #${ctx.headSeq} · ${ctx.headDigestPrefix}`
        : `SIGSTORE ${labels.attested.toUpperCase()}`
      : ctx.headSeq !== null && ctx.headDigestPrefix !== null && ctx.headDigestPrefix.length > 0
        ? `${labels.collected.toUpperCase()} · #${ctx.headSeq} · ${ctx.headDigestPrefix}`
        : labels.collected.toUpperCase();
  const footerRight = `${footerRightBase}${anchorSegment}`;

  parts.push(
    `<line x1="24" y1="${footerY}" x2="756" y2="${footerY}" stroke="${p.divider}" stroke-width="1"/>`,
  );
  parts.push(
    `<text x="24" y="${footerY + 18}" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.muted}">${escapeXml(footerLeft)}</text>`,
  );
  parts.push(
    `<text x="756" y="${footerY + 18}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="10" fill="${ctx.accent?.ink ?? p.secondary}">${escapeXml(footerRight)}</text>`,
  );

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${EMISSION_WIDTH}" height="${totalHeight}" viewBox="0 0 ${EMISSION_WIDTH} ${totalHeight}" role="img"${ctx.locale === 'zh-CN' ? ' lang="zh-CN"' : ''} aria-label="${ctx.titleText}">`,
    `<title>${ctx.titleText}</title>`,
    `<desc>${ctx.descText}</desc>`,
    `<rect x="0.5" y="0.5" width="${EMISSION_WIDTH - 1}" height="${totalHeight - 1}" rx="4" fill="${p.bg}" stroke="${p.border}" stroke-width="1"/>`,
    ...parts,
    `</svg>`,
  ].join('');
}

export const EMISSION_THEME: ThemeDefinition = {
  name: 'emission',
  width: EMISSION_WIDTH,
  layout: 'wide',
  author: 'gitreceipt',
  description: {
    en: 'Spectrograph emission-line instrument visualizing language wavelengths and PR intensity',
    'zh-CN': '光谱仪表风：用语言发射谱线展示你的开源技术栈与贡献分布',
  },
  supportsAccent: true,
  supportsFeatured: true,
  render: renderEmission,
};
