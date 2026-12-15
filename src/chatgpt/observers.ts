export interface ObserverHandle {
  start: () => void;
  stop: () => void;
}

export interface ObserverOptions {
  debounceMs?: number;
  attributes?: boolean;
  attributeFilter?: string[];
}

/**
 * A single debounced MutationObserver for one concern. Pauses scheduling while the document is
 * hidden; mutations still arrive, but the callback runs on the next visible tick after activity.
 */
export function createDebouncedObserver(
  target: Node,
  callback: () => void,
  options: ObserverOptions = {},
): ObserverHandle {
  const debounceMs = options.debounceMs ?? 250;
  let timer: number | null = null;
  let pending = false;
  let started = false;

  const clearTimer = () => {
    if (timer === null) return;
    window.clearTimeout(timer);
    timer = null;
  };

  const schedule = () => {
    if (typeof document !== 'undefined' && document.hidden) {
      pending = true;
      return;
    }
    if (timer !== null) return;
    timer = window.setTimeout(() => {
      timer = null;
      if (document.hidden) {
        pending = true;
        return;
      }
      pending = false;
      callback();
    }, debounceMs);
  };

  const observer = new MutationObserver(schedule);

  const onVisibility = () => {
    if (document.hidden) {
      if (timer !== null) {
        clearTimer();
        pending = true;
      }
      return;
    }
    if (pending) {
      pending = false;
      schedule();
    }
  };

  return {
    start() {
      if (started) return;
      started = true;
      observer.observe(target, {
        childList: true,
        subtree: true,
        attributes: options.attributes ?? false,
        attributeFilter: options.attributes ? options.attributeFilter : undefined,
      });
      document.addEventListener('visibilitychange', onVisibility);
      schedule();
    },
    stop() {
      if (!started) return;
      started = false;
      observer.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      clearTimer();
      pending = false;
    },
  };
}
