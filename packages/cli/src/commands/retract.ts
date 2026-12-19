import { mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  DATA_BRANCH_NAME,
  RecordEnvelopeSchema,
  SCHEMA_URIS,
  TombstoneReasonSchema,
  TombstoneSchema,
  computeStatementLeafDigest,
  type Tombstone,
} from '@gitreceipt/protocol';

import { isSafeRecordId, type CliDeps, type CliOutput } from '../git-utils.js';

interface ParsedRetractOptions {
  readonly help: boolean;
  readonly recordId: string | undefined;
  readonly reason: string | undefined;
  readonly dirPath: string | undefined;
  readonly cwd: string | undefined;
}

function formatRetractHelp(): string {
  return [
    'Usage: gitreceipt retract <recordId> --reason=<user_request|privacy|upstream_takedown> [options]',
    '',
    'Retract an archived contribution record by deleting ledger/records/<recordId>.json and',
    'writing a pending tombstone to ledger/tombstones/<recordId>.json.',
    '',
    'This removes the record from the active ledger and prevents future re-collection; it does',
    `NOT remove the record from historical Git commits unless you rewrite the orphan "${DATA_BRANCH_NAME}" branch.`,
    '',
    'Intentionally does NOT modify head.json, leaves.json, index.json, or manifest.json so the',
    'next collector incremental sync verifies the pending tombstone and drops the record cleanly.',
    '',
    'Options:',
    '      --reason <reason>   Retraction reason: user_request | privacy | upstream_takedown (required)',
    '      --dir <path>        Ledger directory (worktree root or ledger/ directory)',
    '      --cwd <path>        Working directory [default: current directory]',
    '  -h, --help              Show this help message',
    '',
  ].join('\n');
}

function parseRetractArgs(argv: readonly string[]): ParsedRetractOptions {
  let help = false;
  let recordId: string | undefined;
  let reason: string | undefined;
  let dirPath: string | undefined;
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

    if (!arg.startsWith('-')) {
      if (recordId !== undefined) {
        throw new Error(`Unexpected extra positional argument "${arg}"`);
      }
      recordId = arg.trim();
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
      case '--reason': {
        reason = readRequiredValue('--reason').trim();
        break;
      }
      case '--dir': {
        dirPath = readRequiredValue('--dir');
        break;
      }
      case '--cwd': {
        cwd = readRequiredValue('--cwd');
        break;
      }
      default: {
        throw new Error(`Unknown option "${arg}". Run "gitreceipt retract --help" for valid flags.`);
      }
    }
  }

  return { help, recordId, reason, dirPath, cwd };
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

async function resolveLedgerDir(baseDir: string): Promise<string> {
  const nested = path.join(baseDir, 'ledger');
  const nestedStat = await tryStat(nested);
  if (nestedStat !== null && nestedStat.isDirectory()) {
    return nested;
  }
  return baseDir;
}

export async function runRetractCommand(
  argv: readonly string[],
  deps: CliDeps = {},
): Promise<CliOutput> {
  let options: ParsedRetractOptions;
  try {
    options = parseRetractArgs(argv);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      stdout: '',
      stderr: `gitreceipt retract: ${message}\n`,
      exitCode: 1,
    };
  }

  if (options.help) {
    return {
      stdout: formatRetractHelp(),
      stderr: '',
      exitCode: 0,
    };
  }

  if (options.recordId === undefined || options.recordId.length === 0) {
    return {
      stdout: '',
      stderr:
        'gitreceipt retract: missing <recordId>. Usage: gitreceipt retract <recordId> --reason=<user_request|privacy|upstream_takedown>\n',
      exitCode: 1,
    };
  }

  if (!isSafeRecordId(options.recordId)) {
    return {
      stdout: '',
      stderr: `gitreceipt retract: invalid recordId "${options.recordId}".\n`,
      exitCode: 1,
    };
  }

  if (options.reason === undefined) {
    return {
      stdout: '',
      stderr:
        'gitreceipt retract: missing required --reason (expected: user_request | privacy | upstream_takedown).\n',
      exitCode: 1,
    };
  }

  const parsedReason = TombstoneReasonSchema.safeParse(options.reason);
  if (!parsedReason.success) {
    return {
      stdout: '',
      stderr: `gitreceipt retract: invalid --reason "${options.reason}" (expected: user_request | privacy | upstream_takedown).\n`,
      exitCode: 1,
    };
  }

  const baseCwd = path.resolve(options.cwd ?? deps.cwd ?? process.cwd());
  const sourceDir = path.resolve(baseCwd, options.dirPath ?? '.');
  const ledgerDir = await resolveLedgerDir(sourceDir);

  const recordPath = path.join(ledgerDir, 'records', `${options.recordId}.json`);
  const tombstoneDir = path.join(ledgerDir, 'tombstones');
  const tombstonePath = path.join(tombstoneDir, `${options.recordId}.json`);

  const recordStat = await tryStat(recordPath);
  if (recordStat === null || !recordStat.isFile()) {
    const existingTombstone = await tryStat(tombstonePath);
    if (existingTombstone !== null && existingTombstone.isFile()) {
      return {
        stdout: '',
        stderr: `gitreceipt retract: record "${options.recordId}" is already retracted (${tombstonePath}).\n`,
        exitCode: 1,
      };
    }
    return {
      stdout: '',
      stderr: `gitreceipt retract: record file not found at "${recordPath}".\n`,
      exitCode: 1,
    };
  }

  let recordRaw: string;
  try {
    recordRaw = await readFile(recordPath, 'utf8');
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      stdout: '',
      stderr: `gitreceipt retract: failed to read "${recordPath}": ${message}\n`,
      exitCode: 1,
    };
  }

  let recordEnvelope;
  try {
    recordEnvelope = RecordEnvelopeSchema.parse(JSON.parse(recordRaw));
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      stdout: '',
      stderr: `gitreceipt retract: invalid record file "${recordPath}": ${message}\n`,
      exitCode: 1,
    };
  }

  if (recordEnvelope.recordId !== options.recordId) {
    return {
      stdout: '',
      stderr: `gitreceipt retract: recordId mismatch in "${recordPath}" (found "${recordEnvelope.recordId}", expected "${options.recordId}").\n`,
      exitCode: 1,
    };
  }

  if (recordEnvelope.statement === null) {
    return {
      stdout: '',
      stderr: `gitreceipt retract: record "${options.recordId}" does not contain an in-toto statement required to compute previousLeafDigest.\n`,
      exitCode: 1,
    };
  }

  const now = (deps.now ?? (() => new Date()))();
  const previousLeafDigest = computeStatementLeafDigest(recordEnvelope.statement);

  const tombstone: Tombstone = TombstoneSchema.parse({
    schema: SCHEMA_URIS.tombstone,
    recordId: options.recordId,
    retractedAt: now.toISOString(),
    reason: parsedReason.data,
    previousLeafDigest,
  });

  // Write pending tombstone first, then delete the record file.
  // Strictly do NOT modify head.json, leaves.json, index.json, or manifest.json (IMPLEMENTATION_PLAN §2.6).
  await mkdir(tombstoneDir, { recursive: true });
  await writeFile(tombstonePath, `${JSON.stringify(tombstone, null, 2)}\n`, 'utf8');
  await unlink(recordPath);

  const stdout = [
    `Retracted record ${options.recordId}`,
    `  Deleted record:     ${recordPath}`,
    `  Written tombstone:  ${tombstonePath}`,
    `  Reason:             ${tombstone.reason}`,
    `  previousLeafDigest: ${tombstone.previousLeafDigest}`,
    '',
    'Ledger integrity note:',
    '  - head.json, leaves.json, index.json, and manifest.json were intentionally left untouched.',
    '  - Commit & push these two changes to the orphan branch; the next collector sync will verify',
    '    the pending tombstone against the previous signed Head, remove the record from the new',
    '    Merkle tree, and never re-collect this recordId.',
    '',
    'Git history erasure notice:',
    '  - Retracting removes this record from the active ledger and prevents future re-collection,',
    '    NOT from historical Git commits.',
    `  - Previous commits on the "${DATA_BRANCH_NAME}" branch still retain the removed record in Git history.`,
    `  - If complete erasure is required, rewrite and force-push the orphan "${DATA_BRANCH_NAME}" branch history yourself.`,
    '',
  ].join('\n');

  return {
    stdout,
    stderr: '',
    exitCode: 0,
  };
}
