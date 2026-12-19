import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { verifyBitcoinHeaderPow } from './bitcoin.js';
import { encodeHex, sha256Bytes } from './hash.js';
import { computeHeadBundleDigest } from './ledger-head.js';
import {
  OTS_HEADER_MAGIC,
  OTS_MAX_DEPTH,
  OTS_MAX_NODES,
  OtsParseError,
  applyOtsOp,
  createDetachedOtsFile,
  evaluateOtsTimestamp,
  extractOtsCommitments,
  mergeOtsTimestamps,
  parseOtsFile,
  parseOtsTimestamp,
  serializeOtsFile,
  serializeOtsTimestamp,
  upgradeOtsFileWithCalendarResponse,
  type OtsTimestampNode,
} from './ots.js';
import type { BitcoinBlockHeaderRecord, LedgerHeadEnvelope } from './schemas/ledger.js';

const CONFORMANCE_DIR = resolve(import.meta.dirname, '../../../fixtures/conformance');

function readFixtureBytes(relPath: string): Uint8Array {
  return new Uint8Array(readFileSync(resolve(CONFORMANCE_DIR, relPath)));
}

function readFixtureJson<T>(relPath: string): T {
  return JSON.parse(readFileSync(resolve(CONFORMANCE_DIR, relPath), 'utf8')) as T;
}

describe('OpenTimestamps v1 binary parser, serializer, and op-replay', () => {
  describe('real-world conformance vectors', () => {
    it('parses, roundtrips byte-for-byte, and verifies official hello-world.txt.ots against Bitcoin block 358391', () => {
      const msgBytes = readFixtureBytes('ots/hello-world.txt');
      const otsBytes = readFixtureBytes('ots/hello-world.txt.ots');
      const headerRec = readFixtureJson<BitcoinBlockHeaderRecord>('ots/bitcoin-header-358391.json');

      const parsed = parseOtsFile(otsBytes);
      expect(parsed.version).toBe(1);
      expect(parsed.fileHashOp).toBe('sha256');
      expect(encodeHex(parsed.fileDigest)).toBe(encodeHex(sha256Bytes(msgBytes)));

      // Exact byte-for-byte re-serialization roundtrip
      expect(serializeOtsFile(parsed)).toEqual(otsBytes);

      const commitments = extractOtsCommitments(parsed);
      expect(commitments.pendingAttestations).toHaveLength(0);
      expect(commitments.bitcoinAttestations).toHaveLength(1);
      const btc = commitments.bitcoinAttestations[0]!;
      expect(btc.height).toBe(358391);
      expect(btc.height).toBe(headerRec.height);

      const pow = verifyBitcoinHeaderPow({
        header: headerRec.headerHex,
        expectedBlockHash: headerRec.blockHash,
        expectedMerkleRootInternalHex: btc.merkleRootInternalHex,
      });
      expect(pow.valid).toBe(true);
      expect(pow.header?.merkleRootDisplayHex).toBe(btc.merkleRootDisplayHex);
    });

    it('parses and roundtrips live sandbox-head-1-pending.ots matching sandbox headDigest', () => {
      const head = readFixtureJson<LedgerHeadEnvelope>('sandbox-ledger/ledger/head.json');
      const expectedDigest = computeHeadBundleDigest(head);
      const otsBytes = readFixtureBytes('ots/sandbox-head-1-pending.ots');

      const parsed = parseOtsFile(otsBytes);
      expect(encodeHex(parsed.fileDigest)).toBe(expectedDigest);
      expect(serializeOtsFile(parsed)).toEqual(otsBytes);

      const commitments = extractOtsCommitments(parsed);
      expect(commitments.bitcoinAttestations).toHaveLength(0);
      expect(commitments.pendingAttestations).toHaveLength(1);
      expect(commitments.pendingAttestations[0]?.uri).toBe(
        'https://alice.btc.calendar.opentimestamps.org',
      );
      expect(commitments.pendingAttestations[0]?.commitmentHex).toMatch(/^[0-9a-f]+$/);
    });

    it('parses multi-calendar forked proofs (incomplete.txt.ots & two-calendars.txt.ots) losslessly', () => {
      const incBytes = readFixtureBytes('ots/incomplete.txt.ots');
      const incParsed = parseOtsFile(incBytes);
      expect(serializeOtsFile(incParsed)).toEqual(incBytes);
      expect(extractOtsCommitments(incParsed).pendingAttestations).toHaveLength(1);

      const twoBytes = readFixtureBytes('ots/two-calendars.txt.ots');
      const twoParsed = parseOtsFile(twoBytes);
      expect(serializeOtsFile(twoParsed)).toEqual(twoBytes);
      const twoCommitments = extractOtsCommitments(twoParsed);
      expect(twoCommitments.pendingAttestations).toHaveLength(2);
      expect(twoCommitments.pendingAttestations.map((p) => p.uri).sort()).toEqual([
        'https://alice.btc.calendar.opentimestamps.org',
        'https://bob.btc.calendar.opentimestamps.org',
      ]);
    });
  });

  describe('operations, unknown attestations, merge, and calendar upgrade', () => {
    it('applies all 7 OTS operations deterministically', () => {
      const abc = new TextEncoder().encode('abc');
      expect(encodeHex(applyOtsOp({ type: 'sha256' }, abc))).toBe(
        'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
      );
      expect(encodeHex(applyOtsOp({ type: 'sha1' }, abc))).toBe(
        'a9993e364706816aba3e25717850c26c9cd0d89d',
      );
      expect(encodeHex(applyOtsOp({ type: 'ripemd160' }, abc))).toBe(
        '8eb208f7e05d987a9b044a8e98c6b087f15a0bfc',
      );
      expect(applyOtsOp({ type: 'reverse' }, new Uint8Array([1, 2, 3]))).toEqual(
        new Uint8Array([3, 2, 1]),
      );
      expect(new TextDecoder().decode(applyOtsOp({ type: 'hexlify' }, new Uint8Array([0x0a, 0xff])))).toBe(
        '0aff',
      );
      expect(
        applyOtsOp({ type: 'append', arg: new Uint8Array([4, 5]) }, new Uint8Array([1, 2, 3])),
      ).toEqual(new Uint8Array([1, 2, 3, 4, 5]));
      expect(
        applyOtsOp({ type: 'prepend', arg: new Uint8Array([4, 5]) }, new Uint8Array([1, 2, 3])),
      ).toEqual(new Uint8Array([4, 5, 1, 2, 3]));
    });

    it('preserves unknown attestation tags across serialize/parse roundtrip', () => {
      const digest = sha256Bytes('unknown-test');
      const node: OtsTimestampNode = {
        attestations: [
          {
            type: 'unknown',
            tagHex: '1122334455667788',
            payload: new Uint8Array([0xde, 0xad, 0xbe, 0xef]),
          },
        ],
        ops: [],
      };
      const file = createDetachedOtsFile(digest, node);
      const serialized = serializeOtsFile(file);
      const reparsed = parseOtsFile(serialized);
      const extracted = extractOtsCommitments(reparsed);
      expect(extracted.unknownAttestations).toEqual([
        {
          tagHex: '1122334455667788',
          commitmentHex: encodeHex(digest),
        },
      ]);
    });

    it('merges calendar responses and upgrades pending branch to Bitcoin attestation cleanly', () => {
      const digest = sha256Bytes('merge-upgrade-test');
      const calA: OtsTimestampNode = {
        attestations: [],
        ops: [
          {
            op: { type: 'append', arg: new Uint8Array([0x01, 0x02]) },
            next: {
              attestations: [{ type: 'pending', uri: 'https://a.pool.opentimestamps.org' }],
              ops: [],
            },
          },
        ],
      };
      const calB: OtsTimestampNode = {
        attestations: [],
        ops: [
          {
            op: { type: 'append', arg: new Uint8Array([0x03, 0x04]) },
            next: {
              attestations: [{ type: 'pending', uri: 'https://b.pool.opentimestamps.org' }],
              ops: [],
            },
          },
        ],
      };

      const merged = mergeOtsTimestamps([calA, calB, calA]); // duplicate calA deduplicated
      const pendingFile = createDetachedOtsFile(digest, merged);
      const pendingExtracted = extractOtsCommitments(pendingFile);
      expect(pendingExtracted.pendingAttestations).toHaveLength(2);
      expect(pendingExtracted.bitcoinAttestations).toHaveLength(0);

      // Simulate calendar A returning an upgraded timestamp branch ending in Bitcoin height 900000
      const targetPending = pendingExtracted.pendingAttestations.find(
        (p) => p.uri === 'https://a.pool.opentimestamps.org',
      )!;
      const calendarUpgradeNode: OtsTimestampNode = {
        attestations: [],
        ops: [
          {
            op: { type: 'sha256' },
            next: {
              attestations: [{ type: 'bitcoin', height: 900_000 }],
              ops: [],
            },
          },
        ],
      };
      const calendarUpgradeBytes = serializeOtsTimestamp(calendarUpgradeNode);

      // Non-matching commitment hex does not upgrade
      const noOp = upgradeOtsFileWithCalendarResponse(
        pendingFile,
        '00'.repeat(32),
        calendarUpgradeBytes,
      );
      expect(noOp.upgraded).toBe(false);

      // Matching commitment upgrades cleanly and survives binary roundtrip
      const upgraded = upgradeOtsFileWithCalendarResponse(
        pendingFile,
        targetPending.commitmentHex,
        calendarUpgradeBytes,
      );
      expect(upgraded.upgraded).toBe(true);

      const roundtripped = parseOtsFile(serializeOtsFile(upgraded.file));
      const finalCommitments = extractOtsCommitments(roundtripped);
      expect(finalCommitments.bitcoinAttestations).toHaveLength(1);
      expect(finalCommitments.bitcoinAttestations[0]?.height).toBe(900_000);
      expect(finalCommitments.pendingAttestations).toHaveLength(2);
    });
  });

  describe('adversarial and DoS boundary rejections', () => {
    it('rejects bad magic header, unsupported version, unsupported op tags, and truncated streams', () => {
      expect(() => parseOtsFile(new Uint8Array(0))).toThrow(OtsParseError);
      expect(() => parseOtsFile(new Uint8Array(31))).toThrow(OtsParseError);

      const badVersion = new Uint8Array([...OTS_HEADER_MAGIC, 0x02, 0x08, ...new Uint8Array(32)]);
      expect(() => parseOtsFile(badVersion)).toThrow(/version/i);

      const badHashOp = new Uint8Array([...OTS_HEADER_MAGIC, 0x01, 0x67, ...new Uint8Array(32)]);
      expect(() => parseOtsFile(badHashOp)).toThrow(/Unsupported OTS file hash op/);

      const badOpTag = new Uint8Array([
        ...OTS_HEADER_MAGIC,
        0x01,
        0x08,
        ...new Uint8Array(32),
        0xaa,
      ]);
      expect(() => parseOtsFile(badOpTag)).toThrow(/Unsupported OTS operation tag/);

      const nestedFork = new Uint8Array([0xff, 0xff, 0x08]);
      expect(() => parseOtsTimestamp(nestedFork)).toThrow(/nested fork/i);
    });

    it('rejects trailing garbage bytes in .ots file, timestamp stream, and attestation payloads', () => {
      const hwBytes = readFixtureBytes('ots/hello-world.txt.ots');
      const withGarbage = new Uint8Array(hwBytes.length + 1);
      withGarbage.set(hwBytes, 0);
      withGarbage[hwBytes.length] = 0x00;
      expect(() => parseOtsFile(withGarbage)).toThrow(/Trailing garbage/);

      // Valid timestamp + 1 trailing byte
      const tsBytes = serializeOtsTimestamp({
        attestations: [{ type: 'bitcoin', height: 100 }],
        ops: [],
      });
      expect(() => parseOtsTimestamp(new Uint8Array([...tsBytes, 0x01]))).toThrow(
        /Trailing garbage/,
      );

      // Bitcoin attestation with trailing byte inside its varbytes payload
      const badBtcPayload = new Uint8Array([
        0x00,
        0x05, 0x88, 0x96, 0x0d, 0x73, 0xd7, 0x19, 0x01,
        0x02, // payload len 2
        0x01, // height = 1
        0x99, // trailing garbage inside payload!
      ]);
      expect(() => parseOtsTimestamp(badBtcPayload)).toThrow(/Trailing garbage/);
    });

    it('rejects non-canonical overlong varuints and varuint overflows', () => {
      // Overlong version varuint: 0x81 0x00 encodes 1 non-canonically
      const overlongVersion = new Uint8Array([
        ...OTS_HEADER_MAGIC,
        0x81,
        0x00,
        0x08,
        ...new Uint8Array(32),
      ]);
      expect(() => parseOtsFile(overlongVersion)).toThrow(/overlong/i);

      // Overflowing varuint in Bitcoin height (9 continuation bytes)
      const overflowHeight = new Uint8Array([
        0x00,
        0x05, 0x88, 0x96, 0x0d, 0x73, 0xd7, 0x19, 0x01,
        0x09,
        0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x01,
      ]);
      expect(() => parseOtsTimestamp(overflowHeight)).toThrow(/safe integer/i);
    });

    it('enforces max depth, max nodes, and hexlify/append memory-amplification bounds', () => {
      // Depth > OTS_MAX_DEPTH (257 chained sha256 ops)
      const deepOps = new Uint8Array(OTS_MAX_DEPTH + 2 + 11);
      deepOps.fill(0x08, 0, OTS_MAX_DEPTH + 1);
      deepOps.set(
        [0x00, 0x05, 0x88, 0x96, 0x0d, 0x73, 0xd7, 0x19, 0x01, 0x01, 0x01],
        OTS_MAX_DEPTH + 1,
      );
      expect(() => parseOtsTimestamp(deepOps)).toThrow(/max depth/i);

      // Node count > OTS_MAX_NODES (4097 forked Bitcoin attestations)
      const singleAtt = new Uint8Array([
        0x00, 0x05, 0x88, 0x96, 0x0d, 0x73, 0xd7, 0x19, 0x01, 0x01, 0x01,
      ]);
      const branchCount = OTS_MAX_NODES + 2;
      const hugeFork = new Uint8Array((singleAtt.length + 1) * branchCount - 1);
      let off = 0;
      for (let i = 0; i < branchCount; i += 1) {
        if (i < branchCount - 1) {
          hugeFork[off++] = 0xff;
        }
        hugeFork.set(singleAtt, off);
        off += singleAtt.length;
      }
      expect(() => parseOtsTimestamp(hugeFork)).toThrow(/max nodes/i);

      // Hexlify doubling bomb: 32 -> 64 -> 128 -> 256 -> 512 -> 1024 -> 2048 -> 4096 -> 8192 (> 4096)
      let hexlifyBomb: OtsTimestampNode = {
        attestations: [{ type: 'pending', uri: 'https://example.com' }],
        ops: [],
      };
      for (let i = 0; i < 8; i += 1) {
        hexlifyBomb = { attestations: [], ops: [{ op: { type: 'hexlify' }, next: hexlifyBomb }] };
      }
      expect(() => evaluateOtsTimestamp(new Uint8Array(32), hexlifyBomb)).toThrow(/4096 bytes/);
    });

    it('rejects malformed PendingAttestation URIs and non-32-byte Bitcoin commitments', () => {
      // Pending URI with newline/space injection
      const badUriBytes = new TextEncoder().encode('https://evil.com/\nX-Header: bad');
      const badPending = new Uint8Array([
        0x00,
        0x83, 0xdf, 0xe3, 0x0d, 0x2e, 0xf9, 0x0c, 0x8e,
        badUriBytes.length + 1,
        badUriBytes.length,
        ...badUriBytes,
      ]);
      expect(() => parseOtsTimestamp(badPending)).toThrow(/disallowed characters/);

      // Bitcoin attestation reached via SHA-1 (20 bytes != 32 bytes)
      const sha1BtcFile = createDetachedOtsFile(sha256Bytes('short-btc'), {
        attestations: [],
        ops: [
          {
            op: { type: 'sha1' },
            next: { attestations: [{ type: 'bitcoin', height: 500_000 }], ops: [] },
          },
        ],
      });
      expect(() => extractOtsCommitments(sha1BtcFile)).toThrow(/must be 32 bytes/);

      // Oversized fileDigest at depth 0 rejected by evaluateOtsTimestamp
      expect(() =>
        evaluateOtsTimestamp(new Uint8Array(4097), {
          attestations: [{ type: 'pending', uri: 'https://example.com' }],
          ops: [],
        }),
      ).toThrow(/4096 bytes/);

      // Oversized unknown attestation payload rejected by serializeOtsTimestamp
      expect(() =>
        serializeOtsTimestamp({
          attestations: [
            {
              type: 'unknown',
              tagHex: '1122334455667788',
              payload: new Uint8Array(8193),
            },
          ],
          ops: [],
        }),
      ).toThrow(/8192 bytes/);
    });

    it('rejects OTS merge and calendar upgrade DoS bound bypasses (disjoint nodes and combined depth)', () => {
      // Disjoint trees each ~3000 nodes (<4096) whose merge exceeds OTS_MAX_NODES (4096)
      const makeForkNode = (prefixByte: number, leafCount: number): OtsTimestampNode => ({
        attestations: [],
        ops: [
          {
            op: { type: 'append', arg: new Uint8Array([prefixByte]) },
            next: {
              attestations: Array.from({ length: leafCount }, (_, i) => ({
                type: 'bitcoin' as const,
                height: 100_000 + i,
              })),
              ops: [],
            },
          },
        ],
      });
      const treeA = makeForkNode(0x01, 2_500);
      const treeB = makeForkNode(0x02, 2_500);
      expect(() => mergeOtsTimestamps([treeA, treeB])).toThrow(/max nodes/i);

      // Calendar upgrade whose combined depth (150 existing + 150 calendar = 300 > OTS_MAX_DEPTH=256) must fail
      const makeChain = (len: number, leaf: OtsTimestampNode): OtsTimestampNode => {
        let cur = leaf;
        for (let i = 0; i < len; i += 1) {
          cur = { attestations: [], ops: [{ op: { type: 'sha256' }, next: cur }] };
        }
        return cur;
      };
      const digest = sha256Bytes('deep-upgrade');
      const pendingTree = makeChain(150, {
        attestations: [{ type: 'pending', uri: 'https://a.pool.opentimestamps.org' }],
        ops: [],
      });
      const pendingFile = createDetachedOtsFile(digest, pendingTree);
      const pendingCommitment = extractOtsCommitments(pendingFile).pendingAttestations[0]!.commitmentHex;

      const calUpgradeBytes = serializeOtsTimestamp(
        makeChain(150, { attestations: [{ type: 'bitcoin', height: 900_000 }], ops: [] }),
      );
      expect(() =>
        upgradeOtsFileWithCalendarResponse(pendingFile, pendingCommitment, calUpgradeBytes),
      ).toThrow(/max depth/i);

      // Multiple matching pending branches multiplying node count beyond OTS_MAX_NODES
      const multiPendingRoot: OtsTimestampNode = {
        attestations: [],
        ops: [
          {
            op: { type: 'reverse' },
            next: {
              attestations: [],
              ops: [
                {
                  op: { type: 'reverse' },
                  next: {
                    attestations: [{ type: 'pending', uri: 'https://a.pool.opentimestamps.org' }],
                    ops: [],
                  },
                },
              ],
            },
          },
          {
            op: { type: 'append', arg: new Uint8Array([0x01]) },
            next: {
              attestations: [{ type: 'pending', uri: 'https://b.pool.opentimestamps.org' }],
              ops: [],
            },
          },
        ],
      };
      // Build a tree with 3 distinct branches that all collapse to the exact same digest via sha256/reverse tricks
      const digest2 = sha256Bytes('multi-node-bomb');
      const d2Hex = encodeHex(digest2);
      const multiMatchTree: OtsTimestampNode = {
        attestations: [{ type: 'pending', uri: 'https://a.pool.opentimestamps.org' }],
        ops: [
          {
            op: { type: 'reverse' },
            next: {
              attestations: [],
              ops: [
                {
                  op: { type: 'reverse' },
                  next: {
                    attestations: [{ type: 'pending', uri: 'https://b.pool.opentimestamps.org' }],
                    ops: [],
                  },
                },
              ],
            },
          },
        ],
      };
      void multiPendingRoot;
      const multiFile = createDetachedOtsFile(digest2, multiMatchTree);
      const bigCalBytes = serializeOtsTimestamp({
        attestations: Array.from({ length: 2_500 }, (_, i) => ({
          type: 'bitcoin' as const,
          height: 500_000 + i,
        })),
        ops: [],
      });
      expect(() =>
        upgradeOtsFileWithCalendarResponse(multiFile, d2Hex, bigCalBytes),
      ).toThrow(/max nodes/i);
    });
  });
});
