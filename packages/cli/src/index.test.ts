import { describe, expect, it } from 'vitest';

import { runCli } from './index.js';

describe('gitprint CLI bootstrap', () => {
  it('prints version metadata', () => {
    const result = runCli(['--version']);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('v0.1-lite');
    expect(result.stdout).toContain('protocol v0.1');
  });

  it('prints help with renderer themes', () => {
    const result = runCli(['--help']);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('github, swiss, terminal');
  });
});
