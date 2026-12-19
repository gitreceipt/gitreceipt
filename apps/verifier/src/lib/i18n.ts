import type { ThemeName } from '@gitreceipt/protocol';

import {
  agentPromptEn,
  CLI_EXPORT_COMMAND,
  LLMS_INSTALL_RAW_URL,
  LLMS_INSTALL_SHA256,
  SECONDARY_CLI_COMMANDS,
  type ProofLayer,
  type SecondaryCliCommand,
  type WorkflowComparisonRow,
} from './quickstart.js';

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

const agentPromptZh = (theme: ThemeName) => `请按照以下规范文档，为我的 GitHub 主页仓库（<login>/<login>）安装配置 GitReceipt v0.2.0：
${LLMS_INSTALL_RAW_URL}

在修改任何文件之前，请严格遵守：
1. 先校验文档正文 SHA-256 必须严格等于：${LLMS_INSTALL_SHA256}
2. 严守安全红线：禁止申请任何 Personal Access Token 或 Secrets、仅允许引用 SHA 锁定的官方工作流、禁止向 main 分支写入任何数据/SVG/证明文件（所有产物均由工作流写入孤儿分支 gitreceipt-data）、权限严格限定为 contents:write 与 id-token:write。
3. 执行 \`npx gitreceipt@0.2.0 init --yes --theme=${theme} --locale=zh-CN\`，完成后运行 \`npx gitreceipt@0.2.0 doctor\` 验证配置。`;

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
    readonly agentBarLabel: string;
    readonly agentPrompt: (theme: ThemeName) => string;
    readonly agentMicroTrust: string;
    readonly verifySnapshotBtn: string;
    readonly inspectSampleBtn: string;
    readonly specimenLiveTag: (theme: 'light' | 'dark') => string;
    readonly specimenNames: Readonly<Record<ThemeName, string>>;
    readonly specimenCaptions: Readonly<Record<ThemeName, string>>;
    readonly secondaryCli: readonly SecondaryCliCommand[];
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
    readonly layers: readonly ProofLayer[];
  };
  readonly scope: {
    readonly title: string;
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
    readonly stepTitles: Readonly<Record<'collector' | 'sigstore' | 'ledger' | 'anchor' | 'receipts' | 'upstream', string>>;
    readonly warningsTitle: string;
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
    llmsInstall: 'llms-install.md',
    backOverview: 'Overview',
    quickLookupPlaceholder: '@github-login',
    verifyBtn: 'Verify',
    offlineOn: 'Local BTC check',
    offlineOff: 'Online checks',
    offlineTitle: 'Skip Bitcoin explorer requests. Username lookup still connects to GitHub.',
    themeLight: 'Light',
    themeDark: 'Dark',
    switchThemeAria: (next) => `Switch to ${next} theme`,
    switchLangAria: 'Switch language to Simplified Chinese (简体中文)',
  },
  hero: {
    eyebrow: 'STATIC · ZERO-PAT · OFFLINE VERIFIABLE',
    headline: 'Show the world where your pull requests landed.',
    subheadline:
      'A static, verifiable receipt for your merged open-source PRs. Generated by GitHub Actions on an isolated branch — zero server, zero PAT, owned by you.',
    trackCli: 'Manual (CLI)',
    trackAgent: 'AI Install',
    cliBarLabel: 'Profile setup · Node >= 22.22.2',
    copyLabel: 'Copy',
    copiedLabel: 'Copied',
    cliMicroTrust: 'Zero PAT · Orphan gitreceipt-data branch · Atomic never-overwrite',
    noNodeLinkLabel: 'No Node.js? Copy the workflow YAML directly →',
    agentBarLabel: 'Prompt for Claude Code · Cursor · Codex · Antigravity',
    agentPrompt: agentPromptEn,
    agentMicroTrust: 'ZERO PAT · SHA-PINNED WORKFLOW · IDEMPOTENT --yes · 12 JSON SCHEMAS',
    verifySnapshotBtn: 'Verify a snapshot',
    inspectSampleBtn: 'Inspect live sample',
    specimenNames: { receipt: 'receipt', github: 'github', emission: 'emission', rail: 'rail' },
    specimenLiveTag: (theme) => `Live SVG · ${theme}`,
    specimenCaptions: {
      receipt: '348px archival thermal slip · sawtooth contour · digest-derived visual barcode',
      github: '780px native GitHub Primer Box · counter capsule · Linguist language dots',
      emission: '780px laboratory spectrogram · 12px-grid-snapped PR-weighted spectral lines',
      rail: '780px borderless Swiss-grid split ledger · matched 1.5px architectural rules',
    },
    secondaryCli: SECONDARY_CLI_COMMANDS,
  },
  workbench: {
    title: 'Live zero-backend verifier',
    meta: 'Web Worker · WebCrypto · Offline capable · Bundled trust roots',
    loadGithubHeading: 'Load from GitHub',
    loadGithubDesc:
      'Enter a GitHub username to fetch and verify the public snapshot from their <span class="mono">gitreceipt-data</span> orphan branch.',
    usernamePlaceholder: 'username',
    verifyBtn: 'Verify',
    loadingBtn: 'Loading…',
    sampleCaption: 'Inspect a complete v0.2 ledger with Merkle path drill-down:',
    sampleBtn: 'Load sample snapshot',
    offlineHeading: 'Verify a local file',
    offlineDesc:
      'Drop or choose a <span class="mono">snapshot-bundle.json</span> or a single PR proof. Files stay on your device. Select Local BTC check to skip explorer requests.',
    dropTitle: 'Drop JSON bundle anywhere on this page',
    dropSub: 'Supports v0.1 & v0.2 snapshot bundles and single-record exports',
    chooseFileBtn: 'Choose file…',
    errorTitle: 'Could not complete this action',
    dismissBtn: 'Dismiss',
    dragOverlayTitle: 'Drop GitReceipt JSON to verify locally',
    dragOverlaySub: 'snapshot-bundle.json or single-record export.json',
  },
  proofChain: {
    title: '5-layer cryptographic proof chain',
    meta: 'Protocol v0.2 · zero-server static verification',
    layers: [
      {
        num: '01',
        name: 'GitHub Actions OIDC',
        mechanism: 'Fulcio short-lived cert · github-hosted',
        detail:
          'Collector runs on official SHA-pinned workflow using built-in OIDC identity; asserts 5 Fulcio V2 OIDs including owner-matches-contributor.',
      },
      {
        num: '02',
        name: 'Sigstore + Transparency Log',
        mechanism: 'DSSE ECDSA-P256 · Rekor v1/v2 · RFC 3161 TSA',
        detail:
          'Ledger Head statement signed in-toto DSSE, logged in Rekor and timestamped within a strict 30-minute trusted skew window against bundled TUF roots.',
      },
      {
        num: '03',
        name: 'RFC 6962 Merkle Ledger',
        mechanism: 'RFC 8785 JCS · triple heterogeneous diff hashes',
        detail:
          'Every merged PR statement is canonically hashed into a verifiable Merkle tree bound alongside manifest, index, and retraction tombstones.',
      },
      {
        num: '04',
        name: 'Bitcoin OpenTimestamps',
        mechanism: '80-byte header PoW · ≥2 explorer cross-check',
        detail:
          'Head digest stamped across independent OTS calendars and upgraded to a mined Bitcoin block height; powers time-aware revocation and PQ time shielding.',
      },
      {
        num: '05',
        name: 'GitHub Web-Flow GPG',
        mechanism: 'Git commit SHA-1 binding · OpenPGP RSA-4096',
        detail:
          'Optional unsigned origin receipts reconstruct the exact Git commit object and verify GitHub web-flow GPG signatures outside leafDigest.',
      },
    ],
  },
  scope: {
    title: 'Honest claim scope & explicit non-goals',
    provesTitle: 'What a verified receipt proves',
    provesItems: [
      'Each displayed external PR record belongs to a Ledger Head signed on an official GitHub-hosted collector run via Sigstore OIDC.',
      'Every record\'s RFC 8785 canonical statement matches the RFC 6962 Merkle root committed in <span class="mono">head.json</span> alongside manifest, index, and tombstones.',
      'When Bitcoin-anchored, the Ledger Head existed no later than the confirmed Bitcoin block height verified by 80-byte PoW and ≥2 explorers.',
      'When a GitHub <span class="mono">web-flow</span> receipt is present, GitHub\'s GPG key signed the exact SHA-1 merge commit object.',
    ],
    nonGoalsTitle: 'Explicit non-goals & boundaries',
    nonGoalsItems: [
      '<strong>Not a claim of completeness:</strong> a snapshot proves inclusion of captured PRs, never that a contributor had no other PRs or retractions.',
      '<strong>Public external merged PRs by default:</strong> default collection records only public external <span class="mono">MERGED</span> PRs (<span class="mono">include_stats_only: false</span>); unmerged PR merge-rate stats are strictly opt-in.',
      '<strong>Retraction scope:</strong> retracting a record removes it from the active ledger and prevents future re-collection, but does not erase historical Git commits unless the orphan branch is rewritten.',
      '<strong>No arbitrary grades or vanity totals:</strong> primary metric is strictly <em>External Merged PRs</em>; optional stats are labeled unsigned.',
      '<strong>Unavailable ≠ deleted:</strong> upstream repositories marked <span class="mono">unavailable</span> may be private, renamed, DMCA-blocked, or deleted.',
      '<strong>Historical backfill honesty:</strong> PRs merged before installation carry <span class="mono">BACKFILLED_RECORD</span> noting capture time vs merge time.',
    ],
  },
  compare: {
    title: 'Two workflows, one verifiable ledger',
    meta: 'Same SHA-pinned workflow · same orphan gitreceipt-data branch',
    colStage: 'Stage',
    colCli: 'Manual Install (CLI)',
    colAgent: 'AI Install',
    rows: [
      {
        aspect: 'Entry point',
        cli: 'Interactive terminal (npx gitreceipt@0.2.0 init)',
        agent: 'Deterministic spec (llms-install.md + /llms.txt)',
      },
      {
        aspect: 'Integrity check',
        cli: 'Exact npm version pin + SHA-pinned workflow',
        agent: `SHA-256 verified document body (${LLMS_INSTALL_SHA256.slice(0, 8)}…${LLMS_INSTALL_SHA256.slice(-7)})`,
      },
      {
        aspect: 'Idempotency',
        cli: 'Re-runnable marker block (GITRECEIPT:START/END)',
        agent: 'Non-interactive --yes flag + preflight dirty-tree guard',
      },
      {
        aspect: 'Credentials & branch',
        cli: 'Zero PAT · built-in OIDC · orphan gitreceipt-data',
        agent: 'Zero PAT · built-in OIDC · orphan gitreceipt-data',
      },
      {
        aspect: 'Post-setup verification',
        cli: 'gitreceipt doctor & browser ?u=<login>',
        agent: 'gitreceipt doctor + 12 JSON Schemas + browser ?u=<login>',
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
        caption: 'Signature, collector policy, Merkle ledger, and Bitcoin anchor confirmed.',
      },
      historical_valid: {
        label: 'HISTORICAL VALID',
        caption: 'Anchored in Bitcoin before algorithm sunset or collector deprecation.',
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
    metaBtcAnchor: 'BTC Anchor',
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
    stepTitles: {
      collector: 'Collector identity',
      sigstore: 'Sigstore signature & transparency log',
      ledger: 'Ledger & Merkle tree integrity',
      anchor: 'Bitcoin OpenTimestamps anchor',
      receipts: 'GitHub web-flow origin receipts',
      upstream: 'Upstream repository status',
    },
    warningsTitle: 'Notices & warnings',
    warningsMeta: 'Plain-language explanation of verifier diagnostics',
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
      notAnchored: 'Not yet anchored in Bitcoin',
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
    llmsInstall: 'llms-install.md',
    backOverview: '概览',
    quickLookupPlaceholder: '@github-用户名',
    verifyBtn: '验证',
    offlineOn: '本地核对 BTC',
    offlineOff: '在线校验',
    offlineTitle: '开启后仅在本地核对比特币区块头。按用户名查询仍需访问 GitHub。',
    themeLight: '浅色',
    themeDark: '深色',
    switchThemeAria: (next) => (next === 'dark' ? '切换为深色主题' : '切换为浅色主题'),
    switchLangAria: 'Switch language to English',
  },
  hero: {
    eyebrow: '纯静态 · 零 PAT · 离线可核验',
    headline: '让每一次被合并的开源贡献，都有一张小票。',
    subheadline:
      '由 GitHub Actions 在独立孤儿分支自动生成，静态不裂图、零 PAT、不污染主分支，且支持脱离本项目离线核验。',
    trackCli: '手动安装 (CLI)',
    trackAgent: 'AI 安装',
    cliBarLabel: '命令行配置主页仓库 · 需 Node >= 22.22.2',
    copyLabel: '复制',
    copiedLabel: '已复制',
    cliMicroTrust: '零 PAT · 独立 gitreceipt-data 孤儿分支 · 原子化永不覆盖主分支',
    noNodeLinkLabel: '不想装 Node.js？直接复制工作流 YAML →',
    agentBarLabel: '适用于 Claude Code · Cursor · Codex · Antigravity 的指令',
    agentPrompt: agentPromptZh,
    agentMicroTrust: '零 PAT · SHA 锁定工作流 · 幂等 --yes · 12 份 JSON Schema',
    verifySnapshotBtn: '验证一份快照',
    inspectSampleBtn: '查看在线示例报告',
    specimenNames: { receipt: '小票', github: 'GitHub', emission: '光谱', rail: '分栏' },
    specimenLiveTag: (theme) => `实时 SVG · ${theme === 'dark' ? '深色' : '浅色'}`,
    specimenCaptions: {
      receipt: '348px 档案热敏凭条 · 锯齿撕纸轮廓 · 摘要生成的视觉条码',
      github: '780px GitHub 原生 Primer 面板 · 计数胶囊 · Linguist 语言圆点',
      emission: '780px 实验室光谱仪 · 12px 刻度对齐 · 按 PR 数缩放语言谱线',
      rail: '780px 无边框瑞士网格分栏账本 · 1.5px 对称建筑标线',
    },
    secondaryCli: [
      { cmd: 'npx gitreceipt@0.2.0 verify <login | file> [--offline]', desc: '校验账本、OTS 比特币锚定与 GPG 提交回执' },
      { cmd: 'npx gitreceipt@0.2.0 doctor', desc: '巡检工作流 SHA 锁定、OTS 证明与日历健康状态' },
      { cmd: CLI_EXPORT_COMMAND, desc: '导出单条 PR 的离线证明' },
    ],
  },
  workbench: {
    title: '实时零后端浏览器验证器',
    meta: 'Web Worker · WebCrypto · 支持完全离线 · 内置信任根',
    loadGithubHeading: '从 GitHub 加载',
    loadGithubDesc:
      '输入 GitHub 用户名，直接从其公开的 <span class="mono">gitreceipt-data</span> 孤儿分支拉取并校验快照。',
    usernamePlaceholder: 'github 用户名',
    verifyBtn: '开始验证',
    loadingBtn: '加载中…',
    sampleCaption: '还没有仓库？立即体验完整的 v0.2 验证报告与 Merkle 路径追踪：',
    sampleBtn: '加载示例快照',
    offlineHeading: '验证本地文件',
    offlineDesc:
      '拖入或选择 <span class="mono">snapshot-bundle.json</span> 或单条 PR 证明文件。文件保留在你的设备上。切换至“本地核对 BTC”可跳过区块浏览器请求。',
    dropTitle: '将 JSON 快照拖放至页面任意位置',
    dropSub: '兼容 v0.1 与 v0.2 快照包及单条记录导出文件',
    chooseFileBtn: '选择本地文件…',
    errorTitle: '操作未完成',
    dismissBtn: '关闭',
    dragOverlayTitle: '松开鼠标以验证本地 GitReceipt JSON',
    dragOverlaySub: '支持 snapshot-bundle.json 或单条记录 export.json',
  },
  proofChain: {
    title: '五层密码学证明链',
    meta: 'Protocol v0.2 · 零服务端静态可验证',
    layers: [
      {
        num: '01',
        name: 'GitHub Actions OIDC',
        mechanism: 'Fulcio 短期证书 · github-hosted 运行器',
        detail:
          '采集器仅在 SHA 锁定的官方工作流中运行，校验 5 项 Fulcio V2 OID 声明，强制仓库归属与贡献者一致。',
      },
      {
        num: '02',
        name: 'Sigstore 与透明日志',
        mechanism: 'DSSE ECDSA-P256 · Rekor v1/v2 · RFC 3161 TSA',
        detail:
          '使用 in-toto DSSE 签发账本头，对照内置 TUF 信任根校验 Rekor 包含证明与 30 分钟可信时间窗。',
      },
      {
        num: '03',
        name: 'RFC 6962 Merkle 账本',
        mechanism: 'RFC 8785 JCS · 三重异构 Diff 哈希',
        detail:
          '每条已合并 PR 声明经规范化后纳入 Merkle 树，并与 manifest、index 及撤回墓碑文件严格绑定。',
      },
      {
        num: '04',
        name: 'Bitcoin OpenTimestamps',
        mechanism: '80 字节区块头 PoW · ≥2 区块链浏览器交叉核验',
        detail:
          '账本头摘要提交至独立 OTS 日历并升级为比特币区块高度，支撑按高度吊销策略与抗量子时间盾。',
      },
      {
        num: '05',
        name: 'GitHub Web-Flow GPG',
        mechanism: 'Git Commit SHA-1 绑定 · OpenPGP RSA-4096',
        detail:
          '可选的无签名原始提交回执，通过重建原始 Git Commit 对象并校验 GitHub web-flow GPG 签名完成源头背书。',
      },
    ],
  },
  scope: {
    title: '诚实声明范围与明确非目标',
    provesTitle: '通过验证的凭证真正证明什么',
    provesItems: [
      '每条展示的外部 PR 记录均归属于官方 GitHub-hosted 采集器经 Sigstore OIDC 签发的账本头。',
      '每条记录的 RFC 8785 规范化声明均严格匹配 <span class="mono">head.json</span> 中的 RFC 6962 Merkle 根，以及 manifest、index 与撤回墓碑。',
      '当比特币锚定已确认时，账本头摘要的存在时间不晚于经 80 字节 PoW 与 ≥2 个浏览器核验的比特币区块高度。',
      '当附带 GitHub <span class="mono">web-flow</span> 回执时，GitHub 官方 GPG 密钥确实签署了对应 SHA-1 合并提交对象。',
    ],
    nonGoalsTitle: '明确非目标与边界',
    nonGoalsItems: [
      '<strong>不构成完整性声明：</strong>验证仅证明记录属于该已签快照，绝不声称贡献者没有其他未收录或已撤回的 PR。',
      '<strong>默认仅采集公开外部已合并 PR：</strong>默认仅收集公开的外部 <span class="mono">MERGED</span> PR（<span class="mono">include_stats_only: false</span>）；未合并 PR 与合并率统计为显式按需开启。',
      '<strong>撤回（Retract）边界：</strong>撤回记录会将其移出活跃账本并阻止后续重新采集，但不会擦除孤儿分支的既有 Git 历史提交（除非主动重写分支历史）。',
      '<strong>不做游戏化评级与虚荣指标：</strong>主指标严格限定为<em>外部已合并 PR</em>，可选统计数据均明确标注未签名。',
      '<strong>不可访问 ≠ 仓库被删除：</strong>标记为 <span class="mono">unavailable</span> 的上游仓库可能是转为私有、改名、DMCA 屏蔽或删除。',
      '<strong>历史回填透明标注：</strong>安装前已合并的 PR 会标记 <span class="mono">BACKFILLED_RECORD</span>，如实区分采集时间与合并时间。',
    ],
  },
  compare: {
    title: '两条路径，同一份可验证账本',
    meta: '相同 SHA 锁定工作流 · 相同 gitreceipt-data 孤儿分支',
    colStage: '环节',
    colCli: '手动安装 (CLI)',
    colAgent: 'AI 安装',
    rows: [
      {
        aspect: '接入入口',
        cli: '交互式终端命令（npx gitreceipt@0.2.0 init）',
        agent: '确定性安装协议（llms-install.md + /llms.txt）',
      },
      {
        aspect: '完整性校验',
        cli: '精确 npm 版本号 + 40 位 SHA 锁定工作流',
        agent: `文档正文 SHA-256 校验（${LLMS_INSTALL_SHA256.slice(0, 8)}…${LLMS_INSTALL_SHA256.slice(-7)}）`,
      },
      {
        aspect: '幂等与安全',
        cli: '可重复更新标记块（GITRECEIPT:START/END）',
        agent: '非交互 --yes 参数 + 脏工作区前置拦截',
      },
      {
        aspect: '凭据与分支',
        cli: '零 PAT · 内置 OIDC · 独立 gitreceipt-data 分支',
        agent: '零 PAT · 内置 OIDC · 独立 gitreceipt-data 分支',
      },
      {
        aspect: '安装后验证',
        cli: 'gitreceipt doctor 与浏览器 ?u=<login>',
        agent: 'gitreceipt doctor + 12 份 JSON Schema + 浏览器 ?u=<login>',
      },
    ],
    localLabel: '本地验真',
    localValue: '单条 PR 或完整快照 · 无需上传文件',
  },
  report: {
    slipSubhead: '密码学验证凭条',
    grades: {
      verified: {
        label: '已验证',
        caption: '签名、采集器策略、Merkle 账本与比特币锚定全部通过校验。',
      },
      historical_valid: {
        label: '历史有效',
        caption: '在算法日落或采集器吊销高度之前已完成比特币区块锚定。',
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
    metaBtcAnchor: 'BTC 锚定',
    metaWebFlow: 'Web-Flow GPG',
    metaCheckMode: '校验模式',
    modeOffline: '本地校验（BTC 未联网比对）',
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
    stepsTitle: '分步密码学校验',
    stepsRunning: '正在 Web Worker 中运行…',
    stepsFailedFmt: (n) => `${n} 项校验未通过`,
    stepsPassedFmt: (p, t) => `已通过 ${p} / ${t} 项`,
    stepTitles: {
      collector: '采集器身份与策略',
      sigstore: 'Sigstore 签名与透明日志',
      ledger: '账本与 RFC 6962 Merkle 完整性',
      anchor: 'Bitcoin OpenTimestamps 锚定',
      receipts: 'GitHub web-flow GPG 提交回执',
      upstream: '上游仓库可达状态',
    },
    warningsTitle: '提示与告警说明',
    warningsMeta: '将底层诊断码转译为通俗可读的信任说明',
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
      anchoredAt: '比特币锚定时间',
      notAnchored: '尚未完成比特币区块锚定',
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
