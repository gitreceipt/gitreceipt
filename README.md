<div align="center">

# GitReceipt

**English** · [简体中文](./README.zh-CN.md)

**Show the world where your pull requests landed.**

Static light & dark GitHub Profile README cards for your merged external pull requests — zero PAT, zero `main` branch clutter, and independently verifiable offline.

[Quickstart](#quickstart) · [Themes](#themes) · [Why You Can Trust It](#verification--why-you-can-trust-it) · [Trust Boundaries](#trust-boundaries) · [Browser Verifier](https://gitreceipt.github.io/gitreceipt/) · [Protocol v0.2](docs/protocol-v0.2.md)

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/previews/receipt-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/previews/receipt-light.svg" />
  <img alt="GitReceipt card preview" src="docs/assets/previews/receipt-light.svg" />
</picture>

</div>

GitReceipt generates self-contained light & dark SVG cards for your GitHub Profile README from your merged public external pull requests. Everything runs via GitHub Actions on an isolated `gitreceipt-data` branch — no external stats server, no Personal Access Token, and zero commits touching `main`. Every snapshot is signed and verifiable in your [browser](https://gitreceipt.github.io/gitreceipt/) or offline via CLI.

---

## Quickstart

No token required and nothing is written to `main` except the workflow file and your README card block. Pick a setup method:

<details>
<summary><strong>AI Install</strong> — Claude Code / Cursor / Codex / Antigravity</summary>

<br />

Paste this into your AI coding assistant inside your `<login>/<login>` profile repository:

```text
Set up GitReceipt in this GitHub profile repository using the official guide:
https://raw.githubusercontent.com/gitreceipt/gitreceipt/main/docs/llms-install.md

Follow the steps and safety rules in the guide, then run `npx @gitreceipt/cli@0.2.0 doctor` after pushing.
```

All setup steps, minimal permissions (`contents: write`, `id-token: write`), and safety guardrails live in [docs/llms-install.md](docs/llms-install.md) (`Document-SHA256`: `c1085192661fbb5e01cb6144dcbfac918eef07de865ba6e2b793ed2172040717`).

</details>

<details>
<summary><strong>Manual Install (CLI)</strong> — Node.js &gt;= 22.22.2</summary>

<br />

```bash
cd <login>/<login>
npx @gitreceipt/cli@0.2.0 init
git add .github/workflows/gitreceipt.yml README.md
git commit -m "chore: configure GitReceipt"
git push
```

Pushing triggers the first sync automatically and writes generated cards to the isolated `gitreceipt-data` branch. Only public external merged PRs are collected by default (`include_stats_only: false`).

| Command | Purpose |
|---|---|
| `npx @gitreceipt/cli@0.2.0 init` | Write `.github/workflows/gitreceipt.yml` and insert the `<!-- GITRECEIPT:START/END -->` card block into `README.md` (`--yes`, `--theme=receipt\|github\|emission\|rail`, `--locale=zh-CN`, `--include-stats-only`, `--no-origin-receipt`, `--dependabot`). |
| `npx @gitreceipt/cli@0.2.0 doctor` | Check workflow permissions, collector SHA pin, `gitreceipt-data` branch, freshness, and OTS status (`--offline`). |
| `npx @gitreceipt/cli@0.2.0 verify <target>` | Verify a GitHub `<login>`, local directory, `snapshot-bundle.json`, or single-record export (`--offline`, `--diff <file>`, `--pin-head <file>`, `--json`). |
| `npx @gitreceipt/cli@0.2.0 export <recordId> --out proof.json` | Export a self-contained single-record offline proof JSON. |
| `npx @gitreceipt/cli@0.2.0 archive` | Download and verify `.diff` files locally outside GitHub (`~/.gitreceipt/archive/<userId>/`). |
| `npx @gitreceipt/cli@0.2.0 retract <recordId> --reason=privacy` | Remove a record from the active ledger and write a tombstone (run in a checkout of `gitreceipt-data` or pass `--dir <path>`; historical Git commits remain unless rewritten). |

</details>

<details>
<summary><strong>Manual Setup (Web UI / YAML)</strong> — No Node.js required</summary>

<br />

1. In your `<login>/<login>` repository, create `.github/workflows/gitreceipt.yml`:

```yaml
name: GitReceipt Sync

on:
  push:
    paths:
      - ".github/workflows/gitreceipt.yml"
  schedule:
    - cron: "17 3 * * *"
  workflow_dispatch:

permissions:
  contents: write
  id-token: write

jobs:
  sync:
    if: github.ref == format('refs/heads/{0}', github.event.repository.default_branch)
    uses: gitreceipt/gitreceipt/.github/workflows/sync.yml@7f456232b9bace415d5e3aba940365a9001f3d30 # v0.2.0
    with:
      theme: receipt
      include_stats_only: false
      include_origin_receipt: true
```

2. Add this card block to your `<login>/<login>` `README.md` (replace `<login>` with your GitHub username):

```html
<!-- GITRECEIPT:START -->
<p align="center">
  <a href="https://gitreceipt.github.io/gitreceipt/?u=<login>">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/<login>/<login>/gitreceipt-data/cards/summary-dark.svg" />
      <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/<login>/<login>/gitreceipt-data/cards/summary-light.svg" />
      <img alt="GitReceipt contribution card for <login>" src="https://raw.githubusercontent.com/<login>/<login>/gitreceipt-data/cards/summary-light.svg" />
    </picture>
  </a>
</p>
<!-- GITRECEIPT:END -->
```

3. Commit both files to your default branch. The first sync runs automatically and creates `gitreceipt-data`.

</details>

---

## Themes

All four themes ship paired light & dark static SVGs in English (`en`) and Simplified Chinese (`zh-CN`). Set `theme` and `locale` in `.github/workflows/gitreceipt.yml` (or pass `--theme=<name> --locale=zh-CN` to `init`). [Preview in Chinese](./README.zh-CN.md#四套主题).

### `receipt` *(default)*

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/previews/receipt-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/previews/receipt-light.svg" />
  <img alt="GitReceipt receipt theme preview" src="docs/assets/previews/receipt-light.svg" />
</picture>

### `github`

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/previews/github-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/previews/github-light.svg" />
  <img alt="GitReceipt github theme preview" src="docs/assets/previews/github-light.svg" />
</picture>

### `emission`

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/previews/emission-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/previews/emission-light.svg" />
  <img alt="GitReceipt emission theme preview" src="docs/assets/previews/emission-light.svg" />
</picture>

### `rail`

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/previews/rail-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/previews/rail-light.svg" />
  <img alt="GitReceipt rail theme preview" src="docs/assets/previews/rail-light.svg" />
</picture>

---

## Verification & Why You Can Trust It

Every card is backed by a public signed snapshot. Click any card to inspect and verify it locally in the [browser verifier](https://gitreceipt.github.io/gitreceipt/), or download a snapshot / single-PR proof to verify offline with `npx @gitreceipt/cli@0.2.0 verify <file> --offline` — zero backend servers, using only the verifier's own bundled trust roots.

| Layer | What it stops | How it works |
|---|---|---|
| **1. Who generated it** | Running a local script to fake your PR stats | GitHub Actions OIDC + Fulcio short-lived cert (`github-hosted` runner, repo owner = contributor) |
| **2. Tamper-evident signature** | Editing the ledger after generation | Sigstore DSSE signature + Rekor public transparency log |
| **3. Per-PR proof** | Inserting fake PRs or silently dropping items | RFC 6962 Merkle tree + canonical JSON & triple diff hashes (supports sharing a single PR alone) |
| **4. Proof of time** | Backdating snapshots or rewriting history later | OpenTimestamps anchored in Bitcoin blocks (upgraded automatically without re-signing) |
| **5. Merge origin receipt** | Extra cross-check on GitHub-merged commits | Optional GitHub `web-flow` GPG commit signature verification |

<details>
<summary>Technical details &amp; sharing a single PR offline</summary>

- **Share a single PR:** Open any verified snapshot in the browser verifier, expand a PR, and click **Download PR proof**. The exported JSON contains only that PR, the signed Ledger Head, its RFC 6962 Merkle path, and any matching `.ots` / block header / `web-flow` receipt — other PRs and local diffs stay out. Anyone can verify it offline by switching to **Local BTC check** and dropping the file into the verifier (or running `npx @gitreceipt/cli@0.2.0 verify <file> --offline`).
- **Sigstore & Fulcio OIDC:** Verifies the Fulcio certificate chain, ECDSA-P256 DSSE signature over `ledger/head.json`, Rekor v1/v2 inclusion or RFC 3161 TSA timestamp (±30 min window), and 5 Fulcio V2 OIDs (issuer `.8`, allowlisted `sync.yml` URI `.9` and commit SHA `.10`, `github-hosted` `.11`, `repository_owner_id === contributor.userId` `.17`).
- **Merkle Ledger & Head Chain:** Recomputes `leafDigest = sha256(JCS(statement))`, checks `recordsMerkleRoot`, `manifestSha256`, `indexSha256`, and `tombstonesSha256`, and supports `--pin-head` shrink detection.
- **OpenTimestamps & Bitcoin PoW:** Replays `.ots` operations from `headDigest = sha256(JCS(head.bundle))` to the 80-byte Bitcoin block header, verifies PoW (`dSHA256(header) <= target(nBits)`), and cross-checks `blockHash` across ≥ 2 explorers (`mempool.space`, `blockstream.info`) for `verified` (or `partial` in offline mode).
- **GitHub `web-flow` GPG:** Reconstructs the raw Git commit object with `gpgsig`, verifies SHA-1 === `mergeCommitSha`, and checks OpenPGP against GitHub's bundled `web-flow` keyring (`RSA-4096` current, `RSA-2048` pre-`2024-01-16`). Absent receipts never invalidate a record.
- **Browser / Node parity:** `@gitreceipt/verifier-web` (pure WebCrypto in a Web Worker) and `@gitreceipt/verifier-node` produce identical reports for the same input.

</details>

---

## Trust Boundaries

| Proves | Does NOT claim |
|---|---|
| Listed PRs were captured and signed by the official workflow on a `github-hosted` runner for the matching immutable `userId` | Code quality, impact, or that only one human controls an account |
| Every record belongs to the exact signed snapshot (`snapshot_membership`) | Completeness — never claims a contributor has no other or retracted PRs |
| Once Bitcoin-anchored, the snapshot existed strictly before that block time | Original merge time of historical PRs merged before installation (marked `BACKFILLED_RECORD`) |
| Collects strictly public external `MERGED` PRs by default (`include_stats_only: false`); `retract` removes items from the active ledger | Erasing historical Git commits on `retract` (unless the orphan branch is rewritten), or backups if your GitHub account is lost — save offline copies outside GitHub |

Full threat model and normative spec: [docs/protocol-v0.1.md §3](docs/protocol-v0.1.md#3-trust-assumptions--non-goals) · [docs/protocol-v0.2.md](docs/protocol-v0.2.md).

---

## Workspace Layout

```text
packages/
├── protocol/      # Isomorphic protocol core (zero Node deps: JCS, Merkle, OTS, Bitcoin PoW, Git commit, schemas)
├── renderer/      # Pure-function static light/dark SVG renderer (receipt, github, emission, rail)
├── verifier-node/ # Shared Node Sigstore + OTS + web-flow + ledger verifier (collector & CLI)
├── verifier-web/  # Browser-safe WebCrypto verifier in differential parity with verifier-node
├── collector/     # GitHub PR collector, Sigstore signer, OTS/receipt manager, orphan-branch publisher
└── cli/           # Standalone single-package developer CLI (`@gitreceipt/cli`)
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

## License

Released under the [MIT License](./LICENSE).
