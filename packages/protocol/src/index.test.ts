import { describe, expect, it } from 'vitest';

import {
  DATA_BRANCH_NAME,
  PROTOCOL_PROFILE,
  PROTOCOL_VERSION,
  SCHEMA_URIS,
} from './index.js';

describe('@gitreceipt/protocol bootstrap', () => {
  it('exports v0.1-lite protocol constants', () => {
    expect(PROTOCOL_VERSION).toBe('0.1');
    expect(PROTOCOL_PROFILE).toBe('v0.1-lite');
    expect(DATA_BRANCH_NAME).toBe('gitreceipt-data');
    expect(SCHEMA_URIS.envelope).toContain('/v0.1');
  });
});
