import {
  DEFAULT_THEME as PROTOCOL_DEFAULT_THEME,
  PROTOCOL_VERSION,
  SUPPORTED_THEMES as PROTOCOL_THEMES,
} from '@gitreceipt/protocol';
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_THEME,
  EMISSION_THEME,
  GITHUB_THEME,
  RAIL_THEME,
  RECEIPT_THEME,
  RENDERER_PROTOCOL_VERSION,
  SUPPORTED_THEMES,
  THEMES,
  applyDisplayFilters,
  getTheme,
  renderCards,
  validateSvgSafety,
} from './index.js';

describe('@gitreceipt/renderer public exports', () => {
  it('re-exports supported themes, default theme, protocol version, and core renderer functions', () => {
    expect(RENDERER_PROTOCOL_VERSION).toBe(PROTOCOL_VERSION);
    expect(SUPPORTED_THEMES).toEqual(PROTOCOL_THEMES);
    expect(SUPPORTED_THEMES).toEqual(['receipt', 'github', 'emission', 'rail']);
    expect(DEFAULT_THEME).toBe(PROTOCOL_DEFAULT_THEME);
    expect(DEFAULT_THEME).toBe('receipt');
    expect(typeof applyDisplayFilters).toBe('function');
    expect(typeof renderCards).toBe('function');
    expect(typeof validateSvgSafety).toBe('function');
    expect(typeof getTheme).toBe('function');
  });

  it('registers all 4 themes with their natural widths', () => {
    expect(Object.keys(THEMES)).toEqual(['receipt', 'github', 'emission', 'rail']);
    expect(getTheme('receipt')).toBe(RECEIPT_THEME);
    expect(getTheme('github')).toBe(GITHUB_THEME);
    expect(getTheme('emission')).toBe(EMISSION_THEME);
    expect(getTheme('rail')).toBe(RAIL_THEME);
    expect(RECEIPT_THEME.width).toBe(348);
    expect(GITHUB_THEME.width).toBe(780);
    expect(EMISSION_THEME.width).toBe(780);
    expect(RAIL_THEME.width).toBe(780);
  });
});
