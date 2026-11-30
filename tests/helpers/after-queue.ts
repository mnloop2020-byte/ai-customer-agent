// Stand-in for Next.js `after()` in tests (wired in tests/setup/global.ts). Outside a real request the real
// `after()` throws, so scheduled work is queued here instead and runs only when a test calls flushAfter().

type Task = () => unknown;
const queue: Task[] = [];

export function queueAfter(task: Task | Promise<unknown>): void {
  queue.push(typeof task === "function" ? task : () => task);
}

/** Runs every queued task (and any it queues) in order. */
export async function flushAfter(): Promise<void> {
  while (queue.length > 0) {
    const task = queue.shift() as Task;
    await task();
  }
}

export function clearAfter(): void {
  queue.length = 0;
}

export function pendingAfter(): number {
  return queue.length;
}
