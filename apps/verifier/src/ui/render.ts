import type { ThemeName } from '@gitreceipt/protocol';

import { renderBarcodeSvg, renderSawtoothEdgeSvg, formatSnapshotCode } from '../lib/barcode.js';
import {
  buildBlockstreamBlockUrl,
  buildGitHubPrUrl,
  buildMempoolBlockUrl,
  escapeHtml,
  formatInt,
  formatIsoDate,
  formatIsoDateTime,
  formatPadded,
  formatStars,
  shortHex,
} from '../lib/format.js';
import { icon } from '../lib/icons.js';
import {
  buildSingleRecordMerkleTrace,
  buildSnapshotRecordMerkleTrace,
  type RecordMerkleTrace,
} from '../lib/merkle-view.js';
import {
  AI_AGENT_PROMPT,
  CLI_QUICKSTART_COMMANDS,
  FIVE_LAYER_PROOF_CHAIN,
  LLMS_INSTALL_RAW_URL,
  LLMS_INSTALL_SHA256,
  PROTOCOL_V02_URL,
  SECONDARY_CLI_COMMANDS,
  WORKFLOW_COMPARISON_ROWS,
} from '../lib/quickstart.js';
import { renderLiveThemeSpecimen, THEME_SPECIMENS } from '../lib/specimen.js';
import { deduplicateWarnings } from '../lib/warnings.js';
import type {
  LoadedArtifact,
  OverallGrade,
  StepId,
  VerificationReport,
  VerificationSessionResult,
  VerificationStepUpdate,
} from '../types/verifier-contract.js';

export type ThemeMode = 'light' | 'dark';
export type RecordFilterMode = 'all' | 'receipt' | 'archived' | 'gone';
export type QuickstartTrack = 'cli' | 'agent';

export interface AppState {
  readonly theme: ThemeMode;
  readonly offline: boolean;
  readonly activeTrack: QuickstartTrack;
  readonly specimenTheme: ThemeName;
  readonly loginInput: string;
  readonly status: 'idle' | 'loading' | 'verifying' | 'ready';
  readonly loadingMessage: string;
  readonly error: string | null;
  readonly activeArtifact: LoadedArtifact | null;
  readonly liveSteps: readonly VerificationStepUpdate[];
  readonly session: VerificationSessionResult | null;
  readonly expandedSteps: ReadonlySet<StepId>;
  readonly expandedRecords: ReadonlySet<string>;
  readonly recordQuery: string;
  readonly recordFilter: RecordFilterMode;
  readonly copiedKey: string | null;
  readonly isDraggingFile: boolean;
}

export const INITIAL_STEPS: readonly VerificationStepUpdate[] = [
  {
    id: 'collector',
    title: 'Collector identity',
    state: 'queued',
    summary: 'Waiting to inspect workflow reference, OIDC issuer, and runner environment…',
  },
  {
    id: 'sigstore',
    title: 'Sigstore signature & transparency log',
    state: 'queued',
    summary: 'Waiting to verify Fulcio chain, DSSE signature, and Rekor/TSA time…',
  },
  {
    id: 'ledger',
    title: 'Ledger & Merkle tree integrity',
    state: 'queued',
    summary: 'Waiting to recompute canonical SHA-256 digests and RFC 6962 Merkle root…',
  },
  {
    id: 'anchor',
    title: 'Bitcoin OpenTimestamps anchor',
    state: 'queued',
    summary: 'Waiting to replay .ots operations and check Bitcoin block header PoW…',
  },
  {
    id: 'receipts',
    title: 'GitHub web-flow origin receipts',
    state: 'queued',
    summary: 'Waiting to check Git commit SHA-1 bindings and GitHub GPG signatures…',
  },
  {
    id: 'upstream',
    title: 'Upstream repository status',
    state: 'queued',
    summary: 'Waiting to summarize alive, archived, and unavailable repositories…',
  },
];

function gradeMeta(grade: OverallGrade | 'running'): {
  readonly label: string;
  readonly caption: string;
  readonly iconName: 'check-circle' | 'warn-triangle' | 'x-circle' | 'spinner';
  readonly className: string;
} {
  switch (grade) {
    case 'verified':
    case 'strong':
      return {
        label: 'VERIFIED',
        caption: 'Signature, collector policy, Merkle ledger, and Bitcoin anchor confirmed.',
        iconName: 'check-circle',
        className: 'grade-verified',
      };
    case 'historical_valid':
      return {
        label: 'HISTORICAL VALID',
        caption: 'Anchored in Bitcoin before algorithm sunset or collector deprecation.',
        iconName: 'check-circle',
        className: 'grade-historical_valid',
      };
    case 'partial':
      return {
        label: 'PARTIAL',
        caption: 'Signature and Merkle ledger passed; Bitcoin anchor is pending, offline-only, or absent.',
        iconName: 'warn-triangle',
        className: 'grade-partial',
      };
    case 'invalid':
      return {
        label: 'INVALID',
        caption: 'One or more cryptographic or ledger integrity checks failed.',
        iconName: 'x-circle',
        className: 'grade-invalid',
      };
    case 'running':
      return {
        label: 'VERIFYING',
        caption: 'Running cryptographic checks inside browser Web Worker…',
        iconName: 'spinner',
        className: 'grade-running',
      };
  }
}

function stepIconName(
  state: VerificationStepUpdate['state'],
): 'check-circle' | 'warn-triangle' | 'x-circle' | 'clock' | 'info' | 'spinner' {
  switch (state) {
    case 'pass':
      return 'check-circle';
    case 'warn':
      return 'warn-triangle';
    case 'fail':
      return 'x-circle';
    case 'running':
      return 'spinner';
    case 'info':
      return 'info';
    case 'queued':
      return 'clock';
  }
}

function isReportView(state: AppState): boolean {
  return !(state.status === 'idle' || (state.status === 'loading' && !state.activeArtifact));
}

function renderMasthead(state: AppState): string {
  const inReport = isReportView(state);
  return `
    <header class="masthead">
      <div class="masthead-inner">
        <div class="masthead-left">
          <button type="button" class="brand-link" data-action="go-home" aria-label="GitReceipt overview">
            ${icon('receipt-mark', '', 18)}
            <span class="brand-name">GITRECEIPT</span>
          </button>
          ${
            inReport
              ? `<button type="button" class="overview-back-btn" data-action="go-home">
                  ${icon('arrow-left', '', 14)}
                  <span>Overview</span>
                </button>`
              : `<nav class="masthead-nav" aria-label="Primary navigation">
                  <a class="nav-link" href="#overview-hero">Overview</a>
                  <a class="nav-link" href="#verify-workbench" data-action="scroll-verify">Verify</a>
                  <a class="nav-link" href="#protocol-chain">Protocol</a>
                  <button type="button" class="nav-link is-mono" data-action="jump-agent-spec">llms-install.md</button>
                </nav>`
          }
        </div>
        <div class="masthead-controls">
          ${
            inReport
              ? `<form class="toolbar-quick-form" data-form="quick-lookup" aria-label="Verify another GitHub login">
                  <label class="sr-only" for="quick-login-input">GitHub username</label>
                  <input
                    id="quick-login-input"
                    class="toolbar-input"
                    type="text"
                    name="login"
                    value="${escapeHtml(state.loginInput)}"
                    placeholder="@github-login"
                    autocomplete="off"
                    spellcheck="false"
                  />
                  <button type="submit" class="toolbar-btn">Verify</button>
                </form>`
              : ''
          }
          <button
            type="button"
            class="toolbar-btn"
            data-action="toggle-offline"
            aria-pressed="${state.offline ? 'true' : 'false'}"
            title="When enabled, skips online Bitcoin explorer cross-checks (header PoW only)"
          >
            ${icon(state.offline ? 'wifi-off' : 'wifi', '', 14)}
            <span>${state.offline ? 'Offline mode' : 'Online checks'}</span>
          </button>
          <button
            type="button"
            class="toolbar-btn"
            data-action="toggle-theme"
            aria-label="Switch to ${state.theme === 'dark' ? 'light' : 'dark'} theme"
          >
            ${icon(state.theme === 'dark' ? 'sun' : 'moon', '', 14)}
            <span>${state.theme === 'dark' ? 'Light' : 'Dark'}</span>
          </button>
        </div>
      </div>
    </header>
  `;
}

function renderErrorBanner(error: string): string {
  return `
    <div class="error-banner" role="alert">
      <div class="error-banner-body">
        <span class="error-banner-icon">${icon('x-circle', '', 16)}</span>
        <div>
          <p class="error-banner-title">Unable to load snapshot</p>
          <p class="error-banner-msg">${escapeHtml(error)}</p>
        </div>
      </div>
      <button type="button" class="btn-secondary" data-action="dismiss-error">Dismiss</button>
    </div>
  `;
}

function renderQuickstartBox(state: AppState): string {
  const isCli = state.activeTrack === 'cli';
  const copyBtn = (key: string, label: string, value: string): string => `
    <button
      type="button"
      class="copy-btn"
      data-action="copy-text"
      data-copy-key="${escapeHtml(key)}"
      data-copy-value="${escapeHtml(value)}"
      aria-label="${escapeHtml(label)}"
    >
      ${icon(state.copiedKey === key ? 'check' : 'copy', '', 11)}
      <span>${state.copiedKey === key ? 'Copied' : 'Copy'}</span>
    </button>
  `;

  return `
    <div id="quickstart-tabs" class="quickstart-box">
      <div class="tablist-bar" role="tablist" aria-label="Quickstart track" data-tablist="quickstart">
        <button
          id="tab-track-cli"
          type="button"
          class="tab-btn"
          role="tab"
          aria-selected="${isCli ? 'true' : 'false'}"
          aria-controls="panel-track-cli"
          tabindex="${isCli ? '0' : '-1'}"
          data-action="set-track"
          data-track="cli"
        >
          ${icon('terminal', '', 14)}
          <span>Traditional Dev (CLI)</span>
        </button>
        <button
          id="tab-track-agent"
          type="button"
          class="tab-btn"
          role="tab"
          aria-selected="${!isCli ? 'true' : 'false'}"
          aria-controls="panel-track-agent"
          tabindex="${!isCli ? '0' : '-1'}"
          data-action="set-track"
          data-track="agent"
        >
          ${icon('code', '', 14)}
          <span>AI Agent (llms-install.md)</span>
        </button>
      </div>

      ${
        isCli
          ? `<div id="panel-track-cli" class="tab-panel" role="tabpanel" aria-labelledby="tab-track-cli">
              <div class="code-frame">
                <div class="code-frame-bar">
                  <span>3-step profile setup · Node &gt;= 22.22.2</span>
                  ${copyBtn('cli-install', 'Copy 3-step CLI install commands', CLI_QUICKSTART_COMMANDS)}
                </div>
                <pre class="code-block"><code>${escapeHtml(CLI_QUICKSTART_COMMANDS)}</code></pre>
              </div>
              <div class="secondary-cli-list" aria-label="Secondary CLI commands">
                ${SECONDARY_CLI_COMMANDS.map(
                  (row) => `
                  <div class="secondary-cli-row">
                    <code class="secondary-cli-cmd">${escapeHtml(row.cmd)}</code>
                    <span class="secondary-cli-desc">${escapeHtml(row.desc)}</span>
                  </div>
                `,
                ).join('')}
              </div>
              <div class="micro-trust-strip">
                <span>Zero PAT · Orphan gitreceipt-data branch · Atomic never-overwrite</span>
              </div>
            </div>`
          : `<div id="panel-track-agent" class="tab-panel" role="tabpanel" aria-labelledby="tab-track-agent">
              <div class="code-frame">
                <div class="code-frame-bar">
                  <span>Prompt for Claude Code · Cursor · Codex · Antigravity</span>
                  ${copyBtn('agent-prompt', 'Copy AI Agent installation prompt', AI_AGENT_PROMPT)}
                </div>
                <pre class="prompt-block">${escapeHtml(AI_AGENT_PROMPT)}</pre>
              </div>
              <div class="sha-row">
                <div class="sha-row-main">
                  <span class="sha-label">Document-SHA256</span>
                  <code class="sha-value">${LLMS_INSTALL_SHA256}</code>
                </div>
                ${copyBtn('llms-sha256', 'Copy Document-SHA256', LLMS_INSTALL_SHA256)}
              </div>
              <div class="micro-trust-strip">
                <span>ZERO PAT · SHA-PINNED WORKFLOW · IDEMPOTENT --yes · 12 JSON SCHEMAS</span>
                <span>
                  <a href="./llms.txt">llms.txt</a> ·
                  <a href="${LLMS_INSTALL_RAW_URL}" target="_blank" rel="noopener noreferrer">llms-install.md ${icon('external', '', 11)}</a>
                </span>
              </div>
            </div>`
      }
    </div>
  `;
}

function renderSpecimenColumn(state: AppState): string {
  const rendered = renderLiveThemeSpecimen(state.specimenTheme);
  const svgMarkup = state.theme === 'dark' ? rendered.darkSvg : rendered.lightSvg;
  const activeMeta =
    THEME_SPECIMENS.find((m) => m.theme === state.specimenTheme) ?? THEME_SPECIMENS[0]!;

  return `
    <div class="specimen-box" aria-label="Interactive static SVG theme specimen">
      <div class="specimen-bar">
        <div class="specimen-tabs" role="tablist" aria-label="Card theme preview" data-tablist="specimen">
          ${THEME_SPECIMENS.map((item) => {
            const selected = item.theme === state.specimenTheme;
            return `
              <button
                id="tab-theme-${item.theme}"
                type="button"
                class="specimen-tab"
                role="tab"
                aria-selected="${selected ? 'true' : 'false'}"
                aria-controls="specimen-panel"
                tabindex="${selected ? '0' : '-1'}"
                data-action="set-specimen-theme"
                data-theme-name="${item.theme}"
              >
                ${escapeHtml(item.label)}
              </button>
            `;
          }).join('')}
        </div>
        <span class="specimen-live-tag">Live SVG · ${state.theme}</span>
      </div>
      <div
        id="specimen-panel"
        class="specimen-stage ${activeMeta.widthHint === 'wide' ? 'is-wide' : ''}"
        role="tabpanel"
        aria-labelledby="tab-theme-${activeMeta.theme}"
      >
        <div class="specimen-svg-host">
          ${svgMarkup}
        </div>
      </div>
      <div class="specimen-footer">
        <span>theme: ${escapeHtml(activeMeta.theme)} · BTC #928,412 · 3/4 GPG</span>
        <span>${escapeHtml(activeMeta.caption)}</span>
      </div>
    </div>
  `;
}

function renderVerifyWorkbench(state: AppState): string {
  const previewLogin = state.loginInput.trim().replace(/^@/, '') || '<login>';
  const isBusy = state.status === 'loading';

  return `
    <section id="verify-workbench" class="intake-wrap" aria-labelledby="workbench-heading">
      <div class="section-head">
        <h2 id="workbench-heading" class="section-title">Live zero-backend verifier</h2>
        <span class="section-meta">Web Worker · WebCrypto · Offline capable · Bundled trust roots</span>
      </div>

      <div class="intake-grid">
        <div class="intake-pane">
          <h3 class="pane-heading">${icon('search', '', 15)} Load from GitHub</h3>
          <p class="pane-desc">
            Enter a GitHub username to fetch and verify the public snapshot from their <span class="mono">gitreceipt-data</span> orphan branch.
          </p>
          <form class="lookup-form" data-form="intake-lookup">
            <label class="sr-only" for="github-login-input">GitHub username</label>
            <div class="handle-field">
              <span class="handle-prefix" aria-hidden="true">@</span>
              <input
                id="github-login-input"
                class="handle-input"
                type="text"
                name="login"
                value="${escapeHtml(state.loginInput)}"
                placeholder="username"
                autocomplete="username"
                spellcheck="false"
                ${isBusy ? 'disabled' : ''}
              />
            </div>
            <button type="submit" class="btn-primary" ${isBusy ? 'disabled' : ''}>
              ${isBusy ? `${icon('spinner', '', 14)} Loading…` : 'Verify'}
            </button>
          </form>
          <p class="lookup-hint">
            https://raw.githubusercontent.com/${escapeHtml(previewLogin)}/${escapeHtml(previewLogin)}/gitreceipt-data/ledger/snapshot-bundle.json
          </p>

          <div class="sample-row">
            <span class="sample-caption">Inspect a complete v0.2 ledger with Merkle path drill-down:</span>
            <button type="button" class="btn-secondary" data-action="load-sample" ${isBusy ? 'disabled' : ''}>
              Load sample snapshot
            </button>
          </div>
        </div>

        <div class="intake-pane">
          <h3 class="pane-heading">${icon('upload', '', 15)} Verify an offline file</h3>
          <p class="pane-desc">
            Drop or choose a downloaded <span class="mono">snapshot-bundle.json</span> or CLI single-record export. Files never leave your device.
          </p>
          <div class="dropzone" data-dropzone="intake">
            ${icon('upload', '', 20)}
            <div class="dropzone-title">Drop JSON bundle anywhere on this page</div>
            <div class="dropzone-sub">Supports v0.1 &amp; v0.2 snapshot bundles and single-record exports</div>
            <label class="btn-secondary dropzone-trigger" for="offline-file-input">
              Choose file…
            </label>
            <input
              id="offline-file-input"
              class="sr-only"
              type="file"
              accept=".json,application/json"
              data-input="file-picker"
            />
          </div>
        </div>
      </div>
    </section>
  `;
}

function renderProofChainSection(): string {
  return `
    <section id="protocol-chain" aria-labelledby="proof-chain-heading">
      <div class="section-head">
        <h2 id="proof-chain-heading" class="section-title">5-layer cryptographic proof chain</h2>
        <span class="section-meta">Protocol v0.2 · zero-server static verification</span>
      </div>
      <div class="proof-chain-ledger">
        ${FIVE_LAYER_PROOF_CHAIN.map(
          (layer) => `
          <article class="proof-layer-cell">
            <span class="proof-layer-num">${escapeHtml(layer.num)}</span>
            <h3 class="proof-layer-name">${escapeHtml(layer.name)}</h3>
            <p class="proof-layer-mech">${escapeHtml(layer.mechanism)}</p>
            <p class="proof-layer-detail">${escapeHtml(layer.detail)}</p>
          </article>
        `,
        ).join('')}
      </div>
    </section>
  `;
}

function renderScopeAndComparison(): string {
  return `
    <section aria-labelledby="scope-heading">
      <div class="section-head">
        <h2 id="scope-heading" class="section-title">Honest claim scope &amp; explicit non-goals</h2>
        <span class="section-meta">claimScope: snapshot_membership</span>
      </div>
      <div class="scope-grid">
        <div class="scope-pane">
          <h3 class="scope-pane-title">${icon('check-circle', '', 15)} What a verified receipt proves</h3>
          <ul class="scope-list">
            <li>Each displayed external PR record belongs to a Ledger Head signed on an official GitHub-hosted collector run via Sigstore OIDC.</li>
            <li>Every record's RFC 8785 canonical statement matches the RFC 6962 Merkle root committed in <span class="mono">head.json</span> alongside manifest, index, and tombstones.</li>
            <li>When Bitcoin-anchored, the Ledger Head existed no later than the confirmed Bitcoin block height verified by 80-byte PoW and ≥2 explorers.</li>
            <li>When a GitHub <span class="mono">web-flow</span> receipt is present, GitHub's GPG key signed the exact SHA-1 merge commit object.</li>
          </ul>
        </div>
        <div class="scope-pane">
          <h3 class="scope-pane-title">${icon('info', '', 15)} Explicit non-goals &amp; boundaries</h3>
          <ul class="scope-list">
            <li><strong>Not a claim of completeness:</strong> a snapshot proves inclusion of captured PRs, never that a contributor had no other PRs or retractions.</li>
            <li><strong>No arbitrary grades or vanity totals:</strong> primary metric is strictly <em>External Merged PRs</em>; optional stats are labeled unsigned.</li>
            <li><strong>Unavailable ≠ deleted:</strong> upstream repositories marked <span class="mono">unavailable</span> may be private, renamed, DMCA-blocked, or deleted.</li>
            <li><strong>Historical backfill honesty:</strong> PRs merged before installation carry <span class="mono">BACKFILLED_RECORD</span> noting capture time vs merge time.</li>
          </ul>
        </div>
      </div>
    </section>

    <section aria-labelledby="workflow-compare-heading">
      <div class="section-head">
        <h2 id="workflow-compare-heading" class="section-title">Two workflows, one verifiable ledger</h2>
        <span class="section-meta">Same SHA-pinned workflow · same orphan gitreceipt-data branch</span>
      </div>
      <div class="gh-box">
        <div class="compare-table-wrap">
          <table class="compare-table">
            <thead>
              <tr>
                <th scope="col">Stage</th>
                <th scope="col">Traditional CLI Developer</th>
                <th scope="col">AI Coding Agent</th>
              </tr>
            </thead>
            <tbody>
              ${WORKFLOW_COMPARISON_ROWS.map(
                (row) => `
                <tr>
                  <th scope="row">${escapeHtml(row.aspect)}</th>
                  <td data-label="Traditional CLI">${escapeHtml(row.cli)}</td>
                  <td data-label="AI Coding Agent">${escapeHtml(row.agent)}</td>
                </tr>
              `,
              ).join('')}
            </tbody>
          </table>
        </div>
        <div class="benchmark-bar">
          <span>Measured v0.2 verification throughput (500 PRs + 500 RSA-4096 GPG receipts)</span>
          <span class="benchmark-strong">540 ms in-browser (Web Worker) · 148 ms in Node</span>
        </div>
      </div>
    </section>
  `;
}

function renderOverview(state: AppState): string {
  const isBusy = state.status === 'loading';
  return `
    <div class="home-stack">
      ${state.error ? renderErrorBanner(state.error) : ''}
      <section id="overview-hero" class="hero-grid" aria-labelledby="hero-heading">
        <div class="hero-left">
          <p class="hero-eyebrow">STATIC · ZERO-PAT · CRYPTOGRAPHICALLY VERIFIABLE</p>
          <h1 id="hero-heading" class="hero-headline">Verifiable receipts for your external GitHub PRs.</h1>
          <p class="hero-sub">
            Generate self-contained light &amp; dark SVG cards for your GitHub Profile README on an isolated orphan branch — backed by Sigstore OIDC, RFC 6962 Merkle proofs, Bitcoin OpenTimestamps, and GitHub web-flow GPG receipts.
          </p>
          ${renderQuickstartBox(state)}
          <div class="hero-actions">
            <button type="button" class="btn-primary" data-action="scroll-verify" ${isBusy ? 'disabled' : ''}>
              Verify a snapshot
            </button>
            <button type="button" class="btn-secondary" data-action="load-sample" ${isBusy ? 'disabled' : ''}>
              Inspect live sample
            </button>
          </div>
        </div>
        ${renderSpecimenColumn(state)}
      </section>

      ${renderVerifyWorkbench(state)}
      ${renderProofChainSection()}
      ${renderScopeAndComparison()}
    </div>
  `;
}

function renderReceiptSlip(state: AppState): string {
  const session = state.session;
  const report = session?.report ?? null;
  const firstRec = report?.records[0] ?? null;
  const grade = report ? report.overallGrade : 'running';
  const gm = gradeMeta(grade);

  const login =
    session?.contributorLogin ??
    (state.activeArtifact?.kind === 'snapshot'
      ? state.activeArtifact.login ?? state.activeArtifact.raw.manifest.contributor.login
      : 'checking');
  const headSeq = report?.ledger.headSeq ?? null;
  const headDigest = session?.headDigest ?? '';
  const totalRecords =
    state.activeArtifact?.kind === 'snapshot'
      ? state.activeArtifact.raw.records.length
      : state.activeArtifact?.kind === 'single-record'
        ? 1
        : 0;
  const verifiedRecords = report?.ledger.verifiedRecordCount ?? 0;

  const anchor = firstRec?.dimensions.temporalAnchor;
  const anchorLabel = !anchor
    ? 'CHECKING…'
    : anchor.status === 'confirmed' && anchor.bitcoinBlockHeight
      ? `BTC #${formatInt(anchor.bitcoinBlockHeight)}`
      : anchor.status === 'confirmed_offline' && anchor.bitcoinBlockHeight
        ? `BTC #${formatInt(anchor.bitcoinBlockHeight)} (POW)`
        : anchor.status === 'pending'
          ? 'PENDING OTS'
          : anchor.status === 'invalid' || anchor.status === 'fail'
            ? 'INVALID PROOF'
            : 'NOT ANCHORED';

  const anchorClass =
    anchor?.status === 'confirmed'
      ? 'is-ok'
      : anchor?.status === 'invalid' || anchor?.status === 'fail'
        ? 'is-stamp'
        : 'is-muted';

  const receiptVerifiedCount = report
    ? report.records.filter((r) => r.dimensions.originReceipt.status === 'verified').length
    : 0;

  const trustedTime = firstRec?.dimensions.cryptographicSignature.trustedTime ?? null;
  const isSingleRecord = state.activeArtifact?.kind === 'single-record';
  const scopeStatement = isSingleRecord
    ? 'This record belongs to the signed snapshot; not a claim of completeness.'
    : 'Verified records belong to this signed snapshot; not a claim of completeness.';

  const codePrefix = headDigest ? headDigest.slice(0, 8) : login;
  const barcodeCode = `${formatSnapshotCode(codePrefix)} · HEAD-${String(headSeq ?? 0).padStart(3, '0')}`;

  return `
    <aside class="receipt-column" aria-label="Verification receipt summary">
      <div class="receipt-slip">
        ${renderSawtoothEdgeSvg('top')}
        <div class="receipt-body">
          <div class="receipt-masthead">
            <p class="receipt-wordmark">GITRECEIPT</p>
            <p class="receipt-subhead">Cryptographic Verification Slip</p>
          </div>

          <div class="receipt-stamp-wrap" aria-live="polite">
            <div class="receipt-stamp ${gm.className}">
              ${icon(gm.iconName, '', 14)}
              <span>${gm.label}</span>
            </div>
            <p class="receipt-stamp-caption">${escapeHtml(gm.caption)}</p>
          </div>

          <dl class="receipt-meta-list">
            <div class="receipt-row">
              <dt>Contributor</dt>
              <dd>@${escapeHtml(login)}</dd>
            </div>
            <div class="receipt-row">
              <dt>Artifact</dt>
              <dd class="is-muted">${isSingleRecord ? 'Single-record export' : 'Snapshot bundle'}</dd>
            </div>
            <div class="receipt-row">
              <dt>Head Seq</dt>
              <dd>${headSeq !== null ? `#${headSeq}` : '—'}${headDigest ? ` · ${escapeHtml(headDigest.slice(0, 8))}` : ''}</dd>
            </div>
            <div class="receipt-row">
              <dt>Trusted Time</dt>
              <dd>${escapeHtml(formatIsoDate(trustedTime))}</dd>
            </div>
            <div class="receipt-row">
              <dt>BTC Anchor</dt>
              <dd class="${anchorClass}">${escapeHtml(anchorLabel)}</dd>
            </div>
            <div class="receipt-row">
              <dt>Web-Flow GPG</dt>
              <dd class="${receiptVerifiedCount > 0 ? 'is-ok' : 'is-muted'}">${report ? `${receiptVerifiedCount}/${totalRecords} verified` : '…'}</dd>
            </div>
            <div class="receipt-row">
              <dt>Check Mode</dt>
              <dd class="is-muted">${state.offline ? 'Offline (local only)' : 'Online explorers'}</dd>
            </div>
          </dl>

          <div class="receipt-totals">
            <div class="receipt-total-main">
              <span>VERIFIED RECORDS</span>
              <span>${formatPadded(verifiedRecords)} / ${formatPadded(totalRecords)}</span>
            </div>
          </div>

          <div class="receipt-scope-box">
            <span class="receipt-scope-label">Claim Scope · Snapshot Membership</span>
            ${escapeHtml(scopeStatement)}
          </div>

          <div class="receipt-barcode-wrap">
            <p class="receipt-barcode-caption">Offline Verifiable Snapshot</p>
            ${renderBarcodeSvg(codePrefix)}
            <p class="receipt-barcode-code">${escapeHtml(barcodeCode)}</p>
          </div>
        </div>
        ${renderSawtoothEdgeSvg('bottom')}
      </div>

      ${
        state.activeArtifact?.isSample
          ? `<div class="sample-banner">
              <strong>Synthetic showcase data.</strong> Built locally to demonstrate every verification state; drop a real snapshot or enter a GitHub handle to inspect live proofs.
            </div>`
          : ''
      }

      <div class="receipt-actions">
        <button type="button" class="btn-secondary" data-action="go-home">
          ${icon('reset', '', 13)} Verify another
        </button>
        ${
          report
            ? `<button type="button" class="btn-secondary" data-action="download-report">
                ${icon('download', '', 13)} JSON report
              </button>`
            : ''
        }
        ${
          state.activeArtifact?.kind === 'snapshot' && state.activeArtifact.login && !state.activeArtifact.isSample
            ? `<button type="button" class="btn-secondary" data-action="copy-share-url">
                ${icon(state.copiedKey === 'share-url' ? 'check' : 'copy', '', 13)}
                ${state.copiedKey === 'share-url' ? 'Copied' : 'Share link'}
              </button>`
            : ''
        }
      </div>
    </aside>
  `;
}

function renderStepsBox(state: AppState): string {
  const steps = state.session?.steps ?? state.liveSteps;
  const passCount = steps.filter((s) => s.state === 'pass').length;
  const failCount = steps.filter((s) => s.state === 'fail').length;
  const summaryLabel =
    state.status === 'verifying'
      ? 'Running in Web Worker…'
      : failCount > 0
        ? `${failCount} check${failCount === 1 ? '' : 's'} failed`
        : `${passCount} of ${steps.length} passed`;

  const itemsHtml = steps
    .map((step) => {
      const expanded = state.expandedSteps.has(step.id);
      const hasDetails = Boolean(step.details && step.details.length > 0);
      const detailsId = `step-details-${step.id}`;
      return `
        <li class="step-item">
          <button
            type="button"
            class="step-trigger"
            data-action="toggle-step"
            data-step-id="${step.id}"
            aria-expanded="${expanded ? 'true' : 'false'}"
            aria-controls="${detailsId}"
            ${hasDetails ? '' : 'disabled'}
          >
            <span class="step-icon state-${step.state}">${icon(stepIconName(step.state), '', 16)}</span>
            <span class="step-main">
              <span class="step-title">${escapeHtml(step.title)}</span>
              <span class="step-summary">${escapeHtml(step.summary)}</span>
            </span>
            <span class="step-timing">${step.durationMs !== undefined ? `${step.durationMs}ms` : ''}</span>
            <span class="step-chevron">${hasDetails ? icon('chevron-down', '', 15) : ''}</span>
          </button>
          ${
            expanded && hasDetails
              ? `<div id="${detailsId}" class="step-details">
                  <dl class="detail-dl">
                    ${step.details!
                      .map(
                        (row) => `
                        <dt>${escapeHtml(row.label)}</dt>
                        <dd class="${row.mono ? 'mono' : ''}">
                          ${
                            row.href
                              ? `<a class="detail-link" href="${escapeHtml(row.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(row.value)} ${icon('external', '', 12)}</a>`
                              : escapeHtml(row.value)
                          }
                        </dd>
                      `,
                      )
                      .join('')}
                  </dl>
                </div>`
              : ''
          }
        </li>
      `;
    })
    .join('');

  return `
    <section class="gh-box" aria-labelledby="steps-heading">
      <div class="gh-box-header">
        <div class="gh-box-title-group">
          ${icon('shield', '', 15)}
          <h2 id="steps-heading" class="gh-box-title">Verification checks</h2>
          <span class="counter-pill">${steps.length}</span>
        </div>
        <span class="gh-box-meta mono">${escapeHtml(summaryLabel)}</span>
      </div>
      <ol class="steps-list" aria-live="polite">
        ${itemsHtml}
      </ol>
    </section>
  `;
}

function renderWarningsBox(state: AppState): string {
  const report = state.session?.report;
  if (!report || report.warnings.length === 0) return '';

  const translated = deduplicateWarnings(report.warnings);

  return `
    <section class="gh-box" aria-labelledby="warnings-heading">
      <div class="gh-box-header">
        <div class="gh-box-title-group">
          ${icon('warn-triangle', '', 15)}
          <h2 id="warnings-heading" class="gh-box-title">Notices &amp; warnings</h2>
          <span class="counter-pill">${translated.length}</span>
        </div>
        <span class="gh-box-meta">Plain-language explanation of verifier diagnostics</span>
      </div>
      <ul class="warning-list">
        ${translated
          .map((w) => {
            const ic = w.severity === 'error' ? 'x-circle' : w.severity === 'warn' ? 'warn-triangle' : 'info';
            return `
              <li class="warning-item">
                <span class="warning-icon sev-${w.severity}">${icon(ic, '', 15)}</span>
                <div>
                  <div class="warning-head">
                    <span class="warning-title">${escapeHtml(w.title)}</span>
                    <span class="warning-code">${escapeHtml(w.code)}</span>
                  </div>
                  <p class="warning-desc">${escapeHtml(w.explanation)}</p>
                </div>
              </li>
            `;
          })
          .join('')}
      </ul>
    </section>
  `;
}

function renderMerkleTraceHtml(trace: RecordMerkleTrace | null, copiedKey: string | null): string {
  if (!trace) {
    return `<div class="merkle-box">Merkle inclusion path unavailable because the record statement is missing or the tree root could not be read.</div>`;
  }

  const copyBtn = (key: string, value: string): string => `
    <button type="button" class="copy-btn" data-action="copy-text" data-copy-key="${escapeHtml(key)}" data-copy-value="${escapeHtml(value)}" aria-label="Copy hash">
      ${icon(copiedKey === key ? 'check' : 'copy', '', 11)}
      <span>${copiedKey === key ? 'Copied' : 'Copy'}</span>
    </button>
  `;

  return `
    <div class="merkle-box">
      <div class="merkle-node">
        <span class="merkle-role">Leaf #${trace.leafIndex} of ${trace.treeSize}</span>
        <span class="merkle-hash">${escapeHtml(trace.leafDigest)}</span>
        ${copyBtn(`leaf-${trace.recordId}`, trace.leafDigest)}
      </div>
      ${
        trace.steps.length === 0
          ? `<div class="merkle-node">
              <span class="merkle-role">Single-leaf tree</span>
              <span class="merkle-hash">Leaf hash is the Merkle root directly (0 sibling steps).</span>
              <span class="merkle-side">root</span>
            </div>`
          : trace.steps
              .map(
                (step) => `
                <div class="merkle-node">
                  <span class="merkle-role">Step ${step.level} sibling</span>
                  <span class="merkle-hash">${escapeHtml(step.siblingHash)}</span>
                  <span class="merkle-side">${step.side}</span>
                </div>
              `,
              )
              .join('')
      }
      <div class="merkle-node">
        <span class="merkle-role">Signed root</span>
        <span class="merkle-hash">${escapeHtml(trace.expectedRoot)}</span>
        ${copyBtn(`root-${trace.recordId}`, trace.expectedRoot)}
      </div>
      <div class="merkle-verdict ${trace.verified ? 'is-ok' : 'is-fail'}">
        ${icon(trace.verified ? 'check-circle' : 'x-circle', '', 14)}
        <span>${
          trace.verified
            ? 'RFC 6962 inclusion proof verified against signed Ledger Head'
            : 'RFC 6962 inclusion proof failed against signed Ledger Head'
        }</span>
      </div>
    </div>
  `;
}

function renderRecordDrawer(state: AppState, recReport: VerificationReport): string {
  const session = state.session!;
  const meta = session.recordMetaById[recReport.recordId];
  const prUrl =
    meta && recReport.dimensions.upstreamStatus.status !== 'gone'
      ? buildGitHubPrUrl(meta.repoFullName, meta.prNumber)
      : null;

  let merkleTrace: RecordMerkleTrace | null = null;
  if (session.recordsMerkleRoot) {
    if (session.artifact.kind === 'snapshot') {
      merkleTrace = buildSnapshotRecordMerkleTrace({
        records: session.artifact.raw.records,
        targetRecordId: recReport.recordId,
        expectedRoot: session.recordsMerkleRoot,
      });
    } else if (session.artifact.raw.record.recordId === recReport.recordId) {
      merkleTrace = buildSingleRecordMerkleTrace({
        record: session.artifact.raw.record,
        leafIndex: session.artifact.raw.leafIndex,
        treeSize: session.artifact.raw.treeSize,
        merklePath: session.artifact.raw.merklePath,
        expectedRoot: session.recordsMerkleRoot,
      });
    }
  }

  const anchor = recReport.dimensions.temporalAnchor;
  const mempoolUrl = buildMempoolBlockUrl(anchor.bitcoinBlockHash ?? null, anchor.bitcoinBlockHeight);
  const blockstreamUrl = buildBlockstreamBlockUrl(anchor.bitcoinBlockHash ?? null, anchor.bitcoinBlockHeight);
  const receipt = recReport.dimensions.originReceipt;

  const drawerId = `record-drawer-${recReport.recordId}`;
  return `
    <div id="${escapeHtml(drawerId)}" class="record-drawer">
      <div class="drawer-scope-note">
        ${icon('info', '', 14)}
        <span><strong>Honest scope:</strong> This record belongs to the signed snapshot; not a claim of completeness.</span>
      </div>

      <div class="drawer-section">
        <h3 class="drawer-section-title">
          <span>Pull request &amp; capture provenance</span>
          ${
            prUrl
              ? `<a class="detail-link" href="${escapeHtml(prUrl)}" target="_blank" rel="noopener noreferrer">Open on GitHub ${icon('external', '', 12)}</a>`
              : ''
          }
        </h3>
        <dl class="detail-dl">
          <dt>Record ID</dt>
          <dd class="mono">${escapeHtml(recReport.recordId)}</dd>
          <dt>Capture mode</dt>
          <dd class="mono">${escapeHtml(recReport.evidenceAge.captureMode)}</dd>
          <dt>PR merged at</dt>
          <dd class="mono">${escapeHtml(formatIsoDateTime(recReport.evidenceAge.prMergedAt))}</dd>
          <dt>Captured at</dt>
          <dd class="mono">${escapeHtml(formatIsoDateTime(recReport.evidenceAge.capturedAt))}</dd>
          <dt>Anchored at</dt>
          <dd class="mono">
            ${
              recReport.evidenceAge.anchoredAt
                ? `${escapeHtml(formatIsoDateTime(recReport.evidenceAge.anchoredAt))}${
                    recReport.evidenceAge.mergedToAnchorGapDays !== null
                      ? ` (${recReport.evidenceAge.mergedToAnchorGapDays}d after merge)`
                      : ''
                  }`
                : 'Not yet anchored in Bitcoin'
            }
          </dd>
          ${
            anchor.bitcoinBlockHeight !== null
              ? `<dt>Bitcoin block</dt>
                 <dd class="mono">
                   ${
                     mempoolUrl
                       ? `<a class="detail-link" href="${escapeHtml(mempoolUrl)}" target="_blank" rel="noopener noreferrer">#${formatInt(anchor.bitcoinBlockHeight)} on mempool.space ${icon('external', '', 12)}</a>`
                       : `#${formatInt(anchor.bitcoinBlockHeight)}`
                   }
                   ${
                     blockstreamUrl
                       ? ` · <a class="detail-link" href="${escapeHtml(blockstreamUrl)}" target="_blank" rel="noopener noreferrer">blockstream.info ${icon('external', '', 12)}</a>`
                       : ''
                   }
                 </dd>`
              : ''
          }
          <dt>Merge commit SHA</dt>
          <dd class="mono">${escapeHtml(meta?.mergeCommitSha ?? 'none')}</dd>
          <dt>GitHub web-flow GPG</dt>
          <dd class="mono">
            ${
              receipt.status === 'verified'
                ? `Verified · key ${escapeHtml(shortHex(receipt.keyFingerprint ?? null, 10, 8))}`
                : receipt.status === 'absent'
                  ? 'Absent (optional; does not invalidate record)'
                  : `Invalid (${escapeHtml(receipt.reason ?? 'verification failed')})`
            }
          </dd>
          <dt>Upstream state</dt>
          <dd class="mono">
            ${escapeHtml(
              recReport.dimensions.upstreamStatus.status === 'gone'
                ? 'unavailable (private, renamed, or removed — deletion not asserted)'
                : recReport.dimensions.upstreamStatus.status,
            )}
            ${
              recReport.dimensions.upstreamStatus.checkedAt
                ? ` · checked ${escapeHtml(formatIsoDate(recReport.dimensions.upstreamStatus.checkedAt))}`
                : ''
            }
          </dd>
          ${
            meta?.diffHashSha256
              ? `<dt>Diff SHA-256</dt><dd class="mono">${escapeHtml(meta.diffHashSha256)}</dd>`
              : ''
          }
          ${
            meta?.diffHashSha3_256
              ? `<dt>Diff SHA3-256</dt><dd class="mono">${escapeHtml(meta.diffHashSha3_256)}</dd>`
              : ''
          }
        </dl>
      </div>

      <div class="drawer-section">
        <h3 class="drawer-section-title">RFC 6962 Merkle inclusion path</h3>
        ${renderMerkleTraceHtml(merkleTrace, state.copiedKey)}
      </div>
    </div>
  `;
}

function renderRecordsBox(state: AppState): string {
  const session = state.session;
  if (!session) return '';

  const allRecords = session.report.records;
  const query = state.recordQuery.trim().toLowerCase();

  const filtered = allRecords.filter((rec) => {
    const meta = session.recordMetaById[rec.recordId];
    if (state.recordFilter === 'receipt' && rec.dimensions.originReceipt.status !== 'verified') {
      return false;
    }
    if (state.recordFilter === 'archived' && rec.dimensions.upstreamStatus.status !== 'archived') {
      return false;
    }
    if (state.recordFilter === 'gone' && rec.dimensions.upstreamStatus.status !== 'gone') {
      return false;
    }
    if (!query) return true;
    const hay = `${meta?.repoFullName ?? ''} #${meta?.prNumber ?? ''} ${meta?.title ?? ''} ${rec.recordId}`.toLowerCase();
    return hay.includes(query);
  });

  const showFilterBar = allRecords.length > 1;
  const receiptCount = allRecords.filter((r) => r.dimensions.originReceipt.status === 'verified').length;
  const archivedCount = allRecords.filter((r) => r.dimensions.upstreamStatus.status === 'archived').length;
  const goneCount = allRecords.filter((r) => r.dimensions.upstreamStatus.status === 'gone').length;

  return `
    <section class="gh-box" aria-labelledby="records-heading">
      <div class="gh-box-header">
        <div class="gh-box-title-group">
          ${icon('merge', 'record-merge-icon', 16)}
          <h2 id="records-heading" class="gh-box-title">External Merged PRs</h2>
          <span class="counter-pill">${allRecords.length}</span>
        </div>
        <span class="gh-box-meta">Select any record to inspect its Merkle path &amp; commit receipt</span>
      </div>

      ${
        showFilterBar
          ? `<div class="records-toolbar">
              <div class="records-search-wrap">
                <span class="records-search-icon">${icon('search', '', 13)}</span>
                <label class="sr-only" for="records-search-input">Filter pull requests</label>
                <input
                  id="records-search-input"
                  class="records-search"
                  type="search"
                  value="${escapeHtml(state.recordQuery)}"
                  placeholder="Filter by repo, title, or PR #…"
                  data-input="record-search"
                />
              </div>
              <div class="filter-group" role="group" aria-label="Filter records by status">
                <button type="button" class="filter-chip" data-action="set-record-filter" data-filter="all" aria-pressed="${state.recordFilter === 'all'}">
                  All (${allRecords.length})
                </button>
                <button type="button" class="filter-chip" data-action="set-record-filter" data-filter="receipt" aria-pressed="${state.recordFilter === 'receipt'}">
                  GPG receipt (${receiptCount})
                </button>
                ${
                  archivedCount > 0
                    ? `<button type="button" class="filter-chip" data-action="set-record-filter" data-filter="archived" aria-pressed="${state.recordFilter === 'archived'}">
                        Archived (${archivedCount})
                      </button>`
                    : ''
                }
                ${
                  goneCount > 0
                    ? `<button type="button" class="filter-chip" data-action="set-record-filter" data-filter="gone" aria-pressed="${state.recordFilter === 'gone'}">
                        Unavailable (${goneCount})
                      </button>`
                    : ''
                }
              </div>
            </div>`
          : ''
      }

      ${
        filtered.length === 0
          ? `<div class="empty-filter">No records match the current filter.</div>`
          : `<ul class="record-list">
              ${filtered
                .map((rec) => {
                  const meta = session.recordMetaById[rec.recordId];
                  const expanded = state.expandedRecords.has(rec.recordId);
                  const drawerId = `record-drawer-${rec.recordId}`;
                  const upstream = rec.dimensions.upstreamStatus.status;
                  const receiptSt = rec.dimensions.originReceipt.status;

                  return `
                    <li class="record-item">
                      <button
                        type="button"
                        class="record-row-btn"
                        data-action="toggle-record"
                        data-record-id="${escapeHtml(rec.recordId)}"
                        aria-expanded="${expanded ? 'true' : 'false'}"
                        aria-controls="${escapeHtml(drawerId)}"
                      >
                        <span class="record-merge-icon">${icon('merge', '', 16)}</span>
                        <span class="record-summary-main">
                          <span class="record-repo-line">
                            <span class="record-repo">${escapeHtml(meta?.repoFullName ?? rec.recordId)}</span>
                            ${meta?.prNumber ? `<span class="record-pr-num">#${meta.prNumber}</span>` : ''}
                          </span>
                          <span class="record-pr-title">${escapeHtml(meta?.title ?? '')}</span>
                          <span class="record-sub-line">
                            <span>Merged ${escapeHtml(formatIsoDate(rec.evidenceAge.prMergedAt))}</span>
                            ${meta ? `<span>+${formatInt(meta.additions)} / -${formatInt(meta.deletions)}</span>` : ''}
                            ${meta?.primaryLanguage ? `<span>${escapeHtml(meta.primaryLanguage)}</span>` : ''}
                            ${rec.evidenceAge.captureMode === 'backfill' ? '<span>backfill</span>' : ''}
                          </span>
                        </span>
                        <span class="record-right">
                          ${
                            meta
                              ? `<span class="record-stars" title="${formatInt(meta.starsAtCapture)} stars at capture">
                                  ${icon('star', '', 12)}
                                  <span>${escapeHtml(formatStars(meta.starsAtCapture))}</span>
                                </span>`
                              : ''
                          }
                          <span class="record-tags">
                            ${
                              receiptSt === 'verified'
                                ? '<span class="tag-inline is-ok">GPG verified</span>'
                                : receiptSt === 'invalid' || receiptSt === 'fail'
                                  ? '<span class="tag-inline is-fail">GPG invalid</span>'
                                  : ''
                            }
                            ${upstream === 'archived' ? '<span class="tag-inline">archived</span>' : ''}
                            ${upstream === 'gone' ? '<span class="tag-inline">unavailable</span>' : ''}
                          </span>
                        </span>
                        <span class="record-chevron">${icon('chevron-down', '', 15)}</span>
                      </button>
                      ${expanded ? renderRecordDrawer(state, rec) : ''}
                    </li>
                  `;
                })
                .join('')}
            </ul>`
      }
    </section>
  `;
}

function renderWorkspace(state: AppState): string {
  return `
    ${state.error ? renderErrorBanner(state.error) : ''}
    <div class="workspace">
      ${renderReceiptSlip(state)}
      <div class="inspection-column">
        ${renderStepsBox(state)}
        ${renderWarningsBox(state)}
        ${renderRecordsBox(state)}
      </div>
    </div>
  `;
}

export function renderApp(state: AppState): string {
  return `
    ${renderMasthead(state)}
    <main id="main-content" class="page-shell">
      ${isReportView(state) ? renderWorkspace(state) : renderOverview(state)}
    </main>
    <footer class="page-footer">
      <div class="footer-links">
        <span>GitReceipt · Static client-side verification · Zero analytics · Zero server storage</span>
        <a class="mono" href="./llms.txt">llms.txt</a>
        <a class="mono" href="${PROTOCOL_V02_URL}" target="_blank" rel="noopener noreferrer">protocol-v0.2.md</a>
      </div>
      <span class="mono">${state.session?.engineMode === 'mock-local' ? 'Demo preview · synthetic showcase' : 'Engine: @gitreceipt/verifier-web (WebCrypto)'}</span>
    </footer>
    ${
      state.isDraggingFile
        ? `<div class="drag-overlay" role="dialog" aria-modal="true" aria-label="Drop file to verify">
            <div class="drag-overlay-panel">
              ${icon('upload', '', 24)}
              <p class="drag-overlay-title">Drop GitReceipt JSON to verify offline</p>
              <p class="drag-overlay-sub">snapshot-bundle.json or single-record export.json</p>
            </div>
          </div>`
        : ''
    }
  `;
}
