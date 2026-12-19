import {
  DEFAULT_ALGORITHM_POLICY,
  evaluateSignatureAlgorithm,
  evaluateWebFlowKeyValidity,
  GITHUB_WEB_FLOW_KEYRING,
  OriginReceiptFileSchema,
  verifyGitCommitSha1Binding,
  type AlgorithmPolicy,
  type GitHubPrStatement,
  type VerificationReport,
  type WebFlowPublicKeyEntry,
} from '@gitreceipt/protocol';
import * as openpgp from 'openpgp';

import { bytesToHex, utf8ToBytes } from './bytes.js';

export type OriginReceiptDimension = VerificationReport['dimensions']['originReceipt'];

export interface VerifyOriginReceiptParams {
  /** Raw or parsed `OriginReceiptFile` for `recordId`, or `null`/`undefined` if absent. */
  readonly receipt: unknown;
  /** Expected `recordId` of the PR record being verified. */
  readonly recordId: string;
  /** Expected `statement.predicate.pullRequest.mergeCommitSha` (or pass `statement` instead). */
  readonly expectedMergeCommitSha?: string | null;
  /** Optional statement shortcut (reads `statement.predicate.pullRequest.mergeCommitSha`). */
  readonly statement?: GitHubPrStatement;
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

interface ParsedWebFlowKey {
  readonly entry: WebFlowPublicKeyEntry;
  readonly key: openpgp.Key;
  readonly keyIdHex: string;
  readonly fingerprint: string;
}

const ALLOWED_PGP_HASH_ALGORITHMS = new Set<number>([
  openpgp.enums.hash.sha224,
  openpgp.enums.hash.sha256,
  openpgp.enums.hash.sha384,
  openpgp.enums.hash.sha512,
  openpgp.enums.hash.sha3_256,
  openpgp.enums.hash.sha3_512,
]);

const REJECTED_PGP_HASH_ALGORITHMS = new Set<openpgp.enums.hash>([
  openpgp.enums.hash.md5,
  openpgp.enums.hash.sha1,
  openpgp.enums.hash.ripemd,
]);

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
 * Verify a GitHub `web-flow` GPG origin receipt (`ledger/receipts/<recordId>.json`).
 *
 * Parity contract: matches `@gitreceipt/verifier-node`'s `verifyOriginReceipt` identically.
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

  const expectedMergeCommitSha =
    params.expectedMergeCommitSha !== undefined
      ? params.expectedMergeCommitSha
      : (params.statement?.predicate.pullRequest.mergeCommitSha ?? null);

  if (expectedMergeCommitSha === null) {
    return makeInvalidReceiptResult({
      reason: 'merge_commit_sha_missing',
      commitSha: receipt.commitSha,
    });
  }

  if (receipt.commitSha !== expectedMergeCommitSha) {
    return makeInvalidReceiptResult({
      reason: 'commit_sha_mismatch',
      commitSha: receipt.commitSha,
    });
  }

  // Step 1: Git commit SHA-1 object binding
  const binding = verifyGitCommitSha1Binding({
    payload: receipt.payload,
    signature: receipt.signature,
    expectedCommitSha: expectedMergeCommitSha,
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
  if (sigPacket === undefined) {
    return makeInvalidReceiptResult({
      reason: 'invalid_pgp_signature',
      commitSha: receipt.commitSha,
    });
  }

  // Require exact binary document signature (0x00) — reject canonical text (0x01) which normalizes CRLF/whitespace
  if (sigPacket.signatureType !== openpgp.enums.signature.binary) {
    return makeInvalidReceiptResult({
      reason: 'unsupported_signature_type',
      commitSha: receipt.commitSha,
    });
  }

  // Enforce strong OpenPGP digest allowlist (reject MD5, SHA-1, RIPEMD-160, and unknown hashes)
  const hashAlgo = sigPacket.hashAlgorithm;
  if (hashAlgo === undefined || hashAlgo === null || !ALLOWED_PGP_HASH_ALGORITHMS.has(hashAlgo)) {
    return makeInvalidReceiptResult({
      reason: 'weak_signature_hash_algorithm',
      commitSha: receipt.commitSha,
    });
  }

  const sigCreated = sigPacket.created;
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
    const issuerFpHex = bytesToHex(issuerFpBytes).toUpperCase();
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
      binary: utf8ToBytes(receipt.payload),
    });
    const verifyResult = await openpgp.verify({
      message,
      signature: signatureObj,
      verificationKeys: matchedKey.key,
      date: sigCreated,
      config: { rejectHashAlgorithms: REJECTED_PGP_HASH_ALGORITHMS },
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
