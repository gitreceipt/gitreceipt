import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { TrustedRoot } from '@sigstore/protobuf-specs';
import { toTrustMaterial, type TrustMaterial } from '@sigstore/verify';

import {
  BUNDLED_TRUSTED_ROOT_RAW_JSON,
  BUNDLED_TRUSTED_ROOT_SHA256,
} from './bundled-trusted-root-data.js';

export const TRUSTED_ROOT_DATE = '2026-12-18' as const;
export const TUF_ROOT_VERSION = '16' as const;
export const TRUSTED_ROOT_FILENAME = 'trusted_root.20261218.json' as const;
export const EXPECTED_TRUSTED_ROOT_MEDIA_TYPE =
  'application/vnd.dev.sigstore.trustedroot+json;version=0.1' as const;

export interface TrustedRootMeta {
  readonly trustedRootDate: string;
  readonly tufRootVersion: string;
  readonly mediaType: string;
  readonly sha256: string;
}

export interface LoadedTrustedRoot {
  readonly trustedRoot: TrustedRoot;
  readonly trustMaterial: TrustMaterial;
  readonly meta: TrustedRootMeta;
}

export const DEFAULT_TRUSTED_ROOT_META: TrustedRootMeta = {
  trustedRootDate: TRUSTED_ROOT_DATE,
  tufRootVersion: TUF_ROOT_VERSION,
  mediaType: EXPECTED_TRUSTED_ROOT_MEDIA_TYPE,
  sha256: BUNDLED_TRUSTED_ROOT_SHA256,
};

let cachedBundledTrustedRoot: LoadedTrustedRoot | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Parse and validate an independent Sigstore TrustedRoot JSON document into
 * `@sigstore/verify` `TrustMaterial`.
 *
 * Hard invariant: callers must ONLY supply trust root material from the verifier's
 * own installation or explicit trusted CLI options — NEVER from an untrusted
 * snapshot bundle, single-record export, or ledger directory.
 */
export function parseTrustedRootJson(
  rawJson: string,
  metaOverrides?: Partial<Pick<TrustedRootMeta, 'trustedRootDate' | 'tufRootVersion'>>,
): LoadedTrustedRoot {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    throw new Error(
      `Invalid Sigstore trusted root JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!isRecord(parsed)) {
    throw new Error('Invalid Sigstore trusted root: expected top-level JSON object');
  }

  const trustedRoot = TrustedRoot.fromJSON(parsed);
  if (trustedRoot.certificateAuthorities.length === 0) {
    throw new Error('Invalid Sigstore trusted root: missing Fulcio certificateAuthorities');
  }
  if (trustedRoot.tlogs.length === 0) {
    throw new Error('Invalid Sigstore trusted root: missing Rekor tlogs');
  }
  if (trustedRoot.ctlogs.length === 0) {
    throw new Error('Invalid Sigstore trusted root: missing CT logs');
  }
  if (trustedRoot.timestampAuthorities.length === 0) {
    throw new Error('Invalid Sigstore trusted root: missing RFC 3161 timestampAuthorities');
  }

  const trustMaterial = toTrustMaterial(trustedRoot);
  const sha256 = createHash('sha256').update(rawJson, 'utf8').digest('hex');

  return {
    trustedRoot,
    trustMaterial,
    meta: {
      trustedRootDate: metaOverrides?.trustedRootDate ?? TRUSTED_ROOT_DATE,
      tufRootVersion: metaOverrides?.tufRootVersion ?? TUF_ROOT_VERSION,
      mediaType: trustedRoot.mediaType || EXPECTED_TRUSTED_ROOT_MEDIA_TYPE,
      sha256,
    },
  };
}

/**
 * Load the independent Sigstore Public-Good Trusted Root snapshot frozen with
 * `@gitreceipt/verifier-node` (`trust-roots/sigstore/trusted_root.20261218.json`).
 */
export function loadBundledTrustedRoot(): LoadedTrustedRoot {
  if (cachedBundledTrustedRoot === null) {
    cachedBundledTrustedRoot = parseTrustedRootJson(BUNDLED_TRUSTED_ROOT_RAW_JSON, {
      trustedRootDate: TRUSTED_ROOT_DATE,
      tufRootVersion: TUF_ROOT_VERSION,
    });
  }
  return cachedBundledTrustedRoot;
}

/**
 * Load an explicit independent Sigstore TrustedRoot JSON file from disk.
 * Callers must ensure `filePath` comes from trusted verifier configuration,
 * never from untrusted evidence bundles.
 */
export function loadTrustedRootFromFile(
  filePath: string,
  metaOverrides?: Partial<Pick<TrustedRootMeta, 'trustedRootDate' | 'tufRootVersion'>>,
): LoadedTrustedRoot {
  const rawJson = readFileSync(filePath, 'utf8');
  return parseTrustedRootJson(rawJson, metaOverrides);
}
