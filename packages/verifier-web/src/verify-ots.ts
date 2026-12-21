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

import { base64ToBytes } from './bytes.js';

export type TemporalAnchorDimension = VerificationReport['dimensions']['temporalAnchor'];

export interface ExplorerFetchResponse {
  readonly ok: boolean;
  readonly status: number;
  text(): Promise<string>;
}

export type ExplorerFetchFn = (
  input: string,
  init?: { readonly method?: string; readonly headers?: Record<string, string>; readonly signal?: AbortSignal },
) => Promise<ExplorerFetchResponse>;

export interface VerifyTemporalAnchorOptions {
  /** Force offline verification (no Bitcoin explorer network lookups; PoW-only => `confirmed_offline`). */
  readonly offline?: boolean;
  /** Optional injectable fetch implementation for explorer cross-check. Defaults to `globalThis.fetch`. */
  readonly fetch?: ExplorerFetchFn;
  /** Bitcoin explorer Esplora API bases. Defaults to `DEFAULT_BITCOIN_EXPLORERS`. */
  readonly explorers?: readonly string[];
  /** Timeout per explorer HTTP request in milliseconds. Defaults to `4_000`. */
  readonly explorerTimeoutMs?: number;
  /** Minimum independent agreeing explorers required for `confirmed` status. Defaults to `2`. */
  readonly minExplorerConfirmations?: number;
}

export interface VerifyTemporalAnchorParams {
  /** Expected 64-char lowercase hex SHA-256 headDigest (`computeHeadBundleDigest(head)`). */
  readonly headDigest: string;
  /** Raw `.ots` detached proof bytes (or supply `headProof` instead). */
  readonly otsBytes?: Uint8Array | null;
  /** Optional `HeadProofEntry` from snapshot/export (alternative to `otsBytes`). */
  readonly headProof?: HeadProofEntry | null;
  /** Optional `HeadProofEntry` metadata when `otsBytes` is provided directly. */
  readonly headProofMeta?: Pick<HeadProofEntry, 'headSeq' | 'headDigest'>;
  /** Available 80-byte Bitcoin block header records. */
  readonly headers?: readonly BitcoinBlockHeaderRecord[];
  /** Alias for `headers`. */
  readonly blockHeaders?: readonly BitcoinBlockHeaderRecord[];
  /** Optional expected `headSeq` to cross-check against `headProof` / `headProofMeta`. */
  readonly expectedHeadSeq?: number | null;
  /** Online/offline explorer cross-check options. */
  readonly options?: VerifyTemporalAnchorOptions;
}

export interface TemporalAnchorVerificationResult {
  readonly dimension: TemporalAnchorDimension;
  readonly warnings: readonly string[];
  /**
   * Confirmed Bitcoin block height ONLY when `dimension.status === 'confirmed'`.
   * Always `null` for `confirmed_offline`, `pending`, `missing`, or `invalid`.
   */
  readonly confirmedBitcoinHeight: number | null;
}

const DEFAULT_EXPLORER_TIMEOUT_MS = 4_000;
const DEFAULT_MIN_EXPLORER_CONFIRMATIONS = 2;
const SHA256_LOWERCASE_HEX_REGEX = /^[0-9a-f]{64}$/;
const STRICT_BASE64_REGEX = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export function decodeBase64Strict(base64: string): Uint8Array {
  if (base64.length === 0 || !STRICT_BASE64_REGEX.test(base64)) {
    throw new Error('Invalid base64 encoding');
  }
  const bytes = base64ToBytes(base64);
  if (bytes.byteLength === 0) {
    throw new Error('Empty base64 payload');
  }
  return bytes;
}

function makeMissingAnchor(): TemporalAnchorVerificationResult {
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

function makeInvalidAnchor(): TemporalAnchorVerificationResult {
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
  readonly networkError?: boolean;
}

async function queryExplorerBlockHash(params: {
  readonly explorerBaseUrl: string;
  readonly height: number;
  readonly expectedBlockHash: string;
  readonly fetchFn: ExplorerFetchFn;
  readonly timeoutMs: number;
}): Promise<ExplorerQueryResult> {
  const { explorerBaseUrl, height, expectedBlockHash, fetchFn, timeoutMs } = params;
  const base = explorerBaseUrl.replace(/\/+$/, '');
  const url = `${base}/block-height/${height}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchFn(url, {
      method: 'GET',
      headers: { Accept: 'text/plain' },
      signal: controller.signal,
    });
    if (!response.ok) {
      return { explorer: base, status: 'unavailable' };
    }
    const body = (await response.text()).trim();
    if (!SHA256_LOWERCASE_HEX_REGEX.test(body)) {
      return { explorer: base, status: 'unavailable' };
    }
    if (body === expectedBlockHash) {
      return { explorer: base, status: 'match' };
    }
    return { explorer: base, status: 'conflict' };
  } catch {
    return { explorer: base, status: 'unavailable', networkError: true };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Verify an OpenTimestamps anchor (`otsBytes` or `HeadProofEntry` + optional `headers`)
 * against a ledger head's canonical `headDigest` (`SHA-256(UTF8(JCS(head.bundle)))`).
 *
 * Parity contract: matches `@gitreceipt/verifier-node`'s `verifyTemporalAnchor` identically.
 */
export async function verifyTemporalAnchor(
  params: VerifyTemporalAnchorParams,
): Promise<TemporalAnchorVerificationResult> {
  const { headDigest, expectedHeadSeq, options } = params;
  const headerList = params.headers ?? params.blockHeaders ?? [];

  let otsBytes: Uint8Array | null | undefined = params.otsBytes;
  let headProofMeta = params.headProofMeta;

  if (otsBytes === undefined && params.headProof !== undefined) {
    if (params.headProof === null) {
      return makeMissingAnchor();
    }
    headProofMeta = {
      headSeq: params.headProof.headSeq,
      headDigest: params.headProof.headDigest,
    };
    try {
      otsBytes = decodeBase64Strict(params.headProof.otsBase64);
    } catch {
      return makeInvalidAnchor();
    }
  }

  if (otsBytes === null || otsBytes === undefined) {
    return makeMissingAnchor();
  }

  if (!SHA256_LOWERCASE_HEX_REGEX.test(headDigest)) {
    return makeInvalidAnchor();
  }

  if (headProofMeta !== undefined) {
    if (headProofMeta.headDigest !== headDigest) {
      return makeInvalidAnchor();
    }
    if (
      expectedHeadSeq !== undefined &&
      expectedHeadSeq !== null &&
      headProofMeta.headSeq !== expectedHeadSeq
    ) {
      return makeInvalidAnchor();
    }
  }

  let parsedOts;
  try {
    parsedOts = parseOtsFile(otsBytes);
  } catch {
    return makeInvalidAnchor();
  }

  if (parsedOts.fileHashOp !== 'sha256') {
    return makeInvalidAnchor();
  }

  const otsFileDigestHex = encodeHex(parsedOts.fileDigest);
  if (otsFileDigestHex !== headDigest) {
    return makeInvalidAnchor();
  }

  let commitments;
  try {
    commitments = extractOtsCommitments(parsedOts);
  } catch {
    return makeInvalidAnchor();
  }

  const pendingCalendars = [
    ...new Set(commitments.pendingAttestations.map((p) => p.uri)),
  ].sort(compareCodeUnits);

  const headersByHeight = new Map<number, BitcoinBlockHeaderRecord>();
  for (const rawHeader of headerList) {
    const parsedHeader = BitcoinBlockHeaderRecordSchema.safeParse(rawHeader);
    if (!parsedHeader.success) {
      return makeInvalidAnchor();
    }
    const existing = headersByHeight.get(parsedHeader.data.height);
    if (existing !== undefined) {
      if (
        existing.headerHex !== parsedHeader.data.headerHex ||
        existing.blockHash !== parsedHeader.data.blockHash
      ) {
        return makeInvalidAnchor();
      }
      continue;
    }
    headersByHeight.set(parsedHeader.data.height, parsedHeader.data);
  }

  if (commitments.bitcoinAttestations.length > 0) {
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
    const fetchFn: ExplorerFetchFn | undefined =
      options?.fetch ??
      (typeof globalThis.fetch === 'function'
        ? (input, init) => globalThis.fetch(input, init)
        : undefined);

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
        return makeInvalidAnchor();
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

      if (results.some((r) => r.status === 'conflict')) {
        return makeInvalidAnchor();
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

    return makeInvalidAnchor();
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

  return makeInvalidAnchor();
}
