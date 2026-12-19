import type { KeyObject } from 'node:crypto';

import {
  assertBundleLatest,
  BUNDLE_V03_LEGACY_MEDIA_TYPE,
  BUNDLE_V03_MEDIA_TYPE,
  bundleFromJSON,
  isBundleWithDsseEnvelope,
} from '@sigstore/bundle';
import { toSignedEntity, Verifier } from '@sigstore/verify';

import {
  computeHeadBundleDigest,
  DEFAULT_ALGORITHM_POLICY,
  evaluateCollectorTrust,
  evaluateSignatureAlgorithm,
  GITHUB_OIDC_ISSUER,
  LedgerHeadEnvelopeSchema,
  LedgerHeadStatementSchema,
  type AlgorithmPolicy,
  type LedgerHeadEnvelope,
  type LedgerHeadStatement,
  type VerificationReport,
} from '@gitreceipt/protocol';

import {
  extractBundleTrustedTime,
  extractFulcioOidcClaims,
  type ExtractedBundleTime,
  type ExtractedFulcioOidcClaims,
} from './oidc.js';
import {
  loadBundledTrustedRoot,
  type LoadedTrustedRoot,
  type TrustedRootMeta,
} from './trust-root.js';

export const IN_TOTO_DSSE_PAYLOAD_TYPE = 'application/vnd.in-toto+json' as const;
export const REQUIRED_RUNNER_ENVIRONMENT = 'github-hosted' as const;
export const MAX_TRUSTED_TIME_SKEW_SECONDS = 1800 as const;
export const MAX_TRUSTED_TIME_SKEW_MS = MAX_TRUSTED_TIME_SKEW_SECONDS * 1000;

export interface CurrentRunnerOidc {
  readonly workflowRef: string;
  readonly workflowSha: string;
}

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

export type BundleVerifierFn = (params: {
  readonly rawBundle: Record<string, unknown>;
  readonly trustedRoot: LoadedTrustedRoot;
}) => BundleCryptoVerificationResult;

export interface VerifyHeadOptions {
  /** Independent algorithm & collector allowlist policy. Defaults to DEFAULT_ALGORITHM_POLICY. */
  readonly policy?: AlgorithmPolicy;
  /** Independent Sigstore trusted root. Defaults to loadBundledTrustedRoot(). */
  readonly trustedRoot?: LoadedTrustedRoot;
  /** Optional expected contributor GitHub numeric userId. */
  readonly expectedContributorUserId?: number;
  /** Optional Day-2 collector self-verification OIDC identity (IMPLEMENTATION_PLAN §2.5). */
  readonly currentRunnerOidc?: CurrentRunnerOidc | null;
  /** Injectable cryptographic verifier for deterministic unit tests. Defaults to real `@sigstore/verify`. */
  readonly bundleVerifier?: BundleVerifierFn;
  /** Optional clock override for report timestamps. */
  readonly now?: Date | string;
  /**
   * Optional online-confirmed Bitcoin block height (from OTS temporal anchor) for
   * time-aware collector revocation (`untrustedFromBitcoinHeight`) and algorithm sunset.
   * Ignored unless `anchorConfirmed === true`.
   */
  readonly bitcoinBlockHeight?: number | null;
  /**
   * Whether `bitcoinBlockHeight` is online-confirmed (`temporalAnchor.status === 'confirmed'`).
   * MUST be `false` (or omitted) for `confirmed_offline` / `pending` / `missing` anchors so
   * uncorroborated headers can never bypass revocation or algorithm sunset.
   */
  readonly anchorConfirmed?: boolean;
}

export type CollectorIntegrityDimension =
  VerificationReport['dimensions']['collectorIntegrity'];
export type CryptographicSignatureDimension =
  VerificationReport['dimensions']['cryptographicSignature'];

export interface LedgerHeadVerificationResult {
  readonly ok: boolean;
  readonly failureReason: string | null;
  readonly headEnvelope: LedgerHeadEnvelope | null;
  readonly headStatement: LedgerHeadStatement | null;
  readonly headDigest: string | null;
  readonly oidc: ExtractedFulcioOidcClaims | null;
  readonly collectorIntegrity: CollectorIntegrityDimension;
  readonly cryptographicSignature: CryptographicSignatureDimension;
  readonly warnings: readonly string[];
}

const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

/**
 * Map a verified Node `KeyObject` to the GitReceipt algorithm policy identifier.
 */
export function detectSigningKeyAlgorithm(key: KeyObject): string {
  const keyType = key.asymmetricKeyType;
  if (keyType === 'ec') {
    const curve = key.asymmetricKeyDetails?.namedCurve;
    if (curve === 'prime256v1' || curve === 'P-256') {
      return 'ecdsa-p256-sha256';
    }
    if (curve === 'secp384r1' || curve === 'P-384') {
      return 'ecdsa-p384-sha384';
    }
    if (curve === 'secp521r1' || curve === 'P-521') {
      return 'ecdsa-p521-sha512';
    }
    return `ecdsa-${curve ?? 'unknown'}`;
  }
  if (keyType === 'ed25519') {
    return 'ed25519';
  }
  if (keyType === 'rsa' || keyType === 'rsa-pss') {
    return `${keyType}-sha256`;
  }
  return `unknown-${keyType ?? 'key'}`;
}

/**
 * Default cryptographic Sigstore Bundle v0.3 verifier backed by `@sigstore/verify@4.1.5`
 * and an independent Sigstore Trusted Root.
 */
export function defaultVerifySigstoreBundle(params: {
  readonly rawBundle: Record<string, unknown>;
  readonly trustedRoot: LoadedTrustedRoot;
}): BundleCryptoVerificationResult {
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

    const bundle = bundleFromJSON(rawBundle);

    if (
      bundle.mediaType !== BUNDLE_V03_MEDIA_TYPE &&
      bundle.mediaType !== BUNDLE_V03_LEGACY_MEDIA_TYPE
    ) {
      return {
        ok: false,
        reason: `Unsupported Sigstore bundle mediaType: "${bundle.mediaType}" (expected v0.3)`,
        trustedRootMeta: trustedRoot.meta,
      };
    }

    assertBundleLatest(bundle);

    if (bundle.verificationMaterial.content.$case !== 'certificate') {
      return {
        ok: false,
        reason: `Expected Fulcio leaf certificate verification material, got "${bundle.verificationMaterial.content.$case}"`,
        trustedRootMeta: trustedRoot.meta,
      };
    }

    if (!isBundleWithDsseEnvelope(bundle)) {
      return {
        ok: false,
        reason: 'Sigstore bundle content must be a DSSE envelope',
        trustedRootMeta: trustedRoot.meta,
      };
    }

    const { dsseEnvelope } = bundle.content;
    if (dsseEnvelope.payloadType !== IN_TOTO_DSSE_PAYLOAD_TYPE) {
      return {
        ok: false,
        reason: `Unexpected DSSE payloadType: "${dsseEnvelope.payloadType}" (expected "${IN_TOTO_DSSE_PAYLOAD_TYPE}")`,
        trustedRootMeta: trustedRoot.meta,
      };
    }

    const signedEntity = toSignedEntity(bundle);
    const verifier = new Verifier(trustedRoot.trustMaterial, {
      tlogThreshold: 1,
      ctlogThreshold: 1,
      timestampThreshold: 1,
    });
    const signer = verifier.verify(signedEntity);

    const oidc = extractFulcioOidcClaims(signer.identity);
    const time = extractBundleTrustedTime(bundle, signedEntity);
    const algorithm = detectSigningKeyAlgorithm(signer.key);

    return {
      ok: true,
      payloadType: dsseEnvelope.payloadType,
      payloadBytes: new Uint8Array(dsseEnvelope.payload),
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

function makeFailedSignatureDimension(
  trustedRootMeta: TrustedRootMeta,
  overrides?: Partial<CryptographicSignatureDimension>,
): CryptographicSignatureDimension {
  return {
    status: overrides?.status ?? 'fail',
    algorithms: overrides?.algorithms ?? [],
    trustedTimeSource: overrides?.trustedTimeSource ?? null,
    trustedTime: overrides?.trustedTime ?? null,
    rekorLogIndex: overrides?.rekorLogIndex ?? null,
    rekorIntegratedTime: overrides?.rekorIntegratedTime ?? null,
    tufRootVersion: trustedRootMeta.tufRootVersion,
    trustedRootDate: trustedRootMeta.trustedRootDate,
  };
}

function makeFailedCollectorDimension(
  reason: string,
  overrides?: Partial<CollectorIntegrityDimension>,
): CollectorIntegrityDimension {
  return {
    status: 'fail',
    collectorStatus: overrides?.collectorStatus ?? 'unknown',
    reason,
    runnerEnvironment: overrides?.runnerEnvironment ?? null,
    workflowSha: overrides?.workflowSha ?? null,
    ownerMatchesContributor: overrides?.ownerMatchesContributor ?? false,
  };
}

/**
 * Verify a signed `ledger/head.json` envelope end-to-end:
 * 1. Envelope schema validation
 * 2. Sigstore bundle v0.3 + DSSE payloadType + Rekor v1/v2 / RFC 3161 TSA crypto verification
 * 3. In-toto LedgerHeadStatement decoding & validation
 * 4. Signature algorithm policy check
 * 5. All 5 Fulcio V2 OIDC claims (Issuer .8, Runner .11, Owner ID .17, Build Signer URI .9 & Digest .10 with collector policy + Day-2 self-trust, and 30-min trusted-time window)
 */
export function verifyLedgerHeadBundle(
  rawHeadEnvelope: unknown,
  options: VerifyHeadOptions = {},
): LedgerHeadVerificationResult {
  const policy = options.policy ?? DEFAULT_ALGORITHM_POLICY;
  const trustedRoot = options.trustedRoot ?? loadBundledTrustedRoot();
  const bundleVerifier = options.bundleVerifier ?? defaultVerifySigstoreBundle;

  const parsedEnvelope = LedgerHeadEnvelopeSchema.safeParse(rawHeadEnvelope);
  if (!parsedEnvelope.success) {
    const issueMsg = parsedEnvelope.error.issues
      .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
      .join('; ');
    return {
      ok: false,
      failureReason: 'invalid_head_envelope',
      headEnvelope: null,
      headStatement: null,
      headDigest: null,
      oidc: null,
      collectorIntegrity: makeFailedCollectorDimension('invalid_head_envelope'),
      cryptographicSignature: makeFailedSignatureDimension(trustedRoot.meta),
      warnings: [`HEAD_ENVELOPE_INVALID:${issueMsg}`],
    };
  }

  const headEnvelope = parsedEnvelope.data;
  const headDigest = computeHeadBundleDigest(headEnvelope);

  const cryptoResult = bundleVerifier({
    rawBundle: headEnvelope.bundle,
    trustedRoot,
  });

  if (!cryptoResult.ok) {
    return {
      ok: false,
      failureReason: 'sigstore_verification_failed',
      headEnvelope,
      headStatement: null,
      headDigest,
      oidc: null,
      collectorIntegrity: makeFailedCollectorDimension('sigstore_verification_failed'),
      cryptographicSignature: makeFailedSignatureDimension(cryptoResult.trustedRootMeta),
      warnings: [`SIGSTORE_VERIFY_FAILED:${cryptoResult.reason}`],
    };
  }

  if (cryptoResult.payloadType !== IN_TOTO_DSSE_PAYLOAD_TYPE) {
    return {
      ok: false,
      failureReason: 'invalid_dsse_payload_type',
      headEnvelope,
      headStatement: null,
      headDigest,
      oidc: cryptoResult.oidc,
      collectorIntegrity: makeFailedCollectorDimension('invalid_dsse_payload_type', {
        runnerEnvironment: cryptoResult.oidc.runnerEnvironment,
        workflowSha: cryptoResult.oidc.buildSignerDigest,
      }),
      cryptographicSignature: makeFailedSignatureDimension(cryptoResult.trustedRootMeta, {
        algorithms: [...cryptoResult.algorithms],
        trustedTimeSource: cryptoResult.time.trustedTimeSource,
        trustedTime: cryptoResult.time.trustedTime,
        rekorLogIndex: cryptoResult.time.rekorLogIndex,
        rekorIntegratedTime: cryptoResult.time.rekorIntegratedTime,
      }),
      warnings: [`INVALID_DSSE_PAYLOAD_TYPE:${cryptoResult.payloadType}`],
    };
  }

  let decodedPayloadJson: unknown;
  try {
    decodedPayloadJson = JSON.parse(utf8Decoder.decode(cryptoResult.payloadBytes));
  } catch (err) {
    return {
      ok: false,
      failureReason: 'invalid_head_payload_json',
      headEnvelope,
      headStatement: null,
      headDigest,
      oidc: cryptoResult.oidc,
      collectorIntegrity: makeFailedCollectorDimension('invalid_head_payload_json', {
        runnerEnvironment: cryptoResult.oidc.runnerEnvironment,
        workflowSha: cryptoResult.oidc.buildSignerDigest,
      }),
      cryptographicSignature: makeFailedSignatureDimension(cryptoResult.trustedRootMeta, {
        algorithms: [...cryptoResult.algorithms],
        trustedTimeSource: cryptoResult.time.trustedTimeSource,
        trustedTime: cryptoResult.time.trustedTime,
        rekorLogIndex: cryptoResult.time.rekorLogIndex,
        rekorIntegratedTime: cryptoResult.time.rekorIntegratedTime,
      }),
      warnings: [
        `INVALID_HEAD_PAYLOAD_JSON:${err instanceof Error ? err.message : String(err)}`,
      ],
    };
  }

  const parsedStatement = LedgerHeadStatementSchema.safeParse(decodedPayloadJson);
  if (!parsedStatement.success) {
    const issueMsg = parsedStatement.error.issues
      .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
      .join('; ');
    return {
      ok: false,
      failureReason: 'invalid_head_statement',
      headEnvelope,
      headStatement: null,
      headDigest,
      oidc: cryptoResult.oidc,
      collectorIntegrity: makeFailedCollectorDimension('invalid_head_statement', {
        runnerEnvironment: cryptoResult.oidc.runnerEnvironment,
        workflowSha: cryptoResult.oidc.buildSignerDigest,
      }),
      cryptographicSignature: makeFailedSignatureDimension(cryptoResult.trustedRootMeta, {
        algorithms: [...cryptoResult.algorithms],
        trustedTimeSource: cryptoResult.time.trustedTimeSource,
        trustedTime: cryptoResult.time.trustedTime,
        rekorLogIndex: cryptoResult.time.rekorLogIndex,
        rekorIntegratedTime: cryptoResult.time.rekorIntegratedTime,
      }),
      warnings: [`INVALID_HEAD_STATEMENT:${issueMsg}`],
    };
  }

  const headStatement = parsedStatement.data;
  const warnings: string[] = [];

  // --- Cryptographic signature algorithm policy & Claim #5 (30-min trusted-time window) ---
  const isAnchorConfirmed = options.anchorConfirmed === true;
  const effectiveBitcoinHeight = isAnchorConfirmed ? (options.bitcoinBlockHeight ?? null) : null;

  let sigStatus: CryptographicSignatureDimension['status'] = 'pass';
  let sigFailureReason: string | null = null;

  if (cryptoResult.algorithms.length === 0) {
    sigStatus = 'fail';
    sigFailureReason = 'missing_signature_algorithm';
    warnings.push('SIGNATURE_ALGORITHM_MISSING');
  } else {
    for (const algo of cryptoResult.algorithms) {
      const algoResult = evaluateSignatureAlgorithm({
        policy,
        algorithm: algo,
        bitcoinBlockHeight: effectiveBitcoinHeight,
        anchorConfirmed: isAnchorConfirmed,
      });
      if (algoResult === 'fail') {
        sigStatus = 'fail';
        sigFailureReason = 'unsupported_signature_algorithm';
        warnings.push(`SIGNATURE_ALGORITHM_UNSUPPORTED:${algo}`);
      } else if (algoResult === 'rejected_deprecated_algo') {
        if (sigStatus !== 'fail') {
          sigStatus = 'rejected_deprecated_algo';
          sigFailureReason = 'rejected_deprecated_algo';
        }
        warnings.push(`SIGNATURE_ALGORITHM_REJECTED:${algo}`);
      } else if (algoResult === 'historical_valid' && sigStatus === 'pass') {
        sigStatus = 'historical_valid';
      }
    }
  }

  const { time, oidc } = cryptoResult;
  const generatedAtMs = Date.parse(headStatement.predicate.generatedAt);
  const timestampsToCheck =
    time.allVerifiedTimestamps.length > 0
      ? time.allVerifiedTimestamps
      : time.trustedTime !== null
        ? [time.trustedTime]
        : [];

  if (
    time.trustedTime === null ||
    time.trustedTimeSource === null ||
    timestampsToCheck.length === 0
  ) {
    sigStatus = 'fail';
    sigFailureReason ??= 'missing_trusted_time';
    warnings.push('TRUSTED_TIME_MISSING');
  } else if (Number.isNaN(generatedAtMs)) {
    sigStatus = 'fail';
    sigFailureReason ??= 'invalid_generated_at';
    warnings.push('HEAD_GENERATED_AT_INVALID');
  } else {
    for (const tsIso of timestampsToCheck) {
      const tsMs = Date.parse(tsIso);
      if (Number.isNaN(tsMs) || Math.abs(tsMs - generatedAtMs) > MAX_TRUSTED_TIME_SKEW_MS) {
        sigStatus = 'fail';
        sigFailureReason ??= 'trusted_time_skew_exceeded';
        const skewSeconds = Number.isNaN(tsMs)
          ? 'NaN'
          : String(Math.round(Math.abs(tsMs - generatedAtMs) / 1000));
        warnings.push(
          `TRUSTED_TIME_SKEW_EXCEEDED:skew=${skewSeconds}s,max=${MAX_TRUSTED_TIME_SKEW_SECONDS}s`,
        );
        break;
      }
    }
  }

  const cryptographicSignature: CryptographicSignatureDimension = {
    status: sigStatus,
    algorithms: [...cryptoResult.algorithms],
    trustedTimeSource: time.trustedTimeSource,
    trustedTime: time.trustedTime,
    rekorLogIndex: time.rekorLogIndex,
    rekorIntegratedTime: time.rekorIntegratedTime,
    tufRootVersion: cryptoResult.trustedRootMeta.tufRootVersion,
    trustedRootDate: cryptoResult.trustedRootMeta.trustedRootDate,
  };

  // --- Fulcio V2 OIDC Claims #1–#4 ---
  const expectedContributorUserId =
    options.expectedContributorUserId ?? headStatement.predicate.contributorUserId;
  const statementMatchesExpectedUser =
    headStatement.predicate.contributorUserId === expectedContributorUserId;
  const ownerMatchesContributor =
    statementMatchesExpectedUser &&
    oidc.sourceRepositoryOwnerId !== null &&
    oidc.sourceRepositoryOwnerId === String(expectedContributorUserId);

  const collectorEval =
    oidc.buildSignerUri !== null && oidc.buildSignerDigest !== null
      ? evaluateCollectorTrust({
          policy,
          workflowRef: oidc.buildSignerUri,
          workflowSha: oidc.buildSignerDigest,
          bitcoinBlockHeight: effectiveBitcoinHeight,
          anchorConfirmed: isAnchorConfirmed,
          currentRunnerOidc: options.currentRunnerOidc ?? null,
        })
      : null;

  let collectorFailReason: string | null = null;

  // Claim #1: Issuer (.8) === https://token.actions.githubusercontent.com
  if (oidc.issuer !== GITHUB_OIDC_ISSUER) {
    collectorFailReason = 'invalid_oidc_issuer';
    warnings.push(
      `OIDC_ISSUER_MISMATCH:expected=${GITHUB_OIDC_ISSUER},got=${oidc.issuer ?? 'missing'}`,
    );
  }

  // Claim #2: Runner Environment (.11) === github-hosted
  if (oidc.runnerEnvironment !== REQUIRED_RUNNER_ENVIRONMENT) {
    collectorFailReason ??= 'untrusted_runner_environment';
    warnings.push(
      `OIDC_RUNNER_ENV_UNTRUSTED:expected=${REQUIRED_RUNNER_ENVIRONMENT},got=${oidc.runnerEnvironment ?? 'missing'}`,
    );
  }

  // Claim #3: Source Repository Owner ID (.17) === String(expectedContributorUserId)
  if (!ownerMatchesContributor) {
    collectorFailReason ??= 'owner_id_mismatch';
    warnings.push(
      `OIDC_OWNER_ID_MISMATCH:expected=${expectedContributorUserId},statement=${headStatement.predicate.contributorUserId},cert=${oidc.sourceRepositoryOwnerId ?? 'missing'}`,
    );
  }

  // Claim #4: Build Signer URI (.9) & Build Signer Digest (.10) pass collector trust policy
  if (collectorEval === null) {
    collectorFailReason ??= 'missing_build_signer_claims';
    warnings.push('OIDC_BUILD_SIGNER_MISSING');
  } else {
    warnings.push(...collectorEval.warnings);
    if (collectorEval.status === 'fail') {
      collectorFailReason ??= collectorEval.reason ?? 'untrusted_collector';
    }
  }

  const collectorIntegrity: CollectorIntegrityDimension =
    collectorFailReason !== null
      ? {
          status: 'fail',
          collectorStatus: collectorEval?.collectorStatus ?? 'unknown',
          reason: collectorFailReason,
          runnerEnvironment: oidc.runnerEnvironment,
          workflowSha: oidc.buildSignerDigest,
          ownerMatchesContributor,
        }
      : {
          status: 'pass',
          collectorStatus: collectorEval?.collectorStatus ?? 'active',
          reason: collectorEval?.reason ?? null,
          runnerEnvironment: oidc.runnerEnvironment,
          workflowSha: oidc.buildSignerDigest,
          ownerMatchesContributor,
        };

  const ok =
    (cryptographicSignature.status === 'pass' ||
      cryptographicSignature.status === 'historical_valid') &&
    collectorIntegrity.status === 'pass';
  const failureReason = ok ? null : (collectorFailReason ?? sigFailureReason ?? 'verification_failed');

  return {
    ok,
    failureReason,
    headEnvelope,
    headStatement,
    headDigest,
    oidc,
    collectorIntegrity,
    cryptographicSignature,
    warnings,
  };
}

/**
 * Alias for `verifyLedgerHeadBundle`.
 */
export const verifyHeadBundle = verifyLedgerHeadBundle;
