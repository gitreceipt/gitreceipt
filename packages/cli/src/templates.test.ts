import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  DEFAULT_ALGORITHM_POLICY,
  DEFAULT_THEME,
  OFFICIAL_WORKFLOW_REF_PREFIX,
  README_MARKER_END,
  README_MARKER_START,
  SUPPORTED_THEMES,
  VERIFIER_BASE_URL,
  WORKFLOW_PATH,
  evaluateCollectorTrust,
} from '@gitreceipt/protocol';

import {
  EMBEDDED_RELEASE,
  extractExistingCronMinute,
  generateDependabotYaml,
  generateReadmeSnippet,
  generateWorkflowYaml,
  getCliAlgorithmPolicy,
  inspectWorkflowYaml,
  parseGitHubRemoteUrl,
  pickRandomCronMinute,
  upsertReadmeSnippet,
} from './index.js';

describe('templates and workflow parser', () => {
  it('generates RFC §9.2 workflow YAML with instant push trigger, randomized cron, minimal permissions, and version comment', () => {
    const defaultYaml = generateWorkflowYaml({ cronMinute: 17 });
    expect(defaultYaml).toContain(`theme: ${DEFAULT_THEME}`);
    expect(defaultYaml).toContain('theme: receipt');
    expect(defaultYaml).not.toContain('include_stats_only:');

    for (const theme of SUPPORTED_THEMES) {
      const themedYaml = generateWorkflowYaml({ theme, cronMinute: 17 });
      expect(themedYaml).toContain(`theme: ${theme}`);
    }

    const sha = 'a'.repeat(40);
    const yaml = generateWorkflowYaml({
      theme: 'emission',
      minStars: 25,
      topRepos: 8,
      excludeSelfMerged: true,
      excludeRepoIds: [456, 123],
      showStats: true,
      includeStatsOnly: true,
      includeOriginReceipt: false,
      workflowRef: sha,
      cronMinute: 17,
    });

    expect(yaml).toContain('branches: [main, master]');
    expect(yaml).toContain(`- '${WORKFLOW_PATH}'`);
    expect(yaml).toContain("cron: '17 2 * * *'");
    expect(yaml).toContain('workflow_dispatch:');
    expect(yaml).toContain('contents: write');
    expect(yaml).toContain('id-token: write');
    expect(yaml).not.toContain('actions: write');
    expect(yaml).not.toContain('secrets:');
    expect(yaml).toContain(
      `uses: ${EMBEDDED_RELEASE.workflowUsesPrefix}${sha} # ${EMBEDDED_RELEASE.tag}`,
    );
    expect(yaml).toContain('theme: emission');
    expect(yaml).toContain('min_stars: 25');
    expect(yaml).toContain('top_repos: 8');
    expect(yaml).toContain('exclude_self_merged: true');
    expect(yaml).toContain("exclude_repo_ids: '456,123'");
    expect(yaml).toContain('include_stats_only: true');
    expect(yaml).toContain('include_origin_receipt: false');
    expect(yaml).toContain('show_stats: true');

    expect(extractExistingCronMinute(yaml)).toBe(17);
  });

  it('generates randomized cron minutes strictly within 0..59', () => {
    for (let i = 0; i < 200; i += 1) {
      const minute = pickRandomCronMinute();
      expect(Number.isInteger(minute)).toBe(true);
      expect(minute).toBeGreaterThanOrEqual(0);
      expect(minute).toBeLessThanOrEqual(59);
    }
  });

  it('rejects invalid cron minutes and unsafe workflow refs', () => {
    expect(() => generateWorkflowYaml({ cronMinute: -1 })).toThrow(/cronMinute/);
    expect(() => generateWorkflowYaml({ cronMinute: 60 })).toThrow(/cronMinute/);
    expect(() => generateWorkflowYaml({ cronMinute: 12.5 })).toThrow(/cronMinute/);
    expect(() => generateWorkflowYaml({ workflowRef: 'main\nrun: evil' })).toThrow(/workflowRef/);
    expect(() => generateWorkflowYaml({ workflowRef: '../evil' })).toThrow(/workflowRef/);
  });

  it('generates dark/light <picture> README snippet and upserts idempotently', () => {
    const snippet = generateReadmeSnippet({ username: 'alice', repoName: 'alice' });
    expect(snippet.indexOf('compact-dark.svg')).toBeGreaterThan(0);
    expect(snippet.indexOf('compact-light.svg')).toBeLessThan(snippet.indexOf('summary-dark.svg'));
    expect(snippet.startsWith(README_MARKER_START)).toBe(true);
    expect(snippet.endsWith(README_MARKER_END)).toBe(true);
    expect(snippet).toContain('href="https://github.com/alice/alice/tree/gitreceipt-data"');
    expect(snippet).toContain(
      'media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/alice/alice/gitreceipt-data/cards/summary-dark.svg"',
    );
    expect(snippet).toContain(
      'media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/alice/alice/gitreceipt-data/cards/summary-light.svg"',
    );
    expect(snippet).toContain(
      `href="${VERIFIER_BASE_URL}?u=alice">Verify this receipt</a>`,
    );
    expect(snippet).toContain(
      'href="https://raw.githubusercontent.com/alice/alice/gitreceipt-data/ledger/snapshot-bundle.json">Download offline snapshot</a>',
    );
    expect(snippet.toLowerCase()).not.toContain('backed up');

    const first = upsertReadmeSnippet('# Hello World\n\nBio text.\n', snippet);
    expect(first.action).toBe('inserted');
    expect(first.content).toContain('# Hello World');

    const second = upsertReadmeSnippet(first.content, snippet);
    expect(second.action).toBe('unchanged');
    expect(second.content).toBe(first.content);

    const updatedSnippet = generateReadmeSnippet({ username: 'alice', repoName: 'custom-repo' });
    const third = upsertReadmeSnippet(second.content, updatedSnippet);
    expect(third.action).toBe('updated');
    expect(third.content.split(README_MARKER_START).length - 1).toBe(1);
    expect(third.content.split(README_MARKER_END).length - 1).toBe(1);
    expect(third.content).toContain('alice/custom-repo/gitreceipt-data');
  });

  it('rejects malformed or duplicate README markers', () => {
    const snippet = generateReadmeSnippet({ username: 'alice' });
    expect(() => upsertReadmeSnippet(`${README_MARKER_START}\nmissing end`, snippet)).toThrow(
      /Malformed/,
    );
    expect(() =>
      upsertReadmeSnippet(
        `${README_MARKER_START}\na\n${README_MARKER_END}\n${README_MARKER_START}\nb\n${README_MARKER_END}`,
        snippet,
      ),
    ).toThrow(/Duplicate/);
  });

  it('generates Dependabot github-actions weekly config', () => {
    const yaml = generateDependabotYaml();
    expect(yaml).toContain('version: 2');
    expect(yaml).toContain("package-ecosystem: 'github-actions'");
    expect(yaml).toContain("interval: 'weekly'");
  });

  it('parses common GitHub remote URL formats and rejects non-GitHub URLs', () => {
    expect(parseGitHubRemoteUrl('https://github.com/alice/alice.git')).toEqual({
      owner: 'alice',
      repo: 'alice',
    });
    expect(parseGitHubRemoteUrl('https://github.com/alice/my-repo')).toEqual({
      owner: 'alice',
      repo: 'my-repo',
    });
    expect(parseGitHubRemoteUrl('git@github.com:alice/alice.git')).toEqual({
      owner: 'alice',
      repo: 'alice',
    });
    expect(parseGitHubRemoteUrl('ssh://git@github.com/alice/alice.git')).toEqual({
      owner: 'alice',
      repo: 'alice',
    });
    expect(parseGitHubRemoteUrl('https://gitlab.com/alice/alice.git')).toBeNull();
    expect(parseGitHubRemoteUrl('not-a-url')).toBeNull();
  });

  it('inspects workflow YAML permissions and uses references cleanly', () => {
    const yaml = generateWorkflowYaml({
      workflowRef: 'b'.repeat(40),
      cronMinute: 42,
    });
    const inspected = inspectWorkflowYaml(yaml);
    expect(inspected.permissions['contents']).toBe('write');
    expect(inspected.permissions['id-token']).toBe('write');
    expect(inspected.permissions['actions']).toBeUndefined();
    expect(inspected.hasWriteAllPermissions).toBe(false);
    expect(inspected.usesRefs).toHaveLength(1);
    expect(inspected.usesRefs[0]?.ref).toBe('b'.repeat(40));
    expect(inspected.usesRefs[0]?.versionComment).toBe(EMBEDDED_RELEASE.tag);
    expect(inspected.withInputs['theme']).toBe(DEFAULT_THEME);

    const yamlWithOptOut = generateWorkflowYaml({
      workflowRef: 'b'.repeat(40),
      cronMinute: 42,
      includeOriginReceipt: false,
    });
    expect(inspectWorkflowYaml(yamlWithOptOut).withInputs['include_origin_receipt']).toBe('false');

    const inlinePerm = inspectWorkflowYaml(
      'permissions: { contents: write, id-token: write }\njobs:\n  sync:\n    uses: gitreceipt/gitreceipt/.github/workflows/sync.yml@main # v0.1.0\n',
    );
    expect(inlinePerm.permissions['contents']).toBe('write');
    expect(inlinePerm.permissions['id-token']).toBe('write');
    expect(inlinePerm.usesRefs[0]?.ref).toBe('main');
  });

  it('merges embedded collectorRelease into getCliAlgorithmPolicy without overriding existing policy entries', () => {
    const releaseSha = 'a'.repeat(40);
    const bundleSha = 'b'.repeat(40);
    const merged = getCliAlgorithmPolicy(DEFAULT_ALGORITHM_POLICY, {
      version: 'v0.99.0',
      commitSha: releaseSha,
      bundleCommitSha: bundleSha,
      status: 'active',
      untrustedFromBitcoinHeight: null,
    });

    const evalRes = evaluateCollectorTrust({
      policy: merged,
      workflowRef: `${OFFICIAL_WORKFLOW_REF_PREFIX}${releaseSha}`,
      workflowSha: releaseSha,
    });
    expect(evalRes.status).toBe('pass');
    expect(evalRes.collectorStatus).toBe('active');

    // Existing revoked entry in base policy MUST NOT be overridden back to active
    const revokedBase = {
      ...DEFAULT_ALGORITHM_POLICY,
      trustedCollectors: [
        {
          workflowRefPrefix: OFFICIAL_WORKFLOW_REF_PREFIX,
          releases: [
            {
              version: 'v0.1.0',
              commitSha: releaseSha,
              bundleCommitSha: bundleSha,
              status: 'revoked' as const,
              untrustedFromBitcoinHeight: 900_000,
            },
          ],
        },
      ],
    };
    const mergedWithRevoked = getCliAlgorithmPolicy(revokedBase, {
      version: 'v0.1.0',
      commitSha: releaseSha,
      bundleCommitSha: bundleSha,
      status: 'active',
      untrustedFromBitcoinHeight: null,
    });
    const evalRevoked = evaluateCollectorTrust({
      policy: mergedWithRevoked,
      workflowRef: `${OFFICIAL_WORKFLOW_REF_PREFIX}${releaseSha}`,
      workflowSha: releaseSha,
    });
    expect(evalRevoked.status).toBe('fail');
    expect(evalRevoked.collectorStatus).toBe('revoked');

    // Verify embedded-release.ts matches scripts/release.mjs `inject-cli` in-place constant pattern
    const embeddedSource = readFileSync(
      fileURLToPath(new URL('./embedded-release.ts', import.meta.url)),
      'utf8',
    );
    expect(embeddedSource).toMatch(/^const RELEASE_VERSION\s*=\s*'[^']+';$/m);
    expect(embeddedSource).toMatch(/^const EMBEDDED_WORKFLOW_COMMIT_SHA:\s*string\s*\|\s*null\s*=/m);
    expect(embeddedSource).toMatch(/^const EMBEDDED_BUNDLE_COMMIT_SHA:\s*string\s*\|\s*null\s*=/m);
    expect(embeddedSource).toMatch(/^const EMBEDDED_RELEASED_AT:\s*string\s*\|\s*null\s*=/m);
  });

  it('emits thematic org/lang filters, sync_readme_featured, and collapsible README featured markers', () => {
    const yaml = generateWorkflowYaml({
      theme: 'portfolio',
      orgs: ['vercel', 'rust-lang'],
      languages: ['Rust', 'TypeScript'],
      syncReadmeFeatured: true,
      cronMinute: 12,
    });
    expect(yaml).toContain("orgs: 'vercel,rust-lang'");
    expect(yaml).toContain("languages: 'Rust,TypeScript'");
    expect(yaml).toContain('sync_readme_featured: true');

    const snippet = generateReadmeSnippet({
      username: 'alice',
      locale: 'zh-CN',
      hasFeaturedPrs: true,
      withFeaturedLinks: true,
    });
    expect(snippet).toContain('cards/featured-prs.md');
    expect(snippet).toContain('<!-- GITRECEIPT:FEATURED:START -->');
    expect(snippet).toContain('<!-- GITRECEIPT:FEATURED:END -->');
    expect(snippet).toContain('<details>');

    // Red-team regression M1: newlines / control chars in customTitle must be rejected
    expect(() =>
      generateWorkflowYaml({
        customTitle: 'hi\npermissions:\n  actions: write',
        cronMinute: 12,
      }),
    ).toThrow();

    // Red-team regression M6: portfolio with explicit featuredPrs: 0 emits featured_prs: '0'
    const portfolioZeroYaml = generateWorkflowYaml({
      theme: 'portfolio',
      featuredPrs: 0,
      cronMinute: 12,
    });
    expect(portfolioZeroYaml).toContain("featured_prs: '0'");

    // Red-team regression M4: re-running upsertReadmeSnippet preserves already-synced featured PR links
    const syncedFeatured = [
      '<!-- GITRECEIPT:FEATURED:START -->',
      '<details>',
      '<summary>Featured external PRs (1)</summary>',
      '',
      '- **[vercel/next.js#74218](https://github.com/vercel/next.js/pull/74218)** — real synced PR',
      '',
      '</details>',
      '<!-- GITRECEIPT:FEATURED:END -->',
    ].join('\n');
    const existingSyncedReadme = snippet.replace(
      /<!-- GITRECEIPT:FEATURED:START -->[\s\S]*<!-- GITRECEIPT:FEATURED:END -->/,
      syncedFeatured,
    );
    const reUpserted = upsertReadmeSnippet(existingSyncedReadme, snippet);
    expect(reUpserted.content).toContain('real synced PR');
    expect(reUpserted.content).not.toContain('首次同步后自动更新直达链接');
  });
});
