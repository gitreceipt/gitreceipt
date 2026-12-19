import { afterEach, expect, it, vi } from 'vitest';

import { buildSampleSnapshotArtifact } from './sample-snapshot.js';
import { VerifierWorkerClient } from './worker-client.js';

afterEach(() => { vi.unstubAllGlobals(); });

it('settles replaced and aborted requests and terminates their workers exactly once', async () => {
  const terminate = vi.fn();
  vi.stubGlobal('Worker', class extends EventTarget {
    postMessage() {}
    terminate = terminate;
  });
  const client = new VerifierWorkerClient();
  const params = { artifact: buildSampleSnapshotArtifact(), offline: true, onStep: () => {} };
  const first = client.verify(params);
  const controller = new AbortController();
  const second = client.verify({ ...params, signal: controller.signal });
  await expect(first).rejects.toMatchObject({ name: 'AbortError' });
  expect(terminate).toHaveBeenCalledTimes(1);
  controller.abort();
  await expect(second).rejects.toMatchObject({ name: 'AbortError' });
  client.dispose();
  expect(terminate).toHaveBeenCalledTimes(2);
});
