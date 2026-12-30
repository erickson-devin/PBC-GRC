import { pool, getDbMode } from '../db';
import { hashPassword, validateNewPassword, verifyPassword, getPasswordHistoryDepth, getAccountDormantDays } from './localAuth';
import { recordAccountEvent, type AccountEventInput } from './accountEvents';
import { dropMemorySessionsForUser } from './sessionStore';

/** Storage for local (air-gapped) identities: PostgreSQL `local_users`, or process memory when DB_MODE=memory. */

export const MAX_FAILED_ATTEMPTS = 5;
export const LOCKOUT_MINUTES = 15;

export interface LocalUser {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
  disabled: boolean;
  failedAttempts: number;
  lockedUntil: Date | null;
  /** Bumped on a password change, a disable and an MFA reset: sessions and pending tokens with an older value are dead. */
  tokenVersion: number;
  /** AES-256-GCM blob (see mfaCrypto). Set while enrolment is pending and after it is confirmed. */
  totpSecretEnc: string | null;
  totpConfirmedAt: Date | null;
  totpLastUsedStep: number | null;
  /** Keyed HMAC-SHA256 hex digests of the unused recovery codes. */
  recoveryCodeHashes: string[];
  mustChangePassword: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
  /** Why the account is disabled (null while enabled; a disabled row from before the column existed reads as 'admin'). */
  disabledReason: 'admin' | 'dormant' | null;
  disabledAt: Date | null;
  /** When the inactivity clock last restarted: creation, or the last restore of a disabled account (IA.L2-3.5.6). */
  dormancyResetAt: Date;
}

export type PublicLocalUser = Omit<LocalUser, 'passwordHash' | 'totpSecretEnc' | 'recoveryCodeHashes'>;

export class LocalUserExistsError extends Error {
  constructor(email: string) {
    super(`A local user with email ${email} already exists`);
    this.name = 'LocalUserExistsError';
  }
}

const EMAIL_PATTERN = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const memoryUsers = new Map<string, LocalUser>(); // key: lowercased email
const memoryPasswordHistory = new Map<string, string[]>(); // key: user id; previous password hashes, newest first

export const normalizeEmail = (email: string): string => email.trim().toLowerCase();

/**
 * Runs one single-statement UPDATE. With an `event` the UPDATE and the account event row share one transaction (both or neither);
 * the event is written only when the UPDATE changed a row. Without one it is a plain pool query.
 */
async function updateWithEvent(sql: string, params: unknown[], event?: AccountEventInput): Promise<{ changed: boolean; rows: Record<string, unknown>[] }> {
  if (!event) {
    const res = await pool.query(sql, params);
    return { changed: (res.rowCount ?? 0) > 0, rows: res.rows };
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const res = await client.query(sql, params);
    const changed = (res.rowCount ?? 0) > 0;
    if (changed) await recordAccountEvent(event, client);
    await client.query('COMMIT');
    return { changed, rows: res.rows };
  } catch (err: unknown) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

const asDate = (value: unknown): Date | null => (value ? new Date(value as string) : null);

/** null while enabled; a disabled row with no recorded reason (disabled before the column existed) counts as 'admin'. */
function disabledReasonOf(disabled: unknown, reason: unknown): 'admin' | 'dormant' | null {
  if (!disabled) return null;
  return reason === 'dormant' ? 'dormant' : 'admin';
}

function mapRow(row: Record<string, unknown>): LocalUser {
  const createdAt = asDate(row.created_at) ?? new Date();
  return {
    id: row.id as string,
    email: row.email as string,
    name: row.name as string,
    passwordHash: row.password_hash as string,
    disabled: row.disabled as boolean,
    failedAttempts: row.failed_attempts as number,
    lockedUntil: asDate(row.locked_until),
    tokenVersion: Number(row.token_version ?? 0),
    totpSecretEnc: (row.totp_secret_enc as string | null) ?? null,
    totpConfirmedAt: asDate(row.totp_confirmed_at),
    // pg returns BIGINT as a string.
    totpLastUsedStep: row.totp_last_used_step === null || row.totp_last_used_step === undefined ? null : Number(row.totp_last_used_step),
    recoveryCodeHashes: (row.recovery_code_hashes as string[] | null) ?? [],
    mustChangePassword: Boolean(row.must_change_password),
    lastLoginAt: asDate(row.last_login_at),
    createdAt,
    disabledReason: disabledReasonOf(row.disabled, row.disabled_reason),
    disabledAt: asDate(row.disabled_at),
    dormancyResetAt: asDate(row.dormancy_reset_at) ?? createdAt,
  };
}

/** Strips everything that must never leave the server: the password hash, the encrypted TOTP secret and the recovery digests. */
export function toPublicUser(user: LocalUser): PublicLocalUser {
  const { passwordHash: _passwordHash, totpSecretEnc: _totpSecretEnc, recoveryCodeHashes: _recoveryCodeHashes, ...rest } = user;
  return rest;
}

export async function createLocalUser(
  input: { email: string; name: string; password: string },
  options: { mustChangePassword?: boolean } = {}
): Promise<PublicLocalUser> {
  const email = normalizeEmail(input.email);
  if (!EMAIL_PATTERN.test(email)) throw new Error('Invalid email address');
  const name = input.name.trim() || email.split('@')[0];
  const problem = validateNewPassword(input.password, email);
  if (problem) throw new Error(problem);
  const passwordHash = await hashPassword(input.password);
  const mustChangePassword = options.mustChangePassword === true;

  if (getDbMode() === 'memory') {
    if (memoryUsers.has(email)) throw new LocalUserExistsError(email);
    const createdAt = new Date();
    const user: LocalUser = {
      id: `lu_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      email,
      name,
      passwordHash,
      disabled: false,
      failedAttempts: 0,
      lockedUntil: null,
      tokenVersion: 0,
      totpSecretEnc: null,
      totpConfirmedAt: null,
      totpLastUsedStep: null,
      recoveryCodeHashes: [],
      mustChangePassword,
      lastLoginAt: null,
      createdAt,
      disabledReason: null,
      disabledAt: null,
      dormancyResetAt: createdAt,
    };
    memoryUsers.set(email, user);
    return toPublicUser(user);
  }

  try {
    const res = await pool.query(
      'INSERT INTO local_users (email, name, password_hash, must_change_password) VALUES ($1, $2, $3, $4) RETURNING *',
      [email, name, passwordHash, mustChangePassword]
    );
    return toPublicUser(mapRow(res.rows[0]));
  } catch (err: unknown) {
    if ((err as { code?: string })?.code === '23505') throw new LocalUserExistsError(email);
    throw err;
  }
}

export async function findLocalUserByEmail(email: string): Promise<LocalUser | null> {
  const key = normalizeEmail(email);
  if (getDbMode() === 'memory') return memoryUsers.get(key) ?? null;
  const res = await pool.query('SELECT * FROM local_users WHERE email = $1', [key]);
  return res.rows[0] ? mapRow(res.rows[0]) : null;
}

function memoryUserById(id: string): LocalUser | null {
  for (const u of memoryUsers.values()) if (u.id === id) return u;
  return null;
}

export async function findLocalUserById(id: string): Promise<LocalUser | null> {
  if (getDbMode() === 'memory') return memoryUserById(id);
  const res = await pool.query('SELECT * FROM local_users WHERE id = $1', [id]);
  return res.rows[0] ? mapRow(res.rows[0]) : null;
}

/** The two values a per-request revocation check needs (plus the forced-password-change flag). Null when there is no such account. */
export async function getLocalUserAuthState(
  id: string
): Promise<{ tokenVersion: number; disabled: boolean; mustChangePassword: boolean } | null> {
  if (getDbMode() === 'memory') {
    const u = memoryUserById(id);
    return u ? { tokenVersion: u.tokenVersion, disabled: u.disabled, mustChangePassword: u.mustChangePassword } : null;
  }
  const res = await pool.query('SELECT token_version, disabled, must_change_password FROM local_users WHERE id = $1', [id]);
  const row = res.rows[0];
  return row ? { tokenVersion: Number(row.token_version), disabled: Boolean(row.disabled), mustChangePassword: Boolean(row.must_change_password) } : null;
}

export type ListedLocalUser = PublicLocalUser & { mfaEnrolled: boolean };

export async function listLocalUsers(): Promise<ListedLocalUser[]> {
  const users: LocalUser[] =
    getDbMode() === 'memory'
      ? [...memoryUsers.values()]
      : (await pool.query('SELECT * FROM local_users ORDER BY created_at, email')).rows.map(mapRow);
  return users.map((u) => ({ ...toPublicUser(u), mfaEnrolled: u.totpConfirmedAt !== null }));
}

/**
 * Counts a failed attempt and locks the account for LOCKOUT_MINUTES after MAX_FAILED_ATTEMPTS in a row. The count is taken from what is
 * stored, in one write, never from the caller's earlier read: concurrent failures all count. An account already locked is left as it is.
 */
export async function registerFailedLogin(user: Pick<LocalUser, 'id'>): Promise<void> {
  const now = new Date();
  const lockUntil = new Date(now.getTime() + LOCKOUT_MINUTES * 60_000);
  if (getDbMode() === 'memory') {
    const stored = memoryUserById(user.id);
    if (!stored || (stored.lockedUntil && stored.lockedUntil > now)) return;
    const attempts = stored.failedAttempts + 1;
    const locks = attempts >= MAX_FAILED_ATTEMPTS;
    stored.failedAttempts = locks ? 0 : attempts;
    stored.lockedUntil = locks ? lockUntil : null;
    return;
  }
  await pool.query(
    `UPDATE local_users
        SET failed_attempts = CASE WHEN failed_attempts + 1 >= $2::int THEN 0 ELSE failed_attempts + 1 END,
            locked_until = CASE WHEN failed_attempts + 1 >= $2::int THEN $3::timestamptz ELSE NULL END
      WHERE id = $1 AND (locked_until IS NULL OR locked_until <= $4::timestamptz)`,
    [user.id, MAX_FAILED_ATTEMPTS, lockUntil, now]
  );
}

/**
 * Records a completed sign-in: clears the failure count and sets the last sign-in time. Judged on what is stored, not on the caller's
 * earlier read: while the account is locked nothing changes and the answer is false (#479), and the caller must not issue a session.
 */
export async function registerSuccessfulLogin(user: Pick<LocalUser, 'id'>): Promise<boolean> {
  const now = new Date();
  if (getDbMode() === 'memory') {
    const stored = memoryUserById(user.id);
    if (!stored || (stored.lockedUntil && stored.lockedUntil > now)) return false;
    stored.failedAttempts = 0;
    stored.lockedUntil = null;
    stored.lastLoginAt = now;
    return true;
  }
  const res = await pool.query(
    `UPDATE local_users SET failed_attempts = 0, locked_until = NULL, last_login_at = NOW()
      WHERE id = $1 AND (locked_until IS NULL OR locked_until <= $2::timestamptz)`,
    [user.id, now]
  );
  return (res.rowCount ?? 0) > 0;
}

// ----------------------------------------------------------------------------- second factor

const CLEARED_FACTOR_SQL = "totp_secret_enc = NULL, totp_confirmed_at = NULL, totp_last_used_step = NULL, recovery_code_hashes = '{}'";

function clearFactor(u: LocalUser): void {
  u.totpSecretEnc = null;
  u.totpConfirmedAt = null;
  u.totpLastUsedStep = null;
  u.recoveryCodeHashes = [];
}

/** Stores a pending (unconfirmed) secret. Refuses, returning false, when a factor is already confirmed or the user is unknown. */
export async function setPendingTotpSecret(userId: string, encrypted: string): Promise<boolean> {
  if (getDbMode() === 'memory') {
    const u = memoryUserById(userId);
    if (!u || u.totpConfirmedAt) return false;
    u.totpSecretEnc = encrypted;
    return true;
  }
  const res = await pool.query(
    'UPDATE local_users SET totp_secret_enc = $2 WHERE id = $1 AND totp_confirmed_at IS NULL RETURNING 1',
    [userId, encrypted]
  );
  return (res.rowCount ?? 0) > 0;
}

/**
 * Confirms enrolment: needs a pending secret and no confirmed factor. Records the matched step (so the confirming code
 * cannot be replayed at login) and stores the recovery code digests.
 */
export async function confirmTotp(userId: string, step: number, recoveryCodeHashes: string[], event?: AccountEventInput): Promise<boolean> {
  if (getDbMode() === 'memory') {
    const u = memoryUserById(userId);
    if (!u || !u.totpSecretEnc || u.totpConfirmedAt) return false;
    u.totpConfirmedAt = new Date();
    u.totpLastUsedStep = step;
    u.recoveryCodeHashes = [...recoveryCodeHashes];
    if (event) await recordAccountEvent(event);
    return true;
  }
  const res = await updateWithEvent(
    `UPDATE local_users SET totp_confirmed_at = NOW(), totp_last_used_step = $2, recovery_code_hashes = $3
      WHERE id = $1 AND totp_secret_enc IS NOT NULL AND totp_confirmed_at IS NULL RETURNING 1`,
    [userId, step, recoveryCodeHashes],
    event
  );
  return res.changed;
}

/** Atomically records a used TOTP step. False when the step is not newer than the last used one (a replay) or no factor is confirmed. */
export async function consumeTotpStep(userId: string, step: number): Promise<boolean> {
  if (getDbMode() === 'memory') {
    const u = memoryUserById(userId);
    if (!u || !u.totpConfirmedAt) return false;
    if (u.totpLastUsedStep !== null && u.totpLastUsedStep >= step) return false;
    u.totpLastUsedStep = step;
    return true;
  }
  const res = await pool.query(
    `UPDATE local_users SET totp_last_used_step = $2
      WHERE id = $1 AND totp_confirmed_at IS NOT NULL AND (totp_last_used_step IS NULL OR totp_last_used_step < $2) RETURNING 1`,
    [userId, step]
  );
  return (res.rowCount ?? 0) > 0;
}

/** Replaces every recovery code digest of an ENROLLED user (regeneration). False when no factor is confirmed. */
export async function replaceRecoveryCodeHashes(userId: string, hashes: string[], event?: AccountEventInput): Promise<boolean> {
  if (getDbMode() === 'memory') {
    const u = memoryUserById(userId);
    if (!u || !u.totpConfirmedAt) return false;
    u.recoveryCodeHashes = [...hashes];
    if (event) await recordAccountEvent(event);
    return true;
  }
  const res = await updateWithEvent(
    'UPDATE local_users SET recovery_code_hashes = $2 WHERE id = $1 AND totp_confirmed_at IS NOT NULL RETURNING 1',
    [userId, hashes],
    event
  );
  return res.changed;
}

/** Atomically removes one recovery code digest. False when it is not in the list (unknown, or already used). */
export async function consumeRecoveryCode(userId: string, hash: string): Promise<boolean> {
  if (getDbMode() === 'memory') {
    const u = memoryUserById(userId);
    if (!u) return false;
    const i = u.recoveryCodeHashes.indexOf(hash);
    if (i < 0) return false;
    u.recoveryCodeHashes.splice(i, 1);
    return true;
  }
  const res = await pool.query(
    'UPDATE local_users SET recovery_code_hashes = array_remove(recovery_code_hashes, $2) WHERE id = $1 AND $2 = ANY(recovery_code_hashes) RETURNING 1',
    [userId, hash]
  );
  return (res.rowCount ?? 0) > 0;
}

// ----------------------------------------------------------------------------- account changes

/**
 * Replaces the password hash and bumps the token version (every other session dies). The forced-change flag is cleared
 * unless `mustChangePassword` is true, which is how an admin reset hands out a temporary password. Returns false for an unknown id.
 * The replaced hash goes into the password history (NIST SP 800-171 3.5.8, PASSWORD_HISTORY_DEPTH previous passwords), except
 * when it was itself a temporary password (the account still had the forced-change flag). An `event` is recorded in the same transaction.
 */
export async function setLocalUserPassword(
  userId: string,
  passwordHash: string,
  opts: { mustChangePassword?: boolean; event?: AccountEventInput } = {}
): Promise<boolean> {
  const must = opts.mustChangePassword === true;
  const depth = getPasswordHistoryDepth();
  if (getDbMode() === 'memory') {
    const u = memoryUserById(userId);
    if (!u) return false;
    if (depth > 0) {
      const list = memoryPasswordHistory.get(userId) ?? [];
      if (!u.mustChangePassword) list.unshift(u.passwordHash);
      list.length = Math.min(list.length, depth);
      memoryPasswordHistory.set(userId, list);
    } else {
      memoryPasswordHistory.delete(userId);
    }
    u.passwordHash = passwordHash;
    u.tokenVersion += 1;
    u.mustChangePassword = must;
    if (opts.event) await recordAccountEvent(opts.event);
    return true;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const prev = await client.query('SELECT password_hash, must_change_password FROM local_users WHERE id = $1 FOR UPDATE', [userId]);
    const row = prev.rows[0];
    if (!row) {
      await client.query('ROLLBACK');
      return false;
    }
    await client.query(
      'UPDATE local_users SET password_hash = $2, token_version = token_version + 1, must_change_password = $3 WHERE id = $1',
      [userId, passwordHash, must]
    );
    if (depth > 0 && !row.must_change_password) {
      await client.query('INSERT INTO local_user_password_history (user_id, password_hash) VALUES ($1, $2)', [userId, row.password_hash]);
    }
    await client.query(
      `DELETE FROM local_user_password_history
        WHERE user_id = $1 AND id NOT IN (SELECT id FROM local_user_password_history WHERE user_id = $1 ORDER BY id DESC LIMIT $2)`,
      [userId, depth]
    );
    if (opts.event) await recordAccountEvent(opts.event, client);
    await client.query('COMMIT');
    return true;
  } catch (err: unknown) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** True when `candidate` matches one of the user's newest `depth` previous passwords (the current one is checked by the caller). */
export async function isInPasswordHistory(userId: string, candidate: string, depth: number = getPasswordHistoryDepth()): Promise<boolean> {
  if (depth <= 0) return false;
  let hashes: string[];
  if (getDbMode() === 'memory') {
    hashes = (memoryPasswordHistory.get(userId) ?? []).slice(0, depth);
  } else {
    const res = await pool.query(
      'SELECT password_hash FROM local_user_password_history WHERE user_id = $1 ORDER BY id DESC LIMIT $2',
      [userId, depth]
    );
    hashes = res.rows.map((r) => r.password_hash as string);
  }
  for (const hash of hashes) {
    if (await verifyPassword(candidate, hash)) return true;
  }
  return false;
}

/** Number of stored previous-password hashes for an account (tests and diagnostics; never the hashes themselves). */
export async function countPasswordHistory(userId: string): Promise<number> {
  if (getDbMode() === 'memory') return (memoryPasswordHistory.get(userId) ?? []).length;
  const res = await pool.query('SELECT COUNT(*) AS n FROM local_user_password_history WHERE user_id = $1', [userId]);
  return Number(res.rows[0]?.n ?? 0);
}

export async function setMustChangePassword(userId: string, value: boolean): Promise<boolean> {
  if (getDbMode() === 'memory') {
    const u = memoryUserById(userId);
    if (!u) return false;
    u.mustChangePassword = value;
    return true;
  }
  const res = await pool.query('UPDATE local_users SET must_change_password = $2 WHERE id = $1 RETURNING 1', [userId, value]);
  return (res.rowCount ?? 0) > 0;
}

/**
 * Disabling bumps the token version, removes the factor and records the reason 'admin'; enabling clears the lockout and the
 * reason and restarts the inactivity clock (the factor is not restored). Returns false for an unknown id.
 */
export async function setLocalUserDisabled(userId: string, disabled: boolean, event?: AccountEventInput): Promise<boolean> {
  if (getDbMode() === 'memory') {
    const u = memoryUserById(userId);
    if (!u) return false;
    u.disabled = disabled;
    if (disabled) {
      u.tokenVersion += 1;
      clearFactor(u);
      u.disabledReason = 'admin';
      u.disabledAt = new Date();
    } else {
      u.failedAttempts = 0;
      u.lockedUntil = null;
      u.disabledReason = null;
      u.disabledAt = null;
      u.dormancyResetAt = new Date();
    }
    if (event) await recordAccountEvent(event);
    return true;
  }
  const sql = disabled
    ? `UPDATE local_users SET disabled = TRUE, disabled_reason = 'admin', disabled_at = NOW(), token_version = token_version + 1, ${CLEARED_FACTOR_SQL} WHERE id = $1 RETURNING 1`
    : 'UPDATE local_users SET disabled = FALSE, disabled_reason = NULL, disabled_at = NULL, dormancy_reset_at = NOW(), failed_attempts = 0, locked_until = NULL WHERE id = $1 RETURNING 1';
  return (await updateWithEvent(sql, [userId], event)).changed;
}

// ----------------------------------------------------------------------------- dormant accounts (IA.L2-3.5.6)

export const DAY_MS = 24 * 3_600_000;

type ActivityTimes = Pick<LocalUser, 'lastLoginAt' | 'createdAt' | 'dormancyResetAt'>;

const latestActivity = (u: ActivityTimes): number => Math.max(u.lastLoginAt?.getTime() ?? 0, u.createdAt.getTime(), u.dormancyResetAt.getTime());

/** True when the latest of the sign-in, creation and restore times is older than `days` before `now`. Never with days <= 0. */
export function isDormant(u: ActivityTimes, now: Date, days: number): boolean {
  if (!(days > 0)) return false;
  return latestActivity(u) < now.getTime() - days * DAY_MS;
}

/** When the account went dormant: when it was disabled, or when its inactivity period ran out if that came first (the sweep runs daily). Null when neither applies. */
export function wentDormantAt(u: ActivityTimes & Pick<LocalUser, 'disabledAt'>, days: number): Date | null {
  const times = [...(u.disabledAt ? [u.disabledAt.getTime()] : []), ...(days > 0 ? [latestActivity(u) + days * DAY_MS] : [])];
  return times.length > 0 ? new Date(Math.min(...times)) : null;
}

/** Enabled accounts whose latest sign-in, creation or restore is older than `cutoff`, by id. */
export async function listDormantCandidates(cutoff: Date, limit = 1000): Promise<LocalUser[]> {
  if (getDbMode() === 'memory') {
    return [...memoryUsers.values()]
      .filter((u) => !u.disabled && latestActivity(u) < cutoff.getTime())
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .slice(0, limit);
  }
  const res = await pool.query(
    'SELECT * FROM local_users WHERE disabled = FALSE AND GREATEST(last_login_at, created_at, dormancy_reset_at) < $1 ORDER BY id LIMIT $2',
    [cutoff.toISOString(), limit]
  );
  return res.rows.map(mapRow);
}

/**
 * Disables one account for inactivity, only if it is still enabled and still dormant at `cutoff` (a sign-in that raced the sweep wins).
 * Bumps the token version (sessions end) but KEEPS the second factor. The event shares the transaction. False when nothing changed.
 */
export async function disableDormantLocalUser(userId: string, cutoff: Date, event: AccountEventInput): Promise<boolean> {
  if (getDbMode() === 'memory') {
    const u = memoryUserById(userId);
    if (!u || u.disabled || !(latestActivity(u) < cutoff.getTime())) return false;
    u.disabled = true;
    u.disabledReason = 'dormant';
    u.disabledAt = new Date();
    u.tokenVersion += 1;
    await recordAccountEvent(event);
    return true;
  }
  return (
    await updateWithEvent(
      `UPDATE local_users SET disabled = TRUE, disabled_reason = 'dormant', disabled_at = NOW(), token_version = token_version + 1
        WHERE id = $1 AND disabled = FALSE AND GREATEST(last_login_at, created_at, dormancy_reset_at) < $2 RETURNING 1`,
      [userId, cutoff.toISOString()],
      event
    )
  ).changed;
}

/** What an operator sees about an account's sign-in history and state: no email, no name. */
export interface LocalUserAccountSummary {
  lastLoginAt: Date | null;
  disabled: boolean;
  disabledReason: 'admin' | 'dormant' | null;
  disabledAt: Date | null;
}

type QueryRun = (text: string, params: string[][]) => Promise<{ rows: Record<string, unknown>[] }>;

async function findLocalUsersByIds(ids: readonly string[], run: QueryRun = (text, params) => pool.query(text, params)): Promise<LocalUser[]> {
  if (getDbMode() === 'memory') return [...memoryUsers.values()].filter((u) => ids.includes(u.id));
  return (await run('SELECT * FROM local_users WHERE id = ANY($1::text[])', [[...ids]])).rows.map(mapRow);
}

export async function getLocalUserAccountSummaries(ids: readonly string[]): Promise<Map<string, LocalUserAccountSummary>> {
  const out = new Map<string, LocalUserAccountSummary>();
  if (ids.length === 0) return out;
  for (const u of await findLocalUsersByIds(ids)) out.set(u.id, { lastLoginAt: u.lastLoginAt, disabled: u.disabled, disabledReason: u.disabledReason, disabledAt: u.disabledAt });
  return out;
}

/** Of `ids`, the accounts only an administrator can bring back: disabled, or dormant and not yet reached by the sweep. An id with no local account is not listed. `run` reads inside the caller's transaction. */
export async function listBlockedAccountIds(ids: readonly string[], run?: QueryRun): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const days = getAccountDormantDays();
  const now = new Date();
  return new Set((await findLocalUsersByIds(ids, run)).filter((u) => u.disabled || isDormant(u, now, days)).map((u) => u.id));
}

/** Removes the factor and recovery codes and bumps the token version. Returns false for an unknown id. */
export async function clearLocalUserMfa(userId: string, event?: AccountEventInput): Promise<boolean> {
  if (getDbMode() === 'memory') {
    const u = memoryUserById(userId);
    if (!u) return false;
    clearFactor(u);
    u.tokenVersion += 1;
    if (event) await recordAccountEvent(event);
    return true;
  }
  const res = await updateWithEvent(
    `UPDATE local_users SET ${CLEARED_FACTOR_SQL}, token_version = token_version + 1 WHERE id = $1 RETURNING 1`,
    [userId],
    event
  );
  return res.changed;
}

/**
 * CLI recovery path: clears the factor, bumps the token version and the lockout. `hadFactor` is true when a confirmed factor existed.
 * `event` (without a target: it is the account found) is recorded in the same transaction.
 */
export async function resetLocalUserMfa(
  email: string,
  event?: Omit<AccountEventInput, 'targetUserId'>
): Promise<{ found: boolean; hadFactor: boolean; userId?: string }> {
  const key = normalizeEmail(email);
  if (getDbMode() === 'memory') {
    const u = memoryUsers.get(key);
    if (!u) return { found: false, hadFactor: false };
    const hadFactor = u.totpConfirmedAt !== null;
    clearFactor(u);
    u.tokenVersion += 1;
    u.failedAttempts = 0;
    u.lockedUntil = null;
    if (event) await recordAccountEvent({ ...event, targetUserId: u.id });
    return { found: true, hadFactor, userId: u.id };
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const res = await client.query(
      `WITH prev AS (SELECT id, totp_confirmed_at IS NOT NULL AS had FROM local_users WHERE email = $1)
       UPDATE local_users u SET ${CLEARED_FACTOR_SQL}, token_version = u.token_version + 1, failed_attempts = 0, locked_until = NULL
         FROM prev WHERE u.id = prev.id RETURNING prev.had AS had, u.id AS id`,
      [key]
    );
    const row = res.rows[0];
    if (row && event) await recordAccountEvent({ ...event, targetUserId: String(row.id) }, client);
    await client.query('COMMIT');
    return row ? { found: true, hadFactor: Boolean(row.had), userId: String(row.id) } : { found: false, hadFactor: false };
  } catch (err: unknown) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** Removes a local account. Used to roll back a registration whose invitation could not be consumed. */
export async function deleteLocalUser(id: string): Promise<void> {
  if (getDbMode() === 'memory') {
    for (const [email, u] of memoryUsers) if (u.id === id) memoryUsers.delete(email);
    memoryPasswordHistory.delete(id);
    dropMemorySessionsForUser(id);
    return;
  }
  // The password history rows and the sessions go with the account (ON DELETE CASCADE).
  await pool.query('DELETE FROM local_users WHERE id = $1', [id]);
}

/** Test hook. */
export function __resetMemoryLocalUsersForTests(): void {
  memoryUsers.clear();
  memoryPasswordHistory.clear();
}

/** Test hook (memory mode only): moves an account's sign-in, creation or inactivity-clock time, to build dormant accounts without waiting. */
export function __setLocalUserTimesForTests(id: string, times: { lastLoginAt?: Date | null; createdAt?: Date; dormancyResetAt?: Date }): void {
  const u = memoryUserById(id);
  if (!u) return;
  if (times.lastLoginAt !== undefined) u.lastLoginAt = times.lastLoginAt;
  if (times.createdAt !== undefined) u.createdAt = times.createdAt;
  if (times.dormancyResetAt !== undefined) u.dormancyResetAt = times.dormancyResetAt;
}
