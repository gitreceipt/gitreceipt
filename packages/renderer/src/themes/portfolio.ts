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

const PORTFOLIO_WIDTH = 780;
const PAD_X = 24;
const RIGHT_X = PORTFOLIO_WIDTH - PAD_X; // 756

export interface PortfolioPalette {
  readonly bg: string;
  readonly cardBg: string;
  readonly cardBorder: string;
  readonly border: string;
  readonly divider: string;
  readonly ink: string;
  readonly secondary: string;
  readonly muted: string;
  readonly accent: string;
  readonly addInk: string;
  readonly delInk: string;
  readonly badgeBg: string;
}

export const PORTFOLIO_PALETTES: Readonly<Record<ColorMode, PortfolioPalette>> = {
  light: {
    bg: '#faf8f4',
    cardBg: '#ffffff',
    cardBorder: '#e2ddd3',
    border: '#d8d2c5',
    divider: '#e7e2d8',
    ink: '#18181b',
    secondary: '#52525b',
    muted: '#71717a',
    accent: '#b42318',
    addInk: '#157f4b',
    delInk: '#b42318',
    badgeBg: '#f3efe6',
  },
  dark: {
    bg: '#0d1117',
    cardBg: '#161b22',
    cardBorder: '#2b313a',
    border: '#30363d',
    divider: '#21262d',
    ink: '#eef2f6',
    secondary: '#9aa4b2',
    muted: '#7d8590',
    accent: '#f07167',
    addInk: '#3fb950',
    delInk: '#f85149',
    badgeBg: '#21262d',
  },
};

function renderPortfolio(ctx: PreparedRenderContext): string {
  const p = PORTFOLIO_PALETTES[ctx.mode];
  const accent = ctx.accent?.ink ?? p.accent;
  const { labels, locale } = ctx;
  const zh = locale === 'zh-CN';
  const parts: string[] = [];

  // Top editorial accent bar
  parts.push(`<rect x="0" y="0" width="${PORTFOLIO_WIDTH}" height="3.5" fill="${accent}"/>`);

  // Header band (y = 3.5 .. 80)
  const safeLogin = formatSafeText(ctx.loginRaw, 26);
  const subtitle = ctx.customTitle
    ? formatSafeText(ctx.customTitle, 44)
    : escapeXml(labels.portfolio.subtitle);

  parts.push(
    `<text x="${PAD_X}" y="31" font-family="${SYSTEM_MONO}" font-size="10" font-weight="700" letter-spacing="2" fill="${accent}">GITRECEIPT</text>`,
  );
  parts.push(
    `<text x="${PAD_X + 94}" y="31" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.muted}">·  @${safeLogin}</text>`,
  );
  parts.push(
    `<text x="${PAD_X}" y="58" font-family="${SYSTEM_SANS}" font-size="17" font-weight="700" letter-spacing="-0.3" fill="${p.ink}">${subtitle}</text>`,
  );

  // Compact right KPI strip (4 columns, tabular numerals)
  const kpiItems: readonly { readonly value: string; readonly label: string }[] = [
    { value: formatInt(ctx.appliedFilters.shownCount).padStart(2, '0'), label: labels.portfolio.prsLabel },
    { value: formatInt(ctx.health.uniqueRepos).padStart(2, '0'), label: labels.portfolio.reposLabel },
    {
      value: `+${formatCompactCount(ctx.totalAdditions)}`,
      label: labels.portfolio.linesLabel,
    },
    { value: formatInt(ctx.topLanguages.length), label: labels.portfolio.langsLabel },
  ];
  const kpiPositions = [516, 594, 686, 756] as const;
  for (let i = 0; i < kpiItems.length; i += 1) {
    const item = kpiItems[i]!;
    const x = kpiPositions[i]!;
    parts.push(
      `<text x="${x}" y="42" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="16" font-weight="700" fill="${i === 0 ? accent : p.ink}">${escapeXml(item.value)}</text>`,
    );
    parts.push(
      `<text x="${x}" y="58" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="8.5" letter-spacing="0.6" fill="${p.muted}">${escapeXml(item.label)}</text>`,
    );
  }

  parts.push(
    `<line x1="${PAD_X}" y1="74" x2="${RIGHT_X}" y2="74" stroke="${p.divider}" stroke-width="1"/>`,
  );

  let cursorY = 94;

  // Section header
  const healthParts: string[] = [];
  if (ctx.health.uniqueRepos > 0) {
    healthParts.push(`${formatInt(ctx.health.aliveRepos)}/${formatInt(ctx.health.uniqueRepos)} ${labels.alive}`);
    if (ctx.health.archivedRepos > 0) {
      healthParts.push(`${formatInt(ctx.health.archivedRepos)} ${labels.archived}`);
    }
    if (ctx.health.goneRepos > 0) {
      healthParts.push(`${formatInt(ctx.health.goneRepos)} ${labels.unavailable}`);
    }
  }
  const aliveLabel = healthParts.join(' · ');
  parts.push(
    `<text x="${PAD_X}" y="${cursorY}" font-family="${SYSTEM_MONO}" font-size="9.5" font-weight="700" letter-spacing="1" fill="${p.muted}">${escapeXml(labels.portfolio.featuredHeading)}</text>`,
  );
  if (aliveLabel.length > 0) {
    parts.push(
      `<text x="${RIGHT_X}" y="${cursorY}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="9.5" fill="${p.muted}">${escapeXml(aliveLabel)}</text>`,
    );
  }
  cursorY += 12;

  const featured = ctx.featuredPrs;

  if (featured.length === 0) {
    if (ctx.appliedFilters.shownCount === 0) {
      const emptyMsg = ctx.appliedFilters.activeTotal > 0 ? labels.filteredEmpty : labels.empty;
      parts.push(
        `<rect x="${PAD_X}" y="${cursorY}" width="${RIGHT_X - PAD_X}" height="64" rx="8" fill="${p.cardBg}" stroke="${p.cardBorder}" stroke-width="1"/>`,
      );
      parts.push(
        `<text x="${PORTFOLIO_WIDTH / 2}" y="${cursorY + 36}" text-anchor="middle" font-family="${SYSTEM_SANS}" font-size="12.5" fill="${p.secondary}">${escapeXml(emptyMsg)}</text>`,
      );
      cursorY += 78;
    } else if (ctx.topRepos.length > 0) {
      // Featured PR rows intentionally disabled (featuredPrs === 0); show compact repo summary lines instead
      const chunkSize = 3;
      for (let offset = 0; offset < ctx.topRepos.length; offset += chunkSize) {
        const chunk = ctx.topRepos
          .slice(offset, offset + chunkSize)
          .map((r) => {
            const tag =
              r.upstreamStatus === 'archived'
                ? ` [${labels.archivedTag}]`
                : r.upstreamStatus === 'gone'
                  ? ` [${labels.goneTag}]`
                  : '';
            return `${r.repoFullName}${tag} (${formatCompactCount(r.stars)})`;
          })
          .join(' · ');
        parts.push(
          `<text x="${PAD_X}" y="${cursorY + 6}" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.secondary}">${formatSafeText(chunk, 114)}</text>`,
        );
        cursorY += 17;
      }
      cursorY += 6;
    }
  } else {
    const cardW = RIGHT_X - PAD_X; // 732
    const cardH = 60;
    const cardGap = 9;

    for (let i = 0; i < featured.length; i += 1) {
      const pr = featured[i]!;
      const y = cursorY + i * (cardH + cardGap);
      const langColor = resolveLanguageColor(pr.primaryLanguage, accent);

      // Card container + left language bar
      parts.push(
        `<rect x="${PAD_X}" y="${y}" width="${cardW}" height="${cardH}" rx="8" fill="${p.cardBg}" stroke="${p.cardBorder}" stroke-width="1"/>`,
      );
      parts.push(
        `<rect x="${PAD_X + 1}" y="${y + 8}" width="3.5" height="${cardH - 16}" rx="1.75" fill="${langColor}"/>`,
      );

      // Row 1: repoFullName #prNumber + optional tags
      const truncatedRepo = truncateByDisplayWidth(sanitizeText(pr.repoFullName), 32);
      const repoLabel = escapeXml(truncatedRepo);
      const prNumStr = `#${String(pr.prNumber)}`;
      const repoWidthApprox = measureDisplayWidth(truncatedRepo) * 6.5;
      const prNumX = Math.min(PAD_X + 18 + repoWidthApprox + 8, 390);

      parts.push(
        `<text x="${PAD_X + 18}" y="${y + 23}" font-family="${SYSTEM_SANS}" font-size="12.5" font-weight="600" fill="${p.ink}">${repoLabel}</text>`,
      );
      parts.push(
        `<text x="${prNumX.toFixed(1)}" y="${y + 23}" font-family="${SYSTEM_MONO}" font-size="11.5" font-weight="600" fill="${accent}">${escapeXml(prNumStr)}</text>`,
      );

      let badgeX = prNumX + prNumStr.length * 7.2 + 8;
      if (pr.pinned && badgeX < 470) {
        const pinText = labels.featured.pinnedTag;
        const pinW = Math.max(28, measureDisplayWidth(pinText) * 6.5 + 10);
        parts.push(
          `<rect x="${badgeX.toFixed(1)}" y="${y + 11.5}" width="${pinW.toFixed(1)}" height="15" rx="4" fill="${p.badgeBg}" stroke="${p.cardBorder}" stroke-width="0.75"/>`,
        );
        parts.push(
          `<text x="${(badgeX + pinW / 2).toFixed(1)}" y="${y + 21.8}" text-anchor="middle" font-family="${SYSTEM_MONO}" font-size="8.5" font-weight="700" fill="${accent}">${escapeXml(pinText)}</text>`,
        );
        badgeX += pinW + 6;
      }
      if ((pr.upstreamStatus === 'archived' || pr.upstreamStatus === 'gone') && badgeX < 495) {
        const statusTag = pr.upstreamStatus === 'archived' ? labels.archivedTag : labels.goneTag;
        parts.push(
          `<text x="${badgeX.toFixed(1)}" y="${y + 22.5}" font-family="${SYSTEM_MONO}" font-size="9.5" fill="${p.muted}">[${escapeXml(statusTag)}]</text>`,
        );
      }

      // Row 1 right: star + diff delta + merged month
      const starsStr = formatCompactCount(pr.stars);
      const addStr = `+${formatCompactCount(pr.additions)}`;
      const delStr = `-${formatCompactCount(pr.deletions)}`;
      const monthX = RIGHT_X - 14;
      const diffX = monthX - 66;
      const starsX = diffX - 96;

      parts.push(renderGithubStarIcon(starsX - starsStr.length * 6.8 - 14, y + 13.5, 10.5, p.muted));
      parts.push(
        `<text x="${starsX}" y="${y + 22.5}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="11" fill="${p.secondary}">${escapeXml(starsStr)}</text>`,
      );
      parts.push(
        `<text x="${diffX}" y="${y + 22.5}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="11"><tspan fill="${p.addInk}" font-weight="600">${escapeXml(addStr)}</tspan><tspan fill="${p.muted}"> / </tspan><tspan fill="${p.delInk}">${escapeXml(delStr)}</tspan></text>`,
      );
      parts.push(
        `<text x="${monthX}" y="${y + 22.5}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="10.5" fill="${p.muted}">${escapeXml(pr.mergedMonth)}</text>`,
      );

      // Row 2: readable PR title + optional GPG badge (strictly suppressed in preview mode)
      const showGpg = !ctx.isPreview && pr.hasWebFlowReceipt;
      const safeTitle = formatSafeText(pr.title, showGpg ? 78 : 88);
      parts.push(
        `<text x="${PAD_X + 18}" y="${y + 45}" font-family="${SYSTEM_SANS}" font-size="12" fill="${p.secondary}">${safeTitle}</text>`,
      );
      if (showGpg) {
        parts.push(
          `<text x="${RIGHT_X - 14}" y="${y + 45}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="9.5" font-weight="600" fill="${p.muted}">GPG</text>`,
        );
      }
    }

    cursorY += featured.length * cardH + (featured.length - 1) * cardGap + 14;

    // Compact "Also merged in" lines for additional repositories not already spotlighted
    const featuredRepoSet = new Set(featured.map((f) => f.repoFullName.toLowerCase()));
    const otherRepos = ctx.topRepos.filter((r) => !featuredRepoSet.has(r.repoFullName.toLowerCase()));
    if (otherRepos.length > 0) {
      const prefix = `${labels.featured.alsoContributed}: `;
      const chunkSize = 3;
      for (let offset = 0; offset < otherRepos.length; offset += chunkSize) {
        const chunk = otherRepos
          .slice(offset, offset + chunkSize)
          .map((r) => {
            const tag =
              r.upstreamStatus === 'archived'
                ? ` [${labels.archivedTag}]`
                : r.upstreamStatus === 'gone'
                  ? ` [${labels.goneTag}]`
                  : '';
            return `${r.repoFullName}${tag} (${formatCompactCount(r.stars)})`;
          })
          .join(' · ');
        const lead = offset === 0 ? escapeXml(prefix) : '';
        parts.push(
          `<text x="${PAD_X}" y="${cursorY + 4}" font-family="${SYSTEM_MONO}" font-size="9.5" fill="${p.muted}">${lead}<tspan fill="${p.secondary}">${formatSafeText(chunk, offset === 0 ? 102 : 116)}</tspan></text>`,
        );
        cursorY += 15;
      }
      cursorY += 4;
    }
  }

  // Optional unsigned stats row
  if (ctx.unsignedStats !== null) {
    const statsText = `${labels.unsigned}: ${labels.rate} ${formatMergeRate(ctx.unsignedStats.mergeRate)} · ${labels.median} ${formatDurationHours(ctx.unsignedStats.medianMergeTimeHours, locale)} · ${formatInt(ctx.unsignedStats.openCount)} ${labels.open}`;
    parts.push(
      `<text x="${PAD_X}" y="${cursorY + 6}" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.muted}">${escapeXml(statsText)}</text>`,
    );
    cursorY += 18;
  }

  // Mandatory filter disclosure
  if (ctx.appliedFilters.disclosureText !== null) {
    const filterPrefix = `${labels.filtered} ${formatInt(ctx.appliedFilters.shownCount)}/${formatInt(ctx.appliedFilters.activeTotal)} · `;
    parts.push(
      `<text x="${PAD_X}" y="${cursorY + 6}" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.secondary}">${escapeXml(filterPrefix)}${formatSafeText(ctx.appliedFilters.disclosureText, 80)}</text>`,
    );
    cursorY += 18;
  }

  // Footer band
  const footerY = cursorY + 6;
  const totalHeight = footerY + 34;
  const receiptSegment =
    ctx.originReceiptCount > 0
      ? ctx.originReceiptCount <= ctx.appliedFilters.shownCount
        ? ` · ${formatInt(ctx.originReceiptCount)}/${formatInt(ctx.appliedFilters.shownCount)} GPG`
        : ` · ${formatInt(ctx.originReceiptCount)} GPG`
      : '';
  const footerLeft = ctx.isPreview
    ? `${ctx.syncStatusText} · gitreceipt.org`
    : `${ctx.syncStatusText} · gitreceipt-data${receiptSegment}`;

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
        ? `SIGSTORE · ${zh ? `${labels.head} #${ctx.headSeq}` : `HEAD #${ctx.headSeq}`} · ${ctx.headDigestPrefix}`
        : `SIGSTORE · ${labels.attested.toUpperCase()}`
      : labels.collected.toUpperCase();
  const footerRight = `${footerRightBase}${anchorSegment}`;

  parts.push(
    `<line x1="${PAD_X}" y1="${footerY}" x2="${RIGHT_X}" y2="${footerY}" stroke="${p.divider}" stroke-width="1"/>`,
  );
  parts.push(
    `<text x="${PAD_X}" y="${footerY + 21}" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.muted}">${escapeXml(footerLeft)}</text>`,
  );
  parts.push(
    `<text x="${RIGHT_X}" y="${footerY + 21}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="10" font-weight="600" fill="${ctx.isAttested ? accent : p.muted}">${escapeXml(footerRight)}</text>`,
  );

  const clipId = `gr-clip-portfolio-${ctx.mode}`;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${PORTFOLIO_WIDTH}" height="${totalHeight}" viewBox="0 0 ${PORTFOLIO_WIDTH} ${totalHeight}" role="img"${locale === 'en' ? '' : ` lang="${locale}"`} aria-label="${ctx.titleText}">`,
    `<title>${ctx.titleText}</title>`,
    `<desc>${ctx.descText}</desc>`,
    `<defs><clipPath id="${clipId}"><rect x="0.5" y="0.5" width="${PORTFOLIO_WIDTH - 1}" height="${totalHeight - 1}" rx="10"/></clipPath></defs>`,
    `<g clip-path="url(#${clipId})">`,
    `<rect x="0" y="0" width="${PORTFOLIO_WIDTH}" height="${totalHeight}" fill="${p.bg}"/>`,
    ...parts,
    `</g>`,
    `<rect x="0.5" y="0.5" width="${PORTFOLIO_WIDTH - 1}" height="${totalHeight - 1}" rx="10" fill="none" stroke="${p.border}" stroke-width="1"/>`,
    `</svg>`,
  ].join('');
}

export const PORTFOLIO_THEME: ThemeDefinition = {
  name: 'portfolio',
  width: PORTFOLIO_WIDTH,
  layout: 'wide',
  author: 'gitreceipt',
  description: {
    en: '30-second open-source PR dossier spotlighting real PR titles, diff sizes, and repositories',
    'zh-CN': '30 秒看懂的开源代表作履历卡：直出精选 PR 标题、代码改动量与仓库星标',
  },
  supportsAccent: true,
  supportsFeatured: true,
  render: renderPortfolio,
};
