import type { Bundle } from '@sigstore/bundle';
import type { ObjectIdentifierValuePair } from '@sigstore/protobuf-specs';
import type { SignedEntity, Signer } from '@sigstore/verify';

/**
 * Fulcio V2 X.509 certificate extension OIDs required by GitReceipt v0.1-lite.
 * All Fulcio V2 extensions (.8–.22) are DER-encoded ASN.1 UTF8String values.
 */
export const FULCIO_OID = {
  issuerV2: '1.3.6.1.4.1.57264.1.8',
  buildSignerUri: '1.3.6.1.4.1.57264.1.9',
  buildSignerDigest: '1.3.6.1.4.1.57264.1.10',
  runnerEnvironment: '1.3.6.1.4.1.57264.1.11',
  sourceRepositoryOwnerId: '1.3.6.1.4.1.57264.1.17',
} as const;

export type TrustedTimeSource = 'rekor-v1-integrated-time' | 'rfc3161-tsa';

export interface ExtractedFulcioOidcClaims {
  readonly issuer: string | null;
  readonly buildSignerUri: string | null;
  readonly buildSignerDigest: string | null;
  readonly runnerEnvironment: string | null;
  readonly sourceRepositoryOwnerId: string | null;
  readonly subjectAlternativeName: string | null;
}

export interface ExtractedBundleTime {
  readonly trustedTimeSource: TrustedTimeSource | null;
  readonly trustedTime: string | null;
  readonly rekorLogIndex: string | null;
  readonly rekorIntegratedTime: string | null;
  readonly allVerifiedTimestamps: readonly string[];
}

const ASN1_TAG_UTF8_STRING = 0x0c;
const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

/**
 * Encode a JavaScript string as an ASN.1 DER UTF8String (tag 0x0c).
 */
export function encodeDerUtf8String(value: string): Buffer {
  const payload = Buffer.from(value, 'utf8');
  if (payload.length < 128) {
    return Buffer.concat([Buffer.from([ASN1_TAG_UTF8_STRING, payload.length]), payload]);
  }
  const lengthBytes: number[] = [];
  let remaining = payload.length;
  while (remaining > 0) {
    lengthBytes.unshift(remaining & 0xff);
    remaining = Math.floor(remaining / 256);
  }
  return Buffer.concat([
    Buffer.from([ASN1_TAG_UTF8_STRING, 0x80 | lengthBytes.length, ...lengthBytes]),
    payload,
  ]);
}

/**
 * Strictly decode an ASN.1 DER UTF8String (tag 0x0c), rejecting indefinite lengths,
 * non-minimal DER length encodings, truncated values, trailing bytes, or invalid UTF-8.
 */
export function decodeDerUtf8String(bytes: Uint8Array): string {
  if (bytes.length < 2) {
    throw new Error('Invalid DER UTF8String: too short');
  }
  if (bytes[0] !== ASN1_TAG_UTF8_STRING) {
    throw new Error(`Invalid DER UTF8String: expected tag 0x0c, got 0x${bytes[0]?.toString(16)}`);
  }

  const firstLenByte = bytes[1];
  if (firstLenByte === undefined) {
    throw new Error('Invalid DER UTF8String: missing length byte');
  }

  let contentOffset: number;
  let contentLength: number;

  if ((firstLenByte & 0x80) === 0) {
    contentLength = firstLenByte;
    contentOffset = 2;
  } else {
    const numLengthOctets = firstLenByte & 0x7f;
    if (numLengthOctets === 0 || numLengthOctets > 4) {
      throw new Error(`Invalid DER UTF8String: unsupported length octets (${numLengthOctets})`);
    }
    if (bytes.length < 2 + numLengthOctets) {
      throw new Error('Invalid DER UTF8String: truncated length octets');
    }
    const firstMultiLenOctet = bytes[2];
    if (firstMultiLenOctet === 0x00) {
      throw new Error('Invalid DER UTF8String: non-minimal DER length encoding');
    }
    contentLength = 0;
    for (let i = 0; i < numLengthOctets; i += 1) {
      const octet = bytes[2 + i];
      if (octet === undefined) {
        throw new Error('Invalid DER UTF8String: missing length octet');
      }
      contentLength = contentLength * 256 + octet;
    }
    if (contentLength < 128) {
      throw new Error('Invalid DER UTF8String: long-form encoding used for short length');
    }
    contentOffset = 2 + numLengthOctets;
  }

  if (bytes.length !== contentOffset + contentLength) {
    throw new Error(
      `Invalid DER UTF8String: expected ${contentOffset + contentLength} bytes, got ${bytes.length}`,
    );
  }

  const contentSlice = bytes.subarray(contentOffset, contentOffset + contentLength);
  return utf8Decoder.decode(contentSlice);
}

/**
 * Parse a dotted OID string (e.g. `1.3.6.1.4.1.57264.1.8`) into integer arcs.
 */
export function parseOidNumbers(oidDotted: string): number[] {
  const parts = oidDotted.split('.');
  if (parts.length < 2) {
    throw new Error(`Invalid OID: "${oidDotted}"`);
  }
  return parts.map((part) => {
    if (!/^\d+$/.test(part)) {
      throw new Error(`Invalid OID arc "${part}" in "${oidDotted}"`);
    }
    return Number(part);
  });
}

/**
 * Construct a Fulcio V2 `ObjectIdentifierValuePair` with DER-encoded UTF8String value.
 */
export function encodeFulcioOidExtension(
  oidDotted: string,
  value: string,
): ObjectIdentifierValuePair {
  return {
    oid: { id: parseOidNumbers(oidDotted) },
    value: encodeDerUtf8String(value),
  };
}

/**
 * Extract Fulcio V2 OIDC extensions directly from X.509 OID pairs (`Signer.identity.oids`).
 * Throws if any required GitReceipt Fulcio OID is duplicated or contains malformed DER.
 */
export function extractFulcioOidcClaimsFromOids(
  oids: readonly ObjectIdentifierValuePair[] | undefined,
  subjectAlternativeName: string | null = null,
): ExtractedFulcioOidcClaims {
  const byOid = new Map<string, Uint8Array>();
  const targetOids = new Set<string>(Object.values(FULCIO_OID));

  for (const entry of oids ?? []) {
    const id = entry.oid?.id;
    if (id === undefined || id.length === 0) {
      continue;
    }
    const dotted = id.join('.');
    if (!targetOids.has(dotted)) {
      continue;
    }
    if (byOid.has(dotted)) {
      throw new Error(`Duplicate Fulcio certificate extension OID: ${dotted}`);
    }
    byOid.set(dotted, entry.value);
  }

  const decodeOptional = (oid: string): string | null => {
    const raw = byOid.get(oid);
    if (raw === undefined) {
      return null;
    }
    return decodeDerUtf8String(raw);
  };

  return {
    issuer: decodeOptional(FULCIO_OID.issuerV2),
    buildSignerUri: decodeOptional(FULCIO_OID.buildSignerUri),
    buildSignerDigest: decodeOptional(FULCIO_OID.buildSignerDigest),
    runnerEnvironment: decodeOptional(FULCIO_OID.runnerEnvironment),
    sourceRepositoryOwnerId: decodeOptional(FULCIO_OID.sourceRepositoryOwnerId),
    subjectAlternativeName,
  };
}

/**
 * Extract Fulcio V2 OIDC extensions from a verified `@sigstore/verify` `Signer['identity']`.
 */
export function extractFulcioOidcClaims(
  identity: Signer['identity'],
): ExtractedFulcioOidcClaims {
  return extractFulcioOidcClaimsFromOids(
    identity?.oids,
    identity?.subjectAlternativeName ?? null,
  );
}

function parseUnixSecondsToIso(secondsText: string): string | null {
  if (!/^\d+$/.test(secondsText)) {
    return null;
  }
  const seconds = Number(secondsText);
  if (!Number.isSafeInteger(seconds) || seconds <= 0) {
    return null;
  }
  const date = new Date(seconds * 1000);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return date.toISOString();
}

/**
 * Extract verified trusted timestamps (`rekor-v1-integrated-time` and/or `rfc3161-tsa`),
 * Rekor log index, and Rekor v1 integrated time from a verified Sigstore bundle.
 *
 * Only call this AFTER `@sigstore/verify` `Verifier.verify(signedEntity)` has succeeded
 * so every extracted timestamp has already passed cryptographic & trust-chain verification.
 */
export function extractBundleTrustedTime(
  bundle: Bundle,
  signedEntity: SignedEntity,
): ExtractedBundleTime {
  const tlogEntries = bundle.verificationMaterial.tlogEntries;
  const firstEntry = tlogEntries[0];
  const rekorLogIndex =
    firstEntry !== undefined &&
    firstEntry.logIndex !== undefined &&
    firstEntry.logIndex !== ''
      ? String(firstEntry.logIndex)
      : null;

  const rekorV1Times: string[] = [];
  for (const entry of tlogEntries) {
    // Only Rekor v1 entries carrying an inclusionPromise (SET) yield a verified tlog timestamp.
    if (
      entry.inclusionPromise !== undefined &&
      entry.integratedTime !== undefined &&
      entry.integratedTime !== '' &&
      entry.integratedTime !== '0'
    ) {
      const iso = parseUnixSecondsToIso(entry.integratedTime);
      if (iso !== null) {
        rekorV1Times.push(iso);
      }
    }
  }

  const tsaTimes: string[] = [];
  for (const ts of signedEntity.timestamps) {
    if (ts.$case === 'timestamp-authority') {
      const signingTime = ts.timestamp.signingTime;
      if (!Number.isNaN(signingTime.getTime())) {
        tsaTimes.push(signingTime.toISOString());
      }
    }
  }

  const rekorIntegratedTime = rekorV1Times[0] ?? null;
  const firstTsaTime = tsaTimes[0] ?? null;
  const allVerifiedTimestamps = [...rekorV1Times, ...tsaTimes];

  let trustedTimeSource: TrustedTimeSource | null = null;
  let trustedTime: string | null = null;

  if (rekorIntegratedTime !== null) {
    trustedTimeSource = 'rekor-v1-integrated-time';
    trustedTime = rekorIntegratedTime;
  } else if (firstTsaTime !== null) {
    trustedTimeSource = 'rfc3161-tsa';
    trustedTime = firstTsaTime;
  }

  return {
    trustedTimeSource,
    trustedTime,
    rekorLogIndex,
    rekorIntegratedTime,
    allVerifiedTimestamps,
  };
}
