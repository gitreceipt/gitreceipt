import { describe, expect, it } from 'vitest';

import { buildSampleSnapshotArtifact } from '../lib/sample-snapshot.js';
import { runWebVerification } from '../lib/verifier-engine.js';
import { INITIAL_STEPS, renderApp, type AppState } from './render.js';

function baseState(overrides?: Partial<AppState>): AppState {
  return {
    theme: 'light',
    offline: false,
    loginInput: '',
    status: 'idle',
    loadingMessage: '',
    error: null,
    activeArtifact: null,
    liveSteps: INITIAL_STEPS,
    session: null,
    expandedSteps: new Set(),
    expandedRecords: new Set(),
    recordQuery: '',
    recordFilter: 'all',
    copiedKey: null,
    isDraggingFile: false,
    ...overrides,
  };
}

describe('UI renderer', () => {
  it('renders intake state with GitHub lookup, file dropzone, and zero external CDNs or Unicode stars', () => {
    const html = renderApp(baseState());
    expect(html).toContain('Verify a GitReceipt snapshot');
    expect(html).toContain('raw.githubusercontent.com');
    expect(html).toContain('Drop JSON bundle anywhere on this page');
    expect(html).not.toContain('fonts.googleapis.com');
    expect(html).not.toContain('★');
  });

  it('renders verified workspace with archival receipt slip, explorer links, Merkle drill-down, and honest claim scope', async () => {
    const sample = buildSampleSnapshotArtifact();
    const session = await runWebVerification({
      artifact: sample,
      offline: false,
      onStep: () => {},
    });

    const firstId = session.report.records[0]!.recordId;
    const html = renderApp(
      baseState({
        status: 'ready',
        activeArtifact: sample,
        liveSteps: session.steps,
        session,
        expandedSteps: new Set(['anchor']),
        expandedRecords: new Set([firstId]),
      }),
    );

    expect(html).toContain('VERIFIED');
    expect(html).toContain('not a claim of completeness');
    expect(html).toContain('https://mempool.space/block/');
    expect(html).toContain('https://blockstream.info/block/');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('RFC 6962 inclusion proof verified against signed Ledger Head');
    expect(html).toContain('GPG verified');
    expect(html).not.toContain('★');
  });

  it('escapes hostile PR titles against HTML/XSS injection', async () => {
    const sample = buildSampleSnapshotArtifact();
    const session = await runWebVerification({
      artifact: sample,
      offline: false,
      onStep: () => {},
    });
    const firstId = session.report.records[0]!.recordId;
    const hostileSession = {
      ...session,
      recordMetaById: {
        ...session.recordMetaById,
        [firstId]: {
          ...session.recordMetaById[firstId]!,
          title: '<img src=x onerror=alert(1)>',
        },
      },
    };

    const html = renderApp(
      baseState({
        status: 'ready',
        activeArtifact: sample,
        liveSteps: session.steps,
        session: hostileSession,
      }),
    );

    expect(html).not.toContain('<img src=x onerror=alert(1)>');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });
});
