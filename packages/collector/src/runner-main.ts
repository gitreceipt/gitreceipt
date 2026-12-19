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
    `otsStamped=${result.otsStampedHeadSeq ?? 'none'}`,
    `otsUpgraded=${result.otsUpgradedHeadSeqs.length}`,
    `receiptsAdded=${result.receiptsAdded}`,
    `retainedUnverified=${result.retainedUnverifiedCount}`,
    `appliedTombstones=${result.appliedPendingTombstones}`,
    `probeChanged=${result.probeChangedRecords}`,
    `heartbeat=${result.heartbeatTriggered}`,
    `checkpointed=${result.checkpointed}${result.checkpointReason !== null ? `(${result.checkpointReason})` : ''}`,
    `committed=${result.committed}`,
    `pushed=${result.pushed}`,
  ].join(' ');

  process.stdout.write(`${summary}\n`);
  for (const warning of result.warnings) {
    process.stderr.write(`[gitreceipt] warning: ${warning}\n`);
  }
  return result;
}
