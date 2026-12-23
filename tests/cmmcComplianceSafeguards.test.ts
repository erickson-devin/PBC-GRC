/**
 * Event Horizon: Singularity - Ticket 1.4 Automated Test Suite
 * CMMC & DoD Compliance Safeguards:
 * 1. Cryptographically Verifiable Audit Trail (SHA-256 Hash Chaining & Tamper Detection)
 * 2. Automated SPRS Scoring & Control Matrix Export
 * 3. DFARS 252.204-7012 Data Retention & Cryptographic Data Sanitization (NIST SP 800-88 Rev 1)
 */

import {
  recordAuditEvent,
  verifyAuditChain,
  getAuditLogs,
  exportAuditPackageJson,
  saveLedger,
  describeNotesForLedger,
  GENESIS_HASH,
} from '../src/data/audit/auditLogger';
import {
  calculateSprsScore,
  getSprsPointDeduction,
  generateControlMatrixCsv,
  generateSprsAssessmentSummary,
  sprsAppliesTo,
  controlMatrixCsvNotes,
} from '../src/data/reports/sprsCompiler';
import { getFrameworkControls } from '../src/data/frameworks/frameworkRegistry';
import { onboardingSummary } from '../src/data/onboardingSummary';
import fs from 'fs';
import path from 'path';
import {
  buildBrowserRemovalRecord,
  MIN_RETENTION_DAYS,
} from '../src/data/storage/retentionPolicy';
import * as retentionModule from '../src/data/storage/retentionPolicy';
import { CMMC_LEVEL_2_CONTROLS } from '../src/data/frameworks/cmmcLevel2Controls';
import { ControlState } from '../src/types/cmmc';
import { ReportMetadata } from '../src/types/report';
import { compileNistSSP } from '../src/data/reports/documentCompilers';
import { generatePrintableHtml, generatePoamCsv } from '../src/data/reports/reportExporters';
import { csvCell } from '../src/data/reports/csv';
import type { POAMEntry } from '../src/types/report';
import type { AssessmentObjective } from '../src/types/assessment';
import { cmmcNumberOf, guideObjectives } from '../src/data/cmmcGuide/guide';

let passCount = 0;
let failCount = 0;

function assert(condition: boolean, testName: string, detail?: string) {
  if (condition) {
    console.log(`  ✓ PASS: ${testName}`);
    passCount++;
  } else {
    console.error(`  ✗ FAIL: ${testName}${detail ? ` (${detail})` : ''}`);
    failCount++;
  }
}

async function runTestSuite() {
  console.log('\n================================================================');
  console.log('🛡️  EVENT HORIZON: SINGULARITY - TICKET 1.4 TEST SUITE');
  console.log('   CMMC & DoD Compliance Safeguards');
  console.log('================================================================\n');

  // ==========================================================================
  // SECTION 1: CRYPTOGRAPHIC AUDIT LEDGER & HASH CHAINING
  // ==========================================================================
  console.log('--- Test Group 1: Immutable SHA-256 Chained Audit Ledger ---');
  const testTenant = 'test-tenant-safeguards-01';
  saveLedger(testTenant, []); // Reset ledger

  // 1.1 First block links to GENESIS_HASH
  const entry1 = await recordAuditEvent({
    tenantId: testTenant,
    actorEmail: 'ciso@defense-prime.com',
    actorRole: 'Tenant Owner',
    actionType: 'CONTROL_STATUS_UPDATED',
    targetEntity: 'AC.L1-3.1.1',
    previousState: 'NOT_STARTED',
    newState: 'MET',
  });

  assert(entry1.sequenceNumber === 1, 'First block sequence number is 1');
  assert(entry1.previousHash === GENESIS_HASH, 'First block previousHash equals GENESIS_HASH');
  assert(entry1.sha256Hash.length === 64, 'First block has 64-character SHA-256 digest');

  // 1.2 Second block points to First Block
  const entry2 = await recordAuditEvent({
    tenantId: testTenant,
    actorEmail: 'ciso@defense-prime.com',
    actorRole: 'Tenant Owner',
    actionType: 'EVIDENCE_UPLOADED',
    targetEntity: 'AC.1.001_mfa_proof.pdf',
    newState: { sha256: '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08' },
  });

  assert(entry2.sequenceNumber === 2, 'Second block sequence number is 2');
  assert(entry2.previousHash === entry1.sha256Hash, 'Second block previousHash equals entry1.sha256Hash');

  // 1.3 Third block points to Second Block
  const entry3 = await recordAuditEvent({
    tenantId: testTenant,
    actorEmail: 'auditor@thirdparty-c3pao.org',
    actorRole: 'Lead Assessor',
    actionType: 'DOCUMENT_GENERATED',
    targetEntity: 'NIST_SP_800_18_SSP',
    newState: { version: '1.0.0' },
  });

  assert(entry3.sequenceNumber === 3, 'Third block sequence number is 3');
  assert(entry3.previousHash === entry2.sha256Hash, 'Third block previousHash equals entry2.sha256Hash');

  // 1.4 Traversal Verification on Pristine Chain
  const entries = getAuditLogs(testTenant);
  assert(entries.length === 3, 'Ledger contains exactly 3 entries');

  const verifyResult = await verifyAuditChain(entries);
  assert(verifyResult.isValid === true, 'Untampered chain traverses successfully (isValid = true)');
  assert(verifyResult.totalEntries === 3, 'Verified total entries is 3');
  assert(verifyResult.rootHash === entry1.sha256Hash, 'Root hash matches block 1 digest');
  assert(verifyResult.headHash === entry3.sha256Hash, 'Head hash matches block 3 digest');

  // 1.5 Tamper Detection: Mutating Payload in Entry 2
  const tamperedEntries = JSON.parse(JSON.stringify(entries));
  tamperedEntries[1].newState = { sha256: 'MALICIOUS_TAMPERED_HASH_CONTENT' };

  const tamperResult = await verifyAuditChain(tamperedEntries);
  assert(tamperResult.isValid === false, 'Tampered chain fails cryptographic verification (isValid = false)');
  assert(tamperResult.brokenIndex === 1, 'Tamper detector correctly identifies broken block at index 1');

  // 1.6 Tamper Detection: Mutating Linkage Pointer
  const pointerTamperedEntries = JSON.parse(JSON.stringify(entries));
  pointerTamperedEntries[2].previousHash = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

  const pointerResult = await verifyAuditChain(pointerTamperedEntries);
  assert(pointerResult.isValid === false, 'Pointer linkage mutation fails verification');
  assert(pointerResult.brokenIndex === 2, 'Pointer violation detected at index 2');

  // 1.7 JSON Export Certified Bundle
  const exportJson = await exportAuditPackageJson(testTenant, 'Vanguard Defense');
  assert(exportJson.includes('Event Horizon: Singularity'), 'Export JSON includes platform name');
  assert(exportJson.includes('"isValid": true'), 'Export JSON includes verified chain proof');

  // 1.8 Notes-change events record a digest and length only: no notes text in the localStorage-backed ledger
  const g = globalThis as any;
  const hadWindow = 'window' in g;
  const priorWindow = g.window;
  const fakeStore = new Map<string, string>();
  g.window = {
    localStorage: {
      getItem: (k: string) => (fakeStore.has(k) ? fakeStore.get(k)! : null),
      setItem: (k: string, v: string) => { fakeStore.set(k, String(v)); },
      removeItem: (k: string) => { fakeStore.delete(k); },
    },
  };
  try {
    const notesTenant = 'test-tenant-notes-ledger';
    const oldNotes = 'CUI-MARKER-7f3a previous paragraph';
    const newNotes = 'CUI-MARKER-7f3a secret paragraph';
    saveLedger(notesTenant, []);
    const notesEntry = await recordAuditEvent({
      tenantId: notesTenant,
      actorEmail: 'ciso@defense-prime.com',
      actionType: 'CONTROL_NOTES_UPDATED',
      targetEntity: 'AC.L1-3.1.1',
      previousState: await describeNotesForLedger(oldNotes),
      newState: await describeNotesForLedger(newNotes),
    });
    const storedLedger = fakeStore.get(`pbc_audit_ledger_${notesTenant}`) || '';
    assert(storedLedger.length > 0 && storedLedger.includes('CONTROL_NOTES_UPDATED'), 'Notes change is recorded in the persisted ledger');
    assert(!storedLedger.includes('CUI-MARKER-7f3a') && !storedLedger.includes('secret paragraph'), 'Persisted ledger JSON contains no notes text');
    const newStateText = String(notesEntry.newState);
    assert(
      /^sha256:[0-9a-f]{64} \(\d+ chars\)$/.test(newStateText) || /^\(\d+ chars\)$/.test(newStateText),
      'Notes newState is a digest + length (or length-only fallback)',
      newStateText
    );
    assert(newStateText.endsWith(`(${newNotes.length} chars)`), 'Notes newState records the correct length');
    assert(String(notesEntry.previousState).endsWith(`(${oldNotes.length} chars)`), 'Notes previousState records the correct length');
    assert((await describeNotesForLedger('')) === '' && (await describeNotesForLedger('   \n')) === '', 'Empty or whitespace-only notes give an empty string');
  } finally {
    if (hadWindow) g.window = priorWindow; else delete g.window;
  }

  // ==========================================================================
  // SECTION 2: AUTOMATED SPRS & CONTROL MATRIX EXPORT ENGINE
  // ==========================================================================
  console.log('\n--- Test Group 2: DoD SPRS Score & Control Matrix Generator ---');

  // Completed-SSP fixture: SPRS only scores when the SSP (3.12.4) exists, so every scored case provides one.
  const SSP_META = {
    systemName: 'Vanguard Enclave',
    organizationName: 'Vanguard Defense Systems',
    systemOwner: 'J. Doe, CISO',
    systemBoundaryScope: 'Corporate enclave handling CUI',
  };

  // 2.1 SPRS Point Deduction Weights
  assert(getSprsPointDeduction('AC.L1-3.1.1') === 5, 'AC.L1-3.1.1 carries 5-point deduction');
  assert(getSprsPointDeduction('3.1.1') === 5, 'Normalized 3.1.1 carries 5-point deduction');
  assert(getSprsPointDeduction('AC.L2-3.1.5') === 3, 'AC.L2-3.1.5 carries 3-point deduction');
  assert(getSprsPointDeduction('AC.L2-3.1.3') === 1, 'AC.L2-3.1.3 carries 1-point deduction');

  // 2.2 Perfect SPRS Score Evaluation (110 Points)
  const perfectControlStates: Record<string, ControlState> = {};
  for (const c of CMMC_LEVEL_2_CONTROLS) {
    perfectControlStates[c.id] = {
      id: c.id,
      tenantId: testTenant,
      status: 'MET',
      implementationNotes: 'Enforced via automated Azure Entra ID / GCP Zero Trust policies.',
      responsibleRole: 'CISO',
      lastUpdated: '2026-09-14',
      tags: [],
    };
  }

  const perfectScore = calculateSprsScore(CMMC_LEVEL_2_CONTROLS, perfectControlStates, SSP_META);
  assert(perfectScore.score === 110, 'Full compliance yields maximum 110 SPRS score');
  assert(perfectScore.totalDeductions === 0, 'Zero deductions on fully compliant assessment');
  assert(perfectScore.metCount === 110, 'All 110 controls met');
  assert(perfectScore.completionPercentage === 100, '100% completion percentage');

  // 2.3 Single Critical Deficiency (-5 points)
  const fivePointDeficientStates: Record<string, ControlState> = { ...perfectControlStates };
  fivePointDeficientStates['AC.L1-3.1.1'] = {
    ...fivePointDeficientStates['AC.L1-3.1.1'],
    status: 'NOT_MET',
  };

  const fivePointScore = calculateSprsScore(CMMC_LEVEL_2_CONTROLS, fivePointDeficientStates, SSP_META);
  assert(fivePointScore.score === 105, '110 - 5 = 105 SPRS score for unmet 3.1.1');
  assert(fivePointScore.totalDeductions === 5, 'Total deductions is 5');
  assert(fivePointScore.deductionsByWeight.fivePoint.includes('AC.L1-3.1.1'), 'AC.L1-3.1.1 in 5-point list');

  // 2.4 Multiple Deficiencies (-5 + -3 + -1 = -9 points)
  const multiDeficientStates: Record<string, ControlState> = { ...fivePointDeficientStates };
  multiDeficientStates['AC.L2-3.1.5'] = { ...multiDeficientStates['AC.L2-3.1.5'], status: 'IN_PROGRESS' }; // -3
  multiDeficientStates['AC.L2-3.1.3'] = { ...multiDeficientStates['AC.L2-3.1.3'], status: 'NOT_MET' };     // -1

  const multiScore = calculateSprsScore(CMMC_LEVEL_2_CONTROLS, multiDeficientStates, SSP_META);
  assert(multiScore.score === 101, '110 - (5+3+1) = 101 SPRS score');
  assert(multiScore.totalDeductions === 9, 'Total deductions is 9');

  // 2.4.1 Every requirement except the SSP unmet yields exactly -203 through plain arithmetic (110 - 313)
  const zeroControlStates: Record<string, ControlState> = {};
  for (const c of CMMC_LEVEL_2_CONTROLS) {
    zeroControlStates[c.id] = {
      id: c.id,
      tenantId: testTenant,
      // 3.12.4 is the SSP itself (no point value): it must be MET for any score to exist.
      status: c.id.includes('3.12.4') ? 'MET' : 'NOT_MET',
      implementationNotes: 'Not implemented.',
      responsibleRole: 'CISO',
      lastUpdated: '2026-09-14',
      tags: [],
    };
  }
  const zeroScore = calculateSprsScore(CMMC_LEVEL_2_CONTROLS, zeroControlStates, SSP_META);
  assert(zeroScore.score === -203, 'all 109 weighted requirements unmet yields exactly -203 SPRS score');
  assert(zeroScore.totalDeductions === 313, 'total possible deduction is 313');
  assert(zeroScore.metCount === 1, 'only the SSP requirement (3.12.4) is met');
  assert(zeroScore.minScore === -203, 'minScore is -203');

  // 2.4.2 DoD Assessment Methodology v1.2.1 Annex A distribution: 44 x 5, 14 x 3, 51 x 1, plus 3.12.4 (NA)
  let count5 = 0;
  let count3 = 0;
  let count1 = 0;
  let count0 = 0;
  for (const c of CMMC_LEVEL_2_CONTROLS) {
    const w = getSprsPointDeduction(c.id);
    if (w === 5) count5++;
    else if (w === 3) count3++;
    else if (w === 1) count1++;
    else count0++;
  }
  assert(count5 === 44, `Exactly 44 controls carry 5-point weight (found: ${count5})`);
  assert(count3 === 14, `Exactly 14 controls carry 3-point weight (found: ${count3})`);
  assert(count1 === 51, `Exactly 51 controls carry 1-point weight (found: ${count1})`);
  assert(count0 === 1, `Exactly 1 control (3.12.4 SSP) carries no point value (found: ${count0})`);
  assert(count5 + count3 + count1 + count0 === 110, 'All 110 CMMC Level 2 controls accounted for');
  assert(count5 * 5 + count3 * 3 + count1 === 313, 'weights sum to 313 (= 110 - (-203))');

  // 2.5 Control Matrix CSV Generator
  const sampleMeta: ReportMetadata = {
    systemName: 'Vanguard Tactical Enclave',
    organizationName: 'Vanguard Defense Solutions',
    cageCode: '9X7B4',
    samStatus: 'ACTIVE',
    systemOwner: 'Devin Erickson',
    primaryAssessor: 'Lead Assessor Chen',
    boundaryDescription: 'Hybrid cloud enclave boundary',
    systemEnvironment: 'GCC High & GCS',
    operationalStatus: 'Operational',
    cloudServiceProviders: 'Google Cloud, Microsoft 365',
    classificationLevel: 'UNCLASSIFIED // CUI',
    assessmentDate: '2026-09-14',
    version: '1.0.0',
    framework: 'CMMC_L2',
  };

  const emassCsv = generateControlMatrixCsv(CMMC_LEVEL_2_CONTROLS, multiDeficientStates, sampleMeta);
  assert(emassCsv.includes('"System ID / Name","CAGE Code","Control ID"'), 'control matrix CSV contains expected headers');
  assert(emassCsv.includes('"9X7B4"'), 'control matrix CSV contains tenant CAGE code');
  assert(emassCsv.includes('"Implemented"'), 'control matrix CSV tracks implemented controls');
  assert(emassCsv.includes('"Planned / In Progress"'), 'control matrix CSV tracks in-progress controls');

  // SP1: SPRS applies to CMMC Level 2 only; the control matrix CSV notes follow
  assert(sprsAppliesTo('CMMC_L2') === true, 'SP1: sprsAppliesTo(CMMC_L2) is true');
  assert(
    [ 'CMMC_L1', 'NIST_800_53_REV5', 'SOC_2_TYPE_II', 'HIPAA_SECURITY', undefined, null ].every((f) => sprsAppliesTo(f) === false),
    'SP1: sprsAppliesTo is false for every other framework and for undefined / null'
  );
  assert(controlMatrixCsvNotes('CMMC_L2').length === 1, 'SP1: CMMC L2 control matrix notes: 1 note');
  const l1Notes = controlMatrixCsvNotes('CMMC_L1');
  assert(l1Notes.length === 2 && l1Notes[1].includes('SPRS Weight'), 'SP1: CMMC L1 control matrix notes: 2 notes, the second about SPRS Weight');
  const nistNotes = controlMatrixCsvNotes('NIST_800_53_REV5');
  assert(nistNotes.length === 3 && nistNotes[2].includes('800-171 Ref'), 'SP1: NIST 800-53 control matrix notes: 3 notes, the third about 800-171 Ref');

  // SP2: the CMMC L2 CSV still carries the point weights
  assert(emassCsv.includes(',"-5",'), 'SP2: CMMC L2 control matrix CSV still has a "-5" weight cell for an unmet 5-point control');
  assert(!emassCsv.includes('"N/A","Not Implemented"'), 'SP2: CMMC L2 control matrix CSV has no N/A weight cell');

  // SP3: control matrix CSV for another framework: one row per control, SPRS Weight and 800-171 Ref read N/A
  const nistControls = getFrameworkControls('NIST_800_53_REV5', 'MOD_MOD_MOD');
  const nistCsv = generateControlMatrixCsv(nistControls, {}, { ...sampleMeta, framework: 'NIST_800_53_REV5' });
  const nistLines = nistCsv.split('\r\n');
  assert(nistLines.length - 2 === nistControls.length, `SP3: NIST 800-53 control matrix CSV has one data row per control (${nistLines.length - 2} / ${nistControls.length})`);
  assert(!nistCsv.includes('"-1"') && !nistCsv.includes('"-3"') && !nistCsv.includes('"-5"'), 'SP3: NIST 800-53 control matrix CSV has no negative SPRS weight cell');
  assert(nistLines.slice(1, -1).every((l) => l.includes('"Not Implemented","N/A",')), 'SP3: NIST 800-53 control matrix CSV SPRS Weight cells all read N/A');
  assert(nistLines.slice(1, -1).every((l) => l.includes(',"N/A","') && /^"[^"]*(?:""[^"]*)*","[^"]*(?:""[^"]*)*","[^"]*(?:""[^"]*)*","N\/A",/.test(l)), 'SP3: NIST 800-53 control matrix CSV 800-171 Ref cells all read N/A');

  // SP3b: CMMC L1 maps to 800-171 but has no SPRS weights
  const l1Controls = getFrameworkControls('CMMC_L1');
  const l1Csv = generateControlMatrixCsv(l1Controls, {}, { ...sampleMeta, framework: 'CMMC_L1' });
  const l1Rows = l1Csv.split('\r\n').slice(1, -1);
  assert(l1Rows.length === l1Controls.length, 'SP3b: CMMC L1 control matrix CSV has one data row per control');
  assert(l1Rows.every((l) => l.includes('"Not Implemented","N/A",')), 'SP3b: CMMC L1 control matrix CSV SPRS Weight cells all read N/A');
  assert(!l1Rows.every((l) => /^"[^"]*(?:""[^"]*)*","[^"]*(?:""[^"]*)*","[^"]*(?:""[^"]*)*","N\/A",/.test(l)), 'SP3b: CMMC L1 control matrix CSV 800-171 Ref is not N/A');

  // SP4 / EX: the export modal gates SPRS on the framework and reports a failed JSON export without leaking the error
  const modalSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'reports', 'ArtifactExportModal.tsx'), 'utf8').replace(/\r\n/g, '\n');
  assert(modalSrc.includes('sprsAppliesTo(activeFramework)'), 'SP4: modal derives sprsApplies from the active framework');
  assert(modalSrc.includes("{sprsApplies ? 'SPRS / Control matrix' : 'Control matrix'}"), 'SP4: modal tab label depends on sprsApplies');
  assert(modalSrc.includes("activeTab === 'sprs' && !sprsApplies"), 'SP4: modal has a control-matrix-only panel for non-L2 frameworks');
  assert(modalSrc.split('downloadControlMatrixCsv(frameworkControls, state.controls, formData, state.objectives, { evidence: state.evidenceIndex, controlPoam: controlPoamRecorded })').length - 1 === 1, 'SP4: the one control matrix download passes the objectives');
  assert(modalSrc.split('onClick={handleDownloadControlMatrix}').length - 1 === 2, 'SP4: both panels offer the control matrix through the same handler');

  // E1-E7 (#302): the control matrix narrative column carries the objective narratives of a CMMC control
  {
    const eId = CMMC_LEVEL_2_CONTROLS[0].id;
    const [la, lb] = guideObjectives(cmmcNumberOf(eId)!, 'CMMC_L2').map((g) => g.letter);
    const obj = (letter: string, narrative: string, status: string = 'MET') =>
      ({ [`${eId}[${letter}]`]: { id: `${eId}[${letter}]`, controlId: eId, letter, text: '', status, implementationNarrative: narrative } }) as unknown as Record<string, AssessmentObjective>;
    const st = (notes: string): Record<string, ControlState> => ({ [eId]: { status: 'IN_PROGRESS', implementationNotes: notes } as ControlState });
    const gen = (notes: string, objs?: Record<string, AssessmentObjective>) => generateControlMatrixCsv(CMMC_LEVEL_2_CONTROLS, st(notes), sampleMeta, objs);
    const summary = CMMC_LEVEL_2_CONTROLS[0].plainEnglishSummary;

    const e1 = gen('', obj(la, 'Obj A'));
    assert(e1.includes(csvCell(`[${la}] Obj A`)) && !e1.split('\r\n')[1].includes(csvCell(summary)), 'E1: an objective narrative alone fills the narrative cell, not the plain-English summary');
    assert(gen('Control-level.', obj(la, 'Obj A')).includes(`"Control-level.\n\n[${la}] Obj A"`), 'E2: control notes then the objective narrative, joined by a blank line');
    const e3 = gen('Control-level.');
    assert(e3 === gen('Control-level.', undefined) && e3.includes('"Control-level."') && !e3.includes(`[${la}]`), 'E3: without objectives the output is the control notes only');
    const nistObjs = obj(la, 'Obj A');
    const nistMeta = { ...sampleMeta, framework: 'NIST_800_53_REV5' };
    assert(
      generateControlMatrixCsv(nistControls, {}, nistMeta, nistObjs) === generateControlMatrixCsv(nistControls, {}, nistMeta),
      'E4: another framework prints the same CSV with or without objectives'
    );
    assert(gen('=1+1', obj(la, 'Obj A')).includes(`"'=1+1\n\n[${la}] Obj A"`), 'E5: the formula guard applies to the composed narrative');
    const e6 = gen('', obj(lb, 'say "hi"', 'NOT_MET'));
    assert(e6.includes(`"[${lb}] (Not met) say ""hi"""`), 'E6: quotes in the composed narrative are doubled (RFC 4180)');
    assert(e6.split('\r\n').length === gen('').split('\r\n').length && e6.split('\r\n').length - 2 === CMMC_LEVEL_2_CONTROLS.length, 'E6: the record count is unchanged by objective narratives');
    assert(gen('', obj(la, '')) === gen(''), 'E7: when nothing prints the summary fallback is identical to the output without objectives');
  }
  const modalConsoleLines = modalSrc.split('\n').filter((l) => /console\.\w+\(/.test(l));
  assert(modalConsoleLines.every((l) => !/\berr\b|errorMessage\(|err\.message/.test(l)), 'EX-L1: no console line in the modal passes an error');
  assert(modalSrc.includes('<ErrorNotice message={jsonExportError}') && !modalSrc.includes('Failed to export JSON package'), 'EX-L2: modal shows a fixed-text ErrorNotice for a failed JSON export');
  assert(modalConsoleLines.length === 0, `EX-L3: the modal has no console lines (found: ${modalConsoleLines.length})`);

  // SP5: the SSP executive-summary readiness cell says "SPRS Ready" only where SPRS applies (CMMC L2)
  const allMet = (ctrls: { id: string }[]) => {
    const states: Record<string, ControlState> = {};
    for (const c of ctrls) {
      states[c.id] = { id: c.id, tenantId: testTenant, status: 'MET', implementationNotes: 'Enforced.', responsibleRole: 'CISO', lastUpdated: '2026-09-14', tags: [] };
    }
    return states;
  };
  const readinessCell = (doc: ReturnType<typeof compileNistSSP>) =>
    String(doc.sections.find((s) => s.id === 'sec-2-executive-summary')!.table!.rows[1][3]);
  assert(readinessCell(compileNistSSP(sampleMeta, CMMC_LEVEL_2_CONTROLS, allMet(CMMC_LEVEL_2_CONTROLS))) === '100% SPRS Ready', 'SP5a: CMMC L2 SSP, all controls met: "100% SPRS Ready"');
  const sp5L1Controls = getFrameworkControls('CMMC_L1');
  assert(readinessCell(compileNistSSP({ ...sampleMeta, framework: 'CMMC_L1' }, sp5L1Controls, allMet(sp5L1Controls))) === 'All controls met', 'SP5b: CMMC L1 SSP, all controls met: "All controls met"');
  const sp5NistControls = getFrameworkControls('NIST_800_53_REV5', 'LOW_LOW_LOW');
  assert(readinessCell(compileNistSSP({ ...sampleMeta, framework: 'NIST_800_53_REV5' }, sp5NistControls, allMet(sp5NistControls))) === 'All controls met', 'SP5c: NIST 800-53 SSP, all controls met: "All controls met"');
  const sp5L1Partial = allMet(sp5L1Controls);
  sp5L1Partial[sp5L1Controls[0].id] = { ...sp5L1Partial[sp5L1Controls[0].id], status: 'NOT_MET' };
  assert(readinessCell(compileNistSSP({ ...sampleMeta, framework: 'CMMC_L1' }, sp5L1Controls, sp5L1Partial)) === 'Action Required', 'SP5d: CMMC L1 SSP with an unmet control: "Action Required"');

  // SP6: the header and onboarding labels no longer call a non-L2 readiness "SPRS"
  const headerSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'layout', 'Header.tsx'), 'utf8').replace(/\r\n/g, '\n');
  assert(headerSrc.includes('`${frameworkTitle} Readiness:`') && !headerSrc.includes("'SPRS Readiness:'"), 'SP6: header readiness label is the framework title for every framework');
  const onboardingSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'onboarding', 'OnboardingModal.tsx'), 'utf8').replace(/\r\n/g, '\n');
  assert(!onboardingSrc.includes('SPRS Status'), 'SP6b: onboarding modal has no "SPRS Status" label');

  // S139: the onboarding wizard states the tenant's own framework, counts and authority (#139)
  assert(!/\b17\b/.test(onboardingSrc), 'S139-1: onboarding modal hard-codes no "17" count');
  assert(!onboardingSrc.includes('Level 1') && !onboardingSrc.includes('CMMC Enclave'), 'S139-2: onboarding modal hard-codes no "Level 1" / "CMMC Enclave"');
  assert(onboardingSrc.includes('onboardingSummary({') && onboardingSrc.includes('framework: activeFramework') && onboardingSrc.includes('total: metrics.totalControls'), 'S139-3: onboarding modal takes the framework and the control count from the live context');
  assert(onboardingSrc.includes('<dl') && onboardingSrc.includes('{summary.countSrText}') && onboardingSrc.includes('className="sr-only"'), 'S139-4: the readiness summary is a description list with a screen-reader count');
  assert(onboardingSrc.includes('className="flex items-center gap-2 self-end sm:self-center" aria-hidden="true"'), 'S139-5: the colour-only stepper dots are hidden from assistive technology');
  assert(onboardingSrc.includes('<ErrorNotice message={error}') && onboardingSrc.includes('summary.sprsApplies'), 'S139-6: errors use ErrorNotice and the SPRS wording follows the framework');
  const s139L1 = onboardingSummary({ framework: 'CMMC_L1', total: 17, met: 0, evidenceCount: 0, loading: false });
  assert(s139L1.countText === '0 / 17' && s139L1.unit === 'practices' && s139L1.countSrText === '0 of 17 practices met' && s139L1.frameworkTitle === 'CMMC 2.0 Level 1' && s139L1.assessedUnder === 'FAR 52.204-21 / CMMC Level 1' && s139L1.sprsApplies === false, 'S139-7: CMMC L1 summary', s139L1);
  const s139L2 = onboardingSummary({ framework: 'CMMC_L2', total: 110, met: 0, evidenceCount: 0, loading: false });
  assert(s139L2.countText === '0 / 110' && s139L2.calloutText === 'All 110 CMMC 2.0 Level 2 practices are set to NOT_STARTED with zero pre-populated evidence.' && s139L2.sprsApplies === true, 'S139-8: CMMC L2 summary', s139L2);
  const s139N = getFrameworkControls('NIST_800_53_REV5', 'LOW_LOW_LOW').length;
  const s139Nist = onboardingSummary({ framework: 'NIST_800_53_REV5', total: s139N, met: 0, evidenceCount: 0, loading: false });
  assert(s139Nist.countText === `0 / ${s139N}` && s139Nist.unitLabel === 'Controls Met' && s139Nist.unit === 'controls' && s139Nist.assessedUnder === 'NIST SP 800-53 Rev 5' && s139Nist.sprsApplies === false, 'S139-9: NIST 800-53 summary', s139Nist);
  const s139Loading = onboardingSummary({ framework: 'NIST_800_53_REV5', total: 0, met: 0, evidenceCount: 0, loading: true });
  assert(s139Loading.countText === '…' && s139Loading.readinessText === '…' && s139Loading.countSrText === 'Loading the control count', 'S139-10: loading summary shows no count', s139Loading);
  const s139Met = onboardingSummary({ framework: 'CMMC_L2', total: 110, met: 5, evidenceCount: 0, loading: false });
  assert(s139Met.readinessText === '5% Met' && s139Met.calloutTitle === 'Baseline Loaded:', 'S139-11a: a partly met baseline reads "Baseline Loaded"', s139Met);
  assert(onboardingSummary({ framework: 'CMMC_L2', total: 0, met: 0, evidenceCount: 0, loading: false }).readinessText === '0% Met', 'S139-11b: no controls reads 0% Met');
  assert(onboardingSummary({ framework: 'CMMC_L1', total: 17, met: 0, evidenceCount: 1, loading: false }).evidenceText === '1 File' && onboardingSummary({ framework: 'CMMC_L1', total: 17, met: 0, evidenceCount: 0, loading: false }).evidenceText === '0 Files', 'S139-12: evidence count is singular / plural');

  // S153: every onboarding / export form label is bound to its control (#153)
  const s153Tags = (src: string) => src.match(/<label[^>]*>/g) || [];
  const s153Names = ['orgName', 'cageCode', 'samStatus', 'industry', 'systemName', 'systemOwner', 'boundaryScope', 'cloudProviders'];
  const s153Onboarding = s153Tags(onboardingSrc);
  assert(s153Onboarding.length === 8 && s153Onboarding.every((t) => t.includes("htmlFor={fid('")), 'S153-1: every onboarding label has an htmlFor', s153Onboarding);
  assert(s153Names.every((n) => onboardingSrc.includes(`htmlFor={fid('${n}')}`) && onboardingSrc.includes(`id={fid('${n}')}`)), 'S153-2: each onboarding field has a matching label htmlFor and control id');
  const s153ExportSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'reports', 'ArtifactExportModal.tsx'), 'utf8').replace(/\r\n/g, '\n');
  const s153Export = s153Tags(s153ExportSrc);
  assert(s153Export.length > 0 && s153Export.every((t) => t.includes("htmlFor={metaId('")), 'S153-3: every export modal label has an htmlFor', s153Export);
  const s153Controls = s153ExportSrc.match(/\n[ ]+id=\{metaId\('\w+'\)\}\n[ ]+disabled=\{!canEdit\}/g) || [];
  assert(s153Controls.length === 12 && s153ExportSrc.includes('Read-only: these values come from the program and its SSP metadata.') && !s153ExportSrc.includes('apply to this export only'), 'S153-4: a read-only user cannot edit the export metadata (all 12 inputs are disabled by canEdit)', String(s153Controls.length));

  // 2.6 Official SPRS Assessment Summary
  const sprsSummary = generateSprsAssessmentSummary(CMMC_LEVEL_2_CONTROLS, multiDeficientStates, sampleMeta);
  assert(sprsSummary.sprsSubmissionHeader.platform.includes('Event Horizon: Singularity'), 'SPRS summary includes platform name');
  assert(sprsSummary.sprsMetrics.activeSprsScore === 101, 'SPRS summary records active score 101');
  assert(sprsSummary.organizationProfile.cageCode === '9X7B4', 'SPRS summary records CAGE code');

  // ==========================================================================
  // SECTION 3: DFARS 252.204-7012 DATA RETENTION & BROWSER REMOVAL RECORD
  // ==========================================================================
  console.log('\n--- Test Group 3: DFARS 252.204-7012 Retention & Browser Removal ---');

  // 3.1 Minimum Retention Policy
  assert(MIN_RETENTION_DAYS === 1095, 'Minimum audit retention is 1095 days (3 years)');

  // 3.2 Evidence is stored on local disk only: the retention module carries no cloud lifecycle or object-lock helpers
  assert(!('generateGcsLifecyclePolicy' in retentionModule) && !('calculateObjectRetentionHeaders' in retentionModule), 'Retention module exports no cloud lifecycle or object-lock helpers');
  assert(Object.keys(retentionModule).every((k) => !/gcs|bucket|objectretention/i.test(k)), 'Retention module exports nothing cloud-specific');

  // 3.3 The record of removing a browser-only enclave claims only what happened, and building it writes nothing
  const ledgerBefore = getAuditLogs(testTenant).length;
  const removalRecord = await buildBrowserRemovalRecord({
    tenantId: testTenant,
    systemName: 'Vanguard Tactical Enclave',
    cageCode: '9X7B4',
    actorName: 'Alex Mercer',
    actorEmail: 'alex.mercer@vanguard-defense.us',
  });
  assert(removalRecord.certificateId.startsWith('BROWSER-REMOVAL-') && removalRecord.recordType === 'BROWSER_DATA_REMOVAL_RECORD', 'DC-C1: the record is a browser removal record');
  assert(/^[0-9a-f]{64}$/.test(removalRecord.certificateSha256 ?? ''), 'DC-C2: the record carries a SHA-256 checksum');
  assert(removalRecord.purgedObjectsCount === 1, 'DC-C3: no invented controls are counted when no state is passed (SSP details only)');
  assert(getAuditLogs(testTenant).length === ledgerBefore && (await verifyAuditChain(getAuditLogs(testTenant))).isValid, 'DC-C4: building the record writes no ledger entry');

  // ==========================================================================
  // SECTION 4: EXPORTER STRINGS RENDER AS TEXT (#65)
  // ==========================================================================
  console.log('\n--- Test Group 4: Exporter strings render as text (#65) ---');

  const srcFiles: { rel: string; text: string }[] = [];
  const walkSrc = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walkSrc(full);
      else if (/\.tsx?$/.test(entry.name)) {
        srcFiles.push({
          rel: path.relative(process.cwd(), full).split(path.sep).join('/'),
          text: fs.readFileSync(full, 'utf8').replace(/\r\n/g, '\n'),
        });
      }
    }
  };
  walkSrc(path.join(process.cwd(), 'src'));
  const srcMatching = (re: RegExp) => srcFiles.filter((f) => re.test(f.text)).map((f) => f.rel);

  const dsihOffenders = srcMatching(/dangerouslySetInnerHTML/);
  assert(dsihOffenders.length === 0, 'S65-1: no src file uses dangerouslySetInnerHTML (guards the Phase 6 VM screens)', `offenders: ${dsihOffenders.join(', ')}`);

  const htmlSinkOffenders = srcMatching(/\.innerHTML\b|\.outerHTML\b|insertAdjacentHTML|createContextualFragment/);
  assert(htmlSinkOffenders.length === 0, 'S65-2: no src file uses innerHTML / outerHTML / insertAdjacentHTML / createContextualFragment', `offenders: ${htmlSinkOffenders.join(', ')}`);

  const docWriteFiles = srcMatching(/document\.write\(|docFrame\.write\(/);
  const docWriteAllowed = ['src/components/common/LegalModal.tsx', 'src/data/reports/reportExporters.ts'];
  assert(docWriteFiles.length > 0, 'S65-3a: the document.write scan matches today (regex is live)');
  assert(docWriteFiles.every((f) => docWriteAllowed.includes(f)), 'S65-3b: document.write is only used by the legal modal and the report exporter', `files: ${docWriteFiles.join(', ')}`);

  const jsUrlOffenders = srcMatching(/javascript:/i);
  assert(jsUrlOffenders.length === 0, 'S65-4: no src file contains a javascript: URL', `offenders: ${jsUrlOffenders.join(', ')}`);

  const hostileDoc = compileNistSSP(
    { ...sampleMeta, systemName: '<img src=x onerror=alert(1)>', organizationName: '<script>alert(1)</script>' },
    CMMC_LEVEL_2_CONTROLS,
    allMet(CMMC_LEVEL_2_CONTROLS)
  );
  const hostileHtml = generatePrintableHtml(hostileDoc);
  assert(hostileHtml.includes('&lt;img src=x onerror=alert(1)&gt;'), 'S65-5a: a hostile system name is escaped in the printable HTML');
  assert(hostileHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'S65-5b: a hostile organization name is escaped in the printable HTML');
  assert(!hostileHtml.includes('<img src=x') && !hostileHtml.includes('<script>alert(1)'), 'S65-5c: no raw hostile markup reaches the printable HTML');

  // S237: one CSV cell helper; text a spreadsheet could read as a formula gets a leading apostrophe
  assert(
    csvCell('=cmd|calc') === `"'=cmd|calc"` && csvCell('+1') === `"'+1"` && csvCell('-2') === `"'-2"` && csvCell('@SUM(A1)') === `"'@SUM(A1)"` && csvCell('\tx') === `"'\tx"` && csvCell('\rx') === `"'\rx"`,
    'S237-1a: csvCell prefixes an apostrophe on = + - @ tab and CR'
  );
  assert(csvCell('a"b') === '"a""b"' && csvCell('=a"b') === `"'=a""b"` && csvCell(null) === '""' && csvCell(undefined) === '""', 'S237-1b: csvCell doubles quotes and writes an empty cell for null / undefined');
  assert(csvCell(-5) === '"-5"' && csvCell(0) === '"0"' && csvCell('Plain') === '"Plain"' && csvCell(' =x') === '" =x"', 'S237-1c: csvCell writes numbers as-is and leaves other text alone');
  const s237Entry: POAMEntry = {
    weaknessId: 'POAM-1', controlId: 'AC.L1-3.1.1', controlTitle: 'Authorized Access Control', weaknessDescription: '=HYPERLINK("http://x","y")',
    scheduledCompletionDate: '2026-12-01', requiredResources: '+1', responsibleRole: '@admin', remediationPlan: '- Patch the host\n- Reboot', status: 'NOT_MET',
  } as POAMEntry;
  const s237Poam = generatePoamCsv([s237Entry]);
  assert(s237Poam.includes(`"'=HYPERLINK(""http://x"",""y"")"`) && s237Poam.includes(`"'@admin"`) && s237Poam.includes(`"'+1"`), 'S237-2a: the POA&M CSV neutralises formula cells');
  assert(s237Poam.includes(`"'- Patch the host\n- Reboot"`) && !s237Poam.includes(',"=HYPERLINK'), 'S237-2b: a bulleted plan gains one apostrophe and no cell starts with a bare formula');
  const s237Controls = CMMC_LEVEL_2_CONTROLS.slice();
  const s237Csv = generateControlMatrixCsv(
    s237Controls,
    { [s237Controls[0].id]: { id: s237Controls[0].id, status: 'NOT_MET', implementationNotes: '=1+1', responsibleRole: 'Lead', lastUpdated: '', tags: ['-x', 'y'] } as ControlState },
    sampleMeta
  );
  assert(s237Csv.includes(`"'=1+1"`) && !s237Csv.includes('-x; y'), 'S237-3: the control matrix CSV neutralises formula cells, and prints no tags (#418)');
  const s237Read = (rel: string) => fs.readFileSync(path.join(process.cwd(), 'src', 'data', 'reports', rel), 'utf8').replace(/\r\n/g, '\n');
  assert(['reportExporters.ts', 'sprsCompiler.ts', 'inventoryDocuments.ts', 'inventoryRegisterCsv.ts', 'documentRegisterCsv.ts'].every((f) => s237Read(f).includes("from './csv'") && !s237Read(f).includes(`replace(/"/g, '""')`)), 'S237-4: every CSV writer uses csvCell and none has its own quote escaping');

  // S418: the last three columns hold what their headers say
  {
    const [c0, c1, c2] = CMMC_LEVEL_2_CONTROLS;
    const st = (id: string, status: string, lastUpdated: string) => ({ id, status, implementationNotes: 'n', responsibleRole: 'Lead', lastUpdated, tags: ['policy'] }) as unknown as ControlState;
    const tail = (csv: string, row: number) => csv.split('\r\n')[row].split('","').slice(-3).map((c) => c.replace(/"/g, ''));
    const ev = (id: string, controlId: string) => ({ id, tenantId: 't', controlId, name: 'secret-network-diagram.pdf', fileSize: 1, mimeType: 'application/pdf', uploadedAt: '2026-01-01T00:00:00Z' });
    const poam = { [c0.id]: { controlId: c0.id, owner: 'o', scheduledCompletion: '2027-03-31', requiredResources: '', plan: '', milestones: [], createdAt: '', updatedAt: '' }, [c1.id]: { controlId: c1.id, owner: '', scheduledCompletion: '2027-04-30', requiredResources: '', plan: '', milestones: [], createdAt: '', updatedAt: '' } } as any;
    const states = { [c0.id]: st(c0.id, 'NOT_MET', '2026-11-05T10:00:00Z'), [c1.id]: st(c1.id, 'MET', '2026-11-06T10:00:00Z') };
    const csv = generateControlMatrixCsv([c0, c1, c2], states, sampleMeta, undefined, { evidence: [ev('e1', c0.id), ev('e2', c0.id), ev('e3', c1.id), ev('e4', 'OTHER')], controlPoam: poam });
    assert(csv.split('\r\n')[0].endsWith('"Record Last Updated","Evidence Files (count)","POA&M Scheduled Completion"') && !/Verified Artifacts|Test \/ Evaluation Date/.test(csv), 'S418-1: the three headers say what the columns hold');
    assert(JSON.stringify(tail(csv, 1)) === JSON.stringify(['2026-11-05', '2', '2027-03-31']), 'S418-2: an open control prints its record date, its evidence count and its POA&M completion date', tail(csv, 1).join('|'));
    assert(JSON.stringify(tail(csv, 2)) === JSON.stringify(['2026-11-06', '1', 'N/A']), 'S418-3: a Met control prints N/A for the POA&M date even when one is recorded', tail(csv, 2).join('|'));
    assert(JSON.stringify(tail(csv, 3)) === JSON.stringify(['Not recorded', '0', 'Not recorded']), 'S418-4: a control with no record prints Not recorded and 0, never today or the assessment date', tail(csv, 3).join('|'));
    assert(!csv.includes('secret-network-diagram') && !csv.includes('policy') && !csv.includes('Self-Assessment Narrative'), 'S418-5: no evidence file name, tag or filler text is printed');
    const bare = generateControlMatrixCsv([c0], states, sampleMeta);
    assert(JSON.stringify(tail(bare, 1)) === JSON.stringify(['2026-11-05', '0', 'Not recorded']), 'S418-6: without the extras the count is 0 and the POA&M date Not recorded', tail(bare, 1).join('|'));
    assert(controlMatrixCsvNotes('CMMC_L2')[0].includes('the number of evidence files linked to it') && !controlMatrixCsvNotes('CMMC_L2')[0].includes('verified'), 'S418-7: the note on the screen describes the same columns');
  }

  // S280: the control matrix CSV is called what it is, and its export is recorded
  const s280Src = srcFiles
    .filter((f) => !f.rel.startsWith('src/data/stigs/')) // frozen; its text is about the DISA .ckl checklist
    .flatMap((f) => f.text.split('\n').filter((l) => /emass|Enterprise Mission Assurance/i.test(l) && !l.includes('It is not an eMASS import file.')).map((l) => `${f.rel}: ${l.trim()}`));
  assert(s280Src.length === 0, 'S280-1: src mentions eMASS only to say the control matrix is not an eMASS import file', s280Src.join(' | '));
  const s280Docs = ['README.md', ...fs.readdirSync(path.join(process.cwd(), 'docs')).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`)]
    .filter((rel) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8').split(/\r?\n/).some((l) => /emass/i.test(l) && /upload|import|submi/i.test(l)));
  assert(s280Docs.length === 0, 'S280-2: no document says a file can be uploaded to, imported into or submitted to eMASS', s280Docs.join(', '));
  assert(modalSrc.split('{CONTROL_MATRIX_CSV_NOTE}').length - 1 === 2 && modalSrc.split('Download control matrix (CSV)').length - 1 === 2 && !modalSrc.includes('instant entry'), 'S280-3: both panels name the export and say what it is not');
  const s280Handler = modalSrc.slice(modalSrc.indexOf('const handleDownloadControlMatrix'), modalSrc.indexOf('if (!isOpen) return null;'));
  const s280Event = s280Handler.slice(s280Handler.indexOf('recordAuditEvent({'));
  assert(
    s280Handler.indexOf('downloadControlMatrixCsv(') > 0 && s280Handler.indexOf('downloadControlMatrixCsv(') < s280Handler.indexOf('recordAuditEvent({') &&
      s280Event.includes("actionType: 'DOCUMENT_EXPORTED'") && s280Event.includes("targetEntity: 'CONTROL_MATRIX_CSV'") && s280Event.includes('metadata: { programId: activeProgram?.id ?? null }'),
    'S280-4: the export is recorded in the audit ledger, with its program, after the download'
  );
  assert(s280Event.includes("newState: { format: 'csv', framework: activeFramework, controlCount: frameworkControls.length }") && !/formData|systemName|organizationName|implementationNotes|state\./.test(s280Event), 'S280-5: the event holds the format, framework and row count only');
  const s280Compiler = s237Read('sprsCompiler.ts');
  assert(s280Compiler.includes('_control_matrix_') && !s280Compiler.includes('_emass_matrix_'), 'S280-6: the file name says control matrix');
  const s280Viewer = srcFiles.find((f) => f.rel === 'src/components/audit/AuditTrailViewer.tsx')!.text;
  assert(s280Viewer.includes('value="DOCUMENT_EXPORTED"'), 'S280-7: the audit filter lists Document Exported');
  await recordAuditEvent({ tenantId: 'tenant-s280', actorEmail: 'a@b.c', actionType: 'EMASS_EXPORTED' as any, targetEntity: 'x' });
  await recordAuditEvent({ tenantId: 'tenant-s280', actorEmail: 'a@b.c', actionType: 'DOCUMENT_EXPORTED', targetEntity: 'CONTROL_MATRIX_CSV', newState: { format: 'csv', framework: 'CMMC_L2', controlCount: CMMC_LEVEL_2_CONTROLS.length } });
  assert((await verifyAuditChain(getAuditLogs('tenant-s280'))).isValid, 'S280-8: a ledger holding the retired action type still validates');

  // ==========================================================================
  // SUMMARY
  // ==========================================================================
  console.log('\n================================================================');
  console.log(`📊 TEST RESULTS: ${passCount} / ${passCount + failCount} TESTS PASSED (${Math.round((passCount / (passCount + failCount)) * 100)}%)`);
  console.log('================================================================\n');

  if (failCount > 0) {
    process.exit(1);
  }
}

runTestSuite().catch(err => {
  console.error('Fatal test runner error:', err);
  process.exit(1);
});
