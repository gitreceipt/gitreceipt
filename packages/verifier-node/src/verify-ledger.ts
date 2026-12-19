import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import {
  BitcoinBlockHeaderRecordSchema,
  compareCodeUnits,
  computeHeadBundleDigest,
  computeManifestSha256,
  computeMultiHash,
  computeOverallGrade,
  computeProofIndexSha256,
  computeRecordsMerkleRoot,
  computeStatementLeafDigest,
  computeTombstonesSha256,
  LedgerHeadEnvelopeSchema,
  LeavesFileSchema,
  ManifestSchema,
  OriginReceiptFileSchema,
  partitionTombstones,
  ProofIndexSchema,
  RecordEnvelopeSchema,
  SingleRecordExportSchema,
  SnapshotBundleSchema,
  SnapshotVerificationReportSchema,
  sortRecordLeaves,
  sortTombstones,
  TombstoneSchema,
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
  extends Omit<VerifyHeadOptions, 'bitcoinBlockHeight' | 'anchorConfirmed'>,
    VerifyTemporalAnchorOptions {
  /** Optional locally pinned earlier Ledger Head envelope (`--pin-head`) for rollback/shrinkage detection. */
  readonly pinnedHead?: LedgerHeadEnvelope;
}

export interface VerifySingleRecordOptions extends VerifyLedgerOptions {
  /** Optional local `.diff` bytes (`--diff`) for triple-hash verification against the PR statement. */
  readonly diffBytes?: Uint8Array;
  /** Optional hook receiving structured diff verification details alongside the strict VerificationReport. */
  readonly onDiffVerified?: (result: DiffVerificationResult) => void;
}

export interface SingleRecordVerificationDetailedResult {
  readonly report: VerificationReport;
  readonly diffVerification: DiffVerificationResult | null;
  readonly headDigest: string | null;
}

export type VerifyPreviousLedgerOptions = VerifyHeadOptions;

export type PreviousLedgerVerificationResult =
  | {
      readonly ok: true;
      readonly headSeq: number;
      readonly prevHeadDigest: string;
      readonly inheritedLeaves: readonly RecordLeafEntry[];
      readonly inheritedRecords: Map<string, RecordEnvelope>;
      readonly appliedTombstones: readonly Tombstone[];
      readonly pendingTombstones: readonly Tombstone[];
      readonly prevHeadStatement: LedgerHeadStatement;
    }
  | {
      readonly ok: false;
      readonly reason: string;
      readonly details: readonly string[];
    };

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

function computeEvidenceAge(
  statement: GitHubPrStatement,
  temporalAnchor: TemporalAnchorDimension,
): VerificationReport['evidenceAge'] {
  const hasAnchorTime =
    (temporalAnchor.status === 'confirmed' || temporalAnchor.status === 'confirmed_offline') &&
    temporalAnchor.bitcoinBlockTime !== null;
  const anchoredAt = hasAnchorTime ? temporalAnchor.bitcoinBlockTime : null;
  const mergedToAnchorGapDays =
    anchoredAt !== null
      ? Math.floor(
          (Date.parse(anchoredAt) - Date.parse(statement.predicate.pullRequest.mergedAt)) /
            86_400_000,
        )
      : null;

  return {
    captureMode: statement.predicate.captureMode,
    capturedAt: statement.predicate.capturedAt,
    anchoredAt,
    prMergedAt: statement.predicate.pullRequest.mergedAt,
    mergedToAnchorGapDays,
  };
}

/**
 * Verify local `.diff` bytes against a PR statement's subject digest (`--diff`).
 * Computes heterogeneous triple-hash (`sha256`, `sha384`, `sha3_256`) and compares
 * against `statement.subject[0].digest`; gracefully notes fallback `gitCommit` digest
 * when `diffStatus !== 'hashed'`.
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

function checkPinnedHeadConsistency(params: {
  readonly pinnedHead: LedgerHeadEnvelope;
  readonly currentHeadStatement: LedgerHeadStatement;
  readonly currentHeadDigest: string;
  readonly appliedTombstones?: readonly Tombstone[];
  readonly options: VerifyHeadOptions;
}): PinnedHeadCheckResult {
  const { pinnedHead, currentHeadStatement, currentHeadDigest, appliedTombstones, options } =
    params;

  const pinnedResult = verifyLedgerHeadBundle(pinnedHead, {
    ...options,
    bitcoinBlockHeight: null,
    anchorConfirmed: false,
    expectedContributorUserId:
      options.expectedContributorUserId ?? currentHeadStatement.predicate.contributorUserId,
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
    evidenceAge: computeEvidenceAge(statement, temporalAnchor),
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
  /** Resolves OTS proof bytes & Bitcoin block headers once `headSeq` & `headDigest` are known. */
  readonly resolveAnchorInput: (params: {
    readonly headSeq: number;
    readonly headDigest: string;
  }) => ResolvedAnchorInput;
  /** Optional map of per-record origin receipts (or disk/bundle schema error markers). */
  readonly receiptsByRecordId: ReadonlyMap<string, ReceiptSlot>;
}

async function verifyParsedProofDomain(
  domain: ParsedProofDomain,
  options: VerifyLedgerOptions,
): Promise<SnapshotVerificationReport> {
  const verifiedAt = resolveVerifiedAt(options.now);

  // Phase 1: Verify Ledger Head Sigstore bundle & decode Head statement (never inherit caller-supplied anchor height)
  let headVerification = verifyLedgerHeadBundle(domain.head, {
    ...options,
    bitcoinBlockHeight: null,
    anchorConfirmed: false,
  });

  // Phase 2: Verify OpenTimestamps temporal anchor (if present) for the decoded head
  let temporalAnchorResult: TemporalAnchorVerificationResult = makeDefaultMissingAnchorResult();
  if (headVerification.headStatement !== null && headVerification.headDigest !== null) {
    const anchorInput = domain.resolveAnchorInput({
      headSeq: headVerification.headStatement.predicate.headSeq,
      headDigest: headVerification.headDigest,
    });
    if (anchorInput.preError !== undefined) {
      temporalAnchorResult = makeInvalidAnchorHelperResult();
    } else {
      temporalAnchorResult = await verifyTemporalAnchor({
        headDigest: headVerification.headDigest,
        otsBytes: anchorInput.otsBytes,
        headers: anchorInput.headers,
        expectedHeadSeq: headVerification.headStatement.predicate.headSeq,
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
      headVerification = verifyLedgerHeadBundle(domain.head, {
        ...options,
        bitcoinBlockHeight: temporalAnchorResult.confirmedBitcoinHeight,
        anchorConfirmed: true,
      });
    }
  }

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

    // 4. Optional --pin-head chain & shrinkage verification
    if (options.pinnedHead !== undefined) {
      pinnedCheck = checkPinnedHeadConsistency({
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
  const recordIdsInSnapshot = new Set<string>(sortedRecords.map((r) => r.recordId));
  const recordReports: VerificationReport[] = [];
  const receiptWarningsForSnapshot: string[] = [];
  let anyReceiptInvalid = false;

  // Fail closed on any orphan or malformed receipt not matched to a record in this snapshot.
  for (const [receiptRecordId, slot] of domain.receiptsByRecordId.entries()) {
    if (slot.kind === 'invalid' || !recordIdsInSnapshot.has(receiptRecordId)) {
      anyReceiptInvalid = true;
      receiptWarningsForSnapshot.push('ORIGIN_RECEIPT_INVALID');
    }
  }

  for (const record of sortedRecords) {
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

function buildSnapshotReceiptsMap(
  receipts: readonly OriginReceiptFile[] | undefined,
): Map<string, ReceiptSlot> {
  const map = new Map<string, ReceiptSlot>();
  for (const receipt of receipts ?? []) {
    if (map.has(receipt.recordId)) {
      map.set(receipt.recordId, { kind: 'invalid', reason: 'duplicate_receipt' });
    } else {
      map.set(receipt.recordId, { kind: 'valid', receipt });
    }
  }
  return map;
}

/**
 * Verify a downloadable offline `snapshot-bundle.json` (v0.1 or v0.2).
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
  return verifyParsedProofDomain(
    {
      head: snapshot.head,
      manifest: snapshot.manifest,
      index: snapshot.index,
      leaves: snapshot.leaves,
      tombstones: snapshot.tombstones,
      records: snapshot.records,
      resolveAnchorInput: ({ headSeq, headDigest }) =>
        resolveSnapshotAnchorInput({ proofs: snapshot.proofs, headSeq, headDigest }),
      receiptsByRecordId: buildSnapshotReceiptsMap(snapshot.receipts),
    },
    options,
  );
}

interface DiskLedgerReadSuccess {
  readonly ok: true;
  readonly ledgerDir: string;
  readonly proofsDir: string | null;
  readonly head: LedgerHeadEnvelope;
  readonly manifest: Manifest;
  readonly index: ProofIndex;
  readonly leaves: LeavesFile;
  readonly tombstones: readonly Tombstone[];
  readonly records: readonly RecordEnvelope[];
}

interface DiskLedgerReadFailure {
  readonly ok: false;
  readonly headStatus: LedgerHeadStatus;
  readonly reason: string;
  readonly details: readonly string[];
}

type DiskLedgerReadResult = DiskLedgerReadSuccess | DiskLedgerReadFailure;

function resolveLedgerAndProofsDirs(dirPath: string): {
  readonly ledgerDir: string;
  readonly proofsDir: string | null;
} {
  const nestedLedger = join(dirPath, 'ledger');
  const ledgerDir =
    existsSync(nestedLedger) && statSync(nestedLedger).isDirectory() ? nestedLedger : dirPath;

  const directProofs = join(dirPath, 'proofs');
  if (existsSync(directProofs) && statSync(directProofs).isDirectory()) {
    return { ledgerDir, proofsDir: directProofs };
  }

  if (basename(ledgerDir) === 'ledger') {
    const siblingProofs = join(dirname(ledgerDir), 'proofs');
    if (existsSync(siblingProofs) && statSync(siblingProofs).isDirectory()) {
      return { ledgerDir, proofsDir: siblingProofs };
    }
  }

  return { ledgerDir, proofsDir: null };
}

function readJsonFileStrict(
  filePath: string,
): { readonly ok: true; readonly data: unknown } | { readonly ok: false; readonly error: string } {
  try {
    const text = readFileSync(filePath, 'utf8');
    return { ok: true, data: JSON.parse(text) };
  } catch (err) {
    return {
      ok: false,
      error: `${filePath}: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

function readLedgerDirectoryProofDomain(dirPath: string): DiskLedgerReadResult {
  if (!existsSync(dirPath) || !statSync(dirPath).isDirectory()) {
    return {
      ok: false,
      headStatus: 'missing',
      reason: 'ledger_directory_missing',
      details: [`Ledger directory does not exist: ${dirPath}`],
    };
  }

  const { ledgerDir, proofsDir } = resolveLedgerAndProofsDirs(dirPath);
  const headPath = join(ledgerDir, 'head.json');
  if (!existsSync(headPath)) {
    return {
      ok: false,
      headStatus: 'missing',
      reason: 'head_missing',
      details: ['LEDGER_HEAD_MISSING'],
    };
  }

  const headJson = readJsonFileStrict(headPath);
  if (!headJson.ok) {
    return {
      ok: false,
      headStatus: 'invalid_signature',
      reason: 'invalid_head_json',
      details: [headJson.error],
    };
  }
  const headParsed = LedgerHeadEnvelopeSchema.safeParse(headJson.data);
  if (!headParsed.success) {
    return {
      ok: false,
      headStatus: 'invalid_signature',
      reason: 'invalid_head_envelope',
      details: headParsed.error.issues.map(
        (i) => `head.json ${i.path.join('.') || '<root>'}: ${i.message}`,
      ),
    };
  }

  const manifestPath = join(ledgerDir, 'manifest.json');
  if (!existsSync(manifestPath)) {
    return {
      ok: false,
      headStatus: 'manifest_mismatch',
      reason: 'manifest_missing',
      details: ['LEDGER_MANIFEST_MISSING'],
    };
  }
  const manifestJson = readJsonFileStrict(manifestPath);
  if (!manifestJson.ok) {
    return {
      ok: false,
      headStatus: 'manifest_mismatch',
      reason: 'invalid_manifest_json',
      details: [manifestJson.error],
    };
  }
  const manifestParsed = ManifestSchema.safeParse(manifestJson.data);
  if (!manifestParsed.success) {
    return {
      ok: false,
      headStatus: 'manifest_mismatch',
      reason: 'invalid_manifest_schema',
      details: manifestParsed.error.issues.map(
        (i) => `manifest.json ${i.path.join('.') || '<root>'}: ${i.message}`,
      ),
    };
  }

  const indexPath = join(ledgerDir, 'index.json');
  if (!existsSync(indexPath)) {
    return {
      ok: false,
      headStatus: 'index_mismatch',
      reason: 'index_missing',
      details: ['LEDGER_INDEX_MISSING'],
    };
  }
  const indexJson = readJsonFileStrict(indexPath);
  if (!indexJson.ok) {
    return {
      ok: false,
      headStatus: 'index_mismatch',
      reason: 'invalid_index_json',
      details: [indexJson.error],
    };
  }
  const indexParsed = ProofIndexSchema.safeParse(indexJson.data);
  if (!indexParsed.success) {
    return {
      ok: false,
      headStatus: 'index_mismatch',
      reason: 'invalid_index_schema',
      details: indexParsed.error.issues.map(
        (i) => `index.json ${i.path.join('.') || '<root>'}: ${i.message}`,
      ),
    };
  }

  const leavesPath = join(ledgerDir, 'leaves.json');
  if (!existsSync(leavesPath)) {
    return {
      ok: false,
      headStatus: 'merkle_mismatch',
      reason: 'leaves_missing',
      details: ['LEDGER_LEAVES_MISSING'],
    };
  }
  const leavesJson = readJsonFileStrict(leavesPath);
  if (!leavesJson.ok) {
    return {
      ok: false,
      headStatus: 'merkle_mismatch',
      reason: 'invalid_leaves_json',
      details: [leavesJson.error],
    };
  }
  const leavesParsed = LeavesFileSchema.safeParse(leavesJson.data);
  if (!leavesParsed.success) {
    return {
      ok: false,
      headStatus: 'merkle_mismatch',
      reason: 'invalid_leaves_schema',
      details: leavesParsed.error.issues.map(
        (i) => `leaves.json ${i.path.join('.') || '<root>'}: ${i.message}`,
      ),
    };
  }

  // Read records/*.json
  const records: RecordEnvelope[] = [];
  const recordsDir = join(ledgerDir, 'records');
  if (existsSync(recordsDir) && statSync(recordsDir).isDirectory()) {
    const filenames = readdirSync(recordsDir)
      .filter((name) => name.endsWith('.json'))
      .sort(compareCodeUnits);
    for (const filename of filenames) {
      const filePath = join(recordsDir, filename);
      const raw = readJsonFileStrict(filePath);
      if (!raw.ok) {
        return {
          ok: false,
          headStatus: 'merkle_mismatch',
          reason: 'invalid_record_json',
          details: [raw.error],
        };
      }
      const parsed = RecordEnvelopeSchema.safeParse(raw.data);
      if (!parsed.success) {
        return {
          ok: false,
          headStatus: 'merkle_mismatch',
          reason: 'invalid_record_schema',
          details: parsed.error.issues.map(
            (i) => `records/${filename} ${i.path.join('.') || '<root>'}: ${i.message}`,
          ),
        };
      }
      records.push(parsed.data);
    }
  }

  // Read tombstones/*.json
  const tombstones: Tombstone[] = [];
  const tombstonesDir = join(ledgerDir, 'tombstones');
  if (existsSync(tombstonesDir) && statSync(tombstonesDir).isDirectory()) {
    const filenames = readdirSync(tombstonesDir)
      .filter((name) => name.endsWith('.json'))
      .sort(compareCodeUnits);
    for (const filename of filenames) {
      const filePath = join(tombstonesDir, filename);
      const raw = readJsonFileStrict(filePath);
      if (!raw.ok) {
        return {
          ok: false,
          headStatus: 'tombstones_mismatch',
          reason: 'invalid_tombstone_json',
          details: [raw.error],
        };
      }
      const parsed = TombstoneSchema.safeParse(raw.data);
      if (!parsed.success) {
        return {
          ok: false,
          headStatus: 'tombstones_mismatch',
          reason: 'invalid_tombstone_schema',
          details: parsed.error.issues.map(
            (i) => `tombstones/${filename} ${i.path.join('.') || '<root>'}: ${i.message}`,
          ),
        };
      }
      tombstones.push(parsed.data);
    }
  }

  return {
    ok: true,
    ledgerDir,
    proofsDir,
    head: headParsed.data,
    manifest: manifestParsed.data,
    index: indexParsed.data,
    leaves: leavesParsed.data,
    tombstones,
    records,
  };
}

function readDiskAnchorInput(
  proofsDir: string | null,
  headSeq: number,
): ResolvedAnchorInput {
  if (proofsDir === null) {
    return { otsBytes: null, headers: [] };
  }

  const otsPath = join(proofsDir, `head-${headSeq}.ots`);
  if (!existsSync(otsPath)) {
    return { otsBytes: null, headers: [] };
  }

  let otsBytes: Uint8Array;
  try {
    const buf = readFileSync(otsPath);
    otsBytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  } catch (err) {
    return {
      otsBytes: null,
      headers: [],
      preError: `ots_read_failed:${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const headers: BitcoinBlockHeaderRecord[] = [];
  const headersDir = join(proofsDir, 'headers');
  if (existsSync(headersDir) && statSync(headersDir).isDirectory()) {
    const filenames = readdirSync(headersDir)
      .filter((name) => name.endsWith('.json'))
      .sort(compareCodeUnits);
    for (const filename of filenames) {
      const filePath = join(headersDir, filename);
      const raw = readJsonFileStrict(filePath);
      if (!raw.ok) {
        return {
          otsBytes: null,
          headers: [],
          preError: `invalid_header_json:${filename}`,
        };
      }
      const parsed = BitcoinBlockHeaderRecordSchema.safeParse(raw.data);
      if (!parsed.success) {
        return {
          otsBytes: null,
          headers: [],
          preError: `invalid_header_schema:${filename}`,
        };
      }
      if (filename !== `${parsed.data.height}.json`) {
        return {
          otsBytes: null,
          headers: [],
          preError: `header_filename_height_mismatch:${filename}`,
        };
      }
      headers.push(parsed.data);
    }
  }

  return { otsBytes, headers };
}

function readDiskOriginReceipts(ledgerDir: string): Map<string, ReceiptSlot> {
  const map = new Map<string, ReceiptSlot>();
  const receiptsDir = join(ledgerDir, 'receipts');
  if (!existsSync(receiptsDir) || !statSync(receiptsDir).isDirectory()) {
    return map;
  }

  const filenames = readdirSync(receiptsDir)
    .filter((name) => name.endsWith('.json'))
    .sort(compareCodeUnits);

  for (const filename of filenames) {
    const fileRecordId = filename.slice(0, -'.json'.length);
    const filePath = join(receiptsDir, filename);
    const raw = readJsonFileStrict(filePath);
    if (!raw.ok) {
      map.set(fileRecordId, { kind: 'invalid', reason: 'invalid_receipt_json' });
      continue;
    }
    const parsed = OriginReceiptFileSchema.safeParse(raw.data);
    if (!parsed.success) {
      map.set(fileRecordId, { kind: 'invalid', reason: 'invalid_receipt_schema' });
      continue;
    }
    const receipt = parsed.data;
    if (receipt.recordId !== fileRecordId) {
      map.set(fileRecordId, { kind: 'invalid', reason: 'receipt_filename_record_id_mismatch' });
      continue;
    }
    if (map.has(receipt.recordId)) {
      map.set(receipt.recordId, { kind: 'invalid', reason: 'duplicate_receipt' });
    } else {
      map.set(receipt.recordId, { kind: 'valid', receipt });
    }
  }

  return map;
}

/**
 * Verify a local GitReceipt ledger directory (`ledger/head.json`, `manifest.json`,
 * `index.json`, `leaves.json`, `records/*.json`, `tombstones/*.json`, plus optional v0.2
 * `proofs/head-<seq>.ots`, `proofs/headers/<height>.json`, and `ledger/receipts/<recordId>.json`).
 *
 * Accepts either the worktree root containing `ledger/` or the `ledger/` directory itself.
 * Hard invariant: NEVER loads trust roots or `algorithm-policy.json` from `dirPath`.
 */
export async function verifyLedgerDirectory(
  dirPath: string,
  options: VerifyLedgerOptions = {},
): Promise<SnapshotVerificationReport> {
  const verifiedAt = resolveVerifiedAt(options.now);
  const disk = readLedgerDirectoryProofDomain(dirPath);
  if (!disk.ok) {
    return buildEmptyFailedSnapshotReport({
      verifiedAt,
      headStatus: disk.headStatus,
      headSeq: null,
      warnings: disk.details,
    });
  }

  const receiptsByRecordId = readDiskOriginReceipts(disk.ledgerDir);

  return verifyParsedProofDomain(
    {
      head: disk.head,
      manifest: disk.manifest,
      index: disk.index,
      leaves: disk.leaves,
      tombstones: disk.tombstones,
      records: disk.records,
      resolveAnchorInput: ({ headSeq }) => readDiskAnchorInput(disk.proofsDir, headSeq),
      receiptsByRecordId,
    },
    options,
  );
}

/**
 * Verify a self-contained single-record export (`format: "single-record"`, v0.1 or v0.2)
 * and return both the strict `VerificationReport` and optional structured `--diff` details.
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
  let headVerification = verifyLedgerHeadBundle(exportData.head, {
    ...options,
    bitcoinBlockHeight: null,
    anchorConfirmed: false,
  });

  // Verify optional OTS temporal anchor on the exported head
  let temporalAnchorResult: TemporalAnchorVerificationResult = makeDefaultMissingAnchorResult();
  if (headVerification.headStatement !== null && headVerification.headDigest !== null) {
    if (exportData.headProof !== undefined) {
      let otsBytes: Uint8Array | null = null;
      let base64Err: string | null = null;
      try {
        otsBytes = decodeBase64Strict(exportData.headProof.otsBase64);
      } catch (err) {
        base64Err = `invalid_ots_base64:${err instanceof Error ? err.message : String(err)}`;
      }
      if (base64Err !== null) {
        temporalAnchorResult = makeInvalidAnchorHelperResult();
      } else {
        temporalAnchorResult = await verifyTemporalAnchor({
          headDigest: headVerification.headDigest,
          otsBytes,
          headers: exportData.blockHeader !== undefined ? [exportData.blockHeader] : [],
          expectedHeadSeq: headVerification.headStatement.predicate.headSeq,
          headProofMeta: {
            headSeq: exportData.headProof.headSeq,
            headDigest: exportData.headProof.headDigest,
          },
          options,
        });
      }
    }

    if (
      temporalAnchorResult.dimension.status === 'confirmed' &&
      temporalAnchorResult.confirmedBitcoinHeight !== null
    ) {
      headVerification = verifyLedgerHeadBundle(exportData.head, {
        ...options,
        bitcoinBlockHeight: temporalAnchorResult.confirmedBitcoinHeight,
        anchorConfirmed: true,
      });
    }
  }

  const headStatement = headVerification.headStatement;
  const headDigest = headVerification.headDigest;
  const extraWarnings: string[] = [];

  if (exportData.record.statement === null) {
    const report = VerificationReportSchema.parse({
      recordId: exportData.record.recordId,
      overallGrade: 'invalid',
      verifiedAt,
      claimScope: 'snapshot_membership',
      ledger: {
        headStatus: headVerification.ok ? 'merkle_mismatch' : 'invalid_signature',
        headSeq: headStatement?.predicate.headSeq ?? null,
        headAnchored: temporalAnchorResult.dimension.status === 'confirmed',
      },
      evidenceAge: {
        captureMode: 'incremental',
        capturedAt: verifiedAt,
        anchoredAt: null,
        prMergedAt: verifiedAt,
        mergedToAnchorGapDays: null,
      },
      dimensions: {
        collectorIntegrity: headVerification.collectorIntegrity,
        cryptographicSignature: headVerification.cryptographicSignature,
        temporalAnchor: temporalAnchorResult.dimension,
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
  let pinnedCheck: PinnedHeadCheckResult = { status: 'consistent', warnings: [] };
  let merkleValid = false;
  let contributorMatches = true;

  if (headStatement !== null && headDigest !== null) {
    if (options.pinnedHead !== undefined) {
      pinnedCheck = checkPinnedHeadConsistency({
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

  // Verify optional GitHub web-flow origin receipt
  const originReceiptResult = await verifyOriginReceipt({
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
    originReceipt: originReceiptResult.dimension,
    originReceiptWarnings: originReceiptResult.warnings,
    recordValid,
    extraWarnings,
  });

  return { report, diffVerification, headDigest };
}

/**
 * Verify a self-contained single-record export (`format: "single-record"`, v0.1 or v0.2).
 * Verifies `head.json` Sigstore signature + 5 OIDC claims, recomputes `leafDigest`
 * from `record.statement`, checks RFC 6962 `merklePath`, verifies optional OTS anchor
 * and GitHub `web-flow` receipt, and optionally checks `--diff` and `--pin-head`.
 */
export async function verifySingleRecordExport(
  rawExport: unknown,
  options: VerifySingleRecordOptions = {},
): Promise<VerificationReport> {
  return (await verifySingleRecordExportDetailed(rawExport, options)).report;
}

/**
 * Verify a previous P1/v0.2 ledger on disk before the collector inherits old leaves into a
 * new signed Head (RFC §12.1 & IMPLEMENTATION_PLAN §§2.5–2.6).
 *
 * Strictly verifies the signed proof domain (`head.json`, `manifest.json`, `index.json`,
 * `leaves.json`, `records/*.json`, `tombstones/*.json`); stays synchronous because
 * `proofs/` and `ledger/receipts/` are unsigned self-authenticating auxiliary domains.
 */
export function verifyPreviousLedgerForCollector(
  dirPath: string,
  options: VerifyPreviousLedgerOptions = {},
): PreviousLedgerVerificationResult {
  const disk = readLedgerDirectoryProofDomain(dirPath);
  if (!disk.ok) {
    return {
      ok: false,
      reason: disk.reason,
      details: disk.details,
    };
  }

  // 1. Full Head Sigstore + OIDC verification (with Day-2 currentRunnerOidc self-trust support)
  const headResult = verifyLedgerHeadBundle(disk.head, options);
  if (!headResult.ok || headResult.headStatement === null || headResult.headDigest === null) {
    return {
      ok: false,
      reason: headResult.failureReason ?? 'invalid_head_signature',
      details:
        headResult.warnings.length > 0
          ? headResult.warnings
          : ['Previous Ledger Head failed Sigstore or OIDC verification'],
    };
  }

  const prevHeadStatement = headResult.headStatement;
  const prevHeadDigest = headResult.headDigest;
  const expectedUserId = prevHeadStatement.predicate.contributorUserId;

  // 2. Verify manifestSha256 & contributor match
  const computedManifestSha = computeManifestSha256(disk.manifest);
  if (computedManifestSha !== prevHeadStatement.predicate.manifestSha256) {
    return {
      ok: false,
      reason: 'manifest_mismatch',
      details: [
        `manifestSha256 mismatch: expected ${prevHeadStatement.predicate.manifestSha256}, got ${computedManifestSha}`,
      ],
    };
  }
  if (disk.manifest.contributor.userId !== expectedUserId) {
    return {
      ok: false,
      reason: 'manifest_mismatch',
      details: [
        `manifest contributor userId (${disk.manifest.contributor.userId}) does not match head (${expectedUserId})`,
      ],
    };
  }

  // 3. Verify indexSha256
  const computedIndexSha = computeProofIndexSha256(disk.index);
  if (computedIndexSha !== prevHeadStatement.predicate.indexSha256) {
    return {
      ok: false,
      reason: 'index_mismatch',
      details: [
        `indexSha256 mismatch: expected ${prevHeadStatement.predicate.indexSha256}, got ${computedIndexSha}`,
      ],
    };
  }

  // 4. Validate leaves.json structural sorting & canonical Merkle root
  let sortedPrevLeavesFromFile: RecordLeafEntry[];
  try {
    sortedPrevLeavesFromFile = sortRecordLeaves(disk.leaves.leaves);
  } catch (err) {
    return {
      ok: false,
      reason: 'leaves_mismatch',
      details: [err instanceof Error ? err.message : String(err)],
    };
  }
  if (!leavesMatchExactly(disk.leaves.leaves, sortedPrevLeavesFromFile)) {
    return {
      ok: false,
      reason: 'leaves_mismatch',
      details: ['leaves.json entries are not in canonical code-unit recordId order'],
    };
  }
  if (sortedPrevLeavesFromFile.length !== prevHeadStatement.predicate.recordCount) {
    return {
      ok: false,
      reason: 'leaves_mismatch',
      details: [
        `leaves.json count (${sortedPrevLeavesFromFile.length}) does not match prevHead recordCount (${prevHeadStatement.predicate.recordCount})`,
      ],
    };
  }

  // 5. Partition disk tombstones against prevLeaves
  let appliedTombstones: Tombstone[];
  let pendingTombstones: Tombstone[];
  try {
    const partitioned = partitionTombstones({
      diskTombstones: disk.tombstones,
      prevLeaves: sortedPrevLeavesFromFile,
    });
    appliedTombstones = partitioned.appliedTombstones;
    pendingTombstones = partitioned.pendingTombstones;
  } catch (err) {
    return {
      ok: false,
      reason: 'tombstones_mismatch',
      details: [err instanceof Error ? err.message : String(err)],
    };
  }

  // 6. Validate appliedTombstones hash against prevHead.tombstonesSha256
  const computedAppliedTombstonesSha = computeTombstonesSha256(appliedTombstones);
  if (computedAppliedTombstonesSha !== prevHeadStatement.predicate.tombstonesSha256) {
    return {
      ok: false,
      reason: 'tombstones_mismatch',
      details: [
        `appliedTombstones sha256 mismatch: expected ${prevHeadStatement.predicate.tombstonesSha256}, got ${computedAppliedTombstonesSha}`,
      ],
    };
  }

  const allTombstoneIds = new Set<string>([
    ...appliedTombstones.map((t) => t.recordId),
    ...pendingTombstones.map((t) => t.recordId),
  ]);

  // 7. Recompute leafDigest directly from EVERY disk records/*.json statement
  const inheritedRecords = new Map<string, RecordEnvelope>();
  const diskLeavesUnsorted: RecordLeafEntry[] = [];

  for (const record of disk.records) {
    if (record.statement === null) {
      return {
        ok: false,
        reason: 'missing_record_statement',
        details: [`Record "${record.recordId}" is missing its in-toto statement`],
      };
    }
    if (inheritedRecords.has(record.recordId)) {
      return {
        ok: false,
        reason: 'duplicate_record',
        details: [`Duplicate disk record for recordId "${record.recordId}"`],
      };
    }
    if (allTombstoneIds.has(record.recordId)) {
      return {
        ok: false,
        reason: 'retracted_record_still_present',
        details: [
          `Record "${record.recordId}" has a tombstone but its record file still exists on disk`,
        ],
      };
    }
    if (record.statement.predicate.contributor.userId !== expectedUserId) {
      return {
        ok: false,
        reason: 'record_contributor_mismatch',
        details: [
          `Record "${record.recordId}" contributor userId (${record.statement.predicate.contributor.userId}) does not match head (${expectedUserId})`,
        ],
      };
    }

    inheritedRecords.set(record.recordId, record);
    diskLeavesUnsorted.push({
      recordId: record.recordId,
      leafDigest: computeStatementLeafDigest(record.statement),
    });
  }

  const inheritedLeaves = sortRecordLeaves(diskLeavesUnsorted);
  const pendingTombstoneLeaves: RecordLeafEntry[] = pendingTombstones.map((t) => ({
    recordId: t.recordId,
    leafDigest: t.previousLeafDigest,
  }));

  // 8. Combine surviving disk leaves + pendingTombstones[].previousLeafDigest and verify prevHead root & leaves.json
  let combinedResult: { readonly sortedLeaves: readonly RecordLeafEntry[]; readonly merkleRoot: string };
  try {
    combinedResult = computeRecordsMerkleRoot([
      ...inheritedLeaves,
      ...pendingTombstoneLeaves,
    ]);
  } catch (err) {
    return {
      ok: false,
      reason: 'merkle_mismatch',
      details: [err instanceof Error ? err.message : String(err)],
    };
  }

  if (combinedResult.sortedLeaves.length !== prevHeadStatement.predicate.recordCount) {
    return {
      ok: false,
      reason: 'merkle_mismatch',
      details: [
        `Recomputed record count (${combinedResult.sortedLeaves.length}: ${inheritedLeaves.length} disk + ${pendingTombstones.length} pending tombstones) does not match prevHead recordCount (${prevHeadStatement.predicate.recordCount})`,
      ],
    };
  }

  if (combinedResult.merkleRoot !== prevHeadStatement.predicate.recordsMerkleRoot) {
    return {
      ok: false,
      reason: 'merkle_mismatch',
      details: [
        `Recomputed recordsMerkleRoot (${combinedResult.merkleRoot}) does not match prevHead (${prevHeadStatement.predicate.recordsMerkleRoot})`,
      ],
    };
  }

  if (!leavesMatchExactly(disk.leaves.leaves, combinedResult.sortedLeaves)) {
    return {
      ok: false,
      reason: 'leaves_mismatch',
      details: [
        'leaves.json does not match recomputed leaves from disk records + pending tombstones',
      ],
    };
  }

  return {
    ok: true,
    headSeq: prevHeadStatement.predicate.headSeq,
    prevHeadDigest,
    inheritedLeaves,
    inheritedRecords,
    appliedTombstones,
    pendingTombstones,
    prevHeadStatement,
  };
}
