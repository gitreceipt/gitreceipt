# @gitreceipt/cli

**Show the world where your pull requests landed.**

Official CLI for [GitReceipt](https://github.com/gitreceipt/gitreceipt) — static light & dark GitHub Profile README receipts for your merged external open-source pull requests. Zero Personal Access Tokens, zero `main` branch clutter, and independently verifiable in the [browser verifier](https://gitreceipt.org/) or offline via CLI.

## Quickstart

Requires **Node.js >= 22.22.2**:

```bash
cd <login>/<login>
npx @gitreceipt/cli@0.3.0 init
git add .github/workflows/gitreceipt.yml README.md
git commit -m "chore: configure GitReceipt"
git push
```

Use `--theme=receipt|portfolio|stamp|github|emission|rail`, `--locale=zh-CN`, `--accent=<preset|#rrggbb>`, `--featured=0-5`, `--pin-prs=<owner/repo#num>`, `--with-featured-links`, `--year=YYYY`, `--org=<orgs>`, `--lang=<langs>`, and `--title="..."` as needed. Pushing starts the first sync automatically and writes generated SVG cards and signed ledger data to the isolated `gitreceipt-data` orphan branch.

## Commands

| Command | Description |
|---|---|
| `npx @gitreceipt/cli@0.3.0 init` | Write the pinned `.github/workflows/gitreceipt.yml` and insert the `<!-- GITRECEIPT:START/END -->` card block into `README.md`. |
| `npx @gitreceipt/cli@0.3.0 doctor` | Check workflow permissions, collector pin, `gitreceipt-data` branch health, and OpenTimestamps status. |
| `npx @gitreceipt/cli@0.3.0 verify <login \| file>` | Independently verify a GitHub profile or local snapshot/export JSON (`--offline`, `--diff <file>`, `--json`). |
| `npx @gitreceipt/cli@0.3.0 export <recordId> --out proof.json` | Export a self-contained offline proof JSON for a single pull request. |
| `npx @gitreceipt/cli@0.3.0 archive` | Download and verify local `.diff` patches outside GitHub. |
| `npx @gitreceipt/cli@0.3.0 retract <recordId> --reason=privacy` | Remove a record from the active ledger and write a retraction tombstone. |

## Links

- GitHub Repository: https://github.com/gitreceipt/gitreceipt
- Browser Verifier & Live Preview: https://gitreceipt.org/
- Protocol Specification (`v0.2`): https://github.com/gitreceipt/gitreceipt/blob/main/docs/protocol-v0.2.md
- License: MIT
