import { describe, expect, it } from 'vitest';

import {
  CanonicalizationError,
  canonicalize,
  canonicalizeToBytes,
  compareCodeUnits,
} from './canonicalize.js';

describe('RFC 8785 (JCS) canonicalization', () => {
  describe('primitives and RFC 8785 §3.2.2.3 number serialization', () => {
    it('canonicalizes null and booleans', () => {
      expect(canonicalize(null)).toBe('null');
      expect(canonicalize(true)).toBe('true');
      expect(canonicalize(false)).toBe('false');
    });

    it('canonicalizes -0 as "0" and handles RFC 8785 IEEE-754 float vectors', () => {
      expect(canonicalize(0)).toBe('0');
      expect(canonicalize(-0)).toBe('0');
      expect(canonicalize(1)).toBe('1');
      expect(canonicalize(-1)).toBe('-1');
      expect(canonicalize(4.5)).toBe('4.5');
      expect(canonicalize(333333333.33333329)).toBe('333333333.3333333');
      expect(canonicalize(1e30)).toBe('1e+30');
      expect(canonicalize(1e20)).toBe('100000000000000000000');
      expect(canonicalize(1e21)).toBe('1e+21');
      expect(canonicalize(2e-3)).toBe('0.002');
      expect(canonicalize(1e-6)).toBe('0.000001');
      expect(canonicalize(1e-7)).toBe('1e-7');
      expect(canonicalize(0.000000000000000000000000001)).toBe('1e-27');
      expect(canonicalize(Number.MIN_VALUE)).toBe('5e-324');
      expect(canonicalize(Number.MAX_VALUE)).toBe('1.7976931348623157e+308');
      expect(canonicalize(Number.MAX_SAFE_INTEGER)).toBe('9007199254740991');
      expect(canonicalize(Number.MIN_SAFE_INTEGER)).toBe('-9007199254740991');
    });

    it('matches RFC 8785 §3.2.4 combined values vector', () => {
      const input = {
        numbers: [333333333.33333329, 1e30, 4.5, 2e-3, 0.000000000000000000000000001],
        string: '\u20ac$\u000f\nA\'B"\\',
        literals: [null, true, false],
      };
      expect(canonicalize(input)).toBe(
        '{"literals":[null,true,false],"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],"string":"\u20ac$\\u000f\\nA\'B\\"\\\\"}',
      );
    });
  });

  describe('RFC 8785 §3.2.2.2 string escaping', () => {
    it('escapes control characters, quotes, and backslashes while preserving forward slash and UTF-8', () => {
      const input = '\u0000\u0007\b\t\n\u000b\f\r\u001f"\\/\u20ac\ud83d\ude00中文';
      expect(canonicalize(input)).toBe(
        '"\\u0000\\u0007\\b\\t\\n\\u000b\\f\\r\\u001f\\"\\\\/\u20ac\ud83d\ude00中文"',
      );
    });

    it('produces lowercase hex escapes for control chars', () => {
      expect(canonicalize('\u000e\u000f\u001a\u001b')).toBe('"\\u000e\\u000f\\u001a\\u001b"');
    });
  });

  describe('RFC 8785 §3.2.3 UTF-16 code-unit key ordering', () => {
    it('matches the official RFC 8785 §3.2.3 Unicode sorting test vector', () => {
      const input = {
        '\u20ac': 'Euro Sign',
        '\r': 'Carriage Return',
        '\ufb33': 'Hebrew Letter Dalet With Dagesh',
        '1': 'One',
        '\ud83d\ude00': 'Emoji: Grinning Face',
        '\u0080': 'Control',
        '\u00f6': 'Latin Small Letter O With Diaeresis',
      };

      // Note: U+1F600 (UTF-16 0xD83D 0xDE00) MUST sort BEFORE U+FB33 (0xFB33).
      expect(canonicalize(input)).toBe(
        '{"\\r":"Carriage Return","1":"One","\u0080":"Control","\u00f6":"Latin Small Letter O With Diaeresis","\u20ac":"Euro Sign","\ud83d\ude00":"Emoji: Grinning Face","\ufb33":"Hebrew Letter Dalet With Dagesh"}',
      );
    });

    it('orders ASCII code units strictly differently from localeCompare', () => {
      // In UTF-16 code units: 'B' (66) < '_' (95) < 'a' (97), whereas en-US localeCompare puts 'a' < 'B'.
      expect(compareCodeUnits('B', 'a')).toBe(-1);
      expect(compareCodeUnits('a', 'B')).toBe(1);
      expect(compareCodeUnits('PR_kwDO', 'PR_kwDO')).toBe(0);
      expect(compareCodeUnits('\ud83d\ude00', '\ufb33')).toBe(-1);

      expect(canonicalize({ a: 1, B: 2, _: 3, Z: 4 })).toBe('{"B":2,"Z":4,"_":3,"a":1}');
    });

    it('sorts nested objects recursively and omits undefined object properties', () => {
      const input = {
        z: [{ b: 1, a: 2, c: undefined }],
        a: { d: true, b: -0, ignored: undefined },
      };
      expect(canonicalize(input)).toBe('{"a":{"b":0,"d":true},"z":[{"a":2,"b":1}]}');
    });

    it('honors toJSON() and allows non-circular shared object references (DAG)', () => {
      const shared = { b: 2, a: 1 };
      const dt = new Date('2026-12-18T00:00:00.000Z');
      expect(canonicalize({ first: shared, second: shared, at: dt })).toBe(
        '{"at":"2026-12-18T00:00:00.000Z","first":{"a":1,"b":2},"second":{"a":1,"b":2}}',
      );
    });

    it('encodes canonical JSON as UTF-8 bytes', () => {
      const bytes = canonicalizeToBytes({ b: '€', a: 1 });
      expect(new TextDecoder().decode(bytes)).toBe('{"a":1,"b":"€"}');
      // '€' is 3 UTF-8 bytes: 0xE2 0x82 0xAC
      expect(bytes.slice(-5, -2)).toEqual(new Uint8Array([0xe2, 0x82, 0xac]));
    });
  });

  describe('invalid value rejections', () => {
    it('rejects NaN, Infinity, and -Infinity', () => {
      expect(() => canonicalize(Number.NaN)).toThrow(CanonicalizationError);
      expect(() => canonicalize(Number.POSITIVE_INFINITY)).toThrow(CanonicalizationError);
      expect(() => canonicalize(Number.NEGATIVE_INFINITY)).toThrow(CanonicalizationError);
      expect(() => canonicalize({ x: Number.NaN })).toThrow(CanonicalizationError);
      expect(() => canonicalize([Number.POSITIVE_INFINITY])).toThrow(CanonicalizationError);
    });

    it('rejects top-level undefined, array undefined elements, and sparse arrays', () => {
      expect(() => canonicalize(undefined)).toThrow(CanonicalizationError);
      expect(() => canonicalize([1, undefined, 3])).toThrow(CanonicalizationError);
      const sparse: unknown[] = [];
      sparse[1] = 'x';
      expect(() => canonicalize(sparse)).toThrow(CanonicalizationError);
    });

    it('rejects bigint, symbol, and function values', () => {
      expect(() => canonicalize(1n)).toThrow(CanonicalizationError);
      expect(() => canonicalize(Symbol('s'))).toThrow(CanonicalizationError);
      expect(() => canonicalize(() => 1)).toThrow(CanonicalizationError);
      expect(() => canonicalize({ fn: () => 1 })).toThrow(CanonicalizationError);
    });

    it('rejects circular object, array, and toJSON structures', () => {
      const cyclicObj: Record<string, unknown> = { a: 1 };
      cyclicObj['self'] = cyclicObj;
      expect(() => canonicalize(cyclicObj)).toThrow(CanonicalizationError);

      const cyclicArr: unknown[] = [];
      cyclicArr.push(cyclicArr);
      expect(() => canonicalize(cyclicArr)).toThrow(CanonicalizationError);

      const cyclicToJson = {
        toJSON() {
          return this;
        },
      };
      expect(() => canonicalize(cyclicToJson)).toThrow(CanonicalizationError);
    });
  });
});
