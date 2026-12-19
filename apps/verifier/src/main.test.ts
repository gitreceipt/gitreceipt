import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, expect, it, vi } from 'vitest';

import { buildSampleSnapshotArtifact } from './lib/sample-snapshot.js';
import { runWebVerification } from './lib/verifier-engine.js';
import type { LoadedArtifact } from './types/verifier-contract.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.doUnmock('./lib/worker-client.js');
  vi.resetModules();
});

it('keeps the newest report or the home screen when an earlier file read finishes late', async () => {
  const sample = await runWebVerification({
    artifact: buildSampleSnapshotArtifact(), offline: false, onStep: () => {},
  });
  vi.doMock('./lib/worker-client.js', () => ({
    VerifierWorkerClient: class {
      async verify({ artifact }: { artifact: LoadedArtifact }) {
        return { ...sample, contributorLogin: artifact.sourceLabel };
      }
    },
  }));

  type Listener = (event: unknown) => void;
  const rootHandlers = new Map<string, Listener>();
  const windowHandlers = new Map<string, Listener>();
  const root = {
    innerHTML: '',
    addEventListener: (key: string, fn: Listener) => rootHandlers.set(key, fn),
  };
  vi.stubGlobal('document', {
    documentElement: { getAttribute: () => null },
    getElementById: () => root,
    querySelector: () => null,
  });
  vi.stubGlobal('HTMLInputElement', class {});
  vi.stubGlobal('HTMLElement', class {});
  vi.stubGlobal('window', {
    location: { href: 'https://example.org/', search: '' },
    history: { replaceState: () => {} },
    addEventListener: (key: string, fn: Listener) => windowHandlers.set(key, fn),
    scrollTo: () => {},
  });
  await import('./main.js');

  const drop = (name: string, text: () => Promise<string>) =>
    windowHandlers.get('drop')!({ preventDefault() {}, dataTransfer: { files: [{ name, text }] } });
  const json = readFileSync(resolve('../../fixtures/conformance/sandbox-ledger/ledger/snapshot-bundle.json'), 'utf8');
  const settle = () => new Promise<void>(resolve => setImmediate(resolve));
  let finish!: (json: string) => void;
  const slowRead = () => new Promise<string>(resolve => { finish = resolve; });
  drop('slow.json', slowRead);
  drop('fast.json', async () => json);
  await settle();
  expect(root.innerHTML.includes('fast.json')).toBe(true);
  finish(json);
  await settle();
  expect(root.innerHTML.includes('fast.json')).toBe(true);

  drop('after-home.json', slowRead);
  rootHandlers.get('click')!({ target: { closest: () => ({ dataset: { action: 'go-home' } }) } });
  const home = root.innerHTML;
  finish(json);
  await settle();
  expect(root.innerHTML === home).toBe(true);
});
