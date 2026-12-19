import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  BOT_GIT_AUTHOR,
  DEFAULT_ALGORITHM_POLICY,
  GITHUB_OIDC_ISSUER,
  LedgerHeadEnvelopeSchema,
  LeavesFileSchema,
  ManifestSchema,
  OFFICIAL_WORKFLOW_REF_PREFIX,
  OriginReceiptFileSchema,
  ProofIndexSchema,
  RecordEnvelopeSchema,
  RetainedUnverifiedLedgerSchema,
  SCHEMA_URIS,
  SnapshotBundleSchema,
  StatsOnlyLedgerSchema,
  TombstoneSchema,
  canonicalizeToBytes,
  computeHeadBundleDigest,
  computeRecordsMerkleRoot,
  computeStatementLeafDigest,
  extractOtsCommitments,
  parseOtsFile,
  serializeOtsTimestamp,
  type AlgorithmPolicy,
  type LedgerHeadEnvelope,
  type LedgerHeadStatement,
  type OtsTimestampNode,
} from '@gitreceipt/protocol';
import { validateSvgSafety } from '@gitreceipt/renderer';
import {
  IN_TOTO_DSSE_PAYLOAD_TYPE,
  verifyLedgerDirectory,
  verifySnapshotBundle,
  type BundleVerifierFn,
  type CurrentRunnerOidc,
} from '@gitreceipt/verifier-node';
import { afterEach, describe, expect, it } from 'vitest';

import { loadCollectorConfig } from './config.js';
import { GitHubClient, type FetchLike } from './github-client.js';
import {
  runCollectorPipeline as runCollectorPipelineRaw,
  type PipelineRunOptions,
} from './pipeline.js';
import type { SignHeadStatementFn } from './signer.js';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const FIXTURES_RECEIPTS_DIR = resolve(
  THIS_DIR,
  '..',
  '..',
  '..',
  'fixtures',
  'conformance',
  'receipts',
);

/**
 * Wrapper ensuring legacy P0/P1 E2E tests remain 100% offline unless OTS is explicitly enabled
 * with a deterministic mocked `otsFetchFn`.
 */
function runCollectorPipeline(options: PipelineRunOptions) {
  return runCollectorPipelineRaw({
    ...options,
    enableOts: options.enableOts ?? false,
  });
}

const tempDirs: string[] = [];

const TEST_RELEASE_SHA = '1234567890abcdef1234567890abcdef12345678';
const TEST_BUNDLE_SHA = 'fedcba0987654321fedcba0987654321fedcba09';
const TEST_WORKFLOW_REF = `${OFFICIAL_WORKFLOW_REF_PREFIX}${TEST_RELEASE_SHA}`;

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function git(cwd: string, args: readonly string[]): string {
  return execFileSync('git', [...args], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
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

function readBareFileBytes(bareDir: string, refPath: string): Uint8Array {
  return new Uint8Array(
    execFileSync('git', ['show', refPath], {
      cwd: bareDir,
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    }),
  );
}

function listBareFiles(bareDir: string, branch: string): string[] {
  return git(bareDir, ['ls-tree', '-r', '--name-only', `refs/heads/${branch}`])
    .split('\n')
    .filter((line) => line.length > 0);
}

/**
 * Helper to mutate files directly on the bare repo's `gitreceipt-data` branch
 * (used to simulate P0 tampering, P1 tampering, or `gitreceipt retract` commits).
 */
function mutateOrphanBranch(
  bareDir: string,
  mutator: (workDir: string) => void,
  commitMessage: string,
): string {
  const workDir = createTempDir('gitreceipt-mutate-');
  git(workDir, ['clone', '--branch', 'gitreceipt-data', bareDir, '.']);
  mutator(workDir);
  git(workDir, ['add', '-A']);
  git(workDir, ['commit', '-m', commitMessage]);
  git(workDir, ['push', 'origin', 'HEAD:refs/heads/gitreceipt-data']);
  return git(bareDir, ['rev-parse', 'refs/heads/gitreceipt-data']);
}

/**
 * Deterministic offline Sigstore DSSE signer + matching verifier pair for E2E tests.
 * Exercises the FULL `@gitreceipt/verifier-node` OIDC 5-claim, policy, Day-2 self-trust,
 * Merkle recomputation, tombstone partitioning, and snapshot verification pipeline.
 */
function createDeterministicP1CryptoHarness(options?: {
  readonly workflowRef?: string;
  readonly workflowSha?: string;
  readonly ownerId?: number;
  readonly nowFn?: () => number;
}) {
  const workflowRef = options?.workflowRef ?? TEST_WORKFLOW_REF;
  const workflowSha = options?.workflowSha ?? TEST_RELEASE_SHA;
  const ownerId = options?.ownerId ?? 1001;
  let signCalls = 0;

  const currentRunnerOidc: CurrentRunnerOidc = {
    workflowRef,
    workflowSha,
  };

  const signHeadStatementFn: SignHeadStatementFn = async (
    statement: LedgerHeadStatement,
  ): Promise<LedgerHeadEnvelope> => {
    signCalls += 1;
    const payloadBytes = canonicalizeToBytes(statement);
    const payloadBase64 = Buffer.from(payloadBytes).toString('base64');
    const signedAtIso = options?.nowFn
      ? new Date(options.nowFn()).toISOString()
      : statement.predicate.generatedAt;

    return LedgerHeadEnvelopeSchema.parse({
      schema: SCHEMA_URIS.envelope,
      canonicalization: 'rfc8785',
      bundle: {
        mediaType: 'application/vnd.dev.sigstore.bundle.v0.3+json',
        verificationMaterial: {
          certificate: { rawBytes: Buffer.from(`mock-cert-${signCalls}`).toString('base64') },
          tlogEntries: [
            {
              logIndex: String(1000 + signCalls),
              integratedTime: String(Math.floor(Date.parse(signedAtIso) / 1000)),
            },
          ],
          mockMeta: {
            issuer: GITHUB_OIDC_ISSUER,
            buildSignerUri: workflowRef,
            buildSignerDigest: workflowSha,
            runnerEnvironment: 'github-hosted',
            sourceRepositoryOwnerId: String(ownerId),
            signedAtIso,
            logIndex: String(1000 + signCalls),
          },
        },
        dsseEnvelope: {
          payloadType: IN_TOTO_DSSE_PAYLOAD_TYPE,
          payload: payloadBase64,
          signatures: [{ keyid: '', sig: Buffer.from(`mock-sig-${signCalls}`).toString('base64') }],
        },
      },
      extraSignatures: [],
      temporalAnchors: [],
    });
  };

  const bundleVerifier: BundleVerifierFn = ({ rawBundle, trustedRoot }) => {
    const dsse = rawBundle['dsseEnvelope'] as
      | { payloadType?: string; payload?: string }
      | undefined;
    const vm = rawBundle['verificationMaterial'] as
      | {
          mockMeta?: {
            issuer: string;
            buildSignerUri: string;
            buildSignerDigest: string;
            runnerEnvironment: string;
            sourceRepositoryOwnerId: string;
            signedAtIso: string;
            logIndex: string;
          };
        }
      | undefined;
    if (
      dsse === undefined ||
      typeof dsse.payload !== 'string' ||
      typeof dsse.payloadType !== 'string' ||
      vm?.mockMeta === undefined
    ) {
      return {
        ok: false,
        reason: 'malformed_mock_bundle',
        trustedRootMeta: trustedRoot.meta,
      };
    }

    const meta = vm.mockMeta;
    return {
      ok: true,
      payloadType: dsse.payloadType,
      payloadBytes: new Uint8Array(Buffer.from(dsse.payload, 'base64')),
      algorithms: ['ecdsa-p256-sha256'],
      oidc: {
        issuer: meta.issuer,
        buildSignerUri: meta.buildSignerUri,
        buildSignerDigest: meta.buildSignerDigest,
        runnerEnvironment: meta.runnerEnvironment,
        sourceRepositoryOwnerId: meta.sourceRepositoryOwnerId,
      },
      time: {
        trustedTimeSource: 'rekor-v1-integrated-time',
        trustedTime: meta.signedAtIso,
        rekorLogIndex: meta.logIndex,
        rekorIntegratedTime: meta.signedAtIso,
        allVerifiedTimestamps: [meta.signedAtIso],
      },
      trustedRootMeta: trustedRoot.meta,
    };
  };

  const policyWithRelease: AlgorithmPolicy = {
    ...DEFAULT_ALGORITHM_POLICY,
    trustedCollectors: [
      {
        workflowRefPrefix: OFFICIAL_WORKFLOW_REF_PREFIX,
        releases: [
          {
            version: 'v0.1.0',
            commitSha: workflowSha,
            bundleCommitSha: TEST_BUNDLE_SHA,
            status: 'active',
            untrustedFromBitcoinHeight: null,
          },
        ],
      },
    ],
  };

  return {
    currentRunnerOidc,
    getCurrentRunnerOidcFn: async () => currentRunnerOidc,
    signHeadStatementFn,
    bundleVerifier,
    policyWithRelease,
    getSignCalls: () => signCalls,
    resetSignCalls: () => {
      signCalls = 0;
    },
  };
}

function makePrNode(params: {
  id: string;
  number: number;
  repoId: number;
  repoFullName: string;
  ownerId: number;
  ownerType?: 'User' | 'Organization';
  authorId?: number;
  stars?: number;
  isFork?: boolean;
  state?: 'MERGED' | 'OPEN' | 'CLOSED';
  title?: string;
  createdAt?: string;
  mergedAt?: string | null;
  closedAt?: string | null;
  mergedByUserId?: number | null;
  mergedByLogin?: string;
  mergeCommitSha?: string;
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
    author: { __typename: 'User', login: 'alice', databaseId: params.authorId ?? 1001 },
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
            oid: params.mergeCommitSha ?? '2'.repeat(40),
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
  limitedStats?: boolean;
  reverifyNodesById?: Record<string, Record<string, unknown> | null>;
  restRepos?: Record<string, { status: number; body?: unknown }>;
  gitCommits?: Record<string, { status: number; body?: unknown }>;
  diffs?: Record<string, { status: number; body: string }>;
  failGraphql?: boolean;
  failNetwork?: boolean;
  probeNodes?: (ids: string[]) => unknown[];
  diffRequests?: string[];
  gitCommitRequests?: string[];
  unmergedSearchQueries?: string[];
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
          variables: { query?: string; cursor?: string | null; ids?: string[] };
        };

        if (body.query.includes('ReverifyPullRequestNodes')) {
          const ids = body.variables.ids ?? [];
          const errors: { type: string; path: (string | number)[]; message: string }[] = [];
          const nodes = ids.map((id, idx) => {
            if (scenario.reverifyNodesById !== undefined && id in scenario.reverifyNodesById) {
              const entry = scenario.reverifyNodesById[id] ?? null;
              if (entry === null) {
                errors.push({ type: 'NOT_FOUND', path: ['nodes', idx], message: 'Not found' });
              }
              return entry;
            }
            const found = scenario.mergedPrs.find((p) => p['id'] === id);
            if (found === undefined) {
              errors.push({ type: 'NOT_FOUND', path: ['nodes', idx], message: 'Not found' });
              return null;
            }
            return found;
          });
          return new Response(
            JSON.stringify({
              data: { nodes },
              ...(errors.length > 0 ? { errors } : {}),
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }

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
          scenario.unmergedSearchQueries?.push(q);
          const list = scenario.statsOnlyPrs ?? [];
          return new Response(
            JSON.stringify({
              data: {
                search: {
                  issueCount: list.length,
                  pageInfo: { hasNextPage: Boolean(scenario.limitedStats), endCursor: scenario.limitedStats ? 'more' : null },
                  nodes: list,
                },
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }

        // Merged PR search (supports both date ranges and 100-item cursor pagination for 500+ PR tests)
        const rangeMatch = /created:(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})/.exec(q);
        const filtered = rangeMatch
          ? scenario.mergedPrs.filter((pr) => {
              const day = String(pr['createdAt'] ?? '').slice(0, 10);
              return day >= (rangeMatch[1] ?? '') && day <= (rangeMatch[2] ?? '');
            })
          : scenario.mergedPrs;

        const offset = body.variables.cursor ? Number(body.variables.cursor) : 0;
        const pageSize = 100;
        const pageNodes = filtered.slice(offset, offset + pageSize);
        const hasNextPage = offset + pageSize < filtered.length;

        return new Response(
          JSON.stringify({
            data: {
              search: {
                issueCount: filtered.length,
                pageInfo: {
                  hasNextPage,
                  endCursor: hasNextPage ? String(offset + pageSize) : null,
                },
                nodes: pageNodes,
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

      if (url.startsWith('https://api.github.com/repos/') && url.includes('/git/commits/')) {
        scenario.gitCommitRequests?.push(url);
        const key = url.replace('https://api.github.com/repos/', '');
        const sha = url.split('/').pop() ?? '';
        const custom = scenario.gitCommits?.[key] ?? scenario.gitCommits?.[sha];
        if (custom !== undefined) {
          return new Response(JSON.stringify(custom.body ?? {}), {
            status: custom.status,
            headers: {
              'content-type': 'application/json',
              'x-ratelimit-resource': 'core',
              'x-ratelimit-remaining': '4500',
            },
          });
        }
        return new Response(JSON.stringify({ message: 'Not Found' }), {
          status: 404,
          headers: {
            'x-ratelimit-resource': 'core',
            'x-ratelimit-remaining': '4500',
          },
        });
      }

      if (url.startsWith('https://api.github.com/repos/')) {
        const repoKey = url.replace('https://api.github.com/repos/', '');
        const custom = scenario.restRepos?.[repoKey];
        if (custom !== undefined) {
          return new Response(JSON.stringify(custom.body ?? {}), { status: custom.status });
        }
        return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
      }

      return new Response('Not Found', { status: 404 });
    },
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      for (let attempt = 0; attempt < 4; attempt += 1) {
        try {
          rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 25 });
          break;
        } catch {
          // Retry fresh traversal on macOS APFS ENOTEMPTY for dense .git/objects dirs.
        }
      }
    }
  }
});

describe('Collector Stage 1 (P0) E2E pipeline with real bare git repository', () => {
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
      attestationMode: 'p0-collected',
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
      attestationMode: 'p0-collected',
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
        attestationMode: 'p0-collected',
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
        attestationMode: 'p0-collected',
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
        attestationMode: 'p0-collected',
        client: createMockClient({ ...scenario, failNetwork: true }, () => clock),
        remoteUrl: bareDir,
        nowFn: () => clock,
      }),
    ).rejects.toThrow();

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

    const run0 = await runCollectorPipeline({
      config,
      attestationMode: 'p0-collected',
      client: createMockClient(scenario, () => day0),
      remoteUrl: bareDir,
      nowFn: () => day0,
    });
    expect(run0.committed).toBe(true);
    const shaDay0 = git(bareDir, ['rev-parse', 'refs/heads/gitreceipt-data']);
    const lightDay0 = readBareFile(bareDir, 'refs/heads/gitreceipt-data:cards/summary-light.svg');
    expect(lightDay0).toContain('Synced: 2026-01-01');
    expect(lightDay0).toContain('>2026-01-01<');

    const day15 = day0 + 15 * DAY;
    const run15 = await runCollectorPipeline({
      config,
      attestationMode: 'p0-collected',
      client: createMockClient(scenario, () => day15),
      remoteUrl: bareDir,
      nowFn: () => day15,
    });
    expect(run15.committed).toBe(false);
    expect(git(bareDir, ['rev-parse', 'refs/heads/gitreceipt-data'])).toBe(shaDay0);

    const day29 = day0 + 29 * DAY;
    const run29 = await runCollectorPipeline({
      config,
      attestationMode: 'p0-collected',
      client: createMockClient(scenario, () => day29),
      remoteUrl: bareDir,
      nowFn: () => day29,
    });
    expect(run29.committed).toBe(false);
    expect(git(bareDir, ['rev-parse', 'refs/heads/gitreceipt-data'])).toBe(shaDay0);

    const day30 = day0 + 30 * DAY;
    const run30 = await runCollectorPipeline({
      config,
      attestationMode: 'p0-collected',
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
    expect(lightDay30).toContain('Synced: 2026-01-31');
    expect(lightDay30).toContain('>2026-01-31<');
    expect(darkDay30).toContain('Synced: 2026-01-31');
    expect(darkDay30).toContain('>2026-01-31<');

    const day50 = day0 + 50 * DAY;
    const run50 = await runCollectorPipeline({
      config,
      attestationMode: 'p0-collected',
      client: createMockClient(scenario, () => day50),
      remoteUrl: bareDir,
      nowFn: () => day50,
    });
    expect(run50.committed).toBe(false);
    expect((day50 - Date.parse(manifestDay30.generatedAt)) / DAY).toBe(20);
  });

  it('(d) marks org self-merged PR with selfMerged: true and triggers mandatory SVG filter disclosure', async () => {
    const { bareDir } = createBareRepoWithMain();
    const nowMs = Date.parse('2026-01-10T02:00:00Z');

    const scenario: MockGitHubScenario = {
      mergedPrs: [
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
      attestationMode: 'p0-collected',
      client: createMockClient(scenario, () => nowMs),
      remoteUrl: bareDir,
      nowFn: () => nowMs,
    });

    expect(result.totalRecords).toBe(2);
    expect(result.shownRecords).toBe(1);

    const index = ProofIndexSchema.parse(
      JSON.parse(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/index.json')),
    );
    expect(index.find((e) => e.recordId === 'PR_kwDOSelfMergedOrg')?.selfMerged).toBe(true);
    expect(index.find((e) => e.recordId === 'PR_kwDOExternalMaintainer')?.selfMerged).toBe(false);

    const lightSvg = readBareFile(bareDir, 'refs/heads/gitreceipt-data:cards/summary-light.svg');
    const darkSvg = readBareFile(bareDir, 'refs/heads/gitreceipt-data:cards/summary-dark.svg');
    expect(lightSvg.toLowerCase()).toContain('self-merged');
    expect(darkSvg.toLowerCase()).toContain('self-merged');
  });

  it('(e0) defaults to MERGED PRs only (includeStatsOnly=false): skips unmerged queries and omits ledger/stats-only.json', async () => {
    const { bareDir } = createBareRepoWithMain();
    const clock = Date.parse('2026-01-12T02:00:00Z');
    const unmergedSearchQueries: string[] = [];

    const scenario: MockGitHubScenario = {
      mergedPrs: [
        makePrNode({
          id: 'PR_kwDOMergedDefault1',
          number: 11,
          repoId: 7011,
          repoFullName: 'oss/merged-only',
          ownerId: 9211,
          createdAt: '2025-11-01T00:00:00Z',
          mergedAt: '2025-11-01T04:00:00Z',
        }),
      ],
      statsOnlyPrs: [
        makePrNode({
          id: 'PR_kwDOUnmergedShouldSkip',
          number: 22,
          repoId: 7012,
          repoFullName: 'oss/open-repo',
          ownerId: 9212,
          state: 'OPEN',
        }),
      ],
      unmergedSearchQueries,
    };

    const config = loadCollectorConfig({
      GITHUB_REPOSITORY_OWNER_ID: '1001',
      GITHUB_REPOSITORY: 'alice/alice',
      GITHUB_TOKEN: 'ghs_e2e_token',
    });
    expect(config.inputs.includeStatsOnly).toBe(false);

    const run = await runCollectorPipeline({
      config,
      attestationMode: 'p0-collected',
      client: createMockClient(scenario, () => clock),
      remoteUrl: bareDir,
      nowFn: () => clock,
    });
    expect(run.committed).toBe(true);
    expect(run.statsOnlyChanged).toBe(false);
    expect(unmergedSearchQueries).toEqual([]);
    expect(listBareFiles(bareDir, 'gitreceipt-data')).not.toContain('ledger/stats-only.json');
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
          mergedAt: '2025-11-01T04:00:00Z',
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
      attestationMode: 'p0-collected',
      client: createMockClient(scenario, () => clock),
      remoteUrl: bareDir,
      nowFn: () => clock,
    });
    expect(run1.committed).toBe(true);

    const index = ProofIndexSchema.parse(
      JSON.parse(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/index.json')),
    );
    expect(index.map((e) => e.recordId)).toEqual(['PR_kwDOMerged1']);
    expect(diffRequests).toEqual(['https://api.github.com/repos/oss/merged-repo/pulls/10']);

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
      mergeRate: 0.5,
      medianMergeTimeHours: 4,
    });

    // Diff-gating: non-substantive star-only change -> silent exit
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

    const run2 = await runCollectorPipeline({
      config,
      attestationMode: 'p0-collected',
      client: createMockClient(scenario, () => clock),
      remoteUrl: bareDir,
      nowFn: () => clock,
    });
    expect(run2.committed).toBe(false);
    expect(git(bareDir, ['rev-parse', 'refs/heads/gitreceipt-data'])).toBe(shaAfterRun1);

    // Substantive title change -> commits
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
      attestationMode: 'p0-collected',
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
      attestationMode: 'p0-collected',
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
      attestationMode: 'p0-collected',
      client: createMockClient(scenarioRun2, () => clock),
      remoteUrl: bareDir,
      nowFn: () => clock,
    });
    expect(run2.committed).toBe(true);
    expect(run2.checkpointed).toBe(false);
    expect(run2.totalRecords).toBe(2);

    expect(diffRequests).toEqual([
      'https://api.github.com/repos/oss/year-2025/pulls/1',
      'https://api.github.com/repos/oss/huge-diff/pulls/2',
    ]);

    const record406 = RecordEnvelopeSchema.parse(
      JSON.parse(
        readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/records/PR_kwDO2026_406.json'),
      ),
    );
    expect(record406.statement?.predicate.pullRequest.diffStatus).toBe('too_large');
    expect(record406.statement?.subject[0]?.digest).toEqual({ gitCommit: '2'.repeat(40) });
  });
});

describe('Collector Stage 2 (P1 / L2) E2E pipeline: admission, signing, tamper defense, retract, 500+ PRs, offline snapshot', () => {
  it('L2 #1 (Addendum IV §3.1): tampered P0 record before upgrade is replaced by live API data or moved to retained-unverified.json, never enters signed tree as-is', async () => {
    const { bareDir } = createBareRepoWithMain();
    let clock = Date.parse('2026-02-01T02:00:00Z');

    const realPr = makePrNode({
      id: 'PR_kwDOReal1',
      number: 42,
      repoId: 9001,
      repoFullName: 'oss/real-repo',
      ownerId: 8001,
      title: 'fix: legitimate upstream patch',
      additions: 15,
      deletions: 3,
      createdAt: '2025-07-01T00:00:00Z',
      mergedAt: '2025-07-02T00:00:00Z',
    });

    const gonePrP0 = makePrNode({
      id: 'PR_kwDOGoneOld',
      number: 99,
      repoId: 9002,
      repoFullName: 'oss/deleted-repo',
      ownerId: 8002,
      title: 'old contribution to deleted repo',
      createdAt: '2025-05-01T00:00:00Z',
      mergedAt: '2025-05-02T00:00:00Z',
    });

    const stolenPrP0 = makePrNode({
      id: 'PR_kwDOStolenAuthor',
      number: 77,
      repoId: 9003,
      repoFullName: 'oss/other-author-repo',
      ownerId: 8003,
      title: 'claimed someone else PR in P0',
      createdAt: '2025-06-01T00:00:00Z',
      mergedAt: '2025-06-02T00:00:00Z',
    });

    const config = loadCollectorConfig({
      GITHUB_REPOSITORY_OWNER_ID: '1001',
      GITHUB_REPOSITORY: 'alice/alice',
      GITHUB_TOKEN: 'ghs_e2e_token',
      INPUT_INCLUDE_STATS_ONLY: 'false',
    });

    // Step 1: Seed P0 branch with 3 records
    await runCollectorPipeline({
      config,
      attestationMode: 'p0-collected',
      client: createMockClient({ mergedPrs: [realPr, gonePrP0, stolenPrP0] }, () => clock),
      remoteUrl: bareDir,
      nowFn: () => clock,
    });

    // Step 2: Adversarially tamper `PR_kwDOReal1` in P0 before P1 upgrade!
    mutateOrphanBranch(
      bareDir,
      (workDir) => {
        const recordPath = join(workDir, 'ledger', 'records', 'PR_kwDOReal1.json');
        const tampered = RecordEnvelopeSchema.parse(
          JSON.parse(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/records/PR_kwDOReal1.json')),
        );
        const mutable = structuredClone(tampered);
        if (mutable.statement !== null) {
          mutable.statement.predicate.pullRequest.title = 'TAMPERED FAKE TITLE';
          mutable.statement.predicate.pullRequest.additions = 999_999;
          mutable.statement.subject[0]!.digest = {
            sha256: 'f'.repeat(64),
            sha384: 'f'.repeat(96),
            sha3_256: 'f'.repeat(64),
          };
        }
        writeFileSync(recordPath, `${JSON.stringify(mutable, null, 2)}\n`, 'utf8');
      },
      'tamper: forge P0 record before P1 migration',
    );

    // Step 3: Run P1 upgrade (`attestationMode` defaults to `'p1-attested'`)!
    // Live GitHub API returns:
    // - PR_kwDOReal1: real live data (NOT tampered!)
    // - PR_kwDOGoneOld: NOT_FOUND on GraphQL + 404 on REST -> retained-unverified (upstream_inaccessible)
    // - PR_kwDOStolenAuthor: live node shows author.databaseId === 9999 (!== 1001) -> retained-unverified (author_mismatch)
    clock += 86_400_000;
    const crypto = createDeterministicP1CryptoHarness({ nowFn: () => clock });
    const upgradeScenario: MockGitHubScenario = {
      mergedPrs: [realPr],
      reverifyNodesById: {
        PR_kwDOReal1: realPr,
        PR_kwDOGoneOld: null,
        PR_kwDOStolenAuthor: makePrNode({
          id: 'PR_kwDOStolenAuthor',
          number: 77,
          repoId: 9003,
          repoFullName: 'oss/other-author-repo',
          ownerId: 8003,
          authorId: 9999, // someone else's PR!
        }),
      },
      restRepos: {
        'oss/deleted-repo': { status: 404, body: { message: 'Not Found' } },
      },
    };

    const result = await runCollectorPipeline({
      config,
      // Default attestationMode === 'p1-attested'
      client: createMockClient(upgradeScenario, () => clock),
      remoteUrl: bareDir,
      nowFn: () => clock,
      signHeadStatementFn: crypto.signHeadStatementFn,
      getCurrentRunnerOidcFn: crypto.getCurrentRunnerOidcFn,
      bundleVerifier: crypto.bundleVerifier,
      // Note: DEFAULT_ALGORITHM_POLICY has empty releases — proves Day-2 self-trust works too!
    });

    expect(result.attestationMode).toBe('p1-attested');
    expect(result.committed).toBe(true);
    expect(result.headSeq).toBe(1);
    expect(result.signatureCalls).toBe(1);
    expect(result.totalRecords).toBe(1);
    expect(result.retainedUnverifiedCount).toBe(2);

    // Tampered P0 record was completely replaced by live API data & real diff hash!
    const attestedRecord = RecordEnvelopeSchema.parse(
      JSON.parse(
        readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/records/PR_kwDOReal1.json'),
      ),
    );
    expect(attestedRecord.statement?.predicate.pullRequest.title).toBe(
      'fix: legitimate upstream patch',
    );
    expect(attestedRecord.statement?.predicate.pullRequest.additions).toBe(15);
    expect(attestedRecord.statement?.predicate.collector.workflowSha).toBe(TEST_RELEASE_SHA);
    expect(attestedRecord.statement?.predicate.collector.workflowRef).toBe(TEST_WORKFLOW_REF);
    const subjDigest = attestedRecord.statement?.subject[0]?.digest;
    expect(subjDigest && 'sha256' in subjDigest ? subjDigest.sha256 : null).not.toBe(
      'f'.repeat(64),
    );

    // Unverified P0 records were removed from ledger/records/, excluded from index/leaves, and moved to retained-unverified.json!
    const branchFiles = listBareFiles(bareDir, 'gitreceipt-data');
    expect(branchFiles).toContain('ledger/records/PR_kwDOReal1.json');
    expect(branchFiles).not.toContain('ledger/records/PR_kwDOGoneOld.json');
    expect(branchFiles).not.toContain('ledger/records/PR_kwDOStolenAuthor.json');
    expect(branchFiles).toContain('ledger/head.json');
    expect(branchFiles).toContain('ledger/leaves.json');
    expect(branchFiles).toContain('ledger/snapshot-bundle.json');
    expect(branchFiles).toContain('ledger/retained-unverified.json');

    const retained = RetainedUnverifiedLedgerSchema.parse(
      JSON.parse(
        readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/retained-unverified.json'),
      ),
    );
    expect(retained.entries.map((e) => `${e.recordId}:${e.reason}`)).toEqual([
      'PR_kwDOGoneOld:upstream_inaccessible',
      'PR_kwDOStolenAuthor:author_mismatch',
    ]);

    const manifest = ManifestSchema.parse(
      JSON.parse(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/manifest.json')),
    );
    expect(manifest.attestationMode).toBe('p1-attested');
    expect(manifest.stats.attestedMergedPRs).toBe(1);
    expect(manifest.stats.retainedUnverifiedCount).toBe(2);

    const lightSvg = readBareFile(bareDir, 'refs/heads/gitreceipt-data:cards/summary-light.svg');
    expect(lightSvg).toContain('SIGSTORE · HEAD #1');
    expect(lightSvg).toContain('Mode: p1-attested');
    expect(lightSvg).toContain(result.headDigest!.slice(0, 8));
  });

  it('L2 #2 (Addendum IV §3.2): tampered signed P1 statement, leaves.json, or unauthorized deletion causes incremental sync to REFUSE publishing and leave previous SVGs intact', async () => {
    const { bareDir } = createBareRepoWithMain();
    let clock = Date.parse('2026-02-05T02:00:00Z');
    const crypto = createDeterministicP1CryptoHarness({ nowFn: () => clock });

    const pr1 = makePrNode({
      id: 'PR_kwDOP1Signed1',
      number: 1,
      repoId: 9101,
      repoFullName: 'oss/signed-repo',
      ownerId: 8101,
      createdAt: '2025-10-01T00:00:00Z',
      mergedAt: '2025-10-02T00:00:00Z',
    });

    const config = loadCollectorConfig({
      GITHUB_REPOSITORY_OWNER_ID: '1001',
      GITHUB_REPOSITORY: 'alice/alice',
      GITHUB_TOKEN: 'ghs_e2e_token',
      INPUT_INCLUDE_STATS_ONLY: 'false',
    });

    // Run 1: Clean P1 initial attestation (headSeq = 1)
    const run1 = await runCollectorPipeline({
      config,
      client: createMockClient({ mergedPrs: [pr1] }, () => clock),
      remoteUrl: bareDir,
      nowFn: () => clock,
      signHeadStatementFn: crypto.signHeadStatementFn,
      getCurrentRunnerOidcFn: crypto.getCurrentRunnerOidcFn,
      bundleVerifier: crypto.bundleVerifier,
    });
    expect(run1.headSeq).toBe(1);
    expect(run1.signatureCalls).toBe(1);

    const cleanSvgLight = readBareFile(
      bareDir,
      'refs/heads/gitreceipt-data:cards/summary-light.svg',
    );
    const cleanRecordRaw = readBareFile(
      bareDir,
      'refs/heads/gitreceipt-data:ledger/records/PR_kwDOP1Signed1.json',
    );
    const cleanLeavesRaw = readBareFile(
      bareDir,
      'refs/heads/gitreceipt-data:ledger/leaves.json',
    );

    // Attack A: Tamper signed statement on disk
    const tamperedStmtSha = mutateOrphanBranch(
      bareDir,
      (workDir) => {
        const parsed = RecordEnvelopeSchema.parse(JSON.parse(cleanRecordRaw));
        const mutated = structuredClone(parsed);
        mutated.statement!.predicate.pullRequest.title = 'TAMPERED SIGNED STATEMENT';
        writeFileSync(
          join(workDir, 'ledger', 'records', 'PR_kwDOP1Signed1.json'),
          `${JSON.stringify(mutated, null, 2)}\n`,
          'utf8',
        );
      },
      'attack: tamper signed statement',
    );

    clock += 86_400_000;
    crypto.resetSignCalls();
    await expect(
      runCollectorPipeline({
        config,
        client: createMockClient({ mergedPrs: [pr1] }, () => clock),
        remoteUrl: bareDir,
        nowFn: () => clock,
        signHeadStatementFn: crypto.signHeadStatementFn,
        getCurrentRunnerOidcFn: crypto.getCurrentRunnerOidcFn,
        bundleVerifier: crypto.bundleVerifier,
      }),
    ).rejects.toThrow(/previous P1 ledger verification failed/i);

    expect(crypto.getSignCalls()).toBe(0);
    expect(git(bareDir, ['rev-parse', 'refs/heads/gitreceipt-data'])).toBe(tamperedStmtSha);
    expect(readBareFile(bareDir, 'refs/heads/gitreceipt-data:cards/summary-light.svg')).toBe(
      cleanSvgLight,
    );

    // Attack B: Restore clean statement, tamper leaves.json
    const tamperedLeavesSha = mutateOrphanBranch(
      bareDir,
      (workDir) => {
        writeFileSync(
          join(workDir, 'ledger', 'records', 'PR_kwDOP1Signed1.json'),
          `${cleanRecordRaw}\n`,
          'utf8',
        );
        const leaves = LeavesFileSchema.parse(JSON.parse(cleanLeavesRaw));
        leaves.leaves[0]!.leafDigest = '0'.repeat(64);
        writeFileSync(
          join(workDir, 'ledger', 'leaves.json'),
          `${JSON.stringify(leaves, null, 2)}\n`,
          'utf8',
        );
      },
      'attack: tamper leaves.json',
    );

    clock += 86_400_000;
    crypto.resetSignCalls();
    await expect(
      runCollectorPipeline({
        config,
        client: createMockClient({ mergedPrs: [pr1] }, () => clock),
        remoteUrl: bareDir,
        nowFn: () => clock,
        signHeadStatementFn: crypto.signHeadStatementFn,
        getCurrentRunnerOidcFn: crypto.getCurrentRunnerOidcFn,
        bundleVerifier: crypto.bundleVerifier,
      }),
    ).rejects.toThrow(/previous P1 ledger verification failed/i);

    expect(crypto.getSignCalls()).toBe(0);
    expect(git(bareDir, ['rev-parse', 'refs/heads/gitreceipt-data'])).toBe(tamperedLeavesSha);

    // Attack C: Restore leaves.json, delete record WITHOUT matching tombstone
    const deletedWithoutTombstoneSha = mutateOrphanBranch(
      bareDir,
      (workDir) => {
        writeFileSync(join(workDir, 'ledger', 'leaves.json'), `${cleanLeavesRaw}\n`, 'utf8');
        rmSync(join(workDir, 'ledger', 'records', 'PR_kwDOP1Signed1.json'));
      },
      'attack: delete record without tombstone',
    );

    clock += 86_400_000;
    crypto.resetSignCalls();
    await expect(
      runCollectorPipeline({
        config,
        client: createMockClient({ mergedPrs: [pr1] }, () => clock),
        remoteUrl: bareDir,
        nowFn: () => clock,
        signHeadStatementFn: crypto.signHeadStatementFn,
        getCurrentRunnerOidcFn: crypto.getCurrentRunnerOidcFn,
        bundleVerifier: crypto.bundleVerifier,
      }),
    ).rejects.toThrow(/previous P1 ledger verification failed/i);

    expect(crypto.getSignCalls()).toBe(0);
    expect(git(bareDir, ['rev-parse', 'refs/heads/gitreceipt-data'])).toBe(
      deletedWithoutTombstoneSha,
    );
  });

  it('L2 #3 (Retract lifecycle): validates pending tombstone, drops retracted record, signs headSeq + 1, and refuses to re-collect retracted recordId', async () => {
    const { bareDir } = createBareRepoWithMain();
    let clock = Date.parse('2026-02-10T02:00:00Z');
    const crypto = createDeterministicP1CryptoHarness({ nowFn: () => clock });

    const prKeep = makePrNode({
      id: 'PR_kwDOKeep1',
      number: 1,
      repoId: 9201,
      repoFullName: 'oss/keep-repo',
      ownerId: 8201,
      createdAt: '2025-09-01T00:00:00Z',
      mergedAt: '2025-09-02T00:00:00Z',
    });
    const prRetract = makePrNode({
      id: 'PR_kwDORetract2',
      number: 2,
      repoId: 9202,
      repoFullName: 'oss/retract-repo',
      ownerId: 8202,
      createdAt: '2025-09-05T00:00:00Z',
      mergedAt: '2025-09-06T00:00:00Z',
    });

    const config = loadCollectorConfig({
      GITHUB_REPOSITORY_OWNER_ID: '1001',
      GITHUB_REPOSITORY: 'alice/alice',
      GITHUB_TOKEN: 'ghs_e2e_token',
      INPUT_INCLUDE_STATS_ONLY: 'false',
    });

    // Run 1: Attest both PRs (headSeq = 1)
    const run1 = await runCollectorPipeline({
      config,
      client: createMockClient({ mergedPrs: [prKeep, prRetract] }, () => clock),
      remoteUrl: bareDir,
      nowFn: () => clock,
      signHeadStatementFn: crypto.signHeadStatementFn,
      getCurrentRunnerOidcFn: crypto.getCurrentRunnerOidcFn,
      bundleVerifier: crypto.bundleVerifier,
    });
    expect(run1.headSeq).toBe(1);
    expect(run1.totalRecords).toBe(2);

    const head1Digest = computeHeadBundleDigest(
      LedgerHeadEnvelopeSchema.parse(
        JSON.parse(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/head.json')),
      ),
    );
    const retractedRecord = RecordEnvelopeSchema.parse(
      JSON.parse(
        readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/records/PR_kwDORetract2.json'),
      ),
    );
    const previousLeafDigest = computeStatementLeafDigest(retractedRecord.statement);

    // Simulate `gitreceipt retract PR_kwDORetract2 --reason=privacy` (IMPLEMENTATION_PLAN §2.6):
    // Delete record file and write tombstone WITHOUT modifying head/leaves/index/manifest.
    mutateOrphanBranch(
      bareDir,
      (workDir) => {
        rmSync(join(workDir, 'ledger', 'records', 'PR_kwDORetract2.json'));
        const tombstone = TombstoneSchema.parse({
          schema: SCHEMA_URIS.tombstone,
          recordId: 'PR_kwDORetract2',
          retractedAt: '2026-02-11T00:00:00Z',
          reason: 'privacy',
          previousLeafDigest,
        });
        execFileSync('mkdir', ['-p', join(workDir, 'ledger', 'tombstones')]);
        writeFileSync(
          join(workDir, 'ledger', 'tombstones', 'PR_kwDORetract2.json'),
          `${JSON.stringify(tombstone, null, 2)}\n`,
          'utf8',
        );
      },
      'chore(gitreceipt): retract PR_kwDORetract2',
    );

    // Run 2: Next incremental sync sees pending tombstone, validates prevHead via previousLeafDigest,
    // formally drops PR_kwDORetract2 (even though GitHub API still returns it!), and signs headSeq = 2!
    clock += 86_400_000;
    crypto.resetSignCalls();
    const run2 = await runCollectorPipeline({
      config,
      client: createMockClient({ mergedPrs: [prKeep, prRetract] }, () => clock),
      remoteUrl: bareDir,
      nowFn: () => clock,
      signHeadStatementFn: crypto.signHeadStatementFn,
      getCurrentRunnerOidcFn: crypto.getCurrentRunnerOidcFn,
      bundleVerifier: crypto.bundleVerifier,
    });

    expect(run2.committed).toBe(true);
    expect(run2.headSeq).toBe(2);
    expect(run2.signatureCalls).toBe(1);
    expect(run2.appliedPendingTombstones).toBe(1);
    expect(run2.totalRecords).toBe(1);

    const indexAfterRetract = ProofIndexSchema.parse(
      JSON.parse(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/index.json')),
    );
    expect(indexAfterRetract.map((e) => e.recordId)).toEqual(['PR_kwDOKeep1']);

    const leavesAfterRetract = LeavesFileSchema.parse(
      JSON.parse(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/leaves.json')),
    );
    expect(leavesAfterRetract.leaves.map((l) => l.recordId)).toEqual(['PR_kwDOKeep1']);

    const snapshotAfterRetract = SnapshotBundleSchema.parse(
      JSON.parse(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/snapshot-bundle.json')),
    );
    expect(snapshotAfterRetract.tombstones.map((t) => t.recordId)).toEqual(['PR_kwDORetract2']);
    expect(snapshotAfterRetract.records.map((r) => r.recordId)).toEqual(['PR_kwDOKeep1']);

    const head2Verification = await verifySnapshotBundle(snapshotAfterRetract, {
      policy: crypto.policyWithRelease,
      bundleVerifier: crypto.bundleVerifier,
      now: new Date(clock).toISOString(),
      offline: true,
    });
    expect(head2Verification.overallGrade).toBe('partial');
    expect(head2Verification.ledger.headSeq).toBe(2);
    expect(head2Verification.ledger.headStatus).toBe('consistent');

    // Verify prevHeadDigest chain points directly to headSeq 1
    const head2Payload = JSON.parse(
      Buffer.from(
        (snapshotAfterRetract.head.bundle['dsseEnvelope'] as { payload: string }).payload,
        'base64',
      ).toString('utf8'),
    ) as LedgerHeadStatement;
    expect(head2Payload.predicate.prevHeadDigest).toBe(head1Digest);

    // Run 3: Subsequent incremental sync with no new PRs validates applied tombstone cleanly & exits silently
    clock += 86_400_000;
    crypto.resetSignCalls();
    const run3 = await runCollectorPipeline({
      config,
      client: createMockClient({ mergedPrs: [prKeep, prRetract] }, () => clock),
      remoteUrl: bareDir,
      nowFn: () => clock,
      signHeadStatementFn: crypto.signHeadStatementFn,
      getCurrentRunnerOidcFn: crypto.getCurrentRunnerOidcFn,
      bundleVerifier: crypto.bundleVerifier,
    });
    expect(run3.committed).toBe(false);
    expect(run3.signatureCalls).toBe(0);
    expect(run3.totalRecords).toBe(1);
  });

  it('L2 #4 & #5: 500+ PR backfill invokes signHeadStatement exactly ONCE, matches Merkle root, and passes air-gapped offline snapshot verification', async () => {
    const { bareDir } = createBareRepoWithMain();
    const nowMs = Date.parse('2026-03-01T02:00:00Z');
    const crypto = createDeterministicP1CryptoHarness({ nowFn: () => nowMs });

    // Generate 520 external merged PRs across 2025..2026
    const totalPrs = 520;
    const prs: Record<string, unknown>[] = [];
    for (let i = 1; i <= totalPrs; i += 1) {
      const year = i <= 400 ? '2025' : '2026';
      const month = String(((i - 1) % 12) + 1).padStart(2, '0');
      const day = String(((i - 1) % 28) + 1).padStart(2, '0');
      const repoIdx = (i % 25) + 1;
      prs.push(
        makePrNode({
          id: `PR_kwDOBulk_${String(i).padStart(4, '0')}`,
          number: i,
          repoId: 10_000 + repoIdx,
          repoFullName: `bulk-org/repo-${repoIdx}`,
          ownerId: 99_000 + repoIdx,
          stars: 100 + repoIdx * 10,
          createdAt: `${year}-${month}-${day}T08:00:00Z`,
          mergedAt: `${year}-${month}-${day}T12:00:00Z`,
        }),
      );
    }

    const config = loadCollectorConfig({
      GITHUB_REPOSITORY_OWNER_ID: '1001',
      GITHUB_REPOSITORY: 'alice/alice',
      GITHUB_TOKEN: 'ghs_e2e_token',
      INPUT_INCLUDE_STATS_ONLY: 'false',
    });

    const result = await runCollectorPipeline({
      config,
      client: createMockClient({ mergedPrs: prs }, () => nowMs),
      remoteUrl: bareDir,
      nowFn: () => nowMs,
      signHeadStatementFn: crypto.signHeadStatementFn,
      getCurrentRunnerOidcFn: crypto.getCurrentRunnerOidcFn,
      bundleVerifier: crypto.bundleVerifier,
    });

    expect(result.committed).toBe(true);
    expect(result.totalRecords).toBe(520);
    // Single-signature invariant: strictly ONE Sigstore call for all 520 PRs!
    expect(result.signatureCalls).toBe(1);
    expect(crypto.getSignCalls()).toBe(1);

    const leavesFile = LeavesFileSchema.parse(
      JSON.parse(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/leaves.json')),
    );
    expect(leavesFile.leaves).toHaveLength(520);

    const headEnvelope = LedgerHeadEnvelopeSchema.parse(
      JSON.parse(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/head.json')),
    );
    const decodedHead = JSON.parse(
      Buffer.from(
        (headEnvelope.bundle['dsseEnvelope'] as { payload: string }).payload,
        'base64',
      ).toString('utf8'),
    ) as LedgerHeadStatement;
    const recomputed = computeRecordsMerkleRoot(leavesFile.leaves);
    expect(recomputed.merkleRoot).toBe(decodedHead.predicate.recordsMerkleRoot);
    expect(decodedHead.predicate.recordCount).toBe(520);

    // Extract snapshot-bundle.json to a completely isolated air-gapped directory and verify independently!
    const airGappedDir = createTempDir('gitreceipt-airgapped-');
    const rawSnapshotText = readBareFile(
      bareDir,
      'refs/heads/gitreceipt-data:ledger/snapshot-bundle.json',
    );
    const snapshotFilePath = join(airGappedDir, 'snapshot-bundle.json');
    writeFileSync(snapshotFilePath, rawSnapshotText, 'utf8');

    const loadedSnapshot = JSON.parse(rawSnapshotText) as Record<string, unknown>;
    // Ensure snapshot-bundle NEVER embeds trust roots or algorithm policy
    expect('trustedRoot' in loadedSnapshot).toBe(false);
    expect('policy' in loadedSnapshot).toBe(false);

    const offlineReport = await verifySnapshotBundle(loadedSnapshot, {
      policy: crypto.policyWithRelease,
      bundleVerifier: crypto.bundleVerifier,
      now: '2026-03-02T00:00:00Z',
      offline: true,
    });

    expect(offlineReport.overallGrade).toBe('partial');
    expect(offlineReport.claimScope).toBe('snapshot_membership');
    expect(offlineReport.ledger.headStatus).toBe('consistent');
    expect(offlineReport.ledger.headSeq).toBe(1);
    expect(offlineReport.ledger.verifiedRecordCount).toBe(520);
    expect(offlineReport.warnings).toContain('NO_TEMPORAL_ANCHOR');

    // Injecting forged policy/trust root into snapshot-bundle MUST be rejected by strict schema
    const poisonedReport = await verifySnapshotBundle(
      { ...loadedSnapshot, policy: crypto.policyWithRelease },
      {
        policy: DEFAULT_ALGORITHM_POLICY,
        bundleVerifier: crypto.bundleVerifier,
        now: '2026-03-02T00:00:00Z',
        offline: true,
      },
    );
    expect(poisonedReport.overallGrade).toBe('invalid');
  });

  it('L2 failure guards: aborts without overwriting remote branch on transient 503 during P0->P1 hint re-verification OR pre-push self-verification failure', async () => {
    const { bareDir } = createBareRepoWithMain();
    let clock = Date.parse('2026-02-20T02:00:00Z');

    const pr1 = makePrNode({
      id: 'PR_kwDOTransientHint',
      number: 5,
      repoId: 9401,
      repoFullName: 'oss/flaky-upstream',
      ownerId: 8401,
    });

    const config = loadCollectorConfig({
      GITHUB_REPOSITORY_OWNER_ID: '1001',
      GITHUB_REPOSITORY: 'alice/alice',
      GITHUB_TOKEN: 'ghs_e2e_token',
      INPUT_INCLUDE_STATS_ONLY: 'false',
    });

    // Seed P0 branch first
    await runCollectorPipeline({
      config,
      attestationMode: 'p0-collected',
      client: createMockClient({ mergedPrs: [pr1] }, () => clock),
      remoteUrl: bareDir,
      nowFn: () => clock,
    });
    const p0Sha = git(bareDir, ['rev-parse', 'refs/heads/gitreceipt-data']);
    const p0Svg = readBareFile(bareDir, 'refs/heads/gitreceipt-data:cards/summary-light.svg');

    // Guard 1: Transient REST 503 while confirming null P0 hint MUST throw (never move to retained-unverified or overwrite P0 cards!)
    clock += 86_400_000;
    const crypto = createDeterministicP1CryptoHarness({ nowFn: () => clock });
    await expect(
      runCollectorPipeline({
        config,
        client: createMockClient(
          {
            mergedPrs: [],
            reverifyNodesById: { PR_kwDOTransientHint: null },
            restRepos: { 'oss/flaky-upstream': { status: 503 } },
          },
          () => clock,
        ),
        remoteUrl: bareDir,
        nowFn: () => clock,
        signHeadStatementFn: crypto.signHeadStatementFn,
        getCurrentRunnerOidcFn: crypto.getCurrentRunnerOidcFn,
        bundleVerifier: crypto.bundleVerifier,
      }),
    ).rejects.toThrow(/Transient GitHub error HTTP 503/i);
    expect(git(bareDir, ['rev-parse', 'refs/heads/gitreceipt-data'])).toBe(p0Sha);

    // Guard 2: Pre-push self-verification failure (signer produces bundle with mismatched ownerId)
    // MUST abort before push and include collectorReason=owner_id_mismatch!
    const badCrypto = createDeterministicP1CryptoHarness({
      ownerId: 9999, // does NOT match contributor 1001!
      nowFn: () => clock,
    });
    await expect(
      runCollectorPipeline({
        config,
        client: createMockClient({ mergedPrs: [pr1], reverifyNodesById: { PR_kwDOTransientHint: pr1 } }, () => clock),
        remoteUrl: bareDir,
        nowFn: () => clock,
        signHeadStatementFn: badCrypto.signHeadStatementFn,
        getCurrentRunnerOidcFn: badCrypto.getCurrentRunnerOidcFn,
        bundleVerifier: badCrypto.bundleVerifier,
      }),
    ).rejects.toThrow(/Pre-push self-verification failed[\s\S]*collectorReason=owner_id_mismatch/i);

    // Guard 3: Untrusted workflow ref (e.g. attacker copying dist/index.js into another repo)
    // MUST abort before push and log collectorReason=untrusted_workflow_ref!
    const evilWorkflowRef = `https://github.com/attacker/evil-repo/.github/workflows/sync.yml@${TEST_RELEASE_SHA}`;
    const untrustedCrypto = createDeterministicP1CryptoHarness({
      workflowRef: evilWorkflowRef,
      nowFn: () => clock,
    });
    await expect(
      runCollectorPipeline({
        config,
        client: createMockClient({ mergedPrs: [pr1], reverifyNodesById: { PR_kwDOTransientHint: pr1 } }, () => clock),
        remoteUrl: bareDir,
        nowFn: () => clock,
        signHeadStatementFn: untrustedCrypto.signHeadStatementFn,
        getCurrentRunnerOidcFn: untrustedCrypto.getCurrentRunnerOidcFn,
        bundleVerifier: untrustedCrypto.bundleVerifier,
      }),
    ).rejects.toThrow(/Pre-push self-verification failed[\s\S]*collectorReason=untrusted_workflow_ref/i);

    expect(git(bareDir, ['rev-parse', 'refs/heads/gitreceipt-data'])).toBe(p0Sha);
    expect(readBareFile(bareDir, 'refs/heads/gitreceipt-data:cards/summary-light.svg')).toBe(p0Svg);
  });

  it('L2 domain isolation: P1 stats-only update commits with signatureCalls === 0, leaves head.json/manifest.json/snapshot-bundle.json untouched, and passes verifyLedgerDirectory', async () => {
    const { bareDir } = createBareRepoWithMain();
    let clock = Date.parse('2026-03-05T02:00:00Z');
    const crypto = createDeterministicP1CryptoHarness({ nowFn: () => clock });

    const prMerged = makePrNode({
      id: 'PR_kwDODomainIso1',
      number: 1,
      repoId: 9501,
      repoFullName: 'oss/domain-iso',
      ownerId: 8501,
      createdAt: '2025-11-01T00:00:00Z',
      mergedAt: '2025-11-01T04:00:00Z',
    });

    const scenario: MockGitHubScenario = {
      mergedPrs: [prMerged],
      statsOnlyPrs: [
        makePrNode({
          id: 'PR_kwDOOpenIso1',
          number: 2,
          repoId: 9502,
          repoFullName: 'oss/open-iso',
          ownerId: 8502,
          state: 'OPEN',
          title: 'WIP: initial draft',
        }),
      ],
    };

    const config = loadCollectorConfig({
      GITHUB_REPOSITORY_OWNER_ID: '1001',
      GITHUB_REPOSITORY: 'alice/alice',
      GITHUB_TOKEN: 'ghs_e2e_token',
      INPUT_INCLUDE_STATS_ONLY: 'true',
      INPUT_SHOW_STATS: 'true',
    });

    // Run 1: Initial P1 attestation (headSeq = 1, signatureCalls = 1)
    const run1 = await runCollectorPipeline({
      config,
      client: createMockClient(scenario, () => clock),
      remoteUrl: bareDir,
      nowFn: () => clock,
      signHeadStatementFn: crypto.signHeadStatementFn,
      getCurrentRunnerOidcFn: crypto.getCurrentRunnerOidcFn,
      bundleVerifier: crypto.bundleVerifier,
    });
    expect(run1.committed).toBe(true);
    expect(run1.headSeq).toBe(1);
    expect(run1.signatureCalls).toBe(1);

    const headBefore = readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/head.json');
    const manifestBefore = readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/manifest.json');
    const indexBefore = readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/index.json');
    const leavesBefore = readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/leaves.json');
    const snapshotBefore = readBareFile(
      bareDir,
      'refs/heads/gitreceipt-data:ledger/snapshot-bundle.json',
    );
    const shaBefore = git(bareDir, ['rev-parse', 'refs/heads/gitreceipt-data']);

    // Run 2: Unsigned OPEN PR transitions to CLOSED (unmerged) -> changes merge rate from 100% to 50%,
    // while ZERO signed proof-domain changes occurred!
    clock += 86_400_000;
    crypto.resetSignCalls();
    scenario.statsOnlyPrs = [
      makePrNode({
        id: 'PR_kwDOOpenIso1',
        number: 2,
        repoId: 9502,
        repoFullName: 'oss/open-iso',
        ownerId: 8502,
        state: 'CLOSED',
        title: 'Closed without merge',
        closedAt: '2026-03-06T00:00:00Z',
      }),
    ];

    const run2 = await runCollectorPipeline({
      config,
      client: createMockClient(scenario, () => clock),
      remoteUrl: bareDir,
      nowFn: () => clock,
      signHeadStatementFn: crypto.signHeadStatementFn,
      getCurrentRunnerOidcFn: crypto.getCurrentRunnerOidcFn,
      bundleVerifier: crypto.bundleVerifier,
    });

    expect(run2.committed).toBe(true);
    expect(run2.statsOnlyChanged).toBe(true);
    expect(run2.signatureCalls).toBe(0);
    expect(crypto.getSignCalls()).toBe(0);
    expect(run2.headSeq).toBe(1);
    expect(run2.headDigest).toBe(run1.headDigest);
    expect(git(bareDir, ['rev-parse', 'refs/heads/gitreceipt-data'])).not.toBe(shaBefore);

    // Every single signed proof-domain file MUST be byte-for-byte identical!
    expect(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/head.json')).toBe(headBefore);
    expect(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/manifest.json')).toBe(
      manifestBefore,
    );
    expect(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/index.json')).toBe(indexBefore);
    expect(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/leaves.json')).toBe(
      leavesBefore,
    );
    expect(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/snapshot-bundle.json')).toBe(
      snapshotBefore,
    );

    // Unsigned stats-only.json & SVGs updated cleanly
    const updatedStats = StatsOnlyLedgerSchema.parse(
      JSON.parse(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/stats-only.json')),
    );
    expect(updatedStats.summary.closedUnmergedCount).toBe(1);
    expect(updatedStats.summary.mergeRate).toBe(0.5);
    const updatedLightSvg = readBareFile(
      bareDir,
      'refs/heads/gitreceipt-data:cards/summary-light.svg',
    );
    expect(updatedLightSvg).toContain('50%');
    expect(updatedLightSvg).toContain(run1.headDigest!.slice(0, 8));

    // Checkout gitreceipt-data and verify with verifyLedgerDirectory independently!
    const verifyDir = createTempDir('gitreceipt-verify-aux-');
    git(verifyDir, ['clone', '--branch', 'gitreceipt-data', bareDir, '.']);
    const dirReport = await verifyLedgerDirectory(verifyDir, {
      policy: crypto.policyWithRelease,
      bundleVerifier: crypto.bundleVerifier,
      now: new Date(clock).toISOString(),
      offline: true,
    });
    expect(dirReport.overallGrade).toBe('partial');
    expect(dirReport.ledger.headStatus).toBe('consistent');
    expect(dirReport.ledger.headSeq).toBe(1);
    expect(dirReport.ledger.verifiedRecordCount).toBe(1);
  });

  it('renders all 4 supported themes (receipt, github, emission, rail) end-to-end with valid safe SVGs', async () => {
    const { bareDir } = createBareRepoWithMain();
    let clock = Date.parse('2026-03-10T02:00:00Z');
    const crypto = createDeterministicP1CryptoHarness({ nowFn: () => clock });

    const pr = makePrNode({
      id: 'PR_kwDOTheme1',
      number: 1,
      repoId: 9601,
      repoFullName: 'oss/theme-showcase',
      ownerId: 8601,
      createdAt: '2025-11-01T00:00:00Z',
      mergedAt: '2025-11-02T00:00:00Z',
    });

    const expectedWidths: Record<'receipt' | 'github' | 'emission' | 'rail', string> = {
      receipt: 'width="348"',
      github: 'width="780"',
      emission: 'width="780"',
      rail: 'width="780"',
    };

    for (const theme of ['receipt', 'github', 'emission', 'rail'] as const) {
      const config = loadCollectorConfig({
        GITHUB_REPOSITORY_OWNER_ID: '1001',
        GITHUB_REPOSITORY: 'alice/alice',
        GITHUB_TOKEN: 'ghs_e2e_token',
        INPUT_THEME: theme,
        INPUT_INCLUDE_STATS_ONLY: 'false',
      });

      const res = await runCollectorPipeline({
        config,
        client: createMockClient({ mergedPrs: [pr] }, () => clock),
        remoteUrl: bareDir,
        nowFn: () => clock,
        signHeadStatementFn: crypto.signHeadStatementFn,
        getCurrentRunnerOidcFn: crypto.getCurrentRunnerOidcFn,
        bundleVerifier: crypto.bundleVerifier,
      });

      expect(res.committed).toBe(true);
      const manifest = ManifestSchema.parse(
        JSON.parse(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/manifest.json')),
      );
      expect(manifest.displayFilters.theme).toBe(theme);

      const lightSvg = readBareFile(bareDir, 'refs/heads/gitreceipt-data:cards/summary-light.svg');
      const darkSvg = readBareFile(bareDir, 'refs/heads/gitreceipt-data:cards/summary-dark.svg');
      expect(validateSvgSafety(lightSvg).ok).toBe(true);
      expect(validateSvgSafety(darkSvg).ok).toBe(true);
      expect(lightSvg).toContain(expectedWidths[theme]);
      expect(darkSvg).toContain(expectedWidths[theme]);

      clock += 60_000;
    }
  });

  it('v0.2 Full-Proof E2E: stamps OTS from >=2 calendars, collects real web-flow receipts, upgrades & backfills with signatureCalls === 0', async () => {
    const commitPr671 = JSON.parse(
      readFileSync(resolve(FIXTURES_RECEIPTS_DIR, 'github-commit-pr671-rsa4096.json'), 'utf8'),
    ) as { sha: string };
    const commitPr667 = JSON.parse(
      readFileSync(resolve(FIXTURES_RECEIPTS_DIR, 'github-commit-pr667-rsa4096.json'), 'utf8'),
    ) as { sha: string };

    const { bareDir } = createBareRepoWithMain();
    let clock = Date.parse('2026-12-19T02:00:00Z');
    const crypto = createDeterministicP1CryptoHarness({ nowFn: () => clock });

    const pr1 = makePrNode({
      id: 'PR_v02_1',
      number: 671,
      repoId: 9701,
      repoFullName: 'pur1fying/blue_archive_auto_script',
      ownerId: 8701,
      mergeCommitSha: commitPr671.sha,
      createdAt: '2026-12-17T00:00:00Z',
      mergedAt: '2026-12-18T06:08:09Z',
    });
    const pr2 = makePrNode({
      id: 'PR_v02_2',
      number: 667,
      repoId: 9701,
      repoFullName: 'pur1fying/blue_archive_auto_script',
      ownerId: 8701,
      mergeCommitSha: commitPr667.sha,
      createdAt: '2026-12-16T00:00:00Z',
      mergedAt: '2026-12-17T06:08:09Z',
    });

    const config = loadCollectorConfig({
      GITHUB_REPOSITORY_OWNER_ID: '1001',
      GITHUB_REPOSITORY: 'alice/alice',
      GITHUB_TOKEN: 'ghs_e2e_token',
      INPUT_INCLUDE_STATS_ONLY: 'false',
      INPUT_INCLUDE_ORIGIN_RECEIPT: 'true',
    });

    const calA = 'https://a.pool.opentimestamps.org';
    const calB = 'https://b.pool.opentimestamps.org';
    const pendingNodeA: OtsTimestampNode = {
      attestations: [],
      ops: [
        {
          op: { type: 'append', arg: new Uint8Array([0x01, 0x02, 0x03]) },
          next: {
            attestations: [],
            ops: [
              {
                op: { type: 'sha256' },
                next: {
                  attestations: [{ type: 'pending', uri: 'https://alice.btc.calendar.opentimestamps.org' }],
                  ops: [],
                },
              },
            ],
          },
        },
      ],
    };
    const pendingNodeB: OtsTimestampNode = {
      attestations: [],
      ops: [
        {
          op: { type: 'append', arg: new Uint8Array([0x04, 0x05, 0x06]) },
          next: {
            attestations: [],
            ops: [
              {
                op: { type: 'sha256' },
                next: {
                  attestations: [{ type: 'pending', uri: 'https://bob.btc.calendar.opentimestamps.org' }],
                  ops: [],
                },
              },
            ],
          },
        },
      ],
    };
    const upgradedCalendarExtension: OtsTimestampNode = {
      attestations: [],
      ops: [
        {
          op: { type: 'append', arg: new Uint8Array([0x99, 0x88]) },
          next: {
            attestations: [],
            ops: [
              {
                op: { type: 'sha256' },
                next: {
                  attestations: [{ type: 'pending', uri: 'https://finney.calendar.eternitywall.com' }],
                  ops: [],
                },
              },
            ],
          },
        },
      ],
    };

    const otsFetchRun1: FetchLike = async (input) => {
      const url = String(input);
      if (url === `${calA}/digest`) {
        return new Response(Buffer.from(serializeOtsTimestamp(pendingNodeA)), { status: 200 });
      }
      if (url === `${calB}/digest`) {
        return new Response(Buffer.from(serializeOtsTimestamp(pendingNodeB)), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    };

    // Run 1: Attest 2 PRs, stamp head-1.ots across 2 calendars, collect 1 receipt (maxReceiptsPerRun: 1)
    const run1 = await runCollectorPipeline({
      config,
      client: createMockClient(
        {
          mergedPrs: [pr1, pr2],
          gitCommits: {
            [commitPr671.sha]: { status: 200, body: commitPr671 },
            [commitPr667.sha]: { status: 200, body: commitPr667 },
          },
        },
        () => clock,
      ),
      remoteUrl: bareDir,
      nowFn: () => clock,
      signHeadStatementFn: crypto.signHeadStatementFn,
      getCurrentRunnerOidcFn: crypto.getCurrentRunnerOidcFn,
      bundleVerifier: crypto.bundleVerifier,
      enableOts: true,
      otsCalendars: [calA, calB],
      otsFetchFn: otsFetchRun1,
      maxReceiptsPerRun: 1,
    });

    expect(run1.committed).toBe(true);
    expect(run1.headSeq).toBe(1);
    expect(run1.signatureCalls).toBe(1);
    expect(run1.otsStampedHeadSeq).toBe(1);
    expect(run1.receiptsAdded).toBe(1);
    expect(run1.proofsChanged).toBe(true);
    expect(run1.receiptsChanged).toBe(true);

    const filesAfterRun1 = listBareFiles(bareDir, 'gitreceipt-data');
    expect(filesAfterRun1).toContain('proofs/head-1.ots');
    expect(filesAfterRun1).toContain('ledger/receipts/PR_v02_1.json');
    expect(filesAfterRun1).not.toContain('ledger/receipts/PR_v02_2.json');

    const otsRun1Bytes = readBareFileBytes(bareDir, 'refs/heads/gitreceipt-data:proofs/head-1.ots');
    const parsedOts1 = parseOtsFile(otsRun1Bytes);
    expect(Buffer.from(parsedOts1.fileDigest).toString('hex')).toBe(run1.headDigest);
    expect(extractOtsCommitments(parsedOts1).pendingAttestations).toHaveLength(2);

    const receipt1 = OriginReceiptFileSchema.parse(
      JSON.parse(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/receipts/PR_v02_1.json')),
    );
    expect(receipt1.commitSha).toBe(commitPr671.sha);

    const snap1 = SnapshotBundleSchema.parse(
      JSON.parse(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/snapshot-bundle.json')),
    );
    expect(snap1.schema).toBe(SCHEMA_URIS.snapshotBundleV02);
    expect(snap1.proofs?.heads).toHaveLength(1);
    expect(snap1.proofs?.heads[0]?.status).toBe('pending');
    expect(snap1.receipts?.map((r) => r.recordId)).toEqual(['PR_v02_1']);

    const svgRun1 = readBareFile(bareDir, 'refs/heads/gitreceipt-data:cards/summary-light.svg');
    expect(svgRun1).toContain('anchoring');
    expect(svgRun1).toContain('1/2 GPG');
    expect(readBareFile(bareDir, 'refs/heads/gitreceipt-data:cards/compact-light.svg')).toContain('1/2 GPG');

    // Capture exact byte snapshots of EVERY signed proof-domain file after Run 1
    const headBefore = readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/head.json');
    const manifestBefore = readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/manifest.json');
    const indexBefore = readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/index.json');
    const leavesBefore = readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/leaves.json');
    const rec1Before = readBareFile(
      bareDir,
      'refs/heads/gitreceipt-data:ledger/records/PR_v02_1.json',
    );
    const rec2Before = readBareFile(
      bareDir,
      'refs/heads/gitreceipt-data:ledger/records/PR_v02_2.json',
    );

    // Run 2: Upgrade pending .ots via alice calendar + backfill PR_v02_2 receipt (NO new PRs)
    // MUST commit auxiliary updates with signatureCalls === 0 and byte-identical proof domain!
    clock += 86_400_000;
    crypto.resetSignCalls();
    const otsFetchRun2: FetchLike = async (input) => {
      const url = String(input);
      if (url.startsWith('https://alice.btc.calendar.opentimestamps.org/timestamp/')) {
        return new Response(Buffer.from(serializeOtsTimestamp(upgradedCalendarExtension)), {
          status: 200,
        });
      }
      return new Response('still pending', { status: 404 });
    };

    const run2 = await runCollectorPipeline({
      config,
      client: createMockClient(
        {
          mergedPrs: [pr1, pr2],
          gitCommits: {
            [commitPr671.sha]: { status: 200, body: commitPr671 },
            [commitPr667.sha]: { status: 200, body: commitPr667 },
          },
        },
        () => clock,
      ),
      remoteUrl: bareDir,
      nowFn: () => clock,
      signHeadStatementFn: crypto.signHeadStatementFn,
      getCurrentRunnerOidcFn: crypto.getCurrentRunnerOidcFn,
      bundleVerifier: crypto.bundleVerifier,
      enableOts: true,
      otsCalendars: [calA, calB],
      otsFetchFn: otsFetchRun2,
      maxReceiptsPerRun: 5,
    });

    expect(run2.committed).toBe(true);
    expect(run2.signatureCalls).toBe(0);
    expect(crypto.getSignCalls()).toBe(0);
    expect(run2.headSeq).toBe(1);
    expect(run2.headDigest).toBe(run1.headDigest);
    expect(run2.proofsChanged).toBe(true);
    expect(run2.otsUpgradedHeadSeqs).toEqual([1]);
    expect(run2.receiptsChanged).toBe(true);
    expect(run2.receiptsAdded).toBe(1);

    // Hard Zero Re-Sign Invariant: signed proof domain is byte-for-byte untouched!
    expect(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/head.json')).toBe(headBefore);
    expect(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/manifest.json')).toBe(
      manifestBefore,
    );
    expect(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/index.json')).toBe(indexBefore);
    expect(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/leaves.json')).toBe(
      leavesBefore,
    );
    expect(
      readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/records/PR_v02_1.json'),
    ).toBe(rec1Before);
    expect(
      readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/records/PR_v02_2.json'),
    ).toBe(rec2Before);

    // Upgraded .ots + second receipt + updated v0.2 snapshot + updated SVG (`2/2 GPG`) all present!
    const otsRun2Bytes = readBareFileBytes(bareDir, 'refs/heads/gitreceipt-data:proofs/head-1.ots');
    expect(Buffer.compare(otsRun1Bytes, otsRun2Bytes)).not.toBe(0);
    const commitments2 = extractOtsCommitments(parseOtsFile(otsRun2Bytes));
    expect(commitments2.pendingAttestations.some((p) => p.uri.includes('finney.calendar'))).toBe(
      true,
    );

    const filesAfterRun2 = listBareFiles(bareDir, 'gitreceipt-data');
    expect(filesAfterRun2).toContain('ledger/receipts/PR_v02_2.json');

    const svgRun2 = readBareFile(bareDir, 'refs/heads/gitreceipt-data:cards/summary-light.svg');
    expect(svgRun2).toContain('2/2 GPG');

    // Independent verifier validates the entire checked-out v0.2 ledger directory AND snapshot bundle
    const verifyDir = createTempDir('gitreceipt-verify-v02-');
    git(verifyDir, ['clone', '--branch', 'gitreceipt-data', bareDir, '.']);
    const dirReport = await verifyLedgerDirectory(verifyDir, {
      policy: crypto.policyWithRelease,
      bundleVerifier: crypto.bundleVerifier,
      now: new Date(clock).toISOString(),
      offline: true,
    });
    expect(dirReport.overallGrade).toBe('partial');
    expect(dirReport.ledger.headStatus).toBe('consistent');
    expect(dirReport.ledger.verifiedRecordCount).toBe(2);
    expect(dirReport.records.every((r) => r.dimensions.temporalAnchor.status === 'pending')).toBe(
      true,
    );
    expect(dirReport.records.every((r) => r.dimensions.originReceipt.status === 'verified')).toBe(
      true,
    );

    const snap2 = SnapshotBundleSchema.parse(
      JSON.parse(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/snapshot-bundle.json')),
    );
    const snap2Report = await verifySnapshotBundle(snap2, {
      policy: crypto.policyWithRelease,
      bundleVerifier: crypto.bundleVerifier,
      now: new Date(clock).toISOString(),
      offline: true,
    });
    expect(snap2Report.ledger.headStatus).toBe('consistent');
    expect(snap2Report.records.every((r) => r.dimensions.originReceipt.status === 'verified')).toBe(
      true,
    );
  });

  it('v0.2 calendar outage & opt-out: total OTS outage is non-fatal, next run backfills stamp with signatureCalls === 0, and include_origin_receipt=false skips git/commits', async () => {
    const { bareDir } = createBareRepoWithMain();
    let clock = Date.parse('2026-12-19T02:00:00Z');
    const crypto = createDeterministicP1CryptoHarness({ nowFn: () => clock });

    const pr = makePrNode({
      id: 'PR_v02_outage',
      number: 10,
      repoId: 9801,
      repoFullName: 'oss/resilient',
      ownerId: 8801,
      createdAt: '2026-12-10T00:00:00Z',
      mergedAt: '2026-12-11T00:00:00Z',
    });

    const config = loadCollectorConfig({
      GITHUB_REPOSITORY_OWNER_ID: '1001',
      GITHUB_REPOSITORY: 'alice/alice',
      GITHUB_TOKEN: 'ghs_e2e_token',
      INPUT_INCLUDE_STATS_ONLY: 'false',
      INPUT_INCLUDE_ORIGIN_RECEIPT: 'false',
    });

    const gitCommitRequests: string[] = [];

    // Run 1: All OTS calendars return 503 -> non-fatal publish, zero git/commits calls!
    const run1 = await runCollectorPipeline({
      config,
      client: createMockClient({ mergedPrs: [pr], gitCommitRequests }, () => clock),
      remoteUrl: bareDir,
      nowFn: () => clock,
      signHeadStatementFn: crypto.signHeadStatementFn,
      getCurrentRunnerOidcFn: crypto.getCurrentRunnerOidcFn,
      bundleVerifier: crypto.bundleVerifier,
      enableOts: true,
      otsFetchFn: async () => new Response('outage', { status: 503 }),
    });

    expect(run1.committed).toBe(true);
    expect(run1.signatureCalls).toBe(1);
    expect(run1.otsStampedHeadSeq).toBeNull();
    expect(run1.warnings).toContain('OTS_STAMP_ALL_CALENDARS_UNAVAILABLE');
    expect(gitCommitRequests).toEqual([]);
    expect(listBareFiles(bareDir, 'gitreceipt-data')).not.toContain('proofs/head-1.ots');
    expect(
      listBareFiles(bareDir, 'gitreceipt-data').filter((f) => f.startsWith('ledger/receipts/')),
    ).toEqual([]);

    const headBefore = readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/head.json');

    // Run 2: Calendars recover -> backfills proofs/head-1.ots WITHOUT re-signing head.json!
    clock += 86_400_000;
    crypto.resetSignCalls();
    const pendingTree: OtsTimestampNode = {
      attestations: [],
      ops: [
        {
          op: { type: 'sha256' },
          next: {
            attestations: [{ type: 'pending', uri: 'https://alice.btc.calendar.opentimestamps.org' }],
            ops: [],
          },
        },
      ],
    };

    const run2 = await runCollectorPipeline({
      config,
      client: createMockClient({ mergedPrs: [pr], gitCommitRequests }, () => clock),
      remoteUrl: bareDir,
      nowFn: () => clock,
      signHeadStatementFn: crypto.signHeadStatementFn,
      getCurrentRunnerOidcFn: crypto.getCurrentRunnerOidcFn,
      bundleVerifier: crypto.bundleVerifier,
      enableOts: true,
      otsCalendars: ['https://a.pool.opentimestamps.org', 'https://b.pool.opentimestamps.org'],
      otsFetchFn: async () =>
        new Response(Buffer.from(serializeOtsTimestamp(pendingTree)), { status: 200 }),
    });

    expect(run2.committed).toBe(true);
    expect(run2.signatureCalls).toBe(0);
    expect(crypto.getSignCalls()).toBe(0);
    expect(run2.otsStampedHeadSeq).toBe(1);
    expect(run2.proofsChanged).toBe(true);
    expect(gitCommitRequests).toEqual([]);
    expect(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/head.json')).toBe(headBefore);
    expect(listBareFiles(bareDir, 'gitreceipt-data')).toContain('proofs/head-1.ots');
  });
});

describe('collector display and auxiliary progress', () => {
  const node = (id: string, number: number, stars: number, mergeCommitSha?: string) => makePrNode({
    id, number, stars, repoId: 5000 + number, repoFullName: 'project/repo' + number,
    ownerId: 9999, ...(mergeCommitSha ? { mergeCommitSha } : {}),
  });

  it('switches both card sizes between languages without re-signing a P1 snapshot', async () => {
    const { bareDir } = createBareRepoWithMain();
    const nowFn = () => Date.parse('2026-12-19T02:00:00Z');
    const crypto = createDeterministicP1CryptoHarness({ nowFn });
    const scenario = { mergedPrs: [node('PR_A', 1, 900)] };
    const run = (locale: string) => runCollectorPipeline({
      config: loadCollectorConfig({
        GITHUB_REPOSITORY_OWNER_ID: '1001', GITHUB_REPOSITORY: 'alice/alice', GITHUB_TOKEN: 'test',
        INPUT_THEME: 'github', INPUT_LOCALE: locale, INPUT_INCLUDE_ORIGIN_RECEIPT: 'false',
      }),
      nowFn, client: createMockClient(scenario, nowFn), remoteUrl: bareDir,
      signHeadStatementFn: crypto.signHeadStatementFn,
      getCurrentRunnerOidcFn: crypto.getCurrentRunnerOidcFn, bundleVerifier: crypto.bundleVerifier,
    });
    const read = (file: string) => readBareFile(bareDir, `refs/heads/gitreceipt-data:${file}`);
    expect((await run('en')).signatureCalls).toBe(1);
    const head = read('ledger/head.json');
    const manifest = read('ledger/manifest.json');
    const snapshot = read('ledger/snapshot-bundle.json');
    for (const locale of ['zh-CN', 'en']) {
      expect((await run(locale)).signatureCalls).toBe(0);
      expect(read('ledger/head.json') === head).toBe(true);
      expect(read('ledger/manifest.json') === manifest).toBe(true);
      expect(read('ledger/snapshot-bundle.json') === snapshot).toBe(true);
      for (const name of ['summary', 'compact']) {
        for (const mode of ['light', 'dark']) {
          const card = read(`cards/${name}-${mode}.svg`);
          expect(card.includes('外部仓库已合并 PR')).toBe(locale === 'zh-CN');
          expect(card.includes('External Merged PRs')).toBe(locale === 'en');
        }
      }
    }
  });

  it('counts only visible receipts in all regular and compact themes', async () => {
    const commit = JSON.parse(readFileSync(resolve(FIXTURES_RECEIPTS_DIR, 'github-commit-pr671-rsa4096.json'), 'utf8'));
    const scenario = {
      mergedPrs: [node('PR_A', 1, 1, commit.sha), node('PR_B', 2, 900)],
      gitCommits: { [commit.sha]: { status: 200, body: commit } },
    };
    const { bareDir } = createBareRepoWithMain();
    let clock = Date.parse('2026-12-19T02:00:00Z');
    const nowFn = () => clock;
    const crypto = createDeterministicP1CryptoHarness({ nowFn });
    for (const theme of ['receipt', 'rail', 'github', 'emission']) {
      const config = loadCollectorConfig({
        GITHUB_REPOSITORY_OWNER_ID: '1001', GITHUB_REPOSITORY: 'alice/alice', GITHUB_TOKEN: 'test',
        INPUT_MIN_STARS: '500', INPUT_THEME: theme,
      });
      const result = await runCollectorPipeline({
        config, nowFn, client: createMockClient(scenario, nowFn), remoteUrl: bareDir,
        signHeadStatementFn: crypto.signHeadStatementFn,
        getCurrentRunnerOidcFn: crypto.getCurrentRunnerOidcFn, bundleVerifier: crypto.bundleVerifier,
      });
      expect(result.shownRecords).toBe(1);
      const snapshot = JSON.parse(readBareFile(bareDir, 'refs/heads/gitreceipt-data:ledger/snapshot-bundle.json'));
      expect(snapshot.receipts.map((r: { recordId: string }) => r.recordId)).toEqual(['PR_A']);
      for (const name of ['summary', 'compact']) {
        const card = readBareFile(bareDir, `refs/heads/gitreceipt-data:cards/${name}-light.svg`);
        expect(card).toContain('project/repo2');
        expect(card).not.toContain('1/1 GPG');
        if (name === 'compact') expect(card).toContain('width="348"');
      }
      clock += 86_400_000;
    }
  });

  it('retries full stats collection after an interrupted first page', async () => {
    const { bareDir } = createBareRepoWithMain();
    const config = loadCollectorConfig({
      GITHUB_REPOSITORY_OWNER_ID: '1001', GITHUB_REPOSITORY: 'alice/alice', GITHUB_TOKEN: 'test',
      INPUT_INCLUDE_STATS_ONLY: 'true',
    });
    const queries: string[] = [];
    for (const limitedStats of [true, false]) {
      const nowFn = () => Date.UTC(2026, 11, limitedStats ? 19 : 20);
      const client = createMockClient({
        mergedPrs: [node('PR_A', 1, 1)], statsOnlyPrs: [{ ...node('PR_B', 2, 1), state: 'OPEN', mergedAt: null }],
        unmergedSearchQueries: queries, limitedStats,
      }, nowFn);
      client.isRateLimitLow = () => limitedStats && queries.length > 0;
      const result = await runCollectorPipeline({ config, client, remoteUrl: bareDir, nowFn, attestationMode: 'p0-collected' });
      if (limitedStats) {
        expect(result.warnings).toContain('STATS_SYNC_PAUSED:rate_limit');
        expect(listBareFiles(bareDir, 'gitreceipt-data')).not.toContain('ledger/stats-only.json');
      }
    }
    expect(queries).toHaveLength(2);
    expect(queries[1]).not.toContain('updated:>=');
    expect(listBareFiles(bareDir, 'gitreceipt-data')).toContain('ledger/stats-only.json');
  });
});
