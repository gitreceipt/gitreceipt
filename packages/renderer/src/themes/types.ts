import type { CardLocale, Manifest, ThemeName } from '@gitreceipt/protocol';

import type { CardLabels } from '../labels.js';
import type {
  AppliedFilterResult,
  CardAnchorStatus,
  ColorMode,
  RepoAggregate,
  RepoHealthSummary,
  UnsignedStatsMetrics,
} from '../types.js';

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
  readonly unsignedStats: UnsignedStatsMetrics | null;
  readonly titleText: string;
  readonly descText: string;
}

export type ThemeRenderer = (ctx: PreparedRenderContext) => string;

export interface ThemeDefinition {
  readonly name: ThemeName;
  readonly width: number;
  readonly render: ThemeRenderer;
}
