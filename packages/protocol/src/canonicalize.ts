/**
 * RFC 8785 (JSON Canonicalization Scheme, JCS) serializer.
 *
 * Guarantees deterministic UTF-8 serialization for all hashing, Merkle leaves,
 * and signature verification across Node and browser runtimes.
 */

export class CanonicalizationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CanonicalizationError';
  }
}

/**
 * Locale-independent UTF-16 code-unit string comparison required by RFC 8785 §3.2.3
 * and used for deterministic `recordId` ordering in GitReceipt Merkle trees.
 */
export function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

const utf8Encoder = new TextEncoder();

function serializeValue(value: unknown, seen: Set<object>): string {
  if (value === null) {
    return 'null';
  }

  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false';

    case 'number': {
      if (!Number.isFinite(value)) {
        throw new CanonicalizationError(
          `RFC 8785 does not permit non-finite number: ${String(value)}`,
        );
      }
      // RFC 8785 §3.2.2.3: -0 serializes as "0"; ES2015+ Number serialization is normative.
      return Object.is(value, -0) ? '0' : JSON.stringify(value);
    }

    case 'string':
      // ECMAScript JSON.stringify satisfies RFC 8785 §3.2.2.2 string escaping rules.
      return JSON.stringify(value);

    case 'undefined':
      throw new CanonicalizationError('RFC 8785 cannot canonicalize undefined values');

    case 'bigint':
    case 'symbol':
    case 'function':
      throw new CanonicalizationError(
        `RFC 8785 cannot canonicalize value of type "${typeof value}"`,
      );

    case 'object': {
      if (seen.has(value)) {
        throw new CanonicalizationError('RFC 8785 cannot canonicalize circular structures');
      }

      // Honor standard JSON toJSON() if present (e.g. Date), validating returned value.
      const maybeToJson = value as { toJSON?: () => unknown };
      if (typeof maybeToJson.toJSON === 'function') {
        seen.add(value);
        try {
          return serializeValue(maybeToJson.toJSON(), seen);
        } finally {
          seen.delete(value);
        }
      }

      seen.add(value);
      try {
        if (Array.isArray(value)) {
          const items: string[] = [];
          for (let i = 0; i < value.length; i += 1) {
            const item = value[i];
            if (item === undefined) {
              throw new CanonicalizationError(
                `RFC 8785 does not permit undefined array element at index ${i}`,
              );
            }
            items.push(serializeValue(item, seen));
          }
          return `[${items.join(',')}]`;
        }

        const record = value as Record<string, unknown>;
        const keys = Object.keys(record).sort(compareCodeUnits);
        const entries: string[] = [];
        for (const key of keys) {
          const propVal = record[key];
          if (propVal === undefined) {
            continue;
          }
          entries.push(`${JSON.stringify(key)}:${serializeValue(propVal, seen)}`);
        }
        return `{${entries.join(',')}}`;
      } finally {
        seen.delete(value);
      }
    }

    default:
      throw new CanonicalizationError(
        `RFC 8785 cannot canonicalize value of type "${typeof value}"`,
      );
  }
}

/**
 * Canonicalize any JSON-compatible value according to RFC 8785 (JCS).
 */
export function canonicalize(value: unknown): string {
  return serializeValue(value, new Set<object>());
}

/**
 * Canonicalize a JSON-compatible value and encode as UTF-8 bytes.
 */
export function canonicalizeToBytes(value: unknown): Uint8Array {
  return utf8Encoder.encode(canonicalize(value));
}
