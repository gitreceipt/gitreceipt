# GitReceipt Open Protocol Specification (`v0.2-full-proof`)

> **Protocol Version:** `0.2` (`v0.2-full-proof`)
> **Status:** Normative Implementation Specification (Stage 3 / P2 Full-Proof)
> **Supersedes / Extends:** [GitReceipt Protocol v0.1-lite](./protocol-v0.1.md) (100% backward compatible with `v0.1` snapshots, single-record exports, `leafDigest`s, and signed Ledger Heads)
> **Canonical Repository:** `https://github.com/gitreceipt/gitreceipt`
> **Verifier Site Base URL:** `https://gitreceipt.org/` (GitHub Pages custom domain; legacy `https://gitreceipt.github.io/gitreceipt/` redirects automatically)
> **Canonical Schema Namespace (`v0.2.2+`):** `https://gitreceipt.org/*` (non-dereferenceable opaque identifiers; verifiers permanently accept legacy `https://gitreceipt.dev/*` URIs emitted by `v0.1.0`–`v0.2.1`)

This document specifies the **GitReceipt `v0.2-full-proof`** open protocol extensions for third-party implementers. Unless explicitly extended below, all core invariants, RFC 8785 JCS canonicalization rules, heterogeneous triple-hash diff digests, RFC 6962 §2.1 Merkle tree rules, Sigstore Bundle v0.3 / Fulcio V2 5-claim OIDC verification rules, P0→P1 admission controls, pending-tombstone partitioning, and reproducible release supply-chain requirements defined in [docs/protocol-v0.1.md](./protocol-v0.1.md) remain normative and unchanged.

The key words **MUST**, **MUST NOT**, **REQUIRED**, **SHALL**, **SHALL NOT**, **SHOULD**, **SHOULD NOT**, **RECOMMENDED**, **MAY**, and **OPTIONAL** in this document are to be interpreted as described in RFC 2119.

---

## 1. Summary of `v0.2-full-proof` Extensions

`v0.2-full-proof` delivers four full-proof pillars while preserving zero-PAT automation and single-signature Ledger Head scalability:

1. **OpenTimestamps Bitcoin Anchoring (D1):** Anchors each signed `ledger/head.json` digest (`headDigest`) into Bitcoin via public OpenTimestamps calendars (`proofs/head-<headSeq>.ots` + `proofs/headers/<height>.json`). Because each Head chains to `prevHeadDigest`, anchoring the latest Head transitively anchors the entire ledger history.
2. **GitHub `web-flow` GPG Origin Receipts (D2):** Optionally collects and offline-verifies GitHub's native `web-flow` OpenPGP commit signatures (`ledger/receipts/<recordId>.json`), bound via Git commit object SHA-1 reconstruction to `statement.predicate.pullRequest.mergeCommitSha`.
3. **Zero-Backend Browser Verifier Parity (D4):** Specifies a 100% browser-safe WebCrypto verifier (`@gitreceipt/verifier-web` + static `apps/verifier`) that verifies Sigstore v0.3, RFC 6962 Merkle proofs, OpenTimestamps PoW + explorer consensus, and OpenPGP `web-flow` receipts directly in the browser, producing deep-equal `SnapshotVerificationReport` / `VerificationReport` outputs to `@gitreceipt/verifier-node`.
4. **Full Verification Grading & Time-Aware Revocation (D5):** Unlocks top grade `verified` when online Bitcoin block corroboration succeeds, distinguishes offline PoW (`confirmed_offline` → `partial`), and activates `untrustedFromBitcoinHeight` time-aware collector revocation and algorithm sunset rules.

### 1.1 Deliberate Non-Additions & Post-Quantum Rationale (D3)

- **No Per-Record Sigstore Bundles:** `v0.2` intentionally does **NOT** sign per-record Sigstore bundles. Signing a single `LedgerHeadStatement` over the RFC 6962 `recordsMerkleRoot` (`UTF8(JCS({ leafDigest, recordId }))`) provides cryptographically equivalent record authenticity with $O(1)$ Sigstore calls per publish instead of $O(N)$, avoiding Fulcio/Rekor rate limits and repository bloat.
- **Post-Quantum Crypto-Agility:** Diff content remains protected by heterogeneous triple-hashing (`sha256`, `sha384`, `sha3_256`), envelopes retain reserved `extraSignatures[]` slots (`ml-dsa-65` / FIPS 204, `slh-dsa-sha2-128s` / FIPS 205), and Bitcoin SHA-256 Proof-of-Work anchoring over `headDigest` provides a hash-only post-quantum temporal shield: a signature proven to exist before an algorithm's `sunsetBitcoinHeight` cannot be backdated by a future quantum adversary.

### 1.2 Collector scheduling

The reference collector keeps the v0.1 sorted batches of 50 records for upstream status checks. With `day` equal to the UTC day number since the Unix epoch and `n` the positive batch count, it uses `day % n` unless `n` is divisible by seven. In that case it uses `(day + floor(day / n)) % n` so a fixed weekly schedule can visit every batch. Missing origin receipts rotate separately within the request budget. These scheduling choices require no changes to signed records or verifier inputs.

---

## 2. Updated Identifiers & Schema URIs

All `v0.1` schema URIs remain valid. `v0.2` adds:

| Constant / Artifact | Value |
|---|---|
| Protocol Version / Profile | `0.2` / `v0.2-full-proof` |
| Static Verifier Site Base URL (`VERIFIER_BASE_URL`) | `https://gitreceipt.org/` |
| Default OTS Calendars | `https://a.pool.opentimestamps.org`, `https://b.pool.opentimestamps.org`, `https://a.pool.eternitywall.com`, `https://ots.btc.catallaxy.com` |
| Default Bitcoin Explorers | `https://mempool.space/api`, `https://blockstream.info/api` |
| OTS Pending Warning Threshold | `24` hours (`OTS_PENDING_WARNING_HOURS`) |
| Snapshot Bundle v0.2 Schema URI | `https://gitreceipt.org/snapshot-bundle/v0.2` (legacy `https://gitreceipt.dev/snapshot-bundle/v0.2` accepted) |
| Single-Record Export v0.2 Schema URI | `https://gitreceipt.org/single-record-export/v0.2` (legacy `https://gitreceipt.dev/single-record-export/v0.2` accepted) |
| Bitcoin Block Header Schema URI | `https://gitreceipt.org/bitcoin-header/v0.2` (legacy `https://gitreceipt.dev/bitcoin-header/v0.2` accepted) |
| Origin Receipt Schema URI | `https://gitreceipt.org/origin-receipt/v0.2` (legacy `https://gitreceipt.dev/origin-receipt/v0.2` accepted) |

> **Namespace Stability & Non-Dereferenceability:** All `https://gitreceipt.org/*` and legacy `v0.1.0`–`v0.2.1` `https://gitreceipt.dev/*` schema/predicate URIs are opaque string identifiers and MUST NEVER be fetched over the network by verifiers. The sole official website and browser verifier is **`https://gitreceipt.org/`**; `gitreceipt.dev` is NOT an official GitReceipt website. Conforming verifiers MUST accept both `https://gitreceipt.org/*` and legacy `https://gitreceipt.dev/*` forms so historical signed ledgers remain verifiable forever.

---

## 3. Orphan Branch Layout: Unsigned Self-Authenticating Auxiliary Domains

`gitreceipt-data` preserves the strict `v0.1` signed proof domain (`ledger/head.json`, `manifest.json`, `index.json`, `leaves.json`, `records/*.json`, `tombstones/*.json`) and adds two **unsigned, self-authenticating** auxiliary domains:

```text
gitreceipt-data (orphan branch)
├── cards/
│   ├── summary-light.svg
│   └── summary-dark.svg
├── proofs/                              # [UNSIGNED SELF-AUTHENTICATING — D1]
│   ├── head-<headSeq>.ots               # Standard OpenTimestamps v1 detached binary proof
│   └── headers/
│       └── <height>.json                # 80-byte raw Bitcoin block header + display blockHash
└── ledger/
    ├── [SIGNED PROOF DOMAIN — unchanged from v0.1]
    │   ├── head.json
    │   ├── manifest.json
    │   ├── index.json
    │   ├── leaves.json
    │   ├── records/<node_id>.json
    │   ├── tombstones/<node_id>.json
    │   └── snapshot-bundle.json         # v0.2 adds optional `proofs` & `receipts`
    └── [UNSIGNED AUXILIARY DOMAIN]
        ├── receipts/<recordId>.json     # [SELF-AUTHENTICATING — D2] GitHub web-flow GPG receipt
        ├── stats-only.json              # Optional external OPEN/CLOSED PR stats (opt-in: include_stats_only defaults to false)
        └── retained-unverified.json     # Unverified P0 migration records
```

> **Zero Re-Sign Invariant:** Creating or upgrading `proofs/head-<seq>.ots`, writing `proofs/headers/<height>.json`, or backfilling `ledger/receipts/<recordId>.json` MUST NEVER trigger a Sigstore re-sign of `ledger/head.json` (`signatureCalls === 0`) and MUST NEVER alter any record's `leafDigest`. Each artifact authenticates itself cryptographically against the signed Head or statement `mergeCommitSha`.

---

## 4. OpenTimestamps Bitcoin Anchoring (D1)

### 4.1 Commitment & Collector State Machine

1. **Commitment:** For each newly signed `ledger/head.json`, the anchored 32-byte commitment is:
   ```text
   headDigest = lowercase_hex(SHA-256(UTF8(JCS(head.bundle))))
   ```
2. **Submission:** The collector submits the raw 32 bytes of `headDigest` via `POST <calendar>/digest` (`Content-Type: application/x-www-form-urlencoded`, 10-second timeout per calendar) to at least 2 public calendars from `DEFAULT_OTS_CALENDARS`, merges returned timestamp trees into a single standard `.ots` detached file, and writes `proofs/head-<headSeq>.ots`.
3. **Upgrading Pending Proofs:** On subsequent scheduled runs, the collector parses pending `proofs/head-<seq>.ots` files, queries `GET <calendar>/timestamp/<commitmentHex>` for each `PendingAttestation`, merges upgraded branches, and when a `BitcoinBlockHeaderAttestation(height)` appears, writes the upgraded `.ots` and fetches/stores the 80-byte raw Bitcoin header in `proofs/headers/<height>.json`.
4. **Non-Fatality:** Calendar timeouts, HTTP failures, or partial reachability MUST emit warnings and retry on subsequent runs—they MUST NEVER abort or block ledger publishing.

### 4.2 `.ots` Wire Format & Strict Parser Bounds

`proofs/head-<headSeq>.ots` MUST conform to the standard OpenTimestamps v1 detached proof format:
- **31-byte Magic Header:** `00 4f 70 65 6e 54 69 6d 65 73 74 61 6d 70 73 00 00 50 72 6f 6f 66 00 bf 89 e2 e8 84 e8 92 94`
- **Version:** varuint `1` (`0x01`)
- **File Hash Op & Digest:** `0x08` (`SHA-256`) followed by the 32 raw bytes of `headDigest`
- **Supported Operations:** `0x08` (`sha256`), `0x02` (`sha1`), `0x03` (`ripemd160`), `0xf0` (`append`), `0xf1` (`prepend`), `0xf2` (`reverse`), `0xf3` (`hexlify`)
- **Attestation Tags (8 bytes following `0x00`):**
  - `05 88 96 0d 73 d7 19 01`: `BitcoinBlockHeaderAttestation` (varbytes encoding a single varuint `height`, zero trailing bytes)
  - `83 df e3 0d 2e f9 0c 8e`: `PendingAttestation` (varbytes encoding varbytes ASCII URI ≤ 1,000 chars, zero trailing bytes)
  - Any other 8-byte tag: `UnknownAttestation` (preserved losslessly during serialization/merge)

Conforming parsers MUST enforce strict anti-DoS bounds and reject trailing garbage bytes:
- `OTS_MAX_FILE_BYTES = 1_048_576` (1 MiB)
- `OTS_MAX_DEPTH = 256`
- `OTS_MAX_NODES = 4_096`
- `OTS_MAX_MSG_BYTES = 4_096`
- `OTS_MAX_OP_ARG_BYTES = 4_096`
- `OTS_MAX_ATTESTATION_PAYLOAD_BYTES = 8_192`
- `OTS_MAX_URI_LENGTH = 1_000`

### 4.3 `proofs/headers/<height>.json` & Proof-of-Work Verification

```json
{
  "schema": "https://gitreceipt.org/bitcoin-header/v0.2",
  "height": 875432,
  "headerHex": "<160-char lowercase hex (80-byte raw Bitcoin block header)>",
  "blockHash": "<64-char lowercase hex (big-endian display block hash)>"
}
```

Verification procedure:
1. Parse `proofs/head-<seq>.ots` and assert `fileHashOp === 'sha256'` and `fileDigest === headDigest`.
2. Replay all op branches from `fileDigest` to extract `bitcoinAttestations`, `pendingAttestations`, and `unknownAttestations`.
3. For a `BitcoinBlockHeaderAttestation(height)` with a matching 80-byte header:
   - Parse bytes `36..67` (internal byte order `merkleRoot`) and assert exact equality with the replayed `.ots` commitment bytes.
   - Compute `dSHA256(headerBytes) = SHA-256(SHA-256(headerBytes))` and verify `encodeHex(reverseBytes(dSHA256(headerBytes))) === blockHash`.
   - Decode compact `nBits` (bytes `72..75`, uint32 little-endian) to 256-bit `target`; reject negative, zero, or overflow targets (`target <= 0n || target > BITCOIN_MAX_TARGET`), and assert `uint256_le(dSHA256(headerBytes)) <= target`.
4. **Online Consensus vs Offline PoW:**
   - **Online (default):** Query `GET <explorer>/block-height/<height>` across ≥ 2 independent explorers (`DEFAULT_BITCOIN_EXPLORERS`). If ≥ 2 explorers return a block hash strictly equal to `blockHash` → `temporalAnchor.status = 'confirmed'`, `blockHeaderSource = 'public_esplora_api'`. If any explorer returns a conflicting hash at `height` → `temporalAnchor.status = 'invalid'`.
   - **Offline (`--offline` or explorers unreachable):** If `.ots` replay + 80-byte PoW pass without online corroboration → `temporalAnchor.status = 'confirmed_offline'`, `blockHeaderSource = 'offline_pow'`, warning `'ANCHOR_OFFLINE_POW_ONLY'`.

---

## 5. GitHub `web-flow` GPG Origin Receipts (D2)

### 5.1 Collection & `ledger/receipts/<recordId>.json`

Controlled by workflow input `include_origin_receipt` (`SyncWorkflowInputs.includeOriginReceipt`, boolean, default `true`; passed via `INPUT_INCLUDE_ORIGIN_RECEIPT`). For each `MERGED` record with non-null `mergeCommitSha`, the collector queries:

```http
GET https://api.github.com/repos/{owner}/{repo}/git/commits/{mergeCommitSha}
```

If `verification.signature` and `verification.payload` are present, the collector writes `ledger/receipts/<recordId>.json` (skipping collection when `x-ratelimit-remaining` is low and backfilling gradually on later runs):

```json
{
  "schema": "https://gitreceipt.org/origin-receipt/v0.2",
  "recordId": "PR_kwDOExample123",
  "commitSha": "<40-char lowercase hex matching statement.predicate.pullRequest.mergeCommitSha>",
  "payload": "<exact GitHub REST verification.payload string>",
  "signature": "<exact armored PGP SIGNATURE block from verification.signature>"
}
```

### 5.2 Git Commit SHA-1 Binding & OpenPGP Verification

Verifiers MUST perform BOTH checks:

1. **Git Commit Object SHA-1 Binding:** Reconstruct the raw Git commit text by inserting the multi-line `gpgsig` header into `payload` (`gpgsig <line0>\n <line1>...`, preserving every newline in `signature` verbatim, including GitHub's trailing `\n` continuation line `" \n"` before the commit message separator). Compute:
   ```text
   computedSha1 = lowercase_hex(SHA-1(UTF8("commit " + byteLength(rawCommit) + "\0" + rawCommit)))
   ```
   Assert `computedSha1 === receipt.commitSha === statement.predicate.pullRequest.mergeCommitSha` and `receipt.recordId === record.recordId`.
2. **OpenPGP Verification (`GITHUB_WEB_FLOW_KEYRING`):** Verify the detached armored `signature` over `UTF8(payload)` using isomorphic `openpgp` (v6) strictly against GitReceipt's bundled GitHub `web-flow` keyring (NEVER trusting keys from the evidence bundle):

| Key Entry | Algorithm | Key ID | V4 Fingerprint | Created (UTC) | Expires (UTC) |
|---|---|---|---|---|---|
| Current | `rsa-4096-pgp` | `B5690EEEBB952194` | `968479A1AFF927E37D1A566BB5690EEEBB952194` | `2024-01-16T18:05:42Z` | None |
| Legacy | `rsa-2048-pgp` | `4AEE18F83AFDEB23` | `5DE3E0509C47EA3CF04A42D34AEE18F83AFDEB23` | `2017-08-16T15:44:01Z` | `2024-01-16T20:00:00Z` |

- The legacy RSA-2048 key is valid **ONLY** when the verified signature/committer timestamp is strictly between `2017-08-16T15:44:01.000Z` and `2024-01-16T20:00:00.000Z`.
- Absence of a receipt (e.g., locally merged PRs or `include_origin_receipt: false`) reports `originReceipt.status = 'absent'` and MUST NEVER downgrade `overallGrade`.
- Presence of a corrupted, mismatched, expired-key, or forged receipt MUST report `originReceipt.status = 'invalid'`, append warning `'ORIGIN_RECEIPT_INVALID'`, and force `overallGrade = 'invalid'`.

---

## 6. Backward-Compatible Bundle & Export Schemas

### 6.1 `ledger/snapshot-bundle.json` (v0.2)

`SnapshotBundleSchema` accepts `https://gitreceipt.org/snapshot-bundle/v0.1` or `https://gitreceipt.org/snapshot-bundle/v0.2` (plus legacy `v0.1.0`–`v0.2.1` `https://gitreceipt.dev/...` equivalents; strict object; MUST NEVER embed trust roots or policy) and adds two optional top-level fields:
- `proofs?: { heads: Array<{ headSeq, headDigest, otsBase64, status?, bitcoinBlockHeight? }>, headers: BitcoinBlockHeaderRecord[] }`
- `receipts?: OriginReceiptFile[]`

Existing `v0.1` snapshot bundles (omitting `proofs` and `receipts`) remain 100% valid and verify as `overallGrade: 'partial'`.

### 6.2 Single-Record Export (v0.2)

`SingleRecordExportSchema` accepts `https://gitreceipt.org/single-record-export/v0.1` or `https://gitreceipt.org/single-record-export/v0.2` (plus legacy `v0.1.0`–`v0.2.1` `https://gitreceipt.dev/...` equivalents) and adds optional self-contained offline attachments:
- `headProof?: HeadProofEntry`
- `blockHeader?: BitcoinBlockHeaderRecord`
- `receipt?: OriginReceiptFile`

---

## 7. Verification Report, Grades & Time-Aware Revocation (D5)

### 7.1 `overallGrade` Decision Table

| `overallGrade` | Required Conditions |
|---|---|
| `'verified'` | Collector pass + Sigstore signature pass (`pass`) + `ledger.headStatus === 'consistent'` + Merkle valid + `originReceipt.status !== 'invalid' | 'fail'` + `temporalAnchor.status === 'confirmed'` (online ≥ 2 explorer corroboration) |
| `'historical_valid'` | Same as `'verified'`, except `cryptographicSignature.status === 'historical_valid'` (confirmed `bitcoinBlockHeight < sunsetBitcoinHeight`) |
| `'partial'` | Collector pass + signature pass + ledger consistent + Merkle valid + no invalid receipt, AND `temporalAnchor.status` is `'confirmed_offline'`, `'pending'`, or `'missing'` |
| `'invalid'` | ANY integrity failure: collector fail, signature fail / `rejected_deprecated_algo`, `headStatus !== 'consistent'`, Merkle mismatch, `temporalAnchor.status === 'invalid' | 'fail'`, or `originReceipt.status === 'invalid' | 'fail'` |

*(Note: `'strong'` remains accepted in the Zod schema enum for v0.1 compatibility; `v0.2` verifiers emit `'verified'`.)*

### 7.2 Report Extensions & Time-Aware Policy Guard

- `dimensions.temporalAnchor` adds optional `bitcoinBlockHash`, `confirmedExplorers`, and `pendingCalendars`.
- `dimensions.originReceipt` adds optional `keyFingerprint`, `commitSha`, and `reason`.
- `ledger.headAnchored` is `true` **IF AND ONLY IF** `temporalAnchor.status === 'confirmed'`.
- `evidenceAge.anchoredAt` records the Bitcoin header UTC timestamp when `temporalAnchor.status` is `'confirmed'` or `'confirmed_offline'`; `mergedToAnchorGapDays = Math.floor((Date.parse(anchoredAt) - Date.parse(prMergedAt)) / 86_400_000)`.
- **Time-Aware Revocation & Sunset Guard:** A revoked collector release passes with warning `'COLLECTOR_REVOKED_BUT_ANCHORED_EARLIER'` (and a sunset algorithm yields `'historical_valid'`) **IF AND ONLY IF** `anchorConfirmed === true` (`temporalAnchor.status === 'confirmed'`) AND `bitcoinBlockHeight < untrustedFromBitcoinHeight` (or `< sunsetBitcoinHeight`). Uncorroborated offline PoW (`confirmed_offline`) MUST pass `anchorConfirmed: false` so an attacker cannot forge an unconfirmed block header with an arbitrary height to bypass revocation.

---

## 8. Zero-Backend Browser Verifier & Parity Contract (D4)

- **`@gitreceipt/verifier-web`** (`packages/verifier-web`) MUST contain zero Node.js built-ins (`lib: ["ES2023", "DOM"]`, `types: []`) and perform full Sigstore v0.3 verification directly in-browser via WebCrypto (`crypto.subtle`): Fulcio certificate chain against the bundled Trusted Root, DSSE PAE ECDSA-P256, Rekor v1 SET & inclusion proof, Rekor v2 checkpoint & RFC 6962 inclusion proof, RFC 3161 TSA CMS verification, all 5 Fulcio V2 OIDC extension checks (`.8`, `.9`, `.10`, `.11`, `.17`), 30-minute `trustedTime` window, policy evaluation, ledger Merkle verification, OTS replay/PoW/explorer cross-check, and OpenPGP `web-flow` receipt verification.
- **Differential Conformance Invariant:** Given identical input artifacts, policy, trusted root, explorer responses, and clock, `@gitreceipt/verifier-node` and `@gitreceipt/verifier-web` MUST produce deep-equal `SnapshotVerificationReport` and `VerificationReport` JSON structures.
- **Static Verifier App (`apps/verifier`):** Hosted statically at `https://gitreceipt.org/` (no server, no analytics, no runtime CDN fonts). Supports `?u=<login>` (fetching `https://raw.githubusercontent.com/<login>/<login>/gitreceipt-data/ledger/snapshot-bundle.json`) and local drag-and-drop offline files in a Web Worker, displaying progressive verification stages and the mandatory honest claim scope: *"This record belongs to the specified signed snapshot; not a claim of completeness."*
