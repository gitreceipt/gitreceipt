import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { runCli, type ArchiveReport } from './index.js';
import {
  TEST_CONTRIBUTOR_USER_ID,
  buildSignedLedgerFixture,
  writeLedgerFixtureToDir,
} from './__fixtures__/ledger.js';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('gitreceipt archive', () => {
  it('downloads and triple-hash-verifies .diff files to default ~/.gitreceipt/archive/<userId>/ without uploading', async () => {
    const dir = await makeTempDir('gitreceipt-archive-src-');
    const fakeHome = await makeTempDir('gitreceipt-archive-home-');
    const fixture = buildSignedLedgerFixture();
    await writeLedgerFixtureToDir(dir, fixture);

    const requested: { url: string; accept: string | null; auth: string | null }[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const headers = new Headers(init?.headers);
      requested.push({
        url,
        accept: headers.get('accept'),
        auth: headers.get('authorization'),
      });
      if (url === 'https://api.github.com/repos/octo-org/alpha/pulls/42') {
        return new Response(fixture.diffBytesByRecordId.get('PR_kwDOAlpha001')!, { status: 200 });
      }
      if (url === 'https://api.github.com/repos/octo-org/beta/pulls/77') {
        return new Response(fixture.diffBytesByRecordId.get('PR_kwDOBeta002')!, { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    };

    const res = await runCli(
      ['archive', '--dir', dir, '--token', 'MY_GH_TOKEN', '--json'],
      {
        homeDir: fakeHome,
        env: { MY_GH_TOKEN: 'ghp_test_token_value' },
        fetchFn: mockFetch,
      },
    );

    expect(res.exitCode).toBe(0);
    const report = JSON.parse(res.stdout) as ArchiveReport;
    expect(report.uploaded).toBe(false);
    expect(report.contributorUserId).toBe(TEST_CONTRIBUTOR_USER_ID);
    expect(report.archiveDir).toBe(
      path.join(fakeHome, '.gitreceipt', 'archive', String(TEST_CONTRIBUTOR_USER_ID)),
    );
    expect(report.summary.verified).toBe(2);
    expect(report.summary.hashChanged).toBe(0);
    expect(report.summary.errors).toBe(0);

    expect(requested).toHaveLength(2);
    expect(requested[0]?.accept).toBe('application/vnd.github.diff');
    expect(requested[0]?.auth).toBe('Bearer ghp_test_token_value');

    const savedDiff = await readFile(
      path.join(report.archiveDir, 'PR_kwDOAlpha001.diff'),
      'utf8',
    );
    expect(savedDiff).toBe('diff --git a/a.ts b/a.ts\n+export const a = 1;\n');
  });

  it('warns that GitHub diff output may have changed WITHOUT marking the credential invalid', async () => {
    const dir = await makeTempDir('gitreceipt-archive-drift-');
    const outDir = await makeTempDir('gitreceipt-archive-out-');
    const fixture = buildSignedLedgerFixture();
    await writeLedgerFixtureToDir(dir, fixture);

    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/pulls/42')) {
        // Exact match
        return new Response(fixture.diffBytesByRecordId.get('PR_kwDOAlpha001')!, { status: 200 });
      }
      // GitHub regenerated diff with different hunk context bytes
      return new Response('diff --git a/b.ts b/b.ts\n+export const b = 2; // context shift\n', {
        status: 200,
      });
    };

    const human = await runCli(['archive', '--dir', dir, '--out', outDir], {
      env: {},
      fetchFn: mockFetch,
    });
    expect(human.exitCode).toBe(0);
    expect(human.stdout).toContain('GitHub diff output may have changed since capture; credential remains valid');
    expect(human.stdout).toContain('local-only (nothing uploaded)');

    const jsonRes = await runCli(['archive', '--dir', dir, '--out', outDir, '--json'], {
      env: {},
      fetchFn: mockFetch,
    });
    expect(jsonRes.exitCode).toBe(0);
    const report = JSON.parse(jsonRes.stdout) as ArchiveReport;
    expect(report.summary.verified).toBe(1);
    expect(report.summary.hashChanged).toBe(1);
    const changed = report.records.find((r) => r.recordId === 'PR_kwDOBeta002');
    expect(changed?.status).toBe('hash_changed');
    expect(changed?.credentialRemainsValid).toBe(true);
    expect(changed?.message).toContain('GitHub diff output may have changed');
  });

  it('handles upstream 404/406 gracefully without invalidating credentials and fails on missing --token env var or 5xx', async () => {
    const dir = await makeTempDir('gitreceipt-archive-http-');
    const outDir = await makeTempDir('gitreceipt-archive-http-out-');
    const fixture = buildSignedLedgerFixture();
    await writeLedgerFixtureToDir(dir, fixture);

    const missingEnv = await runCli(['archive', '--dir', dir, '--token', 'UNSET_TOKEN_VAR'], {
      env: {},
    });
    expect(missingEnv.exitCode).toBe(1);
    expect(missingEnv.stderr).toContain('UNSET_TOKEN_VAR');

    const unavailableFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/pulls/42')) {
        return new Response('Gone', { status: 404 });
      }
      return new Response('Too Large', { status: 406 });
    };
    const res = await runCli(['archive', '--dir', dir, '--out', outDir, '--json'], {
      env: {},
      fetchFn: unavailableFetch,
    });
    expect(res.exitCode).toBe(0);
    const report = JSON.parse(res.stdout) as ArchiveReport;
    expect(report.summary.unavailable).toBe(2);
    expect(report.records.every((r) => r.credentialRemainsValid)).toBe(true);

    const serverErrFetch: typeof fetch = async () => new Response('Server Error', { status: 503 });
    const errRes = await runCli(['archive', '--dir', dir, '--out', outDir, '--json'], {
      env: {},
      fetchFn: serverErrFetch,
    });
    expect(errRes.exitCode).toBe(1);
    const errReport = JSON.parse(errRes.stdout) as ArchiveReport;
    expect(errReport.summary.errors).toBe(2);
  });

  it('archives and verifies classic "=" padded base64 GitHub node IDs', async () => {
    const dir = await makeTempDir('gitreceipt-archive-b64-');
    const outDir = await makeTempDir('gitreceipt-archive-b64-out-');
    const classicId = 'MDExOlB1bGxSZXF1ZXN0MTIzNDU=';
    const fixture = buildSignedLedgerFixture({
      records: [
        {
          recordId: classicId,
          repoFullName: 'octo-org/legacy',
          repoId: 2001,
          prNumber: 11,
          title: 'chore: legacy node id PR',
          diffText: 'diff --git a/legacy.ts b/legacy.ts\n+export const legacy = true;\n',
        },
      ],
    });
    await writeLedgerFixtureToDir(dir, fixture);

    const mockFetch: typeof fetch = async () =>
      new Response(fixture.diffBytesByRecordId.get(classicId)!, { status: 200 });

    const res = await runCli(['archive', '--dir', dir, '--out', outDir, '--json'], {
      env: {},
      fetchFn: mockFetch,
    });
    expect(res.exitCode).toBe(0);
    const report = JSON.parse(res.stdout) as ArchiveReport;
    expect(report.summary.verified).toBe(1);
    expect(report.summary.errors).toBe(0);
    expect(report.records[0]?.recordId).toBe(classicId);
    const saved = await readFile(path.join(outDir, `${classicId}.diff`), 'utf8');
    expect(saved).toContain('export const legacy = true;');
  });
  it('keeps the verified archive intact across later drift', async () => {
    const homeDir = await makeTempDir('gitreceipt-preserve-');
    const fixture = buildSignedLedgerFixture();
    await writeLedgerFixtureToDir(homeDir, fixture);
    const args = ['archive', '--dir', homeDir, '--json'];
    const original = fixture.diffBytesByRecordId.get('PR_kwDOAlpha001')!;
    const run = async (body: BodyInit) => {
      const res = await runCli(args, { homeDir, env: {}, fetchFn: async () => new Response(body) });
      const report = JSON.parse(res.stdout) as ArchiveReport;
      return report.records.find(r => r.recordId === 'PR_kwDOAlpha001')!;
    };
    const first = await run(original);
    const second = await run('changed');
    expect(first.status).toBe('verified');
    expect(second.status).toBe('hash_changed');
    expect(await readFile(first.filePath!)).toEqual(Buffer.from(original));
    expect(await readFile(second.filePath!, 'utf8')).toBe('changed');
  });
});
