import { z } from 'zod';

import {
  BitcoinBlockHeaderRecordSchema,
  LeavesFileSchema,
  LedgerHeadEnvelopeSchema,
  ManifestSchema,
  OriginReceiptFileSchema,
  ProofIndexSchema,
  RecordEnvelopeSchema,
  SingleRecordExportSchema,
  SnapshotBundleSchema,
  StatsOnlyLedgerSchema,
  TombstoneSchema,
} from './ledger.js';
import { AlgorithmPolicySchema } from './policy.js';

export type JsonSchemaDocument = Record<string, unknown>;

export type ProtocolJsonSchemaName =
  | 'recordEnvelope'
  | 'manifest'
  | 'proofIndex'
  | 'statsOnlyLedger'
  | 'leavesFile'
  | 'tombstone'
  | 'ledgerHeadEnvelope'
  | 'snapshotBundle'
  | 'singleRecordExport'
  | 'bitcoinBlockHeader'
  | 'originReceipt'
  | 'algorithmPolicy';

export type ProtocolJsonSchemaMap = Readonly<Record<ProtocolJsonSchemaName, JsonSchemaDocument>>;

export interface ExportJsonSchemasOptions {
  readonly target?: 'draft-2020-12' | 'draft-07' | 'draft-04' | 'openapi-3.0';
}

const KEY_PROTOCOL_SCHEMAS = {
  recordEnvelope: RecordEnvelopeSchema,
  manifest: ManifestSchema,
  proofIndex: ProofIndexSchema,
  statsOnlyLedger: StatsOnlyLedgerSchema,
  leavesFile: LeavesFileSchema,
  tombstone: TombstoneSchema,
  ledgerHeadEnvelope: LedgerHeadEnvelopeSchema,
  snapshotBundle: SnapshotBundleSchema,
  singleRecordExport: SingleRecordExportSchema,
  bitcoinBlockHeader: BitcoinBlockHeaderRecordSchema,
  originReceipt: OriginReceiptFileSchema,
  algorithmPolicy: AlgorithmPolicySchema,
} as const;

/**
 * Export JSON Schema documents for all core GitReceipt protocol schemas
 * using Zod v4's isomorphic `z.toJSONSchema()`.
 */
export function exportJsonSchemas(
  options?: ExportJsonSchemasOptions,
): ProtocolJsonSchemaMap {
  const target = options?.target ?? 'draft-2020-12';
  const convert = (schema: z.ZodType): JsonSchemaDocument =>
    z.toJSONSchema(schema, { target }) as JsonSchemaDocument;

  return {
    recordEnvelope: convert(KEY_PROTOCOL_SCHEMAS.recordEnvelope),
    manifest: convert(KEY_PROTOCOL_SCHEMAS.manifest),
    proofIndex: convert(KEY_PROTOCOL_SCHEMAS.proofIndex),
    statsOnlyLedger: convert(KEY_PROTOCOL_SCHEMAS.statsOnlyLedger),
    leavesFile: convert(KEY_PROTOCOL_SCHEMAS.leavesFile),
    tombstone: convert(KEY_PROTOCOL_SCHEMAS.tombstone),
    ledgerHeadEnvelope: convert(KEY_PROTOCOL_SCHEMAS.ledgerHeadEnvelope),
    snapshotBundle: convert(KEY_PROTOCOL_SCHEMAS.snapshotBundle),
    singleRecordExport: convert(KEY_PROTOCOL_SCHEMAS.singleRecordExport),
    bitcoinBlockHeader: convert(KEY_PROTOCOL_SCHEMAS.bitcoinBlockHeader),
    originReceipt: convert(KEY_PROTOCOL_SCHEMAS.originReceipt),
    algorithmPolicy: convert(KEY_PROTOCOL_SCHEMAS.algorithmPolicy),
  };
}
