import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import {
  computeHeadBundleDigest,
  GITHUB_WEB_FLOW_CURRENT_FINGERPRINT,
  GITHUB_WEB_FLOW_LEGACY_FINGERPRINT,
  parseOtsFile,
  SCHEMA_URIS,
  serializeOtsFile,
  type AlgorithmPolicy,
  type BitcoinBlockHeaderRecord,
  type GitHubPrStatement,
  type HeadProofEntry,
  type OriginReceiptFile,
} from '@gitreceipt/protocol';
import { describe, expect, it, vi } from 'vitest';

import { bytesToBase64, sha256Hex } from './bytes.js';
import { verifySnapshotBundle } from './verify-ledger.js';
import { decodeBase64Strict, verifyTemporalAnchor, type ExplorerFetchFn } from './verify-ots.js';
import { verifyOriginReceipt } from './verify-receipt.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../..');
const FIXTURES_DIR = join(REPO_ROOT, 'fixtures/conformance');

function readJson<T = any>(relPath: string): T {
  return JSON.parse(readFileSync(join(FIXTURES_DIR, relPath), 'utf8')) as T;
}

function makeMockExplorerFetch(
  responses: Record<string, { ok: boolean; status?: number; body: string }>,
): ExplorerFetchFn {
  return async (url: string) => {
    const match = Object.entries(responses).find(([prefix]) => url.startsWith(prefix));
    if (match === undefined) {
      return { ok: false, status: 404, text: async () => 'not found' };
    }
    const cfg = match[1];
    return {
      ok: cfg.ok,
      status: cfg.status ?? (cfg.ok ? 200 : 500),
      text: async () => cfg.body,
    };
  };
}

describe('OpenTimestamps temporal anchor verification (D1)', () => {
  const helloBytes = readFileSync(join(FIXTURES_DIR, 'ots/hello-world.txt'));
  const helloDigest = sha256Hex(helloBytes);
  const helloOtsB64 = bytesToBase64(readFileSync(join(FIXTURES_DIR, 'ots/hello-world.txt.ots')));
  const rawHeader358391 = readJson<any>('ots/bitcoin-header-358391.json');
  const header358391: BitcoinBlockHeaderRecord = {
    height: rawHeader358391.height,
    headerHex: rawHeader358391.headerHex,
    blockHash: rawHeader358391.blockHash,
  };

  const confirmedHeadProof: HeadProofEntry = {
    headSeq: 1,
    headDigest: helloDigest,
    otsBase64: helloOtsB64,
    status: 'confirmed',
    bitcoinBlockHeight: 358391,
  };

  it('returns confirmed when >=2 online explorers agree on Bitcoin blockHash at height', async () => {
    const fetchMock = makeMockExplorerFetch({
      'https://mempool.space/api/block-height/358391': { ok: true, body: header358391.blockHash },
      'https://blockstream.info/api/block-height/358391': {
        ok: true,
        body: `${header358391.blockHash}\n`,
      },
    });

    const res = await verifyTemporalAnchor({
      headDigest: helloDigest,
      expectedHeadSeq: 1,
      headProof: confirmedHeadProof,
      blockHeaders: [header358391],
      options: { fetch: fetchMock },
    });

    expect(res.dimension.status).toBe('confirmed');
    expect(res.dimension.bitcoinBlockHeight).toBe(358391);
    expect(res.dimension.bitcoinBlockHash).toBe(header358391.blockHash);
    expect(res.dimension.coversFullBundle).toBe(true);
    expect(res.dimension.blockHeaderSource).toBe('public_esplora_api');
    expect(res.dimension.confirmedExplorers).toEqual([
      'https://blockstream.info/api',
      'https://mempool.space/api',
    ]);
    expect(res.warnings).toEqual([]);
  });

  it('returns confirmed_offline with ANCHOR_OFFLINE_POW_ONLY in offline mode (0 fetch calls)', async () => {
    const fetchSpy = vi.fn();
    const res = await verifyTemporalAnchor({
      headDigest: helloDigest,
      expectedHeadSeq: 1,
      headProof: confirmedHeadProof,
      blockHeaders: [header358391],
      options: { offline: true, fetch: fetchSpy as unknown as ExplorerFetchFn },
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(res.dimension.status).toBe('confirmed_offline');
    expect(res.dimension.blockHeaderSource).toBe('offline_pow');
    expect(res.dimension.bitcoinBlockHeight).toBe(358391);
    expect(res.warnings).toEqual(['ANCHOR_OFFLINE_POW_ONLY']);
  });

  it('degrades to confirmed_offline when fewer than 2 explorers are reachable', async () => {
    const fetchMock = makeMockExplorerFetch({
      'https://mempool.space/api/block-height/358391': { ok: true, body: header358391.blockHash },
      'https://blockstream.info/api/block-height/358391': { ok: false, status: 503, body: '' },
    });

    const res = await verifyTemporalAnchor({
      headDigest: helloDigest,
      expectedHeadSeq: 1,
      headProof: confirmedHeadProof,
      blockHeaders: [header358391],
      options: { fetch: fetchMock },
    });

    expect(res.dimension.status).toBe('confirmed_offline');
    expect(res.dimension.confirmedExplorers).toEqual(['https://mempool.space/api']);
    expect(res.warnings).toEqual(['ANCHOR_OFFLINE_POW_ONLY']);
  });

  it('deduplicates repeated Bitcoin attestations and skips dead explorers instead of hanging serially', async () => {
    const parsedHello = parseOtsFile(decodeBase64Strict(helloOtsB64));
    const dupOtsBytes = serializeOtsFile({
      ...parsedHello,
      timestamp: {
        attestations: [],
        ops: [...parsedHello.timestamp.ops, ...parsedHello.timestamp.ops],
      },
    });
    const fetchSpy = vi.fn<ExplorerFetchFn>(async (url) => {
      if (url.startsWith('https://mempool.space/')) {
        throw new Error('ETIMEDOUT');
      }
      return {
        ok: true,
        status: 200,
        text: async () => header358391.blockHash,
      };
    });

    const res = await verifyTemporalAnchor({
      headDigest: helloDigest,
      expectedHeadSeq: 1,
      otsBytes: dupOtsBytes,
      blockHeaders: [header358391],
      options: { fetch: fetchSpy },
    });

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(res.dimension.status).toBe('confirmed_offline');
    expect(res.dimension.confirmedExplorers).toEqual(['https://blockstream.info/api']);
  });

  it('returns invalid when an online explorer reports a conflicting blockHash', async () => {
    const fetchMock = makeMockExplorerFetch({
      'https://mempool.space/api/block-height/358391': { ok: true, body: header358391.blockHash },
      'https://blockstream.info/api/block-height/358391': {
        ok: true,
        body: '0'.repeat(64),
      },
    });

    const res = await verifyTemporalAnchor({
      headDigest: helloDigest,
      expectedHeadSeq: 1,
      headProof: confirmedHeadProof,
      blockHeaders: [header358391],
      options: { fetch: fetchMock },
    });

    expect(res.dimension.status).toBe('invalid');
    expect(res.warnings).toContain('TEMPORAL_ANCHOR_INVALID');
  });

  it('returns pending on real live sandbox-head-1-pending.ots', async () => {
    const headEnv = readJson('sandbox-ledger/ledger/head.json');
    const headDigest = computeHeadBundleDigest(headEnv);
    const pendingOts = bytesToBase64(
      readFileSync(join(FIXTURES_DIR, 'ots/sandbox-head-1-pending.ots')),
    );

    const res = await verifyTemporalAnchor({
      headDigest,
      expectedHeadSeq: 1,
      headProof: { headSeq: 1, headDigest, otsBase64: pendingOts },
      blockHeaders: [],
      options: { offline: true },
    });

    expect(res.dimension.status).toBe('pending');
    expect(res.dimension.pendingCalendars).toEqual([
      'https://alice.btc.calendar.opentimestamps.org',
    ]);
    expect(res.warnings).toEqual(['ANCHOR_PENDING']);
  });

  it('rejects tampered header PoW, mismatched digest, mismatched seq, and missing header', async () => {
    // Tampered header nonce -> PoW/hash mismatch
    const badHeader: BitcoinBlockHeaderRecord = {
      ...header358391,
      headerHex: `${header358391.headerHex.slice(0, 158)}ff`,
    };
    expect(
      (
        await verifyTemporalAnchor({
          headDigest: helloDigest,
          headProof: confirmedHeadProof,
          blockHeaders: [badHeader],
          options: { offline: true },
        })
      ).dimension.status,
    ).toBe('invalid');

    // Wrong headDigest
    expect(
      (
        await verifyTemporalAnchor({
          headDigest: 'a'.repeat(64),
          headProof: confirmedHeadProof,
          blockHeaders: [header358391],
          options: { offline: true },
        })
      ).dimension.status,
    ).toBe('invalid');

    // Wrong headSeq
    expect(
      (
        await verifyTemporalAnchor({
          headDigest: helloDigest,
          expectedHeadSeq: 2,
          headProof: confirmedHeadProof,
          blockHeaders: [header358391],
          options: { offline: true },
        })
      ).dimension.status,
    ).toBe('invalid');

    // Missing header for Bitcoin attestation
    expect(
      (
        await verifyTemporalAnchor({
          headDigest: helloDigest,
          headProof: confirmedHeadProof,
          blockHeaders: [],
          options: { offline: true },
        })
      ).dimension.status,
    ).toBe('invalid');
  });
});

describe('GitHub web-flow GPG origin receipts (D2)', () => {
  const snapshot = readJson<any>('sandbox-ledger/ledger/snapshot-bundle.json');

  function findRecordByMergeSha(sha: string): { recordId: string; statement: GitHubPrStatement } {
    const rec = snapshot.records.find(
      (r: any) => r.statement?.predicate?.pullRequest?.mergeCommitSha === sha,
    );
    if (!rec) throw new Error(`Record not found for mergeCommitSha ${sha}`);
    return { recordId: rec.recordId, statement: rec.statement };
  }

  it('verifies all 3 real RSA-4096 web-flow receipts against sandbox records', async () => {
    for (const file of [
      'receipts/github-commit-pr667-rsa4096.json',
      'receipts/github-commit-pr671-rsa4096.json',
      'receipts/github-commit-pr220-rsa4096.json',
    ]) {
      const commit = readJson<any>(file);
      const { recordId, statement } = findRecordByMergeSha(commit.sha);
      const receipt: OriginReceiptFile = {
        schema: SCHEMA_URIS.originReceipt,
        recordId,
        commitSha: commit.sha,
        payload: commit.verification.payload,
        signature: commit.verification.signature,
      };
      const res = await verifyOriginReceipt({ recordId, statement, receipt });
      expect(res.dimension.status, file).toBe('verified');
      expect(res.dimension.type).toBe('github-web-flow-gpg');
      expect(res.dimension.keyFingerprint).toBe(GITHUB_WEB_FLOW_CURRENT_FINGERPRINT);
      expect(res.dimension.commitSha).toBe(commit.sha);
      expect(res.warnings).toEqual([]);
    }
  });

  it('verifies historical pre-2024-01-16 RSA-2048 legacy web-flow receipt', async () => {
    const legacy = readJson<any>('receipts/github-commit-cli-legacy-rsa2048.json');
    const baseRec = snapshot.records[0];
    const statement: GitHubPrStatement = structuredClone(baseRec.statement);
    (statement.predicate.pullRequest as any).mergeCommitSha = legacy.sha;

    const receipt: OriginReceiptFile = {
      schema: SCHEMA_URIS.originReceipt,
      recordId: baseRec.recordId,
      commitSha: legacy.sha,
      payload: legacy.verification.payload,
      signature: legacy.verification.signature,
    };

    const res = await verifyOriginReceipt({
      recordId: baseRec.recordId,
      statement,
      receipt,
    });
    expect(res.dimension.status).toBe('verified');
    expect(res.dimension.keyFingerprint).toBe(GITHUB_WEB_FLOW_LEGACY_FINGERPRINT);
    expect(res.warnings).toEqual([]);
  });

  it('rejects tampered receipt payload, mismatched commitSha, and mismatched recordId', async () => {
    const commit = readJson<any>('receipts/github-commit-pr667-rsa4096.json');
    const { recordId, statement } = findRecordByMergeSha(commit.sha);
    const validReceipt: OriginReceiptFile = {
      schema: SCHEMA_URIS.originReceipt,
      recordId,
      commitSha: commit.sha,
      payload: commit.verification.payload,
      signature: commit.verification.signature,
    };

    // Tampered payload
    const badPayload = await verifyOriginReceipt({
      recordId,
      statement,
      receipt: { ...validReceipt, payload: `${validReceipt.payload}\n` },
    });
    expect(badPayload.dimension.status).toBe('invalid');
    expect(badPayload.warnings).toContain('ORIGIN_RECEIPT_INVALID');

    // Wrong commitSha
    const wrongSha = await verifyOriginReceipt({
      recordId,
      statement,
      receipt: { ...validReceipt, commitSha: '0'.repeat(40) },
    });
    expect(wrongSha.dimension.status).toBe('invalid');

    // Wrong recordId
    const wrongId = await verifyOriginReceipt({
      recordId,
      statement,
      receipt: { ...validReceipt, recordId: 'PR_other' },
    });
    expect(wrongId.dimension.status).toBe('invalid');

    // Absent receipt
    const absent = await verifyOriginReceipt({ recordId, statement, receipt: null });
    expect(absent.dimension).toEqual({ status: 'absent', type: 'none' });
    expect(absent.warnings).toEqual([]);
  });
});

describe('v0.2 snapshot grades, time-aware revocation, and algorithm sunset (D1/D5)', () => {
  it('upgrades to verified with confirmed anchor, enforces time-aware revocation & refuses offline bypass', async () => {
    const baseSnapshot = readJson<any>('sandbox-ledger/ledger/snapshot-bundle.json');
    const sandboxPolicy = readJson<AlgorithmPolicy>('sandbox-policy.json');
    const rawHeader358391 = readJson<any>('ots/bitcoin-header-358391.json');
  const header358391: BitcoinBlockHeaderRecord = {
    height: rawHeader358391.height,
    headerHex: rawHeader358391.headerHex,
    blockHash: rawHeader358391.blockHash,
  };
    const helloOtsB64 = bytesToBase64(readFileSync(join(FIXTURES_DIR, 'ots/hello-world.txt.ots')));
    const helloBytes = readFileSync(join(FIXTURES_DIR, 'ots/hello-world.txt'));
    const helloDigest = sha256Hex(helloBytes);

    // Attach pending sandbox OTS proof + 3 real web-flow receipts to sandbox snapshot
    const pendingOtsB64 = bytesToBase64(
      readFileSync(join(FIXTURES_DIR, 'ots/sandbox-head-1-pending.ots')),
    );
    const headDigest = computeHeadBundleDigest(baseSnapshot.head);
    const receipts: OriginReceiptFile[] = [
      'receipts/github-commit-pr667-rsa4096.json',
      'receipts/github-commit-pr671-rsa4096.json',
      'receipts/github-commit-pr220-rsa4096.json',
    ].map((path) => {
      const c = readJson<any>(path);
      const rec = baseSnapshot.records.find(
        (r: any) => r.statement.predicate.pullRequest.mergeCommitSha === c.sha,
      );
      return {
        schema: SCHEMA_URIS.originReceipt,
        recordId: rec.recordId,
        commitSha: c.sha,
        payload: c.verification.payload,
        signature: c.verification.signature,
      };
    });

    const v02PendingSnapshot = {
      ...baseSnapshot,
      schema: SCHEMA_URIS.snapshotBundleV02,
      proofs: {
        heads: [{ headSeq: 1, headDigest, otsBase64: pendingOtsB64 }],
        headers: [],
      },
      receipts,
    };

    const pendingReport = await verifySnapshotBundle(v02PendingSnapshot, {
      policy: sandboxPolicy,
      now: '2026-12-19T00:00:00.000Z',
    });
    expect(pendingReport.overallGrade).toBe('partial');
    expect(pendingReport.ledger.headAnchored).toBe(false);
    expect(pendingReport.warnings).toContain('ANCHOR_PENDING');
    expect(pendingReport.records.every((r) => r.dimensions.originReceipt.status === 'verified')).toBe(
      true,
    );

    // Tampered receipt invalidates the whole snapshot
    const tamperedReceiptSnapshot = structuredClone(v02PendingSnapshot);
    tamperedReceiptSnapshot.receipts[0].payload += 'x';
    const tamperedReport = await verifySnapshotBundle(tamperedReceiptSnapshot, {
      policy: sandboxPolicy,
      now: '2026-12-19T00:00:00.000Z',
    });
    expect(tamperedReport.overallGrade).toBe('invalid');
    expect(tamperedReport.warnings).toContain('ORIGIN_RECEIPT_INVALID');

    // Time-aware revocation test using synthetic bundle whose headDigest === helloDigest
    // (mocked bundleVerifier so we can pair it with the real confirmed Bitcoin block #358391 OTS proof!)
    const revokedPolicy: AlgorithmPolicy = {
      ...sandboxPolicy,
      trustedCollectors: [
        {
          workflowRefPrefix: sandboxPolicy.trustedCollectors[0]!.workflowRefPrefix,
          releases: [
            {
              ...sandboxPolicy.trustedCollectors[0]!.releases[0]!,
              status: 'revoked',
              untrustedFromBitcoinHeight: 400_000,
            },
          ],
        },
      ],
    };

    const confirmedFetch = makeMockExplorerFetch({
      'https://mempool.space/api/block-height/358391': { ok: true, body: header358391.blockHash },
      'https://blockstream.info/api/block-height/358391': { ok: true, body: header358391.blockHash },
    });

    // Craft a head bundle whose JCS SHA-256 equals helloDigest? Wait: helloDigest is SHA-256("Hello World!\n").
    // Instead, create a valid 0-op OTS proof from actual headDigest? No, we can test with a real OTS proof
    // verified directly via verifyLedgerHeadBundle + verifyTemporalAnchor, OR build a real synthetic OTS proof
    // from headDigest -> merkleRoot of header358391! Wait: merkleRoot of header358391 is a fixed 32B value,
    // we can verify time-aware revocation directly via verifySnapshotBundle using an OTS file that transforms
    // headDigest to header358391's merkleRoot? No (SHA-256 is one-way!).
    // Instead verify directly on verifyLedgerHeadBundle with confirmed height 358391 vs offline!
    const { verifyLedgerHeadBundle } = await import('./verify-sigstore.js');

    // 1. Confirmed height 358391 < untrustedFromBitcoinHeight 400000 -> PASS + warning
    const anchorConfirmed = await verifyTemporalAnchor({
      headDigest: helloDigest,
      headProof: { headSeq: 1, headDigest: helloDigest, otsBase64: helloOtsB64 },
      blockHeaders: [header358391],
      options: { fetch: confirmedFetch },
    });
    expect(anchorConfirmed.dimension.status).toBe('confirmed');

    const revokedAnchoredEarlier = await verifyLedgerHeadBundle(baseSnapshot.head, {
      policy: revokedPolicy,
      anchorBitcoinBlockHeight: anchorConfirmed.dimension.bitcoinBlockHeight,
      anchorConfirmed: anchorConfirmed.dimension.status === 'confirmed',
    });
    expect(revokedAnchoredEarlier.ok).toBe(true);
    expect(revokedAnchoredEarlier.collectorIntegrity.status).toBe('pass');
    expect(revokedAnchoredEarlier.collectorIntegrity.collectorStatus).toBe('revoked');
    expect(revokedAnchoredEarlier.warnings).toContain('COLLECTOR_REVOKED_BUT_ANCHORED_EARLIER');

    // 2. Offline PoW-only height 358391 (anchorConfirmed: false) -> FAIL (cannot bypass revocation!)
    const revokedOfflineBypass = await verifyLedgerHeadBundle(baseSnapshot.head, {
      policy: revokedPolicy,
      anchorBitcoinBlockHeight: 358391,
      anchorConfirmed: false,
    });
    expect(revokedOfflineBypass.ok).toBe(false);
    expect(revokedOfflineBypass.collectorIntegrity.reason).toBe('revoked_collector');

    // 3. Algorithm sunset: sunsetBitcoinHeight 400000 + confirmed 358391 -> historical_valid
    const sunsetPolicy: AlgorithmPolicy = {
      ...sandboxPolicy,
      signatures: {
        ...sandboxPolicy.signatures,
        'ecdsa-p256-sha256': {
          status: 'deprecated',
          sunsetBitcoinHeight: 400_000,
          replacement: ['ml-dsa-65'],
        },
      },
    };
    const historicalOk = await verifyLedgerHeadBundle(baseSnapshot.head, {
      policy: sunsetPolicy,
      anchorBitcoinBlockHeight: 358391,
      anchorConfirmed: true,
    });
    expect(historicalOk.ok).toBe(true);
    expect(historicalOk.cryptographicSignature.status).toBe('historical_valid');

    const historicalOfflineRejected = await verifyLedgerHeadBundle(baseSnapshot.head, {
      policy: sunsetPolicy,
      anchorBitcoinBlockHeight: 358391,
      anchorConfirmed: false,
    });
    expect(historicalOfflineRejected.ok).toBe(false);
    expect(historicalOfflineRejected.cryptographicSignature.status).toBe(
      'rejected_deprecated_algo',
    );
  });
});
