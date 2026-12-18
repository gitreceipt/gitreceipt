---
version: 1
slug: "src-render-ts"
primary_target: "src/render.ts"
related_targets: ["src/themes/receipt.ts","src/themes/github.ts","src/themes/emission.ts","src/themes/rail.ts"]
---

# Surface Brief: GitReceipt Profile SVG Cards

- **Scope:** `packages/renderer/src/render.ts` and `packages/renderer/src/themes/{receipt,github,emission,rail}.ts`
- **Mode:** `experience`
- **Audience:** Open-source developers embedding static contribution cards in GitHub Profile READMEs, visiting engineers discovering the card organically, and technical reviewers checking external merged PR history.
- **Job:** Prove real external merged PR contributions in 3 seconds without breaking GitHub README visual harmony, while offering a signature shareable default (`receipt`) alongside invisible native (`github`), calibrated instrument (`emission`), and borderless editorial (`rail`) themes.
- **Proof:** Real attested external merged PR counts, repository names, languages, star counts, upstream liveness (`alive`/`archived`/`unavailable`), sync date, Sigstore Head sequence/digest, mandatory filter disclosure when filtered, and explicit unsigned-stats labeling when enabled.
- **Constraints:** GitHub `camo` pure static SVG only (zero `<script>`, `<foreignObject>`, inline event handlers, external fonts, external URLs/images); light + dark pairs via `<picture>`; each theme owns its natural aspect ratio (`348px` vertical for `receipt`; `780px` horizontal for `github`, `emission`, `rail`).

## Direction contract

- **THESIS:** Replace box-in-box AI SaaS dashboard widgets with four structurally distinct, non-nested static SVG artifacts—led by an iconic narrow archival paper receipt (`receipt`) with serrated edges and a deterministic head-digest barcode, paired with a pixel-faithful native GitHub Box (`github`), a calibrated wavelength spectrogram plate (`emission`), and a borderless split editorial ledger (`rail`).
- **OWN-WORLD:** Each theme is recognizable with content removed: `receipt` by sawtooth paper edges, dashed perforation rules, crimson attestation stamp, and Code-128 vector barcode on `#faf7f0`/`#151619`; `github` by native `6px` Box chrome and flat `#f6f8fa`/`#161b22` header + rows; `emission` by a banded continuum and calibrated millimeter rail with 1px wavelength hairlines and a doubled sodium-gold lead line; `rail` by borderless `1.5px` top/bottom rules and an asymmetric numeric split.
- **STORY:** A visitor immediately understands what external open-source repos the developer merged PRs into, trusts the factual non-gamified ledger (`External Merged PRs`, `Synced YYYY-MM-DD`, Sigstore Head digest), and remembers the distinctive form enough to install GitReceipt on their own profile.
- **FIRST VIEWPORT:** Rendered directly at natural README scale (`348×~456` narrow slip for `receipt`; `780×~204–266` flat full-width band for `github`/`emission`/`rail`), zero nested KPI cards, zero decorative progress bars, zero eyebrow kickers, and crisp state handling across empty, backfilling, filtered, and unsigned-stats states.
- **FORM:** Multi-theme suite shipping user-approved directions led by `model-pick` (`receipt`, grounded #1), `canon` (`github`), `challenger-emission` (`emission`, winning challenger `operate-c-emission-line-rail`), and `assigned` (`rail`, grounded #7 raised by declined challengers); `seed:d4552782007485ac`.
- **FINISH:** "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"
