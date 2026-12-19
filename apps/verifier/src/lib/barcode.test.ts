import { describe, expect, it } from 'vitest';

import {
  deterministicFallbackHex8,
  formatSnapshotCode,
  renderBarcodeSvg,
  renderSawtoothEdgeSvg,
} from './barcode.js';

describe('barcode & sawtooth contour', () => {
  it('generates deterministic visual barcode SVG rects for 8-char hex digests', () => {
    const svgA = renderBarcodeSvg('5d04fb9b');
    const svgB = renderBarcodeSvg('5D04FB9B');
    expect(svgA).toBe(svgB);
    expect(svgA).toContain('<rect ');
    expect(svgA).toContain('aria-label="Snapshot fingerprint barcode 5D04-FB9B"');
  });

  it('falls back deterministically when input is not hex', () => {
    const fallback = deterministicFallbackHex8('octocat');
    expect(fallback).toMatch(/^[0-9a-f]{8}$/);
    expect(deterministicFallbackHex8('octocat')).toBe(fallback);
    expect(formatSnapshotCode('a1b2c3d4')).toBe('A1B2-C3D4');
  });

  it('renders both top and bottom 29-tooth sawtooth SVG edges', () => {
    const top = renderSawtoothEdgeSvg('top');
    const bottom = renderSawtoothEdgeSvg('bottom');
    expect(top).toContain('receipt-edge-top');
    expect(bottom).toContain('receipt-edge-bottom');
    expect(top).toContain('viewBox="0 0 348 8"');
    expect(bottom).toContain('viewBox="0 0 348 8"');
  });
});
