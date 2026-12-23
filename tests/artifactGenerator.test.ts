/**
 * Dynamic SSP & Artifact Generator Upgrade Test Suite
 * Validates Ticket 1.2 functionality for Event Horizon GRC (PBC-GRC)
 */

import {
  compileNistSSP,
  compilePOAM,
  compileSoc2SystemDescription,
  compileHipaaAssessment,
  compileReportDocument,
  getDefaultDocumentTypeForFramework,
  generatePOAMEntries,
  calculateSummaryMetrics,
  NO_CSP_RECORDED,
} from '../src/data/reports/documentCompilers';
import {
  generatePrintableHtml,
  generateMachineReadablePackage,
  generatePoamCsv,
  computeSha256,
  statusBadgeClass,
  figureListedText,
} from '../src/data/reports/reportExporters';
import { generateDocx } from '../src/data/reports/docxWriter';
import JSZip from 'jszip';
import {
  getFrameworkControls,
  FRAMEWORK_REGISTRY,
} from '../src/data/frameworks';
import { CompiledDocument, ReportMetadata, ReportSection } from '../src/types/report';
import { NO_CSP_RECORDED as NO_CSP_DEFAULT, NO_ORGANIZATION_RECORDED, NO_SYSTEM_NAME_RECORDED, NO_SYSTEM_OWNER_RECORDED, NO_SECURITY_OFFICIAL_RECORDED, NO_ASSESSOR_RECORDED, NO_CAGE_CODE_RECORDED, NO_SAM_STATUS_RECORDED, NO_BOUNDARY_RECORDED, NO_SERVICE_COMMITMENTS_RECORDED, NOT_RECORDED, NO_MILESTONES_RECORDED, NO_CUECS_RECORDED, NO_STACK_PROFILE_RECORDED, NO_FAMILY_IMPLEMENTATION_RECORDED, UNSIGNED_ATTESTATION_NOTE, SIGNATURE_BLANK } from '../src/data/reports/documentDefaults';
import { getExportGaps } from '../src/data/reports/exportReadiness';
import { controlPoamMap } from '../src/data/reports/controlPoamView';
import type { ControlPoamRecord } from '../src/types/controlPoam';
import { generateControlMatrixCsv } from '../src/data/reports/sprsCompiler';
import { computeSspCompleteness, sspCompletenessFromReport } from '../src/data/ssp/sspCompleteness';
import { NO_MAINTENANCE_EXCEPTIONS_RECORDED } from '../src/data/ssp/sspOutput';
import type { SspProfile } from '../src/types/sspProfile';
import { createDefaultSspMetadata, scrubInventedMetadata, buildSspMarkdown, createInitialState } from '../src/services/storageService';
import type { Tenant } from '../src/types/tenant';
import { generatePolicyDocument } from '../src/data/reports/policyDocumentGenerator';
import { getControlObjectives } from '../src/data/cmmcGuide/objectives';
import { CMMC_L2_GUIDE, cmmcNumberOf, guideObjectives } from '../src/data/cmmcGuide/guide';
import { composeImplementationStatement } from '../src/data/cmmcGuide/sspStatement';
import {
  OBJECTIVE_DETAIL_LEFT_OUT, SSP_LEFT_OUT_NOTE, SSP_REPORT_ALWAYS_INCLUDED, SSP_REPORT_DEFAULTS, SSP_REPORT_OPTION_LABELS, SSP_REPORT_SECTION_IDS, SSP_TAILORED_SUBTITLE_SUFFIX,
  normalizeSspReportOptions, sspReportLeftOutLabels, sspReportPreset, sspReportPresetOf,
  type SspReportOptions, type SspReportSectionKey,
} from '../src/data/reports/sspReportOptions';
import { isTailoredSspReport } from '../src/data/ssp/sspReportOptionsShape';
import { localDateIso } from '../src/utils/localDate';
import fs from 'fs';
import path from 'path';
import { ControlState, EvidenceItem, AssessmentState } from '../src/types/cmmc';

let totalTests = 0;
let passedTests = 0;

function assert(condition: boolean, message: string) {
  totalTests++;
  if (condition) {
    passedTests++;
    console.log(`  ✓ PASS: ${message}`);
  } else {
    console.error(`  ✗ FAIL: ${message}`);
  }
}

async function runArtifactGeneratorTests() {
  console.log('\n================================================================');
  console.log('🛡️  EVENT HORIZON GRC - TICKET 1.2 AUTOMATED TEST SUITE');
  console.log('   Dynamic SSP & Artifact Generator Engine');
  console.log('================================================================\n');

  try {
    // -------------------------------------------------------------
    // Mock Test Data
    // -------------------------------------------------------------
    const mockMetadata: ReportMetadata = {
      systemName: 'Defense Contracting Information Network (DCIN)',
      organizationName: 'Vanguard Defense Systems, LLC',
      cageCode: '8K3R1',
      samStatus: 'ACTIVE',
      systemOwner: 'Alex Mercer, CMMC CCA',
      primaryAssessor: 'Dr. Evelyn Reed, Lead C3PAO Assessor',
      boundaryDescription: 'Corporate M365 enclave, GCP FedRAMP-equivalent storage, Windows 11 Enterprise endpoints, and corporate gateway firewalls.',
      systemEnvironment: 'Hybrid Cloud SaaS & Corporate Facility On-Premises Network.',
      operationalStatus: 'Operational',
      cloudServiceProviders: 'Google Cloud Platform, Microsoft 365 GCC High, Cloudflare.',
      classificationLevel: 'UNCLASSIFIED // CUI',
      assessmentDate: '2026-09-15',
      version: '1.2.0',
      framework: 'CMMC_L1',
    };

    const cmmcL1Controls = getFrameworkControls('CMMC_L1');
    const cmmcL2Controls = getFrameworkControls('CMMC_L2');
    const nistControls = getFrameworkControls('NIST_800_53_REV5');
    const soc2Controls = getFrameworkControls('SOC_2_TYPE_II');
    const hipaaControls = getFrameworkControls('HIPAA_SECURITY');

    // Create partial mock states: some MET, some IN_PROGRESS, some NOT_MET
    const mockControlStates: Record<string, ControlState> = {};
    cmmcL1Controls.forEach((ctrl, idx) => {
      let status: 'MET' | 'IN_PROGRESS' | 'NOT_MET' = 'MET';
      if (idx === 0) status = 'IN_PROGRESS';
      if (idx === 1) status = 'NOT_MET';

      mockControlStates[ctrl.id] = {
        id: ctrl.id,
        status,
        implementationNotes: `Operational statement for ${ctrl.id}: Access enforcement implemented via IdP policies.`,
        responsibleRole: 'CISO / Security Engineering Lead',
        lastUpdated: '2026-09-14T10:00:00Z',
        tags: ['Automated', 'Identity'],
      };
    });

    const mockEvidence: EvidenceItem[] = [
      {
        id: 'ev-1',
        tenantId: 'tenant-vanguard-01',
        controlId: 'AC.L1-3.1.1',
        name: 'access_control_policy_v2.pdf',
        fileSize: 1048576,
        mimeType: 'application/pdf',
        uploadedAt: '2026-09-14T10:30:00Z',
        fileHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
        gcsPath: 'gs://pbc-grc-vault/tenant-vanguard-01/controls/AC.L1-3.1.1/policy.pdf',
      },
    ];

    // -------------------------------------------------------------
    // Test 1: Framework Registry Default Document Types
    // -------------------------------------------------------------
    console.log('--- Test 1: Framework Registry Default Document Types ---');
    assert(
      getDefaultDocumentTypeForFramework('CMMC_L1') === 'NIST_SP_800_18_SSP',
      'CMMC_L1 defaults to NIST SP 800-18 SSP'
    );
    assert(
      getDefaultDocumentTypeForFramework('CMMC_L2') === 'NIST_SP_800_18_SSP',
      'CMMC_L2 defaults to NIST SP 800-18 SSP'
    );
    assert(
      getDefaultDocumentTypeForFramework('NIST_800_53_REV5') === 'NIST_SP_800_18_SSP',
      'NIST SP 800-53 defaults to NIST SP 800-18 SSP'
    );
    assert(
      getDefaultDocumentTypeForFramework('SOC_2_TYPE_II') === 'SOC_2_SYSTEM_DESCRIPTION',
      'SOC 2 Type II defaults to SOC 2 System Description'
    );
    assert(
      getDefaultDocumentTypeForFramework('HIPAA_SECURITY') === 'HIPAA_SECURITY_ASSESSMENT',
      'HIPAA Security defaults to HIPAA Security Assessment'
    );

    // -------------------------------------------------------------
    // Test 2: NIST SP 800-18 / 800-171 System Security Plan (SSP) Compiler
    // -------------------------------------------------------------
    console.log('\n--- Test 2: NIST SP 800-18 / 800-171 SSP Compiler ---');
    const sspDoc = compileNistSSP(mockMetadata, cmmcL1Controls, mockControlStates, mockEvidence);

    assert(sspDoc.documentType === 'NIST_SP_800_18_SSP', 'Document type is NIST_SP_800_18_SSP');
    assert(sspDoc.title.includes('Vanguard Defense Systems'), 'Title includes organization name');
    assert(sspDoc.sections.length === 5, `Compiled exactly 5 standard NIST SP 800-18 sections (found: ${sspDoc.sections.length})`);
    assert(sspDoc.sections[0].id === 'sec-1-system-identification', 'Section 1 is System Identification & Governance');
    assert(sspDoc.sections[1].id === 'sec-2-system-environment', 'Section 2 is System Environment');
    assert(sspDoc.sections[2].id === 'sec-2-executive-summary', 'Section 3 is Executive Summary & Posture');
    assert(sspDoc.sections[3].id === 'sec-3-control-narratives', 'Section 4 is Security Control Implementation Statements');
    assert(sspDoc.sections[4].id === 'sec-4-attestation', 'Section 5 is System Security Plan Attestation');

    // Verify metadata items in section 1
    const sec1Items = sspDoc.sections[0].subsections?.[0].items || [];
    assert(sec1Items.some(i => i.label === 'CAGE Code' && i.value === '8K3R1'), 'Section 1 contains correct CAGE code');
    assert(sec1Items.some(i => i.label === 'System Name' && i.value.includes('DCIN')), 'Section 1 contains correct System Name');
    assert(sec1Items.some(i => i.label === 'Operational Status' && i.value === 'Operational'), 'Section 1 contains Operational Status');

    // Verify control implementation statements grouped by family
    const sec3Subsections = sspDoc.sections[3].subsections || [];
    assert(sec3Subsections.length > 0, `Section 3 groups controls into domain families (found: ${sec3Subsections.length})`);
    assert(sec3Subsections.some(s => s.title.includes('AC') || s.title.includes('Access Control')), 'Section 3 contains Access Control family');

    // Verify evidence SHA-256 inclusion
    const acFamily = sec3Subsections.find(s => s.title.includes('AC'));
    const acRows = acFamily?.table?.rows || [];
    const ctrl1Row = acRows.find(r => (Array.isArray(r) ? r[0] : r.cells[0]) === 'AC.L1-b.1.i');
    assert(Boolean(ctrl1Row), 'Found AC.L1-b.1.i (the guide id of AC.L1-3.1.1) control row in family table');
    const evidenceCell = Array.isArray(ctrl1Row) ? ctrl1Row[6] : ctrl1Row?.cells[6];
    assert(String(evidenceCell).includes('access_control_policy_v2.pdf'), 'Evidence item listed in control row');
    assert(String(evidenceCell).includes('SHA-256: e3b0c442'), 'Evidence SHA-256 digest included');

    // -------------------------------------------------------------
    // Test 3: Plan of Action & Milestones (POA&M) Compiler
    // -------------------------------------------------------------
    console.log('\n--- Test 3: Plan of Action & Milestones (POA&M) Compiler ---');
    const poamDoc = compilePOAM(mockMetadata, cmmcL1Controls, mockControlStates);

    assert(poamDoc.documentType === 'POAM', 'Document type is POAM');
    assert(poamDoc.poamEntries !== undefined && poamDoc.poamEntries.length === 2, `POA&M aggregated exactly 2 unmet/in-progress controls (found: ${poamDoc.poamEntries?.length})`);

    const entry1 = poamDoc.poamEntries?.[0];
    assert(Boolean(entry1?.weaknessId.startsWith('POAM-')), `Generated structured weakness ID (found: ${entry1?.weaknessId})`);
    assert(entry1?.scheduledCompletionDate === NOT_RECORDED, `Scheduled completion date is not recorded, never invented (found: ${entry1?.scheduledCompletionDate})`);
    assert(entry1?.requiredResources === NOT_RECORDED, `Allocated resources are not recorded, never invented (found: ${entry1?.requiredResources})`);
    assert(entry1?.responsibleRole === 'CISO / Security Engineering Lead', `Included the recorded responsible role (found: ${entry1?.responsibleRole})`);
    assert(Boolean(entry1?.remediationPlan.includes('Validate objective')), 'Generated actionable remediation plan with objectives');
    assert(Boolean(entry1?.milestones && entry1.milestones.length === 0), 'Generated no milestones: none are recorded');

    // Verify POA&M master table
    const poamMatrixSec = poamDoc.sections.find(s => s.id === 'poam-sec-2-matrix');
    assert(Boolean(poamMatrixSec && poamMatrixSec.table?.rows.length === 2), 'POA&M master table contains rows for all weaknesses');

    // -------------------------------------------------------------
    // Test 3b: #285 POA&M rows name the objectives that are not Met
    // -------------------------------------------------------------
    console.log('\n--- Test 3b: POA&M rows name the objectives that are not Met (#285) ---');
    {
      const l2 = getFrameworkControls('CMMC_L2');
      const c = l2.find(x => x.id === 'AC.L1-3.1.1')!;
      const g = guideObjectives('3.1.1', 'CMMC_L2');
      const base = getControlObjectives(c.id, c.title, c.assessmentObjectives, undefined, 'CMMC_L2');
      const answers = (statuses: Record<string, string>, narratives: Record<string, string> = {}): Record<string, any> => {
        const out: Record<string, any> = {};
        for (const o of base) if (statuses[o.letter]) out[o.id] = { ...o, status: statuses[o.letter], ...(narratives[o.letter] !== undefined ? { implementationNarrative: narratives[o.letter] } : {}) };
        return out;
      };
      const stateFor = (id: string, status: ControlState['status'], notes = ''): Record<string, ControlState> => ({
        [id]: { id, status, implementationNotes: notes, responsibleRole: '', lastUpdated: '', tags: [] },
      });
      const mixed = answers({ a: 'MET', b: 'MET', c: 'MET', d: 'NOT_MET', e: 'IN_PROGRESS' });
      assert(g.length >= 6, `P0 the guide has at least six objectives for 3.1.1 (found: ${g.length})`);

      const p1 = generatePOAMEntries([c], stateFor(c.id, 'NOT_MET'), mixed, 'CMMC_L2')[0];
      assert(p1.weaknessDescription.startsWith(`Objectives not met (${g.length - 3} of ${g.length}):`), `P1 the weakness counts the objectives that are not Met (found: ${p1.weaknessDescription.slice(0, 60)})`);
      assert(p1.weaknessDescription.includes(`[d] ${g[3].text} (Not met)`) && p1.weaknessDescription.includes(`[e] ${g[4].text} (In progress)`) && p1.weaknessDescription.includes(`[f] ${g[5].text} (Not started)`), 'P1 each open objective is named with its status');
      assert(!p1.weaknessDescription.includes('[a] '), 'P1 a Met objective is not listed');
      const openLetters = g.slice(3).map(x => `[${x.letter}]`).join(', ');
      assert(p1.remediationPlan.includes(`Validate objectives: ${openLetters}`), `P1 the plan validates the open objectives (found: ${p1.remediationPlan})`);

      const p2 = generatePOAMEntries([c], stateFor(c.id, 'NOT_STARTED'), {}, 'CMMC_L2')[0];
      assert(p2.weaknessDescription.startsWith(`No assessment objective has been assessed. Objectives (${g.length}):`) && g.every(x => p2.weaknessDescription.includes(x.text)), 'P2 no answers lists every objective');

      const p3 = generatePOAMEntries([c], stateFor(c.id, 'NOT_MET'), answers(Object.fromEntries(g.map(x => [x.letter, 'MET']))), 'CMMC_L2')[0];
      assert(p3.weaknessDescription.includes('are recorded as met or not applicable') && p3.weaknessDescription.includes('recorded as Not met'), 'P3 all objectives Met but the requirement is not');

      const p4 = generatePOAMEntries([c], stateFor(c.id, 'NOT_MET'), undefined, 'CMMC_L2')[0];
      // #322: the requirement is quoted in the assessment guide's wording, not the catalog's summary
      const p4Statement = CMMC_L2_GUIDE.requirements.find(r => r.number === cmmcNumberOf(c.id))!.statement.replace(/\.\s*$/, '');
      assert(p4.weaknessDescription === `Control requirement not met: ${p4Statement}.` && p4.remediationPlan.includes('Validate objective: "'), 'P4 objectives undefined: the requirement in the guide\'s wording', p4.weaknessDescription);

      const soc2 = getFrameworkControls('SOC_2_TYPE_II');
      const soc2States: Record<string, ControlState> = {};
      for (const s of soc2) soc2States[s.id] = { id: s.id, status: 'NOT_MET', implementationNotes: '', responsibleRole: '', lastUpdated: '', tags: [] };
      assert(JSON.stringify(generatePOAMEntries(soc2, soc2States, {}, 'SOC_2_TYPE_II')) === JSON.stringify(generatePOAMEntries(soc2, soc2States)), 'P5 SOC 2 rows are byte-identical with and without objective answers');
      const ac2 = getFrameworkControls('NIST_800_53_REV5').filter(x => x.id === 'AC-2');
      assert(ac2.length === 1 && JSON.stringify(generatePOAMEntries(ac2, stateFor('AC-2', 'NOT_MET'), {}, 'NIST_800_53_REV5')) === JSON.stringify(generatePOAMEntries(ac2, stateFor('AC-2', 'NOT_MET'))), 'P5 NIST 800-53 AC-2 is byte-identical');

      const p6 = generatePOAMEntries([c], stateFor(c.id, 'NOT_MET', 'N1'), mixed, 'CMMC_L2')[0];
      assert(p6.weaknessDescription.startsWith('Objectives not met') && !p6.weaknessDescription.includes('Recorded implementation notes'), 'P6 the objectives come first and the control notes excerpt is dropped (#327)');

      // #327: the summary quotes what was recorded for the open objectives, not the control's notes
      const p11 = generatePOAMEntries([c], stateFor(c.id, 'NOT_MET', '[Objective A - x]:\nMET_TEXT_A'), answers({ a: 'MET', b: 'NOT_MET' }, { a: 'MET_TEXT_A', b: 'GAP_TEXT_B' }), 'CMMC_L2')[0];
      assert(p11.weaknessDescription.includes('Recorded narratives of the open objectives: [b] GAP_TEXT_B') && !p11.weaknessDescription.includes('MET_TEXT_A'), `P11 the open objective's own words are quoted, a Met objective's are not (found: ${p11.weaknessDescription.slice(-120)})`);
      const tmplB = base.find(o => o.letter === 'b')!.prefilledTemplate;
      assert(Boolean(tmplB && tmplB.trim()), 'P12 guard: objective b carries a starter template');
      const p12 = generatePOAMEntries([c], stateFor(c.id, 'NOT_MET'), answers({ b: 'NOT_MET' }, { b: tmplB }), 'CMMC_L2')[0];
      assert(!p12.weaknessDescription.includes('Recorded narratives'), 'P12 an unedited starter template is not quoted');
      const p13 = generatePOAMEntries([c], stateFor(c.id, 'NOT_MET'), answers({ b: 'NOT_MET' }, { b: 'x'.repeat(200) }), 'CMMC_L2')[0];
      assert(p13.weaknessDescription.includes(`[b] ${'x'.repeat(160)}...`) && !p13.weaknessDescription.includes('x'.repeat(161)), 'P13 a long narrative is cut at 160 characters');
      const p14 = generatePOAMEntries([c], stateFor(c.id, 'NOT_MET'), answers({ b: 'NOT_MET', d: 'NOT_MET' }, { b: 'B1', d: 'D1' }), 'CMMC_L2')[0];
      assert(p14.weaknessDescription.includes('[b] B1; [d] D1'), 'P14 several open objectives are joined with semicolons');
      const p15 = generatePOAMEntries([soc2[0]], stateFor(soc2[0].id, 'NOT_MET', 'N1'), {}, 'SOC_2_TYPE_II')[0];
      assert(p15.weaknessDescription === 'Recorded implementation notes: N1', `P15 a SOC 2 control keeps the notes excerpt (found: ${p15.weaknessDescription})`);
      assert(generatePoamCsv([p11]).includes('GAP_TEXT_B'), 'P16 the CSV carries the open objective narrative');

      const c347 = l2.find(x => x.id === 'CM.L2-3.4.7')!;
      const g347 = guideObjectives('3.4.7', 'CMMC_L2');
      const p7 = generatePOAMEntries([c347], stateFor(c347.id, 'NOT_STARTED'), {}, 'CMMC_L2')[0];
      assert(g347.length === 15 && g347.every(x => p7.weaknessDescription.includes(`[${x.letter}]`)), `P7 3.4.7 lists all its objectives (${g347.length})`);
      assert(p7.weaknessDescription.length < 2000, `P7 the description stays under 2000 characters (found: ${p7.weaknessDescription.length})`);
      const p7csv = generatePoamCsv([p7]);
      assert(p7csv.split(p7.weaknessDescription.replace(/"/g, '""')).length === 2 && p7csv.includes(`"${p7.weaknessDescription.replace(/"/g, '""')}"`), 'P7 the CSV carries the description once, quoted');

      const p8doc = compileReportDocument('POAM', { ...mockMetadata, framework: 'CMMC_L2' }, l2, {}, [], undefined, mixed);
      assert(JSON.stringify(p8doc.poamEntries) === JSON.stringify(generatePOAMEntries(l2, {}, mixed, 'CMMC_L2')), 'P8 compileReportDocument forwards the objectives');

      const mp = getFrameworkControls('CMMC_L1').concat(l2).find(x => x.id === 'MP.L1-3.8.3')!;
      assert(Boolean(mp) && generatePOAMEntries([mp], {}, {}, 'CMMC_L1')[0].weaknessDescription.includes('[FCI]'), 'P9 a Level 1 program gets the Level 1 wording');

      const modalSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'reports', 'ArtifactExportModal.tsx'), 'utf8');
      assert(/compileReportDocument\([\s\S]*?state\.objectives[\s\S]*?\)/.test(modalSrc), 'P10 the export modal passes the objective answers to the compiler');
    }

    // -------------------------------------------------------------
    // Test 3c: #304 recorded control POA&M fields (owner, date, resources, plan, milestones)
    // -------------------------------------------------------------
    console.log('\n--- Test 3c: recorded control POA&M fields in the exports (#304) ---');
    {
      const l2 = getFrameworkControls('CMMC_L2');
      const [cNotMet, cMet, cStarted] = [l2[0], l2[1], l2[2]];
      const st = (id: string, status: ControlState['status'], role = 'Compliance Lead'): ControlState => ({ id, status, implementationNotes: '', responsibleRole: role, lastUpdated: '', tags: [] });
      const states: Record<string, ControlState> = { [cNotMet.id]: st(cNotMet.id, 'NOT_MET'), [cMet.id]: st(cMet.id, 'MET'), [cStarted.id]: st(cStarted.id, 'IN_PROGRESS') };
      const three = [cNotMet, cMet, cStarted];
      const rec = (controlId: string, over: Partial<ControlPoamRecord> = {}): ControlPoamRecord => ({
        controlId, owner: '', scheduledCompletion: null, requiredResources: '', plan: '', milestones: [], createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z', updatedBy: 'u', ...over,
      });
      const ms = [
        { id: 'ms-aaaaaaaaaaaa', description: 'Write the policy', targetDate: '2027-01-10', completed: true },
        { id: 'ms-bbbbbbbbbbbb', description: 'Enforce it', targetDate: '2027-02-10', completed: false },
      ];
      const base = generatePOAMEntries(three, states, undefined, 'CMMC_L2');
      const full = generatePOAMEntries(three, states, undefined, 'CMMC_L2', {
        [cNotMet.id]: rec(cNotMet.id, { owner: ' Jane Smith ', scheduledCompletion: '2027-03-31', requiredResources: ' 2 engineers ', plan: ' Roll out MFA ', milestones: ms }),
      });
      const e = full.find((x) => x.controlId === cNotMet.id)!;
      assert(
        e.scheduledCompletionDate === '2027-03-31' && e.requiredResources === '2 engineers' && e.responsibleRole === 'Jane Smith' && e.remediationPlan === 'Roll out MFA',
        'R1 a record on a NOT_MET control sets the date, the resources, the owner (replacing the role) and the plan',
        e
      );
      assert(e.milestones?.length === 2 && e.milestones[0].id === 'M1' && e.milestones[1].id === 'M2' && e.milestones[0].completed === true && e.milestones[1].description === 'Enforce it', 'R2 the milestones print as M1, M2 with their dates and completed flags', e.milestones);
      const other = full.find((x) => x.controlId === cStarted.id)!;
      assert(JSON.stringify(other) === JSON.stringify(base.find((x) => x.controlId === cStarted.id)), 'R3 a control with no record prints exactly as before');
      const emptyRec = generatePOAMEntries(three, states, undefined, 'CMMC_L2', { [cNotMet.id]: rec(cNotMet.id, { owner: '  ', requiredResources: ' ', plan: '' }) });
      assert(JSON.stringify(emptyRec) === JSON.stringify(base) && emptyRec[0].scheduledCompletionDate === NOT_RECORDED && emptyRec[0].requiredResources === NOT_RECORDED, 'R4 a record with empty values prints Not recorded: the output equals the no-record output');
      const onMet = generatePOAMEntries(three, states, undefined, 'CMMC_L2', { [cMet.id]: rec(cMet.id, { owner: 'Nobody', scheduledCompletion: '2027-01-01', plan: 'Never printed' }) });
      assert(onMet.length === three.filter((c) => states[c.id].status !== 'MET').length && !onMet.some((x) => x.controlId === cMet.id) && JSON.stringify(onMet) === JSON.stringify(base), 'R5 a record on a MET control adds no entry: the length is the number of controls that are not MET');
      assert(JSON.stringify(generatePOAMEntries(three, states, undefined, 'CMMC_L2', undefined)) === JSON.stringify(base) && JSON.stringify(generatePOAMEntries(three, states, undefined, 'CMMC_L2', {})) === JSON.stringify(base), 'R6 without the fifth argument (or with an empty one) the output is byte-identical');
      assert(JSON.stringify(full.map((x) => x.weaknessId)) === JSON.stringify(base.map((x) => x.weaknessId)), 'R7 the weakness ids do not change with a record');
      const protoSafe = generatePOAMEntries(three, states, undefined, 'CMMC_L2', JSON.parse('{"__proto__":{"owner":"x"}}') as Record<string, ControlPoamRecord>);
      assert(JSON.stringify(protoSafe) === JSON.stringify(base), 'R7b a record keyed like an object property name is never read as a control');

      const recorded = controlPoamMap([rec(cNotMet.id, { owner: 'Jane Smith', scheduledCompletion: '2027-03-31', requiredResources: '2 engineers', plan: 'Roll out MFA', milestones: ms })]);
      const meta = { ...mockMetadata, framework: 'CMMC_L2' as const };
      const doc = compilePOAM(meta, three, states, undefined, undefined, recorded);
      const matrix = doc.sections.find((s) => s.id === 'poam-sec-2-matrix')!;
      const firstRow = (matrix.table!.rows as (string | number)[][])[0];
      assert(firstRow[5] === '2027-03-31' && firstRow[6] === 'Jane Smith' && firstRow[7] === '2 engineers' && firstRow[8] === 'Roll out MFA', 'R8 the POA&M master table row carries the date (cell 5), owner, resources and plan', firstRow);
      const csv = generatePoamCsv(doc.poamEntries ?? []);
      assert(csv.includes('"2027-03-31"') && csv.includes('"Jane Smith"') && csv.includes('"2 engineers"'), 'R9 the CSV carries the recorded date, owner and resources');
      const milestoneSec = doc.sections.find((s) => s.id === 'poam-sec-3-milestones')!;
      const block = milestoneSec.subsections!.find((s) => s.title.includes(e.weaknessId))!;
      assert(Boolean(block.table) && (block.table!.rows as (string | number)[][]).length === 2 && (block.table!.rows as (string | number)[][])[0][3] === 'COMPLETED' && (block.table!.rows as (string | number)[][])[1][3] === 'PENDING' && !block.content!.includes(NO_MILESTONES_RECORDED), 'R10 the milestone section lists the milestones with COMPLETED and PENDING');
      const viaRouter = compileReportDocument('POAM', meta, three, states, [], undefined, undefined, { controlPoam: recorded });
      assert(JSON.stringify(viaRouter.poamEntries) === JSON.stringify(doc.poamEntries), 'R11 compileReportDocument forwards extras.controlPoam to the POA&M document');
      const viaSsp = compileReportDocument('NIST_SP_800_18_SSP', meta, three, states, [], undefined, undefined, { controlPoam: recorded });
      const viaSoc2 = compileReportDocument('SOC_2_SYSTEM_DESCRIPTION', { ...mockMetadata, framework: 'SOC_2_TYPE_II' }, three, states, [], undefined, undefined, { controlPoam: recorded });
      const viaHipaa = compileReportDocument('HIPAA_SECURITY_ASSESSMENT', { ...mockMetadata, framework: 'HIPAA_SECURITY' }, three, states, [], undefined, undefined, { controlPoam: recorded });
      assert(
        viaSsp.poamEntries?.find((x) => x.controlId === cNotMet.id)?.scheduledCompletionDate === '2027-03-31' &&
          viaSoc2.poamEntries?.find((x) => x.controlId === cNotMet.id)?.responsibleRole === 'Jane Smith' &&
          viaHipaa.poamEntries?.find((x) => x.controlId === cNotMet.id)?.requiredResources === '2 engineers',
        'R12 the SSP, SOC 2 and HIPAA documents carry the recorded fields too'
      );
      const noExtras = compileReportDocument('POAM', meta, three, states, []);
      assert(JSON.stringify(noExtras.poamEntries) === JSON.stringify(compilePOAM(meta, three, states).poamEntries), 'R13 without extras the POA&M document is what it was');
    }

    // -------------------------------------------------------------
    // Test 4: SOC 2 Type II System Description Compiler
    // -------------------------------------------------------------
    console.log('\n--- Test 4: AICPA SOC 2 Type II System Description Compiler ---');
    const soc2Meta: ReportMetadata = {
      ...mockMetadata,
      framework: 'SOC_2_TYPE_II',
      classificationLevel: 'CONFIDENTIAL',
    };
    const mockSoc2States: Record<string, ControlState> = {};
    soc2Controls.forEach(ctrl => {
      mockSoc2States[ctrl.id] = {
        id: ctrl.id,
        status: 'MET',
        implementationNotes: `Operational control activity verified for ${ctrl.id}.`,
        responsibleRole: 'Security Operations Lead',
        lastUpdated: '2026-09-14T10:00:00Z',
        tags: ['SOC2', 'AICPA'],
      };
    });

    const soc2Doc = compileSoc2SystemDescription(soc2Meta, soc2Controls, mockSoc2States, mockEvidence);
    assert(soc2Doc.documentType === 'SOC_2_SYSTEM_DESCRIPTION', 'Document type is SOC_2_SYSTEM_DESCRIPTION');
    assert(soc2Doc.sections.length === 5, `Compiled 5 AICPA DC 200 sections (found: ${soc2Doc.sections.length})`);
    assert(soc2Doc.sections[0].id === 'soc2-sec-1-scope', 'Section 1 is Scope of System & Principal Service Commitments');
    assert(soc2Doc.sections[1].id === 'soc2-sec-2-summary', 'Section 2 is Trust Services Criteria Evaluation Summary');
    assert(soc2Doc.sections[2].id === 'soc2-sec-3-control-activities', 'Section 3 is Trust Services Control Activities');
    assert(soc2Doc.sections[3].id === 'soc2-sec-4-cuecs', 'Section 4 is Complementary User Entity Controls (CUECs)');
    assert(soc2Doc.sections[4].id === 'soc2-sec-5-assertion', 'Section 5 is Management Assertion');

    // Check Trust Services Categories (CC1-CC9, A1, C1)
    const critSubs = soc2Doc.sections[2].subsections || [];
    assert(critSubs.some(s => s.title.includes('CC1')), 'Contains CC1 Control Environment criteria');
    assert(critSubs.some(s => s.title.includes('CC6')), 'Contains CC6 Logical Access criteria');

    // #122: no document invents a cloud vendor; an empty provider list says so
    const subOf = (doc: typeof soc2Doc, sectionId: string, prefix: string) =>
      (doc.sections.find(s => s.id === sectionId)?.subsections || []).find(s => s.title.startsWith(prefix));
    const VENDOR_NAMES = /Google|Cloudflare|Cloud SQL|Microsoft/;
    const noCspSsp = compileNistSSP({ ...mockMetadata, cloudServiceProviders: '' }, cmmcL1Controls, mockControlStates);
    const csp13 = (noCspSsp.sections.find(s => s.id === 'sec-2-system-environment')?.subsections || []).find(s => s.title.startsWith('2.2'));
    assert(csp13?.content === NO_CSP_RECORDED, 'SSP 2.2 states that no cloud service provider is recorded when none is');
    const withCspSsp = compileNistSSP(mockMetadata, cmmcL1Controls, mockControlStates);
    const csp13Set = (withCspSsp.sections.find(s => s.id === 'sec-2-system-environment')?.subsections || []).find(s => s.title.startsWith('2.2'));
    assert(csp13Set?.content === mockMetadata.cloudServiceProviders, 'SSP 2.2 states the recorded cloud service providers');

    const noCspSoc2 = compileSoc2SystemDescription({ ...soc2Meta, cloudServiceProviders: '', boundaryDescription: '' }, soc2Controls, mockSoc2States, mockEvidence);
    const soc213 = subOf(noCspSoc2, 'soc2-sec-1-scope', '1.3');
    const soc242 = subOf(noCspSoc2, 'soc2-sec-4-cuecs', '4.2');
    assert(!!soc213 && !VENDOR_NAMES.test(soc213.content || '') && (soc213.content || '').includes('No subservice organization is recorded'), 'SOC 2 1.3 names no vendor and no subservice organization when none is recorded');
    assert(!!soc242 && !VENDOR_NAMES.test(soc242.content || ''), 'SOC 2 4.2 names no vendor when none is recorded');
    const acmeSoc2 = compileSoc2SystemDescription({ ...soc2Meta, cloudServiceProviders: 'Acme Hosting.' }, soc2Controls, mockSoc2States, mockEvidence);
    assert((subOf(acmeSoc2, 'soc2-sec-1-scope', '1.3')?.content || '').includes('Subservice organizations recorded for this system: Acme Hosting.'), 'SOC 2 1.3 lists the recorded subservice organization with one period');

    // -------------------------------------------------------------
    // Test 5: HIPAA Security Assessment & Safeguard Report Compiler
    // -------------------------------------------------------------
    console.log('\n--- Test 5: HIPAA Security Assessment Compiler ---');
    const hipaaMeta: ReportMetadata = {
      ...mockMetadata,
      framework: 'HIPAA_SECURITY',
      classificationLevel: 'RESTRICTED // LAW ENFORCEMENT SENSITIVE',
    };
    const mockHipaaStates: Record<string, ControlState> = {};
    hipaaControls.forEach(ctrl => {
      mockHipaaStates[ctrl.id] = {
        id: ctrl.id,
        status: 'MET',
        implementationNotes: `Safeguard operationalized for ePHI under ${ctrl.id}.`,
        responsibleRole: 'HIPAA Security Officer',
        lastUpdated: '2026-09-14T10:00:00Z',
        tags: ['HIPAA', 'ePHI'],
      };
    });

    const hipaaDoc = compileHipaaAssessment(hipaaMeta, hipaaControls, mockHipaaStates, mockEvidence);
    assert(hipaaDoc.documentType === 'HIPAA_SECURITY_ASSESSMENT', 'Document type is HIPAA_SECURITY_ASSESSMENT');
    assert(hipaaDoc.sections.some(s => s.id === 'hipaa-sec-1-executive'), 'Contains ePHI Boundary Executive Summary');
    assert(hipaaDoc.sections.some(s => s.id === 'hipaa-sec-2-admin'), 'Contains §164.308 Administrative Safeguards');
    assert(hipaaDoc.sections.some(s => s.id === 'hipaa-sec-3-phys'), 'Contains §164.310 Physical Safeguards');
    assert(hipaaDoc.sections.some(s => s.id === 'hipaa-sec-4-tech'), 'Contains §164.312 Technical Safeguards');
    assert(hipaaDoc.sections.some(s => s.id === 'hipaa-sec-6-attestation'), 'Contains Security Official Attestation');

    // -------------------------------------------------------------
    // Test 6: Universal Report Compiler Router
    // -------------------------------------------------------------
    console.log('\n--- Test 6: Universal Report Compiler Router ---');
    const routedSsp = compileReportDocument('NIST_SP_800_18_SSP', mockMetadata, cmmcL1Controls, mockControlStates);
    assert(routedSsp.documentType === 'NIST_SP_800_18_SSP', 'Router compiles NIST_SP_800_18_SSP');

    const routedPoam = compileReportDocument('POAM', mockMetadata, cmmcL1Controls, mockControlStates);
    assert(routedPoam.documentType === 'POAM', 'Router compiles POAM');

    const routedSoc2 = compileReportDocument('SOC_2_SYSTEM_DESCRIPTION', soc2Meta, soc2Controls, mockSoc2States);
    assert(routedSoc2.documentType === 'SOC_2_SYSTEM_DESCRIPTION', 'Router compiles SOC_2_SYSTEM_DESCRIPTION');

    const routedHipaa = compileReportDocument('HIPAA_SECURITY_ASSESSMENT', hipaaMeta, hipaaControls, mockHipaaStates);
    assert(routedHipaa.documentType === 'HIPAA_SECURITY_ASSESSMENT', 'Router compiles HIPAA_SECURITY_ASSESSMENT');

    // -------------------------------------------------------------
    // Test 7: Printable HTML / PDF Document Engine
    // -------------------------------------------------------------
    console.log('\n--- Test 7: Printable HTML / PDF Engine ---');
    const htmlOutput = generatePrintableHtml(sspDoc, { theme: 'light' });

    assert(htmlOutput.includes('<!DOCTYPE html>'), 'HTML begins with standard DOCTYPE');
    assert(htmlOutput.includes('@media print'), 'HTML includes @media print rules');
    assert(htmlOutput.includes('page-break-after: always'), 'HTML includes page break rules for cover page');
    assert(htmlOutput.includes('classification-banner'), 'HTML includes classification banner');
    assert(htmlOutput.includes('UNCLASSIFIED // CUI'), 'Classification banner contains classification level');
    assert(htmlOutput.includes('cover-title'), 'HTML includes formal cover page title');
    assert(htmlOutput.includes('signature-grid'), 'HTML includes executive signature block');
    assert(htmlOutput.includes('Alex Mercer, CMMC CCA'), 'Signature block includes System Owner');
    assert(htmlOutput.includes('Dr. Evelyn Reed'), 'Signature block includes Primary Assessor');
    assert(htmlOutput.includes('status-badge'), 'HTML renders stylized compliance status badges');

    // Dark theme support check
    const darkHtml = generatePrintableHtml(sspDoc, { theme: 'dark' });
    assert(darkHtml.includes('#0f172a'), 'Dark theme embeds slate dark background color');

    // -------------------------------------------------------------
    // Test 8: Structured Machine-Readable JSON Package Generator
    // -------------------------------------------------------------
    console.log('\n--- Test 8: Machine-Readable JSON Package Generator ---');
    const mockAssessmentState: AssessmentState = {
      version: '2.0.0',
      tenantId: 'tenant-vanguard-01',
      sspMetadata: {
        systemName: mockMetadata.systemName,
        organizationName: mockMetadata.organizationName,
        cageCode: mockMetadata.cageCode,
        systemOwner: mockMetadata.systemOwner,
        authorName: mockMetadata.primaryAssessor,
        assessmentDate: mockMetadata.assessmentDate,
        systemBoundaryScope: mockMetadata.boundaryDescription,
        systemEnvironment: mockMetadata.systemEnvironment,
        cloudServiceProviders: mockMetadata.cloudServiceProviders,
        version: mockMetadata.version,
      },
      controls: mockControlStates,
      evidenceIndex: mockEvidence,
      lastSaved: '2026-09-14T12:00:00Z',
    };

    const pkg = await generateMachineReadablePackage(sspDoc, mockAssessmentState);
    assert(pkg.schemaVersion === '2.0.0', 'JSON package schemaVersion is 2.0.0');
    assert(pkg.tenantId === 'tenant-vanguard-01', 'Package tenantId matches active tenant');
    assert(pkg.framework === 'CMMC_L1', 'Package framework matches assessment framework');
    assert(Boolean(pkg.integrityChecksum), `Generated SHA-256 integrity checksum (found: ${pkg.integrityChecksum.substring(0, 16)}...)`);
    assert(Object.keys(pkg.controls).length === cmmcL1Controls.length, `Package contains all evaluated controls (count: ${Object.keys(pkg.controls).length})`);
    const domainStats = pkg.metrics.domainStats;
    const domainTotal = Object.values(domainStats).reduce((sum, d) => sum + d.total, 0);
    assert(Object.keys(domainStats).length > 0, `Package metrics contain populated domain stats (domains: ${Object.keys(domainStats).join(', ')})`);
    assert(domainTotal === pkg.metrics.totalControls, 'Domain stats totals reconcile with totalControls');
    assert(pkg.evidenceIndex.length === 1, 'Package contains evidence index with hashes');
    assert(pkg.evidenceIndex[0].fileHash === mockEvidence[0].fileHash, 'Evidence SHA-256 hash preserved');

    // #402: a server-backed organization's package carries no stored path
    const serverPkg = await generateMachineReadablePackage(sspDoc, mockAssessmentState, { serverBacked: true });
    assert(serverPkg.evidenceIndex.length === mockEvidence.length && serverPkg.evidenceIndex.every(entry => !('gcsPath' in entry)) && serverPkg.evidenceIndex[0].id === mockEvidence[0].id && serverPkg.evidenceIndex[0].fileHash === mockEvidence[0].fileHash, 'P402-E1 a server-backed package lists every evidence item without a gcsPath key, keeping id and hash');
    assert(pkg.evidenceIndex[0].gcsPath === mockEvidence[0].gcsPath, 'P402-E2 a package built without options (browser-only) still carries the vault key');
    const diskPath = '/app/data/evidence/tenants/t1/controls/AC.L1-3.1.1/ev_1_a.pdf';
    const pathState: AssessmentState = { ...mockAssessmentState, evidenceIndex: [{ ...mockEvidence[0], gcsPath: diskPath }] };
    const pathPkg = await generateMachineReadablePackage(sspDoc, pathState, { serverBacked: true });
    assert(!JSON.stringify(pathPkg).includes('/app/data/evidence') && pathPkg.integrityChecksum.length === 64, 'P402-E3 a stale disk path in the state never reaches a server-backed package, and the checksum is still a SHA-256');

    // #397: the package holds a SHA-256 or null, never a placeholder
    const hashState = (fileHash: string | undefined): AssessmentState => ({ ...mockAssessmentState, evidenceIndex: [{ ...mockEvidence[0], fileHash } as EvidenceItem] });
    for (const placeholder of ['sha256_18c2f_ab12cd34', 'sha256-unavailable']) {
      const phPkg = await generateMachineReadablePackage(sspDoc, hashState(placeholder));
      assert(phPkg.evidenceIndex[0].fileHash === null && !JSON.stringify(phPkg).includes(placeholder), `P397-1 the placeholder "${placeholder}" exports as null and appears nowhere in the package`);
    }
    const noHashPkg = await generateMachineReadablePackage(sspDoc, hashState(undefined));
    assert('fileHash' in noHashPkg.evidenceIndex[0] && noHashPkg.evidenceIndex[0].fileHash === null && JSON.stringify(noHashPkg).includes('"fileHash":null'), 'P397-2 a missing hash keeps the key, with null');
    assert(/^[0-9a-f]{64}$/.test(mockEvidence[0].fileHash as string) && pkg.evidenceIndex[0].fileHash === mockEvidence[0].fileHash, 'P397-3 a recorded SHA-256 exports unchanged');
    // The clock is held so that the two packages differ by the evidence hash only (packageId and exportTimestamp are part of the checksum)
    const realNow = Date.now;
    const realIso = Date.prototype.toISOString;
    let held: Awaited<ReturnType<typeof generateMachineReadablePackage>>[];
    try {
      Date.now = () => 0;
      Date.prototype.toISOString = () => '2026-09-14T12:00:00.000Z';
      held = [
        await generateMachineReadablePackage(sspDoc, hashState('sha256-unavailable')),
        await generateMachineReadablePackage(sspDoc, hashState('sha256-unavailable')),
        await generateMachineReadablePackage(sspDoc, hashState(mockEvidence[0].fileHash)),
      ];
    } finally {
      Date.now = realNow;
      Date.prototype.toISOString = realIso;
    }
    assert(/^[0-9a-f]{64}$/.test(held[0].integrityChecksum) && held[0].integrityChecksum === held[1].integrityChecksum && held[0].integrityChecksum !== held[2].integrityChecksum, 'P397-4 the checksum of a placeholder package is a SHA-256 of what it holds: stable, and different with a recorded hash');

    // Verify SHA-256 computation utility
    const testHash = await computeSha256('EVENT_HORIZON_GRC_AUDIT_PAYLOAD');
    assert(testHash.length === 64, `SHA-256 hex digest has exact 64 character length (found: ${testHash.length})`);

    // -------------------------------------------------------------
    // Test 9: POA&M CSV Exporter
    // -------------------------------------------------------------
    console.log('\n--- Test 9: POA&M CSV Exporter ---');
    const csvOutput = generatePoamCsv(poamDoc.poamEntries || []);
    assert(csvOutput.includes('"Weakness ID","Control ID","Control Title"'), 'CSV contains standard POA&M headers');
    assert(csvOutput.includes('POAM-'), 'CSV contains generated weakness IDs');
    assert(csvOutput.includes('AC.L1-b.1.i'), 'CSV contains the guide control ID');
    assert(csvOutput.includes('"IN_PROGRESS"') || csvOutput.includes('"NOT_MET"'), 'CSV contains status values');

    // -------------------------------------------------------------
    // Test 10: #151 a document says "not recorded" instead of inventing a value
    // -------------------------------------------------------------
    console.log('\n--- Test 10: #151 not-recorded values ---');
    const blank: ReportMetadata = { ...mockMetadata, systemName: '', organizationName: '', cageCode: '', samStatus: '', systemOwner: '', primaryAssessor: '', boundaryDescription: '', cloudServiceProviders: '' };
    const INVENTED_151 = [
      'Pitch Black Cyber', 'Health Technologies Group', 'Defense Contracting Information Network', 'Enterprise SaaS Multi-Tenant Platform',
      'Electronic Health Data Enclave', 'Defense Industrial Base Contractor', 'Corporate Operations Enclave', '99.95', 'uptime availability',
      'encrypted at rest using AES-256', 'bi-weekly', 'reviewed monthly', 'Third-Party Compliance Assessor', 'Third-Party Healthcare Compliance Assessor',
      'AICPA Certified CPA Firm', 'Lead Information System Owner', 'operations and compliance boundary', 'Organization Enclave', 'Lead Compliance Assessor',
      'Compliance & Audit Assessment Team', 'The system boundary encompasses', 'The ePHI boundary encompasses', 'automated continuous checks verified',
    ];
    const itemOf = (doc: { sections: ReportSection[] }, label: string) => {
      for (const sec of doc.sections) for (const sub of sec.subsections || []) for (const it of sub.items || []) if (it.label === label) return it.value;
      return undefined;
    };
    const subTitled = (doc: { sections: ReportSection[] }, prefix: string) => {
      for (const sec of doc.sections) for (const sub of sec.subsections || []) if (sub.title.startsWith(prefix)) return sub;
      return undefined;
    };
    const blankSsp = compileNistSSP(blank, cmmcL1Controls, mockControlStates);
    assert(itemOf(blankSsp, 'System Name') === NO_SYSTEM_NAME_RECORDED, 'S151-1 SSP 1.1 states no system name is recorded');
    assert(itemOf(blankSsp, 'Organization Name') === NO_ORGANIZATION_RECORDED, 'S151-1 SSP 1.1 states no organization is recorded');
    assert(itemOf(blankSsp, 'CAGE Code') === NO_CAGE_CODE_RECORDED, 'S151-1 SSP 1.1 states no CAGE code is recorded');
    assert(itemOf(blankSsp, 'SAM.gov Status') === NO_SAM_STATUS_RECORDED, 'S151-1 SSP 1.1 states no SAM status is recorded');
    assert(itemOf(blankSsp, 'System Owner') === NO_SYSTEM_OWNER_RECORDED, 'S151-1 SSP 1.1 states no system owner is recorded');
    assert(itemOf(blankSsp, 'Primary Assessor / Author') === NO_ASSESSOR_RECORDED, 'S151-1 SSP 1.1 states no assessor is recorded');
    assert(subTitled(blankSsp, '2.1 ')?.content === NO_BOUNDARY_RECORDED, 'S151-2 SSP 2.1 states no boundary is recorded');
    assert(blankSsp.subtitle === 'NIST SP 800-18 / NIST SP 800-171 System Security Plan for the system', 'S151-3 SSP subtitle names "the system"');
    assert(itemOf(blankSsp, 'Information System Owner') === NO_SYSTEM_OWNER_RECORDED, 'S151-3 SSP attestation names no invented owner and no signature suffix');
    assert(itemOf(blankSsp, 'Primary Assessor / Lead Auditor') === NO_ASSESSOR_RECORDED, 'S151-3 SSP attestation names no invented assessor and no attested suffix');
    const fullSsp = compileNistSSP(mockMetadata, cmmcL1Controls, mockControlStates);
    assert(itemOf(fullSsp, 'Organization Name') === 'Vanguard Defense Systems, LLC', 'S151-4 SSP 1.1 states the recorded organization');
    assert(subTitled(fullSsp, '2.1 ')?.content === mockMetadata.boundaryDescription, 'S151-4 SSP 2.1 states the recorded boundary');
    assert(itemOf(fullSsp, 'Information System Owner') === 'Alex Mercer, CMMC CCA', 'S151-4 SSP attestation prints the recorded owner as a bare name');

    const blankSoc2 = compileSoc2SystemDescription({ ...blank, framework: 'SOC_2_TYPE_II' }, soc2Controls, mockSoc2States, mockEvidence);
    assert(itemOf(blankSoc2, 'Service Organization') === NO_ORGANIZATION_RECORDED && itemOf(blankSoc2, 'System Evaluated') === NO_SYSTEM_NAME_RECORDED, 'S151-5 SOC 2 1.1 states no organization and no system name are recorded');
    assert(itemOf(blankSoc2, 'System Owner') === NO_SYSTEM_OWNER_RECORDED && itemOf(blankSoc2, 'Independent Service Auditor') === NO_ASSESSOR_RECORDED, 'S151-5 SOC 2 1.1 states no owner and no auditor are recorded');
    assert(subTitled(blankSoc2, '1.2')?.content === NO_SERVICE_COMMITMENTS_RECORDED, 'S151-5 SOC 2 1.2 states no service commitments are recorded');
    assert((subTitled(blankSoc2, '1.3')?.content || '').startsWith(NO_BOUNDARY_RECORDED), 'S151-5 SOC 2 1.3 states no boundary is recorded');
    assert((blankSoc2.subtitle || '').endsWith('for the system'), 'S151-5 SOC 2 subtitle names "the system"');
    assert(subTitled(soc2Doc, '1.2')?.content === NO_SERVICE_COMMITMENTS_RECORDED && !JSON.stringify(soc2Doc).includes('99.95'), 'S151-6 SOC 2 invents no uptime commitment even with full metadata');
    const emptySoc2 = compileSoc2SystemDescription(soc2Meta, soc2Controls, {}, mockEvidence);
    const soc2Rows = (emptySoc2.sections.find(s => s.id === 'soc2-sec-3-control-activities')?.subsections || [])
      .flatMap(sub => ((sub.table?.rows || []) as (string | number)[][]).map(r => (Array.isArray(r) ? r : (r as { cells: (string | number)[] }).cells)));
    assert(soc2Rows.length > 0 && soc2Rows.every(r => r[4] === 'No implementation narrative documented.' && r[6] === 'No files attached'), 'S151-7 SOC 2 control rows without a narrative or evidence say so');

    const blankHipaa = compileHipaaAssessment({ ...blank, framework: 'HIPAA_SECURITY' }, hipaaControls, mockHipaaStates, mockEvidence);
    assert(itemOf(blankHipaa, 'Covered Entity / Business Associate') === NO_ORGANIZATION_RECORDED && itemOf(blankHipaa, 'Designated ePHI System Name') === NO_SYSTEM_NAME_RECORDED, 'S151-8 HIPAA 1.1 states no entity and no system name are recorded');
    assert(itemOf(blankHipaa, 'HIPAA Security Official') === NO_SECURITY_OFFICIAL_RECORDED && itemOf(blankHipaa, 'Lead Assessor / Auditor') === NO_ASSESSOR_RECORDED, 'S151-8 HIPAA 1.1 states no security official and no assessor are recorded');
    assert(subTitled(blankHipaa, '1.2')?.content === NO_BOUNDARY_RECORDED, 'S151-8 HIPAA 1.2 states exactly that no boundary is recorded');
    assert((blankHipaa.subtitle || '').endsWith('ePHI System: the system'), 'S151-8 HIPAA subtitle names "the system"');
    assert(subTitled(hipaaDoc, '1.2')?.content === mockMetadata.boundaryDescription, 'S151-9 HIPAA 1.2 is the recorded boundary and nothing appended');
    const hipaaSec6 = hipaaDoc.sections.find(s => s.id === 'hipaa-sec-6-attestation')?.content || '';
    assert(!hipaaSec6.includes('reviewed monthly') && !hipaaSec6.includes('All addressable specifications have been assessed'), 'S151-9 HIPAA section 6 asserts no review cadence or addressable assessment');

    const blankPoam = compilePOAM(blank, cmmcL1Controls, mockControlStates);
    assert(blankPoam.subtitle === 'Formal Deficiency Tracking & Corrective Action Plan for the system', 'S151-10 POA&M subtitle names "the system"');
    assert((blankPoam.sections[0].summary || '').endsWith('for the system.'), 'S151-10 POA&M summary names "the system"');
    assert(!(blankPoam.sections.find(s => s.id === 'poam-sec-4-governance')?.content || '').includes('bi-weekly'), 'S151-10 POA&M states no review cadence');
    assert(itemOf(blankPoam, 'System Owner Attestation') === NO_SYSTEM_OWNER_RECORDED, 'S151-10 POA&M attestation names no invented owner');

    const blankJson = [blankSsp, blankSoc2, blankHipaa, blankPoam].map(d => JSON.stringify(d));
    assert(INVENTED_151.every(lit => blankJson.every(j => !j.includes(lit))), `S151-11 no compiler emits an invented literal for blank metadata (${INVENTED_151.filter(lit => blankJson.some(j => j.includes(lit))).join(' | ')})`);
    const blankHtml = generatePrintableHtml(blankSsp, blank);
    assert(blankHtml.includes('Not recorded • Not recorded') && !blankHtml.includes('• Active<'), 'S151-12 the printable cover page says "Not recorded" for CAGE and SAM');
    assert(NO_CSP_RECORDED === NO_CSP_DEFAULT, 'S151-13 NO_CSP_RECORDED is the one defined in documentDefaults');

    // B-1: export readiness
    assert(getExportGaps('NIST_SP_800_18_SSP', mockMetadata).length === 0, 'B-1 a complete SSP has no export gaps');
    const gapSys = getExportGaps('NIST_SP_800_18_SSP', { ...mockMetadata, systemName: '  ' });
    assert(gapSys.length === 1 && gapSys[0].field === 'systemName', 'B-1 a whitespace-only system name is one gap');
    assert(getExportGaps('POAM', { ...mockMetadata, boundaryDescription: '' }).length === 0, 'B-1 a POA&M needs no boundary description');
    assert(getExportGaps('SOC_2_SYSTEM_DESCRIPTION', blank).filter(g => !g.advisory).length === 4, 'B-1 a blank SOC 2 description has four gaps that stop an export');
    assert(getExportGaps('NIST_SP_800_18_SSP', { ...mockMetadata, cageCode: '' }).every(g => g.advisory), 'B-1 a missing CAGE code is advisory only');

    // R1: values written by the old "Save & Sync Metadata" read back as never recorded
    const legacyMeta = { ...createDefaultSspMetadata({ id: 't1', name: 'Real Org' } as Tenant), organizationName: 'Organization Enclave', authorName: 'Lead Compliance Assessor', systemBoundaryScope: 'The system boundary encompasses corporate identity tenants, managed endpoints.' };
    const cleanedMeta = scrubInventedMetadata(legacyMeta);
    assert(cleanedMeta.organizationName === '' && cleanedMeta.authorName === '' && cleanedMeta.systemBoundaryScope === '', 'S151-25 the scrub empties the three seeded legacy values');
    assert(scrubInventedMetadata({ ...legacyMeta, authorName: 'Compliance & Audit Assessment Team' }).authorName === '', 'S151-25 the scrub empties the second legacy author value');
    const realMeta = { ...legacyMeta, organizationName: 'Vanguard', authorName: 'Dr. Reed', systemBoundaryScope: 'Our enclave.' };
    assert(scrubInventedMetadata(realMeta) === realMeta, 'S151-25 the scrub leaves real values alone (same object)');

    // -------------------------------------------------------------
    // Test 11: #196 #197 #198 #200 documents state only what is recorded
    // -------------------------------------------------------------
    console.log('\n--- Test 11: #196 #197 #198 #200 recorded-only documents ---');
    type Row = (string | number)[] | { cells: (string | number)[] };
    const cellsOf = (r: Row) => (Array.isArray(r) ? r : r.cells);
    const sectionRows = (doc: { sections: ReportSection[] }, id: string) => {
      const sec = doc.sections.find(s => s.id === id);
      return [...(sec?.table?.rows || []), ...(sec?.subsections || []).flatMap(sub => sub.table?.rows || [])].map(r => cellsOf(r as Row));
    };

    const emptyPoam = compilePOAM(mockMetadata, cmmcL1Controls, {});
    const emptyEntries = emptyPoam.poamEntries || [];
    assert(emptyEntries.length === cmmcL1Controls.length, 'S198-1 a POA&M with no recorded states has one entry per control');
    assert(emptyEntries.every(e => e.responsibleRole === NOT_RECORDED && e.scheduledCompletionDate === NOT_RECORDED && e.requiredResources === NOT_RECORDED), 'S198-1 every role, date and resource is not recorded');
    const legacyStates: Record<string, ControlState> = {};
    cmmcL1Controls.forEach(c => { legacyStates[c.id] = { id: c.id, status: 'NOT_STARTED', implementationNotes: '', responsibleRole: 'IT / Security Lead', lastUpdated: '', tags: [] }; });
    assert((compilePOAM(mockMetadata, cmmcL1Controls, legacyStates).poamEntries || []).every(e => e.responsibleRole === NOT_RECORDED), 'S198-2 the legacy default role prints as not recorded');
    assert(JSON.stringify(compilePOAM(mockMetadata, cmmcL1Controls, mockControlStates).poamEntries) === JSON.stringify(compilePOAM({ ...mockMetadata, assessmentDate: '' }, cmmcL1Controls, mockControlStates).poamEntries), 'S198-3 the POA&M entries do not depend on the assessment date');

    const noStateSsp = compileNistSSP(mockMetadata, cmmcL1Controls, {});
    const noStateSoc2 = compileSoc2SystemDescription(soc2Meta, soc2Controls, {}, []);
    const noStateHipaa = compileHipaaAssessment(hipaaMeta, hipaaControls, {}, []);
    const roleRows = [
      ...sectionRows(noStateSsp, 'sec-3-control-narratives'),
      ...sectionRows(noStateSoc2, 'soc2-sec-3-control-activities'),
      ...['hipaa-sec-2-admin', 'hipaa-sec-3-phys', 'hipaa-sec-4-tech', 'hipaa-sec-5-org-doc'].flatMap(id => sectionRows(noStateHipaa, id)),
    ];
    assert(roleRows.length > 0 && roleRows.every(r => r[5] === NOT_RECORDED), 'S198-4 every control row states the role as not recorded when none is');
    const noStateJson = [noStateSsp, noStateSoc2, noStateHipaa, emptyPoam].map(d => JSON.stringify(d));
    const INVENTED_198 = ['Security Engineering Lead', 'HIPAA Compliance Officer', '$4,200', '$10,500', 'Engineering: ', 'System currently lacks'];
    assert(INVENTED_198.every(lit => noStateJson.every(j => !j.includes(lit))), 'S198-4 no document carries an invented role, cost or deficiency claim');
    const milestoneSubs = emptyPoam.sections.find(s => s.id === 'poam-sec-3-milestones')?.subsections || [];
    assert(milestoneSubs.length > 0 && milestoneSubs.every(s => (s.content || '').includes(NO_MILESTONES_RECORDED) && !s.table), 'S198-5 every weakness states that no milestones are recorded and prints no milestone table');

    const soc2Sec2Cells = sectionRows(soc2Doc, 'soc2-sec-2-summary').flat().map(c => String(c));
    assert(!soc2Sec2Cells.includes('Tested') && !soc2Sec2Cells.includes('Integrated'), 'S196-1 SOC 2 section 2 hard-codes no test result');
    assert(['Operating Effectively', 'CUEC-01', 'hardware destruction', 'Tested'].every(lit => !JSON.stringify(soc2Doc).includes(lit)), 'S196-1 the SOC 2 description carries no invented test result, CUEC or subservice claim');
    const availRow = sectionRows(noStateSoc2, 'soc2-sec-2-summary').find(r => r[0] === 'Availability');
    const availCount = soc2Controls.filter(c => c.domain === 'A1').length;
    assert(!!availRow && availRow[1] === availCount && availRow[2] === 0 && availRow[4] === availCount && availRow[5] === '0%', 'S196-2 the Availability row counts recorded statuses from the controls');
    assert(subTitled(soc2Doc, '4.1')?.content === NO_CUECS_RECORDED, 'S196-3 SOC 2 4.1 states that no CUECs are recorded');
    assert(generatePrintableHtml(poamDoc, mockMetadata as never).includes('status-not-met">NOT_MET<') && !generatePrintableHtml(poamDoc, mockMetadata as never).includes('status-met">NOT_MET<'), 'S196-4 a NOT_MET status renders the not-met badge');

    // #236: the badge colour is an exact allow-list, never a substring match
    assert(['NON_COMPLIANT', 'NOT COMPLIANT', 'UNMET', 'Unmet', 'met', 'MET ', 'NOT_MET_X'].every(v => statusBadgeClass(v) === null), 'S236-1 look-alike statuses get no badge colour');
    assert(
      statusBadgeClass('MET') === 'status-met' && statusBadgeClass('NOT_MET') === 'status-not-met' && statusBadgeClass('IN_PROGRESS') === 'status-in-progress' && statusBadgeClass('NOT_STARTED') === 'status-not-started' &&
      statusBadgeClass('Not met') === 'status-not-met' && statusBadgeClass('Met (self-assessed)') === 'status-met' && statusBadgeClass('Deficiency / Gap') === 'status-not-met' &&
      statusBadgeClass('Remediation Underway') === 'status-in-progress' && statusBadgeClass('Compliant / Implemented') === 'status-met' && statusBadgeClass('3 Deficiencies') === 'status-not-met' && statusBadgeClass('2 Open') === 'status-not-started',
      'S236-2 each status the compilers emit maps to its badge'
    );
    const s236Html = generatePrintableHtml({ ...poamDoc, sections: [{ id: 's236', title: 'S236', table: { headers: ['Control ID', 'Status'], rows: [['X-1', 'NON_COMPLIANT'], ['X-2', 'NOT COMPLIANT'], ['X-3', 'UNMET'], ['X-4', 'NOT_MET']] } }] });
    assert(
      s236Html.includes('<td>NON_COMPLIANT</td>') && s236Html.includes('<td>NOT COMPLIANT</td>') && s236Html.includes('<td>UNMET</td>') && !/status-badge[^>]*">NON_COMPLIANT</.test(s236Html) && s236Html.includes('status-not-met">NOT_MET<'),
      'S236-3 an unknown status renders as plain text, a known one as its badge'
    );
    const s236Cycle = ['MET', 'IN_PROGRESS', 'NOT_MET', 'NOT_STARTED'] as const;
    const s236States = (controls: typeof cmmcL1Controls, allMet: boolean): Record<string, ControlState> => {
      const out: Record<string, ControlState> = {};
      controls.forEach((c, i) => { out[c.id] = { id: c.id, status: allMet ? 'MET' : s236Cycle[i % 4], implementationNotes: 'Recorded.', responsibleRole: 'Lead', lastUpdated: '2026-09-14T10:00:00Z', tags: [] }; });
      return out;
    };
    const s236Docs = [
      compileNistSSP(mockMetadata, cmmcL1Controls, s236States(cmmcL1Controls, false), mockEvidence),
      compileNistSSP(mockMetadata, cmmcL1Controls, s236States(cmmcL1Controls, true), mockEvidence),
      compilePOAM(mockMetadata, cmmcL1Controls, s236States(cmmcL1Controls, false)),
      compileSoc2SystemDescription(soc2Meta, soc2Controls, s236States(soc2Controls, false), mockEvidence),
      compileHipaaAssessment(hipaaMeta, hipaaControls, s236States(hipaaControls, false), mockEvidence),
    ];
    const s236Cells: string[] = [];
    const s236Collect = (table: { headers: string[]; rows: (string | number)[][] | { cells: (string | number)[] }[] } | undefined) => {
      if (!table) return;
      table.headers.forEach((h, col) => {
        if (!/status|compliance posture/i.test(h)) return;
        for (const row of table.rows) s236Cells.push(String((Array.isArray(row) ? row : row.cells)[col] ?? ''));
      });
    };
    s236Docs.forEach(d => d.sections.forEach(sec => { s236Collect(sec.table); (sec.subsections || []).forEach(sub => s236Collect(sub.table)); }));
    const s236Offenders = [...new Set(s236Cells.filter(c => statusBadgeClass(c) === null))];
    if (s236Offenders.length) console.error('  offenders:', s236Offenders);
    assert(s236Cells.length > 0 && s236Offenders.length === 0, `S236-4 every status the compilers print has a badge (${s236Cells.length} cells)`);

    const blankTenant = { id: 't-blank', name: '', cageCode: '', samStatus: 'ACTIVE', systemName: '', systemOwner: '', industry: '', createdAt: '', updatedAt: '' } as Tenant;
    const blankPolicy = generatePolicyDocument(blankTenant, 'AC', 'Access Control', 'CMMC_L1');
    assert(blankPolicy.includes(`**Organization:** ${NO_ORGANIZATION_RECORDED}`) && !blankPolicy.includes('undefined'), 'S200-1 a policy for a blank tenant states no organization and prints no "undefined"');
    assert(!/ENTRA|DEFENDER|AZURE|INTUNE|SENTINEL|Entra|Defender|Azure|Intune|Sentinel/.test(blankPolicy), 'S200-1 a policy for a tenant without a stack names no vendor');
    const acObjectiveCount = cmmcL1Controls.filter(c => c.domain === 'AC').reduce((n, c) => n + getControlObjectives(c.id, c.title, c.assessmentObjectives, undefined, 'CMMC_L1').length, 0);
    assert(acObjectiveCount === 19, `S200-2 the Level 1 guide has 19 access-control objectives (6+2+6+5), got ${acObjectiveCount}`);
    assert(acObjectiveCount > 0 && blankPolicy.split(NO_STACK_PROFILE_RECORDED).length - 1 === acObjectiveCount, 'S200-2 every objective states that no stack profile is recorded');
    const stackTenant = { ...blankTenant, name: 'Acme', systemName: 'Enclave', systemOwner: 'Owner', stackProfile: { identityProvider: 'OKTA', edrSolution: 'GENERIC_AV', infrastructure: 'ON_PREM_RHEL', mdmSolution: 'MANUAL_GPO', siemSolution: 'LOCAL_AUDITD' } } as Tenant;
    const zzPolicy = generatePolicyDocument(stackTenant, 'ZZ', 'Zeta', 'NIST_800_53_REV5');
    assert(zzPolicy.includes('### ZZ-1') && zzPolicy.includes(NO_FAMILY_IMPLEMENTATION_RECORDED) && !zzPolicy.includes('continuously enforced'), 'S200-3 a family without catalog controls states no implementation and no continuous enforcement');

    // Markdown must keep a blank line after every heading and list the metadata as bullets, so any renderer reads it the same
    const headingsHaveBlankLine = (md: string) => {
      const mdLines = md.split('\n');
      return mdLines.every((l, i) => !/^#{1,6} /.test(l) || mdLines[i + 1] === '');
    };
    assert(headingsHaveBlankLine(zzPolicy) && headingsHaveBlankLine(blankPolicy) && blankPolicy.includes('- **Organization:** '), 'S200-4 every policy heading is followed by an empty line and the metadata is a bullet list');
    const sspMdState = createInitialState({ ...stackTenant, primaryFramework: 'CMMC_L1' } as Tenant, 'CMMC_L1');
    const sspMdControls = getFrameworkControls('CMMC_L1');
    const sspMd = buildSspMarkdown(sspMdState, sspMdControls, 'CMMC_L1');
    assert(headingsHaveBlankLine(sspMd) && sspMd.includes('- **Organization:** ') && sspMd.split('\n### ').length - 1 === sspMdControls.length, 'S200-5 the SSP Markdown has a blank line after every heading, bulleted metadata and one section per control');

    // #293: the SSP prints the control-level notes, then the objective narratives (CMMC only)
    const agCtrl = sspMdControls.find((c) => c.id === 'AC.L1-3.1.1')!;
    const agLetter = guideObjectives('3.1.1', 'CMMC_L1')[0].letter;
    const agObjId = `${agCtrl.id}[${agLetter}]`;
    const agNarrative = 'Narrative text for the first objective AG1.';
    const agObjectives = { [agObjId]: { id: agObjId, controlId: agCtrl.id, letter: agLetter, text: '', status: 'MET', prefilledTemplate: '', implementationNarrative: agNarrative, linkedEvidenceIds: [], isAutoVerifiedByTelemetry: false } } as const;
    const agStates: Record<string, ControlState> = { [agCtrl.id]: { ...createInitialState(stackTenant, 'CMMC_L1').controls[agCtrl.id], implementationNotes: 'Control-level statement.' } };
    const agDoc = compileNistSSP({ ...mockMetadata, framework: 'CMMC_L1' }, [agCtrl], agStates, [], agObjectives as any);
    const agRow = (agDoc.sections.find((s) => s.id === 'sec-3-control-narratives')?.subsections || []).flatMap((s) => ((s.table?.rows || []) as (string | number)[][]).map((r) => (Array.isArray(r) ? r : (r as unknown as { cells: (string | number)[] }).cells)))[0];
    const agExpected = composeImplementationStatement(agCtrl.id, 'Control-level statement.', agObjectives as any, 'CMMC_L1').text;
    assert(agExpected.startsWith('Control-level statement.\n\n[') && agExpected.includes(agNarrative) && agRow[4] === agExpected, 'AG1 the compiled SSP row holds the notes then the objective narrative');
    const agNoObjectives = compileNistSSP({ ...mockMetadata, framework: 'CMMC_L1' }, [agCtrl], agStates, []);
    const agRowPlain = (agNoObjectives.sections.find((s) => s.id === 'sec-3-control-narratives')?.subsections || []).flatMap((s) => ((s.table?.rows || []) as (string | number)[][]).map((r) => (Array.isArray(r) ? r : (r as unknown as { cells: (string | number)[] }).cells)))[0];
    assert(agRowPlain[4] === 'Control-level statement.', 'AG1b without objectives the row is the notes byte for byte');
    const agMdState = { ...sspMdState, controls: { ...sspMdState.controls, ...agStates }, objectives: agObjectives } as unknown as AssessmentState;
    const agMd = buildSspMarkdown(agMdState, [agCtrl], 'CMMC_L1');
    assert(agMd.includes(`[${agLetter}] ${agNarrative}`) && agMd.includes('Control-level statement.'), 'AG2 the Markdown SSP prints the objective narrative');
    const agMdPlain = buildSspMarkdown({ ...agMdState, objectives: undefined }, [agCtrl], 'CMMC_L1');
    assert(!agMdPlain.includes(agNarrative) && agMdPlain.includes('Control-level statement.\n\n'), 'AG3 without objectives the Markdown holds the notes only');
    // #305: notes that are only whitespace, with no objective narrative, print the placeholder
    const wsStates = { ...sspMdState.controls, [agCtrl.id]: { ...sspMdState.controls[agCtrl.id], implementationNotes: '  \n ' } };
    const wsMd = buildSspMarkdown({ ...sspMdState, controls: wsStates, objectives: undefined } as unknown as AssessmentState, [agCtrl], 'CMMC_L1');
    assert(wsMd.includes('**Implementation Statement:**\n\n_No implementation narrative provided._\n\n'), 'AG3b whitespace-only notes print the placeholder in the Markdown SSP');
    const normSrc = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8').replace(/\r\n/g, '\n');
    const compilersSrc = normSrc('src/data/reports/documentCompilers.ts');
    const nistSlice = compilersSrc.slice(compilersSrc.indexOf('export function compileNistSSP('), compilersSrc.indexOf('export function compilePOAM('));
    assert(nistSlice.includes('composeImplementationStatement(') && nistSlice.indexOf('composeImplementationStatement(') < nistSlice.indexOf('applyFipsModules('), 'AG4 compileNistSSP composes the statement before the FIPS modules are applied');
    const storageSrc = normSrc('src/services/storageService.ts');
    assert(storageSrc.slice(storageSrc.indexOf('export function buildSspMarkdown(')).includes('composeImplementationStatement('), 'AG5 buildSspMarkdown composes the statement');
    assert(normSrc('src/components/ssp/SSPBuilder.tsx').split('composeImplementationStatement(').length - 1 === 2, 'AG6 the SSP page composes the statement on screen and in the plaintext copy');
    assert(/compileNistSSP\([\s\S]*?objectivesForReport,\s*options\.controlPoam\s*\);/.test(normSrc('src/data/storage/offboardingEngine.ts')), 'AG7 the handover SSP receives the objectives and the recorded control POA&M fields (#304)');

    // #294 (U5): the SSP prints the display label of a status, never the enum; the machine-readable outputs keep the enum
    const u5Labels = new Set(['Met', 'In progress', 'Not met', 'Not started']);
    const u5Cells = sectionRows(compileNistSSP(mockMetadata, cmmcL1Controls, s236States(cmmcL1Controls, false), mockEvidence), 'sec-3-control-narratives').map(r => r[3]);
    assert(u5Cells.length === cmmcL1Controls.length && u5Cells.every(c => u5Labels.has(c)) && new Set(u5Cells).size === 4, `U5-1 the section 3 status cells are display labels, all four in use (${[...new Set(u5Cells)].join(', ')})`);
    assert(sspMd.includes('- **Evaluation Status:** **Not started**\n') && !/\*\*(NOT_STARTED|IN_PROGRESS|NOT_MET|MET)\*\*/.test(sspMd), 'U5-2 the SSP Markdown prints "Not started", not the enum');
    assert(Object.values(pkg.controls).every(c => ['MET', 'IN_PROGRESS', 'NOT_MET', 'NOT_STARTED'].includes(c.status)), 'U5-3 the machine-readable package keeps the status enum');

    const attestDocs = [fullSsp, poamDoc, soc2Doc, hipaaDoc];
    const SUFFIXES_197 = ['(Signature on Record)', '(Attested)', '(Approved)', '(Concurred)', '(Signed)', '(Verified)'];
    assert(attestDocs.every(d => SUFFIXES_197.every(s => !JSON.stringify(d).includes(s))), 'S197-1 no attestation carries a signature or approval suffix');
    const contentOf = (d: { sections: ReportSection[] }, id: string) => d.sections.find(s => s.id === id)?.content || '';
    assert([contentOf(fullSsp, 'sec-4-attestation'), contentOf(poamDoc, 'poam-sec-4-governance'), contentOf(soc2Doc, 'soc2-sec-5-assertion'), contentOf(hipaaDoc, 'hipaa-sec-6-attestation')].every(c => c.startsWith(UNSIGNED_ATTESTATION_NOTE)), 'S197-2 every attestation starts with the unsigned note');
    assert(itemOf(soc2Doc, 'Primary Assessor / Service Auditor') === undefined, 'S197-3 the management assertion has no service auditor row');
    const sigHtml = generatePrintableHtml(fullSsp, mockMetadata as never);
    assert(!/class="signature-line">[^<]+</.test(sigHtml) && !sigHtml.includes('Certified Lead Assessor'), 'S197-4 the cover signature lines are blank and nobody is called certified');

    // #323: nobody signed, so the cover names nobody; dates are the local date, not the UTC date
    assert(localDateIso(new Date(2026, 10, 20, 23, 30)) === '2026-11-20' && localDateIso(new Date(2026, 0, 5)) === '2026-01-05', 'S323-1 localDateIso is the local calendar date, zero padded');
    const ownerHtml = generatePrintableHtml(fullSsp, { ...mockMetadata, systemOwner: 'Owner-323' } as never);
    assert(!ownerHtml.includes('Name: Owner-323') && ownerHtml.includes(`Name: ${SIGNATURE_BLANK}`), 'S323-2 the cover signature block names nobody');
    const dateBefore = localDateIso();
    const noDateGenerated = itemOf(compileNistSSP({ ...mockMetadata, assessmentDate: '' }, cmmcL1Controls, mockControlStates), 'Generated');
    const dateAfter = localDateIso();
    assert(noDateGenerated === dateBefore || noDateGenerated === dateAfter, `S323-3 a blank assessment date falls back to the local date (found: ${noDateGenerated})`);
    const dateBefore2 = localDateIso();
    const defaultDate = createDefaultSspMetadata({ id: 't323', name: 'Org' } as Tenant).assessmentDate;
    const dateAfter2 = localDateIso();
    assert(defaultDate === dateBefore2 || defaultDate === dateAfter2, `S323-4 the default SSP metadata date is the local date (found: ${defaultDate})`);
    assert(!nistSlice.includes("toISOString().split('T')[0]"), 'S323-5 compileNistSSP has no UTC date fallback');

    // #199: principal service commitments
    const scDoc = compileSoc2SystemDescription({ ...soc2Meta, serviceCommitments: 'SC-199 recorded.' }, soc2Controls, mockSoc2States, mockEvidence);
    assert(subTitled(scDoc, '1.2')?.content === 'SC-199 recorded.', 'S199-1 SOC 2 1.2 prints the recorded service commitments');
    const scBlank = compileSoc2SystemDescription({ ...soc2Meta, serviceCommitments: '   ' }, soc2Controls, mockSoc2States, mockEvidence);
    assert(subTitled(scBlank, '1.2')?.content === NO_SERVICE_COMMITMENTS_RECORDED, 'S199-2 blank service commitments print as not recorded');
    const scGaps = getExportGaps('SOC_2_SYSTEM_DESCRIPTION', blank);
    assert(scGaps.length === 5 && scGaps.filter(g => g.advisory).length === 1 && scGaps.find(g => g.advisory)?.field === 'serviceCommitments', 'S199-3 a blank SOC 2 description has one advisory gap, the service commitments');
    assert(getExportGaps('SOC_2_SYSTEM_DESCRIPTION', { ...mockMetadata, serviceCommitments: 'x' }).length === 0, 'S199-4 a complete SOC 2 description with service commitments has no gaps');

    // SSP profile (#238, #241, #242, #246): export readiness, the compiled outline, the Markdown and the control matrix column
    const profMeta = { ...mockMetadata, framework: 'CMMC_L2' as const };
    const profItems = computeSspCompleteness(sspCompletenessFromReport(profMeta, null)).sections.flatMap(s => s.items);
    const profGaps = getExportGaps('NIST_SP_800_18_SSP', profMeta, { profile: null, framework: 'CMMC_L2' });
    const profRequiredIds = profItems.filter(i => !i.reportField && i.severity === 'required' && i.missing).map(i => i.id);
    assert(JSON.stringify(profGaps.filter(g => g.sspSection && !g.advisory).map(g => g.field)) === JSON.stringify(profRequiredIds) && profRequiredIds.length > 0, 'B-2 the profile gaps of a CMMC L2 SSP are the registry\'s required items without a report field');
    const profSectionGaps = (id: string) => profGaps.filter(g => g.sspSection === id && !g.advisory);
    assert(profSectionGaps('identification').length === 4 && profSectionGaps('roles').map(g => g.field).join() === 'role:isso_ciso,role:ir_reporting_primary' && profSectionGaps('maintenance').length === 4, 'B-2b identification (identifier and C/I/A), roles (ISSO, IR primary) and the four maintenance answers are listed', profGaps.map(g => g.field));
    assert(getExportGaps('NIST_SP_800_18_SSP', profMeta).every(g => !g.sspSection), 'B-2c without the third argument no profile gap is listed');
    const blankGapFields = getExportGaps('NIST_SP_800_18_SSP', blank, { profile: null, framework: 'CMMC_L1' }).filter(g => !g.sspSection && !g.advisory).map(g => g.field).sort().join();
    const blankRegistry = computeSspCompleteness(sspCompletenessFromReport(blank, null)).sections.flatMap(s => s.items).filter(i => i.reportField && i.severity === 'required' && i.missing).map(i => i.reportField as string).sort().join();
    assert(blankGapFields === blankRegistry && blankGapFields !== '', 'B-3 the required report-field gaps of a blank SSP equal the registry\'s required, missing report-field items', { blankGapFields, blankRegistry });
    assert(getExportGaps('POAM', blank, { profile: null, framework: 'CMMC_L2' }).every(g => !g.sspSection), 'B-4 a POA&M lists no SSP profile gap');

    const allModerate: SspProfile = { systemIdentifier: 'SYS-ID-1', confidentialityImpact: 'MODERATE', integrityImpact: 'MODERATE', availabilityImpact: 'MODERATE' };
    const profSsp = compileNistSSP({ ...mockMetadata, sspProfile: allModerate }, cmmcL1Controls, mockControlStates);
    assert(itemOf(profSsp, 'Confidentiality Impact') === 'MODERATE' && itemOf(profSsp, 'System Unique Identifier') === 'SYS-ID-1' && itemOf(profSsp, 'Overall Security Categorization') === 'MODERATE', 'AG-P1 1.1 prints the recorded categorization and identifier');
    const noProfSsp = compileNistSSP(mockMetadata, cmmcL1Controls, mockControlStates);
    assert(itemOf(noProfSsp, 'System Unique Identifier') === NOT_RECORDED && itemOf(noProfSsp, 'Confidentiality Impact') === NOT_RECORDED && itemOf(noProfSsp, 'Overall Security Categorization') === NOT_RECORDED, 'AG-P2 without a profile 1.1 states the identifier and categorization as not recorded (a suggestion is never printed)');
    const rolesSsp = compileNistSSP({ ...mockMetadata, sspProfile: { roles: [{ id: 'a', roleKey: 'system_owner', name: 'Jane', email: 'jane@x.test' }] } }, cmmcL1Controls, mockControlStates);
    const rolesSub = subTitled(rolesSsp, '1.2 ');
    const profRoleRows = ((rolesSub?.table?.rows || []) as string[][]);
    assert(rolesSub?.title.includes('Responsible Organization') === true && profRoleRows.some(r => r[0] === 'System owner' && r[1] === 'Jane' && r[2] === 'jane@x.test'), 'AG-P3 the roles table lists the recorded System owner', profRoleRows);
    assert(profRoleRows.some(r => r[0].startsWith('Information system security officer') && r[1] === NOT_RECORDED), 'AG-P3b a required role with no row prints as not recorded');
    assert(generatePrintableHtml(rolesSsp, { ...mockMetadata }).includes('Jane'), 'AG-P3c the printable SSP shows the roles table');
    const maintSsp = compileNistSSP({ ...mockMetadata, sspProfile: { maintenance: { hardwareMaintainedByOrg: true, hardwareOwnedByOrg: false, softwareMaintainedByOrg: null, softwareOwnedByOrg: true, exceptions: 'Leased printers' } } }, cmmcL1Controls, mockControlStates);
    const maintSub = subTitled(maintSsp, '2.3');
    const maintValue = (label: string) => maintSub?.items?.find(i => i.label === label)?.value;
    assert(maintValue('Hardware maintained by the organization') === 'Yes' && maintValue('Hardware owned by the organization') === 'No' && maintValue('Software maintained by the organization') === NOT_RECORDED && (maintSub?.content || '').includes('Leased printers'), 'AG-P4 2.3 prints Yes, No, Not recorded and the exceptions');
    assert(noProfSsp.sections.map(s => s.title.split('.')[0]).join() === '1,2,3,4,5' && subTitled(noProfSsp, '2.3')?.content === NO_MAINTENANCE_EXCEPTIONS_RECORDED, 'AG-P5 the sections are numbered 1 to 5 and 2.3 says no exceptions are recorded when there are none');

    const profMd = buildSspMarkdown(sspMdState, sspMdControls, 'CMMC_L1', { systemIdentifier: 'SYS-ID-1', roles: [{ id: 'a', roleKey: 'system_owner', name: 'Jane', email: 'jane@x.test' }], maintenance: { hardwareMaintainedByOrg: true, hardwareOwnedByOrg: false, softwareMaintainedByOrg: null, softwareOwnedByOrg: null, exceptions: 'Leased printers' } });
    assert(profMd.includes('**System Unique Identifier:** SYS-ID-1') && profMd.includes('## 2.3 Hardware and Software Maintenance and Ownership') && profMd.includes('**System owner:** Jane (jane@x.test)') && profMd.includes('**Exceptions:** Leased printers') && profMd.includes('**Hardware owned by the organization:** No'), 'AG-P6 the Markdown prints the identifier, roles and maintenance');
    assert(sspMd.includes(`**System Unique Identifier:** ${NOT_RECORDED}`) && sspMd.includes('## 2.3 Hardware and Software Maintenance and Ownership') && headingsHaveBlankLine(profMd) && profMd.split('\n### ').length - 1 === sspMdControls.length, 'AG-P7 without a profile the Markdown says not recorded; every heading keeps its blank line and one ### per control');

    const emassMeta = { ...mockMetadata, systemName: 'Enclave', framework: 'CMMC_L2' as const };
    const emassWith = generateControlMatrixCsv(cmmcL2Controls.slice(0, 1), {}, { ...emassMeta, sspProfile: { systemIdentifier: 'SYS-ID-1' } });
    const emassWithout = generateControlMatrixCsv(cmmcL2Controls.slice(0, 1), {}, emassMeta);
    assert(emassWith.split('\n')[1].startsWith('"SYS-ID-1 / Enclave"') && emassWithout.split('\n')[1].startsWith('"Enclave"'), 'AG-P8 the control matrix System ID / Name leads with the identifier when one is recorded and is unchanged without');

    // Extra: no label next to the blank signature rows asserts an attestation or assertion date
    assert(attestDocs.every(d => !JSON.stringify(d).includes('Attestation Date') && !JSON.stringify(d).includes('Date of Assertion')), 'S197-6 no document labels a generated date as an attestation or assertion date');

    // -------------------------------------------------------------
    // Word (.docx) export (#360)
    // -------------------------------------------------------------
    console.log('\n--- Word (.docx) export ---');
    const unzip = (b: Uint8Array) => JSZip.loadAsync(b);
    const partText = (z: JSZip, p: string) => z.file(p)!.async('string');
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
    const px = (w: number, h: number) => {
      const b = Buffer.alloc(29);
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]).copy(b, 0);
      b.write('IHDR', 12, 'latin1');
      b.writeUInt32BE(w, 16);
      b.writeUInt32BE(h, 20);
      return `data:image/png;base64,${b.toString('base64')}`;
    };
    const countOf = (s: string, needle: string) => s.split(needle).length - 1;
    const docxFig = { evidenceId: 'e1', caption: 'Network diagram', fileName: 'net.png', sha256: 'abc', display: 'image' as const };
    const figDoc = (fig: typeof docxFig) => ({ ...sspDoc, sections: [{ id: 'dg', title: 'Diagrams', subsections: [{ title: '2.1.4 Network', figures: [fig] }] }] });
    // Tag-balance check: no DOMParser in Node, so walk the tags with a stack
    const wellFormed = (src: string) => {
      const body = src.replace(/^<\?xml[^>]*\?>/, '');
      const stack: string[] = [];
      const tagRe = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>/g;
      let pos = 0;
      let m: RegExpExecArray | null;
      while ((m = tagRe.exec(body)) !== null) {
        if (body.slice(pos, m.index).includes('<')) return false;
        pos = m.index + m[0].length;
        if (m[1]) {
          if (stack.pop() !== m[2]) return false;
        } else if (!m[4]) {
          stack.push(m[2]);
        }
      }
      return !body.slice(pos).includes('<') && stack.length === 0;
    };

    const docxBytes = await generateDocx(sspDoc);
    const docxZip = await unzip(docxBytes);
    const docxXml = await partText(docxZip, 'word/document.xml');
    const docxPartNames = Object.keys(docxZip.files).sort().join();
    assert(
      docxPartNames === ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/styles.xml', 'word/_rels/document.xml.rels', 'word/header1.xml', 'word/footer1.xml', 'word/media/image1.png'].sort().join() &&
        (await partText(docxZip, '[Content_Types].xml')).includes('wordprocessingml.document.main+xml'),
      'D1 the .docx holds the content types, relationships, document, styles, header, footer and the logo'
    );
    assert(docxXml.includes(esc(sspDoc.title)), 'D2 the document title is in document.xml');
    assert(
      countOf(docxXml, '<w:pStyle w:val="Heading1"/>') === sspDoc.sections.length &&
        countOf(docxXml, '<w:pStyle w:val="Heading2"/>') === sspDoc.sections.reduce((n, s) => n + (s.subsections?.length ?? 0), 0),
      'D3 one Heading1 per section and one Heading2 per subsection'
    );
    const docxTables = sspDoc.sections.reduce((n, s) => n + (s.table && s.table.headers.length > 0 ? 1 : 0) + (s.subsections ?? []).filter(sub => sub.table && sub.table.headers.length > 0).length, 0);
    assert(docxTables > 0 && countOf(docxXml, '<w:tblHeader/>') === docxTables, `D4 every table with headers has a repeating header row (${docxTables})`);
    const docxHeader = await partText(docxZip, 'word/header1.xml');
    const docxFooter = await partText(docxZip, 'word/footer1.xml');
    assert(
      docxHeader.includes(esc(sspDoc.metadata.classificationLevel || 'UNCLASSIFIED // CUI')) && docxFooter.includes(esc(sspDoc.metadata.classificationLevel || 'UNCLASSIFIED // CUI')) && docxFooter.includes('w:instr="PAGE"'),
      'D5 the header and footer carry the classification and the footer a page number'
    );
    const hostile = { ...sspDoc, title: 'R&D <Lab>', sections: [{ id: 'x', title: 'S', content: 'a & b < c x\u0001y\uFFFE' }] };
    const hostileXml = await partText(await unzip(await generateDocx(hostile)), 'word/document.xml');
    assert(hostileXml.includes('R&amp;D &lt;Lab&gt;') && hostileXml.includes('a &amp; b &lt; c xy') && !hostileXml.includes('\u0001') && wellFormed(hostileXml), 'D6 special characters are escaped and control characters dropped');
    const lineXml = await partText(await unzip(await generateDocx({ ...sspDoc, sections: [{ id: 'x', title: 'S', content: 'line1\nline2' }] })), 'word/document.xml');
    assert(lineXml.includes('line1</w:t><w:br/><w:t xml:space="preserve">line2'), 'D7 a line break becomes a Word line break inside one run');
    const mdDoc = { ...sspDoc, sections: [{ id: 'x', title: 'S', content: 'a **b** c' }] };
    const mdXml = await partText(await unzip(await generateDocx(mdDoc)), 'word/document.xml');
    assert(mdXml.includes('a **b** c') && mdXml.includes('**') === generatePrintableHtml(mdDoc).includes('**'), 'D8 text is written verbatim, no Markdown, like the printable HTML');

    const figZip = await unzip(await generateDocx(figDoc(docxFig), { diagramImages: { e1: px(2000, 1000) } }));
    const figXml = await partText(figZip, 'word/document.xml');
    assert(
      figZip.file('word/media/image2.png') !== null &&
        (await partText(figZip, 'word/_rels/document.xml.rels')).includes('media/image2.png') &&
        figXml.includes('<wp:extent cx="5943600" cy="2971800"/>') &&
        figXml.includes('Network diagram — net.png'),
      'D9 a png figure is embedded at the text width with its caption'
    );
    const svgZip = await unzip(await generateDocx(figDoc(docxFig), { diagramImages: { e1: 'data:image/svg+xml;base64,PHN2Zy8+' } }));
    assert(Object.keys(svgZip.files).every(n => !n.startsWith('word/media/image2')) && (await partText(svgZip, 'word/document.xml')).includes(esc(figureListedText(docxFig))), 'D10 an svg figure is listed, never embedded');
    const webpZip = await unzip(await generateDocx(figDoc(docxFig), { diagramImages: { e1: 'data:image/webp;base64,AAAA' } }));
    assert(Object.keys(webpZip.files).every(n => !n.startsWith('word/media/image2')) && (await partText(webpZip, 'word/document.xml')).includes(esc(figureListedText(docxFig))), 'D10b a webp figure is listed, not embedded');
    const listedFig = { ...docxFig, display: 'listed' as const, note: 'Kept offline' };
    assert((await partText(await unzip(await generateDocx(figDoc(listedFig), { diagramImages: { e1: px(10, 10) } })), 'word/document.xml')).includes('Kept offline'), 'D11 a listed figure shows its note');
    assert(Buffer.compare(Buffer.from(await generateDocx(sspDoc)), Buffer.from(await generateDocx(sspDoc))) === 0, 'D12 the same document gives byte-identical files');
    const hwDoc = compileReportDocument('HARDWARE_INVENTORY', mockMetadata, cmmcL1Controls, mockControlStates);
    const hwXml = await partText(await unzip(await generateDocx(hwDoc)), 'word/document.xml');
    assert(docxXml.includes('Assessment Compliance Readiness Posture') && !hwXml.includes('Assessment Compliance Readiness Posture'), 'D13 the score box shows on an SSP and not on an inventory document');
    assert(
      docxXml.includes('<w:br w:type="page"/>') && countOf(docxXml, '<w:pageBreakBefore/>') === sspDoc.sections.filter((_, i) => i > 0 && i % 2 === 0).length,
      'D14 a page break follows the cover and every second section starts a page'
    );
    const poamXml = await partText(await unzip(await generateDocx(poamDoc)), 'word/document.xml');
    assert(poamXml.includes('<w:b/></w:rPr><w:t xml:space="preserve">POAM-'), 'D15 a POA&M weakness id is bold');
    const docxModalSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'reports', 'ArtifactExportModal.tsx'), 'utf8').replace(/\r\n/g, '\n');
    const docxHandler = docxModalSrc.slice(docxModalSrc.indexOf('const handleDownloadDocx'), docxModalSrc.indexOf('const handleExportJson'));
    assert(
      docxModalSrc.includes("import('../../data/reports/docxWriter')") && docxModalSrc.includes('<ErrorNotice message={docxExportError}') && !/^import[^\n]*docxWriter/m.test(docxModalSrc) &&
        docxModalSrc.includes('Download Word (.docx)') && docxHandler.length > 0 && !docxHandler.includes('console.'),
      'D16 the modal loads the writer on demand, shows its error and never logs'
    );
    const viteSrc = fs.readFileSync(path.join(process.cwd(), 'vite.config.ts'), 'utf8');
    assert(viteSrc.indexOf("'docx-writer'") > 0 && viteSrc.indexOf("'docx-writer'") < viteSrc.indexOf("return 'report-compilers'"), 'D17 the Word writer has its own chunk, matched before the report compilers');
    const partsWellFormed = await Promise.all(Object.keys(figZip.files).filter(n => /\.(xml|rels)$/.test(n)).map(async n => [n, wellFormed(await partText(figZip, n))] as const));
    assert(partsWellFormed.length === 7 && partsWellFormed.every(([, ok]) => ok), `D18 every XML part is well-formed (${partsWellFormed.filter(([, ok]) => !ok).map(([n]) => n).join(', ') || 'all'})`);

    // -------------------------------------------------------------
    // SSP report options (#363)
    // -------------------------------------------------------------
    console.log('\n--- SSP report options (#363) ---');
    const roMeta: ReportMetadata = {
      ...mockMetadata,
      framework: 'CMMC_L1',
      sspInventory: { supported: true, tools: [], handlesFci: true, handlesItar: false, handlesEar: null, categories: [], registryAsOf: null },
      sspDocuments: {
        supported: true, rows: [], draftCount: 0, overdueCount: 0, expected: null,
        diagrams: { slots: [{ slot: 'network', expectedId: 'x', present: false, files: [], notPresentCount: 0, removedCount: 0, omittedCount: 0 }] },
      },
      userDevices: { asOf: '2026-12-01', tableVersion: 't', tableVerified: false, rows: [], unrecognisedCount: 0, nonUserDeviceCount: 0, observedStatus: 'not_loaded' },
    };
    const roCompile = (o?: SspReportOptions) => compileNistSSP(roMeta, cmmcL1Controls, mockControlStates, mockEvidence, undefined, undefined, o);
    const roFull = roCompile();
    const roStrip = (d: { generatedAt: string }) => JSON.stringify({ ...d, generatedAt: '' });
    const roSame = (d: CompiledDocument) => ({ ...d, generatedAt: roFull.generatedAt });
    const roOff = (patch: Partial<SspReportOptions> & { sections?: Partial<SspReportOptions['sections']> }): SspReportOptions => ({
      ...SSP_REPORT_DEFAULTS, ...patch, sections: { ...SSP_REPORT_DEFAULTS.sections, ...patch.sections },
    });
    const roSub = (doc: { sections: ReportSection[] }, prefix: string) => subTitled(doc, prefix);
    const roSecKeys = Object.keys(SSP_REPORT_SECTION_IDS) as SspReportSectionKey[];
    const roHtmlIds = (html: string) => [...html.matchAll(/<div class="section-container[^"]*" id="([^"]*)"/g)].map((m) => m[1]).join();
    const roMarking = mockMetadata.classificationLevel || 'UNCLASSIFIED // CUI';
    const roPrinted = ['1.3 ', '1.3.1 ', '1.3.2 ', '2.1.3 ', '2.1.4 '].map((p) => roSub(roFull, p));
    assert(roPrinted.every((s) => s !== undefined && s.content !== SSP_LEFT_OUT_NOTE), 'RO0 the fixture prints 1.3, 1.3.1, 1.3.2, 2.1.3 and 2.1.4 in the full edition');

    assert(SSP_REPORT_DEFAULTS.sections.environment && SSP_REPORT_DEFAULTS.sections.executiveSummary && SSP_REPORT_DEFAULTS.sections.controlStatements && SSP_REPORT_DEFAULTS.objectiveDetail && SSP_REPORT_DEFAULTS.inventories && SSP_REPORT_DEFAULTS.diagrams, 'RO1 the defaults have all six options on');
    assert(isTailoredSspReport(SSP_REPORT_DEFAULTS) === false && isTailoredSspReport(undefined) === false && isTailoredSspReport(null) === false, 'RO1b the defaults and no options are not a tailored edition');
    assert([...roSecKeys.map((k) => roOff({ sections: { [k]: false } })), roOff({ objectiveDetail: false }), roOff({ inventories: false }), roOff({ diagrams: false })].every((o) => isTailoredSspReport(o)), 'RO1c any one option off is a tailored edition');

    const roDefaultsJson = JSON.stringify(SSP_REPORT_DEFAULTS);
    for (const raw of [undefined, null, 42, 'x', [], { inventories: 'false', objectiveDetail: 0, sections: { environment: 'no' }, extra: true }]) {
      assert(JSON.stringify(normalizeSspReportOptions(raw)) === roDefaultsJson, `RO2 normalizing ${JSON.stringify(raw)} gives the defaults`);
    }
    const roNorm = normalizeSspReportOptions({ inventories: false, sections: { controlStatements: false, bogus: false } }) as SspReportOptions & { sections: Record<string, boolean> };
    assert(
      roNorm.inventories === false && roNorm.sections.controlStatements === false && roNorm.objectiveDetail && roNorm.diagrams && roNorm.sections.environment && roNorm.sections.executiveSummary && !('bogus' in roNorm.sections),
      'RO2b known booleans are taken, the rest is the default and unknown keys are dropped'
    );
    roNorm.inventories = true;
    roNorm.sections.environment = false;
    assert(JSON.stringify(SSP_REPORT_DEFAULTS) === roDefaultsJson && normalizeSspReportOptions(undefined) !== SSP_REPORT_DEFAULTS, 'RO2c mutating a normalized result leaves the defaults unchanged');

    const roMgmt = sspReportPreset('managementSummary');
    assert(JSON.stringify(roMgmt) === JSON.stringify({ sections: { environment: false, executiveSummary: true, controlStatements: false }, objectiveDetail: false, inventories: false, diagrams: false }), 'RO3 the management summary preset is the planned object');
    assert(
      sspReportPresetOf(roMgmt) === 'managementSummary' && sspReportPresetOf(SSP_REPORT_DEFAULTS) === 'full' && sspReportPresetOf(sspReportPreset('full')) === 'full' && sspReportPresetOf(roOff({ inventories: false })) === 'custom',
      'RO3b the preset of an options object is full, managementSummary or custom'
    );
    assert(
      sspReportPresetOf(roOff({ sections: { environment: false, executiveSummary: true, controlStatements: false }, inventories: false })) === 'managementSummary' && sspReportPresetOf(roOff({ sections: { environment: false, executiveSummary: true, controlStatements: true } })) === 'custom',
      'RO3b2 objective detail and diagrams under a left-out section do not change the preset (the document is identical)'
    );
    assert(sspReportPreset('full') !== sspReportPreset('full') && JSON.stringify(sspReportPreset('full')) === roDefaultsJson, 'RO3c a preset is a fresh object');
    assert(sspReportLeftOutLabels(SSP_REPORT_DEFAULTS).length === 0, 'RO3d the defaults leave nothing out');
    assert(
      JSON.stringify(sspReportLeftOutLabels(roMgmt)) === JSON.stringify([SSP_REPORT_OPTION_LABELS.environment, SSP_REPORT_OPTION_LABELS.controlStatements, SSP_REPORT_OPTION_LABELS.inventories]),
      'RO3e the management summary lists sections 2 and 4 and the inventories, not the objective detail or diagrams they already cover'
    );
    assert(JSON.stringify(sspReportLeftOutLabels(roOff({ objectiveDetail: false, diagrams: false }))) === JSON.stringify([SSP_REPORT_OPTION_LABELS.objectiveDetail, SSP_REPORT_OPTION_LABELS.diagrams]), 'RO3f objective detail and diagrams off list those two labels');
    assert(SSP_REPORT_ALWAYS_INCLUDED.length === 3 && SSP_REPORT_ALWAYS_INCLUDED.some((l) => l.startsWith('1. ')) && SSP_REPORT_ALWAYS_INCLUDED.some((l) => l.startsWith('5. ')), 'RO3g three things are always included');
    assert(SSP_REPORT_ALWAYS_INCLUDED[1].startsWith(roFull.sections[0].title) && SSP_REPORT_ALWAYS_INCLUDED[2] === roFull.sections[4].title, 'RO3h the always-included list names the real section 1 and 5 titles');
    assert(roSecKeys.every((k) => roFull.sections.find((s) => s.id === SSP_REPORT_SECTION_IDS[k])?.title.startsWith(SSP_REPORT_OPTION_LABELS[k])), 'RO3i each option label is the start of the real section title');

    // Defaults give today's output in the model, the HTML and the Word file
    const roDefaultsDoc = roCompile(SSP_REPORT_DEFAULTS);
    const roRouted = compileReportDocument('NIST_SP_800_18_SSP', roMeta, cmmcL1Controls, mockControlStates, mockEvidence, undefined, undefined, undefined, SSP_REPORT_DEFAULTS);
    assert(roStrip(roFull) === roStrip(roDefaultsDoc) && roStrip(roFull) === roStrip(roRouted), 'RO4 no options and the defaults give the same model, compiled or routed');
    assert(roStrip(roFull) === roStrip(compileReportDocument('NIST_SP_800_18_SSP', roMeta, cmmcL1Controls, mockControlStates, mockEvidence)), 'RO4b the router without options gives the same model');
    assert(generatePrintableHtml(roFull) === generatePrintableHtml(roSame(roDefaultsDoc)) && generatePrintableHtml(roFull) === generatePrintableHtml(roSame(roRouted)), 'RO4c the HTML is identical with the defaults');
    const roFullDocx = Buffer.from(await generateDocx(roFull));
    assert(Buffer.compare(roFullDocx, Buffer.from(await generateDocx(roSame(roDefaultsDoc)))) === 0, 'RO4d the Word file is byte-identical with the defaults');

    const roFullHtml = generatePrintableHtml(roFull);
    const roFullDocxXml = await partText(await unzip(roFullDocx), 'word/document.xml');
    for (const k of roSecKeys) {
      const doc = roCompile(roOff({ sections: { [k]: false } }));
      const idx = roFull.sections.findIndex((s) => s.id === SSP_REPORT_SECTION_IDS[k]);
      const left = doc.sections[idx];
      assert(
        doc.sections.length === 5 && left.id === roFull.sections[idx].id && left.title === roFull.sections[idx].title && left.content === SSP_LEFT_OUT_NOTE && !left.table && !left.subsections && !left.summary,
        `RO5 ${k} off keeps its place, id and title and holds only the note`
      );
      assert(doc.sections.every((s, i) => i === idx || JSON.stringify(s) === JSON.stringify(roFull.sections[i])), `RO5b ${k} off leaves every other section as it was`);
      const html = generatePrintableHtml(roSame(doc));
      assert(html.includes(`<h2 class="section-heading">${esc(left.title)}</h2>`) && countOf(html, esc(SSP_LEFT_OUT_NOTE)) === 1, `RO5c ${k} off: the HTML shows the heading and the note once`);
      const xml = await partText(await unzip(await generateDocx(roSame(doc))), 'word/document.xml');
      assert(xml.includes(esc(left.title)) && xml.includes(esc(SSP_LEFT_OUT_NOTE)) && countOf(xml, '<w:pStyle w:val="Heading1"/>') === 5, `RO5d ${k} off: the Word file shows the heading and the note, five Heading1`);
      assert(doc.sections.map((s) => s.title).join('|') === roFull.sections.map((s) => s.title).join('|') && roHtmlIds(html) === roHtmlIds(roFullHtml) && countOf(xml, '<w:pageBreakBefore/>') === countOf(roFullDocxXml, '<w:pageBreakBefore/>'), `RO8 ${k} off: numbering, HTML ids and page breaks are stable`);
    }

    const roInv = roCompile(roOff({ inventories: false }));
    const roInvSubs = ['1.3 ', '1.3.1 ', '1.3.2 ', '2.1.3 '].map((p) => roSub(roInv, p));
    assert(
      roInvSubs.every((s, i) => s !== undefined && s.title === roSub(roFull, ['1.3 ', '1.3.1 ', '1.3.2 ', '2.1.3 '][i])!.title && s.content === SSP_LEFT_OUT_NOTE && !s.items && !s.table && !s.figures),
      'RO6 inventories off: 1.3, 1.3.1, 1.3.2 and 2.1.3 keep their titles and hold only the note'
    );
    assert(JSON.stringify(roSub(roInv, '1.4 ')) === JSON.stringify(roSub(roFull, '1.4 ')) && roSub(roInv, '1.4 ')?.title === '1.4 Information Types (FCI and CUI)', 'RO6b inventories off: 1.4 Information Types is unchanged');
    assert(roInv.sections.every((s, i) => (s.subsections?.length ?? 0) === (roFull.sections[i].subsections?.length ?? 0)), 'RO6c inventories off: every section keeps its subsection count');
    assert(JSON.stringify(roSub(roInv, '2.1.4 ')) === JSON.stringify(roSub(roFull, '2.1.4 ')) && JSON.stringify(roSub(roInv, '2.2 ')) === JSON.stringify(roSub(roFull, '2.2 ')), 'RO6d inventories off: diagrams and 2.2 are unchanged');
    const roNoInventories = compileNistSSP({ ...roMeta, sspInventory: undefined, sspDocuments: undefined, userDevices: undefined }, cmmcL1Controls, mockControlStates, mockEvidence, undefined, undefined, roOff({ inventories: false }));
    assert(['1.3', '2.1.3', '1.4'].every((p) => roSub(roNoInventories, p) === undefined), 'RO6e inventories off: a subsection that prints nothing today still prints nothing');

    const roDia = roCompile(roOff({ diagrams: false }));
    assert(roSub(roDia, '2.1.4 ')?.content === SSP_LEFT_OUT_NOTE && roSub(roDia, '2.1.4 ')?.title === '2.1.4 Network Diagram', 'RO7 diagrams off: 2.1.4 holds the note');
    assert(['2.1.1 ', '2.2 ', '2.1.3 ', '1.3 '].every((p) => JSON.stringify(roSub(roDia, p)) === JSON.stringify(roSub(roFull, p))), 'RO7b diagrams off: 2.1.1, 2.1.3, 2.2 and 1.3 are unchanged');

    const roMgmtDoc = roCompile(roMgmt);
    const roMgmtHtml = generatePrintableHtml(roSame(roMgmtDoc));
    const roMgmtXml = await unzip(await generateDocx(roSame(roMgmtDoc)));
    const roMgmtDocXml = await partText(roMgmtXml, 'word/document.xml');
    assert(roMgmtDoc.sections.map((s) => s.title).join('|') === roFull.sections.map((s) => s.title).join('|') && roHtmlIds(roMgmtHtml) === roHtmlIds(roFullHtml) && countOf(roMgmtDocXml, '<w:pageBreakBefore/>') === countOf(roFullDocxXml, '<w:pageBreakBefore/>'), 'RO8b management summary: numbering, HTML ids and page breaks are stable');
    assert(itemOf(roMgmtDoc, 'Classification Level') === roMarking && roMgmtDoc.metadata.classificationLevel === roFull.metadata.classificationLevel, 'RO9 management summary: 1.1 still carries the classification marking');
    assert(countOf(roMgmtHtml, 'class="classification-banner"') === countOf(roFullHtml, 'class="classification-banner"') && countOf(roFullHtml, 'class="classification-banner"') > 0, 'RO9b management summary: the HTML has the banner as often as the full edition');
    assert((await partText(roMgmtXml, 'word/header1.xml')).includes(esc(roMarking)) && (await partText(roMgmtXml, 'word/footer1.xml')).includes(esc(roMarking)), 'RO9c management summary: the Word header and footer carry the marking');
    assert(JSON.stringify(roMgmtDoc.sections[4]) === JSON.stringify(roFull.sections[4]) && roMgmtDoc.sections[4].id === 'sec-4-attestation', 'RO9d management summary: the attestation is unchanged');
    assert(JSON.stringify(roMgmtDoc.sections[2]) === JSON.stringify(roFull.sections[2]), 'RO9e management summary: the executive summary is unchanged');
    assert(roMgmtDoc.sections[0].subsections!.some((s) => s.title === '1.4 Information Types (FCI and CUI)') && roMgmtDoc.sections[0].subsections!.some((s) => s.title === '1.1 System Identification & Categorization'), 'RO9f management summary: 1.1 and 1.4 still print');

    const roOptsPlain = { ...mockMetadata, framework: 'CMMC_L1' as const };
    const roNoDetail = { ...SSP_REPORT_DEFAULTS, objectiveDetail: false };
    const roCell = (doc: CompiledDocument) => (sectionRows(doc, 'sec-3-control-narratives')[0] as (string | number)[])[4];
    const roControlLevel = composeImplementationStatement(agCtrl.id, 'Control-level statement.', undefined, 'CMMC_L1').text;
    const roCell10 = roCell(compileNistSSP(roOptsPlain, [agCtrl], agStates, [], agObjectives as any, undefined, roNoDetail));
    assert(roCell10 === `${roControlLevel}\n\n${OBJECTIVE_DETAIL_LEFT_OUT}` && !String(roCell10).includes(agNarrative) && roControlLevel === 'Control-level statement.', 'RO10 objective detail off: the control-level text then the left-out note');
    const roBlankStates: Record<string, ControlState> = { [agCtrl.id]: { ...agStates[agCtrl.id], implementationNotes: '' } };
    assert(roCell(compileNistSSP(roOptsPlain, [agCtrl], roBlankStates, [], agObjectives as any, undefined, roNoDetail)) === OBJECTIVE_DETAIL_LEFT_OUT, 'RO10b objective detail off with no control-level text: only the left-out note');
    assert(roCell(compileNistSSP(roOptsPlain, [agCtrl], agStates, [], undefined, undefined, roNoDetail)) === roControlLevel, 'RO10c objective detail off without objectives: the control-level text alone');
    assert(roCell(compileNistSSP(roOptsPlain, [agCtrl], agStates, [], agObjectives as any, undefined, SSP_REPORT_DEFAULTS)) === agExpected, 'RO10d objective detail on: the full statement as today');
    assert(sectionRows(compileNistSSP(roOptsPlain, [agCtrl], agStates, [], agObjectives as any, undefined, roOff({ sections: { controlStatements: false } })), 'sec-3-control-narratives').length === 0, 'RO10e section 4 off holds no table rows');

    const roPoamRef = compilePOAM(roMeta, cmmcL1Controls, mockControlStates);
    for (const [name, o] of [['managementSummary', roMgmt], ['objectiveDetail off', roOff({ objectiveDetail: false })], ['diagrams off', roOff({ diagrams: false })], ['environment off', roOff({ sections: { environment: false } })]] as const) {
      const doc = roCompile(o);
      assert(JSON.stringify(doc.poamEntries) === JSON.stringify(roFull.poamEntries) && JSON.stringify(doc.summaryMetrics) === JSON.stringify(roFull.summaryMetrics), `RO11 ${name}: the POA&M entries and summary metrics are unchanged`);
      assert(doc.subtitle === roFull.subtitle + SSP_TAILORED_SUBTITLE_SUFFIX && doc.title === roFull.title, `RO11b ${name}: the subtitle gains the tailored suffix and the title is unchanged`);
    }
    assert(roPoamRef.poamEntries !== undefined && roStrip(compileReportDocument('POAM', roMeta, cmmcL1Controls, mockControlStates, mockEvidence, undefined, undefined, undefined, roMgmt)) === roStrip(compileReportDocument('POAM', roMeta, cmmcL1Controls, mockControlStates, mockEvidence)), 'RO12 the POA&M document ignores the SSP options');
    assert(roStrip(compileReportDocument('SOC_2_SYSTEM_DESCRIPTION', roMeta, cmmcL1Controls, mockControlStates, mockEvidence, undefined, undefined, undefined, roMgmt)) === roStrip(compileReportDocument('SOC_2_SYSTEM_DESCRIPTION', roMeta, cmmcL1Controls, mockControlStates, mockEvidence)), 'RO12b the SOC 2 document ignores the SSP options');
    assert(roStrip(compileReportDocument('NIST_SP_800_18_SSP', roMeta, cmmcL1Controls, mockControlStates, mockEvidence, undefined, undefined, undefined, { sections: 'bad', inventories: 'no' } as unknown as SspReportOptions)) === roStrip(roFull), 'RO12c garbage options give the full edition');

    const roSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'data', 'reports', 'sspReportOptions.ts'), 'utf8');
    assert(!roSrc.includes('console.') && !roSrc.includes('localStorage') && !roSrc.includes('sessionStorage'), 'RO-S the options helper logs and stores nothing');

    // #386 / #389: a document says "Not recorded" for a placeholder hash, never a slice of it or N/A; the remediation step claims nothing
    const hashReal = mockEvidence[0].fileHash as string;
    const phEvidence: EvidenceItem[] = [{ ...mockEvidence[0], fileHash: 'sha256_18c2f_ab12cd34' }];
    const evidenceCellsOf = (doc: CompiledDocument): string[] => {
      const found: string[] = [];
      const tables = doc.sections.flatMap((s) => [s.table, ...(s.subsections ?? []).map((sub) => sub.table)]);
      for (const table of tables) {
        for (const row of table?.rows ?? []) {
          const cells = Array.isArray(row) ? row : row.cells;
          for (const cell of cells) if (typeof cell === 'string' && cell.includes(mockEvidence[0].name)) found.push(cell);
        }
      }
      return found;
    };
    const rName = mockEvidence[0].name;
    const sspReal = evidenceCellsOf(compileNistSSP(mockMetadata, cmmcL1Controls, mockControlStates, mockEvidence));
    const sspPh = evidenceCellsOf(compileNistSSP(mockMetadata, cmmcL1Controls, mockControlStates, phEvidence));
    assert(sspReal.length === 1 && sspReal[0] === `${rName} [SHA-256: ${hashReal.substring(0, 8)}...]`, 'R1 the compiled SSP prints the first 8 characters of a real hash');
    assert(sspPh.length === 1 && sspPh[0] === `${rName} [SHA-256: Not recorded]`, 'R1 the compiled SSP prints "Not recorded" for a placeholder');
    const soc2Real = evidenceCellsOf(compileSoc2SystemDescription(soc2Meta, soc2Controls, mockSoc2States, [{ ...mockEvidence[0], controlId: soc2Controls[0].id }]));
    const soc2Ph = evidenceCellsOf(compileSoc2SystemDescription(soc2Meta, soc2Controls, mockSoc2States, [{ ...phEvidence[0], controlId: soc2Controls[0].id }]));
    assert(soc2Real.length === 1 && soc2Real[0] === `${rName} (SHA-256: ${hashReal.substring(0, 8)})`, 'R2 the SOC 2 document prints the first 8 characters of a real hash');
    assert(soc2Ph.length === 1 && soc2Ph[0] === `${rName} (SHA-256: Not recorded)`, 'R2 the SOC 2 document prints "Not recorded" for a placeholder');
    const hipaaReal = evidenceCellsOf(compileHipaaAssessment(hipaaMeta, hipaaControls, mockHipaaStates, [{ ...mockEvidence[0], controlId: hipaaControls[0].id }]));
    const hipaaPh = evidenceCellsOf(compileHipaaAssessment(hipaaMeta, hipaaControls, mockHipaaStates, [{ ...phEvidence[0], controlId: hipaaControls[0].id }]));
    assert(hipaaReal.length === 1 && hipaaReal[0] === `${rName} [SHA-256: ${hashReal.substring(0, 8)}]`, 'R3 the HIPAA document prints the first 8 characters of a real hash');
    assert(hipaaPh.length === 1 && hipaaPh[0] === `${rName} [SHA-256: Not recorded]`, 'R3 the HIPAA document prints "Not recorded" for a placeholder');
    const mdEvState = { ...sspMdState, evidenceIndex: [mockEvidence[0]] } as AssessmentState;
    const mdReal = buildSspMarkdown(mdEvState, sspMdControls, 'CMMC_L1');
    const mdPh = buildSspMarkdown({ ...mdEvState, evidenceIndex: phEvidence }, sspMdControls, 'CMMC_L1');
    assert(mdReal.includes(`| SHA-256: \`${hashReal}\``), 'R4 the Markdown SSP prints a real hash in full, in backticks');
    assert(mdPh.includes(`${rName}** (1024 KB) | SHA-256: Not recorded`) && !mdPh.includes('SHA-256: N/A') && !mdPh.includes('sha256_18c2f'), 'R4 the Markdown SSP prints "Not recorded" for a placeholder');
    const poamR = compilePOAM(mockMetadata, cmmcL1Controls, mockControlStates).poamEntries ?? [];
    assert(poamR.length > 0 && poamR.every((e) => e.remediationPlan.includes('4. Upload the evidence files for this control; the SHA-256 of each file is recorded when it is uploaded.') && !/immutable|verification artifacts/i.test(e.remediationPlan)), 'R5 every POA&M remediation plan has the new step 4 and no immutability claim');
    const compilersSrcR = normSrc('src/data/reports/documentCompilers.ts');
    const builderSrcR = normSrc('src/components/ssp/SSPBuilder.tsx');
    const storageSrcR = normSrc('src/services/storageService.ts');
    assert([compilersSrcR, builderSrcR, storageSrcR].every((s) => !s.includes("'N/A').substring") && !s.includes("fileHash || 'N/A'")), 'R6 no compiler, builder or export slices or defaults a hash to N/A');
    assert(builderSrcR.includes('evidenceHashText(e.fileHash)') && builderSrcR.includes("evidenceHashText(e.fileHash, 16, '...')") && !builderSrcR.includes('{e.fileHash && ('), 'R6 the SSP builder always shows the hash line through evidenceHashText');

    // -------------------------------------------------------------
    // Summary
    // -------------------------------------------------------------
    console.log('\n================================================================');
    console.log(`📊 TEST RESULTS: ${passedTests} / ${totalTests} TESTS PASSED (${Math.round((passedTests / totalTests) * 100)}%)`);
    console.log('================================================================\n');

    if (passedTests !== totalTests) {
      process.exit(1);
    }
  } catch (err) {
    console.error('Test execution encountered fatal error:', err);
    process.exit(1);
  }
}

runArtifactGeneratorTests();
