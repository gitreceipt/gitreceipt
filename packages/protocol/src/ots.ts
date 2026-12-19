/**
 * Pure isomorphic OpenTimestamps v1 binary parser, serializer, merger, and
 * commitment op-replay engine (v0.2 D1).
 *
 * Hard invariants:
 * - Zero Node-only built-ins or dependencies.
 * - Strict DoS bounds (max file size, max depth, max nodes, max msg/arg size).
 * - Rejects trailing garbage bytes and non-canonical varuints.
 */

import { ripemd160, sha1 } from '@noble/hashes/legacy.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

import { reverseBytes } from './bitcoin.js';
import { compareCodeUnits } from './canonicalize.js';
import { encodeHex } from './hash.js';

export class OtsParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OtsParseError';
  }
}

/**
 * 31-byte OpenTimestamps v1 detached proof magic header:
 * `\x00OpenTimestamps\x00\x00Proof\x00\xbf\x89\xe2\xe8\x84\xe8\x92\x94`
 */
export const OTS_HEADER_MAGIC = new Uint8Array([
  0x00, 0x4f, 0x70, 0x65, 0x6e, 0x54, 0x69, 0x6d, 0x65, 0x73, 0x74, 0x61, 0x6d, 0x70, 0x73,
  0x00, 0x00, 0x50, 0x72, 0x6f, 0x6f, 0x66, 0x00, 0xbf, 0x89, 0xe2, 0xe8, 0x84, 0xe8, 0x92,
  0x94,
]);

export const OTS_VERSION = 1 as const;
export const OTS_MAX_FILE_BYTES = 1_048_576 as const;
export const OTS_MAX_DEPTH = 256 as const;
export const OTS_MAX_NODES = 4_096 as const;
export const OTS_MAX_MSG_BYTES = 4_096 as const;
export const OTS_MAX_OP_ARG_BYTES = 4_096 as const;
export const OTS_MAX_ATTESTATION_PAYLOAD_BYTES = 8_192 as const;
export const OTS_MAX_URI_LENGTH = 1_000 as const;

const OP_TAG_SHA1 = 0x02;
const OP_TAG_RIPEMD160 = 0x03;
const OP_TAG_SHA256 = 0x08;
const OP_TAG_APPEND = 0xf0;
const OP_TAG_PREPEND = 0xf1;
const OP_TAG_REVERSE = 0xf2;
const OP_TAG_HEXLIFY = 0xf3;

const TAG_ATTESTATION = 0x00;
const TAG_FORK = 0xff;

const BITCOIN_ATTESTATION_TAG = new Uint8Array([0x05, 0x88, 0x96, 0x0d, 0x73, 0xd7, 0x19, 0x01]);
const PENDING_ATTESTATION_TAG = new Uint8Array([0x83, 0xdf, 0xe3, 0x0d, 0x2e, 0xf9, 0x0c, 0x8e]);
const ALLOWED_URI_REGEX = /^[A-Za-z0-9._~:/?#[\]@!$&'()*+,;=%-]+$/;

const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

export type OtsHashOpName = 'sha256' | 'sha1' | 'ripemd160';

export type OtsOp =
  | { readonly type: 'sha256' | 'sha1' | 'ripemd160' | 'reverse' | 'hexlify' }
  | { readonly type: 'append' | 'prepend'; readonly arg: Uint8Array };

export type OtsAttestation =
  | { readonly type: 'bitcoin'; readonly height: number }
  | { readonly type: 'pending'; readonly uri: string }
  | { readonly type: 'unknown'; readonly tagHex: string; readonly payload: Uint8Array };

export interface OtsTimestampBranch {
  readonly op: OtsOp;
  readonly next: OtsTimestampNode;
}

export interface OtsTimestampNode {
  readonly attestations: readonly OtsAttestation[];
  readonly ops: readonly OtsTimestampBranch[];
}

export interface OtsDetachedTimestampFile {
  readonly version: 1;
  readonly fileHashOp: OtsHashOpName;
  readonly fileDigest: Uint8Array;
  readonly timestamp: OtsTimestampNode;
}

export interface OtsEvaluatedAttestation {
  readonly attestation: OtsAttestation;
  readonly commitment: Uint8Array;
  readonly commitmentHex: string;
}

export interface OtsBitcoinCommitment {
  readonly height: number;
  readonly merkleRootInternalHex: string;
  readonly merkleRootDisplayHex: string;
}

export interface OtsPendingCommitment {
  readonly uri: string;
  readonly commitmentHex: string;
}

export interface OtsUnknownCommitment {
  readonly tagHex: string;
  readonly commitmentHex: string;
}

export interface OtsExtractedCommitments {
  readonly bitcoinAttestations: readonly OtsBitcoinCommitment[];
  readonly pendingAttestations: readonly OtsPendingCommitment[];
  readonly unknownAttestations: readonly OtsUnknownCommitment[];
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

function hashOpDigestLength(op: OtsHashOpName): number {
  return op === 'sha256' ? 32 : 20;
}

function hashOpTag(op: OtsHashOpName): number {
  if (op === 'sha256') return OP_TAG_SHA256;
  if (op === 'sha1') return OP_TAG_SHA1;
  return OP_TAG_RIPEMD160;
}

function parseFileHashOpTag(tag: number): OtsHashOpName {
  if (tag === OP_TAG_SHA256) return 'sha256';
  if (tag === OP_TAG_SHA1) return 'sha1';
  if (tag === OP_TAG_RIPEMD160) return 'ripemd160';
  throw new OtsParseError(`Unsupported OTS file hash op tag: 0x${tag.toString(16)}`);
}

class BinaryReader {
  private offset = 0;

  constructor(private readonly data: Uint8Array) {}

  get position(): number {
    return this.offset;
  }

  get remaining(): number {
    return this.data.length - this.offset;
  }

  readByte(): number {
    if (this.offset >= this.data.length) {
      throw new OtsParseError('Unexpected end of OTS input');
    }
    return this.data[this.offset++]!;
  }

  readBytes(len: number): Uint8Array {
    if (len < 0 || this.offset + len > this.data.length) {
      throw new OtsParseError(`Unexpected end of OTS input (needed ${len} bytes)`);
    }
    const slice = this.data.slice(this.offset, this.offset + len);
    this.offset += len;
    return slice;
  }

  readVarUint(): number {
    let value = 0;
    let multiplier = 1;
    let count = 0;

    while (true) {
      const byte = this.readByte();
      if (count > 0 && byte === 0) {
        throw new OtsParseError('Non-canonical overlong OTS varuint encoding');
      }
      const low = byte & 0x7f;
      if (count >= 8 || low * multiplier > Number.MAX_SAFE_INTEGER - value) {
        throw new OtsParseError('OTS varuint exceeds safe integer range');
      }
      value += low * multiplier;
      if ((byte & 0x80) === 0) {
        return value;
      }
      multiplier *= 128;
      count += 1;
    }
  }

  readVarBytes(maxLen: number, minLen = 0): Uint8Array {
    const len = this.readVarUint();
    if (len < minLen || len > maxLen) {
      throw new OtsParseError(
        `OTS varbytes length ${len} outside allowed range [${minLen}, ${maxLen}]`,
      );
    }
    return this.readBytes(len);
  }

  assertEof(context: string): void {
    if (this.offset !== this.data.length) {
      throw new OtsParseError(
        `Trailing garbage (${this.data.length - this.offset} bytes) in ${context}`,
      );
    }
  }
}

class BinaryWriter {
  private readonly chunks: Uint8Array[] = [];
  private totalLen = 0;

  writeByte(byte: number): void {
    this.writeBytes(new Uint8Array([byte & 0xff]));
  }

  writeBytes(bytes: Uint8Array): void {
    if (this.totalLen + bytes.length > OTS_MAX_FILE_BYTES) {
      throw new OtsParseError(`Serialized OTS exceeds ${OTS_MAX_FILE_BYTES} bytes`);
    }
    this.chunks.push(bytes);
    this.totalLen += bytes.length;
  }

  writeVarUint(value: number): void {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new OtsParseError(`Invalid OTS varuint value: ${String(value)}`);
    }
    const out: number[] = [];
    let v = value;
    do {
      let byte = v % 128;
      v = Math.floor(v / 128);
      if (v > 0) {
        byte |= 0x80;
      }
      out.push(byte);
    } while (v > 0);
    this.writeBytes(new Uint8Array(out));
  }

  writeVarBytes(bytes: Uint8Array): void {
    this.writeVarUint(bytes.length);
    this.writeBytes(bytes);
  }

  toUint8Array(): Uint8Array {
    const result = new Uint8Array(this.totalLen);
    let offset = 0;
    for (const chunk of this.chunks) {
      result.set(chunk, offset);
      offset += chunk.length;
    }
    return result;
  }
}

function parseAttestation(reader: BinaryReader): OtsAttestation {
  const tag = reader.readBytes(8);
  const payload = reader.readVarBytes(OTS_MAX_ATTESTATION_PAYLOAD_BYTES, 0);

  if (bytesEqual(tag, BITCOIN_ATTESTATION_TAG)) {
    const sub = new BinaryReader(payload);
    const height = sub.readVarUint();
    sub.assertEof('BitcoinBlockHeaderAttestation payload');
    return { type: 'bitcoin', height };
  }

  if (bytesEqual(tag, PENDING_ATTESTATION_TAG)) {
    const sub = new BinaryReader(payload);
    const uriBytes = sub.readVarBytes(OTS_MAX_URI_LENGTH, 1);
    sub.assertEof('PendingAttestation payload');
    let uri: string;
    try {
      uri = utf8Decoder.decode(uriBytes);
    } catch {
      throw new OtsParseError('PendingAttestation URI is not valid UTF-8');
    }
    if (!ALLOWED_URI_REGEX.test(uri)) {
      throw new OtsParseError(`PendingAttestation URI contains disallowed characters: "${uri}"`);
    }
    return { type: 'pending', uri };
  }

  return {
    type: 'unknown',
    tagHex: encodeHex(tag),
    payload,
  };
}

function parseOpFromTag(tag: number, reader: BinaryReader): OtsOp {
  switch (tag) {
    case OP_TAG_SHA1:
      return { type: 'sha1' };
    case OP_TAG_RIPEMD160:
      return { type: 'ripemd160' };
    case OP_TAG_SHA256:
      return { type: 'sha256' };
    case OP_TAG_REVERSE:
      return { type: 'reverse' };
    case OP_TAG_HEXLIFY:
      return { type: 'hexlify' };
    case OP_TAG_APPEND:
      return { type: 'append', arg: reader.readVarBytes(OTS_MAX_OP_ARG_BYTES, 1) };
    case OP_TAG_PREPEND:
      return { type: 'prepend', arg: reader.readVarBytes(OTS_MAX_OP_ARG_BYTES, 1) };
    default:
      throw new OtsParseError(`Unsupported OTS operation tag: 0x${tag.toString(16)}`);
  }
}

function parseTimestampNode(
  reader: BinaryReader,
  depth: number,
  counter: { nodes: number },
): OtsTimestampNode {
  if (depth > OTS_MAX_DEPTH) {
    throw new OtsParseError(`OTS timestamp tree exceeds max depth (${OTS_MAX_DEPTH})`);
  }

  const attestations: OtsAttestation[] = [];
  const ops: OtsTimestampBranch[] = [];

  const handleTag = (tag: number): void => {
    counter.nodes += 1;
    if (counter.nodes > OTS_MAX_NODES) {
      throw new OtsParseError(`OTS timestamp tree exceeds max nodes (${OTS_MAX_NODES})`);
    }
    if (tag === TAG_FORK) {
      throw new OtsParseError('Unexpected nested fork tag (0xff) in OTS stream');
    }
    if (tag === TAG_ATTESTATION) {
      attestations.push(parseAttestation(reader));
      return;
    }
    const op = parseOpFromTag(tag, reader);
    const next = parseTimestampNode(reader, depth + 1, counter);
    ops.push({ op, next });
  };

  let tag = reader.readByte();
  while (tag === TAG_FORK) {
    const branchTag = reader.readByte();
    handleTag(branchTag);
    tag = reader.readByte();
  }
  handleTag(tag);

  return { attestations, ops };
}

function serializeAttestation(writer: BinaryWriter, att: OtsAttestation): void {
  writer.writeByte(TAG_ATTESTATION);
  if (att.type === 'bitcoin') {
    writer.writeBytes(BITCOIN_ATTESTATION_TAG);
    const sub = new BinaryWriter();
    sub.writeVarUint(att.height);
    writer.writeVarBytes(sub.toUint8Array());
    return;
  }
  if (att.type === 'pending') {
    if (att.uri.length === 0 || att.uri.length > OTS_MAX_URI_LENGTH || !ALLOWED_URI_REGEX.test(att.uri)) {
      throw new OtsParseError(`Invalid PendingAttestation URI: "${att.uri}"`);
    }
    writer.writeBytes(PENDING_ATTESTATION_TAG);
    const sub = new BinaryWriter();
    sub.writeVarBytes(utf8ToBytes(att.uri));
    writer.writeVarBytes(sub.toUint8Array());
    return;
  }
  if (!/^[0-9a-f]{16}$/.test(att.tagHex)) {
    throw new OtsParseError(`Invalid unknown attestation 8-byte tag hex: "${att.tagHex}"`);
  }
  const tagBytes = new Uint8Array(8);
  for (let i = 0; i < 8; i += 1) {
    tagBytes[i] = Number.parseInt(att.tagHex.slice(i * 2, i * 2 + 2), 16);
  }
  if (att.payload.length > OTS_MAX_ATTESTATION_PAYLOAD_BYTES) {
    throw new OtsParseError(
      `Unknown attestation payload length ${att.payload.length} exceeds ${OTS_MAX_ATTESTATION_PAYLOAD_BYTES} bytes`,
    );
  }
  writer.writeBytes(tagBytes);
  writer.writeVarBytes(att.payload);
}

function serializeOp(writer: BinaryWriter, op: OtsOp): void {
  switch (op.type) {
    case 'sha1':
      writer.writeByte(OP_TAG_SHA1);
      return;
    case 'ripemd160':
      writer.writeByte(OP_TAG_RIPEMD160);
      return;
    case 'sha256':
      writer.writeByte(OP_TAG_SHA256);
      return;
    case 'reverse':
      writer.writeByte(OP_TAG_REVERSE);
      return;
    case 'hexlify':
      writer.writeByte(OP_TAG_HEXLIFY);
      return;
    case 'append':
      if (op.arg.length === 0 || op.arg.length > OTS_MAX_OP_ARG_BYTES) {
        throw new OtsParseError(`Invalid append op arg length: ${op.arg.length}`);
      }
      writer.writeByte(OP_TAG_APPEND);
      writer.writeVarBytes(op.arg);
      return;
    case 'prepend':
      if (op.arg.length === 0 || op.arg.length > OTS_MAX_OP_ARG_BYTES) {
        throw new OtsParseError(`Invalid prepend op arg length: ${op.arg.length}`);
      }
      writer.writeByte(OP_TAG_PREPEND);
      writer.writeVarBytes(op.arg);
      return;
  }
}

function serializeTimestampNode(
  writer: BinaryWriter,
  node: OtsTimestampNode,
  depth: number,
  counter: { nodes: number },
): void {
  if (depth > OTS_MAX_DEPTH) {
    throw new OtsParseError(`OTS timestamp tree exceeds max depth (${OTS_MAX_DEPTH})`);
  }
  const totalBranches = node.attestations.length + node.ops.length;
  if (totalBranches === 0) {
    throw new OtsParseError('Cannot serialize empty OTS timestamp node');
  }

  let emitted = 0;
  for (const att of node.attestations) {
    counter.nodes += 1;
    if (counter.nodes > OTS_MAX_NODES) {
      throw new OtsParseError(`OTS timestamp tree exceeds max nodes (${OTS_MAX_NODES})`);
    }
    if (emitted < totalBranches - 1) {
      writer.writeByte(TAG_FORK);
    }
    serializeAttestation(writer, att);
    emitted += 1;
  }

  for (const branch of node.ops) {
    counter.nodes += 1;
    if (counter.nodes > OTS_MAX_NODES) {
      throw new OtsParseError(`OTS timestamp tree exceeds max nodes (${OTS_MAX_NODES})`);
    }
    if (emitted < totalBranches - 1) {
      writer.writeByte(TAG_FORK);
    }
    serializeOp(writer, branch.op);
    serializeTimestampNode(writer, branch.next, depth + 1, counter);
    emitted += 1;
  }
}

/**
 * Parse a raw OpenTimestamps `Timestamp` node (e.g., HTTP response body from
 * `POST /digest` or `GET /timestamp/<hex>`).
 */
export function parseOtsTimestamp(bytes: Uint8Array): OtsTimestampNode {
  if (bytes.byteLength === 0 || bytes.byteLength > OTS_MAX_FILE_BYTES) {
    throw new OtsParseError(
      `OTS timestamp length ${bytes.byteLength} outside allowed range [1, ${OTS_MAX_FILE_BYTES}]`,
    );
  }
  const reader = new BinaryReader(bytes);
  const node = parseTimestampNode(reader, 0, { nodes: 0 });
  reader.assertEof('OTS timestamp');
  return node;
}

/**
 * Serialize an `OtsTimestampNode` back into canonical OTS binary wire format.
 */
export function serializeOtsTimestamp(node: OtsTimestampNode): Uint8Array {
  const writer = new BinaryWriter();
  serializeTimestampNode(writer, node, 0, { nodes: 0 });
  return writer.toUint8Array();
}

/**
 * Parse a complete detached `.ots` proof file (31-byte magic header + version 1 +
 * file hash op + file digest + timestamp tree), rejecting trailing garbage.
 */
export function parseOtsFile(bytes: Uint8Array): OtsDetachedTimestampFile {
  if (bytes.byteLength === 0 || bytes.byteLength > OTS_MAX_FILE_BYTES) {
    throw new OtsParseError(
      `OTS file length ${bytes.byteLength} outside allowed range [1, ${OTS_MAX_FILE_BYTES}]`,
    );
  }
  const reader = new BinaryReader(bytes);
  const magic = reader.readBytes(OTS_HEADER_MAGIC.length);
  if (!bytesEqual(magic, OTS_HEADER_MAGIC)) {
    throw new OtsParseError('Invalid OpenTimestamps magic header');
  }

  const version = reader.readVarUint();
  if (version !== OTS_VERSION) {
    throw new OtsParseError(`Unsupported OpenTimestamps version: ${version}`);
  }

  const fileHashOp = parseFileHashOpTag(reader.readByte());
  const fileDigest = reader.readBytes(hashOpDigestLength(fileHashOp));
  const timestamp = parseTimestampNode(reader, 0, { nodes: 0 });
  reader.assertEof('OTS file');

  return {
    version: OTS_VERSION,
    fileHashOp,
    fileDigest,
    timestamp,
  };
}

/**
 * Serialize a detached `.ots` file to standard OpenTimestamps v1 binary format.
 */
export function serializeOtsFile(file: OtsDetachedTimestampFile): Uint8Array {
  const expectedLen = hashOpDigestLength(file.fileHashOp);
  if (file.fileDigest.byteLength !== expectedLen) {
    throw new OtsParseError(
      `Expected ${expectedLen}-byte file digest for ${file.fileHashOp}, got ${file.fileDigest.byteLength}`,
    );
  }
  const writer = new BinaryWriter();
  writer.writeBytes(OTS_HEADER_MAGIC);
  writer.writeVarUint(file.version);
  writer.writeByte(hashOpTag(file.fileHashOp));
  writer.writeBytes(file.fileDigest);
  serializeTimestampNode(writer, file.timestamp, 0, { nodes: 0 });
  return writer.toUint8Array();
}

/**
 * Construct a detached `.ots` file wrapper around a digest and timestamp tree.
 */
export function createDetachedOtsFile(
  fileDigest: Uint8Array,
  timestamp: OtsTimestampNode,
  fileHashOp: OtsHashOpName = 'sha256',
): OtsDetachedTimestampFile {
  const expectedLen = hashOpDigestLength(fileHashOp);
  if (fileDigest.byteLength !== expectedLen) {
    throw new OtsParseError(
      `Expected ${expectedLen}-byte file digest for ${fileHashOp}, got ${fileDigest.byteLength}`,
    );
  }
  return {
    version: OTS_VERSION,
    fileHashOp,
    fileDigest: new Uint8Array(fileDigest),
    timestamp,
  };
}

/**
 * Apply a single OpenTimestamps operation to `msg`, enforcing `OTS_MAX_MSG_BYTES`.
 */
export function applyOtsOp(op: OtsOp, msg: Uint8Array): Uint8Array {
  if (msg.byteLength > OTS_MAX_MSG_BYTES) {
    throw new OtsParseError(`OTS input message exceeds ${OTS_MAX_MSG_BYTES} bytes`);
  }

  switch (op.type) {
    case 'sha256':
      return sha256(msg);
    case 'sha1':
      return sha1(msg);
    case 'ripemd160':
      return ripemd160(msg);
    case 'reverse':
      return reverseBytes(msg);
    case 'hexlify': {
      const outLen = msg.byteLength * 2;
      if (outLen > OTS_MAX_MSG_BYTES) {
        throw new OtsParseError(`OTS hexlify output exceeds ${OTS_MAX_MSG_BYTES} bytes`);
      }
      return utf8ToBytes(bytesToHex(msg));
    }
    case 'append': {
      const outLen = msg.byteLength + op.arg.byteLength;
      if (outLen > OTS_MAX_MSG_BYTES) {
        throw new OtsParseError(`OTS append output exceeds ${OTS_MAX_MSG_BYTES} bytes`);
      }
      const out = new Uint8Array(outLen);
      out.set(msg, 0);
      out.set(op.arg, msg.byteLength);
      return out;
    }
    case 'prepend': {
      const outLen = op.arg.byteLength + msg.byteLength;
      if (outLen > OTS_MAX_MSG_BYTES) {
        throw new OtsParseError(`OTS prepend output exceeds ${OTS_MAX_MSG_BYTES} bytes`);
      }
      const out = new Uint8Array(outLen);
      out.set(op.arg, 0);
      out.set(msg, op.arg.byteLength);
      return out;
    }
  }
}

/**
 * Replay all operation branches from `fileDigest` to every attestation in `timestamp`.
 */
export function evaluateOtsTimestamp(
  fileDigest: Uint8Array,
  timestamp: OtsTimestampNode,
): OtsEvaluatedAttestation[] {
  if (fileDigest.byteLength > OTS_MAX_MSG_BYTES) {
    throw new OtsParseError(`OTS file digest exceeds ${OTS_MAX_MSG_BYTES} bytes`);
  }
  const results: OtsEvaluatedAttestation[] = [];
  const counter = { nodes: 0 };

  const walk = (msg: Uint8Array, node: OtsTimestampNode, depth: number): void => {
    if (depth > OTS_MAX_DEPTH) {
      throw new OtsParseError(`OTS evaluation exceeds max depth (${OTS_MAX_DEPTH})`);
    }
    for (const att of node.attestations) {
      counter.nodes += 1;
      if (counter.nodes > OTS_MAX_NODES) {
        throw new OtsParseError(`OTS evaluation exceeds max nodes (${OTS_MAX_NODES})`);
      }
      const commitment = new Uint8Array(msg);
      results.push({
        attestation: att,
        commitment,
        commitmentHex: encodeHex(commitment),
      });
    }
    for (const branch of node.ops) {
      counter.nodes += 1;
      if (counter.nodes > OTS_MAX_NODES) {
        throw new OtsParseError(`OTS evaluation exceeds max nodes (${OTS_MAX_NODES})`);
      }
      const nextMsg = applyOtsOp(branch.op, msg);
      walk(nextMsg, branch.next, depth + 1);
    }
  };

  walk(fileDigest, timestamp, 0);
  return results;
}

/**
 * Extract typed Bitcoin, pending calendar, and unknown commitments from a parsed `.ots` file.
 */
export function extractOtsCommitments(
  file: OtsDetachedTimestampFile,
): OtsExtractedCommitments {
  const evaluated = evaluateOtsTimestamp(file.fileDigest, file.timestamp);
  const bitcoinAttestations: OtsBitcoinCommitment[] = [];
  const pendingAttestations: OtsPendingCommitment[] = [];
  const unknownAttestations: OtsUnknownCommitment[] = [];

  for (const item of evaluated) {
    if (item.attestation.type === 'bitcoin') {
      if (item.commitment.byteLength !== 32) {
        throw new OtsParseError(
          `BitcoinBlockHeaderAttestation commitment must be 32 bytes, got ${item.commitment.byteLength}`,
        );
      }
      bitcoinAttestations.push({
        height: item.attestation.height,
        merkleRootInternalHex: item.commitmentHex,
        merkleRootDisplayHex: encodeHex(reverseBytes(item.commitment)),
      });
    } else if (item.attestation.type === 'pending') {
      pendingAttestations.push({
        uri: item.attestation.uri,
        commitmentHex: item.commitmentHex,
      });
    } else {
      unknownAttestations.push({
        tagHex: item.attestation.tagHex,
        commitmentHex: item.commitmentHex,
      });
    }
  }

  return {
    bitcoinAttestations,
    pendingAttestations,
    unknownAttestations,
  };
}

function attestationKey(att: OtsAttestation): string {
  if (att.type === 'bitcoin') {
    return `b:${att.height}`;
  }
  if (att.type === 'pending') {
    return `p:${att.uri}`;
  }
  return `u:${att.tagHex}:${encodeHex(att.payload)}`;
}

function opKey(op: OtsOp): string {
  if (op.type === 'append' || op.type === 'prepend') {
    return `${op.type}:${encodeHex(op.arg)}`;
  }
  return op.type;
}

function validateTimestampTreeBounds(
  node: OtsTimestampNode,
  depth: number,
  counter: { nodes: number },
): void {
  if (depth > OTS_MAX_DEPTH) {
    throw new OtsParseError(`OTS timestamp tree exceeds max depth (${OTS_MAX_DEPTH})`);
  }
  for (let i = 0; i < node.attestations.length; i += 1) {
    counter.nodes += 1;
    if (counter.nodes > OTS_MAX_NODES) {
      throw new OtsParseError(`OTS timestamp tree exceeds max nodes (${OTS_MAX_NODES})`);
    }
  }
  for (const branch of node.ops) {
    counter.nodes += 1;
    if (counter.nodes > OTS_MAX_NODES) {
      throw new OtsParseError(`OTS timestamp tree exceeds max nodes (${OTS_MAX_NODES})`);
    }
    validateTimestampTreeBounds(branch.next, depth + 1, counter);
  }
}

function mergeTwoNodes(
  a: OtsTimestampNode,
  b: OtsTimestampNode,
  depth: number,
  counter: { nodes: number },
): OtsTimestampNode {
  if (depth > OTS_MAX_DEPTH) {
    throw new OtsParseError(`OTS merge exceeds max depth (${OTS_MAX_DEPTH})`);
  }

  const attMap = new Map<string, OtsAttestation>();
  for (const att of [...a.attestations, ...b.attestations]) {
    const key = attestationKey(att);
    if (!attMap.has(key)) {
      counter.nodes += 1;
      if (counter.nodes > OTS_MAX_NODES) {
        throw new OtsParseError(`OTS merge exceeds max nodes (${OTS_MAX_NODES})`);
      }
      attMap.set(key, att);
    }
  }

  const opMap = new Map<string, OtsTimestampBranch>();
  for (const branch of [...a.ops, ...b.ops]) {
    const key = opKey(branch.op);
    const existing = opMap.get(key);
    if (existing === undefined) {
      counter.nodes += 1;
      if (counter.nodes > OTS_MAX_NODES) {
        throw new OtsParseError(`OTS merge exceeds max nodes (${OTS_MAX_NODES})`);
      }
      validateTimestampTreeBounds(branch.next, depth + 1, counter);
      opMap.set(key, branch);
    } else {
      // Branch already counted once when first inserted; recurse on merged child subtree
      opMap.set(key, {
        op: existing.op,
        next: mergeTwoNodes(existing.next, branch.next, depth + 1, counter),
      });
    }
  }

  const sortedAttestations = [...attMap.entries()]
    .sort(([ka], [kb]) => compareCodeUnits(ka, kb))
    .map(([, att]) => att);
  const sortedOps = [...opMap.entries()]
    .sort(([ka], [kb]) => compareCodeUnits(ka, kb))
    .map(([, branch]) => branch);

  return {
    attestations: sortedAttestations,
    ops: sortedOps,
  };
}

/**
 * Deterministically merge multiple OTS timestamp trees (e.g., responses from >=2 calendars)
 * into a single deduplicated tree preserving all distinct branches.
 */
export function mergeOtsTimestamps(nodes: readonly OtsTimestampNode[]): OtsTimestampNode {
  if (nodes.length === 0) {
    throw new OtsParseError('mergeOtsTimestamps requires at least one timestamp node');
  }
  let acc = nodes[0]!;
  validateTimestampTreeBounds(acc, 0, { nodes: 0 });
  for (let i = 1; i < nodes.length; i += 1) {
    acc = mergeTwoNodes(acc, nodes[i]!, 0, { nodes: 0 });
  }
  validateTimestampTreeBounds(acc, 0, { nodes: 0 });
  return acc;
}

/**
 * Upgrade a pending commitment inside `file` using the raw `Timestamp` response bytes
 * returned by `GET <calendar>/timestamp/<pendingCommitmentHex>`.
 */
export function upgradeOtsFileWithCalendarResponse(
  file: OtsDetachedTimestampFile,
  pendingCommitmentHex: string,
  calendarTimestampBytes: Uint8Array,
): { readonly file: OtsDetachedTimestampFile; readonly upgraded: boolean } {
  const calendarNode = parseOtsTimestamp(calendarTimestampBytes);
  const targetHex = pendingCommitmentHex.toLowerCase();
  let upgraded = false;
  const counter = { nodes: 0 };

  const visit = (msg: Uint8Array, node: OtsTimestampNode, depth: number): OtsTimestampNode => {
    if (depth > OTS_MAX_DEPTH) {
      throw new OtsParseError(`OTS upgrade exceeds max depth (${OTS_MAX_DEPTH})`);
    }
    const currentHex = encodeHex(msg);
    const hasPending = node.attestations.some((a) => a.type === 'pending');

    for (let i = 0; i < node.attestations.length; i += 1) {
      counter.nodes += 1;
      if (counter.nodes > OTS_MAX_NODES) {
        throw new OtsParseError(`OTS upgrade exceeds max nodes (${OTS_MAX_NODES})`);
      }
    }

    let updatedNode: OtsTimestampNode = {
      attestations: node.attestations,
      ops: node.ops.map((branch) => {
        counter.nodes += 1;
        if (counter.nodes > OTS_MAX_NODES) {
          throw new OtsParseError(`OTS upgrade exceeds max nodes (${OTS_MAX_NODES})`);
        }
        return {
          op: branch.op,
          next: visit(applyOtsOp(branch.op, msg), branch.next, depth + 1),
        };
      }),
    };

    if (hasPending && currentHex === targetHex) {
      upgraded = true;
      updatedNode = mergeTwoNodes(updatedNode, calendarNode, depth, counter);
    }

    return updatedNode;
  };

  const nextTimestamp = visit(file.fileDigest, file.timestamp, 0);
  validateTimestampTreeBounds(nextTimestamp, 0, { nodes: 0 });
  return {
    file: {
      ...file,
      timestamp: nextTimestamp,
    },
    upgraded,
  };
}
