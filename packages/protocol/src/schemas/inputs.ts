import { z } from 'zod';

import { DEFAULT_THEME, SUPPORTED_THEMES, type ThemeName } from '../constants.js';

export const ThemeNameSchema = z.enum(SUPPORTED_THEMES);

const REPO_ID_LIST_REGEX = /^\s*(\d+(\s*,\s*\d+)*)?\s*$/;

export function parseRepoIdList(raw: string): number[] {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return [];
  }
  if (!REPO_ID_LIST_REGEX.test(trimmed)) {
    throw new Error(
      `Invalid exclude_repo_ids format: expected comma-separated positive integers, got "${raw}"`,
    );
  }
  const unique = new Set<number>();
  for (const part of trimmed.split(',')) {
    const id = Number(part.trim());
    if (!Number.isSafeInteger(id) || id <= 0) {
      throw new Error(`Invalid repository ID in exclude_repo_ids: "${part.trim()}"`);
    }
    unique.add(id);
  }
  return [...unique].sort((a, b) => a - b);
}

export const SyncWorkflowInputsSchema = z
  .object({
    theme: ThemeNameSchema.default(DEFAULT_THEME),
    minStars: z.number().int().min(0).max(10_000_000).default(0),
    topRepos: z.number().int().min(1).max(20).default(5),
    excludeSelfMerged: z.boolean().default(true),
    excludeRepoIds: z.array(z.number().int().positive()).default([]),
    includeStatsOnly: z.boolean().default(false),
    showStats: z.boolean().default(false),
    includeOriginReceipt: z.boolean().default(true),
  })
  .strict();

export type SyncWorkflowInputs = z.infer<typeof SyncWorkflowInputsSchema>;

function parseStrictBoolean(raw: string | undefined, defaultValue: boolean, name: string): boolean {
  if (raw === undefined || raw.trim() === '') {
    return defaultValue;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'true') {
    return true;
  }
  if (normalized === 'false') {
    return false;
  }
  throw new Error(`Invalid boolean for ${name}: "${raw}" (expected "true" or "false")`);
}

function parseStrictInt(raw: string | undefined, defaultValue: number, name: string): number {
  if (raw === undefined || raw.trim() === '') {
    return defaultValue;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`Invalid non-negative integer for ${name}: "${raw}"`);
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed)) {
    throw new Error(`Integer out of safe range for ${name}: "${raw}"`);
  }
  return parsed;
}

/**
 * Strictly parse and whitelist-validate workflow inputs passed via `env:` in `sync.yml`.
 * Never interpolates shell strings (RFC §4.1 & IMPLEMENTATION_PLAN §2.8).
 */
export function parseSyncWorkflowInputsFromEnv(
  env: Readonly<Record<string, string | undefined>>,
): SyncWorkflowInputs {
  const rawTheme = env['INPUT_THEME']?.trim();
  const theme: ThemeName =
    rawTheme === undefined || rawTheme === '' ? DEFAULT_THEME : ThemeNameSchema.parse(rawTheme);

  return SyncWorkflowInputsSchema.parse({
    theme,
    minStars: parseStrictInt(env['INPUT_MIN_STARS'], 0, 'min_stars'),
    topRepos: parseStrictInt(env['INPUT_TOP_REPOS'], 5, 'top_repos'),
    excludeSelfMerged: parseStrictBoolean(
      env['INPUT_EXCLUDE_SELF_MERGED'],
      true,
      'exclude_self_merged',
    ),
    excludeRepoIds: parseRepoIdList(env['INPUT_EXCLUDE_REPO_IDS'] ?? ''),
    includeStatsOnly: parseStrictBoolean(
      env['INPUT_INCLUDE_STATS_ONLY'],
      false,
      'include_stats_only',
    ),
    showStats: parseStrictBoolean(env['INPUT_SHOW_STATS'], false, 'show_stats'),
    includeOriginReceipt: parseStrictBoolean(
      env['INPUT_INCLUDE_ORIGIN_RECEIPT'],
      true,
      'include_origin_receipt',
    ),
  });
}
