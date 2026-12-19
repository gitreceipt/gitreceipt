import { describe, expect, it } from 'vitest';

import {
  GITHUB_WEB_FLOW_COMBINED_ARMORED_KEYRING,
  GITHUB_WEB_FLOW_CURRENT_FINGERPRINT,
  GITHUB_WEB_FLOW_KEYRING,
  GITHUB_WEB_FLOW_LEGACY_EXPIRES_AT,
  GITHUB_WEB_FLOW_LEGACY_FINGERPRINT,
  evaluateWebFlowKeyValidity,
  extractArmoredOpenPgpV4Fingerprints,
} from './web-flow.js';

describe('GitHub web-flow public keyring and RFC 4880 v4 fingerprint verification', () => {
  it('verifies bundled armored keys compute to exact official GitHub web-flow fingerprints', () => {
    expect(GITHUB_WEB_FLOW_KEYRING).toHaveLength(2);

    const current = GITHUB_WEB_FLOW_KEYRING.find((k) => k.id === 'rsa-4096-current')!;
    const legacy = GITHUB_WEB_FLOW_KEYRING.find((k) => k.id === 'rsa-2048-legacy')!;

    expect(current.fingerprint).toBe(GITHUB_WEB_FLOW_CURRENT_FINGERPRINT);
    expect(current.keyId).toBe('B5690EEEBB952194');
    expect(current.expiresAt).toBeNull();
    expect(extractArmoredOpenPgpV4Fingerprints(current.armoredPublicKey)).toEqual([
      GITHUB_WEB_FLOW_CURRENT_FINGERPRINT,
    ]);

    expect(legacy.fingerprint).toBe(GITHUB_WEB_FLOW_LEGACY_FINGERPRINT);
    expect(legacy.keyId).toBe('4AEE18F83AFDEB23');
    expect(legacy.expiresAt).toBe(GITHUB_WEB_FLOW_LEGACY_EXPIRES_AT);
    expect(extractArmoredOpenPgpV4Fingerprints(legacy.armoredPublicKey)).toEqual([
      GITHUB_WEB_FLOW_LEGACY_FINGERPRINT,
    ]);

    // Combined keyring contains both legacy and current keys
    expect(extractArmoredOpenPgpV4Fingerprints(GITHUB_WEB_FLOW_COMBINED_ARMORED_KEYRING)).toEqual([
      GITHUB_WEB_FLOW_LEGACY_FINGERPRINT,
      GITHUB_WEB_FLOW_CURRENT_FINGERPRINT,
    ]);
  });

  it('enforces key creation and legacy RSA-2048 expiry boundaries cleanly', () => {
    // Active RSA-4096 key valid at and after creation (lowercase fingerprint normalized)
    expect(
      evaluateWebFlowKeyValidity({
        fingerprint: GITHUB_WEB_FLOW_CURRENT_FINGERPRINT.toLowerCase(),
        signedAtIso: '2026-12-18T14:54:05.000Z',
      }),
    ).toMatchObject({ valid: true, reason: 'ok' });

    // Active RSA-4096 rejected before its creation date
    expect(
      evaluateWebFlowKeyValidity({
        fingerprint: GITHUB_WEB_FLOW_CURRENT_FINGERPRINT,
        signedAtIso: '2024-01-16T18:05:41.000Z',
      }),
    ).toMatchObject({ valid: false, reason: 'signed_before_key_creation' });

    // Legacy RSA-2048 valid strictly before expiry (2024-01-16T20:00:00.000Z)
    expect(
      evaluateWebFlowKeyValidity({
        fingerprint: GITHUB_WEB_FLOW_LEGACY_FINGERPRINT,
        signedAtIso: '2023-11-30T21:31:06.000Z',
      }),
    ).toMatchObject({ valid: true, reason: 'ok' });

    expect(
      evaluateWebFlowKeyValidity({
        fingerprint: GITHUB_WEB_FLOW_LEGACY_FINGERPRINT,
        signedAtIso: '2024-01-16T19:59:59.000Z',
      }),
    ).toMatchObject({ valid: true, reason: 'ok' });

    // Legacy RSA-2048 REJECTED at exact expiry and after
    expect(
      evaluateWebFlowKeyValidity({
        fingerprint: GITHUB_WEB_FLOW_LEGACY_FINGERPRINT,
        signedAtIso: GITHUB_WEB_FLOW_LEGACY_EXPIRES_AT,
      }),
    ).toMatchObject({ valid: false, reason: 'key_expired_before_signature' });

    expect(
      evaluateWebFlowKeyValidity({
        fingerprint: GITHUB_WEB_FLOW_LEGACY_FINGERPRINT,
        signedAtIso: '2024-01-17T00:00:00.000Z',
      }),
    ).toMatchObject({ valid: false, reason: 'key_expired_before_signature' });

    // Unknown key & invalid timestamp rejected
    expect(
      evaluateWebFlowKeyValidity({
        fingerprint: 'A'.repeat(40),
        signedAtIso: '2026-12-18T12:00:00.000Z',
      }),
    ).toMatchObject({ valid: false, reason: 'unknown_key' });

    expect(
      evaluateWebFlowKeyValidity({
        fingerprint: GITHUB_WEB_FLOW_CURRENT_FINGERPRINT,
        signedAtIso: 'not-a-date',
      }),
    ).toMatchObject({ valid: false, reason: 'invalid_timestamp' });

    // Timezone-less ISO strings must be rejected so expiry never depends on host TZ
    expect(
      evaluateWebFlowKeyValidity({
        fingerprint: GITHUB_WEB_FLOW_LEGACY_FINGERPRINT,
        signedAtIso: '2024-01-16T19:59:59',
      }),
    ).toMatchObject({ valid: false, reason: 'invalid_timestamp' });
  });

  it('rejects corrupted armor CRC-24 checksums and malformed armor blocks', () => {
    const corrupted = GITHUB_WEB_FLOW_KEYRING[0]!.armoredPublicKey.replace('=NRlX', '=AAAA');
    expect(() => extractArmoredOpenPgpV4Fingerprints(corrupted)).toThrow(/CRC-24/);
    expect(() => extractArmoredOpenPgpV4Fingerprints('not armored')).toThrow(/Invalid/);
  });
});
