import { describe, expect, it } from 'vitest';

import { EMBEDDED_RELEASE, runCli } from './index.js';

describe('gitreceipt CLI router', () => {
  it('prints version metadata', async () => {
    const result = await runCli(['--version']);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain(`gitreceipt ${EMBEDDED_RELEASE.version}`);
    expect(result.stdout).toContain('v0.2-full-proof');
    expect(result.stdout).toContain('protocol v0.2');
  });

  it('prints help with all 6 P0+P1 commands and supported themes', async () => {
    const result = await runCli(['--help']);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('init');
    expect(result.stdout).toContain('doctor');
    expect(result.stdout).toContain('verify');
    expect(result.stdout).toContain('export');
    expect(result.stdout).toContain('archive');
    expect(result.stdout).toContain('retract');
    expect(result.stdout).toContain('receipt, portfolio, stamp, github, emission, rail');
    expect(result.stdout).toContain('(default: receipt)');
  });

  it('supports --help on every subcommand (init, doctor, verify, export, archive, retract)', async () => {
    for (const cmd of ['init', 'doctor', 'verify', 'export', 'archive', 'retract']) {
      const result = await runCli([cmd, '--help']);
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain(`Usage: gitreceipt ${cmd}`);
    }
  });

  it('rejects unknown commands cleanly', async () => {
    const result = await runCli(['nonexistent']);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('unknown command "nonexistent"');
  });
});
