import type { ErrorRequestHandler } from 'express';

/**
 * The application's last middleware (#437). Without it Express prints the whole error object, and the body parser's error
 * carries the request body: a narrative or a password in a body that does not parse would reach the log. This logs the
 * error's type and status only, and answers with a fixed message: never the body, the error message or a stack.
 */

const MESSAGES: Record<number, { error: string; code: string }> = {
  400: { error: 'The request body could not be read', code: 'malformed_request' },
  413: { error: 'The request body is too large', code: 'request_too_large' },
};

/** A body-parser type such as `entity.parse.failed`: a fixed vocabulary, so it is safe to log. Anything else is "unhandled". */
function errorType(err: unknown): string {
  const type = (err as { type?: unknown } | null)?.type;
  return typeof type === 'string' && /^[a-z.]{1,40}$/.test(type) ? type : 'unhandled';
}

function errorStatus(err: unknown): number {
  const e = err as { status?: unknown; statusCode?: unknown } | null;
  const status = typeof e?.status === 'number' ? e.status : e?.statusCode;
  return typeof status === 'number' && Number.isInteger(status) && status >= 400 && status <= 599 ? status : 500;
}

export const apiErrorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  const status = errorStatus(err);
  console.error(`[API] Request failed outside a route (type ${errorType(err)}, status ${status})`);
  if (res.headersSent) {
    // Part of an answer is already out: the connection ends, and Express's own handler (which prints the error) is not used
    res.socket?.destroy();
    return;
  }
  const body = MESSAGES[status] ?? (status < 500 ? { error: 'The request could not be processed', code: 'bad_request' } : { error: 'Internal server error', code: 'internal_error' });
  res.status(status).json(body);
};
