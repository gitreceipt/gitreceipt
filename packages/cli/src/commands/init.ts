import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';

import {
  ACCENT_PRESETS,
  DATA_BRANCH_NAME,
  DEFAULT_THEME,
  MAX_FEATURED_PRS,
  SUPPORTED_THEMES,
  WORKFLOW_FILENAME,
  WORKFLOW_PATH,
  parseAccentColor,
  parseCardLocale,
  parseCustomTitle,
  parseLanguageFilterList,
  parseOrgFilterList,
  parsePinPrList,
  parseRepoIdList,
  parseYearFilter,
  type CardLocale,
  type ThemeName,
} from '@gitreceipt/protocol';

import { EMBEDDED_RELEASE } from '../embedded-release.js';
import {
  checkGhAvailability,
  defaultExecCommand,
  getOriginRemoteUrl,
  isInsideGitRepo,
  parseGitHubRemoteUrl,
  type CliDeps,
  type CliOutput,
  type PromptAdapter,
} from '../git-utils.js';
import {
  extractExistingCronMinute,
  generateDependabotYaml,
  generateReadmeSnippet,
  generateWorkflowYaml,
  pickRandomCronMinute,
  upsertReadmeSnippet,
} from '../templates.js';

interface ParsedInitOptions {
  readonly help: boolean;
  readonly yes: boolean;
  readonly theme: ThemeName;
  readonly locale: CardLocale;
  readonly themeExplicit: boolean;
  readonly minStars: number;
  readonly minStarsExplicit: boolean;
  readonly topRepos: number;
  readonly excludeSelfMerged: boolean;
  readonly excludeRepoIds: readonly number[];
  readonly includeStatsOnly: boolean;
  readonly showStats: boolean;
  readonly includeOriginReceipt: boolean;
  readonly year: number | null;
  readonly orgs: readonly string[];
  readonly languages: readonly string[];
  readonly featuredPrs: number | undefined;
  readonly pinPrs: readonly string[];
  readonly accent: string | null;
  readonly customTitle: string | null;
  readonly withFeaturedLinks: boolean;
  readonly injectReadme: boolean;
  readonly readmeExplicit: boolean;
  readonly dependabot: boolean;
  readonly overwriteWorkflow: boolean;
  readonly workflowRef: string | undefined;
  readonly cronMinute: number | undefined;
  readonly cwd: string | undefined;
}

const DEPENDABOT_PATH = '.github/dependabot.yml';
const README_FILENAME = 'README.md';

function formatInitHelp(): string {
  return [
    'Usage: gitreceipt init [options]',
    '',
    'Initialize GitReceipt workflow (.github/workflows/gitreceipt.yml) and README card.',
    '',
    'Options:',
    '  -y, --yes                       Non-interactive mode using defaults/flags',
    `      --theme <name>              Card theme (${SUPPORTED_THEMES.join(' | ')}) [default: ${DEFAULT_THEME}]`,
    '      --locale <name>             Card language (en | zh-CN) [default: en]',
    '      --min-stars <n>             Minimum repository stars to display [default: 0]',
    '      --top-repos <1-20>          Number of top repositories shown [default: 5]',
    '      --exclude-self-merged[=bool] Exclude self-merged PRs from display [default: true]',
    '      --no-exclude-self-merged    Include self-merged PRs in display',
    '      --exclude-repo-ids <ids>    Comma-separated repository IDs to hide from display',
    '      --show-stats[=bool]         Show unsigned stats (requires --include-stats-only) [default: false]',
    '      --no-show-stats             Hide unsigned stats section',
    '      --include-stats-only[=bool] Collect external OPEN/CLOSED PR metadata [default: false]',
    '      --no-stats-only             Disable stats-only metadata collection',
    '      --include-origin-receipt[=bool] Collect GitHub web-flow GPG commit receipts [default: true]',
    '      --no-origin-receipt         Disable GitHub web-flow GPG commit receipt collection',
    '      --year <YYYY>               Filter card display to a single merge year (e.g. 2026)',
    '      --org <logins>              Filter card display to specific GitHub orgs (e.g. vercel,rust-lang)',
    '      --lang <languages>          Filter card display to specific languages (e.g. Rust,TypeScript)',
    `      --featured <0-${String(MAX_FEATURED_PRS)}>            Show N highlighted merged PR titles on the card`,
    '      --pin-prs <refs>            Comma-separated PRs to spotlight first (owner/repo#123)',
    `      --accent <color>            Accent preset (${ACCENT_PRESETS.join('|')}) or #rrggbb hex`,
    '      --title <text>              Custom card subtitle/tagline (max 48 chars)',
    '      --with-featured-links       Add auto-synced collapsible <details> PR links below card in README.md',
    '      --no-readme                 Skip inserting/updating README.md card snippet',
    '      --overwrite-workflow        Replace a customized workflow with the requested settings',
    '      --dependabot                Create .github/dependabot.yml for weekly Action updates',
    '      --workflow-ref <ref>        Override official sync.yml commit SHA or Git ref',
    '      --cron-minute <0-59>        Explicit UTC cron minute [default: randomized 0..59]',
    '      --cwd <path>                Target repository directory [default: current directory]',
    '  -h, --help                      Show this help message',
    '',
  ].join('\n');
}

function isThemeName(value: string): value is ThemeName {
  return (SUPPORTED_THEMES as readonly string[]).includes(value);
}

function parseStrictNonNegativeInt(raw: string, flagName: string): number {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(`Invalid integer for ${flagName}: "${raw}"`);
  }
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value)) {
    throw new Error(`Integer out of range for ${flagName}: "${raw}"`);
  }
  return value;
}

function parseStrictBooleanFlag(raw: string, flagName: string): boolean {
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'true') {
    return true;
  }
  if (normalized === 'false') {
    return false;
  }
  throw new Error(`Invalid boolean for ${flagName}: "${raw}" (expected "true" or "false")`);
}

function parseInitArgs(argv: readonly string[]): ParsedInitOptions {
  let help = false;
  let yes = false;
  let theme: ThemeName = DEFAULT_THEME;
  let locale: CardLocale = 'en';
  let themeExplicit = false;
  let minStars = 0;
  let minStarsExplicit = false;
  let topRepos = 5;
  let excludeSelfMerged = true;
  let excludeRepoIds: number[] = [];
  let includeStatsOnly = false;
  let showStats = false;
  let includeOriginReceipt = true;
  let year: number | null = null;
  let orgs: string[] = [];
  let languages: string[] = [];
  let featuredPrs: number | undefined;
  let pinPrs: string[] = [];
  let accent: string | null = null;
  let customTitle: string | null = null;
  let withFeaturedLinks = false;
  let injectReadme = true;
  let readmeExplicit = false;
  let overwriteWorkflow = false;
  let dependabot = false;
  let workflowRef: string | undefined;
  let cronMinute: number | undefined;
  let cwd: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === undefined) {
      continue;
    }

    if (arg === '--help' || arg === '-h') {
      help = true;
      continue;
    }
    if (arg === '--yes' || arg === '-y') {
      yes = true;
      continue;
    }
    if (arg === '--no-readme') {
      injectReadme = false;
      readmeExplicit = true;
      continue;
    }
    if (arg === '--overwrite-workflow') {
      overwriteWorkflow = true;
      continue;
    }
    if (arg === '--dependabot') {
      dependabot = true;
      continue;
    }
    if (arg === '--no-exclude-self-merged') {
      excludeSelfMerged = false;
      continue;
    }
    if (arg === '--no-show-stats') {
      showStats = false;
      continue;
    }
    if (arg === '--no-stats-only') {
      includeStatsOnly = false;
      continue;
    }
    if (arg === '--no-origin-receipt') {
      includeOriginReceipt = false;
      continue;
    }
    if (arg === '--with-featured-links') {
      withFeaturedLinks = true;
      continue;
    }

    const eqIdx = arg.indexOf('=');
    const flag = eqIdx === -1 ? arg : arg.slice(0, eqIdx);
    const inlineValue = eqIdx === -1 ? undefined : arg.slice(eqIdx + 1);

    const readRequiredValue = (flagName: string): string => {
      if (inlineValue !== undefined) {
        if (inlineValue.length === 0) {
          throw new Error(`Missing value for ${flagName}`);
        }
        return inlineValue;
      }
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('-')) {
        throw new Error(`Missing value for ${flagName}`);
      }
      i += 1;
      return next;
    };

    const readOptionalBooleanValue = (flagName: string): boolean => {
      if (inlineValue !== undefined) {
        return parseStrictBooleanFlag(inlineValue, flagName);
      }
      const next = argv[i + 1];
      if (next !== undefined) {
        const lower = next.trim().toLowerCase();
        if (lower === 'true' || lower === 'false') {
          i += 1;
          return lower === 'true';
        }
      }
      return true;
    };

    switch (flag) {
      case '--locale': {
        locale = parseCardLocale(readRequiredValue('--locale'));
        break;
      }
      case '--theme': {
        const value = readRequiredValue('--theme').trim();
        if (!isThemeName(value)) {
          throw new Error(
            `Invalid value for --theme: "${value}" (expected one of: ${SUPPORTED_THEMES.join(', ')})`,
          );
        }
        theme = value;
        themeExplicit = true;
        break;
      }
      case '--min-stars': {
        const raw = readRequiredValue('--min-stars');
        minStars = parseStrictNonNegativeInt(raw, '--min-stars');
        if (minStars > 10_000_000) {
          throw new Error(`Invalid value for --min-stars: "${raw}" (must be <= 10000000)`);
        }
        minStarsExplicit = true;
        break;
      }
      case '--top-repos': {
        const raw = readRequiredValue('--top-repos');
        topRepos = parseStrictNonNegativeInt(raw, '--top-repos');
        if (topRepos < 1 || topRepos > 20) {
          throw new Error(`Invalid value for --top-repos: "${raw}" (must be between 1 and 20)`);
        }
        break;
      }
      case '--exclude-self-merged': {
        excludeSelfMerged = readOptionalBooleanValue('--exclude-self-merged');
        break;
      }
      case '--exclude-repo-ids': {
        const raw = inlineValue !== undefined ? inlineValue : readRequiredValue('--exclude-repo-ids');
        excludeRepoIds = parseRepoIdList(raw);
        break;
      }
      case '--include-stats-only': {
        includeStatsOnly = readOptionalBooleanValue('--include-stats-only');
        break;
      }
      case '--show-stats': {
        showStats = readOptionalBooleanValue('--show-stats');
        break;
      }
      case '--include-origin-receipt': {
        includeOriginReceipt = readOptionalBooleanValue('--include-origin-receipt');
        break;
      }
      case '--year': {
        year = parseYearFilter(readRequiredValue('--year'));
        break;
      }
      case '--org':
      case '--orgs': {
        const raw = inlineValue !== undefined ? inlineValue : readRequiredValue(flag);
        orgs = parseOrgFilterList(raw);
        break;
      }
      case '--lang':
      case '--langs':
      case '--languages': {
        const raw = inlineValue !== undefined ? inlineValue : readRequiredValue(flag);
        languages = parseLanguageFilterList(raw);
        break;
      }
      case '--featured': {
        const raw = readRequiredValue('--featured');
        const parsed = parseStrictNonNegativeInt(raw, '--featured');
        if (parsed > MAX_FEATURED_PRS) {
          throw new Error(
            `Invalid value for --featured: "${raw}" (must be between 0 and ${String(MAX_FEATURED_PRS)})`,
          );
        }
        featuredPrs = parsed;
        break;
      }
      case '--pin-prs': {
        const raw = inlineValue !== undefined ? inlineValue : readRequiredValue('--pin-prs');
        pinPrs = parsePinPrList(raw);
        break;
      }
      case '--accent': {
        accent = parseAccentColor(readRequiredValue('--accent'));
        break;
      }
      case '--title': {
        customTitle = parseCustomTitle(readRequiredValue('--title'));
        break;
      }
      case '--workflow-ref': {
        workflowRef = readRequiredValue('--workflow-ref').trim();
        break;
      }
      case '--cron-minute': {
        const raw = readRequiredValue('--cron-minute');
        cronMinute = parseStrictNonNegativeInt(raw, '--cron-minute');
        if (cronMinute < 0 || cronMinute > 59) {
          throw new Error(`Invalid value for --cron-minute: "${raw}" (must be between 0 and 59)`);
        }
        break;
      }
      case '--cwd': {
        cwd = readRequiredValue('--cwd');
        break;
      }
      default: {
        throw new Error(`Unknown option "${arg}". Run "gitreceipt init --help" for valid flags.`);
      }
    }
  }

  return {
    help,
    yes,
    theme,
    locale,
    themeExplicit,
    minStars,
    minStarsExplicit,
    topRepos,
    excludeSelfMerged,
    excludeRepoIds,
    includeStatsOnly,
    showStats,
    includeOriginReceipt,
    year,
    orgs,
    languages,
    featuredPrs,
    pinPrs,
    accent,
    customTitle,
    withFeaturedLinks,
    injectReadme,
    readmeExplicit,
    dependabot,
    overwriteWorkflow,
    workflowRef,
    cronMinute,
    cwd,
  };
}

function createNodePromptAdapter(): PromptAdapter {
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  return {
    ask(question: string): Promise<string> {
      return rl.question(question);
    },
    close(): void {
      rl.close();
    },
  };
}

async function readTextFileIfExists(filePath: string): Promise<string | null> {
  try {
    return await readFile(filePath, 'utf8');
  } catch (error: unknown) {
    const err = error as { readonly code?: string };
    if (err.code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

async function replaceText(filename: string, content: string): Promise<void> {
  const temporary = filename + '.' + randomUUID() + '.tmp';
  const mode = await stat(filename).then(file => file.mode, () => 0o644);
  try {
    await writeFile(temporary, content, { mode, flag: 'wx' });
    await rename(temporary, filename);
  } finally {
    await rm(temporary, { force: true });
  }
}

export async function runInitCommand(
  argv: readonly string[],
  deps: CliDeps = {},
): Promise<CliOutput> {
  let options: ParsedInitOptions;
  try {
    options = parseInitArgs(argv);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      stdout: '',
      stderr: `gitreceipt init: ${message}\n`,
      exitCode: 1,
    };
  }

  if (options.help) {
    return {
      stdout: formatInitHelp(),
      stderr: '',
      exitCode: 0,
    };
  }

  const targetCwd = path.resolve(options.cwd ?? deps.cwd ?? process.cwd());
  const execCommand = deps.execCommand ?? defaultExecCommand;

  const insideGit = await isInsideGitRepo(targetCwd, execCommand);
  if (!insideGit) {
    return {
      stdout: '',
      stderr: `gitreceipt init: "${targetCwd}" is not inside a Git repository. Run inside your cloned <username>/<username> GitHub repository.\n`,
      exitCode: 1,
    };
  }

  const remoteUrl = await getOriginRemoteUrl(targetCwd, execCommand);
  if (remoteUrl === null) {
    return {
      stdout: '',
      stderr:
        'gitreceipt init: Could not detect Git remote "origin". Add a GitHub origin remote (e.g. git remote add origin https://github.com/<user>/<user>.git) and retry.\n',
      exitCode: 1,
    };
  }

  const repoRef = parseGitHubRemoteUrl(remoteUrl);
  if (repoRef === null) {
    return {
      stdout: '',
      stderr: `gitreceipt init: Remote "origin" ("${remoteUrl}") is not a recognized GitHub repository URL.\n`,
      exitCode: 1,
    };
  }

  const stdoutLines: string[] = [];
  const stderrLines: string[] = [];

  stdoutLines.push(`Detected GitHub repository: ${repoRef.owner}/${repoRef.repo}`);

  const isProfileRepo = repoRef.owner.toLowerCase() === repoRef.repo.toLowerCase();
  if (!isProfileRepo) {
    stderrLines.push(
      `Warning: "${repoRef.owner}/${repoRef.repo}" is not a GitHub profile repository ("${repoRef.owner}/${repoRef.owner}"). Continuing anyway — to display cards on your GitHub profile page, run init in "${repoRef.owner}/${repoRef.owner}".`,
    );
  }

  let selectedTheme = options.theme;
  let selectedMinStars = options.minStars;
  let selectedInjectReadme = options.injectReadme;

  const canPrompt =
    !options.yes &&
    (deps.createPrompt !== undefined ||
      (deps.isInteractive ?? Boolean(process.stdin.isTTY && process.stdout.isTTY)));

  if (canPrompt) {
    const prompt = (deps.createPrompt ?? createNodePromptAdapter)();
    try {
      if (!options.themeExplicit) {
        const themeAnswer = (
          await prompt.ask(
            `1/3 Choose card theme (${SUPPORTED_THEMES.join('/')}) [${selectedTheme}]: `,
          )
        ).trim();
        if (themeAnswer.length > 0) {
          if (!isThemeName(themeAnswer)) {
            return {
              stdout: stdoutLines.join('\n') + '\n',
              stderr: `gitreceipt init: Invalid theme "${themeAnswer}" (expected one of: ${SUPPORTED_THEMES.join(', ')}).\n`,
              exitCode: 1,
            };
          }
          selectedTheme = themeAnswer;
        }
      }

      if (!options.minStarsExplicit) {
        const starsAnswer = (
          await prompt.ask(
            `2/3 Minimum repository stars filter (0 = show all) [${String(selectedMinStars)}]: `,
          )
        ).trim();
        if (starsAnswer.length > 0) {
          selectedMinStars = parseStrictNonNegativeInt(starsAnswer, 'min-stars');
        }
      }

      if (!options.readmeExplicit) {
        const defaultYn = selectedInjectReadme ? 'Y/n' : 'y/N';
        const readmeAnswer = (
          await prompt.ask(`3/3 Inject card snippet into README.md? (${defaultYn}): `)
        )
          .trim()
          .toLowerCase();
        if (readmeAnswer === 'y' || readmeAnswer === 'yes') {
          selectedInjectReadme = true;
        } else if (readmeAnswer === 'n' || readmeAnswer === 'no') {
          selectedInjectReadme = false;
        } else if (readmeAnswer.length > 0) {
          return {
            stdout: stdoutLines.join('\n') + '\n',
            stderr: `gitreceipt init: Invalid answer "${readmeAnswer}" (expected y or n).\n`,
            exitCode: 1,
          };
        }
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        stdout: stdoutLines.join('\n') + '\n',
        stderr: `gitreceipt init: ${message}\n`,
        exitCode: 1,
      };
    } finally {
      prompt.close();
    }
  }

  const workflowAbsPath = path.join(targetCwd, WORKFLOW_PATH);
  const existingWorkflow = await readTextFileIfExists(workflowAbsPath);

  const remoteHead = await execCommand('git', ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], { cwd: targetCwd });
  const defaultBranch = remoteHead.exitCode === 0 ? remoteHead.stdout.trim().replace(/^origin\//, '') : '';
  const branchOptions = defaultBranch && !['main', 'master'].includes(defaultBranch) ? { defaultBranch } : {};
  const effectiveCronMinute =
    options.cronMinute !== undefined
      ? options.cronMinute
      : (existingWorkflow !== null ? extractExistingCronMinute(existingWorkflow) : null) ??
        pickRandomCronMinute(deps.randomInt);

  const effectiveFeaturedPrs =
    options.featuredPrs !== undefined
      ? options.featuredPrs
      : options.pinPrs.length > 0
        ? options.pinPrs.length
        : selectedTheme === 'portfolio' || options.withFeaturedLinks
          ? 3
          : 0;

  let workflowYaml: string;
  try {
    workflowYaml = generateWorkflowYaml({
      ...branchOptions,
      theme: selectedTheme,
      locale: options.locale,
      minStars: selectedMinStars,
      topRepos: options.topRepos,
      excludeSelfMerged: options.excludeSelfMerged,
      excludeRepoIds: options.excludeRepoIds,
      includeStatsOnly: options.includeStatsOnly,
      showStats: options.showStats,
      includeOriginReceipt: options.includeOriginReceipt,
      ...(options.year !== null ? { year: options.year } : {}),
      ...(options.orgs.length > 0 ? { orgs: options.orgs } : {}),
      ...(options.languages.length > 0 ? { languages: options.languages } : {}),
      ...(options.featuredPrs !== undefined || options.withFeaturedLinks
        ? { featuredPrs: effectiveFeaturedPrs }
        : {}),
      ...(options.pinPrs.length > 0 ? { pinPrs: options.pinPrs } : {}),
      ...(options.accent !== null ? { accent: options.accent } : {}),
      ...(options.customTitle !== null ? { customTitle: options.customTitle } : {}),
      ...(options.withFeaturedLinks ? { syncReadmeFeatured: true } : {}),
      ...(options.workflowRef !== undefined ? { workflowRef: options.workflowRef } : {}),
      cronMinute: effectiveCronMinute,
      ...(deps.randomInt !== undefined ? { randomInt: deps.randomInt } : {}),
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      stdout: '',
      stderr: `gitreceipt init: ${message}\n`,
      exitCode: 1,
    };
  }

  const touchedFiles: string[] = [];

  const planned: { filename: string; before: string | null; content: string }[] = [];
  if (existingWorkflow === workflowYaml) {
    stdoutLines.push(`Unchanged ${WORKFLOW_PATH} (already up to date)`);
  } else {
    if (existingWorkflow !== null && !options.overwriteWorkflow &&
        existingWorkflow !== generateWorkflowYaml({ ...branchOptions, cronMinute: extractExistingCronMinute(existingWorkflow) ?? effectiveCronMinute })) {
      return {
        exitCode: 1, stdout: '',
        stderr: 'gitreceipt init: Existing workflow contains custom settings. Review it and use --overwrite-workflow with all desired options to replace it.\n',
      };
    }
    planned.push({ filename: workflowAbsPath, before: existingWorkflow, content: workflowYaml });
    const actionLabel = existingWorkflow === null ? 'Created' : 'Updated';
    stdoutLines.push(`${actionLabel} ${WORKFLOW_PATH} (daily cron minute: ${String(effectiveCronMinute)})`);
  }
  touchedFiles.push(WORKFLOW_PATH);

  if (selectedInjectReadme) {
    const readmeAbsPath = path.join(targetCwd, README_FILENAME);
    const existingReadme = await readTextFileIfExists(readmeAbsPath);
    const snippet = generateReadmeSnippet({
      username: repoRef.owner,
      locale: options.locale,
      repoName: repoRef.repo,
      hasFeaturedPrs: effectiveFeaturedPrs > 0,
      withFeaturedLinks: options.withFeaturedLinks,
    });

    let upserted;
    try {
      upserted = upsertReadmeSnippet(existingReadme, snippet);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        stdout: '',
        stderr: `gitreceipt init: ${message}\n`,
        exitCode: 1,
      };
    }

    if (upserted.action === 'unchanged') {
      stdoutLines.push(`Unchanged ${README_FILENAME} (GitReceipt block already up to date)`);
    } else {
      planned.push({ filename: readmeAbsPath, before: existingReadme, content: upserted.content });
      const verb =
        upserted.action === 'created'
          ? 'Created'
          : upserted.action === 'inserted'
            ? 'Inserted GitReceipt card into'
            : 'Updated GitReceipt card in';
      stdoutLines.push(`${verb} ${README_FILENAME}`);
    }
    touchedFiles.push(README_FILENAME);
  } else {
    stdoutLines.push(`Skipped ${README_FILENAME} (--no-readme)`);
  }

  if (options.dependabot) {
    const dependabotAbsPath = path.join(targetCwd, DEPENDABOT_PATH);
    const existingDependabot = await readTextFileIfExists(dependabotAbsPath);
    const dependabotYaml = generateDependabotYaml();

    if (existingDependabot === null) {
      planned.push({ filename: dependabotAbsPath, before: null, content: dependabotYaml });
      stdoutLines.push(`Created ${DEPENDABOT_PATH} (weekly github-actions updates)`);
      touchedFiles.push(DEPENDABOT_PATH);
    } else if (/package-ecosystem:\s*['"]?github-actions['"]?/.test(existingDependabot)) {
      stdoutLines.push(`Unchanged ${DEPENDABOT_PATH} (github-actions ecosystem already configured)`);
    } else {
      stderrLines.push(
        `Warning: ${DEPENDABOT_PATH} already exists without a "github-actions" entry; left untouched so existing Dependabot rules are preserved. Add a github-actions update block manually if desired.`,
      );
    }
  }

  // Validate every target before changing any file. Roll back completed writes on IO errors.
  const completed: typeof planned = [];
  try {
    for (const change of planned) {
      await mkdir(path.dirname(change.filename), { recursive: true });
      if (await readTextFileIfExists(change.filename) !== change.before) {
        throw new Error(`File changed during setup: ${change.filename}`);
      }
      await replaceText(change.filename, change.content);
      completed.push(change);
    }
  } catch (error) {
    const failures: string[] = [];
    for (const { filename, before } of completed.reverse()) {
      try {
        if (before === null) await unlink(filename);
        else await replaceText(filename, before);
      } catch {
        failures.push(filename);
      }
    }
    const detail = failures.length ? ` Could not restore ${failures.join(', ')}.` : '';
    return { stdout: '', stderr: `gitreceipt init: ${String(error)}${detail}\n`, exitCode: 1 };
  }

  const effectiveRef = options.workflowRef ?? EMBEDDED_RELEASE.defaultWorkflowRef;
  const ghStatus = await checkGhAvailability(targetCwd, execCommand);

  stdoutLines.push('');
  stdoutLines.push('Security & Operational Disclosures:');
  stdoutLines.push('  - Zero PAT required: uses only default GITHUB_TOKEN + id-token: write (no Secrets, no actions: write).');
  stdoutLines.push(
    `  - Zero main-branch pollution: all cards and ledger JSON are written exclusively to the orphan "${DATA_BRANCH_NAME}" branch.`,
  );
  stdoutLines.push(
    '  - Default collection scope: only public external MERGED PRs are collected by default (include_stats_only: false; enable include_stats_only: true + show_stats: true for merge-rate stats).',
  );
  stdoutLines.push(
    `  - Workflow ref: ${EMBEDDED_RELEASE.workflowUsesPrefix}${effectiveRef} (verify release: ${EMBEDDED_RELEASE.releaseUrl}).`,
  );
  stdoutLines.push(
    '  - Caching delay: raw.githubusercontent.com and GitHub camo proxy apply minute-level caching (card updates are not real-time).',
  );
  stdoutLines.push(
    `  - Offline backup reminder: "${DATA_BRANCH_NAME}" lives inside your GitHub account (same failure domain, not an external backup). Save the downloadable offline snapshot (ledger/snapshot-bundle.json) or run "gitreceipt archive" outside GitHub for independent offline retention.`,
  );

  stdoutLines.push('');
  stdoutLines.push('Next steps:');
  stdoutLines.push(
    `  git add ${touchedFiles.join(' ')} && git commit -m "chore: configure GitReceipt" && git push`,
  );
  stdoutLines.push(
    `  (Pushing ${WORKFLOW_PATH} to the default branch automatically triggers the first sync for an instant initial SVG.)`,
  );

  if (ghStatus.installed) {
    const authSuffix = ghStatus.authenticated ? '' : ' (run `gh auth login` first)';
    stdoutLines.push('');
    stdoutLines.push(`GitHub CLI detected${authSuffix}:`);
    stdoutLines.push(`  gh run watch                       # Watch the push-triggered sync run`);
    stdoutLines.push(`  gh workflow run ${WORKFLOW_FILENAME}  # Or trigger a manual run anytime`);
  }

  return {
    stdout: `${stdoutLines.join('\n')}\n`,
    stderr: stderrLines.length > 0 ? `${stderrLines.join('\n')}\n` : '',
    exitCode: 0,
  };
}
