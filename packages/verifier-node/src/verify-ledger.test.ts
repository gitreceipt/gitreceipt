import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  buildLedgerHeadStatement,
  computeHeadBundleDigest,
  computeMultiHash,
  computeRecordsMerkleRoot,
  computeStatementLeafDigest,
  DEFAULT_ALGORITHM_POLICY,
  generateRecordAuditPath,
  GITHUB_API_ORIGIN,
  GITHUB_OIDC_ISSUER,
  IN_TOTO_STATEMENT_TYPE,
  OFFICIAL_WORKFLOW_REF_PREFIX,
  SCHEMA_URIS,
  type AlgorithmPolicy,
  type CaptureMode,
  type DiffStatus,
  type LedgerHeadEnvelope,
  type LedgerHeadStatement,
  type LeavesFile,
  type Manifest,
  type ProofIndex,
  type RecordEnvelope,
  type SingleRecordExport,
  type SnapshotBundle,
  type Tombstone,
} from '@gitreceipt/protocol';

import {
  verifyDiffAgainstStatement,
  verifyLedgerDirectory,
  verifyPreviousLedgerForCollector,
  verifySingleRecordExport,
  verifySingleRecordExportDetailed,
  verifySnapshotBundle,
} from './verify-ledger.js';
import { IN_TOTO_DSSE_PAYLOAD_TYPE, type BundleVerifierFn } from './verify-sigstore.js';

const ACTIVE_SHA = 'a'.repeat(40);
const DAY2_SHA = 'b'.repeat(40);
const ATTACKER_SHA = 'f'.repeat(40);
const BUNDLE_SHA = 'c'.repeat(40);
const CONTRIBUTOR_USER_ID = 777001;
const GENERATED_AT = '2026-12-18T12:00:00.000Z';
const VERIFIED_AT = '2026-12-18T12:05:00.000Z';

const TEST_POLICY: AlgorithmPolicy = {
  ...DEFAULT_ALGORITHM_POLICY,
  trustedCollectors: [
    {
      workflowRefPrefix: OFFICIAL_WORKFLOW_REF_PREFIX,
      releases: [
        {
          version: 'v0.1.0',
          commitSha: ACTIVE_SHA,
          bundleCommitSha: BUNDLE_SHA,
          status: 'active',
          untrustedFromBitcoinHeight: null,
        },
      ],
    },
  ],
};

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'gitreceipt-verifier-test-'));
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

interface FixturePrOptions {
  readonly recordId: string;
  readonly prNumber: number;
  readonly title: string;
  readonly captureMode?: CaptureMode;
  readonly diffBytes?: Uint8Array;
  readonly diffStatus?: DiffStatus;
  readonly contributorUserId?: number;
}

function makeRecordEnvelope(opts: FixturePrOptions): RecordEnvelope {
  const diffStatus = opts.diffStatus ?? 'hashed';
  const diffBytes =
    opts.diffBytes ?? new TextEncoder().encode(`diff --git a/file.ts b/file.ts\n+// ${opts.recordId}\n`);
  const mergeCommitSha = '1'.repeat(39) + String(opts.prNumber % 10);
  const headCommitSha = '2'.repeat(39) + String(opts.prNumber % 10);
  const contributorUserId = opts.contributorUserId ?? CONTRIBUTOR_USER_ID;

  const digest =
    diffStatus === 'hashed'
      ? computeMultiHash(diffBytes)
      : { gitCommit: mergeCommitSha };

  return {
    schema: SCHEMA_URIS.envelope,
    recordId: opts.recordId,
    revision: 1,
    canonicalization: 'rfc8785',
    statement: {
      _type: IN_TOTO_STATEMENT_TYPE,
      subject: [
        {
          name: `github:pr:${opts.recordId}`,
          digest,
        },
      ],
      predicateType: SCHEMA_URIS.githubPrPredicate,
      predicate: {
        capturedAt: GENERATED_AT,
        captureMode: opts.captureMode ?? 'incremental',
        collector: {
          workflowRef: `${OFFICIAL_WORKFLOW_REF_PREFIX}refs/tags/v0.1.0`,
          workflowSha: ACTIVE_SHA,
          apiOrigin: GITHUB_API_ORIGIN,
        },
        contributor: {
          platform: 'github',
          userId: contributorUserId,
          loginAtCapture: 'alice',
          accountType: 'User',
        },
        repository: {
          repoId: 9000 + opts.prNumber,
          nodeId: `R_repo_${opts.prNumber}`,
          fullNameAtCapture: `upstream/repo-${opts.prNumber}`,
          ownerId: 999999,
          ownerType: 'Organization',
          isExternal: true,
          isFork: false,
          createdAt: '2020-01-01T00:00:00.000Z',
          starsAtCapture: 1500,
          primaryLanguage: 'TypeScript',
          licenseSpdx: 'MIT',
        },
        pullRequest: {
          nodeId: opts.recordId,
          number: opts.prNumber,
          title: opts.title,
          state: 'MERGED',
          createdAt: '2026-12-10T00:00:00.000Z',
          mergedAt: '2026-12-11T00:00:00.000Z',
          closedAt: '2026-12-11T00:00:00.000Z',
          baseRefName: 'main',
          headCommitSha,
          mergeCommitSha,
          gitObjects: {
            mergeCommitTreeSha: '3'.repeat(40),
            mergeCommitParentShas: ['4'.repeat(40)],
          },
          mergedBy: { userId: 888888, loginAtCapture: 'maintainer' },
          authorAssociation: 'CONTRIBUTOR',
          additions: 25,
          deletions: 4,
          changedFiles: 2,
          diffStatus,
          diffSizeBytes: diffStatus === 'hashed' ? diffBytes.byteLength : null,
        },
        privateArchive: null,
      },
    },
    bundle: null,
    extraSignatures: [],
    temporalAnchors: [],
    latestObservation: {
      checkedAt: GENERATED_AT,
      upstreamStatus: 'alive',
      upstreamDetail: 'ok',
      goneDetectedAt: null,
      lastKnownRepoFullName: `upstream/repo-${opts.prNumber}`,
    },
  };
}

function makeMockBundleVerifier(opts?: {
  workflowSha?: string;
  ownerId?: string;
  trustedTime?: string;
}): BundleVerifierFn {
  const workflowSha = opts?.workflowSha ?? ACTIVE_SHA;
  const ownerId = opts?.ownerId ?? String(CONTRIBUTOR_USER_ID);
  const trustedTime = opts?.trustedTime ?? '2026-12-18T12:00:20.000Z';

  return ({ rawBundle, trustedRoot }) => {
    const stmt = rawBundle['mockStatement'] as LedgerHeadStatement | undefined;
    if (stmt === undefined) {
      return {
        ok: false,
        reason: 'missing mockStatement in test bundle',
        trustedRootMeta: trustedRoot.meta,
      };
    }
    return {
      ok: true,
      payloadType: IN_TOTO_DSSE_PAYLOAD_TYPE,
      payloadBytes: new TextEncoder().encode(JSON.stringify(stmt)),
      algorithms: ['ecdsa-p256-sha256'],
      oidc: {
        issuer: GITHUB_OIDC_ISSUER,
        buildSignerUri: `${OFFICIAL_WORKFLOW_REF_PREFIX}refs/tags/v0.1.0`,
        buildSignerDigest: workflowSha,
        runnerEnvironment: 'github-hosted',
        sourceRepositoryOwnerId: ownerId,
        subjectAlternativeName: `${OFFICIAL_WORKFLOW_REF_PREFIX}refs/tags/v0.1.0`,
      },
      time: {
        trustedTimeSource: 'rfc3161-tsa',
        trustedTime,
        rekorLogIndex: '202601',
        rekorIntegratedTime: null,
        allVerifiedTimestamps: [trustedTime],
      },
      trustedRootMeta: trustedRoot.meta,
    };
  };
}

interface BuiltLedgerFixture {
  readonly snapshot: SnapshotBundle;
  readonly headStatement: LedgerHeadStatement;
  readonly headDigest: string;
}

function buildLedgerFixture(params: {
  readonly headSeq?: number;
  readonly generatedAt?: string;
  readonly prevHeadDigest?: string | null;
  readonly records: readonly RecordEnvelope[];
  readonly tombstones?: readonly Tombstone[];
  readonly contributorUserId?: number;
}): BuiltLedgerFixture {
  const headSeq = params.headSeq ?? 1;
  const generatedAt = params.generatedAt ?? GENERATED_AT;
  const contributorUserId = params.contributorUserId ?? CONTRIBUTOR_USER_ID;
  const tombstones = params.tombstones ?? [];

  const rawLeaves = params.records.map((rec) => {
    if (rec.statement === null) {
      throw new Error('fixture record requires statement');
    }
    return {
      recordId: rec.recordId,
      leafDigest: computeStatementLeafDigest(rec.statement),
    };
  });
  const { sortedLeaves } = computeRecordsMerkleRoot(rawLeaves);

  const leaves: LeavesFile = {
    schema: SCHEMA_URIS.leaves,
    hashAlgorithm: 'sha256',
    leaves: [...sortedLeaves],
  };

  const index: ProofIndex = params.records.map((rec) => {
    const stmt = rec.statement!;
    return {
      recordId: rec.recordId,
      repoFullName: stmt.predicate.repository.fullNameAtCapture,
      repoId: stmt.predicate.repository.repoId,
      repoCreatedAt: stmt.predicate.repository.createdAt,
      isFork: stmt.predicate.repository.isFork,
      starsAtCapture: stmt.predicate.repository.starsAtCapture,
      primaryLanguage: stmt.predicate.repository.primaryLanguage,
      prNumber: stmt.predicate.pullRequest.number,
      title: stmt.predicate.pullRequest.title,
      state: 'MERGED',
      createdAt: stmt.predicate.pullRequest.createdAt,
      mergedAt: stmt.predicate.pullRequest.mergedAt,
      additions: stmt.predicate.pullRequest.additions,
      deletions: stmt.predicate.pullRequest.deletions,
      authorAssociation: stmt.predicate.pullRequest.authorAssociation,
      selfMerged: false,
      attested: true,
      anchorStatus: 'none',
      bitcoinBlockHeight: null,
      hasWebFlowReceipt: false,
      upstreamStatus: rec.latestObservation.upstreamStatus,
      upstreamDetail: rec.latestObservation.upstreamDetail,
      recordPath: `ledger/records/${rec.recordId}.json`,
    };
  });

  const manifest: Manifest = {
    schema: SCHEMA_URIS.manifest,
    generatedAt,
    attestationMode: 'p1-attested',
    contributor: { userId: contributorUserId, login: 'alice' },
    syncState: {
      backfillCompleted: true,
      backfillCursorYear: null,
      backfillProgress: { discovered: params.records.length, processed: params.records.length },
      lastIncrementalCursor: generatedAt,
      lastHeartbeatAt: generatedAt,
      lastProbeAt: generatedAt,
    },
    stats: {
      totalExternalMergedPRs: params.records.length,
      attestedMergedPRs: params.records.length,
      retainedUnverifiedCount: 0,
      uniqueExternalRepos: params.records.length,
      anchoredRecords: 0,
      pendingAnchorRecords: 0,
      upstreamAliveRepos: params.records.length,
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
      shownCount: params.records.length,
      collectedCount: params.records.length,
      attestedCount: params.records.length,
    },
    policyVersion: '2026.12',
  };

  const headStatement = buildLedgerHeadStatement({
    headSeq,
    generatedAt,
    contributorUserId,
    leaves: sortedLeaves,
    manifest,
    index,
    tombstones,
    prevHeadDigest: params.prevHeadDigest ?? null,
  });

  const head: LedgerHeadEnvelope = {
    schema: SCHEMA_URIS.envelope,
    canonicalization: 'rfc8785',
    bundle: {
      mockStatement: headStatement,
      headSeq,
    },
    extraSignatures: [],
    temporalAnchors: [],
  };

  const snapshot: SnapshotBundle = {
    schema: SCHEMA_URIS.snapshotBundle,
    format: 'snapshot',
    generatedAt,
    head,
    manifest,
    index,
    leaves,
    tombstones: [...tombstones],
    records: [...params.records],
  };

  return {
    snapshot,
    headStatement,
    headDigest: computeHeadBundleDigest(head),
  };
}

function writeSnapshotToLedgerDir(rootDir: string, snapshot: SnapshotBundle): string {
  const ledgerDir = join(rootDir, 'ledger');
  const recordsDir = join(ledgerDir, 'records');
  const tombstonesDir = join(ledgerDir, 'tombstones');
  mkdirSync(recordsDir, { recursive: true });
  mkdirSync(tombstonesDir, { recursive: true });

  writeFileSync(join(ledgerDir, 'head.json'), JSON.stringify(snapshot.head, null, 2));
  writeFileSync(join(ledgerDir, 'manifest.json'), JSON.stringify(snapshot.manifest, null, 2));
  writeFileSync(join(ledgerDir, 'index.json'), JSON.stringify(snapshot.index, null, 2));
  writeFileSync(join(ledgerDir, 'leaves.json'), JSON.stringify(snapshot.leaves, null, 2));

  for (const rec of snapshot.records) {
    writeFileSync(join(recordsDir, `${rec.recordId}.json`), JSON.stringify(rec, null, 2));
  }
  for (const tomb of snapshot.tombstones) {
    writeFileSync(join(tombstonesDir, `${tomb.recordId}.json`), JSON.stringify(tomb, null, 2));
  }
  return ledgerDir;
}

describe('verifySnapshotBundle & verifyLedgerDirectory', () => {
  it('verifies a valid snapshot bundle and directory with strict v0.1-lite report rules', async () => {
    const rec1 = makeRecordEnvelope({
      recordId: 'PR_001',
      prNumber: 1,
      title: 'Fix parser',
      captureMode: 'backfill',
    });
    const rec2 = makeRecordEnvelope({
      recordId: 'PR_002',
      prNumber: 2,
      title: 'Add docs',
      captureMode: 'incremental',
    });
    const { snapshot } = buildLedgerFixture({ records: [rec2, rec1] });

    const bundleReport = await verifySnapshotBundle(snapshot, {
      policy: TEST_POLICY,
      bundleVerifier: makeMockBundleVerifier(),
      now: VERIFIED_AT,
    });

    expect(bundleReport.overallGrade).toBe('partial');
    expect(bundleReport.claimScope).toBe('snapshot_membership');
    expect(bundleReport.verifiedAt).toBe(VERIFIED_AT);
    expect(bundleReport.ledger).toEqual({
      headStatus: 'consistent',
      headSeq: 1,
      headAnchored: false,
      verifiedRecordCount: 2,
    });
    expect(bundleReport.warnings).toContain('NO_TEMPORAL_ANCHOR');
    expect(bundleReport.records).toHaveLength(2);
    expect(bundleReport.records[0]?.recordId).toBe('PR_001');
    expect(bundleReport.records[0]?.overallGrade).toBe('partial');
    expect(bundleReport.records[0]?.dimensions.temporalAnchor.status).toBe('missing');
    expect(bundleReport.records[0]?.warnings).toContain('NO_TEMPORAL_ANCHOR');
    expect(bundleReport.records[0]?.warnings).toContain('BACKFILLED_RECORD');
    expect(bundleReport.records[1]?.recordId).toBe('PR_002');
    expect(bundleReport.records[1]?.warnings).not.toContain('BACKFILLED_RECORD');

    // Disk directory verification (both repo root and direct ledger/ dir)
    const dir = createTempDir();
    const ledgerDir = writeSnapshotToLedgerDir(dir, snapshot);

    const rootDirReport = await verifyLedgerDirectory(dir, {
      policy: TEST_POLICY,
      bundleVerifier: makeMockBundleVerifier(),
      now: VERIFIED_AT,
    });
    expect(rootDirReport).toEqual(bundleReport);

    const directLedgerReport = await verifyLedgerDirectory(ledgerDir, {
      policy: TEST_POLICY,
      bundleVerifier: makeMockBundleVerifier(),
      now: VERIFIED_AT,
    });
    expect(directLedgerReport).toEqual(bundleReport);
  });

  it('verifies an empty ledger (0 records) cleanly', async () => {
    const { snapshot } = buildLedgerFixture({ records: [] });
    const report = await verifySnapshotBundle(snapshot, {
      policy: TEST_POLICY,
      bundleVerifier: makeMockBundleVerifier(),
      now: VERIFIED_AT,
    });
    expect(report.overallGrade).toBe('partial');
    expect(report.ledger.headStatus).toBe('consistent');
    expect(report.ledger.verifiedRecordCount).toBe(0);
    expect(report.records).toEqual([]);
  });

  it('returns headStatus="missing" when ledger/head.json is absent', async () => {
    const dir = createTempDir();
    mkdirSync(join(dir, 'ledger'), { recursive: true });
    const report = await verifyLedgerDirectory(dir, {
      policy: TEST_POLICY,
      now: VERIFIED_AT,
    });
    expect(report.overallGrade).toBe('invalid');
    expect(report.ledger.headStatus).toBe('missing');
    expect(report.warnings).toContain('LEDGER_HEAD_MISSING');
  });

  it('detects tampered record statement (merkle_mismatch)', async () => {
    const rec1 = makeRecordEnvelope({ recordId: 'PR_001', prNumber: 1, title: 'Original title' });
    const { snapshot } = buildLedgerFixture({ records: [rec1] });

    const tampered: SnapshotBundle = structuredClone(snapshot);
    tampered.records[0]!.statement!.predicate.pullRequest.title = 'Tampered title!';

    const report = await verifySnapshotBundle(tampered, {
      policy: TEST_POLICY,
      bundleVerifier: makeMockBundleVerifier(),
    });
    expect(report.overallGrade).toBe('invalid');
    expect(report.ledger.headStatus).toBe('merkle_mismatch');
    expect(report.ledger.verifiedRecordCount).toBe(0);
    expect(report.records[0]?.overallGrade).toBe('invalid');
  });

  it('detects tampered leaves.json even when records/*.json are untouched', async () => {
    const rec1 = makeRecordEnvelope({ recordId: 'PR_001', prNumber: 1, title: 'Clean PR' });
    const { snapshot } = buildLedgerFixture({ records: [rec1] });

    const tampered: SnapshotBundle = structuredClone(snapshot);
    tampered.leaves.leaves[0]!.leafDigest = '0'.repeat(64);

    const report = await verifySnapshotBundle(tampered, {
      policy: TEST_POLICY,
      bundleVerifier: makeMockBundleVerifier(),
    });
    expect(report.overallGrade).toBe('invalid');
    expect(report.ledger.headStatus).toBe('merkle_mismatch');
    expect(report.warnings).toContain('LEAVES_FILE_MISMATCH');
  });

  it('detects tampered index.json (index_mismatch)', async () => {
    const rec1 = makeRecordEnvelope({ recordId: 'PR_001', prNumber: 1, title: 'Clean PR' });
    const { snapshot } = buildLedgerFixture({ records: [rec1] });

    const tampered: SnapshotBundle = structuredClone(snapshot);
    tampered.index[0]!.starsAtCapture = 999999;

    const report = await verifySnapshotBundle(tampered, {
      policy: TEST_POLICY,
      bundleVerifier: makeMockBundleVerifier(),
    });
    expect(report.overallGrade).toBe('invalid');
    expect(report.ledger.headStatus).toBe('index_mismatch');
  });

  it('detects tampered manifest.json (manifest_mismatch)', async () => {
    const rec1 = makeRecordEnvelope({ recordId: 'PR_001', prNumber: 1, title: 'Clean PR' });
    const { snapshot } = buildLedgerFixture({ records: [rec1] });

    const tampered: SnapshotBundle = structuredClone(snapshot);
    tampered.manifest.stats.attestedMergedPRs = 999;

    const report = await verifySnapshotBundle(tampered, {
      policy: TEST_POLICY,
      bundleVerifier: makeMockBundleVerifier(),
    });
    expect(report.overallGrade).toBe('invalid');
    expect(report.ledger.headStatus).toBe('manifest_mismatch');
  });

  it('detects tampered tombstones (tombstones_mismatch)', async () => {
    const rec1 = makeRecordEnvelope({ recordId: 'PR_001', prNumber: 1, title: 'Clean PR' });
    const tombstone: Tombstone = {
      schema: SCHEMA_URIS.tombstone,
      recordId: 'PR_OLD',
      retractedAt: GENERATED_AT,
      reason: 'user_request',
      previousLeafDigest: 'e'.repeat(64),
    };
    const { snapshot } = buildLedgerFixture({ records: [rec1], tombstones: [tombstone] });

    const tampered: SnapshotBundle = structuredClone(snapshot);
    tampered.tombstones[0]!.reason = 'privacy';

    const report = await verifySnapshotBundle(tampered, {
      policy: TEST_POLICY,
      bundleVerifier: makeMockBundleVerifier(),
    });
    expect(report.overallGrade).toBe('invalid');
    expect(report.ledger.headStatus).toBe('tombstones_mismatch');
  });

  it('enforces --pin-head chain integrity and detects shrinkage without tombstone', async () => {
    const rec1 = makeRecordEnvelope({ recordId: 'PR_001', prNumber: 1, title: 'PR 1' });
    const rec2 = makeRecordEnvelope({ recordId: 'PR_002', prNumber: 2, title: 'PR 2' });
    const head1 = buildLedgerFixture({ headSeq: 1, records: [rec1, rec2] });

    // Valid head2 shrinking WITH matching tombstone passes
    const validTombstone: Tombstone = {
      schema: SCHEMA_URIS.tombstone,
      recordId: 'PR_002',
      retractedAt: GENERATED_AT,
      reason: 'user_request',
      previousLeafDigest: computeStatementLeafDigest(rec2.statement!),
    };
    const head2ValidRetract = buildLedgerFixture({
      headSeq: 2,
      prevHeadDigest: head1.headDigest,
      records: [rec1],
      tombstones: [validTombstone],
    });
    const validReport = await verifySnapshotBundle(head2ValidRetract.snapshot, {
      policy: TEST_POLICY,
      bundleVerifier: makeMockBundleVerifier(),
      pinnedHead: head1.snapshot.head,
    });
    expect(validReport.overallGrade).toBe('partial');
    expect(validReport.ledger.headStatus).toBe('consistent');

    // Shrinkage WITHOUT tombstone -> headStatus = 'shrunk'
    const head2Shrunk = buildLedgerFixture({
      headSeq: 2,
      prevHeadDigest: head1.headDigest,
      records: [rec1],
      tombstones: [],
    });
    const shrunkReport = await verifySnapshotBundle(head2Shrunk.snapshot, {
      policy: TEST_POLICY,
      bundleVerifier: makeMockBundleVerifier(),
      pinnedHead: head1.snapshot.head,
    });
    expect(shrunkReport.overallGrade).toBe('invalid');
    expect(shrunkReport.ledger.headStatus).toBe('shrunk');
    expect(shrunkReport.warnings.some((w) => w.startsWith('LEDGER_SHRUNK_WITHOUT_TOMBSTONE'))).toBe(
      true,
    );

    // Broken prevHeadDigest chain -> headStatus = 'shrunk'
    const head2BrokenChain = buildLedgerFixture({
      headSeq: 2,
      prevHeadDigest: 'd'.repeat(64),
      records: [rec1, rec2],
    });
    const brokenChainReport = await verifySnapshotBundle(head2BrokenChain.snapshot, {
      policy: TEST_POLICY,
      bundleVerifier: makeMockBundleVerifier(),
      pinnedHead: head1.snapshot.head,
    });
    expect(brokenChainReport.overallGrade).toBe('invalid');
    expect(brokenChainReport.ledger.headStatus).toBe('shrunk');
    expect(brokenChainReport.warnings.some((w) => w.startsWith('PINNED_HEAD_CHAIN_BROKEN'))).toBe(
      true,
    );

    // Rollback (current headSeq < pinned headSeq) -> headStatus = 'shrunk'
    const rollbackReport = await verifySnapshotBundle(head1.snapshot, {
      policy: TEST_POLICY,
      bundleVerifier: makeMockBundleVerifier(),
      pinnedHead: head2ValidRetract.snapshot.head,
    });
    expect(rollbackReport.overallGrade).toBe('invalid');
    expect(rollbackReport.ledger.headStatus).toBe('shrunk');
  });
});

describe('verifySingleRecordExport & --diff verification', () => {
  it('verifies a valid single-record export, rejects tampered merklePath, and checks --diff match/mismatch/fallback', async () => {
    const diff1Bytes = new TextEncoder().encode('diff --git a/a.ts b/a.ts\n+export const a = 1;\n');
    const rec1 = makeRecordEnvelope({
      recordId: 'PR_001',
      prNumber: 1,
      title: 'Hashed PR',
      captureMode: 'backfill',
      diffBytes: diff1Bytes,
      diffStatus: 'hashed',
    });
    const rec2 = makeRecordEnvelope({
      recordId: 'PR_002',
      prNumber: 2,
      title: 'Huge PR',
      captureMode: 'incremental',
      diffStatus: 'too_large',
    });
    const { snapshot } = buildLedgerFixture({ records: [rec1, rec2] });

    const audit1 = generateRecordAuditPath(snapshot.leaves.leaves, 'PR_001');
    const export1: SingleRecordExport = {
      schema: SCHEMA_URIS.singleRecordExport,
      format: 'single-record',
      exportedAt: GENERATED_AT,
      head: snapshot.head,
      record: rec1,
      leafIndex: audit1.leafIndex,
      treeSize: audit1.treeSize,
      merklePath: [...audit1.merklePath],
    };

    // Valid export + matching --diff
    const { report: okReport, diffVerification: matchDiff } =
      await verifySingleRecordExportDetailed(export1, {
        policy: TEST_POLICY,
        bundleVerifier: makeMockBundleVerifier(),
        diffBytes: diff1Bytes,
        now: VERIFIED_AT,
      });
    expect(okReport.overallGrade).toBe('partial');
    expect(okReport.claimScope).toBe('snapshot_membership');
    expect(okReport.ledger.headStatus).toBe('consistent');
    expect(okReport.warnings).toContain('NO_TEMPORAL_ANCHOR');
    expect(okReport.warnings).toContain('BACKFILLED_RECORD');
    expect(matchDiff?.status).toBe('match');
    expect(matchDiff?.mismatchedAlgorithms).toEqual([]);

    // Mismatched --diff fails verification explicitly
    const wrongDiffBytes = new TextEncoder().encode('diff --git a/a.ts b/a.ts\n+tampered\n');
    const { report: badDiffReport, diffVerification: mismatchDiff } =
      await verifySingleRecordExportDetailed(export1, {
        policy: TEST_POLICY,
        bundleVerifier: makeMockBundleVerifier(),
        diffBytes: wrongDiffBytes,
        now: VERIFIED_AT,
      });
    expect(badDiffReport.overallGrade).toBe('invalid');
    expect(badDiffReport.warnings).toContain('DIFF_HASH_MISMATCH:sha256,sha384,sha3_256');
    expect(mismatchDiff?.status).toBe('mismatch');
    expect(mismatchDiff?.mismatchedAlgorithms).toEqual(['sha256', 'sha384', 'sha3_256']);

    // Tampered merklePath rejected
    const tamperedPathExport: SingleRecordExport = {
      ...export1,
      merklePath: ['f'.repeat(64)],
    };
    const badPathReport = await verifySingleRecordExport(tamperedPathExport, {
      policy: TEST_POLICY,
      bundleVerifier: makeMockBundleVerifier(),
    });
    expect(badPathReport.overallGrade).toBe('invalid');
    expect(badPathReport.ledger.headStatus).toBe('merkle_mismatch');

    // Fallback commit digest (diffStatus: 'too_large') notes fallback cleanly without failing
    const audit2 = generateRecordAuditPath(snapshot.leaves.leaves, 'PR_002');
    const export2: SingleRecordExport = {
      schema: SCHEMA_URIS.singleRecordExport,
      format: 'single-record',
      exportedAt: GENERATED_AT,
      head: snapshot.head,
      record: rec2,
      leafIndex: audit2.leafIndex,
      treeSize: audit2.treeSize,
      merklePath: [...audit2.merklePath],
    };
    const { report: fallbackReport, diffVerification: fallbackDiff } =
      await verifySingleRecordExportDetailed(export2, {
        policy: TEST_POLICY,
        bundleVerifier: makeMockBundleVerifier(),
        diffBytes: diff1Bytes,
      });
    expect(fallbackReport.overallGrade).toBe('partial');
    expect(fallbackReport.warnings).toContain('DIFF_FALLBACK_COMMIT_DIGEST:too_large');
    expect(fallbackDiff?.status).toBe('fallback_commit_digest');
    expect(verifyDiffAgainstStatement(rec2.statement!, diff1Bytes).status).toBe(
      'fallback_commit_digest',
    );
  });
});

describe('verifyPreviousLedgerForCollector (incremental verify-before-inherit & retract)', () => {
  it('verifies clean ledger and supports Day-2 currentRunnerOidc self-trust', () => {
    const rec1 = makeRecordEnvelope({ recordId: 'PR_001', prNumber: 1, title: 'PR 1' });
    const rec2 = makeRecordEnvelope({ recordId: 'PR_002', prNumber: 2, title: 'PR 2' });
    const appliedTombstone: Tombstone = {
      schema: SCHEMA_URIS.tombstone,
      recordId: 'PR_000',
      retractedAt: '2026-12-17T00:00:00.000Z',
      reason: 'privacy',
      previousLeafDigest: '7'.repeat(64),
    };
    const { snapshot, headDigest } = buildLedgerFixture({
      headSeq: 4,
      records: [rec1, rec2],
      tombstones: [appliedTombstone],
    });
    const dir = createTempDir();
    writeSnapshotToLedgerDir(dir, snapshot);

    // Day-2 self-trust: DEFAULT_ALGORITHM_POLICY has empty releases[], DAY2_SHA passed via currentRunnerOidc
    const res = verifyPreviousLedgerForCollector(dir, {
      policy: DEFAULT_ALGORITHM_POLICY,
      expectedContributorUserId: CONTRIBUTOR_USER_ID,
      currentRunnerOidc: {
        workflowRef: `${OFFICIAL_WORKFLOW_REF_PREFIX}refs/tags/v0.1.0`,
        workflowSha: DAY2_SHA,
      },
      bundleVerifier: makeMockBundleVerifier({ workflowSha: DAY2_SHA }),
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.headSeq).toBe(4);
      expect(res.prevHeadDigest).toBe(headDigest);
      expect(res.inheritedLeaves.map((l) => l.recordId)).toEqual(['PR_001', 'PR_002']);
      expect([...res.inheritedRecords.keys()].sort()).toEqual(['PR_001', 'PR_002']);
      expect(res.appliedTombstones).toEqual([appliedTombstone]);
      expect(res.pendingTombstones).toEqual([]);
      expect(res.prevHeadStatement.predicate.headSeq).toBe(4);
    }
  });

  it('succeeds when a record was retracted with a valid pending tombstone (IMPLEMENTATION_PLAN §2.6)', () => {
    const rec1 = makeRecordEnvelope({ recordId: 'PR_001', prNumber: 1, title: 'Keep me' });
    const rec2 = makeRecordEnvelope({ recordId: 'PR_002', prNumber: 2, title: 'Retract me' });
    const { snapshot } = buildLedgerFixture({ headSeq: 2, records: [rec1, rec2] });

    const dir = createTempDir();
    const ledgerDir = writeSnapshotToLedgerDir(dir, snapshot);

    // Simulate `gitreceipt retract PR_002`: delete records/PR_002.json, add tombstones/PR_002.json
    unlinkSync(join(ledgerDir, 'records', 'PR_002.json'));
    const pendingTombstone: Tombstone = {
      schema: SCHEMA_URIS.tombstone,
      recordId: 'PR_002',
      retractedAt: '2026-12-18T12:03:00.000Z',
      reason: 'user_request',
      previousLeafDigest: computeStatementLeafDigest(rec2.statement!),
    };
    writeFileSync(
      join(ledgerDir, 'tombstones', 'PR_002.json'),
      JSON.stringify(pendingTombstone, null, 2),
    );

    const res = verifyPreviousLedgerForCollector(dir, {
      policy: TEST_POLICY,
      expectedContributorUserId: CONTRIBUTOR_USER_ID,
      bundleVerifier: makeMockBundleVerifier(),
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.inheritedLeaves.map((l) => l.recordId)).toEqual(['PR_001']);
      expect([...res.inheritedRecords.keys()]).toEqual(['PR_001']);
      expect(res.appliedTombstones).toEqual([]);
      expect(res.pendingTombstones).toEqual([pendingTombstone]);
    }
  });

  it('rejects unauthorized deletion without a matching pending tombstone', () => {
    const rec1 = makeRecordEnvelope({ recordId: 'PR_001', prNumber: 1, title: 'Keep' });
    const rec2 = makeRecordEnvelope({ recordId: 'PR_002', prNumber: 2, title: 'Deleted silently' });
    const { snapshot } = buildLedgerFixture({ records: [rec1, rec2] });

    const dir = createTempDir();
    const ledgerDir = writeSnapshotToLedgerDir(dir, snapshot);
    unlinkSync(join(ledgerDir, 'records', 'PR_002.json'));

    const res = verifyPreviousLedgerForCollector(dir, {
      policy: TEST_POLICY,
      bundleVerifier: makeMockBundleVerifier(),
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe('merkle_mismatch');
    }
  });

  it('rejects a retracted record whose file still exists on disk alongside its tombstone', () => {
    const rec1 = makeRecordEnvelope({ recordId: 'PR_001', prNumber: 1, title: 'Still here' });
    const { snapshot } = buildLedgerFixture({ records: [rec1] });

    const dir = createTempDir();
    const ledgerDir = writeSnapshotToLedgerDir(dir, snapshot);
    const pendingTombstone: Tombstone = {
      schema: SCHEMA_URIS.tombstone,
      recordId: 'PR_001',
      retractedAt: '2026-12-18T12:03:00.000Z',
      reason: 'user_request',
      previousLeafDigest: computeStatementLeafDigest(rec1.statement!),
    };
    writeFileSync(
      join(ledgerDir, 'tombstones', 'PR_001.json'),
      JSON.stringify(pendingTombstone, null, 2),
    );

    const res = verifyPreviousLedgerForCollector(dir, {
      policy: TEST_POLICY,
      bundleVerifier: makeMockBundleVerifier(),
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe('retracted_record_still_present');
    }
  });

  it('rejects tampered statement, tampered leaves.json, tampered index.json, and tampered manifest.json', () => {
    const rec1 = makeRecordEnvelope({ recordId: 'PR_001', prNumber: 1, title: 'Original' });
    const { snapshot } = buildLedgerFixture({ records: [rec1] });

    // 1. Tampered statement
    const dir1 = createTempDir();
    const ledger1 = writeSnapshotToLedgerDir(dir1, snapshot);
    const modifiedRec = structuredClone(rec1);
    modifiedRec.statement!.predicate.pullRequest.title = 'Forged!';
    writeFileSync(join(ledger1, 'records', 'PR_001.json'), JSON.stringify(modifiedRec, null, 2));
    const res1 = verifyPreviousLedgerForCollector(dir1, {
      policy: TEST_POLICY,
      bundleVerifier: makeMockBundleVerifier(),
    });
    expect(res1.ok).toBe(false);
    if (!res1.ok) expect(res1.reason).toBe('merkle_mismatch');

    // 2. Tampered leaves.json
    const dir2 = createTempDir();
    const ledger2 = writeSnapshotToLedgerDir(dir2, snapshot);
    const modifiedLeaves = structuredClone(snapshot.leaves);
    modifiedLeaves.leaves[0]!.leafDigest = '0'.repeat(64);
    writeFileSync(join(ledger2, 'leaves.json'), JSON.stringify(modifiedLeaves, null, 2));
    const res2 = verifyPreviousLedgerForCollector(dir2, {
      policy: TEST_POLICY,
      bundleVerifier: makeMockBundleVerifier(),
    });
    expect(res2.ok).toBe(false);
    if (!res2.ok) expect(res2.reason).toBe('leaves_mismatch');

    // 3. Tampered index.json
    const dir3 = createTempDir();
    const ledger3 = writeSnapshotToLedgerDir(dir3, snapshot);
    const modifiedIndex = structuredClone(snapshot.index);
    modifiedIndex[0]!.title = 'Tampered index title';
    writeFileSync(join(ledger3, 'index.json'), JSON.stringify(modifiedIndex, null, 2));
    const res3 = verifyPreviousLedgerForCollector(dir3, {
      policy: TEST_POLICY,
      bundleVerifier: makeMockBundleVerifier(),
    });
    expect(res3.ok).toBe(false);
    if (!res3.ok) expect(res3.reason).toBe('index_mismatch');

    // 4. Tampered manifest.json
    const dir4 = createTempDir();
    const ledger4 = writeSnapshotToLedgerDir(dir4, snapshot);
    const modifiedManifest = structuredClone(snapshot.manifest);
    modifiedManifest.stats.attestedMergedPRs = 42;
    writeFileSync(join(ledger4, 'manifest.json'), JSON.stringify(modifiedManifest, null, 2));
    const res4 = verifyPreviousLedgerForCollector(dir4, {
      policy: TEST_POLICY,
      bundleVerifier: makeMockBundleVerifier(),
    });
    expect(res4.ok).toBe(false);
    if (!res4.ok) expect(res4.reason).toBe('manifest_mismatch');
  });
});

describe('Hard invariant: untrusted bundle or ledger dir cannot override policy or trust root', () => {
  it('rejects untrusted snapshot-bundle and single-record export carrying injected policy/trustedRoot fields', async () => {
    const rec1 = makeRecordEnvelope({ recordId: 'PR_001', prNumber: 1, title: 'PR 1' });
    const { snapshot } = buildLedgerFixture({ records: [rec1] });

    const poisonedBundle = {
      ...snapshot,
      policy: {
        ...TEST_POLICY,
        trustedCollectors: [
          {
            workflowRefPrefix: OFFICIAL_WORKFLOW_REF_PREFIX,
            releases: [
              {
                version: 'v9.9.9',
                commitSha: ATTACKER_SHA,
                bundleCommitSha: ATTACKER_SHA,
                status: 'active',
                untrustedFromBitcoinHeight: null,
              },
            ],
          },
        ],
      },
      trustedRoot: { fake: true },
    };

    const bundleReport = await verifySnapshotBundle(poisonedBundle, {
      policy: TEST_POLICY,
      bundleVerifier: makeMockBundleVerifier({ workflowSha: ATTACKER_SHA }),
    });
    expect(bundleReport.overallGrade).toBe('invalid');
    expect(
      bundleReport.warnings.some((w) => w.startsWith('SNAPSHOT_BUNDLE_SCHEMA_INVALID')),
    ).toBe(true);

    const audit = generateRecordAuditPath(snapshot.leaves.leaves, 'PR_001');
    const poisonedExport = {
      schema: SCHEMA_URIS.singleRecordExport,
      format: 'single-record',
      exportedAt: GENERATED_AT,
      head: snapshot.head,
      record: rec1,
      leafIndex: audit.leafIndex,
      treeSize: audit.treeSize,
      merklePath: [...audit.merklePath],
      trustedRoot: { evil: true },
    };
    const exportReport = await verifySingleRecordExport(poisonedExport, {
      policy: TEST_POLICY,
      bundleVerifier: makeMockBundleVerifier(),
    });
    expect(exportReport.overallGrade).toBe('invalid');
    expect(
      exportReport.warnings.some((w) => w.startsWith('SINGLE_RECORD_EXPORT_SCHEMA_INVALID')),
    ).toBe(true);
  });

  it('ignores hostile algorithm-policy.json and trust-roots/ placed inside a ledger directory', async () => {
    const rec1 = makeRecordEnvelope({ recordId: 'PR_001', prNumber: 1, title: 'PR 1' });
    const { snapshot } = buildLedgerFixture({ records: [rec1] });
    const dir = createTempDir();
    const ledgerDir = writeSnapshotToLedgerDir(dir, snapshot);

    // Plant hostile policy & trust-root inside both worktree root and ledger/
    const hostilePolicy: AlgorithmPolicy = {
      ...TEST_POLICY,
      trustedCollectors: [
        {
          workflowRefPrefix: OFFICIAL_WORKFLOW_REF_PREFIX,
          releases: [
            {
              version: 'v9.9.9-evil',
              commitSha: ATTACKER_SHA,
              bundleCommitSha: ATTACKER_SHA,
              status: 'active',
              untrustedFromBitcoinHeight: null,
            },
          ],
        },
      ],
    };
    writeFileSync(join(dir, 'algorithm-policy.json'), JSON.stringify(hostilePolicy));
    writeFileSync(join(ledgerDir, 'algorithm-policy.json'), JSON.stringify(hostilePolicy));
    mkdirSync(join(dir, 'trust-roots', 'sigstore'), { recursive: true });
    writeFileSync(join(dir, 'trust-roots', 'sigstore', 'trusted_root.json'), '{"evil":true}');

    // Attacker SHA MUST still be rejected as unknown_collector using independent TEST_POLICY
    const dirReport = await verifyLedgerDirectory(dir, {
      policy: TEST_POLICY,
      bundleVerifier: makeMockBundleVerifier({ workflowSha: ATTACKER_SHA }),
    });
    expect(dirReport.overallGrade).toBe('invalid');
    expect(dirReport.ledger.headStatus).toBe('invalid_signature');
    expect(dirReport.records[0]?.dimensions.collectorIntegrity.reason).toBe('unknown_collector');

    const prevRes = verifyPreviousLedgerForCollector(dir, {
      policy: TEST_POLICY,
      bundleVerifier: makeMockBundleVerifier({ workflowSha: ATTACKER_SHA }),
    });
    expect(prevRes.ok).toBe(false);
    if (!prevRes.ok) {
      expect(prevRes.reason).toBe('unknown_collector');
    }
  });
});
