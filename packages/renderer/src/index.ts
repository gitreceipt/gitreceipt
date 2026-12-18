import { PROTOCOL_VERSION, SUPPORTED_THEMES, type ThemeName } from '@gitreceipt/protocol';

export { SUPPORTED_THEMES, type ThemeName };

export const RENDERER_PROTOCOL_VERSION = PROTOCOL_VERSION;

export type {
  AppliedFilterResult,
  ColorMode,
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
  formatInt,
  formatMergeRate,
} from './metrics.js';

export { renderCards } from './render.js';
export { validateSvgSafety } from './safety.js';

export {
  GITHUB_THEME,
  SWISS_THEME,
  TERMINAL_THEME,
  THEMES,
  getTheme,
  resolveLanguageColor,
  type ThemeDefinition,
  type ThemePalette,
} from './themes/index.js';
