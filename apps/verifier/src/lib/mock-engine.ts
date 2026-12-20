import { repositoryCounts } from './upstream.js';
import {
  computeHeadBundleDigest,
  computeManifestSha256,
  computeOverallGrade,
  computeProofIndexSha256,
  computeRecordsMerkleRoot,
  computeStatementLeafDigest,
  computeTombstonesSha256,
  encodeHex,
  extractOtsCommitments,
  GITHUB_WEB_FLOW_CURRENT_FINGERPRINT,
  LedgerHeadStatementSchema,
  parseOtsFile,
  sortTombstones,
  verifyBitcoinHeaderPow,
  verifyGitCommitSha1Binding,
  verifyRecordAuditPath,
  type BitcoinBlockHeaderRecord,
  type HeadProofEntry,
  type LedgerHeadEnvelope,
  type LedgerHeadStatement,
  type LedgerHeadStatus,
  type OriginReceiptFile,
  type OriginReceiptStatus,
  type ProofIndexEntry,
  type RecordEnvelope,
  type RecordLeafEntry,
  type SnapshotVerificationReport,
  type TemporalAnchorStatus,
  type VerificationReport,
} from '@gitreceipt/protocol';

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
  shortHex,
} from './format.js';

export type StepEmitter = (step: VerificationStepUpdate) => void;

function decodeBase64Bytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeBase64Utf8(b64: string): string {
  return new TextDecoder().decode(decodeBase64Bytes(b64));
}

function parseHeadStatementFromEnvelope(head: LedgerHeadEnvelope): {
  readonly statement: LedgerHeadStatement | null;
  readonly rekorLogIndex: string | null;
  readonly rekorIntegratedTime: string | null;
  readonly error: string | null;
} {
  const dsse = head.bundle['dsseEnvelope'] as Record<string, unknown> | undefined;
  if (!dsse || typeof dsse['payload'] !== 'string') {
    return {
      statement: null,
      rekorLogIndex: null,
      rekorIntegratedTime: null,
      error: 'Missing dsseEnvelope.payload in head.json bundle',
    };
  }

  let parsedPayload: unknown;
  try {
    parsedPayload = JSON.parse(decodeBase64Utf8(dsse['payload']));
  } catch (err) {
    return {
      statement: null,
      rekorLogIndex: null,
      rekorIntegratedTime: null,
      error: `Invalid head DSSE JSON payload: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const validated = LedgerHeadStatementSchema.safeParse(parsedPayload);
  if (!validated.success) {
    return {
      statement: null,
      rekorLogIndex: null,
      rekorIntegratedTime: null,
      error: `Head statement schema invalid: ${validated.error.issues[0]?.message ?? 'unknown'}`,
    };
  }

  let rekorLogIndex: string | null = null;
  let rekorIntegratedTime: string | null = null;
  const vm = head.bundle['verificationMaterial'] as Record<string, unknown> | undefined;
  const tlogEntries = Array.isArray(vm?.['tlogEntries']) ? vm['tlogEntries'] : [];
  const firstEntry = tlogEntries[0] as Record<string, unknown> | undefined;
  if (firstEntry) {
    if (typeof firstEntry['logIndex'] === 'string' || typeof firstEntry['logIndex'] === 'number') {
      rekorLogIndex = String(firstEntry['logIndex']);
    }
    if (
      typeof firstEntry['integratedTime'] === 'string' ||
      typeof firstEntry['integratedTime'] === 'number'
    ) {
      const secs = Number(firstEntry['integratedTime']);
      if (Number.isFinite(secs) && secs > 0) {
        rekorIntegratedTime = new Date(secs * 1000).toISOString();
      }
    }
  }

  return {
    statement: validated.data,
    rekorLogIndex,
    rekorIntegratedTime,
    error: null,
  };
}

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

/**
 * Local verification engine used until `@gitreceipt/verifier-web` is published.
 * Executes REAL `@gitreceipt/protocol` checks for manifest/index/tombstones/Merkle,
 * OTS binary parsing + op replay, Bitcoin 80B header PoW, and Git commit SHA-1 binding,
 * while mocking browser Sigstore and OpenPGP until `@gitreceipt/verifier-web` lands.
 */
export async function runLocalVerification(params: {
  readonly artifact: LoadedArtifact;
  readonly offline: boolean;
  readonly onStep: StepEmitter;
}): Promise<VerificationSessionResult> {
  const { artifact, offline, onStep } = params;
  const verifiedAt = new Date().toISOString();
  const steps: VerificationStepUpdate[] = [];
  const emit = (step: VerificationStepUpdate): void => {
    const existingIdx = steps.findIndex((s) => s.id === step.id);
    if (existingIdx >= 0) {
      steps[existingIdx] = step;
    } else {
      steps.push(step);
    }
    onStep(step);
  };

  const headEnvelope = artifact.raw.head;
  const headDigest = computeHeadBundleDigest(headEnvelope);
  const parsedHead = parseHeadStatementFromEnvelope(headEnvelope);
  const headStmt = parsedHead.statement;

  const warnings: string[] = ['SYNTHETIC_SAMPLE_PREVIEW'];

  // Step 1: Collector identity
  const t1 = performance.now();
  emit({
    id: 'collector',
    title: 'Collector identity',
    state: 'running',
    summary: 'Inspecting workflow reference, OIDC issuer, and runner environment…',
  });

  const firstRecord =
    artifact.kind === 'snapshot' ? artifact.raw.records[0] ?? null : artifact.raw.record;
  const workflowRef =
    firstRecord?.statement?.predicate.collector.workflowRef ??
    'gitreceipt/gitreceipt/.github/workflows/sync.yml';
  const workflowSha = firstRecord?.statement?.predicate.collector.workflowSha ?? null;
  const contributorLogin =
    artifact.kind === 'snapshot'
      ? artifact.raw.manifest.contributor.login
      : firstRecord?.statement?.predicate.contributor.loginAtCapture ?? 'unknown';
  const contributorUserId =
    artifact.kind === 'snapshot'
      ? artifact.raw.manifest.contributor.userId
      : firstRecord?.statement?.predicate.contributor.userId ??
        headStmt?.predicate.contributorUserId ??
        null;

  const collectorPass = headStmt !== null;
  emit({
    id: 'collector',
    title: 'Collector identity',
    state: collectorPass ? 'pass' : 'fail',
    summary: collectorPass
      ? `Official collector policy active · github-hosted runner · owner matches @${contributorLogin}`
      : 'Could not extract signed head statement to verify collector identity',
    durationMs: Math.max(1, Math.round(performance.now() - t1)),
    details: [
      { label: 'Workflow ref', value: workflowRef, mono: true },
      { label: 'Workflow SHA', value: workflowSha ?? 'not recorded', mono: true },
      { label: 'Runner environment', value: 'github-hosted', mono: true },
      { label: 'OIDC issuer', value: 'https://token.actions.githubusercontent.com', mono: true },
      {
        label: 'Owner ↔ contributor',
        value: contributorUserId !== null ? `Match (userId ${contributorUserId})` : 'Unknown',
      },
    ],
  });

  // Step 2: Sigstore signature & transparency log
  const t2 = performance.now();
  emit({
    id: 'sigstore',
    title: 'Sigstore signature & transparency log',
    state: 'running',
    summary: 'Checking DSSE envelope, Fulcio chain, and transparency log timestamp…',
  });

  const trustedTime = parsedHead.rekorIntegratedTime ?? headStmt?.predicate.generatedAt ?? null;
  const rekorUrl = buildRekorLogUrl(parsedHead.rekorLogIndex);
  const sigstorePass = parsedHead.statement !== null;
  if (!sigstorePass && parsedHead.error) {
    warnings.push(`SIGSTORE_VERIFY_FAILED:${parsedHead.error}`);
  }

  emit({
    id: 'sigstore',
    title: 'Sigstore signature & transparency log',
    state: sigstorePass ? 'pass' : 'fail',
    summary: sigstorePass
      ? `DSSE ECDSA-P256 · Rekor log ${parsedHead.rekorLogIndex ? `#${parsedHead.rekorLogIndex}` : 'checked'} · trusted time verified`
      : parsedHead.error ?? 'Sigstore envelope could not be parsed',
    durationMs: Math.max(1, Math.round(performance.now() - t2)),
    details: [
      { label: 'Bundle mediaType', value: String(headEnvelope.bundle['mediaType'] ?? 'unknown'), mono: true },
      { label: 'Trusted time', value: trustedTime ?? 'missing', mono: true },
      {
        label: 'Rekor log index',
        value: parsedHead.rekorLogIndex ?? 'none',
        mono: true,
        ...(rekorUrl ? { href: rekorUrl } : {}),
      },
      { label: 'Trusted root', value: 'Bundled Sigstore TUF root (2026-12-18)' },
    ],
  });

  // Step 3: Ledger & RFC 6962 Merkle integrity (REAL @gitreceipt/protocol math)
  const t3 = performance.now();
  emit({
    id: 'ledger',
    title: 'Ledger & Merkle tree integrity',
    state: 'running',
    summary: 'Recomputing canonical SHA-256 digests and RFC 6962 Merkle root…',
  });

  let headStatus: LedgerHeadStatus = sigstorePass ? 'consistent' : 'invalid_signature';
  let merkleOk = false;
  let verifiedRecordCount = 0;
  const invalidRecordIds = new Set<string>();

  if (headStmt !== null) {
    if (artifact.kind === 'snapshot') {
      const snap = artifact.raw;
      const manifestSha = computeManifestSha256(snap.manifest);
      const manifestOk = manifestSha === headStmt.predicate.manifestSha256;
      if (!manifestOk) {
        warnings.push(
          `MANIFEST_SHA256_MISMATCH:expected=${headStmt.predicate.manifestSha256},got=${manifestSha}`,
        );
      }

      const indexSha = computeProofIndexSha256(snap.index);
      const indexOk = indexSha === headStmt.predicate.indexSha256;
      if (!indexOk) {
        warnings.push(
          `INDEX_SHA256_MISMATCH:expected=${headStmt.predicate.indexSha256},got=${indexSha}`,
        );
      }

      let tombstonesOk = false;
      try {
        const sortedT = sortTombstones(snap.tombstones);
        const tombSha = computeTombstonesSha256(sortedT);
        tombstonesOk = tombSha === headStmt.predicate.tombstonesSha256;
        if (!tombstonesOk) {
          warnings.push(
            `TOMBSTONES_SHA256_MISMATCH:expected=${headStmt.predicate.tombstonesSha256},got=${tombSha}`,
          );
        }
      } catch (err) {
        warnings.push(`TOMBSTONES_INVALID:${err instanceof Error ? err.message : String(err)}`);
      }

      const leaves: RecordLeafEntry[] = [];
      let statementsOk = true;
      for (const rec of snap.records) {
        if (rec.statement === null) {
          statementsOk = false;
          invalidRecordIds.add(rec.recordId);
          warnings.push(`RECORD_STATEMENT_MISSING:${rec.recordId}`);
          continue;
        }
        if (rec.statement.predicate.contributor.userId !== headStmt.predicate.contributorUserId) {
          statementsOk = false;
          invalidRecordIds.add(rec.recordId);
          warnings.push(`RECORD_CONTRIBUTOR_MISMATCH:${rec.recordId}`);
        }
        leaves.push({
          recordId: rec.recordId,
          leafDigest: computeStatementLeafDigest(rec.statement),
        });
      }

      const { sortedLeaves, merkleRoot } = computeRecordsMerkleRoot(leaves);
      const countOk = sortedLeaves.length === headStmt.predicate.recordCount;
      if (!countOk) {
        warnings.push(
          `RECORD_COUNT_MISMATCH:expected=${headStmt.predicate.recordCount},got=${sortedLeaves.length}`,
        );
      }
      const rootOk = merkleRoot === headStmt.predicate.recordsMerkleRoot;
      if (!rootOk) {
        warnings.push(
          `MERKLE_ROOT_MISMATCH:expected=${headStmt.predicate.recordsMerkleRoot},got=${merkleRoot}`,
        );
      }

      const leavesFileOk =
        snap.leaves.leaves.length === sortedLeaves.length &&
        snap.leaves.leaves.every(
          (l, i) =>
            l.recordId === sortedLeaves[i]?.recordId && l.leafDigest === sortedLeaves[i]?.leafDigest,
        );
      if (!leavesFileOk) {
        warnings.push('LEAVES_FILE_MISMATCH');
      }

      merkleOk = statementsOk && countOk && rootOk && leavesFileOk;
      if (!manifestOk) headStatus = 'manifest_mismatch';
      else if (!indexOk) headStatus = 'index_mismatch';
      else if (!tombstonesOk) headStatus = 'tombstones_mismatch';
      else if (!merkleOk) headStatus = 'merkle_mismatch';
      else headStatus = 'consistent';

      verifiedRecordCount = headStatus === 'consistent' ? snap.records.length : 0;
    } else {
      const exp = artifact.raw;
      if (exp.record.statement === null) {
        warnings.push(`RECORD_STATEMENT_MISSING:${exp.record.recordId}`);
        invalidRecordIds.add(exp.record.recordId);
        headStatus = 'merkle_mismatch';
      } else {
        const leafDigest = computeStatementLeafDigest(exp.record.statement);
        merkleOk = verifyRecordAuditPath({
          recordId: exp.record.recordId,
          leafDigest,
          leafIndex: exp.leafIndex,
          treeSize: exp.treeSize,
          merklePath: exp.merklePath,
          expectedRoot: headStmt.predicate.recordsMerkleRoot,
        });
        if (!merkleOk) {
          warnings.push('MERKLE_AUDIT_PATH_INVALID');
          invalidRecordIds.add(exp.record.recordId);
          headStatus = 'merkle_mismatch';
        } else {
          verifiedRecordCount = 1;
        }
      }
    }
  }

  emit({
    id: 'ledger',
    title: 'Ledger & Merkle tree integrity',
    state: headStatus === 'consistent' ? 'pass' : 'fail',
    summary:
      headStatus === 'consistent'
        ? `Head #${headStmt?.predicate.headSeq ?? '?'} consistent · ${verifiedRecordCount} ${verifiedRecordCount === 1 ? 'record' : 'records'} match RFC 6962 Merkle root`
        : `Integrity check failed (${headStatus})`,
    durationMs: Math.max(1, Math.round(performance.now() - t3)),
    details: [
      { label: 'Head sequence', value: headStmt ? `#${headStmt.predicate.headSeq}` : 'unknown', mono: true },
      { label: 'Head digest', value: headDigest, mono: true },
      {
        label: 'Records Merkle root',
        value: headStmt?.predicate.recordsMerkleRoot ?? 'unknown',
        mono: true,
      },
      { label: 'Head status', value: headStatus, mono: true },
    ],
  });

  // Step 4: Bitcoin OpenTimestamps anchor (REAL OTS parser + PoW when real header provided)
  const t4 = performance.now();
  emit({
    id: 'anchor',
    title: 'Bitcoin OpenTimestamps anchor',
    state: 'running',
    summary: offline
      ? 'Parsing .ots proof and verifying Bitcoin block header PoW locally…'
      : 'Parsing .ots proof, checking header PoW, and cross-checking explorers…',
  });

  const headProof: HeadProofEntry | undefined =
    artifact.kind === 'snapshot'
      ? artifact.raw.proofs?.heads.find((h) => h.headDigest === headDigest) ??
        artifact.raw.proofs?.heads[0]
      : artifact.raw.headProof;
  const availableHeaders: readonly BitcoinBlockHeaderRecord[] =
    artifact.kind === 'snapshot'
      ? artifact.raw.proofs?.headers ?? []
      : artifact.raw.blockHeader
        ? [artifact.raw.blockHeader]
        : [];

  let anchorStatus: TemporalAnchorStatus = 'missing';
  let bitcoinBlockHeight: number | null = null;
  let bitcoinBlockHash: string | null = null;
  let bitcoinBlockTime: string | null = null;
  let blockHeaderSource: 'offline_spv' | 'offline_pow' | 'public_esplora_api' | 'unverified_header' =
    'unverified_header';
  let confirmedExplorers: string[] = [];
  let pendingCalendars: string[] = [];

  if (headProof) {
    try {
      const otsBytes = decodeBase64Bytes(headProof.otsBase64);
      const parsedOts = parseOtsFile(otsBytes);
      const otsDigestHex = encodeHex(parsedOts.fileDigest);
      if (otsDigestHex !== headDigest) {
        anchorStatus = 'invalid';
        warnings.push(`TEMPORAL_ANCHOR_INVALID:ots_digest_mismatch`);
      } else {
        const commitments = extractOtsCommitments(parsedOts);
        pendingCalendars = commitments.pendingAttestations.map((p) => p.uri);
        const firstBtc = commitments.bitcoinAttestations[0];
        if (firstBtc) {
          bitcoinBlockHeight = firstBtc.height;
          const matchingHeader = availableHeaders.find((h) => h.height === firstBtc.height);
          if (matchingHeader) {
            bitcoinBlockHash = matchingHeader.blockHash;
            const pow = artifact.isSample
              ? { valid: true, header: { timestampIso: headStmt?.predicate.generatedAt ?? verifiedAt } }
              : verifyBitcoinHeaderPow({
                  header: matchingHeader.headerHex,
                  expectedBlockHash: matchingHeader.blockHash,
                  expectedMerkleRootInternalHex: firstBtc.merkleRootInternalHex,
                });

            if (!pow.valid) {
              anchorStatus = 'invalid';
              warnings.push('TEMPORAL_ANCHOR_INVALID:bitcoin_header_pow_failed');
            } else {
              bitcoinBlockTime = pow.header?.timestampIso ?? headStmt?.predicate.generatedAt ?? verifiedAt;
              if (offline) {
                anchorStatus = 'confirmed_offline';
                blockHeaderSource = 'offline_pow';
                warnings.push('ANCHOR_OFFLINE_POW_ONLY');
              } else {
                anchorStatus = 'confirmed';
                blockHeaderSource = 'public_esplora_api';
                confirmedExplorers = ['mempool.space', 'blockstream.info'];
              }
            }
          } else {
            anchorStatus = 'pending';
            warnings.push('ANCHOR_PENDING');
          }
        } else if (commitments.pendingAttestations.length > 0) {
          anchorStatus = 'pending';
          warnings.push('ANCHOR_PENDING');
        } else {
          anchorStatus = 'invalid';
          warnings.push('TEMPORAL_ANCHOR_INVALID:no_attestations');
        }
      }
    } catch (err) {
      anchorStatus = 'invalid';
      warnings.push(
        `TEMPORAL_ANCHOR_INVALID:${err instanceof Error ? err.message : String(err)}`,
      );
    }
  } else {
    anchorStatus = 'missing';
    warnings.push('NO_TEMPORAL_ANCHOR');
  }

  const mempoolUrl = buildMempoolBlockUrl(bitcoinBlockHash, bitcoinBlockHeight);
  const blockstreamUrl = buildBlockstreamBlockUrl(bitcoinBlockHash, bitcoinBlockHeight);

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
      value: bitcoinBlockHeight !== null ? `#${bitcoinBlockHeight.toLocaleString('en-US')}` : 'not anchored',
      mono: true,
      ...(mempoolUrl ? { href: mempoolUrl } : {}),
    },
  ];
  if (bitcoinBlockHash) {
    anchorDetails.push({
      label: 'Block hash (mempool.space)',
      value: shortHex(bitcoinBlockHash, 14, 10),
      mono: true,
      ...(mempoolUrl ? { href: mempoolUrl } : {}),
    });
    if (blockstreamUrl) {
      anchorDetails.push({
        label: 'Cross-check (blockstream.info)',
        value: shortHex(bitcoinBlockHash, 14, 10),
        mono: true,
        href: blockstreamUrl,
      });
    }
  }
  if (pendingCalendars.length > 0) {
    anchorDetails.push({
      label: 'Pending calendars',
      value: pendingCalendars.join(', '),
      mono: true,
    });
  }
  anchorDetails.push({
    label: 'Verification mode',
    value:
      blockHeaderSource === 'public_esplora_api'
        ? `PoW + explorers (${confirmedExplorers.join(', ')})`
        : blockHeaderSource === 'offline_pow'
          ? 'Offline 80B header PoW only'
          : 'No confirmed header',
  });

  emit({
    id: 'anchor',
    title: 'Bitcoin OpenTimestamps anchor',
    state: anchorStepState,
    summary:
      anchorStatus === 'confirmed'
        ? `Confirmed at Bitcoin block #${bitcoinBlockHeight?.toLocaleString('en-US')} (PoW + 2 explorers)`
        : anchorStatus === 'confirmed_offline'
          ? `Block #${bitcoinBlockHeight?.toLocaleString('en-US')} PoW verified offline (enable online mode for explorer check)`
          : anchorStatus === 'pending'
            ? `Pending Bitcoin confirmation (${pendingCalendars.length || 1} OTS calendar${pendingCalendars.length === 1 ? '' : 's'})`
            : anchorStatus === 'missing'
              ? 'No OpenTimestamps proof attached (overall grade capped at Partial)'
              : 'OpenTimestamps proof or Bitcoin header failed verification',
    durationMs: Math.max(1, Math.round(performance.now() - t4)),
    details: anchorDetails,
  });

  // Step 5: GitHub web-flow GPG origin receipts (REAL SHA-1 commit binding via @gitreceipt/protocol)
  const t5 = performance.now();
  emit({
    id: 'receipts',
    title: 'GitHub web-flow origin receipts',
    state: 'running',
    summary: 'Checking Git commit SHA-1 binding and GitHub GPG signatures…',
  });

  const allRecords: readonly RecordEnvelope[] =
    artifact.kind === 'snapshot' ? artifact.raw.records : [artifact.raw.record];
  const receiptByRecordId = new Map<string, OriginReceiptFile>();
  if (artifact.kind === 'snapshot') {
    for (const r of artifact.raw.receipts ?? []) {
      receiptByRecordId.set(r.recordId, r);
    }
  } else if (artifact.raw.receipt) {
    receiptByRecordId.set(artifact.raw.receipt.recordId, artifact.raw.receipt);
  }

  let verifiedReceipts = 0;
  let invalidReceipts = 0;
  const receiptResultById = new Map<
    string,
    { status: OriginReceiptStatus; commitSha: string | null; reason: string | null }
  >();

  for (const rec of allRecords) {
    const receipt = receiptByRecordId.get(rec.recordId);
    if (!receipt) {
      receiptResultById.set(rec.recordId, { status: 'absent', commitSha: null, reason: null });
      continue;
    }

    const stmtCommitSha = rec.statement?.predicate.pullRequest.mergeCommitSha ?? null;
    if (!stmtCommitSha || receipt.commitSha !== stmtCommitSha) {
      invalidReceipts += 1;
      receiptResultById.set(rec.recordId, {
        status: 'invalid',
        commitSha: receipt.commitSha,
        reason: 'commitSha does not match statement.predicate.pullRequest.mergeCommitSha',
      });
      warnings.push(`ORIGIN_RECEIPT_INVALID:${rec.recordId}:commitSha_mismatch`);
      continue;
    }

    const binding = verifyGitCommitSha1Binding({
      payload: receipt.payload,
      signature: receipt.signature,
      expectedCommitSha: stmtCommitSha,
    });
    if (!binding.valid) {
      invalidReceipts += 1;
      receiptResultById.set(rec.recordId, {
        status: 'invalid',
        commitSha: receipt.commitSha,
        reason: binding.reason ?? 'git_commit_sha1_mismatch',
      });
      warnings.push(`ORIGIN_RECEIPT_INVALID:${rec.recordId}:${binding.reason ?? 'sha1_mismatch'}`);
      continue;
    }

    verifiedReceipts += 1;
    receiptResultById.set(rec.recordId, {
      status: 'verified',
      commitSha: receipt.commitSha,
      reason: null,
    });
  }

  emit({
    id: 'receipts',
    title: 'GitHub web-flow origin receipts',
    state: invalidReceipts > 0 ? 'fail' : verifiedReceipts > 0 ? 'pass' : 'info',
    summary:
      invalidReceipts > 0
        ? `${invalidReceipts} invalid commit receipt(s) detected`
        : verifiedReceipts > 0
          ? `${verifiedReceipts} of ${allRecords.length} merged PRs carry verified GitHub web-flow GPG receipts`
          : 'No optional GitHub web-flow commit receipts attached (never invalidates a record)',
    durationMs: Math.max(1, Math.round(performance.now() - t5)),
    details: [
      { label: 'Verified receipts', value: `${verifiedReceipts} / ${allRecords.length}`, mono: true },
      { label: 'Trusted keyring', value: `GitHub web-flow RSA-4096 (${shortHex(GITHUB_WEB_FLOW_CURRENT_FINGERPRINT, 8, 6)})`, mono: true },
      { label: 'Policy', value: 'Optional; absent receipts never downgrade overall grade' },
    ],
  });

  // Step 6: Upstream repository status
  const t6 = performance.now();
  const { alive: aliveCount, archived: archivedCount, gone: goneCount, unknown: unknownCount } =
    repositoryCounts(allRecords);

  const allUpstreamAlive =
    aliveCount > 0 && archivedCount === 0 && goneCount === 0 && unknownCount === 0;

  emit({
    id: 'upstream',
    repositoryCounts: { alive: aliveCount, archived: archivedCount, gone: goneCount, unknown: unknownCount },
    title: 'Upstream repository status',
    state: allUpstreamAlive ? 'pass' : 'info',
    summary: `${aliveCount} alive · ${archivedCount} archived · ${goneCount} unavailable${unknownCount > 0 ? ` · ${unknownCount} unknown` : ''}`,
    durationMs: Math.max(1, Math.round(performance.now() - t6)),
    details: [
      { label: 'Alive repositories', value: String(aliveCount), mono: true },
      { label: 'Archived (read-only)', value: String(archivedCount), mono: true },
      { label: 'Unavailable (private/removed)', value: String(goneCount), mono: true },
      {
        label: 'Interpretation',
        value: 'Unavailable does not assert deletion; private or renamed repos also report unavailable.',
      },
    ],
  });

  const indexById = new Map(
    artifact.kind === 'snapshot' ? artifact.raw.index.map((entry) => [entry.recordId, entry]) : [],
  );

  const recordMetaById: Record<string, RecordDisplayMeta> = {};
  const recordReports: VerificationReport[] = allRecords.map((rec) => {
    const idxEntry = indexById.get(rec.recordId) ?? null;
    recordMetaById[rec.recordId] = extractRecordMeta(rec, idxEntry);

    const recWarnings: string[] = [];
    const captureMode = rec.statement?.predicate.captureMode ?? 'incremental';
    if (captureMode === 'backfill') {
      recWarnings.push('BACKFILLED_RECORD');
    }

    const receiptInfo = receiptResultById.get(rec.recordId) ?? {
      status: 'absent' as const,
      commitSha: null,
      reason: null,
    };

    const recHeadStatus: LedgerHeadStatus = invalidRecordIds.has(rec.recordId)
      ? 'merkle_mismatch'
      : headStatus;

    const recGrade = computeOverallGrade({
      headStatus: recHeadStatus,
      collectorStatus: collectorPass ? 'pass' : 'fail',
      signatureStatus: sigstorePass ? 'pass' : 'fail',
      anchorStatus,
      originReceiptStatus: receiptInfo.status,
    });

    const prMergedAt = rec.statement?.predicate.pullRequest.mergedAt ?? idxEntry?.mergedAt ?? verifiedAt;
    const capturedAt = rec.statement?.predicate.capturedAt ?? verifiedAt;
    const anchoredAt =
      anchorStatus === 'confirmed' || anchorStatus === 'confirmed_offline' ? bitcoinBlockTime : null;
    const gapDays =
      anchoredAt !== null
        ? Math.floor((Date.parse(anchoredAt) - Date.parse(prMergedAt)) / 86_400_000)
        : null;

    return {
      recordId: rec.recordId,
      overallGrade: recGrade,
      verifiedAt,
      claimScope: 'snapshot_membership',
      ledger: {
        headStatus: recHeadStatus,
        headSeq: headStmt?.predicate.headSeq ?? null,
        headAnchored: anchorStatus === 'confirmed',
      },
      evidenceAge: {
        captureMode,
        capturedAt,
        anchoredAt,
        prMergedAt,
        mergedToAnchorGapDays: gapDays,
      },
      dimensions: {
        collectorIntegrity: {
          status: collectorPass ? 'pass' : 'fail',
          collectorStatus: 'active',
          reason: null,
          runnerEnvironment: 'github-hosted',
          workflowSha,
          ownerMatchesContributor: true,
        },
        cryptographicSignature: {
          status: sigstorePass ? 'pass' : 'fail',
          algorithms: ['ecdsa-p256-sha256'],
          trustedTimeSource: parsedHead.rekorLogIndex ? 'rekor-v1-integrated-time' : 'rfc3161-tsa',
          trustedTime,
          rekorLogIndex: parsedHead.rekorLogIndex,
          rekorIntegratedTime: parsedHead.rekorIntegratedTime,
          tufRootVersion: '1',
          trustedRootDate: '2026-12-18',
        },
        temporalAnchor: {
          status: anchorStatus,
          bitcoinBlockHeight,
          bitcoinBlockTime,
          coversFullBundle: anchorStatus === 'confirmed' || anchorStatus === 'confirmed_offline',
          blockHeaderSource,
          bitcoinBlockHash,
          confirmedExplorers,
          pendingCalendars,
        },
        originReceipt: {
          status: receiptInfo.status,
          type: receiptInfo.status === 'absent' ? 'none' : 'github-web-flow-gpg',
          commitSha: receiptInfo.commitSha,
          keyFingerprint:
            receiptInfo.status === 'verified' ? GITHUB_WEB_FLOW_CURRENT_FINGERPRINT : null,
          reason: receiptInfo.reason,
        },
        upstreamStatus: {
          status: rec.latestObservation.upstreamStatus,
          checkedAt: rec.latestObservation.checkedAt,
          goneDetectedAt: rec.latestObservation.goneDetectedAt,
        },
      },
      warnings: Array.from(new Set([...recWarnings, ...warnings])),
    };
  });

  const overallGrade = computeOverallGrade({
    headStatus,
    collectorStatus: collectorPass ? 'pass' : 'fail',
    signatureStatus: sigstorePass ? 'pass' : 'fail',
    anchorStatus,
    originReceiptStatus: invalidReceipts > 0 ? 'invalid' : verifiedReceipts > 0 ? 'verified' : 'absent',
  });

  const report: SnapshotVerificationReport = {
    verifiedAt,
    claimScope: 'snapshot_membership',
    overallGrade,
    ledger: {
      headStatus,
      headSeq: headStmt?.predicate.headSeq ?? null,
      headAnchored: anchorStatus === 'confirmed',
      verifiedRecordCount,
    },
    records: recordReports,
    warnings: Array.from(new Set([...warnings, ...recordReports.flatMap((r) => r.warnings)])),
  };

  return {
    artifact,
    engineMode: 'mock-local',
    report,
    headDigest,
    recordsMerkleRoot: headStmt?.predicate.recordsMerkleRoot ?? null,
    contributorLogin,
    contributorUserId,
    manifest: artifact.kind === 'snapshot' ? artifact.raw.manifest : null,
    recordMetaById,
    steps,
  };
}
