import {
  OriginReceiptFileSchema,
  SCHEMA_URIS,
  compareCodeUnits,
  verifyGitCommitSha1Binding,
  type AlgorithmPolicy,
  type OriginReceiptFile,
  type RecordEnvelope,
} from '@gitreceipt/protocol';
import { verifyOriginReceipt } from '@gitreceipt/verifier-node';

import { rotatingBatch } from './rotation.js';
import type { GitHubClient } from './github-client.js';
import { checkCollectionBudget, type CollectionBudget } from './github-graphql.js';

export const DEFAULT_MAX_RECEIPTS_PER_RUN = 50 as const;
export const DEFAULT_MIN_RECEIPT_RATE_LIMIT_REMAINING = 100 as const;

export interface CollectOriginReceiptsParams {
  readonly client: GitHubClient;
  readonly records: readonly RecordEnvelope[];
  readonly existingReceipts: ReadonlyMap<string, OriginReceiptFile>;
  readonly budget: CollectionBudget;
  readonly policy?: AlgorithmPolicy;
  readonly maxPerRun?: number;
  readonly minRateLimitRemaining?: number;
}

export interface CollectOriginReceiptsResult {
  readonly newReceipts: ReadonlyMap<string, OriginReceiptFile>;
  readonly addedCount: number;
  readonly skippedDueToBudget: number;
  readonly warnings: readonly string[];
}

interface RawGitCommitResponse {
  readonly sha?: unknown;
  readonly verification?: {
    readonly verified?: unknown;
    readonly reason?: unknown;
    readonly signature?: unknown;
    readonly payload?: unknown;
  } | null;
}

function splitRepoFullName(repoFullName: string): { owner: string; repo: string } | null {
  const parts = repoFullName.split('/');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return null;
  }
  return { owner: parts[0], repo: parts[1] };
}

function gcd(a: number, b: number): number {
  while (b !== 0) [a, b] = [b, a % b];
  return a;
}

/**
 * Collect GitHub `web-flow` GPG commit signatures (`GET /repos/{owner}/{repo}/git/commits/{sha}`)
 * into self-authenticating `OriginReceiptFile` objects (D2).
 *
 * Hard invariants:
 * - Stored strictly OUTSIDE `record.statement` / `leafDigest` so adding receipts later never
 *   alters Merkle leaves or triggers `head.json` re-signing.
 * - Rate-limit aware & gradual backfill: caps requests per run (`maxPerRun`, default 50) and
 *   stops gracefully whenever soft timeout or `core` `x-ratelimit-remaining <= minRateLimitRemaining`.
 * - Self-verifies Git commit SHA-1 binding via `verifyGitCommitSha1Binding` BEFORE accepting
 *   any receipt so malformed or mismatched API responses are never persisted.
 * - Non-fatal: 404/410/451/422, absent signature, 429/5xx, or network errors never abort
 *   the collector run.
 */
export async function collectOriginReceipts(
  params: CollectOriginReceiptsParams,
): Promise<CollectOriginReceiptsResult> {
  const { client, records, existingReceipts, budget } = params;
  const maxPerRun = params.maxPerRun ?? DEFAULT_MAX_RECEIPTS_PER_RUN;
  const minRateLimit =
    params.minRateLimitRemaining ??
    Math.max(budget.minRateLimitRemaining, DEFAULT_MIN_RECEIPT_RATE_LIMIT_REMAINING);

  const newReceipts = new Map<string, OriginReceiptFile>();
  const warnings: string[] = [];
  let skippedDueToBudget = 0;

  // Deterministic traversal order so gradual backfill makes predictable progress across runs.
  const candidates = [...records]
    .filter((record) => {
      if (existingReceipts.has(record.recordId)) {
        return false;
      }
      if (record.statement === null) {
        return false;
      }
      return record.statement.predicate.pullRequest.mergeCommitSha !== null;
    })
    .sort((a, b) => compareCodeUnits(a.recordId, b.recordId));

  // Move by nearly one full budget per day. A stride coprime to the list
  // length lets every record go first, even if the API cuts us off after one.
  const count = candidates.length;
  let stride = count > maxPerRun ? Math.floor(maxPerRun) : 1;
  while (stride > 1 && gcd(stride, count) !== 1) stride--;
  const start = count > 1 ? (rotatingBatch(budget.startedAtMs, count) * stride) % count : 0;
  let fetchedThisRun = 0;

  for (let i = 0; i < candidates.length; i += 1) {
    const record = candidates[(start + i) % candidates.length]!;
    if (fetchedThisRun >= maxPerRun) {
      skippedDueToBudget += candidates.length - i;
      break;
    }

    const receiptBudget: CollectionBudget = {
      ...budget,
      minRateLimitRemaining: minRateLimit,
    };
    const budgetHit = checkCollectionBudget(client, receiptBudget, 'core');
    if (budgetHit !== null) {
      skippedDueToBudget += candidates.length - i;
      warnings.push(`ORIGIN_RECEIPT_BACKFILL_PAUSED:${budgetHit}:remaining=${candidates.length - i}`);
      break;
    }

    const statement = record.statement;
    if (statement === null) {
      continue;
    }
    const commitSha = statement.predicate.pullRequest.mergeCommitSha;
    if (commitSha === null) {
      continue;
    }

    const repoName =
      record.latestObservation.lastKnownRepoFullName ||
      statement.predicate.repository.fullNameAtCapture;
    const split = splitRepoFullName(repoName);
    if (split === null) {
      warnings.push(`ORIGIN_RECEIPT_INVALID_REPO:${record.recordId}:${repoName}`);
      continue;
    }

    const endpoint = `/repos/${encodeURIComponent(split.owner)}/${encodeURIComponent(split.repo)}/git/commits/${encodeURIComponent(commitSha)}`;
    fetchedThisRun += 1;

    let response: Response;
    try {
      response = await client.requestRaw(endpoint, {
        method: 'GET',
        accept: 'application/vnd.github+json',
        maxRetries: 1,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      warnings.push(`ORIGIN_RECEIPT_NETWORK_ERROR:${record.recordId}:${msg}`);
      continue;
    }

    if (
      response.status === 404 ||
      response.status === 410 ||
      response.status === 422 ||
      response.status === 451
    ) {
      try {
        await response.body?.cancel();
      } catch {
        // Ignore cancel errors.
      }
      continue;
    }

    if (response.status === 429 || response.status >= 500) {
      try {
        await response.body?.cancel();
      } catch {
        // Ignore cancel errors.
      }
      warnings.push(`ORIGIN_RECEIPT_TRANSIENT_HTTP_${response.status}:${record.recordId}`);
      // Pause remaining receipt fetches this run to preserve API quota.
      skippedDueToBudget += candidates.length - i - 1;
      break;
    }

    if (!response.ok) {
      try {
        await response.body?.cancel();
      } catch {
        // Ignore cancel errors.
      }
      warnings.push(`ORIGIN_RECEIPT_HTTP_${response.status}:${record.recordId}`);
      continue;
    }

    let body: RawGitCommitResponse;
    try {
      body = (await response.json()) as RawGitCommitResponse;
    } catch {
      warnings.push(`ORIGIN_RECEIPT_INVALID_JSON:${record.recordId}`);
      continue;
    }

    const verification = body.verification;
    if (
      verification === null ||
      verification === undefined ||
      typeof verification.signature !== 'string' ||
      verification.signature.length === 0 ||
      typeof verification.payload !== 'string' ||
      verification.payload.length === 0
    ) {
      // Unsigned commit (normal for local CLI merges): absent receipt never invalidates a record.
      continue;
    }

    const normalizedCommitSha = commitSha.toLowerCase();
    const binding = verifyGitCommitSha1Binding({
      payload: verification.payload,
      signature: verification.signature,
      expectedCommitSha: normalizedCommitSha,
    });
    if (!binding.valid) {
      warnings.push(
        `ORIGIN_RECEIPT_SHA1_BINDING_FAILED:${record.recordId}:${binding.reason ?? 'mismatch'}`,
      );
      continue;
    }

    const receipt = OriginReceiptFileSchema.parse({
      schema: SCHEMA_URIS.originReceipt,
      recordId: record.recordId,
      commitSha: normalizedCommitSha,
      payload: verification.payload,
      signature: verification.signature,
    });

    // Cryptographically verify against the bundled GitHub `web-flow` GPG keyring before saving.
    // Personal GPG / SSH keys return `unknown_web_flow_key` / `invalid_pgp_signature` and are
    // cleanly skipped so only genuine GitHub-origin receipts are stored in `ledger/receipts/`.
    const pgpCheck = await verifyOriginReceipt({
      receipt,
      recordId: record.recordId,
      expectedMergeCommitSha: normalizedCommitSha,
      ...(params.policy !== undefined ? { policy: params.policy } : {}),
    });
    if (pgpCheck.dimension.status !== 'verified') {
      const reason = pgpCheck.dimension.reason ?? 'unverified';
      if (reason !== 'unknown_web_flow_key' && reason !== 'invalid_pgp_signature') {
        warnings.push(`ORIGIN_RECEIPT_PGP_VERIFY_FAILED:${record.recordId}:${reason}`);
      }
      continue;
    }

    newReceipts.set(record.recordId, receipt);
  }

  return {
    newReceipts,
    addedCount: newReceipts.size,
    skippedDueToBudget,
    warnings,
  };
}
