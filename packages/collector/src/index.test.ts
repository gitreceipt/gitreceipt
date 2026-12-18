import { describe, expect, it } from 'vitest';

import {
  COLLECTOR_GITHUB_API_ORIGIN,
  COLLECTOR_METADATA,
  CollectorConfigError,
  loadCollectorConfig,
} from './index.js';

describe('collector metadata & config', () => {
  it('exports @gitreceipt/collector metadata bound to gitreceipt-data', () => {
    expect(COLLECTOR_METADATA.name).toBe('@gitreceipt/collector');
    expect(COLLECTOR_METADATA.dataBranch).toBe('gitreceipt-data');
    expect(COLLECTOR_GITHUB_API_ORIGIN).toBe('https://api.github.com');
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
      theme: 'github',
      minStars: 0,
      topRepos: 5,
      excludeSelfMerged: true,
      excludeRepoIds: [],
      includeStatsOnly: true,
      showStats: false,
    });
  });

  it('parses all 7 workflow inputs and optional workflow ref/sha', () => {
    const sha = 'a'.repeat(40);
    const config = loadCollectorConfig({
      GITHUB_REPOSITORY_OWNER_ID: '42',
      GITHUB_REPOSITORY: 'bob/profile',
      GITHUB_TOKEN: 'ghs_tok',
      GITHUB_WORKFLOW_REF: `gitreceipt/gitreceipt/.github/workflows/sync.yml@${sha}`,
      GITHUB_WORKFLOW_SHA: sha.toUpperCase(),
      INPUT_THEME: 'terminal',
      INPUT_MIN_STARS: '100',
      INPUT_TOP_REPOS: '8',
      INPUT_EXCLUDE_SELF_MERGED: 'false',
      INPUT_EXCLUDE_REPO_IDS: '999, 123, 999',
      INPUT_INCLUDE_STATS_ONLY: 'false',
      INPUT_SHOW_STATS: 'true',
    });

    expect(config.workflowSha).toBe(sha);
    expect(config.inputs).toEqual({
      theme: 'terminal',
      minStars: 100,
      topRepos: 8,
      excludeSelfMerged: false,
      excludeRepoIds: [123, 999],
      includeStatsOnly: false,
      showStats: true,
    });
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
});
