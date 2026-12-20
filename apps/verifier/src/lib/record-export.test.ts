import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  AlgorithmPolicySchema,
  computeHeadBundleDigest,
  SCHEMA_URIS,
  SingleRecordExportSchema,
  type SnapshotBundle,
} from '@gitreceipt/protocol';
import { describe, expect, it, vi } from 'vitest';

import type { LoadedArtifact } from '../types/verifier-contract.js';
import { parseArtifactJson } from './loader.js';
import { buildRecordExport } from './record-export.js';
import { buildSampleSnapshotArtifact } from './sample-snapshot.js';
import { runWebVerification } from './verifier-engine.js';

const fixtures = resolve(import.meta.dirname, '../../../../fixtures/conformance');
const readJson = (path: string): unknown => JSON.parse(readFileSync(resolve(fixtures, path), 'utf8'));
const policy = AlgorithmPolicySchema.parse(readJson('sandbox-policy.json'));

function loadSnapshot() {
  const text = readFileSync(resolve(fixtures, 'sandbox-ledger/ledger/snapshot-bundle.json'), 'utf8');
  const artifact = parseArtifactJson(text, { sourceLabel: 'snapshot-bundle.json' });
  if (artifact.kind !== 'snapshot') throw new Error('Expected a snapshot');
  return artifact;
}

function verifyOffline(artifact: LoadedArtifact, fetch = vi.fn()) {
  return runWebVerification({
    artifact,
    offline: true,
    onStep: () => {},
    options: { policy, fetch, now: '2026-12-19T12:00:00Z' },
  });
}

function attachEvidence(snapshot: SnapshotBundle) {
  snapshot.schema = SCHEMA_URIS.snapshotBundleV02;
  snapshot.proofs = {
    heads: [
      { headSeq: 2, headDigest: 'f'.repeat(64), otsBase64: 'AQ==' },
      {
        headSeq: 1,
        headDigest: computeHeadBundleDigest(snapshot.head),
        otsBase64: readFileSync(resolve(fixtures, 'ots/sandbox-head-1-pending.ots'), 'base64'),
      },
    ],
    headers: [{ height: 11, blockHash: '1'.repeat(64), headerHex: '0'.repeat(160) }],
  };
  snapshot.receipts = snapshot.records.map((record) => {
    const pr = record.statement!.predicate.pullRequest;
    const commit = readJson(`receipts/github-commit-pr${pr.number}-rsa4096.json`) as {
      sha: string;
      verification: { payload: string; signature: string };
    };
    return {
      schema: SCHEMA_URIS.originReceipt,
      recordId: record.recordId,
      commitSha: commit.sha,
      payload: commit.verification.payload,
      signature: commit.verification.signature,
    };
  });
}

describe('single PR proof downloads', () => {
  it('matches all CLI exports and round-trips each record of the three-leaf tree offline', async () => {
    const artifact = loadSnapshot();
    const fetch = vi.fn();
    const session = await verifyOffline(artifact, fetch);
    for (const record of session.report.records) {
      const expected = SingleRecordExportSchema.parse(readJson(`exports/${record.recordId}.export.json`));
      const proof = buildRecordExport(session, record.recordId, new Date(expected.exportedAt));
      expect(proof).toEqual({ ...expected, schema: SCHEMA_URIS.singleRecordExport });

      const loaded = parseArtifactJson(JSON.stringify(proof), { sourceLabel: 'proof.json' });
      const rechecked = await verifyOffline(loaded, fetch);
      expect(rechecked.report.records).toEqual([record]);
      expect(buildRecordExport(rechecked, record.recordId)).toBeNull();
    }
    expect(session.report.records).toHaveLength(3);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('retains only the current OTS proof and the selected PR’s verified receipt', async () => {
    const artifact = loadSnapshot();
    attachEvidence(artifact.raw);
    const session = await verifyOffline(artifact);
    const selected = session.report.records[1]!;
    const proof = buildRecordExport(session, selected.recordId);
    expect(proof?.schema).toBe(SCHEMA_URIS.singleRecordExportV02);
    expect(proof?.receipt).toEqual(artifact.raw.receipts![1]);
    expect(proof?.headProof).toMatchObject({ headSeq: 1, status: 'pending', bitcoinBlockHeight: null });
    expect(proof).not.toHaveProperty('blockHeader');
    const json = JSON.stringify(proof);
    for (const other of session.report.records) {
      if (other !== selected) expect(json).not.toContain(other.recordId);
    }

    const rechecked = await verifyOffline(parseArtifactJson(json, { sourceLabel: 'proof.json' }));
    expect(rechecked.report.records).toEqual([selected]);
    expect(selected.dimensions.originReceipt.status).toBe('verified');
    expect(selected.dimensions.temporalAnchor.status).toBe('pending');
  });

  it('selects the header reported by the worker over a stale height hint', async () => {
    const artifact = loadSnapshot();
    attachEvidence(artifact.raw);
    const session = await verifyOffline(artifact);
    const selected = session.report.records[0]!;
    // The sandbox proof is pending. Simulate a worker result to test header selection only.
    const proofs = artifact.raw.proofs!;
    const header = { height: 12, blockHash: '2'.repeat(64), headerHex: 'a'.repeat(160) };
    proofs.headers.push(header);
    proofs.heads[1]!.bitcoinBlockHeight = 11;
    selected.dimensions.temporalAnchor = {
      ...selected.dimensions.temporalAnchor,
      status: 'confirmed_offline',
      bitcoinBlockHeight: header.height,
      bitcoinBlockHash: header.blockHash,
    };
    const proof = buildRecordExport(session, selected.recordId);
    expect(proof?.blockHeader).toEqual(header);
    expect(proof?.headProof).toMatchObject({ status: 'confirmed', bitcoinBlockHeight: header.height });
    proofs.headers.pop();
    expect(buildRecordExport(session, selected.recordId)).toBeNull();
  });

  it('blocks export of an otherwise valid PR when another receipt invalidates the snapshot', async () => {
    const artifact = loadSnapshot();
    attachEvidence(artifact.raw);
    artifact.raw.receipts![0]!.payload += 'changed';
    const session = await verifyOffline(artifact);
    const selected = session.report.records[1]!;
    expect(selected.overallGrade).toBe('partial');
    expect(session.report.overallGrade).toBe('invalid');
    expect(buildRecordExport(session, selected.recordId)).toBeNull();
  });

  it('refuses demo data, untrusted snapshots, unknown IDs and changed statements', async () => {
    const sample = await verifyOffline(buildSampleSnapshotArtifact());
    expect(buildRecordExport(sample, sample.report.records[0]!.recordId)).toBeNull();

    const artifact = loadSnapshot();
    const record = artifact.raw.records[0]!;
    const untrusted = await runWebVerification({ artifact, offline: true, onStep: () => {} });
    expect(buildRecordExport(untrusted, record.recordId)).toBeNull();

    const session = await verifyOffline(artifact);
    expect(buildRecordExport(session, 'unknown')).toBeNull();
    record.statement!.predicate.pullRequest.title = 'Changed after verification';
    expect(buildRecordExport(session, record.recordId)).toBeNull();
  });
});
