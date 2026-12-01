// Loading parts of the application on demand (#340): the error a failed screen download turns into, and the timings and
// wording the lazy-screen helper uses. Pure: no React, no browser APIs.

export const CHUNK_LOAD_ERROR_NAME = 'ChunkLoadError';

/** How long a screen may take before "Loading…" shows: a fast load never flashes. */
export const LAZY_LOADING_DELAY_MS = 300;

/** How long after the signed-in shell renders every screen is fetched in the background. */
export const SCREEN_PRELOAD_DELAY_MS = 2000;

export const LAZY_SCREEN_TEXT = {
  loading: 'Loading…',
  opening: 'Opening…',
  failedTitle: (name: string) => `${name} could not be loaded`,
  failedBody: 'The application may have been updated on the server, or the server could not be reached. Reload to continue; anything not yet saved on this page is lost.',
  reload: 'Reload application',
  close: 'Close',
};

/** A failed download of a screen, as one error the boundary can recognise. The message carries the asset address only, never document text. */
export function toChunkLoadError(cause: unknown): Error {
  const detail = cause instanceof Error && cause.message ? `: ${cause.message}` : '';
  const err = new Error(`Part of the application could not be loaded${detail}`);
  err.name = CHUNK_LOAD_ERROR_NAME;
  return err;
}

export function isChunkLoadError(e: unknown): boolean {
  return e instanceof Error && e.name === CHUNK_LOAD_ERROR_NAME;
}
