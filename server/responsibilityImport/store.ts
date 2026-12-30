import type pg from 'pg';
import type { CrmReviewState, ResponsibilityImport, ResponsibilitySuggestion } from '../../src/types/responsibilityImport';
import { getDbMode, pool, queryWithProgram, type ProgramScope } from '../db';

/**
 * Storage of the provider responsibility matrix imports (#334): the import records and the suggested labels staged from them, per program.
 * Nothing of the file is stored: an import holds ids, the file's SHA-256 and byte length, and counts; a suggestion holds ids and a label. The cells,
 * the file name and the provider's name never reach this file. It writes its own two tables only: accepting a suggestion sets the objective's label
 * through server/controlObjectives.ts (accept.ts does that), never from here.
 *
 * The in-memory emulator (server/db.ts) answers unknown SQL with no rows, so memory mode keeps its own Maps here and fails closed: a scope without a
 * tenant or a program reads nothing and cannot write. The pattern is server/deviceLifecycle.ts.
 */

export interface ImportActor {
  actor: string;
  userId: string | null;
}

export interface NewImport {
  providerVendorId: string | null;
  frameworkId: string;
  csvSha256: string;
  csvBytes: number;
  rowCount: number;
  skippedCount: number;
}

export interface NewSuggestion {
  controlId: string;
  objectiveId: string;
  responsibility: 'SHARED' | 'INHERITED';
  providerVendorId: string | null;
  sourceLine: number;
}

const ACTOR_MAX = 255;
const USER_ID_MAX = 128;
const hasScope = (scope: ProgramScope): boolean => Boolean(scope.tenantId) && Boolean(scope.programId);
const iso = (v: unknown): string => new Date(v as string | number | Date).toISOString();
const clean = (who: ImportActor): ImportActor => ({ actor: who.actor.slice(0, ACTOR_MAX), userId: who.userId ? who.userId.slice(0, USER_ID_MAX) : null });

// ---- memory mode ----

type MemoryImport = ResponsibilityImport & { tenantId: string; programId: string; createdByUserId: string | null };
type MemorySuggestion = ResponsibilitySuggestion & { tenantId: string; programId: string; reviewedByUserId: string | null };

const memoryImports = new Map<string, MemoryImport>(); // by import id, oldest first
const memorySuggestions = new Map<string, MemorySuggestion>(); // by suggestion id, in staging order

const publicImport = ({ tenantId: _t, programId: _p, createdByUserId: _u, ...rest }: MemoryImport): ResponsibilityImport => ({ ...rest });
const publicSuggestion = ({ tenantId: _t, programId: _p, reviewedByUserId: _u, ...rest }: MemorySuggestion): ResponsibilitySuggestion => ({ ...rest });
const inScope = (scope: ProgramScope, row: { tenantId: string; programId: string }): boolean => row.tenantId === scope.tenantId && row.programId === scope.programId;

export function __resetResponsibilityImportsForTests(): void {
  memoryImports.clear();
  memorySuggestions.clear();
}

/** The imports and suggestions of a deleted program go with it (in PostgreSQL the foreign keys cascade). */
export function __deleteProgramResponsibilityImportsForMemory(scope: ProgramScope): void {
  if (!hasScope(scope)) return;
  for (const [id, i] of [...memoryImports.entries()]) if (inScope(scope, i)) memoryImports.delete(id);
  for (const [id, s] of [...memorySuggestions.entries()]) if (inScope(scope, s)) memorySuggestions.delete(id);
}

// ---- PostgreSQL ----

function importFrom(r: pg.QueryResultRow): ResponsibilityImport {
  return {
    id: r.id as string,
    providerVendorId: r.provider_vendor_id ?? null,
    frameworkId: r.framework_id as string,
    csvSha256: String(r.csv_sha256),
    csvBytes: Number(r.csv_bytes),
    rowCount: Number(r.row_count),
    stagedCount: Number(r.staged_count),
    skippedCount: Number(r.skipped_count),
    createdBy: r.created_by as string,
    createdAt: iso(r.created_at),
  };
}

function suggestionFrom(r: pg.QueryResultRow): ResponsibilitySuggestion {
  return {
    id: r.id as string,
    importId: r.import_id as string,
    controlId: r.control_id as string,
    objectiveId: r.objective_id as string,
    responsibility: r.responsibility as ResponsibilitySuggestion['responsibility'],
    providerVendorId: r.provider_vendor_id ?? null,
    sourceLine: Number(r.source_line),
    reviewState: r.review_state as CrmReviewState,
    reviewedBy: r.reviewed_by ?? null,
    reviewedAt: r.reviewed_at ? iso(r.reviewed_at) : null,
  };
}

const INSERT_IMPORT = `
  INSERT INTO program_responsibility_imports (tenant_id, program_id, provider_vendor_id, framework_id, csv_sha256, csv_bytes, row_count, staged_count, skipped_count, created_by, created_by_user_id)
  VALUES ($1::text, $2::text, $3::text, $4::text, $5::text, $6::integer, $7::integer, $8::integer, $9::integer, $10::text, $11::text)
  RETURNING *;
`;

// the rows of one import go in with one statement (up to MAX_CRM_SUGGESTIONS of them), from parallel arrays
const INSERT_SUGGESTIONS = `
  INSERT INTO program_responsibility_suggestions (tenant_id, program_id, import_id, control_id, objective_id, responsibility, provider_vendor_id, source_line)
  SELECT $1::text, $2::text, $3::text, u.control_id, u.objective_id, u.responsibility, $4::text, u.source_line
    FROM unnest($5::text[], $6::text[], $7::text[], $8::integer[]) AS u(control_id, objective_id, responsibility, source_line)
  RETURNING *;
`;

const DECIDE_SUGGESTION = `
  UPDATE program_responsibility_suggestions
     SET review_state = $5::text, reviewed_by = $6::text, reviewed_by_user_id = $7::text, reviewed_at = NOW()
   WHERE tenant_id = $1::text AND program_id = $2::text AND import_id = $3::text AND id = $4::text AND review_state = 'PENDING'
  RETURNING *;
`;

async function pgCreate(scope: ProgramScope, imp: NewImport, suggestions: NewSuggestion[], who: ImportActor): Promise<{ import: ResponsibilityImport; suggestions: ResponsibilitySuggestion[] }> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query('SELECT set_config($1, $2, true)', ['app.current_tenant_id', scope.tenantId]);
    await c.query('SELECT set_config($1, $2, true)', ['app.current_program_id', scope.programId]);
    const created = await c.query(INSERT_IMPORT, [scope.tenantId, scope.programId, imp.providerVendorId, imp.frameworkId, imp.csvSha256, imp.csvBytes, imp.rowCount, suggestions.length, imp.skippedCount, who.actor, who.userId]);
    const row = importFrom(created.rows[0]);
    const staged =
      suggestions.length === 0
        ? { rows: [] as pg.QueryResultRow[] }
        : await c.query(INSERT_SUGGESTIONS, [
            scope.tenantId,
            scope.programId,
            row.id,
            imp.providerVendorId,
            suggestions.map((s) => s.controlId),
            suggestions.map((s) => s.objectiveId),
            suggestions.map((s) => s.responsibility),
            suggestions.map((s) => s.sourceLine),
          ]);
    await c.query('COMMIT');
    return { import: row, suggestions: staged.rows.map(suggestionFrom).sort(bySuggestion) };
  } catch (err) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    c.release();
  }
}

const bySuggestion = (a: ResponsibilitySuggestion, b: ResponsibilitySuggestion): number =>
  a.sourceLine - b.sourceLine || (a.objectiveId < b.objectiveId ? -1 : a.objectiveId > b.objectiveId ? 1 : 0);

// ---- public API ----

/**
 * Stores an import and its suggestions in one transaction (all or nothing). The caller has checked the provider is a vendor of the tenant (a vendor
 * that disappears in between fails the foreign key and nothing is stored). `stagedCount` is the number of suggestions given.
 */
export async function createImport(scope: ProgramScope, imp: NewImport, suggestions: NewSuggestion[], who: ImportActor): Promise<{ import: ResponsibilityImport; suggestions: ResponsibilitySuggestion[] }> {
  if (!hasScope(scope)) throw new Error('A program is required to import a responsibility matrix');
  const writer = clean(who);
  if (getDbMode() !== 'memory') return pgCreate(scope, imp, suggestions, writer);
  const record: MemoryImport = {
    ...imp,
    id: crypto.randomUUID(),
    tenantId: scope.tenantId,
    programId: scope.programId,
    stagedCount: suggestions.length,
    createdBy: writer.actor,
    createdByUserId: writer.userId,
    createdAt: new Date().toISOString(),
  };
  const rows: MemorySuggestion[] = suggestions.map((s) => ({
    ...s,
    id: crypto.randomUUID(),
    importId: record.id,
    tenantId: scope.tenantId,
    programId: scope.programId,
    reviewState: 'PENDING',
    reviewedBy: null,
    reviewedByUserId: null,
    reviewedAt: null,
  }));
  memoryImports.set(record.id, record);
  for (const r of rows) memorySuggestions.set(r.id, r);
  return { import: publicImport(record), suggestions: rows.map(publicSuggestion).sort(bySuggestion) };
}

/** The program's imports, newest first. Empty for a scope without a tenant or program. */
export async function listImports(scope: ProgramScope): Promise<ResponsibilityImport[]> {
  if (!hasScope(scope)) return [];
  if (getDbMode() === 'memory') return [...memoryImports.values()].filter((i) => inScope(scope, i)).reverse().map(publicImport);
  const res = await queryWithProgram(scope, 'SELECT * FROM program_responsibility_imports WHERE tenant_id = $1 AND program_id = $2 ORDER BY created_at DESC, id DESC', [scope.tenantId, scope.programId]);
  return res.rows.filter((r) => r.tenant_id === scope.tenantId && r.program_id === scope.programId).map(importFrom);
}

/** One import of the program, or null (unknown, or another program's id). */
export async function getImport(scope: ProgramScope, id: string): Promise<ResponsibilityImport | null> {
  if (!hasScope(scope)) return null;
  if (getDbMode() === 'memory') {
    const i = memoryImports.get(id);
    return i && inScope(scope, i) ? publicImport(i) : null;
  }
  const res = await queryWithProgram(scope, 'SELECT * FROM program_responsibility_imports WHERE tenant_id = $1 AND program_id = $2 AND id = $3', [scope.tenantId, scope.programId, id]);
  const row = res.rows.find((r) => r.tenant_id === scope.tenantId && r.program_id === scope.programId);
  return row ? importFrom(row) : null;
}

/** The suggestions of an import, in the order of the file (line, then objective id). */
export async function listSuggestions(scope: ProgramScope, importId: string): Promise<ResponsibilitySuggestion[]> {
  if (!hasScope(scope)) return [];
  if (getDbMode() === 'memory') return [...memorySuggestions.values()].filter((s) => inScope(scope, s) && s.importId === importId).map(publicSuggestion).sort(bySuggestion);
  const res = await queryWithProgram(
    scope,
    'SELECT * FROM program_responsibility_suggestions WHERE tenant_id = $1 AND program_id = $2 AND import_id = $3 ORDER BY source_line, objective_id',
    [scope.tenantId, scope.programId, importId]
  );
  return res.rows.filter((r) => r.tenant_id === scope.tenantId && r.program_id === scope.programId).map(suggestionFrom);
}

/** One suggestion of an import of the program, or null. */
export async function getSuggestion(scope: ProgramScope, importId: string, id: string): Promise<ResponsibilitySuggestion | null> {
  if (!hasScope(scope)) return null;
  if (getDbMode() === 'memory') {
    const s = memorySuggestions.get(id);
    return s && inScope(scope, s) && s.importId === importId ? publicSuggestion(s) : null;
  }
  const res = await queryWithProgram(
    scope,
    'SELECT * FROM program_responsibility_suggestions WHERE tenant_id = $1 AND program_id = $2 AND import_id = $3 AND id = $4',
    [scope.tenantId, scope.programId, importId, id]
  );
  const row = res.rows.find((r) => r.tenant_id === scope.tenantId && r.program_id === scope.programId);
  return row ? suggestionFrom(row) : null;
}

/**
 * Records the decision on a PENDING suggestion. Null when it is unknown or was already decided (the update only matches a PENDING row, so two reviewers cannot both decide it).
 * With `client`, PostgreSQL runs the update on the caller's transaction (already under the program's row policy).
 */
export async function setReviewState(scope: ProgramScope, importId: string, id: string, state: 'ACCEPTED' | 'REJECTED', who: ImportActor, client?: pg.PoolClient | null): Promise<ResponsibilitySuggestion | null> {
  if (!hasScope(scope)) return null;
  const writer = clean(who);
  if (getDbMode() === 'memory') {
    const s = memorySuggestions.get(id);
    if (!s || !inScope(scope, s) || s.importId !== importId || s.reviewState !== 'PENDING') return null;
    const next: MemorySuggestion = { ...s, reviewState: state, reviewedBy: writer.actor, reviewedByUserId: writer.userId, reviewedAt: new Date().toISOString() };
    memorySuggestions.set(id, next);
    return publicSuggestion(next);
  }
  const params = [scope.tenantId, scope.programId, importId, id, state, writer.actor, writer.userId];
  const res = client ? await client.query(DECIDE_SUGGESTION, params) : await queryWithProgram(scope, DECIDE_SUGGESTION, params);
  return res.rows[0] ? suggestionFrom(res.rows[0]) : null;
}

/** Removes an import and its suggestions (the foreign key cascades). False when it is unknown. Labels already accepted stay on their objectives. */
export async function deleteImport(scope: ProgramScope, id: string): Promise<boolean> {
  if (!hasScope(scope)) return false;
  if (getDbMode() === 'memory') {
    const i = memoryImports.get(id);
    if (!i || !inScope(scope, i)) return false;
    memoryImports.delete(id);
    for (const [sid, s] of [...memorySuggestions.entries()]) if (s.importId === id) memorySuggestions.delete(sid);
    return true;
  }
  const res = await queryWithProgram(scope, 'DELETE FROM program_responsibility_imports WHERE tenant_id = $1 AND program_id = $2 AND id = $3', [scope.tenantId, scope.programId, id]);
  return (res.rowCount ?? 0) > 0;
}
