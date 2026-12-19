import { computeMultiHash, type RecordEnvelope } from '@gitreceipt/protocol';
import { describe, expect, it } from 'vitest';

import { INITIAL_STEPS, renderApp, type AppState } from '../ui/render.js';
import { checkLocalDiffBytes } from './diff-verify.js';
import {
  extractRecordFilterOptions,
  filterVerificationRecords,
} from './record-filters.js';
import { buildSampleSnapshotArtifact } from './sample-snapshot.js';
import { runWebVerification } from './verifier-engine.js';

function makeState(overrides?: Partial<AppState>): AppState {
  return {
    locale: 'en',
    theme: 'light',
    offline: false,
    activeTrack: 'cli',
    specimenTheme: 'receipt',
    loginInput: '',
    status: 'ready',
    loadingMessage: '',
    error: null,
    activeArtifact: null,
    liveSteps: INITIAL_STEPS,
    session: null,
    expandedSteps: new Set(),
    expandedRecords: new Set(),
    recordQuery: '',
    recordFilter: 'all',
    recordYearFilter: '',
    recordLanguageFilter: '',
    diffChecksByRecordId: {},
    draggingDiffRecordId: null,
    copiedKey: null,
    isDraggingFile: false,
    ...overrides,
  };
}

describe('in-browser local .diff triple-hash verification & year/language filters', () => {
  it('verifies matching .diff bytes (all 3 digests) and detects tampered .diff bytes in both en and zh-CN', async () => {
    const sample = buildSampleSnapshotArtifact();
    const session = await runWebVerification({
      artifact: sample,
      offline: false,
      onStep: () => {},
    });

    const firstId = session.report.records[0]!.recordId;
    const origEnvelope = session.recordMetaById[firstId]!.recordEnvelope!;
    const patchBytes = new TextEncoder().encode('diff --git a/a.ts b/a.ts\n+export const ok = true;\n');
    const multi = computeMultiHash(patchBytes);

    // Clone statement with real triple digest of patchBytes
    const hashedEnvelope: RecordEnvelope = {
      ...origEnvelope,
      statement: {
        ...origEnvelope.statement!,
        subject: [
          {
            name: origEnvelope.statement!.subject[0]!.name,
            digest: {
              sha256: multi.sha256,
              sha384: multi.sha384,
              sha3_256: multi.sha3_256,
            },
          },
        ],
      },
    };

    const matchEntry = await checkLocalDiffBytes(hashedEnvelope, 'pr-74219.diff', patchBytes);
    expect(matchEntry).not.toBeNull();
    expect(matchEntry!.result.status).toBe('match');
    expect(matchEntry!.result.mismatchedAlgorithms).toEqual([]);

    const tamperedBytes = new TextEncoder().encode('diff --git a/a.ts b/a.ts\n+export const ok = false;\n');
    const mismatchEntry = await checkLocalDiffBytes(hashedEnvelope, 'tampered.diff', tamperedBytes);
    expect(mismatchEntry).not.toBeNull();
    expect(mismatchEntry!.result.status).toBe('mismatch');
    expect(mismatchEntry!.result.mismatchedAlgorithms).toEqual(['sha256', 'sha384', 'sha3_256']);

    const sessionWithHashed = {
      ...session,
      recordMetaById: {
        ...session.recordMetaById,
        [firstId]: {
          ...session.recordMetaById[firstId]!,
          recordEnvelope: hashedEnvelope,
        },
      },
    };

    const enMatchHtml = renderApp(
      makeState({
        locale: 'en',
        activeArtifact: sample,
        session: sessionWithHashed,
        expandedRecords: new Set([firstId]),
        diffChecksByRecordId: { [firstId]: matchEntry! },
      }),
    );
    expect(enMatchHtml).toContain('Verify local .diff patch');
    expect(enMatchHtml).toContain('All 3 digests match');
    expect(enMatchHtml).toContain('pr-74219.diff');
    expect(enMatchHtml).toContain('SHA-256');
    expect(enMatchHtml).toContain('SHA-384');
    expect(enMatchHtml).toContain('SHA3-256');
    expect(enMatchHtml).toContain('data-action="clear-diff-check"');

    const zhMismatchHtml = renderApp(
      makeState({
        locale: 'zh-CN',
        activeArtifact: sample,
        session: sessionWithHashed,
        expandedRecords: new Set([firstId]),
        diffChecksByRecordId: { [firstId]: mismatchEntry! },
      }),
    );
    expect(zhMismatchHtml).toContain('核对本地 .diff 补丁');
    expect(zhMismatchHtml).toContain('摘要不匹配');
    expect(zhMismatchHtml).toContain('tampered.diff');
    expect(zhMismatchHtml).toContain('不匹配');
    expect(zhMismatchHtml).toContain('清除');
  });

  it('shows quiet honest fallback note when PR diffStatus is not hashed (en and zh-CN)', async () => {
    const sample = buildSampleSnapshotArtifact();
    const session = await runWebVerification({
      artifact: sample,
      offline: false,
      onStep: () => {},
    });

    const firstId = session.report.records[0]!.recordId;
    const origEnvelope = session.recordMetaById[firstId]!.recordEnvelope!;
    const fallbackEnvelope: RecordEnvelope = {
      ...origEnvelope,
      statement: {
        ...origEnvelope.statement!,
        subject: [
          {
            name: origEnvelope.statement!.subject[0]!.name,
            digest: { gitCommit: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678' },
          },
        ],
        predicate: {
          ...origEnvelope.statement!.predicate,
          pullRequest: {
            ...origEnvelope.statement!.predicate.pullRequest,
            diffStatus: 'too_large',
          },
        },
      },
    };

    const sessionFallback = {
      ...session,
      recordMetaById: {
        ...session.recordMetaById,
        [firstId]: {
          ...session.recordMetaById[firstId]!,
          recordEnvelope: fallbackEnvelope,
        },
      },
    };

    const enHtml = renderApp(
      makeState({
        locale: 'en',
        activeArtifact: sample,
        session: sessionFallback,
        expandedRecords: new Set([firstId]),
      }),
    );
    expect(enHtml).toContain('diffStatus: too_large');
    expect(enHtml).toContain('gitCommit digest fallback');
    expect(enHtml).not.toContain('data-input="diff-file"');

    const zhHtml = renderApp(
      makeState({
        locale: 'zh-CN',
        activeArtifact: sample,
        session: sessionFallback,
        expandedRecords: new Set([firstId]),
      }),
    );
    expect(zhHtml).toContain('未记录补丁 diff 哈希');
    expect(zhHtml).toContain('diffStatus: too_large');
  });

  it('extracts descending years and sorted languages and filters records cleanly', async () => {
    const sample = buildSampleSnapshotArtifact();
    const session = await runWebVerification({
      artifact: sample,
      offline: false,
      onStep: () => {},
    });

    const facets = extractRecordFilterOptions(session.report.records, session.recordMetaById);
    expect(facets.years).toEqual(['2026', '2025']);
    expect(facets.languages).toEqual(['Go', 'TypeScript']);

    const only2026Ts = filterVerificationRecords({
      records: session.report.records,
      recordMetaById: session.recordMetaById,
      query: '',
      statusFilter: 'all',
      yearFilter: '2026',
      languageFilter: 'TypeScript',
    });
    expect(only2026Ts).toHaveLength(3);

    const only2025Go = filterVerificationRecords({
      records: session.report.records,
      recordMetaById: session.recordMetaById,
      query: '',
      statusFilter: 'all',
      yearFilter: '2025',
      languageFilter: 'Go',
    });
    expect(only2025Go).toHaveLength(1);
    expect(only2025Go[0]!.recordId).toBe('PR_kwDOExample04');

    const emptyCombo = filterVerificationRecords({
      records: session.report.records,
      recordMetaById: session.recordMetaById,
      query: '',
      statusFilter: 'all',
      yearFilter: '2026',
      languageFilter: 'Go',
    });
    expect(emptyCombo).toHaveLength(0);

    const enHtml = renderApp(
      makeState({
        locale: 'en',
        activeArtifact: sample,
        session,
        recordYearFilter: '2026',
        recordLanguageFilter: 'TypeScript',
      }),
    );
    expect(enHtml).toContain('All years');
    expect(enHtml).toContain('All languages');
    expect(enHtml).toContain('data-select="record-year"');
    expect(enHtml).toContain('data-select="record-language"');

    const zhHtml = renderApp(
      makeState({
        locale: 'zh-CN',
        activeArtifact: sample,
        session,
      }),
    );
    expect(zhHtml).toContain('全部年份');
    expect(zhHtml).toContain('全部语言');
  });
});
