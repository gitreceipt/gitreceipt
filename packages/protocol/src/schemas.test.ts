import { describe, expect, it } from 'vitest';

import {
  DEFAULT_POLICY_VERSION,
  DEFAULT_THEME,
  GITHUB_API_ORIGIN,
  IN_TOTO_STATEMENT_TYPE,
  LEGACY_SCHEMA_URIS,
  OFFICIAL_WORKFLOW_REF_PREFIX,
  OFFICIAL_WORKFLOW_USES_PREFIX,
  SCHEMA_URIS,
  SUPPORTED_THEMES,
} from './constants.js';
import { canonicalize } from './canonicalize.js';
import { computeStatementLeafDigest } from './merkle.js';
import {
  SyncWorkflowInputsSchema,
  ThemeNameSchema,
  parseRepoIdList,
  parseSyncWorkflowInputsFromEnv,
} from './schemas/inputs.js';
import { exportJsonSchemas } from './schemas/json-schema.js';
import {
  BitcoinBlockHeaderRecordSchema,
  LedgerHeadEnvelopeSchema,
  ManifestSchema,
  OriginReceiptFileSchema,
  ProofIndexSchema,
  RecordEnvelopeSchema,
  SingleRecordExportSchema,
  SnapshotBundleSchema,
  StatsOnlyLedgerSchema,
  TombstoneSchema,
} from './schemas/ledger.js';
import {
  AlgorithmPolicySchema,
  DEFAULT_ALGORITHM_POLICY,
  computeOverallGrade,
  evaluateCollectorTrust,
  evaluateSignatureAlgorithm,
  normalizeWorkflowRef,
  type AlgorithmPolicy,
} from './schemas/policy.js';
import { GitHubPrStatementSchema, LedgerHeadStatementSchema } from './schemas/statement.js';

const SHA256_A = 'a'.repeat(64);
const SHA256_B = 'b'.repeat(64);
const SHA256_C = 'c'.repeat(64);
const SHA384_A = 'd'.repeat(96);
const GIT_SHA_1 = '1'.repeat(40);
const GIT_SHA_2 = '2'.repeat(40);
const GIT_SHA_3 = '3'.repeat(40);
const ISO_NOW = '2026-12-18T12:00:00Z';

function makePrStatement(overrides?: {
  diffStatus?: 'hashed' | 'too_large' | 'unavailable';
  digest?: Record<string, string>;
  subjectName?: string;
  mergeCommitSha?: string | null;
  mergedBy?: { userId: number | null; loginAtCapture: string } | null;
}) {
  const diffStatus = overrides?.diffStatus ?? 'hashed';
  const digest =
    overrides?.digest ??
    (diffStatus === 'hashed'
      ? { sha256: SHA256_A, sha384: SHA384_A, sha3_256: SHA256_B }
      : { gitCommit: GIT_SHA_1 });

  return {
    _type: IN_TOTO_STATEMENT_TYPE,
    subject: [
      {
        name: overrides?.subjectName ?? 'github:pr:PR_kwDO_001',
        digest,
      },
    ],
    predicateType: SCHEMA_URIS.githubPrPredicate,
    predicate: {
      capturedAt: ISO_NOW,
      captureMode: 'backfill' as const,
      collector: {
        workflowRef: `${OFFICIAL_WORKFLOW_REF_PREFIX}${GIT_SHA_1}`,
        workflowSha: GIT_SHA_1,
        apiOrigin: GITHUB_API_ORIGIN,
      },
      contributor: {
        platform: 'github' as const,
        userId: 12345,
        loginAtCapture: 'octocat',
        accountType: 'User' as const,
      },
      repository: {
        repoId: 98765,
        nodeId: 'R_kgDO_001',
        fullNameAtCapture: 'upstream/repo',
        ownerId: 54321,
        ownerType: 'Organization' as const,
        isExternal: true,
        isFork: false,
        createdAt: '2020-01-01T00:00:00Z',
        starsAtCapture: 4200,
        primaryLanguage: 'TypeScript',
        licenseSpdx: 'MIT',
      },
      pullRequest: {
        nodeId: 'PR_kwDO_001',
        number: 42,
        title: 'Fix RFC 8785 edge case',
        state: 'MERGED' as const,
        createdAt: '2026-12-10T10:00:00Z',
        mergedAt: '2026-12-11T15:30:00Z',
        closedAt: '2026-12-11T15:30:00Z',
        baseRefName: 'main',
        headCommitSha: GIT_SHA_2,
        mergeCommitSha: overrides && 'mergeCommitSha' in overrides ? overrides.mergeCommitSha : GIT_SHA_1,
        gitObjects: {
          mergeCommitTreeSha: GIT_SHA_3,
          mergeCommitParentShas: [GIT_SHA_2],
        },
        mergedBy:
          overrides && 'mergedBy' in overrides
            ? overrides.mergedBy
            : { userId: 777, loginAtCapture: 'maintainer' },
        authorAssociation: 'CONTRIBUTOR' as const,
        additions: 120,
        deletions: 14,
        changedFiles: 3,
        diffStatus,
        diffSizeBytes: diffStatus === 'hashed' ? 4096 : null,
      },
      privateArchive: null,
    },
  };
}

function makeManifest() {
  return {
    schema: SCHEMA_URIS.manifest,
    generatedAt: ISO_NOW,
    attestationMode: 'p1-attested' as const,
    contributor: {
      userId: 12345,
      login: 'octocat',
    },
    syncState: {
      backfillCompleted: true,
      backfillCursorYear: null,
      backfillProgress: { discovered: 1, processed: 1 },
      lastIncrementalCursor: ISO_NOW,
      lastHeartbeatAt: ISO_NOW,
      lastProbeAt: ISO_NOW,
    },
    stats: {
      totalExternalMergedPRs: 1,
      attestedMergedPRs: 1,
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
      theme: 'github' as const,
      minStars: 0,
      topRepos: 5,
      excludeSelfMerged: true,
      blacklistedRepoIds: [],
      showStats: false,
      shownCount: 1,
      collectedCount: 1,
      attestedCount: 1,
    },
    policyVersion: DEFAULT_POLICY_VERSION,
  };
}

function makeProofIndex() {
  return [
    {
      recordId: 'PR_kwDO_001',
      repoFullName: 'upstream/repo',
      repoId: 98765,
      repoCreatedAt: '2020-01-01T00:00:00Z',
      isFork: false,
      starsAtCapture: 4200,
      primaryLanguage: 'TypeScript',
      prNumber: 42,
      title: 'Fix RFC 8785 edge case',
      state: 'MERGED' as const,
      createdAt: '2026-12-10T10:00:00Z',
      mergedAt: '2026-12-11T15:30:00Z',
      additions: 120,
      deletions: 14,
      authorAssociation: 'CONTRIBUTOR' as const,
      selfMerged: false,
      attested: true,
      anchorStatus: 'none' as const,
      bitcoinBlockHeight: null,
      hasWebFlowReceipt: false,
      upstreamStatus: 'alive' as const,
      upstreamDetail: 'ok' as const,
      recordPath: 'ledger/records/PR_kwDO_001.json',
    },
  ];
}

function makeRecordEnvelope() {
  return {
    schema: SCHEMA_URIS.envelope,
    recordId: 'PR_kwDO_001',
    revision: 1,
    canonicalization: 'rfc8785' as const,
    statement: makePrStatement(),
    bundle: null,
    latestObservation: {
      checkedAt: ISO_NOW,
      upstreamStatus: 'alive' as const,
      upstreamDetail: 'ok' as const,
      goneDetectedAt: null,
      lastKnownRepoFullName: 'upstream/repo',
    },
  };
}

describe('GitHubPrStatementSchema', () => {
  it('accepts valid hashed triple-hash statement and nullable mergedBy / mergeCommitSha', () => {
    const stmt = makePrStatement({ mergedBy: null, mergeCommitSha: null });
    expect(GitHubPrStatementSchema.parse(stmt).predicate.pullRequest.diffStatus).toBe('hashed');
  });

  it('accepts too_large and unavailable statements with fallback gitCommit digest', () => {
    const tooLarge = makePrStatement({ diffStatus: 'too_large' });
    const unavailable = makePrStatement({ diffStatus: 'unavailable' });
    expect(GitHubPrStatementSchema.parse(tooLarge).subject[0]?.digest).toEqual({
      gitCommit: GIT_SHA_1,
    });
    expect(GitHubPrStatementSchema.parse(unavailable).subject[0]?.digest).toEqual({
      gitCommit: GIT_SHA_1,
    });
  });

  it('rejects diffStatus/digest mismatches, empty digest, and subject name mismatch', () => {
    // hashed with gitCommit fallback -> reject
    expect(() =>
      GitHubPrStatementSchema.parse(
        makePrStatement({ diffStatus: 'hashed', digest: { gitCommit: GIT_SHA_1 } }),
      ),
    ).toThrow(/triple-hash/);

    // too_large with triple-hash -> reject
    expect(() =>
      GitHubPrStatementSchema.parse(
        makePrStatement({
          diffStatus: 'too_large',
          digest: { sha256: SHA256_A, sha384: SHA384_A, sha3_256: SHA256_B },
        }),
      ),
    ).toThrow(/fallback gitCommit/);

    // unavailable with empty digest -> reject (in-toto v1 requires non-empty digest)
    expect(() =>
      GitHubPrStatementSchema.parse(makePrStatement({ diffStatus: 'unavailable', digest: {} })),
    ).toThrow();

    // subject name mismatch with pullRequest.nodeId -> reject
    expect(() =>
      GitHubPrStatementSchema.parse(makePrStatement({ subjectName: 'github:pr:PR_WRONG' })),
    ).toThrow(/must match/);
  });
});

describe('LedgerHeadStatementSchema', () => {
  it('accepts valid head statement where subject.digest.sha256 === recordsMerkleRoot', () => {
    const head = {
      _type: IN_TOTO_STATEMENT_TYPE,
      subject: [{ name: 'gitreceipt:ledger:12345', digest: { sha256: SHA256_A } }],
      predicateType: SCHEMA_URIS.ledgerHeadPredicate,
      predicate: {
        headSeq: 1,
        generatedAt: ISO_NOW,
        contributorUserId: 12345,
        recordCount: 1,
        recordsMerkleRoot: SHA256_A,
        manifestSha256: SHA256_B,
        indexSha256: SHA256_C,
        tombstonesSha256: SHA256_A,
        prevHeadDigest: null,
      },
    };
    expect(LedgerHeadStatementSchema.parse(head).predicate.headSeq).toBe(1);
  });

  it('rejects subject.digest.sha256 mismatch with recordsMerkleRoot or userId mismatch', () => {
    const base = {
      _type: IN_TOTO_STATEMENT_TYPE,
      subject: [{ name: 'gitreceipt:ledger:12345', digest: { sha256: SHA256_B } }],
      predicateType: SCHEMA_URIS.ledgerHeadPredicate,
      predicate: {
        headSeq: 1,
        generatedAt: ISO_NOW,
        contributorUserId: 12345,
        recordCount: 1,
        recordsMerkleRoot: SHA256_A,
        manifestSha256: SHA256_B,
        indexSha256: SHA256_C,
        tombstonesSha256: SHA256_A,
        prevHeadDigest: null,
      },
    };
    expect(() => LedgerHeadStatementSchema.parse(base)).toThrow(/recordsMerkleRoot/);

    const wrongUser = {
      ...base,
      subject: [{ name: 'gitreceipt:ledger:99999', digest: { sha256: SHA256_A } }],
    };
    expect(() => LedgerHeadStatementSchema.parse(wrongUser)).toThrow(/must match/);
  });
});

describe('Ledger domain schemas', () => {
  it('enforces RecordEnvelopeSchema statement/bundle exclusivity and recordId consistency', () => {
    // Valid statement-only (v0.1-lite)
    const stmtOnly = RecordEnvelopeSchema.parse(makeRecordEnvelope());
    expect(stmtOnly.extraSignatures).toEqual([]);
    expect(stmtOnly.temporalAnchors).toEqual([]);

    // Valid bundle-only (P2)
    const bundleOnly = RecordEnvelopeSchema.parse({
      ...makeRecordEnvelope(),
      statement: null,
      bundle: { mediaType: 'application/vnd.dev.sigstore.bundle.v0.3+json' },
    });
    expect(bundleOnly.statement).toBeNull();
    expect(bundleOnly.bundle).not.toBeNull();

    // Both null -> reject
    expect(() =>
      RecordEnvelopeSchema.parse({
        ...makeRecordEnvelope(),
        statement: null,
        bundle: null,
      }),
    ).toThrow(/at least one of `statement` or `bundle`/);

    // recordId mismatch with statement.predicate.pullRequest.nodeId -> reject
    expect(() =>
      RecordEnvelopeSchema.parse({
        ...makeRecordEnvelope(),
        recordId: 'PR_kwDO_DIFFERENT',
      }),
    ).toThrow(/must match statement.predicate.pullRequest.nodeId/);
  });

  it('validates ManifestSchema, ProofIndexSchema, StatsOnlyLedgerSchema, and TombstoneSchema', () => {
    expect(ManifestSchema.parse(makeManifest()).attestationMode).toBe('p1-attested');
    expect(() =>
      ManifestSchema.parse({ ...makeManifest(), extraUnauthorizedField: true }),
    ).toThrow();

    expect(ProofIndexSchema.parse(makeProofIndex())).toHaveLength(1);
    // OPEN PRs are forbidden in signed ProofIndexSchema
    expect(() =>
      ProofIndexSchema.parse([{ ...makeProofIndex()[0], state: 'OPEN' }]),
    ).toThrow();

    const statsOnly = {
      schema: SCHEMA_URIS.statsOnly,
      generatedAt: ISO_NOW,
      entries: [
        {
          nodeId: 'PR_kwDO_OPEN_1',
          repoFullName: 'upstream/repo',
          repoId: 98765,
          starsAtCapture: 4200,
          primaryLanguage: 'TypeScript',
          prNumber: 99,
          title: 'WIP open PR',
          state: 'OPEN' as const,
          createdAt: ISO_NOW,
          closedAt: null,
          additions: 10,
          deletions: 2,
          authorAssociation: 'CONTRIBUTOR' as const,
          attested: false as const,
          recordPath: null,
        },
      ],
      summary: {
        openCount: 1,
        closedUnmergedCount: 0,
        mergedCountAtGeneration: 1,
        mergeRate: 0.5,
        medianMergeTimeHours: 12.5,
      },
    };
    expect(StatsOnlyLedgerSchema.parse(statsOnly).entries).toHaveLength(1);
    expect(() =>
      StatsOnlyLedgerSchema.parse({
        ...statsOnly,
        entries: [{ ...statsOnly.entries[0], state: 'MERGED' }],
      }),
    ).toThrow();

    const tombstone = TombstoneSchema.parse({
      schema: SCHEMA_URIS.tombstone,
      recordId: 'PR_kwDO_002',
      retractedAt: ISO_NOW,
      reason: 'user_request',
      previousLeafDigest: SHA256_B,
    });
    expect(tombstone.reason).toBe('user_request');
  });

  it('validates SnapshotBundleSchema and strictly rejects embedded trust roots or policy fields', () => {
    const envelope = makeRecordEnvelope();
    const leafDigest = computeStatementLeafDigest(envelope.statement);
    const head = LedgerHeadEnvelopeSchema.parse({
      schema: SCHEMA_URIS.envelope,
      canonicalization: 'rfc8785',
      bundle: { mediaType: 'application/vnd.dev.sigstore.bundle.v0.3+json' },
    });
    const snapshot = {
      schema: SCHEMA_URIS.snapshotBundle,
      format: 'snapshot' as const,
      generatedAt: ISO_NOW,
      head,
      manifest: makeManifest(),
      index: makeProofIndex(),
      leaves: {
        schema: SCHEMA_URIS.leaves,
        hashAlgorithm: 'sha256' as const,
        leaves: [{ recordId: 'PR_kwDO_001', leafDigest }],
      },
      tombstones: [],
      records: [envelope],
    };

    expect(SnapshotBundleSchema.parse(snapshot).records).toHaveLength(1);

    // Hard security invariant: SnapshotBundle MUST NOT accept embedded policy or trustRoot
    expect(() =>
      SnapshotBundleSchema.parse({ ...snapshot, trustedRoot: {} }),
    ).toThrow();
    expect(() =>
      SnapshotBundleSchema.parse({ ...snapshot, algorithmPolicy: DEFAULT_ALGORITHM_POLICY }),
    ).toThrow();
  });
});

describe('parseSyncWorkflowInputsFromEnv', () => {
  it('exposes the v3 theme registry and returns spec-compliant defaults for empty env', () => {
    expect(DEFAULT_THEME).toBe('receipt');
    expect(SUPPORTED_THEMES).toEqual(['receipt', 'portfolio', 'stamp', 'github', 'emission', 'rail']);
    expect(SyncWorkflowInputsSchema.parse({}).theme).toBe('receipt');
    expect(SyncWorkflowInputsSchema.parse({}).includeStatsOnly).toBe(false);
    expect(parseSyncWorkflowInputsFromEnv({})).toEqual({
      theme: 'receipt',
      locale: 'en',
      minStars: 0,
      topRepos: 5,
      excludeSelfMerged: true,
      excludeRepoIds: [],
      includeStatsOnly: false,
      showStats: false,
      includeOriginReceipt: true,
      year: null,
      orgs: [],
      languages: [],
      featuredPrs: 0,
      pinPrs: [],
      accent: null,
      customTitle: null,
      syncReadmeFeatured: false,
    });
  });

  it('normalizes simplified Chinese card locales and rejects unknown languages', () => {
    expect(parseSyncWorkflowInputsFromEnv({ INPUT_LOCALE: 'zh-cn' }).locale).toBe('zh-CN');
    expect(() => parseSyncWorkflowInputsFromEnv({ INPUT_LOCALE: 'bogus' })).toThrow('locale');
  });

  it('parses all supported themes and rejects retired or unknown themes', () => {
    for (const theme of SUPPORTED_THEMES) {
      expect(ThemeNameSchema.parse(theme)).toBe(theme);
      expect(parseSyncWorkflowInputsFromEnv({ INPUT_THEME: ` ${theme} ` }).theme).toBe(theme);
    }
    expect(() => ThemeNameSchema.parse('swiss')).toThrow();
    expect(() => ThemeNameSchema.parse('terminal')).toThrow();
    expect(() => parseSyncWorkflowInputsFromEnv({ INPUT_THEME: 'swiss' })).toThrow();
    expect(() => parseSyncWorkflowInputsFromEnv({ INPUT_THEME: 'terminal' })).toThrow();
  });

  it('parses valid explicit inputs, trims whitespace, and deduplicates/sorts exclude_repo_ids', () => {
    expect(
      parseSyncWorkflowInputsFromEnv({
        INPUT_THEME: ' emission ',
        INPUT_LOCALE: ' zh ',
        INPUT_MIN_STARS: ' 100 ',
        INPUT_TOP_REPOS: '12',
        INPUT_EXCLUDE_SELF_MERGED: 'FALSE',
        INPUT_EXCLUDE_REPO_IDS: ' 300, 10, 300 , 42 ',
        INPUT_INCLUDE_STATS_ONLY: 'true',
        INPUT_SHOW_STATS: 'true',
      }),
    ).toEqual({
      theme: 'emission',
      locale: 'zh-CN',
      minStars: 100,
      topRepos: 12,
      excludeSelfMerged: false,
      excludeRepoIds: [10, 42, 300],
      includeStatsOnly: true,
      showStats: true,
      includeOriginReceipt: true,
      year: null,
      orgs: [],
      languages: [],
      featuredPrs: 0,
      pinPrs: [],
      accent: null,
      customTitle: null,
      syncReadmeFeatured: false,
    });
    expect(
      parseSyncWorkflowInputsFromEnv({
        INPUT_THEME: 'portfolio',
        INPUT_YEAR: '2026',
        INPUT_ORGS: '@Vercel, rust-lang, vercel',
        INPUT_LANGUAGES: 'Rust, TypeScript, rust',
        INPUT_PIN_PRS: 'vercel/next.js#74218, golang/go#71042, VERCEL/NEXT.JS#74218',
        INPUT_ACCENT: ' #1D4ED8 ',
        INPUT_TITLE: 'Systems & Rust Contributions',
        INPUT_SYNC_README_FEATURED: 'true',
      }),
    ).toMatchObject({
      theme: 'portfolio',
      year: 2026,
      orgs: ['vercel', 'rust-lang'],
      languages: ['Rust', 'TypeScript'],
      featuredPrs: 2,
      pinPrs: ['vercel/next.js#74218', 'golang/go#71042'],
      accent: '#1d4ed8',
      customTitle: 'Systems & Rust Contributions',
      syncReadmeFeatured: true,
    });
    expect(parseSyncWorkflowInputsFromEnv({ INPUT_THEME: 'portfolio' }).featuredPrs).toBe(3);
    expect(
      parseSyncWorkflowInputsFromEnv({ INPUT_THEME: 'portfolio', INPUT_FEATURED_PRS: '0' })
        .featuredPrs,
    ).toBe(0);
    expect(
      parseSyncWorkflowInputsFromEnv({ INPUT_INCLUDE_STATS_ONLY: 'false' }).includeStatsOnly,
    ).toBe(false);
  });

  it('rejects shell/expression injection attempts and out-of-range values', () => {
    expect(() => parseSyncWorkflowInputsFromEnv({ INPUT_THEME: 'receipt; rm -rf /' })).toThrow();
    expect(() => parseSyncWorkflowInputsFromEnv({ INPUT_THEME: 'dark' })).toThrow();
    expect(() => parseSyncWorkflowInputsFromEnv({ INPUT_MIN_STARS: '-5' })).toThrow();
    expect(() => parseSyncWorkflowInputsFromEnv({ INPUT_MIN_STARS: '10; echo pwn' })).toThrow();
    expect(() => parseSyncWorkflowInputsFromEnv({ INPUT_MIN_STARS: '1.5' })).toThrow();
    expect(() => parseSyncWorkflowInputsFromEnv({ INPUT_TOP_REPOS: '0' })).toThrow();
    expect(() => parseSyncWorkflowInputsFromEnv({ INPUT_TOP_REPOS: '21' })).toThrow();
    expect(() => parseSyncWorkflowInputsFromEnv({ INPUT_EXCLUDE_SELF_MERGED: 'yes' })).toThrow();
    expect(() => parseSyncWorkflowInputsFromEnv({ INPUT_SHOW_STATS: '$(id)' })).toThrow();
    expect(() => parseRepoIdList('123, 0')).toThrow();
    expect(() => parseRepoIdList('123; curl evil.com')).toThrow();
    expect(() => parseRepoIdList('123,')).toThrow();
    expect(() => parseRepoIdList('abc')).toThrow();
    expect(() =>
      SyncWorkflowInputsSchema.parse({ customTitle: 'Line1\nLine2' }),
    ).toThrow();
    expect(() =>
      SyncWorkflowInputsSchema.parse({ customTitle: 'Safe\u202Ertl' }),
    ).toThrow();
    expect(() =>
      SyncWorkflowInputsSchema.parse({ customTitle: 'Bell\x07title' }),
    ).toThrow();
    expect(
      parseSyncWorkflowInputsFromEnv({ INPUT_TITLE: 'Line1\nLine2\u202E' }).customTitle,
    ).toBe('Line1 Line2');
  });
});

describe('Collector trust and signature algorithm policy evaluation', () => {
  const activeSha = '1'.repeat(40);
  const deprecatedSha = '2'.repeat(40);
  const revokedSha = '3'.repeat(40);
  const revokedNoHeightSha = '4'.repeat(40);
  const unknownSha = '5'.repeat(40);
  const bundleSha = '9'.repeat(40);

  const policy: AlgorithmPolicy = AlgorithmPolicySchema.parse({
    policyVersion: '2026.12',
    signatures: {
      'ecdsa-p256-sha256': { status: 'active', sunsetBitcoinHeight: null },
      'ecdsa-sunset': { status: 'deprecated', sunsetBitcoinHeight: 900_000 },
      'rsa-1024': { status: 'revoked', sunsetBitcoinHeight: 800_000 },
      'ml-dsa-65': { status: 'reserved' },
    },
    trustedCollectors: [
      {
        workflowRefPrefix: OFFICIAL_WORKFLOW_REF_PREFIX,
        releases: [
          {
            version: '0.1.0',
            commitSha: activeSha,
            bundleCommitSha: bundleSha,
            status: 'active',
            untrustedFromBitcoinHeight: null,
          },
          {
            version: '0.0.9',
            commitSha: deprecatedSha,
            bundleCommitSha: bundleSha,
            status: 'deprecated',
            untrustedFromBitcoinHeight: null,
          },
          {
            version: '0.0.8',
            commitSha: revokedSha,
            bundleCommitSha: bundleSha,
            status: 'revoked',
            untrustedFromBitcoinHeight: 880_000,
          },
          {
            version: '0.0.7',
            commitSha: revokedNoHeightSha,
            bundleCommitSha: bundleSha,
            status: 'revoked',
            untrustedFromBitcoinHeight: null,
          },
        ],
      },
    ],
  });

  describe('evaluateCollectorTrust', () => {
    it('normalizes Fulcio .9 https://github.com/ prefix and bare workflow refs consistently', () => {
      const bare = `${OFFICIAL_WORKFLOW_USES_PREFIX}${activeSha}`;
      const full = `${OFFICIAL_WORKFLOW_REF_PREFIX}${activeSha}`;
      expect(normalizeWorkflowRef(bare)).toBe(full);
      expect(normalizeWorkflowRef(full)).toBe(full);

      expect(
        evaluateCollectorTrust({ policy, workflowRef: bare, workflowSha: activeSha }),
      ).toEqual({
        status: 'pass',
        collectorStatus: 'active',
        reason: null,
        warnings: [],
      });
      expect(
        evaluateCollectorTrust({ policy, workflowRef: full, workflowSha: activeSha }),
      ).toEqual({
        status: 'pass',
        collectorStatus: 'active',
        reason: null,
        warnings: [],
      });
    });

    it('handles active, deprecated, untrusted ref, and unknown collector statuses', () => {
      expect(
        evaluateCollectorTrust({
          policy,
          workflowRef: `${OFFICIAL_WORKFLOW_REF_PREFIX}${deprecatedSha}`,
          workflowSha: deprecatedSha,
        }),
      ).toEqual({
        status: 'pass',
        collectorStatus: 'deprecated',
        reason: 'deprecated_collector',
        warnings: ['COLLECTOR_DEPRECATED:0.0.9'],
      });

      expect(
        evaluateCollectorTrust({
          policy,
          workflowRef: `https://github.com/evil/fork/.github/workflows/sync.yml@${activeSha}`,
          workflowSha: activeSha,
        }),
      ).toMatchObject({
        status: 'fail',
        collectorStatus: 'unknown',
        reason: 'untrusted_workflow_ref',
      });

      expect(
        evaluateCollectorTrust({
          policy,
          workflowRef: `${OFFICIAL_WORKFLOW_REF_PREFIX}${unknownSha}`,
          workflowSha: unknownSha,
        }),
      ).toMatchObject({
        status: 'fail',
        collectorStatus: 'unknown',
        reason: 'unknown_collector',
      });
    });

    it('supports Day-2 self-OIDC-SHA trust without allowing revoked SHAs to bypass revocation', () => {
      // Unknown in policy, but matches verified current runner OIDC on official prefix -> pass
      expect(
        evaluateCollectorTrust({
          policy,
          workflowRef: `${OFFICIAL_WORKFLOW_REF_PREFIX}${unknownSha}`,
          workflowSha: unknownSha,
          currentRunnerOidc: {
            workflowRef: `${OFFICIAL_WORKFLOW_REF_PREFIX}${unknownSha}`,
            workflowSha: unknownSha,
          },
        }),
      ).toEqual({
        status: 'pass',
        collectorStatus: 'active',
        reason: null,
        warnings: [],
      });

      // Mismatched current runner SHA -> still unknown_collector
      expect(
        evaluateCollectorTrust({
          policy,
          workflowRef: `${OFFICIAL_WORKFLOW_REF_PREFIX}${unknownSha}`,
          workflowSha: unknownSha,
          currentRunnerOidc: {
            workflowRef: `${OFFICIAL_WORKFLOW_REF_PREFIX}${activeSha}`,
            workflowSha: activeSha,
          },
        }),
      ).toMatchObject({ status: 'fail', reason: 'unknown_collector' });

      // Untrusted current runner OIDC ref -> still unknown_collector
      expect(
        evaluateCollectorTrust({
          policy,
          workflowRef: `${OFFICIAL_WORKFLOW_REF_PREFIX}${unknownSha}`,
          workflowSha: unknownSha,
          currentRunnerOidc: {
            workflowRef: `https://github.com/attacker/repo/.github/workflows/sync.yml@${unknownSha}`,
            workflowSha: unknownSha,
          },
        }),
      ).toMatchObject({ status: 'fail', reason: 'unknown_collector' });

      // Explicitly revoked in policy CANNOT be bypassed by self-OIDC-SHA trust
      expect(
        evaluateCollectorTrust({
          policy,
          workflowRef: `${OFFICIAL_WORKFLOW_REF_PREFIX}${revokedSha}`,
          workflowSha: revokedSha,
          currentRunnerOidc: {
            workflowRef: `${OFFICIAL_WORKFLOW_REF_PREFIX}${revokedSha}`,
            workflowSha: revokedSha,
          },
        }),
      ).toMatchObject({ status: 'fail', collectorStatus: 'revoked', reason: 'revoked_collector' });
    });

    it('enforces v0.1-lite hard revocation and P2 height-aware revocation', () => {
      // Without Bitcoin height (v0.1-lite) -> always fail
      expect(
        evaluateCollectorTrust({
          policy,
          workflowRef: `${OFFICIAL_WORKFLOW_REF_PREFIX}${revokedSha}`,
          workflowSha: revokedSha,
        }),
      ).toEqual({
        status: 'fail',
        collectorStatus: 'revoked',
        reason: 'revoked_collector',
        warnings: ['COLLECTOR_REVOKED:0.0.8'],
      });

      // Strictly before untrustedFromBitcoinHeight -> pass with warning
      expect(
        evaluateCollectorTrust({
          policy,
          workflowRef: `${OFFICIAL_WORKFLOW_REF_PREFIX}${revokedSha}`,
          workflowSha: revokedSha,
          bitcoinBlockHeight: 879_999,
        }),
      ).toEqual({
        status: 'pass',
        collectorStatus: 'revoked',
        reason: 'revoked_collector_anchored_earlier',
        warnings: ['COLLECTOR_REVOKED_BUT_ANCHORED_EARLIER'],
      });

      // At or after untrustedFromBitcoinHeight -> fail
      expect(
        evaluateCollectorTrust({
          policy,
          workflowRef: `${OFFICIAL_WORKFLOW_REF_PREFIX}${revokedSha}`,
          workflowSha: revokedSha,
          bitcoinBlockHeight: 880_000,
        }),
      ).toMatchObject({ status: 'fail', collectorStatus: 'revoked', reason: 'revoked_collector' });

      // Revoked with untrustedFromBitcoinHeight === null -> always fail even with anchor
      expect(
        evaluateCollectorTrust({
          policy,
          workflowRef: `${OFFICIAL_WORKFLOW_REF_PREFIX}${revokedNoHeightSha}`,
          workflowSha: revokedNoHeightSha,
          bitcoinBlockHeight: 100_000,
        }),
      ).toMatchObject({ status: 'fail', collectorStatus: 'revoked', reason: 'revoked_collector' });
    });
  });

  describe('evaluateSignatureAlgorithm', () => {
    it('evaluates active, sunset (before/at/after height), revoked, reserved, and unknown algorithms', () => {
      expect(
        evaluateSignatureAlgorithm({ policy, algorithm: 'ecdsa-p256-sha256' }),
      ).toBe('pass');

      // Sunset algorithm: before height -> historical_valid; without/at/after -> rejected_deprecated_algo
      expect(
        evaluateSignatureAlgorithm({
          policy,
          algorithm: 'ecdsa-sunset',
          bitcoinBlockHeight: 899_999,
        }),
      ).toBe('historical_valid');
      expect(
        evaluateSignatureAlgorithm({
          policy,
          algorithm: 'ecdsa-sunset',
          bitcoinBlockHeight: 900_000,
        }),
      ).toBe('rejected_deprecated_algo');
      expect(
        evaluateSignatureAlgorithm({
          policy,
          algorithm: 'ecdsa-sunset',
          bitcoinBlockHeight: 900_001,
        }),
      ).toBe('rejected_deprecated_algo');
      expect(
        evaluateSignatureAlgorithm({
          policy,
          algorithm: 'ecdsa-sunset',
          bitcoinBlockHeight: null,
        }),
      ).toBe('rejected_deprecated_algo');

      // Revoked -> always rejected_deprecated_algo even if anchored earlier
      expect(
        evaluateSignatureAlgorithm({
          policy,
          algorithm: 'rsa-1024',
          bitcoinBlockHeight: 700_000,
        }),
      ).toBe('rejected_deprecated_algo');

      // Reserved & unknown -> fail
      expect(evaluateSignatureAlgorithm({ policy, algorithm: 'ml-dsa-65' })).toBe('fail');
      expect(evaluateSignatureAlgorithm({ policy, algorithm: 'unknown-algo' })).toBe('fail');

      // Offline-only anchor (anchorConfirmed: false) MUST NOT bypass sunset or revocation
      expect(
        evaluateSignatureAlgorithm({
          policy,
          algorithm: 'ecdsa-sunset',
          bitcoinBlockHeight: 899_999,
          anchorConfirmed: false,
        }),
      ).toBe('rejected_deprecated_algo');
      expect(
        evaluateCollectorTrust({
          policy,
          workflowRef: `${OFFICIAL_WORKFLOW_REF_PREFIX}${revokedSha}`,
          workflowSha: revokedSha,
          bitcoinBlockHeight: 879_999,
          anchorConfirmed: false,
        }),
      ).toMatchObject({ status: 'fail', collectorStatus: 'revoked', reason: 'revoked_collector' });

      // Negative, NaN, and non-integer bitcoinBlockHeight MUST NOT bypass revocation or sunset
      for (const badHeight of [-1, Number.NaN, 1.5, Number.NEGATIVE_INFINITY]) {
        expect(
          evaluateSignatureAlgorithm({
            policy,
            algorithm: 'ecdsa-sunset',
            bitcoinBlockHeight: badHeight,
          }),
        ).toBe('rejected_deprecated_algo');
        expect(
          evaluateCollectorTrust({
            policy,
            workflowRef: `${OFFICIAL_WORKFLOW_REF_PREFIX}${revokedSha}`,
            workflowSha: revokedSha,
            bitcoinBlockHeight: badHeight,
          }),
        ).toMatchObject({ status: 'fail', collectorStatus: 'revoked', reason: 'revoked_collector' });
      }
    });
  });

  describe('v0.2 schemas, inputs, and computeOverallGrade (D5)', () => {
    it('parses INPUT_INCLUDE_ORIGIN_RECEIPT=false and rejects invalid values', () => {
      expect(
        parseSyncWorkflowInputsFromEnv({ INPUT_INCLUDE_ORIGIN_RECEIPT: 'false' })
          .includeOriginReceipt,
      ).toBe(false);
      expect(() =>
        parseSyncWorkflowInputsFromEnv({ INPUT_INCLUDE_ORIGIN_RECEIPT: 'maybe' }),
      ).toThrow();
    });

    it('validates v0.2 BitcoinBlockHeaderRecordSchema, OriginReceiptFileSchema, SnapshotBundle v0.2, and SingleRecordExport v0.2', () => {
      const headerRec = BitcoinBlockHeaderRecordSchema.parse({
        schema: SCHEMA_URIS.bitcoinHeader,
        height: 358391,
        headerHex: 'a'.repeat(160),
        blockHash: SHA256_A,
      });
      expect(headerRec.height).toBe(358391);
      // schema field is optional on header JSON
      expect(
        BitcoinBlockHeaderRecordSchema.parse({
          height: 358391,
          headerHex: 'a'.repeat(160),
          blockHash: SHA256_A,
        }).height,
      ).toBe(358391);

      const receipt = OriginReceiptFileSchema.parse({
        schema: SCHEMA_URIS.originReceipt,
        recordId: 'PR_kwDO_001',
        commitSha: GIT_SHA_1,
        payload: 'tree ' + GIT_SHA_2 + '\n\nmsg',
        signature: '-----BEGIN PGP SIGNATURE-----\n-----END PGP SIGNATURE-----',
      });
      expect(receipt.commitSha).toBe(GIT_SHA_1);

      const envelope = makeRecordEnvelope();
      const leafDigest = computeStatementLeafDigest(envelope.statement);
      const head = LedgerHeadEnvelopeSchema.parse({
        schema: SCHEMA_URIS.envelope,
        canonicalization: 'rfc8785',
        bundle: { mediaType: 'application/vnd.dev.sigstore.bundle.v0.3+json' },
      });

      const snapshotV02 = SnapshotBundleSchema.parse({
        schema: SCHEMA_URIS.snapshotBundleV02,
        format: 'snapshot',
        generatedAt: ISO_NOW,
        head,
        manifest: makeManifest(),
        index: makeProofIndex(),
        leaves: {
          schema: SCHEMA_URIS.leaves,
          hashAlgorithm: 'sha256',
          leaves: [{ recordId: 'PR_kwDO_001', leafDigest }],
        },
        tombstones: [],
        records: [envelope],
        proofs: {
          heads: [
            {
              headSeq: 1,
              headDigest: SHA256_B,
              otsBase64: 'AAAA',
              status: 'confirmed',
              bitcoinBlockHeight: 358391,
            },
          ],
          headers: [headerRec],
        },
        receipts: [receipt],
      });
      expect(snapshotV02.proofs?.heads).toHaveLength(1);
      expect(snapshotV02.receipts).toHaveLength(1);

      const exportV02 = SingleRecordExportSchema.parse({
        schema: SCHEMA_URIS.singleRecordExportV02,
        format: 'single-record',
        exportedAt: ISO_NOW,
        head,
        record: envelope,
        leafIndex: 0,
        treeSize: 1,
        merklePath: [],
        headProof: {
          headSeq: 1,
          headDigest: SHA256_B,
          otsBase64: 'AAAA',
          status: 'confirmed',
          bitcoinBlockHeight: 358391,
        },
        blockHeader: headerRec,
        receipt,
      });
      expect(exportV02.receipt?.recordId).toBe('PR_kwDO_001');

      // Dual-namespace backward compatibility: legacy v0.1.0-v0.2.1 gitreceipt.dev URIs MUST still parse
      expect(SCHEMA_URIS.snapshotBundleV02).toBe('https://gitreceipt.org/snapshot-bundle/v0.2');
      expect(LEGACY_SCHEMA_URIS.snapshotBundleV02).toBe('https://gitreceipt.dev/snapshot-bundle/v0.2');
      const legacyStmt = GitHubPrStatementSchema.parse({
        ...envelope.statement!,
        predicateType: LEGACY_SCHEMA_URIS.githubPrPredicate,
      });
      const legacyEnv = RecordEnvelopeSchema.parse({
        ...envelope,
        schema: LEGACY_SCHEMA_URIS.envelope,
        statement: legacyStmt,
      });
      const legacySnap = SnapshotBundleSchema.parse({
        ...snapshotV02,
        schema: LEGACY_SCHEMA_URIS.snapshotBundleV02,
        head: { ...head, schema: LEGACY_SCHEMA_URIS.envelope },
        manifest: { ...makeManifest(), schema: LEGACY_SCHEMA_URIS.manifest },
        leaves: {
          schema: LEGACY_SCHEMA_URIS.leaves,
          hashAlgorithm: 'sha256',
          leaves: [{ recordId: 'PR_kwDO_001', leafDigest }],
        },
        records: [legacyEnv],
        proofs: {
          heads: snapshotV02.proofs!.heads,
          headers: [{ ...headerRec, schema: LEGACY_SCHEMA_URIS.bitcoinHeader }],
        },
        receipts: [{ ...receipt, schema: LEGACY_SCHEMA_URIS.originReceipt }],
      });
      expect(legacySnap.schema).toBe(LEGACY_SCHEMA_URIS.snapshotBundleV02);
      expect(() =>
        ManifestSchema.parse({ ...makeManifest(), schema: 'https://evil.example/manifest/v0.1' }),
      ).toThrow();
    });

    it('computes v0.2 overallGrade per D5 across all anchor, receipt, signature, and integrity states', () => {
      // Confirmed anchor + passing sig/collector/ledger -> verified
      expect(
        computeOverallGrade({
          headStatus: 'consistent',
          collectorStatus: 'pass',
          signatureStatus: 'pass',
          anchorStatus: 'confirmed',
          originReceiptStatus: 'absent',
        }),
      ).toBe('verified');

      // Confirmed anchor + historical_valid signature -> historical_valid
      expect(
        computeOverallGrade({
          headStatus: 'consistent',
          collectorStatus: 'pass',
          signatureStatus: 'historical_valid',
          anchorStatus: 'confirmed',
          originReceiptStatus: 'verified',
        }),
      ).toBe('historical_valid');

      // confirmed_offline, pending, missing -> partial
      for (const anchorStatus of ['confirmed_offline', 'pending', 'missing'] as const) {
        expect(
          computeOverallGrade({
            headStatus: 'consistent',
            collectorStatus: 'pass',
            signatureStatus: 'pass',
            anchorStatus,
            originReceiptStatus: 'absent',
          }),
        ).toBe('partial');
      }

      // Any integrity failure -> invalid
      expect(
        computeOverallGrade({
          headStatus: 'consistent',
          collectorStatus: 'pass',
          signatureStatus: 'pass',
          anchorStatus: 'invalid',
        }),
      ).toBe('invalid');
      expect(
        computeOverallGrade({
          headStatus: 'consistent',
          collectorStatus: 'pass',
          signatureStatus: 'pass',
          anchorStatus: 'confirmed',
          originReceiptStatus: 'invalid',
        }),
      ).toBe('invalid');
      expect(
        computeOverallGrade({
          headStatus: 'merkle_mismatch',
          collectorStatus: 'pass',
          signatureStatus: 'pass',
          anchorStatus: 'confirmed',
        }),
      ).toBe('invalid');
      expect(
        computeOverallGrade({
          headStatus: 'consistent',
          collectorStatus: 'fail',
          signatureStatus: 'pass',
          anchorStatus: 'confirmed',
        }),
      ).toBe('invalid');
      expect(
        computeOverallGrade({
          headStatus: 'consistent',
          collectorStatus: 'pass',
          signatureStatus: 'rejected_deprecated_algo',
          anchorStatus: 'confirmed',
        }),
      ).toBe('invalid');
      expect(
        computeOverallGrade({
          headStatus: 'consistent',
          collectorStatus: 'pass',
          signatureStatus: 'pass',
          anchorStatus: 'confirmed',
          merkleVerified: false,
        }),
      ).toBe('invalid');
    });
  });
});

describe('exportJsonSchemas', () => {
  it('exports valid JSON Schema Draft 2020-12 documents for all 12 key protocol schemas', () => {
    const schemas = exportJsonSchemas();
    const expectedKeys = [
      'recordEnvelope',
      'manifest',
      'proofIndex',
      'statsOnlyLedger',
      'leavesFile',
      'tombstone',
      'ledgerHeadEnvelope',
      'snapshotBundle',
      'singleRecordExport',
      'bitcoinBlockHeader',
      'originReceipt',
      'algorithmPolicy',
    ] as const;

    expect(Object.keys(schemas).sort()).toEqual([...expectedKeys].sort());

    for (const key of expectedKeys) {
      const doc = schemas[key];
      expect(doc['$schema']).toBe('https://json-schema.org/draft/2020-12/schema');
      expect(typeof doc['type']).toBe('string');
      // Must be strictly JSON-canonicalizable (zero functions/undefined/non-JSON values)
      expect(() => canonicalize(doc)).not.toThrow();
    }

    expect(schemas.proofIndex['type']).toBe('array');
    expect(schemas.snapshotBundle['additionalProperties']).toBe(false);
    expect(schemas.manifest['additionalProperties']).toBe(false);
    expect(schemas.algorithmPolicy['additionalProperties']).toBe(false);
  });

  it('supports draft-07 target option', () => {
    const draft07 = exportJsonSchemas({ target: 'draft-07' });
    expect(draft07.manifest['$schema']).toBe('http://json-schema.org/draft-07/schema#');
  });
});
