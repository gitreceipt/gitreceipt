import type { ThemeName } from '@gitreceipt/protocol';

import { ACCENT_SWATCHES, resolveAccentColor, type ResolvedAccent } from './accents.js';
import { EMISSION_PALETTES, EMISSION_THEME, type EmissionPalette } from './emission.js';
import { GITHUB_PALETTES, GITHUB_THEME, type GithubPalette } from './github.js';
import { PORTFOLIO_PALETTES, PORTFOLIO_THEME, type PortfolioPalette } from './portfolio.js';
import { RAIL_PALETTES, RAIL_THEME, type RailPalette } from './rail.js';
import { RECEIPT_PALETTES, RECEIPT_THEME, type ReceiptPalette } from './receipt.js';
import { STAMP_PALETTES, STAMP_THEME, type StampPalette } from './stamp.js';
import type { ThemeDefinition } from './types.js';

export type { PreparedRenderContext, ThemeDefinition, ThemeRenderer } from './types.js';
export { SYSTEM_MONO, SYSTEM_SANS } from './types.js';
export { ACCENT_SWATCHES, resolveAccentColor, type ResolvedAccent };
export { renderGeometricStarIcon, renderGithubStarIcon } from './icons.js';
export { resolveLanguageColor, resolveSpectralEmission, type SpectralEmissionStyle } from './languages.js';
export { RECEIPT_PALETTES, RECEIPT_THEME, type ReceiptPalette };
export { PORTFOLIO_PALETTES, PORTFOLIO_THEME, type PortfolioPalette };
export { STAMP_PALETTES, STAMP_THEME, type StampPalette };
export { GITHUB_PALETTES, GITHUB_THEME, type GithubPalette };
export { EMISSION_PALETTES, EMISSION_THEME, type EmissionPalette };
export { RAIL_PALETTES, RAIL_THEME, type RailPalette };

export const THEMES: Readonly<Record<ThemeName, ThemeDefinition>> = {
  receipt: RECEIPT_THEME,
  portfolio: PORTFOLIO_THEME,
  stamp: STAMP_THEME,
  github: GITHUB_THEME,
  emission: EMISSION_THEME,
  rail: RAIL_THEME,
};

export function getTheme(name: ThemeName): ThemeDefinition {
  return THEMES[name];
}
