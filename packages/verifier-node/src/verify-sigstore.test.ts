import { generateKeyPairSync } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  buildLedgerHeadStatement,
  DEFAULT_ALGORITHM_POLICY,
  GITHUB_OIDC_ISSUER,
  OFFICIAL_WORKFLOW_REF_PREFIX,
  SCHEMA_URIS,
  type AlgorithmPolicy,
  type LedgerHeadEnvelope,
  type LedgerHeadStatement,
  type Manifest,
} from '@gitreceipt/protocol';

import type { ExtractedBundleTime, ExtractedFulcioOidcClaims } from './oidc.js';
import { DEFAULT_TRUSTED_ROOT_META } from './trust-root.js';
import {
  detectSigningKeyAlgorithm,
  IN_TOTO_DSSE_PAYLOAD_TYPE,
  verifyLedgerHeadBundle,
  type BundleVerifierFn,
} from './verify-sigstore.js';

const ACTIVE_SHA = '1'.repeat(40);
const DEPRECATED_SHA = '2'.repeat(40);
const REVOKED_SHA = '3'.repeat(40);
const UNKNOWN_SHA = '4'.repeat(40);
const BUNDLE_SHA = '9'.repeat(40);
const CONTRIBUTOR_USER_ID = 424242;
const GENERATED_AT = '2026-12-18T12:00:00.000Z';

const TEST_POLICY: AlgorithmPolicy = {
  ...DEFAULT_ALGORITHM_POLICY,
  trustedCollectors: [
    {
      workflowRefPrefix: OFFICIAL_WORKFLOW_REF_PREFIX,
      releases: [
        {
          version: 'v0.1.0',
          commitSha: ACTIVE_SHA,
          bundleCommitSha: BUNDLE_SHA,
          status: 'active',
          untrustedFromBitcoinHeight: null,
        },
        {
          version: 'v0.0.9',
          commitSha: DEPRECATED_SHA,
          bundleCommitSha: BUNDLE_SHA,
          status: 'deprecated',
          untrustedFromBitcoinHeight: null,
        },
        {
          version: 'v0.0.8',
          commitSha: REVOKED_SHA,
          bundleCommitSha: BUNDLE_SHA,
          status: 'revoked',
          untrustedFromBitcoinHeight: 900000,
        },
      ],
    },
  ],
};

function makeStatement(overrides?: {
  contributorUserId?: number;
  generatedAt?: string;
}): LedgerHeadStatement {
  const userId = overrides?.contributorUserId ?? CONTRIBUTOR_USER_ID;
  const generatedAt = overrides?.generatedAt ?? GENERATED_AT;
  const manifest: Manifest = {
    schema: SCHEMA_URIS.manifest,
    generatedAt,
    attestationMode: 'p1-attested',
    contributor: { userId, login: 'alice' },
    syncState: {
      backfillCompleted: true,
      backfillCursorYear: null,
      backfillProgress: { discovered: 0, processed: 0 },
      lastIncrementalCursor: generatedAt,
      lastHeartbeatAt: generatedAt,
      lastProbeAt: null,
    },
    stats: {
      totalExternalMergedPRs: 0,
      attestedMergedPRs: 0,
      retainedUnverifiedCount: 0,
      uniqueExternalRepos: 0,
      anchoredRecords: 0,
      pendingAnchorRecords: 0,
      upstreamAliveRepos: 0,
      upstreamArchivedRepos: 0,
      upstreamGoneRepos: 0,
      latestConfirmedBitcoinBlock: null,
    },
    displayFilters: {
      theme: 'github',
      minStars: 0,
      topRepos: 5,
      excludeSelfMerged: true,
      blacklistedRepoIds: [],
      showStats: false,
      shownCount: 0,
      collectedCount: 0,
      attestedCount: 0,
    },
    policyVersion: '2026.12',
  };

  return buildLedgerHeadStatement({
    headSeq: 1,
    generatedAt,
    contributorUserId: userId,
    leaves: [],
    manifest,
    index: [],
    tombstones: [],
    prevHeadDigest: null,
  });
}

function makeHeadEnvelope(statement: LedgerHeadStatement): LedgerHeadEnvelope {
  return {
    schema: SCHEMA_URIS.envelope,
    canonicalization: 'rfc8785',
    bundle: {
      mockPayload: statement,
    },
    extraSignatures: [],
    temporalAnchors: [],
  };
}

function makeMockVerifier(params?: {
  statement?: LedgerHeadStatement;
  payloadType?: string;
  algorithms?: readonly string[];
  oidc?: Partial<ExtractedFulcioOidcClaims>;
  time?: Partial<ExtractedBundleTime>;
}): BundleVerifierFn {
  const defaultOidc: ExtractedFulcioOidcClaims = {
    issuer: GITHUB_OIDC_ISSUER,
    buildSignerUri: `${OFFICIAL_WORKFLOW_REF_PREFIX}refs/tags/v0.1.0`,
    buildSignerDigest: ACTIVE_SHA,
    runnerEnvironment: 'github-hosted',
    sourceRepositoryOwnerId: String(CONTRIBUTOR_USER_ID),
    subjectAlternativeName: `${OFFICIAL_WORKFLOW_REF_PREFIX}refs/tags/v0.1.0`,
  };
  const defaultTime: ExtractedBundleTime = {
    trustedTimeSource: 'rfc3161-tsa',
    trustedTime: '2026-12-18T12:00:15.000Z',
    rekorLogIndex: '10001',
    rekorIntegratedTime: null,
    allVerifiedTimestamps: ['2026-12-18T12:00:15.000Z'],
  };

  return ({ rawBundle, trustedRoot }) => {
    const stmt = params?.statement ?? (rawBundle['mockPayload'] as LedgerHeadStatement);
    const payloadBytes = new TextEncoder().encode(JSON.stringify(stmt));
    const oidc: ExtractedFulcioOidcClaims = { ...defaultOidc, ...params?.oidc };
    const time: ExtractedBundleTime = { ...defaultTime, ...params?.time };
    return {
      ok: true,
      payloadType: params?.payloadType ?? IN_TOTO_DSSE_PAYLOAD_TYPE,
      payloadBytes,
      algorithms: params?.algorithms ?? ['ecdsa-p256-sha256'],
      oidc,
      time,
      trustedRootMeta: trustedRoot.meta,
    };
  };
}

describe('verifyLedgerHeadBundle (5 OIDC claims, policy, Day-2 self-trust & time window)', () => {
  it('passes valid active collector with Rekor v2 + RFC 3161 TSA trusted time', () => {
    const stmt = makeStatement();
    const result = verifyLedgerHeadBundle(makeHeadEnvelope(stmt), {
      policy: TEST_POLICY,
      expectedContributorUserId: CONTRIBUTOR_USER_ID,
      bundleVerifier: makeMockVerifier(),
    });

    expect(result.ok).toBe(true);
    expect(result.failureReason).toBeNull();
    expect(result.collectorIntegrity).toEqual({
      status: 'pass',
      collectorStatus: 'active',
      reason: null,
      runnerEnvironment: 'github-hosted',
      workflowSha: ACTIVE_SHA,
      ownerMatchesContributor: true,
    });
    expect(result.cryptographicSignature).toEqual({
      status: 'pass',
      algorithms: ['ecdsa-p256-sha256'],
      trustedTimeSource: 'rfc3161-tsa',
      trustedTime: '2026-12-18T12:00:15.000Z',
      rekorLogIndex: '10001',
      rekorIntegratedTime: null,
      tufRootVersion: DEFAULT_TRUSTED_ROOT_META.tufRootVersion,
      trustedRootDate: DEFAULT_TRUSTED_ROOT_META.trustedRootDate,
    });
  });

  it('passes valid active collector with Rekor v1 integrated time', () => {
    const stmt = makeStatement();
    const result = verifyLedgerHeadBundle(makeHeadEnvelope(stmt), {
      policy: TEST_POLICY,
      bundleVerifier: makeMockVerifier({
        time: {
          trustedTimeSource: 'rekor-v1-integrated-time',
          trustedTime: '2026-12-18T12:02:00.000Z',
          rekorLogIndex: '55555',
          rekorIntegratedTime: '2026-12-18T12:02:00.000Z',
          allVerifiedTimestamps: ['2026-12-18T12:02:00.000Z'],
        },
      }),
    });

    expect(result.ok).toBe(true);
    expect(result.cryptographicSignature.trustedTimeSource).toBe('rekor-v1-integrated-time');
    expect(result.cryptographicSignature.rekorIntegratedTime).toBe('2026-12-18T12:02:00.000Z');
  });

  it('fails Claim #1 when OIDC Issuer (.8) is wrong', () => {
    const stmt = makeStatement();
    const result = verifyLedgerHeadBundle(makeHeadEnvelope(stmt), {
      policy: TEST_POLICY,
      bundleVerifier: makeMockVerifier({
        oidc: { issuer: 'https://accounts.google.com' },
      }),
    });

    expect(result.ok).toBe(false);
    expect(result.collectorIntegrity.status).toBe('fail');
    expect(result.collectorIntegrity.reason).toBe('invalid_oidc_issuer');
  });

  it('fails Claim #2 when Runner Environment (.11) is self-hosted', () => {
    const stmt = makeStatement();
    const result = verifyLedgerHeadBundle(makeHeadEnvelope(stmt), {
      policy: TEST_POLICY,
      bundleVerifier: makeMockVerifier({
        oidc: { runnerEnvironment: 'self-hosted' },
      }),
    });

    expect(result.ok).toBe(false);
    expect(result.collectorIntegrity.status).toBe('fail');
    expect(result.collectorIntegrity.reason).toBe('untrusted_runner_environment');
    expect(result.collectorIntegrity.runnerEnvironment).toBe('self-hosted');
  });

  it('fails Claim #3 on ownerId impersonation (cert .17 !== contributor userId)', () => {
    const stmt = makeStatement({ contributorUserId: CONTRIBUTOR_USER_ID });
    const result = verifyLedgerHeadBundle(makeHeadEnvelope(stmt), {
      policy: TEST_POLICY,
      bundleVerifier: makeMockVerifier({
        oidc: { sourceRepositoryOwnerId: '999999' },
      }),
    });

    expect(result.ok).toBe(false);
    expect(result.collectorIntegrity.status).toBe('fail');
    expect(result.collectorIntegrity.reason).toBe('owner_id_mismatch');
    expect(result.collectorIntegrity.ownerMatchesContributor).toBe(false);
  });

  it('fails Claim #3 when expectedContributorUserId differs from self-consistent attacker head', () => {
    const stmt = makeStatement({ contributorUserId: 999999 });
    const result = verifyLedgerHeadBundle(makeHeadEnvelope(stmt), {
      policy: TEST_POLICY,
      expectedContributorUserId: CONTRIBUTOR_USER_ID,
      bundleVerifier: makeMockVerifier({
        oidc: { sourceRepositoryOwnerId: '999999' },
      }),
    });

    expect(result.ok).toBe(false);
    expect(result.collectorIntegrity.reason).toBe('owner_id_mismatch');
    expect(result.collectorIntegrity.ownerMatchesContributor).toBe(false);
  });

  it('fails Claim #4 on untrusted workflow ref prefix (.9)', () => {
    const stmt = makeStatement();
    const result = verifyLedgerHeadBundle(makeHeadEnvelope(stmt), {
      policy: TEST_POLICY,
      bundleVerifier: makeMockVerifier({
        oidc: {
          buildSignerUri: 'https://github.com/attacker/gitreceipt/.github/workflows/sync.yml@main',
        },
      }),
    });

    expect(result.ok).toBe(false);
    expect(result.collectorIntegrity.status).toBe('fail');
    expect(result.collectorIntegrity.reason).toBe('untrusted_workflow_ref');
    expect(result.collectorIntegrity.collectorStatus).toBe('unknown');
  });

  it('fails Claim #4 on forged/unknown job_workflow_sha (.10)', () => {
    const stmt = makeStatement();
    const result = verifyLedgerHeadBundle(makeHeadEnvelope(stmt), {
      policy: TEST_POLICY,
      bundleVerifier: makeMockVerifier({
        oidc: { buildSignerDigest: UNKNOWN_SHA },
      }),
    });

    expect(result.ok).toBe(false);
    expect(result.collectorIntegrity.status).toBe('fail');
    expect(result.collectorIntegrity.reason).toBe('unknown_collector');
    expect(result.collectorIntegrity.collectorStatus).toBe('unknown');
    expect(result.collectorIntegrity.workflowSha).toBe(UNKNOWN_SHA);
  });

  it('fails Claim #4 on revoked collector even if currentRunnerOidc matches', () => {
    const stmt = makeStatement();
    const result = verifyLedgerHeadBundle(makeHeadEnvelope(stmt), {
      policy: TEST_POLICY,
      currentRunnerOidc: {
        workflowRef: `${OFFICIAL_WORKFLOW_REF_PREFIX}refs/tags/v0.0.8`,
        workflowSha: REVOKED_SHA,
      },
      bundleVerifier: makeMockVerifier({
        oidc: { buildSignerDigest: REVOKED_SHA },
      }),
    });

    expect(result.ok).toBe(false);
    expect(result.collectorIntegrity.status).toBe('fail');
    expect(result.collectorIntegrity.collectorStatus).toBe('revoked');
    expect(result.collectorIntegrity.reason).toBe('revoked_collector');
    expect(result.warnings).toContain('COLLECTOR_REVOKED:v0.0.8');
  });

  it('passes Claim #4 with warning on deprecated collector', () => {
    const stmt = makeStatement();
    const result = verifyLedgerHeadBundle(makeHeadEnvelope(stmt), {
      policy: TEST_POLICY,
      bundleVerifier: makeMockVerifier({
        oidc: { buildSignerDigest: DEPRECATED_SHA },
      }),
    });

    expect(result.ok).toBe(true);
    expect(result.collectorIntegrity.status).toBe('pass');
    expect(result.collectorIntegrity.collectorStatus).toBe('deprecated');
    expect(result.collectorIntegrity.reason).toBe('deprecated_collector');
    expect(result.warnings).toContain('COLLECTOR_DEPRECATED:v0.0.9');
  });

  it('passes Day-2 collector self-trust via currentRunnerOidc when SHA is not yet in policy', () => {
    const stmt = makeStatement();
    const result = verifyLedgerHeadBundle(makeHeadEnvelope(stmt), {
      policy: DEFAULT_ALGORITHM_POLICY, // Empty releases list
      currentRunnerOidc: {
        workflowRef: `${OFFICIAL_WORKFLOW_REF_PREFIX}refs/tags/v0.1.0`,
        workflowSha: UNKNOWN_SHA,
      },
      bundleVerifier: makeMockVerifier({
        oidc: { buildSignerDigest: UNKNOWN_SHA },
      }),
    });

    expect(result.ok).toBe(true);
    expect(result.collectorIntegrity.status).toBe('pass');
    expect(result.collectorIntegrity.collectorStatus).toBe('active');
    expect(result.collectorIntegrity.workflowSha).toBe(UNKNOWN_SHA);
  });

  it('rejects Day-2 self-trust when currentRunnerOidc workflowRef is not official prefix', () => {
    const stmt = makeStatement();
    const result = verifyLedgerHeadBundle(makeHeadEnvelope(stmt), {
      policy: DEFAULT_ALGORITHM_POLICY,
      currentRunnerOidc: {
        workflowRef: 'https://github.com/evil/gitreceipt/.github/workflows/sync.yml@main',
        workflowSha: UNKNOWN_SHA,
      },
      bundleVerifier: makeMockVerifier({
        oidc: { buildSignerDigest: UNKNOWN_SHA },
      }),
    });

    expect(result.ok).toBe(false);
    expect(result.collectorIntegrity.reason).toBe('unknown_collector');
  });

  it('enforces Claim #5 30-minute (1800s) trusted time window strictly', () => {
    const stmt = makeStatement({ generatedAt: '2026-12-18T12:00:00.000Z' });

    // Exactly +1800s passes
    const exactPass = verifyLedgerHeadBundle(makeHeadEnvelope(stmt), {
      policy: TEST_POLICY,
      bundleVerifier: makeMockVerifier({
        time: {
          trustedTime: '2026-12-18T12:30:00.000Z',
          allVerifiedTimestamps: ['2026-12-18T12:30:00.000Z'],
        },
      }),
    });
    expect(exactPass.ok).toBe(true);

    // +1801s fails
    const skewTooLate = verifyLedgerHeadBundle(makeHeadEnvelope(stmt), {
      policy: TEST_POLICY,
      bundleVerifier: makeMockVerifier({
        time: {
          trustedTime: '2026-12-18T12:30:01.000Z',
          allVerifiedTimestamps: ['2026-12-18T12:30:01.000Z'],
        },
      }),
    });
    expect(skewTooLate.ok).toBe(false);
    expect(skewTooLate.cryptographicSignature.status).toBe('fail');
    expect(skewTooLate.warnings.some((w) => w.startsWith('TRUSTED_TIME_SKEW_EXCEEDED'))).toBe(true);

    // -1801s fails
    const skewTooEarly = verifyLedgerHeadBundle(makeHeadEnvelope(stmt), {
      policy: TEST_POLICY,
      bundleVerifier: makeMockVerifier({
        time: {
          trustedTime: '2026-12-18T11:29:59.000Z',
          allVerifiedTimestamps: ['2026-12-18T11:29:59.000Z'],
        },
      }),
    });
    expect(skewTooEarly.ok).toBe(false);
    expect(skewTooEarly.cryptographicSignature.status).toBe('fail');

    // Missing trusted time fails
    const missingTime = verifyLedgerHeadBundle(makeHeadEnvelope(stmt), {
      policy: TEST_POLICY,
      bundleVerifier: makeMockVerifier({
        time: {
          trustedTimeSource: null,
          trustedTime: null,
          allVerifiedTimestamps: [],
        },
      }),
    });
    expect(missingTime.ok).toBe(false);
    expect(missingTime.cryptographicSignature.status).toBe('fail');
    expect(missingTime.warnings).toContain('TRUSTED_TIME_MISSING');
  });

  it('rejects unsupported or revoked signature algorithms according to policy', () => {
    const stmt = makeStatement();
    const revokedAlgoPolicy: AlgorithmPolicy = {
      ...TEST_POLICY,
      signatures: {
        ...TEST_POLICY.signatures,
        'ecdsa-p256-sha256': { status: 'revoked' },
      },
    };

    const result = verifyLedgerHeadBundle(makeHeadEnvelope(stmt), {
      policy: revokedAlgoPolicy,
      bundleVerifier: makeMockVerifier(),
    });
    expect(result.ok).toBe(false);
    expect(result.cryptographicSignature.status).toBe('rejected_deprecated_algo');
  });

  it('maps Node KeyObjects to GitReceipt signature algorithm IDs', () => {
    const p256 = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey;
    const p384 = generateKeyPairSync('ec', { namedCurve: 'secp384r1' }).publicKey;
    const ed25519 = generateKeyPairSync('ed25519').publicKey;
    expect(detectSigningKeyAlgorithm(p256)).toBe('ecdsa-p256-sha256');
    expect(detectSigningKeyAlgorithm(p384)).toBe('ecdsa-p384-sha384');
    expect(detectSigningKeyAlgorithm(ed25519)).toBe('ed25519');
  });
});
