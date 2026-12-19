import { computeHeadBundleDigest, SUPPORTED_THEMES, type ThemeName } from '@gitreceipt/protocol';
import { renderCards, validateSvgSafety, type RenderCardOutput } from '@gitreceipt/renderer';

import { buildSampleSnapshotArtifact } from './sample-snapshot.js';

export interface ThemeSpecimenMeta {
  readonly theme: ThemeName;
  readonly label: string;
  readonly widthHint: 'narrow' | 'wide';
  readonly caption: string;
}

export const THEME_SPECIMENS: readonly ThemeSpecimenMeta[] = [
  {
    theme: 'receipt',
    label: 'receipt',
    widthHint: 'narrow',
    caption: '348px archival thermal slip · sawtooth contour · deterministic Code-128 barcode',
  },
  {
    theme: 'github',
    label: 'github',
    widthHint: 'wide',
    caption: '780px native GitHub Primer Box · counter capsule · Linguist language dots',
  },
  {
    theme: 'emission',
    label: 'emission',
    widthHint: 'wide',
    caption: '780px laboratory spectrogram · 12px-grid-snapped PR-weighted spectral lines',
  },
  {
    theme: 'rail',
    label: 'rail',
    widthHint: 'wide',
    caption: '780px borderless Swiss-grid split ledger · matched 1.5px architectural rules',
  },
];

const specimenCache = new Map<ThemeName, RenderCardOutput>();

function getSampleRenderContext(): {
  readonly manifest: import('@gitreceipt/protocol').Manifest;
  readonly index: import('@gitreceipt/protocol').ProofIndex;
  readonly headSeq: number;
  readonly headDigestPrefix: string;
  readonly bitcoinBlockHeight: number;
  readonly originReceiptCount: number;
} {
  const sample = buildSampleSnapshotArtifact();
  if (sample.kind !== 'snapshot') {
    throw new Error('Expected sample snapshot artifact');
  }
  const headDigest = computeHeadBundleDigest(sample.raw.head);
  return {
    manifest: sample.raw.manifest,
    index: sample.raw.index,
    headSeq: 4,
    headDigestPrefix: headDigest.slice(0, 8),
    bitcoinBlockHeight: sample.raw.manifest.stats.latestConfirmedBitcoinBlock ?? 928412,
    originReceiptCount: sample.raw.receipts?.length ?? 3,
  };
}

/**
 * Renders live static SVG cards using the real `@gitreceipt/renderer` package
 * (100% browser-safe, zero Node built-ins) and verifies SVG safety before caching.
 */
export function renderLiveThemeSpecimen(theme: ThemeName): RenderCardOutput {
  const cached = specimenCache.get(theme);
  if (cached) return cached;

  const ctx = getSampleRenderContext();
  const rendered = renderCards({
    manifest: ctx.manifest,
    index: ctx.index,
    theme,
    headMeta: {
      headSeq: ctx.headSeq,
      headDigestPrefix: ctx.headDigestPrefix,
    },
    anchorMeta: {
      status: 'confirmed',
      bitcoinBlockHeight: ctx.bitcoinBlockHeight,
    },
    originReceiptCount: ctx.originReceiptCount,
  });

  const lightCheck = validateSvgSafety(rendered.lightSvg);
  const darkCheck = validateSvgSafety(rendered.darkSvg);
  if (!lightCheck.ok || !darkCheck.ok) {
    throw new Error(`Unsafe SVG generated for specimen theme "${theme}"`);
  }

  specimenCache.set(theme, rendered);
  return rendered;
}

export function getAllSpecimenThemes(): readonly ThemeName[] {
  return SUPPORTED_THEMES;
}
