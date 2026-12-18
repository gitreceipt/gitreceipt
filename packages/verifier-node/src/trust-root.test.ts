import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { BUNDLE_V03_MEDIA_TYPE } from '@sigstore/bundle';
import { Verifier } from '@sigstore/verify';
import { describe, expect, it } from 'vitest';

import {
  buildLedgerHeadStatement,
  EMPTY_MERKLE_ROOT_HEX,
  SCHEMA_URIS,
  type LedgerHeadEnvelope,
  type Manifest,
} from '@gitreceipt/protocol';

import {
  BUNDLED_TRUSTED_ROOT_RAW_JSON,
  BUNDLED_TRUSTED_ROOT_SHA256,
} from './bundled-trusted-root-data.js';
import {
  DEFAULT_TRUSTED_ROOT_META,
  loadBundledTrustedRoot,
  loadTrustedRootFromFile,
  parseTrustedRootJson,
  TRUSTED_ROOT_DATE,
  TRUSTED_ROOT_FILENAME,
  TUF_ROOT_VERSION,
} from './trust-root.js';
import {
  defaultVerifySigstoreBundle,
  IN_TOTO_DSSE_PAYLOAD_TYPE,
  verifyLedgerHeadBundle,
} from './verify-sigstore.js';

const srcDir = dirname(fileURLToPath(import.meta.url));
const diskTrustedRootPath = resolve(
  srcDir,
  '..',
  'trust-roots',
  'sigstore',
  TRUSTED_ROOT_FILENAME,
);

function makeSampleHeadStatement() {
  const manifest: Manifest = {
    schema: SCHEMA_URIS.manifest,
    generatedAt: '2026-12-18T12:00:00.000Z',
    attestationMode: 'p1-attested',
    contributor: { userId: 123456, login: 'octocat' },
    syncState: {
      backfillCompleted: true,
      backfillCursorYear: null,
      backfillProgress: { discovered: 0, processed: 0 },
      lastIncrementalCursor: '2026-12-18T12:00:00.000Z',
      lastHeartbeatAt: '2026-12-18T12:00:00.000Z',
      lastProbeAt: null,
    },
    stats: {
      totalExternalMergedPRs: 0,
      attestedMergedPRs: 0,
      retainedUnverifiedCount: 0,
      uniqueExternalRepos: 0,
      anchoredRecords: 0,
      pendingAnchorRecords: 0,
      upstreamAliveRepos: 0,
      upstreamArchivedRepos: 0,
      upstreamGoneRepos: 0,
      latestConfirmedBitcoinBlock: null,
    },
    displayFilters: {
      theme: 'github',
      minStars: 0,
      topRepos: 5,
      excludeSelfMerged: true,
      blacklistedRepoIds: [],
      showStats: false,
      shownCount: 0,
      collectedCount: 0,
      attestedCount: 0,
    },
    policyVersion: '2026.12',
  };

  return buildLedgerHeadStatement({
    headSeq: 1,
    generatedAt: '2026-12-18T12:00:00.000Z',
    contributorUserId: 123456,
    leaves: [],
    manifest,
    index: [],
    tombstones: [],
    prevHeadDigest: null,
  });
}

describe('Sigstore independent trusted root snapshot', () => {
  it('matches trust-roots/sigstore/trusted_root.20261218.json byte-for-byte', () => {
    const diskRaw = readFileSync(diskTrustedRootPath, 'utf8');
    expect(diskRaw).toBe(BUNDLED_TRUSTED_ROOT_RAW_JSON);

    const diskSha256 = createHash('sha256').update(diskRaw, 'utf8').digest('hex');
    expect(diskSha256).toBe(BUNDLED_TRUSTED_ROOT_SHA256);
    expect(DEFAULT_TRUSTED_ROOT_META.sha256).toBe(diskSha256);
    expect(TRUSTED_ROOT_DATE).toBe('2026-12-18');
    expect(TUF_ROOT_VERSION).toBe('16');
  });

  it('loads bundled snapshot into @sigstore/verify Verifier with Fulcio, Rekor v1/v2, CT, and TSA', () => {
    const loaded = loadBundledTrustedRoot();
    expect(loaded.meta.trustedRootDate).toBe('2026-12-18');
    expect(loaded.meta.tufRootVersion).toBe('16');
    expect(loaded.trustedRoot.certificateAuthorities.length).toBeGreaterThanOrEqual(1);
    expect(loaded.trustedRoot.ctlogs.length).toBeGreaterThanOrEqual(1);
    expect(loaded.trustedRoot.timestampAuthorities.length).toBeGreaterThanOrEqual(1);

    const tlogUrls = loaded.trustedRoot.tlogs.map((t) => t.baseUrl);
    expect(tlogUrls).toContain('https://rekor.sigstore.dev');
    expect(tlogUrls.some((url) => url.includes('rekor.sigstore.dev') && url !== 'https://rekor.sigstore.dev')).toBe(
      true,
    );

    const verifier = new Verifier(loaded.trustMaterial, {
      tlogThreshold: 1,
      ctlogThreshold: 1,
      timestampThreshold: 1,
    });
    expect(verifier).toBeInstanceOf(Verifier);

    const fromDisk = loadTrustedRootFromFile(diskTrustedRootPath);
    expect(fromDisk.meta.sha256).toBe(loaded.meta.sha256);
  });

  it('rejects malformed or incomplete trusted root JSON', () => {
    expect(() => parseTrustedRootJson('{not-json')).toThrow(/Invalid Sigstore trusted root JSON/);
    expect(() => parseTrustedRootJson('[]')).toThrow(/expected top-level JSON object/);
    expect(() =>
      parseTrustedRootJson(
        JSON.stringify({
          mediaType: 'application/vnd.dev.sigstore.trustedroot+json;version=0.1',
          certificateAuthorities: [],
          tlogs: [],
          ctlogs: [],
          timestampAuthorities: [],
        }),
      ),
    ).toThrow(/missing Fulcio certificateAuthorities/);
  });
});

describe('Real @sigstore/verify bundle rejection against bundled trusted root', () => {
  it('rejects non-v0.3 bundle mediaType', () => {
    const trustedRoot = loadBundledTrustedRoot();
    const res = defaultVerifySigstoreBundle({
      rawBundle: {
        mediaType: 'application/vnd.dev.sigstore.bundle+json;version=0.1',
      },
      trustedRoot,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toContain('Unsupported Sigstore bundle mediaType');
    }
  });

  it('rejects v0.3 bundle using x509CertificateChain instead of single certificate', () => {
    const trustedRoot = loadBundledTrustedRoot();
    const res = defaultVerifySigstoreBundle({
      rawBundle: {
        mediaType: BUNDLE_V03_MEDIA_TYPE,
        verificationMaterial: {
          x509CertificateChain: {
            certificates: [{ rawBytes: Buffer.from('fake-cert').toString('base64') }],
          },
          tlogEntries: [],
        },
        dsseEnvelope: {
          payload: Buffer.from('{}').toString('base64'),
          payloadType: IN_TOTO_DSSE_PAYLOAD_TYPE,
          signatures: [{ sig: Buffer.from('sig').toString('base64') }],
        },
      },
      trustedRoot,
    });
    expect(res.ok).toBe(false);
  });

  it('rejects v0.3 bundle using publicKey instead of Fulcio certificate', () => {
    const trustedRoot = loadBundledTrustedRoot();
    const res = defaultVerifySigstoreBundle({
      rawBundle: {
        mediaType: BUNDLE_V03_MEDIA_TYPE,
        verificationMaterial: {
          publicKey: { hint: 'some-key' },
          tlogEntries: [],
        },
        dsseEnvelope: {
          payload: Buffer.from('{}').toString('base64'),
          payloadType: IN_TOTO_DSSE_PAYLOAD_TYPE,
          signatures: [{ sig: Buffer.from('sig').toString('base64') }],
        },
      },
      trustedRoot,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toContain('Expected Fulcio leaf certificate');
    }
  });

  it('rejects DSSE bundle with unexpected payloadType', () => {
    const trustedRoot = loadBundledTrustedRoot();
    const res = defaultVerifySigstoreBundle({
      rawBundle: {
        mediaType: BUNDLE_V03_MEDIA_TYPE,
        verificationMaterial: {
          certificate: { rawBytes: Buffer.from('fake-cert').toString('base64') },
          tlogEntries: [],
        },
        dsseEnvelope: {
          payload: Buffer.from('{}').toString('base64'),
          payloadType: 'application/json',
          signatures: [{ sig: Buffer.from('sig').toString('base64') }],
        },
      },
      trustedRoot,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toContain('Unexpected DSSE payloadType');
    }
  });

  it('rejects a forged ECDSA P-256 DSSE bundle with untrusted cert & fake Rekor proof', () => {
    const statement = makeSampleHeadStatement();
    expect(statement.predicate.recordsMerkleRoot).toBe(EMPTY_MERKLE_ROOT_HEX);

    const payloadBytes = Buffer.from(JSON.stringify(statement), 'utf8');
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const pae = Buffer.concat([
      Buffer.from(`DSSEv1 ${IN_TOTO_DSSE_PAYLOAD_TYPE.length} ${IN_TOTO_DSSE_PAYLOAD_TYPE} ${payloadBytes.length} `),
      payloadBytes,
    ]);
    const sig = sign('sha256', pae, privateKey);

    const forgedEnvelope: LedgerHeadEnvelope = {
      schema: SCHEMA_URIS.envelope,
      canonicalization: 'rfc8785',
      bundle: {
        mediaType: BUNDLE_V03_MEDIA_TYPE,
        verificationMaterial: {
          certificate: {
            rawBytes: Buffer.from('not-a-fulcio-certificate').toString('base64'),
          },
          tlogEntries: [
            {
              logIndex: '12345',
              logId: { keyId: Buffer.alloc(32, 0xaa).toString('base64') },
              kindVersion: { kind: 'intoto', version: '0.0.2' },
              integratedTime: String(Math.floor(Date.parse('2026-12-18T12:00:00Z') / 1000)),
              inclusionPromise: {
                signedEntryTimestamp: Buffer.alloc(64, 0xbb).toString('base64'),
              },
              inclusionProof: {
                logIndex: '12345',
                rootHash: Buffer.alloc(32, 0xcc).toString('base64'),
                treeSize: '12346',
                hashes: [],
                checkpoint: {
                  envelope: 'rekor.sigstore.dev - 1\n12346\nAAAA\n\n— rekor.sigstore.dev AAAA\n',
                },
              },
              canonicalizedBody: Buffer.from('{}').toString('base64'),
            },
          ],
        },
        dsseEnvelope: {
          payload: payloadBytes.toString('base64'),
          payloadType: IN_TOTO_DSSE_PAYLOAD_TYPE,
          signatures: [{ sig: sig.toString('base64') }],
        },
      },
      extraSignatures: [],
      temporalAnchors: [],
    };

    const result = verifyLedgerHeadBundle(forgedEnvelope);
    expect(result.ok).toBe(false);
    expect(result.failureReason).toBe('sigstore_verification_failed');
    expect(result.cryptographicSignature.status).toBe('fail');
    expect(result.cryptographicSignature.tufRootVersion).toBe('16');
    expect(result.cryptographicSignature.trustedRootDate).toBe('2026-12-18');
    expect(result.collectorIntegrity.status).toBe('fail');
  });
});
