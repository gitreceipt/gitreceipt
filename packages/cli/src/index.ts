import {
  BRAND_NAME,
  CLI_COMMAND,
  DEFAULT_THEME,
  PROTOCOL_V02_PROFILE,
  PROTOCOL_V02_VERSION,
  SUPPORTED_THEMES,
} from '@gitreceipt/protocol';

import { runArchiveCommand } from './commands/archive.js';
import { runDoctorCommand } from './commands/doctor.js';
import { runExportCommand } from './commands/export.js';
import { runInitCommand } from './commands/init.js';
import { runRetractCommand } from './commands/retract.js';
import { runVerifyCommand } from './commands/verify.js';
import { EMBEDDED_RELEASE } from './embedded-release.js';
import type { CliDeps, CliOutput } from './git-utils.js';

export {
  EMBEDDED_BUNDLE_COMMIT_SHA,
  EMBEDDED_RELEASE,
  EMBEDDED_RELEASED_AT,
  EMBEDDED_WORKFLOW_COMMIT_SHA,
  RELEASE_TAG,
  RELEASE_VERSION,
  collectorRelease,
  getCliAlgorithmPolicy,
  type EmbeddedReleaseMetadata,
} from './embedded-release.js';
export {
  checkGhAvailability,
  defaultExecCommand,
  defaultReadGitBinary,
  getOriginRemoteUrl,
  isInsideGitRepo,
  isSafeRecordId,
  parseGitHubRemoteUrl,
  type CliDeps,
  type CliOutput,
  type CommandExecResult,
  type DataBranchCheckResult,
  type GitHubRepoRef,
  type ManifestReadResult,
  type OtsCalendarsCheckResult,
  type OtsProofInfo,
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
export {
  SNAPSHOT_CLAIM_SCOPE_NOTICE,
  runVerifyCommand,
} from './commands/verify.js';
export { runExportCommand } from './commands/export.js';
export {
  runArchiveCommand,
  type ArchiveRecordOutcome,
  type ArchiveRecordStatus,
  type ArchiveReport,
} from './commands/archive.js';
export { runRetractCommand } from './commands/retract.js';

function formatMainHelp(): string {
  return [
    `${CLI_COMMAND} ${EMBEDDED_RELEASE.version} — ${BRAND_NAME} ${PROTOCOL_V02_PROFILE} (protocol v${PROTOCOL_V02_VERSION})`,
    '',
    `Usage: ${CLI_COMMAND} <command> [options]`,
    '',
    'Commands:',
    '  init       Configure .github/workflows/gitreceipt.yml and inject README.md card snippet',
    '  doctor     Inspect workflow permissions, collector pinning, data branch, manifest freshness, and Actions state',
    '  verify     Verify a ledger directory, offline snapshot-bundle.json, single-record export, or GitHub username',
    '  export     Export a single contribution record with freshly computed RFC 6962 Merkle audit path',
    '  archive    Download and triple-hash-verify PR .diff files locally outside GitHub',
    '  retract    Retract a record and write a pending tombstone without altering signed head/leaves/index/manifest',
    '',
    'Global Options:',
    '  -v, --version    Print CLI and protocol version information',
    '  -h, --help       Show this help message',
    '',
    `Supported themes: ${SUPPORTED_THEMES.join(', ')} (default: ${DEFAULT_THEME})`,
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
      stdout: `${CLI_COMMAND} ${EMBEDDED_RELEASE.version} (${PROTOCOL_V02_PROFILE}, protocol v${PROTOCOL_V02_VERSION})\n`,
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

  switch (command) {
    case 'init':
      return runInitCommand(rest, deps);
    case 'doctor':
      return runDoctorCommand(rest, deps);
    case 'verify':
      return runVerifyCommand(rest, deps);
    case 'export':
      return runExportCommand(rest, deps);
    case 'archive':
      return runArchiveCommand(rest, deps);
    case 'retract':
      return runRetractCommand(rest, deps);
    default:
      return {
        stdout: '',
        stderr: `${CLI_COMMAND}: unknown command "${command}". Run "${CLI_COMMAND} --help" for usage.\n`,
        exitCode: 1,
      };
  }
}
