import { ACCENT_PRESETS, type ThemeName } from '@gitreceipt/protocol';
import { ACCENT_SWATCHES, formatFeaturedPrsMarkdown, getTheme } from '@gitreceipt/renderer';

import {
  ANNUAL_RECEIPT_YEAR,
  ANNUAL_SUPPORTED_YEARS,
  getSampleAnnualReceipt,
  normalizeAnnualYear,
  renderAnnualReceiptSvg,
  type AnnualReceiptData,
} from '../lib/annual-receipt.js';
import { renderBarcodeSvg, renderSawtoothEdgeSvg, formatSnapshotCode } from '../lib/barcode.js';
import type { LocalDiffCheckEntry } from '../lib/diff-verify.js';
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
import { getCopy, type Locale, type UiCopy } from '../lib/i18n.js';
import { icon } from '../lib/icons.js';
import {
  renderLivePreviewCards,
  type LivePreviewData,
} from '../lib/live-preview.js';
import {
  buildSingleRecordMerkleTrace,
  buildSnapshotRecordMerkleTrace,
  type RecordMerkleTrace,
} from '../lib/merkle-view.js';
import {
  cliQuickstartCommands,
  cliUpgradeCommand,
  GITHUB_RELEASES_LATEST_URL,
  GITHUB_REPO_URL,
  GITHUB_THEMES_GUIDE_URL,
  LLMS_INSTALL_RAW_URL,
  LLMS_INSTALL_SHA256,
  MANUAL_YAML_EN_URL,
  MANUAL_YAML_ZH_URL,
  PROTOCOL_V02_URL,
} from '../lib/quickstart.js';
import { canExportRecord } from '../lib/record-export.js';
import {
  extractRecordFilterOptions,
  filterVerificationRecords,
} from '../lib/record-filters.js';
import {
  getSampleIndexEntries,
  renderLiveThemeSpecimen,
  THEME_SPECIMENS,
  type CardCustomOptions,
} from '../lib/specimen.js';
import { deduplicateWarnings } from '../lib/warnings.js';
import type {
  LoadedArtifact,
  OverallGrade,
  RecordDisplayMeta,
  StepId,
  VerificationReport,
  VerificationSessionResult,
  VerificationStepUpdate,
} from '../types/verifier-contract.js';

export type ThemeMode = 'light' | 'dark';
export type RecordFilterMode = 'all' | 'receipt' | 'archived' | 'gone';
export type QuickstartTrack = 'cli' | 'agent';
export type PreviewMode = 'external' | 'annual';

export interface AppState {
  readonly locale: Locale;
  readonly theme: ThemeMode;
  readonly offline: boolean;
  readonly activeTrack: QuickstartTrack;
  readonly agentDetailsOpen?: boolean;
  readonly cliUpgradeDetailsOpen?: boolean;
  readonly specimenTheme: ThemeName;
  readonly specimenZoomMode?: ThemeMode | null;
  readonly themeGalleryOpen?: boolean | undefined;
  readonly specimenCustomizeOpen?: boolean | undefined;
  readonly specimenAccent?: string | null | undefined;
  readonly specimenFeaturedPrs?: number | undefined;
  readonly specimenPinnedPrs?: readonly string[] | undefined;
  readonly specimenYear?: number | null | undefined;
  readonly specimenOrgs?: readonly string[] | undefined;
  readonly specimenLanguages?: readonly string[] | undefined;
  readonly specimenTitle?: string | undefined;
  readonly specimenWithFeaturedLinks?: boolean | undefined;
  readonly previewMode?: PreviewMode | undefined;
  readonly annualYear?: number | undefined;
  readonly previewLoginInput?: string | undefined;
  readonly previewLoading?: boolean | undefined;
  readonly previewError?: string | null | undefined;
  readonly previewData?: LivePreviewData | null | undefined;
  readonly annualLoading?: boolean | undefined;
  readonly annualError?: string | null | undefined;
  readonly annualData?: AnnualReceiptData | null | undefined;
  readonly loginInput: string;
  readonly status: 'idle' | 'loading' | 'verifying' | 'ready';
  readonly loadingMessage: string;
  readonly error: string | null;
  readonly errorPreviewLogin?: string | null | undefined;
  readonly activeArtifact: LoadedArtifact | null;
  readonly liveSteps: readonly VerificationStepUpdate[];
  readonly session: VerificationSessionResult | null;
  readonly stepsExpanded?: boolean | undefined;
  readonly expandedSteps: ReadonlySet<StepId>;
  readonly expandedRecords: ReadonlySet<string>;
  readonly recordQuery: string;
  readonly recordLimit?: number;
  readonly recordFilter: RecordFilterMode;
  readonly recordYearFilter: string;
  readonly recordLanguageFilter: string;
  readonly diffChecksByRecordId: Readonly<Record<string, LocalDiffCheckEntry>>;
  readonly draggingDiffRecordId: string | null;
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
    title: 'OpenTimestamps public anchor',
    state: 'queued',
    summary: 'Waiting to replay .ots operations and check block header PoW…',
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

function gradeMeta(
  grade: OverallGrade | 'running',
  copy: UiCopy,
): {
  readonly label: string;
  readonly caption: string;
  readonly iconName: 'check-circle' | 'warn-triangle' | 'x-circle' | 'spinner';
  readonly className: string;
} {
  switch (grade) {
    case 'verified':
    case 'strong':
      return {
        label: copy.report.grades.verified.label,
        caption: copy.report.grades.verified.caption,
        iconName: 'check-circle',
        className: 'grade-verified',
      };
    case 'historical_valid':
      return {
        label: copy.report.grades.historical_valid.label,
        caption: copy.report.grades.historical_valid.caption,
        iconName: 'check-circle',
        className: 'grade-historical_valid',
      };
    case 'partial':
      return {
        label: copy.report.grades.partial.label,
        caption: copy.report.grades.partial.caption,
        iconName: 'warn-triangle',
        className: 'grade-partial',
      };
    case 'invalid':
      return {
        label: copy.report.grades.invalid.label,
        caption: copy.report.grades.invalid.caption,
        iconName: 'x-circle',
        className: 'grade-invalid',
      };
    case 'running':
      return {
        label: copy.report.grades.running.label,
        caption: copy.report.grades.running.caption,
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
    case 'pending':
      return 'clock';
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

function localizeStepSummary(
  step: VerificationStepUpdate,
  state: AppState,
): string {
  if (state.locale !== 'zh-CN') return step.summary;
  if (step.state === 'queued') return '等待执行本地密码学校验…';
  if (step.state === 'running') return '正在浏览器 Web Worker 中执行校验…';

  const report = state.session?.report;
  const firstRec = report?.records[0];
  if (!report || !firstRec) return step.summary;

  switch (step.id) {
    case 'collector': {
      const c = firstRec.dimensions.collectorIntegrity;
      return c.status === 'pass'
        ? `官方采集器策略 ${c.collectorStatus} · ${c.runnerEnvironment ?? 'github-hosted'} 运行器 · 仓库归属与贡献者一致`
        : `采集器身份校验未通过${c.reason ? `（${c.reason}）` : ''}`;
    }
    case 'sigstore': {
      const s = firstRec.dimensions.cryptographicSignature;
      return s.status === 'pass' || s.status === 'historical_valid'
        ? `${s.algorithms.join(', ') || '已通过'} · ${s.trustedTimeSource ?? '已时间戳签名'}${s.rekorLogIndex ? ` · Rekor #${s.rekorLogIndex}` : ''}`
        : `Sigstore 证书链、DSSE 签名或透明日志校验失败`;
    }
    case 'ledger': {
      return report.ledger.headStatus === 'consistent'
        ? `账本头 #${report.ledger.headSeq ?? '?'} 一致 · ${report.ledger.verifiedRecordCount} 条记录与 RFC 6962 Merkle 根匹配`
        : `账本完整性校验失败（${report.ledger.headStatus}）`;
    }
    case 'anchor': {
      const a = firstRec.dimensions.temporalAnchor;
      if (a.status === 'confirmed' && a.bitcoinBlockHeight !== null) {
        return `已确认锚定于区块 #${formatInt(a.bitcoinBlockHeight)}（PoW + ${a.confirmedExplorers?.length || 2} 个浏览器交叉核验）`;
      }
      if (a.status === 'confirmed_offline' && a.bitcoinBlockHeight !== null) {
        return `区块 #${formatInt(a.bitcoinBlockHeight)} 已通过本地 80B 区块头 PoW（切换至在线校验可交叉核验）`;
      }
      if (a.status === 'pending') {
        return `OpenTimestamps 日历等待打包出块（${a.pendingCalendars?.length || 1} 个日历）`;
      }
      if (a.status === 'missing') {
        return '未附带 OpenTimestamps 公共时间戳证明（综合等级封顶为部分验证）';
      }
      return 'OpenTimestamps 证明或区块头校验失败';
    }
    case 'receipts': {
      const verified = report.records.filter((r) => r.dimensions.originReceipt.status === 'verified').length;
      const invalid = report.records.filter(
        (r) => r.dimensions.originReceipt.status === 'invalid' || r.dimensions.originReceipt.status === 'fail',
      ).length;
      if (invalid > 0) return `检测到 ${invalid} 条无效的 GitHub 提交回执`;
      if (verified > 0) return `${verified} / ${report.records.length} 条已合并 PR 附带已验证的 GitHub web-flow GPG 回执`;
      return '未附带可选的 GitHub web-flow GPG 提交回执（不会使记录失效）';
    }
    case 'upstream': {
      const counts = step.repositoryCounts;
      if (!counts) return step.summary;
      return `${counts.alive} 个正常 · ${counts.archived} 个已归档 · ${counts.gone} 个不可访问${counts.unknown > 0 ? ` · ${counts.unknown} 个状态未知` : ''}`;
    }
  }
}

function isReportView(state: AppState): boolean {
  return !(state.status === 'idle' || (state.status === 'loading' && !state.activeArtifact));
}

function renderMasthead(state: AppState, copy: UiCopy): string {
  const inReport = isReportView(state);
  const isZh = state.locale === 'zh-CN';
  return `
    <header class="masthead">
      <div class="masthead-inner">
        <div class="masthead-left">
          <button type="button" class="brand-link" data-action="go-home" aria-label="GitReceipt ${escapeHtml(copy.nav.overview)}">
            ${icon('receipt-mark', '', 18)}
            <span class="brand-name">GITRECEIPT</span>
          </button>
          ${
            inReport
              ? `<button type="button" class="overview-back-btn" data-action="go-home">
                  ${icon('arrow-left', '', 14)}
                  <span>${escapeHtml(copy.nav.backOverview)}</span>
                </button>`
              : `<nav class="masthead-nav" aria-label="Primary navigation">
                  <a class="nav-link" href="#overview-hero">${escapeHtml(copy.nav.overview)}</a>
                  <button type="button" class="nav-link" data-action="open-theme-gallery">${isZh ? '主题画廊' : 'Themes'}</button>
                  <a class="nav-link" href="#verify-workbench" data-action="scroll-verify">${escapeHtml(copy.nav.verify)}</a>
                  <a class="nav-link" href="#protocol-chain">${escapeHtml(copy.nav.protocol)}</a>
                  <button type="button" class="nav-link" data-action="jump-agent-spec">${escapeHtml(copy.nav.llmsInstall)}</button>
                </nav>`
          }
        </div>
        <div class="masthead-controls">
          ${
            inReport
              ? `<form class="toolbar-quick-form" data-form="quick-lookup" aria-label="${escapeHtml(copy.nav.verifyBtn)}">
                  <label class="sr-only" for="quick-login-input">GitHub username</label>
                  <input
                    id="quick-login-input"
                    class="toolbar-input"
                    type="text"
                    name="login"
                    value="${escapeHtml(state.loginInput)}"
                    placeholder="${escapeHtml(copy.nav.quickLookupPlaceholder)}"
                    autocomplete="off"
                    spellcheck="false"
                  />
                  <button type="submit" class="toolbar-btn">${escapeHtml(copy.nav.verifyBtn)}</button>
                </form>`
              : ''
          }
          <button
            type="button"
            class="toolbar-btn"
            data-action="toggle-offline"
            aria-pressed="${state.offline ? 'true' : 'false'}"
            title="${escapeHtml(copy.nav.offlineTitle)}"
          >
            ${icon(state.offline ? 'wifi-off' : 'wifi', '', 14)}
            <span>${escapeHtml(state.offline ? copy.nav.offlineOn : copy.nav.offlineOff)}</span>
          </button>
          <button
            type="button"
            class="toolbar-btn lang-btn"
            data-action="toggle-lang"
            aria-label="${escapeHtml(copy.nav.switchLangAria)}"
          >
            <span class="${!isZh ? 'lang-active' : 'lang-dim'}">EN</span><span class="lang-sep">/</span><span class="${isZh ? 'lang-active' : 'lang-dim'}">中文</span>
          </button>
          <button
            type="button"
            class="toolbar-btn"
            data-action="toggle-theme"
            aria-label="${escapeHtml(copy.nav.switchThemeAria(state.theme === 'dark' ? 'light' : 'dark'))}"
          >
            ${icon(state.theme === 'dark' ? 'sun' : 'moon', '', 14)}
            <span>${escapeHtml(state.theme === 'dark' ? copy.nav.themeLight : copy.nav.themeDark)}</span>
          </button>
          <a
            class="toolbar-btn toolbar-github"
            href="${GITHUB_REPO_URL}"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="GitReceipt on GitHub"
            title="gitreceipt/gitreceipt"
          >
            ${icon('github', '', 14)}
            <span class="toolbar-github-label">GitHub</span>
          </a>
        </div>
      </div>
    </header>
  `;
}

function renderErrorBanner(
  error: string,
  copy: UiCopy,
  previewLogin?: string | null,
): string {
  return `
    <div class="error-banner" role="alert">
      <div class="error-banner-body">
        <span class="error-banner-icon">${icon('x-circle', '', 16)}</span>
        <div>
          <p class="error-banner-title">${escapeHtml(copy.workbench.errorTitle)}</p>
          <p class="error-banner-msg">${escapeHtml(error)}</p>
        </div>
      </div>
      <div class="error-banner-actions">
        ${
          previewLogin
            ? `<button type="button" class="btn-primary" data-action="preview-from-error" data-login="${escapeHtml(previewLogin)}">${escapeHtml(copy.hero.previewFromErrorBtn(previewLogin))}</button>`
            : ''
        }
        <button type="button" class="btn-secondary" data-action="dismiss-error">${escapeHtml(copy.workbench.dismissBtn)}</button>
      </div>
    </div>
  `;
}

export function getActiveCardCustomOptions(state: AppState): CardCustomOptions {
  return {
    ...(state.specimenAccent ? { accent: state.specimenAccent } : {}),
    ...(state.specimenFeaturedPrs !== undefined ? { featuredPrs: state.specimenFeaturedPrs } : {}),
    ...(state.specimenPinnedPrs && state.specimenPinnedPrs.length > 0
      ? { pinnedPrs: state.specimenPinnedPrs }
      : {}),
    ...(state.specimenYear !== null && state.specimenYear !== undefined
      ? { year: state.specimenYear }
      : {}),
    ...(state.specimenOrgs && state.specimenOrgs.length > 0
      ? { orgs: state.specimenOrgs }
      : {}),
    ...(state.specimenLanguages && state.specimenLanguages.length > 0
      ? { languages: state.specimenLanguages }
      : {}),
    ...(state.specimenTitle && state.specimenTitle.trim().length > 0
      ? { customTitle: state.specimenTitle.trim() }
      : {}),
    ...(state.specimenWithFeaturedLinks ? { withFeaturedLinks: true } : {}),
  };
}

function hasAnyCardCustomization(state: AppState): boolean {
  const defaultFeatured = state.specimenTheme === 'portfolio' ? 3 : 0;
  const featuredCustomized =
    state.specimenFeaturedPrs !== undefined && state.specimenFeaturedPrs !== defaultFeatured;
  return Boolean(
    state.specimenAccent ||
      featuredCustomized ||
      (state.specimenPinnedPrs && state.specimenPinnedPrs.length > 0) ||
      (state.specimenYear !== null && state.specimenYear !== undefined) ||
      (state.specimenOrgs && state.specimenOrgs.length > 0) ||
      (state.specimenLanguages && state.specimenLanguages.length > 0) ||
      (state.specimenTitle && state.specimenTitle.trim().length > 0) ||
      state.specimenWithFeaturedLinks,
  );
}

function formatYoyDelta(
  current: number | null,
  previous: number | null,
): { readonly text: string; readonly tone: 'up' | 'down' | 'flat' } | null {
  if (current === null || previous === null) return null;
  const diff = current - previous;
  if (diff === 0) return { text: '±0', tone: 'flat' };
  if (previous === 0) {
    return { text: `+${formatInt(diff)}`, tone: 'up' };
  }
  const pct = Math.round((diff / previous) * 100);
  if (pct === 0) {
    return { text: diff > 0 ? `+${formatInt(diff)}` : formatInt(diff), tone: diff > 0 ? 'up' : 'down' };
  }
  return {
    text: `${pct > 0 ? '+' : ''}${String(pct)}%`,
    tone: diff > 0 ? 'up' : 'down',
  };
}

function renderQuickstartBox(state: AppState, copy: UiCopy): string {
  const activeLogin =
    state.previewMode === 'annual'
      ? state.annualData && !state.annualData.isSample
        ? state.annualData.login
        : null
      : state.previewData?.login ?? null;
  const custom = getActiveCardCustomOptions(state);
  const installCustom: CardCustomOptions = {
    ...custom,
    // Never emit synthetic sample PR refs (from octocat-demo) into real user install commands
    ...(state.previewData ? {} : { pinnedPrs: undefined }),
  };
  const commands = cliQuickstartCommands(state.locale, state.specimenTheme, activeLogin, installCustom);
  const upgradeCmd = cliUpgradeCommand(state.locale, state.specimenTheme, installCustom);
  const isCli = state.activeTrack === 'cli';
  const isZh = state.locale === 'zh-CN';
  const styleSynced =
    state.specimenTheme !== 'receipt' || hasAnyCardCustomization(state);
  const syncedPill = styleSynced
    ? `<span class="code-synced-pill">${escapeHtml(isZh ? '已同步右侧样式' : 'Synced with preview')}</span>`
    : '';
  const agentPrompt = copy.hero.agentPrompt(state.specimenTheme, activeLogin, installCustom);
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
      <span>${escapeHtml(state.copiedKey === key ? copy.hero.copiedLabel : copy.hero.copyLabel)}</span>
    </button>
  `;

  return `
    <div id="quickstart-tabs" class="quickstart-box">
      <div class="tablist-bar" role="tablist" aria-label="Quickstart track" data-tablist="quickstart">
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
          <span>${escapeHtml(copy.hero.trackAgent)}</span>
        </button>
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
          <span>${escapeHtml(copy.hero.trackCli)}</span>
        </button>
      </div>

      ${
        isCli
          ? `<div id="panel-track-cli" class="tab-panel" role="tabpanel" aria-labelledby="tab-track-cli">
              <div class="code-frame">
                <div class="code-frame-bar">
                  <span class="code-frame-label">${escapeHtml(copy.hero.cliBarLabel)}${syncedPill}</span>
                  ${copyBtn('cli-install', copy.hero.copyLabel, commands)}
                </div>
                <pre class="code-block"><code>${escapeHtml(commands)}</code></pre>
              </div>
              <div class="micro-trust-strip">
                <span>${escapeHtml(copy.hero.cliMicroTrust)}</span>
                <a
                  href="${state.locale === 'zh-CN' ? MANUAL_YAML_ZH_URL : MANUAL_YAML_EN_URL}"
                  target="_blank"
                  rel="noopener noreferrer"
                >${escapeHtml(copy.hero.noNodeLinkLabel)}</a>
              </div>
              <details class="install-details"${state.cliUpgradeDetailsOpen ? ' open' : ''}>
                <summary class="install-details-summary" data-action="toggle-cli-upgrade-details">
                  <span>${escapeHtml(copy.hero.cliUpgradeSummary)}</span>
                  ${icon('chevron-down', 'install-details-chevron', 13)}
                </summary>
                <div class="install-details-body">
                  <ul class="install-rules-list">
                    ${copy.hero.cliUpgradeRules.map((rule) => `<li>${escapeHtml(rule)}</li>`).join('')}
                  </ul>
                  <div class="sha-row">
                    <div class="sha-row-main">
                      <span class="sha-label">${escapeHtml(copy.hero.cliUpgradeCommandLabel)}</span>
                      <code class="sha-value">${escapeHtml(upgradeCmd)}</code>
                    </div>
                    ${copyBtn('cli-upgrade', copy.hero.copyLabel, upgradeCmd)}
                  </div>
                  <div class="micro-trust-strip">
                    <span></span>
                    <a href="${GITHUB_RELEASES_LATEST_URL}" target="_blank" rel="noopener noreferrer">${escapeHtml(copy.hero.cliUpgradeReleaseLinkLabel)}</a>
                  </div>
                </div>
              </details>
            </div>`
          : `<div id="panel-track-agent" class="tab-panel" role="tabpanel" aria-labelledby="tab-track-agent">
              <div class="code-frame">
                <div class="code-frame-bar">
                  <span class="code-frame-label">${escapeHtml(copy.hero.agentBarLabel)}${syncedPill}</span>
                  ${copyBtn('agent-prompt', copy.hero.copyLabel, agentPrompt)}
                </div>
                <pre class="prompt-block">${escapeHtml(agentPrompt)}</pre>
              </div>
              <div class="micro-trust-strip">
                <span>
                  ${escapeHtml(copy.hero.agentMicroTrust)}
                  <a href="${LLMS_INSTALL_RAW_URL}" target="_blank" rel="noopener noreferrer">${escapeHtml(copy.hero.agentSpecLinkLabel)} ${icon('external', '', 11)}</a>
                </span>
                <a href="./llms.txt">llms.txt</a>
              </div>
              <details class="install-details"${state.agentDetailsOpen ? ' open' : ''}>
                <summary class="install-details-summary" data-action="toggle-agent-details">
                  <span>${escapeHtml(copy.hero.agentDetailsSummary)}</span>
                  ${icon('chevron-down', 'install-details-chevron', 13)}
                </summary>
                <div class="install-details-body">
                  <ul class="install-rules-list">
                    ${copy.hero.agentDetailsRules.map((rule) => `<li>${escapeHtml(rule)}</li>`).join('')}
                  </ul>
                  <div class="sha-row">
                    <div class="sha-row-main">
                      <span class="sha-label">Document-SHA256</span>
                      <code class="sha-value">${LLMS_INSTALL_SHA256}</code>
                    </div>
                    ${copyBtn('llms-sha256', 'Copy Document-SHA256', LLMS_INSTALL_SHA256)}
                  </div>
                </div>
              </details>
            </div>`
      }
    </div>
  `;
}

function renderSpecimenColumn(state: AppState, copy: UiCopy): string {
  const mode: PreviewMode = state.previewMode ?? 'external';
  const isAnnual = mode === 'annual';
  const isZh = state.locale === 'zh-CN';
  const isBusy = isAnnual ? state.annualLoading === true : state.previewLoading === true;
  const activeError = isAnnual ? state.annualError : state.previewError;
  const selectedAnnualYear = normalizeAnnualYear(state.annualYear ?? ANNUAL_RECEIPT_YEAR);

  const modeBar = `
    <div class="specimen-mode-bar" role="group" aria-label="${isZh ? '小票类型切换' : 'Receipt preview mode'}">
      <button
        type="button"
        class="specimen-mode-btn"
        data-action="set-preview-mode"
        data-mode="external"
        aria-pressed="${!isAnnual ? 'true' : 'false'}"
      >
        <span>${escapeHtml(copy.hero.modeExternal)}</span>
      </button>
      <button
        type="button"
        class="specimen-mode-btn"
        data-action="set-preview-mode"
        data-mode="annual"
        aria-pressed="${isAnnual ? 'true' : 'false'}"
      >
        <span>${escapeHtml(
          isAnnual
            ? isZh
              ? `${String(selectedAnnualYear)} 年度小票`
              : `${String(selectedAnnualYear)} Wrapped`
            : copy.hero.modeAnnual,
        )}</span>
        <span class="specimen-mode-badge">${escapeHtml(copy.hero.modeAnnualBadge)}</span>
      </button>
    </div>
  `;

  const annualInputPlaceholder = isZh
    ? `输入 GitHub 用户名，3 秒打 ${String(selectedAnnualYear)} 年度小票…`
    : `GitHub username for ${String(selectedAnnualYear)} receipt…`;
  const annualSubmitLabel = isZh
    ? `生成 ${String(selectedAnnualYear)}`
    : `Print ${String(selectedAnnualYear)}`;

  const previewFormBar = `
    <div class="specimen-preview-bar">
      <form class="specimen-preview-form" data-form="live-preview">
        <label class="sr-only" for="preview-login-input">${escapeHtml(isAnnual ? annualInputPlaceholder : copy.hero.previewPlaceholder)}</label>
        <div class="specimen-preview-field">
          <span class="handle-prefix" aria-hidden="true">@</span>
          <input
            id="preview-login-input"
            class="specimen-preview-input"
            type="text"
            name="login"
            value="${escapeHtml(state.previewLoginInput ?? '')}"
            placeholder="${escapeHtml(isAnnual ? annualInputPlaceholder : copy.hero.previewPlaceholder)}"
            autocomplete="username"
            spellcheck="false"
            ${isBusy ? 'disabled' : ''}
          />
        </div>
        <button type="submit" class="specimen-preview-btn" ${isBusy ? 'disabled' : ''}>
          ${
            isBusy
              ? `${icon('spinner', '', 13)} ${escapeHtml(copy.hero.previewLoadingBtn)}`
              : escapeHtml(isAnnual ? annualSubmitLabel : copy.hero.previewBtn)
          }
        </button>
      </form>
      ${
        activeError
          ? `<p class="specimen-preview-error" role="alert">${escapeHtml(activeError)}</p>`
          : ''
      }
    </div>
  `;

  if (isAnnual) {
    const selectedYear = normalizeAnnualYear(state.annualYear ?? ANNUAL_RECEIPT_YEAR);
    const annual =
      state.annualData && state.annualData.year === selectedYear
        ? state.annualData
        : getSampleAnnualReceipt(selectedYear);
    const isSample = annual.isSample === true;
    const annualSvg = renderAnnualReceiptSvg(annual, state.theme, state.locale);
    const copiedShare = state.copiedKey === 'annual-share';
    const yearOptions: readonly number[] = ANNUAL_SUPPORTED_YEARS.includes(
      selectedYear as (typeof ANNUAL_SUPPORTED_YEARS)[number],
    )
      ? ANNUAL_SUPPORTED_YEARS
      : [selectedYear, ...ANNUAL_SUPPORTED_YEARS];

    const cmp = annual.comparison ?? null;
    const yoyMetrics: {
      readonly label: string;
      readonly value: string;
      readonly prevValue: string;
      readonly delta: ReturnType<typeof formatYoyDelta>;
    }[] = [];
    if (cmp) {
      if (annual.commitsCount !== null && cmp.prevCommitsCount !== null) {
        yoyMetrics.push({
          label: isZh ? '公开提交' : 'Commits',
          value: formatInt(annual.commitsCount),
          prevValue: formatInt(cmp.prevCommitsCount),
          delta: formatYoyDelta(annual.commitsCount, cmp.prevCommitsCount),
        });
      }
      if (annual.mergedPrsCount !== null && cmp.prevMergedPrsCount !== null) {
        yoyMetrics.push({
          label: isZh ? '合并 PR' : 'Merged PRs',
          value: formatInt(annual.mergedPrsCount),
          prevValue: formatInt(cmp.prevMergedPrsCount),
          delta: formatYoyDelta(annual.mergedPrsCount, cmp.prevMergedPrsCount),
        });
      }
      if (annual.externalMergedPrsCount !== null && cmp.prevExternalMergedPrsCount !== null) {
        yoyMetrics.push({
          label: isZh ? '外部开源 PR' : 'External PRs',
          value: formatInt(annual.externalMergedPrsCount),
          prevValue: formatInt(cmp.prevExternalMergedPrsCount),
          delta: formatYoyDelta(annual.externalMergedPrsCount, cmp.prevExternalMergedPrsCount),
        });
      }
      yoyMetrics.push({
        label: isZh ? '活跃仓库' : 'Active repos',
        value: formatInt(annual.activeReposCount),
        prevValue: formatInt(cmp.prevActiveReposCount),
        delta: formatYoyDelta(annual.activeReposCount, cmp.prevActiveReposCount),
      });
    }

    return `
      <div class="specimen-box" aria-label="${escapeHtml(isZh ? `${selectedYear} 年度 GitHub 小票预览` : `${selectedYear} GitHub Year-in-Review receipt preview`)}">
        ${modeBar}
        ${previewFormBar}
        <div class="specimen-bar specimen-bar-annual">
          <div class="annual-year-pills" role="group" aria-label="${isZh ? '选择年度' : 'Select year'}">
            ${yearOptions
              .map(
                (y) => `<button
                  type="button"
                  class="annual-year-pill${y === selectedYear ? ' is-active' : ''}"
                  data-action="set-annual-year"
                  data-year="${String(y)}"
                  aria-pressed="${y === selectedYear ? 'true' : 'false'}"
                >${String(y)}</button>`,
              )
              .join('')}
          </div>
          <span class="specimen-live-tag${isSample ? '' : ' is-preview'}">${escapeHtml(
            isSample
              ? isZh
                ? `${selectedYear} 年度示例 · 实时 SVG`
                : `${selectedYear} Sample · Live SVG`
              : isZh
                ? `${selectedYear} 年度小票 · @${annual.login}`
                : `${selectedYear} Preview · @${annual.login}`,
          )}</span>
        </div>
        <div id="specimen-panel" class="specimen-stage">
          <div class="specimen-svg-host">
            ${annualSvg}
          </div>
        </div>
        ${
          cmp && yoyMetrics.length > 0
            ? `<div class="annual-yoy-strip" aria-label="${escapeHtml(isZh ? `${annual.year} vs ${cmp.prevYear} 跨年对比` : `${annual.year} vs ${cmp.prevYear} year-over-year comparison`)}">
                <div class="annual-yoy-head">
                  <span class="annual-yoy-title">${escapeHtml(isZh ? `跨年对比 · ${annual.year} vs ${cmp.prevYear}` : `Year-over-year · ${annual.year} vs ${cmp.prevYear}`)}</span>
                  <span class="annual-yoy-sub">${escapeHtml(isSample ? (isZh ? '示例数据' : 'Sample') : `@${annual.login}`)}</span>
                </div>
                <div class="annual-yoy-grid">
                  ${yoyMetrics
                    .map(
                      (m) => `<div class="annual-yoy-cell">
                        <span class="annual-yoy-label">${escapeHtml(m.label)}</span>
                        <span class="annual-yoy-val-row">
                          <strong>${escapeHtml(m.value)}</strong>
                          ${m.delta ? `<span class="annual-yoy-delta is-${m.delta.tone}">${escapeHtml(m.delta.text)}</span>` : ''}
                        </span>
                        <span class="annual-yoy-prev">${cmp.prevYear}: ${escapeHtml(m.prevValue)}</span>
                      </div>`,
                    )
                    .join('')}
                </div>
              </div>`
            : ''
        }
        <div class="specimen-preview-actions">
          <p class="specimen-preview-note">${escapeHtml(
            isSample
              ? isZh
                ? `上方可切换任意年份（2023–2026），输入 GitHub 用户名即可生成 ${selectedYear} 年度小票与跨年对比。`
                : `Switch any year (2023–2026) and enter a GitHub username to print a ${selectedYear} receipt with year-over-year comparison.`
              : isZh
                ? `基于 ${selectedYear} 年公开 GitHub 数据实时生成 · 有外部开源 PR 可按左侧安装正式防伪版。`
                : `Based on public ${selectedYear} GitHub activity · Have external PRs? Install the signed badge on the left.`,
          )}</p>
          <div class="specimen-preview-btns">
            <button type="button" class="btn-secondary specimen-action-btn" data-action="download-annual-png">
              ${icon('download', '', 13)}
              <span>${escapeHtml(copy.hero.previewSavePng)}</span>
            </button>
            <button type="button" class="btn-secondary specimen-action-btn" data-action="download-annual-svg">
              <span>${escapeHtml(copy.hero.previewSaveSvg)}</span>
            </button>
            ${
              !isSample
                ? `<button type="button" class="btn-secondary specimen-action-btn" data-action="copy-annual-share">
                    ${icon(copiedShare ? 'check' : 'copy', '', 12)}
                    <span>${escapeHtml(copiedShare ? copy.hero.copiedLabel : copy.hero.annualCopyLink)}</span>
                  </button>`
                : ''
            }
            ${
              !isSample && annual.hasVerifiedSnapshot
                ? `<button type="button" class="btn-secondary specimen-action-btn is-verified" data-action="verify-preview-user" data-login="${escapeHtml(annual.login)}">
                    ${icon('check-circle', '', 13)}
                    <span>${escapeHtml(copy.hero.previewOpenVerifiedBtn)}</span>
                  </button>`
                : ''
            }
            ${
              !isSample
                ? `<button type="button" class="specimen-reset-link" data-action="reset-annual">
                    ${escapeHtml(copy.hero.previewResetBtn)}
                  </button>`
                : ''
            }
          </div>
        </div>
        <div class="specimen-footer">
          <span>mode: ${String(selectedYear)}-wrapped</span>
          <span>${escapeHtml(copy.hero.annualFooterCaption)}</span>
        </div>
      </div>
    `;
  }

  const preview = state.previewData ?? null;
  const custom = getActiveCardCustomOptions(state);
  const rendered = preview
    ? renderLivePreviewCards(preview, state.specimenTheme, state.locale, custom)
    : renderLiveThemeSpecimen(state.specimenTheme, state.locale, custom);
  const svgMarkup = state.theme === 'dark' ? rendered.darkSvg : rendered.lightSvg;
  const activeMeta =
    THEME_SPECIMENS.find((m) => m.theme === state.specimenTheme) ?? THEME_SPECIMENS[0]!;
  const isWide = activeMeta.widthHint === 'wide';
  const pairedModes: readonly ThemeMode[] = state.theme === 'dark' ? ['dark', 'light'] : ['light', 'dark'];
  const modeLabel = (m: ThemeMode): string =>
    isZh ? (m === 'dark' ? '深色' : '浅色') : m === 'dark' ? 'Dark' : 'Light';

  const sourceEntries = preview ? preview.index : getSampleIndexEntries();
  const availableYears = [...new Set(sourceEntries.map((e) => Number(e.mergedAt.slice(0, 4))).filter((y) => Number.isFinite(y) && y >= 2007))].sort((a, b) => b - a);
  const langCountMap = new Map<string, number>();
  const orgCountMap = new Map<string, number>();
  for (const entry of sourceEntries) {
    if (entry.primaryLanguage) {
      langCountMap.set(entry.primaryLanguage, (langCountMap.get(entry.primaryLanguage) ?? 0) + 1);
    }
    const owner = (entry.repoFullName.split('/')[0] ?? '').toLowerCase();
    if (owner) {
      orgCountMap.set(owner, (orgCountMap.get(owner) ?? 0) + 1);
    }
  }
  const availableLangs = [...langCountMap.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([lang]) => lang)
    .slice(0, 6);
  const availableOrgs = [...orgCountMap.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([org]) => org)
    .slice(0, 6);
  const activeLangSet = new Set((state.specimenLanguages ?? []).map((l) => l.toLowerCase()));
  const activeOrgSet = new Set((state.specimenOrgs ?? []).map((o) => o.toLowerCase()));
  const effectiveFeaturedCount =
    state.specimenFeaturedPrs !== undefined
      ? state.specimenFeaturedPrs
      : (state.specimenPinnedPrs?.length ?? 0) > 0
        ? (state.specimenPinnedPrs?.length ?? 0)
        : state.specimenTheme === 'portfolio'
          ? 3
          : 0;
  const pinnedSet = new Set((state.specimenPinnedPrs ?? []).map((p) => p.toLowerCase()));
  const featuredMd = formatFeaturedPrsMarkdown(rendered.featuredPrs, state.locale);
  const isCustomized = hasAnyCardCustomization(state);
  const studioOpen = Boolean(state.specimenCustomizeOpen);
  const activeHexColor =
    state.specimenAccent && state.specimenAccent.startsWith('#')
      ? state.specimenAccent
      : state.specimenAccent && Object.hasOwn(ACCENT_SWATCHES, state.specimenAccent)
        ? ACCENT_SWATCHES[state.specimenAccent as keyof typeof ACCENT_SWATCHES][state.theme].ink
        : state.theme === 'dark'
          ? '#f07167'
          : '#b42318';

  const studioDrawerHtml = studioOpen
    ? `<div class="studio-drawer" aria-label="${isZh ? '卡片自定义工坊' : 'Card customization studio'}">
        <div class="studio-row">
          <span class="studio-label">${isZh ? '强调色' : 'Accent'}</span>
          <div class="studio-controls">
            <button
              type="button"
              class="studio-pill${!state.specimenAccent ? ' is-active' : ''}"
              data-action="set-specimen-accent"
              data-accent=""
            >${isZh ? '默认' : 'Default'}</button>
            ${ACCENT_PRESETS.map((preset) => {
              const color = ACCENT_SWATCHES[preset][state.theme].ink;
              const active = state.specimenAccent === preset;
              return `<button
                type="button"
                class="studio-swatch${active ? ' is-active' : ''}"
                style="--swatch:${color}"
                title="${preset}"
                aria-label="${escapeHtml(preset)}"
                aria-pressed="${active ? 'true' : 'false'}"
                data-action="set-specimen-accent"
                data-accent="${preset}"
              ></button>`;
            }).join('')}
            <label class="studio-color-picker" title="${isZh ? '自定义色值' : 'Custom hex color'}">
              <input
                type="color"
                value="${escapeHtml(activeHexColor)}"
                data-input="specimen-accent-hex"
                aria-label="${isZh ? '自定义十六进制颜色' : 'Custom hex accent color'}"
              />
              <span>HEX</span>
            </label>
          </div>
        </div>
        <div class="studio-row">
          <span class="studio-label">${isZh ? '代表作' : 'Featured PRs'}</span>
          <div class="studio-controls">
            ${([0, 2, 3, 5] as const)
              .map((n) => {
                const active = effectiveFeaturedCount === n;
                const label = n === 0 ? (isZh ? '关闭' : 'Off') : isZh ? `${n} 条` : `${n} PRs`;
                return `<button
                  type="button"
                  class="studio-pill${active ? ' is-active' : ''}"
                  data-action="set-specimen-featured"
                  data-count="${String(n)}"
                >${label}</button>`;
              })
              .join('')}
            ${
              featuredMd.length > 0
                ? `<button
                    type="button"
                    class="studio-pill is-copy"
                    data-action="copy-text"
                    data-copy-key="featured-md"
                    data-copy-value="${escapeHtml(featuredMd)}"
                  >${icon(state.copiedKey === 'featured-md' ? 'check' : 'copy', '', 11)} ${escapeHtml(state.copiedKey === 'featured-md' ? (isZh ? '已复制链接' : 'Copied MD') : isZh ? '复制 PR 链接' : 'Copy PR links')}</button>
                  <button
                    type="button"
                    class="studio-pill${state.specimenWithFeaturedLinks ? ' is-active' : ''}"
                    aria-pressed="${state.specimenWithFeaturedLinks ? 'true' : 'false'}"
                    title="${escapeHtml(isZh ? '在 README 卡片下方自动维护可折叠直达 PR 列表（--with-featured-links）' : 'Auto-sync a collapsible <details> PR list below your README card (--with-featured-links)')}"
                    data-action="toggle-specimen-featured-links"
                  >${state.specimenWithFeaturedLinks ? '✓ ' : ''}${isZh ? 'README 折叠块' : 'README &lt;details&gt;'}</button>`
                : ''
            }
          </div>
        </div>
        ${
          availableYears.length > 1
            ? `<div class="studio-row">
                <span class="studio-label">${isZh ? '年份' : 'Year'}</span>
                <div class="studio-controls">
                  <button
                    type="button"
                    class="studio-pill${state.specimenYear == null ? ' is-active' : ''}"
                    data-action="set-specimen-year"
                    data-year=""
                  >${isZh ? '全部' : 'All'}</button>
                  ${availableYears
                    .slice(0, 5)
                    .map(
                      (y) => `<button
                        type="button"
                        class="studio-pill${state.specimenYear === y ? ' is-active' : ''}"
                        data-action="set-specimen-year"
                        data-year="${String(y)}"
                      >${String(y)}</button>`,
                    )
                    .join('')}
                </div>
              </div>`
            : ''
        }
        ${
          availableLangs.length > 1
            ? `<div class="studio-row">
                <span class="studio-label">${isZh ? '语言切片' : 'Language'}</span>
                <div class="studio-controls">
                  <button
                    type="button"
                    class="studio-pill${activeLangSet.size === 0 ? ' is-active' : ''}"
                    data-action="clear-specimen-langs"
                  >${isZh ? '全部' : 'All'}</button>
                  ${availableLangs
                    .map((lang) => {
                      const active = activeLangSet.has(lang.toLowerCase());
                      return `<button
                        type="button"
                        class="studio-pill${active ? ' is-active' : ''}"
                        aria-pressed="${active ? 'true' : 'false'}"
                        data-action="toggle-specimen-lang"
                        data-lang="${escapeHtml(lang)}"
                      >${escapeHtml(lang)}</button>`;
                    })
                    .join('')}
                </div>
              </div>`
            : ''
        }
        ${
          availableOrgs.length > 1
            ? `<div class="studio-row">
                <span class="studio-label">${isZh ? '组织切片' : 'Org slice'}</span>
                <div class="studio-controls">
                  <button
                    type="button"
                    class="studio-pill${activeOrgSet.size === 0 ? ' is-active' : ''}"
                    data-action="clear-specimen-orgs"
                  >${isZh ? '全部' : 'All'}</button>
                  ${availableOrgs
                    .map((org) => {
                      const active = activeOrgSet.has(org.toLowerCase());
                      return `<button
                        type="button"
                        class="studio-pill${active ? ' is-active' : ''}"
                        aria-pressed="${active ? 'true' : 'false'}"
                        data-action="toggle-specimen-org"
                        data-org="${escapeHtml(org)}"
                      >${escapeHtml(org)}</button>`;
                    })
                    .join('')}
                </div>
              </div>`
            : ''
        }
        <div class="studio-row">
          <span class="studio-label">${isZh ? '副标题' : 'Subtitle'}</span>
          <input
            type="text"
            class="studio-title-input"
            maxlength="48"
            value="${escapeHtml(state.specimenTitle ?? '')}"
            placeholder="${isZh ? '自定义卡片副标题（选填，同步到安装命令）' : 'Optional custom card tagline (syncs to install command)'}"
            data-input="specimen-title"
          />
        </div>
        ${
          sourceEntries.length > 0 && (effectiveFeaturedCount > 0 || state.specimenTheme === 'portfolio')
            ? `<div class="studio-row is-stack">
                <span class="studio-label">${escapeHtml(
                  preview
                    ? isZh
                      ? '点击置顶 PR（最多 5 条，自动同步到安装命令）'
                      : 'Pin specific PRs (up to 5, syncs to install command)'
                    : isZh
                      ? '点击体验置顶效果（上方输入你的用户名后即可置顶真实 PR）'
                      : 'Try pinning on sample (enter your username above to pin real PRs)',
                )}</span>
                <div class="studio-pin-list">
                  ${sourceEntries
                    .slice(0, 8)
                    .map((entry) => {
                      const ref = `${entry.repoFullName}#${String(entry.prNumber)}`;
                      const isPinned = pinnedSet.has(ref.toLowerCase());
                      return `<button
                        type="button"
                        class="studio-pin-chip${isPinned ? ' is-active' : ''}"
                        title="${escapeHtml(entry.title)}"
                        data-action="toggle-specimen-pin"
                        data-pr-ref="${escapeHtml(ref)}"
                      >${isPinned ? '★ ' : ''}${escapeHtml(ref)}</button>`;
                    })
                    .join('')}
                </div>
              </div>`
            : ''
        }
        <div class="studio-foot">
          <a href="${GITHUB_THEMES_GUIDE_URL}" target="_blank" rel="noopener noreferrer" class="studio-theme-link">${isZh ? '想自己设计艺术主题？查看 PR 投稿指南 →' : 'Want to contribute art or a new theme? Read Theme Kit →'}</a>
          ${
            isCustomized
              ? `<button type="button" class="specimen-reset-link" data-action="reset-specimen-custom">${isZh ? '重置样式' : 'Reset'}</button>`
              : ''
          }
        </div>
      </div>`
    : '';

  const previewNote = preview
    ? preview.sampledCount === 0
      ? copy.hero.previewEmptyNote(preview.login)
      : preview.repoMetaPartial
        ? copy.hero.previewPartialMetaNote
        : preview.truncated
          ? copy.hero.previewTruncatedNote(preview.sampledCount, preview.totalCount)
          : copy.hero.previewHintNote
    : null;

  return `
    <div class="specimen-box" aria-label="${isZh ? '交互式 SVG 卡片预览' : 'Interactive static SVG theme specimen'}">
      ${modeBar}
      ${previewFormBar}
      <div class="specimen-bar">
        <div class="specimen-tabs" role="tablist" aria-label="${isZh ? '卡片主题' : 'Card theme preview'}" data-tablist="specimen">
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
                ${escapeHtml(copy.hero.specimenNames[item.theme])}
              </button>
            `;
          }).join('')}
        </div>
        ${
          isWide
            ? `<button
                type="button"
                class="specimen-zoom-btn"
                data-action="open-specimen-zoom"
                data-zoom-mode="${state.theme}"
              >${isZh ? '1:1 原尺寸预览' : '1:1 Full size'}</button>`
            : `<span class="specimen-live-tag${preview ? ' is-preview' : ''}">${escapeHtml(preview ? copy.hero.previewTag(preview.login) : copy.hero.specimenLiveTag(state.theme))}</span>`
        }
      </div>
      <div
        id="specimen-panel"
        class="specimen-stage ${isWide ? 'is-wide' : ''}"
        role="tabpanel"
        tabindex="0"
        aria-labelledby="tab-theme-${activeMeta.theme}"
      >
        ${
          isWide
            ? pairedModes
                .map((m) => {
                  const markup = m === 'dark' ? rendered.darkSvg : rendered.lightSvg;
                  return `
                    <button
                      type="button"
                      class="specimen-canvas-card is-${m}"
                      data-action="open-specimen-zoom"
                      data-zoom-mode="${m}"
                      aria-label="${escapeHtml(isZh ? `放大查看 ${activeMeta.theme} ${modeLabel(m)} 1:1 原尺寸` : `Zoom ${activeMeta.theme} ${modeLabel(m)} to 1:1 size`)}"
                    >
                      <span class="specimen-canvas-head">
                        <span>${escapeHtml(modeLabel(m))} · ${m === 'dark' ? '#0d1117' : '#ffffff'}</span>
                        <span class="specimen-canvas-hint">${isZh ? '点击 1:1 放大' : 'Click for 1:1'}</span>
                      </span>
                      <span class="specimen-svg-host">
                        ${markup}
                      </span>
                    </button>
                  `;
                })
                .join('')
            : `<div class="specimen-svg-host">
                ${svgMarkup}
              </div>`
        }
      </div>
      ${
        preview
          ? `<div class="specimen-preview-actions">
              ${previewNote ? `<p class="specimen-preview-note">${escapeHtml(previewNote)}</p>` : ''}
              <div class="specimen-preview-btns">
                ${
                  preview.sampledCount === 0
                    ? `<button type="button" class="btn-secondary specimen-action-btn is-annual-bridge" data-action="switch-to-annual" data-login="${escapeHtml(preview.login)}">
                        <span>${escapeHtml(copy.hero.switchToAnnualBtn(preview.login))}</span>
                      </button>`
                    : ''
                }
                <button type="button" class="btn-secondary specimen-action-btn" data-action="download-preview-png">
                  ${icon('download', '', 13)}
                  <span>${escapeHtml(copy.hero.previewSavePng)}</span>
                </button>
                <button type="button" class="btn-secondary specimen-action-btn" data-action="download-preview-svg">
                  <span>${escapeHtml(copy.hero.previewSaveSvg)}</span>
                </button>
                ${
                  preview.hasVerifiedSnapshot
                    ? `<button type="button" class="btn-secondary specimen-action-btn is-verified" data-action="verify-preview-user" data-login="${escapeHtml(preview.login)}">
                        ${icon('check-circle', '', 13)}
                        <span>${escapeHtml(copy.hero.previewOpenVerifiedBtn)}</span>
                      </button>`
                    : ''
                }
                <button type="button" class="specimen-reset-link" data-action="reset-preview">
                  ${escapeHtml(copy.hero.previewResetBtn)}
                </button>
              </div>
            </div>`
          : ''
      }
      ${studioDrawerHtml}
      <div class="specimen-footer">
        <span>theme: ${escapeHtml(activeMeta.theme)}</span>
        <div class="specimen-footer-right">
          <button
            type="button"
            class="studio-toggle-btn"
            data-action="open-theme-gallery"
          >${isZh ? `主题画廊 (${String(THEME_SPECIMENS.length)})` : `Theme gallery (${String(THEME_SPECIMENS.length)})`}</button>
          <button
            type="button"
            class="studio-toggle-btn${studioOpen ? ' is-open' : ''}${isCustomized ? ' is-customized' : ''}"
            aria-expanded="${studioOpen ? 'true' : 'false'}"
            data-action="toggle-specimen-customize"
          >${isZh ? (studioOpen ? '收起自定义' : '自定义配色 & 代表作') : studioOpen ? 'Hide studio' : 'Customize'}</button>
          <span>${escapeHtml(copy.hero.specimenCaptions[activeMeta.theme])}</span>
        </div>
      </div>
    </div>
  `;
}

function renderThemeGalleryModal(state: AppState, copy: UiCopy): string {
  if (!state.themeGalleryOpen) return '';
  const isZh = state.locale === 'zh-CN';
  const custom = getActiveCardCustomOptions(state);
  const activeUser = state.previewData?.login ?? null;

  const orderedThemes = [
    ...THEME_SPECIMENS.filter((item) => item.widthHint !== 'wide'),
    ...THEME_SPECIMENS.filter((item) => item.widthHint === 'wide'),
  ];

  const cardsHtml = orderedThemes.map((item) => {
    const def = getTheme(item.theme);
    const rendered = state.previewData
      ? renderLivePreviewCards(state.previewData, item.theme, state.locale, custom)
      : renderLiveThemeSpecimen(item.theme, state.locale, custom);
    const svg = state.theme === 'dark' ? rendered.darkSvg : rendered.lightSvg;
    const isActive = item.theme === state.specimenTheme;
    const layoutTag = def.layout === 'wide' ? `${String(def.width)}px · ${isZh ? '宽卡' : 'wide'}` : `${String(def.width)}px · ${isZh ? '紧凑' : 'compact'}`;

    return `
      <article class="theme-gallery-card${def.layout === 'wide' ? ' is-wide' : ''}${isActive ? ' is-active' : ''}">
        <div class="theme-gallery-card-head">
          <div class="theme-gallery-card-meta">
            <span class="theme-gallery-name">${escapeHtml(copy.hero.specimenNames[item.theme])}</span>
            <code class="theme-gallery-slug">${escapeHtml(item.theme)}</code>
            <span class="theme-gallery-dim">${escapeHtml(layoutTag)}</span>
          </div>
          <span class="theme-gallery-author">by @${escapeHtml(def.author)}</span>
        </div>
        <p class="theme-gallery-desc">${escapeHtml(def.description[state.locale])}</p>
        <div class="theme-gallery-stage is-${state.theme}">
          ${svg}
        </div>
        <div class="theme-gallery-card-foot">
          <span class="theme-gallery-caps">
            ${def.supportsAccent ? (isZh ? '支持自定义配色' : 'Custom accent') : ''}
            ${def.supportsAccent && def.supportsFeatured ? ' · ' : ''}
            ${def.supportsFeatured ? (isZh ? '支持代表作 PR' : 'Featured PRs') : ''}
          </span>
          <button
            type="button"
            class="${isActive ? 'btn-secondary' : 'btn-primary'} theme-gallery-pick-btn"
            data-action="pick-gallery-theme"
            data-theme-name="${item.theme}"
          >${escapeHtml(isActive ? (isZh ? '当前使用中' : 'Active theme') : isZh ? '选用此主题' : 'Use theme')}</button>
        </div>
      </article>
    `;
  }).join('');

  return `
    <div
      class="specimen-lightbox-backdrop theme-gallery-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="${escapeHtml(isZh ? 'GitReceipt 主题画廊' : 'GitReceipt Theme Gallery')}"
      data-action="close-theme-gallery"
    >
      <div class="theme-gallery-panel" data-stop-close="true">
        <div class="theme-gallery-header">
          <div>
            <h2 class="theme-gallery-title">${escapeHtml(isZh ? `主题画廊 · ${String(THEME_SPECIMENS.length)} 套纯矢量主题` : `Theme Gallery · ${String(THEME_SPECIMENS.length)} Static SVG Themes`)}</h2>
            <p class="theme-gallery-sub">${escapeHtml(
              activeUser
                ? isZh
                  ? `正使用 @${activeUser} 的实时数据预览全部主题，选中后自动同步左侧安装命令。`
                  : `Live previewing all themes with @${activeUser}'s data. Picking a theme syncs your install command.`
                : isZh
                  ? '每套主题均自动适配 GitHub 深浅双色与中英文，零外链、纯静态 SVG。'
                  : 'Every theme renders paired light/dark static SVGs with zero external resources.',
            )}</p>
          </div>
          <div class="theme-gallery-actions">
            <button
              type="button"
              class="toolbar-btn"
              data-action="toggle-theme"
            >${icon(state.theme === 'dark' ? 'sun' : 'moon', '', 14)} <span>${escapeHtml(state.theme === 'dark' ? copy.nav.themeLight : copy.nav.themeDark)}</span></button>
            <button
              type="button"
              class="toolbar-btn"
              data-action="close-theme-gallery"
            >${isZh ? '关闭' : 'Close'}</button>
          </div>
        </div>
        <div class="theme-gallery-grid">
          ${cardsHtml}
        </div>
        <div class="theme-gallery-cta">
          <div>
            <p class="theme-gallery-cta-title">${escapeHtml(isZh ? '有更好看的排版或矢量艺术创意？欢迎给 GitReceipt 提主题 PR！' : 'Have a fresh layout or vector art idea? Submit a community theme PR!')}</p>
            <p class="theme-gallery-cta-sub">${escapeHtml(isZh ? '只需新增一个纯函数 SVG 渲染器并署名你的 GitHub ID，通过安全护栏测试即可登上官方主题画廊。' : 'Add one pure SVG renderer module credited with your GitHub handle — automatic safety checks included.')}</p>
          </div>
          <a
            class="btn-primary"
            href="${GITHUB_THEMES_GUIDE_URL}"
            target="_blank"
            rel="noopener noreferrer"
          >${escapeHtml(isZh ? '查看主题投稿指南 →' : 'Read Theme PR Guide →')}</a>
        </div>
      </div>
    </div>
  `;
}

function renderSpecimenLightbox(state: AppState): string {
  const mode = state.specimenZoomMode;
  if (!mode) return '';
  const custom = getActiveCardCustomOptions(state);
  const rendered = state.previewData
    ? renderLivePreviewCards(state.previewData, state.specimenTheme, state.locale, custom)
    : renderLiveThemeSpecimen(state.specimenTheme, state.locale, custom);
  const markup = mode === 'dark' ? rendered.darkSvg : rendered.lightSvg;
  const isZh = state.locale === 'zh-CN';
  const nextMode: ThemeMode = mode === 'dark' ? 'light' : 'dark';
  return `
    <div
      class="specimen-lightbox-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="${escapeHtml(isZh ? `1:1 原尺寸预览 — ${state.specimenTheme}` : `1:1 Full-size preview — ${state.specimenTheme}`)}"
      data-action="close-specimen-zoom"
    >
      <div class="specimen-lightbox-panel is-${mode}" data-stop-close="true">
        <div class="specimen-lightbox-bar">
          <span class="specimen-lightbox-meta">theme: ${escapeHtml(state.specimenTheme)} · 1:1 (780px) · ${mode === 'dark' ? '#0d1117' : '#ffffff'}</span>
          <div class="specimen-lightbox-actions">
            <button
              type="button"
              class="toolbar-btn"
              data-action="open-specimen-zoom"
              data-zoom-mode="${nextMode}"
            >${isZh ? (nextMode === 'dark' ? '切换深色' : '切换浅色') : nextMode === 'dark' ? 'Dark' : 'Light'}</button>
            <button
              type="button"
              class="toolbar-btn"
              data-action="close-specimen-zoom"
            >${isZh ? '关闭' : 'Close'}</button>
          </div>
        </div>
        <div class="specimen-lightbox-stage is-${mode}">
          ${markup}
        </div>
      </div>
    </div>
  `;
}

function renderVerifyWorkbench(state: AppState, copy: UiCopy): string {
  const previewLogin = state.loginInput.trim().replace(/^@/, '') || '<login>';
  const isBusy = state.status === 'loading';

  return `
    <section id="verify-workbench" class="intake-wrap" aria-labelledby="workbench-heading">
      <div class="section-head">
        <h2 id="workbench-heading" class="section-title">${escapeHtml(copy.workbench.title)}</h2>
        <span class="section-meta">${escapeHtml(copy.workbench.meta)}</span>
      </div>

      <div class="intake-grid">
        <div class="intake-pane">
          <h3 class="pane-heading">${icon('search', '', 15)} ${escapeHtml(copy.workbench.loadGithubHeading)}</h3>
          <p class="pane-desc">${copy.workbench.loadGithubDesc}</p>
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
                placeholder="${escapeHtml(copy.workbench.usernamePlaceholder)}"
                autocomplete="username"
                spellcheck="false"
                ${isBusy ? 'disabled' : ''}
              />
            </div>
            <button type="submit" class="btn-primary" ${isBusy ? 'disabled' : ''}>
              ${isBusy ? `${icon('spinner', '', 14)} ${escapeHtml(copy.workbench.loadingBtn)}` : escapeHtml(copy.workbench.verifyBtn)}
            </button>
          </form>
          <p class="lookup-hint">
            https://raw.githubusercontent.com/${escapeHtml(previewLogin)}/${escapeHtml(previewLogin)}/gitreceipt-data/ledger/snapshot-bundle.json
          </p>

          <div class="sample-row">
            <span class="sample-caption">${escapeHtml(copy.workbench.sampleCaption)}</span>
            <button type="button" class="btn-secondary" data-action="load-sample" ${isBusy ? 'disabled' : ''}>
              ${escapeHtml(copy.workbench.sampleBtn)}
            </button>
          </div>
        </div>

        <div class="intake-pane">
          <h3 class="pane-heading">${icon('upload', '', 15)} ${escapeHtml(copy.workbench.offlineHeading)}</h3>
          <p class="pane-desc">${copy.workbench.offlineDesc}</p>
          <div class="dropzone" data-dropzone="intake">
            ${icon('upload', '', 20)}
            <div class="dropzone-title">${escapeHtml(copy.workbench.dropTitle)}</div>
            <div class="dropzone-sub">${escapeHtml(copy.workbench.dropSub)}</div>
            <label class="btn-secondary dropzone-trigger" for="offline-file-input">
              ${escapeHtml(copy.workbench.chooseFileBtn)}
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

function renderProofChainSection(copy: UiCopy): string {
  return `
    <section id="protocol-chain" aria-labelledby="proof-chain-heading">
      <div class="section-head">
        <h2 id="proof-chain-heading" class="section-title">${escapeHtml(copy.proofChain.title)}</h2>
        <span class="section-meta-group">
          <span class="section-meta">${escapeHtml(copy.proofChain.meta)}</span>
          <a class="section-meta-link" href="${PROTOCOL_V02_URL}" target="_blank" rel="noopener noreferrer">${escapeHtml(copy.proofChain.specLinkLabel)}</a>
        </span>
      </div>
      <div class="proof-chain-ledger">
        ${copy.proofChain.layers
          .map(
            (layer) => `
          <article class="proof-layer-cell">
            <span class="proof-layer-num">${escapeHtml(layer.num)}</span>
            <h3 class="proof-layer-name">${escapeHtml(layer.name)}</h3>
            <p class="proof-layer-mech">${escapeHtml(layer.mechanism)}</p>
            <p class="proof-layer-detail">${escapeHtml(layer.detail)}</p>
          </article>
        `,
          )
          .join('')}
      </div>
    </section>
  `;
}

function renderScopeAndComparison(copy: UiCopy): string {
  return `
    <section aria-labelledby="scope-heading">
      <div class="section-head">
        <h2 id="scope-heading" class="section-title">${escapeHtml(copy.scope.title)}</h2>
        <span class="section-meta-group">
          <span class="section-meta">${escapeHtml(copy.scope.meta)}</span>
          <a class="section-meta-link" href="${PROTOCOL_V02_URL}" target="_blank" rel="noopener noreferrer">${escapeHtml(copy.scope.specLinkLabel)}</a>
        </span>
      </div>
      <div class="scope-grid">
        <div class="scope-pane">
          <h3 class="scope-pane-title">${icon('check-circle', '', 15)} ${escapeHtml(copy.scope.provesTitle)}</h3>
          <ul class="scope-list">
            ${copy.scope.provesItems.map((item) => `<li>${item}</li>`).join('')}
          </ul>
        </div>
        <div class="scope-pane">
          <h3 class="scope-pane-title">${icon('info', '', 15)} ${escapeHtml(copy.scope.nonGoalsTitle)}</h3>
          <ul class="scope-list">
            ${copy.scope.nonGoalsItems.map((item) => `<li>${item}</li>`).join('')}
          </ul>
        </div>
      </div>
    </section>
  `;
}

function renderOverview(state: AppState, copy: UiCopy): string {
  const isBusy = state.status === 'loading';
  return `
    <div class="home-stack">
      ${state.error ? renderErrorBanner(state.error, copy, state.errorPreviewLogin) : ''}
      <section id="overview-hero" class="hero-grid${state.previewMode === 'annual' ? ' is-annual' : ''}" aria-labelledby="hero-heading">
        <div class="hero-left">
          <p class="hero-eyebrow">${escapeHtml(copy.hero.eyebrow)}</p>
          <h1 id="hero-heading" class="hero-headline">${escapeHtml(copy.hero.headline)}</h1>
          <p class="hero-sub">${escapeHtml(copy.hero.subheadline)}</p>
          ${renderQuickstartBox(state, copy)}
          <div class="hero-actions">
            <button type="button" class="btn-primary" data-action="scroll-verify" ${isBusy ? 'disabled' : ''}>
              ${escapeHtml(copy.hero.verifySnapshotBtn)}
            </button>
            <button type="button" class="btn-secondary" data-action="load-sample" ${isBusy ? 'disabled' : ''}>
              ${escapeHtml(copy.hero.inspectSampleBtn)}
            </button>
          </div>
        </div>
        ${renderSpecimenColumn(state, copy)}
      </section>

      ${renderVerifyWorkbench(state, copy)}
      ${renderProofChainSection(copy)}
      ${renderScopeAndComparison(copy)}
    </div>
  `;
}

function renderReceiptSlip(state: AppState, copy: UiCopy): string {
  const session = state.session;
  const report = session?.report ?? null;
  const firstRec = report?.records[0] ?? null;
  const grade = report ? report.overallGrade : 'running';
  const gm = gradeMeta(grade, copy);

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

  const anchor = session?.headAnchor ?? firstRec?.dimensions.temporalAnchor;
  const anchorLabel = !anchor
    ? report ? "—" : copy.report.anchorChecking
    : anchor.status === 'confirmed' && anchor.bitcoinBlockHeight
      ? `OTS #${formatInt(anchor.bitcoinBlockHeight)}`
      : anchor.status === 'confirmed_offline' && anchor.bitcoinBlockHeight
        ? `OTS #${formatInt(anchor.bitcoinBlockHeight)} (POW)`
        : anchor.status === 'pending'
          ? copy.report.anchorPending
          : anchor.status === 'invalid' || anchor.status === 'fail'
            ? copy.report.anchorInvalid
            : copy.report.anchorMissing;

  const emptyLedger = report && grade !== 'invalid' && totalRecords === 0;
  const summary = emptyLedger
    ? state.locale === 'zh-CN' ? '签名与空账本已验证' : 'Signature and empty ledger verified'
    : gm.caption;
  const caption = (grade === 'partial' || emptyLedger) && anchor
    ? `${summary} · ${anchorLabel}`
    : summary;
  const anchorClass =
    anchor?.status === 'confirmed'
      ? 'is-ok'
      : anchor?.status === 'invalid' || anchor?.status === 'fail'
        ? 'is-stamp'
        : 'is-muted';

  const receiptVerifiedCount = report
    ? report.records.filter((r) => r.dimensions.originReceipt.status === 'verified').length
    : 0;

  const trustedTime = session?.trustedTime ?? firstRec?.dimensions.cryptographicSignature.trustedTime ?? null;
  const isSingleRecord = state.activeArtifact?.kind === 'single-record';
  const scopeStatement = !report
    ? copy.report.scopePending
    : grade === 'invalid'
      ? copy.report.scopeInvalid
      : emptyLedger
        ? state.locale === 'zh-CN' ? '本份快照中没有可展示的 PR。' : 'This snapshot contains no PR records.'
        : isSingleRecord ? copy.report.scopeSingle : copy.report.scopeSnapshot;

  const codePrefix = headDigest ? headDigest.slice(0, 8) : login;
  const barcodeCode = `${formatSnapshotCode(codePrefix)} · HEAD-${String(headSeq ?? 0).padStart(3, '0')}`;
  const translatedWarnings = report ? deduplicateWarnings(report.warnings, state.locale) : [];
  const isPurePendingPartial =
    grade === 'partial' &&
    anchor?.status === 'pending' &&
    translatedWarnings.every((w) => w.severity === 'info');
  const stampIconName = isPurePendingPartial ? 'clock' : gm.iconName;
  const stampClassName = isPurePendingPartial ? 'grade-pending' : gm.className;

  return `
    <aside class="receipt-column" aria-label="${escapeHtml(copy.report.slipSubhead)}">
      <div class="receipt-slip">
        ${renderSawtoothEdgeSvg('top')}
        <div class="receipt-body">
          <div class="receipt-masthead">
            <p class="receipt-wordmark">GITRECEIPT</p>
            <p class="receipt-subhead">${escapeHtml(copy.report.slipSubhead)}</p>
          </div>

          <div class="receipt-stamp-wrap" aria-live="polite">
            <div class="receipt-stamp ${stampClassName}">
              ${icon(stampIconName, '', 14)}
              <span>${escapeHtml(gm.label)}</span>
            </div>
            <p class="receipt-stamp-caption">${escapeHtml(caption)}</p>
          </div>

          <dl class="receipt-meta-list">
            <div class="receipt-row">
              <dt>${escapeHtml(copy.report.metaContributor)}</dt>
              <dd>@${escapeHtml(login)}${session?.contributorUserId ? ` <span class="is-muted">#${session.contributorUserId}</span>` : ''}</dd>
            </div>
            <div class="receipt-row">
              <dt>${escapeHtml(copy.report.metaArtifact)}</dt>
              <dd class="is-muted">${escapeHtml(isSingleRecord ? copy.report.artifactSingle : copy.report.artifactSnapshot)}</dd>
            </div>
            <div class="receipt-row">
              <dt>${escapeHtml(copy.report.metaHeadSeq)}</dt>
              <dd>${headSeq !== null ? `#${headSeq}` : '—'}${headDigest ? ` · ${escapeHtml(headDigest.slice(0, 8))}` : ''}</dd>
            </div>
            <div class="receipt-row">
              <dt>${escapeHtml(copy.report.metaTrustedTime)}</dt>
              <dd>${escapeHtml(formatIsoDate(trustedTime))}</dd>
            </div>
            <div class="receipt-row">
              <dt>${escapeHtml(copy.report.metaBtcAnchor)}</dt>
              <dd class="${anchorClass}">${escapeHtml(anchorLabel)}</dd>
            </div>
            <div class="receipt-row">
              <dt>${escapeHtml(copy.report.metaWebFlow)}</dt>
              <dd class="${receiptVerifiedCount > 0 ? 'is-ok' : 'is-muted'}">${report ? escapeHtml(copy.report.webFlowVerifiedFmt(receiptVerifiedCount, totalRecords)) : '…'}</dd>
            </div>
            <div class="receipt-row">
              <dt>${escapeHtml(copy.report.metaCheckMode)}</dt>
              <dd class="is-muted">${escapeHtml(state.offline ? copy.report.modeOffline : copy.report.modeOnline)}</dd>
            </div>
          </dl>

          <div class="receipt-totals">
            <div class="receipt-total-main">
              <span>${escapeHtml(copy.report.verifiedRecordsTotal)}</span>
              <span>${formatPadded(verifiedRecords)} / ${formatPadded(totalRecords)}</span>
            </div>
          </div>

          <div class="receipt-scope-box">
            <span class="receipt-scope-label">${escapeHtml(copy.report.claimScopeLabel)}</span>
            ${escapeHtml(scopeStatement)}
          </div>

          <div class="receipt-barcode-wrap">
            <p class="receipt-barcode-caption">${escapeHtml(copy.report.barcodeCaption)}</p>
            ${renderBarcodeSvg(codePrefix)}
            <p class="receipt-barcode-code">${escapeHtml(barcodeCode)}</p>
          </div>
        </div>
        ${renderSawtoothEdgeSvg('bottom')}
      </div>

      ${
        state.activeArtifact?.isSample
          ? `<div class="sample-banner">
              <strong>${escapeHtml(copy.report.sampleBannerTitle)}</strong> ${escapeHtml(copy.report.sampleBannerBody)}
            </div>`
          : ''
      }

      <div class="receipt-actions">
        <button type="button" class="btn-secondary" data-action="go-home">
          ${icon('reset', '', 13)} ${escapeHtml(copy.report.verifyAnotherBtn)}
        </button>
        ${
          report && !session?.artifact.isSample
            ? `<button type="button" class="btn-secondary" data-action="download-report">
                ${icon('download', '', 13)} ${escapeHtml(copy.report.downloadReportBtn)}
              </button>`
            : ''
        }
        ${
          state.activeArtifact?.kind === 'snapshot' && state.activeArtifact.login && !state.activeArtifact.isSample
            ? `<button type="button" class="btn-secondary" data-action="copy-share-url">
                ${icon(state.copiedKey === 'share-url' ? 'check' : 'copy', '', 13)}
                ${escapeHtml(state.copiedKey === 'share-url' ? copy.hero.copiedLabel : copy.report.shareLinkBtn)}
              </button>`
            : ''
        }
      </div>
    </aside>
  `;
}

const STEP_DETAIL_LABEL_ZH: Readonly<Record<string, string>> = {
  'Collector policy status': '采集器策略状态',
  'Workflow signer URI': '工作流签名 URI',
  'Workflow commit SHA': '工作流提交 SHA',
  'Runner environment': '运行器环境',
  'OIDC issuer': 'OIDC 签发者',
  'Owner ↔ contributor': '仓库归属 ↔ 贡献者',
  'Signature status': '签名状态',
  Algorithms: '签名算法',
  'Trusted time source': '可信时间来源',
  'Trusted time': '可信签名时间',
  'Rekor log index': 'Rekor 日志索引',
  'Bundled trusted root': '内置信任根',
  'Head status': '账本头状态',
  'Head sequence': '账本头序号',
  'Head digest': '账本头摘要',
  'Records Merkle root': '记录 Merkle 根',
  'Verified records': '已验证记录数',
  'Anchor status': '锚定状态',
  'Bitcoin block height': '比特币区块高度',
  'Block timestamp': '区块时间戳',
  'Block hash (mempool.space)': '区块哈希 (mempool.space)',
  'Cross-check (blockstream.info)': '交叉核验 (blockstream.info)',
  'Confirmed explorers': '已确认区块浏览器',
  'Pending OTS calendars': '待确认 OTS 日历',
  'Header source': '区块头来源',
  'Verification mode': '核验模式',
  'Verified receipts': '已验证提交回执',
  'Invalid receipts': '无效提交回执',
  'Bundled keyring': '内置公钥环',
  Policy: '策略说明',
  'Alive repositories': '正常可达仓库',
  'Archived (read-only)': '已归档（只读）',
  'Unavailable (private/removed)': '不可访问（转私有/删除）',
  Interpretation: '状态说明',
};

const STEP_DETAIL_VALUE_ZH: Readonly<Record<string, string>> = {
  'Match verified': '归属匹配已核验',
  'Mismatch or unverified': '不匹配或未核验',
  'not anchored': '尚未出块确认',
  'not extracted': '未提取',
  'Optional; absent receipts never downgrade overall grade': '可选回执；缺失时绝不降低综合验证等级',
  'Unavailable does not assert deletion; private or renamed repos also appear unavailable.':
    '「不可访问」不代表仓库一定被删除；转为私有、改名或 DMCA 屏蔽均会显示为不可访问。',
};

function localizeStepDetailRow(
  row: { readonly label: string; readonly value: string; readonly mono?: boolean; readonly href?: string },
  locale: AppState['locale'],
): { readonly label: string; readonly value: string; readonly mono?: boolean; readonly href?: string } {
  if (locale !== 'zh-CN') return row;
  return {
    ...row,
    label: STEP_DETAIL_LABEL_ZH[row.label] ?? row.label,
    value: STEP_DETAIL_VALUE_ZH[row.value] ?? row.value,
  };
}

export function isStepsPanelExpanded(state: AppState): boolean {
  if (state.stepsExpanded !== undefined) return state.stepsExpanded;
  if (state.status !== 'ready') return true;
  if (state.expandedSteps.size > 0) return true;
  const steps = state.session?.steps ?? state.liveSteps;
  const hasAttentionStep = steps.some(
    (s) => s.state === 'fail' || s.state === 'warn' || s.state === 'pending',
  );
  if (hasAttentionStep) return true;
  const grade = state.session?.report.overallGrade;
  return grade !== 'verified' && grade !== 'historical_valid';
}

function isCleanlyVerifiedReport(state: AppState): boolean {
  if (state.status !== 'ready' || !state.session) return false;
  const { overallGrade, warnings } = state.session.report;
  if (overallGrade !== 'verified' && overallGrade !== 'historical_valid') {
    return false;
  }
  const translated = deduplicateWarnings(warnings, state.locale);
  return !translated.some((w) => w.severity === 'error' || w.severity === 'warn');
}

function renderStepsBox(state: AppState, copy: UiCopy): string {
  const steps = state.session?.steps ?? state.liveSteps;
  const passCount = steps.filter((s) => s.state === 'pass').length;
  const pendingCount = steps.filter((s) => s.state === 'pending').length;
  const failCount = steps.filter((s) => s.state === 'fail').length;
  const warnCount = steps.filter((s) => s.state === 'warn').length;
  const stepsExpanded = isStepsPanelExpanded(state);
  const canToggle = state.status === 'ready';
  const summaryLabel =
    state.status === 'verifying'
      ? copy.report.stepsRunning
      : failCount > 0
        ? copy.report.stepsFailedFmt(failCount)
        : pendingCount > 0
          ? copy.report.stepsPendingFmt(passCount, pendingCount, steps.length)
          : copy.report.stepsPassedFmt(passCount, steps.length);

  const headerIconName =
    state.status !== 'ready'
      ? 'shield'
      : failCount > 0
        ? 'x-circle'
        : warnCount > 0
          ? 'warn-triangle'
          : pendingCount > 0
            ? 'clock'
            : 'check-circle';
  const headerIconTone =
    state.status !== 'ready'
      ? ''
      : failCount > 0
        ? ' is-fail'
        : warnCount > 0
          ? ' is-warn'
          : pendingCount > 0
            ? ' is-pending'
            : ' is-ok';

  const itemsHtml = stepsExpanded
    ? steps
        .map((step) => {
          const expanded = state.expandedSteps.has(step.id);
          const hasDetails = Boolean(step.details && step.details.length > 0);
          const detailsId = `step-details-${step.id}`;
          const localizedTitle = copy.report.stepTitles[step.id] ?? step.title;
          const localizedSummary = localizeStepSummary(step, state);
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
              <span class="step-title">${escapeHtml(localizedTitle)}</span>
              <span class="step-summary">${escapeHtml(localizedSummary)}</span>
            </span>
            <span class="step-timing">${step.durationMs !== undefined ? `${step.durationMs}ms` : ''}</span>
            <span class="step-chevron">${hasDetails ? icon('chevron-down', '', 15) : ''}</span>
          </button>
          ${
            expanded && hasDetails
              ? `<div id="${detailsId}" class="step-details">
                  <dl class="detail-dl">
                    ${step.details!
                      .map((rawRow) => {
                        const row = localizeStepDetailRow(rawRow, state.locale);
                        return `
                        <dt>${escapeHtml(row.label)}</dt>
                        <dd class="${row.mono ? 'mono' : ''}">
                          ${
                            row.href
                              ? `<a class="detail-link" href="${escapeHtml(row.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(row.value)} ${icon('external', '', 12)}</a>`
                              : escapeHtml(row.value)
                          }
                        </dd>
                      `;
                      })
                      .join('')}
                  </dl>
                </div>`
              : ''
          }
        </li>
      `;
        })
        .join('')
    : '';

  const headerHtml = canToggle
    ? `
      <h2 id="steps-heading" class="gh-box-heading">
        <button
          type="button"
          class="gh-box-header gh-box-header-btn"
          data-action="toggle-steps-panel"
          aria-expanded="${stepsExpanded ? 'true' : 'false'}"
          aria-controls="steps-panel-list"
        >
          <span class="gh-box-title-group">
            <span class="gh-box-header-icon${headerIconTone}">${icon(headerIconName, '', 15)}</span>
            <span class="gh-box-title">${escapeHtml(copy.report.stepsTitle)}</span>
            <span class="counter-pill">${steps.length}</span>
          </span>
          <span class="gh-box-toggle-meta">
            <span class="gh-box-meta mono">${escapeHtml(summaryLabel)}</span>
            <span class="gh-box-toggle-hint">
              <span>${escapeHtml(stepsExpanded ? copy.report.stepsHideDetails : copy.report.stepsShowDetails)}</span>
              <span class="gh-box-chevron">${icon('chevron-down', '', 15)}</span>
            </span>
          </span>
        </button>
      </h2>
    `
    : `
      <div class="gh-box-header">
        <div class="gh-box-title-group">
          ${icon('shield', '', 15)}
          <h2 id="steps-heading" class="gh-box-title">${escapeHtml(copy.report.stepsTitle)}</h2>
          <span class="counter-pill">${steps.length}</span>
        </div>
        <span class="gh-box-meta mono">${escapeHtml(summaryLabel)}</span>
      </div>
    `;

  return `
    <section class="gh-box" aria-labelledby="steps-heading">
      ${headerHtml}
      ${
        stepsExpanded
          ? `<ol id="steps-panel-list" class="steps-list" aria-live="polite">
        ${itemsHtml}
      </ol>`
          : ''
      }
    </section>
  `;
}

function renderWarningsBox(state: AppState, copy: UiCopy): string {
  const report = state.session?.report;
  if (!report || report.warnings.length === 0) return '';

  const translated = deduplicateWarnings(report.warnings, state.locale);
  const hasRealWarning = translated.some((w) => w.severity === 'error' || w.severity === 'warn');
  const onlyPending = translated.every((w) => /^(ANCHOR_PENDING|OTS_PENDING)/.test(w.code));
  const onlyRateLimited = translated.every((w) => w.code === 'ACCOUNT_ID_UNCONFIRMED_RATE_LIMIT');
  const headerIcon = hasRealWarning
    ? 'warn-triangle'
    : onlyPending
      ? 'clock'
      : onlyRateLimited
        ? 'help-circle'
        : 'info';

  const boxTitle = hasRealWarning ? copy.report.warningsTitle : copy.report.notesTitle;

  return `
    <section class="gh-box" aria-labelledby="warnings-heading">
      <div class="gh-box-header">
        <div class="gh-box-title-group">
          ${icon(headerIcon, '', 15)}
          <h2 id="warnings-heading" class="gh-box-title">${escapeHtml(boxTitle)}</h2>
          <span class="counter-pill">${translated.length}</span>
        </div>
        ${copy.report.warningsMeta ? `<span class="gh-box-meta">${escapeHtml(copy.report.warningsMeta)}</span>` : ''}
      </div>
      <ul class="warning-list">
        ${translated
          .map((w) => {
            const ic =
              w.severity === 'error'
                ? 'x-circle'
                : w.severity === 'warn'
                  ? 'warn-triangle'
                  : /^(ANCHOR_PENDING|OTS_PENDING)/.test(w.code)
                    ? 'clock'
                    : w.code === 'ACCOUNT_ID_UNCONFIRMED_RATE_LIMIT'
                      ? 'help-circle'
                      : 'info';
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

function renderMerkleTraceHtml(
  trace: RecordMerkleTrace | null,
  invalid: boolean,
  copiedKey: string | null,
  copy: UiCopy,
): string {
  if (!trace) {
    return `<div class="merkle-box">${escapeHtml(copy.report.merkleUnavailable)}</div>`;
  }

  const verdict = !trace.verified
    ? copy.report.merkleFail
    : invalid ? copy.report.merkleMatchOnly : copy.report.merkleOk;
  const passed = trace.verified && !invalid;
  const copyBtn = (key: string, value: string): string => `
    <button type="button" class="copy-btn" data-action="copy-text" data-copy-key="${escapeHtml(key)}" data-copy-value="${escapeHtml(value)}" aria-label="${escapeHtml(copy.hero.copyLabel)}">
      ${icon(copiedKey === key ? 'check' : 'copy', '', 11)}
      <span>${escapeHtml(copiedKey === key ? copy.hero.copiedLabel : copy.hero.copyLabel)}</span>
    </button>
  `;

  return `
    <div class="merkle-box">
      <div class="merkle-node">
        <span class="merkle-role">${escapeHtml(copy.report.merkleLeafRole(trace.leafIndex, trace.treeSize))}</span>
        <span class="merkle-hash">${escapeHtml(trace.leafDigest)}</span>
        ${copyBtn(`leaf-${trace.recordId}`, trace.leafDigest)}
      </div>
      ${
        trace.steps.length === 0
          ? `<div class="merkle-node">
              <span class="merkle-role">${escapeHtml(copy.report.merkleSingleLeafRole)}</span>
              <span class="merkle-hash">${escapeHtml(copy.report.merkleSingleLeafDesc)}</span>
              <span class="merkle-side">root</span>
            </div>`
          : trace.steps
              .map(
                (step) => `
                <div class="merkle-node">
                  <span class="merkle-role">${escapeHtml(copy.report.merkleStepRole(step.level))}</span>
                  <span class="merkle-hash">${escapeHtml(step.siblingHash)}</span>
                  <span class="merkle-side">${step.side}</span>
                </div>
              `,
              )
              .join('')
      }
      <div class="merkle-node">
        <span class="merkle-role">${escapeHtml(copy.report.merkleSignedRootRole)}</span>
        <span class="merkle-hash">${escapeHtml(trace.expectedRoot)}</span>
        ${copyBtn(`root-${trace.recordId}`, trace.expectedRoot)}
      </div>
      <div class="merkle-verdict ${passed ? 'is-ok' : 'is-fail'}">
        ${icon(passed ? 'check-circle' : 'x-circle', '', 14)}
        <span>${escapeHtml(verdict)}</span>
      </div>
    </div>
  `;
}

function renderDiffVerifySection(
  state: AppState,
  recordId: string,
  meta: RecordDisplayMeta | undefined,
  copy: UiCopy,
): string {
  const statement = meta?.recordEnvelope?.statement ?? null;
  const diffStatus = statement?.predicate.pullRequest.diffStatus ?? 'unavailable';

  if (diffStatus !== 'hashed' || statement === null) {
    return `
      <div class="drawer-section">
        <h3 class="drawer-section-title">${escapeHtml(copy.report.diffSectionTitle)}</h3>
        <div class="diff-non-hashed-note">${escapeHtml(copy.report.diffNonHashedNote(diffStatus))}</div>
      </div>
    `;
  }

  const check = state.diffChecksByRecordId[recordId];
  const isDragging = state.draggingDiffRecordId === recordId;
  const inputId = `diff-file-input-${recordId}`;

  const algoRows = check
    ? (
        [
          { key: 'sha256', label: 'SHA-256' },
          { key: 'sha384', label: 'SHA-384' },
          { key: 'sha3_256', label: 'SHA3-256' },
        ] as const
      )
        .map(({ key, label }) => {
          const mismatched = check.result.mismatchedAlgorithms.includes(key);
          const computedHash = check.result.computed[key];
          const expectedHash =
            'sha256' in check.result.expected ? check.result.expected[key] : null;
          return `
            <li class="diff-algo-row">
              <span class="diff-algo-name">${label}</span>
              <span class="diff-algo-badge ${mismatched ? 'is-fail' : 'is-ok'}">${escapeHtml(mismatched ? copy.report.diffAlgoMismatch : copy.report.diffAlgoMatch)}</span>
              <div class="diff-algo-hashes">
                <span>${escapeHtml(copy.report.diffComputedLabel)}: ${escapeHtml(computedHash)}</span>
                ${
                  mismatched && expectedHash
                    ? `<span class="diff-algo-expected">${escapeHtml(copy.report.diffExpectedLabel)}: ${escapeHtml(expectedHash)}</span>`
                    : ''
                }
              </div>
            </li>
          `;
        })
        .join('')
    : '';

  return `
    <div class="drawer-section">
      <h3 class="drawer-section-title">${escapeHtml(copy.report.diffSectionTitle)}</h3>
      <div
        class="diff-verify-box ${isDragging ? 'is-dragover' : ''}"
        data-diff-dropzone="${escapeHtml(recordId)}"
      >
        <div class="diff-verify-prompt">
          <p class="diff-verify-hint">${escapeHtml(copy.report.diffDropHint)}</p>
          <label class="btn-secondary" for="${escapeHtml(inputId)}">
            ${icon('upload', '', 13)} ${escapeHtml(copy.report.diffChooseBtn)}
          </label>
          <input
            id="${escapeHtml(inputId)}"
            class="sr-only"
            type="file"
            accept=".diff,.patch,text/plain,text/x-diff,text/x-patch"
            data-input="diff-file"
            data-record-id="${escapeHtml(recordId)}"
          />
        </div>
        ${
          check
            ? `<div class="diff-result-head" aria-live="polite">
                <div>
                  <div class="diff-verdict ${check.result.status === 'match' ? 'is-ok' : 'is-fail'}">
                    ${icon(check.result.status === 'match' ? 'check-circle' : 'x-circle', '', 14)}
                    <span>${escapeHtml(check.result.status === 'match' ? copy.report.diffMatchVerdict : copy.report.diffMismatchVerdict)}</span>
                  </div>
                  <div class="diff-file-meta">${escapeHtml(check.fileName)} · ${formatInt(check.byteLength)} B</div>
                </div>
                <button
                  type="button"
                  class="btn-secondary"
                  data-action="clear-diff-check"
                  data-record-id="${escapeHtml(recordId)}"
                >
                  ${escapeHtml(copy.report.diffClearBtn)}
                </button>
              </div>
              <ul class="diff-algo-list">${algoRows}</ul>`
            : ''
        }
      </div>
    </div>
  `;
}

function renderRecordDrawer(
  state: AppState,
  recReport: VerificationReport,
  copy: UiCopy,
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

  const invalid = session.report.overallGrade === 'invalid' || recReport.overallGrade === 'invalid';
  const showExport = state.status === 'ready' && merkleTrace?.verified && canExportRecord(session, recReport);
  const anchor = recReport.dimensions.temporalAnchor;
  const mempoolUrl = buildMempoolBlockUrl(anchor.bitcoinBlockHash ?? null, anchor.bitcoinBlockHeight);
  const blockstreamUrl = buildBlockstreamBlockUrl(anchor.bitcoinBlockHash ?? null, anchor.bitcoinBlockHeight);
  const receipt = recReport.dimensions.originReceipt;
  const lbl = copy.report.drawerLabels;

  const drawerId = `record-drawer-${recReport.recordId}`;
  return `
    <div id="${escapeHtml(drawerId)}" class="record-drawer">
      <div class="drawer-scope-note">
        <div class="drawer-scope-text">
          ${icon(invalid ? 'warn-triangle' : 'info', '', 14)}
          <span><strong>${escapeHtml(copy.report.drawerScopePrefix)}</strong> ${escapeHtml(invalid ? copy.report.scopeInvalid : copy.report.drawerScopeText)}</span>
        </div>
        ${
          showExport
            ? `<button type="button" class="btn-secondary" data-action="download-proof"
                 data-record-id="${escapeHtml(recReport.recordId)}" title="${escapeHtml(copy.report.downloadProofHint)}">
                 ${icon('download', '', 13)} ${escapeHtml(copy.report.downloadProofBtn)}
                 <span class="sr-only">${escapeHtml(meta ? `${meta.repoFullName} #${meta.prNumber}` : recReport.recordId)}</span>
               </button>
               <span class="proof-export-error" role="alert" hidden>${escapeHtml(copy.report.downloadProofError)}</span>`
            : ''
        }
      </div>

      <div class="drawer-section">
        <h3 class="drawer-section-title">
          <span>${escapeHtml(copy.report.drawerProvenanceTitle)}</span>
          ${
            prUrl
              ? `<a class="detail-link" href="${escapeHtml(prUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(copy.report.openOnGithub)} ${icon('external', '', 12)}</a>`
              : ''
          }
        </h3>
        <dl class="detail-dl">
          <dt>${escapeHtml(lbl.recordId)}</dt>
          <dd class="mono">${escapeHtml(recReport.recordId)}</dd>
          <dt>${escapeHtml(lbl.captureMode)}</dt>
          <dd class="mono">${escapeHtml(recReport.evidenceAge.captureMode)}</dd>
          <dt>${escapeHtml(lbl.prMergedAt)}</dt>
          <dd class="mono">${escapeHtml(formatIsoDateTime(recReport.evidenceAge.prMergedAt))}</dd>
          <dt>${escapeHtml(lbl.capturedAt)}</dt>
          <dd class="mono">${escapeHtml(formatIsoDateTime(recReport.evidenceAge.capturedAt))}</dd>
          <dt>${escapeHtml(lbl.anchoredAt)}</dt>
          <dd class="mono">
            ${
              recReport.evidenceAge.anchoredAt
                ? `${escapeHtml(formatIsoDateTime(recReport.evidenceAge.anchoredAt))}${
                    recReport.evidenceAge.mergedToAnchorGapDays !== null
                      ? ` (${escapeHtml(lbl.daysAfterMerge(recReport.evidenceAge.mergedToAnchorGapDays))})`
                      : ''
                  }`
                : escapeHtml(lbl.notAnchored)
            }
          </dd>
          ${
            anchor.bitcoinBlockHeight !== null
              ? `<dt>${escapeHtml(lbl.bitcoinBlock)}</dt>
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
          <dt>${escapeHtml(lbl.mergeCommitSha)}</dt>
          <dd class="mono">${escapeHtml(meta?.mergeCommitSha ?? 'none')}</dd>
          <dt>${escapeHtml(lbl.webFlowGpg)}</dt>
          <dd class="mono">
            ${
              receipt.status === 'verified'
                ? escapeHtml(lbl.webFlowVerified(shortHex(receipt.keyFingerprint ?? null, 10, 8)))
                : receipt.status === 'absent'
                  ? escapeHtml(lbl.webFlowAbsent)
                  : escapeHtml(lbl.webFlowInvalid(receipt.reason ?? 'verification failed'))
            }
          </dd>
          <dt>${escapeHtml(lbl.upstreamState)}</dt>
          <dd class="mono">
            ${escapeHtml(
              recReport.dimensions.upstreamStatus.status === 'gone'
                ? lbl.upstreamUnavailableNote
                : recReport.dimensions.upstreamStatus.status,
            )}
            ${
              recReport.dimensions.upstreamStatus.checkedAt
                ? ` · ${escapeHtml(lbl.checkedPrefix)} ${escapeHtml(formatIsoDate(recReport.dimensions.upstreamStatus.checkedAt))}`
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
        <h3 class="drawer-section-title">${escapeHtml(copy.report.merkleTitle)}</h3>
        ${renderMerkleTraceHtml(merkleTrace, invalid, state.copiedKey, copy)}
      </div>

      ${renderDiffVerifySection(state, recReport.recordId, meta, copy)}
    </div>
  `;
}

function renderRecordsBox(state: AppState, copy: UiCopy): string {
  const session = state.session;
  if (!session) return '';

  const allRecords = session.report.records;
  const facets = extractRecordFilterOptions(allRecords, session.recordMetaById);
  const showFilterBar = allRecords.length > 1;
  const receiptCount = allRecords.filter((r) => r.dimensions.originReceipt.status === 'verified').length;
  const archivedCount = allRecords.filter((r) => r.dimensions.upstreamStatus.status === 'archived').length;
  const goneCount = allRecords.filter((r) => r.dimensions.upstreamStatus.status === 'gone').length;

  return `
    <section class="gh-box" aria-labelledby="records-heading">
      <div class="gh-box-header">
        <div class="gh-box-title-group">
          ${icon('merge', 'record-merge-icon', 16)}
          <h2 id="records-heading" class="gh-box-title">${escapeHtml(copy.report.recordsTitle)}</h2>
          <span class="counter-pill">${allRecords.length}</span>
        </div>
        <span class="gh-box-meta">${escapeHtml(copy.report.recordsMeta)}</span>
      </div>

      ${
        showFilterBar
          ? `<div class="records-toolbar">
              <div class="records-search-wrap">
                <span class="records-search-icon">${icon('search', '', 13)}</span>
                <label class="sr-only" for="records-search-input">${escapeHtml(copy.report.searchPlaceholder)}</label>
                <input
                  id="records-search-input"
                  class="records-search"
                  type="search"
                  value="${escapeHtml(state.recordQuery)}"
                  placeholder="${escapeHtml(copy.report.searchPlaceholder)}"
                  data-input="record-search"
                />
              </div>
              <div class="records-facets">
                <label class="sr-only" for="records-year-select">${escapeHtml(copy.report.yearFilterAria)}</label>
                <select
                  id="records-year-select"
                  class="records-select"
                  data-select="record-year"
                  aria-label="${escapeHtml(copy.report.yearFilterAria)}"
                >
                  <option value="">${escapeHtml(copy.report.allYears)}</option>
                  ${facets.years
                    .map(
                      (year) =>
                        `<option value="${escapeHtml(year)}"${state.recordYearFilter === year ? ' selected' : ''}>${escapeHtml(year)}</option>`,
                    )
                    .join('')}
                </select>
                <label class="sr-only" for="records-lang-select">${escapeHtml(copy.report.languageFilterAria)}</label>
                <select
                  id="records-lang-select"
                  class="records-select"
                  data-select="record-language"
                  aria-label="${escapeHtml(copy.report.languageFilterAria)}"
                >
                  <option value="">${escapeHtml(copy.report.allLanguages)}</option>
                  ${facets.languages
                    .map(
                      (lang) =>
                        `<option value="${escapeHtml(lang)}"${state.recordLanguageFilter === lang ? ' selected' : ''}>${escapeHtml(lang)}</option>`,
                    )
                    .join('')}
                </select>
              </div>
              <div class="filter-group" role="group" aria-label="Filter records by status">
                <button type="button" class="filter-chip" data-action="set-record-filter" data-filter="all" aria-pressed="${state.recordFilter === 'all'}">
                  ${escapeHtml(copy.report.filterAll(allRecords.length))}
                </button>
                <button type="button" class="filter-chip" data-action="set-record-filter" data-filter="receipt" aria-pressed="${state.recordFilter === 'receipt'}">
                  ${escapeHtml(copy.report.filterReceipt(receiptCount))}
                </button>
                ${
                  archivedCount > 0
                    ? `<button type="button" class="filter-chip" data-action="set-record-filter" data-filter="archived" aria-pressed="${state.recordFilter === 'archived'}">
                        ${escapeHtml(copy.report.filterArchived(archivedCount))}
                      </button>`
                    : ''
                }
                ${
                  goneCount > 0
                    ? `<button type="button" class="filter-chip" data-action="set-record-filter" data-filter="gone" aria-pressed="${state.recordFilter === 'gone'}">
                        ${escapeHtml(copy.report.filterGone(goneCount))}
                      </button>`
                    : ''
                }
              </div>
            </div>`
          : ''
      }

      <div id="record-results">${renderRecordResults(state)}</div>
    </section>
  `;
}

export const RECORD_PAGE_SIZE = 50;

export function renderRecordResults(state: AppState): string {
  const session = state.session;
  if (!session) return '';
  const copy = getCopy(state.locale);
  const limit = state.recordLimit ?? RECORD_PAGE_SIZE;
  const filtered = filterVerificationRecords({
    records: session.report.records,
    recordMetaById: session.recordMetaById,
    query: state.recordQuery,
    statusFilter: state.recordFilter,
    yearFilter: state.recordYearFilter,
    languageFilter: state.recordLanguageFilter,
  });
  return `
      ${
        filtered.length === 0
          ? `<div class="empty-filter">${escapeHtml(copy.report.emptyFilter)}</div>`
          : `<ul class="record-list">
              ${filtered.slice(0, limit)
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
                            <span>${escapeHtml(copy.report.mergedPrefix)} ${escapeHtml(formatIsoDate(rec.evidenceAge.prMergedAt))}</span>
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
                                ? `<span class="tag-inline is-ok">${escapeHtml(copy.report.tagGpgOk)}</span>`
                                : receiptSt === 'invalid' || receiptSt === 'fail'
                                  ? `<span class="tag-inline is-fail">${escapeHtml(copy.report.tagGpgInvalid)}</span>`
                                  : ''
                            }
                            ${upstream === 'archived' ? `<span class="tag-inline">${escapeHtml(copy.report.tagArchived)}</span>` : ''}
                            ${upstream === 'gone' ? `<span class="tag-inline">${escapeHtml(copy.report.tagUnavailable)}</span>` : ''}
                          </span>
                        </span>
                        <span class="record-chevron">${icon('chevron-down', '', 15)}</span>
                      </button>
                      ${expanded ? renderRecordDrawer(state, rec, copy) : ''}
                    </li>
                  `;
                })
                .join('')}
            </ul>`
      }
      ${filtered.length > limit ? `<button class="btn-secondary more-records" type="button" data-action="more-records">
        ${state.locale === 'zh-CN' ? '加载更多' : 'Show more'} · ${limit} / ${filtered.length}
      </button>` : ''}
  `;
}

function renderWorkspace(state: AppState, copy: UiCopy): string {
  const cleanVerified = isCleanlyVerifiedReport(state);
  const warningsBox = renderWarningsBox(state, copy);
  const recordsBox = renderRecordsBox(state, copy);

  return `
    ${state.error ? renderErrorBanner(state.error, copy, state.errorPreviewLogin) : ''}
    <div class="workspace">
      ${renderReceiptSlip(state, copy)}
      <div class="inspection-column">
        ${renderStepsBox(state, copy)}
        ${cleanVerified ? `${recordsBox}${warningsBox}` : `${warningsBox}${recordsBox}`}
      </div>
    </div>
  `;
}

export function renderApp(state: AppState): string {
  const copy = getCopy(state.locale);
  return `
    ${renderMasthead(state, copy)}
    <main id="main-content" class="page-shell">
      ${isReportView(state) ? renderWorkspace(state, copy) : renderOverview(state, copy)}
    </main>
    <footer class="page-footer">
      <div class="footer-links">
        <span>${escapeHtml(copy.footer.summary)}</span>
        <a href="${GITHUB_REPO_URL}" target="_blank" rel="noopener noreferrer">GitHub</a>
        <a class="mono" href="./llms.txt">llms.txt</a>
        <a class="mono" href="${PROTOCOL_V02_URL}" target="_blank" rel="noopener noreferrer">protocol-v0.2.md</a>
      </div>
      <span class="mono">${escapeHtml(state.session?.engineMode === 'mock-local' ? copy.footer.engineDemo : copy.footer.engineReal)}</span>
    </footer>
    ${renderSpecimenLightbox(state)}
    ${renderThemeGalleryModal(state, copy)}
    ${
      state.isDraggingFile
        ? `<div class="drag-overlay" role="dialog" aria-modal="true" aria-label="${escapeHtml(copy.workbench.dragOverlayTitle)}">
            <div class="drag-overlay-panel">
              ${icon('upload', '', 24)}
              <p class="drag-overlay-title">${escapeHtml(copy.workbench.dragOverlayTitle)}</p>
              <p class="drag-overlay-sub">${escapeHtml(copy.workbench.dragOverlaySub)}</p>
            </div>
          </div>`
        : ''
    }
  `;
}
