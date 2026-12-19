import {
  BitcoinBlockHeaderRecordSchema,
  DEFAULT_BITCOIN_EXPLORERS,
  DEFAULT_OTS_CALENDARS,
  OTS_MAX_FILE_BYTES,
  SCHEMA_URIS,
  createDetachedOtsFile,
  decodeHexStrict,
  encodeHex,
  evaluateOtsTimestamp,
  extractOtsCommitments,
  mergeOtsTimestamps,
  parseOtsFile,
  parseOtsTimestamp,
  serializeOtsFile,
  upgradeOtsFileWithCalendarResponse,
  verifyBitcoinHeaderPow,
  type BitcoinBlockHeaderRecord,
  type HeadProofEntry,
  type OtsDetachedTimestampFile,
  type OtsTimestampNode,
} from '@gitreceipt/protocol';

import type { FetchLike } from './github-client.js';

export const OTS_CALENDAR_TIMEOUT_MS = 10_000 as const;
export const OTS_EXPLORER_TIMEOUT_MS = 10_000 as const;
export const OTS_MIN_STAMP_CALENDARS = 2 as const;
export const OTS_USER_AGENT = 'gitreceipt-collector/0.2.0' as const;

const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;
const HEADER_HEX_REGEX = /^[0-9a-f]{160}$/;

const PRIVATE_OR_LOCAL_HOST_REGEX =
  /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+|169\.254\.\d+\.\d+|0\.\d+\.\d+\.\d+|\[::1\]|\[::\]|\[::ffff:.*\]|\[fc[0-9a-f]{2}:.*\]|\[fd[0-9a-f]{2}:.*\]|\[fe[89ab][0-9a-f]:.*\])$/i;

const EXPLORER_MAX_TEXT_BYTES = 1024;
const UTF8_DECODER = new TextDecoder();

/**
 * Validate that a calendar or explorer URL is a safe public HTTPS endpoint
 * (defense-in-depth against SSRF from untrusted `.ots` PendingAttestation URIs).
 */
export function isSafePublicHttpsUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') {
    return false;
  }
  if (parsed.port !== '' && parsed.port !== '443') {
    return false;
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host.length === 0 ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost')
  ) {
    return false;
  }
  if (PRIVATE_OR_LOCAL_HOST_REGEX.test(host)) {
    return false;
  }
  return true;
}

async function readResponseBytesBounded(
  response: Response,
  maxBytes: number,
): Promise<Uint8Array> {
  const contentLengthRaw = response.headers.get('content-length');
  if (contentLengthRaw !== null && /^\d+$/.test(contentLengthRaw.trim())) {
    if (Number(contentLengthRaw.trim()) > maxBytes) {
      try {
        await response.body?.cancel();
      } catch {
        // Ignore stream cancel errors.
      }
      throw new Error(`OTS response exceeds max size (${maxBytes} bytes)`);
    }
  }

  if (response.body === null) {
    const buf = await response.arrayBuffer();
    if (buf.byteLength > maxBytes) {
      throw new Error(`OTS response exceeds max size (${maxBytes} bytes)`);
    }
    return new Uint8Array(buf);
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (value === undefined) {
        continue;
      }
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(`OTS response exceeds max size (${maxBytes} bytes)`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function createTimeoutInit(timeoutMs: number): { readonly signal?: AbortSignal } {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return { signal: AbortSignal.timeout(timeoutMs) };
  }
  return {};
}

export interface StampHeadDigestParams {
  readonly headDigest: string;
  readonly calendars?: readonly string[];
  readonly fetchFn?: FetchLike;
  readonly timeoutMs?: number;
}

export interface StampHeadDigestResult {
  readonly ok: boolean;
  readonly otsBytes: Uint8Array | null;
  readonly file: OtsDetachedTimestampFile | null;
  readonly calendarsUsed: readonly string[];
  readonly warnings: readonly string[];
}

/**
 * Submit a 32-byte `headDigest` to public OpenTimestamps calendars (`POST /digest`),
 * parse and validate each response strictly, and merge >=2 (or any available) calendar
 * trees into one standard detached `.ots` file (D1).
 *
 * Non-fatal: calendar timeouts, HTTP errors, or malformed responses are collected in
 * `warnings` and NEVER throw or block ledger publication.
 */
export async function stampHeadDigest(
  params: StampHeadDigestParams,
): Promise<StampHeadDigestResult> {
  const digestBytes = decodeHexStrict(params.headDigest.toLowerCase(), 32);
  const calendars = params.calendars ?? DEFAULT_OTS_CALENDARS;
  const fetchFn = params.fetchFn ?? globalThis.fetch;
  const timeoutMs = params.timeoutMs ?? OTS_CALENDAR_TIMEOUT_MS;

  const warnings: string[] = [];
  const validNodes: OtsTimestampNode[] = [];
  const calendarsUsed: string[] = [];

  const outcomes = await Promise.allSettled(
    calendars.map(async (calendarBase) => {
      const base = calendarBase.replace(/\/+$/, '');
      if (!isSafePublicHttpsUrl(base)) {
        throw new Error(`Unsafe calendar URL rejected: "${calendarBase}"`);
      }
      const url = `${base}/digest`;
      const response = await fetchFn(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/vnd.opentimestamps.v1',
          'User-Agent': OTS_USER_AGENT,
        },
        body: Buffer.from(digestBytes),
        redirect: 'error',
        ...createTimeoutInit(timeoutMs),
      });
      if (!response.ok) {
        try {
          await response.body?.cancel();
        } catch {
          // Ignore cancel errors.
        }
        throw new Error(`HTTP ${response.status}`);
      }
      const rawBytes = await readResponseBytesBounded(response, OTS_MAX_FILE_BYTES);
      const parsedNode = parseOtsTimestamp(rawBytes);
      const evaluated = evaluateOtsTimestamp(digestBytes, parsedNode);
      if (evaluated.length === 0) {
        throw new Error('Calendar returned OTS timestamp with zero attestations');
      }
      return { calendarBase: base, node: parsedNode };
    }),
  );

  for (let i = 0; i < outcomes.length; i += 1) {
    const outcome = outcomes[i];
    const cal = calendars[i] ?? 'unknown';
    if (outcome === undefined) {
      continue;
    }
    if (outcome.status === 'fulfilled') {
      validNodes.push(outcome.value.node);
      calendarsUsed.push(outcome.value.calendarBase);
    } else {
      const reason =
        outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason);
      warnings.push(`OTS_STAMP_CALENDAR_FAILED:${cal}:${reason}`);
    }
  }

  if (validNodes.length === 0) {
    warnings.push('OTS_STAMP_ALL_CALENDARS_UNAVAILABLE');
    return {
      ok: false,
      otsBytes: null,
      file: null,
      calendarsUsed,
      warnings,
    };
  }

  if (validNodes.length < OTS_MIN_STAMP_CALENDARS) {
    warnings.push(`OTS_STAMP_SINGLE_CALENDAR_ONLY:${calendarsUsed.join(',')}`);
  }

  let merged: OtsTimestampNode;
  let detachedFile: OtsDetachedTimestampFile;
  let otsBytes: Uint8Array;
  try {
    merged = mergeOtsTimestamps(validNodes);
    detachedFile = createDetachedOtsFile(digestBytes, merged, 'sha256');
    otsBytes = serializeOtsFile(detachedFile);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    warnings.push(`OTS_STAMP_MERGE_FAILED:${msg}`);
    return {
      ok: false,
      otsBytes: null,
      file: null,
      calendarsUsed: [],
      warnings,
    };
  }

  return {
    ok: true,
    otsBytes,
    file: detachedFile,
    calendarsUsed,
    warnings,
  };
}

export interface FetchBitcoinHeaderParams {
  readonly height: number;
  readonly expectedMerkleRootInternalHex: string;
  readonly explorers?: readonly string[];
  readonly fetchFn?: FetchLike;
  readonly timeoutMs?: number;
}

export interface FetchBitcoinHeaderResult {
  readonly header: BitcoinBlockHeaderRecord | null;
  readonly explorersConfirmed: readonly string[];
  readonly warnings: readonly string[];
}

/**
 * Fetch and locally PoW-verify an 80-byte Bitcoin block header at `height` from public
 * Esplora explorers (`mempool.space`, `blockstream.info`). Rejects any explorer whose
 * header fails PoW, fails Merkle root binding, or conflicts on `blockHash`.
 *
 * Non-fatal: explorer failures return `header: null` with warnings.
 */
export async function fetchBitcoinHeaderForHeight(
  params: FetchBitcoinHeaderParams,
): Promise<FetchBitcoinHeaderResult> {
  const { height, expectedMerkleRootInternalHex } = params;
  const explorers = params.explorers ?? DEFAULT_BITCOIN_EXPLORERS;
  const fetchFn = params.fetchFn ?? globalThis.fetch;
  const timeoutMs = params.timeoutMs ?? OTS_EXPLORER_TIMEOUT_MS;
  const warnings: string[] = [];

  if (!Number.isSafeInteger(height) || height < 0) {
    return {
      header: null,
      explorersConfirmed: [],
      warnings: [`OTS_INVALID_BLOCK_HEIGHT:${String(height)}`],
    };
  }

  const settled = await Promise.allSettled(
    explorers.map(async (explorerBase) => {
      const base = explorerBase.replace(/\/+$/, '');
      if (!isSafePublicHttpsUrl(base)) {
        throw new Error(`Unsafe explorer URL rejected: "${explorerBase}"`);
      }

      const hashRes = await fetchFn(`${base}/block-height/${height}`, {
        method: 'GET',
        headers: { 'User-Agent': OTS_USER_AGENT },
        redirect: 'error',
        ...createTimeoutInit(timeoutMs),
      });
      if (!hashRes.ok) {
        try {
          await hashRes.body?.cancel();
        } catch {
          // Ignore cancel errors.
        }
        throw new Error(`block-height HTTP ${hashRes.status}`);
      }
      const hashBytes = await readResponseBytesBounded(hashRes, EXPLORER_MAX_TEXT_BYTES);
      const blockHash = UTF8_DECODER.decode(hashBytes).trim().toLowerCase();
      if (!SHA256_HEX_REGEX.test(blockHash)) {
        throw new Error(`Invalid blockHash "${blockHash.slice(0, 32)}"`);
      }

      const headerRes = await fetchFn(`${base}/block/${blockHash}/header`, {
        method: 'GET',
        headers: { 'User-Agent': OTS_USER_AGENT },
        redirect: 'error',
        ...createTimeoutInit(timeoutMs),
      });
      if (!headerRes.ok) {
        try {
          await headerRes.body?.cancel();
        } catch {
          // Ignore cancel errors.
        }
        throw new Error(`block header HTTP ${headerRes.status}`);
      }
      const headerRawBytes = await readResponseBytesBounded(headerRes, EXPLORER_MAX_TEXT_BYTES);
      const headerHex = UTF8_DECODER.decode(headerRawBytes).trim().toLowerCase();
      if (!HEADER_HEX_REGEX.test(headerHex)) {
        throw new Error(`Invalid 80-byte headerHex length (${headerHex.length})`);
      }

      const pow = verifyBitcoinHeaderPow({
        header: headerHex,
        expectedBlockHash: blockHash,
        expectedMerkleRootInternalHex: expectedMerkleRootInternalHex.toLowerCase(),
      });
      if (!pow.valid) {
        throw new Error(`Header PoW/Merkle verification failed: ${pow.reason ?? 'unknown'}`);
      }

      const record = BitcoinBlockHeaderRecordSchema.parse({
        schema: SCHEMA_URIS.bitcoinHeader,
        height,
        headerHex,
        blockHash,
      });
      return { explorer: base, record };
    }),
  );

  const validRecords: { readonly explorer: string; readonly record: BitcoinBlockHeaderRecord }[] =
    [];
  for (let i = 0; i < settled.length; i += 1) {
    const outcome = settled[i];
    const explorer = explorers[i] ?? 'unknown';
    if (outcome === undefined) {
      continue;
    }
    if (outcome.status === 'fulfilled') {
      validRecords.push(outcome.value);
    } else {
      const reason =
        outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason);
      warnings.push(`OTS_EXPLORER_HEADER_FAILED:${explorer}:${reason}`);
    }
  }

  if (validRecords.length === 0) {
    return {
      header: null,
      explorersConfirmed: [],
      warnings,
    };
  }

  // Ensure all responding explorers agree on the exact blockHash & headerHex (no chain-split ambiguity).
  const first = validRecords[0]!.record;
  for (const item of validRecords.slice(1)) {
    if (
      item.record.blockHash !== first.blockHash ||
      item.record.headerHex !== first.headerHex
    ) {
      warnings.push(
        `OTS_EXPLORER_HEADER_CONFLICT:height=${height}:${first.blockHash}!=${item.record.blockHash}`,
      );
      return {
        header: null,
        explorersConfirmed: [],
        warnings,
      };
    }
  }

  return {
    header: first,
    explorersConfirmed: validRecords.map((r) => r.explorer),
    warnings,
  };
}

export interface UpgradePendingOtsProofParams {
  readonly headSeq: number;
  readonly otsBytes: Uint8Array;
  readonly expectedHeadDigest?: string;
  readonly existingHeaders: ReadonlyMap<number, BitcoinBlockHeaderRecord>;
  readonly explorers?: readonly string[];
  readonly fetchFn?: FetchLike;
  readonly timeoutMs?: number;
}

export interface UpgradePendingOtsProofResult {
  readonly otsBytes: Uint8Array;
  readonly otsChanged: boolean;
  readonly status: 'pending' | 'confirmed';
  readonly bitcoinBlockHeight: number | null;
  readonly newHeaders: readonly BitcoinBlockHeaderRecord[];
  readonly warnings: readonly string[];
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) {
    return false;
  }
  for (let i = 0; i < a.byteLength; i += 1) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

/**
 * Attempt to upgrade a pending `proofs/head-<headSeq>.ots` file via its embedded
 * `PendingAttestation` calendar URIs (`GET <uri>/timestamp/<commitmentHex>`).
 * When a `BitcoinBlockHeaderAttestation` is present, ensures a PoW-validated 80-byte
 * block header exists for `proofs/headers/<height>.json`.
 *
 * Non-fatal: calendar 404 (still pending), timeouts, or malformed responses emit warnings
 * and return the original `.ots` unchanged.
 */
export async function upgradePendingOtsProof(
  params: UpgradePendingOtsProofParams,
): Promise<UpgradePendingOtsProofResult> {
  const fetchFn = params.fetchFn ?? globalThis.fetch;
  const timeoutMs = params.timeoutMs ?? OTS_CALENDAR_TIMEOUT_MS;
  const warnings: string[] = [];

  let currentFile: OtsDetachedTimestampFile;
  try {
    currentFile = parseOtsFile(params.otsBytes);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    return {
      otsBytes: params.otsBytes,
      otsChanged: false,
      status: 'pending',
      bitcoinBlockHeight: null,
      newHeaders: [],
      warnings: [`OTS_PARSE_EXISTING_FAILED:head-${params.headSeq}:${msg}`],
    };
  }

  if (
    params.expectedHeadDigest !== undefined &&
    encodeHex(currentFile.fileDigest) !== params.expectedHeadDigest.toLowerCase()
  ) {
    return {
      otsBytes: params.otsBytes,
      otsChanged: false,
      status: 'pending',
      bitcoinBlockHeight: null,
      newHeaders: [],
      warnings: [
        `OTS_DIGEST_MISMATCH:head-${params.headSeq}:expected=${params.expectedHeadDigest.toLowerCase()},got=${encodeHex(currentFile.fileDigest)}`,
      ],
    };
  }

  let commitments = extractOtsCommitments(currentFile);
  let upgradedAny = false;

  if (commitments.bitcoinAttestations.length === 0 && commitments.pendingAttestations.length > 0) {
    for (const pending of commitments.pendingAttestations) {
      const baseUri = pending.uri.replace(/\/+$/, '');
      if (!isSafePublicHttpsUrl(baseUri)) {
        warnings.push(`OTS_UNSAFE_PENDING_URI_SKIPPED:head-${params.headSeq}:${pending.uri}`);
        continue;
      }

      const url = `${baseUri}/timestamp/${pending.commitmentHex}`;
      try {
        const res = await fetchFn(url, {
          method: 'GET',
          headers: {
            Accept: 'application/vnd.opentimestamps.v1',
            'User-Agent': OTS_USER_AGENT,
          },
          redirect: 'error',
          ...createTimeoutInit(timeoutMs),
        });

        if (res.status === 404) {
          // 404 is normal: commitment is still waiting for a Bitcoin block confirmation.
          try {
            await res.body?.cancel();
          } catch {
            // Ignore cancel errors.
          }
          continue;
        }

        if (!res.ok) {
          try {
            await res.body?.cancel();
          } catch {
            // Ignore cancel errors.
          }
          warnings.push(`OTS_UPGRADE_HTTP_ERROR:head-${params.headSeq}:${baseUri}:HTTP ${res.status}`);
          continue;
        }

        const calBytes = await readResponseBytesBounded(res, OTS_MAX_FILE_BYTES);
        const { file: nextFile, upgraded } = upgradeOtsFileWithCalendarResponse(
          currentFile,
          pending.commitmentHex,
          calBytes,
        );
        if (upgraded) {
          currentFile = nextFile;
          upgradedAny = true;
        }
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        warnings.push(`OTS_UPGRADE_FAILED:head-${params.headSeq}:${baseUri}:${msg}`);
      }
    }

    if (upgradedAny) {
      commitments = extractOtsCommitments(currentFile);
    }
  }

  const newHeaders: BitcoinBlockHeaderRecord[] = [];
  let confirmedHeight: number | null = null;

  if (commitments.bitcoinAttestations.length > 0) {
    // Pick the earliest (lowest height) Bitcoin attestation with a PoW-verified header.
    const sortedAtts = [...commitments.bitcoinAttestations].sort((a, b) => a.height - b.height);

    for (const att of sortedAtts) {
      const existingHeader = params.existingHeaders.get(att.height);
      if (existingHeader !== undefined) {
        const check = verifyBitcoinHeaderPow({
          header: existingHeader.headerHex,
          expectedBlockHash: existingHeader.blockHash,
          expectedMerkleRootInternalHex: att.merkleRootInternalHex,
        });
        if (check.valid) {
          confirmedHeight = att.height;
          break;
        }
      }

      const fetched = await fetchBitcoinHeaderForHeight({
        height: att.height,
        expectedMerkleRootInternalHex: att.merkleRootInternalHex,
        ...(params.explorers !== undefined ? { explorers: params.explorers } : {}),
        fetchFn,
        timeoutMs,
      });
      warnings.push(...fetched.warnings);
      if (fetched.header !== null) {
        newHeaders.push(fetched.header);
        confirmedHeight = att.height;
        break;
      }
    }

    // Atomic upgrade invariant: never persist a newly upgraded `.ots` containing a
    // BitcoinBlockHeaderAttestation without a matching PoW-verified 80-byte header
    // (otherwise offline verifiers fail closed with missing_block_header). Defer to next run.
    if (confirmedHeight === null && upgradedAny) {
      warnings.push(
        `OTS_UPGRADE_DEFERRED_NO_VERIFIED_HEADER:head-${params.headSeq}:height=${sortedAtts[0]!.height}`,
      );
      return {
        otsBytes: params.otsBytes,
        otsChanged: false,
        status: 'pending',
        bitcoinBlockHeight: null,
        newHeaders: [],
        warnings,
      };
    }
  }

  const finalBytes = upgradedAny ? serializeOtsFile(currentFile) : params.otsBytes;
  const otsChanged = upgradedAny && !bytesEqual(finalBytes, params.otsBytes);

  return {
    otsBytes: finalBytes,
    otsChanged,
    status: confirmedHeight !== null ? 'confirmed' : 'pending',
    bitcoinBlockHeight: confirmedHeight,
    newHeaders,
    warnings,
  };
}

/**
 * Summarize a stored `.ots` proof binary into a `HeadProofEntry` for `snapshot-bundle.json` v0.2.
 */
export function buildHeadProofEntry(
  headSeq: number,
  otsBytes: Uint8Array,
): HeadProofEntry {
  const parsed = parseOtsFile(otsBytes);
  const headDigest = encodeHex(parsed.fileDigest);
  const commitments = extractOtsCommitments(parsed);
  const sortedHeights = [...commitments.bitcoinAttestations]
    .map((a) => a.height)
    .sort((a, b) => a - b);
  const earliestHeight = sortedHeights[0] ?? null;

  return {
    headSeq,
    headDigest,
    otsBase64: Buffer.from(otsBytes).toString('base64'),
    status: earliestHeight !== null ? 'confirmed' : 'pending',
    bitcoinBlockHeight: earliestHeight,
  };
}
