import { describe, expect, it } from 'vitest';

import {
  AI_AGENT_PROMPT,
  CLI_QUICKSTART_COMMANDS,
  LLMS_INSTALL_SHA256,
} from '../lib/quickstart.js';
import { buildSampleSnapshotArtifact } from '../lib/sample-snapshot.js';
import { runWebVerification } from '../lib/verifier-engine.js';
import { INITIAL_STEPS, renderApp, type AppState } from './render.js';

function baseState(overrides?: Partial<AppState>): AppState {
  return {
    locale: 'en',
    theme: 'light',
    offline: false,
    activeTrack: 'cli',
    specimenTheme: 'receipt',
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
    recordYearFilter: '',
    recordLanguageFilter: '',
    diffChecksByRecordId: {},
    draggingDiffRecordId: null,
    copiedKey: null,
    isDraggingFile: false,
    ...overrides,
  };
}

describe('UI renderer (Dual-Audience Homepage + Live Verifier)', () => {
  it('renders dual-audience overview with CLI quickstart, live 4-theme specimen, 5-layer proof chain, and embedded verifier', () => {
    const html = renderApp(baseState());
    expect(html).toContain('STATIC · ZERO-PAT · CRYPTOGRAPHICALLY VERIFIABLE');
    expect(html).toContain('Verifiable receipts for your external GitHub PRs.');
    expect(html).toContain('Manual (CLI)');
    expect(html).toContain('AI Install');
    expect(html).toContain('npx gitreceipt@0.2.0 init');
    expect(html).toContain('data-copy-value="' + CLI_QUICKSTART_COMMANDS.replaceAll('<', '&lt;').replaceAll('>', '&gt;') + '"');
    expect(html).toContain('Live SVG · light');
    expect(html).toContain('raw.githubusercontent.com');
    expect(html).toContain('Drop JSON bundle anywhere on this page');
    expect(html).toContain('5-layer cryptographic proof chain');
    expect(html).toContain('540 ms in-browser (Web Worker) · 148 ms in Node');
    expect(html).not.toContain('fonts.googleapis.com');
    expect(html).not.toContain('★');
  });

  it('switches to AI Agent track with copyable prompt, pinned Document-SHA256, and guardrails', () => {
    const html = renderApp(baseState({ activeTrack: 'agent', specimenTheme: 'github', theme: 'dark' }));
    expect(html).toContain(LLMS_INSTALL_SHA256);
    expect(html).toContain('ZERO PAT · SHA-PINNED WORKFLOW · IDEMPOTENT --yes · 12 JSON SCHEMAS');
    expect(html).toContain('data-copy-key="agent-prompt"');
    expect(html).toContain('theme: github · BTC #928,412 · 3/4 GPG');
    expect(AI_AGENT_PROMPT).toContain(LLMS_INSTALL_SHA256);
  });

  it('jumps straight to verification report without homepage marketing clutter when an artifact is active', async () => {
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
    expect(html).toContain('<span>Overview</span>');
    expect(html).not.toContain('Verifiable receipts for your external GitHub PRs.');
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
