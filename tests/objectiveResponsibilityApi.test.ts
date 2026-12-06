import './testEnv';
import { server } from '../server/index';
import { __seedLegacyObjectivesForTests, ObjectiveVendorError, writeObjectiveLabels } from '../server/controlObjectives';
import { cmmcNumberOf, guideObjectives } from '../src/data/cmmcGuide/guide';
import { MAX_OBJECTIVE_BULK, type ObjectiveRecord } from '../src/types/controlObjectives';

/**
 * Objective responsibility over HTTP (#252, #96): the label (Own, Shared, Inherited) and the provider from the vendor register on an objective.
 * Covers the write and read of both fields, the program scope, the VIEWER refusal, the vendor check (another tenant's vendor, an unknown one),
 * validation (no request text echoed), the history (enum values only, never a vendor name), the no-op write, clearing, the label-only rule
 * (no status, no roll-up and no control moves), the all-or-nothing bulk, a vendor deleted later, the catalog migration, the browser import and
 * the program clone. Runs against the in-memory store. Boots the server on port 8080: run it alone.
 */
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

const BASE = 'http://127.0.0.1:8080/api/v1';
const jwt = (claims: Record<string, unknown>) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64')}.mock_pbc_signature`;
/** Claims name only an unrelated tenant, so all tenant access comes from tenant_users (memberships). */
const person = (sub: string, email = `${sub}@test.mil`) => jwt({ sub, email, name: sub, roles: { tenant_unrelated: 'VIEWER' } });
type Json = Record<string, any>;
async function call(method: string, p: string, token: string | null, tenant?: string, body?: unknown, program?: string) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (tenant) headers['x-tenant-id'] = tenant;
  if (program) headers['x-program-id'] = program;
  const res = await fetch(`${BASE}${p}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json().catch(() => null)) as Json | null };
}

const CTRL = 'AC.L2-3.1.3';
const OBJ = 'AC.L2-3.1.3[a]';
const CTRL2 = 'AC.L2-3.1.4';
const OBJ2 = 'AC.L2-3.1.4[a]';
const enc = encodeURIComponent;

async function run() {
  await new Promise((r) => setTimeout(r, 500));
  process.env.PLATFORM_ADMIN_EMAILS = 'u_or_admin@test.mil';
  const owner = person('u_or_admin');
  const viewer = person('u_or_viewer');

  console.log('--- Setup: two tenants, two programs, a viewer and a vendor in each tenant ---');
  const mk = async (name: string) =>
    (await call('POST', '/tenants', owner, undefined, { name, primaryFramework: 'CMMC_L2', enabledFrameworks: ['CMMC_L1', 'CMMC_L2', 'NIST_800_53_REV5'] })).body?.tenant?.id as string;
  const T = await mk('Responsibility T');
  const T2 = await mk('Responsibility T2');
  assert(Boolean(T) && Boolean(T2) && T !== T2, 'two tenants created', { T, T2 });
  await call('POST', `/tenants/${T}/members`, owner, T, { userId: 'u_or_viewer', email: 'u_or_viewer@test.mil', role: 'VIEWER' });
  const newProgram = async (tenant: string, name: string, body: Json = {}) => {
    const r = await call('POST', `/tenants/${tenant}/programs`, owner, tenant, { name, frameworkId: 'CMMC_L2', ...body });
    return { id: r.body?.program?.id as string, status: r.status, body: r.body };
  };
  const A = (await newProgram(T, 'Resp A')).id;
  const B = (await newProgram(T, 'Resp B')).id;
  const mkVendor = async (tenant: string, name: string) => (await call('POST', `/tenants/${tenant}/inventory/vendors`, owner, tenant, { name })).body?.vendor?.id as string;
  const V1 = await mkVendor(T, 'Acme Cloud');
  const V2 = await mkVendor(T2, 'Other Tenant Cloud');
  assert(Boolean(V1) && Boolean(V2) && V1 !== V2, 'a vendor in each tenant', { V1, V2 });
  const list = async (program: string, query = '', who = owner, tenant = T) => call('GET', `/objectives${query}`, who, tenant, undefined, program);
  const put = (program: string, objectiveId: string, body: Json, who = owner, tenant = T) => call('PUT', `/objectives/${enc(objectiveId)}`, who, tenant, body, program);
  const history = async (program: string, objectiveId: string) => ((await call('GET', `/objectives/${enc(objectiveId)}/history`, owner, T, undefined, program)).body?.events ?? []) as Json[];
  const find = (r: { body: Json | null }, objectiveId: string) => ((r.body?.objectives ?? []) as Json[]).find((o) => o.objectiveId === objectiveId);

  console.log('\n--- A1-A4: write, scope, default, role ---');
  const a1 = await put(A, OBJ, { controlId: CTRL, responsibility: 'INHERITED', providerVendorId: V1 });
  assert(
    a1.status === 200 && a1.body?.changed === true && a1.body?.objective?.responsibility === 'INHERITED' && a1.body?.objective?.providerVendorId === V1 && a1.body?.objective?.status === 'NOT_STARTED',
    'A1 PUT {responsibility INHERITED, provider V1} -> 200, both fields stored, the status stays NOT_STARTED, changed true',
    a1.body
  );
  const inA = find(await list(A), OBJ);
  const inB = find(await list(B), OBJ);
  assert(inA?.responsibility === 'INHERITED' && inA?.providerVendorId === V1 && inB === undefined, 'A2 GET in A lists it with both fields; program B has no such objective', [inA, inB]);
  const a3put = await put(A, OBJ2, { controlId: CTRL2, status: 'IN_PROGRESS' });
  assert(a3put.status === 200 && a3put.body?.objective?.responsibility === 'OWN' && a3put.body?.objective?.providerVendorId === null, 'A3 a status-only PUT on another objective -> responsibility OWN, provider null (the default)', a3put.body);
  const a4 = await put(A, OBJ, { controlId: CTRL, responsibility: 'SHARED', providerVendorId: V1 }, viewer);
  const a4get = await list(A, '', viewer);
  assert(a4.status === 403 && find(a4get, OBJ)?.responsibility === 'INHERITED', 'A4 a VIEWER PUT -> 403 and the record is unchanged', [a4.status, find(a4get, OBJ)]);

  console.log('\n--- A5-A6: vendor check and validation ---');
  const eventsBeforeA5 = (await history(A, OBJ)).length;
  const a5other = await put(A, OBJ, { controlId: CTRL, responsibility: 'SHARED', providerVendorId: V2 });
  const a5none = await put(A, OBJ, { controlId: CTRL, responsibility: 'SHARED', providerVendorId: 'no-such-vendor' });
  const afterA5 = find(await list(A), OBJ);
  assert(
    a5other.status === 404 && a5other.body?.code === 'vendor_not_found' && a5none.status === 404 && a5none.body?.code === 'vendor_not_found' && !JSON.stringify([a5other.body, a5none.body]).includes(V2) && !JSON.stringify(a5none.body).includes('no-such-vendor'),
    'A5 another tenant\'s vendor and an unknown vendor -> 404 vendor_not_found (the id is not echoed)',
    [a5other.body, a5none.body]
  );
  assert(afterA5?.responsibility === 'INHERITED' && afterA5?.providerVendorId === V1 && (await history(A, OBJ)).length === eventsBeforeA5, 'A5 the record is unchanged and no history event was added');
  const a6lower = await put(A, OBJ, { controlId: CTRL, responsibility: 'zzqq-bad' });
  const a6own = await put(A, OBJ, { controlId: CTRL, responsibility: 'OWN', providerVendorId: V1 });
  const a6bare = await put(A, OBJ, { controlId: CTRL, providerVendorId: V1 });
  const a6badId = await put(A, OBJ, { controlId: CTRL, responsibility: 'SHARED', providerVendorId: 'bad id!' });
  assert(a6lower.status === 400 && a6own.status === 400 && a6bare.status === 400 && a6badId.status === 400, 'A6 an invalid value, OWN with a provider, a provider without a responsibility and a malformed provider id -> 400 each', [a6lower.status, a6own.status, a6bare.status, a6badId.status]);
  assert(!JSON.stringify(a6lower.body).includes('zzqq') && !JSON.stringify(a6badId.body).includes('bad id'), 'A6 the 400 bodies carry no request text', [a6lower.body, a6badId.body]);
  assert(find(await list(A), OBJ)?.responsibility === 'INHERITED' && (await history(A, OBJ)).length === eventsBeforeA5, 'A6 the refused writes changed nothing');

  console.log('\n--- A7-A9: history, no-op, clearing ---');
  const P7 = (await newProgram(T, 'Resp History')).id;
  const h1 = await put(P7, OBJ, { controlId: CTRL, status: 'MET', narrative: 'N' });
  const h2 = await put(P7, OBJ, { controlId: CTRL, responsibility: 'INHERITED', providerVendorId: V1 });
  const ev7 = await history(P7, OBJ);
  assert(h1.status === 200 && h2.status === 200 && ev7.length === 2, 'A7 two events after a first write and a label write', ev7.length);
  assert(
    ev7[0].oldStatus === 'MET' && ev7[0].newStatus === 'MET' && ev7[0].narrativeChanged === false && ev7[0].evidenceChanged === false && ev7[0].oldResponsibility === 'OWN' && ev7[0].newResponsibility === 'INHERITED' && ev7[0].providerChanged === true,
    'A7 the label event: status and narrative unchanged, OWN -> INHERITED, provider changed',
    ev7[0]
  );
  assert(ev7[1].oldResponsibility === null && ev7[1].newResponsibility === 'OWN' && ev7[1].providerChanged === false, 'A7 the first event: no old responsibility, new OWN, provider not changed', ev7[1]);
  assert(!JSON.stringify(ev7).includes('Acme Cloud') && !JSON.stringify(ev7).includes(V1), 'A7 the history carries neither the vendor name nor its id');
  const a1events = await history(A, OBJ);
  assert(a1events.length === 1 && a1events[0].newResponsibility === 'INHERITED' && a1events[0].providerChanged === true, 'A7 the event of A1 (a new row) records INHERITED and a provider change', a1events);
  const a8 = await put(A, OBJ, { controlId: CTRL, responsibility: 'INHERITED', providerVendorId: V1 });
  assert(a8.status === 200 && a8.body?.changed === false && (await history(A, OBJ)).length === 1, 'A8 repeating the same write -> changed false and no new event', a8.body);
  const a9 = await put(A, OBJ, { controlId: CTRL, responsibility: 'OWN' });
  assert(a9.status === 200 && a9.body?.objective?.responsibility === 'OWN' && a9.body?.objective?.providerVendorId === null, 'A9 PUT responsibility OWN clears the provider', a9.body);
  const a9b = await put(A, OBJ, { controlId: CTRL, responsibility: 'SHARED', providerVendorId: V1 });
  const a9c = await put(A, OBJ, { controlId: CTRL, providerVendorId: null });
  assert(a9b.status === 200 && a9c.status === 200 && a9c.body?.objective?.responsibility === 'SHARED' && a9c.body?.objective?.providerVendorId === null, 'A9 providerVendorId null alone clears the provider and keeps the label', a9c.body);

  console.log('\n--- A10: a label never moves a status or a control ---');
  const P10 = (await newProgram(T, 'Resp Label Only')).id;
  const L_CTRL = 'AC.L2-3.1.5';
  const lLetters = guideObjectives(cmmcNumberOf(L_CTRL)!, 'CMMC_L2').map((g) => g.letter);
  const setAll = await call('PUT', '/objectives', owner, T, { objectives: lLetters.map((l) => ({ objectiveId: `${L_CTRL}[${l}]`, controlId: L_CTRL, status: 'MET' })) }, P10);
  const metControl = await call('PUT', `/controls/${enc(L_CTRL)}`, owner, T, { status: 'MET' }, P10);
  assert(lLetters.length >= 2 && setAll.status === 200 && metControl.status === 200, 'A10 setup: every objective of the control Met, then the control Met', [setAll.status, metControl.status]);
  const a10 = await put(P10, `${L_CTRL}[${lLetters[0]}]`, { controlId: L_CTRL, responsibility: 'INHERITED', providerVendorId: V1 });
  const ctl10 = (((await call('GET', '/controls', owner, T, undefined, P10)).body?.controls ?? []) as Json[]).find((c) => c.id === L_CTRL);
  const obj10 = find(await list(P10), `${L_CTRL}[${lLetters[0]}]`);
  assert(
    a10.status === 200 && a10.body?.changed === true && Array.isArray(a10.body?.controls) && a10.body.controls.length === 0 && ctl10?.status === 'MET' && obj10?.status === 'MET' && obj10?.responsibility === 'INHERITED',
    'A10 labelling an objective Inherited lowers no control (controls: []), the control stays Met and the objective stays Met',
    [a10.body, ctl10?.status, obj10?.status]
  );

  console.log('\n--- A11: bulk is all or none ---');
  const P11 = (await newProgram(T, 'Resp Bulk')).id;
  const a11 = await call(
    'PUT',
    '/objectives',
    owner,
    T,
    { objectives: [{ objectiveId: OBJ, controlId: CTRL, responsibility: 'INHERITED', providerVendorId: V1 }, { objectiveId: OBJ2, controlId: CTRL2, responsibility: 'SHARED', providerVendorId: V2 }] },
    P11
  );
  assert(a11.status === 404 && a11.body?.code === 'vendor_not_found' && ((await list(P11)).body?.objectives ?? []).length === 0, 'A11 a bulk with one foreign vendor -> 404 vendor_not_found and none of the items changed', a11.body);
  const a11ok = await call(
    'PUT',
    '/objectives',
    owner,
    T,
    { objectives: [{ objectiveId: OBJ, controlId: CTRL, responsibility: 'INHERITED', providerVendorId: V1 }, { objectiveId: OBJ2, controlId: CTRL2, responsibility: 'SHARED' }] },
    P11
  );
  assert(a11ok.status === 200 && a11ok.body?.changed === 2 && find(await list(P11), OBJ2)?.responsibility === 'SHARED' && find(await list(P11), OBJ2)?.providerVendorId === null, 'A11 the same bulk with valid items stores both (a Shared objective may have no provider)', a11ok.body);

  console.log('\n--- A14: browser import ---');
  const P14 = (await newProgram(T, 'Resp Import')).id;
  const a14 = await call('POST', '/objectives/import', owner, T, { objectives: [{ objectiveId: OBJ, controlId: CTRL, responsibility: 'SHARED' }] }, P14);
  const a14again = await call('POST', '/objectives/import', owner, T, { objectives: [{ objectiveId: OBJ, controlId: CTRL, responsibility: 'SHARED' }] }, P14);
  const a14diff = await call('POST', '/objectives/import', owner, T, { objectives: [{ objectiveId: OBJ, controlId: CTRL, responsibility: 'INHERITED' }] }, P14);
  const a14vendor = await call('POST', '/objectives/import', owner, T, { objectives: [{ objectiveId: OBJ2, controlId: CTRL2, responsibility: 'SHARED', providerVendorId: V2 }] }, P14);
  assert(
    a14.status === 200 && a14.body?.results?.[0]?.result === 'created' && find(await list(P14), OBJ)?.responsibility === 'SHARED' && a14again.body?.results?.[0]?.result === 'unchanged' && a14diff.body?.results?.[0]?.result === 'conflict' && find(await list(P14), OBJ)?.responsibility === 'SHARED',
    'A14 an import of a new id with SHARED and no provider is created; again it is unchanged; a different label is a conflict and the server\'s copy stays',
    [a14.body, a14again.body, a14diff.body]
  );
  assert(a14vendor.status === 404 && a14vendor.body?.code === 'vendor_not_found' && find(await list(P14), OBJ2) === undefined, 'A14 an import naming another tenant\'s vendor -> 404 and nothing is written', a14vendor.body);

  console.log('\n--- A15: program clone ---');
  const CL_SRC = (await newProgram(T, 'Resp Clone Source')).id;
  await put(CL_SRC, OBJ, { controlId: CTRL, responsibility: 'INHERITED', providerVendorId: V1 });
  const clone = await newProgram(T, 'Resp Clone', { seed: { cloneFrom: CL_SRC } });
  const cloned = find(await list(clone.id), OBJ);
  assert(clone.status === 201 && cloned?.responsibility === 'INHERITED' && cloned?.providerVendorId === V1 && cloned?.status === 'NOT_STARTED', 'A15 a clone carries the label and the provider (status NOT_STARTED)', [clone.body, cloned]);

  console.log('\n--- A12: a vendor deleted later ---');
  const GONE = await mkVendor(T, 'Gone Cloud');
  const P12 = (await newProgram(T, 'Resp Vendor Gone')).id;
  await put(P12, OBJ, { controlId: CTRL, responsibility: 'INHERITED', providerVendorId: GONE });
  const before12 = find(await list(P12), OBJ);
  const del = await call('DELETE', `/tenants/${T}/inventory/vendors/${GONE}`, owner, T);
  const after12 = find(await list(P12), OBJ);
  assert(
    del.status === 200 && before12?.providerVendorId === GONE && after12?.responsibility === 'INHERITED' && after12?.providerVendorId === null && after12?.updatedAt === before12?.updatedAt,
    'A12 deleting the vendor keeps the label, the provider reads null and updatedAt does not move',
    [del.status, before12, after12]
  );

  console.log('\n--- A13: the catalog migration keeps the label ---');
  const P13 = (await newProgram(T, 'Resp Catalog')).id;
  const legacy: ObjectiveRecord = {
    objectiveId: 'CA.L2-3.12.4[a]',
    controlId: 'CA.L2-3.12.4',
    status: 'MET',
    narrative: 'N1',
    linkedEvidenceIds: [],
    responsibility: 'SHARED',
    providerVendorId: null,
    updatedBy: 'Old User',
    updatedAt: null,
  };
  __seedLegacyObjectivesForTests({ tenantId: T, programId: P13 }, [legacy]);
  const a13 = find(await list(P13), 'CA.L2-3.12.4[a]');
  assert(a13?.status === 'IN_PROGRESS' && a13?.responsibility === 'SHARED' && a13?.narrative === 'N1', 'A13 a legacy row is re-flagged by the catalog update and keeps its SHARED label', a13);

  console.log('\n--- L1-L7: writeObjectiveLabels (#334), the label-only writer used by the Rev. 2 copy and the matrix import ---');
  const V3 = await mkVendor(T, 'Second Cloud');
  const lItem = (objectiveId: string, controlId: string, responsibility: 'SHARED' | 'INHERITED', providerVendorId: string | null) => ({ objectiveId, controlId, responsibility, providerVendorId });
  const lWho = { source: 'clone' as const, actor: 'Label Writer', userId: 'u_or_admin' };
  const lScope = (programId: string) => ({ tenantId: T, programId });
  const strict = { replace: false, dropUnknownProvider: false };

  const PL1 = (await newProgram(T, 'Resp Labels 1')).id;
  const l1 = await writeObjectiveLabels(lScope(PL1), [lItem(OBJ, CTRL, 'INHERITED', V1)], lWho, strict);
  const l1row = find(await list(PL1), OBJ);
  assert(l1.length === 1 && l1[0].result === 'written' && l1[0].objectiveId === OBJ && l1row?.responsibility === 'INHERITED' && l1row?.providerVendorId === V1 && l1row?.status === 'NOT_STARTED', 'L1 no row: INHERITED with V1 is written, the status stays NOT_STARTED', [l1, l1row]);

  const PL2 = (await newProgram(T, 'Resp Labels 2')).id;
  await put(PL2, OBJ, { controlId: CTRL, responsibility: 'SHARED', providerVendorId: V3 });
  const l2before = find(await list(PL2), OBJ);
  const l2events = (await history(PL2, OBJ)).length;
  const l2 = await writeObjectiveLabels(lScope(PL2), [lItem(OBJ, CTRL, 'INHERITED', V1)], lWho, strict);
  const l2after = find(await list(PL2), OBJ);
  assert(l2[0].result === 'kept_existing' && JSON.stringify(l2before) === JSON.stringify(l2after) && (await history(PL2, OBJ)).length === l2events, 'L2 a different Shared / Inherited label is kept without replace: the record and the history are unchanged', [l2, l2before, l2after]);

  const l3 = await writeObjectiveLabels(lScope(PL2), [lItem(OBJ, CTRL, 'INHERITED', V1)], lWho, { replace: true, dropUnknownProvider: false });
  const l3row = find(await list(PL2), OBJ);
  const l3last = (await history(PL2, OBJ))[0];
  assert(l3[0].result === 'written' && l3row?.responsibility === 'INHERITED' && l3row?.providerVendorId === V1 && l3last?.oldResponsibility === 'SHARED' && l3last?.newResponsibility === 'INHERITED' && l3last?.source === 'clone' && l3last?.providerChanged === true, 'L3 with replace the label is written; the last event is SHARED -> INHERITED, source clone', [l3, l3last]);

  const PL4 = (await newProgram(T, 'Resp Labels 4')).id;
  await put(PL4, OBJ, { controlId: CTRL, status: 'MET', narrative: 'Narrative N4' });
  const l4ctl = async () => (((await call('GET', '/controls', owner, T, undefined, PL4)).body?.controls ?? []) as Json[]).find((c) => c.id === CTRL)?.status;
  const l4ctlBefore = await l4ctl();
  const l4 = await writeObjectiveLabels(lScope(PL4), [lItem(OBJ, CTRL, 'INHERITED', V1)], lWho, strict);
  const l4row = find(await list(PL4), OBJ);
  assert(l4[0].result === 'written' && l4row?.status === 'MET' && l4row?.narrative === 'Narrative N4' && l4row?.responsibility === 'INHERITED' && (await l4ctl()) === l4ctlBefore, 'L4 an objective that is Met keeps its status and narrative, and its control does not move', [l4row, l4ctlBefore]);

  const PL5 = (await newProgram(T, 'Resp Labels 5')).id;
  const l5drop = await writeObjectiveLabels(lScope(PL5), [lItem(OBJ, CTRL, 'INHERITED', 'no-such-vendor')], lWho, { replace: false, dropUnknownProvider: true });
  const l5row = find(await list(PL5), OBJ);
  assert(l5drop[0].result === 'written' && l5row?.responsibility === 'INHERITED' && l5row?.providerVendorId === null, 'L5 an unknown provider with dropUnknownProvider is written with no provider', [l5drop, l5row]);
  const PL5b = (await newProgram(T, 'Resp Labels 5b')).id;
  const l5err: unknown = await writeObjectiveLabels(lScope(PL5b), [lItem(OBJ2, CTRL2, 'SHARED', V1), lItem(OBJ, CTRL, 'INHERITED', 'no-such-vendor')], lWho, strict).then(() => null, (e: unknown) => e);
  assert(l5err instanceof ObjectiveVendorError && ((await list(PL5b)).body?.objectives ?? []).length === 0, 'L5 without dropUnknownProvider an unknown provider rejects with ObjectiveVendorError and the other item of the call is not written', l5err instanceof Error ? l5err.name : l5err);

  const l6 = await writeObjectiveLabels(lScope(PL1), [lItem(OBJ, CTRL, 'INHERITED', V1)], lWho, strict);
  assert(l6[0].result === 'unchanged' && (await history(PL1, OBJ)).length === 1, 'L6 the same label and provider again is unchanged and records no new event', [l6, (await history(PL1, OBJ)).length]);

  const tooMany = Array.from({ length: MAX_OBJECTIVE_BULK + 1 }, (_, i) => lItem(`${CTRL}[x${i}]`, CTRL, 'SHARED', null));
  const l7err: unknown = await writeObjectiveLabels(lScope(PL1), tooMany, lWho, strict).then(() => null, (e: unknown) => e);
  assert(l7err instanceof Error && !(l7err instanceof ObjectiveVendorError) && ((await list(PL1)).body?.objectives ?? []).length === 1, 'L7 more than MAX_OBJECTIVE_BULK items throws and writes nothing', l7err instanceof Error ? l7err.message : l7err);

  console.log('\n================================================================');
  console.log(`📊 TEST RESULTS: ${passed} / ${total} TESTS PASSED (${Math.round((passed / total) * 100)}%)`);
  console.log('================================================================\n');
  process.exitCode = passed === total ? 0 : 1;
  server.closeAllConnections();
  server.close();
}

run().catch((err) => {
  console.error('Unexpected test error:', err);
  process.exitCode = 1;
  server.closeAllConnections();
  server.close();
});
