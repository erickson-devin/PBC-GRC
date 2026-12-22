// Evidence wording (#371): what the app records about an evidence file, never a check it did not run. Pure and import-free:
// the control dialog and the preview dialog are in the first download (src/App.tsx), so nothing may be imported here.

const SHA256_HEX = /^[0-9a-f]{64}$/i;
/** What is stored and sent as a file's hash when this page could not compute one (no Web Crypto): the server needs a non-empty value. Never a SHA-256: read hashes with recordedSha256. */
export const NO_SHA256 = 'sha256-unavailable';

export const EVIDENCE_RECORD_TEXT = {
  noFiles: 'No files uploaded yet',
  notRecorded: 'Not recorded',
  noHash: 'No SHA-256 recorded',
  hashColumn: 'SHA-256 (recorded at upload)',
  recordedPrefix: 'SHA-256 recorded at upload:',
  copyHash: 'Copy the full SHA-256',
  hashMismatch: "The server's SHA-256 differs from the one this browser computed. The server's value is recorded. Upload the file again if this is unexpected.",
  fileNotInBrowserTitle: 'File not in this browser',
  fileNotInBrowser: 'The file for this record is not in this browser, so it cannot be shown. Its name, control, size and date are kept.',
  downloadFailed: 'This file could not be loaded from the server.',
  downloadNotInBrowser: 'The file for this record is not in this browser, so it cannot be downloaded.',
} as const;

/**
 * The SHA-256 recorded for a file, or null when none was recorded. A page without Web Crypto stores NO_SHA256 instead (older
 * records hold `sha256_<time>_<random>`): that is not a SHA-256 and is never shown or exported as one.
 */
export function recordedSha256(fileHash: string | null | undefined): string | null {
  const value = typeof fileHash === 'string' ? fileHash.trim() : '';
  return SHA256_HEX.test(value) ? value : null;
}

/** The recorded SHA-256 for a document or screen (the first `chars` characters then `suffix`, or all of it), else "Not recorded". */
export function evidenceHashText(fileHash: string | null | undefined, chars?: number, suffix = ''): string {
  const hash = recordedSha256(fileHash);
  if (hash === null) return EVIDENCE_RECORD_TEXT.notRecorded;
  return chars === undefined ? hash : `${hash.substring(0, chars)}${suffix}`;
}

// A file uploaded to one control of a framework is copied to the controls it maps to in other frameworks: `<id>__inh_<control>`.
export const INHERITED_COPY = '__inh_';

export function isInheritedEvidenceCopy(id: string): boolean {
  return id.includes(INHERITED_COPY);
}

/** The id of the uploaded record a copy was made from (an original's own id comes back unchanged). */
export function sourceEvidenceId(id: string): string {
  return id.split(INHERITED_COPY)[0];
}

/** What every copy of `sourceId` starts with. */
export function inheritedCopyPrefix(sourceId: string): string {
  return `${sourceId}${INHERITED_COPY}`;
}

export function inheritedCopyId(sourceId: string, controlId: string): string {
  return `${inheritedCopyPrefix(sourceId)}${controlId.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}

/** One entry per uploaded file: the original record when it is present, otherwise the first copy; first-seen order. */
export function distinctEvidenceFiles<T extends { id: string }>(items: T[]): T[] {
  const bySource = new Map<string, T>();
  for (const item of items) {
    const source = sourceEvidenceId(item.id);
    const kept = bySource.get(source);
    if (!kept || (isInheritedEvidenceCopy(kept.id) && !isInheritedEvidenceCopy(item.id))) bySource.set(source, item);
  }
  return Array.from(bySource.values());
}

export function inheritedCopyNote(sourceControl: string | null): string {
  return sourceControl ? `Same file as the upload on ${sourceControl}` : 'Same file as an upload on another control';
}

/** `added` first, then the rest of `index` without any record `added` already holds. Neither input is changed. */
export function withUploadedEvidence<T extends { id: string }>(index: T[], added: T[]): T[] {
  const ids = new Set(added.map((item) => item.id));
  return [...added, ...index.filter((item) => !ids.has(item.id))];
}

/** The hash to keep for an upload: the one the server computed, else the browser's. */
export function storedEvidenceHash(browserHash: string, serverHash: string | null | undefined): string {
  return recordedSha256(serverHash) ?? browserHash;
}

/** True when the browser and the server both computed a real SHA-256 and they differ (#398). A placeholder on either side is never a mismatch. */
export function evidenceHashMismatch(browserHash: string | null | undefined, serverHash: string | null | undefined): boolean {
  const browser = recordedSha256(browserHash);
  const server = recordedSha256(serverHash);
  return browser !== null && server !== null && browser.toLowerCase() !== server.toLowerCase();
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
    ? "Files are stored on this organization's server, which records the SHA-256 of each file it receives. This page shows that record; it re-checks a file only when you choose Check file now."
    : 'Files are kept in this browser only. Their SHA-256 is recorded at upload when this page is opened over HTTPS or on this computer. This page shows that record; it does not re-check the files.';
}

export function evidenceUploadingText(serverBacked: boolean): string {
  return serverBacked ? 'Uploading to the server…' : 'Saving in this browser…';
}

/** The notice after an upload: how many of the files failed, or null when none did. Never names a file or the reason. */
export function evidenceUploadFailedText(failed: number, total: number): string | null {
  if (failed <= 0) return null;
  if (total === 1) return 'The file could not be uploaded. Try again.';
  const base = `${failed} of ${total} files could not be uploaded.`;
  if (failed === total) return `${base} Try again.`;
  return `${base} Try again with only the ${failed === 1 ? 'file' : 'files'} that failed.`;
}

/** The upload zone's hint. The size limit is the server's (browser-only organizations have none of their own). */
export function evidenceUploadHint(serverBacked: boolean, maxUploadBytes?: number): string {
  if (!serverBacked) return 'Any file type. Kept in this browser only; its SHA-256 is recorded when this page is opened over HTTPS or on this computer.';
  const limit = typeof maxUploadBytes === 'number' && maxUploadBytes > 0 ? `, up to ${Math.floor(maxUploadBytes / (1024 * 1024))} MB each` : '';
  return `Any file type${limit}. The server records the SHA-256 of each file it receives.`;
}

/** What "Check file now" can find (#387). Also the only fact the program history keeps about a check. */
export const EVIDENCE_FILE_CHECK_RESULTS = ['match', 'mismatch', 'missing', 'no_hash'] as const;
export type EvidenceFileCheckResult = (typeof EVIDENCE_FILE_CHECK_RESULTS)[number];
export interface EvidenceFileCheck {
  result: EvidenceFileCheckResult;
  /** ISO instant, the server's clock. */
  checkedAt: string;
}

export const EVIDENCE_FILE_CHECK_TEXT = {
  matchPrefix: 'Matches the SHA-256 recorded at upload, checked',
  mismatch: 'Does not match the recorded SHA-256',
  missing: 'The file was not found on the server, so nothing was compared',
  no_hash: 'No SHA-256 is recorded for this file, so nothing was compared',
  failed: 'The check did not complete, so there is no result. Try again.',
} as const;

/** The outcome of a check in words. `check` is null when the request failed; the caller passes formatUtcDateTime (src/utils/utcDates.ts), so this file stays free of dependencies. */
export function evidenceFileCheckView(check: EvidenceFileCheck | null, formatDateTime: (iso: string) => string): { state: EvidenceFileCheckResult | 'failed'; message: string } {
  if (check === null) return { state: 'failed', message: EVIDENCE_FILE_CHECK_TEXT.failed };
  if (check.result === 'match') return { state: 'match', message: `${EVIDENCE_FILE_CHECK_TEXT.matchPrefix} ${formatDateTime(check.checkedAt)}` };
  return { state: check.result, message: EVIDENCE_FILE_CHECK_TEXT[check.result] };
}

/** Whether "Check file now" is offered: the server holds the file and the program is open (the server refuses a check in an archived one). Every role may use it. */
export function evidenceFileCheckOffered(ctx: { serverBacked: boolean; archived: boolean; noOpenProgram: boolean }): boolean {
  return ctx.serverBacked && !ctx.archived && !ctx.noOpenProgram;
}
