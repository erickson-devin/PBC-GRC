import './testEnv';
import fs from 'fs';
import path from 'path';
import { server } from '../server/index';
import { getFrameworkControls } from '../src/data/frameworks/frameworkRegistry';
import { SSP_SIGNABLE_SECTION_IDS } from '../src/data/ssp/sspSections';
import { insertPoamItems, loadSnapshotFindings, updateVmPoamItem } from '../server/vm/findingsStore';
import { listSources, listRuns, recordReceivedRun, setSourceStaleSince, updateRun } from '../server/vm/store';
import { createVmToken, recordVmTokenPush, revokeVmToken } from '../server/vm/tokens';
import { latestSnapshotAt } from '../server/vm/snapshotWriter';
import { createDocument, approveDocument, listDocuments } from '../server/documents/registerStore';
import { getProgram, resolveVmTargetProgram } from '../server/programs';
import { ATTENTION_READERS, readProgramAttention } from '../server/programSummary';
import { summaryCounts } from '../src/data/documents/documentUiView';
import { CONNECTED_SCANNERS_RUN_LIMIT, latestRunBySource, sourceStatus } from '../src/data/telemetry/vmSourcesView';
import type { ProgramAttention } from '../src/types/programSummary';

/**
 * The program summary (issues #251, #252) over HTTP: GET /api/v1/program-summary (people, inventory and document inputs, sign-off counts and the POA&M target
 * summary, counts and dates only) and the SPRS goal of a CMMC Level 2 program (PUT /tenants/:tenantId/programs/:id { sprsGoal }, its range, its history in the
 * program inventory events, the roles and an archived program). Runs against the in-memory store; the SQL is checked structurally in tests/dbSchema.test.ts
 * and, against a live database, by `npm run db:verify-rls`. Boots the server on port 8080: run it alone.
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
  return { status: res.status, body: json, text, headers: res.headers };
}

async function apiTests() {
  await new Promise((r) => setTimeout(r, 500));
  process.env.PLATFORM_ADMIN_EMAILS = 'u_ps_owner@test.mil'; // a platform administrator may enable the frameworks of the tenant it creates
  const owner = person('u_ps_owner');
  const T = (await call('POST', '/tenants', owner, undefined, { name: 'Program Summary Org', primaryFramework: 'CMMC_L2', enabledFrameworks: ['CMMC_L1', 'CMMC_L2', 'NIST_800_53_REV5', 'SOC_2_TYPE_II'] })).body?.tenant?.id as string;
  const viewer = withRole('u_ps_viewer', T, 'VIEWER');
  const mkProgram = async (name: string, frameworkId: string, baseline?: string) => (await call('POST', `/tenants/${T}/programs`, owner, T, { name, frameworkId, ...(baseline ? { baseline } : {}) })).body?.program?.id as string;
  const P1 = await mkProgram('PS Program 1', 'CMMC_L2');
  const P2 = await mkProgram('PS Program 2', 'NIST_800_53_REV5', 'LOW');
  const P3 = await mkProgram('PS Program 3', 'SOC_2_TYPE_II');
  assert(Boolean(T) && Boolean(P1) && Boolean(P2) && Boolean(P3), 'setup: tenant T with P1 (CMMC_L2), P2 (NIST 800-53 LOW) and P3 (SOC 2)', [T, P1, P2, P3]);

  const summary = (program: string, token: string | null = owner) => call('GET', '/program-summary', token, T, undefined, program);
  const N = getFrameworkControls('CMMC_L2').length;
  const controls = getFrameworkControls('CMMC_L2');
  const c0 = controls[0].id;
  const c1 = controls[1].id;

  origLog('\n--- The summary of a fresh program ---');
  const s1 = await summary(P1);
  assert(
    s1.status === 200 && s1.body?.programId === P1 && typeof s1.body?.generatedAt === 'string' && s1.body?.people?.ownerLevelMembers === 1 && s1.body?.people?.primaryContactSet === false,
    'PS1 GET -> 200 with the program id, one owner-level member and no primary contact',
    s1.body?.people
  );
  assert(
    s1.body?.reviews?.total === SSP_SIGNABLE_SECTION_IDS.length && s1.body?.reviews?.reviewed === 0 &&
      JSON.stringify(s1.body?.poam) === JSON.stringify({ openCount: N, datedCount: 0, undatedCount: N, latestDate: null, latestSource: null, overdueCount: 0 }),
    'PS1 sign-offs 0 of the signable sections; every control is an open, undated POA&M entry',
    [s1.body?.reviews, s1.body?.poam]
  );
  assert(s1.body?.inventory?.supported === true && s1.body?.inventory?.tools.length === 0 && s1.body?.inventory?.handlesFci === null && s1.body?.inventory?.categories.length === 0, 'PS1b the register input: supported, no tools, FCI not answered, no categories', s1.body?.inventory);
  const docs1 = s1.body?.documents;
  assert(docs1?.supported === true && docs1?.approvedCount === 0 && docs1?.expected?.present === 0 && docs1?.expected?.total > 0 && typeof docs1?.recommendedTotal === 'number', 'PS1c the document input of a CMMC L2 program: nothing approved, expected documents listed and none present', docs1);
  assert((await summary(P3)).body?.documents === null && (await summary(P2)).body?.documents?.expected?.total > 0, 'PS1d a framework with no expected-document catalog (SOC 2) has documents null; NIST SP 800-53 has one');
  assert((s1.headers.get('cache-control') ?? '').includes('no-store'), 'PS1e Cache-Control: no-store');

  origLog('\n--- The POA&M target date ---');
  const patch = (control: string, body: Json) => call('PATCH', `/control-poam/${encodeURIComponent(control)}`, owner, T, body, P1);
  assert((await patch(c0, { expectedUpdatedAt: null, scheduledCompletion: '2027-03-31' })).status === 200 && (await patch(c1, { expectedUpdatedAt: null, scheduledCompletion: '2027-06-30' })).status === 200, 'two control entries get dates');
  const s2 = await summary(P1);
  assert(s2.body?.poam?.latestDate === '2027-06-30' && s2.body?.poam?.datedCount === 2 && s2.body?.poam?.latestSource === 'control' && s2.body?.poam?.openCount === N && s2.body?.poam?.undatedCount === N - 2, 'PS2 the latest date of the open entries (2027-06-30, from a control entry), 2 dated', s2.body?.poam);
  const draft = {
    findingId: 'fnd_ps_open',
    findingFirstSeenAt: '2026-01-01T00:00:00.000Z',
    controlId: 'RA.L2-3.11.3' as const,
    weakness: 'MARK weakness',
    mitigation: '' as const,
    owner: '' as const,
    scheduledCompletion: null,
    status: 'OPEN' as const,
    createdBy: 'system:vm-worker' as const,
  };
  await insertPoamItems(T, [draft, { ...draft, findingId: 'fnd_ps_done' }], null, P1);
  const items = (await loadSnapshotFindings(T, P1)).poam;
  const open = items.find((i) => i.findingId === 'fnd_ps_open')!;
  const done = items.find((i) => i.findingId === 'fnd_ps_done')!;
  const who = { actor: 'test', userId: null };
  await updateVmPoamItem({ tenantId: T, programId: P1 }, open.id, { scheduledCompletion: '2027-09-30' }, open.updatedAt, who);
  const doneEdit = await updateVmPoamItem({ tenantId: T, programId: P1 }, done.id, { scheduledCompletion: '2029-01-01', status: 'COMPLETED', mitigation: 'done' }, done.updatedAt, who);
  assert(Boolean(doneEdit?.changed), 'setup: a vulnerability item dated 2027-09-30 and a completed one dated 2029-01-01', doneEdit);
  const s3 = await summary(P1);
  assert(s3.body?.poam?.latestDate === '2027-09-30' && s3.body?.poam?.latestSource === 'vulnerability' && s3.body?.poam?.openCount === N + 1 && s3.body?.poam?.datedCount === 3, 'PS3 an open vulnerability item counts (its date wins, source vulnerability); a completed one does not', s3.body?.poam);
  assert((await summary(P2)).body?.poam?.openCount === getFrameworkControls('NIST_800_53_REV5', 'LOW').length, 'PS3b another program sees none of it (the NIST LOW catalog, all open)');
  // a CMMC control is Met only when its objectives are (the status guard), so the Met case runs in the NIST SP 800-53 program
  const nist = getFrameworkControls('NIST_800_53_REV5', 'LOW');
  const patch2 = (control: string, body: Json) => call('PATCH', `/control-poam/${encodeURIComponent(control)}`, owner, T, body, P2);
  assert((await patch2(nist[0].id, { expectedUpdatedAt: null, scheduledCompletion: '2027-03-31' })).status === 200 && (await patch2(nist[1].id, { expectedUpdatedAt: null, scheduledCompletion: '2027-06-30' })).status === 200, 'two NIST control entries get dates');
  assert((await summary(P2)).body?.poam?.latestDate === '2027-06-30', 'PS2 the latest date of the open entries in P2 is 2027-06-30');
  assert((await call('PUT', `/controls/${nist[1].id}`, owner, T, { status: 'MET', implementationNotes: 'MARK secret note' }, P2)).status === 200, 'the second NIST control is recorded as Met');
  const s2b = await summary(P2);
  assert(s2b.body?.poam?.latestDate === '2027-03-31' && s2b.body?.poam?.datedCount === 1 && s2b.body?.poam?.openCount === nist.length - 1, 'PS2 a Met control leaves the open entries: the latest date falls back to 2027-03-31', s2b.body?.poam);

  origLog('\n--- Roles, people and text ---');
  const sv = await summary(P1, viewer);
  assert(sv.status === 200 && !sv.text.includes('MARK'), 'PS4 a viewer can read the summary (200) and the body holds no note or weakness text', sv.status);
  assert((await call('POST', '/program-summary', owner, T, {}, P1)).status === 404, 'PS4b the route serves GET only');
  assert((await call('POST', `/tenants/${T}/members`, owner, T, { userId: 'u_ps_owner2', email: 'u_ps_owner2@test.mil', name: 'u_ps_owner2', role: 'TENANT_OWNER' })).status === 201 &&
    (await call('POST', `/tenants/${T}/members`, owner, T, { userId: 'u_ps_assessor', email: 'u_ps_assessor@test.mil', name: 'u_ps_assessor', role: 'ASSESSOR' })).status === 201, 'setup: a second owner and an assessor are added');
  assert((await summary(P1)).body?.people?.ownerLevelMembers === 2, 'PS4c the owner-level count follows the members (2 owners, the assessor is not counted)');
  const pc = await call('PATCH', `/tenants/${T}/members/u_ps_assessor`, owner, T, { primaryContact: true });
  assert(pc.status === 200 && (await summary(P1)).body?.people?.primaryContactSet === true, 'PS4d a primary contact makes primaryContactSet true', pc.body);

  origLog('\n--- The SPRS goal ---');
  const put = (program: string, body: Json, token: string | null = owner) => call('PUT', `/tenants/${T}/programs/${program}`, token, T, body);
  const g1 = await put(P1, { sprsGoal: 88 });
  assert(g1.status === 200 && g1.body?.program?.sprsGoal === 88, 'PS5 an owner sets the goal -> 200 with program.sprsGoal 88', g1.body?.program?.sprsGoal);
  assert((await call('GET', `/tenants/${T}/programs`, owner, T)).body?.programs?.find((p: Json) => p.id === P1)?.sprsGoal === 88, 'the program list carries it');
  const bad = [await put(P1, { sprsGoal: 111 }), await put(P1, { sprsGoal: -204 }), await put(P1, { sprsGoal: 1.5 }), await put(P1, { sprsGoal: '88' })];
  assert(bad.every((r) => r.status === 400 && r.body?.code === 'invalid_sprs_goal'), 'PS5 111, -204, 1.5 and "88" -> 400 invalid_sprs_goal', bad.map((r) => [r.status, r.body?.code]));
  const other = await put(P2, { sprsGoal: 88 });
  assert(other.status === 400 && other.body?.code === 'invalid_sprs_goal' && (await put(P2, { sprsGoal: null })).status === 200, 'PS5 a goal on a program that is not CMMC Level 2 -> 400 invalid_sprs_goal (null is accepted: no goal)', other.body);
  assert((await put(P1, { sprsGoal: -203 })).body?.program?.sprsGoal === -203 && (await put(P1, { sprsGoal: 110 })).body?.program?.sprsGoal === 110, 'PS5b both ends of the range are accepted');
  assert((await put(P1, { name: 'PS Program 1 renamed' })).body?.program?.sprsGoal === 110, 'PS5c a request without sprsGoal leaves it unchanged');
  assert((await put(P1, { sprsGoal: 70 }, viewer)).status === 403, 'PS5 a viewer cannot set it (403)');
  assert((await put(P1, { sprsGoal: 88 })).status === 200 && (await put(P1, { sprsGoal: 88 })).status === 200, 'setting the same value again is accepted');
  const cleared = await put(P1, { sprsGoal: null });
  assert(cleared.status === 200 && cleared.body?.program?.sprsGoal === null, 'PS5 null clears it (the default shows)', cleared.body?.program?.sprsGoal);
  const events = ((await call('GET', '/program-inventory/events?limit=200', owner, T, undefined, P1)).body?.events ?? []) as Json[];
  const goalEvents = events.filter((e) => e.action === 'sprs_goal_changed');
  assert(
    goalEvents.some((e) => e.detail?.old === null && e.detail?.new === 88) && goalEvents.some((e) => e.detail?.old === 88 && e.detail?.new === null),
    'PS5 the history (program inventory events) records sprs_goal_changed with the old and the new value',
    goalEvents.map((e) => e.detail)
  );
  assert(goalEvents.length === 5 && goalEvents.every((e) => Object.keys(e.detail).sort().join() === 'new,old'), 'only real changes are recorded (5 changes), each holding only the two numbers', goalEvents.length);

  origLog('\n--- The attention block (#366) ---');
  const attentionOf = async (program: string, token: string | null = owner) => (await summary(program, token)).body?.attention as Json | undefined;
  const today = new Date().toISOString().slice(0, 10);
  const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const docCounts = async () => {
    const c = summaryCounts(await listDocuments(T), today);
    return { drafts: c.drafts, reviewOverdue: c.overdue };
  };
  const a0 = await attentionOf(P1);
  assert(
    JSON.stringify(a0?.scanners) === JSON.stringify({ total: 0, stale: 0, failed: 0 }) &&
      JSON.stringify(a0?.tokenPushes) === JSON.stringify({ available: true, refused: 0 }) &&
      JSON.stringify(a0?.myResponsibilities) === JSON.stringify({ dueThisWeek: 0, overdue: 0 }) &&
      a0?.snapshot?.lastAt === null &&
      JSON.stringify(a0?.documents) === JSON.stringify(await docCounts()),
    'PS8a P1 as owner before any seeding -> no scanners, no refused pushes, nothing due, no snapshot, the documents from the register',
    a0
  );

  // documents: two drafts, then the second one approved with a review date in the past
  const docA = await createDocument(T, { kind: 'POLICY', title: 'MARK-DOC-1', origin: 'MANUAL' }, who);
  const docB = await createDocument(T, { kind: 'POLICY', title: 'MARK-DOC-2', origin: 'MANUAL' }, who);
  await approveDocument(T, docB.id, { version: '1', approvalDate: '2025-01-01', reviewBy: '2025-06-01', confirmReviewed: true }, docB.updatedAt, who);
  const expectedDocs = await docCounts();
  const a1 = await attentionOf(P1);
  assert(
    Boolean(docA.id) && JSON.stringify(a1?.documents) === JSON.stringify(expectedDocs) && expectedDocs.drafts >= 1 && expectedDocs.reviewOverdue >= 1 && JSON.stringify((await attentionOf(P2))?.documents) === JSON.stringify(expectedDocs),
    'PS8b a draft and an approved document past its review date -> the counts follow the register, and another program of the organization sees the same',
    [a1?.documents, expectedDocs]
  );

  // scanners: one ok, one marked stale, one whose newest run failed
  const run = async (n: number, label: string) =>
    (await recordReceivedRun(T, { id: crypto.randomUUID(), kind: 'WAZUH', label, collectedAt: null, exporterName: 'x', exporterVersion: '1', hostCount: 0, findingCount: 0, rawPath: 'MARK-PATH', rawSha256: String(n).repeat(64), rawBytes: 1 }));
  await run(1, 'MARK-SRC-A');
  const rb = await run(2, 'MARK-SRC-B');
  const rc = await run(3, 'MARK-SRC-C');
  assert(await setSourceStaleSince(T, rb.source.id, new Date().toISOString(), null), 'setup: source B is marked stale');
  await updateRun(T, rc.run.id, { status: 'FAILED', error: 'MARK-ERR' });
  const latestRuns = latestRunBySource(await listRuns(T, { limit: CONNECTED_SCANNERS_RUN_LIMIT }));
  const states = (await listSources(T)).map((s) => sourceStatus(s, latestRuns.get(s.id) ?? null, Date.now(), s.expectedIntervalMinutes).state);
  const a2 = await attentionOf(P1);
  assert(
    JSON.stringify(a2?.scanners) === JSON.stringify({ total: 3, stale: 1, failed: 1 }) && states.filter((s) => s === 'stale').length === 1 && states.filter((s) => s === 'failed').length === 1,
    'PS8c three sources (one ok, one stale, one failed) -> { total: 3, stale: 1, failed: 1 }, the same as sourceStatus over the stores',
    [a2?.scanners, states]
  );

  // service tokens: only an active token whose last push was refused counts
  const mkToken = async (n: number) => (await createVmToken(T, { name: `MARK-TOK-${n}`, scopes: ['vm:ingest'], createdBy: 'ps seed', createdByUserId: null })).record.id;
  const [t1, t2, t3] = [await mkToken(1), await mkToken(2), await mkToken(3)];
  await recordVmTokenPush(T, t1, 'validation');
  await recordVmTokenPush(T, t2, null);
  await recordVmTokenPush(T, t3, 'too_large');
  await revokeVmToken(T, t3);
  const assessor = withRole('u_ps_assessor', T, 'ASSESSOR');
  const aOwner = await attentionOf(P1);
  const aViewer = await attentionOf(P1, viewer);
  const aAssessor = await attentionOf(P1, assessor);
  assert(JSON.stringify(aOwner?.tokenPushes) === JSON.stringify({ available: true, refused: 1 }), 'PS8d three tokens (refused, accepted, refused then revoked) -> an owner sees { available: true, refused: 1 }', aOwner?.tokenPushes);
  const shared = (a: Json | undefined) => JSON.stringify({ documents: a?.documents, scanners: a?.scanners, snapshot: a?.snapshot });
  assert(
    JSON.stringify(aViewer?.tokenPushes) === JSON.stringify({ available: false, reason: 'role' }) && JSON.stringify(aAssessor?.tokenPushes) === JSON.stringify({ available: false, reason: 'role' }) && shared(aViewer) === shared(aOwner) && shared(aAssessor) === shared(aOwner),
    'PS8d a viewer and an assessor get { available: false, reason: "role" } and the same organization-wide sections as the owner',
    [aViewer?.tokenPushes, aAssessor?.tokenPushes]
  );

  // the evidence snapshot
  const snap = await call('POST', `/tenants/${T}/vm/snapshot`, owner, T);
  const latestAt = await latestSnapshotAt(T);
  const targetId = (await resolveVmTargetProgram(T))?.program.id;
  const a3 = await attentionOf(P1);
  const a3b = await attentionOf(P2);
  assert(snap.status === 201 && latestAt !== null && a3?.snapshot?.lastAt === latestAt && a3b?.snapshot?.lastAt === latestAt, 'PS8e a manual snapshot -> 201 and both programs report its time', [snap.status, a3?.snapshot, a3b?.snapshot]);
  assert(a3?.snapshot?.inThisProgram === (targetId === P1) && a3b?.snapshot?.inThisProgram === (targetId === P2), 'PS8e inThisProgram is true only for the organization\'s VM target program', [targetId, a3?.snapshot, a3b?.snapshot]);

  // responsibilities: one due in two days and one due yesterday, both assigned to the owner in P1
  const assign = (control: string, dueOn: string) => ({ targetKind: 'control', targetId: control, duty: 'owner', assignee: { kind: 'user', id: 'u_ps_owner' }, expectedAssignee: null, dueOn });
  const put2 = await call('PUT', '/assignments', owner, T, { items: [assign(controls[2].id, inDays(2)), assign(controls[3].id, inDays(-1))] }, P1);
  assert(put2.status === 200, 'setup: two control assignments with due dates are set', put2.body);
  assert(
    JSON.stringify((await attentionOf(P1))?.myResponsibilities) === JSON.stringify({ dueThisWeek: 1, overdue: 1 }) &&
      JSON.stringify((await attentionOf(P1, viewer))?.myResponsibilities) === JSON.stringify({ dueThisWeek: 0, overdue: 0 }) &&
      JSON.stringify((await attentionOf(P2))?.myResponsibilities) === JSON.stringify({ dueThisWeek: 0, overdue: 0 }),
    'PS8f the owner has 1 due this week and 1 overdue in P1; a viewer has none; the owner has none in P2'
  );

  // one section fails: it is null, the others answer, and the log holds the section and the error class or code only
  const p1 = (await getProgram(T, P1))!;
  const ctx = { program: p1, scope: { tenantId: T, programId: P1 }, now: new Date(), today, userId: 'u_ps_owner', role: 'TENANT_OWNER' as const };
  const full = await attentionOf(P1);
  const before = captured.length;
  const noScanners = await readProgramAttention(ctx, { ...ATTENTION_READERS, scanners: async () => { throw new Error('MARK-CUI-SECRET'); } });
  const same = (a: Json | ProgramAttention | undefined, b: Json | ProgramAttention | undefined, keys: string[]) => keys.every((k) => JSON.stringify((a as Json)?.[k]) === JSON.stringify((b as Json)?.[k]));
  assert(noScanners.scanners === null && same(noScanners, full, ['documents', 'tokenPushes', 'snapshot', 'myResponsibilities']), 'PS8g a failing scanners reader -> scanners null, the other sections as the HTTP response', noScanners);
  const noTokens = await readProgramAttention(ctx, { ...ATTENTION_READERS, tokenPushes: async () => { throw Object.assign(new Error('MARK-CUI-SECRET'), { code: '42P01' }); } });
  assert(JSON.stringify(noTokens.tokenPushes) === JSON.stringify({ available: false, reason: 'error' }) && same(noTokens, full, ['documents', 'scanners', 'snapshot', 'myResponsibilities']), 'PS8g a failing token reader -> { available: false, reason: "error" }, the other sections as the HTTP response', noTokens);
  const lines = captured.slice(before).filter((l) => l.startsWith('[Program Summary] attention'));
  assert(lines.some((l) => l.includes('attention scanners') && l.endsWith('Error')) && lines.some((l) => l.includes('attention tokenPushes') && l.endsWith('code 42P01')), 'PS8g the log names the section and the error class (Error) or code (42P01)', lines);
  assert(lines.every((l) => l.includes(T) && l.includes(P1)) && !captured.slice(before).some((l) => l.includes('MARK-CUI-SECRET')), 'PS8g the log names the tenant and program ids and never the error message');
  const viewerRead = await summary(P1, viewer);
  assert(!(await summary(P1)).text.includes('MARK') && !viewerRead.text.includes('MARK'), 'PS8h after all the seeding, no response body holds a title, label, path or error text (MARK)');

  origLog('\n--- An archived program ---');
  assert((await call('POST', `/tenants/${T}/programs/${P1}/archive`, owner, T)).status === 200, 'P1 is archived');
  const arch = await summary(P1);
  const archPut = await put(P1, { sprsGoal: 70 });
  assert(arch.status === 200 && archPut.status === 409 && archPut.body?.code === 'program_archived', 'PS6 an archived program: the summary is 200, setting the goal -> 409 program_archived', [arch.status, archPut.status, archPut.body?.code]);

  origLog('\n--- Source and logs ---');
  const read = (...p: string[]) => fs.readFileSync(path.join(process.cwd(), ...p), 'utf8').replace(/\r\n/g, '\n');
  const api = read('server', 'routes', 'api.ts');
  assert(/router\.use\('\/program-summary', authMiddleware, programContext, programSummaryRouter\)/.test(api), 'PS-S1 the route is mounted behind authMiddleware and programContext, with no write guard (every role reads)');
  assert(!read('server', 'routes', 'programSummary.ts').includes('requireWriteRole') && !/console\.\w+\([^)]*(notes|weakness|name)/.test(read('server', 'routes', 'programSummary.ts')), 'PS-S2 the route logs no text');
  const summarySrc = read('server', 'programSummary.ts');
  assert(!summarySrc.includes('console.log') && summarySrc.includes('logDetail(err, { codeOnly: true })') && read('server', 'routes', 'programSummary.ts').includes('logDetail(err, { codeOnly: true })'), 'PS-S3 the summary and its route log the error code or class only, and never with console.log');
  assert(captured.length > 0 && !captured.some((l) => l.includes('MARK')), 'PS7 no line the server logged contains a note or a weakness (MARK)', captured.filter((l) => l.includes('MARK')));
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
