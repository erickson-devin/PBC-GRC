import type { ChildProcess } from 'child_process';
import { fileURLToPath } from 'url';
import { fileTypeFromBuffer } from 'file-type';
import { CHILD_MEMORY_MB, CHILD_RSS_LIMIT_MB, runInChild } from './isolatedChild';
import { MEMORY_LIMIT_MARKER } from './memoryWatchdog';
import type { ExtractedDocument, SspDocumentKind } from './types';

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
export const MAX_PAGES = 500;
export const MAX_TEXT_CHARS = 5_000_000;
const MAX_ZIP_ENTRIES = 2000;
const MAX_INFLATED_BYTES = 200 * 1024 * 1024; // what a .docx may unpack to, all entries together
const EXTRACT_TIMEOUT_MS = 90_000;

export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export type ExtractionErrorCode = 'timeout' | 'no_text' | 'too_large' | 'parse_failed' | 'crashed';

export const TOO_LARGE_MESSAGE = 'The document is too large to import (page, size or structure limit).';

export class ExtractionError extends Error {
  constructor(public code: ExtractionErrorCode, message: string) {
    super(message);
    this.name = 'ExtractionError';
  }
}

/**
 * What the bytes really are, from their magic numbers. The file name and the client's Content-Type are not trusted.
 * Only PDF and DOCX are accepted (not legacy .doc).
 */
export async function detectDocumentKind(buffer: Buffer): Promise<{ kind: SspDocumentKind; mime: string } | null> {
  const type = await fileTypeFromBuffer(buffer);
  if (type?.mime === 'application/pdf') return { kind: 'pdf', mime: 'application/pdf' };
  if (type?.mime === DOCX_MIME) return { kind: 'docx', mime: DOCX_MIME };
  return null;
}


const CHILD_PATH = fileURLToPath(new URL('./extractChild.ts', import.meta.url));
const HEAP_BANNER = /JavaScript heap out of memory|Reached heap limit/;

/**
 * How a child that ended without answering is classified. A native crash (a signal, an abort, a Windows access violation)
 * is 'crashed'; running out of memory under the heap cap and the child's own "uncaught" exit (70) are an unreadable
 * document, as they were in the worker thread. A child that stopped itself at its memory ceiling is a document that is too large.
 */
export function classifyChildExit(code: number | null, signal: NodeJS.Signals | null, stderrTail: string): 'crashed' | 'parse_failed' | 'too_large' {
  if (stderrTail.includes(MEMORY_LIMIT_MARKER)) return 'too_large';
  if (HEAP_BANNER.test(stderrTail)) return 'parse_failed';
  if (signal) return 'crashed';
  if (code === 70) return 'parse_failed';
  return 'crashed';
}

/**
 * Extracts the text of a PDF or DOCX in a forked child process with a memory cap and a timeout, so that even a native crash
 * of the parser cannot take the API server down. A scanned PDF has no text layer: that is reported as 'no_text' (OCR is not
 * part of this feature). Nothing is written to disk and the child's output is never logged.
 */
export async function extractDocument(
  buffer: Buffer,
  kind: SspDocumentKind,
  opts: { timeoutMs?: number; memoryMb?: number; rssLimitMb?: number; maxInflatedBytes?: number; onSpawn?: (child: ChildProcess) => void } = {}
): Promise<ExtractedDocument> {
  const testMode = process.env.NODE_ENV === 'test' ? process.env.SSP_EXTRACT_TEST_MODE : undefined;
  const outcome = await runInChild<{ ok: boolean; result?: ExtractedDocument; error?: string }>(
    CHILD_PATH,
    { kind, data: new Uint8Array(buffer), maxPages: MAX_PAGES, maxChars: MAX_TEXT_CHARS, maxZipEntries: MAX_ZIP_ENTRIES, maxInflatedBytes: opts.maxInflatedBytes ?? MAX_INFLATED_BYTES, ...(testMode ? { testMode } : {}) },
    { timeoutMs: opts.timeoutMs ?? EXTRACT_TIMEOUT_MS, memoryMb: opts.memoryMb ?? CHILD_MEMORY_MB, rssLimitMb: opts.rssLimitMb ?? CHILD_RSS_LIMIT_MB, onSpawn: opts.onSpawn }
  );

  if (outcome.kind === 'timeout') throw new ExtractionError('timeout', 'Reading the document took too long and was stopped.');
  if (outcome.kind === 'spawn_error') throw new ExtractionError('crashed', 'The document reader could not be started.');
  if (outcome.kind === 'closed') {
    const ending = classifyChildExit(outcome.code, outcome.signal, outcome.stderrTail);
    if (ending === 'too_large') throw new ExtractionError('too_large', TOO_LARGE_MESSAGE);
    if (ending === 'parse_failed') {
      throw new ExtractionError('parse_failed', 'The document could not be read (it exceeded a processing limit or is corrupt).');
    }
    console.error(`[SSP Import] the document reader stopped unexpectedly (exit code ${outcome.code}, signal ${outcome.signal})`);
    throw new ExtractionError('crashed', 'The document reader stopped unexpectedly while reading this file. It may be corrupt; the server was not affected.');
  }

  const msg = outcome.message;
  if (!msg.ok || !msg.result) {
    const error = msg.error ?? 'unknown';
    if (error.startsWith('too_many_pages') || error === 'too_much_text' || error === 'too_many_entries' || error === 'too_much_inflated') {
      throw new ExtractionError('too_large', TOO_LARGE_MESSAGE);
    }
    if (error === 'uncaught') {
      throw new ExtractionError('parse_failed', 'The document could not be read (it exceeded a processing limit or is corrupt).');
    }
    throw new ExtractionError('parse_failed', 'The document could not be read. It may be corrupt or password-protected.');
  }
  if (msg.result.text.replace(/\s+/g, '').length < 20) {
    throw new ExtractionError('no_text', 'No text could be extracted. A scanned document needs OCR first, which is not supported yet.');
  }
  return msg.result;
}
