import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import {
  GITHUB_WEB_FLOW_CURRENT_FINGERPRINT,
  SCHEMA_URIS,
  SingleRecordExportSchema,
  VerificationReportSchema,
  computeHeadBundleDigest,
  createDetachedOtsFile,
  decodeHexStrict,
  serializeOtsFile,
  type BitcoinBlockHeaderRecord,
  type OriginReceiptFile,
  type SnapshotBundle,
} from '@gitreceipt/protocol';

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

  it('bundles head .ots proof, Bitcoin block header, and record origin receipt into a self-contained v0.2 export', async () => {
    const conformanceDir = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '..',
      '..',
      '..',
      'fixtures',
      'conformance',
    );
    const sourceDir = await makeTempDir('gitreceipt-export-v02-src-');
    const outDir = await makeTempDir('gitreceipt-export-v02-out-');
    await cp(path.join(conformanceDir, 'sandbox-ledger'), sourceDir, { recursive: true });
    const policyPath = path.join(conformanceDir, 'sandbox-policy.json');

    const sandboxSnap = JSON.parse(
      await readFile(path.join(sourceDir, 'ledger', 'snapshot-bundle.json'), 'utf8'),
    ) as SnapshotBundle;
    const headDigest = computeHeadBundleDigest(sandboxSnap.head);

    const height = 920000;
    const header: BitcoinBlockHeaderRecord = {
      schema: SCHEMA_URIS.bitcoinHeader,
      height,
      headerHex:
        '0000002000000000000000000000000000000000000000000000000000000000000000005d04fb9bbcff82da68365b160d1f1671617ae022df5a72c28945ce0cbf9dadee8058256bffff001d02c43d6f',
      blockHash: '000000001c15a701d55e01d0dfc4f8fbef975c0abe6a7f1e368c529eba9d4b7f',
    };
    const confirmedOtsBytes = serializeOtsFile(
      createDetachedOtsFile(decodeHexStrict(headDigest, 32), {
        attestations: [{ type: 'bitcoin', height }],
        ops: [],
      }),
    );

    await mkdir(path.join(sourceDir, 'proofs', 'headers'), { recursive: true });
    await writeFile(path.join(sourceDir, 'proofs', 'head-1.ots'), confirmedOtsBytes);
    await writeFile(
      path.join(sourceDir, 'proofs', 'headers', `${String(height)}.json`),
      JSON.stringify(header, null, 2),
      'utf8',
    );

    const rawCommit = JSON.parse(
      await readFile(
        path.join(conformanceDir, 'receipts', 'github-commit-pr667-rsa4096.json'),
        'utf8',
      ),
    ) as { sha: string; verification: { payload: string; signature: string } };
    const recordId = 'PR_kwDOKMOiQ88AAAABX2a_DA';
    const receipt: OriginReceiptFile = {
      schema: SCHEMA_URIS.originReceipt,
      recordId,
      commitSha: rawCommit.sha,
      payload: rawCommit.verification.payload,
      signature: rawCommit.verification.signature,
    };
    await mkdir(path.join(sourceDir, 'ledger', 'receipts'), { recursive: true });
    await writeFile(
      path.join(sourceDir, 'ledger', 'receipts', `${recordId}.json`),
      JSON.stringify(receipt, null, 2),
      'utf8',
    );

    const outFile = path.join(outDir, 'full-proof-export.json');
    const exportRes = await runCli(['export', recordId, '--out', outFile, '--dir', sourceDir]);
    expect(exportRes.exitCode).toBe(0);
    expect(exportRes.stdout).toContain('Head OTS:');
    expect(exportRes.stdout).toContain('confirmed');
    expect(exportRes.stdout).toContain('OriginReceipt: included');

    const exported = SingleRecordExportSchema.parse(JSON.parse(await readFile(outFile, 'utf8')));
    expect(exported.schema).toBe(SCHEMA_URIS.singleRecordExportV02);
    expect(exported.headProof?.headSeq).toBe(1);
    expect(exported.headProof?.headDigest).toBe(headDigest);
    expect(exported.blockHeader?.height).toBe(height);
    expect(exported.receipt?.commitSha).toBe(rawCommit.sha);

    // Delete source ledger and verify offline + online!
    await rm(sourceDir, { recursive: true, force: true });

    const offlineVerify = await runCli(
      ['verify', outFile, '--policy', policyPath, '--offline', '--json'],
      {
        now: () => new Date('2026-12-19T00:00:00Z'),
        fetchFn: async () => {
          throw new Error('Network forbidden in --offline');
        },
      },
    );
    expect(offlineVerify.exitCode).toBe(0);
    const offlineReport = VerificationReportSchema.parse(JSON.parse(offlineVerify.stdout));
    expect(offlineReport.overallGrade).toBe('partial');
    expect(offlineReport.dimensions.temporalAnchor.status).toBe('confirmed_offline');
    expect(offlineReport.dimensions.originReceipt.status).toBe('verified');
    expect(offlineReport.dimensions.originReceipt.keyFingerprint).toBe(
      GITHUB_WEB_FLOW_CURRENT_FINGERPRINT,
    );

    const onlineVerify = await runCli(
      ['verify', outFile, '--policy', policyPath, '--json'],
      {
        now: () => new Date('2026-12-19T00:00:00Z'),
        fetchFn: async (input) => {
          const url = typeof input === 'string' ? input : input.toString();
          if (url.endsWith(`/block-height/${String(height)}`)) {
            return new Response(`${header.blockHash}\n`, { status: 200 });
          }
          return new Response('not found', { status: 404 });
        },
      },
    );
    expect(onlineVerify.exitCode).toBe(0);
    const onlineReport = VerificationReportSchema.parse(JSON.parse(onlineVerify.stdout));
    expect(onlineReport.overallGrade).toBe('verified');
    expect(onlineReport.dimensions.temporalAnchor.status).toBe('confirmed');
    expect(onlineReport.dimensions.originReceipt.status).toBe('verified');
  });
});
