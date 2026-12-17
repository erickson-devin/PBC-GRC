export const REVIEW_QUEUE_SOURCES = ['ssp_import', 'responsibility_import', 'eol_draft', 'unconfirmed_asset', 'vm_decision', 'config_review', 'draft_document'] as const;
export type ReviewQueueSourceId = (typeof REVIEW_QUEUE_SOURCES)[number];

/** Whether a source is counted for the open program or for the whole tenant. */
export type ReviewQueueScope = 'program' | 'tenant';

export const REVIEW_QUEUE_SOURCE_SCOPE: Readonly<Record<ReviewQueueSourceId, ReviewQueueScope>> = {
  ssp_import: 'program',
  responsibility_import: 'program',
  eol_draft: 'program',
  unconfirmed_asset: 'tenant',
  vm_decision: 'tenant',
  config_review: 'program',
  draft_document: 'tenant',
};

export const REVIEW_QUEUE_UNAVAILABLE_REASONS = ['role', 'not_applicable', 'error'] as const;
export type ReviewQueueUnavailableReason = (typeof REVIEW_QUEUE_UNAVAILABLE_REASONS)[number];

export interface ReviewQueueSourceAvailable {
  id: ReviewQueueSourceId;
  scope: ReviewQueueScope;
  available: true;
  count: number;
  oldestAt: string | null;
  focusId: string | null;
}

export interface ReviewQueueSourceUnavailable {
  id: ReviewQueueSourceId;
  scope: ReviewQueueScope;
  available: false;
  reason: ReviewQueueUnavailableReason;
}

export type ReviewQueueSource = ReviewQueueSourceAvailable | ReviewQueueSourceUnavailable;

/** GET /api/v1/review-queue. Counts, dates and container ids only: never a title, a note or an item id. */
export interface ReviewQueueResponse {
  programId: string;
  generatedAt: string;
  sources: ReviewQueueSource[];
}
