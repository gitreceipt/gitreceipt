import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';

import {
  COLLECTOR_GITHUB_API_ORIGIN,
  COLLECTOR_METADATA,
  CollectorConfigError,
  loadCollectorConfig,
  runMain,
} from './index.js';
import { replaceReadmeFeaturedBlock } from './pipeline.js';

describe('collector metadata & config', () => {
  it('exports @gitreceipt/collector metadata bound to gitreceipt-data and decouples library exports from CLI auto-execution', async () => {
    expect(COLLECTOR_METADATA.name).toBe('@gitreceipt/collector');
    expect(COLLECTOR_METADATA.dataBranch).toBe('gitreceipt-data');
    expect(COLLECTOR_GITHUB_API_ORIGIN).toBe('https://api.github.com');
    expect(typeof runMain).toBe('function');

    // Verify src/index.ts does not re-export ./main.js
    const thisDir = dirname(fileURLToPath(import.meta.url));
    const indexSource = readFileSync(join(thisDir, 'index.ts'), 'utf8');
    expect(indexSource).not.toContain('./main.js');

    // Bundle a wrapper ESM entrypoint importing @gitreceipt/collector via esbuild and execute it:
    // importing the library MUST NOT auto-execute runMain() even when run directly with `node`!
    const tempDir = mkdtempSync(join(tmpdir(), 'gitreceipt-lib-import-'));
    try {
      const entryPath = join(tempDir, 'wrapper.ts');
      const outPath = join(tempDir, 'wrapper.mjs');
      const collectorIndexAbs = resolve(thisDir, 'index.ts');
      writeFileSync(
        entryPath,
        [
          `import { COLLECTOR_METADATA, runMain } from ${JSON.stringify(collectorIndexAbs)};`,
          `process.stdout.write(JSON.stringify({ name: COLLECTOR_METADATA.name, hasRunMain: typeof runMain === 'function' }));`,
        ].join('\n'),
        'utf8',
      );

      await build({
        entryPoints: [entryPath],
        outfile: outPath,
        bundle: true,
        platform: 'node',
        target: 'node24',
        format: 'esm',
        conditions: ['@gitreceipt/source', 'import', 'node', 'default'],
        banner: {
          js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
        },
        logLevel: 'silent',
      });

      const stdout = execFileSync(process.execPath, [outPath], {
        encoding: 'utf8',
        env: { PATH: process.env['PATH'] ?? '' }, // intentionally NO GITHUB_* env vars!
      });
      expect(JSON.parse(stdout)).toEqual({
        name: '@gitreceipt/collector',
        hasRunMain: true,
      });
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('parses valid environment with hardcoded apiOrigin and default inputs', () => {
    const config = loadCollectorConfig({
      GITHUB_REPOSITORY_OWNER_ID: '123456',
      GITHUB_REPOSITORY: 'alice/alice',
      GITHUB_TOKEN: 'ghs_test_token',
    });

    expect(config.apiOrigin).toBe('https://api.github.com');
    expect(config.ownerId).toBe(123456);
    expect(config.repository).toBe('alice/alice');
    expect(config.repositoryOwner).toBe('alice');
    expect(config.repositoryName).toBe('alice');
    expect(config.workflowSha).toBeNull();
    expect(config.dataBranch).toBe('gitreceipt-data');
    expect(config.inputs).toEqual({
      theme: 'receipt',
      locale: 'en',
      minStars: 0,
      topRepos: 5,
      excludeSelfMerged: true,
      excludeRepoIds: [],
      includeStatsOnly: false,
      showStats: false,
      includeOriginReceipt: true,
      year: null,
      orgs: [],
      languages: [],
      featuredPrs: 0,
      pinPrs: [],
      accent: null,
      customTitle: null,
      syncReadmeFeatured: false,
    });
  });

  it('parses all workflow inputs, all 4 supported themes, and optional workflow ref/sha', () => {
    const sha = 'a'.repeat(40);
    const config = loadCollectorConfig({
      GITHUB_REPOSITORY_OWNER_ID: '42',
      GITHUB_REPOSITORY: 'bob/profile',
      GITHUB_TOKEN: 'ghs_tok',
      GITHUB_WORKFLOW_REF: `gitreceipt/gitreceipt/.github/workflows/sync.yml@${sha}`,
      GITHUB_WORKFLOW_SHA: sha.toUpperCase(),
      INPUT_THEME: 'emission',
      INPUT_LOCALE: 'zh-CN',
      INPUT_MIN_STARS: '100',
      INPUT_TOP_REPOS: '8',
      INPUT_EXCLUDE_SELF_MERGED: 'false',
      INPUT_EXCLUDE_REPO_IDS: '999, 123, 999',
      INPUT_INCLUDE_STATS_ONLY: 'true',
      INPUT_SHOW_STATS: 'true',
      INPUT_INCLUDE_ORIGIN_RECEIPT: 'false',
      INPUT_ORGS: 'Vercel, rust-lang, vercel',
      INPUT_LANGUAGES: 'Rust, TypeScript, rust',
      INPUT_SYNC_README_FEATURED: 'true',
    });

    expect(config.workflowSha).toBe(sha);
    expect(config.inputs).toEqual({
      theme: 'emission',
      locale: 'zh-CN',
      minStars: 100,
      topRepos: 8,
      excludeSelfMerged: false,
      excludeRepoIds: [123, 999],
      includeStatsOnly: true,
      showStats: true,
      includeOriginReceipt: false,
      year: null,
      orgs: ['vercel', 'rust-lang'],
      languages: ['Rust', 'TypeScript'],
      featuredPrs: 0,
      pinPrs: [],
      accent: null,
      customTitle: null,
      syncReadmeFeatured: true,
    });

    for (const theme of ['receipt', 'portfolio', 'stamp', 'github', 'emission', 'rail'] as const) {
      const parsed = loadCollectorConfig({
        GITHUB_REPOSITORY_OWNER_ID: '42',
        GITHUB_REPOSITORY: 'bob/profile',
        GITHUB_TOKEN: 'ghs_tok',
        INPUT_THEME: theme,
      });
      expect(parsed.inputs.theme).toBe(theme);
    }

    for (const retiredTheme of ['swiss', 'terminal']) {
      expect(() =>
        loadCollectorConfig({
          GITHUB_REPOSITORY_OWNER_ID: '42',
          GITHUB_REPOSITORY: 'bob/profile',
          GITHUB_TOKEN: 'ghs_tok',
          INPUT_THEME: retiredTheme,
        }),
      ).toThrow(CollectorConfigError);
    }
  });

  it('rejects forbidden target username and API origin input overrides', () => {
    expect(() =>
      loadCollectorConfig({
        GITHUB_REPOSITORY_OWNER_ID: '42',
        GITHUB_REPOSITORY: 'alice/alice',
        GITHUB_TOKEN: 'tok',
        INPUT_USERNAME: 'torvalds',
      }),
    ).toThrow(CollectorConfigError);

    expect(() =>
      loadCollectorConfig({
        GITHUB_REPOSITORY_OWNER_ID: '42',
        GITHUB_REPOSITORY: 'alice/alice',
        GITHUB_TOKEN: 'tok',
        INPUT_API_ORIGIN: 'https://evil.example.com',
      }),
    ).toThrow(CollectorConfigError);
  });

  it('rejects missing or invalid required env vars and shell injection in inputs', () => {
    expect(() =>
      loadCollectorConfig({
        GITHUB_REPOSITORY_OWNER_ID: '0',
        GITHUB_REPOSITORY: 'alice/alice',
        GITHUB_TOKEN: 'tok',
      }),
    ).toThrow(CollectorConfigError);

    expect(() =>
      loadCollectorConfig({
        GITHUB_REPOSITORY_OWNER_ID: '42',
        GITHUB_REPOSITORY: 'not-a-repo',
        GITHUB_TOKEN: 'tok',
      }),
    ).toThrow(CollectorConfigError);

    expect(() =>
      loadCollectorConfig({
        GITHUB_REPOSITORY_OWNER_ID: '42',
        GITHUB_REPOSITORY: 'alice/alice',
        GITHUB_TOKEN: 'tok',
        INPUT_EXCLUDE_REPO_IDS: '123; rm -rf /',
      }),
    ).toThrow(CollectorConfigError);

    expect(() =>
      loadCollectorConfig({
        GITHUB_REPOSITORY_OWNER_ID: '42',
        GITHUB_REPOSITORY: 'alice/alice',
        GITHUB_TOKEN: 'tok',
        GITHUB_WORKFLOW_SHA: 'not-a-sha',
      }),
    ).toThrow(CollectorConfigError);
  });

  it('replaces only the featured marker section in README.md idempotently', () => {
    const start = '<!-- GITRECEIPT:FEATURED:START -->';
    const end = '<!-- GITRECEIPT:FEATURED:END -->';
    const readme = `# Hi\n\n${start}\nold\n${end}\n\nFooter\n`;
    const block = '<details><summary>Featured</summary>\n\n- PR 1\n\n</details>';

    const updated = replaceReadmeFeaturedBlock(readme, block);
    expect(updated.status).toBe('updated');
    expect(updated.content).toContain('# Hi');
    expect(updated.content).toContain('Footer');
    expect(updated.content).toContain(block);

    const idempotent = replaceReadmeFeaturedBlock(updated.content, block);
    expect(idempotent.status).toBe('unchanged');

    expect(replaceReadmeFeaturedBlock('# No markers', block).status).toBe('missing_markers');
    expect(
      replaceReadmeFeaturedBlock(`${start}a${end}\n${start}b${end}`, block).status,
    ).toBe('duplicate_markers');

    // Explicit featured_prs: '0' on portfolio must be respected (not coerced to 3)
    const portfolioZero = loadCollectorConfig({
      GITHUB_REPOSITORY_OWNER_ID: '42',
      GITHUB_REPOSITORY: 'bob/profile',
      GITHUB_TOKEN: 'ghs_tok',
      INPUT_THEME: 'portfolio',
      INPUT_FEATURED_PRS: '0',
    });
    expect(portfolioZero.inputs.featuredPrs).toBe(0);
  });
});
