import './testEnv';
import { server } from '../server/index';
import { getFrameworkControls } from '../src/data/frameworks/frameworkRegistry';
import { cmmcNumberOf, guideObjectives } from '../src/data/cmmcGuide/guide';

/**
 * Due dates, register reviewers and tool owners on assignments (issue #364) over HTTP: the optional dueOn of a PUT /assignments item (kept, replaced,
 * cleared; a due-only change keeps who assigned and when), the register and tool kinds and their duty rules, the POA&M dates in "my responsibilities"
 * (dates only, never a description or a plan), the cleanup of a deleted tool's assignments in every program, and the history (ids and dates only).
 * Runs against the in-memory store; the SQL is checked structurally in tests/dbSchema.test.ts and, against a live database, by `npm run db:verify-rls`.
 * Boots the server on port 8080: run it alone.
 */
const BASE = 'http://127.0.0.1:8080/api/v1';

let passed = 0;
let total = 0;
const origLog = console.log.bind(console);
const origError = console.error.bind(console);
function assert(condition: boolean, name: string, detail?: unknown) {
  total++;
  if (condition) {
    passed++;
    origLog(`  ✓ PASS: ${name}`);
  } else {
    origError(`  ✗ FAIL: ${name}${detail !== undefined ? ` -> ${JSON.stringify(detail)}` : ''}`);
  }
}

// every line the server writes while the tests run (the test's own output goes through origLog)
const captured: string[] = [];
for (const level of ['log', 'warn', 'error', 'info'] as const) {
  console[level] = (...args: unknown[]) => {
    captured.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
  };
}

const jwt = (claims: Record<string, unknown>) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64')}.mock_pbc_signature`;
const person = (sub: string) => jwt({ sub, email: `${sub}@test.mil`, name: sub, roles: { tenant_unrelated: 'VIEWER' } });
const withRole = (sub: string, tenant: string, role: string) => jwt({ sub, email: `${sub}@test.mil`, name: sub, roles: { [tenant]: role } });

type Json = Record<string, any>;
async function call(method: string, p: string, token: string | null, tenant?: string, body?: unknown, program?: string) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (tenant) headers['x-tenant-id'] = tenant;
  if (program) headers['x-program-id'] = program;
  const res = await fetch(`${BASE}${p}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json: Json | null = null;
  try {
    json = JSON.parse(text) as Json;
  } catch {
    json = null;
  }
  return { status: res.status, body: json, text };
}

async function apiTests() {
  await new Promise((r) => setTimeout(r, 500));
  process.env.PLATFORM_ADMIN_EMAILS = 'u_ad_owner@test.mil';
  const O_ID = 'u_ad_owner';
  const A_ID = 'u_ad_admin';
  const S_ID = 'u_ad_assessor';
  const V_ID = 'u_ad_viewer';
  const owner = person(O_ID);
  const T = (await call('POST', '/tenants', owner, undefined, { name: 'Due Dates Org', primaryFramework: 'CMMC_L2', enabledFrameworks: ['CMMC_L2'] })).body?.tenant?.id as string;
  const admin = withRole(A_ID, T, 'TENANT_ADMIN');
  const assessor = withRole(S_ID, T, 'ASSESSOR');
  const viewer = withRole(V_ID, T, 'VIEWER');
  const rival = person('u_ad_rival');
  const U = (await call('POST', '/tenants', rival, undefined, { name: 'Due Dates Rival Org' })).body?.tenant?.id as string;
  const addMember = (id: string, role: string) => call('POST', `/tenants/${T}/members`, owner, T, { userId: id, email: `${id}@test.mil`, name: id, role });
  assert((await addMember(A_ID, 'TENANT_ADMIN')).status === 201 && (await addMember(S_ID, 'ASSESSOR')).status === 201 && (await addMember(V_ID, 'VIEWER')).status === 201, 'setup: an admin, an assessor and a viewer are members of T');
  const mkProgram = async (name: string) => (await call('POST', `/tenants/${T}/programs`, owner, T, { name, frameworkId: 'CMMC_L2' })).body?.program?.id as string;
  const P1 = await mkProgram('AD Program 1');
  const P2 = await mkProgram('AD Program 2');
  const toolName = 'Due Tool SECRET';
  const toolId = (await call('POST', `/tenants/${T}/inventory/tools`, owner, T, { name: toolName })).body?.tool?.id as string;
  const rivalToolId = (await call('POST', `/tenants/${U}/inventory/tools`, rival, U, { name: 'Rival Tool' })).body?.tool?.id as string;
  assert(Boolean(T) && Boolean(U) && Boolean(P1) && Boolean(P2) && Boolean(toolId) && Boolean(rivalToolId), 'setup: tenant T with programs P1 and P2 and a tool, tenant U with a tool', [T, U, P1, P2, toolId, rivalToolId]);

  const c = getFrameworkControls('CMMC_L2')[0].id;
  const user = (id: string) => ({ kind: 'user', id });
  const item = (targetKind: string, targetId: string, duty: string, assignee: Json | null, expectedAssignee: Json | null = null, dueOn?: string | null) => ({
    targetKind,
    targetId,
    duty,
    assignee,
    expectedAssignee,
    ...(dueOn !== undefined ? { dueOn } : {}),
  });
  const put = (items: Json[], token: string | null = owner, program: string = P1) => call('PUT', '/assignments', token, T, { items }, program);
  const list = async (program: string = P1) => ((await call('GET', '/assignments', owner, T, undefined, program)).body?.assignments ?? []) as Json[];
  const ownerRow = async () => (await list()).find((a) => a.targetKind === 'control' && a.targetId === c && a.duty === 'owner');

  origLog('\n--- Due dates ---');
  const d1 = await put([item('control', c, 'owner', user(S_ID), null, '2027-01-06')]);
  assert(d1.status === 200 && d1.body?.changed === 1 && d1.body?.assignments?.[0]?.dueOn === '2027-01-06', 'D1 a due date is set with the assignment', d1.body);
  const row1 = await ownerRow();
  assert(row1?.dueOn === '2027-01-06', 'D1 GET shows the date', row1);
  const d2 = await put([item('control', c, 'owner', user(S_ID), user(S_ID), '2027-01-08')]);
  const row2 = await ownerRow();
  assert(d2.status === 200 && d2.body?.changed === 1 && (await list()).filter((a) => a.targetId === c).length === 1 && row2?.dueOn === '2027-01-08', 'D2 a due-only change is one change and updates the date', d2.body);
  assert(row2?.assignedAt === row1?.assignedAt && row2?.assignedBy === row1?.assignedBy, 'D2 a due-only change keeps who assigned and when', [row1, row2]);
  const d3 = await put([item('control', c, 'owner', user(A_ID), user(S_ID))]);
  const row3 = await ownerRow();
  assert(d3.status === 200 && row3?.dueOn === '2027-01-08' && row3?.assignee?.id === A_ID, 'D3 a new assignee with no dueOn keeps the stored date', row3);
  const d4 = await put([item('control', c, 'owner', user(A_ID), user(A_ID), null)]);
  assert(d4.status === 200 && d4.body?.changed === 1 && (await ownerRow())?.dueOn === null, 'D4 dueOn null clears the date', d4.body);
  const d5 = await put([item('control', c, 'owner', user(A_ID), user(A_ID), null)]);
  assert(d5.status === 200 && d5.body?.changed === 0, 'D5 the same body again changes nothing', d5.body);
  const d6 = await put([item('control', c, 'owner', user(A_ID), user(A_ID), '2027-02-30')]);
  const d6b = await put([item('control', c, 'owner', null, user(A_ID), '2027-01-01')]);
  assert(d6.status === 400 && d6.body?.code === 'invalid' && d6.body?.field === 'dueOn' && d6.body?.index === 0 && d6b.status === 400 && d6b.body?.field === 'dueOn', 'D6 an impossible date, or a date with no assignee, is refused as dueOn', [d6.body, d6b.body]);
  const dueBody = [item('control', c, 'owner', user(A_ID), user(A_ID), '2027-03-01')];
  assert((await put(dueBody, viewer)).status === 403 && (await put(dueBody, assessor)).status === 403, 'D7 a viewer and an assessor cannot change a due date (403)');

  origLog('\n--- Registers and tools ---');
  assert((await put([item('register', 'tools', 'reviewer', user(S_ID))])).status === 200, 'D8 a register reviewer can be named');
  const dutyBad = await put([item('register', 'documents', 'owner', user(S_ID))]);
  assert(dutyBad.status === 400 && dutyBad.body?.code === 'duty_not_for_target' && dutyBad.body?.index === 0, 'D8 a register owner -> 400 duty_not_for_target', dutyBad.body);
  const regBad = await put([item('register', 'vendors', 'reviewer', user(S_ID))]);
  assert(regBad.status === 400 && regBad.body?.code === 'target_not_in_program', 'D8 an unknown register -> 400 target_not_in_program', regBad.body);
  const team = (await call('POST', `/tenants/${T}/teams`, owner, T, { name: 'Due Team', description: '' })).body?.team as Json;
  assert((await put([item('register', 'data_inventory', 'reviewer', { kind: 'team', id: team?.id })])).status === 200, 'D8 a team can review a register');
  const t1 = await put([item('tool', toolId, 'owner', user(S_ID), null, '2027-01-05')]);
  assert(t1.status === 200 && t1.body?.assignments?.[0]?.dueOn === '2027-01-05', 'D9 a tool owner with a due date', t1.body);
  const t2 = await put([item('tool', 'no-such-tool', 'owner', user(S_ID))]);
  const t3 = await put([item('tool', toolId, 'reviewer', user(S_ID))]);
  const t4 = await put([item('tool', rivalToolId, 'owner', user(S_ID))]);
  assert(t2.body?.code === 'target_not_in_program' && t3.body?.code === 'duty_not_for_target' && t4.body?.code === 'target_not_in_program' && [t2, t3, t4].every((r) => r.status === 400), "D9 an unknown tool, a tool reviewer and another tenant's tool are each refused", [t2.body, t3.body, t4.body]);
  assert((await put([item('tool', toolId, 'owner', user(S_ID))], owner, P2)).status === 200, 'D9 the same tool can have an owner in another program');

  origLog('\n--- My responsibilities ---');
  const mineRes = await call('GET', '/assignments/mine', assessor, T, undefined, P1);
  const mine = (mineRes.body?.items ?? []) as Json[];
  assert(mine.some((i) => i.targetKind === 'register' && i.targetId === 'tools' && i.status === null && i.reviewed === null && i.dueOn === null && i.poamDates === null), 'D10 a register reviewer duty is listed with no status, no date', mine);
  assert(mine.some((i) => i.targetKind === 'tool' && i.targetId === toolId && i.dueOn === '2027-01-05'), 'D10 the tool owner duty is listed with its date', mine);

  const poamPlan = 'PLAN-SECRET';
  assert((await put([item('control', c, 'owner', user(S_ID), user(A_ID))])).status === 200, 'setup: the control is assigned to the assessor again');
  assert((await call('PUT', `/controls/${encodeURIComponent(c)}`, owner, T, { status: 'NOT_MET' }, P1)).status === 200, 'setup: the control is Not met');
  const poam = await call(
    'PATCH',
    `/control-poam/${encodeURIComponent(c)}`,
    owner,
    T,
    {
      expectedUpdatedAt: null,
      scheduledCompletion: '2027-01-09',
      plan: poamPlan,
      milestones: [
        { description: 'MILESTONE-SECRET a', targetDate: '2027-01-05' },
        { description: 'MILESTONE-SECRET b', targetDate: '2027-01-03', completed: true },
      ],
    },
    P1
  );
  assert(poam.status === 200, 'setup: a POA&M entry with a scheduled completion and two milestones', poam.body);
  const resp = await call('GET', `/tenants/${T}/responsibilities?view=me`, assessor, T);
  const poamItem = (resp.body?.programs?.[0]?.items as Json[] | undefined)?.find((i) => i.targetKind === 'control' && i.targetId === c);
  assert(JSON.stringify(poamItem?.poamDates) === JSON.stringify({ scheduledCompletion: '2027-01-09', milestoneDates: ['2027-01-05'] }), 'D11 a Not met control owner item carries the scheduled completion and the open milestone dates', poamItem);
  assert(!resp.text.includes('MILESTONE-SECRET') && !resp.text.includes(poamPlan), 'D11 the response holds no milestone description and no plan');
  // a CMMC control is Met only when its objectives are: answer every objective of the control first
  const letters = guideObjectives(cmmcNumberOf(c) ?? '', 'CMMC_L2').map((g) => g.letter);
  const allMet = await call('PUT', '/objectives', owner, T, { objectives: letters.map((l) => ({ objectiveId: `${c}[${l}]`, controlId: c, status: 'MET' })) }, P1);
  assert(letters.length > 0 && allMet.status === 200, 'setup: every objective of the control is Met', allMet.body);
  assert((await call('PUT', `/controls/${encodeURIComponent(c)}`, owner, T, { status: 'MET' }, P1)).status === 200, 'setup: the control is Met');
  const metItem = ((await call('GET', `/tenants/${T}/responsibilities?view=me`, assessor, T)).body?.programs?.[0]?.items as Json[] | undefined)?.find((i) => i.targetKind === 'control' && i.targetId === c);
  assert(metItem !== undefined && metItem.poamDates === null, 'D12 a Met control has no POA&M dates', metItem);

  origLog('\n--- Deleting a tool ---');
  assert((await call('DELETE', `/tenants/${T}/inventory/tools/${toolId}`, owner, T)).status === 200, 'D13 the tool is deleted (200)');
  assert(![...(await list(P1)), ...(await list(P2))].some((a) => a.targetKind === 'tool'), 'D13 no tool assignment is left in either program');
  const events = ((await call('GET', '/program-inventory/events?limit=200', owner, T, undefined, P1)).body?.events ?? []) as Json[];
  const changes = events.filter((e) => e.action === 'assignment_changed');
  assert(changes.some((e) => e.detail?.targetKind === 'tool' && e.detail?.to === null), 'D13 the removal is in the history of P1', changes.map((e) => e.detail));
  assert((await call('DELETE', `/tenants/${T}/inventory/tools/${toolId}`, owner, T)).status === 404, 'D13 a second delete -> 404');

  origLog('\n--- History and logs ---');
  assert(changes.some((e) => e.detail?.due?.from === '2027-01-06' && e.detail?.due?.to === '2027-01-08'), 'D14 the due-only change is one event with due { from, to }', changes.map((e) => e.detail));
  const allowed = new Set(['targetKind', 'targetId', 'duty', 'from', 'to', 'due']);
  assert(changes.every((e) => Object.keys(e.detail).every((k) => allowed.has(k))), 'D14 an event holds only the target, the duty, from, to and the due dates');
  const leaks = captured.filter((l) => l.includes(toolName) || l.includes('MILESTONE-SECRET') || l.includes(poamPlan));
  assert(captured.length > 0 && leaks.length === 0, 'D15 no line the server logged contains a tool name, a milestone description or a plan', leaks);
}

async function run() {
  await apiTests();

  origLog('\n================================================================');
  origLog(`📊 TEST RESULTS: ${passed} / ${total} TESTS PASSED (${Math.round((passed / total) * 100)}%)`);
  origLog('================================================================\n');
  process.exitCode = passed === total ? 0 : 1;
  server.closeAllConnections();
  server.close();
}

run().catch((err) => {
  origError('Unexpected test error:', err);
  process.exitCode = 1;
  server.closeAllConnections();
  server.close();
});
