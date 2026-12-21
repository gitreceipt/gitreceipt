import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { AlgorithmPolicySchema } from '@gitreceipt/protocol';
import { describe, expect, it } from 'vitest';

import { parseArtifactJson } from '../lib/loader.js';
import {
  AI_AGENT_PROMPT,
  CLI_QUICKSTART_COMMANDS,
  LLMS_INSTALL_SHA256,
} from '../lib/quickstart.js';
import { buildSampleSnapshotArtifact } from '../lib/sample-snapshot.js';
import { runWebVerification } from '../lib/verifier-engine.js';
import { INITIAL_STEPS, renderApp, renderRecordResults, type AppState } from './render.js';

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
  it('renders dual-audience overview with concise CLI quickstart, live 4-theme specimen, 5-layer proof chain, and embedded verifier', () => {
    const html = renderApp(baseState());
    expect(html).toContain('STATIC SVG · NO TOKEN · OFFLINE VERIFIABLE');
    expect(html).toContain('Show the world where your pull requests landed.');
    expect(html).toContain('Manual (CLI)');
    expect(html).toContain('AI Install');
    expect(html).toContain('npx @gitreceipt/cli@0.3.0 init');
    expect(html).toContain('git add .github/workflows/gitreceipt.yml README.md');
    expect(html).toContain('git commit -m &quot;chore: configure GitReceipt&quot;');
    expect(html).toContain('README.md#quickstart');
    expect(html.indexOf('tab-track-agent')).toBeLessThan(html.indexOf('tab-track-cli'));
    expect(html).not.toContain('secondary-cli-list');
    expect(html).toContain('Public merged PRs only by default:');
    expect(html).toContain('does not erase past Git commit history automatically');
    expect(html).toContain('Technical spec →');
    expect(html).toContain('Full boundaries &amp; threat model →');
    expect(html).toContain(
      'data-copy-value="' +
        CLI_QUICKSTART_COMMANDS.replaceAll('<', '&lt;')
          .replaceAll('>', '&gt;')
          .replaceAll('"', '&quot;') +
        '"',
    );
    expect(html).toContain('Live SVG · light');
    expect(html).toContain('raw.githubusercontent.com');
    expect(html).toContain('Drop JSON bundle anywhere on this page');
    expect(html).toContain('Why you can trust every receipt');
    expect(html).toContain('Scope · snapshot membership');
    expect(html).not.toContain('workflow-compare-heading');
    expect(html).toContain('href="https://github.com/gitreceipt/gitreceipt"');
    expect(html).not.toContain('fonts.googleapis.com');
    expect(html).not.toContain('★');
  });

  it('switches to AI Install track with a concise prompt and collapsed safety rules + Document-SHA256', () => {
    const html = renderApp(baseState({ activeTrack: 'agent', specimenTheme: 'github', theme: 'dark' }));
    expect(html).toContain('<details class="install-details">');
    expect(html).toContain('Safety rules &amp; verification hash');
    expect(html).toContain(LLMS_INSTALL_SHA256);
    expect(html).toContain('data-copy-key="agent-prompt"');
    expect(html).toContain('<span>theme: github</span>');
    expect(html).toContain('specimen-canvas-card is-dark');
    expect(html).toContain('specimen-canvas-card is-light');
    expect(html).toContain('data-action="open-specimen-zoom"');
    expect(AI_AGENT_PROMPT).not.toContain(LLMS_INSTALL_SHA256);

    const zoomed = renderApp(
      baseState({ activeTrack: 'agent', specimenTheme: 'github', specimenZoomMode: 'light' }),
    );
    expect(zoomed).toContain('specimen-lightbox-backdrop');
    expect(zoomed).toContain('1:1 (780px)');

    const expanded = renderApp(
      baseState({ activeTrack: 'agent', agentDetailsOpen: true, specimenTheme: 'github', theme: 'dark' }),
    );
    expect(expanded).toContain('<details class="install-details" open>');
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
    expect(html).not.toContain('data-action="download-report"');
    expect(html).toContain('<span>Overview</span>');
    expect(html).not.toContain('Show the world where your pull requests landed.');
    expect(html).toContain('not a claim of completeness');
    expect(html).toContain('https://mempool.space/block/');
    expect(html).toContain('https://blockstream.info/block/');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain('RFC 6962 inclusion proof verified against signed Ledger Head');
    expect(html).toContain('GPG verified');
    expect(html).not.toContain('data-action="download-proof"');
    expect(html).not.toContain('★');
  });

  it('offers the selected PR proof in both languages only after trusted verification', async () => {
    const fixtures = resolve(import.meta.dirname, '../../../../fixtures/conformance');
    const artifact = parseArtifactJson(
      readFileSync(resolve(fixtures, 'sandbox-ledger/ledger/snapshot-bundle.json'), 'utf8'),
      { sourceLabel: 'snapshot-bundle.json' },
    );
    const policy = AlgorithmPolicySchema.parse(
      JSON.parse(readFileSync(resolve(fixtures, 'sandbox-policy.json'), 'utf8')),
    );
    const params = { artifact, offline: true, onStep: () => {} };
    const session = await runWebVerification({ ...params, options: { policy } });
    const selected = session.report.records[1]!.recordId;
    const state = baseState({
      status: 'ready',
      activeArtifact: artifact,
      session,
      recordQuery: selected,
      expandedRecords: new Set([selected]),
    });
    const html = renderApp(state);
    expect(html).toContain('Download PR proof');
    expect(html).toMatch(new RegExp(`data-action="download-proof"\\s+data-record-id="${selected}"`));
    expect(renderApp({ ...state, locale: 'zh-CN' })).toContain('下载单条 PR 证明');

    const checking = renderApp({ ...state, status: 'verifying', session: null });
    expect(checking).toContain('Checking membership');
    expect(checking).not.toContain('data-action="download-proof"');
    const untrusted = await runWebVerification(params);
    const invalid = renderApp({ ...state, session: untrusted });
    expect(invalid).not.toContain('data-action="download-proof"');
    expect(invalid).not.toContain('This record belongs to the signed snapshot');
    expect(invalid).toContain('The path matches the supplied Merkle root, but verification failed.');
    expect(invalid).toContain('data-action="download-report"');
  });

  it('shows the finished head evidence for a signed empty ledger', async () => {
    const sample = buildSampleSnapshotArtifact();
    if (sample.kind !== 'snapshot') throw new Error('Expected a snapshot');
    const session = await runWebVerification({ artifact: sample, offline: true, onStep: () => {} });
    const artifact = { ...sample, raw: { ...sample.raw, records: [], index: [] } };
    const html = renderApp(baseState({
      status: 'ready', activeArtifact: artifact,
      session: {
        ...session, artifact,
        headAnchor: session.report.records[0]!.dimensions.temporalAnchor,
        report: {
          ...session.report, records: [],
          ledger: { ...session.report.ledger, verifiedRecordCount: 0 },
        },
      },
    }));
    expect(html).toContain('Signature and empty ledger verified');
    expect(html).toContain('This snapshot contains no PR records.');
    expect(html).toContain('(POW)');
    expect(html).not.toContain('CHECKING…');
  });

  it('uses a calm clock state instead of warning triangles when waiting for Bitcoin block confirmation', async () => {
    const sample = buildSampleSnapshotArtifact();
    const session = await runWebVerification({ artifact: sample, offline: false, onStep: () => {} });
    const pendingSteps = session.steps.map((step) =>
      step.id === 'anchor' ? { ...step, state: 'pending' as const } : step,
    );
    const pendingAnchor = {
      status: 'pending' as const,
      bitcoinBlockHeight: null,
      bitcoinBlockHash: null,
      bitcoinBlockTime: null,
      coversFullBundle: true,
      blockHeaderSource: 'unverified_header' as const,
      pendingCalendars: ['https://a.pool.opentimestamps.org'],
    };
    const pendingReport = {
      ...session.report,
      overallGrade: 'partial' as const,
      warnings: ['ANCHOR_PENDING', 'ACCOUNT_ID_UNCONFIRMED_RATE_LIMIT'],
      records: session.report.records.map((r) => ({
        ...r,
        dimensions: { ...r.dimensions, temporalAnchor: pendingAnchor },
      })),
    };
    const html = renderApp(
      baseState({
        locale: 'zh-CN',
        status: 'ready',
        activeArtifact: sample,
        session: {
          ...session,
          headAnchor: pendingAnchor,
          report: pendingReport,
          steps: pendingSteps,
        },
      }),
    );
    expect(html).toContain('receipt-stamp grade-pending');
    expect(html).toContain('step-icon state-pending');
    expect(html).toContain('已通过 4 / 6 项 · 1 项等待中');
    expect(html).toContain('状态说明');
    expect(html).not.toContain('step-icon state-warn');
    expect(html).not.toContain('sev-warn');
  });

  it('limits long result lists but searches every record before pagination', async () => {
    const artifact = buildSampleSnapshotArtifact();
    const session = await runWebVerification({ artifact, offline: true, onStep: () => {} });
    const records = Array.from({ length: 51 }, (_, index) => ({
      ...session.report.records[0]!, recordId: `PR_test_${index}`,
    }));
    const state = baseState({ session: { ...session, report: { ...session.report, records } } });
    const page = renderRecordResults(state);
    expect(page).toContain('Show more');
    expect(page).not.toContain('data-record-id="PR_test_50"');
    const all = renderRecordResults({ ...state, recordLimit: 100 });
    expect(all).toContain('data-record-id="PR_test_50"');
    expect(all).not.toContain('Show more');
    const match = renderRecordResults({ ...state, recordQuery: 'PR_test_50' });
    expect(match).toContain('data-record-id="PR_test_50"');
    expect(match).not.toContain('data-record-id="PR_test_0"');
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

  it('collapses passing verification steps by default and places PR records ahead of info-only notes', async () => {
    const sample = buildSampleSnapshotArtifact();
    const session = await runWebVerification({
      artifact: sample,
      offline: false,
      onStep: () => {},
    });
    const sessionWithInfoNote = {
      ...session,
      report: {
        ...session.report,
        warnings: ['ACCOUNT_ID_UNCONFIRMED_RATE_LIMIT'],
      },
    };

    const collapsedHtml = renderApp(
      baseState({
        locale: 'zh-CN',
        status: 'ready',
        activeArtifact: sample,
        liveSteps: session.steps,
        session: sessionWithInfoNote,
      }),
    );

    expect(collapsedHtml).toContain('data-action="toggle-steps-panel"');
    expect(collapsedHtml).toContain('aria-expanded="false"');
    expect(collapsedHtml).toContain('展开详情');
    expect(collapsedHtml).not.toContain('id="steps-panel-list"');
    expect(collapsedHtml.indexOf('id="records-heading"')).toBeLessThan(
      collapsedHtml.indexOf('id="warnings-heading"'),
    );

    const expandedHtml = renderApp(
      baseState({
        locale: 'zh-CN',
        status: 'ready',
        activeArtifact: sample,
        liveSteps: session.steps,
        session: sessionWithInfoNote,
        stepsExpanded: true,
      }),
    );
    expect(expandedHtml).toContain('aria-expanded="true"');
    expect(expandedHtml).toContain('收起');
    expect(expandedHtml).toContain('id="steps-panel-list"');

    const failedSteps = session.steps.map((s) =>
      s.id === 'sigstore' ? { ...s, state: 'fail' as const } : s,
    );
    const failedHtml = renderApp(
      baseState({
        locale: 'zh-CN',
        status: 'ready',
        activeArtifact: sample,
        liveSteps: failedSteps,
        session: {
          ...session,
          steps: failedSteps,
          report: {
            ...session.report,
            overallGrade: 'invalid',
            warnings: ['SIGSTORE_VERIFY_FAILED'],
          },
        },
      }),
    );
    expect(failedHtml).toContain('aria-expanded="true"');
    expect(failedHtml).toContain('id="steps-panel-list"');
    expect(failedHtml.indexOf('id="warnings-heading"')).toBeLessThan(
      failedHtml.indexOf('id="records-heading"'),
    );
  });

  it('renders live preview bar, unsigned user preview actions, and 404 preview fallback CTA', async () => {
    const sample = buildSampleSnapshotArtifact();
    if (sample.kind !== 'snapshot') throw new Error('Expected snapshot');

    const idleHtml = renderApp(baseState({ locale: 'zh-CN' }));
    expect(idleHtml).toContain('data-form="live-preview"');
    expect(idleHtml).toContain('输入 GitHub 用户名，3 秒看你的小票…');

    const previewHtml = renderApp(
      baseState({
        locale: 'zh-CN',
        previewLoginInput: 'alice',
        previewData: {
          login: 'alice',
          fetchedAt: '2026-12-20T00:00:00.000Z',
          totalCount: 4,
          sampledCount: 4,
          truncated: false,
          repoMetaPartial: false,
          hasVerifiedSnapshot: true,
          manifest: {
            ...sample.raw.manifest,
            attestationMode: 'p0-collected',
            contributor: { userId: 42, login: 'alice' },
          },
          index: sample.raw.index,
        },
      }),
    );

    expect(previewHtml).toContain('未签名预览 · @alice');
    expect(previewHtml).toContain('实时未签名预览');
    expect(previewHtml).not.toContain('SIGSTORE · 账本头');
    expect(previewHtml).toContain('data-action="download-preview-png"');
    expect(previewHtml).toContain('data-action="download-preview-svg"');
    expect(previewHtml).toContain('data-action="verify-preview-user"');
    expect(previewHtml).toContain('data-action="reset-preview"');

    const notFoundHtml = renderApp(
      baseState({
        locale: 'zh-CN',
        error: 'No GitReceipt snapshot found for @alice',
        errorPreviewLogin: 'alice',
      }),
    );
    expect(notFoundHtml).toContain('data-action="preview-from-error"');
    expect(notFoundHtml).toContain('先 3 秒预览 @alice 的小票 →');
  });

  it('renders 2026 annual receipt mode, share link, and 0-PR fallback CTA', () => {
    const sampleAnnualHtml = renderApp(
      baseState({
        locale: 'zh-CN',
        previewMode: 'annual',
      }),
    );
    expect(sampleAnnualHtml).toContain('data-action="set-preview-mode"');
    expect(sampleAnnualHtml).toContain('2026 年度小票');
    expect(sampleAnnualHtml).toContain('2026 年度 GITHUB 开发凭条');
    expect(sampleAnnualHtml).toContain('data-action="download-annual-png"');
    expect(sampleAnnualHtml).not.toContain('data-action="copy-annual-share"');
    expect(sampleAnnualHtml).not.toContain('★');

    const userAnnualHtml = renderApp(
      baseState({
        locale: 'zh-CN',
        previewMode: 'annual',
        previewLoginInput: 'MiohalationM',
        annualData: {
          login: 'MiohalationM',
          year: 2026,
          fetchedAt: '2026-12-20T00:00:00.000Z',
          scopeEndDate: '2026-12-20',
          publicReposTotal: 9,
          activeReposCount: 9,
          createdReposCount: 4,
          totalStars: 28,
          totalForks: 3,
          commitsCount: 243,
          mergedPrsCount: 7,
          externalMergedPrsCount: 3,
          topLanguages: [
            { name: 'Swift', count: 3 },
            { name: 'Go', count: 2 },
          ],
          topRepos: [
            {
              fullName: 'MiohalationM/BiliArknights-IPA-Patcher',
              name: 'BiliArknights-IPA-Patcher',
              language: 'Swift',
              stars: 24,
              activeInYear: true,
            },
          ],
          hasVerifiedSnapshot: true,
        },
      }),
    );
    expect(userAnnualHtml).toContain('@MiohalationM');
    expect(userAnnualHtml).toContain('243');
    expect(userAnnualHtml).toContain('BiliArknights-IPA-Patcher');
    expect(userAnnualHtml).toContain('cd MiohalationM/MiohalationM');
    expect(userAnnualHtml).toContain('data-action="copy-annual-share"');
    expect(userAnnualHtml).toContain('data-action="verify-preview-user"');
    expect(userAnnualHtml).toContain('data-action="reset-annual"');
    expect(userAnnualHtml).not.toContain('SIGSTORE');

    const userAnnualAgentHtml = renderApp(
      baseState({
        locale: 'zh-CN',
        activeTrack: 'agent',
        previewMode: 'annual',
        previewLoginInput: 'MiohalationM',
        annualData: {
          login: 'MiohalationM',
          year: 2026,
          fetchedAt: '2026-12-20T00:00:00.000Z',
          scopeEndDate: '2026-12-20',
          publicReposTotal: 9,
          activeReposCount: 9,
          createdReposCount: 4,
          totalStars: 28,
          totalForks: 3,
          commitsCount: 243,
          mergedPrsCount: 7,
          externalMergedPrsCount: 3,
          topLanguages: [{ name: 'Swift', count: 3 }],
          topRepos: [],
          hasVerifiedSnapshot: true,
        },
      }),
    );
    expect(userAnnualAgentHtml).toContain('（MiohalationM/MiohalationM）');

    const sample = buildSampleSnapshotArtifact();
    if (sample.kind !== 'snapshot') throw new Error('Expected snapshot');
    const zeroExternalHtml = renderApp(
      baseState({
        locale: 'zh-CN',
        previewMode: 'external',
        previewData: {
          login: 'solo-dev',
          fetchedAt: '2026-12-20T00:00:00.000Z',
          totalCount: 0,
          sampledCount: 0,
          truncated: false,
          repoMetaPartial: false,
          hasVerifiedSnapshot: false,
          manifest: {
            ...sample.raw.manifest,
            attestationMode: 'p0-collected',
            contributor: { userId: 7, login: 'solo-dev' },
          },
          index: [],
        },
      }),
    );
    expect(zeroExternalHtml).toContain('data-action="switch-to-annual"');
    expect(zeroExternalHtml).toContain('生成 @solo-dev 的 2026 年度小票 →');
  });

  it('renders multi-year annual switcher, YoY comparison, thematic slice chips, and theme gallery modal', () => {
    const annual2025Html = renderApp(
      baseState({
        locale: 'zh-CN',
        previewMode: 'annual',
        annualYear: 2025,
      }),
    );
    expect(annual2025Html).toContain('data-action="set-annual-year"');
    expect(annual2025Html).toContain('2025 年度 GITHUB 开发凭条');
    expect(annual2025Html).toContain('跨年对比 · 2025 vs 2024');
    expect(annual2025Html).toContain('mode: 2025-wrapped');

    const studioHtml = renderApp(
      baseState({
        locale: 'zh-CN',
        activeTrack: 'cli',
        specimenTheme: 'portfolio',
        specimenCustomizeOpen: true,
        specimenOrgs: ['vercel'],
        specimenLanguages: ['TypeScript'],
        specimenWithFeaturedLinks: true,
      }),
    );
    expect(studioHtml).toContain('data-action="toggle-specimen-lang"');
    expect(studioHtml).toContain('data-action="toggle-specimen-org"');
    expect(studioHtml).toContain('data-action="toggle-specimen-featured-links"');
    expect(studioHtml).toContain('--org=vercel');
    expect(studioHtml).toContain('--lang=TypeScript');
    expect(studioHtml).toContain('--with-featured-links');

    const galleryHtml = renderApp(
      baseState({
        locale: 'zh-CN',
        themeGalleryOpen: true,
      }),
    );
    expect(galleryHtml).toContain('主题画廊 · 6 套纯矢量主题');
    expect(galleryHtml).toContain('by @gitreceipt');
    expect(galleryHtml).toContain('data-action="pick-gallery-theme"');
    expect(galleryHtml).toContain('docs/THEMES.md');

    // Red-team regressions H1, H3, M2, M5:
    // H1 + H3 + M5: prototype accent, escaped English README <details> button, and accurate filtered GPG count
    const enStudioHtml = renderApp(
      baseState({
        locale: 'en',
        activeTrack: 'cli',
        specimenTheme: 'portfolio',
        specimenCustomizeOpen: true,
        specimenAccent: 'constructor', // H1: prototype-chain key must not crash
        specimenOrgs: ['vercel'], // M5: 1 matched PR -> must show 1/1 GPG, never 3 GPG
      }),
    );
    expect(enStudioHtml).toContain('README &lt;details&gt;</button>');
    expect(enStudioHtml).not.toContain('README <details></button>');
    expect(enStudioHtml).not.toContain('3 GPG');
    expect(enStudioHtml).not.toContain('function Object');

    // M2: single-quoted shell flags & backtick-safe AI prompt
    const shellQuoteHtml = renderApp(
      baseState({
        locale: 'en',
        activeTrack: 'cli',
        specimenTheme: 'portfolio',
        specimenLanguages: ['F*'],
        specimenTitle: 'Shipped!! `echo hi`',
      }),
    );
    expect(shellQuoteHtml).toContain('--lang=&#39;F*&#39;');
    expect(shellQuoteHtml).toContain('--title=&#39;Shipped!! `echo hi`&#39;');

    const agentQuoteHtml = renderApp(
      baseState({
        locale: 'en',
        activeTrack: 'agent',
        specimenTheme: 'portfolio',
        specimenTitle: 'Shipped `echo hi`',
      }),
    );
    expect(agentQuoteHtml).toContain(
      '``--theme=portfolio --title=&#39;Shipped `echo hi`&#39;``',
    );
  });
});
