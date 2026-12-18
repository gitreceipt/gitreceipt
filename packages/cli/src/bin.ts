#!/usr/bin/env node
import { runCli } from './index.js';

async function main(): Promise<void> {
  const result = await runCli(process.argv.slice(2));

  if (result.stdout.length > 0) {
    process.stdout.write(result.stdout);
  }
  if (result.stderr.length > 0) {
    process.stderr.write(result.stderr);
  }

  process.exitCode = result.exitCode;
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`gitreceipt: unexpected error: ${message}\n`);
  process.exitCode = 1;
});
