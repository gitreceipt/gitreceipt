import { describe, expect, it } from 'vitest';

import { INITIAL_STEPS, renderApp, type AppState } from '../ui/render.js';
import { getCopy, parseLocaleTag, resolveInitialLocale } from './i18n.js';
import { LLMS_INSTALL_RAW_URL, LLMS_INSTALL_SHA256 } from './quickstart.js';
import { buildSampleSnapshotArtifact } from './sample-snapshot.js';
import { runWebVerification } from './verifier-engine.js';
import { deduplicateWarnings, translateWarning } from './warnings.js';

function zhBaseState(overrides?: Partial<AppState>): AppState {
  return {
    locale: 'zh-CN',
    theme: 'light',
    offline: false,
    activeTrack: 'cli',
    specimenTheme: 'receipt',
    loginInput: '',
    status: 'idle',
    loadingMessage: '',
    error: null,
    activeArtifact: null,
    liveSteps: INITIAL_STEPS,
    session: null,
    expandedSteps: new Set(),
    expandedRecords: new Set(),
    recordQuery: '',
    recordFilter: 'all',
    recordYearFilter: '',
    recordLanguageFilter: '',
    diffChecksByRecordId: {},
    draggingDiffRecordId: null,
    copiedKey: null,
    isDraggingFile: false,
    ...overrides,
  };
}

describe('i18n (EN / 简体中文)', () => {
  it('resolves locale with strict URL -> localStorage -> navigator.language priority', () => {
    expect(parseLocaleTag('zh')).toBe('zh-CN');
    expect(parseLocaleTag('zh-CN')).toBe('zh-CN');
    expect(parseLocaleTag('zh-Hans')).toBe('zh-CN');
    expect(parseLocaleTag('en')).toBe('en');

    // URL overrides localStorage and navigator.language
    expect(
      resolveInitialLocale({ search: '?lang=zh', stored: 'en', navigatorLanguage: 'en-US' }),
    ).toBe('zh-CN');
    expect(
      resolveInitialLocale({ search: '?lang=zh-CN', stored: 'en', navigatorLanguage: 'en-US' }),
    ).toBe('zh-CN');
    expect(
      resolveInitialLocale({ search: '?lang=en', stored: 'zh-CN', navigatorLanguage: 'zh-CN' }),
    ).toBe('en');

    // localStorage overrides navigator.language
    expect(
      resolveInitialLocale({ search: '', stored: 'zh-CN', navigatorLanguage: 'en-US' }),
    ).toBe('zh-CN');
    expect(
      resolveInitialLocale({ search: '', stored: 'en', navigatorLanguage: 'zh-CN' }),
    ).toBe('en');

    // navigator.language fallback
    expect(
      resolveInitialLocale({ search: '', stored: null, navigatorLanguage: 'zh-CN' }),
    ).toBe('zh-CN');
    expect(
      resolveInitialLocale({ search: '', stored: null, navigatorLanguage: 'en-GB' }),
    ).toBe('en');
  });

  it('renders idiomatic zh-CN homepage overview with concise CLI commands, collapsed safety hash, and zero Unicode stars', () => {
    const cliHtml = renderApp(zhBaseState({ activeTrack: 'cli' }));
    expect(cliHtml).toContain('纯静态 SVG · 无需 Token · 离线可验');
    expect(cliHtml).toContain('让每一次被合并的开源贡献，都有一张小票。');
    expect(cliHtml).toContain('手动安装 (CLI)');
    expect(cliHtml).toContain('AI 安装');
    expect(cliHtml).toContain('npx @gitreceipt/cli@0.3.0 init --locale=zh-CN');
    expect(cliHtml).toContain('升级已有配置');
    expect(cliHtml).toContain('npx @gitreceipt/cli@0.3.0 init --locale=zh-CN --overwrite-workflow');
    expect(cliHtml).toContain('开源贡献凭条');
    expect(cliHtml).toContain('git commit -m &quot;chore: configure GitReceipt&quot;');
    expect(cliHtml).toContain('README.zh-CN.md#快速开始');
    expect(cliHtml).not.toContain('secondary-cli-list');
    expect(cliHtml).toContain('默认只收公开已合并 PR：');
    expect(cliHtml).toContain('不会自动擦除分支里的旧提交历史');
    expect(cliHtml).toContain('为什么这张小票可信');
    expect(cliHtml).toContain('查看完整协议文档 →');
    expect(cliHtml).toContain('详细边界与威胁模型 →');
    expect(cliHtml).toContain('data-action="toggle-lang"');
    expect(cliHtml).not.toContain('★');

    const agentHtml = renderApp(zhBaseState({ activeTrack: 'agent' }));
    expect(agentHtml).toContain(LLMS_INSTALL_RAW_URL);
    expect(agentHtml).toContain('--locale=zh-CN');
    expect(agentHtml).toContain('<details class="install-details">');
    expect(agentHtml).toContain('安全规则与文档校验哈希');
    expect(agentHtml).toContain(LLMS_INSTALL_SHA256);
    expect(getCopy('zh-CN').pageTitle).toContain('GitReceipt');
  });

  it('keeps both Chinese setup paths in sync with the selected card', () => {
    for (const specimenTheme of ['receipt', 'portfolio', 'stamp', 'github', 'emission', 'rail'] as const) {
      for (const activeTrack of ['cli', 'agent'] as const) {
        const html = renderApp(zhBaseState({ activeTrack, specimenTheme }));
        expect(html.includes('--locale=zh-CN')).toBe(true);
        expect(html.includes('外部仓库已合并 PR')).toBe(true);
        if (specimenTheme !== 'receipt' || activeTrack === 'agent') {
          expect(html.includes(`--theme=${specimenTheme} --locale=zh-CN`)).toBe(true);
        }
      }
    }
  });

  it('renders idiomatic zh-CN verifier report, honest scope banner, and localized warnings', async () => {
    const sample = buildSampleSnapshotArtifact();
    const session = await runWebVerification({
      artifact: sample,
      offline: false,
      onStep: () => {},
    });

    const firstId = session.report.records[0]!.recordId;
    const html = renderApp(
      zhBaseState({
        status: 'ready',
        activeArtifact: sample,
        liveSteps: session.steps,
        session,
        expandedRecords: new Set([firstId]),
      }),
    );

    expect(html).toContain('已验证');
    expect(html).toContain('分步校验');
    expect(html).toContain('本记录属于指定已签快照，不代表贡献完整无遗漏。');
    expect(html).toContain('RFC 6962 Merkle 包含证明与已签账本头完全匹配');
    expect(html).not.toContain('★');

    const zhWarn = translateWarning('NO_TEMPORAL_ANCHOR', 'zh-CN');
    expect(zhWarn.title).toBe('尚未附带 OpenTimestamps 公共时间戳');
    const dedup = deduplicateWarnings(['BACKFILLED_RECORD', 'MERKLE_ROOT_MISMATCH:x'], 'zh-CN');
    expect(dedup[0]?.title).toBe('Merkle 根哈希与已签账本头不匹配');
    expect(dedup[1]?.title).toBe('历史回填记录');
  });
});
