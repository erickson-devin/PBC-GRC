import './testEnv';
import { createHash } from 'node:crypto';
import { server } from '../server/index';
import { getSuggestion, listImports, setReviewState, __resetResponsibilityImportsForTests } from '../server/responsibilityImport/store';
import { acceptSuggestion } from '../server/responsibilityImport/accept';
import type { ResponsibilitySuggestion } from '../src/types/responsibilityImport';
import { getControlObjectives } from '../src/data/cmmcGuide/objectives';
import { nist171r3ObjectiveTemplate } from '../src/data/frameworks/nist171r3/objectives';
import { MAX_CRM_CSV_BYTES, MAX_CRM_ROWS } from '../src/types/responsibilityImport';

/**
 * Provider responsibility matrix import over HTTP (#334): POST /api/v1/responsibility-imports, GET (list and one import), POST .../suggestions/:sid/accept and
 * .../reject, DELETE. Covers the roles (every role reads, only owner / admin write), the program scope and the archive rule, the limits and the fixed reason
 * codes, one suggestion per objective (Own rows and unknown rows skipped, never quoted), that accepting sets a label only (the status and the control never move),
 * the conflict rule (no overwrite without replace), a provider removed later, delete keeping the accepted labels, and that no console line carries a cell or a
 * vendor name. Runs against the in-memory store. Boots the server on port 8080: run it alone.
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

const R3 = 'NIST_800_171_R3';
const CELL_MARK = 'CELL-MARK-334';
const VENDOR_MARK = 'VENDOR-MARK-334';
const enc = encodeURIComponent;
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const objectivesOf = (control: string, fw = 'CMMC_L2'): string[] => getControlObjectives(control, undefined, undefined, undefined, fw).map((o) => o.id);

// AC.L2-3.1.1 and AC.L2-3.1.2 are Level 1 practices: stored as AC.L1-3.1.1 and AC.L1-3.1.2 (the Level 2 catalog's ids include the Level 1 ids)
const C1 = 'AC.L1-3.1.1';
const C2 = 'AC.L1-3.1.2';
const C3 = 'AC.L2-3.1.3'; // not a Level 1 practice: stored under its Level 2 id
const C5 = 'AC.L2-3.1.5';

const CSV = [
  'Requirement,Description,Responsibility,Objective',
  `AC.L2-3.1.1,"${CELL_MARK}, with a comma and ""quotes""",Inherited,`,
  `AC.L2-3.1.2,"${CELL_MARK}",Shared,a`,
  `AC.L2-3.1.3,${CELL_MARK},Customer,`,
  `ZZ-9.9.9,${CELL_MARK},Shared,`,
].join('\r\n');

async function run() {
  await new Promise((r) => setTimeout(r, 500));
  __resetResponsibilityImportsForTests();
  process.env.PLATFORM_ADMIN_EMAILS = 'u_ri_owner@test.mil'; // only a platform administrator chooses the frameworks of a tenant
  const owner = person('u_ri_owner');
  const rival = person('u_ri_rival');
  const viewer = person('u_ri_viewer');
  const assessor = person('u_ri_assessor');

  // every console line written while the suite runs is kept, to prove none carries a cell or a vendor name
  const captured: string[] = [];
  const origLog = console.log;
  const origError = console.error;
  const capture = (orig: (...a: unknown[]) => void) => (...args: unknown[]) => {
    captured.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
    orig(...args);
  };
  console.log = capture(origLog);
  console.error = capture(origError);

  console.log('--- Setup: a tenant with CMMC L1 / L2, SOC 2 and Rev. 3 programs, a viewer, an assessor and vendors; a rival tenant ---');
  const mk = async (token: string, name: string, frameworks: string[]) =>
    (await call('POST', '/tenants', token, undefined, { name, primaryFramework: frameworks[0], enabledFrameworks: frameworks })).body?.tenant?.id as string;
  const T = await mk(owner, 'Responsibility Import T', ['CMMC_L2', 'CMMC_L1', 'SOC_2_TYPE_II', R3]);
  const RT = await mk(rival, 'Responsibility Import Rival', ['CMMC_L1']);
  await call('POST', `/tenants/${T}/members`, owner, T, { userId: 'u_ri_viewer', email: 'u_ri_viewer@test.mil', role: 'VIEWER' });
  await call('POST', `/tenants/${T}/members`, owner, T, { userId: 'u_ri_assessor', email: 'u_ri_assessor@test.mil', role: 'ASSESSOR' });
  const newProgram = async (name: string, frameworkId = 'CMMC_L2', tenant = T, who = owner) => (await call('POST', `/tenants/${tenant}/programs`, who, tenant, { name, frameworkId })).body?.program?.id as string;
  const A = await newProgram('Import A');
  const B = await newProgram('Import B');
  const ARCH = await newProgram('Import archived');
  const SOC = await newProgram('Import SOC 2', 'SOC_2_TYPE_II');
  const R3P = await newProgram('Import Rev 3', R3);
  const L1P = await newProgram('Import Level 1', 'CMMC_L1');
  const P3 = await newProgram('Import delete me');
  const RP = await newProgram('Rival program', 'CMMC_L1', RT, rival);
  assert([T, RT, A, B, ARCH, SOC, R3P, L1P, P3, RP].every(Boolean), 'setup: tenants and programs exist', { T, RT, A, B, ARCH, SOC, R3P, L1P, P3, RP });
  await call('POST', `/tenants/${T}/programs/${ARCH}/archive`, owner, T);

  const mkVendor = async (tenant: string, who: string, name: string) => (await call('POST', `/tenants/${tenant}/inventory/vendors`, who, tenant, { name })).body?.vendor?.id as string;
  const V1 = await mkVendor(T, owner, `Acme Cloud ${VENDOR_MARK}`);
  const V2 = await mkVendor(T, owner, 'Second Cloud');
  const V3 = await mkVendor(T, owner, 'Third Cloud');
  const VR = await mkVendor(RT, rival, 'Rival Cloud');
  assert([V1, V2, V3, VR].every(Boolean), 'a vendor in each tenant', { V1, V2, V3, VR });

  const post = (csv: unknown, vendor: unknown, program = A, who = owner, tenant = T) => call('POST', '/responsibility-imports', who, tenant, { csv, providerVendorId: vendor }, program);
  const listImportsHttp = (program = A, who = owner, tenant = T) => call('GET', '/responsibility-imports', who, tenant, undefined, program);
  const getImport = (id: string, program = A, who = owner, tenant = T) => call('GET', `/responsibility-imports/${enc(id)}`, who, tenant, undefined, program);
  const accept = (id: string, sid: string, body: unknown = {}, program = A, who = owner, tenant = T) => call('POST', `/responsibility-imports/${enc(id)}/suggestions/${enc(sid)}/accept`, who, tenant, body, program);
  const reject = (id: string, sid: string, program = A, who = owner, tenant = T) => call('POST', `/responsibility-imports/${enc(id)}/suggestions/${enc(sid)}/reject`, who, tenant, {}, program);
  const del = (id: string, program = A, who = owner, tenant = T) => call('DELETE', `/responsibility-imports/${enc(id)}`, who, tenant, undefined, program);
  const objectives = async (program = A) => (await call('GET', '/objectives', owner, T, undefined, program)).body?.objectives as Json[];
  const objective = async (id: string, program = A) => (await objectives(program)).find((o) => o.objectiveId === id);
  const putObjective = (id: string, controlId: string, body: Json, program = A) => call('PUT', `/objectives/${enc(id)}`, owner, T, { controlId, ...body }, program);
  const history = async (id: string, program = A) => ((await call('GET', `/objectives/${enc(id)}/history`, owner, T, undefined, program)).body?.events ?? []) as Json[];
  const controls = async (program = A): Promise<Record<string, Json>> => Object.fromEntries((((await call('GET', '/controls', owner, T, undefined, program)).body?.controls ?? []) as Json[]).map((c) => [c.id, c]));
  const suggestionFor = (suggestions: Json[], objectiveId: string) => suggestions.find((s) => s.objectiveId === objectiveId) as Json;

  console.log('\n--- RA1: POST stages one suggestion per objective ---');
  const N1 = objectivesOf(C1).length;
  const up = await post(CSV, V1);
  const imp = up.body?.import as Json;
  const sug = (up.body?.suggestions ?? []) as Json[];
  assert(up.status === 201 && Boolean(imp?.id), 'RA1a: a CSV with a provider -> 201 and an import', up.body);
  assert(imp?.stagedCount === N1 + 1 && sug.length === N1 + 1 && imp?.rowCount === 4 && imp?.skippedCount === 2, 'RA1b: the counts are the computed expansion (every objective of 3.1.1, one for 3.1.2[a]), 4 rows read, 2 skipped', [imp, sug.length, N1]);
  assert(sug.every((s) => s.reviewState === 'PENDING' && s.providerVendorId === V1 && s.reviewedBy === null && s.importId === imp.id && ['SHARED', 'INHERITED'].includes(s.responsibility)), 'RA1c: every suggestion is PENDING with the provider chosen at upload and a label that is never Own');
  assert(suggestionFor(sug, `${C1}[a]`)?.responsibility === 'INHERITED' && suggestionFor(sug, `${C2}[a]`)?.responsibility === 'SHARED' && !sug.some((s) => s.controlId === C3), 'RA1d: the labels follow the rows, and the Own row (3.1.3) stages nothing');
  const skipped = (up.body?.skipped ?? []) as Json[];
  assert(skipped.length === 2 && skipped.some((s) => s.line === 4 && s.reason === 'own_ignored') && skipped.some((s) => s.line === 5 && s.reason === 'unknown_control'), 'RA1e: the skipped rows carry a line and a fixed reason', skipped);
  const wire = JSON.stringify(up.body);
  assert(!wire.includes(CELL_MARK) && !wire.includes('Acme') && imp.csvSha256 === sha(CSV) && imp.csvBytes === Buffer.byteLength(CSV) && imp.providerVendorId === V1 && imp.frameworkId === 'CMMC_L2', 'RA1f: the response holds no cell and no vendor name; the digest and length of the file, the provider id and the framework are recorded', imp);
  assert(!/csv"|fileName|filename|\bname\b/i.test(Object.keys(imp).join(' ')), 'RA1g: the import has no field for the text or a name of the file', Object.keys(imp));
  const up2 = await post(CSV, V1);
  assert(up2.status === 201 && up2.body?.import?.id !== imp.id && up2.body?.import?.csvSha256 === imp.csvSha256, 'RA1h: the same file again is a second import (nothing is overwritten or refused)');

  console.log('\n--- RA2: reading, every role ---');
  const gl = await listImportsHttp();
  assert(gl.status === 200 && gl.body?.imports?.length === 2 && gl.body.imports[0].id === up2.body?.import?.id && gl.body.imports[1].id === imp.id, 'RA2a: GET lists the program\'s imports, newest first', gl.body?.imports?.map((i: Json) => i.id));
  const g1 = await getImport(imp.id);
  const view = (g1.body?.suggestions ?? []) as Json[];
  assert(g1.status === 200 && g1.body?.import?.id === imp.id && view.length === N1 + 1 && view.every((s) => s.current === null && s.conflict === false), 'RA2b: GET one import lists its suggestions with current null and no conflict while the objectives have no row', view[0]);
  for (const [name, who] of [['viewer', viewer], ['assessor', assessor]] as const) {
    const l = await listImportsHttp(A, who);
    const g = await getImport(imp.id, A, who);
    assert(l.status === 200 && g.status === 200 && g.body?.suggestions?.length === N1 + 1, `RA2c: a ${name} may read the list and one import`, [l.status, g.status]);
  }

  console.log('\n--- RA3: roles ---');
  for (const [name, who] of [['viewer', viewer], ['assessor', assessor]] as const) {
    const p = await post(CSV, V1, A, who);
    const a = await accept(imp.id, sug[0].id, {}, A, who);
    const r = await reject(imp.id, sug[0].id, A, who);
    const d = await del(imp.id, A, who);
    assert(p.status === 403 && a.status === 403 && r.status === 403 && d.status === 403, `RA3: a ${name} cannot import, accept, reject or delete`, [p.status, a.status, r.status, d.status]);
  }
  const noAuth = await call('GET', '/responsibility-imports', null, T, undefined, A);
  assert(noAuth.status === 401, 'RA3: no credentials -> 401', noAuth.status);

  console.log('\n--- RA4: refusals and limits ---');
  const arch = await post(CSV, V1, ARCH);
  assert(arch.status === 409 && arch.body?.code === 'program_archived', 'RA4a: an archived program refuses an import (409 program_archived)', arch.body);
  const big = await post('x'.repeat(MAX_CRM_CSV_BYTES + 1), V1);
  assert(big.status === 413 && big.body?.code === 'csv_too_large', 'RA4b: a file over 1 MiB -> 413 csv_too_large', [big.status, big.body]);
  const exact = await post('control_id,responsibility\r\n' + ' '.repeat(MAX_CRM_CSV_BYTES - 27), V1);
  assert(exact.status === 201 && exact.body?.import?.rowCount === 0 && exact.body?.suggestions?.length === 0, 'RA4c: a file of exactly 1 MiB is read (a file with no rows stages nothing)', [exact.status, exact.body?.code]);
  const noVendor = await post(CSV, 'no-such-vendor');
  assert(noVendor.status === 404 && noVendor.body?.code === 'vendor_not_found', 'RA4d: an unknown vendor -> 404 vendor_not_found', noVendor.body);
  const foreignVendor = await post(CSV, VR);
  assert(foreignVendor.status === 404 && foreignVendor.body?.code === 'vendor_not_found', "RA4e: another tenant's vendor -> 404 vendor_not_found", foreignVendor.body);
  const soc = await post(CSV, V1, SOC);
  assert(soc.status === 400 && soc.body?.code === 'framework_not_supported', 'RA4f: a SOC 2 program -> 400 framework_not_supported', soc.body);
  const noResp = await post('control_id,notes\r\nAC.L2-3.1.1,x', V1);
  const noHeader = await post('\r\n\r\n', V1);
  const withNul = await post('control_id,responsibility\r\nAC.L2-3.1.1,Shared\u0000', V1);
  const tooMany = await post('control_id,responsibility\r\n' + Array.from({ length: MAX_CRM_ROWS + 1 }, () => 'AC.L2-3.1.1,Own').join('\r\n'), V1);
  assert([noResp, noHeader, withNul, tooMany].every((r) => r.status === 400 && r.body?.code === 'csv_invalid'), 'RA4g: no responsibility column, no header, a NUL byte and too many rows -> 400 csv_invalid', [noResp.status, noHeader.status, withNul.status, tooMany.status]);
  const badBody = [await post(undefined, V1), await post(CSV, undefined), await post(CSV, ''), await post(42, V1), await post(CSV, 'v'.repeat(65))];
  assert(badBody.every((r) => r.status === 400 && r.body?.code === 'invalid_request'), 'RA4h: a body without a text or a provider -> 400 invalid_request', badBody.map((r) => r.status));
  const refusalText = JSON.stringify([arch.body, big.body, noVendor.body, soc.body, noResp.body, withNul.body]);
  assert(!refusalText.includes(CELL_MARK) && !refusalText.includes('AC.L2-3.1.1'), 'RA4i: a refusal never repeats the request text');
  const rowsAfter = await listImportsHttp();
  assert(rowsAfter.body?.imports?.length === 3, 'RA4j: only the accepted files left an import (the refused ones left nothing)', rowsAfter.body?.imports?.length);

  console.log('\n--- RA5: program scope ---');
  const bList = await listImportsHttp(B);
  const bGet = await getImport(imp.id, B);
  const bAccept = await accept(imp.id, sug[0].id, {}, B);
  const bReject = await reject(imp.id, sug[0].id, B);
  const bDel = await del(imp.id, B);
  assert(bList.status === 200 && bList.body?.imports?.length === 0 && bGet.status === 404 && bAccept.status === 404 && bReject.status === 404 && bDel.status === 404, "RA5a: program B sees none of program A's imports and cannot decide or delete them (404)", [bList.status, bGet.status, bAccept.status, bReject.status, bDel.status]);
  const rivalGet = await getImport(imp.id, RP, rival, RT);
  assert(rivalGet.status === 404, "RA5b: another tenant cannot read this tenant's import (404)", rivalGet.status);
  const rivalPost = await call('POST', '/responsibility-imports', rival, RT, { csv: CSV, providerVendorId: V1 }, RP);
  assert(rivalPost.status === 404 && rivalPost.body?.code === 'vendor_not_found', "RA5c: another tenant cannot name this tenant's vendor (404)", rivalPost.body);
  assert((await getImport(imp.id)).status === 200 && (await getImport(imp.id, ARCH)).status === 404, 'RA5d: the import is still there, and an archived program of the same tenant has none');

  console.log('\n--- RA6: accepting sets a label and nothing else ---');
  const OBJ_MET = `${C1}[a]`;
  const OBJ_NEW = `${C1}[b]`;
  const setMet = await putObjective(OBJ_MET, C1, { status: 'MET' });
  // a control with no saved row is answered with a default whose lastUpdated is the time of the read: compare what a write would change
  const stable = (c: Json) => [c?.status, c?.implementationNotes, c?.updatedBy, c?.updatedAt];
  const controlsBefore = await controls();
  const objectivesBefore = JSON.stringify((await objectives()).filter((o) => o.objectiveId !== OBJ_MET).map((o) => [o.objectiveId, o.status, o.narrative]));
  const histBefore = (await history(OBJ_MET)).length;
  const a1 = await accept(imp.id, suggestionFor(sug, OBJ_MET).id);
  assert(setMet.status === 200 && a1.status === 200 && a1.body?.suggestion?.reviewState === 'ACCEPTED' && a1.body.suggestion.reviewedBy === 'u_ri_owner' && typeof a1.body.suggestion.reviewedAt === 'string', 'RA6a: accept -> 200 and the suggestion is ACCEPTED with who and when', [setMet.status, a1.status, a1.body]);
  const afterMet = await objective(OBJ_MET);
  assert(afterMet?.responsibility === 'INHERITED' && afterMet?.providerVendorId === V1 && afterMet?.status === 'MET', 'RA6b: the objective carries INHERITED with V1 and its status is still MET', afterMet);
  const a2 = await accept(imp.id, suggestionFor(sug, OBJ_NEW).id);
  const afterNew = await objective(OBJ_NEW);
  assert(a2.status === 200 && afterNew?.responsibility === 'INHERITED' && afterNew?.providerVendorId === V1 && afterNew?.status === 'NOT_STARTED' && afterNew?.narrative === '', 'RA6c: an objective with no row gets the label and starts NOT_STARTED with no narrative', afterNew);
  const controlsAfter = await controls();
  assert(JSON.stringify(stable(controlsAfter[C1])) === JSON.stringify(stable(controlsBefore[C1])) && JSON.stringify(Object.keys(controlsAfter)) === JSON.stringify(Object.keys(controlsBefore)), 'RA6d: the control the objective belongs to did not move (no status, notes or score change)', [controlsBefore[C1], controlsAfter[C1]]);
  const objectivesAfter = JSON.stringify((await objectives()).filter((o) => o.objectiveId !== OBJ_MET && o.objectiveId !== OBJ_NEW).map((o) => [o.objectiveId, o.status, o.narrative]));
  assert(objectivesAfter === objectivesBefore, 'RA6e: no other objective changed');
  const h = await history(OBJ_MET);
  assert(h.length === histBefore + 1 && h[0].source === 'human' && h[0].actor === 'u_ri_owner' && h[0].newResponsibility === 'INHERITED' && h[0].oldResponsibility === 'OWN' && h[0].oldStatus === 'MET' && h[0].newStatus === 'MET', 'RA6f: the history records one event as a person (source human), the label and an unchanged status', h[0]);
  const histText = JSON.stringify(h);
  assert(!histText.includes('Acme') && !histText.includes(VENDOR_MARK), 'RA6g: the history holds no vendor name');
  const g2 = await getImport(imp.id);
  const view2 = (g2.body?.suggestions ?? []) as Json[];
  const accepted = suggestionFor(view2, OBJ_MET);
  assert(accepted.reviewState === 'ACCEPTED' && accepted.current?.responsibility === 'INHERITED' && accepted.current?.providerVendorId === V1 && accepted.conflict === false, 'RA6h: GET shows the accepted suggestion with the label now set (no conflict with itself)', accepted);
  const secondImport = await getImport(up2.body?.import?.id);
  const sameObjective = suggestionFor(secondImport.body?.suggestions ?? [], OBJ_MET);
  assert(sameObjective.reviewState === 'PENDING' && sameObjective.conflict === false && sameObjective.current?.responsibility === 'INHERITED', 'RA6i: the same suggestion in the second import is PENDING, and an equal label is not a conflict', sameObjective);
  const again = await accept(up2.body?.import?.id, sameObjective.id);
  assert(again.status === 200 && (await history(OBJ_MET)).length === histBefore + 1, 'RA6j: accepting an equal label writes nothing new (no history event)');

  console.log('\n--- RA7: a decision is made once ---');
  const a3 = await accept(imp.id, suggestionFor(sug, OBJ_MET).id);
  const r3 = await reject(imp.id, suggestionFor(sug, OBJ_MET).id);
  assert(a3.status === 409 && a3.body?.code === 'suggestion_already_decided' && r3.status === 409 && r3.body?.code === 'suggestion_already_decided', 'RA7a: a second accept or a reject of a decided suggestion -> 409 suggestion_already_decided', [a3.body, r3.body]);
  const unknownS = await accept(imp.id, 'no-such-suggestion');
  const unknownI = await accept('no-such-import', sug[0].id);
  const unknownR = await reject(imp.id, 'no-such-suggestion');
  assert(unknownS.status === 404 && unknownI.status === 404 && unknownR.status === 404 && unknownS.body?.code === 'import_not_found', 'RA7b: an unknown suggestion or import -> 404 import_not_found', [unknownS.status, unknownI.status, unknownR.status]);

  console.log('\n--- RA8: reject changes no objective ---');
  const OBJ_REJ = `${C1}[c]`;
  const rejBefore = JSON.stringify(await objective(OBJ_REJ));
  const rj = await reject(imp.id, suggestionFor(sug, OBJ_REJ).id);
  assert(rj.status === 200 && rj.body?.suggestion?.reviewState === 'REJECTED' && rj.body.suggestion.reviewedBy === 'u_ri_owner', 'RA8a: reject -> 200 and the suggestion is REJECTED with who', rj.body);
  assert(JSON.stringify(await objective(OBJ_REJ)) === rejBefore && (await history(OBJ_REJ)).length === 0, 'RA8b: the objective did not change and has no history event');
  const rj2 = await accept(imp.id, suggestionFor(sug, OBJ_REJ).id);
  assert(rj2.status === 409 && rj2.body?.code === 'suggestion_already_decided', 'RA8c: a rejected suggestion cannot be accepted afterwards');

  console.log('\n--- RA9: a different label is never overwritten without replace ---');
  const OBJ_CONF = `${C2}[a]`; // the import says SHARED with V1
  const setConf = await putObjective(OBJ_CONF, C2, { responsibility: 'INHERITED', providerVendorId: V2 });
  const confView = suggestionFor(((await getImport(imp.id)).body?.suggestions ?? []) as Json[], OBJ_CONF);
  assert(setConf.status === 200 && confView.conflict === true && confView.current?.responsibility === 'INHERITED' && confView.current?.providerVendorId === V2 && confView.reviewState === 'PENDING', 'RA9a: GET flags the conflict and shows the current label', confView);
  const confHist = (await history(OBJ_CONF)).length;
  const c1 = await accept(imp.id, confView.id);
  const c2 = await accept(imp.id, confView.id, { replace: false });
  const c3 = await accept(imp.id, confView.id, { replace: 'true' });
  const stillThere = await objective(OBJ_CONF);
  const stillPending = suggestionFor(((await getImport(imp.id)).body?.suggestions ?? []) as Json[], OBJ_CONF);
  assert([c1, c2, c3].every((c) => c.status === 409 && c.body?.code === 'label_conflict') && stillThere?.responsibility === 'INHERITED' && stillThere?.providerVendorId === V2 && (await history(OBJ_CONF)).length === confHist && stillPending.reviewState === 'PENDING', 'RA9b: accept without replace (missing, false or not exactly true) -> 409 label_conflict, the objective and the suggestion are unchanged', [c1.body, c2.body, c3.body, stillThere]);
  const c4 = await accept(imp.id, confView.id, { replace: true });
  const replaced = await objective(OBJ_CONF);
  assert(c4.status === 200 && c4.body?.suggestion?.reviewState === 'ACCEPTED' && replaced?.responsibility === 'SHARED' && replaced?.providerVendorId === V1, 'RA9c: accept with replace true -> 200 and the label is replaced', [c4.body, replaced]);
  const ch = await history(OBJ_CONF);
  assert(ch.length === confHist + 1 && ch[0].oldResponsibility === 'INHERITED' && ch[0].newResponsibility === 'SHARED' && ch[0].source === 'human', 'RA9d: the replacement is one history event from INHERITED to SHARED', ch[0]);
  // the same label with a different provider is a conflict too
  const OBJ_PROV = `${C1}[d]`; // the import says INHERITED with V1
  await putObjective(OBJ_PROV, C1, { responsibility: 'INHERITED', providerVendorId: V2 });
  const provView = suggestionFor(((await getImport(imp.id)).body?.suggestions ?? []) as Json[], OBJ_PROV);
  const provAccept = await accept(imp.id, provView.id);
  assert(provView.conflict === true && provAccept.status === 409 && provAccept.body?.code === 'label_conflict', 'RA9e: the same label with a different provider is a conflict', [provView.conflict, provAccept.status]);
  // an Own objective that was given an explicit narrative is not a conflict
  const OBJ_OWN = `${C1}[e]`;
  await putObjective(OBJ_OWN, C1, { narrative: 'a narrative a person wrote' });
  const ownView = suggestionFor(((await getImport(imp.id)).body?.suggestions ?? []) as Json[], OBJ_OWN);
  const ownAccept = await accept(imp.id, ownView.id);
  const ownAfter = await objective(OBJ_OWN);
  assert(ownView.conflict === false && ownAccept.status === 200 && ownAfter?.responsibility === 'INHERITED' && ownAfter?.narrative === 'a narrative a person wrote', 'RA9f: an Own objective takes the label and keeps its narrative', ownAfter);

  console.log('\n--- RA10: a provider that left the register ---');
  const csvGone = ['control_id,responsibility,objective', 'AC.L2-3.1.5,Shared,a'].join('\n');
  const goneUp = await post(csvGone, V3);
  const goneS = (goneUp.body?.suggestions ?? [])[0] as Json;
  const removed = await call('DELETE', `/tenants/${T}/inventory/vendors/${V3}`, owner, T);
  const goneAccept = await accept(goneUp.body?.import?.id, goneS.id);
  const goneObjective = await objective(`${C5}[a]`);
  assert(removed.status === 200 && goneAccept.status === 200 && goneObjective?.responsibility === 'SHARED' && goneObjective?.providerVendorId === null, 'RA10a: accepting after the vendor was removed sets the label with no provider (never an error)', [removed.status, goneAccept.status, goneObjective]);

  console.log('\n--- RA11: Level 1 and Rev. 3 programs ---');
  const l1Up = await post('control_id,responsibility\nAC.L1-b.1.i,Inherited\n', V1, L1P);
  assert(l1Up.status === 201 && l1Up.body?.import?.frameworkId === 'CMMC_L1' && l1Up.body?.suggestions?.length === objectivesOf(C1, 'CMMC_L1').length, 'RA11a: a Level 1 program reads the FAR id and stages the Level 1 objectives', [l1Up.status, l1Up.body?.suggestions?.length]);
  const r3Count = nist171r3ObjectiveTemplate('03.01.01')?.objectives.length ?? -1;
  const r3Up = await post('control_id,responsibility\n03.01.01,Shared\n3.1.1,Shared\nAC.L2-3.1.1,Shared\n', V1, R3P);
  assert(r3Up.status === 201 && r3Up.body?.import?.frameworkId === R3 && r3Up.body?.suggestions?.length === r3Count && r3Count > 1 && (r3Up.body?.skipped ?? []).length === 2, 'RA11b: a Rev. 3 program stages the template objectives and skips a Rev. 2 number and a CMMC id', [r3Up.status, r3Up.body?.suggestions?.length, r3Count, r3Up.body?.skipped]);
  const r3View = await getImport(r3Up.body?.import?.id, R3P);
  const r3First = (r3View.body?.suggestions ?? [])[0] as Json;
  const r3Accept = await accept(r3Up.body?.import?.id, r3First.id, {}, R3P);
  assert(r3Accept.status === 200 && (await objective(r3First.objectiveId, R3P))?.responsibility === 'SHARED', 'RA11c: a Rev. 3 suggestion is accepted into its own program', r3Accept.body);
  const notInProgram = await post('control_id,responsibility\nAC.L2-3.1.1,Shared\n', V1, L1P);
  assert(notInProgram.status === 201, 'RA11d: a Level 2 guide id of a Level 1 practice is read in a Level 1 program too (the stored id is shared)');

  console.log('\n--- RA12: delete keeps what was accepted ---');
  const labelBefore = JSON.stringify(await objective(OBJ_MET));
  const d1 = await del(imp.id);
  assert(d1.status === 204 && (await getImport(imp.id)).status === 404, 'RA12a: DELETE -> 204 and the import is gone');
  assert(JSON.stringify(await objective(OBJ_MET)) === labelBefore && (await objective(OBJ_CONF))?.responsibility === 'SHARED', 'RA12b: the labels accepted from it stay on their objectives');
  assert((await accept(imp.id, suggestionFor(sug, `${C1}[f]`)?.id ?? 'x')).status === 404 && (await del(imp.id)).status === 404, 'RA12c: its suggestions are gone, and a second delete -> 404');
  const afterDel = await listImportsHttp();
  assert(afterDel.body?.imports?.length === 3 && !afterDel.body.imports.some((i: Json) => i.id === imp.id), 'RA12d: the list no longer holds it', afterDel.body?.imports?.length);

  console.log('\n--- RA13: deleting a program removes its imports ---');
  const p3 = await post(CSV, V1, P3);
  const p3Id = p3.body?.import?.id as string;
  assert(p3.status === 201 && (await listImports({ tenantId: T, programId: P3 })).length === 1, 'RA13a: an import exists in the program');
  const delProgram = await call('DELETE', `/tenants/${T}/programs/${P3}`, owner, T);
  assert(delProgram.status === 204 && (await listImports({ tenantId: T, programId: P3 })).length === 0, 'RA13b: a program holding only an import can be deleted, and the import goes with it', [delProgram.status, p3Id]);

  console.log('\n--- RA15: the label and the decision are one transaction (#475) ---');
  // program B holds no objective yet
  const scopeB = { tenantId: T, programId: B };
  const who = { actor: 'u_ri_owner', userId: 'u_ri_owner' };
  const raced = await post(CSV, V1, B);
  const racedId = raced.body?.import?.id as string;
  const [s1, s2, s3] = (raced.body?.suggestions ?? []) as ResponsibilitySuggestion[];
  const stateOf = async (sid: string) => (await getSuggestion(scopeB, racedId, sid))?.reviewState;
  const read = (await getSuggestion(scopeB, racedId, s1.id))!;
  await setReviewState(scopeB, racedId, s1.id, 'REJECTED', who);
  const lost = await acceptSuggestion(scopeB, read, false, who);
  assert(read.reviewState === 'PENDING' && lost === 'already_decided' && (await objective(s1.objectiveId, B)) === undefined && (await history(s1.objectiveId, B)).length === 0 && (await stateOf(s1.id)) === 'REJECTED', 'RA15a: a suggestion rejected after the accept read it: no label, no history, still REJECTED', lost);
  const twice = await Promise.all([acceptSuggestion(scopeB, s2, false, who), acceptSuggestion(scopeB, s2, false, who)]);
  assert(twice.filter((r) => r === 'already_decided').length === 1 && twice.filter((r) => typeof r !== 'string' && r.reviewState === 'ACCEPTED').length === 1 && (await history(s2.objectiveId, B)).length === 1, 'RA15b: two accepts at once: one decides, the other is told so, and there is one history event', twice);
  await acceptSuggestion(scopeB, s3, false, who);
  const undo = await setReviewState(scopeB, racedId, s3.id, 'REJECTED', who);
  assert(undo === null && (await stateOf(s3.id)) === 'ACCEPTED' && (await objective(s3.objectiveId, B))?.responsibility === s3.responsibility, 'RA15c: a reject after an accept changes nothing: still ACCEPTED, the label kept');

  console.log = origLog;
  console.error = origError;
  const marks = [CELL_MARK, VENDOR_MARK, 'Acme', 'Second Cloud', 'Third Cloud', 'a narrative a person wrote'];
  assert(captured.length > 0 && !captured.some((l) => marks.some((m) => l.includes(m))), 'RA14: no console line written during the suite contains a cell, a vendor name or a narrative', captured.filter((l) => marks.some((m) => l.includes(m))).slice(0, 3));

  __resetResponsibilityImportsForTests();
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
