import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import type { AlgorithmPolicy } from '@gitreceipt/protocol';
import * as verifierNode from '@gitreceipt/verifier-node';
import { describe, expect, it } from 'vitest';

import {
  verifyLedgerHeadBundle as verifyLedgerHeadWeb,
  verifySingleRecordExport as verifySingleRecordExportWeb,
  verifySnapshotBundle as verifySnapshotBundleWeb,
} from './index.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../..');
const FIXTURES_DIR = join(REPO_ROOT, 'fixtures/conformance');
const FIXED_CLOCK = '2026-12-19T12:00:00.000Z';

function readJson<T = any>(relPath: string): T {
  return JSON.parse(readFileSync(join(FIXTURES_DIR, relPath), 'utf8')) as T;
}

describe('differential conformance: @gitreceipt/verifier-web vs @gitreceipt/verifier-node', () => {
  const sandboxPolicy = readJson<AlgorithmPolicy>('sandbox-policy.json');
  const snapshot = readJson<any>('sandbox-ledger/ledger/snapshot-bundle.json');
  const exportFiles = [
    'exports/PR_kwDOKMOiQ88AAAABX2a_DA.export.json',
    'exports/PR_kwDOKMOiQ88AAAABX8KnIg.export.json',
    'exports/PR_kwDOQF1KNc8AAAABX9HIgg.export.json',
  ];

  it('produces deep-equal SnapshotVerificationReport on real sandbox snapshot (sandbox policy)', async () => {
    const nodeReport = await verifierNode.verifySnapshotBundle(snapshot, {
      policy: sandboxPolicy,
      now: FIXED_CLOCK,
    });
    const webReport = await verifySnapshotBundleWeb(snapshot, {
      policy: sandboxPolicy,
      now: FIXED_CLOCK,
    });

    expect(webReport).toEqual(nodeReport);
    expect(webReport.overallGrade).toBe('partial');
    expect(webReport.ledger.headStatus).toBe('consistent');
    expect(webReport.ledger.verifiedRecordCount).toBe(3);
  });

  it('produces deep-equal SnapshotVerificationReport on real sandbox snapshot (default policy reject)', async () => {
    const nodeReport = await verifierNode.verifySnapshotBundle(snapshot, {
      now: FIXED_CLOCK,
    });
    const webReport = await verifySnapshotBundleWeb(snapshot, {
      now: FIXED_CLOCK,
    });

    expect(webReport).toEqual(nodeReport);
    expect(webReport.overallGrade).toBe('invalid');
    expect(webReport.ledger.headStatus).toBe('invalid_signature');
  });

  it('produces deep-equal VerificationReport on all 3 real single-record exports', async () => {
    for (const file of exportFiles) {
      const exp = readJson<any>(file);
      const nodeReport = await verifierNode.verifySingleRecordExport(exp, {
        policy: sandboxPolicy,
        now: FIXED_CLOCK,
      });
      const webReport = await verifySingleRecordExportWeb(exp, {
        policy: sandboxPolicy,
        now: FIXED_CLOCK,
      });

      expect(webReport, file).toEqual(nodeReport);
      expect(webReport.overallGrade).toBe('partial');
      expect(webReport.ledger.headStatus).toBe('consistent');
    }
  });

  it('produces deep-equal reports on tampered snapshot variants', async () => {
    // 1. Tampered manifest
    const badManifest = structuredClone(snapshot);
    badManifest.manifest.contributor.login = 'evil-user';
    expect(
      await verifySnapshotBundleWeb(badManifest, { policy: sandboxPolicy, now: FIXED_CLOCK }),
    ).toEqual(
      await verifierNode.verifySnapshotBundle(badManifest, {
        policy: sandboxPolicy,
        now: FIXED_CLOCK,
      }),
    );

    // 2. Tampered proof index
    const badIndex = structuredClone(snapshot);
    badIndex.index[0].starsAtCapture += 1;
    expect(
      await verifySnapshotBundleWeb(badIndex, { policy: sandboxPolicy, now: FIXED_CLOCK }),
    ).toEqual(
      await verifierNode.verifySnapshotBundle(badIndex, {
        policy: sandboxPolicy,
        now: FIXED_CLOCK,
      }),
    );

    // 3. Tampered record statement (leaves.json untouched)
    const badRecord = structuredClone(snapshot);
    badRecord.records[0].statement.predicate.pullRequest.title = 'TAMPERED';
    expect(
      await verifySnapshotBundleWeb(badRecord, { policy: sandboxPolicy, now: FIXED_CLOCK }),
    ).toEqual(
      await verifierNode.verifySnapshotBundle(badRecord, {
        policy: sandboxPolicy,
        now: FIXED_CLOCK,
      }),
    );

    // 4. Tampered leaves.json
    const badLeaves = structuredClone(snapshot);
    badLeaves.leaves.leaves[0].leafDigest = '0'.repeat(64);
    expect(
      await verifySnapshotBundleWeb(badLeaves, { policy: sandboxPolicy, now: FIXED_CLOCK }),
    ).toEqual(
      await verifierNode.verifySnapshotBundle(badLeaves, {
        policy: sandboxPolicy,
        now: FIXED_CLOCK,
      }),
    );

    // 5. Injected untrusted trustRoot / policy rejected identically by strict schema
    const injected = { ...snapshot, trustedRoot: { evil: true } };
    expect(
      await verifySnapshotBundleWeb(injected, { policy: sandboxPolicy, now: FIXED_CLOCK }),
    ).toEqual(
      await verifierNode.verifySnapshotBundle(injected, {
        policy: sandboxPolicy,
        now: FIXED_CLOCK,
      }),
    );
  });

  it('produces deep-equal reports on tampered single-record export & pinned head', async () => {
    const exp = readJson<any>(exportFiles[0]!);

    // Tampered Merkle audit path
    const badPath = structuredClone(exp);
    badPath.merklePath[0] = 'f'.repeat(64);
    expect(
      await verifySingleRecordExportWeb(badPath, { policy: sandboxPolicy, now: FIXED_CLOCK }),
    ).toEqual(
      await verifierNode.verifySingleRecordExport(badPath, {
        policy: sandboxPolicy,
        now: FIXED_CLOCK,
      }),
    );

    // Same pinned head (consistent)
    expect(
      await verifySingleRecordExportWeb(exp, {
        policy: sandboxPolicy,
        pinnedHead: exp.head,
        now: FIXED_CLOCK,
      }),
    ).toEqual(
      await verifierNode.verifySingleRecordExport(exp, {
        policy: sandboxPolicy,
        pinnedHead: exp.head,
        now: FIXED_CLOCK,
      }),
    );

    // Head verification deep equality
    const headEnv = readJson<any>('sandbox-ledger/ledger/head.json');
    const nodeHead = verifierNode.verifyLedgerHeadBundle(headEnv, {
      policy: sandboxPolicy,
      now: FIXED_CLOCK,
    });
    const webHead = await verifyLedgerHeadWeb(headEnv, {
      policy: sandboxPolicy,
      now: FIXED_CLOCK,
    });
    expect(webHead).toEqual(nodeHead);
  });
});
