import './testEnv';
import fs from 'fs';
import { createHash } from 'crypto';
import { server } from '../server/index';
import { __resetDeviceLifecycleForTests, __seedProposedDraftForTests, __setLifecycleTableForTests, __setTodayForTests } from '../server/deviceLifecycle';
import { replaceHostInventory } from '../server/vm/inventoryStore';
import { OS_LIFECYCLE_TABLE, v } from '../src/data/lifecycle/osLifecycleTable';
import { checkLifecycleTable } from '../src/data/lifecycle/osLifecycle';
import type { OsLifecycleTable } from '../src/types/osLifecycle';

/**
 * User devices by operating system over HTTP (#245): GET /api/v1/device-lifecycle, PUT /device-lifecycle/unmanaged/:lifecycleId, GET /events and
 * POST /drafts/stage, /drafts/:id/accept, /drafts/:id/dismiss. The lifecycle table is a SYNTHETIC fixture injected into the store (the shipped table
 * has no rows; every id, name and date here is made up) and "today" is injected, so the date edge cases are deterministic. Covers the roles, program
 * isolation and the archive rule, the PUT validation and stale-write rule, that observed data never overwrites a recorded OS, that staging touches no
 * POA&M item, control entry or control status, the draft life cycle (a dismissed draft is never recreated), the digest-only history, and that no console
 * line carries an asset name or a note. Runs against the in-memory store. Boots the server on port 8080: run it alone.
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

const NOTE_MARK = 'NOTE-MARK-245';
const ASSET_MARK = 'ASSET-MARK-245';
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

/** A made-up lifecycle table: three products and four verified rows with made-up dates. Nothing here is a real operating system. */
const SRC = { name: 'Test vendor page', url: 'https://example.invalid/lifecycle', retrievedOn: '2030-01-01', sha256: 'a'.repeat(64) };
const FIXTURE: OsLifecycleTable = {
  meta: { version: 'test-fixture-1', verified: true, transcribedBy: 'test', verifiedBy: 'test', verifiedOn: '2030-01-02' },
  products: [
    { id: 'test-client', family: 'other', name: 'Testos Client', deviceClass: 'client', vendorPublishesDates: true },
    { id: 'test-server', family: 'other', name: 'Testos Server', deviceClass: 'server', vendorPublishesDates: true },
    { id: 'test-mobile', family: 'other', name: 'Testos Mobile', deviceClass: 'mobile', vendorPublishesDates: false },
  ],
  rows: [
    v('tc-past', 'test-client', '1.0', null, '2030-01-01', null, { observedNames: ['Testos Client'], versionPrefixes: ['1.0'], recordedProfiles: ['testos-t1'] }, SRC),
    v('tc-ok', 'test-client', '2.0', null, '2031-01-01', null, { observedNames: ['Testos Client'], versionPrefixes: ['2.0'], recordedProfiles: ['testos-t2'] }, SRC),
    v('ts-1', 'test-server', '1.0', null, '2031-01-01', null, { observedNames: ['Testos Server'], versionPrefixes: ['1.0'], recordedProfiles: ['testos-s1'] }, SRC),
    v('tm-1', 'test-mobile', '1.0', null, null, null, { observedNames: ['Testos Mobile'], versionPrefixes: ['1.0'], recordedProfiles: ['testos-m1'] }, SRC),
  ],
};

async function run() {
  await new Promise((r) => setTimeout(r, 500));
  __resetDeviceLifecycleForTests();
  process.env.PLATFORM_ADMIN_EMAILS = 'u_dl_owner@test.mil'; // only a platform administrator chooses the frameworks of a tenant
  const owner = person('u_dl_owner'); // a platform administrator, and the TENANT_OWNER of the tenant they create
  const rival = person('u_dl_rival');
  const viewer = person('u_dl_viewer');
  const assessor = person('u_dl_assessor');

  // every console line written while the suite runs is kept, to prove none carries an asset name or a note
  const captured: string[] = [];
  const origLog = console.log;
  const origError = console.error;
  const capture = (orig: (...a: unknown[]) => void) => (...args: unknown[]) => {
    captured.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
    orig(...args);
  };
  console.log = capture(origLog);
  console.error = capture(origError);

  console.log('--- Setup: a tenant with a viewer and an assessor, programs A, B, a SOC 2 program and one to archive; a rival tenant ---');
  const mk = async (token: string, name: string, frameworks: string[]) =>
    (await call('POST', '/tenants', token, undefined, { name, primaryFramework: frameworks[0], enabledFrameworks: frameworks })).body?.tenant?.id as string;
  const T = await mk(owner, 'Device Lifecycle T', ['CMMC_L2', 'SOC_2_TYPE_II', 'CMMC_L1']);
  const R = await mk(rival, 'Device Lifecycle R', ['CMMC_L1']);
  await call('POST', `/tenants/${T}/members`, owner, T, { userId: 'u_dl_viewer', email: 'u_dl_viewer@test.mil', role: 'VIEWER' });
  await call('POST', `/tenants/${T}/members`, owner, T, { userId: 'u_dl_assessor', email: 'u_dl_assessor@test.mil', role: 'ASSESSOR' });
  const newProgram = async (name: string, frameworkId = 'CMMC_L2') => (await call('POST', `/tenants/${T}/programs`, owner, T, { name, frameworkId })).body?.program?.id as string;
  const A = await newProgram('Lifecycle A');
  const B = await newProgram('Lifecycle B');
  const SOC = await newProgram('Lifecycle SOC 2', 'SOC_2_TYPE_II');
  const ARCH = await newProgram('Lifecycle archived');
  await call('POST', `/tenants/${R}/programs`, rival, R, { name: 'Rival program', frameworkId: 'CMMC_L1' });
  assert(Boolean(T && R && A && B && SOC && ARCH), 'setup: tenants and programs exist', { T, R, A, B, SOC, ARCH });

  const get = (who = owner, program = A, tenant = T) => call('GET', '/device-lifecycle', who, tenant, undefined, program);
  const put = (lifecycleId: string, body: unknown, program = A, who = owner) => call('PUT', `/device-lifecycle/unmanaged/${encodeURIComponent(lifecycleId)}`, who, T, body, program);
  const stage = (program = A, who = owner) => call('POST', '/device-lifecycle/drafts/stage', who, T, undefined, program);
  const resolve = (action: 'accept' | 'dismiss', id: string, program = A, who = owner) => call('POST', `/device-lifecycle/drafts/${encodeURIComponent(id)}/${action}`, who, T, undefined, program);
  const events = async (program = A, who = owner) => ((await call('GET', '/device-lifecycle/events', who, T, undefined, program)).body?.events ?? []) as Json[];

  console.log('--- The shipped table, then an unverified table with no rows ---');
  assert(checkLifecycleTable(FIXTURE).length === 0, 'DL0 the made-up fixture table is consistent', checkLifecycleTable(FIXTURE));
  const gShipped = await get();
  assert(
    gShipped.status === 200 && gShipped.body?.table?.verified === OS_LIFECYCLE_TABLE.meta.verified && gShipped.body.table.version === OS_LIFECYCLE_TABLE.meta.version && gShipped.body.summary?.rows.length === 0,
    'DL1a with no assets GET answers from the shipped table: its version and verified flag, and an empty summary',
    gShipped.body?.table
  );
  // an unverified table with no rows (what the app shipped before the owner verified the dates)
  __setLifecycleTableForTests({ ...FIXTURE, meta: { ...FIXTURE.meta, version: 'unverified-test', verified: false, verifiedBy: '', verifiedOn: '' }, rows: [] });
  const g0 = await get();
  assert(
    g0.status === 200 && g0.body?.table?.verified === false && g0.body.table.version === 'unverified-test' && g0.body.summary?.rows.length === 0 && g0.body.summary.unrecognisedCount === 0 &&
      g0.body.summary.nonUserDeviceCount === 0 && Array.isArray(g0.body.unmanaged) && g0.body.unmanaged.length === 0 && Array.isArray(g0.body.drafts) && g0.body.drafts.length === 0 && /^\d{4}-\d{2}-\d{2}$/.test(g0.body.asOf) && g0.body.asOf === g0.body.summary.asOf,
    'DL1 with no assets and an unverified table GET gives an empty summary, the table as unverified and the server date as asOf',
    g0.body
  );
  const s0 = await stage();
  assert(s0.status === 409 && s0.body?.code === 'lifecycle_unverified', 'DL2 with an unverified table stage -> 409 lifecycle_unverified', s0.body);
  const p0 = await put('tc-past', { count: 1, expectedUpdatedAt: null });
  assert(p0.status === 404 && p0.body?.code === 'lifecycle_not_found', 'DL2b a table with no rows: PUT -> 404 lifecycle_not_found', p0.body);

  // from here on the made-up table and a made-up date
  __setLifecycleTableForTests(FIXTURE);
  __setTodayForTests('2030-01-01'); // the end-of-life day of tc-past

  console.log('--- Assets: recorded profiles, one scanner-only host ---');
  const mkAsset = async (n: string, osProfile: string) => (await call('POST', `/tenants/${T}/assets`, owner, T, { hostName: `${ASSET_MARK}-${n}`, cmmcAssetCategory: 'CUI_ASSET', osProfile })).body?.asset?.id as string;
  const a1 = await mkAsset('1', 'testos-t1');
  const a2 = await mkAsset('2', 'testos-t1');
  const a3 = await mkAsset('3', 'testos-t2');
  const a4 = await mkAsset('4', 'testos-m1');
  const a5 = await mkAsset('5', 'testos-s1');
  const a6 = await mkAsset('6', 'custom');
  assert([a1, a2, a3, a4, a5, a6].every(Boolean), 'setup: six assets exist', [a1, a2, a3, a4, a5, a6]);
  await replaceHostInventory(
    T,
    { id: 'run-dl', sourceId: 'src-dl' },
    '2030-01-01T00:00:00Z',
    [{ assetId: a6, agentId: 'ag-6', hostname: 'host-dl-6', inv: { ip: '10.0.0.6', mac: '', os: { name: 'Testos Client', version: '2.0', platform: '', kernel: '' }, hardware: null, software: null } }],
    null
  );
  const osBefore = JSON.stringify(((await call('GET', `/tenants/${T}/assets`, owner, T)).body?.assets ?? []).map((a: Json) => [a.id, a.osProfile]).sort());

  console.log('--- The summary ---');
  const g1 = await get();
  const rowOf = (g: { body: Json | null }, id: string) => (g.body?.summary.rows as Json[]).find((r) => r.lifecycleId === id);
  assert(
    g1.status === 200 && g1.body?.table.verified === true && g1.body.asOf === '2030-01-01' && rowOf(g1, 'tc-past')?.inventoryCount === 2 && rowOf(g1, 'tc-past')?.verdict === 'ends_today' &&
      rowOf(g1, 'tc-ok')?.inventoryCount === 2 && rowOf(g1, 'tc-ok')?.scannerOnly === 1 && rowOf(g1, 'tc-ok')?.verdict === 'supported' && rowOf(g1, 'tm-1')?.inventoryCount === 1 && rowOf(g1, 'tm-1')?.verdict === 'no_vendor_date' &&
      !rowOf(g1, 'ts-1') && g1.body.summary.nonUserDeviceCount === 1 && g1.body.summary.observedStatus === 'loaded',
    'DL3 counts by recorded OS, the scanner-only host under tc-ok, a server asset only in nonUserDeviceCount, and the verdicts on the injected date (ends today / supported / no vendor date)',
    g1.body?.summary
  );
  assert(JSON.stringify(g1.body).includes(a1) && !JSON.stringify(g1.body).includes(ASSET_MARK) && !JSON.stringify(g1.body).includes('host-dl-6'), 'DL3b the answer names assets by id only (no asset name, no host name)');

  console.log('--- Roles ---');
  const rolePuts = [
    (await put('tc-past', { count: 1, expectedUpdatedAt: null }, A, viewer)).status,
    (await put('tc-past', { count: 1, expectedUpdatedAt: null }, A, assessor)).status,
    (await stage(A, viewer)).status,
    (await stage(A, assessor)).status,
    (await resolve('accept', 'any-id', A, viewer)).status,
    (await resolve('dismiss', 'any-id', A, assessor)).status,
  ];
  const roleGets = [(await get(viewer)).status, (await get(assessor)).status, (await call('GET', '/device-lifecycle/events', viewer, T, undefined, A)).status, (await call('GET', '/device-lifecycle/events', assessor, T, undefined, A)).status];
  assert(JSON.stringify(rolePuts) === JSON.stringify([403, 403, 403, 403, 403, 403]) && JSON.stringify(roleGets) === JSON.stringify([200, 200, 200, 200]), 'DL4 a viewer and an assessor read (200) and can neither PUT, stage, accept nor dismiss (403)', [rolePuts, roleGets]);
  assert((await events()).length === 0, 'DL4b the refused writes left no history');

  console.log('--- PUT: validation, 404, stale write ---');
  const field = (r: { status: number; body: Json | null }) => (r.status === 400 && r.body?.code === 'invalid_unmanaged_count' ? (r.body.field as string) : `${r.status}`);
  const bads: Array<[Json, string]> = [
    [{ count: -1, expectedUpdatedAt: null }, 'count'],
    [{ count: 1.5, expectedUpdatedAt: null }, 'count'],
    [{ count: '3', expectedUpdatedAt: null }, 'count'],
    [{ count: 100001, expectedUpdatedAt: null }, 'count'],
    [{ count: 2, note: 'N'.repeat(1001), expectedUpdatedAt: null }, 'note'],
    [{ count: 2, note: 'bad\u0007note', expectedUpdatedAt: null }, 'note'],
    [{ expectedUpdatedAt: null }, 'count'],
  ];
  for (const [body, want] of bads) {
    const r = await put('tc-past', body);
    assert(field(r) === want && !JSON.stringify(r.body).includes('NNNN'), `DL5 ${JSON.stringify(Object.keys(body))} -> 400 naming ${want}`, r.body);
  }
  const unknown = await put('no-such-row', { count: 1, expectedUpdatedAt: null });
  assert(unknown.status === 404 && unknown.body?.code === 'lifecycle_not_found', 'DL6 an id that is not a row of the table -> 404 lifecycle_not_found', unknown.body);
  const serverRow = await put('ts-1', { count: 1, expectedUpdatedAt: null });
  assert(serverRow.status === 400 && serverRow.body?.code === 'not_a_user_device_row', 'DL6b a row of a server product -> 400 not_a_user_device_row (the summary would never show it)', serverRow.body);

  const w1 = await put('tc-past', { count: 3, note: NOTE_MARK, expectedUpdatedAt: null });
  const e1 = w1.body?.entry as Json | undefined;
  assert(w1.status === 200 && w1.body?.changed === true && e1?.lifecycleId === 'tc-past' && e1.count === 3 && e1.note === NOTE_MARK && e1.updatedBy === 'u_dl_owner' && typeof e1.updatedAt === 'string', 'DL7 the first PUT (expectedUpdatedAt null) -> 200, changed true, the entry with its stamp and writer', w1.body);
  const stamp1 = e1?.updatedAt as string;
  const w2 = await put('tc-past', { count: 3, note: NOTE_MARK, expectedUpdatedAt: stamp1 });
  assert(w2.status === 200 && w2.body?.changed === false && w2.body.entry?.updatedAt === stamp1 && (await events()).length === 1, 'DL8 the same PUT again -> changed false, the stamp stays, no second event', w2.body);
  const w3 = await put('tc-past', { count: 4, expectedUpdatedAt: null });
  assert(w3.status === 409 && w3.body?.code === 'stale_write' && w3.body.current?.updatedAt === stamp1 && !JSON.stringify(w3.body).includes(NOTE_MARK), 'DL9 a stale stamp -> 409 stale_write with the current stamp and no text', w3.body);
  const w4 = await put('tc-past', { count: 2, note: NOTE_MARK + ' two', expectedUpdatedAt: stamp1 });
  const stamp2 = w4.body?.entry?.updatedAt as string;
  assert(w4.status === 200 && w4.body?.changed === true && Date.parse(stamp2) > Date.parse(stamp1) && w4.body.entry.count === 2, 'DL10 a PUT with the current stamp changes the count and bumps the stamp', w4.body);
  const g2 = await get();
  assert(JSON.stringify(g2.body?.unmanaged.map((u: Json) => [u.lifecycleId, u.count, u.note])) === JSON.stringify([['tc-past', 2, NOTE_MARK + ' two']]) && rowOf(g2, 'tc-past')?.unmanagedCount === 2, 'DL11 GET lists the count and the row carries it as unmanagedCount (additive to the inventory count)', g2.body?.unmanaged);
  const w5 = await put('tc-past', { count: 0, expectedUpdatedAt: stamp2 });
  const w6 = await put('tc-past', { count: 0, expectedUpdatedAt: null });
  assert(w5.status === 200 && w5.body?.changed === true && w5.body.entry === null && w6.status === 200 && w6.body?.changed === false && w6.body.entry === null && (await get()).body?.unmanaged.length === 0, 'DL12 count 0 deletes the entry (entry null); 0 again changes nothing', [w5.body, w6.body]);
  const w7 = await put('tc-past', { count: 3, note: NOTE_MARK, expectedUpdatedAt: null });
  assert(w7.status === 200 && w7.body?.changed === true, 'DL12b a count can be recorded again after it was deleted (3 devices)', w7.body);
  const mobileRow = await put('tm-1', { count: 5, expectedUpdatedAt: null });
  assert(mobileRow.status === 200 && mobileRow.body?.entry?.count === 5, 'DL12c a count for a mobile product row (no vendor date) is accepted', mobileRow.body);

  console.log('--- Isolation ---');
  const gB = await get(owner, B);
  assert(gB.status === 200 && gB.body?.unmanaged.length === 0 && gB.body.drafts.length === 0 && rowOf(gB, 'tc-past')?.unmanagedCount === 0, "DL13 program B does not see program A's counts", gB.body?.unmanaged);
  const putB = await put('tc-past', { count: 9, expectedUpdatedAt: null }, B);
  const gA2 = await get();
  assert(putB.status === 200 && gA2.body?.unmanaged.find((u: Json) => u.lifecycleId === 'tc-past')?.count === 3, 'DL14 a PUT in program B does not change program A', [putB.body, gA2.body?.unmanaged]);
  assert((await put('tc-past', { count: 0, expectedUpdatedAt: putB.body?.entry?.updatedAt }, B)).status === 200, 'DL14b (cleanup) program B count removed');
  const foreign = await call('GET', '/device-lifecycle', rival, R, undefined, A);
  assert(foreign.status === 404 && foreign.body?.code === 'program_not_found', "DL15 another tenant's program id -> 404 program_not_found", [foreign.status, foreign.body]);
  const notMember = await call('GET', '/device-lifecycle', rival, T, undefined, A);
  assert(notMember.status === 403 || notMember.status === 404, 'DL15b a person who is not a member of the tenant is refused', notMember.status);
  const archive = await call('POST', `/tenants/${T}/programs/${ARCH}/archive`, owner, T);
  const archPut = await put('tc-past', { count: 1, expectedUpdatedAt: null }, ARCH);
  const archStage = await stage(ARCH);
  const archGet = await get(owner, ARCH);
  assert(archive.status === 200 && archPut.status === 409 && archPut.body?.code === 'program_archived' && archStage.status === 409 && archStage.body?.code === 'program_archived' && archGet.status === 200, 'DL16 an archived program: PUT and stage -> 409 program_archived, GET 200', [archPut.status, archStage.status, archGet.status]);

  console.log('--- Staged only: nothing outside the three tables changes ---');
  // some state to compare: a control status and a control POA&M entry in both programs
  const CTRL = 'CM.L2-3.4.1';
  for (const program of [A, B]) {
    await call('PUT', `/controls/${CTRL}`, owner, T, { status: 'NOT_MET', implementationNotes: 'notes' }, program);
    await call('PATCH', `/control-poam/${CTRL}`, owner, T, { expectedUpdatedAt: null, owner: 'SNAP-OWNER' }, program);
  }
  // the clock-stamped fields (a generation time, the "last updated" of a control nobody has written) change on every read: they are left out
  const snap = async (program: string) =>
    JSON.stringify(
      await Promise.all([call('GET', `/tenants/${T}/vm/poam`, owner, T, undefined, program), call('GET', '/control-poam', owner, T, undefined, program), call('GET', '/controls', owner, T, undefined, program)]),
      (key, value) => (key === 'generatedAt' || key === 'lastUpdated' ? undefined : value)
    );
  const snapA0 = await snap(A);
  const snapB0 = await snap(B);
  assert(snapA0.includes('SNAP-OWNER') && snapA0.includes('NOT_MET'), 'DL17 setup: the snapshot holds a control entry and a control status', snapA0.slice(0, 120));

  __setTodayForTests('2030-01-01'); // tc-past ends today: not past end of life yet
  const sEnds = await stage();
  assert(sEnds.status === 200 && sEnds.body?.staged.length === 0 && sEnds.body.skipped === 0 && sEnds.body.asOf === '2030-01-01', 'DL18 on the end-of-life day itself no draft is staged', sEnds.body);
  __setTodayForTests('2030-01-02');
  const gPast = await get();
  assert(rowOf(gPast, 'tc-past')?.verdict === 'past_eol' && rowOf(gPast, 'tc-past')?.inventoryCount === 2 && rowOf(gPast, 'tc-past')?.unmanagedCount === 3, 'DL19 the day after, tc-past is past end of life with 2 inventoried and 3 unmanaged devices', rowOf(gPast, 'tc-past'));
  const s1 = await stage();
  const d1 = (s1.body?.staged ?? [])[0] as Json | undefined;
  assert(
    s1.status === 200 && s1.body?.staged.length === 1 && s1.body.skipped === 0 && d1?.lifecycleId === 'tc-past' && d1.status === 'PROPOSED' && d1.deviceCount === 5 && d1.endOfLife === '2030-01-01' && d1.tableVersion === 'test-fixture-1' &&
      JSON.stringify(d1.controlIds) === JSON.stringify(['CM.L2-3.4.1', 'SI.L1-3.14.1']) && d1.label === 'Testos Client 1.0' && /^5 devices run Testos Client 1\.0; vendor support ended on 2030-01-01/.test(d1.weakness) && d1.resolvedAt === null && d1.stagedBy === 'u_dl_owner',
    'DL20 stage -> one PROPOSED draft for the past row: device count 5 (inventory + unmanaged), end of life, the mapped controls, a label and a weakness text without device names',
    s1.body
  );
  assert(!JSON.stringify(s1.body).includes(ASSET_MARK), 'DL20b the draft names no asset');
  const s2 = await stage();
  assert(s2.status === 200 && s2.body?.staged.length === 0 && s2.body.skipped === 1, 'DL21 a second stage -> staged 0, skipped 1 (one draft per program and row)', s2.body);
  const gD = await get();
  assert(gD.body?.drafts.length === 1 && gD.body.drafts[0].id === d1?.id && gD.body.drafts[0].status === 'PROPOSED' && gD.body.drafts[0].weakness === d1.weakness, 'DL22 GET lists the draft with its label and weakness', gD.body?.drafts);

  const bStage = await stage(B);
  const dB = (bStage.body?.staged ?? [])[0] as Json | undefined;
  assert(bStage.status === 200 && bStage.body?.staged.length === 1 && dB?.deviceCount === 2 && dB.id !== d1?.id, "DL23 program B stages its own draft (2 devices: A's unmanaged count is not B's)", bStage.body);
  const cross = await resolve('accept', d1?.id as string, B);
  const crossD = await resolve('dismiss', dB?.id as string, A);
  assert(cross.status === 404 && cross.body?.code === 'draft_not_found' && crossD.status === 404, "DL24 a draft id of program A used in program B (and B's in A) -> 404", [cross.status, crossD.status]);
  const missing = await resolve('accept', 'no-such-draft', A);
  assert(missing.status === 404, 'DL24b an unknown draft id -> 404', missing.status);

  const acc = await resolve('accept', dB?.id as string, B);
  assert(acc.status === 200 && acc.body?.draft.status === 'ACCEPTED' && acc.body.draft.resolvedBy === 'u_dl_owner' && typeof acc.body.draft.resolvedAt === 'string' && acc.body.draft.weakness === dB?.weakness, 'DL25 accept -> 200, the draft ACCEPTED with who and when', acc.body);
  const accAgain = await resolve('accept', dB?.id as string, B);
  const disAfterAcc = await resolve('dismiss', dB?.id as string, B);
  assert(accAgain.status === 409 && accAgain.body?.code === 'draft_resolved' && disAfterAcc.status === 409 && disAfterAcc.body?.code === 'draft_resolved', 'DL26 accept or dismiss on a resolved draft -> 409 draft_resolved', [accAgain.body, disAfterAcc.body]);
  const dis = await resolve('dismiss', d1?.id as string, A);
  assert(dis.status === 200 && dis.body?.draft.status === 'DISMISSED' && dis.body.draft.resolvedAt !== null, 'DL27 dismiss -> 200, the draft DISMISSED', dis.body);
  const sAfterDis = await stage();
  const sAfterAcc = await stage(B);
  assert(sAfterDis.status === 200 && sAfterDis.body?.staged.length === 0 && sAfterDis.body.skipped === 1 && sAfterAcc.body?.staged.length === 0, 'DL28 after dismiss (and after accept) stage gives staged 0: a resolved draft is never recreated', [sAfterDis.body, sAfterAcc.body]);
  assert((await get()).body?.drafts[0].status === 'DISMISSED' && (await get(owner, B)).body?.drafts[0].status === 'ACCEPTED', 'DL28b both drafts stay in their program with their status');
  assert((await snap(A)) === snapA0 && (await snap(B)) === snapB0, 'DL29 the VM POA&M items, the control POA&M entries and the control statuses of both programs are identical before and after stage, accept and dismiss');

  const socStage = await stage(SOC);
  assert(socStage.status === 409 && socStage.body?.code === 'no_mapped_controls', 'DL30 a SOC 2 program has no controls an end-of-life item maps to -> 409 no_mapped_controls', socStage.body);

  console.log('--- A framework that permits no POA&M (CMMC Level 1): nothing is staged or accepted ---');
  const L1 = await newProgram('Lifecycle L1', 'CMMC_L1');
  assert(Boolean(L1), 'DL41 setup: a CMMC Level 1 program exists', L1);
  await put('tc-past', { count: 2, expectedUpdatedAt: null }, L1);
  const snapL1 = await snap(L1);
  __setLifecycleTableForTests({ ...FIXTURE, meta: { ...FIXTURE.meta, version: 'unverified-test', verified: false, verifiedBy: '', verifiedOn: '' } });
  const l1Unverified = await stage(L1);
  assert(l1Unverified.status === 409 && l1Unverified.body?.code === 'lifecycle_unverified', 'DL42 Level 1 with an unverified table: stage -> 409 lifecycle_unverified (checked before poam_not_permitted)', l1Unverified.body);
  __setLifecycleTableForTests(FIXTURE);
  const l1Past = await get(owner, L1);
  assert(rowOf(l1Past, 'tc-past')?.verdict === 'past_eol' && (rowOf(l1Past, 'tc-past')?.inventoryCount ?? 0) + (rowOf(l1Past, 'tc-past')?.unmanagedCount ?? 0) > 0, 'DL43 the Level 1 program has a past-end-of-life user device row', rowOf(l1Past, 'tc-past'));
  const l1Stage = await stage(L1);
  assert(l1Stage.status === 409 && l1Stage.body?.code === 'poam_not_permitted' && typeof l1Stage.body.error === 'string' && !('staged' in l1Stage.body), 'DL44 Level 1: stage -> 409 poam_not_permitted', l1Stage.body);
  const l1Get = await get(owner, L1);
  assert(l1Get.status === 200 && l1Get.body?.drafts.length === 0, 'DL45 nothing was staged: GET lists no drafts', l1Get.body?.drafts);
  assert((await snap(L1)) === snapL1, 'DL46 the VM POA&M items, control POA&M entries and control statuses of the Level 1 program are unchanged');
  const l1Seed = await __seedProposedDraftForTests({ tenantId: T, programId: L1 }, { lifecycleId: 'tc-past', endOfLife: '2030-01-01', deviceCount: 5, controlIds: ['SI.L1-3.14.1'] }, { actor: 'seed', userId: null });
  const l1Accept = await resolve('accept', l1Seed as string, L1);
  const l1AfterAccept = await get(owner, L1);
  assert(Boolean(l1Seed) && l1Accept.status === 409 && l1Accept.body?.code === 'poam_not_permitted' && l1AfterAccept.body?.drafts.length === 1 && l1AfterAccept.body.drafts[0].status === 'PROPOSED', 'DL47 Level 1: accept on an existing PROPOSED draft -> 409 poam_not_permitted and the draft stays PROPOSED', [l1Accept.body, l1AfterAccept.body?.drafts]);
  const l1Dismiss = await resolve('dismiss', l1Seed as string, L1);
  assert(l1Dismiss.status === 200 && l1Dismiss.body?.draft.status === 'DISMISSED', 'DL48 Level 1: dismiss stays allowed -> 200', l1Dismiss.body);
  assert((await snap(L1)) === snapL1, 'DL49 still unchanged after the dismiss');

  console.log('--- Observed data never overwrites recorded data ---');
  const osAfter = JSON.stringify(((await call('GET', `/tenants/${T}/assets`, owner, T)).body?.assets ?? []).map((a: Json) => [a.id, a.osProfile]).sort());
  assert(osAfter === osBefore && osAfter.includes('custom'), 'DL31 after GET and stage every asset still has the OS profile it was recorded with (the scanner-only asset is still "custom")');
  for (const f of ['server/deviceLifecycle.ts', 'server/routes/deviceLifecycle.ts']) {
    const src = fs.readFileSync(f, 'utf8');
    assert(!/UPDATE\s+enclave_assets/i.test(src) && !/INSERT\s+INTO\s+enclave_assets/i.test(src), `DL32 ${f} contains no UPDATE enclave_assets and no INSERT INTO enclave_assets`);
    assert(!/vm_poam_items|control_poam_entries|control_assessments|control_objectives/i.test(src), `DL32b ${f} never names the POA&M, assessment or objective tables`);
  }

  console.log('--- History: digests and lengths, never the note ---');
  const evs = await events();
  const setEv = evs.find((e) => e.action === 'unmanaged_set' && e.noteLength === NOTE_MARK.length);
  assert(Boolean(setEv) && setEv?.noteSha256 === sha(NOTE_MARK) && setEv.lifecycleId === 'tc-past' && setEv.oldCount === null && setEv.newCount === 3 && setEv.actor === 'u_dl_owner', 'DL33 an unmanaged_set event carries the note SHA-256 and length, the counts and the actor', setEv);
  const actions = evs.map((e) => e.action);
  assert(['unmanaged_set', 'unmanaged_cleared', 'draft_staged', 'draft_dismissed'].every((a) => actions.includes(a)) && !actions.includes('draft_accepted'), 'DL34 the history of program A holds the set, clear, stage and dismiss events (the accept was in B)', actions);
  const clearedEv = evs.find((e) => e.action === 'unmanaged_cleared');
  assert(clearedEv?.oldCount === 2 && clearedEv.newCount === null && clearedEv.noteSha256 === null, 'DL35 the cleared event records the old count and no note', clearedEv);
  const evText = JSON.stringify(evs);
  assert(!evText.includes(NOTE_MARK) && !evText.includes(ASSET_MARK) && !/weakness|note"/i.test(evText), 'DL36 no event carries the note, an asset name or a weakness text', evText.slice(0, 200));
  assert(evs[0].createdAt >= evs[evs.length - 1].createdAt && evs.length <= 100, 'DL37 events are newest first');
  const evB = await events(B);
  assert(evB.some((e) => e.action === 'draft_accepted') && !evB.some((e) => e.action === 'draft_dismissed'), "DL38 program B's history is its own", evB.map((e) => e.action));

  console.log('--- Program delete ---');
  const P3 = await newProgram('Lifecycle delete');
  await put('tc-past', { count: 1, expectedUpdatedAt: null }, P3);
  const del = await call('DELETE', `/tenants/${T}/programs/${P3}`, owner, T);
  assert(del.status === 204, 'DL39 a program holding only an unmanaged count can be deleted', del.status);

  console.log = origLog;
  console.error = origError;
  const marks = [NOTE_MARK, ASSET_MARK, 'host-dl-6'];
  assert(captured.length > 0 && !captured.some((l) => marks.some((m) => l.includes(m))), 'DL40 no console line written during the suite contains an asset name, a host name or a note', captured.filter((l) => marks.some((m) => l.includes(m))));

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
