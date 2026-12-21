import {
  compareCodeUnits,
  computeManifestSha256,
  computeMultiHash,
  computeOverallGrade,
  computeProofIndexSha256,
  computeRecordsMerkleRoot,
  computeStatementLeafDigest,
  computeTombstonesSha256,
  SingleRecordExportSchema,
  SnapshotBundleSchema,
  SnapshotVerificationReportSchema,
  sortTombstones,
  VerificationReportSchema,
  verifyRecordAuditPath,
  type BitcoinBlockHeaderRecord,
  type DiffStatus,
  type GitHubPrStatement,
  type HeadProofEntry,
  type LedgerHeadEnvelope,
  type LedgerHeadStatement,
  type LedgerHeadStatus,
  type LeavesFile,
  type Manifest,
  type MultiHashDigest,
  type OriginReceiptFile,
  type ProofIndex,
  type PrSubjectDigest,
  type RecordEnvelope,
  type RecordLeafEntry,
  type SnapshotProofs,
  type SnapshotVerificationReport,
  type Tombstone,
  type VerificationReport,
} from '@gitreceipt/protocol';

import { loadBundledTrustedRoot } from './trust-root.js';
import {
  decodeBase64Strict,
  verifyTemporalAnchor,
  type TemporalAnchorDimension,
  type TemporalAnchorVerificationResult,
  type VerifyTemporalAnchorOptions,
} from './verify-ots.js';
import {
  verifyOriginReceipt,
  type OriginReceiptDimension,
  type OriginReceiptVerificationResult,
} from './verify-receipt.js';
import {
  verifyLedgerHeadBundle,
  type LedgerHeadVerificationResult,
  type VerifyHeadOptions,
} from './verify-sigstore.js';

export type { LedgerHeadStatus };

export interface DiffVerificationResult {
  readonly status: 'match' | 'mismatch' | 'fallback_commit_digest';
  readonly diffStatus: DiffStatus;
  readonly computed: MultiHashDigest;
  readonly expected: PrSubjectDigest;
  readonly mismatchedAlgorithms: readonly ('sha256' | 'sha384' | 'sha3_256')[];
  readonly note: string;
}

export interface VerifyLedgerOptions
  extends Omit<
      VerifyHeadOptions,
      'bitcoinBlockHeight' | 'anchorBitcoinBlockHeight' | 'anchorConfirmed'
    >,
    VerifyTemporalAnchorOptions {
  /** Optional locally pinned earlier Ledger Head envelope for rollback/shrinkage detection. */
  readonly pinnedHead?: LedgerHeadEnvelope;
  /** Optional progressive callback invoked immediately after Phase 1 local Sigstore + Merkle checks (before online explorer I/O). */
  readonly onLocalVerified?: (info: {
    readonly head: LedgerHeadVerificationResult;
    readonly ledgerConsistent: boolean;
    readonly verifiedRecordCount: number;
  }) => void;
  /** Final head evidence, including any policy re-evaluation after online confirmation. */
  readonly onHeadVerified?: (
    head: LedgerHeadVerificationResult,
    anchor: TemporalAnchorVerificationResult['dimension'],
  ) => void;
}

export interface VerifySingleRecordOptions extends VerifyLedgerOptions {
  /** Optional local `.diff` bytes for triple-hash verification against the PR statement. */
  readonly diffBytes?: Uint8Array;
  /** Optional hook receiving structured diff verification details alongside the strict VerificationReport. */
  readonly onDiffVerified?: (result: DiffVerificationResult) => void;
}

export interface SingleRecordVerificationDetailedResult {
  readonly report: VerificationReport;
  readonly diffVerification: DiffVerificationResult | null;
  readonly headDigest: string | null;
}

function resolveVerifiedAt(now?: Date | string): string {
  if (now === undefined) {
    return new Date().toISOString();
  }
  if (typeof now === 'string') {
    const parsed = new Date(now);
    if (Number.isNaN(parsed.getTime())) {
      throw new Error(`Invalid clock timestamp: "${now}"`);
    }
    return parsed.toISOString();
  }
  if (Number.isNaN(now.getTime())) {
    throw new Error('Invalid Date passed to options.now');
  }
  return now.toISOString();
}

function dedupeWarnings(warnings: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const warning of warnings) {
    if (!seen.has(warning)) {
      seen.add(warning);
      out.push(warning);
    }
  }
  return out;
}

function leavesMatchExactly(
  actual: readonly RecordLeafEntry[],
  expected: readonly RecordLeafEntry[],
): boolean {
  if (actual.length !== expected.length) {
    return false;
  }
  for (let i = 0; i < actual.length; i += 1) {
    const a = actual[i];
    const b = expected[i];
    if (a === undefined || b === undefined) {
      return false;
    }
    if (a.recordId !== b.recordId || a.leafDigest !== b.leafDigest) {
      return false;
    }
  }
  return true;
}

function computeMergedToAnchorGapDays(prMergedAt: string, anchoredAt: string | null): number | null {
  if (anchoredAt === null) {
    return null;
  }
  const mergedMs = Date.parse(prMergedAt);
  const anchoredMs = Date.parse(anchoredAt);
  if (Number.isNaN(mergedMs) || Number.isNaN(anchoredMs)) {
    return null;
  }
  return Math.floor((anchoredMs - mergedMs) / 86_400_000);
}

function makeDefaultMissingAnchorResult(): TemporalAnchorVerificationResult {
  return {
    dimension: {
      status: 'missing',
      bitcoinBlockHeight: null,
      bitcoinBlockTime: null,
      coversFullBundle: false,
      blockHeaderSource: 'unverified_header',
    },
    warnings: ['NO_TEMPORAL_ANCHOR'],
    confirmedBitcoinHeight: null,
  };
}

function makeInvalidAnchorHelperResult(): TemporalAnchorVerificationResult {
  return {
    dimension: {
      status: 'invalid',
      bitcoinBlockHeight: null,
      bitcoinBlockTime: null,
      coversFullBundle: false,
      blockHeaderSource: 'unverified_header',
    },
    warnings: ['TEMPORAL_ANCHOR_INVALID'],
    confirmedBitcoinHeight: null,
  };
}

/**
 * Verify local `.diff` bytes against a PR statement's subject digest.
 */
export function verifyDiffAgainstStatement(
  statement: GitHubPrStatement,
  diffBytes: Uint8Array,
): DiffVerificationResult {
  const computed = computeMultiHash(diffBytes);
  const diffStatus = statement.predicate.pullRequest.diffStatus;
  const subject = statement.subject[0];
  if (subject === undefined) {
    throw new Error('Invalid GitHubPrStatement: missing subject[0]');
  }
  const expected = subject.digest;

  if (diffStatus !== 'hashed' || !('sha256' in expected)) {
    const commitSha = 'gitCommit' in expected ? expected.gitCommit : 'unknown';
    return {
      status: 'fallback_commit_digest',
      diffStatus,
      computed,
      expected,
      mismatchedAlgorithms: [],
      note: `Diff bytes were not hashed at capture (diffStatus="${diffStatus}"); statement uses fallback gitCommit digest (${commitSha}).`,
    };
  }

  const mismatchedAlgorithms: ('sha256' | 'sha384' | 'sha3_256')[] = [];
  if (computed.sha256 !== expected.sha256) {
    mismatchedAlgorithms.push('sha256');
  }
  if (computed.sha384 !== expected.sha384) {
    mismatchedAlgorithms.push('sha384');
  }
  if (computed.sha3_256 !== expected.sha3_256) {
    mismatchedAlgorithms.push('sha3_256');
  }

  if (mismatchedAlgorithms.length === 0) {
    return {
      status: 'match',
      diffStatus,
      computed,
      expected,
      mismatchedAlgorithms: [],
      note: 'All three diff digests (sha256, sha384, sha3_256) match the attested statement.',
    };
  }

  return {
    status: 'mismatch',
    diffStatus,
    computed,
    expected,
    mismatchedAlgorithms,
    note: `Diff digest mismatch for algorithms: ${mismatchedAlgorithms.join(', ')}.`,
  };
}

interface PinnedHeadCheckResult {
  readonly status: 'consistent' | 'invalid_signature' | 'shrunk';
  readonly warnings: readonly string[];
}

async function checkPinnedHeadConsistency(params: {
  readonly pinnedHead: LedgerHeadEnvelope;
  readonly currentHeadStatement: LedgerHeadStatement;
  readonly currentHeadDigest: string;
  readonly appliedTombstones?: readonly Tombstone[];
  readonly options: VerifyHeadOptions;
}): Promise<PinnedHeadCheckResult> {
  const { pinnedHead, currentHeadStatement, currentHeadDigest, appliedTombstones, options } =
    params;

  const pinnedResult = await verifyLedgerHeadBundle(pinnedHead, {
    ...options,
    expectedContributorUserId:
      options.expectedContributorUserId ?? currentHeadStatement.predicate.contributorUserId,
    bitcoinBlockHeight: null,
    anchorBitcoinBlockHeight: null,
    anchorConfirmed: false,
  });

  if (
    !pinnedResult.ok ||
    pinnedResult.headStatement === null ||
    pinnedResult.headDigest === null
  ) {
    return {
      status: 'invalid_signature',
      warnings: ['PINNED_HEAD_INVALID', ...pinnedResult.warnings],
    };
  }

  const pinnedStmt = pinnedResult.headStatement;
  if (
    pinnedStmt.predicate.contributorUserId !== currentHeadStatement.predicate.contributorUserId
  ) {
    return {
      status: 'invalid_signature',
      warnings: [
        `PINNED_HEAD_CONTRIBUTOR_MISMATCH:pinned=${pinnedStmt.predicate.contributorUserId},current=${currentHeadStatement.predicate.contributorUserId}`,
      ],
    };
  }

  const curSeq = currentHeadStatement.predicate.headSeq;
  const pinSeq = pinnedStmt.predicate.headSeq;

  if (curSeq < pinSeq) {
    return {
      status: 'shrunk',
      warnings: [`PINNED_HEAD_ROLLBACK:current=${curSeq},pinned=${pinSeq}`],
    };
  }

  if (curSeq === pinSeq) {
    if (currentHeadDigest !== pinnedResult.headDigest) {
      return {
        status: 'shrunk',
        warnings: [`PINNED_HEAD_EQUIVOCATION:headSeq=${curSeq}`],
      };
    }
    return { status: 'consistent', warnings: [] };
  }

  if (curSeq === pinSeq + 1) {
    if (currentHeadStatement.predicate.prevHeadDigest !== pinnedResult.headDigest) {
      return {
        status: 'shrunk',
        warnings: [
          `PINNED_HEAD_CHAIN_BROKEN:expectedPrev=${pinnedResult.headDigest},got=${currentHeadStatement.predicate.prevHeadDigest ?? 'null'}`,
        ],
      };
    }
  } else if (currentHeadStatement.predicate.prevHeadDigest === null) {
    return {
      status: 'shrunk',
      warnings: [`PINNED_HEAD_CHAIN_RESET:current=${curSeq},pinned=${pinSeq}`],
    };
  }

  const curCount = currentHeadStatement.predicate.recordCount;
  const pinCount = pinnedStmt.predicate.recordCount;
  if (curCount < pinCount) {
    const deficit = pinCount - curCount;
    const noNewTombstone =
      currentHeadStatement.predicate.tombstonesSha256 ===
      pinnedStmt.predicate.tombstonesSha256;
    const insufficientTombstones =
      appliedTombstones !== undefined && appliedTombstones.length < deficit;
    if (noNewTombstone || insufficientTombstones) {
      return {
        status: 'shrunk',
        warnings: [
          `LEDGER_SHRUNK_WITHOUT_TOMBSTONE:pinnedCount=${pinCount},currentCount=${curCount},tombstones=${appliedTombstones?.length ?? 'unknown'}`,
        ],
      };
    }
  }

  return { status: 'consistent', warnings: [] };
}

function buildRecordVerificationReport(params: {
  readonly record: RecordEnvelope;
  readonly statement: GitHubPrStatement;
  readonly verifiedAt: string;
  readonly headStatus: LedgerHeadStatus;
  readonly headVerification: LedgerHeadVerificationResult;
  readonly temporalAnchor: TemporalAnchorDimension;
  readonly temporalAnchorWarnings: readonly string[];
  readonly originReceipt: OriginReceiptDimension;
  readonly originReceiptWarnings: readonly string[];
  readonly recordValid: boolean;
  readonly extraWarnings: readonly string[];
}): VerificationReport {
  const {
    record,
    statement,
    verifiedAt,
    headStatus,
    headVerification,
    temporalAnchor,
    temporalAnchorWarnings,
    originReceipt,
    originReceiptWarnings,
    recordValid,
    extraWarnings,
  } = params;

  const warnings: string[] = [...temporalAnchorWarnings];
  if (statement.predicate.captureMode === 'backfill') {
    warnings.push('BACKFILLED_RECORD');
  }
  warnings.push(...headVerification.warnings, ...originReceiptWarnings, ...extraWarnings);

  const anchoredAt =
    temporalAnchor.status === 'confirmed' || temporalAnchor.status === 'confirmed_offline'
      ? temporalAnchor.bitcoinBlockTime
      : null;

  const overallGrade = computeOverallGrade({
    headStatus,
    collectorStatus: headVerification.collectorIntegrity.status,
    signatureStatus: headVerification.cryptographicSignature.status,
    anchorStatus: temporalAnchor.status,
    originReceiptStatus: originReceipt.status,
    merkleVerified: recordValid,
  });

  return VerificationReportSchema.parse({
    recordId: record.recordId,
    overallGrade,
    verifiedAt,
    claimScope: 'snapshot_membership',
    ledger: {
      headStatus,
      headSeq: headVerification.headStatement?.predicate.headSeq ?? null,
      headAnchored: temporalAnchor.status === 'confirmed',
    },
    evidenceAge: {
      captureMode: statement.predicate.captureMode,
      capturedAt: statement.predicate.capturedAt,
      anchoredAt,
      prMergedAt: statement.predicate.pullRequest.mergedAt,
      mergedToAnchorGapDays: computeMergedToAnchorGapDays(
        statement.predicate.pullRequest.mergedAt,
        anchoredAt,
      ),
    },
    dimensions: {
      collectorIntegrity: headVerification.collectorIntegrity,
      cryptographicSignature: headVerification.cryptographicSignature,
      temporalAnchor,
      originReceipt,
      upstreamStatus: {
        status: record.latestObservation.upstreamStatus,
        checkedAt: record.latestObservation.checkedAt,
        goneDetectedAt: record.latestObservation.goneDetectedAt,
      },
    },
    warnings: dedupeWarnings(warnings),
  });
}

function buildEmptyFailedSnapshotReport(params: {
  readonly verifiedAt: string;
  readonly headStatus: LedgerHeadStatus;
  readonly headSeq: number | null;
  readonly warnings: readonly string[];
}): SnapshotVerificationReport {
  return SnapshotVerificationReportSchema.parse({
    verifiedAt: params.verifiedAt,
    claimScope: 'snapshot_membership',
    overallGrade: 'invalid',
    ledger: {
      headStatus: params.headStatus,
      headSeq: params.headSeq,
      headAnchored: false,
      verifiedRecordCount: 0,
    },
    records: [],
    warnings: dedupeWarnings(['NO_TEMPORAL_ANCHOR', ...params.warnings]),
  });
}

interface ResolvedAnchorInput {
  readonly otsBytes: Uint8Array | null;
  readonly headers: readonly BitcoinBlockHeaderRecord[];
  readonly headProofMeta?: Pick<HeadProofEntry, 'headSeq' | 'headDigest'>;
  readonly preError?: string;
}

function resolveSnapshotAnchorInput(params: {
  readonly proofs: SnapshotProofs | undefined;
  readonly headSeq: number;
  readonly headDigest: string;
}): ResolvedAnchorInput {
  const { proofs, headSeq, headDigest } = params;
  if (proofs === undefined) {
    return { otsBytes: null, headers: [] };
  }

  const matching = proofs.heads.filter(
    (entry) => entry.headSeq === headSeq || entry.headDigest === headDigest,
  );
  if (matching.length === 0) {
    return { otsBytes: null, headers: proofs.headers };
  }
  if (matching.length > 1) {
    return {
      otsBytes: null,
      headers: proofs.headers,
      preError: `duplicate_head_proof:headSeq=${headSeq}`,
    };
  }

  const entry = matching[0]!;
  let otsBytes: Uint8Array;
  try {
    otsBytes = decodeBase64Strict(entry.otsBase64);
  } catch (err) {
    return {
      otsBytes: null,
      headers: proofs.headers,
      preError: `invalid_ots_base64:${err instanceof Error ? err.message : String(err)}`,
    };
  }

  return {
    otsBytes,
    headers: proofs.headers,
    headProofMeta: { headSeq: entry.headSeq, headDigest: entry.headDigest },
  };
}

type ReceiptSlot =
  | { readonly kind: 'valid'; readonly receipt: OriginReceiptFile }
  | { readonly kind: 'invalid'; readonly reason: string };

interface ParsedProofDomain {
  readonly head: LedgerHeadEnvelope;
  readonly manifest: Manifest;
  readonly index: ProofIndex;
  readonly leaves: LeavesFile;
  readonly tombstones: readonly Tombstone[];
  readonly records: readonly RecordEnvelope[];
  readonly resolveAnchorInput: (params: {
    readonly headSeq: number;
    readonly headDigest: string;
  }) => ResolvedAnchorInput;
  readonly receiptsByRecordId: ReadonlyMap<string, ReceiptSlot>;
}

async function verifyParsedProofDomain(
  domain: ParsedProofDomain,
  options: VerifyLedgerOptions,
): Promise<SnapshotVerificationReport> {
  const verifiedAt = resolveVerifiedAt(options.now);

  // Phase 1: Verify Ledger Head Sigstore bundle & decode Head statement (strip any caller-passed anchor height)
  let headVerification = await verifyLedgerHeadBundle(domain.head, {
    ...options,
    bitcoinBlockHeight: null,
    anchorBitcoinBlockHeight: null,
    anchorConfirmed: false,
  });

  const headStatement = headVerification.headStatement;
  const headDigest = headVerification.headDigest;
  const integrityWarnings: string[] = [];

  let manifestOk = false;
  let indexOk = false;
  let tombstonesOk = false;
  let merkleOk = false;
  let sortedTombstones: Tombstone[] = [];
  let pinnedCheck: PinnedHeadCheckResult = { status: 'consistent', warnings: [] };
  const invalidRecordIds = new Set<string>();

  if (headStatement !== null && headDigest !== null) {
    // 1. Manifest integrity
    const computedManifestSha = computeManifestSha256(domain.manifest);
    if (computedManifestSha !== headStatement.predicate.manifestSha256) {
      integrityWarnings.push(
        `MANIFEST_SHA256_MISMATCH:expected=${headStatement.predicate.manifestSha256},got=${computedManifestSha}`,
      );
    } else if (
      domain.manifest.contributor.userId !== headStatement.predicate.contributorUserId
    ) {
      integrityWarnings.push(
        `MANIFEST_CONTRIBUTOR_MISMATCH:head=${headStatement.predicate.contributorUserId},manifest=${domain.manifest.contributor.userId}`,
      );
    } else {
      manifestOk = true;
    }

    // 2. Proof index integrity
    const computedIndexSha = computeProofIndexSha256(domain.index);
    if (computedIndexSha !== headStatement.predicate.indexSha256) {
      integrityWarnings.push(
        `INDEX_SHA256_MISMATCH:expected=${headStatement.predicate.indexSha256},got=${computedIndexSha}`,
      );
    } else {
      indexOk = true;
    }

    // 3. Tombstones integrity
    try {
      sortedTombstones = sortTombstones(domain.tombstones);
      const computedTombstonesSha = computeTombstonesSha256(sortedTombstones);
      if (computedTombstonesSha !== headStatement.predicate.tombstonesSha256) {
        integrityWarnings.push(
          `TOMBSTONES_SHA256_MISMATCH:expected=${headStatement.predicate.tombstonesSha256},got=${computedTombstonesSha}`,
        );
      } else {
        tombstonesOk = true;
      }
    } catch (err) {
      integrityWarnings.push(
        `TOMBSTONES_INVALID:${err instanceof Error ? err.message : String(err)}`,
      );
    }

    // 4. Optional pinned-head chain & shrinkage verification
    if (options.pinnedHead !== undefined) {
      pinnedCheck = await checkPinnedHeadConsistency({
        pinnedHead: options.pinnedHead,
        currentHeadStatement: headStatement,
        currentHeadDigest: headDigest,
        appliedTombstones: tombstonesOk ? sortedTombstones : domain.tombstones,
        options,
      });
      integrityWarnings.push(...pinnedCheck.warnings);
    }

    // 5. Recompute leafDigest directly from EVERY record.statement (never blindly trust leaves.json)
    const computedLeaves: RecordLeafEntry[] = [];
    let statementsValid = true;
    for (const record of domain.records) {
      if (record.statement === null) {
        statementsValid = false;
        invalidRecordIds.add(record.recordId);
        integrityWarnings.push(`RECORD_STATEMENT_MISSING:${record.recordId}`);
        continue;
      }
      if (
        record.statement.predicate.contributor.userId !==
        headStatement.predicate.contributorUserId
      ) {
        statementsValid = false;
        invalidRecordIds.add(record.recordId);
        integrityWarnings.push(
          `RECORD_CONTRIBUTOR_MISMATCH:${record.recordId}:expected=${headStatement.predicate.contributorUserId},got=${record.statement.predicate.contributor.userId}`,
        );
      }
      computedLeaves.push({
        recordId: record.recordId,
        leafDigest: computeStatementLeafDigest(record.statement),
      });
    }

    try {
      const { sortedLeaves, merkleRoot } = computeRecordsMerkleRoot(computedLeaves);
      let leavesValid = statementsValid;

      if (sortedLeaves.length !== headStatement.predicate.recordCount) {
        leavesValid = false;
        integrityWarnings.push(
          `RECORD_COUNT_MISMATCH:expected=${headStatement.predicate.recordCount},got=${sortedLeaves.length}`,
        );
      }

      if (merkleRoot !== headStatement.predicate.recordsMerkleRoot) {
        leavesValid = false;
        integrityWarnings.push(
          `MERKLE_ROOT_MISMATCH:expected=${headStatement.predicate.recordsMerkleRoot},got=${merkleRoot}`,
        );
      }

      if (!leavesMatchExactly(domain.leaves.leaves, sortedLeaves)) {
        leavesValid = false;
        integrityWarnings.push('LEAVES_FILE_MISMATCH');
      }

      merkleOk = leavesValid;
    } catch (err) {
      integrityWarnings.push(
        `MERKLE_COMPUTATION_FAILED:${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  options.onLocalVerified?.({
    head: headVerification,
    ledgerConsistent:
      headVerification.ok &&
      pinnedCheck.status === 'consistent' &&
      manifestOk &&
      indexOk &&
      tombstonesOk &&
      merkleOk,
    verifiedRecordCount: merkleOk ? domain.records.length : 0,
  });

  // Phase 2: Verify OpenTimestamps temporal anchor (if present) for the decoded head
  let temporalAnchorResult: TemporalAnchorVerificationResult = makeDefaultMissingAnchorResult();
  if (headStatement !== null && headDigest !== null) {
    const anchorInput = domain.resolveAnchorInput({
      headSeq: headStatement.predicate.headSeq,
      headDigest,
    });
    if (anchorInput.preError !== undefined) {
      temporalAnchorResult = makeInvalidAnchorHelperResult();
    } else {
      temporalAnchorResult = await verifyTemporalAnchor({
        headDigest,
        otsBytes: anchorInput.otsBytes,
        headers: anchorInput.headers,
        expectedHeadSeq: headStatement.predicate.headSeq,
        ...(anchorInput.headProofMeta !== undefined
          ? { headProofMeta: anchorInput.headProofMeta }
          : {}),
        options,
      });
    }

    // Phase 3: Activate time-aware collector revocation & algorithm sunset ONLY on online-confirmed anchor
    if (
      temporalAnchorResult.dimension.status === 'confirmed' &&
      temporalAnchorResult.confirmedBitcoinHeight !== null
    ) {
      headVerification = await verifyLedgerHeadBundle(domain.head, {
        ...options,
        bitcoinBlockHeight: temporalAnchorResult.confirmedBitcoinHeight,
        anchorConfirmed: true,
      });
    }
  }

  options.onHeadVerified?.(headVerification, temporalAnchorResult.dimension);

  let headStatus: LedgerHeadStatus;
  if (!headVerification.ok) {
    headStatus = 'invalid_signature';
  } else if (pinnedCheck.status === 'invalid_signature') {
    headStatus = 'invalid_signature';
  } else if (pinnedCheck.status === 'shrunk') {
    headStatus = 'shrunk';
  } else if (!manifestOk) {
    headStatus = 'manifest_mismatch';
  } else if (!indexOk) {
    headStatus = 'index_mismatch';
  } else if (!tombstonesOk) {
    headStatus = 'tombstones_mismatch';
  } else if (!merkleOk) {
    headStatus = 'merkle_mismatch';
  } else {
    headStatus = 'consistent';
  }

  const sortedRecords = [...domain.records].sort((a, b) =>
    compareCodeUnits(a.recordId, b.recordId),
  );
  const recordReports: VerificationReport[] = [];
  const receiptWarningsForSnapshot: string[] = [];
  const seenRecordIds = new Set<string>();
  let anyReceiptInvalid = false;

  for (const record of sortedRecords) {
    seenRecordIds.add(record.recordId);
    if (record.statement === null) {
      continue;
    }

    const receiptSlot = domain.receiptsByRecordId.get(record.recordId);
    let receiptResult: OriginReceiptVerificationResult;
    if (receiptSlot === undefined) {
      receiptResult = {
        dimension: { status: 'absent', type: 'none' },
        warnings: [],
      };
    } else if (receiptSlot.kind === 'invalid') {
      receiptResult = {
        dimension: {
          status: 'invalid',
          type: 'github-web-flow-gpg',
          keyFingerprint: null,
          commitSha: null,
          reason: receiptSlot.reason,
        },
        warnings: ['ORIGIN_RECEIPT_INVALID'],
      };
    } else {
      receiptResult = await verifyOriginReceipt({
        receipt: receiptSlot.receipt,
        recordId: record.recordId,
        expectedMergeCommitSha: record.statement.predicate.pullRequest.mergeCommitSha,
        ...(options.policy !== undefined ? { policy: options.policy } : {}),
        bitcoinBlockHeight: temporalAnchorResult.confirmedBitcoinHeight,
        anchorConfirmed: temporalAnchorResult.dimension.status === 'confirmed',
      });
    }

    if (
      receiptResult.dimension.status === 'invalid' ||
      receiptResult.dimension.status === 'fail'
    ) {
      anyReceiptInvalid = true;
      receiptWarningsForSnapshot.push(...receiptResult.warnings);
    }

    const recordValid = merkleOk && !invalidRecordIds.has(record.recordId);
    const report = buildRecordVerificationReport({
      record,
      statement: record.statement,
      verifiedAt,
      headStatus,
      headVerification,
      temporalAnchor: temporalAnchorResult.dimension,
      temporalAnchorWarnings: temporalAnchorResult.warnings,
      originReceipt: receiptResult.dimension,
      originReceiptWarnings: receiptResult.warnings,
      recordValid,
      extraWarnings: integrityWarnings,
    });
    recordReports.push(report);
  }

  // Fail closed on any orphan or invalid receipt not matching a record in this snapshot
  for (const [receiptRecordId, slot] of domain.receiptsByRecordId.entries()) {
    if (!seenRecordIds.has(receiptRecordId) || slot.kind === 'invalid') {
      anyReceiptInvalid = true;
      receiptWarningsForSnapshot.push('ORIGIN_RECEIPT_INVALID');
    }
  }

  const snapshotWarnings = dedupeWarnings([
    ...temporalAnchorResult.warnings,
    ...headVerification.warnings,
    ...integrityWarnings,
    ...receiptWarningsForSnapshot,
  ]);

  const allRecordsValid = recordReports.every((r) => r.overallGrade !== 'invalid');
  const computedSnapshotGrade = computeOverallGrade({
    headStatus,
    collectorStatus: headVerification.collectorIntegrity.status,
    signatureStatus: headVerification.cryptographicSignature.status,
    anchorStatus: temporalAnchorResult.dimension.status,
    originReceiptStatus: anyReceiptInvalid ? 'invalid' : 'absent',
    merkleVerified: merkleOk && allRecordsValid,
  });

  return SnapshotVerificationReportSchema.parse({
    verifiedAt,
    claimScope: 'snapshot_membership',
    overallGrade: computedSnapshotGrade,
    ledger: {
      headStatus,
      headSeq: headStatement?.predicate.headSeq ?? null,
      headAnchored: temporalAnchorResult.dimension.status === 'confirmed',
      verifiedRecordCount: computedSnapshotGrade === 'invalid' ? 0 : recordReports.length,
    },
    records: recordReports,
    warnings: snapshotWarnings,
  });
}

/**
 * Verify a downloadable offline `snapshot-bundle.json` (v0.1 or v0.2) completely in-browser.
 *
 * Hard invariant: trust roots and `algorithm-policy.json` are NEVER read from the
 * bundle (and `SnapshotBundleSchema.strict()` actively rejects injected fields).
 */
export async function verifySnapshotBundle(
  rawBundle: unknown,
  options: VerifyLedgerOptions = {},
): Promise<SnapshotVerificationReport> {
  const verifiedAt = resolveVerifiedAt(options.now);
  const parsed = SnapshotBundleSchema.safeParse(rawBundle);
  if (!parsed.success) {
    const issueMsg = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
      .join('; ');
    return buildEmptyFailedSnapshotReport({
      verifiedAt,
      headStatus: 'invalid_signature',
      headSeq: null,
      warnings: [`SNAPSHOT_BUNDLE_SCHEMA_INVALID:${issueMsg}`],
    });
  }

  const snapshot = parsed.data;
  const receiptsByRecordId = new Map<string, ReceiptSlot>();
  for (const receipt of snapshot.receipts ?? []) {
    if (receiptsByRecordId.has(receipt.recordId)) {
      receiptsByRecordId.set(receipt.recordId, {
        kind: 'invalid',
        reason: 'duplicate_receipt',
      });
    } else {
      receiptsByRecordId.set(receipt.recordId, { kind: 'valid', receipt });
    }
  }

  return verifyParsedProofDomain(
    {
      head: snapshot.head,
      manifest: snapshot.manifest,
      index: snapshot.index,
      leaves: snapshot.leaves,
      tombstones: snapshot.tombstones,
      records: snapshot.records,
      resolveAnchorInput: ({ headSeq, headDigest }) =>
        resolveSnapshotAnchorInput({
          proofs: snapshot.proofs,
          headSeq,
          headDigest,
        }),
      receiptsByRecordId,
    },
    options,
  );
}

/**
 * Verify a self-contained single-record export (`format: "single-record"`, v0.1 or v0.2)
 * and return both the strict `VerificationReport` and optional structured diff verification details.
 */
export async function verifySingleRecordExportDetailed(
  rawExport: unknown,
  options: VerifySingleRecordOptions = {},
): Promise<SingleRecordVerificationDetailedResult> {
  const verifiedAt = resolveVerifiedAt(options.now);
  const trustedRoot = options.trustedRoot ?? loadBundledTrustedRoot();

  const parsed = SingleRecordExportSchema.safeParse(rawExport);
  if (!parsed.success) {
    const issueMsg = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
      .join('; ');
    const report = VerificationReportSchema.parse({
      recordId: 'unknown',
      overallGrade: 'invalid',
      verifiedAt,
      claimScope: 'snapshot_membership',
      ledger: {
        headStatus: 'invalid_signature',
        headSeq: null,
        headAnchored: false,
      },
      evidenceAge: {
        captureMode: 'incremental',
        capturedAt: verifiedAt,
        anchoredAt: null,
        prMergedAt: verifiedAt,
        mergedToAnchorGapDays: null,
      },
      dimensions: {
        collectorIntegrity: {
          status: 'fail',
          collectorStatus: 'unknown',
          reason: 'invalid_single_record_export',
          runnerEnvironment: null,
          workflowSha: null,
          ownerMatchesContributor: false,
        },
        cryptographicSignature: {
          status: 'fail',
          algorithms: [],
          trustedTimeSource: null,
          trustedTime: null,
          rekorLogIndex: null,
          rekorIntegratedTime: null,
          tufRootVersion: trustedRoot.meta.tufRootVersion,
          trustedRootDate: trustedRoot.meta.trustedRootDate,
        },
        temporalAnchor: {
          status: 'missing',
          bitcoinBlockHeight: null,
          bitcoinBlockTime: null,
          coversFullBundle: false,
          blockHeaderSource: 'unverified_header',
        },
        originReceipt: {
          status: 'absent',
          type: 'none',
        },
        upstreamStatus: {
          status: 'unknown',
          checkedAt: null,
          goneDetectedAt: null,
        },
      },
      warnings: ['NO_TEMPORAL_ANCHOR', `SINGLE_RECORD_EXPORT_SCHEMA_INVALID:${issueMsg}`],
    });
    return { report, diffVerification: null, headDigest: null };
  }

  const exportData = parsed.data;

  // Phase 1: Verify Ledger Head Sigstore bundle (strip any caller-passed anchor height)
  let headVerification = await verifyLedgerHeadBundle(exportData.head, {
    ...options,
    bitcoinBlockHeight: null,
    anchorBitcoinBlockHeight: null,
    anchorConfirmed: false,
  });

  const headStatement = headVerification.headStatement;
  const headDigest = headVerification.headDigest;
  const extraWarnings: string[] = [];

  let pinnedCheck: PinnedHeadCheckResult = { status: 'consistent', warnings: [] };
  let merkleValid = false;
  let contributorMatches = true;

  if (exportData.record.statement !== null && headStatement !== null && headDigest !== null) {
    const statement = exportData.record.statement;
    if (options.pinnedHead !== undefined) {
      pinnedCheck = await checkPinnedHeadConsistency({
        pinnedHead: options.pinnedHead,
        currentHeadStatement: headStatement,
        currentHeadDigest: headDigest,
        options,
      });
      extraWarnings.push(...pinnedCheck.warnings);
    }

    if (
      statement.predicate.contributor.userId !== headStatement.predicate.contributorUserId
    ) {
      contributorMatches = false;
      extraWarnings.push(
        `RECORD_CONTRIBUTOR_MISMATCH:head=${headStatement.predicate.contributorUserId},record=${statement.predicate.contributor.userId}`,
      );
    }

    if (exportData.treeSize !== headStatement.predicate.recordCount) {
      extraWarnings.push(
        `MERKLE_TREE_SIZE_MISMATCH:expected=${headStatement.predicate.recordCount},got=${exportData.treeSize}`,
      );
    } else {
      const leafDigest = computeStatementLeafDigest(statement);
      merkleValid = verifyRecordAuditPath({
        recordId: exportData.record.recordId,
        leafDigest,
        leafIndex: exportData.leafIndex,
        treeSize: exportData.treeSize,
        merklePath: exportData.merklePath,
        expectedRoot: headStatement.predicate.recordsMerkleRoot,
      });
      if (!merkleValid) {
        extraWarnings.push('MERKLE_AUDIT_PATH_INVALID');
      }
    }
  }

  options.onLocalVerified?.({
    head: headVerification,
    ledgerConsistent:
      headVerification.ok &&
      pinnedCheck.status === 'consistent' &&
      merkleValid &&
      contributorMatches,
    verifiedRecordCount: merkleValid && contributorMatches ? 1 : 0,
  });

  // Phase 2: Verify optional attached OTS temporal anchor
  let temporalAnchorResult: TemporalAnchorVerificationResult = makeDefaultMissingAnchorResult();
  if (headStatement !== null && headDigest !== null) {
    if (exportData.headProof !== undefined) {
      let otsBytes: Uint8Array | null = null;
      let decodeFailed = false;
      try {
        otsBytes = decodeBase64Strict(exportData.headProof.otsBase64);
      } catch {
        decodeFailed = true;
      }

      if (decodeFailed) {
        temporalAnchorResult = makeInvalidAnchorHelperResult();
      } else {
        temporalAnchorResult = await verifyTemporalAnchor({
          headDigest,
          otsBytes,
          headers: exportData.blockHeader !== undefined ? [exportData.blockHeader] : [],
          expectedHeadSeq: headStatement.predicate.headSeq,
          headProofMeta: {
            headSeq: exportData.headProof.headSeq,
            headDigest: exportData.headProof.headDigest,
          },
          options,
        });
      }

      // Phase 3: Activate time-aware collector revocation & algorithm sunset ONLY on online-confirmed anchor
      if (
        temporalAnchorResult.dimension.status === 'confirmed' &&
        temporalAnchorResult.confirmedBitcoinHeight !== null
      ) {
        headVerification = await verifyLedgerHeadBundle(exportData.head, {
          ...options,
          bitcoinBlockHeight: temporalAnchorResult.confirmedBitcoinHeight,
          anchorConfirmed: true,
        });
      }
    }
  }

  options.onHeadVerified?.(headVerification, temporalAnchorResult.dimension);

  if (exportData.record.statement === null) {
    const anchorDim = temporalAnchorResult.dimension;
    const anchoredAt =
      anchorDim.status === 'confirmed' || anchorDim.status === 'confirmed_offline'
        ? anchorDim.bitcoinBlockTime
        : null;
    const report = VerificationReportSchema.parse({
      recordId: exportData.record.recordId,
      overallGrade: 'invalid',
      verifiedAt,
      claimScope: 'snapshot_membership',
      ledger: {
        headStatus: headVerification.ok ? 'merkle_mismatch' : 'invalid_signature',
        headSeq: headStatement?.predicate.headSeq ?? null,
        headAnchored: anchorDim.status === 'confirmed',
      },
      evidenceAge: {
        captureMode: 'incremental',
        capturedAt: verifiedAt,
        anchoredAt,
        prMergedAt: verifiedAt,
        mergedToAnchorGapDays: null,
      },
      dimensions: {
        collectorIntegrity: headVerification.collectorIntegrity,
        cryptographicSignature: headVerification.cryptographicSignature,
        temporalAnchor: anchorDim,
        originReceipt: {
          status: 'absent',
          type: 'none',
        },
        upstreamStatus: {
          status: exportData.record.latestObservation.upstreamStatus,
          checkedAt: exportData.record.latestObservation.checkedAt,
          goneDetectedAt: exportData.record.latestObservation.goneDetectedAt,
        },
      },
      warnings: dedupeWarnings([
        ...temporalAnchorResult.warnings,
        ...headVerification.warnings,
        'RECORD_STATEMENT_MISSING',
      ]),
    });
    return { report, diffVerification: null, headDigest };
  }

  const statement = exportData.record.statement;

  const receiptResult = await verifyOriginReceipt({
    receipt: exportData.receipt,
    recordId: exportData.record.recordId,
    expectedMergeCommitSha: statement.predicate.pullRequest.mergeCommitSha,
    ...(options.policy !== undefined ? { policy: options.policy } : {}),
    bitcoinBlockHeight: temporalAnchorResult.confirmedBitcoinHeight,
    anchorConfirmed: temporalAnchorResult.dimension.status === 'confirmed',
  });

  let diffVerification: DiffVerificationResult | null = null;
  let diffFailed = false;
  if (options.diffBytes !== undefined) {
    diffVerification = verifyDiffAgainstStatement(statement, options.diffBytes);
    options.onDiffVerified?.(diffVerification);
    if (diffVerification.status === 'mismatch') {
      diffFailed = true;
      extraWarnings.push(
        `DIFF_HASH_MISMATCH:${diffVerification.mismatchedAlgorithms.join(',')}`,
      );
    } else if (diffVerification.status === 'fallback_commit_digest') {
      extraWarnings.push(`DIFF_FALLBACK_COMMIT_DIGEST:${diffVerification.diffStatus}`);
    }
  }

  let headStatus: LedgerHeadStatus;
  if (!headVerification.ok) {
    headStatus = 'invalid_signature';
  } else if (pinnedCheck.status === 'invalid_signature') {
    headStatus = 'invalid_signature';
  } else if (pinnedCheck.status === 'shrunk') {
    headStatus = 'shrunk';
  } else if (!merkleValid || !contributorMatches) {
    headStatus = 'merkle_mismatch';
  } else {
    headStatus = 'consistent';
  }

  const recordValid = merkleValid && contributorMatches && !diffFailed;
  const report = buildRecordVerificationReport({
    record: exportData.record,
    statement,
    verifiedAt,
    headStatus,
    headVerification,
    temporalAnchor: temporalAnchorResult.dimension,
    temporalAnchorWarnings: temporalAnchorResult.warnings,
    originReceipt: receiptResult.dimension,
    originReceiptWarnings: receiptResult.warnings,
    recordValid,
    extraWarnings,
  });

  return { report, diffVerification, headDigest };
}

/**
 * Verify a self-contained single-record export (`format: "single-record"`, v0.1 or v0.2)
 * completely in-browser.
 */
export async function verifySingleRecordExport(
  rawExport: unknown,
  options: VerifySingleRecordOptions = {},
): Promise<VerificationReport> {
  return (await verifySingleRecordExportDetailed(rawExport, options)).report;
}
