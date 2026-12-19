export type WarningSeverity = 'error' | 'warn' | 'info';

export interface TranslatedWarning {
  readonly code: string;
  readonly severity: WarningSeverity;
  readonly title: string;
  readonly explanation: string;
}

interface WarningRule {
  readonly match: string | RegExp;
  readonly severity: WarningSeverity;
  readonly title: string;
  readonly explain: (raw: string) => string;
}

function extractDetail(raw: string): string {
  const idx = raw.indexOf(':');
  return idx >= 0 ? raw.slice(idx + 1).trim() : '';
}

const WARNING_RULES: readonly WarningRule[] = [
  {
    match: 'NO_TEMPORAL_ANCHOR',
    severity: 'warn',
    title: 'No Bitcoin timestamp anchor yet',
    explain: () =>
      'This snapshot is signed via Sigstore, but no OpenTimestamps Bitcoin proof is attached yet. Without a confirmed Bitcoin anchor, the overall grade remains Partial.',
  },
  {
    match: /^(ANCHOR_PENDING|OTS_PENDING)/,
    severity: 'warn',
    title: 'Bitcoin anchor pending confirmation',
    explain: () =>
      'The Ledger Head digest was submitted to OpenTimestamps calendars and is waiting for inclusion in a mined Bitcoin block. The grade stays Partial until upgraded and confirmed.',
  },
  {
    match: /^(ANCHOR_OFFLINE_POW_ONLY|OTS_CONFIRMED_OFFLINE)/,
    severity: 'warn',
    title: 'Bitcoin anchor verified offline (PoW only)',
    explain: () =>
      'The OpenTimestamps proof and 80-byte Bitcoin block header Proof-of-Work passed locally, but the block hash was not cross-checked against public Bitcoin explorers. Disable Offline mode to corroborate across explorers.',
  },
  {
    match: /^(TEMPORAL_ANCHOR_INVALID|OTS_INVALID)/,
    severity: 'error',
    title: 'Bitcoin anchor proof invalid',
    explain: (raw) => {
      const detail = extractDetail(raw);
      return detail
        ? `The attached OpenTimestamps proof or Bitcoin block header failed verification (${detail}).`
        : 'The attached OpenTimestamps proof or Bitcoin block header failed cryptographic verification.';
    },
  },
  {
    match: 'BACKFILLED_RECORD',
    severity: 'info',
    title: 'Backfilled historical record',
    explain: () =>
      'This PR was merged before GitReceipt was installed and captured during a historical backfill. The Sigstore timestamp proves when the collector observed the merged PR, not when it was originally merged.',
  },
  {
    match: 'COLLECTOR_REVOKED_BUT_ANCHORED_EARLIER',
    severity: 'warn',
    title: 'Collector later revoked, but snapshot anchored before revocation',
    explain: () =>
      'The collector version that signed this snapshot was later revoked in policy, but its confirmed Bitcoin block height strictly precedes the revocation height.',
  },
  {
    match: /^COLLECTOR_DEPRECATED/,
    severity: 'warn',
    title: 'Signed by a deprecated collector version',
    explain: (raw) =>
      `This snapshot was produced by an older collector build (${extractDetail(raw) || 'deprecated'}). It remains verifiable, though updating the workflow is recommended.`,
  },
  {
    match: /^COLLECTOR_REVOKED/,
    severity: 'error',
    title: 'Signed by a revoked collector version',
    explain: (raw) =>
      `The collector version that signed this snapshot is revoked in the bundled security policy (${extractDetail(raw) || 'revoked'}) without an earlier confirmed Bitcoin anchor.`,
  },
  {
    match: /^ORIGIN_RECEIPT_INVALID/,
    severity: 'error',
    title: 'GitHub web-flow commit receipt failed verification',
    explain: (raw) =>
      `An attached GitHub GPG commit receipt did not bind to the merge commit SHA or failed OpenPGP verification (${extractDetail(raw) || 'signature mismatch'}).`,
  },
  {
    match: /^SIGSTORE_VERIFY_FAILED/,
    severity: 'error',
    title: 'Sigstore cryptographic verification failed',
    explain: (raw) =>
      `The Fulcio certificate chain, DSSE signature, or transparency log proof did not validate against the bundled Sigstore trusted root (${extractDetail(raw) || 'verification error'}).`,
  },
  {
    match: /^TRUSTED_TIME_SKEW_EXCEEDED/,
    severity: 'error',
    title: 'Signing time outside 30-minute trusted window',
    explain: () =>
      'The snapshot head timestamp differs by more than 30 minutes from the Rekor/TSA trusted signing time.',
  },
  {
    match: 'TRUSTED_TIME_MISSING',
    severity: 'error',
    title: 'No trusted signing timestamp in Sigstore bundle',
    explain: () =>
      'Neither a verified Rekor integrated time nor an RFC 3161 TSA timestamp was present in the signature bundle.',
  },
  {
    match: /^OIDC_OWNER_ID_MISMATCH/,
    severity: 'error',
    title: 'Repository owner does not match contributor',
    explain: () =>
      'The GitHub Actions OIDC repository owner ID does not match the contributor user ID claimed inside the Ledger Head.',
  },
  {
    match: /^OIDC_RUNNER_ENV_UNTRUSTED/,
    severity: 'error',
    title: 'Not signed on a GitHub-hosted runner',
    explain: () =>
      'The Fulcio certificate reports a runner environment other than github-hosted. Self-hosted runners are rejected to prevent local tampering.',
  },
  {
    match: /^OIDC_ISSUER_MISMATCH/,
    severity: 'error',
    title: 'Unexpected OIDC token issuer',
    explain: () =>
      'The signing certificate was not issued for GitHub Actions OIDC (https://token.actions.githubusercontent.com).',
  },
  {
    match: 'OIDC_BUILD_SIGNER_MISSING',
    severity: 'error',
    title: 'Missing workflow identity in Fulcio certificate',
    explain: () =>
      'The signing certificate is missing the GitHub Actions workflow reference or commit SHA extension required to identify the official collector.',
  },
  {
    match: /^MERKLE_ROOT_MISMATCH/,
    severity: 'error',
    title: 'Merkle root does not match signed Ledger Head',
    explain: () =>
      'Recomputing the RFC 6962 Merkle root from the included PR statements produced a different root than the one signed in head.json.',
  },
  {
    match: 'MERKLE_AUDIT_PATH_INVALID',
    severity: 'error',
    title: 'Single-record Merkle inclusion proof failed',
    explain: () =>
      'The bundled Merkle sibling hashes do not hash up to the recordsMerkleRoot signed in head.json.',
  },
  {
    match: /^MANIFEST_SHA256_MISMATCH/,
    severity: 'error',
    title: 'Manifest hash mismatch',
    explain: () =>
      'The canonical SHA-256 digest of manifest.json does not match the digest committed in the signed Ledger Head.',
  },
  {
    match: /^INDEX_SHA256_MISMATCH/,
    severity: 'error',
    title: 'Proof index hash mismatch',
    explain: () =>
      'The canonical SHA-256 digest of index.json does not match the digest committed in the signed Ledger Head.',
  },
  {
    match: /^TOMBSTONES_SHA256_MISMATCH/,
    severity: 'error',
    title: 'Tombstones hash mismatch',
    explain: () =>
      'The canonical SHA-256 digest of retracted record tombstones does not match the signed Ledger Head.',
  },
  {
    match: 'LEAVES_FILE_MISMATCH',
    severity: 'error',
    title: 'Leaves list does not match PR statements',
    explain: () =>
      'The entries in leaves.json do not match the digests recomputed directly from each record statement.',
  },
  {
    match: /^RECORD_COUNT_MISMATCH/,
    severity: 'error',
    title: 'Record count mismatch',
    explain: () =>
      'The number of PR records in this bundle does not match the recordCount committed in the signed Ledger Head.',
  },
  {
    match: /^RECORD_CONTRIBUTOR_MISMATCH/,
    severity: 'error',
    title: 'Record contributor does not match Ledger Head',
    explain: () =>
      'One or more PR records belong to a different GitHub user ID than the ledger contributor.',
  },
  {
    match: /^DIFF_FALLBACK_COMMIT_DIGEST/,
    severity: 'info',
    title: 'Diff hash used commit fallback',
    explain: () =>
      'GitHub did not serve a patch diff for this PR at capture time (often due to size), so the collector hashed the merge commit metadata instead.',
  },
  {
    match: /^(SYNTHETIC_SAMPLE_PREVIEW|MOCK_VERIFIER_ACTIVE)/,
    severity: 'info',
    title: 'Synthetic showcase snapshot',
    explain: () =>
      'Ledger digests, RFC 6962 Merkle proofs, OTS binary parsing, and Git commit SHA-1 bindings ran live via @gitreceipt/protocol, while Sigstore and OpenPGP checks are simulated for this demo file. Load a GitHub handle or drop any real JSON bundle to run full WebCrypto verification via @gitreceipt/verifier-web.',
  },
];

export function translateWarning(rawCode: string): TranslatedWarning {
  for (const rule of WARNING_RULES) {
    const matched =
      typeof rule.match === 'string' ? rawCode === rule.match : rule.match.test(rawCode);
    if (matched) {
      return {
        code: rawCode,
        severity: rule.severity,
        title: rule.title,
        explanation: rule.explain(rawCode),
      };
    }
  }

  return {
    code: rawCode,
    severity: 'warn',
    title: rawCode.split(':')[0]?.replaceAll('_', ' ') ?? 'Verification notice',
    explanation:
      'The verifier emitted this diagnostic code while inspecting the snapshot. Review the step details for exact cryptographic values.',
  };
}

export function deduplicateWarnings(codes: readonly string[]): TranslatedWarning[] {
  const seen = new Set<string>();
  const result: TranslatedWarning[] = [];
  for (const code of codes) {
    if (seen.has(code)) continue;
    seen.add(code);
    result.push(translateWarning(code));
  }
  const order: Record<WarningSeverity, number> = { error: 0, warn: 1, info: 2 };
  return result.sort((a, b) => order[a.severity] - order[b.severity]);
}
