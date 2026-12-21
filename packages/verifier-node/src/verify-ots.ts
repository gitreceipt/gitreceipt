import {
  BitcoinBlockHeaderRecordSchema,
  compareCodeUnits,
  DEFAULT_BITCOIN_EXPLORERS,
  encodeHex,
  extractOtsCommitments,
  parseOtsFile,
  verifyBitcoinHeaderPow,
  type BitcoinBlockHeaderRecord,
  type HeadProofEntry,
  type OtsBitcoinCommitment,
  type VerificationReport,
} from '@gitreceipt/protocol';

export type FetchLike = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;

export type TemporalAnchorDimension = VerificationReport['dimensions']['temporalAnchor'];

export interface VerifyTemporalAnchorOptions {
  /** Force offline verification (skip Bitcoin explorer HTTP cross-checks; max status `confirmed_offline`). */
  readonly offline?: boolean;
  /** Injectable fetch implementation for Esplora explorer cross-checks (defaults to `globalThis.fetch`). */
  readonly fetch?: FetchLike;
  /** Esplora-compatible Bitcoin explorer API base URLs (defaults to `DEFAULT_BITCOIN_EXPLORERS`). */
  readonly explorers?: readonly string[];
  /** Per-explorer request timeout in milliseconds (defaults to `4_000`). */
  readonly explorerTimeoutMs?: number;
  /** Minimum independent explorers required for `confirmed` status (defaults to `2`). */
  readonly minExplorerConfirmations?: number;
}

export interface VerifyTemporalAnchorParams {
  /** Expected 64-char lowercase hex SHA-256 headDigest (`computeHeadBundleDigest(head)`). */
  readonly headDigest: string;
  /** Raw `.ots` detached proof bytes, or `null`/`undefined` when no proof is present. */
  readonly otsBytes: Uint8Array | null | undefined;
  /** Available 80-byte Bitcoin block header records (e.g. from `proofs.headers` or `proofs/headers/*.json`). */
  readonly headers?: readonly BitcoinBlockHeaderRecord[];
  /** Optional expected `headSeq` to cross-check against `headProofMeta.headSeq`. */
  readonly expectedHeadSeq?: number;
  /** Optional `HeadProofEntry` metadata from snapshot/export to validate against `headDigest` and `headSeq`. */
  readonly headProofMeta?: Pick<HeadProofEntry, 'headSeq' | 'headDigest'>;
  /** Online/offline explorer cross-check options. */
  readonly options?: VerifyTemporalAnchorOptions;
}

export interface TemporalAnchorVerificationResult {
  readonly dimension: TemporalAnchorDimension;
  readonly warnings: readonly string[];
  /**
   * Confirmed Bitcoin block height ONLY when `dimension.status === 'confirmed'`.
   * Always `null` for `confirmed_offline`, `pending`, `missing`, or `invalid` so
   * uncorroborated headers can NEVER bypass collector revocation or algorithm sunset.
   */
  readonly confirmedBitcoinHeight: number | null;
}

const DEFAULT_EXPLORER_TIMEOUT_MS = 4_000;
const DEFAULT_MIN_EXPLORER_CONFIRMATIONS = 2;
const SHA256_LOWERCASE_HEX_REGEX = /^[0-9a-f]{64}$/;
const STRICT_BASE64_REGEX = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/**
 * Strictly decode standard RFC 4648 base64 without silently ignoring invalid characters.
 */
export function decodeBase64Strict(base64: string): Uint8Array {
  if (base64.length === 0 || !STRICT_BASE64_REGEX.test(base64)) {
    throw new Error('Invalid base64 encoding');
  }
  const buf = Buffer.from(base64, 'base64');
  if (buf.byteLength === 0) {
    throw new Error('Empty base64 payload');
  }
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

function makeMissingAnchorResult(): TemporalAnchorVerificationResult {
  return {
    dimension: {
      status: 'missing',
      bitcoinBlockHeight: null,
      bitcoinBlockTime: null,
      coversFullBundle: false,
      blockHeaderSource: 'unverified_header',
    },
    warnings: ['NO_TEMPORAL_ANCHOR'],
    confirmedBitcoinHeight: null,
  };
}

function makeInvalidAnchorResult(): TemporalAnchorVerificationResult {
  return {
    dimension: {
      status: 'invalid',
      bitcoinBlockHeight: null,
      bitcoinBlockTime: null,
      coversFullBundle: false,
      blockHeaderSource: 'unverified_header',
    },
    warnings: ['TEMPORAL_ANCHOR_INVALID'],
    confirmedBitcoinHeight: null,
  };
}

interface ExplorerQueryResult {
  readonly explorer: string;
  readonly status: 'match' | 'conflict' | 'unavailable';
  readonly observedHash?: string;
  readonly networkError?: boolean;
}

async function queryExplorerBlockHash(params: {
  readonly explorerBaseUrl: string;
  readonly height: number;
  readonly expectedBlockHash: string;
  readonly fetchFn: FetchLike;
  readonly timeoutMs: number;
}): Promise<ExplorerQueryResult> {
  const { explorerBaseUrl, height, expectedBlockHash, fetchFn, timeoutMs } = params;
  const base = explorerBaseUrl.replace(/\/+$/, '');
  const url = `${base}/block-height/${height}`;

  try {
    const response = await fetchFn(url, {
      method: 'GET',
      headers: { Accept: 'text/plain' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      return { explorer: base, status: 'unavailable' };
    }
    const body = (await response.text()).trim();
    if (!SHA256_LOWERCASE_HEX_REGEX.test(body)) {
      return { explorer: base, status: 'unavailable' };
    }
    if (body === expectedBlockHash) {
      return { explorer: base, status: 'match', observedHash: body };
    }
    return { explorer: base, status: 'conflict', observedHash: body };
  } catch {
    return { explorer: base, status: 'unavailable', networkError: true };
  }
}

/**
 * Verify an OpenTimestamps (`.ots`) temporal anchor for a GitReceipt Ledger Head:
 * 1. Parse `.ots` strictly via `@gitreceipt/protocol` (`parseOtsFile` with DoS bounds).
 * 2. Assert `fileHashOp === 'sha256'` and `fileDigest === headDigest`.
 * 3. Replay all ops via `extractOtsCommitments`.
 * 4. If Bitcoin attestations exist (sorted by lowest height):
 *    - Match 80-byte block header, verify PoW (`dSHA256(header) <= target(nBits)`) and
 *      Merkle root equality (`header.merkleRootInternalHex === att.merkleRootInternalHex`).
 *    - When online (`!options.offline`), cross-check `blockHash` at `height` across
 *      >=`minExplorerConfirmations` (default 2) independent explorers:
 *      - Any explorer returning a conflicting block hash -> fail closed (`invalid`).
 *      - >=2 confirmations -> `confirmed` (sets `confirmedBitcoinHeight = height`).
 *      - Reachable explorers < threshold -> `confirmed_offline` (`confirmedBitcoinHeight = null`).
 *    - When offline (`options.offline === true`) -> `confirmed_offline` (`confirmedBitcoinHeight = null`).
 * 5. Otherwise, if valid pending calendar attestations exist -> `pending`.
 * 6. Any malformed proof, digest mismatch, missing/tampered header, or explorer conflict -> `invalid`.
 */
export async function verifyTemporalAnchor(
  params: VerifyTemporalAnchorParams,
): Promise<TemporalAnchorVerificationResult> {
  const { headDigest, otsBytes, headers, expectedHeadSeq, headProofMeta, options } = params;

  if (otsBytes === null || otsBytes === undefined) {
    return makeMissingAnchorResult();
  }

  if (!SHA256_LOWERCASE_HEX_REGEX.test(headDigest)) {
    return makeInvalidAnchorResult();
  }

  if (headProofMeta !== undefined) {
    if (headProofMeta.headDigest !== headDigest) {
      return makeInvalidAnchorResult();
    }
    if (expectedHeadSeq !== undefined && headProofMeta.headSeq !== expectedHeadSeq) {
      return makeInvalidAnchorResult();
    }
  }

  let parsedOts;
  try {
    parsedOts = parseOtsFile(otsBytes);
  } catch {
    return makeInvalidAnchorResult();
  }

  if (parsedOts.fileHashOp !== 'sha256') {
    return makeInvalidAnchorResult();
  }

  const otsFileDigestHex = encodeHex(parsedOts.fileDigest);
  if (otsFileDigestHex !== headDigest) {
    return makeInvalidAnchorResult();
  }

  let commitments;
  try {
    commitments = extractOtsCommitments(parsedOts);
  } catch {
    return makeInvalidAnchorResult();
  }

  const pendingCalendars = [
    ...new Set(commitments.pendingAttestations.map((p) => p.uri)),
  ].sort(compareCodeUnits);

  // Build height -> header map, rejecting conflicting duplicates for the same height.
  const headersByHeight = new Map<number, BitcoinBlockHeaderRecord>();
  for (const rawHeader of headers ?? []) {
    const parsedHeader = BitcoinBlockHeaderRecordSchema.safeParse(rawHeader);
    if (!parsedHeader.success) {
      return makeInvalidAnchorResult();
    }
    const existing = headersByHeight.get(parsedHeader.data.height);
    if (existing !== undefined) {
      if (
        existing.headerHex !== parsedHeader.data.headerHex ||
        existing.blockHash !== parsedHeader.data.blockHash
      ) {
        return makeInvalidAnchorResult();
      }
      continue;
    }
    headersByHeight.set(parsedHeader.data.height, parsedHeader.data);
  }

  if (commitments.bitcoinAttestations.length > 0) {
    // Deterministic ordering: earliest block height first.
    const sortedBitcoin: OtsBitcoinCommitment[] = [...commitments.bitcoinAttestations].sort(
      (a, b) =>
        a.height !== b.height
          ? a.height - b.height
          : compareCodeUnits(a.merkleRootInternalHex, b.merkleRootInternalHex),
    );

    const offline = options?.offline === true;
    const explorers = options?.explorers ?? DEFAULT_BITCOIN_EXPLORERS;
    const timeoutMs = options?.explorerTimeoutMs ?? DEFAULT_EXPLORER_TIMEOUT_MS;
    const minConfirmations = Math.max(
      1,
      options?.minExplorerConfirmations ?? DEFAULT_MIN_EXPLORER_CONFIRMATIONS,
    );
    const fetchFn: FetchLike | undefined = options?.fetch ?? globalThis.fetch?.bind(globalThis);

    // Deduplicate identical (height, merkleRoot) pairs across OTS calendars so we never
    // repeat identical explorer queries for the same block height.
    const dedupedBitcoin: OtsBitcoinCommitment[] = [];
    const seenAttestations = new Set<string>();
    for (const att of sortedBitcoin) {
      const key = `${att.height}:${att.merkleRootInternalHex}`;
      if (seenAttestations.has(key)) {
        continue;
      }
      seenAttestations.add(key);
      dedupedBitcoin.push(att);
    }

    // Validate local Bitcoin header PoW for every matched height up front (fail closed).
    const verifiedAttestations: {
      readonly att: OtsBitcoinCommitment;
      readonly verifiedHeader: NonNullable<ReturnType<typeof verifyBitcoinHeaderPow>['header']>;
    }[] = [];
    for (const att of dedupedBitcoin) {
      const headerRecord = headersByHeight.get(att.height);
      if (headerRecord === undefined) {
        continue;
      }
      const powResult = verifyBitcoinHeaderPow({
        header: headerRecord.headerHex,
        expectedBlockHash: headerRecord.blockHash,
        expectedMerkleRootInternalHex: att.merkleRootInternalHex,
      });
      if (!powResult.valid || powResult.header === null) {
        return makeInvalidAnchorResult();
      }
      verifiedAttestations.push({ att, verifiedHeader: powResult.header });
    }

    const uniqueExplorers = [
      ...new Set(
        explorers.map((e) => {
          try {
            const u = new URL(e);
            return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}`;
          } catch {
            return e.replace(/\/+$/, '');
          }
        }),
      ),
    ];

    const unreachableExplorers = new Set<string>();
    let bestOfflineResult: TemporalAnchorVerificationResult | null = null;

    for (const { att, verifiedHeader } of verifiedAttestations) {
      if (offline || fetchFn === undefined || uniqueExplorers.length === 0) {
        bestOfflineResult ??= {
          dimension: {
            status: 'confirmed_offline',
            bitcoinBlockHeight: att.height,
            bitcoinBlockTime: verifiedHeader.timestampIso,
            coversFullBundle: true,
            blockHeaderSource: 'offline_pow',
            bitcoinBlockHash: verifiedHeader.blockHashDisplayHex,
          },
          warnings: ['ANCHOR_OFFLINE_POW_ONLY'],
          confirmedBitcoinHeight: null,
        };
        break;
      }

      const activeExplorers = uniqueExplorers.filter((e) => !unreachableExplorers.has(e));
      if (bestOfflineResult !== null && activeExplorers.length < minConfirmations) {
        break;
      }

      const results = await Promise.all(
        activeExplorers.map((explorerBaseUrl) =>
          queryExplorerBlockHash({
            explorerBaseUrl,
            height: att.height,
            expectedBlockHash: verifiedHeader.blockHashDisplayHex,
            fetchFn,
            timeoutMs,
          }),
        ),
      );

      for (const r of results) {
        if (r.networkError) {
          unreachableExplorers.add(r.explorer);
        }
      }

      const conflict = results.find((r) => r.status === 'conflict');
      if (conflict !== undefined) {
        return makeInvalidAnchorResult();
      }

      const confirmedExplorers = results
        .filter((r) => r.status === 'match')
        .map((r) => r.explorer)
        .sort(compareCodeUnits);

      if (confirmedExplorers.length >= minConfirmations) {
        return {
          dimension: {
            status: 'confirmed',
            bitcoinBlockHeight: att.height,
            bitcoinBlockTime: verifiedHeader.timestampIso,
            coversFullBundle: true,
            blockHeaderSource: 'public_esplora_api',
            bitcoinBlockHash: verifiedHeader.blockHashDisplayHex,
            confirmedExplorers,
          },
          warnings: [],
          confirmedBitcoinHeight: att.height,
        };
      }

      bestOfflineResult ??= {
        dimension: {
          status: 'confirmed_offline',
          bitcoinBlockHeight: att.height,
          bitcoinBlockTime: verifiedHeader.timestampIso,
          coversFullBundle: true,
          blockHeaderSource: 'offline_pow',
          bitcoinBlockHash: verifiedHeader.blockHashDisplayHex,
          ...(confirmedExplorers.length > 0 ? { confirmedExplorers } : {}),
        },
        warnings: ['ANCHOR_OFFLINE_POW_ONLY'],
        confirmedBitcoinHeight: null,
      };

      if (uniqueExplorers.length - unreachableExplorers.size < minConfirmations) {
        break;
      }
    }

    if (bestOfflineResult !== null) {
      return bestOfflineResult;
    }

    return makeInvalidAnchorResult();
  }

  if (pendingCalendars.length > 0) {
    return {
      dimension: {
        status: 'pending',
        bitcoinBlockHeight: null,
        bitcoinBlockTime: null,
        coversFullBundle: false,
        blockHeaderSource: 'unverified_header',
        pendingCalendars,
      },
      warnings: ['ANCHOR_PENDING'],
      confirmedBitcoinHeight: null,
    };
  }

  return makeInvalidAnchorResult();
}
