import { describe, expect, it } from 'vitest';

import {
  GitHubApiError,
  GitHubClient,
  GitHubGraphQLError,
  areAllowedPartialNodesErrors,
} from './github-client.js';

function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

describe('GitHubClient', () => {
  it('resolves personal User account by immutable ownerId and rejects Organizations', async () => {
    const requestedUrls: string[] = [];
    const client = new GitHubClient({
      token: 'ghs_test',
      sleepFn: async () => {},
      fetchFn: async (input) => {
        const url = typeof input === 'string' ? input : input.toString();
        requestedUrls.push(url);
        if (url === 'https://api.github.com/user/1001') {
          return jsonResponse({
            id: 1001,
            login: 'alice',
            type: 'User',
            created_at: '2020-05-01T00:00:00Z',
          });
        }
        if (url === 'https://api.github.com/user/2002') {
          return jsonResponse({
            id: 2002,
            login: 'my-org',
            type: 'Organization',
            created_at: '2019-01-01T00:00:00Z',
          });
        }
        return jsonResponse({ message: 'Not Found' }, 404);
      },
    });

    const user = await client.resolveContributorAccount(1001);
    expect(user).toEqual({
      userId: 1001,
      login: 'alice',
      createdAt: '2020-05-01T00:00:00Z',
      accountType: 'User',
    });
    expect(requestedUrls[0]).toBe('https://api.github.com/user/1001');

    await expect(client.resolveContributorAccount(2002)).rejects.toThrow(
      /only supports personal User accounts/i,
    );
  });

  it('retries 429 and 5xx responses with exponential backoff and tracks rate-limit headers', async () => {
    const delays: number[] = [];
    let attempt = 0;

    const client = new GitHubClient({
      token: 'ghs_test',
      baseRetryDelayMs: 100,
      maxRetries: 3,
      sleepFn: async (ms) => {
        delays.push(ms);
      },
      fetchFn: async () => {
        attempt += 1;
        if (attempt === 1) {
          return jsonResponse(
            { message: 'rate limited' },
            429,
            { 'retry-after': '2', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1766000000' },
          );
        }
        if (attempt === 2) {
          return jsonResponse({ message: 'bad gateway' }, 502);
        }
        return jsonResponse(
          { id: 7, login: 'alice', type: 'User', created_at: '2021-01-01T00:00:00Z' },
          200,
          {
            'x-ratelimit-resource': 'core',
            'x-ratelimit-remaining': '42',
            'x-ratelimit-reset': '1766003600',
            'x-ratelimit-limit': '1000',
          },
        );
      },
    });

    const account = await client.resolveContributorAccount(7);
    expect(account.login).toBe('alice');
    expect(attempt).toBe(3);
    expect(delays).toEqual([2000, 200]);

    const rl = client.getRateLimitState();
    expect(rl.core.remaining).toBe(42);
    expect(rl.core.resetAtMs).toBe(1766003600 * 1000);
    expect(rl.lowestRemaining).toBe(42);
    expect(client.isRateLimitLow(50)).toBe(true);
    expect(client.isRateLimitLow(40)).toBe(false);
  });

  it('accepts HTTP 200 GraphQL responses with errors ONLY for NOT_FOUND/FORBIDDEN on path[0] === "nodes"', async () => {
    expect(
      areAllowedPartialNodesErrors([
        { type: 'NOT_FOUND', path: ['nodes', 0], message: 'Could not resolve' },
        { type: 'FORBIDDEN', path: ['nodes', 3], message: 'Resource not accessible' },
      ]),
    ).toBe(true);

    expect(
      areAllowedPartialNodesErrors([
        { type: 'NOT_FOUND', path: ['search'], message: 'Wrong path' },
      ]),
    ).toBe(false);

    expect(
      areAllowedPartialNodesErrors([
        { type: 'INTERNAL', path: ['nodes', 0], message: 'Server error' },
      ]),
    ).toBe(false);

    let mode: 'allowed' | 'bad_type' | 'bad_path' | 'mixed' = 'allowed';

    const client = new GitHubClient({
      token: 'ghs_test',
      sleepFn: async () => {},
      fetchFn: async () => {
        if (mode === 'allowed') {
          return jsonResponse({
            data: { nodes: [null, { id: 'PR_1' }] },
            errors: [
              { type: 'NOT_FOUND', path: ['nodes', 0], message: 'Not found' },
              { type: 'FORBIDDEN', path: ['nodes', 2], message: 'Forbidden' },
            ],
          });
        }
        if (mode === 'bad_type') {
          return jsonResponse({
            data: { nodes: [null] },
            errors: [{ type: 'RATE_LIMITED', path: ['nodes', 0], message: 'API rate limit exceeded' }],
          });
        }
        if (mode === 'bad_path') {
          return jsonResponse({
            data: { search: { nodes: [] } },
            errors: [{ type: 'NOT_FOUND', path: ['search'], message: 'Invalid search' }],
          });
        }
        return jsonResponse({
          data: { nodes: [null] },
          errors: [
            { type: 'NOT_FOUND', path: ['nodes', 0], message: 'Not found' },
            { type: 'SERVICE_UNAVAILABLE', path: ['nodes', 1], message: 'Unavailable' },
          ],
        });
      },
    });

    const okData = await client.graphql<{ nodes: unknown[] }>('query { nodes(ids: []) { id } }');
    expect(okData.nodes).toEqual([null, { id: 'PR_1' }]);

    mode = 'bad_type';
    await expect(client.graphql('query { nodes(ids: []) { id } }')).rejects.toThrow(
      GitHubGraphQLError,
    );

    mode = 'bad_path';
    await expect(client.graphql('query { search { nodes { id } } }')).rejects.toThrow(
      GitHubGraphQLError,
    );

    mode = 'mixed';
    await expect(client.graphql('query { nodes(ids: []) { id } }')).rejects.toThrow(
      GitHubGraphQLError,
    );
  });

  it('throws GitHubApiError after exhausting retries on persistent 5xx or network failure', async () => {
    const client500 = new GitHubClient({
      token: 'ghs_test',
      maxRetries: 2,
      sleepFn: async () => {},
      fetchFn: async () => jsonResponse({ message: 'internal error' }, 500),
    });

    await expect(client500.graphql('query { viewer { login } }')).rejects.toThrow(GitHubApiError);

    const clientNet = new GitHubClient({
      token: 'ghs_test',
      maxRetries: 1,
      sleepFn: async () => {},
      fetchFn: async () => {
        throw new TypeError('fetch failed: ECONNRESET');
      },
    });

    await expect(clientNet.restJson('/user/1')).rejects.toThrow(GitHubApiError);
  });
});
