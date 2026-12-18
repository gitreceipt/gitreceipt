import type { ThemeName } from '@gitreceipt/protocol';

import { GITHUB_THEME } from './github.js';
import { SWISS_THEME } from './swiss.js';
import { TERMINAL_THEME } from './terminal.js';
import type { ThemeDefinition } from './types.js';

export type { ThemeDefinition, ThemePalette } from './types.js';
export { GITHUB_THEME } from './github.js';
export { SWISS_THEME } from './swiss.js';
export { TERMINAL_THEME } from './terminal.js';

export const THEMES: Readonly<Record<ThemeName, ThemeDefinition>> = {
  github: GITHUB_THEME,
  swiss: SWISS_THEME,
  terminal: TERMINAL_THEME,
};

export function getTheme(name: ThemeName): ThemeDefinition {
  return THEMES[name];
}

const LANGUAGE_COLORS: Readonly<Record<string, string>> = {
  typescript: '#3178c6',
  javascript: '#d4b830',
  rust: '#ce6b42',
  go: '#00add8',
  python: '#3572a5',
  java: '#b07219',
  kotlin: '#a97bff',
  swift: '#f05138',
  c: '#707b8a',
  'c++': '#f34b7d',
  'c#': '#178600',
  ruby: '#cc342d',
  php: '#6e7cb9',
  shell: '#5ca937',
  zig: '#ec915c',
  dart: '#00b4ab',
  elixir: '#8a5ec9',
  scala: '#dc322f',
  haskell: '#6e589a',
  lua: '#2c5ba8',
  nix: '#7e7eff',
  vue: '#41b883',
  svelte: '#ff3e00',
  html: '#e34c26',
  css: '#663399',
};

/**
 * Deterministic muted accent dot color for a repository's primary language.
 */
export function resolveLanguageColor(language: string | null, fallback: string): string {
  if (language === null) {
    return fallback;
  }
  const key = language.trim().toLowerCase();
  return LANGUAGE_COLORS[key] ?? fallback;
}
