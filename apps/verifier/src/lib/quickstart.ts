import type { CardLocale, ThemeName } from '@gitreceipt/protocol';

import type { CardCustomOptions } from './specimen.js';

export const LLMS_INSTALL_VERSION = '0.3.0' as const;
export const LLMS_INSTALL_SHA256 =
  '03d39e537ad5702caef0d52564e51578dea976509525d907fa1dc3ec1011ec6b' as const;
export const LLMS_INSTALL_RAW_URL =
  'https://raw.githubusercontent.com/gitreceipt/gitreceipt/main/docs/llms-install.md' as const;
export const GITHUB_REPO_URL =
  'https://github.com/gitreceipt/gitreceipt' as const;
export const GITHUB_THEMES_GUIDE_URL =
  'https://github.com/gitreceipt/gitreceipt/blob/main/docs/THEMES.md' as const;
export const GITHUB_RELEASES_LATEST_URL =
  'https://github.com/gitreceipt/gitreceipt/releases/latest' as const;
export const PROTOCOL_V02_URL =
  'https://github.com/gitreceipt/gitreceipt/blob/main/docs/protocol-v0.2.md' as const;
export const MANUAL_YAML_EN_URL =
  'https://github.com/gitreceipt/gitreceipt/blob/main/README.md#quickstart' as const;
export const MANUAL_YAML_ZH_URL =
  'https://github.com/gitreceipt/gitreceipt/blob/main/README.zh-CN.md#快速开始' as const;

const SAFE_UNQUOTED_SHELL_VALUE_REGEX = /^[A-Za-z0-9._/@+,-]+$/;

function sanitizeSingleLineArg(raw: string): string {
  return raw
    .replace(/[\u0000-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function quoteShellSingle(raw: string): string {
  const cleaned = sanitizeSingleLineArg(raw);
  return `'${cleaned.replaceAll("'", "'\\''")}'`;
}

function formatShellFlagValue(raw: string): string {
  const cleaned = sanitizeSingleLineArg(raw);
  if (cleaned.length > 0 && SAFE_UNQUOTED_SHELL_VALUE_REGEX.test(cleaned)) {
    return cleaned;
  }
  return quoteShellSingle(cleaned);
}

/**
 * Safely wrap an inline Markdown code span so backticks inside user-entered values
 * (such as `--title`) can never prematurely close the code span and inject prompt text.
 */
export function wrapMarkdownInlineCode(code: string): string {
  let maxRun = 0;
  for (const match of code.matchAll(/`+/g)) {
    if (match[0].length > maxRun) {
      maxRun = match[0].length;
    }
  }
  const fence = '`'.repeat(maxRun + 1);
  const needsSpacePad = code.startsWith('`') || code.endsWith('`');
  return needsSpacePad ? `${fence} ${code} ${fence}` : `${fence}${code}${fence}`;
}

export function formatCustomCliFlags(theme: ThemeName, custom?: CardCustomOptions): string {
  if (!custom) return '';
  const flags: string[] = [];
  if (custom.accent) {
    flags.push(`--accent=${formatShellFlagValue(custom.accent)}`);
  }
  if (custom.featuredPrs !== undefined) {
    const isPortfolioDefault =
      theme === 'portfolio' && custom.featuredPrs === 3 && !(custom.pinnedPrs?.length);
    const isOtherDefault =
      theme !== 'portfolio' && custom.featuredPrs === 0 && !(custom.pinnedPrs?.length);
    if (!isPortfolioDefault && !isOtherDefault) {
      flags.push(`--featured=${String(custom.featuredPrs)}`);
    }
  }
  if (custom.pinnedPrs && custom.pinnedPrs.length > 0) {
    flags.push(`--pin-prs=${formatShellFlagValue(custom.pinnedPrs.join(','))}`);
  }
  if (custom.year !== null && custom.year !== undefined) {
    flags.push(`--year=${String(custom.year)}`);
  }
  if (custom.orgs && custom.orgs.length > 0) {
    flags.push(`--org=${formatShellFlagValue(custom.orgs.join(','))}`);
  }
  if (custom.languages && custom.languages.length > 0) {
    flags.push(`--lang=${formatShellFlagValue(custom.languages.join(','))}`);
  }
  if (custom.customTitle && sanitizeSingleLineArg(custom.customTitle).length > 0) {
    flags.push(`--title=${quoteShellSingle(custom.customTitle)}`);
  }
  if (custom.withFeaturedLinks) {
    flags.push('--with-featured-links');
  }
  return flags.length > 0 ? ` ${flags.join(' ')}` : '';
}

export function cliQuickstartCommands(
  locale: CardLocale,
  theme: ThemeName = 'receipt',
  login?: string | null,
  custom?: CardCustomOptions,
): string {
  const themeFlag = theme === 'receipt' ? '' : ` --theme=${theme}`;
  const customFlags = formatCustomCliFlags(theme, custom);
  const repoSlug = login ? `${login}/${login}` : '<login>/<login>';
  return `cd ${repoSlug}
npx @gitreceipt/cli@0.3.0 init${themeFlag}${locale === 'zh-CN' ? ' --locale=zh-CN' : ''}${customFlags}
git add .github/workflows/gitreceipt.yml README.md
git commit -m "chore: configure GitReceipt"
git push`;
}

export function cliUpgradeCommand(
  locale: CardLocale,
  theme: ThemeName = 'receipt',
  custom?: CardCustomOptions,
): string {
  const themeFlag = theme === 'receipt' ? '' : ` --theme=${theme}`;
  const customFlags = formatCustomCliFlags(theme, custom);
  return `npx @gitreceipt/cli@0.3.0 init${themeFlag}${locale === 'zh-CN' ? ' --locale=zh-CN' : ''}${customFlags} --overwrite-workflow`;
}

export const CLI_QUICKSTART_COMMANDS = cliQuickstartCommands('en');

export const CLI_EXPORT_COMMAND = 'npx @gitreceipt/cli@0.3.0 export <recordId> --out proof.json';

export const agentPromptEn = (
  theme: ThemeName,
  login?: string | null,
  custom?: CardCustomOptions,
) => {
  const repoSlug = login ? `${login}/${login}` : '<login>/<login>';
  const customFlags = formatCustomCliFlags(theme, custom);
  const isDefaultSelection = theme === 'receipt' && customFlags.length === 0;
  const flagsCode = wrapMarkdownInlineCode(`--theme=${theme}${customFlags}`);
  const styleLine = isDefaultSelection
    ? 'Default to `--theme=receipt` (or help me pick from the 6 themes & style presets in the guide first), and follow the steps and safety rules in the guide.'
    : `Use ${flagsCode} and follow the steps and safety rules in the guide.`;
  return `Set up GitReceipt in my GitHub profile repository (${repoSlug}) using the official guide:
${LLMS_INSTALL_RAW_URL}

${styleLine}`;
};

export const AI_AGENT_PROMPT = agentPromptEn('receipt');

export interface SecondaryCliCommand {
  readonly cmd: string;
  readonly desc: string;
}

export const SECONDARY_CLI_COMMANDS: readonly SecondaryCliCommand[] = [
  { cmd: 'npx @gitreceipt/cli@0.3.0 verify <login | file> [--offline]', desc: 'Verify ledger, OTS anchor & GPG receipts' },
  { cmd: 'npx @gitreceipt/cli@0.3.0 doctor', desc: 'Audit workflow pin, OTS proofs & calendar health' },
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
    cli: 'Run npx @gitreceipt/cli@0.3.0 init in your terminal',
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
