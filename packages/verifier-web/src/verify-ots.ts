import {
  DEFAULT_BITCOIN_EXPLORERS,
  extractOtsCommitments,
  parseOtsFile,
  verifyBitcoinHeaderPow,
  type BitcoinBlockHeaderRecord,
  type HeadProofEntry,
  type VerificationReport,
} from '@gitreceipt/protocol';

import { base64ToBytes, constantTimeEqual, hexToBytes } from './bytes.js';

export type TemporalAnchorDimension = VerificationReport['dimensions']['temporalAnchor'];

export interface ExplorerFetchResponse {
  readonly ok: boolean;
  readonly status: number;
  text(): Promise<string>;
}

export type ExplorerFetchFn = (
  input: string,
  init?: { readonly signal?: AbortSignal },
) => Promise<ExplorerFetchResponse>;

export interface VerifyTemporalAnchorOptions {
  /** Force offline verification (no Bitcoin explorer network lookups; PoW-only => `confirmed_offline`). */
  readonly offline?: boolean;
  /** Optional injectable fetch implementation for explorer cross-check. Defaults to `globalThis.fetch`. */
  readonly fetch?: ExplorerFetchFn;
  /** Bitcoin explorer Esplora API bases. Defaults to `DEFAULT_BITCOIN_EXPLORERS`. */
  readonly explorers?: readonly string[];
  /** Timeout per explorer HTTP request in milliseconds. Defaults to `10_000`. */
  readonly explorerTimeoutMs?: number;
  /** Minimum independent agreeing explorers required for `confirmed` status. Defaults to `2`. */
  readonly minExplorerConfirmations?: number;
}

export interface TemporalAnchorVerificationResult {
  readonly dimension: TemporalAnchorDimension;
  readonly warnings: readonly string[];
}

const DEFAULT_EXPLORER_TIMEOUT_MS = 10_000;
const HEX_64_REGEX = /^[0-9a-f]{64}$/;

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
  };
}

function makeInvalidAnchor(extraWarnings: readonly string[] = []): TemporalAnchorVerificationResult {
  return {
    dimension: {
      status: 'invalid',
      bitcoinBlockHeight: null,
      bitcoinBlockTime: null,
      coversFullBundle: false,
      blockHeaderSource: 'unverified_header',
    },
    warnings: ['TEMPORAL_ANCHOR_INVALID', ...extraWarnings],
  };
}

async function fetchExplorerBlockHashAtHeight(params: {
  readonly explorerBaseUrl: string;
  readonly height: number;
  readonly fetchFn: ExplorerFetchFn;
  readonly timeoutMs: number;
}): Promise<{ readonly ok: true; readonly blockHash: string } | { readonly ok: false }> {
  const base = params.explorerBaseUrl.replace(/\/+$/, '');
  const url = `${base}/block-height/${params.height}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs);
  try {
    const res = await params.fetchFn(url, { signal: controller.signal });
    if (!res.ok) {
      return { ok: false };
    }
    const text = (await res.text()).trim().toLowerCase();
    if (!HEX_64_REGEX.test(text)) {
      return { ok: false };
    }
    return { ok: true, blockHash: text };
  } catch {
    return { ok: false };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Verify an OpenTimestamps anchor (`HeadProofEntry` + optional `BitcoinBlockHeaderRecord[]`)
 * against a ledger head's canonical `headDigest` (`SHA-256(UTF8(JCS(head.bundle)))`).
 */
export async function verifyTemporalAnchor(params: {
  readonly headDigest: string;
  readonly expectedHeadSeq?: number | null;
  readonly headProof: HeadProofEntry | null | undefined;
  readonly blockHeaders?: readonly BitcoinBlockHeaderRecord[];
  readonly options?: VerifyTemporalAnchorOptions;
}): Promise<TemporalAnchorVerificationResult> {
  const { headDigest, expectedHeadSeq, headProof, blockHeaders = [], options = {} } = params;

  if (headProof === undefined || headProof === null) {
    return makeMissingAnchor();
  }

  if (headProof.headDigest !== headDigest) {
    return makeInvalidAnchor();
  }

  if (
    expectedHeadSeq !== undefined &&
    expectedHeadSeq !== null &&
    headProof.headSeq !== expectedHeadSeq
  ) {
    return makeInvalidAnchor();
  }

  let otsBytes: Uint8Array;
  try {
    otsBytes = base64ToBytes(headProof.otsBase64);
  } catch {
    return makeInvalidAnchor();
  }

  let otsFile;
  try {
    otsFile = parseOtsFile(otsBytes);
  } catch {
    return makeInvalidAnchor();
  }

  if (otsFile.fileHashOp !== 'sha256') {
    return makeInvalidAnchor();
  }

  let expectedDigestBytes: Uint8Array;
  try {
    expectedDigestBytes = hexToBytes(headDigest);
  } catch {
    return makeInvalidAnchor();
  }

  if (!constantTimeEqual(otsFile.fileDigest, expectedDigestBytes)) {
    return makeInvalidAnchor();
  }

  let commitments;
  try {
    commitments = extractOtsCommitments(otsFile);
  } catch {
    return makeInvalidAnchor();
  }

  // Case 1: One or more Bitcoin block header attestations present in `.ots`
  if (commitments.bitcoinAttestations.length > 0) {
    const sortedAttestations = [...commitments.bitcoinAttestations].sort(
      (a, b) => a.height - b.height,
    );

    const headersByHeight = new Map<number, BitcoinBlockHeaderRecord>();
    for (const hdr of blockHeaders) {
      const existing = headersByHeight.get(hdr.height);
      if (existing !== undefined) {
        if (existing.headerHex !== hdr.headerHex || existing.blockHash !== hdr.blockHash) {
          return makeInvalidAnchor();
        }
      } else {
        headersByHeight.set(hdr.height, hdr);
      }
    }

    let matchedAttestation: {
      readonly height: number;
      readonly timestampIso: string;
      readonly blockHash: string;
    } | null = null;
    let sawMissingHeader = false;

    for (const att of sortedAttestations) {
      const hdr = headersByHeight.get(att.height);
      if (hdr === undefined) {
        sawMissingHeader = true;
        continue;
      }

      const pow = verifyBitcoinHeaderPow({
        header: hdr.headerHex,
        expectedBlockHash: hdr.blockHash,
        expectedMerkleRootInternalHex: att.merkleRootInternalHex,
      });

      if (!pow.valid || pow.header === null) {
        return makeInvalidAnchor();
      }

      matchedAttestation = {
        height: att.height,
        timestampIso: pow.header.timestampIso,
        blockHash: pow.header.blockHashDisplayHex,
      };
      break;
    }

    if (matchedAttestation === null) {
      // Bitcoin attestation present in `.ots`, but no valid matching 80-byte block header was provided
      return sawMissingHeader ? makeInvalidAnchor() : makeInvalidAnchor();
    }

    if (options.offline === true) {
      return {
        dimension: {
          status: 'confirmed_offline',
          bitcoinBlockHeight: matchedAttestation.height,
          bitcoinBlockTime: matchedAttestation.timestampIso,
          coversFullBundle: true,
          blockHeaderSource: 'offline_pow',
          bitcoinBlockHash: matchedAttestation.blockHash,
        },
        warnings: ['ANCHOR_OFFLINE_POW_ONLY'],
      };
    }

    const fetchFn: ExplorerFetchFn | undefined =
      options.fetch ??
      (typeof globalThis.fetch === 'function'
        ? (input, init) => globalThis.fetch(input, init)
        : undefined);

    if (fetchFn === undefined) {
      return {
        dimension: {
          status: 'confirmed_offline',
          bitcoinBlockHeight: matchedAttestation.height,
          bitcoinBlockTime: matchedAttestation.timestampIso,
          coversFullBundle: true,
          blockHeaderSource: 'offline_pow',
          bitcoinBlockHash: matchedAttestation.blockHash,
        },
        warnings: ['ANCHOR_OFFLINE_POW_ONLY'],
      };
    }

    const explorers = options.explorers ?? DEFAULT_BITCOIN_EXPLORERS;
    const timeoutMs = options.explorerTimeoutMs ?? DEFAULT_EXPLORER_TIMEOUT_MS;
    const minConfirmations = Math.max(1, options.minExplorerConfirmations ?? 2);

    const results = await Promise.all(
      explorers.map(async (explorerBaseUrl) => ({
        explorerBaseUrl,
        result: await fetchExplorerBlockHashAtHeight({
          explorerBaseUrl,
          height: matchedAttestation.height,
          fetchFn,
          timeoutMs,
        }),
      })),
    );

    const confirmedExplorers: string[] = [];
    for (const { explorerBaseUrl, result } of results) {
      if (!result.ok) {
        continue;
      }
      if (result.blockHash !== matchedAttestation.blockHash) {
        // Online explorer explicitly disagrees on the canonical block hash at this height -> invalid!
        return makeInvalidAnchor();
      }
      confirmedExplorers.push(explorerBaseUrl);
    }

    if (confirmedExplorers.length >= minConfirmations) {
      return {
        dimension: {
          status: 'confirmed',
          bitcoinBlockHeight: matchedAttestation.height,
          bitcoinBlockTime: matchedAttestation.timestampIso,
          coversFullBundle: true,
          blockHeaderSource: 'public_esplora_api',
          bitcoinBlockHash: matchedAttestation.blockHash,
          confirmedExplorers,
        },
        warnings: [],
      };
    }

    return {
      dimension: {
        status: 'confirmed_offline',
        bitcoinBlockHeight: matchedAttestation.height,
        bitcoinBlockTime: matchedAttestation.timestampIso,
        coversFullBundle: true,
        blockHeaderSource: 'offline_pow',
        bitcoinBlockHash: matchedAttestation.blockHash,
        ...(confirmedExplorers.length > 0 ? { confirmedExplorers } : {}),
      },
      warnings: ['ANCHOR_OFFLINE_POW_ONLY'],
    };
  }

  // Case 2: Valid pending calendar attestations only
  if (commitments.pendingAttestations.length > 0) {
    const pendingCalendars: string[] = [];
    const seen = new Set<string>();
    for (const p of commitments.pendingAttestations) {
      if (!seen.has(p.uri)) {
        seen.add(p.uri);
        pendingCalendars.push(p.uri);
      }
    }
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
    };
  }

  return makeInvalidAnchor();
}
