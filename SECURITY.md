# Security Policy

## Supported Versions

Only the latest published `v0.2.x` release line of the reusable collector workflow (`sync.yml`), CLI (`@gitreceipt/cli`), and browser verifier (`@gitreceipt/verifier-web`) receives security updates.

| Version | Supported |
| ------- | --------- |
| `0.2.x` | Yes |
| `< 0.2` | No |

## Reporting a Vulnerability

**Please do not open a public GitHub Issue for security vulnerabilities.**

Use GitHub's built-in **Private Vulnerability Reporting** to contact the maintainers confidentially:

- https://github.com/gitreceipt/gitreceipt/security/advisories/new

Please include as much of the following as you can:

- A clear description of the vulnerability and potential impact
- Affected component (`sync.yml` / collector, `@gitreceipt/verifier-web`, `@gitreceipt/verifier-node`, `@gitreceipt/protocol`, `@gitreceipt/renderer`, `@gitreceipt/cli`, or `apps/verifier`)
- Minimal reproduction steps, fixture, or proof-of-concept
- Any suggested fix or mitigation (optional)

We aim to acknowledge reports within **72 hours** and coordinate disclosure once a fix or mitigation is ready.

## Scope

We are especially interested in reports involving:

- **Cryptographic verification bypasses** (Sigstore / Fulcio OIDC certificate validation, Rekor / TSA inclusion checks, RFC 6962 Merkle proofs, OpenTimestamps / Bitcoin PoW verification, or GitHub `web-flow` GPG verification)
- **Supply-chain or workflow injection** in `.github/workflows/sync.yml`, `packages/collector`, or `.github/workflows/release.yml`
- **Cross-site scripting (XSS) or unsafe SVG rendering** in `packages/renderer` or `apps/verifier`
- **Differential divergence** where `@gitreceipt/verifier-web` and `@gitreceipt/verifier-node` disagree on the validity of an artifact
- **CLI command injection or unintended file / credential exposure** in `@gitreceipt/cli`

### Out of Scope

- GitHub unauthenticated REST API rate limits (`60 req/hr`) during optional online owner-ID or upstream repository checks
- Pending OpenTimestamps anchors awaiting Bitcoin block confirmation (`ANCHOR_PENDING`)
- Forged or unsigned local files that the verifier properly rejects as `invalid`
- Content of third-party pull requests or repositories linked from a user's snapshot
