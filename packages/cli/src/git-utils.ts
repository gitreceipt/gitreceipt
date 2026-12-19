import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import type { AlgorithmPolicy } from '@gitreceipt/protocol';
import type { BundleVerifierFn, LoadedTrustedRoot } from '@gitreceipt/verifier-node';

const execFileAsync = promisify(execFile);

export interface CliOutput {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

export interface CommandExecResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

export interface GitHubRepoRef {
  readonly owner: string;
  readonly repo: string;
}

export interface DataBranchCheckResult {
  readonly exists: boolean;
  readonly source: 'remote' | 'local' | 'none';
  readonly detail?: string;
}

export interface ManifestReadResult {
  readonly raw: string;
  readonly source: string;
}

export interface WorkflowStateResult {
  readonly available: boolean;
  readonly state: string | null;
  readonly name?: string;
  readonly error?: string;
}

export interface OtsProofInfo {
  readonly headSeq: number;
  readonly path: string;
  readonly bytes: Uint8Array;
  readonly createdAt?: string | null;
}

export interface OtsCalendarsCheckResult {
  readonly reachable: readonly string[];
  readonly unreachable: readonly string[];
}

export interface PromptAdapter {
  ask(question: string): Promise<string>;
  close(): void;
}

export interface CliDeps {
  readonly cwd?: string;
  readonly homeDir?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly now?: () => Date;
  readonly randomInt?: (min: number, maxExclusive: number) => number;
  readonly isInteractive?: boolean;
  readonly createPrompt?: () => PromptAdapter;
  readonly execCommand?: (
    command: string,
    args: readonly string[],
    options: { readonly cwd: string },
  ) => Promise<CommandExecResult>;
  readonly readGitBinary?: (cwd: string, gitSpec: string) => Promise<Uint8Array | null>;
  readonly fetchFn?: typeof fetch;
  readonly policy?: AlgorithmPolicy;
  readonly trustedRoot?: LoadedTrustedRoot;
  readonly bundleVerifier?: BundleVerifierFn;
  readonly checkDataBranch?: (cwd: string) => Promise<DataBranchCheckResult>;
  readonly readManifest?: (
    cwd: string,
    repo: GitHubRepoRef | null,
  ) => Promise<ManifestReadResult | null>;
  readonly readOtsProofs?: (
    cwd: string,
    repo: GitHubRepoRef | null,
  ) => Promise<readonly OtsProofInfo[] | null>;
  readonly checkOtsCalendars?: () => Promise<OtsCalendarsCheckResult>;
  readonly getWorkflowState?: (
    cwd: string,
    repo: GitHubRepoRef,
  ) => Promise<WorkflowStateResult>;
}

const GITHUB_OWNER_REPO_SEGMENT = /^[A-Za-z0-9._-]+$/;
const SAFE_RECORD_ID_REGEX = /^[A-Za-z0-9._+=-]+$/;

/**
 * Validate a GitHub GraphQL PR node ID (both next-gen `PR_kwDO...` and classic
 * base64 `MDExOlB1bGxSZXF1ZXN0MTIzNDU=` IDs containing `+` / `=`) while blocking
 * path separators (`/`, `\`), `..`, `.`, null bytes, and whitespace.
 */
export function isSafeRecordId(recordId: string): boolean {
  return (
    recordId.length > 0 &&
    recordId !== '.' &&
    recordId !== '..' &&
    !recordId.includes('..') &&
    SAFE_RECORD_ID_REGEX.test(recordId)
  );
}

/**
 * Parse a GitHub `owner/repo` pair from common HTTPS or SSH remote URL formats.
 */
export function parseGitHubRemoteUrl(remoteUrl: string): GitHubRepoRef | null {
  const trimmed = remoteUrl.trim();
  if (trimmed.length === 0) {
    return null;
  }

  // SCP-like SSH format: git@github.com:owner/repo(.git)
  const scpMatch = /^[^@\s]+@github\.com:([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(trimmed);
  if (scpMatch !== null) {
    const owner = scpMatch[1];
    const repo = scpMatch[2];
    if (
      owner !== undefined &&
      repo !== undefined &&
      GITHUB_OWNER_REPO_SEGMENT.test(owner) &&
      GITHUB_OWNER_REPO_SEGMENT.test(repo)
    ) {
      return { owner, repo };
    }
    return null;
  }

  // URL format: https://github.com/owner/repo(.git) or ssh://git@github.com/owner/repo(.git)
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.hostname.toLowerCase() !== 'github.com') {
    return null;
  }

  const parts = parsed.pathname
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
    .split('/');

  if (parts.length !== 2) {
    return null;
  }

  const owner = parts[0];
  const rawRepo = parts[1];
  if (owner === undefined || rawRepo === undefined) {
    return null;
  }

  const repo = rawRepo.endsWith('.git') ? rawRepo.slice(0, -4) : rawRepo;
  if (
    owner.length === 0 ||
    repo.length === 0 ||
    !GITHUB_OWNER_REPO_SEGMENT.test(owner) ||
    !GITHUB_OWNER_REPO_SEGMENT.test(repo)
  ) {
    return null;
  }

  return { owner, repo };
}

export async function defaultExecCommand(
  command: string,
  args: readonly string[],
  options: { readonly cwd: string },
): Promise<CommandExecResult> {
  try {
    const { stdout, stderr } = await execFileAsync(command, [...args], {
      cwd: options.cwd,
      encoding: 'utf8',
      timeout: 15_000,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
      },
    });
    return {
      stdout,
      stderr,
      exitCode: 0,
    };
  } catch (error: unknown) {
    const err = error as {
      readonly stdout?: string;
      readonly stderr?: string;
      readonly code?: number | string;
      readonly message?: string;
    };
    const exitCode = typeof err.code === 'number' ? err.code : 1;
    return {
      stdout: typeof err.stdout === 'string' ? err.stdout : '',
      stderr:
        typeof err.stderr === 'string' && err.stderr.length > 0
          ? err.stderr
          : (err.message ?? 'Command execution failed'),
      exitCode,
    };
  }
}

export async function defaultReadGitBinary(
  cwd: string,
  gitSpec: string,
): Promise<Uint8Array | null> {
  try {
    const { stdout } = await execFileAsync('git', ['show', gitSpec], {
      cwd,
      encoding: 'buffer',
      maxBuffer: 16 * 1024 * 1024,
      timeout: 15_000,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
      },
    });
    return new Uint8Array(stdout.buffer, stdout.byteOffset, stdout.byteLength);
  } catch {
    return null;
  }
}

export async function getOriginRemoteUrl(
  cwd: string,
  execCommand: NonNullable<CliDeps['execCommand']> = defaultExecCommand,
): Promise<string | null> {
  const result = await execCommand('git', ['remote', 'get-url', 'origin'], { cwd });
  if (result.exitCode !== 0) {
    return null;
  }
  const url = result.stdout.trim();
  return url.length > 0 ? url : null;
}

export async function isInsideGitRepo(
  cwd: string,
  execCommand: NonNullable<CliDeps['execCommand']> = defaultExecCommand,
): Promise<boolean> {
  const result = await execCommand('git', ['rev-parse', '--is-inside-work-tree'], { cwd });
  return result.exitCode === 0 && result.stdout.trim() === 'true';
}

export async function checkGhAvailability(
  cwd: string,
  execCommand: NonNullable<CliDeps['execCommand']> = defaultExecCommand,
): Promise<{ readonly installed: boolean; readonly authenticated: boolean }> {
  const versionRes = await execCommand('gh', ['--version'], { cwd });
  if (versionRes.exitCode !== 0) {
    return { installed: false, authenticated: false };
  }
  const authRes = await execCommand('gh', ['auth', 'status'], { cwd });
  return {
    installed: true,
    authenticated: authRes.exitCode === 0,
  };
}
