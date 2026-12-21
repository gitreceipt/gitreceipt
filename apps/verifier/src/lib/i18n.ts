import type { ThemeName } from '@gitreceipt/protocol';

import {
  agentPromptEn,
  formatCustomCliFlags,
  LLMS_INSTALL_RAW_URL,
  wrapMarkdownInlineCode,
  type ProofLayer,
  type WorkflowComparisonRow,
} from './quickstart.js';
import type { CardCustomOptions } from './specimen.js';

export type Locale = 'en' | 'zh-CN';

export const LANG_STORAGE_KEY = 'gitreceipt-lang' as const;

export function parseLocaleTag(raw: string | null | undefined): Locale | null {
  if (!raw) return null;
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'zh' || normalized === 'zh-cn' || normalized.startsWith('zh-')) {
    return 'zh-CN';
  }
  if (normalized === 'en' || normalized.startsWith('en-')) {
    return 'en';
  }
  return null;
}

export function resolveInitialLocale(params: {
  readonly search?: string;
  readonly stored?: string | null;
  readonly navigatorLanguage?: string | null;
}): Locale {
  if (params.search) {
    const urlParams = new URLSearchParams(params.search);
    const fromUrl = parseLocaleTag(urlParams.get('lang'));
    if (fromUrl) return fromUrl;
  }

  const fromStorage = parseLocaleTag(params.stored);
  if (fromStorage) return fromStorage;

  if (params.navigatorLanguage && params.navigatorLanguage.trim().toLowerCase().startsWith('zh')) {
    return 'zh-CN';
  }

  return 'en';
}

const agentPromptZh = (
  theme: ThemeName,
  login?: string | null,
  custom?: CardCustomOptions,
) => {
  const repoSlug = login ? `${login}/${login}` : '<login>/<login>';
  const customFlags = formatCustomCliFlags(theme, custom);
  const isDefaultSelection = theme === 'receipt' && customFlags.length === 0;
  const flagsCode = wrapMarkdownInlineCode(`--theme=${theme} --locale=zh-CN${customFlags}`);
  const styleLine = isDefaultSelection
    ? '默认使用 `--theme=receipt --locale=zh-CN`（安装前也可先帮我挑一下 6 套主题模板与配色、代表作等选项），并遵循文档中的步骤与安全规则。'
    : `使用 ${flagsCode}，并遵循文档中的步骤与安全规则。`;
  return `请按官方安装文档为我的 GitHub 主页仓库（${repoSlug}）配置 GitReceipt：
${LLMS_INSTALL_RAW_URL}

${styleLine}`;
};

export const AI_AGENT_PROMPT_ZH = agentPromptZh('receipt');

export interface UiCopy {
  readonly locale: Locale;
  readonly pageTitle: string;
  readonly skipToContent: string;
  readonly nav: {
    readonly overview: string;
    readonly verify: string;
    readonly protocol: string;
    readonly llmsInstall: string;
    readonly backOverview: string;
    readonly quickLookupPlaceholder: string;
    readonly verifyBtn: string;
    readonly offlineOn: string;
    readonly offlineOff: string;
    readonly offlineTitle: string;
    readonly themeLight: string;
    readonly themeDark: string;
    readonly switchThemeAria: (next: 'light' | 'dark') => string;
    readonly switchLangAria: string;
  };
  readonly hero: {
    readonly eyebrow: string;
    readonly headline: string;
    readonly subheadline: string;
    readonly trackCli: string;
    readonly trackAgent: string;
    readonly cliBarLabel: string;
    readonly copyLabel: string;
    readonly copiedLabel: string;
    readonly cliMicroTrust: string;
    readonly noNodeLinkLabel: string;
    readonly cliUpgradeSummary: string;
    readonly cliUpgradeRules: readonly string[];
    readonly cliUpgradeCommandLabel: string;
    readonly cliUpgradeReleaseLinkLabel: string;
    readonly agentBarLabel: string;
    readonly agentPrompt: (
      theme: ThemeName,
      login?: string | null,
      custom?: CardCustomOptions,
    ) => string;
    readonly agentMicroTrust: string;
    readonly agentSpecLinkLabel: string;
    readonly agentDetailsSummary: string;
    readonly agentDetailsRules: readonly string[];
    readonly verifySnapshotBtn: string;
    readonly inspectSampleBtn: string;
    readonly specimenLiveTag: (theme: 'light' | 'dark') => string;
    readonly specimenNames: Readonly<Record<ThemeName, string>>;
    readonly specimenCaptions: Readonly<Record<ThemeName, string>>;
    readonly previewPlaceholder: string;
    readonly previewBtn: string;
    readonly previewLoadingBtn: string;
    readonly previewTag: (login: string) => string;
    readonly previewSavePng: string;
    readonly previewSaveSvg: string;
    readonly previewResetBtn: string;
    readonly previewOpenVerifiedBtn: string;
    readonly previewEmptyNote: (login: string) => string;
    readonly previewTruncatedNote: (sampled: number, total: number) => string;
    readonly previewPartialMetaNote: string;
    readonly previewHintNote: string;
    readonly previewFromErrorBtn: (login: string) => string;
    readonly modeExternal: string;
    readonly modeAnnual: string;
    readonly modeAnnualBadge: string;
    readonly annualPlaceholder: string;
    readonly annualBtn: string;
    readonly annualTag: (login: string, isSample?: boolean) => string;
    readonly annualCopyLink: string;
    readonly annualHintNote: string;
    readonly annualSampleNote: string;
    readonly switchToAnnualBtn: (login: string) => string;
    readonly annualFooterLeft: string;
    readonly annualFooterCaption: string;
  };
  readonly workbench: {
    readonly title: string;
    readonly meta: string;
    readonly loadGithubHeading: string;
    readonly loadGithubDesc: string;
    readonly usernamePlaceholder: string;
    readonly verifyBtn: string;
    readonly loadingBtn: string;
    readonly sampleCaption: string;
    readonly sampleBtn: string;
    readonly offlineHeading: string;
    readonly offlineDesc: string;
    readonly dropTitle: string;
    readonly dropSub: string;
    readonly chooseFileBtn: string;
    readonly errorTitle: string;
    readonly dismissBtn: string;
    readonly dragOverlayTitle: string;
    readonly dragOverlaySub: string;
  };
  readonly proofChain: {
    readonly title: string;
    readonly meta: string;
    readonly specLinkLabel: string;
    readonly layers: readonly ProofLayer[];
  };
  readonly scope: {
    readonly title: string;
    readonly meta: string;
    readonly specLinkLabel: string;
    readonly provesTitle: string;
    readonly provesItems: readonly string[];
    readonly nonGoalsTitle: string;
    readonly nonGoalsItems: readonly string[];
  };
  readonly compare: {
    readonly title: string;
    readonly meta: string;
    readonly colStage: string;
    readonly colCli: string;
    readonly colAgent: string;
    readonly rows: readonly WorkflowComparisonRow[];
    readonly localLabel: string;
    readonly localValue: string;
  };
  readonly report: {
    readonly slipSubhead: string;
    readonly grades: {
      readonly verified: { readonly label: string; readonly caption: string };
      readonly historical_valid: { readonly label: string; readonly caption: string };
      readonly partial: { readonly label: string; readonly caption: string };
      readonly invalid: { readonly label: string; readonly caption: string };
      readonly running: { readonly label: string; readonly caption: string };
    };
    readonly metaContributor: string;
    readonly metaArtifact: string;
    readonly artifactSnapshot: string;
    readonly artifactSingle: string;
    readonly metaHeadSeq: string;
    readonly metaTrustedTime: string;
    readonly metaBtcAnchor: string;
    readonly metaWebFlow: string;
    readonly metaCheckMode: string;
    readonly modeOffline: string;
    readonly modeOnline: string;
    readonly anchorChecking: string;
    readonly anchorPending: string;
    readonly anchorInvalid: string;
    readonly anchorMissing: string;
    readonly webFlowVerifiedFmt: (verified: number, total: number) => string;
    readonly verifiedRecordsTotal: string;
    readonly claimScopeLabel: string;
    readonly scopeSingle: string;
    readonly scopeSnapshot: string;
    readonly scopePending: string;
    readonly scopeInvalid: string;
    readonly barcodeCaption: string;
    readonly sampleBannerTitle: string;
    readonly sampleBannerBody: string;
    readonly verifyAnotherBtn: string;
    readonly downloadReportBtn: string;
    readonly shareLinkBtn: string;
    readonly stepsTitle: string;
    readonly stepsRunning: string;
    readonly stepsFailedFmt: (n: number) => string;
    readonly stepsPassedFmt: (pass: number, total: number) => string;
    readonly stepsPendingFmt: (pass: number, pending: number, total: number) => string;
    readonly stepsShowDetails: string;
    readonly stepsHideDetails: string;
    readonly stepTitles: Readonly<Record<'collector' | 'sigstore' | 'ledger' | 'anchor' | 'receipts' | 'upstream', string>>;
    readonly warningsTitle: string;
    readonly notesTitle: string;
    readonly warningsMeta: string;
    readonly recordsTitle: string;
    readonly recordsMeta: string;
    readonly searchPlaceholder: string;
    readonly allYears: string;
    readonly allLanguages: string;
    readonly yearFilterAria: string;
    readonly languageFilterAria: string;
    readonly filterAll: (n: number) => string;
    readonly filterReceipt: (n: number) => string;
    readonly filterArchived: (n: number) => string;
    readonly filterGone: (n: number) => string;
    readonly emptyFilter: string;
    readonly mergedPrefix: string;
    readonly tagGpgOk: string;
    readonly tagGpgInvalid: string;
    readonly tagArchived: string;
    readonly tagUnavailable: string;
    readonly drawerScopePrefix: string;
    readonly drawerScopeText: string;
    readonly downloadProofBtn: string;
    readonly downloadProofHint: string;
    readonly downloadProofError: string;
    readonly drawerProvenanceTitle: string;
    readonly openOnGithub: string;
    readonly drawerLabels: {
      readonly recordId: string;
      readonly captureMode: string;
      readonly prMergedAt: string;
      readonly capturedAt: string;
      readonly anchoredAt: string;
      readonly notAnchored: string;
      readonly daysAfterMerge: (d: number) => string;
      readonly bitcoinBlock: string;
      readonly mergeCommitSha: string;
      readonly webFlowGpg: string;
      readonly webFlowVerified: (fp: string) => string;
      readonly webFlowAbsent: string;
      readonly webFlowInvalid: (reason: string) => string;
      readonly upstreamState: string;
      readonly upstreamUnavailableNote: string;
      readonly checkedPrefix: string;
    };
    readonly merkleTitle: string;
    readonly merkleUnavailable: string;
    readonly merkleLeafRole: (idx: number, size: number) => string;
    readonly merkleSingleLeafRole: string;
    readonly merkleSingleLeafDesc: string;
    readonly merkleStepRole: (level: number) => string;
    readonly merkleSignedRootRole: string;
    readonly merkleOk: string;
    readonly merkleMatchOnly: string;
    readonly merkleFail: string;
    readonly diffSectionTitle: string;
    readonly diffDropHint: string;
    readonly diffChooseBtn: string;
    readonly diffMatchVerdict: string;
    readonly diffMismatchVerdict: string;
    readonly diffClearBtn: string;
    readonly diffAlgoMatch: string;
    readonly diffAlgoMismatch: string;
    readonly diffComputedLabel: string;
    readonly diffExpectedLabel: string;
    readonly diffNonHashedNote: (status: string) => string;
  };
  readonly footer: {
    readonly summary: string;
    readonly engineDemo: string;
    readonly engineReal: string;
  };
}

const EN_COPY: UiCopy = {
  locale: 'en',
  pageTitle: 'GitReceipt — Verifiable External GitHub PR Receipts & Browser Verifier',
  skipToContent: 'Skip to verifier content',
  nav: {
    overview: 'Overview',
    verify: 'Verify',
    protocol: 'Protocol',
    llmsInstall: 'AI Install',
    backOverview: 'Overview',
    quickLookupPlaceholder: '@github-login',
    verifyBtn: 'Verify',
    offlineOn: 'Offline mode',
    offlineOff: 'Online checks',
    offlineTitle: 'Verify timestamp proofs locally without explorer requests. Username lookup still connects to GitHub.',
    themeLight: 'Light',
    themeDark: 'Dark',
    switchThemeAria: (next) => `Switch to ${next} theme`,
    switchLangAria: 'Switch language to Simplified Chinese (简体中文)',
  },
  hero: {
    eyebrow: 'STATIC SVG · NO TOKEN · OFFLINE VERIFIABLE',
    headline: 'Show the world where your pull requests landed.',
    subheadline:
      'A static, verifiable receipt for your merged open-source PRs. Generated by GitHub Actions — no server, no token, and your main branch stays clean.',
    trackCli: 'Manual (CLI)',
    trackAgent: 'AI Install',
    cliBarLabel: 'Terminal · Node 22+',
    copyLabel: 'Copy',
    copiedLabel: 'Copied',
    cliMicroTrust: 'No token needed · Cards live on a separate branch',
    noNodeLinkLabel: 'No Node.js? Copy YAML →',
    cliUpgradeSummary: 'Upgrading an existing setup',
    cliUpgradeRules: [
      'Older active releases stay verifiable — existing cards keep working until you upgrade.',
      'Pass --dependabot during init to receive automatic GitHub Actions version-bump PRs.',
      'Or re-run the command below in <login>/<login> to update the pinned SHA while keeping your schedule and ledger history.',
    ],
    cliUpgradeCommandLabel: 'Upgrade command',
    cliUpgradeReleaseLinkLabel: 'Latest release SHA →',
    agentBarLabel: 'Claude Code · Cursor · Codex · Antigravity',
    agentPrompt: agentPromptEn,
    agentMicroTrust: 'All steps & safety rules live in',
    agentSpecLinkLabel: 'llms-install.md',
    agentDetailsSummary: 'Safety rules & verification hash',
    agentDetailsRules: [
      'Never asks for a personal token or repository secrets.',
      'Only adds the workflow file and README card block on main.',
      'Workflow is pinned to the official v0.3.0 release commit.',
    ],
    verifySnapshotBtn: 'Verify a snapshot',
    inspectSampleBtn: 'Inspect live sample',
    specimenNames: {
      receipt: 'receipt',
      portfolio: 'portfolio',
      stamp: 'stamp',
      github: 'github',
      emission: 'emission',
      rail: 'rail',
    },
    specimenLiveTag: (theme) => `Live SVG · ${theme}`,
    specimenCaptions: {
      receipt: '348px · light & dark',
      portfolio: '780px · featured PRs',
      stamp: '380px · postage art',
      github: '780px · light & dark',
      emission: '780px · light & dark',
      rail: '780px · light & dark',
    },
    previewPlaceholder: 'Preview your GitHub username…',
    previewBtn: 'Preview',
    previewLoadingBtn: 'Loading…',
    previewTag: (login) => `Unsigned preview · @${login}`,
    previewSavePng: 'Save PNG',
    previewSaveSvg: 'SVG',
    previewResetBtn: 'Sample',
    previewOpenVerifiedBtn: 'Open verified report →',
    previewEmptyNote: (login) =>
      `No public external merged PRs found for @${login} yet.`,
    previewTruncatedNote: (sampled, total) =>
      `Showing latest ${sampled} of ${total} external merged PRs · Install workflow on the left for full signed history.`,
    previewPartialMetaNote:
      'Stars for some repos were skipped due to GitHub public API limits · Install the workflow on the left for complete signed stats.',
    previewHintNote:
      'Unsigned live preview · Install on the left for daily sync & cryptographic proof.',
    previewFromErrorBtn: (login) => `Preview @${login}'s card →`,
    modeExternal: 'External PRs',
    modeAnnual: '2026 Wrapped',
    modeAnnualBadge: 'NEW',
    annualPlaceholder: 'GitHub username for 2026 receipt…',
    annualBtn: 'Print 2026',
    annualTag: (login, isSample) =>
      isSample ? '2026 Sample · Live SVG' : `2026 Preview · @${login}`,
    annualCopyLink: 'Copy link',
    annualHintNote:
      'Based on public 2026 GitHub activity · Have external PRs? Install the signed badge on the left.',
    annualSampleNote:
      'Enter any GitHub username above to print your own 2026 receipt & save PNG.',
    switchToAnnualBtn: (login) => `Print @${login}'s 2026 receipt →`,
    annualFooterLeft: 'mode: 2026-wrapped',
    annualFooterCaption: '348px · light & dark · PNG ready',
  },
  workbench: {
    title: 'Verify a receipt',
    meta: 'Runs locally in your browser · No file uploads',
    loadGithubHeading: 'Load from GitHub',
    loadGithubDesc:
      'Enter a GitHub username to fetch and verify the public snapshot from their <span class="mono">gitreceipt-data</span> branch.',
    usernamePlaceholder: 'username',
    verifyBtn: 'Verify',
    loadingBtn: 'Loading…',
    sampleCaption: 'No profile set up yet? Try an example:',
    sampleBtn: 'Load sample snapshot',
    offlineHeading: 'Verify a local file',
    offlineDesc:
      'Drop or choose a <span class="mono">snapshot-bundle.json</span> or a single PR proof. Files stay on your device. Switch to Offline mode to skip public timestamp explorer requests.',
    dropTitle: 'Drop JSON bundle anywhere on this page',
    dropSub: 'Supports snapshot-bundle.json and single-PR proof exports',
    chooseFileBtn: 'Choose file…',
    errorTitle: 'Could not complete this action',
    dismissBtn: 'Dismiss',
    dragOverlayTitle: 'Drop GitReceipt JSON to verify locally',
    dragOverlaySub: 'snapshot-bundle.json or single-record export.json',
  },
  proofChain: {
    title: 'Why you can trust every receipt',
    meta: '5 layers · verified locally in your browser',
    specLinkLabel: 'Technical spec →',
    layers: [
      {
        num: '01',
        name: 'No local spoofing',
        mechanism: 'Signed on GitHub runners',
        detail:
          'Only accepts snapshots generated by the official workflow on GitHub for the matching account.',
      },
      {
        num: '02',
        name: 'Tamper-evident',
        mechanism: 'Signed · public log',
        detail:
          'Every sync is signed and recorded publicly — changing even one character fails verification.',
      },
      {
        num: '03',
        name: 'Share a single PR',
        mechanism: 'Standalone PR proof',
        detail:
          'Export and verify proof for one contribution without exposing the rest of your history.',
      },
      {
        num: '04',
        name: 'Proof of time',
        mechanism: 'OpenTimestamps public proof',
        detail:
          'Snapshot digests are stamped via free, open-source OpenTimestamps proofs, showing the record existed before that time.',
      },
      {
        num: '05',
        name: 'Merge origin check',
        mechanism: 'GitHub GPG receipt (optional)',
        detail:
          'PRs merged on GitHub carry an extra check against GitHub’s official commit signature.',
      },
    ],
  },
  scope: {
    title: 'What it proves — and what it doesn’t',
    meta: 'Scope · snapshot membership',
    specLinkLabel: 'Full boundaries & threat model →',
    provesTitle: 'What a verified receipt proves',
    provesItems: [
      'Listed PRs were collected and signed by the official workflow on GitHub, not edited locally.',
      'Records have not been altered since signing, and OpenTimestamps anchoring proves they existed before that timestamp.',
      'When present, GitHub’s official GPG key signed the exact merge commit.',
    ],
    nonGoalsTitle: 'What it does NOT claim',
    nonGoalsItems: [
      '<strong>Not a claim of completeness:</strong> proves listed PRs are genuine, never that no other PRs exist.',
      '<strong>Public merged PRs only by default:</strong> no grades or vanity scores; pre-install PRs are marked as historical backfill.',
      '<strong>Retraction boundary:</strong> hiding a PR removes it from future cards, but does not erase past Git commit history automatically.',
    ],
  },
  compare: {
    title: 'Two ways in, same verified receipt',
    meta: 'Same workflow · same isolated gitreceipt-data branch',
    colStage: 'Stage',
    colCli: 'Manual Install (CLI)',
    colAgent: 'AI Install',
    rows: [
      {
        aspect: 'How you start',
        cli: 'Run npx @gitreceipt/cli@0.3.0 init in your terminal',
        agent: 'Paste the 3-line prompt into your AI assistant',
      },
      {
        aspect: 'Files changed',
        cli: 'Workflow file + README card block only',
        agent: 'Same workflow file + README card block',
      },
      {
        aspect: 'After pushing',
        cli: 'Actions syncs daily on a separate branch — no token needed',
        agent: 'Same daily sync + built-in health check',
      },
    ],
    localLabel: 'Verify locally',
    localValue: 'One PR or the full snapshot · No file upload',
  },
  report: {
    slipSubhead: 'Cryptographic Verification Slip',
    grades: {
      verified: {
        label: 'VERIFIED',
        caption: 'Signature, collector policy, Merkle ledger, and OpenTimestamps anchor confirmed.',
      },
      historical_valid: {
        label: 'HISTORICAL VALID',
        caption: 'Anchored via OpenTimestamps before algorithm sunset or collector deprecation.',
      },
      partial: {
        label: 'PARTIAL',
        caption: 'Signature and snapshot membership verified',
      },
      invalid: {
        label: 'INVALID',
        caption: 'One or more cryptographic or ledger integrity checks failed.',
      },
      running: {
        label: 'VERIFYING',
        caption: 'Running cryptographic checks inside browser Web Worker…',
      },
    },
    metaContributor: 'Contributor',
    metaArtifact: 'Artifact',
    artifactSnapshot: 'Snapshot bundle',
    artifactSingle: 'Single-record export',
    metaHeadSeq: 'Head Seq',
    metaTrustedTime: 'Trusted Time',
    metaBtcAnchor: 'Time Anchor',
    metaWebFlow: 'Web-Flow GPG',
    metaCheckMode: 'Check Mode',
    modeOffline: 'Offline (local only)',
    modeOnline: 'Online explorers',
    anchorChecking: 'CHECKING…',
    anchorPending: 'PENDING OTS',
    anchorInvalid: 'INVALID PROOF',
    anchorMissing: 'NOT ANCHORED',
    webFlowVerifiedFmt: (v, t) => `${v}/${t} verified`,
    verifiedRecordsTotal: 'VERIFIED RECORDS',
    claimScopeLabel: 'Claim Scope · Snapshot Membership',
    scopeSingle: 'This record belongs to the signed snapshot; not a claim of completeness.',
    scopeSnapshot: 'Verified records belong to this signed snapshot; not a claim of completeness.',
    scopePending: 'Checking membership in the signed snapshot…',
    scopeInvalid: 'Verification failed. This report cannot establish membership in a trusted snapshot.',
    barcodeCaption: 'Offline Verifiable Snapshot',
    sampleBannerTitle: 'Synthetic showcase data.',
    sampleBannerBody:
      'Built locally to demonstrate every verification state; drop a real snapshot or enter a GitHub handle to inspect live proofs.',
    verifyAnotherBtn: 'Verify another',
    downloadReportBtn: 'JSON report',
    shareLinkBtn: 'Share link',
    stepsTitle: 'Verification checks',
    stepsRunning: 'Running in Web Worker…',
    stepsFailedFmt: (n) => `${n} check${n === 1 ? '' : 's'} failed`,
    stepsPassedFmt: (p, t) => `${p} of ${t} passed`,
    stepsPendingFmt: (p, pend, t) => `${p} of ${t} passed · ${pend} pending`,
    stepsShowDetails: 'Show details',
    stepsHideDetails: 'Hide',
    stepTitles: {
      collector: 'Collector identity',
      sigstore: 'Sigstore signature & transparency log',
      ledger: 'Ledger & Merkle tree integrity',
      anchor: 'OpenTimestamps public anchor',
      receipts: 'GitHub web-flow origin receipts',
      upstream: 'Upstream repository status',
    },
    warningsTitle: 'Warnings & notes',
    notesTitle: 'Status notes',
    warningsMeta: '',
    recordsTitle: 'External Merged PRs',
    recordsMeta: 'Select any record to inspect its Merkle path & commit receipt',
    searchPlaceholder: 'Filter by repo, title, or PR #…',
    allYears: 'All years',
    allLanguages: 'All languages',
    yearFilterAria: 'Filter pull requests by merge year',
    languageFilterAria: 'Filter pull requests by repository language',
    filterAll: (n) => `All (${n})`,
    filterReceipt: (n) => `GPG receipt (${n})`,
    filterArchived: (n) => `Archived (${n})`,
    filterGone: (n) => `Unavailable (${n})`,
    emptyFilter: 'No records match the current filter.',
    mergedPrefix: 'Merged',
    tagGpgOk: 'GPG verified',
    tagGpgInvalid: 'GPG invalid',
    tagArchived: 'archived',
    tagUnavailable: 'unavailable',
    drawerScopePrefix: 'Honest scope:',
    drawerScopeText: 'This record belongs to the signed snapshot; not a claim of completeness.',
    downloadProofBtn: 'Download PR proof',
    downloadProofHint: 'Save a JSON proof for this PR alone. Drop it here to verify it offline.',
    downloadProofError: 'Could not export this proof. Reload the snapshot and try again.',
    drawerProvenanceTitle: 'Pull request & capture provenance',
    openOnGithub: 'Open on GitHub',
    drawerLabels: {
      recordId: 'Record ID',
      captureMode: 'Capture mode',
      prMergedAt: 'PR merged at',
      capturedAt: 'Captured at',
      anchoredAt: 'Anchored at',
      notAnchored: 'Not yet anchored',
      daysAfterMerge: (d) => `${d}d after merge`,
      bitcoinBlock: 'Bitcoin block',
      mergeCommitSha: 'Merge commit SHA',
      webFlowGpg: 'GitHub web-flow GPG',
      webFlowVerified: (fp) => `Verified · key ${fp}`,
      webFlowAbsent: 'Absent (optional; does not invalidate record)',
      webFlowInvalid: (reason) => `Invalid (${reason})`,
      upstreamState: 'Upstream state',
      upstreamUnavailableNote: 'unavailable (private, renamed, or removed — deletion not asserted)',
      checkedPrefix: 'checked',
    },
    merkleTitle: 'RFC 6962 Merkle inclusion path',
    merkleUnavailable:
      'Merkle inclusion path unavailable because the record statement is missing or the tree root could not be read.',
    merkleLeafRole: (idx, size) => `Leaf #${idx} of ${size}`,
    merkleSingleLeafRole: 'Single-leaf tree',
    merkleSingleLeafDesc: 'Leaf hash is the Merkle root directly (0 sibling steps).',
    merkleStepRole: (level) => `Step ${level} sibling`,
    merkleSignedRootRole: 'Signed root',
    merkleOk: 'RFC 6962 inclusion proof verified against signed Ledger Head',
    merkleMatchOnly: 'The path matches the supplied Merkle root, but verification failed.',
    merkleFail: 'The inclusion path does not match the supplied Merkle root.',
    diffSectionTitle: 'Verify local .diff patch',
    diffDropHint: 'Drop a local .diff or .patch file here — bytes are hashed locally and never leave your browser.',
    diffChooseBtn: 'Choose .diff file…',
    diffMatchVerdict: 'All 3 digests match',
    diffMismatchVerdict: 'Digest mismatch',
    diffClearBtn: 'Clear',
    diffAlgoMatch: 'match',
    diffAlgoMismatch: 'mismatch',
    diffComputedLabel: 'computed',
    diffExpectedLabel: 'expected',
    diffNonHashedNote: (status) =>
      `No diff digests were captured for this PR (diffStatus: ${status}); statement uses gitCommit digest fallback only.`,
  },
  footer: {
    summary: 'GitReceipt · Static client-side verification · Zero analytics · Zero server storage',
    engineDemo: 'Demo preview · synthetic showcase',
    engineReal: 'Engine: @gitreceipt/verifier-web (WebCrypto)',
  },
};

const ZH_COPY: UiCopy = {
  locale: 'zh-CN',
  pageTitle: 'GitReceipt — 可验证的外部开源 PR 凭证与零后端浏览器验证器',
  skipToContent: '跳转到主要内容',
  nav: {
    overview: '概览',
    verify: '验证',
    protocol: '协议',
    llmsInstall: 'AI 安装',
    backOverview: '概览',
    quickLookupPlaceholder: '@github-用户名',
    verifyBtn: '验证',
    offlineOn: '离线校验',
    offlineOff: '在线校验',
    offlineTitle: '开启后仅在本地核对时间戳证明，不请求外部浏览器。按用户名查询仍需访问 GitHub。',
    themeLight: '浅色',
    themeDark: '深色',
    switchThemeAria: (next) => (next === 'dark' ? '切换为深色主题' : '切换为浅色主题'),
    switchLangAria: 'Switch language to English',
  },
  hero: {
    eyebrow: '纯静态 SVG · 无需 Token · 离线可验',
    headline: '让每一次被合并的开源贡献，都有一张小票。',
    subheadline:
      '由 GitHub Actions 自动生成静态卡片，无需服务器、无需 Token，不污染 main 分支，且支持离线独立核验。',
    trackCli: '手动安装 (CLI)',
    trackAgent: 'AI 安装',
    cliBarLabel: '终端运行 · 需 Node 22+',
    copyLabel: '复制',
    copiedLabel: '已复制',
    cliMicroTrust: '无需 Token · 数据存独立分支，不改写 main',
    noNodeLinkLabel: '不想装 Node.js？复制 YAML →',
    cliUpgradeSummary: '升级已有配置',
    cliUpgradeRules: [
      '旧版只要仍处于 active 策略就不会失效，不升级也不影响现有卡片与验证。',
      '安装时带上 --dependabot，发新版后 GitHub 会自动提升级 PR，合并即可。',
      '也可在 <login>/<login> 仓库重跑下方命令原地升级（保留原有定时分钟与历史账本）。',
    ],
    cliUpgradeCommandLabel: 'CLI 升级命令',
    cliUpgradeReleaseLinkLabel: '查看最新 Release SHA →',
    agentBarLabel: 'Claude Code · Cursor · Codex · Antigravity',
    agentPrompt: agentPromptZh,
    agentMicroTrust: '完整步骤与安全边界均写在',
    agentSpecLinkLabel: 'llms-install.md',
    agentDetailsSummary: '安全规则与文档校验哈希',
    agentDetailsRules: [
      '无需配置个人 Token 或任何 Secrets，仅使用仓库内置权限。',
      '主分支只添加工作流与 README 卡片，数据保存在独立分支。',
      '工作流锁定官方 v0.3.0 发布版本，推送后自动检查配置状态。',
    ],
    verifySnapshotBtn: '验证一份快照',
    inspectSampleBtn: '查看在线示例报告',
    specimenNames: {
      receipt: '小票',
      portfolio: '代表作',
      stamp: '邮票',
      github: 'GitHub',
      emission: '光谱',
      rail: '分栏',
    },
    specimenLiveTag: (theme) => `实时 SVG · ${theme === 'dark' ? '深色' : '浅色'}`,
    specimenCaptions: {
      receipt: '348px · 深浅双色',
      portfolio: '780px · 代表作直出',
      stamp: '380px · 纪念邮票风',
      github: '780px · 深浅双色',
      emission: '780px · 深浅双色',
      rail: '780px · 深浅双色',
    },
    previewPlaceholder: '输入 GitHub 用户名，3 秒看你的小票…',
    previewBtn: '预览',
    previewLoadingBtn: '生成中…',
    previewTag: (login) => `未签名预览 · @${login}`,
    previewSavePng: '保存 PNG',
    previewSaveSvg: '下载 SVG',
    previewResetBtn: '恢复示例',
    previewOpenVerifiedBtn: '查看正式验证报告 →',
    previewEmptyNote: (login) =>
      `暂未查到 @${login} 的公开外部已合并 PR（向他人开源仓库合并 PR 后即可展示）。`,
    previewTruncatedNote: (sampled, total) =>
      `预览展示最近 ${sampled} 条（共 ${total} 条外部已合并 PR）· 按左侧安装正式版可采集全量历史并签名。`,
    previewPartialMetaNote:
      '当前网络受 GitHub 匿名接口限流，部分仓库星标暂未加载 · 按左侧安装正式版可完整采集并签名。',
    previewHintNote: '当前为实时未签名预览 · 按左侧 30 秒接入正式自动更新与防伪签名。',
    previewFromErrorBtn: (login) => `先 3 秒预览 @${login} 的小票 →`,
    modeExternal: '外部 PR 小票',
    modeAnnual: '2026 年度小票',
    modeAnnualBadge: 'NEW',
    annualPlaceholder: '输入 GitHub 用户名，3 秒打 2026 年度小票…',
    annualBtn: '生成小票',
    annualTag: (login, isSample) =>
      isSample ? '2026 年度示例 · 实时 SVG' : `2026 年度小票 · @${login}`,
    annualCopyLink: '复制链接',
    annualHintNote:
      '基于 2026 年公开 GitHub 数据实时生成 · 有外部开源 PR 可按左侧安装正式防伪版。',
    annualSampleNote:
      '在上方输入任意 GitHub 用户名，3 秒生成你的 2026 年度小票并保存高清 PNG。',
    switchToAnnualBtn: (login) => `生成 @${login} 的 2026 年度小票 →`,
    annualFooterLeft: 'mode: 2026-wrapped',
    annualFooterCaption: '348px · 深浅双色 · 支持保存 PNG',
  },
  workbench: {
    title: '在线验证',
    meta: '浏览器纯本地校验 · 文件不上传',
    loadGithubHeading: '从 GitHub 加载',
    loadGithubDesc:
      '输入 GitHub 用户名，从公开的 <span class="mono">gitreceipt-data</span> 分支读取并校验快照。',
    usernamePlaceholder: 'github 用户名',
    verifyBtn: '开始验证',
    loadingBtn: '加载中…',
    sampleCaption: '还没有自己的小票？先看一份示例：',
    sampleBtn: '加载示例快照',
    offlineHeading: '验证本地文件',
    offlineDesc:
      '拖入或选择 <span class="mono">snapshot-bundle.json</span> 或单条 PR 证明文件。文件保留在你的设备上。切换至“离线校验”可跳过联网核对时间戳。',
    dropTitle: '将 JSON 快照拖放至页面任意位置',
    dropSub: '支持 snapshot-bundle.json 与单条 PR 证明文件',
    chooseFileBtn: '选择本地文件…',
    errorTitle: '操作未完成',
    dismissBtn: '关闭',
    dragOverlayTitle: '松开鼠标以验证本地 GitReceipt JSON',
    dragOverlaySub: '支持 snapshot-bundle.json 或单条记录 export.json',
  },
  proofChain: {
    title: '为什么这张小票可信',
    meta: '五层防伪 · 浏览器纯本地校验',
    specLinkLabel: '查看完整协议文档 →',
    layers: [
      {
        num: '01',
        name: '不能本地造假',
        mechanism: 'GitHub 官方运行环境签发',
        detail:
          '只认官方工作流在 GitHub 云端为对应账号生成的快照，自己在本机跑脚本伪造无效。',
      },
      {
        num: '02',
        name: '事后改不动',
        mechanism: '签名 + 公开透明日志',
        detail:
          '每次同步都会签名并留存公开记录，哪怕只改了一个字符，验证都会直接报错。',
      },
      {
        num: '03',
        name: '支持单条分享',
        mechanism: '独立 PR 证明文件',
        detail:
          '可以只导出某一条 PR 的证明发给别人离线核验，不必暴露其余记录。',
      },
      {
        num: '04',
        name: '不能倒填日期',
        mechanism: 'OpenTimestamps 公共时间戳',
        detail:
          '通过免费的 OpenTimestamps 公共时间戳为快照摘要盖章，客观证明这份记录早于对应时间生成。',
      },
      {
        num: '05',
        name: '官方合并背书',
        mechanism: 'GitHub 官方 GPG 签名（可选）',
        detail:
          '在 GitHub 网页端合并的 PR 附带官方提交签名校验，提供额外的源头印证。',
      },
    ],
  },
  scope: {
    title: '它证明什么，不证明什么',
    meta: '透明边界',
    specLinkLabel: '详细边界与威胁模型 →',
    provesTitle: '这份小票证明',
    provesItems: [
      '展示的 PR 确实由官方工作流在 GitHub 云端采集并签名，不是本地手改的。',
      '快照内容未经事后篡改，公共时间戳确认后可证明生成时间早于对应时刻。',
      '附带官方回执的记录，确实由 GitHub 官方 GPG 密钥签署了该合并提交。',
    ],
    nonGoalsTitle: '这份小票不保证',
    nonGoalsItems: [
      '<strong>不代表完整无遗漏：</strong>只证明列出的 PR 属实，不宣称没有其他未收录或已移除的 PR。',
      '<strong>默认只收公开已合并 PR：</strong>不给代码打分或评级；安装前的历史 PR 会标注为历史回填。',
      '<strong>撤回不改写旧历史：</strong>移除某条 PR 只会让它不再出现在新小票中，不会自动擦除分支里的旧提交历史。',
    ],
  },
  compare: {
    title: '两条路径，同一份可验证账本',
    meta: '相同工作流配置 · 相同 gitreceipt-data 独立分支',
    colStage: '环节',
    colCli: '手动安装 (CLI)',
    colAgent: 'AI 安装',
    rows: [
      {
        aspect: '启动方式',
        cli: '在终端运行 npx @gitreceipt/cli@0.3.0 init',
        agent: '把 3 行提示词发给 AI 编程助手',
      },
      {
        aspect: '改动范围',
        cli: '仅写入工作流文件与 README 卡片块',
        agent: '完全相同的工作流文件与 README 卡片块',
      },
      {
        aspect: '推送之后',
        cli: 'Actions 每日在独立分支自动更新，无需 Token',
        agent: '同样的每日自动更新 + 自动检查配置状态',
      },
    ],
    localLabel: '本地验证',
    localValue: '单条 PR 或完整快照 · 无需上传文件',
  },
  report: {
    slipSubhead: '密码学验证凭条',
    grades: {
      verified: {
        label: '已验证',
        caption: '签名、采集器策略、Merkle 账本与 OpenTimestamps 公共时间戳全部通过校验。',
      },
      historical_valid: {
        label: '历史有效',
        caption: '在算法日落或采集器吊销高度之前已完成 OpenTimestamps 锚定。',
      },
      partial: {
        label: '部分验证',
        caption: '签名与快照归属已验证',
      },
      invalid: {
        label: '校验未通过',
        caption: '存在一项或多项密码学或账本完整性校验失败。',
      },
      running: {
        label: '正在验证',
        caption: '正在浏览器 Web Worker 中执行本地密码学校验…',
      },
    },
    metaContributor: '贡献者',
    metaArtifact: '凭证类型',
    artifactSnapshot: '完整快照包',
    artifactSingle: '单条记录导出',
    metaHeadSeq: '账本头序号',
    metaTrustedTime: '可信签名时间',
    metaBtcAnchor: '公共时间戳',
    metaWebFlow: 'Web-Flow GPG',
    metaCheckMode: '校验模式',
    modeOffline: '离线校验（时间戳未联网比对）',
    modeOnline: '在线浏览器核验',
    anchorChecking: '校验中…',
    anchorPending: '等待出块确认',
    anchorInvalid: '锚定证明无效',
    anchorMissing: '尚未锚定',
    webFlowVerifiedFmt: (v, t) => `${v}/${t} 已验证`,
    verifiedRecordsTotal: '已验证记录数',
    claimScopeLabel: '声明范围 · 快照成员证明',
    scopeSingle: '本记录属于指定已签快照，不代表贡献完整无遗漏。',
    scopeSnapshot: '上述记录属于本份已签快照，不代表贡献完整无遗漏。',
    scopePending: '正在核对记录是否属于已签快照…',
    scopeInvalid: '验证未通过，无法据此确认记录属于可信的已签快照。',
    barcodeCaption: '离线可验证快照指纹',
    sampleBannerTitle: '当前为合成示例数据。',
    sampleBannerBody:
      '用于在本地直观体验全部验证状态；输入真实 GitHub 用户名或拖入本地快照 JSON 即可运行完整 WebCrypto 实测校验。',
    verifyAnotherBtn: '验证另一份',
    downloadReportBtn: '导出 JSON 报告',
    shareLinkBtn: '复制分享链接',
    stepsTitle: '分步校验',
    stepsRunning: '正在 Web Worker 中运行…',
    stepsFailedFmt: (n) => `${n} 项校验未通过`,
    stepsPassedFmt: (p, t) => `已通过 ${p} / ${t} 项`,
    stepsPendingFmt: (p, pend, t) => `已通过 ${p} / ${t} 项 · ${pend} 项等待中`,
    stepsShowDetails: '展开详情',
    stepsHideDetails: '收起',
    stepTitles: {
      collector: '采集器身份与策略',
      sigstore: 'Sigstore 签名与透明日志',
      ledger: '账本与 RFC 6962 Merkle 完整性',
      anchor: 'OpenTimestamps 公共时间戳',
      receipts: 'GitHub web-flow GPG 提交回执',
      upstream: '上游仓库可达状态',
    },
    warningsTitle: '告警与说明',
    notesTitle: '状态说明',
    warningsMeta: '',
    recordsTitle: '外部已合并 PR 记录',
    recordsMeta: '点击任意记录展开 RFC 6962 Merkle 证明路径与 GPG 回执详情',
    searchPlaceholder: '按仓库名、标题或 PR 编号筛选…',
    allYears: '全部年份',
    allLanguages: '全部语言',
    yearFilterAria: '按合并年份筛选 PR',
    languageFilterAria: '按仓库语言筛选 PR',
    filterAll: (n) => `全部 (${n})`,
    filterReceipt: (n) => `含 GPG 回执 (${n})`,
    filterArchived: (n) => `已归档 (${n})`,
    filterGone: (n) => `不可访问 (${n})`,
    emptyFilter: '没有符合当前筛选条件的记录。',
    mergedPrefix: '合并于',
    tagGpgOk: 'GPG 已验',
    tagGpgInvalid: 'GPG 无效',
    tagArchived: '已归档',
    tagUnavailable: '不可访问',
    drawerScopePrefix: '诚实声明：',
    drawerScopeText: '本记录属于指定已签快照，不代表贡献完整无遗漏。',
    downloadProofBtn: '下载单条 PR 证明',
    downloadProofHint: '仅导出这条 PR 的 JSON 证明，可拖回此页离线复验。',
    downloadProofError: '无法导出这条证明，请重新加载快照后重试。',
    drawerProvenanceTitle: 'PR 与采集溯源信息',
    openOnGithub: '在 GitHub 查看',
    drawerLabels: {
      recordId: '记录 ID',
      captureMode: '采集模式',
      prMergedAt: 'PR 合并时间',
      capturedAt: '账本采集时间',
      anchoredAt: '锚定时间',
      notAnchored: '尚未完成锚定',
      daysAfterMerge: (d) => `合并后 ${d} 天`,
      bitcoinBlock: '比特币区块',
      mergeCommitSha: '合并提交 SHA',
      webFlowGpg: 'GitHub web-flow GPG',
      webFlowVerified: (fp) => `已验证 · 密钥指纹 ${fp}`,
      webFlowAbsent: '未附带（可选项，不影响记录有效性）',
      webFlowInvalid: (reason) => `校验失败（${reason}）`,
      upstreamState: '上游仓库状态',
      upstreamUnavailableNote: '不可访问（可能为私有、改名或移除，不断言已删除）',
      checkedPrefix: '探测于',
    },
    merkleTitle: 'RFC 6962 Merkle 包含证明路径',
    merkleUnavailable: '由于缺少记录声明或未能读取账本头 Merkle 根，无法生成包含路径。',
    merkleLeafRole: (idx, size) => `叶节点 #${idx} / 共 ${size}`,
    merkleSingleLeafRole: '单叶树',
    merkleSingleLeafDesc: '该叶节点哈希直接等于 Merkle 根（无需兄弟节点步骤）。',
    merkleStepRole: (level) => `第 ${level} 层兄弟哈希`,
    merkleSignedRootRole: '已签 Merkle 根',
    merkleOk: 'RFC 6962 Merkle 包含证明与已签账本头完全匹配',
    merkleMatchOnly: '路径与文件中的 Merkle 根匹配，但整体验证未通过。',
    merkleFail: '包含路径与文件中的 Merkle 根不匹配。',
    diffSectionTitle: '核对本地 .diff 补丁',
    diffDropHint: '拖入或选择本地 .diff / .patch 文件——三重哈希仅在浏览器本地计算，文件不会上传。',
    diffChooseBtn: '选择 .diff 文件…',
    diffMatchVerdict: '三重摘要全部匹配',
    diffMismatchVerdict: '摘要不匹配',
    diffClearBtn: '清除',
    diffAlgoMatch: '匹配',
    diffAlgoMismatch: '不匹配',
    diffComputedLabel: '实测',
    diffExpectedLabel: '预期',
    diffNonHashedNote: (status) =>
      `此 PR 采集时未记录补丁 diff 哈希（diffStatus: ${status}），声明仅使用 gitCommit 提交摘要回退承诺。`,
  },
  footer: {
    summary: 'GitReceipt · 纯前端静态验证 · 零统计埋点 · 零服务端存储',
    engineDemo: '示例预览 · 合成演示数据',
    engineReal: '验证引擎：@gitreceipt/verifier-web (WebCrypto)',
  },
};

export function getCopy(locale: Locale): UiCopy {
  return locale === 'zh-CN' ? ZH_COPY : EN_COPY;
}
