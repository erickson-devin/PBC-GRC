import { REVIEW_QUEUE_SOURCES, REVIEW_QUEUE_SOURCE_SCOPE, REVIEW_QUEUE_UNAVAILABLE_REASONS } from '../../types/reviewQueue';
import type { ReviewQueueResponse, ReviewQueueScope, ReviewQueueSource, ReviewQueueSourceId, ReviewQueueUnavailableReason } from '../../types/reviewQueue';

/** What the review queue screen shows (#365), pure: the rows, the totals, where each source is confirmed, and the check of the server's body. */

export const REVIEW_QUEUE_LABELS: Readonly<Record<ReviewQueueSourceId, string>> = {
  ssp_import: 'SSP import suggestions',
  responsibility_import: 'Responsibility matrix suggestions',
  eol_draft: 'End-of-life POA&M drafts',
  unconfirmed_asset: 'Unconfirmed discovered assets',
  vm_decision: 'Vulnerability risk decisions',
  config_review: 'Configuration results to review',
  draft_document: 'Draft documents',
};

export type ReviewQueueTab = 'sspimport' | 'tools' | 'poam' | 'assets' | 'configresults' | 'documents';

/** Where a source is confirmed: a tab, a tab with one record opened, or the remediation dialog (profile menu). */
export type ReviewQueueTarget =
  | { kind: 'tab'; tab: ReviewQueueTab }
  | { kind: 'focus'; focusKind: 'vendor'; id: string; tab: 'tools' }
  | { kind: 'vm_remediation' };

const SOURCE_TABS: Readonly<Record<Exclude<ReviewQueueSourceId, 'vm_decision'>, ReviewQueueTab>> = {
  ssp_import: 'sspimport',
  responsibility_import: 'tools',
  eol_draft: 'poam',
  unconfirmed_asset: 'assets',
  config_review: 'configresults',
  draft_document: 'documents',
};

export function reviewQueueTarget(id: ReviewQueueSourceId, focusId: string | null): ReviewQueueTarget {
  if (id === 'vm_decision') return { kind: 'vm_remediation' };
  if (id === 'responsibility_import' && focusId) return { kind: 'focus', focusKind: 'vendor', id: focusId, tab: 'tools' };
  return { kind: 'tab', tab: SOURCE_TABS[id] };
}

export interface ReviewQueueRow {
  id: ReviewQueueSourceId;
  label: string;
  scope: ReviewQueueScope;
  available: boolean;
  count: number | null;
  oldestAt: string | null;
  reason: ReviewQueueUnavailableReason | null;
  target: ReviewQueueTarget | null;
}

/** Always one row per source, in the fixed order: a source the response lacks shows as unavailable (error). */
export function reviewQueueRows(queue: ReviewQueueResponse): ReviewQueueRow[] {
  return REVIEW_QUEUE_SOURCES.map((id): ReviewQueueRow => {
    const source = queue.sources.find((s) => s.id === id);
    const base = { id, label: REVIEW_QUEUE_LABELS[id], scope: REVIEW_QUEUE_SOURCE_SCOPE[id] };
    if (source?.available) return { ...base, available: true, count: source.count, oldestAt: source.oldestAt, reason: null, target: reviewQueueTarget(id, source.focusId) };
    return { ...base, available: false, count: null, oldestAt: null, reason: source ? source.reason : 'error', target: null };
  });
}

export function reviewQueueTotal(queue: ReviewQueueResponse): { total: number; sourcesWithItems: number; unavailable: number } {
  const rows = reviewQueueRows(queue);
  return {
    total: rows.reduce((sum, r) => sum + (r.count ?? 0), 0),
    sourcesWithItems: rows.filter((r) => (r.count ?? 0) > 0).length,
    unavailable: rows.filter((r) => !r.available).length,
  };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const stringOrNull = (v: unknown): v is string | null => v === null || typeof v === 'string';

function parseSource(raw: unknown): ReviewQueueSource | null {
  if (!isRecord(raw) || typeof raw.id !== 'string') return null;
  const id = REVIEW_QUEUE_SOURCES.find((s) => s === raw.id);
  if (!id) return null;
  const scope = REVIEW_QUEUE_SOURCE_SCOPE[id];
  if (raw.available === true) {
    const { count, oldestAt, focusId } = raw;
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 0 || !stringOrNull(oldestAt) || !stringOrNull(focusId)) return null;
    return { id, scope, available: true, count, oldestAt, focusId };
  }
  if (raw.available === false) {
    const reason = REVIEW_QUEUE_UNAVAILABLE_REASONS.find((r) => r === raw.reason);
    return reason ? { id, scope, available: false, reason } : null;
  }
  return null;
}

/** The server's body, or null when it is not a review queue: a source with an unknown id or a bad field is dropped (it then shows as unavailable), the first of a repeated id is kept. */
export function parseReviewQueue(data: unknown): ReviewQueueResponse | null {
  if (!isRecord(data) || typeof data.programId !== 'string' || typeof data.generatedAt !== 'string' || !Array.isArray(data.sources)) return null;
  const sources: ReviewQueueSource[] = [];
  for (const raw of data.sources) {
    const source = parseSource(raw);
    if (source && !sources.some((s) => s.id === source.id)) sources.push(source);
  }
  return { programId: data.programId, generatedAt: data.generatedAt, sources };
}
