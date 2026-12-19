import { bytesToUtf8, concatBytes, utf8ToBytes } from './bytes.js';
import type { ParsedTLogEntry } from './sigstore/rekor.js';
import type { WebRFC3161Timestamp } from './sigstore/rfc3161.js';
import type { WebX509Certificate } from './sigstore/x509.js';

/**
 * Fulcio V2 X.509 certificate extension OIDs required by GitReceipt.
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

export interface OidValuePair {
  readonly oid: string;
  readonly value: Uint8Array;
}

const ASN1_TAG_UTF8_STRING = 0x0c;

/**
 * Encode a JavaScript string as an ASN.1 DER UTF8String (tag 0x0c).
 */
export function encodeDerUtf8String(value: string): Uint8Array {
  const payload = utf8ToBytes(value);
  if (payload.length < 128) {
    return concatBytes(new Uint8Array([ASN1_TAG_UTF8_STRING, payload.length]), payload);
  }
  const lengthBytes: number[] = [];
  let remaining = payload.length;
  while (remaining > 0) {
    lengthBytes.unshift(remaining & 0xff);
    remaining = Math.floor(remaining / 256);
  }
  return concatBytes(
    new Uint8Array([ASN1_TAG_UTF8_STRING, 0x80 | lengthBytes.length, ...lengthBytes]),
    payload,
  );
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
    if (bytes[2] === 0x00) {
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

  return bytesToUtf8(bytes.subarray(contentOffset, contentOffset + contentLength));
}

export function extractFulcioOidcClaimsFromOids(
  oids: readonly OidValuePair[],
  subjectAlternativeName: string | null = null,
): ExtractedFulcioOidcClaims {
  const byOid = new Map<string, Uint8Array>();
  const targetOids = new Set<string>(Object.values(FULCIO_OID));

  for (const entry of oids) {
    if (!targetOids.has(entry.oid)) {
      continue;
    }
    if (byOid.has(entry.oid)) {
      throw new Error(`Duplicate Fulcio certificate extension OID: ${entry.oid}`);
    }
    byOid.set(entry.oid, entry.value);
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

export function extractFulcioOidcClaimsFromCert(
  cert: WebX509Certificate,
): ExtractedFulcioOidcClaims {
  const pairs: OidValuePair[] = cert.extensions.map((ext) => ({
    oid: ext.oid,
    value: ext.rawValue,
  }));
  return extractFulcioOidcClaimsFromOids(pairs, cert.subjectAltName);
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

export function extractBundleTrustedTime(
  tlogEntries: readonly ParsedTLogEntry[],
  tsaTimestamps: readonly WebRFC3161Timestamp[],
): ExtractedBundleTime {
  const firstEntry = tlogEntries[0];
  const rekorLogIndex =
    firstEntry !== undefined && firstEntry.logIndex !== '' ? firstEntry.logIndex : null;

  const rekorV1Times: string[] = [];
  for (const entry of tlogEntries) {
    if (
      entry.inclusionPromise !== null &&
      entry.integratedTime !== null &&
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
  for (const ts of tsaTimestamps) {
    const signingTime = ts.signingTime;
    if (!Number.isNaN(signingTime.getTime())) {
      tsaTimes.push(signingTime.toISOString());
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
