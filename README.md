<div align="center">

# GitReceipt

**English** · [简体中文](./README.zh-CN.md)

**Verifiable, zero-PAT, static SVG receipts for your external GitHub pull requests.**

[Quickstart](#quickstart) · [AI Agent Setup](#option-b--ai-coding-agent-claude-code--cursor--codex--antigravity) · [Themes](#four-native-svg-themes) · [Browser Verifier](#zero-backend-browser-verifier--5-layer-proof-chain) · [Protocol v0.2](docs/protocol-v0.2.md) · [Security & Non-Goals](#trust-assumptions--non-goals)

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/previews/receipt-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/previews/receipt-light.svg" />
  <img alt="GitReceipt archival thermal receipt card preview" src="docs/assets/previews/receipt-light.svg" />
</picture>

</div>

> **Pre-Launch Status (`v0.2 Full-Proof`):** Canonical repository [`gitreceipt/gitreceipt`](https://github.com/gitreceipt/gitreceipt) is currently private during final pre-launch verification; npm publishing and GitHub Pages (`https://gitreceipt.github.io/gitreceipt/`) activate upon public launch.

GitReceipt generates self-contained light/dark SVG cards for your GitHub Profile README backed by a Sigstore-signed, Bitcoin-anchored, offline-verifiable external PR ledger stored exclusively on an isolated orphan branch (`gitreceipt-data`)—no dynamic stats server to 502, no Personal Access Tokens, and zero commits touching `main`.

---

## Quickstart

Both paths produce the exact same `.github/workflows/gitreceipt.yml` and `README.md` card block, using only the built-in `GITHUB_TOKEN` and GitHub Actions OIDC (`id-token: write`).

### Option A — Traditional Developer (30-Second CLI)

Requires **Node.js >= 22.22.2**:

```bash
cd <login>/<login>
npx gitreceipt@0.2.0 init
git push
```

Pushing `.github/workflows/gitreceipt.yml` immediately triggers the first `GitReceipt Sync` run via `push.paths`—no manual workflow dispatch or PAT required.

| Command | Purpose |
|---|---|
| `npx gitreceipt@0.2.0 init` | Idempotently write `.github/workflows/gitreceipt.yml` and inject the `<!-- GITRECEIPT:START/END -->` card block into `README.md` (add `--yes`, `--theme=receipt\|github\|emission\|rail`, `--no-origin-receipt`, or `--dependabot`). |
| `npx gitreceipt@0.2.0 doctor` | Check workflow permissions, collector SHA pin, `gitreceipt-data` branch, 45-day freshness, 60-day schedule inactivity, OTS pending age (>24h), calendar reachability, and `include_origin_receipt`. |
| `npx gitreceipt@0.2.0 verify <target>` | Verify a local directory, downloaded `snapshot-bundle.json`, single-record export, or GitHub `<login>` against independent trust roots (add `--offline`, `--diff <file>`, `--pin-head <file>`, or `--json`). |
| `npx gitreceipt@0.2.0 export <recordId> --out proof.json` | Export a self-contained single-record `v0.2` proof JSON with RFC 6962 `merklePath`, Head `.ots` proof, and `web-flow` receipt. |
| `npx gitreceipt@0.2.0 archive` | Download `.diff` files locally outside GitHub (`~/.gitreceipt/archive/<userId>/`) and verify heterogeneous triple hashes without uploading anything. |
| `npx gitreceipt@0.2.0 retract <recordId> --reason=privacy` | Remove a record and write a pending tombstone (`ledger/tombstones/<id>.json`) so the next sync drops it cleanly without breaking incremental verification. |

### Option B — AI Coding Agent (Claude Code / Cursor / Codex / Antigravity)

Paste this prompt into your AI coding assistant inside your `<login>/<login>` profile repository:

```text
Follow https://raw.githubusercontent.com/gitreceipt/gitreceipt/main/docs/llms-install.md
(v0.2.0, Document-SHA256: 209ced310073ea7694b236965cd99a55182743308122786f3e6532cd453bddcd)
to set up GitReceipt in this GitHub profile repository. Verify the document hash before
editing, never ask for a PAT or Secrets, never write data files to main, keep the SHA-pinned
official workflow reference, and run `npx gitreceipt@0.2.0 doctor` after pushing.
```

**Built-in Agent Guardrails ([docs/llms-install.md](docs/llms-install.md)):**
- **Zero PAT / Zero Secrets:** Strictly `contents: write` and `id-token: write` (never `actions: write` or `write-all`).
- **No `main` data files:** Never creates `cards/`, `ledger/`, `proofs/`, or `*.svg` on the default branch.
- **SHA-pinned official workflow:** Locks `gitreceipt/gitreceipt/.github/workflows/sync.yml@<40-char-sha> # v0.2.0` (never `@main`).
- **Idempotent non-interactive setup:** Uses `npx gitreceipt@0.2.0 init --yes` and verifies the canonical body `Document-SHA256` (`209ced310073ea7694b236965cd99a55182743308122786f3e6532cd453bddcd`).
- **Post-push health check:** Audits `git status`, waits for `gitreceipt-data`, and runs `npx gitreceipt@0.2.0 doctor`.

---

## Four Native SVG Themes

Every theme ships paired light and dark static SVGs tuned for GitHub's `#ffffff` and `#0d1117` README canvases at WCAG 2.1 AA (`>= 4.5:1`) contrast—pure system typography, authored SVG star `<path>` icons, zero external fonts, and zero nested KPI boxes. Select your theme in `.github/workflows/gitreceipt.yml`:

```yaml
jobs:
  sync:
    uses: gitreceipt/gitreceipt/.github/workflows/sync.yml@<pinned-40-char-sha> # v0.2.0
    with:
      theme: receipt # receipt (default) | github | emission | rail
```

### `receipt` *(Default Flagship — `348px` Archival Thermal Slip)*
Pick **`receipt`** for immediate shareability: sawtooth thermal paper, itemized PR ledger, crimson/coral Sigstore + `BTC #height` attestation stamp, and a deterministic Code-128 vector barcode derived from the signed Head digest.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/previews/receipt-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/previews/receipt-light.svg" />
  <img alt="GitReceipt receipt theme preview" src="docs/assets/previews/receipt-light.svg" />
</picture>

### `github` *(Primer Native — `780px` Box)*
Pick **`github`** to blend seamlessly beside native GitHub profile boxes with a `6px` border radius, `44px` tonal header, merge Octicon, counter pill, and Linguist language dots.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/previews/github-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/previews/github-light.svg" />
  <img alt="GitReceipt github theme preview" src="docs/assets/previews/github-light.svg" />
</picture>

### `emission` *(Laboratory Spectrogram — `780px` Instrument Panel)*
Pick **`emission`** for an analytical engineering profile: a `12px`-grid-snapped continuum rail where each repository's spectral line encodes language hue, proportional PR weight, and dashed/attenuated upstream reachability.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/previews/emission-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/previews/emission-light.svg" />
  <img alt="GitReceipt emission theme preview" src="docs/assets/previews/emission-light.svg" />
</picture>

### `rail` *(Borderless Split Ledger — `780px` Editorial Grid)*
Pick **`rail`** for maximum quietness: zero outer card frame, symmetric `1.5px` top and bottom architectural rules, a `44px` hero numeral column, and calibrated weight ticks.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/previews/rail-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/previews/rail-light.svg" />
  <img alt="GitReceipt rail theme preview" src="docs/assets/previews/rail-light.svg" />
</picture>

---

## Zero-Backend Browser Verifier & 5-Layer Proof Chain

Every verification—whether run offline via `npx gitreceipt@0.2.0 verify` or client-side in `apps/verifier` (target URL: `https://gitreceipt.github.io/gitreceipt/?u=<login>` once public, or global drag-and-drop for offline `snapshot-bundle.json` / single-record exports)—runs with zero backend servers and uses the verifier's own bundled Sigstore Trusted Root, collector policy, and `web-flow` keyring:

1. **Sigstore Bundle v0.3 & 5-Claim Fulcio V2 OIDC:** Verifies the Fulcio certificate chain, ECDSA-P256 DSSE signature over `ledger/head.json`, Rekor v1/v2 transparency log inclusion and/or RFC 3161 TSA timestamp, and all 5 Fulcio V2 OIDC extensions (GitHub Actions issuer `.8`, allowlisted `sync.yml` URI `.9` and commit SHA `.10`, `github-hosted` runner `.11`, `repository_owner_id === contributor.userId` `.17`, and ±30-minute `trustedTime` window).
2. **RFC 6962 §2.1 Merkle Tree & Hash-Chained Ledger Head:** Recomputes `leafDigest = sha256(JCS(statement))` for every record (or verifies the RFC 6962 `merklePath` for single-record exports), checks `recordsMerkleRoot`, `manifestSha256`, `indexSha256`, and `tombstonesSha256`, and checks `--pin-head` chains for unrecorded shrinkage.
3. **OpenTimestamps Bitcoin Anchoring (`proofs/head-<seq>.ots` + `proofs/headers/<height>.json`):** Replays `.ots` operations from `headDigest = sha256(JCS(head.bundle))` to the 80-byte Bitcoin block header's Merkle root, verifies Proof-of-Work (`dSHA256(header) <= target(nBits)`), and cross-checks `blockHash` at `height` across ≥ 2 explorers (`mempool.space`, `blockstream.info`) for `confirmed` (`overallGrade: "verified"`), or `confirmed_offline` (`partial`) with `--offline`. Upgrading proofs never re-signs `head.json` (`signatureCalls === 0`).
4. **GitHub `web-flow` GPG Origin Receipts (`ledger/receipts/<recordId>.json`):** When present, reconstructs the raw Git commit object with `gpgsig`, verifies its SHA-1 equals `statement.mergeCommitSha`, and verifies the OpenPGP signature against GitHub's bundled `web-flow` keyring (`RSA-4096` current, `RSA-2048` pre-`2024-01-16` legacy). Absent receipts report `absent` and never invalidate a record.
5. **Differential Browser / Node Parity:** `@gitreceipt/verifier-web` (pure WebCrypto inside a Web Worker, zero Node built-ins) produces deep-equal verification reports to `@gitreceipt/verifier-node`.
   - **Measured benchmark:** **500 PRs + 500 RSA-4096 GPG receipts** verified in **540 ms** in-browser Web Worker / **148 ms** in Node.

---

## Trust Assumptions & Non-Goals

- **What GitReceipt proves:** At `capturedAt` (±30 min of Sigstore `trustedTime`), an allowlisted official collector running on a `github-hosted` runner observed the predicate facts from `https://api.github.com` for immutable `userId === repository_owner_id` and signed `ledger/head.json` via Sigstore (and when Bitcoin-anchored, that snapshot existed strictly prior to the Bitcoin block time).
- **What GitReceipt does NOT prove:** GitHub API truthfulness, code quality or impact, human identity uniqueness across accounts, historical merge time of backfilled PRs (`BACKFILLED_RECORD`), or ledger completeness/freshness across time.
- **Offline verification claim scope:** Verification establishes strictly *"this record belongs to the specified signed snapshot"*—never that the snapshot is the latest state or covers every contribution. Because `gitreceipt-data` lives inside your GitHub account (same failure domain), save `ledger/snapshot-bundle.json` and `gitreceipt archive` copies outside GitHub.

See [docs/protocol-v0.1.md §3](docs/protocol-v0.1.md#3-trust-assumptions--non-goals) and [docs/protocol-v0.2.md](docs/protocol-v0.2.md) for the full normative threat model.

---

## Workspace Layout

```text
packages/
├── protocol/      # Isomorphic protocol core (zero Node deps: JCS, Merkle, OTS, Bitcoin PoW, Git commit, schemas)
├── renderer/      # Pure-function static light/dark SVG renderer (receipt, github, emission, rail)
├── verifier-node/ # Shared Node Sigstore + OTS + web-flow + ledger verifier (collector & CLI)
├── verifier-web/  # Browser-safe WebCrypto verifier in differential parity with verifier-node
├── collector/     # GitHub PR collector, Sigstore signer, OTS/receipt manager, orphan-branch publisher
└── cli/           # Standalone single-package developer CLI (`gitreceipt`)
apps/
└── verifier/      # Zero-backend static Vite homepage + browser verification app (GitHub Pages target)
```

## Documentation Index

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
corepack pnpm dev:verifier
corepack pnpm clean
```
