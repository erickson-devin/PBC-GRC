// The wording and decisions of the SSP revision history (#361) and the SPRS submissions panel (#362): fixed text, row views, who may do what, and how a
// failed call reads. Pure. A failed call is described from its status, reason and field only: the server's message and the notes are never shown here.

import type { TenantRole } from '../../types/tenant';
import { SPRS_NOTE_MAX, validateCreateSprsSubmission } from '../../types/sspVersions';
import type { CreateSprsSubmissionInput, CreateSspVersionResponse, SprsSubmission, SspVersion } from '../../types/sspVersions';
import { formatSprsScore } from '../reports/sprsCompiler';
import { canRoleWrite, isOwnerLevel } from '../../utils/roles';
import { sectionReviewCount, sprsComparisonView, sspVersionDisplayStatus } from './sspVersionsView';
import type { SspVersionDisplayStatus } from './sspVersionsView';

export const SSP_RECORDS_COPY = {
  tab: 'Revision history', heading: 'SSP revision history', caption: 'Saved versions of the System Security Plan, newest first',
  saveButton: 'Save as version', saving: 'Saving version…', saveWaiting: 'Waiting for the document to finish loading',
  saveTailored: 'Only the full System Security Plan can be saved as a version. Turn every report option back on to save this document.',
  saveHint: 'Stores a SHA-256 fingerprint and size of this exact HTML document with its scores and counts, not its text.',
  loading: 'Loading saved versions…', empty: 'No versions saved yet.',
  emptyHelp: 'Select the SSP, then Save as version: it records a fingerprint of the document you download, the SPRS score, the scope, the POA&M dates and the section sign-offs, so you can prove later which document was approved.',
  loadError: 'The saved versions could not be loaded.', retry: 'Try again',
  browserOnly: 'Saved versions are kept on the server, so they need an organization stored on the server, not only in this browser.',
  notSspNote: 'Select the NIST SP 800-18 SSP document to save a new version.',
  readOnly: 'Read-only access: a Tenant Owner or Admin can save or delete draft versions, and a Tenant Owner approves them.',
  adminNoApprove: 'Approving a version needs a Tenant Owner.',
  archived: 'This program is archived: its versions and submissions can be read but not changed.',
  cols: ['Version', 'Saved', 'SPRS at save', 'Scope', 'Latest POA&M date', 'Sections signed off', 'Fingerprint', 'Status'],
  status: { DRAFT: 'Draft', APPROVED: 'Approved', SUPERSEDED: 'Superseded', DELETED: 'Deleted' },
  approve: 'Approve', delete: 'Delete', copy: 'Copy full SHA-256', copied: 'Copied',
  keepFile: 'Keep the downloaded file: the server stores only its fingerprint, so that file is the only copy of this exact text.',
  downloadExact: 'Download this exact document', viewHistory: 'View revision history', dismiss: 'Dismiss',
  sprsHeading: 'SPRS submissions', sprsCaption: 'SPRS scores recorded as submitted, newest first',
  sprsCols: ['Submitted on', 'Score', 'SSP version', 'Note', 'Recorded', 'Status'],
  sprsLoading: 'Loading submissions…', sprsEmpty: 'No submissions recorded yet.', sprsLoadError: 'The SPRS submissions could not be loaded.',
  sprsBrowserOnly: 'SPRS submissions are kept on the server, so they need an organization stored on the server, not only in this browser.',
  sprsReadOnly: 'Read-only access: a Tenant Owner or Admin records submissions, and a Tenant Owner voids them.',
  formHeading: 'Record a submission', fDate: 'Submitted on', fScore: 'Score submitted', fVersion: 'SSP version submitted with',
  fVersionNone: 'None', fNote: 'Note (optional)', noteWarn: 'Do not enter CUI. Everyone with access to this program can read the note.',
  record: 'Record submission', recording: 'Recording…', recorded: 'Submission recorded.', void: 'Void', voided: 'Voided', active: 'Recorded',
  noApproved: 'No approved SSP version yet: approve one in Revision history to link it.',
} as const;

export const SPRS_FIELD_MESSAGES = {
  submittedOn: 'Enter a date from 2017-01-01 to today.',
  score: 'Enter a whole number from -203 to 110.',
  sspVersionNumber: 'Choose an approved version, or None.',
  note: `Keep the note to ${SPRS_NOTE_MAX} characters, without control characters.`,
} as const;

export type SprsField = keyof typeof SPRS_FIELD_MESSAGES;
const isSprsField = (f: unknown): f is SprsField => typeof f === 'string' && Object.prototype.hasOwnProperty.call(SPRS_FIELD_MESSAGES, f);

export interface ConfirmText { title: string; body: string[]; confirm: string; busy: string }

export const recordTimeText = (iso: string): string => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;

/** The Save as version button: shown for the SSP of a server-backed organization to a write role in a live program; disabled while the document is still loading or a save runs. */
export function saveVersionAvailability(i: { isSsp: boolean; serverBacked: boolean; canEdit: boolean; archived: boolean; inputsLoading: boolean; saving: boolean; tailored?: boolean }): { show: boolean; disabled: boolean; hint: string } {
  return {
    show: i.isSsp && i.serverBacked && i.canEdit && !i.archived,
    disabled: i.inputsLoading || i.saving || Boolean(i.tailored),
    hint: i.inputsLoading ? SSP_RECORDS_COPY.saveWaiting : i.tailored ? SSP_RECORDS_COPY.saveTailored : SSP_RECORDS_COPY.saveHint,
  };
}

interface SspVersionRowView {
  versionText: string; savedText: string; sprsText: string; scopeText: string; poamText: string; sectionsText: string; fingerprintShort: string;
  statusKey: SspVersionDisplayStatus; statusLabel: string; deletedText: string | null; approvedText: string | null;
}

export function sspVersionRowView(v: SspVersion, all: readonly SspVersion[], frameworkShortName: string): SspVersionRowView {
  const statusKey = sspVersionDisplayStatus(v, all);
  const { reviewed, total } = sectionReviewCount(v);
  return {
    versionText: `v${v.versionNumber}`,
    savedText: `${recordTimeText(v.generatedAt)} by ${v.generatedBy}`,
    sprsText: v.sprsStatus === null ? 'n/a' : v.sprsStatus === 'NOT_SCORED' ? 'Not scored' : formatSprsScore({ score: v.sprsScore }),
    scopeText: [frameworkShortName, v.baseline ?? 'No baseline', `${v.controlCount} controls`, ...v.scoping].join(' · '),
    poamText: v.poamOpenCount === 0 ? 'No open items' : (v.poamLatestDate ?? 'No date') + (v.poamUndatedCount > 0 ? ` (${v.poamUndatedCount} undated)` : ''),
    sectionsText: `${reviewed} of ${total}`,
    fingerprintShort: `${v.contentSha256.slice(0, 12)}…`,
    statusKey,
    statusLabel: SSP_RECORDS_COPY.status[statusKey],
    deletedText: v.status === 'DELETED' && v.deletedBy && v.deletedAt ? `Deleted by ${v.deletedBy}, ${recordTimeText(v.deletedAt)}` : null,
    approvedText: v.status === 'APPROVED' && v.approvedBy && v.approvedAt ? `Approved by ${v.approvedBy}, ${recordTimeText(v.approvedAt)}` : null,
  };
}

export function historyReadOnlyReason(role: TenantRole | null, archived: boolean): string | null {
  if (archived) return SSP_RECORDS_COPY.archived;
  if (!canRoleWrite(role)) return SSP_RECORDS_COPY.readOnly;
  if (!isOwnerLevel(role)) return SSP_RECORDS_COPY.adminNoApprove;
  return null;
}

export function submissionsReadOnlyReason(role: TenantRole | null, archived: boolean): string | null {
  if (archived) return SSP_RECORDS_COPY.archived;
  if (!canRoleWrite(role)) return SSP_RECORDS_COPY.sprsReadOnly;
  return null;
}

export function savedVersionNotice(r: CreateSspVersionResponse): { title: string; stored: string; differsText: string | null } {
  const n = r.version.versionNumber;
  const c = sprsComparisonView(r.sprs);
  return {
    title: `Saved as version ${n} (Draft).`,
    stored: `Stored: the SHA-256 fingerprint ${r.version.contentSha256.slice(0, 12)}… and size (${r.version.contentLength} bytes) of this HTML document, the SPRS score, scope, POA&M dates and section sign-offs. The document's text was not sent.`,
    differsText: c.differs
      ? `The SPRS score on this screen (${c.clientText}) differs from the score the server computed from the saved control statuses (${c.serverText}). Version ${n} records ${c.serverText}. Reload the page and check the score before you submit it to SPRS.`
      : null,
  };
}

export function approveConfirmText(v: SspVersion): ConfirmText {
  const n = v.versionNumber;
  return {
    title: `Approve version ${n}?`,
    body: [
      `Version ${n} (fingerprint ${v.contentSha256.slice(0, 12)}…) becomes the approved SSP; any earlier approved version is shown as Superseded.`,
      'Approval cannot be undone or edited. Your name and the time are recorded as the approver.',
    ],
    confirm: 'Approve version',
    busy: 'Approving…',
  };
}

export function deleteConfirmText(v: SspVersion): ConfirmText {
  const n = v.versionNumber;
  return {
    title: `Delete draft version ${n}?`,
    body: [`Version ${n} stays in the list marked Deleted, with your name and the time.`, `The number ${n} is not reused: the next version saved gets a new number.`],
    confirm: 'Delete version',
    busy: 'Deleting…',
  };
}

/** Never the note: it may hold CUI. */
export function voidConfirmText(s: SprsSubmission): ConfirmText {
  return {
    title: 'Void this submission?',
    body: [`The submission of ${s.submittedOn} (score ${formatSprsScore({ score: s.score })}) stays listed, marked Voided, with your name and the time.`, 'Voiding cannot be undone. Record a new submission if the details were wrong.'],
    confirm: 'Void submission',
    busy: 'Voiding…',
  };
}

const REASON_TEXT: Record<string, string> = {
  owner_required: 'Only a Tenant Owner can do this.',
  version_not_found: 'That version no longer exists. The list was reloaded.',
  version_already_approved: 'This version was already approved. The list was reloaded.',
  version_deleted: 'This version was deleted. The list was reloaded.',
  version_approved: 'An approved version cannot be deleted. The list was reloaded.',
  program_archived: SSP_RECORDS_COPY.archived,
  invalid_ssp_version: 'The document fingerprint was refused, so nothing was saved. Try again.',
  framework_not_supported: 'SPRS submissions can only be recorded for a CMMC Level 2 program.',
  version_not_approved: 'Only an approved SSP version can be linked. The list was reloaded.',
  submission_not_found: 'That submission no longer exists. The list was reloaded.',
  submission_voided: 'This submission was already voided. The list was reloaded.',
};

const failureOf = (err: unknown): { status: number | null; reason: string | null; field: string | null } => {
  const e = (typeof err === 'object' && err !== null ? err : {}) as { status?: unknown; reason?: unknown; field?: unknown };
  return {
    status: typeof e.status === 'number' ? e.status : null,
    reason: typeof e.reason === 'string' ? e.reason : null,
    field: typeof e.field === 'string' ? e.field : null,
  };
};

/** A failed call as text, chosen by the server's reason code and status; the error's own message is never read. */
export function sspRecordErrorText(err: unknown, fallback: string): string {
  const { status, reason } = failureOf(err);
  if (reason !== null && Object.prototype.hasOwnProperty.call(REASON_TEXT, reason)) return REASON_TEXT[reason];
  if (status === 403) return 'Your role cannot make this change.';
  return fallback;
}

export function sprsRecordFailure(err: unknown): { message: string; field: SprsField | null } {
  const { reason, field } = failureOf(err);
  if (reason === 'invalid_sprs_submission' && isSprsField(field)) return { message: SPRS_FIELD_MESSAGES[field], field };
  return { message: sspRecordErrorText(err, 'The submission could not be recorded. Try again.'), field: null };
}

/** The form's values checked with the server's own validator, so the browser and the server refuse the same entries. */
export function sprsFormCheck(form: { submittedOn: string; score: string; version: string; note: string }, today: string): { ok: true; value: CreateSprsSubmissionInput } | { ok: false; field: SprsField } {
  const r = validateCreateSprsSubmission({
    submittedOn: form.submittedOn,
    score: form.score.trim() === '' ? NaN : Number(form.score),
    sspVersionNumber: form.version === '' ? null : Number(form.version),
    note: form.note,
  }, today);
  if (r.ok) return r;
  return { ok: false, field: isSprsField(r.field) ? r.field : 'submittedOn' };
}

export function sprsSubmissionRowView(s: SprsSubmission): { scoreText: string; versionText: string; noteText: string; recordedText: string; statusLabel: string; voidedText: string | null } {
  return {
    scoreText: formatSprsScore({ score: s.score }),
    versionText: s.sspVersionNumber ? `v${s.sspVersionNumber}` : 'None',
    noteText: s.note ?? '—',
    recordedText: `${s.recordedBy}, ${recordTimeText(s.recordedAt)}`,
    statusLabel: s.voided ? SSP_RECORDS_COPY.voided : SSP_RECORDS_COPY.active,
    voidedText: s.voided && s.voidedBy && s.voidedAt ? `Voided by ${s.voidedBy}, ${recordTimeText(s.voidedAt)}` : null,
  };
}
