import type {
  LoadedArtifact,
  VerificationSessionResult,
  VerificationStepUpdate,
  WorkerRequest,
  WorkerResponse,
} from '../types/verifier-contract.js';

export class VerifierWorkerClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private activeId = 0;

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('../worker/verifier.worker.ts', import.meta.url), {
        type: 'module',
      });
    }
    return this.worker;
  }

  public verify(params: {
    readonly artifact: LoadedArtifact;
    readonly offline: boolean;
    readonly onStep: (step: VerificationStepUpdate) => void;
  }): Promise<VerificationSessionResult> {
    const id = this.nextId++;
    this.activeId = id;
    const worker = this.ensureWorker();

    return new Promise<VerificationSessionResult>((resolve, reject) => {
      const handleMessage = (event: MessageEvent<WorkerResponse>): void => {
        const msg = event.data;
        if (msg.id !== id) return;
        if (msg.id !== this.activeId) {
          cleanup();
          return;
        }
        if (msg.type === 'step') {
          params.onStep(msg.step);
          return;
        }
        cleanup();
        if (msg.type === 'done') {
          resolve(msg.result);
        } else {
          reject(new Error(msg.message));
        }
      };

      const handleError = (event: ErrorEvent): void => {
        cleanup();
        reject(new Error(event.message || 'Verification worker failed unexpectedly.'));
      };

      const cleanup = (): void => {
        worker.removeEventListener('message', handleMessage);
        worker.removeEventListener('error', handleError);
      };

      worker.addEventListener('message', handleMessage);
      worker.addEventListener('error', handleError);

      const req: WorkerRequest = {
        id,
        artifact: params.artifact,
        offline: params.offline,
      };
      worker.postMessage(req);
    });
  }

  public dispose(): void {
    this.worker?.terminate();
    this.worker = null;
  }
}
