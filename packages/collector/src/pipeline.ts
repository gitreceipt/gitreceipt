import {
  DEFAULT_ALGORITHM_POLICY,
  DEFAULT_POLICY_VERSION,
  GITHUB_API_ORIGIN,
  HEARTBEAT_INTERVAL_DAYS,
  IN_TOTO_STATEMENT_TYPE,
  GitHubPrStatementSchema,
  LeavesFileSchema,
  LedgerHeadEnvelopeSchema,
  ManifestSchema,
  ProofIndexSchema,
  RecordEnvelopeSchema,
  RetainedUnverifiedLedgerSchema,
  SCHEMA_URIS,
  SnapshotBundleSchema,
  StatsOnlyLedgerSchema,
  TombstoneSchema,
  buildLedgerHeadStatement,
  compareCodeUnits,
  computeHeadBundleDigest,
  computeStatementLeafDigest,
  sortRecordLeaves,
  sortTombstones,
  type AlgorithmPolicy,
  type AttestationMode,
  type CaptureMode,
  type LeavesFile,
  type LedgerHeadEnvelope,
  type Manifest,
  type ProofIndex,
  type ProofIndexEntry,
  type RecordEnvelope,
  type RecordLeafEntry,
  type RetainedUnverifiedLedger,
  type SnapshotBundle,
  type SnapshotVerificationReport,
  type StatsOnlyEntry,
  type StatsOnlyLedger,
  type StatsOnlySummary,
  type Tombstone,
  type UpstreamStatus,
} from '@gitreceipt/protocol';
import {
  applyDisplayFilters,
  renderCards,
  validateSvgSafety,
} from '@gitreceipt/renderer';
import {
  verifyLedgerDirectory,
  verifyLedgerHeadBundle,
  verifyPreviousLedgerForCollector,
  verifySnapshotBundle,
  type BundleVerifierFn,
  type CurrentRunnerOidc,
  type LoadedTrustedRoot,
  type VerifyLedgerOptions,
} from '@gitreceipt/verifier-node';

import type { CollectorConfig } from './config.js';
import { fetchPullRequestDiff } from './diff-fetcher.js';
import {
  GitHubClient,
  type ResolvedContributorAccount,
} from './github-client.js';
import {
  checkCollectionBudget,
  collectBackfillMergedPullRequests,
  collectIncrementalMergedPullRequests,
  collectStatsOnlyPullRequests,
  reverifyP0HintRecords,
  type CheckpointReason,
  type CollectedMergedPullRequest,
  type CollectionBudget,
  type P0DiscoveryHint,
} from './github-graphql.js';
import {
  OrphanBranchWorkspace,
  buildGitHubRemoteUrl,
} from './git-orphan.js';
import {
  createDefaultHeadSigner,
  getDefaultCurrentRunnerOidc,
  type GetCurrentRunnerOidcFn,
  type SignHeadStatementFn,
} from './signer.js';
import { probeUpstreamBatch } from './upstream-probe.js';

const MS_PER_DAY = 86_400_000;
const MS_PER_HOUR = 3_600_000;

export interface PipelineRunOptions {
  readonly config: CollectorConfig;
  readonly client?: GitHubClient;
  /**
   * Attestation mode: `'p1-attested'` by default in Stage 2 (P1);
   * `'p0-collected'` is only allowed when explicitly requested (e.g., P0 compatibility tests).
   */
  readonly attestationMode?: AttestationMode;
  /**
   * Optional override for the git remote URL (used in local bare-repo E2E tests).
   * Defaults to `https://github.com/<config.repository>.git`.
   */
  readonly remoteUrl?: string;
  readonly dryRun?: boolean;
  readonly nowFn?: () => number;
  readonly softTimeoutMs?: number;
  readonly minRateLimitRemaining?: number;
  readonly bisectThreshold?: number;
  readonly probeBatchSize?: number;
  /** Injectable single-signature Sigstore Head signer for deterministic offline tests. */
  readonly signHeadStatementFn?: SignHeadStatementFn;
  /** Injectable GitHub Actions OIDC JWT identity resolver for deterministic offline tests. */
  readonly getCurrentRunnerOidcFn?: GetCurrentRunnerOidcFn;
  /** Optional independent algorithm policy override for verification (defaults to DEFAULT_ALGORITHM_POLICY). */
  readonly policy?: AlgorithmPolicy;
  /** Optional independent Sigstore trusted root override for verification. */
  readonly trustedRoot?: LoadedTrustedRoot;
  /** Optional injectable Sigstore bundle verifier for deterministic offline tests. */
  readonly bundleVerifier?: BundleVerifierFn;
}

export interface PipelineRunResult {
  readonly contributor: ResolvedContributorAccount;
  readonly attestationMode: AttestationMode;
  readonly mode: CaptureMode;
  readonly committed: boolean;
  readonly pushed: boolean;
  readonly commitSha: string | null;
  readonly headSeq: number | null;
  readonly headDigest: string | null;
  readonly signatureCalls: number;
  readonly heartbeatTriggered: boolean;
  readonly checkpointed: boolean;
  readonly checkpointReason: CheckpointReason | null;
  readonly addedRecords: number;
  readonly probeChangedRecords: number;
  readonly statsOnlyChanged: boolean;
  readonly retainedUnverifiedCount: number;
  readonly appliedPendingTombstones: number;
  readonly totalRecords: number;
  readonly shownRecords: number;
  readonly reason:
    | 'committed'
    | 'heartbeat_committed'
    | 'no_changes';
}

type RetainedUnverifiedEntry = RetainedUnverifiedLedger['entries'][number];

function safeLedgerFilenameSegment(recordId: string): string {
  if (recordId.length === 0 || recordId.includes('\0') || recordId.includes('..')) {
    throw new Error(`Unsafe recordId for ledger path: "${recordId}"`);
  }
  return recordId.replace(/[/\\]/g, '_');
}

export function recordPathForId(recordId: string): string {
  return `ledger/records/${safeLedgerFilenameSegment(recordId)}.json`;
}

export function tombstonePathForId(recordId: string): string {
  return `ledger/tombstones/${safeLedgerFilenameSegment(recordId)}.json`;
}

function serializeJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function extractCollectorFailureReason(
  report: SnapshotVerificationReport,
  headEnvelope: LedgerHeadEnvelope | null,
  verifyOpts: VerifyLedgerOptions | null,
): string | null {
  for (const rec of report.records) {
    if (rec.dimensions.collectorIntegrity.reason !== null) {
      return rec.dimensions.collectorIntegrity.reason;
    }
  }
  if (headEnvelope !== null) {
    const headCheck = verifyLedgerHeadBundle(headEnvelope, verifyOpts ?? undefined);
    return headCheck.collectorIntegrity.reason ?? headCheck.failureReason;
  }
  return null;
}

function formatPrePushVerificationError(params: {
  readonly targetLabel: string;
  readonly report: SnapshotVerificationReport;
  readonly expectedRecordCount: number;
  readonly headEnvelope: LedgerHeadEnvelope | null;
  readonly verifyOpts: VerifyLedgerOptions | null;
}): string {
  const { targetLabel, report, expectedRecordCount, headEnvelope, verifyOpts } = params;
  const collectorReason = extractCollectorFailureReason(report, headEnvelope, verifyOpts);
  const parts = [
    `grade=${report.overallGrade}`,
    `headStatus=${report.ledger.headStatus}`,
    ...(collectorReason !== null ? [`collectorReason=${collectorReason}`] : []),
    `verified=${report.ledger.verifiedRecordCount}/${expectedRecordCount}`,
  ];
  const warningsText = report.warnings.length > 0 ? `: ${report.warnings.join('; ')}` : '';
  return `Pre-push self-verification failed for ${targetLabel} (${parts.join(', ')})${warningsText}`;
}

function arraysEqualNumbers(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  const sortedA = [...a].sort((x, y) => x - y);
  const sortedB = [...b].sort((x, y) => x - y);
  for (let i = 0; i < sortedA.length; i += 1) {
    if (sortedA[i] !== sortedB[i]) {
      return false;
    }
  }
  return true;
}

function haveDisplayFilterSettingsChanged(
  existing: Manifest['displayFilters'],
  inputs: CollectorConfig['inputs'],
): boolean {
  return (
    existing.theme !== inputs.theme ||
    existing.minStars !== inputs.minStars ||
    existing.topRepos !== inputs.topRepos ||
    existing.excludeSelfMerged !== inputs.excludeSelfMerged ||
    existing.showStats !== inputs.showStats ||
    !arraysEqualNumbers(existing.blacklistedRepoIds, inputs.excludeRepoIds)
  );
}

/**
 * RFC §11.4 & IMPLEMENTATION_PLAN §5.1.3 diff-gating for stats-only entries:
 * Only treat stats-only as changed when entries are added/removed OR an entry's
 * `state`, `additions`, `deletions`, or `title` changed.
 */
export function haveStatsOnlyEntriesChanged(
  previous: readonly StatsOnlyEntry[] | null,
  next: readonly StatsOnlyEntry[],
): boolean {
  if (previous === null) {
    return true;
  }
  if (previous.length !== next.length) {
    return true;
  }
  const prevById = new Map<string, StatsOnlyEntry>();
  for (const entry of previous) {
    prevById.set(entry.nodeId, entry);
  }
  for (const entry of next) {
    const prev = prevById.get(entry.nodeId);
    if (prev === undefined) {
      return true;
    }
    if (
      prev.state !== entry.state ||
      prev.additions !== entry.additions ||
      prev.deletions !== entry.deletions ||
      prev.title !== entry.title
    ) {
      return true;
    }
  }
  return false;
}

export function computeStatsOnlySummary(
  entries: readonly StatsOnlyEntry[],
  proofIndex: readonly ProofIndexEntry[],
): StatsOnlySummary {
  let openCount = 0;
  let closedUnmergedCount = 0;
  for (const entry of entries) {
    if (entry.state === 'OPEN') {
      openCount += 1;
    } else if (entry.state === 'CLOSED') {
      closedUnmergedCount += 1;
    }
  }

  const mergedCountAtGeneration = proofIndex.length;
  const mergeDenominator = mergedCountAtGeneration + closedUnmergedCount;
  const mergeRate =
    mergeDenominator > 0 ? mergedCountAtGeneration / mergeDenominator : null;

  const mergeDurationsHours: number[] = [];
  for (const pr of proofIndex) {
    const createdMs = Date.parse(pr.createdAt);
    const mergedMs = Date.parse(pr.mergedAt);
    if (!Number.isNaN(createdMs) && !Number.isNaN(mergedMs)) {
      mergeDurationsHours.push(Math.max(0, (mergedMs - createdMs) / MS_PER_HOUR));
    }
  }
  mergeDurationsHours.sort((a, b) => a - b);

  let medianMergeTimeHours: number | null = null;
  const len = mergeDurationsHours.length;
  if (len > 0) {
    const mid = Math.floor(len / 2);
    if (len % 2 === 1) {
      medianMergeTimeHours = mergeDurationsHours[mid] ?? null;
    } else {
      const lower = mergeDurationsHours[mid - 1];
      const upper = mergeDurationsHours[mid];
      if (lower !== undefined && upper !== undefined) {
        medianMergeTimeHours = (lower + upper) / 2;
      }
    }
  }

  return {
    openCount,
    closedUnmergedCount,
    mergedCountAtGeneration,
    mergeRate,
    medianMergeTimeHours,
  };
}

const STATUS_SEVERITY: Record<UpstreamStatus, number> = {
  alive: 0,
  unknown: 1,
  archived: 2,
  gone: 3,
};

function computeManifestStats(
  proofIndex: readonly ProofIndexEntry[],
  records: ReadonlyMap<string, RecordEnvelope>,
  retainedUnverifiedCount: number,
): Manifest['stats'] {
  const repoStatusById = new Map<
    number,
    { readonly status: UpstreamStatus; readonly checkedAtMs: number }
  >();

  let attestedMergedPRs = 0;

  for (const entry of proofIndex) {
    if (entry.attested) {
      attestedMergedPRs += 1;
    }
    const record = records.get(entry.recordId);
    const checkedIso = record?.latestObservation.checkedAt ?? entry.mergedAt;
    const checkedAtMs = Date.parse(checkedIso);
    const existing = repoStatusById.get(entry.repoId);
    if (
      existing === undefined ||
      checkedAtMs > existing.checkedAtMs ||
      (checkedAtMs === existing.checkedAtMs &&
        STATUS_SEVERITY[entry.upstreamStatus] > STATUS_SEVERITY[existing.status])
    ) {
      repoStatusById.set(entry.repoId, {
        status: entry.upstreamStatus,
        checkedAtMs: Number.isNaN(checkedAtMs) ? 0 : checkedAtMs,
      });
    }
  }

  let upstreamAliveRepos = 0;
  let upstreamArchivedRepos = 0;
  let upstreamGoneRepos = 0;

  for (const info of repoStatusById.values()) {
    if (info.status === 'alive') {
      upstreamAliveRepos += 1;
    } else if (info.status === 'archived') {
      upstreamArchivedRepos += 1;
    } else if (info.status === 'gone') {
      upstreamGoneRepos += 1;
    }
  }

  return {
    totalExternalMergedPRs: proofIndex.length,
    attestedMergedPRs,
    retainedUnverifiedCount,
    uniqueExternalRepos: repoStatusById.size,
    anchoredRecords: 0,
    pendingAnchorRecords: 0,
    upstreamAliveRepos,
    upstreamArchivedRepos,
    upstreamGoneRepos,
    latestConfirmedBitcoinBlock: null,
  };
}

function buildRecordAndIndexEntry(params: {
  readonly pr: CollectedMergedPullRequest;
  readonly contributor: ResolvedContributorAccount;
  readonly workflowRef: string;
  readonly workflowSha: string | null;
  readonly attested: boolean;
  readonly captureMode: CaptureMode;
  readonly capturedAtIso: string;
  readonly diffResult: Awaited<ReturnType<typeof fetchPullRequestDiff>>;
}): { readonly record: RecordEnvelope; readonly indexEntry: ProofIndexEntry } {
  const {
    pr,
    contributor,
    workflowRef,
    workflowSha,
    attested,
    captureMode,
    capturedAtIso,
    diffResult,
  } = params;

  const statement = GitHubPrStatementSchema.parse({
    _type: IN_TOTO_STATEMENT_TYPE,
    subject: [
      {
        name: `github:pr:${pr.nodeId}`,
        digest: diffResult.digest,
      },
    ],
    predicateType: SCHEMA_URIS.githubPrPredicate,
    predicate: {
      capturedAt: capturedAtIso,
      captureMode,
      collector: {
        workflowRef,
        workflowSha,
        apiOrigin: GITHUB_API_ORIGIN,
      },
      contributor: {
        platform: 'github',
        userId: contributor.userId,
        loginAtCapture: contributor.login,
        accountType: 'User',
      },
      repository: {
        repoId: pr.repository.repoId,
        nodeId: pr.repository.nodeId,
        fullNameAtCapture: pr.repository.fullNameAtCapture,
        ownerId: pr.repository.ownerId,
        ownerType: pr.repository.ownerType,
        isExternal: true,
        isFork: pr.repository.isFork,
        createdAt: pr.repository.createdAt,
        starsAtCapture: pr.repository.starsAtCapture,
        primaryLanguage: pr.repository.primaryLanguage,
        licenseSpdx: pr.repository.licenseSpdx,
      },
      pullRequest: {
        nodeId: pr.nodeId,
        number: pr.number,
        title: pr.title,
        state: 'MERGED',
        createdAt: pr.createdAt,
        mergedAt: pr.mergedAt,
        closedAt: pr.closedAt,
        baseRefName: pr.baseRefName,
        headCommitSha: pr.headCommitSha,
        mergeCommitSha: pr.mergeCommitSha,
        gitObjects: pr.gitObjects,
        mergedBy: pr.mergedBy,
        authorAssociation: pr.authorAssociation,
        additions: pr.additions,
        deletions: pr.deletions,
        changedFiles: pr.changedFiles,
        diffStatus: diffResult.diffStatus,
        diffSizeBytes: diffResult.diffSizeBytes,
      },
      privateArchive: null,
    },
  });

  const initialUpstreamStatus: UpstreamStatus = pr.repository.isArchived
    ? 'archived'
    : 'alive';
  const initialUpstreamDetail = pr.repository.isArchived ? 'archived' : 'ok';

  const record = RecordEnvelopeSchema.parse({
    schema: SCHEMA_URIS.envelope,
    recordId: pr.nodeId,
    revision: 1,
    canonicalization: 'rfc8785',
    statement,
    bundle: null,
    extraSignatures: [],
    temporalAnchors: [],
    latestObservation: {
      checkedAt: capturedAtIso,
      upstreamStatus: initialUpstreamStatus,
      upstreamDetail: initialUpstreamDetail,
      goneDetectedAt: null,
      lastKnownRepoFullName: pr.repository.fullNameAtCapture,
    },
  });

  const selfMerged =
    pr.mergedBy !== null &&
    pr.mergedBy.userId !== null &&
    pr.mergedBy.userId === contributor.userId;

  const indexEntry: ProofIndexEntry = {
    recordId: pr.nodeId,
    repoFullName: pr.repository.fullNameAtCapture,
    repoId: pr.repository.repoId,
    repoCreatedAt: pr.repository.createdAt,
    isFork: pr.repository.isFork,
    starsAtCapture: pr.repository.starsAtCapture,
    primaryLanguage: pr.repository.primaryLanguage,
    prNumber: pr.number,
    title: pr.title,
    state: 'MERGED',
    createdAt: pr.createdAt,
    mergedAt: pr.mergedAt,
    additions: pr.additions,
    deletions: pr.deletions,
    authorAssociation: pr.authorAssociation,
    selfMerged,
    attested,
    anchorStatus: 'none',
    bitcoinBlockHeight: null,
    hasWebFlowReceipt: false,
    upstreamStatus: initialUpstreamStatus,
    upstreamDetail: initialUpstreamDetail,
    recordPath: recordPathForId(pr.nodeId),
  };

  return { record, indexEntry };
}

/**
 * Execute the complete GitReceipt collection, admission/verification, single-head signing,
 * offline snapshot generation, SVG rendering, pre-push self-verification, and atomic
 * orphan-branch publication pipeline.
 *
 * Defaults to Stage 2 (`attestationMode: 'p1-attested'`).
 *
 * Hard invariants (Addendum IV & IMPLEMENTATION_PLAN §§2.5–2.7, 5.2.2):
 * - P0 -> P1 migration: P0 records are treated strictly as discovery hints; only live-verified
 *   GitHub API records enter the signed Merkle tree; genuinely inaccessible hints move to
 *   `ledger/retained-unverified.json`.
 * - P1 incremental: verifies previous signed Head + all disk statements + pending tombstones
 *   via `verifyPreviousLedgerForCollector` BEFORE inheriting anything; refuses to publish on tamper.
 * - Signs `ledger/head.json` ONCE per publishing run regardless of PR count.
 * - Self-verifies staged directory AND `ledger/snapshot-bundle.json` BEFORE `git push`.
 * - Any error leaves previous remote `cards/*.svg` and `ledger/*` untouched.
 */
export async function runCollectorPipeline(
  options: PipelineRunOptions,
): Promise<PipelineRunResult> {
  const { config } = options;
  const attestationMode: AttestationMode = options.attestationMode ?? 'p1-attested';
  const isP1 = attestationMode === 'p1-attested';
  const nowFn = options.nowFn ?? Date.now;
  const startedAtMs = nowFn();
  const startedAtIso = new Date(startedAtMs).toISOString();

  const client =
    options.client ??
    new GitHubClient({
      token: config.githubToken,
      nowFn,
    });

  const budget: CollectionBudget = {
    startedAtMs,
    softTimeoutMs: options.softTimeoutMs ?? config.softTimeoutMs,
    minRateLimitRemaining:
      options.minRateLimitRemaining ?? config.minRateLimitRemaining,
    nowFn,
  };

  // Step 1: Resolve immutable contributor identity & verify accountType === 'User'.
  const contributor = await client.resolveContributorAccount(config.ownerId);

  // Step 2 (P1): Resolve true reusable workflow OIDC identity (job_workflow_ref & job_workflow_sha).
  let currentRunnerOidc: CurrentRunnerOidc | null = null;
  let effectiveWorkflowRef = config.workflowRef;
  let effectiveWorkflowSha = config.workflowSha;
  let verifyOpts: VerifyLedgerOptions | null = null;
  let signHeadStatementFn: SignHeadStatementFn | null = null;

  if (isP1) {
    const resolveOidc = options.getCurrentRunnerOidcFn ?? getDefaultCurrentRunnerOidc;
    currentRunnerOidc = await resolveOidc();
    effectiveWorkflowRef = currentRunnerOidc.workflowRef;
    effectiveWorkflowSha = currentRunnerOidc.workflowSha;
    signHeadStatementFn = options.signHeadStatementFn ?? createDefaultHeadSigner();

    verifyOpts = {
      policy: options.policy ?? DEFAULT_ALGORITHM_POLICY,
      ...(options.trustedRoot !== undefined ? { trustedRoot: options.trustedRoot } : {}),
      expectedContributorUserId: contributor.userId,
      currentRunnerOidc,
      ...(options.bundleVerifier !== undefined ? { bundleVerifier: options.bundleVerifier } : {}),
      now: startedAtIso,
    };
  }

  // Step 3: Open isolated orphan-branch workspace (zero common ancestor with main).
  const remoteUrl = options.remoteUrl ?? buildGitHubRemoteUrl(config.repository);
  const workspace = OrphanBranchWorkspace.open({
    remoteUrl,
    branchName: config.dataBranch,
    githubToken: config.githubToken,
    ...(options.dryRun !== undefined ? { dryRun: options.dryRun } : {}),
  });

  try {
    const hasHeadFile = workspace.hasHeadFile();

    let existingManifest: Manifest | null = null;
    let existingHeadEnvelope: LedgerHeadEnvelope | null = null;
    let existingStatsOnly: StatsOnlyLedger | null = null;
    let existingLightSvg: string | null = null;
    let existingDarkSvg: string | null = null;
    let existingRecordPaths: readonly string[] = [];
    let prevHeadSeq: number | null = null;
    let prevHeadDigest: string | null = null;
    let appliedPendingTombstones = 0;

    const recordsMap = new Map<string, RecordEnvelope>();
    const indexMap = new Map<string, ProofIndexEntry>();
    const tombstonesMap = new Map<string, Tombstone>();
    const retainedUnverifiedMap = new Map<string, RetainedUnverifiedEntry>();
    let existingActiveIndex: ProofIndexEntry[] = [];
    let p0MigrationHints: readonly P0DiscoveryHint[] = [];
    let isP0ToP1Migration = false;
    let isBackfill = true;
    let proofDomainChanged = false;
    let cardsMissing = false;

    if (isP1 && hasHeadFile) {
      // --- P1 Incremental Verify-Before-Inherit Gate (Addendum IV §1 & IMPLEMENTATION_PLAN §2.6) ---
      const prevCheck = verifyPreviousLedgerForCollector(
        workspace.workDir,
        verifyOpts ?? undefined,
      );
      if (!prevCheck.ok) {
        throw new Error(
          `Refusing to publish: previous P1 ledger verification failed (${prevCheck.reason}): ${prevCheck.details.join('; ')}`,
        );
      }

      const existing = workspace.loadState();
      existingManifest = existing.manifest;
      existingHeadEnvelope = existing.head;
      existingStatsOnly = existing.statsOnly;
      existingLightSvg = existing.existingLightSvg;
      existingDarkSvg = existing.existingDarkSvg;
      existingRecordPaths = existing.existingRecordPaths;

      prevHeadSeq = prevCheck.headSeq;
      prevHeadDigest = prevCheck.prevHeadDigest;
      appliedPendingTombstones = prevCheck.pendingTombstones.length;

      for (const tombstone of [...prevCheck.appliedTombstones, ...prevCheck.pendingTombstones]) {
        tombstonesMap.set(tombstone.recordId, tombstone);
      }
      for (const [recordId, record] of prevCheck.inheritedRecords) {
        recordsMap.set(recordId, record);
      }
      for (const entry of existing.index) {
        if (tombstonesMap.has(entry.recordId)) {
          continue;
        }
        if (!recordsMap.has(entry.recordId)) {
          throw new Error(
            `Verified previous index references missing record "${entry.recordId}"`,
          );
        }
        indexMap.set(entry.recordId, entry);
      }
      if (existing.retainedUnverified !== null) {
        for (const entry of existing.retainedUnverified.entries) {
          if (!tombstonesMap.has(entry.recordId)) {
            retainedUnverifiedMap.set(entry.recordId, entry);
          }
        }
      }

      existingActiveIndex = [...indexMap.values()];
      isBackfill =
        existingManifest === null || !existingManifest.syncState.backfillCompleted;
      cardsMissing = existingLightSvg === null || existingDarkSvg === null;
      proofDomainChanged =
        appliedPendingTombstones > 0 ||
        existingManifest === null ||
        existingManifest.contributor.login !== contributor.login ||
        haveDisplayFilterSettingsChanged(existingManifest.displayFilters, config.inputs);
    } else if (isP1 && !hasHeadFile) {
      // --- P1 Clean Install OR P0 -> P1 Migration Admission (Addendum IV §1) ---
      const p0State = workspace.loadUntrustedP0Hints();
      existingRecordPaths = p0State.existingRecordPaths;
      existingStatsOnly = p0State.statsOnly;
      existingLightSvg = p0State.existingLightSvg;
      existingDarkSvg = p0State.existingDarkSvg;

      for (const [recordId, tombstone] of p0State.tombstones) {
        tombstonesMap.set(recordId, tombstone);
      }
      if (p0State.retainedUnverified !== null) {
        for (const entry of p0State.retainedUnverified.entries) {
          if (!tombstonesMap.has(entry.recordId)) {
            retainedUnverifiedMap.set(entry.recordId, entry);
          }
        }
      }

      p0MigrationHints = p0State.hints.filter((h) => !tombstonesMap.has(h.recordId));
      isP0ToP1Migration = p0MigrationHints.length > 0 || existingRecordPaths.length > 0;
      // P0 records are NEVER inherited as trusted evidence; always run live backfill.
      isBackfill = true;
      proofDomainChanged = true;
    } else {
      // --- Explicit P0 Compatibility Mode (`attestationMode: 'p0-collected'`) ---
      const existing = workspace.loadState();
      if (
        existing.manifest !== null &&
        existing.manifest.contributor.userId !== contributor.userId
      ) {
        throw new Error(
          `Existing ledger contributor userId (${existing.manifest.contributor.userId}) does not match repository ownerId (${contributor.userId})`,
        );
      }
      existingManifest = existing.manifest;
      existingStatsOnly = existing.statsOnly;
      existingLightSvg = existing.existingLightSvg;
      existingDarkSvg = existing.existingDarkSvg;
      existingRecordPaths = existing.existingRecordPaths;

      for (const [recordId, tombstone] of existing.tombstones) {
        tombstonesMap.set(recordId, tombstone);
      }

      let removedTombstonedEntries = false;
      for (const [recordId, record] of existing.records) {
        if (!tombstonesMap.has(recordId)) {
          recordsMap.set(recordId, record);
        }
      }
      for (const entry of existing.index) {
        if (tombstonesMap.has(entry.recordId)) {
          removedTombstonedEntries = true;
          recordsMap.delete(entry.recordId);
          continue;
        }
        indexMap.set(entry.recordId, entry);
      }
      existingActiveIndex = [...indexMap.values()];
      isBackfill =
        existingManifest === null || !existingManifest.syncState.backfillCompleted;
      cardsMissing = existingLightSvg === null || existingDarkSvg === null;
      proofDomainChanged =
        existingManifest === null ||
        cardsMissing ||
        removedTombstonedEntries ||
        existingManifest.contributor.login !== contributor.login ||
        haveDisplayFilterSettingsChanged(existingManifest.displayFilters, config.inputs);
    }

    const mode: CaptureMode = isBackfill ? 'backfill' : 'incremental';

    // Step 4: During P0 -> P1 migration, re-verify P0 discovery hints via live GitHub API first.
    const reverifiedHintPrsById = new Map<string, CollectedMergedPullRequest>();
    let checkpointed = false;
    let checkpointReason: CheckpointReason | null = null;
    let resumeCursorYear: number | null = null;

    if (isP1 && isP0ToP1Migration && p0MigrationHints.length > 0) {
      const hintOutcome = await reverifyP0HintRecords({
        client,
        contributor,
        hints: p0MigrationHints,
        budget,
        ...(options.probeBatchSize !== undefined ? { batchSize: options.probeBatchSize } : {}),
      });

      for (const pr of hintOutcome.verifiedPullRequests) {
        reverifiedHintPrsById.set(pr.nodeId, pr);
      }
      for (const item of hintOutcome.retainedUnverified) {
        retainedUnverifiedMap.set(item.hint.recordId, {
          recordId: item.hint.recordId,
          repoFullName: item.hint.repoFullName,
          repoId: item.hint.repoId,
          prNumber: item.hint.prNumber,
          title: item.hint.title,
          mergedAt: item.hint.mergedAt,
          retainedAt: startedAtIso,
          reason: item.reason,
        });
      }
      if (hintOutcome.checkpointed) {
        checkpointed = true;
        checkpointReason = hintOutcome.checkpointReason;
        resumeCursorYear = Math.max(2007, new Date(contributor.createdAt).getUTCFullYear());
      }
    }

    // Step 5: Collect merged external PRs (date-bisection backfill OR 48h-overlap incremental).
    let discoveredFromSearch = 0;
    const livePrsById = new Map<string, CollectedMergedPullRequest>(reverifiedHintPrsById);

    if (!checkpointed) {
      const collection = isBackfill
        ? await collectBackfillMergedPullRequests({
            client,
            contributor,
            budget,
            resumeCursorYear:
              isP1 && !hasHeadFile
                ? null
                : (existingManifest?.syncState.backfillCursorYear ?? null),
            ...(options.bisectThreshold !== undefined
              ? { bisectThreshold: options.bisectThreshold }
              : {}),
          })
        : await collectIncrementalMergedPullRequests({
            client,
            contributor,
            cursorIso:
              existingManifest?.syncState.lastIncrementalCursor ??
              existingManifest?.generatedAt ??
              startedAtIso,
            budget,
            ...(options.bisectThreshold !== undefined
              ? { bisectThreshold: options.bisectThreshold }
              : {}),
          });

      discoveredFromSearch = collection.discoveredCount;
      checkpointed = collection.checkpointed;
      checkpointReason = collection.checkpointReason;
      resumeCursorYear = collection.resumeCursorYear;

      for (const pr of collection.pullRequests) {
        livePrsById.set(pr.nodeId, pr);
      }
    }

    // Sort newly discovered PRs chronologically so diff-fetch checkpointing resumes cleanly.
    const candidateNewPrs = [...livePrsById.values()]
      .filter(
        (pr) => !recordsMap.has(pr.nodeId) && !tombstonesMap.has(pr.nodeId),
      )
      .sort((a, b) => {
        const cmpTime = compareCodeUnits(a.createdAt, b.createdAt);
        return cmpTime !== 0 ? cmpTime : compareCodeUnits(a.nodeId, b.nodeId);
      });

    // Step 6: Fetch diffs & build fresh RecordEnvelopes from live API responses.
    let addedRecords = 0;
    for (const pr of candidateNewPrs) {
      const budgetHit = checkCollectionBudget(client, budget, 'core');
      if (budgetHit !== null) {
        checkpointed = true;
        checkpointReason = budgetHit;
        if (isBackfill) {
          const prYear = new Date(pr.createdAt).getUTCFullYear();
          resumeCursorYear =
            resumeCursorYear === null ? prYear : Math.min(resumeCursorYear, prYear);
        }
        break;
      }

      const diffResult = await fetchPullRequestDiff(client, {
        repoFullName: pr.repository.fullNameAtCapture,
        pullNumber: pr.number,
        mergeCommitSha: pr.mergeCommitSha,
        headCommitSha: pr.headCommitSha,
        maxDiffBytes: config.maxDiffBytes,
      });

      const { record, indexEntry } = buildRecordAndIndexEntry({
        pr,
        contributor,
        workflowRef: effectiveWorkflowRef,
        workflowSha: effectiveWorkflowSha,
        attested: isP1,
        captureMode: mode,
        capturedAtIso: startedAtIso,
        diffResult,
      });

      recordsMap.set(record.recordId, record);
      indexMap.set(indexEntry.recordId, indexEntry);
      // If a previously retained-unverified PR is now live-verified, graduate it out.
      retainedUnverifiedMap.delete(record.recordId);
      addedRecords += 1;
      proofDomainChanged = true;
    }

    const backfillCompleted = isBackfill ? !checkpointed : true;
    if (
      isBackfill &&
      backfillCompleted &&
      existingManifest !== null &&
      !existingManifest.syncState.backfillCompleted
    ) {
      proofDomainChanged = true;
    }

    // Step 7: Stateless UTC-day-modulo upstream liveness probe on inherited active records.
    // Note: updates ONLY `latestObservation` + `indexEntry`, preserving immutable `record.statement`!
    let probeRan = false;
    let probeChangedRecords = 0;
    if (
      !checkpointed &&
      existingActiveIndex.length > 0 &&
      checkCollectionBudget(client, budget, 'graphql') === null
    ) {
      const probeResult = await probeUpstreamBatch({
        client,
        index: existingActiveIndex,
        records: recordsMap,
        nowMs: startedAtMs,
        nowIso: startedAtIso,
        ...(options.probeBatchSize !== undefined
          ? { batchSize: options.probeBatchSize }
          : {}),
      });
      probeRan = probeResult.probedCount > 0;
      probeChangedRecords = probeResult.changes.length;
      if (probeChangedRecords > 0) {
        for (const [recordId, updatedRecord] of probeResult.updatedRecords) {
          recordsMap.set(recordId, updatedRecord);
        }
        for (const [recordId, updatedEntry] of probeResult.updatedIndexEntries) {
          indexMap.set(recordId, updatedEntry);
        }
        proofDomainChanged = true;
      }
    }

    // Sort proof index deterministically by recordId (ASCII / UTF-16 code units).
    const sortedProofIndex: ProofIndex = [...indexMap.values()].sort((a, b) =>
      compareCodeUnits(a.recordId, b.recordId),
    );

    // Step 8: Optional stats-only (`OPEN`/`CLOSED`) metadata sync (unsigned auxiliary domain).
    let statsOnlyChanged = false;
    let nextStatsOnly: StatsOnlyLedger | null = existingStatsOnly;

    if (config.inputs.includeStatsOnly) {
      if (!checkpointed && checkCollectionBudget(client, budget, 'graphql') === null) {
        const isFullStatsSync = existingStatsOnly === null || isBackfill;
        const statsCollection = await collectStatsOnlyPullRequests({
          client,
          contributor,
          budget,
          incrementalCursorIso: isFullStatsSync
            ? null
            : (existingManifest?.syncState.lastIncrementalCursor ??
              existingManifest?.generatedAt ??
              null),
          ...(options.bisectThreshold !== undefined
            ? { bisectThreshold: options.bisectThreshold }
            : {}),
        });

        const mergedStatsMap = new Map<string, StatsOnlyEntry>();
        if (!isFullStatsSync && existingStatsOnly !== null) {
          for (const prevEntry of existingStatsOnly.entries) {
            mergedStatsMap.set(prevEntry.nodeId, prevEntry);
          }
        }
        for (const entry of statsCollection.entries) {
          mergedStatsMap.set(entry.nodeId, entry);
        }
        // Remove any PR that is now MERGED (in proofIndex) or retracted (in tombstones).
        for (const nodeId of [...mergedStatsMap.keys()]) {
          if (indexMap.has(nodeId) || tombstonesMap.has(nodeId)) {
            mergedStatsMap.delete(nodeId);
          }
        }

        const sortedStatsEntries = [...mergedStatsMap.values()].sort((a, b) =>
          compareCodeUnits(a.nodeId, b.nodeId),
        );

        statsOnlyChanged = haveStatsOnlyEntriesChanged(
          existingStatsOnly?.entries ?? null,
          sortedStatsEntries,
        );

        if (statsOnlyChanged || existingStatsOnly === null || addedRecords > 0) {
          nextStatsOnly = StatsOnlyLedgerSchema.parse({
            schema: SCHEMA_URIS.statsOnly,
            generatedAt: startedAtIso,
            entries: sortedStatsEntries,
            summary: computeStatsOnlySummary(sortedStatsEntries, sortedProofIndex),
          });
        }
      }
    } else {
      nextStatsOnly = null;
      if (existingStatsOnly !== null) {
        statsOnlyChanged = true;
      }
    }

    // Step 9: 30-day heartbeat check (re-renders SVGs & re-signs Head when heartbeat fires).
    const heartbeatIntervalMs = HEARTBEAT_INTERVAL_DAYS * MS_PER_DAY;
    const heartbeatTriggered =
      existingManifest !== null &&
      startedAtMs - Date.parse(existingManifest.syncState.lastHeartbeatAt) >=
        heartbeatIntervalMs;

    const appliedFilters = applyDisplayFilters(sortedProofIndex, {
      minStars: config.inputs.minStars,
      excludeSelfMerged: config.inputs.excludeSelfMerged,
      blacklistedRepoIds: config.inputs.excludeRepoIds,
    });

    const sortedRetainedEntries = [...retainedUnverifiedMap.values()].sort((a, b) =>
      compareCodeUnits(a.recordId, b.recordId),
    );

    if (!proofDomainChanged && !heartbeatTriggered && !statsOnlyChanged && !cardsMissing) {
      return {
        contributor,
        attestationMode,
        mode,
        committed: false,
        pushed: false,
        commitSha: null,
        headSeq: prevHeadSeq,
        headDigest: prevHeadDigest,
        signatureCalls: 0,
        heartbeatTriggered: false,
        checkpointed,
        checkpointReason,
        addedRecords,
        probeChangedRecords,
        statsOnlyChanged,
        retainedUnverifiedCount: sortedRetainedEntries.length,
        appliedPendingTombstones,
        totalRecords: sortedProofIndex.length,
        shownRecords: appliedFilters.shownCount,
        reason: 'no_changes',
      };
    }

    // Domain isolation (IMPLEMENTATION_PLAN §2.3 & docs/protocol-v0.1.md §5):
    // When ONLY the unsigned auxiliary domain (`stats-only.json`) or missing SVGs changed
    // in an existing P1 ledger (no proof-domain change and no 30-day heartbeat), update ONLY
    // `ledger/stats-only.json` and `cards/*.svg` WITHOUT mutating or re-signing the signed proof domain!
    if (
      isP1 &&
      hasHeadFile &&
      existingManifest !== null &&
      !proofDomainChanged &&
      !heartbeatTriggered &&
      (statsOnlyChanged || cardsMissing)
    ) {
      if (nextStatsOnly !== null) {
        StatsOnlyLedgerSchema.parse(nextStatsOnly);
      }

      const existingHeadMeta =
        prevHeadSeq !== null && prevHeadDigest !== null
          ? {
              headSeq: prevHeadSeq,
              headDigestPrefix: prevHeadDigest.slice(0, 8),
            }
          : null;

      const renderedAux = renderCards({
        manifest: existingManifest,
        index: sortedProofIndex,
        statsOnly: nextStatsOnly,
        theme: config.inputs.theme,
        headMeta: existingHeadMeta,
      });

      const lightValidation = validateSvgSafety(renderedAux.lightSvg);
      if (!lightValidation.ok) {
        throw new Error(
          `Rendered light SVG failed safety validation: ${lightValidation.errors.join('; ')}`,
        );
      }
      const darkValidation = validateSvgSafety(renderedAux.darkSvg);
      if (!darkValidation.ok) {
        throw new Error(
          `Rendered dark SVG failed safety validation: ${darkValidation.errors.join('; ')}`,
        );
      }

      const auxStagedFiles = new Map<string, string>();
      auxStagedFiles.set('cards/summary-light.svg', renderedAux.lightSvg);
      auxStagedFiles.set('cards/summary-dark.svg', renderedAux.darkSvg);
      if (nextStatsOnly !== null) {
        auxStagedFiles.set('ledger/stats-only.json', serializeJson(nextStatsOnly));
      }

      const auxRemoveIfAbsent =
        nextStatsOnly === null ? ['ledger/stats-only.json'] : [];

      const auxCommitResult = workspace.commitAndPush({
        files: auxStagedFiles,
        managedRemoveIfAbsent: auxRemoveIfAbsent,
        commitMessage: `chore(gitreceipt): update unsigned stats-only metadata (${startedAtIso.slice(0, 10)})`,
        commitDateIso: startedAtIso,
        beforeApply: (): void => {
          const dirReport = verifyLedgerDirectory(
            workspace.workDir,
            verifyOpts ?? undefined,
          );
          if (
            dirReport.overallGrade === 'invalid' ||
            dirReport.ledger.headStatus !== 'consistent' ||
            dirReport.ledger.verifiedRecordCount !== sortedProofIndex.length
          ) {
            throw new Error(
              formatPrePushVerificationError({
                targetLabel: 'proof-domain before auxiliary update',
                report: dirReport,
                expectedRecordCount: sortedProofIndex.length,
                headEnvelope: existingHeadEnvelope,
                verifyOpts,
              }),
            );
          }
        },
      });

      return {
        contributor,
        attestationMode,
        mode,
        committed: auxCommitResult.committed,
        pushed: auxCommitResult.pushed,
        commitSha: auxCommitResult.commitSha,
        headSeq: prevHeadSeq,
        headDigest: prevHeadDigest,
        signatureCalls: 0,
        heartbeatTriggered: false,
        checkpointed,
        checkpointReason,
        addedRecords,
        probeChangedRecords,
        statsOnlyChanged,
        retainedUnverifiedCount: sortedRetainedEntries.length,
        appliedPendingTombstones,
        totalRecords: sortedProofIndex.length,
        shownRecords: appliedFilters.shownCount,
        reason: auxCommitResult.committed ? 'committed' : 'no_changes',
      };
    }

    // Step 10: Build & strictly validate Manifest, ProofIndex, Records, Tombstones, Leaves, Head, Snapshot.
    const previousDiscovered =
      existingManifest?.syncState.backfillProgress.discovered ?? 0;
    const discoveredCount = isBackfill
      ? Math.max(previousDiscovered, discoveredFromSearch, sortedProofIndex.length)
      : sortedProofIndex.length;

    const lastIncrementalCursor =
      backfillCompleted && !checkpointed
        ? startedAtIso
        : (existingManifest?.syncState.lastIncrementalCursor ?? null);

    const manifest = ManifestSchema.parse({
      schema: SCHEMA_URIS.manifest,
      generatedAt: startedAtIso,
      attestationMode,
      contributor: {
        userId: contributor.userId,
        login: contributor.login,
      },
      syncState: {
        backfillCompleted,
        backfillCursorYear: backfillCompleted ? null : resumeCursorYear,
        backfillProgress: {
          discovered: discoveredCount,
          processed: sortedProofIndex.length,
        },
        lastIncrementalCursor,
        lastHeartbeatAt: startedAtIso,
        lastProbeAt: probeRan
          ? startedAtIso
          : (existingManifest?.syncState.lastProbeAt ?? null),
      },
      stats: computeManifestStats(
        sortedProofIndex,
        recordsMap,
        sortedRetainedEntries.length,
      ),
      displayFilters: {
        theme: config.inputs.theme,
        minStars: config.inputs.minStars,
        topRepos: config.inputs.topRepos,
        excludeSelfMerged: config.inputs.excludeSelfMerged,
        blacklistedRepoIds: [...config.inputs.excludeRepoIds],
        showStats: config.inputs.showStats,
        shownCount: appliedFilters.shownCount,
        collectedCount: sortedProofIndex.length,
        attestedCount: isP1 ? sortedProofIndex.length : 0,
      },
      policyVersion: DEFAULT_POLICY_VERSION,
    });

    ProofIndexSchema.parse(sortedProofIndex);
    if (nextStatsOnly !== null) {
      StatsOnlyLedgerSchema.parse(nextStatsOnly);
    }

    const sortedTombstones = sortTombstones([...tombstonesMap.values()]);
    const sortedRecords: RecordEnvelope[] = [];
    for (const entry of sortedProofIndex) {
      const record = recordsMap.get(entry.recordId);
      if (record === undefined) {
        throw new Error(`Missing record envelope for proof index entry "${entry.recordId}"`);
      }
      RecordEnvelopeSchema.parse(record);
      sortedRecords.push(record);
    }

    const retainedUnverifiedLedger: RetainedUnverifiedLedger | null =
      sortedRetainedEntries.length > 0
        ? RetainedUnverifiedLedgerSchema.parse({
            schema: SCHEMA_URIS.retainedUnverified,
            generatedAt: startedAtIso,
            entries: sortedRetainedEntries,
          })
        : null;

    let nextHeadSeq: number | null = null;
    let nextHeadEnvelope: LedgerHeadEnvelope | null = null;
    let nextHeadDigest: string | null = null;
    let leavesFile: LeavesFile | null = null;
    let snapshotBundle: SnapshotBundle | null = null;
    let signatureCalls = 0;

    if (isP1) {
      if (signHeadStatementFn === null) {
        throw new Error('P1 attestation mode requires a Head signer');
      }

      const rawLeaves: RecordLeafEntry[] = [];
      for (const record of sortedRecords) {
        if (record.statement === null) {
          throw new Error(`Record "${record.recordId}" missing in-toto statement for Merkle leaf`);
        }
        rawLeaves.push({
          recordId: record.recordId,
          leafDigest: computeStatementLeafDigest(record.statement),
        });
      }
      const sortedLeaves = sortRecordLeaves(rawLeaves);

      leavesFile = LeavesFileSchema.parse({
        schema: SCHEMA_URIS.leaves,
        hashAlgorithm: 'sha256',
        leaves: sortedLeaves,
      });

      nextHeadSeq = prevHeadSeq !== null ? prevHeadSeq + 1 : 1;
      const headStatement = buildLedgerHeadStatement({
        headSeq: nextHeadSeq,
        generatedAt: startedAtIso,
        contributorUserId: contributor.userId,
        leaves: sortedLeaves,
        manifest,
        index: sortedProofIndex,
        tombstones: sortedTombstones,
        prevHeadDigest,
      });

      // Single Sigstore signature per publishing run regardless of PR count (RFC §11.5).
      nextHeadEnvelope = LedgerHeadEnvelopeSchema.parse(
        await signHeadStatementFn(headStatement),
      );
      signatureCalls = 1;
      nextHeadDigest = computeHeadBundleDigest(nextHeadEnvelope);

      // Deterministic offline snapshot bundle (signed proof domain ONLY — never embeds trust root/policy).
      snapshotBundle = SnapshotBundleSchema.parse({
        schema: SCHEMA_URIS.snapshotBundle,
        format: 'snapshot',
        generatedAt: startedAtIso,
        head: nextHeadEnvelope,
        manifest,
        index: sortedProofIndex,
        leaves: leavesFile,
        tombstones: sortedTombstones,
        records: sortedRecords,
      });
    }

    // Step 11: Render & safety-validate dual light/dark SVGs BEFORE touching git branch.
    const headMeta =
      nextHeadSeq !== null && nextHeadDigest !== null
        ? {
            headSeq: nextHeadSeq,
            headDigestPrefix: nextHeadDigest.slice(0, 8),
          }
        : null;

    const rendered = renderCards({
      manifest,
      index: sortedProofIndex,
      statsOnly: nextStatsOnly,
      theme: config.inputs.theme,
      headMeta,
    });

    const lightValidation = validateSvgSafety(rendered.lightSvg);
    if (!lightValidation.ok) {
      throw new Error(
        `Rendered light SVG failed safety validation: ${lightValidation.errors.join('; ')}`,
      );
    }
    const darkValidation = validateSvgSafety(rendered.darkSvg);
    if (!darkValidation.ok) {
      throw new Error(
        `Rendered dark SVG failed safety validation: ${darkValidation.errors.join('; ')}`,
      );
    }

    // Step 12: Assemble staged file map (signed proof domain + unsigned auxiliary domain + SVGs).
    const stagedFiles = new Map<string, string>();
    stagedFiles.set('ledger/manifest.json', serializeJson(manifest));
    stagedFiles.set('ledger/index.json', serializeJson(sortedProofIndex));
    stagedFiles.set('cards/summary-light.svg', rendered.lightSvg);
    stagedFiles.set('cards/summary-dark.svg', rendered.darkSvg);

    for (let i = 0; i < sortedProofIndex.length; i += 1) {
      const entry = sortedProofIndex[i];
      const record = sortedRecords[i];
      if (entry !== undefined && record !== undefined) {
        stagedFiles.set(entry.recordPath, serializeJson(record));
      }
    }

    for (const tombstone of sortedTombstones) {
      TombstoneSchema.parse(tombstone);
      stagedFiles.set(tombstonePathForId(tombstone.recordId), serializeJson(tombstone));
    }

    if (isP1 && nextHeadEnvelope !== null && leavesFile !== null && snapshotBundle !== null) {
      stagedFiles.set('ledger/head.json', serializeJson(nextHeadEnvelope));
      stagedFiles.set('ledger/leaves.json', serializeJson(leavesFile));
      stagedFiles.set('ledger/snapshot-bundle.json', serializeJson(snapshotBundle));
    }

    if (nextStatsOnly !== null) {
      stagedFiles.set('ledger/stats-only.json', serializeJson(nextStatsOnly));
    }
    if (retainedUnverifiedLedger !== null) {
      stagedFiles.set(
        'ledger/retained-unverified.json',
        serializeJson(retainedUnverifiedLedger),
      );
    }

    // Remove any obsolete managed files (e.g. retracted records, unverified P0 records moved to retained-unverified).
    const managedRemoveIfAbsent: string[] = [];
    for (const oldRecordPath of existingRecordPaths) {
      if (!stagedFiles.has(oldRecordPath)) {
        managedRemoveIfAbsent.push(oldRecordPath);
      }
    }
    for (const tombstonedId of tombstonesMap.keys()) {
      managedRemoveIfAbsent.push(recordPathForId(tombstonedId));
    }
    if (nextStatsOnly === null) {
      managedRemoveIfAbsent.push('ledger/stats-only.json');
    }
    if (retainedUnverifiedLedger === null) {
      managedRemoveIfAbsent.push('ledger/retained-unverified.json');
    }

    // Pre-push self-verification (Addendum IV §2 & IMPLEMENTATION_PLAN §5.2.2):
    // Verify BOTH the staged ledger directory AND `snapshot-bundle.json` BEFORE mutating workDir or pushing!
    const beforeApply =
      isP1 && snapshotBundle !== null
        ? (stagingDir: string): void => {
            const dirReport = verifyLedgerDirectory(stagingDir, verifyOpts ?? undefined);
            if (
              dirReport.overallGrade === 'invalid' ||
              dirReport.ledger.headStatus !== 'consistent' ||
              dirReport.ledger.verifiedRecordCount !== sortedProofIndex.length
            ) {
              throw new Error(
                formatPrePushVerificationError({
                  targetLabel: 'staged ledger directory',
                  report: dirReport,
                  expectedRecordCount: sortedProofIndex.length,
                  headEnvelope: snapshotBundle.head,
                  verifyOpts,
                }),
              );
            }

            const bundleReport = verifySnapshotBundle(
              snapshotBundle,
              verifyOpts ?? undefined,
            );
            if (
              bundleReport.overallGrade === 'invalid' ||
              bundleReport.ledger.headStatus !== 'consistent' ||
              bundleReport.ledger.verifiedRecordCount !== sortedProofIndex.length
            ) {
              throw new Error(
                formatPrePushVerificationError({
                  targetLabel: 'snapshot-bundle.json',
                  report: bundleReport,
                  expectedRecordCount: sortedProofIndex.length,
                  headEnvelope: snapshotBundle.head,
                  verifyOpts,
                }),
              );
            }
          }
        : undefined;

    const commitMessage =
      heartbeatTriggered && !proofDomainChanged && !statsOnlyChanged
        ? `chore(gitreceipt): heartbeat sync (${startedAtIso.slice(0, 10)})`
        : isP1 && nextHeadSeq !== null
          ? `chore(gitreceipt): attest external PR ledger head #${nextHeadSeq} (${sortedProofIndex.length} PRs)`
          : `chore(gitreceipt): sync external PR ledger (${sortedProofIndex.length} PRs)`;

    const commitResult = workspace.commitAndPush({
      files: stagedFiles,
      managedRemoveIfAbsent,
      commitMessage,
      commitDateIso: startedAtIso,
      ...(beforeApply !== undefined ? { beforeApply } : {}),
    });

    return {
      contributor,
      attestationMode,
      mode,
      committed: commitResult.committed,
      pushed: commitResult.pushed,
      commitSha: commitResult.commitSha,
      headSeq: nextHeadSeq,
      headDigest: nextHeadDigest,
      signatureCalls,
      heartbeatTriggered,
      checkpointed,
      checkpointReason,
      addedRecords,
      probeChangedRecords,
      statsOnlyChanged,
      retainedUnverifiedCount: sortedRetainedEntries.length,
      appliedPendingTombstones,
      totalRecords: sortedProofIndex.length,
      shownRecords: appliedFilters.shownCount,
      reason: commitResult.committed
        ? heartbeatTriggered && !proofDomainChanged && !statsOnlyChanged
          ? 'heartbeat_committed'
          : 'committed'
        : 'no_changes',
    };
  } finally {
    workspace.close();
  }
}
