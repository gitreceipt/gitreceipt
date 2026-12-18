import {
  UPSTREAM_PROBE_BATCH_SIZE,
  compareCodeUnits,
  type LatestObservation,
  type ProofIndexEntry,
  type RecordEnvelope,
  type UpstreamDetail,
  type UpstreamStatus,
} from '@gitreceipt/protocol';

import type { GitHubClient } from './github-client.js';

const MS_PER_DAY = 86_400_000;

export const PROBE_UPSTREAM_NODES_QUERY = /* GraphQL */ `
  query ProbeUpstreamPullRequests($ids: [ID!]!) {
    nodes(ids: $ids) {
      __typename
      ... on PullRequest {
        id
        repository {
          id
          databaseId
          nameWithOwner
          isPrivate
          isArchived
        }
      }
    }
  }
`;

interface RawProbeNode {
  readonly __typename?: string;
  readonly id?: string | null;
  readonly repository?: {
    readonly id?: string | null;
    readonly databaseId?: number | null;
    readonly nameWithOwner?: string | null;
    readonly isPrivate?: boolean | null;
    readonly isArchived?: boolean | null;
  } | null;
}

interface RawProbeResponse {
  readonly nodes: readonly (RawProbeNode | null)[];
}

export interface UpstreamProbeBatchSelection {
  readonly batchIndex: number;
  readonly totalBatches: number;
  readonly batch: readonly ProofIndexEntry[];
}

export interface UpstreamProbeChange {
  readonly recordId: string;
  readonly previousObservation: LatestObservation;
  readonly nextObservation: LatestObservation;
}

export interface UpstreamProbeResult {
  readonly batchIndex: number;
  readonly totalBatches: number;
  readonly probedCount: number;
  readonly changes: readonly UpstreamProbeChange[];
  readonly updatedRecords: ReadonlyMap<string, RecordEnvelope>;
  readonly updatedIndexEntries: ReadonlyMap<string, ProofIndexEntry>;
}

/**
 * Stateless UTC-day-modulo batch selector (RFC §9.5 & IMPLEMENTATION_PLAN §5.1.3):
 * Sorts proof index entries by `recordId` (`compareCodeUnits`), chunks into `batchSize` (50),
 * and selects `Math.floor(nowMs / 86400000) % totalBatches`.
 */
export function selectUpstreamProbeBatch(
  index: readonly ProofIndexEntry[],
  nowMs: number,
  batchSize: number = UPSTREAM_PROBE_BATCH_SIZE,
): UpstreamProbeBatchSelection {
  if (!Number.isInteger(batchSize) || batchSize <= 0) {
    throw new Error(`Invalid probe batchSize: ${batchSize}`);
  }
  if (index.length === 0) {
    return {
      batchIndex: 0,
      totalBatches: 0,
      batch: [],
    };
  }

  const sorted = [...index].sort((a, b) => compareCodeUnits(a.recordId, b.recordId));
  const totalBatches = Math.ceil(sorted.length / batchSize);
  const utcDay = Math.floor(nowMs / MS_PER_DAY);
  const batchIndex = ((utcDay % totalBatches) + totalBatches) % totalBatches;
  const start = batchIndex * batchSize;

  return {
    batchIndex,
    totalBatches,
    batch: sorted.slice(start, start + batchSize),
  };
}

interface RepoRestClassification {
  readonly upstreamStatus: UpstreamStatus;
  readonly upstreamDetail: UpstreamDetail;
  readonly repoFullName: string;
}

async function classifyUnavailableViaRest(
  client: GitHubClient,
  repoFullName: string,
  nodeWasNull: boolean,
): Promise<RepoRestClassification> {
  const parts = repoFullName.split('/');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return {
      upstreamStatus: 'unknown',
      upstreamDetail: 'api_error',
      repoFullName,
    };
  }

  const endpoint = `/repos/${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1])}`;
  let response: Response;
  try {
    response = await client.requestRaw(endpoint, {
      method: 'GET',
      accept: 'application/vnd.github+json',
    });
  } catch {
    return {
      upstreamStatus: 'unknown',
      upstreamDetail: 'api_error',
      repoFullName,
    };
  }

  if (response.status === 404) {
    try {
      await response.body?.cancel();
    } catch {
      // Ignore cancel errors.
    }
    return {
      upstreamStatus: 'gone',
      upstreamDetail: 'private_or_deleted',
      repoFullName,
    };
  }

  if (response.status === 451) {
    try {
      await response.body?.cancel();
    } catch {
      // Ignore cancel errors.
    }
    return {
      upstreamStatus: 'gone',
      upstreamDetail: 'dmca_blocked',
      repoFullName,
    };
  }

  if (response.status === 429 || response.status >= 500) {
    try {
      await response.body?.cancel();
    } catch {
      // Ignore cancel errors.
    }
    return {
      upstreamStatus: 'unknown',
      upstreamDetail: 'api_error',
      repoFullName,
    };
  }

  if (response.status === 200) {
    interface RestRepoBody {
      readonly full_name?: unknown;
      readonly private?: unknown;
      readonly archived?: unknown;
    }
    let body: RestRepoBody;
    try {
      body = (await response.json()) as RestRepoBody;
    } catch {
      return {
        upstreamStatus: 'unknown',
        upstreamDetail: 'api_error',
        repoFullName,
      };
    }

    const latestName =
      typeof body.full_name === 'string' && body.full_name.trim().length > 0
        ? body.full_name.trim()
        : repoFullName;

    if (body.private === true) {
      return {
        upstreamStatus: 'gone',
        upstreamDetail: 'private_or_deleted',
        repoFullName: latestName,
      };
    }

    if (nodeWasNull) {
      return {
        upstreamStatus: 'gone',
        upstreamDetail: 'private_or_deleted',
        repoFullName: latestName,
      };
    }

    if (body.archived === true) {
      return {
        upstreamStatus: 'archived',
        upstreamDetail: 'archived',
        repoFullName: latestName,
      };
    }

    return {
      upstreamStatus: 'alive',
      upstreamDetail: 'ok',
      repoFullName: latestName,
    };
  }

  // Unexpected non-200/404/451/5xx (e.g. 403 rate limit or transient auth issue) -> never flip to gone.
  try {
    await response.body?.cancel();
  } catch {
    // Ignore cancel errors.
  }
  return {
    upstreamStatus: 'unknown',
    upstreamDetail: 'api_error',
    repoFullName,
  };
}

/**
 * Probe the deterministic UTC-day-modulo batch of up to 50 PR records via GraphQL `nodes(ids)`.
 *
 * Rules (IMPLEMENTATION_PLAN §1.3 & §5.1.3, RFC §9.5 & §10.10):
 * - Partial GraphQL `NOT_FOUND` / `FORBIDDEN` errors on `path[0] === 'nodes'` are accepted.
 * - For `null` or `isPrivate === true` nodes, calls lightweight REST `GET /repos/{owner}/{repo}`
 *   to distinguish `404 -> gone/private_or_deleted`, `451 -> gone/dmca_blocked`, and
 *   `5xx -> unknown/api_error` (never flips to `gone` on 5xx).
 * - Archived repos -> `archived/archived`.
 * - Renamed repos -> `alive/ok` (or `archived/archived`) with updated `lastKnownRepoFullName`.
 * - Zero-noise writeback: only marks a record changed (and updates `checkedAt`) when
 *   `upstreamStatus`, `upstreamDetail`, or `lastKnownRepoFullName` actually changed.
 */
export async function probeUpstreamBatch(params: {
  readonly client: GitHubClient;
  readonly index: readonly ProofIndexEntry[];
  readonly records: ReadonlyMap<string, RecordEnvelope>;
  readonly nowMs: number;
  readonly nowIso: string;
  readonly batchSize?: number;
}): Promise<UpstreamProbeResult> {
  const { client, index, records, nowMs, nowIso } = params;
  const selection = selectUpstreamProbeBatch(index, nowMs, params.batchSize);

  const updatedRecords = new Map<string, RecordEnvelope>();
  const updatedIndexEntries = new Map<string, ProofIndexEntry>();
  const changes: UpstreamProbeChange[] = [];

  if (selection.batch.length === 0) {
    return {
      batchIndex: selection.batchIndex,
      totalBatches: selection.totalBatches,
      probedCount: 0,
      changes,
      updatedRecords,
      updatedIndexEntries,
    };
  }

  const ids = selection.batch.map((entry) => entry.recordId);
  const response = await client.graphql<RawProbeResponse>(PROBE_UPSTREAM_NODES_QUERY, {
    ids,
  });

  if (!Array.isArray(response.nodes) || response.nodes.length !== ids.length) {
    throw new Error(
      `Upstream probe nodes(ids) returned ${Array.isArray(response.nodes) ? response.nodes.length : 'non-array'} entries, expected ${ids.length}`,
    );
  }

  for (let i = 0; i < selection.batch.length; i += 1) {
    const entry = selection.batch[i];
    if (entry === undefined) {
      continue;
    }
    const record = records.get(entry.recordId);
    const prevObservation: LatestObservation = record?.latestObservation ?? {
      checkedAt: entry.mergedAt,
      upstreamStatus: entry.upstreamStatus,
      upstreamDetail: entry.upstreamDetail,
      goneDetectedAt: null,
      lastKnownRepoFullName: entry.repoFullName,
    };

    const node = response.nodes[i] ?? null;

    let nextStatus: UpstreamStatus;
    let nextDetail: UpstreamDetail;
    let nextRepoFullName: string;

    if (
      node !== null &&
      node.__typename === 'PullRequest' &&
      node.repository !== null &&
      node.repository !== undefined &&
      node.repository.isPrivate === false
    ) {
      const repoName =
        typeof node.repository.nameWithOwner === 'string' &&
        node.repository.nameWithOwner.trim().length > 0
          ? node.repository.nameWithOwner.trim()
          : prevObservation.lastKnownRepoFullName;

      nextRepoFullName = repoName;
      if (node.repository.isArchived === true) {
        nextStatus = 'archived';
        nextDetail = 'archived';
      } else {
        nextStatus = 'alive';
        nextDetail = 'ok';
      }
    } else {
      const fallbackName = prevObservation.lastKnownRepoFullName || entry.repoFullName;
      const classified = await classifyUnavailableViaRest(
        client,
        fallbackName,
        node === null,
      );
      nextStatus = classified.upstreamStatus;
      nextDetail = classified.upstreamDetail;
      nextRepoFullName = classified.repoFullName;
    }

    // Zero-noise writeback: only update when status, detail, or repo full name actually changed.
    const changed =
      nextStatus !== prevObservation.upstreamStatus ||
      nextDetail !== prevObservation.upstreamDetail ||
      nextRepoFullName !== prevObservation.lastKnownRepoFullName;

    if (!changed) {
      continue;
    }

    let nextGoneDetectedAt: string | null;
    if (nextStatus === 'gone') {
      nextGoneDetectedAt = prevObservation.goneDetectedAt ?? nowIso;
    } else if (nextStatus === 'unknown') {
      // Preserve previous goneDetectedAt on transient api_error without fabricating a gone timestamp.
      nextGoneDetectedAt = prevObservation.goneDetectedAt;
    } else {
      nextGoneDetectedAt = null;
    }

    const nextObservation: LatestObservation = {
      checkedAt: nowIso,
      upstreamStatus: nextStatus,
      upstreamDetail: nextDetail,
      goneDetectedAt: nextGoneDetectedAt,
      lastKnownRepoFullName: nextRepoFullName,
    };

    changes.push({
      recordId: entry.recordId,
      previousObservation: prevObservation,
      nextObservation,
    });

    if (record !== undefined) {
      updatedRecords.set(entry.recordId, {
        ...record,
        latestObservation: nextObservation,
      });
    }

    updatedIndexEntries.set(entry.recordId, {
      ...entry,
      repoFullName: nextRepoFullName,
      upstreamStatus: nextStatus,
      upstreamDetail: nextDetail,
    });
  }

  return {
    batchIndex: selection.batchIndex,
    totalBatches: selection.totalBatches,
    probedCount: selection.batch.length,
    changes,
    updatedRecords,
    updatedIndexEntries,
  };
}
