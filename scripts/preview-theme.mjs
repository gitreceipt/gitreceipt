#!/usr/bin/env node
/**
 * Generate a self-contained HTML visual inspection sheet for GitReceipt themes,
 * Featured PRs, custom accent presets, year filters, and edge cases.
 *
 * Usage:
 *   node scripts/preview-theme.mjs                  # all themes showcase
 *   node scripts/preview-theme.mjs stamp            # single theme deep-dive
 *   node scripts/preview-theme.mjs all --out /tmp/gallery.html
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ACCENT_PRESETS,
  ManifestSchema,
  ProofIndexSchema,
  SCHEMA_URIS,
  SUPPORTED_THEMES,
} from '../packages/protocol/dist/index.js';
import {
  formatFeaturedPrsMarkdown,
  getTheme,
  renderCards,
  validateSvgSafety,
} from '../packages/renderer/dist/index.js';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(SCRIPT_DIR, '..');

const DEMO_INDEX = ProofIndexSchema.parse([
  {
    recordId: 'PR_kwDOPreviewNext01',
    repoFullName: 'vercel/next.js',
    repoId: 70107786,
    repoCreatedAt: '2016-10-05T23:32:51Z',
    isFork: false,
    starsAtCapture: 132400,
    primaryLanguage: 'TypeScript',
    prNumber: 74218,
    title: 'fix(router): avoid duplicate prefetch cancel race on fast route switch',
    state: 'MERGED',
    createdAt: '2026-11-18T09:12:00Z',
    mergedAt: '2026-11-21T16:40:00Z',
    additions: 64,
    deletions: 18,
    authorAssociation: 'CONTRIBUTOR',
    selfMerged: false,
    attested: true,
    anchorStatus: 'confirmed',
    bitcoinBlockHeight: 928412,
    hasWebFlowReceipt: true,
    upstreamStatus: 'alive',
    upstreamDetail: 'ok',
    recordPath: 'ledger/records/PR_kwDOPreviewNext01.json',
  },
  {
    recordId: 'PR_kwDOPreviewGo03',
    repoFullName: 'golang/go',
    repoId: 23096959,
    repoCreatedAt: '2014-08-19T04:33:40Z',
    isFork: false,
    starsAtCapture: 125800,
    primaryLanguage: 'Go',
    prNumber: 71042,
    title: 'crypto/x509: clarify critical extension error text for code-signing chains',
    state: 'MERGED',
    createdAt: '2026-10-12T08:00:00Z',
    mergedAt: '2026-10-15T19:30:00Z',
    additions: 38,
    deletions: 9,
    authorAssociation: 'CONTRIBUTOR',
    selfMerged: false,
    attested: true,
    anchorStatus: 'confirmed',
    bitcoinBlockHeight: 928412,
    hasWebFlowReceipt: true,
    upstreamStatus: 'alive',
    upstreamDetail: 'ok',
    recordPath: 'ledger/records/PR_kwDOPreviewGo03.json',
  },
  {
    recordId: 'PR_kwDOPreviewCargo04',
    repoFullName: 'rust-lang/cargo',
    repoId: 17912438,
    repoCreatedAt: '2014-03-19T18:56:58Z',
    isFork: false,
    starsAtCapture: 13800,
    primaryLanguage: 'Rust',
    prNumber: 15104,
    title: 'fix(resolver): keep deterministic workspace lock ordering under offline mode',
    state: 'MERGED',
    createdAt: '2026-09-02T11:15:00Z',
    mergedAt: '2026-09-04T20:10:00Z',
    additions: 91,
    deletions: 27,
    authorAssociation: 'CONTRIBUTOR',
    selfMerged: false,
    attested: true,
    anchorStatus: 'confirmed',
    bitcoinBlockHeight: 928412,
    hasWebFlowReceipt: true,
    upstreamStatus: 'alive',
    upstreamDetail: 'ok',
    recordPath: 'ledger/records/PR_kwDOPreviewCargo04.json',
  },
  {
    recordId: 'PR_kwDOPreviewArch05',
    repoFullName: 'archive-org/legacy-parser',
    repoId: 90112233,
    repoCreatedAt: '2019-06-10T10:00:00Z',
    isFork: false,
    starsAtCapture: 4200,
    primaryLanguage: 'Python',
    prNumber: 412,
    title: 'fix: reject trailing non-canonical varuint bytes in strict binary decoder',
    state: 'MERGED',
    createdAt: '2025-08-14T13:00:00Z',
    mergedAt: '2025-08-16T09:45:00Z',
    additions: 53,
    deletions: 14,
    authorAssociation: 'CONTRIBUTOR',
    selfMerged: false,
    attested: true,
    anchorStatus: 'confirmed',
    bitcoinBlockHeight: 928412,
    hasWebFlowReceipt: false,
    upstreamStatus: 'archived',
    upstreamDetail: 'archived',
    recordPath: 'ledger/records/PR_kwDOPreviewArch05.json',
  },
  {
    recordId: 'PR_kwDOPreviewGone06',
    repoFullName: 'removed-org/retired-sdk',
    repoId: 90445566,
    repoCreatedAt: '2022-01-20T00:00:00Z',
    isFork: false,
    starsAtCapture: 1900,
    primaryLanguage: 'Swift',
    prNumber: 89,
    title: 'fix: handle empty diff fallback digest without crashing verifier',
    state: 'MERGED',
    createdAt: '2025-05-03T07:30:00Z',
    mergedAt: '2025-05-04T15:20:00Z',
    additions: 29,
    deletions: 7,
    authorAssociation: 'CONTRIBUTOR',
    selfMerged: false,
    attested: true,
    anchorStatus: 'confirmed',
    bitcoinBlockHeight: 928412,
    hasWebFlowReceipt: false,
    upstreamStatus: 'gone',
    upstreamDetail: 'private_or_deleted',
    recordPath: 'ledger/records/PR_kwDOPreviewGone06.json',
  },
]);

function makeManifest(theme) {
  return ManifestSchema.parse({
    schema: SCHEMA_URIS.manifest,
    generatedAt: '2026-12-19T02:15:00Z',
    attestationMode: 'p1-attested',
    contributor: { userId: 42424242, login: 'mira-oss' },
    syncState: {
      backfillCompleted: true,
      backfillCursorYear: null,
      backfillProgress: { discovered: 5, processed: 5 },
      lastIncrementalCursor: '2026-12-19T02:15:00Z',
      lastHeartbeatAt: '2026-12-19T02:15:00Z',
      lastProbeAt: '2026-12-19T02:15:00Z',
    },
    stats: {
      totalExternalMergedPRs: 5,
      attestedMergedPRs: 5,
      retainedUnverifiedCount: 0,
      uniqueExternalRepos: 5,
      anchoredRecords: 5,
      pendingAnchorRecords: 0,
      upstreamAliveRepos: 3,
      upstreamArchivedRepos: 1,
      upstreamGoneRepos: 1,
      latestConfirmedBitcoinBlock: 928412,
    },
    displayFilters: {
      theme,
      minStars: 0,
      topRepos: 5,
      excludeSelfMerged: true,
      blacklistedRepoIds: [],
      showStats: false,
      shownCount: 5,
      collectedCount: 5,
      attestedCount: 5,
    },
    policyVersion: '2026.12',
  });
}

function safeRender(opts) {
  const out = renderCards({
    manifest: makeManifest(opts.theme),
    index: DEMO_INDEX,
    headMeta: { headSeq: 12, headDigestPrefix: '9f4c2b1a' },
    anchorMeta: { status: 'confirmed', bitcoinBlockHeight: 928412 },
    originReceiptCount: 3,
    ...opts,
  });
  for (const [m, svg] of [['light', out.lightSvg], ['dark', out.darkSvg]]) {
    const check = validateSvgSafety(svg);
    if (!check.ok) throw new Error(`Safety failed (${opts.theme}/${m}): ${check.errors.join('; ')}`);
  }
  return out;
}

function escapeHtml(s) {
  return s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function main() {
  const args = process.argv.slice(2);
  let target = 'all';
  let outPath = resolve(ROOT_DIR, '.gitreceipt-theme-preview.html');

  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--out' && args[i + 1]) {
      outPath = resolve(args[i + 1]);
      i += 1;
    } else if (!args[i].startsWith('-')) {
      target = args[i];
    }
  }

  const themesToShow =
    target === 'all'
      ? [...SUPPORTED_THEMES]
      : SUPPORTED_THEMES.includes(target)
        ? [target]
        : (() => {
            throw new Error(`Unknown theme "${target}". Choose "all" or one of: ${SUPPORTED_THEMES.join(', ')}`);
          })();

  const sections = [];

  // Hero: Featured Portfolio + Postage Stamp + Custom Receipt
  if (target === 'all') {
    const portfolioZh = safeRender({
      theme: 'portfolio',
      locale: 'zh-CN',
      featuredPrs: 3,
      pinnedPrs: ['vercel/next.js#74218'],
      accent: 'cobalt',
      customTitle: '2026 核心开源代表作',
    });
    const stampZh = safeRender({
      theme: 'stamp',
      locale: 'zh-CN',
      featuredPrs: 2,
      accent: 'vermilion',
    });
    const stampDarkEmerald = safeRender({
      theme: 'stamp',
      locale: 'en',
      featuredPrs: 2,
      accent: 'emerald',
      customTitle: 'SYSTEMS POSTAGE · 2026',
      year: 2026,
    });
    const receiptFeatured = safeRender({
      theme: 'receipt',
      locale: 'zh-CN',
      featuredPrs: 2,
      pinnedPrs: ['rust-lang/cargo#15104'],
      accent: 'amber',
      customTitle: '开源修 Bug 凭条',
    });
    const featuredMd = formatFeaturedPrsMarkdown(portfolioZh.featuredPrs, 'zh-CN');

    sections.push(`
      <section class="section">
        <h2>01 · 新主题：代表作履历卡 <code>portfolio</code>（30 秒看懂你解决过什么问题）</h2>
        <p class="desc">直出真实 PR 标题、语言色条、代码增删行数、置顶标记与其余仓库，支持深浅双色 + 自定义强调色 + 副标题。</p>
        <div class="pair-wide">
          <div class="stage light"><div class="tag">Light · zh-CN · accent=cobalt · pin=next.js#74218</div>${portfolioZh.lightSvg}</div>
          <div class="stage dark"><div class="tag">Dark · zh-CN · accent=cobalt</div>${portfolioZh.darkSvg}</div>
        </div>
        <details class="md-box" open>
          <summary>自动同步生成的 <code>cards/featured-prs.md</code>（可直接贴在 README 卡片下方，每条 PR 都能点开跳转）</summary>
          <pre>${escapeHtml(featuredMd)}</pre>
        </details>
      </section>

      <section class="section">
        <h2>02 · 新主题：复古纪念邮票 <code>stamp</code> + 热敏小票代表作模式</h2>
        <p class="desc">纯矢量齿孔边框 + 倾斜圆形官方邮戳；所有老主题（如热敏小票）也全部升级支持「精选代表作 + 自定义强调色 + 按年份筛选 + 自定义副标题」。</p>
        <div class="trio">
          <div class="stage light"><div class="tag">stamp · Light · zh-CN · vermilion</div>${stampZh.lightSvg}</div>
          <div class="stage dark"><div class="tag">stamp · Dark · EN · emerald · year=2026</div>${stampDarkEmerald.darkSvg}</div>
          <div class="stage light"><div class="tag">receipt · Light · zh-CN · amber · featured=2</div>${receiptFeatured.lightSvg}</div>
        </div>
      </section>

      <section class="section">
        <h2>03 · 6 套官方主题全览 + 自定义强调色预设（<code>${ACCENT_PRESETS.join(' · ')}</code> + 任意 <code>#rrggbb</code>）</h2>
        <p class="desc">主题注册表已升级为插件化声明结构（作者 / 中英简介 / 布局），附带 <code>docs/THEMES.md</code> 和本预览脚本，社区可以直接提 PR 投稿新主题或矢量艺术样式。</p>
        <div class="pair-wide">
          <div class="stage light"><div class="tag">github · featured=2 · accent=violet</div>${safeRender({ theme: 'github', locale: 'zh-CN', featuredPrs: 2, accent: 'violet' }).lightSvg}</div>
          <div class="stage dark"><div class="tag">rail · featured=2 · accent=amber</div>${safeRender({ theme: 'rail', locale: 'zh-CN', featuredPrs: 2, accent: 'amber' }).darkSvg}</div>
        </div>
      </section>
    `);
  } else {
    for (const theme of themesToShow) {
      const def = getTheme(theme);
      const en = safeRender({ theme, locale: 'en', featuredPrs: 2 });
      const zh = safeRender({ theme, locale: 'zh-CN', featuredPrs: 2, accent: 'cobalt' });
      sections.push(`
        <section class="section">
          <h2>Theme: <code>${theme}</code> (${def.width}px · ${def.layout} · by @${escapeHtml(def.author)})</h2>
          <p class="desc">${escapeHtml(def.description['zh-CN'])} / ${escapeHtml(def.description.en)}</p>
          <div class="${def.layout === 'wide' ? 'pair-wide' : 'trio'}">
            <div class="stage light"><div class="tag">EN · Light</div>${en.lightSvg}</div>
            <div class="stage dark"><div class="tag">EN · Dark</div>${en.darkSvg}</div>
            <div class="stage light"><div class="tag">zh-CN · Light · accent=cobalt</div>${zh.lightSvg}</div>
            <div class="stage dark"><div class="tag">zh-CN · Dark · accent=cobalt</div>${zh.darkSvg}</div>
          </div>
        </section>
      `);
    }
  }

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>GitReceipt v0.3 Local Preview Gallery</title>
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 28px 24px 56px;
    background: #f4f1ea;
    color: #18181b;
    font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Segoe UI', sans-serif;
    line-height: 1.5;
  }
  .wrap { max-width: 1240px; margin: 0 auto; display: flex; flex-direction: column; gap: 32px; }
  header {
    background: #ffffff;
    border: 1px solid #ddd6c7;
    border-radius: 14px;
    padding: 20px 24px;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 16px;
    flex-wrap: wrap;
  }
  header h1 { margin: 0; font-size: 22px; letter-spacing: -0.02em; }
  header p { margin: 4px 0 0; color: #544f47; font-size: 13.5px; }
  .pill {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11.5px;
    padding: 5px 11px;
    border-radius: 999px;
    background: #fef2f2;
    color: #b42318;
    border: 1px solid #f3c6c2;
    font-weight: 600;
  }
  .section {
    background: #ffffff;
    border: 1px solid #ddd6c7;
    border-radius: 14px;
    padding: 20px 22px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .section h2 { margin: 0; font-size: 16.5px; letter-spacing: -0.01em; }
  .desc { margin: 0; font-size: 13px; color: #544f47; }
  code {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.9em;
    background: #f3efe6;
    padding: 1px 6px;
    border-radius: 4px;
  }
  .pair-wide { display: grid; grid-template-columns: 1fr; gap: 14px; }
  .trio { display: grid; grid-template-columns: repeat(auto-fit, minmax(330px, 1fr)); gap: 16px; align-items: start; }
  .stage {
    border-radius: 10px;
    padding: 14px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    overflow-x: auto;
  }
  .stage.light { background: #ffffff; border: 1px solid #d0d7de; }
  .stage.dark { background: #0d1117; border: 1px solid #30363d; color: #c9d1d9; }
  .stage svg { max-width: 100%; height: auto; display: block; }
  .tag {
    align-self: flex-start;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11px;
    opacity: 0.78;
  }
  .md-box {
    border: 1px solid #e2ddd3;
    border-radius: 8px;
    padding: 10px 14px;
    background: #faf8f4;
    font-size: 12.5px;
  }
  .md-box summary { cursor: pointer; font-weight: 600; }
  .md-box pre {
    margin: 10px 0 0;
    padding: 10px 12px;
    background: #ffffff;
    border: 1px solid #e2ddd3;
    border-radius: 6px;
    overflow-x: auto;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11.5px;
    line-height: 1.55;
  }
</style>
</head>
<body>
  <div class="wrap">
    <header>
      <div>
        <h1>GitReceipt v0.3 本地预览画廊（未提交 / 未推送）</h1>
        <p>精选代表作 PR · 复古纪念邮票 · 自定义强调色 &amp; 副标题 · 年份筛选 · 社区主题投稿套件</p>
      </div>
      <span class="pill">LOCAL PREVIEW · 6 THEMES · ALL SAFE SVG</span>
    </header>
    ${sections.join('\n')}
  </div>
</body>
</html>`;

  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, html, 'utf8');
  console.log(`[preview-theme] Wrote ${outPath} (${themesToShow.length} theme(s))`);
}

main();
