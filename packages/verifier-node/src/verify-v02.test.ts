import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import {
  computeHeadBundleDigest,
  createDetachedOtsFile,
  decodeHexStrict,
  GITHUB_WEB_FLOW_CURRENT_FINGERPRINT,
  SCHEMA_URIS,
  serializeOtsFile,
  type AlgorithmPolicy,
  type BitcoinBlockHeaderRecord,
  type OriginReceiptFile,
  type SingleRecordExport,
  type SnapshotBundle,
} from '@gitreceipt/protocol';

import { loadTrustedRootFromFile } from './trust-root.js';
import {
  verifyLedgerDirectory,
  verifySingleRecordExport,
  verifySnapshotBundle,
} from './verify-ledger.js';
import type { FetchLike } from './verify-ots.js';
import { defaultVerifySigstoreBundle } from './verify-sigstore.js';

const srcDir = dirname(fileURLToPath(import.meta.url));
const conformanceDir = resolve(srcDir, '..', '..', '..', 'fixtures', 'conformance');

const sandboxLedgerDir = resolve(conformanceDir, 'sandbox-ledger');
const sandboxPolicy: AlgorithmPolicy = JSON.parse(
  readFileSync(resolve(conformanceDir, 'sandbox-policy.json'), 'utf8'),
);
const sandboxSnapshotV01: SnapshotBundle = JSON.parse(
  readFileSync(resolve(sandboxLedgerDir, 'ledger', 'snapshot-bundle.json'), 'utf8'),
);
const sandboxHeadDigest = computeHeadBundleDigest(sandboxSnapshotV01.head);
const sandboxPendingOtsBytes = new Uint8Array(
  readFileSync(resolve(conformanceDir, 'ots', 'sandbox-head-1-pending.ots')),
);

// Real difficulty-1 (nBits = 0x1d00ffff, dSHA256 <= BITCOIN_MAX_TARGET) 80-byte Bitcoin header
// whose merkleRootInternalHex equals sandboxHeadDigest (timestamp 2026-12-18T16:00:00.000Z).
const CONFIRMED_TEST_HEIGHT = 920000;
const CONFIRMED_TEST_HEADER: BitcoinBlockHeaderRecord = {
  schema: SCHEMA_URIS.bitcoinHeader,
  height: CONFIRMED_TEST_HEIGHT,
  headerHex:
    '0000002000000000000000000000000000000000000000000000000000000000000000005d04fb9bbcff82da68365b160d1f1671617ae022df5a72c28945ce0cbf9dadee8058256bffff001d02c43d6f',
  blockHash: '000000001c15a701d55e01d0dfc4f8fbef975c0abe6a7f1e368c529eba9d4b7f',
};
const CONFIRMED_TEST_OTS_BYTES = serializeOtsFile(
  createDetachedOtsFile(decodeHexStrict(sandboxHeadDigest, 32), {
    attestations: [{ type: 'bitcoin', height: CONFIRMED_TEST_HEIGHT }],
    ops: [],
  }),
);
const CONFIRMED_TEST_OTS_BASE64 = Buffer.from(CONFIRMED_TEST_OTS_BYTES).toString('base64');

const VERIFIED_AT = '2026-12-19T00:00:00.000Z';

function loadSandboxReceipts(): OriginReceiptFile[] {
  const mapping = [
    ['github-commit-pr667-rsa4096.json', 'PR_kwDOKMOiQ88AAAABX2a_DA'],
    ['github-commit-pr671-rsa4096.json', 'PR_kwDOKMOiQ88AAAABX8KnIg'],
    ['github-commit-pr220-rsa4096.json', 'PR_kwDOQF1KNc8AAAABX9HIgg'],
  ] as const;

  return mapping.map(([file, recordId]) => {
    const raw = JSON.parse(readFileSync(resolve(conformanceDir, 'receipts', file), 'utf8')) as {
      sha: string;
      verification: { payload: string; signature: string };
    };
    return {
      schema: SCHEMA_URIS.originReceipt,
      recordId,
      commitSha: raw.sha,
      payload: raw.verification.payload,
      signature: raw.verification.signature,
    };
  });
}

function makeConfirmingExplorerFetch(height: number, blockHash: string): FetchLike {
  return async (input) => {
    const url = String(input);
    if (url.endsWith(`/block-height/${height}`)) {
      return new Response(`${blockHash}\n`, { status: 200 });
    }
    return new Response('not found', { status: 404 });
  };
}

const tempDirs: string[] = [];
function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'gitreceipt-v02-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('v0.2 Full-Proof end-to-end verification on real conformance fixtures', () => {
  it('maintains 100% v0.1 backward compatibility on real sandbox-ledger (grade=partial, missing anchor, absent receipts)', async () => {
    const report = await verifySnapshotBundle(sandboxSnapshotV01, {
      policy: sandboxPolicy,
      now: VERIFIED_AT,
    });

    expect(report.overallGrade).toBe('partial');
    expect(report.ledger).toEqual({
      headStatus: 'consistent',
      headSeq: 1,
      headAnchored: false,
      verifiedRecordCount: 3,
    });
    expect(report.warnings).toContain('NO_TEMPORAL_ANCHOR');
    expect(report.records).toHaveLength(3);
    for (const rec of report.records) {
      expect(rec.overallGrade).toBe('partial');
      expect(rec.dimensions.temporalAnchor.status).toBe('missing');
      expect(rec.dimensions.originReceipt).toEqual({ status: 'absent', type: 'none' });
      expect(rec.evidenceAge.anchoredAt).toBeNull();
      expect(rec.evidenceAge.mergedToAnchorGapDays).toBeNull();
    }
  });

  it('verifies real Rekor v2 + RFC 3161 TSA Sigstore conformance bundle cleanly', () => {
    const rekorV2Dir = resolve(conformanceDir, 'sigstore', 'rekor-v2-dsse-conformance');
    const bundle = JSON.parse(readFileSync(resolve(rekorV2Dir, 'bundle.sigstore.json'), 'utf8'));
    const trustedRoot = loadTrustedRootFromFile(resolve(rekorV2Dir, 'trusted_root.json'));
    const res = defaultVerifySigstoreBundle({ rawBundle: bundle, trustedRoot });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.time.trustedTimeSource).toBe('rfc3161-tsa');
      expect(res.time.rekorIntegratedTime).toBeNull();
      expect(res.time.trustedTime).not.toBeNull();
    }
  });

  it('verifies real sandbox ledger upgraded to v0.2 with pending .ots + 3 real RSA-4096 web-flow receipts', async () => {
    const receipts = loadSandboxReceipts();
    const v02PendingSnapshot: SnapshotBundle = {
      ...sandboxSnapshotV01,
      schema: SCHEMA_URIS.snapshotBundleV02,
      proofs: {
        heads: [
          {
            headSeq: 1,
            headDigest: sandboxHeadDigest,
            otsBase64: Buffer.from(sandboxPendingOtsBytes).toString('base64'),
            status: 'pending',
            bitcoinBlockHeight: null,
          },
        ],
        headers: [],
      },
      receipts,
    };

    const report = await verifySnapshotBundle(v02PendingSnapshot, {
      policy: sandboxPolicy,
      offline: true,
      now: VERIFIED_AT,
    });

    expect(report.overallGrade).toBe('partial');
    expect(report.ledger.headAnchored).toBe(false);
    expect(report.ledger.verifiedRecordCount).toBe(3);
    expect(report.warnings).toEqual(['ANCHOR_PENDING']);
    for (const rec of report.records) {
      expect(rec.overallGrade).toBe('partial');
      expect(rec.dimensions.temporalAnchor.status).toBe('pending');
      expect(rec.dimensions.temporalAnchor.pendingCalendars).toEqual([
        'https://alice.btc.calendar.opentimestamps.org',
      ]);
      expect(rec.dimensions.originReceipt).toEqual({
        status: 'verified',
        type: 'github-web-flow-gpg',
        keyFingerprint: GITHUB_WEB_FLOW_CURRENT_FINGERPRINT,
        commitSha: expect.stringMatching(/^[0-9a-f]{40}$/),
      });
    }
  });

  it('achieves overallGrade="verified" online and "partial" offline with real Sigstore + real PoW header + real web-flow receipts, matching disk directory deep-equal', async () => {
    const receipts = loadSandboxReceipts();
    const v02ConfirmedSnapshot: SnapshotBundle = {
      ...sandboxSnapshotV01,
      schema: SCHEMA_URIS.snapshotBundleV02,
      proofs: {
        heads: [
          {
            headSeq: 1,
            headDigest: sandboxHeadDigest,
            otsBase64: CONFIRMED_TEST_OTS_BASE64,
            status: 'confirmed',
            bitcoinBlockHeight: CONFIRMED_TEST_HEIGHT,
          },
        ],
        headers: [CONFIRMED_TEST_HEADER],
      },
      receipts,
    };

    const explorerFetch = makeConfirmingExplorerFetch(
      CONFIRMED_TEST_HEIGHT,
      CONFIRMED_TEST_HEADER.blockHash,
    );

    const onlineReport = await verifySnapshotBundle(v02ConfirmedSnapshot, {
      policy: sandboxPolicy,
      fetch: explorerFetch,
      now: VERIFIED_AT,
    });

    expect(onlineReport.overallGrade).toBe('verified');
    expect(onlineReport.ledger).toEqual({
      headStatus: 'consistent',
      headSeq: 1,
      headAnchored: true,
      verifiedRecordCount: 3,
    });
    expect(onlineReport.warnings).toEqual([]);
    for (const rec of onlineReport.records) {
      expect(rec.overallGrade).toBe('verified');
      expect(rec.ledger.headAnchored).toBe(true);
      expect(rec.dimensions.temporalAnchor).toEqual({
        status: 'confirmed',
        bitcoinBlockHeight: CONFIRMED_TEST_HEIGHT,
        bitcoinBlockTime: '2026-12-18T16:00:00.000Z',
        coversFullBundle: true,
        blockHeaderSource: 'public_esplora_api',
        bitcoinBlockHash: CONFIRMED_TEST_HEADER.blockHash,
        confirmedExplorers: ['https://blockstream.info/api', 'https://mempool.space/api'],
      });
      expect(rec.evidenceAge.anchoredAt).toBe('2026-12-18T16:00:00.000Z');
      expect(typeof rec.evidenceAge.mergedToAnchorGapDays).toBe('number');
      expect(rec.dimensions.originReceipt.status).toBe('verified');
    }

    // Write identical v0.2 layout to disk (`proofs/head-1.ots`, `proofs/headers/920000.json`, `ledger/receipts/*.json`)
    const dir = createTempDir();
    cpSync(sandboxLedgerDir, dir, { recursive: true });
    mkdirSync(join(dir, 'proofs', 'headers'), { recursive: true });
    mkdirSync(join(dir, 'ledger', 'receipts'), { recursive: true });
    writeFileSync(join(dir, 'proofs', 'head-1.ots'), CONFIRMED_TEST_OTS_BYTES);
    writeFileSync(
      join(dir, 'proofs', 'headers', `${CONFIRMED_TEST_HEIGHT}.json`),
      JSON.stringify(CONFIRMED_TEST_HEADER, null, 2),
    );
    for (const receipt of receipts) {
      writeFileSync(
        join(dir, 'ledger', 'receipts', `${receipt.recordId}.json`),
        JSON.stringify(receipt, null, 2),
      );
    }

    const diskOnlineReport = await verifyLedgerDirectory(dir, {
      policy: sandboxPolicy,
      fetch: explorerFetch,
      now: VERIFIED_AT,
    });
    expect(diskOnlineReport).toEqual(onlineReport);

    // Offline mode: PoW verified -> confirmed_offline + partial + ANCHOR_OFFLINE_POW_ONLY
    const offlineReport = await verifySnapshotBundle(v02ConfirmedSnapshot, {
      policy: sandboxPolicy,
      offline: true,
      now: VERIFIED_AT,
    });
    expect(offlineReport.overallGrade).toBe('partial');
    expect(offlineReport.ledger.headAnchored).toBe(false);
    expect(offlineReport.warnings).toEqual(['ANCHOR_OFFLINE_POW_ONLY']);
    expect(offlineReport.records[0]?.dimensions.temporalAnchor.status).toBe('confirmed_offline');
    expect(offlineReport.records[0]?.evidenceAge.anchoredAt).toBe('2026-12-18T16:00:00.000Z');
  });

  it('activates time-aware collector revocation and algorithm sunset ONLY when online-confirmed', async () => {
    const v02Snapshot: SnapshotBundle = {
      ...sandboxSnapshotV01,
      schema: SCHEMA_URIS.snapshotBundleV02,
      proofs: {
        heads: [
          {
            headSeq: 1,
            headDigest: sandboxHeadDigest,
            otsBase64: CONFIRMED_TEST_OTS_BASE64,
          },
        ],
        headers: [CONFIRMED_TEST_HEADER],
      },
    };
    const explorerFetch = makeConfirmingExplorerFetch(
      CONFIRMED_TEST_HEIGHT,
      CONFIRMED_TEST_HEADER.blockHash,
    );

    const release = sandboxPolicy.trustedCollectors[0]!.releases[0]!;
    const revokedAfterAnchorPolicy: AlgorithmPolicy = {
      ...sandboxPolicy,
      trustedCollectors: [
        {
          workflowRefPrefix: sandboxPolicy.trustedCollectors[0]!.workflowRefPrefix,
          releases: [
            {
              ...release,
              status: 'revoked',
              untrustedFromBitcoinHeight: CONFIRMED_TEST_HEIGHT + 1, // strictly greater -> anchored earlier!
            },
          ],
        },
      ],
    };

    // Online-confirmed anchor strictly before untrustedFromBitcoinHeight -> PASSES with warning!
    const anchoredEarlierReport = await verifySnapshotBundle(v02Snapshot, {
      policy: revokedAfterAnchorPolicy,
      fetch: explorerFetch,
      now: VERIFIED_AT,
    });
    expect(anchoredEarlierReport.overallGrade).toBe('verified');
    expect(anchoredEarlierReport.warnings).toContain('COLLECTOR_REVOKED_BUT_ANCHORED_EARLIER');
    expect(anchoredEarlierReport.records[0]?.dimensions.collectorIntegrity.status).toBe('pass');
    expect(anchoredEarlierReport.records[0]?.dimensions.collectorIntegrity.collectorStatus).toBe(
      'revoked',
    );
    expect(anchoredEarlierReport.records[0]?.dimensions.collectorIntegrity.reason).toBe(
      'revoked_collector_anchored_earlier',
    );

    // Offline PoW-only MUST NOT bypass revocation!
    const offlineRevokedReport = await verifySnapshotBundle(v02Snapshot, {
      policy: revokedAfterAnchorPolicy,
      offline: true,
      now: VERIFIED_AT,
    });
    expect(offlineRevokedReport.overallGrade).toBe('invalid');
    expect(offlineRevokedReport.records[0]?.dimensions.collectorIntegrity.status).toBe('fail');
    expect(offlineRevokedReport.records[0]?.dimensions.collectorIntegrity.reason).toBe(
      'revoked_collector',
    );

    // Revoked AT exact anchor height (height == untrustedFromBitcoinHeight) -> FAILS!
    const revokedAtAnchorPolicy: AlgorithmPolicy = {
      ...sandboxPolicy,
      trustedCollectors: [
        {
          workflowRefPrefix: sandboxPolicy.trustedCollectors[0]!.workflowRefPrefix,
          releases: [
            {
              ...release,
              status: 'revoked',
              untrustedFromBitcoinHeight: CONFIRMED_TEST_HEIGHT,
            },
          ],
        },
      ],
    };
    const revokedAtHeightReport = await verifySnapshotBundle(v02Snapshot, {
      policy: revokedAtAnchorPolicy,
      fetch: explorerFetch,
      now: VERIFIED_AT,
    });
    expect(revokedAtHeightReport.overallGrade).toBe('invalid');
    expect(revokedAtHeightReport.records[0]?.dimensions.collectorIntegrity.reason).toBe(
      'revoked_collector',
    );

    // Time-aware algorithm sunset: ecdsa-p256-sha256 sunset strictly after confirmed anchor -> historical_valid!
    const sunsetPolicy: AlgorithmPolicy = {
      ...sandboxPolicy,
      signatures: {
        ...sandboxPolicy.signatures,
        'ecdsa-p256-sha256': {
          status: 'deprecated',
          sunsetBitcoinHeight: CONFIRMED_TEST_HEIGHT + 1,
        },
      },
    };
    const historicalReport = await verifySnapshotBundle(v02Snapshot, {
      policy: sunsetPolicy,
      fetch: explorerFetch,
      now: VERIFIED_AT,
    });
    expect(historicalReport.overallGrade).toBe('historical_valid');
    expect(historicalReport.records[0]?.dimensions.cryptographicSignature.status).toBe(
      'historical_valid',
    );

    // Same sunset policy offline MUST fail (cannot bypass algorithm sunset offline)
    const offlineSunsetReport = await verifySnapshotBundle(v02Snapshot, {
      policy: sunsetPolicy,
      offline: true,
      now: VERIFIED_AT,
    });
    expect(offlineSunsetReport.overallGrade).toBe('invalid');
    expect(offlineSunsetReport.records[0]?.dimensions.cryptographicSignature.status).toBe(
      'rejected_deprecated_algo',
    );
  });

  it('verifies v0.2 single-record export with headProof + blockHeader + receipt and rejects tampering', async () => {
    const baseExport: SingleRecordExport = JSON.parse(
      readFileSync(
        resolve(conformanceDir, 'exports', 'PR_kwDOKMOiQ88AAAABX2a_DA.export.json'),
        'utf8',
      ),
    );
    const receipt = loadSandboxReceipts()[0]!;
    const v02Export: SingleRecordExport = {
      ...baseExport,
      schema: SCHEMA_URIS.singleRecordExportV02,
      headProof: {
        headSeq: 1,
        headDigest: sandboxHeadDigest,
        otsBase64: CONFIRMED_TEST_OTS_BASE64,
        status: 'confirmed',
        bitcoinBlockHeight: CONFIRMED_TEST_HEIGHT,
      },
      blockHeader: CONFIRMED_TEST_HEADER,
      receipt,
    };

    const explorerFetch = makeConfirmingExplorerFetch(
      CONFIRMED_TEST_HEIGHT,
      CONFIRMED_TEST_HEADER.blockHash,
    );

    const verifiedReport = await verifySingleRecordExport(v02Export, {
      policy: sandboxPolicy,
      fetch: explorerFetch,
      now: VERIFIED_AT,
    });
    expect(verifiedReport.overallGrade).toBe('verified');
    expect(verifiedReport.ledger.headAnchored).toBe(true);
    expect(verifiedReport.dimensions.temporalAnchor.status).toBe('confirmed');
    expect(verifiedReport.dimensions.originReceipt.status).toBe('verified');

    // Tampered receipt -> invalid
    const tamperedReceiptExport: SingleRecordExport = {
      ...v02Export,
      receipt: { ...receipt, payload: `${receipt.payload}tamper` },
    };
    const badReceiptReport = await verifySingleRecordExport(tamperedReceiptExport, {
      policy: sandboxPolicy,
      fetch: explorerFetch,
      now: VERIFIED_AT,
    });
    expect(badReceiptReport.overallGrade).toBe('invalid');
    expect(badReceiptReport.dimensions.originReceipt.status).toBe('invalid');
    expect(badReceiptReport.warnings).toContain('ORIGIN_RECEIPT_INVALID');

    // Tampered .ots proof -> invalid
    const tamperedProofExport: SingleRecordExport = {
      ...v02Export,
      headProof: {
        ...v02Export.headProof!,
        otsBase64: Buffer.from('corrupt-ots-bytes').toString('base64'),
      },
    };
    const badProofReport = await verifySingleRecordExport(tamperedProofExport, {
      policy: sandboxPolicy,
      fetch: explorerFetch,
      now: VERIFIED_AT,
    });
    expect(badProofReport.overallGrade).toBe('invalid');
    expect(badProofReport.dimensions.temporalAnchor.status).toBe('invalid');
    expect(badProofReport.warnings).toContain('TEMPORAL_ANCHOR_INVALID');
  });

  it('isolates per-record ORIGIN_RECEIPT_INVALID warnings while failing snapshot overallGrade', async () => {
    const receipts = loadSandboxReceipts();
    // Tamper ONLY the first receipt
    const tamperedReceipts: OriginReceiptFile[] = [
      { ...receipts[0]!, payload: `${receipts[0]!.payload}x` },
      receipts[1]!,
      receipts[2]!,
    ];

    const v02Snapshot: SnapshotBundle = {
      ...sandboxSnapshotV01,
      schema: SCHEMA_URIS.snapshotBundleV02,
      receipts: tamperedReceipts,
    };

    const report = await verifySnapshotBundle(v02Snapshot, {
      policy: sandboxPolicy,
      offline: true,
      now: VERIFIED_AT,
    });

    expect(report.overallGrade).toBe('invalid');
    expect(report.ledger.verifiedRecordCount).toBe(0);
    expect(report.warnings).toContain('ORIGIN_RECEIPT_INVALID');

    const badRec = report.records.find((r) => r.recordId === receipts[0]!.recordId)!;
    const goodRec = report.records.find((r) => r.recordId === receipts[1]!.recordId)!;
    expect(badRec.overallGrade).toBe('invalid');
    expect(badRec.dimensions.originReceipt.status).toBe('invalid');
    expect(badRec.warnings).toContain('ORIGIN_RECEIPT_INVALID');
    expect(goodRec.dimensions.originReceipt.status).toBe('verified');
    expect(goodRec.warnings).not.toContain('ORIGIN_RECEIPT_INVALID');
  });

  it('ignores caller-injected bitcoinBlockHeight/anchorConfirmed in Phase 1 (prevents OTS revocation bypass)', async () => {
    const release = sandboxPolicy.trustedCollectors[0]!.releases[0]!;
    const revokedPolicy: AlgorithmPolicy = {
      ...sandboxPolicy,
      trustedCollectors: [
        {
          workflowRefPrefix: sandboxPolicy.trustedCollectors[0]!.workflowRefPrefix,
          releases: [
            {
              ...release,
              status: 'revoked',
              untrustedFromBitcoinHeight: 900000,
            },
          ],
        },
      ],
    };

    // Pass untrusted bitcoinBlockHeight/anchorConfirmed via runtime escape hatch on a v0.1 snapshot with NO OTS proof
    const leakedOptions = {
      policy: revokedPolicy,
      offline: true,
      now: VERIFIED_AT,
      bitcoinBlockHeight: 850000,
      anchorConfirmed: true,
    } as unknown as Parameters<typeof verifySnapshotBundle>[1];

    const snapReport = await verifySnapshotBundle(sandboxSnapshotV01, leakedOptions);
    expect(snapReport.overallGrade).toBe('invalid');
    expect(snapReport.records[0]?.dimensions.collectorIntegrity.status).toBe('fail');
    expect(snapReport.records[0]?.dimensions.collectorIntegrity.reason).toBe('revoked_collector');

    const baseExport: SingleRecordExport = JSON.parse(
      readFileSync(
        resolve(conformanceDir, 'exports', 'PR_kwDOKMOiQ88AAAABX2a_DA.export.json'),
        'utf8',
      ),
    );
    const expReport = await verifySingleRecordExport(baseExport, leakedOptions);
    expect(expReport.overallGrade).toBe('invalid');
    expect(expReport.dimensions.collectorIntegrity.status).toBe('fail');
    expect(expReport.dimensions.collectorIntegrity.reason).toBe('revoked_collector');
  });

  it('fails closed on orphan/corrupted receipts and misnamed disk Bitcoin header files', async () => {
    // 1. Orphan forged receipt injected into snapshot.receipts
    const orphanSnapshot: SnapshotBundle = {
      ...sandboxSnapshotV01,
      schema: SCHEMA_URIS.snapshotBundleV02,
      receipts: [
        {
          schema: SCHEMA_URIS.originReceipt,
          recordId: 'PR_ORPHAN_FORGED',
          commitSha: 'a'.repeat(40),
          payload: 'forged',
          signature: 'forged',
        },
      ],
    };
    const orphanReport = await verifySnapshotBundle(orphanSnapshot, {
      policy: sandboxPolicy,
      offline: true,
      now: VERIFIED_AT,
    });
    expect(orphanReport.overallGrade).toBe('invalid');
    expect(orphanReport.warnings).toContain('ORIGIN_RECEIPT_INVALID');

    // 2. Corrupted JSON receipt file dropped into ledger/receipts/
    const dir1 = createTempDir();
    cpSync(sandboxLedgerDir, dir1, { recursive: true });
    mkdirSync(join(dir1, 'ledger', 'receipts'), { recursive: true });
    writeFileSync(join(dir1, 'ledger', 'receipts', 'PR_CORRUPT_ORPHAN.json'), '{not-json');
    const corruptDiskReport = await verifyLedgerDirectory(dir1, {
      policy: sandboxPolicy,
      offline: true,
      now: VERIFIED_AT,
    });
    expect(corruptDiskReport.overallGrade).toBe('invalid');
    expect(corruptDiskReport.warnings).toContain('ORIGIN_RECEIPT_INVALID');

    // 3. Misnamed Bitcoin block header file on disk (height 920000 stored at 999999.json)
    const dir2 = createTempDir();
    cpSync(sandboxLedgerDir, dir2, { recursive: true });
    mkdirSync(join(dir2, 'proofs', 'headers'), { recursive: true });
    writeFileSync(join(dir2, 'proofs', 'head-1.ots'), CONFIRMED_TEST_OTS_BYTES);
    writeFileSync(
      join(dir2, 'proofs', 'headers', '999999.json'),
      JSON.stringify(CONFIRMED_TEST_HEADER, null, 2),
    );
    const misnamedHeaderReport = await verifyLedgerDirectory(dir2, {
      policy: sandboxPolicy,
      offline: true,
      now: VERIFIED_AT,
    });
    expect(misnamedHeaderReport.overallGrade).toBe('invalid');
    expect(misnamedHeaderReport.records[0]?.dimensions.temporalAnchor.status).toBe('invalid');
    expect(misnamedHeaderReport.warnings).toContain('TEMPORAL_ANCHOR_INVALID');
  });
});
