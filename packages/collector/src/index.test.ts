import { PROTOCOL_VERSION } from '@gitprint/protocol';
import { describe, expect, it } from 'vitest';

import { COLLECTOR_METADATA } from './index.js';

describe('@gitprint/collector bootstrap', () => {
  it('aligns with @gitprint/protocol version', () => {
    expect(COLLECTOR_METADATA.protocolVersion).toBe(PROTOCOL_VERSION);
  });
});
