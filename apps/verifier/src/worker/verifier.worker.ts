/// <reference lib="webworker" />

import { runWebVerification } from '../lib/verifier-engine.js';
import type { WorkerRequest, WorkerResponse } from '../types/verifier-contract.js';

const workerScope = self as DedicatedWorkerGlobalScope;

workerScope.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
  const { id, artifact, offline } = event.data;

  void runWebVerification({
    artifact,
    offline,
    onStep: (step) => {
      const msg: WorkerResponse = { id, type: 'step', step };
      workerScope.postMessage(msg);
    },
  })
    .then((result) => {
      const msg: WorkerResponse = { id, type: 'done', result };
      workerScope.postMessage(msg);
    })
    .catch((err: unknown) => {
      const msg: WorkerResponse = {
        id,
        type: 'error',
        message: err instanceof Error ? err.message : String(err),
      };
      workerScope.postMessage(msg);
    });
});
