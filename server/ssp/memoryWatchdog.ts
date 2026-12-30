import { Worker } from 'worker_threads';

/**
 * A memory ceiling a document-reader child puts on itself (see isolatedChild.ts). The heap cap does not count buffers outside
 * the heap, and a PDF stream is inflated in one synchronous loop, so no timer on the child's main thread runs while it grows.
 * A worker thread does run: it watches the memory of the whole process and ends the process when it is over the limit.
 */

/** What the child writes to stderr before it stops itself, for the parent to recognise. */
export const MEMORY_LIMIT_MARKER = 'memory_limit';

// Plain JavaScript without imports from the repository, so the worker does not depend on the TypeScript loader.
const WATCHDOG_SOURCE = `
const fs = require('fs');
const { workerData } = require('worker_threads');
setInterval(() => {
  if (process.memoryUsage().rss <= workerData.limitBytes) return;
  try {
    fs.writeSync(2, workerData.marker + '\\n');
  } finally {
    process.kill(process.pid, 'SIGKILL');
  }
}, 100);
`;

/** Called by a child when it starts. */
export function startMemoryWatchdog(limitMb: number): void {
  new Worker(WATCHDOG_SOURCE, { eval: true, execArgv: [], workerData: { limitBytes: limitMb * 1024 * 1024, marker: MEMORY_LIMIT_MARKER } }).unref();
}
