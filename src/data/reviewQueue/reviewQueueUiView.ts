import { formatPoamDate } from '../dashboard/poamTarget';
import type { ReviewQueueResponse, ReviewQueueScope, ReviewQueueSourceId } from '../../types/reviewQueue';
import type { ReviewQueueRow, ReviewQueueTarget } from './reviewQueueView';

/** What the review queue screen says (#365). Pure: no browser storage, no logging, no clock. Counts only: never a title or a note. */
export const REVIEW_QUEUE_TEXT = {
  title: 'Review queue',
  intro: (programName: string): string =>
    `What waits for a person to confirm, in ${programName} and in the whole organization. Counts only: open a source to see and confirm its items.`,
  readOnly:
    'This page only counts. Nothing is accepted, rejected or dismissed here: suggestions (including AI suggestions), discovered assets and drafts stay as they are until a person confirms them on their own screen.',
  browserOnly: 'The review queue needs a server-backed organization.',
  programLoading: 'Loading the program…',
  programUnavailable: 'The program could not be loaded, so nothing can be counted.',
  loading: 'Counting what waits for review…',
  refreshing: 'Updating the counts…',
  error: 'The review queue could not be loaded.',
  retry: 'Try again',
  refresh: 'Refresh counts',
  tableCaption: 'What waits for review, by source',
  colSource: 'Source',
  colScope: 'Applies to',
  colWaiting: 'Waiting',
  colOldest: 'Oldest item',
  colOpen: 'Where to confirm',
  roleHint: 'Your role does not see SSP imports: an imported plan can contain CUI.',
  archived: (programName: string): string =>
    `${programName} is archived. Its items can be looked at, but they cannot be confirmed until the program is restored.`,
  failed: (n: number): string =>
    n === 1 ? 'One source could not be counted. Try again to count it.' : `${n.toLocaleString('en-US')} sources could not be counted. Try again to count them.`,
} as const;

/** Where and how each source's items are confirmed (one line under the source's name). */
export const REVIEW_QUEUE_HINTS: Readonly<Record<ReviewQueueSourceId, string>> = {
  ssp_import: 'Accept or reject each suggested control in SSP Import.',
  responsibility_import: 'Find the vendor in Tools & Services and open its responsibility matrix imports.',
  eol_draft: 'Review each end-of-life draft in the POA&M.',
  unconfirmed_asset: 'Classify each discovered asset in Asset Inventory & Fleet.',
  vm_decision: 'Decide each pending risk request in Vulnerability Remediation.',
  config_review: 'Look at each control the scans could not decide in Configuration Results.',
  draft_document: 'Review each draft in the Document Register.',
};

export type ReviewQueueTone = 'waiting' | 'clear' | 'role' | 'not_applicable' | 'error';

export const reviewQueueCountText = (n: number): string =>
  n === 0 ? 'Nothing waiting' : n === 1 ? '1 item waiting' : `${n.toLocaleString('en-US')} items waiting`;

/** The Waiting cell: always text (the colour and icon only repeat it). */
export function reviewQueueStatus(row: ReviewQueueRow, frameworkName: string): { text: string; tone: ReviewQueueTone } {
  if (row.available && row.count !== null) return row.count > 0 ? { text: reviewQueueCountText(row.count), tone: 'waiting' } : { text: 'Clear', tone: 'clear' };
  if (row.reason === 'role') return { text: 'Not shown for your role', tone: 'role' };
  if (row.reason === 'not_applicable') return { text: `Does not apply to ${frameworkName || 'this program'}`, tone: 'not_applicable' };
  return { text: 'Could not be counted', tone: 'error' };
}

export function reviewQueueScopeText(scope: ReviewQueueScope): string {
  return scope === 'program' ? 'This program' : 'Whole organization';
}

/** The Oldest cell: the UTC day of the oldest waiting item; "Not dated" when the source gives none; empty when nothing waits or the source is unavailable. */
export function reviewQueueOldest(row: ReviewQueueRow): { text: string; dateTime: string | null } {
  if (!row.available || !row.count) return { text: '', dateTime: null };
  if (row.oldestAt && /^\d{4}-\d{2}-\d{2}/.test(row.oldestAt)) return { text: formatPoamDate(row.oldestAt.slice(0, 10)), dateTime: row.oldestAt };
  return { text: 'Not dated', dateTime: null };
}

const destination = (t: ReviewQueueTarget): string => {
  if (t.kind === 'vm_remediation') return 'Vulnerability Remediation';
  if (t.kind === 'focus') return 'the vendor in Tools & Services';
  switch (t.tab) {
    case 'sspimport': return 'SSP Import';
    case 'tools': return 'Tools & Services';
    case 'poam': return 'the POA&M';
    case 'assets': return 'Asset Inventory & Fleet';
    case 'configresults': return 'Configuration Results';
    case 'documents': return 'Document Register';
  }
};

/** The row's one control: visible text, and a name that starts with it and adds the count. Null when the source cannot be opened from here. */
export function reviewQueueAction(row: ReviewQueueRow): { text: string; ariaLabel: string } | null {
  if (!row.target || !row.available || row.count === null) return null;
  const text = `Open ${destination(row.target)}`;
  const waiting = row.count === 0 ? 'nothing waiting' : `${row.count.toLocaleString('en-US')} waiting`;
  return { text, ariaLabel: `${text}, ${waiting}` };
}

/** The sentence above the table. */
export function reviewQueueHeadline(t: { total: number; sourcesWithItems: number; unavailable: number }): string {
  const main =
    t.total === 0
      ? t.unavailable === 0 ? 'Nothing is waiting for review.' : 'Nothing is waiting in the sources counted here.'
      : `${t.total.toLocaleString('en-US')} ${t.total === 1 ? 'item waits' : 'items wait'} for review in ${t.sourcesWithItems} ${t.sourcesWithItems === 1 ? 'source' : 'sources'}.`;
  if (t.unavailable === 0) return main;
  return `${main} ${t.unavailable === 1 ? '1 source is' : `${t.unavailable} sources are`} not counted: the list says why.`;
}

type ReviewQueuePhase = 'unsupported' | 'loading' | 'error' | 'ready';
export interface ReviewQueueDisplay { phase: ReviewQueuePhase; data: ReviewQueueResponse | null; refreshing: boolean }

/** What to show. While a reload of the SAME program runs, the last counts stay on screen (marked busy), so a focused "Open" button is not lost; another program's counts never show. */
export function reviewQueueDisplay(
  load: { status: ReviewQueuePhase; data?: ReviewQueueResponse },
  snapshot: ReviewQueueResponse | null,
  programId: string | null,
): ReviewQueueDisplay {
  if (load.status === 'ready' && load.data) return { phase: 'ready', data: load.data, refreshing: false };
  if (load.status === 'loading' && snapshot && programId !== null && snapshot.programId === programId) return { phase: 'ready', data: snapshot, refreshing: true };
  if (load.status === 'loading') return { phase: 'loading', data: null, refreshing: false };
  if (load.status === 'error') return { phase: 'error', data: null, refreshing: false };
  return { phase: 'unsupported', data: null, refreshing: false };
}
