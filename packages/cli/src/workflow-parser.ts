export interface ParsedUsesReference {
  /** Raw `uses:` target without surrounding quotes or trailing comment. */
  readonly target: string;
  /** Workflow path prefix ending in `@`, if `@` is present. */
  readonly prefixWithAt: string | null;
  /** Git ref or commit SHA after `@`, if `@` is present. */
  readonly ref: string | null;
  /** Trailing inline comment (e.g. `v0.1.0`), if present. */
  readonly versionComment: string | null;
}

export interface WorkflowInspection {
  /** Combined permissions extracted from top-level and job-level `permissions:` blocks. */
  readonly permissions: Readonly<Record<string, string>>;
  /** True if shorthand `permissions: write-all` was found. */
  readonly hasWriteAllPermissions: boolean;
  /** All reusable workflow `uses:` references found under `jobs:`. */
  readonly usesRefs: readonly ParsedUsesReference[];
  /** Extracted `with:` input key/value scalars (keys lowercased). */
  readonly withInputs: Readonly<Record<string, string>>;
}

function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

/**
 * Split a YAML line into its uncommented code portion and optional inline `#` comment,
 * respecting single and double quotes.
 */
function splitYamlComment(line: string): { readonly code: string; readonly comment: string | null } {
  let inSingle = false;
  let inDouble = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      if (i === 0 || line[i - 1] !== '\\') {
        inDouble = !inDouble;
      }
    } else if (ch === '#' && !inSingle && !inDouble) {
      if (i === 0 || /\s/.test(line[i - 1] ?? '')) {
        return {
          code: line.slice(0, i).trimEnd(),
          comment: line.slice(i + 1).trim(),
        };
      }
    }
  }

  return { code: line.trimEnd(), comment: null };
}

function parseFlowMapping(raw: string, out: Record<string, string>, lowercaseValue: boolean): void {
  const inner = raw.slice(1, -1).trim();
  if (inner.length === 0) {
    return;
  }
  for (const pair of inner.split(',')) {
    const colonIdx = pair.indexOf(':');
    if (colonIdx === -1) {
      continue;
    }
    const key = unquoteYamlScalar(pair.slice(0, colonIdx)).toLowerCase();
    const rawVal = unquoteYamlScalar(pair.slice(colonIdx + 1));
    const value = lowercaseValue ? rawVal.toLowerCase() : rawVal;
    if (key.length > 0 && value.length > 0) {
      out[key] = value;
    }
  }
}

/**
 * Inspect a GitHub Actions workflow YAML file for `permissions:`, job `uses:` references,
 * and `with:` inputs. Uses strict indentation tracking and quote-aware comment stripping
 * without external YAML deps.
 */
export function inspectWorkflowYaml(yamlContent: string): WorkflowInspection {
  const lines = yamlContent.split(/\r?\n/);
  const permissions: Record<string, string> = {};
  const withInputs: Record<string, string> = {};
  let hasWriteAllPermissions = false;
  const usesRefs: ParsedUsesReference[] = [];

  let permissionsBlockIndent: number | null = null;
  let withBlockIndent: number | null = null;

  for (const rawLine of lines) {
    const { code, comment } = splitYamlComment(rawLine);
    const trimmed = code.trim();
    if (trimmed.length === 0) {
      continue;
    }

    const indent = code.length - code.trimStart().length;

    if (permissionsBlockIndent !== null && indent <= permissionsBlockIndent) {
      permissionsBlockIndent = null;
    }
    if (withBlockIndent !== null && indent <= withBlockIndent) {
      withBlockIndent = null;
    }

    if (permissionsBlockIndent !== null) {
      const colonIdx = trimmed.indexOf(':');
      if (colonIdx > 0) {
        const key = unquoteYamlScalar(trimmed.slice(0, colonIdx)).toLowerCase();
        const value = unquoteYamlScalar(trimmed.slice(colonIdx + 1)).toLowerCase();
        if (key.length > 0 && value.length > 0) {
          permissions[key] = value;
        }
      }
      continue;
    }

    if (withBlockIndent !== null) {
      const colonIdx = trimmed.indexOf(':');
      if (colonIdx > 0) {
        const key = unquoteYamlScalar(trimmed.slice(0, colonIdx)).toLowerCase();
        const value = unquoteYamlScalar(trimmed.slice(colonIdx + 1));
        if (key.length > 0) {
          withInputs[key] = value;
        }
      }
      continue;
    }

    const permMatch = /^permissions\s*:(.*)$/.exec(trimmed);
    if (permMatch !== null) {
      const rest = (permMatch[1] ?? '').trim();
      if (rest.length === 0) {
        permissionsBlockIndent = indent;
      } else if (rest.startsWith('{') && rest.endsWith('}')) {
        parseFlowMapping(rest, permissions, true);
      } else {
        const scalar = unquoteYamlScalar(rest).toLowerCase();
        if (scalar === 'write-all') {
          hasWriteAllPermissions = true;
        }
      }
      continue;
    }

    const withMatch = /^with\s*:(.*)$/.exec(trimmed);
    if (withMatch !== null) {
      const rest = (withMatch[1] ?? '').trim();
      if (rest.length === 0) {
        withBlockIndent = indent;
      } else if (rest.startsWith('{') && rest.endsWith('}')) {
        parseFlowMapping(rest, withInputs, false);
      }
      continue;
    }

    const usesMatch = /^(?:-\s+)?uses\s*:\s*(.+)$/.exec(trimmed);
    if (usesMatch !== null && usesMatch[1] !== undefined) {
      const target = unquoteYamlScalar(usesMatch[1]);
      if (target.length > 0) {
        const atIdx = target.lastIndexOf('@');
        const prefixWithAt = atIdx > 0 ? target.slice(0, atIdx + 1) : null;
        const ref = atIdx > 0 ? target.slice(atIdx + 1) : null;
        usesRefs.push({
          target,
          prefixWithAt,
          ref,
          versionComment: comment !== null && comment.length > 0 ? comment : null,
        });
      }
    }
  }

  return {
    permissions,
    hasWriteAllPermissions,
    usesRefs,
    withInputs,
  };
}
