import * as openpgp from 'openpgp';

import {
  DEFAULT_ALGORITHM_POLICY,
  evaluateSignatureAlgorithm,
  evaluateWebFlowKeyValidity,
  GITHUB_WEB_FLOW_KEYRING,
  OriginReceiptFileSchema,
  verifyGitCommitSha1Binding,
  type AlgorithmPolicy,
  type VerificationReport,
  type WebFlowPublicKeyEntry,
} from '@gitreceipt/protocol';

export type OriginReceiptDimension = VerificationReport['dimensions']['originReceipt'];

export interface VerifyOriginReceiptParams {
  /** Raw or parsed `OriginReceiptFile` for `recordId`, or `null`/`undefined` if absent. */
  readonly receipt: unknown;
  /** Expected `recordId` of the PR record being verified. */
  readonly recordId: string;
  /** Expected `statement.predicate.pullRequest.mergeCommitSha` (`null` if PR has no merge commit). */
  readonly expectedMergeCommitSha: string | null;
  /** Independent verifier algorithm policy (evaluates `rsa-4096-pgp` / `rsa-2048-pgp`). */
  readonly policy?: AlgorithmPolicy;
  /** Optional online-confirmed Bitcoin block height for signature algorithm sunset checks. */
  readonly bitcoinBlockHeight?: number | null;
  /** Whether `bitcoinBlockHeight` is online-confirmed (`status === 'confirmed'`). */
  readonly anchorConfirmed?: boolean;
}

export interface OriginReceiptVerificationResult {
  readonly dimension: OriginReceiptDimension;
  readonly warnings: readonly string[];
}

const REJECTED_PGP_HASH_ALGORITHMS = new Set<number>([
  openpgp.enums.hash.md5,
  openpgp.enums.hash.sha1,
  openpgp.enums.hash.ripemd,
]);

const ALLOWED_PGP_HASH_ALGORITHMS = new Set<number>([
  openpgp.enums.hash.sha224,
  openpgp.enums.hash.sha256,
  openpgp.enums.hash.sha384,
  openpgp.enums.hash.sha512,
  openpgp.enums.hash.sha3_256,
  openpgp.enums.hash.sha3_512,
]);

interface ParsedWebFlowKey {
  readonly entry: WebFlowPublicKeyEntry;
  readonly key: openpgp.Key;
  readonly keyIdHex: string;
  readonly fingerprint: string;
}

let cachedWebFlowKeysPromise: Promise<readonly ParsedWebFlowKey[]> | null = null;

async function loadWebFlowKeys(): Promise<readonly ParsedWebFlowKey[]> {
  if (cachedWebFlowKeysPromise === null) {
    cachedWebFlowKeysPromise = Promise.all(
      GITHUB_WEB_FLOW_KEYRING.map(async (entry) => {
        const key = await openpgp.readKey({ armoredKey: entry.armoredPublicKey });
        const fingerprint = key.getFingerprint().toUpperCase();
        if (fingerprint !== entry.fingerprint) {
          throw new Error(
            `Bundled web-flow key fingerprint mismatch: expected ${entry.fingerprint}, got ${fingerprint}`,
          );
        }
        return {
          entry,
          key,
          keyIdHex: key.getKeyID().toHex().toUpperCase(),
          fingerprint,
        };
      }),
    );
  }
  return cachedWebFlowKeysPromise;
}

function makeAbsentReceiptResult(): OriginReceiptVerificationResult {
  return {
    dimension: {
      status: 'absent',
      type: 'none',
    },
    warnings: [],
  };
}

function makeInvalidReceiptResult(params: {
  readonly reason: string;
  readonly keyFingerprint?: string | null;
  readonly commitSha?: string | null;
}): OriginReceiptVerificationResult {
  return {
    dimension: {
      status: 'invalid',
      type: 'github-web-flow-gpg',
      keyFingerprint: params.keyFingerprint ?? null,
      commitSha: params.commitSha ?? null,
      reason: params.reason,
    },
    warnings: ['ORIGIN_RECEIPT_INVALID'],
  };
}

/**
 * Verify a GitHub `web-flow` OpenPGP origin receipt (`ledger/receipts/<recordId>.json`):
 * 1. If absent (`null`/`undefined`), returns `status: 'absent'` (never downgrades grade).
 * 2. Strictly validates `OriginReceiptFileSchema`, `recordId`, and `commitSha === mergeCommitSha`.
 * 3. Reconstructs the raw Git commit object with `gpgsig` header insertion and verifies
 *    `SHA-1("commit <len>\0" || rawCommit) === mergeCommitSha`.
 * 4. Verifies the detached OpenPGP signature over `UTF8(payload)` using `openpgp` v6 against
 *    the bundled `GITHUB_WEB_FLOW_KEYRING` (RSA-4096 current + RSA-2048 legacy).
 * 5. Enforces key creation & expiry windows against BOTH the cryptographically signed PGP
 *    signature creation timestamp AND the signed Git committer timestamp (legacy RSA-2048
 *    key is strictly rejected at/after `2024-01-16T20:00:00.000Z`).
 * 6. Evaluates the key algorithm (`rsa-4096-pgp` / `rsa-2048-pgp`) against `policy`.
 */
export async function verifyOriginReceipt(
  params: VerifyOriginReceiptParams,
): Promise<OriginReceiptVerificationResult> {
  if (params.receipt === null || params.receipt === undefined) {
    return makeAbsentReceiptResult();
  }

  const parsedReceipt = OriginReceiptFileSchema.safeParse(params.receipt);
  if (!parsedReceipt.success) {
    return makeInvalidReceiptResult({ reason: 'invalid_receipt_schema' });
  }

  const receipt = parsedReceipt.data;
  if (receipt.recordId !== params.recordId) {
    return makeInvalidReceiptResult({
      reason: 'record_id_mismatch',
      commitSha: receipt.commitSha,
    });
  }

  if (params.expectedMergeCommitSha === null) {
    return makeInvalidReceiptResult({
      reason: 'merge_commit_sha_missing',
      commitSha: receipt.commitSha,
    });
  }

  if (receipt.commitSha !== params.expectedMergeCommitSha) {
    return makeInvalidReceiptResult({
      reason: 'commit_sha_mismatch',
      commitSha: receipt.commitSha,
    });
  }

  // Step 1: Git commit SHA-1 object binding
  const binding = verifyGitCommitSha1Binding({
    payload: receipt.payload,
    signature: receipt.signature,
    expectedCommitSha: params.expectedMergeCommitSha,
  });
  if (!binding.valid || binding.headers === null) {
    return makeInvalidReceiptResult({
      reason: binding.reason ?? 'commit_sha_binding_failed',
      commitSha: receipt.commitSha,
    });
  }

  // Step 2: Parse detached OpenPGP signature strictly
  let signatureObj: openpgp.Signature;
  try {
    signatureObj = await openpgp.readSignature({ armoredSignature: receipt.signature });
  } catch {
    return makeInvalidReceiptResult({
      reason: 'invalid_pgp_signature',
      commitSha: receipt.commitSha,
    });
  }

  if (signatureObj.packets.length !== 1) {
    return makeInvalidReceiptResult({
      reason: 'unexpected_signature_packet_count',
      commitSha: receipt.commitSha,
    });
  }

  const sigPacket = signatureObj.packets[0];
  const sigType = sigPacket?.signatureType;
  if (sigType !== openpgp.enums.signature.binary) {
    return makeInvalidReceiptResult({
      reason: 'non_binary_pgp_signature',
      commitSha: receipt.commitSha,
    });
  }

  const hashAlgo = sigPacket?.hashAlgorithm;
  if (
    typeof hashAlgo !== 'number' ||
    REJECTED_PGP_HASH_ALGORITHMS.has(hashAlgo) ||
    !ALLOWED_PGP_HASH_ALGORITHMS.has(hashAlgo)
  ) {
    return makeInvalidReceiptResult({
      reason: 'weak_pgp_hash_algorithm',
      commitSha: receipt.commitSha,
    });
  }

  const sigCreated = sigPacket?.created;
  if (!(sigCreated instanceof Date) || Number.isNaN(sigCreated.getTime())) {
    return makeInvalidReceiptResult({
      reason: 'missing_signature_timestamp',
      commitSha: receipt.commitSha,
    });
  }

  const sigKeyIds = signatureObj.getSigningKeyIDs();
  if (sigKeyIds.length !== 1 || sigKeyIds[0] === undefined) {
    return makeInvalidReceiptResult({
      reason: 'unexpected_signing_key_count',
      commitSha: receipt.commitSha,
    });
  }
  const signingKeyIdHex = sigKeyIds[0].toHex().toUpperCase();

  // Step 3: Match exact bundled GitHub web-flow key
  const keyring = await loadWebFlowKeys();
  const matched = keyring.filter((k) => k.keyIdHex === signingKeyIdHex);
  if (matched.length !== 1 || matched[0] === undefined) {
    return makeInvalidReceiptResult({
      reason: 'unknown_web_flow_key',
      commitSha: receipt.commitSha,
    });
  }
  const matchedKey = matched[0];

  // If the signature packet includes an explicit v4 issuer fingerprint subpacket, enforce exact match.
  const issuerFpBytes = (sigPacket as { readonly issuerFingerprint?: Uint8Array | null })
    .issuerFingerprint;
  if (issuerFpBytes !== undefined && issuerFpBytes !== null && issuerFpBytes.byteLength > 0) {
    const issuerFpHex = Buffer.from(issuerFpBytes).toString('hex').toUpperCase();
    if (issuerFpHex !== matchedKey.fingerprint) {
      return makeInvalidReceiptResult({
        reason: 'issuer_fingerprint_mismatch',
        keyFingerprint: issuerFpHex,
        commitSha: receipt.commitSha,
      });
    }
  }

  // Step 4: Enforce key validity window against BOTH signature timestamp AND Git committer timestamp
  const sigCreatedIso = sigCreated.toISOString();
  const sigTimeValidity = evaluateWebFlowKeyValidity({
    fingerprint: matchedKey.fingerprint,
    signedAtIso: sigCreatedIso,
  });
  if (!sigTimeValidity.valid) {
    return makeInvalidReceiptResult({
      reason: sigTimeValidity.reason,
      keyFingerprint: matchedKey.fingerprint,
      commitSha: receipt.commitSha,
    });
  }

  const committerTimeValidity = evaluateWebFlowKeyValidity({
    fingerprint: matchedKey.fingerprint,
    signedAtIso: binding.headers.committerTimestampIso,
  });
  if (!committerTimeValidity.valid) {
    return makeInvalidReceiptResult({
      reason: `committer_${committerTimeValidity.reason}`,
      keyFingerprint: matchedKey.fingerprint,
      commitSha: receipt.commitSha,
    });
  }

  // Step 5: Cryptographic OpenPGP verification over exact UTF-8 payload bytes at signing time
  try {
    const message = await openpgp.createMessage({
      binary: new TextEncoder().encode(receipt.payload),
    });
    const verifyResult = await openpgp.verify({
      message,
      signature: signatureObj,
      verificationKeys: matchedKey.key,
      date: sigCreated,
      config: {
        rejectHashAlgorithms: REJECTED_PGP_HASH_ALGORITHMS,
      },
    });

    if (verifyResult.signatures.length !== 1 || verifyResult.signatures[0] === undefined) {
      return makeInvalidReceiptResult({
        reason: 'pgp_verification_failed',
        keyFingerprint: matchedKey.fingerprint,
        commitSha: receipt.commitSha,
      });
    }

    await verifyResult.signatures[0].verified;
  } catch {
    return makeInvalidReceiptResult({
      reason: 'pgp_verification_failed',
      keyFingerprint: matchedKey.fingerprint,
      commitSha: receipt.commitSha,
    });
  }

  // Step 6: Evaluate OpenPGP algorithm against independent verifier policy
  const policy = params.policy ?? DEFAULT_ALGORITHM_POLICY;
  const anchorConfirmed = params.anchorConfirmed === true;
  const algoStatus = evaluateSignatureAlgorithm({
    policy,
    algorithm: matchedKey.entry.algorithm,
    bitcoinBlockHeight: anchorConfirmed ? (params.bitcoinBlockHeight ?? null) : null,
    anchorConfirmed,
  });
  if (algoStatus === 'fail' || algoStatus === 'rejected_deprecated_algo') {
    return makeInvalidReceiptResult({
      reason: `algorithm_${algoStatus}:${matchedKey.entry.algorithm}`,
      keyFingerprint: matchedKey.fingerprint,
      commitSha: receipt.commitSha,
    });
  }

  return {
    dimension: {
      status: 'verified',
      type: 'github-web-flow-gpg',
      keyFingerprint: matchedKey.fingerprint,
      commitSha: receipt.commitSha,
    },
    warnings: [],
  };
}
