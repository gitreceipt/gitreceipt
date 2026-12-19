/**
 * Pure isomorphic 80-byte Bitcoin block header parser and Proof-of-Work verifier.
 *
 * Hard invariant: zero Node-only built-ins or dependencies.
 */

import { sha256 } from '@noble/hashes/sha2.js';

import { decodeHexStrict, encodeHex } from './hash.js';

export const BITCOIN_HEADER_BYTES = 80 as const;

/**
 * Bitcoin mainnet proof-of-work limit (`nBits = 0x1d00ffff`).
 */
export const BITCOIN_MAX_TARGET =
  0x00000000ffff0000000000000000000000000000000000000000000000000000n;

export interface ParsedBitcoinBlockHeader {
  readonly version: number;
  readonly prevBlockHashInternalHex: string;
  readonly prevBlockHashDisplayHex: string;
  readonly merkleRootInternalHex: string;
  readonly merkleRootDisplayHex: string;
  readonly timestamp: number;
  readonly timestampIso: string;
  readonly bits: number;
  readonly nonce: number;
  readonly blockHashInternalHex: string;
  readonly blockHashDisplayHex: string;
}

export interface BitcoinPowVerificationResult {
  readonly valid: boolean;
  readonly reason: string | null;
  readonly header: ParsedBitcoinBlockHeader | null;
  readonly targetHex: string | null;
}

/**
 * Return a reversed copy of a byte array (converts between Bitcoin internal
 * little-endian hash bytes and big-endian display hex bytes).
 */
export function reverseBytes(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i += 1) {
    out[i] = bytes[bytes.length - 1 - i]!;
  }
  return out;
}

/**
 * Bitcoin double SHA-256 (`SHA256(SHA256(bytes))`).
 */
export function doubleSha256Bytes(bytes: Uint8Array): Uint8Array {
  return sha256(sha256(bytes));
}

/**
 * Decode Bitcoin compact target encoding (`nBits`, uint32) to a 256-bit unsigned target.
 * Matches Bitcoin Core `arith_uint256::SetCompact`, rejecting negative, zero,
 * overflowing, or above-PoWLimit targets.
 */
export function decodeCompactBitsTarget(bits: number): bigint {
  if (!Number.isInteger(bits) || bits < 0 || bits > 0xffffffff) {
    throw new Error(`Invalid Bitcoin compact bits uint32: ${String(bits)}`);
  }

  const exponent = (bits >>> 24) & 0xff;
  const isNegative = (bits & 0x00800000) !== 0;
  const mantissa = bits & 0x007fffff;

  if (mantissa === 0) {
    throw new Error('Invalid Bitcoin compact bits: zero target');
  }
  if (isNegative) {
    throw new Error('Invalid Bitcoin compact bits: negative target');
  }
  if (
    exponent > 34 ||
    (mantissa > 0xff && exponent > 33) ||
    (mantissa > 0xffff && exponent > 32)
  ) {
    throw new Error('Invalid Bitcoin compact bits: target overflow');
  }

  const target =
    exponent <= 3
      ? BigInt(mantissa) >> BigInt(8 * (3 - exponent))
      : BigInt(mantissa) << BigInt(8 * (exponent - 3));

  if (target <= 0n) {
    throw new Error('Invalid Bitcoin compact bits: target evaluates to zero');
  }
  if (target > BITCOIN_MAX_TARGET) {
    throw new Error('Invalid Bitcoin compact bits: target exceeds Bitcoin PoW limit');
  }

  return target;
}

/**
 * Parse an 80-byte raw Bitcoin block header (Uint8Array or 160-char lowercase hex).
 */
export function parseBitcoinBlockHeader(headerInput: Uint8Array | string): ParsedBitcoinBlockHeader {
  const bytes =
    typeof headerInput === 'string'
      ? decodeHexStrict(headerInput, BITCOIN_HEADER_BYTES)
      : headerInput;

  if (bytes.byteLength !== BITCOIN_HEADER_BYTES) {
    throw new Error(
      `Expected ${BITCOIN_HEADER_BYTES}-byte Bitcoin block header, got ${bytes.byteLength}`,
    );
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getInt32(0, true);
  const prevBlockInternal = bytes.slice(4, 36);
  const merkleRootInternal = bytes.slice(36, 68);
  const timestamp = view.getUint32(68, true);
  const bits = view.getUint32(72, true);
  const nonce = view.getUint32(76, true);

  const blockHashInternal = doubleSha256Bytes(bytes);

  return {
    version,
    prevBlockHashInternalHex: encodeHex(prevBlockInternal),
    prevBlockHashDisplayHex: encodeHex(reverseBytes(prevBlockInternal)),
    merkleRootInternalHex: encodeHex(merkleRootInternal),
    merkleRootDisplayHex: encodeHex(reverseBytes(merkleRootInternal)),
    timestamp,
    timestampIso: new Date(timestamp * 1000).toISOString(),
    bits,
    nonce,
    blockHashInternalHex: encodeHex(blockHashInternal),
    blockHashDisplayHex: encodeHex(reverseBytes(blockHashInternal)),
  };
}

/**
 * Verify an 80-byte Bitcoin block header's Proof-of-Work (`dSHA256(header) <= target(nBits)`)
 * and optional expected display blockHash and internal-byte-order Merkle root.
 */
export function verifyBitcoinHeaderPow(params: {
  readonly header: Uint8Array | string;
  readonly expectedBlockHash?: string;
  readonly expectedMerkleRootInternalHex?: string;
}): BitcoinPowVerificationResult {
  let parsed: ParsedBitcoinBlockHeader;
  try {
    parsed = parseBitcoinBlockHeader(params.header);
  } catch (err) {
    return {
      valid: false,
      reason: err instanceof Error ? err.message : 'invalid_bitcoin_header',
      header: null,
      targetHex: null,
    };
  }

  let target: bigint;
  try {
    target = decodeCompactBitsTarget(parsed.bits);
  } catch (err) {
    return {
      valid: false,
      reason: err instanceof Error ? err.message : 'invalid_compact_bits',
      header: parsed,
      targetHex: null,
    };
  }

  const targetHex = target.toString(16).padStart(64, '0');
  // Big-endian display hash integer equals little-endian internal hash uint256.
  const hashInt = BigInt(`0x${parsed.blockHashDisplayHex}`);
  if (hashInt > target) {
    return {
      valid: false,
      reason: 'pow_target_not_met',
      header: parsed,
      targetHex,
    };
  }

  if (params.expectedBlockHash !== undefined) {
    try {
      decodeHexStrict(params.expectedBlockHash, 32);
    } catch {
      return {
        valid: false,
        reason: 'invalid_expected_block_hash_format',
        header: parsed,
        targetHex,
      };
    }
    if (parsed.blockHashDisplayHex !== params.expectedBlockHash) {
      return {
        valid: false,
        reason: 'block_hash_mismatch',
        header: parsed,
        targetHex,
      };
    }
  }

  if (params.expectedMerkleRootInternalHex !== undefined) {
    try {
      decodeHexStrict(params.expectedMerkleRootInternalHex, 32);
    } catch {
      return {
        valid: false,
        reason: 'invalid_expected_merkle_root_format',
        header: parsed,
        targetHex,
      };
    }
    if (parsed.merkleRootInternalHex !== params.expectedMerkleRootInternalHex) {
      return {
        valid: false,
        reason: 'merkle_root_mismatch',
        header: parsed,
        targetHex,
      };
    }
  }

  return {
    valid: true,
    reason: null,
    header: parsed,
    targetHex,
  };
}
