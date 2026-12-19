import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

import {
  DATA_BRANCH_NAME,
  GITHUB_API_ORIGIN,
  ManifestSchema,
  RecordEnvelopeSchema,
  SnapshotBundleSchema,
  compareCodeUnits,
  type RecordEnvelope,
} from '@gitreceipt/protocol';
import { verifyDiffAgainstStatement } from '@gitreceipt/verifier-node';

import { EMBEDDED_RELEASE } from '../embedded-release.js';
import { defaultExecCommand, isSafeRecordId, type CliDeps, type CliOutput } from '../git-utils.js';

export type ArchiveRecordStatus =
  | 'verified'
  | 'hash_changed'
  | 'fallback_saved'
  | 'too_large'
  | 'unavailable'
  | 'fetch_error';

export interface ArchiveRecordOutcome {
  readonly recordId: string;
  readonly repoFullName: string;
  readonly prNumber: number;
  readonly status: ArchiveRecordStatus;
  readonly filePath: string | null;
  readonly bytes: number | null;
  readonly message: string;
  readonly credentialRemainsValid: true;
}

export interface ArchiveReport {
  readonly archiveDir: string;
  readonly contributorUserId: number;
  readonly uploaded: false;
  readonly summary: {
    readonly total: number;
    readonly verified: number;
    readonly hashChanged: number;
    readonly fallbackSaved: number;
    readonly unavailable: number;
    readonly errors: number;
  };
  readonly records: readonly ArchiveRecordOutcome[];
}

interface ParsedArchiveOptions {
  readonly help: boolean;
  readonly dirPath: string | undefined;
  readonly outPath: string | undefined;
  readonly tokenEnvVar: string | undefined;
  readonly json: boolean;
  readonly cwd: string | undefined;
}

const ENV_VAR_NAME_REGEX = /^[A-Za-z_][A-Za-z0-9_]*$/;

function formatArchiveHelp(): string {
  return [
    'Usage: gitreceipt archive [options]',
    '',
    'Download and triple-hash-verify PR .diff files locally outside GitHub.',
    'Default destination: ~/.gitreceipt/archive/<userId>/<recordId>.diff.',
    'Never uploads anything; if GitHub diff output changed since capture, prints a',
    'warning without marking the credential invalid.',
    '',
    'Options:',
    '      --dir <path>      Ledger directory, snapshot-bundle.json, or git repo with gitreceipt-data',
    '  -o, --out <dir>       Custom local archive output directory',
    '      --token <env>     Environment variable name holding a GitHub token (e.g. GITHUB_TOKEN)',
    '      --json            Output structured JSON archive report',
    '      --cwd <path>      Working directory [default: current directory]',
    '  -h, --help            Show this help message',
    '',
  ].join('\n');
}

function parseArchiveArgs(argv: readonly string[]): ParsedArchiveOptions {
  let help = false;
  let dirPath: string | undefined;
  let outPath: string | undefined;
  let tokenEnvVar: string | undefined;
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

    const eqIdx = arg.indexOf('=');
    const flag = eqIdx === -1 ? arg : arg.slice(0, eqIdx);
    const inlineValue = eqIdx === -1 ? undefined : arg.slice(eqIdx + 1);

    const readRequiredValue = (flagName: string): string => {
      if (inlineValue !== undefined) {
        if (inlineValue.length === 0) {
          throw new Error(`Missing value for ${flagName}`);
        }
        return inlineValue;
      }
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('-')) {
        throw new Error(`Missing value for ${flagName}`);
      }
      i += 1;
      return next;
    };

    switch (flag) {
      case '--dir': {
        dirPath = readRequiredValue('--dir');
        break;
      }
      case '-o':
      case '--out': {
        outPath = readRequiredValue('--out');
        break;
      }
      case '--token': {
        tokenEnvVar = readRequiredValue('--token').trim();
        break;
      }
      case '--cwd': {
        cwd = readRequiredValue('--cwd');
        break;
      }
      default: {
        throw new Error(`Unknown option "${arg}". Run "gitreceipt archive --help" for valid flags.`);
      }
    }
  }

  return { help, dirPath, outPath, tokenEnvVar, json, cwd };
}

async function tryStat(filePath: string): Promise<Awaited<ReturnType<typeof stat>> | null> {
  try {
    return await stat(filePath);
  } catch (error: unknown) {
    const err = error as { readonly code?: string };
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') {
      return null;
    }
    throw error;
  }
}

async function loadRecordsForArchive(
  sourcePath: string,
  execCommand: NonNullable<CliDeps['execCommand']>,
): Promise<{
  readonly records: readonly RecordEnvelope[];
  readonly contributorUserId: number;
}> {
  const sourceInfo = await tryStat(sourcePath);

  // Case 1: snapshot-bundle.json file
  if (sourceInfo !== null && sourceInfo.isFile()) {
    const parsed = SnapshotBundleSchema.parse(JSON.parse(await readFile(sourcePath, 'utf8')));
    return {
      records: [...parsed.records].sort((a, b) => compareCodeUnits(a.recordId, b.recordId)),
      contributorUserId: parsed.manifest.contributor.userId,
    };
  }

  // Case 2: Local ledger directory (root containing `ledger/records` or `records` directly)
  if (sourceInfo !== null && sourceInfo.isDirectory()) {
    const candidates = [
      { ledgerDir: path.join(sourcePath, 'ledger'), recordsDir: path.join(sourcePath, 'ledger', 'records') },
      { ledgerDir: sourcePath, recordsDir: path.join(sourcePath, 'records') },
    ];
    for (const candidate of candidates) {
      const recStat = await tryStat(candidate.recordsDir);
      if (recStat === null || !recStat.isDirectory()) {
        continue;
      }
      const filenames = (await readdir(candidate.recordsDir))
        .filter((name) => name.endsWith('.json'))
        .sort(compareCodeUnits);
      const records: RecordEnvelope[] = [];
      for (const name of filenames) {
        const raw = await readFile(path.join(candidate.recordsDir, name), 'utf8');
        records.push(RecordEnvelopeSchema.parse(JSON.parse(raw)));
      }
      let contributorUserId: number | null = null;
      const manifestPath = path.join(candidate.ledgerDir, 'manifest.json');
      const manifestStat = await tryStat(manifestPath);
      if (manifestStat !== null && manifestStat.isFile()) {
        const manifest = ManifestSchema.parse(JSON.parse(await readFile(manifestPath, 'utf8')));
        contributorUserId = manifest.contributor.userId;
      } else {
        const firstWithStmt = records.find((r) => r.statement !== null);
        if (firstWithStmt?.statement !== null && firstWithStmt?.statement !== undefined) {
          contributorUserId = firstWithStmt.statement.predicate.contributor.userId;
        }
      }
      if (contributorUserId === null) {
        throw new Error(
          `Could not determine contributor userId from ledger in "${candidate.ledgerDir}"`,
        );
      }
      return {
        records: records.sort((a, b) => compareCodeUnits(a.recordId, b.recordId)),
        contributorUserId,
      };
    }

    // Case 3: Local git repo containing `gitreceipt-data` branch
    for (const ref of [DATA_BRANCH_NAME, `origin/${DATA_BRANCH_NAME}`]) {
      const manifestRes = await execCommand('git', ['show', `${ref}:ledger/manifest.json`], {
        cwd: sourcePath,
      });
      if (manifestRes.exitCode !== 0 || manifestRes.stdout.trim().length === 0) {
        continue;
      }
      const manifest = ManifestSchema.parse(JSON.parse(manifestRes.stdout));
      const lsRes = await execCommand(
        'git',
        ['ls-tree', '--name-only', ref, 'ledger/records/'],
        { cwd: sourcePath },
      );
      const records: RecordEnvelope[] = [];
      if (lsRes.exitCode === 0) {
        const paths = lsRes.stdout
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => line.endsWith('.json'))
          .sort(compareCodeUnits);
        for (const gitPath of paths) {
          const recRes = await execCommand('git', ['show', `${ref}:${gitPath}`], {
            cwd: sourcePath,
          });
          if (recRes.exitCode !== 0) {
            throw new Error(`Failed reading "${ref}:${gitPath}"`);
          }
          records.push(RecordEnvelopeSchema.parse(JSON.parse(recRes.stdout)));
        }
      }
      return {
        records: records.sort((a, b) => compareCodeUnits(a.recordId, b.recordId)),
        contributorUserId: manifest.contributor.userId,
      };
    }
  }

  throw new Error(
    `Could not locate ledger records in "${sourcePath}" (checked ledger/records, snapshot-bundle.json, and git branch "${DATA_BRANCH_NAME}").`,
  );
}

function formatArchiveHumanReport(report: ArchiveReport): string {
  const lines: string[] = [
    `GitReceipt Archive — userId ${String(report.contributorUserId)}`,
    `Archive directory: ${report.archiveDir}`,
    'Upload policy:     local-only (nothing uploaded)',
    '',
  ];

  for (const item of report.records) {
    const tag =
      item.status === 'verified'
        ? '[OK]  '
        : item.status === 'hash_changed' ||
            item.status === 'fallback_saved' ||
            item.status === 'too_large' ||
            item.status === 'unavailable'
          ? '[WARN]'
          : '[FAIL]';
    lines.push(`${tag} ${item.recordId} (${item.repoFullName}#${String(item.prNumber)}): ${item.message}`);
  }

  lines.push('');
  lines.push(
    `Summary: total=${String(report.summary.total)}, verified=${String(report.summary.verified)}, hashChanged=${String(report.summary.hashChanged)}, fallbackSaved=${String(report.summary.fallbackSaved)}, unavailable=${String(report.summary.unavailable)}, errors=${String(report.summary.errors)}`,
  );

  return `${lines.join('\n')}\n`;
}

export async function runArchiveCommand(
  argv: readonly string[],
  deps: CliDeps = {},
): Promise<CliOutput> {
  let options: ParsedArchiveOptions;
  try {
    options = parseArchiveArgs(argv);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      stdout: '',
      stderr: `gitreceipt archive: ${message}\n`,
      exitCode: 1,
    };
  }

  if (options.help) {
    return {
      stdout: formatArchiveHelp(),
      stderr: '',
      exitCode: 0,
    };
  }

  const baseCwd = path.resolve(options.cwd ?? deps.cwd ?? process.cwd());
  const sourcePath = path.resolve(baseCwd, options.dirPath ?? '.');
  const execCommand = deps.execCommand ?? defaultExecCommand;
  const fetchFn = deps.fetchFn ?? fetch;
  const env = deps.env ?? process.env;

  let authToken: string | undefined;
  if (options.tokenEnvVar !== undefined) {
    if (!ENV_VAR_NAME_REGEX.test(options.tokenEnvVar)) {
      return {
        stdout: '',
        stderr: `gitreceipt archive: --token expects an environment variable name (e.g. GITHUB_TOKEN), got "${options.tokenEnvVar}".\n`,
        exitCode: 1,
      };
    }
    const resolvedToken = env[options.tokenEnvVar]?.trim();
    if (resolvedToken === undefined || resolvedToken.length === 0) {
      return {
        stdout: '',
        stderr: `gitreceipt archive: environment variable "${options.tokenEnvVar}" is not set or empty.\n`,
        exitCode: 1,
      };
    }
    authToken = resolvedToken;
  } else {
    const defaultToken = env['GITHUB_TOKEN']?.trim();
    if (defaultToken !== undefined && defaultToken.length > 0) {
      authToken = defaultToken;
    }
  }

  let loaded: Awaited<ReturnType<typeof loadRecordsForArchive>>;
  try {
    loaded = await loadRecordsForArchive(sourcePath, execCommand);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      stdout: '',
      stderr: `gitreceipt archive: ${message}\n`,
      exitCode: 1,
    };
  }

  const defaultArchiveDir = path.join(
    deps.homeDir ?? homedir(),
    '.gitreceipt',
    'archive',
    String(loaded.contributorUserId),
  );
  const archiveDir =
    options.outPath !== undefined ? path.resolve(baseCwd, options.outPath) : defaultArchiveDir;

  await mkdir(archiveDir, { recursive: true });

  const outcomes: ArchiveRecordOutcome[] = [];

  for (const record of loaded.records) {
    if (record.statement === null) {
      continue;
    }
    const stmt = record.statement;
    const repoFullName =
      record.latestObservation.lastKnownRepoFullName || stmt.predicate.repository.fullNameAtCapture;
    const prNumber = stmt.predicate.pullRequest.number;

    if (!isSafeRecordId(record.recordId)) {
      outcomes.push({
        recordId: record.recordId,
        repoFullName,
        prNumber,
        status: 'fetch_error',
        filePath: null,
        bytes: null,
        message: `Unsafe recordId "${record.recordId}" skipped.`,
        credentialRemainsValid: true,
      });
      continue;
    }

    const diffUrl = `${GITHUB_API_ORIGIN}/repos/${repoFullName}/pulls/${String(prNumber)}`;
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github.diff',
      'User-Agent': `gitreceipt-cli/${EMBEDDED_RELEASE.version}`,
      'X-GitHub-Api-Version': '2022-11-28',
    };
    if (authToken !== undefined) {
      headers['Authorization'] = `Bearer ${authToken}`;
    }

    let response: Response;
    try {
      response = await fetchFn(diffUrl, { headers });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      outcomes.push({
        recordId: record.recordId,
        repoFullName,
        prNumber,
        status: 'fetch_error',
        filePath: null,
        bytes: null,
        message: `Network error fetching diff: ${message}`,
        credentialRemainsValid: true,
      });
      continue;
    }

    if (response.status === 406) {
      outcomes.push({
        recordId: record.recordId,
        repoFullName,
        prNumber,
        status: 'too_large',
        filePath: null,
        bytes: null,
        message:
          'GitHub diff API returned HTTP 406 (diff too large); skipped local diff download (credential remains valid).',
        credentialRemainsValid: true,
      });
      continue;
    }

    if (response.status === 404 || response.status === 410 || response.status === 451) {
      outcomes.push({
        recordId: record.recordId,
        repoFullName,
        prNumber,
        status: 'unavailable',
        filePath: null,
        bytes: null,
        message: `Upstream PR diff unavailable on GitHub (HTTP ${String(response.status)}); credential remains valid.`,
        credentialRemainsValid: true,
      });
      continue;
    }

    if (!response.ok) {
      outcomes.push({
        recordId: record.recordId,
        repoFullName,
        prNumber,
        status: 'fetch_error',
        filePath: null,
        bytes: null,
        message: `GitHub API returned HTTP ${String(response.status)} while fetching diff.`,
        credentialRemainsValid: true,
      });
      continue;
    }

    const arrayBuf = await response.arrayBuffer();
    const diffBytes = new Uint8Array(arrayBuf);
    const diffCheck = verifyDiffAgainstStatement(stmt, diffBytes);
    // Only verified bytes may replace the canonical backup. Keep other versions separately.
    const suffix = diffCheck.status === 'match' ? '' : `.${diffCheck.status}.${randomUUID()}`;
    const outFile = path.join(archiveDir, `${record.recordId}${suffix}.diff`);
    const temporary = `${outFile}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, diffBytes, { flag: 'wx', mode: 0o600 });
      await rename(temporary, outFile);
    } finally {
      await rm(temporary, { force: true });
    }

    if (diffCheck.status === 'match') {
      outcomes.push({
        recordId: record.recordId,
        repoFullName,
        prNumber,
        status: 'verified',
        filePath: outFile,
        bytes: diffBytes.byteLength,
        message: `Saved (${String(diffBytes.byteLength)} bytes) and verified triple-hash (sha256/sha384/sha3_256).`,
        credentialRemainsValid: true,
      });
    } else if (diffCheck.status === 'mismatch') {
      outcomes.push({
        recordId: record.recordId,
        repoFullName,
        prNumber,
        status: 'hash_changed',
        filePath: outFile,
        bytes: diffBytes.byteLength,
        message: `Saved (${String(diffBytes.byteLength)} bytes) separately. Canonical path unchanged. Triple-hash mismatched (${diffCheck.mismatchedAlgorithms.join(', ')}): GitHub diff output may have changed since capture; credential remains valid.`,
        credentialRemainsValid: true,
      });
    } else {
      outcomes.push({
        recordId: record.recordId,
        repoFullName,
        prNumber,
        status: 'fallback_saved',
        filePath: outFile,
        bytes: diffBytes.byteLength,
        message: `Saved (${String(diffBytes.byteLength)} bytes) separately. Original capture used fallback gitCommit digest (diffStatus="${diffCheck.diffStatus}").`,
        credentialRemainsValid: true,
      });
    }
  }

  const summary = {
    total: outcomes.length,
    verified: outcomes.filter((o) => o.status === 'verified').length,
    hashChanged: outcomes.filter((o) => o.status === 'hash_changed').length,
    fallbackSaved: outcomes.filter((o) => o.status === 'fallback_saved').length,
    unavailable: outcomes.filter((o) => o.status === 'unavailable' || o.status === 'too_large')
      .length,
    errors: outcomes.filter((o) => o.status === 'fetch_error').length,
  };

  const report: ArchiveReport = {
    archiveDir,
    contributorUserId: loaded.contributorUserId,
    uploaded: false,
    summary,
    records: outcomes,
  };

  // Diff drift (`hash_changed`) or upstream unavailability MUST NOT invalidate credentials or fail the archive run;
  // only transient/hard fetch errors return exit code 1.
  const exitCode = summary.errors > 0 ? 1 : 0;

  return {
    stdout: options.json
      ? `${JSON.stringify(report, null, 2)}\n`
      : formatArchiveHumanReport(report),
    stderr: '',
    exitCode,
  };
}
