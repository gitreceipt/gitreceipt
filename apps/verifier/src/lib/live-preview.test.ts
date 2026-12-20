import { describe, expect, it } from 'vitest';

import {
  fetchLivePreview,
  formatLivePreviewError,
  LivePreviewError,
  renderLivePreviewCards,
} from './live-preview.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('live-preview (client-side instant GitHub PR card preview)', () => {
  it('fetches external merged PRs, enriches repo metadata, detects existing snapshot, and renders honest unsigned preview SVGs', async () => {
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('https://api.github.com/search/issues')) {
        return jsonResponse({
          total_count: 3,
          items: [
            {
              node_id: 'PR_kwDO1',
              number: 42,
              title: 'feat: improve rendering',
              repository_url: 'https://api.github.com/repos/vitejs/vite',
              created_at: '2026-11-01T00:00:00Z',
              closed_at: '2026-11-02T00:00:00Z',
              pull_request: { merged_at: '2026-11-02T00:00:00Z' },
              author_association: 'CONTRIBUTOR',
            },
            {
              node_id: 'PR_kwDO2',
              number: 99,
              title: 'fix: archive edge case',
              repository_url: 'https://api.github.com/repos/org/archived-lib',
              created_at: '2026-10-01T00:00:00Z',
              closed_at: '2026-10-03T00:00:00Z',
              pull_request: { merged_at: '2026-10-03T00:00:00Z' },
              author_association: 'CONTRIBUTOR',
            },
            // Own-repo PR should always be excluded even if returned
            {
              node_id: 'PR_kwDO3',
              number: 1,
              title: 'self pr',
              repository_url: 'https://api.github.com/repos/alice/own-repo',
              created_at: '2026-10-01T00:00:00Z',
              closed_at: '2026-10-02T00:00:00Z',
              pull_request: { merged_at: '2026-10-02T00:00:00Z' },
              author_association: 'OWNER',
            },
          ],
        });
      }
      if (url === 'https://raw.githubusercontent.com/alice/alice/gitreceipt-data/ledger/snapshot-bundle.json' && init?.method === 'HEAD') {
        return new Response(null, { status: 200 });
      }
      if (url.startsWith('https://api.github.com/search/repositories')) {
        return jsonResponse({
          total_count: 2,
          items: [
            {
              full_name: 'vitejs/vite',
              id: 257485422,
              stargazers_count: 72000,
              language: 'TypeScript',
              archived: false,
              created_at: '2020-04-21T00:00:00Z',
              fork: false,
            },
            {
              full_name: 'org/archived-lib',
              id: 999111,
              stargazers_count: 350,
              language: 'Rust',
              archived: true,
              created_at: '2021-01-01T00:00:00Z',
              fork: false,
            },
          ],
        });
      }
      return new Response(null, { status: 404 });
    };

    const preview = await fetchLivePreview('@alice', mockFetch);
    expect(preview.login).toBe('alice');
    expect(preview.sampledCount).toBe(2);
    expect(preview.hasVerifiedSnapshot).toBe(true);
    expect(preview.repoMetaPartial).toBe(false);
    expect(preview.manifest.stats.uniqueExternalRepos).toBe(2);
    expect(preview.manifest.stats.upstreamArchivedRepos).toBe(1);

    const receiptZh = renderLivePreviewCards(preview, 'receipt', 'zh-CN');
    expect(receiptZh.lightSvg).toContain('@alice');
    expect(receiptZh.lightSvg).toContain('vitejs/vite');
    expect(receiptZh.lightSvg).toContain('72k');
    expect(receiptZh.lightSvg).toContain('未签名预览');
    expect(receiptZh.lightSvg).toContain('实时未签名预览');
    expect(receiptZh.lightSvg).not.toContain('SIGSTORE');
    expect(receiptZh.lightSvg).not.toContain('可离线验证的快照');

    const githubEn = renderLivePreviewCards(preview, 'github', 'en');
    expect(githubEn.darkSvg).toContain('Unsigned preview');
    expect(githubEn.darkSvg).toContain('gitreceipt.org');
    expect(githubEn.darkSvg).not.toContain('SIGSTORE');
  });

  it('degrades gracefully when secondary repo metadata hits rate limits and reports 422 / 403 cleanly', async () => {
    const partialFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('https://api.github.com/search/issues')) {
        return jsonResponse({
          total_count: 150,
          items: [
            {
              node_id: 'PR_1',
              number: 7,
              title: 'fix: crash',
              repository_url: 'https://api.github.com/repos/owner/repo',
              created_at: '2026-12-01T00:00:00Z',
              closed_at: '2026-12-02T00:00:00Z',
              pull_request: { merged_at: '2026-12-02T00:00:00Z' },
            },
          ],
        });
      }
      return new Response(null, { status: 403 });
    };

    const preview = await fetchLivePreview('bob', partialFetch);
    expect(preview.truncated).toBe(true);
    expect(preview.totalCount).toBe(150);
    expect(preview.repoMetaPartial).toBe(true);
    expect(preview.hasVerifiedSnapshot).toBe(false);
    expect(preview.index[0]?.starsAtCapture).toBe(0);

    const notFoundFetch: typeof fetch = async () => new Response(null, { status: 422 });
    await expect(fetchLivePreview('ghost-user-xyz', notFoundFetch)).rejects.toMatchObject({
      code: 'USER_NOT_FOUND',
    });

    const rateLimitedFetch: typeof fetch = async () => new Response(null, { status: 403 });
    await expect(fetchLivePreview('bob', rateLimitedFetch)).rejects.toMatchObject({
      code: 'RATE_LIMITED',
    });

    expect(formatLivePreviewError(new LivePreviewError('USER_NOT_FOUND', 'ghost', ''), 'zh-CN')).toContain('@ghost');
    expect(formatLivePreviewError(new LivePreviewError('RATE_LIMITED', 'bob', ''), 'en')).toContain('rate limit');
  });
});
