# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary users:** Open-source developers who maintain a public GitHub Profile README (`<username>/<username>`) and want visitors, peers, or recruiters to immediately see which external open-source repositories they have merged PRs into—without broken dynamic image servers, PATs, or contribution-graph pollution.
- **Secondary audiences:** Visiting developers discovering the card on a GitHub Profile (organic viral adoption) and technical reviewers/hiring managers verifying real external open-source contributions.

## Product Purpose

GitReceipt generates static, self-contained light/dark SVG cards embedded in GitHub Profile READMEs, backed by a zero-PAT, Sigstore-signed external merged PR ledger stored on an isolated orphan branch (`gitreceipt-data`). Success means a card that:
1. Feels completely native inside real GitHub Profile READMEs—never like a generic AI SaaS dashboard widget;
2. Carries immediate memorability and organic shareability so visiting developers want to install it too;
3. Lets users choose between distinct, purpose-built themes—each using its own natural aspect ratio (e.g., wide horizontal native README bands vs narrow vertical slips) to serve quiet native integration, shareable identity, or rigorous contribution review.

## Positioning

Unlike dynamic third-party GitHub stats servers that frequently 502, inflate vanity metrics, or require external backends, GitReceipt renders static SVGs directly inside the developer's own `gitreceipt-data` orphan branch and pairs them with a Sigstore-attested, offline-verifiable external PR ledger (`External Merged PRs` strictly separated from unsigned stats and disclosed whenever filtered).

## Operating Context

- Embedded inside GitHub Profile READMEs (`~896px` content column) via `<picture>` switching light (`#ffffff` GitHub canvas) and dark (`#0d1117` GitHub canvas) variants, proxied through GitHub `camo`.
- Viewed alongside existing profile banners, Markdown tables, shields badges, and GitHub's native pinned repositories and contribution graph.
- Users select a theme in `.github/workflows/gitreceipt.yml` (`with: theme: ...`) and can configure `min_stars`, `top_repos`, `exclude_self_merged`, `exclude_repo_ids`, and `show_stats`.

## Capabilities and Constraints

- **Hard platform constraints (GitHub `camo` SVG proxy):** 100% static self-contained SVG; strictly zero `<script>`, zero `<foreignObject>`, zero inline event attributes, zero external Web Fonts (`@font-face` / Google Fonts / external URLs), zero external images or `<a href>` inside the SVG (the outer Markdown `<a>` wraps the whole `<picture>`).
- **Mandatory factual labels & disclosures:**
  - Primary metric must be explicitly labeled **External Merged PRs** (never ambiguous "Contributions").
  - Sync freshness must display the last successful sync date (`Synced YYYY-MM-DD`, or `Backfilling X/Y` when incomplete)—never promise a static SVG self-expires to Stale.
  - Whenever display filters hide any collected/attested PR (`shownCount < activeTotal`), active filter conditions must be visibly disclosed in a restrained note.
  - Optional `show_stats: true` metrics (`mergeRate`, median merge time, open count) must carry an explicit unsigned-stats disclosure.
  - Upstream states (`archived`, `unavailable` for `gone`) must be clearly distinguishable without asserting deletion.
  - `<desc>` must carry sync metadata and optional `headSeq` + 8-char head digest prefix.
- **Anti-reference (user-rejected):** Box-in-box SaaS KPI widgets, generic rounded icon tiles, decorative progress bars, redundant status pills, and "AI dashboard" visual clichés.

## Brand Commitments

- Brand name: **GitReceipt** (`gitreceipt/gitreceipt`, `gitreceipt-data`, `https://gitreceipt.dev/*`).
- Voice: Grounded, factual, restrained engineering tone—never gamified grades (`A+`) or hype copy.

## Evidence on Hand

- Real live production ledger verified on `MiohalationM` (`4` external merged PRs across `pur1fying/blue_archive_auto_script` ★1.6k and `Kiramei/baas-tauri` ★15, Sigstore Rekor `logIndex: 4467291880`, `headSeq: 1`).
- Synthetic 5-repo showcase dataset covering `alive`, `archived`, `gone`, high-star (`132k`), low-star (`15`), filter disclosures, and optional unsigned stats.

## Product Principles

1. **Native to GitHub first, zero widget friction:** Never fight the host README page with heavy nested dashboard chrome.
2. **Each theme earns its own structure and aspect ratio:** Never ship color-swapped clones of one box layout.
3. **Truth before decoration:** Every visual mark carries real ledger data—never fake sparklines, arbitrary grades, or decorative progress meters.
4. **Quietly memorable and shareable:** Earn developer word-of-mouth through distinctive craft, typography, and authentic developer-culture forms.
