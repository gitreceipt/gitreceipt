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
  private cancel: (() => void) | null = null;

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
    readonly signal?: AbortSignal;
    readonly onStep: (step: VerificationStepUpdate) => void;
  }): Promise<VerificationSessionResult> {
    const id = this.nextId++;
    this.cancel?.();
    if (params.signal?.aborted) return Promise.reject(params.signal.reason);
    const worker = this.ensureWorker();

    return new Promise<VerificationSessionResult>((resolve, reject) => {
      const handleMessage = (event: MessageEvent<WorkerResponse>): void => {
        const msg = event.data;
        if (msg.id !== id) return;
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

      const cancel = () => {
        cleanup();
        worker.terminate();
        this.worker = null;
        reject(new DOMException('Superseded verification', 'AbortError'));
      };
      const cleanup = (): void => {
        this.cancel = null;
        params.signal?.removeEventListener('abort', cancel);
        worker.removeEventListener('message', handleMessage);
        worker.removeEventListener('error', handleError);
      };

      this.cancel = cancel;
      params.signal?.addEventListener('abort', cancel, { once: true });
      worker.addEventListener('message', handleMessage);
      worker.addEventListener('error', handleError);

      const req: WorkerRequest = {
        id,
        artifact: params.artifact,
        offline: params.offline,
      };
      try {
        worker.postMessage(req);
      } catch (error) {
        cleanup();
        reject(error);
      }
    });
  }

  public dispose(): void {
    this.cancel?.();
    this.worker?.terminate();
    this.worker = null;
  }
}
