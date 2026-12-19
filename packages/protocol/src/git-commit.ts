/**
 * Raw Git commit object reconstruction with `gpgsig` header insertion
 * and SHA-1 commit binding for GitHub web-flow origin receipts (v0.2 D2).
 *
 * Hard invariant: zero Node-only built-ins or dependencies.
 */

import { sha1 } from '@noble/hashes/legacy.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

import { decodeHexStrict, toBytes } from './hash.js';

export interface ParsedGitCommitHeaders {
  readonly treeSha: string;
  readonly parentShas: readonly string[];
  readonly authorLine: string;
  readonly committerLine: string;
  readonly committerTimestampSec: number;
  readonly committerTimestampIso: string;
}

export interface GitCommitBindingResult {
  readonly valid: boolean;
  readonly computedSha1: string | null;
  readonly expectedCommitSha: string;
  readonly reconstructedCommit: string | null;
  readonly headers: ParsedGitCommitHeaders | null;
  readonly reason: string | null;
}

const COMMIT_HEADER_SHA1_REGEX = /^[0-9a-f]{40}$/;
const IDENTITY_TIMESTAMP_REGEX = /\s(\d+)\s[+-]\d{4}$/;
const PGP_SIG_HEADER = '-----BEGIN PGP SIGNATURE-----';
const PGP_SIG_FOOTER = '-----END PGP SIGNATURE-----';

/**
 * Compute raw Git commit object SHA-1: `SHA-1("commit <byteLen>\0" || rawCommitBytes)`.
 */
export function computeGitCommitSha1(rawCommitBytes: Uint8Array | string): string {
  const payloadBytes = toBytes(rawCommitBytes);
  const prefixBytes = utf8ToBytes(`commit ${payloadBytes.byteLength}\0`);
  const framed = new Uint8Array(prefixBytes.byteLength + payloadBytes.byteLength);
  framed.set(prefixBytes, 0);
  framed.set(payloadBytes, prefixBytes.byteLength);
  return bytesToHex(sha1(framed));
}

/**
 * Parse and validate Git commit payload headers (the unsigned `verification.payload`
 * returned by GitHub REST `GET /repos/{o}/{r}/git/commits/{sha}`).
 * Rejects payloads that already contain a `gpgsig` header.
 */
export function parseGitCommitPayloadHeaders(payload: string): ParsedGitCommitHeaders {
  const sepIndex = payload.indexOf('\n\n');
  if (sepIndex === -1) {
    throw new Error('Git commit payload is missing header/message separator (\\n\\n)');
  }

  const headerSection = payload.slice(0, sepIndex);
  if (headerSection.includes('\r') || headerSection.includes('\0')) {
    throw new Error('Git commit payload headers must not contain CR or NUL bytes');
  }
  const lines = headerSection.split('\n');

  let treeSha: string | null = null;
  const parentShas: string[] = [];
  let authorLine: string | null = null;
  let committerLine: string | null = null;

  for (const line of lines) {
    if (line.startsWith(' ')) {
      // Continuation line of a multi-line header (e.g. mergetag)
      continue;
    }
    if (
      line === 'gpgsig' ||
      line.startsWith('gpgsig ') ||
      line === 'gpgsig-sha256' ||
      line.startsWith('gpgsig-sha256 ')
    ) {
      throw new Error('Git commit payload must not already contain a gpgsig header');
    }
    if (line.startsWith('tree ')) {
      if (treeSha !== null) {
        throw new Error('Git commit payload contains duplicate tree header');
      }
      const candidate = line.slice('tree '.length);
      if (!COMMIT_HEADER_SHA1_REGEX.test(candidate)) {
        throw new Error(`Invalid tree SHA in Git commit payload: "${candidate}"`);
      }
      treeSha = candidate;
      continue;
    }
    if (line.startsWith('parent ')) {
      const candidate = line.slice('parent '.length);
      if (!COMMIT_HEADER_SHA1_REGEX.test(candidate)) {
        throw new Error(`Invalid parent SHA in Git commit payload: "${candidate}"`);
      }
      parentShas.push(candidate);
      continue;
    }
    if (line.startsWith('author ')) {
      if (authorLine !== null) {
        throw new Error('Git commit payload contains duplicate author header');
      }
      authorLine = line.slice('author '.length);
      continue;
    }
    if (line.startsWith('committer ')) {
      if (committerLine !== null) {
        throw new Error('Git commit payload contains duplicate committer header');
      }
      committerLine = line.slice('committer '.length);
    }
  }

  if (treeSha === null) {
    throw new Error('Git commit payload is missing required tree header');
  }
  if (authorLine === null) {
    throw new Error('Git commit payload is missing required author header');
  }
  if (committerLine === null) {
    throw new Error('Git commit payload is missing required committer header');
  }

  const tsMatch = IDENTITY_TIMESTAMP_REGEX.exec(committerLine);
  if (tsMatch === null || tsMatch[1] === undefined) {
    throw new Error(`Unable to parse committer Unix timestamp from "${committerLine}"`);
  }
  const committerTimestampSec = Number(tsMatch[1]);
  if (!Number.isSafeInteger(committerTimestampSec) || committerTimestampSec < 0) {
    throw new Error(`Invalid committer Unix timestamp: "${tsMatch[1]}"`);
  }
  const committerDate = new Date(committerTimestampSec * 1000);
  if (Number.isNaN(committerDate.getTime())) {
    throw new Error(`Committer Unix timestamp overflows ISO-8601 Date range: "${tsMatch[1]}"`);
  }

  return {
    treeSha,
    parentShas,
    authorLine,
    committerLine,
    committerTimestampSec,
    committerTimestampIso: committerDate.toISOString(),
  };
}

function formatGpgSigHeader(signature: string): string {
  if (signature.length === 0) {
    throw new Error('PGP signature must not be empty');
  }
  if (signature.includes('\r') || signature.includes('\0')) {
    throw new Error('PGP signature must use LF line endings (no CR or NUL bytes)');
  }

  // Preserve exact newlines verbatim (including trailing `\n` emitted by GitHub web-flow
  // commits, which Git encodes as a trailing `" "` continuation line before `\n\n`).
  const sigLines = signature.split('\n');
  const first = sigLines[0]!;
  if (first !== PGP_SIG_HEADER) {
    throw new Error('Signature must begin with exact ASCII-armored PGP SIGNATURE header line');
  }
  const hasTrailingNewline = signature.endsWith('\n');
  const footerLine = hasTrailingNewline
    ? sigLines[sigLines.length - 2]
    : sigLines[sigLines.length - 1];
  if (footerLine !== PGP_SIG_FOOTER) {
    throw new Error('Signature must end with exact ASCII-armored PGP SIGNATURE footer line');
  }
  if (sigLines.length === 1) {
    return `gpgsig ${first}`;
  }
  return `gpgsig ${first}\n${sigLines
    .slice(1)
    .map((line) => ` ${line}`)
    .join('\n')}`;
}

/**
 * Reconstruct the signed raw Git commit object text by inserting `gpgsig` into `payload`.
 */
export function reconstructSignedGitCommit(
  payload: string,
  signature: string,
  placement: 'before_body' | 'after_committer' = 'before_body',
): string {
  // Validate headers and ensure no pre-existing gpgsig header
  parseGitCommitPayloadHeaders(payload);

  const sepIndex = payload.indexOf('\n\n');
  const headerPart = payload.slice(0, sepIndex);
  const bodyPart = payload.slice(sepIndex); // starts with '\n\n'
  const gpgsigHeader = formatGpgSigHeader(signature);

  if (placement === 'before_body') {
    return `${headerPart}\n${gpgsigHeader}${bodyPart}`;
  }

  const headerLines = headerPart.split('\n');
  const committerIdx = headerLines.findIndex((line) => line.startsWith('committer '));
  if (committerIdx === -1 || committerIdx === headerLines.length - 1) {
    return `${headerPart}\n${gpgsigHeader}${bodyPart}`;
  }

  const before = headerLines.slice(0, committerIdx + 1).join('\n');
  const after = headerLines.slice(committerIdx + 1).join('\n');
  return `${before}\n${gpgsigHeader}\n${after}${bodyPart}`;
}

/**
 * Verify that `payload` + `signature` reconstructs a raw Git commit object whose
 * SHA-1 matches `expectedCommitSha` (binding the OpenPGP payload to `mergeCommitSha`).
 */
export function verifyGitCommitSha1Binding(params: {
  readonly payload: string;
  readonly signature: string;
  readonly expectedCommitSha: string;
}): GitCommitBindingResult {
  try {
    decodeHexStrict(params.expectedCommitSha, 20);
  } catch {
    return {
      valid: false,
      computedSha1: null,
      expectedCommitSha: params.expectedCommitSha,
      reconstructedCommit: null,
      headers: null,
      reason: 'invalid_expected_commit_sha',
    };
  }

  let headers: ParsedGitCommitHeaders;
  try {
    headers = parseGitCommitPayloadHeaders(params.payload);
  } catch (err) {
    return {
      valid: false,
      computedSha1: null,
      expectedCommitSha: params.expectedCommitSha,
      reconstructedCommit: null,
      headers: null,
      reason: err instanceof Error ? err.message : 'invalid_commit_payload',
    };
  }

  let primaryCommit: string;
  try {
    primaryCommit = reconstructSignedGitCommit(params.payload, params.signature, 'before_body');
  } catch (err) {
    return {
      valid: false,
      computedSha1: null,
      expectedCommitSha: params.expectedCommitSha,
      reconstructedCommit: null,
      headers,
      reason: err instanceof Error ? err.message : 'invalid_commit_signature',
    };
  }

  const primarySha1 = computeGitCommitSha1(primaryCommit);
  if (primarySha1 === params.expectedCommitSha) {
    return {
      valid: true,
      computedSha1: primarySha1,
      expectedCommitSha: params.expectedCommitSha,
      reconstructedCommit: primaryCommit,
      headers,
      reason: null,
    };
  }

  // Fallback for commits carrying extra headers after `committer` (e.g. `encoding` / `mergetag`):
  const afterCommitterCommit = reconstructSignedGitCommit(
    params.payload,
    params.signature,
    'after_committer',
  );
  if (afterCommitterCommit !== primaryCommit) {
    const altSha1 = computeGitCommitSha1(afterCommitterCommit);
    if (altSha1 === params.expectedCommitSha) {
      return {
        valid: true,
        computedSha1: altSha1,
        expectedCommitSha: params.expectedCommitSha,
        reconstructedCommit: afterCommitterCommit,
        headers,
        reason: null,
      };
    }
  }

  return {
    valid: false,
    computedSha1: primarySha1,
    expectedCommitSha: params.expectedCommitSha,
    reconstructedCommit: primaryCommit,
    headers,
    reason: 'commit_sha_mismatch',
  };
}
