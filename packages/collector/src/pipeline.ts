import { existsSync } from 'node:fs';
import { join } from 'node:path';

import {
  BitcoinBlockHeaderRecordSchema,
  DEFAULT_ALGORITHM_POLICY,
  DEFAULT_POLICY_VERSION,
  GITHUB_API_ORIGIN,
  HEARTBEAT_INTERVAL_DAYS,
  IN_TOTO_STATEMENT_TYPE,
  GitHubPrStatementSchema,
  LeavesFileSchema,
  LedgerHeadEnvelopeSchema,
  ManifestSchema,
  OriginReceiptFileSchema,
  ProofIndexSchema,
  README_FEATURED_MARKER_END,
  README_FEATURED_MARKER_START,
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
  encodeHex,
  extractOtsCommitments,
  parseOtsFile,
  sortRecordLeaves,
  sortTombstones,
  verifyBitcoinHeaderPow,
  verifyGitCommitSha1Binding,
  type AlgorithmPolicy,
  type AttestationMode,
  type BitcoinBlockHeaderRecord,
  type CaptureMode,
  type HeadProofEntry,
  type LeavesFile,
  type LedgerHeadEnvelope,
  type Manifest,
  type OriginReceiptFile,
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
  formatFeaturedPrsCollapsibleBlock,
  formatFeaturedPrsMarkdown,
  renderCards,
  selectFeaturedPrs,
  validateSvgSafety,
  type AnchorMeta,
  type FeaturedPrItem,
  type RenderCardInput,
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
  type FetchLike,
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
  buildHeadProofEntry,
  stampHeadDigest,
  upgradePendingOtsProof,
} from './ots-manager.js';
import { collectOriginReceipts } from './receipt-fetcher.js';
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
   * Attestation mode: `'p1-attested'` by default;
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
  /** Injectable fetch for OTS calendars & Bitcoin explorers (mocked in tests). */
  readonly otsFetchFn?: FetchLike;
  /** Optional OTS calendar URLs override (defaults to DEFAULT_OTS_CALENDARS). */
  readonly otsCalendars?: readonly string[];
  /** Optional Bitcoin Esplora explorer URLs override (defaults to DEFAULT_BITCOIN_EXPLORERS). */
  readonly bitcoinExplorers?: readonly string[];
  /** Per-request timeout for OTS calendars & Bitcoin explorers (default 10s). */
  readonly otsTimeoutMs?: number;
  /** Enable OpenTimestamps stamping & upgrading in P1 mode (default true). */
  readonly enableOts?: boolean;
  /** Max GitHub web-flow origin receipts fetched per run for gradual backfill (default 50). */
  readonly maxReceiptsPerRun?: number;
  /** Minimum core REST x-ratelimit-remaining required to fetch receipts (default 100). */
  readonly minReceiptRateLimitRemaining?: number;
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
  readonly proofsChanged: boolean;
  readonly receiptsChanged: boolean;
  readonly otsStampedHeadSeq: number | null;
  readonly otsUpgradedHeadSeqs: readonly number[];
  readonly receiptsAdded: number;
  readonly retainedUnverifiedCount: number;
  readonly appliedPendingTombstones: number;
  readonly totalRecords: number;
  readonly shownRecords: number;
  readonly warnings: readonly string[];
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

export function receiptPathForId(recordId: string): string {
  return `ledger/receipts/${safeLedgerFilenameSegment(recordId)}.json`;
}

export function headProofPathForSeq(headSeq: number): string {
  if (!Number.isSafeInteger(headSeq) || headSeq <= 0) {
    throw new Error(`Invalid headSeq for proof path: ${headSeq}`);
  }
  return `proofs/head-${headSeq}.ots`;
}

export function blockHeaderPathForHeight(height: number): string {
  if (!Number.isSafeInteger(height) || height < 0) {
    throw new Error(`Invalid Bitcoin block height for header path: ${height}`);
  }
  return `proofs/headers/${height}.json`;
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

function validateStagedAuxiliaryProofsAndReceipts(params: {
  readonly currentHeadSeq: number | null;
  readonly currentHeadDigest: string | null;
  readonly headProofs: ReadonlyMap<number, Uint8Array>;
  readonly blockHeaders: ReadonlyMap<number, BitcoinBlockHeaderRecord>;
  readonly receipts: ReadonlyMap<string, OriginReceiptFile>;
  readonly recordsMap: ReadonlyMap<string, RecordEnvelope>;
}): void {
  const {
    currentHeadSeq,
    currentHeadDigest,
    headProofs,
    blockHeaders,
    receipts,
    recordsMap,
  } = params;

  for (const [seq, bytes] of headProofs) {
    const parsed = parseOtsFile(bytes);
    if (
      currentHeadSeq !== null &&
      currentHeadDigest !== null &&
      seq === currentHeadSeq
    ) {
      if (parsed.fileHashOp !== 'sha256') {
        throw new Error(
          `Pre-push OTS self-check failed: proofs/head-${seq}.ots fileHashOp (${parsed.fileHashOp}) must be sha256`,
        );
      }
      if (encodeHex(parsed.fileDigest) !== currentHeadDigest.toLowerCase()) {
        throw new Error(
          `Pre-push OTS self-check failed: proofs/head-${seq}.ots digest (${encodeHex(parsed.fileDigest)}) does not match headDigest (${currentHeadDigest})`,
        );
      }
    }
  }

  for (const header of blockHeaders.values()) {
    BitcoinBlockHeaderRecordSchema.parse(header);
    const pow = verifyBitcoinHeaderPow({
      header: header.headerHex,
      expectedBlockHash: header.blockHash,
    });
    if (!pow.valid) {
      throw new Error(
        `Pre-push Bitcoin header self-check failed for height ${header.height}: ${pow.reason ?? 'invalid PoW'}`,
      );
    }
  }

  for (const receipt of receipts.values()) {
    OriginReceiptFileSchema.parse(receipt);
    const record = recordsMap.get(receipt.recordId);
    if (record === undefined || record.statement === null) {
      throw new Error(
        `Pre-push receipt self-check failed: receipt "${receipt.recordId}" has no matching attested record`,
      );
    }
    const expectedSha = record.statement.predicate.pullRequest.mergeCommitSha;
    if (expectedSha === null || expectedSha.toLowerCase() !== receipt.commitSha.toLowerCase()) {
      throw new Error(
        `Pre-push receipt self-check failed: receipt "${receipt.recordId}" commitSha (${receipt.commitSha}) does not match statement mergeCommitSha (${expectedSha ?? 'null'})`,
      );
    }
    const binding = verifyGitCommitSha1Binding({
      payload: receipt.payload,
      signature: receipt.signature,
      expectedCommitSha: expectedSha,
    });
    if (!binding.valid) {
      throw new Error(
        `Pre-push receipt self-check failed: receipt "${receipt.recordId}" SHA-1 binding invalid (${binding.reason ?? 'mismatch'})`,
      );
    }
  }
}

function computeCardAnchorMeta(params: {
  readonly headSeq: number | null;
  readonly headProofs: ReadonlyMap<number, Uint8Array>;
  readonly blockHeaders: ReadonlyMap<number, BitcoinBlockHeaderRecord>;
}): AnchorMeta | null {
  const { headSeq, headProofs, blockHeaders } = params;
  if (headSeq === null) {
    return null;
  }
  const currentOtsBytes = headProofs.get(headSeq);
  if (currentOtsBytes === undefined) {
    return null;
  }
  try {
    const parsed = parseOtsFile(currentOtsBytes);
    const commitments = extractOtsCommitments(parsed);
    const confirmedHeights = commitments.bitcoinAttestations
      .filter((att) => {
        const header = blockHeaders.get(att.height);
        if (header === undefined) {
          return false;
        }
        return verifyBitcoinHeaderPow({
          header: header.headerHex,
          expectedBlockHash: header.blockHash,
          expectedMerkleRootInternalHex: att.merkleRootInternalHex,
        }).valid;
      })
      .map((att) => att.height)
      .sort((a, b) => a - b);

    if (confirmedHeights.length > 0) {
      return {
        status: 'confirmed',
        bitcoinBlockHeight: confirmedHeights[0] ?? null,
      };
    }
    if (
      commitments.bitcoinAttestations.length > 0 ||
      commitments.pendingAttestations.length > 0
    ) {
      return {
        status: 'pending',
        bitcoinBlockHeight: null,
      };
    }
    return null;
  } catch {
    return null;
  }
}

// Locale is a presentation choice. Switching it updates the SVGs without
// mutating the manifest or requesting a new signature for an unchanged ledger.
function cardsNeedRefresh(
  workDir: string,
  light: string | null,
  dark: string | null,
  locale: CollectorConfig['inputs']['locale'],
): boolean {
  const wrongLocale = (svg: string | null) =>
    !svg || svg.includes(' lang="zh-CN"') !== (locale === 'zh-CN');
  return wrongLocale(light) || wrongLocale(dark) ||
    !existsSync(join(workDir, 'cards/compact-light.svg')) ||
    !existsSync(join(workDir, 'cards/compact-dark.svg'));
}

function renderVerifiedCards(input: RenderCardInput) {
  const cards = renderCards(input);
  for (const [mode, svg] of [['light', cards.lightSvg], ['dark', cards.darkSvg]] as const) {
    const result = validateSvgSafety(svg);
    if (!result.ok) throw new Error(`Rendered ${mode} SVG failed safety validation: ${result.errors.join('; ')}`);
  }
  return cards;
}

function renderCardFiles(input: RenderCardInput): Map<string, string | Uint8Array> {
  const regular = renderVerifiedCards(input);
  const compact =
    input.theme === 'receipt' || input.theme === 'stamp'
      ? regular
      : renderVerifiedCards({ ...input, theme: 'receipt' });
  const files = new Map<string, string | Uint8Array>([
    ['cards/summary-light.svg', regular.lightSvg],
    ['cards/summary-dark.svg', regular.darkSvg],
    ['cards/compact-light.svg', compact.lightSvg],
    ['cards/compact-dark.svg', compact.darkSvg],
  ]);
  if (regular.featuredPrs.length > 0) {
    const md = formatFeaturedPrsMarkdown(regular.featuredPrs, input.locale);
    if (md.length > 0) {
      files.set('cards/featured-prs.md', md);
    }
  }
  return files;
}

function buildSnapshotBundleV02(params: {
  readonly generatedAt: string;
  readonly head: LedgerHeadEnvelope;
  readonly manifest: Manifest;
  readonly index: ProofIndex;
  readonly leaves: LeavesFile;
  readonly tombstones: readonly Tombstone[];
  readonly records: readonly RecordEnvelope[];
  readonly headProofs: ReadonlyMap<number, Uint8Array>;
  readonly blockHeaders: ReadonlyMap<number, BitcoinBlockHeaderRecord>;
  readonly receipts: ReadonlyMap<string, OriginReceiptFile>;
}): SnapshotBundle {
  const sortedHeadSeqs = [...params.headProofs.keys()].sort((a, b) => a - b);
  const headProofEntries: HeadProofEntry[] = [];
  for (const seq of sortedHeadSeqs) {
    const bytes = params.headProofs.get(seq);
    if (bytes === undefined) {
      continue;
    }
    headProofEntries.push(buildHeadProofEntry(seq, bytes));
  }

  const sortedHeaders = [...params.blockHeaders.values()].sort((a, b) => a.height - b.height);
  const activeRecordIds = new Set(params.index.map((e) => e.recordId));
  const sortedReceipts = [...params.receipts.values()]
    .filter((r) => activeRecordIds.has(r.recordId))
    .sort((a, b) => compareCodeUnits(a.recordId, b.recordId));

  const hasProofs = headProofEntries.length > 0 || sortedHeaders.length > 0;
  const hasReceipts = sortedReceipts.length > 0;

  return SnapshotBundleSchema.parse({
    schema: SCHEMA_URIS.snapshotBundleV02,
    format: 'snapshot',
    generatedAt: params.generatedAt,
    head: params.head,
    manifest: params.manifest,
    index: params.index,
    leaves: params.leaves,
    tombstones: [...params.tombstones],
    records: [...params.records],
    ...(hasProofs
      ? {
          proofs: {
            heads: headProofEntries,
            headers: sortedHeaders,
          },
        }
      : {}),
    ...(hasReceipts ? { receipts: sortedReceipts } : {}),
  });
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

function arraysEqualStrings(a: readonly string[] | undefined, b: readonly string[]): boolean {
  const left = a ?? [];
  if (left.length !== b.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== b[i]) return false;
  }
  return true;
}

function haveDisplayFilterSettingsChanged(
  existing: Manifest['displayFilters'],
  inputs: CollectorConfig['inputs'],
): boolean {
  const existingFeatured =
    existing.featuredPrs !== undefined
      ? existing.featuredPrs
      : existing.theme === 'portfolio'
        ? 3
        : 0;
  return (
    existing.theme !== inputs.theme ||
    existing.minStars !== inputs.minStars ||
    existing.topRepos !== inputs.topRepos ||
    existing.excludeSelfMerged !== inputs.excludeSelfMerged ||
    existing.showStats !== inputs.showStats ||
    !arraysEqualNumbers(existing.blacklistedRepoIds, inputs.excludeRepoIds) ||
    (existing.year ?? null) !== inputs.year ||
    !arraysEqualStrings(existing.orgs, inputs.orgs) ||
    !arraysEqualStrings(existing.languages, inputs.languages) ||
    existingFeatured !== inputs.featuredPrs ||
    !arraysEqualStrings(existing.pinnedPrs, inputs.pinPrs) ||
    (existing.accent ?? null) !== inputs.accent ||
    (existing.customTitle ?? null) !== inputs.customTitle
  );
}

/**
 * Pure helper: replace only the content between `<!-- GITRECEIPT:FEATURED:START -->`
 * and `<!-- GITRECEIPT:FEATURED:END -->` inside README.md.
 * Returns `{ status: 'missing_markers' | 'duplicate_markers' | 'unchanged' | 'updated', content }`.
 */
export function replaceReadmeFeaturedBlock(
  existingReadme: string,
  collapsibleBlock: string,
): {
  readonly status: 'missing_markers' | 'duplicate_markers' | 'unchanged' | 'updated';
  readonly content: string;
} {
  const startIdx = existingReadme.indexOf(README_FEATURED_MARKER_START);
  const endIdx = existingReadme.indexOf(README_FEATURED_MARKER_END);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    return { status: 'missing_markers', content: existingReadme };
  }
  const secondStart = existingReadme.indexOf(
    README_FEATURED_MARKER_START,
    startIdx + README_FEATURED_MARKER_START.length,
  );
  if (secondStart !== -1) {
    return { status: 'duplicate_markers', content: existingReadme };
  }
  const replacement = `${README_FEATURED_MARKER_START}\n${collapsibleBlock}\n${README_FEATURED_MARKER_END}`;
  const updated =
    existingReadme.slice(0, startIdx) +
    replacement +
    existingReadme.slice(endIdx + README_FEATURED_MARKER_END.length);
  if (updated === existingReadme) {
    return { status: 'unchanged', content: existingReadme };
  }
  return { status: 'updated', content: updated };
}

async function maybeSyncReadmeFeaturedLinks(params: {
  readonly enabled: boolean;
  readonly dryRun: boolean;
  readonly client: GitHubClient;
  readonly repository: string;
  readonly featuredPrs: readonly FeaturedPrItem[];
  readonly locale: CollectorConfig['inputs']['locale'];
  readonly warnings: string[];
}): Promise<boolean> {
  if (!params.enabled || params.dryRun) {
    return false;
  }
  const [owner, repo] = params.repository.split('/');
  if (!owner || !repo) {
    return false;
  }
  const zh = params.locale === 'zh-CN';
  const block =
    params.featuredPrs.length > 0
      ? formatFeaturedPrsCollapsibleBlock(params.featuredPrs, params.locale)
      : [
          '<details>',
          `<summary>${zh ? '代表性外部开源 PR（当前筛选条件下暂无展示条目）' : 'Featured external PRs (none matching active display filters)'}</summary>`,
          '',
          zh ? '当前配置下暂无可展示的外部已合并 PR。' : 'No external merged PRs currently match the active featured display settings.',
          '',
          '</details>',
        ].join('\n');
  if (block.length === 0) {
    return false;
  }
  try {
    const readme = await params.client.getRepositoryReadme(owner, repo);
    if (readme === null) {
      params.warnings.push('sync_readme_featured enabled but README was not found on default branch.');
      return false;
    }
    const replaced = replaceReadmeFeaturedBlock(readme.content, block);
    if (replaced.status === 'missing_markers') {
      params.warnings.push(
        `sync_readme_featured enabled but ${readme.path} is missing ${README_FEATURED_MARKER_START} / ${README_FEATURED_MARKER_END} markers.`,
      );
      return false;
    }
    if (replaced.status === 'duplicate_markers') {
      params.warnings.push(
        `sync_readme_featured skipped: duplicate ${README_FEATURED_MARKER_START} markers found in ${readme.path}.`,
      );
      return false;
    }
    if (replaced.status === 'unchanged') {
      return false;
    }
    await params.client.updateRepositoryReadme({
      owner,
      repo,
      path: readme.path,
      sha: readme.sha,
      content: replaced.content,
      message:
        params.featuredPrs.length > 0
          ? `chore(gitreceipt): update featured PR links (${String(params.featuredPrs.length)} PRs)`
          : 'chore(gitreceipt): clear featured PR links',
    });
    return true;
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    params.warnings.push(`Non-fatal: failed to sync README featured PR links (${detail}).`);
    return false;
  }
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
 * Execute the complete GitReceipt v0.2 "Full-Proof" collection, admission/verification,
 * single-head signing, OpenTimestamps anchoring/upgrading (D1), GitHub web-flow receipt
 * collection (D2), v0.2 offline snapshot generation, SVG rendering, pre-push self-verification,
 * and atomic orphan-branch publication pipeline.
 *
 * Hard invariants:
 * - P0 -> P1 migration: P0 records are discovery hints only; admitted records are live-verified.
 * - P1 incremental: verifies previous signed Head + all disk statements + pending tombstones
 *   via `verifyPreviousLedgerForCollector` BEFORE inheriting; refuses to publish on tamper.
 * - Signs `ledger/head.json` ONCE per proof-domain publish; unsigned auxiliary changes
 *   (`proofs/`, `ledger/receipts/`, `ledger/stats-only.json`) NEVER re-sign `head.json` (`signatureCalls === 0`).
 * - Calendar & receipt failures are non-fatal (logged in `warnings`, retried next run).
 * - Self-verifies staged directory, `snapshot-bundle.json`, `.ots` proofs, Bitcoin headers,
 *   and receipt SHA-1 bindings BEFORE `git push`.
 */
export async function runCollectorPipeline(
  options: PipelineRunOptions,
): Promise<PipelineRunResult> {
  const { config } = options;
  const attestationMode: AttestationMode = options.attestationMode ?? 'p1-attested';
  const isP1 = attestationMode === 'p1-attested';
  const enableOts = options.enableOts ?? isP1;
  const nowFn = options.nowFn ?? Date.now;
  const startedAtMs = nowFn();
  const startedAtIso = new Date(startedAtMs).toISOString();
  const runWarnings: string[] = [];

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
      offline: true,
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
    let existingLeavesFile: LeavesFile | null = null;
    let existingStatsOnly: StatsOnlyLedger | null = null;
    let existingLightSvg: string | null = null;
    let existingDarkSvg: string | null = null;
    let existingRecordPaths: readonly string[] = [];
    let existingReceiptPaths: readonly string[] = [];
    let prevHeadSeq: number | null = null;
    let prevHeadDigest: string | null = null;
    let appliedPendingTombstones = 0;

    const recordsMap = new Map<string, RecordEnvelope>();
    const indexMap = new Map<string, ProofIndexEntry>();
    const tombstonesMap = new Map<string, Tombstone>();
    const retainedUnverifiedMap = new Map<string, RetainedUnverifiedEntry>();
    const headProofsMap = new Map<number, Uint8Array>();
    const blockHeadersMap = new Map<number, BitcoinBlockHeaderRecord>();
    const receiptsMap = new Map<string, OriginReceiptFile>();
    const dirtyHeadProofSeqs = new Set<number>();
    const dirtyHeaderHeights = new Set<number>();
    const dirtyReceiptIds = new Set<string>();

    let existingActiveIndex: ProofIndexEntry[] = [];
    let p0MigrationHints: readonly P0DiscoveryHint[] = [];
    let isP0ToP1Migration = false;
    let isBackfill = true;
    let proofDomainChanged = false;
    let refreshCards = false;

    if (isP1 && hasHeadFile) {
      // --- P1 Incremental Verify-Before-Inherit Gate (Addendum IV §1 & IMPLEMENTATION_PLAN §2.6) ---
      const prevCheck = await verifyPreviousLedgerForCollector(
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
      existingLeavesFile = existing.leaves;
      existingStatsOnly = existing.statsOnly;
      existingLightSvg = existing.existingLightSvg;
      existingDarkSvg = existing.existingDarkSvg;
      existingRecordPaths = existing.existingRecordPaths;
      existingReceiptPaths = existing.existingReceiptPaths;

      for (const [seq, bytes] of existing.headProofs) {
        headProofsMap.set(seq, bytes);
      }
      for (const [height, header] of existing.blockHeaders) {
        blockHeadersMap.set(height, header);
      }
      for (const [recordId, receipt] of existing.receipts) {
        receiptsMap.set(recordId, receipt);
      }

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
      refreshCards = cardsNeedRefresh(
        workspace.workDir, existingLightSvg, existingDarkSvg, config.inputs.locale,
      );
      proofDomainChanged =
        appliedPendingTombstones > 0 ||
        existingManifest === null ||
        existingManifest.contributor.login !== contributor.login ||
        haveDisplayFilterSettingsChanged(existingManifest.displayFilters, config.inputs);
    } else if (isP1 && !hasHeadFile) {
      // --- P1 Clean Install OR P0 -> P1 Migration Admission (Addendum IV §1) ---
      const p0State = workspace.loadUntrustedP0Hints();
      existingRecordPaths = p0State.existingRecordPaths;
      existingReceiptPaths = p0State.existingReceiptPaths;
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
      existingReceiptPaths = existing.existingReceiptPaths;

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
      refreshCards = cardsNeedRefresh(
        workspace.workDir, existingLightSvg, existingDarkSvg, config.inputs.locale,
      );
      proofDomainChanged =
        existingManifest === null ||
        refreshCards ||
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

    // Step 7: Rotating UTC-day upstream liveness probe on inherited active records.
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

    // Sort proof index & records deterministically by recordId (ASCII / UTF-16 code units).
    const sortedProofIndex: ProofIndex = [...indexMap.values()].sort((a, b) =>
      compareCodeUnits(a.recordId, b.recordId),
    );
    const sortedRecords: RecordEnvelope[] = [];
    for (const entry of sortedProofIndex) {
      const record = recordsMap.get(entry.recordId);
      if (record === undefined) {
        throw new Error(`Missing record envelope for proof index entry "${entry.recordId}"`);
      }
      RecordEnvelopeSchema.parse(record);
      sortedRecords.push(record);
    }

    // Prune any stale receipts for records no longer in the active proof index (e.g. retracted).
    let receiptsPruned = false;
    for (const receiptRecordId of [...receiptsMap.keys()]) {
      if (!indexMap.has(receiptRecordId)) {
        receiptsMap.delete(receiptRecordId);
        receiptsPruned = true;
      }
    }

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
            : existingStatsOnly?.generatedAt ?? null,
          ...(options.bisectThreshold !== undefined
            ? { bisectThreshold: options.bisectThreshold }
            : {}),
        });

        if (statsCollection.checkpointed) {
          // Keep the last complete stats generation and its own high-water mark.
          runWarnings.push(`STATS_SYNC_PAUSED:${statsCollection.checkpointReason}`);
        } else {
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
      }
    } else {
      nextStatsOnly = null;
      if (existingStatsOnly !== null) {
        statsOnlyChanged = true;
      }
    }

    // Step 9: Upgrade existing pending OTS proofs & collect GitHub web-flow origin receipts (unsigned auxiliary domains).
    let proofsChanged = false;
    let receiptsChanged = receiptsPruned;
    let otsStampedHeadSeq: number | null = null;
    const otsUpgradedHeadSeqs: number[] = [];
    let receiptsAdded = 0;

    if (isP1 && enableOts && headProofsMap.size > 0) {
      const existingSeqs = [...headProofsMap.keys()].sort((a, b) => a - b);
      for (const seq of existingSeqs) {
        const existingBytes = headProofsMap.get(seq);
        if (existingBytes === undefined) {
          continue;
        }
        const upgradeRes = await upgradePendingOtsProof({
          headSeq: seq,
          otsBytes: existingBytes,
          ...(seq === prevHeadSeq && prevHeadDigest !== null
            ? { expectedHeadDigest: prevHeadDigest }
            : {}),
          existingHeaders: blockHeadersMap,
          ...(options.bitcoinExplorers !== undefined
            ? { explorers: options.bitcoinExplorers }
            : {}),
          ...(options.otsFetchFn !== undefined ? { fetchFn: options.otsFetchFn } : {}),
          ...(options.otsTimeoutMs !== undefined ? { timeoutMs: options.otsTimeoutMs } : {}),
        });
        runWarnings.push(...upgradeRes.warnings);

        if (upgradeRes.otsChanged) {
          headProofsMap.set(seq, upgradeRes.otsBytes);
          dirtyHeadProofSeqs.add(seq);
          proofsChanged = true;
          otsUpgradedHeadSeqs.push(seq);
        }
        for (const header of upgradeRes.newHeaders) {
          blockHeadersMap.set(header.height, header);
          dirtyHeaderHeights.add(header.height);
          proofsChanged = true;
        }
      }
    }

    if (isP1 && config.inputs.includeOriginReceipt && !checkpointed) {
      const receiptResult = await collectOriginReceipts({
        client,
        records: sortedRecords,
        existingReceipts: receiptsMap,
        budget,
        ...(options.policy !== undefined ? { policy: options.policy } : {}),
        ...(options.maxReceiptsPerRun !== undefined
          ? { maxPerRun: options.maxReceiptsPerRun }
          : {}),
        ...(options.minReceiptRateLimitRemaining !== undefined
          ? { minRateLimitRemaining: options.minReceiptRateLimitRemaining }
          : {}),
      });
      runWarnings.push(...receiptResult.warnings);
      for (const [recordId, receipt] of receiptResult.newReceipts) {
        receiptsMap.set(recordId, receipt);
        dirtyReceiptIds.add(recordId);
      }
      receiptsAdded = receiptResult.addedCount;
      if (receiptsAdded > 0) {
        receiptsChanged = true;
      }
    }

    // Step 10: 30-day heartbeat check (re-renders SVGs & re-signs Head when heartbeat fires).
    const heartbeatIntervalMs = HEARTBEAT_INTERVAL_DAYS * MS_PER_DAY;
    const heartbeatTriggered =
      existingManifest !== null &&
      startedAtMs - Date.parse(existingManifest.syncState.lastHeartbeatAt) >=
        heartbeatIntervalMs;

    // If current signed head has no `.ots` proof yet (e.g. calendars were unavailable previously)
    // and we're NOT about to sign a new head, backfill its stamp now without re-signing head.json!
    if (
      isP1 &&
      enableOts &&
      hasHeadFile &&
      !proofDomainChanged &&
      !heartbeatTriggered &&
      prevHeadSeq !== null &&
      prevHeadDigest !== null &&
      !headProofsMap.has(prevHeadSeq)
    ) {
      const stampRes = await stampHeadDigest({
        headDigest: prevHeadDigest,
        ...(options.otsCalendars !== undefined ? { calendars: options.otsCalendars } : {}),
        ...(options.otsFetchFn !== undefined ? { fetchFn: options.otsFetchFn } : {}),
        ...(options.otsTimeoutMs !== undefined ? { timeoutMs: options.otsTimeoutMs } : {}),
      });
      runWarnings.push(...stampRes.warnings);
      if (stampRes.ok && stampRes.otsBytes !== null) {
        headProofsMap.set(prevHeadSeq, stampRes.otsBytes);
        dirtyHeadProofSeqs.add(prevHeadSeq);
        otsStampedHeadSeq = prevHeadSeq;
        proofsChanged = true;
      }
    }

    const appliedFilters = applyDisplayFilters(sortedProofIndex, {
      minStars: config.inputs.minStars,
      excludeSelfMerged: config.inputs.excludeSelfMerged,
      blacklistedRepoIds: config.inputs.excludeRepoIds,
      year: config.inputs.year,
      orgs: config.inputs.orgs,
      languages: config.inputs.languages,
    });

    const selectedFeaturedPrs = selectFeaturedPrs(
      appliedFilters.filteredEntries,
      config.inputs.featuredPrs,
      config.inputs.pinPrs,
    );

    // The numerator and denominator must describe exactly the same visible set.
    const cardInput = {
      index: sortedProofIndex,
      statsOnly: nextStatsOnly,
      theme: config.inputs.theme,
      locale: config.inputs.locale,
      year: config.inputs.year,
      orgs: config.inputs.orgs,
      languages: config.inputs.languages,
      featuredPrs: config.inputs.featuredPrs,
      pinnedPrs: config.inputs.pinPrs,
      accent: config.inputs.accent,
      customTitle: config.inputs.customTitle,
      originReceiptCount: appliedFilters.filteredEntries.filter(entry => receiptsMap.has(entry.recordId)).length,
    };

    const sortedRetainedEntries = [...retainedUnverifiedMap.values()].sort((a, b) =>
      compareCodeUnits(a.recordId, b.recordId),
    );

    if (
      !proofDomainChanged &&
      !heartbeatTriggered &&
      !statsOnlyChanged &&
      !proofsChanged &&
      !receiptsChanged &&
      !refreshCards
    ) {
      await maybeSyncReadmeFeaturedLinks({
        enabled: config.inputs.syncReadmeFeatured,
        dryRun: options.dryRun === true,
        client,
        repository: config.repository,
        featuredPrs: selectedFeaturedPrs,
        locale: config.inputs.locale,
        warnings: runWarnings,
      });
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
        proofsChanged,
        receiptsChanged,
        otsStampedHeadSeq,
        otsUpgradedHeadSeqs,
        receiptsAdded,
        retainedUnverifiedCount: sortedRetainedEntries.length,
        appliedPendingTombstones,
        totalRecords: sortedProofIndex.length,
        shownRecords: appliedFilters.shownCount,
        warnings: runWarnings,
        reason: 'no_changes',
      };
    }

    // Domain isolation (IMPLEMENTATION_PLAN §2.3 & v0.2 D1/D2):
    // When ONLY unsigned auxiliary domains (`proofs/`, `ledger/receipts/`, `ledger/stats-only.json`)
    // or the SVGs need refreshing in an existing P1 ledger (no proof-domain change and no 30-day heartbeat),
    // update ONLY auxiliary files & SVGs WITHOUT mutating or re-signing `head.json` (`signatureCalls === 0`)!
    if (
      isP1 &&
      hasHeadFile &&
      existingManifest !== null &&
      existingHeadEnvelope !== null &&
      existingLeavesFile !== null &&
      !proofDomainChanged &&
      !heartbeatTriggered &&
      (statsOnlyChanged || proofsChanged || receiptsChanged || refreshCards)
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

      const auxAnchorMeta = computeCardAnchorMeta({
        headSeq: prevHeadSeq,
        headProofs: headProofsMap,
        blockHeaders: blockHeadersMap,
      });
      const auxStagedFiles = renderCardFiles({
        ...cardInput,
        manifest: existingManifest,
        headMeta: existingHeadMeta,
        ...(auxAnchorMeta !== null ? { anchorMeta: auxAnchorMeta } : {}),
      });

      if (nextStatsOnly !== null && statsOnlyChanged) {
        auxStagedFiles.set('ledger/stats-only.json', serializeJson(nextStatsOnly));
      }

      for (const seq of dirtyHeadProofSeqs) {
        const otsBytes = headProofsMap.get(seq);
        if (otsBytes !== undefined) {
          auxStagedFiles.set(headProofPathForSeq(seq), otsBytes);
        }
      }
      for (const height of dirtyHeaderHeights) {
        const header = blockHeadersMap.get(height);
        if (header !== undefined) {
          auxStagedFiles.set(blockHeaderPathForHeight(height), serializeJson(header));
        }
      }
      for (const recordId of dirtyReceiptIds) {
        const receipt = receiptsMap.get(recordId);
        if (receipt !== undefined) {
          auxStagedFiles.set(receiptPathForId(recordId), serializeJson(receipt));
        }
      }

      let updatedAuxSnapshotBundle: SnapshotBundle | null = null;
      if (proofsChanged || receiptsChanged) {
        const sortedTombstonesAux = sortTombstones([...tombstonesMap.values()]);
        updatedAuxSnapshotBundle = buildSnapshotBundleV02({
          generatedAt: startedAtIso,
          head: existingHeadEnvelope,
          manifest: existingManifest,
          index: sortedProofIndex,
          leaves: existingLeavesFile,
          tombstones: sortedTombstonesAux,
          records: sortedRecords,
          headProofs: headProofsMap,
          blockHeaders: blockHeadersMap,
          receipts: receiptsMap,
        });
        auxStagedFiles.set(
          'ledger/snapshot-bundle.json',
          serializeJson(updatedAuxSnapshotBundle),
        );
      }

      const auxRemoveIfAbsent: string[] = [];
      if (!auxStagedFiles.has('cards/featured-prs.md')) {
        auxRemoveIfAbsent.push('cards/featured-prs.md');
      }
      if (nextStatsOnly === null) {
        auxRemoveIfAbsent.push('ledger/stats-only.json');
      }
      const activeReceiptPaths = new Set(Array.from(receiptsMap.keys(), receiptPathForId));
      for (const oldReceiptPath of existingReceiptPaths) {
        if (!activeReceiptPaths.has(oldReceiptPath)) {
          auxRemoveIfAbsent.push(oldReceiptPath);
        }
      }

      const auxReasons: string[] = [];
      if (proofsChanged) {
        auxReasons.push('OTS proofs');
      }
      if (receiptsChanged) {
        auxReasons.push('origin receipts');
      }
      if (statsOnlyChanged) {
        auxReasons.push('unsigned stats-only');
      }
      const auxCommitMsg =
        auxReasons.length > 0
          ? `chore(gitreceipt): update ${auxReasons.join(' + ')} (${startedAtIso.slice(0, 10)})`
          : `chore(gitreceipt): refresh cards (${startedAtIso.slice(0, 10)})`;

      const auxCommitResult = await workspace.commitAndPush({
        files: auxStagedFiles,
        managedRemoveIfAbsent: auxRemoveIfAbsent,
        commitMessage: auxCommitMsg,
        commitDateIso: startedAtIso,
        beforeApply: async (): Promise<void> => {
          validateStagedAuxiliaryProofsAndReceipts({
            currentHeadSeq: prevHeadSeq,
            currentHeadDigest: prevHeadDigest,
            headProofs: headProofsMap,
            blockHeaders: blockHeadersMap,
            receipts: receiptsMap,
            recordsMap,
          });

          const dirReport = await verifyLedgerDirectory(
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

          if (updatedAuxSnapshotBundle !== null) {
            const bundleReport = await verifySnapshotBundle(
              updatedAuxSnapshotBundle,
              verifyOpts ?? undefined,
            );
            if (
              bundleReport.overallGrade === 'invalid' ||
              bundleReport.ledger.headStatus !== 'consistent' ||
              bundleReport.ledger.verifiedRecordCount !== sortedProofIndex.length
            ) {
              throw new Error(
                formatPrePushVerificationError({
                  targetLabel: 'snapshot-bundle.json (auxiliary update)',
                  report: bundleReport,
                  expectedRecordCount: sortedProofIndex.length,
                  headEnvelope: existingHeadEnvelope,
                  verifyOpts,
                }),
              );
            }
          }
        },
      });

      await maybeSyncReadmeFeaturedLinks({
        enabled: config.inputs.syncReadmeFeatured,
        dryRun: options.dryRun === true,
        client,
        repository: config.repository,
        featuredPrs: selectedFeaturedPrs,
        locale: config.inputs.locale,
        warnings: runWarnings,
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
        proofsChanged,
        receiptsChanged,
        otsStampedHeadSeq,
        otsUpgradedHeadSeqs,
        receiptsAdded,
        retainedUnverifiedCount: sortedRetainedEntries.length,
        appliedPendingTombstones,
        totalRecords: sortedProofIndex.length,
        shownRecords: appliedFilters.shownCount,
        warnings: runWarnings,
        reason: auxCommitResult.committed ? 'committed' : 'no_changes',
      };
    }

    // Step 11: Build & strictly validate Manifest, ProofIndex, Records, Tombstones, Leaves, Head, OTS Stamp, Snapshot.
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
        ...(config.inputs.year !== null ? { year: config.inputs.year } : {}),
        ...(config.inputs.orgs.length > 0 ? { orgs: [...config.inputs.orgs] } : {}),
        ...(config.inputs.languages.length > 0 ? { languages: [...config.inputs.languages] } : {}),
        ...(config.inputs.featuredPrs > 0 || config.inputs.theme === 'portfolio'
          ? { featuredPrs: config.inputs.featuredPrs }
          : {}),
        ...(config.inputs.pinPrs.length > 0 ? { pinnedPrs: [...config.inputs.pinPrs] } : {}),
        ...(config.inputs.accent !== null ? { accent: config.inputs.accent } : {}),
        ...(config.inputs.customTitle !== null ? { customTitle: config.inputs.customTitle } : {}),
      },
      policyVersion: DEFAULT_POLICY_VERSION,
    });

    ProofIndexSchema.parse(sortedProofIndex);
    if (nextStatsOnly !== null) {
      StatsOnlyLedgerSchema.parse(nextStatsOnly);
    }

    const sortedTombstones = sortTombstones([...tombstonesMap.values()]);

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

      // Submit newly signed headDigest to >=2 public OpenTimestamps calendars (D1, non-fatal).
      if (enableOts) {
        const stampRes = await stampHeadDigest({
          headDigest: nextHeadDigest,
          ...(options.otsCalendars !== undefined ? { calendars: options.otsCalendars } : {}),
          ...(options.otsFetchFn !== undefined ? { fetchFn: options.otsFetchFn } : {}),
          ...(options.otsTimeoutMs !== undefined ? { timeoutMs: options.otsTimeoutMs } : {}),
        });
        runWarnings.push(...stampRes.warnings);
        if (stampRes.ok && stampRes.otsBytes !== null) {
          headProofsMap.set(nextHeadSeq, stampRes.otsBytes);
          dirtyHeadProofSeqs.add(nextHeadSeq);
          otsStampedHeadSeq = nextHeadSeq;
          proofsChanged = true;
        }
      }

      // Deterministic offline snapshot bundle v0.2 (signed proof domain + optional proofs/receipts).
      snapshotBundle = buildSnapshotBundleV02({
        generatedAt: startedAtIso,
        head: nextHeadEnvelope,
        manifest,
        index: sortedProofIndex,
        leaves: leavesFile,
        tombstones: sortedTombstones,
        records: sortedRecords,
        headProofs: headProofsMap,
        blockHeaders: blockHeadersMap,
        receipts: receiptsMap,
      });
    }

    // Step 12: Render & safety-validate dual light/dark SVGs BEFORE touching git branch.
    const headMeta =
      nextHeadSeq !== null && nextHeadDigest !== null
        ? {
            headSeq: nextHeadSeq,
            headDigestPrefix: nextHeadDigest.slice(0, 8),
          }
        : null;

    const cardAnchorMeta = computeCardAnchorMeta({
      headSeq: nextHeadSeq,
      headProofs: headProofsMap,
      blockHeaders: blockHeadersMap,
    });
    const stagedFiles = renderCardFiles({
      ...cardInput,
      manifest,
      headMeta,
      ...(cardAnchorMeta !== null ? { anchorMeta: cardAnchorMeta } : {}),
    });

    // Step 13: Assemble staged file map (signed proof domain + unsigned auxiliary domains + SVGs).
    stagedFiles.set('ledger/manifest.json', serializeJson(manifest));
    stagedFiles.set('ledger/index.json', serializeJson(sortedProofIndex));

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

      for (const [seq, otsBytes] of headProofsMap) {
        stagedFiles.set(headProofPathForSeq(seq), otsBytes);
      }
      for (const [height, header] of blockHeadersMap) {
        stagedFiles.set(blockHeaderPathForHeight(height), serializeJson(header));
      }
      for (const [recordId, receipt] of receiptsMap) {
        stagedFiles.set(receiptPathForId(recordId), serializeJson(receipt));
      }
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

    // Remove any obsolete managed files (e.g. retracted records & receipts, unverified P0 records, stale featured-prs.md).
    const managedRemoveIfAbsent: string[] = [];
    if (!stagedFiles.has('cards/featured-prs.md')) {
      managedRemoveIfAbsent.push('cards/featured-prs.md');
    }
    for (const oldRecordPath of existingRecordPaths) {
      if (!stagedFiles.has(oldRecordPath)) {
        managedRemoveIfAbsent.push(oldRecordPath);
      }
    }
    for (const oldReceiptPath of existingReceiptPaths) {
      if (!stagedFiles.has(oldReceiptPath)) {
        managedRemoveIfAbsent.push(oldReceiptPath);
      }
    }
    for (const tombstonedId of tombstonesMap.keys()) {
      managedRemoveIfAbsent.push(recordPathForId(tombstonedId));
      managedRemoveIfAbsent.push(receiptPathForId(tombstonedId));
    }
    if (nextStatsOnly === null) {
      managedRemoveIfAbsent.push('ledger/stats-only.json');
    }
    if (retainedUnverifiedLedger === null) {
      managedRemoveIfAbsent.push('ledger/retained-unverified.json');
    }

    // Pre-push self-verification (Addendum IV §2 & v0.2 D1/D2):
    // Verify staged ledger directory, `snapshot-bundle.json`, `.ots` proofs, Bitcoin headers,
    // and receipt SHA-1 bindings BEFORE mutating workDir or pushing!
    const beforeApply =
      isP1 && snapshotBundle !== null
        ? async (stagingDir: string): Promise<void> => {
            validateStagedAuxiliaryProofsAndReceipts({
              currentHeadSeq: nextHeadSeq,
              currentHeadDigest: nextHeadDigest,
              headProofs: headProofsMap,
              blockHeaders: blockHeadersMap,
              receipts: receiptsMap,
              recordsMap,
            });

            const dirReport = await verifyLedgerDirectory(
              stagingDir,
              verifyOpts ?? undefined,
            );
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

            const bundleReport = await verifySnapshotBundle(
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

    const commitResult = await workspace.commitAndPush({
      files: stagedFiles,
      managedRemoveIfAbsent,
      commitMessage,
      commitDateIso: startedAtIso,
      ...(beforeApply !== undefined ? { beforeApply } : {}),
    });

    await maybeSyncReadmeFeaturedLinks({
      enabled: config.inputs.syncReadmeFeatured,
      dryRun: options.dryRun === true,
      client,
      repository: config.repository,
      featuredPrs: selectedFeaturedPrs,
      locale: config.inputs.locale,
      warnings: runWarnings,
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
      proofsChanged,
      receiptsChanged,
      otsStampedHeadSeq,
      otsUpgradedHeadSeqs,
      receiptsAdded,
      retainedUnverifiedCount: sortedRetainedEntries.length,
      appliedPendingTombstones,
      totalRecords: sortedProofIndex.length,
      shownRecords: appliedFilters.shownCount,
      warnings: runWarnings,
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
