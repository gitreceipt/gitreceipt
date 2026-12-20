/**
 * Isomorphic GitReceipt protocol core (`v0.1-lite`).
 *
 * Hard invariant (RFC §9.1 & §11.7): zero Node-only built-ins or dependencies.
 * Identical code runs in Node 22.22.2+, GitHub Actions node24, and modern browsers.
 */

export * from './constants.js';
export * from './canonicalize.js';
export * from './hash.js';
export * from './merkle.js';
export * from './ledger-head.js';
export * from './bitcoin.js';
export * from './ots.js';
export * from './git-commit.js';
export * from './web-flow.js';
export * from './schemas/inputs.js';
export * from './schemas/statement.js';
export * from './schemas/ledger.js';
export * from './schemas/policy.js';
export * from './schemas/json-schema.js';

export {
  checkProfileOwner,
  checkProfileOwnerStatus,
  type ProfileOwnerCheckOptions,
  type ProfileOwnerCheckResult,
} from './profile.js';
