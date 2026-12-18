import { PROTOCOL_VERSION, SUPPORTED_THEMES as PROTOCOL_THEMES } from '@gitreceipt/protocol';
import { describe, expect, it } from 'vitest';

import {
  RENDERER_PROTOCOL_VERSION,
  SUPPORTED_THEMES,
  applyDisplayFilters,
  renderCards,
  validateSvgSafety,
} from './index.js';

describe('@gitreceipt/renderer public exports', () => {
  it('re-exports supported themes, protocol version, and core renderer functions', () => {
    expect(RENDERER_PROTOCOL_VERSION).toBe(PROTOCOL_VERSION);
    expect(SUPPORTED_THEMES).toEqual(PROTOCOL_THEMES);
    expect(SUPPORTED_THEMES).toEqual(['github', 'swiss', 'terminal']);
    expect(typeof applyDisplayFilters).toBe('function');
    expect(typeof renderCards).toBe('function');
    expect(typeof validateSvgSafety).toBe('function');
  });
});
