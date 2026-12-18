import { readFile } from 'node:fs/promises';
import path from 'node:path';

import {
  DATA_BRANCH_NAME,
  DEFAULT_ALGORITHM_POLICY,
  ManifestSchema,
  STALE_WARNING_DAYS,
  WORKFLOW_FILENAME,
  WORKFLOW_PATH,
  evaluateCollectorTrust,
  normalizeWorkflowRef,
  type AlgorithmPolicy,
} from '@gitreceipt/protocol';

import { EMBEDDED_RELEASE } from '../embedded-release.js';
import {
  defaultExecCommand,
  getOriginRemoteUrl,
  parseGitHubRemoteUrl,
  type CliDeps,
  type CliOutput,
  type DataBranchCheckResult,
  type GitHubRepoRef,
  type ManifestReadResult,
  type WorkflowStateResult,
} from '../git-utils.js';
import { inspectWorkflowYaml } from '../workflow-parser.js';

export type DoctorCheckStatus = 'ok' | 'warn' | 'fail' | 'skipped';

export interface DoctorCheckResult {
  readonly id: string;
  readonly status: DoctorCheckStatus;
  readonly message: string;
  readonly remediation?: string;
}

export interface DoctorReport {
  readonly healthy: boolean;
  readonly exitCode: 0 | 1;
  readonly cwd: string;
  readonly repo: GitHubRepoRef | null;
  readonly checkedAt: string;
  readonly summary: {
    readonly ok: number;
    readonly warn: number;
    readonly fail: number;
    readonly skipped: number;
  };
  readonly checks: readonly DoctorCheckResult[];
}

interface ParsedDoctorOptions {
  readonly help: boolean;
  readonly json: boolean;
  readonly cwd: string | undefined;
}

const COMMIT_SHA_40_REGEX = /^[0-9a-f]{40}$/;

function formatDoctorHelp(): string {
  return [
    'Usage: gitreceipt doctor [options]',
    '',
    'Inspect GitReceipt workflow permissions, collector pinning, data branch, manifest freshness, and Actions state.',
    '',
    'Options:',
    '      --json          Output structured JSON report',
    '      --cwd <path>    Target repository directory [default: current directory]',
    '  -h, --help          Show this help message',
    '',
  ].join('\n');
}

function parseDoctorArgs(argv: readonly string[]): ParsedDoctorOptions {
  let help = false;
  let json = false;
  let cwd: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === undefined) {
      continue;
    }

    if (arg === '--help' || arg === '-h') {
      help = true;
      continue;
    }
    if (arg === '--json') {
      json = true;
      continue;
    }
    if (arg.startsWith('--cwd=')) {
      const value = arg.slice('--cwd='.length);
      if (value.length === 0) {
        throw new Error('Missing value for --cwd');
      }
      cwd = value;
      continue;
    }
    if (arg === '--cwd') {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('-')) {
        throw new Error('Missing value for --cwd');
      }
      cwd = next;
      i += 1;
      continue;
    }

    throw new Error(`Unknown option "${arg}". Run "gitreceipt doctor --help" for valid flags.`);
  }

  return { help, json, cwd };
}

async function defaultCheckDataBranch(
  cwd: string,
  execCommand: NonNullable<CliDeps['execCommand']>,
): Promise<DataBranchCheckResult> {
  const remoteRes = await execCommand(
    'git',
    ['ls-remote', '--heads', 'origin', DATA_BRANCH_NAME],
    { cwd },
  );
  if (remoteRes.exitCode === 0 && remoteRes.stdout.trim().length > 0) {
    return {
      exists: true,
      source: 'remote',
      detail: `origin/${DATA_BRANCH_NAME}`,
    };
  }

  const localHeadRes = await execCommand(
    'git',
    ['show-ref', '--verify', '--quiet', `refs/heads/${DATA_BRANCH_NAME}`],
    { cwd },
  );
  if (localHeadRes.exitCode === 0) {
    return {
      exists: true,
      source: 'local',
      detail: `refs/heads/${DATA_BRANCH_NAME}`,
    };
  }

  const remoteTrackingRes = await execCommand(
    'git',
    ['show-ref', '--verify', '--quiet', `refs/remotes/origin/${DATA_BRANCH_NAME}`],
    { cwd },
  );
  if (remoteTrackingRes.exitCode === 0) {
    return {
      exists: true,
      source: 'local',
      detail: `refs/remotes/origin/${DATA_BRANCH_NAME}`,
    };
  }

  return {
    exists: false,
    source: 'none',
  };
}

async function defaultReadManifest(
  cwd: string,
  repo: GitHubRepoRef | null,
  execCommand: NonNullable<CliDeps['execCommand']>,
  fetchFn: typeof fetch,
): Promise<ManifestReadResult | null> {
  for (const gitSpec of [
    `origin/${DATA_BRANCH_NAME}:ledger/manifest.json`,
    `${DATA_BRANCH_NAME}:ledger/manifest.json`,
  ]) {
    const showRes = await execCommand('git', ['show', gitSpec], { cwd });
    if (showRes.exitCode === 0 && showRes.stdout.trim().length > 0) {
      return {
        raw: showRes.stdout,
        source: `git:${gitSpec}`,
      };
    }
  }

  if (repo !== null) {
    const url = `https://raw.githubusercontent.com/${repo.owner}/${repo.repo}/${DATA_BRANCH_NAME}/ledger/manifest.json`;
    try {
      const response = await fetchFn(url, {
        headers: { accept: 'application/json' },
      });
      if (response.ok) {
        return {
          raw: await response.text(),
          source: url,
        };
      }
    } catch {
      // Network unreachable; treat manifest as unreadable rather than crashing doctor
    }
  }

  return null;
}

async function defaultGetWorkflowState(
  cwd: string,
  repo: GitHubRepoRef,
  execCommand: NonNullable<CliDeps['execCommand']>,
): Promise<WorkflowStateResult> {
  const versionRes = await execCommand('gh', ['--version'], { cwd });
  if (versionRes.exitCode !== 0) {
    return { available: false, state: null };
  }

  const apiRes = await execCommand(
    'gh',
    ['api', `repos/${repo.owner}/${repo.repo}/actions/workflows/${WORKFLOW_FILENAME}`],
    { cwd },
  );

  if (apiRes.exitCode !== 0) {
    const stderrLower = apiRes.stderr.toLowerCase();
    if (stderrLower.includes('404') || stderrLower.includes('not found')) {
      return { available: true, state: 'not_found' };
    }
    if (
      stderrLower.includes('not logged into') ||
      stderrLower.includes('authentication') ||
      stderrLower.includes('gh auth login')
    ) {
      return { available: false, state: null, error: apiRes.stderr.trim() };
    }
    return { available: false, state: null, error: apiRes.stderr.trim() };
  }

  try {
    const parsed = JSON.parse(apiRes.stdout) as {
      readonly state?: unknown;
      readonly name?: unknown;
    };
    const state = typeof parsed.state === 'string' ? parsed.state : null;
    const name = typeof parsed.name === 'string' ? parsed.name : undefined;
    return {
      available: true,
      state,
      ...(name !== undefined ? { name } : {}),
    };
  } catch {
    return { available: false, state: null, error: 'Failed to parse gh api workflow JSON response' };
  }
}

function inspectCollectorCheck(
  usesRefs: ReturnType<typeof inspectWorkflowYaml>['usesRefs'],
  policy: AlgorithmPolicy,
): DoctorCheckResult {
  if (usesRefs.length === 0) {
    return {
      id: 'workflow-collector',
      status: 'fail',
      message: `No reusable workflow "uses:" reference found in ${WORKFLOW_PATH}.`,
      remediation: 'Run "npx gitreceipt init" to restore the official reusable workflow reference.',
    };
  }

  const primaryRef = usesRefs[0];
  if (primaryRef === undefined) {
    return {
      id: 'workflow-collector',
      status: 'fail',
      message: `No reusable workflow "uses:" reference found in ${WORKFLOW_PATH}.`,
    };
  }

  const normalizedTarget = normalizeWorkflowRef(primaryRef.target);
  const matchedGroup = policy.trustedCollectors.find((group) =>
    normalizedTarget.startsWith(normalizeWorkflowRef(group.workflowRefPrefix)),
  );

  if (matchedGroup === undefined) {
    return {
      id: 'workflow-collector',
      status: 'fail',
      message: `Workflow uses untrusted reusable workflow "${primaryRef.target}". Expected "${EMBEDDED_RELEASE.workflowUsesPrefix}<40-char-sha>".`,
      remediation: `Update jobs.sync.uses in ${WORKFLOW_PATH} to reference "${EMBEDDED_RELEASE.workflowUsesPrefix}<pinned-sha> # ${EMBEDDED_RELEASE.tag}".`,
    };
  }

  const ref = primaryRef.ref;
  if (ref === null || !COMMIT_SHA_40_REGEX.test(ref)) {
    return {
      id: 'workflow-collector',
      status: 'warn',
      message: `Workflow reference "@${ref ?? ''}" is not pinned to an immutable 40-char commit SHA.`,
      remediation: `Pin "${EMBEDDED_RELEASE.workflowUsesPrefix}<40-char-release-sha> # ${EMBEDDED_RELEASE.tag}" (keep the "# vX.Y.Z" comment for Dependabot).`,
    };
  }

  const evaluation = evaluateCollectorTrust({
    policy,
    workflowRef: primaryRef.target,
    workflowSha: ref,
  });

  const shortSha = ref.slice(0, 12);

  if (evaluation.collectorStatus === 'active') {
    return {
      id: 'workflow-collector',
      status: 'ok',
      message: `Workflow is pinned to active official collector SHA ${shortSha}${primaryRef.versionComment !== null ? ` (${primaryRef.versionComment})` : ''}.`,
    };
  }

  if (evaluation.collectorStatus === 'deprecated') {
    return {
      id: 'workflow-collector',
      status: 'warn',
      message: `Pinned collector SHA ${shortSha} is deprecated (${evaluation.warnings.join(', ') || 'deprecated'}).`,
      remediation: `Upgrade ${WORKFLOW_PATH} to the latest official release SHA via "npx gitreceipt init" or Dependabot.`,
    };
  }

  if (evaluation.collectorStatus === 'revoked') {
    return {
      id: 'workflow-collector',
      status: 'fail',
      message: `Pinned collector SHA ${shortSha} is REVOKED (${evaluation.warnings.join(', ') || 'revoked'}).`,
      remediation: `Immediately upgrade ${WORKFLOW_PATH} to a non-revoked official release SHA.`,
    };
  }

  // collectorStatus === 'unknown'
  const hasPublishedReleases = policy.trustedCollectors.some((g) => g.releases.length > 0);
  if (!hasPublishedReleases) {
    return {
      id: 'workflow-collector',
      status: 'ok',
      message: `Workflow is pinned to official collector SHA ${shortSha} (P0 pre-release policy has no published release SHAs yet).`,
    };
  }

  if (
    EMBEDDED_RELEASE.workflowCommitSha !== null &&
    ref === EMBEDDED_RELEASE.workflowCommitSha
  ) {
    return {
      id: 'workflow-collector',
      status: 'ok',
      message: `Workflow matches embedded release collector SHA ${shortSha} (${EMBEDDED_RELEASE.tag}).`,
    };
  }

  return {
    id: 'workflow-collector',
    status: 'warn',
    message: `Pinned collector SHA ${shortSha} is not listed in the local policy table (unknown_collector). It may belong to a newer release or an unverified commit.`,
    remediation: `Update the gitreceipt CLI or verify SHA ${shortSha} against ${EMBEDDED_RELEASE.releaseUrl}.`,
  };
}

function formatHumanReport(report: DoctorReport): string {
  const lines: string[] = [];
  const repoLabel =
    report.repo !== null ? `${report.repo.owner}/${report.repo.repo}` : '(unknown remote)';
  lines.push(`GitReceipt Doctor — ${repoLabel}`);
  lines.push('');

  for (const check of report.checks) {
    const tag =
      check.status === 'ok'
        ? '[OK]  '
        : check.status === 'warn'
          ? '[WARN]'
          : check.status === 'fail'
            ? '[FAIL]'
            : '[SKIP]';
    lines.push(`${tag} ${check.id}: ${check.message}`);
    if (check.remediation !== undefined) {
      lines.push(`       Fix: ${check.remediation}`);
    }
  }

  lines.push('');
  const statusLine = report.healthy
    ? 'Status: HEALTHY (no issues found)'
    : `Status: ISSUES FOUND (${String(report.summary.fail)} failed, ${String(report.summary.warn)} warning(s))`;
  lines.push(statusLine);

  return `${lines.join('\n')}\n`;
}

export async function runDoctorCommand(
  argv: readonly string[],
  deps: CliDeps = {},
): Promise<CliOutput> {
  let options: ParsedDoctorOptions;
  try {
    options = parseDoctorArgs(argv);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      stdout: '',
      stderr: `gitreceipt doctor: ${message}\n`,
      exitCode: 1,
    };
  }

  if (options.help) {
    return {
      stdout: formatDoctorHelp(),
      stderr: '',
      exitCode: 0,
    };
  }

  const targetCwd = path.resolve(options.cwd ?? deps.cwd ?? process.cwd());
  const execCommand = deps.execCommand ?? defaultExecCommand;
  const fetchFn = deps.fetchFn ?? fetch;
  const now = (deps.now ?? (() => new Date()))();
  const policy = deps.policy ?? DEFAULT_ALGORITHM_POLICY;

  const remoteUrl = await getOriginRemoteUrl(targetCwd, execCommand);
  const repo = remoteUrl !== null ? parseGitHubRemoteUrl(remoteUrl) : null;

  const checks: DoctorCheckResult[] = [];

  // 1. Inspect .github/workflows/gitreceipt.yml
  const workflowAbsPath = path.join(targetCwd, WORKFLOW_PATH);
  let workflowContent: string | null = null;
  try {
    workflowContent = await readFile(workflowAbsPath, 'utf8');
  } catch (error: unknown) {
    const err = error as { readonly code?: string };
    if (err.code !== 'ENOENT') {
      checks.push({
        id: 'workflow-file',
        status: 'fail',
        message: `Failed to read ${WORKFLOW_PATH}: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }

  if (workflowContent === null) {
    if (checks.length === 0) {
      checks.push({
        id: 'workflow-file',
        status: 'fail',
        message: `Missing ${WORKFLOW_PATH}.`,
        remediation: 'Run "npx gitreceipt init" to generate .github/workflows/gitreceipt.yml.',
      });
    }
  } else {
    checks.push({
      id: 'workflow-file',
      status: 'ok',
      message: `Found ${WORKFLOW_PATH}.`,
    });

    const parsed = inspectWorkflowYaml(workflowContent);

    // 2. Permissions check
    const hasContentsWrite = parsed.permissions['contents'] === 'write';
    const hasIdTokenWrite = parsed.permissions['id-token'] === 'write';
    const hasActionsWrite = parsed.permissions['actions'] === 'write';

    if (parsed.hasWriteAllPermissions) {
      checks.push({
        id: 'workflow-permissions',
        status: 'warn',
        message:
          'Workflow uses overly broad "permissions: write-all". Grant only "contents: write" and "id-token: write".',
        remediation: `Replace "permissions: write-all" in ${WORKFLOW_PATH} with explicit "contents: write" and "id-token: write".`,
      });
    } else if (!hasContentsWrite || !hasIdTokenWrite) {
      const missing: string[] = [];
      if (!hasContentsWrite) {
        missing.push('contents: write');
      }
      if (!hasIdTokenWrite) {
        missing.push('id-token: write');
      }
      checks.push({
        id: 'workflow-permissions',
        status: 'fail',
        message: `Workflow is missing required permission(s): ${missing.join(', ')}.`,
        remediation: `Add ${missing.join(' and ')} under "permissions:" in ${WORKFLOW_PATH}.`,
      });
    } else if (hasActionsWrite) {
      checks.push({
        id: 'workflow-permissions',
        status: 'warn',
        message:
          'Workflow grants "actions: write", which violates GitReceipt least-privilege guardrails.',
        remediation: `Remove "actions: write" from ${WORKFLOW_PATH}; keep only "contents: write" and "id-token: write".`,
      });
    } else {
      checks.push({
        id: 'workflow-permissions',
        status: 'ok',
        message: 'Permissions strictly grant "contents: write" and "id-token: write".',
      });
    }

    // 3. Collector workflow ref & policy check
    checks.push(inspectCollectorCheck(parsed.usesRefs, policy));
  }

  // 4. Data branch (`gitreceipt-data`) presence
  const branchCheck =
    deps.checkDataBranch !== undefined
      ? await deps.checkDataBranch(targetCwd)
      : await defaultCheckDataBranch(targetCwd, execCommand);

  if (branchCheck.exists) {
    checks.push({
      id: 'data-branch',
      status: 'ok',
      message: `Orphan branch "${DATA_BRANCH_NAME}" found (${branchCheck.source}${branchCheck.detail ? `: ${branchCheck.detail}` : ''}).`,
    });
  } else {
    checks.push({
      id: 'data-branch',
      status: 'fail',
      message: `Branch "${DATA_BRANCH_NAME}" not found locally or on remote "origin".`,
      remediation: `Push ${WORKFLOW_PATH} to main/master or run "gh workflow run ${WORKFLOW_FILENAME}" to generate the initial branch.`,
    });
  }

  // 5. Manifest validation, 45-day freshness & backfill status
  const manifestData =
    deps.readManifest !== undefined
      ? await deps.readManifest(targetCwd, repo)
      : branchCheck.exists
        ? await defaultReadManifest(targetCwd, repo, execCommand, fetchFn)
        : null;

  if (manifestData === null) {
    if (!branchCheck.exists) {
      checks.push({
        id: 'manifest',
        status: 'skipped',
        message: `Skipped manifest check because "${DATA_BRANCH_NAME}" does not exist yet.`,
      });
    } else {
      checks.push({
        id: 'manifest',
        status: 'warn',
        message: `Could not read "ledger/manifest.json" from "${DATA_BRANCH_NAME}".`,
        remediation: `Fetch the data branch ("git fetch origin ${DATA_BRANCH_NAME}") or ensure the repository is reachable.`,
      });
    }
  } else {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(manifestData.raw);
    } catch (error: unknown) {
      checks.push({
        id: 'manifest',
        status: 'fail',
        message: `Invalid JSON in ledger/manifest.json (${manifestData.source}): ${error instanceof Error ? error.message : String(error)}`,
      });
      parsedJson = undefined;
    }

    if (parsedJson !== undefined) {
      const validation = ManifestSchema.safeParse(parsedJson);
      if (!validation.success) {
        const issueSummary = validation.error.issues
          .slice(0, 3)
          .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
          .join('; ');
        checks.push({
          id: 'manifest',
          status: 'fail',
          message: `ledger/manifest.json failed ManifestSchema validation: ${issueSummary}`,
        });
      } else {
        const manifest = validation.data;
        const generatedMs = Date.parse(manifest.generatedAt);
        const ageDays = (now.getTime() - generatedMs) / 86_400_000;
        const roundedAgeDays = Math.max(0, Math.floor(ageDays));

        checks.push({
          id: 'manifest',
          status: 'ok',
          message: `Manifest schema valid (${manifest.attestationMode}, contributor: ${manifest.contributor.login}, generated ${manifest.generatedAt}).`,
        });

        if (ageDays > STALE_WARNING_DAYS) {
          checks.push({
            id: 'manifest-freshness',
            status: 'warn',
            message: `Manifest is stale: last generated ${String(roundedAgeDays)} days ago (${manifest.generatedAt}), exceeding the ${String(STALE_WARNING_DAYS)}-day threshold.`,
            remediation: `Verify GitHub Actions is active and run "gh workflow enable ${WORKFLOW_FILENAME} && gh workflow run ${WORKFLOW_FILENAME}".`,
          });
        } else {
          checks.push({
            id: 'manifest-freshness',
            status: 'ok',
            message: `Manifest is fresh (${String(roundedAgeDays)} day(s) old, threshold: ${String(STALE_WARNING_DAYS)} days).`,
          });
        }

        if (!manifest.syncState.backfillCompleted) {
          const { processed, discovered } = manifest.syncState.backfillProgress;
          checks.push({
            id: 'manifest-backfill',
            status: 'warn',
            message: `Initial PR backfill is still in progress (${String(processed)}/${String(discovered)} processed).`,
            remediation: `Wait for the next scheduled run or trigger "gh workflow run ${WORKFLOW_FILENAME}" to continue backfill.`,
          });
        } else {
          checks.push({
            id: 'manifest-backfill',
            status: 'ok',
            message: 'Historical PR backfill is complete.',
          });
        }
      }
    }
  }

  // 6. Optional GitHub Actions workflow state check via `gh api`
  if (repo === null) {
    checks.push({
      id: 'workflow-state',
      status: 'skipped',
      message: 'Skipped GitHub Actions state check (no GitHub origin remote detected).',
    });
  } else {
    const wfState =
      deps.getWorkflowState !== undefined
        ? await deps.getWorkflowState(targetCwd, repo)
        : await defaultGetWorkflowState(targetCwd, repo, execCommand);

    if (!wfState.available) {
      checks.push({
        id: 'workflow-state',
        status: 'skipped',
        message: 'Skipped GitHub Actions state check (`gh` CLI unavailable or not authenticated).',
      });
    } else if (wfState.state === 'disabled_inactivity') {
      checks.push({
        id: 'workflow-state',
        status: 'fail',
        message: `GitHub Actions workflow "${WORKFLOW_FILENAME}" is disabled due to inactivity (state: disabled_inactivity).`,
        remediation: `gh workflow enable ${WORKFLOW_FILENAME}`,
      });
    } else if (wfState.state === 'active') {
      checks.push({
        id: 'workflow-state',
        status: 'ok',
        message: `GitHub Actions workflow "${WORKFLOW_FILENAME}" is active.`,
      });
    } else if (wfState.state === 'not_found') {
      checks.push({
        id: 'workflow-state',
        status: 'warn',
        message: `Workflow "${WORKFLOW_FILENAME}" was not found on GitHub Actions yet.`,
        remediation: `Push ${WORKFLOW_PATH} to your default branch on GitHub.`,
      });
    } else {
      checks.push({
        id: 'workflow-state',
        status: 'warn',
        message: `GitHub Actions workflow "${WORKFLOW_FILENAME}" is not active (state: ${wfState.state ?? 'unknown'}).`,
        remediation: `gh workflow enable ${WORKFLOW_FILENAME}`,
      });
    }
  }

  const summary = {
    ok: checks.filter((c) => c.status === 'ok').length,
    warn: checks.filter((c) => c.status === 'warn').length,
    fail: checks.filter((c) => c.status === 'fail').length,
    skipped: checks.filter((c) => c.status === 'skipped').length,
  };

  const healthy = summary.fail === 0 && summary.warn === 0;
  const exitCode: 0 | 1 = healthy ? 0 : 1;

  const report: DoctorReport = {
    healthy,
    exitCode,
    cwd: targetCwd,
    repo,
    checkedAt: now.toISOString(),
    summary,
    checks,
  };

  return {
    stdout: options.json ? `${JSON.stringify(report, null, 2)}\n` : formatHumanReport(report),
    stderr: '',
    exitCode,
  };
}
