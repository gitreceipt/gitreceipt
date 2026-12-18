import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { SingleRecordExportSchema, VerificationReportSchema } from '@gitreceipt/protocol';

import { SNAPSHOT_CLAIM_SCOPE_NOTICE, runCli } from './index.js';
import {
  TEST_POLICY,
  buildSignedLedgerFixture,
  makeMockBundleVerifier,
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

describe('gitreceipt export', () => {
  it('exports a single record with RFC 6962 merklePath that passes air-gapped verify after original ledger is deleted', async () => {
    const sourceDir = await makeTempDir('gitreceipt-export-src-');
    const outDir = await makeTempDir('gitreceipt-export-out-');
    const fixture = buildSignedLedgerFixture();
    await writeLedgerFixtureToDir(sourceDir, fixture);

    const targetRecord = fixture.records[1]!;
    const outFile = path.join(outDir, 'exported-proof.json');

    const exportRes = await runCli(
      ['export', targetRecord.recordId, '--out', outFile, '--dir', sourceDir],
      { now: () => new Date('2026-12-18T12:10:00Z') },
    );
    expect(exportRes.exitCode).toBe(0);
    expect(exportRes.stdout).toContain(`Exported single-record proof for ${targetRecord.recordId}`);

    const exportedJson = SingleRecordExportSchema.parse(
      JSON.parse(await readFile(outFile, 'utf8')),
    );
    expect(exportedJson.format).toBe('single-record');
    expect(exportedJson.record.recordId).toBe(targetRecord.recordId);
    expect(exportedJson.treeSize).toBe(2);
    expect(exportedJson.merklePath).toHaveLength(1);

    // Delete the entire original ledger directory to prove true air-gapped offline verification
    await rm(sourceDir, { recursive: true, force: true });

    const verifyRes = await runCli(['verify', outFile, '--json'], {
      now: () => new Date('2026-12-18T12:15:00Z'),
      policy: TEST_POLICY,
      bundleVerifier: makeMockBundleVerifier(),
      fetchFn: async () => {
        throw new Error('Network access forbidden during air-gapped verify');
      },
    });
    expect(verifyRes.exitCode).toBe(0);
    const report = VerificationReportSchema.parse(JSON.parse(verifyRes.stdout));
    expect(report.overallGrade).toBe('partial');
    expect(report.recordId).toBe(targetRecord.recordId);
    expect(report.ledger.headStatus).toBe('consistent');

    const verifyHuman = await runCli(['verify', outFile], {
      now: () => new Date('2026-12-18T12:15:00Z'),
      policy: TEST_POLICY,
      bundleVerifier: makeMockBundleVerifier(),
    });
    expect(verifyHuman.exitCode).toBe(0);
    expect(verifyHuman.stdout).toContain(SNAPSHOT_CLAIM_SCOPE_NOTICE);
  });

  it('exports directly from a local git gitreceipt-data orphan branch without checking it out', async () => {
    const repoDir = await makeTempDir('gitreceipt-export-git-');
    const outDir = await makeTempDir('gitreceipt-export-git-out-');
    const fixture = buildSignedLedgerFixture();

    const gitEnv = {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test User',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test User',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    };
    execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir, env: gitEnv, stdio: 'ignore' });
    await writeFile(path.join(repoDir, 'README.md'), '# Main branch\n', 'utf8');
    execFileSync('git', ['add', 'README.md'], { cwd: repoDir, env: gitEnv, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init main'], { cwd: repoDir, env: gitEnv, stdio: 'ignore' });

    execFileSync('git', ['checkout', '--orphan', 'gitreceipt-data'], {
      cwd: repoDir,
      env: gitEnv,
      stdio: 'ignore',
    });
    execFileSync('git', ['rm', '-rf', '--cached', '.'], {
      cwd: repoDir,
      env: gitEnv,
      stdio: 'ignore',
    });
    await writeLedgerFixtureToDir(repoDir, fixture);
    execFileSync('git', ['add', 'ledger'], { cwd: repoDir, env: gitEnv, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'seed ledger'], { cwd: repoDir, env: gitEnv, stdio: 'ignore' });
    execFileSync('git', ['checkout', '-f', 'main'], { cwd: repoDir, env: gitEnv, stdio: 'ignore' });
    await rm(path.join(repoDir, 'ledger'), { recursive: true, force: true });

    const outFile = path.join(outDir, 'from-branch.json');
    const exportRes = await runCli([
      'export',
      'PR_kwDOAlpha001',
      '--out',
      outFile,
      '--cwd',
      repoDir,
    ]);
    expect(exportRes.exitCode).toBe(0);
    expect(exportRes.stdout).toContain('git:gitreceipt-data');

    const verifyRes = await runCli(['verify', outFile, '--json'], {
      policy: TEST_POLICY,
      bundleVerifier: makeMockBundleVerifier(),
    });
    expect(verifyRes.exitCode).toBe(0);
  });

  it('rejects tampered record leafDigest, missing --out, and path traversal recordId', async () => {
    const dir = await makeTempDir('gitreceipt-export-err-');
    const fixture = buildSignedLedgerFixture();
    await writeLedgerFixtureToDir(dir, fixture);

    // Tamper record statement on disk
    const tampered = structuredClone(fixture.records[0]!);
    tampered.statement!.predicate.pullRequest.title = 'TAMPERED';
    await writeFile(
      path.join(dir, 'ledger', 'records', `${tampered.recordId}.json`),
      JSON.stringify(tampered, null, 2),
      'utf8',
    );

    const tamperRes = await runCli([
      'export',
      tampered.recordId,
      '--out',
      path.join(dir, 'out.json'),
      '--dir',
      dir,
    ]);
    expect(tamperRes.exitCode).toBe(1);
    expect(tamperRes.stderr).toContain('leafDigest mismatch');

    const noOut = await runCli(['export', tampered.recordId, '--dir', dir]);
    expect(noOut.exitCode).toBe(1);
    expect(noOut.stderr).toContain('--out');

    const traversal = await runCli([
      'export',
      '../etc/passwd',
      '--out',
      path.join(dir, 'out.json'),
      '--dir',
      dir,
    ]);
    expect(traversal.exitCode).toBe(1);
    expect(traversal.stderr).toContain('invalid recordId');
  });

  it('supports classic base64 GitHub node IDs with "=" padding and "+" characters', async () => {
    const dir = await makeTempDir('gitreceipt-export-b64-');
    const classicId = 'MDExOlB1bGxSZXF1ZXN0MTIzNDU=';
    const plusId = 'MDExOlB1bGxSZXF1ZXN0+12345==';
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
        {
          recordId: plusId,
          repoFullName: 'octo-org/legacy2',
          repoId: 2002,
          prNumber: 12,
          title: 'chore: plus base64 id PR',
          diffText: 'diff --git a/plus.ts b/plus.ts\n+export const plus = true;\n',
        },
      ],
    });
    await writeLedgerFixtureToDir(dir, fixture);

    for (const id of [classicId, plusId]) {
      const outFile = path.join(dir, `${id}-proof.json`);
      const exportRes = await runCli(['export', id, '--out', outFile, '--dir', dir]);
      expect(exportRes.exitCode).toBe(0);

      const verifyRes = await runCli(['verify', outFile, '--json'], {
        policy: TEST_POLICY,
        bundleVerifier: makeMockBundleVerifier(),
      });
      expect(verifyRes.exitCode).toBe(0);
      const report = VerificationReportSchema.parse(JSON.parse(verifyRes.stdout));
      expect(report.recordId).toBe(id);
      expect(report.overallGrade).toBe('partial');
    }
  });
});
