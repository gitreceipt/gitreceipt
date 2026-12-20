import type {
  CardLocale,
  DisplayFilters,
  Manifest,
  ProofIndex,
  ProofIndexEntry,
  StatsOnlyLedger,
  ThemeName,
  UpstreamStatus,
} from '@gitreceipt/protocol';

export type ColorMode = 'light' | 'dark';

export interface HeadMeta {
  readonly headSeq: number;
  readonly headDigestPrefix: string;
}

export type CardAnchorStatus = 'none' | 'pending' | 'confirmed';

export interface AnchorMeta {
  readonly status: CardAnchorStatus;
  readonly bitcoinBlockHeight?: number | null | undefined;
}

export interface RenderCardInput {
  readonly manifest: Manifest;
  readonly index: ProofIndex;
  readonly statsOnly?: StatsOnlyLedger | null | undefined;
  readonly theme: ThemeName;
  readonly locale?: CardLocale;
  readonly headMeta?: HeadMeta | null | undefined;
  readonly anchorMeta?: AnchorMeta | null | undefined;
  readonly originReceiptCount?: number | null | undefined;
  readonly preview?: boolean | undefined;
}

export interface AppliedFilterResult {
  readonly activeTotal: number;
  readonly shownCount: number;
  readonly filteredEntries: readonly ProofIndexEntry[];
  readonly disclosureParts: readonly string[];
  readonly disclosureText: string | null;
}

export interface RenderCardOutput {
  readonly lightSvg: string;
  readonly darkSvg: string;
  readonly appliedFilters: AppliedFilterResult;
}

export type SvgSafetyResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly errors: readonly string[] };

export type FilterCriteria = Pick<
  DisplayFilters,
  'minStars' | 'excludeSelfMerged' | 'blacklistedRepoIds'
>;

export interface RepoAggregate {
  readonly repoId: number;
  readonly repoFullName: string;
  readonly prCount: number;
  readonly stars: number;
  readonly primaryLanguage: string | null;
  readonly upstreamStatus: UpstreamStatus;
  readonly additions: number;
  readonly deletions: number;
}

export interface RepoHealthSummary {
  readonly uniqueRepos: number;
  readonly aliveRepos: number;
  readonly archivedRepos: number;
  readonly goneRepos: number;
  readonly unknownRepos: number;
}

export interface UnsignedStatsMetrics {
  readonly mergedCount: number;
  readonly closedUnmergedCount: number;
  readonly openCount: number;
  readonly mergeRate: number | null;
  readonly medianMergeTimeHours: number | null;
}
