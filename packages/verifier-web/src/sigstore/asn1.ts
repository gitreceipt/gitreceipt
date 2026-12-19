import { concatBytes } from '../bytes.js';

export const ASN1_CLASS = {
  UNIVERSAL: 0x00,
  APPLICATION: 0x40,
  CONTEXT_SPECIFIC: 0x80,
  PRIVATE: 0xc0,
} as const;

export const ASN1_UNIVERSAL_TAG = {
  BOOLEAN: 0x01,
  INTEGER: 0x02,
  BIT_STRING: 0x03,
  OCTET_STRING: 0x04,
  NULL: 0x05,
  OID: 0x06,
  UTF8_STRING: 0x0c,
  SEQUENCE: 0x10,
  SET: 0x11,
  PRINTABLE_STRING: 0x13,
  IA5_STRING: 0x16,
  UTC_TIME: 0x17,
  GENERALIZED_TIME: 0x18,
} as const;

const MAX_ASN1_DEPTH = 64;
const MAX_ASN1_NODES = 16_384;
const MAX_ASN1_INPUT_BYTES = 1_048_576;

export class ASN1ParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ASN1ParseError';
  }
}

export interface ASN1Tag {
  readonly raw: number;
  readonly tagClass: number;
  readonly constructed: boolean;
  readonly number: number;
  isUniversal(num?: number): boolean;
  isContextSpecific(num?: number): boolean;
  isOID(): boolean;
  isOctetString(): boolean;
  isSequence(): boolean;
  isSet(): boolean;
  isInteger(): boolean;
  isBoolean(): boolean;
  isBitString(): boolean;
}

function makeTag(raw: number): ASN1Tag {
  const tagClass = raw & 0xc0;
  const constructed = (raw & 0x20) !== 0;
  const number = raw & 0x1f;
  if (number === 0x1f) {
    throw new ASN1ParseError('High-tag-number ASN.1 tags are not supported');
  }
  return {
    raw,
    tagClass,
    constructed,
    number,
    isUniversal(num?: number): boolean {
      return tagClass === ASN1_CLASS.UNIVERSAL && (num === undefined || number === num);
    },
    isContextSpecific(num?: number): boolean {
      return tagClass === ASN1_CLASS.CONTEXT_SPECIFIC && (num === undefined || number === num);
    },
    isOID(): boolean {
      return tagClass === ASN1_CLASS.UNIVERSAL && !constructed && number === ASN1_UNIVERSAL_TAG.OID;
    },
    isOctetString(): boolean {
      return (
        tagClass === ASN1_CLASS.UNIVERSAL &&
        !constructed &&
        number === ASN1_UNIVERSAL_TAG.OCTET_STRING
      );
    },
    isSequence(): boolean {
      return (
        tagClass === ASN1_CLASS.UNIVERSAL && constructed && number === ASN1_UNIVERSAL_TAG.SEQUENCE
      );
    },
    isSet(): boolean {
      return tagClass === ASN1_CLASS.UNIVERSAL && constructed && number === ASN1_UNIVERSAL_TAG.SET;
    },
    isInteger(): boolean {
      return (
        tagClass === ASN1_CLASS.UNIVERSAL && !constructed && number === ASN1_UNIVERSAL_TAG.INTEGER
      );
    },
    isBoolean(): boolean {
      return (
        tagClass === ASN1_CLASS.UNIVERSAL && !constructed && number === ASN1_UNIVERSAL_TAG.BOOLEAN
      );
    },
    isBitString(): boolean {
      return (
        tagClass === ASN1_CLASS.UNIVERSAL &&
        !constructed &&
        number === ASN1_UNIVERSAL_TAG.BIT_STRING
      );
    },
  };
}

export function encodeDerLength(length: number): Uint8Array {
  if (!Number.isSafeInteger(length) || length < 0) {
    throw new ASN1ParseError(`Invalid DER length: ${length}`);
  }
  if (length < 128) {
    return new Uint8Array([length]);
  }
  const octets: number[] = [];
  let remaining = length;
  while (remaining > 0) {
    octets.unshift(remaining & 0xff);
    remaining = Math.floor(remaining / 256);
  }
  return new Uint8Array([0x80 | octets.length, ...octets]);
}

function decodeDerLength(
  bytes: Uint8Array,
  offset: number,
  end: number,
): { readonly length: number; readonly nextOffset: number } {
  if (offset >= end) {
    throw new ASN1ParseError('Unexpected end of ASN.1 length');
  }
  const first = bytes[offset]!;
  if ((first & 0x80) === 0) {
    return { length: first, nextOffset: offset + 1 };
  }
  const numOctets = first & 0x7f;
  if (numOctets === 0) {
    throw new ASN1ParseError('Indefinite ASN.1 DER length is not allowed');
  }
  if (numOctets > 4) {
    throw new ASN1ParseError(`Unsupported ASN.1 length octet count: ${numOctets}`);
  }
  if (offset + 1 + numOctets > end) {
    throw new ASN1ParseError('Truncated ASN.1 long-form length');
  }
  if (bytes[offset + 1] === 0x00) {
    throw new ASN1ParseError('Non-minimal ASN.1 DER length encoding');
  }
  let length = 0;
  for (let i = 0; i < numOctets; i += 1) {
    length = length * 256 + bytes[offset + 1 + i]!;
  }
  if (length < 128) {
    throw new ASN1ParseError('Non-canonical long-form ASN.1 DER length for value < 128');
  }
  return { length, nextOffset: offset + 1 + numOctets };
}

interface ParseContext {
  nodeCount: number;
}

export class ASN1Node {
  readonly tag: ASN1Tag;
  /** Raw content value bytes (excluding tag and length header). */
  readonly value: Uint8Array;
  /** Child nodes if this node is constructed; empty for primitive nodes. */
  readonly subs: ASN1Node[];
  /** Original full DER bytes (tag + length + value) when parsed directly. */
  private readonly rawDer: Uint8Array;

  constructor(tag: ASN1Tag, value: Uint8Array, subs: ASN1Node[], rawDer: Uint8Array) {
    this.tag = tag;
    this.value = value;
    this.subs = subs;
    this.rawDer = rawDer;
  }

  /**
   * Parse a single strict DER ASN.1 object spanning the entire input buffer.
   * Rejects trailing bytes, indefinite lengths, non-minimal lengths, and excessive nesting.
   */
  static parseDER(bytes: Uint8Array): ASN1Node {
    if (bytes.length === 0) {
      throw new ASN1ParseError('Empty ASN.1 input');
    }
    if (bytes.length > MAX_ASN1_INPUT_BYTES) {
      throw new ASN1ParseError(`ASN.1 input exceeds maximum size (${MAX_ASN1_INPUT_BYTES} bytes)`);
    }
    const ctx: ParseContext = { nodeCount: 0 };
    const { node, nextOffset } = parseNodeAt(bytes, 0, bytes.length, 0, ctx);
    if (nextOffset !== bytes.length) {
      throw new ASN1ParseError(
        `Trailing bytes after ASN.1 object: consumed ${nextOffset} of ${bytes.length}`,
      );
    }
    return node;
  }

  /**
   * Parse the content bytes of a primitive node (such as an OCTET STRING wrapping
   * an X.509 extension or CMS TSTInfo) as a nested strict DER ASN.1 object.
   */
  parseEncapsulatedDER(): ASN1Node {
    return ASN1Node.parseDER(this.value);
  }

  /**
   * Return the original DER bytes if unchanged, or re-encode recursively from `subs`
   * (used when stripping the SCT extension from a cloned X.509 `tbsCertificate`).
   */
  toDER(): Uint8Array {
    return this.rawDer;
  }

  /**
   * Recursively re-encode this node and all its descendants to canonical DER.
   */
  reencodeDER(): Uint8Array {
    if (!this.tag.constructed) {
      return concatBytes(new Uint8Array([this.tag.raw]), encodeDerLength(this.value.length), this.value);
    }
    const encodedChildren = this.subs.map((child) => child.reencodeDER());
    const body = concatBytes(...encodedChildren);
    return concatBytes(new Uint8Array([this.tag.raw]), encodeDerLength(body.length), body);
  }

  /**
   * Re-encode this node with a different outer tag byte (e.g. CMS SignedAttrs `[0]` -> `SET 0x31`),
   * preserving exact child DER bytes verbatim.
   */
  toDERWithTag(overrideTagByte: number): Uint8Array {
    return concatBytes(
      new Uint8Array([overrideTagByte]),
      encodeDerLength(this.value.length),
      this.value,
    );
  }

  toBoolean(): boolean {
    if (!this.tag.isBoolean() || this.value.length !== 1) {
      throw new ASN1ParseError('Invalid DER BOOLEAN');
    }
    const v = this.value[0]!;
    if (v !== 0x00 && v !== 0xff) {
      throw new ASN1ParseError(`Non-canonical DER BOOLEAN value: 0x${v.toString(16)}`);
    }
    return v === 0xff;
  }

  toInteger(): bigint {
    if (!this.tag.isInteger() || this.value.length === 0) {
      throw new ASN1ParseError('Invalid DER INTEGER');
    }
    // Check minimal DER integer encoding (X.690 §8.3.2)
    if (this.value.length > 1) {
      const b0 = this.value[0]!;
      const b1 = this.value[1]!;
      if ((b0 === 0x00 && (b1 & 0x80) === 0) || (b0 === 0xff && (b1 & 0x80) !== 0)) {
        throw new ASN1ParseError('Non-minimal DER INTEGER encoding');
      }
    }
    const isNegative = (this.value[0]! & 0x80) !== 0;
    let result = 0n;
    for (let i = 0; i < this.value.length; i += 1) {
      result = (result << 8n) | BigInt(this.value[i]!);
    }
    if (isNegative) {
      result -= 1n << BigInt(this.value.length * 8);
    }
    return result;
  }

  /**
   * Decode a DER INTEGER as unsigned big-endian bytes (stripping a single leading 0x00 sign byte).
   * Rejects negative integers and non-minimal DER encodings.
   */
  toPositiveIntegerBytes(): Uint8Array {
    if (!this.tag.isInteger() || this.value.length === 0) {
      throw new ASN1ParseError('Invalid DER INTEGER');
    }
    if ((this.value[0]! & 0x80) !== 0) {
      throw new ASN1ParseError('Expected non-negative DER INTEGER');
    }
    if (this.value.length > 1 && this.value[0] === 0x00 && (this.value[1]! & 0x80) === 0) {
      throw new ASN1ParseError('Non-minimal DER INTEGER encoding');
    }
    if (this.value.length > 1 && this.value[0] === 0x00) {
      return this.value.subarray(1);
    }
    return this.value;
  }

  toOID(): string {
    if (!this.tag.isOID() || this.value.length === 0) {
      throw new ASN1ParseError('Invalid DER OBJECT IDENTIFIER');
    }
    const first = this.value[0]!;
    const arcs: number[] = [];
    if (first < 40) {
      arcs.push(0, first);
    } else if (first < 80) {
      arcs.push(1, first - 40);
    } else {
      arcs.push(2, first - 80);
    }

    let i = 1;
    while (i < this.value.length) {
      const startByte = this.value[i]!;
      if (startByte === 0x80) {
        throw new ASN1ParseError('Non-canonical DER OID subidentifier (leading 0x80)');
      }
      let arc = 0;
      let more = true;
      let count = 0;
      while (more) {
        if (i >= this.value.length) {
          throw new ASN1ParseError('Truncated DER OID subidentifier');
        }
        const b = this.value[i]!;
        i += 1;
        count += 1;
        if (count > 7) {
          throw new ASN1ParseError('DER OID subidentifier overflow');
        }
        arc = arc * 128 + (b & 0x7f);
        more = (b & 0x80) !== 0;
      }
      arcs.push(arc);
    }

    return arcs.join('.');
  }

  /**
   * Decode a DER BIT STRING into an array of bit values (`0` or `1`), MSB-first per byte.
   */
  toBitString(): number[] {
    if (!this.tag.isBitString() || this.value.length === 0) {
      throw new ASN1ParseError('Invalid DER BIT STRING');
    }
    const unusedBits = this.value[0]!;
    if (unusedBits > 7) {
      throw new ASN1ParseError(`Invalid DER BIT STRING unused bits: ${unusedBits}`);
    }
    if (this.value.length === 1 && unusedBits !== 0) {
      throw new ASN1ParseError('Invalid empty DER BIT STRING with non-zero unused bits');
    }
    if (unusedBits > 0) {
      const lastByte = this.value[this.value.length - 1]!;
      const mask = (1 << unusedBits) - 1;
      if ((lastByte & mask) !== 0) {
        throw new ASN1ParseError('Non-zero unused trailing bits in DER BIT STRING');
      }
    }
    const totalBits = (this.value.length - 1) * 8 - unusedBits;
    const bits: number[] = new Array(totalBits);
    for (let bitIdx = 0; bitIdx < totalBits; bitIdx += 1) {
      const byteIdx = 1 + (bitIdx >>> 3);
      const shift = 7 - (bitIdx & 7);
      bits[bitIdx] = (this.value[byteIdx]! >>> shift) & 1;
    }
    return bits;
  }

  /**
   * Extract the raw payload bytes of a byte-aligned DER BIT STRING (requires 0 unused bits).
   */
  toBitStringBytes(): Uint8Array {
    if (!this.tag.isBitString() || this.value.length === 0) {
      throw new ASN1ParseError('Invalid DER BIT STRING');
    }
    if (this.value[0] !== 0x00) {
      throw new ASN1ParseError(`Expected byte-aligned BIT STRING, got ${this.value[0]} unused bits`);
    }
    return this.value.subarray(1);
  }

  /**
   * Parse ASN.1 UTCTime (`0x17`) or GeneralizedTime (`0x18`) into a UTC `Date`.
   */
  toDate(): Date {
    if (
      !this.tag.isUniversal(ASN1_UNIVERSAL_TAG.UTC_TIME) &&
      !this.tag.isUniversal(ASN1_UNIVERSAL_TAG.GENERALIZED_TIME)
    ) {
      throw new ASN1ParseError(`Expected UTCTime or GeneralizedTime, got tag 0x${this.tag.raw.toString(16)}`);
    }

    let text = '';
    for (let i = 0; i < this.value.length; i += 1) {
      text += String.fromCharCode(this.value[i]!);
    }

    if (this.tag.number === ASN1_UNIVERSAL_TAG.UTC_TIME) {
      // RFC 5280 §4.1.2.5.1: YYMMDDHHMMSSZ
      const match = /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(text);
      if (!match) {
        throw new ASN1ParseError(`Invalid DER UTCTime: "${text}"`);
      }
      const yy = Number(match[1]!);
      const year = yy >= 50 ? 1900 + yy : 2000 + yy;
      return buildValidatedUtcDate(
        year,
        Number(match[2]!),
        Number(match[3]!),
        Number(match[4]!),
        Number(match[5]!),
        Number(match[6]!),
        0,
        text,
      );
    }

    // GeneralizedTime: YYYYMMDDHHMMSS(.fff)?Z
    const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\.(\d+))?Z$/.exec(text);
    if (!match) {
      throw new ASN1ParseError(`Invalid DER GeneralizedTime: "${text}"`);
    }
    const frac = match[7];
    const ms = frac !== undefined ? Math.floor(Number(`0.${frac}`) * 1000) : 0;
    return buildValidatedUtcDate(
      Number(match[1]!),
      Number(match[2]!),
      Number(match[3]!),
      Number(match[4]!),
      Number(match[5]!),
      Number(match[6]!),
      ms,
      text,
    );
  }

  toAsciiString(): string {
    let out = '';
    for (let i = 0; i < this.value.length; i += 1) {
      const b = this.value[i]!;
      if (b > 0x7f) {
        throw new ASN1ParseError('Non-ASCII byte in ASN.1 ASCII string');
      }
      out += String.fromCharCode(b);
    }
    return out;
  }
}

function buildValidatedUtcDate(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  ms: number,
  rawText: string,
): Date {
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    throw new ASN1ParseError(`Out-of-range ASN.1 date: "${rawText}"`);
  }
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second, ms));
  if (
    Number.isNaN(date.getTime()) ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new ASN1ParseError(`Invalid ASN.1 calendar date: "${rawText}"`);
  }
  return date;
}

function parseNodeAt(
  bytes: Uint8Array,
  offset: number,
  end: number,
  depth: number,
  ctx: ParseContext,
): { readonly node: ASN1Node; readonly nextOffset: number } {
  if (depth > MAX_ASN1_DEPTH) {
    throw new ASN1ParseError(`ASN.1 nesting depth exceeded (max ${MAX_ASN1_DEPTH})`);
  }
  ctx.nodeCount += 1;
  if (ctx.nodeCount > MAX_ASN1_NODES) {
    throw new ASN1ParseError(`ASN.1 node limit exceeded (max ${MAX_ASN1_NODES})`);
  }
  if (offset >= end) {
    throw new ASN1ParseError('Unexpected end of ASN.1 stream');
  }

  const tagByte = bytes[offset]!;
  const tag = makeTag(tagByte);
  const { length, nextOffset: valueStart } = decodeDerLength(bytes, offset + 1, end);
  const valueEnd = valueStart + length;
  if (valueEnd > end) {
    throw new ASN1ParseError(
      `Truncated ASN.1 element: needs ${length} bytes, only ${end - valueStart} available`,
    );
  }

  const value = bytes.subarray(valueStart, valueEnd);
  const rawDer = bytes.subarray(offset, valueEnd);
  const subs: ASN1Node[] = [];

  if (tag.constructed) {
    let childOffset = valueStart;
    while (childOffset < valueEnd) {
      const child = parseNodeAt(bytes, childOffset, valueEnd, depth + 1, ctx);
      subs.push(child.node);
      childOffset = child.nextOffset;
    }
  }

  return {
    node: new ASN1Node(tag, value, subs, rawDer),
    nextOffset: valueEnd,
  };
}
