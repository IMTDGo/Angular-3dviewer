export interface Throttle<T> {
  push(value: T): void;
  /** Drops the value being held and stops the timer. */
  cancel(): void;
}

export interface TimerApi {
  set(callback: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const DEFAULT_TIMERS: TimerApi = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * Handles the first value at once, then at most one value per interval: the last one received
 * during the interval, handled when the interval ends (VW-117).
 */
export function createThrottle<T>(intervalMs: number, handler: (value: T) => void, timers: TimerApi = DEFAULT_TIMERS): Throttle<T> {
  let timer: unknown = null;
  let held: { value: T } | null = null;

  const start = (): void => {
    timer = timers.set(() => {
      timer = null;
      if (!held) return;
      const { value } = held;
      held = null;
      handler(value);
      start();
    }, intervalMs);
  };

  return {
    push(value) {
      if (timer === null) {
        handler(value);
        start();
      } else {
        held = { value };
      }
    },
    cancel() {
      if (timer !== null) timers.clear(timer);
      timer = null;
      held = null;
    },
  };
}
