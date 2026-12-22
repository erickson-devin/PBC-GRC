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
  hashMismatch: "The server's SHA-256 differs from the one this browser computed. The server's value is recorded. Upload the file again if this is unexpected.",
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
