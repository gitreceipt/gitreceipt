<div align="center">

# GitReceipt

**English** · [简体中文](./README.zh-CN.md)

**Show the world where your pull requests landed.**

Static light & dark GitHub Profile README cards for your merged external pull requests — no token, no `main` branch clutter, and independently verifiable offline.

[2026 Wrapped](https://gitreceipt.org/?wrapped=2026) · [Quickstart](#quickstart) · [Themes](#themes) · [Why You Can Trust It](#why-you-can-trust-it) · [Browser Verifier](https://gitreceipt.org/) · [Protocol Docs](docs/protocol-v0.2.md)

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/previews/receipt-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/previews/receipt-light.svg" />
  <img alt="GitReceipt card preview" src="docs/assets/previews/receipt-light.svg" />
</picture>

</div>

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

Help me pick from the 6 themes & customization presets in the guide first (or default to `--theme=receipt`), follow all safety rules, and run `npx @gitreceipt/cli@0.3.0 doctor` after pushing.
```

All setup steps, theme templates, minimal permissions (`contents: write`, `id-token: write`), and safety guardrails live in [docs/llms-install.md](docs/llms-install.md) (`Document-SHA256`: `03d39e537ad5702caef0d52564e51578dea976509525d907fa1dc3ec1011ec6b`).

</details>

<details>
<summary><strong>Manual Install (CLI)</strong> — Node.js &gt;= 22.22.2</summary>

<br />

```bash
cd <login>/<login>
npx @gitreceipt/cli@0.3.0 init
git add .github/workflows/gitreceipt.yml README.md
git commit -m "chore: configure GitReceipt"
git push
```

Pushing triggers the first sync automatically and writes generated cards to the isolated `gitreceipt-data` branch. Only public external merged PRs are collected by default (`include_stats_only: false`).

| Command | Purpose |
|---|---|
| `npx @gitreceipt/cli@0.3.0 init` | Write `.github/workflows/gitreceipt.yml` and insert the `<!-- GITRECEIPT:START/END -->` card block into `README.md` (`--yes`, `--theme=receipt\|portfolio\|stamp\|github\|emission\|rail`, `--locale=zh-CN`, `--accent=<color>`, `--featured=0-5`, `--pin-prs=<refs>`, `--with-featured-links`, `--year=YYYY`, `--org=<orgs>`, `--lang=<langs>`, `--title="..."`, `--include-stats-only`, `--no-origin-receipt`, `--dependabot`). |
| `npx @gitreceipt/cli@0.3.0 doctor` | Check workflow permissions, collector SHA pin, `gitreceipt-data` branch, freshness, and OTS status (`--offline`). |
| `npx @gitreceipt/cli@0.3.0 verify <target>` | Verify a GitHub `<login>`, local directory, `snapshot-bundle.json`, or single-record export (`--offline`, `--diff <file>`, `--pin-head <file>`, `--json`). |
| `npx @gitreceipt/cli@0.3.0 export <recordId> --out proof.json` | Export a self-contained single-record offline proof JSON. |
| `npx @gitreceipt/cli@0.3.0 archive` | Download and verify `.diff` files locally outside GitHub (`~/.gitreceipt/archive/<userId>/`). |
| `npx @gitreceipt/cli@0.3.0 retract <recordId> --reason=privacy` | Remove a record from the active ledger and write a tombstone (run in a checkout of `gitreceipt-data` or pass `--dir <path>`; historical Git commits remain unless rewritten). |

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
    uses: gitreceipt/gitreceipt/.github/workflows/sync.yml@c53161c604126e43cbc8395f754b33b3962fe95f # v0.3.0
    with:
      theme: receipt
      include_stats_only: false
      include_origin_receipt: true
```

2. Add this card block to your `<login>/<login>` `README.md` (replace `<login>` with your GitHub username):

```html
<!-- GITRECEIPT:START -->
<p align="center">
  <a href="https://gitreceipt.org/?u=<login>">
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

<details>
<summary><strong>Upgrading an existing setup</strong> — Dependabot, CLI, or manual SHA bump</summary>

<br />

Older collector releases remain verifiable while active in the policy, so existing cards keep working until you upgrade. When a new version ships, update your `<login>/<login>` repository in any of three ways:

- **Automatic via Dependabot (recommended):** Pass `--dependabot` during `init` (or add a `github-actions` rule in `.github/dependabot.yml`). Because `.github/workflows/gitreceipt.yml` preserves the `# v0.3.0` version comment beside the pinned commit SHA, Dependabot opens upgrade PRs automatically.
- **Via CLI (idempotent):** Re-run the newer CLI inside `<login>/<login>` (include `--overwrite-workflow` plus your options if customized; your schedule minute and `gitreceipt-data` ledger stay intact):

```bash
cd <login>/<login>
npx @gitreceipt/cli@0.3.0 init --overwrite-workflow
git add .github/workflows/gitreceipt.yml README.md
git commit -m "chore: upgrade GitReceipt to v0.3.0"
git push
```

- **Web UI / Manual YAML:** Replace the `uses:` line in `.github/workflows/gitreceipt.yml` with the pinned 40-character SHA and `# vX.Y.Z` tag from the [latest GitHub Release](https://github.com/gitreceipt/gitreceipt/releases/latest) and commit.

</details>

---

## Themes

All **six themes** ship paired light & dark static SVGs in English (`en`) and Simplified Chinese (`zh-CN`), with custom accent colors (`--accent`), featured & pinned PR spotlights (`--featured` / `--pin-prs` / `--with-featured-links`), and year/org/language slices (`--year`, `--org`, `--lang`). Defaults to the `receipt` card shown above. [Preview in Chinese](./README.zh-CN.md#六套主题) · [Live Card Studio & Theme Gallery](https://gitreceipt.org/) · [Contribute a Theme PR](docs/THEMES.md).

### `portfolio`

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/previews/portfolio-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/previews/portfolio-light.svg" />
  <img alt="GitReceipt portfolio theme preview" src="docs/assets/previews/portfolio-light.svg" />
</picture>

### `stamp`

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/previews/stamp-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/previews/stamp-light.svg" />
  <img alt="GitReceipt stamp theme preview" src="docs/assets/previews/stamp-light.svg" />
</picture>

<details>
<summary><strong>More themes</strong> (<code>github</code> · <code>emission</code> · <code>rail</code>)</summary>

<br />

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

</details>

---

## Why You Can Trust It

Every card is backed by a public signed snapshot. Click any card to inspect and verify it locally in the [browser verifier](https://gitreceipt.org/), or verify exported files offline via CLI:

- **No local spoofing** — Only accepts snapshots signed by the official workflow on GitHub for the matching account
- **Tamper-evident** — Every sync is signed and logged publicly; changing even one character fails verification
- **Share a single PR** — Export proof for one contribution alone without exposing the rest of your history
- **Proof of time** — Snapshot digests are stamped via free, open-source OpenTimestamps proofs, showing the record existed before that time
- **Merge origin check** — GitHub-merged PRs carry an extra check against GitHub's official GPG key (optional)

> Full cryptographic specification, single-PR proof format, and threat model live in the technical docs: [Protocol v0.2](docs/protocol-v0.2.md) · [Core Security Spec v0.1](docs/protocol-v0.1.md).

### What it does not claim

- **Snapshot membership, not completeness** — Proves the listed PRs are genuine; never grades code or claims no other PRs exist.
- **Public external merged PRs by default** — No vanity scores; historical PRs merged before installation are clearly marked as backfill.
- **Retraction boundary** — Hiding a PR removes it from future cards, but does not automatically erase past Git commit history.

---

<details>
<summary><strong>Developers &amp; Technical Docs</strong> — Protocol specs, workspace layout, and local development</summary>

<br />

### Documentation Index

- Open Protocol Specification (`v0.2 Full-Proof`): [docs/protocol-v0.2.md](docs/protocol-v0.2.md)
- Open Protocol Specification (`v0.1-lite` Core): [docs/protocol-v0.1.md](docs/protocol-v0.1.md)
- Design System Specification: [DESIGN.md](DESIGN.md)
- Community Theme & Art PR Guide: [docs/THEMES.md](docs/THEMES.md)
- AI Agent Setup Protocol: [docs/llms-install.md](docs/llms-install.md)

### Workspace Layout

```text
packages/
├── protocol/      # Isomorphic protocol core (zero Node deps)
├── renderer/      # Pure-function static light/dark SVG renderer
├── verifier-node/ # Shared Node verifier (collector & CLI)
├── verifier-web/  # Browser-safe WebCrypto verifier
├── collector/     # GitHub PR collector, signer, anchor & orphan-branch publisher
└── cli/           # Standalone developer CLI (`@gitreceipt/cli`)
apps/
└── verifier/      # Zero-backend static homepage + browser verifier (GitHub Pages)
```

### Local Development

Requires **Node.js >= 22.22.2** and **Corepack** (`pnpm@12.30.1`):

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

</details>

## Security & Contributing

- **Security:** Please report vulnerabilities privately via [SECURITY.md](./SECURITY.md) instead of opening a public issue.
- **Contributing:** See [CONTRIBUTING.md](./CONTRIBUTING.md) for local setup and project scope guidelines.
- **Community:** Early feedback and open-source sharing on [LINUX DO](https://linux.do).

## License

Released under the [MIT License](./LICENSE).

*GitReceipt is an independent open-source project and is not affiliated with, endorsed by, or sponsored by GitHub, Inc. or the Git project.*
