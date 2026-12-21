import { escapeXml, formatSafeText, measureDisplayWidth } from '../escape.js';
import {
  formatCompactCount,
  formatDurationHours,
  formatInt,
  formatMergeRate,
} from '../metrics.js';
import type { ColorMode } from '../types.js';
import { renderGeometricStarIcon } from './icons.js';
import {
  SYSTEM_MONO,
  SYSTEM_SANS,
  type PreparedRenderContext,
  type ThemeDefinition,
} from './types.js';

const RAIL_WIDTH = 780;
const SEAM_X = 204;

export interface RailPalette {
  readonly canvas: string;
  readonly topRule: string;
  readonly divider: string;
  readonly ink: string;
  readonly secondary: string;
  readonly muted: string;
  readonly leadAccent: string;
}

export const RAIL_PALETTES: Readonly<Record<ColorMode, RailPalette>> = {
  light: {
    canvas: '#ffffff',
    topRule: '#18181b',
    divider: '#e4e4e7',
    ink: '#18181b',
    secondary: '#52525b',
    muted: '#656d76',
    leadAccent: '#0969da',
  },
  dark: {
    canvas: '#0d1117',
    topRule: '#e6edf3',
    divider: '#21262d',
    ink: '#e6edf3',
    secondary: '#8b949e',
    muted: '#7d8590',
    leadAccent: '#58a6ff',
  },
};

function formatPaddedNum(count: number): string {
  if (count >= 0 && count < 10) {
    return String(count).padStart(2, '0');
  }
  return formatInt(count);
}

function formatAliveFact(ctx: PreparedRenderContext): string {
  const { uniqueRepos, aliveRepos, archivedRepos, goneRepos } = ctx.health;
  const zh = ctx.locale === 'zh-CN';
  const ratio = `${formatInt(aliveRepos)}/${formatInt(uniqueRepos)}`;
  const first = zh ? `正常 ${ratio}` : `${ratio} alive`;
  const segs = [first];
  if (archivedRepos > 0) {
    segs.push(zh ? `已归档 ${formatInt(archivedRepos)}` : `${formatInt(archivedRepos)} arc`);
  }
  if (goneRepos > 0) {
    segs.push(zh ? `不可访问 ${formatInt(goneRepos)}` : `${formatInt(goneRepos)} 404`);
  }
  const full = segs.join(' · ');
  return measureDisplayWidth(full) <= (zh ? 32 : 28) ? full : first;
}

function renderRail(ctx: PreparedRenderContext): string {
  const p = RAIL_PALETTES[ctx.mode];
  const { labels, locale } = ctx;
  const parts: string[] = [];

  // Left typographic column (x=2..188)
  const shownStr = formatPaddedNum(ctx.appliedFilters.shownCount);
  const numeralSize = shownStr.length <= 3 ? 44 : shownStr.length <= 5 ? 36 : 28;
  const safeLogin = formatSafeText(ctx.loginRaw, 24);
  const repoFact = locale === 'zh-CN'
    ? `${formatInt(ctx.health.uniqueRepos)} 个外部仓库`
    : `${formatInt(ctx.health.uniqueRepos)} external ${ctx.health.uniqueRepos === 1 ? labels.repo : labels.repos}`;
  const aliveFact = formatAliveFact(ctx);

  parts.push(
    `<text x="2" y="54" font-family="${SYSTEM_SANS}" font-size="${numeralSize}" font-weight="700" letter-spacing="-1.5" fill="${p.ink}">${escapeXml(shownStr)}</text>`,
  );
  parts.push(
    `<text x="2" y="76" font-family="${SYSTEM_SANS}" font-size="12.5" font-weight="600" fill="${p.ink}">${labels.merged}</text>`,
  );
  parts.push(
    `<text x="2" y="96" font-family="${SYSTEM_MONO}" font-size="10.5" fill="${p.secondary}">@${safeLogin}</text>`,
  );
  parts.push(
    `<line x1="2" y1="112" x2="188" y2="112" stroke="${p.divider}" stroke-width="1"/>`,
  );
  parts.push(
    `<text x="2" y="131" font-family="${SYSTEM_MONO}" font-size="10.5" fill="${p.secondary}">${escapeXml(repoFact)}</text>`,
  );
  parts.push(
    `<text x="2" y="148" font-family="${SYSTEM_MONO}" font-size="10.5" fill="${p.secondary}">${escapeXml(aliveFact)}</text>`,
  );
  parts.push(
    `<text x="2" y="165" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.muted}">${escapeXml(ctx.syncStatusText)}</text>`,
  );

  let leftBottom = 176;

  if (ctx.originReceiptCount > 0) {
    const receiptLine =
      ctx.originReceiptCount <= ctx.appliedFilters.shownCount
        ? `${formatInt(ctx.originReceiptCount)}/${formatInt(ctx.appliedFilters.shownCount)} ${labels.receipts}`
        : `${formatInt(ctx.originReceiptCount)} ${labels.receipts}`;
    parts.push(
      `<text x="2" y="181" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.secondary}">${escapeXml(receiptLine)}</text>`,
    );
    leftBottom = 192;
  }

  if (ctx.unsignedStats !== null) {
    const mergeRateStr = formatMergeRate(ctx.unsignedStats.mergeRate);
    const medianStr = formatDurationHours(ctx.unsignedStats.medianMergeTimeHours, locale);
    const openStr = `${formatInt(ctx.unsignedStats.openCount)} ${labels.open}`;
    const statsDividerY = leftBottom;

    parts.push(
      `<line x1="2" y1="${statsDividerY}" x2="188" y2="${statsDividerY}" stroke="${p.divider}" stroke-width="0.75"/>`,
    );
    parts.push(
      `<text x="2" y="${statsDividerY + 15}" font-family="${SYSTEM_MONO}" font-size="9" letter-spacing="0.4" fill="${p.muted}">${labels.unsigned}</text>`,
    );
    parts.push(
      `<text x="2" y="${statsDividerY + 30}" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.secondary}">${labels.rate} ${escapeXml(mergeRateStr)}</text>`,
    );
    parts.push(
      `<text x="2" y="${statsDividerY + 45}" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.secondary}">${escapeXml(`${labels.rail.median} ${medianStr} · ${openStr}`)}</text>`,
    );
    leftBottom = statsDividerY + 54;
  }

  // Right hairline-ruled repository column (x=224..776)
  let rightBottom = 176;

  if (ctx.topRepos.length === 0) {
    const emptyMsg =
      ctx.appliedFilters.activeTotal > 0
        ? labels.filteredEmpty
        : labels.empty;
    parts.push(
      `<text x="228" y="96" font-family="${SYSTEM_SANS}" font-size="13" fill="${p.secondary}">${escapeXml(emptyMsg)}</text>`,
    );
  } else {
    const firstRowY = 36;
    const rowStep = 30;
    const maxPrCount = Math.max(1, ctx.topRepos[0]?.prCount ?? 1);
    const starIconSize = 10;

    for (let i = 0; i < ctx.topRepos.length; i += 1) {
      const repo = ctx.topRepos[i];
      if (repo === undefined) {
        continue;
      }
      const rowY = firstRowY + i * rowStep;
      const isArchived = repo.upstreamStatus === 'archived';
      const isGone = repo.upstreamStatus === 'gone';

      if (i > 0) {
        parts.push(
          `<line x1="224" y1="${rowY - 19}" x2="776" y2="${rowY - 19}" stroke="${p.divider}" stroke-width="0.75"/>`,
        );
      }

      // Calibrated left tick mark encoding PR weight & liveness
      const tickBottom = rowY + 1;
      let tickTop: number;
      if (isGone) {
        tickTop = tickBottom - 6;
      } else if (i === 0) {
        tickTop = tickBottom - 13;
      } else {
        const scaled = Math.round(8 + (repo.prCount / maxPrCount) * 4);
        const clamped = repo.prCount === 1 ? 9 : Math.max(9, Math.min(13, scaled));
        tickTop = tickBottom - clamped;
      }

      const tickColor = i === 0 ? p.leadAccent : p.ink;
      const tickWidth = i === 0 ? '2' : '1.25';
      const dashAttr = isArchived ? ' stroke-dasharray="2.5 2"' : '';
      const opacityAttr = isGone ? ' opacity="0.45"' : '';

      parts.push(
        `<line x1="228" y1="${tickTop}" x2="228" y2="${tickBottom}" stroke="${tickColor}" stroke-width="${tickWidth}"${dashAttr}${opacityAttr}/>`,
      );

      const hasStatus = isArchived || isGone;
      const prText = `${formatPaddedNum(repo.prCount)} ${locale === 'zh-CN' || repo.prCount === 1 ? 'PR' : 'PRs'}`;
      const statusEndX = Math.min(646, 706 - Math.ceil(prText.length * 7.5) - 12);
      const safeRepo = formatSafeText(repo.repoFullName, hasStatus ? 36 : 50);
      const starCount = formatCompactCount(repo.stars);
      const starTextW = Math.ceil(starCount.length * 6.7);
      const starIconX = 774 - starTextW - 4 - starIconSize;

      parts.push(
        `<text x="240" y="${rowY}" font-family="${SYSTEM_SANS}" font-size="13" font-weight="${i === 0 ? '600' : '400'}" fill="${p.ink}">${safeRepo}</text>`,
      );
      if (hasStatus) {
        const statusLabel = isArchived ? labels.archived : labels.unavailable;
        parts.push(
          `<text x="${statusEndX}" y="${rowY}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.muted}">${statusLabel}</text>`,
        );
      }
      parts.push(
        `<text x="706" y="${rowY}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="12" font-weight="600" fill="${p.ink}">${escapeXml(prText)}</text>`,
      );
      parts.push(renderGeometricStarIcon(starIconX, rowY - 8.8, starIconSize, p.secondary));
      parts.push(
        `<text x="774" y="${rowY}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="11" fill="${p.secondary}">${escapeXml(starCount)}</text>`,
      );
    }

    rightBottom = Math.max(176, firstRowY + (ctx.topRepos.length - 1) * rowStep + 20);
  }

  const seamBottom = Math.max(leftBottom, rightBottom);
  const bottomRuleY = seamBottom + 8;

  // Vertical architectural seam + footer hairline
  parts.push(
    `<line x1="${SEAM_X}" y1="16" x2="${SEAM_X}" y2="${seamBottom}" stroke="${p.divider}" stroke-width="1"/>`,
  );
  parts.push(
    `<line x1="0" y1="${bottomRuleY}" x2="${RAIL_WIDTH}" y2="${bottomRuleY}" stroke="${p.divider}" stroke-width="1"/>`,
  );

  let footerBaselineY = bottomRuleY + 16;

  // Optional Featured PRs strip
  if (ctx.featuredPrs.length > 0) {
    const accent = ctx.accent?.ink ?? p.ink;
    parts.push(
      `<text x="2" y="${footerBaselineY}" font-family="${SYSTEM_MONO}" font-size="9" font-weight="700" letter-spacing="0.9" fill="${accent}">${escapeXml(labels.featured.heading)}</text>`,
    );
    footerBaselineY += 16;
    for (const pr of ctx.featuredPrs) {
      const refStr = `${formatSafeText(pr.repoFullName, 26)} #${String(pr.prNumber)}`;
      const titleStr = formatSafeText(pr.title, 52);
      const deltaStr = `+${formatCompactCount(pr.additions)}/-${formatCompactCount(pr.deletions)}`;
      parts.push(
        `<text x="2" y="${footerBaselineY}" font-family="${SYSTEM_MONO}" font-size="10.5" font-weight="600" fill="${p.ink}">${refStr}</text>`,
      );
      parts.push(
        `<text x="240" y="${footerBaselineY}" font-family="${SYSTEM_SANS}" font-size="11" fill="${p.secondary}">${titleStr}</text>`,
      );
      parts.push(
        `<text x="776" y="${footerBaselineY}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.muted}">${escapeXml(deltaStr)}</text>`,
      );
      footerBaselineY += 19;
    }
    parts.push(
      `<line x1="0" y1="${footerBaselineY - 6}" x2="${RAIL_WIDTH}" y2="${footerBaselineY - 6}" stroke="${p.divider}" stroke-width="0.75"/>`,
    );
    footerBaselineY += 10;
  }

  if (ctx.appliedFilters.disclosureText !== null) {
    const prefix = `${labels.filtered} ${formatInt(ctx.appliedFilters.shownCount)}/${formatInt(ctx.appliedFilters.activeTotal)} · `;
    parts.push(
      `<text x="2" y="${footerBaselineY}" font-family="${SYSTEM_MONO}" font-size="9.5" fill="${p.secondary}">${escapeXml(prefix)}${formatSafeText(ctx.appliedFilters.disclosureText, 88)}</text>`,
    );
    footerBaselineY += 17;
  }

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

  const footerLeftLabel = ctx.customTitle
    ? formatSafeText(ctx.customTitle, 44)
    : labels.rail.footer;
  const ruleColor = ctx.accent?.ink ?? p.topRule;

  parts.push(
    `<text x="2" y="${footerBaselineY}" font-family="${SYSTEM_MONO}" font-size="9.5" fill="${p.muted}">${footerLeftLabel}</text>`,
  );
  parts.push(
    `<text x="776" y="${footerBaselineY}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="9.5" fill="${ctx.accent?.ink ?? p.secondary}">${escapeXml(footerRight)}</text>`,
  );

  const totalHeight = footerBaselineY + 15;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${RAIL_WIDTH}" height="${totalHeight}" viewBox="0 0 ${RAIL_WIDTH} ${totalHeight}" role="img"${ctx.locale === 'zh-CN' ? ' lang="zh-CN"' : ''} aria-label="${ctx.titleText}">`,
    `<title>${ctx.titleText}</title>`,
    `<desc>${ctx.descText}</desc>`,
    `<rect x="0" y="0" width="${RAIL_WIDTH}" height="${totalHeight}" fill="${p.canvas}"/>`,
    `<line x1="0" y1="1" x2="${RAIL_WIDTH}" y2="1" stroke="${ruleColor}" stroke-width="1.5"/>`,
    ...parts,
    `<line x1="0" y1="${totalHeight - 1}" x2="${RAIL_WIDTH}" y2="${totalHeight - 1}" stroke="${ruleColor}" stroke-width="1.5"/>`,
    `</svg>`,
  ].join('');
}

export const RAIL_THEME: ThemeDefinition = {
  name: 'rail',
  width: RAIL_WIDTH,
  layout: 'wide',
  author: 'gitreceipt',
  description: {
    en: 'Swiss minimalist two-column architectural rail with clean hairline rules',
    'zh-CN': '极简瑞士分栏风：大数字总览与细线排版',
  },
  supportsAccent: true,
  supportsFeatured: true,
  render: renderRail,
};
