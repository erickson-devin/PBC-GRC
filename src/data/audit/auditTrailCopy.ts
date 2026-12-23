/** The wording of the audit trail screen (#419): what the ledger records, what it can show and what it leaves out. */
export const AUDIT_TRAIL_COPY = {
  heading: 'Tamper-Evident Audit Ledger',
  notRecorded: 'Downloads of uploaded evidence files, copied text and printing from the browser menu are not recorded.',
} as const;

// A server-backed organization's evidence uploads are not written to this ledger, so only removals are named for it
export const auditTrailIntro = (serverBacked: boolean): string =>
  `A tamper-evident record of control status and narrative changes, ${serverBacked ? 'evidence removals' : 'evidence uploads and removals'} and document exports made in this browser. ` +
  'Each entry is linked to the one before it by a SHA-256 hash, so Verify Chain can show an entry that was changed or taken out of the middle. ' +
  'The ledger is kept in this browser only: clearing the browser data deletes it.';
