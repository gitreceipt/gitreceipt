import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  DATA_BRANCH_NAME,
  LeavesFileSchema,
  LedgerHeadEnvelopeSchema,
  LedgerHeadStatementSchema,
  RecordEnvelopeSchema,
  SCHEMA_URIS,
  SingleRecordExportSchema,
  computeStatementLeafDigest,
  generateRecordAuditPath,
  type LeavesFile,
  type LedgerHeadEnvelope,
  type RecordEnvelope,
} from '@gitreceipt/protocol';

import { defaultExecCommand, isSafeRecordId, type CliDeps, type CliOutput } from '../git-utils.js';

interface ParsedExportOptions {
  readonly help: boolean;
  readonly recordId: string | undefined;
  readonly outPath: string | undefined;
  readonly dirPath: string | undefined;
  readonly cwd: string | undefined;
}

function formatExportHelp(): string {
  return [
    'Usage: gitreceipt export <recordId> --out <file> [options]',
    '',
    'Export a self-contained single-record proof JSON with a freshly computed RFC 6962',
    'Merkle audit path, verifiable completely offline via "gitreceipt verify <file>".',
    '',
    'Options:',
    '  -o, --out <file>      Destination JSON path (required)',
    '      --dir <path>      Ledger directory (worktree root, ledger/ dir, or git repo with gitreceipt-data)',
    '      --cwd <path>      Working directory [default: current directory]',
    '  -h, --help            Show this help message',
    '',
  ].join('\n');
}

function parseExportArgs(argv: readonly string[]): ParsedExportOptions {
  let help = false;
  let recordId: string | undefined;
  let outPath: string | undefined;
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
      case '-o':
      case '--out': {
        outPath = readRequiredValue('--out');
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
        throw new Error(`Unknown option "${arg}". Run "gitreceipt export --help" for valid flags.`);
      }
    }
  }

  return { help, recordId, outPath, dirPath, cwd };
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

async function resolveDiskLedgerDir(baseDir: string): Promise<string | null> {
  const nested = path.join(baseDir, 'ledger');
  const nestedHead = await tryStat(path.join(nested, 'head.json'));
  if (nestedHead !== null && nestedHead.isFile()) {
    return nested;
  }
  const directHead = await tryStat(path.join(baseDir, 'head.json'));
  if (directHead !== null && directHead.isFile()) {
    return baseDir;
  }
  return null;
}

async function readExportArtifacts(
  sourceDir: string,
  recordId: string,
  execCommand: NonNullable<CliDeps['execCommand']>,
): Promise<{
  readonly headRaw: string;
  readonly leavesRaw: string;
  readonly recordRaw: string;
  readonly sourceLabel: string;
}> {
  const diskLedgerDir = await resolveDiskLedgerDir(sourceDir);
  if (diskLedgerDir !== null) {
    const headPath = path.join(diskLedgerDir, 'head.json');
    const leavesPath = path.join(diskLedgerDir, 'leaves.json');
    const recordPath = path.join(diskLedgerDir, 'records', `${recordId}.json`);
    const [headRaw, leavesRaw, recordRaw] = await Promise.all([
      readFile(headPath, 'utf8'),
      readFile(leavesPath, 'utf8'),
      readFile(recordPath, 'utf8'),
    ]);
    return {
      headRaw,
      leavesRaw,
      recordRaw,
      sourceLabel: diskLedgerDir,
    };
  }

  // Fallback: read directly from local git `gitreceipt-data` branch (or `origin/gitreceipt-data`)
  for (const ref of [DATA_BRANCH_NAME, `origin/${DATA_BRANCH_NAME}`]) {
    const headRes = await execCommand('git', ['show', `${ref}:ledger/head.json`], {
      cwd: sourceDir,
    });
    if (headRes.exitCode !== 0 || headRes.stdout.trim().length === 0) {
      continue;
    }
    const leavesRes = await execCommand('git', ['show', `${ref}:ledger/leaves.json`], {
      cwd: sourceDir,
    });
    if (leavesRes.exitCode !== 0 || leavesRes.stdout.trim().length === 0) {
      throw new Error(`Missing ledger/leaves.json on git ref "${ref}"`);
    }
    const recordRes = await execCommand(
      'git',
      ['show', `${ref}:ledger/records/${recordId}.json`],
      { cwd: sourceDir },
    );
    if (recordRes.exitCode !== 0 || recordRes.stdout.trim().length === 0) {
      throw new Error(`Record "${recordId}" not found on git ref "${ref}"`);
    }
    return {
      headRaw: headRes.stdout,
      leavesRaw: leavesRes.stdout,
      recordRaw: recordRes.stdout,
      sourceLabel: `git:${ref}`,
    };
  }

  throw new Error(
    `Could not locate signed ledger ("ledger/head.json") in "${sourceDir}" or on git branch "${DATA_BRANCH_NAME}". Pass --dir <path> to a ledger checkout.`,
  );
}

/**
 * Best-effort sanity check of the DSSE payload inside `head.json` (when present)
 * to catch stale/mismatched `leaves.json` before emitting a broken export.
 */
function crossCheckHeadDsseRoot(
  headEnvelope: LedgerHeadEnvelope,
  expectedMerkleRoot: string,
  expectedTreeSize: number,
): void {
  const dsse = headEnvelope.bundle['dsseEnvelope'];
  if (dsse === null || typeof dsse !== 'object' || !('payload' in dsse)) {
    return;
  }
  const rawPayload = (dsse as { readonly payload?: unknown }).payload;
  if (typeof rawPayload !== 'string' || rawPayload.length === 0) {
    return;
  }
  let parsedPayload: unknown;
  try {
    const decoded = Buffer.from(rawPayload, 'base64').toString('utf8');
    parsedPayload = JSON.parse(decoded);
  } catch {
    return;
  }
  const parsedStmt = LedgerHeadStatementSchema.safeParse(parsedPayload);
  if (!parsedStmt.success) {
    return;
  }
  const pred = parsedStmt.data.predicate;
  if (pred.recordsMerkleRoot !== expectedMerkleRoot) {
    throw new Error(
      `Merkle root mismatch between leaves.json (${expectedMerkleRoot}) and head.json (${pred.recordsMerkleRoot})`,
    );
  }
  if (pred.recordCount !== expectedTreeSize) {
    throw new Error(
      `Record count mismatch between leaves.json (${String(expectedTreeSize)}) and head.json (${String(pred.recordCount)})`,
    );
  }
}

export async function runExportCommand(
  argv: readonly string[],
  deps: CliDeps = {},
): Promise<CliOutput> {
  let options: ParsedExportOptions;
  try {
    options = parseExportArgs(argv);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      stdout: '',
      stderr: `gitreceipt export: ${message}\n`,
      exitCode: 1,
    };
  }

  if (options.help) {
    return {
      stdout: formatExportHelp(),
      stderr: '',
      exitCode: 0,
    };
  }

  if (options.recordId === undefined || options.recordId.length === 0) {
    return {
      stdout: '',
      stderr:
        'gitreceipt export: missing <recordId>. Usage: gitreceipt export <recordId> --out <file>\n',
      exitCode: 1,
    };
  }

  if (!isSafeRecordId(options.recordId)) {
    return {
      stdout: '',
      stderr: `gitreceipt export: invalid recordId "${options.recordId}".\n`,
      exitCode: 1,
    };
  }

  if (options.outPath === undefined || options.outPath.length === 0) {
    return {
      stdout: '',
      stderr:
        'gitreceipt export: missing required --out <file>. Usage: gitreceipt export <recordId> --out <file>\n',
      exitCode: 1,
    };
  }

  const baseCwd = path.resolve(options.cwd ?? deps.cwd ?? process.cwd());
  const sourceDir = path.resolve(baseCwd, options.dirPath ?? '.');
  const outAbsPath = path.resolve(baseCwd, options.outPath);
  const execCommand = deps.execCommand ?? defaultExecCommand;
  const now = (deps.now ?? (() => new Date()))();

  let artifacts: Awaited<ReturnType<typeof readExportArtifacts>>;
  try {
    artifacts = await readExportArtifacts(sourceDir, options.recordId, execCommand);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      stdout: '',
      stderr: `gitreceipt export: ${message}\n`,
      exitCode: 1,
    };
  }

  let headEnvelope: LedgerHeadEnvelope;
  let leavesFile: LeavesFile;
  let recordEnvelope: RecordEnvelope;
  try {
    headEnvelope = LedgerHeadEnvelopeSchema.parse(JSON.parse(artifacts.headRaw));
    leavesFile = LeavesFileSchema.parse(JSON.parse(artifacts.leavesRaw));
    recordEnvelope = RecordEnvelopeSchema.parse(JSON.parse(artifacts.recordRaw));
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      stdout: '',
      stderr: `gitreceipt export: invalid ledger artifact schema: ${message}\n`,
      exitCode: 1,
    };
  }

  if (recordEnvelope.recordId !== options.recordId) {
    return {
      stdout: '',
      stderr: `gitreceipt export: record file contains recordId "${recordEnvelope.recordId}", expected "${options.recordId}".\n`,
      exitCode: 1,
    };
  }

  if (recordEnvelope.statement === null) {
    return {
      stdout: '',
      stderr: `gitreceipt export: record "${options.recordId}" does not contain an in-toto statement.\n`,
      exitCode: 1,
    };
  }

  const computedLeafDigest = computeStatementLeafDigest(recordEnvelope.statement);
  let auditProof;
  try {
    auditProof = generateRecordAuditPath(leavesFile.leaves, options.recordId);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      stdout: '',
      stderr: `gitreceipt export: ${message}\n`,
      exitCode: 1,
    };
  }

  if (auditProof.leafDigest !== computedLeafDigest) {
    return {
      stdout: '',
      stderr: `gitreceipt export: leafDigest mismatch for "${options.recordId}" (leaves.json=${auditProof.leafDigest}, recomputed=${computedLeafDigest}). Ledger may be tampered or out of sync.\n`,
      exitCode: 1,
    };
  }

  try {
    crossCheckHeadDsseRoot(headEnvelope, auditProof.merkleRoot, auditProof.treeSize);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      stdout: '',
      stderr: `gitreceipt export: ${message}\n`,
      exitCode: 1,
    };
  }

  const singleRecordExport = SingleRecordExportSchema.parse({
    schema: SCHEMA_URIS.singleRecordExport,
    format: 'single-record',
    exportedAt: now.toISOString(),
    head: headEnvelope,
    record: recordEnvelope,
    leafIndex: auditProof.leafIndex,
    treeSize: auditProof.treeSize,
    merklePath: [...auditProof.merklePath],
  });

  await mkdir(path.dirname(outAbsPath), { recursive: true });
  await writeFile(outAbsPath, `${JSON.stringify(singleRecordExport, null, 2)}\n`, 'utf8');

  const stdout = [
    `Exported single-record proof for ${options.recordId}`,
    `  Source:     ${artifacts.sourceLabel}`,
    `  Output:     ${outAbsPath}`,
    `  Leaf:       index ${String(auditProof.leafIndex)} of ${String(auditProof.treeSize)} (path length: ${String(auditProof.merklePath.length)})`,
    `  MerkleRoot: ${auditProof.merkleRoot.slice(0, 16)}...`,
    '',
    `Verify completely offline with:`,
    `  gitreceipt verify ${options.outPath}`,
    '',
  ].join('\n');

  return {
    stdout,
    stderr: '',
    exitCode: 0,
  };
}
