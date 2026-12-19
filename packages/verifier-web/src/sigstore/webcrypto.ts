import { concatBytes, toArrayBuffer } from '../bytes.js';
import { ASN1Node, encodeDerLength } from './asn1.js';

export type HashAlgorithmName = 'sha256' | 'sha384' | 'sha512';

const OID_EC_PUBLIC_KEY = '1.2.840.10045.2.1';
const OID_PRIME256V1 = '1.2.840.10045.3.1.7';
const OID_SECP384R1 = '1.3.132.0.34';
const OID_SECP521R1 = '1.3.132.0.35';
export const OID_ED25519 = '1.3.101.112';
export const OID_RSA_ENCRYPTION = '1.2.840.113549.1.1.1';
export const OID_RSASSA_PSS = '1.2.840.113549.1.1.10';

export const ECDSA_SIGNATURE_ALGOS: Readonly<Record<string, HashAlgorithmName>> = {
  '1.2.840.10045.4.3.2': 'sha256',
  '1.2.840.10045.4.3.3': 'sha384',
  '1.2.840.10045.4.3.4': 'sha512',
};

export const RSA_SIGNATURE_ALGOS: Readonly<Record<string, HashAlgorithmName>> = {
  '1.2.840.113549.1.1.11': 'sha256',
  '1.2.840.113549.1.1.12': 'sha384',
  '1.2.840.113549.1.1.13': 'sha512',
};

export const SHA2_HASH_ALGOS: Readonly<Record<string, HashAlgorithmName>> = {
  '2.16.840.1.101.3.4.2.1': 'sha256',
  '2.16.840.1.101.3.4.2.2': 'sha384',
  '2.16.840.1.101.3.4.2.3': 'sha512',
};

export type ParsedPublicKeyInfo =
  | {
      readonly kind: 'ec';
      readonly namedCurve: 'P-256' | 'P-384' | 'P-521';
      readonly coordBytes: 32 | 48 | 66;
      readonly spkiDer: Uint8Array;
      readonly policyAlgorithm: 'ecdsa-p256-sha256' | 'ecdsa-p384-sha384' | 'ecdsa-p521-sha512';
    }
  | {
      readonly kind: 'ed25519';
      readonly rawPublicKey: Uint8Array;
      readonly spkiDer: Uint8Array;
      readonly policyAlgorithm: 'ed25519';
    }
  | {
      readonly kind: 'rsa';
      readonly rsaScheme: 'RSASSA-PKCS1-v1_5' | 'RSA-PSS';
      readonly spkiDer: Uint8Array;
      readonly policyAlgorithm: 'rsa-sha256' | 'rsa-pss-sha256';
    };

// Ed25519 field prime p = 2^255 - 19, subgroup order L (RFC 8032 §5.1)
const ED25519_P = (1n << 255n) - 19n;
const ED25519_L = (1n << 252n) + 27742317777372353535851937790883648493n;

function mod(a: bigint, m: bigint): bigint {
  const r = a % m;
  return r >= 0n ? r : r + m;
}

function modPow(base: bigint, exp: bigint, m: bigint): bigint {
  let result = 1n;
  let b = mod(base, m);
  let e = exp;
  while (e > 0n) {
    if ((e & 1n) === 1n) {
      result = (result * b) % m;
    }
    b = (b * b) % m;
    e >>= 1n;
  }
  return result;
}

const ED25519_D = mod(-121665n * modPow(121666n, ED25519_P - 2n, ED25519_P), ED25519_P);
const ED25519_ORDER_8_Y = BigInt(
  '0x7a03ac9277fdc74ec6cc392cfa53202a0f67100d760b3cba4fd84d3d706a17c7',
);
const ED25519_SMALL_ORDER_Y = new Set<bigint>([
  0n,
  1n,
  ED25519_P - 1n,
  ED25519_ORDER_8_Y,
  ED25519_P - ED25519_ORDER_8_Y,
]);

/**
 * Reject small-order, non-canonical (>= p), and off-curve Ed25519 encoded points
 * so verification behavior matches `@sigstore/core` across all WebCrypto backends.
 */
export function isValidEd25519Point(encoded: Uint8Array): boolean {
  if (encoded.length !== 32) {
    return false;
  }
  let y = 0n;
  for (let i = 31; i >= 0; i -= 1) {
    const raw = encoded[i]!;
    const byte = i === 31 ? raw & 0x7f : raw;
    y = (y << 8n) | BigInt(byte);
  }
  if (y >= ED25519_P) {
    return false;
  }
  if (ED25519_SMALL_ORDER_Y.has(y)) {
    return false;
  }
  const y2 = mod(y * y, ED25519_P);
  const u = mod(y2 - 1n, ED25519_P);
  const v = mod(ED25519_D * y2 + 1n, ED25519_P);
  const x2 = mod(u * modPow(v, ED25519_P - 2n, ED25519_P), ED25519_P);
  return modPow(x2, (ED25519_P - 1n) / 2n, ED25519_P) === 1n;
}

export function isValidEd25519Signature(signature: Uint8Array): boolean {
  if (signature.length !== 64) {
    return false;
  }
  if (!isValidEd25519Point(signature.subarray(0, 32))) {
    return false;
  }
  // RFC 8032 §5.1.7: enforce canonical scalar S < L (little-endian bytes 32..63)
  let s = 0n;
  for (let i = 63; i >= 32; i -= 1) {
    s = (s << 8n) | BigInt(signature[i]!);
  }
  return s < ED25519_L;
}

/**
 * Wrap a PKCS#1 RSAPublicKey DER into an X.509 SubjectPublicKeyInfo (SPKI) DER
 * so WebCrypto `importKey('spki', ...)` can load it.
 */
export function wrapPkcs1RsaToSpki(pkcs1Der: Uint8Array): Uint8Array {
  // AlgorithmIdentifier: SEQUENCE { OID 1.2.840.113549.1.1.1, NULL }
  const algId = new Uint8Array([
    0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00,
  ]);
  const bitStringBody = concatBytes(new Uint8Array([0x00]), pkcs1Der);
  const bitString = concatBytes(
    new Uint8Array([0x03]),
    encodeDerLength(bitStringBody.length),
    bitStringBody,
  );
  const seqBody = concatBytes(algId, bitString);
  return concatBytes(new Uint8Array([0x30]), encodeDerLength(seqBody.length), seqBody);
}

/**
 * Parse a DER-encoded X.509 `SubjectPublicKeyInfo` and validate its algorithm parameters.
 */
export function parseSpkiPublicKey(spkiDer: Uint8Array): ParsedPublicKeyInfo {
  const root = ASN1Node.parseDER(spkiDer);
  if (!root.tag.isSequence() || root.subs.length !== 2) {
    throw new Error('Invalid SPKI: expected SEQUENCE of 2 elements');
  }
  const algSeq = root.subs[0]!;
  const pubKeyBits = root.subs[1]!;
  if (!algSeq.tag.isSequence() || algSeq.subs.length < 1 || !pubKeyBits.tag.isBitString()) {
    throw new Error('Invalid SPKI: malformed AlgorithmIdentifier or subjectPublicKey');
  }
  const algOid = algSeq.subs[0]!.toOID();

  if (algOid === OID_EC_PUBLIC_KEY) {
    if (algSeq.subs.length !== 2 || !algSeq.subs[1]!.tag.isOID()) {
      throw new Error('Invalid EC SPKI: expected exact namedCurve OID parameter');
    }
    const curveOid = algSeq.subs[1]!.toOID();
    if (curveOid === OID_PRIME256V1) {
      return {
        kind: 'ec',
        namedCurve: 'P-256',
        coordBytes: 32,
        spkiDer,
        policyAlgorithm: 'ecdsa-p256-sha256',
      };
    }
    if (curveOid === OID_SECP384R1) {
      return {
        kind: 'ec',
        namedCurve: 'P-384',
        coordBytes: 48,
        spkiDer,
        policyAlgorithm: 'ecdsa-p384-sha384',
      };
    }
    if (curveOid === OID_SECP521R1) {
      return {
        kind: 'ec',
        namedCurve: 'P-521',
        coordBytes: 66,
        spkiDer,
        policyAlgorithm: 'ecdsa-p521-sha512',
      };
    }
    throw new Error(`Unsupported EC named curve OID: ${curveOid}`);
  }

  if (algOid === OID_ED25519) {
    if (algSeq.subs.length !== 1) {
      throw new Error('Invalid Ed25519 SPKI: unexpected algorithm parameters');
    }
    const rawKey = pubKeyBits.toBitStringBytes();
    if (rawKey.length !== 32 || !isValidEd25519Point(rawKey)) {
      throw new Error('Invalid Ed25519 public key: small-order, non-canonical or off-curve point');
    }
    return {
      kind: 'ed25519',
      rawPublicKey: rawKey,
      spkiDer,
      policyAlgorithm: 'ed25519',
    };
  }

  if (algOid === OID_RSA_ENCRYPTION) {
    return {
      kind: 'rsa',
      rsaScheme: 'RSASSA-PKCS1-v1_5',
      spkiDer,
      policyAlgorithm: 'rsa-sha256',
    };
  }

  if (algOid === OID_RSASSA_PSS) {
    return {
      kind: 'rsa',
      rsaScheme: 'RSA-PSS',
      spkiDer,
      policyAlgorithm: 'rsa-pss-sha256',
    };
  }

  throw new Error(`Unsupported SPKI algorithm OID: ${algOid}`);
}

/**
 * Strictly convert an ASN.1 DER ECDSA signature (`SEQUENCE { INTEGER r, INTEGER s }`)
 * into WebCrypto's fixed-width IEEE P1363 format (`r || s`, each `coordBytes` big-endian).
 */
export function ecdsaDerToP1363(derSig: Uint8Array, coordBytes: 32 | 48 | 66): Uint8Array {
  const seq = ASN1Node.parseDER(derSig);
  if (!seq.tag.isSequence() || seq.subs.length !== 2) {
    throw new Error('Invalid DER ECDSA signature: expected SEQUENCE of 2 integers');
  }
  const rBytes = seq.subs[0]!.toPositiveIntegerBytes();
  const sBytes = seq.subs[1]!.toPositiveIntegerBytes();

  if (rBytes.length === 0 || sBytes.length === 0) {
    throw new Error('Invalid DER ECDSA signature: empty r or s');
  }
  if (rBytes.length > coordBytes || sBytes.length > coordBytes) {
    throw new Error('Invalid DER ECDSA signature: r or s exceeds curve coordinate width');
  }
  // Reject zero r or s
  if (rBytes.every((b) => b === 0) || sBytes.every((b) => b === 0)) {
    throw new Error('Invalid DER ECDSA signature: r or s is zero');
  }

  const out = new Uint8Array(coordBytes * 2);
  out.set(rBytes, coordBytes - rBytes.length);
  out.set(sBytes, coordBytes * 2 - sBytes.length);
  return out;
}

function toWebCryptoHash(hash: HashAlgorithmName): 'SHA-256' | 'SHA-384' | 'SHA-512' {
  switch (hash) {
    case 'sha256':
      return 'SHA-256';
    case 'sha384':
      return 'SHA-384';
    case 'sha512':
      return 'SHA-512';
  }
}

function getSubtleCrypto(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (subtle === undefined) {
    throw new Error('WebCrypto SubtleCrypto is unavailable in this environment');
  }
  return subtle;
}

/**
 * Verify a cryptographic signature over `data` using a parsed SPKI public key via WebCrypto.
 *
 * - ECDSA signatures MUST be ASN.1 DER `SEQUENCE { INTEGER r, INTEGER s }` (converted strictly to P1363).
 * - Ed25519 signatures MUST be 64 bytes with canonical non-small-order `R`.
 * - Returns `false` on any malformed signature or cryptographic mismatch (never throws for bad sig).
 */
export async function verifySignatureWebCrypto(params: {
  readonly data: Uint8Array;
  readonly publicKey: ParsedPublicKeyInfo;
  readonly signature: Uint8Array;
  readonly hashAlgorithm?: HashAlgorithmName;
}): Promise<boolean> {
  const { data, publicKey, signature, hashAlgorithm } = params;
  const subtle = getSubtleCrypto();

  try {
    if (publicKey.kind === 'ec') {
      const hash = toWebCryptoHash(hashAlgorithm ?? 'sha256');
      const p1363Sig = ecdsaDerToP1363(signature, publicKey.coordBytes);
      const cryptoKey = await subtle.importKey(
        'spki',
        toArrayBuffer(publicKey.spkiDer),
        { name: 'ECDSA', namedCurve: publicKey.namedCurve },
        false,
        ['verify'],
      );
      return await subtle.verify(
        { name: 'ECDSA', hash },
        cryptoKey,
        toArrayBuffer(p1363Sig),
        toArrayBuffer(data),
      );
    }

    if (publicKey.kind === 'ed25519') {
      if (!isValidEd25519Point(publicKey.rawPublicKey) || !isValidEd25519Signature(signature)) {
        return false;
      }
      const cryptoKey = await subtle.importKey(
        'spki',
        toArrayBuffer(publicKey.spkiDer),
        { name: 'Ed25519' },
        false,
        ['verify'],
      );
      return await subtle.verify(
        'Ed25519',
        cryptoKey,
        toArrayBuffer(signature),
        toArrayBuffer(data),
      );
    }

    // RSA
    const hash = toWebCryptoHash(hashAlgorithm ?? 'sha256');
    if (publicKey.rsaScheme === 'RSASSA-PKCS1-v1_5') {
      const cryptoKey = await subtle.importKey(
        'spki',
        toArrayBuffer(publicKey.spkiDer),
        { name: 'RSASSA-PKCS1-v1_5', hash },
        false,
        ['verify'],
      );
      return await subtle.verify(
        'RSASSA-PKCS1-v1_5',
        cryptoKey,
        toArrayBuffer(signature),
        toArrayBuffer(data),
      );
    }

    const saltLength = hash === 'SHA-256' ? 32 : hash === 'SHA-384' ? 48 : 64;
    const cryptoKey = await subtle.importKey(
      'spki',
      toArrayBuffer(publicKey.spkiDer),
      { name: 'RSA-PSS', hash },
      false,
      ['verify'],
    );
    return await subtle.verify(
      { name: 'RSA-PSS', saltLength },
      cryptoKey,
      toArrayBuffer(signature),
      toArrayBuffer(data),
    );
  } catch {
    return false;
  }
}
