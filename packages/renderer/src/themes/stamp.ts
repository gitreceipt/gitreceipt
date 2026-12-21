import { escapeXml, formatSafeText } from '../escape.js';
import {
  formatCompactCount,
  formatDurationHours,
  formatInt,
  formatMergeRate,
} from '../metrics.js';
import type { ColorMode } from '../types.js';
import { resolveLanguageColor } from './languages.js';
import {
  SYSTEM_MONO,
  SYSTEM_SANS,
  type PreparedRenderContext,
  type ThemeDefinition,
} from './types.js';

const STAMP_WIDTH = 380;
const PAD_X = 32;
const RIGHT_X = STAMP_WIDTH - PAD_X; // 348
const CENTER_X = STAMP_WIDTH / 2; // 190
const PERF_INSET = 1.5;
const PERF_RADIUS = 5.5;
const PERF_PITCH = 18;

export interface StampPalette {
  readonly paper: string;
  readonly innerPaper: string;
  readonly border: string;
  readonly rule: string;
  readonly ink: string;
  readonly secondary: string;
  readonly muted: string;
  readonly accent: string;
}

export const STAMP_PALETTES: Readonly<Record<ColorMode, StampPalette>> = {
  light: {
    paper: '#f9f4e8',
    innerPaper: '#fdfbf5',
    border: '#d6ccb8',
    rule: '#e2d9c8',
    ink: '#1c1917',
    secondary: '#57534e',
    muted: '#78716c',
    accent: '#b42318',
  },
  dark: {
    paper: '#15171c',
    innerPaper: '#1a1d24',
    border: '#2d323c',
    rule: '#262b34',
    ink: '#ece8df',
    secondary: '#a3a8b3',
    muted: '#848a96',
    accent: '#f07167',
  },
};

function fmt(n: number): string {
  return n.toFixed(2).replace(/\.?0+$/, '');
}

/**
 * Build a crisp vector postage-stamp contour with inward semicircular perforations
 * along all 4 sides, inset safely within the SVG viewport.
 */
function buildPostageContourPath(width: number, height: number): string {
  const x0 = PERF_INSET;
  const y0 = PERF_INSET;
  const x1 = width - PERF_INSET;
  const y1 = height - PERF_INSET;
  const r = PERF_RADIUS;

  const hSpan = x1 - x0;
  const vSpan = y1 - y0;
  const hCount = Math.max(8, Math.floor((hSpan - 18) / PERF_PITCH));
  const vCount = Math.max(10, Math.floor((vSpan - 18) / PERF_PITCH));
  const hStep = (hSpan - 16) / hCount;
  const vStep = (vSpan - 16) / vCount;

  const cmds: string[] = [`M ${fmt(x0)} ${fmt(y0)}`];

  // Top edge (left -> right) with downward semicircular cutouts
  for (let i = 0; i < hCount; i += 1) {
    const cx = x0 + 8 + (i + 0.5) * hStep;
    cmds.push(`L ${fmt(cx - r)} ${fmt(y0)}`);
    cmds.push(`A ${fmt(r)} ${fmt(r)} 0 0 0 ${fmt(cx + r)} ${fmt(y0)}`);
  }
  cmds.push(`L ${fmt(x1)} ${fmt(y0)}`);

  // Right edge (top -> bottom) with leftward semicircular cutouts
  for (let i = 0; i < vCount; i += 1) {
    const cy = y0 + 8 + (i + 0.5) * vStep;
    cmds.push(`L ${fmt(x1)} ${fmt(cy - r)}`);
    cmds.push(`A ${fmt(r)} ${fmt(r)} 0 0 0 ${fmt(x1)} ${fmt(cy + r)}`);
  }
  cmds.push(`L ${fmt(x1)} ${fmt(y1)}`);

  // Bottom edge (right -> left) with upward semicircular cutouts
  for (let i = hCount - 1; i >= 0; i -= 1) {
    const cx = x0 + 8 + (i + 0.5) * hStep;
    cmds.push(`L ${fmt(cx + r)} ${fmt(y1)}`);
    cmds.push(`A ${fmt(r)} ${fmt(r)} 0 0 0 ${fmt(cx - r)} ${fmt(y1)}`);
  }
  cmds.push(`L ${fmt(x0)} ${fmt(y1)}`);

  // Left edge (bottom -> top) with rightward semicircular cutouts
  for (let i = vCount - 1; i >= 0; i -= 1) {
    const cy = y0 + 8 + (i + 0.5) * vStep;
    cmds.push(`L ${fmt(x0)} ${fmt(cy + r)}`);
    cmds.push(`A ${fmt(r)} ${fmt(r)} 0 0 0 ${fmt(x0)} ${fmt(cy - r)}`);
  }

  cmds.push('Z');
  return cmds.join(' ');
}

function renderPostmarkSeal(
  cx: number,
  cy: number,
  accent: string,
  topText: string,
  midText: string,
  botText: string,
): string {
  const waves = [-14, -7, 0, 7, 14]
    .map((dy) => {
      const y = cy + dy;
      return `<path d="M ${cx - 88} ${y} Q ${cx - 76} ${y - 3} ${cx - 64} ${y} T ${cx - 42} ${y}" fill="none" stroke="${accent}" stroke-width="0.9" opacity="0.32"/>`;
    })
    .join('');

  return [
    `<g transform="rotate(-10 ${cx} ${cy})">`,
    waves,
    `<circle cx="${cx}" cy="${cy}" r="38" fill="none" stroke="${accent}" stroke-width="1.5" opacity="0.82"/>`,
    `<circle cx="${cx}" cy="${cy}" r="31.5" fill="none" stroke="${accent}" stroke-width="0.75" stroke-dasharray="2.5 2" opacity="0.65"/>`,
    `<line x1="${cx - 30}" y1="${cy - 10}" x2="${cx + 30}" y2="${cy - 10}" stroke="${accent}" stroke-width="0.75" opacity="0.55"/>`,
    `<line x1="${cx - 30}" y1="${cy + 10}" x2="${cx + 30}" y2="${cy + 10}" stroke="${accent}" stroke-width="0.75" opacity="0.55"/>`,
    `<text x="${cx}" y="${cy - 15}" text-anchor="middle" font-family="${SYSTEM_MONO}" font-size="6.8" font-weight="700" letter-spacing="1.2" fill="${accent}" opacity="0.88">${escapeXml(topText)}</text>`,
    `<text x="${cx}" y="${cy + 3.5}" text-anchor="middle" font-family="${SYSTEM_MONO}" font-size="8.5" font-weight="700" letter-spacing="0.6" fill="${accent}">${escapeXml(midText)}</text>`,
    `<text x="${cx}" y="${cy + 21.5}" text-anchor="middle" font-family="${SYSTEM_MONO}" font-size="6.8" letter-spacing="0.8" fill="${accent}" opacity="0.85">${escapeXml(botText)}</text>`,
    `</g>`,
  ].join('');
}

function renderStamp(ctx: PreparedRenderContext): string {
  const p = STAMP_PALETTES[ctx.mode];
  const accent = ctx.accent?.ink ?? p.accent;
  const { labels, locale } = ctx;
  const parts: string[] = [];

  // Top postage masthead inside the inner frame
  const topHeading = ctx.customTitle
    ? formatSafeText(ctx.customTitle, 24)
    : escapeXml(labels.stamp.topHeading);
  parts.push(
    `<text x="${PAD_X}" y="44" font-family="${SYSTEM_MONO}" font-size="9" font-weight="700" letter-spacing="1.4" fill="${accent}">${topHeading}</text>`,
  );
  parts.push(
    `<text x="${RIGHT_X}" y="44" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="9" font-weight="700" letter-spacing="2.2" fill="${p.muted}">GITRECEIPT</text>`,
  );
  parts.push(
    `<line x1="${PAD_X}" y1="53" x2="${RIGHT_X}" y2="53" stroke="${accent}" stroke-width="0.75" opacity="0.45"/>`,
  );

  // Hero denomination block + vintage postal cancellation seal
  const shownPadded = formatInt(ctx.appliedFilters.shownCount).padStart(2, '0');
  const safeLogin = formatSafeText(ctx.loginRaw, 22);
  const repoWord = ctx.health.uniqueRepos === 1 ? labels.repo : labels.repos;

  const countFontSize = shownPadded.length >= 4 ? 28 : shownPadded.length === 3 ? 35 : 44;
  const labelX = Math.min(128, Math.round(PAD_X + shownPadded.length * (countFontSize * 0.62) + 9));

  parts.push(
    `<text x="${PAD_X}" y="106" font-family="${SYSTEM_MONO}" font-size="${countFontSize}" font-weight="700" letter-spacing="-1.5" fill="${p.ink}">${escapeXml(shownPadded)}</text>`,
  );
  parts.push(
    `<text x="${labelX}" y="90" font-family="${SYSTEM_MONO}" font-size="9.5" font-weight="700" letter-spacing="1" fill="${accent}">${escapeXml(labels.stamp.denomination)}</text>`,
  );
  parts.push(
    `<text x="${labelX}" y="104" font-family="${SYSTEM_SANS}" font-size="10.5" font-weight="600" fill="${p.secondary}">${escapeXml(labels.merged)}</text>`,
  );

  parts.push(
    `<text x="${PAD_X}" y="128" font-family="${SYSTEM_MONO}" font-size="11.5" font-weight="600" fill="${p.ink}">@${safeLogin}</text>`,
  );
  const alivePart =
    ctx.health.uniqueRepos > 0
      ? ` · ${formatInt(ctx.health.aliveRepos)}/${formatInt(ctx.health.uniqueRepos)} ${labels.alive}`
      : '';
  parts.push(
    `<text x="${PAD_X}" y="145" font-family="${SYSTEM_MONO}" font-size="9.5" fill="${p.secondary}">${escapeXml(`${formatInt(ctx.health.uniqueRepos)} ${repoWord}${alivePart}`)}</text>`,
  );

  // Subtle language color dots strip
  if (ctx.topLanguages.length > 0) {
    let dotX = PAD_X;
    for (const lang of ctx.topLanguages.slice(0, 4)) {
      const color = resolveLanguageColor(lang, accent);
      const shortLang = formatSafeText(lang, 10);
      parts.push(`<circle cx="${dotX + 3.5}" cy="160.5" r="3" fill="${color}"/>`);
      parts.push(
        `<text x="${dotX + 10}" y="164" font-family="${SYSTEM_MONO}" font-size="8.5" fill="${p.muted}">${shortLang}</text>`,
      );
      dotX += Math.min(72, lang.length * 5.6 + 20);
      if (dotX > 220) break;
    }
  }

  // Circular postmark seal on the right
  const sealTop = ctx.isPreview ? 'PREVIEW' : ctx.isAttested ? 'SIGSTORE' : labels.collected.toUpperCase();
  const sealMid = ctx.isPreview
    ? labels.previewCode
    : ctx.headSeq !== null
      ? `HEAD #${ctx.headSeq}`
      : ctx.isBackfilling
        ? labels.backfilling
        : labels.stamp.verifiedMark;
  const sealBot = ctx.syncDate;
  parts.push(renderPostmarkSeal(298, 114, accent, sealTop, sealMid, sealBot));

  let cursorY = 180;
  parts.push(
    `<line x1="${PAD_X}" y1="${cursorY}" x2="${RIGHT_X}" y2="${cursorY}" stroke="${p.rule}" stroke-width="1" stroke-dasharray="3 3"/>`,
  );
  cursorY += 16;

  // Compact repo rows
  if (ctx.topRepos.length === 0) {
    const emptyMsg = ctx.appliedFilters.activeTotal > 0 ? labels.filteredEmpty : labels.empty;
    parts.push(
      `<text x="${CENTER_X}" y="${cursorY + 14}" text-anchor="middle" font-family="${SYSTEM_SANS}" font-size="10.5" fill="${p.secondary}">${escapeXml(emptyMsg)}</text>`,
    );
    cursorY += 32;
  } else {
    parts.push(
      `<text x="${PAD_X}" y="${cursorY}" font-family="${SYSTEM_MONO}" font-size="8.5" letter-spacing="0.8" fill="${p.muted}">${labels.receipt.repository}</text>`,
    );
    parts.push(
      `<text x="${RIGHT_X - 46}" y="${cursorY}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="8.5" letter-spacing="0.8" fill="${p.muted}">${labels.receipt.prs}</text>`,
    );
    parts.push(
      `<text x="${RIGHT_X}" y="${cursorY}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="8.5" letter-spacing="0.8" fill="${p.muted}">${labels.receipt.stars}</text>`,
    );
    cursorY += 16;

    for (const repo of ctx.topRepos) {
      const langColor = resolveLanguageColor(repo.primaryLanguage, p.muted);
      const badge =
        repo.upstreamStatus === 'archived'
          ? ` [${labels.archivedTag}]`
          : repo.upstreamStatus === 'gone'
            ? ` [${labels.goneTag}]`
            : '';
      parts.push(`<circle cx="${PAD_X + 3.5}" cy="${cursorY - 3.5}" r="2.8" fill="${langColor}"/>`);
      parts.push(
        `<text x="${PAD_X + 12}" y="${cursorY}" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.ink}">${formatSafeText(repo.repoFullName, badge ? 22 : 28)}${badge ? `<tspan fill="${p.muted}" font-size="9">${escapeXml(badge)}</tspan>` : ''}</text>`,
      );
      parts.push(
        `<text x="${RIGHT_X - 46}" y="${cursorY}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="10" font-weight="600" fill="${p.ink}">${escapeXml(formatInt(repo.prCount).padStart(2, '0'))}</text>`,
      );
      parts.push(
        `<text x="${RIGHT_X}" y="${cursorY}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="9.5" fill="${p.secondary}">${escapeXml(formatCompactCount(repo.stars))}</text>`,
      );
      cursorY += 20;
    }
  }

  // Optional Featured PRs spotlight (compact 2-line entries)
  if (ctx.featuredPrs.length > 0) {
    cursorY += 4;
    parts.push(
      `<line x1="${PAD_X}" y1="${cursorY}" x2="${RIGHT_X}" y2="${cursorY}" stroke="${p.rule}" stroke-width="0.75" stroke-dasharray="2 2"/>`,
    );
    cursorY += 15;
    parts.push(
      `<text x="${PAD_X}" y="${cursorY}" font-family="${SYSTEM_MONO}" font-size="8.5" font-weight="700" letter-spacing="1" fill="${accent}">${escapeXml(labels.featured.heading)}</text>`,
    );
    cursorY += 14;

    for (const pr of ctx.featuredPrs) {
      const refText = `${formatSafeText(pr.repoFullName, 24)} #${String(pr.prNumber)}`;
      const deltaText = `+${formatCompactCount(pr.additions)}/-${formatCompactCount(pr.deletions)}`;
      parts.push(
        `<text x="${PAD_X}" y="${cursorY}" font-family="${SYSTEM_MONO}" font-size="9.5" font-weight="600" fill="${p.ink}">${refText}</text>`,
      );
      parts.push(
        `<text x="${RIGHT_X}" y="${cursorY}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="9" fill="${p.muted}">${escapeXml(deltaText)}</text>`,
      );
      parts.push(
        `<text x="${PAD_X}" y="${cursorY + 13}" font-family="${SYSTEM_SANS}" font-size="9.5" fill="${p.secondary}">${formatSafeText(pr.title, 40)}</text>`,
      );
      cursorY += 28;
    }
  }

  // Optional unsigned stats
  if (ctx.unsignedStats !== null) {
    cursorY += 4;
    parts.push(
      `<text x="${PAD_X}" y="${cursorY + 8}" font-family="${SYSTEM_MONO}" font-size="8.5" fill="${p.muted}">${escapeXml(`${labels.unsigned} · ${labels.rate} ${formatMergeRate(ctx.unsignedStats.mergeRate)} · ${formatDurationHours(ctx.unsignedStats.medianMergeTimeHours, locale)} · ${formatInt(ctx.unsignedStats.openCount)} ${labels.open}`)}</text>`,
    );
    cursorY += 16;
  }

  // Mandatory filter disclosure
  if (ctx.appliedFilters.disclosureText !== null) {
    cursorY += 4;
    const filterText = `${labels.filtered} ${formatInt(ctx.appliedFilters.shownCount)}/${formatInt(ctx.appliedFilters.activeTotal)} · `;
    parts.push(
      `<text x="${PAD_X}" y="${cursorY + 8}" font-family="${SYSTEM_MONO}" font-size="8.5" fill="${p.secondary}">${escapeXml(filterText)}${formatSafeText(ctx.appliedFilters.disclosureText, 36)}</text>`,
    );
    cursorY += 16;
  }

  // Bottom archival serial band
  cursorY += 8;
  parts.push(
    `<line x1="${PAD_X}" y1="${cursorY}" x2="${RIGHT_X}" y2="${cursorY}" stroke="${accent}" stroke-width="0.75" opacity="0.45"/>`,
  );

  const serialParts: string[] = [];
  if (ctx.isPreview) {
    serialParts.push(labels.preview.toUpperCase());
  } else if (ctx.isBackfilling) {
    serialParts.push(ctx.syncStatusText);
  }
  if (ctx.anchorStatus === 'confirmed' && ctx.bitcoinBlockHeight !== null) {
    serialParts.push(`OTS #${ctx.bitcoinBlockHeight}`);
  } else if (ctx.anchorStatus === 'pending') {
    serialParts.push(labels.anchoring);
  }
  if (ctx.originReceiptCount > 0) {
    serialParts.push(
      ctx.originReceiptCount <= ctx.appliedFilters.shownCount
        ? `${formatInt(ctx.originReceiptCount)}/${formatInt(ctx.appliedFilters.shownCount)} GPG`
        : `${formatInt(ctx.originReceiptCount)} GPG`,
    );
  }
  if (ctx.headDigestPrefix) {
    serialParts.push(ctx.headDigestPrefix.toUpperCase());
  }
  const footerLine = serialParts.length > 0 ? serialParts.join(' · ') : labels.stamp.series;

  parts.push(
    `<text x="${CENTER_X}" y="${cursorY + 17}" text-anchor="middle" font-family="${SYSTEM_MONO}" font-size="9" font-weight="600" letter-spacing="1.2" fill="${p.secondary}">${escapeXml(footerLine)}</text>`,
  );

  const totalHeight = cursorY + 46;
  const contour = buildPostageContourPath(STAMP_WIDTH, totalHeight);

  // Inner double archival frame + 4 subtle corner ticks
  const frameOuter = `<rect x="18" y="18" width="${STAMP_WIDTH - 36}" height="${totalHeight - 36}" fill="${p.innerPaper}" stroke="${accent}" stroke-width="1.35" opacity="0.88"/>`;
  const frameInner = `<rect x="23" y="23" width="${STAMP_WIDTH - 46}" height="${totalHeight - 46}" fill="none" stroke="${accent}" stroke-width="0.65" opacity="0.4"/>`;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${STAMP_WIDTH}" height="${totalHeight}" viewBox="0 0 ${STAMP_WIDTH} ${totalHeight}" role="img"${locale === 'en' ? '' : ` lang="${locale}"`} aria-label="${ctx.titleText}">`,
    `<title>${ctx.titleText}</title>`,
    `<desc>${ctx.descText}</desc>`,
    `<path d="${contour}" fill="${p.paper}" stroke="${p.border}" stroke-width="1"/>`,
    frameOuter,
    frameInner,
    ...parts,
    `</svg>`,
  ].join('');
}

export const STAMP_THEME: ThemeDefinition = {
  name: 'stamp',
  width: STAMP_WIDTH,
  layout: 'narrow',
  author: 'gitreceipt',
  description: {
    en: 'Archival commemorative postage stamp with perforated vector border and circular postmark seal',
    'zh-CN': '复古纪念邮票风：矢量齿孔边框 + 倾斜圆形官方邮戳，支持自定义印泥色',
  },
  supportsAccent: true,
  supportsFeatured: true,
  render: renderStamp,
};
