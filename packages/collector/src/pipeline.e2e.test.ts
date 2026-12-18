import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  BOT_GIT_AUTHOR,
  ManifestSchema,
  ProofIndexSchema,
  RecordEnvelopeSchema,
  StatsOnlyLedgerSchema,
} from '@gitreceipt/protocol';
import { validateSvgSafety } from '@gitreceipt/renderer';
import { afterEach, describe, expect, it } from 'vitest';

import { loadCollectorConfig } from './config.js';
import { GitHubClient } from './github-client.js';
import { runCollectorPipeline } from './pipeline.js';

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function git(cwd: string, args: readonly string[]): string {
  return execFileSync('git', [...args], {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test Author',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test Author',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function createBareRepoWithMain(): { readonly bareDir: string; readonly mainSha: string } {
  const bareDir = createTempDir('gitreceipt-bare-');
  git(bareDir, ['init', '--bare']);

  const seedDir = createTempDir('gitreceipt-seed-');
  git(seedDir, ['init', '-b', 'main']);
  writeFileSync(join(seedDir, 'README.md'), '# Alice Profile\n', 'utf8');
  git(seedDir, ['add', 'README.md']);
  git(seedDir, ['commit', '-m', 'Initial commit on main']);
  git(seedDir, ['remote', 'add', 'origin', bareDir]);
  git(seedDir, ['push', '-u', 'origin', 'main']);

  const mainSha = git(bareDir, ['rev-parse', 'refs/heads/main']);
  return { bareDir, mainSha };
}

function readBareFile(bareDir: string, refPath: string): string {
  return git(bareDir, ['show', refPath]);
}

function listBareFiles(bareDir: string, branch: string): string[] {
  return git(bareDir, ['ls-tree', '-r', '--name-only', `refs/heads/${branch}`])
    .split('\n')
    .filter((line) => line.length > 0);
}

function makePrNode(params: {
  id: string;
  number: number;
  repoId: number;
  repoFullName: string;
  ownerId: number;
  ownerType?: 'User' | 'Organization';
  stars?: number;
  isFork?: boolean;
  state?: 'MERGED' | 'OPEN' | 'CLOSED';
  title?: string;
  createdAt?: string;
  mergedAt?: string | null;
  closedAt?: string | null;
  mergedByUserId?: number | null;
  mergedByLogin?: string;
  additions?: number;
  deletions?: number;
}): Record<string, unknown> {
  const state = params.state ?? 'MERGED';
  return {
    __typename: 'PullRequest',
    id: params.id,
    number: params.number,
    title: params.title ?? `PR #${params.number}`,
    state,
    createdAt: params.createdAt ?? '2025-11-01T10:00:00Z',
    mergedAt: state === 'MERGED' ? (params.mergedAt ?? '2025-11-02T10:00:00Z') : null,
    closedAt:
      state === 'OPEN'
        ? null
        : (params.closedAt ?? params.mergedAt ?? '2025-11-02T10:00:00Z'),
    baseRefName: 'main',
    headRefOid: '1'.repeat(40),
    additions: params.additions ?? 40,
    deletions: params.deletions ?? 10,
    changedFiles: 2,
    authorAssociation: 'CONTRIBUTOR',
    author: { __typename: 'User', login: 'alice', databaseId: 1001 },
    mergedBy:
      params.mergedByUserId === null
        ? null
        : {
            __typename: 'User',
            login: params.mergedByLogin ?? 'maintainer',
            databaseId: params.mergedByUserId ?? 2002,
          },
    mergeCommit:
      state === 'MERGED'
        ? {
            oid: '2'.repeat(40),
            tree: { oid: '3'.repeat(40) },
            parents: { nodes: [{ oid: '4'.repeat(40) }] },
          }
        : null,
    repository: {
      databaseId: params.repoId,
      id: `R_${params.repoId}`,
      nameWithOwner: params.repoFullName,
      createdAt: '2020-01-01T00:00:00Z',
      isPrivate: false,
      isFork: params.isFork ?? false,
      isArchived: false,
      stargazerCount: params.stars ?? 500,
      primaryLanguage: { name: 'TypeScript' },
      licenseInfo: { spdxId: 'MIT' },
      owner: {
        __typename: params.ownerType ?? 'Organization',
        databaseId: params.ownerId,
        login: params.repoFullName.split('/')[0] ?? 'org',
      },
    },
  };
}

interface MockGitHubScenario {
  mergedPrs: Record<string, unknown>[];
  statsOnlyPrs?: Record<string, unknown>[];
  diffs?: Record<string, { status: number; body: string }>;
  failGraphql?: boolean;
  failNetwork?: boolean;
  probeNodes?: (ids: string[]) => unknown[];
  diffRequests?: string[];
}

function createMockClient(scenario: MockGitHubScenario, nowFn: () => number): GitHubClient {
  return new GitHubClient({
    token: 'ghs_e2e_token',
    maxRetries: 0,
    sleepFn: async () => {},
    nowFn,
    fetchFn: async (input, init) => {
      if (scenario.failNetwork) {
        throw new TypeError('simulated offline network failure');
      }
      const url = typeof input === 'string' ? input : input.toString();

      if (url === 'https://api.github.com/user/1001') {
        return new Response(
          JSON.stringify({
            id: 1001,
            login: 'alice',
            type: 'User',
            created_at: '2025-01-01T00:00:00Z',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      if (url === 'https://api.github.com/graphql') {
        if (scenario.failGraphql) {
          return new Response(JSON.stringify({ message: 'Internal Server Error' }), {
            status: 500,
          });
        }
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          query: string;
          variables: { query?: string; ids?: string[] };
        };

        if (body.query.includes('ProbeUpstreamPullRequests')) {
          const ids = body.variables.ids ?? [];
          const nodes =
            scenario.probeNodes !== undefined
              ? scenario.probeNodes(ids)
              : ids.map((id) => {
                  const found = scenario.mergedPrs.find((p) => p['id'] === id);
                  const repo = (found?.['repository'] as Record<string, unknown> | undefined) ?? {
                    id: 'R_default',
                    databaseId: 1,
                    nameWithOwner: 'org/repo',
                    isPrivate: false,
                    isArchived: false,
                  };
                  return {
                    __typename: 'PullRequest',
                    id,
                    repository: {
                      id: repo['id'],
                      databaseId: repo['databaseId'],
                      nameWithOwner: repo['nameWithOwner'],
                      isPrivate: false,
                      isArchived: Boolean(repo['isArchived']),
                    },
                  };
                });
          return new Response(JSON.stringify({ data: { nodes } }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }

        const q = body.variables.query ?? '';
        if (q.includes('is:unmerged')) {
          const list = scenario.statsOnlyPrs ?? [];
          return new Response(
            JSON.stringify({
              data: {
                search: {
                  issueCount: list.length,
                  pageInfo: { hasNextPage: false, endCursor: null },
                  nodes: list,
                },
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }

        // Merged PR search (filter by year when created:YYYY-01-01..YYYY-12-31 is present)
        const yearMatch = /created:(\d{4})-01-01\.\.(\d{4})-12-31/.exec(q);
        const filtered = yearMatch
          ? scenario.mergedPrs.filter((pr) =>
              String(pr['createdAt'] ?? '').startsWith(`${yearMatch[1]}-`),
            )
          : scenario.mergedPrs;

        return new Response(
          JSON.stringify({
            data: {
              search: {
                issueCount: filtered.length,
                pageInfo: { hasNextPage: false, endCursor: null },
                nodes: filtered,
              },
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      if (url.startsWith('https://api.github.com/repos/') && url.includes('/pulls/')) {
        scenario.diffRequests?.push(url);
        const key = url.replace('https://api.github.com/repos/', '');
        const custom = scenario.diffs?.[key];
        if (custom !== undefined) {
          return new Response(custom.body, { status: custom.status });
        }
        return new Response(`diff --git a/${key} b/${key}\n+ok\n`, { status: 200 });
      }

      return new Response('Not Found', { status: 404 });
    },
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Collector E2E pipeline with real bare git repository', () => {
  it('(a) creates orphan branch gitreceipt-data with ZERO common ancestor to main and fixed bot author', async () => {
    const { bareDir, mainSha } = createBareRepoWithMain();
    const nowMs = Date.parse('2026-01-05T02:00:00Z');

    const scenario: MockGitHubScenario = {
      mergedPrs: [
        makePrNode({
          id: 'PR_kwDOAlpha1',
          number: 10,
          repoId: 5001,
          repoFullName: 'acme/engine',
          ownerId: 9001,
          isFork: true, // must NOT be dropped!
        }),
      ],
    };

    const config = loadCollectorConfig({
      GITHUB_REPOSITORY_OWNER_ID: '1001',
      GITHUB_REPOSITORY: 'alice/alice',
      GITHUB_TOKEN: 'ghs_e2e_token',
      INPUT_INCLUDE_STATS_ONLY: 'false',
    });

    const result = await runCollectorPipeline({
      config,
      client: createMockClient(scenario, () => nowMs),
      remoteUrl: bareDir,
      nowFn: () => nowMs,
    });

    expect(result.committed).toBe(true);
    expect(result.pushed).toBe(true);
    expect(result.totalRecords).toBe(1);

    // 1. main branch is untouched and contains zero ledger/card files
    expect(git(bareDir, ['rev-parse', 'refs/heads/main'])).toBe(mainSha);
    expect(listBareFiles(bareDir, 'main')).toEqual(['README.md']);

    // 2. git merge-base main gitreceipt-data MUST fail (zero common ancestor!)
    expect(() =>
      execFileSync('git', ['merge-base', 'refs/heads/main', 'refs/heads/gitreceipt-data'], {
        cwd: bareDir,
        stdio: 'pipe',
      }),
    ).toThrow();

    // 3. Author & Committer are fixed to github-actions[bot]
    const commitMeta = git(bareDir, [
      'log',
      '-1',
      '--format=%an|%ae|%cn|%ce',
      'refs/heads/gitreceipt-data',
    ]);
    expect(commitMeta).toBe(
      `${BOT_GIT_AUTHOR.name}|${BOT_GIT_AUTHOR.email}|${BOT_GIT_AUTHOR.name}|${BOT_GIT_AUTHOR.email}`,
    );

    // 4. All generated files validate against schemas & SVG safety rules
    const manifest = ManifestSchema.parse(
      JSON.parse(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/manifest.json')),
    );
    expect(manifest.attestationMode).toBe('p0-collected');
    expect(manifest.syncState.backfillCompleted).toBe(true);

    const index = ProofIndexSchema.parse(
      JSON.parse(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/index.json')),
    );
    expect(index).toHaveLength(1);
    expect(index[0]?.isFork).toBe(true);

    const record = RecordEnvelopeSchema.parse(
      JSON.parse(
        readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/records/PR_kwDOAlpha1.json'),
      ),
    );
    expect(record.statement?.predicate.pullRequest.diffStatus).toBe('hashed');

    const lightSvg = readBareFile(bareDir, 'refs/heads/gitreceipt-data:cards/summary-light.svg');
    const darkSvg = readBareFile(bareDir, 'refs/heads/gitreceipt-data:cards/summary-dark.svg');
    expect(validateSvgSafety(lightSvg).ok).toBe(true);
    expect(validateSvgSafety(darkSvg).ok).toBe(true);
  });

  it('(b) never overwrites existing cards/*.svg or ledger/* on API failure, partial diff failure, or offline network error', async () => {
    const { bareDir } = createBareRepoWithMain();
    let clock = Date.parse('2026-01-05T02:00:00Z');

    const scenario: MockGitHubScenario = {
      mergedPrs: [
        makePrNode({
          id: 'PR_kwDOInitial1',
          number: 1,
          repoId: 5001,
          repoFullName: 'acme/core',
          ownerId: 9001,
        }),
      ],
    };

    const config = loadCollectorConfig({
      GITHUB_REPOSITORY_OWNER_ID: '1001',
      GITHUB_REPOSITORY: 'alice/alice',
      GITHUB_TOKEN: 'ghs_e2e_token',
      INPUT_INCLUDE_STATS_ONLY: 'false',
    });

    await runCollectorPipeline({
      config,
      client: createMockClient(scenario, () => clock),
      remoteUrl: bareDir,
      nowFn: () => clock,
    });

    const initialSha = git(bareDir, ['rev-parse', 'refs/heads/gitreceipt-data']);
    const initialLightSvg = readBareFile(
      bareDir,
      'refs/heads/gitreceipt-data:cards/summary-light.svg',
    );
    const initialDarkSvg = readBareFile(
      bareDir,
      'refs/heads/gitreceipt-data:cards/summary-dark.svg',
    );

    // Failure 1: Full GraphQL 500 failure
    clock += 86_400_000;
    await expect(
      runCollectorPipeline({
        config,
        client: createMockClient({ ...scenario, failGraphql: true }, () => clock),
        remoteUrl: bareDir,
        nowFn: () => clock,
      }),
    ).rejects.toThrow();
    expect(git(bareDir, ['rev-parse', 'refs/heads/gitreceipt-data'])).toBe(initialSha);

    // Failure 2: Partial failure — PR #2 diff succeeds (200), PR #3 diff fails (503)!
    clock += 86_400_000;
    const partialScenario: MockGitHubScenario = {
      mergedPrs: [
        ...scenario.mergedPrs,
        makePrNode({
          id: 'PR_kwDONewOK',
          number: 2,
          repoId: 5002,
          repoFullName: 'acme/ok-repo',
          ownerId: 9002,
          createdAt: '2026-01-06T01:00:00Z',
          mergedAt: '2026-01-06T02:00:00Z',
        }),
        makePrNode({
          id: 'PR_kwDONewFail',
          number: 3,
          repoId: 5003,
          repoFullName: 'acme/broken-repo',
          ownerId: 9003,
          createdAt: '2026-01-06T03:00:00Z',
          mergedAt: '2026-01-06T04:00:00Z',
        }),
      ],
      diffs: {
        'acme/broken-repo/pulls/3': { status: 503, body: 'Service Unavailable' },
      },
    };

    await expect(
      runCollectorPipeline({
        config,
        client: createMockClient(partialScenario, () => clock),
        remoteUrl: bareDir,
        nowFn: () => clock,
      }),
    ).rejects.toThrow();

    // Failure 3: Complete offline network error
    clock += 86_400_000;
    await expect(
      runCollectorPipeline({
        config,
        client: createMockClient({ ...scenario, failNetwork: true }, () => clock),
        remoteUrl: bareDir,
        nowFn: () => clock,
      }),
    ).rejects.toThrow();

    // Verify existing remote branch and both SVGs are 100% untouched byte-for-byte
    expect(git(bareDir, ['rev-parse', 'refs/heads/gitreceipt-data'])).toBe(initialSha);
    expect(readBareFile(bareDir, 'refs/heads/gitreceipt-data:cards/summary-light.svg')).toBe(
      initialLightSvg,
    );
    expect(readBareFile(bareDir, 'refs/heads/gitreceipt-data:cards/summary-dark.svg')).toBe(
      initialDarkSvg,
    );
  });

  it('(c) triggers 30-day heartbeat over a 50-day simulated clock with no new PRs and refreshes SVG sync date', async () => {
    const { bareDir } = createBareRepoWithMain();
    const day0 = Date.parse('2026-01-01T02:00:00Z');
    const DAY = 86_400_000;

    const scenario: MockGitHubScenario = {
      mergedPrs: [
        makePrNode({
          id: 'PR_kwDOSteady1',
          number: 7,
          repoId: 5001,
          repoFullName: 'acme/steady',
          ownerId: 9001,
        }),
      ],
    };

    const config = loadCollectorConfig({
      GITHUB_REPOSITORY_OWNER_ID: '1001',
      GITHUB_REPOSITORY: 'alice/alice',
      GITHUB_TOKEN: 'ghs_e2e_token',
      INPUT_INCLUDE_STATS_ONLY: 'false',
    });

    // Day 0: initial backfill commit
    const run0 = await runCollectorPipeline({
      config,
      client: createMockClient(scenario, () => day0),
      remoteUrl: bareDir,
      nowFn: () => day0,
    });
    expect(run0.committed).toBe(true);
    const shaDay0 = git(bareDir, ['rev-parse', 'refs/heads/gitreceipt-data']);
    expect(readBareFile(bareDir, 'refs/heads/gitreceipt-data:cards/summary-light.svg')).toContain(
      'Synced 2026-01-01',
    );

    // Day 15: no new PRs, no probe change -> silent exit
    const day15 = day0 + 15 * DAY;
    const run15 = await runCollectorPipeline({
      config,
      client: createMockClient(scenario, () => day15),
      remoteUrl: bareDir,
      nowFn: () => day15,
    });
    expect(run15.committed).toBe(false);
    expect(run15.heartbeatTriggered).toBe(false);
    expect(run15.reason).toBe('no_changes');
    expect(git(bareDir, ['rev-parse', 'refs/heads/gitreceipt-data'])).toBe(shaDay0);

    // Day 29: still under 30 days -> silent exit
    const day29 = day0 + 29 * DAY;
    const run29 = await runCollectorPipeline({
      config,
      client: createMockClient(scenario, () => day29),
      remoteUrl: bareDir,
      nowFn: () => day29,
    });
    expect(run29.committed).toBe(false);
    expect(git(bareDir, ['rev-parse', 'refs/heads/gitreceipt-data'])).toBe(shaDay0);

    // Day 30: heartbeat fires! Manifest & BOTH SVGs refresh sync date to 2026-01-31!
    const day30 = day0 + 30 * DAY;
    const run30 = await runCollectorPipeline({
      config,
      client: createMockClient(scenario, () => day30),
      remoteUrl: bareDir,
      nowFn: () => day30,
    });
    expect(run30.committed).toBe(true);
    expect(run30.heartbeatTriggered).toBe(true);
    expect(run30.reason).toBe('heartbeat_committed');

    const shaDay30 = git(bareDir, ['rev-parse', 'refs/heads/gitreceipt-data']);
    expect(shaDay30).not.toBe(shaDay0);

    const manifestDay30 = ManifestSchema.parse(
      JSON.parse(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/manifest.json')),
    );
    expect(manifestDay30.generatedAt).toBe('2026-01-31T02:00:00.000Z');
    expect(manifestDay30.syncState.lastHeartbeatAt).toBe('2026-01-31T02:00:00.000Z');

    const lightDay30 = readBareFile(bareDir, 'refs/heads/gitreceipt-data:cards/summary-light.svg');
    const darkDay30 = readBareFile(bareDir, 'refs/heads/gitreceipt-data:cards/summary-dark.svg');
    expect(lightDay30).toContain('Synced 2026-01-31');
    expect(darkDay30).toContain('Synced 2026-01-31');

    // Day 50: only 20 days after Day 30 heartbeat -> silent exit and NOT stale (< 45d)!
    const day50 = day0 + 50 * DAY;
    const run50 = await runCollectorPipeline({
      config,
      client: createMockClient(scenario, () => day50),
      remoteUrl: bareDir,
      nowFn: () => day50,
    });
    expect(run50.committed).toBe(false);
    expect(git(bareDir, ['rev-parse', 'refs/heads/gitreceipt-data'])).toBe(shaDay30);
    const ageDaysAtDay50 = (day50 - Date.parse(manifestDay30.generatedAt)) / DAY;
    expect(ageDaysAtDay50).toBe(20);
    expect(ageDaysAtDay50).toBeLessThan(45);
  });

  it('(d) marks org self-merged PR with selfMerged: true and triggers mandatory SVG filter disclosure', async () => {
    const { bareDir } = createBareRepoWithMain();
    const nowMs = Date.parse('2026-01-10T02:00:00Z');

    const scenario: MockGitHubScenario = {
      mergedPrs: [
        // External org PR merged by another maintainer -> selfMerged: false
        makePrNode({
          id: 'PR_kwDOExternalMaintainer',
          number: 1,
          repoId: 6001,
          repoFullName: 'oss-org/lib',
          ownerId: 9101,
          ownerType: 'Organization',
          mergedByUserId: 2002,
          mergedByLogin: 'maintainer',
        }),
        // External org PR where contributor merged their own PR -> selfMerged: true
        makePrNode({
          id: 'PR_kwDOSelfMergedOrg',
          number: 2,
          repoId: 6002,
          repoFullName: 'alice-org/side-project',
          ownerId: 9102,
          ownerType: 'Organization',
          mergedByUserId: 1001,
          mergedByLogin: 'alice',
        }),
      ],
    };

    const config = loadCollectorConfig({
      GITHUB_REPOSITORY_OWNER_ID: '1001',
      GITHUB_REPOSITORY: 'alice/alice',
      GITHUB_TOKEN: 'ghs_e2e_token',
      INPUT_EXCLUDE_SELF_MERGED: 'true',
      INPUT_INCLUDE_STATS_ONLY: 'false',
    });

    const result = await runCollectorPipeline({
      config,
      client: createMockClient(scenario, () => nowMs),
      remoteUrl: bareDir,
      nowFn: () => nowMs,
    });

    expect(result.totalRecords).toBe(2);
    expect(result.shownRecords).toBe(1);

    const index = ProofIndexSchema.parse(
      JSON.parse(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/index.json')),
    );
    const selfMergedEntry = index.find((e) => e.recordId === 'PR_kwDOSelfMergedOrg');
    const peerMergedEntry = index.find((e) => e.recordId === 'PR_kwDOExternalMaintainer');
    expect(selfMergedEntry?.selfMerged).toBe(true);
    expect(peerMergedEntry?.selfMerged).toBe(false);

    const manifest = ManifestSchema.parse(
      JSON.parse(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/manifest.json')),
    );
    expect(manifest.displayFilters.collectedCount).toBe(2);
    expect(manifest.displayFilters.shownCount).toBe(1);
    expect(manifest.displayFilters.excludeSelfMerged).toBe(true);

    const lightSvg = readBareFile(bareDir, 'refs/heads/gitreceipt-data:cards/summary-light.svg');
    const darkSvg = readBareFile(bareDir, 'refs/heads/gitreceipt-data:cards/summary-dark.svg');
    expect(lightSvg.toLowerCase()).toContain('self-merged');
    expect(darkSvg.toLowerCase()).toContain('self-merged');
  });

  it('(e) writes OPEN/CLOSED stats-only PRs strictly to ledger/stats-only.json (never ledger/index.json) without fetching diffs', async () => {
    const { bareDir } = createBareRepoWithMain();
    let clock = Date.parse('2026-01-12T02:00:00Z');
    const diffRequests: string[] = [];

    const scenario: MockGitHubScenario = {
      mergedPrs: [
        makePrNode({
          id: 'PR_kwDOMerged1',
          number: 10,
          repoId: 7001,
          repoFullName: 'oss/merged-repo',
          ownerId: 9201,
          createdAt: '2025-11-01T00:00:00Z',
          mergedAt: '2025-11-01T04:00:00Z', // 4 hours merge time
        }),
      ],
      statsOnlyPrs: [
        makePrNode({
          id: 'PR_kwDOOpen1',
          number: 20,
          repoId: 7002,
          repoFullName: 'oss/open-repo',
          ownerId: 9202,
          state: 'OPEN',
          title: 'WIP: draft feature',
          stars: 100,
        }),
        makePrNode({
          id: 'PR_kwDOClosed1',
          number: 30,
          repoId: 7003,
          repoFullName: 'oss/closed-repo',
          ownerId: 9203,
          state: 'CLOSED',
          title: 'abandoned proposal',
          stars: 200,
        }),
      ],
      diffRequests,
    };

    const config = loadCollectorConfig({
      GITHUB_REPOSITORY_OWNER_ID: '1001',
      GITHUB_REPOSITORY: 'alice/alice',
      GITHUB_TOKEN: 'ghs_e2e_token',
      INPUT_INCLUDE_STATS_ONLY: 'true',
      INPUT_SHOW_STATS: 'true',
    });

    const run1 = await runCollectorPipeline({
      config,
      client: createMockClient(scenario, () => clock),
      remoteUrl: bareDir,
      nowFn: () => clock,
    });
    expect(run1.committed).toBe(true);

    // Proof index MUST ONLY contain MERGED PRs
    const index = ProofIndexSchema.parse(
      JSON.parse(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/index.json')),
    );
    expect(index.map((e) => e.recordId)).toEqual(['PR_kwDOMerged1']);
    expect(index.every((e) => e.state === 'MERGED')).toBe(true);

    // Diff was fetched ONLY for the merged PR, NEVER for OPEN/CLOSED stats-only PRs
    expect(diffRequests).toEqual(['https://api.github.com/repos/oss/merged-repo/pulls/10']);

    // Unsigned ledger/stats-only.json holds OPEN + CLOSED entries and accurate derived stats
    const statsOnly = StatsOnlyLedgerSchema.parse(
      JSON.parse(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/stats-only.json')),
    );
    expect(statsOnly.entries.map((e) => `${e.nodeId}:${e.state}`)).toEqual([
      'PR_kwDOClosed1:CLOSED',
      'PR_kwDOOpen1:OPEN',
    ]);
    expect(statsOnly.summary).toEqual({
      openCount: 1,
      closedUnmergedCount: 1,
      mergedCountAtGeneration: 1,
      mergeRate: 0.5, // 1 / (1 + 1), excludes OPEN
      medianMergeTimeHours: 4,
    });

    // Diff-gating: changing only star count on an OPEN PR MUST NOT trigger a commit!
    clock += 86_400_000;
    const shaAfterRun1 = git(bareDir, ['rev-parse', 'refs/heads/gitreceipt-data']);
    scenario.statsOnlyPrs = [
      makePrNode({
        id: 'PR_kwDOOpen1',
        number: 20,
        repoId: 7002,
        repoFullName: 'oss/open-repo',
        ownerId: 9202,
        state: 'OPEN',
        title: 'WIP: draft feature',
        stars: 999, // non-substantive change!
      }),
      makePrNode({
        id: 'PR_kwDOClosed1',
        number: 30,
        repoId: 7003,
        repoFullName: 'oss/closed-repo',
        ownerId: 9203,
        state: 'CLOSED',
        title: 'abandoned proposal',
        stars: 200,
      }),
    ];

    const run2 = await runCollectorPipeline({
      config,
      client: createMockClient(scenario, () => clock),
      remoteUrl: bareDir,
      nowFn: () => clock,
    });
    expect(run2.committed).toBe(false);
    expect(run2.statsOnlyChanged).toBe(false);
    expect(git(bareDir, ['rev-parse', 'refs/heads/gitreceipt-data'])).toBe(shaAfterRun1);

    // Changing title on OPEN PR DOES trigger a stats-only commit!
    clock += 86_400_000;
    scenario.statsOnlyPrs = [
      makePrNode({
        id: 'PR_kwDOOpen1',
        number: 20,
        repoId: 7002,
        repoFullName: 'oss/open-repo',
        ownerId: 9202,
        state: 'OPEN',
        title: 'feat: ready for review',
        stars: 999,
      }),
      makePrNode({
        id: 'PR_kwDOClosed1',
        number: 30,
        repoId: 7003,
        repoFullName: 'oss/closed-repo',
        ownerId: 9203,
        state: 'CLOSED',
        title: 'abandoned proposal',
        stars: 200,
      }),
    ];

    const run3 = await runCollectorPipeline({
      config,
      client: createMockClient(scenario, () => clock),
      remoteUrl: bareDir,
      nowFn: () => clock,
    });
    expect(run3.committed).toBe(true);
    expect(run3.statsOnlyChanged).toBe(true);
  });

  it('(f) checkpoints backfill on low rate limit and resumes cleanly on next run, including HTTP 406 too_large fallback', async () => {
    const { bareDir } = createBareRepoWithMain();
    let clock = Date.parse('2026-01-15T02:00:00Z');
    const diffRequests: string[] = [];

    const pr2025 = makePrNode({
      id: 'PR_kwDO2025',
      number: 1,
      repoId: 8001,
      repoFullName: 'oss/year-2025',
      ownerId: 9301,
      createdAt: '2025-06-01T00:00:00Z',
      mergedAt: '2025-06-02T00:00:00Z',
    });
    const pr2026 = makePrNode({
      id: 'PR_kwDO2026_406',
      number: 2,
      repoId: 8002,
      repoFullName: 'oss/huge-diff',
      ownerId: 9302,
      createdAt: '2026-01-05T00:00:00Z',
      mergedAt: '2026-01-06T00:00:00Z',
      mergedByUserId: null,
    });

    const config = loadCollectorConfig({
      GITHUB_REPOSITORY_OWNER_ID: '1001',
      GITHUB_REPOSITORY: 'alice/alice',
      GITHUB_TOKEN: 'ghs_e2e_token',
      INPUT_INCLUDE_STATS_ONLY: 'false',
    });

    // Run 1: 2025 query returns low GraphQL rate limit (<= 50) -> saves 2025 PR, checkpoints before 2026
    const clientRun1 = new GitHubClient({
      token: 'ghs_e2e_token',
      maxRetries: 0,
      sleepFn: async () => {},
      nowFn: () => clock,
      fetchFn: async (input, init) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url === 'https://api.github.com/user/1001') {
          return new Response(
            JSON.stringify({
              id: 1001,
              login: 'alice',
              type: 'User',
              created_at: '2025-01-01T00:00:00Z',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url === 'https://api.github.com/graphql') {
          const body = JSON.parse(String(init?.body ?? '{}')) as {
            variables: { query?: string };
          };
          const q = body.variables.query ?? '';
          if (q.includes('created:2025-01-01..2025-12-31')) {
            return new Response(
              JSON.stringify({
                data: {
                  search: {
                    issueCount: 1,
                    pageInfo: { hasNextPage: false, endCursor: null },
                    nodes: [pr2025],
                  },
                },
              }),
              {
                status: 200,
                headers: {
                  'content-type': 'application/json',
                  'x-ratelimit-resource': 'graphql',
                  'x-ratelimit-remaining': '40',
                },
              },
            );
          }
          throw new Error(`Unexpected GraphQL query after rate-limit checkpoint: ${q}`);
        }
        if (url.includes('/pulls/1')) {
          diffRequests.push(url);
          return new Response('diff --git a/a b/a\n+1\n', { status: 200 });
        }
        return new Response('not found', { status: 404 });
      },
    });

    const run1 = await runCollectorPipeline({
      config,
      client: clientRun1,
      remoteUrl: bareDir,
      nowFn: () => clock,
    });
    expect(run1.committed).toBe(true);
    expect(run1.checkpointed).toBe(true);
    expect(run1.checkpointReason).toBe('rate_limit');
    expect(run1.totalRecords).toBe(1);

    const manifestAfterRun1 = ManifestSchema.parse(
      JSON.parse(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/manifest.json')),
    );
    expect(manifestAfterRun1.syncState.backfillCompleted).toBe(false);
    expect(manifestAfterRun1.syncState.backfillCursorYear).toBe(2026);
    expect(readBareFile(bareDir, 'refs/heads/gitreceipt-data:cards/summary-light.svg')).toContain(
      'Backfilling',
    );

    // Run 2: resumes at 2026, fetches PR #2 whose diff returns HTTP 406 -> too_large fallback, finishes backfill
    clock += 3_600_000;
    const scenarioRun2: MockGitHubScenario = {
      mergedPrs: [pr2025, pr2026],
      diffs: {
        'oss/huge-diff/pulls/2': { status: 406, body: 'Diff too large' },
      },
      diffRequests,
    };

    const run2 = await runCollectorPipeline({
      config,
      client: createMockClient(scenarioRun2, () => clock),
      remoteUrl: bareDir,
      nowFn: () => clock,
    });
    expect(run2.committed).toBe(true);
    expect(run2.checkpointed).toBe(false);
    expect(run2.totalRecords).toBe(2);

    // 2025 PR diff was NOT re-fetched on resume
    expect(diffRequests).toEqual([
      'https://api.github.com/repos/oss/year-2025/pulls/1',
      'https://api.github.com/repos/oss/huge-diff/pulls/2',
    ]);

    const manifestAfterRun2 = ManifestSchema.parse(
      JSON.parse(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/manifest.json')),
    );
    expect(manifestAfterRun2.syncState.backfillCompleted).toBe(true);
    expect(manifestAfterRun2.syncState.backfillCursorYear).toBeNull();

    const record406 = RecordEnvelopeSchema.parse(
      JSON.parse(
        readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/records/PR_kwDO2026_406.json'),
      ),
    );
    expect(record406.statement?.predicate.pullRequest.diffStatus).toBe('too_large');
    expect(record406.statement?.predicate.pullRequest.diffSizeBytes).toBeNull();
    expect(record406.statement?.subject[0]?.digest).toEqual({ gitCommit: '2'.repeat(40) });
    expect(readBareFile(bareDir, 'refs/heads/gitreceipt-data:cards/summary-light.svg')).toContain(
      'Synced 2026-01-15',
    );
  });
});
