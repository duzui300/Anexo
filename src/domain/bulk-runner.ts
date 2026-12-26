export type BulkRunStatus = 'idle' | 'running' | 'paused' | 'stopped' | 'completed';

export type BulkPauseReason = 'rate_limit' | null;

export interface RateLimitErrorLike {
  status?: number;
  isRateLimit?: boolean;
}

export interface BulkProgress {
  completed: number;
  total: number;
  succeededIds: string[];
  failedIds: string[];
  remainingIds: string[];
  pausedReason: BulkPauseReason;
  status: BulkRunStatus;
}

export interface BulkRunnerOptions {
  ids: readonly string[];
  runItem: (id: string, signal: AbortSignal) => Promise<void>;
  onProgress?: (progress: BulkProgress) => void;
  signal?: AbortSignal;
  isRateLimitError?: (error: unknown) => boolean;
}

export interface BulkRunHandle {
  promise: Promise<BulkProgress>;
  stop: () => void;
  resume: () => void;
}

function isAbortError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === 'AbortError') return true;
  return error instanceof Error && error.name === 'AbortError';
}

export function isRateLimitError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as RateLimitErrorLike;
  return candidate.status === 429 || candidate.isRateLimit === true;
}

export function runBulkQueue(options: BulkRunnerOptions): BulkRunHandle {
  const queue = [...new Set(options.ids)];
  const total = queue.length;
  const controller = new AbortController();
  const checkRateLimitError = options.isRateLimitError ?? isRateLimitError;

  let index = 0;
  let completed = 0;
  const succeededIds: string[] = [];
  const failedIds: string[] = [];
  let pausedReason: BulkPauseReason = null;
  let status: BulkRunStatus = total === 0 ? 'completed' : 'running';
  let resumeWaiter: (() => void) | null = null;

  const snapshot = (): BulkProgress => ({
    completed,
    total,
    succeededIds: [...succeededIds],
    failedIds: [...failedIds],
    remainingIds: queue.slice(index),
    pausedReason,
    status,
  });

  const emit = (): BulkProgress => {
    const progress = snapshot();
    options.onProgress?.(progress);
    return progress;
  };

  const stop = () => {
    if (!controller.signal.aborted) {
      controller.abort();
    }
    if (resumeWaiter) {
      const wake = resumeWaiter;
      resumeWaiter = null;
      wake();
    }
  };

  const resume = () => {
    if (status !== 'paused' || controller.signal.aborted) return;
    pausedReason = null;
    status = 'running';
    emit();
    if (resumeWaiter) {
      const wake = resumeWaiter;
      resumeWaiter = null;
      wake();
    }
  };

  const onExternalAbort = () => stop();
  if (options.signal) {
    if (options.signal.aborted) {
      controller.abort();
    } else {
      options.signal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const waitWhilePaused = () =>
    new Promise<void>((resolve) => {
      if (controller.signal.aborted) {
        resolve();
        return;
      }
      resumeWaiter = resolve;
    });

  const promise = (async (): Promise<BulkProgress> => {
    try {
      if (total === 0) {
        status = 'completed';
        pausedReason = null;
        return emit();
      }

      if (controller.signal.aborted) {
        status = 'stopped';
        pausedReason = null;
        return emit();
      }

      emit();

      while (index < total) {
        if (controller.signal.aborted) {
          status = 'stopped';
          pausedReason = null;
          return emit();
        }

        const id = queue[index]!;
        try {
          await options.runItem(id, controller.signal);
          succeededIds.push(id);
          completed += 1;
          index += 1;
          if (controller.signal.aborted) {
            status = 'stopped';
            pausedReason = null;
            return emit();
          }
          if (index < total) {
            emit();
          }
        } catch (error) {
          if (controller.signal.aborted && isAbortError(error)) {
            status = 'stopped';
            pausedReason = null;
            return emit();
          }

          if (checkRateLimitError(error)) {
            if (controller.signal.aborted) {
              status = 'stopped';
              pausedReason = null;
              return emit();
            }
            status = 'paused';
            pausedReason = 'rate_limit';
            emit();
            await waitWhilePaused();
            if (controller.signal.aborted) {
              status = 'stopped';
              pausedReason = null;
              return emit();
            }
            continue;
          }

          failedIds.push(id);
          completed += 1;
          index += 1;
          if (controller.signal.aborted) {
            status = 'stopped';
            pausedReason = null;
            return emit();
          }
          if (index < total) {
            emit();
          }
        }
      }

      status = controller.signal.aborted ? 'stopped' : 'completed';
      pausedReason = null;
      return emit();
    } finally {
      options.signal?.removeEventListener('abort', onExternalAbort);
      resumeWaiter = null;
    }
  })();

  return {
    promise,
    stop,
    resume,
  };
}

export function retryFailedBulkItems(
  progress: Pick<BulkProgress, 'failedIds'>,
  options: Omit<BulkRunnerOptions, 'ids'>,
): BulkRunHandle {
  return runBulkQueue({
    ...options,
    ids: progress.failedIds,
  });
}
