import {
  GITHUB_API_ORIGIN,
  IN_TOTO_STATEMENT_TYPE,
  SCHEMA_URIS,
  type ProofIndexEntry,
  type RecordEnvelope,
} from '@gitreceipt/protocol';
import { describe, expect, it } from 'vitest';

import { GitHubClient } from './github-client.js';
import { probeUpstreamBatch, selectUpstreamProbeBatch } from './upstream-probe.js';

function makeFixture(
  recordId: string,
  repoFullName: string,
  checkedAt = '2026-01-01T00:00:00Z',
): { entry: ProofIndexEntry; record: RecordEnvelope } {
  const entry: ProofIndexEntry = {
    recordId,
    repoFullName,
    repoId: 100 + recordId.length,
    repoCreatedAt: '2020-01-01T00:00:00Z',
    isFork: false,
    starsAtCapture: 500,
    primaryLanguage: 'TypeScript',
    prNumber: 1,
    title: `PR ${recordId}`,
    state: 'MERGED',
    createdAt: '2025-05-01T00:00:00Z',
    mergedAt: '2025-05-02T00:00:00Z',
    additions: 10,
    deletions: 2,
    authorAssociation: 'CONTRIBUTOR',
    selfMerged: false,
    attested: false,
    anchorStatus: 'none',
    bitcoinBlockHeight: null,
    hasWebFlowReceipt: false,
    upstreamStatus: 'alive',
    upstreamDetail: 'ok',
    recordPath: `ledger/records/${recordId}.json`,
  };

  const record: RecordEnvelope = {
    schema: SCHEMA_URIS.envelope,
    recordId,
    revision: 1,
    canonicalization: 'rfc8785',
    statement: {
      _type: IN_TOTO_STATEMENT_TYPE,
      subject: [
        {
          name: `github:pr:${recordId}`,
          digest: { gitCommit: '1'.repeat(40) },
        },
      ],
      predicateType: SCHEMA_URIS.githubPrPredicate,
      predicate: {
        capturedAt: checkedAt,
        captureMode: 'backfill',
        collector: {
          workflowRef: 'gitreceipt/gitreceipt/.github/workflows/sync.yml@dev',
          workflowSha: null,
          apiOrigin: GITHUB_API_ORIGIN,
        },
        contributor: {
          platform: 'github',
          userId: 1001,
          loginAtCapture: 'alice',
          accountType: 'User',
        },
        repository: {
          repoId: entry.repoId,
          nodeId: `R_${recordId}`,
          fullNameAtCapture: repoFullName,
          ownerId: 9001,
          ownerType: 'Organization',
          isExternal: true,
          isFork: false,
          createdAt: entry.repoCreatedAt,
          starsAtCapture: 500,
          primaryLanguage: 'TypeScript',
          licenseSpdx: 'MIT',
        },
        pullRequest: {
          nodeId: recordId,
          number: 1,
          title: entry.title,
          state: 'MERGED',
          createdAt: entry.createdAt,
          mergedAt: entry.mergedAt,
          closedAt: entry.mergedAt,
          baseRefName: 'main',
          headCommitSha: '1'.repeat(40),
          mergeCommitSha: '1'.repeat(40),
          gitObjects: null,
          mergedBy: null,
          authorAssociation: 'CONTRIBUTOR',
          additions: 10,
          deletions: 2,
          changedFiles: 1,
          diffStatus: 'unavailable',
          diffSizeBytes: null,
        },
        privateArchive: null,
      },
    },
    bundle: null,
    extraSignatures: [],
    temporalAnchors: [],
    latestObservation: {
      checkedAt,
      upstreamStatus: 'alive',
      upstreamDetail: 'ok',
      goneDetectedAt: null,
      lastKnownRepoFullName: repoFullName,
    },
  };

  return { entry, record };
}

describe('upstream-probe', () => {
  it('selects deterministic UTC-day-modulo batches sorted by UTF-16 code units', () => {
    const entries = ['PR_z', 'PR_B', 'PR_a', 'PR_A', 'PR_1'].map(
      (id) => makeFixture(id, `org/${id}`).entry,
    );

    // Code-unit sort order: PR_1, PR_A, PR_B, PR_a, PR_z (uppercase before lowercase)
    const day0 = 0; // batch 0 -> [PR_1, PR_A]
    const day1 = 86_400_000; // batch 1 -> [PR_B, PR_a]
    const day2 = 2 * 86_400_000; // batch 2 -> [PR_z]
    const day3 = 3 * 86_400_000; // wraps back to batch 0

    const sel0 = selectUpstreamProbeBatch(entries, day0, 2);
    expect(sel0.totalBatches).toBe(3);
    expect(sel0.batchIndex).toBe(0);
    expect(sel0.batch.map((e) => e.recordId)).toEqual(['PR_1', 'PR_A']);

    const sel1 = selectUpstreamProbeBatch(entries, day1, 2);
    expect(sel1.batchIndex).toBe(1);
    expect(sel1.batch.map((e) => e.recordId)).toEqual(['PR_B', 'PR_a']);

    const sel2 = selectUpstreamProbeBatch(entries, day2, 2);
    expect(sel2.batchIndex).toBe(2);
    expect(sel2.batch.map((e) => e.recordId)).toEqual(['PR_z']);

    const sel3 = selectUpstreamProbeBatch(entries, day3, 2);
    expect(sel3.batchIndex).toBe(0);
    expect(sel3.batch.map((e) => e.recordId)).toEqual(['PR_1', 'PR_A']);
  });

  it('handles partial NOT_FOUND/FORBIDDEN GraphQL responses, classifies REST 404/451/5xx, archived, renamed, and enforces zero-noise writeback', async () => {
    const fixtures = [
      makeFixture('PR_1_UNCHANGED', 'org/unchanged', '2026-01-01T00:00:00Z'),
      makeFixture('PR_2_ARCHIVED', 'org/archived-repo', '2026-01-01T00:00:00Z'),
      makeFixture('PR_3_RENAMED', 'org/old-name', '2026-01-01T00:00:00Z'),
      makeFixture('PR_4_DELETED', 'org/deleted-repo', '2026-01-01T00:00:00Z'),
      makeFixture('PR_5_DMCA', 'org/dmca-repo', '2026-01-01T00:00:00Z'),
      makeFixture('PR_6_API500', 'org/flaky-repo', '2026-01-01T00:00:00Z'),
      makeFixture('PR_7_PRIVATE', 'org/now-private', '2026-01-01T00:00:00Z'),
    ];

    const index = fixtures.map((f) => f.entry);
    const records = new Map(fixtures.map((f) => [f.record.recordId, f.record]));

    const client = new GitHubClient({
      token: 'ghs_test',
      maxRetries: 0,
      sleepFn: async () => {},
      fetchFn: async (input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url === 'https://api.github.com/graphql') {
          return new Response(
            JSON.stringify({
              data: {
                nodes: [
                  {
                    __typename: 'PullRequest',
                    id: 'PR_1_UNCHANGED',
                    repository: {
                      id: 'R1',
                      databaseId: 1,
                      nameWithOwner: 'org/unchanged',
                      isPrivate: false,
                      isArchived: false,
                    },
                  },
                  {
                    __typename: 'PullRequest',
                    id: 'PR_2_ARCHIVED',
                    repository: {
                      id: 'R2',
                      databaseId: 2,
                      nameWithOwner: 'org/archived-repo',
                      isPrivate: false,
                      isArchived: true,
                    },
                  },
                  {
                    __typename: 'PullRequest',
                    id: 'PR_3_RENAMED',
                    repository: {
                      id: 'R3',
                      databaseId: 3,
                      nameWithOwner: 'new-org/new-name',
                      isPrivate: false,
                      isArchived: false,
                    },
                  },
                  null, // PR_4_DELETED
                  null, // PR_5_DMCA
                  null, // PR_6_API500
                  {
                    __typename: 'PullRequest',
                    id: 'PR_7_PRIVATE',
                    repository: {
                      id: 'R7',
                      databaseId: 7,
                      nameWithOwner: 'org/now-private',
                      isPrivate: true,
                      isArchived: false,
                    },
                  },
                ],
              },
              errors: [
                { type: 'NOT_FOUND', path: ['nodes', 3], message: 'Could not resolve' },
                { type: 'FORBIDDEN', path: ['nodes', 4], message: 'Unavailable due to DMCA' },
                { type: 'NOT_FOUND', path: ['nodes', 5], message: 'Could not resolve' },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }

        if (url === 'https://api.github.com/repos/org/deleted-repo') {
          return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
        }
        if (url === 'https://api.github.com/repos/org/dmca-repo') {
          return new Response(JSON.stringify({ message: 'Unavailable For Legal Reasons' }), {
            status: 451,
          });
        }
        if (url === 'https://api.github.com/repos/org/flaky-repo') {
          return new Response(JSON.stringify({ message: 'Internal Server Error' }), {
            status: 503,
          });
        }
        if (url === 'https://api.github.com/repos/org/now-private') {
          return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
        }
        return new Response('unexpected', { status: 500 });
      },
    });

    const nowIso = '2026-02-15T02:00:00Z';
    const result = await probeUpstreamBatch({
      client,
      index,
      records,
      nowMs: Date.parse(nowIso),
      nowIso,
      batchSize: 50,
    });

    expect(result.probedCount).toBe(7);

    // Zero-noise writeback: PR_1_UNCHANGED must NOT be marked changed or have checkedAt modified!
    expect(result.updatedRecords.has('PR_1_UNCHANGED')).toBe(false);
    expect(records.get('PR_1_UNCHANGED')?.latestObservation.checkedAt).toBe('2026-01-01T00:00:00Z');

    // Archived repo -> archived/archived
    expect(result.updatedRecords.get('PR_2_ARCHIVED')?.latestObservation).toEqual({
      checkedAt: nowIso,
      upstreamStatus: 'archived',
      upstreamDetail: 'archived',
      goneDetectedAt: null,
      lastKnownRepoFullName: 'org/archived-repo',
    });

    // Renamed repo -> alive/ok + updated lastKnownRepoFullName
    expect(result.updatedRecords.get('PR_3_RENAMED')?.latestObservation).toEqual({
      checkedAt: nowIso,
      upstreamStatus: 'alive',
      upstreamDetail: 'ok',
      goneDetectedAt: null,
      lastKnownRepoFullName: 'new-org/new-name',
    });
    expect(result.updatedIndexEntries.get('PR_3_RENAMED')?.repoFullName).toBe('new-org/new-name');

    // 404 -> gone/private_or_deleted
    expect(result.updatedRecords.get('PR_4_DELETED')?.latestObservation).toEqual({
      checkedAt: nowIso,
      upstreamStatus: 'gone',
      upstreamDetail: 'private_or_deleted',
      goneDetectedAt: nowIso,
      lastKnownRepoFullName: 'org/deleted-repo',
    });

    // 451 -> gone/dmca_blocked
    expect(result.updatedRecords.get('PR_5_DMCA')?.latestObservation).toEqual({
      checkedAt: nowIso,
      upstreamStatus: 'gone',
      upstreamDetail: 'dmca_blocked',
      goneDetectedAt: nowIso,
      lastKnownRepoFullName: 'org/dmca-repo',
    });

    // 5xx -> unknown/api_error (MUST NOT flip to gone!)
    expect(result.updatedRecords.get('PR_6_API500')?.latestObservation).toEqual({
      checkedAt: nowIso,
      upstreamStatus: 'unknown',
      upstreamDetail: 'api_error',
      goneDetectedAt: null,
      lastKnownRepoFullName: 'org/flaky-repo',
    });

    // isPrivate: true + REST 404 -> gone/private_or_deleted
    expect(result.updatedRecords.get('PR_7_PRIVATE')?.latestObservation).toEqual({
      checkedAt: nowIso,
      upstreamStatus: 'gone',
      upstreamDetail: 'private_or_deleted',
      goneDetectedAt: nowIso,
      lastKnownRepoFullName: 'org/now-private',
    });
  });

  it('produces zero changes when all probed records remain alive and unchanged', async () => {
    const f1 = makeFixture('PR_A', 'org/a', '2026-01-01T00:00:00Z');
    const client = new GitHubClient({
      token: 'ghs_test',
      sleepFn: async () => {},
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            data: {
              nodes: [
                {
                  __typename: 'PullRequest',
                  id: 'PR_A',
                  repository: {
                    id: 'RA',
                    databaseId: 1,
                    nameWithOwner: 'org/a',
                    isPrivate: false,
                    isArchived: false,
                  },
                },
              ],
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    });

    const result = await probeUpstreamBatch({
      client,
      index: [f1.entry],
      records: new Map([[f1.record.recordId, f1.record]]),
      nowMs: Date.parse('2026-02-01T00:00:00Z'),
      nowIso: '2026-02-01T00:00:00Z',
    });

    expect(result.probedCount).toBe(1);
    expect(result.changes).toHaveLength(0);
    expect(result.updatedRecords.size).toBe(0);
    expect(result.updatedIndexEntries.size).toBe(0);
  });
  it('covers every batch on stable daily and weekly schedules', () => {
    for (const total of [7, 14, 15]) {
      const entries = Array.from({ length: total }, (_, i) => makeFixture(String(i), 'org/r').entry);
      for (const interval of [1, 7]) {
        const visited = new Set(Array.from({ length: total * 2 }, (_, i) =>
          selectUpstreamProbeBatch(entries, Date.UTC(2026, 11, 21 + i * interval), 1).batchIndex));
        expect(visited.size).toBe(total);
      }
    }
  });
});
