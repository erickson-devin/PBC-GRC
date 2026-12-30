import './testEnv';
import { readFileSync } from 'node:fs';
import { server } from '../server/index';
import { __failMembershipReadsForTests, __setMembershipClockForTests, listTenantMembers, queryWithTenant, removeTenantMember, saveTenantMember, upsertTenantMember } from '../server/db';
import { __setLocalUserTimesForTests, createLocalUser, setLocalUserDisabled } from '../server/auth/localUsers';
import { NOT_A_MEMBER } from '../server/middleware/authMiddleware';
import { addPlatformAdmin } from '../server/platformSetup';
import { createInvitation, listInvitations } from '../server/invitations';
import type { TenantRole } from '../src/types/tenant';
import { canChangeMemberRole } from '../src/utils/roles';
import { firstProgram } from './programFixture';

/**
 * tenant_users writer: POST /api/v1/tenants/:tenantId/members inserts / updates membership rows, and those rows
 * then drive tenant access and the role used by the write guard. Runs against the in-memory RLS-emulating store
 * (testEnv forces it), which mirrors the INSERT ... ON CONFLICT and tenant-scoped SELECT used on PostgreSQL.
 */
const BASE = 'http://127.0.0.1:8080/api/v1';
const T_A = 'tenant_members_a';
const T_B = 'tenant_members_b';
const T_C = 'tenant_members_c';
const T_D = 'tenant_members_d';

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

const jwt = (claims: Record<string, unknown>) =>
  `h.${Buffer.from(JSON.stringify({ email: 'caller@test.mil', ...claims })).toString('base64')}.mock_pbc_signature`;
const caller = (sub: string, role: string, tenant: string) => jwt({ sub, roles: { [tenant]: role } });

async function call(method: string, path: string, token: string, tenant: string, body?: unknown) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'x-tenant-id': tenant, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, any> | null };
}

const owner = caller('u_owner', 'TENANT_OWNER', T_A);
const newMember = (over: Record<string, unknown> = {}) => ({ userId: 'u_alice', email: 'Alice@Example.mil', name: 'Alice', role: 'ASSESSOR', ...over });

function shutdown(code: number) {
  process.exitCode = code;
  server.closeAllConnections();
  server.close();
}

async function run() {
  await new Promise((r) => setTimeout(r, 500));
  await firstProgram(T_A); // a tenant starts with no program
  await firstProgram(T_B);

  console.log('--- Insert / update ---');
  const empty = await call('GET', `/tenants/${T_A}/members`, owner, T_A);
  assert(empty.status === 200 && empty.body?.totalCount === 0, 'a new tenant has no members', empty);

  const created = await call('POST', `/tenants/${T_A}/members`, owner, T_A, newMember());
  assert(created.status === 201 && created.body?.created === true, 'POST inserts a tenant_users row (201)', created);
  assert(created.body?.member?.role === 'ASSESSOR' && created.body?.member?.tenantId === T_A, 'row carries role and tenant');
  assert(created.body?.member?.email === 'alice@example.mil', 'email is normalized to lowercase', created.body?.member);

  const listed = await call('GET', `/tenants/${T_A}/members`, owner, T_A);
  assert(listed.body?.totalCount === 1 && listed.body?.members?.[0]?.userId === 'u_alice', 'GET lists the inserted member', listed.body);

  const updated = await call('POST', `/tenants/${T_A}/members`, owner, T_A, newMember({ role: 'VIEWER' }));
  assert(updated.status === 200 && updated.body?.created === false && updated.body?.previousRole === 'ASSESSOR', 'second POST updates the role (200, upsert)', updated);
  const afterUpdate = await call('GET', `/tenants/${T_A}/members`, owner, T_A);
  assert(afterUpdate.body?.totalCount === 1 && afterUpdate.body?.members?.[0]?.role === 'VIEWER', 'still one row, role changed');

  console.log('\n--- Membership drives access and role ---');
  // alice authenticates with a token that only claims tenant "elsewhere": her access to T_A can only come from tenant_users.
  const alice = (role?: string) => jwt({ sub: 'u_alice', roles: { tenant_elsewhere: role ?? 'VIEWER' } });
  const bob = jwt({ sub: 'u_bob', roles: { tenant_elsewhere: 'VIEWER' } });
  assert((await call('GET', '/controls', bob, T_A)).status === 403, 'non-member with claims for another tenant -> 403');
  assert((await call('GET', '/controls', alice(), T_A)).status === 200, 'member (added via POST) can read the tenant -> 200');
  const put = { status: 'IN_PROGRESS', implementationNotes: 'members test' };
  assert((await call('PUT', '/controls/AC.L1-3.1.1', alice(), T_A, put)).status === 403, 'role VIEWER from tenant_users => write 403');
  await call('POST', `/tenants/${T_A}/members`, owner, T_A, newMember({ role: 'TENANT_OWNER' }));
  assert((await call('PUT', '/controls/AC.L1-3.1.1', alice(), T_A, put)).status === 200, 'after promotion to TENANT_OWNER => write 200 (role read from tenant_users)');

  console.log('\n--- Authorization of the endpoint itself ---');
  for (const role of ['ASSESSOR', 'VIEWER'] as const) {
    const r = await call('POST', `/tenants/${T_A}/members`, caller(`u_${role}`, role, T_A), T_A, newMember({ userId: 'u_x' }));
    assert(r.status === 403, `${role} cannot add members (403)`, r);
  }
  assert((await call('GET', `/tenants/${T_A}/members`, caller('u_v', 'VIEWER', T_A), T_A)).status === 200, 'VIEWER can list members');
  assert((await call('POST', `/tenants/${T_A}/members`, owner, T_B, newMember())).status === 403, 'URL tenant must match active tenant -> 403');
  assert((await call('POST', `/tenants/${T_A}/members`, owner, T_A, newMember({ userId: 'u_owner', role: 'VIEWER' }))).status === 403, 'cannot change your own role -> 403');
  const escalate = await call('POST', `/tenants/${T_A}/members`, owner, T_A, newMember({ userId: 'u_carol', role: 'MSP_ADMIN' }));
  assert(escalate.status === 403, 'TENANT_OWNER cannot grant MSP_ADMIN -> 403', escalate);
  const msp = caller('u_msp', 'MSP_ADMIN', T_A);
  assert((await call('POST', `/tenants/${T_A}/members`, msp, T_A, newMember({ userId: 'u_carol', role: 'MSP_ADMIN' }))).status === 201, 'MSP_ADMIN can grant MSP_ADMIN -> 201');
  assert((await call('POST', `/tenants/${T_A}/members`, owner, T_A, newMember({ userId: 'u_carol', role: 'VIEWER' }))).status === 403, 'TENANT_OWNER cannot demote an MSP_ADMIN -> 403');

  console.log('\n--- Admin role: manages Assessors and Viewers only ---');
  const admin = caller('u_admin', 'TENANT_ADMIN', T_A);
  const grantAdmin = await call('POST', `/tenants/${T_A}/members`, owner, T_A, newMember({ userId: 'u_dave', email: 'dave@example.mil', role: 'TENANT_ADMIN' }));
  assert(grantAdmin.status === 201 && grantAdmin.body?.member?.role === 'TENANT_ADMIN', 'TENANT_OWNER can grant TENANT_ADMIN -> 201', grantAdmin);
  const adminAdds = await call('POST', `/tenants/${T_A}/members`, admin, T_A, newMember({ userId: 'u_erin', email: 'erin@example.mil', role: 'ASSESSOR' }));
  assert(adminAdds.status === 201, 'an Admin can add an Assessor -> 201', adminAdds);
  assert((await call('POST', `/tenants/${T_A}/members`, admin, T_A, newMember({ userId: 'u_erin', email: 'erin@example.mil', role: 'VIEWER' }))).status === 200, 'an Admin can set an Assessor to Viewer -> 200');
  for (const role of ['TENANT_ADMIN', 'TENANT_OWNER', 'MSP_ADMIN']) {
    const r = await call('POST', `/tenants/${T_A}/members`, admin, T_A, newMember({ userId: 'u_erin', email: 'erin@example.mil', role }));
    assert(r.status === 403 && r.body?.code === 'role_not_grantable', `an Admin cannot raise a member to ${role} -> 403 role_not_grantable`, r);
  }
  const adminRaisesNew = await call('POST', `/tenants/${T_A}/members`, admin, T_A, newMember({ userId: 'u_frank', email: 'frank@example.mil', role: 'TENANT_OWNER' }));
  assert(adminRaisesNew.status === 403, 'an Admin cannot add a new member as Owner -> 403', adminRaisesNew);
  assert((await call('POST', `/tenants/${T_A}/members`, admin, T_A, newMember({ userId: 'u_alice', role: 'VIEWER' }))).status === 403, 'an Admin cannot demote an Owner -> 403');
  assert((await call('POST', `/tenants/${T_A}/members`, admin, T_A, newMember({ userId: 'u_dave', email: 'dave@example.mil', role: 'VIEWER' }))).status === 403, 'an Admin cannot demote another Admin -> 403');
  assert((await call('POST', `/tenants/${T_A}/members`, admin, T_A, newMember({ userId: 'u_carol', role: 'VIEWER' }))).status === 403, 'an Admin cannot demote an MSP_ADMIN -> 403');
  assert((await call('POST', `/tenants/${T_A}/members`, admin, T_A, newMember({ userId: 'u_admin', email: 'admin@example.mil', role: 'VIEWER' }))).status === 403, 'an Admin cannot change their own role -> 403');
  const memberOf = async (id: string) => (await call('GET', `/tenants/${T_A}/members`, owner, T_A)).body?.members?.find((m: any) => m.userId === id);
  assert((await memberOf('u_alice'))?.role === 'TENANT_OWNER' && (await memberOf('u_dave'))?.role === 'TENANT_ADMIN', 'the refused changes left the Owner and the Admin as they were');
  const refusal = await call('POST', `/tenants/${T_A}/members`, admin, T_A, newMember({ userId: 'u_erin', email: 'erin@example.mil', role: 'TENANT_ADMIN' }));
  assert(refusal.body?.error === 'Forbidden: an Admin cannot grant, change or remove an Admin role', 'the refusal reads naturally (an Admin ... an Admin)', refusal.body);
  const refusalOwner = await call('POST', `/tenants/${T_A}/members`, admin, T_A, newMember({ userId: 'u_alice', role: 'VIEWER' }));
  assert(refusalOwner.body?.error === 'Forbidden: an Admin cannot grant, change or remove a Tenant Owner role', 'the refusal reads naturally (an Admin ... a Tenant Owner)', refusalOwner.body);
  assert(escalate.body?.error === 'Forbidden: a Tenant Owner cannot grant, change or remove an MSP Admin role', 'the refusal reads naturally (a Tenant Owner ... an MSP Admin)', escalate.body);
  assert((await call('DELETE', `/tenants/${T_A}/members/u_dave`, admin, T_A)).status === 403, 'an Admin cannot remove another Admin -> 403');
  assert((await call('DELETE', `/tenants/${T_A}/members/u_alice`, admin, T_A)).status === 403, 'an Admin cannot remove an Owner -> 403');
  assert((await call('DELETE', `/tenants/${T_A}/members/u_carol`, admin, T_A)).status === 403, 'an Admin cannot remove an MSP_ADMIN -> 403');
  assert((await call('DELETE', `/tenants/${T_A}/members/u_admin`, admin, T_A)).status === 403, 'an Admin cannot remove themselves -> 403');
  const adminRemoves = await call('DELETE', `/tenants/${T_A}/members/u_erin`, admin, T_A);
  assert(adminRemoves.status === 200 && adminRemoves.body?.previousRole === 'VIEWER', 'an Admin can remove a Viewer -> 200', adminRemoves);
  assert((await call('DELETE', `/tenants/${T_A}/members/u_alice`, owner, T_A)).status === 409, 'removing the last Owner is still 409 (an Owner may remove an Owner otherwise)');
  const lastOwnerDemote = await call('POST', `/tenants/${T_A}/members`, owner, T_A, newMember({ userId: 'u_alice', role: 'TENANT_ADMIN' }));
  assert(lastOwnerDemote.status === 409 && lastOwnerDemote.body?.code === 'last_owner', 'demoting the last Owner is 409 last_owner', lastOwnerDemote);
  const lastOwnerRemove = await call('DELETE', `/tenants/${T_A}/members/u_alice`, owner, T_A);
  assert(lastOwnerRemove.status === 409 && lastOwnerRemove.body?.code === 'last_owner', 'removing the last Owner carries last_owner too', lastOwnerRemove);
  assert((await call('POST', `/tenants/${T_A}/members`, owner, T_A, newMember({ userId: 'u_dave', email: 'dave@example.mil', role: 'TENANT_OWNER' }))).status === 200, 'an Owner can make an Admin a second Owner -> 200');
  assert((await call('POST', `/tenants/${T_A}/members`, owner, T_A, newMember({ userId: 'u_alice', role: 'TENANT_ADMIN' }))).status === 200, 'with a second Owner, the first can be demoted -> 200');
  await call('POST', `/tenants/${T_A}/members`, msp, T_A, newMember({ userId: 'u_alice', role: 'TENANT_OWNER' })); // restore for the isolation checks below

  console.log('\n--- Validation ---');
  assert((await call('POST', `/tenants/${T_A}/members`, owner, T_A, newMember({ role: 'ADMIN' }))).status === 400, 'unknown role -> 400');
  assert((await call('POST', `/tenants/${T_A}/members`, owner, T_A, newMember({ email: 'not-an-email' }))).status === 400, 'bad email -> 400');
  assert((await call('POST', `/tenants/${T_A}/members`, owner, T_A, newMember({ userId: "x'; DROP TABLE tenant_users;--" }))).status === 400, 'unsafe userId -> 400');
  assert((await call('POST', `/tenants/${T_A}/members`, owner, T_A, {})).status === 400, 'empty body -> 400');

  console.log('\n--- Tenant isolation (RLS emulation) ---');
  const ownerB = caller('u_owner_b', 'TENANT_OWNER', T_B);
  const listB = await call('GET', `/tenants/${T_B}/members`, ownerB, T_B);
  assert(listB.status === 200 && listB.body?.totalCount === 0, "tenant B cannot see tenant A's members", listB.body);
  await call('POST', `/tenants/${T_B}/members`, ownerB, T_B, newMember({ userId: 'u_alice', role: 'VIEWER' }));
  const aliceInA = (await call('GET', `/tenants/${T_A}/members`, owner, T_A)).body?.members?.find((m: any) => m.userId === 'u_alice');
  assert(aliceInA?.role === 'TENANT_OWNER', 'the same user can hold different roles in different tenants', aliceInA);

  console.log('\n--- An MSP_ADMIN cannot demote the only Owner either ---');
  const mspB = caller('u_msp_b', 'MSP_ADMIN', T_B);
  assert((await call('POST', `/tenants/${T_B}/members`, mspB, T_B, newMember({ userId: 'u_solo', email: 'solo@example.mil', role: 'TENANT_OWNER' }))).status === 201, 'MSP_ADMIN adds the only Owner of tenant B -> 201');
  const soloDemote = await call('POST', `/tenants/${T_B}/members`, mspB, T_B, newMember({ userId: 'u_solo', email: 'solo@example.mil', role: 'VIEWER' }));
  assert(soloDemote.status === 409 && soloDemote.body?.code === 'last_owner', 'MSP_ADMIN demoting the only Owner -> 409 last_owner', soloDemote);

  console.log('\n--- Two member changes at once never remove the last Owner (#439) ---');
  const mspC = caller('u_msp_c', 'MSP_ADMIN', T_C);
  const owner1 = caller('u_o1', 'TENANT_OWNER', T_C);
  const owner2 = caller('u_o2', 'TENANT_OWNER', T_C);
  const person = (id: string, role: TenantRole) => ({ userId: id, email: `${id}@example.mil`, name: id, role });
  const twoOwners = async () => {
    for (const id of ['u_o1', 'u_o2']) await call('POST', `/tenants/${T_C}/members`, mspC, T_C, person(id, 'TENANT_OWNER'));
  };
  const ownersLeft = async () => (await listTenantMembers(T_C)).filter((m) => m.role === 'TENANT_OWNER').length;
  const demote = (id: string) => saveTenantMember(T_C, person(id, 'VIEWER'), () => true);
  const remove = (id: string) => removeTenantMember(T_C, id, () => true);
  const oneRefused = (results: { ok: boolean; reason?: string }[]) => results.filter((r) => r.ok).length === 1 && results.find((r) => !r.ok)?.reason === 'last_owner';
  const httpRefused = (results: { status: number; body: Record<string, any> | null }[], error: string) => {
    const refused = results.filter((r) => r.status !== 200);
    return refused.length === 1 && refused[0].status === 409 && JSON.stringify(refused[0].body) === JSON.stringify({ error, code: 'last_owner' });
  };

  await twoOwners();
  const o1 = await Promise.all([demote('u_o1'), demote('u_o2')]);
  assert(oneRefused(o1) && (await ownersLeft()) === 1, 'O1 two demotes at once: one is done, the other is last_owner, and one Owner is left', o1);
  await twoOwners();
  const o1Http = await Promise.all([
    call('POST', `/tenants/${T_C}/members`, owner1, T_C, person('u_o2', 'VIEWER')),
    call('POST', `/tenants/${T_C}/members`, owner2, T_C, person('u_o1', 'VIEWER')),
  ]);
  assert(httpRefused(o1Http, 'The last Tenant Owner cannot be demoted. Promote another member first.') && (await ownersLeft()) === 1, 'O1 the same over HTTP: 200 and 409 last_owner', o1Http);

  await twoOwners();
  const o2 = await Promise.all([remove('u_o1'), remove('u_o2')]);
  assert(oneRefused(o2) && (await ownersLeft()) === 1, 'O2 two removes at once: one is done, the other is last_owner, and one Owner is left', o2);
  await twoOwners();
  const o2Http = await Promise.all([call('DELETE', `/tenants/${T_C}/members/u_o2`, owner1, T_C), call('DELETE', `/tenants/${T_C}/members/u_o1`, owner2, T_C)]);
  assert(httpRefused(o2Http, 'The last Tenant Owner cannot be removed. Promote another member first.') && (await ownersLeft()) === 1, 'O2 the same over HTTP: 200 and 409 last_owner', o2Http);

  await twoOwners();
  const o3 = await Promise.all([demote('u_o1'), remove('u_o2')]);
  assert(oneRefused(o3) && (await ownersLeft()) === 1, 'O3 a demote and a remove at once: one is done, the other is last_owner, and one Owner is left', o3);

  console.log('\n--- Only an Owner who can sign in counts (#444) ---');
  const account = async (name: string) => (await createLocalUser({ email: `${name}@example.mil`, name, password: 'correct horse battery staple' })).id;
  /** Leaves exactly these members in tenant D. */
  const seat = async (...members: [string, TenantRole][]) => {
    for (const m of await listTenantMembers(T_D)) await queryWithTenant(T_D, 'DELETE FROM tenant_users WHERE tenant_id = $1 AND user_id = $2', [T_D, m.userId]);
    for (const [id, role] of members) await upsertTenantMember(T_D, person(id, role));
  };
  const roleIn = async (id: string) => (await listTenantMembers(T_D)).find((m) => m.userId === id)?.role;
  const demoteD = (id: string) => saveTenantMember(T_D, person(id, 'VIEWER'), () => true);
  const removeD = (id: string) => removeTenantMember(T_D, id, () => true);
  const lastOwner = (r: { ok: boolean; reason?: string }) => !r.ok && r.reason === 'last_owner';

  const a = await account('working444');
  const b = await account('disabled444');
  await setLocalUserDisabled(b, true);
  await seat([a, 'TENANT_OWNER'], [b, 'TENANT_OWNER']);
  const o8 = [await demoteD(a), await removeD(a)];
  assert(o8.every(lastOwner) && (await roleIn(a)) === 'TENANT_OWNER', 'O8 with the other Owner disabled, the working one is neither demoted nor removed (last_owner)', o8);
  const o9 = await removeD(b);
  assert(o9.ok && (await roleIn(a)) === 'TENANT_OWNER', 'O9 the disabled Owner can be removed while a working Owner stays', o9);

  const stale = await account('dormant444');
  const longAgo = new Date(Date.now() - 100 * 86_400_000);
  __setLocalUserTimesForTests(stale, { lastLoginAt: longAgo, createdAt: longAgo, dormancyResetAt: longAgo });
  await seat([a, 'TENANT_OWNER'], [stale, 'TENANT_OWNER']);
  const o10 = await demoteD(a);
  assert(lastOwner(o10), 'O10 an Owner past the dormancy period, not yet disabled by the sweep, does not count', o10);
  const savedDays = process.env.ACCOUNT_DORMANT_DAYS;
  process.env.ACCOUNT_DORMANT_DAYS = '0';
  try {
    const o11 = await demoteD(a);
    assert(o11.ok, 'O11 with ACCOUNT_DORMANT_DAYS=0 the same idle Owner counts', o11);
  } finally {
    if (savedDays === undefined) delete process.env.ACCOUNT_DORMANT_DAYS;
    else process.env.ACCOUNT_DORMANT_DAYS = savedDays;
  }

  await seat([a, 'TENANT_OWNER'], [await account('newowner444'), 'TENANT_OWNER']);
  const o12 = await demoteD(a);
  assert(o12.ok, 'O12 a new account that never signed in counts', o12);
  await seat([a, 'TENANT_OWNER'], ['u_no_account', 'TENANT_OWNER']);
  const o13 = await demoteD(a);
  assert(o13.ok, 'O13 an Owner with no local account counts', o13);

  const mspD = caller('u_msp_d', 'MSP_ADMIN', T_D);
  await seat([a, 'TENANT_OWNER'], [b, 'TENANT_OWNER']);
  const o14 = [await call('POST', `/tenants/${T_D}/members`, mspD, T_D, person(a, 'VIEWER')), await call('DELETE', `/tenants/${T_D}/members/${a}`, mspD, T_D)];
  assert(
    o14.every((r) => r.status === 409) &&
      JSON.stringify(o14[0].body) === JSON.stringify({ error: 'The last Tenant Owner cannot be demoted. Promote another member first.', code: 'last_owner' }) &&
      JSON.stringify(o14[1].body) === JSON.stringify({ error: 'The last Tenant Owner cannot be removed. Promote another member first.', code: 'last_owner' }),
    'O14 the same over HTTP: 409 last_owner for the demote and the remove',
    o14
  );

  console.log('\n--- The caller is judged on the role they hold at the write (#445) ---');
  const threeOwners: [string, TenantRole][] = [['u_d1', 'TENANT_OWNER'], ['u_d2', 'TENANT_OWNER'], ['u_d3', 'TENANT_OWNER']];
  const byFirst = () =>
    saveTenantMember(T_D, person('u_d3', 'VIEWER'), (current, role) => canChangeMemberRole(role, current, 'VIEWER'), { userId: 'u_d1', role: 'TENANT_OWNER', fromMembership: true });
  await seat(...threeOwners);
  const o15 = await Promise.all([demoteD('u_d1'), byFirst()]);
  assert(o15[0].ok && !o15[1].ok && o15[1].reason === 'forbidden' && o15[1].callerRole === 'VIEWER' && (await roleIn('u_d3')) === 'TENANT_OWNER', 'O15 a caller demoted by the change ahead of theirs is refused on their new role', o15);
  await seat(...threeOwners);
  const o16 = await Promise.all([removeD('u_d1'), byFirst()]);
  assert(o16[0].ok && !o16[1].ok && o16[1].reason === 'caller_not_member' && (await roleIn('u_d3')) === 'TENANT_OWNER', 'O16 a caller removed by the change ahead of theirs is refused (caller_not_member)', o16);

  // A token with no claim for tenant D: the caller's role there comes from their row.
  const first = jwt({ sub: 'u_d1', roles: { tenant_elsewhere: 'VIEWER' } });
  /** Runs `change` after the request has read the caller's membership and before it writes: the clock is read just before that row is. */
  async function midFlight<R>(change: () => Promise<unknown>, request: () => Promise<R>): Promise<R> {
    let armed = true;
    __setMembershipClockForTests(() => {
      if (armed) {
        armed = false;
        queueMicrotask(() => void change());
      }
      return Date.now();
    });
    try {
      return await request();
    } finally {
      __setMembershipClockForTests(null);
    }
  }
  const makeFirst = (role: TenantRole) => () => upsertTenantMember(T_D, person('u_d1', role));
  const post = () => call('POST', `/tenants/${T_D}/members`, first, T_D, person('u_d3', 'VIEWER'));
  const del = () => call('DELETE', `/tenants/${T_D}/members/u_d3`, first, T_D);
  const patch = (id: string, body: Record<string, unknown>) => () => call('PATCH', `/tenants/${T_D}/members/${id}`, first, T_D, body);

  for (const [name, request] of [['POST', post], ['DELETE', del]] as const) {
    await seat(...threeOwners);
    const r = await midFlight(makeFirst('VIEWER'), request);
    assert(r.status === 403 && r.body?.code === 'role_not_grantable' && r.body?.role === 'VIEWER' && (await roleIn('u_d3')) === 'TENANT_OWNER', `O17 ${name} by an Owner demoted to Viewer mid-request -> 403 role_not_grantable`, r);
  }
  for (const [name, request] of [['POST', post], ['DELETE', del], ['PATCH', patch('u_d3', { affiliation: 'ESP' })]] as const) {
    await seat(...threeOwners);
    const before = JSON.stringify((await listTenantMembers(T_D)).find((m) => m.userId === 'u_d3'));
    const r = await midFlight(() => removeD('u_d1'), request);
    const after = JSON.stringify((await listTenantMembers(T_D)).find((m) => m.userId === 'u_d3'));
    assert(r.status === 403 && JSON.stringify(r.body) === JSON.stringify(NOT_A_MEMBER) && after === before && (await roleIn('u_d1')) === undefined, `O18 ${name} by an Owner removed mid-request -> 403, nothing changed`, r);
  }

  const profileOf = async (id: string) => (await listTenantMembers(T_D)).find((m) => m.userId === id)?.profile;
  await seat(...threeOwners, ['u_d4', 'ASSESSOR']);
  const o19 = await midFlight(makeFirst('TENANT_ADMIN'), patch('u_d4', { usPerson: 'OTHER' }));
  assert(o19.status === 403 && o19.body?.code === 'owner_required' && (await profileOf('u_d4'))?.usPerson === null, 'O19 an Owner lowered to Admin mid-request cannot set the US person flag (403 owner_required)', o19);
  await seat(...threeOwners, ['u_d4', 'ASSESSOR']);
  const o20 = await midFlight(makeFirst('VIEWER'), patch('u_d4', { affiliation: 'ESP' }));
  assert(o20.status === 403 && o20.body?.code === 'role_not_grantable' && (await profileOf('u_d4'))?.affiliation === null, 'O20 an Owner lowered to Viewer mid-request cannot change a profile (403 role_not_grantable)', o20);

  await seat(['u_d1', 'TENANT_OWNER'], ['u_d2', 'TENANT_OWNER']);
  const o21 = await call('POST', `/tenants/${T_D}/members`, mspD, T_D, person('u_d2', 'VIEWER'));
  assert(o21.status === 200, 'O21 an MSP Admin by token claim, with no row, demotes one of two Owners', o21);

  await addPlatformAdmin({ userId: 'u_platform', email: 'platform@example.mil' });
  await seat(...threeOwners);
  const o22 = await call('DELETE', `/tenants/${T_D}/members/u_d3`, jwt({ sub: 'u_platform', email: 'platform@example.mil', roles: { tenant_elsewhere: 'VIEWER' } }), T_D);
  assert(o22.status === 403 && JSON.stringify(o22.body) === JSON.stringify(NOT_A_MEMBER) && (await roleIn('u_d3')) === 'TENANT_OWNER','O22 a platform administrator with no claim and no row cannot remove a member (403)', o22);

  console.log('\n--- Invitation writes judge the caller on the role they hold at the write (#455) ---');
  const invitesD = `/tenants/${T_D}/invites`;
  const invited = async () => JSON.stringify(await listInvitations(T_D));
  const seedInvite = async (email: string, role: TenantRole) => (await createInvitation(T_D, { email, role, createdBy: 'seed', createdByUserId: null })).invitation.id;
  const target = await seedInvite('pending455@example.mil', 'VIEWER');
  const invite = (email: string, role: TenantRole, token = first) => () => call('POST', invitesD, token, T_D, { email, role });
  const writes = [
    ['POST', invite('new455@example.mil', 'VIEWER')],
    ['resend', () => call('POST', `${invitesD}/${target}/resend`, first, T_D, {})],
    ['extend', () => call('POST', `${invitesD}/${target}/extend`, first, T_D, { days: 3 })],
    ['PATCH', () => call('PATCH', `${invitesD}/${target}`, first, T_D, { email: 'other455@example.mil' })],
    ['DELETE', () => call('DELETE', `${invitesD}/${target}`, first, T_D)],
  ] as const;
  for (const [name, request] of writes) {
    await seat(...threeOwners);
    const before = await invited();
    const r = await midFlight(makeFirst('VIEWER'), request);
    assert(r.status === 403 && r.body?.code === 'role_not_grantable' && r.body?.role === 'VIEWER' && (await invited()) === before, `O26 ${name} invitation by an Owner demoted to Viewer mid-request -> 403, invitations unchanged`, r);
  }
  for (const [name, request] of writes) {
    await seat(...threeOwners);
    const before = await invited();
    const r = await midFlight(() => removeD('u_d1'), request);
    assert(r.status === 403 && JSON.stringify(r.body) === JSON.stringify(NOT_A_MEMBER) && (await invited()) === before && (await roleIn('u_d1')) === undefined, `O27 ${name} invitation by an Owner removed mid-request -> 403, invitations unchanged`, r);
  }

  await seat(...threeOwners);
  const before28 = await invited();
  const o28 = await midFlight(makeFirst('TENANT_ADMIN'), invite('owner455@example.mil', 'TENANT_OWNER'));
  assert(o28.status === 403 && o28.body?.code === 'role_not_grantable' && o28.body?.role === 'TENANT_ADMIN' && (await invited()) === before28, 'O28 an Owner lowered to Admin mid-request cannot invite an Owner', o28);
  await seat(...threeOwners);
  const o29 = await midFlight(makeFirst('TENANT_ADMIN'), invite('viewer455@example.mil', 'VIEWER'));
  assert(o29.status === 201, 'O29 an Owner lowered to Admin mid-request can still invite a Viewer -> 201', o29);
  await seat(...threeOwners);
  const ownerInvite = await seedInvite('pendingowner455@example.mil', 'TENANT_OWNER');
  const before30 = await invited();
  const o30 = await midFlight(makeFirst('TENANT_ADMIN'), invite('pendingowner455@example.mil', 'VIEWER'));
  const still = (await listInvitations(T_D)).find((i) => i.id === ownerInvite)?.status;
  assert(o30.status === 403 && o30.body?.role === 'TENANT_ADMIN' && still === 'PENDING' && (await invited()) === before30, 'O30 lowered to Admin mid-request, a Viewer invitation cannot replace a pending Owner invitation', { o30, still });

  const o31 = await invite('msp455@example.mil', 'TENANT_OWNER', mspD)();
  assert(o31.status === 201 && (await roleIn('u_msp_d')) === undefined, 'O31 an MSP Admin by token claim, with no row, invites an Owner -> 201', o31);
  const o32 = await seedInvite('nocaller455@example.mil', 'MSP_ADMIN');
  assert((await listInvitations(T_D)).some((i) => i.id === o32 && i.status === 'PENDING'), 'O32 createInvitation without a caller still creates');

  console.log('\n--- A role change keeps the stored email and name (#458) ---');
  await seat(['u_d1', 'TENANT_OWNER'], ['u_d2', 'VIEWER']);
  const stored = async () => (await listTenantMembers(T_D)).find((m) => m.userId === 'u_d2');
  const o23 = await call('POST', `/tenants/${T_D}/members`, first, T_D, { userId: 'u_d2', email: 'someone.else@example.mil', name: 'Someone Else', role: 'ASSESSOR' });
  const after23 = await stored();
  assert(o23.status === 200 && after23?.role === 'ASSESSOR' && after23.email === 'u_d2@example.mil' && after23.name === 'u_d2', 'O23 a role change with another email and name changes the role only', { status: o23.status, after23 });
  assert(o23.body?.member?.email === 'u_d2@example.mil' && o23.body?.member?.name === 'u_d2', 'O23 and the response shows the stored email and name', o23.body);
  const o24 = await call('POST', `/tenants/${T_D}/members`, first, T_D, { userId: 'u_d2', email: 'someone.else@example.mil', role: 'VIEWER' });
  const after24 = await stored();
  assert(o24.status === 200 && after24?.role === 'VIEWER' && after24.name === 'u_d2' && after24.email === 'u_d2@example.mil', 'O24 a role change without a name does not replace the name with one made from the email', { status: o24.status, after24 });
  const o25 = await call('POST', `/tenants/${T_D}/members`, first, T_D, { userId: 'u_new458', email: 'new458@example.mil', name: 'New Person', role: 'VIEWER' });
  const added = (await listTenantMembers(T_D)).find((m) => m.userId === 'u_new458');
  assert(o25.status === 201 && added?.email === 'new458@example.mil' && added.name === 'New Person', 'O25 an add (test token only) still takes the email and name from the request', { status: o25.status, added });

  console.log('\n--- A membership that cannot be read is never "not a member" (#439) ---');
  const membersOfA = async () => JSON.stringify(await listTenantMembers(T_A));
  const beforeOutage = await membersOfA();
  try {
    __failMembershipReadsForTests(true);
    const o4 = await call('POST', `/tenants/${T_A}/members`, owner, T_A, newMember({ role: 'VIEWER' }));
    assert(o4.status === 503 && o4.body?.code === 'membership_unavailable', 'O4 a POST over an existing Owner while memberships cannot be read -> 503 membership_unavailable', o4);
    __failMembershipReadsForTests(false);
    assert((await membersOfA()) === beforeOutage, 'O4 and the role is unchanged');
    __failMembershipReadsForTests(true);
    const o5 = [
      await call('DELETE', `/tenants/${T_A}/members/u_alice`, owner, T_A),
      await call('PATCH', `/tenants/${T_A}/members/u_alice`, owner, T_A, { affiliation: 'EMPLOYEE' }),
      await call('POST', `/tenants/${T_A}/members/u_alice/restore`, owner, T_A, { code: '000000' }),
    ];
    assert(o5.every((r) => r.status === 503 && r.body?.code === 'membership_unavailable') && (await membersOfA()) === beforeOutage, 'O5 DELETE, PATCH and restore -> 503, and the members are unchanged', o5);
    const o6 = await call('GET', '/controls', alice(), T_A);
    assert(o6.status === 503 && o6.body?.code === 'membership_unavailable', 'O6 a request admitted by membership alone -> 503, not 403 and not 200', o6);
  } finally {
    __failMembershipReadsForTests(false);
  }

  const accept = readFileSync(new URL('../server/invitations.ts', import.meta.url), 'utf8');
  const iLock = accept.indexOf('lockTenantMembers(client');
  assert(iLock > 0 && iLock < accept.indexOf('SELECT role FROM tenant_users'), 'O7 accepting an invitation takes the member lock before it reads the role');
  const iConsume = accept.indexOf('SET accepted_at = NOW(), accepted_by_user_id');
  assert(iLock > 0 && iLock < iConsume, 'O7 and before it consumes the invitation: the member lock first, then the invitation row');
  const consume = accept.slice(iConsume, accept.indexOf('RETURNING role', iConsume));
  assert(consume.includes('token_hash = $3') && consume.includes('email = $4') && !accept.includes('maxRole(previousRole, rec.role)'), 'O7 consuming re-checks the token and the address, and the role is the one on the row it consumed (#469)');

  console.log('\n================================================================');
  console.log(`📊 TEST RESULTS: ${passed} / ${total} TESTS PASSED (${Math.round((passed / total) * 100)}%)`);
  console.log('================================================================\n');
  shutdown(passed === total ? 0 : 1);
}

run().catch((err) => {
  console.error('Unexpected test error:', err);
  shutdown(1);
});
