# GitReceipt Conformance Fixtures (`fixtures/conformance/`)

Shared real-world cryptographic test corpus for differential conformance testing across `@gitreceipt/protocol`, `@gitreceipt/verifier-node`, `@gitreceipt/verifier-web`, and `@gitreceipt/cli`.

**Security notice:** Contains ONLY public cryptographic proofs, public repository PR/commit metadata, and sandbox test policies. Zero secrets, tokens, or private credentials are included.

---

## Directory Layout & Provenance

### 1. `sandbox-ledger/` & `sandbox-policy.json`
Real live GitHub Actions (`ubuntu-26.04` / `node24`) + live GitHub GraphQL/REST + live Sigstore Public-Good (Fulcio + Rekor v1 + RFC 3161 TSA) orphan-branch `gitreceipt-data` snapshot captured from `MiohalationM/gitreceipt-sandbox` (commit `f34757809d2f40fc50a92ef17acbcf0a1f78fe64`, workflow run `50320973820`, `2026-12-18T14:57:56Z`):
- `sandbox-ledger/ledger/head.json` — Real Sigstore Bundle v0.3 (`application/vnd.dev.sigstore.bundle.v0.3+json`), DSSE `application/vnd.in-toto+json`, ECDSA P-256, Fulcio leaf cert with all 5 GitHub Actions V2 OIDs (`.8`, `.9`, `.10`, `.11`, `.17`), Rekor v1 `dsse:0.0.1` (`logIndex: 4466926828`, `integratedTime: 2026-12-18T14:58:03.000Z`, SET `inclusionPromise` + Merkle `inclusionProof` + `checkpoint`), plus 1 RFC 3161 TSA timestamp.
  - `headSeq`: `1`
  - `headDigest` (`SHA-256(UTF8(JCS(head.bundle)))`): `5d04fb9bbcff82da68365b160d1f1671617ae022df5a72c28945ce0cbf9dadee`
- `sandbox-ledger/ledger/snapshot-bundle.json` — Offline snapshot bundle (v0.1 format, 3 attested PR records).
- `sandbox-ledger/ledger/{manifest,index,leaves,stats-only}.json` & `sandbox-ledger/ledger/records/*.json` — Full ledger state for `MiohalationM` (`userId: 74997410`, 3 external merged PRs across 2 public repos).
- `sandbox-ledger/cards/summary-{light,dark}.svg` — Rendered static SVGs.
- `sandbox-policy.json` — Explicit test policy allowlisting `https://github.com/MiohalationM/gitreceipt-sandbox/.github/workflows/test-live-e2e.yml@` at commit `47431313246099706c044cd3cf242df8a43e6cf1`.
  - Under `DEFAULT_ALGORITHM_POLICY`: must fail with `overallGrade: "invalid"`, `collectorIntegrity.reason: "untrusted_workflow_ref"`, `cryptographicSignature.status: "pass"`.
  - Under `sandbox-policy.json`: must verify with `overallGrade: "partial"`, `headStatus: "consistent"`, `verifiedRecordCount: 3`.

### 2. `exports/`
Real self-contained single-record exports generated via `gitreceipt export` from `sandbox-ledger/`:
- `PR_kwDOKMOiQ88AAAABX2a_DA.export.json` (`pur1fying/blue_archive_auto_script#667`, leaf 0/3)
- `PR_kwDOKMOiQ88AAAABX8KnIg.export.json` (`pur1fying/blue_archive_auto_script#671`, leaf 1/3)
- `PR_kwDOQF1KNc8AAAABX9HIgg.export.json` (`Kiramei/baas-tauri#220`, leaf 2/3)

### 3. `sigstore/`
Real Sigstore Bundle v0.3 vectors covering both transparency log generations:
- `rekor-v1-tsa-head-envelope.json` — Copy of `sandbox-ledger/ledger/head.json` (Rekor v1 `dsse:0.0.1` + SET + inclusion proof + checkpoint + RFC 3161 TSA; verifies against bundled `trusted_root.20261218.json`).
- `rekor-v2-dsse-conformance/` — Official Sigstore conformance vector (`sigstore/sigstore-conformance`, `test/assets/bundle-verify/rekor2-dsse-happy-path`):
  - `bundle.sigstore.json` — Real Sigstore Bundle v0.3 with **Rekor v2 (`hashedrekord:0.0.2`, no `inclusionPromise`, signed checkpoint + Merkle `inclusionProof` only)** and **RFC 3161 TSA** (`trustedTimeSource: "rfc3161-tsa"`, `trustedTime: "2026-05-13T19:23:33.000Z"`).
  - `trusted_root.json` — Matching conformance trusted root (verifies `ok: true` under `@gitreceipt/verifier-node`'s `defaultVerifySigstoreBundle`).
  - `README` — Upstream provenance note.

### 4. `ots/`
Real OpenTimestamps binary proofs and cross-checked Bitcoin block header:
- `hello-world.txt` & `hello-world.txt.ots` (688 B) — Official confirmed proof from `opentimestamps/opentimestamps-client/examples`.
  - `SHA-256(hello-world.txt)`: `03ba204e50d126e4674c005e04d82e84c21366780af1f43bd54a37816b6ab340`
  - Attested in Bitcoin block **358391** (`2015-05-28T15:41:18.000Z`), merkle root `8a1b66ecb7cbd07d8139a7e7d7f2c41aab1f5009b8364aaf61d03ad245e47e00` (internal LE bytes `007ee445d23ad061af4a36b809501fab1ac4f2d7e7a739817dd0cbb7ec661b8a`).
- `bitcoin-header-358391.json` — Raw 80-byte Bitcoin block header for height `358391` (`blockHash: 000000000000000003e892881a8cdcdc117c06d444057c98b6f04a9ee75a2319`, `bits: 0x181686f5`), cross-checked byte-for-byte from `mempool.space` and `blockstream.info`.
- `sandbox-head-1-pending.ots` (272 B) — Real live pending `.ots` file stamped via `POST https://a.pool.opentimestamps.org/digest` over `sandbox-ledger/ledger/head.json`'s exact `headDigest` (`5d04fb9bbcff82da68365b160d1f1671617ae022df5a72c28945ce0cbf9dadee`).
- `incomplete.txt` & `incomplete.txt.ots` (175 B) — Official single-calendar pending OTS example.
- `two-calendars.txt` & `two-calendars.txt.ots` (265 B) — Official multi-calendar forked OTS example (`0xff` fork tag).

### 5. `receipts/`
Raw GitHub REST `GET /repos/{owner}/{repo}/git/commits/{sha}` responses for D2 `web-flow` GPG signature & git commit SHA-1 binding tests:
- `github-commit-pr667-rsa4096.json` — `pur1fying/blue_archive_auto_script@75a774170f9ae820b469431ef447bab389e613c6` (`2026-12-18T04:10:43Z`, current RSA-4096 `web-flow` key `968479A1AFF927E37D1A566BB5690EEEBB952194`; matches `PR_kwDOKMOiQ88AAAABX2a_DA`).
- `github-commit-pr671-rsa4096.json` — `pur1fying/blue_archive_auto_script@53b98b7546013c86fdc7ee5550f6430f44e1b33f` (`2026-12-18T06:08:09Z`, current RSA-4096 `web-flow` key; matches `PR_kwDOKMOiQ88AAAABX8KnIg`).
- `github-commit-pr220-rsa4096.json` — `Kiramei/baas-tauri@663dfb4afed75277d12b00bae4964d4ac2e9e8fd` (`2026-12-18T14:54:05Z`, current RSA-4096 `web-flow` key; matches `PR_kwDOQF1KNc8AAAABX9HIgg`).
- `github-commit-cli-legacy-rsa2048.json` — `cli/cli@fa7d651ef372f2ad4e2ae98535e8e7a065eafdd9` (`2023-11-30T21:31:06Z`, historical pre-2024-01-16 RSA-2048 `web-flow` key `5DE3E0509C47EA3CF04A42D34AEE18F83AFDEB23`).
- `github-commit-unsigned.json` — `octocat/Hello-World@7fd1a60b01f91b314f59955a4e4d4e80d8edf11d` (`verification.signature: null`, `originReceipt: "absent"` negative vector).

**Implementation note (verified bit-for-bit on all 4 signed commits):** GitHub's `verification.signature` ends with a trailing `\n`. When reconstructing the raw git commit object for SHA-1 verification (`commit <byteLen>\0<raw>`), preserve that trailing `\n` when prefixing continuation lines with a single space (`" "`), so the `gpgsig` header ends with a `" "` continuation line right before the `\n\n` message separator.
