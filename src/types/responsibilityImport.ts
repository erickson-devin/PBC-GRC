import type { ObjectiveResponsibility } from './controlObjectives';

/**
 * Provider responsibility matrix import (#334): a provider's customer responsibility matrix (CSV) is read into SUGGESTED objective labels
 * (Shared or Inherited, with the provider chosen at upload) that a person accepts or rejects one by one. Accepting sets a label only: it never
 * changes a status, a roll-up, the SPRS score or the POA&M.
 *
 * Nothing of the file is kept: an import holds ids, the file's SHA-256 and byte length, and counts; a suggestion holds ids and a label. The
 * cells, the file name and the provider's name are never stored or logged. Timestamps are ISO strings.
 */

export const MAX_CRM_CSV_BYTES = 1_048_576;
export const MAX_CRM_ROWS = 5000;
export const MAX_CRM_SUGGESTIONS = 2000;
export const MAX_CRM_CELL = 1000;

/** The frameworks a matrix can be imported into (the CMMC and Rev. 3 catalogs resolve objective ids; the others have no objective-level label here). */
export const CRM_IMPORT_FRAMEWORKS = ['CMMC_L2', 'CMMC_L1', 'NIST_800_171_R3'] as const;
export type CrmImportFramework = (typeof CRM_IMPORT_FRAMEWORKS)[number];
export const isCrmImportFramework = (f: unknown): f is CrmImportFramework => typeof f === 'string' && (CRM_IMPORT_FRAMEWORKS as readonly string[]).includes(f);

export const CRM_REVIEW_STATES = ['PENDING', 'ACCEPTED', 'REJECTED'] as const;
export type CrmReviewState = (typeof CRM_REVIEW_STATES)[number];

/** Why a row of the file was not staged. Fixed codes: a reason never quotes a cell. */
export const CRM_SKIP_REASONS = ['unknown_control', 'unknown_objective', 'unknown_responsibility', 'own_ignored', 'not_in_program', 'duplicate_conflict'] as const;
export type CrmSkipReason = (typeof CRM_SKIP_REASONS)[number];

/** A skipped record of the file: `line` is the line the record starts on (the header is line 1). */
export interface CrmSkippedRow {
  line: number;
  reason: CrmSkipReason;
}

export interface ResponsibilityImport {
  id: string;
  providerVendorId: string | null;
  frameworkId: string;
  csvSha256: string;
  csvBytes: number;
  rowCount: number;
  stagedCount: number;
  skippedCount: number;
  createdBy: string;
  createdAt: string;
}

export interface ResponsibilitySuggestion {
  id: string;
  importId: string;
  controlId: string;
  objectiveId: string;
  responsibility: 'SHARED' | 'INHERITED';
  providerVendorId: string | null;
  sourceLine: number;
  reviewState: CrmReviewState;
  reviewedBy: string | null;
  reviewedAt: string | null;
}

/** What GET /responsibility-imports/:id answers for each suggestion: the objective's label now, and whether accepting would replace a different one. */
export interface ResponsibilitySuggestionView extends ResponsibilitySuggestion {
  current: { responsibility: ObjectiveResponsibility; providerVendorId: string | null } | null;
  /** The objective already carries a different Shared or Inherited label (a different label or a different provider). */
  conflict: boolean;
}

/** POST /responsibility-imports -> 201. `skipped` is shown once: the skipped lines are not stored. */
export interface CreateResponsibilityImportResponse {
  import: ResponsibilityImport;
  suggestions: ResponsibilitySuggestion[];
  skipped: CrmSkippedRow[];
}

export interface GetResponsibilityImportResponse {
  import: ResponsibilityImport;
  suggestions: ResponsibilitySuggestionView[];
}
