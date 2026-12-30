/**
 * Live proof that control writes serialize on SELECT ... FOR UPDATE, against a REAL PostgreSQL database (issue #54).
 *
 *   DATABASE_URL=postgres://<app role>@host/db npm run db:prove-control-serialization
 *   (or: npx tsx --env-file=.env.proof scripts/proveControlWriteSerialization.ts)
 *
 * Why it exists: the in-memory store the test suites use cannot block, so only a live database can show that a second writer
 * waits for the first one's row lock, then composes from the first writer's committed answer. Run it as the ordinary
 * application role (not a superuser and not BYPASSRLS), against a throwaway database. It is NOT part of test:all: concurrency
 * is timing-dependent by nature. The verdict rests on pg_stat_activity (the second writer is waiting on a lock) and on the
 * event hash chain (each event's old notes hash is the previous event's new notes hash), not on sleeps.
 *
 * Phase 1: writer A holds the row lock inside its transaction, writer B starts and must block before reading the row; after A
 * commits B sees A's notes. Phase 2: the same race with an expectedUpdatedAt (issue #70): B must be refused as a stale write.
 * Phases 3 and 4 (issue #438): a Met write and an objective write, in both orders, serialize on the program's advisory lock. Phase 5
 * (issue #439): a second member change waits on the tenant's advisory lock and cannot remove the last Tenant Owner.
 * Phases 6 and 7 (issue #445): a member change and a profile change read the caller's role again after that wait. Phase 8 (issue #444):
 * an owner account disabled during the wait no longer counts.
 * Phase 9 (issue #455): an invitation write reads the caller's role again after that wait. Phase 10: accepting an invitation takes the
 * member lock before the invitation row, so a revocation holding that lock does not deadlock with it. Phase 11 (issue #469): an accept
 * that waited is refused when the token or address changed meanwhile, and joins with the role the invitation now holds.
 * Phases 12 to 14 (issue #475): a rejection that arrives while an SSP commit holds the suggestion is refused; a commit waits for an
 * uncommitted rejection and skips the suggestion; accepting a responsibility suggestion waits for an uncommitted rejection and writes nothing.
 * Phase 15 (issue #482): closing an SSP import waits for an uncommitted reopen and then leaves it open; a reopen waits for an
 * uncommitted close and is then refused.
 * Uses one scratch tenant ("serial_proof_...", plus local_users rows with that prefix) and removes it afterwards. Prints only ids, counts, milliseconds and SQLSTATE
 * codes, never notes text. Exit code 0 = all checks passed.
 */
// Type-only (erased at run time): the Express Request augmentation (req.tenantId) lives here, and modules imported below need it
// when this script is type-checked on its own.
import type {} from '../server/middleware/authMiddleware';

export {};

process.env.NODE_ENV = 'production'; // never fall back to the in-memory store: this script must hit the real DB

const { randomBytes } = await import('crypto');
const { pool, initDb, queryWithTenant, queryWithProgram, checkDatabaseConnection, listTenantMembers, lockTenantMembers, removeTenantMember, saveTenantMember, updateTenantMemberProfile, upsertTenantMember } = await import('../server/db');
const { canChangeMemberRole, canManageRole } = await import('../src/utils/roles');
const { listObjectiveEvents, lockProgramAnswers, ObjectivesNotMetError, readObjectives, writeMetControl, writeObjective, writeObjectivesBulk } = await import('../server/controlObjectives');
const { cmmcNumberOf, guideObjectives } = await import('../src/data/cmmcGuide/guide');
const { writeControlAssessment, readControlAssessments, listControlAssessmentEvents, checkExpectedUpdatedAt, notesDigest } = await import('../server/controlAssessments');
const { createInvitation, generateInviteToken, hashInviteToken, listInvitations, redeemInvitation, revokeInvitation, InvitationRefusedError } = await import('../server/invitations');
const { createProgram, listPrograms } = await import('../server/programs');
const { commitReviewedSuggestions } = await import('../server/ssp/commit');
const { commitStaged, createJob, getJob, listStaged, newId, replaceStaged, updateJob, updateStaged } = await import('../server/ssp/store');
const { createImport, getSuggestion } = await import('../server/responsibilityImport/store');
const { acceptSuggestion } = await import('../server/responsibilityImport/accept');
type ControlAssessment = import('../server/controlAssessments').ControlAssessment;
type PoolClient = import('pg').PoolClient;

let failures = 0;
function check(ok: boolean, message: string, detail?: string) {
  console.log(`${ok ? '  ✓ PASS' : '  ✗ FAIL'}: ${message}${!ok && detail ? ` -> ${detail}` : ''}`);
  if (!ok) failures++;
}

const TENANT = 'serial_proof_' + randomBytes(3).toString('hex');
const CONTROL = 'AC.L1-3.1.1';
// never written before their phase, so there is no control row a row lock could hold
const CONTROL_MET_SECOND = 'AC.L1-3.1.2';
const CONTROL_MET_FIRST = 'AC.L1-3.1.20';
const CONTROL_SSP_HELD = 'AC.L1-3.1.22';
const CONTROL_SSP_REJECTED = 'IA.L1-3.5.1';
const CONTROL_CLOSE_ITEM = 'IA.L1-3.5.2';
const CONTROL_CLOSE_OTHER = 'MP.L1-3.8.3';
const CONTROL_CLOSED_ITEM = 'SC.L1-3.13.1';
const CONTROL_CLOSED_OTHER = 'SC.L1-3.13.5';
const who = (name: string) => ({ source: 'human' as const, actor: `serial-proof-${name}`, userId: null });
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const digest = (s: string) => notesDigest(s).sha256;

/** Polls pg_stat_activity (from a third connection) until `pid` waits on a lock: true, false (never did) or null (the role cannot see it). */
async function waitsOnLock(pid: number): Promise<boolean | null> {
  let sawRow = false;
  for (let waited = 0; waited <= 5000; waited += 50) {
    const res = await pool.query('SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1', [pid]);
    if (res.rows.length) {
      sawRow = true;
      if (res.rows[0].wait_event_type === 'Lock') return true;
    }
    await sleep(50);
  }
  return sawRow ? false : null;
}

/** Polls pg_locks (from another connection) until a session of this database waits for an advisory lock: true, or false after 5 s. */
async function waitsOnAdvisoryLock(): Promise<boolean> {
  for (let waited = 0; waited <= 5000; waited += 50) {
    const res = await pool.query(
      "SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted AND database = (SELECT oid FROM pg_database WHERE datname = current_database())"
    );
    if (res.rows[0].n > 0) return true;
    await sleep(50);
  }
  return false;
}

/** Polls pg_stat_activity until a session of this database waits for any lock (row, transaction or advisory): true, or false after 5 s. */
async function waitsOnAnyLock(): Promise<boolean> {
  for (let waited = 0; waited <= 5000; waited += 50) {
    const res = await pool.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'");
    if (res.rows[0].n > 0) return true;
    await sleep(50);
  }
  return false;
}

/** Reports the pg_stat_activity result of a blocked writer. */
function reportWait(waits: boolean | null, label: string) {
  if (waits === null) console.log(`  WARN: pg_stat_activity shows nothing for ${label} (this role cannot see it); the hash-chain checks decide`);
  else check(waits, `${label} waits on a lock while A holds the row`);
}

let cA: PoolClient | null = null;
let cB: PoolClient | null = null;
let scope: { tenantId: string; programId: string } | null = null;

try {
  await checkDatabaseConnection();
  await initDb();
  await queryWithTenant(
    TENANT,
    `INSERT INTO tenants (id, name, system_name, system_owner) VALUES ($1, $2, 'sys', 'owner') ON CONFLICT (id) DO NOTHING`,
    [TENANT, TENANT]
  );
  // a tenant starts with no program: the scratch tenant's first one (the organization default)
  const program = (await listPrograms(TENANT))[0] ?? (await createProgram(TENANT, { name: 'Serialization Proof Boundary', frameworkId: 'CMMC_L1' }, 'prove_serialization'));
  scope = { tenantId: TENANT, programId: program.id };
  const s = scope;
  console.log(`scratch tenant ${TENANT}, program ${s.programId}, control ${CONTROL}`);

  // seed: the first write of the control
  await writeControlAssessment(s, CONTROL, () => ({ status: null, notes: 'seed', role: null, updatedBy: 'serial-proof' }), who('seed'));

  cA = await pool.connect();
  cB = await pool.connect();
  const pidB = Number((await cB.query('SELECT pg_backend_pid() AS pid')).rows[0].pid);
  // writeControlAssessment sets app.current_tenant_id / app.current_program_id itself (set_config(..., true), transaction-local)
  // on the caller's client, so a BEGIN on the client is all the GUC setup these transactions need.

  // ---- Phase 1: serialization ----
  console.log('\nPhase 1: a second writer waits for the first one\'s row lock');
  await cA.query('BEGIN');
  await writeControlAssessment(s, CONTROL, () => ({ status: null, notes: 'A', role: null, updatedBy: 'serial-proof' }), who('A'), cA); // holds the row lock
  await cB.query('BEGIN');
  let bSaw: ControlAssessment | null | undefined;
  const bWrite = writeControlAssessment(
    s,
    CONTROL,
    (cur) => {
      bSaw = cur;
      return { status: null, notes: (cur?.notes ?? '') + '+B', role: null, updatedBy: 'serial-proof' };
    },
    who('B'),
    cB
  );
  bWrite.catch(() => undefined); // observed below; avoids an unhandled rejection while we poll
  reportWait(await waitsOnLock(pidB), 'B');
  check(bSaw === undefined, 'B has not read the row yet');
  await sleep(500);
  const tCommitA = Date.now();
  await cA.query('COMMIT');
  await bWrite;
  const tBDone = Date.now();
  await cB.query('COMMIT');

  check(tBDone >= tCommitA, 'B finished only after A committed', `${tBDone - tCommitA} ms`);
  check(bSaw?.notes === 'A', "B composed from A's committed notes");
  const finalRow = (await readControlAssessments(s)).get(CONTROL);
  check(finalRow?.notes === 'A+B', 'final notes are A+B (no lost update)');
  const ev1 = await listControlAssessmentEvents(s, CONTROL, 10);
  const [evB, evA, evSeed] = ev1;
  check(ev1.length === 3, 'three events recorded (seed, A, B)', `${ev1.length} events`);
  check(
    !!evB && !!evA && !!evSeed && evB.oldNotesSha256 === evA.newNotesSha256 && evA.newNotesSha256 === digest('A') && evA.oldNotesSha256 === digest('seed'),
    'event hash chain is B <- A <- seed'
  );
  check(!!evA && !!evB && evA.createdAt <= evB.createdAt, "A's event is not later than B's");

  // ---- Phase 2: a stale expectedUpdatedAt under concurrency (#70) ----
  console.log('\nPhase 2: a stale expectedUpdatedAt is refused under concurrency');
  const u1 = finalRow?.updatedAt ?? null;
  const eventsBefore = (await listControlAssessmentEvents(s, CONTROL, 100)).length;
  await cA.query('BEGIN');
  await writeControlAssessment(
    s,
    CONTROL,
    (cur) => {
      checkExpectedUpdatedAt(cur, u1);
      return { status: null, notes: 'A2', role: null, updatedBy: 'serial-proof' };
    },
    who('A'),
    cA
  );
  await cB.query('BEGIN');
  const bWrite2 = writeControlAssessment(
    s,
    CONTROL,
    (cur) => {
      checkExpectedUpdatedAt(cur, u1);
      return { status: null, notes: 'B2', role: null, updatedBy: 'serial-proof' };
    },
    who('B'),
    cB
  );
  let bErr: unknown = null;
  const bDone2 = bWrite2.then(
    () => undefined,
    (err) => {
      bErr = err;
    }
  );
  reportWait(await waitsOnLock(pidB), 'B');
  await sleep(500);
  await cA.query('COMMIT');
  await bDone2;
  await cB.query('ROLLBACK');

  const stale = bErr as { code?: string; current?: { updatedAt: string | null } } | null;
  check(stale?.code === 'stale_write', 'B is refused with stale_write', stale ? `code ${String(stale.code)}` : 'B was not refused');
  check(!!stale?.current && stale.current.updatedAt !== u1, "the refusal carries the newer updatedAt, not the one B expected");
  const finalRow2 = (await readControlAssessments(s)).get(CONTROL);
  check(finalRow2?.notes === 'A2', "the stored notes are A's, B's write did not land");
  const eventsAfter = (await listControlAssessmentEvents(s, CONTROL, 100)).length;
  check(eventsAfter === eventsBefore + 1, 'exactly one new event (A\'s)', `${eventsAfter - eventsBefore} new`);

  // ---- Phase 3: a Met write waits for an objective write, with no control row to lock (#438) ----
  console.log('\nPhase 3: a Met write waits for an uncommitted objective write and is then refused');
  const person = { source: 'human' as const, actor: 'serial-proof', userId: null };
  const asMet = () => ({ status: 'MET', notes: null, role: null, updatedBy: 'serial-proof' });
  const objectiveIds = (controlId: string) => guideObjectives(cmmcNumberOf(controlId)!, 'CMMC_L1').map((o) => `${controlId}[${o.letter}]`);
  const allObjectivesMet = (controlId: string) => writeObjectivesBulk(s, objectiveIds(controlId).map((objectiveId) => ({ objectiveId, controlId, status: 'MET' as const })), person);
  const beginScoped = async (c: PoolClient) => {
    await c.query('BEGIN');
    await c.query('SELECT set_config($1, $2, true)', ['app.current_tenant_id', s.tenantId]);
    await c.query('SELECT set_config($1, $2, true)', ['app.current_program_id', s.programId]);
  };
  const beginLocked = async (c: PoolClient) => {
    await beginScoped(c);
    await lockProgramAnswers(c, s);
  };
  await allObjectivesMet(CONTROL_MET_SECOND);
  await beginLocked(cA);
  const lowered = await cA.query('UPDATE control_objectives SET status = $4 WHERE tenant_id = $1 AND program_id = $2 AND objective_id = $3', [s.tenantId, s.programId, objectiveIds(CONTROL_MET_SECOND)[0], 'NOT_MET']);
  check(lowered.rowCount === 1, 'A has lowered one objective and not committed');
  let metDone = false;
  const bMet = writeMetControl(s, CONTROL_MET_SECOND, 'CMMC_L1', asMet, person).then(
    () => null,
    (err: unknown) => err
  ).finally(() => {
    metDone = true;
  });
  check(await waitsOnAdvisoryLock(), 'B waits for the program lock');
  check(!metDone, 'B has not decided yet');
  await cA.query('COMMIT');
  check((await bMet) instanceof ObjectivesNotMetError, 'B is refused: the objectives no longer roll up to Met');
  check((await readControlAssessments(s)).get(CONTROL_MET_SECOND) === undefined, 'no control row was written');

  // ---- Phase 4: the reverse order: an objective write waits for a Met write and lowers it ----
  console.log('\nPhase 4: an objective write waits for an uncommitted Met write and then lowers the control');
  await allObjectivesMet(CONTROL_MET_FIRST);
  await beginLocked(cA);
  await writeControlAssessment(s, CONTROL_MET_FIRST, asMet, person, cA);
  let lowerDone = false;
  const bLower = writeObjective(s, { objectiveId: objectiveIds(CONTROL_MET_FIRST)[0], controlId: CONTROL_MET_FIRST, status: 'NOT_MET' }, person, { framework: 'CMMC_L1' }).finally(() => {
    lowerDone = true;
  });
  bLower.catch(() => undefined);
  check(await waitsOnAdvisoryLock(), 'B waits for the program lock');
  check(!lowerDone, 'B has not written yet');
  await cA.query('COMMIT');
  const after = await bLower;
  const finalControl = (await readControlAssessments(s)).get(CONTROL_MET_FIRST);
  check(after.controls.length === 1 && after.controls[0].controlId === CONTROL_MET_FIRST && finalControl !== undefined && finalControl.status !== 'MET', 'B lowered the control A wrote as Met');

  // ---- Phase 5: two member changes never remove the last Tenant Owner (#439) ----
  console.log('\nPhase 5: a second member change waits for the first one and sees its result');
  const owner = (userId: string) => ({ userId, email: `${userId}@example.invalid`, name: userId, role: 'TENANT_OWNER' as const });
  for (const change of ['demote', 'remove'] as const) {
    await upsertTenantMember(TENANT, owner('owner_a'));
    await upsertTenantMember(TENANT, owner('owner_b'));
    await cA.query('BEGIN');
    await cA.query('SELECT set_config($1, $2, true)', ['app.current_tenant_id', TENANT]);
    await lockTenantMembers(cA, TENANT);
    await cA.query("UPDATE tenant_users SET role = 'VIEWER' WHERE tenant_id = $1 AND user_id = $2", [TENANT, 'owner_a']);
    let memberDone = false;
    const bMember: Promise<{ ok: boolean; reason?: string }> = (
      change === 'demote' ? saveTenantMember(TENANT, { ...owner('owner_b'), role: 'VIEWER' }, () => true) : removeTenantMember(TENANT, 'owner_b', () => true)
    ).finally(() => {
      memberDone = true;
    });
    bMember.catch(() => undefined);
    check(await waitsOnAdvisoryLock(), `B (${change}) waits for the member lock`);
    check(!memberDone, `B (${change}) has not decided yet`);
    await cA.query('COMMIT');
    const refused = await bMember;
    check(!refused.ok && refused.reason === 'last_owner', `B (${change}) is refused with last_owner`);
    check((await listTenantMembers(TENANT)).filter((m) => m.role === 'TENANT_OWNER').length === 1, `one Tenant Owner is left (${change})`);
  }

  // ---- Phases 6 and 7: the caller's role is read again under the member lock (#445) ----
  const seatOwners = async (...userIds: string[]) => {
    await queryWithTenant(TENANT, 'DELETE FROM tenant_users WHERE tenant_id = $1', [TENANT]);
    for (const userId of userIds) await upsertTenantMember(TENANT, owner(userId));
  };
  const holdMemberLock = async (c: PoolClient) => {
    await c.query('BEGIN');
    await c.query('SELECT set_config($1, $2, true)', ['app.current_tenant_id', TENANT]);
    await lockTenantMembers(c, TENANT);
  };
  const demoteA = (c: PoolClient) => c.query("UPDATE tenant_users SET role = 'VIEWER' WHERE tenant_id = $1 AND user_id = $2", [TENANT, 'owner_a']);
  const memberC = async () => (await listTenantMembers(TENANT)).find((m) => m.userId === 'owner_c');
  const callerA = { userId: 'owner_a', role: 'TENANT_OWNER' as const, fromMembership: true };

  console.log('\nPhase 6: a member change waits and then judges the caller on their committed role');
  for (const change of ['demote', 'remove'] as const) {
    await seatOwners('owner_a', 'owner_b', 'owner_c');
    await holdMemberLock(cA);
    if (change === 'demote') await demoteA(cA);
    else await cA.query('DELETE FROM tenant_users WHERE tenant_id = $1 AND user_id = $2', [TENANT, 'owner_a']);
    let done = false;
    const bSave = saveTenantMember(TENANT, { ...owner('owner_c'), role: 'VIEWER' }, (current, callerRole) => canChangeMemberRole(callerRole, current, 'VIEWER'), callerA).finally(() => {
      done = true;
    });
    bSave.catch(() => undefined);
    check(await waitsOnAdvisoryLock(), `B (caller ${change}d) waits for the member lock`);
    check(!done, `B (caller ${change}d) has not decided yet`);
    await cA.query('COMMIT');
    const saved = await bSave;
    if (change === 'demote') check(!saved.ok && saved.reason === 'forbidden' && saved.callerRole === 'VIEWER', 'B is forbidden as the Viewer the caller now is');
    else check(!saved.ok && saved.reason === 'caller_not_member', 'B is refused: the caller is no longer a member');
    check((await memberC())?.role === 'TENANT_OWNER', `the target is still a Tenant Owner (caller ${change}d)`);
  }

  console.log('\nPhase 7: a profile change waits and then judges the caller on their committed role');
  await seatOwners('owner_a', 'owner_b', 'owner_c');
  await holdMemberLock(cA);
  await demoteA(cA);
  let profileDone = false;
  const bProfile = updateTenantMemberProfile(TENANT, 'owner_c', { affiliation: 'ESP' }, 'owner_a', {
    caller: callerA,
    allowed: (target, callerRole) => canManageRole(callerRole, target),
  }).finally(() => {
    profileDone = true;
  });
  bProfile.catch(() => undefined);
  check(await waitsOnAdvisoryLock(), 'B waits for the member lock');
  check(!profileDone, 'B has not decided yet');
  await cA.query('COMMIT');
  const profile = await bProfile;
  check(!!profile && 'refused' in profile && profile.callerRole === 'VIEWER', 'B is refused on the role the caller now holds');
  check((await memberC())?.profile.affiliation === null, 'the affiliation is unchanged');

  // ---- Phase 8: an owner account disabled while a change waits does not count (#444) ----
  console.log('\nPhase 8: the account state is read after the member lock');
  const [accountA, accountB] = [`${TENANT}_a`, `${TENANT}_b`];
  for (const id of [accountA, accountB]) {
    await pool.query("INSERT INTO local_users (id, email, name, password_hash) VALUES ($1, $2, 'serial_proof', 'x')", [id, `${id}@example.invalid`]);
  }
  await seatOwners(accountA, accountB);
  await holdMemberLock(cA);
  let lastDone = false;
  const bLast = saveTenantMember(TENANT, { ...owner(accountA), role: 'VIEWER' }, () => true).finally(() => {
    lastDone = true;
  });
  bLast.catch(() => undefined);
  check(await waitsOnAdvisoryLock(), 'B waits for the member lock');
  check(!lastDone, 'B has not decided yet');
  await pool.query("UPDATE local_users SET disabled = TRUE, disabled_reason = 'admin' WHERE id = $1", [accountB]);
  await cA.query('COMMIT');
  const lastResult = await bLast;
  check(!lastResult.ok && lastResult.reason === 'last_owner', 'B is refused with last_owner: the other Owner was disabled during the wait');

  // ---- Phase 9: an invitation write reads the caller's role again under the member lock (#455) ----
  console.log('\nPhase 9: an invitation write waits and then judges the caller on their committed role');
  const newInvitation = (email: string) => ({ email, role: 'VIEWER' as const, createdBy: 'serial-proof', createdByUserId: null });
  for (const change of ['demote', 'remove'] as const) {
    const expected = change === 'demote' ? 'VIEWER' : null;
    const { invitation: existing } = await createInvitation(TENANT, newInvitation(`${change}-existing@example.invalid`));
    for (const write of ['create', 'revoke'] as const) {
      await seatOwners('owner_a', 'owner_b');
      await holdMemberLock(cA);
      if (change === 'demote') await demoteA(cA);
      else await cA.query('DELETE FROM tenant_users WHERE tenant_id = $1 AND user_id = $2', [TENANT, 'owner_a']);
      let writeDone = false;
      const bInvite: Promise<unknown> = (
        write === 'create'
          ? createInvitation(TENANT, newInvitation(`${change}-new@example.invalid`), callerA)
          : revokeInvitation(TENANT, existing.id, callerA)
      ).then(
        () => null,
        (err: unknown) => err
      ).finally(() => {
        writeDone = true;
      });
      check(await waitsOnAdvisoryLock(), `B (${write}, caller ${change}d) waits for the member lock`);
      check(!writeDone, `B (${write}, caller ${change}d) has not decided yet`);
      await cA.query('COMMIT');
      const outcome = await bInvite;
      check(outcome instanceof InvitationRefusedError && outcome.callerRole === expected, `B (${write}) is refused: the caller was ${change}d`);
      const rows = await listInvitations(TENANT);
      if (write === 'create') check(!rows.some((i) => i.email === `${change}-new@example.invalid`), `no invitation was created (caller ${change}d)`);
      else check(rows.find((i) => i.id === existing.id)?.status === 'PENDING', `the invitation is still PENDING (caller ${change}d)`);
    }
  }

  // ---- Phase 10: accepting takes the member lock before the invitation row (#455) ----
  console.log('\nPhase 10: an accept waits for the member lock without holding the invitation row');
  const invitee = { uid: 'invitee_455', email: 'invitee455@example.invalid', name: 'serial_proof' };
  const accepted = await createInvitation(TENANT, newInvitation(invitee.email));
  await holdMemberLock(cA);
  let redeemDone = false;
  const bRedeem = redeemInvitation(accepted.token, invitee).finally(() => {
    redeemDone = true;
  });
  bRedeem.catch(() => undefined);
  check(await waitsOnAdvisoryLock(), 'B waits for the member lock');
  check(!redeemDone, 'B has not decided yet');
  // with the invitation row already locked by B this UPDATE would deadlock
  await cA.query('UPDATE tenant_invitations SET revoked_at = NOW() WHERE tenant_id = $1 AND id = $2', [TENANT, accepted.invitation.id]);
  await cA.query('COMMIT');
  const redeemed = await bRedeem;
  check(!redeemed.ok && redeemed.reason === 'used', 'B is refused: the invitation was revoked while it waited');
  check(!(await listTenantMembers(TENANT)).some((m) => m.userId === invitee.uid), 'no member was added');

  // ---- Phase 11: an accept consumes the invitation only as it read it: token, address and role (#469) ----
  console.log('\nPhase 11: an accept re-checks the invitation that was edited while it waited');
  for (const edit of ['token', 'email', 'role'] as const) {
    const person = { uid: `invitee_469_${edit}`, email: `invitee469-${edit}@example.invalid`, name: 'serial_proof' };
    const issued = await createInvitation(TENANT, { ...newInvitation(person.email), role: 'ASSESSOR' as const });
    await holdMemberLock(cA);
    let done = false;
    const bAccept = redeemInvitation(issued.token, person).finally(() => {
      done = true;
    });
    bAccept.catch(() => undefined);
    check(await waitsOnAdvisoryLock(), `B (${edit} edited) waits for the member lock`);
    check(!done, `B (${edit} edited) has not decided yet`);
    const [column, value] =
      edit === 'token' ? ['token_hash', hashInviteToken(generateInviteToken())] : edit === 'email' ? ['email', `moved469@example.invalid`] : ['role', 'VIEWER'];
    await cA.query(`UPDATE tenant_invitations SET ${column} = $3 WHERE tenant_id = $1 AND id = $2`, [TENANT, issued.invitation.id, value]);
    await cA.query('COMMIT');
    const outcome = await bAccept;
    const member = (await listTenantMembers(TENANT)).find((m) => m.userId === person.uid);
    if (edit === 'role') check(outcome.ok && outcome.role === 'VIEWER' && member?.role === 'VIEWER', 'B joins with the role the invitation now holds');
    else check(!outcome.ok && outcome.reason === 'used' && !member, `B is refused and no member was added: the ${edit} changed while it waited`);
  }

  // ---- Phase 12: a decision waits for the commit that holds the suggestion, and is then refused (#475) ----
  console.log('\nPhase 12: a rejection waits for an SSP commit that holds the suggestion');
  /**
   * A job ready for review with an ACCEPTED suggestion for a control this script never writes elsewhere and, with `rejectedId`,
   * a REJECTED one. `item` and `other` are the rows as they are stored.
   */
  const seedStaged = async (controlId: string, rejectedId?: string) => {
    const jobId = newId('sspj');
    await createJob({ id: jobId, tenantId: TENANT, programId: s.programId, createdBy: 'serial-proof', createdByUserId: null, fileName: 'proof.pdf', mimeType: 'application/pdf', fileSize: 1, fileSha256: '0'.repeat(64), framework: 'CMMC_L1', storedProvider: 'local', storedPath: 'none', analyzer: 'rules' });
    const draft = (c: string) => ({ controlId: c, framework: 'CMMC_L1' as const, matchKind: 'CMMC_ID_SECTION' as const, origin: 'RULES' as const, sectionHeading: '', suggestedNotes: 'serial-proof', confidence: 0.9, sourceQuotes: [], gapAnalysis: { source: 'heuristic' as const, summary: '', gaps: [] }, baseHash: null });
    await replaceStaged(s, jobId, [controlId, ...(rejectedId ? [rejectedId] : [])].map(draft));
    const job = (await updateJob(s, jobId, { status: 'READY_FOR_REVIEW' }))!;
    const rows = await listStaged(s, jobId);
    const decide = async (c: string, reviewState: 'ACCEPTED' | 'REJECTED') => {
      const row = rows.find((r) => r.controlId === c)!;
      return (await updateStaged(s, jobId, row.id, { reviewState }, row))!;
    };
    const item = await decide(controlId, 'ACCEPTED');
    const other = rejectedId ? await decide(rejectedId, 'REJECTED') : undefined;
    return { job, jobId, id: item.id, item, other };
  };
  const stagedState = async (jobId: string, id?: string) => (await listStaged(s, jobId)).find((r) => !id || r.id === id)?.reviewState;
  const held = await seedStaged(CONTROL_SSP_HELD);
  let release: () => void = () => undefined;
  let entered: () => void = () => undefined;
  const released = new Promise<void>((resolve) => (release = resolve));
  const inside = new Promise<void>((resolve) => (entered = resolve));
  const bCommit = commitStaged(s, held.jobId, held.id, async () => {
    entered();
    await released;
    return true;
  });
  bCommit.catch(() => undefined);
  await Promise.race([inside, bCommit]); // the commit holds the row from here
  let rejectDone = false;
  const bReject = updateStaged(s, held.jobId, held.id, { reviewState: 'REJECTED' }, held.item).finally(() => {
    rejectDone = true;
  });
  bReject.catch(() => undefined);
  check(await waitsOnAnyLock(), 'the rejection waits for the row');
  check(!rejectDone, 'the rejection has not been answered yet');
  release();
  check((await bCommit) === 'COMMITTED', 'the commit finishes');
  check((await bReject) === null, 'the rejection is refused');
  check((await stagedState(held.jobId)) === 'COMMITTED', 'the suggestion stays COMMITTED');

  // ---- Phase 13: a commit waits for an uncommitted rejection and then skips the suggestion (#475) ----
  console.log('\nPhase 13: an SSP commit waits for an uncommitted rejection and skips the suggestion');
  const rejectedItem = await seedStaged(CONTROL_SSP_REJECTED);
  await beginScoped(cA);
  await cA.query("UPDATE staged_controls SET review_state = 'REJECTED' WHERE tenant_id = $1 AND id = $2", [TENANT, rejectedItem.id]);
  let commitDone = false;
  const bSsp = commitReviewedSuggestions(s, rejectedItem.job, 'serial-proof').finally(() => {
    commitDone = true;
  });
  bSsp.catch(() => undefined);
  check(await waitsOnAnyLock(), 'the commit waits for the row');
  check(!commitDone, 'the commit has not decided yet');
  await cA.query('COMMIT');
  const ssp = await bSsp;
  check(ssp.skipped.join() === rejectedItem.id && ssp.committed.length === 0 && ssp.conflicts.length === 0, 'the suggestion is skipped');
  check((await readControlAssessments(s)).get(CONTROL_SSP_REJECTED) === undefined, 'no control row was written');
  check((await stagedState(rejectedItem.jobId)) === 'REJECTED', 'the suggestion stays REJECTED');

  // ---- Phase 14: an accept that loses to a rejection writes no label (#475) ----
  console.log('\nPhase 14: accepting a responsibility suggestion waits for an uncommitted rejection and writes nothing');
  const actor = { actor: 'serial-proof', userId: null };
  const objectiveId = objectiveIds(CONTROL)[0];
  const staging = await createImport(
    s,
    { providerVendorId: null, frameworkId: 'CMMC_L1', csvSha256: '0'.repeat(64), csvBytes: 1, rowCount: 1, skippedCount: 0 },
    [{ controlId: CONTROL, objectiveId, responsibility: 'SHARED', providerVendorId: null, sourceLine: 2 }],
    actor
  );
  const suggestion = staging.suggestions[0];
  await beginScoped(cA);
  await cA.query("UPDATE program_responsibility_suggestions SET review_state = 'REJECTED', reviewed_at = NOW() WHERE tenant_id = $1 AND id = $2", [TENANT, suggestion.id]);
  let acceptDone = false;
  const bAccepting = acceptSuggestion(s, suggestion, false, actor).finally(() => {
    acceptDone = true;
  });
  bAccepting.catch(() => undefined);
  check(await waitsOnAnyLock(), 'the accept waits for the suggestion row');
  check(!acceptDone, 'the accept has not decided yet');
  await cA.query('COMMIT');
  check((await bAccepting) === 'already_decided', 'the accept is told the suggestion was already decided');
  check(!(await readObjectives(s)).some((o) => o.objectiveId === objectiveId), 'no objective row was written');
  check((await listObjectiveEvents(s, objectiveId, 10)).length === 0, 'no objective history event was written');
  check((await getSuggestion(s, staging.import.id, suggestion.id))?.reviewState === 'REJECTED', 'the suggestion stays REJECTED');

  // ---- Phase 15: closing an import and reopening a suggestion serialize on the job's row (#482) ----
  console.log('\nPhase 15a: the close waits for an uncommitted reopen and leaves the import open');
  const r = await seedStaged(CONTROL_CLOSE_ITEM, CONTROL_CLOSE_OTHER);
  await beginScoped(cA);
  await cA.query('SELECT id FROM ssp_import_jobs WHERE tenant_id = $1 AND id = $2 FOR SHARE', [TENANT, r.jobId]);
  await cA.query("UPDATE staged_controls SET review_state = 'PENDING', reviewed_by = NULL, reviewed_at = NULL WHERE tenant_id = $1 AND id = $2", [TENANT, r.other!.id]);
  let closingDone = false;
  const bClosing = commitReviewedSuggestions(s, r.job, 'serial-proof').finally(() => {
    closingDone = true;
  });
  bClosing.catch(() => undefined);
  check(await waitsOnAnyLock(), 'the close waits for the job row');
  check(!closingDone, 'the commit has not finished yet');
  await cA.query('COMMIT');
  const closing = await bClosing;
  check(closing.committed.join() === r.id, 'the accepted suggestion is committed');
  check((await getJob(s, r.jobId))?.status === 'READY_FOR_REVIEW', 'the import stays open for review');
  check((await stagedState(r.jobId, r.other!.id)) === 'PENDING', 'the reopened suggestion is PENDING');

  console.log('\nPhase 15b: a reopen waits for an uncommitted close and is then refused');
  const q = await seedStaged(CONTROL_CLOSED_ITEM, CONTROL_CLOSED_OTHER);
  await commitStaged(s, q.jobId, q.id, async () => true);
  await beginScoped(cA);
  await cA.query('SELECT id FROM ssp_import_jobs WHERE tenant_id = $1 AND id = $2 FOR UPDATE', [TENANT, q.jobId]);
  await cA.query("UPDATE ssp_import_jobs SET status = 'COMMITTED' WHERE tenant_id = $1 AND id = $2", [TENANT, q.jobId]);
  let reopenDone = false;
  const bReopen = updateStaged(s, q.jobId, q.other!.id, { reviewState: 'PENDING', reviewedBy: null, reviewedAt: null }, q.other!).finally(() => {
    reopenDone = true;
  });
  bReopen.catch(() => undefined);
  check(await waitsOnAnyLock(), 'the reopen waits for the job row');
  check(!reopenDone, 'the reopen has not been answered yet');
  await cA.query('COMMIT');
  check((await bReopen) === null, 'the reopen is refused');
  check((await stagedState(q.jobId, q.other!.id)) === 'REJECTED', 'the suggestion stays REJECTED');
  check((await getJob(s, q.jobId))?.status === 'COMMITTED', 'the import is closed');

  if (failures === 0) {
    console.log(`\nVerdict: control writes serialize on FOR UPDATE (B waited ${tBDone - tCommitA} ms for A's commit); a stale expectedUpdatedAt is refused under concurrency; Met decisions and member changes serialize on their advisory locks, a member change reads the caller's role and the owner accounts after that wait, an invitation write reads the caller's role after it, and an accept takes the member lock before the invitation row; an SSP commit, a review decision and a responsibility accept serialize on the suggestion's row (phases 1 to 14); closing an SSP import and reopening a suggestion serialize on the job's row (15 phases in all).`);
  }
} catch (err) {
  const e = err as { name?: string; code?: string };
  console.log(`  ✗ FAIL: unexpected error ${e?.name ?? 'Error'}${e?.code ? ` (SQLSTATE/code ${e.code})` : ''}`);
  failures++;
} finally {
  for (const c of [cA, cB]) {
    if (!c) continue;
    await c.query('ROLLBACK').catch(() => undefined);
    c.release();
  }
  if (scope) {
    const s = scope;
    await queryWithProgram(s, 'DELETE FROM control_assessment_events WHERE tenant_id = $1', [TENANT]).catch(() => undefined);
    await queryWithProgram(s, 'DELETE FROM control_assessments WHERE tenant_id = $1', [TENANT]).catch(() => undefined);
    await queryWithProgram(s, 'DELETE FROM control_objective_events WHERE tenant_id = $1', [TENANT]).catch(() => undefined);
    await queryWithProgram(s, 'DELETE FROM control_objectives WHERE tenant_id = $1', [TENANT]).catch(() => undefined);
    // their suggestions go with them (ON DELETE CASCADE), and both go before the program
    await queryWithProgram(s, 'DELETE FROM ssp_import_jobs WHERE tenant_id = $1', [TENANT]).catch(() => undefined);
    await queryWithProgram(s, 'DELETE FROM program_responsibility_imports WHERE tenant_id = $1', [TENANT]).catch(() => undefined);
    await queryWithTenant(TENANT, 'DELETE FROM tenant_users WHERE tenant_id = $1', [TENANT]).catch(() => undefined);
    await queryWithTenant(TENANT, 'DELETE FROM programs WHERE tenant_id = $1', [TENANT]).catch(() => undefined);
    await queryWithTenant(TENANT, 'DELETE FROM tenant_invitations WHERE tenant_id = $1', [TENANT]).catch(() => undefined);
    await queryWithTenant(TENANT, 'DELETE FROM tenants WHERE id = $1', [TENANT]).catch(() => undefined);
  }
  await pool.query('DELETE FROM local_users WHERE id = ANY($1::text[])', [[`${TENANT}_a`, `${TENANT}_b`]]).catch(() => undefined);
  await pool.end().catch(() => undefined);
}

if (failures > 0) console.log(`\n${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
