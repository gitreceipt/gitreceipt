import {
  DEFAULT_THEME,
  PROTOCOL_VERSION,
  SUPPORTED_THEMES,
  type ThemeName,
} from '@gitreceipt/protocol';

export { DEFAULT_THEME, SUPPORTED_THEMES, type ThemeName };

export const RENDERER_PROTOCOL_VERSION = PROTOCOL_VERSION;

export type { CardLocale } from '@gitreceipt/protocol';

export type {
  AnchorMeta,
  AppliedFilterResult,
  CardAnchorStatus,
  ColorMode,
  FeaturedPrItem,
  FilterCriteria,
  HeadMeta,
  RenderCardInput,
  RenderCardOutput,
  RepoAggregate,
  RepoHealthSummary,
  SvgSafetyResult,
  UnsignedStatsMetrics,
} from './types.js';

export {
  escapeXml,
  formatSafeText,
  measureDisplayWidth,
  sanitizeText,
  truncateByDisplayWidth,
} from './escape.js';

export {
  aggregateTopRepos,
  applyDisplayFilters,
  computeRepoHealthSummary,
  computeUnsignedStats,
  extractSyncDate,
  formatCompactCount,
  formatDurationHours,
  formatFeaturedPrsCollapsibleBlock,
  formatFeaturedPrsMarkdown,
  formatInt,
  formatMergeRate,
  selectFeaturedPrs,
} from './metrics.js';

export { renderCards } from './render.js';
export { validateSvgSafety } from './safety.js';

export {
  ACCENT_SWATCHES,
  EMISSION_PALETTES,
  EMISSION_THEME,
  GITHUB_PALETTES,
  GITHUB_THEME,
  PORTFOLIO_PALETTES,
  PORTFOLIO_THEME,
  RAIL_PALETTES,
  RAIL_THEME,
  RECEIPT_PALETTES,
  RECEIPT_THEME,
  STAMP_PALETTES,
  STAMP_THEME,
  THEMES,
  getTheme,
  resolveAccentColor,
  resolveLanguageColor,
  resolveSpectralEmission,
  type EmissionPalette,
  type GithubPalette,
  type PortfolioPalette,
  type PreparedRenderContext,
  type RailPalette,
  type ReceiptPalette,
  type ResolvedAccent,
  type SpectralEmissionStyle,
  type StampPalette,
  type ThemeDefinition,
  type ThemeRenderer,
} from './themes/index.js';
