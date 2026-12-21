# GitReceipt Theme Kit — Contributing Art & Themes

GitReceipt ships 6 pure-SVG static themes out of the box and welcomes community-designed themes and vector artwork via Pull Request. Every theme is a pure TypeScript function `(ctx: PreparedRenderContext) => string` that runs identically inside GitHub Actions and in the browser at `https://gitreceipt.org/`.

## Built-In Themes

| Theme | Width | Layout | Highlights | Author |
| :--- | :--- | :--- | :--- | :--- |
| `receipt` | `348px` | Narrow | Thermal paper receipt with sawtooth perforation, archival ink stamp & Code-128 barcode | `gitreceipt` |
| `portfolio` | `780px` | Wide | 30-second open-source PR dossier spotlighting real PR titles, diff sizes & stars | `gitreceipt` |
| `stamp` | `380px` | Narrow | Vintage commemorative postage stamp with scalloped perforations & circular postmark | `gitreceipt` |
| `github` | `780px` | Wide | Native GitHub Box list styling | `gitreceipt` |
| `emission` | `780px` | Wide | Language wavelength spectrograph instrument | `gitreceipt` |
| `rail` | `780px` | Wide | Minimalist Swiss two-column hairline layout | `gitreceipt` |

All 6 themes support:
- Paired **light & dark** palettes (auto-switched via `<picture>` on GitHub)
- **English (`en`)** and **Simplified Chinese (`zh-CN`)**
- Custom **accent colors** (`--accent=vermilion|cobalt|emerald|amber|violet|slate|#rrggbb`)
- **Featured PR spotlights** (`--featured=3`, `--pin-prs=owner/repo#123`, `--with-featured-links`)
- **Thematic slices** by year (`--year=2026`), organization (`--org=vercel,rust-lang`), or language (`--lang=Rust,TypeScript`)
- **Custom subtitles** (`--title="..."`)
- Automatic inclusion in the interactive theme previewer on `https://gitreceipt.org/` (with `author` attribution in theme metadata)

---

## Submit a New Theme in 4 Steps

### 1. Create your theme module
Add a pure renderer file under `packages/renderer/src/themes/<your-theme>.ts` implementing `ThemeDefinition`:

```ts
import type { PreparedRenderContext, ThemeDefinition } from './types.js';

function renderMyTheme(ctx: PreparedRenderContext): string {
  // Use ctx.mode ('light' | 'dark'), ctx.locale, ctx.labels,
  // ctx.topRepos, ctx.featuredPrs, ctx.accent, ctx.customTitle,
  // ctx.appliedFilters, ctx.health, ctx.unsignedStats, ctx.titleText, ctx.descText.
  return `<svg xmlns="http://www.w3.org/2000/svg" width="380" height="420" viewBox="0 0 380 420" role="img">...</svg>`;
}

export const MY_THEME: ThemeDefinition = {
  name: 'my-theme',
  width: 380,
  layout: 'narrow', // 'narrow' (<= 420px) or 'wide' (780px)
  author: 'your-github-handle',
  description: {
    en: 'Short description of your theme style',
    'zh-CN': '简短中文风格说明',
  },
  supportsAccent: true,
  supportsFeatured: true,
  render: renderMyTheme,
};
```

### 2. Register it in 3 places
1. Add your theme slug to `SUPPORTED_THEMES` in `packages/protocol/src/constants.ts`.
2. Register it in `THEMES` in `packages/renderer/src/themes/index.ts`.
3. Add localized tab labels in `apps/verifier/src/lib/i18n.ts` (`specimenNames` & `specimenCaptions`).

### 3. Preview all edge cases locally
Run the local theme gallery generator to inspect Light, Dark, English, Chinese, Featured PRs, Custom Accents, Empty, and Backfilling states in one self-contained HTML sheet:

```bash
corepack pnpm build
node scripts/preview-theme.mjs my-theme
```

### 4. Verify security & tests before opening a PR
```bash
node scripts/generate-readme-previews.mjs
corepack pnpm build && corepack pnpm build:action && corepack pnpm verify:action
corepack pnpm typecheck && corepack pnpm test
```

---

## Non-Negotiable Safety & Honesty Rules

Every theme is automatically tested against our full XSS, geometry, and localization test suite:

1. **Zero executable or external content (`validateSvgSafety`)**: No `<script>`, no `on*` event handlers, no `<foreignObject>`, no `http://` or `https://` URLs (outside the SVG XML namespace), no `@import`, and no `data:` URIs. All artwork must be pure deterministic SVG geometry.
2. **Escape & width-truncate all user strings**: Always format `loginRaw`, `repoFullName`, `title`, `customTitle`, and `disclosureText` through `formatSafeText()` / `escapeXml()` so CJK characters, emoji, bidi overrides, and XML metacharacters never break layout or inject markup.
3. **Mandatory honest-scope disclosures**:
   - Whenever `ctx.appliedFilters.disclosureText !== null`, render it visibly on the card.
   - Whenever `ctx.isPreview === true`, omit Sigstore/OTS/GPG claims and clearly mark the card as an unsigned preview.
   - Whenever `ctx.unsignedStats !== null`, explicitly label it as unsigned stats.
   - Never claim `"Contributions"` broadly or assert that unavailable upstream repos were `"deleted"`.
4. **Accessible contrast & determinism**: Keep text contrast ≥ 4.5:1 in both light and dark modes, and ensure identical inputs always produce byte-for-byte identical SVG output (no `Math.random()` or `Date.now()`).
