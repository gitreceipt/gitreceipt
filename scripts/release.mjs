#!/usr/bin/env node
/**
 * GitReceipt deterministic local & CI release helper (Decision 5A).
 *
 * Supports the zero-circularity 3-commit release flow:
 *   1. `prepare-bundle`  — builds deterministic `.github/actions/runner/dist/index.js` (C_bundle)
 *   2. `pin-sync`        — pins `.github/workflows/sync.yml` to `@<C_bundle_sha> # <vX.Y.Z>` (C_release)
 *   3. `stamp-llms`      — stamps/verifies `docs/llms-install.md` canonical body SHA-256 & pinned CLI version
 *   4. `inject-cli`      — injects `C_release` + `C_bundle` + collectorRelease into `packages/cli/src/embedded-release.ts`
 *   5. `update-policy`   — records released SHA into `algorithm-policy` (`packages/protocol/src/schemas/policy.ts` or JSON) (C_policy)
 *   6. `extract-bundle-sha` — extracts pinned 40-char `<C_bundle_sha>` from `.github/workflows/sync.yml`
 *
 * Pure transformation functions are exported for unit testing; CLI execution runs
 * only when invoked directly via `import.meta.url`.
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT_DIR = resolve(SCRIPT_DIR, '..');

export const DEFAULT_RUNNER_BUNDLE_REL = '.github/actions/runner/dist/index.js';
export const DEFAULT_SYNC_WORKFLOW_REL = '.github/workflows/sync.yml';
export const DEFAULT_EMBEDDED_RELEASE_REL = 'packages/cli/src/embedded-release.ts';
export const DEFAULT_POLICY_TS_REL = 'packages/protocol/src/schemas/policy.ts';
export const DEFAULT_LLMS_INSTALL_REL = 'docs/llms-install.md';

export const OFFICIAL_RUNNER_USES_PREFIX = 'gitreceipt/gitreceipt/.github/actions/runner@';
export const OFFICIAL_WORKFLOW_REF_PREFIX =
  'https://github.com/gitreceipt/gitreceipt/.github/workflows/sync.yml@';

const SHA40_LOWER_REGEX = /^[0-9a-f]{40}$/;
const SHA256_LOWER_REGEX = /^[0-9a-f]{64}$/;
const SEMVER_REGEX = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)$/;
const ISO_DATETIME_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const VALID_COLLECTOR_STATUSES = new Set(['active', 'deprecated', 'revoked']);

/**
 * Compute lowercase 64-char SHA-256 hex digest.
 * @param {string | Uint8Array | Buffer} input
 * @returns {string}
 */
export function sha256Hex(input) {
  return createHash('sha256').update(input).digest('hex');
}

/**
 * Normalize line endings to LF.
 * @param {string} text
 * @returns {string}
 */
function normalizeLf(text) {
  return text.replace(/\r\n/g, '\n');
}

/**
 * Strictly validate a 40-character lowercase hexadecimal Git commit SHA.
 * @param {unknown} value
 * @param {string} [label]
 * @returns {string}
 */
export function assertValidSha40(value, label = 'SHA') {
  if (typeof value !== 'string' || !SHA40_LOWER_REGEX.test(value)) {
    throw new Error(
      `Invalid ${label}: expected 40-character lowercase hex commit SHA, got ${JSON.stringify(value)}`,
    );
  }
  return value;
}

/**
 * Normalize a version string (`v0.1.0` or `0.1.0`) into `{ version, tag }`.
 * @param {unknown} raw
 * @returns {{ version: string, tag: string }}
 */
export function normalizeVersion(raw) {
  if (typeof raw !== 'string') {
    throw new Error(`Invalid version: expected semver string (e.g. v0.1.0), got ${typeof raw}`);
  }
  const trimmed = raw.trim();
  const match = SEMVER_REGEX.exec(trimmed);
  if (match === null || match[1] === undefined) {
    throw new Error(
      `Invalid version ${JSON.stringify(raw)}: expected semantic version like "v0.1.0" or "0.1.0"`,
    );
  }
  const version = match[1];
  return {
    version,
    tag: `v${version}`,
  };
}

/**
 * Strictly validate an ISO-8601 timestamp with timezone offset (or `Z`).
 * @param {unknown} raw
 * @param {string} [label]
 * @returns {string}
 */
export function assertValidIsoTimestamp(raw, label = 'timestamp') {
  if (typeof raw !== 'string' || !ISO_DATETIME_REGEX.test(raw.trim())) {
    throw new Error(
      `Invalid ${label}: expected ISO-8601 datetime with timezone (e.g. 2026-12-18T00:00:00Z), got ${JSON.stringify(raw)}`,
    );
  }
  const trimmed = raw.trim();
  if (!Number.isFinite(Date.parse(trimmed))) {
    throw new Error(`Invalid ${label}: unparseable calendar timestamp ${JSON.stringify(raw)}`);
  }
  return trimmed;
}

/**
 * Format deterministic instructions after building `.github/actions/runner/dist/index.js`.
 * @param {{ bundleRelPath: string, sha256: string, bytes: number, version?: string }} params
 * @returns {string}
 */
export function formatPrepareBundleInstructions(params) {
  const versionLabel = params.version ? normalizeVersion(params.version).tag : 'vX.Y.Z';
  return [
    `[prepare-bundle] Built deterministic action bundle:`,
    `  file:   ${params.bundleRelPath}`,
    `  bytes:  ${String(params.bytes)}`,
    `  sha256: ${params.sha256}`,
    '',
    'Next steps (Decision 5A — maintainer-signed local commits & tags):',
    `  1. Commit C_bundle (signed):`,
    `     git add ${params.bundleRelPath}`,
    `     git commit -S -m "chore(release): build deterministic action bundle for ${versionLabel}"`,
    `     C_BUNDLE_SHA="$(git rev-parse HEAD)"`,
    '',
    `  2. Pin sync.yml & stamp docs/llms-install.md for C_release:`,
    `     node scripts/release.mjs pin-sync --bundle-sha "$C_BUNDLE_SHA" --version ${versionLabel}`,
    `     node scripts/release.mjs stamp-llms --version ${versionLabel}`,
    `     git add ${DEFAULT_SYNC_WORKFLOW_REL} ${DEFAULT_LLMS_INSTALL_REL}`,
    `     git commit -S -m "chore(release): prepare ${versionLabel}"`,
    `     C_RELEASE_SHA="$(git rev-parse HEAD)"`,
    `     git tag -s ${versionLabel} -m "Release ${versionLabel}"`,
    `     git push origin main ${versionLabel}`,
    '',
    `  3. After release.yml finishes, archive C_release in algorithm policy (C_policy):`,
    `     node scripts/release.mjs update-policy --release-sha "$C_RELEASE_SHA" --bundle-sha "$C_BUNDLE_SHA" --version ${versionLabel}`,
    `     corepack pnpm build:action && corepack pnpm verify:action`,
    `     git add ${DEFAULT_POLICY_TS_REL} ${DEFAULT_RUNNER_BUNDLE_REL}`,
    `     git commit -S -m "chore(policy): record ${versionLabel} collector release SHA"`,
    `     git push origin main`,
  ].join('\n');
}

/**
 * Run `scripts/build-action.mjs`, verify the built artifact, and return its digest + instructions.
 * @param {{ cwd?: string, version?: string, execFn?: typeof execFileSync }} [options]
 */
export function runPrepareBundle(options = {}) {
  const cwd = resolve(options.cwd ?? DEFAULT_ROOT_DIR);
  const buildScript = resolve(cwd, 'scripts/build-action.mjs');
  const bundleAbs = resolve(cwd, DEFAULT_RUNNER_BUNDLE_REL);
  const execFn = options.execFn ?? execFileSync;

  execFn(process.execPath, [buildScript], { cwd, stdio: 'inherit' });
  execFn(process.execPath, [buildScript, '--check'], { cwd, stdio: 'inherit' });

  if (!existsSync(bundleAbs)) {
    throw new Error(`Expected built bundle at ${bundleAbs} after running build-action.mjs`);
  }

  const bytes = readFileSync(bundleAbs);
  const sha256 = sha256Hex(bytes);
  const instructions = formatPrepareBundleInstructions({
    bundleRelPath: DEFAULT_RUNNER_BUNDLE_REL,
    sha256,
    bytes: bytes.byteLength,
    ...(options.version !== undefined ? { version: options.version } : {}),
  });

  return {
    bundlePath: bundleAbs,
    bytes: bytes.byteLength,
    sha256,
    instructions,
  };
}

const RUNNER_USES_LINE_REGEX =
  /^([ \t]*uses:[ \t]*gitreceipt\/gitreceipt\/\.github\/actions\/runner@)([^\s#]+)(?:[ \t]+#.*)?$/gm;

/**
 * Pin `.github/workflows/sync.yml` runner reference to an exact 40-char `C_bundle` SHA
 * with `# vX.Y.Z` comment, and assert zero unpinned `@main` references remain.
 *
 * @param {string} content
 * @param {{ bundleSha: string, version: string }} params
 * @returns {{ content: string, changed: boolean, bundleSha: string, version: string, tag: string }}
 */
export function pinSyncWorkflowContent(content, params) {
  const bundleSha = assertValidSha40(params.bundleSha, 'bundle-sha');
  const { version, tag } = normalizeVersion(params.version);
  const normalized = normalizeLf(content);

  let matchCount = 0;
  const updated = normalized.replace(RUNNER_USES_LINE_REGEX, (_full, prefix) => {
    matchCount += 1;
    return `${prefix}${bundleSha} # ${tag}`;
  });

  if (matchCount === 0) {
    throw new Error(
      `Could not find "${OFFICIAL_RUNNER_USES_PREFIX}<ref>" in sync workflow content`,
    );
  }

  // Verify no unpinned `@main` (or mutable runner ref) remains on any non-comment line.
  const lines = updated.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line === undefined || /^\s*#/.test(line)) {
      continue;
    }
    const codePart = line.replace(/\s+#.*$/, '');
    if (/@main\b/.test(codePart)) {
      throw new Error(
        `Unpinned "@main" reference remains on line ${String(i + 1)}: ${line.trim()}`,
      );
    }
    if (codePart.includes(OFFICIAL_RUNNER_USES_PREFIX)) {
      const refMatch = /gitreceipt\/gitreceipt\/\.github\/actions\/runner@([^\s#]+)/.exec(codePart);
      if (refMatch === null || refMatch[1] !== bundleSha) {
        throw new Error(
          `Runner reference on line ${String(i + 1)} is not pinned to ${bundleSha}: ${line.trim()}`,
        );
      }
    }
  }

  return {
    content: updated,
    changed: updated !== normalized,
    bundleSha,
    version,
    tag,
  };
}

/**
 * Extract the pinned 40-character lowercase `C_bundle` SHA from `.github/workflows/sync.yml`.
 * Rejects unpinned `@main`, tags, or multiple conflicting pins.
 *
 * @param {string} content
 * @returns {string}
 */
export function extractPinnedBundleSha(content) {
  const normalized = normalizeLf(content);
  const found = new Set();
  const lines = normalized.split('\n');

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line === undefined || /^\s*#/.test(line)) {
      continue;
    }
    const match =
      /^[ \t]*uses:[ \t]*gitreceipt\/gitreceipt\/\.github\/actions\/runner@([^\s#]+)(?:[ \t]+#.*)?$/.exec(
        line,
      );
    if (match !== null && match[1] !== undefined) {
      found.add(assertValidSha40(match[1], `pinned runner ref on line ${String(i + 1)}`));
    }
  }

  if (found.size === 0) {
    throw new Error(
      `No pinned "${OFFICIAL_RUNNER_USES_PREFIX}<40-hex>" step found in sync workflow`,
    );
  }
  if (found.size > 1) {
    throw new Error(
      `Multiple distinct runner SHAs found in sync workflow: ${[...found].join(', ')}`,
    );
  }

  const [sha] = found;
  if (sha === undefined) {
    throw new Error('Failed to extract runner bundle SHA');
  }
  return sha;
}

/**
 * Render the full canonical `packages/cli/src/embedded-release.ts` source file.
 *
 * @param {{ releaseSha: string, bundleSha: string, version: string, releasedAt?: string | null }} params
 * @returns {string}
 */
export function renderEmbeddedReleaseTs(params) {
  const releaseSha = assertValidSha40(params.releaseSha, 'release-sha');
  const bundleSha = assertValidSha40(params.bundleSha, 'bundle-sha');
  const { version } = normalizeVersion(params.version);
  const releasedAt =
    params.releasedAt === undefined || params.releasedAt === null || params.releasedAt === ''
      ? null
      : assertValidIsoTimestamp(params.releasedAt, 'released-at');

  const releasedAtLiteral = releasedAt === null ? 'null' : `'${releasedAt}'`;

  return [
    'import {',
    '  CANONICAL_REPO,',
    '  OFFICIAL_WORKFLOW_USES_PREFIX,',
    '  type CollectorReleaseEntry,',
    "} from '@gitreceipt/protocol';",
    '',
    'export interface EmbeddedReleaseMetadata {',
    '  /** CLI / release semantic version without leading `v` (e.g. `0.1.0`). */',
    '  readonly version: string;',
    '  /** Release Git tag (e.g. `v0.1.0`). */',
    '  readonly tag: string;',
    '  /**',
    '   * Pinned 40-char `C_release` commit SHA injected by `release.yml` in P1.',
    '   * Remains `null` during pre-release P0 development prior to the first signed release tag.',
    '   */',
    '  readonly workflowCommitSha: string | null;',
    '  /**',
    '   * Pinned 40-char `C_bundle` commit SHA backing `.github/actions/runner/dist/index.js`.',
    '   * Remains `null` during pre-release development.',
    '   */',
    '  readonly bundleCommitSha: string | null;',
    '  /** ISO-8601 release timestamp injected at publish time (or `null` in dev). */',
    '  readonly releasedAt: string | null;',
    '  /**',
    '   * Default ref appended to `gitreceipt/gitreceipt/.github/workflows/sync.yml@`.',
    '   * In P1 releases this equals `workflowCommitSha`; in pre-release P0 it defaults to `tag`.',
    '   */',
    '  readonly defaultWorkflowRef: string;',
    '  /** Official GitHub Release URL for human SHA verification (RFC §10.8). */',
    '  readonly releaseUrl: string;',
    '  /** Official GitHub Actions `uses:` prefix (`gitreceipt/gitreceipt/.github/workflows/sync.yml@`). */',
    '  readonly workflowUsesPrefix: string;',
    '  /**',
    '   * Embedded collector release entry so Day-1 `verify` trusts this release immediately',
    '   * before `C_policy` lands in the next release (IMPLEMENTATION_PLAN §2.5).',
    '   */',
    '  readonly collectorRelease: CollectorReleaseEntry | null;',
    '}',
    '',
    `const RELEASE_VERSION = '${version}';`,
    'const RELEASE_TAG = `v${RELEASE_VERSION}`;',
    `const EMBEDDED_WORKFLOW_COMMIT_SHA: string | null = '${releaseSha}';`,
    `const EMBEDDED_BUNDLE_COMMIT_SHA: string | null = '${bundleSha}';`,
    `const EMBEDDED_RELEASED_AT: string | null = ${releasedAtLiteral};`,
    '',
    'const EMBEDDED_COLLECTOR_RELEASE: CollectorReleaseEntry | null =',
    '  EMBEDDED_WORKFLOW_COMMIT_SHA !== null && EMBEDDED_BUNDLE_COMMIT_SHA !== null',
    '    ? {',
    '        version: RELEASE_TAG,',
    '        commitSha: EMBEDDED_WORKFLOW_COMMIT_SHA,',
    '        bundleCommitSha: EMBEDDED_BUNDLE_COMMIT_SHA,',
    "        status: 'active',",
    '        untrustedFromBitcoinHeight: null,',
    '      }',
    '    : null;',
    '',
    '/**',
    ' * Release metadata embedded at build/publish time by `.github/workflows/release.yml` (P1).',
    ' * `init` reads this locally without making any network requests (RFC §10.8).',
    ' * `verify` merges `collectorRelease` into the built-in algorithm policy for zero-circularity Day-1 trust.',
    ' */',
    'export const EMBEDDED_RELEASE: EmbeddedReleaseMetadata = {',
    '  version: RELEASE_VERSION,',
    '  tag: RELEASE_TAG,',
    '  workflowCommitSha: EMBEDDED_WORKFLOW_COMMIT_SHA,',
    '  bundleCommitSha: EMBEDDED_BUNDLE_COMMIT_SHA,',
    '  releasedAt: EMBEDDED_RELEASED_AT,',
    '  defaultWorkflowRef: EMBEDDED_WORKFLOW_COMMIT_SHA ?? RELEASE_TAG,',
    '  releaseUrl: `https://github.com/${CANONICAL_REPO}/releases/tag/${RELEASE_TAG}`,',
    '  workflowUsesPrefix: OFFICIAL_WORKFLOW_USES_PREFIX,',
    '  collectorRelease: EMBEDDED_COLLECTOR_RELEASE,',
    '};',
    '',
  ].join('\n');
}

/**
 * Deterministically inject `C_release` SHA, `C_bundle` SHA, version, and optional
 * `releasedAt` into `packages/cli/src/embedded-release.ts`.
 *
 * If the existing file already defines `EMBEDDED_BUNDLE_COMMIT_SHA` (and any additional
 * CLI helpers), updates the release constants in-place so custom exports are preserved.
 * Otherwise upgrades the P0 template cleanly to the full P1 canonical file.
 *
 * @param {string} existingContent
 * @param {{ releaseSha: string, bundleSha: string, version: string, releasedAt?: string | null }} params
 * @returns {{ content: string, changed: boolean, version: string, tag: string, releaseSha: string, bundleSha: string, releasedAt: string | null }}
 */
export function injectCliEmbeddedReleaseContent(existingContent, params) {
  const releaseSha = assertValidSha40(params.releaseSha, 'release-sha');
  const bundleSha = assertValidSha40(params.bundleSha, 'bundle-sha');
  const { version, tag } = normalizeVersion(params.version);
  const releasedAt =
    params.releasedAt === undefined || params.releasedAt === null || params.releasedAt === ''
      ? null
      : assertValidIsoTimestamp(params.releasedAt, 'released-at');

  const normalized = normalizeLf(existingContent);
  const hasExtendedConstants =
    /^(?:export\s+)?const RELEASE_VERSION\s*=/m.test(normalized) &&
    /^(?:export\s+)?const EMBEDDED_WORKFLOW_COMMIT_SHA\b/m.test(normalized) &&
    /^(?:export\s+)?const EMBEDDED_BUNDLE_COMMIT_SHA\b/m.test(normalized);

  let updated;
  if (hasExtendedConstants) {
    updated = normalized
      .replace(
        /^((?:export\s+)?const RELEASE_VERSION\s*=\s*)['"][^'"]+['"];$/m,
        `$1'${version}';`,
      )
      .replace(
        /^((?:export\s+)?const EMBEDDED_WORKFLOW_COMMIT_SHA:\s*string\s*\|\s*null\s*=\s*)(?:null|['"][^'"]+['"]);$/m,
        `$1'${releaseSha}';`,
      )
      .replace(
        /^((?:export\s+)?const EMBEDDED_BUNDLE_COMMIT_SHA:\s*string\s*\|\s*null\s*=\s*)(?:null|['"][^'"]+['"]);$/m,
        `$1'${bundleSha}';`,
      );

    if (/^(?:export\s+)?const EMBEDDED_RELEASED_AT\b/m.test(updated)) {
      const releasedAtLiteral = releasedAt === null ? 'null' : `'${releasedAt}'`;
      updated = updated.replace(
        /^((?:export\s+)?const EMBEDDED_RELEASED_AT:\s*string\s*\|\s*null\s*=\s*)(?:null|['"][^'"]+['"]);$/m,
        `$1${releasedAtLiteral};`,
      );
    }
  } else {
    updated = renderEmbeddedReleaseTs({ releaseSha, bundleSha, version, releasedAt });
  }

  verifyCliEmbeddedReleaseContent(updated, { releaseSha, bundleSha, version, releasedAt });

  return {
    content: updated,
    changed: updated !== normalized,
    version,
    tag,
    releaseSha,
    bundleSha,
    releasedAt,
  };
}

/**
 * Assert that `packages/cli/src/embedded-release.ts` contains exact injected release metadata.
 *
 * @param {string} content
 * @param {{ releaseSha: string, bundleSha: string, version: string, releasedAt?: string | null }} params
 */
export function verifyCliEmbeddedReleaseContent(content, params) {
  const releaseSha = assertValidSha40(params.releaseSha, 'release-sha');
  const bundleSha = assertValidSha40(params.bundleSha, 'bundle-sha');
  const { version } = normalizeVersion(params.version);
  const normalized = normalizeLf(content);

  const verMatch = /^(?:export\s+)?const RELEASE_VERSION\s*=\s*'([^']+)';$/m.exec(normalized);
  if (verMatch === null || verMatch[1] !== version) {
    throw new Error(
      `embedded-release.ts RELEASE_VERSION mismatch: expected '${version}', got ${JSON.stringify(verMatch?.[1] ?? null)}`,
    );
  }

  const wfMatch =
    /^(?:export\s+)?const EMBEDDED_WORKFLOW_COMMIT_SHA:\s*string\s*\|\s*null\s*=\s*(?:null|'([^']+)');$/m.exec(
      normalized,
    );
  if (wfMatch === null || wfMatch[1] !== releaseSha) {
    throw new Error(
      `embedded-release.ts EMBEDDED_WORKFLOW_COMMIT_SHA mismatch: expected '${releaseSha}', got ${JSON.stringify(wfMatch?.[1] ?? null)}`,
    );
  }

  const bundleMatch =
    /^(?:export\s+)?const EMBEDDED_BUNDLE_COMMIT_SHA:\s*string\s*\|\s*null\s*=\s*(?:null|'([^']+)');$/m.exec(
      normalized,
    );
  if (bundleMatch === null || bundleMatch[1] !== bundleSha) {
    throw new Error(
      `embedded-release.ts EMBEDDED_BUNDLE_COMMIT_SHA mismatch: expected '${bundleSha}', got ${JSON.stringify(bundleMatch?.[1] ?? null)}`,
    );
  }

  if (params.releasedAt !== undefined && params.releasedAt !== null && params.releasedAt !== '') {
    const expectedTs = assertValidIsoTimestamp(params.releasedAt, 'released-at');
    const tsMatch =
      /^(?:export\s+)?const EMBEDDED_RELEASED_AT:\s*string\s*\|\s*null\s*=\s*(?:null|'([^']+)');$/m.exec(
        normalized,
      );
    if (tsMatch === null || tsMatch[1] !== expectedTs) {
      throw new Error(
        `embedded-release.ts EMBEDDED_RELEASED_AT mismatch: expected '${expectedTs}', got ${JSON.stringify(tsMatch?.[1] ?? null)}`,
      );
    }
  }
}

/**
 * Validate and normalize collector policy status + optional sunset/revocation Bitcoin height.
 * @param {string | undefined} status
 * @param {number | null | undefined} untrustedFromBitcoinHeight
 */
function normalizePolicyEntryOptions(status = 'active', untrustedFromBitcoinHeight = null) {
  if (!VALID_COLLECTOR_STATUSES.has(status)) {
    throw new Error(
      `Invalid collector status ${JSON.stringify(status)}: expected active, deprecated, or revoked`,
    );
  }
  if (
    untrustedFromBitcoinHeight !== null &&
    (!Number.isInteger(untrustedFromBitcoinHeight) || untrustedFromBitcoinHeight <= 0)
  ) {
    throw new Error(
      `Invalid untrusted-from-height ${JSON.stringify(untrustedFromBitcoinHeight)}: expected positive integer or null`,
    );
  }
  return { status, untrustedFromBitcoinHeight };
}

/**
 * Merge a collector release entry into an existing array cleanly and idempotently.
 * Prevents silently mutating an existing tagged version's immutable SHAs.
 *
 * @param {Array<{ version: string, commitSha: string, bundleCommitSha: string, status: string, untrustedFromBitcoinHeight: number | null }>} existing
 * @param {{ version: string, commitSha: string, bundleCommitSha: string, status: string, untrustedFromBitcoinHeight: number | null }} entry
 */
function mergeCollectorReleaseEntry(existing, entry) {
  const next = existing.map((item) => ({ ...item }));

  const byVersionIdx = next.findIndex((item) => item.version === entry.version);
  const byShaIdx = next.findIndex((item) => item.commitSha === entry.commitSha);

  if (byVersionIdx !== -1) {
    const found = next[byVersionIdx];
    if (found.commitSha !== entry.commitSha || found.bundleCommitSha !== entry.bundleCommitSha) {
      throw new Error(
        `Conflicting policy entry for ${entry.version}: existing (${found.commitSha}, ${found.bundleCommitSha}) !== incoming (${entry.commitSha}, ${entry.bundleCommitSha})`,
      );
    }
    next[byVersionIdx] = entry;
    return next;
  }

  if (byShaIdx !== -1) {
    const found = next[byShaIdx];
    throw new Error(
      `Commit SHA ${entry.commitSha} is already registered under version ${found.version} (cannot re-register as ${entry.version})`,
    );
  }

  next.push(entry);
  return next;
}

/**
 * Locate the matching closing bracket index for `[` or `{` while respecting quoted strings.
 * @param {string} source
 * @param {number} openIndex
 * @param {string} openChar
 * @param {string} closeChar
 * @returns {number}
 */
function findMatchingBracket(source, openIndex, openChar, closeChar) {
  let depth = 0;
  let quote = null;
  let escaped = false;

  for (let i = openIndex; i < source.length; i += 1) {
    const ch = source[i];
    if (quote !== null) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }

    if (ch === openChar) {
      depth += 1;
    } else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) {
        return i;
      }
    }
  }

  throw new Error(`Unbalanced "${openChar}...${closeChar}" starting at offset ${String(openIndex)}`);
}

/**
 * Parse existing TS object literals inside `releases: [ ... ]` without `eval`.
 * @param {string} innerBody
 */
function parseExistingTsReleaseEntries(innerBody) {
  const trimmed = innerBody.trim();
  if (trimmed.length === 0) {
    return [];
  }

  const entries = [];
  let cursor = 0;
  while (cursor < innerBody.length) {
    const objStart = innerBody.indexOf('{', cursor);
    if (objStart === -1) {
      break;
    }
    const objEnd = findMatchingBracket(innerBody, objStart, '{', '}');
    const objText = innerBody.slice(objStart, objEnd + 1);

    const verMatch = /\bversion:\s*['"]([^'"]+)['"]/.exec(objText);
    const shaMatch = /\bcommitSha:\s*['"]([^'"]+)['"]/.exec(objText);
    const bundleMatch = /\bbundleCommitSha:\s*['"]([^'"]+)['"]/.exec(objText);
    const statusMatch = /\bstatus:\s*['"]([^'"]+)['"]/.exec(objText);
    const heightMatch = /\buntrustedFromBitcoinHeight:\s*(null|\d+)/.exec(objText);

    if (
      verMatch === null ||
      shaMatch === null ||
      bundleMatch === null ||
      statusMatch === null ||
      heightMatch === null
    ) {
      throw new Error(`Malformed collector release entry in policy.ts: ${objText.trim()}`);
    }

    const heightVal = heightMatch[1] === 'null' ? null : Number(heightMatch[1]);
    const normalizedOpts = normalizePolicyEntryOptions(statusMatch[1], heightVal);

    entries.push({
      version: normalizeVersion(verMatch[1]).tag,
      commitSha: assertValidSha40(shaMatch[1], 'existing commitSha'),
      bundleCommitSha: assertValidSha40(bundleMatch[1], 'existing bundleCommitSha'),
      status: normalizedOpts.status,
      untrustedFromBitcoinHeight: normalizedOpts.untrustedFromBitcoinHeight,
    });

    cursor = objEnd + 1;
  }

  return entries;
}

/**
 * Format `releases: [ ... ]` array in TypeScript matching `packages/protocol/src/schemas/policy.ts`.
 * @param {Array<{ version: string, commitSha: string, bundleCommitSha: string, status: string, untrustedFromBitcoinHeight: number | null }>} entries
 * @param {string} baseIndent
 * @returns {string}
 */
function formatTsReleasesArray(entries, baseIndent) {
  if (entries.length === 0) {
    return '[]';
  }
  const itemIndent = `${baseIndent}  `;
  const propIndent = `${baseIndent}    `;
  const blocks = entries.map((entry) =>
    [
      `${itemIndent}{`,
      `${propIndent}version: '${entry.version}',`,
      `${propIndent}commitSha: '${entry.commitSha}',`,
      `${propIndent}bundleCommitSha: '${entry.bundleCommitSha}',`,
      `${propIndent}status: '${entry.status}',`,
      `${propIndent}untrustedFromBitcoinHeight: ${entry.untrustedFromBitcoinHeight === null ? 'null' : String(entry.untrustedFromBitcoinHeight)},`,
      `${itemIndent}},`,
    ].join('\n'),
  );
  return `[\n${blocks.join('\n')}\n${baseIndent}]`;
}

/**
 * Record a released collector SHA into `packages/protocol/src/schemas/policy.ts` (`C_policy`).
 *
 * @param {string} tsContent
 * @param {{ releaseSha: string, bundleSha: string, version: string, status?: string, untrustedFromBitcoinHeight?: number | null }} params
 */
export function updatePolicyTsContent(tsContent, params) {
  const commitSha = assertValidSha40(params.releaseSha, 'release-sha');
  const bundleCommitSha = assertValidSha40(params.bundleSha, 'bundle-sha');
  const { tag } = normalizeVersion(params.version);
  const { status, untrustedFromBitcoinHeight } = normalizePolicyEntryOptions(
    params.status,
    params.untrustedFromBitcoinHeight ?? null,
  );

  const normalized = normalizeLf(tsContent);
  const anchorRegex = /workflowRefPrefix:\s*OFFICIAL_WORKFLOW_REF_PREFIX,\s*\n([ \t]*)releases:\s*\[/;
  const anchorMatch = anchorRegex.exec(normalized);
  if (anchorMatch === null || anchorMatch[1] === undefined) {
    throw new Error(
      'Could not locate "workflowRefPrefix: OFFICIAL_WORKFLOW_REF_PREFIX" + "releases: [" in policy.ts',
    );
  }

  const baseIndent = anchorMatch[1];
  const openBracketIdx = anchorMatch.index + anchorMatch[0].length - 1;
  const closeBracketIdx = findMatchingBracket(normalized, openBracketIdx, '[', ']');
  const innerBody = normalized.slice(openBracketIdx + 1, closeBracketIdx);

  const existingEntries = parseExistingTsReleaseEntries(innerBody);
  const newEntry = {
    version: tag,
    commitSha,
    bundleCommitSha,
    status,
    untrustedFromBitcoinHeight,
  };
  const mergedEntries = mergeCollectorReleaseEntry(existingEntries, newEntry);
  const formattedArray = formatTsReleasesArray(mergedEntries, baseIndent);

  const updated =
    normalized.slice(0, openBracketIdx) + formattedArray + normalized.slice(closeBracketIdx + 1);

  return {
    content: updated,
    changed: updated !== normalized,
    entry: newEntry,
    totalReleases: mergedEntries.length,
  };
}

/**
 * Record a released collector SHA into a standalone JSON `algorithm-policy.json` file.
 *
 * @param {string} jsonContent
 * @param {{ releaseSha: string, bundleSha: string, version: string, status?: string, untrustedFromBitcoinHeight?: number | null, policyVersion?: string }} params
 */
export function updatePolicyJsonContent(jsonContent, params) {
  const commitSha = assertValidSha40(params.releaseSha, 'release-sha');
  const bundleCommitSha = assertValidSha40(params.bundleSha, 'bundle-sha');
  const { tag } = normalizeVersion(params.version);
  const { status, untrustedFromBitcoinHeight } = normalizePolicyEntryOptions(
    params.status,
    params.untrustedFromBitcoinHeight ?? null,
  );

  const parsed = JSON.parse(jsonContent);
  if (
    parsed === null ||
    typeof parsed !== 'object' ||
    !Array.isArray(parsed.trustedCollectors)
  ) {
    throw new Error('Invalid algorithm-policy JSON: expected object with trustedCollectors array');
  }

  const group = parsed.trustedCollectors.find(
    (g) =>
      g !== null &&
      typeof g === 'object' &&
      typeof g.workflowRefPrefix === 'string' &&
      (g.workflowRefPrefix === OFFICIAL_WORKFLOW_REF_PREFIX ||
        `https://github.com/${g.workflowRefPrefix}` === OFFICIAL_WORKFLOW_REF_PREFIX),
  );
  if (group === undefined || !Array.isArray(group.releases)) {
    throw new Error(
      `Could not find official trustedCollectors group (${OFFICIAL_WORKFLOW_REF_PREFIX}) in policy JSON`,
    );
  }

  const newEntry = {
    version: tag,
    commitSha,
    bundleCommitSha,
    status,
    untrustedFromBitcoinHeight,
  };
  group.releases = mergeCollectorReleaseEntry(group.releases, newEntry);
  if (params.policyVersion !== undefined) {
    parsed.policyVersion = params.policyVersion;
  }

  const normalized = normalizeLf(jsonContent);
  const updated = `${JSON.stringify(parsed, null, 2)}\n`;
  return {
    content: updated,
    changed: updated !== normalized,
    entry: newEntry,
    totalReleases: group.releases.length,
  };
}

const LLMS_VERSION_HEADER_REGEX = /^(>\s*\*\*Document-Version:\*\*\s*)`([^`]+)`(.*)$/m;
const LLMS_TAG_HEADER_REGEX = /^(>\s*\*\*Release-Tag:\*\*\s*)`([^`]+)`(.*)$/m;
const LLMS_SHA_HEADER_REGEX = /^(>\s*\*\*Document-SHA256:\*\*\s*)`([^`]+)`(.*)$/m;
const NPX_GITRECEIPT_CMD_REGEX = /\bnpx\s+@gitreceipt\/cli(?:@([^\s`'"\)\]]+))?(?=\s|$|[`'"\)\]])/g;
const NPX_GITRECEIPT_INIT_REGEX = /\bnpx\s+@gitreceipt\/cli@([^\s`'"\)\]]+)\s+init\b/;

/**
 * Extract the canonical body of `docs/llms-install.md` strictly below the top metadata
 * blockquote (containing `> **Document-SHA256:**`), normalized to LF with trailing newline.
 *
 * Hashing the body below the metadata header eliminates self-hash circularity so
 * `stamp-llms --check` verifies deterministically in CI.
 *
 * @param {string} content
 * @returns {string}
 */
export function extractLlmsCanonicalBody(content) {
  const normalized = normalizeLf(content);
  const lines = normalized.split('\n');

  const shaLineIdx = lines.findIndex((line) => /^>\s*\*\*Document-SHA256:\*\*/.test(line));
  if (shaLineIdx === -1) {
    throw new Error('Missing "> **Document-SHA256:**" metadata header in llms-install.md');
  }

  let idx = shaLineIdx + 1;
  while (idx < lines.length && lines[idx]?.startsWith('>')) {
    idx += 1;
  }
  while (idx < lines.length && lines[idx]?.trim() === '') {
    idx += 1;
  }

  if (idx >= lines.length) {
    throw new Error('llms-install.md has no canonical body below the metadata header block');
  }

  const body = lines.slice(idx).join('\n');
  return body.endsWith('\n') ? body : `${body}\n`;
}

/**
 * Verify that EVERY `npx @gitreceipt/cli` command in `docs/llms-install.md` uses the exact
 * pinned version `npx @gitreceipt/cli@<version>` and that at least one `init` command exists.
 *
 * @param {string} body
 * @param {string} version
 */
export function validateLlmsVersionCommands(body, version) {
  const matches = [...body.matchAll(NPX_GITRECEIPT_CMD_REGEX)];
  if (matches.length === 0) {
    throw new Error(`No "npx @gitreceipt/cli@${version}" commands found in llms-install.md`);
  }

  for (const match of matches) {
    const pinnedVersion = match[1];
    if (pinnedVersion === undefined) {
      throw new Error(
        `Unpinned command "${match[0]}" found in llms-install.md (must be pinned to "npx @gitreceipt/cli@${version}")`,
      );
    }
    if (pinnedVersion !== version) {
      throw new Error(
        `Version mismatch in llms-install.md command "${match[0]}": expected "npx @gitreceipt/cli@${version}"`,
      );
    }
  }

  const initMatch = NPX_GITRECEIPT_INIT_REGEX.exec(body);
  if (initMatch === null || initMatch[1] !== version) {
    throw new Error(
      `Missing exact pinned installation command "npx @gitreceipt/cli@${version} init" in llms-install.md`,
    );
  }
}

/**
 * Compute and stamp the deterministic canonical-body `Document-SHA256`, `Document-Version`,
 * and `Release-Tag` headers in `docs/llms-install.md` after validating pinned commands.
 *
 * @param {string} content
 * @param {{ version: string }} params
 */
export function stampLlmsContent(content, params) {
  const { version, tag } = normalizeVersion(params.version);
  const normalized = normalizeLf(content);

  if (!LLMS_VERSION_HEADER_REGEX.test(normalized)) {
    throw new Error('Missing "> **Document-Version:** `<version>`" header in llms-install.md');
  }
  if (!LLMS_TAG_HEADER_REGEX.test(normalized)) {
    throw new Error('Missing "> **Release-Tag:** `<tag>`" header in llms-install.md');
  }
  if (!LLMS_SHA_HEADER_REGEX.test(normalized)) {
    throw new Error('Missing "> **Document-SHA256:** `<sha256>`" header in llms-install.md');
  }

  const canonicalBody = extractLlmsCanonicalBody(normalized);
  validateLlmsVersionCommands(canonicalBody, version);

  const bodySha256 = sha256Hex(Buffer.from(canonicalBody, 'utf8'));

  const updated = normalized
    .replace(LLMS_VERSION_HEADER_REGEX, `$1\`${version}\`$3`)
    .replace(LLMS_TAG_HEADER_REGEX, `$1\`${tag}\`$3`)
    .replace(LLMS_SHA_HEADER_REGEX, `$1\`${bodySha256}\`$3`);

  const fileSha256 = sha256Hex(Buffer.from(updated, 'utf8'));

  return {
    content: updated,
    changed: updated !== normalized,
    version,
    tag,
    bodySha256,
    fileSha256,
  };
}

/**
 * Verify that `docs/llms-install.md` matches the target release version, has a valid
 * canonical-body `Document-SHA256` header (not a placeholder or stale hash), and uses
 * exact `npx gitreceipt@<version>` invocations throughout.
 *
 * @param {string} content
 * @param {{ version: string }} params
 */
export function verifyLlmsContent(content, params) {
  const { version, tag } = normalizeVersion(params.version);
  const normalized = normalizeLf(content);

  const verMatch = LLMS_VERSION_HEADER_REGEX.exec(normalized);
  if (verMatch === null || verMatch[2] !== version) {
    throw new Error(
      `llms-install.md Document-Version mismatch: expected "${version}", got ${JSON.stringify(verMatch?.[2] ?? null)}`,
    );
  }

  const tagMatch = LLMS_TAG_HEADER_REGEX.exec(normalized);
  if (tagMatch === null || tagMatch[2] !== tag) {
    throw new Error(
      `llms-install.md Release-Tag mismatch: expected "${tag}", got ${JSON.stringify(tagMatch?.[2] ?? null)}`,
    );
  }

  const shaMatch = LLMS_SHA_HEADER_REGEX.exec(normalized);
  if (shaMatch === null || shaMatch[2] === undefined) {
    throw new Error('Missing "> **Document-SHA256:**" header in llms-install.md');
  }
  const recordedSha = shaMatch[2];
  if (!SHA256_LOWER_REGEX.test(recordedSha)) {
    throw new Error(
      `llms-install.md Document-SHA256 is not a valid 64-char SHA-256 hex digest (got ${JSON.stringify(recordedSha)}). Run "node scripts/release.mjs stamp-llms --version ${tag}".`,
    );
  }

  const canonicalBody = extractLlmsCanonicalBody(normalized);
  validateLlmsVersionCommands(canonicalBody, version);

  const computedBodySha = sha256Hex(Buffer.from(canonicalBody, 'utf8'));
  if (recordedSha !== computedBodySha) {
    throw new Error(
      `llms-install.md Document-SHA256 mismatch!\n  recorded: ${recordedSha}\n  computed: ${computedBodySha}\nRun "node scripts/release.mjs stamp-llms --version ${tag}" to re-stamp.`,
    );
  }

  const fileSha256 = sha256Hex(Buffer.from(normalized, 'utf8'));
  return {
    ok: true,
    version,
    tag,
    bodySha256: computedBodySha,
    fileSha256,
  };
}

/**
 * Validate a packed standalone CLI `package.json` to ensure zero `workspace:` ranges
 * and zero `@gitreceipt/*` runtime dependencies leak into published npm tarballs.
 *
 * @param {unknown} pkg
 * @param {string} [expectedVersion]
 */
export function assertStandaloneCliPackageJson(pkg, expectedVersion) {
  if (pkg === null || typeof pkg !== 'object' || Array.isArray(pkg)) {
    throw new Error('Invalid packed CLI package.json: expected JSON object');
  }
  if (pkg.name !== '@gitreceipt/cli') {
    throw new Error(
      `Invalid packed CLI package name: expected "@gitreceipt/cli", got ${JSON.stringify(pkg.name)}`,
    );
  }
  if (expectedVersion !== undefined) {
    const { version } = normalizeVersion(expectedVersion);
    if (pkg.version !== version) {
      throw new Error(
        `Packed CLI version mismatch: expected "${version}", got ${JSON.stringify(pkg.version)}`,
      );
    }
  }
  const binEntry =
    typeof pkg.bin === 'string'
      ? pkg.bin
      : pkg.bin !== null && typeof pkg.bin === 'object'
        ? pkg.bin.gitreceipt
        : undefined;
  if (binEntry !== './dist/bin.js' && binEntry !== 'dist/bin.js') {
    throw new Error(
      `Packed CLI bin.gitreceipt must point to "./dist/bin.js", got ${JSON.stringify(binEntry)}`,
    );
  }

  for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
    const deps = pkg[field];
    if (deps === undefined || deps === null) {
      continue;
    }
    if (typeof deps !== 'object' || Array.isArray(deps)) {
      throw new Error(`Packed CLI ${field} must be an object`);
    }
    for (const [depName, depRange] of Object.entries(deps)) {
      if (depName.startsWith('@gitreceipt/')) {
        throw new Error(
          `Packed CLI ${field} contains forbidden internal dependency "${depName}" (must be bundled inline)`,
        );
      }
      if (typeof depRange === 'string' && depRange.trim().startsWith('workspace:')) {
        throw new Error(
          `Packed CLI ${field} contains unresolved workspace protocol "${depName}": "${depRange}"`,
        );
      }
    }
  }

  return {
    ok: true,
    name: pkg.name,
    version: pkg.version,
    dependencyCount:
      pkg.dependencies !== null && typeof pkg.dependencies === 'object'
        ? Object.keys(pkg.dependencies).length
        : 0,
  };
}

/**
 * Simple strict CLI flag parser supporting `--key value`, `--key=value`, and boolean flags.
 * @param {readonly string[]} argv
 * @param {ReadonlySet<string>} booleanFlags
 */
function parseFlags(argv, booleanFlags = new Set()) {
  /** @type {Record<string, string | boolean>} */
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === undefined) {
      continue;
    }
    if (!token.startsWith('--')) {
      throw new Error(`Unexpected positional argument "${token}"`);
    }
    const eqIdx = token.indexOf('=');
    const key = eqIdx === -1 ? token.slice(2) : token.slice(2, eqIdx);
    const inlineValue = eqIdx === -1 ? undefined : token.slice(eqIdx + 1);

    if (booleanFlags.has(key)) {
      if (inlineValue === undefined) {
        flags[key] = true;
      } else if (inlineValue === 'true' || inlineValue === 'false') {
        flags[key] = inlineValue === 'true';
      } else {
        throw new Error(`Invalid boolean value for --${key}: "${inlineValue}"`);
      }
      continue;
    }

    if (inlineValue !== undefined) {
      flags[key] = inlineValue;
      continue;
    }
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) {
      throw new Error(`Missing required value for --${key}`);
    }
    flags[key] = next;
    i += 1;
  }
  return flags;
}

function getRequiredStringFlag(flags, name) {
  const val = flags[name];
  if (typeof val !== 'string' || val.trim().length === 0) {
    throw new Error(`Missing required option --${name}`);
  }
  return val;
}

function formatHelp() {
  return [
    'Usage: node scripts/release.mjs <subcommand> [options]',
    '',
    'Subcommands:',
    '  prepare-bundle [--version vX.Y.Z] [--cwd <dir>]',
    '      Build deterministic .github/actions/runner/dist/index.js and print C_bundle instructions.',
    '',
    '  pin-sync --bundle-sha <40-hex> --version <vX.Y.Z> [--file <path>] [--check]',
    '      Pin .github/workflows/sync.yml runner action to @<bundle-sha> # <vX.Y.Z>.',
    '',
    '  extract-bundle-sha [--file <path>]',
    '      Extract and print the pinned 40-char <C_bundle_sha> from .github/workflows/sync.yml.',
    '',
    '  inject-cli --release-sha <40-hex> --bundle-sha <40-hex> --version <vX.Y.Z> [--released-at <iso>] [--file <path>] [--check]',
    '      Inject C_release SHA, C_bundle SHA, version, and embedded collectorRelease into packages/cli/src/embedded-release.ts.',
    '',
    '  update-policy --release-sha <40-hex> --bundle-sha <40-hex> --version <vX.Y.Z> [--status active|deprecated|revoked] [--untrusted-from-height <int|null>] [--policy-version <YYYY.MM>] [--file <path>] [--check]',
    '      Record released collector SHA in packages/protocol/src/schemas/policy.ts (or policy JSON) for C_policy.',
    '',
    '  stamp-llms --version <vX.Y.Z> [--file <path>] [--check] [--json]',
    '      Stamp or verify canonical body Document-SHA256 and pinned npx gitreceipt@<version> commands in docs/llms-install.md.',
    '',
    '  verify-cli-pack --tarball <path> [--version <vX.Y.Z>]',
    '      Assert packed gitreceipt-*.tgz package.json has zero workspace:* and zero @gitreceipt/* runtime deps.',
    '',
  ].join('\n');
}

/**
 * Execute the release CLI entrypoint.
 * @param {readonly string[]} argv
 * @param {{ cwd?: string, stdout?: NodeJS.WritableStream, stderr?: NodeJS.WritableStream }} [io]
 * @returns {number}
 */
export function runReleaseCli(argv, io = {}) {
  const cwd = resolve(io.cwd ?? DEFAULT_ROOT_DIR);
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;

  const [subcommand, ...rest] = argv;
  if (subcommand === undefined || subcommand === '--help' || subcommand === '-h') {
    stdout.write(`${formatHelp()}\n`);
    return 0;
  }

  try {
    switch (subcommand) {
      case 'prepare-bundle': {
        const flags = parseFlags(rest, new Set(['json']));
        const targetCwd =
          typeof flags['cwd'] === 'string' ? resolve(cwd, flags['cwd']) : cwd;
        const version = typeof flags['version'] === 'string' ? flags['version'] : undefined;
        const result = runPrepareBundle({
          cwd: targetCwd,
          ...(version !== undefined ? { version } : {}),
        });
        if (flags['json'] === true) {
          stdout.write(
            `${JSON.stringify({ bundlePath: result.bundlePath, bytes: result.bytes, sha256: result.sha256 }, null, 2)}\n`,
          );
        } else {
          stdout.write(`${result.instructions}\n`);
        }
        return 0;
      }

      case 'pin-sync': {
        const flags = parseFlags(rest, new Set(['check']));
        const bundleSha = getRequiredStringFlag(flags, 'bundle-sha');
        const version = getRequiredStringFlag(flags, 'version');
        const filePath = resolve(
          cwd,
          typeof flags['file'] === 'string' ? flags['file'] : DEFAULT_SYNC_WORKFLOW_REL,
        );
        const existing = readFileSync(filePath, 'utf8');
        const result = pinSyncWorkflowContent(existing, { bundleSha, version });

        if (flags['check'] === true) {
          if (result.changed) {
            throw new Error(
              `${filePath} is not pinned to ${result.bundleSha} (# ${result.tag}). Run "node scripts/release.mjs pin-sync --bundle-sha ${result.bundleSha} --version ${result.tag}".`,
            );
          }
          stdout.write(`[pin-sync] OK ${filePath} pinned to ${result.bundleSha} (${result.tag})\n`);
          return 0;
        }

        if (result.changed) {
          writeFileSync(filePath, result.content, 'utf8');
          stdout.write(`[pin-sync] Updated ${filePath} -> ${result.bundleSha} (${result.tag})\n`);
        } else {
          stdout.write(`[pin-sync] Unchanged ${filePath} (already pinned to ${result.bundleSha})\n`);
        }
        return 0;
      }

      case 'extract-bundle-sha': {
        const flags = parseFlags(rest);
        const filePath = resolve(
          cwd,
          typeof flags['file'] === 'string' ? flags['file'] : DEFAULT_SYNC_WORKFLOW_REL,
        );
        const existing = readFileSync(filePath, 'utf8');
        const sha = extractPinnedBundleSha(existing);
        stdout.write(`${sha}\n`);
        return 0;
      }

      case 'inject-cli': {
        const flags = parseFlags(rest, new Set(['check']));
        const releaseSha = getRequiredStringFlag(flags, 'release-sha');
        const bundleSha = getRequiredStringFlag(flags, 'bundle-sha');
        const version = getRequiredStringFlag(flags, 'version');
        const releasedAt =
          typeof flags['released-at'] === 'string' ? flags['released-at'] : null;
        const filePath = resolve(
          cwd,
          typeof flags['file'] === 'string' ? flags['file'] : DEFAULT_EMBEDDED_RELEASE_REL,
        );
        const existing = readFileSync(filePath, 'utf8');

        if (flags['check'] === true) {
          verifyCliEmbeddedReleaseContent(existing, {
            releaseSha,
            bundleSha,
            version,
            releasedAt,
          });
          stdout.write(
            `[inject-cli] OK ${filePath} matches release=${releaseSha} bundle=${bundleSha} (${normalizeVersion(version).tag})\n`,
          );
          return 0;
        }

        const result = injectCliEmbeddedReleaseContent(existing, {
          releaseSha,
          bundleSha,
          version,
          releasedAt,
        });
        if (result.changed) {
          writeFileSync(filePath, result.content, 'utf8');
          stdout.write(
            `[inject-cli] Updated ${filePath} -> release=${result.releaseSha} bundle=${result.bundleSha} (${result.tag})\n`,
          );
        } else {
          stdout.write(`[inject-cli] Unchanged ${filePath}\n`);
        }
        return 0;
      }

      case 'update-policy': {
        const flags = parseFlags(rest, new Set(['check']));
        const releaseSha = getRequiredStringFlag(flags, 'release-sha');
        const bundleSha = getRequiredStringFlag(flags, 'bundle-sha');
        const version = getRequiredStringFlag(flags, 'version');
        const status = typeof flags['status'] === 'string' ? flags['status'] : 'active';
        let untrustedFromBitcoinHeight = null;
        if (typeof flags['untrusted-from-height'] === 'string') {
          const rawHeight = flags['untrusted-from-height'].trim();
          if (rawHeight !== 'null') {
            if (!/^\d+$/.test(rawHeight)) {
              throw new Error(
                `Invalid --untrusted-from-height "${rawHeight}": expected positive integer or "null"`,
              );
            }
            untrustedFromBitcoinHeight = Number(rawHeight);
          }
        }
        const policyVersion =
          typeof flags['policy-version'] === 'string' ? flags['policy-version'] : undefined;
        const filePath = resolve(
          cwd,
          typeof flags['file'] === 'string' ? flags['file'] : DEFAULT_POLICY_TS_REL,
        );
        const existing = readFileSync(filePath, 'utf8');
        const isJson = extname(filePath).toLowerCase() === '.json';
        const result = isJson
          ? updatePolicyJsonContent(existing, {
              releaseSha,
              bundleSha,
              version,
              status,
              untrustedFromBitcoinHeight,
              ...(policyVersion !== undefined ? { policyVersion } : {}),
            })
          : updatePolicyTsContent(existing, {
              releaseSha,
              bundleSha,
              version,
              status,
              untrustedFromBitcoinHeight,
            });

        if (flags['check'] === true) {
          if (result.changed) {
            throw new Error(
              `${filePath} does not contain up-to-date collector policy entry for ${result.entry.version} (${result.entry.commitSha}).`,
            );
          }
          stdout.write(
            `[update-policy] OK ${filePath} includes ${result.entry.version} (${result.entry.commitSha})\n`,
          );
          return 0;
        }

        if (result.changed) {
          writeFileSync(filePath, result.content, 'utf8');
          stdout.write(
            `[update-policy] Recorded ${result.entry.version} (${result.entry.commitSha}) in ${filePath} (total releases: ${String(result.totalReleases)})\n`,
          );
        } else {
          stdout.write(
            `[update-policy] Unchanged ${filePath} (${result.entry.version} already recorded)\n`,
          );
        }
        return 0;
      }

      case 'stamp-llms': {
        const flags = parseFlags(rest, new Set(['check', 'json']));
        const version = getRequiredStringFlag(flags, 'version');
        const filePath = resolve(
          cwd,
          typeof flags['file'] === 'string' ? flags['file'] : DEFAULT_LLMS_INSTALL_REL,
        );
        const existing = readFileSync(filePath, 'utf8');

        if (flags['check'] === true) {
          const verified = verifyLlmsContent(existing, { version });
          if (flags['json'] === true) {
            stdout.write(`${JSON.stringify(verified, null, 2)}\n`);
          } else {
            stdout.write(
              `[stamp-llms] OK ${filePath} (${verified.tag}, body_sha256=${verified.bodySha256}, file_sha256=${verified.fileSha256})\n`,
            );
          }
          return 0;
        }

        const stamped = stampLlmsContent(existing, { version });
        if (stamped.changed) {
          writeFileSync(filePath, stamped.content, 'utf8');
        }
        if (flags['json'] === true) {
          stdout.write(
            `${JSON.stringify(
              {
                changed: stamped.changed,
                version: stamped.version,
                tag: stamped.tag,
                bodySha256: stamped.bodySha256,
                fileSha256: stamped.fileSha256,
              },
              null,
              2,
            )}\n`,
          );
        } else {
          const verb = stamped.changed ? 'Stamped' : 'Unchanged';
          stdout.write(
            `[stamp-llms] ${verb} ${filePath} (${stamped.tag}, body_sha256=${stamped.bodySha256}, file_sha256=${stamped.fileSha256})\n`,
          );
        }
        return 0;
      }

      case 'verify-cli-pack': {
        const flags = parseFlags(rest);
        const tarballPath = resolve(cwd, getRequiredStringFlag(flags, 'tarball'));
        const expectedVersion =
          typeof flags['version'] === 'string' ? flags['version'] : undefined;
        if (!existsSync(tarballPath)) {
          throw new Error(`Packed CLI tarball not found: ${tarballPath}`);
        }
        const rawPkg = execFileSync('tar', ['-xOf', tarballPath, 'package/package.json'], {
          encoding: 'utf8',
        });
        const parsedPkg = JSON.parse(rawPkg);
        const result = assertStandaloneCliPackageJson(parsedPkg, expectedVersion);
        stdout.write(
          `[verify-cli-pack] OK ${tarballPath} (${result.name}@${result.version}, ${String(result.dependencyCount)} external runtime deps, zero workspace:/@gitreceipt/* deps)\n`,
        );
        return 0;
      }

      default: {
        throw new Error(`Unknown subcommand "${subcommand}". Run with --help for usage.`);
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    stderr.write(`[release] Error: ${message}\n`);
    return 1;
  }
}

function isDirectExecution() {
  const entry = process.argv[1];
  if (entry === undefined) {
    return false;
  }
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(resolve(entry));
  } catch {
    return fileURLToPath(import.meta.url) === resolve(entry);
  }
}

if (isDirectExecution()) {
  process.exitCode = runReleaseCli(process.argv.slice(2));
}
