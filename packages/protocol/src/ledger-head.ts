/**
 * Deterministic Ledger Head hashing, statement construction, and tombstone
 * partitioning helpers shared across `@gitreceipt/verifier-node`,
 * `@gitreceipt/collector`, and `gitreceipt` CLI (IMPLEMENTATION_PLAN §§2.1 & 2.6).
 *
 * Hard invariant: zero Node-only built-ins or dependencies.
 */

import { compareCodeUnits } from './canonicalize.js';
import { IN_TOTO_STATEMENT_TYPE, SCHEMA_URIS } from './constants.js';
import { computeCanonicalSha256 } from './hash.js';
import {
  computeRecordsMerkleRoot,
  sortRecordLeaves,
  type RecordLeafEntry,
} from './merkle.js';
import type {
  LedgerHeadEnvelope,
  Manifest,
  ProofIndex,
  Tombstone,
} from './schemas/ledger.js';
import {
  LedgerHeadStatementSchema,
  type LedgerHeadStatement,
} from './schemas/statement.js';

export interface BuildLedgerHeadStatementParams {
  readonly headSeq: number;
  readonly generatedAt: string;
  readonly contributorUserId: number;
  readonly leaves: readonly RecordLeafEntry[];
  readonly manifest: Manifest;
  readonly index: ProofIndex;
  readonly tombstones: readonly Tombstone[];
  readonly prevHeadDigest: string | null;
}

export interface PartitionTombstonesParams {
  readonly diskTombstones: readonly Tombstone[];
  readonly prevLeaves: readonly RecordLeafEntry[];
}

export interface PartitionedTombstones {
  readonly appliedTombstones: Tombstone[];
  readonly pendingTombstones: Tombstone[];
}

/**
 * Sort tombstones deterministically by ASCII/UTF-16 code-unit order on `recordId`,
 * rejecting duplicate `recordId` entries.
 */
export function sortTombstones(tombstones: readonly Tombstone[]): Tombstone[] {
  const sorted = [...tombstones].sort((a, b) => compareCodeUnits(a.recordId, b.recordId));
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    if (prev !== undefined && curr !== undefined && prev.recordId === curr.recordId) {
      throw new Error(`Duplicate recordId in tombstones: "${curr.recordId}"`);
    }
  }
  return sorted;
}

/**
 * Compute RFC 8785 canonical SHA-256 of canonically sorted tombstones.
 */
export function computeTombstonesSha256(tombstones: readonly Tombstone[]): string {
  return computeCanonicalSha256(sortTombstones(tombstones));
}

/**
 * Compute RFC 8785 canonical SHA-256 of `ledger/manifest.json`.
 */
export function computeManifestSha256(manifest: Manifest): string {
  return computeCanonicalSha256(manifest);
}

/**
 * Compute RFC 8785 canonical SHA-256 of `ledger/index.json`.
 */
export function computeProofIndexSha256(index: ProofIndex): string {
  return computeCanonicalSha256(index);
}

/**
 * Compute RFC 8785 canonical SHA-256 of `headEnvelope.bundle`
 * (used for `prevHeadDigest` chaining and 8-char SVG `<desc>` digest prefix).
 */
export function computeHeadBundleDigest(headEnvelope: LedgerHeadEnvelope): string {
  return computeCanonicalSha256(headEnvelope.bundle);
}

/**
 * Construct and validate an in-toto v1 Ledger Head statement with canonical
 * Merkle root and proof-domain SHA-256 bindings (`subject[0].digest.sha256 === recordsMerkleRoot`).
 */
export function buildLedgerHeadStatement(
  params: BuildLedgerHeadStatementParams,
): LedgerHeadStatement {
  const { sortedLeaves, merkleRoot } = computeRecordsMerkleRoot(params.leaves);
  const manifestSha256 = computeManifestSha256(params.manifest);
  const indexSha256 = computeProofIndexSha256(params.index);
  const tombstonesSha256 = computeTombstonesSha256(params.tombstones);

  return LedgerHeadStatementSchema.parse({
    _type: IN_TOTO_STATEMENT_TYPE,
    subject: [
      {
        name: `gitreceipt:ledger:${params.contributorUserId}`,
        digest: {
          sha256: merkleRoot,
        },
      },
    ],
    predicateType: SCHEMA_URIS.ledgerHeadPredicate,
    predicate: {
      headSeq: params.headSeq,
      generatedAt: params.generatedAt,
      contributorUserId: params.contributorUserId,
      recordCount: sortedLeaves.length,
      recordsMerkleRoot: merkleRoot,
      manifestSha256,
      indexSha256,
      tombstonesSha256,
      prevHeadDigest: params.prevHeadDigest,
    },
  });
}

/**
 * Partition disk tombstones against `prevLeaves` per IMPLEMENTATION_PLAN §2.6:
 * - `appliedTombstones` (`recordId ∉ prevLeaves`): already applied in `prevHead`,
 *   used to verify `prevHead.tombstonesSha256`.
 * - `pendingTombstones` (`recordId ∈ prevLeaves`): newly retracted locally since `prevHead`,
 *   whose `previousLeafDigest` bridges `prevHead.recordsMerkleRoot` until the next signed Head.
 *
 * Both returned arrays are canonically sorted by `compareCodeUnits(recordId)`.
 */
export function partitionTombstones(params: PartitionTombstonesParams): PartitionedTombstones {
  const sortedTombstones = sortTombstones(params.diskTombstones);
  const sortedPrevLeaves = sortRecordLeaves(params.prevLeaves);
  const prevLeafIds = new Set<string>(sortedPrevLeaves.map((leaf) => leaf.recordId));

  const appliedTombstones: Tombstone[] = [];
  const pendingTombstones: Tombstone[] = [];

  for (const tombstone of sortedTombstones) {
    if (prevLeafIds.has(tombstone.recordId)) {
      pendingTombstones.push(tombstone);
    } else {
      appliedTombstones.push(tombstone);
    }
  }

  return {
    appliedTombstones,
    pendingTombstones,
  };
}
