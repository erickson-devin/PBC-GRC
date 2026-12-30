import './testEnv';
import fs from 'fs';
import path from 'path';
import { server } from '../server/index';
import { getProgram } from '../server/programs';
import { createJob, updateJob, replaceStaged, listStaged, updateStaged, listJobs, countPendingStaged, newId } from '../server/ssp/store';
import { createImport, setReviewState, listImports, listSuggestions } from '../server/responsibilityImport/store';
import { __seedProposedDraftForTests, listDrafts } from '../server/deviceLifecycle';
import { createAsset, listAssets } from '../server/assets';
import { createDocument, setDocumentStatus, listDocuments } from '../server/documents/registerStore';
import { buildReviewQueue, REVIEW_QUEUE_READERS } from '../server/reviewQueue';
import { REVIEW_QUEUE_SOURCES } from '../src/types/reviewQueue';

/**
 * The review queue (#365) over HTTP: GET /api/v1/review-queue counts what waits for a person across seven sources (SSP import suggestions, responsibility
 * matrix suggestions, end-of-life POA&M drafts, unconfirmed assets, vulnerability risk decisions, configuration results, draft documents), per program or per
 * tenant, with the SSP source answered by role, each source degrading on its own, and nothing written or leaked (every seeded text is marked MARK-CUI-*).
 * Runs against the in-memory store. Boots the server on port 8080: run it alone.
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

const IDS = [...REVIEW_QUEUE_SOURCES] as string[];
const sourceOf = (body: Json | null, id: string): Json | undefined => (body?.sources as Json[] | undefined)?.find((s) => s.id === id);
const minOf = (stamps: string[]): string | null => (stamps.length === 0 ? null : [...stamps].sort()[0]);

async function apiTests() {
  await new Promise((r) => setTimeout(r, 500));
  process.env.PLATFORM_ADMIN_EMAILS = 'u_rq_owner@test.mil,u_rq_owner2@test.mil,u_rq_owner3@test.mil'; // a platform administrator may enable the frameworks of the tenant it creates
  const owner = person('u_rq_owner');
  const T = (await call('POST', '/tenants', owner, undefined, { name: 'Review Queue Org', primaryFramework: 'CMMC_L2', enabledFrameworks: ['CMMC_L1', 'CMMC_L2', 'SOC_2_TYPE_II'] })).body?.tenant?.id as string;
  const viewer = withRole('u_rq_viewer', T, 'VIEWER');
  const assessor = withRole('u_rq_assessor', T, 'ASSESSOR');
  const outsider = person('u_rq_outsider');
  const mkProgram = async (name: string, frameworkId: string) => (await call('POST', `/tenants/${T}/programs`, owner, T, { name, frameworkId })).body?.program?.id as string;
  const P1 = await mkProgram('RQ Program 1', 'CMMC_L2');
  const P2 = await mkProgram('RQ Program 2', 'CMMC_L2');
  const P3 = await mkProgram('RQ Program 3', 'SOC_2_TYPE_II');
  const owner2 = person('u_rq_owner2');
  const U = (await call('POST', '/tenants', owner2, undefined, { name: 'Review Queue Other Org', primaryFramework: 'CMMC_L2', enabledFrameworks: ['CMMC_L2'] })).body?.tenant?.id as string;
  const Q1 = (await call('POST', `/tenants/${U}/programs`, owner2, U, { name: 'RQ Other Program', frameworkId: 'CMMC_L2' })).body?.program?.id as string;
  const owner3 = person('u_rq_owner3');
  const V = (await call('POST', '/tenants', owner3, undefined, { name: 'Review Queue Empty Org', primaryFramework: 'CMMC_L2', enabledFrameworks: ['CMMC_L2'] })).body?.tenant?.id as string;
  assert(Boolean(T) && Boolean(P1) && Boolean(P2) && Boolean(P3) && Boolean(U) && Boolean(Q1) && Boolean(V), 'setup: tenant T with P1 and P2 (CMMC_L2) and P3 (SOC 2), tenant U with Q1, tenant V with no program', [T, P1, P2, P3, U, Q1, V]);

  const scopeP1 = { tenantId: T, programId: P1 };
  const who = { actor: 'rq seed', userId: null };

  // --- seed through the stores: every text carries MARK-CUI ---
  const mkJob = async (status: 'QUEUED' | 'READY_FOR_REVIEW', controls: string[]): Promise<string> => {
    const id = newId('sspj');
    await createJob({ id, tenantId: T, programId: P1, createdBy: 'rq seed', createdByUserId: null, fileName: 'MARK-CUI-FILE.pdf', mimeType: 'application/pdf', fileSize: 1, fileSha256: 'a'.repeat(64), framework: 'CMMC_L2', storedProvider: 'local', storedPath: 'MARK-CUI-PATH', analyzer: 'rules' });
    await replaceStaged(
      scopeP1,
      id,
      controls.map((controlId) => ({ controlId, framework: 'CMMC_L2', matchKind: 'CMMC_ID_SECTION', origin: 'RULES', sectionHeading: 'MARK-CUI-HEADING', suggestedNotes: 'MARK-CUI-SSP', confidence: 0.9, sourceQuotes: [], gapAnalysis: { source: 'heuristic', summary: '', gaps: [] }, baseHash: null }))
    );
    if (status !== 'QUEUED') await updateJob(scopeP1, id, { status, finishedAt: new Date().toISOString() });
    return id;
  };
  const jobA = await mkJob('READY_FOR_REVIEW', ['AC.L2-3.1.1', 'AC.L2-3.1.2', 'AC.L2-3.1.3']);
  const jobB = await mkJob('QUEUED', ['AC.L2-3.1.4', 'AC.L2-3.1.5']);
  const stagedA = await listStaged(scopeP1, jobA);
  await updateStaged(scopeP1, jobA, stagedA[0].id, { reviewState: 'REJECTED' }, stagedA[0]);

  const imp = await createImport(
    scopeP1,
    { providerVendorId: 'vnd_rq', frameworkId: 'CMMC_L2', csvSha256: 'b'.repeat(64), csvBytes: 10, rowCount: 3, skippedCount: 0 },
    [1, 2, 3].map((n) => ({ controlId: 'AC.L2-3.1.' + n, objectiveId: 'AC.L2-3.1.' + n + '[a]', responsibility: 'SHARED' as const, providerVendorId: 'vnd_rq', sourceLine: n + 1 })),
    who
  );
  await setReviewState(scopeP1, imp.import.id, imp.suggestions[0].id, 'ACCEPTED', who);

  const draftIds: string[] = [];
  for (const lifecycleId of ['rq-os-a', 'rq-os-b']) {
    draftIds.push((await __seedProposedDraftForTests(scopeP1, { lifecycleId, endOfLife: '2030-01-01', deviceCount: 3, controlIds: ['SI.L2-3.14.1'] }, who)) as string);
  }
  const dismissed = await call('POST', `/device-lifecycle/drafts/${encodeURIComponent(draftIds[1])}/dismiss`, owner, T, undefined, P1);

  await createAsset(T, { hostName: 'MARK-CUI-HOST-1', cmmcAssetCategory: 'CUI_ASSET', discoveryStatus: 'UNCONFIRMED_DISCOVERY' }, 'rq seed');
  await createAsset(T, { hostName: 'MARK-CUI-HOST-2', cmmcAssetCategory: 'CUI_ASSET', discoveryStatus: 'UNCONFIRMED_DISCOVERY' }, 'rq seed');
  await createAsset(T, { hostName: 'MARK-CUI-HOST-3', cmmcAssetCategory: 'CUI_ASSET', discoveryStatus: 'ACTIVE' }, 'rq seed');

  const docs = [] as Awaited<ReturnType<typeof createDocument>>[];
  for (const n of [1, 2, 3]) docs.push(await createDocument(T, { kind: 'POLICY', title: 'MARK-CUI-DOC-' + n, origin: 'MANUAL' }, who));
  await setDocumentStatus(T, docs[2].id, 'RETIRED', docs[2].updatedAt, who);
  assert(Boolean(jobA) && Boolean(jobB) && dismissed.status === 200, 'setup: SSP jobs A (ready for review) and B (queued), a responsibility import, two proposed end-of-life drafts (one dismissed), three assets and three documents (one retired)', dismissed.status);

  // what each source should say, computed from the stores
  const pendingByJob = await countPendingStaged(scopeP1, [jobA, jobB]);
  const jobsP1 = await listJobs(scopeP1);
  const jobAView = jobsP1.find((j) => j.id === jobA)!;
  const expSsp = pendingByJob.get(jobA) ?? 0;
  const expResp = (await listSuggestions(scopeP1, imp.import.id)).filter((s) => s.reviewState === 'PENDING').length;
  const proposed = (await listDrafts(scopeP1)).filter((d) => d.status === 'PROPOSED');
  const expEol = proposed.length;
  const expAssets = (await listAssets(T)).filter((a) => a.discoveryStatus === 'UNCONFIRMED_DISCOVERY').length;
  const draftDocs = (await listDocuments(T)).filter((d) => d.status === 'DRAFT');
  const expDocs = draftDocs.length;
  assert(expSsp > 0 && expResp > 0 && expEol > 0 && expAssets > 0 && expDocs > 0 && (await listImports(scopeP1)).length === 1, 'setup: every seeded source has something waiting (so no expectation below is vacuous)', [expSsp, expResp, expEol, expAssets, expDocs]);
  const read = (body: Json | null, id: string) => sourceOf(body, id);
  const counts = (body: Json | null) => Object.fromEntries(IDS.map((id) => [id, read(body, id)?.count]));

  const queue = (program: string | undefined, token: string | null = owner, tenant: string | undefined = T) => call('GET', '/review-queue', token, tenant, undefined, program);
  const snapshotStates = async () =>
    JSON.stringify([
      (await listStaged(scopeP1, jobA)).map((s) => s.reviewState),
      (await listStaged(scopeP1, jobB)).map((s) => s.reviewState),
      (await listSuggestions(scopeP1, imp.import.id)).map((s) => s.reviewState),
      (await listDrafts(scopeP1)).map((d) => d.status),
      (await listDocuments(T)).map((d) => d.status),
    ]);
  const before = await snapshotStates();

  origLog('\n--- The queue of a program ---');
  const q1 = await queue(P1);
  assert(q1.status === 200 && q1.body?.programId === P1 && typeof q1.body?.generatedAt === 'string' && JSON.stringify((q1.body?.sources as Json[]).map((s) => s.id)) === JSON.stringify(IDS), 'RQ1 GET -> 200 with the program id and the seven sources in order', q1.body);
  assert(
    JSON.stringify(counts(q1.body)) === JSON.stringify({ ssp_import: expSsp, responsibility_import: expResp, eol_draft: expEol, unconfirmed_asset: expAssets, vm_decision: 0, config_review: 0, draft_document: expDocs }) && IDS.every((id) => read(q1.body, id)?.available === true),
    'RQ1 the counts are the store counts (ssp pending only, responsibility pending only, proposed drafts, unconfirmed assets, draft documents), vm decisions and config results 0',
    counts(q1.body)
  );
  assert(read(q1.body, 'responsibility_import')?.focusId === 'vnd_rq' && IDS.filter((id) => id !== 'responsibility_import').every((id) => read(q1.body, id)?.focusId === null), 'RQ1 only the responsibility source carries a focus id (the vendor of the import)');
  assert((q1.headers.get('cache-control') ?? '').includes('no-store'), 'RQ1 Cache-Control: no-store');
  assert(IDS.every((id) => read(q1.body, id)?.scope === (['unconfirmed_asset', 'vm_decision', 'draft_document'].includes(id) ? 'tenant' : 'program')), 'RQ2 the scope of each source: assets, vulnerability decisions and documents are tenant-wide, the rest program-wide');
  assert(
    read(q1.body, 'eol_draft')?.oldestAt === proposed[0].stagedAt && read(q1.body, 'draft_document')?.oldestAt === minOf(draftDocs.map((d) => d.createdAt)) && read(q1.body, 'ssp_import')?.oldestAt === (jobAView.finishedAt ?? jobAView.createdAt),
    'RQ3 oldestAt: the first proposed draft, the earliest draft document, the finish of the ready job',
    [read(q1.body, 'eol_draft')?.oldestAt, read(q1.body, 'draft_document')?.oldestAt, read(q1.body, 'ssp_import')?.oldestAt]
  );

  origLog('\n--- Another program, another framework ---');
  const q2 = await queue(P2);
  assert(q2.status === 200 && q2.body?.programId === P2 && counts(q2.body).ssp_import === 0 && counts(q2.body).responsibility_import === 0 && counts(q2.body).eol_draft === 0 && read(q2.body, 'responsibility_import')?.focusId === null, 'RQ4 P2: no SSP, responsibility or end-of-life items and no focus id', counts(q2.body));
  assert(counts(q2.body).unconfirmed_asset === expAssets && counts(q2.body).draft_document === expDocs, 'RQ4 P2: the assets and documents are tenant-wide, the same as P1');
  const q3 = await queue(P3);
  assert(q3.status === 200 && JSON.stringify(read(q3.body, 'config_review')) === JSON.stringify({ id: 'config_review', scope: 'program', available: false, reason: 'not_applicable' }), 'RQ5 a SOC 2 program: configuration results are not applicable', read(q3.body, 'config_review'));

  origLog('\n--- Roles ---');
  const qv = await queue(P1, viewer);
  const sspViewer = read(qv.body, 'ssp_import');
  assert(qv.status === 200 && sspViewer?.available === false && sspViewer?.reason === 'role' && !('count' in (sspViewer ?? {})) && !('oldestAt' in (sspViewer ?? {})) && !('focusId' in (sspViewer ?? {})), 'RQ6 VIEWER: the SSP import source is unavailable (role) with no count, date or focus key', sspViewer);
  assert(IDS.filter((id) => id !== 'ssp_import').every((id) => JSON.stringify(read(qv.body, id)) === JSON.stringify(read(q1.body, id))), 'RQ6 VIEWER: the other six sources are as the owner sees them');
  const qa = await queue(P1, assessor);
  assert(qa.status === 200 && read(qa.body, 'ssp_import')?.available === true && read(qa.body, 'ssp_import')?.count === expSsp, 'RQ7 ASSESSOR: the SSP import count is visible', read(qa.body, 'ssp_import'));

  origLog('\n--- Tenants ---');
  const qu = await queue(Q1, owner2, U);
  assert(qu.status === 200 && IDS.every((id) => read(qu.body, id)?.count === 0 || (id === 'config_review' && read(qu.body, id)?.available === true)), "RQ8 another tenant's owner sees only zeros", counts(qu.body));
  const cross = await queue(Q1, owner, T);
  assert(cross.status === 404 && cross.body?.code === 'program_not_found', "RQ8 another tenant's program id with this tenant -> 404 program_not_found", cross.body);
  const out = await queue(P1, outsider, T);
  assert(out.status === 403 && !('sources' in (out.body ?? {})), 'RQ9 a non-member -> 403 with no sources', out.body);
  assert((await queue(P1, null)).status === 401, 'RQ10 no token -> 401');
  const noProgram = await queue(undefined, owner3, V);
  assert(noProgram.status === 409 && noProgram.body?.code === 'program_required', 'RQ14 a tenant with no program -> 409 program_required', noProgram.body);

  origLog('\n--- Read only ---');
  const writes = await Promise.all((['POST', 'PUT', 'DELETE'] as const).map((m) => call(m, '/review-queue', owner, T, {}, P1)));
  assert(writes.every((w) => w.status === 404), 'RQ11 POST, PUT and DELETE find no route', writes.map((w) => w.status));
  assert((await snapshotStates()) === before, 'RQ11 after every read the staged states, suggestion states, draft statuses and document statuses are unchanged');

  origLog('\n--- No text leaves ---');
  const everything = [q1, q2, q3, qv, qa, qu, cross, out, noProgram].map((r) => r.text).join('\n');
  assert(!everything.includes('MARK-CUI') && !everything.includes('rq seed'), 'RQ12 no seeded text (title, note, host name, file name, actor) is in any response');

  origLog('\n--- A source that cannot be read ---');
  const programP1 = (await getProgram(T, P1))!;
  const boom = await buildReviewQueue(programP1, 'TENANT_OWNER', new Date(), {
    ...REVIEW_QUEUE_READERS,
    vm_decision: async () => {
      throw new Error('MARK-CUI-SECRET boom');
    },
  });
  const boomLog = captured.filter((l) => l.includes('[Review Queue]'));
  assert(
    JSON.stringify(boom.sources.find((s) => s.id === 'vm_decision')) === JSON.stringify({ id: 'vm_decision', scope: 'tenant', available: false, reason: 'error' }) &&
      IDS.filter((id) => id !== 'vm_decision').every((id) => JSON.stringify(boom.sources.find((s) => s.id === id)) === JSON.stringify(read(q1.body, id))),
    'RQ13 a reader that throws makes only its source unavailable (error); the other sources still answer',
    boom.sources
  );
  assert(boomLog.some((l) => l.includes('vm_decision') && l.includes('Error')) && !captured.some((l) => l.includes('MARK-CUI-SECRET')), 'RQ13 the log names the source and the error class, never the message', boomLog);
  await buildReviewQueue(programP1, 'TENANT_OWNER', new Date(), {
    ...REVIEW_QUEUE_READERS,
    vm_decision: async () => {
      throw Object.assign(new Error('MARK-CUI-SECRET'), { code: '42P01' });
    },
  });
  assert(captured.some((l) => l.includes('[Review Queue]') && l.includes('code 42P01')) && !captured.some((l) => l.includes('MARK-CUI-SECRET')), 'RQ13 a database error is logged by its code only');
  assert(captured.length > 0 && !captured.some((l) => l.includes('MARK-CUI')), 'RQ12 no line the server logged contains a seeded text (MARK-CUI)', captured.filter((l) => l.includes('MARK-CUI')));

  origLog('\n--- Source ---');
  const readSrc = (...p: string[]) => fs.readFileSync(path.join(process.cwd(), ...p), 'utf8').replace(/\r\n/g, '\n');
  assert(/router\.use\('\/review-queue', authMiddleware, programContext, reviewQueueRouter\)/.test(readSrc('server', 'routes', 'api.ts')), 'RQ-S1 the route is mounted behind authMiddleware and programContext');
  assert(!/router\.(post|put|patch|delete)\(/.test(readSrc('server', 'routes', 'reviewQueue.ts')), 'RQ-S1 the route file has no write method');
  const queueSrc = readSrc('server', 'reviewQueue.ts');
  assert(!/ssp\/(analyze|retrieval|retrieval53|controlMapper|gapAnalysis|prompts|scope|grounding|runner|commit)['"]/.test(queueSrc) && !queueSrc.includes('console.log'), 'RQ-S1 the builder imports no frozen SSP module, the SSP runner or the commit, and never calls console.log');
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
