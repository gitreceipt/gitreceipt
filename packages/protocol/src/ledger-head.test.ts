import { describe, expect, it } from 'vitest';

import {
  DEFAULT_POLICY_VERSION,
  IN_TOTO_STATEMENT_TYPE,
  SCHEMA_URIS,
} from './constants.js';
import { computeCanonicalSha256, sha256Hex } from './hash.js';
import {
  buildLedgerHeadStatement,
  computeHeadBundleDigest,
  computeManifestSha256,
  computeProofIndexSha256,
  computeTombstonesSha256,
  partitionTombstones,
  sortTombstones,
} from './ledger-head.js';
import {
  EMPTY_MERKLE_ROOT_HEX,
  computeRecordsMerkleRoot,
  type RecordLeafEntry,
} from './merkle.js';
import type {
  LedgerHeadEnvelope,
  Manifest,
  ProofIndex,
  Tombstone,
} from './schemas/ledger.js';

const ISO_NOW = '2026-12-18T12:00:00Z';
const DIGEST_1 = '1'.repeat(64);
const DIGEST_2 = '2'.repeat(64);
const DIGEST_3 = '3'.repeat(64);
const DIGEST_4 = '4'.repeat(64);

function makeTombstone(recordId: string, previousLeafDigest: string): Tombstone {
  return {
    schema: SCHEMA_URIS.tombstone,
    recordId,
    retractedAt: ISO_NOW,
    reason: 'user_request',
    previousLeafDigest,
  };
}

function makeManifest(overrides?: Partial<Manifest>): Manifest {
  return {
    schema: SCHEMA_URIS.manifest,
    generatedAt: ISO_NOW,
    attestationMode: 'p1-attested',
    contributor: {
      userId: 12345,
      login: 'octocat',
    },
    syncState: {
      backfillCompleted: true,
      backfillCursorYear: null,
      backfillProgress: { discovered: 2, processed: 2 },
      lastIncrementalCursor: ISO_NOW,
      lastHeartbeatAt: ISO_NOW,
      lastProbeAt: ISO_NOW,
    },
    stats: {
      totalExternalMergedPRs: 2,
      attestedMergedPRs: 2,
      retainedUnverifiedCount: 0,
      uniqueExternalRepos: 1,
      anchoredRecords: 0,
      pendingAnchorRecords: 0,
      upstreamAliveRepos: 1,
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
      shownCount: 2,
      collectedCount: 2,
      attestedCount: 2,
    },
    policyVersion: DEFAULT_POLICY_VERSION,
    ...overrides,
  };
}

function makeProofIndex(): ProofIndex {
  return [
    {
      recordId: 'PR_001',
      repoFullName: 'upstream/repo',
      repoId: 98765,
      repoCreatedAt: '2020-01-01T00:00:00Z',
      isFork: false,
      starsAtCapture: 4200,
      primaryLanguage: 'TypeScript',
      prNumber: 1,
      title: 'First PR',
      state: 'MERGED',
      createdAt: '2026-12-10T10:00:00Z',
      mergedAt: '2026-12-11T15:30:00Z',
      additions: 50,
      deletions: 5,
      authorAssociation: 'CONTRIBUTOR',
      selfMerged: false,
      attested: true,
      anchorStatus: 'none',
      bitcoinBlockHeight: null,
      hasWebFlowReceipt: false,
      upstreamStatus: 'alive',
      upstreamDetail: 'ok',
      recordPath: 'ledger/records/PR_001.json',
    },
  ];
}

describe('ledger-head deterministic helpers', () => {
  describe('sortTombstones and computeTombstonesSha256', () => {
    it('sorts tombstones by UTF-16 code units without mutating input', () => {
      const input = [
        makeTombstone('a_rec', DIGEST_1),
        makeTombstone('\ufb33_rec', DIGEST_2),
        makeTombstone('B_rec', DIGEST_3),
        makeTombstone('\ud83d\ude00_rec', DIGEST_4),
        makeTombstone('_rec', DIGEST_1),
      ];
      const originalOrder = input.map((t) => t.recordId);

      const sorted = sortTombstones(input);
      expect(sorted.map((t) => t.recordId)).toEqual([
        'B_rec',
        '_rec',
        'a_rec',
        '\ud83d\ude00_rec',
        '\ufb33_rec',
      ]);
      expect(input.map((t) => t.recordId)).toEqual(originalOrder);
    });

    it('rejects duplicate tombstone recordIds', () => {
      const dupes = [
        makeTombstone('PR_dup', DIGEST_1),
        makeTombstone('PR_other', DIGEST_2),
        makeTombstone('PR_dup', DIGEST_3),
      ];
      expect(() => sortTombstones(dupes)).toThrow(/Duplicate recordId in tombstones/);
      expect(() => computeTombstonesSha256(dupes)).toThrow(/Duplicate recordId in tombstones/);
    });

    it('produces stable SHA-256 for empty tombstones and order-invariant hashes for non-empty sets', () => {
      // SHA-256("[]") is a fixed RFC 8785 constant across all runtimes.
      const expectedEmpty = '4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945';
      expect(sha256Hex('[]')).toBe(expectedEmpty);
      expect(computeTombstonesSha256([])).toBe(expectedEmpty);

      const tA = makeTombstone('PR_001', DIGEST_1);
      const tB = makeTombstone('PR_002', DIGEST_2);
      const hashAB = computeTombstonesSha256([tA, tB]);
      const hashBA = computeTombstonesSha256([tB, tA]);
      expect(hashAB).toBe(hashBA);
      expect(hashAB).not.toBe(expectedEmpty);

      const tBChanged = { ...tB, reason: 'privacy' as const };
      expect(computeTombstonesSha256([tA, tBChanged])).not.toBe(hashAB);
    });
  });

  describe('computeManifestSha256, computeProofIndexSha256, and computeHeadBundleDigest', () => {
    it('hashes manifest canonically regardless of property insertion order', () => {
      const m1 = makeManifest();
      const m2 = {
        policyVersion: m1.policyVersion,
        displayFilters: { ...m1.displayFilters },
        stats: { ...m1.stats },
        syncState: { ...m1.syncState },
        contributor: { login: m1.contributor.login, userId: m1.contributor.userId },
        attestationMode: m1.attestationMode,
        generatedAt: m1.generatedAt,
        schema: m1.schema,
      } satisfies Manifest;

      expect(computeManifestSha256(m1)).toBe(computeManifestSha256(m2));
      expect(computeManifestSha256(m1)).toBe(computeCanonicalSha256(m1));
      expect(computeManifestSha256(makeManifest({ policyVersion: '2027.01' }))).not.toBe(
        computeManifestSha256(m1),
      );
    });

    it('hashes proof index canonically and preserves entry order', () => {
      expect(computeProofIndexSha256([])).toBe(
        '4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945',
      );
      const idx = makeProofIndex();
      expect(computeProofIndexSha256(idx)).toBe(computeCanonicalSha256(idx));

      const idx2: ProofIndex = [
        idx[0]!,
        { ...idx[0]!, recordId: 'PR_002', prNumber: 2, recordPath: 'ledger/records/PR_002.json' },
      ];
      expect(computeProofIndexSha256(idx2)).not.toBe(computeProofIndexSha256([idx2[1]!, idx2[0]!]));
    });

    it('hashes headEnvelope.bundle canonically and ignores envelope-level P2 extensions', () => {
      const headA: LedgerHeadEnvelope = {
        schema: SCHEMA_URIS.envelope,
        canonicalization: 'rfc8785',
        bundle: {
          mediaType: 'application/vnd.dev.sigstore.bundle.v0.3+json',
          dsseEnvelope: { payloadType: 'application/vnd.in-toto+json', payload: 'e30=' },
        },
        extraSignatures: [],
        temporalAnchors: [],
      };
      const headB: LedgerHeadEnvelope = {
        schema: SCHEMA_URIS.envelope,
        canonicalization: 'rfc8785',
        bundle: {
          dsseEnvelope: { payload: 'e30=', payloadType: 'application/vnd.in-toto+json' },
          mediaType: 'application/vnd.dev.sigstore.bundle.v0.3+json',
        },
        extraSignatures: [
          {
            algorithm: 'ml-dsa-65',
            signer: 'future-signer',
            signedTarget: 'canonical_bundle',
            signature: 'AAAA',
            verificationMaterial: {},
          },
        ],
        temporalAnchors: [],
      };

      const digestA = computeHeadBundleDigest(headA);
      expect(digestA).toBe(computeHeadBundleDigest(headB));
      expect(digestA).toBe(computeCanonicalSha256(headA.bundle));
      expect(digestA).toMatch(/^[0-9a-f]{64}$/);
    });
  });

  describe('buildLedgerHeadStatement', () => {
    it('constructs a validated in-toto v1 LedgerHeadStatement matching all computed digests', () => {
      const manifest = makeManifest();
      const index = makeProofIndex();
      const leaves: RecordLeafEntry[] = [
        { recordId: 'PR_002', leafDigest: DIGEST_2 },
        { recordId: 'PR_001', leafDigest: DIGEST_1 },
      ];
      const tombstones = [makeTombstone('PR_000', DIGEST_3)];

      const statement = buildLedgerHeadStatement({
        headSeq: 2,
        generatedAt: ISO_NOW,
        contributorUserId: 12345,
        leaves,
        manifest,
        index,
        tombstones,
        prevHeadDigest: DIGEST_4,
      });

      const expectedMerkle = computeRecordsMerkleRoot(leaves).merkleRoot;
      expect(statement._type).toBe(IN_TOTO_STATEMENT_TYPE);
      expect(statement.predicateType).toBe(SCHEMA_URIS.ledgerHeadPredicate);
      expect(statement.subject).toEqual([
        {
          name: 'gitreceipt:ledger:12345',
          digest: { sha256: expectedMerkle },
        },
      ]);
      expect(statement.predicate).toEqual({
        headSeq: 2,
        generatedAt: ISO_NOW,
        contributorUserId: 12345,
        recordCount: 2,
        recordsMerkleRoot: expectedMerkle,
        manifestSha256: computeManifestSha256(manifest),
        indexSha256: computeProofIndexSha256(index),
        tombstonesSha256: computeTombstonesSha256(tombstones),
        prevHeadDigest: DIGEST_4,
      });
      // Invariant: subject[0].digest.sha256 === predicate.recordsMerkleRoot
      expect(statement.subject[0]?.digest.sha256).toBe(statement.predicate.recordsMerkleRoot);
    });

    it('handles empty leaves (MTH([]) = SHA-256("")) and initial prevHeadDigest = null', () => {
      const statement = buildLedgerHeadStatement({
        headSeq: 1,
        generatedAt: ISO_NOW,
        contributorUserId: 42,
        leaves: [],
        manifest: makeManifest({ contributor: { userId: 42, login: 'empty' } }),
        index: [],
        tombstones: [],
        prevHeadDigest: null,
      });

      expect(statement.predicate.recordCount).toBe(0);
      expect(statement.predicate.recordsMerkleRoot).toBe(EMPTY_MERKLE_ROOT_HEX);
      expect(statement.subject[0]?.digest.sha256).toBe(EMPTY_MERKLE_ROOT_HEX);
      expect(statement.predicate.prevHeadDigest).toBeNull();
    });

    it('rejects invalid headSeq, invalid prevHeadDigest, and duplicate leaves or tombstones', () => {
      const manifest = makeManifest();
      const index = makeProofIndex();

      expect(() =>
        buildLedgerHeadStatement({
          headSeq: 0,
          generatedAt: ISO_NOW,
          contributorUserId: 12345,
          leaves: [],
          manifest,
          index,
          tombstones: [],
          prevHeadDigest: null,
        }),
      ).toThrow();

      expect(() =>
        buildLedgerHeadStatement({
          headSeq: 1,
          generatedAt: ISO_NOW,
          contributorUserId: 12345,
          leaves: [],
          manifest,
          index,
          tombstones: [],
          prevHeadDigest: 'not-a-sha256',
        }),
      ).toThrow();

      expect(() =>
        buildLedgerHeadStatement({
          headSeq: 1,
          generatedAt: ISO_NOW,
          contributorUserId: 12345,
          leaves: [
            { recordId: 'PR_dup', leafDigest: DIGEST_1 },
            { recordId: 'PR_dup', leafDigest: DIGEST_2 },
          ],
          manifest,
          index,
          tombstones: [],
          prevHeadDigest: null,
        }),
      ).toThrow(/Duplicate recordId/);

      expect(() =>
        buildLedgerHeadStatement({
          headSeq: 1,
          generatedAt: ISO_NOW,
          contributorUserId: 12345,
          leaves: [],
          manifest,
          index,
          tombstones: [makeTombstone('PR_dup', DIGEST_1), makeTombstone('PR_dup', DIGEST_2)],
          prevHeadDigest: null,
        }),
      ).toThrow(/Duplicate recordId/);
    });
  });

  describe('partitionTombstones (IMPLEMENTATION_PLAN §2.6)', () => {
    it('partitions applied (∉ prevLeaves) vs pending (∈ prevLeaves) tombstones in canonical order', () => {
      const prevLeaves: RecordLeafEntry[] = [
        { recordId: 'PR_003', leafDigest: DIGEST_3 },
        { recordId: 'PR_001', leafDigest: DIGEST_1 },
        { recordId: 'PR_002', leafDigest: DIGEST_2 },
      ];

      // PR_000 and PR_OLD were already retracted before prevHead; PR_002 and PR_001 were retracted locally after prevHead
      const diskTombstones: Tombstone[] = [
        makeTombstone('PR_OLD', DIGEST_4),
        makeTombstone('PR_002', DIGEST_2),
        makeTombstone('PR_000', DIGEST_4),
        makeTombstone('PR_001', DIGEST_1),
      ];

      const { appliedTombstones, pendingTombstones } = partitionTombstones({
        diskTombstones,
        prevLeaves,
      });

      expect(appliedTombstones.map((t) => t.recordId)).toEqual(['PR_000', 'PR_OLD']);
      expect(pendingTombstones.map((t) => t.recordId)).toEqual(['PR_001', 'PR_002']);

      // Simulate incremental verification bridging prevHead:
      // 1) appliedTombstones verify prevHead.tombstonesSha256
      const prevHead = buildLedgerHeadStatement({
        headSeq: 5,
        generatedAt: ISO_NOW,
        contributorUserId: 12345,
        leaves: prevLeaves,
        manifest: makeManifest(),
        index: makeProofIndex(),
        tombstones: [makeTombstone('PR_000', DIGEST_4), makeTombstone('PR_OLD', DIGEST_4)],
        prevHeadDigest: DIGEST_1,
      });
      expect(computeTombstonesSha256(appliedTombstones)).toBe(prevHead.predicate.tombstonesSha256);

      // 2) remaining disk record PR_003 + pending tombstones (PR_001, PR_002) reconstruct prevHead.recordsMerkleRoot
      const reconstructedPrevLeaves: RecordLeafEntry[] = [
        { recordId: 'PR_003', leafDigest: DIGEST_3 },
        ...pendingTombstones.map((t) => ({
          recordId: t.recordId,
          leafDigest: t.previousLeafDigest,
        })),
      ];
      expect(computeRecordsMerkleRoot(reconstructedPrevLeaves).merkleRoot).toBe(
        prevHead.predicate.recordsMerkleRoot,
      );
    });

    it('handles empty diskTombstones and empty prevLeaves cleanly', () => {
      expect(
        partitionTombstones({
          diskTombstones: [],
          prevLeaves: [{ recordId: 'PR_001', leafDigest: DIGEST_1 }],
        }),
      ).toEqual({ appliedTombstones: [], pendingTombstones: [] });

      const t1 = makeTombstone('PR_001', DIGEST_1);
      expect(
        partitionTombstones({
          diskTombstones: [t1],
          prevLeaves: [],
        }),
      ).toEqual({ appliedTombstones: [t1], pendingTombstones: [] });
    });

    it('rejects duplicate recordIds in diskTombstones or prevLeaves', () => {
      expect(() =>
        partitionTombstones({
          diskTombstones: [makeTombstone('PR_1', DIGEST_1), makeTombstone('PR_1', DIGEST_2)],
          prevLeaves: [],
        }),
      ).toThrow(/Duplicate recordId/);

      expect(() =>
        partitionTombstones({
          diskTombstones: [],
          prevLeaves: [
            { recordId: 'PR_1', leafDigest: DIGEST_1 },
            { recordId: 'PR_1', leafDigest: DIGEST_2 },
          ],
        }),
      ).toThrow(/Duplicate recordId/);
    });
  });
});
