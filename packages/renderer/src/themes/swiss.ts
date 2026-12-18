import type { ThemeDefinition } from './types.js';

const SWISS_SANS =
  "'Helvetica Neue', Helvetica, -apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif";
const SWISS_MONO =
  "'SFMono-Regular', ui-monospace, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace";

/**
 * Swiss Grid theme — crisp International Typographic Style inspired by Linear & Vercel:
 * tight architectural radii, structural hairline rules, high-contrast ink, restrained accent bar.
 */
export const SWISS_THEME: ThemeDefinition = {
  name: 'swiss',
  cardRadius: 4,
  innerRadius: 2,
  pillRadius: 2,
  sansFont: SWISS_SANS,
  monoFont: SWISS_MONO,
  primaryFont: 'sans',
  headerStyle: 'swiss',
  palettes: {
    light: {
      bg: '#fcfcfb',
      surface: '#f5f5f4',
      surfaceSubtle: '#f9f9f8',
      chromeBg: '#18181b',
      border: '#d4d4d8',
      divider: '#e4e4e7',
      textPrimary: '#09090b',
      textSecondary: '#3f3f46',
      textMuted: '#71717a',
      accent: '#dc2626',
      accentSoft: '#fef2f2',
      barTrack: '#e4e4e7',
      barFill: '#18181b',
      statusOk: '#15803d',
      statusOkBg: '#f0fdf4',
      statusWarn: '#b45309',
      statusWarnBg: '#fffbeb',
      statusGone: '#b91c1c',
      statusGoneBg: '#fef2f2',
      badgeBg: '#f4f4f5',
      badgeBorder: '#d4d4d8',
      badgeText: '#27272a',
      disclosureBg: '#f4f4f5',
      disclosureText: '#52525b',
    },
    dark: {
      bg: '#09090b',
      surface: '#111114',
      surfaceSubtle: '#141417',
      chromeBg: '#fafafa',
      border: '#27272a',
      divider: '#1f1f23',
      textPrimary: '#fafafa',
      textSecondary: '#a1a1aa',
      textMuted: '#71717a',
      accent: '#ef4444',
      accentSoft: '#271315',
      barTrack: '#27272a',
      barFill: '#e4e4e7',
      statusOk: '#4ade80',
      statusOkBg: '#0c2317',
      statusWarn: '#fbbf24',
      statusWarnBg: '#271d0c',
      statusGone: '#f87171',
      statusGoneBg: '#2b1214',
      badgeBg: '#18181b',
      badgeBorder: '#3f3f46',
      badgeText: '#d4d4d8',
      disclosureBg: '#141417',
      disclosureText: '#a1a1aa',
    },
  },
};
