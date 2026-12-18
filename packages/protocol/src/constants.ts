/**
 * Canonical constants for GitReceipt v0.1-lite.
 *
 * Hard invariant: `@gitreceipt/protocol` remains strictly isomorphic (Node 22+ and browsers)
 * with zero Node-only built-ins or dependencies.
 */

export const PROTOCOL_VERSION = '0.1' as const;
export const PROTOCOL_PROFILE = 'v0.1-lite' as const;

export const BRAND_NAME = 'GitReceipt' as const;
export const CLI_COMMAND = 'gitreceipt' as const;
export const CANONICAL_REPO = 'gitreceipt/gitreceipt' as const;
export const DATA_BRANCH_NAME = 'gitreceipt-data' as const;
export const WORKFLOW_FILENAME = 'gitreceipt.yml' as const;
export const WORKFLOW_PATH = `.github/workflows/${WORKFLOW_FILENAME}` as const;

/**
 * Full Fulcio Build Signer URI prefix (OID 1.3.6.1.4.1.57264.1.9 includes `https://github.com/`).
 */
export const OFFICIAL_WORKFLOW_REF_PREFIX =
  `https://github.com/${CANONICAL_REPO}/.github/workflows/sync.yml@` as const;

/**
 * GitHub Actions `uses:` prefix without scheme.
 */
export const OFFICIAL_WORKFLOW_USES_PREFIX =
  `${CANONICAL_REPO}/.github/workflows/sync.yml@` as const;

export const README_MARKER_START = '<!-- GITRECEIPT:START -->' as const;
export const README_MARKER_END = '<!-- GITRECEIPT:END -->' as const;

export const GITHUB_API_ORIGIN = 'https://api.github.com' as const;
export const GITHUB_OIDC_ISSUER = 'https://token.actions.githubusercontent.com' as const;

export const BOT_GIT_AUTHOR = {
  name: 'github-actions[bot]',
  email: '41898282+github-actions[bot]@users.noreply.github.com',
} as const;

export const IN_TOTO_STATEMENT_TYPE = 'https://in-toto.io/Statement/v1' as const;

export const SCHEMA_URIS = {
  envelope: 'https://gitreceipt.dev/envelope/v0.1',
  manifest: 'https://gitreceipt.dev/manifest/v0.1',
  leaves: 'https://gitreceipt.dev/leaves/v0.1',
  tombstone: 'https://gitreceipt.dev/tombstone/v0.1',
  statsOnly: 'https://gitreceipt.dev/stats-only/v0.1',
  retainedUnverified: 'https://gitreceipt.dev/retained-unverified/v0.1',
  snapshotBundle: 'https://gitreceipt.dev/snapshot-bundle/v0.1',
  singleRecordExport: 'https://gitreceipt.dev/single-record-export/v0.1',
  policy: 'https://gitreceipt.dev/policy/v0.1',
  githubPrPredicate: 'https://gitreceipt.dev/schemas/github-pr/v0.1',
  ledgerHeadPredicate: 'https://gitreceipt.dev/schemas/ledger-head/v0.1',
} as const;

export const SUPPORTED_THEMES = ['receipt', 'github', 'emission', 'rail'] as const;
export type ThemeName = (typeof SUPPORTED_THEMES)[number];
export const DEFAULT_THEME = 'receipt' as const;

export const DEFAULT_POLICY_VERSION = '2026.12' as const;
export const HEARTBEAT_INTERVAL_DAYS = 30 as const;
export const STALE_WARNING_DAYS = 45 as const;
export const UPSTREAM_PROBE_BATCH_SIZE = 50 as const;
export const GRAPHQL_SEARCH_BISECT_THRESHOLD = 900 as const;
export const MAX_DIFF_BYTES = 1_048_576 as const;
