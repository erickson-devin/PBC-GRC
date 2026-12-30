import './testEnv';
import './localAuthEnv';
import fs from 'fs';
import { server } from '../server/index';
import { __resetMemoryLocalUsersForTests } from '../server/auth/localUsers';
import { __resetMemoryTenantsForTests, createTenantWithOwner } from '../server/db';
import { __resetMemoryInvitationsForTests } from '../server/invitations';
import { __resetPlatformSetupForTests, isSetupRequired, removePlatformAdmin, setupTokenWarnings } from '../server/platformSetup';
import { __resetSetupThrottleForTests } from '../server/routes/setup';
import { __resetLoginThrottleForTests } from '../server/routes/auth';
import { base32Decode, generateTotp } from '../server/auth/totp';
import { sessionCookieFrom } from './sessionCookieJar';

/**
 * First-time setup wizard: the one public endpoint that creates an administrator. It must work exactly once and then
 * lock itself for good (also against a race), validate before writing, and leave nothing behind on a rejected attempt.
 */
const BASE = 'http://127.0.0.1:8080/api/v1';
const PASSWORD = 'correct horse battery staple';

let passed = 0;
let total = 0;
function assert(condition: boolean, name: string, detail?: unknown) {
  total++;
  if (condition) {
    passed++;
    console.log(`  ✓ PASS: ${name}`);
  } else {
    console.error(`  ✗ FAIL: ${name}${detail !== undefined ? ` -> ${JSON.stringify(detail)}` : ''}`);
  }
}

async function call(method: string, path: string, opts: { token?: string; tenant?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.tenant) headers['x-tenant-id'] = opts.tenant;
  const res = await fetch(`${BASE}${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  let body: any = null;
  try {
    body = await res.json();
  } catch {
    /* no body */
  }
  // Mirrors the browser's cookie jar: a session arrives as a cookie, kept as body.token so the existing `body.token` sites keep working via the bearer path.
  const cookie = sessionCookieFrom(res.headers);
  if (body && cookie && body.token === undefined) body.token = cookie;
  return { status: res.status, body };
}

const payload = (over: Record<string, unknown> = {}) => ({
  companyName: 'Acme Defense LLC',
  adminName: 'Ada Admin',
  email: 'ada@acme-defense.mil',
  password: PASSWORD,
  invites: ['bob@acme-defense.mil', 'cy@acme-defense.mil'],
  ...over,
});
const status = async () => (await call('GET', '/setup/status')).body;
const reset = () => {
  __resetPlatformSetupForTests();
  __resetMemoryLocalUsersForTests();
  __resetMemoryTenantsForTests();
  __resetMemoryInvitationsForTests();
  __resetSetupThrottleForTests();
  __resetLoginThrottleForTests();
};

async function run() {
  reset();
  delete process.env.PLATFORM_ADMIN_EMAILS;
  delete process.env.SETUP_TOKEN;

  console.log('--- A fresh installation ---');
  assert((await status()).setupRequired === true, 'status: setup is required when no administrator exists');
  assert((await status()).tokenRequired === false, 'status: no setup token is asked for unless SETUP_TOKEN is configured');

  console.log('\n--- Validation happens before anything is written ---');
  const bad: Array<[string, Record<string, unknown>, RegExp]> = [
    ['no company name', { companyName: '   ' }, /company/i],
    ['invalid email', { email: 'not-an-email' }, /email/i],
    ['short password', { password: 'short' }, /at least/i],
    ['password equal to the email', { email: 'twelve@acme.mil', password: 'twelve@acme.mil' }, /same as the email/i],
    ['an invalid teammate address', { invites: ['bob@acme-defense.mil', 'nope'] }, /not a valid email/i],
    ['too many invites', { invites: Array.from({ length: 51 }, (_, i) => `u${i}@acme.mil`) }, /at most 50/i],
    ['the MSP admin role for teammates', { inviteRole: 'MSP_ADMIN' }, /role/i],
    ['a non-array invite list', { invites: 'bob@acme.mil' }, /at most|invite/i],
  ];
  for (const [name, over, re] of bad) {
    const r = await call('POST', '/setup', { body: payload(over) });
    assert(r.status === 400 && re.test(r.body?.error ?? ''), `rejected (400): ${name}`, r);
  }
  assert((await status()).setupRequired === true, 'rejected attempts leave setup open: no account, no lock');
  assert((await call('POST', '/auth/login', { body: { email: 'ada@acme-defense.mil', password: PASSWORD } })).status === 401, 'and no account was created by them');

  console.log('\n--- Completing setup ---');
  const done = await call('POST', '/setup', { body: payload({ email: 'ADA@Acme-Defense.mil' }) });
  assert(done.status === 201, 'setup succeeds (201)', done);
  const b = done.body ?? {};
  assert(typeof b.token === 'string' && b.user?.email === 'ada@acme-defense.mil' && b.user?.name === 'Ada Admin', 'it signs the administrator in (email normalised)');
  assert(typeof b.tenant?.id === 'string' && b.tenant?.name === 'Acme Defense LLC', 'it provisions the primary tenant');
  assert(Array.isArray(b.invites) && b.invites.length === 2 && b.invites.every((i: any) => /^inv_/.test(i.token) && i.role === 'ASSESSOR'), 'it stages one-time invitation tokens for each teammate', b.invites);
  assert(!JSON.stringify(b).includes(PASSWORD), 'the password is never echoed back');

  const members0 = await call('GET', `/tenants/${b.tenant.id}/members`, { token: b.token, tenant: b.tenant.id });
  assert(typeof members0.body?.members?.[0]?.account?.lastLoginAt === 'string', 'the session setup issues counts as a sign-in (Last sign-in is set, #257)', members0.body);

  const me = await call('GET', '/me', { token: b.token });
  assert(me.status === 200 && me.body?.isPlatformAdmin === true, '/me: the new user is a platform administrator (stored, not configured)', me.body);
  const tenants = await call('GET', '/tenants', { token: b.token });
  const mine = (tenants.body?.tenants ?? []).find((t: any) => t.id === b.tenant.id);
  assert(Boolean(mine) && mine.role === 'TENANT_OWNER', 'the administrator owns the primary tenant', tenants.body);
  assert(mine?.primaryFramework === 'CMMC_L1' && mine?.enabledFrameworks?.length === 1, 'the tenant starts on the default program (CMMC Level 1)');
  const login = await call('POST', '/auth/login', { body: { email: 'ada@acme-defense.mil', password: PASSWORD } });
  assert(login.status === 200 && typeof login.body?.token === 'string', 'the local account works with the normal login endpoint');
  const admins = await call('GET', '/platform/admins', { token: b.token });
  assert(admins.status === 200 && admins.body?.admins?.some((a: any) => a.email === 'ada@acme-defense.mil'), 'the administrator console lists them', admins.body);

  const listed = await call('GET', `/tenants/${b.tenant.id}/invites`, { token: b.token, tenant: b.tenant.id });
  assert(listed.status === 200 && listed.body?.totalCount === 2 && listed.body.invitations.every((i: any) => i.status === 'PENDING'), 'the invitations are PENDING in the tenant');
  const bobToken = b.invites.find((i: any) => i.email === 'bob@acme-defense.mil').token;
  const bob = await call('POST', '/auth/register-with-invite', { body: { token: bobToken, password: PASSWORD, name: 'Bob' } });
  assert(bob.status === 201 && bob.body?.tenantId === b.tenant.id && bob.body?.role === 'ASSESSOR', 'a staged invitation can be redeemed by the teammate', bob.body);
  const members1 = await call('GET', `/tenants/${b.tenant.id}/members`, { token: b.token, tenant: b.tenant.id });
  const bobRow = (members1.body?.members ?? []).find((m: any) => m.email === 'bob@acme-defense.mil');
  assert(typeof bobRow?.account?.lastLoginAt === 'string', 'registering with an invitation counts as a sign-in too', bobRow);
  const bobMe = await call('GET', '/me', { token: bob.body?.token });
  assert(bobMe.body?.isPlatformAdmin === false, 'an invited teammate is NOT a platform administrator');

  console.log('\n--- Locked down for good ---');
  __resetSetupThrottleForTests(); // the validation cases above used up this address's allowance
  assert((await status()).setupRequired === false, 'status: setup is no longer required');
  const again = await call('POST', '/setup', { body: payload({ companyName: 'Hostile Takeover Inc', email: 'evil@attacker.test' }) });
  assert(again.status === 409 && again.body?.code === 'setup_complete', 'a second setup attempt is refused (409 setup_complete)', again);
  assert((await call('POST', '/auth/login', { body: { email: 'evil@attacker.test', password: PASSWORD } })).status === 401, 'and the attacker account was not created');
  assert((await call('POST', '/setup', { body: {} })).status === 409, 'the refusal does not depend on the payload (an empty body also gets 409)');
  assert(((await call('GET', '/tenants', { token: login.body.token })).body?.tenants ?? []).length === 1, 'and no second tenant appeared');
  await removePlatformAdmin(b.user.id);
  assert((await isSetupRequired()) === false && (await status()).setupRequired === false, 'even if the administrator record is removed, the lock stays: setup does not reopen');
  assert((await call('POST', '/setup', { body: payload({ email: 'evil2@attacker.test' }) })).status === 409, 'and setup is still refused');

  console.log('\n--- Two simultaneous attempts on a fresh install: exactly one wins ---');
  reset();
  const results = await Promise.all(
    Array.from({ length: 6 }, (_, i) => call('POST', '/setup', { body: payload({ email: `racer${i}@acme.mil`, companyName: `Racer ${i}`, invites: [] }) }))
  );
  const wins = results.filter((r) => r.status === 201);
  const refused = results.filter((r) => r.status === 409);
  assert(wins.length === 1 && refused.length === 5, 'exactly one of six concurrent setups succeeds, the rest get 409', results.map((r) => r.status));
  const winnerEmail = wins[0]?.body?.user?.email as string;
  const adminList = await call('GET', '/platform/admins', { token: wins[0]?.body?.token });
  assert(adminList.body?.admins?.length === 1 && adminList.body.admins[0].email === winnerEmail, 'and there is exactly one platform administrator');
  let strays = 0;
  for (let i = 0; i < 6; i++) {
    const email = `racer${i}@acme.mil`;
    const r = await call('POST', '/auth/login', { body: { email, password: PASSWORD } });
    if (r.status === 200 && email !== winnerEmail) strays++;
  }
  assert(strays === 0, 'the losing attempts left no account behind');

  console.log('\n--- A configured administrator means setup is not needed ---');
  reset();
  process.env.PLATFORM_ADMIN_EMAILS = 'ops@acme.mil';
  assert((await status()).setupRequired === false, 'PLATFORM_ADMIN_EMAILS set: the wizard is closed');
  assert((await call('POST', '/setup', { body: payload() })).status === 409, 'and cannot be used to add another administrator');
  delete process.env.PLATFORM_ADMIN_EMAILS;

  console.log('\n--- Optional SETUP_TOKEN ---');
  reset();
  process.env.SETUP_TOKEN = 'let-me-in-0123456789';
  assert((await status()).tokenRequired === true, 'status tells the browser to ask for the token');
  const noTok = await call('POST', '/setup', { body: payload() });
  assert(noTok.status === 403 && noTok.body?.code === 'invalid_setup_token', 'no token: refused (403)');
  const wrongTok = await call('POST', '/setup', { body: payload({ setupToken: 'guess' }) });
  assert(wrongTok.status === 403, 'wrong token: refused (403)');
  assert((await status()).setupRequired === true, 'a refused attempt leaves setup open for the real operator');
  const okTok = await call('POST', '/setup', { body: payload({ setupToken: 'let-me-in-0123456789', invites: [] }) });
  assert(okTok.status === 201, 'the right token completes setup', okTok);
  assert((await status()).tokenRequired === false, 'and once locked the token is no longer mentioned');
  delete process.env.SETUP_TOKEN;

  console.log('\n--- AUTH_MODE unset (local accounts are the default) ---');
  reset();
  delete process.env.AUTH_MODE;
  assert((await status()).setupRequired === true, 'with AUTH_MODE unset a fresh install still needs setup');
  process.env.AUTH_MODE = 'local';

  console.log('\n--- An existing install: a tenant but no administrator ---');
  reset();
  assert((await status()).setupRequired === true, 'no administrator and no tenant: setup is required');
  await createTenantWithOwner(
    { id: 'tenant-legacy-0001', name: 'Legacy Org', systemName: 'Legacy Enclave', systemOwner: 'Owner', enabledFrameworks: ['CMMC_L1'], primaryFramework: 'CMMC_L1' },
    { userId: 'u_legacy', email: 'owner@legacy.mil', name: 'Owner' }
  );
  assert((await status()).setupRequired === false, 'once any tenant exists the wizard is closed, so it cannot be used to claim the install');
  const legacy = await call('POST', '/setup', { body: payload() });
  assert(legacy.status === 409 && legacy.body?.code === 'setup_complete', 'and POST /setup is refused (409 setup_complete)', legacy);

  console.log('\n--- Licensed frameworks chosen at setup ---');
  reset();
  const tenantOf = async (token: string, id: string) => ((await call('GET', '/tenants', { token })).body?.tenants ?? []).find((t: any) => t.id === id);
  const badFrameworks: Array<[string, unknown]> = [
    ['an unknown framework next to a valid one', ['CMMC_L2', 'FEDRAMP_HIGH']],
    ['SOC 2 (not offered at setup)', ['SOC_2_TYPE_II']],
    ['an alias of a framework id', ['nist-800-53-r5']],
    ['a lower-case framework id', ['cmmc_l2']],
    ['a string instead of a list', 'CMMC_L2'],
    ['null', null],
    ['an object instead of a list', { 0: 'CMMC_L2' }],
    ['a non-string entry', ['CMMC_L2', 42]],
    ['a null entry', [null]],
    ['more than 10 entries', Array.from({ length: 11 }, () => 'CMMC_L1')],
  ];
  for (const [name, frameworks] of badFrameworks) {
    const r = await call('POST', '/setup', { body: payload({ frameworks, invites: [] }) });
    assert(r.status === 400 && r.body?.code === 'invalid_frameworks' && /framework/i.test(r.body?.error ?? ''), `rejected (400 invalid_frameworks): ${name}`, r);
  }
  __resetSetupThrottleForTests();
  assert((await status()).setupRequired === true, 'rejected framework choices leave setup open');
  assert((await call('POST', '/auth/login', { body: { email: 'ada@acme-defense.mil', password: PASSWORD } })).status === 401, 'and created no account');

  const two = await call('POST', '/setup', { body: payload({ frameworks: ['CMMC_L2', 'NIST_800_53_REV5'], invites: [] }) });
  assert(two.status === 201, 'two licensed frameworks: setup succeeds (201)', two);
  const twoTenant = await tenantOf(two.body?.token, two.body?.tenant?.id);
  assert(twoTenant?.primaryFramework === 'CMMC_L2' && JSON.stringify(twoTenant?.enabledFrameworks) === '["CMMC_L2","NIST_800_53_REV5"]', 'the first one is the primary and both are enabled, in order', twoTenant);
  const l2Program = await call('POST', `/tenants/${two.body?.tenant?.id}/programs`, { token: two.body?.token, tenant: two.body?.tenant?.id, body: { name: 'L2 Enclave', frameworkId: 'CMMC_L2' } });
  assert(l2Program.status === 201 && l2Program.body?.program?.frameworkId === 'CMMC_L2', 'a CMMC Level 2 program can be created straight away', l2Program);
  const hipaaProgram = await call('POST', `/tenants/${two.body?.tenant?.id}/programs`, { token: two.body?.token, tenant: two.body?.tenant?.id, body: { name: 'HIPAA', frameworkId: 'HIPAA_SECURITY' } });
  assert(hipaaProgram.status === 403 && hipaaProgram.body?.code === 'framework_not_enabled', 'a framework that was not chosen is still refused (403 framework_not_enabled)', hipaaProgram);
  const late = await call('POST', '/setup', { body: payload({ email: 'late@acme.mil', frameworks: ['bogus'] }) });
  assert(late.status === 409 && late.body?.code === 'setup_complete', 'once locked, the lock check comes before the framework check (409 setup_complete)', late);

  reset();
  const l2l1 = await call('POST', '/setup', { body: payload({ frameworks: ['CMMC_L2', 'CMMC_L1'], invites: [] }) });
  const l2l1Tenant = await tenantOf(l2l1.body?.token, l2l1.body?.tenant?.id);
  assert(l2l1.status === 201 && l2l1Tenant?.primaryFramework === 'CMMC_L2' && JSON.stringify(l2l1Tenant?.enabledFrameworks) === '["CMMC_L2","CMMC_L1"]', 'CMMC L2 listed before CMMC L1: L2 is primary, both enabled', l2l1Tenant);

  reset();
  const dup = await call('POST', '/setup', { body: payload({ frameworks: ['NIST_800_53_REV5', 'CMMC_L2', 'NIST_800_53_REV5', 'CMMC_L1'], invites: [] }) });
  const dupTenant = await tenantOf(dup.body?.token, dup.body?.tenant?.id);
  assert(dup.status === 201 && dupTenant?.primaryFramework === 'NIST_800_53_REV5' && JSON.stringify(dupTenant?.enabledFrameworks) === '["NIST_800_53_REV5","CMMC_L2","CMMC_L1"]', 'duplicates are dropped, order kept, first is primary', dupTenant);

  reset();
  const empty = await call('POST', '/setup', { body: payload({ frameworks: [], invites: [] }) });
  const emptyTenant = await tenantOf(empty.body?.token, empty.body?.tenant?.id);
  assert(empty.status === 201 && emptyTenant?.primaryFramework === 'CMMC_L1' && JSON.stringify(emptyTenant?.enabledFrameworks) === '["CMMC_L1"]', 'an empty list means CMMC Level 1 only', emptyTenant);

  console.log('\n--- With MFA required, the first administrator enrols before getting a session ---');
  reset();
  process.env.MFA_REQUIRED = 'privileged';
  try {
    const staged = await call('POST', '/setup', { body: payload() });
    assert(staged.status === 201 && staged.body?.mfa === 'enrol' && typeof staged.body?.mfaToken === 'string', 'setup returns { mfa: "enrol", mfaToken } (201)', staged.status);
    assert(staged.body?.token === undefined && Array.isArray(staged.body?.invites) && staged.body.invites.length === 2, 'no session token yet, and the 2 invitations are staged');
    const mfaToken: string = staged.body?.mfaToken;
    const started = await call('POST', '/auth/mfa/enrol/start', { body: { mfaToken } });
    assert(started.status === 200 && typeof started.body?.secret === 'string', 'the enrol-stage token starts the enrolment');
    const confirmed = await call('POST', '/auth/mfa/enrol/confirm', {
      body: { mfaToken, code: generateTotp(base32Decode(started.body?.secret), Date.now()) },
    });
    assert(confirmed.status === 200 && typeof confirmed.body?.token === 'string' && confirmed.body?.recoveryCodes?.length === 8, 'confirming with a code from that secret returns the session and the recovery codes', confirmed.status);
    const me = await call('GET', '/me', { token: confirmed.body?.token });
    assert(me.status === 200 && me.body?.isPlatformAdmin === true, 'and the session is the platform administrator\'s', me.body);
  } finally {
    process.env.MFA_REQUIRED = 'off';
  }

  console.log('\n--- A small body limit on the public routes, and no form bodies ---');
  reset();
  const big = payload({ pad: 'x'.repeat(110 * 1024) });
  const tooLarge = await call('POST', '/setup', { body: big });
  assert(tooLarge.status === 413 && tooLarge.body?.code === 'request_too_large', 'PL1: a body over 100 kB to POST /setup is refused (413 request_too_large)', tooLarge);
  assert((await status()).setupRequired === true, 'PL1: and setup stays open');
  for (const route of ['/SETUP/', '/auth/login', '/Auth/Login/', '/invites/preview']) {
    const r = await call('POST', route, { body: big });
    assert(r.status === 413, `PL2: the same body to ${route} is refused (413)`, r.status);
  }
  const anonymous = await call('POST', '/tenants', { body: big });
  assert(anonymous.status === 401, 'PL3: a route behind a session keeps the larger limit (401 without credentials, not 413)', anonymous.status);
  __resetSetupThrottleForTests();
  const largest = payload({
    companyName: 'c'.repeat(200),
    invites: Array.from({ length: 50 }, (_, i) => `${'a'.repeat(60)}${10 + i}@${'b'.repeat(180)}.mil`),
    frameworks: ['CMMC_L2', 'CMMC_L1', 'NIST_800_53_REV5'],
  });
  const largestSize = JSON.stringify(largest).length;
  const accepted = await call('POST', '/setup', { body: largest });
  assert(largestSize < 102400 && accepted.status === 201, 'PL4: the largest legitimate setup body fits under the limit', [largestSize, accepted.status]);
  reset();
  const form = new URLSearchParams({ companyName: 'Acme Defense LLC', email: 'ada@acme-defense.mil', password: PASSWORD });
  const posted = await fetch(`${BASE}/setup`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form.toString() });
  await posted.text();
  assert(posted.status === 400 && (await status()).setupRequired === true, 'PL5: a complete setup posted as a form is not read (400, setup stays open)', posted.status);
  const indexSource = fs.readFileSync('server/index.ts', 'utf8').replace(/\r\n/g, '\n');
  assert(!indexSource.includes('urlencoded'), 'PL6: server/index.ts mounts no form body parser');

  console.log('\n--- Warning when setup is open without a token ---');
  const warned = (required: boolean, env: Record<string, string>) => setupTokenWarnings(required, env as NodeJS.ProcessEnv);
  const open = warned(true, { NODE_ENV: 'production' });
  assert(open.length === 1 && open[0].includes('SETUP_TOKEN'), 'production, setup open, no token: one warning naming SETUP_TOKEN', open);
  assert(warned(true, {}).length === 1, 'an unset NODE_ENV counts as production');
  assert(warned(true, { NODE_ENV: 'production', SETUP_TOKEN: '  ' }).length === 1, 'a blank token counts as unset');
  assert(warned(true, { NODE_ENV: 'production', SETUP_TOKEN: 'x-MARK' }).length === 0, 'no warning when a token is set');
  assert(warned(false, { NODE_ENV: 'production' }).length === 0, 'no warning once setup is not required');
  assert(warned(true, { NODE_ENV: 'development' }).length === 0, 'no warning in development');
  const iInit = indexSource.indexOf('await initDb();');
  assert(iInit > 0 && indexSource.indexOf('setupTokenWarnings(await isSetupRequired())') > iInit, 'server/index.ts logs the warning after the database is ready');

  console.log('\n--- Throttle ---');
  reset();
  let last = 0;
  for (let i = 0; i < 12; i++) last = (await call('POST', '/setup', { body: payload({ email: 'bad' }) })).status;
  assert(last === 429, 'repeated attempts from one address are throttled (429)', last);
}

run()
  .catch((e) => {
    console.error('TEST CRASHED:', e);
    total++;
  })
  .finally(() => {
    server.closeAllConnections();
    server.close();
    console.log('\n================================================================');
    console.log(`📊 TEST RESULTS: ${passed} / ${total} TESTS PASSED (${Math.round((passed / total) * 100)}%)`);
    console.log('================================================================\n');
    process.exit(passed === total ? 0 : 1);
  });
