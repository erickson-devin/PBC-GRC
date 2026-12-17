import { errorMessage } from '../../src/utils/errors';

/** What may be logged about an error in the SSP import: fs and pg messages can carry a stored path or row values, so only their code is kept (#290). */
export function logDetail(err: unknown, opts: { codeOnly?: boolean } = {}): string {
  const code = (err as { code?: unknown } | null | undefined)?.code;
  if (typeof code === 'string') return `code ${code}`;
  // codeOnly: a message can carry a title or a note, so an error with no code is named by its class only
  if (opts.codeOnly) return err instanceof Error ? err.name : 'unknown';
  return errorMessage(err) || 'unknown';
}
