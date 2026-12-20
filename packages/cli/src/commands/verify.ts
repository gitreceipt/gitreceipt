import { execFileSync } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import {
  AlgorithmPolicySchema,
  checkProfileOwner,
  DATA_BRANCH_NAME,
  LedgerHeadEnvelopeSchema,
  RecordEnvelopeSchema,
  SnapshotBundleSchema,
  type AlgorithmPolicy,
  type LedgerHeadEnvelope,
  type RecordEnvelope,
  type SnapshotVerificationReport,
  type VerificationReport,
} from '@gitreceipt/protocol';
import {
  loadBundledTrustedRoot,
  verifyDiffAgainstStatement,
  verifyLedgerDirectory,
  verifySingleRecordExportDetailed,
  verifySnapshotBundle,
  type DiffVerificationResult,
  type VerifyLedgerOptions,
} from '@gitreceipt/verifier-node';

import { getCliAlgorithmPolicy } from '../embedded-release.js';
import { isSafeRecordId, type CliDeps, type CliOutput } from '../git-utils.js';

export const SNAPSHOT_CLAIM_SCOPE_NOTICE =
  'This record belongs to the specified signed snapshot (does not claim latest or complete contributions).';

interface ParsedVerifyOptions {
  readonly help: boolean;
  readonly target: string | undefined;
  readonly diffPath: string | undefined;
  readonly pinHeadPath: string | undefined;
  readonly recordId: string | undefined;
  readonly policyPath: string | undefined;
  readonly offline: boolean;
  readonly json: boolean;
  readonly cwd: string | undefined;
}

const REMOTE_GITHUB_TARGET_REGEX = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)?$/;

function formatVerifyHelp(): string {
  return [
    'Usage: gitreceipt verify <target> [options]',
    '',
    'Cryptographically verify a GitReceipt ledger directory, offline snapshot-bundle.json,',
    'single-record export JSON, or remote GitHub <username> / <owner>/<repo> snapshot.',
    '',
    'Always uses the verifier\'s independent bundled Sigstore trusted root and policy table',
    '(never loads trust roots or policy from the target being verified).',
    '',
    'Options:',
    '      --diff <file>       Verify local .diff bytes (sha256/sha384/sha3_256) against target record',
    '      --pin-head <file>   Verify monotonic head chain & anti-shrinkage against a pinned head.json',
    '      --record <id>       Focus verification (and optional --diff) on a specific recordId',
    '      --policy <file>     Use an explicit local algorithm-policy JSON file',
    '      --offline           Disable online Bitcoin explorer lookups (verify OTS PoW offline only)',
    '      --json              Output structured JSON verification report',
    '      --cwd <path>        Working directory for resolving relative paths',
    '  -h, --help              Show this help message',
    '',
  ].join('\n');
}

function parseVerifyArgs(argv: readonly string[]): ParsedVerifyOptions {
  let help = false;
  let target: string | undefined;
  let diffPath: string | undefined;
  let pinHeadPath: string | undefined;
  let recordId: string | undefined;
  let policyPath: string | undefined;
  let offline = false;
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
    if (arg === '--offline') {
      offline = true;
      continue;
    }

    if (!arg.startsWith('-')) {
      if (target !== undefined) {
        throw new Error(`Unexpected extra positional argument "${arg}"`);
      }
      target = arg;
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
      case '--diff': {
        diffPath = readRequiredValue('--diff');
        break;
      }
      case '--pin-head': {
        pinHeadPath = readRequiredValue('--pin-head');
        break;
      }
      case '--record': {
        recordId = readRequiredValue('--record').trim();
        break;
      }
      case '--policy': {
        policyPath = readRequiredValue('--policy');
        break;
      }
      case '--cwd': {
        cwd = readRequiredValue('--cwd');
        break;
      }
      default: {
        throw new Error(`Unknown option "${arg}". Run "gitreceipt verify --help" for valid flags.`);
      }
    }
  }

  return {
    help,
    target,
    diffPath,
    pinHeadPath,
    recordId,
    policyPath,
    offline,
    json,
    cwd,
  };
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

function looksLikeLocalPath(target: string): boolean {
  return (
    target.startsWith('.') ||
    target.startsWith('/') ||
    target.startsWith('~') ||
    target.includes('\\') ||
    target.toLowerCase().endsWith('.json') ||
    target.split('/').length > 2
  );
}

function parseRemoteTarget(target: string): { readonly owner: string; readonly repo: string } | null {
  if (looksLikeLocalPath(target) || !REMOTE_GITHUB_TARGET_REGEX.test(target)) {
    return null;
  }
  const parts = target.split('/');
  if (parts.length === 1 && parts[0] !== undefined && parts[0].length > 0) {
    return { owner: parts[0], repo: parts[0] };
  }
  if (
    parts.length === 2 &&
    parts[0] !== undefined &&
    parts[1] !== undefined &&
    parts[0].length > 0 &&
    parts[1].length > 0
  ) {
    return { owner: parts[0], repo: parts[1] };
  }
  return null;
}

async function loadPinnedHeadFile(filePath: string): Promise<LedgerHeadEnvelope> {
  const text = await readFile(filePath, 'utf8');
  const parsed: unknown = JSON.parse(text);
  const direct = LedgerHeadEnvelopeSchema.safeParse(parsed);
  if (direct.success) {
    return direct.data;
  }
  if (parsed !== null && typeof parsed === 'object' && 'head' in parsed) {
    const nested = LedgerHeadEnvelopeSchema.safeParse(
      (parsed as { readonly head: unknown }).head,
    );
    if (nested.success) {
      return nested.data;
    }
  }
  const issues = direct.error.issues
    .slice(0, 3)
    .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
    .join('; ');
  throw new Error(`Invalid --pin-head file "${filePath}": ${issues}`);
}

async function loadPolicyFile(filePath: string): Promise<AlgorithmPolicy> {
  const text = await readFile(filePath, 'utf8');
  const parsed: unknown = JSON.parse(text);
  return AlgorithmPolicySchema.parse(parsed);
}

async function readRecordFromLedgerDir(
  dirPath: string,
  recordId: string,
): Promise<RecordEnvelope | null> {
  if (!isSafeRecordId(recordId)) {
    return null;
  }
  const nestedPath = path.join(dirPath, 'ledger', 'records', `${recordId}.json`);
  const directPath = path.join(dirPath, 'records', `${recordId}.json`);
  for (const candidate of [nestedPath, directPath]) {
    const info = await tryStat(candidate);
    if (info !== null && info.isFile()) {
      const parsed: unknown = JSON.parse(await readFile(candidate, 'utf8'));
      const validated = RecordEnvelopeSchema.safeParse(parsed);
      return validated.success ? validated.data : null;
    }
  }
  return null;
}

function formatTemporalAnchorDetail(
  anchor: VerificationReport['dimensions']['temporalAnchor'],
): string {
  const parts: string[] = [
    `bitcoinBlock=${anchor.bitcoinBlockHeight !== null ? `#${String(anchor.bitcoinBlockHeight)}` : 'none'}`,
    `source=${anchor.blockHeaderSource}`,
    `coversFullBundle=${String(anchor.coversFullBundle)}`,
  ];
  if (anchor.bitcoinBlockTime !== null) {
    parts.push(`blockTime=${anchor.bitcoinBlockTime}`);
  }
  if (anchor.bitcoinBlockHash !== undefined && anchor.bitcoinBlockHash !== null) {
    parts.push(`blockHash=${anchor.bitcoinBlockHash.slice(0, 12)}...`);
  }
  if (anchor.confirmedExplorers !== undefined && anchor.confirmedExplorers.length > 0) {
    parts.push(`explorers=${anchor.confirmedExplorers.join(',')}`);
  }
  if (anchor.pendingCalendars !== undefined && anchor.pendingCalendars.length > 0) {
    parts.push(`pendingCalendars=${anchor.pendingCalendars.join(',')}`);
  }
  return parts.join(', ');
}

function formatOriginReceiptDetail(
  receipt: VerificationReport['dimensions']['originReceipt'],
): string {
  const parts: string[] = [`type=${receipt.type}`];
  if (receipt.keyFingerprint !== undefined && receipt.keyFingerprint !== null) {
    parts.push(`keyFingerprint=${receipt.keyFingerprint}`);
  }
  if (receipt.commitSha !== undefined && receipt.commitSha !== null) {
    parts.push(`commitSha=${receipt.commitSha.slice(0, 12)}`);
  }
  if (receipt.reason !== undefined && receipt.reason !== null) {
    parts.push(`reason=${receipt.reason}`);
  }
  return parts.join(', ');
}

function formatDimensionsLines(report: VerificationReport): string[] {
  const { collectorIntegrity, cryptographicSignature, temporalAnchor, originReceipt, upstreamStatus } =
    report.dimensions;

  const lines: string[] = [
    '5-Dimension Verification:',
    `  1. Collector Integrity:     ${collectorIntegrity.status.toUpperCase()} (collector=${collectorIntegrity.collectorStatus}, runner=${collectorIntegrity.runnerEnvironment ?? 'unknown'}, ownerMatch=${String(collectorIntegrity.ownerMatchesContributor)}${collectorIntegrity.workflowSha !== null ? `, sha=${collectorIntegrity.workflowSha.slice(0, 12)}` : ''}${collectorIntegrity.reason !== null ? `, reason=${collectorIntegrity.reason}` : ''})`,
    `  2. Cryptographic Signature: ${cryptographicSignature.status.toUpperCase()} (algos=${cryptographicSignature.algorithms.join(',') || 'none'}, timeSource=${cryptographicSignature.trustedTimeSource ?? 'none'}, trustedTime=${cryptographicSignature.trustedTime ?? 'none'}, root=${cryptographicSignature.trustedRootDate}/v${cryptographicSignature.tufRootVersion})`,
    `  3. Temporal Anchor:         ${temporalAnchor.status.toUpperCase()} (${formatTemporalAnchorDetail(temporalAnchor)})`,
    `  4. Origin Receipt:          ${originReceipt.status.toUpperCase()} (${formatOriginReceiptDetail(originReceipt)})`,
    `  5. Upstream Status:         ${upstreamStatus.status.toUpperCase()} (checkedAt=${upstreamStatus.checkedAt ?? 'unknown'}${upstreamStatus.goneDetectedAt !== null ? `, goneDetectedAt=${upstreamStatus.goneDetectedAt}` : ''})`,
  ];

  return lines;
}

function formatEvidenceAgeLine(evidenceAge: VerificationReport['evidenceAge']): string {
  const parts = [
    `mode=${evidenceAge.captureMode}`,
    `capturedAt=${evidenceAge.capturedAt}`,
    `prMergedAt=${evidenceAge.prMergedAt}`,
  ];
  if (evidenceAge.anchoredAt !== null) {
    parts.push(`anchoredAt=${evidenceAge.anchoredAt}`);
  }
  if (evidenceAge.mergedToAnchorGapDays !== null) {
    parts.push(`mergedToAnchorGapDays=${String(evidenceAge.mergedToAnchorGapDays)}`);
  }
  return parts.join(', ');
}

function formatSingleRecordHumanOutput(
  targetLabel: string,
  report: VerificationReport,
  diffVerification: DiffVerificationResult | null,
): string {
  const lines: string[] = [
    `GitReceipt Verify — ${targetLabel}`,
    `Record ID:     ${report.recordId}`,
    `Overall Grade: ${report.overallGrade.toUpperCase()}`,
    `Claim Scope:   ${SNAPSHOT_CLAIM_SCOPE_NOTICE}`,
    `Ledger Head:   status=${report.ledger.headStatus}, seq=${report.ledger.headSeq !== null ? String(report.ledger.headSeq) : 'none'}, anchored=${String(report.ledger.headAnchored)}`,
    `Evidence Age:  ${formatEvidenceAgeLine(report.evidenceAge)}`,
    '',
    ...formatDimensionsLines(report),
  ];

  if (diffVerification !== null) {
    lines.push('');
    lines.push(
      `Diff Verification: ${diffVerification.status.toUpperCase()} — ${diffVerification.note}`,
    );
  }

  if (report.warnings.length > 0) {
    lines.push('');
    lines.push('Warnings:');
    for (const warning of report.warnings) {
      lines.push(`  - ${warning}`);
    }
  }

  return `${lines.join('\n')}\n`;
}

function formatSnapshotHumanOutput(
  targetLabel: string,
  report: SnapshotVerificationReport,
  diffVerification: DiffVerificationResult | null,
  focusedRecordId: string | null,
): string {
  const lines: string[] = [
    `GitReceipt Verify — ${targetLabel}`,
    `Overall Grade:    ${report.overallGrade.toUpperCase()}`,
    `Claim Scope:      ${SNAPSHOT_CLAIM_SCOPE_NOTICE}`,
    `Ledger Head:      status=${report.ledger.headStatus}, seq=${report.ledger.headSeq !== null ? String(report.ledger.headSeq) : 'none'}, anchored=${String(report.ledger.headAnchored)}, verifiedRecords=${String(report.ledger.verifiedRecordCount)}/${String(report.records.length)}`,
  ];

  const sampleRecord =
    focusedRecordId !== null
      ? report.records.find((r) => r.recordId === focusedRecordId)
      : report.records[0];

  if (sampleRecord !== undefined) {
    lines.push('');
    if (focusedRecordId !== null) {
      lines.push(`Focused Record: ${sampleRecord.recordId}`);
    }
    lines.push(...formatDimensionsLines(sampleRecord));
  }

  if (diffVerification !== null) {
    lines.push('');
    lines.push(
      `Diff Verification: ${diffVerification.status.toUpperCase()} — ${diffVerification.note}`,
    );
  }

  if (report.records.length > 0) {
    lines.push('');
    lines.push(`Records (${String(report.records.length)}):`);
    for (const rec of report.records.slice(0, 20)) {
      lines.push(
        `  - ${rec.recordId}: grade=${rec.overallGrade}, mode=${rec.evidenceAge.captureMode}, receipt=${rec.dimensions.originReceipt.status}, upstream=${rec.dimensions.upstreamStatus.status}`,
      );
    }
    if (report.records.length > 20) {
      lines.push(`  ... and ${String(report.records.length - 20)} more record(s)`);
    }
  }

  if (report.warnings.length > 0) {
    lines.push('');
    lines.push('Warnings:');
    for (const warning of report.warnings) {
      lines.push(`  - ${warning}`);
    }
  }

  return `${lines.join('\n')}\n`;
}

function isGradeValid(grade: VerificationReport['overallGrade']): boolean {
  return (
    grade === 'verified' ||
    grade === 'strong' ||
    grade === 'partial' ||
    grade === 'historical_valid'
  );
}

function applyDiffToRecordReport(
  recordReport: VerificationReport,
  diffResult: DiffVerificationResult,
): VerificationReport {
  const nextWarnings = [...recordReport.warnings];
  let nextGrade = recordReport.overallGrade;
  if (diffResult.status === 'mismatch') {
    nextGrade = 'invalid';
    const warn = `DIFF_HASH_MISMATCH:${diffResult.mismatchedAlgorithms.join(',')}`;
    if (!nextWarnings.includes(warn)) {
      nextWarnings.push(warn);
    }
  } else if (diffResult.status === 'fallback_commit_digest') {
    const warn = `DIFF_FALLBACK_COMMIT_DIGEST:${diffResult.diffStatus}`;
    if (!nextWarnings.includes(warn)) {
      nextWarnings.push(warn);
    }
  }
  return {
    ...recordReport,
    overallGrade: nextGrade,
    warnings: nextWarnings,
  };
}

export async function runVerifyCommand(
  argv: readonly string[],
  deps: CliDeps = {},
): Promise<CliOutput> {
  let options: ParsedVerifyOptions;
  try {
    options = parseVerifyArgs(argv);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      stdout: '',
      stderr: `gitreceipt verify: ${message}\n`,
      exitCode: 1,
    };
  }

  if (options.help) {
    return {
      stdout: formatVerifyHelp(),
      stderr: '',
      exitCode: 0,
    };
  }

  if (options.target === undefined) {
    return {
      stdout: '',
      stderr:
        'gitreceipt verify: missing <target> (ledger directory, snapshot-bundle.json, single-record export JSON, or GitHub username). Run "gitreceipt verify --help" for usage.\n',
      exitCode: 1,
    };
  }

  const baseCwd = path.resolve(options.cwd ?? deps.cwd ?? process.cwd());
  const fetchFn = deps.fetchFn ?? fetch;

  let policy: AlgorithmPolicy;
  try {
    policy =
      options.policyPath !== undefined
        ? await loadPolicyFile(path.resolve(baseCwd, options.policyPath))
        : (deps.policy ?? getCliAlgorithmPolicy());
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      stdout: '',
      stderr: `gitreceipt verify: failed to load policy: ${message}\n`,
      exitCode: 1,
    };
  }

  let pinnedHead: LedgerHeadEnvelope | undefined;
  if (options.pinHeadPath !== undefined) {
    try {
      pinnedHead = await loadPinnedHeadFile(path.resolve(baseCwd, options.pinHeadPath));
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        stdout: '',
        stderr: `gitreceipt verify: ${message}\n`,
        exitCode: 1,
      };
    }
  }

  let diffBytes: Uint8Array | undefined;
  if (options.diffPath !== undefined) {
    try {
      const buf = await readFile(path.resolve(baseCwd, options.diffPath));
      diffBytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        stdout: '',
        stderr: `gitreceipt verify: failed to read --diff file "${options.diffPath}": ${message}\n`,
        exitCode: 1,
      };
    }
  }

  const trustedRoot = deps.trustedRoot ?? loadBundledTrustedRoot();
  const verifyOptions: VerifyLedgerOptions = {
    policy,
    trustedRoot,
    offline: options.offline,
    ...(options.offline ? {} : { fetch: fetchFn }),
    ...(deps.bundleVerifier !== undefined ? { bundleVerifier: deps.bundleVerifier } : {}),
    ...(deps.now !== undefined ? { now: deps.now() } : {}),
    ...(pinnedHead !== undefined ? { pinnedHead } : {}),
  };

  const resolvedLocalTarget = path.resolve(baseCwd, options.target);
  const localStat = await tryStat(resolvedLocalTarget);

  // Case 1: Local ledger directory
  if (localStat !== null && localStat.isDirectory()) {
    const report = await verifyLedgerDirectory(resolvedLocalTarget, verifyOptions);
    return finalizeSnapshotVerification({
      targetLabel: options.target,
      report,
      options,
      diffBytes,
      resolveRecordEnvelope: async (recordId) =>
        readRecordFromLedgerDir(resolvedLocalTarget, recordId),
    });
  }

  // Case 2: Local JSON file (single-record export or snapshot-bundle.json)
  if (localStat !== null && localStat.isFile()) {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(await readFile(resolvedLocalTarget, 'utf8'));
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        stdout: '',
        stderr: `gitreceipt verify: invalid JSON in "${options.target}": ${message}\n`,
        exitCode: 1,
      };
    }

    const isSingleRecord =
      parsedJson !== null &&
      typeof parsedJson === 'object' &&
      (('format' in parsedJson &&
        (parsedJson as { readonly format?: unknown }).format === 'single-record') ||
        ('record' in parsedJson && 'merklePath' in parsedJson));

    if (isSingleRecord) {
      const detailed = await verifySingleRecordExportDetailed(parsedJson, {
        ...verifyOptions,
        ...(diffBytes !== undefined ? { diffBytes } : {}),
      });

      if (options.recordId !== undefined && detailed.report.recordId !== options.recordId) {
        return {
          stdout: '',
          stderr: `gitreceipt verify: export contains record "${detailed.report.recordId}", not requested "--record ${options.recordId}".\n`,
          exitCode: 1,
        };
      }

      const ok =
        isGradeValid(detailed.report.overallGrade) &&
        detailed.report.ledger.headStatus === 'consistent' &&
        (detailed.diffVerification === null || detailed.diffVerification.status !== 'mismatch');

      const jsonPayload =
        detailed.diffVerification !== null
          ? { ...detailed.report, diffVerification: detailed.diffVerification }
          : detailed.report;

      return {
        stdout: options.json
          ? `${JSON.stringify(jsonPayload, null, 2)}\n`
          : formatSingleRecordHumanOutput(options.target, detailed.report, detailed.diffVerification),
        stderr: '',
        exitCode: ok ? 0 : 1,
      };
    }

    // Snapshot bundle file
    const report = await verifySnapshotBundle(parsedJson, verifyOptions);
    const parsedBundle = SnapshotBundleSchema.safeParse(parsedJson);
    const bundleRecords = parsedBundle.success ? parsedBundle.data.records : [];

    return finalizeSnapshotVerification({
      targetLabel: options.target,
      report,
      options,
      diffBytes,
      resolveRecordEnvelope: async (recordId) =>
        bundleRecords.find((r) => r.recordId === recordId) ?? null,
    });
  }

  // Case 3: Remote GitHub <username> or <owner>/<repo>
  const remoteTarget = parseRemoteTarget(options.target);
  if (remoteTarget === null) {
    return {
      stdout: '',
      stderr: `gitreceipt verify: target path not found: "${options.target}".\n`,
      exitCode: 1,
    };
  }

  if (options.offline) {
    return {
      stdout: '',
      stderr: `gitreceipt verify: cannot fetch remote GitHub target "${options.target}" with --offline. Provide a local ledger directory, snapshot-bundle.json, or single-record export file.\n`,
      exitCode: 1,
    };
  }

  const snapshotUrl = `https://raw.githubusercontent.com/${remoteTarget.owner}/${remoteTarget.repo}/${DATA_BRANCH_NAME}/ledger/snapshot-bundle.json`;
  let response: Response;
  try {
    response = await fetchFn(snapshotUrl, {
      signal: AbortSignal.timeout(30_000),
      headers: { accept: 'application/json' },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      stdout: '',
      stderr: `gitreceipt verify: failed to fetch remote snapshot from ${snapshotUrl}: ${message}\n`,
      exitCode: 1,
    };
  }

  if (!response.ok) {
    return {
      stdout: '',
      stderr: `gitreceipt verify: failed to fetch remote snapshot from ${snapshotUrl} (HTTP ${String(response.status)}).\n`,
      exitCode: 1,
    };
  }

  let remoteJson: unknown;
  try {
    remoteJson = JSON.parse(await response.text());
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      stdout: '',
      stderr: `gitreceipt verify: remote snapshot at ${snapshotUrl} is not valid JSON: ${message}\n`,
      exitCode: 1,
    };
  }

  const report = await verifySnapshotBundle(remoteJson, verifyOptions);
  const parsedBundle = SnapshotBundleSchema.safeParse(remoteJson);
  const bundleRecords = parsedBundle.success ? parsedBundle.data.records : [];

  const contributor = parsedBundle.success ? parsedBundle.data.manifest.contributor : null;
  if (contributor && !options.target.includes('/') && report.overallGrade !== 'invalid') {
    let githubToken = process.env['GITHUB_TOKEN']?.trim() || process.env['GH_TOKEN']?.trim();
    if (!githubToken && deps.fetchFn === undefined) {
      try {
        const fromGh = execFileSync('gh', ['auth', 'token'], {
          encoding: 'utf8',
          timeout: 2_000,
          stdio: ['ignore', 'pipe', 'ignore'],
        }).trim();
        if (fromGh.length > 0) {
          githubToken = fromGh;
        }
      } catch {
        // Best-effort fallback when GitHub CLI is absent or unauthenticated
      }
    }
    const accountHeaders: Record<string, string> = {
      accept: 'application/vnd.github+json',
      'user-agent': 'gitreceipt-cli/0.2.3',
      ...(githubToken ? { authorization: `Bearer ${githubToken}` } : {}),
    };
    try {
      await checkProfileOwner(remoteTarget.owner, contributor, url =>
        fetchFn(url, { signal: AbortSignal.timeout(10_000), headers: accountHeaders }));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        stdout: options.json ? JSON.stringify({ error: message, requested: remoteTarget.owner, contributor }) + '\n' : '',
        stderr: `gitreceipt verify: ${message}\n`,
        exitCode: 1,
      };
    }
  }
  const description = contributor ? ` · snapshot @${contributor.login} (#${contributor.userId})` : '';
  return finalizeSnapshotVerification({
    targetLabel: `${snapshotUrl}${description}`,
    report,
    options,
    diffBytes,
    resolveRecordEnvelope: async (recordId) =>
      bundleRecords.find((r) => r.recordId === recordId) ?? null,
  });
}

async function finalizeSnapshotVerification(params: {
  readonly targetLabel: string;
  readonly report: SnapshotVerificationReport;
  readonly options: ParsedVerifyOptions;
  readonly diffBytes: Uint8Array | undefined;
  readonly resolveRecordEnvelope: (recordId: string) => Promise<RecordEnvelope | null>;
}): Promise<CliOutput> {
  const { targetLabel, report, options, diffBytes, resolveRecordEnvelope } = params;

  let diffVerification: DiffVerificationResult | null = null;
  let targetRecordId: string | null = options.recordId ?? null;

  if (options.recordId !== undefined) {
    const recordReport = report.records.find((r) => r.recordId === options.recordId);
    if (recordReport === undefined) {
      return {
        stdout: '',
        stderr: `gitreceipt verify: record "${options.recordId}" was not found in snapshot.\n`,
        exitCode: 1,
      };
    }

    let effectiveRecordReport = recordReport;
    if (diffBytes !== undefined) {
      const recordEnv = await resolveRecordEnvelope(options.recordId);
      if (recordEnv === null || recordEnv.statement === null) {
        return {
          stdout: '',
          stderr: `gitreceipt verify: cannot run --diff because statement for record "${options.recordId}" is unavailable.\n`,
          exitCode: 1,
        };
      }
      diffVerification = verifyDiffAgainstStatement(recordEnv.statement, diffBytes);
      effectiveRecordReport = applyDiffToRecordReport(recordReport, diffVerification);
    }

    const ok =
      isGradeValid(effectiveRecordReport.overallGrade) &&
      effectiveRecordReport.ledger.headStatus === 'consistent' &&
      (diffVerification === null || diffVerification.status !== 'mismatch');

    const jsonPayload =
      diffVerification !== null
        ? { ...effectiveRecordReport, diffVerification }
        : effectiveRecordReport;

    return {
      stdout: options.json
        ? `${JSON.stringify(jsonPayload, null, 2)}\n`
        : formatSingleRecordHumanOutput(targetLabel, effectiveRecordReport, diffVerification),
      stderr: '',
      exitCode: ok ? 0 : 1,
    };
  }

  let effectiveSnapshotReport = report;
  if (diffBytes !== undefined) {
    if (report.records.length !== 1 || report.records[0] === undefined) {
      return {
        stdout: '',
        stderr:
          'gitreceipt verify: specify --record <recordId> when using --diff against a multi-record or empty snapshot.\n',
        exitCode: 1,
      };
    }
    targetRecordId = report.records[0].recordId;
    const recordEnv = await resolveRecordEnvelope(targetRecordId);
    if (recordEnv === null || recordEnv.statement === null) {
      return {
        stdout: '',
        stderr: `gitreceipt verify: cannot run --diff because statement for record "${targetRecordId}" is unavailable.\n`,
        exitCode: 1,
      };
    }
    diffVerification = verifyDiffAgainstStatement(recordEnv.statement, diffBytes);
    const updatedRecord = applyDiffToRecordReport(report.records[0], diffVerification);
    const updatedWarnings = [...report.warnings];
    if (diffVerification.status === 'mismatch') {
      const warn = `DIFF_HASH_MISMATCH:${diffVerification.mismatchedAlgorithms.join(',')}`;
      if (!updatedWarnings.includes(warn)) {
        updatedWarnings.push(warn);
      }
    }
    effectiveSnapshotReport = {
      ...report,
      overallGrade:
        diffVerification.status === 'mismatch' ? 'invalid' : report.overallGrade,
      records: [updatedRecord],
      warnings: updatedWarnings,
    };
  }

  const ok =
    isGradeValid(effectiveSnapshotReport.overallGrade) &&
    effectiveSnapshotReport.ledger.headStatus === 'consistent' &&
    (diffVerification === null || diffVerification.status !== 'mismatch');

  const jsonPayload =
    diffVerification !== null
      ? { ...effectiveSnapshotReport, diffVerification }
      : effectiveSnapshotReport;

  return {
    stdout: options.json
      ? `${JSON.stringify(jsonPayload, null, 2)}\n`
      : formatSnapshotHumanOutput(
          targetLabel,
          effectiveSnapshotReport,
          diffVerification,
          targetRecordId,
        ),
    stderr: '',
    exitCode: ok ? 0 : 1,
  };
}
