import {
  buildLedgerHeadStatement,
  computeGitCommitSha1,
  computeHeadBundleDigest,
  computeRecordsMerkleRoot,
  computeStatementLeafDigest,
  createDetachedOtsFile,
  GITHUB_API_ORIGIN,
  IN_TOTO_STATEMENT_TYPE,
  reconstructSignedGitCommit,
  SCHEMA_URIS,
  serializeOtsFile,
  type GitHubPrStatement,
  type LedgerHeadEnvelope,
  type Manifest,
  type OriginReceiptFile,
  type ProofIndex,
  type RecordEnvelope,
  type SnapshotBundle,
} from '@gitreceipt/protocol';

import type { LoadedArtifact } from '../types/verifier-contract.js';

function encodeUtf8Base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(bin);
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(bin);
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

interface SamplePrSeed {
  readonly recordId: string;
  readonly repoFullName: string;
  readonly repoId: number;
  readonly repoNodeId: string;
  readonly ownerId: number;
  readonly stars: number;
  readonly language: string;
  readonly prNumber: number;
  readonly title: string;
  readonly createdAt: string;
  readonly mergedAt: string;
  readonly capturedAt: string;
  readonly captureMode: 'incremental' | 'backfill';
  readonly additions: number;
  readonly deletions: number;
  readonly changedFiles: number;
  readonly headCommitSha: string;
  readonly treeSha: string;
  readonly parentSha: string;
  readonly upstreamStatus: 'alive' | 'archived' | 'gone';
  readonly upstreamDetail: 'ok' | 'archived' | 'private_or_deleted';
  readonly goneDetectedAt: string | null;
  readonly hasReceipt: boolean;
  readonly diffHexChar: string;
}

const SAMPLE_SEEDS: readonly SamplePrSeed[] = [
  {
    recordId: 'PR_kwDOExample01',
    repoFullName: 'vercel/next.js',
    repoId: 70107786,
    repoNodeId: 'MDEwOlJlcG9zaXRvcnk3MDEwNzc4Ng==',
    ownerId: 14985020,
    stars: 132400,
    language: 'TypeScript',
    prNumber: 74219,
    title: 'fix(turbopack): preserve source-map line offsets across CSS url rewrites',
    createdAt: '2026-11-12T08:14:00Z',
    mergedAt: '2026-11-14T16:42:11Z',
    capturedAt: '2026-11-14T17:05:00Z',
    captureMode: 'incremental',
    additions: 142,
    deletions: 38,
    changedFiles: 5,
    headCommitSha: '11223344556677889900aabbccddeeff00112233',
    treeSha: '223344556677889900aabbccddeeff0011223344',
    parentSha: '3344556677889900aabbccddeeff001122334455',
    upstreamStatus: 'alive',
    upstreamDetail: 'ok',
    goneDetectedAt: null,
    hasReceipt: true,
    diffHexChar: 'a',
  },
  {
    recordId: 'PR_kwDOExample02',
    repoFullName: 'vitejs/vite',
    repoId: 257485422,
    repoNodeId: 'MDEwOlJlcG9zaXRvcnkyNTc0ODU0MjI=',
    ownerId: 65625612,
    stars: 71800,
    language: 'TypeScript',
    prNumber: 19304,
    title: 'fix(worker): resolve nested module worker URLs under relative base paths',
    createdAt: '2026-11-28T11:02:00Z',
    mergedAt: '2026-12-01T09:19:45Z',
    capturedAt: '2026-12-01T09:40:00Z',
    captureMode: 'incremental',
    additions: 86,
    deletions: 19,
    changedFiles: 4,
    headCommitSha: '44556677889900aabbccddeeff00112233445566',
    treeSha: '556677889900aabbccddeeff0011223344556677',
    parentSha: '6677889900aabbccddeeff001122334455667788',
    upstreamStatus: 'alive',
    upstreamDetail: 'ok',
    goneDetectedAt: null,
    hasReceipt: true,
    diffHexChar: 'b',
  },
  {
    recordId: 'PR_kwDOExample03',
    repoFullName: 'sigstore/sigstore-js',
    repoId: 499402235,
    repoNodeId: 'R_kgDOHcRV-w',
    ownerId: 71096353,
    stars: 412,
    language: 'TypeScript',
    prNumber: 1388,
    title: 'fix(verify): reject trailing DER bytes when decoding ECDSA signatures',
    createdAt: '2026-10-03T15:20:00Z',
    mergedAt: '2026-10-05T18:11:09Z',
    capturedAt: '2026-11-01T04:00:00Z',
    captureMode: 'backfill',
    additions: 64,
    deletions: 11,
    changedFiles: 3,
    headCommitSha: '77889900aabbccddeeff00112233445566778899',
    treeSha: '889900aabbccddeeff0011223344556677889900',
    parentSha: '9900aabbccddeeff0011223344556677889900aa',
    upstreamStatus: 'archived',
    upstreamDetail: 'archived',
    goneDetectedAt: null,
    hasReceipt: true,
    diffHexChar: 'c',
  },
  {
    recordId: 'PR_kwDOExample04',
    repoFullName: 'example-org/legacy-cli',
    repoId: 391827364,
    repoNodeId: 'R_kgDOF1q-dA',
    ownerId: 99887766,
    stars: 184,
    language: 'Go',
    prNumber: 92,
    title: 'feat(parser): enforce strict bounds on varuint depth during decoding',
    createdAt: '2025-07-19T13:05:00Z',
    mergedAt: '2025-07-21T20:33:18Z',
    capturedAt: '2026-11-01T04:00:00Z',
    captureMode: 'backfill',
    additions: 118,
    deletions: 42,
    changedFiles: 6,
    headCommitSha: 'aabbccddeeff0011223344556677889900aabbcc',
    treeSha: 'bbccddeeff0011223344556677889900aabbccdd',
    parentSha: 'ccddeeff0011223344556677889900aabbccddee',
    upstreamStatus: 'gone',
    upstreamDetail: 'private_or_deleted',
    goneDetectedAt: '2026-12-10T02:15:00Z',
    hasReceipt: false,
    diffHexChar: 'd',
  },
];

/**
 * Generates a cryptographically self-consistent synthetic v0.2 showcase snapshot
 * (real RFC 6962 Merkle root, real canonical manifest/index/tombstones SHA-256,
 * real Git commit SHA-1 receipt bindings, and real OTS v1 binary proof)
 * clearly labeled as synthetic demo data so reviewers can inspect every UI state.
 */
export function buildSampleSnapshotArtifact(): LoadedArtifact {
  const contributorUserId = 42424242;
  const contributorLogin = 'octocat-demo';
  const generatedAt = '2026-12-18T12:00:00Z';
  const workflowSha = '89adabf0123456789abcdef0123456789abcdef0';
  const blockHeight = 928412;

  const receipts: OriginReceiptFile[] = [];
  const commitShaById = new Map<string, string>();

  for (const seed of SAMPLE_SEEDS) {
    const payload = `tree ${seed.treeSha}\nparent ${seed.parentSha}\nauthor Octocat Demo <octocat@users.noreply.github.com> 1763138531 +0000\ncommitter GitHub <noreply@github.com> 1763138531 +0000\n\n${seed.title}\n`;
    if (seed.hasReceipt) {
      const signature =
        '-----BEGIN PGP SIGNATURE-----\nSYNTHETIC-DEMO-WEB-FLOW-RECEIPT\n-----END PGP SIGNATURE-----\n';
      const reconstructed = reconstructSignedGitCommit(payload, signature);
      const commitSha = computeGitCommitSha1(reconstructed);
      commitShaById.set(seed.recordId, commitSha);
      receipts.push({
        schema: SCHEMA_URIS.originReceipt,
        recordId: seed.recordId,
        commitSha,
        payload,
        signature,
      });
    } else {
      commitShaById.set(seed.recordId, computeGitCommitSha1(payload));
    }
  }

  const records: RecordEnvelope[] = SAMPLE_SEEDS.map((seed) => {
    const mergeCommitSha = commitShaById.get(seed.recordId) ?? seed.headCommitSha;
    const statement: GitHubPrStatement = {
      _type: IN_TOTO_STATEMENT_TYPE,
      subject: [
        {
          name: `github:pr:${seed.repoId}:${seed.prNumber}`,
          digest: {
            sha256: seed.diffHexChar.repeat(64),
            sha384: seed.diffHexChar.repeat(96),
            sha3_256: seed.diffHexChar.repeat(64),
          },
        },
      ],
      predicateType: SCHEMA_URIS.githubPrPredicate,
      predicate: {
        capturedAt: seed.capturedAt,
        captureMode: seed.captureMode,
        collector: {
          workflowRef: 'gitreceipt/gitreceipt/.github/workflows/sync.yml@refs/tags/v0.2.0',
          workflowSha,
          apiOrigin: GITHUB_API_ORIGIN,
        },
        contributor: {
          platform: 'github',
          userId: contributorUserId,
          loginAtCapture: contributorLogin,
          accountType: 'User',
        },
        repository: {
          repoId: seed.repoId,
          nodeId: seed.repoNodeId,
          fullNameAtCapture: seed.repoFullName,
          ownerId: seed.ownerId,
          ownerType: 'Organization',
          isExternal: true,
          isFork: false,
          createdAt: '2018-01-01T00:00:00Z',
          starsAtCapture: seed.stars,
          primaryLanguage: seed.language,
          licenseSpdx: 'MIT',
        },
        pullRequest: {
          nodeId: seed.recordId,
          number: seed.prNumber,
          title: seed.title,
          state: 'MERGED',
          createdAt: seed.createdAt,
          mergedAt: seed.mergedAt,
          closedAt: seed.mergedAt,
          baseRefName: 'main',
          headCommitSha: seed.headCommitSha,
          mergeCommitSha,
          gitObjects: {
            mergeCommitTreeSha: seed.treeSha,
            mergeCommitParentShas: [seed.parentSha],
          },
          mergedBy: {
            userId: 500001,
            loginAtCapture: 'maintainer-bot',
          },
          authorAssociation: 'CONTRIBUTOR',
          additions: seed.additions,
          deletions: seed.deletions,
          changedFiles: seed.changedFiles,
          diffStatus: 'hashed',
          diffSizeBytes: (seed.additions + seed.deletions) * 48,
        },
        privateArchive: null,
      },
    };

    return {
      schema: SCHEMA_URIS.envelope,
      recordId: seed.recordId,
      revision: 1,
      canonicalization: 'rfc8785',
      statement,
      bundle: null,
      extraSignatures: [],
      temporalAnchors: [],
      latestObservation: {
        checkedAt: generatedAt,
        upstreamStatus: seed.upstreamStatus,
        upstreamDetail: seed.upstreamDetail,
        goneDetectedAt: seed.goneDetectedAt,
        lastKnownRepoFullName: seed.repoFullName,
      },
    };
  });

  const index: ProofIndex = SAMPLE_SEEDS.map((seed) => ({
    recordId: seed.recordId,
    repoFullName: seed.repoFullName,
    repoId: seed.repoId,
    repoCreatedAt: '2018-01-01T00:00:00Z',
    isFork: false,
    starsAtCapture: seed.stars,
    primaryLanguage: seed.language,
    prNumber: seed.prNumber,
    title: seed.title,
    state: 'MERGED',
    createdAt: seed.createdAt,
    mergedAt: seed.mergedAt,
    additions: seed.additions,
    deletions: seed.deletions,
    authorAssociation: 'CONTRIBUTOR',
    selfMerged: false,
    attested: true,
    anchorStatus: 'confirmed',
    bitcoinBlockHeight: blockHeight,
    hasWebFlowReceipt: seed.hasReceipt,
    upstreamStatus: seed.upstreamStatus,
    upstreamDetail: seed.upstreamDetail,
    recordPath: `ledger/records/${seed.recordId}.json`,
  }));

  const manifest: Manifest = {
    schema: SCHEMA_URIS.manifest,
    generatedAt,
    attestationMode: 'p1-attested',
    contributor: {
      userId: contributorUserId,
      login: contributorLogin,
    },
    syncState: {
      backfillCompleted: true,
      backfillCursorYear: null,
      backfillProgress: {
        discovered: SAMPLE_SEEDS.length,
        processed: SAMPLE_SEEDS.length,
      },
      lastIncrementalCursor: generatedAt,
      lastHeartbeatAt: generatedAt,
      lastProbeAt: generatedAt,
    },
    stats: {
      totalExternalMergedPRs: SAMPLE_SEEDS.length,
      attestedMergedPRs: SAMPLE_SEEDS.length,
      retainedUnverifiedCount: 0,
      uniqueExternalRepos: SAMPLE_SEEDS.length,
      anchoredRecords: SAMPLE_SEEDS.length,
      pendingAnchorRecords: 0,
      upstreamAliveRepos: 2,
      upstreamArchivedRepos: 1,
      upstreamGoneRepos: 1,
      latestConfirmedBitcoinBlock: blockHeight,
    },
    displayFilters: {
      theme: 'receipt',
      minStars: 0,
      topRepos: 10,
      excludeSelfMerged: false,
      blacklistedRepoIds: [],
      showStats: false,
      shownCount: SAMPLE_SEEDS.length,
      collectedCount: SAMPLE_SEEDS.length,
      attestedCount: SAMPLE_SEEDS.length,
    },
    policyVersion: '0.2.0',
  };

  const leafEntries = records.map((rec) => ({
    recordId: rec.recordId,
    leafDigest: computeStatementLeafDigest(rec.statement),
  }));
  const { sortedLeaves } = computeRecordsMerkleRoot(leafEntries);

  const headStatement = buildLedgerHeadStatement({
    headSeq: 4,
    generatedAt,
    contributorUserId,
    leaves: sortedLeaves,
    manifest,
    index,
    tombstones: [],
    prevHeadDigest: '7f6e5d4c3b2a1908f7e6d5c4b3a291807f6e5d4c3b2a1908f7e6d5c4b3a29180',
  });

  const headEnvelope: LedgerHeadEnvelope = {
    schema: SCHEMA_URIS.envelope,
    canonicalization: 'rfc8785',
    bundle: {
      mediaType: 'application/vnd.dev.sigstore.bundle.v0.3+json',
      dsseEnvelope: {
        payloadType: 'application/vnd.in-toto+json',
        payload: encodeUtf8Base64(JSON.stringify(headStatement)),
        signatures: [{ sig: 'SAMPLE_SYNTHETIC_SIGNATURE_PLACEHOLDER' }],
      },
      verificationMaterial: {
        tlogEntries: [
          {
            logIndex: '4467291880',
            integratedTime: String(Math.floor(Date.parse(generatedAt) / 1000) + 14),
          },
        ],
      },
    },
    extraSignatures: [],
    temporalAnchors: [],
  };

  const headDigest = computeHeadBundleDigest(headEnvelope);
  const otsFile = createDetachedOtsFile(hexToBytes(headDigest), {
    attestations: [{ type: 'bitcoin', height: blockHeight }],
    ops: [],
  });
  const otsBase64 = bytesToBase64(serializeOtsFile(otsFile));

  const snapshot: SnapshotBundle = {
    schema: SCHEMA_URIS.snapshotBundleV02,
    format: 'snapshot',
    generatedAt,
    head: headEnvelope,
    manifest,
    index,
    leaves: {
      schema: SCHEMA_URIS.leaves,
      hashAlgorithm: 'sha256',
      leaves: sortedLeaves.map((l) => ({ recordId: l.recordId, leafDigest: l.leafDigest })),
    },
    tombstones: [],
    records,
    proofs: {
      heads: [
        {
          headSeq: 4,
          headDigest,
          otsBase64,
          status: 'confirmed',
          bitcoinBlockHeight: blockHeight,
        },
      ],
      headers: [
        {
          schema: SCHEMA_URIS.bitcoinHeader,
          height: blockHeight,
          headerHex: `00000020${'00'.repeat(32)}${headDigest}f0a14369ffff001d12345678`,
          blockHash: '00000000000000000001a4f7c8e9d2b5341f0c7a8e92b1d4c6f5a8e7b9c2d104',
        },
      ],
    },
    receipts,
  };

  return {
    kind: 'snapshot',
    sourceLabel: 'Synthetic showcase snapshot (octocat-demo)',
    login: contributorLogin,
    isSample: true,
    raw: snapshot,
  };
}
