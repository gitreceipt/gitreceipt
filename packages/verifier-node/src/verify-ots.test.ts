import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it, vi } from 'vitest';

import {
  createDetachedOtsFile,
  decodeHexStrict,
  parseOtsFile,
  serializeOtsFile,
  sha256Hex,
  type BitcoinBlockHeaderRecord,
} from '@gitreceipt/protocol';

import {
  decodeBase64Strict,
  verifyTemporalAnchor,
  type FetchLike,
} from './verify-ots.js';

const srcDir = dirname(fileURLToPath(import.meta.url));
const fixturesOtsDir = resolve(srcDir, '..', '..', '..', 'fixtures', 'conformance', 'ots');

const helloWorldTxt = readFileSync(resolve(fixturesOtsDir, 'hello-world.txt'));
const helloWorldDigest = sha256Hex(helloWorldTxt);
const helloWorldOts = new Uint8Array(readFileSync(resolve(fixturesOtsDir, 'hello-world.txt.ots')));
const rawHeader358391 = JSON.parse(
  readFileSync(resolve(fixturesOtsDir, 'bitcoin-header-358391.json'), 'utf8'),
) as { height: number; headerHex: string; blockHash: string };
const header358391: BitcoinBlockHeaderRecord = {
  height: rawHeader358391.height,
  headerHex: rawHeader358391.headerHex,
  blockHash: rawHeader358391.blockHash,
};

const sandboxHeadDigest =
  '5d04fb9bbcff82da68365b160d1f1671617ae022df5a72c28945ce0cbf9dadee';
const sandboxPendingOts = new Uint8Array(
  readFileSync(resolve(fixturesOtsDir, 'sandbox-head-1-pending.ots')),
);

const twoCalendarsTxt = readFileSync(resolve(fixturesOtsDir, 'two-calendars.txt'));
const twoCalendarsDigest = sha256Hex(twoCalendarsTxt);
const twoCalendarsOts = new Uint8Array(
  readFileSync(resolve(fixturesOtsDir, 'two-calendars.txt.ots')),
);

function makeExplorerFetch(responses: Record<string, { status: number; body: string } | 'throw'>): FetchLike {
  return async (input) => {
    const url = String(input);
    const match = Object.entries(responses).find(([prefix]) => url.startsWith(prefix));
    if (match === undefined) {
      return new Response('not found', { status: 404 });
    }
    const spec = match[1];
    if (spec === 'throw') {
      throw new Error('network error');
    }
    return new Response(spec.body, { status: spec.status });
  };
}

describe('decodeBase64Strict', () => {
  it('decodes valid RFC 4648 base64 and rejects whitespace/garbage/empty', () => {
    expect(Buffer.from(decodeBase64Strict('aGVsbG8=')).toString('utf8')).toBe('hello');
    expect(() => decodeBase64Strict('')).toThrow();
    expect(() => decodeBase64Strict('not!valid@base64')).toThrow();
    expect(() => decodeBase64Strict('aGVs bG8=')).toThrow();
  });
});

describe('verifyTemporalAnchor (OpenTimestamps + Bitcoin PoW + multi-explorer cross-check)', () => {
  it('returns missing + NO_TEMPORAL_ANCHOR when no .ots proof is provided', async () => {
    const res = await verifyTemporalAnchor({
      headDigest: helloWorldDigest,
      otsBytes: null,
    });
    expect(res.confirmedBitcoinHeight).toBeNull();
    expect(res.warnings).toEqual(['NO_TEMPORAL_ANCHOR']);
    expect(res.dimension).toEqual({
      status: 'missing',
      bitcoinBlockHeight: null,
      bitcoinBlockTime: null,
      coversFullBundle: false,
      blockHeaderSource: 'unverified_header',
    });
  });

  it('verifies real Bitcoin mainnet block #358391 online across >=2 explorers as confirmed', async () => {
    const fetchMock = vi.fn<FetchLike>(
      makeExplorerFetch({
        'https://mempool.space/api/block-height/358391': {
          status: 200,
          body: `${header358391.blockHash}\n`,
        },
        'https://blockstream.info/api/block-height/358391': {
          status: 200,
          body: header358391.blockHash,
        },
      }),
    );

    const res = await verifyTemporalAnchor({
      headDigest: helloWorldDigest,
      otsBytes: helloWorldOts,
      headers: [header358391],
      options: { fetch: fetchMock },
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(res.confirmedBitcoinHeight).toBe(358391);
    expect(res.warnings).toEqual([]);
    expect(res.dimension).toEqual({
      status: 'confirmed',
      bitcoinBlockHeight: 358391,
      bitcoinBlockTime: '2015-05-28T15:41:18.000Z',
      coversFullBundle: true,
      blockHeaderSource: 'public_esplora_api',
      bitcoinBlockHash: header358391.blockHash,
      confirmedExplorers: ['https://blockstream.info/api', 'https://mempool.space/api'],
    });
  });

  it('verifies real Bitcoin mainnet block #358391 offline as confirmed_offline without calling fetch', async () => {
    const fetchMock = vi.fn<FetchLike>(async () => {
      throw new Error('fetch must not be called in offline mode');
    });

    const res = await verifyTemporalAnchor({
      headDigest: helloWorldDigest,
      otsBytes: helloWorldOts,
      headers: [header358391],
      options: { offline: true, fetch: fetchMock },
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.confirmedBitcoinHeight).toBeNull();
    expect(res.warnings).toEqual(['ANCHOR_OFFLINE_POW_ONLY']);
    expect(res.dimension).toEqual({
      status: 'confirmed_offline',
      bitcoinBlockHeight: 358391,
      bitcoinBlockTime: '2015-05-28T15:41:18.000Z',
      coversFullBundle: true,
      blockHeaderSource: 'offline_pow',
      bitcoinBlockHash: header358391.blockHash,
    });
  });

  it('downgrades to confirmed_offline when only 1 of 2 explorers is reachable', async () => {
    const fetchMock = makeExplorerFetch({
      'https://mempool.space/api/block-height/358391': {
        status: 200,
        body: header358391.blockHash,
      },
      'https://blockstream.info/api/block-height/358391': 'throw',
    });

    const res = await verifyTemporalAnchor({
      headDigest: helloWorldDigest,
      otsBytes: helloWorldOts,
      headers: [header358391],
      options: { fetch: fetchMock },
    });

    expect(res.dimension.status).toBe('confirmed_offline');
    expect(res.dimension.blockHeaderSource).toBe('offline_pow');
    expect(res.dimension.confirmedExplorers).toEqual(['https://mempool.space/api']);
    expect(res.confirmedBitcoinHeight).toBeNull();
    expect(res.warnings).toEqual(['ANCHOR_OFFLINE_POW_ONLY']);
  });

  it('fails closed as invalid when any explorer reports a conflicting block hash', async () => {
    const fetchMock = makeExplorerFetch({
      'https://mempool.space/api/block-height/358391': {
        status: 200,
        body: header358391.blockHash,
      },
      'https://blockstream.info/api/block-height/358391': {
        status: 200,
        body: '0'.repeat(64),
      },
    });

    const res = await verifyTemporalAnchor({
      headDigest: helloWorldDigest,
      otsBytes: helloWorldOts,
      headers: [header358391],
      options: { fetch: fetchMock },
    });

    expect(res.dimension.status).toBe('invalid');
    expect(res.confirmedBitcoinHeight).toBeNull();
    expect(res.warnings).toContain('TEMPORAL_ANCHOR_INVALID');
  });

  it('deduplicates explorer URLs case-insensitively so 1 explorer cannot count as 2', async () => {
    const fetchMock = makeExplorerFetch({
      'https://mempool.space/api/block-height/358391': {
        status: 200,
        body: header358391.blockHash,
      },
    });

    const res = await verifyTemporalAnchor({
      headDigest: helloWorldDigest,
      otsBytes: helloWorldOts,
      headers: [header358391],
      options: {
        fetch: fetchMock,
        explorers: ['https://MEMPOOL.SPACE/api/', 'https://mempool.space/api'],
      },
    });

    expect(res.dimension.status).toBe('confirmed_offline');
    expect(res.confirmedBitcoinHeight).toBeNull();
  });

  it('verifies real pending .ots proofs (single calendar & multi-calendar fork)', async () => {
    const res1 = await verifyTemporalAnchor({
      headDigest: sandboxHeadDigest,
      otsBytes: sandboxPendingOts,
      options: { offline: true },
    });
    expect(res1.confirmedBitcoinHeight).toBeNull();
    expect(res1.warnings).toEqual(['ANCHOR_PENDING']);
    expect(res1.dimension).toEqual({
      status: 'pending',
      bitcoinBlockHeight: null,
      bitcoinBlockTime: null,
      coversFullBundle: false,
      blockHeaderSource: 'unverified_header',
      pendingCalendars: ['https://alice.btc.calendar.opentimestamps.org'],
    });

    const res2 = await verifyTemporalAnchor({
      headDigest: twoCalendarsDigest,
      otsBytes: twoCalendarsOts,
      options: { offline: true },
    });
    expect(res2.dimension.status).toBe('pending');
    expect(res2.dimension.pendingCalendars?.length).toBeGreaterThanOrEqual(2);
    expect(res2.warnings).toEqual(['ANCHOR_PENDING']);
  });

  it('rejects tampered .ots, wrong fileDigest, tampered header, missing header, and metadata mismatches', async () => {
    // 1. Wrong headDigest
    const wrongDigest = await verifyTemporalAnchor({
      headDigest: 'f'.repeat(64),
      otsBytes: helloWorldOts,
      headers: [header358391],
      options: { offline: true },
    });
    expect(wrongDigest.dimension.status).toBe('invalid');
    expect(wrongDigest.warnings).toContain('TEMPORAL_ANCHOR_INVALID');

    // 2. Trailing garbage on .ots
    const withGarbage = new Uint8Array(helloWorldOts.length + 1);
    withGarbage.set(helloWorldOts);
    withGarbage[helloWorldOts.length] = 0x42;
    const garbageRes = await verifyTemporalAnchor({
      headDigest: helloWorldDigest,
      otsBytes: withGarbage,
      headers: [header358391],
      options: { offline: true },
    });
    expect(garbageRes.dimension.status).toBe('invalid');

    // 3. Tampered 80-byte header nonce (breaks PoW)
    const tamperedNonceHex =
      header358391.headerHex.slice(0, 158) +
      (header358391.headerHex.endsWith('00') ? '01' : '00');
    const tamperedHeaderRes = await verifyTemporalAnchor({
      headDigest: helloWorldDigest,
      otsBytes: helloWorldOts,
      headers: [{ ...header358391, headerHex: tamperedNonceHex }],
      options: { offline: true },
    });
    expect(tamperedHeaderRes.dimension.status).toBe('invalid');

    // 4. Confirmed .ots missing matching block header
    const missingHeaderRes = await verifyTemporalAnchor({
      headDigest: helloWorldDigest,
      otsBytes: helloWorldOts,
      headers: [],
      options: { offline: true },
    });
    expect(missingHeaderRes.dimension.status).toBe('invalid');

    // 5. headProofMeta digest / seq mismatch
    const metaMismatch = await verifyTemporalAnchor({
      headDigest: sandboxHeadDigest,
      otsBytes: sandboxPendingOts,
      expectedHeadSeq: 1,
      headProofMeta: { headSeq: 2, headDigest: sandboxHeadDigest },
      options: { offline: true },
    });
    expect(metaMismatch.dimension.status).toBe('invalid');

    // 6. Non-SHA256 fileHashOp rejected
    const sha1Ots = serializeOtsFile(
      createDetachedOtsFile(
        decodeHexStrict('1'.repeat(40), 20),
        {
          attestations: [{ type: 'pending', uri: 'https://a.pool.opentimestamps.org' }],
          ops: [],
        },
        'sha1',
      ),
    );
    const sha1Res = await verifyTemporalAnchor({
      headDigest: sandboxHeadDigest,
      otsBytes: sha1Ots,
      options: { offline: true },
    });
    expect(sha1Res.dimension.status).toBe('invalid');
  });

  it('deduplicates repeated Bitcoin attestations and short-circuits dead explorers across multiple heights', async () => {
    // Build a synthetic .ots containing duplicate height-358391 attestations (mirrors multi-calendar OTS proofs)
    const parsedHello = parseOtsFile(helloWorldOts);
    const dupOts = serializeOtsFile({
      ...parsedHello,
      timestamp: {
        attestations: [],
        ops: [
          ...parsedHello.timestamp.ops,
          ...parsedHello.timestamp.ops,
        ],
      },
    });
    const fetchMock = vi.fn<FetchLike>(
      makeExplorerFetch({
        'https://mempool.space/api/block-height/358391': 'throw',
        'https://blockstream.info/api/block-height/358391': {
          status: 200,
          body: header358391.blockHash,
        },
      }),
    );

    const res = await verifyTemporalAnchor({
      headDigest: helloWorldDigest,
      otsBytes: dupOts,
      headers: [header358391],
      options: { fetch: fetchMock },
    });

    // Deduplicated: only 1 round (2 explorer calls total), never 4!
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(res.dimension.status).toBe('confirmed_offline');
    expect(res.dimension.confirmedExplorers).toEqual(['https://blockstream.info/api']);
  });
});
