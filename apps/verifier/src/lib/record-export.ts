import {
  computeStatementLeafDigest,
  generateRecordAuditPath,
  SCHEMA_URIS,
  SingleRecordExportSchema,
  type SingleRecordExport,
} from '@gitreceipt/protocol';

import type { VerificationReport, VerificationSessionResult } from '../types/verifier-contract.js';

export function canExportRecord(
  session: VerificationSessionResult,
  record: VerificationReport,
): boolean {
  return (
    session.engineMode === 'verifier-web' &&
    session.artifact.kind === 'snapshot' &&
    !session.artifact.isSample &&
    session.report.overallGrade !== 'invalid' &&
    session.report.ledger.headStatus === 'consistent' &&
    record.overallGrade !== 'invalid' &&
    session.recordsMerkleRoot !== null &&
    session.headDigest !== null
  );
}

/** Build the same self-contained proof as the CLI, using only the verified session. */
export function buildRecordExport(
  session: VerificationSessionResult,
  recordId: string,
  now = new Date(),
): SingleRecordExport | null {
  const { artifact, report } = session;
  const result = report.records.find((entry) => entry.recordId === recordId);
  if (artifact.kind !== 'snapshot' || !result || !canExportRecord(session, result)) return null;

  const snapshot = artifact.raw;
  const record = snapshot.records.find((entry) => entry.recordId === recordId);
  if (!record?.statement) return null;

  // The worker already verified the full leaf set. Bind the selected statement
  // and path to that snapshot again, regardless of the current UI filters.
  const proof = generateRecordAuditPath(snapshot.leaves.leaves, recordId);
  if (
    proof.leafDigest !== computeStatementLeafDigest(record.statement) ||
    proof.merkleRoot !== session.recordsMerkleRoot ||
    proof.treeSize !== report.ledger.verifiedRecordCount
  ) {
    return null;
  }

  const { temporalAnchor: anchor, originReceipt } = result.dimensions;
  const headProof = snapshot.proofs?.heads.find(
    (entry) => entry.headSeq === report.ledger.headSeq && entry.headDigest === session.headDigest,
  );
  // A snapshot can carry several historical headers. Use the block actually
  // checked by the verifier, even when the optional height hint is stale.
  const blockHeader = snapshot.proofs?.headers.find(
    (header) =>
      header.height === anchor.bitcoinBlockHeight && header.blockHash === anchor.bitcoinBlockHash,
  );
  const receipt = snapshot.receipts?.find((entry) => entry.recordId === recordId);

  // Never silently add or drop evidence relative to the verification report.
  const expectsProof = anchor.status !== 'missing';
  const expectsHeader = anchor.status === 'confirmed' || anchor.status === 'confirmed_offline';
  const expectsReceipt = originReceipt.status === 'verified';
  if (
    expectsProof !== Boolean(headProof) ||
    expectsHeader !== Boolean(blockHeader) ||
    expectsReceipt !== Boolean(receipt)
  ) {
    return null;
  }

  return SingleRecordExportSchema.parse({
    schema: headProof || receipt ? SCHEMA_URIS.singleRecordExportV02 : SCHEMA_URIS.singleRecordExport,
    format: 'single-record',
    exportedAt: now.toISOString(),
    head: snapshot.head,
    record,
    leafIndex: proof.leafIndex,
    treeSize: proof.treeSize,
    merklePath: proof.merklePath,
    ...(headProof
      ? {
          headProof: {
            ...headProof,
            status: blockHeader ? 'confirmed' : 'pending',
            bitcoinBlockHeight: anchor.bitcoinBlockHeight,
          },
        }
      : {}),
    ...(blockHeader ? { blockHeader } : {}),
    ...(receipt ? { receipt } : {}),
  });
}
