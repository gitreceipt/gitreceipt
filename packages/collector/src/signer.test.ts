import { GITHUB_OIDC_ISSUER, OFFICIAL_WORKFLOW_REF_PREFIX } from '@gitreceipt/protocol';
import { describe, expect, it } from 'vitest';

import {
  SIGNING_CONFIG_TARGET,
  SIGSTORE_FETCH_TIMEOUT_MS,
  SignerOidcError,
  decodeGitHubOidcJwtClaims,
  getDefaultCurrentRunnerOidc,
} from './signer.js';

function makeUnsignedJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' }), 'utf8').toString(
    'base64url',
  );
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `${header}.${body}.c2lnbmF0dXJl`;
}

describe('signer OIDC JWT decoding & constants', () => {
  const RELEASE_SHA = 'abcdef1234567890abcdef1234567890abcdef12';

  it('pins SigningConfig v0.2 target and 20s Rekor v2 timeout workaround', () => {
    expect(SIGNING_CONFIG_TARGET).toBe('signing_config.v0.2.json');
    expect(SIGSTORE_FETCH_TIMEOUT_MS).toBe(20_000);
  });

  it('extracts job_workflow_ref and job_workflow_sha (ignoring caller workflow_ref) and normalizes Fulcio .9 prefix', () => {
    const jwt = makeUnsignedJwt({
      iss: GITHUB_OIDC_ISSUER,
      workflow_ref: 'alice/alice/.github/workflows/gitreceipt.yml@refs/heads/main',
      workflow_sha: '1111111111111111111111111111111111111111',
      job_workflow_ref: `gitreceipt/gitreceipt/.github/workflows/sync.yml@${RELEASE_SHA}`,
      job_workflow_sha: RELEASE_SHA.toUpperCase(),
      repository_owner_id: '1001',
      runner_environment: 'github-hosted',
    });

    const claims = decodeGitHubOidcJwtClaims(jwt);
    expect(claims).toEqual({
      issuer: GITHUB_OIDC_ISSUER,
      jobWorkflowRef: `${OFFICIAL_WORKFLOW_REF_PREFIX}${RELEASE_SHA}`,
      jobWorkflowSha: RELEASE_SHA,
      repositoryOwnerId: '1001',
      runnerEnvironment: 'github-hosted',
    });
  });

  it('resolves CurrentRunnerOidc via injectable IdentityProvider', async () => {
    const jwt = makeUnsignedJwt({
      iss: GITHUB_OIDC_ISSUER,
      job_workflow_ref: `${OFFICIAL_WORKFLOW_REF_PREFIX}${RELEASE_SHA}`,
      job_workflow_sha: RELEASE_SHA,
    });

    const oidc = await getDefaultCurrentRunnerOidc({
      identityProvider: {
        getToken: async () => jwt,
      },
    });

    expect(oidc).toEqual({
      workflowRef: `${OFFICIAL_WORKFLOW_REF_PREFIX}${RELEASE_SHA}`,
      workflowSha: RELEASE_SHA,
    });
  });

  it('rejects malformed JWTs, non-GitHub issuers, and missing or invalid job_workflow_sha', () => {
    expect(() => decodeGitHubOidcJwtClaims('not-a-jwt')).toThrow(SignerOidcError);

    expect(() =>
      decodeGitHubOidcJwtClaims(
        makeUnsignedJwt({
          iss: 'https://evil.example.com',
          job_workflow_ref: `${OFFICIAL_WORKFLOW_REF_PREFIX}${RELEASE_SHA}`,
          job_workflow_sha: RELEASE_SHA,
        }),
      ),
    ).toThrow(SignerOidcError);

    expect(() =>
      decodeGitHubOidcJwtClaims(
        makeUnsignedJwt({
          iss: GITHUB_OIDC_ISSUER,
          job_workflow_ref: `${OFFICIAL_WORKFLOW_REF_PREFIX}${RELEASE_SHA}`,
        }),
      ),
    ).toThrow(SignerOidcError);

    expect(() =>
      decodeGitHubOidcJwtClaims(
        makeUnsignedJwt({
          iss: GITHUB_OIDC_ISSUER,
          job_workflow_ref: `${OFFICIAL_WORKFLOW_REF_PREFIX}${RELEASE_SHA}`,
          job_workflow_sha: 'invalid-sha',
        }),
      ),
    ).toThrow(SignerOidcError);
  });
});
