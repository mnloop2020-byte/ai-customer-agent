// Stand-in for Next.js `after()` in tests (wired in tests/setup/global.ts). Outside a real request the real
// `after()` throws, so scheduled work is queued here instead and runs only when a test calls flushAfter().

type Task = () => unknown;
const queue: Task[] = [];
let outsideRequest = false;

/** Makes the stand-in behave like the real after() outside a request (a CLI script, the seed): it throws. */
export function simulateOutsideRequest(on: boolean): void {
  outsideRequest = on;
}

export function queueAfter(task: Task | Promise<unknown>): void {
  if (outsideRequest) throw new Error("`after` was called outside a request scope.");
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
  outsideRequest = false;
}

export function pendingAfter(): number {
  return queue.length;
}
