import {
  evaluateWebFlowKeyValidity,
  GITHUB_WEB_FLOW_KEYRING,
  verifyGitCommitSha1Binding,
  type GitHubPrStatement,
  type OriginReceiptFile,
  type VerificationReport,
} from '@gitreceipt/protocol';
import * as openpgp from 'openpgp';

import { utf8ToBytes } from './bytes.js';

export type OriginReceiptDimension = VerificationReport['dimensions']['originReceipt'];

export interface OriginReceiptVerificationResult {
  readonly dimension: OriginReceiptDimension;
  readonly warnings: readonly string[];
}

let cachedWebFlowKeysPromise: Promise<readonly openpgp.Key[]> | null = null;

async function getWebFlowVerificationKeys(): Promise<readonly openpgp.Key[]> {
  if (cachedWebFlowKeysPromise === null) {
    cachedWebFlowKeysPromise = Promise.all(
      GITHUB_WEB_FLOW_KEYRING.map((entry) =>
        openpgp.readKey({ armoredKey: entry.armoredPublicKey }),
      ),
    );
  }
  return cachedWebFlowKeysPromise;
}

function makeInvalidReceipt(
  reason: string,
  commitSha?: string | null,
  keyFingerprint?: string | null,
): OriginReceiptVerificationResult {
  return {
    dimension: {
      status: 'invalid',
      type: 'github-web-flow-gpg',
      ...(keyFingerprint !== undefined ? { keyFingerprint } : {}),
      ...(commitSha !== undefined ? { commitSha } : {}),
      reason,
    },
    warnings: ['ORIGIN_RECEIPT_INVALID'],
  };
}

/**
 * Verify a GitHub `web-flow` GPG origin receipt (`ledger/receipts/<recordId>.json`)
 * against the corresponding attested `GitHubPrStatement`:
 * 1. Binds `receipt.recordId === recordId` and `receipt.commitSha === statement.predicate.pullRequest.mergeCommitSha`.
 * 2. Reconstructs the exact raw Git commit object (with `gpgsig` header inserted) and checks SHA-1 == `commitSha`.
 * 3. Verifies the detached OpenPGP signature over `UTF8(receipt.payload)` against `GITHUB_WEB_FLOW_KEYRING`.
 * 4. Enforces key creation & expiration bounds (legacy RSA-2048 valid strictly before `2024-01-16T20:00:00.000Z`).
 */
export async function verifyOriginReceipt(params: {
  readonly recordId: string;
  readonly statement: GitHubPrStatement;
  readonly receipt: OriginReceiptFile | null | undefined;
}): Promise<OriginReceiptVerificationResult> {
  const { recordId, statement, receipt } = params;

  if (receipt === undefined || receipt === null) {
    return {
      dimension: {
        status: 'absent',
        type: 'none',
      },
      warnings: [],
    };
  }

  if (receipt.recordId !== recordId) {
    return makeInvalidReceipt('receipt_record_id_mismatch', receipt.commitSha);
  }

  const expectedCommitSha = statement.predicate.pullRequest.mergeCommitSha;
  if (expectedCommitSha === null) {
    return makeInvalidReceipt('statement_missing_merge_commit_sha', receipt.commitSha);
  }

  if (receipt.commitSha !== expectedCommitSha) {
    return makeInvalidReceipt('commit_sha_mismatch', receipt.commitSha);
  }

  const binding = verifyGitCommitSha1Binding({
    payload: receipt.payload,
    signature: receipt.signature,
    expectedCommitSha,
  });

  if (!binding.valid || binding.headers === null) {
    return makeInvalidReceipt(binding.reason ?? 'commit_sha1_binding_failed', receipt.commitSha);
  }

  let parsedSignature: openpgp.Signature;
  try {
    parsedSignature = await openpgp.readSignature({
      armoredSignature: receipt.signature,
    });
  } catch {
    return makeInvalidReceipt('malformed_pgp_signature', receipt.commitSha);
  }

  if (parsedSignature.packets.length !== 1) {
    return makeInvalidReceipt('unexpected_pgp_signature_packet_count', receipt.commitSha);
  }

  const sigPacket = parsedSignature.packets[0];
  const sigCreated = sigPacket?.created ?? null;
  if (sigCreated === null || Number.isNaN(sigCreated.getTime())) {
    return makeInvalidReceipt('missing_pgp_signature_creation_time', receipt.commitSha);
  }

  let keys: readonly openpgp.Key[];
  try {
    keys = await getWebFlowVerificationKeys();
  } catch {
    return makeInvalidReceipt('keyring_load_failed', receipt.commitSha);
  }

  let verifiedKeyFingerprint: string | null = null;
  try {
    const message = await openpgp.createMessage({
      binary: utf8ToBytes(receipt.payload),
    });
    const verification = await openpgp.verify({
      message,
      signature: parsedSignature,
      verificationKeys: [...keys],
      date: sigCreated,
    });

    for (const sigResult of verification.signatures) {
      try {
        await sigResult.verified;
        const matchedKey = keys.find((k) =>
          k.getKeyIDs().some((keyId) => keyId.equals(sigResult.keyID)),
        );
        if (matchedKey !== undefined) {
          verifiedKeyFingerprint = matchedKey.getFingerprint().toUpperCase();
          break;
        }
      } catch {
        // Try next signature result
      }
    }
  } catch {
    return makeInvalidReceipt('pgp_verification_failed', receipt.commitSha);
  }

  if (verifiedKeyFingerprint === null) {
    return makeInvalidReceipt('pgp_signature_invalid', receipt.commitSha);
  }

  const sigTimeCheck = evaluateWebFlowKeyValidity({
    fingerprint: verifiedKeyFingerprint,
    signedAtIso: sigCreated.toISOString(),
  });
  if (!sigTimeCheck.valid) {
    return makeInvalidReceipt(sigTimeCheck.reason, receipt.commitSha, verifiedKeyFingerprint);
  }

  const committerTimeCheck = evaluateWebFlowKeyValidity({
    fingerprint: verifiedKeyFingerprint,
    signedAtIso: binding.headers.committerTimestampIso,
  });
  if (!committerTimeCheck.valid) {
    return makeInvalidReceipt(
      committerTimeCheck.reason,
      receipt.commitSha,
      verifiedKeyFingerprint,
    );
  }

  return {
    dimension: {
      status: 'verified',
      type: 'github-web-flow-gpg',
      keyFingerprint: verifiedKeyFingerprint,
      commitSha: receipt.commitSha,
    },
    warnings: [],
  };
}
