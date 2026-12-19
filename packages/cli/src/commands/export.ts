import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  BitcoinBlockHeaderRecordSchema,
  DATA_BRANCH_NAME,
  LeavesFileSchema,
  LedgerHeadEnvelopeSchema,
  LedgerHeadStatementSchema,
  OriginReceiptFileSchema,
  RecordEnvelopeSchema,
  SCHEMA_URIS,
  SingleRecordExportSchema,
  computeHeadBundleDigest,
  computeStatementLeafDigest,
  encodeHex,
  extractOtsCommitments,
  generateRecordAuditPath,
  parseOtsFile,
  type BitcoinBlockHeaderRecord,
  type HeadProofEntry,
  type LeavesFile,
  type LedgerHeadEnvelope,
  type LedgerHeadStatement,
  type OriginReceiptFile,
  type RecordEnvelope,
} from '@gitreceipt/protocol';

import {
  defaultExecCommand,
  defaultReadGitBinary,
  isSafeRecordId,
  type CliDeps,
  type CliOutput,
} from '../git-utils.js';

interface ParsedExportOptions {
  readonly help: boolean;
  readonly recordId: string | undefined;
  readonly outPath: string | undefined;
  readonly dirPath: string | undefined;
  readonly cwd: string | undefined;
}

interface ExportSourceHandle {
  readonly sourceLabel: string;
  readonly headRaw: string;
  readonly leavesRaw: string;
  readonly recordRaw: string;
  readonly readOptionalText: (relPathFromWorktreeRoot: string) => Promise<string | null>;
  readonly readOptionalBinary: (relPathFromWorktreeRoot: string) => Promise<Uint8Array | null>;
}

function formatExportHelp(): string {
  return [
    'Usage: gitreceipt export <recordId> --out <file> [options]',
    '',
    'Export a self-contained single-record proof JSON with a freshly computed RFC 6962',
    'Merkle audit path, optional head OpenTimestamps (.ots) proof + Bitcoin block header,',
    'and optional GitHub web-flow origin receipt, verifiable offline via "gitreceipt verify <file>".',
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

async function resolveDiskLocations(
  baseDir: string,
): Promise<{ readonly worktreeRoot: string; readonly ledgerDir: string } | null> {
  const nested = path.join(baseDir, 'ledger');
  const nestedHead = await tryStat(path.join(nested, 'head.json'));
  if (nestedHead !== null && nestedHead.isFile()) {
    return { worktreeRoot: baseDir, ledgerDir: nested };
  }
  const directHead = await tryStat(path.join(baseDir, 'head.json'));
  if (directHead !== null && directHead.isFile()) {
    const worktreeRoot = path.basename(baseDir) === 'ledger' ? path.dirname(baseDir) : baseDir;
    return { worktreeRoot, ledgerDir: baseDir };
  }
  return null;
}

async function readExportArtifacts(
  sourceDir: string,
  recordId: string,
  execCommand: NonNullable<CliDeps['execCommand']>,
  readGitBinary: NonNullable<CliDeps['readGitBinary']>,
): Promise<ExportSourceHandle> {
  const disk = await resolveDiskLocations(sourceDir);
  if (disk !== null) {
    const headPath = path.join(disk.ledgerDir, 'head.json');
    const leavesPath = path.join(disk.ledgerDir, 'leaves.json');
    const recordPath = path.join(disk.ledgerDir, 'records', `${recordId}.json`);
    const [headRaw, leavesRaw, recordRaw] = await Promise.all([
      readFile(headPath, 'utf8'),
      readFile(leavesPath, 'utf8'),
      readFile(recordPath, 'utf8'),
    ]);

    const resolveRelPath = (relPath: string): string => {
      if (relPath.startsWith('ledger/')) {
        return path.join(disk.ledgerDir, relPath.slice('ledger/'.length));
      }
      return path.join(disk.worktreeRoot, relPath);
    };

    return {
      headRaw,
      leavesRaw,
      recordRaw,
      sourceLabel: disk.ledgerDir,
      readOptionalText: async (relPath) => {
        const abs = resolveRelPath(relPath);
        const info = await tryStat(abs);
        if (info === null || !info.isFile()) {
          return null;
        }
        return readFile(abs, 'utf8');
      },
      readOptionalBinary: async (relPath) => {
        const abs = resolveRelPath(relPath);
        const info = await tryStat(abs);
        if (info === null || !info.isFile()) {
          return null;
        }
        const buf = await readFile(abs);
        return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
      },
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
      readOptionalText: async (relPath) => {
        const res = await execCommand('git', ['show', `${ref}:${relPath}`], { cwd: sourceDir });
        return res.exitCode === 0 && res.stdout.trim().length > 0 ? res.stdout : null;
      },
      readOptionalBinary: async (relPath) => readGitBinary(sourceDir, `${ref}:${relPath}`),
    };
  }

  throw new Error(
    `Could not locate signed ledger ("ledger/head.json") in "${sourceDir}" or on git branch "${DATA_BRANCH_NAME}". Pass --dir <path> to a ledger checkout.`,
  );
}

/**
 * Decode and sanity-check the DSSE LedgerHeadStatement inside `head.json` (when present)
 * to catch stale/mismatched `leaves.json` and obtain `headSeq` for OTS proof lookup.
 */
function extractAndCheckHeadStatement(
  headEnvelope: LedgerHeadEnvelope,
  expectedMerkleRoot: string,
  expectedTreeSize: number,
): LedgerHeadStatement | null {
  const dsse = headEnvelope.bundle['dsseEnvelope'];
  if (dsse === null || typeof dsse !== 'object' || !('payload' in dsse)) {
    return null;
  }
  const rawPayload = (dsse as { readonly payload?: unknown }).payload;
  if (typeof rawPayload !== 'string' || rawPayload.length === 0) {
    return null;
  }
  let parsedPayload: unknown;
  try {
    const decoded = Buffer.from(rawPayload, 'base64').toString('utf8');
    parsedPayload = JSON.parse(decoded);
  } catch {
    return null;
  }
  const parsedStmt = LedgerHeadStatementSchema.safeParse(parsedPayload);
  if (!parsedStmt.success) {
    return null;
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
  return parsedStmt.data;
}

async function readOptionalV02Attachments(params: {
  readonly artifacts: ExportSourceHandle;
  readonly recordId: string;
  readonly headEnvelope: LedgerHeadEnvelope;
  readonly headStatement: LedgerHeadStatement | null;
}): Promise<{
  readonly headProof?: HeadProofEntry;
  readonly blockHeader?: BitcoinBlockHeaderRecord;
  readonly receipt?: OriginReceiptFile;
}> {
  const { artifacts, recordId, headEnvelope, headStatement } = params;
  let headProof: HeadProofEntry | undefined;
  let blockHeader: BitcoinBlockHeaderRecord | undefined;
  let receipt: OriginReceiptFile | undefined;

  // 1. Optional head OTS proof (`proofs/head-<headSeq>.ots`) + Bitcoin header (`proofs/headers/<height>.json`)
  if (headStatement !== null) {
    const headSeq = headStatement.predicate.headSeq;
    const headDigest = computeHeadBundleDigest(headEnvelope);
    const otsBytes = await artifacts.readOptionalBinary(`proofs/head-${String(headSeq)}.ots`);
    if (otsBytes !== null && otsBytes.byteLength > 0) {
      const parsedOts = parseOtsFile(otsBytes);
      const otsDigestHex = encodeHex(parsedOts.fileDigest);
      if (otsDigestHex !== headDigest) {
        throw new Error(
          `OTS proof proofs/head-${String(headSeq)}.ots file digest (${otsDigestHex}) does not match headDigest (${headDigest})`,
        );
      }
      const commitments = extractOtsCommitments(parsedOts);
      let matchedHeight: number | null = commitments.bitcoinAttestations[0]?.height ?? null;

      for (const att of commitments.bitcoinAttestations) {
        const headerRaw = await artifacts.readOptionalText(
          `proofs/headers/${String(att.height)}.json`,
        );
        if (headerRaw !== null) {
          blockHeader = BitcoinBlockHeaderRecordSchema.parse(JSON.parse(headerRaw));
          matchedHeight = att.height;
          break;
        }
      }

      headProof = {
        headSeq,
        headDigest,
        otsBase64: Buffer.from(otsBytes).toString('base64'),
        status: commitments.bitcoinAttestations.length > 0 ? 'confirmed' : 'pending',
        bitcoinBlockHeight: matchedHeight,
      };
    }
  }

  // 2. Optional GitHub web-flow origin receipt (`ledger/receipts/<recordId>.json`)
  const receiptRaw = await artifacts.readOptionalText(`ledger/receipts/${recordId}.json`);
  if (receiptRaw !== null) {
    const parsedReceipt = OriginReceiptFileSchema.parse(JSON.parse(receiptRaw));
    if (parsedReceipt.recordId !== recordId) {
      throw new Error(
        `Origin receipt ledger/receipts/${recordId}.json contains recordId "${parsedReceipt.recordId}", expected "${recordId}"`,
      );
    }
    receipt = parsedReceipt;
  }

  return {
    ...(headProof !== undefined ? { headProof } : {}),
    ...(blockHeader !== undefined ? { blockHeader } : {}),
    ...(receipt !== undefined ? { receipt } : {}),
  };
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
  const readGitBinary = deps.readGitBinary ?? defaultReadGitBinary;
  const now = (deps.now ?? (() => new Date()))();

  let artifacts: ExportSourceHandle;
  try {
    artifacts = await readExportArtifacts(sourceDir, options.recordId, execCommand, readGitBinary);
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

  let headStatement: LedgerHeadStatement | null;
  try {
    headStatement = extractAndCheckHeadStatement(
      headEnvelope,
      auditProof.merkleRoot,
      auditProof.treeSize,
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      stdout: '',
      stderr: `gitreceipt export: ${message}\n`,
      exitCode: 1,
    };
  }

  let attachments: Awaited<ReturnType<typeof readOptionalV02Attachments>>;
  try {
    attachments = await readOptionalV02Attachments({
      artifacts,
      recordId: options.recordId,
      headEnvelope,
      headStatement,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      stdout: '',
      stderr: `gitreceipt export: ${message}\n`,
      exitCode: 1,
    };
  }

  const hasV02Proofs =
    attachments.headProof !== undefined ||
    attachments.blockHeader !== undefined ||
    attachments.receipt !== undefined;

  const singleRecordExport = SingleRecordExportSchema.parse({
    schema: hasV02Proofs ? SCHEMA_URIS.singleRecordExportV02 : SCHEMA_URIS.singleRecordExport,
    format: 'single-record',
    exportedAt: now.toISOString(),
    head: headEnvelope,
    record: recordEnvelope,
    leafIndex: auditProof.leafIndex,
    treeSize: auditProof.treeSize,
    merklePath: [...auditProof.merklePath],
    ...(attachments.headProof !== undefined ? { headProof: attachments.headProof } : {}),
    ...(attachments.blockHeader !== undefined ? { blockHeader: attachments.blockHeader } : {}),
    ...(attachments.receipt !== undefined ? { receipt: attachments.receipt } : {}),
  });

  await mkdir(path.dirname(outAbsPath), { recursive: true });
  await writeFile(outAbsPath, `${JSON.stringify(singleRecordExport, null, 2)}\n`, 'utf8');

  const otsLabel =
    attachments.headProof === undefined
      ? 'none'
      : attachments.headProof.status === 'confirmed'
        ? `confirmed (head #${String(attachments.headProof.headSeq)}, block #${String(attachments.headProof.bitcoinBlockHeight ?? 'unknown')}${attachments.blockHeader !== undefined ? ', header included' : ''})`
        : `pending (head #${String(attachments.headProof.headSeq)})`;
  const receiptLabel =
    attachments.receipt !== undefined
      ? `included (commit ${attachments.receipt.commitSha.slice(0, 12)})`
      : 'none';

  const stdout = [
    `Exported single-record proof for ${options.recordId}`,
    `  Source:        ${artifacts.sourceLabel}`,
    `  Output:        ${outAbsPath}`,
    `  Schema:        ${singleRecordExport.schema}`,
    `  Leaf:          index ${String(auditProof.leafIndex)} of ${String(auditProof.treeSize)} (path length: ${String(auditProof.merklePath.length)})`,
    `  MerkleRoot:    ${auditProof.merkleRoot.slice(0, 16)}...`,
    `  Head OTS:      ${otsLabel}`,
    `  OriginReceipt: ${receiptLabel}`,
    '',
    `Verify completely offline with:`,
    `  gitreceipt verify ${options.outPath} --offline`,
    '',
  ].join('\n');

  return {
    stdout,
    stderr: '',
    exitCode: 0,
  };
}
