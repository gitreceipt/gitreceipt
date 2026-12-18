import {
  DEFAULT_POLICY_VERSION,
  GITHUB_API_ORIGIN,
  HEARTBEAT_INTERVAL_DAYS,
  IN_TOTO_STATEMENT_TYPE,
  ManifestSchema,
  ProofIndexSchema,
  RecordEnvelopeSchema,
  SCHEMA_URIS,
  StatsOnlyLedgerSchema,
  GitHubPrStatementSchema,
  compareCodeUnits,
  type CaptureMode,
  type Manifest,
  type ProofIndex,
  type ProofIndexEntry,
  type RecordEnvelope,
  type StatsOnlyEntry,
  type StatsOnlyLedger,
  type StatsOnlySummary,
  type UpstreamStatus,
} from '@gitreceipt/protocol';
import {
  applyDisplayFilters,
  renderCards,
  validateSvgSafety,
} from '@gitreceipt/renderer';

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
  type CheckpointReason,
  type CollectedMergedPullRequest,
  type CollectionBudget,
} from './github-graphql.js';
import {
  OrphanBranchWorkspace,
  buildGitHubRemoteUrl,
} from './git-orphan.js';
import { probeUpstreamBatch } from './upstream-probe.js';

const MS_PER_DAY = 86_400_000;
const MS_PER_HOUR = 3_600_000;

export interface PipelineRunOptions {
  readonly config: CollectorConfig;
  readonly client?: GitHubClient;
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
}

export interface PipelineRunResult {
  readonly contributor: ResolvedContributorAccount;
  readonly mode: CaptureMode;
  readonly committed: boolean;
  readonly pushed: boolean;
  readonly commitSha: string | null;
  readonly heartbeatTriggered: boolean;
  readonly checkpointed: boolean;
  readonly checkpointReason: CheckpointReason | null;
  readonly addedRecords: number;
  readonly probeChangedRecords: number;
  readonly statsOnlyChanged: boolean;
  readonly totalRecords: number;
  readonly shownRecords: number;
  readonly reason:
    | 'committed'
    | 'heartbeat_committed'
    | 'no_changes';
}

export function recordPathForId(recordId: string): string {
  if (recordId.length === 0 || recordId.includes('\0') || recordId.includes('..')) {
    throw new Error(`Unsafe recordId for ledger record path: "${recordId}"`);
  }
  const safeName = recordId.replace(/[/\\]/g, '_');
  return `ledger/records/${safeName}.json`;
}

function serializeJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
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
    retainedUnverifiedCount: 0,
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
  readonly config: CollectorConfig;
  readonly captureMode: CaptureMode;
  readonly capturedAtIso: string;
  readonly diffResult: Awaited<ReturnType<typeof fetchPullRequestDiff>>;
}): { readonly record: RecordEnvelope; readonly indexEntry: ProofIndexEntry } {
  const { pr, contributor, config, captureMode, capturedAtIso, diffResult } = params;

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
        workflowRef: config.workflowRef,
        workflowSha: config.workflowSha,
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
    attested: false,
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
 * Execute the complete Stage 1 (P0) GitReceipt collection, rendering, validation,
 * and atomic orphan-branch publication pipeline.
 *
 * Strict never-overwrite-on-failure invariant (RFC §11.6 & IMPLEMENTATION_PLAN §5.1.3):
 * Any API error, GraphQL error, schema validation failure, or SVG safety failure throws
 * BEFORE modifying or pushing to the remote `gitreceipt-data` branch.
 */
export async function runCollectorPipeline(
  options: PipelineRunOptions,
): Promise<PipelineRunResult> {
  const { config } = options;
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

  // Step 2: Open isolated orphan-branch workspace (zero common ancestor with main).
  const remoteUrl = options.remoteUrl ?? buildGitHubRemoteUrl(config.repository);
  const workspace = OrphanBranchWorkspace.open({
    remoteUrl,
    branchName: config.dataBranch,
    githubToken: config.githubToken,
    ...(options.dryRun !== undefined ? { dryRun: options.dryRun } : {}),
  });

  try {
    const existing = workspace.loadState();

    if (
      existing.manifest !== null &&
      existing.manifest.contributor.userId !== contributor.userId
    ) {
      throw new Error(
        `Existing ledger contributor userId (${existing.manifest.contributor.userId}) does not match repository ownerId (${contributor.userId})`,
      );
    }

    const recordsMap = new Map<string, RecordEnvelope>(existing.records);
    const indexMap = new Map<string, ProofIndexEntry>();
    let removedTombstonedEntries = false;
    for (const entry of existing.index) {
      if (existing.tombstones.has(entry.recordId)) {
        removedTombstonedEntries = true;
        recordsMap.delete(entry.recordId);
        continue;
      }
      indexMap.set(entry.recordId, entry);
    }
    const existingActiveIndex = [...indexMap.values()];

    const isBackfill =
      existing.manifest === null || !existing.manifest.syncState.backfillCompleted;
    const mode: CaptureMode = isBackfill ? 'backfill' : 'incremental';

    let hasSubstantiveChange =
      existing.manifest === null ||
      existing.existingLightSvg === null ||
      existing.existingDarkSvg === null ||
      removedTombstonedEntries ||
      existing.manifest.contributor.login !== contributor.login ||
      haveDisplayFilterSettingsChanged(existing.manifest.displayFilters, config.inputs);

    // Step 3: Collect merged external PRs (date-bisection backfill OR 48h-overlap incremental).
    const collection = isBackfill
      ? await collectBackfillMergedPullRequests({
          client,
          contributor,
          budget,
          resumeCursorYear: existing.manifest?.syncState.backfillCursorYear ?? null,
          ...(options.bisectThreshold !== undefined
            ? { bisectThreshold: options.bisectThreshold }
            : {}),
        })
      : await collectIncrementalMergedPullRequests({
          client,
          contributor,
          cursorIso:
            existing.manifest.syncState.lastIncrementalCursor ??
            existing.manifest.generatedAt,
          budget,
          ...(options.bisectThreshold !== undefined
            ? { bisectThreshold: options.bisectThreshold }
            : {}),
        });

    let checkpointed = collection.checkpointed;
    let checkpointReason: CheckpointReason | null = collection.checkpointReason;
    let resumeCursorYear = collection.resumeCursorYear;

    // Sort newly discovered PRs chronologically so diff-fetch checkpointing resumes cleanly.
    const candidateNewPrs = collection.pullRequests
      .filter(
        (pr) => !recordsMap.has(pr.nodeId) && !existing.tombstones.has(pr.nodeId),
      )
      .sort((a, b) => {
        const cmpTime = compareCodeUnits(a.createdAt, b.createdAt);
        return cmpTime !== 0 ? cmpTime : compareCodeUnits(a.nodeId, b.nodeId);
      });

    // Step 4: Fetch diffs & build new RecordEnvelopes.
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
        config,
        captureMode: mode,
        capturedAtIso: startedAtIso,
        diffResult,
      });

      recordsMap.set(record.recordId, record);
      indexMap.set(indexEntry.recordId, indexEntry);
      addedRecords += 1;
      hasSubstantiveChange = true;
    }

    // Transitioning backfill from incomplete -> complete is a substantive state update.
    const backfillCompleted = isBackfill ? !checkpointed : true;
    if (
      isBackfill &&
      backfillCompleted &&
      existing.manifest !== null &&
      !existing.manifest.syncState.backfillCompleted
    ) {
      hasSubstantiveChange = true;
    }

    // Step 5: Stateless UTC-day-modulo upstream liveness probe on pre-existing active records.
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
        hasSubstantiveChange = true;
      }
    }

    // Sort proof index deterministically by recordId (ASCII / UTF-16 code units).
    const sortedProofIndex: ProofIndex = [...indexMap.values()].sort((a, b) =>
      compareCodeUnits(a.recordId, b.recordId),
    );

    // Step 6: Optional stats-only (`OPEN`/`CLOSED`) metadata sync (unsigned auxiliary domain).
    let statsOnlyChanged = false;
    let nextStatsOnly: StatsOnlyLedger | null = existing.statsOnly;

    if (config.inputs.includeStatsOnly) {
      if (!checkpointed && checkCollectionBudget(client, budget, 'graphql') === null) {
        const isFullStatsSync = existing.statsOnly === null || isBackfill;
        const statsCollection = await collectStatsOnlyPullRequests({
          client,
          contributor,
          budget,
          incrementalCursorIso: isFullStatsSync
            ? null
            : (existing.manifest?.syncState.lastIncrementalCursor ??
              existing.manifest?.generatedAt ??
              null),
          ...(options.bisectThreshold !== undefined
            ? { bisectThreshold: options.bisectThreshold }
            : {}),
        });

        const mergedStatsMap = new Map<string, StatsOnlyEntry>();
        if (!isFullStatsSync && existing.statsOnly !== null) {
          for (const prevEntry of existing.statsOnly.entries) {
            mergedStatsMap.set(prevEntry.nodeId, prevEntry);
          }
        }
        for (const entry of statsCollection.entries) {
          mergedStatsMap.set(entry.nodeId, entry);
        }
        // Remove any PR that is now MERGED (in proofIndex) or retracted (in tombstones).
        for (const nodeId of [...mergedStatsMap.keys()]) {
          if (indexMap.has(nodeId) || existing.tombstones.has(nodeId)) {
            mergedStatsMap.delete(nodeId);
          }
        }

        const sortedStatsEntries = [...mergedStatsMap.values()].sort((a, b) =>
          compareCodeUnits(a.nodeId, b.nodeId),
        );

        statsOnlyChanged = haveStatsOnlyEntriesChanged(
          existing.statsOnly?.entries ?? null,
          sortedStatsEntries,
        );

        if (statsOnlyChanged) {
          hasSubstantiveChange = true;
        }

        if (statsOnlyChanged || existing.statsOnly === null || addedRecords > 0) {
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
      if (existing.statsOnly !== null) {
        statsOnlyChanged = true;
        hasSubstantiveChange = true;
      }
    }

    // Step 7: 30-day heartbeat check (re-renders SVGs when heartbeat fires).
    const heartbeatIntervalMs = HEARTBEAT_INTERVAL_DAYS * MS_PER_DAY;
    const heartbeatTriggered =
      existing.manifest !== null &&
      startedAtMs - Date.parse(existing.manifest.syncState.lastHeartbeatAt) >=
        heartbeatIntervalMs;

    const appliedFilters = applyDisplayFilters(sortedProofIndex, {
      minStars: config.inputs.minStars,
      excludeSelfMerged: config.inputs.excludeSelfMerged,
      blacklistedRepoIds: config.inputs.excludeRepoIds,
    });

    if (!hasSubstantiveChange && !heartbeatTriggered) {
      return {
        contributor,
        mode,
        committed: false,
        pushed: false,
        commitSha: null,
        heartbeatTriggered: false,
        checkpointed,
        checkpointReason,
        addedRecords,
        probeChangedRecords,
        statsOnlyChanged,
        totalRecords: sortedProofIndex.length,
        shownRecords: appliedFilters.shownCount,
        reason: 'no_changes',
      };
    }

    // Step 8: Build & strictly validate Manifest, ProofIndex, RecordEnvelopes, StatsOnly.
    const previousDiscovered =
      existing.manifest?.syncState.backfillProgress.discovered ?? 0;
    const discoveredCount = isBackfill
      ? Math.max(previousDiscovered, collection.discoveredCount, sortedProofIndex.length)
      : sortedProofIndex.length;

    const lastIncrementalCursor =
      backfillCompleted && !checkpointed
        ? startedAtIso
        : (existing.manifest?.syncState.lastIncrementalCursor ?? null);

    const manifest = ManifestSchema.parse({
      schema: SCHEMA_URIS.manifest,
      generatedAt: startedAtIso,
      attestationMode: 'p0-collected',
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
          : (existing.manifest?.syncState.lastProbeAt ?? null),
      },
      stats: computeManifestStats(sortedProofIndex, recordsMap),
      displayFilters: {
        theme: config.inputs.theme,
        minStars: config.inputs.minStars,
        topRepos: config.inputs.topRepos,
        excludeSelfMerged: config.inputs.excludeSelfMerged,
        blacklistedRepoIds: [...config.inputs.excludeRepoIds],
        showStats: config.inputs.showStats,
        shownCount: appliedFilters.shownCount,
        collectedCount: sortedProofIndex.length,
        attestedCount: 0,
      },
      policyVersion: DEFAULT_POLICY_VERSION,
    });

    ProofIndexSchema.parse(sortedProofIndex);
    if (nextStatsOnly !== null) {
      StatsOnlyLedgerSchema.parse(nextStatsOnly);
    }

    // Step 9: Render & safety-validate dual light/dark SVGs BEFORE touching git branch.
    const rendered = renderCards({
      manifest,
      index: sortedProofIndex,
      statsOnly: nextStatsOnly,
      theme: config.inputs.theme,
      headMeta: null,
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

    // Step 10: Build staged file map and commit & push atomically.
    const stagedFiles = new Map<string, string>();
    stagedFiles.set('ledger/manifest.json', serializeJson(manifest));
    stagedFiles.set('ledger/index.json', serializeJson(sortedProofIndex));
    stagedFiles.set('cards/summary-light.svg', rendered.lightSvg);
    stagedFiles.set('cards/summary-dark.svg', rendered.darkSvg);

    if (nextStatsOnly !== null) {
      stagedFiles.set('ledger/stats-only.json', serializeJson(nextStatsOnly));
    }

    for (const entry of sortedProofIndex) {
      const record = recordsMap.get(entry.recordId);
      if (record === undefined) {
        throw new Error(`Missing record envelope for proof index entry "${entry.recordId}"`);
      }
      RecordEnvelopeSchema.parse(record);
      stagedFiles.set(entry.recordPath, serializeJson(record));
    }

    const managedRemoveIfAbsent: string[] = [];
    if (nextStatsOnly === null) {
      managedRemoveIfAbsent.push('ledger/stats-only.json');
    }
    for (const tombstonedId of existing.tombstones.keys()) {
      managedRemoveIfAbsent.push(recordPathForId(tombstonedId));
    }

    const commitMessage =
      heartbeatTriggered && !hasSubstantiveChange
        ? `chore(gitreceipt): heartbeat sync (${startedAtIso.slice(0, 10)})`
        : `chore(gitreceipt): sync external PR ledger (${sortedProofIndex.length} PRs)`;

    const commitResult = workspace.commitAndPush({
      files: stagedFiles,
      managedRemoveIfAbsent,
      commitMessage,
      commitDateIso: startedAtIso,
    });

    return {
      contributor,
      mode,
      committed: commitResult.committed,
      pushed: commitResult.pushed,
      commitSha: commitResult.commitSha,
      heartbeatTriggered,
      checkpointed,
      checkpointReason,
      addedRecords,
      probeChangedRecords,
      statsOnlyChanged,
      totalRecords: sortedProofIndex.length,
      shownRecords: appliedFilters.shownCount,
      reason: commitResult.committed
        ? heartbeatTriggered && !hasSubstantiveChange
          ? 'heartbeat_committed'
          : 'committed'
        : 'no_changes',
    };
  } finally {
    workspace.close();
  }
}
