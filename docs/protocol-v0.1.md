# GitReceipt Open Protocol Specification (`v0.1-lite`)

> **Protocol Version:** `0.1` (`v0.1-lite` active profile; `v0.2` / P2 slots reserved)
> **Status:** Normative Implementation Specification (Stage 1 P0 + Stage 2 P1)
> **Canonical Repository:** `https://github.com/gitreceipt/gitreceipt`
> **Official Website & Browser Verifier:** `https://gitreceipt.org/`
> **Schema Namespace:** `https://gitreceipt.org/*` (canonical from `v0.2.2+`; frozen non-dereferenceable legacy `https://gitreceipt.dev/*` URIs emitted by `v0.1.0`–`v0.2.1` remain permanently accepted by verifiers — `gitreceipt.dev` is NOT an official website)

This document is the standalone, authoritative protocol specification for third-party implementers of **GitReceipt** (`v0.1-lite`), a decentralized, zero-PAT, offline-verifiable GitHub external pull-request attestation and profile-ledger protocol.

The key words **MUST**, **MUST NOT**, **REQUIRED**, **SHALL**, **SHALL NOT**, **SHOULD**, **SHOULD NOT**, **RECOMMENDED**, **MAY**, and **OPTIONAL** in this document are to be interpreted as described in RFC 2119.

---

## 1. Scope & Profile Architecture

GitReceipt `v0.1` defines an extensible evidence format with two release profiles:

| Profile / Stage | Included Capabilities | Status |
|---|---|---|
| **P0 (`p0-collected`)** | External `MERGED` PR collection via GitHub GraphQL/REST, triple-hash diff digests, orphan branch `gitreceipt-data`, pure static light/dark SVG cards, `stats-only.json`, deterministic upstream probing, 30-day heartbeat, failure non-overwrite, `init` & `doctor` CLI | Active (`v0.1-lite`) |
| **P1 (`p1-attested`)** | Per-record in-toto v1 Statements, RFC 6962 `recordsMerkleRoot` (`leaves.json`), single Sigstore signature per sync over `ledger/head.json`, P0→P1 API re-verification admission control, incremental verify-before-inherit + pending tombstone partitioning, downloadable `ledger/snapshot-bundle.json`, offline CLI (`verify`, `export`, `archive`, `retract`), reproducible `release.yml` | Active (`v0.1-lite`) |
| **P2 (`v0.2`)** | OpenTimestamps Bitcoin anchoring (`temporalAnchors`, `proofs/`), zero-backend browser WebCrypto verifier (`apps/verifier`), GitHub `web-flow` GPG origin receipts (`githubWebFlowReceipt`), per-record Sigstore bundles, post-quantum `extraSignatures`, time-aware algorithm sunset & collector revocation | Frozen (forward-compat slots reserved) |

All schemas and primitives in `v0.1-lite` preserve lossless forward compatibility with P2 (`v0.2`) without invalidating existing `leafDigest` values or signed Ledger Heads.

---

## 2. Core Invariants & Frozen Permanent Identifiers

### 2.1 Hard Invariants

Every conforming implementation MUST uphold these six invariants:

1. **Zero External Accounts & Zero PATs:** Automated collection MUST rely exclusively on the repository's default `GITHUB_TOKEN` and GitHub Actions OIDC (`id-token: write`). Implementations MUST NOT require Personal Access Tokens, third-party accounts, repository Secrets, or `actions: write`.
2. **Zero Default-Branch Pollution:** All ledgers, records, tombstones, snapshots, and static SVG cards MUST be committed exclusively to the orphan branch `gitreceipt-data`, which MUST share zero common Git ancestor with the repository's default branch (`main` / `master`).
3. **Zero Backend & Independent Offline Verification:** No centralized storage or verification server is required. Verifiers MUST validate snapshots and single-record exports completely offline using their own independent Sigstore Trusted Root and collector/algorithm policy—NEVER trusting policy or trust-root material embedded inside untrusted evidence.
4. **Protocol Neutrality:** The attestation layer records objective, verifiable facts (immutable IDs, timestamps, repository metadata, PR state, content digests, `isExternal`, `isFork`, `mergedBy`, `authorAssociation`). Collectors MUST NOT score code quality or drop records based on star counts, forks, or blocklists. Display filters apply strictly to rendering and MUST be disclosed whenever `shownCount < activeTotal`.
5. **Post-Quantum Crypto-Agility:** All digests and signatures declare explicit algorithm identifiers, diff subjects use heterogeneous multi-hashing (`sha256`, `sha384`, `sha3_256`), and envelopes reserve `extraSignatures` and `temporalAnchors` slots for hybrid post-quantum signatures and hash-based temporal anchoring.
6. **Atomic Non-Overwrite:** Any partial API failure, signing failure, rendering failure, or pre-push self-verification failure MUST abort with a non-zero exit status and leave the previous valid `gitreceipt-data` branch commit untouched.

### 2.2 Frozen Permanent Identifiers

Once the first signed P1 release is published, the following identifiers are permanently frozen (renaming later requires adding an additional `workflowRefPrefix` entry in `algorithm-policy.json` while retaining historical prefixes):

| Identifier | Frozen Value |
|---|---|
| Brand / CLI Binary | `GitReceipt` / `gitreceipt` |
| Canonical Repository | `gitreceipt/gitreceipt` |
| Official Reusable Workflow `uses:` Prefix | `gitreceipt/gitreceipt/.github/workflows/sync.yml@` |
| Official Fulcio Build Signer URI Prefix (OID `.9`) | `https://github.com/gitreceipt/gitreceipt/.github/workflows/sync.yml@` |
| Runner Action Runtime | `node24` (GitHub Actions removed `node20` on 2026-09-23) |
| Orphan Data Branch | `gitreceipt-data` |
| Caller Workflow Path | `.github/workflows/gitreceipt.yml` |
| README Injection Markers | `<!-- GITRECEIPT:START -->` and `<!-- GITRECEIPT:END -->` |
| Hardcoded GitHub API Origin | `https://api.github.com` |
| GitHub Actions OIDC Issuer (OID `.8`) | `https://token.actions.githubusercontent.com` |
| Git Author / Committer | `github-actions[bot] <41898282+github-actions[bot]@users.noreply.github.com>` |
| In-toto Statement Type | `https://in-toto.io/Statement/v1` |
| PR Subject Name Format | `github:pr:<prNodeId>` |
| Ledger Head Subject Name Format | `gitreceipt:ledger:<userId>` |

#### Schema URIs (`https://gitreceipt.dev/*`)

| Artifact / Predicate | Schema / Predicate Type URI |
|---|---|
| Record & Ledger Head Envelope | `https://gitreceipt.dev/envelope/v0.1` |
| Ledger Manifest | `https://gitreceipt.dev/manifest/v0.1` |
| Canonical Leaves List | `https://gitreceipt.dev/leaves/v0.1` |
| Record Tombstone | `https://gitreceipt.dev/tombstone/v0.1` |
| Unsigned Stats-Only Ledger | `https://gitreceipt.dev/stats-only/v0.1` |
| Unsigned Retained-Unverified Ledger | `https://gitreceipt.dev/retained-unverified/v0.1` |
| Offline Snapshot Bundle | `https://gitreceipt.dev/snapshot-bundle/v0.1` |
| Single-Record Export Bundle | `https://gitreceipt.dev/single-record-export/v0.1` |
| Algorithm & Collector Policy | `https://gitreceipt.dev/policy/v0.1` |
| In-toto GitHub PR Predicate | `https://gitreceipt.dev/schemas/github-pr/v0.1` |
| In-toto Ledger Head Predicate | `https://gitreceipt.dev/schemas/ledger-head/v0.1` |

---

## 3. Trust Assumptions & Non-Goals

> **Normative Section (RFC Addendum II §6 & Addendum IV §2):** All verifiers, documentation, and user interfaces MUST represent the exact scope of claims below without overstatement.

### 3.1 What GitReceipt Proves

When a `v0.1-lite` verification succeeds (`overallGrade: "partial"`), cryptography establishes strictly that:

1. **Authenticated Collector Observation:** At `capturedAt` (bounded within ±30 minutes of Sigstore `trustedTime`), an audited, allowlisted official GitReceipt Reusable Workflow (`gitreceipt/gitreceipt/.github/workflows/sync.yml@<sha>`) executing on a `github-hosted` runner observed the exact facts recorded in each PR `predicate` from `https://api.github.com` for the immutable GitHub account `repository_owner_id === contributor.userId`.
2. **Signed Snapshot Integrity:** The collector signed the `ledger/head.json` in-toto Statement via Sigstore (Fulcio short-lived X.509 certificate + Rekor transparency log inclusion and/or RFC 3161 TSA). Every verified PR `statement` is cryptographically bound via RFC 6962 `recordsMerkleRoot`, alongside canonical SHA-256 bindings to `manifest.json`, `index.json`, and applied `tombstones/*.json`.
3. **Immutable Diff Fingerprinting:** For records with `diffStatus === "hashed"`, any locally supplied `.diff` file whose `sha256`, `sha384`, and `sha3_256` match `subject[0].digest` is byte-for-byte identical to the diff served by `api.github.com` at `capturedAt`.
4. ***(P2 / v0.2 forward-compat)*** When a confirmed OpenTimestamps Bitcoin anchor is present, the complete signed bundle existed strictly prior to `bitcoinBlockTime`.

### 3.2 What GitReceipt Does NOT Prove

GitReceipt explicitly does **NOT** prove any of the following:

- **GitHub API Truthfulness:** GitHub (`https://api.github.com`) is the upstream source of facts. If GitHub itself serves incorrect or fabricated API responses, the collector faithfully attests what GitHub returned. *(P2 `web-flow` GPG receipts provide partial independent corroboration for web-merged commits only.)*
- **Code Quality, Impact, or Authorship Effort:** Protocol neutrality forbids quality scoring, star-threshold rejection, or spam filtering at the proof layer. Judging technical merit belongs entirely to the reviewer.
- **Human Identity Uniqueness:** GitReceipt binds records solely to an immutable numeric GitHub `userId` (`accountType === "User"`). It does NOT prove real-world legal identity, sole operator custody of an account, or absence of multiple accounts.
- **Ledger Completeness or Freshness Across Time:** A repository owner can stop running the workflow, delete or rewrite the `gitreceipt-data` branch, omit future PRs, or retract records via tombstones. A Ledger Head proves only the set of records present in that specific snapshot. `--pin-head` detects shrinkage only relative to an earlier pinned Head. Static SVG cards display `Synced YYYY-MM-DD` (or `Backfilling X/Y`) and NEVER self-expire; 45-day staleness is evaluated solely by dynamic tools (`gitreceipt doctor`, `gitreceipt verify`), and `raw.githubusercontent.com` / GitHub camo apply minute-level caching.
- **Historical Merge Time of Backfilled PRs:** Records captured during initial backfill carry `captureMode: "backfill"` and emit warning `BACKFILLED_RECORD`. Sigstore `trustedTime` (and P2 `bitcoinBlockTime`) proves only when the attestation was created or anchored—NOT when the PR was historically merged.
- **Independent Off-GitHub Backup:** By default, `gitreceipt-data` resides inside the contributor's own GitHub repository—the **same failure domain** as their GitHub account. Providing a downloadable `ledger/snapshot-bundle.json` MUST NOT be described as "backed up"; users MUST save offline copies outside GitHub to survive account suspension or repository deletion.

### 3.3 Mandatory Offline Verification Claim Scope

Every `VerificationReport` and `SnapshotVerificationReport` MUST set `claimScope: "snapshot_membership"`. Human-readable output MUST convey strictly:

> *"This record belongs to the specified signed snapshot."*

Verifiers MUST NOT claim that an offline snapshot represents the contributor's latest state or exhaustive lifetime contributions.

---

## 4. Canonicalization, Hashing & Merkle Tree Primitives

### 4.1 JSON Canonicalization (RFC 8785 JCS)

Every JSON value entering a hash computation, Merkle leaf encoding, or signature verification MUST be serialized strictly according to **RFC 8785 (JSON Canonicalization Scheme, JCS)** and encoded as UTF-8 bytes without BOM:

- **Object Keys:** Sorted strictly in ascending **UTF-16 code-unit order** (`a < b ? -1 : a > b ? 1 : 0`). Locale-sensitive comparators (`localeCompare`) are FORBIDDEN.
- **Numbers:** ES2015+ IEEE-754 serialization (`-0` MUST serialize as `"0"`). `NaN`, `Infinity`, and `-Infinity` are FORBIDDEN.
- **Strings:** Escaped strictly per RFC 8785 §3.2.2.2 (control characters U+0000..U+001F, `\"`, `\\`).
- **Whitespace:** No insignificant whitespace between tokens.
- **Undefined:** Object properties with `undefined` are omitted; `undefined` elements in arrays or top-level `undefined` MUST throw a canonicalization error.

### 4.2 Heterogeneous Multi-Hash & In-toto v1 `subject.digest`

All digest strings MUST be lowercase hexadecimal (`^[0-9a-f]+$`).

For each `MERGED` external PR, the collector fetches raw diff bytes via GitHub REST API:

```http
GET https://api.github.com/repos/{owner}/{repo}/pulls/{number}
Accept: application/vnd.github.diff
```

(Verified byte-identical to web `.diff`.) HTTP status handling:
- `200 OK`: compute heterogeneous triple hash over raw response bytes (`diffStatus: "hashed"`):
  - `sha256` (64 lowercase hex chars — ecosystem compatibility)
  - `sha384` (96 lowercase hex chars — 192-bit quantum collision resistance)
  - `sha3_256` (64 lowercase hex chars — Keccak sponge diversity isolating SHA-2 family risks)
- `406 Not Acceptable` (GitHub diff size/file/line limit exceeded, e.g., >300 files / >20,000 lines / >1 MB): non-fatal; set `diffStatus: "too_large"`, `diffSizeBytes: null`.
- `404` / `410` / `451`: non-fatal; set `diffStatus: "unavailable"`, `diffSizeBytes: null`.
- `429` / `5xx`: retry with exponential backoff; if exhausted, abort the entire run without publishing partial data.

Because **in-toto Statement v1** mandates a non-empty `subject[].digest` map:
- **PR Statement (`diffStatus === "hashed"`):** `subject[0].digest = { sha256, sha384, sha3_256 }`.
- **PR Statement (`diffStatus === "too_large" | "unavailable"`):** MUST fall back to standard in-toto algorithm key `{ gitCommit: mergeCommitSha ?? headCommitSha }` (40-char SHA-1 or 64-char SHA-256 lowercase hex).
- **Auxiliary Diff Stability Fingerprints:** `predicate.pullRequest.gitObjects` records `{ mergeCommitTreeSha, mergeCommitParentShas, patchId? }` for cross-referencing if GitHub's `.diff` output formatting changes over time; SHA-1 Git object IDs are NOT relied on for cryptographic security.
- **Ledger Head Statement:** `subject = [{ name: "gitreceipt:ledger:<userId>", digest: { sha256: "<recordsMerkleRoot>" } }]`.

### 4.3 RFC 6962 §2.1 Merkle Tree & Leaf Encoding

1. **Statement Leaf Digest:**
   ```text
   leafDigest = lowercase_hex(SHA-256(UTF8(JCS(statement))))
   ```
2. **Merkle Leaf Input (`d`):**
   ```text
   d = UTF8(JCS({ "leafDigest": leafDigest, "recordId": recordId }))
   ```
   Under RFC 8785 key sorting, `"leafDigest"` precedes `"recordId"`. Binding `recordId` prevents cross-record substitution, and hashing `statement` (rather than the outer envelope) guarantees that attaching per-record `bundle` or `extraSignatures` in P2 does NOT alter `leafDigest`.
3. **Canonical Ordering:** Leaves MUST be sorted by `recordId` in strictly ascending ASCII / UTF-16 code-unit order (`a < b ? -1 : a > b ? 1 : 0`). Duplicate `recordId` entries MUST be rejected.
4. **Merkle Tree Hash (`MTH`, RFC 6962 §2.1):**
   - Empty tree (`n = 0`):
     ```text
     MTH([]) = SHA-256("") = e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
     ```
   - Single leaf (`n = 1`):
     ```text
     MTH([d]) = SHA-256(0x00 || d)
     ```
   - Multiple leaves (`n >= 2`), where `k` is the largest power of two strictly less than `n` (`k < n <= 2k`, **never** duplicating odd leaves):
     ```text
     MTH(D[0:n]) = SHA-256(0x01 || MTH(D[0:k]) || MTH(D[k:n]))
     ```
5. **Audit Path (`PATH(m, D[n])`, RFC 6962 §2.1.1):**
   - Ordered bottom-up as an array of 64-char lowercase hex 32-byte sibling node hashes (`merklePath`).
   - Verification MUST validate `0 <= leafIndex < treeSize`, reject malformed hex lengths, consume every sibling in `merklePath` with exact left/right placement determined by `k = largestPowerOfTwoLessThan(size)`, and assert `computedRoot === expectedRoot`.

### 4.4 Ledger Head Proof-Domain Bindings & Chaining

Given canonically sorted tombstones `sortedTombstones = sortByCodeUnit(tombstones, t => t.recordId)` (rejecting duplicates):

- `recordsMerkleRoot = lowercase_hex(MTH(encodedSortedLeaves))`
- `manifestSha256 = lowercase_hex(SHA-256(UTF8(JCS(manifest))))`
- `indexSha256 = lowercase_hex(SHA-256(UTF8(JCS(index))))`
- `tombstonesSha256 = lowercase_hex(SHA-256(UTF8(JCS(sortedTombstones))))`
- `prevHeadDigest = prevHead === null ? null : lowercase_hex(SHA-256(UTF8(JCS(prevHead.bundle))))`
- SVG `<desc>` head digest prefix: first 8 Unicode code points of `lowercase_hex(SHA-256(UTF8(JCS(head.bundle))))`.

---

## 5. Orphan Branch Layout: Signed Proof Domain vs Unsigned Auxiliary Domain

All generated files live exclusively on the orphan branch `gitreceipt-data`:

```text
gitreceipt-data (orphan branch — zero common ancestor with main/master)
├── cards/                              # Unsigned static SVG visual layer
│   ├── summary-light.svg
│   └── summary-dark.svg
└── ledger/
    ├── [SIGNED PROOF DOMAIN — covered by ledger/head.json]
    │   ├── head.json                   # P1: Sigstore-signed Ledger Head envelope
    │   ├── manifest.json               # MERGED/attested metadata, syncState, stats, displayFilters
    │   ├── index.json                  # Flat proof index (MERGED external PRs ONLY)
    │   ├── leaves.json                 # P1: Canonical sorted [{ recordId, leafDigest }]
    │   ├── records/<node_id>.json      # Per-PR envelope (statement + latestObservation)
    │   ├── tombstones/<node_id>.json   # P1: Retracted record tombstones
    │   └── snapshot-bundle.json        # P1: Downloadable offline snapshot of signed proof domain
    │
    └── [UNSIGNED AUXILIARY DOMAIN — excluded from head.json & Merkle tree]
        ├── stats-only.json             # External OPEN/CLOSED PRs & derived merge-rate/time stats
        └── retained-unverified.json    # P0->P1 unverified records (upstream inaccessible at migration)
```

> **Domain Isolation Rule:** Changes to `stats-only.json`, `retained-unverified.json`, or `cards/*.svg` MUST NOT invalidate `ledger/head.json`, MUST NOT enter `recordsMerkleRoot`, `manifest.json`, `index.json`, or `snapshot-bundle.json`, and MUST NOT force unnecessary re-signing of the Ledger Head.

### 5.1 Signed Proof Domain Schemas

#### `ledger/records/<node_id>.json` (`RecordEnvelopeV01`)

```json
{
  "schema": "https://gitreceipt.dev/envelope/v0.1",
  "recordId": "PR_kwDOExample123",
  "revision": 1,
  "canonicalization": "rfc8785",
  "statement": {
    "_type": "https://in-toto.io/Statement/v1",
    "subject": [
      {
        "name": "github:pr:PR_kwDOExample123",
        "digest": {
          "sha256": "<64-hex>",
          "sha384": "<96-hex>",
          "sha3_256": "<64-hex>"
        }
      }
    ],
    "predicateType": "https://gitreceipt.dev/schemas/github-pr/v0.1",
    "predicate": {
      "capturedAt": "2026-12-18T02:00:00Z",
      "captureMode": "incremental",
      "collector": {
        "workflowRef": "https://github.com/gitreceipt/gitreceipt/.github/workflows/sync.yml@<40-hex>",
        "workflowSha": "<40-hex-or-null-in-p0>",
        "apiOrigin": "https://api.github.com"
      },
      "contributor": {
        "platform": "github",
        "userId": 12345678,
        "loginAtCapture": "alice",
        "accountType": "User"
      },
      "repository": {
        "repoId": 87654321,
        "nodeId": "R_kgDOExample",
        "fullNameAtCapture": "org/awesome-repo",
        "ownerId": 55667788,
        "ownerType": "Organization",
        "isExternal": true,
        "isFork": false,
        "createdAt": "2021-04-01T00:00:00Z",
        "starsAtCapture": 14200,
        "primaryLanguage": "TypeScript",
        "licenseSpdx": "MIT"
      },
      "pullRequest": {
        "nodeId": "PR_kwDOExample123",
        "number": 402,
        "title": "fix: resolve worker pool leak on timeout",
        "state": "MERGED",
        "createdAt": "2026-11-02T10:15:00Z",
        "mergedAt": "2026-11-05T14:22:00Z",
        "closedAt": "2026-11-05T14:22:00Z",
        "baseRefName": "main",
        "headCommitSha": "<40-hex>",
        "mergeCommitSha": "<40-hex-or-null>",
        "gitObjects": {
          "mergeCommitTreeSha": "<40-hex>",
          "mergeCommitParentShas": ["<40-hex>"]
        },
        "mergedBy": { "userId": 99887766, "loginAtCapture": "maintainer" },
        "authorAssociation": "CONTRIBUTOR",
        "additions": 84,
        "deletions": 19,
        "changedFiles": 3,
        "diffStatus": "hashed",
        "diffSizeBytes": 4820,
        "githubWebFlowReceipt": null
      },
      "privateArchive": null
    }
  },
  "bundle": null,
  "extraSignatures": [],
  "temporalAnchors": [],
  "latestObservation": {
    "checkedAt": "2026-12-18T02:00:00Z",
    "upstreamStatus": "alive",
    "upstreamDetail": "ok",
    "goneDetectedAt": null,
    "lastKnownRepoFullName": "org/awesome-repo"
  }
}
```

Normative rules:
- At least one of `statement` or `bundle` MUST be non-null (`bundle` is `null` in `v0.1-lite`). If both are present (P2), the Base64-decoded DSSE payload of `bundle` MUST equal `statement` byte-for-byte after JCS canonicalization.
- `recordId` MUST equal `statement.predicate.pullRequest.nodeId`, and `subject[0].name` MUST equal `github:pr:<recordId>`.
- `mergedBy` (`Actor`: `User | Bot | Mannequin | Organization | EnterpriseUserAccount`, where `userId` may be `null` for deleted accounts or enterprise actors) and `mergeCommitSha` MAY be `null`.
- `latestObservation` sits outside `statement` so periodic upstream probes (`upstreamStatus`: `alive | archived | gone | unknown`; `upstreamDetail`: `ok | archived | private_or_deleted | dmca_blocked | api_error`) update reachability without invalidating `leafDigest`. UI copy for `gone` MUST say "publicly inaccessible" rather than asserting deletion.

#### `ledger/head.json` (`LedgerHeadEnvelopeV01`)

```json
{
  "schema": "https://gitreceipt.dev/envelope/v0.1",
  "canonicalization": "rfc8785",
  "bundle": {
    "mediaType": "application/vnd.dev.sigstore.bundle.v0.3+json",
    "verificationMaterial": {
      "certificate": { "rawBytes": "<Fulcio leaf X.509 DER Base64>" },
      "tlogEntries": [ "...Rekor v1/v2 transparency log entries..." ],
      "timestampVerificationData": { "rfc3161Timestamps": [ "...optional RFC 3161 TSA..." ] }
    },
    "dsseEnvelope": {
      "payloadType": "application/vnd.in-toto+json",
      "payload": "<Base64(UTF8(JCS(LedgerHeadStatement)))>",
      "signatures": [{ "keyid": "", "sig": "<ECDSA-P256 Base64>" }]
    }
  },
  "extraSignatures": [],
  "temporalAnchors": []
}
```

Decoded `LedgerHeadStatement`:

```json
{
  "_type": "https://in-toto.io/Statement/v1",
  "subject": [
    {
      "name": "gitreceipt:ledger:12345678",
      "digest": { "sha256": "<recordsMerkleRoot>" }
    }
  ],
  "predicateType": "https://gitreceipt.dev/schemas/ledger-head/v0.1",
  "predicate": {
    "headSeq": 17,
    "generatedAt": "2026-12-18T02:00:00Z",
    "contributorUserId": 12345678,
    "recordCount": 48,
    "recordsMerkleRoot": "<64-hex>",
    "manifestSha256": "<64-hex>",
    "indexSha256": "<64-hex>",
    "tombstonesSha256": "<64-hex>",
    "prevHeadDigest": "<64-hex-or-null>"
  }
}
```

#### `ledger/manifest.json`, `ledger/index.json`, `ledger/leaves.json`, `ledger/tombstones/<node_id>.json`

- **`manifest.json`** (`https://gitreceipt.dev/manifest/v0.1`): Contains `generatedAt`, `attestationMode` (`"p0-collected" | "p1-attested"`), `contributor` (`{ userId, login }`), `syncState` (`backfillCompleted`, `backfillCursorYear`, `backfillProgress: { discovered, processed }`, `lastIncrementalCursor`, `lastHeartbeatAt`, `lastProbeAt`), `stats` (`totalExternalMergedPRs`, `attestedMergedPRs`, `retainedUnverifiedCount`, `uniqueExternalRepos`, `anchoredRecords`, `pendingAnchorRecords`, `upstreamAliveRepos`, `upstreamArchivedRepos`, `upstreamGoneRepos`, `latestConfirmedBitcoinBlock`), `displayFilters` (`theme`, `minStars`, `topRepos`, `excludeSelfMerged`, `blacklistedRepoIds`, `showStats`, `shownCount`, `collectedCount`, `attestedCount`), and `policyVersion`. MUST NOT contain `OPEN`/`CLOSED` stats.
- **`index.json`** (`ProofIndexV01`): JSON array of `MERGED` external PR entries (`recordId`, `repoFullName`, `repoId`, `repoCreatedAt`, `isFork`, `starsAtCapture`, `primaryLanguage`, `prNumber`, `title`, `state: "MERGED"`, `createdAt`, `mergedAt`, `additions`, `deletions`, `authorAssociation`, `selfMerged`, `attested`, `anchorStatus`, `bitcoinBlockHeight`, `hasWebFlowReceipt`, `upstreamStatus`, `upstreamDetail`, `recordPath`). Single file in `v0.1-lite` so `indexSha256` has unambiguous canonical semantics.
- **`leaves.json`** (`https://gitreceipt.dev/leaves/v0.1`): `{ schema, hashAlgorithm: "sha256", leaves: [{ recordId, leafDigest }] }` sorted by `recordId`. Convenience index ONLY—verifiers MUST recompute `leafDigest` from each `record.statement`.
- **`tombstones/<node_id>.json`** (`https://gitreceipt.dev/tombstone/v0.1`): `{ schema, recordId, retractedAt, reason: "user_request" | "privacy" | "upstream_takedown", previousLeafDigest }`.

#### `ledger/snapshot-bundle.json` (`SnapshotBundleV01`) & Single-Record Export (`SingleRecordExportV01`)

- **`ledger/snapshot-bundle.json`** (`https://gitreceipt.dev/snapshot-bundle/v0.1`, `format: "snapshot"`): Deterministic plain-text JSON (Git delta-friendly, zero binary bloat, offline-verifiable without decompression) containing `{ schema, format: "snapshot", generatedAt, head, manifest, index, leaves, tombstones, records }`. MUST contain ONLY the signed proof domain and MUST NEVER embed Sigstore Trusted Roots or `algorithm-policy.json`.
- **Single-Record Export** (`https://gitreceipt.dev/single-record-export/v0.1`, `format: "single-record"`): Generated on demand by `gitreceipt export <recordId>` with `{ schema, format: "single-record", exportedAt, head, record, leafIndex, treeSize, merklePath }`. Per-record `merklePath` is computed at export time rather than stored inside `records/*.json` so adding new PRs never rewrites historical record files.

### 5.2 Unsigned Auxiliary Domain

- **`ledger/stats-only.json`** (`https://gitreceipt.dev/stats-only/v0.1`): Stores external `OPEN`/`CLOSED` PR metadata (`attested: false`, `recordPath: null`) and `summary` (`openCount`, `closedUnmergedCount`, `mergedCountAtGeneration`, `mergeRate = MERGED / (MERGED + CLOSED)` excluding `OPEN`, `medianMergeTimeHours`). Only rendered when `show_stats: true` and MUST carry an explicit unsigned-data label.
- **`ledger/retained-unverified.json`** (`https://gitreceipt.dev/retained-unverified/v0.1`): Holds P0 records that could not be re-verified via GitHub API during P0→P1 migration (`reason: "upstream_inaccessible" | "author_mismatch" | "not_public_external_merged"`). Never counted in `attestedMergedPRs` or `recordsMerkleRoot`.

---

## 6. Sigstore Signing, OIDC Fulcio V2 Verification & Collector Policy

### 6.1 Sigstore Bundle v0.3 & Trusted Time

- **Bundle Format:** `mediaType` MUST be `application/vnd.dev.sigstore.bundle.v0.3+json` with a single leaf X.509 certificate in `verificationMaterial.certificate.rawBytes` (NOT legacy `x509CertificateChain`) and DSSE `payloadType: "application/vnd.in-toto+json"`.
- **Collector Signing:** Collectors MUST obtain Fulcio, Rekor, and TSA endpoints dynamically via Sigstore TUF `signing_config.v0.2.json` (`bundleBuilderFromSigningConfig`) and SHOULD set `timeout: 20000` (working around `@sigstore/sign@5.1.3`'s 5-second default Rekor v2 timeout cap). Regardless of PR count, each sync run performs **at most 1 Sigstore signature** (over `ledger/head.json`).
- **Trusted Time (`TrustedTimeSource`):**
  - `'rekor-v1-integrated-time'`: Rekor v1 `integratedTime` backed by a verified transparency log inclusion proof and checkpoint signed by a log key in the verifier's Trusted Root.
  - `'rfc3161-tsa'`: Verified RFC 3161 timestamp token in `verificationMaterial.timestampVerificationData.rfc3161Timestamps` signed by a TSA certificate chain in the verifier's Trusted Root (required for Rekor v2 entries, which omit `integratedTime` and SET).
  - If neither verified trusted time source exists, verification MUST fail (`cryptographicSignature.status = 'fail'`).
- **Independent Trust Root Invariant:** Verifiers MUST supply Sigstore Trusted Root and `algorithm-policy.json` solely from their own trusted installation/configuration.

### 6.2 Fulcio V2 OIDC 5-Claim Verification Checklist

After cryptographically verifying the Sigstore Bundle (Fulcio CA chain, ECDSA-P256 DSSE signature, and Rekor/TSA trusted time), verifiers MUST parse the verified Fulcio leaf certificate's X.509 V2 extensions (`1.3.6.1.4.1.57264.1.*`) and enforce ALL FIVE checks:

| # | Claim | Fulcio V2 OID | Required Condition |
|---|---|---|---|
| 1 | **OIDC Issuer** | `1.3.6.1.4.1.57264.1.8` | Strictly equals `https://token.actions.githubusercontent.com` |
| 2 | **Build Signer URI** (`job_workflow_ref`) | `1.3.6.1.4.1.57264.1.9` | Normalized with `https://github.com/` prefix; MUST start with an allowlisted `trustedCollectors[].workflowRefPrefix` (Note: Fulcio V2 OID `.9` includes `https://github.com/`, e.g. `https://github.com/gitreceipt/gitreceipt/.github/workflows/sync.yml@<ref>`) |
| 3 | **Build Signer Digest** (`job_workflow_sha`) | `1.3.6.1.4.1.57264.1.10` | 40-char lowercase hex commit SHA matching an allowed collector release in `algorithm-policy.json` (or Day-2 self-trust rule in §6.3). Verifiers MUST check `job_workflow_ref`/`job_workflow_sha`, NEVER the caller's `workflow_ref`/`workflow_sha` |
| 4 | **Runner Environment** | `1.3.6.1.4.1.57264.1.11` | Strictly equals `github-hosted` (`self-hosted` MUST be rejected) |
| 5 | **Source Repository Owner ID** | `1.3.6.1.4.1.57264.1.17` | Strictly equals `String(head.predicate.contributorUserId)` AND every record's `String(record.statement.predicate.contributor.userId)` |
| + | **Time Consistency Window** | Cert `[notBefore, notAfter]` & `trustedTime` | Leaf cert validity window MUST contain `trustedTime`, AND `|trustedTime - head.predicate.generatedAt| <= 1800` seconds (30 minutes) |

Failure of any claim MUST fail `collectorIntegrity` or `cryptographicSignature` and yield `overallGrade: "invalid"`.

### 6.3 Collector Policy (`algorithm-policy.json`) & Day-2 Self-Trust

```json
{
  "policyVersion": "2026.12",
  "signatures": {
    "ecdsa-p256-sha256": {
      "status": "active",
      "sunsetBitcoinHeight": null,
      "replacement": ["ml-dsa-65", "slh-dsa-sha2-128s"]
    },
    "rsa-2048-pgp": { "status": "active", "sunsetBitcoinHeight": null },
    "rsa-4096-pgp": { "status": "active", "sunsetBitcoinHeight": null },
    "ml-dsa-65": { "status": "reserved" },
    "slh-dsa-sha2-128s": { "status": "reserved" }
  },
  "trustedCollectors": [
    {
      "workflowRefPrefix": "https://github.com/gitreceipt/gitreceipt/.github/workflows/sync.yml@",
      "releases": [
        {
          "version": "v0.1.0",
          "commitSha": "<40-hex C_release SHA>",
          "bundleCommitSha": "<40-hex C_bundle SHA>",
          "status": "active",
          "untrustedFromBitcoinHeight": null
        }
      ]
    }
  ]
}
```

**Collector Evaluation Rules (`v0.1-lite`):**
- Prefix not matched → `fail` (`untrusted_workflow_ref`).
- `status === "active"` → `pass`.
- `status === "deprecated"` → `pass` + warning `COLLECTOR_DEPRECATED:<version>`.
- `status === "revoked"` → **ALWAYS `fail`** (`revoked_collector`, warning `COLLECTOR_REVOKED:<version>`) in `v0.1-lite` because no confirmed Bitcoin temporal anchor exists. *(In P2, if a confirmed anchor satisfies `bitcoinBlockHeight < untrustedFromBitcoinHeight`, passes with warning `COLLECTOR_REVOKED_BUT_ANCHORED_EARLIER`.)*
- Prefix matched but `commitSha` absent from `releases` → `fail` (`unknown_collector`, warning suggesting verifier upgrade), **except** under the Day-2 Collector Self-Trust Rule below.

**Day-2 Collector Self-Trust Rule (Zero-Circularity Release Closure):**
Because the runner bundle commit `C_bundle` is built before the release tag commit `C_release` exists, `vX.Y.Z`'s bundled `algorithm-policy.json` cannot yet contain `C_release`'s SHA (which is archived in `C_policy` for subsequent releases). During incremental verification of a prior `ledger/head.json`, the collector MAY trust an unlisted `job_workflow_sha` IF AND ONLY IF:
1. It strictly equals the `job_workflow_sha` verified inside the current run's freshly minted GitHub Actions OIDC token; AND
2. The current OIDC `job_workflow_ref` (normalized with `https://github.com/`) matches an allowlisted `workflowRefPrefix`; AND
3. That SHA is NOT marked `revoked` in policy.

If a collector release is later revoked, the patched release has a new `C_release` SHA and marks the compromised SHA `revoked` in policy, immediately rejecting prior heads signed by the compromised version. Meanwhile, `release.yml` injects `C_release` and `C_bundle` into the published npm CLI (`packages/cli/src/embedded-release.ts`) at publish time so Day-1 `gitreceipt init` and Day-1 `gitreceipt verify` trust `vX.Y.Z` immediately.

---

## 7. Ledger Lifecycle: Admission Control, Incremental Verification & Retraction

### 7.1 Target Locking, Inputs & Upstream Probing

- **Identity Locking:** Collectors MUST NOT accept a user-supplied GitHub username. The target contributor MUST be resolved strictly from `github.repository_owner_id`, asserting `accountType === "User"`. `isExternal = (repo.ownerId !== contributor.userId)`. `isFork` MUST be recorded as an objective fact and MUST NOT filter out PRs at collection time.
- **Workflow Input Whitelist:** `sync.yml` MUST pass all `workflow_call` inputs solely via `env:` variables into the runner (NEVER interpolated in `run:` shell commands) and validate them strictly (`theme: github | swiss | terminal`, `min_stars >= 0`, `top_repos: 1..20`, `exclude_self_merged: boolean`, `exclude_repo_ids: comma-separated positive integers`, `include_stats_only: boolean`, `show_stats: boolean`).
- **Backfill & Rate Limits:** Initial backfill queries `author:<login> is:pr is:merged is:public created:YYYY-MM-DD..YYYY-MM-DD` by year, automatically bisecting any window with `issueCount > 900`. Collectors MUST checkpoint cleanly before a 10-minute soft timeout or low `x-ratelimit-remaining` watermark, resuming without data loss.
- **Deterministic Stateless Upstream Probing:** Sort proof index records by `recordId` ascending in batches of 50; select `batchIndex = Math.floor(Date.now() / 86400000) % totalBatches`. GraphQL `nodes(ids)` returns HTTP 200 with per-slot `null` plus top-level `errors` (`NOT_FOUND` / `FORBIDDEN`); collectors MUST allow per-slot `NOT_FOUND`/`FORBIDDEN` and run a lightweight REST `GET /repos/{owner}/{repo}` to distinguish `404` (`private_or_deleted`), `451` (`dmca_blocked`), `archived`, and transient `5xx` (`api_error`). Unchanged `alive` status MUST NOT rewrite `checkedAt`.

### 7.2 P0 → P1 First-Signing Admission Control (Addendum IV §1)

When `gitreceipt-data` does not yet contain `ledger/head.json`, the collector MUST enter **Migration Admission Mode**:

1. Existing P0 `ledger/records/*.json` files are treated strictly as **location hints** (by `recordId`), NEVER as trusted evidence.
2. Every candidate PR MUST be freshly fetched from `https://api.github.com` and verified for:
   - Author immutable `userId === contributorUserId`
   - Public repository visibility (`!isPrivate`)
   - External ownership (`repo.ownerId !== contributorUserId`)
   - `state === "MERGED"`
3. Only freshly constructed Statements derived from this live API response MAY enter `ledger/records/`, `ledger/leaves.json`, and `recordsMerkleRoot`.
4. P0 records confirmed permanently inaccessible (`404`/private/DMCA—NOT transient `429`/`5xx` errors) or failing the eligibility check with no prior signature MUST be moved to `ledger/retained-unverified.json` and excluded from `attestedMergedPRs` and the Merkle tree.
5. Transient API errors MUST abort without publishing or setting `backfillCompleted = true`.

### 7.3 Incremental Verify-Before-Inherit & Pending Tombstone Partitioning

When `ledger/head.json` already exists on `gitreceipt-data`, the collector MUST execute full offline verification before inheriting any record:

1. **Verify Prior Head:** Run full Sigstore + 5-claim OIDC + collector policy verification (with Day-2 self-trust) on `prevHead` (`ledger/head.json`).
2. **Partition Disk Tombstones:** Using `prevLeaves` from `ledger/leaves.json`, partition all `ledger/tombstones/*.json` (canonically sorted by `recordId`, rejecting duplicates) into two disjoint sets:
   - **Applied Tombstones** (`recordId ∉ prevLeaves`): already excluded in `prevHead`; MUST satisfy `computeTombstonesSha256(appliedTombstones) === prevHead.predicate.tombstonesSha256`.
   - **Pending Tombstones** (`recordId ∈ prevLeaves`): newly written locally by `gitreceipt retract <recordId> --reason=<user_request|privacy|upstream_takedown>`, which deletes ONLY `ledger/records/<id>.json` and writes `ledger/tombstones/<id>.json` (with `previousLeafDigest`), without modifying `head.json`, `leaves.json`, `index.json`, or `manifest.json`.
3. **Recompute Full Merkle Tree from Disk Statements:** For every remaining `ledger/records/*.json`, recompute `leafDigest = sha256(JCS(statement))` directly from the record's `statement` (NEVER blindly trust `leaves.json`). Combine these recomputed leaves with `{ recordId, leafDigest: previousLeafDigest }` from `pendingTombstones`, sort by `recordId`, compute `recordsMerkleRoot`, and assert strict equality with `prevHead.predicate.recordsMerkleRoot`.
4. **Verify Bindings:** Assert `computeManifestSha256(prevManifest) === prevHead.predicate.manifestSha256` and `computeProofIndexSha256(prevIndex) === prevHead.predicate.indexSha256`, and verify `prevLeaves` matches the exact combined leaf set.
5. **Fail Closed:** Any missing record without a matching pending tombstone, any tampered `statement`, `leaves.json`, `index.json`, `manifest.json`, or `tombstones`, or any invalid signature MUST immediately abort publication—NEVER "repair" a broken ledger by re-signing the branch.
6. **Inherit & Advance:** On success, inherit surviving verified leaves verbatim, permanently exclude all applied and pending tombstoned `recordId`s (collectors MUST NEVER re-collect a tombstoned `recordId`), merge newly API-observed external `MERGED` PRs, sign one new Ledger Head (`headSeq = prevHeadSeq + 1`, `prevHeadDigest = sha256(JCS(prevHead.bundle))`), generate `ledger/snapshot-bundle.json`, re-render `cards/*.svg`, run full self-verification on the staged output, and commit atomically to `gitreceipt-data`.

> **History Erasure Note:** Retracting a record removes it from future signed snapshots and records a tombstone, but previous Git commits on `gitreceipt-data` retain old snapshots; complete erasure requires rewriting the orphan branch history.

### 7.4 Heartbeat & Freshness

- If no substantive change occurred and `< 30` days have elapsed since `syncState.lastHeartbeatAt`, exit cleanly with no Git commit.
- Once `>= 30` days have elapsed since `lastHeartbeatAt`, execute a heartbeat publication that refreshes `manifest.json`, signs a new `ledger/head.json`, regenerates `ledger/snapshot-bundle.json`, and re-renders `cards/*.svg` (updating `Synced YYYY-MM-DD` and `<desc>`).
- Dynamic tools (`doctor`, `verify`) warn on staleness when `generatedAt` exceeds **45 days** (and detect GitHub's 60-day `disabled_inactivity` schedule state, guiding recovery via `gh workflow enable gitreceipt.yml`).

---

## 8. Verification Report Contract

Verifiers MUST NOT collapse verification into a single boolean; they MUST emit structured `VerificationReport` (per record) and `SnapshotVerificationReport` (per directory/snapshot) objects:

- `claimScope`: literal `"snapshot_membership"`.
- `overallGrade`: `"strong" | "partial" | "historical_valid" | "invalid"`.
  - In `v0.1-lite`: `temporalAnchor.status` is fixed at `"missing"`, `"NO_TEMPORAL_ANCHOR"` MUST appear in `warnings`, and `overallGrade` is capped at `"partial"` when valid (`"invalid"` on any collector, signature, or ledger integrity failure).
- `ledger`: `{ headStatus, headSeq, headAnchored }` (+ `verifiedRecordCount` on snapshot reports), where `headStatus` is one of `'consistent' | 'index_mismatch' | 'manifest_mismatch' | 'tombstones_mismatch' | 'merkle_mismatch' | 'invalid_signature' | 'shrunk' | 'missing'`.
- `evidenceAge`: `{ captureMode, capturedAt, anchoredAt, prMergedAt, mergedToAnchorGapDays }`. Records with `captureMode === "backfill"` MUST append warning `"BACKFILLED_RECORD"` (without downgrading `overallGrade`).
- `dimensions`:
  1. `collectorIntegrity`: `{ status, collectorStatus, reason, runnerEnvironment, workflowSha, ownerMatchesContributor }`
  2. `cryptographicSignature`: `{ status, algorithms, trustedTimeSource, trustedTime, rekorLogIndex, rekorIntegratedTime, tufRootVersion, trustedRootDate }`
  3. `temporalAnchor`: `{ status, bitcoinBlockHeight, bitcoinBlockTime, coversFullBundle, blockHeaderSource }`
  4. `originReceipt`: `{ status, type }` (`"absent"` / `"none"` in `v0.1-lite`)
  5. `upstreamStatus`: `{ status, checkedAt, goneDetectedAt }`
- **`--pin-head <file>` Anti-Shrinkage:** Verifies the pinned Head independently, checks `prevHeadDigest` linkage, and marks `ledger.headStatus = "shrunk"` if records disappeared relative to the pinned Head without corresponding tombstones.
- **`--diff <file>` Local Verification:** Computes `{ sha256, sha384, sha3_256 }` over local diff bytes and compares against `statement.subject[0].digest` (reporting `gitCommit` fallback cleanly when `diffStatus !== "hashed"`).

---

## 9. Reproducible Supply-Chain Release Model (Decision 5A)

Because a Git commit cannot embed its own commit SHA, official releases follow a three-commit, zero-circularity hash chain using maintainer-signed local commits/tags and CI reproducible verification:

1. **`C_bundle` (Signed Local Commit):** Run `node scripts/release.mjs prepare-bundle` to build `.github/actions/runner/dist/index.js` deterministically (`esbuild`, `target: 'node24'`, zero timestamps or workspace paths) and commit `C_bundle` (`C_bundle_sha`).
2. **`C_release` (Signed Local Commit + Signed Tag `vX.Y.Z`):**
   - Run `node scripts/release.mjs pin-sync --bundle-sha <C_bundle_sha> --version vX.Y.Z` to pin `.github/workflows/sync.yml` to `uses: gitreceipt/gitreceipt/.github/actions/runner@<C_bundle_sha> # vX.Y.Z` with zero unpinned `@main` refs.
   - Run `node scripts/release.mjs stamp-llms --version vX.Y.Z` to verify pinned `npx gitreceipt@X.Y.Z` commands and stamp the canonical body `Document-SHA256` into `docs/llms-install.md`.
   - Commit `C_release` (`C_release_sha`) and create signed tag `vX.Y.Z`.
3. **CI Verification, Provenance & CLI Injection (`.github/workflows/release.yml`, all `node24` actions):**
   - `verify-reproducible`: Checks out `C_release`, extracts `<C_bundle_sha>`, checks out `<C_bundle_sha>` into a clean directory, rebuilds `.github/actions/runner/dist/index.js` from lockfile-pinned deps, asserts byte-for-byte match, runs `stamp-llms --check`, and runs full `typecheck && build && test`.
   - `attest-bundle`: Generates SLSA build provenance (`actions/attest-build-provenance@v4`) for `.github/actions/runner/dist/index.js`.
   - `publish-cli`: Runs `node scripts/release.mjs inject-cli --release-sha <C_release_sha> --bundle-sha <C_bundle_sha> --version vX.Y.Z`, builds & tests `packages/cli`, asserts embedded metadata matches `github.sha`, publishes `gitreceipt` with `npm publish --provenance --access public`, and creates the GitHub Release with full SHA-256 manifest.
4. **`C_policy` (Signed Follow-Up Commit):** Run `node scripts/release.mjs update-policy --release-sha <C_release_sha> --bundle-sha <C_bundle_sha> --version vX.Y.Z` to archive the released collector entry in `algorithm-policy` for subsequent releases.

---

## 10. P2 (`v0.2`) Forward-Compatibility & Upgrade Path

> **v0.2 Update:** P2 items 1–3 below are now normatively specified in **[docs/protocol-v0.2.md](./protocol-v0.2.md)** (and API-locked in [docs/design/v0.2-full-proof.md](./design/v0.2-full-proof.md)). Item 4 (per-record Sigstore bundles) was intentionally declined in `v0.2` (Decision D3) in favor of single-head Merkle anchoring + triple heterogeneous diff hashes + reserved `extraSignatures[]` + Bitcoin SHA-256 PoW time shielding.

All P2 slots were reserved during `v0.1-lite` delivery so existing `v0.1-lite` ledgers upgrade to `v0.2-full-proof` without invalidating historical `leafDigest` values or signed Ledger Heads:

1. **OpenTimestamps Bitcoin Anchoring (`proofs/head-<headSeq>.ots`, `proofs/headers/<height>.json`):**
   - Specified in [docs/protocol-v0.2.md §4](./protocol-v0.2.md#4-opentimestamps-bitcoin-anchoring-d1): anchors `headDigest = SHA-256(UTF8(JCS(head.bundle)))` (transitively anchoring prior heads via `prevHeadDigest`) as an unsigned, self-authenticating auxiliary domain that never re-signs `head.json`.
   - Unlocks `overallGrade: "verified"`, `cryptographicSignature.status: "historical_valid"` when `bitcoinBlockHeight < sunsetBitcoinHeight`, and confirmed time-aware collector revocation when `bitcoinBlockHeight < untrustedFromBitcoinHeight`.
2. **Zero-Backend Browser WebCrypto Verifier (`@gitreceipt/verifier-web` + `apps/verifier`):**
   - Specified in [docs/protocol-v0.2.md §8](./protocol-v0.2.md#8-zero-backend-browser-verifier--parity-contract-d4): reuses isomorphic `@gitreceipt/protocol` with pure WebCrypto (`crypto.subtle`) Sigstore v0.3 verification, OTS replay/PoW, and OpenPGP `web-flow` verification in strict differential parity with `@gitreceipt/verifier-node`.
3. **GitHub `web-flow` GPG Origin Receipts (`ledger/receipts/<recordId>.json`, `include_origin_receipt`):**
   - Specified in [docs/protocol-v0.2.md §5](./protocol-v0.2.md#5-github-web-flow-gpg-origin-receipts-d2): stores native REST `verification.payload` + `verification.signature` outside `leafDigest` (unsigned, self-authenticating via Git commit object SHA-1 binding + OpenPGP verification), opt-out via `include_origin_receipt: false`.
   - Live-verified `https://github.com/web-flow.gpg` keyring contains **two RSA keys and zero Ed25519 keys**:
     - Legacy RSA-2048 (`rsa-2048-pgp`, expired `2024-01-16T20:00:00Z`): Key ID `4AEE18F83AFDEB23`, Fingerprint `5DE3E0509C47EA3CF04A42D34AEE18F83AFDEB23`.
     - Active RSA-4096 (`rsa-4096-pgp`, no expiry): Key ID `B5690EEEBB952194`, Fingerprint `968479A1AFF927E37D1A566BB5690EEEBB952194`.
   - Absence of a `web-flow` signature (e.g., CLI-merged PRs) reports `originReceipt.status: "absent"` and NEVER invalidates a credential.
4. **Post-Quantum Hybrid Signatures (`extraSignatures[]`) & Single-Head Rationale (D3):**
   - `v0.2` intentionally does **not** add per-record Sigstore bundles (single signed Ledger Head over RFC 6962 `recordsMerkleRoot` is cryptographically equivalent with $O(1)$ signing load).
   - Post-quantum agility is preserved via triple heterogeneous diff hashes (`sha256`, `sha384`, `sha3_256`), reserved `extraSignatures[]` slots (`ml-dsa-65` / FIPS 204, `slh-dsa-sha2-128s` / FIPS 205, zkTLS notaries), and Bitcoin SHA-256 PoW temporal anchoring.
   - Because `leafDigest = sha256(JCS(statement))`, all `v0.1` Merkle trees and Ledger Heads remain permanently valid across `v0.2` upgrades.
