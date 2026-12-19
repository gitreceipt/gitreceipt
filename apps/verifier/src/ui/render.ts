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
import { deduplicateWarnings } from '../lib/warnings.js';
import type {
  LoadedArtifact,
  OverallGrade,
  StepId,
  VerificationSessionResult,
  VerificationStepUpdate,
  VerificationReport,
} from '../types/verifier-contract.js';

export type ThemeMode = 'light' | 'dark';
export type RecordFilterMode = 'all' | 'receipt' | 'archived' | 'gone';

export interface AppState {
  readonly theme: ThemeMode;
  readonly offline: boolean;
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

function renderMasthead(state: AppState): string {
  const showQuickLookup = state.status !== 'idle';
  return `
    <header class="masthead">
      <div class="masthead-inner">
        <button type="button" class="brand-link" data-action="go-home" aria-label="GitReceipt Verifier home">
          ${icon('receipt-mark', '', 18)}
          <span class="brand-name">GITRECEIPT</span>
          <span class="brand-sep" aria-hidden="true">/</span>
          <span class="brand-role">Verifier</span>
        </button>
        <div class="masthead-controls">
          ${
            showQuickLookup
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

function renderIntake(state: AppState): string {
  const previewLogin = state.loginInput.trim().replace(/^@/, '') || '<login>';
  const isBusy = state.status === 'loading';

  return `
    <section class="intake-wrap" aria-labelledby="intake-heading">
      ${state.error ? renderErrorBanner(state.error) : ''}
      <div class="intake-header">
        <h1 id="intake-heading" class="intake-title">Verify a GitReceipt snapshot</h1>
        <p class="intake-lead">
          Inspect Sigstore signatures, Rekor transparency logs, RFC 6962 Merkle proofs, Bitcoin OpenTimestamps anchors, and GitHub web-flow commit receipts — computed locally in your browser with zero backend.
        </p>
      </div>

      <div class="intake-grid">
        <div class="intake-pane">
          <h2 class="pane-heading">${icon('search', '', 15)} Load from GitHub</h2>
          <p class="pane-desc">
            Enter a GitHub username to fetch the public snapshot from their <span class="mono">gitreceipt-data</span> branch.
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
            <span class="sample-caption">No handle handy? Inspect a synthetic v0.2 ledger:</span>
            <button type="button" class="btn-secondary" data-action="load-sample" ${isBusy ? 'disabled' : ''}>
              Load sample snapshot
            </button>
          </div>
        </div>

        <div class="intake-pane">
          <h2 class="pane-heading">${icon('upload', '', 15)} Verify an offline file</h2>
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

      <div class="guarantee-strip" aria-label="Verification guarantees">
        <div class="guarantee-cell">
          <h3 class="guarantee-label">Browser Web Worker</h3>
          <p class="guarantee-text">All signature, Merkle, PoW, and GPG checks run in a dedicated local worker using WebCrypto.</p>
        </div>
        <div class="guarantee-cell">
          <h3 class="guarantee-label">Bundled Trust Roots</h3>
          <p class="guarantee-text">Sigstore roots, collector policy, and GitHub web-flow keys are compiled in — never read from untrusted files.</p>
        </div>
        <div class="guarantee-cell">
          <h3 class="guarantee-label">Honest Scope</h3>
          <p class="guarantee-text">Verification proves that records belong to a signed snapshot; it is never a claim of completeness.</p>
        </div>
      </div>
    </section>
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
    (state.activeArtifact?.kind === 'snapshot' ? state.activeArtifact.login ?? state.activeArtifact.raw.manifest.contributor.login : 'checking');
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

function renderRecordDrawer(
  state: AppState,
  recReport: VerificationReport,
): string {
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
      ${state.status === 'idle' || (state.status === 'loading' && !state.activeArtifact) ? renderIntake(state) : renderWorkspace(state)}
    </main>
    <footer class="page-footer">
      <span>GitReceipt Verifier · Static client-side verification · Zero analytics · Zero server storage</span>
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
