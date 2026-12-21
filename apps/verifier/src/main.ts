import './styles/tokens.css';
import './styles/app.css';

import type { ThemeName } from '@gitreceipt/protocol';

import {
  ANNUAL_RECEIPT_YEAR,
  fetchAnnualReceipt,
  getSampleAnnualReceipt,
  normalizeAnnualYear,
  renderAnnualReceiptSvg,
} from './lib/annual-receipt.js';
import { checkLocalDiffBytes } from './lib/diff-verify.js';
import {
  parseUrlPreviewParam,
  parseUrlUserParam,
  parseUrlWrappedYear,
} from './lib/format.js';
import {
  getCopy,
  LANG_STORAGE_KEY,
  resolveInitialLocale,
  type Locale,
} from './lib/i18n.js';
import {
  fetchLivePreview,
  formatLivePreviewError,
  renderLivePreviewCards,
  renderSvgToPngBlob,
} from './lib/live-preview.js';
import { ArtifactLoadError, fetchGitHubSnapshot, parseArtifactJson } from './lib/loader.js';
import { buildRecordExport } from './lib/record-export.js';
import { buildSampleSnapshotArtifact } from './lib/sample-snapshot.js';
import { THEME_SPECIMENS } from './lib/specimen.js';
import { VerifierWorkerClient } from './lib/worker-client.js';
import type { LoadedArtifact, StepId } from './types/verifier-contract.js';
import {
  getActiveCardCustomOptions,
  INITIAL_STEPS,
  isStepsPanelExpanded,
  RECORD_PAGE_SIZE,
  renderApp,
  renderRecordResults,
  type AppState,
  type PreviewMode,
  type QuickstartTrack,
  type RecordFilterMode,
  type ThemeMode,
} from './ui/render.js';

const THEME_STORAGE_KEY = 'gitreceipt-verifier-theme';
const OFFLINE_STORAGE_KEY = 'gitreceipt-verifier-offline';

function getSystemTheme(): ThemeMode {
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light';
}

function readInitialTheme(): ThemeMode {
  const attr = document.documentElement.getAttribute('data-theme');
  if (attr === 'dark' || attr === 'light') return attr;
  return getSystemTheme();
}

function readInitialOffline(): boolean {
  try {
    return localStorage.getItem(OFFLINE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function readInitialLocale(): Locale {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(LANG_STORAGE_KEY);
  } catch {
    stored = null;
  }
  return resolveInitialLocale({
    search: window.location.search,
    stored,
    navigatorLanguage: navigator.language,
  });
}

function syncDocumentLocale(locale: Locale): void {
  const copy = getCopy(locale);
  document.documentElement.lang = locale;
  document.title = copy.pageTitle;
  const skip = document.querySelector('.skip-link');
  if (skip) {
    skip.textContent = copy.skipToContent;
  }
}

function readUrlUserParam(): string | null {
  return parseUrlUserParam(window.location.search);
}

function readUrlPreviewParam(): string | null {
  return parseUrlPreviewParam(window.location.search);
}

function readUrlWrappedYear(): number | null {
  return parseUrlWrappedYear(window.location.search, ANNUAL_RECEIPT_YEAR);
}

function updateUrlParam(key: string, value: string | null): void {
  try {
    const url = new URL(window.location.href);
    if (value) {
      url.searchParams.set(key, value);
    } else {
      url.searchParams.delete(key);
    }
    window.history.replaceState({}, '', url.toString());
  } catch {
    // Ignore history restrictions in sandboxed origins
  }
}

const appRoot = document.getElementById('app');
if (!appRoot) {
  throw new Error('Missing #app root element');
}

const workerClient = new VerifierWorkerClient();
let copyResetTimer: number | null = null;
let dragDepth = 0;

const initialLocale = readInitialLocale();
syncDocumentLocale(initialLocale);

const initialWrappedYear = readUrlWrappedYear();

let state: AppState = {
  locale: initialLocale,
  theme: readInitialTheme(),
  offline: readInitialOffline(),
  activeTrack: 'agent',
  specimenTheme: 'receipt',
  previewMode: initialWrappedYear !== null ? 'annual' : 'external',
  annualYear: initialWrappedYear ?? ANNUAL_RECEIPT_YEAR,
  previewLoginInput: readUrlPreviewParam() ?? '',
  previewLoading: false,
  previewError: null,
  previewData: null,
  annualLoading: false,
  annualError: null,
  annualData: null,
  loginInput: readUrlUserParam() ?? '',
  status: 'idle',
  loadingMessage: '',
  error: null,
  errorPreviewLogin: null,
  activeArtifact: null,
  liveSteps: INITIAL_STEPS,
  session: null,
  stepsExpanded: undefined,
  expandedSteps: new Set<StepId>(),
  expandedRecords: new Set<string>(),
  recordQuery: '',
  recordFilter: 'all',
  recordYearFilter: '',
  recordLanguageFilter: '',
  diffChecksByRecordId: {},
  draggingDiffRecordId: null,
  copiedKey: null,
  isDraggingFile: false,
};

function setState(patch: Partial<AppState>, preserveFocusId?: string): void {
  const activeEl = preserveFocusId ? document.getElementById(preserveFocusId) : null;
  const selStart = activeEl instanceof HTMLInputElement ? activeEl.selectionStart : null;
  const selEnd = activeEl instanceof HTMLInputElement ? activeEl.selectionEnd : null;

  state = { ...state, ...patch };
  appRoot!.innerHTML = renderApp(state);

  if (preserveFocusId) {
    const nextEl = document.getElementById(preserveFocusId);
    if (nextEl instanceof HTMLElement) {
      nextEl.focus();
      if (nextEl instanceof HTMLInputElement && selStart !== null && selEnd !== null) {
        nextEl.setSelectionRange(selStart, selEnd);
      }
    }
  }
}

let activeRequest: AbortController | null = null;
let previewRequest: AbortController | null = null;
let annualRequest: AbortController | null = null;
const diffRequests = new Map<string, symbol>();

function beginRequest(): AbortSignal {
  activeRequest?.abort();
  activeRequest = new AbortController();
  diffRequests.clear();
  return activeRequest.signal;
}

function beginPreviewRequest(): AbortSignal {
  previewRequest?.abort();
  previewRequest = new AbortController();
  return previewRequest.signal;
}

function beginAnnualRequest(): AbortSignal {
  annualRequest?.abort();
  annualRequest = new AbortController();
  return annualRequest.signal;
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.replace(/[^a-zA-Z0-9_.-]/g, '-');
  try {
    document.body.appendChild(a);
    a.click();
  } finally {
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

async function loadLivePreview(rawLogin: string): Promise<void> {
  const signal = beginPreviewRequest();
  const login = rawLogin.trim().replace(/^@/, '');
  if (!login) {
    setState({
      previewError:
        state.locale === 'zh-CN'
          ? '请输入要预览的 GitHub 用户名。'
          : 'Enter a GitHub username to preview.',
    });
    return;
  }

  setState({
    previewLoginInput: login,
    previewLoading: true,
    previewError: null,
  });

  try {
    const data = await fetchLivePreview(login, fetch, signal);
    if (signal.aborted) return;
    updateUrlParam('preview', data.login);
    const isDifferentUser =
      state.previewData === null ||
      state.previewData === undefined ||
      state.previewData.login.toLowerCase() !== data.login.toLowerCase();
    setState({
      previewLoginInput: data.login,
      previewLoading: false,
      previewError: null,
      previewData: data,
      ...(isDifferentUser
        ? {
            specimenPinnedPrs: [],
            specimenOrgs: [],
            specimenLanguages: [],
            specimenYear: null,
          }
        : {}),
    });
  } catch (err) {
    if (signal.aborted) return;
    setState({
      previewLoading: false,
      previewError: formatLivePreviewError(err, state.locale),
    });
  }
}

async function downloadPreviewCard(format: 'png' | 'svg'): Promise<void> {
  const preview = state.previewData;
  if (!preview) return;
  const rendered = renderLivePreviewCards(
    preview,
    state.specimenTheme,
    state.locale,
    getActiveCardCustomOptions(state),
  );
  const svgMarkup = state.theme === 'dark' ? rendered.darkSvg : rendered.lightSvg;
  const baseName = `gitreceipt-preview-${preview.login}-${state.specimenTheme}-${state.theme}`;

  if (format === 'svg') {
    downloadBlob(new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' }), `${baseName}.svg`);
    return;
  }

  try {
    const pngBlob = await renderSvgToPngBlob(svgMarkup, state.theme);
    downloadBlob(pngBlob, `${baseName}.png`);
  } catch {
    setState({
      previewError:
        state.locale === 'zh-CN'
          ? '当前浏览器不支持 PNG 导出，请改用「下载 SVG」。'
          : 'PNG export failed in this browser. Try downloading the SVG instead.',
    });
  }
}

async function loadAnnualReceipt(rawLogin: string, targetYear?: number): Promise<void> {
  const signal = beginAnnualRequest();
  const year = normalizeAnnualYear(targetYear ?? state.annualYear ?? ANNUAL_RECEIPT_YEAR);
  const login = rawLogin.trim().replace(/^@/, '');
  if (!login) {
    setState({
      previewMode: 'annual',
      annualYear: year,
      annualError:
        state.locale === 'zh-CN'
          ? `请输入要生成 ${String(year)} 年度小票的 GitHub 用户名。`
          : `Enter a GitHub username to print a ${String(year)} receipt.`,
    });
    return;
  }

  setState({
    previewMode: 'annual',
    annualYear: year,
    specimenZoomMode: null,
    previewLoginInput: login,
    annualLoading: true,
    annualError: null,
  });

  try {
    const data = await fetchAnnualReceipt(login, { year, fetchFn: fetch, signal });
    if (signal.aborted) return;
    updateUrlParam('wrapped', String(year));
    updateUrlParam('preview', data.login);
    setState({
      previewMode: 'annual',
      annualYear: year,
      previewLoginInput: data.login,
      annualLoading: false,
      annualError: null,
      annualData: data,
    });
  } catch (err) {
    if (signal.aborted) return;
    setState({
      annualLoading: false,
      annualError: formatLivePreviewError(err, state.locale),
    });
  }
}

async function downloadAnnualCard(format: 'png' | 'svg'): Promise<void> {
  const year = normalizeAnnualYear(state.annualYear ?? ANNUAL_RECEIPT_YEAR);
  const annual =
    state.annualData && state.annualData.year === year
      ? state.annualData
      : getSampleAnnualReceipt(year);
  const svgMarkup = renderAnnualReceiptSvg(annual, state.theme, state.locale);
  const baseName = `gitreceipt-${annual.year}-${annual.login}-${state.theme}`;

  if (format === 'svg') {
    downloadBlob(new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' }), `${baseName}.svg`);
    return;
  }

  try {
    const pngBlob = await renderSvgToPngBlob(svgMarkup, state.theme);
    downloadBlob(pngBlob, `${baseName}.png`);
  } catch {
    setState({
      annualError:
        state.locale === 'zh-CN'
          ? '当前浏览器不支持 PNG 导出，请改用「下载 SVG」。'
          : 'PNG export failed in this browser. Try downloading the SVG instead.',
    });
  }
}

function buildAnnualShareUrl(login: string, year: number): string {
  const url = new URL(window.location.href);
  url.searchParams.delete('u');
  url.searchParams.set('wrapped', String(normalizeAnnualYear(year)));
  url.searchParams.set('preview', login);
  url.searchParams.set('lang', state.locale === 'zh-CN' ? 'zh' : 'en');
  return url.toString();
}

async function verifyArtifact(artifact: LoadedArtifact, signal = beginRequest()): Promise<void> {
  if (signal.aborted) return;
  const initialExpandedRecords = new Set<string>();
  if (artifact.kind === 'single-record') {
    initialExpandedRecords.add(artifact.raw.record.recordId);
  }

  setState({
    status: 'verifying',
    error: null,
    errorPreviewLogin: null,
    activeArtifact: artifact,
    liveSteps: INITIAL_STEPS.map((s) => ({ ...s })),
    session: null,
    stepsExpanded: undefined,
    expandedSteps: new Set<StepId>(),
    expandedRecords: initialExpandedRecords,
    recordQuery: '',
    recordLimit: RECORD_PAGE_SIZE,
    recordFilter: 'all',
    recordYearFilter: '',
    recordLanguageFilter: '',
    diffChecksByRecordId: {},
    draggingDiffRecordId: null,
  });
  window.scrollTo(0, 0);

  try {
    const result = await workerClient.verify({
      artifact,
      signal,
      offline: state.offline,
      onStep: (step) => {
        if (signal.aborted) return;
        const nextSteps = state.liveSteps.map((existing) =>
          existing.id === step.id ? step : existing,
        );
        setState({ liveSteps: nextSteps });
      },
    });

    if (signal.aborted) return;
    const expandedSteps = new Set<StepId>();
    for (const s of result.steps) {
      if (s.state === 'fail') expandedSteps.add(s.id);
    }

    setState({
      status: 'ready',
      session: result,
      liveSteps: result.steps,
      stepsExpanded: undefined,
      expandedSteps,
    });
  } catch (err) {
    if (signal.aborted) return;
    setState({
      status: 'idle',
      activeArtifact: null,
      session: null,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

async function loadFromGitHubLogin(rawLogin: string): Promise<void> {
  const signal = beginRequest();
  updateUrlParam('u', null);
  const login = rawLogin.trim().replace(/^@/, '');
  setState({
    loginInput: login,
    status: 'loading',
    session: null,
    activeArtifact: null,
    loadingMessage: `Fetching @${login}'s snapshot…`,
    error: null,
    errorPreviewLogin: null,
  });

  try {
    const artifact = await fetchGitHubSnapshot(login, fetch, signal);
    if (signal.aborted) return;
    updateUrlParam('preview', null);
    updateUrlParam('wrapped', null);
    updateUrlParam('u', login);
    await verifyArtifact(artifact, signal);
  } catch (err) {
    if (signal.aborted) return;
    const offerPreview = err instanceof ArtifactLoadError && err.code === 'NOT_FOUND' ? login : null;
    setState({
      status: state.session ? 'ready' : 'idle',
      error: err instanceof Error ? err.message : String(err),
      errorPreviewLogin: offerPreview,
    });
  }
}

async function loadFromFile(file: File): Promise<void> {
  const signal = beginRequest();
  updateUrlParam('u', null);
  setState({
    status: 'loading',
    session: null,
    activeArtifact: null,
    loadingMessage: `Reading ${file.name}…`,
    error: null,
    isDraggingFile: false,
  });

  try {
    const text = await file.text();
    if (signal.aborted) return;
    const artifact = parseArtifactJson(text, { sourceLabel: file.name });
    await verifyArtifact(artifact, signal);
  } catch (err) {
    if (signal.aborted) return;
    setState({
      status: state.session ? 'ready' : 'idle',
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

function applyTheme(next: ThemeMode, persistOverride = true): void {
  document.documentElement.setAttribute('data-theme', next);
  try {
    if (!persistOverride || next === getSystemTheme()) {
      localStorage.removeItem(THEME_STORAGE_KEY);
    } else {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    }
  } catch {
    // Ignore storage unavailability
  }
  setState({ theme: next });
}

function applyLocale(next: Locale): void {
  try {
    localStorage.setItem(LANG_STORAGE_KEY, next);
  } catch {
    // Ignore storage unavailability
  }
  syncDocumentLocale(next);
  updateUrlParam('lang', next === 'zh-CN' ? 'zh' : 'en');
  setState({ locale: next, copiedKey: null });
}

function toggleOfflineMode(): void {
  const nextOffline = !state.offline;
  try {
    localStorage.setItem(OFFLINE_STORAGE_KEY, nextOffline ? '1' : '0');
  } catch {
    // Ignore storage unavailability
  }
  setState({ offline: nextOffline });
  if (state.activeArtifact) {
    void verifyArtifact(state.activeArtifact);
  }
}

async function copyWithFeedback(key: string, value: string): Promise<void> {
  const request = activeRequest;
  try {
    await navigator.clipboard.writeText(value);
  } catch {
    if (request === activeRequest) {
      setState({ copiedKey: null, error: state.locale === 'zh-CN'
        ? '剪贴板不可用，请手动复制。' : 'Clipboard unavailable. Please copy manually.' });
    }
    return;
  }
  if (request !== activeRequest) return;
  if (copyResetTimer !== null) {
    window.clearTimeout(copyResetTimer);
  }
  setState({ copiedKey: key });
  copyResetTimer = window.setTimeout(() => {
    copyResetTimer = null;
    setState({ copiedKey: null });
  }, 1600);
}

async function checkLocalDiffFile(recordId: string, file: File): Promise<void> {
  const session = state.session;
  if (!session) return;
  const envelope = session.recordMetaById[recordId]?.recordEnvelope ?? null;
  const token = Symbol();
  diffRequests.set(recordId, token);
  const current = () => session === state.session && diffRequests.get(recordId) === token;
  try {
    const buf = await file.arrayBuffer();
    if (!current()) return;
    const entry = await checkLocalDiffBytes(envelope, file.name, new Uint8Array(buf));
    if (!entry || !current()) return;
    setState({
      diffChecksByRecordId: { ...state.diffChecksByRecordId, [recordId]: entry },
      draggingDiffRecordId: null,
    });
  } catch (error) {
    if (current()) setState({ error: String(error) });
  } finally {
    if (current()) diffRequests.delete(recordId);
  }
}

function downloadJson(data: unknown, filename: string): void {
  const blob = new Blob([JSON.stringify(data, null, 2) + '\n'], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.replace(/[^a-zA-Z0-9_.-]/g, '-');
  try {
    document.body.appendChild(a);
    a.click();
  } finally {
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

function downloadRecordProof(button: HTMLElement): void {
  const recordId = button.dataset['recordId'];
  if (!recordId || state.status !== 'ready' || !state.session) return;
  const error = button.parentElement?.querySelector<HTMLElement>('.proof-export-error');
  if (error) error.hidden = true;
  try {
    const proof = buildRecordExport(state.session, recordId);
    const predicate = proof?.record.statement?.predicate;
    if (predicate) {
      const repo = predicate.repository.fullNameAtCapture;
      downloadJson(proof, `gitreceipt-${repo}-pr-${predicate.pullRequest.number}.export.json`);
      return;
    }
  } catch {
    // Keep the report open and surface a local error next to the button.
  }
  if (error) error.hidden = false;
}

function scrollToVerifyWorkbench(): void {
  const section = document.getElementById('verify-workbench');
  section?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const input = document.getElementById('github-login-input');
  if (input instanceof HTMLInputElement) {
    window.setTimeout(() => input.focus({ preventScroll: true }), 260);
  }
}

// Event delegation on #app
appRoot.addEventListener('click', (event) => {
  const target = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-action]');
  if (!target) return;

  const action = target.dataset['action'];
  switch (action) {
    case 'go-home': {
      beginRequest();
      updateUrlParam('u', null);
      setState({
        status: 'idle',
        activeArtifact: null,
        session: null,
        error: null,
        liveSteps: INITIAL_STEPS,
        stepsExpanded: undefined,
      });
      window.scrollTo(0, 0);
      break;
    }
    case 'scroll-verify': {
      event.preventDefault();
      scrollToVerifyWorkbench();
      break;
    }
    case 'jump-agent-spec': {
      setState({ activeTrack: 'agent' }, 'tab-track-agent');
      document.getElementById('quickstart-tabs')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      break;
    }
    case 'set-track': {
      const track = target.dataset['track'] as QuickstartTrack | undefined;
      if (!track || track === state.activeTrack) return;
      setState({ activeTrack: track }, `tab-track-${track}`);
      break;
    }
    case 'toggle-agent-details': {
      event.preventDefault();
      setState({ agentDetailsOpen: !state.agentDetailsOpen });
      break;
    }
    case 'toggle-cli-upgrade-details': {
      event.preventDefault();
      setState({ cliUpgradeDetailsOpen: !state.cliUpgradeDetailsOpen });
      break;
    }
    case 'set-specimen-theme': {
      const themeName = target.dataset['themeName'] as ThemeName | undefined;
      if (!themeName || themeName === state.specimenTheme) return;
      setState({ specimenTheme: themeName, specimenZoomMode: null, copiedKey: null }, `tab-theme-${themeName}`);
      break;
    }
    case 'toggle-specimen-customize': {
      setState({ specimenCustomizeOpen: !state.specimenCustomizeOpen });
      break;
    }
    case 'set-specimen-accent': {
      const accent = target.dataset['accent'] || null;
      setState({ specimenAccent: accent, copiedKey: null });
      break;
    }
    case 'set-specimen-featured': {
      const count = Number(target.dataset['count']);
      if (!Number.isInteger(count) || count < 0 || count > 5) return;
      setState({
        specimenFeaturedPrs: count,
        ...(count === 0 ? { specimenPinnedPrs: [], specimenWithFeaturedLinks: false } : {}),
        copiedKey: null,
      });
      break;
    }
    case 'set-specimen-year': {
      const raw = target.dataset['year'];
      const parsed = raw ? Number(raw) : null;
      setState({ specimenYear: parsed && Number.isInteger(parsed) ? parsed : null, copiedKey: null });
      break;
    }
    case 'toggle-specimen-lang': {
      const lang = target.dataset['lang'];
      if (!lang) return;
      const existing = state.specimenLanguages ?? [];
      const exists = existing.some((l) => l.toLowerCase() === lang.toLowerCase());
      const next = exists
        ? existing.filter((l) => l.toLowerCase() !== lang.toLowerCase())
        : [...existing, lang];
      setState({ specimenLanguages: next, copiedKey: null });
      break;
    }
    case 'clear-specimen-langs': {
      setState({ specimenLanguages: [], copiedKey: null });
      break;
    }
    case 'toggle-specimen-org': {
      const org = target.dataset['org']?.toLowerCase();
      if (!org) return;
      const existing = state.specimenOrgs ?? [];
      const exists = existing.some((o) => o.toLowerCase() === org);
      const next = exists
        ? existing.filter((o) => o.toLowerCase() !== org)
        : [...existing, org];
      setState({ specimenOrgs: next, copiedKey: null });
      break;
    }
    case 'clear-specimen-orgs': {
      setState({ specimenOrgs: [], copiedKey: null });
      break;
    }
    case 'toggle-specimen-featured-links': {
      setState({
        specimenWithFeaturedLinks: !state.specimenWithFeaturedLinks,
        copiedKey: null,
      });
      break;
    }
    case 'toggle-specimen-pin': {
      const ref = target.dataset['prRef'];
      if (!ref) return;
      const existing = state.specimenPinnedPrs ?? [];
      const exists = existing.some((p) => p.toLowerCase() === ref.toLowerCase());
      const next = exists
        ? existing.filter((p) => p.toLowerCase() !== ref.toLowerCase())
        : existing.length < 5
          ? [...existing, ref]
          : existing;
      const currentFeat = state.specimenFeaturedPrs ?? (state.specimenTheme === 'portfolio' ? 3 : 0);
      setState({
        specimenPinnedPrs: next,
        specimenFeaturedPrs: Math.max(currentFeat, next.length),
        copiedKey: null,
      });
      break;
    }
    case 'reset-specimen-custom': {
      setState({
        specimenAccent: null,
        specimenFeaturedPrs: undefined,
        specimenPinnedPrs: [],
        specimenYear: null,
        specimenOrgs: [],
        specimenLanguages: [],
        specimenTitle: '',
        specimenWithFeaturedLinks: false,
        copiedKey: null,
      });
      break;
    }
    case 'open-theme-gallery': {
      setState({
        previewMode: 'external',
        specimenZoomMode: null,
        themeGalleryOpen: true,
      });
      break;
    }
    case 'close-theme-gallery': {
      if (target.classList.contains('theme-gallery-backdrop') && event.target !== target) {
        return;
      }
      setState({ themeGalleryOpen: false });
      break;
    }
    case 'pick-gallery-theme': {
      const themeName = target.dataset['themeName'] as ThemeName | undefined;
      if (!themeName) return;
      setState({
        previewMode: 'external',
        specimenTheme: themeName,
        themeGalleryOpen: false,
        copiedKey: null,
      });
      break;
    }
    case 'set-annual-year': {
      const rawYear = Number(target.dataset['year']);
      const nextYear = normalizeAnnualYear(rawYear);
      if (nextYear === (state.annualYear ?? ANNUAL_RECEIPT_YEAR)) return;
      annualRequest?.abort();
      updateUrlParam('wrapped', String(nextYear));
      const activeLogin =
        state.annualData && !state.annualData.isSample
          ? state.annualData.login
          : state.previewLoginInput?.trim().replace(/^@/, '') || '';
      if (activeLogin) {
        void loadAnnualReceipt(activeLogin, nextYear);
      } else {
        setState({ annualYear: nextYear, annualLoading: false, annualError: null });
      }
      break;
    }
    case 'open-specimen-zoom': {
      const zoomMode = target.dataset['zoomMode'] as ThemeMode | undefined;
      if (!zoomMode) return;
      setState({ specimenZoomMode: zoomMode });
      break;
    }
    case 'close-specimen-zoom': {
      if (target.classList.contains('specimen-lightbox-backdrop') && event.target !== target) {
        return;
      }
      setState({ specimenZoomMode: null });
      break;
    }
    case 'toggle-lang': {
      applyLocale(state.locale === 'zh-CN' ? 'en' : 'zh-CN');
      break;
    }
    case 'toggle-theme': {
      applyTheme(state.theme === 'dark' ? 'light' : 'dark');
      break;
    }
    case 'toggle-offline': {
      toggleOfflineMode();
      break;
    }
    case 'dismiss-error': {
      setState({ error: null, errorPreviewLogin: null });
      break;
    }
    case 'preview-from-error': {
      const login = target.dataset['login'];
      if (!login) return;
      setState({ error: null, errorPreviewLogin: null });
      document.getElementById('overview-hero')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      void loadLivePreview(login);
      break;
    }
    case 'set-preview-mode': {
      const nextMode = target.dataset['mode'] as PreviewMode | undefined;
      if (!nextMode || nextMode === (state.previewMode ?? 'external')) return;
      annualRequest?.abort();
      previewRequest?.abort();
      const year = normalizeAnnualYear(state.annualYear ?? ANNUAL_RECEIPT_YEAR);
      updateUrlParam('wrapped', nextMode === 'annual' ? String(year) : null);
      setState({
        previewMode: nextMode,
        previewLoading: false,
        annualLoading: false,
        specimenZoomMode: null,
        themeGalleryOpen: false,
      });
      if (nextMode === 'annual' && window.innerWidth <= 960) {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
      if (
        nextMode === 'annual' &&
        state.previewData?.login &&
        (state.annualData?.login.toLowerCase() !== state.previewData.login.toLowerCase() ||
          state.annualData?.year !== year)
      ) {
        void loadAnnualReceipt(state.previewData.login, year);
      } else if (
        nextMode === 'external' &&
        state.annualData &&
        !state.annualData.isSample &&
        state.previewData?.login.toLowerCase() !== state.annualData.login.toLowerCase()
      ) {
        void loadLivePreview(state.annualData.login);
      }
      break;
    }
    case 'switch-to-annual': {
      const login = target.dataset['login'] ?? state.previewData?.login;
      const year = normalizeAnnualYear(state.annualYear ?? ANNUAL_RECEIPT_YEAR);
      updateUrlParam('wrapped', String(year));
      setState({ previewMode: 'annual', specimenZoomMode: null, themeGalleryOpen: false });
      if (window.innerWidth <= 960) {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
      if (login) void loadAnnualReceipt(login, year);
      break;
    }
    case 'reset-preview': {
      previewRequest?.abort();
      updateUrlParam('preview', null);
      setState({
        previewLoginInput: '',
        previewLoading: false,
        previewError: null,
        previewData: null,
        specimenPinnedPrs: [],
        specimenOrgs: [],
        specimenLanguages: [],
        specimenYear: null,
        specimenZoomMode: null,
      });
      break;
    }
    case 'reset-annual': {
      annualRequest?.abort();
      updateUrlParam('preview', null);
      setState({
        previewLoginInput: '',
        annualLoading: false,
        annualError: null,
        annualData: null,
      });
      break;
    }
    case 'download-preview-png': {
      void downloadPreviewCard('png');
      break;
    }
    case 'download-preview-svg': {
      void downloadPreviewCard('svg');
      break;
    }
    case 'download-annual-png': {
      void downloadAnnualCard('png');
      break;
    }
    case 'download-annual-svg': {
      void downloadAnnualCard('svg');
      break;
    }
    case 'copy-annual-share': {
      const annual = state.annualData;
      if (annual && !annual.isSample) {
        void copyWithFeedback('annual-share', buildAnnualShareUrl(annual.login, annual.year));
      }
      break;
    }
    case 'verify-preview-user': {
      const login =
        target.dataset['login'] ??
        (state.previewMode === 'annual' ? state.annualData?.login : state.previewData?.login);
      if (login) void loadFromGitHubLogin(login);
      break;
    }
    case 'load-sample': {
      updateUrlParam('u', null);
      void verifyArtifact(buildSampleSnapshotArtifact());
      break;
    }
    case 'toggle-steps-panel': {
      const nextExpanded = !isStepsPanelExpanded(state);
      setState({
        stepsExpanded: nextExpanded,
        ...(nextExpanded ? {} : { expandedSteps: new Set<StepId>() }),
      });
      break;
    }
    case 'toggle-step': {
      const stepId = target.dataset['stepId'] as StepId | undefined;
      if (!stepId) return;
      const next = new Set(state.expandedSteps);
      if (next.has(stepId)) next.delete(stepId);
      else next.add(stepId);
      setState({ expandedSteps: next });
      break;
    }
    case 'toggle-record': {
      const recordId = target.dataset['recordId'];
      if (!recordId) return;
      const next = new Set(state.expandedRecords);
      if (next.has(recordId)) next.delete(recordId);
      else next.add(recordId);
      setState({ expandedRecords: next });
      break;
    }
    case 'more-records': {
      const firstNew = state.recordLimit ?? RECORD_PAGE_SIZE;
      state = { ...state, recordLimit: firstNew + RECORD_PAGE_SIZE };
      const results = document.getElementById('record-results');
      if (results) {
        results.innerHTML = renderRecordResults(state);
        results.querySelectorAll<HTMLButtonElement>('.record-row-btn')[firstNew]?.focus({ preventScroll: true });
      }
      break;
    }
    case 'set-record-filter': {
      const filter = target.dataset['filter'] as RecordFilterMode | undefined;
      if (!filter) return;
      setState({ recordLimit: RECORD_PAGE_SIZE, recordFilter: filter });
      break;
    }
    case 'clear-diff-check': {
      diffRequests.delete(target.dataset['recordId'] ?? '');
      const recordId = target.dataset['recordId'];
      if (!recordId) return;
      const next = { ...state.diffChecksByRecordId };
      delete next[recordId];
      setState({ diffChecksByRecordId: next });
      break;
    }
    case 'copy-text': {
      const key = target.dataset['copyKey'];
      const val = target.dataset['copyValue'];
      if (key && val) copyWithFeedback(key, val);
      break;
    }
    case 'copy-share-url': {
      copyWithFeedback('share-url', window.location.href);
      break;
    }
    case 'download-report': {
      if (state.session && !state.session.artifact.isSample) {
        downloadJson(state.session.report, `gitreceipt-verification-${state.session.contributorLogin}.json`);
      }
      break;
    }
    case 'download-proof': {
      downloadRecordProof(target);
      break;
    }
  }
});

// WAI-ARIA keyboard arrow support for both role="tablist" switchers
appRoot.addEventListener('keydown', (event) => {
  const tab = (event.target as HTMLElement | null)?.closest<HTMLElement>('[role="tab"]');
  if (!tab) return;
  const tablist = tab.closest<HTMLElement>('[data-tablist]');
  const kind = tablist?.dataset['tablist'];
  if (!kind) return;

  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();

  if (kind === 'quickstart') {
    const order: readonly QuickstartTrack[] = ['agent', 'cli'];
    const idx = order.indexOf(state.activeTrack);
    const nextIdx =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? order.length - 1
          : event.key === 'ArrowRight'
            ? (idx + 1) % order.length
            : (idx - 1 + order.length) % order.length;
    const nextTrack = order[nextIdx] ?? 'cli';
    setState({ activeTrack: nextTrack }, `tab-track-${nextTrack}`);
    return;
  }

  if (kind === 'specimen') {
    const order = THEME_SPECIMENS.map((m) => m.theme);
    const idx = order.indexOf(state.specimenTheme);
    const nextIdx =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? order.length - 1
          : event.key === 'ArrowRight'
            ? (idx + 1) % order.length
            : (idx - 1 + order.length) % order.length;
    const nextTheme = order[nextIdx] ?? 'receipt';
    setState({ specimenTheme: nextTheme, copiedKey: null }, `tab-theme-${nextTheme}`);
  }
});

window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (state.specimenZoomMode) {
      setState({ specimenZoomMode: null });
    } else if (state.themeGalleryOpen) {
      setState({ themeGalleryOpen: false });
    }
  }
});

appRoot.addEventListener('submit', (event) => {
  const form = event.target as HTMLFormElement | null;
  const kind = form?.dataset['form'];
  if (!kind) return;
  event.preventDefault();
  const data = new FormData(form);
  const login = String(data.get('login') ?? '').trim();

  if (kind === 'live-preview') {
    if ((state.previewMode ?? 'external') === 'annual') {
      void loadAnnualReceipt(login);
    } else {
      void loadLivePreview(login);
    }
    return;
  }

  if (!login) {
    setState({
      error:
        state.locale === 'zh-CN'
          ? '请输入要查询的 GitHub 用户名，或直接拖入本地快照 JSON 文件。'
          : 'Enter a GitHub username to look up, or drop a local JSON file.',
      errorPreviewLogin: null,
    });
    return;
  }
  void loadFromGitHubLogin(login);
});

appRoot.addEventListener('input', (event) => {
  const el = event.target as HTMLInputElement | null;
  if (!el) return;
  if (el.id === 'preview-login-input') {
    state = { ...state, previewLoginInput: el.value };
  } else if (el.id === 'github-login-input') {
    state = { ...state, loginInput: el.value };
    const hint = appRoot.querySelector('.lookup-hint');
    if (hint) {
      const clean = el.value.trim().replace(/^@/, '') || '<login>';
      hint.textContent = `https://raw.githubusercontent.com/${clean}/${clean}/gitreceipt-data/ledger/snapshot-bundle.json`;
    }
  } else if (el.dataset['input'] === 'record-search') {
    state = { ...state, recordLimit: RECORD_PAGE_SIZE, recordQuery: el.value };
    const results = document.getElementById('record-results');
    if (results) results.innerHTML = renderRecordResults(state);
  } else if (el.dataset['input'] === 'specimen-title') {
    if ((event as InputEvent).isComposing) {
      state = { ...state, specimenTitle: el.value };
      return;
    }
    const caret = el.selectionStart;
    setState({ specimenTitle: el.value, copiedKey: null });
    const nextInput = appRoot.querySelector<HTMLInputElement>('input[data-input="specimen-title"]');
    if (nextInput) {
      nextInput.focus({ preventScroll: true });
      if (caret !== null) nextInput.setSelectionRange(caret, caret);
    }
  }
});

appRoot.addEventListener('compositionend', (event) => {
  const el = event.target as HTMLInputElement | null;
  if (!el || el.dataset['input'] !== 'specimen-title') return;
  const caret = el.selectionStart;
  setState({ specimenTitle: el.value, copiedKey: null });
  const nextInput = appRoot.querySelector<HTMLInputElement>('input[data-input="specimen-title"]');
  if (nextInput) {
    nextInput.focus({ preventScroll: true });
    if (caret !== null) nextInput.setSelectionRange(caret, caret);
  }
});

appRoot.addEventListener('change', (event) => {
  const target = event.target as HTMLElement | null;
  if (target instanceof HTMLInputElement) {
    if (target.dataset['input'] === 'specimen-accent-hex') {
      const hex = target.value.trim().toLowerCase();
      if (/^#[0-9a-f]{6}$/.test(hex)) {
        setState({ specimenAccent: hex, copiedKey: null });
      }
      return;
    }
    if (target.dataset['input'] === 'file-picker' && target.files?.[0]) {
      void loadFromFile(target.files[0]);
      target.value = '';
    } else if (target.dataset['input'] === 'diff-file' && target.files?.[0]) {
      const recordId = target.dataset['recordId'];
      if (recordId) {
        void checkLocalDiffFile(recordId, target.files[0]);
      }
      target.value = '';
    }
  } else if (target instanceof HTMLSelectElement) {
    if (target.dataset['select'] === 'record-year') {
      setState({ recordLimit: RECORD_PAGE_SIZE, recordYearFilter: target.value }, target.id);
    } else if (target.dataset['select'] === 'record-language') {
      setState({ recordLimit: RECORD_PAGE_SIZE, recordLanguageFilter: target.value }, target.id);
    }
  }
});

// Isolated drag-and-drop for per-record .diff verification boxes
// Stops propagation so the global JSON snapshot dropzone never hijacks .diff drops.
appRoot.addEventListener('dragenter', (event) => {
  const dropzone = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-diff-dropzone]');
  if (!dropzone || !event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  event.stopPropagation();
  const recordId = dropzone.dataset['diffDropzone'] ?? null;
  if (recordId && state.draggingDiffRecordId !== recordId) {
    setState({ draggingDiffRecordId: recordId, isDraggingFile: false });
  }
});

appRoot.addEventListener('dragover', (event) => {
  const dropzone = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-diff-dropzone]');
  if (!dropzone || !event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  event.stopPropagation();
  event.dataTransfer.dropEffect = 'copy';
});

appRoot.addEventListener('dragleave', (event) => {
  const dropzone = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-diff-dropzone]');
  if (!dropzone) return;
  const related = event.relatedTarget as Node | null;
  if (related && dropzone.contains(related)) return;
  event.stopPropagation();
  if (state.draggingDiffRecordId !== null) {
    setState({ draggingDiffRecordId: null });
  }
});

appRoot.addEventListener('drop', (event) => {
  const dropzone = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-diff-dropzone]');
  if (!dropzone) return;
  event.preventDefault();
  event.stopPropagation();
  dragDepth = 0;
  const recordId = dropzone.dataset['diffDropzone'];
  const file = event.dataTransfer?.files?.[0];
  if (state.draggingDiffRecordId !== null || state.isDraggingFile) {
    setState({ draggingDiffRecordId: null, isDraggingFile: false });
  }
  if (recordId && file) {
    void checkLocalDiffFile(recordId, file);
  }
});

// Global drag-and-drop support anywhere in the viewport
window.addEventListener('dragenter', (event) => {
  if (!event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  dragDepth += 1;
  if (!state.isDraggingFile) {
    setState({ isDraggingFile: true });
  }
});

window.addEventListener('dragover', (event) => {
  if (!event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'copy';
});

window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0 && state.isDraggingFile) {
    setState({ isDraggingFile: false });
  }
});

window.addEventListener('drop', (event) => {
  event.preventDefault();
  dragDepth = 0;
  if (state.isDraggingFile) {
    setState({ isDraggingFile: false });
  }
  const file = event.dataTransfer?.files?.[0];
  if (file) {
    void loadFromFile(file);
  }
});

window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && state.isDraggingFile) {
    dragDepth = 0;
    setState({ isDraggingFile: false });
  }
});

// Follow OS light/dark appearance changes live
if (typeof window.matchMedia === 'function') {
  const darkSchemeMedia = window.matchMedia('(prefers-color-scheme: dark)');
  const onSystemThemeChange = (event: MediaQueryListEvent): void => {
    applyTheme(event.matches ? 'dark' : 'light', false);
  };
  if (typeof darkSchemeMedia.addEventListener === 'function') {
    darkSchemeMedia.addEventListener('change', onSystemThemeChange);
  } else if (typeof darkSchemeMedia.addListener === 'function') {
    darkSchemeMedia.addListener(onSystemThemeChange);
  }
}

// Initial render + automatic `?u=<login>`, `?wrapped=2026&preview=<login>`, or `?preview=<login>` deep-link
appRoot.innerHTML = renderApp(state);
const initialUser = readUrlUserParam();
if (initialUser) {
  void loadFromGitHubLogin(initialUser);
} else {
  const initialPreview = readUrlPreviewParam();
  if (initialPreview) {
    if (state.previewMode === 'annual') {
      void loadAnnualReceipt(initialPreview);
    } else {
      void loadLivePreview(initialPreview);
    }
  }
}
