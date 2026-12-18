import {
  BRAND_NAME,
  CLI_COMMAND,
  PROTOCOL_PROFILE,
  PROTOCOL_VERSION,
  SUPPORTED_THEMES,
} from '@gitreceipt/protocol';

import { runDoctorCommand } from './commands/doctor.js';
import { runInitCommand } from './commands/init.js';
import { EMBEDDED_RELEASE } from './embedded-release.js';
import type { CliDeps, CliOutput } from './git-utils.js';

export { EMBEDDED_RELEASE, type EmbeddedReleaseMetadata } from './embedded-release.js';
export {
  checkGhAvailability,
  defaultExecCommand,
  getOriginRemoteUrl,
  isInsideGitRepo,
  parseGitHubRemoteUrl,
  type CliDeps,
  type CliOutput,
  type CommandExecResult,
  type DataBranchCheckResult,
  type GitHubRepoRef,
  type ManifestReadResult,
  type PromptAdapter,
  type WorkflowStateResult,
} from './git-utils.js';
export {
  extractExistingCronMinute,
  generateDependabotYaml,
  generateReadmeSnippet,
  generateWorkflowYaml,
  pickRandomCronMinute,
  upsertReadmeSnippet,
  type ReadmeSnippetOptions,
  type UpsertReadmeResult,
  type WorkflowTemplateOptions,
} from './templates.js';
export {
  inspectWorkflowYaml,
  type ParsedUsesReference,
  type WorkflowInspection,
} from './workflow-parser.js';
export { runInitCommand } from './commands/init.js';
export {
  runDoctorCommand,
  type DoctorCheckResult,
  type DoctorCheckStatus,
  type DoctorReport,
} from './commands/doctor.js';

const P1_COMMANDS: Readonly<Record<string, string>> = {
  verify:
    'Offline & remote cryptographic verification of signed Ledger Heads, snapshot bundles, and single-record exports',
  export:
    'Export a self-contained single-record proof JSON with computed RFC 6962 Merkle audit path',
  archive:
    'Download and triple-hash-verify PR .diff files locally (~/.gitreceipt/archive/<userId>/)',
  retract:
    'Remove a record and write a pending tombstone so subsequent syncs drop it cleanly',
};

function formatMainHelp(): string {
  return [
    `${CLI_COMMAND} ${EMBEDDED_RELEASE.version} — ${BRAND_NAME} ${PROTOCOL_PROFILE} (protocol v${PROTOCOL_VERSION})`,
    '',
    `Usage: ${CLI_COMMAND} <command> [options]`,
    '',
    'Commands (Stage 1 / P0):',
    '  init       Configure .github/workflows/gitreceipt.yml and inject README.md card snippet',
    '  doctor     Inspect workflow permissions, collector pinning, data branch, manifest freshness, and Actions state',
    '',
    'Planned Commands (P1 / v0.1-lite Stage 2):',
    '  verify     Verify signed Ledger Head, offline snapshot-bundle.json, or single-record export',
    '  export     Export a single contribution record with RFC 6962 Merkle audit path',
    '  archive    Archive and triple-hash-verify PR .diff files locally outside GitHub',
    '  retract    Retract a record with a tombstone entry',
    '',
    'Global Options:',
    '  -v, --version    Print CLI and protocol version information',
    '  -h, --help       Show this help message',
    '',
    `Supported themes: ${SUPPORTED_THEMES.join(', ')}`,
    `Run "${CLI_COMMAND} <command> --help" for command-specific options.`,
    '',
  ].join('\n');
}

export async function runCli(
  argv: readonly string[],
  deps: CliDeps = {},
): Promise<CliOutput> {
  const [command, ...rest] = argv;

  if (command === '--version' || command === '-v') {
    return {
      stdout: `${CLI_COMMAND} ${EMBEDDED_RELEASE.version} (${PROTOCOL_PROFILE}, protocol v${PROTOCOL_VERSION})\n`,
      stderr: '',
      exitCode: 0,
    };
  }

  if (command === undefined || command === '--help' || command === '-h') {
    return {
      stdout: formatMainHelp(),
      stderr: '',
      exitCode: 0,
    };
  }

  if (command === 'init') {
    return runInitCommand(rest, deps);
  }

  if (command === 'doctor') {
    return runDoctorCommand(rest, deps);
  }

  const p1Summary = P1_COMMANDS[command];
  if (p1Summary !== undefined) {
    return {
      stdout: '',
      stderr: [
        `${CLI_COMMAND} ${command}: scheduled for P1 (${PROTOCOL_PROFILE} Stage 2) and not yet available in this P0 build.`,
        `Planned capability: ${p1Summary}.`,
        `Available now: "${CLI_COMMAND} init" and "${CLI_COMMAND} doctor". Run "${CLI_COMMAND} --help" for details.`,
        '',
      ].join('\n'),
      exitCode: 1,
    };
  }

  return {
    stdout: '',
    stderr: `${CLI_COMMAND}: unknown command "${command}". Run "${CLI_COMMAND} --help" for usage.\n`,
    exitCode: 1,
  };
}
