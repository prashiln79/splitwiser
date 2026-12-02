export interface AsyncMutex {
  runExclusive<T>(task: () => Promise<T>): Promise<T>;
}

/**
 * Creates a FIFO async mutex that serializes asynchronous work across awaits
 * and releases cleanly even when a task throws.
 */
export function createAsyncMutex(): AsyncMutex {
  let tail: Promise<void> = Promise.resolve();

  return {
    async runExclusive<T>(task: () => Promise<T>): Promise<T> {
      const previous = tail;
      let release!: () => void;
      const current = new Promise<void>((resolve) => {
        release = resolve;
      });
      tail = previous.then(
        () => current,
        () => current
      );

      await previous;
      try {
        return await task();
      } finally {
        release();
      }
    },
  };
}
