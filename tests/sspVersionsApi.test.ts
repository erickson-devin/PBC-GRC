import './testEnv';
import { server } from '../server/index';
import { listSprsSubmissions, listSspVersions } from '../server/sspVersions/store';
import { programCatalogControls } from '../server/programCatalog';
import { calculateSprsScore, extractNistRequirementId } from '../src/data/reports/sprsCompiler';
import { cmmcNumberOf, guideObjectives } from '../src/data/cmmcGuide/guide';
import { SSP_SIGNABLE_SECTION_IDS } from '../src/data/ssp/sspSections';
import type { ControlState } from '../src/types/cmmc';

/**
 * Stored SSP versions and SPRS submissions over HTTP (#361, #362): GET / POST /api/v1/ssp-versions, POST .../:n/approve, DELETE .../:n, GET / POST
 * /api/v1/sprs-submissions, POST .../:id/void. Covers the roles (every role reads, write roles save and delete a draft, the owner level approves and voids), the program
 * scope and the archive rule, the numbers (never reused, concurrent saves get distinct ones), that the SPRS score, the POA&M figures and the sign-offs are read on the
 * server (a client's score only decides `differs`), the immutability of an approved version, that a submission may name an approved version only, the clean-up when a
 * program is deleted, and that no console line carries a note. Runs against the in-memory store. Boots the server on port 8080: run it alone.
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

const NOTE_MARK = 'MARK-362-NOTE';
const SHA = 'b'.repeat(64);
const enc = encodeURIComponent;
const dayOf = (offset: number): string => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

async function run() {
  await new Promise((r) => setTimeout(r, 500));
  process.env.PLATFORM_ADMIN_EMAILS = 'u_sv_owner@test.mil'; // only a platform administrator chooses the frameworks of a tenant
  const owner = person('u_sv_owner');
  const admin = person('u_sv_admin');
  const viewer = person('u_sv_viewer');
  const assessor = person('u_sv_assessor');
  const outsider = person('u_sv_outsider');

  // every console line written while the suite runs is kept, to prove none carries a note
  const captured: string[] = [];
  const origLog = console.log;
  const origError = console.error;
  const capture = (orig: (...a: unknown[]) => void) => (...args: unknown[]) => {
    captured.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
    orig(...args);
  };
  console.log = capture(origLog);
  console.error = capture(origError);

  console.log('--- Setup: a tenant with CMMC L2 and SOC 2 programs, an admin, a viewer and an assessor; an outsider ---');
  const T = (await call('POST', '/tenants', owner, undefined, { name: 'SSP Versions T', primaryFramework: 'CMMC_L2', enabledFrameworks: ['CMMC_L2', 'SOC_2_TYPE_II'] })).body?.tenant?.id as string;
  await call('POST', `/tenants/${T}/members`, owner, T, { userId: 'u_sv_admin', email: 'u_sv_admin@test.mil', role: 'TENANT_ADMIN' });
  await call('POST', `/tenants/${T}/members`, owner, T, { userId: 'u_sv_viewer', email: 'u_sv_viewer@test.mil', role: 'VIEWER' });
  await call('POST', `/tenants/${T}/members`, owner, T, { userId: 'u_sv_assessor', email: 'u_sv_assessor@test.mil', role: 'ASSESSOR' });
  const newProgram = async (name: string, frameworkId = 'CMMC_L2') => (await call('POST', `/tenants/${T}/programs`, owner, T, { name, frameworkId })).body?.program?.id as string;
  const P1 = await newProgram('Versions P1');
  const P2 = await newProgram('Versions SOC 2', 'SOC_2_TYPE_II');
  const P3 = await newProgram('Versions archived');
  const P4 = await newProgram('Versions delete me');
  assert([T, P1, P2, P3, P4].every(Boolean), 'setup: the tenant and four programs exist', { T, P1, P2, P3, P4 });
  await call('POST', `/tenants/${T}/programs/${P3}/archive`, owner, T);

  const catalog = programCatalogControls({ frameworkId: 'CMMC_L2', baseline: null, privacyBaseline: false, scoping: {} });
  const list = (program: string, who = owner) => call('GET', '/ssp-versions', who, T, undefined, program);
  const save = (body: Json, program = P1, who = admin) => call('POST', '/ssp-versions', who, T, body, program);
  const valid = (extra: Json = {}): Json => ({ documentType: 'NIST_SP_800_18_SSP', contentSha256: SHA, contentLength: 1234, fileFormat: 'html', ...extra });
  const approve = (n: number | string, program = P1, who = owner) => call('POST', `/ssp-versions/${n}/approve`, who, T, {}, program);
  const remove = (n: number | string, program = P1, who = admin) => call('DELETE', `/ssp-versions/${n}`, who, T, undefined, program);

  console.log('\n--- V1: roles ---');
  const readers = [await list(P1, viewer), await list(P1, assessor)];
  assert(readers.every((r) => r.status === 200 && Array.isArray(r.body?.versions) && r.body.versions.length === 0), 'V1a a viewer and an assessor read the (empty) list');
  const writers = [await save(valid(), P1, viewer), await save(valid(), P1, assessor)];
  assert(writers.every((r) => r.status === 403), 'V1b a viewer and an assessor cannot save a version', writers.map((r) => r.status));
  assert((await list(P1, outsider)).status === 403, 'V1c a person outside the tenant is refused');
  assert((await call('GET', '/ssp-versions', null, T, undefined, P1)).status === 401, 'V1d no token is 401');

  console.log('\n--- V2: a save reads the server, never the client ---');
  const v1 = await save(valid({ generatedBy: 'X', generatedByUserId: 'x', status: 'APPROVED', sprsScore: 99 }));
  const ver1 = v1.body?.version as Json;
  const sum = (await call('GET', '/program-summary', owner, T, undefined, P1)).body?.poam as Json;
  assert(
    v1.status === 201 && ver1?.versionNumber === 1 && ver1.status === 'DRAFT' && ver1.generatedByUserId === 'u_sv_admin' && ver1.generatedBy !== 'X' && ver1.sprsStatus === 'NOT_SCORED' && ver1.sprsScore === null &&
      ver1.controlCount === catalog.length && ver1.poamOpenCount === sum?.openCount && ver1.poamUndatedCount === sum?.undatedCount && ver1.poamLatestDate === null &&
      ver1.sectionReviews?.length === SSP_SIGNABLE_SECTION_IDS.length && ver1.sectionReviews.every((s: Json) => s.reviewed === false && s.reviewId === null) && ver1.frameworkId === 'CMMC_L2' && ver1.contentSha256 === SHA && ver1.contentLength === 1234,
    'V2 number 1, a DRAFT by the signed-in admin, NOT_SCORED, the control count, POA&M figures and sign-offs from the server',
    v1.body
  );

  console.log('\n--- V3: concurrent saves ---');
  const both = await Promise.all([save(valid()), save(valid())]);
  const numbers = both.map((r) => r.body?.version?.versionNumber as number).sort((a, b) => a - b);
  assert(both.every((r) => r.status === 201) && numbers.join() === '2,3', 'V3 two saves at once get numbers 2 and 3', numbers);

  console.log('\n--- V4: the server computes the SPRS score ---');
  const metaPut = await call('PUT', '/ssp-metadata', owner, T, { expectedUpdatedAt: null, metadata: { systemName: 'Sys', organizationName: 'Org', systemOwner: 'Own', systemBoundaryScope: 'Scope' } }, P1);
  const sspControl = catalog.find((c) => extractNistRequirementId(c.id) === '3.12.4')!;
  const other = catalog.find((c) => c.id !== sspControl.id && extractNistRequirementId(c.id) !== '3.12.4')!;
  const setMet = async (id: string) => {
    const letters = guideObjectives(cmmcNumberOf(id)!, 'CMMC_L2').map((g) => g.letter);
    await call('PUT', '/objectives', owner, T, { objectives: letters.map((l) => ({ objectiveId: `${id}[${l}]`, controlId: id, status: 'MET' })) }, P1);
    return call('PUT', `/controls/${enc(id)}`, owner, T, { status: 'MET' }, P1);
  };
  const metA = await setMet(sspControl.id);
  const metB = await setMet(other.id);
  assert(metaPut.status === 200 && metA.status === 200 && metB.status === 200, 'V4 setup: the four SSP fields are saved and two controls (3.12.4 and another) are Met', [metaPut.status, metA.status, metB.status]);
  const states: Record<string, ControlState> = {
    [sspControl.id]: { id: sspControl.id, status: 'MET' } as ControlState,
    [other.id]: { id: other.id, status: 'MET' } as ControlState,
  };
  const expected = calculateSprsScore(catalog, states, { systemName: 'Sys', organizationName: 'Org', systemOwner: 'Own', systemBoundaryScope: 'Scope' }).score;
  assert(expected !== null, 'V4 setup: the expected score is computed', expected);
  const same = await save(valid({ clientSprsScore: expected }));
  assert(same.status === 201 && same.body?.sprs?.differs === false && same.body?.version?.sprsScore === expected && same.body?.version?.sprsStatus === 'SCORED' && same.body?.sprs?.serverScore === expected, 'V4a a client score equal to the server score does not differ, and the version stores the server score', same.body?.sprs);
  const off = await save(valid({ clientSprsScore: (expected as number) - 1 }));
  assert(off.status === 201 && off.body?.sprs?.differs === true && off.body?.sprs?.clientScore === (expected as number) - 1 && off.body?.version?.sprsScore === expected, 'V4b a different client score is reported as differing, the stored score stays the server score', off.body?.sprs);

  console.log('\n--- V5: a framework without SPRS ---');
  const soc = await save(valid({ clientSprsScore: 50 }), P2);
  assert(soc.status === 201 && soc.body?.version?.sprsScore === null && soc.body?.version?.sprsStatus === null && soc.body?.sprs?.differs === false && soc.body?.sprs?.serverScore === null && soc.body?.sprs?.clientScore === 50, 'V5 a SOC 2 version has no score and never differs', soc.body);

  console.log('\n--- V6: sign-offs are recorded as they stood ---');
  const reviews = (await call('GET', '/ssp-metadata/reviews', owner, T, undefined, P1)).body as Json;
  const section = reviews.sections[0] as Json;
  const signed = await call('POST', '/ssp-metadata/reviews', owner, T, { sectionId: section.sectionId, expectedDigest: section.currentDigest }, P1);
  const afterSign = await save(valid());
  const entry = (afterSign.body?.version?.sectionReviews as Json[] | undefined)?.find((s) => s.sectionId === section.sectionId);
  assert(signed.status === 201 && entry?.reviewed === true && entry?.reviewId === signed.body?.review?.id && entry?.digest === section.currentDigest, 'V6 a signed-off section is stored as reviewed, with the review id and the digest', entry);

  console.log('\n--- V7: the POA&M date is read from the controls ---');
  const open = catalog.find((c) => c.id !== sspControl.id && c.id !== other.id)!;
  const dated = await call('PATCH', `/control-poam/${enc(open.id)}`, owner, T, { expectedUpdatedAt: null, scheduledCompletion: '2027-06-30' }, P1);
  const afterDate = await save(valid());
  const dv = afterDate.body?.version as Json;
  assert(dated.status === 200 && dv?.poamLatestDate === '2027-06-30' && dv?.poamOpenCount === catalog.length - 2 && dv?.poamUndatedCount === dv?.poamOpenCount - 1, 'V7 the latest POA&M date and the undated count are stored', [dv?.poamLatestDate, dv?.poamOpenCount, dv?.poamUndatedCount]);
  const approvable = dv.versionNumber as number;

  console.log('\n--- V8: approval ---');
  const adminApprove = await approve(approvable, P1, admin);
  assert(adminApprove.status === 403 && adminApprove.body?.code === 'owner_required', 'V8a an admin cannot approve', adminApprove.body);
  const ok = await approve(approvable);
  assert(ok.status === 200 && ok.body?.version?.status === 'APPROVED' && ok.body.version.approvedByUserId === 'u_sv_owner' && typeof ok.body.version.approvedAt === 'string', 'V8b the owner approves a draft', ok.body);
  const again = await approve(approvable);
  const delApproved = await remove(approvable);
  assert(again.status === 409 && again.body?.code === 'version_already_approved' && delApproved.status === 409 && delApproved.body?.code === 'version_approved', 'V8c an approved version cannot be approved again or deleted', [again.body, delApproved.body]);
  const fields = (await list(P1)).body?.versions?.find((v: Json) => v.versionNumber === approvable) as Json;
  assert(fields?.contentSha256 === SHA && fields.status === 'APPROVED' && fields.sprsScore === expected, 'V8d the approved version keeps what was stored');

  console.log('\n--- V9: deleting a draft ---');
  const del = await remove(1);
  const afterDel = (await list(P1)).body?.versions as Json[];
  assert(del.status === 200 && del.body?.version?.status === 'DELETED' && afterDel.find((v) => v.versionNumber === 1)?.status === 'DELETED', 'V9a an admin deletes a draft; it stays listed as DELETED', del.body);
  const apDel = await approve(1);
  const delTwice = await remove(1);
  assert(apDel.status === 409 && apDel.body?.code === 'version_deleted' && delTwice.status === 409 && delTwice.body?.code === 'version_deleted', 'V9b a deleted version cannot be approved or deleted again', [apDel.body, delTwice.body]);
  const maxNumber = Math.max(...afterDel.map((v) => v.versionNumber));
  const nextSave = await save(valid());
  assert(nextSave.body?.version?.versionNumber === maxNumber + 1, 'V9c the next save gets the highest number plus one', [nextSave.body?.version?.versionNumber, maxNumber]);
  assert(afterDel[0].versionNumber === maxNumber && afterDel.every((v, i) => i === 0 || afterDel[i - 1].versionNumber > v.versionNumber), 'V9d the list is newest number first');

  console.log('\n--- V10: numbers and programs ---');
  const unknown = [await approve(999), await approve('abc'), await remove(999), await remove('abc'), await approve('0'), await approve('1000000000')];
  assert(unknown.every((r) => r.status === 404 && r.body?.code === 'version_not_found'), 'V10a an unknown or malformed number is 404 version_not_found', unknown.map((r) => [r.status, r.body?.code]));
  const crossApprove = await approve(maxNumber + 1, P2);
  const p2List = (await list(P2)).body?.versions as Json[];
  const p1Ids = new Set(((await list(P1)).body?.versions as Json[]).map((v) => v.id));
  assert(crossApprove.status === 404 && p2List.length === 1 && !p2List.some((v) => p1Ids.has(v.id)), 'V10b one program\'s number is not found in another, and each list holds its own versions only', [crossApprove.status, p2List.length]);

  console.log('\n--- V11: an archived program ---');
  const archived = [await save(valid(), P3, owner), await approve(1, P3), await remove(1, P3, owner)];
  assert((await list(P3)).status === 200 && archived.every((r) => r.status === 409 && r.body?.code === 'program_archived'), 'V11 an archived program is read-only: save, approve and delete answer 409 program_archived', archived.map((r) => [r.status, r.body?.code]));

  console.log('\n--- V12: the body is checked ---');
  const badSha = await save(valid({ contentSha256: 'B'.repeat(64) }));
  const badLen = await save(valid({ contentLength: -1 }));
  assert(badSha.status === 400 && badSha.body?.code === 'invalid_ssp_version' && badSha.body?.field === 'contentSha256' && badLen.status === 400 && badLen.body?.field === 'contentLength', 'V12 a bad hash or length is 400 invalid_ssp_version with the field', [badSha.body, badLen.body]);

  console.log('\n--- S1: submissions and roles ---');
  const subList = (program: string, who = owner) => call('GET', '/sprs-submissions', who, T, undefined, program);
  const submit = (body: Json, program = P1, who = admin) => call('POST', '/sprs-submissions', who, T, body, program);
  assert((await subList(P1, viewer)).status === 200 && (await subList(P1, viewer)).body?.submissions?.length === 0, 'S1a a viewer reads the (empty) history');
  assert((await submit({ submittedOn: dayOf(0), score: 88 }, P1, viewer)).status === 403, 'S1b a viewer cannot record a submission');
  const notL2 = await submit({ submittedOn: dayOf(0), score: 88 }, P2);
  assert(notL2.status === 400 && notL2.body?.code === 'framework_not_supported' && (await subList(P2)).body?.submissions?.length === 0, 'S1c a program without SPRS refuses a submission (400 framework_not_supported) and lists none', notL2.body);

  console.log('\n--- S2: recording a submission ---');
  const s1 = await submit({ submittedOn: dayOf(0), score: 88, note: NOTE_MARK, recordedBy: 'X', voided: true });
  assert(s1.status === 201 && s1.body?.submission?.voided === false && s1.body.submission.note === NOTE_MARK && s1.body.submission.recordedByUserId === 'u_sv_admin' && s1.body.submission.score === 88 && s1.body.submission.sspVersionNumber === null, 'S2a an admin records a submission; the note is kept, the recorder is the signed-in user', s1.body);
  const badScore = await submit({ submittedOn: dayOf(0), score: 111 });
  const badDate = await submit({ submittedOn: dayOf(2), score: 88 });
  assert(badScore.status === 400 && badScore.body?.code === 'invalid_sprs_submission' && badScore.body?.field === 'score' && badDate.status === 400 && badDate.body?.field === 'submittedOn', 'S2b a score above 110 or a date two days ahead is 400 invalid_sprs_submission with the field', [badScore.body, badDate.body]);

  console.log('\n--- S3: tying a submission to a version ---');
  const draftN = nextSave.body?.version?.versionNumber as number;
  const toDraft = await submit({ submittedOn: dayOf(0), score: 80, sspVersionNumber: draftN });
  const toDeleted = await submit({ submittedOn: dayOf(0), score: 80, sspVersionNumber: 1 });
  const toApproved = await submit({ submittedOn: dayOf(-1), score: 81, sspVersionNumber: approvable });
  const toMissing = await submit({ submittedOn: dayOf(0), score: 80, sspVersionNumber: 999 });
  assert(toDraft.status === 409 && toDraft.body?.code === 'version_not_approved' && toDeleted.status === 409 && toDeleted.body?.code === 'version_not_approved', 'S3a a draft or a deleted version cannot be named (409 version_not_approved)', [toDraft.body, toDeleted.body]);
  assert(toApproved.status === 201 && toApproved.body?.submission?.sspVersionNumber === approvable && toMissing.status === 404 && toMissing.body?.code === 'version_not_found', 'S3b an approved version can be named; an unknown one is 404 version_not_found', [toApproved.body, toMissing.body]);
  const history = (await subList(P1)).body?.submissions as Json[];
  assert(history.length === 2 && history[0].submittedOn === dayOf(0) && history[1].submittedOn === dayOf(-1), 'S3c the history is newest submission date first', history.map((s) => s.submittedOn));

  console.log('\n--- S4: voiding ---');
  const adminVoid = await call('POST', `/sprs-submissions/${s1.body?.submission?.id}/void`, admin, T, {}, P1);
  assert(adminVoid.status === 403 && adminVoid.body?.code === 'owner_required', 'S4a an admin cannot void', adminVoid.body);
  const voided = await call('POST', `/sprs-submissions/${s1.body?.submission?.id}/void`, owner, T, {}, P1);
  assert(voided.status === 200 && voided.body?.submission?.voided === true && voided.body.submission.voidedBy && typeof voided.body.submission.voidedAt === 'string', 'S4b the owner voids a submission; it carries who and when', voided.body);
  const voidedTwice = await call('POST', `/sprs-submissions/${s1.body?.submission?.id}/void`, owner, T, {}, P1);
  const voidUnknown = await call('POST', '/sprs-submissions/nope/void', owner, T, {}, P1);
  assert(voidedTwice.status === 409 && voidedTwice.body?.code === 'submission_voided' && voidUnknown.status === 404 && voidUnknown.body?.code === 'submission_not_found', 'S4c a voided submission cannot be voided again; an unknown id is 404 submission_not_found', [voidedTwice.body, voidUnknown.body]);
  assert((await subList(P1)).body?.submissions?.some((s: Json) => s.id === s1.body?.submission?.id && s.voided === true), 'S4d a voided submission stays in the history');
  assert((await call('POST', `/sprs-submissions/${s1.body?.submission?.id}/void`, owner, T, {}, P3)).status === 409, 'S4e voiding in an archived program is refused');

  console.log('\n--- D1: deleting a program removes its records ---');
  const d1 = await save(valid(), P4, owner);
  const d2 = await submit({ submittedOn: dayOf(0), score: 70 }, P4, owner);
  assert(d1.status === 201 && d2.status === 201 && (await listSspVersions({ tenantId: T, programId: P4 })).length === 1 && (await listSprsSubmissions({ tenantId: T, programId: P4 })).length === 1, 'D1a a program holds a version and a submission');
  const delProgram = await call('DELETE', `/tenants/${T}/programs/${P4}`, owner, T);
  assert(delProgram.status === 204 && (await listSspVersions({ tenantId: T, programId: P4 })).length === 0 && (await listSprsSubmissions({ tenantId: T, programId: P4 })).length === 0, 'D1b deleting the program removes both lists', delProgram.status);

  console.log = origLog;
  console.error = origError;
  assert(captured.length > 0 && !captured.some((l) => l.includes(NOTE_MARK)), 'S5 no console line written during the suite contains a note', captured.filter((l) => l.includes(NOTE_MARK)).slice(0, 3));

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
