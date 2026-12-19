import type { RecordEnvelope } from '@gitreceipt/protocol';
import type { DiffVerificationResult } from '@gitreceipt/verifier-web';

export interface LocalDiffCheckEntry {
  readonly fileName: string;
  readonly byteLength: number;
  readonly result: DiffVerificationResult;
}

/**
 * Runs 100% client-side triple-hash verification (`SHA-256`, `SHA-384`, `SHA3-256`)
 * of a locally selected/dropped `.diff` or `.patch` file against an attested PR statement
 * using `verifyDiffAgainstStatement` from `@gitreceipt/verifier-web` (lazy-loaded so the
 * initial homepage bundle stays lean). Raw bytes never leave the browser.
 */
export async function checkLocalDiffBytes(
  record: RecordEnvelope | null,
  fileName: string,
  bytes: Uint8Array,
): Promise<LocalDiffCheckEntry | null> {
  if (!record || record.statement === null) {
    return null;
  }
  const { verifyDiffAgainstStatement } = await import('@gitreceipt/verifier-web');
  const result = verifyDiffAgainstStatement(record.statement, bytes);
  return {
    fileName,
    byteLength: bytes.byteLength,
    result,
  };
}
