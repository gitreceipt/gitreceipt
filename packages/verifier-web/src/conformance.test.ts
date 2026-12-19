import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import {
  computeHeadBundleDigest,
  createDetachedOtsFile,
  decodeHexStrict,
  SCHEMA_URIS,
  serializeOtsFile,
  type AlgorithmPolicy,
  type BitcoinBlockHeaderRecord,
  type OriginReceiptFile,
} from '@gitreceipt/protocol';
import * as verifierNode from '@gitreceipt/verifier-node';
import { describe, expect, it } from 'vitest';

import { bytesToBase64, sha256Hex } from './bytes.js';
import {
  verifyLedgerHeadBundle as verifyLedgerHeadWeb,
  verifyOriginReceipt as verifyOriginReceiptWeb,
  verifySingleRecordExport as verifySingleRecordExportWeb,
  verifySnapshotBundle as verifySnapshotBundleWeb,
  verifyTemporalAnchor as verifyTemporalAnchorWeb,
} from './index.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../..');
const FIXTURES_DIR = join(REPO_ROOT, 'fixtures/conformance');
const FIXED_CLOCK = '2026-12-19T12:00:00.000Z';

function readJson<T = any>(relPath: string): T {
  return JSON.parse(readFileSync(join(FIXTURES_DIR, relPath), 'utf8')) as T;
}

// Real difficulty-1 (nBits = 0x1d00ffff, dSHA256 <= BITCOIN_MAX_TARGET) 80-byte Bitcoin header
// whose merkleRootInternalHex equals sandbox-ledger headDigest (5d04fb9b...).
const CONFIRMED_TEST_HEIGHT = 920000;
const CONFIRMED_TEST_HEADER: BitcoinBlockHeaderRecord = {
  schema: SCHEMA_URIS.bitcoinHeader,
  height: CONFIRMED_TEST_HEIGHT,
  headerHex:
    '0000002000000000000000000000000000000000000000000000000000000000000000005d04fb9bbcff82da68365b160d1f1671617ae022df5a72c28945ce0cbf9dadee8058256bffff001d02c43d6f',
  blockHash: '000000001c15a701d55e01d0dfc4f8fbef975c0abe6a7f1e368c529eba9d4b7f',
};

function makeDualExplorerFetch(hashByExplorer: Record<string, { ok: boolean; body: string }>) {
  return async (input: string | URL): Promise<Response> => {
    const url = typeof input === 'string' ? input : input.toString();
    const match = Object.entries(hashByExplorer).find(([prefix]) => url.startsWith(prefix));
    if (match === undefined) {
      return new Response('not found', { status: 404 });
    }
    return new Response(match[1].body, { status: match[1].ok ? 200 : 503 });
  };
}

describe('differential conformance: @gitreceipt/verifier-web vs @gitreceipt/verifier-node', () => {
  const sandboxPolicy = readJson<AlgorithmPolicy>('sandbox-policy.json');
  const snapshot = readJson<any>('sandbox-ledger/ledger/snapshot-bundle.json');
  const sandboxHeadDigest = computeHeadBundleDigest(snapshot.head);
  const confirmedOtsBytes = serializeOtsFile(
    createDetachedOtsFile(decodeHexStrict(sandboxHeadDigest, 32), {
      attestations: [{ type: 'bitcoin', height: CONFIRMED_TEST_HEIGHT }],
      ops: [],
    }),
  );
  const confirmedOtsBase64 = bytesToBase64(confirmedOtsBytes);
  const pendingOtsBase64 = bytesToBase64(
    readFileSync(join(FIXTURES_DIR, 'ots/sandbox-head-1-pending.ots')),
  );

  const exportFiles = [
    'exports/PR_kwDOKMOiQ88AAAABX2a_DA.export.json',
    'exports/PR_kwDOKMOiQ88AAAABX8KnIg.export.json',
    'exports/PR_kwDOQF1KNc8AAAABX9HIgg.export.json',
  ];

  const sandboxReceipts: OriginReceiptFile[] = (
    [
      ['receipts/github-commit-pr667-rsa4096.json', 'PR_kwDOKMOiQ88AAAABX2a_DA'],
      ['receipts/github-commit-pr671-rsa4096.json', 'PR_kwDOKMOiQ88AAAABX8KnIg'],
      ['receipts/github-commit-pr220-rsa4096.json', 'PR_kwDOQF1KNc8AAAABX9HIgg'],
    ] as const
  ).map(([file, recordId]) => {
    const raw = readJson<any>(file);
    return {
      schema: SCHEMA_URIS.originReceipt,
      recordId,
      commitSha: raw.sha,
      payload: raw.verification.payload,
      signature: raw.verification.signature,
    };
  });

  const confirmedFetch = makeDualExplorerFetch({
    [`https://mempool.space/api/block-height/${CONFIRMED_TEST_HEIGHT}`]: {
      ok: true,
      body: CONFIRMED_TEST_HEADER.blockHash,
    },
    [`https://blockstream.info/api/block-height/${CONFIRMED_TEST_HEIGHT}`]: {
      ok: true,
      body: `${CONFIRMED_TEST_HEADER.blockHash}\n`,
    },
  });

  it('matches on real v0.1 sandbox snapshot (sandbox policy & default policy)', async () => {
    const nodePass = await verifierNode.verifySnapshotBundle(snapshot, {
      policy: sandboxPolicy,
      now: FIXED_CLOCK,
    });
    const webPass = await verifySnapshotBundleWeb(snapshot, {
      policy: sandboxPolicy,
      now: FIXED_CLOCK,
    });
    expect(webPass).toEqual(nodePass);
    expect(webPass.overallGrade).toBe('partial');

    const nodeReject = await verifierNode.verifySnapshotBundle(snapshot, { now: FIXED_CLOCK });
    const webReject = await verifySnapshotBundleWeb(snapshot, { now: FIXED_CLOCK });
    expect(webReject).toEqual(nodeReject);
    expect(webReject.overallGrade).toBe('invalid');
  });

  it('matches on v0.2 snapshot with pending OTS + all 3 real RSA-4096 web-flow receipts', async () => {
    const v02Pending = {
      ...snapshot,
      schema: SCHEMA_URIS.snapshotBundleV02,
      proofs: {
        heads: [{ headSeq: 1, headDigest: sandboxHeadDigest, otsBase64: pendingOtsBase64 }],
        headers: [],
      },
      receipts: sandboxReceipts,
    };

    const nodeReport = await verifierNode.verifySnapshotBundle(v02Pending, {
      policy: sandboxPolicy,
      now: FIXED_CLOCK,
    });
    const webReport = await verifySnapshotBundleWeb(v02Pending, {
      policy: sandboxPolicy,
      now: FIXED_CLOCK,
    });
    expect(webReport).toEqual(nodeReport);
    expect(webReport.overallGrade).toBe('partial');
    expect(webReport.warnings).toContain('ANCHOR_PENDING');
    expect(webReport.records.every((r) => r.dimensions.originReceipt.status === 'verified')).toBe(
      true,
    );
  });

  it('matches on v0.2 snapshot with confirmed Bitcoin anchor (online verified, offline partial, conflicting explorer invalid)', async () => {
    const v02Confirmed = {
      ...snapshot,
      schema: SCHEMA_URIS.snapshotBundleV02,
      proofs: {
        heads: [
          {
            headSeq: 1,
            headDigest: sandboxHeadDigest,
            otsBase64: confirmedOtsBase64,
            status: 'confirmed',
            bitcoinBlockHeight: CONFIRMED_TEST_HEIGHT,
          },
        ],
        headers: [CONFIRMED_TEST_HEADER],
      },
      receipts: sandboxReceipts,
    };

    // Online >=2 agreeing explorers => overallGrade 'verified', headAnchored true
    const nodeOnline = await verifierNode.verifySnapshotBundle(v02Confirmed, {
      policy: sandboxPolicy,
      fetch: confirmedFetch,
      now: FIXED_CLOCK,
    });
    const webOnline = await verifySnapshotBundleWeb(v02Confirmed, {
      policy: sandboxPolicy,
      fetch: confirmedFetch,
      now: FIXED_CLOCK,
    });
    expect(webOnline).toEqual(nodeOnline);
    expect(webOnline.overallGrade).toBe('verified');
    expect(webOnline.ledger.headAnchored).toBe(true);
    expect(webOnline.warnings).toEqual([]);

    // Offline => overallGrade 'partial', confirmed_offline, ANCHOR_OFFLINE_POW_ONLY
    const nodeOffline = await verifierNode.verifySnapshotBundle(v02Confirmed, {
      policy: sandboxPolicy,
      offline: true,
      now: FIXED_CLOCK,
    });
    const webOffline = await verifySnapshotBundleWeb(v02Confirmed, {
      policy: sandboxPolicy,
      offline: true,
      now: FIXED_CLOCK,
    });
    expect(webOffline).toEqual(nodeOffline);
    expect(webOffline.overallGrade).toBe('partial');
    expect(webOffline.ledger.headAnchored).toBe(false);
    expect(webOffline.warnings).toContain('ANCHOR_OFFLINE_POW_ONLY');

    // Conflicting explorer => overallGrade 'invalid', TEMPORAL_ANCHOR_INVALID
    const conflictFetch = makeDualExplorerFetch({
      [`https://mempool.space/api/block-height/${CONFIRMED_TEST_HEIGHT}`]: {
        ok: true,
        body: CONFIRMED_TEST_HEADER.blockHash,
      },
      [`https://blockstream.info/api/block-height/${CONFIRMED_TEST_HEIGHT}`]: {
        ok: true,
        body: 'f'.repeat(64),
      },
    });
    const nodeConflict = await verifierNode.verifySnapshotBundle(v02Confirmed, {
      policy: sandboxPolicy,
      fetch: conflictFetch,
      now: FIXED_CLOCK,
    });
    const webConflict = await verifySnapshotBundleWeb(v02Confirmed, {
      policy: sandboxPolicy,
      fetch: conflictFetch,
      now: FIXED_CLOCK,
    });
    expect(webConflict).toEqual(nodeConflict);
    expect(webConflict.overallGrade).toBe('invalid');
    expect(webConflict.warnings).toContain('TEMPORAL_ANCHOR_INVALID');
  });

  it('matches on time-aware collector revocation & algorithm sunset (online pass vs offline reject)', async () => {
    const v02Confirmed = {
      ...snapshot,
      schema: SCHEMA_URIS.snapshotBundleV02,
      proofs: {
        heads: [{ headSeq: 1, headDigest: sandboxHeadDigest, otsBase64: confirmedOtsBase64 }],
        headers: [CONFIRMED_TEST_HEADER],
      },
      receipts: sandboxReceipts,
    };

    const revokedPolicy: AlgorithmPolicy = {
      ...sandboxPolicy,
      trustedCollectors: [
        {
          workflowRefPrefix: sandboxPolicy.trustedCollectors[0]!.workflowRefPrefix,
          releases: [
            {
              ...sandboxPolicy.trustedCollectors[0]!.releases[0]!,
              status: 'revoked',
              untrustedFromBitcoinHeight: CONFIRMED_TEST_HEIGHT + 1,
            },
          ],
        },
      ],
    };

    // Online-confirmed before revocation -> verified + COLLECTOR_REVOKED_BUT_ANCHORED_EARLIER
    const nodeRevokedOnline = await verifierNode.verifySnapshotBundle(v02Confirmed, {
      policy: revokedPolicy,
      fetch: confirmedFetch,
      now: FIXED_CLOCK,
    });
    const webRevokedOnline = await verifySnapshotBundleWeb(v02Confirmed, {
      policy: revokedPolicy,
      fetch: confirmedFetch,
      now: FIXED_CLOCK,
    });
    expect(webRevokedOnline).toEqual(nodeRevokedOnline);
    expect(webRevokedOnline.overallGrade).toBe('verified');
    expect(webRevokedOnline.warnings).toContain('COLLECTOR_REVOKED_BUT_ANCHORED_EARLIER');

    // Offline PoW-only MUST NOT bypass revocation -> invalid
    const nodeRevokedOffline = await verifierNode.verifySnapshotBundle(v02Confirmed, {
      policy: revokedPolicy,
      offline: true,
      now: FIXED_CLOCK,
    });
    const webRevokedOffline = await verifySnapshotBundleWeb(v02Confirmed, {
      policy: revokedPolicy,
      offline: true,
      now: FIXED_CLOCK,
    });
    expect(webRevokedOffline).toEqual(nodeRevokedOffline);
    expect(webRevokedOffline.overallGrade).toBe('invalid');

    // Caller-supplied bitcoinBlockHeight/anchorConfirmed MUST NOT bypass revoked collector on unanchored snapshot
    const bypassAttempt = await verifySnapshotBundleWeb(snapshot, {
      policy: revokedPolicy,
      offline: true,
      bitcoinBlockHeight: CONFIRMED_TEST_HEIGHT,
      anchorConfirmed: true,
      now: FIXED_CLOCK,
    } as any);
    expect(bypassAttempt.overallGrade).toBe('invalid');
    expect(bypassAttempt.ledger.headStatus).toBe('invalid_signature');
    expect(bypassAttempt).toEqual(
      await verifierNode.verifySnapshotBundle(snapshot, {
        policy: revokedPolicy,
        offline: true,
        bitcoinBlockHeight: CONFIRMED_TEST_HEIGHT,
        anchorConfirmed: true,
        now: FIXED_CLOCK,
      } as any),
    );

    // Orphan forged receipt in snapshot.receipts MUST fail closed identically to verifier-node
    const orphanReceiptSnapshot = {
      ...v02Confirmed,
      receipts: [
        ...sandboxReceipts,
        {
          schema: SCHEMA_URIS.originReceipt,
          recordId: 'PR_ORPHAN_FORGED',
          commitSha: 'a'.repeat(40),
          payload: 'forged payload',
          signature: '-----BEGIN PGP SIGNATURE-----\nforged\n-----END PGP SIGNATURE-----\n',
        },
      ],
    };
    const orphanReport = await verifySnapshotBundleWeb(orphanReceiptSnapshot, {
      policy: sandboxPolicy,
      fetch: confirmedFetch,
      now: FIXED_CLOCK,
    });
    expect(orphanReport.overallGrade).toBe('invalid');
    expect(orphanReport.warnings).toContain('ORIGIN_RECEIPT_INVALID');
    expect(orphanReport).toEqual(
      await verifierNode.verifySnapshotBundle(orphanReceiptSnapshot, {
        policy: sandboxPolicy,
        fetch: confirmedFetch,
        now: FIXED_CLOCK,
      }),
    );

    // Algorithm sunset before height -> historical_valid online, invalid offline
    const sunsetPolicy: AlgorithmPolicy = {
      ...sandboxPolicy,
      signatures: {
        ...sandboxPolicy.signatures,
        'ecdsa-p256-sha256': {
          status: 'deprecated',
          sunsetBitcoinHeight: CONFIRMED_TEST_HEIGHT + 1,
          replacement: ['ml-dsa-65'],
        },
      },
    };
    const nodeSunsetOnline = await verifierNode.verifySnapshotBundle(v02Confirmed, {
      policy: sunsetPolicy,
      fetch: confirmedFetch,
      now: FIXED_CLOCK,
    });
    const webSunsetOnline = await verifySnapshotBundleWeb(v02Confirmed, {
      policy: sunsetPolicy,
      fetch: confirmedFetch,
      now: FIXED_CLOCK,
    });
    expect(webSunsetOnline).toEqual(nodeSunsetOnline);
    expect(webSunsetOnline.overallGrade).toBe('historical_valid');

    const nodeSunsetOffline = await verifierNode.verifySnapshotBundle(v02Confirmed, {
      policy: sunsetPolicy,
      offline: true,
      now: FIXED_CLOCK,
    });
    const webSunsetOffline = await verifySnapshotBundleWeb(v02Confirmed, {
      policy: sunsetPolicy,
      offline: true,
      now: FIXED_CLOCK,
    });
    expect(webSunsetOffline).toEqual(nodeSunsetOffline);
    expect(webSunsetOffline.overallGrade).toBe('invalid');
  });

  it('matches on all 3 real single-record exports (v0.1 and v0.2 with confirmed OTS + receipt)', async () => {
    for (let i = 0; i < exportFiles.length; i += 1) {
      const file = exportFiles[i]!;
      const exp = readJson<any>(file);

      // v0.1
      const nodeV01 = await verifierNode.verifySingleRecordExport(exp, {
        policy: sandboxPolicy,
        now: FIXED_CLOCK,
      });
      const webV01 = await verifySingleRecordExportWeb(exp, {
        policy: sandboxPolicy,
        now: FIXED_CLOCK,
      });
      expect(webV01, `v0.1 ${file}`).toEqual(nodeV01);

      // v0.2 with confirmed OTS + receipt
      const receipt = sandboxReceipts.find((r) => r.recordId === exp.record.recordId)!;
      const v02Exp = {
        ...exp,
        schema: SCHEMA_URIS.singleRecordExportV02,
        headProof: {
          headSeq: 1,
          headDigest: sandboxHeadDigest,
          otsBase64: confirmedOtsBase64,
        },
        blockHeader: CONFIRMED_TEST_HEADER,
        receipt,
      };
      const nodeV02 = await verifierNode.verifySingleRecordExport(v02Exp, {
        policy: sandboxPolicy,
        fetch: confirmedFetch,
        now: FIXED_CLOCK,
      });
      const webV02 = await verifySingleRecordExportWeb(v02Exp, {
        policy: sandboxPolicy,
        fetch: confirmedFetch,
        now: FIXED_CLOCK,
      });
      expect(webV02, `v0.2 ${file}`).toEqual(nodeV02);
      expect(webV02.overallGrade).toBe('verified');
      expect(webV02.dimensions.originReceipt.status).toBe('verified');
    }
  });

  it('matches on all tampered snapshot, OTS, receipt, and export variants', async () => {
    // 1. Tampered manifest
    const badManifest = structuredClone(snapshot);
    badManifest.manifest.contributor.login = 'evil-user';
    expect(
      await verifySnapshotBundleWeb(badManifest, { policy: sandboxPolicy, now: FIXED_CLOCK }),
    ).toEqual(
      await verifierNode.verifySnapshotBundle(badManifest, {
        policy: sandboxPolicy,
        now: FIXED_CLOCK,
      }),
    );

    // 2. Tampered proof index
    const badIndex = structuredClone(snapshot);
    badIndex.index[0].starsAtCapture += 1;
    expect(
      await verifySnapshotBundleWeb(badIndex, { policy: sandboxPolicy, now: FIXED_CLOCK }),
    ).toEqual(
      await verifierNode.verifySnapshotBundle(badIndex, {
        policy: sandboxPolicy,
        now: FIXED_CLOCK,
      }),
    );

    // 3. Tampered record statement
    const badRecord = structuredClone(snapshot);
    badRecord.records[0].statement.predicate.pullRequest.title = 'TAMPERED';
    expect(
      await verifySnapshotBundleWeb(badRecord, { policy: sandboxPolicy, now: FIXED_CLOCK }),
    ).toEqual(
      await verifierNode.verifySnapshotBundle(badRecord, {
        policy: sandboxPolicy,
        now: FIXED_CLOCK,
      }),
    );

    // 4. Tampered leaves.json
    const badLeaves = structuredClone(snapshot);
    badLeaves.leaves.leaves[0].leafDigest = '0'.repeat(64);
    expect(
      await verifySnapshotBundleWeb(badLeaves, { policy: sandboxPolicy, now: FIXED_CLOCK }),
    ).toEqual(
      await verifierNode.verifySnapshotBundle(badLeaves, {
        policy: sandboxPolicy,
        now: FIXED_CLOCK,
      }),
    );

    // 5. Injected untrusted trustedRoot rejected identically
    const injected = { ...snapshot, trustedRoot: { evil: true } };
    expect(
      await verifySnapshotBundleWeb(injected, { policy: sandboxPolicy, now: FIXED_CLOCK }),
    ).toEqual(
      await verifierNode.verifySnapshotBundle(injected, {
        policy: sandboxPolicy,
        now: FIXED_CLOCK,
      }),
    );

    // 6. Tampered receipt on 1 of 3 records (verifies per-record warning isolation matches!)
    const badOneReceipt = {
      ...snapshot,
      schema: SCHEMA_URIS.snapshotBundleV02,
      proofs: {
        heads: [{ headSeq: 1, headDigest: sandboxHeadDigest, otsBase64: confirmedOtsBase64 }],
        headers: [CONFIRMED_TEST_HEADER],
      },
      receipts: sandboxReceipts.map((r, idx) =>
        idx === 0 ? { ...r, payload: `${r.payload}tampered` } : r,
      ),
    };
    expect(
      await verifySnapshotBundleWeb(badOneReceipt, {
        policy: sandboxPolicy,
        fetch: confirmedFetch,
        now: FIXED_CLOCK,
      }),
    ).toEqual(
      await verifierNode.verifySnapshotBundle(badOneReceipt, {
        policy: sandboxPolicy,
        fetch: confirmedFetch,
        now: FIXED_CLOCK,
      }),
    );

    // 7. Duplicate receipt for same record
    const dupReceipt = {
      ...snapshot,
      schema: SCHEMA_URIS.snapshotBundleV02,
      receipts: [sandboxReceipts[0]!, sandboxReceipts[0]!],
    };
    expect(
      await verifySnapshotBundleWeb(dupReceipt, { policy: sandboxPolicy, now: FIXED_CLOCK }),
    ).toEqual(
      await verifierNode.verifySnapshotBundle(dupReceipt, {
        policy: sandboxPolicy,
        now: FIXED_CLOCK,
      }),
    );

    // 8. Tampered OTS proof header PoW
    const badPow = {
      ...snapshot,
      schema: SCHEMA_URIS.snapshotBundleV02,
      proofs: {
        heads: [{ headSeq: 1, headDigest: sandboxHeadDigest, otsBase64: confirmedOtsBase64 }],
        headers: [
          {
            ...CONFIRMED_TEST_HEADER,
            headerHex: `${CONFIRMED_TEST_HEADER.headerHex.slice(0, 158)}00`,
          },
        ],
      },
    };
    expect(
      await verifySnapshotBundleWeb(badPow, { policy: sandboxPolicy, offline: true, now: FIXED_CLOCK }),
    ).toEqual(
      await verifierNode.verifySnapshotBundle(badPow, {
        policy: sandboxPolicy,
        offline: true,
        now: FIXED_CLOCK,
      }),
    );

    // 9. Tampered single-record export Merkle path + head parity
    const exp = readJson<any>(exportFiles[0]!);
    const badPath = structuredClone(exp);
    badPath.merklePath[0] = 'f'.repeat(64);
    expect(
      await verifySingleRecordExportWeb(badPath, { policy: sandboxPolicy, now: FIXED_CLOCK }),
    ).toEqual(
      await verifierNode.verifySingleRecordExport(badPath, {
        policy: sandboxPolicy,
        now: FIXED_CLOCK,
      }),
    );

    const headEnv = readJson<any>('sandbox-ledger/ledger/head.json');
    expect(
      await verifyLedgerHeadWeb(headEnv, { policy: sandboxPolicy, now: FIXED_CLOCK }),
    ).toEqual(
      verifierNode.verifyLedgerHeadBundle(headEnv, { policy: sandboxPolicy, now: FIXED_CLOCK }),
    );

    // 10. Ambiguous Sigstore v0.3 bundles rejected identically by both verifiers
    const twoSigHead = structuredClone(headEnv);
    twoSigHead.bundle.dsseEnvelope.signatures.push(
      structuredClone(twoSigHead.bundle.dsseEnvelope.signatures[0]),
    );
    expect((await verifyLedgerHeadWeb(twoSigHead, { policy: sandboxPolicy })).ok).toBe(false);
    expect(verifierNode.verifyLedgerHeadBundle(twoSigHead, { policy: sandboxPolicy }).ok).toBe(
      false,
    );

    const dualContentHead = structuredClone(headEnv);
    dualContentHead.bundle.messageSignature = {
      messageDigest: { algorithm: 'SHA2_256', digest: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' },
      signature: 'AAAA',
    };
    expect((await verifyLedgerHeadWeb(dualContentHead, { policy: sandboxPolicy })).ok).toBe(false);
    expect(
      verifierNode.verifyLedgerHeadBundle(dualContentHead, { policy: sandboxPolicy }).ok,
    ).toBe(false);

    const dualVmHead = structuredClone(headEnv);
    dualVmHead.bundle.verificationMaterial.publicKey = { hint: 'ambiguous' };
    expect((await verifyLedgerHeadWeb(dualVmHead, { policy: sandboxPolicy })).ok).toBe(false);
    expect(verifierNode.verifyLedgerHeadBundle(dualVmHead, { policy: sandboxPolicy }).ok).toBe(
      false,
    );
  });

  it('matches directly on real mainnet block #358391 OTS & legacy RSA-2048 origin receipt', async () => {
    const helloDigest = sha256Hex(readFileSync(join(FIXTURES_DIR, 'ots/hello-world.txt')));
    const helloOts = new Uint8Array(readFileSync(join(FIXTURES_DIR, 'ots/hello-world.txt.ots')));
    const rawHeader358391 = readJson<any>('ots/bitcoin-header-358391.json');
    const header358391: BitcoinBlockHeaderRecord = {
      height: rawHeader358391.height,
      headerHex: rawHeader358391.headerHex,
      blockHash: rawHeader358391.blockHash,
    };
    const mainnetFetch = makeDualExplorerFetch({
      'https://mempool.space/api/block-height/358391': { ok: true, body: header358391.blockHash },
      'https://blockstream.info/api/block-height/358391': { ok: true, body: header358391.blockHash },
    });

    expect(
      await verifyTemporalAnchorWeb({
        headDigest: helloDigest,
        otsBytes: helloOts,
        headers: [header358391],
        options: { fetch: mainnetFetch },
      }),
    ).toEqual(
      await verifierNode.verifyTemporalAnchor({
        headDigest: helloDigest,
        otsBytes: helloOts,
        headers: [header358391],
        options: { fetch: mainnetFetch },
      }),
    );

    const legacy = readJson<any>('receipts/github-commit-cli-legacy-rsa2048.json');
    const legacyReceipt: OriginReceiptFile = {
      schema: SCHEMA_URIS.originReceipt,
      recordId: 'PR_legacy',
      commitSha: legacy.sha,
      payload: legacy.verification.payload,
      signature: legacy.verification.signature,
    };
    expect(
      await verifyOriginReceiptWeb({
        receipt: legacyReceipt,
        recordId: 'PR_legacy',
        expectedMergeCommitSha: legacy.sha,
      }),
    ).toEqual(
      await verifierNode.verifyOriginReceipt({
        receipt: legacyReceipt,
        recordId: 'PR_legacy',
        expectedMergeCommitSha: legacy.sha,
      }),
    );
  });
});
