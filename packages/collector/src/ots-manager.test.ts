import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createDetachedOtsFile,
  decodeHexStrict,
  extractOtsCommitments,
  parseOtsFile,
  serializeOtsFile,
  serializeOtsTimestamp,
  sha256Hex,
  type BitcoinBlockHeaderRecord,
  type OtsTimestampNode,
} from '@gitreceipt/protocol';
import { describe, expect, it, vi } from 'vitest';

import type { FetchLike } from './github-client.js';
import {
  OTS_MAX_PENDING_UPGRADE_QUERIES,
  buildHeadProofEntry,
  fetchBitcoinHeaderForHeight,
  isSafePublicHttpsUrl,
  stampHeadDigest,
  upgradePendingOtsProof,
} from './ots-manager.js';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const FIXTURES_OTS_DIR = resolve(THIS_DIR, '..', '..', '..', 'fixtures', 'conformance', 'ots');

const HELLO_WORLD_TXT = readFileSync(resolve(FIXTURES_OTS_DIR, 'hello-world.txt'));
const HELLO_WORLD_DIGEST = sha256Hex(HELLO_WORLD_TXT);
const HELLO_WORLD_OTS = new Uint8Array(
  readFileSync(resolve(FIXTURES_OTS_DIR, 'hello-world.txt.ots')),
);
const HEADER_358391 = JSON.parse(
  readFileSync(resolve(FIXTURES_OTS_DIR, 'bitcoin-header-358391.json'), 'utf8'),
) as {
  readonly height: number;
  readonly headerHex: string;
  readonly blockHash: string;
  readonly merkleRoot: string;
};
const SANDBOX_PENDING_OTS = new Uint8Array(
  readFileSync(resolve(FIXTURES_OTS_DIR, 'sandbox-head-1-pending.ots')),
);
const SANDBOX_HEAD_DIGEST =
  '5d04fb9bbcff82da68365b160d1f1671617ae022df5a72c28945ce0cbf9dadee';

function makePendingCalendarNode(nonceByte: number, calendarUri: string): OtsTimestampNode {
  return {
    attestations: [],
    ops: [
      {
        op: { type: 'append', arg: new Uint8Array([nonceByte, 0xaa, 0xbb, 0xcc]) },
        next: {
          attestations: [],
          ops: [
            {
              op: { type: 'sha256' },
              next: {
                attestations: [{ type: 'pending', uri: calendarUri }],
                ops: [],
              },
            },
          ],
        },
      },
    ],
  };
}

describe('ots-manager (v0.2 D1)', () => {
  it('enforces strict public HTTPS SSRF guards on calendar and explorer URLs', () => {
    expect(isSafePublicHttpsUrl('https://a.pool.opentimestamps.org')).toBe(true);
    expect(isSafePublicHttpsUrl('https://mempool.space/api')).toBe(true);
    expect(isSafePublicHttpsUrl('https://alice.btc.calendar.opentimestamps.org:443')).toBe(true);

    // Reject non-HTTPS, credentials, non-443 ports, query/hash, trailing DNS dots, single-label hosts,
    // raw IPv6 literals, loopback, link-local, RFC1918, CGNAT
    expect(isSafePublicHttpsUrl('http://a.pool.opentimestamps.org')).toBe(false);
    expect(isSafePublicHttpsUrl('https://user:pass@a.pool.opentimestamps.org')).toBe(false);
    expect(isSafePublicHttpsUrl('https://a.pool.opentimestamps.org:8443')).toBe(false);
    expect(isSafePublicHttpsUrl('https://a.pool.opentimestamps.org?evil=1')).toBe(false);
    expect(isSafePublicHttpsUrl('https://a.pool.opentimestamps.org#frag')).toBe(false);
    expect(isSafePublicHttpsUrl('https://localhost/timestamp')).toBe(false);
    expect(isSafePublicHttpsUrl('https://localhost./timestamp')).toBe(false);
    expect(isSafePublicHttpsUrl('https://foo.localhost./timestamp')).toBe(false);
    expect(isSafePublicHttpsUrl('https://foo.internal./timestamp')).toBe(false);
    expect(isSafePublicHttpsUrl('https://foo.local./timestamp')).toBe(false);
    expect(isSafePublicHttpsUrl('https://metadata/latest')).toBe(false);
    expect(isSafePublicHttpsUrl('https://127.0.0.1/timestamp')).toBe(false);
    expect(isSafePublicHttpsUrl('https://169.254.169.254/latest/meta-data')).toBe(false);
    expect(isSafePublicHttpsUrl('https://10.0.0.1/timestamp')).toBe(false);
    expect(isSafePublicHttpsUrl('https://192.168.1.1/timestamp')).toBe(false);
    expect(isSafePublicHttpsUrl('https://172.16.0.1/timestamp')).toBe(false);
    expect(isSafePublicHttpsUrl('https://100.64.0.1/timestamp')).toBe(false);
    expect(isSafePublicHttpsUrl('https://[::1]/timestamp')).toBe(false);
    expect(isSafePublicHttpsUrl('https://[::ffff:127.0.0.1]/timestamp')).toBe(false);
    expect(isSafePublicHttpsUrl('https://[2606:4700:4700::1111]/timestamp')).toBe(false);
    expect(isSafePublicHttpsUrl('https://metadata.internal/timestamp')).toBe(false);
    expect(isSafePublicHttpsUrl('not-a-url')).toBe(false);
  });

  it('stamps a headDigest against >=2 calendars and merges responses into one valid .ots file', async () => {
    const calA = 'https://a.pool.opentimestamps.org';
    const calB = 'https://b.pool.opentimestamps.org';
    const calC = 'https://a.pool.eternitywall.com';

    const nodeA = makePendingCalendarNode(0x01, 'https://alice.btc.calendar.opentimestamps.org');
    const nodeB = makePendingCalendarNode(0x02, 'https://bob.btc.calendar.opentimestamps.org');

    const postedBodies: Uint8Array[] = [];
    const fetchFn = vi.fn<FetchLike>(async (input, init) => {
      const url = String(input);
      expect(init?.method).toBe('POST');
      expect(init?.redirect).toBe('error');
      const bodyBytes = new Uint8Array(init?.body as Uint8Array);
      postedBodies.push(bodyBytes);

      if (url === `${calA}/digest`) {
        return new Response(Buffer.from(serializeOtsTimestamp(nodeA)), { status: 200 });
      }
      if (url === `${calB}/digest`) {
        return new Response(Buffer.from(serializeOtsTimestamp(nodeB)), { status: 200 });
      }
      return new Response('service unavailable', { status: 503 });
    });

    const digest = 'ab'.repeat(32);
    const res = await stampHeadDigest({
      headDigest: digest,
      calendars: [calA, calB, calC],
      fetchFn,
    });

    expect(res.ok).toBe(true);
    expect(res.otsBytes).not.toBeNull();
    expect(res.calendarsUsed).toEqual([calA, calB]);
    expect(res.warnings.some((w) => w.includes('OTS_STAMP_CALENDAR_FAILED'))).toBe(true);
    expect(res.warnings.some((w) => w.includes('OTS_STAMP_SINGLE_CALENDAR_ONLY'))).toBe(false);

    // Every calendar received raw 32-byte digest
    expect(postedBodies).toHaveLength(3);
    for (const body of postedBodies) {
      expect(body.byteLength).toBe(32);
      expect(Buffer.from(body).toString('hex')).toBe(digest);
    }

    // Resulting binary parses cleanly and contains BOTH calendar pending commitments
    const parsed = parseOtsFile(res.otsBytes!);
    expect(Buffer.from(parsed.fileDigest).toString('hex')).toBe(digest);
    const commitments = extractOtsCommitments(parsed);
    expect(commitments.bitcoinAttestations).toHaveLength(0);
    expect(commitments.pendingAttestations.map((p) => p.uri).sort()).toEqual([
      'https://alice.btc.calendar.opentimestamps.org',
      'https://bob.btc.calendar.opentimestamps.org',
    ]);

    const summary = buildHeadProofEntry(1, res.otsBytes!);
    expect(summary.headSeq).toBe(1);
    expect(summary.headDigest).toBe(digest);
    expect(summary.status).toBe('pending');
    expect(summary.bitcoinBlockHeight).toBeNull();
  });

  it('degrades non-fatally when only 1 calendar responds or when all calendars fail', async () => {
    const calA = 'https://a.pool.opentimestamps.org';
    const calB = 'https://b.pool.opentimestamps.org';
    const digest = 'cd'.repeat(32);

    // Single calendar available -> succeeds with single-calendar warning
    const singleFetch: FetchLike = async (input) => {
      if (String(input).startsWith(calA)) {
        return new Response(
          Buffer.from(
            serializeOtsTimestamp(
              makePendingCalendarNode(0x03, 'https://alice.btc.calendar.opentimestamps.org'),
            ),
          ),
          { status: 200 },
        );
      }
      throw new Error('ECONNRESET');
    };
    const singleRes = await stampHeadDigest({
      headDigest: digest,
      calendars: [calA, calB],
      fetchFn: singleFetch,
    });
    expect(singleRes.ok).toBe(true);
    expect(singleRes.calendarsUsed).toEqual([calA]);
    expect(singleRes.warnings.some((w) => w.startsWith('OTS_STAMP_SINGLE_CALENDAR_ONLY'))).toBe(
      true,
    );

    // All calendars down -> returns ok:false without throwing
    const downFetch: FetchLike = async () => new Response('down', { status: 503 });
    const downRes = await stampHeadDigest({
      headDigest: digest,
      calendars: [calA, calB],
      fetchFn: downFetch,
    });
    expect(downRes.ok).toBe(false);
    expect(downRes.otsBytes).toBeNull();
    expect(downRes.warnings).toContain('OTS_STAMP_ALL_CALENDARS_UNAVAILABLE');
  });

  it('upgrades a real pending .ots commitment to Bitcoin block #358391 and PoW-verifies 80-byte header', async () => {
    // Split the real hello-world.txt.ots tree at its first operation step:
    // prefix (op[0]) -> PendingAttestation(alice) + calendar response (remaining subtree to BTC #358391).
    const fullHello = parseOtsFile(HELLO_WORLD_OTS);
    const firstBranch = fullHello.timestamp.ops[0]!;
    const calendarUri = 'https://alice.btc.calendar.opentimestamps.org';

    const pendingTree: OtsTimestampNode = {
      attestations: [],
      ops: [
        {
          op: firstBranch.op,
          next: {
            attestations: [{ type: 'pending', uri: calendarUri }],
            ops: [],
          },
        },
      ],
    };
    const pendingFile = createDetachedOtsFile(fullHello.fileDigest, pendingTree, 'sha256');
    const pendingBytes = serializeOtsFile(pendingFile);
    const pendingCommitment = extractOtsCommitments(pendingFile).pendingAttestations[0]!;
    const upgradeSuffixBytes = serializeOtsTimestamp(firstBranch.next);

    // 1. While calendar returns 404 (not yet mined), keeps original pending bytes with zero warnings
    const fetch404: FetchLike = async (input) => {
      expect(String(input)).toBe(`${calendarUri}/timestamp/${pendingCommitment.commitmentHex}`);
      return new Response('not found', { status: 404 });
    };
    const stillPending = await upgradePendingOtsProof({
      headSeq: 1,
      otsBytes: pendingBytes,
      expectedHeadDigest: HELLO_WORLD_DIGEST,
      existingHeaders: new Map(),
      fetchFn: fetch404,
    });
    expect(stillPending.otsChanged).toBe(false);
    expect(stillPending.status).toBe('pending');
    expect(stillPending.bitcoinBlockHeight).toBeNull();
    expect(stillPending.newHeaders).toEqual([]);
    expect(stillPending.warnings).toEqual([]);

    // 2. When calendar returns upgrade subtree AND Bitcoin explorers return block #358391 header:
    const fetchConfirmed: FetchLike = async (input) => {
      const url = String(input);
      if (url === `${calendarUri}/timestamp/${pendingCommitment.commitmentHex}`) {
        return new Response(Buffer.from(upgradeSuffixBytes), { status: 200 });
      }
      if (url.endsWith('/block-height/358391')) {
        return new Response(`${HEADER_358391.blockHash}\n`, { status: 200 });
      }
      if (url.endsWith(`/block/${HEADER_358391.blockHash}/header`)) {
        return new Response(HEADER_358391.headerHex, { status: 200 });
      }
      return new Response('unexpected url', { status: 404 });
    };

    const upgraded = await upgradePendingOtsProof({
      headSeq: 1,
      otsBytes: pendingBytes,
      expectedHeadDigest: HELLO_WORLD_DIGEST,
      existingHeaders: new Map(),
      fetchFn: fetchConfirmed,
    });

    expect(upgraded.otsChanged).toBe(true);
    expect(upgraded.status).toBe('confirmed');
    expect(upgraded.bitcoinBlockHeight).toBe(358391);
    expect(upgraded.newHeaders).toHaveLength(1);
    expect(upgraded.newHeaders[0]?.height).toBe(358391);
    expect(upgraded.newHeaders[0]?.blockHash).toBe(HEADER_358391.blockHash);
    expect(upgraded.newHeaders[0]?.headerHex).toBe(HEADER_358391.headerHex);

    const summary = buildHeadProofEntry(1, upgraded.otsBytes);
    expect(summary.status).toBe('confirmed');
    expect(summary.bitcoinBlockHeight).toBe(358391);
  });

  it('defers upgrade atomically if Bitcoin explorers fail when calendar first confirms', async () => {
    const fullHello = parseOtsFile(HELLO_WORLD_OTS);
    const firstBranch = fullHello.timestamp.ops[0]!;
    const calendarUri = 'https://alice.btc.calendar.opentimestamps.org';
    const pendingFile = createDetachedOtsFile(
      fullHello.fileDigest,
      {
        attestations: [],
        ops: [
          {
            op: firstBranch.op,
            next: { attestations: [{ type: 'pending', uri: calendarUri }], ops: [] },
          },
        ],
      },
      'sha256',
    );
    const pendingBytes = serializeOtsFile(pendingFile);
    const pendingCommitment = extractOtsCommitments(pendingFile).pendingAttestations[0]!;
    const upgradeSuffixBytes = serializeOtsTimestamp(firstBranch.next);

    const fetchExplorersDown: FetchLike = async (input) => {
      const url = String(input);
      if (url === `${calendarUri}/timestamp/${pendingCommitment.commitmentHex}`) {
        return new Response(Buffer.from(upgradeSuffixBytes), { status: 200 });
      }
      return new Response('explorer down', { status: 503 });
    };

    const deferred = await upgradePendingOtsProof({
      headSeq: 1,
      otsBytes: pendingBytes,
      expectedHeadDigest: HELLO_WORLD_DIGEST,
      existingHeaders: new Map(),
      fetchFn: fetchExplorersDown,
    });

    // Must NOT persist confirmed .ots without its matching PoW-verified header!
    expect(deferred.otsChanged).toBe(false);
    expect(deferred.status).toBe('pending');
    expect(deferred.otsBytes).toEqual(pendingBytes);
    expect(deferred.newHeaders).toEqual([]);
    expect(
      deferred.warnings.some((w) => w.startsWith('OTS_UPGRADE_DEFERRED_NO_VERIFIED_HEADER')),
    ).toBe(true);
  });

  it('skips unsafe SSRF pending calendar URIs without making network calls', async () => {
    const evilFile = createDetachedOtsFile(
      decodeHexStrict('11'.repeat(32), 32),
      {
        attestations: [{ type: 'pending', uri: 'http://169.254.169.254/latest/meta-data' }],
        ops: [],
      },
      'sha256',
    );
    const fetchMock = vi.fn<FetchLike>();
    const res = await upgradePendingOtsProof({
      headSeq: 1,
      otsBytes: serializeOtsFile(evilFile),
      existingHeaders: new Map(),
      fetchFn: fetchMock,
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.otsChanged).toBe(false);
    expect(res.warnings.some((w) => w.startsWith('OTS_UNSAFE_PENDING_URI_SKIPPED'))).toBe(true);
  });

  it('rejects conflicting explorer block hashes and tampered PoW/Merkle headers', async () => {
    const expectedMerkleInternalHex =
      extractOtsCommitments(parseOtsFile(HELLO_WORLD_OTS)).bitcoinAttestations[0]!
        .merkleRootInternalHex;

    // 1. Tampered header byte (fails PoW)
    const tamperedHeaderHex = `ff${HEADER_358391.headerHex.slice(2)}`;
    const badPowFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.includes('/block-height/358391')) {
        return new Response(HEADER_358391.blockHash, { status: 200 });
      }
      return new Response(tamperedHeaderHex, { status: 200 });
    };
    const badPowRes = await fetchBitcoinHeaderForHeight({
      height: 358391,
      expectedMerkleRootInternalHex: expectedMerkleInternalHex,
      fetchFn: badPowFetch,
    });
    expect(badPowRes.header).toBeNull();
    expect(badPowRes.warnings.length).toBeGreaterThan(0);

    // 2. Wrong expected Merkle root (valid PoW header, wrong commitment)
    const wrongMerkleRes = await fetchBitcoinHeaderForHeight({
      height: 358391,
      expectedMerkleRootInternalHex: '00'.repeat(32),
      fetchFn: async (input) => {
        const url = String(input);
        if (url.includes('/block-height/358391')) {
          return new Response(HEADER_358391.blockHash, { status: 200 });
        }
        return new Response(HEADER_358391.headerHex, { status: 200 });
      },
    });
    expect(wrongMerkleRes.header).toBeNull();

    // 3. Real sandbox pending fixture parses & stays cleanly pending on 404
    const sandboxRes = await upgradePendingOtsProof({
      headSeq: 1,
      otsBytes: SANDBOX_PENDING_OTS,
      expectedHeadDigest: SANDBOX_HEAD_DIGEST,
      existingHeaders: new Map<number, BitcoinBlockHeaderRecord>(),
      fetchFn: async () => new Response('pending', { status: 404 }),
    });
    expect(sandboxRes.otsChanged).toBe(false);
    expect(sandboxRes.status).toBe('pending');
    expect(sandboxRes.warnings).toEqual([]);
  });

  it('rejects rogue calendars returning fake Bitcoin attestations, unknown-only responses, or SSRF URIs during stamp & upgrade', async () => {
    const honestCalA = 'https://a.pool.opentimestamps.org';
    const honestCalB = 'https://b.pool.opentimestamps.org';
    const rogueBitcoinCal = 'https://rogue-btc.example.org';
    const rogueUnknownCal = 'https://rogue-unknown.example.org';
    const rogueSsrfCal = 'https://rogue-ssrf.example.org';

    const fakeBitcoinNode: OtsTimestampNode = {
      attestations: [{ type: 'bitcoin', height: 999_999 }],
      ops: [],
    };
    const unknownOnlyNode: OtsTimestampNode = {
      attestations: [
        { type: 'unknown', tagHex: '0102030405060708', payload: new Uint8Array([0x42]) },
      ],
      ops: [],
    };
    const ssrfPendingNode = makePendingCalendarNode(0x09, 'https://localhost.');

    const stampRes = await stampHeadDigest({
      headDigest: 'ef'.repeat(32),
      calendars: [rogueBitcoinCal, rogueUnknownCal, rogueSsrfCal, honestCalA, honestCalB],
      fetchFn: async (input) => {
        const url = String(input);
        if (url.startsWith(rogueBitcoinCal)) {
          return new Response(Buffer.from(serializeOtsTimestamp(fakeBitcoinNode)), { status: 200 });
        }
        if (url.startsWith(rogueUnknownCal)) {
          return new Response(Buffer.from(serializeOtsTimestamp(unknownOnlyNode)), { status: 200 });
        }
        if (url.startsWith(rogueSsrfCal)) {
          return new Response(Buffer.from(serializeOtsTimestamp(ssrfPendingNode)), { status: 200 });
        }
        if (url.startsWith(honestCalA)) {
          return new Response(
            Buffer.from(
              serializeOtsTimestamp(
                makePendingCalendarNode(0x11, 'https://alice.btc.calendar.opentimestamps.org'),
              ),
            ),
            { status: 200 },
          );
        }
        return new Response(
          Buffer.from(
            serializeOtsTimestamp(
              makePendingCalendarNode(0x12, 'https://bob.btc.calendar.opentimestamps.org'),
            ),
          ),
          { status: 200 },
        );
      },
    });

    // Honest calendars succeed cleanly; ZERO bogus bitcoin or SSRF attestations entered the `.ots`!
    expect(stampRes.ok).toBe(true);
    expect(stampRes.calendarsUsed).toEqual([honestCalA, honestCalB]);
    const parsedStamp = parseOtsFile(stampRes.otsBytes!);
    const stampCommitments = extractOtsCommitments(parsedStamp);
    expect(stampCommitments.bitcoinAttestations).toEqual([]);
    expect(stampCommitments.pendingAttestations.map((p) => p.uri).sort()).toEqual([
      'https://alice.btc.calendar.opentimestamps.org',
      'https://bob.btc.calendar.opentimestamps.org',
    ]);

    // During upgrade: rogue calendar A returns bogus Bitcoin height 1, honest calendar B returns
    // real block #358391 -> rogue calendar A is discarded without contaminating the saved `.ots`!
    const fullHello = parseOtsFile(HELLO_WORLD_OTS);
    const firstBranch = fullHello.timestamp.ops[0]!;
    const rogueUri = 'https://rogue.calendar.example.org';
    const honestUri = 'https://alice.btc.calendar.opentimestamps.org';
    const dualPendingTree: OtsTimestampNode = {
      attestations: [],
      ops: [
        {
          op: { type: 'append', arg: new Uint8Array([0xfe, 0xed]) },
          next: {
            attestations: [{ type: 'pending', uri: rogueUri }],
            ops: [],
          },
        },
        {
          op: firstBranch.op,
          next: {
            attestations: [{ type: 'pending', uri: honestUri }],
            ops: [],
          },
        },
      ],
    };
    const dualPendingFile = createDetachedOtsFile(fullHello.fileDigest, dualPendingTree, 'sha256');
    const dualPendingBytes = serializeOtsFile(dualPendingFile);
    const upgradeSuffixBytes = serializeOtsTimestamp(firstBranch.next);
    const bogusUpgradeBytes = serializeOtsTimestamp({
      attestations: [],
      ops: [
        {
          op: { type: 'sha256' },
          next: {
            attestations: [{ type: 'bitcoin', height: 1 }],
            ops: [],
          },
        },
      ],
    });

    const upgradeRes = await upgradePendingOtsProof({
      headSeq: 1,
      otsBytes: dualPendingBytes,
      expectedHeadDigest: HELLO_WORLD_DIGEST,
      existingHeaders: new Map(),
      fetchFn: async (input) => {
        const url = String(input);
        if (url.startsWith(rogueUri)) {
          return new Response(Buffer.from(bogusUpgradeBytes), { status: 200 });
        }
        if (url.startsWith(honestUri)) {
          return new Response(Buffer.from(upgradeSuffixBytes), { status: 200 });
        }
        if (url.endsWith('/block-height/358391')) {
          return new Response(`${HEADER_358391.blockHash}\n`, { status: 200 });
        }
        if (url.endsWith(`/block/${HEADER_358391.blockHash}/header`)) {
          return new Response(HEADER_358391.headerHex, { status: 200 });
        }
        return new Response('not found', { status: 404 });
      },
    });

    expect(upgradeRes.otsChanged).toBe(true);
    expect(upgradeRes.status).toBe('confirmed');
    expect(upgradeRes.bitcoinBlockHeight).toBe(358391);
    expect(upgradeRes.newHeaders.map((h) => h.height)).toEqual([358391]);
    // Saved `.ots` MUST NOT contain the bogus height=1 Bitcoin attestation!
    const savedCommitments = extractOtsCommitments(parseOtsFile(upgradeRes.otsBytes));
    expect(savedCommitments.bitcoinAttestations.map((b) => b.height)).toEqual([358391]);
  });

  it('caps pending calendar upgrade queries per head to prevent sequential timeout DoS', async () => {
    const manyBranches: OtsTimestampNode = {
      attestations: [],
      ops: Array.from({ length: 15 }, (_, idx) => ({
        op: { type: 'append' as const, arg: new Uint8Array([idx + 1]) },
        next: {
          attestations: [
            { type: 'pending' as const, uri: `https://cal-${idx}.calendar.example.org` },
          ],
          ops: [],
        },
      })),
    };
    const file = createDetachedOtsFile(decodeHexStrict('22'.repeat(32), 32), manyBranches, 'sha256');
    const fetchMock = vi.fn<FetchLike>(async () => new Response('pending', { status: 404 }));

    const res = await upgradePendingOtsProof({
      headSeq: 1,
      otsBytes: serializeOtsFile(file),
      existingHeaders: new Map(),
      fetchFn: fetchMock,
    });

    expect(fetchMock).toHaveBeenCalledTimes(OTS_MAX_PENDING_UPGRADE_QUERIES);
    expect(res.warnings.some((w) => w.startsWith('OTS_UPGRADE_QUERY_CAP_REACHED'))).toBe(true);
  });
});
