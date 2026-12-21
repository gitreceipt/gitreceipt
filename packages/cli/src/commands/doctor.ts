import { readFile } from 'node:fs/promises';
import path from 'node:path';

import {
  DATA_BRANCH_NAME,
  DEFAULT_OTS_CALENDARS,
  ManifestSchema,
  OTS_PENDING_WARNING_HOURS,
  README_FEATURED_MARKER_END,
  README_FEATURED_MARKER_START,
  README_MARKER_END,
  README_MARKER_START,
  STALE_WARNING_DAYS,
  SnapshotBundleSchema,
  WORKFLOW_FILENAME,
  WORKFLOW_PATH,
  evaluateCollectorTrust,
  extractOtsCommitments,
  normalizeWorkflowRef,
  parseOtsFile,
  type AlgorithmPolicy,
  type Manifest,
} from '@gitreceipt/protocol';

import { EMBEDDED_RELEASE, getCliAlgorithmPolicy } from '../embedded-release.js';
import {
  defaultExecCommand,
  defaultReadGitBinary,
  getOriginRemoteUrl,
  parseGitHubRemoteUrl,
  type CliDeps,
  type CliOutput,
  type DataBranchCheckResult,
  type GitHubRepoRef,
  type ManifestReadResult,
  type OtsCalendarsCheckResult,
  type OtsProofInfo,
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
  readonly offline: boolean;
  readonly cwd: string | undefined;
}

const COMMIT_SHA_40_REGEX = /^[0-9a-f]{40}$/;
const HEAD_OTS_FILENAME_REGEX = /(?:^|\/)head-(\d+)\.ots$/;

function formatDoctorHelp(): string {
  return [
    'Usage: gitreceipt doctor [options]',
    '',
    'Inspect GitReceipt workflow permissions, collector pinning, origin receipt config,',
    'data branch, manifest freshness, OpenTimestamps proofs & calendars, and Actions state.',
    '',
    'Options:',
    '      --json          Output structured JSON report',
    '      --offline       Only inspect local Git refs and files. Skip all network checks',
    '      --cwd <path>    Target repository directory [default: current directory]',
    '  -h, --help          Show this help message',
    '',
  ].join('\n');
}

function parseDoctorArgs(argv: readonly string[]): ParsedDoctorOptions {
  let help = false;
  let json = false;
  let offline = false;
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
    if (arg === '--offline') {
      offline = true;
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

  return { help, json, offline, cwd };
}

async function defaultCheckDataBranch(
  cwd: string,
  execCommand: NonNullable<CliDeps['execCommand']>,
  offline: boolean,
): Promise<DataBranchCheckResult> {
  if (!offline) {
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

async function defaultReadOtsProofs(
  cwd: string,
  repo: GitHubRepoRef | null,
  offline: boolean,
  execCommand: NonNullable<CliDeps['execCommand']>,
  readGitBinary: NonNullable<CliDeps['readGitBinary']>,
  fetchFn: typeof fetch,
): Promise<readonly OtsProofInfo[] | null> {
  // 1. Try local git branch (`origin/gitreceipt-data` or `gitreceipt-data`)
  for (const ref of [`origin/${DATA_BRANCH_NAME}`, DATA_BRANCH_NAME]) {
    const lsRes = await execCommand('git', ['ls-tree', '--name-only', ref, 'proofs/'], { cwd });
    if (lsRes.exitCode !== 0) {
      continue;
    }
    const paths = lsRes.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => HEAD_OTS_FILENAME_REGEX.test(line));
    if (paths.length === 0) {
      continue;
    }
    const proofs: OtsProofInfo[] = [];
    for (const relPath of paths) {
      const match = HEAD_OTS_FILENAME_REGEX.exec(relPath);
      if (match === null || match[1] === undefined) {
        continue;
      }
      const headSeq = Number(match[1]);
      const bytes = await readGitBinary(cwd, `${ref}:${relPath}`);
      if (bytes === null) {
        continue;
      }
      const logRes = await execCommand('git', ['log', '-1', '--format=%cI', ref, '--', relPath], {
        cwd,
      });
      const createdAt =
        logRes.exitCode === 0 && logRes.stdout.trim().length > 0 ? logRes.stdout.trim() : null;
      proofs.push({ headSeq, path: relPath, bytes, createdAt });
    }
    return proofs.sort((a, b) => a.headSeq - b.headSeq);
  }

  // 2. Fallback: read from remote `snapshot-bundle.json` when online
  if (!offline && repo !== null) {
    const url = `https://raw.githubusercontent.com/${repo.owner}/${repo.repo}/${DATA_BRANCH_NAME}/ledger/snapshot-bundle.json`;
    try {
      const response = await fetchFn(url, {
        headers: { accept: 'application/json' },
      });
      if (response.ok) {
        const parsed = SnapshotBundleSchema.safeParse(JSON.parse(await response.text()));
        if (parsed.success && parsed.data.proofs !== undefined) {
          return parsed.data.proofs.heads.map((entry) => {
            const buf = Buffer.from(entry.otsBase64, 'base64');
            return {
              headSeq: entry.headSeq,
              path: `proofs/head-${String(entry.headSeq)}.ots`,
              bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength),
              createdAt: parsed.data.generatedAt,
            };
          });
        }
      }
    } catch {
      // Ignore network errors
    }
  }

  return [];
}

async function defaultCheckOtsCalendars(fetchFn: typeof fetch): Promise<OtsCalendarsCheckResult> {
  const reachable: string[] = [];
  const unreachable: string[] = [];

  await Promise.all(
    DEFAULT_OTS_CALENDARS.map(async (calendar) => {
      try {
        const response = await fetchFn(`${calendar}/`, {
          method: 'GET',
          signal: AbortSignal.timeout(4_000),
        });
        if (response.status < 500) {
          reachable.push(calendar);
        } else {
          unreachable.push(calendar);
        }
      } catch {
        unreachable.push(calendar);
      }
    }),
  );

  // Sort deterministically by DEFAULT_OTS_CALENDARS order
  const order = new Map<string, number>(DEFAULT_OTS_CALENDARS.map((c, idx) => [c, idx]));
  reachable.sort((a, b) => (order.get(a) ?? 99) - (order.get(b) ?? 99));
  unreachable.sort((a, b) => (order.get(a) ?? 99) - (order.get(b) ?? 99));

  return { reachable, unreachable };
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
      remediation: 'Run "npx @gitreceipt/cli init" to restore the official reusable workflow reference.',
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
      remediation: `Upgrade ${WORKFLOW_PATH} to the latest official release SHA via "npx @gitreceipt/cli init" or Dependabot.`,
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

  return {
    id: 'workflow-collector',
    status: 'warn',
    message: `Pinned collector SHA ${shortSha} is not listed in the local policy table (unknown_collector). It may belong to a newer release or an unverified commit.`,
    remediation: `Update the gitreceipt CLI or verify SHA ${shortSha} against ${EMBEDDED_RELEASE.releaseUrl}.`,
  };
}

function inspectOriginReceiptInputCheck(
  withInputs: Readonly<Record<string, string>>,
): DoctorCheckResult {
  const raw = withInputs['include_origin_receipt'];
  if (raw === undefined || raw.trim() === '') {
    return {
      id: 'workflow-origin-receipt',
      status: 'ok',
      message: 'Origin receipts enabled (include_origin_receipt: true by default).',
    };
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'true') {
    return {
      id: 'workflow-origin-receipt',
      status: 'ok',
      message: 'Origin receipts enabled (include_origin_receipt: true).',
    };
  }
  if (normalized === 'false') {
    return {
      id: 'workflow-origin-receipt',
      status: 'ok',
      message: 'Origin receipts disabled by workflow configuration (include_origin_receipt: false).',
    };
  }
  return {
    id: 'workflow-origin-receipt',
    status: 'fail',
    message: `Invalid value for with.include_origin_receipt in ${WORKFLOW_PATH}: "${raw}" (expected true or false).`,
    remediation: `Set "include_origin_receipt: true" or "include_origin_receipt: false" in ${WORKFLOW_PATH}.`,
  };
}

function inspectReadmeCardCheck(
  readmeContent: string | null,
  repo: GitHubRepoRef | null,
): DoctorCheckResult {
  if (readmeContent === null) {
    return {
      id: 'readme-card',
      status: 'skipped',
      message: 'Skipped README.md card URL check (README.md not found).',
    };
  }

  const startIdx = readmeContent.indexOf(README_MARKER_START);
  const endIdx = readmeContent.indexOf(README_MARKER_END);

  if ((startIdx !== -1) !== (endIdx !== -1) || (startIdx !== -1 && endIdx < startIdx)) {
    return {
      id: 'readme-card',
      status: 'fail',
      message: `Malformed GitReceipt markers in README.md (missing or out-of-order ${README_MARKER_START} / ${README_MARKER_END}).`,
      remediation: 'Run "npx @gitreceipt/cli init" to repair the README.md card block.',
    };
  }

  const hasMarkers = startIdx !== -1 && endIdx !== -1;
  const block = hasMarkers
    ? readmeContent.slice(startIdx, endIdx + README_MARKER_END.length)
    : readmeContent;

  if (!hasMarkers && !block.includes(`/${DATA_BRANCH_NAME}/cards/`)) {
    return {
      id: 'readme-card',
      status: 'skipped',
      message: 'Skipped README.md card URL check (no GitReceipt card block found in README.md).',
    };
  }

  if (/<login>/i.test(block)) {
    return {
      id: 'readme-card',
      status: 'fail',
      message: 'README.md GitReceipt card block still contains an unreplaced "<login>" placeholder.',
      remediation: 'Replace "<login>" with your GitHub username or run "npx @gitreceipt/cli init".',
    };
  }

  const rawUrlRegex = new RegExp(
    `https://raw\\.githubusercontent\\.com/([^/\\s"']+)/([^/\\s"']+)/${DATA_BRANCH_NAME}/([^\\s"']+)`,
    'gi',
  );
  const treeUrlRegex = new RegExp(
    `https://github\\.com/([^/\\s"']+)/([^/\\s"']+)/tree/${DATA_BRANCH_NAME}`,
    'gi',
  );
  const verifierUrlRegex = /https:\/\/gitreceipt\.org\/\?u=([^&"'\s<>]+)/gi;

  const rawMatches = [...block.matchAll(rawUrlRegex)];
  const treeMatches = [...block.matchAll(treeUrlRegex)];
  const verifierMatches = [...block.matchAll(verifierUrlRegex)];

  if (rawMatches.length === 0) {
    return {
      id: 'readme-card',
      status: 'warn',
      message: `No "${DATA_BRANCH_NAME}" card image URLs found inside the README.md GitReceipt block.`,
      remediation: 'Run "npx @gitreceipt/cli init" to regenerate the README.md card block.',
    };
  }

  if (repo === null) {
    return {
      id: 'readme-card',
      status: 'skipped',
      message: 'Skipped README.md repository URL match check (no GitHub origin remote detected).',
    };
  }

  const expectedOwner = repo.owner.toLowerCase();
  const expectedRepo = repo.repo.toLowerCase();
  const mismatches: string[] = [];

  for (const match of rawMatches) {
    const owner = match[1] ?? '';
    const repoName = match[2] ?? '';
    const assetPath = match[3] ?? '';
    if (owner.toLowerCase() !== expectedOwner || repoName.toLowerCase() !== expectedRepo) {
      mismatches.push(`${owner}/${repoName} (${assetPath})`);
    }
  }

  for (const match of treeMatches) {
    const owner = match[1] ?? '';
    const repoName = match[2] ?? '';
    if (owner.toLowerCase() !== expectedOwner || repoName.toLowerCase() !== expectedRepo) {
      mismatches.push(`${owner}/${repoName} (tree/${DATA_BRANCH_NAME})`);
    }
  }

  for (const match of verifierMatches) {
    const rawUser = match[1] ?? '';
    let decodedUser = rawUser;
    try {
      decodedUser = decodeURIComponent(rawUser);
    } catch {
      // Keep raw string if malformed percent-encoding
    }
    if (decodedUser.toLowerCase() !== expectedOwner) {
      mismatches.push(`gitreceipt.org/?u=${decodedUser}`);
    }
  }

  if (mismatches.length > 0) {
    const uniqueMismatches = [...new Set(mismatches)].slice(0, 4);
    return {
      id: 'readme-card',
      status: 'fail',
      message: `README.md GitReceipt card URL(s) do not match ${repo.owner}/${repo.repo}: ${uniqueMismatches.join(', ')}.`,
      remediation: 'Fix the repository typo in README.md or run "npx @gitreceipt/cli init" to regenerate the card block.',
    };
  }

  return {
    id: 'readme-card',
    status: 'ok',
    message: `README.md GitReceipt card URLs match ${repo.owner}/${repo.repo} (${DATA_BRANCH_NAME}).`,
  };
}

function inspectReadmeFeaturedMarkersCheck(
  readmeContent: string | null,
  syncReadmeFeatured: boolean,
): DoctorCheckResult | null {
  if (readmeContent === null) {
    if (!syncReadmeFeatured) {
      return null;
    }
    return {
      id: 'readme-featured-markers',
      status: 'warn',
      message: `Workflow enables "sync_readme_featured: true", but README.md was not found.`,
      remediation:
        'Create README.md or run "npx @gitreceipt/cli init --with-featured-links" to insert the featured PRs marker block.',
    };
  }

  const firstStart = readmeContent.indexOf(README_FEATURED_MARKER_START);
  const lastStart = readmeContent.lastIndexOf(README_FEATURED_MARKER_START);
  const firstEnd = readmeContent.indexOf(README_FEATURED_MARKER_END);
  const lastEnd = readmeContent.lastIndexOf(README_FEATURED_MARKER_END);

  const hasAny = firstStart !== -1 || firstEnd !== -1;
  if (!syncReadmeFeatured && !hasAny) {
    return null;
  }

  if (firstStart === -1 || firstEnd === -1) {
    return {
      id: 'readme-featured-markers',
      status: 'warn',
      message: syncReadmeFeatured
        ? `Workflow enables "sync_readme_featured: true", but README.md is missing ${README_FEATURED_MARKER_START} / ${README_FEATURED_MARKER_END} markers.`
        : `Malformed GitReceipt featured PRs markers in README.md (missing matching ${README_FEATURED_MARKER_START} / ${README_FEATURED_MARKER_END}).`,
      remediation:
        'Run "npx @gitreceipt/cli init --with-featured-links" to insert or repair the featured PRs marker block.',
    };
  }

  if (firstStart !== lastStart || firstEnd !== lastEnd) {
    return {
      id: 'readme-featured-markers',
      status: 'warn',
      message: `Duplicate ${README_FEATURED_MARKER_START} / ${README_FEATURED_MARKER_END} markers found in README.md; auto-sync will skip updating.`,
      remediation:
        'Remove duplicate GitReceipt featured marker comments from README.md so only one START/END pair remains.',
    };
  }

  if (firstEnd < firstStart) {
    return {
      id: 'readme-featured-markers',
      status: 'warn',
      message: `Out-of-order ${README_FEATURED_MARKER_START} / ${README_FEATURED_MARKER_END} markers in README.md.`,
      remediation:
        'Ensure <!-- GITRECEIPT:FEATURED:START --> appears before <!-- GITRECEIPT:FEATURED:END --> in README.md.',
    };
  }

  return {
    id: 'readme-featured-markers',
    status: 'ok',
    message: 'README.md contains a valid GitReceipt featured PRs marker block.',
  };
}

function evaluateOtsProofsCheck(params: {
  readonly branchExists: boolean;
  readonly manifest: Manifest | null;
  readonly proofs: readonly OtsProofInfo[] | null;
  readonly now: Date;
}): DoctorCheckResult {
  const { branchExists, manifest, proofs, now } = params;
  if (!branchExists) {
    return {
      id: 'ots-proofs',
      status: 'skipped',
      message: `Skipped OpenTimestamps proof check because "${DATA_BRANCH_NAME}" does not exist yet.`,
    };
  }

  if (proofs === null || proofs.length === 0) {
    if (manifest === null || manifest.attestationMode === 'p0-collected') {
      return {
        id: 'ots-proofs',
        status: 'skipped',
        message: 'Skipped OpenTimestamps proof check (no OTS proofs in p0-collected mode).',
      };
    }
    return {
      id: 'ots-proofs',
      status: 'warn',
      message: 'No OpenTimestamps proofs found under proofs/head-*.ots (ledger is not yet Bitcoin-anchored).',
      remediation: `Trigger "gh workflow run ${WORKFLOW_FILENAME}" to stamp the current Ledger Head with OTS calendars.`,
    };
  }

  const malformed: string[] = [];
  const stalePending: string[] = [];
  let recentPendingCount = 0;
  let confirmedCount = 0;
  let highestBlockHeight: number | null = null;

  for (const proof of proofs) {
    try {
      const parsed = parseOtsFile(proof.bytes);
      const commitments = extractOtsCommitments(parsed);
      if (commitments.bitcoinAttestations.length > 0) {
        confirmedCount += 1;
        for (const att of commitments.bitcoinAttestations) {
          if (highestBlockHeight === null || att.height > highestBlockHeight) {
            highestBlockHeight = att.height;
          }
        }
      } else if (commitments.pendingAttestations.length > 0) {
        const refTimeStr = proof.createdAt ?? manifest?.generatedAt ?? null;
        const refMs = refTimeStr !== null ? Date.parse(refTimeStr) : Number.NaN;
        const ageHours = Number.isFinite(refMs) ? (now.getTime() - refMs) / 3_600_000 : 0;
        if (ageHours > OTS_PENDING_WARNING_HOURS) {
          stalePending.push(`${proof.path} (${String(Math.floor(ageHours))}h pending)`);
        } else {
          recentPendingCount += 1;
        }
      } else {
        malformed.push(`${proof.path} (contains no Bitcoin or pending attestations)`);
      }
    } catch (error: unknown) {
      malformed.push(
        `${proof.path} (${error instanceof Error ? error.message : String(error)})`,
      );
    }
  }

  if (malformed.length > 0) {
    return {
      id: 'ots-proofs',
      status: 'fail',
      message: `Malformed OpenTimestamps proof(s): ${malformed.join('; ')}.`,
      remediation: `Re-run "${WORKFLOW_FILENAME}" or inspect corrupted .ots files on "${DATA_BRANCH_NAME}".`,
    };
  }

  if (stalePending.length > 0) {
    return {
      id: 'ots-proofs',
      status: 'warn',
      message: `OpenTimestamps proof(s) pending for >${String(OTS_PENDING_WARNING_HOURS)}h: ${stalePending.join(', ')}.`,
      remediation: `Run "gh workflow run ${WORKFLOW_FILENAME}" to upgrade pending proofs via OTS calendars.`,
    };
  }

  if (recentPendingCount > 0 && confirmedCount === 0) {
    return {
      id: 'ots-proofs',
      status: 'ok',
      message: `${String(recentPendingCount)} OpenTimestamps proof(s) pending Bitcoin confirmation (<=${String(OTS_PENDING_WARNING_HOURS)}h old).`,
    };
  }

  return {
    id: 'ots-proofs',
    status: 'ok',
    message: `OpenTimestamps proofs healthy (${String(confirmedCount)} confirmed${highestBlockHeight !== null ? `, latest Bitcoin block #${String(highestBlockHeight)}` : ''}${recentPendingCount > 0 ? `, ${String(recentPendingCount)} pending <=${String(OTS_PENDING_WARNING_HOURS)}h` : ''}).`,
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
  const readGitBinary = deps.readGitBinary ?? defaultReadGitBinary;
  const fetchFn = deps.fetchFn ?? fetch;
  const now = (deps.now ?? (() => new Date()))();
  const policy = deps.policy ?? getCliAlgorithmPolicy();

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

  let syncReadmeFeatured = false;
  if (workflowContent === null) {
    if (checks.length === 0) {
      checks.push({
        id: 'workflow-file',
        status: 'fail',
        message: `Missing ${WORKFLOW_PATH}.`,
        remediation: 'Run "npx @gitreceipt/cli init" to generate .github/workflows/gitreceipt.yml.',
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

    // 4. Workflow include_origin_receipt input state
    checks.push(inspectOriginReceiptInputCheck(parsed.withInputs));
    syncReadmeFeatured = parsed.withInputs['sync_readme_featured']?.trim().toLowerCase() === 'true';
  }

  // 4b. README.md card URL consistency check (catches typos & unreplaced <login> placeholders)
  let readmeContent: string | null = null;
  try {
    readmeContent = await readFile(path.join(targetCwd, 'README.md'), 'utf8');
  } catch {
    readmeContent = null;
  }
  checks.push(inspectReadmeCardCheck(readmeContent, repo));
  const featuredMarkersCheck = inspectReadmeFeaturedMarkersCheck(readmeContent, syncReadmeFeatured);
  if (featuredMarkersCheck !== null) {
    checks.push(featuredMarkersCheck);
  }

  // 5. Data branch (`gitreceipt-data`) presence
  const branchCheck =
    deps.checkDataBranch !== undefined
      ? await deps.checkDataBranch(targetCwd)
      : await defaultCheckDataBranch(targetCwd, execCommand, options.offline);

  if (branchCheck.exists) {
    checks.push({
      id: 'data-branch',
      status: 'ok',
      message: `Orphan branch "${DATA_BRANCH_NAME}" found (${branchCheck.source}${branchCheck.detail ? `: ${branchCheck.detail}` : ''}).`,
    });
  } else {
    checks.push({
      id: 'data-branch',
      status: options.offline ? 'skipped' : 'fail',
      message: options.offline ? 'Data branch is not available locally (--offline).' : `Branch "${DATA_BRANCH_NAME}" not found locally or on remote "origin".`,
      remediation: options.offline
        ? 'Run doctor online to check whether the data branch exists on origin.'
        : `Push ${WORKFLOW_PATH} to the default branch or run "gh workflow run ${WORKFLOW_FILENAME}" to generate the initial branch.`,
    });
  }

  // 6. Manifest validation, 45-day freshness & backfill status
  let validManifest: Manifest | null = null;
  const manifestData =
    deps.readManifest !== undefined
      ? await deps.readManifest(targetCwd, repo)
      : branchCheck.exists
        ? await defaultReadManifest(targetCwd, options.offline ? null : repo, execCommand, fetchFn)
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
        validManifest = manifest;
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

  // 7. OpenTimestamps proofs check (pending > 24h warn, malformed fail, confirmed ok)
  const otsProofs =
    deps.readOtsProofs !== undefined
      ? await deps.readOtsProofs(targetCwd, repo)
      : branchCheck.exists
        ? await defaultReadOtsProofs(
            targetCwd,
            repo,
            options.offline,
            execCommand,
            readGitBinary,
            fetchFn,
          )
        : null;

  checks.push(
    evaluateOtsProofsCheck({
      branchExists: branchCheck.exists,
      manifest: validManifest,
      proofs: otsProofs,
      now,
    }),
  );

  // 8. OpenTimestamps calendar reachability check
  if (options.offline) {
    checks.push({
      id: 'ots-calendars',
      status: 'skipped',
      message: 'Skipped OpenTimestamps calendar reachability check (--offline).',
    });
  } else {
    const calResult =
      deps.checkOtsCalendars !== undefined
        ? await deps.checkOtsCalendars()
        : await defaultCheckOtsCalendars(fetchFn);
    const total = calResult.reachable.length + calResult.unreachable.length;

    if (calResult.reachable.length >= 2) {
      checks.push({
        id: 'ots-calendars',
        status: 'ok',
        message: `OpenTimestamps calendars reachable (${String(calResult.reachable.length)}/${String(total)}).`,
      });
    } else if (calResult.reachable.length === 1) {
      checks.push({
        id: 'ots-calendars',
        status: 'warn',
        message: `Only 1/${String(total)} OpenTimestamps calendars reachable (at least 2 recommended); unreachable: ${calResult.unreachable.join(', ')}.`,
        remediation: 'Check outbound HTTPS connectivity to OpenTimestamps calendar pools.',
      });
    } else {
      checks.push({
        id: 'ots-calendars',
        status: 'warn',
        message: `OpenTimestamps calendars unreachable (0/${String(total)}): ${calResult.unreachable.join(', ')}.`,
        remediation: 'Check outbound HTTPS connectivity to OpenTimestamps calendars or pass --offline.',
      });
    }
  }

  // 9. Optional GitHub Actions workflow state check via `gh api`
  if (options.offline || repo === null) {
    checks.push({
      id: 'workflow-state',
      status: 'skipped',
      message: options.offline ? 'Skipped GitHub Actions state check (--offline).' : 'Skipped GitHub Actions state check (no GitHub origin remote detected).',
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
