---
name: GitReceipt
description: Static, offline-verifiable GitHub external PR ledger cards rendered across four distinct SVG theme worlds.
colors:
  archival-stamp-crimson: "#b42318"
  archival-stamp-coral: "#f07167"
  github-merge-violet: "#8250df"
  github-merge-lavender: "#a371f7"
  emission-amber-gold: "#f5c451"
  emission-ochre-gold: "#8f5400"
  rail-cobalt-blue: "#0969da"
  rail-sky-blue: "#58a6ff"
  spectral-cyan: "#38bdf8"
  spectral-emerald: "#34d399"
  spectral-rose: "#fb7185"
  spectral-amber: "#f59e0b"
  thermal-paper: "#faf7f0"
  thermal-rule: "#ddd6c7"
  thermal-ink: "#1b1917"
  thermal-secondary: "#544f47"
  thermal-muted: "#686258"
  carbon-paper: "#151619"
  carbon-rule: "#2a2d34"
  carbon-ink: "#eae6dd"
  carbon-secondary: "#a5a9b4"
  carbon-muted: "#8b8f9a"
  github-canvas-light: "#ffffff"
  github-header-light: "#f6f8fa"
  github-border-light: "#d0d7de"
  github-divider-light: "#d8dee4"
  github-ink-light: "#1f2328"
  github-secondary-light: "#59636e"
  github-muted-light: "#6e7781"
  github-counter-fill-light: "#afb8c1"
  github-canvas-dark: "#0d1117"
  github-header-dark: "#161b22"
  github-border-dark: "#30363d"
  github-divider-dark: "#21262d"
  github-ink-dark: "#e6edf3"
  github-secondary-dark: "#8b949e"
  github-muted-dark: "#7d8590"
  github-counter-fill-dark: "#6e7681"
  lab-paper-light: "#f7f6f2"
  lab-band-light: "#efede6"
  lab-band-inner-light: "#f9f8f4"
  lab-border-light: "#dcd8ce"
  lab-divider-light: "#e4e0d5"
  lab-rail-light: "#b4afa2"
  lab-ink-light: "#18191c"
  lab-secondary-light: "#4b4942"
  lab-muted-light: "#646159"
  lab-slate-dark: "#0f1115"
  lab-band-dark: "#13161c"
  lab-band-inner-dark: "#0b0d11"
  lab-border-dark: "#252932"
  lab-divider-dark: "#1d2129"
  lab-rail-dark: "#3c4352"
  lab-ink-dark: "#e8e4dc"
  lab-secondary-dark: "#a3aab8"
  lab-muted-dark: "#868d9b"
  rail-ink-light: "#18181b"
  rail-divider-light: "#e4e4e7"
  rail-secondary-light: "#52525b"
  rail-muted-light: "#656d76"
typography:
  display:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif"
    fontSize: "44px"
    fontWeight: 700
    lineHeight: 1
    letterSpacing: "-1.5px"
  headline:
    fontFamily: "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace"
    fontSize: "15px"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "4px"
  title:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif"
    fontSize: "13.5px"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "0px"
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif"
    fontSize: "13px"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "0px"
  body-mono:
    fontFamily: "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace"
    fontSize: "10.5px"
    fontWeight: 400
    lineHeight: 1.4
    letterSpacing: "0px"
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.35
    letterSpacing: "0px"
  label-mono:
    fontFamily: "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace"
    fontSize: "9px"
    fontWeight: 400
    lineHeight: 1.3
    letterSpacing: "0.8px"
rounded:
  none: "0px"
  sm: "4px"
  md: "6px"
  pill: "9px"
spacing:
  tooth: "12px"
  inset-github: "18px"
  inset-receipt: "22px"
  inset-emission: "24px"
  row-emission: "23px"
  row-receipt: "24px"
  row-ledger: "30px"
  header-github: "44px"
  band-emission: "54px"
components:
  card-receipt-light:
    backgroundColor: "{colors.thermal-paper}"
    textColor: "{colors.thermal-ink}"
    typography: "{typography.body-mono}"
    rounded: "{rounded.none}"
    padding: "22px"
    width: "348px"
  card-receipt-dark:
    backgroundColor: "{colors.carbon-paper}"
    textColor: "{colors.carbon-ink}"
    typography: "{typography.body-mono}"
    rounded: "{rounded.none}"
    padding: "22px"
    width: "348px"
  card-github-light:
    backgroundColor: "{colors.github-canvas-light}"
    textColor: "{colors.github-ink-light}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "0px 18px"
    width: "780px"
  card-github-dark:
    backgroundColor: "{colors.github-canvas-dark}"
    textColor: "{colors.github-ink-dark}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "0px 18px"
    width: "780px"
  github-counter-pill:
    backgroundColor: "{colors.github-counter-fill-light}"
    textColor: "{colors.github-ink-light}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    height: "18px"
    padding: "0px 7px"
  card-emission-dark:
    backgroundColor: "{colors.lab-slate-dark}"
    textColor: "{colors.lab-ink-dark}"
    typography: "{typography.body-mono}"
    rounded: "{rounded.sm}"
    padding: "0px 24px"
    width: "780px"
  card-emission-light:
    backgroundColor: "{colors.lab-paper-light}"
    textColor: "{colors.lab-ink-light}"
    typography: "{typography.body-mono}"
    rounded: "{rounded.sm}"
    padding: "0px 24px"
    width: "780px"
  card-rail-light:
    backgroundColor: "{colors.github-canvas-light}"
    textColor: "{colors.rail-ink-light}"
    typography: "{typography.body}"
    rounded: "{rounded.none}"
    padding: "0px 2px"
    width: "780px"
  card-rail-dark:
    backgroundColor: "{colors.github-canvas-dark}"
    textColor: "{colors.github-ink-dark}"
    typography: "{typography.body}"
    rounded: "{rounded.none}"
    padding: "0px 2px"
    width: "780px"
---

# Design System: GitReceipt

## Overview
**Creative North Star: "The Archival Receipt & Native Ledger"**

GitReceipt treats every profile SVG as a verifiable physical or architectural artifact rather than a floating SaaS dashboard widget. Across four distinct theme worlds, the visual system pairs cryptographic provenance with restraint: the default flagship `receipt` theme renders a narrow `348px` thermal-paper ledger slip with a `0.75px`-inset sawtooth contour, double-ruled totals, and a deterministic Code-128 vector barcode derived from the signed Ledger Head digest; `github` mirrors GitHub Primer's native `6px` Box with a quiet header bar, merge Octicon, authored Octicon star paths, and Linguist language dots; `emission` turns external repositories into a calibrated laboratory spectrogram rail with `12px`-grid-snapped, PR-weighted spectral emission lines; and `rail` strips away outer card chrome completely to present a borderless split ledger framed symmetrically by matched top and bottom `1.5px` architectural rules and anchored by a heavy `44px` numeral.

Every theme earns its own geometry, proportion, and chromatic grammar while honoring a strict anti-AI-dashboard discipline. The system explicitly rejects nested KPI boxes, generic rounded purple icon tiles, decorative progress bars, eyebrow kickers, yellow SaaS warning pills, and cross-platform-inconsistent Unicode star glyphs (`★`). Every stroke, dash pattern, color shift, and authored SVG `<path>` encodes a real ledger fact—external merged PR count, attestation status, upstream reachability (`archived` or `unavailable`), or active display-filter disclosures—rendered at WCAG 2.1 AA (`≥ 4.5:1`) text contrast as 100% static, self-contained SVG safe for GitHub's `camo` proxy.

**Key Characteristics:**
- Four genuinely distinct structural theme worlds (`receipt` default flagship, `github`, `emission`, `rail`) rather than color-swapped clones of one box layout.
- Dual light and dark palettes engineered directly for GitHub's `#ffffff` and `#0d1117` README canvases, with mathematically verified `≥ 4.5:1` WCAG AA contrast across all 40 text/surface pairs.
- Flat ink, hairline rules, and calibrated tonal bands with strictly zero drop shadows, zero blur filters, zero Unicode star glyphs, and zero external web fonts.
- Data-honest vector encoding where every mark—from Code-128 barcode bars and PR-scaled `12px`-grid-snapped spectral lines to dashed archived strokes—maps deterministically to ledger facts.
- Uncompromising factual restraint: mandatory filter disclosures, explicit `External Merged PRs` labeling, and quiet monospace `Unsigned stats` separation without loud badges.

## Colors
Each theme world pairs a quiet WCAG-AA-verified neutral scale (light and dark) with exactly one disciplined semantic accent—except `emission`, which supplements its lead gold doublet with calibrated spectral emission lines encoding programming languages.

### Primary
- **Archival Stamp Crimson** (`#b42318`): Attestation stamp ink for `SIGSTORE · HEAD #N` in `receipt` light mode on `#faf7f0` warm paper.
- **Archival Stamp Coral** (`#f07167`): High-legibility attestation stamp ink in `receipt` dark mode on `#151619` carbon paper.
- **GitHub Merge Violet** (`#8250df`): Native GitHub merged-PR purple for the 16px merge Octicon and right-aligned merged PR counts in `github` light mode.
- **GitHub Merge Lavender** (`#a371f7`): Native GitHub dark-mode merged-PR purple for the merge Octicon and merged counts on `#0d1117`.
- **Emission Amber Gold** (`#f5c451`): Signature lead-repository doublet stroke, top PR tag, and lead count in `emission` dark mode on `#0f1115` / `#13161c`.
- **Emission Ochre Gold** (`#8f5400`): WCAG-AA (`≥ 5.5:1`) lead-repository doublet stroke, top PR tag, and lead count in `emission` light mode on `#f7f6f2` and `#efede6`.
- **Rail Cobalt Blue** (`#0969da`): Single-pixel-calibrated lead repository tick mark (`2px` stroke) in `rail` light mode.
- **Rail Sky Blue** (`#58a6ff`): Calibrated lead repository tick mark (`2px` stroke) in `rail` dark mode.

### Secondary
- **Spectral Cyan** (`#38bdf8`): Calibrated emission line for TypeScript and default spectral fallback in `emission` mode.
- **Spectral Emerald** (`#34d399`): Calibrated emission line for Go and Vue repositories in `emission` mode.
- **Spectral Rose** (`#fb7185`): Calibrated emission line for Swift repositories in `emission` mode.
- **Spectral Amber** (`#f59e0b`): Calibrated emission line for Rust repositories in `emission` mode.

*(Note: `github` language dots pull deterministically from the 25-language GitHub Linguist palette in `languages.ts`, falling back to `#8250df` / `#a371f7`; `emission` maps 25 languages across its spectral palette while reserving `#f5c451` / `#8f5400` exclusively for the lead repository doublet.)*

### Neutral
- **Thermal Paper** (`#faf7f0`), **Thermal Rule** (`#ddd6c7`), **Thermal Ink** (`#1b1917`), **Thermal Secondary** (`#544f47`, `7.6:1`), **Thermal Muted** (`#686258`, `5.7:1`): Warm archival paper substrate, inset sawtooth outline/perforations, primary barcode and tabular ink, metadata labels, and WCAG-AA quiet disclosure hierarchy for `receipt` light mode.
- **Carbon Paper** (`#151619`), **Carbon Rule** (`#2a2d34`), **Carbon Ink** (`#eae6dd`), **Carbon Secondary** (`#a5a9b4`, `7.8:1`), **Carbon Muted** (`#8b8f9a`, `5.7:1`): Deep matte carbon slip substrate, perforations, warm off-white ink, and WCAG-AA secondary/muted typography for `receipt` dark mode.
- **GitHub Canvas Light** (`#ffffff`), **GitHub Header Light** (`#f6f8fa`), **GitHub Border Light** (`#d0d7de`), **GitHub Divider Light** (`#d8dee4`), **GitHub Ink Light** (`#1f2328`), **GitHub Secondary Light** (`#59636e`), **GitHub Muted Light** (`#6e7781`), **GitHub Counter Fill Light** (`#afb8c1`, rendered at `0.28` opacity): Exact GitHub Primer light-mode canvas, 44px header surface, outer/inner rules, and ink hierarchy shared by `github` light and `rail` light canvas.
- **GitHub Canvas Dark** (`#0d1117`), **GitHub Header Dark** (`#161b22`), **GitHub Border Dark** (`#30363d`), **GitHub Divider Dark** (`#21262d`), **GitHub Ink Dark** (`#e6edf3`), **GitHub Secondary Dark** (`#8b949e`), **GitHub Muted Dark** (`#7d8590`, `5.1:1`), **GitHub Counter Fill Dark** (`#6e7681`, rendered at `0.4` opacity): Exact GitHub Primer dark-mode surface, divider, counter fill, and WCAG-AA ink tokens shared across `github` dark and `rail` dark.
- **Lab Paper Light** (`#f7f6f2`), **Lab Band Light** (`#efede6`), **Lab Band Inner Light** (`#f9f8f4`, `0.55` opacity), **Lab Border Light** (`#dcd8ce`), **Lab Divider Light** (`#e4e0d5`), **Lab Rail Light** (`#b4afa2`), **Lab Ink Light** (`#18191c`), **Lab Secondary Light** (`#4b4942`, `≥ 7.8:1`), **Lab Muted Light** (`#646159`, `≥ 5.4:1`): Warm scientific instrument paper, continuum aperture bands, millimeter baseline ticks, and WCAG-AA ink scale for `emission` light mode.
- **Lab Slate Dark** (`#0f1115`), **Lab Band Dark** (`#13161c`), **Lab Band Inner Dark** (`#0b0d11`, `0.55` opacity), **Lab Border Dark** (`#252932`), **Lab Divider Dark** (`#1d2129`), **Lab Rail Dark** (`#3c4352`), **Lab Ink Dark** (`#e8e4dc`), **Lab Secondary Dark** (`#a3aab8`, `≥ 7.8:1`), **Lab Muted Dark** (`#868d9b`, `≥ 5.4:1`): Low-glare instrument dark slate, recessed spectrogram trough, millimeter ticks, and warm parchment ink for `emission` dark mode.
- **Rail Ink Light** (`#18181b`), **Rail Divider Light** (`#e4e4e7`), **Rail Secondary Light** (`#52525b`), **Rail Muted Light** (`#656d76`, `5.2:1`): Crisp zinc architectural ink, matched `1.5px` top/bottom rules, and WCAG-AA muted metadata against `#ffffff` for `rail` light mode.

### Named Rules
**The Single-Accent Discipline Rule.** Each theme allocates chromatic saturation to one high-signal focal element—crimson/coral attestation stamp on `receipt`, merge violet on `github`, gold lead doublet plus spectral language lines on `emission`, and a single cobalt/sky lead tick on `rail`—keeping ≥85% of every card neutral ink and paper.

**The Zero-Chroma-Noise Rule.** Optional `Unsigned stats` rows, filter disclosures, and `archived`/`unavailable` upstream indicators MUST stay in WCAG-AA neutral secondary or muted ink (`#686258`, `#6e7781`, `#646159`, `#656d76` light; `#8b8f9a`, `#7d8590`, `#868d9b` dark)—never yellow warning banners, amber badges, or red error pills.

**The Dual-Canvas Parity Rule.** Every theme ships paired light and dark SVGs tuned specifically for GitHub's `#ffffff` and `#0d1117` README backgrounds with mathematically verified `≥ 4.5:1` WCAG 2.1 AA contrast across every text/surface pair; dark mode is never a naive CSS inversion.

## Typography
**Display / Body / Label-Mono Fonts:** System sans-serif (`-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif`) for native GitHub prose and architectural numerals, paired with system monospace (`ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace`) for thermal receipts, spectrogram instruments, star counts, hashes, and disclosures. Because GitHub's `camo` SVG proxy forbids external `@font-face` requests, every theme extracts maximum typographic identity purely from native weight, tracking, zero-padded figures, and column alignment.

### Hierarchy
- **Display** (`700`, `44px`, line-height `1`, tracking `-1.5px`, system sans): Reserved exclusively for the `rail` left-column hero numeral (`External Merged PRs` count, stepping down cleanly to `36px` at 4–5 digits and `28px` at 6+ digits).
- **Headline** (`700`, `15px`, line-height `1.2`, tracking `4px`, system mono): `receipt` masthead (`GITRECEIPT`) and, with normal tracking, the bold `EXTERNAL MERGED PRS` grand total figure.
- **Title** (`600`, `13.5px`, line-height `1.3`, tracking `0px`, system sans): `github` Box header title (`External Merged PRs`) and `rail` primary label (`12.5px` semibold).
- **Body** (`600`, `13px`, line-height `1.4`, tracking `0px`, system sans): Primary repository names in `github` (`600`) and `rail` (`600` for lead row, `400` for secondary rows).
- **Body-Mono** (`400`, `10.5px`, line-height `1.4`, tracking `0px`, system mono): Core tabular rows in `receipt` (`10.5px`, bold `600` for PR counts) and `emission` (`11.5px` repo names, `10.5px` languages/stars), plus left-rail metadata facts in `rail`.
- **Label** (`400`, `12px`, line-height `1.35`, tracking `0px`, system sans): Right header summary, language column, and merged count (`600`) in `github`, plus quiet footer sync text (`11.5px`).
- **Label-Mono** (`400`, `9px`, line-height `1.3`, tracking `0.8px`, system mono): Uppercase table headers (`REPOSITORY`, `PRS`, `STARS`), subtitle (`EXTERNAL OPEN-SOURCE PR LEDGER` at `1.2px`), barcode caption (`9.5px`, tracking `2px`), `emission` spectrogram codes (`8px`), and quiet filter/unsigned-stats disclosures (`8.5px`–`10.5px`).

### Named Rules
**The Tabular Truth Rule.** Numeric quantities, star counts, sync dates, head sequence numbers, and 8-character digest prefixes MUST always render in system monospace or right-aligned columns (`text-anchor="end"`), zero-padding single digits (`04`, `02`) in `receipt` and `rail` to reinforce archival ledger precision.

## Layout
GitReceipt operates inside GitHub's `~896px` Profile README column using two purpose-built widths rather than one compromise rectangle:
- **Narrow Archival Slip (`348px` width):** Used by `receipt` to preserve authentic thermal-receipt proportions. Horizontal inset is `22px` (`PAD_X = 22`, right column edge `326px`, center axis `174px`, PR count column right-aligned at `PRS_RIGHT_X = 282`, giving `34` plain columns / `28` marked columns so long real repository names fit untruncated). Itemized rows advance on a `24px` vertical rhythm (`rowStep = 24`), transitioning cleanly into double-ruled totals, optional monospace stats, optional filter disclosure, and a `92px`-tall perforated barcode footer.
- **Wide Native README Band (`780px` width):** Used by `github`, `emission`, and `rail` so wide horizontal ledgers align naturally with GitHub tables and contribution graphs without stretching full-bleed.
  - `github` uses an `18px` horizontal text inset (`x="18"` to `762`), a `44px` header bar with counter pill anchored at `pillX = 188` for cross-platform font clearance, `30px` row rhythm (`rowStep = 30`), fixed column anchors (`x="22"` language dot, `x="36"` repo truncated cleanly at `40` cols, `x="390"` language, `x="510"` status, `x="688"` right-aligned merged count, authored `11px` Octicon star icon `4px` left of `x="762"` right-aligned stars), and a `36px` quiet footer.
  - `emission` uses a `24px` horizontal inset (`RAIL_LEFT = 24` to `756`), a `34px` separated header, a `54px` calibrated continuum band (`y=34..88`, baseline at `y=88`, inner `18px` aperture band at `y=54..72`) with every spectral emission line snapped strictly to the `12px` tick grid (`24 + 12k`, e.g., `120, 252, 384, 516, 648` for 5 repos), `23px` tabular row rhythm (`rowStep = 23`), authored `9.5px` geometric star path `4px` left of right-aligned stars, and a `30px` hairline footer. Below-rail language code labels automatically thin out (`x - lastCodeLabelX >= 44`) whenever `topRepos > 12`.
  - `rail` uses an asymmetric split canvas (`x=2..188` left typographic column, vertical architectural seam at `SEAM_X = 204`, `x=224..776` right repository column on a `30px` row rhythm with authored `10px` geometric star path `4px` left of `x="774"` stars), framed symmetrically by matched `1.5px` top (`y = 1`) and bottom (`y = totalHeight - 1`) rules with `15px` breathing room beneath the quiet footer.
- **Collision-Safe Dynamic Truncation:** Both `emission` and `rail` compute `statusEndX` dynamically from the rendered PR count string width (`Math.min(636, 688 - Math.ceil(prText.length * 7) - 10)` in `emission`; `Math.min(646, 706 - Math.ceil(prText.length * 7.5) - 12)` in `rail`), ensuring `archived`/`unavailable` labels, multi-digit PR counts, and long CJK/Emoji repository names never collide. All heights are computed dynamically from real content—no fixed tall empty boxes.

### Named Rules
**The Earned Aspect Ratio Rule.** Every theme locks its width to the form it embodies—`348px` vertical slip for `receipt`, `780px` horizontal band for `github`, `emission`, and `rail`—and derives total height strictly from live rows and active disclosure sections.

## Elevation & Depth
GitReceipt is an explicitly **flat, zero-shadow** SVG design system. Drop shadows, inner glows, Gaussian blurs, and multi-layered floating cards are strictly prohibited—both to stay faithful to thermal ink, GitHub Primer boxes, and scientific instrumentation, and to prevent muddy rendering across GitHub `camo` light/dark transitions.

Depth and separation come exclusively from three disciplined levers:
1. **Hairline Rule Hierarchy:** `1.5px` structural framing rules (`rail` matched top and bottom anchor rules, `emission` lead doublet strokes), `1px` outer boundaries and major dividers (`github` Box border/header divider, `rail` vertical seam and footer hairline, `receipt` `0.75px`-inset perimeter and dashed `3 3` perforations), and `0.75px` subtle internal row dividers (`receipt` double totals at `0.35` opacity, `emission` and `rail` row hairlines).
2. **Restrained Tonal Stepping:** Single-step surface contrast with no gradients—`github` steps `#ffffff` → `#f6f8fa` (light) and `#0d1117` → `#161b22` (dark) for its 44px header; `emission` recesses its 54px continuum band (`#efede6` / `#13161c`) and inner 18px aperture strip (`#f9f8f4` / `#0b0d11` at `0.55` opacity) to frame vertical emission lines.
3. **Zero-Container Transparency:** `rail` matches GitHub's exact `#ffffff` / `#0d1117` page canvas with zero left/right outer border, creating depth purely through matched top/bottom `1.5px` architectural rules, typographic scale (`44px` vs `13px`), and a vertical hairline seam.

**Shadow Vocabulary**
- `flat-svg` (`none`): All four SVG themes use flat hairline rules and single-step tonal bands exclusively, with zero `box-shadow` or SVG `<filter>` elevation.

### Named Rules
**The Flat Ink & Hairline Rule.** Never simulate elevation with drop shadows, gradients, or nested rounded boxes inside a card; establish all visual planes through `0.75px`–`1.5px` rules, single-step tonal bands, and typographic contrast.

## Shapes
Each theme expresses its identity through a deliberate silhouette, authored SVG `<path>` iconography, and recurring vector vocabulary:
- **Zero Radius (`0px`) & Inset Sawtooth Silhouette:** `rail` uses crisp `0px` architectural rules on a borderless canvas. `receipt` rejects rectangular rounding entirely in favor of a continuous `29`-tooth sawtooth thermal paper path (`TOOTH_DEPTH = 6`, inset `CONTOUR_INSET = 0.75` inside `viewBox="0 0 348 H"` so `1px` side strokes and top/bottom tips never suffer half-pixel viewport clipping), paired with `stroke-dasharray="3 3"` horizontal perforations and a deterministic `260px × 30px` ISO/IEC 15417 Code-128 style vector barcode (`START_GUARD`, 8 hex-nibble 11-module patterns, `STOP_GUARD`).
- **Crisp Instrument Radius (`4px`):** `emission` encloses its calibrated laboratory panel in a `1px` stroke rectangle with subtle `4px` corners (`rx="4"`), hosting millimeter tick marks every `12px` (major `4px` ticks every `72px` at `0.9` opacity, minor `2px` ticks at `0.4` opacity) and vertical spectral emission strokes strictly snapped to the `12px` tick grid (`1.5px` twin doublet `38px` tall for rank #1; `1.25px` PR-scaled `14px`–`36px` lines for remaining repos).
- **GitHub Native Radius (`6px`) & Counter Capsule (`9px`):** `github` matches GitHub Primer's exact `6px` Box radius (`rx="6"`), clipping internal fills cleanly via `<clipPath>` inside a crisp `1px` outer border, paired with an `18px`-tall `rx="9"` capsule counter pill (`github-counter-pill`) and `4.5px`-radius circular language dots.
- **Authored Vector Star Paths (Zero Unicode `★`):** Star counts across `github`, `emission`, and `rail` use shared authored inline SVG `<path>` icons (`icons.ts`: GitHub `16×16` Octicon star scaled to `11px` for `github`; uniform `12×12` geometric 5-point star scaled to `9.5px` for `emission` and `10px` for `rail`) positioned with a crisp `4px` gap to the left of right-aligned count text—guaranteeing identical cross-OS rendering with zero Unicode glyph fallback drift.
- **Semantic Upstream Shape Encoding:** Across `emission` and `rail`, upstream repository health is encoded structurally without loud badges: `alive` renders full PR-scaled solid strokes; `archived` applies dashed strokes (`stroke-dasharray="3 2.5"` / `"2.5 2"`) plus quiet `ARC` / `archived` text; `gone` (`unavailable`) halves the scaled height (`6px` tick in `rail`; `50%` attenuated stub min `10px` in `emission`, `19px` for lead) and lowers opacity (`0.45`–`0.75`) plus quiet `404` / `unavailable` text.

## Components

### Thermal Receipt Slip (`card-receipt-light` / `card-receipt-dark`)
*Signature flagship component (default `receipt` theme): an archival thermal ledger slip built for immediate shareability and tactile authenticity.*
- **Shape & Dimensions:** `348px` width, dynamic height, continuous `29`-tooth sawtooth top/bottom SVG path inset `0.75px` inside the viewport (`0px` corner radius), `1px` outer stroke, `22px` horizontal padding, `PRS_RIGHT_X = 282`, repo budget `34` plain / `28` marked columns.
- **Color Roles:** Light mode uses `#faf7f0` paper, `#ddd6c7` rules, `#1b1917` primary ink, `#544f47` secondary, `#686258` muted, and `#b42318` attestation stamp. Dark mode uses `#151619` paper, `#2a2d34` rules, `#eae6dd` primary ink, `#a5a9b4` secondary, `#8b8f9a` muted, and `#f07167` stamp.
- **Anatomy:** Centered `GITRECEIPT` masthead (`15px`, tracking `4px`) → dashed perforation → 3-row metadata ledger (`CONTRIBUTOR`, `SYNCED`/`STATUS`, `ATTESTATION`) → 3-column itemized repository table (`REPOSITORY`, `PRS`, `STARS`) → double hairline rule (`0.75px`, `3px` gap, `0.35` opacity) → bold totals (`EXTERNAL MERGED PRS`, `EXTERNAL REPOSITORIES`, `UPSTREAM ALIVE`) → optional monospace `UNSIGNED STATS` section → optional `FILTERED X/Y` disclosure → perforated barcode footer.
- **States:** `p1-attested` stamps `SIGSTORE · HEAD #N` in `#b42318`/`#f07167`; `p0-collected` keeps `P0 COLLECTED` in quiet secondary ink; `backfilling` replaces `SYNCED` with `STATUS` (`Backfilling X/Y`); empty state centers a single quiet monospace notice; `archived`/`gone` append inline `[ARC]`/`[404]` markers in muted ink.

### Deterministic Vector Barcode & Snapshot Code
*Cryptographic fingerprint turned into a scannable-looking archival tailpiece unique to each signed snapshot.*
- **Shape & Geometry:** Centered `260px × 30px` pure vector `<rect>` sequence (`x=44..304`) encoding `START_GUARD`, 8 nibbles of `headDigestPrefix` (or deterministic FNV-1a fallback when P0), and `STOP_GUARD` using ISO/IEC 15417 11-module bar/space runs, flanked above by `OFFLINE VERIFIABLE SNAPSHOT` (`8.5px`, tracking `1px`) and below by `XXXX-XXXX · HEAD-NNN` (`9.5px`, tracking `2px`).
- **Color Roles:** Bars render strictly in primary receipt ink (`#1b1917` light / `#eae6dd` dark) directly on paper with zero background box.

### GitHub Native Box Card (`card-github-light` / `card-github-dark`) & Counter Pill (`github-counter-pill`)
*Seamless Primer-native README card engineered to look indistinguishable from GitHub's own repository chrome.*
- **Shape & Dimensions:** `780px` width, dynamic height, `6px` outer corner radius (`rx="6"`), `1px` border (`#d0d7de` / `#30363d`), `44px` tonal header bar (`#f6f8fa` / `#161b22`), `18px` horizontal text inset, `30px` row height, `36px` footer.
- **Counter Pill (`github-counter-pill`):** Positioned at `pillX = 188`, `18px` tall capsule (`rx="9"`, minimum `24px` width expanding at `7.5px/char + 14px`) filled with `#afb8c1` at `0.28` opacity (light) or `#6e7681` at `0.4` opacity (dark) carrying `11.5px` semibold primary ink.
- **Color Roles & Anatomy:** 16px merge Octicon and right-aligned `N merged` counts in `#8250df` / `#a371f7`; `4.5px` Linguist language dots; `13px` semibold repo names (`40` cols max); `12px` secondary language; authored `11px` Octicon star path paired with right-aligned monospace star counts; optional `32px` unsigned stats strip (`Unsigned stats` right-aligned in `10.5px` muted mono); optional `28px` filter disclosure row; quiet footer pairing `Synced YYYY-MM-DD · gitreceipt-data` with `Attested · #N · <digest>`.

### Emission Spectrogram Instrument (`card-emission-dark` / `card-emission-light`)
*Scientific instrument panel translating external open-source footprint into a calibrated optical spectrum.*
- **Shape & Dimensions:** `780px` width, `4px` corner radius (`rx="4"`), `1px` outer border, `24px` horizontal padding, `34px` top header, `54px` continuum band (`y=34..88`) with millimeter ticks every `12px`, `23px` monospace tabular rows, `30px` hairline footer.
- **Color Roles & Encoding:** Every spectral line snaps to the `12px` tick grid (`24 + 12k`). Rank #1 renders as a twin `1.5px` gold doublet (`#f5c451` dark / `#8f5400` light, `38px` tall alive / `19px` gone) topped by its PR count tag; subsequent repositories render as `1.25px` vertical spectral lines proportionally scaled to `prCount / maxPrCount` (`14px`–`36px` tall), colored by language (`#38bdf8`, `#34d399`, `#fb7185`, `#f59e0b`, etc.) with 1–2 char instrument codes (`TS`, `GO`, `PY`, `RS`) beneath the baseline, matching `11px` vertical color bars anchoring each tabular row, and authored `9.5px` geometric star paths before right-aligned star counts.
- **States:** `archived` lines use `3 2.5` dashed strokes and `ARC` tag; `gone` lines attenuate to 50% height (min `10px`), dim to `0.75` opacity (`0.55` on row bar), and tag `404`; >12 repos automatically thin below-rail code labels to avoid collision.

### Borderless Architectural Split Ledger (`card-rail-light` / `card-rail-dark`)
*Editorial Swiss-grid ledger with zero outer card chrome, resting flush on the GitHub README canvas.*
- **Shape & Dimensions:** `780px` width, `0px` radius, zero left/right outer border, framed symmetrically by matched `1.5px` full-width top (`y = 1`) and bottom (`y = totalHeight - 1`) rules (`#18181b` light / `#e6edf3` dark), a `1px` vertical seam at `x=204`, a `1px` footer hairline, and `15px` breathing room below the quiet footer baseline.
- **Color Roles & Anatomy:** Left column (`x=2..188`) pairs a `44px` bold hero numeral (`-1.5px` tracking) with `External Merged PRs`, `@login`, hairline divider, monospace repo/alive/sync facts, and optional stacked `Unsigned stats`. Right column (`x=224..776`) lists repos on `30px` hairlines led by calibrated vertical weight ticks (`2px` `#0969da`/`#58a6ff` for rank #1, `1.25px` scaled `9px`–`13px` neutral ink for others, `6px` `0.45`-opacity stub for `gone`, dashed for `archived`), ending with authored `10px` geometric star paths before right-aligned star counts.

### Mandatory Disclosure & Unsigned Stats Strips
*Shared truth-preserving bands rendered conditionally across all four themes whenever display filters hide records or `show_stats: true` is enabled.*
- **Filter Disclosure:** Appears automatically whenever `shownCount < activeTotal`, stating `Filtered X/Y` plus active filter clauses (`stars ≥ N`, `self-merged excluded`, `N repos hidden`) in quiet WCAG-AA `8.5px`–`10.5px` monospace muted/secondary ink.
- **Unsigned Stats Strip:** Appears only when `show_stats: true` and `stats-only.json` is present, displaying `Merge rate`, `Median merge`, and `N open` explicitly paired with `Unsigned stats` / `UNSIGNED STATS · NOT ATTESTED` in neutral muted monospace—never styled as a yellow alert pill.

## Do's and Don'ts

### Do:
- **Do** keep `receipt` (`348px` thermal slip with `0.75px`-inset sawtooth contour) as the default flagship theme while preserving distinct structural geometry and aspect ratios across `github` (`780px`, `rx="6"`), `emission` (`780px`, `rx="4"`, `12px`-grid-snapped proportional bars), and `rail` (`780px`, borderless `0px` with matched top/bottom `1.5px` rules).
- **Do** render paired light (`#ffffff` / `#faf7f0` / `#f7f6f2`) and dark (`#0d1117` / `#151619` / `#0f1115`) static SVGs at `≥ 4.5:1` WCAG AA contrast using exclusively `SYSTEM_SANS` and `SYSTEM_MONO` stacks.
- **Do** use authored inline SVG `<path>` star icons (`renderGithubStarIcon` / `renderGeometricStarIcon`) instead of Unicode `★` glyphs across `github`, `emission`, and `rail`.
- **Do** label the primary metric explicitly as `External Merged PRs` and display `Synced YYYY-MM-DD` (or `Backfilling X/Y`) plus `<desc>` head metadata (`headSeq` and 8-char digest prefix).
- **Do** render a restrained neutral monospace filter disclosure whenever `shownCount < activeTotal` and an explicit `Unsigned stats` label whenever `show_stats: true` metrics are shown.
- **Do** encode `archived` and `gone` (`unavailable`) upstream states with subtle muted monospace text and dashed/shortened vector strokes without asserting repository deletion.
- **Do** verify every emitted SVG with strict XML safety checks and dynamic right-column collision bounds (`statusEndX`) for multi-digit PR counts and CJK/Emoji strings.

### Don't:
- **Don't** introduce nested KPI boxes inside cards, rounded purple icon tiles, decorative progress bars, eyebrow kickers, yellow SaaS warning pills, or Unicode `★` glyphs in any theme.
- **Don't** add drop shadows (`box-shadow`, `<filter>` blurs), heavy gradients, external `@font-face` rules, `<script>`, `<foreignObject>`, inline event handlers, or `<a href>` tags inside emitted SVGs.
- **Don't** add gamified letter grades (`A+`), vanity "Contributions" labels, fake sparklines, or claims that static SVGs self-expire to `Stale`.
- **Don't** collapse the four themes into color-swapped copies of a single container width or corner radius.
- **Don't** mingle unsigned `stats-only.json` metrics into the signed proof totals without clear `Unsigned stats` / `NOT ATTESTED` visual separation.
