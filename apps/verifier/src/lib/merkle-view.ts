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

// UI snapshots are immutable. Cache only presentation data for the lifetime of
// this records array. Exports and verification still recompute independently.
const snapshotViews = new WeakMap<readonly RecordEnvelope[], {
  root: string;
  leaves: RecordLeafEntry[];
  traces: Map<string, RecordMerkleTrace>;
}>();

export function buildSnapshotRecordMerkleTrace(params: {
  readonly records: readonly RecordEnvelope[];
  readonly targetRecordId: string;
  readonly expectedRoot: string;
}): RecordMerkleTrace | null {
  let view = snapshotViews.get(params.records);
  if (!view || view.root !== params.expectedRoot) {
    const leaves: RecordLeafEntry[] = [];
    for (const rec of params.records) {
      if (!rec.statement) continue;
      leaves.push({ recordId: rec.recordId, leafDigest: computeStatementLeafDigest(rec.statement) });
    }
    view = { root: params.expectedRoot, leaves, traces: new Map() };
    snapshotViews.set(params.records, view);
  }
  const cached = view.traces.get(params.targetRecordId);
  if (cached) return cached;
  const leafEntries = view.leaves;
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

    const trace = {
      recordId: proof.recordId,
      leafDigest: proof.leafDigest,
      leafIndex: proof.leafIndex,
      treeSize: proof.treeSize,
      expectedRoot: params.expectedRoot,
      verified,
      steps,
    };
    view.traces.set(params.targetRecordId, trace);
    return trace;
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
