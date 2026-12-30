import pg from 'pg';
import dotenv from 'dotenv';
import { isNonProductionEnv, describeNodeEnv } from './runtimeEnv';

dotenv.config();

const { Pool } = pg;

/**
 * Connection settings, chosen from the environment:
 *   1. DATABASE_URL  - standard PostgreSQL connection string (postgres://user:pass@host:5432/db?sslmode=require).
 *                      Takes precedence; works for managed Postgres, RDS, on-prem, docker, etc.
 *   2. DB_HOST etc.  - discrete settings. A DB_HOST starting with "/" (e.g. /var/run/postgresql) is a Unix
 *                      domain socket; anything else (default 127.0.0.1) is TCP using DB_PORT.
 * Optional TLS for either: DB_SSL=true (certificate verification stays on unless DB_SSL_REJECT_UNAUTHORIZED=false).
 */
export function buildPoolConfig(env: NodeJS.ProcessEnv = process.env): { config: pg.PoolConfig; target: string } {
  const common: pg.PoolConfig = {
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
  };
  if (env.DB_SSL === 'true') {
    common.ssl = { rejectUnauthorized: env.DB_SSL_REJECT_UNAUTHORIZED !== 'false' };
  }

  const databaseUrl = env.DATABASE_URL?.trim();
  if (databaseUrl) {
    let target = 'DATABASE_URL';
    try {
      const url = new URL(databaseUrl);
      target = `${url.hostname}${url.port ? `:${url.port}` : ''}${url.pathname}`; // never log credentials
    } catch {
      // leave generic label; pg will report a precise error on connect
    }
    return { config: { ...common, connectionString: databaseUrl }, target };
  }

  const host = env.DB_HOST || '127.0.0.1';
  const user = env.DB_USER || 'postgres';
  const database = env.DB_NAME || 'cmmc_compliance_db';
  const password = env.DB_PASS || '';
  const port = env.DB_PORT ? parseInt(env.DB_PORT, 10) : 5432;
  const isSocket = host.startsWith('/');

  return {
    config: isSocket
      ? { ...common, host, user, database, password }
      : { ...common, host, port, user, database, password },
    target: `${host}${isSocket ? '' : `:${port}`}/${database}`,
  };
}

const { config: poolConfig, target: dbTarget } = buildPoolConfig();
export const pool = new Pool(poolConfig);

pool.on('error', (err) => {
  console.error('[PostgreSQL Pool Error]:', errorMessage(err));
});

import { getEquivalentControlIds, CANONICAL_CONTROL_MAPPINGS } from '../src/data/frameworks/controlMappings';
import { inheritedCopyId, isInheritedEvidenceCopy } from '../src/data/evidenceRecordView';
import { errorMessage } from '../src/utils/errors';
import { OWNER_LEVEL_ROLES, isOwnerLevel, isTenantRole } from '../src/utils/roles';
import { isAffiliation, isUsPerson, membershipExpired, type Affiliation, type UsPerson } from '../src/utils/memberProfile';
import { buildSchemaSql } from './schema';
import { listBlockedAccountIds } from './auth/localUsers';
import type { EnclaveStackProfile, TenantRole } from '../src/types/tenant';

// In-memory tenant isolation state for fallback when local PostgreSQL is not running
interface InMemoryControl {
  id: string;
  tenant_id: string;
  control_id: string;
  status: 'NOT_STARTED' | 'IN_PROGRESS' | 'MET' | 'NOT_MET';
  implementation_notes: string;
  responsible_role: string;
  /** The program the row belongs to; null for a legacy row that was never backfilled (see migrateTenantToPrograms). */
  program_id: string | null;
  tags: string[];
  updated_by: string;
  updated_at: string;
}

interface InMemoryEvidence {
  id: string;
  tenant_id: string;
  control_id: string;
  file_name: string;
  file_size: number;
  mime_type: string;
  gcs_path: string;
  file_hash: string;
  sync_status: string;
  description: string;
  uploaded_by: string;
  uploaded_at: string;
  /** The program the row belongs to; null for a legacy row that was never backfilled. */
  program_id: string | null;
}

interface InMemoryTenantUser {
  id: string;
  user_id: string;
  user_email: string;
  user_name: string;
  tenant_id: string;
  role: string;
  created_at: string;
  updated_at: string;
  /** Membership profile (issues #258, #259), as in the tenant_users columns of the same names. */
  access_expires_on?: string | null;
  affiliation?: string | null;
  us_person?: string | null;
  us_person_recorded_by?: string | null;
  us_person_recorded_at?: string | null;
  is_primary_contact?: boolean;
}

const memoryTenantUsers = new Map<string, InMemoryTenantUser>(); // key: `${tenant_id}__${user_id}`
const memoryControls = new Map<string, InMemoryControl>(); // key: `${tenant_id}__${program_id}__${control_id}` (program_id empty for a legacy row)
const controlKey = (tenantId: string, programId: string | null | undefined, controlId: string): string => `${tenantId}__${programId ?? ''}__${controlId}`;
const memoryEvidence = new Map<string, InMemoryEvidence>(); // key: id

/**
 * The updated_at of a write: now, but always later than the row's previous stamp (like GREATEST(NOW(), updated_at + 1 ms) in PostgreSQL), so two
 * writes in the same millisecond never share a version (the optimistic check compares these stamps).
 */
export const nextStamp = (prev?: string | null, now: number = Date.now()): string =>
  new Date(Math.max(now, prev ? Date.parse(prev) + 1 : now)).toISOString();

/** Bind parameter values accepted by the query helpers. */
export type SqlParam = string | number | boolean | Date | string[] | null | undefined;

export type DbMode = 'postgres' | 'memory';

/**
 * Which store the API uses. There is NO automatic fallback:
 *   - unset / DB_MODE=postgres : PostgreSQL. If it is unreachable, startup fails and queries throw.
 *   - DB_MODE=memory           : explicit opt-in to the in-memory, RLS-emulating store (local development and
 *                                tests only; data is lost on restart, and refused unless NODE_ENV is development or test).
 */
export function getDbMode(env: NodeJS.ProcessEnv = process.env): DbMode {
  const raw = (env.DB_MODE || 'postgres').trim().toLowerCase();
  if (raw === 'postgres' || raw === 'memory') return raw;
  throw new Error(`Invalid DB_MODE "${env.DB_MODE}": expected "postgres" or "memory"`);
}

const isMemoryMode = (): boolean => getDbMode() === 'memory';

/** Throws on a configuration that must never run, e.g. the volatile in-memory store in production. */
export function assertDbModeAllowed(env: NodeJS.ProcessEnv = process.env): void {
  if (getDbMode(env) === 'memory' && !isNonProductionEnv(env)) {
    throw new Error(`DB_MODE=memory is not allowed when ${describeNodeEnv(env)}: it runs only with NODE_ENV=development or NODE_ENV=test (data would be lost on restart and tenant isolation would not be enforced by PostgreSQL).`);
  }
}

/**
 * Verifies the PostgreSQL connection. Resolves true when connected, false in memory mode (no database),
 * and REJECTS when PostgreSQL is configured but unreachable: callers must not continue silently.
 */
export async function checkDatabaseConnection(): Promise<boolean> {
  if (isMemoryMode()) return false;
  try {
    const client = await pool.connect();
    client.release();
  } catch (err: unknown) {
    throw new Error(`PostgreSQL connection failed (${dbTarget}): ${errorMessage(err)}. Fix DATABASE_URL / DB_* settings, or set DB_MODE=memory for local development (with NODE_ENV=development).`);
  }
  // Health probes call this every few seconds: say it once
  if (!connectionLogged) {
    connectionLogged = true;
    console.log(`[PostgreSQL] Successfully connected to PostgreSQL at ${dbTarget}`);
  }
  return true;
}

let connectionLogged = false;
let dbReady = false;

/** Non-throwing status for health probes. */
export async function getDatabaseStatus(): Promise<'connected' | 'memory' | 'unavailable'> {
  if (isMemoryMode()) return 'memory';
  try {
    await checkDatabaseConnection();
    return 'connected';
  } catch {
    return 'unavailable';
  }
}

/**
 * Execute query guarded by Row-Level Security (RLS) tenant context session variable:
 * SET LOCAL app.current_tenant_id = '${tenantId}'
 * Sets no program, so the program-scoped tables (RLS_PROGRAM_TABLES in schema.ts) show no rows and refuse writes here: use queryWithProgram.
 */
export async function queryWithTenant(tenantId: string, text: string, params: SqlParam[] = []): Promise<pg.QueryResult> {
  // Sanitize tenant ID to prevent injection
  const sanitizedTenantId = tenantId.replace(/[^a-zA-Z0-9_-]/g, '');

  if (isMemoryMode()) {
    // Explicit DB_MODE=memory: emulate RLS tenant isolation in process memory
    return executeInMemoryWithTenant(sanitizedTenantId, text, params);
  }

  // PostgreSQL. Errors propagate to the caller; there is deliberately no fallback to another store.
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Set PostgreSQL session variable for Row-Level Security
    await client.query(`SET LOCAL app.current_tenant_id = '${sanitizedTenantId}'`);
    // Also call set_config for maximum compatibility
    await client.query('SELECT set_config($1, $2, true)', ['app.current_tenant_id', sanitizedTenantId]);
    const res = await client.query(text, params);
    await client.query('COMMIT');
    return res;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

/** The program a query runs in, as the scope of the program-aware helpers. */
export interface ProgramScope {
  tenantId: string;
  programId: string;
}

/**
 * Like queryWithTenant, and also sets app.current_program_id for the transaction (SET LOCAL + set_config, same sanitising): the
 * RESTRICTIVE program policies of the program-scoped tables key on it. In DB_MODE=memory the emulator mirrors them: it filters the rows
 * by the program and refuses an INSERT whose program parameter differs from it.
 */
export async function queryWithProgram(scope: ProgramScope, text: string, params: SqlParam[] = []): Promise<pg.QueryResult> {
  const sanitizedTenantId = scope.tenantId.replace(/[^a-zA-Z0-9_-]/g, '');
  const sanitizedProgramId = scope.programId.replace(/[^a-zA-Z0-9_-]/g, '');

  if (isMemoryMode()) return executeInMemoryWithTenant(sanitizedTenantId, text, params, sanitizedProgramId);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL app.current_tenant_id = '${sanitizedTenantId}'`);
    await client.query(`SET LOCAL app.current_program_id = '${sanitizedProgramId}'`);
    await client.query('SELECT set_config($1, $2, true)', ['app.current_tenant_id', sanitizedTenantId]);
    await client.query('SELECT set_config($1, $2, true)', ['app.current_program_id', sanitizedProgramId]);
    const res = await client.query(text, params);
    await client.query('COMMIT');
    return res;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

/**
 * Test hook (memory mode only, throws otherwise): stores a row with program_id null, as a database written before programs existed
 * would hold it, bypassing the fail-closed write rule. migrateTenantToPrograms adopts such rows. Fields not given get defaults.
 */
export function __seedLegacyRowForTests(
  tenantId: string,
  table: 'control_assessments' | 'evidence_metadata',
  row: Record<string, unknown>
): void {
  if (!isMemoryMode()) throw new Error('__seedLegacyRowForTests requires DB_MODE=memory');
  const now = new Date().toISOString();
  if (table === 'control_assessments') {
    const controlId = String(row.control_id);
    const record: InMemoryControl = {
      id: String(row.id ?? `ctrl_legacy_${Math.random().toString(36).substring(2, 9)}`),
      tenant_id: tenantId,
      control_id: controlId,
      status: (row.status as InMemoryControl['status']) ?? 'NOT_STARTED',
      implementation_notes: String(row.implementation_notes ?? ''),
      responsible_role: String(row.responsible_role ?? 'IT / Security Lead'),
      program_id: null,
      tags: [],
      updated_by: String(row.updated_by ?? 'System'),
      updated_at: now,
    };
    memoryControls.set(controlKey(tenantId, null, controlId), record);
    return;
  }
  const id = String(row.id);
  const record: InMemoryEvidence = {
    id,
    tenant_id: tenantId,
    control_id: String(row.control_id),
    file_name: String(row.file_name ?? 'legacy.bin'),
    file_size: Number(row.file_size ?? 0),
    mime_type: String(row.mime_type ?? 'application/octet-stream'),
    gcs_path: String(row.gcs_path ?? ''),
    file_hash: String(row.file_hash ?? ''),
    sync_status: String(row.sync_status ?? 'local_storage'),
    description: String(row.description ?? ''),
    uploaded_by: String(row.uploaded_by ?? 'Assessor'),
    uploaded_at: now,
    program_id: null,
  };
  memoryEvidence.set(id, record);
}

/**
 * Memory mode only (throws otherwise): copies the tenant's control and evidence rows and returns the undo, which deletes the rows
 * added since and restores the copies. It stands in for ROLLBACK where the in-memory store has none (the VM snapshot, issue #56).
 */
export function memoryTenantCheckpoint(tenantId: string): () => void {
  if (!isMemoryMode()) throw new Error('memoryTenantCheckpoint requires DB_MODE=memory');
  const controls = new Map<string, InMemoryControl>();
  for (const [key, item] of memoryControls) if (item.tenant_id === tenantId) controls.set(key, { ...item, tags: [...item.tags] });
  const evidence = new Map<string, InMemoryEvidence>();
  for (const [key, item] of memoryEvidence) if (item.tenant_id === tenantId) evidence.set(key, { ...item });
  return () => {
    for (const [key, item] of [...memoryControls]) if (item.tenant_id === tenantId && !controls.has(key)) memoryControls.delete(key);
    for (const [key, item] of controls) memoryControls.set(key, item);
    for (const [key, item] of [...memoryEvidence]) if (item.tenant_id === tenantId && !evidence.has(key)) memoryEvidence.delete(key);
    for (const [key, item] of evidence) memoryEvidence.set(key, item);
  };
}

/**
 * Executes queries against in-memory store while strictly enforcing
 * tenant isolation equivalent to PostgreSQL Row-Level Security (RLS).
 * The control_assessments and evidence_metadata statements also mirror the RESTRICTIVE program policy and fail closed: they see and
 * write only the rows of the `programId` they run in, a row with no program (not backfilled yet) is visible to nobody, and a statement
 * with no program context reads nothing and writes nothing (the backfill UPDATE is the one statement that adopts such rows).
 */
// `params` is positional and column-typed by the emulated statements below, hence the loose element type.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function executeInMemoryWithTenant(tenantId: string, text: string, params: any[], programId?: string): pg.QueryResult {
  const normalized = text.trim();
  // The program policy: no program context sees nothing, and a row without a program (legacy, not backfilled) belongs to nobody here
  const inProgram = (rowProgram: string | null | undefined): boolean => programId !== undefined && typeof rowProgram === 'string' && rowProgram === programId;

  // 0. Backfill: UPDATE control_assessments | evidence_metadata SET program_id = $1 WHERE tenant_id = $2 AND program_id IS NULL
  // Under the policy it only sees the legacy rows (which map to the tenant's default program) when it runs in that program, and only
  // writes that program: any other context touches 0 rows.
  const backfill = /^UPDATE\s+(control_assessments|evidence_metadata)\s+SET\s+program_id\s*=\s*\$1\s+WHERE\s+tenant_id\s*=\s*\$2\s+AND\s+program_id\s+IS\s+NULL/i.exec(normalized);
  if (backfill) {
    let count = 0;
    if (programId !== undefined && params[0] === programId && params[1] === tenantId && typeof params[0] === 'string') {
      if (backfill[1].toLowerCase() === 'control_assessments') {
        for (const [key, item] of [...memoryControls.entries()]) {
          if (item.tenant_id !== tenantId || item.program_id !== null) continue;
          const nextKey = controlKey(tenantId, params[0], item.control_id);
          if (memoryControls.has(nextKey)) continue; // the (tenant, program, control) key is unique
          memoryControls.delete(key);
          memoryControls.set(nextKey, { ...item, program_id: params[0] });
          count++;
        }
      } else {
        for (const item of memoryEvidence.values()) {
          if (item.tenant_id !== tenantId || item.program_id !== null) continue;
          item.program_id = params[0];
          count++;
        }
      }
    }
    return { rows: [], command: 'UPDATE', rowCount: count, oid: 0, fields: [] };
  }

  // 0b. DELETE FROM control_assessments WHERE tenant_id = $1 AND program_id = $2 (what the ON DELETE CASCADE of a deleted program does)
  if (/^DELETE\s+FROM\s+control_assessments\s+WHERE\s+tenant_id\s*=\s*\$1\s+AND\s+program_id\s*=\s*\$2/i.test(normalized)) {
    let count = 0;
    if (programId !== undefined && params[0] === tenantId && params[1] === programId) {
      for (const [key, item] of [...memoryControls.entries()]) {
        if (item.tenant_id !== tenantId || item.program_id !== params[1]) continue;
        memoryControls.delete(key);
        count++;
      }
    }
    return { rows: [], command: 'DELETE', rowCount: count, oid: 0, fields: [] };
  }

  // 1. SELECT from control_assessments
  if (/SELECT\s+.*FROM\s+control_assessments/i.test(normalized)) {
    const rows: InMemoryControl[] = [];
    for (const item of memoryControls.values()) {
      // RLS filter: strictly match app.current_tenant_id and app.current_program_id
      if (item.tenant_id === tenantId && inProgram(item.program_id)) {
        rows.push(item);
      }
    }
    return {
      rows,
      command: 'SELECT',
      rowCount: rows.length,
      oid: 0,
      fields: [],
    };
  }

  // 2. UPSERT into control_assessments
  if (/INSERT\s+INTO\s+control_assessments/i.test(normalized)) {
    // params: [tenant_id, control_id, status, implementation_notes, responsible_role, updated_by, program_id?] (program_id is LAST)
    const rowTenantId = params[0];
    const rowProgram: string | null = params[6] ?? null;
    // RLS WITH CHECK validation: cannot insert for another tenant or another program, nor without a program context at all
    if (rowTenantId !== tenantId || programId === undefined || rowProgram !== programId) {
      return { rows: [], command: 'INSERT', rowCount: 0, oid: 0, fields: [] };
    }
    const controlId = params[1];
    // The unique key is (tenant_id, program_id, control_id): the same control id is one row per program, never shared between them
    const key = controlKey(tenantId, rowProgram, controlId);
    const existing = memoryControls.get(key);
    // NULL means keep, like COALESCE(..., control_assessments.<col>) in the PostgreSQL statement
    const status = params[2] || existing?.status || 'NOT_STARTED';
    const notes = params[3] ?? existing?.implementation_notes ?? '';
    const role = params[4] || existing?.responsible_role || 'IT / Security Lead';
    const updatedBy = params[5] || 'System';

    const record: InMemoryControl = {
      id: existing?.id || `ctrl_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      tenant_id: tenantId,
      control_id: controlId,
      status,
      implementation_notes: notes,
      responsible_role: role,
      program_id: rowProgram,
      tags: existing?.tags || [],
      updated_by: updatedBy,
      updated_at: nextStamp(existing?.updated_at),
    };

    memoryControls.set(key, record);

    return {
      rows: [record],
      command: 'INSERT',
      rowCount: 1,
      oid: 0,
      fields: [],
    };
  }

  // 3. SELECT from evidence_metadata
  if (/SELECT\s+.*FROM\s+evidence_metadata/i.test(normalized)) {
    // Check if looking up single evidence ID (e.g. WHERE id = $1 AND tenant_id = $2 or WHERE id = $1)
    if (/\bid\s*=\s*\$1\b/i.test(normalized) && !/\btenant_id\s*=\s*\$1\b/i.test(normalized)) {
      const targetId = params[0];
      const item = memoryEvidence.get(targetId);
      // RLS check: only return if tenant_id matches active tenant!
      if (item && item.tenant_id === tenantId && inProgram(item.program_id)) {
        return { rows: [item], command: 'SELECT', rowCount: 1, oid: 0, fields: [] };
      }
      // Isolated from other tenant -> returns empty (404)
      return { rows: [], command: 'SELECT', rowCount: 0, oid: 0, fields: [] };
    }

    const rows: InMemoryEvidence[] = [];
    for (const item of memoryEvidence.values()) {
      if (item.tenant_id === tenantId && inProgram(item.program_id)) {
        rows.push(item);
      }
    }
    rows.sort((a, b) => new Date(b.uploaded_at).getTime() - new Date(a.uploaded_at).getTime());

    return {
      rows,
      command: 'SELECT',
      rowCount: rows.length,
      oid: 0,
      fields: [],
    };
  }

  // 3b. DELETE FROM evidence_metadata WHERE tenant_id = $1 AND (id = $2 OR starts_with(id, $3::text)) AND (program_id = $4 OR ...) RETURNING id, gcs_path
  // $3 is null for an inherited copy (starts_with(id, NULL) matches nothing). Same program policy as the SELECT: other programs match 0 rows.
  if (/^DELETE\s+FROM\s+evidence_metadata\s+WHERE\s+tenant_id\s*=\s*\$1\s+AND\s+\(id\s*=\s*\$2\s+OR\s+starts_with\(id,\s*\$3(::text)?\)\)/i.test(normalized)) {
    const rows: Array<{ id: string; gcs_path: string }> = [];
    if (programId !== undefined && params[0] === tenantId) {
      for (const [key, item] of [...memoryEvidence.entries()]) {
        if (item.tenant_id !== tenantId || !inProgram(item.program_id)) continue;
        if (item.id !== params[1] && !(typeof params[2] === 'string' && item.id.startsWith(params[2]))) continue;
        memoryEvidence.delete(key);
        rows.push({ id: item.id, gcs_path: item.gcs_path });
      }
    }
    return { rows, command: 'DELETE', rowCount: rows.length, oid: 0, fields: [] };
  }

  // 3c. UPDATE evidence_metadata SET file_size = $1, file_hash = $2, gcs_path = $3, sync_status = $4 WHERE id = $5 AND tenant_id = $6 AND (program_id = $7 OR program_id IS NULL)
  // (the upload PUT). Same program policy as the SELECT/DELETE: only a row of the active tenant and program is written; otherwise 0 rows.
  if (/^UPDATE\s+evidence_metadata\s+SET\s+file_size\s*=\s*\$1\s*,\s*file_hash\s*=\s*\$2\s*,\s*gcs_path\s*=\s*\$3\s*,\s*sync_status\s*=\s*\$4\s+WHERE\s+id\s*=\s*\$5\s+AND\s+tenant_id\s*=\s*\$6/i.test(normalized)) {
    const item = memoryEvidence.get(params[4]);
    if (item && item.id === params[4] && item.tenant_id === tenantId && params[5] === tenantId && inProgram(item.program_id)) {
      item.file_size = params[0];
      item.file_hash = params[1];
      item.gcs_path = params[2];
      item.sync_status = params[3];
      return { rows: [], command: 'UPDATE', rowCount: 1, oid: 0, fields: [] };
    }
    return { rows: [], command: 'UPDATE', rowCount: 0, oid: 0, fields: [] };
  }

  // 3d. UPDATE evidence_metadata SET file_size = $1, file_hash = $2 WHERE tenant_id = $3 AND starts_with(id, $4) AND (program_id = $5 OR program_id IS NULL)
  // (the upload PUT writing the verified size and hash onto the cross-framework copies of the record). Same program policy as the DELETE.
  if (/^UPDATE\s+evidence_metadata\s+SET\s+file_size\s*=\s*\$1\s*,\s*file_hash\s*=\s*\$2\s+WHERE\s+tenant_id\s*=\s*\$3\s+AND\s+starts_with\(id,\s*\$4(::text)?\)/i.test(normalized)) {
    let updated = 0;
    if (programId !== undefined && params[2] === tenantId && typeof params[3] === 'string') {
      for (const item of memoryEvidence.values()) {
        if (item.tenant_id !== tenantId || !inProgram(item.program_id) || !item.id.startsWith(params[3])) continue;
        item.file_size = params[0];
        item.file_hash = params[1];
        updated++;
      }
    }
    return { rows: [], command: 'UPDATE', rowCount: updated, oid: 0, fields: [] };
  }

  // 4. INSERT into evidence_metadata (with Cross-Framework Evidence Inheritance)
  if (/INSERT\s+INTO\s+evidence_metadata/i.test(normalized)) {
    // A statement that names the program_id column passes it as its LAST parameter; the slots before it keep their meaning.
    const hasProgramColumn = /\bprogram_id\b/i.test(normalized);
    const rowProgram: string | null = hasProgramColumn ? (params[params.length - 1] ?? null) : null;
    const slots = hasProgramColumn ? params.length - 1 : params.length;
    const id = params[0];
    const rowTenantId = params[1];
    const controlId = params[2];
    // RLS WITH CHECK validation
    if (rowTenantId !== tenantId) {
      throw new Error(`Row-Level Security violation: tenant ${tenantId} cannot write record for tenant ${rowTenantId}`);
    }
    if (programId === undefined) {
      throw new Error('Row-Level Security violation: evidence_metadata cannot be written without a program context');
    }
    if (rowProgram !== programId) {
      throw new Error(`Row-Level Security violation: program ${programId} cannot write record for program ${rowProgram}`);
    }

    const isInherited = /'inherited'/i.test(normalized);
    const sync_status = isInherited ? 'inherited' : (slots > 10 ? params[8] : 'local_storage');
    const description = slots > 10 ? params[9] : params[8] || '';
    const uploaded_by = slots > 10 ? params[10] : params[9] || 'Assessor';

    const record: InMemoryEvidence = {
      id,
      tenant_id: tenantId,
      control_id: controlId,
      file_name: params[3],
      file_size: params[4],
      mime_type: params[5],
      gcs_path: params[6],
      file_hash: params[7],
      sync_status,
      description,
      uploaded_by,
      uploaded_at: new Date().toISOString(),
      program_id: rowProgram,
    };

    memoryEvidence.set(id, record);

    // Cross-Framework Evidence Inheritance:
    // Automatically link upload with mapped controls (e.g., AC.L1-3.1.1 -> NIST AC-2 & SOC 2 CC6.1)
    if (!isInherited && !isInheritedEvidenceCopy(id)) {
      const mappedControlIds = getEquivalentControlIds(controlId);
      for (const mappedId of mappedControlIds) {
        const inhId = inheritedCopyId(id, mappedId);
        if (!memoryEvidence.has(inhId)) {
          const inhRecord: InMemoryEvidence = {
            id: inhId,
            tenant_id: tenantId,
            control_id: mappedId,
            file_name: params[3],
            file_size: params[4],
            mime_type: params[5],
            gcs_path: params[6],
            file_hash: params[7],
            sync_status: 'inherited',
            description: `[Inherited from ${controlId}] ${description}`,
            uploaded_by,
            uploaded_at: new Date().toISOString(),
            program_id: rowProgram, // an inherited copy lives in the program of the upload
          };
          memoryEvidence.set(inhId, inhRecord);
        }
      }
    }

    return {
      rows: [record],
      command: 'INSERT',
      rowCount: 1,
      oid: 0,
      fields: [],
    };
  }

  // 6. tenant_users: upsert (INSERT ... ON CONFLICT (user_id, tenant_id) DO UPDATE)
  if (/INSERT\s+INTO\s+tenant_users/i.test(normalized)) {
    // params: [user_id, user_email, user_name, tenant_id, role]
    const [userId, email, name, rowTenantId, role] = params;
    if (rowTenantId !== tenantId) {
      throw new Error(`Row-Level Security violation: tenant ${tenantId} cannot write membership for tenant ${rowTenantId}`);
    }
    const key = `${tenantId}__${userId}`;
    const existing = memoryTenantUsers.get(key);
    const now = new Date().toISOString();
    const record: InMemoryTenantUser = {
      ...existing, // a role change keeps the membership profile (the pg upsert leaves those columns alone)
      id: existing?.id || `tu_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      user_id: userId,
      user_email: email,
      user_name: name,
      tenant_id: tenantId,
      role,
      created_at: existing?.created_at || now,
      updated_at: now,
      // Owner-level memberships never carry an expiry: a promotion clears it (the pg upsert does the same in its CASE).
      access_expires_on: isOwnerLevel(role) ? null : existing?.access_expires_on ?? null,
    };
    memoryTenantUsers.set(key, record);
    return { rows: [record], command: 'INSERT', rowCount: 1, oid: 0, fields: [] };
  }

  // 6b. tenant_users: DELETE (RLS: only the active tenant's row); params: [tenant_id, user_id]
  if (/DELETE\s+FROM\s+tenant_users/i.test(normalized)) {
    const removed = params[0] === tenantId && memoryTenantUsers.delete(`${tenantId}__${params[1]}`);
    return { rows: [], command: 'DELETE', rowCount: removed ? 1 : 0, oid: 0, fields: [] };
  }

  // 7. tenant_users: SELECT (RLS: only the active tenant's rows; optional user_id filter in params[0])
  if (/FROM\s+tenant_users/i.test(normalized)) {
    const filterUser = /user_id\s*=\s*\$1/i.test(normalized) ? params[0] : undefined;
    const rows = [...memoryTenantUsers.values()]
      .filter((r) => r.tenant_id === tenantId && (filterUser === undefined || r.user_id === filterUser))
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
    return { rows, command: 'SELECT', rowCount: rows.length, oid: 0, fields: [] };
  }

  // 5. SELECT from control_mappings
  if (/SELECT\s+.*FROM\s+control_mappings/i.test(normalized)) {
    return {
      rows: CANONICAL_CONTROL_MAPPINGS.map(m => ({
        id: m.id,
        source_framework: m.sourceFramework,
        source_control_id: m.sourceControlId,
        target_framework: m.targetFramework,
        target_control_id: m.targetControlId,
        mapping_type: m.mappingType,
        notes: m.notes || '',
        provenance: m.provenance || '',
      })),
      command: 'SELECT',
      rowCount: CANONICAL_CONTROL_MAPPINGS.length,
      oid: 0,
      fields: [],
    };
  }

  return { rows: [], command: 'SELECT', rowCount: 0, oid: 0, fields: [] };
}

/** The schema uses ON DELETE SET NULL (column list), which needs PostgreSQL 15+. Throws a clear message on anything older or unreadable. */
export function assertSupportedPostgresVersion(num: unknown, text: unknown): void {
  const n = parseInt(String(num), 10);
  if (!Number.isFinite(n) || n < 150000) {
    throw new Error('PBC-GRC requires PostgreSQL 15 or later; found ' + (typeof text === 'string' && text ? text : 'unknown'));
  }
}

/** Whether the connected role bypasses row-level security. A missing row means we cannot tell: ok. */
export function assessDatabaseRole(
  row: { rolsuper: boolean; rolbypassrls: boolean } | undefined,
  _env: NodeJS.ProcessEnv = process.env,
): { ok: boolean; message: string | null } {
  if (!row) return { ok: true, message: null };
  const flags: string[] = [];
  if (row.rolsuper) flags.push('SUPERUSER');
  if (row.rolbypassrls) flags.push('BYPASSRLS');
  if (flags.length === 0) return { ok: true, message: null };
  return {
    ok: false,
    message: `The database role is SUPERUSER/BYPASSRLS (${flags.join(' and ')}): row-level security would be bypassed and tenants would not be isolated. Connect as the application role (see docs/ON_PREM_DATABASE.md).`,
  };
}

/** True once initDb has completed (health answers 503 'starting' until then: the server listens before init). */
export function isDbReady(): boolean {
  return dbReady;
}

/**
 * Initializes database schema with RLS policies if connected to a live PostgreSQL database
 */
export async function initDb(): Promise<void> {
  if (isMemoryMode()) {
    console.warn('[Database] DB_MODE=memory: using the in-memory store. Data is NOT persisted and PostgreSQL RLS is NOT in effect.');
    dbReady = true;
    return;
  }
  await checkDatabaseConnection(); // rejects if PostgreSQL is unreachable

  const client = await pool.connect();
  try {
    const ver = await client.query("SELECT current_setting('server_version_num') AS num, current_setting('server_version') AS version");
    assertSupportedPostgresVersion(ver.rows[0]?.num, ver.rows[0]?.version);

    // A SUPERUSER / BYPASSRLS role skips every row-level security policy: refused in production, a warning elsewhere.
    const roleRes = await client.query('SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user');
    const roleCheck = assessDatabaseRole(roleRes.rows[0]);
    if (!roleCheck.ok && roleCheck.message) {
      if (!isNonProductionEnv()) {
        console.error('[FATAL] ' + roleCheck.message);
        throw new Error(roleCheck.message);
      }
      console.warn('[Startup] ' + roleCheck.message + ' (refused unless NODE_ENV is development or test)');
    }

    // Tables, ENABLE + FORCE ROW LEVEL SECURITY, and tenant-isolation policies (see server/schema.ts). The schema's own warnings
    // (a table still waiting for the program_id backfill, ssp_documents kept because it holds rows) name tables only: show them here,
    // where the operator looks, not just in the PostgreSQL log.
    const onNotice = (n: { severity?: string; message?: string }) => {
      if (n.severity === 'WARNING') console.warn(`[PostgreSQL] ${n.message}`);
    };
    client.on('notice', onNotice);
    try {
      await client.query(buildSchemaSql());
    } finally {
      client.off('notice', onNotice);
    }

    // Seed canonical control mappings if not present
    for (const m of CANONICAL_CONTROL_MAPPINGS) {
      await client.query(
        `INSERT INTO control_mappings (id, source_framework, source_control_id, target_framework, target_control_id, mapping_type, notes, provenance)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (source_framework, source_control_id, target_framework, target_control_id) DO UPDATE
           SET mapping_type = EXCLUDED.mapping_type, notes = EXCLUDED.notes, provenance = EXCLUDED.provenance`,
        [m.id, m.sourceFramework, m.sourceControlId, m.targetFramework, m.targetControlId, m.mappingType, m.notes || '', m.provenance || '']
      );
    }

    console.log('[PostgreSQL] Database schema, control mappings, and RLS policies verified.');
    dbReady = true;
  } catch (err: unknown) {
    throw new Error(`Failed to initialise the database schema: ${errorMessage(err)}`);
  } finally {
    client.release();
  }
}


/** A membership could not be read or written. The message is the SQL state code only: it never carries ids or data. */
export class MembershipUnavailableError extends Error {
  constructor(cause?: unknown) {
    const code = (cause as { code?: unknown } | undefined)?.code;
    super(typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code) ? code : 'no SQL state');
    this.name = 'MembershipUnavailableError';
  }
}

let membershipReadsFail = false;
/** Test hook (memory mode only): while on, membership lookups and member changes fail as they would with the database down. */
export function __failMembershipReadsForTests(on: boolean): void {
  membershipReadsFail = on;
}

/**
 * The user's membership row in the tenant, or null when there is none. Works against PostgreSQL and the in-memory fallback.
 * Throws MembershipUnavailableError when the table cannot be read: "could not look" is never answered as "not a member".
 */
async function findTenantMember(userId: string, tenantId: string): Promise<{ role: unknown; access_expires_on?: unknown } | null> {
  if (!userId || !tenantId) return null;
  if (isMemoryMode()) {
    if (membershipReadsFail) throw new MembershipUnavailableError();
    return memoryTenantUsers.get(`${tenantId}__${userId}`) ?? null;
  }
  try {
    const result = await queryWithTenant(
      tenantId,
      'SELECT role, access_expires_on FROM tenant_users WHERE user_id = $1 AND tenant_id = $2 LIMIT 1',
      [userId, tenantId]
    );
    return result.rows[0] ?? null;
  } catch (err: unknown) {
    throw new MembershipUnavailableError(err);
  }
}

/** The user's role in the tenant from tenant_users, or null if there is no (valid) membership row. */
export async function getTenantRole(userId: string, tenantId: string): Promise<TenantRole | null> {
  const member = await findTenantMember(userId, tenantId);
  return member && isTenantRole(member.role) ? member.role : null;
}

/**
 * A stored expiry date as 'YYYY-MM-DD', or null when there is none. node-pg parses a DATE column as LOCAL midnight, so a Date is read with
 * the local getters (an ISO string would shift the day west of UTC). A string keeps its first 10 characters. Anything else (an invalid
 * Date, another type) comes back as a marker that is not a date, which membershipExpired treats as expired: it fails closed.
 */
function dateOnly(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return 'invalid';
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${String(v.getFullYear()).padStart(4, '0')}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`;
  }
  if (typeof v === 'string') return v.slice(0, 10);
  return 'invalid';
}

let membershipClock: (() => number) | null = null;
/** The time the membership expiry is judged against (UTC milliseconds). Tests replace it; nothing else does. */
export const membershipNowMs = (): number => (membershipClock ? membershipClock() : Date.now());
export function __setMembershipClockForTests(fn: (() => number) | null): void {
  membershipClock = fn;
}

export type ActiveMembership = { status: 'active'; role: TenantRole } | { status: 'expired'; expiredOn: string };

/**
 * The membership as the per-request check sees it: active with the role, expired (the access expiry date has passed), or null when there is
 * no row or the role is not valid. Throws MembershipUnavailableError when the table cannot be read (fails closed). One query. getTenantRole
 * stays raw: member management must still see an expired row.
 */
export async function getActiveTenantMembership(userId: string, tenantId: string, nowMs: number = membershipNowMs()): Promise<ActiveMembership | null> {
  const member = await findTenantMember(userId, tenantId);
  if (!member || !isTenantRole(member.role)) return null;
  const expiresOn = dateOnly(member.access_expires_on);
  if (membershipExpired(expiresOn, nowMs)) return { status: 'expired', expiredOn: expiresOn ?? '' };
  return { status: 'active', role: member.role };
}

/** The membership profile fields (issues #258, #259) of one tenant_users row. */
export interface MemberProfile {
  accessExpiresOn: string | null;
  affiliation: Affiliation | null;
  usPerson: UsPerson | null;
  usPersonRecordedAt: string | null;
  usPersonRecordedBy: string | null;
  primaryContact: boolean;
}

export interface TenantMember {
  id: string;
  userId: string;
  email: string;
  name: string;
  tenantId: string;
  role: TenantRole;
  createdAt: string;
  updatedAt: string;
  /** Never spread into a response for the read roles: routes pick from it (see GET /:tenantId/members). */
  profile: MemberProfile;
}

function mapMemberProfile(row: pg.QueryResultRow): MemberProfile {
  const recordedAt = row.us_person_recorded_at ? new Date(row.us_person_recorded_at) : null;
  return {
    accessExpiresOn: dateOnly(row.access_expires_on),
    affiliation: isAffiliation(row.affiliation) ? row.affiliation : null,
    usPerson: isUsPerson(row.us_person) ? row.us_person : null,
    usPersonRecordedAt: recordedAt && !Number.isNaN(recordedAt.getTime()) ? recordedAt.toISOString() : null,
    usPersonRecordedBy: typeof row.us_person_recorded_by === 'string' ? row.us_person_recorded_by : null,
    primaryContact: row.is_primary_contact === true,
  };
}

function mapMemberRow(row: pg.QueryResultRow): TenantMember {
  return {
    profile: mapMemberProfile(row),
    id: row.id,
    userId: row.user_id,
    email: row.user_email,
    name: row.user_name,
    tenantId: row.tenant_id,
    role: row.role,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

/** Inserts the member, or updates their role/contact details if they already belong to the tenant. */
export async function upsertTenantMember(
  tenantId: string,
  member: { userId: string; email: string; name: string; role: TenantRole }
): Promise<TenantMember> {
  const result = await queryWithTenant(tenantId, UPSERT_MEMBER, [member.userId, member.email, member.name, tenantId, member.role]);
  return mapMemberRow(result.rows[0]);
}

const OWNER_LEVEL_SQL = OWNER_LEVEL_ROLES.map((r) => `'${r}'`).join(', ');

const UPSERT_MEMBER = `INSERT INTO tenant_users (user_id, user_email, user_name, tenant_id, role)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (user_id, tenant_id) DO UPDATE
       SET user_email = EXCLUDED.user_email, user_name = EXCLUDED.user_name, role = EXCLUDED.role, updated_at = NOW(),
           access_expires_on = CASE WHEN EXCLUDED.role IN (${OWNER_LEVEL_SQL}) THEN NULL ELSE tenant_users.access_expires_on END
     RETURNING *`;

/** Serializes a tenant's member changes until the transaction ends (tenant_users has no tenants row to lock through a foreign key). */
export const lockTenantMembers = (c: pg.PoolClient, tenantId: string): Promise<pg.QueryResult> =>
  c.query('SELECT pg_advisory_xact_lock(hashtext($1::text), hashtext($2::text))', ['tenant_members', tenantId]);

export type MembersRun = (text: string, params: SqlParam[]) => Promise<pg.QueryResult>;
const memoryMemberQueues = new Map<string, Promise<unknown>>(); // by tenant id

/** Who asks for a member change. `role` is the request's role; with `fromMembership` it is read again under the member lock. */
export interface MemberCaller { userId: string; role: TenantRole; fromMembership: boolean }

/** The caller's role now; null when their membership is gone. A role from a token claim has no row to read again. */
const callerRoleNow = (caller: MemberCaller, stored: unknown): TenantRole | null =>
  !caller.fromMembership ? caller.role : isTenantRole(stored) ? stored : null;

/**
 * Runs `fn` as the only member change of the tenant, so what it reads still holds when it writes: one PostgreSQL transaction under the
 * tenant's advisory lock, or a per-tenant queue in memory mode. Any failure is a MembershipUnavailableError, and nothing is committed;
 * an error `passThrough` accepts (a refusal `fn` throws on purpose) reaches the caller as it is.
 */
async function membersTransaction<T>(tenantId: string, fn: (run: MembersRun) => Promise<T>, passThrough?: (err: unknown) => boolean): Promise<T> {
  const failure = (err: unknown) => (err instanceof MembershipUnavailableError || passThrough?.(err) ? err : new MembershipUnavailableError(err));
  if (isMemoryMode()) {
    const step = async (): Promise<T> => {
      if (membershipReadsFail) throw new MembershipUnavailableError();
      return fn((text, params) => queryWithTenant(tenantId, text, params));
    };
    const next = (memoryMemberQueues.get(tenantId) ?? Promise.resolve()).then(step, step);
    memoryMemberQueues.set(tenantId, next.catch(() => undefined));
    return next.catch((err: unknown) => {
      throw failure(err);
    });
  }
  let client: pg.PoolClient | null = null;
  try {
    const c = await pool.connect();
    client = c;
    await c.query('BEGIN');
    await c.query('SELECT set_config($1, $2, true)', ['app.current_tenant_id', tenantId]);
    await lockTenantMembers(c, tenantId);
    const result = await fn((text, params) => c.query(text, params));
    await c.query('COMMIT');
    return result;
  } catch (err: unknown) {
    await client?.query('ROLLBACK').catch(() => undefined);
    throw failure(err);
  } finally {
    client?.release();
  }
}

/**
 * Runs `fn` under the tenant's member lock with the `caller`'s role read again there (null without a `caller`, or when their membership
 * is gone), for writes outside tenant_users that a member change must not overtake. `run` is in the tenant's context; errors as in
 * membersTransaction.
 */
export function withMemberCaller<T>(
  tenantId: string,
  caller: MemberCaller | undefined,
  fn: (callerRole: TenantRole | null, run: MembersRun) => Promise<T>,
  passThrough?: (err: unknown) => boolean
): Promise<T> {
  return membersTransaction(
    tenantId,
    async (run) => {
      const own = caller?.fromMembership ? await run('SELECT role FROM tenant_users WHERE user_id = $1 AND tenant_id = $2', [caller.userId, tenantId]) : null;
      return fn(caller ? callerRoleNow(caller, own?.rows[0]?.role) : null, run);
    },
    passThrough
  );
}

/**
 * The tenant's member rows as a member change sees them: the named one and its (valid) role, the caller's role now (null without a `caller`
 * or a membership), and, when the named one is a Tenant Owner, how many OTHER Tenant Owners can sign in.
 */
async function readMembersForChange(
  run: MembersRun,
  tenantId: string,
  userId: string,
  caller?: MemberCaller
): Promise<{ row: pg.QueryResultRow | undefined; role: TenantRole | null; otherOwners: number; callerRole: TenantRole | null }> {
  const { rows } = await run('SELECT * FROM tenant_users WHERE tenant_id = $1', [tenantId]);
  const row = rows.find((r) => r.user_id === userId);
  const role = row && isTenantRole(row.role) ? row.role : null;
  let otherOwners = 0;
  if (role === 'TENANT_OWNER') {
    const others = rows.filter((r) => r.role === 'TENANT_OWNER' && r.user_id !== userId).map((r) => String(r.user_id));
    const blocked = await listBlockedAccountIds(others, run);
    otherOwners = others.filter((id) => !blocked.has(id)).length;
  }
  return { row, role, otherOwners, callerRole: caller ? callerRoleNow(caller, rows.find((r) => r.user_id === caller.userId)?.role) : null };
}

/**
 * Adds a member or changes their role, deciding and writing in one step. An existing member keeps the stored email and name: a role change is
 * not a way to relabel a person (#458). `allowed` judges the member's current role (null: not a member) and
 * the `caller`'s role now (null without a `caller`); a caller who is no longer a member is refused; the last Tenant Owner who can sign in
 * cannot be demoted. `clearedExpiry` is the access expiry date a promotion to an owner-level role removed.
 */
export function saveTenantMember(
  tenantId: string,
  member: { userId: string; email: string; name: string; role: TenantRole },
  allowed: (current: TenantRole | null, callerRole: TenantRole | null) => boolean,
  caller?: MemberCaller
): Promise<
  | { ok: true; member: TenantMember; previousRole: TenantRole | null; clearedExpiry: string | null }
  | { ok: false; reason: 'caller_not_member' }
  | { ok: false; reason: 'forbidden' | 'last_owner'; currentRole: TenantRole | null; callerRole: TenantRole | null }
> {
  return membersTransaction(tenantId, async (run) => {
    const { row, role: previousRole, otherOwners, callerRole } = await readMembersForChange(run, tenantId, member.userId, caller);
    if (caller && !callerRole) return { ok: false, reason: 'caller_not_member' } as const;
    if (!allowed(previousRole, callerRole)) return { ok: false, reason: 'forbidden', currentRole: previousRole, callerRole } as const;
    if (previousRole === 'TENANT_OWNER' && member.role !== 'TENANT_OWNER' && otherOwners === 0) return { ok: false, reason: 'last_owner', currentRole: previousRole, callerRole } as const;
    // An owner-level role never carries an expiry: a promotion clears it (the upsert does that).
    const clearedExpiry = isOwnerLevel(member.role) && previousRole && !isOwnerLevel(previousRole) ? dateOnly(row?.access_expires_on) : null;
    const written = await run(UPSERT_MEMBER, [member.userId, row?.user_email ?? member.email, row?.user_name ?? member.name, tenantId, member.role]);
    return { ok: true, member: mapMemberRow(written.rows[0]), previousRole, clearedExpiry } as const;
  });
}

/**
 * Removes a member, deciding and deleting in one step. `allowed` judges the member's current role and the `caller`'s role now (null without a
 * `caller`); a caller who is no longer a member is refused; the last Tenant Owner who can sign in cannot be removed.
 */
export function removeTenantMember(
  tenantId: string,
  userId: string,
  allowed: (current: TenantRole, callerRole: TenantRole | null) => boolean,
  caller?: MemberCaller
): Promise<
  | { ok: true; previousRole: TenantRole }
  | { ok: false; reason: 'caller_not_member' | 'not_found' }
  | { ok: false; reason: 'forbidden' | 'last_owner'; currentRole: TenantRole; callerRole: TenantRole | null }
> {
  return membersTransaction(tenantId, async (run) => {
    const { role, otherOwners, callerRole } = await readMembersForChange(run, tenantId, userId, caller);
    if (caller && !callerRole) return { ok: false, reason: 'caller_not_member' } as const;
    if (!role) return { ok: false, reason: 'not_found' } as const;
    if (!allowed(role, callerRole)) return { ok: false, reason: 'forbidden', currentRole: role, callerRole } as const;
    if (role === 'TENANT_OWNER' && otherOwners === 0) return { ok: false, reason: 'last_owner', currentRole: role, callerRole } as const;
    await run('DELETE FROM tenant_users WHERE tenant_id = $1 AND user_id = $2', [tenantId, userId]);
    return { ok: true, previousRole: role } as const;
  });
}

export class PrimaryContactConflictError extends Error {
  constructor() {
    super('Another member was made the primary contact at the same time');
    this.name = 'PrimaryContactConflictError';
  }
}

export interface MemberProfilePatch {
  accessExpiresOn?: string | null;
  affiliation?: Affiliation | null;
  usPerson?: UsPerson | null;
  primaryContact?: boolean;
}

/**
 * Changes the profile fields of one member (the caller has already checked who may change what). Only the keys present in `patch` change.
 * Naming a primary contact clears the flag on the previous one in the same transaction. An owner-level member never keeps an expiry (the
 * UPDATE clears it whatever the patch says). `usPerson` also records who set it and when. Returns the profile before and after and the role,
 * or null when the member does not exist. With a `guard` the caller's role is read again in the same step: when they are no longer a member,
 * or `allowed` says no, nothing is written and `refused` comes back with their role now and the member's role.
 * Throws PrimaryContactConflictError when a concurrent request named another primary contact.
 */
export async function updateTenantMemberProfile(
  tenantId: string,
  userId: string,
  patch: MemberProfilePatch,
  actorUserId: string,
  guard?: { caller: MemberCaller; allowed: (target: TenantRole, callerRole: TenantRole) => boolean }
): Promise<{ before: MemberProfile; after: MemberProfile; role: TenantRole } | { refused: true; callerRole: TenantRole | null; role: TenantRole } | null> {
  const refusal = (role: TenantRole, stored: unknown) => {
    if (!guard) return null;
    const callerRole = callerRoleNow(guard.caller, stored);
    return callerRole && guard.allowed(role, callerRole) ? null : ({ refused: true, callerRole, role } as const);
  };

  if (isMemoryMode()) {
    const key = `${tenantId}__${userId}`;
    const existing = memoryTenantUsers.get(key);
    if (!existing || !isTenantRole(existing.role)) return null;
    // No await between this check and the write below: nothing can change the caller's row in between.
    const refused = refusal(existing.role, guard && memoryTenantUsers.get(`${tenantId}__${guard.caller.userId}`)?.role);
    if (refused) return refused;
    const before = mapMemberProfile(existing);
    if (patch.primaryContact === true) {
      for (const [k, other] of memoryTenantUsers) {
        if (other.tenant_id === tenantId && other.user_id !== userId && other.is_primary_contact) memoryTenantUsers.set(k, { ...other, is_primary_contact: false });
      }
    }
    const next: InMemoryTenantUser = { ...existing };
    if ('accessExpiresOn' in patch) next.access_expires_on = isOwnerLevel(existing.role as TenantRole) ? null : patch.accessExpiresOn ?? null;
    if ('affiliation' in patch) next.affiliation = patch.affiliation ?? null;
    if ('usPerson' in patch) {
      next.us_person = patch.usPerson ?? null;
      next.us_person_recorded_by = patch.usPerson ? actorUserId : null;
      next.us_person_recorded_at = patch.usPerson ? new Date().toISOString() : null;
    }
    if (patch.primaryContact !== undefined) next.is_primary_contact = patch.primaryContact;
    memoryTenantUsers.set(key, next);
    return { before, after: mapMemberProfile(next), role: existing.role as TenantRole };
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT set_config($1, $2, true)', ['app.current_tenant_id', tenantId]);
    await lockTenantMembers(client, tenantId);
    const current = await client.query('SELECT * FROM tenant_users WHERE tenant_id = $1 AND user_id = $2 FOR UPDATE', [tenantId, userId]);
    if (current.rows.length === 0 || !isTenantRole(current.rows[0].role)) {
      await client.query('ROLLBACK');
      return null;
    }
    if (guard) {
      const own = guard.caller.fromMembership ? await client.query('SELECT role FROM tenant_users WHERE tenant_id = $1 AND user_id = $2', [tenantId, guard.caller.userId]) : null;
      const refused = refusal(current.rows[0].role, own?.rows[0]?.role);
      if (refused) {
        await client.query('ROLLBACK');
        return refused;
      }
    }
    const before = mapMemberProfile(current.rows[0]);
    const sets: string[] = [];
    const params: SqlParam[] = [tenantId, userId];
    const add = (sql: string, value: SqlParam) => {
      params.push(value);
      const n = params.length;
      sets.push(sql.replace('?', () => `$${n}`));
    };
    if ('accessExpiresOn' in patch) add(`access_expires_on = CASE WHEN role IN (${OWNER_LEVEL_SQL}) THEN NULL ELSE ?::date END`, patch.accessExpiresOn ?? null);
    if ('affiliation' in patch) add('affiliation = ?', patch.affiliation ?? null);
    if ('usPerson' in patch) {
      add('us_person = ?', patch.usPerson ?? null);
      add('us_person_recorded_by = ?', patch.usPerson ? actorUserId : null);
      sets.push(patch.usPerson ? 'us_person_recorded_at = NOW()' : 'us_person_recorded_at = NULL');
    }
    if (patch.primaryContact !== undefined) add('is_primary_contact = ?', patch.primaryContact);
    let row = current.rows[0];
    if (sets.length > 0) {
      if (patch.primaryContact === true) {
        await client.query('UPDATE tenant_users SET is_primary_contact = FALSE WHERE tenant_id = $1 AND user_id <> $2 AND is_primary_contact', [tenantId, userId]);
      }
      const updated = await client.query(`UPDATE tenant_users SET ${sets.join(', ')}, updated_at = NOW() WHERE tenant_id = $1 AND user_id = $2 RETURNING *`, params);
      row = updated.rows[0];
    }
    await client.query('COMMIT');
    return { before, after: mapMemberProfile(row), role: row.role as TenantRole };
  } catch (err: unknown) {
    await client.query('ROLLBACK').catch(() => undefined);
    if ((err as { code?: string })?.code === '23505') throw new PrimaryContactConflictError();
    throw err;
  } finally {
    client.release();
  }
}

/** All members of the tenant (RLS limits the query to the active tenant). */
export async function listTenantMembers(tenantId: string): Promise<TenantMember[]> {
  const result = await queryWithTenant(
    tenantId,
    'SELECT * FROM tenant_users WHERE tenant_id = $1 ORDER BY created_at ASC',
    [tenantId]
  );
  return result.rows.map(mapMemberRow);
}

export interface NewTenantInput {
  id: string;
  name: string;
  cageCode?: string;
  samStatus?: string;
  systemName: string;
  systemOwner: string;
  industry?: string;
  enabledFrameworks: string[];
  primaryFramework: string;
}

export interface TenantRecord {
  id: string;
  name: string;
  cageCode: string | null;
  samStatus: string;
  systemName: string;
  systemOwner: string;
  industry: string;
  enabledFrameworks: string[];
  primaryFramework: string;
  /** The enclave stack profile (issue #84); null until a tenant owner saves one. */
  stackProfile: EnclaveStackProfile | null;
  /** Issue #416: when a platform administrator suspended the organization; null while it is not suspended. */
  suspendedAt: string | null;
  createdAt: string;
}

export class TenantExistsError extends Error {
  constructor(tenantId: string) {
    super(`Tenant ${tenantId} already exists`);
    this.name = 'TenantExistsError';
  }
}

const memoryTenants = new Map<string, TenantRecord>();

function toTenantRecord(t: NewTenantInput, createdAt: string): TenantRecord {
  return {
    id: t.id,
    name: t.name,
    cageCode: t.cageCode ?? null,
    samStatus: t.samStatus ?? 'ACTIVE',
    systemName: t.systemName,
    systemOwner: t.systemOwner,
    industry: t.industry ?? 'Defense Industrial Base (DIB)',
    enabledFrameworks: t.enabledFrameworks,
    primaryFramework: t.primaryFramework,
    stackProfile: null,
    suspendedAt: null,
    createdAt,
  };
}

/**
 * Creates a tenant and makes `owner` its first TENANT_OWNER, atomically: on PostgreSQL both rows are written in
 * ONE transaction under the new tenant's RLS context, so a failure can never leave an ownerless tenant behind.
 * Throws TenantExistsError if the id is taken.
 */
export async function createTenantWithOwner(
  tenant: NewTenantInput,
  owner: { userId: string; email: string; name: string }
): Promise<{ tenant: TenantRecord; member: TenantMember }> {
  const tenantId = tenant.id;

  if (isMemoryMode()) {
    if (memoryTenants.has(tenantId)) throw new TenantExistsError(tenantId);
    const record = toTenantRecord(tenant, new Date().toISOString());
    memoryTenants.set(tenantId, record);
    const member = await upsertTenantMember(tenantId, { ...owner, role: 'TENANT_OWNER' });
    return { tenant: record, member };
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT set_config($1, $2, true)', ['app.current_tenant_id', tenantId]);

    const inserted = await client.query(
      `INSERT INTO tenants (id, name, cage_code, sam_status, system_name, system_owner, industry,
                            enabled_frameworks, primary_framework)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING created_at`,
      [
        tenantId, tenant.name, tenant.cageCode ?? null, tenant.samStatus ?? 'ACTIVE', tenant.systemName,
        tenant.systemOwner, tenant.industry ?? 'Defense Industrial Base (DIB)', tenant.enabledFrameworks,
        tenant.primaryFramework,
      ]
    );
    const memberRow = await client.query(
      `INSERT INTO tenant_users (user_id, user_email, user_name, tenant_id, role)
       VALUES ($1, $2, $3, $4, 'TENANT_OWNER') RETURNING *`,
      [owner.userId, owner.email, owner.name, tenantId]
    );
    await client.query('COMMIT');

    return {
      tenant: toTenantRecord(tenant, new Date(inserted.rows[0].created_at).toISOString()),
      member: mapMemberRow(memberRow.rows[0]),
    };
  } catch (err: unknown) {
    await client.query('ROLLBACK').catch(() => undefined);
    if ((err as { code?: string })?.code === '23505') throw new TenantExistsError(tenantId);
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Runs a query in USER context: `app.current_user_id` is set for the transaction (and no tenant), which is what the
 * tenant-discovery RLS policies key on. PostgreSQL only; there is no SQL emulation in DB_MODE=memory.
 */
export async function queryWithUser(userId: string, text: string, params: SqlParam[] = []): Promise<pg.QueryResult> {
  if (isMemoryMode()) throw new Error('queryWithUser requires PostgreSQL (DB_MODE=memory has no SQL emulation)');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT set_config($1, $2, true)', ['app.current_user_id', userId]);
    const res = await client.query(text, params);
    await client.query('COMMIT');
    return res;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

/** A tenant the user belongs to, with the user's role in it. */
export interface MyTenant extends Omit<TenantRecord, 'createdAt'> {
  createdAt: string | null;
  role: TenantRole;
  joinedAt: string;
  /** The user's own access expiry date ('YYYY-MM-DD', the last day of access in UTC), or null. */
  accessExpiresOn: string | null;
}

/**
 * Every tenant the user is a member of (tenant_users), with their role in each. Works with no tenant context:
 * on PostgreSQL the discovery RLS policies expose only this user's own membership rows and the tenants they
 * point at, so even a bug in this query cannot return anybody else's data.
 */
export async function listUserTenants(userId: string): Promise<MyTenant[]> {
  if (!userId) return [];

  if (isMemoryMode()) {
    return [...memoryTenantUsers.values()]
      .filter((m) => m.user_id === userId && isTenantRole(m.role))
      .map((m) => {
        const t = memoryTenants.get(m.tenant_id);
        return {
          id: m.tenant_id,
          name: t?.name ?? m.tenant_id,
          cageCode: t?.cageCode ?? null,
          samStatus: t?.samStatus ?? 'ACTIVE',
          systemName: t?.systemName ?? '',
          systemOwner: t?.systemOwner ?? '',
          industry: t?.industry ?? '',
          enabledFrameworks: t?.enabledFrameworks ?? [],
          primaryFramework: t?.primaryFramework ?? 'CMMC_L1',
          stackProfile: t?.stackProfile ?? null,
          suspendedAt: t?.suspendedAt ?? null,
          createdAt: t?.createdAt ?? null,
          role: m.role as TenantRole,
          joinedAt: m.created_at,
          accessExpiresOn: dateOnly(m.access_expires_on),
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  const res = await queryWithUser(
    userId,
    `SELECT tu.tenant_id, tu.role, tu.created_at AS joined_at, tu.access_expires_on,
            t.name, t.cage_code, t.sam_status, t.system_name, t.system_owner, t.industry,
            t.enabled_frameworks, t.primary_framework, t.stack_profile, t.suspended_at, t.created_at AS tenant_created_at
       FROM tenant_users tu
       LEFT JOIN tenants t ON t.id = tu.tenant_id
      WHERE tu.user_id = $1
      ORDER BY COALESCE(t.name, tu.tenant_id)`,
    [userId]
  );

  return res.rows
    .filter((r) => isTenantRole(r.role))
    .map((r) => ({
      id: r.tenant_id,
      name: r.name ?? r.tenant_id,
      cageCode: r.cage_code ?? null,
      samStatus: r.sam_status ?? 'ACTIVE',
      systemName: r.system_name ?? '',
      systemOwner: r.system_owner ?? '',
      industry: r.industry ?? '',
      enabledFrameworks: r.enabled_frameworks ?? [],
      primaryFramework: r.primary_framework ?? 'CMMC_L1',
      stackProfile: (r.stack_profile ?? null) as EnclaveStackProfile | null,
      suspendedAt: r.suspended_at ? new Date(r.suspended_at).toISOString() : null,
      createdAt: r.tenant_created_at ? new Date(r.tenant_created_at).toISOString() : null,
      role: r.role as TenantRole,
      joinedAt: new Date(r.joined_at).toISOString(),
      accessExpiresOn: dateOnly(r.access_expires_on),
    }));
}

export interface TenantSettingsPatch {
  name?: string;
  cageCode?: string;
  samStatus?: string;
  systemName?: string;
  systemOwner?: string;
  industry?: string;
  primaryFramework?: string;
  enabledFrameworks?: string[];
  stackProfile?: EnclaveStackProfile;
}

/** Keeps the framework settings consistent: the primary framework is always one of the enabled ones. */
function reconcileFrameworks(
  current: { primaryFramework: string; enabledFrameworks: string[] },
  patch: Pick<TenantSettingsPatch, 'primaryFramework' | 'enabledFrameworks'>
): { primaryFramework: string; enabledFrameworks: string[] } {
  let enabled = patch.enabledFrameworks ?? current.enabledFrameworks;
  let primary = patch.primaryFramework ?? current.primaryFramework;
  if (enabled.length === 0) enabled = [primary];
  if (!enabled.includes(primary)) {
    // An explicitly chosen primary is always honoured (and enabled); otherwise fall back to the first enabled one.
    if (patch.primaryFramework) enabled = [primary, ...enabled];
    else primary = enabled[0];
  }
  return { primaryFramework: primary, enabledFrameworks: [...new Set(enabled)] };
}

function rowToTenantRecord(row: pg.QueryResultRow): TenantRecord {
  return {
    id: row.id,
    name: row.name,
    cageCode: row.cage_code ?? null,
    samStatus: row.sam_status ?? 'ACTIVE',
    systemName: row.system_name,
    systemOwner: row.system_owner,
    industry: row.industry ?? '',
    enabledFrameworks: row.enabled_frameworks ?? [],
    primaryFramework: row.primary_framework ?? 'CMMC_L1',
    stackProfile: (row.stack_profile ?? null) as EnclaveStackProfile | null,
    suspendedAt: row.suspended_at ? new Date(row.suspended_at).toISOString() : null,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

/**
 * Updates the settings of a tenant the caller already has write access to (the route enforces that).
 * Runs under the tenant's RLS context, so it can only ever touch that tenant's row. The license tier is
 * deliberately not patchable. Returns null if the tenant row does not exist.
 */
export async function updateTenantSettings(tenantId: string, patch: TenantSettingsPatch): Promise<TenantRecord | null> {
  if (isMemoryMode()) {
    const current = memoryTenants.get(tenantId);
    if (!current) return null;
    const frameworks = reconcileFrameworks(current, patch);
    const next: TenantRecord = {
      ...current,
      name: patch.name ?? current.name,
      cageCode: patch.cageCode ?? current.cageCode,
      samStatus: patch.samStatus ?? current.samStatus,
      systemName: patch.systemName ?? current.systemName,
      systemOwner: patch.systemOwner ?? current.systemOwner,
      industry: patch.industry ?? current.industry,
      stackProfile: patch.stackProfile ?? current.stackProfile,
      ...frameworks,
    };
    memoryTenants.set(tenantId, next);
    return next;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT set_config($1, $2, true)', ['app.current_tenant_id', tenantId]);
    const existing = await client.query(
      'SELECT primary_framework, enabled_frameworks FROM tenants WHERE id = $1 FOR UPDATE',
      [tenantId]
    );
    if (existing.rows.length === 0) {
      await client.query('ROLLBACK');
      return null;
    }
    const frameworks = reconcileFrameworks(
      { primaryFramework: existing.rows[0].primary_framework, enabledFrameworks: existing.rows[0].enabled_frameworks ?? [] },
      patch
    );
    const res = await client.query(
      `UPDATE tenants SET
          name = COALESCE($2, name), cage_code = COALESCE($3, cage_code), sam_status = COALESCE($4, sam_status),
          system_name = COALESCE($5, system_name), system_owner = COALESCE($6, system_owner),
          industry = COALESCE($7, industry), primary_framework = $8, enabled_frameworks = $9,
          stack_profile = COALESCE($10::jsonb, stack_profile), updated_at = NOW()
        WHERE id = $1
        RETURNING *`,
      [
        tenantId, patch.name ?? null, patch.cageCode ?? null, patch.samStatus ?? null, patch.systemName ?? null,
        patch.systemOwner ?? null, patch.industry ?? null, frameworks.primaryFramework, frameworks.enabledFrameworks,
        patch.stackProfile ? JSON.stringify(patch.stackProfile) : null,
      ]
    );
    await client.query('COMMIT');
    return rowToTenantRecord(res.rows[0]);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** In-memory store only: the display name of a tenant (used by the invitation preview in DB_MODE=memory). */
export function getMemoryTenantName(tenantId: string): string | null {
  return memoryTenants.get(tenantId)?.name ?? null;
}

/** The framework policy of a tenant: its primary framework and every framework it is licensed for. */
export interface TenantFrameworkPolicy {
  primaryFramework: string;
  enabledFrameworks: string[];
}

export function getMemoryTenantFrameworkPolicy(tenantId: string): TenantFrameworkPolicy | null {
  const t = memoryTenants.get(tenantId);
  return t ? { primaryFramework: t.primaryFramework, enabledFrameworks: t.enabledFrameworks } : null;
}

/**
 * The framework policy of a tenant, or null when there is no tenant record (dev fallback / unknown tenant). Runs under the
 * tenant's RLS context. Used to enforce framework segregation: a tenant only serves the frameworks it has enabled.
 */
export async function getTenantFrameworkPolicy(tenantId: string): Promise<TenantFrameworkPolicy | null> {
  if (isMemoryMode()) return getMemoryTenantFrameworkPolicy(tenantId);
  const res = await queryWithTenant(tenantId, 'SELECT primary_framework, enabled_frameworks FROM tenants WHERE id = $1', [tenantId]);
  const row = res.rows[0];
  if (!row) return null;
  const primary = row.primary_framework ?? 'CMMC_L1';
  const enabled: string[] = row.enabled_frameworks ?? [];
  return { primaryFramework: primary, enabledFrameworks: enabled.includes(primary) ? enabled : [primary, ...enabled] };
}

/**
 * When the tenant was suspended (issue #416), or null when it is not suspended or has no record. A database error throws, so callers that
 * guard access fail closed. Runs under the tenant's RLS context.
 */
export async function getTenantSuspendedAt(tenantId: string): Promise<string | null> {
  if (isMemoryMode()) return memoryTenants.get(tenantId)?.suspendedAt ?? null;
  const res = await queryWithTenant(tenantId, 'SELECT suspended_at FROM tenants WHERE id = $1', [tenantId]);
  const at = res.rows[0]?.suspended_at;
  return at ? new Date(at).toISOString() : null;
}

/**
 * Suspends or reactivates a tenant (the route enforces who may). `record` writes the account event and runs only when the state changes, in
 * the same transaction on PostgreSQL: if it throws, nothing changes. Asking for the current state keeps the original time and records
 * nothing. Returns null if the tenant row does not exist. `record` is a callback because accountEvents.ts imports this module.
 */
export async function setTenantSuspension(
  tenantId: string,
  suspended: boolean,
  record: (client?: pg.PoolClient) => Promise<void>
): Promise<{ suspendedAt: string | null; changed: boolean } | null> {
  if (isMemoryMode()) {
    const current = memoryTenants.get(tenantId);
    if (!current) return null;
    if ((current.suspendedAt !== null) === suspended) return { suspendedAt: current.suspendedAt, changed: false };
    await record();
    const suspendedAt = suspended ? new Date().toISOString() : null;
    // Read again: the settings may have been saved while the event was being written
    memoryTenants.set(tenantId, { ...(memoryTenants.get(tenantId) ?? current), suspendedAt });
    return { suspendedAt, changed: true };
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT set_config($1, $2, true)', ['app.current_tenant_id', tenantId]);
    const existing = await client.query('SELECT suspended_at FROM tenants WHERE id = $1 FOR UPDATE', [tenantId]);
    if (existing.rows.length === 0) {
      await client.query('ROLLBACK');
      return null;
    }
    const before = existing.rows[0].suspended_at;
    if ((before !== null) === suspended) {
      await client.query('COMMIT');
      return { suspendedAt: before ? new Date(before).toISOString() : null, changed: false };
    }
    const res = await client.query(
      'UPDATE tenants SET suspended_at = CASE WHEN $2::boolean THEN NOW() ELSE NULL END, updated_at = NOW() WHERE id = $1 RETURNING suspended_at',
      [tenantId, suspended]
    );
    await record(client);
    await client.query('COMMIT');
    const after = res.rows[0].suspended_at;
    return { suspendedAt: after ? new Date(after).toISOString() : null, changed: true };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** One organization as the platform administrator's list shows it (issue #424): nothing about its programs, settings or people. */
interface PlatformTenant {
  id: string;
  name: string;
  suspendedAt: string | null;
  /** Memberships that are active now: a valid role and an access expiry that has not passed. */
  memberCount: number;
  /** The caller has an active membership. */
  isMember: boolean;
}

/** The most organizations one list returns; `truncated` says there are more. */
const MAX_PLATFORM_TENANTS = 500;

/**
 * Every organization of the installation, by name (the route enforces who may). On PostgreSQL this is the ONE place that sets
 * app.platform_directory (rls_tenants_platform_directory), in a read-only transaction; members are then counted one tenant at a time under
 * that tenant's own context, so no setting ever opens tenant_users across tenants.
 */
export async function listPlatformTenants(callerUserId: string): Promise<{ tenants: PlatformTenant[]; truncated: boolean }> {
  const nowMs = membershipNowMs();
  const summarize = (members: Array<{ user_id: string; role: unknown; access_expires_on?: unknown }>) => {
    const active = members.filter((m) => isTenantRole(m.role) && !membershipExpired(dateOnly(m.access_expires_on), nowMs));
    return { memberCount: active.length, isMember: active.some((m) => m.user_id === callerUserId) };
  };

  if (isMemoryMode()) {
    const key = (t: TenantRecord) => t.name.toLowerCase();
    const all = [...memoryTenants.values()].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : a.id < b.id ? -1 : 1));
    return {
      tenants: all.slice(0, MAX_PLATFORM_TENANTS).map((t) => ({
        id: t.id, name: t.name, suspendedAt: t.suspendedAt,
        ...summarize([...memoryTenantUsers.values()].filter((m) => m.tenant_id === t.id)),
      })),
      truncated: all.length > MAX_PLATFORM_TENANTS,
    };
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query("SELECT set_config('app.platform_directory', 'on', true)");
    const { rows } = await client.query('SELECT id, name, suspended_at FROM tenants ORDER BY lower(name), id LIMIT $1', [MAX_PLATFORM_TENANTS + 1]);
    const tenants: PlatformTenant[] = [];
    for (const r of rows.slice(0, MAX_PLATFORM_TENANTS)) {
      await client.query('SELECT set_config($1, $2, true)', ['app.current_tenant_id', r.id]);
      const members = await client.query('SELECT user_id, role, access_expires_on FROM tenant_users WHERE tenant_id = $1', [r.id]);
      tenants.push({ id: r.id, name: r.name, suspendedAt: r.suspended_at ? new Date(r.suspended_at).toISOString() : null, ...summarize(members.rows) });
    }
    await client.query('COMMIT');
    return { tenants, truncated: rows.length > MAX_PLATFORM_TENANTS };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** True when the in-memory store holds at least one tenant (memory mode only; PostgreSQL `tenants` is under FORCE RLS). */
export function memoryHasTenants(): boolean {
  return memoryTenants.size > 0;
}

/** Test hook: clears the in-memory tenant and membership stores. */
export function __resetMemoryTenantsForTests(): void {
  memoryTenants.clear();
  memoryTenantUsers.clear();
}

