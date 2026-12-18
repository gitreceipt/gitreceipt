import {
  MAX_DIFF_BYTES,
  computeMultiHash,
  type DiffStatus,
  type PrSubjectDigest,
} from '@gitreceipt/protocol';

import { GitHubApiError, type GitHubClient } from './github-client.js';

export interface FetchPullRequestDiffParams {
  readonly repoFullName: string;
  readonly pullNumber: number;
  readonly mergeCommitSha: string | null;
  readonly headCommitSha: string;
  readonly maxDiffBytes?: number;
}

export type FetchPullRequestDiffResult =
  | {
      readonly diffStatus: 'hashed';
      readonly digest: {
        readonly sha256: string;
        readonly sha384: string;
        readonly sha3_256: string;
      };
      readonly diffSizeBytes: number;
    }
  | {
      readonly diffStatus: Extract<DiffStatus, 'too_large' | 'unavailable'>;
      readonly digest: {
        readonly gitCommit: string;
      };
      readonly diffSizeBytes: null;
    };

function splitRepoFullName(repoFullName: string): { owner: string; repo: string } {
  const parts = repoFullName.split('/');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error(`Invalid repoFullName: "${repoFullName}"`);
  }
  return { owner: parts[0], repo: parts[1] };
}

function makeFallbackResult(
  diffStatus: 'too_large' | 'unavailable',
  mergeCommitSha: string | null,
  headCommitSha: string,
): FetchPullRequestDiffResult {
  const fallbackSha = (mergeCommitSha ?? headCommitSha).toLowerCase();
  return {
    diffStatus,
    digest: { gitCommit: fallbackSha },
    diffSizeBytes: null,
  };
}

function concatUint8Arrays(chunks: readonly Uint8Array[], totalLength: number): Uint8Array {
  const merged = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

/**
 * Read a `Response` body with a strict streaming byte cap so oversized diffs
 * never exhaust memory. Returns `null` if the payload exceeds `maxBytes`.
 */
async function readResponseBytesWithCap(
  response: Response,
  maxBytes: number,
): Promise<Uint8Array | null> {
  const contentLengthRaw = response.headers.get('content-length');
  if (contentLengthRaw !== null && /^\d+$/.test(contentLengthRaw.trim())) {
    const declaredLength = Number(contentLengthRaw.trim());
    if (declaredLength > maxBytes) {
      try {
        await response.body?.cancel();
      } catch {
        // Ignore stream cancel errors.
      }
      return null;
    }
  }

  if (response.body === null) {
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > maxBytes) {
      return null;
    }
    return new Uint8Array(buffer);
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (value === undefined) {
        continue;
      }
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  return concatUint8Arrays(chunks, totalBytes);
}

/**
 * Fetch a Pull Request `.diff` via GitHub REST API (`Accept: application/vnd.github.diff`)
 * and compute its heterogeneous triple hash (SHA-256, SHA-384, SHA3-256).
 *
 * Status handling (IMPLEMENTATION_PLAN §1.3 & §5.1.3):
 * - HTTP 200 (within `maxDiffBytes`): `diffStatus = 'hashed'`, triple-hash digest.
 * - HTTP 406 (or streaming byte-cap exceeded): `diffStatus = 'too_large'`, `gitCommit` fallback digest.
 * - HTTP 404 | 410 | 451: `diffStatus = 'unavailable'`, `gitCommit` fallback digest.
 * - HTTP 429 | 5xx | other errors | network failures: throw `GitHubApiError` to abort run cleanly.
 */
export async function fetchPullRequestDiff(
  client: GitHubClient,
  params: FetchPullRequestDiffParams,
): Promise<FetchPullRequestDiffResult & { readonly digest: PrSubjectDigest }> {
  const { owner, repo } = splitRepoFullName(params.repoFullName);
  const maxDiffBytes = params.maxDiffBytes ?? MAX_DIFF_BYTES;
  const endpoint = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${params.pullNumber}`;

  const response = await client.requestRaw(endpoint, {
    method: 'GET',
    accept: 'application/vnd.github.diff',
  });

  if (response.status === 406) {
    try {
      await response.body?.cancel();
    } catch {
      // Ignore cancel errors.
    }
    return makeFallbackResult('too_large', params.mergeCommitSha, params.headCommitSha);
  }

  if (response.status === 404 || response.status === 410 || response.status === 451) {
    try {
      await response.body?.cancel();
    } catch {
      // Ignore cancel errors.
    }
    return makeFallbackResult('unavailable', params.mergeCommitSha, params.headCommitSha);
  }

  if (response.status !== 200) {
    let detail = '';
    try {
      detail = (await response.text()).slice(0, 200);
    } catch {
      // Ignore body read error.
    }
    throw new GitHubApiError(
      `Failed to fetch PR diff ${endpoint}: HTTP ${response.status}${detail ? `: ${detail}` : ''}`,
      {
        status: response.status,
        endpoint,
        retryable: response.status === 429 || response.status >= 500,
      },
    );
  }

  const bytes = await readResponseBytesWithCap(response, maxDiffBytes);
  if (bytes === null) {
    return makeFallbackResult('too_large', params.mergeCommitSha, params.headCommitSha);
  }

  const digest = computeMultiHash(bytes);
  return {
    diffStatus: 'hashed',
    digest,
    diffSizeBytes: bytes.byteLength,
  };
}
