import { reviewQueueScopeText } from '../reviewQueue/reviewQueueUiView';
import { parseProgramAttention } from './attentionView';
import type { AttentionCardView, AttentionInput, AttentionRow, AttentionScope, AttentionTarget } from './attentionView';

/**
 * What the dashboard's "Attention and health" card says around its rows (#366): the title, the scope and destination words, each row's accessible
 * name, the failure line, and which loads Try again repeats. The rows come from attentionView.ts. Pure: no browser storage, no logging, no clock.
 * Counts and fixed words only: never a title, a name or a note.
 */
export const ATTENTION_CARD_TEXT = {
  title: 'Attention and health',
  intro: 'What may need a look, in this program and in the whole organization.',
  loading: 'Checking what needs attention…',
  retrying: 'Checking again…',
  programLoading: 'Loading the program…',
  programUnavailable: 'The program could not be loaded, so nothing can be checked.',
  browserOnly: 'This organization keeps its data in this browser only, so these checks cannot run here.',
  someFailed: 'Some of these could not be checked.',
  allFailed: 'None of these could be checked.',
  retry: 'Try again',
} as const;

export function attentionScopeText(scope: AttentionScope): string {
  if (scope === 'program' || scope === 'tenant') return reviewQueueScopeText(scope);
  return scope === 'program_and_tenant' ? 'This program and the whole organization' : 'You, in this program';
}

const destination = (t: AttentionTarget): string => {
  if (t.kind === 'dialog') return 'the API Keys & Service Tokens window';
  switch (t.tab) {
    case 'poam': return 'the POA&M';
    case 'documents': return 'the Document Register';
    case 'reviewqueue': return 'the Review Queue';
    case 'evidence': return 'the Evidence Vault';
    case 'responsibilities': return 'My Responsibilities';
  }
};

/** The row's accessible name: starts with the visible label, then the status and the scope; a button also says where it goes. */
export function attentionRowName(row: AttentionRow, interactive: boolean): string {
  const base = `${row.label}: ${row.status}. ${attentionScopeText(row.scope)}.`;
  return interactive ? `${base} Opens ${destination(row.target)}.` : base;
}

/** The line above Try again; null when nothing failed or the card is not showing results. */
export function attentionFailedText(view: AttentionCardView): string | null {
  if (view.phase !== 'ready' || !view.failed) return null;
  return view.rows.length > 0 && view.rows.every((r) => r.tone === 'unavailable') ? ATTENTION_CARD_TEXT.allFailed : ATTENTION_CARD_TEXT.someFailed;
}

/** Which loads Try again repeats: only the failed ones, so a count that loaded does not go back to "Checking…". Never both false. */
export function attentionRetryPlan(input: AttentionInput): { summary: boolean; reviewQueue: boolean } {
  const s = input.summary;
  const a = s.summary ? parseProgramAttention((s.summary as { attention?: unknown }).attention) : null;
  const summary =
    s.status === 'error' ||
    (a !== null && (a.documents === null || a.scanners === null || a.snapshot === null || a.myResponsibilities === null || (!a.tokenPushes.available && a.tokenPushes.reason === 'error')));
  const q = input.reviewQueue;
  const reviewQueue = q.status === 'error' || (q.status === 'ready' && !!q.data && q.data.sources.some((src) => src.available === false && src.reason === 'error'));
  return summary || reviewQueue ? { summary, reviewQueue } : { summary: true, reviewQueue: true };
}

/** Another program's queue never shows: during the render between a program switch and the hook's reload it counts as loading. */
export function attentionQueueLoad(load: AttentionInput['reviewQueue'], programId: string | null): AttentionInput['reviewQueue'] {
  return load.status === 'ready' && load.data && load.data.programId !== programId ? { status: 'loading' } : load;
}
