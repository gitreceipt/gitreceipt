import { bundleToJSON } from '@sigstore/bundle';
import { SigningConfig } from '@sigstore/protobuf-specs';
import {
  CIContextProvider,
  bundleBuilderFromSigningConfig,
  type IdentityProvider,
} from '@sigstore/sign';
import { initTUF, type TUFOptions } from '@sigstore/tuf';

import {
  GITHUB_OIDC_ISSUER,
  LedgerHeadEnvelopeSchema,
  LedgerHeadStatementSchema,
  SCHEMA_URIS,
  canonicalizeToBytes,
  normalizeWorkflowRef,
  type LedgerHeadEnvelope,
  type LedgerHeadStatement,
} from '@gitreceipt/protocol';
import {
  IN_TOTO_DSSE_PAYLOAD_TYPE,
  type CurrentRunnerOidc,
} from '@gitreceipt/verifier-node';

/**
 * TUF target providing current Fulcio, Rekor v1/v2, and RFC 3161 TSA endpoints
 * (IMPLEMENTATION_PLAN §1.2 B3). Never use top-level `sigstore.attest()`.
 */
export const SIGNING_CONFIG_TARGET = 'signing_config.v0.2.json' as const;

/**
 * Explicit 20s timeout workaround for `@sigstore/sign@5.1.3` Rekor v2
 * `Math.min(timeout || 5000, 20000)` defect (IMPLEMENTATION_PLAN §1.2 B3).
 */
export const SIGSTORE_FETCH_TIMEOUT_MS = 20_000 as const;
export const SIGSTORE_FETCH_RETRIES = 3 as const;
export const SIGSTORE_OIDC_AUDIENCE = 'sigstore' as const;

const GIT_SHA_REGEX = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

export interface DecodedGitHubOidcJwtClaims {
  readonly issuer: string;
  readonly jobWorkflowRef: string;
  readonly jobWorkflowSha: string;
  readonly repositoryOwnerId: string | null;
  readonly runnerEnvironment: string | null;
}

export type SignHeadStatementFn = (
  statement: LedgerHeadStatement,
) => Promise<LedgerHeadEnvelope>;

export type GetCurrentRunnerOidcFn = () => Promise<CurrentRunnerOidc>;

export interface SignLedgerHeadOptions {
  readonly identityProvider?: IdentityProvider;
  readonly tufOptions?: TUFOptions;
  readonly timeoutMs?: number;
  readonly retries?: number;
}

export class SignerOidcError extends Error {
  constructor(message: string, options?: { readonly cause?: unknown }) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'SignerOidcError';
  }
}

function decodeBase64UrlToUtf8(segment: string): string {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const paddingNeeded = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(paddingNeeded);
  return Buffer.from(padded, 'base64').toString('utf8');
}

function readOptionalStringClaim(
  payload: Readonly<Record<string, unknown>>,
  key: string,
): string | null {
  const val = payload[key];
  if (typeof val !== 'string') {
    return null;
  }
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Decode claims from a GitHub Actions OIDC JWT to extract the true reusable workflow
 * identity (`job_workflow_ref` & `job_workflow_sha` — distinct from caller's `github.workflow_ref`).
 *
 * Note: Cryptographic verification of the JWT is performed by Fulcio when minting the
 * X.509 certificate and independently verified by `@gitreceipt/verifier-node`.
 */
export function decodeGitHubOidcJwtClaims(jwt: string): DecodedGitHubOidcJwtClaims {
  const trimmed = jwt.trim();
  const parts = trimmed.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    throw new SignerOidcError('Invalid GitHub Actions OIDC JWT format: expected 3 dot-separated segments');
  }

  let rawPayload: unknown;
  try {
    rawPayload = JSON.parse(decodeBase64UrlToUtf8(parts[1]));
  } catch (error) {
    throw new SignerOidcError('Failed to decode GitHub Actions OIDC JWT payload JSON', {
      cause: error,
    });
  }

  if (typeof rawPayload !== 'object' || rawPayload === null || Array.isArray(rawPayload)) {
    throw new SignerOidcError('Invalid GitHub Actions OIDC JWT payload: expected JSON object');
  }

  const payload = rawPayload as Record<string, unknown>;

  const issuer = readOptionalStringClaim(payload, 'iss');
  if (issuer !== GITHUB_OIDC_ISSUER) {
    throw new SignerOidcError(
      `Unexpected OIDC JWT issuer "${issuer ?? 'missing'}" (expected "${GITHUB_OIDC_ISSUER}")`,
    );
  }

  const jobWorkflowRef = readOptionalStringClaim(payload, 'job_workflow_ref');
  if (jobWorkflowRef === null) {
    throw new SignerOidcError('OIDC JWT is missing required "job_workflow_ref" claim');
  }

  const rawJobWorkflowSha = readOptionalStringClaim(payload, 'job_workflow_sha');
  if (rawJobWorkflowSha === null) {
    throw new SignerOidcError('OIDC JWT is missing required "job_workflow_sha" claim');
  }
  const jobWorkflowSha = rawJobWorkflowSha.toLowerCase();
  if (!GIT_SHA_REGEX.test(jobWorkflowSha)) {
    throw new SignerOidcError(
      `Invalid "job_workflow_sha" in OIDC JWT: expected 40-char (or 64-char) hex SHA, got "${rawJobWorkflowSha}"`,
    );
  }

  return {
    issuer,
    jobWorkflowRef: normalizeWorkflowRef(jobWorkflowRef),
    jobWorkflowSha,
    repositoryOwnerId: readOptionalStringClaim(payload, 'repository_owner_id'),
    runnerEnvironment: readOptionalStringClaim(payload, 'runner_environment'),
  };
}

/**
 * Resolve the current GitHub Actions runner's reusable workflow OIDC identity
 * (`job_workflow_ref` & `job_workflow_sha`) directly from the OIDC JWT.
 *
 * Used for both Day-2 collector self-verification (`IMPLEMENTATION_PLAN.md` §2.5)
 * and accurate `predicate.collector` attribution (resolving `#20` handoff note).
 */
export async function getDefaultCurrentRunnerOidc(options?: {
  readonly identityProvider?: IdentityProvider;
}): Promise<CurrentRunnerOidc> {
  const provider = options?.identityProvider ?? new CIContextProvider(SIGSTORE_OIDC_AUDIENCE);
  let jwt: string;
  try {
    jwt = await provider.getToken();
  } catch (error) {
    throw new SignerOidcError(
      'Failed to obtain GitHub Actions OIDC JWT (ensure workflow grants `id-token: write`)',
      { cause: error },
    );
  }

  const claims = decodeGitHubOidcJwtClaims(jwt);
  return {
    workflowRef: claims.jobWorkflowRef,
    workflowSha: claims.jobWorkflowSha,
  };
}

/**
 * Sign a single in-toto v1 `LedgerHeadStatement` via Sigstore (`@sigstore/tuf`
 * `signing_config.v0.2.json` + `@sigstore/sign` `bundleBuilderFromSigningConfig`
 * with explicit `timeout: 20000` and `bundleType: 'dsseEnvelope'`).
 *
 * Produces a validated `LedgerHeadEnvelope` (Bundle v0.3 with Fulcio leaf cert +
 * Rekor v1/v2 / RFC 3161 TSA verification material).
 */
export async function signLedgerHeadStatement(
  statement: LedgerHeadStatement,
  options: SignLedgerHeadOptions = {},
): Promise<LedgerHeadEnvelope> {
  const validatedStatement = LedgerHeadStatementSchema.parse(statement);
  const canonicalPayload = canonicalizeToBytes(validatedStatement);

  const timeoutMs = options.timeoutMs ?? SIGSTORE_FETCH_TIMEOUT_MS;
  const retries = options.retries ?? SIGSTORE_FETCH_RETRIES;

  const tuf = await initTUF({
    timeout: timeoutMs,
    retry: { retries },
    ...options.tufOptions,
  });

  const rawSigningConfigJson = await tuf.getTarget(SIGNING_CONFIG_TARGET);
  const signingConfig = SigningConfig.fromJSON(
    JSON.parse(rawSigningConfigJson) as unknown,
  );

  const identityProvider =
    options.identityProvider ?? new CIContextProvider(SIGSTORE_OIDC_AUDIENCE);

  const bundleBuilder = bundleBuilderFromSigningConfig({
    signingConfig,
    identityProvider,
    bundleType: 'dsseEnvelope',
    fetchOptions: {
      timeout: timeoutMs,
      retry: { retries },
    },
  });

  const bundle = await bundleBuilder.create({
    data: Buffer.from(canonicalPayload),
    type: IN_TOTO_DSSE_PAYLOAD_TYPE,
  });

  const serializedBundle = bundleToJSON(bundle) as unknown as Record<string, unknown>;

  return LedgerHeadEnvelopeSchema.parse({
    schema: SCHEMA_URIS.envelope,
    canonicalization: 'rfc8785',
    bundle: serializedBundle,
    extraSignatures: [],
    temporalAnchors: [],
  });
}

export function createDefaultHeadSigner(
  options: SignLedgerHeadOptions = {},
): SignHeadStatementFn {
  return (statement: LedgerHeadStatement) => signLedgerHeadStatement(statement, options);
}
