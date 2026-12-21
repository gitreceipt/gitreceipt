import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { validateSvgSafety } from '@gitreceipt/renderer';
import { describe, expect, it } from 'vitest';

import {
  AI_AGENT_PROMPT,
  CLI_QUICKSTART_COMMANDS,
  LLMS_INSTALL_RAW_URL,
  LLMS_INSTALL_SHA256,
} from './quickstart.js';
import { getAllSpecimenThemes, renderLiveThemeSpecimen } from './specimen.js';

describe('live @gitreceipt/renderer 6-theme specimen & llms.txt', () => {
  it('renders safe light and dark SVGs across all 6 themes with confirmed OTS anchor and GPG receipts', () => {
    const themes = getAllSpecimenThemes();
    expect(themes).toEqual(['receipt', 'portfolio', 'stamp', 'github', 'emission', 'rail']);

    for (const theme of themes) {
      const out = renderLiveThemeSpecimen(theme);
      expect(validateSvgSafety(out.lightSvg)).toEqual({ ok: true });
      expect(validateSvgSafety(out.darkSvg)).toEqual({ ok: true });
      expect(out.lightSvg).toContain('<svg');
      expect(out.darkSvg).toContain('<svg');
      expect(out.lightSvg).toMatch(/928,?412/);
      expect(out.darkSvg).toMatch(/928,?412/);
      expect(out.lightSvg).toContain('3/4 GPG');
      expect(out.darkSvg).toContain('3/4 GPG');
      expect(out.lightSvg).not.toContain('★');
      expect(out.darkSvg).not.toContain('★');
    }
  });

  it('caches specimens by both locale and theme across language switches', () => {
    for (const theme of getAllSpecimenThemes()) {
      const en = renderLiveThemeSpecimen(theme, 'en');
      const zh = renderLiveThemeSpecimen(theme, 'zh-CN');
      expect(zh.lightSvg).toContain('外部仓库已合并 PR');
      expect(zh.darkSvg).toContain('外部仓库已合并 PR');
      expect(en.lightSvg).toContain('External Merged PRs');
      expect(renderLiveThemeSpecimen(theme)).toBe(en);
    }
  });

  it('keeps CLI quickstart, AI Agent prompt, and public/llms.txt aligned with pinned Document-SHA256', () => {
    expect(CLI_QUICKSTART_COMMANDS).toContain('npx @gitreceipt/cli@0.3.0 init');
    expect(AI_AGENT_PROMPT).toContain(LLMS_INSTALL_RAW_URL);
    expect(AI_AGENT_PROMPT).toContain('--theme=receipt');

    const llmsTxt = readFileSync(resolve(import.meta.dirname, '../../public/llms.txt'), 'utf8');
    expect(llmsTxt).toContain(LLMS_INSTALL_SHA256);
    expect(llmsTxt).toContain(LLMS_INSTALL_RAW_URL);
    expect(llmsTxt).toContain('gitreceipt-data');
    expect(llmsTxt).toContain('snapshot_membership');
    for (const file of ['README.md', 'README.zh-CN.md', 'docs/llms-install.md']) {
      const text = readFileSync(resolve(import.meta.dirname, '../../../..', file), 'utf8');
      expect(text.includes(LLMS_INSTALL_SHA256), file).toBe(true);
      for (const mode of ['light', 'dark']) {
        expect(text.includes(`gitreceipt-data/cards/summary-${mode}.svg`), file).toBe(true);
        expect(text.includes(`gitreceipt-data/cards/card-${mode}.svg`), file).toBe(false);
      }
    }
  });
});
