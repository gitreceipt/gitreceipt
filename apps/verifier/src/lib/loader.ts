import {
  BitcoinBlockHeaderRecordSchema,
  checkProfileOwnerStatus,
  computeHeadBundleDigest,
  extractOtsCommitments,
  OriginReceiptFileSchema,
  parseOtsFile,
  SingleRecordExportSchema,
  SnapshotBundleSchema,
  type BitcoinBlockHeaderRecord,
  type HeadProofEntry,
  type OriginReceiptFile,
  type SnapshotBundle,
} from '@gitreceipt/protocol';

import type { LoadedArtifact } from '../types/verifier-contract.js';
import { buildRawSnapshotUrls, isValidGitHubLogin } from './format.js';

const OWNER_CACHE_PREFIX = 'gitreceipt-owner-id-v1:';
const OWNER_CACHE_TTL_MS = 15 * 60 * 1000;

function readCachedOwnerUserId(login: string): number | null {
  try {
    if (typeof sessionStorage === 'undefined') return null;
    const raw = sessionStorage.getItem(`${OWNER_CACHE_PREFIX}${login.toLowerCase()}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { readonly userId?: unknown; readonly checkedAt?: unknown };
    if (
      typeof parsed.userId === 'number' &&
      typeof parsed.checkedAt === 'number' &&
      Date.now() - parsed.checkedAt < OWNER_CACHE_TTL_MS
    ) {
      return parsed.userId;
    }
  } catch {
    // Ignore storage unavailability
  }
  return null;
}

function writeCachedOwnerUserId(login: string, userId: number): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.setItem(
      `${OWNER_CACHE_PREFIX}${login.toLowerCase()}`,
      JSON.stringify({ userId, checkedAt: Date.now() }),
    );
  } catch {
    // Ignore storage unavailability
  }
}

export class ArtifactLoadError extends Error {
  readonly code:
    | 'INVALID_LOGIN'
    | 'NETWORK_ERROR'
    | 'NOT_FOUND'
    | 'INVALID_JSON'
    | 'UNSUPPORTED_FORMAT';

  constructor(
    code: 'INVALID_LOGIN' | 'NETWORK_ERROR' | 'NOT_FOUND' | 'INVALID_JSON' | 'UNSUPPORTED_FORMAT',
    message: string,
  ) {
    super(message);
    this.name = 'ArtifactLoadError';
    this.code = code;
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary);
}

export function extractHeadSeqFromEnvelope(bundle: Record<string, unknown>): number | null {
  try {
    const dsse = bundle['dsseEnvelope'] as Record<string, unknown> | undefined;
    if (!dsse || typeof dsse['payload'] !== 'string') return null;
    const jsonText = atob(dsse['payload']);
    const stmt = JSON.parse(jsonText) as { predicate?: { headSeq?: unknown } };
    return typeof stmt.predicate?.headSeq === 'number' ? stmt.predicate.headSeq : null;
  } catch {
    return null;
  }
}

export function parseArtifactJson(
  text: string,
  meta: {
    readonly sourceLabel: string;
    readonly sourceUrl?: string;
    readonly login?: string;
    readonly isSample?: boolean;
  },
): LoadedArtifact {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new ArtifactLoadError(
      'INVALID_JSON',
      `Could not parse JSON from ${meta.sourceLabel}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ArtifactLoadError(
      'UNSUPPORTED_FORMAT',
      `${meta.sourceLabel} is not a GitReceipt JSON object. Expected snapshot-bundle.json or a single-record export.`,
    );
  }

  const obj = parsed as Record<string, unknown>;

  if (obj['format'] === 'single-record') {
    const validated = SingleRecordExportSchema.safeParse(obj);
    if (!validated.success) {
      const firstIssue = validated.error.issues[0];
      throw new ArtifactLoadError(
        'UNSUPPORTED_FORMAT',
        `Single-record export schema check failed${firstIssue ? ` at ${firstIssue.path.join('.') || 'root'}: ${firstIssue.message}` : ''}.`,
      );
    }

    return {
      kind: 'single-record',
      sourceLabel: meta.sourceLabel,
      ...(meta.isSample ? { isSample: true } : {}),
      raw: validated.data,
    };
  }

  if (obj['format'] === 'snapshot') {
    const validated = SnapshotBundleSchema.safeParse(obj);
    if (!validated.success) {
      const firstIssue = validated.error.issues[0];
      throw new ArtifactLoadError(
        'UNSUPPORTED_FORMAT',
        `Snapshot bundle schema check failed${firstIssue ? ` at ${firstIssue.path.join('.') || 'root'}: ${firstIssue.message}` : ''}.`,
      );
    }

    return {
      kind: 'snapshot',
      sourceLabel: meta.sourceLabel,
      ...(meta.sourceUrl ? { sourceUrl: meta.sourceUrl } : {}),
      ...(meta.login ? { login: meta.login } : {}),
      ...(meta.isSample ? { isSample: true } : {}),
      raw: validated.data,
    };
  }

  throw new ArtifactLoadError(
    'UNSUPPORTED_FORMAT',
    `Unrecognized file format in ${meta.sourceLabel}. Drop a GitReceipt snapshot-bundle.json ("format": "snapshot") or single-record export ("format": "single-record").`,
  );
}

/**
 * Fetches a contributor's snapshot bundle from their public `gitreceipt-data` orphan branch.
 * When `proofs` or `receipts` are absent from the snapshot bundle (e.g. v0.1 or split auxiliary files),
 * best-effort fetches `proofs/head-<seq>.ots`, `proofs/headers/<height>.json`, and
 * `ledger/receipts/<recordId>.json` per docs/design/v0.2-full-proof.md.
 */
export async function fetchGitHubSnapshot(
  rawLogin: string,
  fetchFn: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<LoadedArtifact> {
  const login = rawLogin.trim().replace(/^@/, '');
  if (!isValidGitHubLogin(login)) {
    throw new ArtifactLoadError(
      'INVALID_LOGIN',
      `"${rawLogin}" is not a valid GitHub username. Enter a login like "torvalds" or drop a local JSON file.`,
    );
  }

  const fetchImpl: typeof fetch = (url, init) => {
    const timeout = AbortSignal.timeout(20_000);
    return fetchFn(url, { ...init, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  };
  const urls = buildRawSnapshotUrls(login);
  let res: Response;
  try {
    res = await fetchImpl(urls.snapshotBundle, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
  } catch (err) {
    throw new ArtifactLoadError(
      'NETWORK_ERROR',
      `Network request to raw.githubusercontent.com failed (${err instanceof Error ? err.message : String(err)}). You can still verify offline by dropping a local snapshot-bundle.json.`,
    );
  }

  if (res.status === 404) {
    throw new ArtifactLoadError(
      'NOT_FOUND',
      `No GitReceipt snapshot found for @${login} at ${login}/${login} (branch gitreceipt-data). Ensure the profile repository is public and the GitReceipt workflow has completed at least one run.`,
    );
  }

  if (!res.ok) {
    throw new ArtifactLoadError(
      'NETWORK_ERROR',
      `GitHub returned HTTP ${res.status} while loading @${login}'s snapshot bundle.`,
    );
  }

  const text = await res.text();
  const artifact = parseArtifactJson(text, {
    sourceLabel: `${login}/${login} · gitreceipt-data`,
    sourceUrl: urls.snapshotBundle,
    login,
  });

  if (artifact.kind !== 'snapshot') {
    throw new ArtifactLoadError('UNSUPPORTED_FORMAT', 'A GitHub profile must serve a full snapshot.');
  }

  const snap = artifact.raw;
  const cachedOwnerId = fetchFn === fetch ? readCachedOwnerUserId(login) : null;
  let loadWarnings: readonly string[] = [];
  if (cachedOwnerId === null || cachedOwnerId !== snap.manifest.contributor.userId) {
    const ownerCheck = await checkProfileOwnerStatus(login, snap.manifest.contributor, fetchImpl, {
      allowRateLimitedLoginMatch: true,
    });
    if (ownerCheck.status === 'confirmed' && fetchFn === fetch) {
      writeCachedOwnerUserId(login, snap.manifest.contributor.userId);
    } else if (ownerCheck.status === 'rate_limited_login_match') {
      loadWarnings = [ownerCheck.warning];
    }
  }
  const heads: HeadProofEntry[] = [...(snap.proofs?.heads ?? [])];
  const headers: BitcoinBlockHeaderRecord[] = [...(snap.proofs?.headers ?? [])];
  const receipts: OriginReceiptFile[] = [...(snap.receipts ?? [])];

  const headSeq = extractHeadSeqFromEnvelope(snap.head.bundle);
  const headDigest = computeHeadBundleDigest(snap.head);

  // Fetch proofs/head-<seq>.ots if not already embedded
  if (headSeq !== null && !heads.some((h) => h.headSeq === headSeq)) {
    try {
      const otsRes = await fetchImpl(urls.headProofPath(headSeq));
      if (otsRes.ok) {
        const bytes = new Uint8Array(await otsRes.arrayBuffer());
        if (bytes.length > 0) {
          let bitcoinBlockHeight: number | null = null;
          let status: 'pending' | 'confirmed' = 'pending';
          try {
            const parsedOts = parseOtsFile(bytes);
            const extracted = extractOtsCommitments(parsedOts);
            const firstBtc = extracted.bitcoinAttestations[0];
            if (firstBtc) {
              bitcoinBlockHeight = firstBtc.height;
              status = 'confirmed';
            }
          } catch {
            // Preserve raw bytes so verifier reports TEMPORAL_ANCHOR_INVALID cleanly
          }

          heads.push({
            headSeq,
            headDigest,
            otsBase64: bytesToBase64(bytes),
            status,
            bitcoinBlockHeight,
          });
        }
      }
    } catch {
      // Optional auxiliary proof
    }
  }

  // Fetch any missing Bitcoin block headers referenced by head proofs or manifest stats
  const neededHeights = new Set<number>();
  for (const h of heads) {
    if (typeof h.bitcoinBlockHeight === 'number' && h.bitcoinBlockHeight > 0) {
      neededHeights.add(h.bitcoinBlockHeight);
    }
  }
  if (snap.manifest.stats.latestConfirmedBitcoinBlock !== null) {
    neededHeights.add(snap.manifest.stats.latestConfirmedBitcoinBlock);
  }
  const existingHeights = new Set(headers.map((h) => h.height));
  for (const height of neededHeights) {
    if (existingHeights.has(height)) continue;
    try {
      const hdrRes = await fetchImpl(urls.headerPath(height));
      if (hdrRes.ok) {
        const rawHdr: unknown = await hdrRes.json();
        const parsedHdr = BitcoinBlockHeaderRecordSchema.safeParse(rawHdr);
        if (parsedHdr.success) {
          headers.push(parsedHdr.data);
        }
      }
    } catch {
      // Optional auxiliary header
    }
  }

  // Fetch any missing origin receipts advertised in index or for records with mergeCommitSha
  const existingReceiptIds = new Set(receipts.map((r) => r.recordId));
  const candidateReceiptIds = snap.index
    .filter((entry) => entry.hasWebFlowReceipt && !existingReceiptIds.has(entry.recordId))
    .map((entry) => entry.recordId)
    .slice(0, 25);

  if (candidateReceiptIds.length > 0) {
    await Promise.all(
      candidateReceiptIds.map(async (recordId) => {
        try {
          const rRes = await fetchImpl(urls.receiptPath(recordId));
          if (!rRes.ok) return;
          const rawReceipt: unknown = await rRes.json();
          const parsedReceipt = OriginReceiptFileSchema.safeParse(rawReceipt);
          if (parsedReceipt.success) {
            receipts.push(parsedReceipt.data);
          }
        } catch {
          // Optional auxiliary receipt
        }
      }),
    );
  }

  const enriched: SnapshotBundle = {
    ...snap,
    ...(heads.length > 0 || headers.length > 0 ? { proofs: { heads, headers } } : {}),
    ...(receipts.length > 0 ? { receipts } : {}),
  };

  return {
    ...artifact,
    ...(loadWarnings.length > 0 ? { loadWarnings } : {}),
    raw: enriched,
  };
}
