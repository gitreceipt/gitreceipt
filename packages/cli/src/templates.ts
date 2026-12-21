import { randomInt as nodeRandomInt } from 'node:crypto';

import {
  DATA_BRANCH_NAME,
  DEFAULT_THEME,
  README_FEATURED_MARKER_END,
  README_FEATURED_MARKER_START,
  README_MARKER_END,
  README_MARKER_START,
  SyncWorkflowInputsSchema,
  VERIFIER_BASE_URL,
  WORKFLOW_PATH,
  type CardLocale,
  type ThemeName,
} from '@gitreceipt/protocol';

import { EMBEDDED_RELEASE } from './embedded-release.js';

export interface WorkflowTemplateOptions {
  readonly theme?: ThemeName;
  readonly locale?: CardLocale;
  readonly minStars?: number;
  readonly topRepos?: number;
  readonly excludeSelfMerged?: boolean;
  readonly excludeRepoIds?: readonly number[];
  readonly includeStatsOnly?: boolean;
  readonly showStats?: boolean;
  readonly includeOriginReceipt?: boolean;
  readonly year?: number | null;
  readonly orgs?: readonly string[];
  readonly languages?: readonly string[];
  readonly featuredPrs?: number;
  readonly pinPrs?: readonly string[];
  readonly accent?: string | null;
  readonly customTitle?: string | null;
  readonly syncReadmeFeatured?: boolean;
  readonly workflowRef?: string;
  readonly versionComment?: string;
  readonly cronMinute?: number;
  readonly cronHour?: number;
  readonly defaultBranch?: string;
  readonly randomInt?: (min: number, maxExclusive: number) => number;
}

export interface ReadmeSnippetOptions {
  readonly locale?: CardLocale;
  readonly username: string;
  readonly repoName?: string;
  readonly hasFeaturedPrs?: boolean;
  readonly withFeaturedLinks?: boolean;
}

export interface UpsertReadmeResult {
  readonly content: string;
  readonly action: 'created' | 'inserted' | 'updated' | 'unchanged';
}

const SAFE_GIT_REF_REGEX = /^[A-Za-z0-9._/-]+$/;
const SAFE_VERSION_COMMENT_REGEX = /^[A-Za-z0-9._+-]+$/;
const SAFE_GITHUB_NAME_REGEX = /^[A-Za-z0-9._-]+$/;

/**
 * Pick a uniform random minute in `[0, 59]` to avoid global thundering-herd cron load.
 */
export function pickRandomCronMinute(
  randomIntFn: (min: number, maxExclusive: number) => number = nodeRandomInt,
): number {
  const minute = randomIntFn(0, 60);
  if (!Number.isInteger(minute) || minute < 0 || minute > 59) {
    throw new Error(`Invalid cron minute generated: ${String(minute)} (expected integer 0..59)`);
  }
  return minute;
}

/**
 * Extract an existing schedule cron minute from a workflow YAML file if present,
 * so re-running `gitreceipt init` without `--cron-minute` stays idempotent.
 */
export function extractExistingCronMinute(yamlContent: string): number | null {
  const match = /cron:\s*['"]?(\d{1,2})\s+\d{1,2}\s+\*\s+\*\s+\*['"]?/.exec(yamlContent);
  if (match === null || match[1] === undefined) {
    return null;
  }
  const minute = Number(match[1]);
  if (!Number.isInteger(minute) || minute < 0 || minute > 59) {
    return null;
  }
  return minute;
}

/**
 * Generate `.github/workflows/gitreceipt.yml` matching RFC §9.2 and locked decisions:
 * - Instant first SVG on push to the detected default branch (fallback `[main, master]`) touching `.github/workflows/gitreceipt.yml`
 * - Daily schedule with randomized minute (`0..59`)
 * - Manual `workflow_dispatch`
 * - Strictly minimal permissions: `contents: write` and `id-token: write` ONLY (no PAT, no `actions: write`)
 * - Official reusable workflow ref with `# vX.Y.Z` version comment for Dependabot compatibility
 */
export function generateWorkflowYaml(options: WorkflowTemplateOptions = {}): string {
  if (options.showStats && !options.includeStatsOnly) {
    throw new Error('--show-stats requires --include-stats-only to opt in to unmerged PR metadata.');
  }
  if (options.defaultBranch && !SAFE_GIT_REF_REGEX.test(options.defaultBranch)) {
    throw new Error('Unsupported default branch name. Configure the trigger manually.');
  }
  const validatedInputs = SyncWorkflowInputsSchema.parse({
    theme: options.theme ?? DEFAULT_THEME,
    locale: options.locale,
    minStars: options.minStars ?? 0,
    topRepos: options.topRepos ?? 5,
    excludeSelfMerged: options.excludeSelfMerged ?? true,
    excludeRepoIds: options.excludeRepoIds ? [...options.excludeRepoIds] : [],
    includeStatsOnly: options.includeStatsOnly ?? false,
    showStats: options.showStats ?? false,
    includeOriginReceipt: options.includeOriginReceipt ?? true,
    year: options.year ?? null,
    orgs: options.orgs ? [...options.orgs] : [],
    languages: options.languages ? [...options.languages] : [],
    featuredPrs:
      options.featuredPrs ??
      ((options.pinPrs?.length ?? 0) > 0
        ? (options.pinPrs?.length ?? 0)
        : (options.theme ?? DEFAULT_THEME) === 'portfolio'
          ? 3
          : 0),
    pinPrs: options.pinPrs ? [...options.pinPrs] : [],
    accent: options.accent ?? null,
    customTitle: options.customTitle ?? null,
    syncReadmeFeatured: options.syncReadmeFeatured ?? false,
  });

  const cronMinute =
    options.cronMinute !== undefined
      ? options.cronMinute
      : pickRandomCronMinute(options.randomInt);
  if (!Number.isInteger(cronMinute) || cronMinute < 0 || cronMinute > 59) {
    throw new Error(`Invalid cronMinute "${String(cronMinute)}": must be an integer between 0 and 59`);
  }

  const cronHour = options.cronHour ?? 2;
  if (!Number.isInteger(cronHour) || cronHour < 0 || cronHour > 23) {
    throw new Error(`Invalid cronHour "${String(cronHour)}": must be an integer between 0 and 23`);
  }

  const workflowRef = (options.workflowRef ?? EMBEDDED_RELEASE.defaultWorkflowRef).trim();
  if (workflowRef.length === 0 || !SAFE_GIT_REF_REGEX.test(workflowRef) || workflowRef.includes('..')) {
    throw new Error(
      `Invalid workflowRef "${workflowRef}": expected a commit SHA or safe Git ref (letters, digits, '.', '_', '-', '/')`,
    );
  }

  const versionComment = (options.versionComment ?? EMBEDDED_RELEASE.tag).trim();
  if (versionComment.length === 0 || !SAFE_VERSION_COMMENT_REGEX.test(versionComment)) {
    throw new Error(`Invalid versionComment "${versionComment}"`);
  }

  const withLines: string[] = [
    `      theme: ${validatedInputs.theme}`,
    ...(validatedInputs.locale === 'en' ? [] : [`      locale: ${validatedInputs.locale}`]),
    `      min_stars: ${String(validatedInputs.minStars)}`,
    `      top_repos: ${String(validatedInputs.topRepos)}`,
    `      exclude_self_merged: ${String(validatedInputs.excludeSelfMerged)}`,
  ];

  if (validatedInputs.excludeRepoIds.length > 0) {
    withLines.push(`      exclude_repo_ids: '${validatedInputs.excludeRepoIds.join(',')}'`);
  }

  if (validatedInputs.includeStatsOnly) {
    withLines.push('      include_stats_only: true');
  }

  if (!validatedInputs.includeOriginReceipt) {
    withLines.push('      include_origin_receipt: false');
  }

  if (validatedInputs.year !== null) {
    withLines.push(`      year: '${String(validatedInputs.year)}'`);
  }

  if (validatedInputs.orgs.length > 0) {
    withLines.push(`      orgs: '${validatedInputs.orgs.join(',')}'`);
  }

  if (validatedInputs.languages.length > 0) {
    withLines.push(`      languages: '${validatedInputs.languages.join(',')}'`);
  }

  if (
    (validatedInputs.featuredPrs > 0 &&
      !(validatedInputs.theme === 'portfolio' && validatedInputs.featuredPrs === 3 && validatedInputs.pinPrs.length === 0)) ||
    (validatedInputs.theme === 'portfolio' && validatedInputs.featuredPrs === 0)
  ) {
    withLines.push(`      featured_prs: '${String(validatedInputs.featuredPrs)}'`);
  }

  if (validatedInputs.pinPrs.length > 0) {
    withLines.push(`      pin_prs: '${validatedInputs.pinPrs.join(',')}'`);
  }

  if (validatedInputs.accent !== null) {
    withLines.push(`      accent: '${validatedInputs.accent}'`);
  }

  if (validatedInputs.customTitle !== null) {
    const escapedYaml = validatedInputs.customTitle.replaceAll("'", "''");
    withLines.push(`      title: '${escapedYaml}'`);
  }

  if (validatedInputs.syncReadmeFeatured) {
    withLines.push('      sync_readme_featured: true');
  }

  withLines.push(`      show_stats: ${String(validatedInputs.showStats)}`);

  return [
    'name: GitReceipt Sync',
    '',
    'on:',
    '  push:',
    options.defaultBranch ? `    branches: ['${options.defaultBranch}']` : '    branches: [main, master]',
    '    paths:',
    `      - '${WORKFLOW_PATH}'`,
    '  schedule:',
    `    - cron: '${String(cronMinute)} ${String(cronHour)} * * *' # Randomized minute to avoid thundering herd`,
    '  workflow_dispatch:',
    '',
    'permissions:',
    '  contents: write',
    '  id-token: write',
    '',
    'jobs:',
    '  sync:',
    `    uses: ${EMBEDDED_RELEASE.workflowUsesPrefix}${workflowRef} # ${versionComment}`,
    '    with:',
    ...withLines,
    '',
  ].join('\n');
}

/**
 * Generate the idempotent README.md snippet wrapped in `<!-- GITRECEIPT:START -->` ... `<!-- GITRECEIPT:END -->`.
 * Uses `<picture>` to automatically switch between dark and light static SVGs from `gitreceipt-data`.
 */
export function generateReadmeSnippet(options: ReadmeSnippetOptions): string {
  const owner = options.username.trim();
  const repo = (options.repoName ?? options.username).trim();

  if (owner.length === 0 || !SAFE_GITHUB_NAME_REGEX.test(owner)) {
    throw new Error(`Invalid GitHub username "${options.username}"`);
  }
  if (repo.length === 0 || !SAFE_GITHUB_NAME_REGEX.test(repo)) {
    throw new Error(`Invalid GitHub repository name "${repo}"`);
  }

  const branchUrl = `https://github.com/${owner}/${repo}/tree/${DATA_BRANCH_NAME}`;
  const rawBaseUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${DATA_BRANCH_NAME}`;
  const darkUrl = `${rawBaseUrl}/cards/summary-dark.svg`;
  const lightUrl = `${rawBaseUrl}/cards/summary-light.svg`;
  const snapshotUrl = `${rawBaseUrl}/ledger/snapshot-bundle.json`;
  const featuredDocUrl = `https://github.com/${owner}/${repo}/blob/${DATA_BRANCH_NAME}/cards/featured-prs.md`;
  const zh = options.locale === 'zh-CN';
  const verifierUrl = `${VERIFIER_BASE_URL}?u=${encodeURIComponent(owner)}${zh ? '&amp;lang=zh' : ''}`;
  const alt = zh ? `${owner} 的 GitReceipt 外部仓库已合并 PR 汇总` : `GitReceipt external merged PRs summary for ${owner}`;

  const footerLinks = [
    `<a href="${verifierUrl}">${zh ? '验证这张凭条' : 'Verify this receipt'}</a>`,
    ...(options.hasFeaturedPrs
      ? [`<a href="${featuredDocUrl}">${zh ? '代表作 PR 列表' : 'Featured PRs'}</a>`]
      : []),
    `<a href="${snapshotUrl}">${zh ? '下载离线快照' : 'Download offline snapshot'}</a>`,
  ].join(' · ');

  const lines = [
    README_MARKER_START,
    '<!-- Generated by GitReceipt — keep card URLs verbatim when editing README.md -->',
    `<a href="${branchUrl}">`,
    '  <picture>',
    `    <source media="(max-width: 540px) and (prefers-color-scheme: dark)" srcset="${rawBaseUrl}/cards/compact-dark.svg" />`,
    `    <source media="(max-width: 540px)" srcset="${rawBaseUrl}/cards/compact-light.svg" />`,
    `    <source media="(prefers-color-scheme: dark)" srcset="${darkUrl}" />`,
    `    <source media="(prefers-color-scheme: light)" srcset="${lightUrl}" />`,
    `    <img alt="${alt}" src="${lightUrl}" />`,
    '  </picture>',
    '</a>',
    `<p><sub>${footerLinks}</sub></p>`,
  ];

  if (options.withFeaturedLinks) {
    const placeholderSummary = zh
      ? '代表性外部开源 PR（首次同步后自动更新直达链接）'
      : 'Featured external PRs (auto-populated after first sync)';
    const placeholderBody = zh
      ? `首次同步完成后，这里会自动填入可点击的代表作 PR 列表；也可以直接查看 [${DATA_BRANCH_NAME}/cards/featured-prs.md](${featuredDocUrl})。`
      : `Clickable featured PR links will be synced here automatically after your first Action run, or view [${DATA_BRANCH_NAME}/cards/featured-prs.md](${featuredDocUrl}).`;
    lines.push(
      README_FEATURED_MARKER_START,
      '<details>',
      `<summary>${placeholderSummary}</summary>`,
      '',
      placeholderBody,
      '',
      '</details>',
      README_FEATURED_MARKER_END,
    );
  }

  lines.push(README_MARKER_END);
  return lines.join('\n');
}

/**
 * Idempotently insert or update the GitReceipt snippet inside `README.md`.
 * Running twice with identical inputs leaves content unchanged with exactly one marker block.
 */
export function upsertReadmeSnippet(
  existingContent: string | null,
  snippet: string,
): UpsertReadmeResult {
  if (existingContent === null || existingContent.trim().length === 0) {
    return {
      content: `${snippet}\n`,
      action: 'created',
    };
  }

  const startIdx = existingContent.indexOf(README_MARKER_START);
  const endIdx = existingContent.indexOf(README_MARKER_END);

  if (startIdx === -1 && endIdx === -1) {
    const trimmedLeading = existingContent.replace(/^\s+/, '');
    const trailingNewline = trimmedLeading.endsWith('\n') ? '' : '\n';
    return {
      content: `${snippet}\n\n${trimmedLeading}${trailingNewline}`,
      action: 'inserted',
    };
  }

  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    throw new Error(
      `Malformed GitReceipt markers in README.md: ensure both "${README_MARKER_START}" and "${README_MARKER_END}" appear in order.`,
    );
  }

  const secondStart = existingContent.indexOf(
    README_MARKER_START,
    startIdx + README_MARKER_START.length,
  );
  if (secondStart !== -1) {
    throw new Error(
      `Duplicate "${README_MARKER_START}" markers found in README.md; please remove duplicate marker blocks before re-running init.`,
    );
  }

  const before = existingContent.slice(0, startIdx);
  const existingBlock = existingContent.slice(startIdx, endIdx + README_MARKER_END.length);
  const after = existingContent.slice(endIdx + README_MARKER_END.length);

  // Preserve already-synced featured PR links when re-running `gitreceipt init --with-featured-links`
  let effectiveSnippet = snippet;
  const oldFeatStart = existingBlock.indexOf(README_FEATURED_MARKER_START);
  const oldFeatEnd = existingBlock.indexOf(README_FEATURED_MARKER_END);
  const newFeatStart = snippet.indexOf(README_FEATURED_MARKER_START);
  const newFeatEnd = snippet.indexOf(README_FEATURED_MARKER_END);
  if (
    oldFeatStart !== -1 &&
    oldFeatEnd > oldFeatStart &&
    existingBlock.indexOf(
      README_FEATURED_MARKER_START,
      oldFeatStart + README_FEATURED_MARKER_START.length,
    ) === -1 &&
    newFeatStart !== -1 &&
    newFeatEnd > newFeatStart
  ) {
    const existingFeatSlice = existingBlock.slice(
      oldFeatStart,
      oldFeatEnd + README_FEATURED_MARKER_END.length,
    );
    const isPlaceholder =
      existingFeatSlice.includes('auto-populated after first sync') ||
      existingFeatSlice.includes('首次同步后自动更新直达链接');
    if (!isPlaceholder) {
      effectiveSnippet =
        snippet.slice(0, newFeatStart) +
        existingFeatSlice +
        snippet.slice(newFeatEnd + README_FEATURED_MARKER_END.length);
    }
  }

  const updated = `${before}${effectiveSnippet}${after}`;

  return {
    content: updated,
    action: updated === existingContent ? 'unchanged' : 'updated',
  };
}

/**
 * Generate optional `.github/dependabot.yml` for weekly GitHub Actions SHA updates.
 * Only written when `--dependabot` is explicitly passed (RFC §10.8).
 */
export function generateDependabotYaml(): string {
  return [
    'version: 2',
    'updates:',
    "  - package-ecosystem: 'github-actions'",
    "    directory: '/'",
    '    schedule:',
    "      interval: 'weekly'",
    '',
  ].join('\n');
}
