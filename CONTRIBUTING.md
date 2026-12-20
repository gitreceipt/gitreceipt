# Contributing to GitReceipt

Thanks for your interest in contributing to GitReceipt!

## Scope & Product Boundaries

Before opening a large PR, please open an [Issue](https://github.com/gitreceipt/gitreceipt/issues) or [Discussion](https://github.com/gitreceipt/gitreceipt/discussions) first to align on design.

GitReceipt intentionally sticks to a tight core:

- **External merged GitHub pull requests** as the primary record unit
- **Zero-backend, zero-PAT** operation (runs inside the user's own GitHub Actions and publishes static files to `gitreceipt-data`)
- **Offline-verifiable proofs** with full browser (`@gitreceipt/verifier-web`) and Node (`@gitreceipt/verifier-node`) parity
- **Clean, self-contained SVG themes** that embed cleanly into GitHub light and dark profiles

Proposals that introduce a hosted backend, require user PATs, or significantly expand scope outside external merged PRs will generally be declined.

## Local Development

Requires **Node.js >= 22.22.2** and **Corepack** (`pnpm@12.30.1`).

```bash
corepack pnpm install
corepack pnpm typecheck
corepack pnpm build
corepack pnpm build:action
corepack pnpm test
corepack pnpm test:scripts
```

To run the static homepage & browser verifier locally:

```bash
corepack pnpm dev:verifier
```

## Important Repository Invariants

- **Bundled Action artifact:** If you change `packages/collector` or its dependencies, rebuild the committed action bundle with `corepack pnpm build:action` and verify with `corepack pnpm verify:action`. Never hand-edit `.github/actions/runner/dist/index.js`.
- **Verifier parity:** Changes to verification logic must keep `@gitreceipt/verifier-web` and `@gitreceipt/verifier-node` in differential parity (covered by `pnpm test`).
- **AI install protocol hash:** If you edit `docs/llms-install.md`, re-stamp its embedded `Document-SHA256` with `node scripts/release.mjs stamp-llms --version v0.2.0 --write` and verify with `--check`.
- **Protocol & verification policy:** Never silently weaken cryptographic checks or remove still-valid historical verification roots without a documented migration plan.

## Pull Requests

- Keep PRs focused and include unit tests for bug fixes or new behavior.
- Make sure `typecheck`, `build`, `test`, and `test:scripts` all pass locally.
- For security bugs, follow [SECURITY.md](./SECURITY.md) instead of opening a public PR or Issue.
