import { z } from 'zod';

import {
  DEFAULT_POLICY_VERSION,
  OFFICIAL_WORKFLOW_REF_PREFIX,
} from '../constants.js';
import type {
  LedgerHeadStatus,
  OriginReceiptStatus,
  OverallGrade,
  TemporalAnchorStatus,
} from './ledger.js';
import { GitCommitShaSchema } from './statement.js';

export const SignatureAlgoPolicySchema = z
  .object({
    status: z.enum(['active', 'deprecated', 'reserved', 'revoked']),
    sunsetBitcoinHeight: z.number().int().positive().nullable().optional(),
    replacement: z.array(z.string().min(1)).optional(),
  })
  .strict();

export const CollectorReleaseEntrySchema = z
  .object({
    version: z.string().min(1),
    commitSha: GitCommitShaSchema,
    bundleCommitSha: GitCommitShaSchema,
    status: z.enum(['active', 'deprecated', 'revoked']),
    untrustedFromBitcoinHeight: z.number().int().positive().nullable(),
  })
  .strict();

export const TrustedCollectorGroupSchema = z
  .object({
    workflowRefPrefix: z.string().min(1),
    releases: z.array(CollectorReleaseEntrySchema),
  })
  .strict();

export const AlgorithmPolicySchema = z
  .object({
    policyVersion: z.string().min(1),
    signatures: z.record(z.string(), SignatureAlgoPolicySchema),
    trustedCollectors: z.array(TrustedCollectorGroupSchema),
  })
  .strict();

export type AlgorithmPolicy = z.infer<typeof AlgorithmPolicySchema>;
export type CollectorReleaseEntry = z.infer<typeof CollectorReleaseEntrySchema>;

/**
 * Default v0.1-lite policy table.
 * Live-verified 2026-12-18: GitHub web-flow.gpg contains RSA-2048 (legacy) and RSA-4096 (active).
 */
export const DEFAULT_ALGORITHM_POLICY: AlgorithmPolicy = AlgorithmPolicySchema.parse({
  policyVersion: DEFAULT_POLICY_VERSION,
  signatures: {
    'ecdsa-p256-sha256': {
      status: 'active',
      sunsetBitcoinHeight: null,
      replacement: ['ml-dsa-65', 'slh-dsa-sha2-128s'],
    },
    'rsa-2048-pgp': {
      status: 'active',
      sunsetBitcoinHeight: null,
    },
    'rsa-4096-pgp': {
      status: 'active',
      sunsetBitcoinHeight: null,
    },
    'ml-dsa-65': { status: 'reserved' },
    'slh-dsa-sha2-128s': { status: 'reserved' },
  },
  trustedCollectors: [
    {
      workflowRefPrefix: OFFICIAL_WORKFLOW_REF_PREFIX,
      releases: [
        {
          version: 'v0.1.0',
          commitSha: '89adabfc4d1a4fcae6f64604cc8691a35e0e4044',
          bundleCommitSha: '766b99bdce95bf2b1ffe08613aee344d29cf3a1c',
          status: 'active',
          untrustedFromBitcoinHeight: null,
        },
        {
          version: 'v0.2.0',
          commitSha: '7f456232b9bace415d5e3aba940365a9001f3d30',
          bundleCommitSha: '385e0d3080f7d3ed0fe75ad8b2d28c68e1e0a1c5',
          status: 'active',
          untrustedFromBitcoinHeight: null,
        },
        {
          version: 'v0.2.1',
          commitSha: 'e4c5ea5cb8e30fe764542086ea74db5dd73ce6ce',
          bundleCommitSha: '360a0af22979ed237784ae0b9ba68f856f5b2143',
          status: 'active',
          untrustedFromBitcoinHeight: null,
        },
        {
          version: 'v0.2.2',
          commitSha: '4bc2aa76626d759317ac8ba0db6c9a63b870791e',
          bundleCommitSha: '5a50163d4f3dec4d75cb0a5f1b02b8d244ded031',
          status: 'active',
          untrustedFromBitcoinHeight: null,
        },
        {
          version: 'v0.2.3',
          commitSha: 'e4a629761d48caa5e9ac58db61030d57e69951f3',
          bundleCommitSha: '1f8af5840d9665207633559700dd97da675022f0',
          status: 'active',
          untrustedFromBitcoinHeight: null,
        },
        {
          version: 'v0.3.0',
          commitSha: 'c53161c604126e43cbc8395f754b33b3962fe95f',
          bundleCommitSha: 'ecc1b92c601f8608a738d04fc06ced82410a8629',
          status: 'active',
          untrustedFromBitcoinHeight: null,
        },
      ],
    },
  ],
});

/**
 * Normalize a workflow ref / Build Signer URI so both `owner/repo/.github/...`
 * and `https://github.com/owner/repo/.github/...` (Fulcio OID .9) compare consistently.
 */
export function normalizeWorkflowRef(ref: string): string {
  const trimmed = ref.trim();
  if (trimmed.startsWith('https://github.com/')) {
    return trimmed;
  }
  return `https://github.com/${trimmed}`;
}

export interface CollectorEvaluationResult {
  readonly status: 'pass' | 'fail';
  readonly collectorStatus: 'active' | 'deprecated' | 'revoked' | 'unknown';
  readonly reason: string | null;
  readonly warnings: readonly string[];
}

export function evaluateCollectorTrust(params: {
  readonly policy: AlgorithmPolicy;
  readonly workflowRef: string;
  readonly workflowSha: string;
  readonly bitcoinBlockHeight?: number | null;
  /**
   * Whether `bitcoinBlockHeight` comes from an online-confirmed Bitcoin anchor (`status === 'confirmed'`).
   * Unconfirmed or offline-PoW-only headers MUST pass `false` so revocation cannot be bypassed offline.
   * Defaults to `true` when omitted for backward compatibility with direct height callers.
   */
  readonly anchorConfirmed?: boolean;
  /**
   * Optional current runner OIDC identity (for Day-2 collector self-verification before
   * C_policy lands in the next release; see IMPLEMENTATION_PLAN §2.5).
   */
  readonly currentRunnerOidc?: {
    readonly workflowRef: string;
    readonly workflowSha: string;
  } | null;
}): CollectorEvaluationResult {
  const normalizedRef = normalizeWorkflowRef(params.workflowRef);
  const matchedGroup = params.policy.trustedCollectors.find((group) =>
    normalizedRef.startsWith(normalizeWorkflowRef(group.workflowRefPrefix)),
  );

  if (matchedGroup === undefined) {
    return {
      status: 'fail',
      collectorStatus: 'unknown',
      reason: 'untrusted_workflow_ref',
      warnings: [],
    };
  }

  const release = matchedGroup.releases.find((r) => r.commitSha === params.workflowSha);

  if (release === undefined) {
    // Self-trust rule: only if the caller passed a verified current GitHub OIDC identity
    // matching the exact official prefix and SHA.
    if (
      params.currentRunnerOidc !== undefined &&
      params.currentRunnerOidc !== null &&
      normalizeWorkflowRef(params.currentRunnerOidc.workflowRef).startsWith(
        normalizeWorkflowRef(matchedGroup.workflowRefPrefix),
      ) &&
      params.currentRunnerOidc.workflowSha === params.workflowSha
    ) {
      return {
        status: 'pass',
        collectorStatus: 'active',
        reason: null,
        warnings: [],
      };
    }

    return {
      status: 'fail',
      collectorStatus: 'unknown',
      reason: 'unknown_collector',
      warnings: [
        'Collector commit SHA is not in the verifier policy; it may have been issued by a newer release.',
      ],
    };
  }

  if (release.status === 'active') {
    return {
      status: 'pass',
      collectorStatus: 'active',
      reason: null,
      warnings: [],
    };
  }

  if (release.status === 'deprecated') {
    return {
      status: 'pass',
      collectorStatus: 'deprecated',
      reason: 'deprecated_collector',
      warnings: [`COLLECTOR_DEPRECATED:${release.version}`],
    };
  }

  // Revoked semantics (Addendum II §7, Addendum III §7, v0.2 D1):
  // Without a confirmed Bitcoin anchor, a revoked collector ALWAYS fails.
  // With a confirmed Bitcoin anchor strictly before untrustedFromBitcoinHeight, passes with warning.
  const isAnchorConfirmed = params.anchorConfirmed ?? true;
  if (
    isAnchorConfirmed &&
    typeof params.bitcoinBlockHeight === 'number' &&
    Number.isSafeInteger(params.bitcoinBlockHeight) &&
    params.bitcoinBlockHeight >= 0 &&
    release.untrustedFromBitcoinHeight !== null &&
    params.bitcoinBlockHeight < release.untrustedFromBitcoinHeight
  ) {
    return {
      status: 'pass',
      collectorStatus: 'revoked',
      reason: 'revoked_collector_anchored_earlier',
      warnings: ['COLLECTOR_REVOKED_BUT_ANCHORED_EARLIER'],
    };
  }

  return {
    status: 'fail',
    collectorStatus: 'revoked',
    reason: 'revoked_collector',
    warnings: [`COLLECTOR_REVOKED:${release.version}`],
  };
}

export type AlgorithmEvaluationStatus =
  | 'pass'
  | 'historical_valid'
  | 'rejected_deprecated_algo'
  | 'fail';

export function evaluateSignatureAlgorithm(params: {
  readonly policy: AlgorithmPolicy;
  readonly algorithm: string;
  readonly bitcoinBlockHeight?: number | null;
  /**
   * Whether `bitcoinBlockHeight` comes from an online-confirmed Bitcoin anchor (`status === 'confirmed'`).
   * Defaults to `true` when omitted for backward compatibility.
   */
  readonly anchorConfirmed?: boolean;
}): AlgorithmEvaluationStatus {
  const entry = params.policy.signatures[params.algorithm];
  if (entry === undefined || entry.status === 'reserved') {
    return 'fail';
  }
  if (entry.status === 'revoked') {
    return 'rejected_deprecated_algo';
  }
  const sunset = entry.sunsetBitcoinHeight ?? null;
  if (sunset === null) {
    return 'pass';
  }
  const isAnchorConfirmed = params.anchorConfirmed ?? true;
  if (
    isAnchorConfirmed &&
    typeof params.bitcoinBlockHeight === 'number' &&
    Number.isSafeInteger(params.bitcoinBlockHeight) &&
    params.bitcoinBlockHeight >= 0 &&
    params.bitcoinBlockHeight < sunset
  ) {
    return 'historical_valid';
  }
  return 'rejected_deprecated_algo';
}

export interface OverallGradeInput {
  readonly headStatus: LedgerHeadStatus;
  readonly collectorStatus: 'pass' | 'fail';
  readonly signatureStatus: AlgorithmEvaluationStatus;
  readonly anchorStatus: TemporalAnchorStatus;
  readonly originReceiptStatus?: OriginReceiptStatus;
  readonly merkleVerified?: boolean;
}

/**
 * Shared v0.2 grade computation (D5) used by both `@gitreceipt/verifier-node`
 * and `@gitreceipt/verifier-web` to guarantee identical `overallGrade` verdicts.
 */
export function computeOverallGrade(input: OverallGradeInput): OverallGrade {
  if (
    input.headStatus !== 'consistent' ||
    input.collectorStatus !== 'pass' ||
    input.signatureStatus === 'fail' ||
    input.signatureStatus === 'rejected_deprecated_algo' ||
    input.merkleVerified === false ||
    input.anchorStatus === 'invalid' ||
    input.anchorStatus === 'fail' ||
    input.originReceiptStatus === 'invalid' ||
    input.originReceiptStatus === 'fail'
  ) {
    return 'invalid';
  }

  if (input.anchorStatus === 'confirmed') {
    return input.signatureStatus === 'historical_valid' ? 'historical_valid' : 'verified';
  }

  // `confirmed_offline`, `pending`, or `missing` temporal anchor caps grade at `partial`.
  return 'partial';
}
