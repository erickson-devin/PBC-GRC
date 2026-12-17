import crypto from 'node:crypto';
import fs from 'fs';
import path from 'path';
import { validateCreateSprsSubmission, validateCreateSspVersion, type CreateSspVersionResponse, type SprsSubmission, type SspVersion } from '../src/types/sspVersions';
import { currentApprovedVersion, sectionReviewCount, sprsComparisonView, sprsSubmissionActions, sspDocumentDigest, sspVersionActions, sspVersionDisplayStatus } from '../src/data/ssp/sspVersionsView';
import { formatSprsScore } from '../src/data/reports/sprsCompiler';
import { sha256HexPure } from '../src/utils/sha256Pure';

/** Stored SSP versions (#361) and SPRS submissions (#362): the two body validators, the view helpers, the pure SHA-256 and the wiring. No server. */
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

const root = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');

async function main() {
  console.log('--- SV-V: the stored version body ---');
  const base = { documentType: 'NIST_SP_800_18_SSP', contentSha256: 'a'.repeat(64), contentLength: 10 };
  const field = (raw: unknown): string | null => {
    const r = validateCreateSspVersion(raw);
    return r.ok ? null : r.field;
  };
  const ok = validateCreateSspVersion(base);
  assert(ok.ok && ok.value.fileFormat === null && ok.value.clientSprsScore === undefined && ok.value.contentLength === 10, 'SV-V1 a valid body is accepted: no format reads as null, no client score stays undefined', ok);
  assert(field({ ...base, contentSha256: 'A'.repeat(64) }) === 'contentSha256' && field({ ...base, contentSha256: 'a'.repeat(63) }) === 'contentSha256', 'SV-V2 the hash must be 64 lower-case hex characters');
  assert([0, -1, 1.5, '10', 2147483648].every((n) => field({ ...base, contentLength: n }) === 'contentLength'), 'SV-V3 the length must be a whole number from 1 to 2147483647');
  assert(field({ ...base, documentType: 'POAM' }) === 'documentType' && field({ ...base, fileFormat: 'pdf' }) === 'fileFormat', 'SV-V4 an unknown document type or file format is refused');
  const docx = validateCreateSspVersion({ ...base, fileFormat: 'docx' });
  assert(docx.ok && docx.value.fileFormat === 'docx', 'SV-V4b docx is a file format');
  assert([111, -204, '5', 1.5].every((n) => field({ ...base, clientSprsScore: n }) === 'clientSprsScore'), 'SV-V5 a client score outside -203 to 110, a string or a fraction is refused');
  const nullScore = validateCreateSspVersion({ ...base, clientSprsScore: null });
  assert(nullScore.ok && nullScore.value.clientSprsScore === null, 'SV-V5b a null client score is accepted');
  assert(field(null) === 'body' && field([]) === 'body' && field('x') === 'body', 'SV-V6 a body that is not an object is refused');

  console.log('\n--- SS-V: the submission body ---');
  const today = '2026-12-16';
  const sub = (raw: unknown) => validateCreateSprsSubmission(raw, today);
  const subField = (raw: unknown): string | null => {
    const r = sub(raw);
    return r.ok ? null : r.field;
  };
  const okSub = sub({ submittedOn: '2026-12-01', score: 88 });
  assert(okSub.ok && okSub.value.note === null && okSub.value.sspVersionNumber === null && okSub.value.score === 88, 'SS-V1 a valid body is accepted: no note and no version read as null', okSub);
  assert(['2026-02-30', '2026-12-18', '2016-12-31', 20261201, undefined].every((d) => subField({ submittedOn: d, score: 88 }) === 'submittedOn'), 'SS-V2 the date must be real, after 2016 and at most one day after today');
  assert(sub({ submittedOn: '2026-12-17', score: 88 }).ok && sub({ submittedOn: '2017-01-01', score: 88 }).ok, 'SS-V2b tomorrow (UTC) and 2017-01-01 are accepted');
  assert(subField({ submittedOn: '2026-12-01', score: 111 }) === 'score' && subField({ submittedOn: '2026-12-01', score: null }) === 'score' && subField({ submittedOn: '2026-12-01', score: '88' }) === 'score', 'SS-V3 the score must be a whole number from -203 to 110');
  assert(sub({ submittedOn: '2026-12-01', score: 110 }).ok && sub({ submittedOn: '2026-12-01', score: -203 }).ok, 'SS-V3b the range ends are accepted');
  const blank = sub({ submittedOn: '2026-12-01', score: 88, note: '   ' });
  assert(blank.ok && blank.value.note === null, 'SS-V4 a blank note reads as no note');
  const kept = sub({ submittedOn: '2026-12-01', score: 88, note: '  filed by the CISO  ' });
  assert(kept.ok && kept.value.note === 'filed by the CISO', 'SS-V4b a note is trimmed');
  assert(subField({ submittedOn: '2026-12-01', score: 88, note: 'x'.repeat(501) }) === 'note' && subField({ submittedOn: '2026-12-01', score: 88, note: 'a\u0000' }) === 'note' && subField({ submittedOn: '2026-12-01', score: 88, note: 5 }) === 'note', 'SS-V5 a note over 500 characters, with a control character or not text is refused');
  assert(sub({ submittedOn: '2026-12-01', score: 88, note: 'x'.repeat(500) }).ok, 'SS-V5b a note of exactly 500 characters is accepted');
  assert([0, 1.5, '1'].every((n) => subField({ submittedOn: '2026-12-01', score: 88, sspVersionNumber: n }) === 'sspVersionNumber'), 'SS-V6 a version number must be a whole number from 1');

  console.log('\n--- SV-W: the view helpers ---');
  const mk = (n: number, status: SspVersion['status']): SspVersion => ({
    id: `v${n}`, versionNumber: n, documentType: 'NIST_SP_800_18_SSP', fileFormat: null, frameworkId: 'CMMC_L2', baseline: null, scoping: [], controlCount: 110, contentSha256: 'a'.repeat(64), contentLength: 10,
    sprsScore: null, sprsStatus: null, poamLatestDate: null, poamOpenCount: 0, poamUndatedCount: 0,
    sectionReviews: [{ sectionId: 'identification', digest: 'd', reviewed: true, reviewId: 'r1' }, { sectionId: 'roles', digest: 'd', reviewed: false, reviewId: null }],
    generatedBy: 'A', generatedByUserId: 'u1', generatedByRole: 'TENANT_ADMIN', generatedAt: '2026-12-01T00:00:00.000Z', status, approvedBy: null, approvedByUserId: null, approvedAt: null, deletedBy: null, deletedAt: null,
  });
  const all = [mk(1, 'APPROVED'), mk(2, 'APPROVED'), mk(3, 'DRAFT'), mk(4, 'DELETED')];
  assert(all.map((v) => sspVersionDisplayStatus(v, all)).join() === 'SUPERSEDED,APPROVED,DRAFT,DELETED' && currentApprovedVersion(all)?.versionNumber === 2, 'SV-W1 an approved version with a later approved one is superseded; the current one is the highest approved');
  const early = [mk(1, 'APPROVED'), mk(2, 'DRAFT')];
  assert(sspVersionDisplayStatus(early[0], early) === 'APPROVED' && currentApprovedVersion([mk(1, 'DRAFT')]) === null, 'SV-W2 a draft does not supersede; no approved version means no current one');
  const draft = mk(5, 'DRAFT');
  const acts = (v: SspVersion, role: Parameters<typeof sspVersionActions>[1], archived = false) => JSON.stringify(sspVersionActions(v, role, archived));
  assert(acts(draft, 'TENANT_OWNER') === '{"canApprove":true,"canDelete":true}' && acts(draft, 'MSP_ADMIN') === '{"canApprove":true,"canDelete":true}', 'SV-W3 the owner level may approve and delete a draft');
  assert(acts(draft, 'TENANT_ADMIN') === '{"canApprove":false,"canDelete":true}', 'SV-W3b an admin may delete a draft but not approve it');
  assert(acts(draft, 'VIEWER') === '{"canApprove":false,"canDelete":false}' && acts(draft, 'ASSESSOR') === '{"canApprove":false,"canDelete":false}' && acts(draft, null) === '{"canApprove":false,"canDelete":false}', 'SV-W3c a read-only role or no role may do neither');
  assert(acts(mk(1, 'APPROVED'), 'TENANT_OWNER') === '{"canApprove":false,"canDelete":false}' && acts(mk(1, 'DELETED'), 'TENANT_OWNER') === '{"canApprove":false,"canDelete":false}' && acts(draft, 'TENANT_OWNER', true) === '{"canApprove":false,"canDelete":false}', 'SV-W3d an approved or deleted version, or an archived program, allows neither');
  const submission: SprsSubmission = { id: 's1', submittedOn: '2026-12-01', score: 88, sspVersionNumber: null, note: null, recordedBy: 'A', recordedByUserId: 'u1', recordedAt: '2026-12-01T00:00:00.000Z', voided: false, voidedBy: null, voidedAt: null };
  assert(sprsSubmissionActions(submission, 'TENANT_OWNER', false).canVoid && !sprsSubmissionActions(submission, 'TENANT_ADMIN', false).canVoid && !sprsSubmissionActions(submission, 'TENANT_OWNER', true).canVoid && !sprsSubmissionActions({ ...submission, voided: true }, 'TENANT_OWNER', false).canVoid, 'SV-W4 only the owner level may void, once, in a live program');
  const differing: CreateSspVersionResponse['sprs'] = { serverScore: 105, serverStatus: 'SCORED', clientScore: 100, differs: true };
  const cmp = sprsComparisonView(differing);
  assert(cmp.differs && cmp.serverText === formatSprsScore({ score: 105 }) && cmp.serverText === '+105' && cmp.clientText === '+100', 'SV-W5 the comparison words both scores with the SPRS format', cmp);
  const none = sprsComparisonView({ serverScore: null, serverStatus: 'NOT_SCORED', clientScore: null, differs: false });
  assert(!none.differs && none.serverText === formatSprsScore({ score: null }) && none.clientText === null, 'SV-W5b a score that cannot be calculated reads as Not Scored, and no client score reads as none', none);
  assert(JSON.stringify(sectionReviewCount(all[0])) === '{"reviewed":1,"total":2}', 'SV-W6 the sign-off count is read from the stored section reviews');

  console.log('\n--- SV-H: the digest and the pure SHA-256 ---');
  const abc = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
  const d1 = await sspDocumentDigest('abc');
  const d2 = await sspDocumentDigest('é');
  assert(d1.sha256 === abc && d1.length === 3 && d2.length === 2, 'SV-H1 the digest is the SHA-256 and the UTF-8 byte length of the text', { d1, d2 });
  assert(sha256HexPure(new Uint8Array(0)) === 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' && sha256HexPure(new TextEncoder().encode('abc')) === abc, 'SV-H2 the pure SHA-256 matches the known values for the empty input and abc');
  let seed = 12345;
  const next = (): number => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return seed >>> 24;
  };
  const mismatched: number[] = [];
  for (const n of [0, 1, 55, 56, 57, 63, 64, 65, 119, 120, 1000, 100000]) {
    const bytes = new Uint8Array(n);
    for (let i = 0; i < n; i++) bytes[i] = next();
    if (sha256HexPure(bytes) !== crypto.createHash('sha256').update(bytes).digest('hex')) mismatched.push(n);
  }
  assert(mismatched.length === 0, 'SV-H3 the pure SHA-256 equals node:crypto for the padding edge lengths and for 100000 bytes', mismatched);
  const text = 'Système de sécurité: 日本語 \u{1F512} <b>x</b>';
  const textBytes = new TextEncoder().encode(text);
  assert(sha256HexPure(textBytes) === crypto.createHash('sha256').update(textBytes).digest('hex'), 'SV-H4 the pure SHA-256 matches for a text with non-ASCII characters encoded as UTF-8');

  console.log('\n--- SV-S: the wiring ---');
  const api = read('server/routes/api.ts');
  assert(api.includes("router.use('/ssp-versions', authMiddleware, programContext, sspVersionsRouter);") && api.includes("router.use('/sprs-submissions', authMiddleware, programContext, sprsSubmissionsRouter);"), 'SV-S1 both routers are mounted behind authentication and the program context');
  assert(read('server/programs.ts').includes('__deleteProgramSspRecordsForMemory({ tenantId, programId: id })'), 'SV-S2 deleting a program clears its stored versions and submissions in memory mode');
  assert(read('server/programSummary.ts').split('poamTargetSummary(').length - 1 === 1, 'SV-S3 the program summary and the stored version share one POA&M computation');
  assert(/export (async )?function inProgramTx/.test(read('server/inventory/events.ts')), 'SV-S4 inProgramTx is exported once, from the inventory events module');
  const copies = ['server/assignments/assignmentsStore.ts', 'server/documents/programDocumentsStore.ts', 'server/inventory/programInventoryStore.ts'].filter((f) => /function inProgramTx/.test(read(f)));
  assert(copies.length === 0, 'SV-S4b no store keeps a private copy of inProgramTx', copies);
  const leaks = ['server/routes/sspVersions.ts', 'server/routes/sprsSubmissions.ts', 'server/sspVersions/store.ts'].flatMap((f) => read(f).split('\n').filter((l) => /console\./.test(l) && /note/i.test(l)).map((l) => `${f}: ${l.trim()}`));
  assert(leaks.length === 0, 'SV-S5 no console line in the two routes or the store mentions a note', leaks);

  console.log('\n================================================================');
  console.log(`📊 TEST RESULTS: ${passed} / ${total} TESTS PASSED (${Math.round((passed / total) * 100)}%)`);
  console.log('================================================================\n');
  process.exit(passed === total ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
