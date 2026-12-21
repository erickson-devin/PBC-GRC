// Evidence wording (#371): what the app records about an evidence file, never a check it did not run. Pure and import-free:
// the control dialog and the preview dialog are in the first download (src/App.tsx), so nothing may be imported here.

const SHA256_HEX = /^[0-9a-f]{64}$/i;
const NOT_RECHECKED = 'This page shows that record; it does not re-check the files.';

export const EVIDENCE_RECORD_TEXT = {
  noFiles: 'No files uploaded yet',
  notRecorded: 'Not recorded',
  noHash: 'No SHA-256 recorded',
  hashColumn: 'SHA-256 (recorded at upload)',
  recordedPrefix: 'SHA-256 recorded at upload:',
  copyHash: 'Copy the full SHA-256',
  fileNotInBrowserTitle: 'File not in this browser',
  fileNotInBrowser: 'The file for this record is not in this browser, so it cannot be shown. Its name, control, size and date are kept.',
} as const;

/**
 * The SHA-256 recorded for a file, or null when none was recorded. A page without Web Crypto stores a placeholder instead
 * (`sha256_<time>_<random>` in src/services/evidenceIntegrity.ts, `sha256-unavailable` in src/services/localEvidenceCopies.ts):
 * that is not a SHA-256 and is never shown as one.
 */
export function recordedSha256(fileHash: string | null | undefined): string | null {
  const value = typeof fileHash === 'string' ? fileHash.trim() : '';
  return SHA256_HEX.test(value) ? value : null;
}

/** "2 of 5 files with a SHA-256 recorded at upload"; no files: says so. */
export function evidenceHashSummary(items: ReadonlyArray<{ fileHash?: string }>): string {
  const total = items.length;
  if (total === 0) return EVIDENCE_RECORD_TEXT.noFiles;
  const recorded = items.filter((i) => recordedSha256(i.fileHash) !== null).length;
  return `${recorded} of ${total} ${total === 1 ? 'file' : 'files'} with a SHA-256 recorded at upload`;
}

/** Where this organization's evidence files are kept. */
export function evidenceStorageBadge(serverBacked: boolean): string {
  return serverBacked ? 'Stored on the server' : 'Kept in this browser';
}

export function evidenceStorageLine(serverBacked: boolean): string {
  return serverBacked
    ? `Files are stored on this organization's server, which records the SHA-256 of each file it receives. ${NOT_RECHECKED}`
    : `Files are kept in this browser only. Their SHA-256 is recorded at upload when this page is opened over HTTPS or on this computer. ${NOT_RECHECKED}`;
}

export function evidenceUploadingText(serverBacked: boolean): string {
  return serverBacked ? 'Uploading to the server…' : 'Saving in this browser…';
}

/** The upload zone's hint. The size limit is the server's (browser-only organizations have none of their own). */
export function evidenceUploadHint(serverBacked: boolean, maxUploadBytes?: number): string {
  if (!serverBacked) return 'Any file type. Kept in this browser only; its SHA-256 is recorded when this page is opened over HTTPS or on this computer.';
  const limit = typeof maxUploadBytes === 'number' && maxUploadBytes > 0 ? `, up to ${Math.floor(maxUploadBytes / (1024 * 1024))} MB each` : '';
  return `Any file type${limit}. The server records the SHA-256 of each file it receives.`;
}
