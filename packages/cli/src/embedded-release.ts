import {
  CANONICAL_REPO,
  DEFAULT_ALGORITHM_POLICY,
  OFFICIAL_WORKFLOW_REF_PREFIX,
  OFFICIAL_WORKFLOW_USES_PREFIX,
  normalizeWorkflowRef,
  type AlgorithmPolicy,
  type CollectorReleaseEntry,
} from '@gitreceipt/protocol';

export interface EmbeddedReleaseMetadata {
  /** CLI / release semantic version without leading `v` (e.g. `0.1.0`). */
  readonly version: string;
  /** Release Git tag (e.g. `v0.1.0`). */
  readonly tag: string;
  /**
   * Pinned 40-char `C_release` commit SHA injected by `release.yml` in P1.
   * Remains `null` during pre-release development prior to the first signed release tag.
   */
  readonly workflowCommitSha: string | null;
  /**
   * Pinned 40-char `C_bundle` commit SHA backing `.github/actions/runner/dist/index.js`.
   * Remains `null` during pre-release development.
   */
  readonly bundleCommitSha: string | null;
  /** ISO-8601 release timestamp injected at publish time (or `null` in dev). */
  readonly releasedAt: string | null;
  /**
   * Default ref appended to `gitreceipt/gitreceipt/.github/workflows/sync.yml@`.
   * In P1 releases this equals `workflowCommitSha`; in pre-release dev it defaults to `tag`.
   */
  readonly defaultWorkflowRef: string;
  /** Official GitHub Release URL for human SHA verification (RFC §10.8). */
  readonly releaseUrl: string;
  /** Official GitHub Actions `uses:` prefix (`gitreceipt/gitreceipt/.github/workflows/sync.yml@`). */
  readonly workflowUsesPrefix: string;
  /**
   * Embedded collector release entry so Day-1 `verify` trusts this release immediately
   * before `C_policy` lands in the next release (IMPLEMENTATION_PLAN §2.5).
   */
  readonly collectorRelease: CollectorReleaseEntry | null;
}

const RELEASE_VERSION = '0.3.0';
const RELEASE_TAG = `v${RELEASE_VERSION}`;
const EMBEDDED_WORKFLOW_COMMIT_SHA: string | null = null;
const EMBEDDED_BUNDLE_COMMIT_SHA: string | null = null;
const EMBEDDED_RELEASED_AT: string | null = null;

const EMBEDDED_COLLECTOR_RELEASE: CollectorReleaseEntry | null =
  EMBEDDED_WORKFLOW_COMMIT_SHA !== null && EMBEDDED_BUNDLE_COMMIT_SHA !== null
    ? {
        version: RELEASE_TAG,
        commitSha: EMBEDDED_WORKFLOW_COMMIT_SHA,
        bundleCommitSha: EMBEDDED_BUNDLE_COMMIT_SHA,
        status: 'active',
        untrustedFromBitcoinHeight: null,
      }
    : null;

/**
 * Release metadata embedded at build/publish time by `.github/workflows/release.yml` (P1).
 * `init` reads this locally without making any network requests (RFC §10.8).
 * `verify` merges `collectorRelease` into the built-in algorithm policy for zero-circularity Day-1 trust.
 */
export const EMBEDDED_RELEASE: EmbeddedReleaseMetadata = {
  version: RELEASE_VERSION,
  tag: RELEASE_TAG,
  workflowCommitSha: EMBEDDED_WORKFLOW_COMMIT_SHA,
  bundleCommitSha: EMBEDDED_BUNDLE_COMMIT_SHA,
  releasedAt: EMBEDDED_RELEASED_AT,
  defaultWorkflowRef: EMBEDDED_WORKFLOW_COMMIT_SHA ?? RELEASE_TAG,
  releaseUrl: `https://github.com/${CANONICAL_REPO}/releases/tag/${RELEASE_TAG}`,
  workflowUsesPrefix: OFFICIAL_WORKFLOW_USES_PREFIX,
  collectorRelease: EMBEDDED_COLLECTOR_RELEASE,
};

export {
  RELEASE_VERSION,
  RELEASE_TAG,
  EMBEDDED_WORKFLOW_COMMIT_SHA,
  EMBEDDED_BUNDLE_COMMIT_SHA,
  EMBEDDED_RELEASED_AT,
  EMBEDDED_COLLECTOR_RELEASE as collectorRelease,
};

/**
 * Return the CLI's independent algorithm policy, merging the embedded `collectorRelease`
 * (when injected by `release.yml`) into `basePolicy` so Day-1 `verify` trusts its own
 * `C_release` SHA without circular dependency on `C_policy` (IMPLEMENTATION_PLAN §2.5).
 *
 * Existing entries in `basePolicy` with the same `commitSha` or `version` always win so
 * future deprecations/revocations are never overridden.
 */
export function getCliAlgorithmPolicy(
  basePolicy: AlgorithmPolicy = DEFAULT_ALGORITHM_POLICY,
  embeddedRelease: CollectorReleaseEntry | null = EMBEDDED_RELEASE.collectorRelease,
): AlgorithmPolicy {
  if (embeddedRelease === null) {
    return basePolicy;
  }

  const normalizedOfficialPrefix = normalizeWorkflowRef(OFFICIAL_WORKFLOW_REF_PREFIX);
  let matchedGroup = false;

  const trustedCollectors = basePolicy.trustedCollectors.map((group) => {
    if (normalizeWorkflowRef(group.workflowRefPrefix) !== normalizedOfficialPrefix) {
      return group;
    }
    matchedGroup = true;
    const alreadyPresent = group.releases.some(
      (entry) =>
        entry.commitSha === embeddedRelease.commitSha || entry.version === embeddedRelease.version,
    );
    if (alreadyPresent) {
      return group;
    }
    return {
      ...group,
      releases: [...group.releases, embeddedRelease],
    };
  });

  if (!matchedGroup) {
    trustedCollectors.push({
      workflowRefPrefix: OFFICIAL_WORKFLOW_REF_PREFIX,
      releases: [embeddedRelease],
    });
  }

  return {
    ...basePolicy,
    trustedCollectors,
  };
}
