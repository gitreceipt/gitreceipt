import { describe, expect, it } from 'vitest';

import { deduplicateWarnings, translateWarning } from './warnings.js';

describe('plain-language warning translation', () => {
  it('translates v0.2 anchor, receipt, and time-aware revocation warnings', () => {
    expect(translateWarning('NO_TEMPORAL_ANCHOR').severity).toBe('warn');
    expect(translateWarning('ANCHOR_PENDING').severity).toBe('info');
    expect(translateWarning('ACCOUNT_ID_UNCONFIRMED_RATE_LIMIT').severity).toBe('info');
    expect(translateWarning('ANCHOR_PENDING').title).toContain('pending');
    expect(translateWarning('ANCHOR_OFFLINE_POW_ONLY').explanation).toContain('Proof-of-Work');
    expect(translateWarning('TEMPORAL_ANCHOR_INVALID:bad_pow').severity).toBe('error');
    expect(translateWarning('ORIGIN_RECEIPT_INVALID:PR_1').severity).toBe('error');
    expect(translateWarning('COLLECTOR_REVOKED_BUT_ANCHORED_EARLIER').severity).toBe('warn');
    expect(translateWarning('BACKFILLED_RECORD').severity).toBe('info');
  });

  it('deduplicates warnings and sorts errors before warnings before info', () => {
    const out = deduplicateWarnings([
      'BACKFILLED_RECORD',
      'NO_TEMPORAL_ANCHOR',
      'MERKLE_ROOT_MISMATCH:abc',
      'NO_TEMPORAL_ANCHOR',
    ]);
    expect(out.map((w) => w.severity)).toEqual(['error', 'warn', 'info']);
    expect(out).toHaveLength(3);
  });

  it('handles unknown diagnostic codes gracefully', () => {
    const w = translateWarning('CUSTOM_FUTURE_NOTICE:detail');
    expect(w.severity).toBe('warn');
    expect(w.title).toBe('CUSTOM FUTURE NOTICE');
  });
});
