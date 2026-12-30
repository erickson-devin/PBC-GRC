import './testEnv';
import { SSP_TEST_VAULT } from './sspEnv';
import { spawnSync } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { isDeepStrictEqual } from 'util';
import JSZip from 'jszip';
import { makeDocx, makeDocxBody, makeInflatingPdf, makePdf, wp } from './sspFixtures';
import { server } from '../server/index';
import { firstProgram } from './programFixture';
import { NIST_ANCHOR_PREFIX_RE, chunkDocument, isAnchorLine } from '../server/ssp/chunk';
import { mapDocumentToControls, reflowPdfLines } from '../server/ssp/controlMapper';
import { classifyChildExit, detectDocumentKind, extractDocument, ExtractionError } from '../server/ssp/extract';
import { assertInflatedSize, extractWith } from '../server/ssp/extractCore';
import { mapDocumentIsolated } from '../server/ssp/mapDocument';
import { saveUploadedPolicy } from '../server/ssp/policyVault';
import { isJobActive, recoverStaleJobs } from '../server/ssp/runner';
import { commitReviewedSuggestions } from '../server/ssp/commit';
import { closeJobIfDecided, commitStaged, createJob, getJob, getStaged, listStaged, newId, replaceStaged, updateJob, updateStaged } from '../server/ssp/store';
import { listControlAssessmentEvents, readControlAssessments } from '../server/controlAssessments';
import { getFrameworkControls } from '../src/data/frameworks';
import { createProgram } from '../server/programs';

/**
 * SSP import, Phase 1: upload, extraction, chunking, regex control mapping, the staging area, and the review/commit rules.
 * The rule this suite exists to protect: an import NEVER changes a tenant's control answers by itself.
 */
const BASE = 'http://127.0.0.1:8080/api/v1';
process.env.PLATFORM_ADMIN_EMAILS = 'u_ssp_owner2@test.mil';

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

// ------------------------------------------------------------------------------------------------ fixtures

const SSP_LINES = [
  'System Security Plan - Acme Defense LLC',
  '1. ACCESS CONTROL',
  'AC.L1-3.1.1 Authorized Access Control',
  'Access to systems is limited to authorized users with MFA, and accounts are reviewed quarterly by the IT lead.',
  '3.1.2 Limit User Function Access',
  'Users are limited to the functions their role permits through RBAC groups. Quarterly access reviews are documented by the IT lead.',
  '2. IDENTIFICATION',
  'IA.L1-3.5.1 Identify Users',
  'Every user has a unique account in the directory and shared accounts are prohibited by policy and technical control.',
  'See also AC.L2-3.1.5 for least privilege.',
];

// ------------------------------------------------------------------------------------------------ http helpers

const jwt = (claims: Record<string, unknown>) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64')}.mock_pbc_signature`;
const person = (sub: string) => jwt({ sub, email: `${sub}@test.mil`, name: sub, roles: { tenant_unrelated: 'VIEWER' } });
type Json = Record<string, any>;

async function call(method: string, p: string, token: string | null, tenant?: string, body?: unknown, program?: string) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (tenant) headers['x-tenant-id'] = tenant;
  if (program) headers['x-program-id'] = program;
  const res = await fetch(`${BASE}${p}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json().catch(() => null)) as Json | null };
}

async function upload(token: string | null, tenant: string, file: { data: Buffer; name: string; type?: string } | null, fields: Record<string, string> = {}, program?: string) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  if (file) form.append('file', new Blob([new Uint8Array(file.data)], { type: file.type ?? 'application/octet-stream' }), file.name);
  const headers: Record<string, string> = { 'x-tenant-id': tenant };
  if (program) headers['x-program-id'] = program;
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}/tenants/${tenant}/ssp-imports`, { method: 'POST', headers, body: form });
  return { status: res.status, body: (await res.json().catch(() => null)) as Json | null };
}

async function waitReady(token: string, tenant: string, jobId: string, program?: string): Promise<Json> {
  for (let i = 0; i < 100; i++) {
    const job = (await call('GET', `/tenants/${tenant}/ssp-imports/${jobId}`, token, tenant, undefined, program)).body?.job as Json;
    if (job && ['READY_FOR_REVIEW', 'FAILED', 'COMMITTED'].includes(job.status)) return job;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('import did not finish');
}

const controlOf = async (token: string, tenant: string, id: string, framework = 'CMMC_L1') =>
  ((await call('GET', `/controls?framework=${framework}`, token, tenant)).body?.controls as Json[]).find((c) => c.id === id) as Json;

// ------------------------------------------------------------------------------------------------ tests

function unitTests() {
  console.log('--- Chunking ---');
  const text = SSP_LINES.join('\n');
  const chunks = chunkDocument(text);
  assert(chunks.every((c) => text.slice(c.start, c.end) === c.text), 'every chunk is exactly text[start..end] of the source');
  assert(chunks.map((c) => c.heading).join('|') === 'System Security Plan - Acme Defense LLC|1. ACCESS CONTROL|AC.L1-3.1.1 Authorized Access Control|3.1.2 Limit User Function Access|2. IDENTIFICATION|IA.L1-3.5.1 Identify Users', 'sections start at headings and control anchors; a sentence that only refers to a control is not one', chunks.map((c) => c.heading));
  const mid = chunkDocument('Overview\nBoundary protection is covered by 3.13.1 in the diagram.\nMore text.');
  assert(mid.length === 1 && mid[0].heading === 'Overview', 'a number in the middle of a sentence does not start a section');
  const dashed = chunkDocument('Plan\nAC.L1‑3.1.1 – Access\nText here.');
  assert(dashed.length === 2 && dashed[1].heading.startsWith('AC.L1'), 'typographic dashes in an identifier are still recognised', dashed.map((c) => c.heading));
  const pages = [{ page: 1, start: 0, end: 60 }, { page: 2, start: 61, end: text.length }];
  const paged = chunkDocument(text, pages);
  assert(paged[0].page === 1 && paged[paged.length - 1].page === 2, 'chunks carry the page they start on');
  const long = chunkDocument('3.1.1 Access\n' + ('Sentence about access. '.repeat(30) + '\n\n').repeat(6), [], { maxChars: 700 });
  assert(long.length > 3 && long.every((c) => c.text.length <= 700) && long.every((c) => c.heading === '3.1.1 Access'), 'an oversized section is split into pieces that keep its heading', long.map((c) => c.text.length));

  console.log('\n--- Regex control mapping ---');
  const l1 = mapDocumentToControls(text, [], 'CMMC_L1');
  const byId = new Map(l1.staged.map((s) => [s.controlId, s]));
  assert(l1.staged.length === 3 && ['AC.L1-3.1.1', 'AC.L1-3.1.2', 'IA.L1-3.5.1'].every((id) => byId.has(id)), 'finds the three described practices', l1.staged.map((s) => s.controlId));
  assert(byId.get('AC.L1-3.1.1')?.matchKind === 'CMMC_ID_SECTION' && byId.get('AC.L1-3.1.2')?.matchKind === 'NIST_NUMBER_SECTION', 'a CMMC identifier and a bare number are told apart');
  assert(byId.get('AC.L1-3.1.1')!.suggestedNotes.startsWith('Access to systems is limited'), 'the suggested notes are the section text without the label or title');
  assert(byId.get('AC.L1-3.1.1')!.confidence > byId.get('AC.L1-3.1.2')!.confidence, 'an explicit identifier is more confident than a bare number');
  assert(l1.staged.every((s) => s.sourceQuotes.length > 0 && s.sourceQuotes.every((q) => q.verified && text.slice(q.start, q.end) === q.quote)), 'every suggestion carries a source quote that is verbatim from the document');
  assert(!byId.get('AC.L1-3.1.1')!.sourceQuotes[0].quote.includes('3.1.2'), 'a source quote stops at the end of its section');
  assert(l1.unmapped.some((u) => u.reference === 'AC.L2-3.1.5' && u.reason === 'OUT_OF_SCOPE'), 'a practice of another level is reported as out of scope, not staged');
  assert(l1.coverage.totalControls === 17 && l1.coverage.foundControls === 3 && l1.coverage.missing.length === 14 && !l1.coverage.missing.includes('IA.L1-3.5.1'), 'coverage lists the in-scope practices the document never mentions');
  assert(l1.staged.every((s) => s.gapAnalysis.source === 'heuristic'), 'Phase 1 findings are labelled as simple automated checks');

  const l2 = mapDocumentToControls(text, [], 'CMMC_L2');
  assert(l2.coverage.totalControls === 110 && l2.staged.length === 4 && l2.staged.find((s) => s.controlId === 'AC.L2-3.1.5')?.matchKind === 'MENTION' && !l2.unmapped.some((u) => u.reference === 'AC.L2-3.1.5'), 'the same document mapped to Level 2 sees 110 practices, and AC.L2-3.1.5 is now in scope (a mention)');
  assert(JSON.stringify(mapDocumentToControls(text, [], 'CMMC_L2')) === JSON.stringify(l2), 'mapping is deterministic');
  const l2ids = new Set(getFrameworkControls('CMMC_L2').map((c) => c.id));
  assert(l2.staged.every((s) => l2ids.has(s.controlId)), 'only real catalog control ids are ever staged');

  const mention = mapDocumentToControls('Intro\nThe boundary is described under AC.L1-3.1.20 in the appendix diagram.\nEnd', [], 'CMMC_L1');
  assert(mention.staged.length === 1 && mention.staged[0].matchKind === 'MENTION' && mention.staged[0].gapAnalysis.gaps[0]?.missingElement === 'Implementation description', 'a reference with no section of its own is a mention with a gap');
  // PDF line wraps are not paragraph breaks
  assert(reflowPdfLines('All employees sign in with MFA.\nGuest accounts are disabled at the directory\nlevel.\n\nSecond paragraph.') === 'All employees sign in with MFA. Guest accounts are disabled at the directory level.\n\nSecond paragraph.', 'reflow joins the lines of a paragraph and keeps paragraph breaks');
  const pdfText = 'Plan\nAC.L1-3.1.1 Authorized Access Control\nAccess is limited to authorized users and\nreviewed every quarter by the IT lead.';
  const fromPdfPages = mapDocumentToControls(pdfText, [{ page: 1, start: 0, end: pdfText.length }], 'CMMC_L1').staged[0];
  const fromDocxNoPages = mapDocumentToControls(pdfText, [], 'CMMC_L1').staged[0];
  assert(!fromPdfPages.suggestedNotes.includes('\n') && fromDocxNoPages.suggestedNotes.includes('\n'), 'notes from a PDF are reflowed, notes from a DOCX (one paragraph per line) are not');
  assert(fromPdfPages.sourceQuotes.every((q) => pdfText.slice(q.start, q.end) === q.quote), 'but quotations stay exactly the document\'s text, line breaks included');
  const none = mapDocumentToControls('Nothing relevant here at all, only prose.', [], 'CMMC_L1');
  assert(none.staged.length === 0 && none.coverage.foundControls === 0 && none.coverage.missing.length === 17, 'a document that names no control stages nothing');
  const fake = mapDocumentToControls('Plan\nAC.L2-3.1.99 Imaginary Practice\nSome text.', [], 'CMMC_L2');
  assert(fake.staged.length === 0 && fake.unmapped[0]?.reason === 'NOT_IN_CATALOG', 'an identifier that is not in the catalog is reported, never staged');
}

let REAL_PDF: Buffer; // set by extractionTests, reused by isolationTests

async function extractionTests() {
  console.log('\n--- Extraction ---');
  const pdf = makePdf([SSP_LINES.slice(0, 5), SSP_LINES.slice(5)]);
  const docx = await makeDocx(SSP_LINES);
  assert((await detectDocumentKind(pdf))?.kind === 'pdf' && (await detectDocumentKind(docx))?.kind === 'docx', 'PDF and DOCX are recognised from their bytes');
  assert((await detectDocumentKind(Buffer.from('just text, named .pdf')) ) === null && (await detectDocumentKind(Buffer.from('MZ\x90\x00\x03'))) === null, 'anything else (text, executables) is refused');
  const fromPdf = await extractDocument(pdf, 'pdf');
  assert(fromPdf.pageCount === 2 && fromPdf.pages.length === 2 && fromPdf.text.includes('AC.L1-3.1.1 Authorized Access Control'), 'a PDF yields its text and page spans', fromPdf.text.slice(0, 80));
  const mappedPdf = mapDocumentToControls(fromPdf.text, fromPdf.pages, 'CMMC_L1');
  assert(mappedPdf.staged.length === 3 && mappedPdf.staged.some((s) => s.sourceQuotes[0]?.page === 2), 'mapping a PDF works and records page numbers', mappedPdf.staged.map((s) => s.controlId + '@' + s.sourceQuotes[0]?.page));
  const fromDocx = await extractDocument(docx, 'docx');
  assert(fromDocx.text.includes('3.1.2 Limit User Function Access') && fromDocx.pageCount === 0, 'a DOCX yields its text');
  assert(mapDocumentToControls(fromDocx.text, [], 'CMMC_L1').staged.length === 3, 'mapping a DOCX works');
  // A real-world SSP (a demo plan for this platform): labels written as "AC.L2-3.1.1 -" and as a bare "3.1.2 -", a body that
  // begins "Implementation:", lines wrapped at the page edge, and a heading with no text under it at the end of page 1.
  const REAL_PAGE_1 = [
    'System Security Plan (SSP)',
    'Organization: Pitch Black Cyber System Name: Event Horizon Enclave Framework: CMMC',
    '2.0 Level 2 / NIST 800-171',
    '1. System Environment',
    'The Event Horizon Enclave is an isolated, on-premise infrastructure environment used to',
    'process and store Controlled Unclassified Information (CUI). The boundary includes local',
    'Unraid servers, PostgreSQL databases, and authorized endpoint devices.',
    '2. Access Control (AC)',
    'AC.L2-3.1.1 - Authorized Access Control',
    'Implementation: All Pitch Black Cyber employees authenticate to the enclave using Entra ID',
    'with phishing-resistant MFA. Guest accounts are strictly prohibited and disabled at the directory',
    'level. Non-interactive service accounts are managed by the IT administration team and their',
    'credentials are automatically rotated every 90 days.',
    '3.1.2 - Transaction and Function Control',
    'Implementation: Role-Based Access Control (RBAC) is implemented via Entra ID security',
    'groups. Users are assigned to specific security groups based on their authorized job functions',
    '(e.g., Engineering, Assessors, Administrators). The system enforces the principle of least',
    'privilege by ensuring users can only access the specific database tables and UI views required',
    'for their documented role.',
    '3. Audit and Accountability (AU)',
    'AU.L2-3.3.1 - System Auditing',
    'Implementation: The Event Horizon platform logs all user login attempts, failed authentication',
    "events, and application crashes. These logs are stored locally on the Unraid host server's NVMe",
    'cache drive and are retained for a period of 7 days before being automatically overwritten to',
    'save disk space.',
    '4. Incident Response (IR)',
  ];
  const REAL_PAGE_2 = [
    'IR.L2-3.6.1 - Incident Handling',
    'Implementation: We have a general incident response policy documented on the company',
    'intranet wiki. New employees are told during onboarding to email the standard IT helpdesk if',
    'they see a virus or something suspicious on their workstation.',
  ];
  REAL_PDF = makePdf([REAL_PAGE_1, REAL_PAGE_2]);
  const real = await extractDocument(REAL_PDF, 'pdf');
  const realMap = mapDocumentToControls(real.text, real.pages, 'CMMC_L2');
  const realIds = realMap.staged.map((x) => x.controlId).join();
  assert(realIds === 'AC.L1-3.1.1,AC.L1-3.1.2,AU.L2-3.3.1,IR.L2-3.6.1', 'the real SSP yields exactly its four controls against Level 2, and nothing else', realIds);
  assert(realMap.staged.every((x) => x.matchKind !== 'MENTION' && x.sourceQuotes.every((q) => q.verified && real.text.slice(q.start, q.end) === q.quote)), 'each is a section (not a mention) with a verbatim quotation');
  const realNotes = new Map(realMap.staged.map((x) => [x.controlId, x.suggestedNotes]));
  assert(!realNotes.get('AC.L1-3.1.1')!.includes('\n') && /^Implementation: All Pitch Black Cyber employees authenticate to the enclave using Entra ID with phishing-resistant MFA\./.test(realNotes.get('AC.L1-3.1.1')!), 'the notes read as paragraphs: the PDF\'s line wraps are gone', realNotes.get('AC.L1-3.1.1'));
  assert(/directory level\. Non-interactive/.test(realNotes.get('AC.L1-3.1.1')!) && /^Implementation: Role-Based Access Control \(RBAC\)/.test(realNotes.get('AC.L1-3.1.2')!), 'a wrapped sentence is rejoined ("directory level.") and the bare "3.1.2 -" section is found');
  assert(realMap.staged.find((x) => x.controlId === 'IR.L2-3.6.1')!.sourceQuotes[0].page === 2 && realMap.staged.find((x) => x.controlId === 'AU.L2-3.3.1')!.sourceQuotes[0].page === 1, 'page numbers are right (the last control is on page 2)');
  assert(realMap.coverage.totalControls === 110 && realMap.coverage.foundControls === 4 && realMap.unmapped.length === 0, 'coverage: 4 of 110 found, no stray references');

  const blank = await extractDocument(makePdf([['', '']]), 'pdf').then(() => null, (e) => e);
  assert(blank instanceof ExtractionError && blank.code === 'no_text', 'a PDF with no text layer (a scan) is reported as needing OCR', blank?.message);
  const corrupt = await extractDocument(Buffer.from('%PDF-1.4\nthis is not a pdf'), 'pdf').then(() => null, (e) => e);
  assert(corrupt instanceof ExtractionError, 'a corrupt PDF fails cleanly instead of crashing the server', corrupt?.code);
  const notZip = await extractDocument(Buffer.from('PK\x03\x04garbage'), 'docx').then(() => null, (e) => e);
  assert(notZip instanceof ExtractionError, 'a corrupt DOCX fails cleanly', notZip?.code);

  await inflationTests();
}

/** What a .docx may unpack to (#473). The padding is an XML comment on purpose: visible text would already hit the text limit. */
async function inflationTests() {
  const MB = 1024 * 1024;
  const small = SSP_LINES.map(wp).join('');
  const pad = (n: number) => `<!--${'x'.repeat(n)}-->`;
  const plainText = (await extractDocument(await makeDocxBody(small), 'docx')).text;
  const read = (data: Buffer, maxInflatedBytes?: number) =>
    extractDocument(data, 'docx', { maxInflatedBytes }).then((r) => r.text, (e) => (e instanceof ExtractionError ? e.code : String(e)));
  // the size the archive declares for its LAST entry, rewritten in the central directory
  const declare = (data: Buffer) => {
    data.writeUInt32LE(10, data.lastIndexOf(Buffer.from('PK\x01\x02', 'latin1')) + 24);
    return data;
  };
  const withEntries = async (entries: Array<[string, Buffer]>) => {
    const zip = await JSZip.loadAsync(await makeDocxBody(small));
    for (const [name, data] of entries) zip.file(name, data);
    return zip.generateAsync({ type: 'nodebuffer' });
  };

  const padded = await makeDocxBody(pad(8 * MB) + small, { compress: true });
  const refused = await read(padded, MB);
  assert(padded.length < MB && refused === 'too_large', 'a small DOCX that unpacks past the limit is refused as too large', [padded.length, refused.slice(0, 40)]);
  assert((await read(padded)) === plainText, 'under the default limit the same file reads exactly as the unpadded one');
  const lying = await read(declare(await makeDocxBody(pad(2 * MB) + small, { compress: true })), MB);
  assert(lying === 'too_large', 'a declared size that says 10 bytes does not get an entry past the limit', lying.slice(0, 40));
  const media = await read(await withEntries([1, 2, 3].map((n) => [`word/media/${n}.bin`, Buffer.alloc(400 * 1024)] as [string, Buffer])), MB);
  assert(media === 'too_large', 'the limit is on all entries together, not on one', media.slice(0, 40));
  const odd = await read(declare(await withEntries([['word/media/x.bin', Buffer.alloc(1024)]])));
  assert(odd === plainText, 'a wrong declared size on an entry the text does not need changes nothing', odd.slice(0, 40));

  const bomb = new JSZip();
  bomb.file('zeros.bin', Buffer.alloc(64 * MB));
  const loaded = await JSZip.loadAsync(await bomb.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
  let seen = 0;
  const entry = loaded.files['zeros.bin'] as any;
  const internalStream = entry.internalStream.bind(entry);
  entry.internalStream = (type: string) => internalStream(type).on('data', (chunk: Uint8Array) => (seen += chunk.length));
  const stopped = await assertInflatedSize(loaded, MB).then(() => null, (e: Error) => e.message);
  await new Promise((r) => setTimeout(r, 100));
  assert(stopped === 'too_much_inflated' && seen > MB && seen <= 18 * MB, 'the inflation stops at the limit instead of running to the end of the entry', [stopped, seen]);
}

const health = async () => (await fetch(`${BASE}/health`)).status;

/** Runs fn with the extraction test hook set (and optionally NODE_ENV changed); both are always restored. */
async function withHook<T>(mode: string | null, fn: () => Promise<T>, nodeEnv?: string): Promise<T> {
  const savedEnv = process.env.NODE_ENV;
  const savedMode = process.env.SSP_EXTRACT_TEST_MODE;
  try {
    if (nodeEnv) process.env.NODE_ENV = nodeEnv;
    if (mode) process.env.SSP_EXTRACT_TEST_MODE = mode;
    else delete process.env.SSP_EXTRACT_TEST_MODE;
    return await fn();
  } finally {
    process.env.NODE_ENV = savedEnv;
    if (savedMode === undefined) delete process.env.SSP_EXTRACT_TEST_MODE;
    else process.env.SSP_EXTRACT_TEST_MODE = savedMode;
  }
}

const outcome = (p: Promise<unknown>) => p.then(() => null, (e) => e as ExtractionError);

async function isolationTests() {
  console.log('\n--- Extraction runs in a child process ---');
  const heap = 'FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory';
  assert(classifyChildExit(null, 'SIGSEGV', '') === 'crashed', 'a SIGSEGV is a crash');
  assert(classifyChildExit(null, 'SIGABRT', '') === 'crashed', 'a SIGABRT is a crash');
  assert(classifyChildExit(3221225477, null, '') === 'crashed', 'a Windows access violation (0xC0000005) is a crash');
  assert(classifyChildExit(3221226505, null, '') === 'crashed', 'a Windows fail-fast (0xC0000409) is a crash');
  assert(classifyChildExit(134, null, '') === 'crashed', 'exit code 134 (abort) is a crash');
  assert(classifyChildExit(139, null, '') === 'crashed', 'exit code 139 (segfault) is a crash');
  assert(classifyChildExit(0, null, '') === 'crashed', 'exiting 0 without an answer is a crash');
  assert(classifyChildExit(1, null, '') === 'crashed', 'any other non-zero exit without an answer is a crash');
  assert(classifyChildExit(70, null, '') === 'parse_failed', 'the child\'s own "uncaught" exit (70) is an unreadable document');
  assert(classifyChildExit(null, 'SIGABRT', heap) === 'parse_failed', 'running out of memory (signal) is an unreadable document, not a crash');
  assert(classifyChildExit(134, null, heap) === 'parse_failed', 'running out of memory (exit code) is an unreadable document, not a crash');
  assert(classifyChildExit(null, 'SIGKILL', 'memory_limit\n') === 'too_large', 'a child that stopped itself at its memory ceiling is a document that is too large');
  assert(classifyChildExit(null, 'SIGKILL', '') === 'crashed', '... and without that marker a killed child is a crash');

  const pdf = makePdf([SSP_LINES.slice(0, 5), SSP_LINES.slice(5)]);
  const docx = await makeDocx(SSP_LINES);
  const realPdf = REAL_PDF;
  const core = (data: Buffer, kind: 'pdf' | 'docx') => extractWith({ kind, data: new Uint8Array(data), maxPages: 500, maxChars: 5_000_000, maxZipEntries: 2000, maxInflatedBytes: 200 * 1024 * 1024 });
  for (const [label, data, kind] of [['PDF', pdf, 'pdf'], ['DOCX', docx, 'docx'], ['two-page SSP', realPdf, 'pdf']] as const) {
    const viaChild = JSON.stringify(await extractDocument(data, kind));
    assert(viaChild === JSON.stringify(await core(data, kind)), `the ${label} read in the child is identical to the same read in-process`);
  }

  const abort = await withHook('abort', () => outcome(extractDocument(pdf, 'pdf')));
  assert(abort instanceof ExtractionError && abort.code === 'crashed' && /stopped unexpectedly/.test(abort.message), 'a child that aborts is reported as crashed', abort?.code);
  assert((await health()) === 200, 'the server is still healthy after the child aborted');
  if (process.platform === 'win32') {
    assert(classifyChildExit(3221225477, null, '') === 'crashed', 'a segmentation fault (POSIX only here) is a crash: Windows access violation code');
  } else {
    const segv = await withHook('segv', () => outcome(extractDocument(pdf, 'pdf')));
    assert(segv instanceof ExtractionError && segv.code === 'crashed', 'a child killed by SIGSEGV is reported as crashed', segv?.code);
  }
  const thrown = await withHook('throw', () => outcome(extractDocument(pdf, 'pdf')));
  assert(thrown instanceof ExtractionError && thrown.code === 'parse_failed', 'an uncaught exception in the child is an unreadable document', thrown?.code);
  assert((await health()) === 200, 'the server is still healthy after an uncaught exception in the child');
  const rejected = await withHook('reject', () => outcome(extractDocument(pdf, 'pdf')));
  assert(rejected instanceof ExtractionError && rejected.code === 'parse_failed', 'an unhandled rejection in the child is an unreadable document', rejected?.code);

  let hung: import('child_process').ChildProcess | undefined;
  const timedOut = await withHook('hang', () => outcome(extractDocument(pdf, 'pdf', { timeoutMs: 1500, onSpawn: (c) => { hung = c; } })));
  assert(timedOut instanceof ExtractionError && timedOut.code === 'timeout', 'a child that never answers is stopped by the timeout', timedOut?.code);
  if (hung && hung.exitCode === null && hung.signalCode === null) {
    await Promise.race([new Promise((r) => hung!.once('exit', r)), new Promise((r) => setTimeout(r, 10_000))]);
  }
  let alive = true;
  try {
    process.kill(hung!.pid!, 0);
  } catch {
    alive = false;
  }
  assert(!alive, 'the timed-out child does not survive');

  const oom = await withHook('oom', () => outcome(extractDocument(pdf, 'pdf', { memoryMb: 128 })));
  assert(oom instanceof ExtractionError && oom.code === 'parse_failed', 'a child that exhausts its memory cap is an unreadable document', oom?.code);
  assert((await health()) === 200, 'the server is still healthy after the child ran out of memory');

  const silent = await withHook('exit0', () => outcome(extractDocument(pdf, 'pdf')));
  assert(silent instanceof ExtractionError && silent.code === 'crashed', 'a child that exits 0 without answering is reported as crashed', silent?.code);

  let spawned: import('child_process').ChildProcess | undefined;
  const plain = await withHook(null, () => extractDocument(pdf, 'pdf', { onSpawn: (c) => { spawned = c; } }));
  for (let i = 0; i < 50 && spawned!.exitCode === null && spawned!.signalCode === null; i++) await new Promise((r) => setTimeout(r, 100));
  assert(plain.pageCount === 2 && (spawned!.exitCode !== null || spawned!.signalCode !== null), 'a normal read resolves and its child is gone within 5 s');

  const expected = JSON.stringify(await extractDocument(pdf, 'pdf'));
  const prod = await withHook('abort', () => extractDocument(pdf, 'pdf').then((r) => JSON.stringify(r), (e) => `rejected:${e.code}`), 'production');
  assert(prod === expected, 'outside NODE_ENV=test the failure hook is ignored (production)', prod);
  const dev = await withHook('abort', () => extractDocument(pdf, 'pdf').then((r) => JSON.stringify(r), (e) => `rejected:${e.code}`), 'development');
  assert(dev === expected, 'outside NODE_ENV=test the failure hook is ignored (development)', dev);

  console.log('\n--- A document that unpacks to far more than it holds is stopped (#481) ---');
  const line = 'Access to systems is limited to authorized users.';
  const small = await extractDocument(await makeInflatingPdf(line, 1), 'pdf');
  assert(small.text === line, 'a small compressed PDF is read normally', small.text);
  const bomb = await makeInflatingPdf(line, 512);
  const started = Date.now();
  const stoppedAt = await outcome(extractDocument(bomb, 'pdf', { rssLimitMb: 600 }));
  const ms = Date.now() - started;
  console.log(`  stopped after ${ms} ms`);
  assert(bomb.length < 1024 * 1024 && stoppedAt instanceof ExtractionError && stoppedAt.code === 'too_large' && /too large/.test(stoppedAt.message) && ms < 30_000, 'a PDF under 1 MB that inflates to 512 MB is refused as too large', { bytes: bomb.length, code: stoppedAt?.code, ms });
  assert((await health()) === 200, 'the server is still healthy after the reader was stopped');
}

// The wide label prefix as it was written before #468 (exponential on a long line that does not match): the reference that
// the current one must agree with. Only ever run on short lines.
const FAMILY_CODES = 'AC|AT|AU|CM|IA|IR|MA|MP|PS|PE|RA|CA|SC|SI';
const FAMILY_NAMES =
  'Access Control|Awareness and Training|Audit and Accountability|Configuration Management|Identification and Authentication|Incident Response|Maintenance|Media Protection|Personnel Security|Physical Protection|Risk Assessment|Security Assessment|System and Communications Protection|System and Information Integrity';
const OLD_WIDE_PREFIX_RE = new RegExp(
  `^[\\s|•*\\-·▪◦●■□☐☑☒✓✔>]*(?:(?:(?:security\\s+)?(?:requirement|control|practice)(?:\\s+(?:id|no\\.?|number|#))?\\s*[:#-]?\\s*|(?:nist\\s+)?(?:sp\\s+)?800-171(?:\\s+r(?:ev\\.?)?\\s?2)?\\s*[:#-]?\\s*|(?:${FAMILY_CODES})(?:[.\\- ]?L[12])?[.\\- ]?\\s*|(?:${FAMILY_NAMES})\\s*[:#-]?\\s*)[\\s|•*\\-·▪◦●■□☐☑☒✓✔>:]*)*$`,
  'i'
);

/** Short label-like lines, the same on every run. */
function labelLines(count: number): string[] {
  const tokens = [
    ' ', ' ', ' ', '  ', '\t', '|', '-', '*', '•', '·', '>', ':', '#', '.', '☐',
    'control', 'Requirement', 'practice', 'security', 'id', 'no.', 'no', 'number', 'nist', 'sp', '800-171', 'r', 'rev. 2', 'rev', '2',
    'AC', 'ac', 'SI', 'PE', 'L1', 'L2', 'Access Control', 'Incident Response', 'Maintenance',
    'x', 'see', 'the', ',', '(', 'IDs',
  ];
  let seed = 468;
  const next = (n: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  return Array.from({ length: count }, () => {
    let prefix = '';
    const wanted = 1 + next(12);
    for (let i = 0; i < wanted && prefix.length < 32; i++) prefix += tokens[next(tokens.length)] + (next(2) ? ' ' : '');
    return `${prefix} 3.1.1`;
  });
}

async function slowDocumentTests() {
  console.log('\n--- A slow document cannot block the server (#468) ---');
  // In a child with a kill timer: if the pattern backtracked again, this line would hang the suite instead of failing it
  const chunkUrl = new URL('../server/ssp/chunk.ts', import.meta.url).href;
  const script = `const { isAnchorLine } = await import(${JSON.stringify(chunkUrl)}); const t = performance.now(); const anchor = isAnchorLine('AC '.repeat(28) + 'x 3.1.1'); process.stdout.write(JSON.stringify({ anchor, ms: performance.now() - t }));`;
  const run = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], { encoding: 'utf8', timeout: 30_000 });
  const timed = run.status === 0 ? (JSON.parse(run.stdout) as { anchor: boolean; ms: number }) : null;
  assert(timed?.anchor === false && timed.ms < 2000, 'a line of repeated labels that does not match is rejected quickly', timed ?? { status: run.status, signal: run.signal });

  for (const line of ['Access Control 3.1.1', 'AC 3.1.1', 'AC.L2 - 3.1.1', 'Security Requirement ID: 3.1.1', 'NIST SP 800-171 Rev. 2 3.1.1']) {
    assert(isAnchorLine(line), `"${line}" still starts a section`);
  }

  let wideOnly = 0;
  let rejected = 0;
  const differences: string[] = [];
  for (const raw of labelLines(6000)) {
    const line = raw.trim();
    const before = line.slice(0, line.lastIndexOf('3.1.1'));
    const narrow = NIST_ANCHOR_PREFIX_RE.test(before);
    const expected = narrow || OLD_WIDE_PREFIX_RE.test(before);
    if (!expected) rejected++;
    else if (!narrow) wideOnly++;
    if (isAnchorLine(line) !== expected) differences.push(line);
  }
  assert(wideOnly > 300 && rejected > 300, 'the generated lines exercise both answers of the wide prefix', { wideOnly, rejected });
  assert(differences.length === 0, 'the rewritten pattern accepts exactly the lines the old one did', differences.slice(0, 5));

  const nist53Text = ['AC-2 Account Management', 'Accounts are reviewed every quarter by the system owner.', 'AC-2(1) Automated Account Management', 'The directory disables inactive accounts after 35 days.'].join('\n');
  const real = await extractDocument(REAL_PDF, 'pdf');
  const cases = [
    { text: SSP_LINES.join('\n'), pages: [], framework: 'CMMC_L1', baseline: null, refStyle: 'cmmc' },
    { text: real.text, pages: real.pages, framework: 'CMMC_L2', baseline: null, refStyle: 'cmmc' },
    { text: nist53Text, pages: [], framework: 'NIST_800_53_REV5', baseline: 'MODERATE', refStyle: 'nist53' },
  ] as const;
  for (const c of cases) {
    const chunks = chunkDocument(c.text, c.pages, { refStyle: c.refStyle });
    const inProcess = { chunkCount: chunks.length, rules: mapDocumentToControls(c.text, c.pages, c.framework, chunks, c.baseline) };
    const isolated = await mapDocumentIsolated({ ...c, pages: [...c.pages] });
    assert(inProcess.rules.staged.length > 0 && isDeepStrictEqual(isolated, inProcess), `the ${c.framework} mapping made in the child is identical to the same mapping in-process`);
  }

  const slow = { text: `3.1.1 a${' '.repeat(400_000)}x`, pages: [], framework: 'CMMC_L1' as const, baseline: null, refStyle: 'cmmc' as const };
  let ticks = 0;
  const ticker = setInterval(() => ticks++, 100);
  const stopped = await outcome(mapDocumentIsolated(slow, { timeoutMs: 1500 }));
  clearInterval(ticker);
  assert(stopped instanceof ExtractionError && stopped.code === 'timeout' && /took too long/.test(stopped.message), 'a document that keeps the rules busy is stopped by the timeout', stopped?.code);
  assert(ticks >= 5, 'the event loop stayed responsive while it was being mapped', ticks);
  const killed = await outcome(mapDocumentIsolated(slow, { onSpawn: (c) => c.kill('SIGKILL') }));
  assert(killed instanceof ExtractionError && killed.code === 'crashed' && /could not be mapped/.test(killed.message), 'a mapping process that dies is reported as crashed', killed?.code);
  // every Node process is over 1 MB, so the watchdog stops the child while the rules are still busy
  const over = await outcome(mapDocumentIsolated(slow, { rssLimitMb: 1 }));
  assert(over instanceof ExtractionError && over.code === 'too_large', 'a mapping process over its memory ceiling is stopped and the document refused as too large', over?.code);

  console.log('\n--- An interrupted import is not restarted for ever (#468) ---');
  const scope = { tenantId: 'tenant_ssp_recovery', programId: 'prog_ssp_recovery' };
  const pdf = makePdf([SSP_LINES]);
  const staleJob = async (attempt: number) => {
    const id = newId('sspj');
    const stored = await saveUploadedPolicy(scope.tenantId, id, 'ssp.pdf', pdf);
    await createJob({ id, ...scope, createdBy: 'u_ssp_owner', createdByUserId: null, fileName: 'ssp.pdf', mimeType: 'application/pdf', fileSize: pdf.length, fileSha256: '', framework: 'CMMC_L1', storedProvider: stored.provider, storedPath: stored.path, analyzer: 'regex-v1' });
    return (await updateJob(scope, id, { status: 'ANALYZING', startedAt: new Date(Date.now() - 10 * 60_000).toISOString(), stageProgress: { stage: 'Mapping to controls', attempt } }))!;
  };

  const spent = await staleJob(3);
  recoverStaleJobs([spent], scope);
  const ended = await getJob(scope, spent.id);
  assert(!isJobActive(spent.id) && ended?.status === 'FAILED' && ended.error === 'The import was interrupted more than once and was stopped. Upload the document again.', 'a job already started three times is FAILED instead of being started again', ended);

  const again = await staleJob(1);
  await withHook('abort', async () => {
    recoverStaleJobs([again], scope);
    assert(isJobActive(again.id), 'a job started once is queued again');
    for (let i = 0; i < 100 && isJobActive(again.id); i++) await new Promise((r) => setTimeout(r, 100));
  });
  const restarted = await getJob(scope, again.id);
  assert(restarted?.stageProgress.attempt === 2, 'and the new start is counted', restarted?.stageProgress);
}

async function apiTests() {
  await new Promise((r) => setTimeout(r, 500));
  const owner = person('u_ssp_owner');
  const assessor = person('u_ssp_assessor');
  const viewer = person('u_ssp_viewer');
  const stranger = person('u_ssp_stranger');
  const l2owner = person('u_ssp_owner2'); // a platform administrator (see PLATFORM_ADMIN_EMAILS above)

  const tenant = (await call('POST', '/tenants', owner, undefined, { name: 'SSP Org' })).body?.tenant?.id as string;
  for (const [tok, role, sub] of [[assessor, 'ASSESSOR', 'u_ssp_assessor'], [viewer, 'VIEWER', 'u_ssp_viewer']] as const) {
    await call('POST', `/tenants/${tenant}/members`, owner, tenant, { userId: sub, email: `${sub}@test.mil`, role });
    void tok;
  }
  const otherTenant = (await call('POST', '/tenants', stranger, undefined, { name: 'Other Org' })).body?.tenant?.id as string;
  const l2tenant = (await call('POST', '/tenants', l2owner, undefined, { name: 'L2 Org', primaryFramework: 'CMMC_L2', enabledFrameworks: ['CMMC_L1', 'CMMC_L2'] })).body?.tenant?.id as string;
  // a tenant starts with no program: the first one is its organization default
  await firstProgram(tenant);
  await firstProgram(otherTenant);
  await firstProgram(l2tenant, 'CMMC_L2');
  const root = (t: string) => `/tenants/${t}/ssp-imports`;

  console.log('\n--- Access and capabilities ---');
  const capOwner = await call('GET', `${root(tenant)}/capabilities`, owner, tenant);
  assert(capOwner.status === 200 && capOwner.body?.canUpload === true && capOwner.body?.canCommit === true && capOwner.body?.ai === false, 'an owner can upload and commit; the analyzer is not AI in Phase 1', capOwner.body);
  assert(JSON.stringify(capOwner.body?.frameworks) === '["CMMC_L1"]', 'a Level 1 tenant is offered Level 1 only');
  assert(JSON.stringify((await call('GET', `${root(l2tenant)}/capabilities`, l2owner, l2tenant)).body?.frameworks) === '["CMMC_L1","CMMC_L2"]', 'a Level 2 tenant is offered both');
  const capAssessor = await call('GET', `${root(tenant)}/capabilities`, assessor, tenant);
  assert(capAssessor.status === 200 && capAssessor.body?.canUpload === false && capAssessor.body?.canCommit === false, 'an assessor can look but not upload or commit');
  assert((await call('GET', root(tenant), viewer, tenant)).status === 403, 'a viewer sees nothing of the imports (403)');
  assert((await call('GET', root(tenant), null, tenant)).status === 401, 'no session: 401');
  assert((await call('GET', root(tenant), stranger, tenant)).status === 403, 'a person from another tenant is refused (403)');

  console.log('\n--- Upload hardening ---');
  const pdf = makePdf([SSP_LINES.slice(0, 5), SSP_LINES.slice(5)]);
  assert((await upload(owner, tenant, null, { framework: 'CMMC_L1' })).status === 400, 'no file: 400');
  assert((await upload(owner, tenant, { data: pdf, name: 'ssp.pdf' }, {})).status === 400, 'no framework: 400');
  assert((await upload(owner, tenant, { data: pdf, name: 'ssp.pdf' }, { framework: 'SOC_2_TYPE_II' })).status === 400, 'a framework the import does not support: 400');
  const notEnabled = await upload(owner, tenant, { data: pdf, name: 'ssp.pdf' }, { framework: 'CMMC_L2' });
  assert(notEnabled.status === 403 && notEnabled.body?.code === 'framework_not_enabled', 'a framework outside the tenant\'s program is refused (403)', notEnabled.body);
  const disguised = await upload(owner, tenant, { data: Buffer.from('MZ not really a document'), name: 'ssp.pdf', type: 'application/pdf' }, { framework: 'CMMC_L1' });
  assert(disguised.status === 415, 'a file named .pdf that is not a PDF is refused by its content (415)');
  assert((await upload(assessor, tenant, { data: pdf, name: 'ssp.pdf' }, { framework: 'CMMC_L1' })).status === 403, 'an assessor cannot upload (403)');
  assert((await upload(viewer, tenant, { data: pdf, name: 'ssp.pdf' }, { framework: 'CMMC_L1' })).status === 403, 'a viewer cannot upload (403)');
  const huge = await upload(owner, tenant, { data: Buffer.alloc(51 * 1024 * 1024, 1), name: 'big.pdf' }, { framework: 'CMMC_L1' });
  assert(huge.status === 413, 'a file over 50 MB is refused (413)', huge.status);
  assert(((await call('GET', root(tenant), owner, tenant)).body?.jobs ?? []).length === 0, 'none of the refused uploads left a job behind');

  console.log('\n--- A PDF end to end ---');
  const up = await upload(owner, tenant, { data: pdf, name: '../../etc/My SSP.pdf', type: 'application/pdf' }, { framework: 'CMMC_L1' });
  assert(up.status === 202 && /^sspj_/.test(up.body?.job?.id), 'an upload is accepted (202) and becomes a job', up.body);
  const jobId = up.body?.job?.id as string;
  assert(up.body?.job?.fileName === 'My SSP.pdf', 'the file name is reduced to its base name (no path)', up.body?.job?.fileName);
  assert(up.body?.job?.fileSha256 === crypto.createHash('sha256').update(pdf).digest('hex'), 'the SHA-256 of the document is recorded');
  const job = await waitReady(owner, tenant, jobId);
  assert(job.status === 'READY_FOR_REVIEW' && job.pageCount === 2 && job.chunkCount > 0 && job.coverage?.foundControls === 3, 'processing ends READY_FOR_REVIEW with page, section and coverage figures', job);

  const vaultDir = path.join(SSP_TEST_VAULT, 'tenants', tenant, 'policies', 'uploaded');
  const kept = fs.existsSync(vaultDir) ? fs.readdirSync(vaultDir) : [];
  assert(kept.length === 1 && kept[0].startsWith(jobId) && fs.readFileSync(path.join(vaultDir, kept[0])).equals(pdf), 'the original is kept in the evidence vault under policies/uploaded, byte for byte', kept);
  const download = await fetch(`${BASE}${root(tenant)}/${jobId}/file`, { headers: { Authorization: `Bearer ${assessor}`, 'x-tenant-id': tenant } });
  assert(download.status === 200 && Buffer.from(await download.arrayBuffer()).equals(pdf), 'an assessor can download the stored document');

  const staged = (await call('GET', `${root(tenant)}/${jobId}/staged`, assessor, tenant)).body as Json;
  const items = staged.staged as Json[];
  assert(items.length === 3 && items.every((i) => i.reviewState === 'PENDING'), 'an assessor can read the three suggestions, all PENDING');
  assert(items.every((i) => i.current === null || i.current.notes === ''), 'each is shown next to the control\'s current answer (none yet)');
  assert(items.every((i) => i.framework === 'CMMC_L1' && /\.L1-/.test(i.controlId)), 'only controls of the requested framework are staged');

  console.log('\n--- An import never changes the controls by itself ---');
  const target = items.find((i) => i.controlId === 'AC.L1-3.1.1') as Json;
  const other = items.find((i) => i.controlId === 'IA.L1-3.5.1') as Json;
  const keep = items.find((i) => i.controlId === 'AC.L1-3.1.2') as Json;
  await call('PUT', '/controls/AC.L1-3.1.1', owner, tenant, { status: 'IN_PROGRESS', implementationNotes: 'ORIGINAL NOTES', responsibleRole: 'CISO' });
  const before = await controlOf(owner, tenant, 'AC.L1-3.1.1');
  assert(before.implementationNotes === 'ORIGINAL NOTES', 'setup: the control has its own answer');
  assert((await controlOf(owner, tenant, 'IA.L1-3.5.1')).implementationNotes === '', 'setup: an unrelated control is empty');
  const reread = (await call('GET', `${root(tenant)}/${jobId}/staged`, owner, tenant)).body?.staged as Json[];
  assert(reread.find((i) => i.controlId === 'AC.L1-3.1.1')?.current?.notes === 'ORIGINAL NOTES' && reread.find((i) => i.controlId === 'AC.L1-3.1.1')?.changedSinceStaged === true, 'the review shows the current answer and flags that it changed since staging');

  const stagedPath = (id: string) => `${root(tenant)}/${jobId}/staged/${id}`;
  assert((await call('PATCH', stagedPath(target.id), assessor, tenant, { reviewState: 'ACCEPTED' })).status === 403, 'an assessor cannot accept a suggestion (403)');
  assert((await call('POST', `${root(tenant)}/${jobId}/commit`, assessor, tenant, {})).status === 403, 'an assessor cannot commit (403)');
  assert((await call('DELETE', `${root(tenant)}/${jobId}`, assessor, tenant)).status === 403, 'an assessor cannot delete an import (403)');
  assert((await controlOf(owner, tenant, 'AC.L1-3.1.1')).implementationNotes === 'ORIGINAL NOTES', 'refused attempts changed nothing');

  assert((await call('PATCH', stagedPath(target.id), owner, tenant, { reviewState: 'MAYBE' })).status === 400, 'an unknown review state: 400');
  assert((await call('PATCH', stagedPath(target.id), owner, tenant, { reviewState: 'COMMITTED' })).status === 400, 'COMMITTED cannot be set by a reviewer: 400');
  assert((await call('PATCH', stagedPath(target.id), owner, tenant, { reviewState: 'EDITED', editedNotes: '   ' })).status === 400, 'an edited suggestion needs text: 400');
  assert((await call('PATCH', stagedPath('stg_nope'), owner, tenant, { reviewState: 'ACCEPTED' })).status === 404, 'an unknown suggestion: 404');

  const accepted = await call('PATCH', stagedPath(other.id), owner, tenant, { reviewState: 'ACCEPTED' });
  assert(accepted.status === 200 && accepted.body?.staged?.reviewState === 'ACCEPTED' && accepted.body.staged.reviewedBy === 'u_ssp_owner', 'an owner accepts a suggestion (recorded with who)');
  assert((await controlOf(owner, tenant, 'IA.L1-3.5.1')).implementationNotes === '', 'accepting alone changes nothing: the control is untouched until commit');
  const edited = await call('PATCH', stagedPath(target.id), owner, tenant, { reviewState: 'ACCEPTED', editedNotes: 'EDITED BY REVIEWER' });
  assert(edited.body?.staged?.reviewState === 'EDITED' && edited.body.staged.editedNotes === 'EDITED BY REVIEWER', 'accepting with different text makes it an edit');
  assert((await call('PATCH', stagedPath(keep.id), owner, tenant, { reviewState: 'REJECTED' })).body?.staged?.reviewState === 'REJECTED', 'a suggestion can be rejected');

  const mistaken = await call('PATCH', stagedPath(target.id), owner, tenant, { reviewState: 'REJECTED', expectedReviewState: 'PENDING' });
  assert(mistaken.status === 409 && mistaken.body?.code === 'suggestion_changed', 'a decision made on a state the suggestion has left is refused (409)', mistaken.body);
  const overwritten = await call('PATCH', stagedPath(target.id), owner, tenant, { reviewState: 'EDITED', editedNotes: 'LATE', expectedReviewState: 'EDITED', expectedReviewedAt: null });
  const unchanged = ((await call('GET', `${root(tenant)}/${jobId}/staged`, owner, tenant)).body?.staged as Json[]).find((i) => i.id === target.id);
  assert(overwritten.status === 409 && overwritten.body?.code === 'suggestion_changed' && unchanged?.editedNotes === 'EDITED BY REVIEWER', 'an edit made on an older version is refused and the stored text is kept (409)', overwritten.body);
  assert((await call('PATCH', stagedPath(target.id), owner, tenant, { reviewState: 'REJECTED', expectedReviewedAt: 'nope' })).status === 400, 'an expectedReviewedAt that is no timestamp: 400');
  const current = await call('PATCH', stagedPath(target.id), owner, tenant, { reviewState: 'EDITED', editedNotes: 'EDITED BY REVIEWER', expectedReviewState: 'EDITED', expectedReviewedAt: edited.body.staged.reviewedAt });
  assert(current.status === 200, 'a decision made on the version that is stored is saved', current.body);

  console.log('\n--- Conflict detection ---');
  // someone changes the control after it was staged and while it is awaiting commit... first make it differ from the snapshot
  const captured: string[] = [];
  const realLog = console.log, realWarn = console.warn, realError = console.error;
  const capture = (real: (...a: unknown[]) => void) => (...args: unknown[]) => { captured.push(args.map(String).join(' ')); real(...args); };
  console.log = capture(realLog); console.warn = capture(realWarn); console.error = capture(realError);
  let commit1: { status: number; body: Json };
  try {
    commit1 = await call('POST', `${root(tenant)}/${jobId}/commit`, owner, tenant, {});
  } finally {
    console.log = realLog; console.warn = realWarn; console.error = realError;
  }
  assert(captured.some((l) => l.includes(jobId) && l.includes('committed 1 control(s), 1 conflict(s)')), 'the commit is logged by job id and counts (#290)', captured);
  assert(!captured.some((l) => l.includes('My SSP')), 'the uploaded file name is not in the server log (#290)');
  assert(commit1.status === 200 && commit1.body?.conflicts.length === 1 && commit1.body.conflicts[0] === target.id, 'a control changed after staging is NOT overwritten: it becomes a conflict', commit1.body);
  assert(commit1.body?.committed.length === 1 && commit1.body.committed[0] === other.id, 'the unchanged control was committed in the same call');
  const afterConflict = await controlOf(owner, tenant, 'AC.L1-3.1.1');
  assert(afterConflict.implementationNotes === 'ORIGINAL NOTES' && afterConflict.status === 'IN_PROGRESS', 'the conflicting control keeps its own notes and status');
  const committed = await controlOf(owner, tenant, 'IA.L1-3.5.1');
  assert(committed.implementationNotes.startsWith('Every user has a unique account') && committed.status === 'NOT_STARTED', 'the committed control got the suggested notes and its status was NOT changed');
  assert(committed.updatedBy === `SSP import ${jobId} - reviewed by u_ssp_owner` && !String(committed.updatedBy).includes('My SSP'), 'the update is attributed to the import (by id, not file name) and the reviewer (#290)', committed.updatedBy);
  const hist = await call('GET', '/controls/IA.L1-3.5.1/history', owner, tenant);
  assert(hist.status === 200 && hist.body?.events?.[0]?.source === 'ssp-commit' && hist.body.events[0].actor === 'u_ssp_owner' && !JSON.stringify(hist.body).includes('My SSP'), 'the history event names the reviewer and never the file (#290)', hist.body?.events?.[0]);
  assert((await controlOf(owner, tenant, 'AC.L1-3.1.2')).implementationNotes === '', 'the rejected suggestion was not written');
  const state = (await call('GET', `${root(tenant)}/${jobId}/staged`, owner, tenant)).body?.staged as Json[];
  assert(state.find((i) => i.id === other.id)?.reviewState === 'COMMITTED' && state.find((i) => i.id === target.id)?.reviewState === 'CONFLICT', 'states are recorded: COMMITTED and CONFLICT');
  assert((await call('PATCH', stagedPath(other.id), owner, tenant, { reviewState: 'REJECTED' })).status === 409, 'a committed suggestion cannot be changed (409)');

  const stalePick = await call('PATCH', stagedPath(target.id), owner, tenant, { reviewState: 'ACCEPTED', expectedReviewState: 'EDITED' });
  const stillConflict = ((await call('GET', `${root(tenant)}/${jobId}/staged`, owner, tenant)).body?.staged as Json[]).find((i) => i.id === target.id);
  assert(stalePick.status === 409 && stalePick.body?.code === 'suggestion_changed' && stillConflict?.reviewState === 'CONFLICT', 'a decision made before the conflict was seen is refused (409)', stalePick.body);

  const reopened = await call('PATCH', stagedPath(target.id), owner, tenant, { reviewState: 'EDITED', editedNotes: 'EDITED BY REVIEWER' });
  assert(reopened.body?.staged?.reviewState === 'EDITED', 'a conflicting suggestion can be reviewed again against the control as it is now');
  const commit2 = await call('POST', `${root(tenant)}/${jobId}/commit`, owner, tenant, {});
  assert(commit2.body?.committed.length === 1 && commit2.body.conflicts.length === 0, 're-reviewed, it commits');
  const final = await controlOf(owner, tenant, 'AC.L1-3.1.1');
  assert(final.implementationNotes === 'EDITED BY REVIEWER' && final.status === 'IN_PROGRESS' && final.responsibleRole === 'CISO', 'the edited text was written; status and responsible role were preserved');
  const done = (await call('GET', `${root(tenant)}/${jobId}`, owner, tenant)).body?.job as Json;
  assert(done.status === 'COMMITTED', 'once every suggestion is committed or rejected the import is COMMITTED');
  assert((await call('POST', `${root(tenant)}/${jobId}/commit`, owner, tenant, {})).status === 409 && (await call('PATCH', stagedPath(keep.id), owner, tenant, { reviewState: 'ACCEPTED' })).status === 409, 'a finished import is closed to further review and commits (409)');
  assert((await controlOf(owner, tenant, 'AC.L1-3.1.2')).implementationNotes === '', 'and the rejected suggestion never reached the control');

  console.log('\n--- Isolation ---');
  assert((await call('GET', `${root(otherTenant)}/${jobId}`, stranger, otherTenant)).status === 404, 'another tenant cannot see this import (404)');
  assert((await call('GET', `${root(otherTenant)}/${jobId}/staged`, stranger, otherTenant)).status === 404, '... nor its suggestions (404)');
  assert((await call('GET', `${root(tenant)}/${jobId}`, stranger, otherTenant)).status === 403, 'using the tenant id in the URL against your own tenant header is refused (403)');
  assert(((await call('GET', root(otherTenant), stranger, otherTenant)).body?.jobs ?? []).length === 0, 'the other tenant\'s list is empty');

  console.log('\n--- Level 2, DOCX, and deleting ---');
  const docx = await makeDocx(SSP_LINES);
  const up2 = await upload(l2owner, l2tenant, { data: docx, name: 'plan.docx' }, { framework: 'CMMC_L2' });
  const job2 = await waitReady(l2owner, l2tenant, up2.body?.job?.id);
  assert(up2.status === 202 && job2.status === 'READY_FOR_REVIEW' && job2.coverage?.totalControls === 110 && job2.coverage?.foundControls === 4, 'a DOCX mapped to Level 2 is checked against 110 practices', job2.coverage);
  const l1on2 = await upload(l2owner, l2tenant, { data: docx, name: 'plan.docx' }, { framework: 'CMMC_L1' });
  assert(l1on2.status === 202, 'a Level 2 tenant may also import against Level 1');
  await waitReady(l2owner, l2tenant, l1on2.body?.job?.id);

  const del = await call('DELETE', `${root(tenant)}/${jobId}`, owner, tenant);
  assert(del.status === 204 && (await call('GET', `${root(tenant)}/${jobId}`, owner, tenant)).status === 404, 'deleting an import removes it (204)');
  assert(!fs.existsSync(vaultDir) || fs.readdirSync(vaultDir).length === 0, 'and removes its stored document');
  assert((await controlOf(owner, tenant, 'IA.L1-3.5.1')).implementationNotes.startsWith('Every user'), 'committed control answers are not undone by deleting the import');

  const failed = await upload(owner, tenant, { data: makePdf([['', '']]), name: 'scan.pdf' }, { framework: 'CMMC_L1' });
  const failedJob = await waitReady(owner, tenant, failed.body?.job?.id);
  assert(failedJob.status === 'FAILED' && /OCR|No text/i.test(failedJob.error), 'a scanned PDF fails with a clear reason', failedJob.error);
  assert((await call('PATCH', `${root(tenant)}/${failedJob.id}/staged/x`, owner, tenant, { reviewState: 'ACCEPTED' })).status === 409, 'a failed import is not open for review (409)');

  // The document reader dies natively: the job fails with a clear message and the server keeps serving
  const crashedUp = await withHook('abort', async () => {
    const r = await upload(owner, tenant, { data: pdf, name: 'crash.pdf' }, { framework: 'CMMC_L1' });
    return waitReady(owner, tenant, r.body?.job?.id);
  });
  assert(crashedUp.status === 'FAILED' && /stopped unexpectedly/.test(crashedUp.error), 'a document reader that crashes fails the import with a clear reason', crashedUp.error);
  assert((await health()) === 200, 'the server is still healthy after the document reader crashed');
}

async function programTests() {
  console.log('\n--- Programs: an import belongs to the program it was started in ---');
  const owner = person('u_ssp_progowner');
  const tenant = (await call('POST', '/tenants', owner, undefined, { name: 'Program SSP Org' })).body?.tenant?.id as string;
  const root = `/tenants/${tenant}/ssp-imports`;
  const def = await firstProgram(tenant);
  const progA = await createProgram(tenant, { name: 'Boundary A', frameworkId: 'CMMC_L1' }, 'u_ssp_progowner');
  const progB = await createProgram(tenant, { name: 'Boundary B', frameworkId: 'CMMC_L1' }, 'u_ssp_progowner');
  const A = progA.id;
  const B = progB.id;
  const pdf = makePdf([SSP_LINES.slice(0, 5), SSP_LINES.slice(5)]);
  const notesIn = async (program: string | undefined, id: string) =>
    (((await call('GET', '/controls?framework=CMMC_L1', owner, tenant, undefined, program)).body?.controls as Json[]).find((c) => c.id === id) as Json).implementationNotes as string;

  const up = await upload(owner, tenant, { data: pdf, name: 'a.pdf', type: 'application/pdf' }, { framework: 'CMMC_L1' }, A);
  assert(up.status === 202 && up.body?.job?.programId === A, 'an upload with x-program-id A is stamped with program A', up.body?.job?.programId);
  const jobId = up.body?.job?.id as string;
  const job = await waitReady(owner, tenant, jobId, A);
  assert(job.status === 'READY_FOR_REVIEW' && job.programId === A, 'the import runs and stays in program A');
  const noHeader = await upload(owner, tenant, { data: pdf, name: 'd.pdf', type: 'application/pdf' }, { framework: 'CMMC_L1' });
  assert(noHeader.status === 202 && noHeader.body?.job?.programId === def.id, 'without the header the job is stamped with the tenant\'s default program', noHeader.body?.job?.programId);
  await waitReady(owner, tenant, noHeader.body?.job?.id);
  assert((await upload(owner, tenant, { data: pdf, name: 'x.pdf' }, { framework: 'CMMC_L1' }, 'prog_unknown')).status === 404, 'an unknown program id: 404');

  const listA = (await call('GET', root, owner, tenant, undefined, A)).body?.jobs as Json[];
  const listDef = (await call('GET', root, owner, tenant)).body?.jobs as Json[];
  assert(listA.length === 1 && listA[0].id === jobId, 'program A lists its own import only', listA.map((j) => j.id));
  assert(listDef.length === 1 && listDef[0].id === noHeader.body?.job?.id, 'the default program does not list A\'s import', listDef.map((j) => j.id));

  console.log('\n--- Programs: another program cannot see or touch the import ---');
  const stagedA = ((await call('GET', `${root}/${jobId}/staged`, owner, tenant, undefined, A)).body?.staged ?? []) as Json[];
  const target = stagedA.find((i) => i.controlId === 'AC.L1-3.1.1') as Json;
  const second = stagedA.find((i) => i.controlId === 'IA.L1-3.5.1') as Json;
  assert(stagedA.length === 3 && stagedA.every((i) => i.programId === A), 'the staged suggestions carry program A', stagedA.map((i) => i.programId));
  assert(((await call('GET', root, owner, tenant, undefined, B)).body?.jobs ?? []).length === 0, 'program B lists no imports');
  assert((await call('GET', `${root}/${jobId}`, owner, tenant, undefined, B)).status === 404, 'GET the import in program B: 404');
  assert((await call('GET', `${root}/${jobId}/staged`, owner, tenant, undefined, B)).status === 404, 'its suggestions in program B: 404');
  assert((await call('GET', `${root}/${jobId}/file`, owner, tenant, undefined, B)).status === 404, 'its document in program B: 404');
  assert((await call('PATCH', `${root}/${jobId}/staged/${target.id}`, owner, tenant, { reviewState: 'ACCEPTED' }, B)).status === 404, 'PATCH a suggestion in program B: 404');
  assert((await call('POST', `${root}/${jobId}/commit`, owner, tenant, {}, B)).status === 404, 'commit in program B: 404');
  assert((await call('POST', `${root}/${jobId}/cancel`, owner, tenant, {}, B)).status === 404, 'cancel in program B: 404');
  assert((await call('DELETE', `${root}/${jobId}`, owner, tenant, undefined, B)).status === 404, 'delete in program B: 404');
  assert((await call('GET', `${root}/${jobId}`, owner, tenant, undefined, A)).status === 200, 'and the import is untouched in program A');

  console.log('\n--- Programs: a commit writes only into the import\'s program ---');
  // The default program edits the control after the suggestions were staged (against program A): that is no conflict for A
  await call('PUT', '/controls/AC.L1-3.1.1', owner, tenant, { status: 'IN_PROGRESS', implementationNotes: 'DEFAULT PROGRAM NOTES' });
  assert((await notesIn(undefined, 'AC.L1-3.1.1')) === 'DEFAULT PROGRAM NOTES' && (await notesIn(A, 'AC.L1-3.1.1')) === '', 'setup: the default program has its own notes, program A has none');
  const view = ((await call('GET', `${root}/${jobId}/staged`, owner, tenant, undefined, A)).body?.staged ?? []) as Json[];
  assert(view.find((i) => i.id === target.id)?.changedSinceStaged === false && view.find((i) => i.id === target.id)?.current?.notes === '', 'the review in A shows A\'s control, not the default program\'s');
  await call('PATCH', `${root}/${jobId}/staged/${target.id}`, owner, tenant, { reviewState: 'ACCEPTED' }, A);
  await call('PATCH', `${root}/${jobId}/staged/${second.id}`, owner, tenant, { reviewState: 'ACCEPTED' }, A);
  const commit = await call('POST', `${root}/${jobId}/commit`, owner, tenant, {}, A);
  assert(commit.status === 200 && commit.body?.committed.length === 2 && commit.body.conflicts.length === 0, 'an edit in the default program after staging is no CONFLICT in program A', commit.body);
  assert((await notesIn(A, 'AC.L1-3.1.1')).startsWith('Access to systems is limited'), 'program A has the committed notes');
  assert((await notesIn(undefined, 'AC.L1-3.1.1')) === 'DEFAULT PROGRAM NOTES' && (await notesIn(undefined, 'IA.L1-3.5.1')) === '', 'the default program\'s copy is unchanged');
  assert((await notesIn(B, 'AC.L1-3.1.1')) === '' && (await notesIn(B, 'IA.L1-3.5.1')) === '', 'and so is program B\'s');

  console.log('\n--- Programs: an edit inside the program is still a conflict ---');
  const up2 = await upload(owner, tenant, { data: pdf, name: 'a2.pdf', type: 'application/pdf' }, { framework: 'CMMC_L1' }, A);
  const job2 = await waitReady(owner, tenant, up2.body?.job?.id, A);
  const staged2 = ((await call('GET', `${root}/${job2.id}/staged`, owner, tenant, undefined, A)).body?.staged ?? []) as Json[];
  const target2 = staged2.find((i) => i.controlId === 'AC.L1-3.1.1') as Json;
  await call('PUT', '/controls/AC.L1-3.1.1', owner, tenant, { implementationNotes: 'EDITED IN A' }, A);
  await call('PATCH', `${root}/${job2.id}/staged/${target2.id}`, owner, tenant, { reviewState: 'ACCEPTED' }, A);
  const commit2 = await call('POST', `${root}/${job2.id}/commit`, owner, tenant, {}, A);
  assert(commit2.status === 200 && commit2.body?.conflicts.length === 1 && commit2.body.conflicts[0] === target2.id && commit2.body.committed.length === 0, 'a control edited in program A after staging is a CONFLICT', commit2.body);
  assert((await notesIn(A, 'AC.L1-3.1.1')) === 'EDITED IN A' && (await notesIn(undefined, 'AC.L1-3.1.1')) === 'DEFAULT PROGRAM NOTES', 'the conflicting control kept its notes, in both programs');
}

/**
 * Commit and review racing each other (#475). In memory mode the store's functions do their work synchronously when called, so a
 * call made right after a commit was started (and not awaited) lands after the commit listed the item and before it claimed it.
 */
async function raceTests() {
  console.log('\n--- Commit and review races ---');
  const owner = person('u_ssp_raceowner');
  const tenant = (await call('POST', '/tenants', owner, undefined, { name: 'Race SSP Org' })).body?.tenant?.id as string;
  const scope = { tenantId: tenant, programId: (await firstProgram(tenant)).id };
  /**
   * A job ready for review with an ACCEPTED suggestion for a control no other case writes and, with `rejectedId`, a REJECTED
   * one. `item` and `other` are the rows as they are stored.
   */
  const seed = async (controlId: string, rejectedId?: string) => {
    const jobId = newId('sspj');
    await createJob({ id: jobId, tenantId: tenant, programId: scope.programId, createdBy: 'race', createdByUserId: null, fileName: 'r.pdf', mimeType: 'application/pdf', fileSize: 1, fileSha256: 'a'.repeat(64), framework: 'CMMC_L1', storedProvider: 'local', storedPath: 'none', analyzer: 'rules' });
    const draft = (c: string) => ({ controlId: c, framework: 'CMMC_L1' as const, matchKind: 'CMMC_ID_SECTION' as const, origin: 'RULES' as const, sectionHeading: 'h', suggestedNotes: 'OLD', confidence: 0.9, sourceQuotes: [], gapAnalysis: { source: 'heuristic' as const, summary: '', gaps: [] }, baseHash: null });
    await replaceStaged(scope, jobId, [controlId, ...(rejectedId ? [rejectedId] : [])].map(draft));
    const job = (await updateJob(scope, jobId, { status: 'READY_FOR_REVIEW' }))!;
    const rows = await listStaged(scope, jobId);
    const decide = async (c: string, reviewState: 'ACCEPTED' | 'REJECTED') => {
      const row = rows.find((s) => s.controlId === c)!;
      return (await updateStaged(scope, jobId, row.id, { reviewState }, row))!;
    };
    const item = await decide(controlId, 'ACCEPTED');
    const other = rejectedId ? await decide(rejectedId, 'REJECTED') : undefined;
    return { job, jobId, id: item.id, item, other };
  };
  type Seeded = Awaited<ReturnType<typeof seed>>;
  const stored = async (jobId: string, id: string) => (await getStaged(scope, jobId, id))!;
  const commit = (job: Seeded['job']) => commitReviewedSuggestions(scope, job, 'race');
  const events = async (controlId: string) => (await listControlAssessmentEvents(scope, controlId, 10)).filter((e) => e.source === 'ssp-commit');

  const r1 = await seed('AC.L1-3.1.1');
  const committing = commit(r1.job);
  const rejecting = updateStaged(scope, r1.jobId, r1.id, { reviewState: 'REJECTED' }, r1.item);
  const [done1, rejected] = await Promise.all([committing, rejecting]);
  assert(rejected?.reviewState === 'REJECTED' && done1.committed.length === 0 && done1.conflicts.length === 0 && done1.skipped.join() === r1.id, 'a rejection made after the commit listed the item is kept: the item is skipped', done1);
  assert((await stored(r1.jobId, r1.id)).reviewState === 'REJECTED' && !(await readControlAssessments(scope)).has('AC.L1-3.1.1') && (await events('AC.L1-3.1.1')).length === 0, '... and nothing was written for it: no control answer, no history event');

  const r2 = await seed('AC.L1-3.1.2');
  const seen = await stored(r2.jobId, r2.id);
  await commit(r2.job);
  const late = await updateStaged(scope, r2.jobId, r2.id, { reviewState: 'REJECTED' }, seen);
  const after = await stored(r2.jobId, r2.id);
  assert(seen.reviewState === 'ACCEPTED' && late === null && after.reviewState === 'COMMITTED' && Boolean(after.committedAt), 'a rejection that arrives after the commit is refused: the item stays COMMITTED', after);

  const r3 = await seed('AC.L1-3.1.20');
  const both = await Promise.all([commit(r3.job), commit(r3.job)]);
  assert(both.filter((b) => b.committed.join() === r3.id).length === 1 && both.filter((b) => b.skipped.join() === r3.id).length === 1 && both.every((b) => b.conflicts.length === 0), 'two commits at once: one writes the item, the other skips it (no false conflict)', both);
  assert((await stored(r3.jobId, r3.id)).reviewState === 'COMMITTED' && (await events('AC.L1-3.1.20')).length === 1, '... with exactly one history event');

  const r4 = await seed('AC.L1-3.1.22');
  const failed = await commitStaged(scope, r4.jobId, r4.id, async () => {
    throw new Error('write failed');
  }).then(() => null, (e: Error) => e.message);
  const kept = await stored(r4.jobId, r4.id);
  assert(failed === 'write failed' && kept.reviewState === 'ACCEPTED' && kept.committedAt === null, 'a write that fails leaves the item ACCEPTED, to be committed again', kept);

  const r5 = await seed('IA.L1-3.5.1');
  const p5 = commit(r5.job);
  await updateStaged(scope, r5.jobId, r5.id, { reviewState: 'EDITED', editedNotes: 'NEW' }, r5.item);
  const done5 = await p5;
  assert(done5.committed.join() === r5.id && (await readControlAssessments(scope)).get('IA.L1-3.5.1')?.notes === 'NEW', 'an edit made after the commit listed the item is the text that is committed', done5);

  console.log('\n--- Closing an import and reopening a suggestion (#482) ---');
  const reopen = (r: Seeded) => updateStaged(scope, r.jobId, r.other!.id, { reviewState: 'PENDING', reviewedBy: null, reviewedAt: null }, r.other!);
  const jobStatus = async (jobId: string) => (await getJob(scope, jobId))!.status;
  const commitItem = (r: Seeded) => commitStaged(scope, r.jobId, r.id, async () => true);

  const first = await seed('IA.L1-3.5.2', 'MP.L1-3.8.3');
  await commitItem(first);
  const [reopened1, closed1] = await Promise.all([reopen(first), closeJobIfDecided(scope, first.jobId)]);
  assert(reopened1?.reviewState === 'PENDING' && closed1 === false && (await jobStatus(first.jobId)) === 'READY_FOR_REVIEW', 'a suggestion reopened before the close keeps the import open', { reopened1, closed1 });

  const second = await seed('SC.L1-3.13.1', 'SC.L1-3.13.5');
  await commitItem(second);
  const [closed2, reopened2] = await Promise.all([closeJobIfDecided(scope, second.jobId), reopen(second)]);
  assert(closed2 === true && reopened2 === null && (await stored(second.jobId, second.other!.id)).reviewState === 'REJECTED' && (await jobStatus(second.jobId)) === 'COMMITTED', 'a suggestion cannot be reopened after the close', { closed2, reopened2 });

  const broken: unknown[] = [];
  let reopenedAtZero = false;
  for (let n = 0; n <= 40; n++) {
    const r = await seed(`RACE.${n}`, `RACE.x${n}`);
    const running = commit(r.job);
    for (let i = 0; i < n; i++) await Promise.resolve();
    const [, reopened] = await Promise.all([running, reopen(r)]);
    const state = (await stored(r.jobId, r.other!.id)).reviewState;
    const status = await jobStatus(r.jobId);
    const open = reopened !== null && state === 'PENDING' && status === 'READY_FOR_REVIEW';
    const shut = reopened === null && state === 'REJECTED' && status === 'COMMITTED';
    if (!open && !shut) broken.push({ n, saved: reopened !== null, state, status });
    if (n === 0) reopenedAtZero = open;
  }
  assert(broken.length === 0 && reopenedAtZero, 'wherever a reopen lands in a running commit, the import never closes over an undecided suggestion', broken);

  const late2 = await seed('SI.L1-3.14.1', 'SI.L1-3.14.2');
  await commit(late2.job);
  const afterCommit = await reopen(late2);
  assert(afterCommit === null && (await jobStatus(late2.jobId)) === 'COMMITTED' && (await stored(late2.jobId, late2.other!.id)).reviewState === 'REJECTED', 'a suggestion cannot be reopened after the commit that closed the import', afterCommit);

  // the accepted item is committed first, so the other one is the only thing that can hold the import open
  for (const [undecided, controlId, otherId] of [['PENDING', 'PE.L1-3.10.1', 'PE.L1-3.10.3'], ['ACCEPTED', 'PE.L1-3.10.4', 'PE.L1-3.10.5'], ['EDITED', 'SI.L1-3.14.4', 'SI.L1-3.14.5'], ['CONFLICT', 'AC.L1-3.1.1', 'AC.L1-3.1.2']] as const) {
    const r = await seed(controlId, otherId);
    await commitItem(r);
    await updateStaged(scope, r.jobId, r.other!.id, { reviewState: undecided === 'CONFLICT' ? 'ACCEPTED' : undecided }, r.other!);
    if (undecided === 'CONFLICT') await commitStaged(scope, r.jobId, r.other!.id, async () => false);
    const state = (await stored(r.jobId, r.other!.id)).reviewState;
    const closed = await closeJobIfDecided(scope, r.jobId);
    assert(state === undecided && closed === false && (await jobStatus(r.jobId)) === 'READY_FOR_REVIEW', `an import with a suggestion that is ${undecided} stays open`, { state, closed });
  }

  const e = await seed('AC.L1-3.1.20');
  const save = (notes: string, at: string, from: typeof e.item) => updateStaged(scope, e.jobId, e.id, { reviewState: 'EDITED', editedNotes: notes, reviewedAt: at }, from);
  const a = (await save('A', '2026-01-01T00:00:00.000Z', e.item))!;
  await save('B', '2026-01-01T00:00:01.000Z', a);
  const c = await save('C', '2026-01-01T00:00:02.000Z', a);
  assert(c === null && (await stored(e.jobId, e.id)).editedNotes === 'B', 'a second edit made on the same loaded version is refused: the first is kept', c);

  const source = (file: string) => fs.readFileSync(path.join(process.cwd(), file), 'utf8').replace(/\r\n/g, '\n');
  const route = source('server/routes/sspImports.ts');
  assert(route.includes('reviewedAt: loadedStamp.value === undefined ? item.reviewedAt : loadedStamp.value') && route.includes("code: 'suggestion_changed'") && route.includes("(await getJob(scope, job.id))?.status !== 'READY_FOR_REVIEW'"), 'the review route saves only over the version that was loaded, and answers suggestion_changed or closed');
  const view = source('src/components/sspImport/SspImportView.tsx');
  assert(view.includes('status === 409) await Promise.all([loadJobs(), loadDetail(') && view.includes('expectedReviewState: item.reviewState') && view.includes('expectedReviewedAt: item.reviewedAt'), 'the review screen sends the version it loaded and reloads the import on a 409');
}

async function run() {
  unitTests();
  await extractionTests();
  await isolationTests();
  await slowDocumentTests();
  await apiTests();
  await programTests();
  await raceTests();
}

run()
  .catch((e) => {
    console.error('TEST CRASHED:', e);
    total++;
  })
  .finally(() => {
    console.log('\n================================================================');
    console.log(`📊 TEST RESULTS: ${passed} / ${total} TESTS PASSED (${Math.round((passed / total) * 100)}%)`);
    console.log('================================================================\n');
    server.closeAllConnections();
    server.close();
    fs.rmSync(SSP_TEST_VAULT, { recursive: true, force: true });
    process.exit(passed === total ? 0 : 1);
  });
