import { canonicalize } from '@gitreceipt/protocol';

import {
  base64ToBytes,
  bytesToBase64,
  bytesToHex,
  bytesToUtf8,
  concatBytes,
  constantTimeEqual,
  hexToBytes,
  sha256,
  utf8ToBytes,
} from '../bytes.js';
import { verifySignatureWebCrypto } from './webcrypto.js';
import { filterTLogAuthorities, type WebTLogAuthority } from './x509.js';

export interface ParsedTLogEntry {
  readonly logIndex: string;
  readonly logId: Uint8Array;
  readonly kind: string;
  readonly version: string;
  readonly integratedTime: string | null;
  readonly inclusionPromise: { readonly signedEntryTimestamp: Uint8Array } | null;
  readonly inclusionProof: {
    readonly logIndex: string;
    readonly rootHash: Uint8Array;
    readonly treeSize: string;
    readonly hashes: readonly Uint8Array[];
    readonly checkpointEnvelope: string;
  } | null;
  readonly canonicalizedBody: Uint8Array;
}

export interface DsseSignatureTarget {
  readonly payloadBytes: Uint8Array;
  readonly preAuthEncoding: Uint8Array;
  readonly signatureBytes: Uint8Array;
}

const CHECKPOINT_SEPARATOR = '\n\n';
const SIGNATURE_REGEX = /\u2014 (\S+) (\S+)\n/g;
const MAX_CHECKPOINT_SIGNATURES = 100;
const MAX_TREE_SIZE = (1n << 63n) - 1n;
const MAX_INCLUSION_PROOF_HASHES = 64;
const RFC6962_LEAF_HASH_PREFIX = new Uint8Array([0x00]);
const RFC6962_NODE_HASH_PREFIX = new Uint8Array([0x01]);

// Matches Go pem.Decode / @sigstore/verify strict PEM block parsing
const PEM_BLOCK =
  /[\r\n]*-----BEGIN ([A-Z0-9 ]+)-----\r?\n((?:[A-Za-z0-9+/=]+\r?\n)+)-----END \1-----/y;

interface SignedNoteSignature {
  readonly name: string;
  readonly keyHint: Uint8Array;
  readonly signature: Uint8Array;
}

interface ParsedSignedNote {
  readonly note: string;
  readonly signatures: readonly SignedNoteSignature[];
}

interface ParsedLogCheckpoint {
  readonly origin: string;
  readonly logSize: bigint;
  readonly logHash: Uint8Array;
}

function parseSignedNote(envelope: string): ParsedSignedNote {
  if (!envelope.includes(CHECKPOINT_SEPARATOR)) {
    throw new Error('missing checkpoint separator');
  }
  const split = envelope.indexOf(CHECKPOINT_SEPARATOR);
  const note = envelope.slice(0, split + 1);
  const data = envelope.slice(split + CHECKPOINT_SEPARATOR.length);

  const signatures: SignedNoteSignature[] = [];
  for (const match of data.matchAll(SIGNATURE_REGEX)) {
    if (signatures.length >= MAX_CHECKPOINT_SIGNATURES) {
      throw new Error('too many checkpoint signatures');
    }
    const name = match[1]!;
    const sigB64 = match[2]!;
    const sigBytes = base64ToBytes(sigB64);
    if (sigBytes.length < 5) {
      throw new Error('malformed checkpoint signature');
    }
    signatures.push({
      name,
      keyHint: sigBytes.subarray(0, 4),
      signature: sigBytes.subarray(4),
    });
  }

  if (signatures.length === 0) {
    throw new Error('no signatures found in checkpoint');
  }
  return { note, signatures };
}

function parseLogCheckpoint(note: string): ParsedLogCheckpoint {
  const lines = note.trimEnd().split('\n');
  if (lines.length < 3) {
    throw new Error('too few lines in checkpoint header');
  }
  const origin = lines[0]!;
  const logSizeText = lines[1]!;
  if (logSizeText.length === 0 || logSizeText.length > 20 || !/^\d+$/.test(logSizeText)) {
    throw new Error('invalid checkpoint log size');
  }
  const logSize = BigInt(logSizeText);
  if (logSize < 0n || logSize > MAX_TREE_SIZE) {
    throw new Error('checkpoint log size out of bounds');
  }
  const logHash = base64ToBytes(lines[2]!);
  if (logHash.length !== 32) {
    throw new Error('invalid checkpoint root hash length');
  }
  return { origin, logSize, logHash };
}

async function verifyCheckpoint(
  entry: ParsedTLogEntry,
  tlogs: readonly WebTLogAuthority[],
): Promise<ParsedLogCheckpoint> {
  if (entry.inclusionProof === null) {
    throw new Error('missing inclusion proof');
  }
  const signedNote = parseSignedNote(entry.inclusionProof.checkpointEnvelope);
  const checkpoint = parseLogCheckpoint(signedNote.note);

  const noteBytes = utf8ToBytes(signedNote.note);
  const checked = new Set<WebTLogAuthority>();

  for (const sig of signedNote.signatures) {
    const tlog = tlogs.find(
      (candidate) =>
        constantTimeEqual(candidate.logId.subarray(0, 4), sig.keyHint) &&
        candidate.baseUrl.includes(sig.name),
    );
    if (tlog === undefined || checked.has(tlog)) {
      continue;
    }
    const ok = await verifySignatureWebCrypto({
      data: noteBytes,
      publicKey: tlog.publicKey,
      signature: sig.signature,
    });
    if (!ok) {
      throw new Error('invalid checkpoint signature');
    }
    checked.add(tlog);
  }

  if (checked.size === 0) {
    throw new Error('invalid checkpoint signature');
  }

  return checkpoint;
}

function bitLength(n: bigint): number {
  if (n === 0n) {
    return 0;
  }
  return n.toString(2).length;
}

function onesCount(n: bigint): number {
  let count = 0;
  let v = n;
  while (v > 0n) {
    if ((v & 1n) === 1n) {
      count += 1;
    }
    v >>= 1n;
  }
  return count;
}

function hashLeaf(leaf: Uint8Array): Uint8Array {
  return sha256(concatBytes(RFC6962_LEAF_HASH_PREFIX, leaf));
}

function hashChildren(left: Uint8Array, right: Uint8Array): Uint8Array {
  return sha256(concatBytes(RFC6962_NODE_HASH_PREFIX, left, right));
}

function verifyMerkleInclusion(entry: ParsedTLogEntry, checkpoint: ParsedLogCheckpoint): void {
  const proof = entry.inclusionProof;
  if (proof === null) {
    throw new Error('missing inclusion proof');
  }
  if (proof.hashes.length > MAX_INCLUSION_PROOF_HASHES) {
    throw new Error(`too many inclusion proof hashes (max ${MAX_INCLUSION_PROOF_HASHES})`);
  }
  if (proof.logIndex.length === 0 || proof.logIndex.length > 20 || !/^\d+$/.test(proof.logIndex)) {
    throw new Error('invalid inclusion proof log index');
  }
  const logIndex = BigInt(proof.logIndex);
  const treeSize = checkpoint.logSize;
  if (logIndex < 0n || logIndex >= treeSize || treeSize > MAX_TREE_SIZE) {
    throw new Error(`invalid index: ${logIndex.toString()}`);
  }
  if (proof.treeSize !== '' && (!/^\d+$/.test(proof.treeSize) || BigInt(proof.treeSize) !== treeSize)) {
    throw new Error('inclusion proof treeSize does not match checkpoint');
  }
  if (proof.rootHash.length > 0 && !constantTimeEqual(proof.rootHash, checkpoint.logHash)) {
    throw new Error('inclusion proof rootHash does not match checkpoint');
  }

  const inner = bitLength(logIndex ^ (treeSize - 1n));
  const border = onesCount(logIndex >> BigInt(inner));
  if (proof.hashes.length !== inner + border) {
    throw new Error('invalid hash count');
  }
  if (proof.hashes.some((h) => h.length !== 32)) {
    throw new Error('invalid inclusion proof sibling hash length');
  }

  let acc = hashLeaf(entry.canonicalizedBody);
  for (let i = 0; i < inner; i += 1) {
    const sibling = proof.hashes[i]!;
    if (((logIndex >> BigInt(i)) & 1n) === 1n) {
      acc = hashChildren(sibling, acc);
    } else {
      acc = hashChildren(acc, sibling);
    }
  }
  for (let i = inner; i < proof.hashes.length; i += 1) {
    const sibling = proof.hashes[i]!;
    acc = hashChildren(sibling, acc);
  }

  if (!constantTimeEqual(acc, checkpoint.logHash)) {
    throw new Error('calculated root hash does not match inclusion proof');
  }
}

async function verifyTLogSET(
  entry: ParsedTLogEntry,
  tlogs: readonly WebTLogAuthority[],
): Promise<void> {
  if (entry.inclusionPromise === null) {
    throw new Error('missing inclusion promise');
  }
  if (entry.integratedTime === null || !/^\d+$/.test(entry.integratedTime)) {
    throw new Error('missing or invalid integratedTime for SET');
  }
  if (!/^\d+$/.test(entry.logIndex)) {
    throw new Error('invalid logIndex for SET');
  }
  const integratedTimeNum = Number(entry.integratedTime);
  const logIndexNum = Number(entry.logIndex);
  const targetDate = new Date(integratedTimeNum * 1000);
  if (Number.isNaN(targetDate.getTime())) {
    throw new Error('invalid integratedTime date');
  }

  const validTLogs = filterTLogAuthorities(tlogs, {
    logId: entry.logId,
    targetDate,
  });

  const payload = {
    body: bytesToBase64(entry.canonicalizedBody),
    integratedTime: integratedTimeNum,
    logIndex: logIndexNum,
    logID: bytesToHex(entry.logId),
  };
  const data = utf8ToBytes(canonicalize(payload));
  const signature = entry.inclusionPromise.signedEntryTimestamp;

  for (const tlog of validTLogs) {
    const ok = await verifySignatureWebCrypto({
      data,
      publicKey: tlog.publicKey,
      signature,
    });
    if (ok) {
      return;
    }
  }

  throw new Error('inclusion promise could not be verified');
}

export async function verifyTLogInclusion(
  entry: ParsedTLogEntry,
  tlogs: readonly WebTLogAuthority[],
): Promise<void> {
  let verified = false;
  if (entry.inclusionPromise !== null) {
    await verifyTLogSET(entry, tlogs);
    verified = true;
  }
  if (entry.inclusionProof !== null) {
    const matching = tlogs.filter((tlog) => constantTimeEqual(tlog.logId, entry.logId));
    const checkpoint = await verifyCheckpoint(entry, matching);
    verifyMerkleInclusion(entry, checkpoint);
    verified = true;
  }
  if (!verified) {
    throw new Error('inclusion could not be verified');
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rekorV1KeyToDer(base64Pem: unknown): Uint8Array | null {
  if (typeof base64Pem !== 'string' || base64Pem.length === 0) {
    return null;
  }
  let text: string;
  try {
    text = bytesToUtf8(base64ToBytes(base64Pem)).trimEnd();
  } catch {
    return null;
  }
  const blocks: { readonly type: string; readonly der: Uint8Array }[] = [];
  PEM_BLOCK.lastIndex = 0;
  while (PEM_BLOCK.lastIndex < text.length) {
    const match = PEM_BLOCK.exec(text);
    if (match === null) {
      return null;
    }
    blocks.push({
      type: match[1]!,
      der: base64ToBytes(match[2]!, { allowWhitespace: true }),
    });
  }
  if (blocks.length === 0 || (blocks.length > 1 && blocks.some((b) => b.type !== 'CERTIFICATE'))) {
    return null;
  }
  return blocks[0]!.der;
}

function rekorV2VerifierToDer(verifier: unknown): Uint8Array | null {
  if (!isRecord(verifier)) {
    return null;
  }
  const certObj = verifier['x509Certificate'];
  if (isRecord(certObj) && typeof certObj['rawBytes'] === 'string') {
    return base64ToBytes(certObj['rawBytes']);
  }
  const pubObj = verifier['publicKey'];
  if (isRecord(pubObj) && typeof pubObj['rawBytes'] === 'string') {
    return base64ToBytes(pubObj['rawBytes']);
  }
  return null;
}

/**
 * Verify that the canonicalized Rekor tlog body matches the DSSE envelope's
 * payload/PAE digest, signature bytes, and signing Fulcio leaf certificate DER.
 */
export function verifyTLogBody(
  entry: ParsedTLogEntry,
  target: DsseSignatureTarget,
  leafCertDer: Uint8Array,
): void {
  let body: unknown;
  try {
    body = JSON.parse(bytesToUtf8(entry.canonicalizedBody));
  } catch {
    throw new Error('invalid canonicalized body');
  }
  if (!isRecord(body)) {
    throw new Error('invalid canonicalized body');
  }
  if (body['kind'] !== entry.kind || body['apiVersion'] !== entry.version) {
    throw new Error(
      `kind/version mismatch - expected: ${entry.kind}/${entry.version}, received: ${String(body['kind'])}/${String(body['apiVersion'])}`,
    );
  }

  const spec = body['spec'];
  if (!isRecord(spec)) {
    throw new Error('missing tlog entry spec');
  }

  const expectedPayloadHash = sha256(target.payloadBytes);
  const expectedPaeHash = sha256(target.preAuthEncoding);

  if (entry.kind === 'dsse') {
    if (entry.version === '0.0.1') {
      const sigs = spec['signatures'];
      if (!Array.isArray(sigs) || sigs.length !== 1 || !isRecord(sigs[0])) {
        throw new Error('signature count mismatch');
      }
      const sigStr = sigs[0]['signature'];
      if (
        typeof sigStr !== 'string' ||
        !constantTimeEqual(base64ToBytes(sigStr), target.signatureBytes)
      ) {
        throw new Error('tlog entry signature mismatch');
      }
      const payloadHashObj = spec['payloadHash'];
      const hashHex = isRecord(payloadHashObj) ? payloadHashObj['value'] : undefined;
      if (
        typeof hashHex !== 'string' ||
        !constantTimeEqual(hexToBytes(hashHex), expectedPayloadHash)
      ) {
        throw new Error('DSSE payload hash mismatch');
      }
      const entryKey = rekorV1KeyToDer(sigs[0]['verifier']);
      if (entryKey === null || !constantTimeEqual(entryKey, leafCertDer)) {
        throw new Error('key mismatch');
      }
      return;
    }

    if (entry.version === '0.0.2') {
      const dsseV002 = spec['dsseV002'];
      if (!isRecord(dsseV002)) {
        throw new Error('missing dsseV002 spec');
      }
      const sigs = dsseV002['signatures'];
      if (!Array.isArray(sigs) || sigs.length !== 1 || !isRecord(sigs[0])) {
        throw new Error('signature count mismatch');
      }
      const sigB64 = sigs[0]['content'];
      if (
        typeof sigB64 !== 'string' ||
        !constantTimeEqual(base64ToBytes(sigB64), target.signatureBytes)
      ) {
        throw new Error('tlog entry signature mismatch');
      }
      const payloadHashObj = dsseV002['payloadHash'];
      const digestB64 = isRecord(payloadHashObj) ? payloadHashObj['digest'] : undefined;
      if (
        typeof digestB64 !== 'string' ||
        !constantTimeEqual(base64ToBytes(digestB64), expectedPayloadHash)
      ) {
        throw new Error('DSSE payload hash mismatch');
      }
      const entryKey = rekorV2VerifierToDer(sigs[0]['verifier']);
      if (entryKey === null || !constantTimeEqual(entryKey, leafCertDer)) {
        throw new Error('key mismatch');
      }
      return;
    }

    throw new Error(`unsupported dsse version: ${entry.version}`);
  }

  if (entry.kind === 'intoto') {
    if (entry.version !== '0.0.2') {
      throw new Error(`unsupported intoto version: ${entry.version}`);
    }
    const content = spec['content'];
    const envelope = isRecord(content) ? content['envelope'] : undefined;
    const sigs = isRecord(envelope) ? envelope['signatures'] : undefined;
    if (!Array.isArray(sigs) || sigs.length !== 1 || !isRecord(sigs[0])) {
      throw new Error('signature count mismatch');
    }
    const outerSig = sigs[0]['sig'];
    if (typeof outerSig !== 'string') {
      throw new Error('tlog entry signature mismatch');
    }
    const innerSigB64 = bytesToUtf8(base64ToBytes(outerSig));
    if (!constantTimeEqual(base64ToBytes(innerSigB64), target.signatureBytes)) {
      throw new Error('tlog entry signature mismatch');
    }
    const payloadHashObj = isRecord(content) ? content['payloadHash'] : undefined;
    const hashHex = isRecord(payloadHashObj) ? payloadHashObj['value'] : undefined;
    if (
      typeof hashHex !== 'string' ||
      !constantTimeEqual(hexToBytes(hashHex), expectedPayloadHash)
    ) {
      throw new Error('DSSE payload hash mismatch');
    }
    const entryKey = rekorV1KeyToDer(sigs[0]['publicKey']);
    if (entryKey === null || !constantTimeEqual(entryKey, leafCertDer)) {
      throw new Error('key mismatch');
    }
    return;
  }

  if (entry.kind === 'hashedrekord') {
    if (entry.version === '0.0.1') {
      const sigObj = spec['signature'];
      const sigB64 = isRecord(sigObj) ? sigObj['content'] : undefined;
      if (
        typeof sigB64 !== 'string' ||
        !constantTimeEqual(base64ToBytes(sigB64), target.signatureBytes)
      ) {
        throw new Error('signature mismatch');
      }
      const dataObj = spec['data'];
      const hashObj = isRecord(dataObj) ? dataObj['hash'] : undefined;
      const hashHex = isRecord(hashObj) ? hashObj['value'] : undefined;
      if (
        typeof hashHex !== 'string' ||
        !constantTimeEqual(hexToBytes(hashHex), expectedPaeHash)
      ) {
        throw new Error('digest mismatch');
      }
      const pubObj = isRecord(sigObj) ? sigObj['publicKey'] : undefined;
      const entryKey = rekorV1KeyToDer(isRecord(pubObj) ? pubObj['content'] : undefined);
      if (entryKey === null || !constantTimeEqual(entryKey, leafCertDer)) {
        throw new Error('key mismatch');
      }
      return;
    }

    if (entry.version === '0.0.2') {
      const hrV002 = spec['hashedRekordV002'];
      if (!isRecord(hrV002)) {
        throw new Error('missing hashedRekordV002 spec');
      }
      const sigObj = hrV002['signature'];
      const sigB64 = isRecord(sigObj) ? sigObj['content'] : undefined;
      if (
        typeof sigB64 !== 'string' ||
        !constantTimeEqual(base64ToBytes(sigB64), target.signatureBytes)
      ) {
        throw new Error('signature mismatch');
      }
      const dataObj = hrV002['data'];
      const digestB64 = isRecord(dataObj) ? dataObj['digest'] : undefined;
      if (
        typeof digestB64 !== 'string' ||
        !constantTimeEqual(base64ToBytes(digestB64), expectedPaeHash)
      ) {
        throw new Error('digest mismatch');
      }
      const entryKey = rekorV2VerifierToDer(isRecord(sigObj) ? sigObj['verifier'] : undefined);
      if (entryKey === null || !constantTimeEqual(entryKey, leafCertDer)) {
        throw new Error('key mismatch');
      }
      return;
    }

    throw new Error(`unsupported hashedrekord version: ${entry.version}`);
  }

  throw new Error(`unsupported kind: ${entry.kind}`);
}
