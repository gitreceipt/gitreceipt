import { describe, expect, it } from 'vitest';

import { GitHubClient, type ResolvedContributorAccount } from './github-client.js';
import {
  collectBackfillMergedPullRequests,
  collectIncrementalMergedPullRequests,
  collectStatsOnlyPullRequests,
  computeIncrementalOverlapDate,
  normalizeExternalMergedPrNode,
} from './github-graphql.js';

const CONTRIBUTOR: ResolvedContributorAccount = {
  userId: 1001,
  login: 'alice',
  createdAt: '2025-03-10T00:00:00Z',
  accountType: 'User',
};

function makeRawPr(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    __typename: 'PullRequest',
    id: 'PR_kwDODefault1',
    number: 10,
    title: 'feat: improve parser',
    state: 'MERGED',
    createdAt: '2025-06-01T10:00:00Z',
    mergedAt: '2025-06-02T12:00:00Z',
    closedAt: '2025-06-02T12:00:00Z',
    baseRefName: 'main',
    headRefOid: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    additions: 50,
    deletions: 12,
    changedFiles: 3,
    authorAssociation: 'CONTRIBUTOR',
    author: {
      __typename: 'User',
      login: 'alice',
      databaseId: 1001,
    },
    mergedBy: {
      __typename: 'User',
      login: 'maintainer',
      databaseId: 2002,
    },
    mergeCommit: {
      oid: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      tree: { oid: 'cccccccccccccccccccccccccccccccccccccccc' },
      parents: {
        nodes: [
          { oid: 'dddddddddddddddddddddddddddddddddddddddd' },
          { oid: 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee' },
        ],
      },
    },
    repository: {
      databaseId: 50001,
      id: 'R_kgDOExt1',
      nameWithOwner: 'ext-org/cool-lib',
      createdAt: '2020-01-01T00:00:00Z',
      isPrivate: false,
      isFork: false,
      isArchived: false,
      stargazerCount: 1500,
      primaryLanguage: { name: 'TypeScript' },
      licenseInfo: { spdxId: 'MIT' },
      owner: {
        __typename: 'Organization',
        databaseId: 9001,
        login: 'ext-org',
      },
    },
    ...overrides,
  };
}

function graphqlResponse(
  search: {
    issueCount: number;
    hasNextPage?: boolean;
    endCursor?: string | null;
    nodes: unknown[];
  },
  headers: Record<string, string> = {},
): Response {
  return new Response(
    JSON.stringify({
      data: {
        search: {
          issueCount: search.issueCount,
          pageInfo: {
            hasNextPage: search.hasNextPage ?? false,
            endCursor: search.endCursor ?? null,
          },
          nodes: search.nodes,
        },
      },
    }),
    { status: 200, headers: { 'content-type': 'application/json', ...headers } },
  );
}

describe('github-graphql collection', () => {
  it('recursively bisects date ranges when issueCount > 900 and paginates leaf ranges', async () => {
    const queriesSeen: string[] = [];

    const client = new GitHubClient({
      token: 'ghs_test',
      sleepFn: async () => {},
      fetchFn: async (_input, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          variables: { query: string; cursor: string | null };
        };
        const q = body.variables.query;
        const cursor = body.variables.cursor;
        queriesSeen.push(`${q}|${cursor ?? 'null'}`);

        // Full 2025 year has > 900 PRs -> triggers bisection into H1 and H2
        if (q.includes('created:2025-01-01..2025-12-31')) {
          return graphqlResponse({ issueCount: 1200, nodes: [] });
        }
        // H1 has 2 pages
        if (q.includes('created:2025-01-01..2025-07-02') && cursor === null) {
          return graphqlResponse({
            issueCount: 650,
            hasNextPage: true,
            endCursor: 'cursor_p2',
            nodes: [makeRawPr({ id: 'PR_H1_P1', number: 1 })],
          });
        }
        if (q.includes('created:2025-01-01..2025-07-02') && cursor === 'cursor_p2') {
          return graphqlResponse({
            issueCount: 650,
            hasNextPage: false,
            endCursor: null,
            nodes: [makeRawPr({ id: 'PR_H1_P2', number: 2 })],
          });
        }
        // H2 fits under threshold
        if (q.includes('created:2025-07-03..2025-12-31')) {
          return graphqlResponse({
            issueCount: 550,
            nodes: [makeRawPr({ id: 'PR_H2_P1', number: 3 })],
          });
        }
        return graphqlResponse({ issueCount: 0, nodes: [] });
      },
    });

    const nowMs = Date.parse('2025-12-20T00:00:00Z');
    const result = await collectBackfillMergedPullRequests({
      client,
      contributor: CONTRIBUTOR,
      budget: {
        startedAtMs: nowMs,
        softTimeoutMs: 600_000,
        minRateLimitRemaining: 50,
        nowFn: () => nowMs,
      },
    });

    expect(result.checkpointed).toBe(false);
    expect(result.discoveredCount).toBe(1200);
    expect(result.pullRequests.map((pr) => pr.nodeId)).toEqual([
      'PR_H1_P1',
      'PR_H1_P2',
      'PR_H2_P1',
    ]);
    expect(result.queriedRanges).toEqual([
      '2025-01-01..2025-12-31',
      '2025-01-01..2025-07-02',
      '2025-07-03..2025-12-31',
    ]);
    expect(queriesSeen.some((q) => q.endsWith('|cursor_p2'))).toBe(true);
  });

  it('handles nullable mergedBy/mergeCommit, Bot/Mannequin actors, and preserves isFork === true while filtering only objective criteria', async () => {
    const client = new GitHubClient({
      token: 'ghs_test',
      sleepFn: async () => {},
      fetchFn: async () =>
        graphqlResponse({
          issueCount: 6,
          nodes: [
            // 1. Deleted merger (mergedBy: null) & null mergeCommit + isFork: true (MUST BE KEPT!)
            makeRawPr({
              id: 'PR_NULL_MERGER_FORK',
              number: 11,
              mergedBy: null,
              mergeCommit: null,
              repository: {
                ...(makeRawPr()['repository'] as Record<string, unknown>),
                databaseId: 50002,
                id: 'R_kgDOFork',
                nameWithOwner: 'community/awesome-fork',
                isFork: true,
              },
            }),
            // 2. Bot merger
            makeRawPr({
              id: 'PR_BOT_MERGER',
              number: 12,
              mergedBy: { __typename: 'Bot', login: 'bors[bot]', databaseId: 26634292 },
            }),
            // 3. EnterpriseUserAccount (no databaseId -> userId: null)
            makeRawPr({
              id: 'PR_ENT_MERGER',
              number: 13,
              mergedBy: { __typename: 'EnterpriseUserAccount', login: 'emu-maintainer' },
            }),
            // 4. Own repo (ownerId === contributor.userId) -> MUST BE DROPPED
            makeRawPr({
              id: 'PR_OWN_REPO',
              number: 14,
              repository: {
                ...(makeRawPr()['repository'] as Record<string, unknown>),
                databaseId: 50003,
                nameWithOwner: 'alice/my-own-repo',
                owner: { __typename: 'User', databaseId: 1001, login: 'alice' },
              },
            }),
            // 5. Private repo -> MUST BE DROPPED
            makeRawPr({
              id: 'PR_PRIVATE_REPO',
              number: 15,
              repository: {
                ...(makeRawPr()['repository'] as Record<string, unknown>),
                databaseId: 50004,
                isPrivate: true,
              },
            }),
            // 6. Non-merged PR -> MUST BE DROPPED
            makeRawPr({
              id: 'PR_OPEN',
              number: 16,
              state: 'OPEN',
              mergedAt: null,
            }),
          ],
        }),
    });

    const nowMs = Date.parse('2025-12-20T00:00:00Z');
    const result = await collectBackfillMergedPullRequests({
      client,
      contributor: CONTRIBUTOR,
      budget: {
        startedAtMs: nowMs,
        softTimeoutMs: 600_000,
        minRateLimitRemaining: 50,
        nowFn: () => nowMs,
      },
    });

    expect(result.pullRequests.map((pr) => pr.nodeId)).toEqual([
      'PR_NULL_MERGER_FORK',
      'PR_BOT_MERGER',
      'PR_ENT_MERGER',
    ]);

    const forkPr = result.pullRequests[0];
    expect(forkPr?.repository.isFork).toBe(true);
    expect(forkPr?.mergedBy).toBeNull();
    expect(forkPr?.mergeCommitSha).toBeNull();
    expect(forkPr?.gitObjects).toBeNull();

    const botPr = result.pullRequests[1];
    expect(botPr?.mergedBy).toEqual({ userId: 26634292, loginAtCapture: 'bors[bot]' });

    const entPr = result.pullRequests[2];
    expect(entPr?.mergedBy).toEqual({ userId: null, loginAtCapture: 'emu-maintainer' });
  });

  it('uses 48-hour overlap window for incremental sync and collects stats-only OPEN/CLOSED PRs', async () => {
    expect(computeIncrementalOverlapDate('2026-03-10T12:00:00Z')).toBe('2026-03-08');

    const queries: string[] = [];
    const client = new GitHubClient({
      token: 'ghs_test',
      sleepFn: async () => {},
      fetchFn: async (_input, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          variables: { query: string };
        };
        queries.push(body.variables.query);

        if (body.variables.query.includes('is:unmerged')) {
          return graphqlResponse({
            issueCount: 2,
            nodes: [
              makeRawPr({ id: 'PR_OPEN_1', number: 101, state: 'OPEN', mergedAt: null, closedAt: null }),
              makeRawPr({
                id: 'PR_CLOSED_1',
                number: 102,
                state: 'CLOSED',
                mergedAt: null,
                closedAt: '2026-03-09T08:00:00Z',
              }),
            ],
          });
        }
        return graphqlResponse({
          issueCount: 1,
          nodes: [makeRawPr({ id: 'PR_INC_1', number: 201 })],
        });
      },
    });

    const nowMs = Date.parse('2026-03-10T12:00:00Z');
    const budget = {
      startedAtMs: nowMs,
      softTimeoutMs: 600_000,
      minRateLimitRemaining: 50,
      nowFn: () => nowMs,
    };

    const inc = await collectIncrementalMergedPullRequests({
      client,
      contributor: CONTRIBUTOR,
      cursorIso: '2026-03-10T12:00:00Z',
      budget,
    });
    expect(inc.pullRequests.map((p) => p.nodeId)).toEqual(['PR_INC_1']);
    expect(queries[0]).toContain('updated:>=2026-03-08');

    const stats = await collectStatsOnlyPullRequests({
      client,
      contributor: CONTRIBUTOR,
      budget,
      incrementalCursorIso: '2026-03-10T12:00:00Z',
    });
    expect(stats.entries.map((e) => `${e.nodeId}:${e.state}`)).toEqual([
      'PR_OPEN_1:OPEN',
      'PR_CLOSED_1:CLOSED',
    ]);
    expect(stats.entries.every((e) => e.attested === false && e.recordPath === null)).toBe(true);
  });

  it('checkpoints cleanly on low rate limit (<= 50) and soft timeout (10m)', async () => {
    const rlClient = new GitHubClient({
      token: 'ghs_test',
      sleepFn: async () => {},
      fetchFn: async (_input, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          variables: { query: string };
        };
        if (body.variables.query.includes('2024-01-01')) {
          return graphqlResponse(
            { issueCount: 1, nodes: [makeRawPr({ id: 'PR_2024' })] },
            { 'x-ratelimit-resource': 'graphql', 'x-ratelimit-remaining': '45' },
          );
        }
        return graphqlResponse({ issueCount: 1, nodes: [makeRawPr({ id: 'PR_2025' })] });
      },
    });

    const nowMs = Date.parse('2025-12-01T00:00:00Z');
    const rlResult = await collectBackfillMergedPullRequests({
      client: rlClient,
      contributor: { ...CONTRIBUTOR, createdAt: '2024-01-01T00:00:00Z' },
      budget: {
        startedAtMs: nowMs,
        softTimeoutMs: 600_000,
        minRateLimitRemaining: 50,
        nowFn: () => nowMs,
      },
    });

    expect(rlResult.checkpointed).toBe(true);
    expect(rlResult.checkpointReason).toBe('rate_limit');
    expect(rlResult.resumeCursorYear).toBe(2025);
    expect(rlResult.pullRequests.map((p) => p.nodeId)).toEqual(['PR_2024']);

    let fakeClock = nowMs;
    const timeoutClient = new GitHubClient({
      token: 'ghs_test',
      sleepFn: async () => {},
      fetchFn: async () => {
        fakeClock += 11 * 60 * 1000; // jump past 10m soft timeout
        return graphqlResponse({ issueCount: 1, nodes: [makeRawPr({ id: 'PR_T1' })] });
      },
    });

    const timeoutResult = await collectBackfillMergedPullRequests({
      client: timeoutClient,
      contributor: { ...CONTRIBUTOR, createdAt: '2024-01-01T00:00:00Z' },
      budget: {
        startedAtMs: nowMs,
        softTimeoutMs: 10 * 60 * 1000,
        minRateLimitRemaining: 50,
        nowFn: () => fakeClock,
      },
    });

    expect(timeoutResult.checkpointed).toBe(true);
    expect(timeoutResult.checkpointReason).toBe('soft_timeout');
    expect(timeoutResult.resumeCursorYear).toBe(2025);
  });
  it('rejects missing author evidence even on an author-filtered search', () => {
    expect(normalizeExternalMergedPrNode(makeRawPr({ author: null }), CONTRIBUTOR)).toBeNull();
  });
});
