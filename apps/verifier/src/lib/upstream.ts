import type { LatestObservation, RecordEnvelope, UpstreamStatus } from '@gitreceipt/protocol';

const severity = { alive: 0, unknown: 1, archived: 2, gone: 3 };

/** Match the collector: latest observation per repository, conservative tie-break. */
export function repositoryCounts(records: readonly RecordEnvelope[]) {
  const latest = new Map<number, LatestObservation>();
  for (const record of records) {
    const id = record.statement?.predicate.repository.repoId;
    if (id === undefined) continue;
    const next = record.latestObservation;
    const prev = latest.get(id);
    const elapsed = prev ? Date.parse(next.checkedAt) - Date.parse(prev.checkedAt) : 0;
    if (!prev || elapsed > 0 || (elapsed === 0 && severity[next.upstreamStatus] > severity[prev.upstreamStatus])) {
      latest.set(id, next);
    }
  }
  const counts: Record<UpstreamStatus, number> = { alive: 0, archived: 0, gone: 0, unknown: 0 };
  for (const value of latest.values()) counts[value.upstreamStatus]++;
  return counts;
}
