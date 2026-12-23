import './testEnv';
import './localAuthEnv';
import { VM_TEST_VAULT } from './vmEnv';
import fs from 'fs';
import util from 'util';
import { server } from '../server/index';
import { base32Decode, generateTotp } from '../server/auth/totp';
import { __resetMemoryLocalUsersForTests, createLocalUser } from '../server/auth/localUsers';
import { __resetMemoryTenantsForTests, createTenantWithOwner, getTenantSuspendedAt, setTenantSuspension, updateTenantMemberProfile, upsertTenantMember } from '../server/db';
import { __resetMemoryInvitationsForTests } from '../server/invitations';
import { __resetPlatformSetupForTests, addPlatformAdmin } from '../server/platformSetup';
import { __resetLoginThrottleForTests, __resetMfaStateForTests, __setMfaClockForTests } from '../server/routes/auth';
import { __resetSessionsForTests } from '../server/auth/sessionStore';
import { __resetMfaRequirementCacheForTests } from '../server/auth/mfaEnforcement';
import { __resetAccountEventsForTests } from '../server/auth/accountEvents';
import { vmIngestRateLimiter, vmTokenRateLimiter } from '../server/routes/vmIngest';
import { sessionCookieFrom } from './sessionCookieJar';
import { firstProgram } from './programFixture';

/**
 * Organization suspension (issue #416), end to end through the real server: the platform administrator's suspend and reactivate
 * (step-up code, idempotence), what a suspended organization refuses (signed-in members and service tokens), what stays open, and the
 * account events that record it (ids only). Also the platform administrator's list of organizations (issue #424): who may read it, the
 * exact fields, the active member count and membership. Boots the server on port 8080: run it alone.
 */
const BASE = 'http://127.0.0.1:8080/api/v1';
const PW = 'correct horse battery staple';
const T = Math.floor(Date.now() / 30000) * 30000 + 1000;
const STEP = 30000;
const HTTPS = { 'X-Forwarded-Proto': 'https' };
const T1 = 't416_one';
const T2 = 't416_two';
const NAME_1 = 'Zulu Quartz Defense ZQ416';
const NAME_2 = 'Yankee Quartz Defense ZQ416';
const CONTROL = 'AC.L1-3.1.1';
const REFUSAL = {
  error: 'This organization is suspended. Its data cannot be opened or changed until a platform administrator reactivates it.',
  reason: 'tenant_suspended',
};
const TOKEN_REFUSAL = { error: 'tenant_suspended', code: 'tenant_suspended' };
const out = { log: console.log.bind(console), error: console.error.bind(console) };

let passed = 0;
let total = 0;
function assert(condition: boolean, name: string, detail?: unknown) {
  total++;
  if (condition) {
    passed++;
    out.log(`  ✓ PASS: ${name}`);
  } else {
    out.error(`  ✗ FAIL: ${name}${detail !== undefined ? ` -> ${JSON.stringify(detail)}` : ''}`);
  }
}

async function call(method: string, path: string, opts: { token?: string; tenant?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  __resetLoginThrottleForTests();
  vmIngestRateLimiter.reset();
  vmTokenRateLimiter.reset();
  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...opts.headers };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.tenant) headers['x-tenant-id'] = opts.tenant;
  const res = await fetch(`${BASE}${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  const text = await res.text();
  let body: Record<string, any> | null = null;
  try {
    body = JSON.parse(text);
  } catch {
    /* no body (204) */
  }
  const cookie = sessionCookieFrom(res.headers);
  if (body && cookie && body.token === undefined) body.token = cookie;
  return { status: res.status, headers: res.headers, body, text };
}

interface Acct {
  email: string;
  id: string;
  secret: Buffer | null;
  k: number;
}
const setClock = (ms: number | null) => __setMfaClockForTests(ms === null ? null : () => ms);
const fresh = (a: Acct): string => {
  a.k += 1;
  setClock(T + a.k * STEP);
  return generateTotp(a.secret!, T + a.k * STEP);
};
const login = (email: string) => call('POST', '/auth/login', { body: { email, password: PW } });
async function mk(name: string): Promise<Acct> {
  const email = `${name}@suspend416.mil`;
  const u = await createLocalUser({ email, name: `Name ${name}`, password: PW });
  return { email, id: u.id, secret: null, k: 0 };
}
async function enrol(a: Acct): Promise<void> {
  process.env.MFA_REQUIRED = 'off';
  const token: string = (await login(a.email)).body?.token;
  const start = await call('POST', '/auth/mfa/enrol/start', { token });
  a.secret = start.body?.secret ? base32Decode(start.body.secret) : null;
  a.k = 0;
  setClock(T);
  await call('POST', '/auth/mfa/enrol/confirm', { token, body: { code: generateTotp(a.secret!, T) } });
}

function shutdown(code: number) {
  process.exitCode = code;
  try { fs.rmSync(VM_TEST_VAULT, { recursive: true, force: true }); } catch { /* best effort */ }
  server.closeAllConnections();
  server.close();
}

async function run() {
  await new Promise((r) => setTimeout(r, 500));
  __resetMemoryLocalUsersForTests();
  __resetMemoryTenantsForTests();
  __resetPlatformSetupForTests();
  __resetMemoryInvitationsForTests();
  __resetMfaStateForTests();
  __resetSessionsForTests();
  __resetMfaRequirementCacheForTests();
  __resetAccountEventsForTests();
  process.env.MFA_REQUIRED = 'off';
  setClock(T);

  const captured: string[] = [];
  const grab = (...args: unknown[]) => void captured.push(util.format(...args));

  const adm = await mk('admin416');
  await addPlatformAdmin({ userId: adm.id, email: adm.email });
  await enrol(adm);
  const alice = await mk('alice416');
  const bob = await mk('bob416');
  for (const [id, name] of [[T1, NAME_1], [T2, NAME_2]]) {
    await createTenantWithOwner(
      { id, name, systemName: 'sys', systemOwner: 'owner', enabledFrameworks: ['CMMC_L1'], primaryFramework: 'CMMC_L1' },
      { userId: alice.id, email: alice.email, name: 'Name alice416' }
    );
    await firstProgram(id);
  }
  await upsertTenantMember(T1, { userId: bob.id, email: bob.email, name: 'Name bob416', role: 'ASSESSOR' });

  // Everyone signs in before anything is suspended: the earlier sessions are what must be refused.
  const adminStep1 = await login(adm.email);
  const adminTok = (adminStep1.body?.mfa === 'verify'
    ? (await call('POST', '/auth/mfa/verify', { body: { mfaToken: adminStep1.body.mfaToken, code: fresh(adm) } })).body?.token
    : adminStep1.body?.token) as string;
  const aliceTok = (await login(alice.email)).body?.token as string;
  const bobTok = (await login(bob.email)).body?.token as string;
  const created = await call('POST', `/tenants/${T1}/vm/tokens`, { token: aliceTok, tenant: T1, body: { name: 'exporter' }, headers: HTTPS });
  const vmToken = created.body?.token as string;
  assert(created.status === 201 && typeof vmToken === 'string', 'setup: a service token for T1', [created.status, created.body?.error]);

  const events = async () => ((await call('GET', '/platform/account-events?limit=200', { token: adminTok })).body?.events ?? []) as Array<Record<string, any>>;
  const suspensionEvents = async (action: string) => (await events()).filter((e) => e.action === action && e.tenantId === T1);
  const put = (id: string, body: unknown, token: string | null = adminTok) =>
    call('PUT', `/platform/tenants/${encodeURIComponent(id)}/suspension`, { token: token ?? undefined, body });
  const putWithCode = (id: string, suspended: unknown) => put(id, { suspended, code: fresh(adm) });
  const controls = (token: string, tenant: string) => call('GET', '/controls', { token, tenant });
  const whoami = () => call('GET', '/vm/whoami', { token: vmToken, headers: HTTPS });
  const list = (token?: string) => call('GET', '/platform/tenants', { token });
  const rowOf = async (id: string) => (await list(adminTok)).body?.tenants?.find((t: any) => t.id === id);

  out.log('--- TS1 to TS26: suspend, what is refused and what stays open, reactivate, the organization list ---');
  console.log = grab;
  console.warn = grab;
  console.error = grab;

  const ts1 = await put(T1, { suspended: true, code: '000000' }, null);
  assert(ts1.status === 401, 'TS1: PUT with no session -> 401', ts1.status);

  const ts2 = await put(T1, { suspended: true, code: '000000' }, aliceTok);
  assert(
    ts2.status === 403 && ts2.body?.error === 'Forbidden: only a platform administrator can suspend or reactivate an organization' && (await getTenantSuspendedAt(T1)) === null,
    'TS2: an organization owner who is not a platform administrator -> 403, T1 not suspended',
    [ts2.status, ts2.body]
  );

  const ts3a = await put(T1, { suspended: 'yes' });
  const ts3b = await put('a.b', { suspended: true });
  assert([ts3a, ts3b].every((r) => r.status === 400 && r.body?.reason === 'invalid_request'), 'TS3: a non-boolean suspended and a bad id -> 400 invalid_request, before the code is asked for', [ts3a.body, ts3b.body]);

  const ts4a = await put(T1, { suspended: true });
  const ts4b = await put(T1, { suspended: true, code: '000000' });
  assert(
    ts4a.status === 400 && ts4a.body?.reason === 'code_required' && ts4b.status === 403 && ts4b.body?.reason === 'invalid_code' && (await getTenantSuspendedAt(T1)) === null,
    'TS4: no code -> 400 code_required; a wrong code -> 403 invalid_code; T1 not suspended',
    [ts4a.status, ts4b.status]
  );

  const ts5 = await putWithCode('t_missing', true);
  assert(
    ts5.status === 404 && ts5.body?.reason === 'not_found' && ts5.body?.error === 'Organization not found' && !(await events()).some((e) => e.action === 'tenant_suspended'),
    'TS5: an unknown organization with a good code -> 404 not_found, no event',
    [ts5.status, ts5.body]
  );

  const ts6 = await putWithCode(T1, true);
  const at = ts6.body?.suspendedAt as string;
  assert(
    ts6.status === 200 && /no-store/.test(ts6.headers.get('cache-control') ?? '') && ts6.body?.tenantId === T1 && ts6.body?.suspended === true && ts6.body?.changed === true && typeof at === 'string' && new Date(at).toISOString() === at,
    'TS6: suspend T1 -> 200, no-store, suspended, changed, an ISO suspendedAt',
    [ts6.status, ts6.body]
  );

  const ts7 = await putWithCode(T1, true);
  assert(
    ts7.status === 200 && ts7.body?.changed === false && ts7.body?.suspendedAt === at && (await suspensionEvents('tenant_suspended')).length === 1,
    'TS7: suspending again -> changed false, the same suspendedAt, still one tenant_suspended event',
    ts7.body
  );

  const ts8a = await controls(aliceTok, T1);
  const ts8b = await controls(bobTok, T1);
  assert(
    [ts8a, ts8b].every((r) => r.status === 403 && util.isDeepStrictEqual(r.body, REFUSAL)),
    'TS8: GET /controls on T1 by the owner and the assessor, with their earlier sessions -> 403 with the suspension body',
    [ts8a.status, ts8a.body, ts8b.status]
  );

  const ts9 = await call('PUT', `/controls/${CONTROL}`, { token: aliceTok, tenant: T1, body: { status: 'NOT_MET', implementationNotes: 'ZQ416-WRITE' } });
  assert(ts9.status === 403 && ts9.body?.reason === 'tenant_suspended', 'TS9: a control write on T1 -> 403 tenant_suspended', [ts9.status, ts9.body]);

  const ts10 = await controls(aliceTok, T2);
  assert(ts10.status === 200, 'TS10: the owner still reads T2', ts10.status);

  const me = await call('GET', '/me', { token: aliceTok });
  const notices = await call('GET', '/me/notices', { token: aliceTok });
  const mine = await call('GET', '/tenants', { token: aliceTok });
  const health = await call('GET', '/health');
  const listed = (id: string) => (mine.body?.tenants ?? []).find((t: any) => t.id === id);
  assert([me, notices, mine, health].every((r) => r.status === 200), 'TS11: /me, /me/notices, /tenants and /health stay open', [me.status, notices.status, mine.status, health.status]);
  assert(listed(T1)?.suspendedAt === at && listed(T2)?.suspendedAt === null, 'TS11: GET /tenants carries suspendedAt for T1 and null for T2', [listed(T1)?.suspendedAt, listed(T2)?.suspendedAt]);

  const ts12 = await call('PATCH', `/tenants/${T1}`, { token: aliceTok, tenant: T1, body: { suspendedAt: null, name: 'X' } });
  assert(ts12.status === 403 && ts12.body?.reason === 'tenant_suspended' && (await getTenantSuspendedAt(T1)) === at, 'TS12: the owner cannot clear the suspension through the settings', [ts12.status, ts12.body]);

  const ts13 = await controls(adminTok, T1);
  assert(ts13.status === 403 && ts13.body?.reason !== 'tenant_suspended', 'TS13: a platform administrator who is not a member -> 403 as before, not tenant_suspended', [ts13.status, ts13.body]);

  const ts21 = await list();
  assert(ts21.status === 401 && ts21.body?.tenants === undefined, 'TS21: GET /platform/tenants with no session -> 401, no organizations', [ts21.status, ts21.body]);

  const ts22 = await list(aliceTok);
  assert(
    ts22.status === 403 &&
      util.isDeepStrictEqual(ts22.body, { error: 'Forbidden: only a platform administrator can list the organizations' }) &&
      [T1, T2, NAME_1, NAME_2].every((s) => !ts22.text.includes(s)),
    'TS22: an organization owner who is not a platform administrator -> 403, no name or id',
    [ts22.status, ts22.body]
  );

  // TS6 and TS8 already prove suspending a non-member organization and refusing its members; TS23 proves the admin was not a member.
  const ts23 = await list(adminTok);
  assert(
    ts23.status === 200 && /no-store/.test(ts23.headers.get('cache-control') ?? '') &&
      util.isDeepStrictEqual(ts23.body, {
        tenants: [
          { id: T2, name: NAME_2, suspendedAt: null, memberCount: 1, isMember: false },
          { id: T1, name: NAME_1, suspendedAt: at, memberCount: 2, isMember: false },
        ],
        truncated: false,
      }),
    'TS23: the platform administrator gets every organization by name, with exactly these fields',
    [ts23.status, ts23.body]
  );

  await updateTenantMemberProfile(T1, bob.id, { accessExpiresOn: '2020-01-01' }, alice.id);
  const expiredCount = (await rowOf(T1))?.memberCount;
  await updateTenantMemberProfile(T1, bob.id, { accessExpiresOn: null }, alice.id);
  const restoredCount = (await rowOf(T1))?.memberCount;
  assert(expiredCount === 1 && restoredCount === 2, 'TS24: an expired membership is not counted, and counts again once the expiry is cleared', [expiredCount, restoredCount]);

  await upsertTenantMember(T1, { userId: adm.id, email: adm.email, name: 'Name admin416', role: 'VIEWER' });
  const ts25a = await rowOf(T1);
  const ts25b = await rowOf(T2);
  assert(ts25a?.isMember === true && ts25a?.memberCount === 3 && ts25b?.isMember === false, 'TS25: once the administrator joins T1 the list marks it, and not T2', [ts25a, ts25b]);
  const ts14= await controls(adminTok, T1);
  assert(ts14.status === 200, 'TS14: a platform administrator who is a member of T1 reads it while suspended', [ts14.status, ts14.body?.error]);

  const ts15a = await whoami();
  const ts15b = await call('POST', '/vm/ingest', { token: vmToken, body: {}, headers: HTTPS });
  assert(
    [ts15a, ts15b].every((r) => r.status === 403 && util.isDeepStrictEqual(r.body, TOKEN_REFUSAL)),
    'TS15: the service token is refused on whoami and ingest with the service body',
    [ts15a.status, ts15a.body, ts15b.status, ts15b.body]
  );

  const ts16 = await putWithCode(T1, false);
  assert(ts16.status === 200 && ts16.body?.suspended === false && ts16.body?.suspendedAt === null && ts16.body?.changed === true, 'TS16: reactivate -> 200, not suspended, changed', [ts16.status, ts16.body]);
  const after = await controls(aliceTok, T1);
  const who = await whoami();
  assert(after.status === 200 && who.status === 200, 'TS16: the earlier session reads T1 again and the same service token works', [after.status, who.status]);
  assert(after.text.includes(CONTROL) && !after.text.includes('ZQ416-WRITE'), 'TS9: the refused write left no trace on the control');
  const ts26 = await rowOf(T1);
  assert(ts26?.suspendedAt === null, 'TS26: the list shows T1 as not suspended after the reactivation', ts26);

  const ts17 = await putWithCode(T1, false);
  assert(
    ts17.status === 200 && ts17.body?.changed === false && ts17.body?.suspendedAt === null && (await suspensionEvents('tenant_reactivated')).length === 1,
    'TS17: reactivating again -> changed false, still one tenant_reactivated event',
    ts17.body
  );

  const both = [...(await suspensionEvents('tenant_suspended')), ...(await suspensionEvents('tenant_reactivated'))];
  assert(
    both.length === 2 && both.every((e) => e.actorKind === 'admin' && e.actorUserId === adm.id && e.targetUserId === adm.id && e.tenantId === T1 && util.isDeepStrictEqual(e.details, {})),
    'TS18: both events are by and about the administrator, scoped to T1, with no details',
    both
  );

  await assertRejects(
    () => setTenantSuspension(T2, true, async () => { throw new Error('x'); }),
    'TS20: a failed event write rejects the suspension'
  );
  assert((await getTenantSuspendedAt(T2)) === null, 'TS20: and T2 is not suspended');

  const text = JSON.stringify(await events()) + captured.join('\n');
  assert(
    captured.length > 0 && !text.includes(NAME_1) && !text.includes(NAME_2) && !text.includes('@suspend416.mil'),
    'TS19: no organization name and no email in the console output or the account events',
    captured.filter((l) => l.includes('ZQ416') || l.includes('@suspend416.mil')).length
  );

  setClock(null);
  out.log('\n================================================================');
  out.log(`📊 TEST RESULTS: ${passed} / ${total} TESTS PASSED (${Math.round((passed / total) * 100)}%)`);
  out.log('================================================================\n');
  shutdown(passed === total ? 0 : 1);
}

async function assertRejects(run: () => Promise<unknown>, name: string) {
  try {
    await run();
    assert(false, name);
  } catch {
    assert(true, name);
  }
}

run().catch((err) => {
  out.error('Unexpected test error:', err);
  shutdown(1);
});
