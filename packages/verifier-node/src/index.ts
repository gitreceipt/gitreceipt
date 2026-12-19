/**
 * Shared Node.js Sigstore, OpenTimestamps, web-flow receipt, and ledger verification
 * engine (`@gitreceipt/verifier-node`).
 *
 * Used by both `@gitreceipt/collector` (pre-inherit verification & pre-push self-check)
 * and `gitreceipt` CLI (`gitreceipt verify`).
 *
 * Hard invariant: trust roots and `algorithm-policy.json` are NEVER read from untrusted
 * snapshot bundles, single-record exports, or ledger directories.
 */

export * from './trust-root.js';
export * from './oidc.js';
export * from './verify-sigstore.js';
export * from './verify-ots.js';
export * from './verify-receipt.js';
export * from './verify-ledger.js';
