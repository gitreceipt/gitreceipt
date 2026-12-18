import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { runMain } from './runner-main.js';

export { runMain };

function isExecutedDirectly(): boolean {
  const entry = process.argv[1];
  if (entry === undefined || entry.length === 0) {
    return false;
  }
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(entry);
  } catch {
    return false;
  }
}

if (isExecutedDirectly()) {
  runMain().catch((error: unknown) => {
    const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
    process.stderr.write(`[gitreceipt] Collector failed (existing cards untouched): ${message}\n`);
    process.exitCode = 1;
  });
}
