import { spawnSync } from 'node:child_process';

import {
  DEFAULT_POLICY_VERSION,
  DEFAULT_THEME,
  SCHEMA_URIS,
  SUPPORTED_THEMES,
  type Manifest,
  type ProofIndex,
  type ProofIndexEntry,
  type StatsOnlyLedger,
} from '@gitreceipt/protocol';
import { describe, expect, it } from 'vitest';

import {
  EMISSION_PALETTES,
  GITHUB_PALETTES,
  RAIL_PALETTES,
  RECEIPT_PALETTES,
  aggregateTopRepos,
  applyDisplayFilters,
  computeUnsignedStats,
  escapeXml,
  formatFeaturedPrsCollapsibleBlock,
  formatSafeText,
  measureDisplayWidth,
  renderCards,
  sanitizeText,
  truncateByDisplayWidth,
  validateSvgSafety,
} from './index.js';

function relativeLuminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  const channels = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (channels[0] ?? 0) + 0.7152 * (channels[1] ?? 0) + 0.0722 * (channels[2] ?? 0);
}

function contrastRatio(fg: string, bg: string): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

const HAS_XMLLINT = (() => {
  const probe = spawnSync('xmllint', ['--version'], { stdio: 'ignore' });
  const err = probe.error as NodeJS.ErrnoException | undefined;
  return err?.code !== 'ENOENT';
})();

const PYTHON_XML_CHECK =
  'import sys, xml.etree.ElementTree as ET; ET.fromstring(sys.stdin.read())';

function assertWellFormedXml(svg: string): void {
  const result = HAS_XMLLINT
    ? spawnSync('xmllint', ['--noout', '-'], { input: svg, encoding: 'utf8' })
    : spawnSync('python3', ['-c', PYTHON_XML_CHECK], { input: svg, encoding: 'utf8' });

  if (result.error !== undefined) {
    throw result.error;
  }
  const parserName = HAS_XMLLINT ? 'xmllint' : 'python3 ElementTree';
  expect(result.status, `${parserName} stderr: ${result.stderr}`).toBe(0);
}

function makeEntry(overrides: Partial<ProofIndexEntry> & { recordId: string }): ProofIndexEntry {
  return {
    repoFullName: 'org/awesome-repo',
    repoId: 1001,
    repoCreatedAt: '2020-01-01T00:00:00Z',
    isFork: false,
    starsAtCapture: 1500,
    primaryLanguage: 'TypeScript',
    prNumber: 42,
    title: 'fix: handle edge case cleanly',
    state: 'MERGED',
    createdAt: '2026-11-01T10:00:00Z',
    mergedAt: '2026-11-02T10:00:00Z', // 24h
    additions: 40,
    deletions: 12,
    authorAssociation: 'CONTRIBUTOR',
    selfMerged: false,
    attested: false,
    anchorStatus: 'none',
    bitcoinBlockHeight: null,
    hasWebFlowReceipt: false,
    upstreamStatus: 'alive',
    upstreamDetail: 'ok',
    recordPath: `ledger/records/${overrides.recordId}.json`,
    ...overrides,
  };
}

function makeManifest(overrides?: {
  generatedAt?: string;
  attestationMode?: Manifest['attestationMode'];
  login?: string;
  backfillCompleted?: boolean;
  backfillProgress?: { discovered: number; processed: number };
  displayFilters?: Partial<Manifest['displayFilters']>;
}): Manifest {
  return {
    schema: SCHEMA_URIS.manifest,
    generatedAt: overrides?.generatedAt ?? '2026-12-18T02:00:00Z',
    attestationMode: overrides?.attestationMode ?? 'p0-collected',
    contributor: {
      userId: 12345678,
      login: overrides?.login ?? 'alice',
    },
    syncState: {
      backfillCompleted: overrides?.backfillCompleted ?? true,
      backfillCursorYear: null,
      backfillProgress: overrides?.backfillProgress ?? { discovered: 5, processed: 5 },
      lastIncrementalCursor: '2026-12-18T02:00:00Z',
      lastHeartbeatAt: '2026-12-18T02:00:00Z',
      lastProbeAt: '2026-12-18T02:00:00Z',
    },
    stats: {
      totalExternalMergedPRs: 5,
      attestedMergedPRs: 0,
      retainedUnverifiedCount: 0,
      uniqueExternalRepos: 3,
      anchoredRecords: 0,
      pendingAnchorRecords: 0,
      upstreamAliveRepos: 3,
      upstreamArchivedRepos: 0,
      upstreamGoneRepos: 0,
      latestConfirmedBitcoinBlock: null,
    },
    displayFilters: {
      theme: DEFAULT_THEME,
      minStars: 0,
      topRepos: 5,
      excludeSelfMerged: true,
      blacklistedRepoIds: [],
      showStats: false,
      shownCount: 5,
      collectedCount: 5,
      attestedCount: 0,
      ...overrides?.displayFilters,
    },
    policyVersion: DEFAULT_POLICY_VERSION,
  };
}

function makeStatsOnly(): StatsOnlyLedger {
  return {
    schema: SCHEMA_URIS.statsOnly,
    generatedAt: '2026-12-18T02:00:00Z',
    entries: [
      {
        nodeId: 'PR_closed_1',
        repoFullName: 'org/alpha',
        repoId: 1001,
        starsAtCapture: 1500,
        primaryLanguage: 'TypeScript',
        prNumber: 90,
        title: 'chore: superseded experiment',
        state: 'CLOSED',
        createdAt: '2026-10-01T00:00:00Z',
        closedAt: '2026-10-05T00:00:00Z',
        additions: 10,
        deletions: 5,
        authorAssociation: 'CONTRIBUTOR',
        attested: false,
        recordPath: null,
      },
      {
        nodeId: 'PR_open_1',
        repoFullName: 'org/alpha',
        repoId: 1001,
        starsAtCapture: 1500,
        primaryLanguage: 'TypeScript',
        prNumber: 91,
        title: 'feat: draft work in progress',
        state: 'OPEN',
        createdAt: '2026-12-15T00:00:00Z',
        closedAt: null,
        additions: 22,
        deletions: 4,
        authorAssociation: 'CONTRIBUTOR',
        attested: false,
        recordPath: null,
      },
      {
        nodeId: 'PR_open_2',
        repoFullName: 'org/beta',
        repoId: 1002,
        starsAtCapture: 500,
        primaryLanguage: 'Rust',
        prNumber: 92,
        title: 'feat: streaming parser',
        state: 'OPEN',
        createdAt: '2026-12-16T00:00:00Z',
        closedAt: null,
        additions: 55,
        deletions: 8,
        authorAssociation: 'CONTRIBUTOR',
        attested: false,
        recordPath: null,
      },
    ],
    summary: {
      openCount: 2,
      closedUnmergedCount: 1,
      mergedCountAtGeneration: 4,
      mergeRate: 0.8,
      medianMergeTimeHours: 12,
    },
  };
}

function sampleIndex(): ProofIndex {
  return [
    makeEntry({
      recordId: 'PR_1',
      repoId: 1001,
      repoFullName: 'vercel/next.js',
      starsAtCapture: 125_000,
      primaryLanguage: 'TypeScript',
      createdAt: '2026-11-01T00:00:00Z',
      mergedAt: '2026-11-01T06:00:00Z', // 6h
    }),
    makeEntry({
      recordId: 'PR_2',
      repoId: 1001,
      repoFullName: 'vercel/next.js',
      starsAtCapture: 125_000,
      primaryLanguage: 'TypeScript',
      createdAt: '2026-11-05T00:00:00Z',
      mergedAt: '2026-11-05T18:00:00Z', // 18h
    }),
    makeEntry({
      recordId: 'PR_3',
      repoId: 1002,
      repoFullName: 'tokio-rs/tokio',
      starsAtCapture: 28_400,
      primaryLanguage: 'Rust',
      createdAt: '2026-11-10T00:00:00Z',
      mergedAt: '2026-11-12T00:00:00Z', // 48h
    }),
    makeEntry({
      recordId: 'PR_4',
      repoId: 1003,
      repoFullName: 'small-org/tiny-util',
      starsAtCapture: 45,
      primaryLanguage: 'Go',
      createdAt: '2026-11-15T00:00:00Z',
      mergedAt: '2026-11-15T12:00:00Z', // 12h
    }),
  ];
}

function makeManyRepoIndex(repoCount: number): ProofIndex {
  const langs = ['Python', 'TypeScript', 'Go', 'Swift', 'Rust', 'Java', 'Kotlin', 'C++', 'Ruby', 'Zig'];
  const entries: ProofIndexEntry[] = [];
  for (let i = 0; i < repoCount; i += 1) {
    const repoId = 5000 + i;
    const status = i === 2 ? 'archived' : i === 3 ? 'gone' : 'alive';
    const prs = i === 0 ? 3 : i === 1 ? 2 : 1;
    for (let j = 0; j < prs; j += 1) {
      entries.push(
        makeEntry({
          recordId: `PR_many_${i}_${j}`,
          repoId,
          repoFullName: `org-${i + 1}/project-${String(i + 1).padStart(2, '0')}`,
          starsAtCapture: (repoCount - i) * 420,
          primaryLanguage: langs[i % langs.length] ?? null,
          upstreamStatus: status,
          upstreamDetail: status === 'alive' ? 'ok' : status === 'archived' ? 'archived' : 'private_or_deleted',
        }),
      );
    }
  }
  return entries;
}

describe('escape, sanitize, and display-width truncation', () => {
  it('escapes all XML special characters and neutralizes CDATA breakout', () => {
    expect(escapeXml(`<script>&"'</script>]]>`)).toBe(
      '&lt;script&gt;&amp;&quot;&#39;&lt;/script&gt;]]&gt;',
    );
  });

  it('strips ASCII/C1 control chars, bidi overrides, and unpaired surrogates while preserving valid emoji', () => {
    const hostile =
      'good\x00\x07\x1B\x7F\u0085\u200E\u200F\u202A\u202B\u202C\u202D\u202E\u2066\u2067\u2068\u2069\uD800name\uDC00\t\n  ok🚀';
    const cleaned = sanitizeText(hostile);
    expect(cleaned).toBe('goodname ok🚀');
  });

  it('truncates CJK and ZWJ emoji clusters by visual width without breaking surrogate pairs or entities', () => {
    const cjk = '开源社区/这是一个非常长的中文仓库名称测试';
    expect(measureDisplayWidth('中文')).toBe(4);
    const truncatedCjk = truncateByDisplayWidth(cjk, 12);
    expect(truncatedCjk.endsWith('…')).toBe(true);
    expect(measureDisplayWidth(truncatedCjk)).toBeLessThanOrEqual(12);

    const emojiRepo = 'org/rocket🚀👨‍👩‍👧‍👦🎉test-long-name';
    const truncatedEmoji = truncateByDisplayWidth(emojiRepo, 14);
    expect(truncatedEmoji.endsWith('…')).toBe(true);
    expect(measureDisplayWidth(truncatedEmoji)).toBeLessThanOrEqual(14);
    expect(sanitizeText(truncatedEmoji)).toBe(truncatedEmoji);

    const entityEdge = 'a&b&c&d&e&f';
    const safe = formatSafeText(entityEdge, 6);
    expect(safe).toBe('a&amp;b&amp;c…');
    expect(safe).not.toMatch(/&[a-z#0-9]*…$/i);
  });
});

describe('renderCards across all 4 themes (light & dark)', () => {
  for (const theme of SUPPORTED_THEMES) {
    it(`renders safe, well-formed, distinct light and dark SVGs for theme "${theme}"`, () => {
      const manifest = makeManifest({ displayFilters: { theme } });
      const index = sampleIndex();
      const { lightSvg, darkSvg, appliedFilters } = renderCards({
        manifest,
        index,
        theme,
      });

      expect(appliedFilters.activeTotal).toBe(4);
      expect(appliedFilters.shownCount).toBe(4);
      expect(appliedFilters.disclosureText).toBeNull();

      expect(validateSvgSafety(lightSvg)).toEqual({ ok: true });
      expect(validateSvgSafety(darkSvg)).toEqual({ ok: true });
      assertWellFormedXml(lightSvg);
      assertWellFormedXml(darkSvg);
      expect(lightSvg).not.toBe(darkSvg);

      const expectedWidth = theme === 'receipt' ? 348 : theme === 'stamp' ? 380 : 780;

      for (const svg of [lightSvg, darkSvg]) {
        expect(svg).toContain(`width="${expectedWidth}"`);
        expect(svg).toMatch(/External Merged PRs/i);
        expect(svg).not.toMatch(/\bContributions\b/i);

        // Repos and star counts rendered
        expect(svg).toContain('vercel/next.js');
        expect(svg).toContain('tokio-rs/tokio');
        expect(svg).toContain('small-org/tiny-util');
        expect(svg).toContain('125k');
        expect(svg).toContain('28.4k');

        // Sync date and mode rendered, never "Stale"
        expect(svg).toContain('2026-12-18');
        expect(svg).toMatch(/\bCollected\b/i);
        expect(svg).not.toMatch(/P0 Collected/i);
        expect(svg).not.toMatch(/\bStale\b/i);

        // Zero nested KPI cards, zero progress bars, zero yellow SaaS pills, zero Unicode star glyphs
        expect(svg).not.toContain('TOP EXTERNAL REPOSITORIES');
        expect(svg).not.toContain('#fff8c5');
        expect(svg).not.toContain('#272115');
        expect(svg).not.toContain('\u2605');

        // Zero external HTTP(S) URLs outside the SVG XML namespace
        const withoutXmlns = svg.replace('xmlns="http://www.w3.org/2000/svg"', '');
        expect(withoutXmlns).not.toMatch(/https?:\/\//i);
      }
    });
  }

  it('produces structurally distinct artifacts across receipt, github, emission, and rail themes', () => {
    const manifest = makeManifest({ attestationMode: 'p1-attested' });
    const index = sampleIndex();
    const headMeta = { headSeq: 12, headDigestPrefix: '89adabfc99112233' };

    const receipt = renderCards({ manifest, index, theme: 'receipt', headMeta });
    const github = renderCards({ manifest, index, theme: 'github', headMeta });
    const emission = renderCards({ manifest, index, theme: 'emission', headMeta });
    const rail = renderCards({ manifest, index, theme: 'rail', headMeta });

    // Receipt: 348px narrow archival paper with inset sawtooth path, crimson stamp, and vector barcode
    expect(receipt.lightSvg).toContain('width="348"');
    expect(receipt.lightSvg).toContain('<path d="M 0.75 6.75 L ');
    expect(receipt.lightSvg).toContain('fill="#faf7f0"');
    expect(receipt.darkSvg).toContain('fill="#151619"');
    expect(receipt.lightSvg).toContain('fill="#b42318">SIGSTORE · HEAD #12</text>');
    expect(receipt.darkSvg).toContain('fill="#f07167">SIGSTORE · HEAD #12</text>');
    expect(receipt.lightSvg).toContain('89AD-ABFC · HEAD-012');

    // GitHub: 780px native Box with 6px radius, 44px header, octicon, x=188 pill, and authored star path
    expect(github.lightSvg).toContain('width="780"');
    expect(github.lightSvg).toContain('rx="6"');
    expect(github.lightSvg).toContain('height="44" fill="#f6f8fa"');
    expect(github.darkSvg).toContain('height="44" fill="#161b22"');
    expect(github.lightSvg).toContain('<rect x="188" y="13.5"');
    expect(github.lightSvg).toContain('2 merged');
    expect(github.lightSvg).toContain('Attested · #12 · 89adabfc');
    expect(github.lightSvg).toContain('M8 .25a.75.75');

    // Emission: 780px spectrogram plate with millimeter rail band and doubled sodium-gold lead line
    expect(emission.lightSvg).toContain('width="780"');
    expect(emission.lightSvg).toContain('fill="#f7f6f2"');
    expect(emission.darkSvg).toContain('fill="#0f1115"');
    expect(emission.lightSvg).toContain('y="34" width="778" height="54" fill="#efede6"');
    expect(emission.lightSvg).toContain('stroke="#8f5400" stroke-width="1.5"');
    expect(emission.darkSvg).toContain('stroke="#f5c451" stroke-width="1.5"');
    expect(emission.lightSvg).toContain('SIGSTORE HEAD #12 · 89adabfc');
    expect(emission.lightSvg).toContain('M6 0.75L7.55 4.15');

    // Rail: 780px borderless architectural split ledger with matched top & bottom 1.5px rules and x=204 seam
    expect(rail.lightSvg).toContain('width="780"');
    const railLightHeight = Number.parseInt(/height="(\d+)"/.exec(rail.lightSvg)?.[1] ?? '0', 10);
    const railDarkHeight = Number.parseInt(/height="(\d+)"/.exec(rail.darkSvg)?.[1] ?? '0', 10);
    expect(rail.lightSvg).toContain('<line x1="0" y1="1" x2="780" y2="1" stroke="#18181b" stroke-width="1.5"/>');
    expect(rail.lightSvg).toContain(
      `<line x1="0" y1="${railLightHeight - 1}" x2="780" y2="${railLightHeight - 1}" stroke="#18181b" stroke-width="1.5"/>`,
    );
    expect(rail.darkSvg).toContain('<line x1="0" y1="1" x2="780" y2="1" stroke="#e6edf3" stroke-width="1.5"/>');
    expect(rail.darkSvg).toContain(
      `<line x1="0" y1="${railDarkHeight - 1}" x2="780" y2="${railDarkHeight - 1}" stroke="#e6edf3" stroke-width="1.5"/>`,
    );
    expect(rail.lightSvg).toContain('<line x1="204" y1="16" x2="204"');
    expect(rail.lightSvg).not.toContain('rx="6"');
    expect(rail.lightSvg).toContain('GITRECEIPT · ZERO-PAT STATIC LEDGER');
    expect(rail.lightSvg).toContain('M6 0.75L7.55 4.15');
  });

  it('enforces finish-review geometry invariants: inset receipt sawtooth, wider repo budget, 12px emission grid snap, proportional bars, and WCAG AA contrast >= 4.5:1', () => {
    // 1. Receipt sawtooth coordinates strictly inset inside [0.5, W-0.5] x [0.5, H-0.5] & real 34-char repo fits untruncated
    const longNameIndex: ProofIndex = [
      makeEntry({
        recordId: 'PR_baas_1',
        repoId: 3001,
        repoFullName: 'pur1fying/blue_archive_auto_script',
        starsAtCapture: 1600,
        primaryLanguage: 'Python',
      }),
      makeEntry({
        recordId: 'PR_baas_2',
        repoId: 3001,
        repoFullName: 'pur1fying/blue_archive_auto_script',
        starsAtCapture: 1600,
        primaryLanguage: 'Python',
      }),
    ];
    const receiptSvg = renderCards({
      manifest: makeManifest({ displayFilters: { theme: 'receipt' } }),
      index: longNameIndex,
      theme: 'receipt',
    }).lightSvg;
    expect(receiptSvg).toContain('>pur1fying/blue_archive_auto_script</text>');

    const receiptHeight = Number.parseInt(/height="(\d+)"/.exec(receiptSvg)?.[1] ?? '0', 10);
    const pathMatch = /<path d="([^"]+)"/.exec(receiptSvg);
    expect(pathMatch).not.toBeNull();
    const coordPairs = Array.from((pathMatch?.[1] ?? '').matchAll(/[ML]\s+([\d.]+)\s+([\d.]+)/g));
    expect(coordPairs.length).toBeGreaterThan(50);
    for (const pair of coordPairs) {
      const x = Number.parseFloat(pair[1] ?? '0');
      const y = Number.parseFloat(pair[2] ?? '0');
      expect(x).toBeGreaterThanOrEqual(0.5);
      expect(x).toBeLessThanOrEqual(347.5);
      expect(y).toBeGreaterThanOrEqual(0.5);
      expect(y).toBeLessThanOrEqual(receiptHeight - 0.5);
    }

    // 2. Emission x-coordinates snap strictly to 12px millimeter tick grid (x - 24) % 12 === 0 for 1..20 repos
    for (const count of [1, 2, 3, 4, 5, 12, 20]) {
      const emSvg = renderCards({
        manifest: makeManifest({ displayFilters: { theme: 'emission', topRepos: count } }),
        index: makeManyRepoIndex(count),
        theme: 'emission',
      }).lightSvg;
      // Non-lead spectral lines (stroke-width="1.25", y2="88")
      const singleLines = Array.from(
        emSvg.matchAll(/<line x1="(\d+)" y1="(\d+)" x2="(\d+)" y2="88" stroke="[^"]+" stroke-width="1\.25"/g),
      );
      expect(singleLines.length).toBe(Math.max(0, count - 1));
      for (const m of singleLines) {
        const x = Number.parseInt(m[1] ?? '0', 10);
        expect((x - 24) % 12).toBe(0);
      }
      // Lead PR label center & all below-rail code labels
      const leadLabel = /<text x="(\d+)" y="\d+" text-anchor="middle"[^>]*>\d+ PRs?<\/text>/.exec(emSvg);
      expect(leadLabel).not.toBeNull();
      expect((Number.parseInt(leadLabel?.[1] ?? '0', 10) - 24) % 12).toBe(0);

      const codeLabels = Array.from(emSvg.matchAll(/<text x="(\d+)" y="99" text-anchor="middle"/g));
      for (const m of codeLabels) {
        expect((Number.parseInt(m[1] ?? '0', 10) - 24) % 12).toBe(0);
      }
    }

    // 3. Emission non-lead line heights scale proportionally with PR count and attenuate gone repos
    const weightedIndex: ProofIndex = [
      ...Array.from({ length: 8 }, (_, k) =>
        makeEntry({ recordId: `w_lead_${k}`, repoId: 7001, repoFullName: 'a/lead', primaryLanguage: 'Python' }),
      ),
      ...Array.from({ length: 6 }, (_, k) =>
        makeEntry({ recordId: `w_high_${k}`, repoId: 7002, repoFullName: 'b/high', primaryLanguage: 'TypeScript' }),
      ),
      ...Array.from({ length: 2 }, (_, k) =>
        makeEntry({ recordId: `w_mid_${k}`, repoId: 7003, repoFullName: 'c/mid', primaryLanguage: 'Go' }),
      ),
      ...Array.from({ length: 2 }, (_, k) =>
        makeEntry({
          recordId: `w_gone_${k}`,
          repoId: 7004,
          repoFullName: 'd/gone',
          primaryLanguage: 'Swift',
          upstreamStatus: 'gone',
          upstreamDetail: 'private_or_deleted',
        }),
      ),
    ];
    const weightedEm = renderCards({
      manifest: makeManifest({ displayFilters: { theme: 'emission', topRepos: 5 } }),
      index: weightedIndex,
      theme: 'emission',
    }).lightSvg;
    const nonLeadY1s = Array.from(
      weightedEm.matchAll(/<line x1="\d+" y1="(\d+)" x2="\d+" y2="88" stroke="[^"]+" stroke-width="1\.25"/g),
    ).map((m) => Number.parseInt(m[1] ?? '88', 10));
    expect(nonLeadY1s.length).toBe(3);
    const [highY1, midY1, goneY1] = nonLeadY1s;
    expect(88 - (highY1 ?? 88)).toBeGreaterThan(88 - (midY1 ?? 88)); // 6 PRs taller than 2 PRs
    expect(88 - (midY1 ?? 88)).toBeGreaterThan(88 - (goneY1 ?? 88)); // alive 2 PRs taller than gone 2 PRs
    expect(88 - (goneY1 ?? 88)).toBeGreaterThanOrEqual(10);

    // 4. WCAG AA contrast >= 4.5:1 for all text tokens across all 4 shipped theme palettes (light & dark)
    const contrastChecks: readonly [string, string, string][] = [
      // receipt
      ['receipt.light ink', RECEIPT_PALETTES.light.ink, RECEIPT_PALETTES.light.paper],
      ['receipt.light secondary', RECEIPT_PALETTES.light.secondary, RECEIPT_PALETTES.light.paper],
      ['receipt.light muted', RECEIPT_PALETTES.light.muted, RECEIPT_PALETTES.light.paper],
      ['receipt.light stamp', RECEIPT_PALETTES.light.stamp, RECEIPT_PALETTES.light.paper],
      ['receipt.dark ink', RECEIPT_PALETTES.dark.ink, RECEIPT_PALETTES.dark.paper],
      ['receipt.dark secondary', RECEIPT_PALETTES.dark.secondary, RECEIPT_PALETTES.dark.paper],
      ['receipt.dark muted', RECEIPT_PALETTES.dark.muted, RECEIPT_PALETTES.dark.paper],
      ['receipt.dark stamp', RECEIPT_PALETTES.dark.stamp, RECEIPT_PALETTES.dark.paper],
      // github
      ['github.light ink', GITHUB_PALETTES.light.ink, GITHUB_PALETTES.light.bg],
      ['github.light ink/header', GITHUB_PALETTES.light.ink, GITHUB_PALETTES.light.headerBg],
      ['github.light secondary', GITHUB_PALETTES.light.secondary, GITHUB_PALETTES.light.bg],
      ['github.light secondary/header', GITHUB_PALETTES.light.secondary, GITHUB_PALETTES.light.headerBg],
      ['github.light muted', GITHUB_PALETTES.light.muted, GITHUB_PALETTES.light.bg],
      ['github.light purple', GITHUB_PALETTES.light.purple, GITHUB_PALETTES.light.bg],
      ['github.dark ink', GITHUB_PALETTES.dark.ink, GITHUB_PALETTES.dark.bg],
      ['github.dark ink/header', GITHUB_PALETTES.dark.ink, GITHUB_PALETTES.dark.headerBg],
      ['github.dark secondary', GITHUB_PALETTES.dark.secondary, GITHUB_PALETTES.dark.bg],
      ['github.dark secondary/header', GITHUB_PALETTES.dark.secondary, GITHUB_PALETTES.dark.headerBg],
      ['github.dark muted', GITHUB_PALETTES.dark.muted, GITHUB_PALETTES.dark.bg],
      ['github.dark purple', GITHUB_PALETTES.dark.purple, GITHUB_PALETTES.dark.bg],
      // emission
      ['emission.light ink', EMISSION_PALETTES.light.ink, EMISSION_PALETTES.light.bg],
      ['emission.light secondary', EMISSION_PALETTES.light.secondary, EMISSION_PALETTES.light.bg],
      ['emission.light secondary/band', EMISSION_PALETTES.light.secondary, EMISSION_PALETTES.light.bandBg],
      ['emission.light muted', EMISSION_PALETTES.light.muted, EMISSION_PALETTES.light.bg],
      ['emission.light muted/band', EMISSION_PALETTES.light.muted, EMISSION_PALETTES.light.bandBg],
      ['emission.light leadGold', EMISSION_PALETTES.light.leadGold, EMISSION_PALETTES.light.bg],
      ['emission.light leadGold/band', EMISSION_PALETTES.light.leadGold, EMISSION_PALETTES.light.bandBg],
      ['emission.dark ink', EMISSION_PALETTES.dark.ink, EMISSION_PALETTES.dark.bg],
      ['emission.dark secondary', EMISSION_PALETTES.dark.secondary, EMISSION_PALETTES.dark.bg],
      ['emission.dark secondary/band', EMISSION_PALETTES.dark.secondary, EMISSION_PALETTES.dark.bandBg],
      ['emission.dark muted', EMISSION_PALETTES.dark.muted, EMISSION_PALETTES.dark.bg],
      ['emission.dark muted/band', EMISSION_PALETTES.dark.muted, EMISSION_PALETTES.dark.bandBg],
      ['emission.dark leadGold', EMISSION_PALETTES.dark.leadGold, EMISSION_PALETTES.dark.bg],
      ['emission.dark leadGold/band', EMISSION_PALETTES.dark.leadGold, EMISSION_PALETTES.dark.bandBg],
      // rail
      ['rail.light ink', RAIL_PALETTES.light.ink, RAIL_PALETTES.light.canvas],
      ['rail.light secondary', RAIL_PALETTES.light.secondary, RAIL_PALETTES.light.canvas],
      ['rail.light muted', RAIL_PALETTES.light.muted, RAIL_PALETTES.light.canvas],
      ['rail.dark ink', RAIL_PALETTES.dark.ink, RAIL_PALETTES.dark.canvas],
      ['rail.dark secondary', RAIL_PALETTES.dark.secondary, RAIL_PALETTES.dark.canvas],
      ['rail.dark muted', RAIL_PALETTES.dark.muted, RAIL_PALETTES.dark.canvas],
    ];
    for (const [label, fg, bg] of contrastChecks) {
      expect(contrastRatio(fg, bg), `${label} (${fg} on ${bg})`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('renders a deterministic Code-128-style barcode in receipt theme with crisp 1..3-unit bar widths', () => {
    const manifest = makeManifest({ attestationMode: 'p1-attested' });
    const index = sampleIndex();

    const runA1 = renderCards({
      manifest,
      index,
      theme: 'receipt',
      headMeta: { headSeq: 12, headDigestPrefix: '89adabfc' },
    }).lightSvg;
    const runA2 = renderCards({
      manifest,
      index,
      theme: 'receipt',
      headMeta: { headSeq: 12, headDigestPrefix: '89adabfc' },
    }).lightSvg;
    const runB = renderCards({
      manifest,
      index,
      theme: 'receipt',
      headMeta: { headSeq: 12, headDigestPrefix: 'deadbeef' },
    }).lightSvg;
    const runFallback1 = renderCards({
      manifest: makeManifest({ attestationMode: 'p0-collected' }),
      index,
      theme: 'receipt',
      headMeta: null,
    }).lightSvg;
    const runFallback2 = renderCards({
      manifest: makeManifest({ attestationMode: 'p0-collected' }),
      index,
      theme: 'receipt',
      headMeta: null,
    }).lightSvg;

    const extractBars = (svg: string): string[] =>
      Array.from(svg.matchAll(/<rect x="([^"]+)" y="\d+" width="([^"]+)" height="30" fill="[^"]+"\/>/g)).map(
        (m) => `${m[1]}:${m[2]}`,
      );

    const barsA1 = extractBars(runA1);
    const barsA2 = extractBars(runA2);
    const barsB = extractBars(runB);
    const barsFallback1 = extractBars(runFallback1);
    const barsFallback2 = extractBars(runFallback2);

    expect(barsA1.length).toBe(30);
    expect(barsA1).toEqual(barsA2);
    expect(barsA1).not.toEqual(barsB);
    expect(barsFallback1.length).toBe(30);
    expect(barsFallback1).toEqual(barsFallback2);
    expect(runFallback1).toContain('· SNAPSHOT');
    expect(runFallback1).not.toContain('P0-SNAPSHOT');

    // Verify all barcode bars stay crisp (1..3 units across 260px -> ~2.4px to ~7.5px, never chunky blocks)
    for (const bar of [...barsA1, ...barsB, ...barsFallback1]) {
      const width = Number.parseFloat(bar.split(':')[1] ?? '0');
      expect(width).toBeGreaterThanOrEqual(2);
      expect(width).toBeLessThanOrEqual(8);
    }
  });
});

describe('Chinese SVGs', () => {
  for (const theme of SUPPORTED_THEMES) {
    it(`localizes ${theme} including disclosures, accessibility text, stats and empty states`, () => {
      const options = {
        theme, index: sampleIndex(),
        manifest: makeManifest({
          backfillCompleted: false, backfillProgress: { processed: 12, discovered: 23 },
          displayFilters: { theme, showStats: true, minStars: 1 },
        }),
        statsOnly: makeStatsOnly(), anchorMeta: { status: 'pending' as const },
      };
      const english = renderCards(options);
      expect(renderCards({ ...options, locale: 'en' }).lightSvg === english.lightSvg).toBe(true);
      const card = renderCards({ ...options, locale: 'zh-CN' });
      expect(card.appliedFilters.filteredEntries).toEqual(english.appliedFilters.filteredEntries);
      for (const svg of [card.lightSvg, card.darkSvg]) {
        assertWellFormedXml(svg);
        expect(validateSvgSafety(svg)).toEqual({ ok: true });
        expect(svg).toContain('lang="zh-CN"');
        expect(svg).toMatch(/aria-label="[^"]*外部仓库已合并 PR/);
        expect(svg).toMatch(/<desc>[^<]*补采中/);
        expect(svg).toContain('锚定中');
        expect(svg).toContain('合并率');
        expect(svg).toContain('未签名统计');
        expect(svg).not.toMatch(/Backfilling|External Merged PRs|Unsigned stats|MERGE RATE|anchoring/i);
      }
      const filtered = renderCards({
        theme, locale: 'zh-CN', index: sampleIndex(),
        manifest: makeManifest({ displayFilters: { theme, minStars: 9999999 } }),
      });
      expect(filtered.lightSvg).toContain('星标 ≥ 9,999,999');
      expect(filtered.lightSvg).toContain('当前筛选条件下没有符合要求的 PR');
      const empty = renderCards({ theme, locale: 'zh-CN', index: [], manifest: makeManifest() });
      expect(empty.darkSvg).toContain('尚未记录外部仓库中已合并的 PR');
    });
  }
});

describe('mandatory filter disclosure invariants across all 4 themes', () => {
  it('omits disclosure when no PRs are filtered out', () => {
    const index = sampleIndex();
    const result = applyDisplayFilters(index, {
      minStars: 0,
      excludeSelfMerged: true,
      blacklistedRepoIds: [],
    });

    expect(result.activeTotal).toBe(4);
    expect(result.shownCount).toBe(4);
    expect(result.disclosureParts).toEqual([]);
    expect(result.disclosureText).toBeNull();

    for (const theme of SUPPORTED_THEMES) {
      const { lightSvg, darkSvg } = renderCards({
        manifest: makeManifest({ displayFilters: { theme } }),
        index,
        theme,
      });
      expect(lightSvg).not.toMatch(/Filtered\s+\d+\/\d+/i);
      expect(darkSvg).not.toMatch(/Filtered\s+\d+\/\d+/i);
    }
  });

  it('discloses minStars filter across all 4 themes whenever entries are excluded', () => {
    const index = sampleIndex();
    const manifest = makeManifest({
      displayFilters: { minStars: 100, excludeSelfMerged: false, blacklistedRepoIds: [] },
    });

    for (const theme of SUPPORTED_THEMES) {
      const { lightSvg, darkSvg, appliedFilters } = renderCards({
        manifest,
        index,
        theme,
      });

      expect(appliedFilters.activeTotal).toBe(4);
      expect(appliedFilters.shownCount).toBe(3);
      expect(appliedFilters.disclosureText).toBe('stars ≥ 100');

      for (const svg of [lightSvg, darkSvg]) {
        expect(validateSvgSafety(svg)).toEqual({ ok: true });
        assertWellFormedXml(svg);
        expect(svg).toContain('stars ≥ 100');
        expect(svg).toMatch(/Filtered 3\/4/i);
        expect(svg).not.toContain('small-org/tiny-util');
      }
    }
  });

  it('discloses excludeSelfMerged and blacklistedRepoIds cleanly', () => {
    const index: ProofIndex = [
      ...sampleIndex(),
      makeEntry({
        recordId: 'PR_self',
        repoId: 2001,
        repoFullName: 'my-own-org/internal-tool',
        starsAtCapture: 500,
        selfMerged: true,
      }),
    ];

    const selfMergedRes = renderCards({
      manifest: makeManifest({
        displayFilters: { minStars: 0, excludeSelfMerged: true, blacklistedRepoIds: [] },
      }),
      index,
      theme: 'emission',
    });
    expect(selfMergedRes.appliedFilters.disclosureText).toBe('self-merged excluded');
    expect(selfMergedRes.lightSvg).toContain('self-merged excluded');
    expect(selfMergedRes.lightSvg).not.toContain('my-own-org/internal-tool');
    expect(validateSvgSafety(selfMergedRes.lightSvg)).toEqual({ ok: true });

    const multiHidden = renderCards({
      manifest: makeManifest({
        displayFilters: {
          minStars: 0,
          excludeSelfMerged: false,
          blacklistedRepoIds: [1001, 1002],
        },
      }),
      index: sampleIndex(),
      theme: 'rail',
    });
    expect(multiHidden.appliedFilters.disclosureText).toBe('2 repos hidden');
    expect(multiHidden.lightSvg).toContain('2 repos hidden');
    expect(validateSvgSafety(multiHidden.lightSvg)).toEqual({ ok: true });
  });

  it('discloses combined filters and handles all-filtered-out empty state across all 4 themes', () => {
    const index: ProofIndex = [
      ...sampleIndex(),
      makeEntry({
        recordId: 'PR_self_2',
        repoId: 2002,
        repoFullName: 'self-org/demo',
        starsAtCapture: 5000,
        selfMerged: true,
      }),
    ];

    const combined = renderCards({
      manifest: makeManifest({
        displayFilters: {
          minStars: 100,
          excludeSelfMerged: true,
          blacklistedRepoIds: [1002],
        },
      }),
      index,
      theme: 'receipt',
    });
    expect(combined.appliedFilters.disclosureText).toBe(
      'stars ≥ 100 · self-merged excluded · 1 repo hidden',
    );
    expect(combined.lightSvg).toContain('stars ≥ 100 · self-merged excluded · 1 repo hidden');
    expect(validateSvgSafety(combined.lightSvg)).toEqual({ ok: true });
    assertWellFormedXml(combined.lightSvg);

    for (const theme of SUPPORTED_THEMES) {
      const allFiltered = renderCards({
        manifest: makeManifest({
          displayFilters: { theme, minStars: 999_999, excludeSelfMerged: false, blacklistedRepoIds: [] },
        }),
        index,
        theme,
      });
      expect(allFiltered.appliedFilters.shownCount).toBe(0);
      expect(allFiltered.appliedFilters.activeTotal).toBe(5);
      expect(allFiltered.appliedFilters.disclosureText).toBe('stars ≥ 999,999');
      expect(allFiltered.lightSvg).toContain('stars ≥ 999,999');
      expect(allFiltered.lightSvg).toMatch(/No external merged PRs match/i);
      expect(validateSvgSafety(allFiltered.lightSvg)).toEqual({ ok: true });
      assertWellFormedXml(allFiltered.lightSvg);
    }
  });
});

describe('unsigned stats (showStats on/off) across all 4 themes', () => {
  it('computes mergeRate excluding OPEN PRs and median merge duration accurately', () => {
    const index = sampleIndex();
    const statsOnly = makeStatsOnly();

    const computed = computeUnsignedStats(index, statsOnly);
    expect(computed.mergedCount).toBe(4);
    expect(computed.closedUnmergedCount).toBe(1);
    expect(computed.openCount).toBe(2);
    expect(computed.mergeRate).toBeCloseTo(0.8, 6);
    expect(computed.medianMergeTimeHours).toBeCloseTo(15, 6);
  });

  it('hides unsigned stats when showStats is false and displays clean unsigned stats when true across all 4 themes', () => {
    for (const theme of SUPPORTED_THEMES) {
      const hidden = renderCards({
        manifest: makeManifest({ displayFilters: { theme, showStats: false } }),
        index: sampleIndex(),
        statsOnly: makeStatsOnly(),
        theme,
      });
      expect(hidden.lightSvg).not.toMatch(/Unsigned stats/i);
      expect(hidden.darkSvg).not.toMatch(/Unsigned stats/i);

      const shown = renderCards({
        manifest: makeManifest({ displayFilters: { theme, showStats: true } }),
        index: sampleIndex(),
        statsOnly: makeStatsOnly(),
        theme,
      });

      for (const svg of [shown.lightSvg, shown.darkSvg]) {
        expect(validateSvgSafety(svg)).toEqual({ ok: true });
        assertWellFormedXml(svg);
        expect(svg).toMatch(/Unsigned stats/i);
        expect(svg).toMatch(/Merge rate/i);
        expect(svg).toContain('80%');
        expect(svg).toContain('15h');
        expect(svg).toMatch(/2 open/i);
        // Strictly zero yellow SaaS pill
        expect(svg).not.toContain('#fff8c5');
        expect(svg).not.toContain('#272115');
      }
    }
  });

  it('gracefully omits stats when showStats is true but statsOnly is null', () => {
    for (const theme of SUPPORTED_THEMES) {
      const { lightSvg } = renderCards({
        manifest: makeManifest({ displayFilters: { theme, showStats: true } }),
        index: sampleIndex(),
        statsOnly: null,
        theme,
      });
      expect(validateSvgSafety(lightSvg)).toEqual({ ok: true });
      expect(lightSvg).not.toMatch(/Unsigned stats/i);
    }
  });
});

describe('backfill, attestation mode, upstream status, scale (0..20 repos), and <desc> metadata', () => {
  it('renders Backfilling X/Y instead of Synced date when backfillCompleted is false across all 4 themes', () => {
    for (const theme of SUPPORTED_THEMES) {
      const { lightSvg, darkSvg } = renderCards({
        manifest: makeManifest({
          backfillCompleted: false,
          backfillProgress: { discovered: 480, processed: 150 },
          displayFilters: { theme },
        }),
        index: sampleIndex(),
        theme,
      });

      for (const svg of [lightSvg, darkSvg]) {
        expect(validateSvgSafety(svg)).toEqual({ ok: true });
        assertWellFormedXml(svg);
        expect(svg).toContain('Backfilling 150/480');
        expect(svg).not.toContain('Synced 2026-12-18');
        expect(svg).not.toMatch(/\bStale\b/i);
      }
    }
  });

  it('never renders Stale even when manifest.generatedAt is very old', () => {
    for (const theme of SUPPORTED_THEMES) {
      const { lightSvg } = renderCards({
        manifest: makeManifest({ generatedAt: '2021-03-10T12:00:00Z', displayFilters: { theme } }),
        index: sampleIndex(),
        theme,
      });

      expect(lightSvg).toContain('2021-03-10');
      expect(lightSvg).not.toMatch(/\bStale\b/i);
    }
  });

  it('embeds sync date, attestationMode, and 8-char headMeta in <desc> for P1 attested cards across all 4 themes', () => {
    for (const theme of SUPPORTED_THEMES) {
      const { lightSvg, darkSvg } = renderCards({
        manifest: makeManifest({ attestationMode: 'p1-attested', displayFilters: { theme } }),
        index: sampleIndex(),
        theme,
        headMeta: { headSeq: 17, headDigestPrefix: 'a1b2c3d4e5f67890' },
      });

      for (const svg of [lightSvg, darkSvg]) {
        expect(validateSvgSafety(svg)).toEqual({ ok: true });
        assertWellFormedXml(svg);
        expect(svg).not.toMatch(/P0 Collected/i);

        const descMatch = /<desc>([^<]*)<\/desc>/.exec(svg);
        expect(descMatch).not.toBeNull();
        const desc = descMatch?.[1] ?? '';
        expect(desc).toContain('2026-12-18');
        expect(desc).toContain('p1-attested');
        expect(desc).toContain('#17');
        expect(desc).toContain('a1b2c3d4');
        expect(desc).not.toContain('a1b2c3d4e5f6');
      }
    }
  });

  it('distinguishes archived and gone (unavailable) upstream states without asserting deletion', () => {
    const index: ProofIndex = [
      makeEntry({
        recordId: 'PR_alive',
        repoId: 101,
        repoFullName: 'active-org/core',
        starsAtCapture: 8000,
        upstreamStatus: 'alive',
        upstreamDetail: 'ok',
      }),
      makeEntry({
        recordId: 'PR_arch',
        repoId: 102,
        repoFullName: 'legacy-org/old-lib',
        starsAtCapture: 4200,
        upstreamStatus: 'archived',
        upstreamDetail: 'archived',
      }),
      makeEntry({
        recordId: 'PR_gone',
        repoId: 103,
        repoFullName: 'vanished-org/repo',
        starsAtCapture: 1900,
        upstreamStatus: 'gone',
        upstreamDetail: 'private_or_deleted',
      }),
    ];

    for (const theme of SUPPORTED_THEMES) {
      const { lightSvg, darkSvg } = renderCards({
        manifest: makeManifest({ displayFilters: { theme } }),
        index,
        theme,
      });

      for (const svg of [lightSvg, darkSvg]) {
        expect(validateSvgSafety(svg)).toEqual({ ok: true });
        assertWellFormedXml(svg);
        expect(svg).not.toMatch(/\bdeleted\b/i);
        expect(svg).toContain('1/3');
        if (theme === 'receipt' || theme === 'stamp') {
          expect(svg).toContain('[ARC]');
          expect(svg).toContain('[404]');
        } else {
          expect(svg).toContain('archived');
          expect(svg).toContain('unavailable');
        }
      }
    }
  });

  it('handles 0, 1, 5, 12, and 20 repos cleanly without clipping across all 4 themes', () => {
    for (const count of [0, 1, 5, 12, 20]) {
      const index = makeManyRepoIndex(count);
      for (const theme of SUPPORTED_THEMES) {
        const { lightSvg, darkSvg } = renderCards({
          manifest: makeManifest({
            attestationMode: 'p1-attested',
            displayFilters: { theme, topRepos: Math.max(1, count), showStats: count === 20 },
          }),
          index,
          statsOnly: count === 20 ? makeStatsOnly() : null,
          theme,
          headMeta: { headSeq: 3, headDigestPrefix: 'cafebabe1234' },
        });

        for (const svg of [lightSvg, darkSvg]) {
          expect(validateSvgSafety(svg)).toEqual({ ok: true });
          assertWellFormedXml(svg);
          if (count === 0) {
            expect(svg).toContain('No external merged PRs recorded yet.');
          } else {
            expect(svg).toContain('org-1/project-01');
            expect(svg).toContain(`org-${count}/project-${String(count).padStart(2, '0')}`);
          }
        }
      }
    }

    // Verify emission gracefully thins overlapping below-rail code labels when >12 repos
    const emission20 = renderCards({
      manifest: makeManifest({ displayFilters: { theme: 'emission', topRepos: 20 } }),
      index: makeManyRepoIndex(20),
      theme: 'emission',
    }).lightSvg;
    const codeLabelXs = Array.from(
      emission20.matchAll(/<text x="(\d+)" y="99" text-anchor="middle"/g),
    ).map((m) => Number.parseInt(m[1] ?? '0', 10));
    expect(codeLabelXs.length).toBeGreaterThan(0);
    expect(codeLabelXs.length).toBeLessThan(20);
    for (let i = 1; i < codeLabelXs.length; i += 1) {
      const prev = codeLabelXs[i - 1] ?? 0;
      const curr = codeLabelXs[i] ?? 0;
      expect(curr - prev).toBeGreaterThanOrEqual(44);
    }
  });

  it('maintains clear non-overlapping status gutters in emission and rail for high-PR unavailable rows', () => {
    const highPrCases = [12, 120] as const;

    for (const prCount of highPrCases) {
      const index: ProofIndex = Array.from({ length: prCount }, (_, idx) =>
        makeEntry({
          recordId: `PR_gone_${prCount}_${idx}`,
          repoId: 8000 + prCount,
          repoFullName: 'long-organization-name/deprecated-enterprise-notebook-runtime',
          starsAtCapture: 4200,
          primaryLanguage: 'Jupyter Notebook',
          upstreamStatus: 'gone',
          upstreamDetail: 'private_or_deleted',
        }),
      );

      // Emission: right-aligned unavailable maintains >=10px gutter before PR count and clear of language column
      const emissionSvg = renderCards({
        manifest: makeManifest({ displayFilters: { theme: 'emission' } }),
        index,
        theme: 'emission',
      }).lightSvg;
      expect(validateSvgSafety(emissionSvg)).toEqual({ ok: true });
      assertWellFormedXml(emissionSvg);

      const emStatusMatch = /<text x="(\d+)" y="\d+" text-anchor="end"[^>]*>unavailable<\/text>/.exec(
        emissionSvg,
      );
      expect(emStatusMatch).not.toBeNull();
      const emStatusEndX = Number.parseInt(emStatusMatch?.[1] ?? '0', 10);
      const emPrText = `${prCount} PRs`;
      const emPrStartX = 688 - Math.ceil(emPrText.length * 7);
      expect(emPrStartX - emStatusEndX).toBeGreaterThanOrEqual(10);

      const emLangMatch = /<text x="480" y="\d+"[^>]*>([^<]+)<\/text>/.exec(emissionSvg);
      expect(emLangMatch).not.toBeNull();
      const emLangText = emLangMatch?.[1] ?? '';
      const emLangEndX = 480 + measureDisplayWidth(emLangText) * 6.4;
      const emStatusStartX = emStatusEndX - 'unavailable'.length * 6.1;
      expect(emStatusStartX - emLangEndX).toBeGreaterThanOrEqual(6);

      // Rail: right-aligned unavailable maintains >=12px gutter before PR count and clear of repo column
      const railSvg = renderCards({
        manifest: makeManifest({ displayFilters: { theme: 'rail' } }),
        index,
        theme: 'rail',
      }).lightSvg;
      expect(validateSvgSafety(railSvg)).toEqual({ ok: true });
      assertWellFormedXml(railSvg);

      const railStatusMatch = /<text x="(\d+)" y="\d+" text-anchor="end"[^>]*>unavailable<\/text>/.exec(
        railSvg,
      );
      expect(railStatusMatch).not.toBeNull();
      const railStatusEndX = Number.parseInt(railStatusMatch?.[1] ?? '0', 10);
      const railPrText = `${prCount} PRs`;
      const railPrStartX = 706 - Math.ceil(railPrText.length * 7.5);
      expect(railPrStartX - railStatusEndX).toBeGreaterThanOrEqual(12);
    }
  });

  it('sorts top repos by PR count desc, then stars desc, then repoFullName asc', () => {
    const index: ProofIndex = [
      makeEntry({ recordId: '1', repoId: 1, repoFullName: 'zeta/repo', starsAtCapture: 500 }),
      makeEntry({ recordId: '2', repoId: 2, repoFullName: 'alpha/repo', starsAtCapture: 500 }),
      makeEntry({ recordId: '3', repoId: 3, repoFullName: 'high/stars', starsAtCapture: 9000 }),
      makeEntry({ recordId: '4', repoId: 4, repoFullName: 'most/prs', starsAtCapture: 10 }),
      makeEntry({ recordId: '5', repoId: 4, repoFullName: 'most/prs', starsAtCapture: 10 }),
    ];

    const ranked = aggregateTopRepos(index, 3);
    expect(ranked.map((r) => r.repoFullName)).toEqual(['most/prs', 'high/stars', 'alpha/repo']);

    const rendered = renderCards({
      manifest: makeManifest({ displayFilters: { topRepos: 2 } }),
      index,
      theme: 'github',
    });
    expect(rendered.appliedFilters.shownCount).toBe(5);
    expect(rendered.lightSvg).toContain('most/prs');
    expect(rendered.lightSvg).toContain('high/stars');
    expect(rendered.lightSvg).not.toContain('alpha/repo');
    expect(rendered.lightSvg).not.toContain('zeta/repo');
    expect(validateSvgSafety(rendered.lightSvg)).toEqual({ ok: true });
  });
});

describe('v0.2 Bitcoin temporal anchor & web-flow receipt rendering across all 4 themes', () => {
  it('renders confirmed BTC #<height> anchor mark, web-flow receipt count, and updated <desc> across all 4 themes', () => {
    const indexWithReceipts: ProofIndex = sampleIndex().map((entry, idx) => ({
      ...entry,
      hasWebFlowReceipt: idx < 3,
    }));

    for (const theme of SUPPORTED_THEMES) {
      const { lightSvg, darkSvg } = renderCards({
        manifest: makeManifest({ attestationMode: 'p1-attested', displayFilters: { theme } }),
        index: indexWithReceipts,
        theme,
        headMeta: { headSeq: 12, headDigestPrefix: '89adabfc' },
        anchorMeta: { status: 'confirmed', bitcoinBlockHeight: 875432 },
      });

      for (const svg of [lightSvg, darkSvg]) {
        expect(validateSvgSafety(svg)).toEqual({ ok: true });
        assertWellFormedXml(svg);
        expect(svg).not.toContain('\u2605');
        expect(svg).toContain('OTS #875432');
        expect(svg).not.toContain('BTC #');
        expect(svg).not.toContain('anchoring');
        expect(svg).toContain('3/4 GPG');

        const descMatch = /<desc>([^<]*)<\/desc>/.exec(svg);
        expect(descMatch).not.toBeNull();
        const desc = descMatch?.[1] ?? '';
        expect(desc).toContain('Anchor: OTS #875432');
        expect(desc).toContain('Origin Receipts: 3/4');

        if (theme === 'receipt') {
          expect(svg).toContain('TIME ANCHOR');
          expect(svg).toContain('COMMIT RECEIPTS');
          expect(svg).not.toContain('BITCOIN ANCHOR');
          // Verify inset sawtooth stays cleanly inside viewport when height expands
          const h = Number.parseInt(/height="(\d+)"/.exec(svg)?.[1] ?? '0', 10);
          const pMatch = /<path d="([^"]+)"/.exec(svg);
          for (const pair of Array.from((pMatch?.[1] ?? '').matchAll(/[ML]\s+([\d.]+)\s+([\d.]+)/g))) {
            const y = Number.parseFloat(pair[2] ?? '0');
            expect(y).toBeGreaterThanOrEqual(0.5);
            expect(y).toBeLessThanOrEqual(h - 0.5);
          }
        }
        if (theme === 'rail') {
          expect(svg).toContain('3/4 GPG receipts');
          const h = Number.parseInt(/height="(\d+)"/.exec(svg)?.[1] ?? '0', 10);
          expect(svg).toContain(`y1="${h - 1}" x2="780" y2="${h - 1}"`);
        }
      }
    }
  });

  it('renders pending "anchoring" mark cleanly and supports fallback from manifest.stats', () => {
    for (const theme of SUPPORTED_THEMES) {
      // Explicit pending anchorMeta
      const pending = renderCards({
        manifest: makeManifest({ attestationMode: 'p1-attested', displayFilters: { theme } }),
        index: sampleIndex(),
        theme,
        headMeta: { headSeq: 12, headDigestPrefix: '89adabfc' },
        anchorMeta: { status: 'pending' },
      });
      for (const svg of [pending.lightSvg, pending.darkSvg]) {
        expect(validateSvgSafety(svg)).toEqual({ ok: true });
        assertWellFormedXml(svg);
        expect(svg).toContain('anchoring');
        expect(svg).not.toContain('OTS #');
        expect(svg).not.toContain('BTC #');
        expect(svg).toContain('Anchor: pending');
        expect(svg).not.toContain('GPG');
      }

      // Automatic fallback from manifest.stats.latestConfirmedBitcoinBlock & pendingAnchorRecords
      const baseManifest = makeManifest({ attestationMode: 'p1-attested', displayFilters: { theme } });
      const fromStatsConfirmed = renderCards({
        manifest: {
          ...baseManifest,
          stats: { ...baseManifest.stats, latestConfirmedBitcoinBlock: 880100, anchoredRecords: 4 },
        },
        index: sampleIndex(),
        theme,
        headMeta: { headSeq: 12, headDigestPrefix: '89adabfc' },
      });
      expect(fromStatsConfirmed.lightSvg).toContain('OTS #880100');
      expect(validateSvgSafety(fromStatsConfirmed.lightSvg)).toEqual({ ok: true });

      const fromStatsPending = renderCards({
        manifest: {
          ...baseManifest,
          stats: { ...baseManifest.stats, pendingAnchorRecords: 4 },
        },
        index: sampleIndex(),
        theme,
      });
      expect(fromStatsPending.lightSvg).toContain('anchoring');
      expect(validateSvgSafety(fromStatsPending.lightSvg)).toEqual({ ok: true });
    }
  });

  it('omits anchor and receipt marks when absent or empty, and handles explicit originReceiptCount cleanly under filters and showStats', () => {
    for (const theme of SUPPORTED_THEMES) {
      // Empty index with explicit originReceiptCount omits GPG count
      const emptyRes = renderCards({
        manifest: makeManifest({ displayFilters: { theme } }),
        index: [],
        theme,
        originReceiptCount: 5,
      });
      expect(emptyRes.lightSvg).not.toContain('GPG');
      expect(emptyRes.lightSvg).not.toContain('Origin Receipts:');
      expect(validateSvgSafety(emptyRes.lightSvg)).toEqual({ ok: true });

      // Filtered + showStats + confirmed anchor + explicit originReceiptCount
      const combined = renderCards({
        manifest: makeManifest({
          attestationMode: 'p1-attested',
          displayFilters: { theme, minStars: 100, showStats: true },
        }),
        index: sampleIndex(),
        statsOnly: makeStatsOnly(),
        theme,
        headMeta: { headSeq: 12, headDigestPrefix: '89adabfc' },
        anchorMeta: { status: 'confirmed', bitcoinBlockHeight: 875432 },
        originReceiptCount: 4, // > shownCount (3) -> renders "4 GPG" cleanly instead of "4/3"
      });
      for (const svg of [combined.lightSvg, combined.darkSvg]) {
        expect(validateSvgSafety(svg)).toEqual({ ok: true });
        assertWellFormedXml(svg);
        expect(svg).toContain('OTS #875432');
        expect(svg).toContain('4 GPG');
        expect(svg).not.toContain('4/3');
        expect(svg).toMatch(/Unsigned stats/i);
        expect(svg).toContain('stars ≥ 100');
      }
    }
  });
});

describe('XSS / XML injection fuzzing and validateSvgSafety enforcement', () => {
  it('neutralizes adversarial repo names, logins, bidi overrides, quotes, CDATA, and CJK/emoji across all 4 themes', () => {
    const maliciousIndex: ProofIndex = [
      makeEntry({
        recordId: 'PR_xss_1',
        repoId: 9001,
        repoFullName: 'evil/<script>alert(1)</script>]]>]]&"\'',
        primaryLanguage: 'TypeScript" onload="alert(1)',
      }),
      makeEntry({
        recordId: 'PR_xss_2',
        repoId: 9002,
        repoFullName: 'bidi/\u202Egpj.exe\u2066\u200F\x00\x07<foreignObject>',
      }),
      makeEntry({
        recordId: 'PR_cjk_emoji',
        repoId: 9003,
        repoFullName: '开源组织非常长/超长仓库名称🚀👨‍👩‍👧‍👦中文混合测试溢出防护仓库名',
        upstreamStatus: 'gone',
      }),
    ];

    const manifest = makeManifest({
      login: 'alice"><script>alert(1)</script>\u202E\x07',
      attestationMode: 'p1-attested',
    });

    for (const theme of SUPPORTED_THEMES) {
      const { lightSvg, darkSvg } = renderCards({
        manifest,
        index: maliciousIndex,
        theme,
        headMeta: { headSeq: 9, headDigestPrefix: '<script>12345678' },
      });

      for (const svg of [lightSvg, darkSvg]) {
        expect(validateSvgSafety(svg)).toEqual({ ok: true });
        assertWellFormedXml(svg);
        expect(svg).not.toMatch(/<script\b/i);
        expect(svg).not.toMatch(/<foreignObject\b/i);
        expect(svg).not.toContain(']]>');
        expect(svg).not.toMatch(/\son[a-z]+\s*=/i);
        expect(svg).not.toMatch(/[\u200E\u200F\u202A-\u202E\u2066-\u2069\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/);
      }
    }
  });

  it('safely slices headDigestPrefix by Unicode code points without producing lone surrogates across all 4 themes', () => {
    for (const theme of SUPPORTED_THEMES) {
      for (const digestInput of ['1234567🚀', '1234567🚀extra', '🚀'.repeat(10)]) {
        const { lightSvg, darkSvg } = renderCards({
          manifest: makeManifest({ attestationMode: 'p1-attested', displayFilters: { theme } }),
          index: sampleIndex(),
          theme,
          headMeta: { headSeq: 21, headDigestPrefix: digestInput },
        });

        for (const svg of [lightSvg, darkSvg]) {
          expect(validateSvgSafety(svg)).toEqual({ ok: true });
          assertWellFormedXml(svg);
          const expectedSlice = digestInput.startsWith('1234567') ? '1234567🚀' : '🚀'.repeat(8);
          expect(svg).toContain(expectedSlice);
        }
      }
    }
  });

  it('validateSvgSafety rejects forbidden tags, event handlers, external URLs, @import, and malformed XML', () => {
    const adversarialCases: readonly { readonly name: string; readonly svg: string }[] = [
      {
        name: 'script tag',
        svg: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      },
      {
        name: 'foreignObject tag',
        svg: '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div/></foreignObject></svg>',
      },
      {
        name: 'onload event handler',
        svg: '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect width="10" height="10"/></svg>',
      },
      {
        name: 'onclick event handler',
        svg: '<svg xmlns="http://www.w3.org/2000/svg"><rect onclick="alert(1)"/></svg>',
      },
      {
        name: 'javascript URI in attribute',
        svg: '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="javascript:alert(1)"/></svg>',
      },
      {
        name: 'entity-obfuscated javascript URI',
        svg: '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="java&#x09;script:alert(1)"/></svg>',
      },
      {
        name: 'external image tag & https href',
        svg: '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.example/a.png"/></svg>',
      },
      {
        name: 'CSS @import external font',
        svg: '<svg xmlns="http://www.w3.org/2000/svg"><style>@import url("https://fonts.example/css2?family=ExampleFont");</style></svg>',
      },
      {
        name: 'external url() in fill attribute',
        svg: '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="url(https://evil.example/g.svg#a)"/></svg>',
      },
      {
        name: 'CDATA section',
        svg: '<svg xmlns="http://www.w3.org/2000/svg"><text><![CDATA[hi]]></text></svg>',
      },
      {
        name: 'DOCTYPE declaration',
        svg: '<!DOCTYPE svg><svg xmlns="http://www.w3.org/2000/svg"></svg>',
      },
      {
        name: 'unbalanced tags',
        svg: '<svg xmlns="http://www.w3.org/2000/svg"><g><rect/></svg>',
      },
      {
        name: 'missing xmlns',
        svg: '<svg><rect width="10" height="10"/></svg>',
      },
      {
        name: 'unescaped ampersand',
        svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>a & b</text></svg>',
      },
      {
        name: 'bidi override character',
        svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>hi\u202Eworld</text></svg>',
      },
      {
        name: 'ASCII control character',
        svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>hi\x07world</text></svg>',
      },
    ];

    for (const testCase of adversarialCases) {
      const result = validateSvgSafety(testCase.svg);
      expect(result.ok, `Expected rejection for: ${testCase.name}`).toBe(false);
    }
  });

  it('suppresses attestation, Bitcoin anchor, and GPG claims when preview: true across all themes (including portfolio featured PR GPG badges)', () => {
    const manifest = makeManifest({ attestationMode: 'p1-attested' });
    const index = sampleIndex().map((entry) => ({ ...entry, hasWebFlowReceipt: true }));
    for (const theme of SUPPORTED_THEMES) {
      for (const locale of ['en', 'zh-CN'] as const) {
        const rendered = renderCards({
          manifest,
          index,
          theme,
          locale,
          featuredPrs: 3,
          headMeta: { headSeq: 9, headDigestPrefix: 'abcdef12' },
          anchorMeta: { status: 'confirmed', bitcoinBlockHeight: 928412 },
          originReceiptCount: 3,
          preview: true,
        });
        expect(validateSvgSafety(rendered.lightSvg).ok).toBe(true);
        expect(validateSvgSafety(rendered.darkSvg).ok).toBe(true);
        expect(rendered.lightSvg).not.toContain('SIGSTORE');
        expect(rendered.lightSvg).not.toContain('928412');
        expect(rendered.lightSvg).not.toContain('GPG');
        if (locale === 'zh-CN') {
          expect(rendered.lightSvg).toContain('未签名预览');
          expect(rendered.lightSvg).not.toContain('可离线验证的快照');
        } else {
          expect(rendered.lightSvg.toLowerCase()).toContain('unsigned preview');
          expect(rendered.lightSvg).not.toContain('OFFLINE VERIFIABLE SNAPSHOT');
        }
      }
    }
  });

  it('supports v0.3 featured PR pinning, year filter disclosure, accent customization, and XSS-safe customTitle across all 6 themes', () => {
    const index = sampleIndex();
    const tinyEntry = index.find((e) => e.repoFullName === 'small-org/tiny-util')!;
    for (const theme of SUPPORTED_THEMES) {
      const rendered = renderCards({
        manifest: makeManifest({ attestationMode: 'p1-attested', displayFilters: { theme } }),
        index,
        theme,
        year: Number(tinyEntry.mergedAt.slice(0, 4)),
        featuredPrs: 2,
        pinnedPrs: [`${tinyEntry.repoFullName}#${tinyEntry.prNumber}`, 'fake-org/nonexistent#999'],
        accent: 'cobalt',
        customTitle: 'Systems <script>alert(1)</script> Log',
        headMeta: { headSeq: 9, headDigestPrefix: 'cafe1234' },
        anchorMeta: { status: 'confirmed', bitcoinBlockHeight: 928412 },
      });

      // Only verified PRs from the filtered ledger can be pinned (nonexistent PR ignored)
      expect(rendered.featuredPrs.length).toBe(2);
      expect(rendered.featuredPrs[0]?.repoFullName).toBe('small-org/tiny-util');
      expect(rendered.featuredPrs[0]?.pinned).toBe(true);
      expect(rendered.featuredPrs.some((p) => p.repoFullName === 'fake-org/nonexistent')).toBe(false);

      for (const svg of [rendered.lightSvg, rendered.darkSvg]) {
        expect(validateSvgSafety(svg)).toEqual({ ok: true });
        assertWellFormedXml(svg);
        expect(svg).not.toContain('<script>');
        expect(svg).toContain('small-org/tiny-util');
      }
      expect(rendered.lightSvg).toContain('#1d4ed8');
      expect(rendered.darkSvg).toContain('#60a5fa');
    }
  });

  it('applies thematic org and language filters with mandatory honest disclosure and formats safe collapsible README blocks', () => {
    const index = sampleIndex();
    const orgFiltered = renderCards({
      manifest: makeManifest({ attestationMode: 'p1-attested', displayFilters: { theme: 'portfolio' } }),
      index,
      theme: 'portfolio',
      locale: 'zh-CN',
      orgs: ['vercel'],
      languages: ['TypeScript'],
      featuredPrs: 3,
    });
    expect(orgFiltered.appliedFilters.shownCount).toBeGreaterThan(0);
    expect(orgFiltered.appliedFilters.shownCount).toBeLessThan(index.length);
    expect(orgFiltered.appliedFilters.disclosureText).toContain('仅组织: vercel');
    expect(orgFiltered.lightSvg).toContain('仅组织: vercel');
    expect(validateSvgSafety(orgFiltered.lightSvg)).toEqual({ ok: true });

    const langOnly = applyDisplayFilters(
      index,
      {
        minStars: 0,
        excludeSelfMerged: false,
        blacklistedRepoIds: [],
        languages: ['Rust'],
      },
      'en',
    );
    expect(langOnly.disclosureText).toContain('lang: Rust');

    const collapsible = formatFeaturedPrsCollapsibleBlock(
      [
        {
          ...orgFiltered.featuredPrs[0]!,
          title: 'fix: prevent <script>alert(1)</script> & [xss](https://evil.test) \\[click\\](https://phish.test)',
        },
      ],
      'zh-CN',
    );
    expect(collapsible).toContain('<details>');
    expect(collapsible).toContain('</details>');
    expect(collapsible).not.toContain('<script>');
    expect(collapsible).toContain('&lt;script&gt;');
    // Backslash MUST be escaped before `[` so GFM cannot unescape `\[click\]` into an active link!
    expect(collapsible).toContain('\\\\\\[click\\\\\\]\\(https://phish.test\\)');
  });

  it('hardens accent/language prototype lookups, supports emission customTitle, and respects explicit portfolio featuredPrs: 0', () => {
    const index = sampleIndex().map((entry, idx) =>
      idx === 0 ? { ...entry, primaryLanguage: 'constructor' } : entry,
    );

    // Prototype-key accent & language must never resolve to Object.prototype functions
    const protoCard = renderCards({
      manifest: makeManifest({ attestationMode: 'p1-attested' }),
      index,
      theme: 'portfolio',
      accent: 'constructor',
      featuredPrs: 0,
    });
    expect(validateSvgSafety(protoCard.lightSvg)).toEqual({ ok: true });
    expect(validateSvgSafety(protoCard.darkSvg)).toEqual({ ok: true });
    expect(protoCard.lightSvg).not.toContain('function Object');
    expect(protoCard.lightSvg).not.toContain('[native code]');
    expect(protoCard.featuredPrs).toEqual([]);
    // Explicitly setting featuredPrs: 0 on portfolio should hide the featured block, not show a filtered-empty box
    expect(protoCard.lightSvg).not.toContain('No merged PRs match the current filter');

    // Emission theme renders sanitized customTitle cleanly
    const emissionCard = renderCards({
      manifest: makeManifest({ attestationMode: 'p1-attested' }),
      index,
      theme: 'emission',
      customTitle: 'OSS Maintainer Ledger',
    });
    expect(validateSvgSafety(emissionCard.lightSvg)).toEqual({ ok: true });
    expect(emissionCard.lightSvg).toContain('OSS Maintainer Ledger');
  });
});
