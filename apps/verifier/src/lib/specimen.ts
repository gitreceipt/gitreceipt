import { computeHeadBundleDigest, SUPPORTED_THEMES, type ThemeName } from '@gitreceipt/protocol';
import { renderCards, validateSvgSafety, type CardLocale, type RenderCardOutput } from '@gitreceipt/renderer';

import { buildSampleSnapshotArtifact } from './sample-snapshot.js';

export interface ThemeSpecimenMeta {
  readonly theme: ThemeName;
  readonly widthHint: 'narrow' | 'wide';
}

export const THEME_SPECIMENS: readonly ThemeSpecimenMeta[] = SUPPORTED_THEMES.map(theme => ({
  theme,
  widthHint: theme === 'receipt' ? 'narrow' : 'wide',
}));

const specimenCache = new Map<string, RenderCardOutput>();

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
export function renderLiveThemeSpecimen(theme: ThemeName, locale: CardLocale = 'en'): RenderCardOutput {
  const key = `${theme}:${locale}`;
  const cached = specimenCache.get(key);
  if (cached) return cached;

  const ctx = getSampleRenderContext();
  const rendered = renderCards({
    manifest: ctx.manifest,
    index: ctx.index,
    theme,
    locale,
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

  specimenCache.set(key, rendered);
  return rendered;
}

export function getAllSpecimenThemes(): readonly ThemeName[] {
  return SUPPORTED_THEMES;
}
