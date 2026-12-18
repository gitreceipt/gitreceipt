import type { ThemeDefinition } from './types.js';

const SYSTEM_SANS =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif";
const SYSTEM_MONO =
  "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace";

/**
 * GitHub Native theme — designed to sit seamlessly inside a GitHub profile README
 * in both light and dark modes with Primer-inspired contrast and PR-merged purple accents.
 */
export const GITHUB_THEME: ThemeDefinition = {
  name: 'github',
  cardRadius: 12,
  innerRadius: 8,
  pillRadius: 10,
  sansFont: SYSTEM_SANS,
  monoFont: SYSTEM_MONO,
  primaryFont: 'sans',
  headerStyle: 'native',
  palettes: {
    light: {
      bg: '#ffffff',
      surface: '#f6f8fa',
      surfaceSubtle: '#f9fafb',
      chromeBg: '#f6f8fa',
      border: '#d0d7de',
      divider: '#e6ebf1',
      textPrimary: '#1f2328',
      textSecondary: '#59636e',
      textMuted: '#656d76',
      accent: '#8250df',
      accentSoft: '#fbefff',
      barTrack: '#eaeef2',
      barFill: '#8250df',
      statusOk: '#1a7f37',
      statusOkBg: '#dafbe1',
      statusWarn: '#9a6700',
      statusWarnBg: '#fff8c5',
      statusGone: '#cf222e',
      statusGoneBg: '#ffebe9',
      badgeBg: '#f6f8fa',
      badgeBorder: '#d0d7de',
      badgeText: '#59636e',
      disclosureBg: '#f6f8fa',
      disclosureText: '#59636e',
    },
    dark: {
      bg: '#0d1117',
      surface: '#161b22',
      surfaceSubtle: '#131820',
      chromeBg: '#161b22',
      border: '#30363d',
      divider: '#21262d',
      textPrimary: '#e6edf3',
      textSecondary: '#9198a1',
      textMuted: '#7d8590',
      accent: '#a371f7',
      accentSoft: '#241b35',
      barTrack: '#21262d',
      barFill: '#a371f7',
      statusOk: '#3fb950',
      statusOkBg: '#12261e',
      statusWarn: '#d29922',
      statusWarnBg: '#272115',
      statusGone: '#f85149',
      statusGoneBg: '#2d1619',
      badgeBg: '#161b22',
      badgeBorder: '#30363d',
      badgeText: '#9198a1',
      disclosureBg: '#161b22',
      disclosureText: '#8b949e',
    },
  },
};
