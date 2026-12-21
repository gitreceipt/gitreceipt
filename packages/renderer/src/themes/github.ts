import {
  escapeXml,
  formatSafeText,
  measureDisplayWidth,
  sanitizeText,
  truncateByDisplayWidth,
} from '../escape.js';
import {
  formatCompactCount,
  formatDurationHours,
  formatInt,
  formatMergeRate,
} from '../metrics.js';
import type { ColorMode } from '../types.js';
import { renderGithubStarIcon } from './icons.js';
import { resolveLanguageColor } from './languages.js';
import {
  SYSTEM_MONO,
  SYSTEM_SANS,
  type PreparedRenderContext,
  type ThemeDefinition,
} from './types.js';

const GITHUB_WIDTH = 780;
const HEADER_HEIGHT = 44;

export interface GithubPalette {
  readonly bg: string;
  readonly headerBg: string;
  readonly border: string;
  readonly divider: string;
  readonly ink: string;
  readonly secondary: string;
  readonly muted: string;
  readonly purple: string;
  readonly pillFill: string;
  readonly pillOpacity: string;
}

export const GITHUB_PALETTES: Readonly<Record<ColorMode, GithubPalette>> = {
  light: {
    bg: '#ffffff',
    headerBg: '#f6f8fa',
    border: '#d0d7de',
    divider: '#d8dee4',
    ink: '#1f2328',
    secondary: '#59636e',
    muted: '#6e7781',
    purple: '#8250df',
    pillFill: '#afb8c1',
    pillOpacity: '0.28',
  },
  dark: {
    bg: '#0d1117',
    headerBg: '#161b22',
    border: '#30363d',
    divider: '#21262d',
    ink: '#e6edf3',
    secondary: '#8b949e',
    muted: '#7d8590',
    purple: '#a371f7',
    pillFill: '#6e7681',
    pillOpacity: '0.4',
  },
};

function renderMergeOcticon(color: string): string {
  return [
    `<g transform="translate(16, 14)" fill="${color}">`,
    `<path fill-rule="evenodd" d="M5.45 5.154A4.25 4.25 0 0 0 9.25 7.5h1.378a2.251 2.251 0 1 1 0 1.5H9.25A5.734 5.734 0 0 1 5 7.123v3.505a2.25 2.25 0 1 1-1.5 0V5.372a2.25 2.25 0 1 1 1.95-.218ZM4.25 13.5a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5Zm8.5-4.5a.75.75 0 1 0 0-1.5.75.75 0 0 0 0 1.5ZM5 3.25a.75.75 0 1 0-1.5 0 .75.75 0 0 0 1.5 0Z"/>`,
    `</g>`,
  ].join('');
}

function renderGithub(ctx: PreparedRenderContext): string {
  const p = GITHUB_PALETTES[ctx.mode];
  const accent = ctx.accent?.ink ?? p.purple;
  const { labels, locale } = ctx;
  const parts: string[] = [];

  // Native Box header bar (44px)
  const countStr = formatInt(ctx.appliedFilters.shownCount);
  const pillW = Math.max(24, Math.ceil(countStr.length * 7.5 + 14));
  const truncatedCustomTitle = ctx.customTitle
    ? truncateByDisplayWidth(sanitizeText(ctx.customTitle), 26)
    : null;
  const titleHeading = truncatedCustomTitle !== null ? escapeXml(truncatedCustomTitle) : labels.merged;
  const pillX = truncatedCustomTitle !== null
    ? Math.min(360, Math.max(112, Math.round(38 + measureDisplayWidth(truncatedCustomTitle) * 7.6 + 12)))
    : locale === 'zh-CN'
      ? 168
      : 188;

  const safeLogin = formatSafeText(ctx.loginRaw, 26);
  const repoCountWord = ctx.health.uniqueRepos === 1 ? labels.repo : labels.repos;
  const aliveClause =
    ctx.health.uniqueRepos > 0
      ? ` · ${formatInt(ctx.health.aliveRepos)}/${formatInt(ctx.health.uniqueRepos)} ${labels.alive}`
      : '';
  const headerRight = `@${safeLogin} · ${formatInt(ctx.health.uniqueRepos)} ${repoCountWord}${escapeXml(aliveClause)}`;

  parts.push(`<rect x="0" y="0" width="${GITHUB_WIDTH}" height="${HEADER_HEIGHT}" fill="${p.headerBg}"/>`);
  parts.push(
    `<line x1="0" y1="${HEADER_HEIGHT}" x2="${GITHUB_WIDTH}" y2="${HEADER_HEIGHT}" stroke="${p.border}" stroke-width="1"/>`,
  );
  parts.push(renderMergeOcticon(accent));
  parts.push(
    `<text x="38" y="26.5" font-family="${SYSTEM_SANS}" font-size="13.5" font-weight="600" fill="${p.ink}">${titleHeading}</text>`,
  );
  parts.push(
    `<rect x="${pillX}" y="13.5" width="${pillW}" height="18" rx="9" fill="${p.pillFill}" fill-opacity="${p.pillOpacity}"/>`,
  );
  parts.push(
    `<text x="${pillX + pillW / 2}" y="26" text-anchor="middle" font-family="${SYSTEM_SANS}" font-size="11.5" font-weight="600" fill="${p.ink}">${escapeXml(countStr)}</text>`,
  );
  parts.push(
    `<text x="762" y="26" text-anchor="end" font-family="${SYSTEM_SANS}" font-size="12" fill="${p.secondary}">${headerRight}</text>`,
  );

  let cursorY: number;

  if (ctx.topRepos.length === 0) {
    const emptyMsg =
      ctx.appliedFilters.activeTotal > 0
        ? labels.filteredEmpty
        : labels.empty;
    parts.push(
      `<text x="${GITHUB_WIDTH / 2}" y="75" text-anchor="middle" font-family="${SYSTEM_SANS}" font-size="12.5" fill="${p.secondary}">${escapeXml(emptyMsg)}</text>`,
    );
    cursorY = 96;
  } else {
    const firstCenterY = 70;
    const rowStep = 30;
    const starIconSize = 11;

    for (let i = 0; i < ctx.topRepos.length; i += 1) {
      const repo = ctx.topRepos[i];
      if (repo === undefined) {
        continue;
      }
      const cy = firstCenterY + i * rowStep;
      if (i > 0) {
        parts.push(
          `<line x1="1" y1="${cy - 15}" x2="${GITHUB_WIDTH - 1}" y2="${cy - 15}" stroke="${p.divider}" stroke-width="1"/>`,
        );
      }

      const langColor = resolveLanguageColor(repo.primaryLanguage, p.purple);
      const safeRepo = formatSafeText(repo.repoFullName, 40);
      const langText =
        repo.primaryLanguage !== null && repo.primaryLanguage.trim().length > 0
          ? formatSafeText(repo.primaryLanguage, 14)
          : '—';
      const statusText =
        repo.upstreamStatus === 'archived'
          ? labels.archived
          : repo.upstreamStatus === 'gone'
            ? labels.unavailable
            : null;
      const mergedText = locale === 'zh-CN'
        ? `已合并 ${formatInt(repo.prCount)} 个`
        : `${formatInt(repo.prCount)} merged`;
      const starsCount = formatCompactCount(repo.stars);
      const starTextW = Math.ceil(starsCount.length * 7.25);
      const starIconX = 762 - starTextW - 4 - starIconSize;

      parts.push(`<circle cx="22" cy="${cy}" r="4.5" fill="${langColor}"/>`);
      parts.push(
        `<text x="36" y="${cy + 4}" font-family="${SYSTEM_SANS}" font-size="13" font-weight="600" fill="${p.ink}">${safeRepo}</text>`,
      );
      parts.push(
        `<text x="390" y="${cy + 4}" font-family="${SYSTEM_SANS}" font-size="12" fill="${p.secondary}">${langText}</text>`,
      );
      if (statusText !== null) {
        parts.push(
          `<text x="510" y="${cy + 4}" font-family="${SYSTEM_MONO}" font-size="11" fill="${p.muted}">${statusText}</text>`,
        );
      }
      parts.push(
        `<text x="688" y="${cy + 4}" text-anchor="end" font-family="${SYSTEM_SANS}" font-size="12" font-weight="600" fill="${accent}">${escapeXml(mergedText)}</text>`,
      );
      parts.push(renderGithubStarIcon(starIconX, cy - 5.5, starIconSize, p.secondary));
      parts.push(
        `<text x="762" y="${cy + 4}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="12" fill="${p.secondary}">${escapeXml(starsCount)}</text>`,
      );
    }
    cursorY = firstCenterY + (ctx.topRepos.length - 1) * rowStep + 24;
  }

  // Optional Featured PRs strip
  if (ctx.featuredPrs.length > 0) {
    parts.push(
      `<line x1="0" y1="${cursorY}" x2="${GITHUB_WIDTH}" y2="${cursorY}" stroke="${p.divider}" stroke-width="1"/>`,
    );
    parts.push(
      `<text x="18" y="${cursorY + 18}" font-family="${SYSTEM_MONO}" font-size="9.5" font-weight="700" letter-spacing="0.8" fill="${accent}">${escapeXml(labels.featured.heading)}</text>`,
    );
    cursorY += 26;
    for (const pr of ctx.featuredPrs) {
      const refStr = `${formatSafeText(pr.repoFullName, 26)} #${String(pr.prNumber)}`;
      const titleStr = formatSafeText(pr.title, 48);
      const deltaStr = `+${formatCompactCount(pr.additions)}/-${formatCompactCount(pr.deletions)}`;
      parts.push(
        `<text x="18" y="${cursorY + 12}" font-family="${SYSTEM_MONO}" font-size="11" font-weight="600" fill="${p.ink}">${refStr}</text>`,
      );
      parts.push(
        `<text x="278" y="${cursorY + 12}" font-family="${SYSTEM_SANS}" font-size="11.5" fill="${p.secondary}">${titleStr}</text>`,
      );
      parts.push(
        `<text x="762" y="${cursorY + 12}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="10.5" fill="${p.muted}">${escapeXml(deltaStr)}</text>`,
      );
      cursorY += 22;
    }
    cursorY += 6;
  }

  // Optional unsigned stats hairline strip (zero yellow pill)
  if (ctx.unsignedStats !== null) {
    parts.push(
      `<line x1="0" y1="${cursorY}" x2="${GITHUB_WIDTH}" y2="${cursorY}" stroke="${p.divider}" stroke-width="1"/>`,
    );
    const mergeRateStr = escapeXml(formatMergeRate(ctx.unsignedStats.mergeRate));
    const medianStr = escapeXml(formatDurationHours(ctx.unsignedStats.medianMergeTimeHours, locale));
    const openStr = escapeXml(`${formatInt(ctx.unsignedStats.openCount)} ${labels.open}`);

    parts.push(
      `<text x="18" y="${cursorY + 20}" font-family="${SYSTEM_SANS}" font-size="11.5" fill="${p.secondary}">${labels.rate} <tspan font-weight="600" fill="${p.ink}">${mergeRateStr}</tspan> · ${labels.median} <tspan font-weight="600" fill="${p.ink}">${medianStr}</tspan> · ${openStr}</text>`,
    );
    parts.push(
      `<text x="762" y="${cursorY + 20}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="10.5" fill="${p.muted}">${labels.unsigned}</text>`,
    );
    cursorY += 32;
  }

  // Mandatory filter disclosure hairline row
  if (ctx.appliedFilters.disclosureText !== null) {
    parts.push(
      `<line x1="0" y1="${cursorY}" x2="${GITHUB_WIDTH}" y2="${cursorY}" stroke="${p.divider}" stroke-width="1"/>`,
    );
    const prefix = `${labels.filtered} ${formatInt(ctx.appliedFilters.shownCount)}/${formatInt(ctx.appliedFilters.activeTotal)} · `;
    parts.push(
      `<text x="18" y="${cursorY + 18}" font-family="${SYSTEM_MONO}" font-size="10.5" fill="${p.muted}">${escapeXml(prefix)}${formatSafeText(ctx.appliedFilters.disclosureText, 84)}</text>`,
    );
    cursorY += 28;
  }

  // Quiet footer
  const footerY = cursorY;
  const totalHeight = footerY + 36;
  const receiptSegment =
    ctx.originReceiptCount > 0
      ? ctx.originReceiptCount <= ctx.appliedFilters.shownCount
        ? ` · ${formatInt(ctx.originReceiptCount)}/${formatInt(ctx.appliedFilters.shownCount)} GPG`
        : ` · ${formatInt(ctx.originReceiptCount)} GPG`
      : '';
  const footerLeft = ctx.isPreview
    ? `${ctx.syncStatusText} · gitreceipt.org`
    : `${ctx.syncStatusText} · gitreceipt-data${receiptSegment}`;
  const modeLabel = ctx.isPreview ? labels.preview : ctx.isAttested ? labels.attested : labels.collected;
  const anchorSegment =
    ctx.anchorStatus === 'confirmed' && ctx.bitcoinBlockHeight !== null
      ? ` · OTS #${ctx.bitcoinBlockHeight}`
      : ctx.anchorStatus === 'pending'
        ? ` · ${labels.anchoring}`
        : '';
  const footerRightBase =
    ctx.headSeq !== null && ctx.headDigestPrefix !== null && ctx.headDigestPrefix.length > 0
      ? `${modeLabel} · #${ctx.headSeq} · ${ctx.headDigestPrefix}`
      : modeLabel;
  const footerRight = `${footerRightBase}${anchorSegment}`;

  parts.push(
    `<line x1="0" y1="${footerY}" x2="${GITHUB_WIDTH}" y2="${footerY}" stroke="${p.divider}" stroke-width="1"/>`,
  );
  parts.push(
    `<text x="18" y="${footerY + 22}" font-family="${SYSTEM_SANS}" font-size="11.5" fill="${p.secondary}">${escapeXml(footerLeft)}</text>`,
  );
  parts.push(
    `<text x="762" y="${footerY + 22}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="11" fill="${p.muted}">${escapeXml(footerRight)}</text>`,
  );

  const clipId = `gr-clip-github-${ctx.mode}`;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${GITHUB_WIDTH}" height="${totalHeight}" viewBox="0 0 ${GITHUB_WIDTH} ${totalHeight}" role="img"${ctx.locale === 'zh-CN' ? ' lang="zh-CN"' : ''} aria-label="${ctx.titleText}">`,
    `<title>${ctx.titleText}</title>`,
    `<desc>${ctx.descText}</desc>`,
    `<defs><clipPath id="${clipId}"><rect x="0.5" y="0.5" width="${GITHUB_WIDTH - 1}" height="${totalHeight - 1}" rx="6"/></clipPath></defs>`,
    `<g clip-path="url(#${clipId})">`,
    `<rect x="0" y="0" width="${GITHUB_WIDTH}" height="${totalHeight}" fill="${p.bg}"/>`,
    ...parts,
    `</g>`,
    `<rect x="0.5" y="0.5" width="${GITHUB_WIDTH - 1}" height="${totalHeight - 1}" rx="6" fill="none" stroke="${p.border}" stroke-width="1"/>`,
    `</svg>`,
  ].join('');
}

export const GITHUB_THEME: ThemeDefinition = {
  name: 'github',
  width: GITHUB_WIDTH,
  layout: 'wide',
  author: 'gitreceipt',
  description: {
    en: 'Native GitHub Box list styling that blends seamlessly into any GitHub profile README',
    'zh-CN': 'GitHub 原生列表框风格，与 GitHub 个人主页融为一体',
  },
  supportsAccent: true,
  supportsFeatured: true,
  render: renderGithub,
};
