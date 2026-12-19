import {
  BUNDLED_TRUSTED_ROOT_RAW_JSON,
  BUNDLED_TRUSTED_ROOT_SHA256,
} from './bundled-trusted-root-data.js';
import { base64ToBytes, sha256Hex } from './bytes.js';
import { parseSpkiPublicKey, wrapPkcs1RsaToSpki } from './sigstore/webcrypto.js';
import {
  WebX509Certificate,
  type WebCertAuthority,
  type WebTLogAuthority,
} from './sigstore/x509.js';

export const TRUSTED_ROOT_DATE = '2026-12-18' as const;
export const TUF_ROOT_VERSION = '16' as const;
export const TRUSTED_ROOT_FILENAME = 'trusted_root.20261218.json' as const;
export const EXPECTED_TRUSTED_ROOT_MEDIA_TYPE =
  'application/vnd.dev.sigstore.trustedroot+json;version=0.1' as const;

export interface TrustedRootMeta {
  readonly trustedRootDate: string;
  readonly tufRootVersion: string;
  readonly mediaType: string;
  readonly sha256: string;
}

export interface WebTrustMaterial {
  readonly certificateAuthorities: readonly WebCertAuthority[];
  readonly timestampAuthorities: readonly WebCertAuthority[];
  readonly tlogs: readonly WebTLogAuthority[];
  readonly ctlogs: readonly WebTLogAuthority[];
}

export interface LoadedTrustedRoot {
  readonly trustMaterial: WebTrustMaterial;
  readonly meta: TrustedRootMeta;
}

export const DEFAULT_TRUSTED_ROOT_META: TrustedRootMeta = {
  trustedRootDate: TRUSTED_ROOT_DATE,
  tufRootVersion: TUF_ROOT_VERSION,
  mediaType: EXPECTED_TRUSTED_ROOT_MEDIA_TYPE,
  sha256: BUNDLED_TRUSTED_ROOT_SHA256,
};

const BEGINNING_OF_TIME = new Date(0);
const END_OF_TIME = new Date(8_640_000_000_000_000);

const PKCS1_RSA_KEY_DETAILS = new Set<string>([
  'PKCS1_RSA_PKCS1V5',
  'PKIX_RSA_PKCS1V5',
  'PKIX_RSA_PKCS1V15_2048_SHA256',
  'PKIX_RSA_PKCS1V15_3072_SHA256',
  'PKIX_RSA_PKCS1V15_4096_SHA256',
]);

let cachedBundledTrustedRoot: LoadedTrustedRoot | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseTimeRange(raw: unknown): { readonly start: Date; readonly end: Date } {
  if (!isRecord(raw)) {
    return { start: BEGINNING_OF_TIME, end: END_OF_TIME };
  }
  const startRaw = raw['start'];
  const endRaw = raw['end'];
  const start = typeof startRaw === 'string' && startRaw.length > 0 ? new Date(startRaw) : BEGINNING_OF_TIME;
  const end = typeof endRaw === 'string' && endRaw.length > 0 ? new Date(endRaw) : END_OF_TIME;
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    throw new Error('Invalid validFor timestamp in Sigstore trusted root');
  }
  return { start, end };
}

function parseCertAuthority(raw: unknown): WebCertAuthority {
  if (!isRecord(raw)) {
    throw new Error('Invalid CA entry in Sigstore trusted root');
  }
  const uri = typeof raw['uri'] === 'string' ? raw['uri'] : '';
  const certChainObj = raw['certChain'];
  const certsRaw = isRecord(certChainObj) ? certChainObj['certificates'] : undefined;
  if (!Array.isArray(certsRaw) || certsRaw.length === 0) {
    throw new Error('Invalid CA entry: missing certChain.certificates');
  }
  const certChain = certsRaw.map((entry) => {
    if (!isRecord(entry) || typeof entry['rawBytes'] !== 'string') {
      throw new Error('Invalid CA certificate entry: missing rawBytes');
    }
    return WebX509Certificate.parse(base64ToBytes(entry['rawBytes']));
  });
  return {
    uri,
    certChain,
    validFor: parseTimeRange(raw['validFor']),
  };
}

function parseTLogAuthority(raw: unknown): WebTLogAuthority {
  if (!isRecord(raw)) {
    throw new Error('Invalid transparency log entry in Sigstore trusted root');
  }
  const baseUrl = typeof raw['baseUrl'] === 'string' ? raw['baseUrl'] : '';
  const checkpointKeyIdObj = raw['checkpointKeyId'];
  const logIdObj = raw['logId'];
  const keyIdB64 =
    isRecord(checkpointKeyIdObj) && typeof checkpointKeyIdObj['keyId'] === 'string'
      ? checkpointKeyIdObj['keyId']
      : isRecord(logIdObj) && typeof logIdObj['keyId'] === 'string'
        ? logIdObj['keyId']
        : null;
  if (keyIdB64 === null) {
    throw new Error('Invalid transparency log entry: missing logId.keyId');
  }

  const pubKeyObj = raw['publicKey'];
  if (!isRecord(pubKeyObj) || typeof pubKeyObj['rawBytes'] !== 'string') {
    throw new Error('Invalid transparency log entry: missing publicKey.rawBytes');
  }
  const rawKeyBytes = base64ToBytes(pubKeyObj['rawBytes']);
  const keyDetails = typeof pubKeyObj['keyDetails'] === 'string' ? pubKeyObj['keyDetails'] : '';

  let publicKey;
  try {
    publicKey = parseSpkiPublicKey(rawKeyBytes);
  } catch (err) {
    if (PKCS1_RSA_KEY_DETAILS.has(keyDetails)) {
      publicKey = parseSpkiPublicKey(wrapPkcs1RsaToSpki(rawKeyBytes));
    } else {
      throw err;
    }
  }

  return {
    baseUrl,
    logId: base64ToBytes(keyIdB64),
    publicKey,
    validFor: parseTimeRange(pubKeyObj['validFor']),
  };
}

/**
 * Parse and validate an independent Sigstore TrustedRoot JSON document into
 * WebCrypto-ready `WebTrustMaterial`.
 *
 * Hard invariant: callers must ONLY supply trust root material from the verifier's
 * own bundle or explicit trusted options — NEVER from an untrusted snapshot bundle
 * or single-record export.
 */
export function parseTrustedRootJson(
  rawJson: string,
  metaOverrides?: Partial<Pick<TrustedRootMeta, 'trustedRootDate' | 'tufRootVersion'>>,
): LoadedTrustedRoot {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    throw new Error(
      `Invalid Sigstore trusted root JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!isRecord(parsed)) {
    throw new Error('Invalid Sigstore trusted root: expected top-level JSON object');
  }

  const rawCas = parsed['certificateAuthorities'];
  const rawTlogs = parsed['tlogs'];
  const rawCtlogs = parsed['ctlogs'];
  const rawTsas = parsed['timestampAuthorities'];

  if (!Array.isArray(rawCas) || rawCas.length === 0) {
    throw new Error('Invalid Sigstore trusted root: missing Fulcio certificateAuthorities');
  }
  if (!Array.isArray(rawTlogs) || rawTlogs.length === 0) {
    throw new Error('Invalid Sigstore trusted root: missing Rekor tlogs');
  }
  if (!Array.isArray(rawCtlogs) || rawCtlogs.length === 0) {
    throw new Error('Invalid Sigstore trusted root: missing CT logs');
  }
  if (!Array.isArray(rawTsas) || rawTsas.length === 0) {
    throw new Error('Invalid Sigstore trusted root: missing RFC 3161 timestampAuthorities');
  }

  const trustMaterial: WebTrustMaterial = {
    certificateAuthorities: rawCas.map(parseCertAuthority),
    timestampAuthorities: rawTsas.map(parseCertAuthority),
    tlogs: rawTlogs.map(parseTLogAuthority),
    ctlogs: rawCtlogs.map(parseTLogAuthority),
  };

  const mediaType =
    typeof parsed['mediaType'] === 'string' && parsed['mediaType'].length > 0
      ? parsed['mediaType']
      : EXPECTED_TRUSTED_ROOT_MEDIA_TYPE;

  return {
    trustMaterial,
    meta: {
      trustedRootDate: metaOverrides?.trustedRootDate ?? TRUSTED_ROOT_DATE,
      tufRootVersion: metaOverrides?.tufRootVersion ?? TUF_ROOT_VERSION,
      mediaType,
      sha256: sha256Hex(rawJson),
    },
  };
}

/**
 * Load the independent Sigstore Public-Good Trusted Root snapshot frozen with
 * `@gitreceipt/verifier-web` (identical to `trusted_root.20261218.json`).
 */
export function loadBundledTrustedRoot(): LoadedTrustedRoot {
  if (cachedBundledTrustedRoot === null) {
    cachedBundledTrustedRoot = parseTrustedRootJson(BUNDLED_TRUSTED_ROOT_RAW_JSON, {
      trustedRootDate: TRUSTED_ROOT_DATE,
      tufRootVersion: TUF_ROOT_VERSION,
    });
  }
  return cachedBundledTrustedRoot;
}
