# GitReceipt AI Agent Installation Protocol (`llms-install.md`)

> **Document-Version:** `0.3.0` (`v0.2-full-proof`, Stage 3 / P2)
> **Canonical-Repository:** `https://github.com/gitreceipt/gitreceipt`
> **Release-Tag:** `v0.3.0`
> **Document-SHA256:** `03d39e537ad5702caef0d52564e51578dea976509525d907fa1dc3ec1011ec6b`
> **Integrity Note:** `Document-SHA256` is the SHA-256 hex digest of the canonical body below this metadata header block, stamped and verified via `node scripts/release.mjs stamp-llms --version v0.3.0 --check`. The copy hosted at `https://raw.githubusercontent.com/gitreceipt/gitreceipt/main/docs/llms-install.md` MUST match the exact SHA-256 of `docs/llms-install.md` in signed git tag `v0.3.0`.

This document is a deterministic, zero-ambiguity installation protocol for AI coding assistants (Claude Code, Cursor, Codex, etc.) configuring **GitReceipt** in a user's GitHub profile repository.

---

## 1. Preflight Checklist (Execute Before Any Edits)

Run these read-only checks first:

1. **Verify Git working tree:**
   ```bash
   git rev-parse --is-inside-work-tree
   git branch --show-current
   git status --porcelain
   ```
   - Confirm the repository is clean (`git status --porcelain` is empty). If there are uncommitted changes, **STOP** and ask the user how to proceed before modifying any files.
   - Confirm the active branch matches the repository default. Check `git symbolic-ref --short refs/remotes/origin/HEAD` or confirm the branch on GitHub.

2. **Verify GitHub profile repository (`<username>/<username>`):**
   ```bash
   git remote get-url origin
   ```
   - Parse `<owner>/<repo>` from `origin`.
   - If `owner.toLowerCase() !== repo.toLowerCase()`, warn the user that this is **not** their GitHub profile repository (`<owner>/<owner>`) and ask for explicit confirmation before continuing.

3. **Check local tooling:**
   ```bash
   node --version   # Path A requires Node.js >= 22.22.2
   gh --version     # Optional, used for post-push run verification
   gh auth status   # Optional
   ```

---

## 2. Hard Guardrails (NEVER Violate)

You MUST obey every guardrail below without exception:

- **NO Personal Access Tokens (PAT) or Secrets:**
  - NEVER ask the user to create or paste a PAT.
  - NEVER add repository Secrets or `secrets:` blocks to `.github/workflows/gitreceipt.yml`.
  - GitReceipt runs exclusively on the built-in `GITHUB_TOKEN` and GitHub Actions OIDC (`id-token: write`).
- **NO altering the official Reusable Workflow source or stripping version pins/comments:**
  - NEVER point `jobs.sync.uses` at any repository other than `gitreceipt/gitreceipt/.github/workflows/sync.yml@...`.
  - NEVER replace a pinned 40-character release commit SHA with a mutable branch like `@main`.
  - ALWAYS preserve the trailing `# v0.3.0` version comment on the `uses:` line (required for Dependabot compatibility).
- **NO data files on `main` (or `master`):**
  - NEVER create `cards/`, `ledger/`, `proofs/`, `*.svg`, `*.ots`, `manifest.json`, `index.json`, or `snapshot-bundle.json` on the default branch.
  - All SVG cards, signed Ledger Heads, OpenTimestamps proofs, `web-flow` receipts, and offline snapshot bundles are written exclusively by `github-actions[bot]` to the orphan branch `gitreceipt-data`.
  - Only enable `sync_readme_featured: true` (`--with-featured-links`) when the user explicitly opts in to auto-updating the collapsible `<!-- GITRECEIPT:FEATURED:START/END -->` PR links block inside `README.md`.
- **NO `actions: write` or `write-all` permissions:**
  - `.github/workflows/gitreceipt.yml` MUST request ONLY:
    - `contents: write`
    - `id-token: write`
  - NEVER add `actions: write` or `permissions: write-all`.
- **NO unsolicited extra files:**
  - NEVER create `.github/dependabot.yml` unless the user explicitly asks for Dependabot (`--dependabot`).
- **NO fake/keepalive commits to `main`:**
  - NEVER install keepalive actions or push dummy commits to `main` to bypass GitHub's 60-day schedule auto-disable.

---

## 2.5 Choosing a Theme & Template (Help the User Pick When Unspecified)

GitReceipt ships **6 pure-SVG light/dark themes** (`en` and `zh-CN`), custom accent colors, featured PR spotlights, and thematic filters:

| Theme | Width | Visual Style | Best For |
| :--- | :--- | :--- | :--- |
| `receipt` *(default)* | `348px` | Archival thermal paper slip with sawtooth edge & visual barcode | Classic compact signature look |
| `portfolio` | `780px` | 30-second OSS PR dossier showing real PR titles, `+add/-del`, stars & language bars | Resumes, job hunting, highlighting concrete engineering impact |
| `stamp` | `380px` | Vintage commemorative postage stamp with scalloped perforations & circular postmark | Collectible compact art card |
| `github` | `780px` | Native GitHub Primer Box list | Seamless blend with GitHub's native UI |
| `emission` | `780px` | Calibrated language wavelength spectrograph | Polyglot / data-visualization aesthetic |
| `rail` | `780px` | Minimalist Swiss two-column hairline ledger | Clean editorial profile READMEs |

**How to handle template selection:**
- **If the user already supplied explicit flags** (for example copied directly from the `gitreceipt.org` Card Studio, such as `--theme=portfolio --accent=cobalt --with-featured-links`), apply them verbatim without asking redundant questions. If `.github/workflows/gitreceipt.yml` already exists in their repository, pass `--overwrite-workflow` together with all requested flags so the new style takes effect immediately while preserving their cron minute and `gitreceipt-data` history.
- **If the user did NOT specify a theme or asked you to help pick one:**
  1. Check `README.md` to infer preferred language (`en` vs `zh-CN`) and layout density (compact vs wide).
  2. Offer **one concise choice** before running `init`, e.g.:
     - **Option 1 — Classic Receipt:** `--theme=receipt`
     - **Option 2 — Portfolio Dossier + Clickable PR Links:** `--theme=portfolio --featured=3 --with-featured-links`
     - **Option 3 — Commemorative Stamp:** `--theme=stamp --accent=vermilion --featured=2`
     - **Option 4 — Native / Minimalist / Spectrograph:** `--theme=github` | `rail` | `emission`
     - Optional add-ons: custom accent (`vermilion|cobalt|emerald|amber|violet|slate|#rrggbb`), custom subtitle (`--title`), pinned PRs (`--pin-prs=owner/repo#123`), or focused slices (`--year=2026`, `--lang=Rust`, `--org=vercel`).
  3. If the user asks you to "just pick the best default" or run non-interactively (`--yes`), pick `--theme=portfolio --featured=3` for engineering-focused profiles or `--theme=receipt` for compact profiles.

---

## 3. Installation — Path A (Primary: Node.js >= 22.22.2 Available)

Run the exact version-pinned non-interactive CLI command:

```bash
npx @gitreceipt/cli@0.3.0 init --yes --theme=receipt
```

Optional user-requested flags (only include if requested by the user):
- `--theme=receipt` | `--theme=portfolio` | `--theme=stamp` | `--theme=github` | `--theme=emission` | `--theme=rail` (default: `receipt`)
- `--locale=en` | `--locale=zh-CN` (card language, default English. Use `zh-CN` when the user requests Simplified Chinese cards. Applies to every theme and the narrow screen variant.)
- `--accent=<preset|#rrggbb>` (accent color preset `vermilion|cobalt|emerald|amber|violet|slate` or lowercase 6-digit hex `#rrggbb`)
- `--featured=<0-5>` (highlight N standout merged PR titles on the card; defaults to `3` on `portfolio`, `0` on other themes unless `--pin-prs` or `--with-featured-links` is set; also generates `cards/featured-prs.md` on `gitreceipt-data`)
- `--pin-prs=<owner/repo#num,...>` (up to 5 comma-separated verified PR references to spotlight first)
- `--with-featured-links` (opt-in: inserts `<!-- GITRECEIPT:FEATURED:START/END -->` collapsible `<details>` PR links below the README card and sets `sync_readme_featured: true` so Actions updates it only when featured PRs change)
- `--year=<YYYY>` (filter card display to a single merge year, e.g. `2026`; underlying ledger still collects and signs all years)
- `--org=<org1,org2>` (filter card display to specific external GitHub organizations/owners; disclosed honestly on the card)
- `--lang=<Lang1,Lang2>` (filter card display to specific primary languages, e.g. `Rust,TypeScript`; disclosed honestly on the card)
- `--title="<text>"` (custom card subtitle/tagline, max 48 characters)
- `--min-stars=<n>` (integer >= 0, default: `0`)
- `--top-repos=<1-20>` (default: `5`)
- `--no-exclude-self-merged` (default excludes self-merged PRs from card display)
- `--exclude-repo-ids=<id1,id2>` (comma-separated numeric repository IDs)
- `--include-stats-only` (opt-in: collect external OPEN/CLOSED PR metadata into unsigned `ledger/stats-only.json`; default: `false` — default collection is strictly public external `MERGED` PRs)
- `--show-stats` (displays unsigned merge rate & median merge time with explicit unsigned label; requires `--include-stats-only`; default: `false`)
- `--no-origin-receipt` (skip collecting GitHub `web-flow` GPG commit receipts into `ledger/receipts/*.json`; default collects them)
- `--no-readme` (skip editing `README.md`)
- `--overwrite-workflow` (only to intentionally replace a customized workflow after reviewing it, with all desired options supplied)
- `--dependabot` (explicitly opt into `.github/dependabot.yml` for weekly `github-actions` updates)

> `npx @gitreceipt/cli@0.3.0 init` is idempotent: re-running updates `.github/workflows/gitreceipt.yml` and replaces only the `<!-- GITRECEIPT:START --> ... <!-- GITRECEIPT:END -->` block in `README.md` without duplicating markers.

---

## 4. Installation — Path B (Fallback: Node.js Unavailable)

If Node.js >= 22.22.2 is not installed, create/update the two files below verbatim.

### 4.1 `.github/workflows/gitreceipt.yml`

For a custom default branch, replace `[main, master]` with a list containing the actual branch name. Replace `<MINUTE>` with a random integer from `0` to `59` (do NOT hardcode `0` to avoid thundering-herd load). Once the official `v0.3.0` release tag is published, replace `<PINNED_40_CHAR_RELEASE_SHA_OR_v0.3.0>` with the audited 40-character `C_release` commit SHA from `https://github.com/gitreceipt/gitreceipt/releases/tag/v0.3.0` while keeping `# v0.3.0`.

```yaml
name: GitReceipt Sync

on:
  push:
    branches: [main, master]
    paths:
      - '.github/workflows/gitreceipt.yml'
  schedule:
    - cron: '<MINUTE> 2 * * *' # Randomized minute to avoid thundering herd
  workflow_dispatch:

permissions:
  contents: write
  id-token: write

jobs:
  sync:
    uses: gitreceipt/gitreceipt/.github/workflows/sync.yml@<PINNED_40_CHAR_RELEASE_SHA_OR_v0.3.0> # v0.3.0
    with:
      theme: receipt # receipt | portfolio | stamp | github | emission | rail
      locale: en # use zh-CN for Simplified Chinese cards
      min_stars: 0
      top_repos: 5
      exclude_self_merged: true
      show_stats: false
      # Optional customization inputs (uncomment as needed):
      # accent: 'cobalt' # vermilion|cobalt|emerald|amber|violet|slate|#rrggbb
      # featured_prs: '3' # 0-5 highlighted PR titles (defaults to 3 on portfolio)
      # pin_prs: 'owner/repo#123' # up to 5 comma-separated PR refs
      # year: '2026' # filter card display to a single merge year
      # orgs: 'vercel,rust-lang' # filter card display by external orgs
      # languages: 'Rust,TypeScript' # filter card display by primary language
      # title: 'Open-Source Highlights' # custom subtitle (max 48 chars)
      # sync_readme_featured: true # opt-in auto-update of <!-- GITRECEIPT:FEATURED:START/END -->
```

### 4.2 `README.md` Card Block

Replace `<owner>` and `<repo>` with the repository parsed from `origin`. If `<!-- GITRECEIPT:START -->` and `<!-- GITRECEIPT:END -->` already exist in `README.md`, replace only the text between them (inclusive); otherwise insert this block at the top of `README.md`:

```html
<!-- GITRECEIPT:START -->
<a href="https://github.com/<owner>/<repo>/tree/gitreceipt-data">
  <picture>
    <source media="(max-width: 540px) and (prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/<owner>/<repo>/gitreceipt-data/cards/compact-dark.svg" />
    <source media="(max-width: 540px)" srcset="https://raw.githubusercontent.com/<owner>/<repo>/gitreceipt-data/cards/compact-light.svg" />
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/<owner>/<repo>/gitreceipt-data/cards/summary-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/<owner>/<repo>/gitreceipt-data/cards/summary-light.svg" />
    <img alt="GitReceipt external merged PRs summary for <owner>" src="https://raw.githubusercontent.com/<owner>/<repo>/gitreceipt-data/cards/summary-light.svg" />
  </picture>
</a>
<p><sub><a href="https://gitreceipt.org/?u=<owner>">Verify this receipt</a> · <a href="https://raw.githubusercontent.com/<owner>/<repo>/gitreceipt-data/ledger/snapshot-bundle.json">Download offline snapshot</a></sub></p>
<!-- GITRECEIPT:END -->
```

---

## 5. Commit, Push & Post-Push Verification

1. **Audit changed files before committing:**
   ```bash
   git status --short
   git diff
   ```
   - Verify ONLY `.github/workflows/gitreceipt.yml` and `README.md` (plus `.github/dependabot.yml` ONLY if `--dependabot` was requested) appear in `git status`.
   - Confirm ZERO `cards/` or `ledger/` files exist on `main`/`master`.

2. **Commit and push:**
   ```bash
   git add .github/workflows/gitreceipt.yml README.md
   git commit -m "chore: configure GitReceipt profile card"
   git push
   ```
   - Pushing `.github/workflows/gitreceipt.yml` to the configured default branch immediately triggers the first `GitReceipt Sync` workflow run via the `push.paths` filter (no manual dispatch needed).

3. **Verify the first run, generated SVGs & signed snapshot:**
   - If `gh` CLI is installed and authenticated:
     ```bash
     gh run list --workflow=gitreceipt.yml --limit=1
     gh run watch
     ```
   - Verify the orphan branch `gitreceipt-data` now exists on `origin`:
     ```bash
     git ls-remote --heads origin gitreceipt-data
     ```
   - Verify both light and dark static SVG cards are served with valid `<svg` output:
     ```bash
     curl -fsSL "https://raw.githubusercontent.com/<owner>/<repo>/gitreceipt-data/cards/summary-light.svg" | head -c 200
     curl -fsSL "https://raw.githubusercontent.com/<owner>/<repo>/gitreceipt-data/cards/summary-dark.svg" | head -c 200
     ```
   - If Node.js is installed, run the built-in health check and snapshot verification:
     ```bash
     npx @gitreceipt/cli@0.3.0 doctor
     npx @gitreceipt/cli@0.3.0 verify <owner>
     ```

4. **Optional offline retention & management commands (Node.js >= 22.22.2):**
   - Download & triple-hash-verify local `.diff` archives outside GitHub: `npx @gitreceipt/cli@0.3.0 archive`
   - Export a self-contained single-record offline proof JSON (including Head `.ots` proof and `web-flow` receipt when present): `npx @gitreceipt/cli@0.3.0 export <recordId> --out proof.json`
   - Verify a downloaded `snapshot-bundle.json` or exported proof completely offline (no Bitcoin explorer lookups): `npx @gitreceipt/cli@0.3.0 verify snapshot-bundle.json --offline`
   - Retract a record from the active ledger via pending tombstone (does NOT erase historical Git commits unless the orphan branch is rewritten): `npx @gitreceipt/cli@0.3.0 retract <recordId> --reason=privacy --dir <data-branch-checkout>`. Run against a separate working copy of `gitreceipt-data`. Review the changes, then commit and push to that branch before the next sync.

---

## 6. Mandatory Disclosures to Communicate to the User

After setup completes, ALWAYS inform the user of these three operational realities:

1. **Minute-level caching (not real-time):** `raw.githubusercontent.com` and GitHub's camo image proxy cache SVGs for several minutes. Do NOT claim the profile card updates in real time.
2. **60-day schedule inactivity recovery:** GitHub may pause scheduled workflows (`state: disabled_inactivity`) on repositories with no activity for 60 days. Running `npx @gitreceipt/cli@0.3.0 doctor` detects this and prints `gh workflow enable gitreceipt.yml` to resume.
3. **External backup reminder (single failure domain):** By default, `gitreceipt-data` lives inside the user's own GitHub repository — the same failure domain as their GitHub account. Do NOT describe GitHub-only storage or the downloadable snapshot link as "backed up." Remind the user to periodically save `ledger/snapshot-bundle.json` (and run `npx @gitreceipt/cli@0.3.0 archive` if retaining `.diff` files) outside GitHub for independent offline verification.
