import type { AccentPreset } from '@gitreceipt/protocol';

import type { ColorMode } from '../types.js';

export interface ResolvedAccent {
  readonly input: string;
  readonly ink: string;
  readonly softBg: string;
  readonly border: string;
}

interface AccentSwatch {
  readonly light: { readonly ink: string; readonly softBg: string; readonly border: string };
  readonly dark: { readonly ink: string; readonly softBg: string; readonly border: string };
}

export const ACCENT_SWATCHES: Readonly<Record<AccentPreset, AccentSwatch>> = {
  vermilion: {
    light: { ink: '#b42318', softBg: '#fef2f2', border: '#f3c6c2' },
    dark: { ink: '#f07167', softBg: '#2b1919', border: '#5c2b29' },
  },
  cobalt: {
    light: { ink: '#1d4ed8', softBg: '#eff6ff', border: '#bfdbfe' },
    dark: { ink: '#60a5fa', softBg: '#172236', border: '#28406b' },
  },
  emerald: {
    light: { ink: '#157f4b', softBg: '#ecfdf5', border: '#bbf7d0' },
    dark: { ink: '#4ade80', softBg: '#132a1f', border: '#23533a' },
  },
  amber: {
    light: { ink: '#b45309', softBg: '#fffbeb', border: '#fde68a' },
    dark: { ink: '#fbbf24', softBg: '#2b2214', border: '#5c441c' },
  },
  violet: {
    light: { ink: '#6d28d9', softBg: '#f5f3ff', border: '#ddd6fe' },
    dark: { ink: '#c084fc', softBg: '#241a33', border: '#4b316b' },
  },
  slate: {
    light: { ink: '#334155', softBg: '#f1f5f9', border: '#cbd5e1' },
    dark: { ink: '#cbd5e1', softBg: '#1e242d', border: '#3b4452' },
  },
};

const HEX_COLOR_REGEX = /^#[0-9a-f]{6}$/;

function clampChannel(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function toHex(r: number, g: number, b: number): string {
  return `#${clampChannel(r).toString(16).padStart(2, '0')}${clampChannel(g).toString(16).padStart(2, '0')}${clampChannel(b).toString(16).padStart(2, '0')}`;
}

function parseHex(hex: string): readonly [number, number, number] {
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

function mixRgb(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  ratioB: number,
): string {
  const ratioA = 1 - ratioB;
  return toHex(
    a[0] * ratioA + b[0] * ratioB,
    a[1] * ratioA + b[1] * ratioB,
    a[2] * ratioA + b[2] * ratioB,
  );
}

function relativeLuminance([r, g, b]: readonly [number, number, number]): number {
  const toLinear = (c: number): number => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

/**
 * Resolve an accent preset or custom `#RRGGBB` hex color into contrast-safe light/dark tokens.
 * Invalid values fail closed and return `null` so themes fall back to their native palette.
 */
export function resolveAccentColor(
  accent: string | null | undefined,
  mode: ColorMode,
): ResolvedAccent | null {
  if (accent === null || accent === undefined) {
    return null;
  }
  const normalized = accent.trim().toLowerCase();
  if (normalized.length === 0) {
    return null;
  }

  if (Object.hasOwn(ACCENT_SWATCHES, normalized)) {
    const swatch = ACCENT_SWATCHES[normalized as AccentPreset][mode];
    return {
      input: normalized,
      ink: swatch.ink,
      softBg: swatch.softBg,
      border: swatch.border,
    };
  }

  if (!HEX_COLOR_REGEX.test(normalized)) {
    return null;
  }

  const rgb = parseHex(normalized);
  const lum = relativeLuminance(rgb);

  if (mode === 'light') {
    // Darken overly bright custom colors on light paper to preserve readable text contrast
    const ink = lum > 0.36 ? mixRgb(rgb, [24, 24, 27], 0.42) : normalized;
    return {
      input: normalized,
      ink,
      softBg: mixRgb(rgb, [255, 255, 255], 0.88),
      border: mixRgb(rgb, [255, 255, 255], 0.62),
    };
  }

  // Lift overly dark custom colors on dark surfaces to preserve readable contrast
  const ink = lum < 0.22 ? mixRgb(rgb, [240, 246, 252], 0.46) : normalized;
  return {
    input: normalized,
    ink,
    softBg: mixRgb(rgb, [13, 17, 23], 0.82),
    border: mixRgb(rgb, [13, 17, 23], 0.56),
  };
}
