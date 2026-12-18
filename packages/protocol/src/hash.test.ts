import { describe, expect, it } from 'vitest';

import {
  computeCanonicalSha256,
  computeMultiHash,
  decodeHexStrict,
  encodeHex,
  sha256Bytes,
  sha256Hex,
  sha384Hex,
  sha3_256Hex,
} from './hash.js';

describe('heterogeneous multi-hash and hex primitives', () => {
  describe('FIPS 180-4 & FIPS 202 known test vectors', () => {
    it('matches empty input vectors for SHA-256, SHA-384, and SHA3-256', () => {
      expect(sha256Hex('')).toBe(
        'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      );
      expect(sha384Hex('')).toBe(
        '38b060a751ac96384cd9327eb1b1e36a21fdb71114be07434c0cc7bf63f6e1da274edebfe76f65fbd51ad2f14898b95b',
      );
      expect(sha3_256Hex('')).toBe(
        'a7ffc6f8bf1ed76651c14756a061d662f580ff4de43b49fa82d80a4b80f8434a',
      );
      expect(computeMultiHash(new Uint8Array(0))).toEqual({
        sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
        sha384:
          '38b060a751ac96384cd9327eb1b1e36a21fdb71114be07434c0cc7bf63f6e1da274edebfe76f65fbd51ad2f14898b95b',
        sha3_256: 'a7ffc6f8bf1ed76651c14756a061d662f580ff4de43b49fa82d80a4b80f8434a',
      });
    });

    it('matches "abc" NIST vectors for SHA-256, SHA-384, and SHA3-256', () => {
      expect(computeMultiHash('abc')).toEqual({
        sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
        sha384:
          'cb00753f45a35e8bb5a03d699ac65007272c32ab0eded1631a8b605a43ff5bed8086072ba1e7cc2358baeca134c825a7',
        sha3_256: '3a985da74fe225b2045c172d6bd390bd855f086e3e9d525b46bfe24511431532',
      });
    });

    it('matches 448-bit NIST multi-block vector', () => {
      const msg = 'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq';
      expect(sha256Hex(msg)).toBe(
        '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
      );
      expect(sha384Hex(msg)).toBe(
        '3391fdddfc8dc7393707a65b1b4709397cf8b1d162af05abfe8f450de5f36bc6b0455a8520bc4e6f5fe95b1fe3c8452b',
      );
      expect(sha3_256Hex(msg)).toBe(
        '41c0dba2a9d6240849100376a8235e2c82e1b9998a999e21db32dd97496d3376',
      );
    });

    it('hashes UTF-8 string and equivalent Uint8Array identically', () => {
      const text = 'diff --git a/中文.ts b/中文.ts\n+const ok = "🚀";\n';
      const bytes = new TextEncoder().encode(text);
      expect(computeMultiHash(text)).toEqual(computeMultiHash(bytes));
      expect(encodeHex(sha256Bytes(bytes))).toBe(sha256Hex(text));
    });
  });

  describe('computeCanonicalSha256', () => {
    it('is invariant to object property order and -0 representation', () => {
      const a = { z: [1, -0], a: { y: 'hello', x: true } };
      const b = { a: { x: true, y: 'hello' }, z: [1, 0], ignored: undefined };
      expect(computeCanonicalSha256(a)).toBe(computeCanonicalSha256(b));
      expect(computeCanonicalSha256(a)).toBe(sha256Hex('{"a":{"x":true,"y":"hello"},"z":[1,0]}'));
    });

    it('changes digest when values differ', () => {
      expect(computeCanonicalSha256({ a: 1 })).not.toBe(computeCanonicalSha256({ a: 2 }));
    });
  });

  describe('decodeHexStrict and encodeHex', () => {
    it('decodes valid lowercase hex and roundtrips with encodeHex', () => {
      const bytes = decodeHexStrict('00010a7f80ff', 6);
      expect(bytes).toEqual(new Uint8Array([0x00, 0x01, 0x0a, 0x7f, 0x80, 0xff]));
      expect(encodeHex(bytes)).toBe('00010a7f80ff');
      expect(decodeHexStrict('deadbeef')).toEqual(new Uint8Array([0xde, 0xad, 0xbe, 0xef]));
    });

    it('rejects empty, odd-length, uppercase, non-hex, prefixed, and wrong-length strings', () => {
      expect(() => decodeHexStrict('')).toThrow();
      expect(() => decodeHexStrict('abc')).toThrow();
      expect(() => decodeHexStrict('DeadBeef')).toThrow();
      expect(() => decodeHexStrict('AABB')).toThrow();
      expect(() => decodeHexStrict('0xabcd')).toThrow();
      expect(() => decodeHexStrict('abcd ')).toThrow();
      expect(() => decodeHexStrict('zzzz')).toThrow();
      expect(() => decodeHexStrict('abcd', 3)).toThrow();
      expect(() => decodeHexStrict('abcd', 1)).toThrow();
    });
  });
});
