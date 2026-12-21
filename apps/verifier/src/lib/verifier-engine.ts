import { repositoryCounts } from './upstream.js';
import {
  computeHeadBundleDigest,
  DEFAULT_BITCOIN_EXPLORERS,
  GITHUB_WEB_FLOW_CURRENT_FINGERPRINT,
  type ProofIndexEntry,
  type RecordEnvelope,
  type SnapshotVerificationReport,
  type VerificationReport,
} from '@gitreceipt/protocol';
import {
  verifySingleRecordExportDetailed,
  verifySnapshotBundle,
  type LedgerHeadVerificationResult,
  type VerifyLedgerOptions,
} from '@gitreceipt/verifier-web';

import type {
  LoadedArtifact,
  RecordDisplayMeta,
  StepDetailRow,
  VerificationSessionResult,
  VerificationStepUpdate,
} from '../types/verifier-contract.js';
import {
  buildBlockstreamBlockUrl,
  buildMempoolBlockUrl,
  buildRekorLogUrl,
  formatIsoDateTime,
  shortHex,
} from './format.js';
import { runLocalVerification, type StepEmitter } from './mock-engine.js';

/**
 * Browser-safe CORS-enabled Bitcoin Esplora endpoints used for online OTS cross-checks.
 * Includes additional independent public mirrors beyond the 2 canonical endpoints so
 * users behind regional blocks (e.g. mempool.space unreachable) still reach >=2 independent
 * confirmations quickly without waiting on repeated timeouts.
 */
const BROWSER_BITCOIN_EXPLORERS = [
  ...DEFAULT_BITCOIN_EXPLORERS,
  'https://btcscan.org/api',
  'https://mempool.emzy.de/api',
] as const;

const BROWSER_EXPLORER_TIMEOUT_MS = 3_500;

function extractRecordMeta(
  record: RecordEnvelope,
  idx: ProofIndexEntry | null,
): RecordDisplayMeta {
  const stmt = record.statement;
  const pr = stmt?.predicate.pullRequest;
  const repo = stmt?.predicate.repository;
  const subjectDigest = stmt?.subject[0]?.digest;

  let diffHashSha256: string | null = null;
  let diffHashSha384: string | null = null;
  let diffHashSha3_256: string | null = null;
  if (subjectDigest && 'sha256' in subjectDigest) {
    diffHashSha256 = subjectDigest.sha256;
    diffHashSha384 = subjectDigest.sha384;
    diffHashSha3_256 = subjectDigest.sha3_256;
  }

  return {
    recordId: record.recordId,
    repoFullName:
      repo?.fullNameAtCapture ?? idx?.repoFullName ?? record.latestObservation.lastKnownRepoFullName,
    prNumber: pr?.number ?? idx?.prNumber ?? 0,
    title: pr?.title ?? idx?.title ?? '(untitled pull request)',
    mergedAt: pr?.mergedAt ?? idx?.mergedAt ?? record.latestObservation.checkedAt,
    additions: pr?.additions ?? idx?.additions ?? 0,
    deletions: pr?.deletions ?? idx?.deletions ?? 0,
    starsAtCapture: repo?.starsAtCapture ?? idx?.starsAtCapture ?? 0,
    primaryLanguage: repo?.primaryLanguage ?? idx?.primaryLanguage ?? null,
    authorAssociation: pr?.authorAssociation ?? idx?.authorAssociation ?? 'NONE',
    selfMerged: idx?.selfMerged ?? false,
    mergeCommitSha: pr?.mergeCommitSha ?? null,
    diffHashSha256,
    diffHashSha384,
    diffHashSha3_256,
    upstreamDetail: record.latestObservation.upstreamDetail,
    recordEnvelope: record,
    indexEntry: idx,
  };
}

function buildStepsFromReport(params: {
  readonly report: SnapshotVerificationReport;
  readonly headResult: LedgerHeadVerificationResult | null;
  readonly anchor: VerificationReport['dimensions']['temporalAnchor'] | undefined;
  readonly headDigest: string | null;
  readonly recordsMerkleRoot: string | null;
  readonly allRecords: readonly RecordEnvelope[];
  readonly timings: {
    readonly headMs: number;
    readonly verifyMs: number;
  };
}): VerificationStepUpdate[] {
  const { report, headResult, headDigest, recordsMerkleRoot, allRecords, timings } = params;
  const firstRec: VerificationReport | undefined = report.records[0];

  const collector = firstRec?.dimensions.collectorIntegrity ?? headResult?.collectorIntegrity;
  const sig = firstRec?.dimensions.cryptographicSignature ?? headResult?.cryptographicSignature;
  const anchor = params.anchor ?? firstRec?.dimensions.temporalAnchor;
  const oidc = headResult?.oidc ?? null;

  const collectorPass = collector?.status === 'pass';
  const collectorDetails: StepDetailRow[] = [
    {
      label: 'Collector policy status',
      value: collector ? `${collector.collectorStatus}${collector.reason ? ` (${collector.reason})` : ''}` : 'unknown',
      mono: true,
    },
    {
      label: 'Workflow signer URI',
      value: oidc?.buildSignerUri ?? 'not extracted',
      mono: true,
    },
    {
      label: 'Workflow commit SHA',
      value: collector?.workflowSha ?? oidc?.buildSignerDigest ?? 'none',
      mono: true,
    },
    {
      label: 'Runner environment',
      value: collector?.runnerEnvironment ?? oidc?.runnerEnvironment ?? 'unknown',
      mono: true,
    },
    {
      label: 'OIDC issuer',
      value: oidc?.issuer ?? 'not extracted',
      mono: true,
    },
    {
      label: 'Owner ↔ contributor',
      value: collector?.ownerMatchesContributor ? 'Match verified' : 'Mismatch or unverified',
    },
  ];

  const step1: VerificationStepUpdate = {
    id: 'collector',
    title: 'Collector identity',
    state: collectorPass ? 'pass' : 'fail',
    summary: collectorPass
      ? `Policy ${collector.collectorStatus} · ${collector.runnerEnvironment ?? 'github-hosted'} · owner matches contributor`
      : `Collector check failed${collector?.reason ? ` (${collector.reason})` : ''}`,
    durationMs: timings.headMs,
    details: collectorDetails,
  };

  const sigPass = sig?.status === 'pass' || sig?.status === 'historical_valid';
  const rekorUrl = buildRekorLogUrl(sig?.rekorLogIndex ?? null);
  const sigDetails: StepDetailRow[] = [
    { label: 'Signature status', value: sig?.status ?? 'fail', mono: true },
    {
      label: 'Algorithms',
      value: sig && sig.algorithms.length > 0 ? sig.algorithms.join(', ') : 'none',
      mono: true,
    },
    {
      label: 'Trusted time source',
      value: sig?.trustedTimeSource ?? 'none',
      mono: true,
    },
    {
      label: 'Trusted time',
      value: formatIsoDateTime(sig?.trustedTime ?? null),
      mono: true,
    },
    {
      label: 'Rekor log index',
      value: sig?.rekorLogIndex ?? 'none',
      mono: true,
      ...(rekorUrl ? { href: rekorUrl } : {}),
    },
    {
      label: 'Bundled trusted root',
      value: sig ? `TUF v${sig.tufRootVersion} (${sig.trustedRootDate})` : 'bundled',
      mono: true,
    },
  ];

  const step2: VerificationStepUpdate = {
    id: 'sigstore',
    title: 'Sigstore signature & transparency log',
    state: sigPass ? 'pass' : 'fail',
    summary: sigPass
      ? `${sig.algorithms.join(', ') || 'Verified'} · ${sig.trustedTimeSource ?? 'timestamped'}${sig.rekorLogIndex ? ` · Rekor #${sig.rekorLogIndex}` : ''}`
      : headResult?.failureReason ?? 'Sigstore Fulcio/DSSE/transparency log verification failed',
    durationMs: timings.headMs,
    details: sigDetails,
  };

  const ledgerPass = report.ledger.headStatus === 'consistent';
  const step3: VerificationStepUpdate = {
    id: 'ledger',
    title: 'Ledger & Merkle tree integrity',
    state: ledgerPass ? 'pass' : 'fail',
    summary: ledgerPass
      ? `Head #${report.ledger.headSeq ?? '?'} consistent · ${report.ledger.verifiedRecordCount} ${report.ledger.verifiedRecordCount === 1 ? 'record' : 'records'} match RFC 6962 Merkle root`
      : `Ledger integrity check failed (${report.ledger.headStatus})`,
    durationMs: timings.verifyMs,
    details: [
      { label: 'Head status', value: report.ledger.headStatus, mono: true },
      { label: 'Head sequence', value: report.ledger.headSeq !== null ? `#${report.ledger.headSeq}` : 'unknown', mono: true },
      { label: 'Head digest', value: headDigest ?? 'unavailable', mono: true },
      { label: 'Records Merkle root', value: recordsMerkleRoot ?? 'unavailable', mono: true },
      { label: 'Verified records', value: String(report.ledger.verifiedRecordCount), mono: true },
    ],
  };

  const anchorStatus = anchor?.status ?? 'missing';
  const blockHeight = anchor?.bitcoinBlockHeight ?? null;
  const blockHash = anchor?.bitcoinBlockHash ?? null;
  const mempoolUrl = buildMempoolBlockUrl(blockHash, blockHeight);
  const blockstreamUrl = buildBlockstreamBlockUrl(blockHash, blockHeight);
  const confirmedExplorers = anchor?.confirmedExplorers ?? [];
  const pendingCalendars = anchor?.pendingCalendars ?? [];

  const anchorStepState =
    anchorStatus === 'confirmed'
      ? 'pass'
      : anchorStatus === 'pending'
        ? 'pending'
        : anchorStatus === 'confirmed_offline' || anchorStatus === 'missing'
          ? 'warn'
          : 'fail';

  const anchorDetails: StepDetailRow[] = [
    { label: 'Anchor status', value: anchorStatus, mono: true },
    {
      label: 'Bitcoin block height',
      value: blockHeight !== null ? `#${blockHeight.toLocaleString('en-US')}` : 'not anchored',
      mono: true,
      ...(mempoolUrl ? { href: mempoolUrl } : {}),
    },
    {
      label: 'Block timestamp',
      value: formatIsoDateTime(anchor?.bitcoinBlockTime ?? null),
      mono: true,
    },
  ];
  if (blockHash) {
    anchorDetails.push({
      label: 'Block hash (mempool.space)',
      value: shortHex(blockHash, 14, 10),
      mono: true,
      ...(mempoolUrl ? { href: mempoolUrl } : {}),
    });
    if (blockstreamUrl) {
      anchorDetails.push({
        label: 'Cross-check (blockstream.info)',
        value: shortHex(blockHash, 14, 10),
        mono: true,
        href: blockstreamUrl,
      });
    }
  }
  if (confirmedExplorers.length > 0) {
    anchorDetails.push({
      label: 'Confirmed explorers',
      value: confirmedExplorers.join(', '),
      mono: true,
    });
  }
  if (pendingCalendars.length > 0) {
    anchorDetails.push({
      label: 'Pending OTS calendars',
      value: pendingCalendars.join(', '),
      mono: true,
    });
  }
  anchorDetails.push({
    label: 'Header source',
    value: anchor?.blockHeaderSource ?? 'unverified_header',
    mono: true,
  });

  const step4: VerificationStepUpdate = {
    id: 'anchor',
    title: 'Bitcoin OpenTimestamps anchor',
    state: anchorStepState,
    summary:
      anchorStatus === 'confirmed'
        ? `Confirmed at Bitcoin block #${blockHeight?.toLocaleString('en-US')} (${confirmedExplorers.length || 2} explorers)`
        : anchorStatus === 'confirmed_offline'
          ? `Block #${blockHeight?.toLocaleString('en-US')} PoW verified offline (switch to Online checks for explorer confirmation)`
          : anchorStatus === 'pending'
            ? `Pending Bitcoin block confirmation (${pendingCalendars.length || 1} OTS calendar${pendingCalendars.length === 1 ? '' : 's'})`
            : anchorStatus === 'missing'
              ? 'No OpenTimestamps proof attached (overall grade capped at Partial)'
              : 'OpenTimestamps proof or Bitcoin block header failed verification',
    durationMs: timings.verifyMs,
    details: anchorDetails,
  };

  let verifiedReceipts = 0;
  let invalidReceipts = 0;
  for (const r of report.records) {
    const st = r.dimensions.originReceipt.status;
    if (st === 'verified') verifiedReceipts += 1;
    else if (st === 'invalid' || st === 'fail') invalidReceipts += 1;
  }

  const step5: VerificationStepUpdate = {
    id: 'receipts',
    title: 'GitHub web-flow origin receipts',
    state: invalidReceipts > 0 ? 'fail' : verifiedReceipts > 0 ? 'pass' : 'info',
    summary:
      invalidReceipts > 0
        ? `${invalidReceipts} invalid GitHub commit receipt(s) detected`
        : verifiedReceipts > 0
          ? `${verifiedReceipts} of ${report.records.length} merged PRs carry verified GitHub web-flow GPG receipts`
          : 'No optional GitHub web-flow commit receipts attached (never invalidates a record)',
    durationMs: timings.verifyMs,
    details: [
      { label: 'Verified receipts', value: `${verifiedReceipts} / ${report.records.length}`, mono: true },
      { label: 'Invalid receipts', value: String(invalidReceipts), mono: true },
      {
        label: 'Bundled keyring',
        value: `GitHub web-flow RSA-4096 (${shortHex(GITHUB_WEB_FLOW_CURRENT_FINGERPRINT, 8, 6)}) + legacy RSA-2048 (<2024-01-16)`,
        mono: true,
      },
      { label: 'Policy', value: 'Optional; absent receipts never downgrade overall grade' },
    ],
  };

  const { alive: aliveCount, archived: archivedCount, gone: goneCount, unknown: unknownCount } =
    repositoryCounts(allRecords);

  const allUpstreamAlive =
    aliveCount > 0 && archivedCount === 0 && goneCount === 0 && unknownCount === 0;

  const step6: VerificationStepUpdate = {
    id: 'upstream',
    repositoryCounts: { alive: aliveCount, archived: archivedCount, gone: goneCount, unknown: unknownCount },
    title: 'Upstream repository status',
    state: allUpstreamAlive ? 'pass' : 'info',
    summary: `${aliveCount} alive · ${archivedCount} archived · ${goneCount} unavailable${unknownCount > 0 ? ` · ${unknownCount} unknown` : ''}`,
    durationMs: 1,
    details: [
      { label: 'Alive repositories', value: String(aliveCount), mono: true },
      { label: 'Archived (read-only)', value: String(archivedCount), mono: true },
      { label: 'Unavailable (private/removed)', value: String(goneCount), mono: true },
      {
        label: 'Interpretation',
        value: 'Unavailable does not assert deletion; private or renamed repos also appear unavailable.',
      },
    ],
  };

  return [step1, step2, step3, step4, step5, step6];
}

/**
 * Primary browser verification entry point executed inside the Web Worker.
 * Runs `@gitreceipt/verifier-web` (real WebCrypto Sigstore + Merkle + OTS + OpenPGP)
 * on every real snapshot bundle and single-record export.
 * Routes only explicitly flagged synthetic demo snapshots (`artifact.isSample === true`)
 * to the local demo preview engine.
 */
export async function runWebVerification(params: {
  readonly artifact: LoadedArtifact;
  readonly offline: boolean;
  readonly onStep: StepEmitter;
  readonly options?: VerifyLedgerOptions;
}): Promise<VerificationSessionResult> {
  const { artifact, offline, onStep, options } = params;

  if (artifact.isSample) {
    return runLocalVerification({ artifact, offline, onStep });
  }

  const headEnvelope = artifact.raw.head;
  const headDigest = computeHeadBundleDigest(headEnvelope);

  // Stage 1: Sigstore + Collector head check (runs locally in WebCrypto)
  onStep({
    id: 'collector',
    title: 'Collector identity',
    state: 'running',
    summary: 'Inspecting Fulcio OIDC extensions against bundled policy…',
  });
  onStep({
    id: 'sigstore',
    title: 'Sigstore signature & transparency log',
    state: 'running',
    summary: 'Verifying Fulcio chain, DSSE ECDSA-P256 signature, and Rekor/TSA…',
  });

  const expectedContributorUserId = options?.expectedContributorUserId ?? (
    artifact.kind === 'snapshot'
      ? artifact.raw.manifest.contributor.userId
      : artifact.raw.record.statement?.predicate.contributor.userId
  );

  const details: {
    head?: LedgerHeadVerificationResult;
    anchor?: VerificationReport['dimensions']['temporalAnchor'];
  } = {};
  let headMs = 0;

  // Stage 2: Full authoritative verification (Merkle + OTS/Bitcoin + OpenPGP receipts)
  onStep({
    id: 'ledger',
    title: 'Ledger & Merkle tree integrity',
    state: 'running',
    summary: 'Recomputing canonical SHA-256 digests and RFC 6962 Merkle root…',
  });
  onStep({
    id: 'anchor',
    title: 'Bitcoin OpenTimestamps anchor',
    state: 'running',
    summary: offline
      ? 'Replaying .ots proof and verifying 80-byte Bitcoin header PoW locally…'
      : 'Replaying .ots proof, checking header PoW, and cross-checking explorers…',
  });
  onStep({
    id: 'receipts',
    title: 'GitHub web-flow origin receipts',
    state: 'running',
    summary: 'Verifying Git commit SHA-1 bindings and OpenPGP web-flow signatures…',
  });

  const verifyOptions: VerifyLedgerOptions = {
    ...options,
    offline,
    explorers: options?.explorers ?? BROWSER_BITCOIN_EXPLORERS,
    explorerTimeoutMs: options?.explorerTimeoutMs ?? BROWSER_EXPLORER_TIMEOUT_MS,
    ...(expectedContributorUserId !== undefined ? { expectedContributorUserId } : {}),
    onLocalVerified({ head, ledgerConsistent, verifiedRecordCount }) {
      const localMs = Math.max(1, Math.round(performance.now() - tVerifyStart));
      headMs = localMs;
      const collectorPass = head.collectorIntegrity.status === 'pass';
      onStep({
        id: 'collector',
        title: 'Collector identity',
        state: collectorPass ? 'pass' : 'fail',
        summary: collectorPass
          ? `Policy ${head.collectorIntegrity.collectorStatus} · ${head.collectorIntegrity.runnerEnvironment ?? 'github-hosted'} · owner matches contributor`
          : `Collector check failed${head.collectorIntegrity.reason ? ` (${head.collectorIntegrity.reason})` : ''}`,
        durationMs: localMs,
      });
      const sigPass =
        head.cryptographicSignature.status === 'pass' ||
        head.cryptographicSignature.status === 'historical_valid';
      onStep({
        id: 'sigstore',
        title: 'Sigstore signature & transparency log',
        state: sigPass ? 'pass' : 'fail',
        summary: sigPass
          ? `${head.cryptographicSignature.algorithms.join(', ') || 'Verified'} · ${head.cryptographicSignature.trustedTimeSource ?? 'timestamped'}${head.cryptographicSignature.rekorLogIndex ? ` · Rekor #${head.cryptographicSignature.rekorLogIndex}` : ''}`
          : head.failureReason ?? 'Sigstore Fulcio/DSSE/transparency log verification failed',
        durationMs: localMs,
      });
      onStep({
        id: 'ledger',
        title: 'Ledger & Merkle tree integrity',
        state: ledgerConsistent ? 'pass' : 'fail',
        summary: ledgerConsistent
          ? `Head #${head.headStatement?.predicate.headSeq ?? '?'} consistent · ${verifiedRecordCount} ${verifiedRecordCount === 1 ? 'record' : 'records'} match RFC 6962 Merkle root`
          : 'Ledger integrity check failed',
        durationMs: localMs,
      });
    },
    onHeadVerified(head, anchor) {
      if (headMs === 0) {
        headMs = Math.max(1, Math.round(performance.now() - tVerifyStart));
      }
      details.head = head;
      details.anchor = anchor;
    },
    ...(options?.fetch ? { fetch: options.fetch } : typeof fetch === 'function' ? { fetch } : {}),
  };

  const tVerifyStart = performance.now();
  let report: SnapshotVerificationReport;
  if (artifact.kind === 'snapshot') {
    report = await verifySnapshotBundle(artifact.raw, verifyOptions);
    if (artifact.loadWarnings && artifact.loadWarnings.length > 0) {
      const mergedWarnings = [...report.warnings];
      for (const warning of artifact.loadWarnings) {
        if (!mergedWarnings.includes(warning)) {
          mergedWarnings.push(warning);
        }
      }
      report = { ...report, warnings: mergedWarnings };
    }
  } else {
    const detailed = await verifySingleRecordExportDetailed(artifact.raw, verifyOptions);
    report = {
      verifiedAt: detailed.report.verifiedAt,
      claimScope: detailed.report.claimScope,
      overallGrade: detailed.report.overallGrade,
      ledger: {
        headStatus: detailed.report.ledger.headStatus,
        headSeq: detailed.report.ledger.headSeq,
        headAnchored: detailed.report.ledger.headAnchored,
        verifiedRecordCount: detailed.report.overallGrade === 'invalid' ? 0 : 1,
      },
      records: [detailed.report],
      warnings: detailed.report.warnings,
    };
  }
  const verifyMs = Math.max(1, Math.round(performance.now() - tVerifyStart));

  const allRecords: readonly RecordEnvelope[] =
    artifact.kind === 'snapshot' ? artifact.raw.records : [artifact.raw.record];
  const indexById = new Map<string, ProofIndexEntry>(
    artifact.kind === 'snapshot' ? artifact.raw.index.map((entry) => [entry.recordId, entry]) : [],
  );
  const recordMetaById: Record<string, RecordDisplayMeta> = {};
  for (const rec of allRecords) {
    recordMetaById[rec.recordId] = extractRecordMeta(rec, indexById.get(rec.recordId) ?? null);
  }

  const headResult = details.head ?? null;
  const recordsMerkleRoot = headResult?.headStatement?.predicate.recordsMerkleRoot ?? null;
  const steps = buildStepsFromReport({
    report,
    headResult,
    anchor: details.anchor,
    headDigest,
    recordsMerkleRoot,
    allRecords,
    timings: { headMs, verifyMs },
  });
  for (const step of steps) {
    onStep(step);
  }

  const firstRecord = allRecords[0] ?? null;
  const contributorLogin =
    artifact.kind === 'snapshot'
      ? artifact.raw.manifest.contributor.login
      : firstRecord?.statement?.predicate.contributor.loginAtCapture ?? 'unknown';
  const contributorUserId =
    artifact.kind === 'snapshot'
      ? artifact.raw.manifest.contributor.userId
      : firstRecord?.statement?.predicate.contributor.userId ??
        headResult?.headStatement?.predicate.contributorUserId ??
        null;

  return {
    artifact,
    engineMode: 'verifier-web',
    ...(details.anchor ? { headAnchor: details.anchor } : {}),
    trustedTime: headResult?.cryptographicSignature.trustedTime ?? null,
    report,
    headDigest,
    recordsMerkleRoot,
    contributorLogin,
    contributorUserId,
    manifest: artifact.kind === 'snapshot' ? artifact.raw.manifest : null,
    recordMetaById,
    steps,
  };
}
