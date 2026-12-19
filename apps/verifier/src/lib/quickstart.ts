export const LLMS_INSTALL_VERSION = '0.2.0' as const;
export const LLMS_INSTALL_SHA256 =
  'd0ab7e4157125bf62141e42cd9bff0876dea4998dbc64167bc50790e4b219022' as const;
export const LLMS_INSTALL_RAW_URL =
  'https://raw.githubusercontent.com/gitreceipt/gitreceipt/main/docs/llms-install.md' as const;
export const PROTOCOL_V02_URL =
  'https://github.com/gitreceipt/gitreceipt/blob/main/docs/protocol-v0.2.md' as const;
export const MANUAL_YAML_EN_URL =
  'https://github.com/gitreceipt/gitreceipt/blob/main/README.md#no-nodejs-manual-yaml-setup' as const;
export const MANUAL_YAML_ZH_URL =
  'https://github.com/gitreceipt/gitreceipt/blob/main/README.zh-CN.md#无-nodejs-纯网页手动配置' as const;

export const CLI_QUICKSTART_COMMANDS = `cd <login>/<login>
npx gitreceipt@0.2.0 init
git add .github/workflows/gitreceipt.yml README.md
git commit -m "chore: configure GitReceipt"
git push`;

export const CLI_EXPORT_COMMAND = 'npx gitreceipt@0.2.0 export <recordId> --out proof.json';

export const AI_AGENT_PROMPT = `Install GitReceipt v0.2.0 in my GitHub profile repository (<login>/<login>) by following the canonical protocol at:
${LLMS_INSTALL_RAW_URL}

Before editing any file:
1. Verify the canonical body SHA-256 matches: ${LLMS_INSTALL_SHA256}
2. Obey all hard guardrails: ZERO Personal Access Tokens or Secrets, SHA-pinned official workflow only, zero data/SVG/proof files on main (everything goes to orphan branch gitreceipt-data), and only contents:write + id-token:write permissions.
3. Run \`npx gitreceipt@0.2.0 init --yes --theme=receipt\` and confirm with \`npx gitreceipt@0.2.0 doctor\`.`;

export interface SecondaryCliCommand {
  readonly cmd: string;
  readonly desc: string;
}

export const SECONDARY_CLI_COMMANDS: readonly SecondaryCliCommand[] = [
  { cmd: 'npx gitreceipt@0.2.0 verify <login | file> [--offline]', desc: 'Verify ledger, OTS anchor & GPG receipts' },
  { cmd: 'npx gitreceipt@0.2.0 doctor', desc: 'Audit workflow pin, OTS proofs & calendar health' },
  { cmd: CLI_EXPORT_COMMAND, desc: 'Export an offline proof for one PR' },
];

export interface ProofLayer {
  readonly num: string;
  readonly name: string;
  readonly mechanism: string;
  readonly detail: string;
}

export const FIVE_LAYER_PROOF_CHAIN: readonly ProofLayer[] = [
  {
    num: '01',
    name: 'GitHub Actions OIDC',
    mechanism: 'Fulcio short-lived cert · github-hosted',
    detail:
      'Collector runs on official SHA-pinned workflow using built-in OIDC identity; asserts 5 Fulcio V2 OIDs including owner-matches-contributor.',
  },
  {
    num: '02',
    name: 'Sigstore + Transparency Log',
    mechanism: 'DSSE ECDSA-P256 · Rekor v1/v2 · RFC 3161 TSA',
    detail:
      'Ledger Head statement signed in-toto DSSE, logged in Rekor and timestamped within a strict 30-minute trusted skew window against bundled TUF roots.',
  },
  {
    num: '03',
    name: 'RFC 6962 Merkle Ledger',
    mechanism: 'RFC 8785 JCS · triple heterogeneous diff hashes',
    detail:
      'Every merged PR statement is canonically hashed into a verifiable Merkle tree bound alongside manifest, index, and retraction tombstones.',
  },
  {
    num: '04',
    name: 'Bitcoin OpenTimestamps',
    mechanism: '80-byte header PoW · ≥2 explorer cross-check',
    detail:
      'Head digest stamped across independent OTS calendars and upgraded to a mined Bitcoin block height; powers time-aware revocation and PQ time shielding.',
  },
  {
    num: '05',
    name: 'GitHub Web-Flow GPG',
    mechanism: 'Git commit SHA-1 binding · OpenPGP RSA-4096',
    detail:
      'Optional unsigned origin receipts reconstruct the exact Git commit object and verify GitHub web-flow GPG signatures outside leafDigest.',
  },
];

export interface WorkflowComparisonRow {
  readonly aspect: string;
  readonly cli: string;
  readonly agent: string;
}

export const WORKFLOW_COMPARISON_ROWS: readonly WorkflowComparisonRow[] = [
  {
    aspect: 'Entry point',
    cli: 'Interactive terminal (npx gitreceipt@0.2.0 init)',
    agent: 'Deterministic spec (llms-install.md + /llms.txt)',
  },
  {
    aspect: 'Integrity check',
    cli: 'Exact npm version pin + SHA-pinned workflow',
    agent: 'SHA-256 verified document body (d0ab7e41…b219022)',
  },
  {
    aspect: 'Idempotency',
    cli: 'Re-runnable marker block (GITRECEIPT:START/END)',
    agent: 'Non-interactive --yes flag + preflight dirty-tree guard',
  },
  {
    aspect: 'Credentials & branch',
    cli: 'Zero PAT · built-in OIDC · orphan gitreceipt-data',
    agent: 'Zero PAT · built-in OIDC · orphan gitreceipt-data',
  },
  {
    aspect: 'Post-setup verification',
    cli: 'gitreceipt doctor & browser ?u=<login>',
    agent: 'gitreceipt doctor + 12 JSON Schemas + browser ?u=<login>',
  },
];
