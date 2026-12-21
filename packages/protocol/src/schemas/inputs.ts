import { z } from 'zod';

import {
  ACCENT_PRESETS,
  DEFAULT_THEME,
  MAX_CUSTOM_TITLE_LENGTH,
  MAX_FEATURED_PRS,
  MAX_LANGUAGE_FILTERS,
  MAX_ORG_FILTERS,
  SUPPORTED_THEMES,
  type AccentPreset,
  type ThemeName,
} from '../constants.js';

export const ThemeNameSchema = z.enum(SUPPORTED_THEMES);
export const CardLocaleSchema = z.enum(['en', 'zh-CN']);
export type CardLocale = z.infer<typeof CardLocaleSchema>;

export const AccentPresetSchema = z.enum(ACCENT_PRESETS);

export const AccentColorSchema = z.union([
  AccentPresetSchema,
  z.string().regex(/^#[0-9a-f]{6}$/, 'Expected 6-digit lowercase hex color (#rrggbb)'),
]);
export type AccentColor = AccentPreset | `#${string}`;

export const PinnedPrRefSchema = z
  .string()
  .trim()
  .regex(
    /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+#[1-9]\d*$/,
    'Expected pinned PR reference in "owner/repo#number" format',
  );
export type PinnedPrRef = z.infer<typeof PinnedPrRefSchema>;

export const OrgFilterSchema = z
  .string()
  .regex(
    /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/,
    'Expected lowercase GitHub organization or owner login',
  );
export type OrgFilter = z.infer<typeof OrgFilterSchema>;

export const LanguageFilterSchema = z
  .string()
  .min(1)
  .max(40)
  .regex(
    /^[A-Za-z0-9+#._ -]+$/,
    'Expected valid programming language name',
  );
export type LanguageFilter = z.infer<typeof LanguageFilterSchema>;

export function parseCardLocale(raw: string): CardLocale {
  const value = raw.trim().toLowerCase();
  if (value === 'en') return 'en';
  if (value === 'zh' || value === 'zh-cn') return 'zh-CN';
  throw new Error('Unsupported card locale. Choose en or zh-CN.');
}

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

/**
 * Parse a comma-separated list of pinned PR references (`owner/repo#123`), preserving
 * user priority order while deduplicating case-insensitively and capping at MAX_FEATURED_PRS.
 */
export function parsePinPrList(raw: string): string[] {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return [];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of trimmed.split(',')) {
    const candidate = part.trim();
    if (candidate.length === 0) {
      continue;
    }
    const parsed = PinnedPrRefSchema.parse(candidate);
    const dedupeKey = parsed.toLowerCase();
    if (!seen.has(dedupeKey)) {
      seen.add(dedupeKey);
      result.push(parsed);
    }
  }
  if (result.length > MAX_FEATURED_PRS) {
    throw new Error(
      `Too many pinned PRs (${String(result.length)}): maximum allowed is ${String(MAX_FEATURED_PRS)}`,
    );
  }
  return result;
}

export function parseAccentColor(raw: string | undefined): string | null {
  if (raw === undefined || raw.trim() === '') {
    return null;
  }
  return AccentColorSchema.parse(raw.trim().toLowerCase());
}

export function parseYearFilter(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === '') {
    return null;
  }
  const trimmed = raw.trim();
  if (!/^\d{4}$/.test(trimmed)) {
    throw new Error(`Invalid year filter: "${raw}" (expected 4-digit year, e.g. 2026)`);
  }
  const year = Number(trimmed);
  if (!Number.isSafeInteger(year) || year < 2007 || year > 2100) {
    throw new Error(`Year filter out of range: "${raw}" (expected 2007..2100)`);
  }
  return year;
}

export const CustomTitleSchema = z
  .string()
  .min(1)
  .max(MAX_CUSTOM_TITLE_LENGTH)
  .regex(
    /^[^\x00-\x1F\x7F-\x9F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]+$/,
    'Custom title cannot contain control or bidirectional override characters',
  );

export function parseCustomTitle(raw: string | undefined): string | null {
  if (raw === undefined) {
    return null;
  }
  const withoutControls = raw
    .replace(/[\u0000-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Strip lone UTF-16 surrogates cleanly
  let cleaned = '';
  for (let i = 0; i < withoutControls.length; i += 1) {
    const code = withoutControls.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = withoutControls.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        cleaned += withoutControls.slice(i, i + 2);
        i += 1;
      }
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) {
      continue;
    }
    cleaned += withoutControls.charAt(i);
  }
  cleaned = cleaned.trim();
  if (cleaned.length === 0) {
    return null;
  }
  const codePoints = Array.from(cleaned);
  if (codePoints.length > MAX_CUSTOM_TITLE_LENGTH) {
    throw new Error(
      `Custom title is too long (${String(codePoints.length)} chars; max ${String(MAX_CUSTOM_TITLE_LENGTH)})`,
    );
  }
  return CustomTitleSchema.parse(cleaned);
}

/**
 * Parse a comma-separated list of GitHub org/owner logins (normalized lowercase, deduped).
 */
export function parseOrgFilterList(raw: string): string[] {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return [];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of trimmed.split(',')) {
    const candidate = part.trim().replace(/^@/, '').toLowerCase();
    if (candidate.length === 0) continue;
    const parsed = OrgFilterSchema.parse(candidate);
    if (!seen.has(parsed)) {
      seen.add(parsed);
      result.push(parsed);
    }
  }
  if (result.length > MAX_ORG_FILTERS) {
    throw new Error(
      `Too many organization filters (${String(result.length)}): maximum allowed is ${String(MAX_ORG_FILTERS)}`,
    );
  }
  return result;
}

/**
 * Parse a comma-separated list of programming language names (case-insensitively deduped,
 * preserving first-seen display casing).
 */
export function parseLanguageFilterList(raw: string): string[] {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return [];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of trimmed.split(',')) {
    const candidate = part.trim().replace(/\s+/g, ' ');
    if (candidate.length === 0) continue;
    const parsed = LanguageFilterSchema.parse(candidate);
    const key = parsed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(parsed);
    }
  }
  if (result.length > MAX_LANGUAGE_FILTERS) {
    throw new Error(
      `Too many language filters (${String(result.length)}): maximum allowed is ${String(MAX_LANGUAGE_FILTERS)}`,
    );
  }
  return result;
}

export const SyncWorkflowInputsSchema = z
  .object({
    theme: ThemeNameSchema.default(DEFAULT_THEME),
    locale: CardLocaleSchema.default('en'),
    minStars: z.number().int().min(0).max(10_000_000).default(0),
    topRepos: z.number().int().min(1).max(20).default(5),
    excludeSelfMerged: z.boolean().default(true),
    excludeRepoIds: z.array(z.number().int().positive()).default([]),
    includeStatsOnly: z.boolean().default(false),
    showStats: z.boolean().default(false),
    includeOriginReceipt: z.boolean().default(true),
    year: z.number().int().min(2007).max(2100).nullable().default(null),
    orgs: z.array(OrgFilterSchema).max(MAX_ORG_FILTERS).default([]),
    languages: z.array(LanguageFilterSchema).max(MAX_LANGUAGE_FILTERS).default([]),
    featuredPrs: z.number().int().min(0).max(MAX_FEATURED_PRS).default(0),
    pinPrs: z.array(PinnedPrRefSchema).max(MAX_FEATURED_PRS).default([]),
    accent: AccentColorSchema.nullable().default(null),
    customTitle: CustomTitleSchema.nullable().default(null),
    syncReadmeFeatured: z.boolean().default(false),
  })
  .strict()
  .refine(input => !input.showStats || input.includeStatsOnly, {
    message: 'show_stats requires include_stats_only: true',
    path: ['showStats'],
  });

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

  const pinPrs = parsePinPrList(env['INPUT_PIN_PRS'] ?? '');
  const rawFeatured = env['INPUT_FEATURED_PRS']?.trim();
  const defaultFeatured = pinPrs.length > 0 ? pinPrs.length : theme === 'portfolio' ? 3 : 0;
  const featuredPrs =
    rawFeatured === undefined || rawFeatured === ''
      ? defaultFeatured
      : parseStrictInt(rawFeatured, defaultFeatured, 'featured_prs');

  return SyncWorkflowInputsSchema.parse({
    theme,
    locale: parseCardLocale(env['INPUT_LOCALE']?.trim() || 'en'),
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
    year: parseYearFilter(env['INPUT_YEAR']),
    orgs: parseOrgFilterList(env['INPUT_ORGS'] ?? ''),
    languages: parseLanguageFilterList(env['INPUT_LANGUAGES'] ?? ''),
    featuredPrs,
    pinPrs,
    accent: parseAccentColor(env['INPUT_ACCENT']),
    customTitle: parseCustomTitle(env['INPUT_TITLE']),
    syncReadmeFeatured: parseStrictBoolean(
      env['INPUT_SYNC_README_FEATURED'],
      false,
      'sync_readme_featured',
    ),
  });
}
