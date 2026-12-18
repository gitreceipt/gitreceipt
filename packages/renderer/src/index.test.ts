import { PROTOCOL_VERSION } from '@gitprint/protocol';
import { describe, expect, it } from 'vitest';

import { RENDERER_PROTOCOL_VERSION, SUPPORTED_THEMES } from './index.js';

describe('@gitprint/renderer bootstrap', () => {
  it('exposes default theme slots and protocol version', () => {
    expect(RENDERER_PROTOCOL_VERSION).toBe(PROTOCOL_VERSION);
    expect(SUPPORTED_THEMES).toEqual(['github', 'swiss', 'terminal']);
  });
});
