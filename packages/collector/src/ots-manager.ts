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
export const OTS_MAX_PENDING_UPGRADE_QUERIES = 8 as const;
export const OTS_USER_AGENT = 'gitreceipt-collector/0.2.1' as const;

const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;
const HEADER_HEX_REGEX = /^[0-9a-f]{160}$/;
const COMMITMENT_HEX_REGEX = /^[0-9a-f]{2,128}$/;

const PRIVATE_OR_LOCAL_HOST_REGEX =
  /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+|169\.254\.\d+\.\d+|0\.\d+\.\d+\.\d+)$/i;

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
  if (parsed.search !== '' || parsed.hash !== '') {
    return false;
  }
  if (parsed.hostname.startsWith('[')) {
    // Reject all raw IPv6 bracketed literals (loopback, ULA, link-local, IPv4-mapped).
    return false;
  }
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (
    host.length === 0 ||
    !host.includes('.') ||
    host.includes('..') ||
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
      let pendingCount = 0;
      for (const item of evaluated) {
        if (item.attestation.type === 'bitcoin') {
          throw new Error(
            `Calendar unexpectedly returned Bitcoin attestation (height=${item.attestation.height}) on POST /digest`,
          );
        }
        if (item.attestation.type === 'pending') {
          if (!isSafePublicHttpsUrl(item.attestation.uri)) {
            throw new Error(`Calendar returned unsafe pending URI: "${item.attestation.uri}"`);
          }
          pendingCount += 1;
        }
      }
      if (pendingCount === 0) {
        throw new Error('Calendar returned OTS timestamp with zero pending attestations');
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

  // Incrementally merge validated calendar nodes so one oversized/malicious tree
  // cannot abort valid responses from other honest calendars.
  let merged: OtsTimestampNode | null = null;
  const mergedCalendars: string[] = [];
  for (let i = 0; i < validNodes.length; i += 1) {
    const node = validNodes[i]!;
    const cal = calendarsUsed[i] ?? 'unknown';
    try {
      merged = merged === null ? node : mergeOtsTimestamps([merged, node]);
      mergedCalendars.push(cal);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      warnings.push(`OTS_STAMP_MERGE_SKIPPED:${cal}:${msg}`);
    }
  }

  if (merged === null) {
    warnings.push('OTS_STAMP_ALL_CALENDARS_UNAVAILABLE');
    return {
      ok: false,
      otsBytes: null,
      file: null,
      calendarsUsed: [],
      warnings,
    };
  }

  let detachedFile: OtsDetachedTimestampFile;
  let otsBytes: Uint8Array;
  try {
    detachedFile = createDetachedOtsFile(digestBytes, merged, 'sha256');
    otsBytes = serializeOtsFile(detachedFile);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    warnings.push(`OTS_STAMP_SERIALIZE_FAILED:${msg}`);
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
    calendarsUsed: mergedCalendars,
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
  const newHeadersByHeight = new Map<number, BitcoinBlockHeaderRecord>();
  const knownHeaders = new Map<number, BitcoinBlockHeaderRecord>(params.existingHeaders);
  let confirmedHeight: number | null = null;

  async function resolveVerifiedHeader(
    height: number,
    expectedMerkleRootInternalHex: string,
  ): Promise<BitcoinBlockHeaderRecord | null> {
    const existingHeader = knownHeaders.get(height);
    if (existingHeader !== undefined) {
      const check = verifyBitcoinHeaderPow({
        header: existingHeader.headerHex,
        expectedBlockHash: existingHeader.blockHash,
        expectedMerkleRootInternalHex,
      });
      if (check.valid) {
        return existingHeader;
      }
    }

    const fetched = await fetchBitcoinHeaderForHeight({
      height,
      expectedMerkleRootInternalHex,
      ...(params.explorers !== undefined ? { explorers: params.explorers } : {}),
      fetchFn,
      timeoutMs,
    });
    warnings.push(...fetched.warnings);
    if (fetched.header !== null) {
      knownHeaders.set(height, fetched.header);
      newHeadersByHeight.set(height, fetched.header);
      return fetched.header;
    }
    return null;
  }

  if (commitments.bitcoinAttestations.length === 0 && commitments.pendingAttestations.length > 0) {
    const seenPairs = new Set<string>();
    let queryCount = 0;

    for (const pending of commitments.pendingAttestations) {
      const baseUri = pending.uri.replace(/\/+$/, '');
      if (!isSafePublicHttpsUrl(baseUri)) {
        warnings.push(`OTS_UNSAFE_PENDING_URI_SKIPPED:head-${params.headSeq}:${pending.uri}`);
        continue;
      }
      if (
        !COMMITMENT_HEX_REGEX.test(pending.commitmentHex) ||
        pending.commitmentHex.length % 2 !== 0
      ) {
        warnings.push(
          `OTS_INVALID_COMMITMENT_HEX_SKIPPED:head-${params.headSeq}:${pending.commitmentHex.slice(0, 32)}`,
        );
        continue;
      }

      const pairKey = `${baseUri}|${pending.commitmentHex}`;
      if (seenPairs.has(pairKey)) {
        continue;
      }
      if (queryCount >= OTS_MAX_PENDING_UPGRADE_QUERIES) {
        warnings.push(
          `OTS_UPGRADE_QUERY_CAP_REACHED:head-${params.headSeq}:cap=${OTS_MAX_PENDING_UPGRADE_QUERIES}`,
        );
        break;
      }
      seenPairs.add(pairKey);
      queryCount += 1;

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
        // Validate this calendar's response in isolation BEFORE committing it into `currentFile`
        // so one rogue calendar cannot poison `currentFile` with a bogus Bitcoin attestation or SSRF URI.
        const calNode = parseOtsTimestamp(calBytes);
        const commitmentBytes = decodeHexStrict(pending.commitmentHex);
        const calEvaluated = evaluateOtsTimestamp(commitmentBytes, calNode);
        if (calEvaluated.length === 0) {
          warnings.push(`OTS_UPGRADE_EMPTY_RESPONSE:head-${params.headSeq}:${baseUri}`);
          continue;
        }

        const calBitcoinAtts: { readonly height: number; readonly merkleRootInternalHex: string }[] =
          [];
        let calPendingCount = 0;
        let hasUnsafePendingUri = false;
        for (const ev of calEvaluated) {
          if (ev.attestation.type === 'bitcoin') {
            if (ev.commitment.byteLength !== 32) {
              hasUnsafePendingUri = true;
              break;
            }
            calBitcoinAtts.push({
              height: ev.attestation.height,
              merkleRootInternalHex: ev.commitmentHex,
            });
          } else if (ev.attestation.type === 'pending') {
            if (!isSafePublicHttpsUrl(ev.attestation.uri)) {
              warnings.push(
                `OTS_UPGRADE_UNSAFE_URI_REJECTED:head-${params.headSeq}:${baseUri}:${ev.attestation.uri}`,
              );
              hasUnsafePendingUri = true;
              break;
            }
            calPendingCount += 1;
          }
        }
        if (hasUnsafePendingUri) {
          continue;
        }
        if (calBitcoinAtts.length === 0 && calPendingCount === 0) {
          warnings.push(`OTS_UPGRADE_NO_VALID_ATTESTATIONS:head-${params.headSeq}:${baseUri}`);
          continue;
        }

        // If this calendar claims Bitcoin confirmation(s), EVERY claimed Bitcoin attestation
        // MUST pass local PoW + Merkle-root header verification BEFORE merging into `currentFile`.
        if (calBitcoinAtts.length > 0) {
          let allHeadersVerified = true;
          let minCalHeight: number | null = null;
          const candidateHeaders: BitcoinBlockHeaderRecord[] = [];
          for (const att of calBitcoinAtts) {
            const existingHeader = knownHeaders.get(att.height);
            let verifiedHeader: BitcoinBlockHeaderRecord | null = null;
            if (existingHeader !== undefined) {
              const check = verifyBitcoinHeaderPow({
                header: existingHeader.headerHex,
                expectedBlockHash: existingHeader.blockHash,
                expectedMerkleRootInternalHex: att.merkleRootInternalHex,
              });
              if (check.valid) {
                verifiedHeader = existingHeader;
              }
            }
            if (verifiedHeader === null) {
              const fetched = await fetchBitcoinHeaderForHeight({
                height: att.height,
                expectedMerkleRootInternalHex: att.merkleRootInternalHex,
                ...(params.explorers !== undefined ? { explorers: params.explorers } : {}),
                fetchFn,
                timeoutMs,
              });
              warnings.push(...fetched.warnings);
              if (fetched.header !== null) {
                verifiedHeader = fetched.header;
                candidateHeaders.push(fetched.header);
              }
            }
            if (verifiedHeader === null) {
              warnings.push(
                `OTS_UPGRADE_DEFERRED_NO_VERIFIED_HEADER:head-${params.headSeq}:height=${att.height}`,
              );
              allHeadersVerified = false;
              break;
            }
            if (minCalHeight === null || att.height < minCalHeight) {
              minCalHeight = att.height;
            }
          }
          if (!allHeadersVerified) {
            // Discard this calendar's unverified upgrade response; continue checking other honest calendars.
            continue;
          }
          const { file: candidateFile, upgraded } = upgradeOtsFileWithCalendarResponse(
            currentFile,
            pending.commitmentHex,
            calBytes,
          );
          if (upgraded) {
            currentFile = candidateFile;
            upgradedAny = true;
            for (const hdr of candidateHeaders) {
              knownHeaders.set(hdr.height, hdr);
              newHeadersByHeight.set(hdr.height, hdr);
            }
            if (minCalHeight !== null && (confirmedHeight === null || minCalHeight < confirmedHeight)) {
              confirmedHeight = minCalHeight;
            }
          }
        } else {
          const { file: candidateFile, upgraded } = upgradeOtsFileWithCalendarResponse(
            currentFile,
            pending.commitmentHex,
            calBytes,
          );
          if (upgraded) {
            currentFile = candidateFile;
            upgradedAny = true;
          }
        }
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        warnings.push(`OTS_UPGRADE_FAILED:head-${params.headSeq}:${baseUri}:${msg}`);
      }
    }

    if (upgradedAny) {
      commitments = extractOtsCommitments(currentFile);
    }
  } else if (commitments.bitcoinAttestations.length > 0) {
    // Existing `.ots` on disk already had Bitcoin attestation(s): ensure its earliest header is present & verified.
    const sortedAtts = [...commitments.bitcoinAttestations].sort((a, b) => a.height - b.height);
    for (const att of sortedAtts) {
      const verifiedHeader = await resolveVerifiedHeader(att.height, att.merkleRootInternalHex);
      if (verifiedHeader !== null) {
        confirmedHeight = att.height;
        break;
      }
    }
  }

  const finalBytes = upgradedAny ? serializeOtsFile(currentFile) : params.otsBytes;
  const otsChanged = upgradedAny && !bytesEqual(finalBytes, params.otsBytes);
  const newHeaders = [...newHeadersByHeight.values()].sort((a, b) => a.height - b.height);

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
