import { CANONICAL_REPO, OFFICIAL_WORKFLOW_USES_PREFIX } from '@gitreceipt/protocol';

export interface EmbeddedReleaseMetadata {
  /** CLI / release semantic version without leading `v` (e.g. `0.1.0`). */
  readonly version: string;
  /** Release Git tag (e.g. `v0.1.0`). */
  readonly tag: string;
  /**
   * Pinned 40-char `C_release` commit SHA injected by `release.yml` in P1.
   * Remains `null` during pre-release P0 development prior to the first signed release tag.
   */
  readonly workflowCommitSha: string | null;
  /**
   * Default ref appended to `gitreceipt/gitreceipt/.github/workflows/sync.yml@`.
   * In P1 releases this equals `workflowCommitSha`; in pre-release P0 it defaults to `tag`.
   */
  readonly defaultWorkflowRef: string;
  /** Official GitHub Release URL for human SHA verification (RFC §10.8). */
  readonly releaseUrl: string;
  /** Official GitHub Actions `uses:` prefix (`gitreceipt/gitreceipt/.github/workflows/sync.yml@`). */
  readonly workflowUsesPrefix: string;
}

const RELEASE_VERSION = '0.1.0';
const RELEASE_TAG = `v${RELEASE_VERSION}`;
const EMBEDDED_WORKFLOW_COMMIT_SHA: string | null = null;

/**
 * Release metadata embedded at build/publish time by `.github/workflows/release.yml` (P1).
 * `init` reads this locally without making any network requests (RFC §10.8).
 */
export const EMBEDDED_RELEASE: EmbeddedReleaseMetadata = {
  version: RELEASE_VERSION,
  tag: RELEASE_TAG,
  workflowCommitSha: EMBEDDED_WORKFLOW_COMMIT_SHA,
  defaultWorkflowRef: EMBEDDED_WORKFLOW_COMMIT_SHA ?? RELEASE_TAG,
  releaseUrl: `https://github.com/${CANONICAL_REPO}/releases/tag/${RELEASE_TAG}`,
  workflowUsesPrefix: OFFICIAL_WORKFLOW_USES_PREFIX,
};
