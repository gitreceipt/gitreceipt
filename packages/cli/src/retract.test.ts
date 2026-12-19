import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { TombstoneSchema, computeStatementLeafDigest } from '@gitreceipt/protocol';
import { verifyPreviousLedgerForCollector } from '@gitreceipt/verifier-node';

import { runCli } from './index.js';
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

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('gitreceipt retract', () => {
  it('deletes record, writes pending tombstone with exact previousLeafDigest, and leaves head/leaves/index/manifest untouched', async () => {
    const dir = await makeTempDir('gitreceipt-retract-');
    const fixture = buildSignedLedgerFixture();
    const ledgerDir = await writeLedgerFixtureToDir(dir, fixture);

    const targetRecord = fixture.records[0]!;
    const expectedLeafDigest = computeStatementLeafDigest(targetRecord.statement);

    const headBefore = await readFile(path.join(ledgerDir, 'head.json'), 'utf8');
    const leavesBefore = await readFile(path.join(ledgerDir, 'leaves.json'), 'utf8');
    const indexBefore = await readFile(path.join(ledgerDir, 'index.json'), 'utf8');
    const manifestBefore = await readFile(path.join(ledgerDir, 'manifest.json'), 'utf8');

    const res = await runCli(
      ['retract', targetRecord.recordId, '--reason=privacy', '--dir', dir],
      { now: () => new Date('2026-12-18T13:00:00Z') },
    );

    expect(res.exitCode).toBe(0);
    expect(res.stderr).toBe('');
    expect(res.stdout).toContain(`Retracted record ${targetRecord.recordId}`);
    expect(res.stdout).toContain('head.json, leaves.json, index.json, and manifest.json were intentionally left untouched');
    expect(res.stdout).toContain('removes this record from the active ledger and prevents future re-collection');
    expect(res.stdout).toContain('NOT from historical Git commits');
    expect(res.stdout).toContain('rewrite and force-push the orphan "gitreceipt-data" branch history');

    const helpRes = await runCli(['retract', '--help']);
    expect(helpRes.exitCode).toBe(0);
    expect(helpRes.stdout).toContain('removes the record from the active ledger and prevents future re-collection');
    expect(helpRes.stdout).toContain('NOT remove the record from historical Git commits');

    // Record file deleted; pending tombstone written with exact previousLeafDigest
    expect(
      await fileExists(path.join(ledgerDir, 'records', `${targetRecord.recordId}.json`)),
    ).toBe(false);
    const tombstonePath = path.join(ledgerDir, 'tombstones', `${targetRecord.recordId}.json`);
    expect(await fileExists(tombstonePath)).toBe(true);

    const tombstone = TombstoneSchema.parse(JSON.parse(await readFile(tombstonePath, 'utf8')));
    expect(tombstone.recordId).toBe(targetRecord.recordId);
    expect(tombstone.reason).toBe('privacy');
    expect(tombstone.retractedAt).toBe('2026-12-18T13:00:00.000Z');
    expect(tombstone.previousLeafDigest).toBe(expectedLeafDigest);

    // Hard invariant (IMPLEMENTATION_PLAN §2.6): signed proof files untouched byte-for-byte
    expect(await readFile(path.join(ledgerDir, 'head.json'), 'utf8')).toBe(headBefore);
    expect(await readFile(path.join(ledgerDir, 'leaves.json'), 'utf8')).toBe(leavesBefore);
    expect(await readFile(path.join(ledgerDir, 'index.json'), 'utf8')).toBe(indexBefore);
    expect(await readFile(path.join(ledgerDir, 'manifest.json'), 'utf8')).toBe(manifestBefore);

    // End-to-end compatibility check with @gitreceipt/verifier-node collector pre-inherit verifier!
    const preInherit = verifyPreviousLedgerForCollector(dir, {
      policy: TEST_POLICY,
      bundleVerifier: makeMockBundleVerifier(),
    });
    expect(preInherit.ok).toBe(true);
    if (preInherit.ok) {
      expect(preInherit.pendingTombstones).toHaveLength(1);
      expect(preInherit.pendingTombstones[0]?.recordId).toBe(targetRecord.recordId);
      expect(preInherit.inheritedRecords.size).toBe(1);
      expect(preInherit.inheritedRecords.has(targetRecord.recordId)).toBe(false);
    }
  });

  it('rejects invalid --reason, missing record, already-retracted record, and unsafe recordId', async () => {
    const dir = await makeTempDir('gitreceipt-retract-err-');
    const fixture = buildSignedLedgerFixture();
    await writeLedgerFixtureToDir(dir, fixture);

    const badReason = await runCli([
      'retract',
      'PR_kwDOAlpha001',
      '--reason=because_i_want',
      '--dir',
      dir,
    ]);
    expect(badReason.exitCode).toBe(1);
    expect(badReason.stderr).toContain('invalid --reason');

    const missingReason = await runCli(['retract', 'PR_kwDOAlpha001', '--dir', dir]);
    expect(missingReason.exitCode).toBe(1);
    expect(missingReason.stderr).toContain('missing required --reason');

    const missingRecord = await runCli([
      'retract',
      'PR_DOES_NOT_EXIST',
      '--reason=user_request',
      '--dir',
      dir,
    ]);
    expect(missingRecord.exitCode).toBe(1);
    expect(missingRecord.stderr).toContain('record file not found');

    // Retract once, then retracting a second time reports already retracted
    const first = await runCli([
      'retract',
      'PR_kwDOAlpha001',
      '--reason=upstream_takedown',
      '--dir',
      dir,
    ]);
    expect(first.exitCode).toBe(0);

    const second = await runCli([
      'retract',
      'PR_kwDOAlpha001',
      '--reason=upstream_takedown',
      '--dir',
      dir,
    ]);
    expect(second.exitCode).toBe(1);
    expect(second.stderr).toContain('already retracted');

    const traversal = await runCli([
      'retract',
      '../secret',
      '--reason=privacy',
      '--dir',
      dir,
    ]);
    expect(traversal.exitCode).toBe(1);
    expect(traversal.stderr).toContain('invalid recordId');
  });

  it('retracts classic "=" padded base64 GitHub node IDs cleanly and preserves collector pre-inherit validity', async () => {
    const dir = await makeTempDir('gitreceipt-retract-b64-');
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
    const ledgerDir = await writeLedgerFixtureToDir(dir, fixture);

    const res = await runCli(
      ['retract', classicId, '--reason=privacy', '--dir', dir],
      { now: () => new Date('2026-12-18T13:30:00Z') },
    );
    expect(res.exitCode).toBe(0);
    expect(await fileExists(path.join(ledgerDir, 'records', `${classicId}.json`))).toBe(false);
    expect(await fileExists(path.join(ledgerDir, 'tombstones', `${classicId}.json`))).toBe(true);

    const preInherit = verifyPreviousLedgerForCollector(dir, {
      policy: TEST_POLICY,
      bundleVerifier: makeMockBundleVerifier(),
    });
    expect(preInherit.ok).toBe(true);
    if (preInherit.ok) {
      expect(preInherit.pendingTombstones).toHaveLength(1);
      expect(preInherit.pendingTombstones[0]?.recordId).toBe(classicId);
    }
  });
});
