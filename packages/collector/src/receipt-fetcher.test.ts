import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  GITHUB_API_ORIGIN,
  IN_TOTO_STATEMENT_TYPE,
  RecordEnvelopeSchema,
  SCHEMA_URIS,
  type OriginReceiptFile,
  type RecordEnvelope,
} from '@gitreceipt/protocol';
import { describe, expect, it, vi } from 'vitest';

import { GitHubClient, type FetchLike } from './github-client.js';
import type { CollectionBudget } from './github-graphql.js';
import { collectOriginReceipts } from './receipt-fetcher.js';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const FIXTURES_RECEIPTS_DIR = resolve(
  THIS_DIR,
  '..',
  '..',
  '..',
  'fixtures',
  'conformance',
  'receipts',
);

interface RawCommitFixture {
  readonly sha: string;
  readonly verification: {
    readonly verified: boolean;
    readonly reason: string;
    readonly signature: string | null;
    readonly payload: string | null;
  };
}

const COMMIT_PR671_RSA4096 = JSON.parse(
  readFileSync(resolve(FIXTURES_RECEIPTS_DIR, 'github-commit-pr671-rsa4096.json'), 'utf8'),
) as RawCommitFixture;
const COMMIT_PR667_RSA4096 = JSON.parse(
  readFileSync(resolve(FIXTURES_RECEIPTS_DIR, 'github-commit-pr667-rsa4096.json'), 'utf8'),
) as RawCommitFixture;
const COMMIT_LEGACY_RSA2048 = JSON.parse(
  readFileSync(resolve(FIXTURES_RECEIPTS_DIR, 'github-commit-cli-legacy-rsa2048.json'), 'utf8'),
) as RawCommitFixture;
const COMMIT_UNSIGNED = JSON.parse(
  readFileSync(resolve(FIXTURES_RECEIPTS_DIR, 'github-commit-unsigned.json'), 'utf8'),
) as RawCommitFixture;

function makeRecord(params: {
  readonly recordId: string;
  readonly repoFullName: string;
  readonly mergeCommitSha: string | null;
}): RecordEnvelope {
  return RecordEnvelopeSchema.parse({
    schema: SCHEMA_URIS.envelope,
    recordId: params.recordId,
    revision: 1,
    canonicalization: 'rfc8785',
    statement: {
      _type: IN_TOTO_STATEMENT_TYPE,
      subject: [
        {
          name: `github:pr:${params.recordId}`,
          digest: {
            sha256: '1'.repeat(64),
            sha384: '2'.repeat(96),
            sha3_256: '3'.repeat(64),
          },
        },
      ],
      predicateType: SCHEMA_URIS.githubPrPredicate,
      predicate: {
        capturedAt: '2026-12-18T12:00:00.000Z',
        captureMode: 'backfill',
        collector: {
          workflowRef: 'gitreceipt/gitreceipt/.github/workflows/sync.yml@refs/heads/main',
          workflowSha: 'a'.repeat(40),
          apiOrigin: GITHUB_API_ORIGIN,
        },
        contributor: {
          platform: 'github',
          userId: 1001,
          loginAtCapture: 'alice',
          accountType: 'User',
        },
        repository: {
          repoId: 2001,
          nodeId: 'R_kgDO2001',
          fullNameAtCapture: params.repoFullName,
          ownerId: 9001,
          ownerType: 'Organization',
          isExternal: true,
          isFork: false,
          createdAt: '2020-01-01T00:00:00.000Z',
          starsAtCapture: 500,
          primaryLanguage: 'TypeScript',
          licenseSpdx: 'MIT',
        },
        pullRequest: {
          nodeId: params.recordId,
          number: 671,
          title: 'Test PR',
          state: 'MERGED',
          createdAt: '2026-12-17T00:00:00.000Z',
          mergedAt: '2026-12-18T06:08:09.000Z',
          closedAt: '2026-12-18T06:08:09.000Z',
          baseRefName: 'main',
          headCommitSha: 'b'.repeat(40),
          mergeCommitSha: params.mergeCommitSha,
          gitObjects: null,
          mergedBy: null,
          authorAssociation: 'CONTRIBUTOR',
          additions: 10,
          deletions: 2,
          changedFiles: 1,
          diffStatus: 'hashed',
          diffSizeBytes: 120,
        },
        privateArchive: null,
      },
    },
    bundle: null,
    extraSignatures: [],
    temporalAnchors: [],
    latestObservation: {
      checkedAt: '2026-12-18T12:00:00.000Z',
      upstreamStatus: 'alive',
      upstreamDetail: 'ok',
      goneDetectedAt: null,
      lastKnownRepoFullName: params.repoFullName,
    },
  });
}

function makeBudget(): CollectionBudget {
  const now = Date.parse('2026-12-21T12:00:00.000Z');
  return {
    startedAtMs: now,
    softTimeoutMs: 600_000,
    minRateLimitRemaining: 50,
    nowFn: () => now,
  };
}

describe('receipt-fetcher (v0.2 D2)', () => {
  it('collects and cryptographically verifies real RSA-4096 & legacy RSA-2048 web-flow receipts, skipping unsigned commits', async () => {
    const responsesBySha = new Map<string, RawCommitFixture>([
      [COMMIT_PR671_RSA4096.sha, COMMIT_PR671_RSA4096],
      [COMMIT_LEGACY_RSA2048.sha, COMMIT_LEGACY_RSA2048],
      [COMMIT_UNSIGNED.sha, COMMIT_UNSIGNED],
    ]);

    const fetchFn: FetchLike = async (input) => {
      const url = String(input);
      const sha = url.split('/').pop() ?? '';
      const fixture = responsesBySha.get(sha);
      if (fixture === undefined) {
        return new Response('not found', { status: 404 });
      }
      return new Response(JSON.stringify(fixture), {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'x-ratelimit-resource': 'core',
          'x-ratelimit-remaining': '4500',
          'x-ratelimit-reset': '1800000000',
        },
      });
    };

    const client = new GitHubClient({ token: 'ghs_test', fetchFn });
    const records = [
      makeRecord({
        recordId: 'PR_rsa4096',
        repoFullName: 'pur1fying/blue_archive_auto_script',
        mergeCommitSha: COMMIT_PR671_RSA4096.sha,
      }),
      makeRecord({
        recordId: 'PR_legacy2048',
        repoFullName: 'cli/cli',
        mergeCommitSha: COMMIT_LEGACY_RSA2048.sha,
      }),
      makeRecord({
        recordId: 'PR_unsigned',
        repoFullName: 'octocat/Hello-World',
        mergeCommitSha: COMMIT_UNSIGNED.sha,
      }),
      makeRecord({
        recordId: 'PR_null_sha',
        repoFullName: 'octocat/Hello-World',
        mergeCommitSha: null,
      }),
    ];

    const res = await collectOriginReceipts({
      client,
      records,
      existingReceipts: new Map(),
      budget: makeBudget(),
    });

    expect(res.addedCount).toBe(2);
    expect(res.warnings).toEqual([]);
    expect(res.newReceipts.has('PR_rsa4096')).toBe(true);
    expect(res.newReceipts.has('PR_legacy2048')).toBe(true);
    expect(res.newReceipts.has('PR_unsigned')).toBe(false);
    expect(res.newReceipts.has('PR_null_sha')).toBe(false);

    const r1 = res.newReceipts.get('PR_rsa4096')!;
    expect(r1.schema).toBe(SCHEMA_URIS.originReceipt);
    expect(r1.commitSha).toBe(COMMIT_PR671_RSA4096.sha);
    expect(r1.payload).toBe(COMMIT_PR671_RSA4096.verification.payload);
    expect(r1.signature).toBe(COMMIT_PR671_RSA4096.verification.signature);
  });

  it('rejects tampered payloads failing Git SHA-1 binding and skips non-PGP (SSH) signatures', async () => {
    const tampered = {
      ...COMMIT_PR671_RSA4096,
      verification: {
        ...COMMIT_PR671_RSA4096.verification,
        payload: `${COMMIT_PR671_RSA4096.verification.payload}\ntampered`,
      },
    };
    const sshSigned = {
      sha: 'd'.repeat(40),
      verification: {
        verified: true,
        reason: 'valid',
        signature: '-----BEGIN SSH SIGNATURE-----\nAAA\n-----END SSH SIGNATURE-----\n',
        payload: 'tree ' + '0'.repeat(40) + '\nauthor a <a@b> 1 +0000\ncommitter a <a@b> 1 +0000\n\nhi',
      },
    };

    const fetchFn: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith(COMMIT_PR671_RSA4096.sha)) {
        return new Response(JSON.stringify(tampered), {
          status: 200,
          headers: { 'x-ratelimit-resource': 'core', 'x-ratelimit-remaining': '4000' },
        });
      }
      return new Response(JSON.stringify(sshSigned), {
        status: 200,
        headers: { 'x-ratelimit-resource': 'core', 'x-ratelimit-remaining': '4000' },
      });
    };

    const client = new GitHubClient({ token: 'ghs_test', fetchFn });
    const res = await collectOriginReceipts({
      client,
      records: [
        makeRecord({
          recordId: 'PR_tampered',
          repoFullName: 'pur1fying/blue_archive_auto_script',
          mergeCommitSha: COMMIT_PR671_RSA4096.sha,
        }),
        makeRecord({
          recordId: 'PR_ssh',
          repoFullName: 'org/repo',
          mergeCommitSha: 'd'.repeat(40),
        }),
      ],
      existingReceipts: new Map(),
      budget: makeBudget(),
    });

    expect(res.addedCount).toBe(0);
    expect(res.warnings.some((w) => w.startsWith('ORIGIN_RECEIPT_SHA1_BINDING_FAILED:PR_tampered'))).toBe(
      true,
    );
  });

  it('enforces maxPerRun gradual backfill and pauses cleanly on low core rate limit', async () => {
    const fetchMock = vi.fn<FetchLike>(async (input) => {
      const url = String(input);
      if (url.endsWith(COMMIT_PR671_RSA4096.sha)) {
        return new Response(JSON.stringify(COMMIT_PR671_RSA4096), {
          status: 200,
          headers: {
            'x-ratelimit-resource': 'core',
            'x-ratelimit-remaining': '90', // drops below default minRateLimitRemaining (100)
          },
        });
      }
      return new Response(JSON.stringify(COMMIT_PR667_RSA4096), {
        status: 200,
        headers: { 'x-ratelimit-resource': 'core', 'x-ratelimit-remaining': '90' },
      });
    });

    const client = new GitHubClient({ token: 'ghs_test', fetchFn: fetchMock });
    const records = [
      makeRecord({
        recordId: 'PR_01',
        repoFullName: 'pur1fying/blue_archive_auto_script',
        mergeCommitSha: COMMIT_PR671_RSA4096.sha,
      }),
      makeRecord({
        recordId: 'PR_02',
        repoFullName: 'pur1fying/blue_archive_auto_script',
        mergeCommitSha: COMMIT_PR667_RSA4096.sha,
      }),
      makeRecord({
        recordId: 'PR_03',
        repoFullName: 'cli/cli',
        mergeCommitSha: COMMIT_LEGACY_RSA2048.sha,
      }),
    ];

    // Rate-limit pause after PR_01 leaves PR_02 and PR_03 for next run
    const resRatePaused = await collectOriginReceipts({
      client,
      records,
      existingReceipts: new Map<string, OriginReceiptFile>(),
      budget: makeBudget(),
      maxPerRun: 10,
      minRateLimitRemaining: 100,
    });
    expect(resRatePaused.addedCount).toBe(1);
    expect(resRatePaused.skippedDueToBudget).toBe(2);
    expect(resRatePaused.warnings.some((w) => w.startsWith('ORIGIN_RECEIPT_BACKFILL_PAUSED'))).toBe(
      true,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Explicit maxPerRun: 1 with healthy quota fetches strictly 1 remaining receipt
    const healthyFetch = vi.fn<FetchLike>(async () => {
      return new Response(JSON.stringify(COMMIT_PR667_RSA4096), {
        status: 200,
        headers: { 'x-ratelimit-resource': 'core', 'x-ratelimit-remaining': '4000' },
      });
    });
    const client2 = new GitHubClient({ token: 'ghs_test', fetchFn: healthyFetch });
    const resCapped = await collectOriginReceipts({
      client: client2,
      records,
      existingReceipts: resRatePaused.newReceipts,
      budget: makeBudget(),
      maxPerRun: 1,
    });
    expect(resCapped.addedCount).toBe(1);
    expect(resCapped.newReceipts.has('PR_02')).toBe(true);
    expect(resCapped.skippedDueToBudget).toBe(1);
    expect(healthyFetch).toHaveBeenCalledTimes(1);
  });

  it('rotates the first request even if the actual quota is below the configured cap', async () => {
    const records = Array.from({ length: 6 }, (_, i) => makeRecord({
      recordId: `PR_${i}`, repoFullName: `org/r${i}`, mergeCommitSha: 'b'.repeat(40),
    }));
    for (const maxPerRun of [4, 50]) {
      const urls = new Set<string>();
      for (let i = 0; i < records.length; i++) {
        const now = Date.UTC(2026, 11, 21 + i);
        const client = new GitHubClient({ token: 'test', fetchFn: async url => {
          urls.add(String(url));
          return new Response(null, {
            status: 404, headers: { 'x-ratelimit-resource': 'core', 'x-ratelimit-remaining': '90' },
          });
        } });
        const budget = { ...makeBudget(), startedAtMs: now, nowFn: () => now };
        const result = await collectOriginReceipts({
          client, records, existingReceipts: new Map(), budget, maxPerRun, minRateLimitRemaining: 100,
        });
        expect(result.skippedDueToBudget).toBe(5);
      }
      expect(urls.size).toBe(records.length);
    }
  });

  it('rotates past persistent misses when only one request per day is allowed', async () => {
    const records = ['a', 'b'].map(id => makeRecord({
      recordId: id, repoFullName: `org/${id}`, mergeCommitSha: 'b'.repeat(40),
    }));
    const urls = new Set<string>();
    const client = new GitHubClient({ token: 'test', fetchFn: async url => {
      urls.add(String(url));
      return new Response(null, { status: 404 });
    } });
    for (let i = 0; i < 2; i++) {
      const now = Date.UTC(2026, 11, 19 + i);
      const budget = { ...makeBudget(), startedAtMs: now, nowFn: () => now };
      await collectOriginReceipts({ client, records, existingReceipts: new Map(), budget, maxPerRun: 1 });
    }
    expect(urls.size).toBe(2);
  });
});
