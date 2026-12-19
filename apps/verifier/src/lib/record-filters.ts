import type { RecordDisplayMeta, VerificationReport } from '../types/verifier-contract.js';
import type { RecordFilterMode } from '../ui/render.js';

export interface RecordFacetOptions {
  readonly years: readonly string[];
  readonly languages: readonly string[];
}

export function extractMergeYear(isoTimestamp: string | null | undefined): string | null {
  if (!isoTimestamp) return null;
  const match = /^(\d{4})/.exec(isoTimestamp.trim());
  return match?.[1] ?? null;
}

export function extractRecordFilterOptions(
  records: readonly VerificationReport[],
  recordMetaById: Readonly<Record<string, RecordDisplayMeta>>,
): RecordFacetOptions {
  const yearSet = new Set<string>();
  const langSet = new Set<string>();

  for (const rec of records) {
    const year = extractMergeYear(rec.evidenceAge.prMergedAt);
    if (year) yearSet.add(year);

    const lang = recordMetaById[rec.recordId]?.primaryLanguage?.trim();
    if (lang) langSet.add(lang);
  }

  const years = Array.from(yearSet).sort((a, b) => b.localeCompare(a));
  const languages = Array.from(langSet).sort((a, b) => a.localeCompare(b));
  return { years, languages };
}

export function filterVerificationRecords(params: {
  readonly records: readonly VerificationReport[];
  readonly recordMetaById: Readonly<Record<string, RecordDisplayMeta>>;
  readonly query: string;
  readonly statusFilter: RecordFilterMode;
  readonly yearFilter: string;
  readonly languageFilter: string;
}): readonly VerificationReport[] {
  const query = params.query.trim().toLowerCase();

  return params.records.filter((rec) => {
    const meta = params.recordMetaById[rec.recordId];

    if (params.statusFilter === 'receipt' && rec.dimensions.originReceipt.status !== 'verified') {
      return false;
    }
    if (params.statusFilter === 'archived' && rec.dimensions.upstreamStatus.status !== 'archived') {
      return false;
    }
    if (params.statusFilter === 'gone' && rec.dimensions.upstreamStatus.status !== 'gone') {
      return false;
    }

    if (params.yearFilter) {
      const year = extractMergeYear(rec.evidenceAge.prMergedAt);
      if (year !== params.yearFilter) return false;
    }

    if (params.languageFilter) {
      const lang = meta?.primaryLanguage?.trim() ?? '';
      if (lang !== params.languageFilter) return false;
    }

    if (!query) return true;
    const hay = `${meta?.repoFullName ?? ''} #${meta?.prNumber ?? ''} ${meta?.title ?? ''} ${rec.recordId}`.toLowerCase();
    return hay.includes(query);
  });
}
