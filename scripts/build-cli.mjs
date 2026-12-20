import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(scriptDir, '..');
const cliPkgPath = resolve(rootDir, 'packages/cli/package.json');

const ENTRYPOINTS = [
  {
    srcRel: 'packages/cli/src/bin.ts',
    outRel: 'packages/cli/dist/bin.js',
    executable: true,
  },
  {
    srcRel: 'packages/cli/src/index.ts',
    outRel: 'packages/cli/dist/index.js',
    executable: false,
  },
  {
    srcRel: 'packages/cli/src/embedded-release.ts',
    outRel: 'packages/cli/dist/embedded-release.js',
    executable: false,
  },
];

const UNBUNDLED_INTERNAL_IMPORT_REGEX = /(?:from\s+|import\s*\(|require\s*\()\s*['"]@gitreceipt\//;
const SHEBANG = '#!/usr/bin/env node\n';

function sha256Hex(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function loadAndValidateExternalDeps() {
  const pkg = JSON.parse(readFileSync(cliPkgPath, 'utf8'));
  for (const section of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
    const deps = pkg[section];
    if (deps === undefined || deps === null) {
      continue;
    }
    for (const [name, range] of Object.entries(deps)) {
      if (name.startsWith('@gitreceipt/')) {
        throw new Error(
          `Standalone CLI invariant violated: packages/cli/package.json ${section} must not contain internal package "${name}"`,
        );
      }
      if (typeof range === 'string' && range.includes('workspace:')) {
        throw new Error(
          `Standalone CLI invariant violated: packages/cli/package.json ${section}.${name} must not use workspace protocol ("${range}")`,
        );
      }
    }
  }
  return Object.keys(pkg.dependencies ?? {}).sort();
}

async function buildEntrypointBytes(entry, externalDeps) {
  const result = await build({
    absWorkingDir: rootDir,
    entryPoints: [entry.srcRel],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    external: externalDeps,
    treeShaking: true,
    sourcemap: false,
    metafile: false,
    minify: false,
    charset: 'utf8',
    legalComments: 'none',
    logLevel: 'silent',
    write: false,
    conditions: ['@gitreceipt/source', 'import', 'node', 'default'],
  });

  if (result.outputFiles === undefined || result.outputFiles.length !== 1) {
    throw new Error(
      `Expected exactly 1 esbuild output file for ${entry.srcRel}, got ${result.outputFiles?.length ?? 0}`,
    );
  }

  let text = result.outputFiles[0].text.replace(/\r\n/g, '\n');
  if (entry.executable) {
    if (!text.startsWith(SHEBANG)) {
      text = `${SHEBANG}${text}`;
    }
    const secondShebang = text.indexOf('#!/usr/bin/env node', SHEBANG.length);
    if (secondShebang !== -1) {
      throw new Error(`Duplicate shebang detected in ${entry.outRel}`);
    }
  }
  const finalText = text.endsWith('\n') ? text : `${text}\n`;

  if (finalText.includes(rootDir)) {
    throw new Error(
      `Deterministic build check failed: workspace path "${rootDir}" leaked into ${entry.outRel}`,
    );
  }

  if (UNBUNDLED_INTERNAL_IMPORT_REGEX.test(finalText)) {
    throw new Error(
      `Standalone CLI check failed: unbundled "@gitreceipt/*" import found in ${entry.outRel}`,
    );
  }

  return Buffer.from(finalText, 'utf8');
}

// Keep tsc's incremental outputs unchanged. The published declarations use
// relative imports for the two workspace libraries bundled into the CLI.
function buildStandaloneTypes(checkMode) {
  const output = resolve(rootDir, 'packages/cli/dist/types');
  if (!checkMode) rmSync(output, { recursive: true, force: true });
  for (const pkg of ['cli', 'protocol', 'verifier-node']) {
    const source = resolve(rootDir, 'packages', pkg, 'dist');
    for (const name of readdirSync(source, { recursive: true })) {
      const file = resolve(source, name);
      if (!name.endsWith('.d.ts') || file.startsWith(output)) continue;
      const dest = resolve(output, pkg, name);
      const text = readFileSync(file, 'utf8')
        .replace(/^\/\/# sourceMappingURL=.*$/gm, '')
        .replace(/(['"])@gitreceipt\/(protocol|verifier-node)\1/g, (_, quote, dep) => {
          const spec = relative(dirname(dest), resolve(output, dep, 'index.js')).replaceAll('\\', '/');
          return quote + (spec.startsWith('.') ? spec : './' + spec) + quote;
        });
      if (checkMode) {
        if (readFileSync(dest, 'utf8') !== text) throw new Error(`Stale CLI declaration: ${name}`);
      } else {
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, text);
      }
    }
  }
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const checkMode = args.has('--check');
  const externalDeps = loadAndValidateExternalDeps();
  buildStandaloneTypes(checkMode);

  let hasMismatch = false;

  for (const entry of ENTRYPOINTS) {
    const outAbs = resolve(rootDir, entry.outRel);
    const builtBytes = await buildEntrypointBytes(entry, externalDeps);
    const builtHash = sha256Hex(builtBytes);

    if (checkMode) {
      if (!existsSync(outAbs)) {
        process.stderr.write(
          `[verify:cli] Missing built bundle at ${entry.outRel}. Run "corepack pnpm --filter @gitreceipt/cli build".\n`,
        );
        hasMismatch = true;
        continue;
      }
      const existingBytes = readFileSync(outAbs);
      const existingHash = sha256Hex(existingBytes);
      if (Buffer.compare(builtBytes, existingBytes) !== 0) {
        process.stderr.write(
          [
            `[verify:cli] Bundle mismatch for ${entry.outRel}!`,
            `  existing sha256: ${existingHash} (${existingBytes.byteLength} bytes)`,
            `  rebuilt  sha256: ${builtHash} (${builtBytes.byteLength} bytes)`,
          ].join('\n') + '\n',
        );
        hasMismatch = true;
        continue;
      }
      process.stdout.write(
        `[verify:cli] OK ${entry.outRel} (${builtBytes.byteLength} bytes, sha256=${builtHash})\n`,
      );
      continue;
    }

    mkdirSync(dirname(outAbs), { recursive: true });
    writeFileSync(outAbs, builtBytes);
    if (entry.executable) {
      chmodSync(outAbs, 0o755);
    }
    process.stdout.write(
      `[build:cli] Wrote ${entry.outRel} (${builtBytes.byteLength} bytes, sha256=${builtHash})\n`,
    );
  }

  if (hasMismatch) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  process.stderr.write(`[build-cli] Failed: ${message}\n`);
  process.exitCode = 1;
});
