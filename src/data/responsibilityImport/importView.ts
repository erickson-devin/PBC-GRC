// What the provider responsibility matrix import dialog says and shows (#334): fixed error text, the skipped-row summary, the review filters and the confirmation
// sentences. A label only: nothing here touches a status. Pure: types and pure helpers only (no hook, no storage, no console). Nothing quotes a cell, a file name
// or a provider name: the messages never use an error's own text, and the confirmations carry ids and counts only.

import type { CrmSkipReason, CrmSkippedRow, ResponsibilitySuggestionView } from '../../types/responsibilityImport';
import { CRM_SKIP_REASONS, MAX_CRM_CSV_BYTES } from '../../types/responsibilityImport';
import { cmmcDisplayId, cmmcGuideObjectiveId } from '../cmmcGuide/displayId';

export type ImportAction = 'upload' | 'accept' | 'reject' | 'delete' | 'load';

export const CRM_FRAMEWORK_LABELS: Record<string, string> = {
  CMMC_L2: 'CMMC Level 2',
  CMMC_L1: 'CMMC Level 1',
  NIST_800_171_R3: 'NIST SP 800-171 Rev. 3',
};

export const IMPORT_TEXT = {
  readOnlyRole: 'Only a Tenant Owner or Admin can import a responsibility matrix or accept its suggestions. You can review what was imported.',
  archived: 'This program is archived and read-only. Restore it on the Programs page to import a file or decide suggestions.',
  untrusted: "These rows come from the provider's file. They are suggestions: no objective changes until you accept a row. Accepting sets a label only; it never marks an objective Met.",
  privacy: 'The file is read on this server only. Only the control id, objective and responsibility columns are used. Every other column (descriptions, notes) is ignored and never stored, and the file itself is not kept.',
  skippedOnce: 'This list is shown only now. Fix those rows in your file and import it again if you need them.',
  noSuggestions: 'This import staged no suggestions: every row was skipped or marked Own.',
  allDecided: 'Every suggestion of this import has been decided.',
  noMatch: 'No suggestions match this filter.',
  removedProvider: 'Removed from the vendor register',
  emptyFile: 'The file is empty. Nothing was imported.',
  tooLarge: 'The file is larger than 1 MiB. Nothing was imported. Split it or remove columns you do not need, then try again.',
} as const;

/** The reason a row was skipped, in words (fixed: it never quotes the row). */
export const SKIP_REASON_LABELS: Record<CrmSkipReason, string> = {
  unknown_control: 'Control id not found in this framework',
  unknown_objective: 'Objective not found for that control',
  unknown_responsibility: 'Responsibility not recognised (use Shared, Inherited or Own)',
  own_ignored: 'Own rows: skipped, an import never sets Own',
  not_in_program: 'Control is not in this program',
  duplicate_conflict: 'Rows that give one objective two different labels',
};

const num = (n: number): string => n.toLocaleString('en-US');
const plural = (n: number, one: string, many: string): string => `${num(n)} ${n === 1 ? one : many}`;

export const unsupportedFrameworkText = (programName: string, frameworkLabel: string): string =>
  `Responsibility matrix import works in CMMC Level 1, CMMC Level 2 and NIST SP 800-171 Rev. 3 programs. "${programName}" is a ${frameworkLabel} program.`;

/** The message for a failed request. Fixed text only: it never uses the error's own message (a server message could carry request text). */
export function importErrorMessage(err: unknown, action: ImportAction, objectiveLabel = 'this objective'): string {
  const e = (typeof err === 'object' && err !== null ? err : {}) as { status?: unknown; reason?: unknown };
  const status = typeof e.status === 'number' ? e.status : null;
  const reason = typeof e.reason === 'string' ? e.reason : '';
  if (status === 413 || reason === 'csv_too_large') return IMPORT_TEXT.tooLarge;
  if (reason === 'csv_invalid') {
    return 'The file could not be read as a responsibility matrix. It needs a header row with a control id column (control_id, control, requirement or practice) and a responsibility column (responsibility or responsibility_type), and at most 5,000 rows. Nothing was imported.';
  }
  if (reason === 'framework_not_supported') return 'Responsibility matrix import works in CMMC Level 1, CMMC Level 2 and NIST SP 800-171 Rev. 3 programs only. Nothing was imported.';
  if (reason === 'too_many_suggestions') return 'This file would stage more than 2,000 suggestions. Nothing was imported. Split it by control family and import each part.';
  if (status === 404 && reason === 'vendor_not_found') return 'This provider is no longer in the vendor register, so nothing was imported.';
  if (status === 404 && (action === 'accept' || action === 'reject' || action === 'delete')) return 'This import or suggestion no longer exists. The list has been reloaded.';
  if (reason === 'label_conflict') return `Objective ${objectiveLabel} got a different Shared or Inherited label after this list was loaded. Nothing was changed. Choose Accept and replace to overwrite it, or Reject.`;
  if (reason === 'suggestion_already_decided') return 'Someone already decided this suggestion. The list has been reloaded.';
  if (reason === 'program_archived') return 'This program is archived and read-only. Restore it on the Programs page to import a file or decide suggestions. Nothing was changed.';
  if (status === 403) return 'Only a Tenant Owner or Admin can import a responsibility matrix or decide its suggestions. Nothing was changed.';
  if (status === 0) return 'The server could not be reached. Nothing was changed. Try again.';
  switch (action) {
    case 'upload':
      return 'The file could not be imported. Try again.';
    case 'accept':
      return 'The suggestion could not be accepted. Try again.';
    case 'reject':
      return 'The suggestion could not be rejected. Try again.';
    case 'delete':
      return 'The import could not be deleted. Try again.';
    default:
      return 'The imports could not be loaded. Try again.';
  }
}

/** A check on the chosen file before it is read: null when it may be sent. */
export function clientFileError(size: number): string | null {
  if (size === 0) return IMPORT_TEXT.emptyFile;
  if (size > MAX_CRM_CSV_BYTES) return IMPORT_TEXT.tooLarge;
  return null;
}

/** The result of an upload, in one sentence. */
export function uploadResultLine(i: { rowCount: number; stagedCount: number; skippedCount: number }): string {
  const head = `Read ${plural(i.rowCount, 'row', 'rows')}: ${plural(i.stagedCount, 'suggestion', 'suggestions')} staged`;
  return i.skippedCount > 0 ? `${head}, ${plural(i.skippedCount, 'row', 'rows')} skipped.` : `${head}.`;
}

const LINES_SHOWN = 20;

/** The skipped records grouped by reason (in the fixed reason order), with their line numbers: the first 20, then how many more. */
export function skippedSummary(skipped: readonly CrmSkippedRow[]): { reason: CrmSkipReason; count: number; lines: string }[] {
  const out: { reason: CrmSkipReason; count: number; lines: string }[] = [];
  for (const reason of CRM_SKIP_REASONS) {
    const lines = skipped.filter((s) => s.reason === reason).map((s) => s.line).sort((a, b) => a - b);
    if (lines.length === 0) continue;
    const shown = lines.slice(0, LINES_SHOWN).join(', ');
    out.push({ reason, count: lines.length, lines: lines.length > LINES_SHOWN ? `${shown}, and ${lines.length - LINES_SHOWN} more` : shown });
  }
  return out;
}

export type ReviewFilter = 'PENDING' | 'CONFLICTS' | 'ACCEPTED' | 'REJECTED' | 'ALL';

export const REVIEW_FILTER_ORDER: readonly ReviewFilter[] = ['PENDING', 'CONFLICTS', 'ACCEPTED', 'REJECTED', 'ALL'];
export const REVIEW_FILTER_LABELS: Record<ReviewFilter, string> = { PENDING: 'Pending', CONFLICTS: 'Conflicts', ACCEPTED: 'Accepted', REJECTED: 'Rejected', ALL: 'All' };

export interface ReviewCounts {
  pending: number;
  conflicts: number;
  accepted: number;
  rejected: number;
  all: number;
}

export function reviewCounts(list: readonly ResponsibilitySuggestionView[]): ReviewCounts {
  const c: ReviewCounts = { pending: 0, conflicts: 0, accepted: 0, rejected: 0, all: list.length };
  for (const s of list) {
    if (s.reviewState === 'PENDING') {
      c.pending++;
      if (s.conflict) c.conflicts++;
    } else if (s.reviewState === 'ACCEPTED') c.accepted++;
    else c.rejected++;
  }
  return c;
}

export const filterOptionLabel = (f: ReviewFilter, c: ReviewCounts): string => {
  const n = f === 'PENDING' ? c.pending : f === 'CONFLICTS' ? c.conflicts : f === 'ACCEPTED' ? c.accepted : f === 'REJECTED' ? c.rejected : c.all;
  return `${REVIEW_FILTER_LABELS[f]} (${num(n)})`;
};

/** Compares ids by their numbers (3.1.2 before 3.1.10, [b] before [b01]'s later parts), then as text. */
export function naturalCompare(a: string, b: string): number {
  const pa = a.split(/(\d+)/);
  const pb = b.split(/(\d+)/);
  for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
    if (pa[i] === pb[i]) continue;
    if (i % 2 === 1) return Number(pa[i]) - Number(pb[i]) || (pa[i] < pb[i] ? -1 : 1);
    return pa[i] < pb[i] ? -1 : 1;
  }
  return pa.length - pb.length;
}

export interface ReviewGroup {
  controlId: string;
  rows: ResponsibilitySuggestionView[];
  /** Over every suggestion of the control, whatever the filter. */
  pending: number;
  total: number;
}

/** The suggestions a filter and a search leave, grouped by control in numeric order. The search matches the stored and the displayed ids. */
export function filterSuggestions(list: readonly ResponsibilitySuggestionView[], filter: ReviewFilter, query: string, framework: string): ReviewGroup[] {
  const q = query.trim().toLowerCase();
  const matches = (s: ResponsibilitySuggestionView): boolean => {
    if (filter === 'PENDING' && s.reviewState !== 'PENDING') return false;
    if (filter === 'CONFLICTS' && !(s.reviewState === 'PENDING' && s.conflict)) return false;
    if (filter === 'ACCEPTED' && s.reviewState !== 'ACCEPTED') return false;
    if (filter === 'REJECTED' && s.reviewState !== 'REJECTED') return false;
    if (!q) return true;
    return [s.controlId, s.objectiveId, cmmcDisplayId(s.controlId, framework), cmmcGuideObjectiveId(s.objectiveId, framework)].some((t) => t.toLowerCase().includes(q));
  };
  const all = new Map<string, { pending: number; total: number }>();
  for (const s of list) {
    const t = all.get(s.controlId) ?? { pending: 0, total: 0 };
    t.total++;
    if (s.reviewState === 'PENDING') t.pending++;
    all.set(s.controlId, t);
  }
  const groups = new Map<string, ResponsibilitySuggestionView[]>();
  for (const s of list) {
    if (!matches(s)) continue;
    const rows = groups.get(s.controlId) ?? [];
    rows.push(s);
    groups.set(s.controlId, rows);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => naturalCompare(a, b))
    .map(([controlId, rows]) => ({ controlId, rows: [...rows].sort((x, y) => naturalCompare(x.objectiveId, y.objectiveId)), ...(all.get(controlId) as { pending: number; total: number }) }));
}

/** "Showing 25 of 140 controls (312 of 1,204 suggestions)." */
export const shownText = (shownControls: number, totalControls: number, shownSuggestions: number, totalSuggestions: number): string =>
  `Showing ${num(shownControls)} of ${plural(totalControls, 'control', 'controls')} (${num(shownSuggestions)} of ${plural(totalSuggestions, 'suggestion', 'suggestions')}).`;

export const CONTROLS_PER_PAGE = 25;

/** Asks before a Shared or Inherited label is overwritten. Ids and label words only: never a provider name. */
export const replaceConfirmText = (displayId: string, currentLabel: string, suggestedLabel: string): string =>
  `Replace the ${currentLabel} label on objective ${displayId} with ${suggestedLabel} from this provider? The objective's status does not change.`;

/** Asks before an import is deleted. Counts only. */
export const deleteImportConfirmText = (date: string, staged: number): string =>
  `Delete the import of ${date}? Its ${plural(staged, 'suggestion', 'suggestions')} ${staged === 1 ? 'is' : 'are'} removed. Labels already accepted from it stay on their objectives.`;

export const acceptedAnnouncement = (displayId: string, label: string, provider: string | null, pending: number): string =>
  `Accepted: objective ${displayId} is now ${label}${provider ? ` (${provider})` : ''}. Its status is unchanged. ${num(pending)} pending.`;

export const rejectedAnnouncement = (displayId: string, pending: number): string => `Rejected: objective ${displayId}. No label changed. ${num(pending)} pending.`;
