import { randomBytes } from 'node:crypto';
import type pg from 'pg';
import {
  MAX_OBJECTIVE_BULK,
  MAX_OBJECTIVE_IMPORT,
  OBJECTIVE_CHANGE_SOURCES,
  type ObjectiveChangeSource,
  type ObjectiveEvent,
  type LoweredControl,
  type ObjectiveImportResult,
  type ObjectiveInput,
  type ObjectiveRecord,
  type ObjectiveResponsibility,
  type ObjectiveStatus,
} from '../src/types/controlObjectives';
import { getDbMode, nextStamp, pool, queryWithProgram, type ProgramScope } from './db';
import { memoryVendorIds } from './inventory/registerStore';
import {
  matchesExpected,
  notesDigest,
  StaleWriteError,
  writeControlAssessment,
  type ControlAssessment,
  type ControlAssessmentPatch,
  type ControlChangeActor,
} from './controlAssessments';
import { CMMC_OBJECTIVE_CATALOG_REV, cmmcNumberOf } from '../src/data/cmmcGuide/guide';
import { checkControlStatusWrite, controlStatusAfterObjectiveWrite, GUARDED_FRAMEWORKS, type ControlStatusRefusal } from '../src/data/cmmcGuide/controlStatusGuard';

/**
 * Read and write access to a program's control_objectives rows (800-171A / 800-53A objectives: status, narrative, evidence links), and
 * the control_objective_events history. Every write records an event (who, what changed, and the SHA-256 and length of the narrative,
 * never its text: it may hold CUI), in the same transaction as the row. A write that changes neither the status, the narrative nor the
 * evidence links writes no row and no event. Used by routes/objectives.ts and by the program clone (server/programs.ts).
 *
 * The in-memory emulator (server/db.ts) answers unknown SQL with no rows, so memory mode keeps its own Maps here and fails closed:
 * a scope without a tenant or a program reads nothing and cannot write.
 */

/** Who made a change, as recorded in the history. The actor comes from the authenticated user, never from a request body. */
export interface ObjectiveActor {
  source: ObjectiveChangeSource;
  actor: string;
  userId: string | null;
}

type NewObjectiveEvent = Omit<ObjectiveEvent, 'id' | 'createdAt'>;

/** The provider of a Shared or Inherited objective is not a vendor of the organization's register. Never carries the vendor id. */
export class ObjectiveVendorError extends Error {
  readonly code = 'vendor_not_found';
  constructor(readonly objectiveId: string) {
    super('The vendor was not found in this organization');
    this.name = 'ObjectiveVendorError';
  }
}

/** One transaction's view of the program's rows: find (locking the row in PostgreSQL), save, record an event. */
interface Tx {
  find(objectiveId: string): Promise<ObjectiveRecord | null>;
  /** Upserts the row and returns it as stored (with its new updatedAt). */
  save(record: ObjectiveRecord): Promise<ObjectiveRecord>;
  /** Inserts only when no row has the id; false when one exists. */
  insertOnly(record: ObjectiveRecord): Promise<boolean>;
  addEvent(event: NewObjectiveEvent): Promise<void>;
  /** The program's CMMC rows written before the current objective catalog (revision NULL), locked in PostgreSQL. */
  legacyRows(): Promise<ObjectiveRecord[]>;
  /** Stamps every such row with the current revision without touching its status, narrative, evidence or updatedAt. */
  stampLegacy(): Promise<void>;
  /** The stored statuses of the given controls' objectives, by objective id. */
  statusesOf(controlIds: readonly string[]): Promise<Record<string, ObjectiveStatus>>;
  /** True when the vendor is in the tenant's vendor register. */
  vendorExists(vendorId: string): Promise<boolean>;
}

/** The catalog revision a write stamps: the current one for a CMMC objective, NULL for any other framework's. */
const revOf = (controlId: string): string | null => (cmmcNumberOf(controlId) ? CMMC_OBJECTIVE_CATALOG_REV : null);

/** Control ids the migration looks at, in PostgreSQL terms (the same shape cmmcNumberOf accepts, without the number check). */
const CMMC_CONTROL_ID_PATTERN = '^[A-Za-z]{2}\\.L[12]-';
const isCmmcControlId = (controlId: string): boolean => new RegExp(CMMC_CONTROL_ID_PATTERN).test(controlId);

const sameSet = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x) => b.includes(x));
const dedupe = (ids: readonly string[]): string[] => [...new Set(ids)];

function buildEvent(scope: ProgramScope, input: ObjectiveInput, before: ObjectiveRecord | null, after: ObjectiveRecord, who: ObjectiveActor): NewObjectiveEvent {
  if (!(OBJECTIVE_CHANGE_SOURCES as readonly string[]).includes(who.source)) throw new Error(`Invalid objective change source: ${who.source}`);
  const oldDigest = before ? notesDigest(before.narrative) : null;
  const newDigest = notesDigest(after.narrative);
  return {
    tenantId: scope.tenantId,
    programId: scope.programId,
    controlId: input.controlId,
    objectiveId: input.objectiveId,
    source: who.source,
    actor: who.actor.slice(0, 255),
    actorUserId: who.userId === null ? null : who.userId.slice(0, 128),
    oldStatus: before ? before.status : null,
    newStatus: after.status,
    narrativeChanged: !oldDigest || oldDigest.sha256 !== newDigest.sha256,
    oldNarrativeSha256: oldDigest ? oldDigest.sha256 : null,
    newNarrativeSha256: newDigest.sha256,
    oldNarrativeLength: oldDigest ? oldDigest.length : null,
    newNarrativeLength: newDigest.length,
    evidenceChanged: before ? !sameSet(before.linkedEvidenceIds, after.linkedEvidenceIds) : after.linkedEvidenceIds.length > 0,
    oldResponsibility: before?.responsibility ?? null,
    newResponsibility: after.responsibility,
    providerChanged: (before?.providerVendorId ?? null) !== after.providerVendorId,
  };
}

/** The record a write produces: a field the input leaves out keeps the stored value (a new row gets the defaults). */
function merge(input: ObjectiveInput, before: ObjectiveRecord | null, who: ObjectiveActor): ObjectiveRecord {
  const responsibility: ObjectiveResponsibility = input.responsibility ?? before?.responsibility ?? 'OWN';
  // the provider only exists for Shared / Inherited: null clears it, a value sets it, a field left out keeps the stored one
  const providerVendorId = responsibility === 'OWN' ? null : input.providerVendorId !== undefined ? input.providerVendorId : before?.providerVendorId ?? null;
  return {
    objectiveId: input.objectiveId,
    controlId: input.controlId,
    status: input.status ?? before?.status ?? 'NOT_STARTED',
    narrative: input.narrative ?? before?.narrative ?? '',
    linkedEvidenceIds: input.linkedEvidenceIds !== undefined ? dedupe(input.linkedEvidenceIds) : before?.linkedEvidenceIds ?? [],
    responsibility,
    providerVendorId,
    updatedBy: who.actor.slice(0, 255),
    updatedAt: null,
  };
}

function unchanged(before: ObjectiveRecord, after: ObjectiveRecord): boolean {
  return (
    before.status === after.status &&
    notesDigest(before.narrative).sha256 === notesDigest(after.narrative).sha256 &&
    sameSet(before.linkedEvidenceIds, after.linkedEvidenceIds) &&
    before.responsibility === after.responsibility &&
    before.providerVendorId === after.providerVendorId
  );
}

/** Throws ObjectiveVendorError when the merged provider is a new one that is not in the tenant's vendor register. */
async function ensureProviderKnown(tx: Tx, before: ObjectiveRecord | null, after: ObjectiveRecord): Promise<void> {
  if (after.providerVendorId === null || after.providerVendorId === (before?.providerVendorId ?? null)) return;
  if (!(await tx.vendorExists(after.providerVendorId))) throw new ObjectiveVendorError(after.objectiveId);
}

/** `expected` is the updatedAt the client loaded (null: no row yet); undefined skips the check. A write that changes nothing passes without one. */
async function applyWrite(
  tx: Tx,
  scope: ProgramScope,
  input: ObjectiveInput,
  who: ObjectiveActor,
  expected?: string | null
): Promise<{ record: ObjectiveRecord; changed: boolean; statusChanged: boolean }> {
  const before = await tx.find(input.objectiveId);
  const after = merge(input, before, who);
  if (before && unchanged(before, after)) return { record: before, changed: false, statusChanged: false };
  if (expected !== undefined && !matchesExpected(before ? before.updatedAt : null, expected)) {
    throw new StaleWriteError({ updatedAt: before?.updatedAt ?? null, updatedBy: before?.updatedBy || null });
  }
  await ensureProviderKnown(tx, before, after);
  const stored = await tx.save(after);
  await tx.addEvent(buildEvent(scope, input, before, after, who));
  return { record: stored, changed: true, statusChanged: statusDiffers(before, after) };
}

/** True when the write moves the objective's status (a row that does not exist yet counts as Not started). */
const statusDiffers = (before: ObjectiveRecord | null, after: ObjectiveRecord): boolean => (before?.status ?? 'NOT_STARTED') !== after.status;

async function applyImport(
  tx: Tx,
  scope: ProgramScope,
  input: ObjectiveInput,
  who: ObjectiveActor
): Promise<{ result: ObjectiveImportResult; statusChanged: boolean }> {
  const before = await tx.find(input.objectiveId);
  const incoming = merge(input, null, who);
  if (before) return { result: unchanged(before, incoming) ? 'unchanged' : 'conflict', statusChanged: false };
  await ensureProviderKnown(tx, null, incoming);
  if (!(await tx.insertOnly(incoming))) return { result: 'conflict', statusChanged: false }; // a concurrent writer got there first: nothing is overwritten
  await tx.addEvent(buildEvent(scope, input, null, incoming, who));
  return { result: 'created', statusChanged: statusDiffers(null, incoming) };
}

/**
 * Lowers each of `controlIds` that is recorded as Met in a CMMC program to what its objectives now roll up to (#307), as a control history
 * event 'objective-rollup' under the signed-in user. Downward only. Notes and role are left as they are. It reads the objective statuses as
 * this transaction sees them and must be the LAST step of the transaction: in memory mode a control write is not rolled back with the objectives.
 */
async function lowerMetControls(
  tx: Tx,
  client: pg.PoolClient | null,
  scope: ProgramScope,
  framework: string | undefined,
  controlIds: readonly string[],
  who: ObjectiveActor
): Promise<LoweredControl[]> {
  if (!framework || !GUARDED_FRAMEWORKS.includes(framework) || !controlIds.length) return [];
  const ids = dedupe(controlIds).sort(); // control rows are locked in the same order as the VM snapshot locks them
  const statuses = await tx.statusesOf(ids);
  const by: ControlChangeActor = { source: 'objective-rollup', actor: who.actor, userId: who.userId };
  const lowered: LoweredControl[] = [];
  for (const controlId of ids) {
    const row = await writeControlAssessment(
      scope,
      controlId,
      (current) => {
        if (!current || current.status !== 'MET') return null;
        const to = controlStatusAfterObjectiveWrite(controlId, 'MET', statuses, framework);
        return to === 'MET' ? null : { status: to, notes: null, role: null, updatedBy: who.actor.slice(0, 255) };
      },
      by,
      client
    );
    if (row) {
      lowered.push({
        controlId,
        status: row.status,
        updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
        updatedBy: row.updated_by ?? '',
      });
    }
  }
  return lowered;
}

function toRecord(row: pg.QueryResultRow): ObjectiveRecord {
  return {
    objectiveId: String(row.objective_id),
    controlId: String(row.control_id),
    status: row.status as ObjectiveStatus,
    narrative: row.narrative ?? '',
    linkedEvidenceIds: Array.isArray(row.linked_evidence_ids) ? row.linked_evidence_ids.map(String) : [],
    responsibility: (row.responsibility ?? 'OWN') as ObjectiveResponsibility,
    providerVendorId: row.provider_vendor_id ?? null,
    updatedBy: row.updated_by ?? '',
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
  };
}

function toEvent(row: pg.QueryResultRow): ObjectiveEvent {
  const length = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    programId: String(row.program_id),
    controlId: String(row.control_id),
    objectiveId: String(row.objective_id),
    source: row.source,
    actor: String(row.actor),
    actorUserId: row.actor_user_id ?? null,
    oldStatus: row.old_status ?? null,
    newStatus: String(row.new_status),
    narrativeChanged: Boolean(row.narrative_changed),
    oldNarrativeSha256: row.old_narrative_sha256 ?? null,
    newNarrativeSha256: String(row.new_narrative_sha256),
    oldNarrativeLength: length(row.old_narrative_length),
    newNarrativeLength: Number(row.new_narrative_length),
    evidenceChanged: Boolean(row.evidence_changed),
    oldResponsibility: row.old_responsibility ?? null,
    newResponsibility: row.new_responsibility ?? null,
    providerChanged: Boolean(row.provider_changed),
    createdAt: new Date(row.created_at).toISOString(),
  };
}

// ---- memory mode ----

/** A memory row also carries the catalog revision it was written against; it never leaves this file (copyRecord strips it). */
type MemoryRow = ObjectiveRecord & { catalogRev: string | null };
const memoryRows = new Map<string, Map<string, MemoryRow>>(); // by `${tenant}__${program}`, then objective id
const memoryEvents = new Map<string, ObjectiveEvent[]>(); // by `${tenant}__${program}`, oldest first
const scopeKey = (scope: ProgramScope): string => `${scope.tenantId}__${scope.programId}`;
const hasScope = (scope: ProgramScope): boolean => Boolean(scope.tenantId) && Boolean(scope.programId);
let memoryQueue: Promise<unknown> = Promise.resolve();

export function __resetControlObjectivesForTests(): void {
  memoryRows.clear();
  memoryEvents.clear();
}

/** The answers of a deleted program go with it (in PostgreSQL the foreign key cascades); the history events stay. */
export function __deleteProgramObjectivesForMemory(scope: ProgramScope): void {
  if (hasScope(scope)) memoryRows.delete(scopeKey(scope));
}

const copyRecord = (r: ObjectiveRecord): ObjectiveRecord => ({
  objectiveId: r.objectiveId,
  controlId: r.controlId,
  status: r.status,
  narrative: r.narrative,
  linkedEvidenceIds: [...r.linkedEvidenceIds],
  responsibility: r.responsibility,
  providerVendorId: r.providerVendorId,
  updatedBy: r.updatedBy,
  updatedAt: r.updatedAt,
});

/** Memory mode has no foreign key: a provider that has left the vendor register reads as none (PostgreSQL sets the column to NULL). */
const withLiveProvider = (tenantId: string, r: ObjectiveRecord): ObjectiveRecord =>
  r.providerVendorId !== null && !memoryVendorIds(tenantId).has(r.providerVendorId) ? { ...r, providerVendorId: null } : r;
const copyRow = (r: MemoryRow): MemoryRow => ({ ...copyRecord(r), catalogRev: r.catalogRev });

/** Test hook: stores rows as an older version would have (no catalog revision). */
export function __seedLegacyObjectivesForTests(scope: ProgramScope, records: ObjectiveRecord[]): void {
  if (!hasScope(scope)) return;
  const rows = memoryRows.get(scopeKey(scope)) ?? new Map<string, MemoryRow>();
  for (const r of records) rows.set(r.objectiveId, { ...copyRecord(r), updatedAt: r.updatedAt ?? nextStamp(rows.get(r.objectiveId)?.updatedAt), catalogRev: null });
  memoryRows.set(scopeKey(scope), rows);
}

/** Test hook: the catalog revision stored with a row (undefined: no such row; null: a legacy row). */
export function __objectiveCatalogRevForTests(scope: ProgramScope, objectiveId: string): string | null | undefined {
  return memoryRows.get(scopeKey(scope))?.get(objectiveId)?.catalogRev;
}

/** Runs `fn` on a staged copy of the program's rows that replaces the stored ones only when it finishes (all or nothing), one at a time. */
function memoryTransaction<T>(scope: ProgramScope, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const run = async (): Promise<T> => {
    if (!hasScope(scope)) throw new Error('A program is required to write objectives');
    const key = scopeKey(scope);
    const rows = new Map<string, MemoryRow>();
    for (const [id, r] of memoryRows.get(key) ?? []) rows.set(id, copyRow(r));
    const added: ObjectiveEvent[] = [];
    const tx: Tx = {
      find: async (id) => {
        const r = rows.get(id);
        return r ? withLiveProvider(scope.tenantId, copyRecord(r)) : null;
      },
      save: async (record) => {
        const stored: MemoryRow = { ...copyRecord(record), updatedAt: nextStamp(rows.get(record.objectiveId)?.updatedAt), catalogRev: revOf(record.controlId) };
        rows.set(record.objectiveId, stored);
        return copyRecord(stored);
      },
      insertOnly: async (record) => {
        if (rows.has(record.objectiveId)) return false;
        rows.set(record.objectiveId, { ...copyRecord(record), updatedAt: nextStamp(), catalogRev: revOf(record.controlId) });
        return true;
      },
      addEvent: async (event) => {
        added.push({ ...event, id: `coe_${Date.now()}_${randomBytes(4).toString('hex')}`, createdAt: new Date().toISOString() });
      },
      legacyRows: async () => [...rows.values()].filter((r) => r.catalogRev === null && isCmmcControlId(r.controlId)).map(copyRecord),
      stampLegacy: async () => {
        for (const r of rows.values()) if (r.catalogRev === null && isCmmcControlId(r.controlId)) r.catalogRev = CMMC_OBJECTIVE_CATALOG_REV;
      },
      statusesOf: async (controlIds) => {
        const out: Record<string, ObjectiveStatus> = {};
        for (const r of rows.values()) if (controlIds.includes(r.controlId)) out[r.objectiveId] = r.status;
        return out;
      },
      vendorExists: async (vendorId) => memoryVendorIds(scope.tenantId).has(vendorId),
    };
    const result = await fn(tx);
    memoryRows.set(key, rows);
    memoryEvents.set(key, [...(memoryEvents.get(key) ?? []), ...added]);
    return result;
  };
  const next = memoryQueue.then(run, run);
  memoryQueue = next.catch(() => undefined);
  return next;
}

// ---- PostgreSQL ----

/** Serializes a program's objective writes and Met decisions until the transaction ends. Always taken first. */
export const lockProgramAnswers = (c: pg.PoolClient, scope: ProgramScope): Promise<pg.QueryResult> =>
  c.query('SELECT pg_advisory_xact_lock(hashtext($1::text), hashtext($2::text))', [`control_answers:${scope.tenantId}`, scope.programId]);

const SELECT_ONE = 'SELECT * FROM control_objectives WHERE tenant_id = $1 AND program_id = $2 AND objective_id = $3 FOR UPDATE';

const UPSERT = `
  INSERT INTO control_objectives (tenant_id, program_id, control_id, objective_id, status, narrative, linked_evidence_ids, updated_by, objective_catalog_rev, responsibility, provider_vendor_id)
  VALUES ($1, $2, $3, $4, $5, $6, $7::text[], $8, $9, $10, $11)
  ON CONFLICT (tenant_id, program_id, objective_id)
  DO UPDATE SET
    control_id = EXCLUDED.control_id,
    status = EXCLUDED.status,
    narrative = EXCLUDED.narrative,
    linked_evidence_ids = EXCLUDED.linked_evidence_ids,
    responsibility = EXCLUDED.responsibility,
    provider_vendor_id = EXCLUDED.provider_vendor_id,
    updated_by = EXCLUDED.updated_by,
    objective_catalog_rev = EXCLUDED.objective_catalog_rev,
    updated_at = GREATEST(NOW(), control_objectives.updated_at + interval '1 millisecond')
  RETURNING *;
`;

const INSERT_ONLY = `
  INSERT INTO control_objectives (tenant_id, program_id, control_id, objective_id, status, narrative, linked_evidence_ids, updated_by, objective_catalog_rev, responsibility, provider_vendor_id)
  VALUES ($1, $2, $3, $4, $5, $6, $7::text[], $8, $9, $10, $11)
  ON CONFLICT (tenant_id, program_id, objective_id) DO NOTHING
  RETURNING id;
`;

const INSERT_EVENT = `
  INSERT INTO control_objective_events (
    tenant_id, program_id, control_id, objective_id, source, actor, actor_user_id, old_status, new_status,
    narrative_changed, old_narrative_sha256, new_narrative_sha256, old_narrative_length, new_narrative_length, evidence_changed,
    old_responsibility, new_responsibility, provider_changed
  ) VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18
  );
`;

const SELECT_LEGACY = `SELECT * FROM control_objectives WHERE tenant_id = $1 AND program_id = $2 AND objective_catalog_rev IS NULL AND control_id ~ '${CMMC_CONTROL_ID_PATTERN}' ORDER BY objective_id FOR UPDATE`;

const STAMP_LEGACY = `UPDATE control_objectives SET objective_catalog_rev = $3 WHERE tenant_id = $1 AND program_id = $2 AND objective_catalog_rev IS NULL AND control_id ~ '${CMMC_CONTROL_ID_PATTERN}'`;

const SELECT_STATUSES = 'SELECT objective_id, status FROM control_objectives WHERE tenant_id = $1 AND program_id = $2 AND control_id = ANY($3::text[])';

const SELECT_VENDOR = 'SELECT 1 FROM inventory_vendors WHERE tenant_id = $1 AND id = $2';

/** A foreign-key violation on the provider column as the vendor error (a vendor deleted since the check); null for any other error. */
const providerViolation = (err: unknown, objectiveId: string): ObjectiveVendorError | null =>
  (err as { code?: string })?.code === '23503' && (err as { constraint?: string })?.constraint === 'fk_control_objectives_provider' ? new ObjectiveVendorError(objectiveId) : null;

async function pgTransaction<T>(scope: ProgramScope, fn: (tx: Tx, client: pg.PoolClient) => Promise<T>): Promise<T> {
  if (!hasScope(scope)) throw new Error('A program is required to write objectives');
  const c = await pool.connect();
  const values = (r: ObjectiveRecord): (string | string[] | null)[] => [
    scope.tenantId, scope.programId, r.controlId, r.objectiveId, r.status, r.narrative, r.linkedEvidenceIds, r.updatedBy, revOf(r.controlId),
    r.responsibility, r.providerVendorId,
  ];
  const tx: Tx = {
    find: async (id) => {
      const res = await c.query(SELECT_ONE, [scope.tenantId, scope.programId, id]);
      return res.rows[0] ? toRecord(res.rows[0]) : null;
    },
    save: async (record) => {
      try {
        const res = await c.query(UPSERT, values(record));
        if (!res.rows.length) throw new Error(`Objective ${record.objectiveId} could not be written`);
        return toRecord(res.rows[0]);
      } catch (err) {
        throw providerViolation(err, record.objectiveId) ?? err;
      }
    },
    insertOnly: async (record) => {
      try {
        return (await c.query(INSERT_ONLY, values(record))).rows.length > 0;
      } catch (err) {
        throw providerViolation(err, record.objectiveId) ?? err;
      }
    },
    addEvent: async (e) => {
      await c.query(INSERT_EVENT, [
        e.tenantId, e.programId, e.controlId, e.objectiveId, e.source, e.actor, e.actorUserId, e.oldStatus, e.newStatus,
        e.narrativeChanged, e.oldNarrativeSha256, e.newNarrativeSha256, e.oldNarrativeLength, e.newNarrativeLength, e.evidenceChanged,
        e.oldResponsibility, e.newResponsibility, e.providerChanged,
      ]);
    },
    legacyRows: async () => (await c.query(SELECT_LEGACY, [scope.tenantId, scope.programId])).rows.filter((r) => r.tenant_id === scope.tenantId && r.program_id === scope.programId).map(toRecord),
    stampLegacy: async () => {
      await c.query(STAMP_LEGACY, [scope.tenantId, scope.programId, CMMC_OBJECTIVE_CATALOG_REV]);
    },
    statusesOf: async (controlIds) => {
      const out: Record<string, ObjectiveStatus> = {};
      if (!controlIds.length) return out;
      for (const r of (await c.query(SELECT_STATUSES, [scope.tenantId, scope.programId, [...controlIds]])).rows) out[String(r.objective_id)] = r.status as ObjectiveStatus;
      return out;
    },
    vendorExists: async (vendorId) => (await c.query(SELECT_VENDOR, [scope.tenantId, vendorId])).rows.length > 0,
  };
  try {
    await c.query('BEGIN');
    await c.query('SELECT set_config($1, $2, true)', ['app.current_tenant_id', scope.tenantId]);
    await c.query('SELECT set_config($1, $2, true)', ['app.current_program_id', scope.programId]);
    await lockProgramAnswers(c, scope);
    const result = await fn(tx, c);
    await c.query('COMMIT');
    return result;
  } catch (err) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    c.release();
  }
}

/** `fn` also gets the PostgreSQL connection of the transaction, for writes that must commit with it (null in memory mode). */
const transaction = <T>(scope: ProgramScope, fn: (tx: Tx, client: pg.PoolClient | null) => Promise<T>): Promise<T> =>
  getDbMode() === 'memory' ? memoryTransaction(scope, (tx) => fn(tx, null)) : pgTransaction(scope, fn);

// ---- catalog update (used by objectiveCatalogMigration.ts) ----

/** What the migration may do with the program's legacy rows, inside one transaction (all or nothing). */
export interface CatalogMigrationTx {
  /** The CMMC rows still on no catalog revision. In PostgreSQL they are locked: a concurrent migration waits, then finds none. */
  legacyRows(): Promise<ObjectiveRecord[]>;
  /** Sets the row's status (stamping the current revision), bumps updatedAt and records a 'catalog-update' event. Narrative and evidence are untouched. */
  setStatus(record: ObjectiveRecord, status: ObjectiveStatus, who: ObjectiveActor): Promise<void>;
  /** Stamps every remaining legacy row with the current revision (no updatedAt bump, so no false stale-write conflicts). */
  stampLegacy(): Promise<void>;
  statusesOf(controlIds: readonly string[]): Promise<Record<string, ObjectiveStatus>>;
  /** The PostgreSQL connection of the transaction, for writes that must commit with it (null in memory mode). */
  client: pg.PoolClient | null;
}

/** True when the program holds a CMMC row written before the current objective catalog. A plain read: no lock, no transaction. */
export async function hasLegacyObjectives(scope: ProgramScope): Promise<boolean> {
  if (!hasScope(scope)) return false;
  if (getDbMode() === 'memory') {
    return [...(memoryRows.get(scopeKey(scope))?.values() ?? [])].some((r) => r.catalogRev === null && isCmmcControlId(r.controlId));
  }
  const res = await queryWithProgram(
    scope,
    `SELECT 1 AS n FROM control_objectives WHERE tenant_id = $1 AND program_id = $2 AND objective_catalog_rev IS NULL AND control_id ~ '${CMMC_CONTROL_ID_PATTERN}' LIMIT 1`,
    [scope.tenantId, scope.programId]
  );
  return res.rows.length > 0;
}

/** Runs `fn` in one transaction over the program's legacy rows. Errors propagate (the transaction rolls back): the caller decides what to do. */
export function runCatalogMigration<T>(scope: ProgramScope, fn: (m: CatalogMigrationTx) => Promise<T>): Promise<T> {
  const run = (tx: Tx, client: pg.PoolClient | null): Promise<T> =>
    fn({
      legacyRows: () => tx.legacyRows(),
      stampLegacy: () => tx.stampLegacy(),
      statusesOf: (ids) => tx.statusesOf(ids),
      client,
      setStatus: async (before, status, who) => {
        const after: ObjectiveRecord = { ...before, status, updatedBy: who.actor.slice(0, 255), updatedAt: null };
        await tx.save(after);
        await tx.addEvent(buildEvent(scope, { objectiveId: before.objectiveId, controlId: before.controlId }, before, after, who));
      },
    });
  return getDbMode() === 'memory' ? memoryTransaction(scope, (tx) => run(tx, null)) : pgTransaction(scope, run);
}

// ---- public API ----

/** The program's objectives (all of them, or one control's), ordered by objective id. */
export async function readObjectives(scope: ProgramScope, controlId?: string): Promise<ObjectiveRecord[]> {
  if (!hasScope(scope)) return [];
  let records: ObjectiveRecord[];
  if (getDbMode() === 'memory') {
    records = [...(memoryRows.get(scopeKey(scope))?.values() ?? [])].map((r) => withLiveProvider(scope.tenantId, copyRecord(r)));
  } else {
    const res = await queryWithProgram(scope, 'SELECT * FROM control_objectives WHERE tenant_id = $1 AND program_id = $2', [scope.tenantId, scope.programId]);
    records = res.rows.filter((r) => r.tenant_id === scope.tenantId && r.program_id === scope.programId).map(toRecord);
  }
  return records.filter((r) => controlId === undefined || r.controlId === controlId).sort((a, b) => (a.objectiveId < b.objectiveId ? -1 : a.objectiveId > b.objectiveId ? 1 : 0));
}

/**
 * Writes one objective and records the change, atomically. A field left out keeps the stored value; an empty narrative clears it. `changed` is false (and nothing is written) when nothing differs.
 * In a CMMC program (`opts.framework`), a status change that leaves a Met control's objectives short of Met lowers the control in the same transaction (`controls`, see lowerMetControls).
 */
export async function writeObjective(
  scope: ProgramScope,
  item: ObjectiveInput,
  who: ObjectiveActor,
  opts: { expectedUpdatedAt?: string | null; framework?: string } = {}
): Promise<{ record: ObjectiveRecord; changed: boolean; controls: LoweredControl[] }> {
  return transaction(scope, async (tx, client) => {
    const { record, changed, statusChanged } = await applyWrite(tx, scope, item, who, opts.expectedUpdatedAt);
    const controls = await lowerMetControls(tx, client, scope, opts.framework, statusChanged ? [item.controlId] : [], who);
    return { record, changed, controls };
  });
}

/** A control was to be written as Met while its stored objectives do not roll up to Met. Carries counts and a status only. */
export class ObjectivesNotMetError extends Error {
  constructor(readonly decision: ControlStatusRefusal) {
    super('objectives not met');
    this.name = 'ObjectivesNotMetError';
  }
}

/**
 * Writes a CMMC control as Met (`compose` as in writeControlAssessment), checking its objectives and writing the control in one transaction, so
 * no objective write can land between the two. Throws ObjectivesNotMetError, and writes nothing, when they do not roll up to Met.
 */
export function writeMetControl(
  scope: ProgramScope,
  controlId: string,
  framework: string,
  compose: (current: ControlAssessment | null) => ControlAssessmentPatch | null,
  who: ControlChangeActor
): Promise<pg.QueryResultRow | null> {
  return transaction(scope, async (tx, client) => {
    const decision = checkControlStatusWrite(controlId, 'MET', await tx.statusesOf([controlId]), framework);
    if (!decision.allowed) throw new ObjectivesNotMetError(decision);
    return writeControlAssessment(scope, controlId, compose, who, client);
  });
}

/** Writes up to MAX_OBJECTIVE_BULK objectives in one transaction: all of them, or none when any fails. Returns how many changed, and the Met controls it lowered. */
export async function writeObjectivesBulk(
  scope: ProgramScope,
  items: ObjectiveInput[],
  who: ObjectiveActor,
  framework?: string
): Promise<{ total: number; changed: number; controls: LoweredControl[] }> {
  if (items.length > MAX_OBJECTIVE_BULK) throw new Error(`At most ${MAX_OBJECTIVE_BULK} objectives per request`);
  return transaction(scope, async (tx, client) => {
    let changed = 0;
    const touched: string[] = [];
    for (const item of items) {
      const r = await applyWrite(tx, scope, item, who);
      if (r.changed) changed++;
      if (r.statusChanged) touched.push(item.controlId);
    }
    const controls = await lowerMetControls(tx, client, scope, framework, touched, who);
    return { total: items.length, changed, controls };
  });
}

/**
 * Imports objectives that were kept in the browser, insert-only (history source 'browser-import'): an id with no row is created, an id whose
 * row has the same status, narrative and evidence is 'unchanged', and an id whose row differs is a 'conflict' and writes nothing (the server's copy wins).
 */
export async function importObjectives(
  scope: ProgramScope,
  items: ObjectiveInput[],
  who: ObjectiveActor,
  framework?: string
): Promise<{ results: { objectiveId: string; result: ObjectiveImportResult }[]; controls: LoweredControl[] }> {
  if (items.length > MAX_OBJECTIVE_IMPORT) throw new Error(`At most ${MAX_OBJECTIVE_IMPORT} objectives per import`);
  const by: ObjectiveActor = { ...who, source: 'browser-import' };
  return transaction(scope, async (tx, client) => {
    const results: { objectiveId: string; result: ObjectiveImportResult }[] = [];
    const touched: string[] = [];
    for (const item of items) {
      const r = await applyImport(tx, scope, item, by);
      results.push({ objectiveId: item.objectiveId, result: r.result });
      if (r.statusChanged) touched.push(item.controlId);
    }
    // the control's change is the signed-in user's own (source 'objective-rollup'), not the import marker's
    const controls = await lowerMetControls(tx, client, scope, framework, touched, who);
    return { results, controls };
  });
}

/** An objective's history in the program, newest first. Carries the SHA-256 and length of the narrative, never its text. */
export async function listObjectiveEvents(scope: ProgramScope, objectiveId: string, limit: number): Promise<ObjectiveEvent[]> {
  if (!hasScope(scope)) return [];
  if (getDbMode() === 'memory') {
    return (memoryEvents.get(scopeKey(scope)) ?? []).filter((e) => e.objectiveId === objectiveId).reverse().slice(0, limit);
  }
  const res = await queryWithProgram(
    scope,
    'SELECT * FROM control_objective_events WHERE tenant_id = $1 AND program_id = $2 AND objective_id = $3 ORDER BY created_at DESC, id DESC LIMIT $4',
    [scope.tenantId, scope.programId, objectiveId, limit]
  );
  return res.rows.filter((r) => r.tenant_id === scope.tenantId && r.program_id === scope.programId).map(toEvent);
}

/** A catalog-update event with its place in the scope's history (memory mode only: PostgreSQL events are ordered by created_at, so `seq` is null there). */
export type CatalogUpdateObjectiveEvent = ObjectiveEvent & { seq: number | null };

/** The last event a person ('human') recorded on an objective: when, and (memory mode only) at which position of the scope's history. */
export interface HumanEventMark {
  at: string;
  seq: number | null;
}

/**
 * The program's 'catalog-update' events written under `actor` (one guide revision), oldest first, at most `limit`. Ids, statuses and times matter to the
 * caller; the rows still carry the narrative hashes like any event, so they must not be sent on as they are.
 */
export async function listCatalogUpdateObjectiveEvents(scope: ProgramScope, actor: string, limit: number): Promise<CatalogUpdateObjectiveEvent[]> {
  if (!hasScope(scope)) return [];
  if (getDbMode() === 'memory') {
    const out: CatalogUpdateObjectiveEvent[] = [];
    (memoryEvents.get(scopeKey(scope)) ?? []).forEach((e, seq) => {
      if (e.source === 'catalog-update' && e.actor === actor) out.push({ ...e, seq });
    });
    return out.slice(0, limit);
  }
  const res = await queryWithProgram(
    scope,
    `SELECT * FROM control_objective_events WHERE tenant_id = $1 AND program_id = $2 AND source = 'catalog-update' AND actor = $3 ORDER BY created_at, id LIMIT $4`,
    [scope.tenantId, scope.programId, actor, limit]
  );
  return res.rows.filter((r) => r.tenant_id === scope.tenantId && r.program_id === scope.programId).map((r) => ({ ...toEvent(r), seq: null }));
}

/** For each of `objectiveIds`, the last 'human' event in the program (an objective nobody changed has no entry). Memory mode compares positions, not timestamps. */
export async function latestHumanEventAt(scope: ProgramScope, objectiveIds: readonly string[]): Promise<Map<string, HumanEventMark>> {
  const out = new Map<string, HumanEventMark>();
  if (!hasScope(scope) || !objectiveIds.length) return out;
  if (getDbMode() === 'memory') {
    const wanted = new Set(objectiveIds);
    (memoryEvents.get(scopeKey(scope)) ?? []).forEach((e, seq) => {
      if (e.source === 'human' && wanted.has(e.objectiveId)) out.set(e.objectiveId, { at: e.createdAt, seq });
    });
    return out;
  }
  const res = await queryWithProgram(
    scope,
    `SELECT tenant_id, program_id, objective_id, max(created_at) AS last_at FROM control_objective_events WHERE tenant_id = $1 AND program_id = $2 AND source = 'human' AND objective_id = ANY($3::text[]) GROUP BY tenant_id, program_id, objective_id`,
    [scope.tenantId, scope.programId, [...objectiveIds]]
  );
  for (const r of res.rows) {
    if (r.tenant_id === scope.tenantId && r.program_id === scope.programId) out.set(String(r.objective_id), { at: new Date(r.last_at).toISOString(), seq: null });
  }
  return out;
}

/**
 * Retention sweep, memory mode: drops the objective events created before `cutoff` (all scopes, or only the tenants in `onlyTenantIds`).
 * Returns how many events went (or would go, with `dryRun`) and how many scopes held some.
 */
export function pruneMemoryObjectiveEvents(cutoff: Date, opts: { dryRun?: boolean; onlyTenantIds?: readonly string[] } = {}): { deleted: number; scopes: number } {
  let deleted = 0;
  let scopes = 0;
  const limit = cutoff.getTime();
  for (const [key, list] of [...memoryEvents]) {
    if (opts.onlyTenantIds && !opts.onlyTenantIds.includes(list[0]?.tenantId ?? key.split('__')[0])) continue;
    const keep = list.filter((e) => !(Date.parse(e.createdAt) < limit));
    const gone = list.length - keep.length;
    if (!gone) continue;
    deleted += gone;
    scopes++;
    if (!opts.dryRun) memoryEvents.set(key, keep);
  }
  return { deleted, scopes };
}

/** Retention sweep, PostgreSQL: deletes (or with `dryRun` counts) a scope's objective events created before `cutoff`, `batchSize` rows per transaction. */
export async function pruneObjectiveEventsInScope(scope: ProgramScope, cutoff: Date, batchSize: number, dryRun: boolean): Promise<number> {
  if (dryRun) {
    const res = await queryWithProgram(
      scope,
      'SELECT count(*)::int AS n FROM control_objective_events WHERE tenant_id = $1 AND program_id = $2 AND created_at < $3',
      [scope.tenantId, scope.programId, cutoff.toISOString()]
    );
    return Number(res.rows[0]?.n ?? 0);
  }
  let total = 0;
  for (;;) {
    const res = await queryWithProgram(
      scope,
      'DELETE FROM control_objective_events WHERE ctid IN (SELECT ctid FROM control_objective_events WHERE tenant_id = $1 AND program_id = $2 AND created_at < $3 LIMIT $4)',
      [scope.tenantId, scope.programId, cutoff.toISOString(), batchSize]
    );
    const n = res.rowCount ?? 0;
    total += n;
    if (n < batchSize) return total;
  }
}

/**
 * Seeds `toScope` from `fromScope` for a program clone of the same framework: each objective with a narrative (or a Shared / Inherited label) is copied with the status
 * reset to NOT_STARTED and no evidence links, and records one history event (source 'clone') from `who`. `include` limits the copy to
 * some controls (the target's baseline). Returns how many were copied.
 */
export async function cloneObjectives(fromScope: ProgramScope, toScope: ProgramScope, who: ObjectiveActor, include?: (controlId: string) => boolean): Promise<number> {
  if (fromScope.tenantId !== toScope.tenantId) throw new Error('Objectives can only be cloned within one tenant');
  const rows = (await readObjectives(fromScope)).filter((r) => (r.narrative !== '' || r.responsibility !== 'OWN') && (!include || include(r.controlId)));
  if (!rows.length) return 0;
  const by: ObjectiveActor = { ...who, source: 'clone' };
  return transaction(toScope, async (tx) => {
    let copied = 0;
    for (const r of rows) {
      const input: ObjectiveInput = { objectiveId: r.objectiveId, controlId: r.controlId, status: 'NOT_STARTED', narrative: r.narrative, linkedEvidenceIds: [], responsibility: r.responsibility, providerVendorId: r.providerVendorId };
      if ((await applyWrite(tx, toScope, input, by)).changed) copied++;
    }
    return copied;
  });
}

/** One responsibility label to set on one objective (Shared or Inherited; an import or a copy never sets Own). */
export interface ObjectiveLabelInput {
  objectiveId: string;
  controlId: string;
  responsibility: 'SHARED' | 'INHERITED';
  providerVendorId: string | null;
}

/** 'written' the label was set, 'unchanged' it was already that label and provider, 'kept_existing' a different Shared / Inherited label was left alone. */
export type ObjectiveLabelResult = 'written' | 'unchanged' | 'kept_existing';

/**
 * Sets responsibility labels (and providers) on up to MAX_OBJECTIVE_BULK objectives in one transaction: all of them, or none when one fails. Label only:
 * the status, narrative, evidence links, control roll-up, score and POA&M items are never touched (a row that does not exist yet starts Not started).
 * An objective that already has a different Shared / Inherited label (or provider) is left alone unless `opts.replace`. A provider that is not in the
 * tenant's vendor register is stored as none with `opts.dropUnknownProvider`, otherwise the call fails with ObjectiveVendorError and nothing is written.
 * `opts.finish` runs last, inside the same transaction, with the results (and the PostgreSQL connection, null in memory mode): a throw from it undoes the labels.
 */
export async function writeObjectiveLabels(
  scope: ProgramScope,
  items: ObjectiveLabelInput[],
  who: ObjectiveActor,
  opts: {
    replace: boolean;
    dropUnknownProvider: boolean;
    finish?: (client: pg.PoolClient | null, results: { objectiveId: string; result: ObjectiveLabelResult }[]) => Promise<void>;
  }
): Promise<{ objectiveId: string; result: ObjectiveLabelResult }[]> {
  if (items.length > MAX_OBJECTIVE_BULK) throw new Error(`At most ${MAX_OBJECTIVE_BULK} objectives per request`);
  return transaction(scope, async (tx, client) => {
    const results: { objectiveId: string; result: ObjectiveLabelResult }[] = [];
    for (const item of items) {
      const before = await tx.find(item.objectiveId);
      if (before && before.responsibility !== 'OWN' && !opts.replace && (before.responsibility !== item.responsibility || before.providerVendorId !== item.providerVendorId)) {
        results.push({ objectiveId: item.objectiveId, result: 'kept_existing' });
        continue;
      }
      let providerVendorId = item.providerVendorId;
      if (providerVendorId !== null && opts.dropUnknownProvider && !(await tx.vendorExists(providerVendorId))) providerVendorId = null;
      const r = await applyWrite(tx, scope, { objectiveId: item.objectiveId, controlId: item.controlId, responsibility: item.responsibility, providerVendorId }, who);
      results.push({ objectiveId: item.objectiveId, result: r.changed ? 'written' : 'unchanged' });
    }
    await opts.finish?.(client, results);
    return results;
  });
}
