import './styles/tokens.css';
import './styles/app.css';

import { fetchGitHubSnapshot, parseArtifactJson } from './lib/loader.js';
import { buildSampleSnapshotArtifact } from './lib/sample-snapshot.js';
import { VerifierWorkerClient } from './lib/worker-client.js';
import type { LoadedArtifact, StepId } from './types/verifier-contract.js';
import {
  INITIAL_STEPS,
  renderApp,
  type AppState,
  type RecordFilterMode,
  type ThemeMode,
} from './ui/render.js';

const THEME_STORAGE_KEY = 'gitreceipt-verifier-theme';
const OFFLINE_STORAGE_KEY = 'gitreceipt-verifier-offline';

function readInitialTheme(): ThemeMode {
  const attr = document.documentElement.getAttribute('data-theme');
  return attr === 'dark' ? 'dark' : 'light';
}

function readInitialOffline(): boolean {
  try {
    return localStorage.getItem(OFFLINE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function readUrlUserParam(): string | null {
  const params = new URLSearchParams(window.location.search);
  const u = params.get('u');
  return u && u.trim().length > 0 ? u.trim().replace(/^@/, '') : null;
}

function updateUrlUserParam(login: string | null): void {
  try {
    const url = new URL(window.location.href);
    if (login) {
      url.searchParams.set('u', login);
    } else {
      url.searchParams.delete('u');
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

let state: AppState = {
  theme: readInitialTheme(),
  offline: readInitialOffline(),
  loginInput: readUrlUserParam() ?? '',
  status: 'idle',
  loadingMessage: '',
  error: null,
  activeArtifact: null,
  liveSteps: INITIAL_STEPS,
  session: null,
  expandedSteps: new Set<StepId>(),
  expandedRecords: new Set<string>(),
  recordQuery: '',
  recordFilter: 'all',
  copiedKey: null,
  isDraggingFile: false,
};

function setState(patch: Partial<AppState>, preserveFocusId?: string): void {
  const activeEl = preserveFocusId ? document.getElementById(preserveFocusId) : null;
  const selStart =
    activeEl instanceof HTMLInputElement ? activeEl.selectionStart : null;
  const selEnd =
    activeEl instanceof HTMLInputElement ? activeEl.selectionEnd : null;

  state = { ...state, ...patch };
  appRoot!.innerHTML = renderApp(state);

  if (preserveFocusId) {
    const nextEl = document.getElementById(preserveFocusId);
    if (nextEl instanceof HTMLInputElement) {
      nextEl.focus();
      if (selStart !== null && selEnd !== null) {
        nextEl.setSelectionRange(selStart, selEnd);
      }
    }
  }
}

async function verifyArtifact(artifact: LoadedArtifact): Promise<void> {
  const initialExpandedRecords = new Set<string>();
  if (artifact.kind === 'single-record') {
    initialExpandedRecords.add(artifact.raw.record.recordId);
  }

  setState({
    status: 'verifying',
    error: null,
    activeArtifact: artifact,
    liveSteps: INITIAL_STEPS.map((s) => ({ ...s })),
    session: null,
    expandedSteps: new Set<StepId>(),
    expandedRecords: initialExpandedRecords,
    recordQuery: '',
    recordFilter: 'all',
  });

  try {
    const result = await workerClient.verify({
      artifact,
      offline: state.offline,
      onStep: (step) => {
        const nextSteps = state.liveSteps.map((existing) =>
          existing.id === step.id ? step : existing,
        );
        setState({ liveSteps: nextSteps });
      },
    });

    // Auto-expand any failed step so the user sees the root cause immediately
    const expandedSteps = new Set<StepId>();
    for (const s of result.steps) {
      if (s.state === 'fail') expandedSteps.add(s.id);
    }

    setState({
      status: 'ready',
      session: result,
      liveSteps: result.steps,
      expandedSteps,
    });
  } catch (err) {
    setState({
      status: 'idle',
      activeArtifact: null,
      session: null,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

async function loadFromGitHubLogin(rawLogin: string): Promise<void> {
  const login = rawLogin.trim().replace(/^@/, '');
  setState({
    loginInput: login,
    status: 'loading',
    loadingMessage: `Fetching @${login}'s snapshot…`,
    error: null,
  });

  try {
    const artifact = await fetchGitHubSnapshot(login);
    updateUrlUserParam(login);
    await verifyArtifact(artifact);
  } catch (err) {
    setState({
      status: state.session ? 'ready' : 'idle',
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

async function loadFromFile(file: File): Promise<void> {
  setState({
    status: 'loading',
    loadingMessage: `Reading ${file.name}…`,
    error: null,
    isDraggingFile: false,
  });

  try {
    const text = await file.text();
    const artifact = parseArtifactJson(text, { sourceLabel: file.name });
    updateUrlUserParam(null);
    await verifyArtifact(artifact);
  } catch (err) {
    setState({
      status: state.session ? 'ready' : 'idle',
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

function applyTheme(next: ThemeMode): void {
  document.documentElement.setAttribute('data-theme', next);
  try {
    localStorage.setItem(THEME_STORAGE_KEY, next);
  } catch {
    // Ignore storage unavailability
  }
  setState({ theme: next });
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

function copyWithFeedback(key: string, value: string): void {
  void navigator.clipboard?.writeText(value).catch(() => {
    // Fallback ignored
  });
  if (copyResetTimer !== null) {
    window.clearTimeout(copyResetTimer);
  }
  setState({ copiedKey: key });
  copyResetTimer = window.setTimeout(() => {
    copyResetTimer = null;
    setState({ copiedKey: null });
  }, 1600);
}

function downloadJsonReport(): void {
  if (!state.session) return;
  const blob = new Blob([JSON.stringify(state.session.report, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `gitreceipt-verification-${state.session.contributorLogin}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// Event delegation on #app
appRoot.addEventListener('click', (event) => {
  const target = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-action]');
  if (!target) return;

  const action = target.dataset['action'];
  switch (action) {
    case 'go-home': {
      updateUrlUserParam(null);
      setState({
        status: 'idle',
        activeArtifact: null,
        session: null,
        error: null,
        liveSteps: INITIAL_STEPS,
      });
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
      setState({ error: null });
      break;
    }
    case 'load-sample': {
      updateUrlUserParam(null);
      void verifyArtifact(buildSampleSnapshotArtifact());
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
    case 'set-record-filter': {
      const filter = target.dataset['filter'] as RecordFilterMode | undefined;
      if (!filter) return;
      setState({ recordFilter: filter });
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
      downloadJsonReport();
      break;
    }
  }
});

appRoot.addEventListener('submit', (event) => {
  const form = event.target as HTMLFormElement | null;
  if (!form?.dataset['form']) return;
  event.preventDefault();
  const data = new FormData(form);
  const login = String(data.get('login') ?? '').trim();
  if (!login) {
    setState({ error: 'Enter a GitHub username to look up, or drop a local JSON file.' });
    return;
  }
  void loadFromGitHubLogin(login);
});

appRoot.addEventListener('input', (event) => {
  const el = event.target as HTMLInputElement | null;
  if (!el) return;
  if (el.id === 'github-login-input') {
    state = { ...state, loginInput: el.value };
    const hint = appRoot.querySelector('.lookup-hint');
    if (hint) {
      const clean = el.value.trim().replace(/^@/, '') || '<login>';
      hint.textContent = `https://raw.githubusercontent.com/${clean}/${clean}/gitreceipt-data/ledger/snapshot-bundle.json`;
    }
  } else if (el.dataset['input'] === 'record-search') {
    setState({ recordQuery: el.value }, el.id);
  }
});

appRoot.addEventListener('change', (event) => {
  const el = event.target as HTMLInputElement | null;
  if (el?.dataset['input'] === 'file-picker' && el.files?.[0]) {
    void loadFromFile(el.files[0]);
    el.value = '';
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

// Initial render + automatic `?u=<login>` lookup
appRoot.innerHTML = renderApp(state);
const initialUser = readUrlUserParam();
if (initialUser) {
  void loadFromGitHubLogin(initialUser);
}
