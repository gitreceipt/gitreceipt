import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { parseArtifactJson } from './loader.js';
import {
  buildSingleRecordMerkleTrace,
  buildSnapshotRecordMerkleTrace,
  computeAuditPathSides,
} from './merkle-view.js';
import { buildSampleSnapshotArtifact } from './sample-snapshot.js';

const CONFORMANCE_DIR = resolve(import.meta.dirname, '../../../../fixtures/conformance');

describe('RFC 6962 Merkle path visualization trace', () => {
  it('computes verified Merkle trace for every record in the sample snapshot', () => {
    const sample = buildSampleSnapshotArtifact();
    expect(sample.kind).toBe('snapshot');
    if (sample.kind !== 'snapshot') return;

    const dsse = sample.raw.head.bundle['dsseEnvelope'] as { payload: string };
    const headStmt = JSON.parse(atob(dsse.payload)) as {
      predicate: { recordsMerkleRoot: string };
    };

    for (const rec of sample.raw.records) {
      const trace = buildSnapshotRecordMerkleTrace({
        records: sample.raw.records,
        targetRecordId: rec.recordId,
        expectedRoot: headStmt.predicate.recordsMerkleRoot,
      });
      expect(trace).not.toBeNull();
      expect(trace?.verified).toBe(true);
      expect(trace?.steps.length).toBe(2);
      expect(trace?.treeSize).toBe(4);
    }
  });

  it('computes verified Merkle trace on real conformance single-record export', () => {
    const raw = readFileSync(
      resolve(CONFORMANCE_DIR, 'exports/PR_kwDOKMOiQ88AAAABX2a_DA.export.json'),
      'utf8',
    );
    const loaded = parseArtifactJson(raw, { sourceLabel: 'export.json' });
    expect(loaded.kind).toBe('single-record');
    if (loaded.kind !== 'single-record') return;

    const dsse = loaded.raw.head.bundle['dsseEnvelope'] as { payload: string };
    const headStmt = JSON.parse(atob(dsse.payload)) as {
      predicate: { recordsMerkleRoot: string };
    };

    const trace = buildSingleRecordMerkleTrace({
      record: loaded.raw.record,
      leafIndex: loaded.raw.leafIndex,
      treeSize: loaded.raw.treeSize,
      merklePath: loaded.raw.merklePath,
      expectedRoot: headStmt.predicate.recordsMerkleRoot,
    });
    expect(trace?.verified).toBe(true);
    expect(trace?.steps.length).toBe(loaded.raw.merklePath.length);
  });

  it('assigns left/right sibling sides accurately for non-power-of-two trees', () => {
    expect(computeAuditPathSides(0, 3)).toEqual(['right', 'right']);
    expect(computeAuditPathSides(1, 3)).toEqual(['left', 'right']);
    expect(computeAuditPathSides(2, 3)).toEqual(['left']);
  });
});
