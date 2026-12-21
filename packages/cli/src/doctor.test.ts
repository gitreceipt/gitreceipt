import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  DEFAULT_ALGORITHM_POLICY,
  DEFAULT_OTS_CALENDARS,
  DEFAULT_POLICY_VERSION,
  OFFICIAL_WORKFLOW_REF_PREFIX,
  SCHEMA_URIS,
  WORKFLOW_PATH,
  createDetachedOtsFile,
  decodeHexStrict,
  serializeOtsFile,
  type AlgorithmPolicy,
  type Manifest,
} from '@gitreceipt/protocol';

import {
  EMBEDDED_RELEASE,
  defaultExecCommand,
  generateReadmeSnippet,
  generateWorkflowYaml,
  getCliAlgorithmPolicy,
  runCli,
  type CliDeps,
  type DoctorReport,
} from './index.js';

const tempDirs: string[] = [];

const ACTIVE_SHA = '1'.repeat(40);
const DEPRECATED_SHA = '2'.repeat(40);
const REVOKED_SHA = '3'.repeat(40);
const BUNDLE_SHA = '9'.repeat(40);

const TEST_POLICY: AlgorithmPolicy = {
  ...DEFAULT_ALGORITHM_POLICY,
  trustedCollectors: [
    {
      workflowRefPrefix: OFFICIAL_WORKFLOW_REF_PREFIX,
      releases: [
        {
          version: 'v0.1.0',
          commitSha: ACTIVE_SHA,
          bundleCommitSha: BUNDLE_SHA,
          status: 'active',
          untrustedFromBitcoinHeight: null,
        },
        {
          version: 'v0.0.9',
          commitSha: DEPRECATED_SHA,
          bundleCommitSha: BUNDLE_SHA,
          status: 'deprecated',
          untrustedFromBitcoinHeight: null,
        },
        {
          version: 'v0.0.8',
          commitSha: REVOKED_SHA,
          bundleCommitSha: BUNDLE_SHA,
          status: 'revoked',
          untrustedFromBitcoinHeight: 900_000,
        },
      ],
    },
  ],
};

function makeManifest(overrides: Partial<Manifest> = {}): Manifest {
  return {
    schema: SCHEMA_URIS.manifest,
    generatedAt: '2026-12-10T02:00:00Z',
    attestationMode: 'p0-collected',
    contributor: {
      userId: 123456,
      login: 'alice',
    },
    syncState: {
      backfillCompleted: true,
      backfillCursorYear: null,
      backfillProgress: {
        discovered: 24,
        processed: 24,
      },
      lastIncrementalCursor: '2026-12-10T02:00:00Z',
      lastHeartbeatAt: '2026-12-10T02:00:00Z',
      lastProbeAt: '2026-12-10T02:00:00Z',
    },
    stats: {
      totalExternalMergedPRs: 24,
      attestedMergedPRs: 0,
      retainedUnverifiedCount: 0,
      uniqueExternalRepos: 8,
      anchoredRecords: 0,
      pendingAnchorRecords: 0,
      upstreamAliveRepos: 8,
      upstreamArchivedRepos: 0,
      upstreamGoneRepos: 0,
      latestConfirmedBitcoinBlock: null,
    },
    displayFilters: {
      theme: 'receipt',
      minStars: 0,
      topRepos: 5,
      excludeSelfMerged: true,
      blacklistedRepoIds: [],
      showStats: false,
      shownCount: 24,
      collectedCount: 24,
      attestedCount: 0,
    },
    policyVersion: DEFAULT_POLICY_VERSION,
    ...overrides,
  };
}

async function createRepoWithWorkflow(workflowContent: string | null): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'gitreceipt-cli-doctor-'));
  tempDirs.push(dir);
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/alice/alice.git'], {
    cwd: dir,
    stdio: 'ignore',
  });
  if (workflowContent !== null) {
    const fullPath = path.join(dir, WORKFLOW_PATH);
    await mkdir(path.dirname(fullPath), { recursive: true });
    await writeFile(fullPath, workflowContent, 'utf8');
  }
  return dir;
}

function makeHealthyDeps(overrides: Partial<CliDeps> = {}): CliDeps {
  return {
    now: () => new Date('2026-12-18T12:00:00Z'),
    policy: TEST_POLICY,
    checkDataBranch: async () => ({
      exists: true,
      source: 'remote',
      detail: 'origin/gitreceipt-data',
    }),
    readManifest: async () => ({
      raw: JSON.stringify(makeManifest()),
      source: 'git:origin/gitreceipt-data:ledger/manifest.json',
    }),
    readOtsProofs: async () => [],
    checkOtsCalendars: async () => ({
      reachable: [...DEFAULT_OTS_CALENDARS],
      unreachable: [],
    }),
    getWorkflowState: async () => ({
      available: true,
      state: 'active',
      name: 'GitReceipt Sync',
    }),
    ...overrides,
  };
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('gitreceipt doctor', () => {
  it('passes with exit code 0 on a healthy repository (human and --json output)', async () => {
    const dir = await createRepoWithWorkflow(
      generateWorkflowYaml({ workflowRef: ACTIVE_SHA, cronMinute: 17 }),
    );

    const human = await runCli(['doctor', '--cwd', dir], makeHealthyDeps());
    expect(human.exitCode).toBe(0);
    expect(human.stdout).toContain('Status: HEALTHY');

    const jsonRes = await runCli(['doctor', '--json', '--cwd', dir], makeHealthyDeps());
    expect(jsonRes.exitCode).toBe(0);
    const report = JSON.parse(jsonRes.stdout) as DoctorReport;
    expect(report.healthy).toBe(true);
    expect(report.exitCode).toBe(0);
    expect(report.summary.fail).toBe(0);
    expect(report.summary.warn).toBe(0);
    expect(report.repo).toEqual({ owner: 'alice', repo: 'alice' });
  });

  it('passes when gh CLI is unavailable (workflow-state skipped does not fail healthy repo)', async () => {
    const dir = await createRepoWithWorkflow(
      generateWorkflowYaml({ workflowRef: ACTIVE_SHA, cronMinute: 17 }),
    );

    const res = await runCli(
      ['doctor', '--json', '--cwd', dir],
      makeHealthyDeps({
        getWorkflowState: async () => ({ available: false, state: null }),
      }),
    );

    expect(res.exitCode).toBe(0);
    const report = JSON.parse(res.stdout) as DoctorReport;
    expect(report.healthy).toBe(true);
    expect(report.checks.find((c) => c.id === 'workflow-state')?.status).toBe('skipped');
  });

  it('fails with a clear message when id-token: write permission is missing', async () => {
    const workflow = [
      'name: GitReceipt Sync',
      'on:',
      '  workflow_dispatch:',
      'permissions:',
      '  contents: write',
      'jobs:',
      '  sync:',
      `    uses: gitreceipt/gitreceipt/.github/workflows/sync.yml@${ACTIVE_SHA} # v0.1.0`,
      '',
    ].join('\n');
    const dir = await createRepoWithWorkflow(workflow);

    const res = await runCli(['doctor', '--cwd', dir], makeHealthyDeps());
    expect(res.exitCode).toBe(1);
    expect(res.stdout).toContain('[FAIL] workflow-permissions');
    expect(res.stdout).toContain('id-token: write');
  });

  it('warns when manifest.generatedAt exceeds 45-day stale threshold', async () => {
    const dir = await createRepoWithWorkflow(
      generateWorkflowYaml({ workflowRef: ACTIVE_SHA, cronMinute: 17 }),
    );
    const staleManifest = makeManifest({
      generatedAt: '2026-10-20T00:00:00Z', // 59 days before 2026-12-18
    });

    const res = await runCli(
      ['doctor', '--json', '--cwd', dir],
      makeHealthyDeps({
        readManifest: async () => ({
          raw: JSON.stringify(staleManifest),
          source: 'mock',
        }),
      }),
    );

    expect(res.exitCode).toBe(1);
    const report = JSON.parse(res.stdout) as DoctorReport;
    const freshness = report.checks.find((c) => c.id === 'manifest-freshness');
    expect(freshness?.status).toBe('warn');
    expect(freshness?.message).toContain('45-day threshold');
  });

  it('warns when manifest syncState.backfillCompleted is false', async () => {
    const dir = await createRepoWithWorkflow(
      generateWorkflowYaml({ workflowRef: ACTIVE_SHA, cronMinute: 17 }),
    );
    const backfillingManifest = makeManifest({
      syncState: {
        backfillCompleted: false,
        backfillCursorYear: 2022,
        backfillProgress: {
          discovered: 480,
          processed: 150,
        },
        lastIncrementalCursor: null,
        lastHeartbeatAt: '2026-12-10T02:00:00Z',
        lastProbeAt: null,
      },
    });

    const res = await runCli(
      ['doctor', '--json', '--cwd', dir],
      makeHealthyDeps({
        readManifest: async () => ({
          raw: JSON.stringify(backfillingManifest),
          source: 'mock',
        }),
      }),
    );

    expect(res.exitCode).toBe(1);
    const report = JSON.parse(res.stdout) as DoctorReport;
    const backfill = report.checks.find((c) => c.id === 'manifest-backfill');
    expect(backfill?.status).toBe('warn');
    expect(backfill?.message).toContain('150/480');
  });

  it('detects disabled_inactivity via gh api and prints exact gh workflow enable gitreceipt.yml recovery command', async () => {
    const dir = await createRepoWithWorkflow(
      generateWorkflowYaml({ workflowRef: ACTIVE_SHA, cronMinute: 17 }),
    );

    const res = await runCli(
      ['doctor', '--cwd', dir],
      makeHealthyDeps({
        getWorkflowState: async () => ({
          available: true,
          state: 'disabled_inactivity',
        }),
      }),
    );

    expect(res.exitCode).toBe(1);
    expect(res.stdout).toContain('disabled_inactivity');
    expect(res.stdout).toContain('gh workflow enable gitreceipt.yml');
  });

  it('warns on deprecated collector and fails on revoked collector', async () => {
    const deprecatedDir = await createRepoWithWorkflow(
      generateWorkflowYaml({ workflowRef: DEPRECATED_SHA, cronMinute: 17 }),
    );
    const depRes = await runCli(['doctor', '--json', '--cwd', deprecatedDir], makeHealthyDeps());
    expect(depRes.exitCode).toBe(1);
    const depReport = JSON.parse(depRes.stdout) as DoctorReport;
    const depCheck = depReport.checks.find((c) => c.id === 'workflow-collector');
    expect(depCheck?.status).toBe('warn');
    expect(depCheck?.message).toContain('deprecated');

    const revokedDir = await createRepoWithWorkflow(
      generateWorkflowYaml({ workflowRef: REVOKED_SHA, cronMinute: 17 }),
    );
    const revRes = await runCli(['doctor', '--json', '--cwd', revokedDir], makeHealthyDeps());
    expect(revRes.exitCode).toBe(1);
    const revReport = JSON.parse(revRes.stdout) as DoctorReport;
    const revCheck = revReport.checks.find((c) => c.id === 'workflow-collector');
    expect(revCheck?.status).toBe('fail');
    expect(revCheck?.message).toContain('REVOKED');
  });

  it('flags unpinned workflow refs and untrusted workflow repositories', async () => {
    const unpinnedDir = await createRepoWithWorkflow(
      generateWorkflowYaml({ workflowRef: 'v0.1.0', cronMinute: 17 }),
    );
    const unpinnedRes = await runCli(['doctor', '--json', '--cwd', unpinnedDir], makeHealthyDeps());
    expect(unpinnedRes.exitCode).toBe(1);
    const unpinnedReport = JSON.parse(unpinnedRes.stdout) as DoctorReport;
    expect(unpinnedReport.checks.find((c) => c.id === 'workflow-collector')?.status).toBe('warn');

    const untrustedWorkflow = [
      'name: GitReceipt Sync',
      'on:',
      '  workflow_dispatch:',
      'permissions:',
      '  contents: write',
      '  id-token: write',
      'jobs:',
      '  sync:',
      `    uses: evil-org/fake-sync/.github/workflows/sync.yml@${ACTIVE_SHA} # v0.1.0`,
      '',
    ].join('\n');
    const untrustedDir = await createRepoWithWorkflow(untrustedWorkflow);
    const untrustedRes = await runCli(
      ['doctor', '--json', '--cwd', untrustedDir],
      makeHealthyDeps(),
    );
    expect(untrustedRes.exitCode).toBe(1);
    const untrustedReport = JSON.parse(untrustedRes.stdout) as DoctorReport;
    expect(untrustedReport.checks.find((c) => c.id === 'workflow-collector')?.status).toBe('fail');
  });

  it('warns when workflow grants overly broad actions: write permission', async () => {
    const workflow = [
      'name: GitReceipt Sync',
      'on:',
      '  workflow_dispatch:',
      'permissions:',
      '  contents: write',
      '  id-token: write',
      '  actions: write',
      'jobs:',
      '  sync:',
      `    uses: gitreceipt/gitreceipt/.github/workflows/sync.yml@${ACTIVE_SHA} # v0.1.0`,
      '',
    ].join('\n');
    const dir = await createRepoWithWorkflow(workflow);

    const res = await runCli(['doctor', '--json', '--cwd', dir], makeHealthyDeps());
    expect(res.exitCode).toBe(1);
    const report = JSON.parse(res.stdout) as DoctorReport;
    const permCheck = report.checks.find((c) => c.id === 'workflow-permissions');
    expect(permCheck?.status).toBe('warn');
    expect(permCheck?.message).toContain('actions: write');
  });

  it('fails when gitreceipt-data branch is missing or manifest is invalid', async () => {
    const dir = await createRepoWithWorkflow(
      generateWorkflowYaml({ workflowRef: ACTIVE_SHA, cronMinute: 17 }),
    );

    const missingBranch = await runCli(
      ['doctor', '--json', '--cwd', dir],
      makeHealthyDeps({
        checkDataBranch: async () => ({ exists: false, source: 'none' }),
        readManifest: async () => null,
      }),
    );
    expect(missingBranch.exitCode).toBe(1);
    const missingReport = JSON.parse(missingBranch.stdout) as DoctorReport;
    expect(missingReport.checks.find((c) => c.id === 'data-branch')?.status).toBe('fail');

    const badManifest = await runCli(
      ['doctor', '--json', '--cwd', dir],
      makeHealthyDeps({
        readManifest: async () => ({ raw: '{"schema":"wrong"}', source: 'mock' }),
      }),
    );
    expect(badManifest.exitCode).toBe(1);
    const badReport = JSON.parse(badManifest.stdout) as DoctorReport;
    expect(badReport.checks.find((c) => c.id === 'manifest')?.status).toBe('fail');
  });

  it('treats commented-out # id-token: write as missing permission', async () => {
    const workflow = [
      'name: GitReceipt Sync',
      'on:',
      '  workflow_dispatch:',
      'permissions:',
      '  contents: write',
      '  # id-token: write',
      'jobs:',
      '  sync:',
      `    uses: gitreceipt/gitreceipt/.github/workflows/sync.yml@${ACTIVE_SHA} # v0.1.0`,
      '',
    ].join('\n');
    const dir = await createRepoWithWorkflow(workflow);

    const res = await runCli(['doctor', '--json', '--cwd', dir], makeHealthyDeps());
    expect(res.exitCode).toBe(1);
    const report = JSON.parse(res.stdout) as DoctorReport;
    const perm = report.checks.find((c) => c.id === 'workflow-permissions');
    expect(perm?.status).toBe('fail');
    expect(perm?.message).toContain('id-token: write');
  });

  it('passes with default CLI policy on a real local gitreceipt-data orphan branch and warns on unknown SHA against published policy', async () => {
    const activePolicySha = getCliAlgorithmPolicy()
      .trustedCollectors.flatMap((group) => group.releases)
      .find((release) => release.status === 'active')?.commitSha;
    const workflowSha =
      activePolicySha ?? EMBEDDED_RELEASE.workflowCommitSha ?? 'f'.repeat(40);
    const dir = await createRepoWithWorkflow(
      generateWorkflowYaml({ workflowRef: workflowSha, cronMinute: 17 }),
    );
    // Commit main first, then create an unrelated orphan branch `gitreceipt-data` with ledger/manifest.json
    const gitEnv = {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test User',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test User',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    };
    execFileSync('git', ['add', WORKFLOW_PATH], { cwd: dir, env: gitEnv, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init workflow'], { cwd: dir, env: gitEnv, stdio: 'ignore' });
    execFileSync('git', ['checkout', '--orphan', 'gitreceipt-data'], { cwd: dir, env: gitEnv, stdio: 'ignore' });
    execFileSync('git', ['rm', '-rf', '--cached', '.'], { cwd: dir, env: gitEnv, stdio: 'ignore' });
    await mkdir(path.join(dir, 'ledger'), { recursive: true });
    await writeFile(path.join(dir, 'ledger/manifest.json'), JSON.stringify(makeManifest()), 'utf8');
    execFileSync('git', ['add', 'ledger/manifest.json'], { cwd: dir, env: gitEnv, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'seed data branch'], { cwd: dir, env: gitEnv, stdio: 'ignore' });
    execFileSync('git', ['checkout', '-f', 'main'], { cwd: dir, env: gitEnv, stdio: 'ignore' });
    await rm(path.join(dir, 'ledger'), { recursive: true, force: true });

    // Real local git show-ref + real git show (disable network ls-remote in unit test)
    const offlineLocalGitExec: NonNullable<CliDeps['execCommand']> = async (
      command,
      args,
      options,
    ) => {
      if (command === 'git' && args[0] === 'ls-remote') {
        throw new Error('Offline doctor must not inspect remotes');
      }
      return defaultExecCommand(command, args, options);
    };

    // Real git checkDataBranch (local orphan branch) + real git readManifest + default CLI policy
    // Works both pre-release (EMBEDDED_RELEASE.workflowCommitSha === null) and post-inject-cli!
    const defaultPolicyRes = await runCli(['doctor', '--offline', '--json', '--cwd', dir], {
      now: () => new Date('2026-12-18T12:00:00Z'),
      execCommand: offlineLocalGitExec,
      getWorkflowState: async () => ({ available: false, state: null }),
    });
    expect(defaultPolicyRes.exitCode).toBe(0);
    const defaultPolicyReport = JSON.parse(defaultPolicyRes.stdout) as DoctorReport;
    expect(defaultPolicyReport.healthy).toBe(true);
    expect(defaultPolicyReport.checks.find(c => c.id === 'workflow-state')?.status).toBe('skipped');
    expect(defaultPolicyReport.checks.find((c) => c.id === 'data-branch')?.status).toBe('ok');
    expect(defaultPolicyReport.checks.find((c) => c.id === 'manifest')?.status).toBe('ok');
    expect(defaultPolicyReport.checks.find((c) => c.id === 'ots-calendars')?.status).toBe('skipped');

    // Against a published policy that does NOT include `workflowSha`, warns as unknown_collector
    const otherSha = workflowSha === 'd'.repeat(40) ? 'e'.repeat(40) : 'd'.repeat(40);
    const otherPublishedPolicy: AlgorithmPolicy = {
      ...DEFAULT_ALGORITHM_POLICY,
      trustedCollectors: [
        {
          workflowRefPrefix: OFFICIAL_WORKFLOW_REF_PREFIX,
          releases: [
            {
              version: 'v0.1.0',
              commitSha: otherSha,
              bundleCommitSha: BUNDLE_SHA,
              status: 'active',
              untrustedFromBitcoinHeight: null,
            },
          ],
        },
      ],
    };
    const unknownRes = await runCli(['doctor', '--offline', '--json', '--cwd', dir], {
      now: () => new Date('2026-12-18T12:00:00Z'),
      policy: otherPublishedPolicy,
      execCommand: offlineLocalGitExec,
      getWorkflowState: async () => ({ available: false, state: null }),
    });
    expect(unknownRes.exitCode).toBe(1);
    const unknownReport = JSON.parse(unknownRes.stdout) as DoctorReport;
    const collectorCheck = unknownReport.checks.find((c) => c.id === 'workflow-collector');
    expect(collectorCheck?.status).toBe('warn');
    expect(collectorCheck?.message).toContain('unknown_collector');
  });

  it('checks OTS pending >24h warnings, confirmed OTS proofs, unreachable calendars, and include_origin_receipt state', async () => {
    const dir = await createRepoWithWorkflow(
      generateWorkflowYaml({
        workflowRef: ACTIVE_SHA,
        cronMinute: 17,
        includeOriginReceipt: false,
      }),
    );

    const sampleDigest = decodeHexStrict('a'.repeat(64), 32);
    const pendingOtsBytes = serializeOtsFile(
      createDetachedOtsFile(sampleDigest, {
        attestations: [{ type: 'pending', uri: 'https://a.pool.opentimestamps.org' }],
        ops: [],
      }),
    );
    const confirmedOtsBytes = serializeOtsFile(
      createDetachedOtsFile(sampleDigest, {
        attestations: [{ type: 'bitcoin', height: 920000 }],
        ops: [],
      }),
    );

    const p1Manifest = makeManifest({
      attestationMode: 'p1-attested',
      generatedAt: '2026-12-18T00:00:00Z',
    });

    // 1. Confirmed OTS + reachable calendars + include_origin_receipt: false -> healthy
    const confirmedRes = await runCli(
      ['doctor', '--json', '--cwd', dir],
      makeHealthyDeps({
        now: () => new Date('2026-12-18T12:00:00Z'),
        readManifest: async () => ({ raw: JSON.stringify(p1Manifest), source: 'mock' }),
        readOtsProofs: async () => [
          {
            headSeq: 1,
            path: 'proofs/head-1.ots',
            bytes: confirmedOtsBytes,
            createdAt: '2026-12-18T00:00:00Z',
          },
        ],
      }),
    );
    expect(confirmedRes.exitCode).toBe(0);
    const confirmedReport = JSON.parse(confirmedRes.stdout) as DoctorReport;
    expect(confirmedReport.checks.find((c) => c.id === 'workflow-origin-receipt')?.message).toContain(
      'include_origin_receipt: false',
    );
    expect(confirmedReport.checks.find((c) => c.id === 'ots-proofs')?.status).toBe('ok');
    expect(confirmedReport.checks.find((c) => c.id === 'ots-proofs')?.message).toContain('#920000');
    expect(confirmedReport.checks.find((c) => c.id === 'ots-calendars')?.status).toBe('ok');

    // 2. Pending OTS >24h old -> warns (exit 1)
    const stalePendingRes = await runCli(
      ['doctor', '--json', '--cwd', dir],
      makeHealthyDeps({
        now: () => new Date('2026-12-19T12:00:00Z'), // 36h after 2026-12-18T00:00:00Z
        readManifest: async () => ({ raw: JSON.stringify(p1Manifest), source: 'mock' }),
        readOtsProofs: async () => [
          {
            headSeq: 1,
            path: 'proofs/head-1.ots',
            bytes: pendingOtsBytes,
            createdAt: '2026-12-18T00:00:00Z',
          },
        ],
      }),
    );
    expect(stalePendingRes.exitCode).toBe(1);
    const stalePendingReport = JSON.parse(stalePendingRes.stdout) as DoctorReport;
    const otsCheck = stalePendingReport.checks.find((c) => c.id === 'ots-proofs');
    expect(otsCheck?.status).toBe('warn');
    expect(otsCheck?.message).toContain('>24h');
    expect(otsCheck?.message).toContain('proofs/head-1.ots');

    // 3. Calendars unreachable -> warns (exit 1)
    const unreachableCalRes = await runCli(
      ['doctor', '--json', '--cwd', dir],
      makeHealthyDeps({
        readManifest: async () => ({ raw: JSON.stringify(p1Manifest), source: 'mock' }),
        readOtsProofs: async () => [
          {
            headSeq: 1,
            path: 'proofs/head-1.ots',
            bytes: confirmedOtsBytes,
            createdAt: '2026-12-18T00:00:00Z',
          },
        ],
        checkOtsCalendars: async () => ({
          reachable: [],
          unreachable: [...DEFAULT_OTS_CALENDARS],
        }),
      }),
    );
    expect(unreachableCalRes.exitCode).toBe(1);
    const unreachableCalReport = JSON.parse(unreachableCalRes.stdout) as DoctorReport;
    const calCheck = unreachableCalReport.checks.find((c) => c.id === 'ots-calendars');
    expect(calCheck?.status).toBe('warn');
    expect(calCheck?.message).toContain('unreachable');
  });

  it('validates README.md GitReceipt card URLs and catches username typos or unreplaced placeholders', async () => {
    const dir = await createRepoWithWorkflow(
      generateWorkflowYaml({ workflowRef: ACTIVE_SHA, cronMinute: 17 }),
    );
    const readmePath = path.join(dir, 'README.md');

    // 1. Valid generated README snippet -> readme-card ok
    const validSnippet = generateReadmeSnippet({ username: 'alice', repoName: 'alice' });
    await writeFile(readmePath, `# Alice\n\n${validSnippet}\n`, 'utf8');
    const okRes = await runCli(['doctor', '--json', '--cwd', dir], makeHealthyDeps());
    expect(okRes.exitCode).toBe(0);
    const okReport = JSON.parse(okRes.stdout) as DoctorReport;
    expect(okReport.checks.find((c) => c.id === 'readme-card')?.status).toBe('ok');

    // 2. Typo in dark-mode card URL (e.g. aliiice instead of alice) -> readme-card fail
    const typoSnippet = validSnippet.replace(
      'https://raw.githubusercontent.com/alice/alice/gitreceipt-data/cards/summary-dark.svg',
      'https://raw.githubusercontent.com/aliiice/alice/gitreceipt-data/cards/summary-dark.svg',
    );
    await writeFile(readmePath, `# Alice\n\n${typoSnippet}\n`, 'utf8');
    const typoRes = await runCli(['doctor', '--json', '--cwd', dir], makeHealthyDeps());
    expect(typoRes.exitCode).toBe(1);
    const typoReport = JSON.parse(typoRes.stdout) as DoctorReport;
    const typoCheck = typoReport.checks.find((c) => c.id === 'readme-card');
    expect(typoCheck?.status).toBe('fail');
    expect(typoCheck?.message).toContain('aliiice/alice (cards/summary-dark.svg)');

    // 3. Unreplaced <login> placeholder -> readme-card fail
    const placeholderSnippet = validSnippet.replaceAll('/alice/', '/<login>/');
    await writeFile(readmePath, `# Alice\n\n${placeholderSnippet}\n`, 'utf8');
    const placeholderRes = await runCli(['doctor', '--json', '--cwd', dir], makeHealthyDeps());
    expect(placeholderRes.exitCode).toBe(1);
    const placeholderReport = JSON.parse(placeholderRes.stdout) as DoctorReport;
    expect(placeholderReport.checks.find((c) => c.id === 'readme-card')?.status).toBe('fail');
    expect(placeholderReport.checks.find((c) => c.id === 'readme-card')?.message).toContain('<login>');
  });

  it('warns when sync_readme_featured: true is enabled but README featured markers are missing or duplicated', async () => {
    const dir = await createRepoWithWorkflow(
      generateWorkflowYaml({
        workflowRef: ACTIVE_SHA,
        cronMinute: 17,
        syncReadmeFeatured: true,
      }),
    );
    const readmePath = path.join(dir, 'README.md');

    // 1. README without featured markers -> warn
    const baseSnippet = generateReadmeSnippet({ username: 'alice', repoName: 'alice' });
    await writeFile(readmePath, `# Alice\n\n${baseSnippet}\n`, 'utf8');
    const missingRes = await runCli(['doctor', '--json', '--cwd', dir], makeHealthyDeps());
    expect(missingRes.exitCode).toBe(1);
    const missingReport = JSON.parse(missingRes.stdout) as DoctorReport;
    expect(missingReport.checks.find((c) => c.id === 'readme-featured-markers')?.status).toBe('warn');

    // 2. README with duplicate featured markers -> warn
    const withFeatured = generateReadmeSnippet({
      username: 'alice',
      repoName: 'alice',
      withFeaturedLinks: true,
    });
    await writeFile(
      readmePath,
      `# Alice\n\n${withFeatured}\n\n<!-- GITRECEIPT:FEATURED:START -->\ndup\n<!-- GITRECEIPT:FEATURED:END -->\n`,
      'utf8',
    );
    const dupRes = await runCli(['doctor', '--json', '--cwd', dir], makeHealthyDeps());
    expect(dupRes.exitCode).toBe(1);
    const dupReport = JSON.parse(dupRes.stdout) as DoctorReport;
    expect(dupReport.checks.find((c) => c.id === 'readme-featured-markers')?.status).toBe('warn');
    expect(dupReport.checks.find((c) => c.id === 'readme-featured-markers')?.message).toContain('Duplicate');

    // 3. Valid single marker pair -> ok (exit 0)
    await writeFile(readmePath, `# Alice\n\n${withFeatured}\n`, 'utf8');
    const okRes = await runCli(['doctor', '--json', '--cwd', dir], makeHealthyDeps());
    expect(okRes.exitCode).toBe(0);
    const okReport = JSON.parse(okRes.stdout) as DoctorReport;
    expect(okReport.checks.find((c) => c.id === 'readme-featured-markers')?.status).toBe('ok');
  });
});
