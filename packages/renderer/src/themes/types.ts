import type { CardLocale, Manifest, ThemeName } from '@gitreceipt/protocol';

import type { CardLabels } from '../labels.js';
import type {
  AppliedFilterResult,
  CardAnchorStatus,
  ColorMode,
  FeaturedPrItem,
  RepoAggregate,
  RepoHealthSummary,
  UnsignedStatsMetrics,
} from '../types.js';
import type { ResolvedAccent } from './accents.js';

export const SYSTEM_SANS =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif";

export const SYSTEM_MONO =
  "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace";

export interface PreparedRenderContext {
  readonly mode: ColorMode;
  readonly locale: CardLocale;
  readonly labels: CardLabels;
  readonly loginRaw: string;
  readonly generatedAt: string;
  readonly syncDate: string;
  readonly isBackfilling: boolean;
  readonly backfillProcessed: number;
  readonly backfillDiscovered: number;
  readonly syncStatusText: string;
  readonly attestationMode: Manifest['attestationMode'];
  readonly isAttested: boolean;
  readonly isPreview: boolean;
  readonly headSeq: number | null;
  readonly headDigestPrefix: string | null;
  readonly anchorStatus: CardAnchorStatus;
  readonly bitcoinBlockHeight: number | null;
  readonly originReceiptCount: number;
  readonly appliedFilters: AppliedFilterResult;
  readonly health: RepoHealthSummary;
  readonly topRepos: readonly RepoAggregate[];
  readonly featuredPrs: readonly FeaturedPrItem[];
  readonly accent: ResolvedAccent | null;
  readonly customTitle: string | null;
  readonly totalAdditions: number;
  readonly totalDeletions: number;
  readonly topLanguages: readonly string[];
  readonly unsignedStats: UnsignedStatsMetrics | null;
  readonly titleText: string;
  readonly descText: string;
}

export type ThemeRenderer = (ctx: PreparedRenderContext) => string;

export interface ThemeDefinition {
  readonly name: ThemeName;
  readonly width: number;
  readonly layout: 'narrow' | 'wide';
  readonly author: string;
  readonly description: Readonly<Record<CardLocale, string>>;
  readonly supportsAccent: boolean;
  readonly supportsFeatured: boolean;
  readonly render: ThemeRenderer;
}
