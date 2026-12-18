import { sha256, sha384 } from '@noble/hashes/sha2.js';
import { sha3_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';

import { canonicalizeToBytes } from './canonicalize.js';

export interface MultiHashDigest {
  readonly sha256: string;
  readonly sha384: string;
  readonly sha3_256: string;
}

const HEX_REGEX = /^[0-9a-f]+$/;

export function toBytes(input: Uint8Array | string): Uint8Array {
  return typeof input === 'string' ? utf8ToBytes(input) : input;
}

export function sha256Bytes(input: Uint8Array | string): Uint8Array {
  return sha256(toBytes(input));
}

export function sha256Hex(input: Uint8Array | string): string {
  return bytesToHex(sha256Bytes(input));
}

export function sha384Hex(input: Uint8Array | string): string {
  return bytesToHex(sha384(toBytes(input)));
}

export function sha3_256Hex(input: Uint8Array | string): string {
  return bytesToHex(sha3_256(toBytes(input)));
}

/**
 * Compute heterogeneous multi-hash digest (SHA-256, SHA-384, SHA3-256)
 * for post-quantum crypto-agility per RFC §1.2 & §4.4.
 */
export function computeMultiHash(input: Uint8Array | string): MultiHashDigest {
  const bytes = toBytes(input);
  return {
    sha256: bytesToHex(sha256(bytes)),
    sha384: bytesToHex(sha384(bytes)),
    sha3_256: bytesToHex(sha3_256(bytes)),
  };
}

/**
 * Compute lowercase hex SHA-256 of the RFC 8785 canonical UTF-8 representation.
 */
export function computeCanonicalSha256(value: unknown): string {
  return bytesToHex(sha256(canonicalizeToBytes(value)));
}

/**
 * Strict lowercase hex decoder with optional exact byte-length assertion.
 */
export function decodeHexStrict(hex: string, expectedBytes?: number): Uint8Array {
  if (hex.length === 0 || hex.length % 2 !== 0 || !HEX_REGEX.test(hex)) {
    throw new Error(`Invalid lowercase hex string: "${hex.slice(0, 32)}"`);
  }
  if (expectedBytes !== undefined && hex.length !== expectedBytes * 2) {
    throw new Error(
      `Expected ${expectedBytes * 2} hex characters (${expectedBytes} bytes), got ${hex.length}`,
    );
  }
  return hexToBytes(hex);
}

export function encodeHex(bytes: Uint8Array): string {
  return bytesToHex(bytes);
}
