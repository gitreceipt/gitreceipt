import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, normalize, relative, resolve, sep } from 'node:path';

import {
  BOT_GIT_AUTHOR,
  DATA_BRANCH_NAME,
  ManifestSchema,
  ProofIndexSchema,
  RecordEnvelopeSchema,
  StatsOnlyLedgerSchema,
  TombstoneSchema,
  type Manifest,
  type ProofIndex,
  type RecordEnvelope,
  type StatsOnlyLedger,
  type Tombstone,
} from '@gitreceipt/protocol';

export interface LoadedOrphanStoreState {
  readonly branchExisted: boolean;
  readonly manifest: Manifest | null;
  readonly index: ProofIndex;
  readonly records: ReadonlyMap<string, RecordEnvelope>;
  readonly statsOnly: StatsOnlyLedger | null;
  readonly tombstones: ReadonlyMap<string, Tombstone>;
  readonly existingLightSvg: string | null;
  readonly existingDarkSvg: string | null;
}

export interface OrphanCommitResult {
  readonly committed: boolean;
  readonly pushed: boolean;
  readonly commitSha: string | null;
}

export interface OrphanBranchOptions {
  readonly remoteUrl: string;
  readonly branchName?: string;
  readonly githubToken?: string;
  readonly dryRun?: boolean;
}

function buildGitEnv(options: {
  readonly githubToken?: string;
  readonly remoteUrl: string;
  readonly commitDateIso?: string;
}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: BOT_GIT_AUTHOR.name,
    GIT_AUTHOR_EMAIL: BOT_GIT_AUTHOR.email,
    GIT_COMMITTER_NAME: BOT_GIT_AUTHOR.name,
    GIT_COMMITTER_EMAIL: BOT_GIT_AUTHOR.email,
  };

  if (options.commitDateIso !== undefined) {
    env['GIT_AUTHOR_DATE'] = options.commitDateIso;
    env['GIT_COMMITTER_DATE'] = options.commitDateIso;
  }

  // Pass token via GIT_CONFIG_* extraheader so credentials never enter CLI args or .git/config.
  if (
    options.githubToken !== undefined &&
    options.githubToken.length > 0 &&
    options.remoteUrl.startsWith('https://github.com/')
  ) {
    const basic = Buffer.from(`x-access-token:${options.githubToken}`, 'utf8').toString('base64');
    env['GIT_CONFIG_COUNT'] = '1';
    env['GIT_CONFIG_KEY_0'] = 'http.https://github.com/.extraheader';
    env['GIT_CONFIG_VALUE_0'] = `AUTHORIZATION: basic ${basic}`;
  }

  return env;
}

function runGit(
  cwd: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
): string {
  return execFileSync('git', [...args], {
    cwd,
    env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function assertSafeRelativePath(workDir: string, relPath: string): string {
  if (relPath.startsWith('/') || relPath.includes('\0')) {
    throw new Error(`Unsafe relative path in orphan store: "${relPath}"`);
  }
  const normalized = normalize(relPath).replace(/\\/g, '/');
  if (
    normalized === '' ||
    normalized === '.' ||
    normalized === '..' ||
    normalized.startsWith('../') ||
    normalized.startsWith('.git/') ||
    normalized === '.git'
  ) {
    throw new Error(`Refusing to write outside managed orphan store: "${relPath}"`);
  }
  const resolved = resolve(workDir, normalized);
  const relBack = relative(workDir, resolved);
  if (relBack.startsWith('..') || relBack.split(sep)[0] === '.git') {
    throw new Error(`Path traversal detected in orphan store: "${relPath}"`);
  }
  return resolved;
}

function readJsonFileIfExists(filePath: string): unknown | null {
  if (!existsSync(filePath)) {
    return null;
  }
  const raw = readFileSync(filePath, 'utf8');
  return JSON.parse(raw) as unknown;
}

/**
 * Isolated orphan-branch Git store operating in a dedicated temporary directory.
 *
 * Hard invariants (RFC §1.2 & §5.3, IMPLEMENTATION_PLAN §5.1.3):
 * - Uses `execFileSync('git', ...)` exclusively (zero shell interpolation).
 * - Never fetches or checks out `main` — new branches are created via `git checkout --orphan`,
 *   guaranteeing ZERO common ancestor with `main`.
 * - Fixed author/committer: `github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com>`.
 * - Commits and pushes ONLY when staged managed files produce a real content diff.
 */
export class OrphanBranchWorkspace {
  readonly workDir: string;
  readonly branchName: string;
  readonly remoteUrl: string;
  private readonly githubToken: string | undefined;
  private readonly dryRun: boolean;
  private closed = false;
  private branchExisted = false;

  private constructor(
    workDir: string,
    options: OrphanBranchOptions,
  ) {
    this.workDir = workDir;
    this.branchName = options.branchName ?? DATA_BRANCH_NAME;
    this.remoteUrl = options.remoteUrl;
    this.githubToken = options.githubToken;
    this.dryRun = options.dryRun ?? false;
  }

  static open(options: OrphanBranchOptions): OrphanBranchWorkspace {
    const workDir = mkdtempSync(join(tmpdir(), 'gitreceipt-orphan-'));
    const workspace = new OrphanBranchWorkspace(workDir, options);
    try {
      workspace.initializeOrFetch();
      return workspace;
    } catch (error) {
      workspace.close();
      throw error;
    }
  }

  private gitEnv(commitDateIso?: string): NodeJS.ProcessEnv {
    return buildGitEnv({
      remoteUrl: this.remoteUrl,
      ...(this.githubToken !== undefined ? { githubToken: this.githubToken } : {}),
      ...(commitDateIso !== undefined ? { commitDateIso } : {}),
    });
  }

  private initializeOrFetch(): void {
    const env = this.gitEnv();
    runGit(this.workDir, ['init'], env);
    runGit(this.workDir, ['remote', 'add', 'origin', this.remoteUrl], env);

    const lsRemote = runGit(
      this.workDir,
      ['ls-remote', '--heads', 'origin', `refs/heads/${this.branchName}`],
      env,
    ).trim();

    if (lsRemote.length > 0) {
      this.branchExisted = true;
      runGit(
        this.workDir,
        [
          'fetch',
          '--depth=1',
          'origin',
          `refs/heads/${this.branchName}:refs/remotes/origin/${this.branchName}`,
        ],
        env,
      );
      runGit(
        this.workDir,
        ['checkout', '-B', this.branchName, `refs/remotes/origin/${this.branchName}`],
        env,
      );
    } else {
      this.branchExisted = false;
      runGit(this.workDir, ['checkout', '--orphan', this.branchName], env);
    }
  }

  loadState(): LoadedOrphanStoreState {
    const manifestRaw = readJsonFileIfExists(join(this.workDir, 'ledger', 'manifest.json'));
    const manifest = manifestRaw !== null ? ManifestSchema.parse(manifestRaw) : null;

    const indexRaw = readJsonFileIfExists(join(this.workDir, 'ledger', 'index.json'));
    const index: ProofIndex = indexRaw !== null ? ProofIndexSchema.parse(indexRaw) : [];

    const statsOnlyRaw = readJsonFileIfExists(join(this.workDir, 'ledger', 'stats-only.json'));
    const statsOnly = statsOnlyRaw !== null ? StatsOnlyLedgerSchema.parse(statsOnlyRaw) : null;

    const records = new Map<string, RecordEnvelope>();
    const recordsDir = join(this.workDir, 'ledger', 'records');
    if (existsSync(recordsDir)) {
      for (const fileName of readdirSync(recordsDir).sort()) {
        if (!fileName.endsWith('.json')) {
          continue;
        }
        const parsed = RecordEnvelopeSchema.parse(
          JSON.parse(readFileSync(join(recordsDir, fileName), 'utf8')) as unknown,
        );
        records.set(parsed.recordId, parsed);
      }
    }

    const tombstones = new Map<string, Tombstone>();
    const tombstonesDir = join(this.workDir, 'ledger', 'tombstones');
    if (existsSync(tombstonesDir)) {
      for (const fileName of readdirSync(tombstonesDir).sort()) {
        if (!fileName.endsWith('.json')) {
          continue;
        }
        const parsed = TombstoneSchema.parse(
          JSON.parse(readFileSync(join(tombstonesDir, fileName), 'utf8')) as unknown,
        );
        tombstones.set(parsed.recordId, parsed);
      }
    }

    const lightSvgPath = join(this.workDir, 'cards', 'summary-light.svg');
    const darkSvgPath = join(this.workDir, 'cards', 'summary-dark.svg');
    const existingLightSvg = existsSync(lightSvgPath) ? readFileSync(lightSvgPath, 'utf8') : null;
    const existingDarkSvg = existsSync(darkSvgPath) ? readFileSync(darkSvgPath, 'utf8') : null;

    return {
      branchExisted: this.branchExisted,
      manifest,
      index,
      records,
      statsOnly,
      tombstones,
      existingLightSvg,
      existingDarkSvg,
    };
  }

  /**
   * Atomically stage the validated file set into the orphan branch working tree,
   * detect real content changes, and commit + push ONLY if changed.
   */
  commitAndPush(params: {
    readonly files: ReadonlyMap<string, string>;
    readonly managedRemoveIfAbsent?: readonly string[];
    readonly commitMessage: string;
    readonly commitDateIso?: string;
  }): OrphanCommitResult {
    // Stage into an isolated sibling directory first so any write error leaves workDir clean.
    const stagingDir = mkdtempSync(join(tmpdir(), 'gitreceipt-stage-'));
    try {
      for (const [relPath, content] of params.files) {
        assertSafeRelativePath(this.workDir, relPath);
        const stagedTarget = assertSafeRelativePath(stagingDir, relPath);
        mkdirSync(dirname(stagedTarget), { recursive: true });
        writeFileSync(stagedTarget, content, 'utf8');
      }

      // Apply staged files to workDir only after all staged writes succeeded.
      for (const [relPath, content] of params.files) {
        const target = assertSafeRelativePath(this.workDir, relPath);
        mkdirSync(dirname(target), { recursive: true });
        if (existsSync(target)) {
          const existing = readFileSync(target, 'utf8');
          if (existing === content) {
            continue;
          }
        }
        writeFileSync(target, content, 'utf8');
      }

      // Remove obsolete managed files explicitly flagged (e.g. removed records or disabled stats-only).
      if (params.managedRemoveIfAbsent !== undefined) {
        for (const relPath of params.managedRemoveIfAbsent) {
          if (params.files.has(relPath)) {
            continue;
          }
          const target = assertSafeRelativePath(this.workDir, relPath);
          if (existsSync(target)) {
            rmSync(target, { force: true });
          }
        }
      }
    } finally {
      rmSync(stagingDir, { recursive: true, force: true });
    }

    const env = this.gitEnv(params.commitDateIso);
    runGit(this.workDir, ['add', '-A'], env);
    const status = runGit(this.workDir, ['status', '--porcelain'], env).trim();

    if (status.length === 0) {
      return {
        committed: false,
        pushed: false,
        commitSha: null,
      };
    }

    runGit(this.workDir, ['commit', '-m', params.commitMessage], env);
    const commitSha = runGit(this.workDir, ['rev-parse', 'HEAD'], env).trim();

    if (!this.dryRun) {
      runGit(
        this.workDir,
        ['push', 'origin', `HEAD:refs/heads/${this.branchName}`],
        env,
      );
    }

    return {
      committed: true,
      pushed: !this.dryRun,
      commitSha,
    };
  }

  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    rmSync(this.workDir, { recursive: true, force: true });
  }
}

export function buildGitHubRemoteUrl(repository: string): string {
  return `https://github.com/${repository}.git`;
}
