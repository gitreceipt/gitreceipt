import { sanitizeText } from '../escape.js';

const LANGUAGE_COLORS: Readonly<Record<string, string>> = {
  typescript: '#3178c6',
  javascript: '#f1e05a',
  rust: '#dea584',
  go: '#00add8',
  python: '#3572a5',
  java: '#b07219',
  kotlin: '#a97bff',
  swift: '#f05138',
  c: '#555555',
  'c++': '#f34b7d',
  'c#': '#178600',
  ruby: '#701516',
  php: '#4f5d95',
  shell: '#89e051',
  zig: '#ec915c',
  dart: '#00b4ab',
  elixir: '#6e4a7e',
  scala: '#c22d40',
  haskell: '#5e5086',
  lua: '#000080',
  nix: '#7e7eff',
  vue: '#41b883',
  svelte: '#ff3e00',
  html: '#e34c26',
  css: '#663399',
};

export interface SpectralEmissionStyle {
  readonly color: string;
  readonly code: string;
}

const SPECTRAL_LANGUAGES: Readonly<Record<string, SpectralEmissionStyle>> = {
  python: { color: '#60a5fa', code: 'PY' },
  typescript: { color: '#38bdf8', code: 'TS' },
  javascript: { color: '#eab308', code: 'JS' },
  go: { color: '#34d399', code: 'GO' },
  swift: { color: '#fb7185', code: 'SW' },
  rust: { color: '#f59e0b', code: 'RS' },
  java: { color: '#f97316', code: 'JV' },
  kotlin: { color: '#a78bfa', code: 'KT' },
  c: { color: '#94a3b8', code: 'C' },
  'c++': { color: '#f472b6', code: 'C+' },
  'c#': { color: '#4ade80', code: 'C#' },
  ruby: { color: '#f87171', code: 'RB' },
  php: { color: '#818cf8', code: 'PH' },
  shell: { color: '#22c55e', code: 'SH' },
  zig: { color: '#fbbf24', code: 'ZG' },
  dart: { color: '#2dd4bf', code: 'DT' },
  elixir: { color: '#c084fc', code: 'EX' },
  scala: { color: '#ef4444', code: 'SC' },
  haskell: { color: '#a855f7', code: 'HS' },
  lua: { color: '#60a5fa', code: 'LU' },
  nix: { color: '#818cf8', code: 'NX' },
  vue: { color: '#34d399', code: 'VU' },
  svelte: { color: '#fb923c', code: 'SV' },
  html: { color: '#f97316', code: 'HT' },
  css: { color: '#c084fc', code: 'CS' },
};

const SPECTRAL_FALLBACK_COLORS: readonly string[] = [
  '#38bdf8',
  '#34d399',
  '#fb7185',
  '#f59e0b',
  '#a78bfa',
  '#2dd4bf',
];

/**
 * Deterministic language accent dot color (GitHub Linguist palette).
 */
export function resolveLanguageColor(language: string | null, fallback: string): string {
  if (language === null) {
    return fallback;
  }
  const key = language.trim().toLowerCase();
  return Object.hasOwn(LANGUAGE_COLORS, key) ? (LANGUAGE_COLORS[key] ?? fallback) : fallback;
}

/**
 * Deterministic spectral emission line color and 1–2 char instrument code.
 */
export function resolveSpectralEmission(
  language: string | null,
  fallbackIndex: number,
): SpectralEmissionStyle {
  if (language !== null) {
    const key = sanitizeText(language).trim().toLowerCase();
    const known = Object.hasOwn(SPECTRAL_LANGUAGES, key) ? SPECTRAL_LANGUAGES[key] : undefined;
    if (known !== undefined) {
      return known;
    }
    const alphaNum = key.replace(/[^a-z0-9]/g, '').toUpperCase();
    const code = alphaNum.length >= 2 ? alphaNum.slice(0, 2) : alphaNum.length === 1 ? alphaNum : '--';
    const color =
      SPECTRAL_FALLBACK_COLORS[fallbackIndex % SPECTRAL_FALLBACK_COLORS.length] ?? '#38bdf8';
    return { color, code };
  }
  const color =
    SPECTRAL_FALLBACK_COLORS[fallbackIndex % SPECTRAL_FALLBACK_COLORS.length] ?? '#38bdf8';
  return { color, code: '--' };
}
