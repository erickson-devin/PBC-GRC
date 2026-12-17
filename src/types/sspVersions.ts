// Stored SSP versions (#361) and SPRS submissions (#362). A version holds the generated document's SHA-256 and byte length, never its text; the only
// free text here is a submission's short note. Pure: the validators of the two POST bodies and the shapes both ends share.

import type { SspSectionId } from '../data/ssp/sspSections';
import { isIsoDate } from '../data/inventory/inventorySchema';
import { validateSprsGoal } from '../data/dashboard/sprsGoal';

const SSP_VERSION_DOCUMENT_TYPES = ['NIST_SP_800_18_SSP'] as const;
const SSP_VERSION_FILE_FORMATS = ['html', 'docx'] as const;
export const SPRS_NOTE_MAX = 500;
export const SSP_RECORD_LIST_LIMIT = 500;

type SspVersionFileFormat = (typeof SSP_VERSION_FILE_FORMATS)[number];
type SspVersionStatus = 'DRAFT' | 'APPROVED' | 'DELETED';

export interface SspVersionSectionReview {
  sectionId: SspSectionId;
  digest: string;
  reviewed: boolean;
  reviewId: string | null;
}

export interface SspVersion {
  id: string;
  versionNumber: number;
  documentType: string;
  fileFormat: SspVersionFileFormat | null;
  frameworkId: string;
  baseline: string | null;
  scoping: string[];
  controlCount: number;
  contentSha256: string;
  contentLength: number;
  sprsScore: number | null;
  sprsStatus: 'SCORED' | 'NOT_SCORED' | null;
  poamLatestDate: string | null;
  poamOpenCount: number;
  poamUndatedCount: number;
  sectionReviews: SspVersionSectionReview[];
  generatedBy: string;
  generatedByUserId: string;
  generatedByRole: string;
  generatedAt: string;
  status: SspVersionStatus;
  approvedBy: string | null;
  approvedByUserId: string | null;
  approvedAt: string | null;
  deletedBy: string | null;
  deletedAt: string | null;
}

export interface CreateSspVersionInput {
  documentType: string;
  contentSha256: string;
  contentLength: number;
  fileFormat: SspVersionFileFormat | null;
  clientSprsScore?: number | null;
}

export interface CreateSspVersionResponse {
  version: SspVersion;
  sprs: { serverScore: number | null; serverStatus: 'SCORED' | 'NOT_SCORED' | null; clientScore: number | null; differs: boolean };
}

export interface SprsSubmission {
  id: string;
  submittedOn: string;
  score: number;
  sspVersionNumber: number | null;
  note: string | null;
  recordedBy: string;
  recordedByUserId: string;
  recordedAt: string;
  voided: boolean;
  voidedBy: string | null;
  voidedAt: string | null;
}

export interface CreateSprsSubmissionInput {
  submittedOn: string;
  score: number;
  sspVersionNumber: number | null;
  note: string | null;
}

type Validated<T> = { ok: true; value: T } | { ok: false; field: string };

const MAX_CONTENT_LENGTH = 2147483647;
const EARLIEST_SUBMISSION = '2017-01-01';
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The body of POST /ssp-versions: the document type, its SHA-256 and byte length, the file format (or none) and the score the client showed (or none). */
export function validateCreateSspVersion(raw: unknown): Validated<CreateSspVersionInput> {
  if (!isRecord(raw)) return { ok: false, field: 'body' };
  if (typeof raw.documentType !== 'string' || !(SSP_VERSION_DOCUMENT_TYPES as readonly string[]).includes(raw.documentType)) return { ok: false, field: 'documentType' };
  if (typeof raw.contentSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(raw.contentSha256)) return { ok: false, field: 'contentSha256' };
  const len = raw.contentLength;
  if (typeof len !== 'number' || !Number.isInteger(len) || len < 1 || len > MAX_CONTENT_LENGTH) return { ok: false, field: 'contentLength' };
  let fileFormat: SspVersionFileFormat | null = null;
  if (raw.fileFormat !== undefined && raw.fileFormat !== null) {
    if (typeof raw.fileFormat !== 'string' || !(SSP_VERSION_FILE_FORMATS as readonly string[]).includes(raw.fileFormat)) return { ok: false, field: 'fileFormat' };
    fileFormat = raw.fileFormat as SspVersionFileFormat;
  }
  const value: CreateSspVersionInput = { documentType: raw.documentType, contentSha256: raw.contentSha256, contentLength: len, fileFormat };
  if (raw.clientSprsScore !== undefined) {
    const g = validateSprsGoal(raw.clientSprsScore);
    if (!g.ok) return { ok: false, field: 'clientSprsScore' };
    value.clientSprsScore = g.value;
  }
  return { ok: true, value };
}

/** The body of POST /sprs-submissions. `today` is the server's UTC date (YYYY-MM-DD): a submission may be dated up to one day ahead of it (time zones). */
export function validateCreateSprsSubmission(raw: unknown, today: string): Validated<CreateSprsSubmissionInput> {
  if (!isRecord(raw)) return { ok: false, field: 'body' };
  const on = raw.submittedOn;
  if (!isIsoDate(on) || on < EARLIEST_SUBMISSION) return { ok: false, field: 'submittedOn' };
  const latest = new Date(`${today}T00:00:00Z`);
  latest.setUTCDate(latest.getUTCDate() + 1);
  if (on > latest.toISOString().slice(0, 10)) return { ok: false, field: 'submittedOn' };
  const g = validateSprsGoal(raw.score);
  if (!g.ok || g.value === null) return { ok: false, field: 'score' };
  let sspVersionNumber: number | null = null;
  if (raw.sspVersionNumber !== undefined && raw.sspVersionNumber !== null) {
    const n = raw.sspVersionNumber;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > MAX_CONTENT_LENGTH) return { ok: false, field: 'sspVersionNumber' };
    sspVersionNumber = n;
  }
  let note: string | null = null;
  if (raw.note !== undefined && raw.note !== null) {
    if (typeof raw.note !== 'string') return { ok: false, field: 'note' };
    const t = raw.note.trim();
    if (t.length > SPRS_NOTE_MAX || CONTROL_CHARS.test(t)) return { ok: false, field: 'note' };
    note = t === '' ? null : t;
  }
  return { ok: true, value: { submittedOn: on, score: g.value, sspVersionNumber, note } };
}
