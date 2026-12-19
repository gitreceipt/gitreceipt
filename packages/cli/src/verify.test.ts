import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import {
  GITHUB_WEB_FLOW_CURRENT_FINGERPRINT,
  SCHEMA_URIS,
  SnapshotVerificationReportSchema,
  VerificationReportSchema,
  computeHeadBundleDigest,
  createDetachedOtsFile,
  decodeHexStrict,
  generateRecordAuditPath,
  serializeOtsFile,
  type BitcoinBlockHeaderRecord,
  type OriginReceiptFile,
  type SingleRecordExport,
  type SnapshotBundle,
  type SnapshotVerificationReport,
  type VerificationReport,
} from '@gitreceipt/protocol';

import {
  SNAPSHOT_CLAIM_SCOPE_NOTICE,
  runCli,
  type CliDeps,
} from './index.js';
import {
  TEST_POLICY,
  TEST_RELEASE_SHA,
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

function makeVerifyDeps(overrides: Partial<CliDeps> = {}): CliDeps {
  return {
    now: () => new Date('2026-12-18T12:05:00Z'),
    policy: TEST_POLICY,
    bundleVerifier: makeMockBundleVerifier(),
    ...overrides,
  };
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('gitreceipt verify', () => {
  it('verifies a local ledger directory with 5-dimension report and explicit snapshot-membership wording', async () => {
    const dir = await makeTempDir('gitreceipt-verify-dir-');
    const fixture = buildSignedLedgerFixture();
    await writeLedgerFixtureToDir(dir, fixture);

    const human = await runCli(['verify', dir], makeVerifyDeps());
    expect(human.exitCode).toBe(0);
    expect(human.stdout).toContain('Overall Grade:    PARTIAL');
    expect(human.stdout).toContain(SNAPSHOT_CLAIM_SCOPE_NOTICE);
    expect(human.stdout).toContain('1. Collector Integrity:');
    expect(human.stdout).toContain('2. Cryptographic Signature:');
    expect(human.stdout).toContain('3. Temporal Anchor:');
    expect(human.stdout).toContain('4. Origin Receipt:');
    expect(human.stdout).toContain('5. Upstream Status:');
    expect(human.stdout).toContain('NO_TEMPORAL_ANCHOR');

    const jsonRes = await runCli(['verify', dir, '--json'], makeVerifyDeps());
    expect(jsonRes.exitCode).toBe(0);
    const parsed = SnapshotVerificationReportSchema.parse(JSON.parse(jsonRes.stdout));
    expect(parsed.overallGrade).toBe('partial');
    expect(parsed.claimScope).toBe('snapshot_membership');
    expect(parsed.ledger.headStatus).toBe('consistent');
    expect(parsed.ledger.verifiedRecordCount).toBe(2);
  });

  it('verifies a local snapshot-bundle.json file', async () => {
    const dir = await makeTempDir('gitreceipt-verify-snap-');
    const fixture = buildSignedLedgerFixture();
    const bundlePath = path.join(dir, 'snapshot-bundle.json');
    await writeFile(bundlePath, JSON.stringify(fixture.snapshotBundle, null, 2), 'utf8');

    const res = await runCli(['verify', bundlePath, '--json'], makeVerifyDeps());
    expect(res.exitCode).toBe(0);
    const report = SnapshotVerificationReportSchema.parse(JSON.parse(res.stdout));
    expect(report.overallGrade).toBe('partial');
    expect(report.ledger.headStatus).toBe('consistent');
    expect(report.records).toHaveLength(2);
  });

  it('verifies a single-record export JSON with --diff match and rejects --diff mismatch', async () => {
    const dir = await makeTempDir('gitreceipt-verify-export-');
    const fixture = buildSignedLedgerFixture();
    const targetRecord = fixture.records[0]!;
    const audit = generateRecordAuditPath(fixture.leaves.leaves, targetRecord.recordId);

    const exportObj: SingleRecordExport = {
      schema: SCHEMA_URIS.singleRecordExport,
      format: 'single-record',
      exportedAt: '2026-12-18T12:01:00Z',
      head: fixture.head,
      record: targetRecord,
      leafIndex: audit.leafIndex,
      treeSize: audit.treeSize,
      merklePath: [...audit.merklePath],
    };

    const exportPath = path.join(dir, 'proof.json');
    const goodDiffPath = path.join(dir, 'good.diff');
    const badDiffPath = path.join(dir, 'bad.diff');
    await writeFile(exportPath, JSON.stringify(exportObj, null, 2), 'utf8');
    await writeFile(goodDiffPath, fixture.diffBytesByRecordId.get(targetRecord.recordId)!);
    await writeFile(badDiffPath, 'diff --git a/a.ts b/a.ts\n+TAMPERED\n', 'utf8');

    const pureJson = await runCli(['verify', exportPath, '--json'], makeVerifyDeps());
    expect(pureJson.exitCode).toBe(0);
    const pureReport = VerificationReportSchema.parse(JSON.parse(pureJson.stdout));
    expect(pureReport.overallGrade).toBe('partial');
    expect(pureReport.claimScope).toBe('snapshot_membership');

    const withGoodDiff = await runCli(
      ['verify', exportPath, '--diff', goodDiffPath],
      makeVerifyDeps(),
    );
    expect(withGoodDiff.exitCode).toBe(0);
    expect(withGoodDiff.stdout).toContain('Diff Verification: MATCH');
    expect(withGoodDiff.stdout).toContain(SNAPSHOT_CLAIM_SCOPE_NOTICE);

    const withBadDiff = await runCli(
      ['verify', exportPath, '--diff', badDiffPath, '--json'],
      makeVerifyDeps(),
    );
    expect(withBadDiff.exitCode).toBe(1);
    const badReport = JSON.parse(withBadDiff.stdout) as VerificationReport & {
      readonly diffVerification?: { readonly status: string };
    };
    expect(badReport.overallGrade).toBe('invalid');
    expect(badReport.diffVerification?.status).toBe('mismatch');
  });

  it('verifies a remote GitHub <username> via mocked fetchFn', async () => {
    const fixture = buildSignedLedgerFixture();
    const fetchedUrls: string[] = [];

    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      fetchedUrls.push(url);
      if (url === 'https://api.github.com/users/alice') {
        return Response.json({ id: fixture.manifest.contributor.userId });
      }
      if (url === 'https://raw.githubusercontent.com/alice/alice/gitreceipt-data/ledger/snapshot-bundle.json') {
        return new Response(JSON.stringify(fixture.snapshotBundle), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('Not Found', { status: 404 });
    };

    const res = await runCli(['verify', 'alice', '--json'], makeVerifyDeps({ fetchFn: mockFetch }));
    expect(res.exitCode).toBe(0);
    expect(fetchedUrls).toEqual([
      'https://raw.githubusercontent.com/alice/alice/gitreceipt-data/ledger/snapshot-bundle.json',
      'https://api.github.com/users/alice',
    ]);
    const report = SnapshotVerificationReportSchema.parse(JSON.parse(res.stdout));
    expect(report.overallGrade).toBe('partial');

    const missing = await runCli(['verify', 'nobody', '--json'], makeVerifyDeps({ fetchFn: mockFetch }));
    expect(missing.exitCode).toBe(1);
    expect(missing.stderr).toContain('HTTP 404');
  });

  it('detects tampered record statement, tampered leaves.json, and tampered index.json', async () => {
    // 1. Tampered statement
    const dir1 = await makeTempDir('gitreceipt-verify-tamper-stmt-');
    const f1 = buildSignedLedgerFixture();
    await writeLedgerFixtureToDir(dir1, f1);
    const tamperedRec = structuredClone(f1.records[0]!);
    tamperedRec.statement!.predicate.pullRequest.title = 'FORGED TITLE';
    await writeFile(
      path.join(dir1, 'ledger', 'records', `${tamperedRec.recordId}.json`),
      JSON.stringify(tamperedRec, null, 2),
      'utf8',
    );
    const r1 = await runCli(['verify', dir1, '--json'], makeVerifyDeps());
    expect(r1.exitCode).toBe(1);
    const rep1 = JSON.parse(r1.stdout) as SnapshotVerificationReport;
    expect(rep1.ledger.headStatus).toBe('merkle_mismatch');

    // 2. Tampered leaves.json
    const dir2 = await makeTempDir('gitreceipt-verify-tamper-leaves-');
    const f2 = buildSignedLedgerFixture();
    await writeLedgerFixtureToDir(dir2, f2);
    const tamperedLeaves = structuredClone(f2.leaves);
    tamperedLeaves.leaves[0] = {
      recordId: tamperedLeaves.leaves[0]!.recordId,
      leafDigest: 'f'.repeat(64),
    };
    await writeFile(
      path.join(dir2, 'ledger', 'leaves.json'),
      JSON.stringify(tamperedLeaves, null, 2),
      'utf8',
    );
    const r2 = await runCli(['verify', dir2, '--json'], makeVerifyDeps());
    expect(r2.exitCode).toBe(1);
    const rep2 = JSON.parse(r2.stdout) as SnapshotVerificationReport;
    expect(rep2.ledger.headStatus).toBe('merkle_mismatch');

    // 3. Tampered index.json
    const dir3 = await makeTempDir('gitreceipt-verify-tamper-index-');
    const f3 = buildSignedLedgerFixture();
    await writeLedgerFixtureToDir(dir3, f3);
    const tamperedIndex = structuredClone(f3.index);
    tamperedIndex[0]!.starsAtCapture = 999999;
    await writeFile(
      path.join(dir3, 'ledger', 'index.json'),
      JSON.stringify(tamperedIndex, null, 2),
      'utf8',
    );
    const r3 = await runCli(['verify', dir3, '--json'], makeVerifyDeps());
    expect(r3.exitCode).toBe(1);
    const rep3 = JSON.parse(r3.stdout) as SnapshotVerificationReport;
    expect(rep3.ledger.headStatus).toBe('index_mismatch');
  });

  it('rejects forged job_workflow_sha and ownerId impersonation', async () => {
    const dir = await makeTempDir('gitreceipt-verify-oidc-');
    const fixture = buildSignedLedgerFixture();
    await writeLedgerFixtureToDir(dir, fixture);

    // Forged job_workflow_sha not in allowlist
    const forgedSha = '9'.repeat(40);
    const badShaRes = await runCli(
      ['verify', dir, '--json'],
      makeVerifyDeps({
        bundleVerifier: makeMockBundleVerifier({
          oidc: {
            buildSignerUri: `https://github.com/gitreceipt/gitreceipt/.github/workflows/sync.yml@${forgedSha}`,
            buildSignerDigest: forgedSha,
          },
        }),
      }),
    );
    expect(badShaRes.exitCode).toBe(1);
    const badShaReport = JSON.parse(badShaRes.stdout) as SnapshotVerificationReport;
    expect(badShaReport.overallGrade).toBe('invalid');
    expect(badShaReport.records[0]?.dimensions.collectorIntegrity.reason).toBe('unknown_collector');

    // Impersonated ownerId (.17 !== contributor.userId)
    const badOwnerRes = await runCli(
      ['verify', dir, '--json'],
      makeVerifyDeps({
        bundleVerifier: makeMockBundleVerifier({
          oidc: {
            sourceRepositoryOwnerId: '999999999',
          },
        }),
      }),
    );
    expect(badOwnerRes.exitCode).toBe(1);
    const badOwnerReport = JSON.parse(badOwnerRes.stdout) as SnapshotVerificationReport;
    expect(badOwnerReport.overallGrade).toBe('invalid');
    expect(badOwnerReport.records[0]?.dimensions.collectorIntegrity.ownerMatchesContributor).toBe(false);
    expect(badOwnerReport.records[0]?.dimensions.collectorIntegrity.reason).toBe('owner_id_mismatch');
  });

  it('detects ledger shrinkage via --pin-head when records disappear without tombstones', async () => {
    const dir = await makeTempDir('gitreceipt-verify-pin-');

    const head1Fixture = buildSignedLedgerFixture({ headSeq: 1 });
    const head1Digest = computeHeadBundleDigest(head1Fixture.head);
    const pinnedHeadPath = path.join(dir, 'pinned-head.json');
    await writeFile(pinnedHeadPath, JSON.stringify(head1Fixture.head, null, 2), 'utf8');

    // Head 2 drops one record WITHOUT any tombstone!
    const shrunkFixture = buildSignedLedgerFixture({
      headSeq: 2,
      prevHeadDigest: head1Digest,
      records: [
        {
          recordId: 'PR_kwDOAlpha001',
          repoFullName: 'octo-org/alpha',
          repoId: 1001,
          prNumber: 42,
          title: 'fix: handle edge case in alpha',
          diffText: 'diff --git a/a.ts b/a.ts\n+export const a = 1;\n',
        },
      ],
      tombstones: [],
    });

    const shrunkBundlePath = path.join(dir, 'shrunk-snapshot.json');
    await writeFile(shrunkBundlePath, JSON.stringify(shrunkFixture.snapshotBundle, null, 2), 'utf8');

    const res = await runCli(
      ['verify', shrunkBundlePath, '--pin-head', pinnedHeadPath, '--json'],
      makeVerifyDeps(),
    );
    expect(res.exitCode).toBe(1);
    const report = JSON.parse(res.stdout) as SnapshotVerificationReport;
    expect(report.ledger.headStatus).toBe('shrunk');
    expect(report.overallGrade).toBe('invalid');
  });

  it('supports --record with --diff against a multi-record snapshot and NEVER reads untrusted policy from target dir', async () => {
    const dir = await makeTempDir('gitreceipt-verify-isolation-');
    const fixture = buildSignedLedgerFixture();
    await writeLedgerFixtureToDir(dir, fixture);

    // Plant an attacker-controlled algorithm-policy.json inside target directory approving a forged SHA
    const forgedSha = 'e'.repeat(40);
    await writeFile(
      path.join(dir, 'algorithm-policy.json'),
      JSON.stringify({
        policyVersion: 'evil',
        signatures: { 'ecdsa-p256-sha256': { status: 'active', sunsetBitcoinHeight: null } },
        trustedCollectors: [
          {
            workflowRefPrefix: 'https://github.com/gitreceipt/gitreceipt/.github/workflows/sync.yml@',
            releases: [
              {
                version: 'v9.9.9',
                commitSha: forgedSha,
                bundleCommitSha: TEST_RELEASE_SHA,
                status: 'active',
                untrustedFromBitcoinHeight: null,
              },
            ],
          },
        ],
      }),
      'utf8',
    );

    // Forged SHA MUST still fail despite planted policy file in target dir
    const isolatedRes = await runCli(
      ['verify', dir, '--json'],
      makeVerifyDeps({
        bundleVerifier: makeMockBundleVerifier({
          oidc: {
            buildSignerUri: `https://github.com/gitreceipt/gitreceipt/.github/workflows/sync.yml@${forgedSha}`,
            buildSignerDigest: forgedSha,
          },
        }),
      }),
    );
    expect(isolatedRes.exitCode).toBe(1);

    // Valid --record + --diff check on multi-record dir
    const targetRecord = fixture.records[1]!;
    const diffPath = path.join(dir, 'beta.diff');
    await writeFile(diffPath, fixture.diffBytesByRecordId.get(targetRecord.recordId)!);

    const focused = await runCli(
      ['verify', dir, '--record', targetRecord.recordId, '--diff', diffPath],
      makeVerifyDeps(),
    );
    expect(focused.exitCode).toBe(0);
    expect(focused.stdout).toContain(`Record ID:     ${targetRecord.recordId}`);
    expect(focused.stdout).toContain('Diff Verification: MATCH');
  });

  it('rejects fake Sigstore bundle when using real default @sigstore/verify + bundled trusted root', async () => {
    const dir = await makeTempDir('gitreceipt-verify-realcrypto-');
    const fixture = buildSignedLedgerFixture();
    const bundlePath = path.join(dir, 'fake-bundle.json');
    await writeFile(bundlePath, JSON.stringify(fixture.snapshotBundle, null, 2), 'utf8');

    // No bundleVerifier override -> exercises real @sigstore/verify + independent bundled trusted root
    const res = await runCli(['verify', bundlePath, '--json'], {
      policy: TEST_POLICY,
    });
    expect(res.exitCode).toBe(1);
    const report = JSON.parse(res.stdout) as SnapshotVerificationReport;
    expect(report.overallGrade).toBe('invalid');
    expect(report.ledger.headStatus).toBe('invalid_signature');
  });

  it('verifies classic "=" padded base64 recordId with --record and --diff while blocking path-traversal --record', async () => {
    const dir = await makeTempDir('gitreceipt-verify-b64-');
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

    const diffPath = path.join(dir, 'legacy.diff');
    await writeFile(diffPath, fixture.diffBytesByRecordId.get(classicId)!);

    const okRes = await runCli(
      ['verify', dir, '--record', classicId, '--diff', diffPath],
      makeVerifyDeps(),
    );
    expect(okRes.exitCode).toBe(0);
    expect(okRes.stdout).toContain(`Record ID:     ${classicId}`);
    expect(okRes.stdout).toContain('Diff Verification: MATCH');

    const traversalRes = await runCli(
      ['verify', dir, '--record', '../head', '--diff', diffPath],
      makeVerifyDeps(),
    );
    expect(traversalRes.exitCode).toBe(1);
  });

  it('verifies v0.2 Full-Proof conformance ledger with real Sigstore, OTS Bitcoin anchor, web-flow GPG receipt, and --offline flag', async () => {
    const conformanceDir = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '..',
      '..',
      '..',
      'fixtures',
      'conformance',
    );
    const workDir = await makeTempDir('gitreceipt-verify-v02-');
    await cp(path.join(conformanceDir, 'sandbox-ledger'), workDir, { recursive: true });
    const policyPath = path.join(conformanceDir, 'sandbox-policy.json');

    const sandboxSnap = JSON.parse(
      await readFile(path.join(workDir, 'ledger', 'snapshot-bundle.json'), 'utf8'),
    ) as SnapshotBundle;
    const headDigest = computeHeadBundleDigest(sandboxSnap.head);

    // Real difficulty-1 PoW header over sandbox-ledger's exact headDigest (height 920000)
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

    await mkdir(path.join(workDir, 'proofs', 'headers'), { recursive: true });
    await writeFile(path.join(workDir, 'proofs', 'head-1.ots'), confirmedOtsBytes);
    await writeFile(
      path.join(workDir, 'proofs', 'headers', `${String(height)}.json`),
      JSON.stringify(header, null, 2),
      'utf8',
    );

    // Attach real RSA-4096 GitHub web-flow origin receipt for PR #667
    const rawCommit = JSON.parse(
      await readFile(path.join(conformanceDir, 'receipts', 'github-commit-pr667-rsa4096.json'), 'utf8'),
    ) as { sha: string; verification: { payload: string; signature: string } };
    const receipt: OriginReceiptFile = {
      schema: SCHEMA_URIS.originReceipt,
      recordId: 'PR_kwDOKMOiQ88AAAABX2a_DA',
      commitSha: rawCommit.sha,
      payload: rawCommit.verification.payload,
      signature: rawCommit.verification.signature,
    };
    await mkdir(path.join(workDir, 'ledger', 'receipts'), { recursive: true });
    await writeFile(
      path.join(workDir, 'ledger', 'receipts', `${receipt.recordId}.json`),
      JSON.stringify(receipt, null, 2),
      'utf8',
    );

    // 1. Online verification with confirming explorers -> overallGrade = verified, anchor = confirmed, receipt = verified
    const confirmingFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith(`/block-height/${String(height)}`)) {
        return new Response(`${header.blockHash}\n`, { status: 200 });
      }
      return new Response('not found', { status: 404 });
    };

    const onlineHuman = await runCli(
      ['verify', workDir, '--policy', policyPath, '--record', receipt.recordId],
      { fetchFn: confirmingFetch, now: () => new Date('2026-12-19T00:00:00Z') },
    );
    expect(onlineHuman.exitCode).toBe(0);
    expect(onlineHuman.stdout).toContain('Overall Grade: VERIFIED');
    expect(onlineHuman.stdout).toContain('3. Temporal Anchor:         CONFIRMED');
    expect(onlineHuman.stdout).toContain(`bitcoinBlock=#${String(height)}`);
    expect(onlineHuman.stdout).toContain('4. Origin Receipt:          VERIFIED');
    expect(onlineHuman.stdout).toContain(GITHUB_WEB_FLOW_CURRENT_FINGERPRINT);

    const onlineJson = await runCli(
      ['verify', workDir, '--policy', policyPath, '--json'],
      { fetchFn: confirmingFetch, now: () => new Date('2026-12-19T00:00:00Z') },
    );
    expect(onlineJson.exitCode).toBe(0);
    const onlineReport = SnapshotVerificationReportSchema.parse(JSON.parse(onlineJson.stdout));
    expect(onlineReport.overallGrade).toBe('verified');
    expect(onlineReport.ledger.headAnchored).toBe(true);
    const rec667 = onlineReport.records.find((r) => r.recordId === receipt.recordId);
    expect(rec667?.dimensions.temporalAnchor.status).toBe('confirmed');
    expect(rec667?.dimensions.originReceipt.status).toBe('verified');

    // 2. --offline forces ZERO explorer lookups -> confirmed_offline + partial + ANCHOR_OFFLINE_POW_ONLY
    let explorerCalls = 0;
    const forbiddenFetch: typeof fetch = async () => {
      explorerCalls += 1;
      throw new Error('Explorer lookup forbidden under --offline');
    };
    const offlineJson = await runCli(
      ['verify', workDir, '--policy', policyPath, '--offline', '--json'],
      { fetchFn: forbiddenFetch, now: () => new Date('2026-12-19T00:00:00Z') },
    );
    expect(offlineJson.exitCode).toBe(0);
    expect(explorerCalls).toBe(0);
    const offlineReport = SnapshotVerificationReportSchema.parse(JSON.parse(offlineJson.stdout));
    expect(offlineReport.overallGrade).toBe('partial');
    expect(offlineReport.ledger.headAnchored).toBe(false);
    expect(offlineReport.warnings).toContain('ANCHOR_OFFLINE_POW_ONLY');
    expect(
      offlineReport.records.find((r) => r.recordId === receipt.recordId)?.dimensions.temporalAnchor
        .status,
    ).toBe('confirmed_offline');
    expect(
      offlineReport.records.find((r) => r.recordId === receipt.recordId)?.dimensions.originReceipt
        .status,
    ).toBe('verified');

    // 3. --offline rejects remote GitHub username cleanly
    const offlineRemote = await runCli(['verify', 'alice', '--offline'], {
      fetchFn: forbiddenFetch,
    });
    expect(offlineRemote.exitCode).toBe(1);
    expect(offlineRemote.stderr).toContain('--offline');
  });
  it('binds username lookups to the immutable ID, allowing login changes and explicit mirrors', async () => {
    const fixture = buildSignedLedgerFixture();
    const verify = (target: string, id: number | null) => runCli(['verify', target, '--json'], makeVerifyDeps({
      fetchFn: async url => String(url).startsWith('https://api.github.com/users/')
        ? Response.json({ id }) : Response.json(fixture.snapshotBundle),
    }));
    const id = fixture.manifest.contributor.userId;
    expect((await verify('renamed', id)).exitCode).toBe(0);
    expect((await verify('other', id + 1)).stderr).toContain('identity mismatch');
    expect((await verify('other', null)).exitCode).toBe(1);
    expect((await verify('other/mirror', null)).exitCode).toBe(0);
  });
});
