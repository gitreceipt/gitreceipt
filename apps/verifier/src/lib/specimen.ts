import {
  computeHeadBundleDigest,
  SUPPORTED_THEMES,
  type ProofIndexEntry,
  type ThemeName,
} from '@gitreceipt/protocol';
import {
  getTheme,
  renderCards,
  validateSvgSafety,
  type CardLocale,
  type RenderCardOutput,
} from '@gitreceipt/renderer';

import { buildSampleSnapshotArtifact } from './sample-snapshot.js';

export interface ThemeSpecimenMeta {
  readonly theme: ThemeName;
  readonly widthHint: 'narrow' | 'wide';
}

export interface CardCustomOptions {
  readonly accent?: string | null | undefined;
  readonly featuredPrs?: number | undefined;
  readonly pinnedPrs?: readonly string[] | undefined;
  readonly year?: number | null | undefined;
  readonly orgs?: readonly string[] | undefined;
  readonly languages?: readonly string[] | undefined;
  readonly customTitle?: string | null | undefined;
  readonly withFeaturedLinks?: boolean | undefined;
}

export const THEME_SPECIMENS: readonly ThemeSpecimenMeta[] = SUPPORTED_THEMES.map((theme) => ({
  theme,
  widthHint: getTheme(theme).layout,
}));

const specimenCache = new Map<string, RenderCardOutput>();

function customCacheKey(custom?: CardCustomOptions): string {
  if (!custom) return '';
  const parts = [
    custom.accent ?? '',
    custom.featuredPrs !== undefined ? String(custom.featuredPrs) : '',
    custom.pinnedPrs?.join(',') ?? '',
    custom.year !== null && custom.year !== undefined ? String(custom.year) : '',
    custom.orgs?.join(',') ?? '',
    custom.languages?.join(',') ?? '',
    custom.customTitle ?? '',
  ];
  return parts.join('|');
}

function getSampleRenderContext(): {
  readonly manifest: import('@gitreceipt/protocol').Manifest;
  readonly index: import('@gitreceipt/protocol').ProofIndex;
  readonly headSeq: number;
  readonly headDigestPrefix: string;
  readonly bitcoinBlockHeight: number;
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
  };
}

export function getSampleIndexEntries(): readonly ProofIndexEntry[] {
  return getSampleRenderContext().index;
}

/**
 * Renders live static SVG cards using the real `@gitreceipt/renderer` package
 * (100% browser-safe, zero Node built-ins) and verifies SVG safety before caching.
 */
export function renderLiveThemeSpecimen(
  theme: ThemeName,
  locale: CardLocale = 'en',
  custom?: CardCustomOptions,
): RenderCardOutput {
  const key = `${theme}:${locale}:${customCacheKey(custom)}`;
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
    ...(custom?.accent !== undefined ? { accent: custom.accent } : {}),
    ...(custom?.featuredPrs !== undefined ? { featuredPrs: custom.featuredPrs } : {}),
    ...(custom?.pinnedPrs !== undefined ? { pinnedPrs: custom.pinnedPrs } : {}),
    ...(custom?.year !== undefined ? { year: custom.year } : {}),
    ...(custom?.orgs !== undefined ? { orgs: custom.orgs } : {}),
    ...(custom?.languages !== undefined ? { languages: custom.languages } : {}),
    ...(custom?.customTitle !== undefined ? { customTitle: custom.customTitle } : {}),
  });

  const lightCheck = validateSvgSafety(rendered.lightSvg);
  const darkCheck = validateSvgSafety(rendered.darkSvg);
  if (!lightCheck.ok || !darkCheck.ok) {
    throw new Error(`Unsafe SVG generated for specimen theme "${theme}"`);
  }

  if (specimenCache.size > 64) {
    specimenCache.clear();
  }
  specimenCache.set(key, rendered);
  return rendered;
}

export function getAllSpecimenThemes(): readonly ThemeName[] {
  return SUPPORTED_THEMES;
}
