import {
  DEFAULT_POLICY_VERSION,
  SCHEMA_URIS,
  SUPPORTED_THEMES,
  type Manifest,
  type ProofIndex,
  type ProofIndexEntry,
  type StatsOnlyLedger,
} from '@gitreceipt/protocol';
import { describe, expect, it } from 'vitest';

import {
  aggregateTopRepos,
  applyDisplayFilters,
  computeUnsignedStats,
  escapeXml,
  formatSafeText,
  measureDisplayWidth,
  renderCards,
  sanitizeText,
  truncateByDisplayWidth,
  validateSvgSafety,
} from './index.js';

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
      theme: 'github',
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

    // Family ZWJ emoji must never be sliced mid-sequence
    const emojiRepo = 'org/rocket🚀👨‍👩‍👧‍👦🎉test-long-name';
    const truncatedEmoji = truncateByDisplayWidth(emojiRepo, 14);
    expect(truncatedEmoji.endsWith('…')).toBe(true);
    expect(measureDisplayWidth(truncatedEmoji)).toBeLessThanOrEqual(14);
    // No broken lone surrogates
    expect(sanitizeText(truncatedEmoji)).toBe(truncatedEmoji);

    // Truncation happens BEFORE XML escaping so entities are never torn apart
    const entityEdge = 'a&b&c&d&e&f';
    const safe = formatSafeText(entityEdge, 6);
    expect(safe).toBe('a&amp;b&amp;c…');
    expect(safe).not.toMatch(/&[a-z#0-9]*…$/i);
  });
});

describe('renderCards across all 3 themes (light & dark)', () => {
  for (const theme of SUPPORTED_THEMES) {
    it(`renders safe, distinct light and dark SVGs for theme "${theme}"`, () => {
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
      expect(lightSvg).not.toBe(darkSvg);

      for (const svg of [lightSvg, darkSvg]) {
        // Headline explicitly uses "External Merged PRs" and never "Contributions"
        expect(svg).toContain('External Merged PRs');
        expect(svg).not.toMatch(/\bContributions\b/i);

        // Repos and counts rendered
        expect(svg).toContain('vercel/next.js');
        expect(svg).toContain('tokio-rs/tokio');
        expect(svg).toContain('small-org/tiny-util');
        expect(svg).toContain('2 PRs');
        expect(svg).toContain('125k');
        expect(svg).toContain('28.4k');

        // Footer status & mode
        expect(svg).toContain('Synced 2026-12-18');
        expect(svg).toContain('P0 Collected');
        expect(svg).not.toMatch(/\bStale\b/i);

        // Zero external HTTP(S) URLs outside the SVG XML namespace
        const withoutXmlns = svg.replace('xmlns="http://www.w3.org/2000/svg"', '');
        expect(withoutXmlns).not.toMatch(/https?:\/\//i);
      }
    });
  }

  it('produces structurally distinct chrome across github, swiss, and terminal themes', () => {
    const manifest = makeManifest();
    const index = sampleIndex();

    const gh = renderCards({ manifest, index, theme: 'github' }).lightSvg;
    const sw = renderCards({ manifest, index, theme: 'swiss' }).lightSvg;
    const tm = renderCards({ manifest, index, theme: 'terminal' }).lightSvg;

    expect(gh).toContain('GitReceipt · Open-source PR ledger');
    expect(sw).toContain('GITRECEIPT · OPEN-SOURCE LEDGER');
    expect(tm).toContain('$ gitreceipt status @alice');
  });
});

describe('mandatory filter disclosure invariants', () => {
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

    const { lightSvg, darkSvg } = renderCards({
      manifest: makeManifest(),
      index,
      theme: 'github',
    });
    expect(lightSvg).not.toContain('Filtered ');
    expect(darkSvg).not.toContain('Filtered ');
  });

  it('discloses minStars filter whenever entries are excluded by star threshold', () => {
    const index = sampleIndex(); // includes 45-star repo
    const manifest = makeManifest({
      displayFilters: { minStars: 100, excludeSelfMerged: false, blacklistedRepoIds: [] },
    });

    const { lightSvg, darkSvg, appliedFilters } = renderCards({
      manifest,
      index,
      theme: 'github',
    });

    expect(appliedFilters.activeTotal).toBe(4);
    expect(appliedFilters.shownCount).toBe(3);
    expect(appliedFilters.disclosureParts).toEqual(['stars ≥ 100']);
    expect(appliedFilters.disclosureText).toBe('stars ≥ 100');

    for (const svg of [lightSvg, darkSvg]) {
      expect(validateSvgSafety(svg)).toEqual({ ok: true });
      expect(svg).toContain('stars ≥ 100');
      expect(svg).toContain('Filtered 3/4');
      expect(svg).not.toContain('small-org/tiny-util');
    }
  });

  it('discloses excludeSelfMerged whenever self-merged PRs are excluded', () => {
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
    const manifest = makeManifest({
      displayFilters: { minStars: 0, excludeSelfMerged: true, blacklistedRepoIds: [] },
    });

    const { lightSvg, darkSvg, appliedFilters } = renderCards({
      manifest,
      index,
      theme: 'swiss',
    });

    expect(appliedFilters.activeTotal).toBe(5);
    expect(appliedFilters.shownCount).toBe(4);
    expect(appliedFilters.disclosureParts).toEqual(['self-merged excluded']);
    expect(appliedFilters.disclosureText).toBe('self-merged excluded');

    for (const svg of [lightSvg, darkSvg]) {
      expect(validateSvgSafety(svg)).toEqual({ ok: true });
      expect(svg).toContain('self-merged excluded');
      expect(svg).toContain('Filtered 4/5');
      expect(svg).not.toContain('my-own-org/internal-tool');
    }
  });

  it('discloses blacklistedRepoIds with accurate singular/plural repo counts', () => {
    const index = sampleIndex();

    // Singular: 1 repo hidden
    const single = renderCards({
      manifest: makeManifest({
        displayFilters: { minStars: 0, excludeSelfMerged: false, blacklistedRepoIds: [1002] },
      }),
      index,
      theme: 'terminal',
    });
    expect(single.appliedFilters.shownCount).toBe(3);
    expect(single.appliedFilters.disclosureText).toBe('1 repo hidden');
    expect(single.lightSvg).toContain('1 repo hidden');
    expect(single.darkSvg).toContain('1 repo hidden');

    // Plural: 2 repos hidden
    const multi = renderCards({
      manifest: makeManifest({
        displayFilters: {
          minStars: 0,
          excludeSelfMerged: false,
          blacklistedRepoIds: [1001, 1002],
        },
      }),
      index,
      theme: 'terminal',
    });
    expect(multi.appliedFilters.shownCount).toBe(1);
    expect(multi.appliedFilters.disclosureText).toBe('2 repos hidden');
    expect(multi.lightSvg).toContain('2 repos hidden');
    expect(multi.darkSvg).toContain('2 repos hidden');
  });

  it('discloses all active filter dimensions together and even when 0 PRs remain', () => {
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
      theme: 'github',
    });
    expect(combined.appliedFilters.shownCount).toBe(2);
    expect(combined.appliedFilters.activeTotal).toBe(5);
    expect(combined.appliedFilters.disclosureText).toBe(
      'stars ≥ 100 · self-merged excluded · 1 repo hidden',
    );
    expect(combined.lightSvg).toContain('stars ≥ 100 · self-merged excluded · 1 repo hidden');

    // All PRs filtered out
    const allFiltered = renderCards({
      manifest: makeManifest({
        displayFilters: { minStars: 999_999, excludeSelfMerged: false, blacklistedRepoIds: [] },
      }),
      index,
      theme: 'github',
    });
    expect(allFiltered.appliedFilters.shownCount).toBe(0);
    expect(allFiltered.appliedFilters.activeTotal).toBe(5);
    expect(allFiltered.appliedFilters.disclosureText).toBe('stars ≥ 999,999');
    expect(allFiltered.lightSvg).toContain('stars ≥ 999,999');
    expect(allFiltered.lightSvg).toContain('No external merged PRs match the active display filters.');
    expect(validateSvgSafety(allFiltered.lightSvg)).toEqual({ ok: true });
  });
});

describe('unsigned stats (showStats on/off) and metric calculation', () => {
  it('computes mergeRate excluding OPEN PRs and median merge duration accurately', () => {
    const index = sampleIndex(); // 4 MERGED with durations: 6h, 12h, 18h, 48h -> median = 15h
    const statsOnly = makeStatsOnly(); // 1 CLOSED, 2 OPEN

    const computed = computeUnsignedStats(index, statsOnly);
    expect(computed.mergedCount).toBe(4);
    expect(computed.closedUnmergedCount).toBe(1);
    expect(computed.openCount).toBe(2);
    // 4 / (4 + 1) = 0.8 (strictly excludes the 2 OPEN PRs!)
    expect(computed.mergeRate).toBeCloseTo(0.8, 6);
    // median of [6, 12, 18, 48] = 15h
    expect(computed.medianMergeTimeHours).toBeCloseTo(15, 6);
  });

  it('hides unsigned stats when showStats is false even if statsOnly is supplied', () => {
    const { lightSvg, darkSvg } = renderCards({
      manifest: makeManifest({ displayFilters: { showStats: false } }),
      index: sampleIndex(),
      statsOnly: makeStatsOnly(),
      theme: 'github',
    });

    for (const svg of [lightSvg, darkSvg]) {
      expect(svg).not.toContain('Unsigned stats');
      expect(svg).not.toContain('Merge rate');
      expect(svg).not.toContain('Median merge');
    }
  });

  it('renders merge rate, median merge time, and explicit "Unsigned stats" label when showStats is true', () => {
    const { lightSvg, darkSvg } = renderCards({
      manifest: makeManifest({ displayFilters: { showStats: true } }),
      index: sampleIndex(),
      statsOnly: makeStatsOnly(),
      theme: 'github',
    });

    for (const svg of [lightSvg, darkSvg]) {
      expect(validateSvgSafety(svg)).toEqual({ ok: true });
      expect(svg).toContain('Unsigned stats');
      expect(svg).toContain('Merge rate');
      expect(svg).toContain('80%');
      expect(svg).toContain('Median merge');
      expect(svg).toContain('15h');
      expect(svg).toContain('2 open');
    }
  });

  it('gracefully omits stats strip when showStats is true but statsOnly is null', () => {
    const { lightSvg } = renderCards({
      manifest: makeManifest({ displayFilters: { showStats: true } }),
      index: sampleIndex(),
      statsOnly: null,
      theme: 'github',
    });
    expect(validateSvgSafety(lightSvg)).toEqual({ ok: true });
    expect(lightSvg).not.toContain('Unsigned stats');
  });
});

describe('backfill, attestation mode, upstream status, empty state, and <desc> metadata', () => {
  it('renders Backfilling X/Y instead of Synced date when backfillCompleted is false', () => {
    const { lightSvg, darkSvg } = renderCards({
      manifest: makeManifest({
        backfillCompleted: false,
        backfillProgress: { discovered: 480, processed: 150 },
      }),
      index: sampleIndex(),
      theme: 'github',
    });

    for (const svg of [lightSvg, darkSvg]) {
      expect(validateSvgSafety(svg)).toEqual({ ok: true });
      expect(svg).toContain('Backfilling 150/480');
      expect(svg).not.toContain('Synced 2026-12-18');
      expect(svg).not.toMatch(/\bStale\b/i);
    }
  });

  it('never renders Stale even when manifest.generatedAt is very old', () => {
    const { lightSvg } = renderCards({
      manifest: makeManifest({ generatedAt: '2021-03-10T12:00:00Z' }),
      index: sampleIndex(),
      theme: 'swiss',
    });

    expect(lightSvg).toContain('Synced 2021-03-10');
    expect(lightSvg).not.toMatch(/\bStale\b/i);
  });

  it('embeds sync date, attestationMode, and 8-char headMeta in <desc> for P1 attested cards', () => {
    const { lightSvg, darkSvg } = renderCards({
      manifest: makeManifest({ attestationMode: 'p1-attested' }),
      index: sampleIndex(),
      theme: 'github',
      headMeta: { headSeq: 17, headDigestPrefix: 'a1b2c3d4e5f67890' },
    });

    for (const svg of [lightSvg, darkSvg]) {
      expect(validateSvgSafety(svg)).toEqual({ ok: true });
      expect(svg).toContain('Attested');
      expect(svg).not.toContain('P0 Collected');

      const descMatch = /<desc>([^<]*)<\/desc>/.exec(svg);
      expect(descMatch).not.toBeNull();
      const desc = descMatch?.[1] ?? '';
      expect(desc).toContain('2026-12-18');
      expect(desc).toContain('p1-attested');
      expect(desc).toContain('#17');
      expect(desc).toContain('a1b2c3d4');
      expect(desc).not.toContain('a1b2c3d4e5f6'); // strictly 8-char prefix
    }
  });

  it('renders restrained archived and unavailable tags for upstream statuses', () => {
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

    const { lightSvg, darkSvg } = renderCards({
      manifest: makeManifest(),
      index,
      theme: 'github',
    });

    for (const svg of [lightSvg, darkSvg]) {
      expect(validateSvgSafety(svg)).toEqual({ ok: true });
      expect(svg).toContain('archived');
      expect(svg).toContain('unavailable');
      expect(svg).not.toMatch(/\bdeleted\b/i);
      // 1 of 3 alive -> 33%
      expect(svg).toContain('33%');
    }
  });

  it('renders empty PR list gracefully across all themes', () => {
    for (const theme of SUPPORTED_THEMES) {
      const { lightSvg, darkSvg, appliedFilters } = renderCards({
        manifest: makeManifest({ displayFilters: { theme } }),
        index: [],
        theme,
      });

      expect(appliedFilters.activeTotal).toBe(0);
      expect(appliedFilters.shownCount).toBe(0);
      expect(appliedFilters.disclosureText).toBeNull();
      expect(validateSvgSafety(lightSvg)).toEqual({ ok: true });
      expect(validateSvgSafety(darkSvg)).toEqual({ ok: true });
      expect(lightSvg).toContain('No external merged PRs recorded yet.');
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

    // topRepos caps displayed rows only; headline totals still reflect all filtered PRs/repos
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

describe('XSS / XML injection fuzzing and validateSvgSafety enforcement', () => {
  it('neutralizes adversarial repo names, logins, bidi overrides, quotes, CDATA, and CJK/emoji', () => {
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
    });

    for (const theme of SUPPORTED_THEMES) {
      const { lightSvg, darkSvg } = renderCards({
        manifest,
        index: maliciousIndex,
        theme,
        headMeta: { headSeq: 9, headDigestPrefix: '<script>12345678' },
      });

      for (const svg of [lightSvg, darkSvg]) {
        const safety = validateSvgSafety(svg);
        expect(safety).toEqual({ ok: true });
        expect(svg).not.toMatch(/<script\b/i);
        expect(svg).not.toMatch(/<foreignObject\b/i);
        expect(svg).not.toContain(']]>');
        expect(svg).not.toMatch(/\son[a-z]+\s*=/i);
        expect(svg).not.toMatch(/[\u200E\u200F\u202A-\u202E\u2066-\u2069\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/);
      }
    }
  });

  it('safely slices headDigestPrefix by Unicode code points without producing lone surrogates', () => {
    for (const digestInput of ['1234567🚀', '1234567🚀extra', '🚀'.repeat(10)]) {
      const { lightSvg, darkSvg } = renderCards({
        manifest: makeManifest({ attestationMode: 'p1-attested' }),
        index: sampleIndex(),
        theme: 'github',
        headMeta: { headSeq: 21, headDigestPrefix: digestInput },
      });

      for (const svg of [lightSvg, darkSvg]) {
        expect(validateSvgSafety(svg)).toEqual({ ok: true });
      }
      expect(lightSvg).toContain('1234567🚀'.startsWith(digestInput.slice(0, 7)) ? '1234567🚀' : '🚀'.repeat(8));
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
        svg: '<svg xmlns="http://www.w3.org/2000/svg"><style>@import url("https://fonts.googleapis.com/css2?family=Inter");</style></svg>',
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

    for (const tc of adversarialCases) {
      const res = validateSvgSafety(tc.svg);
      expect(res.ok, `Expected "${tc.name}" to fail validateSvgSafety`).toBe(false);
      if (!res.ok) {
        expect(res.errors.length).toBeGreaterThan(0);
      }
    }
  });
});
