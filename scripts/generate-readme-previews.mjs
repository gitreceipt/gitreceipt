#!/usr/bin/env node
/**
 * Deterministically generate static light/dark SVG preview assets for all 4 shipped
 * GitReceipt v0.2 themes into `docs/assets/previews/`.
 *
 * Usage:
 *   node scripts/generate-readme-previews.mjs          # write 16 SVGs & validate safety
 *   node scripts/generate-readme-previews.mjs --check  # assert committed SVGs match
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { CardLocaleSchema, ManifestSchema, ProofIndexSchema, SCHEMA_URIS } from '../packages/protocol/dist/index.js';
import { SUPPORTED_THEMES, renderCards, validateSvgSafety } from '../packages/renderer/dist/index.js';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(SCRIPT_DIR, '..');
const OUT_DIR = resolve(ROOT_DIR, 'docs/assets/previews');

const GENERATED_AT = '2026-12-19T02:15:00Z';
const BITCOIN_BLOCK_HEIGHT = 928412;

const DEMO_INDEX = ProofIndexSchema.parse([
  {
    recordId: 'PR_kwDOPreviewNext01',
    repoFullName: 'vercel/next.js',
    repoId: 70107786,
    repoCreatedAt: '2016-10-05T23:32:51Z',
    isFork: false,
    starsAtCapture: 132400,
    primaryLanguage: 'TypeScript',
    prNumber: 74218,
    title: 'fix(router): avoid duplicate prefetch cancel race on fast route switch',
    state: 'MERGED',
    createdAt: '2026-11-18T09:12:00Z',
    mergedAt: '2026-11-21T16:40:00Z',
    additions: 64,
    deletions: 18,
    authorAssociation: 'CONTRIBUTOR',
    selfMerged: false,
    attested: true,
    anchorStatus: 'confirmed',
    bitcoinBlockHeight: BITCOIN_BLOCK_HEIGHT,
    hasWebFlowReceipt: true,
    upstreamStatus: 'alive',
    upstreamDetail: 'ok',
    recordPath: 'ledger/records/PR_kwDOPreviewNext01.json',
  },
  {
    recordId: 'PR_kwDOPreviewNext02',
    repoFullName: 'vercel/next.js',
    repoId: 70107786,
    repoCreatedAt: '2016-10-05T23:32:51Z',
    isFork: false,
    starsAtCapture: 132400,
    primaryLanguage: 'TypeScript',
    prNumber: 74890,
    title: 'perf(build): reuse canonical manifest digest across static export workers',
    state: 'MERGED',
    createdAt: '2026-12-01T14:20:00Z',
    mergedAt: '2026-12-03T11:05:00Z',
    additions: 42,
    deletions: 11,
    authorAssociation: 'CONTRIBUTOR',
    selfMerged: false,
    attested: true,
    anchorStatus: 'confirmed',
    bitcoinBlockHeight: BITCOIN_BLOCK_HEIGHT,
    hasWebFlowReceipt: true,
    upstreamStatus: 'alive',
    upstreamDetail: 'ok',
    recordPath: 'ledger/records/PR_kwDOPreviewNext02.json',
  },
  {
    recordId: 'PR_kwDOPreviewGo03',
    repoFullName: 'golang/go',
    repoId: 23096959,
    repoCreatedAt: '2014-08-19T04:33:40Z',
    isFork: false,
    starsAtCapture: 125800,
    primaryLanguage: 'Go',
    prNumber: 71042,
    title: 'crypto/x509: clarify critical extension error text for code-signing chains',
    state: 'MERGED',
    createdAt: '2026-10-12T08:00:00Z',
    mergedAt: '2026-10-15T19:30:00Z',
    additions: 38,
    deletions: 9,
    authorAssociation: 'CONTRIBUTOR',
    selfMerged: false,
    attested: true,
    anchorStatus: 'confirmed',
    bitcoinBlockHeight: BITCOIN_BLOCK_HEIGHT,
    hasWebFlowReceipt: true,
    upstreamStatus: 'alive',
    upstreamDetail: 'ok',
    recordPath: 'ledger/records/PR_kwDOPreviewGo03.json',
  },
  {
    recordId: 'PR_kwDOPreviewCargo04',
    repoFullName: 'rust-lang/cargo',
    repoId: 17912438,
    repoCreatedAt: '2014-03-19T18:56:58Z',
    isFork: false,
    starsAtCapture: 13800,
    primaryLanguage: 'Rust',
    prNumber: 15104,
    title: 'fix(resolver): keep deterministic workspace lock ordering under offline mode',
    state: 'MERGED',
    createdAt: '2026-09-02T11:15:00Z',
    mergedAt: '2026-09-04T20:10:00Z',
    additions: 91,
    deletions: 27,
    authorAssociation: 'CONTRIBUTOR',
    selfMerged: false,
    attested: true,
    anchorStatus: 'confirmed',
    bitcoinBlockHeight: BITCOIN_BLOCK_HEIGHT,
    hasWebFlowReceipt: true,
    upstreamStatus: 'alive',
    upstreamDetail: 'ok',
    recordPath: 'ledger/records/PR_kwDOPreviewCargo04.json',
  },
  {
    recordId: 'PR_kwDOPreviewArch05',
    repoFullName: 'archive-org/legacy-parser',
    repoId: 90112233,
    repoCreatedAt: '2019-06-10T10:00:00Z',
    isFork: false,
    starsAtCapture: 4200,
    primaryLanguage: 'Python',
    prNumber: 412,
    title: 'fix: reject trailing non-canonical varuint bytes in strict binary decoder',
    state: 'MERGED',
    createdAt: '2025-08-14T13:00:00Z',
    mergedAt: '2025-08-16T09:45:00Z',
    additions: 53,
    deletions: 14,
    authorAssociation: 'CONTRIBUTOR',
    selfMerged: false,
    attested: true,
    anchorStatus: 'confirmed',
    bitcoinBlockHeight: BITCOIN_BLOCK_HEIGHT,
    hasWebFlowReceipt: false,
    upstreamStatus: 'archived',
    upstreamDetail: 'archived',
    recordPath: 'ledger/records/PR_kwDOPreviewArch05.json',
  },
  {
    recordId: 'PR_kwDOPreviewGone06',
    repoFullName: 'removed-org/retired-sdk',
    repoId: 90445566,
    repoCreatedAt: '2022-01-20T00:00:00Z',
    isFork: false,
    starsAtCapture: 1900,
    primaryLanguage: 'Swift',
    prNumber: 89,
    title: 'fix: handle empty diff fallback digest without crashing verifier',
    state: 'MERGED',
    createdAt: '2025-05-03T07:30:00Z',
    mergedAt: '2025-05-04T15:20:00Z',
    additions: 29,
    deletions: 7,
    authorAssociation: 'CONTRIBUTOR',
    selfMerged: false,
    attested: true,
    anchorStatus: 'confirmed',
    bitcoinBlockHeight: BITCOIN_BLOCK_HEIGHT,
    hasWebFlowReceipt: false,
    upstreamStatus: 'gone',
    upstreamDetail: 'private_or_deleted',
    recordPath: 'ledger/records/PR_kwDOPreviewGone06.json',
  },
]);

function buildDemoManifest(theme) {
  return ManifestSchema.parse({
    schema: SCHEMA_URIS.manifest,
    generatedAt: GENERATED_AT,
    attestationMode: 'p1-attested',
    contributor: {
      userId: 42424242,
      login: 'mira-oss',
    },
    syncState: {
      backfillCompleted: true,
      backfillCursorYear: null,
      backfillProgress: {
        discovered: 6,
        processed: 6,
      },
      lastIncrementalCursor: GENERATED_AT,
      lastHeartbeatAt: GENERATED_AT,
      lastProbeAt: GENERATED_AT,
    },
    stats: {
      totalExternalMergedPRs: 6,
      attestedMergedPRs: 6,
      retainedUnverifiedCount: 0,
      uniqueExternalRepos: 5,
      anchoredRecords: 6,
      pendingAnchorRecords: 0,
      upstreamAliveRepos: 3,
      upstreamArchivedRepos: 1,
      upstreamGoneRepos: 1,
      latestConfirmedBitcoinBlock: BITCOIN_BLOCK_HEIGHT,
    },
    displayFilters: {
      theme,
      minStars: 0,
      topRepos: 5,
      excludeSelfMerged: true,
      blacklistedRepoIds: [],
      showStats: false,
      shownCount: 6,
      collectedCount: 6,
      attestedCount: 6,
    },
    policyVersion: '2026.12',
  });
}

function main() {
  const checkMode = process.argv.includes('--check');
  mkdirSync(OUT_DIR, { recursive: true });

  let written = 0;
  for (const locale of CardLocaleSchema.options) {
    const suffix = locale === 'en' ? '' : `.${locale}`;
    for (const theme of SUPPORTED_THEMES) {
      const output = renderCards({
        locale,
        manifest: buildDemoManifest(theme),
        index: DEMO_INDEX,
        statsOnly: null,
        theme,
        headMeta: {
          headSeq: 12,
          headDigestPrefix: '9f4c2b1a',
        },
        anchorMeta: {
          status: 'confirmed',
          bitcoinBlockHeight: BITCOIN_BLOCK_HEIGHT,
        },
        originReceiptCount: 4,
      });

      for (const [mode, svg] of [
        ['light', output.lightSvg],
        ['dark', output.darkSvg],
      ]) {
        const safety = validateSvgSafety(svg);
        if (!safety.ok) {
          throw new Error(
            `SVG safety check failed for ${theme}-${mode}${suffix}.svg: ${safety.errors.join('; ')}`,
          );
        }

        const fileName = `${theme}-${mode}${suffix}.svg`;
        const absPath = resolve(OUT_DIR, fileName);
        const content = svg.endsWith('\n') ? svg : `${svg}\n`;

        if (checkMode) {
          if (!existsSync(absPath)) {
            throw new Error(`Missing preview SVG: docs/assets/previews/${fileName}`);
          }
          const existing = readFileSync(absPath, 'utf8');
          if (existing !== content) {
            throw new Error(
              `Preview SVG out of date: docs/assets/previews/${fileName}. Run "node scripts/generate-readme-previews.mjs".`,
            );
          }
        } else {
          writeFileSync(absPath, content, 'utf8');
        }
        written += 1;
      }
    }
  }

  const label = checkMode ? 'Verified' : 'Generated';
  console.log(
    `[readme-previews] ${label} ${String(written)} safe SVGs (${SUPPORTED_THEMES.join(', ')} × light/dark × en/zh-CN) in docs/assets/previews/`,
  );
}

main();
