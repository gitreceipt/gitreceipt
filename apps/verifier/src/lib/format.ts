export function escapeHtml(input: string): string {
  return input
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function formatIsoDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  return new Date(parsed).toISOString().slice(0, 10);
}

export function formatIsoDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  return new Date(parsed).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
}

export function shortHex(hex: string | null | undefined, head = 8, tail = 6): string {
  if (!hex) return '—';
  if (hex.length <= head + tail + 1) return hex;
  return `${hex.slice(0, head)}…${hex.slice(-tail)}`;
}

export function formatInt(n: number): string {
  return n.toLocaleString('en-US');
}

export function formatPadded(n: number): string {
  return n >= 0 && n < 10 ? String(n).padStart(2, '0') : formatInt(n);
}

export function formatStars(stars: number): string {
  if (stars >= 1000) {
    const k = stars / 1000;
    return `${k >= 100 ? Math.round(k) : k.toFixed(1).replace(/\.0$/, '')}k`;
  }
  return String(stars);
}

export function isValidGitHubLogin(login: string): boolean {
  return /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/.test(login);
}

export function parseUrlUserParam(search: string): string | null {
  const params = new URLSearchParams(search);
  const raw = params.get('u');
  if (!raw) return null;
  const trimmed = raw.trim().replace(/^@/, '');
  return trimmed.length > 0 ? trimmed : null;
}

export function parseUrlPreviewParam(search: string): string | null {
  const params = new URLSearchParams(search);
  const raw = params.get('preview');
  if (!raw) return null;
  const trimmed = raw.trim().replace(/^@/, '');
  return trimmed.length > 0 ? trimmed : null;
}

export function parseUrlWrappedYear(search: string, defaultYear = 2026): number | null {
  const params = new URLSearchParams(search);
  const raw = params.get('wrapped');
  if (!raw) return null;
  const normalized = raw.trim().toLowerCase();
  if (normalized === '1' || normalized === 'true') {
    return defaultYear;
  }
  if (/^\d{4}$/.test(normalized)) {
    const year = Number(normalized);
    if (year >= 2008 && year <= defaultYear) {
      return year;
    }
  }
  return null;
}

export function parseUrlWrappedParam(search: string): boolean {
  return parseUrlWrappedYear(search) !== null;
}

export function buildRawSnapshotUrls(login: string): {
  readonly base: string;
  readonly snapshotBundle: string;
  readonly headProofPath: (headSeq: number) => string;
  readonly headerPath: (height: number) => string;
  readonly receiptPath: (recordId: string) => string;
} {
  const safe = encodeURIComponent(login);
  const base = `https://raw.githubusercontent.com/${safe}/${safe}/gitreceipt-data`;
  return {
    base,
    snapshotBundle: `${base}/ledger/snapshot-bundle.json`,
    headProofPath: (headSeq: number) => `${base}/proofs/head-${headSeq}.ots`,
    headerPath: (height: number) => `${base}/proofs/headers/${height}.json`,
    receiptPath: (recordId: string) => `${base}/ledger/receipts/${encodeURIComponent(recordId)}.json`,
  };
}

export function buildMempoolBlockUrl(blockHash: string | null, height: number | null): string | null {
  if (blockHash && /^[0-9a-fA-F]{64}$/.test(blockHash)) {
    return `https://mempool.space/block/${blockHash.toLowerCase()}`;
  }
  if (height !== null && height > 0) {
    return `https://mempool.space/block-height/${height}`;
  }
  return null;
}

export function buildBlockstreamBlockUrl(blockHash: string | null, height: number | null): string | null {
  if (blockHash && /^[0-9a-fA-F]{64}$/.test(blockHash)) {
    return `https://blockstream.info/block/${blockHash.toLowerCase()}`;
  }
  if (height !== null && height > 0) {
    return `https://blockstream.info/block-height/${height}`;
  }
  return null;
}

export function buildRekorLogUrl(logIndex: string | null): string | null {
  if (!logIndex || !/^\d+$/.test(logIndex)) return null;
  return `https://search.sigstore.dev/?logIndex=${encodeURIComponent(logIndex)}`;
}

export function buildGitHubPrUrl(repoFullName: string, prNumber: number): string | null {
  if (!/^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(repoFullName)) return null;
  if (!Number.isInteger(prNumber) || prNumber <= 0) return null;
  return `https://github.com/${repoFullName}/pull/${prNumber}`;
}
