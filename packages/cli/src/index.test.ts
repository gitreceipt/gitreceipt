import { describe, expect, it } from 'vitest';

import { runCli } from './index.js';

describe('gitreceipt CLI router', () => {
  it('prints version metadata', async () => {
    const result = await runCli(['--version']);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('gitreceipt 0.1.0');
    expect(result.stdout).toContain('v0.1-lite');
    expect(result.stdout).toContain('protocol v0.1');
  });

  it('prints help with commands and supported themes', async () => {
    const result = await runCli(['--help']);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('init');
    expect(result.stdout).toContain('doctor');
    expect(result.stdout).toContain('github, swiss, terminal');
    expect(result.stdout).toContain('verify');
    expect(result.stdout).toContain('export');
    expect(result.stdout).toContain('archive');
    expect(result.stdout).toContain('retract');
  });

  it('prints helpful P1 roadmap messages for verify, export, archive, and retract', async () => {
    for (const cmd of ['verify', 'export', 'archive', 'retract']) {
      const result = await runCli([cmd]);
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain(`gitreceipt ${cmd}`);
      expect(result.stderr).toContain('P1');
      expect(result.stderr).toContain('Stage 2');
    }
  });

  it('rejects unknown commands cleanly', async () => {
    const result = await runCli(['nonexistent']);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('unknown command "nonexistent"');
  });
});
