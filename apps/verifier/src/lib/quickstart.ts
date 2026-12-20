import type { CardLocale, ThemeName } from '@gitreceipt/protocol';

export const LLMS_INSTALL_VERSION = '0.2.1' as const;
export const LLMS_INSTALL_SHA256 =
  '20d1551602c471f7cbbd3a708bb52cda5203e56f556d79652ded7275741b97f4' as const;
export const LLMS_INSTALL_RAW_URL =
  'https://raw.githubusercontent.com/gitreceipt/gitreceipt/main/docs/llms-install.md' as const;
export const GITHUB_REPO_URL =
  'https://github.com/gitreceipt/gitreceipt' as const;
export const GITHUB_RELEASES_LATEST_URL =
  'https://github.com/gitreceipt/gitreceipt/releases/latest' as const;
export const PROTOCOL_V02_URL =
  'https://github.com/gitreceipt/gitreceipt/blob/main/docs/protocol-v0.2.md' as const;
export const MANUAL_YAML_EN_URL =
  'https://github.com/gitreceipt/gitreceipt/blob/main/README.md#quickstart' as const;
export const MANUAL_YAML_ZH_URL =
  'https://github.com/gitreceipt/gitreceipt/blob/main/README.zh-CN.md#快速开始' as const;

export function cliQuickstartCommands(
  locale: CardLocale,
  theme: ThemeName = 'receipt',
  login?: string | null,
): string {
  const themeFlag = theme === 'receipt' ? '' : ` --theme=${theme}`;
  const repoSlug = login ? `${login}/${login}` : '<login>/<login>';
  return `cd ${repoSlug}
npx @gitreceipt/cli@0.2.1 init${themeFlag}${locale === 'zh-CN' ? ' --locale=zh-CN' : ''}
git add .github/workflows/gitreceipt.yml README.md
git commit -m "chore: configure GitReceipt"
git push`;
}

export function cliUpgradeCommand(locale: CardLocale, theme: ThemeName = 'receipt'): string {
  const themeFlag = theme === 'receipt' ? '' : ` --theme=${theme}`;
  return `npx @gitreceipt/cli@0.2.1 init${themeFlag}${locale === 'zh-CN' ? ' --locale=zh-CN' : ''} --overwrite-workflow`;
}

export const CLI_QUICKSTART_COMMANDS = cliQuickstartCommands('en');

export const CLI_EXPORT_COMMAND = 'npx @gitreceipt/cli@0.2.1 export <recordId> --out proof.json';

export const agentPromptEn = (theme: ThemeName, login?: string | null) => {
  const repoSlug = login ? `${login}/${login}` : '<login>/<login>';
  return `Set up GitReceipt in my GitHub profile repository (${repoSlug}) using the official guide:
${LLMS_INSTALL_RAW_URL}

Use \`--theme=${theme}\` and follow the steps and safety rules in the guide.`;
};

export const AI_AGENT_PROMPT = agentPromptEn('receipt');

export interface SecondaryCliCommand {
  readonly cmd: string;
  readonly desc: string;
}

export const SECONDARY_CLI_COMMANDS: readonly SecondaryCliCommand[] = [
  { cmd: 'npx @gitreceipt/cli@0.2.1 verify <login | file> [--offline]', desc: 'Verify ledger, OTS anchor & GPG receipts' },
  { cmd: 'npx @gitreceipt/cli@0.2.1 doctor', desc: 'Audit workflow pin, OTS proofs & calendar health' },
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
    aspect: 'How you start',
    cli: 'Run npx @gitreceipt/cli@0.2.1 init in your terminal',
    agent: 'Paste the 3-line prompt into your AI assistant',
  },
  {
    aspect: 'Files changed',
    cli: 'Workflow file + README card block only',
    agent: 'Same workflow file + README card block',
  },
  {
    aspect: 'After pushing',
    cli: 'Actions syncs daily on a separate branch — no token needed',
    agent: 'Same daily sync + built-in health check',
  },
];
