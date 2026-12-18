import { PROTOCOL_PROFILE, PROTOCOL_VERSION } from '@gitprint/protocol';
import { SUPPORTED_THEMES } from '@gitprint/renderer';

export interface CliOutput {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
}

export function runCli(argv: readonly string[]): CliOutput {
  const [command] = argv;

  if (command === '--version' || command === '-v') {
    return {
      stdout: `gitprint ${PROTOCOL_PROFILE} (protocol v${PROTOCOL_VERSION})\n`,
      stderr: '',
      exitCode: 0,
    };
  }

  if (command === undefined || command === '--help' || command === '-h') {
    return {
      stdout: [
        `gitprint — ${PROTOCOL_PROFILE} (protocol v${PROTOCOL_VERSION})`,
        `Themes: ${SUPPORTED_THEMES.join(', ')}`,
        'Status: P0 workspace bootstrap (subcommands not yet implemented)',
        '',
      ].join('\n'),
      stderr: '',
      exitCode: 0,
    };
  }

  return {
    stdout: '',
    stderr: `gitprint: command "${command}" is not implemented yet (P0 bootstrap).\n`,
    exitCode: 1,
  };
}
