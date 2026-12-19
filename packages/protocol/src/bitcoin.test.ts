import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  BITCOIN_MAX_TARGET,
  decodeCompactBitsTarget,
  doubleSha256Bytes,
  parseBitcoinBlockHeader,
  reverseBytes,
  verifyBitcoinHeaderPow,
} from './bitcoin.js';
import { decodeHexStrict, encodeHex } from './hash.js';
import type { BitcoinBlockHeaderRecord } from './schemas/ledger.js';

const CONFORMANCE_DIR = resolve(import.meta.dirname, '../../../fixtures/conformance');

// Real Bitcoin mainnet Genesis Block (#0) 80-byte raw header
const GENESIS_HEADER_HEX =
  '01000000' + // version 1
  '0000000000000000000000000000000000000000000000000000000000000000' + // prevBlockHash
  '3ba3edfd7a7b12b27ac72c3e67768f617fc81bc3888a51323a9fb8aa4b1e5e4a' + // merkleRoot (internal LE)
  '29ab5f49' + // timestamp 1231006505 (2009-01-03T18:15:05.000Z)
  'ffff001d' + // nBits 0x1d00ffff
  '1dac2b7c'; // nonce 2083236893

const GENESIS_BLOCK_HASH =
  '000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f';
const GENESIS_MERKLE_DISPLAY =
  '4a5e1e4baab89f3a32518a88c31bc87f618f76673e2cc77ab2127b7afdeda33b';
const GENESIS_MERKLE_INTERNAL =
  '3ba3edfd7a7b12b27ac72c3e67768f617fc81bc3888a51323a9fb8aa4b1e5e4a';

describe('Bitcoin 80-byte block header parser and PoW verification', () => {
  it('parses and verifies Bitcoin Genesis Block (#0) header and PoW', () => {
    const parsed = parseBitcoinBlockHeader(GENESIS_HEADER_HEX);
    expect(parsed.version).toBe(1);
    expect(parsed.timestamp).toBe(1231006505);
    expect(parsed.timestampIso).toBe('2009-01-03T18:15:05.000Z');
    expect(parsed.bits).toBe(0x1d00ffff);
    expect(parsed.nonce).toBe(2083236893);
    expect(parsed.blockHashDisplayHex).toBe(GENESIS_BLOCK_HASH);
    expect(parsed.merkleRootDisplayHex).toBe(GENESIS_MERKLE_DISPLAY);
    expect(parsed.merkleRootInternalHex).toBe(GENESIS_MERKLE_INTERNAL);
    expect(encodeHex(reverseBytes(doubleSha256Bytes(decodeHexStrict(GENESIS_HEADER_HEX))))).toBe(
      GENESIS_BLOCK_HASH,
    );

    const pow = verifyBitcoinHeaderPow({
      header: GENESIS_HEADER_HEX,
      expectedBlockHash: GENESIS_BLOCK_HASH,
      expectedMerkleRootInternalHex: GENESIS_MERKLE_INTERNAL,
    });
    expect(pow.valid).toBe(true);
    expect(pow.reason).toBeNull();
    expect(pow.targetHex).toBe(BITCOIN_MAX_TARGET.toString(16).padStart(64, '0'));
  });

  it('verifies real mainnet block #358391 from conformance fixtures', () => {
    const rec = JSON.parse(
      readFileSync(resolve(CONFORMANCE_DIR, 'ots/bitcoin-header-358391.json'), 'utf8'),
    ) as BitcoinBlockHeaderRecord;

    const pow = verifyBitcoinHeaderPow({
      header: rec.headerHex,
      expectedBlockHash: rec.blockHash,
    });
    expect(pow.valid).toBe(true);
    expect(pow.header?.blockHashDisplayHex).toBe(rec.blockHash);
  });

  it('decodes valid compact nBits targets and rejects negative, zero, overflowing, and >PoWLimit values', () => {
    expect(decodeCompactBitsTarget(0x1d00ffff)).toBe(BITCOIN_MAX_TARGET);
    expect(decodeCompactBitsTarget(0x1b0404cb)).toBe(
      0x00000000000404cb000000000000000000000000000000000000000000000000n,
    );
    expect(decodeCompactBitsTarget(0x03123456)).toBe(0x123456n);
    expect(decodeCompactBitsTarget(0x02010200)).toBe(0x0102n);

    // Zero mantissa
    expect(() => decodeCompactBitsTarget(0x1d000000)).toThrow(/zero/i);
    expect(() => decodeCompactBitsTarget(0x00000000)).toThrow(/zero/i);
    // Negative sign bit (0x00800000)
    expect(() => decodeCompactBitsTarget(0x1d80ffff)).toThrow(/negative/i);
    expect(() => decodeCompactBitsTarget(0x03800001)).toThrow(/negative/i);
    // Overflow beyond 256 bits
    expect(() => decodeCompactBitsTarget(0x23010000)).toThrow(/overflow/i);
    expect(() => decodeCompactBitsTarget(0x22010000)).toThrow(/overflow/i);
    expect(() => decodeCompactBitsTarget(0x21010000)).toThrow(/overflow/i);
    // Exceeds mainnet PoW limit (e.g. regtest 0x207fffff or 0x1d010000)
    expect(() => decodeCompactBitsTarget(0x1d010000)).toThrow(/PoW limit/i);
    expect(() => decodeCompactBitsTarget(0x207fffff)).toThrow(/PoW limit/i);
    // Out-of-range uint32
    expect(() => decodeCompactBitsTarget(-1)).toThrow();
    expect(() => decodeCompactBitsTarget(0x1_0000_0000)).toThrow();
    expect(() => decodeCompactBitsTarget(1.5)).toThrow();
  });

  it('rejects tampered nonce (PoW failure), hash/merkle mismatches, and malformed lengths/hex', () => {
    // Flip 1 byte in genesis nonce -> PoW no longer meets target
    const badNonce = decodeHexStrict(GENESIS_HEADER_HEX);
    badNonce[79] = (badNonce[79]! ^ 0x01) & 0xff;
    const powFail = verifyBitcoinHeaderPow({ header: badNonce });
    expect(powFail.valid).toBe(false);
    expect(powFail.reason).toBe('pow_target_not_met');

    // Valid PoW, wrong expectedBlockHash
    expect(
      verifyBitcoinHeaderPow({
        header: GENESIS_HEADER_HEX,
        expectedBlockHash: '0'.repeat(64),
      }),
    ).toMatchObject({ valid: false, reason: 'block_hash_mismatch' });

    // Valid PoW, wrong expectedMerkleRootInternalHex
    expect(
      verifyBitcoinHeaderPow({
        header: GENESIS_HEADER_HEX,
        expectedMerkleRootInternalHex: 'f'.repeat(64),
      }),
    ).toMatchObject({ valid: false, reason: 'merkle_root_mismatch' });

    // Uppercase or wrong-length header rejected
    expect(verifyBitcoinHeaderPow({ header: GENESIS_HEADER_HEX.toUpperCase() }).valid).toBe(false);
    expect(verifyBitcoinHeaderPow({ header: new Uint8Array(79) }).valid).toBe(false);
    expect(verifyBitcoinHeaderPow({ header: new Uint8Array(81) }).valid).toBe(false);
  });
});
