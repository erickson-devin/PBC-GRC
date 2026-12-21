import type pg from 'pg';
import type { DeviceLifecycleEvent, DeviceLifecycleEventAction, DeviceLifecycleResponse, EolDraftPlan, OsLifecycleDraft, OsLifecycleDraftView, OsLifecycleTable, UnmanagedDeviceCount, UserDeviceSummary } from '../src/types/osLifecycle';
import type { Program } from './programs';
import { OS_LIFECYCLE_TABLE } from '../src/data/lifecycle/osLifecycleTable';
import { buildUserDeviceSummary, eolDraftWeakness, eolPoamControlIds, lifecycleRowLabel, planEolDrafts } from '../src/data/lifecycle/osLifecycle';
import { localDateIso } from '../src/utils/localDate';
import { getFrameworkControls } from '../src/data/frameworks';
import { getDbMode, nextStamp, pool, queryWithProgram, type ProgramScope } from './db';
import { matchesExpected, notesDigest, StaleWriteError } from './controlAssessments';
import { getProgramBoundary } from './programAssets';
import { listAssets } from './assets';
import { listObservedHostsForAssets } from './vm/inventoryStore';
import { compareHistoryDesc, historyBoundSql, historyOrderSql, inHistoryBound, type HistoryBound } from './history/historyPage';

/**
 * User devices by operating system (#245): the counts of unmanaged devices a person records per lifecycle row, the end-of-life POA&M drafts
 * staged for a person, and the history of both, per program. The summary itself is derived on every read from the program's recorded assets,
 * what the scanners observed and the lifecycle table; nothing in it is stored.
 *
 * Observed data never overwrites recorded data: this file reads enclave_assets and the observed host inventory and never writes either.
 * Staged only: it writes its own three tables and nothing else (no POA&M item, control status or objective), and an accepted draft stays here.
 * The note of an unmanaged count may be CUI: it is never logged and never goes into the history (events hold its SHA-256 and length). Asset
 * names, host names and the weakness text are never logged either.
 *
 * The lifecycle table is a dependency (the shipped one by default); the shipped table has no rows, so tests inject their own through
 * __setLifecycleTableForTests. "Today" is the server's local date (localDateIso), injectable through __setTodayForTests.
 *
 * The in-memory emulator (server/db.ts) answers unknown SQL with no rows, so memory mode keeps its own Maps here and fails closed:
 * a scope without a tenant or a program reads nothing and cannot write.
 */

export interface DeviceLifecycleActor {
  actor: string;
  userId: string | null;
}

/** A refusal the router turns into a status: the lifecycle id is not a row, not a user-device row, or the draft is unknown / already resolved. */
export class DeviceLifecycleError extends Error {
  constructor(readonly code: 'lifecycle_not_found' | 'not_a_user_device_row' | 'draft_not_found' | 'draft_resolved') {
    super(code);
    this.name = 'DeviceLifecycleError';
  }
}

let injectedTable: OsLifecycleTable | null = null;
let injectedToday: string | null = null;

/** Test only: use `table` instead of the shipped lifecycle table (null restores it). */
export function __setLifecycleTableForTests(table: OsLifecycleTable | null): void {
  injectedTable = table;
}

/** Test only: the date the server treats as today, YYYY-MM-DD (null restores the local date). */
export function __setTodayForTests(today: string | null): void {
  injectedToday = today;
}

export const lifecycleTable = (): OsLifecycleTable => injectedTable ?? OS_LIFECYCLE_TABLE;
export const todayLocal = (): string => injectedToday ?? localDateIso();

type StoredCount = UnmanagedDeviceCount & { updatedByUserId: string | null };

interface EventDraft {
  action: DeviceLifecycleEventAction;
  lifecycleId: string;
  draftId: string | null;
  oldCount: number | null;
  newCount: number | null;
  note: { sha256: string; length: number } | null;
}

/** One transaction's view of the program's rows (PostgreSQL locks the row it finds). */
interface Tx {
  findCount(lifecycleId: string): Promise<StoredCount | null>;
  /** Inserts only when no row exists; null when one does (a concurrent first writer got there first). */
  insertCount(lifecycleId: string, count: number, note: string, who: DeviceLifecycleActor): Promise<StoredCount | null>;
  updateCount(lifecycleId: string, count: number, note: string, who: DeviceLifecycleActor): Promise<StoredCount>;
  deleteCount(lifecycleId: string): Promise<void>;
  draftLifecycleIds(): Promise<Set<string>>;
  /** Inserts only when the program has no draft for the lifecycle row yet (any status); null when it has. */
  insertDraft(plan: EolDraftPlan, tableVersion: string, who: DeviceLifecycleActor): Promise<OsLifecycleDraft | null>;
  findDraft(id: string): Promise<OsLifecycleDraft | null>;
  resolveDraft(id: string, status: 'ACCEPTED' | 'DISMISSED', who: DeviceLifecycleActor): Promise<OsLifecycleDraft>;
  addEvent(draft: EventDraft, who: DeviceLifecycleActor): Promise<void>;
}

const ACTOR_MAX = 255;
const USER_ID_MAX = 128;
const hasScope = (scope: ProgramScope): boolean => Boolean(scope.tenantId) && Boolean(scope.programId);
const iso = (v: unknown): string => new Date(v as string | number | Date).toISOString();
const clean = (who: DeviceLifecycleActor): DeviceLifecycleActor => ({ actor: who.actor.slice(0, ACTOR_MAX), userId: who.userId ? who.userId.slice(0, USER_ID_MAX) : null });

/** A DATE column as YYYY-MM-DD (the driver returns a Date at local midnight). */
const dateOnly = (v: unknown): string =>
  v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}` : String(v ?? '');

const publicCount = ({ updatedByUserId: _u, ...entry }: StoredCount): UnmanagedDeviceCount => ({ ...entry });
const copyDraft = (d: OsLifecycleDraft): OsLifecycleDraft => ({ ...d, controlIds: [...d.controlIds] });

// ---- shared rules ----

/** Sets the unmanaged count of one lifecycle row (0 deletes it). Refusals and the stale-write rule come first; a write that changes nothing writes nothing. */
async function applyCountWrite(
  tx: Tx,
  table: OsLifecycleTable,
  lifecycleId: string,
  count: number,
  note: string,
  who: DeviceLifecycleActor,
  expected: string | null
): Promise<{ entry: UnmanagedDeviceCount | null; changed: boolean }> {
  const row = table.rows.find((r) => r.id === lifecycleId);
  if (!row) throw new DeviceLifecycleError('lifecycle_not_found');
  const product = table.products.find((p) => p.id === row.productId);
  // the summary only counts user devices (client or mobile products): a count for a server product would never show
  if (!product || (product.deviceClass !== 'client' && product.deviceClass !== 'mobile')) throw new DeviceLifecycleError('not_a_user_device_row');
  const writer = clean(who);
  const before = await tx.findCount(lifecycleId);
  if (!matchesExpected(before ? before.updatedAt : null, expected)) {
    throw new StaleWriteError({ updatedAt: before?.updatedAt ?? null, updatedBy: before?.updatedBy ?? null });
  }
  const stale = (current: StoredCount | null): StaleWriteError => new StaleWriteError({ updatedAt: current?.updatedAt ?? null, updatedBy: current?.updatedBy ?? null });
  if (count === 0) {
    if (!before) return { entry: null, changed: false };
    await tx.deleteCount(lifecycleId);
    await tx.addEvent({ action: 'unmanaged_cleared', lifecycleId, draftId: null, oldCount: before.count, newCount: null, note: null }, writer);
    return { entry: null, changed: true };
  }
  if (before && before.count === count && before.note === note) return { entry: publicCount(before), changed: false };
  let stored: StoredCount | null;
  if (before) {
    stored = await tx.updateCount(lifecycleId, count, note, writer);
  } else {
    stored = await tx.insertCount(lifecycleId, count, note, writer);
    if (!stored) throw stale(await tx.findCount(lifecycleId));
  }
  await tx.addEvent({ action: 'unmanaged_set', lifecycleId, draftId: null, oldCount: before ? before.count : null, newCount: count, note: notesDigest(note) }, writer);
  return { entry: publicCount(stored), changed: true };
}

async function applyStage(
  tx: Tx,
  summary: UserDeviceSummary,
  controlIds: string[],
  tableVersion: string,
  who: DeviceLifecycleActor
): Promise<{ staged: OsLifecycleDraft[]; skipped: number }> {
  const writer = clean(who);
  const eligible = planEolDrafts(summary, new Set(), controlIds).length;
  const plans = planEolDrafts(summary, await tx.draftLifecycleIds(), controlIds);
  const staged: OsLifecycleDraft[] = [];
  for (const plan of plans) {
    const draft = await tx.insertDraft(plan, tableVersion.slice(0, 32), writer);
    if (!draft) continue; // a concurrent stage got there first
    staged.push(draft);
    await tx.addEvent({ action: 'draft_staged', lifecycleId: plan.lifecycleId, draftId: draft.id, oldCount: null, newCount: plan.deviceCount, note: null }, writer);
  }
  return { staged, skipped: eligible - staged.length };
}

async function applyResolve(tx: Tx, id: string, status: 'ACCEPTED' | 'DISMISSED', who: DeviceLifecycleActor): Promise<OsLifecycleDraft> {
  const writer = clean(who);
  const before = await tx.findDraft(id);
  if (!before) throw new DeviceLifecycleError('draft_not_found');
  if (before.status !== 'PROPOSED') throw new DeviceLifecycleError('draft_resolved');
  const after = await tx.resolveDraft(id, status, writer);
  await tx.addEvent({ action: status === 'ACCEPTED' ? 'draft_accepted' : 'draft_dismissed', lifecycleId: after.lifecycleId, draftId: id, oldCount: null, newCount: after.deviceCount, note: null }, writer);
  return after;
}

// ---- memory mode ----

type MemoryCount = StoredCount & { tenantId: string; programId: string };
type MemoryDraft = OsLifecycleDraft & { tenantId: string; programId: string };
type MemoryEvent = DeviceLifecycleEvent & { tenantId: string; programId: string };

const memoryCounts = new Map<string, MemoryCount>(); // by `${tenant}__${program}__${lifecycle}`
const memoryDrafts = new Map<string, MemoryDraft>(); // by draft id
const memoryEvents: MemoryEvent[] = []; // oldest first
const countKey = (scope: ProgramScope, lifecycleId: string): string => `${scope.tenantId}__${scope.programId}__${lifecycleId}`;
let memoryQueue: Promise<unknown> = Promise.resolve();

export function __resetDeviceLifecycleForTests(): void {
  memoryCounts.clear();
  memoryDrafts.clear();
  memoryEvents.length = 0;
  injectedTable = null;
  injectedToday = null;
}

/** Test only (memory store): puts a PROPOSED draft in a program the way a release that staged for every framework would have. Returns its id. */
export async function __seedProposedDraftForTests(scope: ProgramScope, plan: EolDraftPlan, who: DeviceLifecycleActor): Promise<string | null> {
  if (getDbMode() !== 'memory') throw new Error('__seedProposedDraftForTests is for the in-memory store only');
  const draft = await memoryTransaction(scope, (tx) => tx.insertDraft(plan, lifecycleTable().meta.version.slice(0, 32), clean(who)));
  return draft ? draft.id : null;
}

/** The counts and drafts of a deleted program go with it (in PostgreSQL the foreign keys cascade); the history events stay. */
export function __deleteProgramDeviceLifecycleForMemory(scope: ProgramScope): void {
  if (!hasScope(scope)) return;
  const prefix = `${scope.tenantId}__${scope.programId}__`;
  for (const key of [...memoryCounts.keys()]) if (key.startsWith(prefix)) memoryCounts.delete(key);
  for (const [id, d] of [...memoryDrafts.entries()]) if (d.tenantId === scope.tenantId && d.programId === scope.programId) memoryDrafts.delete(id);
}

/** Runs `fn` one at a time (every check in it comes before its first write, so nothing needs to be staged). */
function memoryTransaction<T>(scope: ProgramScope, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const run = async (): Promise<T> => {
    if (!hasScope(scope)) throw new Error('A program is required to write the device lifecycle');
    const tx: Tx = {
      findCount: async (lid) => {
        const c = memoryCounts.get(countKey(scope, lid));
        return c ? stripCount(c) : null;
      },
      insertCount: async (lid, count, note, w) => {
        if (memoryCounts.has(countKey(scope, lid))) return null;
        const row: MemoryCount = { tenantId: scope.tenantId, programId: scope.programId, lifecycleId: lid, count, note, updatedBy: w.actor, updatedByUserId: w.userId, updatedAt: nextStamp() };
        memoryCounts.set(countKey(scope, lid), row);
        return stripCount(row);
      },
      updateCount: async (lid, count, note, w) => {
        const prev = memoryCounts.get(countKey(scope, lid)) as MemoryCount;
        const row: MemoryCount = { ...prev, count, note, updatedBy: w.actor, updatedByUserId: w.userId, updatedAt: nextStamp(prev.updatedAt) };
        memoryCounts.set(countKey(scope, lid), row);
        return stripCount(row);
      },
      deleteCount: async (lid) => {
        memoryCounts.delete(countKey(scope, lid));
      },
      draftLifecycleIds: async () => new Set([...memoryDrafts.values()].filter((d) => d.tenantId === scope.tenantId && d.programId === scope.programId).map((d) => d.lifecycleId)),
      insertDraft: async (plan, tableVersion, w) => {
        const taken = [...memoryDrafts.values()].some((d) => d.tenantId === scope.tenantId && d.programId === scope.programId && d.lifecycleId === plan.lifecycleId);
        if (taken) return null;
        const draft: MemoryDraft = {
          tenantId: scope.tenantId,
          programId: scope.programId,
          id: crypto.randomUUID(),
          lifecycleId: plan.lifecycleId,
          tableVersion,
          endOfLife: plan.endOfLife,
          deviceCount: plan.deviceCount,
          controlIds: [...plan.controlIds],
          status: 'PROPOSED',
          stagedBy: w.actor,
          stagedAt: new Date().toISOString(),
          resolvedBy: null,
          resolvedAt: null,
        };
        memoryDrafts.set(draft.id, draft);
        return stripDraft(draft);
      },
      findDraft: async (id) => {
        const d = memoryDrafts.get(id);
        return d && d.tenantId === scope.tenantId && d.programId === scope.programId ? stripDraft(d) : null;
      },
      resolveDraft: async (id, status, w) => {
        const prev = memoryDrafts.get(id) as MemoryDraft;
        const next: MemoryDraft = { ...prev, status, resolvedBy: w.actor, resolvedAt: new Date().toISOString() };
        memoryDrafts.set(id, next);
        return stripDraft(next);
      },
      addEvent: async (d, w) => {
        memoryEvents.push({
          id: crypto.randomUUID(),
          tenantId: scope.tenantId,
          programId: scope.programId,
          action: d.action,
          lifecycleId: d.lifecycleId,
          draftId: d.draftId,
          oldCount: d.oldCount,
          newCount: d.newCount,
          noteSha256: d.note?.sha256 ?? null,
          noteLength: d.note?.length ?? null,
          actor: w.actor,
          createdAt: new Date().toISOString(),
        });
      },
    };
    return fn(tx);
  };
  const next = memoryQueue.then(run, run);
  memoryQueue = next.catch(() => undefined);
  return next;
}

function stripCount(c: MemoryCount): StoredCount {
  return { lifecycleId: c.lifecycleId, count: c.count, note: c.note, updatedBy: c.updatedBy, updatedByUserId: c.updatedByUserId, updatedAt: c.updatedAt };
}

function stripDraft(d: MemoryDraft): OsLifecycleDraft {
  const { tenantId: _t, programId: _p, ...draft } = d;
  return copyDraft(draft);
}

// ---- PostgreSQL ----

const SELECT_COUNT = 'SELECT * FROM program_unmanaged_device_counts WHERE tenant_id = $1::text AND program_id = $2::text AND lifecycle_id = $3::text FOR UPDATE';

const INSERT_COUNT = `
  INSERT INTO program_unmanaged_device_counts (tenant_id, program_id, lifecycle_id, device_count, note, updated_by, updated_by_user_id)
  VALUES ($1::text, $2::text, $3::text, $4::integer, $5::text, $6::text, $7::text)
  ON CONFLICT (tenant_id, program_id, lifecycle_id) DO NOTHING
  RETURNING *;
`;

const UPDATE_COUNT = `
  UPDATE program_unmanaged_device_counts
  SET device_count = $4::integer, note = $5::text, updated_by = $6::text, updated_by_user_id = $7::text,
      updated_at = GREATEST(NOW(), updated_at + interval '1 millisecond')
  WHERE tenant_id = $1::text AND program_id = $2::text AND lifecycle_id = $3::text
  RETURNING *;
`;

const INSERT_DRAFT = `
  INSERT INTO program_os_lifecycle_drafts (tenant_id, program_id, lifecycle_id, table_version, end_of_life, device_count, control_ids, staged_by, staged_by_user_id)
  VALUES ($1::text, $2::text, $3::text, $4::text, $5::date, $6::integer, $7::text[], $8::text, $9::text)
  ON CONFLICT (tenant_id, program_id, lifecycle_id) DO NOTHING
  RETURNING *;
`;

const RESOLVE_DRAFT = `
  UPDATE program_os_lifecycle_drafts
  SET status = $4::text, resolved_by = $5::text, resolved_by_user_id = $6::text, resolved_at = NOW()
  WHERE tenant_id = $1::text AND program_id = $2::text AND id = $3::text
  RETURNING *;
`;

const INSERT_EVENT = `
  INSERT INTO program_device_lifecycle_events (tenant_id, program_id, action, lifecycle_id, draft_id, old_count, new_count, note_sha256, note_length, actor, actor_user_id)
  VALUES ($1::text, $2::text, $3::text, $4::text, $5::text, $6::integer, $7::integer, $8::text, $9::integer, $10::text, $11::text)
`;

function countFrom(r: pg.QueryResultRow): StoredCount {
  return {
    lifecycleId: r.lifecycle_id as string,
    count: Number(r.device_count),
    note: r.note ?? '',
    updatedBy: r.updated_by as string,
    updatedByUserId: r.updated_by_user_id ?? null,
    updatedAt: iso(r.updated_at),
  };
}

function draftFrom(r: pg.QueryResultRow): OsLifecycleDraft {
  return {
    id: r.id as string,
    lifecycleId: r.lifecycle_id as string,
    tableVersion: r.table_version as string,
    endOfLife: dateOnly(r.end_of_life),
    deviceCount: Number(r.device_count),
    controlIds: [...((r.control_ids as string[] | null) ?? [])],
    status: r.status as OsLifecycleDraft['status'],
    stagedBy: r.staged_by as string,
    stagedAt: iso(r.staged_at),
    resolvedBy: r.resolved_by ?? null,
    resolvedAt: r.resolved_at ? iso(r.resolved_at) : null,
  };
}

async function pgTransaction<T>(scope: ProgramScope, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (!hasScope(scope)) throw new Error('A program is required to write the device lifecycle');
  const c = await pool.connect();
  const tx: Tx = {
    findCount: async (lid) => {
      const res = await c.query(SELECT_COUNT, [scope.tenantId, scope.programId, lid]);
      return res.rows[0] ? countFrom(res.rows[0]) : null;
    },
    insertCount: async (lid, count, note, w) => {
      const res = await c.query(INSERT_COUNT, [scope.tenantId, scope.programId, lid, count, note, w.actor, w.userId]);
      return res.rows[0] ? countFrom(res.rows[0]) : null;
    },
    updateCount: async (lid, count, note, w) => {
      const res = await c.query(UPDATE_COUNT, [scope.tenantId, scope.programId, lid, count, note, w.actor, w.userId]);
      if (!res.rows.length) throw new Error('The unmanaged device count could not be written');
      return countFrom(res.rows[0]);
    },
    deleteCount: async (lid) => {
      await c.query('DELETE FROM program_unmanaged_device_counts WHERE tenant_id = $1::text AND program_id = $2::text AND lifecycle_id = $3::text', [scope.tenantId, scope.programId, lid]);
    },
    draftLifecycleIds: async () => {
      const res = await c.query('SELECT lifecycle_id FROM program_os_lifecycle_drafts WHERE tenant_id = $1::text AND program_id = $2::text', [scope.tenantId, scope.programId]);
      return new Set(res.rows.map((r) => String(r.lifecycle_id)));
    },
    insertDraft: async (plan, tableVersion, w) => {
      const res = await c.query(INSERT_DRAFT, [scope.tenantId, scope.programId, plan.lifecycleId, tableVersion, plan.endOfLife, plan.deviceCount, plan.controlIds, w.actor, w.userId]);
      return res.rows[0] ? draftFrom(res.rows[0]) : null;
    },
    findDraft: async (id) => {
      const res = await c.query('SELECT * FROM program_os_lifecycle_drafts WHERE tenant_id = $1::text AND program_id = $2::text AND id = $3::text FOR UPDATE', [scope.tenantId, scope.programId, id]);
      return res.rows[0] ? draftFrom(res.rows[0]) : null;
    },
    resolveDraft: async (id, status, w) => {
      const res = await c.query(RESOLVE_DRAFT, [scope.tenantId, scope.programId, id, status, w.actor, w.userId]);
      if (!res.rows.length) throw new Error('The draft could not be written');
      return draftFrom(res.rows[0]);
    },
    addEvent: async (d, w) => {
      await c.query(INSERT_EVENT, [scope.tenantId, scope.programId, d.action, d.lifecycleId, d.draftId, d.oldCount, d.newCount, d.note?.sha256 ?? null, d.note?.length ?? null, w.actor, w.userId]);
    },
  };
  try {
    await c.query('BEGIN');
    await c.query('SELECT set_config($1, $2, true)', ['app.current_tenant_id', scope.tenantId]);
    await c.query('SELECT set_config($1, $2, true)', ['app.current_program_id', scope.programId]);
    const result = await fn(tx);
    await c.query('COMMIT');
    return result;
  } catch (err) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    c.release();
  }
}

const transaction = <T>(scope: ProgramScope, fn: (tx: Tx) => Promise<T>): Promise<T> => (getDbMode() === 'memory' ? memoryTransaction(scope, fn) : pgTransaction(scope, fn));

// ---- public API ----

/** The unmanaged counts the program holds, by lifecycle id. Empty for a scope without a tenant or program. */
export async function readUnmanagedCounts(scope: ProgramScope): Promise<UnmanagedDeviceCount[]> {
  if (!hasScope(scope)) return [];
  if (getDbMode() === 'memory') {
    return [...memoryCounts.values()]
      .filter((c) => c.tenantId === scope.tenantId && c.programId === scope.programId)
      .map((c) => publicCount(stripCount(c)))
      .sort((a, b) => (a.lifecycleId < b.lifecycleId ? -1 : a.lifecycleId > b.lifecycleId ? 1 : 0));
  }
  const res = await queryWithProgram(scope, 'SELECT * FROM program_unmanaged_device_counts WHERE tenant_id = $1 AND program_id = $2 ORDER BY lifecycle_id', [scope.tenantId, scope.programId]);
  return res.rows.filter((r) => r.tenant_id === scope.tenantId && r.program_id === scope.programId).map((r) => publicCount(countFrom(r)));
}

/** The program's drafts, oldest first. */
export async function listDrafts(scope: ProgramScope): Promise<OsLifecycleDraft[]> {
  if (!hasScope(scope)) return [];
  if (getDbMode() === 'memory') {
    return [...memoryDrafts.values()]
      .filter((d) => d.tenantId === scope.tenantId && d.programId === scope.programId)
      .map(stripDraft)
      .sort((a, b) => (a.stagedAt < b.stagedAt ? -1 : a.stagedAt > b.stagedAt ? 1 : a.lifecycleId < b.lifecycleId ? -1 : 1));
  }
  const res = await queryWithProgram(scope, 'SELECT * FROM program_os_lifecycle_drafts WHERE tenant_id = $1 AND program_id = $2 ORDER BY staged_at, lifecycle_id', [scope.tenantId, scope.programId]);
  return res.rows.filter((r) => r.tenant_id === scope.tenantId && r.program_id === scope.programId).map(draftFrom);
}

/**
 * Sets the unmanaged count of a lifecycle row (count 0 deletes it; the body is already validated: parseUnmanagedCountInput). Throws
 * DeviceLifecycleError lifecycle_not_found / not_a_user_device_row and StaleWriteError when expectedUpdatedAt is not the stored stamp
 * (null expects no row yet). A write that changes nothing writes no row and no event. The history holds the note's digest and length only.
 */
export async function writeUnmanagedCount(
  scope: ProgramScope,
  lifecycleId: string,
  input: { count: number; note: string; expectedUpdatedAt: string | null },
  who: DeviceLifecycleActor
): Promise<{ entry: UnmanagedDeviceCount | null; changed: boolean }> {
  const table = lifecycleTable();
  return transaction(scope, (tx) => applyCountWrite(tx, table, lifecycleId, input.count, input.note, who, input.expectedUpdatedAt));
}

/** The history of the program's counts and drafts, newest first (at most `limit`). Digests and lengths only: never the note. */
export async function listDeviceLifecycleEvents(scope: ProgramScope, limit: number, page?: { bound: HistoryBound | null }): Promise<DeviceLifecycleEvent[]> {
  if (!hasScope(scope)) return [];
  if (getDbMode() === 'memory') {
    const mine = memoryEvents.filter((e) => e.tenantId === scope.tenantId && e.programId === scope.programId);
    const ordered = page
      ? mine.filter((e) => inHistoryBound(page.bound, e.createdAt, e.id)).sort((a, b) => compareHistoryDesc({ at: a.createdAt, id: a.id }, { at: b.createdAt, id: b.id }))
      : mine.reverse();
    return ordered
      .slice(0, limit)
      .map(({ tenantId: _t, programId: _p, ...event }) => ({ ...event }));
  }
  const bound = historyBoundSql(page?.bound ?? null, 4);
  const res = await queryWithProgram(
    scope,
    `SELECT id, action, lifecycle_id, draft_id, old_count, new_count, note_sha256, note_length, actor, created_at
       FROM program_device_lifecycle_events
      WHERE tenant_id = $1::text AND program_id = $2::text${bound.sql}
      ORDER BY ${page ? historyOrderSql() : 'created_at DESC, id DESC'}
      LIMIT $3::integer`,
    [scope.tenantId, scope.programId, limit, ...bound.params]
  );
  return res.rows.map((r): DeviceLifecycleEvent => ({
    id: r.id,
    action: r.action,
    lifecycleId: r.lifecycle_id,
    draftId: r.draft_id ?? null,
    oldCount: r.old_count ?? null,
    newCount: r.new_count ?? null,
    noteSha256: r.note_sha256 ?? null,
    noteLength: r.note_length ?? null,
    actor: r.actor,
    createdAt: iso(r.created_at),
  }));
}

/** The program's user-device summary on `today`: boundary assets, newest observed host per asset, and the recorded unmanaged counts. Read only. */
export async function computeProgramSummary(program: Program, today: string = todayLocal()): Promise<{ summary: UserDeviceSummary; unmanaged: UnmanagedDeviceCount[] }> {
  const scope = { tenantId: program.tenantId, programId: program.id };
  const [boundary, assets, unmanaged] = await Promise.all([getProgramBoundary(program.tenantId, program.id), listAssets(program.tenantId), readUnmanagedCounts(scope)]);
  const members = new Set(boundary.assetIds);
  const inBoundary = boundary.declared ? assets.filter((a) => members.has(a.id)) : assets;
  const observed = await listObservedHostsForAssets(program.tenantId, boundary.declared ? boundary.assetIds : null);
  const summary = buildUserDeviceSummary(
    {
      assets: inBoundary.map((a) => ({ id: a.id, osProfile: a.osProfile, discoveryStatus: a.discoveryStatus, cmmcAssetCategory: a.cmmcAssetCategory, sourceOrigin: a.sourceOrigin })),
      observed: observed.map((h) => ({ assetId: h.assetId, lastSeenAt: h.lastSeenAt, os: { name: h.os.name, version: h.os.version } })),
      unmanaged: unmanaged.map((u) => ({ lifecycleId: u.lifecycleId, count: u.count })),
      today,
    },
    lifecycleTable()
  );
  return { summary, unmanaged };
}

/** The drafts for display: the label and the weakness text are built from the table row (a draft of a row the table no longer has shows its id). */
export function draftViews(drafts: OsLifecycleDraft[]): OsLifecycleDraftView[] {
  const t = lifecycleTable();
  return drafts.map((d) => {
    const row = t.rows.find((r) => r.id === d.lifecycleId);
    const product = row ? t.products.find((p) => p.id === row.productId) : undefined;
    if (!row || !product) return { ...d, label: d.lifecycleId, weakness: '' };
    return { ...d, label: lifecycleRowLabel(row, product), weakness: eolDraftWeakness({ ...row, endOfLife: d.endOfLife }, product, d.deviceCount) };
  });
}

/** What GET /device-lifecycle answers. */
export async function readDeviceLifecycle(program: Program): Promise<DeviceLifecycleResponse> {
  const scope = { tenantId: program.tenantId, programId: program.id };
  const { summary, unmanaged } = await computeProgramSummary(program);
  const table = lifecycleTable();
  return { asOf: summary.asOf, table: { version: table.meta.version, verified: table.meta.verified }, summary, unmanaged, drafts: draftViews(await listDrafts(scope)) };
}

/** The controls an end-of-life POA&M item is against in the program's framework (only those its catalog has). */
export const programEolControlIds = (program: Program): string[] =>
  eolPoamControlIds(program.frameworkId, new Set(getFrameworkControls(program.frameworkId).map((c) => c.id)));

/**
 * Stages a draft for every past-end-of-life row that has devices and no draft yet (any status counts: a dismissed draft is never recreated).
 * The caller has checked that the table is verified and the framework maps to controls. Writes the three tables of this file only.
 */
export async function stageEolDrafts(program: Program, who: DeviceLifecycleActor): Promise<{ staged: OsLifecycleDraft[]; skipped: number; asOf: string }> {
  const scope = { tenantId: program.tenantId, programId: program.id };
  const { summary } = await computeProgramSummary(program);
  const controlIds = programEolControlIds(program);
  const result = await transaction(scope, (tx) => applyStage(tx, summary, controlIds, lifecycleTable().meta.version, who));
  return { ...result, asOf: summary.asOf };
}

/** Accepts or dismisses a PROPOSED draft. Throws DeviceLifecycleError draft_not_found (unknown or another program's id) / draft_resolved. */
export function resolveEolDraft(scope: ProgramScope, id: string, status: 'ACCEPTED' | 'DISMISSED', who: DeviceLifecycleActor): Promise<OsLifecycleDraft> {
  return transaction(scope, (tx) => applyResolve(tx, id, status, who));
}
