import { computeMultiHash } from '@gitreceipt/protocol';
import { describe, expect, it } from 'vitest';

import { fetchPullRequestDiff } from './diff-fetcher.js';
import { GitHubApiError, GitHubClient } from './github-client.js';

const MERGE_SHA = '1111111111111111111111111111111111111111';
const HEAD_SHA = '2222222222222222222222222222222222222222';

describe('fetchPullRequestDiff', () => {
  it('computes heterogeneous triple hash on HTTP 200 with application/vnd.github.diff', async () => {
    const sampleDiff = 'diff --git a/a.ts b/a.ts\n+export const x = 1;\n';
    let receivedAccept = '';
    let receivedUrl = '';

    const client = new GitHubClient({
      token: 'ghs_test',
      sleepFn: async () => {},
      fetchFn: async (input, init) => {
        receivedUrl = typeof input === 'string' ? input : input.toString();
        const headers = new Headers(init?.headers);
        receivedAccept = headers.get('accept') ?? '';
        return new Response(sampleDiff, { status: 200 });
      },
    });

    const result = await fetchPullRequestDiff(client, {
      repoFullName: 'org/repo',
      pullNumber: 42,
      mergeCommitSha: MERGE_SHA,
      headCommitSha: HEAD_SHA,
    });

    expect(receivedUrl).toBe('https://api.github.com/repos/org/repo/pulls/42');
    expect(receivedAccept).toBe('application/vnd.github.diff');
    expect(result.diffStatus).toBe('hashed');
    expect(result.diffSizeBytes).toBe(Buffer.byteLength(sampleDiff, 'utf8'));
    expect(result.digest).toEqual(computeMultiHash(sampleDiff));
  });

  it('returns too_large with gitCommit fallback on HTTP 406 (mergeCommitSha ?? headCommitSha)', async () => {
    const client = new GitHubClient({
      token: 'ghs_test',
      sleepFn: async () => {},
      fetchFn: async () => new Response('Diff exceeded 300 files', { status: 406 }),
    });

    const withMerge = await fetchPullRequestDiff(client, {
      repoFullName: 'org/big-repo',
      pullNumber: 99,
      mergeCommitSha: MERGE_SHA,
      headCommitSha: HEAD_SHA,
    });
    expect(withMerge).toEqual({
      diffStatus: 'too_large',
      digest: { gitCommit: MERGE_SHA },
      diffSizeBytes: null,
    });

    const withoutMerge = await fetchPullRequestDiff(client, {
      repoFullName: 'org/big-repo',
      pullNumber: 100,
      mergeCommitSha: null,
      headCommitSha: HEAD_SHA,
    });
    expect(withoutMerge).toEqual({
      diffStatus: 'too_large',
      digest: { gitCommit: HEAD_SHA },
      diffSizeBytes: null,
    });
  });

  it('enforces streaming byte-cap guard and cancels stream when diff exceeds maxDiffBytes', async () => {
    let cancelled = false;
    let chunksSent = 0;

    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksSent += 1;
        controller.enqueue(new Uint8Array(64).fill(0x61));
        if (chunksSent >= 10) {
          controller.close();
        }
      },
      cancel() {
        cancelled = true;
      },
    });

    const client = new GitHubClient({
      token: 'ghs_test',
      sleepFn: async () => {},
      fetchFn: async () => new Response(stream, { status: 200 }),
    });

    const result = await fetchPullRequestDiff(client, {
      repoFullName: 'org/stream-repo',
      pullNumber: 5,
      mergeCommitSha: MERGE_SHA,
      headCommitSha: HEAD_SHA,
      maxDiffBytes: 100,
    });

    expect(result).toEqual({
      diffStatus: 'too_large',
      digest: { gitCommit: MERGE_SHA },
      diffSizeBytes: null,
    });
    expect(cancelled).toBe(true);
    expect(chunksSent).toBeLessThanOrEqual(3);
  });

  it('returns unavailable with gitCommit fallback on HTTP 404, 410, and 451', async () => {
    for (const status of [404, 410, 451]) {
      const client = new GitHubClient({
        token: 'ghs_test',
        sleepFn: async () => {},
        fetchFn: async () => new Response('Unavailable', { status }),
      });

      const result = await fetchPullRequestDiff(client, {
        repoFullName: 'org/gone',
        pullNumber: 1,
        mergeCommitSha: MERGE_SHA,
        headCommitSha: HEAD_SHA,
      });

      expect(result).toEqual({
        diffStatus: 'unavailable',
        digest: { gitCommit: MERGE_SHA },
        diffSizeBytes: null,
      });
    }
  });

  it('throws GitHubApiError on HTTP 429, 5xx, and network failures (never silently degrades)', async () => {
    for (const status of [429, 500, 503]) {
      const client = new GitHubClient({
        token: 'ghs_test',
        maxRetries: 1,
        sleepFn: async () => {},
        fetchFn: async () => new Response('Server error', { status }),
      });

      await expect(
        fetchPullRequestDiff(client, {
          repoFullName: 'org/repo',
          pullNumber: 1,
          mergeCommitSha: MERGE_SHA,
          headCommitSha: HEAD_SHA,
        }),
      ).rejects.toThrow(GitHubApiError);
    }

    const netClient = new GitHubClient({
      token: 'ghs_test',
      maxRetries: 1,
      sleepFn: async () => {},
      fetchFn: async () => {
        throw new TypeError('network down');
      },
    });

    await expect(
      fetchPullRequestDiff(netClient, {
        repoFullName: 'org/repo',
        pullNumber: 1,
        mergeCommitSha: MERGE_SHA,
        headCommitSha: HEAD_SHA,
      }),
    ).rejects.toThrow(GitHubApiError);
  });
});
