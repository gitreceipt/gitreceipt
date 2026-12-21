import { z } from 'zod';

import {
  LEGACY_SCHEMA_URIS,
  MAX_CUSTOM_TITLE_LENGTH,
  MAX_FEATURED_PRS,
  MAX_LANGUAGE_FILTERS,
  MAX_ORG_FILTERS,
  SCHEMA_URIS,
} from '../constants.js';
import {
  AccentColorSchema,
  CustomTitleSchema,
  LanguageFilterSchema,
  OrgFilterSchema,
  PinnedPrRefSchema,
  ThemeNameSchema,
} from './inputs.js';
import {
  AuthorAssociationSchema,
  CaptureModeSchema,
  GitCommitShaSchema,
  GitHubPrStatementSchema,
  IsoTimestampSchema,
  Sha256HexSchema,
  UpstreamDetailSchema,
  UpstreamStatusSchema,
} from './statement.js';

export const ExtraSignatureSchema = z
  .object({
    algorithm: z.string().min(1),
    signer: z.string().min(1),
    signedTarget: z.enum(['dsse_payload', 'canonical_bundle']),
    signature: z.string().min(1),
    verificationMaterial: z.record(z.string(), z.unknown()),
  })
  .strict();

export const TemporalAnchorSchema = z
  .object({
    type: z.literal('opentimestamps'),
    batchId: z.string().min(1),
    target: z.literal('canonical_bundle'),
    leafHashAlgo: z.literal('sha256'),
    leafDigest: Sha256HexSchema,
    leafIndex: z.number().int().min(0),
    treeSize: z.number().int().positive(),
    merklePath: z.array(Sha256HexSchema),
    merkleRoot: Sha256HexSchema,
    otsProofBase64: z.string().min(1),
    batchPath: z.string().min(1).optional(),
    otsPath: z.string().min(1).optional(),
    status: z.enum(['pending', 'confirmed']),
    bitcoinBlockHeight: z.number().int().positive().nullable(),
    bitcoinBlockTime: IsoTimestampSchema.nullable(),
  })
  .strict();

export const LatestObservationSchema = z
  .object({
    checkedAt: IsoTimestampSchema,
    upstreamStatus: UpstreamStatusSchema,
    upstreamDetail: UpstreamDetailSchema,
    goneDetectedAt: IsoTimestampSchema.nullable(),
    lastKnownRepoFullName: z.string().min(1),
  })
  .strict();
export type LatestObservation = z.infer<typeof LatestObservationSchema>;

export const RecordEnvelopeSchema = z
  .object({
    schema: z.enum([SCHEMA_URIS.envelope, LEGACY_SCHEMA_URIS.envelope]),
    recordId: z.string().min(1),
    revision: z.number().int().positive(),
    canonicalization: z.literal('rfc8785'),
    statement: GitHubPrStatementSchema.nullable(),
    bundle: z.record(z.string(), z.unknown()).nullable(),
    extraSignatures: z.array(ExtraSignatureSchema).default([]),
    temporalAnchors: z.array(TemporalAnchorSchema).default([]),
    latestObservation: LatestObservationSchema,
  })
  .strict()
  .superRefine((env, ctx) => {
    if (env.statement === null && env.bundle === null) {
      ctx.addIssue({
        code: 'custom',
        message: 'Record envelope must contain at least one of `statement` or `bundle`',
        path: ['statement'],
      });
    }
    if (env.statement !== null && env.statement.predicate.pullRequest.nodeId !== env.recordId) {
      ctx.addIssue({
        code: 'custom',
        message: `recordId "${env.recordId}" must match statement.predicate.pullRequest.nodeId`,
        path: ['recordId'],
      });
    }
  });
export type RecordEnvelope = z.infer<typeof RecordEnvelopeSchema>;

export const DisplayFiltersSchema = z
  .object({
    theme: ThemeNameSchema,
    minStars: z.number().int().min(0),
    topRepos: z.number().int().min(1).max(20),
    excludeSelfMerged: z.boolean(),
    blacklistedRepoIds: z.array(z.number().int().positive()),
    showStats: z.boolean(),
    shownCount: z.number().int().min(0),
    collectedCount: z.number().int().min(0),
    attestedCount: z.number().int().min(0),
    year: z.number().int().min(2007).max(2100).nullable().optional(),
    orgs: z.array(OrgFilterSchema).max(MAX_ORG_FILTERS).optional(),
    languages: z.array(LanguageFilterSchema).max(MAX_LANGUAGE_FILTERS).optional(),
    featuredPrs: z.number().int().min(0).max(MAX_FEATURED_PRS).optional(),
    pinnedPrs: z.array(PinnedPrRefSchema).max(MAX_FEATURED_PRS).optional(),
    accent: AccentColorSchema.nullable().optional(),
    customTitle: CustomTitleSchema.nullable().optional(),
  })
  .strict();
export type DisplayFilters = z.infer<typeof DisplayFiltersSchema>;

export const AttestationModeSchema = z.enum(['p0-collected', 'p1-attested']);
export type AttestationMode = z.infer<typeof AttestationModeSchema>;

export const ManifestSchema = z
  .object({
    schema: z.enum([SCHEMA_URIS.manifest, LEGACY_SCHEMA_URIS.manifest]),
    generatedAt: IsoTimestampSchema,
    attestationMode: AttestationModeSchema,
    contributor: z
      .object({
        userId: z.number().int().positive(),
        login: z.string().min(1),
      })
      .strict(),
    syncState: z
      .object({
        backfillCompleted: z.boolean(),
        backfillCursorYear: z.number().int().min(2007).nullable(),
        backfillProgress: z
          .object({
            discovered: z.number().int().min(0),
            processed: z.number().int().min(0),
          })
          .strict(),
        lastIncrementalCursor: IsoTimestampSchema.nullable(),
        lastHeartbeatAt: IsoTimestampSchema,
        lastProbeAt: IsoTimestampSchema.nullable(),
      })
      .strict(),
    stats: z
      .object({
        totalExternalMergedPRs: z.number().int().min(0),
        attestedMergedPRs: z.number().int().min(0),
        retainedUnverifiedCount: z.number().int().min(0),
        uniqueExternalRepos: z.number().int().min(0),
        anchoredRecords: z.number().int().min(0),
        pendingAnchorRecords: z.number().int().min(0),
        upstreamAliveRepos: z.number().int().min(0),
        upstreamArchivedRepos: z.number().int().min(0),
        upstreamGoneRepos: z.number().int().min(0),
        latestConfirmedBitcoinBlock: z.number().int().positive().nullable(),
      })
      .strict(),
    displayFilters: DisplayFiltersSchema,
    policyVersion: z.string().min(1),
  })
  .strict();
export type Manifest = z.infer<typeof ManifestSchema>;

/**
 * Signed proof-domain index entry (`ledger/index.json`).
 * Strictly limited to MERGED external PRs; `OPEN`/`CLOSED` live in `ledger/stats-only.json`.
 */
export const ProofIndexEntrySchema = z
  .object({
    recordId: z.string().min(1),
    repoFullName: z.string().min(1),
    repoId: z.number().int().positive(),
    repoCreatedAt: IsoTimestampSchema,
    isFork: z.boolean(),
    starsAtCapture: z.number().int().min(0),
    primaryLanguage: z.string().min(1).nullable(),
    prNumber: z.number().int().positive(),
    title: z.string(),
    state: z.literal('MERGED'),
    createdAt: IsoTimestampSchema,
    mergedAt: IsoTimestampSchema,
    additions: z.number().int().min(0),
    deletions: z.number().int().min(0),
    authorAssociation: AuthorAssociationSchema,
    selfMerged: z.boolean(),
    attested: z.boolean(),
    anchorStatus: z.enum(['none', 'pending', 'confirmed']),
    bitcoinBlockHeight: z.number().int().positive().nullable(),
    hasWebFlowReceipt: z.boolean(),
    upstreamStatus: UpstreamStatusSchema,
    upstreamDetail: UpstreamDetailSchema,
    recordPath: z.string().regex(/^ledger\/records\/.+\.json$/),
  })
  .strict();
export type ProofIndexEntry = z.infer<typeof ProofIndexEntrySchema>;

export const ProofIndexSchema = z.array(ProofIndexEntrySchema);
export type ProofIndex = z.infer<typeof ProofIndexSchema>;

/**
 * Unsigned auxiliary domain: external OPEN/CLOSED PRs + derived author stats (`ledger/stats-only.json`).
 * Excluded from `head.json` digests and Merkle tree (Addendum IV §1).
 */
export const StatsOnlyEntrySchema = z
  .object({
    nodeId: z.string().min(1),
    repoFullName: z.string().min(1),
    repoId: z.number().int().positive(),
    starsAtCapture: z.number().int().min(0),
    primaryLanguage: z.string().min(1).nullable(),
    prNumber: z.number().int().positive(),
    title: z.string(),
    state: z.enum(['OPEN', 'CLOSED']),
    createdAt: IsoTimestampSchema,
    closedAt: IsoTimestampSchema.nullable(),
    additions: z.number().int().min(0),
    deletions: z.number().int().min(0),
    authorAssociation: AuthorAssociationSchema,
    attested: z.literal(false),
    recordPath: z.null(),
  })
  .strict();
export type StatsOnlyEntry = z.infer<typeof StatsOnlyEntrySchema>;

export const StatsOnlySummarySchema = z
  .object({
    openCount: z.number().int().min(0),
    closedUnmergedCount: z.number().int().min(0),
    mergedCountAtGeneration: z.number().int().min(0),
    mergeRate: z.number().min(0).max(1).nullable(),
    medianMergeTimeHours: z.number().min(0).nullable(),
  })
  .strict();
export type StatsOnlySummary = z.infer<typeof StatsOnlySummarySchema>;

export const StatsOnlyLedgerSchema = z
  .object({
    schema: z.enum([SCHEMA_URIS.statsOnly, LEGACY_SCHEMA_URIS.statsOnly]),
    generatedAt: IsoTimestampSchema,
    entries: z.array(StatsOnlyEntrySchema),
    summary: StatsOnlySummarySchema,
  })
  .strict();
export type StatsOnlyLedger = z.infer<typeof StatsOnlyLedgerSchema>;

/**
 * Unsigned auxiliary domain: P0 records that could not be re-verified via GitHub API
 * during P0 -> P1 migration because the upstream became inaccessible (Addendum IV §1).
 */
export const RetainedUnverifiedEntrySchema = z
  .object({
    recordId: z.string().min(1),
    repoFullName: z.string().min(1),
    repoId: z.number().int().positive(),
    prNumber: z.number().int().positive(),
    title: z.string(),
    mergedAt: IsoTimestampSchema,
    retainedAt: IsoTimestampSchema,
    reason: z.enum(['upstream_inaccessible', 'author_mismatch', 'not_public_external_merged']),
  })
  .strict();

export const RetainedUnverifiedLedgerSchema = z
  .object({
    schema: z.enum([
      SCHEMA_URIS.retainedUnverified,
      LEGACY_SCHEMA_URIS.retainedUnverified,
    ]),
    generatedAt: IsoTimestampSchema,
    entries: z.array(RetainedUnverifiedEntrySchema),
  })
  .strict();
export type RetainedUnverifiedLedger = z.infer<typeof RetainedUnverifiedLedgerSchema>;

export const LeafEntrySchema = z
  .object({
    recordId: z.string().min(1),
    leafDigest: Sha256HexSchema,
  })
  .strict();

export const LeavesFileSchema = z
  .object({
    schema: z.enum([SCHEMA_URIS.leaves, LEGACY_SCHEMA_URIS.leaves]),
    hashAlgorithm: z.literal('sha256'),
    leaves: z.array(LeafEntrySchema),
  })
  .strict();
export type LeavesFile = z.infer<typeof LeavesFileSchema>;

export const TombstoneReasonSchema = z.enum(['user_request', 'privacy', 'upstream_takedown']);

export const TombstoneSchema = z
  .object({
    schema: z.enum([SCHEMA_URIS.tombstone, LEGACY_SCHEMA_URIS.tombstone]),
    recordId: z.string().min(1),
    retractedAt: IsoTimestampSchema,
    reason: TombstoneReasonSchema,
    previousLeafDigest: Sha256HexSchema,
  })
  .strict();
export type Tombstone = z.infer<typeof TombstoneSchema>;

export const LedgerHeadEnvelopeSchema = z
  .object({
    schema: z.enum([SCHEMA_URIS.envelope, LEGACY_SCHEMA_URIS.envelope]),
    canonicalization: z.literal('rfc8785'),
    bundle: z.record(z.string(), z.unknown()),
    extraSignatures: z.array(ExtraSignatureSchema).default([]),
    temporalAnchors: z.array(TemporalAnchorSchema).default([]),
  })
  .strict();
export type LedgerHeadEnvelope = z.infer<typeof LedgerHeadEnvelopeSchema>;

export const BitcoinBlockHeaderRecordSchema = z
  .object({
    schema: z.enum([SCHEMA_URIS.bitcoinHeader, LEGACY_SCHEMA_URIS.bitcoinHeader]).optional(),
    height: z.number().int().min(0),
    headerHex: z
      .string()
      .regex(/^[0-9a-f]{160}$/, 'Expected 160-char lowercase hex (80-byte Bitcoin block header)'),
    blockHash: Sha256HexSchema,
  })
  .strict();
export type BitcoinBlockHeaderRecord = z.infer<typeof BitcoinBlockHeaderRecordSchema>;

export const HeadProofEntrySchema = z
  .object({
    headSeq: z.number().int().positive(),
    headDigest: Sha256HexSchema,
    otsBase64: z.string().min(1),
    status: z.enum(['pending', 'confirmed']).optional(),
    bitcoinBlockHeight: z.number().int().min(0).nullable().optional(),
  })
  .strict();
export type HeadProofEntry = z.infer<typeof HeadProofEntrySchema>;

export const SnapshotProofsSchema = z
  .object({
    heads: z.array(HeadProofEntrySchema),
    headers: z.array(BitcoinBlockHeaderRecordSchema).default([]),
  })
  .strict();
export type SnapshotProofs = z.infer<typeof SnapshotProofsSchema>;

export const OriginReceiptFileSchema = z
  .object({
    schema: z.enum([SCHEMA_URIS.originReceipt, LEGACY_SCHEMA_URIS.originReceipt]),
    recordId: z.string().min(1),
    commitSha: GitCommitShaSchema,
    payload: z.string().min(1),
    signature: z.string().min(1),
  })
  .strict();
export type OriginReceiptFile = z.infer<typeof OriginReceiptFileSchema>;

/**
 * Downloadable offline snapshot bundle (`ledger/snapshot-bundle.json`, v0.1 & v0.2).
 * Contains the signed proof domain plus optional unsigned self-authenticating
 * OTS proofs (`proofs`) and GitHub web-flow origin receipts (`receipts`).
 * NEVER embeds trust roots or algorithm policy.
 */
export const SnapshotBundleSchema = z
  .object({
    schema: z.enum([
      SCHEMA_URIS.snapshotBundle,
      SCHEMA_URIS.snapshotBundleV02,
      LEGACY_SCHEMA_URIS.snapshotBundle,
      LEGACY_SCHEMA_URIS.snapshotBundleV02,
    ]),
    format: z.literal('snapshot'),
    generatedAt: IsoTimestampSchema,
    head: LedgerHeadEnvelopeSchema,
    manifest: ManifestSchema,
    index: ProofIndexSchema,
    leaves: LeavesFileSchema,
    tombstones: z.array(TombstoneSchema),
    records: z.array(RecordEnvelopeSchema),
    proofs: SnapshotProofsSchema.optional(),
    receipts: z.array(OriginReceiptFileSchema).optional(),
  })
  .strict();
export type SnapshotBundle = z.infer<typeof SnapshotBundleSchema>;

export const SingleRecordExportSchema = z
  .object({
    schema: z.enum([
      SCHEMA_URIS.singleRecordExport,
      SCHEMA_URIS.singleRecordExportV02,
      LEGACY_SCHEMA_URIS.singleRecordExport,
      LEGACY_SCHEMA_URIS.singleRecordExportV02,
    ]),
    format: z.literal('single-record'),
    exportedAt: IsoTimestampSchema,
    head: LedgerHeadEnvelopeSchema,
    record: RecordEnvelopeSchema,
    leafIndex: z.number().int().min(0),
    treeSize: z.number().int().positive(),
    merklePath: z.array(Sha256HexSchema),
    headProof: HeadProofEntrySchema.optional(),
    blockHeader: BitcoinBlockHeaderRecordSchema.optional(),
    receipt: OriginReceiptFileSchema.optional(),
  })
  .strict();
export type SingleRecordExport = z.infer<typeof SingleRecordExportSchema>;

export const LedgerHeadStatusSchema = z.enum([
  'consistent',
  'index_mismatch',
  'manifest_mismatch',
  'tombstones_mismatch',
  'merkle_mismatch',
  'invalid_signature',
  'shrunk',
  'missing',
]);
export type LedgerHeadStatus = z.infer<typeof LedgerHeadStatusSchema>;

export const OverallGradeSchema = z.enum([
  'verified',
  'strong',
  'partial',
  'historical_valid',
  'invalid',
]);
export type OverallGrade = z.infer<typeof OverallGradeSchema>;

export const TemporalAnchorStatusSchema = z.enum([
  'confirmed',
  'confirmed_offline',
  'pending',
  'missing',
  'invalid',
  'fail',
]);
export type TemporalAnchorStatus = z.infer<typeof TemporalAnchorStatusSchema>;

export const BlockHeaderSourceSchema = z.enum([
  'offline_spv',
  'offline_pow',
  'public_esplora_api',
  'unverified_header',
]);
export type BlockHeaderSource = z.infer<typeof BlockHeaderSourceSchema>;

export const OriginReceiptStatusSchema = z.enum([
  'verified',
  'absent',
  'invalid',
  'fail',
]);
export type OriginReceiptStatus = z.infer<typeof OriginReceiptStatusSchema>;

export const VerificationReportSchema = z
  .object({
    recordId: z.string().min(1),
    overallGrade: OverallGradeSchema,
    verifiedAt: IsoTimestampSchema,
    claimScope: z.literal('snapshot_membership'),
    ledger: z
      .object({
        headStatus: LedgerHeadStatusSchema,
        headSeq: z.number().int().positive().nullable(),
        headAnchored: z.boolean(),
      })
      .strict(),
    evidenceAge: z
      .object({
        captureMode: CaptureModeSchema,
        capturedAt: IsoTimestampSchema,
        anchoredAt: IsoTimestampSchema.nullable(),
        prMergedAt: IsoTimestampSchema,
        mergedToAnchorGapDays: z.number().int().nullable(),
      })
      .strict(),
    dimensions: z
      .object({
        collectorIntegrity: z
          .object({
            status: z.enum(['pass', 'fail']),
            collectorStatus: z.enum(['active', 'deprecated', 'revoked', 'unknown']),
            reason: z.string().nullable(),
            runnerEnvironment: z.string().nullable(),
            workflowSha: z.string().nullable(),
            ownerMatchesContributor: z.boolean(),
          })
          .strict(),
        cryptographicSignature: z
          .object({
            status: z.enum(['pass', 'historical_valid', 'rejected_deprecated_algo', 'fail']),
            algorithms: z.array(z.string()),
            trustedTimeSource: z.enum(['rekor-v1-integrated-time', 'rfc3161-tsa']).nullable(),
            trustedTime: IsoTimestampSchema.nullable(),
            rekorLogIndex: z.string().nullable(),
            rekorIntegratedTime: IsoTimestampSchema.nullable(),
            tufRootVersion: z.string(),
            trustedRootDate: z.string(),
          })
          .strict(),
        temporalAnchor: z
          .object({
            status: TemporalAnchorStatusSchema,
            bitcoinBlockHeight: z.number().int().min(0).nullable(),
            bitcoinBlockTime: IsoTimestampSchema.nullable(),
            coversFullBundle: z.boolean(),
            blockHeaderSource: BlockHeaderSourceSchema,
            bitcoinBlockHash: Sha256HexSchema.nullable().optional(),
            confirmedExplorers: z.array(z.string()).optional(),
            pendingCalendars: z.array(z.string()).optional(),
          })
          .strict(),
        originReceipt: z
          .object({
            status: OriginReceiptStatusSchema,
            type: z.enum(['github-web-flow-gpg', 'none']),
            keyFingerprint: z.string().nullable().optional(),
            commitSha: GitCommitShaSchema.nullable().optional(),
            reason: z.string().nullable().optional(),
          })
          .strict(),
        upstreamStatus: z
          .object({
            status: UpstreamStatusSchema,
            checkedAt: IsoTimestampSchema.nullable(),
            goneDetectedAt: IsoTimestampSchema.nullable(),
          })
          .strict(),
      })
      .strict(),
    warnings: z.array(z.string()),
  })
  .strict();
export type VerificationReport = z.infer<typeof VerificationReportSchema>;

export const SnapshotVerificationReportSchema = z
  .object({
    verifiedAt: IsoTimestampSchema,
    claimScope: z.literal('snapshot_membership'),
    overallGrade: OverallGradeSchema,
    ledger: z
      .object({
        headStatus: LedgerHeadStatusSchema,
        headSeq: z.number().int().positive().nullable(),
        headAnchored: z.boolean(),
        verifiedRecordCount: z.number().int().min(0),
      })
      .strict(),
    records: z.array(VerificationReportSchema),
    warnings: z.array(z.string()),
  })
  .strict();
export type SnapshotVerificationReport = z.infer<typeof SnapshotVerificationReportSchema>;
