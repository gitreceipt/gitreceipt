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
  BitcoinBlockHeaderRecordSchema,
  DATA_BRANCH_NAME,
  LedgerHeadEnvelopeSchema,
  LeavesFileSchema,
  ManifestSchema,
  OriginReceiptFileSchema,
  ProofIndexSchema,
  RecordEnvelopeSchema,
  RetainedUnverifiedLedgerSchema,
  StatsOnlyLedgerSchema,
  TombstoneSchema,
  type BitcoinBlockHeaderRecord,
  type LedgerHeadEnvelope,
  type LeavesFile,
  type Manifest,
  type OriginReceiptFile,
  type ProofIndex,
  type RecordEnvelope,
  type RetainedUnverifiedLedger,
  type StatsOnlyLedger,
  type Tombstone,
} from '@gitreceipt/protocol';

export interface LoadedOrphanStoreState {
  readonly branchExisted: boolean;
  readonly hasHeadFile: boolean;
  readonly head: LedgerHeadEnvelope | null;
  readonly leaves: LeavesFile | null;
  readonly manifest: Manifest | null;
  readonly index: ProofIndex;
  readonly records: ReadonlyMap<string, RecordEnvelope>;
  readonly existingRecordPaths: readonly string[];
  readonly headProofs: ReadonlyMap<number, Uint8Array>;
  readonly blockHeaders: ReadonlyMap<number, BitcoinBlockHeaderRecord>;
  readonly receipts: ReadonlyMap<string, OriginReceiptFile>;
  readonly existingReceiptPaths: readonly string[];
  readonly statsOnly: StatsOnlyLedger | null;
  readonly retainedUnverified: RetainedUnverifiedLedger | null;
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
  return execFileSync('git', ['-c', 'gc.auto=0', ...args], {
    cwd,
    env,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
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

function removeDirSafe(dirPath: string): void {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      rmSync(dirPath, { recursive: true, force: true, maxRetries: 5, retryDelay: 25 });
      return;
    } catch {
      // macOS APFS can intermittently return ENOTEMPTY on dense .git/objects trees
      // during a single rmSync traversal; a fresh traversal cleans remaining entries.
    }
  }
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
 * Hard invariants (RFC §1.2 & §5.3, IMPLEMENTATION_PLAN §5.1.3 & §5.2.2):
 * - Uses `execFileSync('git', ...)` exclusively (zero shell interpolation).
 * - Never fetches or checks out `main` — new branches are created via `git checkout --orphan`,
 *   guaranteeing ZERO common ancestor with `main`.
 * - Fixed author/committer: `github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com>`.
 * - Supports pre-apply / pre-push staging verification (`beforeApply(stagingDir)`) so any
 *   self-check failure aborts BEFORE modifying workDir or pushing to the remote branch.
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

  /**
   * Returns true if `ledger/head.json` exists on disk (even if corrupted),
   * allowing P1 incremental verification to fail closed before parsing state.
   */
  hasHeadFile(): boolean {
    return existsSync(join(this.workDir, 'ledger', 'head.json'));
  }

  /**
   * Leniently inspect an unsigned P0 branch during P0 -> P1 migration admission.
   * Extracts discovery hints (recordId + minimal fallback metadata) without trusting
   * or failing on tampered P0 record payloads, while listing every disk record file path
   * so unverified files are removed from `ledger/records/` upon P1 admission.
   */
  loadUntrustedP0Hints(): {
    readonly existingRecordPaths: readonly string[];
    readonly existingReceiptPaths: readonly string[];
    readonly hints: readonly {
      readonly recordId: string;
      readonly repoFullName: string;
      readonly repoId: number;
      readonly prNumber: number;
      readonly title: string;
      readonly mergedAt: string;
    }[];
    readonly tombstones: ReadonlyMap<string, Tombstone>;
    readonly statsOnly: StatsOnlyLedger | null;
    readonly retainedUnverified: RetainedUnverifiedLedger | null;
    readonly existingLightSvg: string | null;
    readonly existingDarkSvg: string | null;
  } {
    const hintsById = new Map<
      string,
      {
        readonly recordId: string;
        readonly repoFullName: string;
        readonly repoId: number;
        readonly prNumber: number;
        readonly title: string;
        readonly mergedAt: string;
      }
    >();

    const indexPath = join(this.workDir, 'ledger', 'index.json');
    if (existsSync(indexPath)) {
      try {
        const raw = JSON.parse(readFileSync(indexPath, 'utf8')) as unknown;
        if (Array.isArray(raw)) {
          for (const item of raw) {
            if (typeof item !== 'object' || item === null) {
              continue;
            }
            const obj = item as Record<string, unknown>;
            const recordId = typeof obj['recordId'] === 'string' ? obj['recordId'].trim() : '';
            if (recordId.length === 0) {
              continue;
            }
            hintsById.set(recordId, {
              recordId,
              repoFullName:
                typeof obj['repoFullName'] === 'string' && obj['repoFullName'].trim().length > 0
                  ? obj['repoFullName'].trim()
                  : 'unknown/unknown',
              repoId:
                typeof obj['repoId'] === 'number' && Number.isSafeInteger(obj['repoId']) && obj['repoId'] > 0
                  ? obj['repoId']
                  : 1,
              prNumber:
                typeof obj['prNumber'] === 'number' && Number.isSafeInteger(obj['prNumber']) && obj['prNumber'] > 0
                  ? obj['prNumber']
                  : 1,
              title: typeof obj['title'] === 'string' ? obj['title'] : '',
              mergedAt:
                typeof obj['mergedAt'] === 'string' && !Number.isNaN(Date.parse(obj['mergedAt']))
                  ? obj['mergedAt']
                  : '1970-01-01T00:00:00Z',
            });
          }
        }
      } catch {
        // Ignore corrupted P0 index; live backfill + record files remain hints.
      }
    }

    const existingRecordPaths: string[] = [];
    const recordsDir = join(this.workDir, 'ledger', 'records');
    if (existsSync(recordsDir)) {
      for (const fileName of readdirSync(recordsDir).sort()) {
        if (!fileName.endsWith('.json')) {
          continue;
        }
        existingRecordPaths.push(`ledger/records/${fileName}`);
        try {
          const raw = JSON.parse(readFileSync(join(recordsDir, fileName), 'utf8')) as unknown;
          if (typeof raw !== 'object' || raw === null) {
            continue;
          }
          const envObj = raw as Record<string, unknown>;
          const fallbackId = fileName.slice(0, -'.json'.length);
          const recordId =
            typeof envObj['recordId'] === 'string' && envObj['recordId'].trim().length > 0
              ? envObj['recordId'].trim()
              : fallbackId;
          if (recordId.length === 0 || hintsById.has(recordId)) {
            continue;
          }
          const stmt = envObj['statement'] as Record<string, unknown> | undefined;
          const pred = stmt?.['predicate'] as Record<string, unknown> | undefined;
          const repo = pred?.['repository'] as Record<string, unknown> | undefined;
          const pr = pred?.['pullRequest'] as Record<string, unknown> | undefined;
          const obs = envObj['latestObservation'] as Record<string, unknown> | undefined;

          const repoFullName =
            (typeof obs?.['lastKnownRepoFullName'] === 'string' && obs['lastKnownRepoFullName'].trim()) ||
            (typeof repo?.['fullNameAtCapture'] === 'string' && repo['fullNameAtCapture'].trim()) ||
            'unknown/unknown';
          const repoId =
            typeof repo?.['repoId'] === 'number' && Number.isSafeInteger(repo['repoId']) && repo['repoId'] > 0
              ? repo['repoId']
              : 1;
          const prNumber =
            typeof pr?.['number'] === 'number' && Number.isSafeInteger(pr['number']) && pr['number'] > 0
              ? pr['number']
              : 1;
          const title = typeof pr?.['title'] === 'string' ? pr['title'] : '';
          const mergedAt =
            typeof pr?.['mergedAt'] === 'string' && !Number.isNaN(Date.parse(pr['mergedAt']))
              ? pr['mergedAt']
              : '1970-01-01T00:00:00Z';

          hintsById.set(recordId, {
            recordId,
            repoFullName,
            repoId,
            prNumber,
            title,
            mergedAt,
          });
        } catch {
          // Ignore malformed P0 record file; filename is still tracked for cleanup.
        }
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

    let statsOnly: StatsOnlyLedger | null = null;
    try {
      const statsOnlyRaw = readJsonFileIfExists(join(this.workDir, 'ledger', 'stats-only.json'));
      statsOnly = statsOnlyRaw !== null ? StatsOnlyLedgerSchema.parse(statsOnlyRaw) : null;
    } catch {
      statsOnly = null;
    }

    let retainedUnverified: RetainedUnverifiedLedger | null = null;
    try {
      const retainedRaw = readJsonFileIfExists(
        join(this.workDir, 'ledger', 'retained-unverified.json'),
      );
      retainedUnverified =
        retainedRaw !== null ? RetainedUnverifiedLedgerSchema.parse(retainedRaw) : null;
    } catch {
      retainedUnverified = null;
    }

    const lightSvgPath = join(this.workDir, 'cards', 'summary-light.svg');
    const darkSvgPath = join(this.workDir, 'cards', 'summary-dark.svg');
    const aux = this.loadAuxiliaryProofsAndReceipts();

    return {
      existingRecordPaths,
      existingReceiptPaths: aux.existingReceiptPaths,
      hints: [...hintsById.values()],
      tombstones,
      statsOnly,
      retainedUnverified,
      existingLightSvg: existsSync(lightSvgPath) ? readFileSync(lightSvgPath, 'utf8') : null,
      existingDarkSvg: existsSync(darkSvgPath) ? readFileSync(darkSvgPath, 'utf8') : null,
    };
  }

  private loadAuxiliaryProofsAndReceipts(): {
    readonly headProofs: Map<number, Uint8Array>;
    readonly blockHeaders: Map<number, BitcoinBlockHeaderRecord>;
    readonly receipts: Map<string, OriginReceiptFile>;
    readonly existingReceiptPaths: string[];
  } {
    const headProofs = new Map<number, Uint8Array>();
    const proofsDir = join(this.workDir, 'proofs');
    if (existsSync(proofsDir)) {
      for (const fileName of readdirSync(proofsDir).sort()) {
        const match = /^head-(\d+)\.ots$/.exec(fileName);
        if (match === null) {
          continue;
        }
        const seq = Number(match[1]);
        if (!Number.isSafeInteger(seq) || seq <= 0) {
          continue;
        }
        headProofs.set(seq, new Uint8Array(readFileSync(join(proofsDir, fileName))));
      }
    }

    const blockHeaders = new Map<number, BitcoinBlockHeaderRecord>();
    const headersDir = join(this.workDir, 'proofs', 'headers');
    if (existsSync(headersDir)) {
      for (const fileName of readdirSync(headersDir).sort()) {
        if (!fileName.endsWith('.json')) {
          continue;
        }
        try {
          const parsed = BitcoinBlockHeaderRecordSchema.parse(
            JSON.parse(readFileSync(join(headersDir, fileName), 'utf8')) as unknown,
          );
          blockHeaders.set(parsed.height, parsed);
        } catch {
          // Ignore corrupted unsigned header file; collector will re-fetch on upgrade.
        }
      }
    }

    const receipts = new Map<string, OriginReceiptFile>();
    const existingReceiptPaths: string[] = [];
    const receiptsDir = join(this.workDir, 'ledger', 'receipts');
    if (existsSync(receiptsDir)) {
      for (const fileName of readdirSync(receiptsDir).sort()) {
        if (!fileName.endsWith('.json')) {
          continue;
        }
        existingReceiptPaths.push(`ledger/receipts/${fileName}`);
        try {
          const parsed = OriginReceiptFileSchema.parse(
            JSON.parse(readFileSync(join(receiptsDir, fileName), 'utf8')) as unknown,
          );
          receipts.set(parsed.recordId, parsed);
        } catch {
          // Ignore corrupted unsigned receipt file; collector will re-collect cleanly.
        }
      }
    }

    return { headProofs, blockHeaders, receipts, existingReceiptPaths };
  }

  loadState(): LoadedOrphanStoreState {
    const headFileExists = this.hasHeadFile();
    const headRaw = readJsonFileIfExists(join(this.workDir, 'ledger', 'head.json'));
    const head = headRaw !== null ? LedgerHeadEnvelopeSchema.parse(headRaw) : null;

    const leavesRaw = readJsonFileIfExists(join(this.workDir, 'ledger', 'leaves.json'));
    const leaves = leavesRaw !== null ? LeavesFileSchema.parse(leavesRaw) : null;

    const manifestRaw = readJsonFileIfExists(join(this.workDir, 'ledger', 'manifest.json'));
    const manifest = manifestRaw !== null ? ManifestSchema.parse(manifestRaw) : null;

    const indexRaw = readJsonFileIfExists(join(this.workDir, 'ledger', 'index.json'));
    const index: ProofIndex = indexRaw !== null ? ProofIndexSchema.parse(indexRaw) : [];

    const statsOnlyRaw = readJsonFileIfExists(join(this.workDir, 'ledger', 'stats-only.json'));
    const statsOnly = statsOnlyRaw !== null ? StatsOnlyLedgerSchema.parse(statsOnlyRaw) : null;

    const retainedRaw = readJsonFileIfExists(
      join(this.workDir, 'ledger', 'retained-unverified.json'),
    );
    const retainedUnverified =
      retainedRaw !== null ? RetainedUnverifiedLedgerSchema.parse(retainedRaw) : null;

    const records = new Map<string, RecordEnvelope>();
    const existingRecordPaths: string[] = [];
    const recordsDir = join(this.workDir, 'ledger', 'records');
    if (existsSync(recordsDir)) {
      for (const fileName of readdirSync(recordsDir).sort()) {
        if (!fileName.endsWith('.json')) {
          continue;
        }
        existingRecordPaths.push(`ledger/records/${fileName}`);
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
    const aux = this.loadAuxiliaryProofsAndReceipts();

    return {
      branchExisted: this.branchExisted,
      hasHeadFile: headFileExists,
      head,
      leaves,
      manifest,
      index,
      records,
      existingRecordPaths,
      headProofs: aux.headProofs,
      blockHeaders: aux.blockHeaders,
      receipts: aux.receipts,
      existingReceiptPaths: aux.existingReceiptPaths,
      statsOnly,
      retainedUnverified,
      tombstones,
      existingLightSvg,
      existingDarkSvg,
    };
  }

  /**
   * Atomically stage the validated file set (text and binary `.ots`) into an isolated
   * staging directory, optionally execute `beforeApply(stagingDir)` (used for pre-push
   * self-verification), copy staged files into `workDir`, detect real content changes,
   * and commit + push ONLY if changed.
   */
  async commitAndPush(params: {
    readonly files: ReadonlyMap<string, string | Uint8Array>;
    readonly managedRemoveIfAbsent?: readonly string[];
    readonly commitMessage: string;
    readonly commitDateIso?: string;
    readonly beforeApply?: (stagingDir: string) => void | Promise<void>;
  }): Promise<OrphanCommitResult> {
    // Stage into an isolated sibling directory first so any write or self-check error leaves workDir untouched.
    const stagingDir = mkdtempSync(join(tmpdir(), 'gitreceipt-stage-'));
    try {
      for (const [relPath, content] of params.files) {
        assertSafeRelativePath(this.workDir, relPath);
        const stagedTarget = assertSafeRelativePath(stagingDir, relPath);
        mkdirSync(dirname(stagedTarget), { recursive: true });
        if (typeof content === 'string') {
          writeFileSync(stagedTarget, content, 'utf8');
        } else {
          writeFileSync(stagedTarget, content);
        }
      }

      // Run pre-push verification on the exact serialized staging tree BEFORE mutating workDir.
      if (params.beforeApply !== undefined) {
        await params.beforeApply(stagingDir);
      }

      // Apply staged files to workDir only after staging and self-verification succeeded.
      for (const [relPath, content] of params.files) {
        const target = assertSafeRelativePath(this.workDir, relPath);
        mkdirSync(dirname(target), { recursive: true });
        if (existsSync(target)) {
          if (typeof content === 'string') {
            if (readFileSync(target, 'utf8') === content) {
              continue;
            }
          } else {
            const existingBuf = readFileSync(target);
            if (Buffer.compare(existingBuf, Buffer.from(content)) === 0) {
              continue;
            }
          }
        }
        if (typeof content === 'string') {
          writeFileSync(target, content, 'utf8');
        } else {
          writeFileSync(target, content);
        }
      }

      // Remove obsolete managed files explicitly flagged (e.g. retracted/unverified records or disabled stats-only).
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
      removeDirSafe(stagingDir);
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
    removeDirSafe(this.workDir);
  }
}

export function buildGitHubRemoteUrl(repository: string): string {
  return `https://github.com/${repository}.git`;
}
