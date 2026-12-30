import fs from 'fs';
import path from 'path';
import { recordDocumentExport } from '../src/data/audit/documentExport';
import { auditTrailIntro } from '../src/data/audit/auditTrailCopy';
import { loadLedger, recordAuditEvent, saveLedger, verifyAuditChain } from '../src/data/audit/auditLogger';
import { DOCUMENT_EXPORT_FORMATS, DOCUMENT_EXPORT_KINDS } from '../src/types/documentExport';
import { ApiClient } from '../src/services/apiClient';

/** Document exports in the audit ledger (#419) and the program's server history (#423): the one recorder, every download site that must call it and the wording. No server. */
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
const sourceFiles = (fs.readdirSync(path.join(root, 'src'), { recursive: true }) as string[])
  .map((f) => `src/${f.replace(/\\/g, '/')}`)
  .filter((f) => /\.tsx?$/.test(f))
  .sort();
const count = (s: string, needle: string) => s.split(needle).length - 1;

const user = { id: 'u-ex', email: 'exporter@example.test', roles: { 't-ex': 'Admin' as never } };
const g = globalThis as any;
const fakeStore = new Map<string, string>();
const fakeStorage = {
  getItem: (k: string) => (fakeStore.has(k) ? fakeStore.get(k)! : null),
  setItem: (k: string, v: string) => { fakeStore.set(k, String(v)); },
  removeItem: (k: string) => { fakeStore.delete(k); },
};
g.window = { localStorage: fakeStorage };

async function behaviour() {
  // EX1
  saveLedger('t-ex', []);
  await recordDocumentExport({ tenantId: 't-ex', programId: 'p1', user }, 'POAM', 'csv');
  const [first, ...rest] = loadLedger('t-ex');
  assert(
    rest.length === 0 && first?.actionType === 'DOCUMENT_EXPORTED' && first.targetEntity === 'POAM' && JSON.stringify(first.newState) === '{"format":"csv"}' &&
      JSON.stringify(first.metadata) === '{"programId":"p1"}' && first.actorRole === 'Admin' && first.actorId === 'u-ex' && first.actorEmail === user.email,
    'EX1 one entry with the kind, the format, the program and the actor',
    first
  );

  // EX2
  saveLedger('t-none', []);
  await recordDocumentExport({ tenantId: 't-none', programId: null, user }, 'POAM', 'csv');
  const [noProgram] = loadLedger('t-none');
  assert(noProgram?.metadata?.programId === null && noProgram.actorRole === 'Operator', 'EX2 no program is recorded as null and no role as Operator', noProgram);

  // EX3
  saveLedger('t-ex', []);
  await recordDocumentExport({ tenantId: 't-ex', programId: 'p1', user: { ...user, name: 'SECRET-NAME', organization: 'SECRET-ORG' } as typeof user }, 'POAM', 'csv');
  const serialized = JSON.stringify(loadLedger('t-ex'));
  assert(serialized.includes('DOCUMENT_EXPORTED') && !/SECRET-NAME|SECRET-ORG/.test(serialized), 'EX3 nothing else of the user reaches the ledger');

  // EX4
  saveLedger('t-ex', []);
  for (const kind of DOCUMENT_EXPORT_KINDS) await recordDocumentExport({ tenantId: 't-ex', programId: 'p1', user }, kind, 'json');
  const all = loadLedger('t-ex');
  assert(all.length === DOCUMENT_EXPORT_KINDS.length && (await verifyAuditChain(all)).isValid === true, 'EX4 every kind is recorded and the chain verifies', all.length);

  // LQ (#425): writes to one ledger run one after another
  saveLedger('t-lq', []);
  saveLedger('t-lq2', []);
  const burst = Array.from({ length: 12 }, (_, i) => recordAuditEvent({ tenantId: i % 4 === 3 ? 't-lq2' : 't-lq', actorEmail: 'a@b.test', actionType: 'DOCUMENT_EXPORTED', targetEntity: `K${i}` }));
  await Promise.all(burst);
  const lq = loadLedger('t-lq');
  const lq2 = loadLedger('t-lq2');
  assert(lq.length === 9 && lq2.length === 3 && lq.every((e, i) => e.sequenceNumber === i + 1) && (await verifyAuditChain(lq)).isValid && (await verifyAuditChain(lq2)).isValid, 'LQ1 twelve writes started together are all kept, in sequence, per tenant', [lq.length, lq2.length]);
  assert(lq.map((e) => e.targetEntity).join() === 'K0,K1,K2,K4,K5,K6,K8,K9,K10', 'LQ2 the entries are in the order they were asked for', lq.map((e) => e.targetEntity).join());
  const realSet = fakeStorage.setItem;
  let failNext = true;
  fakeStorage.setItem = (k: string, v: string) => { if (failNext && k.includes('t-lq')) { failNext = false; throw new Error('full'); } realSet(k, v); };
  const [bad, good] = await Promise.allSettled([
    recordAuditEvent({ tenantId: 't-lq', actorEmail: 'a@b.test', actionType: 'DOCUMENT_EXPORTED', targetEntity: 'LOST' }),
    recordAuditEvent({ tenantId: 't-lq', actorEmail: 'a@b.test', actionType: 'DOCUMENT_EXPORTED', targetEntity: 'KEPT' }),
  ]);
  fakeStorage.setItem = realSet;
  const afterFail = loadLedger('t-lq');
  assert(good.status === 'fulfilled' && afterFail.length === 10 && afterFail[9].targetEntity === 'KEPT' && (await verifyAuditChain(afterFail)).isValid, 'LQ3 a write that fails does not stop the next one', [bad.status, good.status, afterFail.length]);

  // EX5
  saveLedger('t-ex', []);
  let rejected = false;
  await recordDocumentExport({ tenantId: 't-ex', programId: null, user: undefined as never }, 'POAM', 'csv').catch(() => { rejected = true; });
  assert(!rejected && loadLedger('t-ex').length === 0, 'EX5 without a user it resolves and writes nothing');

  // EX6
  const refuse = () => { throw new Error('storage refused'); };
  const warn = console.warn;
  let failed = false;
  try {
    g.window = { localStorage: { getItem: refuse, setItem: refuse, removeItem: refuse } };
    console.warn = () => {};
    await recordDocumentExport({ tenantId: 't-ex', programId: null, user }, 'POAM', 'csv').catch(() => { failed = true; });
  } finally {
    g.window = { localStorage: fakeStorage };
    console.warn = warn;
  }
  assert(!failed, 'EX6 a storage that throws does not fail the download');

  // EX-H (#423): the server history of each program the document came from
  const realRecord = ApiClient.recordDocumentExport;
  try {
    const sent: unknown[][] = [];
    ApiClient.recordDocumentExport = async (...args) => { sent.push(args); };
    await recordDocumentExport({ tenantId: 't-ex', programId: null, user, serverPrograms: ['p1', 'p2'] }, 'OFFBOARDING_BUNDLE', 'json');
    assert(JSON.stringify(sent) === JSON.stringify([['t-ex', 'OFFBOARDING_BUNDLE', 'json', 'p1'], ['t-ex', 'OFFBOARDING_BUNDLE', 'json', 'p2']]), 'EX-H1 one server record per program', sent);
    sent.length = 0;
    await recordDocumentExport({ tenantId: 't-ex', programId: 'p1', user }, 'POAM', 'csv');
    await recordDocumentExport({ tenantId: 't-ex', programId: 'p1', user, serverPrograms: [] }, 'POAM', 'csv');
    assert(sent.length === 0, 'EX-H2 without server programs nothing is sent', sent);
    saveLedger('t-ex', []);
    ApiClient.recordDocumentExport = () => Promise.reject(new Error('refused'));
    let refusedUp = false;
    await recordDocumentExport({ tenantId: 't-ex', programId: 'p1', user, serverPrograms: ['p1'] }, 'POAM', 'csv').catch(() => { refusedUp = true; });
    assert(!refusedUp && loadLedger('t-ex').length === 1, 'EX-H3 a refused server record resolves and the ledger entry is written', loadLedger('t-ex').length);
    saveLedger('t-ex', []);
    ApiClient.recordDocumentExport = () => new Promise<void>(() => {});
    await recordDocumentExport({ tenantId: 't-ex', programId: 'p1', user, serverPrograms: ['p1'] }, 'POAM', 'csv');
    assert(loadLedger('t-ex').length === 1, 'EX-H4 the recorder does not wait for the server');
  } finally {
    ApiClient.recordDocumentExport = realRecord;
  }

  // EX7
  const unique = (list: readonly string[]) => new Set(list).size === list.length;
  assert(unique(DOCUMENT_EXPORT_KINDS) && unique(DOCUMENT_EXPORT_FORMATS) && DOCUMENT_EXPORT_KINDS.every((k) => /^[A-Z0-9_]{1,40}$/.test(k)), 'EX7 kinds and formats are unique and every kind is a plain code');

  // EX8
  const server = auditTrailIntro(true);
  const local = auditTrailIntro(false);
  assert(server.includes('evidence removals') && !server.includes('uploads'), 'EX8 a server-backed organization is not told that uploads are recorded');
  assert(local.includes('evidence uploads and removals'), 'EX8 a browser-only organization is told about uploads and removals');
  assert([server, local].every((s) => s.includes('tamper-evident') && s.includes('this browser only')), 'EX8 both say tamper-evident and this browser only');
}

function sourcePins() {
  // EX-S1
  const downloadSites = sourceFiles.filter((f) => /\.print\(\)|\.download\s*=|\bsaveBlob\(/.test(read(f)));
  const expectedSites = [
    'src/components/audit/AuditTrailViewer.tsx',
    'src/components/auth/ExporterSetupPanel.tsx',
    'src/components/common/EvidencePreviewModal.tsx',
    'src/components/common/LegalModal.tsx',
    'src/components/documents/GeneratedDraftPreview.tsx',
    'src/components/inventory/downloadCsv.ts',
    'src/components/matrix/InspectDocumentModal.tsx',
    'src/components/settings/EnclaveSettings.tsx',
    'src/components/ssp/SSPBuilder.tsx',
    'src/components/sspImport/SspImportView.tsx',
    'src/components/vault/EvidenceVaultView.tsx',
    'src/data/reports/docxWriter.ts',
    'src/data/reports/reportExporters.ts',
    'src/data/reports/sprsCompiler.ts',
    'src/data/stigs/scriptGenerators.ts',
    'src/data/storage/offboardingEngine.ts',
    'src/data/storage/offboardingPrograms.ts',
    'src/data/storage/retentionPolicy.ts',
    'src/services/storageService.ts',
    'src/views/PolicyLibraryView.tsx',
  ].sort();
  assert(
    JSON.stringify(downloadSites) === JSON.stringify(expectedSites),
    'EX-S1 a new download must call recordExport and be added here, or be listed as not recorded with a reason',
    { added: downloadSites.filter((f) => !expectedSites.includes(f)), gone: expectedSites.filter((f) => !downloadSites.includes(f)) }
  );

  // EX-S2
  const recorded: Record<string, string[]> = {
    'src/components/reports/ArtifactExportModal.tsx': [
      "recordExport(compiledDoc.documentType, 'html')",
      "recordExport(savedVersion.doc.documentType, 'html')",
      "recordExport(compiledDoc.documentType, 'print')",
      "recordExport(compiledDoc.documentType, 'docx')",
      "recordExport('COMPLIANCE_PACKAGE', 'json')",
      "recordExport('POAM', 'csv')",
      "recordExport('CONTROL_MATRIX_CSV', 'csv')",
      "recordExport('SPRS_SUMMARY', 'json')",
      "recordExport(compiledDoc.documentType, 'csv')",
    ],
    'src/components/ssp/SSPBuilder.tsx': ["recordExport('NIST_SP_800_18_SSP', 'print')"],
    'src/context/AssessmentContext.tsx': ["recordExport('NIST_SP_800_18_SSP', 'md')", "recordExport('ASSESSMENT_BACKUP', 'json')"],
    'src/components/audit/AuditTrailViewer.tsx': ["recordExport('AUDIT_LEDGER', 'json')"],
    'src/components/inventory/ToolRegisterPanel.tsx': ["recordExport('TOOL_REGISTER', 'csv')"],
    'src/components/inventory/VendorRegisterPanel.tsx': ["recordExport('VENDOR_REGISTER', 'csv')"],
    'src/components/documents/DocumentRegisterPanel.tsx': ["recordExport('DOCUMENT_REGISTER', 'csv')"],
    'src/components/documents/ExpectedDocumentsPanel.tsx': ["recordExport('EXPECTED_DOCUMENTS', 'csv')"],
    'src/components/documents/GeneratedDraftPreview.tsx': ["recordExport('GENERATED_DRAFT', 'md')"],
    'src/components/matrix/InspectDocumentModal.tsx': ["recordExport('FAMILY_POLICY', 'md')"],
    'src/components/settings/EnclaveSettings.tsx': ["recordExport('FAMILY_POLICY', 'md')"],
    'src/views/PolicyLibraryView.tsx': ["recordExport('FAMILY_POLICY', 'md')"],
    'src/components/stigs/StigAutomationModal.tsx': ["recordExport('STIG_SCRIPT', 'yml')", "recordExport('STIG_SCRIPT', 'ps1')", "recordExport('STIG_CHECKLIST', 'ckl')"],
  };
  for (const [file, calls] of Object.entries(recorded)) {
    const source = read(file);
    const missing = calls.filter((c) => !source.includes(c));
    assert(missing.length === 0 && count(source, 'recordExport(') === calls.length, `EX-S2 ${file} records each of its downloads`, { missing, found: count(source, 'recordExport('), expected: calls.length });
  }

  // EX-S3
  const helperCall = /\b(downloadCsv|downloadHtmlDocument|triggerBrowserPrint|downloadDocxDocument|downloadJsonPackage|downloadPoamCsv|downloadInventoryCsv|downloadControlMatrixCsv|downloadSprsSummaryJson|downloadFile)\(|StorageService\.export(JSON|Markdown)\(/g;
  const definers = [
    'src/components/inventory/downloadCsv.ts',
    'src/data/reports/docxWriter.ts',
    'src/data/reports/reportExporters.ts',
    'src/data/reports/sprsCompiler.ts',
    'src/data/stigs/scriptGenerators.ts',
    'src/services/storageService.ts',
  ];
  const callers = sourceFiles.filter((f) => !definers.includes(f) && read(f).match(helperCall) !== null);
  const expectedCallers = [
    'src/components/documents/DocumentRegisterPanel.tsx',
    'src/components/documents/ExpectedDocumentsPanel.tsx',
    'src/components/inventory/ToolRegisterPanel.tsx',
    'src/components/inventory/VendorRegisterPanel.tsx',
    'src/components/reports/ArtifactExportModal.tsx',
    'src/components/stigs/StigAutomationModal.tsx',
    'src/context/AssessmentContext.tsx',
  ];
  assert(JSON.stringify(callers) === JSON.stringify(expectedCallers) && expectedCallers.every((f) => f in recorded), 'EX-S3 every caller of a download helper is a recorded site', callers);
  const modal = read('src/components/reports/ArtifactExportModal.tsx');
  const triggers = (modal.match(helperCall) ?? []).length;
  assert(triggers === count(modal, 'recordExport('), 'EX-S3 the export pop-up records as many times as it downloads', { triggers, recorded: count(modal, 'recordExport(') });

  // EX-S4: a download or print call shortly before each record
  const trigger = new RegExp(`${helperCall.source}|\\.print\\(\\)|\\.click\\(\\)|\\bsaveBlob\\(|\\bexportAuditPackageJson\\(`);
  for (const [file, calls] of Object.entries(recorded)) {
    const source = read(file);
    const early: string[] = [];
    for (const call of calls) {
      let at = source.indexOf(call);
      if (at < 0) early.push(`${call} missing`);
      for (; at >= 0; at = source.indexOf(call, at + 1)) {
        if (!trigger.test(source.slice(Math.max(0, at - 1500), at))) early.push(call);
      }
    }
    assert(early.length === 0, `EX-S4 ${file} records after it downloads`, early);
  }

  // EX-S5
  const consoleSource = read('src/components/admin/SuperAdminDashboard.tsx');
  const slice = (from: string, to: string) => consoleSource.slice(consoleSource.indexOf(from), consoleSource.indexOf(to));
  const exportRun = slice('const runOffboardingExport', 'const openSuspensionDialog');
  const builtAt = Math.max(exportRun.indexOf('buildProgramHandover('), exportRun.indexOf('generateEnclaveHandoverPackage('));
  assert(builtAt >= 0 && exportRun.indexOf('recordDocumentExport(') > builtAt, 'EX-S5 the console records a handover export after it is built');
  const removal = slice('const handleExecuteDestruction', '// 1. ROUTE GUARD');
  const unrecorded = [removal, read('src/data/storage/retentionPolicy.ts'), read('src/data/storage/offboardingEngine.ts')];
  assert(removal.includes('executeCryptographicDestruction(') && unrecorded.every((s) => !s.includes('recordDocumentExport') && !s.includes('recordExport(')), 'EX-S5 the browser removal record is never recorded: its ledger was just deleted');

  // EX-S6
  const writers = sourceFiles.filter((f) => read(f).includes("'DOCUMENT_EXPORTED'"));
  assert(
    JSON.stringify(writers) === JSON.stringify(['src/components/audit/AuditTrailViewer.tsx', 'src/data/audit/documentExport.ts', 'src/types/audit.ts']),
    'EX-S6 only the shared recorder writes DOCUMENT_EXPORTED',
    writers
  );
  const recorder = read('src/data/audit/documentExport.ts');
  assert(['console.', 'fileName', 'systemName', 'formData'].every((s) => !recorder.includes(s)), 'EX-S6 the recorder logs nothing and takes no name');

  const hook = read('src/hooks/useRecordExport.ts');
  assert(hook.includes('serverPrograms: serverBacked && programId ? [programId] : []') && hook.includes('[tenantId, programId, serverBacked, currentUser]'), 'EX-S8 the hook records in the server history only for a server-backed program');
  assert(exportRun.includes('serverPrograms: handover?.programIds') && exportRun.includes('handover = await buildProgramHandover('), 'EX-S8 the console records a server handover in each program it covers');

  // EX-S7
  const worded = ['src/components/audit/AuditTrailViewer.tsx', 'src/components/layout/Sidebar.tsx', 'src/data/pageHelp.ts', 'src/data/audit/auditTrailCopy.ts'];
  assert(worded.every((f) => !/immutable/i.test(read(f))), 'EX-S7 the screen, the sidebar and the help do not call the trail immutable', worded.filter((f) => /immutable/i.test(read(f))));
  assert(read('src/components/layout/Sidebar.tsx').includes("label: 'Audit Trail'"), 'EX-S7 the sidebar entry is Audit Trail');
}

async function main() {
  await behaviour();
  sourcePins();
  console.log(`\n📊 TEST RESULTS: ${passed} / ${total}`);
  process.exit(passed === total ? 0 : 1);
}

void main();
