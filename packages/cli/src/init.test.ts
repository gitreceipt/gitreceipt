import { execFileSync } from 'node:child_process';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  README_MARKER_END,
  README_MARKER_START,
  VERIFIER_BASE_URL,
  WORKFLOW_PATH,
} from '@gitreceipt/protocol';

import {
  EMBEDDED_RELEASE,
  defaultExecCommand,
  extractExistingCronMinute,
  runCli,
  type CliDeps,
} from './index.js';

const tempDirs: string[] = [];

async function createTempGitRepo(remoteUrl?: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'gitreceipt-cli-init-'));
  tempDirs.push(dir);
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  if (remoteUrl !== undefined) {
    execFileSync('git', ['remote', 'add', 'origin', remoteUrl], { cwd: dir, stdio: 'ignore' });
  }
  return dir;
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

function makeDepsWithGh(ghInstalled: boolean, ghAuthenticated = true): CliDeps {
  return {
    execCommand: async (command, args, options) => {
      if (command === 'gh') {
        if (!ghInstalled) {
          return { stdout: '', stderr: 'gh: command not found', exitCode: 127 };
        }
        if (args[0] === '--version') {
          return { stdout: 'gh version 2.70.0\n', stderr: '', exitCode: 0 };
        }
        if (args[0] === 'auth') {
          return {
            stdout: ghAuthenticated ? 'Logged in to github.com\n' : '',
            stderr: ghAuthenticated ? '' : 'Not logged in',
            exitCode: ghAuthenticated ? 0 : 1,
          };
        }
      }
      return defaultExecCommand(command, args, options);
    },
  };
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('gitreceipt init', () => {
  it('initializes a profile repo (<user>/<user>) with zero warnings, disclosures, and no dependabot by default', async () => {
    const dir = await createTempGitRepo('https://github.com/Alice/alice.git');
    await writeFile(path.join(dir, 'README.md'), '# Hi there, I am Alice\n', 'utf8');

    const result = await runCli(['init', '--yes', '--cwd', dir], makeDepsWithGh(true, true));

    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe('');
    expect(result.stdout).toContain('Detected GitHub repository: Alice/alice');
    expect(result.stdout).toContain('minute-level caching');
    expect(result.stdout).toContain('Zero PAT required');
    expect(result.stdout).toContain('gitreceipt-data');
    expect(result.stdout).toContain('offline snapshot');
    expect(result.stdout).toContain('outside GitHub');
    expect(result.stdout).toContain('only public external MERGED PRs are collected by default');
    expect(result.stdout).toContain('include_stats_only: false');
    expect(result.stdout).toContain(
      'git add .github/workflows/gitreceipt.yml README.md && git commit -m "chore: configure GitReceipt" && git push',
    );
    expect(result.stdout).toContain('gh run watch');

    const workflow = await readFile(path.join(dir, WORKFLOW_PATH), 'utf8');
    expect(workflow).toContain("paths:\n      - '.github/workflows/gitreceipt.yml'");
    expect(workflow).toContain('branches: [main, master]');
    expect(workflow).toContain('contents: write');
    expect(workflow).toContain('id-token: write');
    expect(workflow).not.toContain('actions: write');
    expect(workflow).not.toContain('include_stats_only:');
    expect(workflow).toContain(
      `uses: ${EMBEDDED_RELEASE.workflowUsesPrefix}${EMBEDDED_RELEASE.defaultWorkflowRef} # ${EMBEDDED_RELEASE.tag}`,
    );
    expect(workflow).toContain('theme: receipt');

    const cronMinute = extractExistingCronMinute(workflow);
    expect(cronMinute).not.toBeNull();
    expect(cronMinute!).toBeGreaterThanOrEqual(0);
    expect(cronMinute!).toBeLessThanOrEqual(59);

    const readme = await readFile(path.join(dir, 'README.md'), 'utf8');
    expect(readme).toContain(README_MARKER_START);
    expect(readme).toContain(README_MARKER_END);
    expect(readme).toContain('https://raw.githubusercontent.com/Alice/alice/gitreceipt-data/cards/summary-dark.svg');
    expect(readme).toContain('https://raw.githubusercontent.com/Alice/alice/gitreceipt-data/cards/summary-light.svg');
    expect(readme).toContain('https://github.com/Alice/alice/tree/gitreceipt-data');
    expect(readme).toContain(`${VERIFIER_BASE_URL}?u=Alice`);
    expect(readme).toContain('Verify this receipt');
    expect(readme).toContain(
      'https://raw.githubusercontent.com/Alice/alice/gitreceipt-data/ledger/snapshot-bundle.json',
    );
    expect(readme).toContain('Download offline snapshot');
    expect(readme.toLowerCase()).not.toContain('backed up');
    expect(readme).toContain('# Hi there, I am Alice');

    expect(await fileExists(path.join(dir, '.github/dependabot.yml'))).toBe(false);
  });

  it('warns on non-profile repositories (<owner>/<other>) while still succeeding', async () => {
    const dir = await createTempGitRepo('git@github.com:alice/my-project.git');

    const result = await runCli(['init', '--yes', '--cwd', dir], makeDepsWithGh(false));

    expect(result.exitCode).toBe(0);
    expect(result.stderr).toContain('Warning:');
    expect(result.stderr).toContain('not a GitHub profile repository');
    expect(result.stderr).toContain('alice/alice');
    expect(result.stdout).not.toContain('gh run watch');

    const readme = await readFile(path.join(dir, 'README.md'), 'utf8');
    expect(readme).toContain('https://github.com/alice/my-project/tree/gitreceipt-data');
  });

  it('is idempotent: running init twice keeps exactly one marker block and updates cleanly', async () => {
    const dir = await createTempGitRepo('https://github.com/bob/bob.git');
    await writeFile(path.join(dir, 'README.md'), '# Bob\n\nSome content.\n', 'utf8');

    const first = await runCli(['init', '--yes', '--theme=receipt', '--cwd', dir], makeDepsWithGh(false));
    expect(first.exitCode).toBe(0);

    const firstWorkflow = await readFile(path.join(dir, WORKFLOW_PATH), 'utf8');
    const firstReadme = await readFile(path.join(dir, 'README.md'), 'utf8');

    // Second run with identical args preserves cron minute and makes no duplicate blocks
    const second = await runCli(['init', '--yes', '--theme=receipt', '--cwd', dir], makeDepsWithGh(false));
    expect(second.exitCode).toBe(0);
    expect(second.stdout).toContain('Unchanged .github/workflows/gitreceipt.yml');
    expect(second.stdout).toContain('Unchanged README.md');

    const secondWorkflow = await readFile(path.join(dir, WORKFLOW_PATH), 'utf8');
    const secondReadme = await readFile(path.join(dir, 'README.md'), 'utf8');
    expect(secondWorkflow).toBe(firstWorkflow);
    expect(secondReadme).toBe(firstReadme);
    expect(secondReadme.split(README_MARKER_START).length - 1).toBe(1);
    expect(secondReadme.split(README_MARKER_END).length - 1).toBe(1);

    // Third run with updated theme & flags updates workflow cleanly and keeps one README block
    const third = await runCli(
      [
        'init',
        '--yes',
        '--theme=rail',
        '--min-stars=100',
        '--exclude-self-merged',
        'false',
        '--include-stats-only',
        '--show-stats',
        'true',
        '--no-origin-receipt',
        '--cwd',
        dir,
      ],
      makeDepsWithGh(false),
    );
    expect(third.exitCode).toBe(0);
    const thirdWorkflow = await readFile(path.join(dir, WORKFLOW_PATH), 'utf8');
    expect(thirdWorkflow).toContain('theme: rail');
    expect(thirdWorkflow).toContain('min_stars: 100');
    expect(thirdWorkflow).toContain('exclude_self_merged: false');
    expect(thirdWorkflow).toContain('include_origin_receipt: false');
    expect(thirdWorkflow).toContain('show_stats: true');

    const thirdReadme = await readFile(path.join(dir, 'README.md'), 'utf8');
    expect(thirdReadme.split(README_MARKER_START).length - 1).toBe(1);
    expect(thirdReadme.split(README_MARKER_END).length - 1).toBe(1);
  });

  it('creates .github/dependabot.yml only when --dependabot is explicitly passed', async () => {
    const dir = await createTempGitRepo('https://github.com/carol/carol.git');

    const withoutFlag = await runCli(['init', '--yes', '--no-readme', '--cwd', dir], makeDepsWithGh(false));
    expect(withoutFlag.exitCode).toBe(0);
    expect(await fileExists(path.join(dir, '.github/dependabot.yml'))).toBe(false);
    expect(await fileExists(path.join(dir, 'README.md'))).toBe(false);

    const withFlag = await runCli(
      ['init', '--yes', '--no-readme', '--dependabot', '--cwd', dir],
      makeDepsWithGh(false),
    );
    expect(withFlag.exitCode).toBe(0);
    expect(await fileExists(path.join(dir, '.github/dependabot.yml'))).toBe(true);
    const dependabot = await readFile(path.join(dir, '.github/dependabot.yml'), 'utf8');
    expect(dependabot).toContain("package-ecosystem: 'github-actions'");
    expect(dependabot).toContain("interval: 'weekly'");
  });

  it('supports interactive 3-step prompt (theme, min-stars, README injection)', async () => {
    const dir = await createTempGitRepo('https://github.com/dave/dave.git');
    const answers = ['emission', '50', 'n'];
    const questions: string[] = [];

    const result = await runCli(['init', '--cwd', dir], {
      ...makeDepsWithGh(false),
      isInteractive: true,
      createPrompt: () => ({
        ask: async (q: string) => {
          questions.push(q);
          return answers.shift() ?? '';
        },
        close: () => undefined,
      }),
    });

    expect(result.exitCode).toBe(0);
    expect(questions).toHaveLength(3);
    const workflow = await readFile(path.join(dir, WORKFLOW_PATH), 'utf8');
    expect(workflow).toContain('theme: emission');
    expect(workflow).toContain('min_stars: 50');
    expect(await fileExists(path.join(dir, 'README.md'))).toBe(false);
  });

  it('rejects invalid flags and out-of-range flag values', async () => {
    const dir = await createTempGitRepo('https://github.com/eve/eve.git');
    const cases: readonly (readonly string[])[] = [
      ['init', '--unknown-flag', '--cwd', dir],
      ['init', '--yes', '--theme=neon', '--cwd', dir],
      ['init', '--yes', '--theme=swiss', '--cwd', dir],
      ['init', '--yes', '--theme=terminal', '--cwd', dir],
      ['init', '--yes', '--min-stars=-1', '--cwd', dir],
      ['init', '--yes', '--top-repos=0', '--cwd', dir],
      ['init', '--yes', '--top-repos=21', '--cwd', dir],
      ['init', '--yes', '--cron-minute=60', '--cwd', dir],
      ['init', '--yes', '--exclude-repo-ids=abc', '--cwd', dir],
      ['init', '--yes', '--show-stats=maybe', '--cwd', dir],
      ['init', '--yes', '--theme'],
    ];

    for (const argv of cases) {
      const res = await runCli(argv, makeDepsWithGh(false));
      expect(res.exitCode).toBe(1);
      expect(res.stderr.length).toBeGreaterThan(0);
    }
  });

  it('keeps randomized cron minutes within 0..59 across fresh initializations', async () => {
    for (let i = 0; i < 10; i += 1) {
      const dir = await createTempGitRepo('https://github.com/frank/frank.git');
      const res = await runCli(['init', '--yes', '--no-readme', '--cwd', dir], makeDepsWithGh(false));
      expect(res.exitCode).toBe(0);
      const workflow = await readFile(path.join(dir, WORKFLOW_PATH), 'utf8');
      const minute = extractExistingCronMinute(workflow);
      expect(minute).not.toBeNull();
      expect(minute!).toBeGreaterThanOrEqual(0);
      expect(minute!).toBeLessThanOrEqual(59);
    }
  });

  it('fails cleanly when run outside a git repository', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'gitreceipt-cli-nogit-'));
    tempDirs.push(dir);

    const res = await runCli(['init', '--yes', '--cwd', dir], makeDepsWithGh(false));
    expect(res.exitCode).toBe(1);
    expect(res.stderr).toContain('not inside a Git repository');
  });

  it('writes a Chinese workflow and profile block for --locale and rejects invalid locales', async () => {
    const cwd = await createTempGitRepo('https://github.com/alice/alice.git');
    const init = (language: string) => runCli(['init', '--yes', '--theme=rail', language], { cwd, ...makeDepsWithGh(false) });
    expect((await init('--locale=invalid')).exitCode).toBe(1);
    expect(await fileExists(path.join(cwd, WORKFLOW_PATH))).toBe(false);
    expect((await init('--locale=zh-CN')).exitCode).toBe(0);
    expect((await init('--locale=zh')).exitCode).toBe(0);
    const workflow = await readFile(path.join(cwd, WORKFLOW_PATH), 'utf8');
    expect(workflow).toContain('theme: rail');
    expect(workflow).toContain('locale: zh-CN');
    const readme = await readFile(path.join(cwd, 'README.md'), 'utf8');
    expect(readme).toContain('下载离线快照');
    expect(readme).toContain('?u=alice&amp;lang=zh');
  });

  it('uses the remote default branch for a custom profile branch', async () => {
    const cwd = await createTempGitRepo('https://github.com/alice/alice.git');
    execFileSync('git', ['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/profile'], { cwd });
    const result = await runCli(['init', '--yes'], { cwd, ...makeDepsWithGh(false) });
    expect(result.exitCode).toBe(0);
    expect(await readFile(path.join(cwd, WORKFLOW_PATH), 'utf8')).toContain("branches: ['profile']");
  });

  it('validates README markers before changing files and protects manual edits', async () => {
    const cwd = await createTempGitRepo('https://github.com/alice/alice.git');
    const init = (...args: string[]) => runCli(['init', '--yes', ...args], { cwd, ...makeDepsWithGh(false) });
    const workflow = path.join(cwd, WORKFLOW_PATH);
    await writeFile(path.join(cwd, 'README.md'), README_MARKER_START);
    expect((await init()).stderr).toContain('Malformed');
    expect(await fileExists(workflow)).toBe(false);
    expect((await init('--show-stats')).stderr).toContain('--include-stats-only');
    expect((await init('--no-readme')).exitCode).toBe(0);
    await writeFile(workflow, '# manual');
    expect((await init('--no-readme')).exitCode).toBe(1);
    expect(await readFile(workflow, 'utf8')).toBe('# manual');
    expect((await init('--no-readme', '--overwrite-workflow')).exitCode).toBe(0);
  });
});
