import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { AlgorithmPolicySchema } from '@gitreceipt/protocol';
import { describe, expect, it } from 'vitest';

import { parseArtifactJson } from './loader.js';
import { buildSampleSnapshotArtifact } from './sample-snapshot.js';
import { repositoryCounts } from './upstream.js';
import { runWebVerification } from './verifier-engine.js';

const CONFORMANCE_DIR = resolve(import.meta.dirname, '../../../../fixtures/conformance');

describe('verifier-engine (real @gitreceipt/verifier-web integration)', () => {
  const sandboxPolicy = AlgorithmPolicySchema.parse(
    JSON.parse(readFileSync(resolve(CONFORMANCE_DIR, 'sandbox-policy.json'), 'utf8')),
  );

  it('verifies real conformance snapshot bundle via @gitreceipt/verifier-web', async () => {
    const raw = readFileSync(
      resolve(CONFORMANCE_DIR, 'sandbox-ledger/ledger/snapshot-bundle.json'),
      'utf8',
    );
    const artifact = parseArtifactJson(raw, { sourceLabel: 'sandbox-snapshot.json' });
    const emitted: string[] = [];

    const result = await runWebVerification({
      artifact,
      offline: true,
      onStep: (s) => emitted.push(`${s.id}:${s.state}`),
      options: { policy: sandboxPolicy },
    });

    expect(result.engineMode).toBe('verifier-web');
    expect(result.report.overallGrade).toBe('partial');
    expect(result.report.ledger.headStatus).toBe('consistent');
    expect(result.report.ledger.verifiedRecordCount).toBe(3);
    expect(result.steps.find((s) => s.id === 'collector')?.state).toBe('pass');
    expect(result.steps.find((s) => s.id === 'sigstore')?.state).toBe('pass');
    expect(result.steps.find((s) => s.id === 'ledger')?.state).toBe('pass');
    expect(emitted.some((e) => e === 'sigstore:running')).toBe(true);
  });

  it('honors an independently supplied contributor ID when verifying a snapshot', async () => {
    const raw = readFileSync(resolve(CONFORMANCE_DIR, 'sandbox-ledger/ledger/snapshot-bundle.json'), 'utf8');
    const artifact = parseArtifactJson(raw, { sourceLabel: 'sandbox-snapshot.json' });
    if (artifact.kind !== 'snapshot') throw new Error('Expected a snapshot');
    const result = await runWebVerification({
      artifact,
      offline: true,
      onStep: () => {},
      options: {
        policy: sandboxPolicy,
        expectedContributorUserId: artifact.raw.manifest.contributor.userId + 1,
      },
    });
    expect(result.report.overallGrade).toBe('invalid');
  });

  it('rejects real sandbox bundle under default official policy (untrusted workflow)', async () => {
    const raw = readFileSync(
      resolve(CONFORMANCE_DIR, 'sandbox-ledger/ledger/snapshot-bundle.json'),
      'utf8',
    );
    const artifact = parseArtifactJson(raw, { sourceLabel: 'sandbox-snapshot.json' });

    const result = await runWebVerification({
      artifact,
      offline: true,
      onStep: () => {},
    });

    expect(result.engineMode).toBe('verifier-web');
    expect(result.report.overallGrade).toBe('invalid');
    expect(result.steps.find((s) => s.id === 'collector')?.state).toBe('fail');
  });

  it('verifies real conformance single-record export via @gitreceipt/verifier-web', async () => {
    const raw = readFileSync(
      resolve(CONFORMANCE_DIR, 'exports/PR_kwDOKMOiQ88AAAABX2a_DA.export.json'),
      'utf8',
    );
    const artifact = parseArtifactJson(raw, { sourceLabel: 'single.export.json' });

    const result = await runWebVerification({
      artifact,
      offline: true,
      onStep: () => {},
      options: { policy: sandboxPolicy },
    });

    expect(result.engineMode).toBe('verifier-web');
    expect(result.report.overallGrade).toBe('partial');
    expect(result.report.ledger.verifiedRecordCount).toBe(1);
  });

  it('detects tampered PR statement inside snapshot bundle', async () => {
    const raw = readFileSync(
      resolve(CONFORMANCE_DIR, 'sandbox-ledger/ledger/snapshot-bundle.json'),
      'utf8',
    );
    const parsed = JSON.parse(raw) as {
      records: Array<{ statement: { predicate: { pullRequest: { title: string } } } }>;
    };
    parsed.records[0]!.statement.predicate.pullRequest.title = 'TAMPERED TITLE';
    const artifact = parseArtifactJson(JSON.stringify(parsed), { sourceLabel: 'tampered.json' });

    const result = await runWebVerification({
      artifact,
      offline: true,
      onStep: () => {},
      options: { policy: sandboxPolicy },
    });

    expect(result.report.overallGrade).toBe('invalid');
    expect(result.report.ledger.headStatus).toBe('merkle_mismatch');
    expect(result.steps.find((s) => s.id === 'ledger')?.state).toBe('fail');
  });

  it('counts a repository once and uses its latest observation across PRs', () => {
    const artifact = buildSampleSnapshotArtifact();
    if (artifact.kind !== 'snapshot') throw new Error('Expected a snapshot');
    const record = artifact.raw.records[0]!;
    const observed = (upstreamStatus: 'alive' | 'archived' | 'gone', checkedAt: string) => ({
      ...record,
      latestObservation: { ...record.latestObservation, upstreamStatus, checkedAt },
    });
    const records = [
      observed('gone', '2026-12-18T00:00:00Z'),
      observed('archived', '2026-12-19T00:00:00Z'),
      observed('alive', '2026-12-19T00:00:00Z'),
    ];
    expect(repositoryCounts(records)).toEqual({ alive: 0, archived: 1, gone: 0, unknown: 0 });
    expect(repositoryCounts(records.reverse()).archived).toBe(1);
  });

  it('runs sample showcase in online (verified) and offline (partial + PoW warning) modes', async () => {
    const sample = buildSampleSnapshotArtifact();

    const online = await runWebVerification({
      artifact: sample,
      offline: false,
      onStep: () => {},
    });
    expect(online.report.overallGrade).toBe('verified');
    expect(online.steps.find((s) => s.id === 'anchor')?.state).toBe('pass');

    const offline = await runWebVerification({
      artifact: sample,
      offline: true,
      onStep: () => {},
    });
    expect(offline.report.overallGrade).toBe('partial');
    expect(offline.report.warnings).toContain('ANCHOR_OFFLINE_POW_ONLY');
  });
});
