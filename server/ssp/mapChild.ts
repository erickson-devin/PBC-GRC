/**
 * Runs in a forked child process (see mapDocument.ts): splits the extracted text into sections and maps them to controls.
 * The rules are regular expressions over untrusted text, so a pathological document can keep them busy for minutes; here
 * that only costs this process (it has a memory cap and a timeout), never the API server. It receives one message, answers
 * with one message and never writes document text to stdout/stderr.
 */
import { chunkDocument } from './chunk';
import { mapDocumentToControls } from './controlMapper';
import { startMemoryWatchdog } from './memoryWatchdog';
import type { MapInput, MapOutput } from './mapDocument';

startMemoryWatchdog(Number(process.argv[2]));

const fatal = (): void => process.exit(70);
process.on('uncaughtException', fatal);
process.on('unhandledRejection', fatal);
process.on('disconnect', () => process.exit(1));

process.once('message', ({ text, pages, framework, baseline, refStyle }: MapInput) => {
  const chunks = chunkDocument(text, pages, { refStyle });
  const output: MapOutput = { chunkCount: chunks.length, rules: mapDocumentToControls(text, pages, framework, chunks, baseline) };
  process.send?.({ ok: true, ...output });
});
