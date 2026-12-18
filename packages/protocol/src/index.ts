/**
 * Isomorphic GitPrint protocol core (v0.1-lite).
 *
 * Hard invariant (RFC §9.1 & §11.7): this package must remain strictly free of
 * Node-only built-ins and dependencies so it runs identically in Node 22+ and browsers.
 */

export const PROTOCOL_VERSION = '0.1' as const;

export const PROTOCOL_PROFILE = 'v0.1-lite' as const;

/**
 * Provisional identifiers prior to the P1 Naming Freeze Gate (RFC §10.9 & §11.7).
 */
export const DATA_BRANCH_NAME = 'gitprint-data' as const;

export const SCHEMA_URIS = {
  envelope: 'https://gitprint.dev/envelope/v0.1',
  manifest: 'https://gitprint.dev/manifest/v0.1',
  leaves: 'https://gitprint.dev/leaves/v0.1',
  tombstone: 'https://gitprint.dev/tombstone/v0.1',
  githubPrPredicate: 'https://gitprint.dev/schemas/github-pr/v0.1',
  ledgerHeadPredicate: 'https://gitprint.dev/schemas/ledger-head/v0.1',
} as const;
