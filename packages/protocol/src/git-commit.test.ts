import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  computeGitCommitSha1,
  parseGitCommitPayloadHeaders,
  reconstructSignedGitCommit,
  verifyGitCommitSha1Binding,
} from './git-commit.js';

const CONFORMANCE_DIR = resolve(import.meta.dirname, '../../../fixtures/conformance');

interface GitHubGitCommitFixture {
  readonly sha: string;
  readonly verification: {
    readonly verified: boolean;
    readonly payload: string;
    readonly signature: string;
  };
}

describe('Git commit object reconstruction and SHA-1 binding (v0.2 D2)', () => {
  const realCommitFixtures = [
    'receipts/github-commit-pr667-rsa4096.json',
    'receipts/github-commit-pr671-rsa4096.json',
    'receipts/github-commit-pr220-rsa4096.json',
    'receipts/github-commit-cli-legacy-rsa2048.json',
  ] as const;

  for (const relPath of realCommitFixtures) {
    it(`reconstructs and verifies exact SHA-1 binding for real GitHub web-flow commit (${relPath})`, () => {
      const fixture = JSON.parse(
        readFileSync(resolve(CONFORMANCE_DIR, relPath), 'utf8'),
      ) as GitHubGitCommitFixture;

      const result = verifyGitCommitSha1Binding({
        payload: fixture.verification.payload,
        signature: fixture.verification.signature,
        expectedCommitSha: fixture.sha,
      });

      expect(result.valid).toBe(true);
      expect(result.reason).toBeNull();
      expect(result.computedSha1).toBe(fixture.sha);
      expect(result.headers?.treeSha).toMatch(/^[0-9a-f]{40}$/);
      expect(result.headers?.committerLine).toContain('GitHub <noreply@github.com>');
      expect(result.headers?.committerTimestampSec).toBeGreaterThan(1_500_000_000);
    });
  }

  it('supports commits with extra headers after committer (after_committer placement) and no trailing signature newline', () => {
    const payload = [
      `tree ${'a'.repeat(40)}`,
      `parent ${'b'.repeat(40)}`,
      'author Alice <alice@example.com> 1700000000 +0000',
      'committer GitHub <noreply@github.com> 1700000000 +0000',
      'encoding ISO-8859-1',
      '',
      'Merge pull request #1',
    ].join('\n');

    const signature = [
      '-----BEGIN PGP SIGNATURE-----',
      '',
      'iQIzBAABCAAdFiEEtest',
      '-----END PGP SIGNATURE-----',
    ].join('\n');

    const reconstructed = reconstructSignedGitCommit(payload, signature, 'after_committer');
    const sha = computeGitCommitSha1(reconstructed);

    const verified = verifyGitCommitSha1Binding({
      payload,
      signature,
      expectedCommitSha: sha,
    });
    expect(verified.valid).toBe(true);
    expect(verified.computedSha1).toBe(sha);
    expect(verified.reconstructedCommit).toBe(reconstructed);
  });

  it('rejects tampered payload/signature, pre-existing gpgsig header, missing fields, CRLF, and bad SHA format', () => {
    const fixture = JSON.parse(
      readFileSync(resolve(CONFORMANCE_DIR, 'receipts/github-commit-pr667-rsa4096.json'), 'utf8'),
    ) as GitHubGitCommitFixture;

    // Tampered commit message -> SHA-1 mismatch
    expect(
      verifyGitCommitSha1Binding({
        payload: `${fixture.verification.payload}tampered`,
        signature: fixture.verification.signature,
        expectedCommitSha: fixture.sha,
      }),
    ).toMatchObject({ valid: false, reason: 'commit_sha_mismatch' });

    // Tampered signature body (still valid armor framing) -> SHA-1 mismatch
    const bodyIdx = fixture.verification.signature.indexOf('\n\n') + 2;
    const flippedChar = fixture.verification.signature[bodyIdx] === 'A' ? 'B' : 'A';
    const tamperedSig =
      fixture.verification.signature.slice(0, bodyIdx) +
      flippedChar +
      fixture.verification.signature.slice(bodyIdx + 1);
    expect(
      verifyGitCommitSha1Binding({
        payload: fixture.verification.payload,
        signature: tamperedSig,
        expectedCommitSha: fixture.sha,
      }),
    ).toMatchObject({ valid: false, reason: 'commit_sha_mismatch' });

    // Payload already containing gpgsig header -> rejected
    const injectedPayload = fixture.verification.payload.replace(
      '\n\n',
      '\ngpgsig -----BEGIN PGP SIGNATURE-----\n -----END PGP SIGNATURE-----\n\n',
    );
    expect(() => parseGitCommitPayloadHeaders(injectedPayload)).toThrow(/gpgsig/);
    expect(
      verifyGitCommitSha1Binding({
        payload: injectedPayload,
        signature: fixture.verification.signature,
        expectedCommitSha: fixture.sha,
      }).valid,
    ).toBe(false);

    // Invalid expectedCommitSha (uppercase / short)
    expect(
      verifyGitCommitSha1Binding({
        payload: fixture.verification.payload,
        signature: fixture.verification.signature,
        expectedCommitSha: fixture.sha.toUpperCase(),
      }),
    ).toMatchObject({ valid: false, reason: 'invalid_expected_commit_sha' });

    // Missing separator / missing headers / CRLF or NUL / gpgsig-sha256 / malformed PGP framing / Date overflow
    expect(() => parseGitCommitPayloadHeaders('tree ' + 'a'.repeat(40))).toThrow(/separator/);
    expect(() => parseGitCommitPayloadHeaders('author a 1 +0000\ncommitter c 1 +0000\n\nmsg')).toThrow(
      /tree/,
    );
    expect(() =>
      parseGitCommitPayloadHeaders(
        `tree ${'a'.repeat(40)}\nauthor a 1 +0000\ncommitter c 1 +0000\ngpgsig\n\nmsg`,
      ),
    ).toThrow(/gpgsig/);
    expect(() =>
      parseGitCommitPayloadHeaders(
        `tree ${'a'.repeat(40)}\nauthor a 1 +0000\ncommitter c 1 +0000\ngpgsig-sha256 abc\n\nmsg`,
      ),
    ).toThrow(/gpgsig/);
    expect(() =>
      parseGitCommitPayloadHeaders(
        `tree ${'a'.repeat(40)}\r\nauthor a 1 +0000\ncommitter c 1 +0000\n\nmsg`,
      ),
    ).toThrow(/CR or NUL/);
    expect(() =>
      parseGitCommitPayloadHeaders(
        `tree ${'a'.repeat(40)}\nauthor a 1 +0000\ncommitter c 1 +0000\0\n\nmsg`,
      ),
    ).toThrow(/CR or NUL/);
    expect(() =>
      parseGitCommitPayloadHeaders(
        `tree ${'a'.repeat(40)}\nauthor a 1 +0000\ncommitter c 9999999999999 +0000\n\nmsg`,
      ),
    ).toThrow(/overflows ISO-8601/);
    expect(() =>
      reconstructSignedGitCommit(
        fixture.verification.payload,
        fixture.verification.signature.replaceAll('\n', '\r\n'),
      ),
    ).toThrow(/CR or NUL/);
    expect(() =>
      reconstructSignedGitCommit(
        fixture.verification.payload,
        `${fixture.verification.signature}\0`,
      ),
    ).toThrow(/CR or NUL/);
    expect(() =>
      reconstructSignedGitCommit(
        fixture.verification.payload,
        '-----BEGIN PGP SIGNATURE-----JUNK\nbody\n-----END PGP SIGNATURE-----\n',
      ),
    ).toThrow(/exact ASCII-armored PGP SIGNATURE header/);
    expect(() =>
      reconstructSignedGitCommit(
        fixture.verification.payload,
        '-----BEGIN PGP SIGNATURE-----\nbody\n-----END PGP SIGNATURE-----\ntrailing-junk',
      ),
    ).toThrow(/exact ASCII-armored PGP SIGNATURE footer/);
    expect(() =>
      reconstructSignedGitCommit(fixture.verification.payload, 'not a pgp signature'),
    ).toThrow(/PGP SIGNATURE/);
  });
});
