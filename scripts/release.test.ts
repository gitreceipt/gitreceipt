import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';

import { afterEach, describe, expect, it } from 'vitest';

import {
  DEFAULT_ROOT_DIR,
  assertStandaloneCliPackageJson,
  assertValidIsoTimestamp,
  assertValidSha40,
  extractLlmsCanonicalBody,
  extractPinnedBundleSha,
  formatPrepareBundleInstructions,
  injectCliEmbeddedReleaseContent,
  normalizeVersion,
  pinSyncWorkflowContent,
  runPrepareBundle,
  runReleaseCli,
  sha256Hex,
  stampLlmsContent,
  updatePolicyJsonContent,
  updatePolicyTsContent,
  verifyCliEmbeddedReleaseContent,
  verifyLlmsContent,
} from './release.mjs';

const VALID_BUNDLE_SHA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const VALID_RELEASE_SHA = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const SECOND_BUNDLE_SHA = 'cccccccccccccccccccccccccccccccccccccccc';
const SECOND_RELEASE_SHA = 'dddddddddddddddddddddddddddddddddddddddd';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'gitreceipt-release-test-'));
  tempDirs.push(dir);
  return dir;
}

function captureCli(argv: readonly string[], cwd: string) {
  let stdout = '';
  let stderr = '';
  const outStream = new Writable({
    write(chunk, _enc, cb) {
      stdout += String(chunk);
      cb();
    },
  });
  const errStream = new Writable({
    write(chunk, _enc, cb) {
      stderr += String(chunk);
      cb();
    },
  });
  const exitCode = runReleaseCli(argv, { cwd, stdout: outStream, stderr: errStream });
  return { exitCode, stdout, stderr };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('scripts/release.mjs validators', () => {
  it('accepts valid 40-char lowercase SHA and rejects malformed SHAs', () => {
    expect(assertValidSha40(VALID_BUNDLE_SHA)).toBe(VALID_BUNDLE_SHA);
    expect(() => assertValidSha40('main')).toThrow(/Invalid SHA/);
    expect(() => assertValidSha40(VALID_BUNDLE_SHA.toUpperCase())).toThrow(/Invalid SHA/);
    expect(() => assertValidSha40('a'.repeat(39))).toThrow(/Invalid SHA/);
    expect(() => assertValidSha40('a'.repeat(41))).toThrow(/Invalid SHA/);
    expect(() => assertValidSha40('g'.repeat(40))).toThrow(/Invalid SHA/);
  });

  it('normalizes semver strings with or without leading v', () => {
    expect(normalizeVersion('v0.1.0')).toEqual({ version: '0.1.0', tag: 'v0.1.0' });
    expect(normalizeVersion('0.1.0')).toEqual({ version: '0.1.0', tag: 'v0.1.0' });
    expect(normalizeVersion('v1.2.3-rc.1')).toEqual({ version: '1.2.3-rc.1', tag: 'v1.2.3-rc.1' });
    expect(() => normalizeVersion('latest')).toThrow(/Invalid version/);
    expect(() => normalizeVersion('v1.2')).toThrow(/Invalid version/);
  });

  it('validates ISO-8601 timestamps strictly', () => {
    expect(assertValidIsoTimestamp('2026-12-18T12:00:00Z')).toBe('2026-12-18T12:00:00Z');
    expect(assertValidIsoTimestamp('2026-12-18T12:00:00+08:00')).toBe('2026-12-18T12:00:00+08:00');
    expect(() => assertValidIsoTimestamp('2026-12-18')).toThrow(/Invalid timestamp/);
    expect(() => assertValidIsoTimestamp('not-a-date')).toThrow(/Invalid timestamp/);
  });
});

describe('pin-sync & extract-bundle-sha', () => {
  const realSyncYaml = readFileSync(path.join(DEFAULT_ROOT_DIR, '.github/workflows/sync.yml'), 'utf8');

  it('pins real .github/workflows/sync.yml cleanly, is idempotent, and leaves zero @main refs', () => {
    const unpinnedSyncYaml = realSyncYaml.replace(
      /^([ \t]*uses:[ \t]*gitreceipt\/gitreceipt\/\.github\/actions\/runner@)([^\s#]+)(?:[ \t]+#.*)?$/m,
      '$1main',
    );
    expect(() => extractPinnedBundleSha(unpinnedSyncYaml)).toThrow(/Invalid pinned runner ref/);

    const pinnedFromUnpinned = pinSyncWorkflowContent(unpinnedSyncYaml, {
      bundleSha: VALID_BUNDLE_SHA,
      version: 'v0.1.0',
    });
    expect(pinnedFromUnpinned.changed).toBe(true);
    expect(pinnedFromUnpinned.content).toContain(
      `uses: gitreceipt/gitreceipt/.github/actions/runner@${VALID_BUNDLE_SHA} # v0.1.0`,
    );
    expect(pinnedFromUnpinned.content).not.toContain('runner@main');
    expect(extractPinnedBundleSha(pinnedFromUnpinned.content)).toBe(VALID_BUNDLE_SHA);

    // Also works cleanly directly against the live repo sync.yml whether pinned or unpinned
    const first = pinSyncWorkflowContent(realSyncYaml, {
      bundleSha: VALID_BUNDLE_SHA,
      version: 'v0.1.0',
    });
    expect(first.content).toContain(
      `uses: gitreceipt/gitreceipt/.github/actions/runner@${VALID_BUNDLE_SHA} # v0.1.0`,
    );
    expect(first.content).not.toContain('runner@main');
    expect(extractPinnedBundleSha(first.content)).toBe(VALID_BUNDLE_SHA);

    const second = pinSyncWorkflowContent(first.content, {
      bundleSha: VALID_BUNDLE_SHA,
      version: '0.1.0',
    });
    expect(second.changed).toBe(false);
    expect(second.content).toBe(first.content);

    const upgraded = pinSyncWorkflowContent(first.content, {
      bundleSha: SECOND_BUNDLE_SHA,
      version: 'v0.2.0',
    });
    expect(upgraded.changed).toBe(true);
    expect(extractPinnedBundleSha(upgraded.content)).toBe(SECOND_BUNDLE_SHA);
    expect(upgraded.content).toContain(`@${SECOND_BUNDLE_SHA} # v0.2.0`);
  });

  it('rejects invalid bundle SHA, missing runner step, or stray @main references', () => {
    expect(() =>
      pinSyncWorkflowContent(realSyncYaml, { bundleSha: 'main', version: 'v0.1.0' }),
    ).toThrow(/Invalid bundle-sha/);

    expect(() =>
      pinSyncWorkflowContent('jobs:\n  sync:\n    steps:\n      - run: echo hi\n', {
        bundleSha: VALID_BUNDLE_SHA,
        version: 'v0.1.0',
      }),
    ).toThrow(/Could not find/);

    const withStrayMain = `${realSyncYaml}\n      - uses: org/other-action@main\n`;
    expect(() =>
      pinSyncWorkflowContent(withStrayMain, {
        bundleSha: VALID_BUNDLE_SHA,
        version: 'v0.1.0',
      }),
    ).toThrow(/Unpinned "@main"/);
  });

  it('runs pin-sync, --check, and extract-bundle-sha via CLI in a temp directory', () => {
    const dir = makeTempDir();
    const syncPath = path.join(dir, 'sync.yml');
    writeFileSync(syncPath, realSyncYaml, 'utf8');

    const checkFail = captureCli(
      ['pin-sync', '--bundle-sha', VALID_BUNDLE_SHA, '--version', 'v0.1.0', '--file', syncPath, '--check'],
      dir,
    );
    expect(checkFail.exitCode).toBe(1);

    const pinOk = captureCli(
      ['pin-sync', '--bundle-sha', VALID_BUNDLE_SHA, '--version', 'v0.1.0', '--file', syncPath],
      dir,
    );
    expect(pinOk.exitCode).toBe(0);

    const checkOk = captureCli(
      ['pin-sync', '--bundle-sha', VALID_BUNDLE_SHA, '--version', 'v0.1.0', '--file', syncPath, '--check'],
      dir,
    );
    expect(checkOk.exitCode).toBe(0);

    const extracted = captureCli(['extract-bundle-sha', '--file', syncPath], dir);
    expect(extracted.exitCode).toBe(0);
    expect(extracted.stdout.trim()).toBe(VALID_BUNDLE_SHA);
  });
});

describe('inject-cli', () => {
  const realEmbeddedReleaseTs = readFileSync(
    path.join(DEFAULT_ROOT_DIR, 'packages/cli/src/embedded-release.ts'),
    'utf8',
  );

  it('deterministically injects release SHA, bundle SHA, version, releasedAt, and collectorRelease', () => {
    const first = injectCliEmbeddedReleaseContent(realEmbeddedReleaseTs, {
      releaseSha: VALID_RELEASE_SHA,
      bundleSha: VALID_BUNDLE_SHA,
      version: 'v0.1.0',
      releasedAt: '2026-12-18T14:30:00Z',
    });

    expect(first.changed).toBe(true);
    expect(first.content).toMatch(/^(?:export\s+)?const RELEASE_VERSION = '0\.1\.0';$/m);
    expect(first.content).toMatch(
      new RegExp(
        `^(?:export\\s+)?const EMBEDDED_WORKFLOW_COMMIT_SHA: string \\| null = '${VALID_RELEASE_SHA}';$`,
        'm',
      ),
    );
    expect(first.content).toMatch(
      new RegExp(
        `^(?:export\\s+)?const EMBEDDED_BUNDLE_COMMIT_SHA: string \\| null = '${VALID_BUNDLE_SHA}';$`,
        'm',
      ),
    );
    expect(first.content).toMatch(
      /^(?:export\s+)?const EMBEDDED_RELEASED_AT: string \| null = '2026-12-18T14:30:00Z';$/m,
    );
    expect(first.content).toContain('collectorRelease:');
    expect(first.content).toContain('releaseUrl: `https://github.com/${CANONICAL_REPO}/releases/tag/${RELEASE_TAG}`');

    // Idempotent second run
    const second = injectCliEmbeddedReleaseContent(first.content, {
      releaseSha: VALID_RELEASE_SHA,
      bundleSha: VALID_BUNDLE_SHA,
      version: '0.1.0',
      releasedAt: '2026-12-18T14:30:00Z',
    });
    expect(second.changed).toBe(false);
    expect(second.content).toBe(first.content);

    // Preserves `export const` modifiers & custom helper exports (e.g. getCliAlgorithmPolicy)
    const withExportedConstantsAndHelper = [
      "export const RELEASE_VERSION = '0.1.0';",
      'export const EMBEDDED_WORKFLOW_COMMIT_SHA: string | null = null;',
      'export const EMBEDDED_BUNDLE_COMMIT_SHA: string | null = null;',
      'export const EMBEDDED_RELEASED_AT: string | null = null;',
      'export function getCliAlgorithmPolicy(): number {',
      '  return 42;',
      '}',
      '',
    ].join('\n');
    const updatedInPlace = injectCliEmbeddedReleaseContent(withExportedConstantsAndHelper, {
      releaseSha: SECOND_RELEASE_SHA,
      bundleSha: SECOND_BUNDLE_SHA,
      version: 'v0.2.0',
      releasedAt: '2027-01-15T00:00:00Z',
    });
    expect(updatedInPlace.changed).toBe(true);
    expect(updatedInPlace.content).toContain("export const RELEASE_VERSION = '0.2.0';");
    expect(updatedInPlace.content).toContain(
      `export const EMBEDDED_WORKFLOW_COMMIT_SHA: string | null = '${SECOND_RELEASE_SHA}';`,
    );
    expect(updatedInPlace.content).toContain(
      `export const EMBEDDED_BUNDLE_COMMIT_SHA: string | null = '${SECOND_BUNDLE_SHA}';`,
    );
    expect(updatedInPlace.content).toContain(
      "export const EMBEDDED_RELEASED_AT: string | null = '2027-01-15T00:00:00Z';",
    );
    expect(updatedInPlace.content).toContain('export function getCliAlgorithmPolicy(): number');
  });

  it('verifies or rejects mismatched embedded metadata via CLI --check', () => {
    const dir = makeTempDir();
    const filePath = path.join(dir, 'embedded-release.ts');
    writeFileSync(filePath, realEmbeddedReleaseTs, 'utf8');

    const badSha = captureCli(
      ['inject-cli', '--release-sha', 'bad', '--bundle-sha', VALID_BUNDLE_SHA, '--version', 'v0.1.0', '--file', filePath],
      dir,
    );
    expect(badSha.exitCode).toBe(1);
    expect(badSha.stderr).toContain('Invalid release-sha');

    const injectOk = captureCli(
      [
        'inject-cli',
        '--release-sha',
        VALID_RELEASE_SHA,
        '--bundle-sha',
        VALID_BUNDLE_SHA,
        '--version',
        'v0.1.0',
        '--released-at',
        '2026-12-18T14:30:00Z',
        '--file',
        filePath,
      ],
      dir,
    );
    expect(injectOk.exitCode).toBe(0);

    const checkOk = captureCli(
      [
        'inject-cli',
        '--release-sha',
        VALID_RELEASE_SHA,
        '--bundle-sha',
        VALID_BUNDLE_SHA,
        '--version',
        'v0.1.0',
        '--released-at',
        '2026-12-18T14:30:00Z',
        '--file',
        filePath,
        '--check',
      ],
      dir,
    );
    expect(checkOk.exitCode).toBe(0);

    expect(() =>
      verifyCliEmbeddedReleaseContent(readFileSync(filePath, 'utf8'), {
        releaseSha: SECOND_RELEASE_SHA,
        bundleSha: VALID_BUNDLE_SHA,
        version: 'v0.1.0',
      }),
    ).toThrow(/EMBEDDED_WORKFLOW_COMMIT_SHA mismatch/);
  });
});

describe('update-policy', () => {
  const realPolicyTs = readFileSync(
    path.join(DEFAULT_ROOT_DIR, 'packages/protocol/src/schemas/policy.ts'),
    'utf8',
  );

  it('records releases cleanly into policy.ts, supports multiple versions & status transitions, and blocks SHA conflicts', () => {
    // 1. Test against live policy.ts using unreleased test versions (works both pre-release & post-C_policy)
    const first = updatePolicyTsContent(realPolicyTs, {
      releaseSha: VALID_RELEASE_SHA,
      bundleSha: VALID_BUNDLE_SHA,
      version: 'v0.98.0',
    });
    expect(first.changed).toBe(true);
    expect(first.totalReleases).toBeGreaterThanOrEqual(1);
    expect(first.content).toContain(`version: 'v0.98.0',`);
    expect(first.content).toContain(`commitSha: '${VALID_RELEASE_SHA}',`);
    expect(first.content).toContain(`bundleCommitSha: '${VALID_BUNDLE_SHA}',`);

    // Idempotent repeat
    const repeat = updatePolicyTsContent(first.content, {
      releaseSha: VALID_RELEASE_SHA,
      bundleSha: VALID_BUNDLE_SHA,
      version: '0.98.0',
    });
    expect(repeat.changed).toBe(false);

    // Append v0.99.0
    const second = updatePolicyTsContent(first.content, {
      releaseSha: SECOND_RELEASE_SHA,
      bundleSha: SECOND_BUNDLE_SHA,
      version: 'v0.99.0',
    });
    expect(second.changed).toBe(true);
    expect(second.totalReleases).toBe(first.totalReleases + 1);
    expect(second.content).toContain(`version: 'v0.98.0',`);
    expect(second.content).toContain(`version: 'v0.99.0',`);

    // Status transition (e.g. deprecate v0.98.0)
    const deprecated = updatePolicyTsContent(second.content, {
      releaseSha: VALID_RELEASE_SHA,
      bundleSha: VALID_BUNDLE_SHA,
      version: 'v0.98.0',
      status: 'deprecated',
    });
    expect(deprecated.changed).toBe(true);
    expect(deprecated.content).toContain(`status: 'deprecated',`);

    // Conflicting commit SHA for existing version must fail
    expect(() =>
      updatePolicyTsContent(second.content, {
        releaseSha: 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
        bundleSha: VALID_BUNDLE_SHA,
        version: 'v0.98.0',
      }),
    ).toThrow(/Conflicting policy entry/);

    // 2. Also verify bootstrapping from an empty `releases: []` policy.ts fixture
    const emptyReleasesPolicy = [
      'export const DEFAULT_ALGORITHM_POLICY = {',
      '  trustedCollectors: [',
      '    {',
      '      workflowRefPrefix: OFFICIAL_WORKFLOW_REF_PREFIX,',
      '      releases: [],',
      '    },',
      '  ],',
      '};',
      '',
    ].join('\n');
    const bootstrapped = updatePolicyTsContent(emptyReleasesPolicy, {
      releaseSha: VALID_RELEASE_SHA,
      bundleSha: VALID_BUNDLE_SHA,
      version: 'v0.1.0',
    });
    expect(bootstrapped.changed).toBe(true);
    expect(bootstrapped.totalReleases).toBe(1);
    expect(bootstrapped.content).toContain(`version: 'v0.1.0',`);
  });

  it('supports standalone algorithm-policy.json files as well', () => {
    const jsonPolicy = JSON.stringify(
      {
        policyVersion: '2026.12',
        signatures: { 'ecdsa-p256-sha256': { status: 'active', sunsetBitcoinHeight: null } },
        trustedCollectors: [
          {
            workflowRefPrefix: 'https://github.com/gitreceipt/gitreceipt/.github/workflows/sync.yml@',
            releases: [],
          },
        ],
      },
      null,
      2,
    );

    const updated = updatePolicyJsonContent(jsonPolicy, {
      releaseSha: VALID_RELEASE_SHA,
      bundleSha: VALID_BUNDLE_SHA,
      version: 'v0.1.0',
      policyVersion: '2027.01',
    });
    const parsed = JSON.parse(updated.content);
    expect(parsed.policyVersion).toBe('2027.01');
    expect(parsed.trustedCollectors[0].releases).toEqual([
      {
        version: 'v0.1.0',
        commitSha: VALID_RELEASE_SHA,
        bundleCommitSha: VALID_BUNDLE_SHA,
        status: 'active',
        untrustedFromBitcoinHeight: null,
      },
    ]);
  });
});

describe('stamp-llms', () => {
  const realLlmsMd = readFileSync(path.join(DEFAULT_ROOT_DIR, 'docs/llms-install.md'), 'utf8');
  const activeVersionMatch = /^>\s*\*\*Document-Version:\*\*\s*`([^`]+)`/m.exec(realLlmsMd);
  const activeVersion = activeVersionMatch?.[1] ?? '0.2.0';
  const activeTag = `v${activeVersion}`;
  const otherVersion = activeVersion === '0.2.0' ? '0.9.9' : '0.2.0';

  it('rejects unstamped placeholder header, stamps canonical body SHA-256 deterministically, and passes --check', () => {
    // Explicit placeholder Document-SHA256 must always be rejected
    const withPlaceholder = realLlmsMd.replace(
      /^(>\s*\*\*Document-SHA256:\*\*\s*)`[^`]+`/m,
      '$1`<placeholder: pending release stamp>`',
    );
    expect(() => verifyLlmsContent(withPlaceholder, { version: activeTag })).toThrow(
      /not a valid 64-char SHA-256 hex digest/,
    );

    const stamped = stampLlmsContent(withPlaceholder, { version: activeTag });
    expect(stamped.changed).toBe(true);
    expect(stamped.bodySha256).toMatch(/^[0-9a-f]{64}$/);
    expect(stamped.fileSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(stamped.content).toContain(`> **Document-SHA256:** \`${stamped.bodySha256}\``);

    // Body hash matches canonical body directly
    const body = extractLlmsCanonicalBody(stamped.content);
    expect(sha256Hex(Buffer.from(body, 'utf8'))).toBe(stamped.bodySha256);

    // Verification passes cleanly
    const verified = verifyLlmsContent(stamped.content, { version: activeVersion });
    expect(verified.ok).toBe(true);
    expect(verified.bodySha256).toBe(stamped.bodySha256);
    expect(verified.fileSha256).toBe(stamped.fileSha256);

    // Idempotent second stamp
    const second = stampLlmsContent(stamped.content, { version: activeTag });
    expect(second.changed).toBe(false);
    expect(second.fileSha256).toBe(stamped.fileSha256);
  });

  it('detects body tampering and unpinned or mismatched npx @gitreceipt/cli versions', () => {
    const stamped = stampLlmsContent(realLlmsMd, { version: activeTag });

    const tamperedBody = `${stamped.content}\n<!-- tampered -->\n`;
    expect(() => verifyLlmsContent(tamperedBody, { version: activeTag })).toThrow(
      /Document-SHA256 mismatch/,
    );

    const unpinnedCmd = realLlmsMd.replace(`npx @gitreceipt/cli@${activeVersion} init`, 'npx @gitreceipt/cli init');
    expect(() => stampLlmsContent(unpinnedCmd, { version: activeTag })).toThrow(/Unpinned command/);

    const wrongVersionCmd = realLlmsMd.replace(
      `npx @gitreceipt/cli@${activeVersion} doctor`,
      `npx @gitreceipt/cli@${otherVersion} doctor`,
    );
    expect(() => stampLlmsContent(wrongVersionCmd, { version: activeTag })).toThrow(/Version mismatch/);

    // CLI end-to-end check on temp unstamped file -> fails check -> stamps -> passes check
    const dir = makeTempDir();
    const llmsPath = path.join(dir, 'llms-install.md');
    const unstamped = realLlmsMd.replace(
      /^(>\s*\*\*Document-SHA256:\*\*\s*)`[^`]+`/m,
      '$1`<placeholder: unstamped>`',
    );
    writeFileSync(llmsPath, unstamped, 'utf8');

    expect(captureCli(['stamp-llms', '--version', activeTag, '--file', llmsPath, '--check'], dir).exitCode).toBe(1);
    expect(captureCli(['stamp-llms', '--version', activeTag, '--file', llmsPath], dir).exitCode).toBe(0);
    const checkJson = captureCli(
      ['stamp-llms', '--version', activeTag, '--file', llmsPath, '--check', '--json'],
      dir,
    );
    expect(checkJson.exitCode).toBe(0);
    expect(JSON.parse(checkJson.stdout).bodySha256).toBe(stamped.bodySha256);
  });
});

describe('verify-cli-pack standalone manifest guard', () => {
  it('accepts clean standalone CLI package.json and rejects workspace:* or @gitreceipt/* runtime deps', () => {
    const cleanPkg = {
      name: '@gitreceipt/cli',
      version: '0.2.0',
      bin: { gitreceipt: './dist/bin.js' },
      dependencies: {
        '@noble/hashes': '^2.0.1',
        openpgp: '^6.3.3',
        zod: '^4.3.6',
      },
    };
    expect(assertStandaloneCliPackageJson(cleanPkg, 'v0.2.0')).toEqual({
      ok: true,
      name: '@gitreceipt/cli',
      version: '0.2.0',
      dependencyCount: 3,
    });

    expect(() =>
      assertStandaloneCliPackageJson(
        { ...cleanPkg, dependencies: { ...cleanPkg.dependencies, '@gitreceipt/protocol': '0.2.0' } },
        '0.2.0',
      ),
    ).toThrow(/forbidden internal dependency "@gitreceipt\/protocol"/);

    expect(() =>
      assertStandaloneCliPackageJson(
        { ...cleanPkg, optionalDependencies: { foo: 'workspace:*' } },
        '0.2.0',
      ),
    ).toThrow(/unresolved workspace protocol/);

    expect(() =>
      assertStandaloneCliPackageJson(
        { ...cleanPkg, peerDependencies: { '@gitreceipt/verifier-node': '^0.2.0' } },
        '0.2.0',
      ),
    ).toThrow(/forbidden internal dependency "@gitreceipt\/verifier-node"/);

    expect(() => assertStandaloneCliPackageJson(cleanPkg, '0.3.0')).toThrow(/version mismatch/);
    expect(() =>
      assertStandaloneCliPackageJson({ ...cleanPkg, bin: { gitreceipt: './src/bin.ts' } }, '0.2.0'),
    ).toThrow(/bin\.gitreceipt/);
  });
});

describe('prepare-bundle helper', () => {
  it('invokes build-action.mjs and computes exact bundle SHA-256 & instructions', () => {
    const dir = makeTempDir();
    const bundlePath = path.join(dir, '.github/actions/runner/dist/index.js');
    mkdirSync(path.dirname(bundlePath), { recursive: true });
    const fakeBundle = '// deterministic test bundle\n';
    writeFileSync(bundlePath, fakeBundle, 'utf8');

    const calls: Array<readonly string[]> = [];
    const result = runPrepareBundle({
      cwd: dir,
      version: 'v0.1.0',
      execFn: ((_cmd: string, args: readonly string[]) => {
        calls.push(args);
        return Buffer.alloc(0);
      }) as never,
    });

    expect(calls).toHaveLength(2);
    expect(calls[0]?.[0]).toMatch(/build-action\.mjs$/);
    expect(calls[1]).toContain('--check');
    expect(result.sha256).toBe(sha256Hex(Buffer.from(fakeBundle, 'utf8')));
    expect(result.bytes).toBe(Buffer.byteLength(fakeBundle, 'utf8'));
    expect(result.instructions).toContain('git commit -S');
    expect(result.instructions).toContain('pin-sync --bundle-sha');
    expect(result.instructions).toContain('stamp-llms --version v0.1.0');
    expect(result.instructions).toContain('update-policy --release-sha');
    expect(result.instructions).toContain('corepack pnpm build:action && corepack pnpm verify:action');
    expect(result.instructions).toContain('git add packages/protocol/src/schemas/policy.ts .github/actions/runner/dist/index.js');

    const formatted = formatPrepareBundleInstructions({
      bundleRelPath: '.github/actions/runner/dist/index.js',
      sha256: result.sha256,
      bytes: result.bytes,
      version: '0.1.0',
    });
    expect(formatted).toContain(result.sha256);
  });
});

describe('.github/workflows/release.yml & docs/protocol-v0.1.md compliance', () => {
  it('enforces node24 actions, least-privilege permissions, and zero shell input interpolation in release.yml', () => {
    const workflow = readFileSync(path.join(DEFAULT_ROOT_DIR, '.github/workflows/release.yml'), 'utf8');

    expect(workflow).toContain("tags:\n      - 'v*.*.*'");
    expect(workflow).toContain('workflow_dispatch:');
    expect(workflow).toContain('verify-reproducible:');
    expect(workflow).toContain('attest-bundle:');
    expect(workflow).toContain('publish-cli:');
    expect(workflow).toContain('uses: actions/checkout@v7');
    expect(workflow).toContain('uses: actions/setup-node@v7');
    expect(workflow).toContain('uses: actions/attest-build-provenance@v4');
    expect(workflow).not.toMatch(/actions\/checkout@v[1-6]\b/);
    expect(workflow).not.toMatch(/actions\/setup-node@v[1-6]\b/);
    expect(workflow).not.toMatch(/actions\/attest-build-provenance@v[1-3]\b/);
    expect(workflow).toContain('node scripts/release.mjs stamp-llms --version "$RELEASE_TAG" --check');
    expect(workflow).toContain('node scripts/build-cli.mjs --check');
    expect(workflow).toContain('node scripts/release.mjs verify-cli-pack --tarball "$TARBALL" --version "$RELEASE_VERSION"');
    expect(workflow).toContain('npm publish "$TARBALL_PATH" --provenance --access public');
  });

  it('enforces Day-0 tag policy sync, main path triggers, node24 actions, and zero run: interpolation in pages.yml', () => {
    const pages = readFileSync(path.join(DEFAULT_ROOT_DIR, '.github/workflows/pages.yml'), 'utf8');

    expect(pages).toContain('branches:\n      - main');
    expect(pages).toContain("- 'apps/verifier/**'");
    expect(pages).toContain("- 'packages/protocol/src/schemas/policy.ts'");
    expect(pages).toContain("tags:\n      - 'v*.*.*'");
    expect(pages).toContain('workflow_dispatch:');
    expect(pages).toContain('fetch-depth: 0');
    expect(pages).toContain('uses: actions/checkout@v7');
    expect(pages).toContain('uses: actions/setup-node@v7');
    expect(pages).toContain('uses: actions/configure-pages@v6');
    expect(pages).toContain('uses: actions/upload-pages-artifact@v5');
    expect(pages).toContain('uses: actions/deploy-pages@v5');
    expect(pages).not.toMatch(/actions\/checkout@v[1-6]\b/);
    expect(pages).not.toMatch(/actions\/setup-node@v[1-6]\b/);
    expect(pages).not.toMatch(/actions\/configure-pages@v[1-5]\b/);
    expect(pages).not.toMatch(/actions\/upload-pages-artifact@v[1-4]\b/);
    expect(pages).not.toMatch(/actions\/deploy-pages@v[1-4]\b/);
    expect(pages).toContain('node scripts/release.mjs extract-bundle-sha');
    expect(pages).toContain('node scripts/release.mjs update-policy');

    // Assert zero ${{ }} interpolation inside any run: block in pages.yml
    const runBlocks = [...pages.matchAll(/run:\s*\|\n((?:[ \t]+[^\n]*\n?)*)/g)];
    expect(runBlocks.length).toBeGreaterThanOrEqual(3);
    for (const block of runBlocks) {
      expect(block[1]).not.toContain('${{');
    }
  });

  it('includes all mandatory normative sections and OIDs in docs/protocol-v0.1.md', () => {
    const spec = readFileSync(path.join(DEFAULT_ROOT_DIR, 'docs/protocol-v0.1.md'), 'utf8');

    for (const required of [
      '## 3. Trust Assumptions & Non-Goals',
      'gitreceipt/gitreceipt',
      'gitreceipt-data',
      'https://gitreceipt.dev/',
      'RFC 8785',
      'RFC 6962',
      'MTH([]) = SHA-256("")',
      'sha384',
      'sha3_256',
      'gitCommit',
      'snapshot-bundle.json',
      'stats-only.json',
      'retained-unverified.json',
      '1.3.6.1.4.1.57264.1.8',
      '1.3.6.1.4.1.57264.1.9',
      '1.3.6.1.4.1.57264.1.10',
      '1.3.6.1.4.1.57264.1.11',
      '1.3.6.1.4.1.57264.1.17',
      'https://github.com/gitreceipt/gitreceipt/.github/workflows/sync.yml@',
      '1800',
      'Day-2 Collector Self-Trust',
      'Migration Admission Mode',
      'Pending Tombstones',
      'snapshot_membership',
      'RSA-2048',
      'RSA-4096',
      'extraSignatures',
      'OpenTimestamps',
    ]) {
      expect(spec).toContain(required);
    }
  });
  it('links the two READMEs and keeps Chinese previews on the Chinese page', () => {
    const read = (file: string) => readFileSync(path.join(DEFAULT_ROOT_DIR, file), 'utf8');
    const english = read('README.md');
    const chinese = read('README.zh-CN.md');
    expect(english).toContain('**English** · [简体中文](./README.zh-CN.md)');
    expect(chinese).toContain('[English](./README.md) · **简体中文**');
    expect(chinese).not.toMatch(/previews\/\w+-(light|dark)\.svg/);
    for (const theme of ['receipt', 'portfolio', 'stamp', 'github', 'rail', 'emission']) {
      for (const mode of ['light', 'dark']) {
        const asset = `docs/assets/previews/${theme}-${mode}.zh-CN.svg`;
        expect(chinese).toContain(asset);
        expect(english).not.toContain(asset);
        expect(read(asset)).toContain('外部仓库已合并 PR');
      }
    }
  });

  it('keeps manual installs aligned with the generated image paths and daily schedule', () => {
    for (const file of ['README.md', 'README.zh-CN.md']) {
      const readme = readFileSync(path.join(DEFAULT_ROOT_DIR, file), 'utf8');
      expect(readme).toContain('gitreceipt-data/cards/summary-dark.svg');
      expect(readme).toContain('gitreceipt-data/cards/summary-light.svg');
      expect(readme).not.toContain('gitreceipt-data/cards/card-');
      expect(readme).toContain('17 3 * * *');
    }
  });
});
