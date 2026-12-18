import type { ThemeName } from '@gitreceipt/protocol';

import type { ColorMode } from '../types.js';

export interface ThemePalette {
  readonly bg: string;
  readonly surface: string;
  readonly surfaceSubtle: string;
  readonly chromeBg: string;
  readonly border: string;
  readonly divider: string;
  readonly textPrimary: string;
  readonly textSecondary: string;
  readonly textMuted: string;
  readonly accent: string;
  readonly accentSoft: string;
  readonly barTrack: string;
  readonly barFill: string;
  readonly statusOk: string;
  readonly statusOkBg: string;
  readonly statusWarn: string;
  readonly statusWarnBg: string;
  readonly statusGone: string;
  readonly statusGoneBg: string;
  readonly badgeBg: string;
  readonly badgeBorder: string;
  readonly badgeText: string;
  readonly disclosureBg: string;
  readonly disclosureText: string;
}

export interface ThemeDefinition {
  readonly name: ThemeName;
  readonly cardRadius: number;
  readonly innerRadius: number;
  readonly pillRadius: number;
  readonly sansFont: string;
  readonly monoFont: string;
  readonly primaryFont: 'sans' | 'mono';
  readonly headerStyle: 'native' | 'swiss' | 'terminal';
  readonly palettes: Readonly<Record<ColorMode, ThemePalette>>;
}
