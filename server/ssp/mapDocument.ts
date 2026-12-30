import type { ChildProcess } from 'child_process';
import { fileURLToPath } from 'url';
import type { RefStyle } from './chunk';
import { ExtractionError, TOO_LARGE_MESSAGE, classifyChildExit } from './extract';
import { CHILD_MEMORY_MB, CHILD_RSS_LIMIT_MB, runInChild } from './isolatedChild';
import type { MappingResult, PageSpan, SspBaseline, SspImportFramework } from './types';

const MAP_TIMEOUT_MS = 60_000;
const CHILD_PATH = fileURLToPath(new URL('./mapChild.ts', import.meta.url));

export interface MapInput {
  text: string;
  pages: PageSpan[];
  framework: SspImportFramework;
  baseline: SspBaseline | null;
  refStyle: RefStyle;
}

export interface MapOutput {
  /** How many sections the document was split into. */
  chunkCount: number;
  rules: MappingResult;
}

/** The rule-based chunking and control mapping of a document, in a child process with a memory cap and a timeout. */
export async function mapDocumentIsolated(input: MapInput, opts: { timeoutMs?: number; rssLimitMb?: number; onSpawn?: (child: ChildProcess) => void } = {}): Promise<MapOutput> {
  const outcome = await runInChild<MapOutput & { ok: true }>(CHILD_PATH, input, {
    timeoutMs: opts.timeoutMs ?? MAP_TIMEOUT_MS,
    memoryMb: CHILD_MEMORY_MB,
    rssLimitMb: opts.rssLimitMb ?? CHILD_RSS_LIMIT_MB,
    onSpawn: opts.onSpawn,
  });
  if (outcome.kind === 'message') return { chunkCount: outcome.message.chunkCount, rules: outcome.message.rules };
  if (outcome.kind === 'timeout') throw new ExtractionError('timeout', 'Mapping the document to controls took too long and was stopped.');
  if (outcome.kind === 'closed' && classifyChildExit(outcome.code, outcome.signal, outcome.stderrTail) === 'too_large') throw new ExtractionError('too_large', TOO_LARGE_MESSAGE);
  if (outcome.kind === 'closed') console.error(`[SSP Import] the control mapping stopped unexpectedly (exit code ${outcome.code}, signal ${outcome.signal})`);
  throw new ExtractionError('crashed', 'The document could not be mapped to controls. The server was not affected.');
}
