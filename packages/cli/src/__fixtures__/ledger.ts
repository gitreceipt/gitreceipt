import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  DEFAULT_ALGORITHM_POLICY,
  DEFAULT_POLICY_VERSION,
  GITHUB_API_ORIGIN,
  GITHUB_OIDC_ISSUER,
  IN_TOTO_STATEMENT_TYPE,
  OFFICIAL_WORKFLOW_REF_PREFIX,
  SCHEMA_URIS,
  buildLedgerHeadStatement,
  computeMultiHash,
  computeRecordsMerkleRoot,
  computeStatementLeafDigest,
  type AlgorithmPolicy,
  type GitHubPrStatement,
  type LedgerHeadEnvelope,
  type LedgerHeadStatement,
  type LeavesFile,
  type Manifest,
  type ProofIndex,
  type RecordEnvelope,
  type SnapshotBundle,
  type Tombstone,
} from '@gitreceipt/protocol';
import type { BundleVerifierFn, ExtractedFulcioOidcClaims } from '@gitreceipt/verifier-node';

export const TEST_RELEASE_SHA = '1111111111111111111111111111111111111111';
export const TEST_BUNDLE_SHA = '2222222222222222222222222222222222222222';
export const TEST_CONTRIBUTOR_USER_ID = 424242;
export const TEST_CONTRIBUTOR_LOGIN = 'alice';
export const TEST_GENERATED_AT = '2026-12-18T12:00:00Z';

export const TEST_POLICY: AlgorithmPolicy = {
  ...DEFAULT_ALGORITHM_POLICY,
  trustedCollectors: [
    {
      workflowRefPrefix: OFFICIAL_WORKFLOW_REF_PREFIX,
      releases: [
        {
          version: 'v0.1.0',
          commitSha: TEST_RELEASE_SHA,
          bundleCommitSha: TEST_BUNDLE_SHA,
          status: 'active',
          untrustedFromBitcoinHeight: null,
        },
      ],
    },
  ],
};

export interface MockRecordSpec {
  readonly recordId: string;
  readonly repoFullName: string;
  readonly repoId: number;
  readonly prNumber: number;
  readonly title: string;
  readonly diffText: string;
  readonly captureMode?: 'backfill' | 'incremental';
}

export interface SignedLedgerFixture {
  readonly head: LedgerHeadEnvelope;
  readonly headStatement: LedgerHeadStatement;
  readonly manifest: Manifest;
  readonly index: ProofIndex;
  readonly leaves: LeavesFile;
  readonly tombstones: readonly Tombstone[];
  readonly records: readonly RecordEnvelope[];
  readonly snapshotBundle: SnapshotBundle;
  readonly diffBytesByRecordId: ReadonlyMap<string, Uint8Array>;
}

export function makeMockBundleVerifier(overrides: {
  readonly oidc?: Partial<ExtractedFulcioOidcClaims>;
  readonly trustedTime?: string;
  readonly failReason?: string;
} = {}): BundleVerifierFn {
  return ({ rawBundle, trustedRoot }) => {
    if (overrides.failReason !== undefined) {
      return {
        ok: false,
        reason: overrides.failReason,
        trustedRootMeta: trustedRoot.meta,
      };
    }

    const dsse = rawBundle['dsseEnvelope'] as
      | { readonly payloadType?: string; readonly payload?: string }
      | undefined;
    if (dsse === undefined || typeof dsse.payload !== 'string') {
      return {
        ok: false,
        reason: 'missing dsseEnvelope payload',
        trustedRootMeta: trustedRoot.meta,
      };
    }

    const payloadBytes = new Uint8Array(Buffer.from(dsse.payload, 'base64'));
    const trustedTime = overrides.trustedTime ?? TEST_GENERATED_AT;

    return {
      ok: true,
      payloadType: dsse.payloadType ?? 'application/vnd.in-toto+json',
      payloadBytes,
      algorithms: ['ecdsa-p256-sha256'],
      oidc: {
        issuer: GITHUB_OIDC_ISSUER,
        buildSignerUri: `${OFFICIAL_WORKFLOW_REF_PREFIX}${TEST_RELEASE_SHA}`,
        buildSignerDigest: TEST_RELEASE_SHA,
        runnerEnvironment: 'github-hosted',
        sourceRepositoryOwnerId: String(TEST_CONTRIBUTOR_USER_ID),
        ...overrides.oidc,
      },
      time: {
        trustedTimeSource: 'rekor-v1-integrated-time',
        trustedTime,
        rekorLogIndex: '987654321',
        rekorIntegratedTime: trustedTime,
        allVerifiedTimestamps: [trustedTime],
      },
      trustedRootMeta: trustedRoot.meta,
    };
  };
}

function makeFakeSigstoreBundle(headStatement: LedgerHeadStatement): Record<string, unknown> {
  const payloadBase64 = Buffer.from(JSON.stringify(headStatement), 'utf8').toString('base64');
  return {
    mediaType: 'application/vnd.dev.sigstore.bundle.v0.3+json',
    verificationMaterial: {
      certificate: { rawBytes: 'ZmFrZS1jZXJ0' },
      tlogEntries: [{ logIndex: '987654321', integratedTime: '1797595200' }],
    },
    dsseEnvelope: {
      payloadType: 'application/vnd.in-toto+json',
      payload: payloadBase64,
      signatures: [{ sig: 'ZmFrZS1zaWc=' }],
    },
  };
}

export function buildSignedLedgerFixture(options: {
  readonly headSeq?: number;
  readonly generatedAt?: string;
  readonly prevHeadDigest?: string | null;
  readonly tombstones?: readonly Tombstone[];
  readonly records?: readonly MockRecordSpec[];
} = {}): SignedLedgerFixture {
  const headSeq = options.headSeq ?? 1;
  const generatedAt = options.generatedAt ?? TEST_GENERATED_AT;
  const prevHeadDigest = options.prevHeadDigest ?? null;
  const tombstones = [...(options.tombstones ?? [])];

  const specs: readonly MockRecordSpec[] = options.records ?? [
    {
      recordId: 'PR_kwDOAlpha001',
      repoFullName: 'octo-org/alpha',
      repoId: 1001,
      prNumber: 42,
      title: 'fix: handle edge case in alpha',
      diffText: 'diff --git a/a.ts b/a.ts\n+export const a = 1;\n',
      captureMode: 'incremental',
    },
    {
      recordId: 'PR_kwDOBeta002',
      repoFullName: 'octo-org/beta',
      repoId: 1002,
      prNumber: 77,
      title: 'feat: improve beta streaming',
      diffText: 'diff --git a/b.ts b/b.ts\n+export const b = 2;\n',
      captureMode: 'backfill',
    },
  ];

  const diffBytesByRecordId = new Map<string, Uint8Array>();
  const records: RecordEnvelope[] = [];
  const index: ProofIndex = [];

  for (const spec of specs) {
    const diffBytes = new TextEncoder().encode(spec.diffText);
    diffBytesByRecordId.set(spec.recordId, diffBytes);
    const digests = computeMultiHash(diffBytes);

    const statement: GitHubPrStatement = {
      _type: IN_TOTO_STATEMENT_TYPE,
      subject: [
        {
          name: `github:pr:${spec.recordId}`,
          digest: {
            sha256: digests.sha256,
            sha384: digests.sha384,
            sha3_256: digests.sha3_256,
          },
        },
      ],
      predicateType: SCHEMA_URIS.githubPrPredicate,
      predicate: {
        capturedAt: generatedAt,
        captureMode: spec.captureMode ?? 'incremental',
        collector: {
          workflowRef: `${OFFICIAL_WORKFLOW_REF_PREFIX}${TEST_RELEASE_SHA}`,
          workflowSha: TEST_RELEASE_SHA,
          apiOrigin: GITHUB_API_ORIGIN,
        },
        contributor: {
          platform: 'github',
          userId: TEST_CONTRIBUTOR_USER_ID,
          loginAtCapture: TEST_CONTRIBUTOR_LOGIN,
          accountType: 'User',
        },
        repository: {
          repoId: spec.repoId,
          nodeId: `R_kgDO_${String(spec.repoId)}`,
          fullNameAtCapture: spec.repoFullName,
          ownerId: 999000 + spec.repoId,
          ownerType: 'Organization',
          isExternal: true,
          isFork: false,
          createdAt: '2020-01-01T00:00:00Z',
          starsAtCapture: 500,
          primaryLanguage: 'TypeScript',
          licenseSpdx: 'MIT',
        },
        pullRequest: {
          nodeId: spec.recordId,
          number: spec.prNumber,
          title: spec.title,
          state: 'MERGED',
          createdAt: '2026-11-01T10:00:00Z',
          mergedAt: '2026-11-02T12:00:00Z',
          closedAt: '2026-11-02T12:00:00Z',
          baseRefName: 'main',
          headCommitSha: 'a'.repeat(40),
          mergeCommitSha: 'b'.repeat(40),
          gitObjects: {
            mergeCommitTreeSha: 'c'.repeat(40),
            mergeCommitParentShas: ['d'.repeat(40)],
          },
          mergedBy: {
            userId: 888888,
            loginAtCapture: 'maintainer',
          },
          authorAssociation: 'CONTRIBUTOR',
          additions: 12,
          deletions: 2,
          changedFiles: 1,
          diffStatus: 'hashed',
          diffSizeBytes: diffBytes.byteLength,
          githubWebFlowReceipt: null,
        },
        privateArchive: null,
      },
    };

    const envelope: RecordEnvelope = {
      schema: SCHEMA_URIS.envelope,
      recordId: spec.recordId,
      revision: 1,
      canonicalization: 'rfc8785',
      statement,
      bundle: null,
      extraSignatures: [],
      temporalAnchors: [],
      latestObservation: {
        checkedAt: generatedAt,
        upstreamStatus: 'alive',
        upstreamDetail: 'ok',
        goneDetectedAt: null,
        lastKnownRepoFullName: spec.repoFullName,
      },
    };

    records.push(envelope);
    index.push({
      recordId: spec.recordId,
      repoFullName: spec.repoFullName,
      repoId: spec.repoId,
      repoCreatedAt: '2020-01-01T00:00:00Z',
      isFork: false,
      starsAtCapture: 500,
      primaryLanguage: 'TypeScript',
      prNumber: spec.prNumber,
      title: spec.title,
      state: 'MERGED',
      createdAt: '2026-11-01T10:00:00Z',
      mergedAt: '2026-11-02T12:00:00Z',
      additions: 12,
      deletions: 2,
      authorAssociation: 'CONTRIBUTOR',
      selfMerged: false,
      attested: true,
      anchorStatus: 'none',
      bitcoinBlockHeight: null,
      hasWebFlowReceipt: false,
      upstreamStatus: 'alive',
      upstreamDetail: 'ok',
      recordPath: `ledger/records/${spec.recordId}.json`,
    });
  }

  const rawLeaves = records.map((rec) => ({
    recordId: rec.recordId,
    leafDigest: computeStatementLeafDigest(rec.statement),
  }));
  const { sortedLeaves } = computeRecordsMerkleRoot(rawLeaves);

  const leaves: LeavesFile = {
    schema: SCHEMA_URIS.leaves,
    hashAlgorithm: 'sha256',
    leaves: [...sortedLeaves],
  };

  const uniqueRepoIds = new Set(records.map((r) => r.statement!.predicate.repository.repoId));
  const manifest: Manifest = {
    schema: SCHEMA_URIS.manifest,
    generatedAt,
    attestationMode: 'p1-attested',
    contributor: {
      userId: TEST_CONTRIBUTOR_USER_ID,
      login: TEST_CONTRIBUTOR_LOGIN,
    },
    syncState: {
      backfillCompleted: true,
      backfillCursorYear: null,
      backfillProgress: {
        discovered: records.length,
        processed: records.length,
      },
      lastIncrementalCursor: generatedAt,
      lastHeartbeatAt: generatedAt,
      lastProbeAt: generatedAt,
    },
    stats: {
      totalExternalMergedPRs: records.length,
      attestedMergedPRs: records.length,
      retainedUnverifiedCount: 0,
      uniqueExternalRepos: uniqueRepoIds.size,
      anchoredRecords: 0,
      pendingAnchorRecords: 0,
      upstreamAliveRepos: uniqueRepoIds.size,
      upstreamArchivedRepos: 0,
      upstreamGoneRepos: 0,
      latestConfirmedBitcoinBlock: null,
    },
    displayFilters: {
      theme: 'receipt',
      minStars: 0,
      topRepos: 5,
      excludeSelfMerged: true,
      blacklistedRepoIds: [],
      showStats: false,
      shownCount: records.length,
      collectedCount: records.length,
      attestedCount: records.length,
    },
    policyVersion: DEFAULT_POLICY_VERSION,
  };

  const headStatement = buildLedgerHeadStatement({
    headSeq,
    generatedAt,
    contributorUserId: TEST_CONTRIBUTOR_USER_ID,
    leaves: sortedLeaves,
    manifest,
    index,
    tombstones,
    prevHeadDigest,
  });

  const head: LedgerHeadEnvelope = {
    schema: SCHEMA_URIS.envelope,
    canonicalization: 'rfc8785',
    bundle: makeFakeSigstoreBundle(headStatement),
    extraSignatures: [],
    temporalAnchors: [],
  };

  const snapshotBundle: SnapshotBundle = {
    schema: SCHEMA_URIS.snapshotBundle,
    format: 'snapshot',
    generatedAt,
    head,
    manifest,
    index,
    leaves,
    tombstones,
    records,
  };

  return {
    head,
    headStatement,
    manifest,
    index,
    leaves,
    tombstones,
    records,
    snapshotBundle,
    diffBytesByRecordId,
  };
}

export async function writeLedgerFixtureToDir(
  rootDir: string,
  fixture: SignedLedgerFixture,
): Promise<string> {
  const ledgerDir = path.join(rootDir, 'ledger');
  const recordsDir = path.join(ledgerDir, 'records');
  const tombstonesDir = path.join(ledgerDir, 'tombstones');
  await mkdir(recordsDir, { recursive: true });
  await mkdir(tombstonesDir, { recursive: true });

  await writeFile(
    path.join(ledgerDir, 'head.json'),
    `${JSON.stringify(fixture.head, null, 2)}\n`,
    'utf8',
  );
  await writeFile(
    path.join(ledgerDir, 'manifest.json'),
    `${JSON.stringify(fixture.manifest, null, 2)}\n`,
    'utf8',
  );
  await writeFile(
    path.join(ledgerDir, 'index.json'),
    `${JSON.stringify(fixture.index, null, 2)}\n`,
    'utf8',
  );
  await writeFile(
    path.join(ledgerDir, 'leaves.json'),
    `${JSON.stringify(fixture.leaves, null, 2)}\n`,
    'utf8',
  );
  await writeFile(
    path.join(ledgerDir, 'snapshot-bundle.json'),
    `${JSON.stringify(fixture.snapshotBundle, null, 2)}\n`,
    'utf8',
  );

  for (const record of fixture.records) {
    await writeFile(
      path.join(recordsDir, `${record.recordId}.json`),
      `${JSON.stringify(record, null, 2)}\n`,
      'utf8',
    );
  }

  for (const tombstone of fixture.tombstones) {
    await writeFile(
      path.join(tombstonesDir, `${tombstone.recordId}.json`),
      `${JSON.stringify(tombstone, null, 2)}\n`,
      'utf8',
    );
  }

  return ledgerDir;
}
