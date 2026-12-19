import { base64ToBytes, concatBytes, constantTimeEqual, utf8ToBytes } from '../bytes.js';
import {
  extractBundleTrustedTime,
  extractFulcioOidcClaimsFromCert,
  type ExtractedBundleTime,
  type ExtractedFulcioOidcClaims,
} from '../oidc.js';
import type { LoadedTrustedRoot, TrustedRootMeta } from '../trust-root.js';
import {
  verifyTLogBody,
  verifyTLogInclusion,
  type DsseSignatureTarget,
  type ParsedTLogEntry,
} from './rekor.js';
import { verifyRFC3161Timestamp, WebRFC3161Timestamp } from './rfc3161.js';
import { verifySignatureWebCrypto } from './webcrypto.js';
import {
  verifyCertificateChain,
  verifySCTs,
  verifySigningCertificateProfile,
  WebX509Certificate,
} from './x509.js';

export const BUNDLE_V03_MEDIA_TYPE = 'application/vnd.dev.sigstore.bundle.v0.3+json' as const;
export const BUNDLE_V03_LEGACY_MEDIA_TYPE =
  'application/vnd.dev.sigstore.bundle+json;version=0.3' as const;
export const IN_TOTO_DSSE_PAYLOAD_TYPE = 'application/vnd.in-toto+json' as const;

const MAX_TLOG_ENTRIES = 32;
const MAX_TSA_TIMESTAMPS = 32;
const MAX_INCLUSION_PROOF_HASHES = 64;

export interface BundleCryptoVerificationSuccess {
  readonly ok: true;
  readonly payloadType: string;
  readonly payloadBytes: Uint8Array;
  readonly algorithms: readonly string[];
  readonly oidc: ExtractedFulcioOidcClaims;
  readonly time: ExtractedBundleTime;
  readonly trustedRootMeta: TrustedRootMeta;
}

export interface BundleCryptoVerificationFailure {
  readonly ok: false;
  readonly reason: string;
  readonly trustedRootMeta: TrustedRootMeta;
}

export type BundleCryptoVerificationResult =
  | BundleCryptoVerificationSuccess
  | BundleCryptoVerificationFailure;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * DSSE Pre-Authentication Encoding (PAE):
 * `DSSEv1 <SP> LEN(type) <SP> type <SP> LEN(payload) <SP> payload`
 */
export function dssePreAuthEncoding(payloadType: string, payload: Uint8Array): Uint8Array {
  const typeBytes = utf8ToBytes(payloadType);
  return concatBytes(
    utf8ToBytes(`DSSEv1 ${typeBytes.length} `),
    typeBytes,
    utf8ToBytes(` ${payload.length} `),
    payload,
  );
}

function parseTLogEntry(raw: unknown): ParsedTLogEntry {
  if (!isRecord(raw)) {
    throw new Error('Invalid tlog entry: expected object');
  }
  const logIndex = raw['logIndex'] !== undefined ? String(raw['logIndex']) : '';
  const logIdObj = raw['logId'];
  const keyIdB64 = isRecord(logIdObj) ? logIdObj['keyId'] : undefined;
  if (typeof keyIdB64 !== 'string' || keyIdB64.length === 0) {
    throw new Error('Invalid tlog entry: missing logId.keyId');
  }
  const kindVersion = raw['kindVersion'];
  if (
    !isRecord(kindVersion) ||
    typeof kindVersion['kind'] !== 'string' ||
    typeof kindVersion['version'] !== 'string'
  ) {
    throw new Error('Invalid tlog entry: missing kindVersion');
  }
  if (typeof raw['canonicalizedBody'] !== 'string') {
    throw new Error('Invalid tlog entry: missing canonicalizedBody');
  }

  const integratedTimeRaw = raw['integratedTime'];
  const integratedTime =
    integratedTimeRaw !== undefined && integratedTimeRaw !== null
      ? String(integratedTimeRaw)
      : null;

  let inclusionPromise: ParsedTLogEntry['inclusionPromise'] = null;
  if (raw['inclusionPromise'] !== undefined && raw['inclusionPromise'] !== null) {
    if (
      !isRecord(raw['inclusionPromise']) ||
      typeof raw['inclusionPromise']['signedEntryTimestamp'] !== 'string'
    ) {
      throw new Error('Invalid tlog entry: malformed inclusionPromise');
    }
    inclusionPromise = {
      signedEntryTimestamp: base64ToBytes(raw['inclusionPromise']['signedEntryTimestamp']),
    };
  }

  let inclusionProof: ParsedTLogEntry['inclusionProof'] = null;
  if (raw['inclusionProof'] !== undefined && raw['inclusionProof'] !== null) {
    const ip = raw['inclusionProof'];
    if (!isRecord(ip)) {
      throw new Error('Invalid tlog entry: malformed inclusionProof');
    }
    const checkpointObj = ip['checkpoint'];
    if (!isRecord(checkpointObj) || typeof checkpointObj['envelope'] !== 'string') {
      throw new Error('Invalid tlog entry: missing inclusionProof.checkpoint.envelope');
    }
    const hashesRaw = ip['hashes'];
    if (!Array.isArray(hashesRaw)) {
      throw new Error('Invalid tlog entry: missing inclusionProof.hashes');
    }
    if (hashesRaw.length > MAX_INCLUSION_PROOF_HASHES) {
      throw new Error(`too many inclusion proof hashes (max ${MAX_INCLUSION_PROOF_HASHES})`);
    }
    const hashes = hashesRaw.map((h) => {
      if (typeof h !== 'string') {
        throw new Error('Invalid tlog entry: non-string inclusionProof hash');
      }
      return base64ToBytes(h);
    });
    inclusionProof = {
      logIndex: ip['logIndex'] !== undefined ? String(ip['logIndex']) : '',
      rootHash: typeof ip['rootHash'] === 'string' ? base64ToBytes(ip['rootHash']) : new Uint8Array(0),
      treeSize: ip['treeSize'] !== undefined ? String(ip['treeSize']) : '',
      hashes,
      checkpointEnvelope: checkpointObj['envelope'],
    };
  }

  return {
    logIndex,
    logId: base64ToBytes(keyIdB64),
    kind: kindVersion['kind'],
    version: kindVersion['version'],
    integratedTime,
    inclusionPromise,
    inclusionProof,
    canonicalizedBody: base64ToBytes(raw['canonicalizedBody']),
  };
}

function hasDuplicateBytes(items: readonly Uint8Array[]): boolean {
  for (let i = 0; i < items.length; i += 1) {
    for (let j = i + 1; j < items.length; j += 1) {
      if (constantTimeEqual(items[i]!, items[j]!)) {
        return true;
      }
    }
  }
  return false;
}

interface VerifiedTimestampItem {
  readonly type: 'timestamp-authority' | 'transparency-log';
  readonly uri?: string;
  readonly logId?: Uint8Array;
  readonly timestamp: Date;
}

function hasDuplicateVerifiedTimestamps(items: readonly VerifiedTimestampItem[]): boolean {
  for (let i = 0; i < items.length; i += 1) {
    for (let j = i + 1; j < items.length; j += 1) {
      const a = items[i]!;
      const b = items[j]!;
      if (a.type !== b.type || a.timestamp.getTime() !== b.timestamp.getTime()) {
        continue;
      }
      if (a.type === 'timestamp-authority' && a.uri === b.uri) {
        return true;
      }
      if (
        a.type === 'transparency-log' &&
        a.logId !== undefined &&
        b.logId !== undefined &&
        constantTimeEqual(a.logId, b.logId)
      ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Default browser-safe cryptographic Sigstore Bundle v0.3 verifier backed strictly
 * by WebCrypto (`crypto.subtle`) and `@noble/hashes` (zero Node built-ins).
 *
 * Parity target: matches `@gitreceipt/verifier-node` (`@sigstore/verify@4.1.5`)
 * with `tlogThreshold: 1, ctlogThreshold: 1, timestampThreshold: 1`.
 */
export async function defaultVerifySigstoreBundleWeb(params: {
  readonly rawBundle: Record<string, unknown>;
  readonly trustedRoot: LoadedTrustedRoot;
}): Promise<BundleCryptoVerificationResult> {
  const { rawBundle, trustedRoot } = params;
  try {
    const rawMediaType = rawBundle['mediaType'];
    if (
      rawMediaType !== BUNDLE_V03_MEDIA_TYPE &&
      rawMediaType !== BUNDLE_V03_LEGACY_MEDIA_TYPE
    ) {
      return {
        ok: false,
        reason: `Unsupported Sigstore bundle mediaType: "${String(rawMediaType ?? '')}" (expected v0.3)`,
        trustedRootMeta: trustedRoot.meta,
      };
    }

    const vm = rawBundle['verificationMaterial'];
    if (!isRecord(vm)) {
      return {
        ok: false,
        reason: 'Missing verificationMaterial in Sigstore bundle',
        trustedRootMeta: trustedRoot.meta,
      };
    }

    // Must be single Fulcio leaf certificate ONLY (reject ambiguous oneof fields per assertBundleLatest)
    if (vm['publicKey'] !== undefined || vm['x509CertificateChain'] !== undefined) {
      return {
        ok: false,
        reason: 'Ambiguous Sigstore verificationMaterial: multiple content fields present',
        trustedRootMeta: trustedRoot.meta,
      };
    }
    if (!isRecord(vm['certificate']) || typeof vm['certificate']['rawBytes'] !== 'string') {
      return {
        ok: false,
        reason: 'Expected Fulcio leaf certificate verification material, got "missing"',
        trustedRootMeta: trustedRoot.meta,
      };
    }

    // Must be DSSE envelope ONLY (reject ambiguous messageSignature + dsseEnvelope)
    if (rawBundle['messageSignature'] !== undefined) {
      return {
        ok: false,
        reason: 'Ambiguous Sigstore bundle content: both dsseEnvelope and messageSignature present',
        trustedRootMeta: trustedRoot.meta,
      };
    }
    const dsseEnv = rawBundle['dsseEnvelope'];
    if (!isRecord(dsseEnv)) {
      return {
        ok: false,
        reason: 'Sigstore bundle content must be a DSSE envelope',
        trustedRootMeta: trustedRoot.meta,
      };
    }
    const payloadType = dsseEnv['payloadType'];
    if (payloadType !== IN_TOTO_DSSE_PAYLOAD_TYPE) {
      return {
        ok: false,
        reason: `Unexpected DSSE payloadType: "${String(payloadType ?? '')}" (expected "${IN_TOTO_DSSE_PAYLOAD_TYPE}")`,
        trustedRootMeta: trustedRoot.meta,
      };
    }
    if (typeof dsseEnv['payload'] !== 'string') {
      return {
        ok: false,
        reason: 'Sigstore bundle DSSE envelope is missing base64 payload',
        trustedRootMeta: trustedRoot.meta,
      };
    }
    const signatures = dsseEnv['signatures'];
    if (
      !Array.isArray(signatures) ||
      signatures.length !== 1 ||
      !isRecord(signatures[0]) ||
      typeof signatures[0]['sig'] !== 'string'
    ) {
      return {
        ok: false,
        reason: 'Sigstore bundle DSSE envelope must contain exactly one signature',
        trustedRootMeta: trustedRoot.meta,
      };
    }

    const payloadBytes = base64ToBytes(dsseEnv['payload']);
    const signatureBytes = base64ToBytes(signatures[0]['sig']);
    const preAuthEncoding = dssePreAuthEncoding(payloadType, payloadBytes);
    const dsseTarget: DsseSignatureTarget = {
      payloadBytes,
      preAuthEncoding,
      signatureBytes,
    };

    const leafCertDer = base64ToBytes(vm['certificate']['rawBytes']);
    const leafCert = WebX509Certificate.parse(leafCertDer);

    // Parse tlogEntries
    const rawTlogEntries = Array.isArray(vm['tlogEntries']) ? vm['tlogEntries'] : [];
    if (rawTlogEntries.length > MAX_TLOG_ENTRIES) {
      throw new Error(`too many tlog entries (max ${MAX_TLOG_ENTRIES})`);
    }
    const tlogEntries = rawTlogEntries.map(parseTLogEntry);

    // Parse RFC 3161 timestamps
    const tvd = isRecord(vm['timestampVerificationData']) ? vm['timestampVerificationData'] : null;
    const rawRfc3161 =
      tvd !== null && Array.isArray(tvd['rfc3161Timestamps']) ? tvd['rfc3161Timestamps'] : [];
    if (rawRfc3161.length > MAX_TSA_TIMESTAMPS) {
      throw new Error(`too many signed timestamps (max ${MAX_TSA_TIMESTAMPS})`);
    }
    const tsaTimestamps: WebRFC3161Timestamp[] = rawRfc3161.map((item) => {
      if (!isRecord(item) || typeof item['signedTimestamp'] !== 'string') {
        throw new Error('Malformed RFC 3161 timestamp entry');
      }
      return WebRFC3161Timestamp.parse(base64ToBytes(item['signedTimestamp']));
    });

    if (hasDuplicateBytes(tsaTimestamps.map((t) => t.rawDer))) {
      throw new Error('duplicate timestamp');
    }

    // 1. Verify timestamps (RFC 3161 TSA + Rekor v1 SET integratedTime)
    const verifiedTimestamps: VerifiedTimestampItem[] = [];
    for (const entry of tlogEntries) {
      if (
        entry.inclusionPromise !== null &&
        entry.integratedTime !== null &&
        entry.integratedTime !== '' &&
        entry.integratedTime !== '0'
      ) {
        if (!/^\d+$/.test(entry.integratedTime)) {
          throw new Error('invalid tlog integratedTime');
        }
        const sec = Number(entry.integratedTime);
        if (!Number.isSafeInteger(sec) || sec <= 0) {
          throw new Error('out-of-range tlog integratedTime');
        }
        const tsDate = new Date(sec * 1000);
        if (Number.isNaN(tsDate.getTime())) {
          throw new Error('invalid tlog integratedTime date');
        }
        verifiedTimestamps.push({
          type: 'transparency-log',
          logId: entry.logId,
          timestamp: tsDate,
        });
      }
    }
    for (const ts of tsaTimestamps) {
      const authority = await verifyRFC3161Timestamp(
        ts,
        signatureBytes,
        trustedRoot.trustMaterial.timestampAuthorities,
      );
      verifiedTimestamps.push({
        type: 'timestamp-authority',
        uri: authority.uri,
        timestamp: ts.signingTime,
      });
    }

    if (hasDuplicateVerifiedTimestamps(verifiedTimestamps)) {
      throw new Error('duplicate timestamp');
    }

    const distinctTimestamps = verifiedTimestamps.filter(
      (ts, idx) =>
        !verifiedTimestamps.slice(0, idx).some((other) => {
          if (ts.type === 'timestamp-authority' && other.type === 'timestamp-authority') {
            return ts.uri === other.uri;
          }
          if (
            ts.type === 'transparency-log' &&
            other.type === 'transparency-log' &&
            ts.logId !== undefined &&
            other.logId !== undefined
          ) {
            return constantTimeEqual(ts.logId, other.logId);
          }
          return false;
        }),
    );
    if (distinctTimestamps.length < 1) {
      throw new Error(`expected 1 timestamps, got ${distinctTimestamps.length}`);
    }

    const allDates = verifiedTimestamps.map((t) => t.timestamp);

    // 2. Verify Fulcio signing certificate profile, chain at EVERY verified timestamp, and CT SCTs
    verifySigningCertificateProfile(leafCert);
    let verifiedPath: WebX509Certificate[] = [];
    for (const tsDate of allDates) {
      verifiedPath = await verifyCertificateChain(
        tsDate,
        leafCert,
        trustedRoot.trustMaterial.certificateAuthorities,
        'code-signing',
      );
    }
    const scts = await verifySCTs(
      verifiedPath[0]!,
      verifiedPath[1],
      trustedRoot.trustMaterial.ctlogs,
    );
    if (hasDuplicateBytes(scts)) {
      throw new Error('duplicate SCT');
    }
    if (scts.length < 1) {
      throw new Error(`expected 1 SCTs, got ${scts.length}`);
    }

    // 3. Verify Rekor tlog entries (reject duplicates, verify inclusion + body binding)
    for (let i = 0; i < tlogEntries.length; i += 1) {
      for (let j = i + 1; j < tlogEntries.length; j += 1) {
        if (
          constantTimeEqual(tlogEntries[i]!.logId, tlogEntries[j]!.logId) &&
          constantTimeEqual(
            tlogEntries[i]!.canonicalizedBody,
            tlogEntries[j]!.canonicalizedBody,
          )
        ) {
          throw new Error('duplicate tlog entry');
        }
      }
    }
    if (tlogEntries.length < 1) {
      throw new Error(`expected 1 tlog entries, got ${tlogEntries.length}`);
    }
    for (const entry of tlogEntries) {
      await verifyTLogInclusion(entry, trustedRoot.trustMaterial.tlogs);
      verifyTLogBody(entry, dsseTarget, leafCert.rawDer);
    }

    // 4. Verify DSSE PAE signature with Fulcio leaf public key via WebCrypto
    const sigOk = await verifySignatureWebCrypto({
      data: preAuthEncoding,
      publicKey: leafCert.parsedPublicKey,
      signature: signatureBytes,
    });
    if (!sigOk) {
      throw new Error('signature verification failed');
    }

    const oidc = extractFulcioOidcClaimsFromCert(leafCert);
    const time = extractBundleTrustedTime(tlogEntries, tsaTimestamps);
    const algorithm = leafCert.parsedPublicKey.policyAlgorithm;

    return {
      ok: true,
      payloadType,
      payloadBytes,
      algorithms: [algorithm],
      oidc,
      time,
      trustedRootMeta: trustedRoot.meta,
    };
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : String(err),
      trustedRootMeta: trustedRoot.meta,
    };
  }
}
