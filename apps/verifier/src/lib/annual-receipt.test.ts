import { describe, expect, it } from 'vitest';

import {
  fetchAnnualReceipt,
  getSampleAnnualReceipt,
  renderAnnualReceiptSvg,
  SAMPLE_ANNUAL_RECEIPT,
} from './annual-receipt.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('annual-receipt (2026 GitHub Year-in-Review thermal receipt)', () => {
  it('fetches 2026 repos, PRs, and commits via Search API and renders safe light/dark SVGs', async () => {
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('https://api.github.com/search/repositories')) {
        return jsonResponse({
          total_count: 3,
          items: [
            {
              name: 'alice',
              full_name: 'alice/alice',
              fork: false,
              stargazers_count: 1,
              forks_count: 0,
              language: null,
              created_at: '2026-01-10T00:00:00Z',
              pushed_at: '2026-12-18T00:00:00Z',
            },
            {
              name: 'cool-cli',
              full_name: 'alice/cool-cli',
              fork: false,
              stargazers_count: 120,
              forks_count: 14,
              language: 'TypeScript',
              created_at: '2026-06-01T00:00:00Z',
              pushed_at: '2026-12-19T00:00:00Z',
            },
            {
              name: 'go-tool',
              full_name: 'alice/go-tool',
              fork: false,
              stargazers_count: 15,
              forks_count: 2,
              language: 'Go',
              created_at: '2025-02-01T00:00:00Z',
              pushed_at: '2026-11-11T00:00:00Z',
            },
          ],
        });
      }
      if (url.startsWith('https://api.github.com/search/issues')) {
        return jsonResponse({
          total_count: 2,
          items: [
            { repository_url: 'https://api.github.com/repos/vitejs/vite' },
            { repository_url: 'https://api.github.com/repos/alice/cool-cli' },
          ],
        });
      }
      if (url.startsWith('https://api.github.com/search/commits')) {
        return jsonResponse({ total_count: 321 });
      }
      if (url.includes('raw.githubusercontent.com/alice/alice/gitreceipt-data') && init?.method === 'HEAD') {
        return new Response(null, { status: 200 });
      }
      return new Response(null, { status: 404 });
    };

    const data = await fetchAnnualReceipt('@alice', mockFetch);
    expect(data.login).toBe('alice');
    expect(data.commitsCount).toBe(321);
    expect(data.activeReposCount).toBe(3);
    expect(data.createdReposCount).toBe(2);
    expect(data.totalStars).toBe(136);
    expect(data.mergedPrsCount).toBe(2);
    expect(data.externalMergedPrsCount).toBe(1);
    expect(data.hasVerifiedSnapshot).toBe(true);
    // Profile repo alice/alice excluded from topRepos because real code repos exist
    expect(data.topRepos.map((r) => r.name)).toEqual(['cool-cli', 'go-tool']);

    const zhSvg = renderAnnualReceiptSvg(data, 'light', 'zh-CN');
    expect(zhSvg).toContain('2026 年度 GITHUB 开发凭条');
    expect(zhSvg).toContain('@alice');
    expect(zhSvg).toContain('321');
    expect(zhSvg).toContain('cool-cli');
    expect(zhSvg).toContain('GITRECEIPT.ORG');
    expect(zhSvg).not.toContain('SIGSTORE');

    const enDarkSvg = renderAnnualReceiptSvg(SAMPLE_ANNUAL_RECEIPT, 'dark', 'en');
    expect(enDarkSvg).toContain('2026 GITHUB YEAR IN REVIEW');
    expect(enDarkSvg).toContain('UNSIGNED PREVIEW');
  });

  it('degrades gracefully if commits or PRs Search endpoint is rate-limited', async () => {
    const partialFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('https://api.github.com/search/repositories')) {
        return jsonResponse({
          total_count: 1,
          items: [
            {
              name: 'solo-app',
              full_name: 'bob/solo-app',
              fork: false,
              stargazers_count: 8,
              forks_count: 1,
              language: 'Swift',
              created_at: '2026-08-01T00:00:00Z',
              pushed_at: '2026-12-01T00:00:00Z',
            },
          ],
        });
      }
      return new Response(null, { status: 403 });
    };

    const data = await fetchAnnualReceipt('bob', partialFetch);
    expect(data.commitsCount).toBeNull();
    expect(data.mergedPrsCount).toBeNull();
    expect(data.activeReposCount).toBe(1);
    expect(data.topRepos[0]?.name).toBe('solo-app');

    const svg = renderAnnualReceiptSvg(data, 'light', 'zh-CN');
    expect(svg).toContain('solo-app');
    expect(svg).toContain('2026 活跃仓库');
  });

  it('supports arbitrary historical years and computes previous-year comparison metrics', async () => {
    const yearFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('https://api.github.com/search/repositories')) {
        return jsonResponse({
          total_count: 1,
          items: [
            {
              name: 'rust-box',
              full_name: 'carol/rust-box',
              fork: false,
              stargazers_count: 42,
              forks_count: 5,
              language: 'Rust',
              created_at: '2024-03-01T00:00:00Z',
              pushed_at: '2025-11-10T00:00:00Z',
            },
          ],
        });
      }
      if (url.includes('merged%3A2025-01-01..2025-12-31')) {
        return jsonResponse({
          total_count: 6,
          items: [{ repository_url: 'https://api.github.com/repos/rust-lang/cargo' }],
        });
      }
      if (url.includes('merged%3A2024-01-01..2024-12-31')) {
        return jsonResponse({
          total_count: 3,
          items: [{ repository_url: 'https://api.github.com/repos/tokio-rs/tokio' }],
        });
      }
      if (url.includes('committer-date%3A2025-01-01..2025-12-31')) {
        return jsonResponse({ total_count: 210 });
      }
      if (url.includes('committer-date%3A2024-01-01..2024-12-31')) {
        return jsonResponse({ total_count: 140 });
      }
      return new Response(null, { status: 404 });
    };

    const data = await fetchAnnualReceipt('carol', { year: 2025, fetchFn: yearFetch });
    expect(data.year).toBe(2025);
    expect(data.scopeEndDate).toBe('2025-12-31');
    expect(data.commitsCount).toBe(210);
    expect(data.comparison).toEqual({
      prevYear: 2024,
      prevCommitsCount: 140,
      prevMergedPrsCount: 3,
      prevExternalMergedPrsCount: 1,
      prevActiveReposCount: 1,
    });

    const svg2025 = renderAnnualReceiptSvg(data, 'dark', 'zh-CN');
    expect(svg2025).toContain('2025 年度 GITHUB 开发凭条');
    expect(svg2025).toContain('2025-01-01 ~ 2025-12-31');

    const sample2024 = getSampleAnnualReceipt(2024);
    expect(sample2024.year).toBe(2024);
    expect(sample2024.comparison?.prevYear).toBe(2023);
  });
});
