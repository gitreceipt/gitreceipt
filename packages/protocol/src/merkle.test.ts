import { describe, expect, it } from 'vitest';

import { canonicalizeToBytes } from './canonicalize.js';
import { encodeHex, sha256Bytes, sha256Hex } from './hash.js';
import {
  EMPTY_MERKLE_ROOT_HEX,
  computeMerkleRootHex,
  computeRecordsMerkleRoot,
  computeStatementLeafDigest,
  encodeRecordMerkleLeaf,
  generateMerkleAuditPath,
  generateRecordAuditPath,
  hashMerkleLeaf,
  hashMerkleNode,
  largestPowerOfTwoLessThan,
  sortRecordLeaves,
  verifyMerkleAuditPath,
  verifyRecordAuditPath,
  type RecordLeafEntry,
} from './merkle.js';

function makeLeaves(count: number): Uint8Array[] {
  return Array.from({ length: count }, (_, i) => new TextEncoder().encode(`leaf-${i}`));
}

function makeRecordEntries(count: number): RecordLeafEntry[] {
  return Array.from({ length: count }, (_, i) => ({
    recordId: `PR_kwDO_${String(count - i).padStart(3, '0')}`,
    leafDigest: computeStatementLeafDigest({ seq: i, kind: 'pr' }),
  }));
}

describe('RFC 6962 §2.1 Merkle tree primitives', () => {
  describe('MTH base cases and domain separation', () => {
    it('computes empty tree root MTH([]) = SHA-256("")', () => {
      const expectedEmpty = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
      expect(EMPTY_MERKLE_ROOT_HEX).toBe(expectedEmpty);
      expect(computeMerkleRootHex([])).toBe(expectedEmpty);
      expect(computeRecordsMerkleRoot([])).toEqual({
        sortedLeaves: [],
        merkleRoot: expectedEmpty,
      });
    });

    it('computes 1-leaf tree with 0x00 domain separation prefix', () => {
      const d0 = new Uint8Array([0x61, 0x62, 0x63]); // "abc"
      const expected = encodeHex(sha256Bytes(new Uint8Array([0x00, 0x61, 0x62, 0x63])));
      expect(computeMerkleRootHex([d0])).toBe(expected);
      expect(computeMerkleRootHex([d0])).not.toBe(sha256Hex(d0));
    });

    it('computes 2-leaf and 3-leaf trees per RFC 6962 §2.1 split k = largest power of 2 < n', () => {
      const [d0, d1, d2] = makeLeaves(3) as [Uint8Array, Uint8Array, Uint8Array];
      const l0 = hashMerkleLeaf(d0);
      const l1 = hashMerkleLeaf(d1);
      const l2 = hashMerkleLeaf(d2);

      const mth2 = hashMerkleNode(l0, l1);
      expect(computeMerkleRootHex([d0, d1])).toBe(encodeHex(mth2));

      // For n=3, k=2: MTH(D[0:3]) = SHA256(0x01 || MTH(D[0:2]) || MTH(D[2:3]))
      const mth3 = hashMerkleNode(mth2, l2);
      expect(computeMerkleRootHex([d0, d1, d2])).toBe(encodeHex(mth3));

      // Prevent second-preimage collision between leaf and interior node
      const forgedLeaf = new Uint8Array(1 + l0.length + l1.length);
      forgedLeaf[0] = 0x01;
      forgedLeaf.set(l0, 1);
      forgedLeaf.set(l1, 1 + l0.length);
      expect(computeMerkleRootHex([forgedLeaf])).not.toBe(encodeHex(mth2));
    });

    it('computes largestPowerOfTwoLessThan accurately and rejects n < 2', () => {
      expect(largestPowerOfTwoLessThan(2)).toBe(1);
      expect(largestPowerOfTwoLessThan(3)).toBe(2);
      expect(largestPowerOfTwoLessThan(4)).toBe(2);
      expect(largestPowerOfTwoLessThan(5)).toBe(4);
      expect(largestPowerOfTwoLessThan(7)).toBe(4);
      expect(largestPowerOfTwoLessThan(8)).toBe(4);
      expect(largestPowerOfTwoLessThan(9)).toBe(8);
      expect(largestPowerOfTwoLessThan(13)).toBe(8);
      expect(() => largestPowerOfTwoLessThan(1)).toThrow();
      expect(() => largestPowerOfTwoLessThan(0)).toThrow();
      expect(() => largestPowerOfTwoLessThan(2.5)).toThrow();
    });
  });

  describe('audit path generation and verification across tree sizes', () => {
    const treeSizes = [1, 2, 3, 4, 5, 7, 8, 13];

    for (const size of treeSizes) {
      it(`generates and verifies valid audit paths for every leaf in a ${size}-leaf tree`, () => {
        const leaves = makeLeaves(size);
        const root = computeMerkleRootHex(leaves);

        for (let i = 0; i < size; i += 1) {
          const path = generateMerkleAuditPath(leaves, i);
          if (size === 1) {
            expect(path).toEqual([]);
          } else {
            expect(path.length).toBeGreaterThan(0);
          }

          expect(
            verifyMerkleAuditPath({
              leafData: leaves[i]!,
              leafIndex: i,
              treeSize: size,
              merklePath: path,
              expectedRoot: root,
            }),
          ).toBe(true);
        }
      });
    }

    it('rejects out-of-bounds leafIndex on path generation', () => {
      const leaves = makeLeaves(3);
      expect(() => generateMerkleAuditPath([], 0)).toThrow();
      expect(() => generateMerkleAuditPath(leaves, -1)).toThrow();
      expect(() => generateMerkleAuditPath(leaves, 3)).toThrow();
      expect(() => generateMerkleAuditPath(leaves, 1.5)).toThrow();
    });

    it('rejects tampered leaf, sibling, index, treeSize, path length, and malformed hex', () => {
      const leaves = makeLeaves(7);
      const root = computeMerkleRootHex(leaves);
      const leafIndex = 4;
      const path = generateMerkleAuditPath(leaves, leafIndex);

      // Tampered leaf payload
      expect(
        verifyMerkleAuditPath({
          leafData: new TextEncoder().encode('leaf-4-tampered'),
          leafIndex,
          treeSize: 7,
          merklePath: path,
          expectedRoot: root,
        }),
      ).toBe(false);

      // Tampered sibling
      const badSiblingPath = [...path];
      badSiblingPath[0] = '0'.repeat(64);
      expect(
        verifyMerkleAuditPath({
          leafData: leaves[leafIndex]!,
          leafIndex,
          treeSize: 7,
          merklePath: badSiblingPath,
          expectedRoot: root,
        }),
      ).toBe(false);

      // Wrong leafIndex
      expect(
        verifyMerkleAuditPath({
          leafData: leaves[leafIndex]!,
          leafIndex: 3,
          treeSize: 7,
          merklePath: path,
          expectedRoot: root,
        }),
      ).toBe(false);

      // Wrong treeSize (changes path topology/length for leaf 4 when claiming size 6,
      // and for leaf 6 when claiming size 8)
      expect(
        verifyMerkleAuditPath({
          leafData: leaves[leafIndex]!,
          leafIndex,
          treeSize: 6,
          merklePath: path,
          expectedRoot: root,
        }),
      ).toBe(false);
      const leaf6Path = generateMerkleAuditPath(leaves, 6);
      expect(
        verifyMerkleAuditPath({
          leafData: leaves[6]!,
          leafIndex: 6,
          treeSize: 8,
          merklePath: leaf6Path,
          expectedRoot: root,
        }),
      ).toBe(false);

      // Truncated path
      expect(
        verifyMerkleAuditPath({
          leafData: leaves[leafIndex]!,
          leafIndex,
          treeSize: 7,
          merklePath: path.slice(0, -1),
          expectedRoot: root,
        }),
      ).toBe(false);

      // Extra sibling appended
      expect(
        verifyMerkleAuditPath({
          leafData: leaves[leafIndex]!,
          leafIndex,
          treeSize: 7,
          merklePath: [...path, 'f'.repeat(64)],
          expectedRoot: root,
        }),
      ).toBe(false);

      // Extra sibling on 1-leaf tree
      const singleLeaves = makeLeaves(1);
      const singleRoot = computeMerkleRootHex(singleLeaves);
      expect(
        verifyMerkleAuditPath({
          leafData: singleLeaves[0]!,
          leafIndex: 0,
          treeSize: 1,
          merklePath: ['a'.repeat(64)],
          expectedRoot: singleRoot,
        }),
      ).toBe(false);

      // Invalid bounds / uppercase or malformed root/sibling hex
      expect(
        verifyMerkleAuditPath({
          leafData: leaves[leafIndex]!,
          leafIndex: -1,
          treeSize: 7,
          merklePath: path,
          expectedRoot: root,
        }),
      ).toBe(false);
      expect(
        verifyMerkleAuditPath({
          leafData: leaves[leafIndex]!,
          leafIndex: 0,
          treeSize: 0,
          merklePath: [],
          expectedRoot: EMPTY_MERKLE_ROOT_HEX,
        }),
      ).toBe(false);
      expect(
        verifyMerkleAuditPath({
          leafData: leaves[leafIndex]!,
          leafIndex,
          treeSize: 7,
          merklePath: path,
          expectedRoot: root.toUpperCase(),
        }),
      ).toBe(false);
    });
  });

  describe('record leaf binding, sorting, swap-attack defense, and duplicate rejection', () => {
    it('binds recordId and leafDigest via RFC 8785 JCS leaf encoding', () => {
      const digest = 'a'.repeat(64);
      const encoded = encodeRecordMerkleLeaf({ recordId: 'PR_123', leafDigest: digest });
      expect(encoded).toEqual(canonicalizeToBytes({ leafDigest: digest, recordId: 'PR_123' }));
      expect(new TextDecoder().decode(encoded)).toBe(
        `{"leafDigest":"${digest}","recordId":"PR_123"}`,
      );
    });

    it('sorts record leaves by UTF-16 code-unit order and builds identical roots regardless of input order', () => {
      const d1 = '1'.repeat(64);
      const d2 = '2'.repeat(64);
      const d3 = '3'.repeat(64);
      const entriesA: RecordLeafEntry[] = [
        { recordId: 'a_rec', leafDigest: d1 },
        { recordId: 'B_rec', leafDigest: d2 },
        { recordId: '_rec', leafDigest: d3 },
      ];
      const entriesB: RecordLeafEntry[] = [entriesA[2]!, entriesA[0]!, entriesA[1]!];

      const resA = computeRecordsMerkleRoot(entriesA);
      const resB = computeRecordsMerkleRoot(entriesB);
      expect(resA.sortedLeaves.map((e) => e.recordId)).toEqual(['B_rec', '_rec', 'a_rec']);
      expect(resA.merkleRoot).toBe(resB.merkleRoot);
    });

    it('generates and verifies record audit proofs and rejects recordId swap attacks', () => {
      const entries = makeRecordEntries(13);
      const { sortedLeaves, merkleRoot } = computeRecordsMerkleRoot(entries);

      for (const leaf of sortedLeaves) {
        const proof = generateRecordAuditPath(entries, leaf.recordId);
        expect(proof.merkleRoot).toBe(merkleRoot);
        expect(proof.treeSize).toBe(13);
        expect(
          verifyRecordAuditPath({
            recordId: proof.recordId,
            leafDigest: proof.leafDigest,
            leafIndex: proof.leafIndex,
            treeSize: proof.treeSize,
            merklePath: proof.merklePath,
            expectedRoot: proof.merkleRoot,
          }),
        ).toBe(true);
      }

      // Swap attack: present leaf[0]'s digest under leaf[1]'s recordId (or vice versa)
      const proof0 = generateRecordAuditPath(entries, sortedLeaves[0]!.recordId);
      expect(
        verifyRecordAuditPath({
          recordId: sortedLeaves[1]!.recordId,
          leafDigest: proof0.leafDigest,
          leafIndex: proof0.leafIndex,
          treeSize: proof0.treeSize,
          merklePath: proof0.merklePath,
          expectedRoot: proof0.merkleRoot,
        }),
      ).toBe(false);

      // Invalid leafDigest hex format returns false cleanly (no uncaught throw)
      expect(
        verifyRecordAuditPath({
          recordId: proof0.recordId,
          leafDigest: 'NOT-HEX',
          leafIndex: proof0.leafIndex,
          treeSize: proof0.treeSize,
          merklePath: proof0.merklePath,
          expectedRoot: proof0.merkleRoot,
        }),
      ).toBe(false);
    });

    it('rejects duplicate recordIds and missing recordId lookups', () => {
      const dupes: RecordLeafEntry[] = [
        { recordId: 'PR_dup', leafDigest: 'a'.repeat(64) },
        { recordId: 'PR_other', leafDigest: 'b'.repeat(64) },
        { recordId: 'PR_dup', leafDigest: 'c'.repeat(64) },
      ];
      expect(() => sortRecordLeaves(dupes)).toThrow(/Duplicate recordId/);
      expect(() => computeRecordsMerkleRoot(dupes)).toThrow(/Duplicate recordId/);
      expect(() => generateRecordAuditPath(dupes, 'PR_dup')).toThrow(/Duplicate recordId/);

      const valid = makeRecordEntries(3);
      expect(() => generateRecordAuditPath(valid, 'PR_nonexistent')).toThrow(/not found/);
    });
  });
});
