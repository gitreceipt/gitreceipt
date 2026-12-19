<div align="center">

# GitReceipt

<details>
<summary><strong>简体中文 · 展开快速入门和四套主题预览</strong></summary>

<div align="left">

GitReceipt 把你在外部公开仓库中已合并的 PR 做成一张 GitHub 个人主页卡片。GitHub Actions 会定时更新卡片，无需个人访问令牌。你还可以下载签名快照，离线验证贡献记录。

**安装中文卡片**（需 Node.js 22.22.2 或更高版本）

当前版本尚未发布。待 npm 发布 `0.2.0` 后，进入本地的 GitHub 个人主页仓库（仓库名与用户名相同），在默认分支上运行以下命令。

```bash
npx gitreceipt@0.2.0 init --locale=zh-CN
git add .github/workflows/gitreceipt.yml README.md
git commit -m "chore: configure GitReceipt"
git push
```

推送后首次同步会自动启动。等 `GitReceipt Sync` 运行成功，刷新个人主页即可看到卡片。默认使用下方的小票主题，想换样式可在初始化命令后加上 `--theme=github`、`--theme=emission` 或 `--theme=rail`。

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/previews/receipt-dark.zh-CN.svg" />
  <img alt="GitReceipt 中文小票预览" src="docs/assets/previews/receipt-light.zh-CN.svg" />
</picture>

<details>
<summary>GitHub 原生卡片 · <code>github</code></summary>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/previews/github-dark.zh-CN.svg" />
  <img alt="GitReceipt 中文GitHub 原生卡片预览" src="docs/assets/previews/github-light.zh-CN.svg" />
</picture>

</details>

<details>
<summary>光谱卡片 · <code>emission</code></summary>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/previews/emission-dark.zh-CN.svg" />
  <img alt="GitReceipt 中文光谱卡片预览" src="docs/assets/previews/emission-light.zh-CN.svg" />
</picture>

</details>

<details>
<summary>分栏账本 · <code>rail</code></summary>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/previews/rail-dark.zh-CN.svg" />
  <img alt="GitReceipt 中文分栏账本预览" src="docs/assets/previews/rail-light.zh-CN.svg" />
</picture>

</details>

[单独打开完整中文文档 ↗](./README.zh-CN.md)

</details>

**Show the world where your pull requests landed.**

Static light & dark GitHub Profile README cards for your merged external pull requests — zero PAT, zero `main` branch clutter, and independently verifiable offline.

[Quickstart](#quickstart) · [Manual YAML](#no-nodejs-manual-yaml-setup) · [AI Install](#option-b--ai-install-claude-code--cursor--codex--antigravity) · [Themes](#four-native-svg-themes) · [Browser Verifier](#zero-backend-browser-verifier--5-layer-proof-chain) · [Protocol v0.2](docs/protocol-v0.2.md) · [Security & Non-Goals](#trust-assumptions--non-goals)

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/previews/receipt-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/previews/receipt-light.svg" />
  <img alt="GitReceipt archival thermal receipt card preview" src="docs/assets/previews/receipt-light.svg" />
</picture>

</div>

> **Pre-Launch Status (`v0.2 Full-Proof`):** Canonical repository [`gitreceipt/gitreceipt`](https://github.com/gitreceipt/gitreceipt) is currently private during final pre-launch verification; npm publishing and GitHub Pages (`https://gitreceipt.github.io/gitreceipt/`) activate upon public launch.

GitReceipt generates self-contained light/dark SVG cards for your GitHub Profile README from your merged public external pull requests. Everything lives on an isolated orphan branch (`gitreceipt-data`) powered by a scheduled GitHub Action — no dynamic stats server to 502, no Personal Access Tokens, and zero commits touching `main`. Every snapshot is cryptographically signed and verifiable right in your browser or offline via CLI.

---

## Quickstart

Both paths produce the exact same `.github/workflows/gitreceipt.yml` and `README.md` card block, using only the built-in `GITHUB_TOKEN` and GitHub Actions OIDC (`id-token: write`).

### Option A — Manual Install (CLI)

Requires **Node.js >= 22.22.2**:

```bash
cd <login>/<login>
npx gitreceipt@0.2.0 init
git add .github/workflows/gitreceipt.yml README.md
git commit -m "chore: configure GitReceipt"
git push
```

Pushing `.github/workflows/gitreceipt.yml` to the default branch immediately triggers the first `GitReceipt Sync` run via `push.paths`—no manual workflow dispatch or PAT required. By default, GitReceipt collects only public external `MERGED` pull requests (`include_stats_only: false`; unmerged merge-rate statistics are opt-in).

| Command | Purpose |
|---|---|
| `npx gitreceipt@0.2.0 init` | Idempotently write `.github/workflows/gitreceipt.yml` and inject the `<!-- GITRECEIPT:START/END -->` card block into `README.md` (add `--yes`, `--theme=receipt\|github\|emission\|rail`, `--include-stats-only`, `--no-origin-receipt`, or `--dependabot`). |
| `npx gitreceipt@0.2.0 doctor` | Check workflow permissions, collector SHA pin, `gitreceipt-data` branch, 45-day freshness, 60-day schedule inactivity, OTS pending age (>24h), calendar reachability, and `include_origin_receipt`. |
| `npx gitreceipt@0.2.0 verify <target>` | Verify a local directory, downloaded `snapshot-bundle.json`, single-record export, or GitHub `<login>` against independent trust roots (add `--offline`, `--diff <file>`, `--pin-head <file>`, or `--json`). |
| `npx gitreceipt@0.2.0 export <recordId> --out proof.json` | Export a self-contained single-record `v0.2` proof JSON with RFC 6962 `merklePath`, Head `.ots` proof, and `web-flow` receipt. |
| `npx gitreceipt@0.2.0 archive` | Download `.diff` files locally outside GitHub (`~/.gitreceipt/archive/<userId>/`) and verify heterogeneous triple hashes without uploading anything. |
| `npx gitreceipt@0.2.0 retract <recordId> --reason=privacy` | Remove a record from the active ledger and write a pending tombstone (`ledger/tombstones/<id>.json`) to prevent future re-collection (does not erase historical Git commits unless the orphan branch is rewritten). |

- **Initialize or update.** Use `--include-stats-only --show-stats` together to show unsigned merge statistics. To intentionally replace a customized workflow, review it first and pass `--overwrite-workflow` with all desired settings. The CLI snippet selects a compact receipt at viewport widths up to 540px, including for wide themes.
- **Verify.** Username lookup checks the current GitHub account ID against the snapshot. An explicit `owner/repo` in the CLI can point to a mirror. For offline checks, use a downloaded file with `verify --offline`. Run `doctor --offline` to inspect only local files and Git refs.
- **Keep or retract.** Archive writes changed or unverified diffs separately to preserve verified copies. Run `retract` in a separate working copy of `gitreceipt-data` (or pass `--dir <path>`), then review, commit and push those changes to that branch. The next sync signs the updated ledger. Earlier Git commits and downloaded copies remain.

#### No Node.js? Manual YAML Setup

<details>
<summary>Copy-paste setup directly in the GitHub web UI (no local CLI required)</summary>

1. In your `<login>/<login>` repository, create `.github/workflows/gitreceipt.yml` (replace `<pinned-40-char-sha>` with the published `v0.2.0` release commit SHA from [GitHub Releases](https://github.com/gitreceipt/gitreceipt/releases)):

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
    uses: gitreceipt/gitreceipt/.github/workflows/sync.yml@<pinned-40-char-sha> # v0.2.0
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

3. Commit both files to your default branch. The first sync runs automatically and creates the isolated `gitreceipt-data` orphan branch.

</details>

### Option B — AI Install (Claude Code / Cursor / Codex / Antigravity)

Paste this prompt into your AI coding assistant inside your `<login>/<login>` profile repository:

```text
Follow https://raw.githubusercontent.com/gitreceipt/gitreceipt/main/docs/llms-install.md
(v0.2.0, Document-SHA256: 85e6b123cabe1fa3d962aac4b3bd0f3bdf81d7326b703d398123db72f16fd17a)
to set up GitReceipt in this GitHub profile repository. Verify the document hash before
editing, never ask for a PAT or Secrets, never write data files to main, keep the SHA-pinned
official workflow reference, and run `npx gitreceipt@0.2.0 doctor` after pushing.
```

**Built-in Agent Guardrails ([docs/llms-install.md](docs/llms-install.md)):**
- **Zero PAT / Zero Secrets:** Strictly `contents: write` and `id-token: write` (never `actions: write` or `write-all`).
- **No `main` data files:** Never creates `cards/`, `ledger/`, `proofs/`, or `*.svg` on the default branch.
- **SHA-pinned official workflow:** Locks `gitreceipt/gitreceipt/.github/workflows/sync.yml@<40-char-sha> # v0.2.0` (never `@main`).
- **Idempotent non-interactive setup:** Uses `npx gitreceipt@0.2.0 init --yes` and verifies the canonical body `Document-SHA256` (`85e6b123cabe1fa3d962aac4b3bd0f3bdf81d7326b703d398123db72f16fd17a`).
- **Post-push health check:** Audits `git status`, waits for `gitreceipt-data`, and runs `npx gitreceipt@0.2.0 doctor`.

---

## Four Native SVG Themes

All four themes and the compact card support English (default) and Simplified Chinese in light and dark modes. Run `npx gitreceipt@0.2.0 init --theme=rail --locale=zh-CN` for a new installation. To switch an existing card, set `locale: zh-CN` under `jobs.sync.with` and sync. The image URLs and signed ledger stay the same. Expand **简体中文** at the top of this page to preview all four themes in Chinese.

Every theme ships paired light and dark static SVGs tuned for GitHub's `#ffffff` and `#0d1117` README canvases at WCAG 2.1 AA (`>= 4.5:1`) contrast—pure system typography, authored SVG star `<path>` icons, zero external fonts, and zero nested KPI boxes. Select your theme in `.github/workflows/gitreceipt.yml`:

```yaml
jobs:
  sync:
    uses: gitreceipt/gitreceipt/.github/workflows/sync.yml@<pinned-40-char-sha> # v0.2.0
    with:
      theme: receipt # receipt (default) | github | emission | rail
```

### `receipt` *(Default Flagship — `348px` Archival Thermal Slip)*
Pick **`receipt`** for immediate shareability: sawtooth thermal paper, itemized PR ledger, crimson/coral Sigstore + `BTC #height` attestation stamp, and a visual barcode derived from the signed Head digest.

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

To **share one PR**, load a real snapshot, expand the PR, and choose **Download PR proof**. The browser saves a JSON file with that record, the signed ledger head, its Merkle path and any matching timestamp proof, block header and GitHub receipt. Other PR records and local patches stay out of the file. To verify it offline, choose **Local BTC check** and drop it back into the verifier, or run `gitreceipt verify <file> --offline` with the CLI installed.

The download is available when the signature, collector policy and ledger checks pass and no evidence is invalid. A **Partial** result can still establish snapshot membership while Bitcoin confirmation is pending, absent or checked offline. **JSON report** saves the verification results separately.

Every verification—whether run offline via `npx gitreceipt@0.2.0 verify` or client-side in `apps/verifier` (target URL: `https://gitreceipt.github.io/gitreceipt/?u=<login>` once public, or global drag-and-drop for offline `snapshot-bundle.json` / single-record exports)—runs with zero backend servers and uses the verifier's own bundled Sigstore Trusted Root, collector policy, and `web-flow` keyring:

1. **Sigstore Bundle v0.3 & 5-Claim Fulcio V2 OIDC:** Verifies the Fulcio certificate chain, ECDSA-P256 DSSE signature over `ledger/head.json`, Rekor v1/v2 transparency log inclusion and/or RFC 3161 TSA timestamp, and all 5 Fulcio V2 OIDC extensions (GitHub Actions issuer `.8`, allowlisted `sync.yml` URI `.9` and commit SHA `.10`, `github-hosted` runner `.11`, `repository_owner_id === contributor.userId` `.17`, and ±30-minute `trustedTime` window).
2. **RFC 6962 §2.1 Merkle Tree & Hash-Chained Ledger Head:** Recomputes `leafDigest = sha256(JCS(statement))` for every record (or verifies the RFC 6962 `merklePath` for single-record exports), checks `recordsMerkleRoot`, `manifestSha256`, `indexSha256`, and `tombstonesSha256`, and checks `--pin-head` chains for unrecorded shrinkage.
3. **OpenTimestamps Bitcoin Anchoring (`proofs/head-<seq>.ots` + `proofs/headers/<height>.json`):** Replays `.ots` operations from `headDigest = sha256(JCS(head.bundle))` to the 80-byte Bitcoin block header's Merkle root, verifies Proof-of-Work (`dSHA256(header) <= target(nBits)`), and cross-checks `blockHash` at `height` across ≥ 2 explorers (`mempool.space`, `blockstream.info`) for `confirmed` (`overallGrade: "verified"`), or `confirmed_offline` (`partial`) with `--offline`. Upgrading proofs never re-signs `head.json` (`signatureCalls === 0`).
4. **GitHub `web-flow` GPG Origin Receipts (`ledger/receipts/<recordId>.json`):** When present, reconstructs the raw Git commit object with `gpgsig`, verifies its SHA-1 equals `statement.mergeCommitSha`, and verifies the OpenPGP signature against GitHub's bundled `web-flow` keyring (`RSA-4096` current, `RSA-2048` pre-`2024-01-16` legacy). Absent receipts report `absent` and never invalidate a record.
5. **Differential Browser / Node Parity:** `@gitreceipt/verifier-web` (pure WebCrypto inside a Web Worker, zero Node built-ins) produces deep-equal verification reports to `@gitreceipt/verifier-node`.

---

## Trust Assumptions & Non-Goals

- **What GitReceipt proves:** At `capturedAt` (±30 min of Sigstore `trustedTime`), an allowlisted official collector running on a `github-hosted` runner observed the predicate facts from `https://api.github.com` for immutable `userId === repository_owner_id` and signed `ledger/head.json` via Sigstore (and when Bitcoin-anchored, that snapshot existed strictly prior to the Bitcoin block time).
- **What GitReceipt does NOT prove:** GitHub API truthfulness, code quality or impact, human identity uniqueness across accounts, historical merge time of backfilled PRs (`BACKFILLED_RECORD`), or ledger completeness/freshness across time.
- **Default collection scope & retraction boundaries:** By default, GitReceipt collects strictly public external `MERGED` pull requests (`include_stats_only: false`; unmerged/merge-rate statistics are opt-in and omitted unless explicitly enabled). Running `gitreceipt retract` removes a record from the active ledger and writes a tombstone to prevent future re-collection, but does **not** erase historical Git commits unless the orphan `gitreceipt-data` branch is rewritten.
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

## License

Released under the [MIT License](./LICENSE).
