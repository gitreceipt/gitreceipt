import type { Bundle } from '@sigstore/bundle';
import type { SignedEntity } from '@sigstore/verify';
import { describe, expect, it } from 'vitest';

import { GITHUB_OIDC_ISSUER, OFFICIAL_WORKFLOW_REF_PREFIX } from '@gitreceipt/protocol';

import {
  decodeDerUtf8String,
  encodeDerUtf8String,
  encodeFulcioOidExtension,
  extractBundleTrustedTime,
  extractFulcioOidcClaims,
  FULCIO_OID,
  parseOidNumbers,
} from './oidc.js';

describe('DER UTF8String encoding & decoding', () => {
  it('round-trips short, multi-byte UTF-8, and long (>= 128 bytes) strings', () => {
    const shortVal = GITHUB_OIDC_ISSUER;
    expect(decodeDerUtf8String(encodeDerUtf8String(shortVal))).toBe(shortVal);

    const utf8Val = 'https://github.com/gitreceipt/测试-🚀';
    expect(decodeDerUtf8String(encodeDerUtf8String(utf8Val))).toBe(utf8Val);

    const longVal = `${OFFICIAL_WORKFLOW_REF_PREFIX}${'a'.repeat(200)}`;
    const encodedLong = encodeDerUtf8String(longVal);
    expect(encodedLong[0]).toBe(0x0c);
    expect((encodedLong[1] ?? 0) & 0x80).toBe(0x80);
    expect(decodeDerUtf8String(encodedLong)).toBe(longVal);
  });

  it('rejects malformed DER encodings', () => {
    // Wrong ASN.1 tag (OCTET STRING 0x04 instead of UTF8String 0x0c)
    expect(() => decodeDerUtf8String(Buffer.from([0x04, 0x02, 0x68, 0x69]))).toThrow(
      /expected tag 0x0c/,
    );
    // Indefinite length (0x80)
    expect(() => decodeDerUtf8String(Buffer.from([0x0c, 0x80, 0x00, 0x00]))).toThrow(
      /unsupported length octets/,
    );
    // Long-form length used for short length (< 128)
    expect(() => decodeDerUtf8String(Buffer.from([0x0c, 0x81, 0x02, 0x68, 0x69]))).toThrow(
      /long-form encoding used for short length/,
    );
    // Non-minimal leading-zero length octet
    expect(() =>
      decodeDerUtf8String(Buffer.concat([Buffer.from([0x0c, 0x82, 0x00, 0x80]), Buffer.alloc(128, 0x61)])),
    ).toThrow(/non-minimal DER length/);
    // Trailing garbage byte
    expect(() => decodeDerUtf8String(Buffer.from([0x0c, 0x02, 0x68, 0x69, 0x00]))).toThrow(
      /expected 4 bytes, got 5/,
    );
    // Truncated payload
    expect(() => decodeDerUtf8String(Buffer.from([0x0c, 0x05, 0x68, 0x69]))).toThrow(
      /expected 7 bytes, got 4/,
    );
  });
});

describe('Fulcio V2 OIDC extension extraction', () => {
  const validWorkflowSha = 'a'.repeat(40);
  const validBuildSignerUri = `${OFFICIAL_WORKFLOW_REF_PREFIX}refs/tags/v0.1.0`;

  it('extracts all 5 Fulcio V2 OIDC claims and SAN from Signer.identity.oids', () => {
    const claims = extractFulcioOidcClaims({
      subjectAlternativeName: validBuildSignerUri,
      extensions: { issuer: GITHUB_OIDC_ISSUER },
      oids: [
        encodeFulcioOidExtension(FULCIO_OID.issuerV2, GITHUB_OIDC_ISSUER),
        encodeFulcioOidExtension(FULCIO_OID.buildSignerUri, validBuildSignerUri),
        encodeFulcioOidExtension(FULCIO_OID.buildSignerDigest, validWorkflowSha),
        encodeFulcioOidExtension(FULCIO_OID.runnerEnvironment, 'github-hosted'),
        encodeFulcioOidExtension(FULCIO_OID.sourceRepositoryOwnerId, '12345678'),
        // Unrelated extension should be safely ignored
        { oid: { id: parseOidNumbers('2.5.29.15') }, value: Buffer.from([0x03, 0x02, 0x07, 0x80]) },
      ],
    });

    expect(claims).toEqual({
      issuer: GITHUB_OIDC_ISSUER,
      buildSignerUri: validBuildSignerUri,
      buildSignerDigest: validWorkflowSha,
      runnerEnvironment: 'github-hosted',
      sourceRepositoryOwnerId: '12345678',
      subjectAlternativeName: validBuildSignerUri,
    });
  });

  it('throws on duplicate Fulcio V2 OID extensions', () => {
    expect(() =>
      extractFulcioOidcClaims({
        oids: [
          encodeFulcioOidExtension(FULCIO_OID.issuerV2, GITHUB_OIDC_ISSUER),
          encodeFulcioOidExtension(FULCIO_OID.issuerV2, 'https://evil.example'),
        ],
      }),
    ).toThrow(/Duplicate Fulcio certificate extension OID/);
  });

  it('returns nulls when identity is undefined', () => {
    expect(extractFulcioOidcClaims(undefined)).toEqual({
      issuer: null,
      buildSignerUri: null,
      buildSignerDigest: null,
      runnerEnvironment: null,
      sourceRepositoryOwnerId: null,
      subjectAlternativeName: null,
    });
  });
});

describe('extractBundleTrustedTime', () => {
  it('extracts Rekor v1 integratedTime when inclusionPromise is present', () => {
    const integratedSec = Math.floor(Date.parse('2026-12-18T12:00:30.000Z') / 1000);
    const mockBundle = {
      verificationMaterial: {
        tlogEntries: [
          {
            logIndex: '987654321',
            integratedTime: String(integratedSec),
            inclusionPromise: { signedEntryTimestamp: Buffer.from([1, 2, 3]) },
          },
        ],
      },
    } as unknown as Bundle;
    const mockEntity = { timestamps: [] } as unknown as SignedEntity;

    const result = extractBundleTrustedTime(mockBundle, mockEntity);
    expect(result).toEqual({
      trustedTimeSource: 'rekor-v1-integrated-time',
      trustedTime: '2026-12-18T12:00:30.000Z',
      rekorLogIndex: '987654321',
      rekorIntegratedTime: '2026-12-18T12:00:30.000Z',
      allVerifiedTimestamps: ['2026-12-18T12:00:30.000Z'],
    });
  });

  it('extracts RFC 3161 TSA trusted time for Rekor v2 entries (with rekorIntegratedTime === null)', () => {
    const tsaDate = new Date('2026-12-18T12:01:00.000Z');
    const mockBundle = {
      verificationMaterial: {
        tlogEntries: [
          {
            logIndex: '42',
            integratedTime: '0',
            inclusionPromise: undefined,
          },
        ],
      },
    } as unknown as Bundle;
    const mockEntity = {
      timestamps: [
        {
          $case: 'timestamp-authority',
          timestamp: { signingTime: tsaDate },
        },
      ],
    } as unknown as SignedEntity;

    const result = extractBundleTrustedTime(mockBundle, mockEntity);
    expect(result).toEqual({
      trustedTimeSource: 'rfc3161-tsa',
      trustedTime: '2026-12-18T12:01:00.000Z',
      rekorLogIndex: '42',
      rekorIntegratedTime: null,
      allVerifiedTimestamps: ['2026-12-18T12:01:00.000Z'],
    });
  });

  it('ignores unverified integratedTime when inclusionPromise is absent and no TSA exists', () => {
    const mockBundle = {
      verificationMaterial: {
        tlogEntries: [
          {
            logIndex: '77',
            integratedTime: '1797595200',
            inclusionPromise: undefined,
          },
        ],
      },
    } as unknown as Bundle;
    const mockEntity = { timestamps: [] } as unknown as SignedEntity;

    const result = extractBundleTrustedTime(mockBundle, mockEntity);
    expect(result).toEqual({
      trustedTimeSource: null,
      trustedTime: null,
      rekorLogIndex: '77',
      rekorIntegratedTime: null,
      allVerifiedTimestamps: [],
    });
  });
});
