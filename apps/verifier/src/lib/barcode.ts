/**
 * Deterministic ISO/IEC 15417 Code-128 style vector barcode and sawtooth thermal edges.
 * Mirrors packages/renderer/src/themes/receipt.ts so the browser receipt slip shares
 * the exact physical archival fingerprint of the GitReceipt SVG card.
 */

const NIBBLE_BARS: readonly (readonly [number, number, number, number, number, number])[] = [
  [2, 1, 2, 2, 2, 2], // 0
  [2, 2, 2, 1, 2, 2], // 1
  [2, 2, 2, 2, 2, 1], // 2
  [1, 2, 1, 2, 2, 3], // 3
  [1, 2, 1, 3, 2, 2], // 4
  [1, 3, 1, 2, 2, 2], // 5
  [1, 2, 2, 2, 1, 3], // 6
  [1, 2, 2, 3, 1, 2], // 7
  [1, 3, 2, 2, 1, 2], // 8
  [2, 2, 1, 2, 1, 3], // 9
  [2, 2, 1, 3, 1, 2], // a
  [2, 3, 1, 2, 1, 2], // b
  [1, 1, 2, 2, 3, 2], // c
  [1, 2, 2, 1, 3, 2], // d
  [1, 2, 2, 2, 3, 1], // e
  [1, 1, 3, 2, 2, 2], // f
];

const START_GUARD: readonly number[] = [2, 1, 1, 2, 1, 1];
const STOP_GUARD: readonly number[] = [2, 1, 1, 1, 2];

export function deterministicFallbackHex8(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0).toString(16).padStart(8, '0');
}

function charToNibble(ch: string): number {
  const cp = ch.codePointAt(0) ?? 0;
  if (cp >= 0x30 && cp <= 0x39) return cp - 0x30;
  if (cp >= 0x61 && cp <= 0x66) return cp - 0x61 + 10;
  if (cp >= 0x41 && cp <= 0x46) return cp - 0x41 + 10;
  return cp & 0x0f;
}

export function formatSnapshotCode(hexPrefix: string): string {
  const cleaned = hexPrefix.replace(/[^0-9a-fA-F]/g, '').slice(0, 8).toUpperCase().padEnd(8, '0');
  return `${cleaned.slice(0, 4)}-${cleaned.slice(4, 8)}`;
}

export function renderBarcodeSvg(hexPrefix: string): string {
  const normalized = hexPrefix.replace(/[^0-9a-fA-F]/g, '').toLowerCase();
  const code = normalized.length >= 8 ? normalized.slice(0, 8) : deterministicFallbackHex8(hexPrefix);
  const runs: number[] = [...START_GUARD];

  for (let i = 0; i < 8; i += 1) {
    const ch = code[i] ?? '0';
    const pattern = NIBBLE_BARS[charToNibble(ch)] ?? NIBBLE_BARS[0];
    if (pattern !== undefined) {
      runs.push(...pattern);
    }
  }
  runs.push(...STOP_GUARD);

  let totalUnits = 0;
  for (const r of runs) totalUnits += r;

  const width = 260;
  const height = 28;
  const unit = width / totalUnits;
  const rects: string[] = [];
  let cursor = 0;

  for (let i = 0; i < runs.length; i += 1) {
    const run = runs[i] ?? 1;
    if (i % 2 === 0) {
      const x = cursor * unit;
      const w = Math.max(1, run * unit - 0.1);
      rects.push(`<rect x="${x.toFixed(2)}" y="0" width="${w.toFixed(2)}" height="${height}" fill="currentColor"/>`);
    }
    cursor += run;
  }

  return `<svg class="receipt-barcode-svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Snapshot fingerprint barcode ${formatSnapshotCode(code)}">${rects.join('')}</svg>`;
}

/**
 * Renders the 29-tooth sawtooth thermal paper edge (`TOOTH_DEPTH = 6` across `348px`),
 * matching `packages/renderer/src/themes/receipt.ts`.
 */
export function renderSawtoothEdgeSvg(position: 'top' | 'bottom'): string {
  const width = 348;
  const toothCount = 29;
  const depth = 6;
  const step = width / toothCount;
  const inset = 0.75;
  const innerWidth = width - inset * 2;
  const innerStep = innerWidth / toothCount;

  if (position === 'top') {
    const fillSegs: string[] = [`M ${inset} ${depth + 1}`];
    const strokeSegs: string[] = [`M ${inset} ${depth + 0.5}`];
    for (let i = 0; i < toothCount; i += 1) {
      const peakX = inset + (i + 0.5) * innerStep;
      const valleyX = i === toothCount - 1 ? width - inset : inset + (i + 1) * innerStep;
      const pStr = `L ${peakX.toFixed(2)} ${inset} L ${valleyX.toFixed(2)} ${depth + 0.5}`;
      fillSegs.push(pStr);
      strokeSegs.push(pStr);
    }
    fillSegs.push(`L ${width - inset} ${depth + 2} L ${inset} ${depth + 2} Z`);
    return `<svg class="receipt-edge receipt-edge-top" viewBox="0 0 ${width} ${depth + 2}" preserveAspectRatio="none" aria-hidden="true"><path d="${fillSegs.join(' ')}" fill="var(--receipt-paper)"/><path d="${strokeSegs.join(' ')}" fill="none" stroke="var(--receipt-rule)" stroke-width="1" stroke-linejoin="miter"/></svg>`;
  }

  const h = depth + 2;
  const fillSegs: string[] = [`M ${inset} 0 L ${width - inset} 0 L ${width - inset} 1.5`];
  const strokeSegs: string[] = [`M ${width - inset} 1.5`];
  for (let i = toothCount - 1; i >= 0; i -= 1) {
    const peakX = inset + (i + 0.5) * innerStep;
    const valleyX = i === 0 ? inset : inset + i * innerStep;
    const pStr = `L ${peakX.toFixed(2)} ${(h - inset).toFixed(2)} L ${valleyX.toFixed(2)} 1.5`;
    fillSegs.push(pStr);
    strokeSegs.push(pStr);
  }
  fillSegs.push('Z');
  void step;
  return `<svg class="receipt-edge receipt-edge-bottom" viewBox="0 0 ${width} ${h}" preserveAspectRatio="none" aria-hidden="true"><path d="${fillSegs.join(' ')}" fill="var(--receipt-paper)"/><path d="${strokeSegs.join(' ')}" fill="none" stroke="var(--receipt-rule)" stroke-width="1" stroke-linejoin="miter"/></svg>`;
}
