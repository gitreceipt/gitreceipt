import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { loadCollectorConfig } from './config.js';
import { runCollectorPipeline, type PipelineRunResult } from './pipeline.js';

export async function runMain(
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<PipelineRunResult> {
  const config = loadCollectorConfig(env);
  const result = await runCollectorPipeline({ config });

  const summary = [
    `[gitreceipt] user=${result.contributor.login}(${result.contributor.userId})`,
    `attestation=${result.attestationMode}`,
    `mode=${result.mode}`,
    `reason=${result.reason}`,
    `headSeq=${result.headSeq ?? 'none'}`,
    `signatures=${result.signatureCalls}`,
    `total=${result.totalRecords}`,
    `shown=${result.shownRecords}`,
    `added=${result.addedRecords}`,
    `retainedUnverified=${result.retainedUnverifiedCount}`,
    `appliedTombstones=${result.appliedPendingTombstones}`,
    `probeChanged=${result.probeChangedRecords}`,
    `heartbeat=${result.heartbeatTriggered}`,
    `checkpointed=${result.checkpointed}${result.checkpointReason !== null ? `(${result.checkpointReason})` : ''}`,
    `committed=${result.committed}`,
    `pushed=${result.pushed}`,
  ].join(' ');

  process.stdout.write(`${summary}\n`);
  return result;
}

function isExecutedDirectly(): boolean {
  const entry = process.argv[1];
  if (entry === undefined || entry.length === 0) {
    return false;
  }
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(entry);
  } catch {
    return false;
  }
}

if (isExecutedDirectly()) {
  runMain().catch((error: unknown) => {
    const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
    process.stderr.write(`[gitreceipt] Collector failed (existing cards untouched): ${message}\n`);
    process.exitCode = 1;
  });
}
