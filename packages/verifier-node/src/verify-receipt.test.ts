import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as openpgp from 'openpgp';
import { describe, expect, it } from 'vitest';

import {
  computeGitCommitSha1,
  DEFAULT_ALGORITHM_POLICY,
  GITHUB_WEB_FLOW_CURRENT_FINGERPRINT,
  GITHUB_WEB_FLOW_LEGACY_FINGERPRINT,
  reconstructSignedGitCommit,
  SCHEMA_URIS,
  type AlgorithmPolicy,
  type OriginReceiptFile,
} from '@gitreceipt/protocol';

import { verifyOriginReceipt } from './verify-receipt.js';

const srcDir = dirname(fileURLToPath(import.meta.url));
const receiptsDir = resolve(srcDir, '..', '..', '..', 'fixtures', 'conformance', 'receipts');

interface RawGitHubCommitFixture {
  readonly sha: string;
  readonly verification: {
    readonly verified: boolean;
    readonly payload: string | null;
    readonly signature: string | null;
  };
}

function loadCommitReceipt(filename: string, recordId: string): OriginReceiptFile {
  const raw: RawGitHubCommitFixture = JSON.parse(
    readFileSync(resolve(receiptsDir, filename), 'utf8'),
  );
  if (raw.verification.payload === null || raw.verification.signature === null) {
    throw new Error(`Fixture ${filename} is unsigned`);
  }
  return {
    schema: SCHEMA_URIS.originReceipt,
    recordId,
    commitSha: raw.sha,
    payload: raw.verification.payload,
    signature: raw.verification.signature,
  };
}

describe('verifyOriginReceipt (GitHub web-flow OpenPGP + Git SHA-1 commit binding)', () => {
  it('returns absent (non-invalidating) when receipt is null or undefined', async () => {
    const res = await verifyOriginReceipt({
      receipt: null,
      recordId: 'PR_001',
      expectedMergeCommitSha: 'a'.repeat(40),
    });
    expect(res.warnings).toEqual([]);
    expect(res.dimension).toEqual({
      status: 'absent',
      type: 'none',
    });
  });

  it('verifies all 3 real RSA-4096 current web-flow commits from fixtures/conformance/receipts', async () => {
    const cases = [
      ['github-commit-pr667-rsa4096.json', 'PR_kwDOKMOiQ88AAAABX2a_DA'],
      ['github-commit-pr671-rsa4096.json', 'PR_kwDOKMOiQ88AAAABX8KnIg'],
      ['github-commit-pr220-rsa4096.json', 'PR_kwDOQF1KNc8AAAABX9HIgg'],
    ] as const;

    for (const [filename, recordId] of cases) {
      const receipt = loadCommitReceipt(filename, recordId);
      const res = await verifyOriginReceipt({
        receipt,
        recordId,
        expectedMergeCommitSha: receipt.commitSha,
      });
      expect(res.warnings).toEqual([]);
      expect(res.dimension).toEqual({
        status: 'verified',
        type: 'github-web-flow-gpg',
        keyFingerprint: GITHUB_WEB_FLOW_CURRENT_FINGERPRINT,
        commitSha: receipt.commitSha,
      });
    }
  });

  it('verifies real pre-2024-01-16 legacy RSA-2048 web-flow commit (cli/cli)', async () => {
    const receipt = loadCommitReceipt('github-commit-cli-legacy-rsa2048.json', 'PR_LEGACY');
    const res = await verifyOriginReceipt({
      receipt,
      recordId: 'PR_LEGACY',
      expectedMergeCommitSha: receipt.commitSha,
    });
    expect(res.warnings).toEqual([]);
    expect(res.dimension).toEqual({
      status: 'verified',
      type: 'github-web-flow-gpg',
      keyFingerprint: GITHUB_WEB_FLOW_LEGACY_FINGERPRINT,
      commitSha: receipt.commitSha,
    });
  });

  it('rejects tampered payload, mismatched commitSha/recordId, and receipt when mergeCommitSha is null', async () => {
    const valid = loadCommitReceipt('github-commit-pr667-rsa4096.json', 'PR_667');

    // 1. Tampered payload
    const tamperedPayload = await verifyOriginReceipt({
      receipt: { ...valid, payload: `${valid.payload} ` },
      recordId: 'PR_667',
      expectedMergeCommitSha: valid.commitSha,
    });
    expect(tamperedPayload.dimension.status).toBe('invalid');
    expect(tamperedPayload.warnings).toEqual(['ORIGIN_RECEIPT_INVALID']);

    // 2. recordId mismatch
    const wrongRecord = await verifyOriginReceipt({
      receipt: valid,
      recordId: 'PR_OTHER',
      expectedMergeCommitSha: valid.commitSha,
    });
    expect(wrongRecord.dimension.status).toBe('invalid');
    expect(wrongRecord.dimension.reason).toBe('record_id_mismatch');

    // 3. commitSha mismatch
    const wrongCommit = await verifyOriginReceipt({
      receipt: valid,
      recordId: 'PR_667',
      expectedMergeCommitSha: '0'.repeat(40),
    });
    expect(wrongCommit.dimension.status).toBe('invalid');
    expect(wrongCommit.dimension.reason).toBe('commit_sha_mismatch');

    // 4. PR has mergeCommitSha === null
    const nullMerge = await verifyOriginReceipt({
      receipt: valid,
      recordId: 'PR_667',
      expectedMergeCommitSha: null,
    });
    expect(nullMerge.dimension.status).toBe('invalid');
    expect(nullMerge.dimension.reason).toBe('merge_commit_sha_missing');
  });

  it('rejects a commit genuinely signed by a non-web-flow attacker PGP key even when SHA-1 binds', async () => {
    const { privateKey: armoredPriv } = await openpgp.generateKey({
      type: 'rsa',
      rsaBits: 2048,
      userIDs: [{ name: 'Attacker', email: 'attacker@example.com' }],
    });
    const privateKey = await openpgp.readPrivateKey({ armoredKey: armoredPriv });

    const payload = [
      `tree ${'a'.repeat(40)}`,
      `parent ${'b'.repeat(40)}`,
      'author Attacker <attacker@example.com> 1766000000 +0000',
      'committer GitHub <noreply@github.com> 1766000000 +0000',
      '',
      'Forged PR merge commit\n',
    ].join('\n');

    const msg = await openpgp.createMessage({ binary: new TextEncoder().encode(payload) });
    const sig = String(
      await openpgp.sign({
        message: msg,
        signingKeys: privateKey,
        detached: true,
      }),
    ).replace(/\r\n/g, '\n');

    const rawCommit = reconstructSignedGitCommit(payload, sig);
    const commitSha = computeGitCommitSha1(rawCommit);

    const res = await verifyOriginReceipt({
      receipt: {
        schema: SCHEMA_URIS.originReceipt,
        recordId: 'PR_ATTACK',
        commitSha,
        payload,
        signature: sig,
      },
      recordId: 'PR_ATTACK',
      expectedMergeCommitSha: commitSha,
    });

    expect(res.dimension.status).toBe('invalid');
    expect(res.dimension.reason).toBe('unknown_web_flow_key');
    expect(res.warnings).toEqual(['ORIGIN_RECEIPT_INVALID']);
  });

  it('rejects canonical-text OpenPGP signatures (0x01) and weak hash algorithms (SHA-1)', async () => {
    const { privateKey: armoredPriv } = await openpgp.generateKey({
      type: 'rsa',
      rsaBits: 2048,
      userIDs: [{ name: 'Test', email: 'test@example.com' }],
    });
    const privateKey = await openpgp.readPrivateKey({ armoredKey: armoredPriv });

    const payload = [
      `tree ${'c'.repeat(40)}`,
      `parent ${'d'.repeat(40)}`,
      'author Test <test@example.com> 1766000000 +0000',
      'committer GitHub <noreply@github.com> 1766000000 +0000',
      '',
      'Test commit\n',
    ].join('\n');

    // 1. Canonical text signature (signatureType === 0x01)
    const textMsg = await openpgp.createMessage({ text: payload });
    const textSig = String(
      await openpgp.sign({
        message: textMsg,
        signingKeys: privateKey,
        detached: true,
      }),
    ).replace(/\r\n/g, '\n');
    const textCommitSha = computeGitCommitSha1(reconstructSignedGitCommit(payload, textSig));
    const textRes = await verifyOriginReceipt({
      receipt: {
        schema: SCHEMA_URIS.originReceipt,
        recordId: 'PR_TEXT_SIG',
        commitSha: textCommitSha,
        payload,
        signature: textSig,
      },
      recordId: 'PR_TEXT_SIG',
      expectedMergeCommitSha: textCommitSha,
    });
    expect(textRes.dimension.status).toBe('invalid');
    expect(textRes.dimension.reason).toBe('non_binary_pgp_signature');
    expect(textRes.warnings).toEqual(['ORIGIN_RECEIPT_INVALID']);

    // 2. Weak SHA-1 hash signature (binary type 0x00, hashAlgorithm = SHA-1 on real v4 signature packet)
    const realValid = loadCommitReceipt('github-commit-pr667-rsa4096.json', 'PR_SHA1_SIG');
    const parsedRealSig = await openpgp.readSignature({ armoredSignature: realValid.signature });
    const rawSigBytes = new Uint8Array(parsedRealSig.write());
    // Packet tag 2 + length header -> locate v4 signature body [0x04, 0x00, 0x01, 0x08] and change hashAlgo 0x08 -> 0x02 (SHA-1)
    const v4HeaderOffset = rawSigBytes.findIndex(
      (_, i) =>
        rawSigBytes[i] === 0x04 &&
        rawSigBytes[i + 1] === 0x00 &&
        rawSigBytes[i + 2] === 0x01 &&
        rawSigBytes[i + 3] === 0x08,
    );
    expect(v4HeaderOffset).toBeGreaterThanOrEqual(0);
    rawSigBytes[v4HeaderOffset + 3] = openpgp.enums.hash.sha1;
    const mutatedSig = await openpgp.readSignature({ binarySignature: rawSigBytes });
    const sha1Sig = mutatedSig.armor().replace(/\r\n/g, '\n');
    const sha1CommitSha = computeGitCommitSha1(
      reconstructSignedGitCommit(realValid.payload, sha1Sig),
    );
    const sha1Res = await verifyOriginReceipt({
      receipt: {
        schema: SCHEMA_URIS.originReceipt,
        recordId: 'PR_SHA1_SIG',
        commitSha: sha1CommitSha,
        payload: realValid.payload,
        signature: sha1Sig,
      },
      recordId: 'PR_SHA1_SIG',
      expectedMergeCommitSha: sha1CommitSha,
    });
    expect(sha1Res.dimension.status).toBe('invalid');
    expect(sha1Res.dimension.reason).toBe('weak_pgp_hash_algorithm');
    expect(sha1Res.warnings).toEqual(['ORIGIN_RECEIPT_INVALID']);
  });

  it('respects algorithm policy revocation/sunset on rsa-2048-pgp receipts', async () => {
    const legacy = loadCommitReceipt('github-commit-cli-legacy-rsa2048.json', 'PR_LEGACY');
    const revokedPolicy: AlgorithmPolicy = {
      ...DEFAULT_ALGORITHM_POLICY,
      signatures: {
        ...DEFAULT_ALGORITHM_POLICY.signatures,
        'rsa-2048-pgp': { status: 'revoked' },
      },
    };

    const res = await verifyOriginReceipt({
      receipt: legacy,
      recordId: 'PR_LEGACY',
      expectedMergeCommitSha: legacy.commitSha,
      policy: revokedPolicy,
    });
    expect(res.dimension.status).toBe('invalid');
    expect(res.dimension.reason).toContain('algorithm_rejected_deprecated_algo');
    expect(res.warnings).toEqual(['ORIGIN_RECEIPT_INVALID']);
  });
});
