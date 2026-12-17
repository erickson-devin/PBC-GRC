import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { getDbMode, nextStamp, type ProgramScope } from '../db';
import { inProgramTx, type Q } from '../inventory/events';
import { SSP_RECORD_LIST_LIMIT, type SprsSubmission, type SspVersion, type SspVersionSectionReview, type CreateSprsSubmissionInput } from '../../src/types/sspVersions';

/**
 * Storage of the stored SSP versions (#361) and the SPRS submission history (#362), per program. A version holds the generated document's SHA-256 and byte
 * length and the facts read on the server when it was saved (SPRS score, POA&M dates, sign-offs), never the document text. A submission holds a date, a score,
 * an optional approved version number and a short note (the one free text here: it is never logged). Rows are append-only: approving or deleting a version and
 * voiding a submission each add an event row, and a version's or submission's status is derived from those events. Version numbers are never reused.
 *
 * The in-memory emulator (server/db.ts) answers unknown SQL with no rows, so memory mode keeps its own arrays here and fails closed: a scope without a
 * tenant or a program reads nothing and cannot write. Memory writes run without an await in between, so each is atomic. The pattern is
 * server/responsibilityImport/store.ts.
 */

type SspRecordErrorCode =
  | 'version_not_found'
  | 'version_already_approved'
  | 'version_deleted'
  | 'version_approved'
  | 'version_not_approved'
  | 'submission_not_found'
  | 'submission_voided';

export class SspRecordError extends Error {
  constructor(readonly code: SspRecordErrorCode) {
    super(code);
    this.name = 'SspRecordError';
  }
}

/** The signed-in user who writes: never a name taken from a request body. */
export interface RecordActor {
  userId: string;
  name: string;
  role: string;
}

type BaseVersion = Omit<SspVersion, 'status' | 'approvedBy' | 'approvedByUserId' | 'approvedAt' | 'deletedBy' | 'deletedAt'>;

/** What the caller supplies: everything but what the store stamps (id, number, time, who and the status fields). */
type NewSspVersion = Omit<BaseVersion, 'id' | 'versionNumber' | 'generatedAt' | 'generatedBy' | 'generatedByUserId' | 'generatedByRole'>;

interface Stamp {
  actor: string;
  userId: string;
  at: string;
}

const ACTOR_MAX = 255;
const USER_ID_MAX = 128;
const ROLE_MAX = 32;
const hasScope = (scope: ProgramScope): boolean => Boolean(scope.tenantId) && Boolean(scope.programId);
const iso = (v: unknown): string => new Date(v as string | number | Date).toISOString();
const clean = (who: RecordActor): RecordActor => ({ userId: who.userId.slice(0, USER_ID_MAX), name: who.name.slice(0, ACTOR_MAX), role: who.role.slice(0, ROLE_MAX) });

const versionFrom = (base: BaseVersion, approved: Stamp | null, deleted: Stamp | null): SspVersion => ({
  ...base,
  status: deleted ? 'DELETED' : approved ? 'APPROVED' : 'DRAFT',
  approvedBy: approved?.actor ?? null,
  approvedByUserId: approved?.userId ?? null,
  approvedAt: approved?.at ?? null,
  deletedBy: deleted?.actor ?? null,
  deletedAt: deleted?.at ?? null,
});

const submissionFrom = (base: Omit<SprsSubmission, 'voided' | 'voidedBy' | 'voidedAt'>, voided: Stamp | null): SprsSubmission => ({
  ...base,
  voided: voided !== null,
  voidedBy: voided?.actor ?? null,
  voidedAt: voided?.at ?? null,
});

// ---- memory mode ----

type MemoryVersion = BaseVersion & { tenantId: string; programId: string };
type MemorySubmission = Omit<SprsSubmission, 'voided' | 'voidedBy' | 'voidedAt'> & { tenantId: string; programId: string };
interface MemoryEvent extends Stamp {
  tenantId: string;
  programId: string;
  versionId: string | null;
  submissionId: string | null;
  action: 'approved' | 'deleted' | 'voided';
}

let memoryVersions: MemoryVersion[] = []; // oldest first
let memorySubmissions: MemorySubmission[] = []; // oldest first
let memoryEvents: MemoryEvent[] = [];
let lastStamp: string | null = null;

const stampNow = (): string => (lastStamp = nextStamp(lastStamp));
const inScope = (scope: ProgramScope, row: { tenantId: string; programId: string }): boolean => row.tenantId === scope.tenantId && row.programId === scope.programId;

/** The versions, submissions and events of a deleted program go with it (in PostgreSQL the foreign keys cascade). */
export function __deleteProgramSspRecordsForMemory(scope: ProgramScope): void {
  if (!hasScope(scope)) return;
  memoryVersions = memoryVersions.filter((r) => !inScope(scope, r));
  memorySubmissions = memorySubmissions.filter((r) => !inScope(scope, r));
  memoryEvents = memoryEvents.filter((r) => !inScope(scope, r));
}

const memoryEvent = (scope: ProgramScope, key: { versionId?: string; submissionId?: string }, action: MemoryEvent['action']): Stamp | null => {
  const e = memoryEvents.find((x) => inScope(scope, x) && x.action === action && (key.versionId ? x.versionId === key.versionId : x.submissionId === key.submissionId));
  return e ? { actor: e.actor, userId: e.userId, at: e.at } : null;
};

const publicBase = <T extends { tenantId: string; programId: string }>({ tenantId: _t, programId: _p, ...rest }: T): Omit<T, 'tenantId' | 'programId'> => rest;

const memoryVersionView = (scope: ProgramScope, v: MemoryVersion): SspVersion =>
  versionFrom({ ...publicBase(v), scoping: [...v.scoping], sectionReviews: v.sectionReviews.map((s) => ({ ...s })) }, memoryEvent(scope, { versionId: v.id }, 'approved'), memoryEvent(scope, { versionId: v.id }, 'deleted'));

const memorySubmissionView = (scope: ProgramScope, s: MemorySubmission): SprsSubmission => submissionFrom(publicBase(s), memoryEvent(scope, { submissionId: s.id }, 'voided'));

const memoryAddEvent = (scope: ProgramScope, key: { versionId?: string; submissionId?: string }, action: MemoryEvent['action'], who: RecordActor): void => {
  memoryEvents.push({ tenantId: scope.tenantId, programId: scope.programId, versionId: key.versionId ?? null, submissionId: key.submissionId ?? null, action, actor: who.name, userId: who.userId, at: stampNow() });
};

// ---- PostgreSQL ----

const VERSION_SELECT = `
  SELECT v.*, to_char(v.poam_latest_date, 'YYYY-MM-DD') AS poam_latest_day,
         a.actor AS approved_by, a.actor_user_id AS approved_by_user_id, a.created_at AS approved_at,
         d.actor AS deleted_by, d.created_at AS deleted_at
    FROM program_ssp_versions v
    LEFT JOIN program_ssp_record_events a ON a.tenant_id = v.tenant_id AND a.program_id = v.program_id AND a.version_id = v.id AND a.action = 'approved'
    LEFT JOIN program_ssp_record_events d ON d.tenant_id = v.tenant_id AND d.program_id = v.program_id AND d.version_id = v.id AND d.action = 'deleted'
   WHERE v.tenant_id = $1::text AND v.program_id = $2::text
`;

const SUBMISSION_SELECT = `
  SELECT s.*, to_char(s.submitted_on, 'YYYY-MM-DD') AS submitted_day, e.actor AS voided_by, e.created_at AS voided_at
    FROM program_sprs_submissions s
    LEFT JOIN program_ssp_record_events e ON e.tenant_id = s.tenant_id AND e.program_id = s.program_id AND e.submission_id = s.id AND e.action = 'voided'
   WHERE s.tenant_id = $1::text AND s.program_id = $2::text
`;

function pgVersion(r: pg.QueryResultRow): SspVersion {
  const approved: Stamp | null = r.approved_at ? { actor: r.approved_by as string, userId: r.approved_by_user_id as string, at: iso(r.approved_at) } : null;
  const deleted: Stamp | null = r.deleted_at ? { actor: r.deleted_by as string, userId: '', at: iso(r.deleted_at) } : null;
  return versionFrom(
    {
      id: r.id as string,
      versionNumber: Number(r.version_number),
      documentType: r.document_type as string,
      fileFormat: (r.file_format ?? null) as SspVersion['fileFormat'],
      frameworkId: r.framework_id as string,
      baseline: r.baseline ?? null,
      scoping: (r.scoping ?? []) as string[],
      controlCount: Number(r.control_count),
      contentSha256: String(r.content_sha256),
      contentLength: Number(r.content_length),
      sprsScore: r.sprs_score === null || r.sprs_score === undefined ? null : Number(r.sprs_score),
      sprsStatus: (r.sprs_status ?? null) as SspVersion['sprsStatus'],
      poamLatestDate: r.poam_latest_day ?? null,
      poamOpenCount: Number(r.poam_open_count),
      poamUndatedCount: Number(r.poam_undated_count),
      sectionReviews: (r.section_reviews ?? []) as SspVersionSectionReview[],
      generatedBy: r.generated_by as string,
      generatedByUserId: r.generated_by_user_id as string,
      generatedByRole: r.generated_by_role as string,
      generatedAt: iso(r.generated_at),
    },
    approved,
    deleted
  );
}

function pgSubmission(r: pg.QueryResultRow): SprsSubmission {
  return submissionFrom(
    {
      id: r.id as string,
      submittedOn: r.submitted_day as string,
      score: Number(r.score),
      sspVersionNumber: r.ssp_version_number === null || r.ssp_version_number === undefined ? null : Number(r.ssp_version_number),
      note: r.note ?? null,
      recordedBy: r.recorded_by as string,
      recordedByUserId: r.recorded_by_user_id as string,
      recordedAt: iso(r.recorded_at),
    },
    r.voided_at ? { actor: r.voided_by as string, userId: '', at: iso(r.voided_at) } : null
  );
}

const INSERT_VERSION = `
  INSERT INTO program_ssp_versions (tenant_id, program_id, version_number, document_type, file_format, framework_id, baseline, scoping, control_count, content_sha256, content_length,
                                    sprs_score, sprs_status, poam_latest_date, poam_open_count, poam_undated_count, section_reviews, generated_by, generated_by_user_id, generated_by_role)
  VALUES ($1::text, $2::text, $3::integer, $4::text, $5::text, $6::text, $7::text, $8::text[], $9::integer, $10::text, $11::integer,
          $12::smallint, $13::text, $14::date, $15::integer, $16::integer, $17::jsonb, $18::text, $19::text, $20::text)
  RETURNING version_number;
`;

const INSERT_SUBMISSION = `
  INSERT INTO program_sprs_submissions (tenant_id, program_id, submitted_on, score, ssp_version_number, note, recorded_by, recorded_by_user_id, recorded_by_role)
  VALUES ($1::text, $2::text, $3::date, $4::smallint, $5::integer, $6::text, $7::text, $8::text, $9::text)
  RETURNING id;
`;

const INSERT_EVENT = `
  INSERT INTO program_ssp_record_events (tenant_id, program_id, version_id, submission_id, action, actor, actor_user_id, actor_role)
  VALUES ($1::text, $2::text, $3::text, $4::text, $5::text, $6::text, $7::text, $8::text);
`;

/** Serializes the program's record writers (a lock that does not block the foreign keys of other tables). */
const lockProgram = (q: Q, scope: ProgramScope): Promise<pg.QueryResult> => q('SELECT 1 FROM programs WHERE tenant_id = $1 AND id = $2 FOR NO KEY UPDATE', [scope.tenantId, scope.programId]);

const pgVersionByNumber = async (q: Q, scope: ProgramScope, n: number, lock: boolean): Promise<SspVersion | null> => {
  if (lock) {
    const locked = await q('SELECT id FROM program_ssp_versions WHERE tenant_id = $1 AND program_id = $2 AND version_number = $3 FOR UPDATE', [scope.tenantId, scope.programId, n]);
    if (locked.rows.length === 0) return null;
  }
  const res = await q(`${VERSION_SELECT} AND v.version_number = $3::integer`, [scope.tenantId, scope.programId, n]);
  return res.rows[0] ? pgVersion(res.rows[0]) : null;
};

const pgAddEvent = (q: Q, scope: ProgramScope, key: { versionId?: string; submissionId?: string }, action: MemoryEvent['action'], who: RecordActor): Promise<pg.QueryResult> =>
  q(INSERT_EVENT, [scope.tenantId, scope.programId, key.versionId ?? null, key.submissionId ?? null, action, who.name, who.userId, who.role]);

// ---- public API ----

/** The program's versions, newest number first (at most 500), each with its status. Empty for a scope without a tenant or program. */
export async function listSspVersions(scope: ProgramScope): Promise<SspVersion[]> {
  if (!hasScope(scope)) return [];
  if (getDbMode() === 'memory') {
    return memoryVersions
      .filter((v) => inScope(scope, v))
      .map((v) => memoryVersionView(scope, v))
      .sort((a, b) => b.versionNumber - a.versionNumber)
      .slice(0, SSP_RECORD_LIST_LIMIT);
  }
  return inProgramTx(scope, async (q) => {
    const res = await q(`${VERSION_SELECT} ORDER BY v.version_number DESC LIMIT ${SSP_RECORD_LIST_LIMIT}`, [scope.tenantId, scope.programId]);
    return res.rows.map(pgVersion);
  });
}

/** Saves a new version of the program's SSP as a DRAFT, numbered one above the highest number ever used (a deleted version keeps its number). */
export async function createSspVersion(scope: ProgramScope, row: NewSspVersion, who: RecordActor): Promise<SspVersion> {
  if (!hasScope(scope)) throw new Error('A program is required to save an SSP version');
  const writer = clean(who);
  if (getDbMode() === 'memory') {
    const mine = memoryVersions.filter((v) => inScope(scope, v));
    const record: MemoryVersion = {
      ...row,
      scoping: [...row.scoping],
      sectionReviews: row.sectionReviews.map((s) => ({ ...s })),
      id: randomUUID(),
      versionNumber: mine.reduce((max, v) => Math.max(max, v.versionNumber), 0) + 1,
      generatedBy: writer.name,
      generatedByUserId: writer.userId,
      generatedByRole: writer.role,
      generatedAt: stampNow(),
      tenantId: scope.tenantId,
      programId: scope.programId,
    };
    memoryVersions.push(record);
    return memoryVersionView(scope, record);
  }
  return inProgramTx(scope, async (q) => {
    await lockProgram(q, scope);
    const next = await q('SELECT COALESCE(MAX(version_number), 0) + 1 AS n FROM program_ssp_versions WHERE tenant_id = $1 AND program_id = $2', [scope.tenantId, scope.programId]);
    const created = await q(INSERT_VERSION, [
      scope.tenantId,
      scope.programId,
      Number(next.rows[0].n),
      row.documentType,
      row.fileFormat,
      row.frameworkId,
      row.baseline,
      row.scoping,
      row.controlCount,
      row.contentSha256,
      row.contentLength,
      row.sprsScore,
      row.sprsStatus,
      row.poamLatestDate,
      row.poamOpenCount,
      row.poamUndatedCount,
      JSON.stringify(row.sectionReviews),
      writer.name,
      writer.userId,
      writer.role,
    ]);
    return (await pgVersionByNumber(q, scope, Number(created.rows[0].version_number), false))!;
  });
}

/** Approves a DRAFT version. Throws SspRecordError: version_not_found, version_deleted, version_already_approved. */
export async function approveSspVersion(scope: ProgramScope, versionNumber: number, who: RecordActor): Promise<SspVersion> {
  return changeVersion(scope, versionNumber, 'approved', who);
}

/** Deletes a DRAFT version (the row stays as a tombstone and keeps its number). Throws SspRecordError: version_not_found, version_deleted, version_approved. */
export async function deleteSspVersion(scope: ProgramScope, versionNumber: number, who: RecordActor): Promise<SspVersion> {
  return changeVersion(scope, versionNumber, 'deleted', who);
}

/** The refusal for `action` on a version that is `status`, or null when it is allowed (only a DRAFT can be approved or deleted). */
function refusal(action: 'approved' | 'deleted', status: SspVersion['status']): SspRecordError | null {
  if (status === 'DELETED') return new SspRecordError('version_deleted');
  if (status === 'APPROVED') return new SspRecordError(action === 'approved' ? 'version_already_approved' : 'version_approved');
  return null;
}

async function changeVersion(scope: ProgramScope, versionNumber: number, action: 'approved' | 'deleted', who: RecordActor): Promise<SspVersion> {
  if (!hasScope(scope)) throw new SspRecordError('version_not_found');
  const writer = clean(who);
  if (getDbMode() === 'memory') {
    const record = memoryVersions.find((v) => inScope(scope, v) && v.versionNumber === versionNumber);
    if (!record) throw new SspRecordError('version_not_found');
    const refused = refusal(action, memoryVersionView(scope, record).status);
    if (refused) throw refused;
    memoryAddEvent(scope, { versionId: record.id }, action, writer);
    return memoryVersionView(scope, record);
  }
  return inProgramTx(scope, async (q) => {
    const current = await pgVersionByNumber(q, scope, versionNumber, true);
    if (!current) throw new SspRecordError('version_not_found');
    const refused = refusal(action, current.status);
    if (refused) throw refused;
    await pgAddEvent(q, scope, { versionId: current.id }, action, writer);
    return (await pgVersionByNumber(q, scope, versionNumber, false))!;
  });
}

/** The program's submissions, by submission date then recording time, newest first (at most 500). Empty for a scope without a tenant or program. */
export async function listSprsSubmissions(scope: ProgramScope): Promise<SprsSubmission[]> {
  if (!hasScope(scope)) return [];
  if (getDbMode() === 'memory') {
    return memorySubmissions
      .filter((s) => inScope(scope, s))
      .map((s) => memorySubmissionView(scope, s))
      .sort((a, b) => (a.submittedOn < b.submittedOn ? 1 : a.submittedOn > b.submittedOn ? -1 : a.recordedAt < b.recordedAt ? 1 : a.recordedAt > b.recordedAt ? -1 : 0))
      .slice(0, SSP_RECORD_LIST_LIMIT);
  }
  return inProgramTx(scope, async (q) => {
    const res = await q(`${SUBMISSION_SELECT} ORDER BY s.submitted_on DESC, s.recorded_at DESC, s.id DESC LIMIT ${SSP_RECORD_LIST_LIMIT}`, [scope.tenantId, scope.programId]);
    return res.rows.map(pgSubmission);
  });
}

/**
 * Records a submission. When it names a version, that version must exist and be APPROVED: version_not_found, version_not_approved (a draft or a deleted one).
 * The score is stored as given (the route has validated its range); the server does not recompute it.
 */
export async function createSprsSubmission(scope: ProgramScope, input: CreateSprsSubmissionInput, who: RecordActor): Promise<SprsSubmission> {
  if (!hasScope(scope)) throw new Error('A program is required to record an SPRS submission');
  const writer = clean(who);
  if (getDbMode() === 'memory') {
    if (input.sspVersionNumber !== null) {
      const v = memoryVersions.find((x) => inScope(scope, x) && x.versionNumber === input.sspVersionNumber);
      if (!v) throw new SspRecordError('version_not_found');
      if (memoryVersionView(scope, v).status !== 'APPROVED') throw new SspRecordError('version_not_approved');
    }
    const record: MemorySubmission = {
      id: randomUUID(),
      submittedOn: input.submittedOn,
      score: input.score,
      sspVersionNumber: input.sspVersionNumber,
      note: input.note,
      recordedBy: writer.name,
      recordedByUserId: writer.userId,
      recordedAt: stampNow(),
      tenantId: scope.tenantId,
      programId: scope.programId,
    };
    memorySubmissions.push(record);
    return memorySubmissionView(scope, record);
  }
  try {
    return await inProgramTx(scope, async (q) => {
      if (input.sspVersionNumber !== null) {
        const v = await pgVersionByNumber(q, scope, input.sspVersionNumber, false);
        if (!v) throw new SspRecordError('version_not_found');
        if (v.status !== 'APPROVED') throw new SspRecordError('version_not_approved');
      }
      const created = await q(INSERT_SUBMISSION, [scope.tenantId, scope.programId, input.submittedOn, input.score, input.sspVersionNumber, input.note, writer.name, writer.userId, writer.role]);
      const res = await q(`${SUBMISSION_SELECT} AND s.id = $3::text`, [scope.tenantId, scope.programId, created.rows[0].id]);
      return pgSubmission(res.rows[0]);
    });
  } catch (err) {
    // the version vanished between the check and the insert (a deleted program): the foreign key refuses
    if ((err as { code?: string }).code === '23503') throw new SspRecordError('version_not_found');
    throw err;
  }
}

/** Voids a submission (the row stays, marked). Throws SspRecordError: submission_not_found, submission_voided. */
export async function voidSprsSubmission(scope: ProgramScope, submissionId: string, who: RecordActor): Promise<SprsSubmission> {
  if (!hasScope(scope)) throw new SspRecordError('submission_not_found');
  const writer = clean(who);
  if (getDbMode() === 'memory') {
    const record = memorySubmissions.find((s) => inScope(scope, s) && s.id === submissionId);
    if (!record) throw new SspRecordError('submission_not_found');
    if (memoryEvent(scope, { submissionId: record.id }, 'voided')) throw new SspRecordError('submission_voided');
    memoryAddEvent(scope, { submissionId: record.id }, 'voided', writer);
    return memorySubmissionView(scope, record);
  }
  return inProgramTx(scope, async (q) => {
    const locked = await q('SELECT id FROM program_sprs_submissions WHERE tenant_id = $1 AND program_id = $2 AND id = $3 FOR UPDATE', [scope.tenantId, scope.programId, submissionId]);
    if (locked.rows.length === 0) throw new SspRecordError('submission_not_found');
    const before = await q(`${SUBMISSION_SELECT} AND s.id = $3::text`, [scope.tenantId, scope.programId, submissionId]);
    if (pgSubmission(before.rows[0]).voided) throw new SspRecordError('submission_voided');
    await pgAddEvent(q, scope, { submissionId }, 'voided', writer);
    const after = await q(`${SUBMISSION_SELECT} AND s.id = $3::text`, [scope.tenantId, scope.programId, submissionId]);
    return pgSubmission(after.rows[0]);
  });
}
