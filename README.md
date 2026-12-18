# GitPrint

Static, zero-PAT, zero-main-branch-pollution GitHub external PR profile cards backed by an offline-verifiable open contribution ledger (`v0.1-lite`).

> **Development Status (P0 Bootstrap):** This repository is currently in private development prior to the **P1 Naming Freeze Gate** (see [docs/RFC-v0.1.md](docs/RFC-v0.1.md) §10.9 & §11.7). All workspace packages are marked `"private": true`, and identifiers such as `gitprint`, `@gitprint/*`, `gitprint-data`, and `https://gitprint.dev/*` remain provisional until P1.

## Scope (`v0.1-lite`)

- **P0 (Active):** External merged PR collection, orphan branch (`gitprint-data`) atomic publishing, static light/dark SVG cards, Reusable Workflow (`sync.yml`), `init` CLI, stats-only view, upstream liveness probing, and supply-chain hardening.
- **P1 (Next):** Per-record in-toto Statements, single-signature Sigstore Ledger Head, `leaves.json`, Node-side `verify` CLI, `archive`, `export`, `retract`, downloadable offline evidence bundles, and reproducible builds.
- **P2 (Frozen for v0.2):** OpenTimestamps Bitcoin anchoring, static browser verification site (`apps/verifier`) with WebCrypto verifier, GitHub `web-flow` GPG receipts, per-record bundles, and algorithm sunset / time-aware revocation.

## Workspace Layout

```text
packages/
├── protocol/      # Isomorphic protocol core (zero Node-only dependencies)
├── collector/     # GitHub PR collector and orphan-branch ledger sync engine
├── renderer/      # Pure-function static light/dark SVG card renderer
├── cli/           # Developer CLI (`gitprint`, private until P1 Naming Freeze Gate)
└── verifier-node/ # (Planned in P1) Shared Node Sigstore/ledger verifier for collector & CLI
```

(`apps/verifier` is intentionally omitted while P2 is frozen.)

## Documentation

- Technical Specification: [docs/RFC-v0.1.md](docs/RFC-v0.1.md)
- Implementation Plan: [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md)

## Development

Requires **Node.js >= 22.22.2** (matching `@sigstore/*` and GitHub Actions `node24` runtime) and **Corepack** (`pnpm@12.30.1` pinned via `packageManager`).

```bash
corepack pnpm install
corepack pnpm typecheck
corepack pnpm build
corepack pnpm test
corepack pnpm clean
```
