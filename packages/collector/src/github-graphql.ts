import {
  AuthorAssociationSchema,
  GRAPHQL_SEARCH_BISECT_THRESHOLD,
  UPSTREAM_PROBE_BATCH_SIZE,
  type AuthorAssociation,
  type StatsOnlyEntry,
} from '@gitreceipt/protocol';

import {
  GitHubApiError,
  type GitHubClient,
  type ResolvedContributorAccount,
} from './github-client.js';

const MS_PER_DAY = 86_400_000;
const OVERLAP_WINDOW_HOURS = 48;
const MIN_GITHUB_YEAR = 2007;

export const SEARCH_MERGED_PRS_QUERY = /* GraphQL */ `
  query SearchExternalMergedPRs($query: String!, $cursor: String) {
    search(query: $query, type: ISSUE, first: 100, after: $cursor) {
      issueCount
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        __typename
        ... on PullRequest {
          id
          number
          title
          state
          createdAt
          mergedAt
          closedAt
          baseRefName
          headRefOid
          additions
          deletions
          changedFiles
          authorAssociation
          author {
            __typename
            login
            ... on User {
              databaseId
            }
          }
          mergedBy {
            __typename
            login
            ... on User {
              databaseId
            }
            ... on Bot {
              databaseId
            }
            ... on Mannequin {
              databaseId
            }
            ... on Organization {
              databaseId
            }
          }
          mergeCommit {
            oid
            tree {
              oid
            }
            parents(first: 10) {
              nodes {
                oid
              }
            }
          }
          repository {
            databaseId
            id
            nameWithOwner
            createdAt
            isPrivate
            isFork
            isArchived
            stargazerCount
            primaryLanguage {
              name
            }
            licenseInfo {
              spdxId
            }
            owner {
              __typename
              ... on User {
                databaseId
                login
              }
              ... on Organization {
                databaseId
                login
              }
            }
          }
        }
      }
    }
  }
`;

export const SEARCH_STATS_ONLY_PRS_QUERY = /* GraphQL */ `
  query SearchExternalStatsOnlyPRs($query: String!, $cursor: String) {
    search(query: $query, type: ISSUE, first: 100, after: $cursor) {
      issueCount
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        __typename
        ... on PullRequest {
          id
          number
          title
          state
          createdAt
          closedAt
          additions
          deletions
          authorAssociation
          author {
            __typename
            login
            ... on User {
              databaseId
            }
          }
          repository {
            databaseId
            nameWithOwner
            isPrivate
            stargazerCount
            primaryLanguage {
              name
            }
            owner {
              __typename
              ... on User {
                databaseId
                login
              }
              ... on Organization {
                databaseId
                login
              }
            }
          }
        }
      }
    }
  }
`;

interface RawActorNode {
  readonly __typename?: string;
  readonly login?: string | null;
  readonly databaseId?: number | null;
}

interface RawRepoOwnerNode {
  readonly __typename?: string;
  readonly databaseId?: number | null;
  readonly login?: string | null;
}

interface RawRepositoryNode {
  readonly databaseId?: number | null;
  readonly id?: string | null;
  readonly nameWithOwner?: string | null;
  readonly createdAt?: string | null;
  readonly isPrivate?: boolean | null;
  readonly isFork?: boolean | null;
  readonly isArchived?: boolean | null;
  readonly stargazerCount?: number | null;
  readonly primaryLanguage?: { readonly name?: string | null } | null;
  readonly licenseInfo?: { readonly spdxId?: string | null } | null;
  readonly owner?: RawRepoOwnerNode | null;
}

interface RawMergeCommitNode {
  readonly oid?: string | null;
  readonly tree?: { readonly oid?: string | null } | null;
  readonly parents?: {
    readonly nodes?: readonly ({ readonly oid?: string | null } | null)[] | null;
  } | null;
}

interface RawPullRequestNode {
  readonly __typename?: string;
  readonly id?: string | null;
  readonly number?: number | null;
  readonly title?: string | null;
  readonly state?: string | null;
  readonly createdAt?: string | null;
  readonly mergedAt?: string | null;
  readonly closedAt?: string | null;
  readonly baseRefName?: string | null;
  readonly headRefOid?: string | null;
  readonly additions?: number | null;
  readonly deletions?: number | null;
  readonly changedFiles?: number | null;
  readonly authorAssociation?: string | null;
  readonly author?: RawActorNode | null;
  readonly mergedBy?: RawActorNode | null;
  readonly mergeCommit?: RawMergeCommitNode | null;
  readonly repository?: RawRepositoryNode | null;
}

interface RawSearchResponse {
  readonly search: {
    readonly issueCount: number;
    readonly pageInfo: {
      readonly hasNextPage: boolean;
      readonly endCursor: string | null;
    };
    readonly nodes: readonly (RawPullRequestNode | null)[];
  };
}

export interface CollectedMergedPullRequest {
  readonly nodeId: string;
  readonly number: number;
  readonly title: string;
  readonly state: 'MERGED';
  readonly createdAt: string;
  readonly mergedAt: string;
  readonly closedAt: string | null;
  readonly baseRefName: string;
  readonly headCommitSha: string;
  readonly mergeCommitSha: string | null;
  readonly gitObjects: {
    readonly mergeCommitTreeSha: string;
    readonly mergeCommitParentShas: readonly string[];
  } | null;
  readonly mergedBy: {
    readonly userId: number | null;
    readonly loginAtCapture: string;
  } | null;
  readonly authorAssociation: AuthorAssociation;
  readonly additions: number;
  readonly deletions: number;
  readonly changedFiles: number;
  readonly repository: {
    readonly repoId: number;
    readonly nodeId: string;
    readonly fullNameAtCapture: string;
    readonly ownerId: number;
    readonly ownerType: 'User' | 'Organization';
    readonly isExternal: true;
    readonly isFork: boolean;
    readonly isArchived: boolean;
    readonly createdAt: string;
    readonly starsAtCapture: number;
    readonly primaryLanguage: string | null;
    readonly licenseSpdx: string | null;
  };
}

export type CheckpointReason = 'soft_timeout' | 'rate_limit';

export interface CollectionBudget {
  readonly startedAtMs: number;
  readonly softTimeoutMs: number;
  readonly minRateLimitRemaining: number;
  readonly nowFn: () => number;
}

export interface MergedPrCollectionResult {
  readonly pullRequests: readonly CollectedMergedPullRequest[];
  readonly discoveredCount: number;
  readonly checkpointed: boolean;
  readonly checkpointReason: CheckpointReason | null;
  readonly resumeCursorYear: number | null;
  readonly queriedRanges: readonly string[];
}

export interface StatsOnlyCollectionResult {
  readonly entries: readonly StatsOnlyEntry[];
  readonly checkpointed: boolean;
  readonly checkpointReason: CheckpointReason | null;
}

export function parseUtcDayIndex(dateStr: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (match === null) {
    throw new Error(`Invalid YYYY-MM-DD date string: "${dateStr}"`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return Math.floor(Date.UTC(year, month - 1, day) / MS_PER_DAY);
}

export function formatUtcDay(dayIndex: number): string {
  const date = new Date(dayIndex * MS_PER_DAY);
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatUtcDate(ms: number): string {
  return formatUtcDay(Math.floor(ms / MS_PER_DAY));
}

export function computeIncrementalOverlapDate(
  cursorIso: string,
  overlapHours = OVERLAP_WINDOW_HOURS,
): string {
  const cursorMs = Date.parse(cursorIso);
  if (Number.isNaN(cursorMs)) {
    throw new Error(`Invalid incremental cursor ISO timestamp: "${cursorIso}"`);
  }
  return formatUtcDate(cursorMs - overlapHours * 3_600_000);
}

export function checkCollectionBudget(
  client: GitHubClient,
  budget: CollectionBudget,
  resource?: 'core' | 'graphql' | 'search',
): CheckpointReason | null {
  if (budget.nowFn() - budget.startedAtMs >= budget.softTimeoutMs) {
    return 'soft_timeout';
  }
  if (client.isRateLimitLow(budget.minRateLimitRemaining, resource)) {
    return 'rate_limit';
  }
  return null;
}

function normalizeOptionalNonEmpty(value: string | null | undefined): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeAuthorAssociation(raw: string | null | undefined): AuthorAssociation {
  const parsed = AuthorAssociationSchema.safeParse(raw);
  return parsed.success ? parsed.data : 'NONE';
}

function normalizeMergedBy(
  raw: RawActorNode | null | undefined,
): { readonly userId: number | null; readonly loginAtCapture: string } | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  const login = normalizeOptionalNonEmpty(raw.login);
  if (login === null) {
    return null;
  }
  const userId =
    typeof raw.databaseId === 'number' &&
    Number.isSafeInteger(raw.databaseId) &&
    raw.databaseId > 0
      ? raw.databaseId
      : null;
  return {
    userId,
    loginAtCapture: login,
  };
}

function normalizeGitObjects(
  mergeCommit: RawMergeCommitNode | null | undefined,
): CollectedMergedPullRequest['gitObjects'] {
  const treeOid = normalizeOptionalNonEmpty(mergeCommit?.tree?.oid)?.toLowerCase() ?? null;
  if (treeOid === null) {
    return null;
  }
  const parentNodes = mergeCommit?.parents?.nodes ?? [];
  const parentShas: string[] = [];
  for (const node of parentNodes) {
    const oid = normalizeOptionalNonEmpty(node?.oid)?.toLowerCase() ?? null;
    if (oid !== null) {
      parentShas.push(oid);
    }
  }
  return {
    mergeCommitTreeSha: treeOid,
    mergeCommitParentShas: parentShas,
  };
}

/**
 * Filter & normalize a raw GraphQL PullRequest node using ONLY objective definitional
 * criteria (RFC §11.3 & IMPLEMENTATION_PLAN §2.8):
 * - `isPrivate === false`
 * - `isExternal === (repo.ownerId !== contributor.userId)`
 * - `state === 'MERGED'`
 * - NEVER drops `isFork === true`!
 */
export function normalizeExternalMergedPrNode(
  node: RawPullRequestNode | null | undefined,
  contributor: ResolvedContributorAccount,
): CollectedMergedPullRequest | null {
  if (node === null || node === undefined || node.__typename !== 'PullRequest') {
    return null;
  }
  if (node.state !== 'MERGED') {
    return null;
  }
  const repo = node.repository;
  if (repo === null || repo === undefined || repo.isPrivate !== false) {
    return null;
  }

  const owner = repo.owner;
  if (
    owner === null ||
    owner === undefined ||
    (owner.__typename !== 'User' && owner.__typename !== 'Organization') ||
    typeof owner.databaseId !== 'number' ||
    !Number.isSafeInteger(owner.databaseId) ||
    owner.databaseId <= 0
  ) {
    return null;
  }

  // Objective definitional criterion: external repository only.
  if (owner.databaseId === contributor.userId) {
    return null;
  }

  // Defense against login-rename race: if author metadata is present, require immutable userId match.
  if (node.author !== undefined && node.author !== null) {
    if (
      node.author.__typename !== 'User' ||
      typeof node.author.databaseId !== 'number' ||
      node.author.databaseId !== contributor.userId
    ) {
      return null;
    }
  }

  const nodeId = normalizeOptionalNonEmpty(node.id);
  const repoNodeId = normalizeOptionalNonEmpty(repo.id);
  const fullName = normalizeOptionalNonEmpty(repo.nameWithOwner);
  const repoCreatedAt = normalizeOptionalNonEmpty(repo.createdAt);
  const createdAt = normalizeOptionalNonEmpty(node.createdAt);
  const mergedAt = normalizeOptionalNonEmpty(node.mergedAt);
  const baseRefName = normalizeOptionalNonEmpty(node.baseRefName);
  const headCommitSha = normalizeOptionalNonEmpty(node.headRefOid)?.toLowerCase() ?? null;

  if (
    nodeId === null ||
    repoNodeId === null ||
    fullName === null ||
    repoCreatedAt === null ||
    createdAt === null ||
    mergedAt === null ||
    baseRefName === null ||
    headCommitSha === null ||
    typeof repo.databaseId !== 'number' ||
    repo.databaseId <= 0 ||
    typeof node.number !== 'number' ||
    node.number <= 0
  ) {
    return null;
  }

  const mergeCommitSha =
    normalizeOptionalNonEmpty(node.mergeCommit?.oid)?.toLowerCase() ?? null;

  return {
    nodeId,
    number: node.number,
    title: typeof node.title === 'string' ? node.title : '',
    state: 'MERGED',
    createdAt,
    mergedAt,
    closedAt: normalizeOptionalNonEmpty(node.closedAt),
    baseRefName,
    headCommitSha,
    mergeCommitSha,
    gitObjects: normalizeGitObjects(node.mergeCommit),
    mergedBy: normalizeMergedBy(node.mergedBy),
    authorAssociation: normalizeAuthorAssociation(node.authorAssociation),
    additions: Math.max(0, Math.trunc(node.additions ?? 0)),
    deletions: Math.max(0, Math.trunc(node.deletions ?? 0)),
    changedFiles: Math.max(0, Math.trunc(node.changedFiles ?? 0)),
    repository: {
      repoId: repo.databaseId,
      nodeId: repoNodeId,
      fullNameAtCapture: fullName,
      ownerId: owner.databaseId,
      ownerType: owner.__typename,
      isExternal: true,
      isFork: Boolean(repo.isFork),
      isArchived: Boolean(repo.isArchived),
      createdAt: repoCreatedAt,
      starsAtCapture: Math.max(0, Math.trunc(repo.stargazerCount ?? 0)),
      primaryLanguage: normalizeOptionalNonEmpty(repo.primaryLanguage?.name),
      licenseSpdx: normalizeOptionalNonEmpty(repo.licenseInfo?.spdxId),
    },
  };
}

export function normalizeExternalStatsOnlyPrNode(
  node: RawPullRequestNode | null | undefined,
  contributor: ResolvedContributorAccount,
): StatsOnlyEntry | null {
  if (node === null || node === undefined || node.__typename !== 'PullRequest') {
    return null;
  }
  if (node.state !== 'OPEN' && node.state !== 'CLOSED') {
    return null;
  }
  const repo = node.repository;
  if (repo === null || repo === undefined || repo.isPrivate !== false) {
    return null;
  }
  const owner = repo.owner;
  if (
    owner === null ||
    owner === undefined ||
    (owner.__typename !== 'User' && owner.__typename !== 'Organization') ||
    typeof owner.databaseId !== 'number' ||
    owner.databaseId <= 0 ||
    owner.databaseId === contributor.userId
  ) {
    return null;
  }
  if (node.author !== undefined && node.author !== null) {
    if (
      node.author.__typename !== 'User' ||
      typeof node.author.databaseId !== 'number' ||
      node.author.databaseId !== contributor.userId
    ) {
      return null;
    }
  }

  const nodeId = normalizeOptionalNonEmpty(node.id);
  const fullName = normalizeOptionalNonEmpty(repo.nameWithOwner);
  const createdAt = normalizeOptionalNonEmpty(node.createdAt);
  if (
    nodeId === null ||
    fullName === null ||
    createdAt === null ||
    typeof repo.databaseId !== 'number' ||
    repo.databaseId <= 0 ||
    typeof node.number !== 'number' ||
    node.number <= 0
  ) {
    return null;
  }

  return {
    nodeId,
    repoFullName: fullName,
    repoId: repo.databaseId,
    starsAtCapture: Math.max(0, Math.trunc(repo.stargazerCount ?? 0)),
    primaryLanguage: normalizeOptionalNonEmpty(repo.primaryLanguage?.name),
    prNumber: node.number,
    title: typeof node.title === 'string' ? node.title : '',
    state: node.state,
    createdAt,
    closedAt: normalizeOptionalNonEmpty(node.closedAt),
    additions: Math.max(0, Math.trunc(node.additions ?? 0)),
    deletions: Math.max(0, Math.trunc(node.deletions ?? 0)),
    authorAssociation: normalizeAuthorAssociation(node.authorAssociation),
    attested: false,
    recordPath: null,
  };
}

/**
 * Date-bisection backfill of external public MERGED PRs from the contributor's account
 * creation year (or resume cursor year) through the current UTC year.
 *
 * Recursively bisects any `[startDay, endDay]` range whose `issueCount > bisectThreshold` (900)
 * until `issueCount <= 900` or single-day granularity is reached.
 */
export async function collectBackfillMergedPullRequests(params: {
  readonly client: GitHubClient;
  readonly contributor: ResolvedContributorAccount;
  readonly budget: CollectionBudget;
  readonly resumeCursorYear?: number | null;
  readonly bisectThreshold?: number;
}): Promise<MergedPrCollectionResult> {
  const { client, contributor, budget } = params;
  const bisectThreshold = params.bisectThreshold ?? GRAPHQL_SEARCH_BISECT_THRESHOLD;

  const accountYear = Math.max(
    MIN_GITHUB_YEAR,
    new Date(contributor.createdAt).getUTCFullYear(),
  );
  const currentYear = Math.max(
    accountYear,
    new Date(budget.nowFn()).getUTCFullYear(),
  );
  const startYear =
    params.resumeCursorYear !== undefined && params.resumeCursorYear !== null
      ? Math.max(accountYear, Math.min(params.resumeCursorYear, currentYear))
      : accountYear;

  const byNodeId = new Map<string, CollectedMergedPullRequest>();
  const queriedRanges: string[] = [];
  let discoveredCount = 0;
  let checkpointed = false;
  let checkpointReason: CheckpointReason | null = null;
  let resumeCursorYear: number | null = null;

  const collectDateRange = async (startDay: number, endDay: number): Promise<void> => {
    const budgetHit = checkCollectionBudget(client, budget, 'graphql');
    if (budgetHit !== null) {
      checkpointed = true;
      checkpointReason = budgetHit;
      return;
    }

    const startDate = formatUtcDay(startDay);
    const endDate = formatUtcDay(endDay);
    const rangeLabel = `${startDate}..${endDate}`;
    const query = `author:${contributor.login} is:pr is:merged is:public created:${rangeLabel}`;
    queriedRanges.push(rangeLabel);

    const firstPage = await client.graphql<RawSearchResponse>(SEARCH_MERGED_PRS_QUERY, {
      query,
      cursor: null,
    });

    const { issueCount } = firstPage.search;
    if (issueCount > bisectThreshold && startDay < endDay) {
      const midDay = Math.floor((startDay + endDay) / 2);
      await collectDateRange(startDay, midDay);
      if (checkpointed) {
        return;
      }
      await collectDateRange(midDay + 1, endDay);
      return;
    }

    discoveredCount += issueCount;
    for (const node of firstPage.search.nodes) {
      const normalized = normalizeExternalMergedPrNode(node, contributor);
      if (normalized !== null) {
        byNodeId.set(normalized.nodeId, normalized);
      }
    }

    let hasNextPage = firstPage.search.pageInfo.hasNextPage;
    let cursor = firstPage.search.pageInfo.endCursor;

    while (hasNextPage && cursor !== null) {
      const pageBudgetHit = checkCollectionBudget(client, budget, 'graphql');
      if (pageBudgetHit !== null) {
        checkpointed = true;
        checkpointReason = pageBudgetHit;
        return;
      }

      const nextPage = await client.graphql<RawSearchResponse>(SEARCH_MERGED_PRS_QUERY, {
        query,
        cursor,
      });

      for (const node of nextPage.search.nodes) {
        const normalized = normalizeExternalMergedPrNode(node, contributor);
        if (normalized !== null) {
          byNodeId.set(normalized.nodeId, normalized);
        }
      }

      hasNextPage = nextPage.search.pageInfo.hasNextPage;
      cursor = nextPage.search.pageInfo.endCursor;
    }
  };

  for (let year = startYear; year <= currentYear; year += 1) {
    const yearStart = parseUtcDayIndex(`${year}-01-01`);
    const yearEnd = parseUtcDayIndex(`${year}-12-31`);
    await collectDateRange(yearStart, yearEnd);
    if (checkpointed) {
      resumeCursorYear = year;
      break;
    }
  }

  return {
    pullRequests: [...byNodeId.values()],
    discoveredCount,
    checkpointed,
    checkpointReason,
    resumeCursorYear,
    queriedRanges,
  };
}

/**
 * Incremental sync of external public MERGED PRs updated since `cursorIso - 48h`.
 * Falls back to `updated:` date-bisection if a window exceeds `bisectThreshold` (900).
 */
export async function collectIncrementalMergedPullRequests(params: {
  readonly client: GitHubClient;
  readonly contributor: ResolvedContributorAccount;
  readonly cursorIso: string;
  readonly budget: CollectionBudget;
  readonly bisectThreshold?: number;
}): Promise<MergedPrCollectionResult> {
  const { client, contributor, cursorIso, budget } = params;
  const bisectThreshold = params.bisectThreshold ?? GRAPHQL_SEARCH_BISECT_THRESHOLD;

  const overlapDate = computeIncrementalOverlapDate(cursorIso, OVERLAP_WINDOW_HOURS);
  const byNodeId = new Map<string, CollectedMergedPullRequest>();
  const queriedRanges: string[] = [];
  let discoveredCount = 0;
  let checkpointed = false;
  let checkpointReason: CheckpointReason | null = null;

  const collectUpdatedRange = async (startDay: number, endDay: number): Promise<void> => {
    const budgetHit = checkCollectionBudget(client, budget, 'graphql');
    if (budgetHit !== null) {
      checkpointed = true;
      checkpointReason = budgetHit;
      return;
    }

    const startDate = formatUtcDay(startDay);
    const endDate = formatUtcDay(endDay);
    const rangeLabel = `updated:${startDate}..${endDate}`;
    const query = `author:${contributor.login} is:pr is:merged is:public ${rangeLabel}`;
    queriedRanges.push(rangeLabel);

    const firstPage = await client.graphql<RawSearchResponse>(SEARCH_MERGED_PRS_QUERY, {
      query,
      cursor: null,
    });

    if (firstPage.search.issueCount > bisectThreshold && startDay < endDay) {
      const midDay = Math.floor((startDay + endDay) / 2);
      await collectUpdatedRange(startDay, midDay);
      if (checkpointed) {
        return;
      }
      await collectUpdatedRange(midDay + 1, endDay);
      return;
    }

    discoveredCount += firstPage.search.issueCount;
    for (const node of firstPage.search.nodes) {
      const normalized = normalizeExternalMergedPrNode(node, contributor);
      if (normalized !== null) {
        byNodeId.set(normalized.nodeId, normalized);
      }
    }

    let hasNextPage = firstPage.search.pageInfo.hasNextPage;
    let cursor = firstPage.search.pageInfo.endCursor;

    while (hasNextPage && cursor !== null) {
      const pageBudgetHit = checkCollectionBudget(client, budget, 'graphql');
      if (pageBudgetHit !== null) {
        checkpointed = true;
        checkpointReason = pageBudgetHit;
        return;
      }

      const nextPage = await client.graphql<RawSearchResponse>(SEARCH_MERGED_PRS_QUERY, {
        query,
        cursor,
      });

      for (const node of nextPage.search.nodes) {
        const normalized = normalizeExternalMergedPrNode(node, contributor);
        if (normalized !== null) {
          byNodeId.set(normalized.nodeId, normalized);
        }
      }

      hasNextPage = nextPage.search.pageInfo.hasNextPage;
      cursor = nextPage.search.pageInfo.endCursor;
    }
  };

  const initialBudgetHit = checkCollectionBudget(client, budget, 'graphql');
  if (initialBudgetHit !== null) {
    return {
      pullRequests: [],
      discoveredCount: 0,
      checkpointed: true,
      checkpointReason: initialBudgetHit,
      resumeCursorYear: null,
      queriedRanges,
    };
  }

  const incrementalQuery = `author:${contributor.login} is:pr is:merged is:public updated:>=${overlapDate}`;
  queriedRanges.push(`updated:>=${overlapDate}`);

  const firstPage = await client.graphql<RawSearchResponse>(SEARCH_MERGED_PRS_QUERY, {
    query: incrementalQuery,
    cursor: null,
  });

  if (firstPage.search.issueCount > bisectThreshold) {
    const startDay = parseUtcDayIndex(overlapDate);
    const endDay = Math.max(startDay, parseUtcDayIndex(formatUtcDate(budget.nowFn())));
    await collectUpdatedRange(startDay, endDay);
  } else {
    discoveredCount += firstPage.search.issueCount;
    for (const node of firstPage.search.nodes) {
      const normalized = normalizeExternalMergedPrNode(node, contributor);
      if (normalized !== null) {
        byNodeId.set(normalized.nodeId, normalized);
      }
    }

    let hasNextPage = firstPage.search.pageInfo.hasNextPage;
    let cursor = firstPage.search.pageInfo.endCursor;

    while (hasNextPage && cursor !== null) {
      const pageBudgetHit = checkCollectionBudget(client, budget, 'graphql');
      if (pageBudgetHit !== null) {
        checkpointed = true;
        checkpointReason = pageBudgetHit;
        break;
      }

      const nextPage = await client.graphql<RawSearchResponse>(SEARCH_MERGED_PRS_QUERY, {
        query: incrementalQuery,
        cursor,
      });

      for (const node of nextPage.search.nodes) {
        const normalized = normalizeExternalMergedPrNode(node, contributor);
        if (normalized !== null) {
          byNodeId.set(normalized.nodeId, normalized);
        }
      }

      hasNextPage = nextPage.search.pageInfo.hasNextPage;
      cursor = nextPage.search.pageInfo.endCursor;
    }
  }

  return {
    pullRequests: [...byNodeId.values()],
    discoveredCount,
    checkpointed,
    checkpointReason,
    resumeCursorYear: null,
    queriedRanges,
  };
}

/**
 * Collect external public `OPEN` and `CLOSED` (unmerged) PR metadata for `ledger/stats-only.json`.
 * Never fetches PR diffs and never inserts into the proof index.
 */
export async function collectStatsOnlyPullRequests(params: {
  readonly client: GitHubClient;
  readonly contributor: ResolvedContributorAccount;
  readonly budget: CollectionBudget;
  readonly incrementalCursorIso?: string | null;
  readonly bisectThreshold?: number;
}): Promise<StatsOnlyCollectionResult> {
  const { client, contributor, budget } = params;
  const bisectThreshold = params.bisectThreshold ?? GRAPHQL_SEARCH_BISECT_THRESHOLD;

  const byNodeId = new Map<string, StatsOnlyEntry>();
  let checkpointed = false;
  let checkpointReason: CheckpointReason | null = null;

  const paginateQuery = async (
    query: string,
    firstPage: RawSearchResponse,
  ): Promise<void> => {
    for (const node of firstPage.search.nodes) {
      const normalized = normalizeExternalStatsOnlyPrNode(node, contributor);
      if (normalized !== null) {
        byNodeId.set(normalized.nodeId, normalized);
      }
    }

    let hasNextPage = firstPage.search.pageInfo.hasNextPage;
    let cursor = firstPage.search.pageInfo.endCursor;

    while (hasNextPage && cursor !== null) {
      const hit = checkCollectionBudget(client, budget, 'graphql');
      if (hit !== null) {
        checkpointed = true;
        checkpointReason = hit;
        return;
      }

      const nextPage = await client.graphql<RawSearchResponse>(SEARCH_STATS_ONLY_PRS_QUERY, {
        query,
        cursor,
      });
      for (const node of nextPage.search.nodes) {
        const normalized = normalizeExternalStatsOnlyPrNode(node, contributor);
        if (normalized !== null) {
          byNodeId.set(normalized.nodeId, normalized);
        }
      }

      hasNextPage = nextPage.search.pageInfo.hasNextPage;
      cursor = nextPage.search.pageInfo.endCursor;
    }
  };

  const collectByQualifierRange = async (
    qualifier: 'created' | 'updated',
    startDay: number,
    endDay: number,
  ): Promise<void> => {
    const hit = checkCollectionBudget(client, budget, 'graphql');
    if (hit !== null) {
      checkpointed = true;
      checkpointReason = hit;
      return;
    }

    const query = `author:${contributor.login} is:pr is:unmerged is:public ${qualifier}:${formatUtcDay(startDay)}..${formatUtcDay(endDay)}`;
    const firstPage = await client.graphql<RawSearchResponse>(SEARCH_STATS_ONLY_PRS_QUERY, {
      query,
      cursor: null,
    });

    if (firstPage.search.issueCount > bisectThreshold && startDay < endDay) {
      const midDay = Math.floor((startDay + endDay) / 2);
      await collectByQualifierRange(qualifier, startDay, midDay);
      if (checkpointed) {
        return;
      }
      await collectByQualifierRange(qualifier, midDay + 1, endDay);
      return;
    }

    await paginateQuery(query, firstPage);
  };

  const initialHit = checkCollectionBudget(client, budget, 'graphql');
  if (initialHit !== null) {
    return {
      entries: [],
      checkpointed: true,
      checkpointReason: initialHit,
    };
  }

  const useIncremental =
    params.incrementalCursorIso !== undefined && params.incrementalCursorIso !== null;
  const baseQuery = useIncremental
    ? `author:${contributor.login} is:pr is:unmerged is:public updated:>=${computeIncrementalOverlapDate(params.incrementalCursorIso, OVERLAP_WINDOW_HOURS)}`
    : `author:${contributor.login} is:pr is:unmerged is:public`;

  const firstPage = await client.graphql<RawSearchResponse>(SEARCH_STATS_ONLY_PRS_QUERY, {
    query: baseQuery,
    cursor: null,
  });

  if (firstPage.search.issueCount > bisectThreshold) {
    if (useIncremental && params.incrementalCursorIso !== null && params.incrementalCursorIso !== undefined) {
      const startDay = parseUtcDayIndex(
        computeIncrementalOverlapDate(params.incrementalCursorIso, OVERLAP_WINDOW_HOURS),
      );
      const endDay = Math.max(startDay, parseUtcDayIndex(formatUtcDate(budget.nowFn())));
      await collectByQualifierRange('updated', startDay, endDay);
    } else {
      const accountYear = Math.max(
        MIN_GITHUB_YEAR,
        new Date(contributor.createdAt).getUTCFullYear(),
      );
      const currentYear = Math.max(
        accountYear,
        new Date(budget.nowFn()).getUTCFullYear(),
      );
      for (let year = accountYear; year <= currentYear; year += 1) {
        await collectByQualifierRange(
          'created',
          parseUtcDayIndex(`${year}-01-01`),
          parseUtcDayIndex(`${year}-12-31`),
        );
        if (checkpointed) {
          break;
        }
      }
    }
  } else {
    await paginateQuery(baseQuery, firstPage);
  }

  return {
    entries: [...byNodeId.values()],
    checkpointed,
    checkpointReason,
  };
}

export const REVERIFY_PR_NODES_QUERY = /* GraphQL */ `
  query ReverifyPullRequestNodes($ids: [ID!]!) {
    nodes(ids: $ids) {
      __typename
      ... on PullRequest {
        id
        number
        title
        state
        createdAt
        mergedAt
        closedAt
        baseRefName
        headRefOid
        additions
        deletions
        changedFiles
        authorAssociation
        author {
          __typename
          login
          ... on User {
            databaseId
          }
        }
        mergedBy {
          __typename
          login
          ... on User {
            databaseId
          }
          ... on Bot {
            databaseId
          }
          ... on Mannequin {
            databaseId
          }
          ... on Organization {
            databaseId
          }
        }
        mergeCommit {
          oid
          tree {
            oid
          }
          parents(first: 10) {
            nodes {
              oid
            }
          }
        }
        repository {
          databaseId
          id
          nameWithOwner
          createdAt
          isPrivate
          isFork
          isArchived
          stargazerCount
          primaryLanguage {
            name
          }
          licenseInfo {
            spdxId
          }
          owner {
            __typename
            ... on User {
              databaseId
              login
            }
            ... on Organization {
              databaseId
              login
            }
          }
        }
      }
    }
  }
`;

export interface P0DiscoveryHint {
  readonly recordId: string;
  readonly repoFullName: string;
  readonly repoId: number;
  readonly prNumber: number;
  readonly title: string;
  readonly mergedAt: string;
}

export type RetainedUnverifiedReason =
  | 'upstream_inaccessible'
  | 'author_mismatch'
  | 'not_public_external_merged';

export interface ReverifiedHintOutcome {
  readonly verifiedPullRequests: readonly CollectedMergedPullRequest[];
  readonly retainedUnverified: readonly {
    readonly hint: P0DiscoveryHint;
    readonly reason: RetainedUnverifiedReason;
  }[];
  readonly checkpointed: boolean;
  readonly checkpointReason: CheckpointReason | null;
}

interface RawNodesResponse {
  readonly nodes: readonly (RawPullRequestNode | null)[];
}

/**
 * Re-verify P0 discovery hint records via live GitHub API (`nodes(ids)` in batches of 50)
 * during P0 -> P1 migration admission (Addendum IV §1 & IMPLEMENTATION_PLAN §5.2.2).
 *
 * Security invariants:
 * - P0 disk data is treated ONLY as a lookup hint, NEVER as trusted evidence.
 * - Every admitted PR is reconstructed 100% from the live GitHub API response, verifying
 *   immutable `author.databaseId === contributor.userId`, public repo, `isExternal`, and `MERGED`.
 * - Genuinely inaccessible / mismatched / non-qualifying hints are classified for
 *   `ledger/retained-unverified.json`.
 * - Transient 5xx / 429 / network / fatal GraphQL errors ALWAYS throw (never misclassified
 *   as `retained_unverified` and never overwrite previous cards).
 */
export async function reverifyP0HintRecords(params: {
  readonly client: GitHubClient;
  readonly contributor: ResolvedContributorAccount;
  readonly hints: readonly P0DiscoveryHint[];
  readonly budget: CollectionBudget;
  readonly batchSize?: number;
}): Promise<ReverifiedHintOutcome> {
  const { client, contributor, hints, budget } = params;
  const batchSize = params.batchSize ?? UPSTREAM_PROBE_BATCH_SIZE;

  const verifiedPullRequests: CollectedMergedPullRequest[] = [];
  const retainedUnverified: {
    readonly hint: P0DiscoveryHint;
    readonly reason: RetainedUnverifiedReason;
  }[] = [];

  if (hints.length === 0) {
    return {
      verifiedPullRequests,
      retainedUnverified,
      checkpointed: false,
      checkpointReason: null,
    };
  }

  for (let offset = 0; offset < hints.length; offset += batchSize) {
    const budgetHit = checkCollectionBudget(client, budget, 'graphql');
    if (budgetHit !== null) {
      return {
        verifiedPullRequests,
        retainedUnverified,
        checkpointed: true,
        checkpointReason: budgetHit,
      };
    }

    const chunk = hints.slice(offset, offset + batchSize);
    const ids = chunk.map((h) => h.recordId);

    const response = await client.graphql<RawNodesResponse>(REVERIFY_PR_NODES_QUERY, {
      ids,
    });

    if (!Array.isArray(response.nodes) || response.nodes.length !== ids.length) {
      throw new GitHubApiError(
        `P0 re-verification nodes(ids) returned ${Array.isArray(response.nodes) ? response.nodes.length : 'non-array'} entries, expected ${ids.length}`,
        { status: 200, endpoint: '/graphql', retryable: false },
      );
    }

    for (let i = 0; i < chunk.length; i += 1) {
      const hint = chunk[i];
      if (hint === undefined) {
        continue;
      }
      const rawNode = response.nodes[i] ?? null;

      if (rawNode === null) {
        // Confirm via lightweight REST repo probe that upstream isn't experiencing a transient 5xx outage.
        const parts = hint.repoFullName.split('/');
        if (parts.length === 2 && parts[0] && parts[1]) {
          const restPath = `/repos/${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1])}`;
          const restRes = await client.requestRaw(restPath, {
            method: 'GET',
            accept: 'application/vnd.github+json',
          });
          try {
            await restRes.body?.cancel();
          } catch {
            // Ignore cancel errors.
          }
          if (restRes.status === 429 || restRes.status >= 500) {
            throw new GitHubApiError(
              `Transient GitHub error HTTP ${restRes.status} while confirming inaccessible P0 hint "${hint.recordId}" (${hint.repoFullName})`,
              { status: restRes.status, endpoint: restPath, retryable: true },
            );
          }
        }
        retainedUnverified.push({ hint, reason: 'upstream_inaccessible' });
        continue;
      }

      if (rawNode.__typename !== 'PullRequest') {
        retainedUnverified.push({ hint, reason: 'not_public_external_merged' });
        continue;
      }

      // Strictly require immutable author databaseId === contributor.userId for P1 admission!
      if (
        rawNode.author === null ||
        rawNode.author === undefined ||
        rawNode.author.__typename !== 'User' ||
        typeof rawNode.author.databaseId !== 'number' ||
        rawNode.author.databaseId !== contributor.userId
      ) {
        retainedUnverified.push({ hint, reason: 'author_mismatch' });
        continue;
      }

      if (rawNode.repository === null || rawNode.repository === undefined || rawNode.repository.isPrivate !== false) {
        retainedUnverified.push({ hint, reason: 'upstream_inaccessible' });
        continue;
      }

      const normalized = normalizeExternalMergedPrNode(rawNode, contributor);
      if (normalized === null) {
        retainedUnverified.push({ hint, reason: 'not_public_external_merged' });
        continue;
      }

      verifiedPullRequests.push(normalized);
    }
  }

  return {
    verifiedPullRequests,
    retainedUnverified,
    checkpointed: false,
    checkpointReason: null,
  };
}
