import './testEnv';
import { server } from '../server/index';
import { documentExportLimiter } from '../server/routes/programHistory';
import { __resetDeviceLifecycleForTests, __setLifecycleTableForTests } from '../server/deviceLifecycle';
import { recordProgramInventoryEvent } from '../server/inventory/programInventoryStore';
import { memoryPoamEvents } from '../server/vm/findingsStore';
import { v } from '../src/data/lifecycle/osLifecycleTable';
import type { OsLifecycleTable } from '../src/types/osLifecycle';
import { PROGRAM_HISTORY_AREAS, type ProgramHistoryRow } from '../src/types/programHistory';

/**
 * GET /api/v1/program-history over HTTP (#373): the program's server-side change history as one merged, newest-first, paged timeline. Covers the total
 * against what each source's own route reports (never hard-coded), the order, the cursor paging (every page size gives the same ids), the area filter,
 * query validation, tenant and program isolation, the roles (every member reads; the tool cost is left out for readers who cannot write), archived
 * programs, that no marker text, digest or length reaches a response or the console, that the timeline itself is GET only, and the recording of a
 * document export (#423: every role, archived programs included, strict body, rate limit). Runs against the in-memory store.
 * Boots the server on port 8080: run it alone.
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
  const text = await res.text();
  let parsed: Json | null = null;
  try {
    parsed = JSON.parse(text) as Json;
  } catch {
    parsed = null;
  }
  return { status: res.status, body: parsed, text, headers: res.headers };
}

const NOTE_MARK = 'NOTE-MARK-373';
const OWNER_MARK = 'OWNER-MARK-373';
const TOOL_MARK = 'TOOL-MARK-373';
const DOC_MARK = 'DOC-MARK-373';
const MARKERS = [NOTE_MARK, OWNER_MARK, TOOL_MARK, DOC_MARK];
const CTRL = 'AC.L2-3.1.1';

/** A made-up lifecycle table (one product, one row): nothing here is a real operating system. */
const SRC = { name: 'Test vendor page', url: 'https://example.invalid/lifecycle', retrievedOn: '2030-01-01', sha256: 'a'.repeat(64) };
const FIXTURE: OsLifecycleTable = {
  meta: { version: 'test-fixture-1', verified: true, transcribedBy: 'test', verifiedBy: 'test', verifiedOn: '2030-01-02' },
  products: [{ id: 'test-client', family: 'other', name: 'Testos Client', deviceClass: 'client', vendorPublishesDates: true }],
  rows: [v('tc-past', 'test-client', '1.0', null, '2030-01-01', null, { observedNames: ['Testos Client'], versionPrefixes: ['1.0'], recordedProfiles: ['testos-t1'] }, SRC)],
};

const cmp = (a: ProgramHistoryRow, b: ProgramHistoryRow): number => (a.at !== b.at ? (a.at < b.at ? 1 : -1) : a.area !== b.area ? (a.area < b.area ? 1 : -1) : a.id !== b.id ? (a.id < b.id ? 1 : -1) : 0);
const keysOf = (value: unknown, out: string[] = []): string[] => {
  if (Array.isArray(value)) value.forEach((x) => keysOf(x, out));
  else if (value !== null && typeof value === 'object') {
    for (const [k, x] of Object.entries(value)) {
      out.push(k);
      keysOf(x, out);
    }
  }
  return out;
};

async function run() {
  await new Promise((r) => setTimeout(r, 500));
  __resetDeviceLifecycleForTests();
  __setLifecycleTableForTests(FIXTURE);
  process.env.PLATFORM_ADMIN_EMAILS = 'u_ph_owner@test.mil'; // only a platform administrator chooses the frameworks of a tenant
  const owner = person('u_ph_owner');
  const rival = person('u_ph_rival');
  const viewer = person('u_ph_viewer');
  const assessor = person('u_ph_assessor');

  // every console line written while the suite runs is kept, to prove none carries a marker
  const captured: string[] = [];
  const origLog = console.log;
  const origError = console.error;
  const capture = (orig: (...a: unknown[]) => void) => (...args: unknown[]) => {
    captured.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
    orig(...args);
  };
  console.log = capture(origLog);
  console.error = capture(origError);

  console.log('--- Setup: a tenant with a viewer and an assessor, programs A, B and one to archive; a rival tenant ---');
  const mk = async (token: string, name: string, framework: string) =>
    (await call('POST', '/tenants', token, undefined, { name, primaryFramework: framework, enabledFrameworks: [framework] })).body?.tenant?.id as string;
  const T = await mk(owner, 'Program History T', 'CMMC_L2');
  const R = await mk(rival, 'Program History R', 'CMMC_L1');
  await call('POST', `/tenants/${T}/members`, owner, T, { userId: 'u_ph_viewer', email: 'u_ph_viewer@test.mil', role: 'VIEWER' });
  await call('POST', `/tenants/${T}/members`, owner, T, { userId: 'u_ph_assessor', email: 'u_ph_assessor@test.mil', role: 'ASSESSOR' });
  const newProgram = async (tenant: string, token: string, name: string, frameworkId = 'CMMC_L2') => (await call('POST', `/tenants/${tenant}/programs`, token, tenant, { name, frameworkId })).body?.program?.id as string;
  const A = await newProgram(T, owner, 'History A');
  const B = await newProgram(T, owner, 'History B');
  const ARCH = await newProgram(T, owner, 'History archived');
  const RP = await newProgram(R, rival, 'Rival history program', 'CMMC_L1');
  assert(Boolean(T && R && A && B && ARCH && RP), 'setup: tenants and programs exist', { T, R, A, B, ARCH, RP });

  const history = (query = '', who: string | null = owner, program: string | undefined = A, tenant: string = T) => call('GET', `/program-history${query}`, who, tenant, undefined, program);
  /** Every page of the program, `limit` rows at a time. */
  const walk = async (limit: number, who = owner, program = A, area?: string) => {
    const rows: ProgramHistoryRow[] = [];
    let before: string | null = null;
    let pages = 0;
    do {
      const res = await history(`?limit=${limit}${area ? `&area=${area}` : ''}${before ? `&before=${encodeURIComponent(before)}` : ''}`, who, program);
      if (res.status !== 200) return { rows, pages, status: res.status };
      rows.push(...(res.body?.events as ProgramHistoryRow[]));
      before = res.body?.nextBefore as string | null;
      pages++;
    } while (before !== null && pages < 200);
    return { rows, pages, status: 200 };
  };

  console.log('--- An empty program ---');
  const empty = await history();
  assert(empty.status === 200 && JSON.stringify(empty.body) === JSON.stringify({ events: [], nextBefore: null }), 'PH1 an empty program -> 200 { events: [], nextBefore: null }', empty.body);

  console.log('--- Seed: every source in program A, one vm event in program B ---');
  const put = await call('PUT', '/device-lifecycle/unmanaged/tc-past', owner, T, { count: 3, note: NOTE_MARK, expectedUpdatedAt: null }, A);
  const patch = await call('PATCH', `/control-poam/${CTRL}`, owner, T, { expectedUpdatedAt: null, owner: OWNER_MARK, scheduledCompletion: '2031-01-15' }, A);
  const di = await call('PUT', '/program-inventory/data-inventory', owner, T, { handlesFci: true, categories: [], expectedUpdatedAt: null }, A);
  await recordProgramInventoryEvent({ tenantId: T, programId: A }, 'tools_changed', null, { actor: 'u_ph_owner', userId: 'u_ph_owner' }, { addedCount: 1, secret: NOTE_MARK, forced: 'has spaces ' + NOTE_MARK });
  const tool = await call('POST', `/tenants/${T}/inventory/tools`, owner, T, { name: TOOL_MARK, deployment: 'CLOUD', assetCategory: 'SECURITY_PROTECTION' });
  const toolId = tool.body?.tool?.id as string;
  const cost = await call('PUT', `/tenants/${T}/inventory/tools/${toolId}`, owner, T, { annualCostCents: 1250000, expectedUpdatedAt: tool.body?.tool?.updatedAt });
  const doc = await call('POST', `/tenants/${T}/documents`, owner, T, { kind: 'POLICY', title: DOC_MARK, owner: DOC_MARK });
  const today = new Date().toISOString().slice(0, 10);
  const approved = await call('POST', `/tenants/${T}/documents/${doc.body?.document?.id}/approve`, owner, T, { expectedUpdatedAt: doc.body?.document?.updatedAt, version: '1.0', approvalDate: today });
  const vmRow = (id: string, programId: string) => ({
    id, itemId: 'poam-item-373', source: 'human' as const, actor: 'u_ph_owner', oldStatus: null, newStatus: 'OPEN' as const, oldScheduledCompletion: null, newScheduledCompletion: null, ownerChanged: false,
    mitigationChanged: false, milestonesChanged: false, milestoneCount: null, milestonesCompleted: null, runId: null, createdAt: new Date().toISOString(), tenantId: T, programId,
  });
  memoryPoamEvents.push(vmRow('ph-vm-a1', A), vmRow('ph-vm-a2', A), vmRow('ph-vm-b1', B));
  assert([put, patch, di, tool, cost, doc, approved].every((r) => r.status === 200 || r.status === 201), 'setup: every seed write succeeded', [put, patch, di, tool, cost, doc, approved].map((r) => [r.status, r.body?.code]));

  // what each source's own route reports, never hard-coded
  const own = async (p: string, who = owner, program: string | undefined = A) => ((await call('GET', p, who, T, undefined, program)).body?.events ?? []) as Json[];
  const dlEvents = await own('/device-lifecycle/events');
  const pinv = await own('/program-inventory/events?limit=200');
  const register = await own(`/tenants/${T}/inventory/events?limit=200`);
  const cpEvents = await own(`/control-poam/${CTRL}/events`);
  const vmCount = memoryPoamEvents.filter((e) => e.tenantId === T && e.programId === A).length;
  const expected = dlEvents.length + pinv.length + register.length + cpEvents.length + vmCount;
  assert(dlEvents.length >= 1 && pinv.length >= 2 && register.length >= 4 && cpEvents.length === 1 && vmCount === 2, 'the sources hold events', { dl: dlEvents.length, pinv: pinv.length, register: register.length, cp: cpEvents.length, vm: vmCount });

  console.log('--- Total, order, paging ---');
  const all = await walk(100);
  const allIds = all.rows.map((r) => r.id);
  assert(all.status === 200 && all.rows.length === expected && new Set(allIds).size === expected, 'PH2 owner, limit 100 until nextBefore is null: the total equals the sources added up', { got: all.rows.length, expected });
  assert(all.rows.every((r, i) => i === 0 || cmp(all.rows[i - 1], r) <= 0), 'PH3 every consecutive pair is non-increasing by (at, area, id)');
  assert(PROGRAM_HISTORY_AREAS.every((a) => all.rows.some((r) => r.area === a)), 'every area is present in the timeline', [...new Set(all.rows.map((r) => r.area))]);
  const two = await walk(2);
  const one = await walk(1);
  assert(JSON.stringify(two.rows.map((r) => r.id)) === JSON.stringify(allIds) && two.pages === Math.ceil(expected / 2), 'PH4 limit 2 pages give the same ids in the same order, no duplicate', { pages: two.pages });
  assert(JSON.stringify(one.rows.map((r) => r.id)) === JSON.stringify(allIds), 'PH4 limit 1 pages give the same ids');
  const def = await history();
  assert(def.status === 200 && (def.body?.events as Json[]).length === Math.min(50, expected) && (expected <= 50) === (def.body?.nextBefore === null), 'the default page is 50 rows', def.body?.nextBefore);

  console.log('--- Isolation ---');
  const inB = await walk(100, owner, B);
  const aProgramIds = new Set(all.rows.filter((r) => r.area !== 'register').map((r) => r.id));
  assert(!inB.rows.some((r) => aProgramIds.has(r.id)) && inB.rows.some((r) => r.id === 'ph-vm-b1') && inB.rows.filter((r) => r.area === 'register').length === register.length, "PH5 program B shows none of A's program rows, its own vm row, and the tenant-wide register rows", inB.rows.map((r) => [r.area, r.id]));
  const rivalInT = await history('', rival, A, T);
  const rivalOnA = await history('', rival, A, R);
  const rivalOwn = await history('', rival, RP, R);
  assert(rivalInT.status === 403 && rivalOnA.status === 404 && rivalOnA.body?.code === 'program_not_found', 'PH6 a rival is refused in tenant T (403) and finds no program A in its own tenant (404 program_not_found)', [rivalInT.status, rivalOnA.status, rivalOnA.body]);
  assert(rivalOwn.status === 200 && (rivalOwn.body?.events as Json[]).length === 0 && !allIds.some((id) => rivalOwn.text.includes(id)), "PH6 the rival's own program shows none of T's rows", rivalOwn.body);
  assert((await history('', null)).status === 401, 'an unauthenticated read -> 401');

  console.log('--- Roles ---');
  const asViewer = await walk(100, viewer);
  const asAssessor = await walk(100, assessor);
  const costRow = all.rows.find((r) => r.area === 'register' && r.subjectType === 'tool' && typeof r.facts.changedFields === 'string' && (r.facts.changedFields as string).includes('annualCostCents'));
  const sameForViewer = asViewer.rows.find((r) => r.id === costRow?.id);
  const sameForAssessor = asAssessor.rows.find((r) => r.id === costRow?.id);
  assert(
    JSON.stringify(asViewer.rows.map((r) => r.id)) === JSON.stringify(allIds) && JSON.stringify(asAssessor.rows.map((r) => r.id)) === JSON.stringify(allIds) && Boolean(costRow) &&
      !String(sameForViewer?.facts.changedFields ?? '').includes('annualCostCents') && !String(sameForAssessor?.facts.changedFields ?? '').includes('annualCostCents') && !JSON.stringify(asViewer.rows).includes('annualCostCents') && !JSON.stringify(asAssessor.rows).includes('annualCostCents'),
    'PH7 a VIEWER and an ASSESSOR read the same ids; the cost field is left out for them and present for the owner',
    { viewer: sameForViewer?.facts, owner: costRow?.facts }
  );

  console.log('--- Nothing free-text, digest or length reaches a response ---');
  const bodies = [all, two, one, asViewer, asAssessor, inB].map((w) => JSON.stringify(w.rows)).join('\n');
  const keyNames = [...new Set(keysOf(all.rows))];
  assert(!MARKERS.some((m) => bodies.includes(m)), 'PH8 no marker text appears in any response', MARKERS.filter((m) => bodies.includes(m)));
  assert(!keyNames.some((k) => /sha256|digest|length|text|note(?!Recorded)/i.test(k)) && !bodies.includes('sha256'), 'PH8 no key names a digest, a length or a note (the one fact about a note is the flag noteRecorded)', keyNames);
  const toolsRow = all.rows.find((r) => r.area === 'program_inventory' && r.kind === 'tools_changed' && r.facts.addedCount === 1);
  assert(Boolean(toolsRow) && !('secret' in (toolsRow?.facts ?? {})) && toolsRow?.facts.forced === null, 'PH8 the seeded tools_changed row keeps addedCount 1, drops the unknown key and nulls the text', toolsRow);
  const dlRow = all.rows.find((r) => r.area === 'device_lifecycle');
  assert(dlRow?.kind === 'unmanaged_set' && dlRow.facts.newCount === 3 && dlRow.facts.noteRecorded === true && dlRow.subjectId === 'tc-past', 'the device row says a note was recorded, never the note', dlRow);

  console.log('--- Area filter, validation, archived, methods, headers ---');
  const dlOnly = await walk(100, owner, A, 'device_lifecycle');
  assert(dlOnly.rows.length === dlEvents.length && dlOnly.rows.every((r) => r.area === 'device_lifecycle'), 'PH9 area=device_lifecycle returns only that area, as many as its own route', dlOnly.rows.length);
  for (const area of PROGRAM_HISTORY_AREAS) {
    const w = await walk(3, owner, A, area);
    assert(w.rows.length === all.rows.filter((r) => r.area === area).length && w.rows.every((r) => r.area === area), `PH9 area=${area}, paged by 3, matches the full timeline's rows of that area`);
  }
  const badQueries = ['?area=nope', '?limit=0', '?limit=101', '?limit=abc', '?before=garbage', `?before=${encodeURIComponent('2030-01-01T00:00:00.000Z|nope|a')}`, '?limit=1&limit=2', '?area=', '?limit='];
  for (const qs of badQueries) {
    const r = await history(qs);
    assert(r.status === 400 && r.body?.code === 'invalid_history_query', `PH10 ${qs} -> 400 invalid_history_query`, [r.status, r.body]);
  }
  assert((await call('POST', `/tenants/${T}/programs/${ARCH}/archive`, owner, T)).status === 200, 'setup: ARCH is archived');
  const arch = await history('', owner, ARCH);
  assert(arch.status === 200 && Array.isArray(arch.body?.events), 'PH11 an archived program stays readable -> 200', arch.status);
  const post = await call('POST', '/program-history', owner, T, {}, A);
  const del = await call('DELETE', '/program-history', owner, T, undefined, A);
  assert(post.status === 404 && del.status === 404, 'PH12 only GET exists: POST and DELETE -> 404', [post.status, del.status]);
  assert([def, arch].every((r) => r.headers.get('cache-control') === 'no-store'), 'PH13 a 200 carries Cache-Control: no-store', def.headers.get('cache-control'));

  console.log('--- Document exports (#423) ---');
  documentExportLimiter.reset();
  const exportDoc = (body: unknown, who: string | null = viewer, program: string = A, tenant: string = T) => call('POST', '/program-history/exports', who, tenant, body, program);
  const exportsIn = async (program: string) => (await walk(100, owner, program, 'program_inventory')).rows.filter((r) => r.kind === 'document_exported');
  const rec = await exportDoc({ kind: 'POAM', format: 'csv' });
  const inA = await exportsIn(A);
  assert(rec.status === 204 && rec.text === '', 'PH15 a VIEWER records an export -> 204 with an empty body', [rec.status, rec.text]);
  assert(inA.length === 1 && JSON.stringify(inA[0].facts) === '{"docKind":"POAM","format":"csv"}' && inA[0].subjectId === null && (await exportsIn(B)).length === 0, 'PH15 one row in program A with the kind and the format only, none in program B', inA);
  const recArch = await exportDoc({ kind: 'POAM', format: 'csv' }, viewer, ARCH);
  const archPatch = await call('PATCH', `/control-poam/${CTRL}`, owner, T, { expectedUpdatedAt: null, scheduledCompletion: '2031-01-15' }, ARCH);
  assert(recArch.status === 204 && (await exportsIn(ARCH)).length === 1, 'PH16 an archived program records its export and the row is readable', [recArch.status, recArch.body]);
  assert(archPatch.status === 409 && archPatch.body?.code === 'program_archived', 'PH16 every other write to it is still refused (409 program_archived)', [archPatch.status, archPatch.body]);
  const BAD_MARK = 'EXPORT-MARK-423';
  const badBodies: [string, unknown][] = [
    ['a missing key', { kind: 'POAM', note: BAD_MARK }],
    ['an extra key', { kind: 'POAM', format: 'csv', fileName: BAD_MARK }],
    ['an unknown value', { kind: BAD_MARK, format: 'csv' }],
    ['an array', [BAD_MARK]],
  ];
  for (const [what, body] of badBodies) {
    const r = await exportDoc(body);
    assert(r.status === 400 && r.body?.code === 'invalid_export_record' && !r.text.includes(BAD_MARK), `PH17 ${what} -> 400 invalid_export_record, nothing echoed`, [r.status, r.body]);
  }
  assert(!captured.some((l) => l.includes(BAD_MARK)) && (await exportsIn(A)).length === 1, 'PH17 no refused text is logged and no row is written');
  const exRivalT = await exportDoc({ kind: 'POAM', format: 'csv' }, rival, A, T);
  const exRivalR = await exportDoc({ kind: 'POAM', format: 'csv' }, rival, A, R);
  const exAnon = await exportDoc({ kind: 'POAM', format: 'csv' }, null);
  assert(exRivalT.status === 403 && exRivalR.status === 404 && exAnon.status === 401, "PH18 another tenant's member -> 403 here and 404 for program A in its own tenant; no session -> 401", [exRivalT.status, exRivalR.status, exAnon.status]);
  documentExportLimiter.reset();
  const statuses: number[] = [];
  for (let i = 0; i < 121; i++) statuses.push((await exportDoc({ kind: 'POAM', format: 'csv' }, viewer, B)).status);
  assert(statuses.slice(0, 120).every((s) => s === 204) && statuses[120] === 429, 'PH19 the 121st record within the window -> 429', [statuses.filter((s) => s === 204).length, statuses[120]]);
  documentExportLimiter.reset();
  const getExports = await call('GET', '/program-history/exports', owner, T, undefined, A);
  assert(getExports.status === 404, 'PH20 GET /program-history/exports -> 404', getExports.status);

  console.log = origLog;
  console.error = origError;
  assert(captured.length > 0 && !captured.some((l) => MARKERS.some((m) => l.includes(m))), 'PH14 no console line written during the suite contains a marker', captured.filter((l) => MARKERS.some((m) => l.includes(m))));

  __resetDeviceLifecycleForTests();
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
