import {
  computeStatementLeafDigest,
  generateRecordAuditPath,
  largestPowerOfTwoLessThan,
  verifyRecordAuditPath,
  type RecordEnvelope,
  type RecordLeafEntry,
} from '@gitreceipt/protocol';

export interface MerkleStepVisual {
  readonly level: number;
  readonly side: 'left' | 'right';
  readonly siblingHash: string;
}

export interface RecordMerkleTrace {
  readonly recordId: string;
  readonly leafDigest: string;
  readonly leafIndex: number;
  readonly treeSize: number;
  readonly expectedRoot: string;
  readonly verified: boolean;
  readonly steps: readonly MerkleStepVisual[];
}

/**
 * Determines whether each sibling hash in an RFC 6962 audit path sits on the
 * left or right side of the running hash, matching packages/protocol/src/merkle.ts.
 */
export function computeAuditPathSides(leafIndex: number, treeSize: number): readonly ('left' | 'right')[] {
  if (treeSize <= 1 || leafIndex < 0 || leafIndex >= treeSize) {
    return [];
  }

  const sides: ('left' | 'right')[] = [];
  const walk = (idx: number, size: number): void => {
    if (size <= 1) return;
    const k = largestPowerOfTwoLessThan(size);
    if (idx < k) {
      walk(idx, k);
      sides.push('right');
    } else {
      walk(idx - k, size - k);
      sides.push('left');
    }
  };

  walk(leafIndex, treeSize);
  return sides;
}

export function buildSnapshotRecordMerkleTrace(params: {
  readonly records: readonly RecordEnvelope[];
  readonly targetRecordId: string;
  readonly expectedRoot: string;
}): RecordMerkleTrace | null {
  const leafEntries: RecordLeafEntry[] = [];
  for (const rec of params.records) {
    if (rec.statement === null) continue;
    leafEntries.push({
      recordId: rec.recordId,
      leafDigest: computeStatementLeafDigest(rec.statement),
    });
  }

  if (leafEntries.length === 0) return null;

  try {
    const proof = generateRecordAuditPath(leafEntries, params.targetRecordId);
    const verified = verifyRecordAuditPath({
      recordId: proof.recordId,
      leafDigest: proof.leafDigest,
      leafIndex: proof.leafIndex,
      treeSize: proof.treeSize,
      merklePath: proof.merklePath,
      expectedRoot: params.expectedRoot,
    });
    const sides = computeAuditPathSides(proof.leafIndex, proof.treeSize);
    const steps: MerkleStepVisual[] = proof.merklePath.map((hash, i) => ({
      level: i + 1,
      side: sides[i] ?? 'right',
      siblingHash: hash,
    }));

    return {
      recordId: proof.recordId,
      leafDigest: proof.leafDigest,
      leafIndex: proof.leafIndex,
      treeSize: proof.treeSize,
      expectedRoot: params.expectedRoot,
      verified,
      steps,
    };
  } catch {
    return null;
  }
}

export function buildSingleRecordMerkleTrace(params: {
  readonly record: RecordEnvelope;
  readonly leafIndex: number;
  readonly treeSize: number;
  readonly merklePath: readonly string[];
  readonly expectedRoot: string;
}): RecordMerkleTrace | null {
  if (params.record.statement === null) return null;
  const leafDigest = computeStatementLeafDigest(params.record.statement);
  const verified = verifyRecordAuditPath({
    recordId: params.record.recordId,
    leafDigest,
    leafIndex: params.leafIndex,
    treeSize: params.treeSize,
    merklePath: params.merklePath,
    expectedRoot: params.expectedRoot,
  });
  const sides = computeAuditPathSides(params.leafIndex, params.treeSize);
  const steps: MerkleStepVisual[] = params.merklePath.map((hash, i) => ({
    level: i + 1,
    side: sides[i] ?? 'right',
    siblingHash: hash,
  }));

  return {
    recordId: params.record.recordId,
    leafDigest,
    leafIndex: params.leafIndex,
    treeSize: params.treeSize,
    expectedRoot: params.expectedRoot,
    verified,
    steps,
  };
}
