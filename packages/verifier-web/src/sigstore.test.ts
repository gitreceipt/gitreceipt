import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { base64ToBytes, bytesToBase64, sha256Hex } from './bytes.js';
import { decodeDerUtf8String, encodeDerUtf8String, FULCIO_OID } from './oidc.js';
import { defaultVerifySigstoreBundleWeb } from './sigstore/bundle.js';
import { ecdsaDerToP1363, isValidEd25519Point } from './sigstore/webcrypto.js';
import { loadBundledTrustedRoot, parseTrustedRootJson } from './trust-root.js';
import { verifyLedgerHeadBundle } from './verify-sigstore.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../..');
const FIXTURES_DIR = join(REPO_ROOT, 'fixtures/conformance');

function readJson<T = Record<string, unknown>>(relPath: string): T {
  return JSON.parse(readFileSync(join(FIXTURES_DIR, relPath), 'utf8')) as T;
}

function flipFirstBase64Byte(b64: string): string {
  const bytes = base64ToBytes(b64);
  const mutated = new Uint8Array(bytes);
  mutated[0] = (mutated[0]! ^ 0xff) & 0xff;
  return bytesToBase64(mutated);
}

function flipLastBase64Byte(b64: string): string {
  const bytes = base64ToBytes(b64);
  const mutated = new Uint8Array(bytes);
  const last = mutated.length - 1;
  mutated[last] = (mutated[last]! ^ 0x01) & 0xff;
  return bytesToBase64(mutated);
}

function collectSourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...collectSourceFiles(full));
    } else if (entry.endsWith('.ts') && !entry.endsWith('.test.ts')) {
      out.push(full);
    }
  }
  return out;
}

describe('browser safety & bundled trusted root', () => {
  it('contains zero Node built-ins, Buffer, or process references in production source', () => {
    const srcDir = resolve(import.meta.dirname);
    const files = collectSourceFiles(srcDir);
    expect(files.length).toBeGreaterThanOrEqual(8);

    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      expect(content, `${file} imports node: built-in`).not.toMatch(/['"]node:/);
      expect(content, `${file} references Buffer`).not.toMatch(/\bBuffer\b/);
      expect(content, `${file} references process.`).not.toMatch(/\bprocess\./);
    }
  });

  it('matches verifier-node trusted_root.20261218.json byte-for-byte', () => {
    const diskJson = readFileSync(
      join(REPO_ROOT, 'packages/verifier-node/trust-roots/sigstore/trusted_root.20261218.json'),
      'utf8',
    );
    const bundled = loadBundledTrustedRoot();
    expect(bundled.meta.sha256).toBe(sha256Hex(diskJson));
    expect(bundled.meta.trustedRootDate).toBe('2026-12-18');
    expect(bundled.meta.tufRootVersion).toBe('16');
  });
});

describe('Sigstore v0.3 WebCrypto verification (Rekor v1 + v2 + TSA + Fulcio)', () => {
  it('verifies real live Rekor v1 (dsse:0.0.1 SET + inclusion proof) + RFC 3161 TSA bundle', async () => {
    const headEnv = readJson<{ bundle: Record<string, unknown> }>(
      'sigstore/rekor-v1-tsa-head-envelope.json',
    );
    const res = await defaultVerifySigstoreBundleWeb({
      rawBundle: headEnv.bundle,
      trustedRoot: loadBundledTrustedRoot(),
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.algorithms).toEqual(['ecdsa-p256-sha256']);
    expect(res.time.trustedTimeSource).toBe('rekor-v1-integrated-time');
    expect(res.time.rekorLogIndex).toBe('4466926828');
    expect(res.time.allVerifiedTimestamps.length).toBe(2);
    expect(res.oidc.issuer).toBe('https://token.actions.githubusercontent.com');
    expect(res.oidc.runnerEnvironment).toBe('github-hosted');
    expect(res.oidc.sourceRepositoryOwnerId).toBe('74997410');
  });

  it('verifies real Rekor v2 (hashedrekord:0.0.2 Ed25519 checkpoint + inclusion proof) + RFC 3161 TSA bundle', async () => {
    const bundle = readJson<Record<string, unknown>>(
      'sigstore/rekor-v2-dsse-conformance/bundle.sigstore.json',
    );
    const rootJson = readFileSync(
      join(FIXTURES_DIR, 'sigstore/rekor-v2-dsse-conformance/trusted_root.json'),
      'utf8',
    );
    const trustedRoot = parseTrustedRootJson(rootJson);

    const res = await defaultVerifySigstoreBundleWeb({ rawBundle: bundle, trustedRoot });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.algorithms).toEqual(['ecdsa-p256-sha256']);
    expect(res.time.trustedTimeSource).toBe('rfc3161-tsa');
    expect(res.time.trustedTime).toBe('2026-05-13T19:23:33.000Z');
    expect(res.time.rekorIntegratedTime).toBeNull();
    expect(res.time.rekorLogIndex).toBe('4026478');
    expect(res.oidc.issuer).toBe('https://token.actions.githubusercontent.com');
    expect(res.oidc.runnerEnvironment).toBe('github-hosted');
  });

  it('rejects Rekor v2 staging bundle when verified against public-good trusted root', async () => {
    const bundle = readJson<Record<string, unknown>>(
      'sigstore/rekor-v2-dsse-conformance/bundle.sigstore.json',
    );
    const res = await defaultVerifySigstoreBundleWeb({
      rawBundle: bundle,
      trustedRoot: loadBundledTrustedRoot(),
    });
    expect(res.ok).toBe(false);
  });

  it('rejects tampered DSSE payload, signature, Fulcio cert, Rekor SET/checkpoint/Merkle, and TSA', async () => {
    const baseV1 = readJson<{ bundle: Record<string, unknown> }>(
      'sigstore/rekor-v1-tsa-head-envelope.json',
    ).bundle;
    const trustedRoot = loadBundledTrustedRoot();

    // 1. Tampered DSSE payload
    const badPayload = structuredClone(baseV1) as any;
    badPayload.dsseEnvelope.payload = flipFirstBase64Byte(badPayload.dsseEnvelope.payload);
    expect((await defaultVerifySigstoreBundleWeb({ rawBundle: badPayload, trustedRoot })).ok).toBe(
      false,
    );

    // 2. Tampered DSSE signature
    const badSig = structuredClone(baseV1) as any;
    badSig.dsseEnvelope.signatures[0].sig = flipLastBase64Byte(
      badSig.dsseEnvelope.signatures[0].sig,
    );
    expect((await defaultVerifySigstoreBundleWeb({ rawBundle: badSig, trustedRoot })).ok).toBe(
      false,
    );

    // 3. Tampered Fulcio leaf certificate
    const badCert = structuredClone(baseV1) as any;
    badCert.verificationMaterial.certificate.rawBytes = flipLastBase64Byte(
      badCert.verificationMaterial.certificate.rawBytes,
    );
    expect((await defaultVerifySigstoreBundleWeb({ rawBundle: badCert, trustedRoot })).ok).toBe(
      false,
    );

    // 4. Tampered Rekor v1 SET signature
    const badSet = structuredClone(baseV1) as any;
    badSet.verificationMaterial.tlogEntries[0].inclusionPromise.signedEntryTimestamp =
      flipLastBase64Byte(
        badSet.verificationMaterial.tlogEntries[0].inclusionPromise.signedEntryTimestamp,
      );
    expect((await defaultVerifySigstoreBundleWeb({ rawBundle: badSet, trustedRoot })).ok).toBe(
      false,
    );

    // 5. Tampered Rekor v1 Merkle inclusion hash
    const badMerkle = structuredClone(baseV1) as any;
    badMerkle.verificationMaterial.tlogEntries[0].inclusionProof.hashes[0] = flipFirstBase64Byte(
      badMerkle.verificationMaterial.tlogEntries[0].inclusionProof.hashes[0],
    );
    expect((await defaultVerifySigstoreBundleWeb({ rawBundle: badMerkle, trustedRoot })).ok).toBe(
      false,
    );

    // 6. Tampered RFC 3161 TSA timestamp
    const badTsa = structuredClone(baseV1) as any;
    badTsa.verificationMaterial.timestampVerificationData.rfc3161Timestamps[0].signedTimestamp =
      flipLastBase64Byte(
        badTsa.verificationMaterial.timestampVerificationData.rfc3161Timestamps[0].signedTimestamp,
      );
    expect((await defaultVerifySigstoreBundleWeb({ rawBundle: badTsa, trustedRoot })).ok).toBe(
      false,
    );

    // 7. Missing tlogEntries (threshold 1)
    const noTlog = structuredClone(baseV1) as any;
    noTlog.verificationMaterial.tlogEntries = [];
    expect((await defaultVerifySigstoreBundleWeb({ rawBundle: noTlog, trustedRoot })).ok).toBe(
      false,
    );

    // 8. Duplicate tlog entry rejected
    const dupTlog = structuredClone(baseV1) as any;
    dupTlog.verificationMaterial.tlogEntries.push(
      structuredClone(dupTlog.verificationMaterial.tlogEntries[0]),
    );
    expect((await defaultVerifySigstoreBundleWeb({ rawBundle: dupTlog, trustedRoot })).ok).toBe(
      false,
    );

    // 9. Duplicate TSA timestamp rejected
    const dupTsa = structuredClone(baseV1) as any;
    dupTsa.verificationMaterial.timestampVerificationData.rfc3161Timestamps.push(
      structuredClone(dupTsa.verificationMaterial.timestampVerificationData.rfc3161Timestamps[0]),
    );
    expect((await defaultVerifySigstoreBundleWeb({ rawBundle: dupTsa, trustedRoot })).ok).toBe(
      false,
    );

    // 10. Unsupported mediaType
    const badMedia = structuredClone(baseV1) as any;
    badMedia.mediaType = 'application/vnd.dev.sigstore.bundle+json;version=0.2';
    expect((await defaultVerifySigstoreBundleWeb({ rawBundle: badMedia, trustedRoot })).ok).toBe(
      false,
    );

    // 11. Rekor v2 checkpoint signature tampered
    const v2Root = parseTrustedRootJson(
      readFileSync(
        join(FIXTURES_DIR, 'sigstore/rekor-v2-dsse-conformance/trusted_root.json'),
        'utf8',
      ),
    );
    const badV2Ckpt = structuredClone(
      readJson<Record<string, unknown>>('sigstore/rekor-v2-dsse-conformance/bundle.sigstore.json'),
    ) as any;
    badV2Ckpt.verificationMaterial.tlogEntries[0].inclusionProof.checkpoint.envelope =
      badV2Ckpt.verificationMaterial.tlogEntries[0].inclusionProof.checkpoint.envelope.replace(
        '4026479',
        '4026480',
      );
    expect(
      (await defaultVerifySigstoreBundleWeb({ rawBundle: badV2Ckpt, trustedRoot: v2Root })).ok,
    ).toBe(false);
  });

  it('enforces Fulcio V2 OIDC claims, policy allowlist, and Day-2 self-trust', async () => {
    const headEnv = readJson('sigstore/rekor-v1-tsa-head-envelope.json');
    const sandboxPolicy = readJson<any>('sandbox-policy.json');

    // Default policy rejects sandbox workflow ref
    const rejected = await verifyLedgerHeadBundle(headEnv);
    expect(rejected.ok).toBe(false);
    expect(rejected.collectorIntegrity.reason).toBe('untrusted_workflow_ref');

    // Sandbox policy accepts
    const accepted = await verifyLedgerHeadBundle(headEnv, { policy: sandboxPolicy });
    expect(accepted.ok).toBe(true);
    expect(accepted.collectorIntegrity.status).toBe('pass');
    expect(accepted.collectorIntegrity.ownerMatchesContributor).toBe(true);

    // Wrong expectedContributorUserId fails claim #3 (.17)
    const wrongOwner = await verifyLedgerHeadBundle(headEnv, {
      policy: sandboxPolicy,
      expectedContributorUserId: 999999,
    });
    expect(wrongOwner.ok).toBe(false);
    expect(wrongOwner.collectorIntegrity.reason).toBe('owner_id_mismatch');
  });

  it('rejects malformed DER UTF8Strings, ECDSA DER signatures, and Ed25519 small-order points', () => {
    // Valid round-trip
    const encoded = encodeDerUtf8String('github-hosted');
    expect(decodeDerUtf8String(encoded)).toBe('github-hosted');
    expect(FULCIO_OID.runnerEnvironment).toBe('1.3.6.1.4.1.57264.1.11');

    // Non-minimal DER UTF8String length
    expect(() => decodeDerUtf8String(new Uint8Array([0x0c, 0x81, 0x01, 0x41]))).toThrow();
    // Indefinite length
    expect(() => decodeDerUtf8String(new Uint8Array([0x0c, 0x80, 0x41, 0x00, 0x00]))).toThrow();
    // Trailing bytes
    expect(() => decodeDerUtf8String(new Uint8Array([0x0c, 0x01, 0x41, 0x00]))).toThrow();

    // ECDSA DER negative integer / zero / non-minimal rejected
    expect(() =>
      ecdsaDerToP1363(new Uint8Array([0x30, 0x06, 0x02, 0x01, 0x00, 0x02, 0x01, 0x01]), 32),
    ).toThrow();
    expect(() =>
      ecdsaDerToP1363(new Uint8Array([0x30, 0x06, 0x02, 0x01, 0x80, 0x02, 0x01, 0x01]), 32),
    ).toThrow();
    expect(() =>
      ecdsaDerToP1363(new Uint8Array([0x30, 0x07, 0x02, 0x02, 0x00, 0x01, 0x02, 0x01, 0x01]), 32),
    ).toThrow();

    // Ed25519 small-order identity point (y = 1) and non-canonical (all 0xff >= p) rejected
    const identityPoint = new Uint8Array(32);
    identityPoint[0] = 1;
    expect(isValidEd25519Point(identityPoint)).toBe(false);
    expect(isValidEd25519Point(new Uint8Array(32).fill(0xff))).toBe(false);
  });
});
