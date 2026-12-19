# GitReceipt

Static, zero-PAT, zero-main-branch-pollution GitHub external PR profile cards backed by a Sigstore-signed, Bitcoin-anchored, offline-verifiable open contribution ledger (`v0.2 Full-Proof`).

> **Development Status:** Canonical repository is [`gitreceipt/gitreceipt`](https://github.com/gitreceipt/gitreceipt) (currently private during pre-launch `v0.2` verification; packages remain `"private": true` until public release).

## Scope

- **Stage 1 & 2 (`v0.1-lite`, Complete):** External merged PR collection, orphan branch (`gitreceipt-data`) atomic publishing, 4 static light/dark SVG themes (`receipt` default / `github` / `emission` / `rail`), `node24` Reusable Workflow (`sync.yml`), single-signature Sigstore Ledger Head (`ledger/head.json`), RFC 6962 `recordsMerkleRoot`, P0→P1 admission control, `verify` / `export` / `archive` / `retract` / `init` / `doctor` CLI, downloadable `ledger/snapshot-bundle.json`, and reproducible release builds.
- **Stage 3 (`v0.2 Full-Proof`, Active):**
  - **OpenTimestamps Bitcoin Anchoring:** Anchors each signed `headDigest` in `proofs/head-<headSeq>.ots` + `proofs/headers/<height>.json` (unsigned, self-authenticating; never re-signs `head.json`), unlocking `overallGrade: "verified"` and time-aware collector revocation.
  - **GitHub `web-flow` GPG Origin Receipts:** Collects and offline-verifies native GitHub merge commit signatures in `ledger/receipts/<recordId>.json` via Git commit object SHA-1 binding + OpenPGP against the bundled `web-flow` keyring (`RSA-4096` current, `RSA-2048` pre-2024-01-16 legacy).
  - **Zero-Backend Browser Verifier:** Pure WebCrypto `@gitreceipt/verifier-web` + static Vite app `apps/verifier` (target: `https://gitreceipt.github.io/gitreceipt/` once public), verifying snapshots and single-record exports completely client-side with full differential parity against `@gitreceipt/verifier-node`.

## How Verification Works

Every verification—whether run offline via `npx gitreceipt verify` or client-side in `apps/verifier`—uses the verifier's own independent Sigstore Trusted Root, collector policy, and `web-flow` keyring (never trusting policy or keys embedded inside an untrusted snapshot):

1. **Collector Identity & Sigstore Bundle v0.3:** Verifies the Fulcio leaf certificate chain, ECDSA-P256 DSSE signature over `ledger/head.json`, Rekor v1/v2 transparency log inclusion and/or RFC 3161 TSA timestamp, and all 5 Fulcio V2 OIDC extensions (GitHub Actions issuer, `github-hosted` runner, official allowlisted `sync.yml` ref & commit SHA, `repository_owner_id === contributor.userId`, and ±30-minute trusted-time window).
2. **Ledger & Record Merkle Integrity:** Recomputes `leafDigest = sha256(JCS(statement))` from every PR statement (or verifies the RFC 6962 `merklePath` for single-record exports), checks `recordsMerkleRoot`, `manifestSha256`, `indexSha256`, and `tombstonesSha256` against the signed Head, and checks `--pin-head` chains for unrecorded shrinkage.
3. **OpenTimestamps Bitcoin Anchor:** Replays `.ots` operations from `headDigest = sha256(JCS(head.bundle))` to the 80-byte Bitcoin block header's Merkle root, verifies Proof-of-Work (`dSHA256(header) <= target(nBits)`), and cross-checks `blockHash` at `height` across ≥ 2 explorers (`mempool.space`, `blockstream.info`) for `confirmed` (`overallGrade: "verified"`), or reports `confirmed_offline` (`partial`) when run with `--offline`.
4. **GitHub `web-flow` Origin Receipts:** When present for a record, reconstructs the signed Git commit object with `gpgsig`, verifies its SHA-1 equals `statement.mergeCommitSha`, and verifies the OpenPGP signature against GitHub's `web-flow` keyring (absent receipts report `absent` and never invalidate a record).
5. **Honest Claim Scope (Trust Assumptions & Non-Goals):** Verification proves strictly that *"this record belongs to the specified signed snapshot"* observed from `api.github.com` by an allowlisted official collector on a GitHub-hosted runner at `capturedAt` (and existed prior to the Bitcoin block time when anchored). It does **not** prove GitHub API truthfulness, code quality, real-world identity uniqueness, or completeness across time. See [docs/protocol-v0.1.md §3](docs/protocol-v0.1.md#3-trust-assumptions--non-goals) and [docs/protocol-v0.2.md](docs/protocol-v0.2.md).

## Workspace Layout

```text
packages/
├── protocol/      # Isomorphic protocol core (zero Node deps: JCS, Merkle, OTS, Bitcoin PoW, Git commit, schemas)
├── renderer/      # Pure-function static light/dark SVG card renderer (receipt, github, emission, rail)
├── verifier-node/ # Shared Node Sigstore + OTS + web-flow + ledger verifier (for collector & CLI)
├── verifier-web/  # Browser-safe WebCrypto verifier in differential parity with verifier-node
├── collector/     # GitHub PR collector, Sigstore signer, OTS/receipt manager, orphan-branch publisher
└── cli/           # Developer CLI (`gitreceipt`: init, doctor, verify, export, archive, retract)
apps/
└── verifier/      # Zero-backend static Vite verification web app (GitHub Pages target)
```

## Documentation

- Open Protocol Specification (`v0.2 Full-Proof`): [docs/protocol-v0.2.md](docs/protocol-v0.2.md)
- Open Protocol Specification (`v0.1-lite` Core): [docs/protocol-v0.1.md](docs/protocol-v0.1.md)
- v0.2 API & Design Reference: [docs/design/v0.2-full-proof.md](docs/design/v0.2-full-proof.md)
- Design System Specification: [DESIGN.md](DESIGN.md)
- Evaluated Implementation Plan & Locked Decisions: [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md)
- AI Agent Setup Protocol: [docs/llms-install.md](docs/llms-install.md)
- Original RFC Archive: [docs/RFC-v0.1.md](docs/RFC-v0.1.md)

## Development

Requires **Node.js >= 22.22.2** (matching `@sigstore/*` and GitHub Actions `node24` runtime) and **Corepack** (`pnpm@12.30.1` pinned via `packageManager`).

```bash
corepack pnpm install
corepack pnpm typecheck
corepack pnpm build
corepack pnpm build:action
corepack pnpm test
corepack pnpm test:scripts
corepack pnpm clean
```
