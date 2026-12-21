import { escapeXml, formatSafeText, measureDisplayWidth } from '../escape.js';
import {
  formatCompactCount,
  formatDurationHours,
  formatInt,
  formatMergeRate,
} from '../metrics.js';
import type { ColorMode } from '../types.js';
import { SYSTEM_MONO, type PreparedRenderContext, type ThemeDefinition } from './types.js';

const RECEIPT_WIDTH = 348;
const TOOTH_COUNT = 29;
const CONTOUR_INSET = 0.75;
const TOOTH_DEPTH = 6;
const PAD_X = 22;
const RIGHT_X = RECEIPT_WIDTH - PAD_X; // 326
const CENTER_X = RECEIPT_WIDTH / 2; // 174
const PRS_RIGHT_X = 282;

export interface ReceiptPalette {
  readonly paper: string;
  readonly rule: string;
  readonly ink: string;
  readonly secondary: string;
  readonly muted: string;
  readonly stamp: string;
}

export const RECEIPT_PALETTES: Readonly<Record<ColorMode, ReceiptPalette>> = {
  light: {
    paper: '#faf7f0',
    rule: '#ddd6c7',
    ink: '#1b1917',
    secondary: '#544f47',
    muted: '#686258',
    stamp: '#b42318',
  },
  dark: {
    paper: '#151619',
    rule: '#2a2d34',
    ink: '#eae6dd',
    secondary: '#a5a9b4',
    muted: '#8b8f9a',
    stamp: '#f07167',
  },
};

/**
 * ISO/IEC 15417 Code-128 style 11-module bar/space run encodings (3 bars + 3 spaces,
 * widths 1..3 modules) for hex nibbles 0..f.
 */
const NIBBLE_BARS: readonly (readonly [number, number, number, number, number, number])[] = [
  [2, 1, 2, 2, 2, 2], // 0
  [2, 2, 2, 1, 2, 2], // 1
  [2, 2, 2, 2, 2, 1], // 2
  [1, 2, 1, 2, 2, 3], // 3
  [1, 2, 1, 3, 2, 2], // 4
  [1, 3, 1, 2, 2, 2], // 5
  [1, 2, 2, 2, 1, 3], // 6
  [1, 2, 2, 3, 1, 2], // 7
  [1, 3, 2, 2, 1, 2], // 8
  [2, 2, 1, 2, 1, 3], // 9
  [2, 2, 1, 3, 1, 2], // a
  [2, 3, 1, 2, 1, 2], // b
  [1, 1, 2, 2, 3, 2], // c
  [1, 2, 2, 1, 3, 2], // d
  [1, 2, 2, 2, 3, 1], // e
  [1, 1, 3, 2, 2, 2], // f
];

const START_GUARD: readonly number[] = [2, 1, 1, 2, 1, 1];
const STOP_GUARD: readonly number[] = [2, 1, 1, 1, 2];

/**
 * Pure-TS deterministic 32-bit FNV-1a + avalanche hash formatted as 8 lowercase hex chars.
 * Used when `headMeta` is absent so the receipt barcode remains deterministic and self-contained.
 */
function deterministicFallbackHex8(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0).toString(16).padStart(8, '0');
}

function charToNibble(ch: string): number {
  const cp = ch.codePointAt(0) ?? 0;
  if (cp >= 0x30 && cp <= 0x39) {
    return cp - 0x30;
  }
  if (cp >= 0x61 && cp <= 0x66) {
    return cp - 0x61 + 10;
  }
  if (cp >= 0x41 && cp <= 0x46) {
    return cp - 0x41 + 10;
  }
  return cp & 0x0f;
}

function formatCodeDisplay(code: string): string {
  const chars = Array.from(code).slice(0, 8);
  const upperAscii = chars
    .map((ch) => (ch >= 'a' && ch <= 'z' ? ch.toUpperCase() : ch))
    .join('');
  const upperChars = Array.from(upperAscii);
  if (upperChars.length >= 5) {
    return `${upperChars.slice(0, 4).join('')}-${upperChars.slice(4).join('')}`;
  }
  return upperAscii;
}

function fmtCoord(value: number): string {
  return value.toFixed(2).replace(/\.?0+$/, '');
}

/**
 * Sawtooth contour inset by 0.75px on all 4 sides inside `viewBox="0 0 348 H"`
 * so 1px strokes and top/bottom sawtooth tips never suffer half-pixel viewport clipping.
 */
function buildSawtoothPath(height: number): string {
  const left = CONTOUR_INSET;
  const right = RECEIPT_WIDTH - CONTOUR_INSET;
  const topPeak = CONTOUR_INSET;
  const topValley = CONTOUR_INSET + TOOTH_DEPTH;
  const bottomPeak = height - CONTOUR_INSET;
  const bottomValley = bottomPeak - TOOTH_DEPTH;
  const step = (right - left) / TOOTH_COUNT;

  const segs: string[] = [`M ${fmtCoord(left)} ${fmtCoord(topValley)}`];
  for (let i = 0; i < TOOTH_COUNT; i += 1) {
    const peakX = left + (i + 0.5) * step;
    const valleyX = i === TOOTH_COUNT - 1 ? right : left + (i + 1) * step;
    segs.push(`L ${fmtCoord(peakX)} ${fmtCoord(topPeak)} L ${fmtCoord(valleyX)} ${fmtCoord(topValley)}`);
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

function renderBarcode(code: string, y: number, fill: string): string {
  const chars = Array.from(code).slice(0, 8);
  const runs: number[] = [...START_GUARD];

  for (let i = 0; i < 8; i += 1) {
    const ch = chars[i] ?? '0';
    const nibble = charToNibble(ch);
    const pattern = NIBBLE_BARS[nibble] ?? NIBBLE_BARS[0];
    if (pattern !== undefined) {
      runs.push(...pattern);
    }
  }
  runs.push(...STOP_GUARD);

  let totalUnits = 0;
  for (const r of runs) {
    totalUnits += r;
  }

  const startX = 44;
  const totalWidth = 260;
  const unit = totalWidth / totalUnits;
  const barHeight = 30;

  const rects: string[] = [];
  let cursorUnits = 0;
  for (let i = 0; i < runs.length; i += 1) {
    const run = runs[i] ?? 1;
    const isBar = i % 2 === 0;
    if (isBar) {
      const x = startX + cursorUnits * unit;
      const w = Math.max(1, run * unit - 0.1);
      rects.push(
        `<rect x="${x.toFixed(2)}" y="${y}" width="${w.toFixed(2)}" height="${barHeight}" fill="${fill}"/>`,
      );
    }
    cursorUnits += run;
  }

  return rects.join('');
}

function formatPaddedCount(count: number): string {
  if (count >= 0 && count < 10) {
    return String(count).padStart(2, '0');
  }
  return formatInt(count);
}

function formatAliveLine(ctx: PreparedRenderContext): string {
  const { uniqueRepos, aliveRepos, archivedRepos, goneRepos } = ctx.health;
  if (ctx.locale === 'zh-CN') {
    const counts = [`正常 ${formatInt(aliveRepos)}/${formatInt(uniqueRepos)}`];
    if (archivedRepos > 0) counts.push(`已归档 ${formatInt(archivedRepos)}`);
    if (goneRepos > 0) counts.push(`不可访问 ${formatInt(goneRepos)}`);
    const summary = counts.join(' · ');
    return measureDisplayWidth(summary) <= 38 ? summary : counts[0]!;
  }
  if (uniqueRepos === 0) {
    return '0/0';
  }
  const flags: string[] = [];
  if (archivedRepos > 0) {
    flags.push(`${formatInt(archivedRepos)} ARC`);
  }
  if (goneRepos > 0) {
    flags.push(`${formatInt(goneRepos)} 404`);
  }
  const base = `${formatInt(aliveRepos)}/${formatInt(uniqueRepos)}`;
  return flags.length > 0 ? `${base} (${flags.join(' · ')})` : base;
}

function renderReceipt(ctx: PreparedRenderContext): string {
  const p = RECEIPT_PALETTES[ctx.mode];
  const stampColor = ctx.accent?.ink ?? p.stamp;
  const { labels, locale } = ctx;
  const parts: string[] = [];

  // Masthead
  const subtitleText = ctx.customTitle
    ? formatSafeText(ctx.customTitle, 32)
    : labels.receipt.subtitle;
  parts.push(
    `<text x="${CENTER_X}" y="38" text-anchor="middle" font-family="${SYSTEM_MONO}" font-size="15" font-weight="700" letter-spacing="4" fill="${p.ink}">GITRECEIPT</text>`,
  );
  parts.push(
    `<text x="${CENTER_X}" y="53" text-anchor="middle" font-family="${SYSTEM_MONO}" font-size="9" letter-spacing="1.2" fill="${p.secondary}">${subtitleText}</text>`,
  );
  parts.push(
    `<line x1="${PAD_X}" y1="66" x2="${RIGHT_X}" y2="66" stroke="${p.rule}" stroke-width="1" stroke-dasharray="3 3"/>`,
  );

  // Metadata rows
  const safeLogin = formatSafeText(ctx.loginRaw, 22);
  const syncLabel = ctx.isBackfilling ? labels.receipt.status : labels.synced.toUpperCase();
  const syncValue = ctx.isBackfilling
    ? ctx.syncStatusText
    : ctx.syncDate;

  const attestationLabel = ctx.isPreview
    ? labels.preview.toUpperCase()
    : ctx.isAttested
      ? ctx.headSeq !== null
        ? `SIGSTORE · ${labels.head.toUpperCase()} #${ctx.headSeq}`
        : `SIGSTORE ${labels.attested.toUpperCase()}`
      : labels.collected.toUpperCase();
  const attestationColor = ctx.isAttested ? stampColor : p.secondary;

  parts.push(
    `<text x="${PAD_X}" y="84" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.secondary}">${labels.receipt.contributor}</text>`,
  );
  parts.push(
    `<text x="${RIGHT_X}" y="84" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="10.5" font-weight="600" fill="${p.ink}">@${safeLogin}</text>`,
  );
  parts.push(
    `<text x="${PAD_X}" y="105" font-family="${SYSTEM_MONO}" font-size="11.5" font-weight="700" fill="${p.ink}">${labels.merged.toUpperCase()}</text>`,
  );
  parts.push(
    `<text x="${RIGHT_X}" y="105" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="15" font-weight="700" fill="${p.ink}">${escapeXml(formatPaddedCount(ctx.appliedFilters.shownCount))}</text>`,
  );

  parts.push(
    `<text x="${PAD_X}" y="123" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.secondary}">${labels.receipt.externalRepos}</text>`,
  );
  parts.push(
    `<text x="${RIGHT_X}" y="123" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="10.5" fill="${p.ink}">${escapeXml(formatPaddedCount(ctx.health.uniqueRepos))}</text>`,
  );

  parts.push(
    `<text x="${PAD_X}" y="139" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.secondary}">${labels.receipt.upstream}</text>`,
  );
  parts.push(
    `<text x="${RIGHT_X}" y="139" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="10.5" fill="${p.ink}">${escapeXml(formatAliveLine(ctx))}</text>`,
  );

  const metaPerfY = 152;
  parts.push(
    `<line x1="${PAD_X}" y1="${metaPerfY}" x2="${RIGHT_X}" y2="${metaPerfY}" stroke="${p.rule}" stroke-width="1" stroke-dasharray="3 3"/>`,
  );

  // Itemized table header
  const tableHeaderY = metaPerfY + 15;
  const tableRuleY = metaPerfY + 22;
  parts.push(
    `<text x="${PAD_X}" y="${tableHeaderY}" font-family="${SYSTEM_MONO}" font-size="9" letter-spacing="0.8" fill="${p.muted}">${labels.receipt.repository}</text>`,
  );
  parts.push(
    `<text x="${PRS_RIGHT_X}" y="${tableHeaderY}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="9" letter-spacing="0.8" fill="${p.muted}">${labels.receipt.prs}</text>`,
  );
  parts.push(
    `<text x="${RIGHT_X}" y="${tableHeaderY}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="9" letter-spacing="0.8" fill="${p.muted}">${labels.receipt.stars}</text>`,
  );
  parts.push(
    `<line x1="${PAD_X}" y1="${tableRuleY}" x2="${RIGHT_X}" y2="${tableRuleY}" stroke="${p.rule}" stroke-width="0.75"/>`,
  );

  let doubleRuleY: number;

  if (ctx.topRepos.length === 0) {
    const emptyMsg =
      ctx.appliedFilters.activeTotal > 0
        ? labels.receipt.filteredEmpty
        : labels.empty;
    parts.push(
      `<text x="${CENTER_X}" y="${tableRuleY + 26}" text-anchor="middle" font-family="${SYSTEM_MONO}" font-size="9.5" fill="${p.secondary}">${escapeXml(emptyMsg)}</text>`,
    );
    doubleRuleY = tableRuleY + 48;
  } else {
    const rowStartY = tableRuleY + 16;
    const rowStep = 24;
    for (let i = 0; i < ctx.topRepos.length; i += 1) {
      const repo = ctx.topRepos[i];
      if (repo === undefined) {
        continue;
      }
      const rowY = rowStartY + i * rowStep;
      const marker =
        repo.upstreamStatus === 'archived'
          ? ` [${labels.archivedTag}]`
          : repo.upstreamStatus === 'gone'
            ? ` [${labels.goneTag}]`
            : '';
      const prStr =
        repo.prCount >= 1000
          ? formatCompactCount(repo.prCount)
          : formatPaddedCount(repo.prCount);
      const widePrAdjustment = prStr.length >= 4 ? 2 : 0;
      const markerCols = locale === 'zh-CN' ? measureDisplayWidth(marker) : 6;
      const maxCols = 34 - (marker ? markerCols : 0) - widePrAdjustment;
      const safeRepo = formatSafeText(repo.repoFullName, maxCols);
      const markerTspan =
        marker.length > 0 ? `<tspan fill="${p.muted}" font-size="9.5">${marker}</tspan>` : '';
      const starStr = formatCompactCount(repo.stars);

      parts.push(
        `<text x="${PAD_X}" y="${rowY}" font-family="${SYSTEM_MONO}" font-size="10.5" fill="${p.ink}">${safeRepo}${markerTspan}</text>`,
      );
      parts.push(
        `<text x="${PRS_RIGHT_X}" y="${rowY}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="10.5" font-weight="600" fill="${p.ink}">${escapeXml(prStr)}</text>`,
      );
      parts.push(
        `<text x="${RIGHT_X}" y="${rowY}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.secondary}">${escapeXml(starStr)}</text>`,
      );
    }
    doubleRuleY = rowStartY + ctx.topRepos.length * rowStep;
  }

  // Optional Featured PRs spotlight (renders only when featuredPrs > 0)
  if (ctx.featuredPrs.length > 0) {
    parts.push(
      `<line x1="${PAD_X}" y1="${doubleRuleY}" x2="${RIGHT_X}" y2="${doubleRuleY}" stroke="${p.rule}" stroke-width="1" stroke-dasharray="3 3"/>`,
    );
    let featY = doubleRuleY + 15;
    parts.push(
      `<text x="${PAD_X}" y="${featY}" font-family="${SYSTEM_MONO}" font-size="8.5" font-weight="700" letter-spacing="0.9" fill="${stampColor}">${escapeXml(labels.featured.heading)}</text>`,
    );
    featY += 15;
    for (const pr of ctx.featuredPrs) {
      const refLine = `${formatSafeText(pr.repoFullName, 24)} #${String(pr.prNumber)}`;
      const deltaLine = `+${formatCompactCount(pr.additions)}/-${formatCompactCount(pr.deletions)}`;
      parts.push(
        `<text x="${PAD_X}" y="${featY}" font-family="${SYSTEM_MONO}" font-size="9.5" font-weight="600" fill="${p.ink}">${refLine}</text>`,
      );
      parts.push(
        `<text x="${RIGHT_X}" y="${featY}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="9" fill="${p.muted}">${escapeXml(deltaLine)}</text>`,
      );
      parts.push(
        `<text x="${PAD_X}" y="${featY + 13}" font-family="${SYSTEM_MONO}" font-size="9" fill="${p.secondary}">${formatSafeText(pr.title, 40)}</text>`,
      );
      featY += 29;
    }
    doubleRuleY = featY + 2;
  }

  // Double-rule totals section
  parts.push(
    `<line x1="${PAD_X}" y1="${doubleRuleY}" x2="${RIGHT_X}" y2="${doubleRuleY}" stroke="${p.ink}" stroke-width="0.75" opacity="0.35"/>`,
  );
  parts.push(
    `<line x1="${PAD_X}" y1="${doubleRuleY + 3}" x2="${RIGHT_X}" y2="${doubleRuleY + 3}" stroke="${p.ink}" stroke-width="0.75" opacity="0.35"/>`,
  );

  const syncY = doubleRuleY + 22;
  const attestationY = syncY + 16;
  parts.push(
    `<text x="${PAD_X}" y="${syncY}" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.secondary}">${syncLabel}</text>`,
  );
  parts.push(
    `<text x="${RIGHT_X}" y="${syncY}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.ink}">${escapeXml(syncValue)}</text>`,
  );
  parts.push(
    `<text x="${PAD_X}" y="${attestationY}" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.secondary}">${labels.receipt.attestation}</text>`,
  );
  parts.push(
    `<text x="${RIGHT_X}" y="${attestationY}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="10" font-weight="600" fill="${attestationColor}">${escapeXml(attestationLabel)}</text>`,
  );

  let cursorY = attestationY;
  if (ctx.anchorStatus === 'confirmed' && ctx.bitcoinBlockHeight !== null) {
    parts.push(
      `<text x="${PAD_X}" y="${cursorY + 16}" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.secondary}">${labels.receipt.btc}</text>`,
    );
    parts.push(
      `<text x="${RIGHT_X}" y="${cursorY + 16}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="10" font-weight="600" fill="${stampColor}">${escapeXml(`OTS #${ctx.bitcoinBlockHeight}`)}</text>`,
    );
    cursorY += 16;
  } else if (ctx.anchorStatus === 'pending') {
    parts.push(
      `<text x="${PAD_X}" y="${cursorY + 16}" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.secondary}">${labels.receipt.btc}</text>`,
    );
    parts.push(
      `<text x="${RIGHT_X}" y="${cursorY + 16}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.muted}">${labels.anchoring}</text>`,
    );
    cursorY += 16;
  }

  if (ctx.originReceiptCount > 0) {
    const receiptsY = cursorY + 16;
    const receiptRatio =
      ctx.originReceiptCount <= ctx.appliedFilters.shownCount
        ? `${formatInt(ctx.originReceiptCount)}/${formatInt(ctx.appliedFilters.shownCount)} GPG`
        : `${formatInt(ctx.originReceiptCount)} GPG`;
    parts.push(
      `<text x="${PAD_X}" y="${receiptsY}" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.secondary}">${labels.receipt.origin}</text>`,
    );
    parts.push(
      `<text x="${RIGHT_X}" y="${receiptsY}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="10.5" fill="${p.ink}">${escapeXml(receiptRatio)}</text>`,
    );
    cursorY = receiptsY;
  }

  // Optional clean monospace unsigned stats section
  if (ctx.unsignedStats !== null) {
    const statsRuleY = cursorY + 14;
    parts.push(
      `<line x1="${PAD_X}" y1="${statsRuleY}" x2="${RIGHT_X}" y2="${statsRuleY}" stroke="${p.rule}" stroke-width="0.75" stroke-dasharray="3 3"/>`,
    );
    parts.push(
      `<text x="${PAD_X}" y="${statsRuleY + 15}" font-family="${SYSTEM_MONO}" font-size="8.5" letter-spacing="0.8" fill="${p.muted}">${labels.unsigned.toUpperCase()}</text>`,
    );
    parts.push(
      `<text x="${RIGHT_X}" y="${statsRuleY + 15}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="8" letter-spacing="0.6" fill="${p.muted}">${labels.receipt.notAttested}</text>`,
    );
    parts.push(
      `<text x="${PAD_X}" y="${statsRuleY + 31}" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.secondary}">${labels.rate.toUpperCase()}</text>`,
    );
    parts.push(
      `<text x="${RIGHT_X}" y="${statsRuleY + 31}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.ink}">${escapeXml(formatMergeRate(ctx.unsignedStats.mergeRate))}</text>`,
    );
    parts.push(
      `<text x="${PAD_X}" y="${statsRuleY + 46}" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.secondary}">${labels.receipt.medianOpen}</text>`,
    );
    parts.push(
      `<text x="${RIGHT_X}" y="${statsRuleY + 46}" text-anchor="end" font-family="${SYSTEM_MONO}" font-size="10" fill="${p.ink}">${escapeXml(`${formatDurationHours(ctx.unsignedStats.medianMergeTimeHours, locale)} · ${formatInt(ctx.unsignedStats.openCount)} ${labels.open.toUpperCase()}`)}</text>`,
    );
    cursorY = statsRuleY + 48;
  }

  // Mandatory filter disclosure when shownCount < activeTotal
  if (ctx.appliedFilters.disclosureText !== null) {
    const filterY = cursorY + 16;
    const filterHeader = `${labels.filtered.toUpperCase()} ${formatInt(ctx.appliedFilters.shownCount)}/${formatInt(ctx.appliedFilters.activeTotal)}`;
    parts.push(
      `<text x="${PAD_X}" y="${filterY}" font-family="${SYSTEM_MONO}" font-size="8.5" letter-spacing="0.6" fill="${p.muted}">${escapeXml(filterHeader)}</text>`,
    );
    parts.push(
      `<text x="${PAD_X}" y="${filterY + 13}" font-family="${SYSTEM_MONO}" font-size="8.5" fill="${p.secondary}">${formatSafeText(ctx.appliedFilters.disclosureText, 56)}</text>`,
    );
    cursorY = filterY + 16;
  }

  // Perforation + deterministic vector barcode + snapshot code
  const perfY = cursorY + 18;
  const fallbackDigest = deterministicFallbackHex8(
    `${ctx.loginRaw}\0${ctx.generatedAt}\0${ctx.appliedFilters.shownCount}`,
  );
  const effectiveCode =
    ctx.headDigestPrefix !== null && ctx.headDigestPrefix.length > 0
      ? ctx.headDigestPrefix
      : fallbackDigest;
  const formattedCode = formatCodeDisplay(effectiveCode);
  const snapshotSuffix = ctx.isPreview
    ? labels.previewCode
    : ctx.headSeq !== null
      ? `HEAD-${String(ctx.headSeq).padStart(3, '0')}`
      : ctx.isAttested
        ? labels.attested.toUpperCase()
        : locale === 'zh-CN' ? '普通快照' : 'SNAPSHOT';
  const barcodeCaption = `${formattedCode} · ${snapshotSuffix}`;
  const snapshotHeading = ctx.isPreview ? labels.receipt.previewSnapshot : labels.receipt.snapshot;

  parts.push(
    `<line x1="${PAD_X}" y1="${perfY}" x2="${RIGHT_X}" y2="${perfY}" stroke="${p.rule}" stroke-width="1" stroke-dasharray="3 3"/>`,
  );
  parts.push(
    `<text x="${CENTER_X}" y="${perfY + 14}" text-anchor="middle" font-family="${SYSTEM_MONO}" font-size="8.5" letter-spacing="1" fill="${p.muted}">${snapshotHeading}</text>`,
  );
  parts.push(renderBarcode(effectiveCode, perfY + 24, p.ink));
  parts.push(
    `<text x="${CENTER_X}" y="${perfY + 70}" text-anchor="middle" font-family="${SYSTEM_MONO}" font-size="9.5" letter-spacing="2" fill="${p.secondary}">${escapeXml(barcodeCaption)}</text>`,
  );

  const totalHeight = perfY + 92;
  const sawtoothPath = buildSawtoothPath(totalHeight);

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${RECEIPT_WIDTH}" height="${totalHeight}" viewBox="0 0 ${RECEIPT_WIDTH} ${totalHeight}" role="img"${ctx.locale === 'zh-CN' ? ' lang="zh-CN"' : ''} aria-label="${ctx.titleText}">`,
    `<title>${ctx.titleText}</title>`,
    `<desc>${ctx.descText}</desc>`,
    `<path d="${sawtoothPath}" fill="${p.paper}" stroke="${p.rule}" stroke-width="1"/>`,
    ...parts,
    `</svg>`,
  ].join('');
}

export const RECEIPT_THEME: ThemeDefinition = {
  name: 'receipt',
  width: RECEIPT_WIDTH,
  layout: 'narrow',
  author: 'gitreceipt',
  description: {
    en: 'Thermal paper receipt with sawtooth edges, archival ink stamp, and deterministic barcode',
    'zh-CN': '经典热敏小票风：锯齿纸边、档案印章与确定性条形码',
  },
  supportsAccent: true,
  supportsFeatured: true,
  render: renderReceipt,
};
