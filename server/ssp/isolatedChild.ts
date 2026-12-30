import { fork, type ChildProcess } from 'child_process';

/**
 * Runs one piece of work in a forked child process with a memory cap and a timeout, so that a hostile or huge document can
 * only take down (or keep busy) that process, never the API server. The child is sent one message and answers with one.
 * What an outcome means is up to the caller (see extract.ts and mapDocument.ts). The child's output is never logged.
 */

export const CHILD_MEMORY_MB = 768;
/**
 * The whole process, which the child watches itself (memoryWatchdog.ts): the heap cap plus room for buffers outside the heap.
 * The container's memory limit is the last resort.
 */
export const CHILD_RSS_LIMIT_MB = 1536;
const STDERR_TAIL_BYTES = 8 * 1024;

type ChildOutcome<O> =
  | { kind: 'message'; message: O }
  | { kind: 'timeout' }
  | { kind: 'spawn_error' }
  | { kind: 'closed'; code: number | null; signal: NodeJS.Signals | null; stderrTail: string };

/** Every child that is running, so that the server's exit can never leave one behind. */
const live = new Set<ChildProcess>();
process.on('exit', () => {
  for (const c of live) c.kill('SIGKILL');
});

/** The child gets only what it needs to start, not the server's secrets (database URL, auth secret, ...). */
function childEnv(): NodeJS.ProcessEnv {
  const keys = ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'windir', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'LANG', 'NODE_ENV', 'TSX_TSCONFIG_PATH', 'TSX_DISABLE_CACHE'];
  if (process.env.NODE_ENV === 'test') keys.push('SSP_EXTRACT_TEST_MODE');
  const env: NodeJS.ProcessEnv = {};
  for (const k of keys) if (process.env[k] !== undefined) env[k] = process.env[k];
  return env;
}

export function runInChild<O>(
  childPath: string,
  input: object,
  opts: { timeoutMs: number; memoryMb: number; rssLimitMb: number; onSpawn?: (child: ChildProcess) => void }
): Promise<ChildOutcome<O>> {
  return new Promise((resolve) => {
    const child = fork(childPath, [String(opts.rssLimitMb)], {
      execArgv: [...process.execArgv.filter((a) => !/^--(inspect(-brk|-port|-wait)?|debug-port|max-old-space-size)(=|$)/.test(a)), `--max-old-space-size=${opts.memoryMb}`],
      serialization: 'advanced',
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      env: childEnv(),
    });
    live.add(child);
    opts.onSpawn?.(child);

    let stderrTail = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('latin1')).slice(-STDERR_TAIL_BYTES);
    });

    let settled = false;
    const finish = (outcome: ChildOutcome<O>): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      live.delete(child);
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      resolve(outcome);
    };
    const timer = setTimeout(() => finish({ kind: 'timeout' }), opts.timeoutMs);

    child.on('message', (message) => finish({ kind: 'message', message: message as O }));
    child.on('error', () => finish({ kind: 'spawn_error' }));
    // 'close' (not 'exit'): stdio and the IPC channel are drained, so a final message cannot be lost
    child.on('close', (code, signal) => finish({ kind: 'closed', code, signal, stderrTail }));

    child.send(input, () => undefined);
  });
}
