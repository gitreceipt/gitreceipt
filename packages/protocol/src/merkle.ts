/**
 * RFC 6962 §2.1 Merkle Tree Hash (MTH) & Audit Path (PATH) primitives.
 *
 * Domain separation:
 * - Empty tree: MTH([]) = SHA-256("")
 * - Leaf:       MTH([d]) = SHA-256(0x00 || d)
 * - Interior:   MTH(D[n]) = SHA-256(0x01 || MTH(D[0:k]) || MTH(D[k:n])),
 *               where k is the largest power of two strictly less than n.
 *
 * Record leaf binding (IMPLEMENTATION_PLAN §2.1):
 * - leafDigest = lowercase_hex(SHA-256(UTF8(JCS(statement))))
 * - d          = UTF8(JCS({ leafDigest, recordId }))
 * - leaves sorted by ASCII/UTF-16 code-unit order on `recordId`.
 */

import { canonicalizeToBytes, compareCodeUnits } from './canonicalize.js';
import { computeCanonicalSha256, decodeHexStrict, encodeHex, sha256Bytes } from './hash.js';

export interface RecordLeafEntry {
  readonly recordId: string;
  readonly leafDigest: string;
}

export interface RecordsMerkleResult {
  readonly sortedLeaves: readonly RecordLeafEntry[];
  readonly merkleRoot: string;
}

export interface RecordAuditProof {
  readonly recordId: string;
  readonly leafDigest: string;
  readonly leafIndex: number;
  readonly treeSize: number;
  readonly merklePath: readonly string[];
  readonly merkleRoot: string;
}

const LEAF_PREFIX = 0x00;
const NODE_PREFIX = 0x01;
const SHA256_BYTES = 32;

export const EMPTY_MERKLE_ROOT_BYTES = sha256Bytes(new Uint8Array(0));
export const EMPTY_MERKLE_ROOT_HEX = encodeHex(EMPTY_MERKLE_ROOT_BYTES);

export function hashMerkleLeaf(leafData: Uint8Array): Uint8Array {
  const buf = new Uint8Array(1 + leafData.length);
  buf[0] = LEAF_PREFIX;
  buf.set(leafData, 1);
  return sha256Bytes(buf);
}

export function hashMerkleNode(left: Uint8Array, right: Uint8Array): Uint8Array {
  const buf = new Uint8Array(1 + left.length + right.length);
  buf[0] = NODE_PREFIX;
  buf.set(left, 1);
  buf.set(right, 1 + left.length);
  return sha256Bytes(buf);
}

/**
 * Returns the largest power of two strictly less than `n` (for integer `n >= 2`).
 */
export function largestPowerOfTwoLessThan(n: number): number {
  if (!Number.isInteger(n) || n < 2) {
    throw new Error(`largestPowerOfTwoLessThan requires integer >= 2, got ${n}`);
  }
  let k = 1;
  while (k * 2 < n) {
    k *= 2;
  }
  return k;
}

function mthRange(leaves: readonly Uint8Array[], start: number, end: number): Uint8Array {
  const len = end - start;
  if (len === 0) {
    return EMPTY_MERKLE_ROOT_BYTES;
  }
  if (len === 1) {
    const leaf = leaves[start];
    if (leaf === undefined) {
      throw new Error(`Missing leaf at index ${start}`);
    }
    return hashMerkleLeaf(leaf);
  }
  const k = largestPowerOfTwoLessThan(len);
  const left = mthRange(leaves, start, start + k);
  const right = mthRange(leaves, start + k, end);
  return hashMerkleNode(left, right);
}

export function computeMerkleRootBytes(leaves: readonly Uint8Array[]): Uint8Array {
  return mthRange(leaves, 0, leaves.length);
}

export function computeMerkleRootHex(leaves: readonly Uint8Array[]): string {
  return encodeHex(computeMerkleRootBytes(leaves));
}

function auditPathRange(
  leaves: readonly Uint8Array[],
  start: number,
  end: number,
  indexInSlice: number,
  out: string[],
): void {
  const len = end - start;
  if (len <= 1) {
    return;
  }
  const k = largestPowerOfTwoLessThan(len);
  if (indexInSlice < k) {
    auditPathRange(leaves, start, start + k, indexInSlice, out);
    out.push(encodeHex(mthRange(leaves, start + k, end)));
  } else {
    auditPathRange(leaves, start + k, end, indexInSlice - k, out);
    out.push(encodeHex(mthRange(leaves, start, start + k)));
  }
}

/**
 * Generate RFC 6962 §2.1.1 bottom-up audit path for `leafIndex` in `leaves`.
 */
export function generateMerkleAuditPath(
  leaves: readonly Uint8Array[],
  leafIndex: number,
): string[] {
  if (!Number.isInteger(leafIndex) || leafIndex < 0 || leafIndex >= leaves.length) {
    throw new Error(
      `leafIndex ${leafIndex} out of bounds for tree size ${leaves.length}`,
    );
  }
  const path: string[] = [];
  auditPathRange(leaves, 0, leaves.length, leafIndex, path);
  return path;
}

function evaluateAuditPath(
  leafHash: Uint8Array,
  index: number,
  size: number,
  siblings: readonly Uint8Array[],
  siblingCount: number,
): Uint8Array | null {
  if (size === 1) {
    if (index !== 0 || siblingCount !== 0) {
      return null;
    }
    return leafHash;
  }
  if (siblingCount < 1) {
    return null;
  }
  const sibling = siblings[siblingCount - 1];
  if (sibling === undefined) {
    return null;
  }
  const k = largestPowerOfTwoLessThan(size);
  if (index < k) {
    const left = evaluateAuditPath(leafHash, index, k, siblings, siblingCount - 1);
    return left === null ? null : hashMerkleNode(left, sibling);
  }
  const right = evaluateAuditPath(leafHash, index - k, size - k, siblings, siblingCount - 1);
  return right === null ? null : hashMerkleNode(sibling, right);
}

/**
 * Verify an RFC 6962 §2.1.1 Merkle inclusion proof.
 */
export function verifyMerkleAuditPath(params: {
  readonly leafData: Uint8Array;
  readonly leafIndex: number;
  readonly treeSize: number;
  readonly merklePath: readonly string[];
  readonly expectedRoot: string;
}): boolean {
  const { leafData, leafIndex, treeSize, merklePath, expectedRoot } = params;
  if (
    !Number.isInteger(treeSize) ||
    treeSize < 1 ||
    !Number.isInteger(leafIndex) ||
    leafIndex < 0 ||
    leafIndex >= treeSize
  ) {
    return false;
  }

  let siblings: Uint8Array[];
  try {
    // Validate expectedRoot format up front too.
    decodeHexStrict(expectedRoot, SHA256_BYTES);
    siblings = merklePath.map((hex) => decodeHexStrict(hex, SHA256_BYTES));
  } catch {
    return false;
  }

  const computed = evaluateAuditPath(
    hashMerkleLeaf(leafData),
    leafIndex,
    treeSize,
    siblings,
    siblings.length,
  );
  if (computed === null) {
    return false;
  }
  return encodeHex(computed) === expectedRoot;
}

export function computeStatementLeafDigest(statement: unknown): string {
  return computeCanonicalSha256(statement);
}

export function encodeRecordMerkleLeaf(entry: RecordLeafEntry): Uint8Array {
  decodeHexStrict(entry.leafDigest, SHA256_BYTES);
  return canonicalizeToBytes({
    leafDigest: entry.leafDigest,
    recordId: entry.recordId,
  });
}

export function sortRecordLeaves(entries: readonly RecordLeafEntry[]): RecordLeafEntry[] {
  const sorted = [...entries].sort((a, b) => compareCodeUnits(a.recordId, b.recordId));
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    if (prev !== undefined && curr !== undefined && prev.recordId === curr.recordId) {
      throw new Error(`Duplicate recordId in Merkle leaves: "${curr.recordId}"`);
    }
  }
  return sorted;
}

export function computeRecordsMerkleRoot(
  entries: readonly RecordLeafEntry[],
): RecordsMerkleResult {
  const sortedLeaves = sortRecordLeaves(entries);
  const encodedLeaves = sortedLeaves.map((entry) => encodeRecordMerkleLeaf(entry));
  return {
    sortedLeaves,
    merkleRoot: computeMerkleRootHex(encodedLeaves),
  };
}

export function generateRecordAuditPath(
  entries: readonly RecordLeafEntry[],
  recordId: string,
): RecordAuditProof {
  const sortedLeaves = sortRecordLeaves(entries);
  const leafIndex = sortedLeaves.findIndex((entry) => entry.recordId === recordId);
  if (leafIndex === -1) {
    throw new Error(`Record "${recordId}" not found in Merkle leaves`);
  }
  const target = sortedLeaves[leafIndex];
  if (target === undefined) {
    throw new Error(`Record "${recordId}" missing at index ${leafIndex}`);
  }
  const encodedLeaves = sortedLeaves.map((entry) => encodeRecordMerkleLeaf(entry));
  return {
    recordId: target.recordId,
    leafDigest: target.leafDigest,
    leafIndex,
    treeSize: encodedLeaves.length,
    merklePath: generateMerkleAuditPath(encodedLeaves, leafIndex),
    merkleRoot: computeMerkleRootHex(encodedLeaves),
  };
}

export function verifyRecordAuditPath(params: {
  readonly recordId: string;
  readonly leafDigest: string;
  readonly leafIndex: number;
  readonly treeSize: number;
  readonly merklePath: readonly string[];
  readonly expectedRoot: string;
}): boolean {
  let leafData: Uint8Array;
  try {
    leafData = encodeRecordMerkleLeaf({
      recordId: params.recordId,
      leafDigest: params.leafDigest,
    });
  } catch {
    return false;
  }
  return verifyMerkleAuditPath({
    leafData,
    leafIndex: params.leafIndex,
    treeSize: params.treeSize,
    merklePath: params.merklePath,
    expectedRoot: params.expectedRoot,
  });
}
