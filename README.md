# GitReceipt

Static, zero-PAT, zero-main-branch-pollution GitHub external PR profile cards backed by an offline-verifiable open contribution ledger (`v0.1-lite`).

> **Development Status (Stage 1 / P0 Active):** Canonical repository is [`gitreceipt/gitreceipt`](https://github.com/gitreceipt/gitreceipt) (private during P0 development). Packages remain `"private": true` until P0/L1 release readiness.

## Scope (`v0.1-lite`)

- **P0 (Active):** External merged PR collection, orphan branch (`gitreceipt-data`) atomic publishing, static light/dark SVG cards (`receipt` (default) / `github` / `emission` / `rail`), `node24` Reusable Workflow (`sync.yml`), `init` & `doctor` CLI, stats-only view, upstream liveness probing, and deterministic action bundling.
- **P1 (Next):** Per-record in-toto Statements, single-signature Sigstore Ledger Head, `leaves.json`, shared `packages/verifier-node`, `verify` / `archive` / `export` / `retract` CLI, downloadable offline `ledger/snapshot-bundle.json`, and reproducible release builds.
- **P2 (Frozen for v0.2):** OpenTimestamps Bitcoin anchoring, static browser verification site (`apps/verifier`) with WebCrypto verifier, GitHub `web-flow` GPG receipts (`rsa-2048-pgp` + `rsa-4096-pgp`), per-record bundles, and algorithm sunset / time-aware revocation.

## Workspace Layout

```text
packages/
├── protocol/      # Isomorphic protocol core (zero Node-only dependencies)
├── renderer/      # Pure-function static light/dark SVG card renderer
├── collector/     # GitHub PR collector and orphan-branch ledger sync engine
├── cli/           # Developer CLI (`gitreceipt`)
└── verifier-node/ # (Planned in P1) Shared Node Sigstore/ledger verifier for collector & CLI
```

## Documentation

- Technical Specification (Original RFC Archive): [docs/RFC-v0.1.md](docs/RFC-v0.1.md)
- Evaluated Implementation Plan & Locked Decisions: [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md)
- AI Agent Setup Protocol: [docs/llms-install.md](docs/llms-install.md)

## Development

Requires **Node.js >= 22.22.2** (matching `@sigstore/*` and GitHub Actions `node24` runtime) and **Corepack** (`pnpm@12.30.1` pinned via `packageManager`).

```bash
corepack pnpm install
corepack pnpm typecheck
corepack pnpm build
corepack pnpm build:action
corepack pnpm test
corepack pnpm clean
```
