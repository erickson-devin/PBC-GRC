/**
 * Enclave Offboarding, Browser Removal & Lifecycle Test Suite
 * Validates Super Admin offboarding export, the removal of a browser-only enclave, and its removal record.
 */

import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import type { Tenant } from '../src/types/tenant';
import {
  generateEnclaveHandoverPackage,
  executeCryptographicDestruction,
  SERVER_BACKED_REMOVAL_MESSAGE,
} from '../src/data/storage/offboardingEngine';
import { buildProgramHandover } from '../src/data/storage/offboardingPrograms';
import { programFrameworkControls, scopingToOverlays } from '../src/data/programScope';
import { getFrameworkControls } from '../src/data/frameworks';
import { readBrowserOverlayFilters } from '../src/data/browserOverlays';
import type { Program } from '../src/types/program';
import { computeSha256, canonicalJson, recordAuditEvent, loadLedger, verifyAuditChain } from '../src/data/audit/auditLogger';
import { boundaryNarrative, summarizeScope } from '../src/data/telemetry/assetScope';
import { createInitialState } from '../src/services/storageService';
import { NO_CSP_RECORDED } from '../src/data/reports/documentCompilers';
import { NOT_RECORDED, NO_BOUNDARY_RECORDED, NO_ASSESSOR_RECORDED } from '../src/data/reports/documentDefaults';
import { guideObjectives, cmmcNumberOf } from '../src/data/cmmcGuide/guide';
import { copyText, COPY_FAILED_MESSAGE } from '../src/utils/clipboard';

// Polyfill minimal localStorage for Node environment if absent
if (typeof (global as any).localStorage === 'undefined') {
  const store: Record<string, string> = {};
  (global as any).localStorage = {
    getItem: (key: string) => store[key] || null,
    setItem: (key: string, val: string) => { store[key] = val; },
    removeItem: (key: string) => { delete store[key]; },
    clear: () => { Object.keys(store).forEach(k => delete store[k]); },
  };
}
if (typeof (global as any).window === 'undefined') {
  (global as any).window = { localStorage: (global as any).localStorage };
}

let totalTests = 0;
let passedTests = 0;

function assert(condition: boolean, testName: string, detail?: string) {
  totalTests++;
  if (condition) {
    passedTests++;
    console.log(`  ✅ PASS: ${testName}`);
  } else {
    console.error(`  ❌ FAIL: ${testName}`);
    if (detail) {
      console.error(`     Detail: ${detail}`);
    }
  }
}

async function runTests() {
  console.log('====================================================================');
  console.log('🧪 EVENT HORIZON: ENCLAVE OFFBOARDING TEST SUITE');
  console.log('====================================================================\n');

  const testTenant: Tenant = {
    id: 'tenant-vanguard-01',
    name: 'Vanguard Defense Systems LLC',
    cageCode: '8K3R1',
    samStatus: 'ACTIVE',
    systemName: 'Defense Contracting Information Network (DCIN)',
    systemOwner: 'Alex Mercer, CMMC CCA',
    industry: 'Defense IT & Systems Integration',
    domain: 'vanguard-defense.us',
    createdAt: '2026-01-15T08:00:00.000Z',
    updatedAt: '2026-01-15T08:00:00.000Z',
    isConfigured: true,
    primaryFramework: 'CMMC_L1',
    enabledFrameworks: ['CMMC_L1', 'CMMC_L2'],
  };

  // Test Group 1: Offboarding Handover Package Compilation
  console.log('📦 Test Group 1: Compliance Offboarding Handover Package Compilation');
  {
    const handoverPackage = await generateEnclaveHandoverPackage(testTenant.id, testTenant);

    assert(
      handoverPackage.schemaVersion === '2.0.0',
      'Package schema version is 2.0.0',
      `Got ${handoverPackage.schemaVersion}`
    );

    assert(
      handoverPackage.packageType === 'DEFENSE_ENCLAVE_OFFBOARDING_HANDOVER',
      'Package type is DEFENSE_ENCLAVE_OFFBOARDING_HANDOVER',
      `Got ${handoverPackage.packageType}`
    );

    assert(
      handoverPackage.tenant.id === testTenant.id && handoverPackage.tenant.name === testTenant.name,
      'Package contains matching tenant metadata and legal name'
    );

    assert(
      Boolean(handoverPackage.reports.systemSecurityPlan),
      'Package includes compiled NIST SP 800-18 System Security Plan (SSP)'
    );

    assert(
      handoverPackage.reports.systemSecurityPlan.sections.length > 0,
      'Compiled SSP contains operational security sections'
    );

    assert(
      Array.isArray(handoverPackage.reports.poamMatrix),
      'Package includes structured POA&M deficiency matrix'
    );

    assert(
      Array.isArray(handoverPackage.evidenceIndex),
      'Package includes evidence metadata index'
    );

    assert(
      Array.isArray(handoverPackage.auditLedger),
      'Package includes cryptographic audit ledger'
    );

    assert(
      Boolean(handoverPackage.integrityChecksum && handoverPackage.integrityChecksum.length === 64),
      'Package integrity checksum is a valid 64-character SHA-256 hash',
      `Got: ${handoverPackage.integrityChecksum}`
    );

    assert(
      handoverPackage.retentionStandard.includes('DFARS 252.204-7012'),
      'Package declares DFARS 252.204-7012 audit retention standard'
    );
  }

  // Test Group 1b: server control states reach the handover package
  console.log('\n🗄️ Test Group 1b: Server Control States in the Handover Package');
  {
    const base = { responsibleRole: 'Owner', lastUpdated: '2026-01-01T00:00:00.000Z', tags: [] as string[] };
    const states = {
      'AC.L1-3.1.1': { ...base, id: 'AC.L1-3.1.1', status: 'MET' as const, implementationNotes: 'SERVER-NOTES-MARKER-55' },
    };
    const withStates = await generateEnclaveHandoverPackage(testTenant.id, testTenant, undefined, states);
    const without = await generateEnclaveHandoverPackage(testTenant.id, testTenant);

    assert(
      JSON.stringify(withStates.reports.systemSecurityPlan).includes('SERVER-NOTES-MARKER-55'),
      'O1: server implementation notes appear in the SSP when controlStates is provided'
    );
    assert(
      !JSON.stringify(without.reports.systemSecurityPlan).includes('SERVER-NOTES-MARKER-55'),
      'O2: SSP does not include the notes when controlStates is omitted'
    );

    const notMet = { ...states, 'AC.L1-3.1.1': { ...states['AC.L1-3.1.1'], status: 'NOT_MET' as const } };
    const overridden = await generateEnclaveHandoverPackage(testTenant.id, testTenant, undefined, notMet);
    assert(
      overridden.complianceSummary.notMetCount !== withStates.complianceSummary.notMetCount
        || overridden.complianceSummary.metCount !== withStates.complianceSummary.metCount,
      'O3: controlStates overrides the cached status in the report summary',
      `met ${withStates.complianceSummary.metCount}->${overridden.complianceSummary.metCount}, notMet ${withStates.complianceSummary.notMetCount}->${overridden.complianceSummary.notMetCount}`
    );
  }

  // Test Group 1c: a live tenant's evidence list comes from the server, not the browser cache
  console.log('\n🗂️ Test Group 1c: Server Evidence List in the Handover Package');
  {
    const srvTenant: Tenant = { ...testTenant, id: 'tenant-srv-evidence-01', serverBacked: true };
    const cached = createInitialState(srvTenant);
    cached.evidenceIndex = [{ id: 'ev-cached-1', tenantId: srvTenant.id, fileName: 'cached.pdf' } as any];
    localStorage.setItem(`pbc_cmmc_assessment_v3_${srvTenant.id}`, JSON.stringify(cached));

    const serverItem = { id: 'ev-srv-1', tenantId: srvTenant.id, fileName: 'server.pdf' } as any;
    const withList = await generateEnclaveHandoverPackage(srvTenant.id, srvTenant, undefined, undefined, [serverItem]);
    assert(
      withList.evidenceIndex.length === 1 && withList.evidenceIndex[0].id === 'ev-srv-1' && withList.complianceSummary.evidenceItemsCount === 1,
      'OB-E1: the evidence list passed in is the one the package holds'
    );
    const withoutList = await generateEnclaveHandoverPackage(srvTenant.id, srvTenant);
    assert(
      withoutList.evidenceIndex.length === 0 && withoutList.complianceSummary.evidenceItemsCount === 0,
      'OB-E2: a server tenant without a passed list gets none of the cached items'
    );
    // #408: a placeholder is not a hash, so the package carries null
    const hashes = ['sha256-unavailable', 'sha256_18c2f_ab12cd34', undefined, 'a'.repeat(64)];
    const hashItems = hashes.map((fileHash, i) => ({ id: `ev-hash-${i}`, tenantId: srvTenant.id, controlId: 'AC.L1-3.1.1', name: `h${i}.pdf`, fileHash }) as any);
    const hashPkg = await generateEnclaveHandoverPackage(srvTenant.id, srvTenant, undefined, undefined, hashItems, { download: false });
    assert(
      JSON.stringify(hashPkg.evidenceIndex.map((e) => e.fileHash)) === JSON.stringify([null, null, null, 'a'.repeat(64)]) && !JSON.stringify(hashPkg).includes('sha256-unavailable') && !JSON.stringify(hashPkg).includes('sha256_18c2f_ab12cd34'),
      'OB-E4: the package evidence index holds a SHA-256 or null, never a placeholder'
    );
    const { integrityChecksum, ...hashRest } = hashPkg;
    assert((await computeSha256(canonicalJson(hashRest))) === integrityChecksum, 'OB-E5: the checksum covers the package as exported');
    assert(JSON.stringify(hashItems.map((e) => e.fileHash)) === JSON.stringify(hashes), 'OB-E6: the items passed in keep their hashes');
    // #413: the checksum can be recomputed from the file, also when optional fields are undefined
    const undefTenant: Tenant = { ...testTenant, id: 'tenant-undefined-fields-01', domain: undefined };
    const undefPkg = await generateEnclaveHandoverPackage(undefTenant.id, undefTenant, undefined, undefined, [{ ...hashItems[3], description: undefined }], { download: false });
    const { integrityChecksum: writtenSum, ...writtenRest } = JSON.parse(JSON.stringify(undefPkg, null, 2));
    assert(writtenSum === (await computeSha256(canonicalJson(writtenRest))), 'OB-413a: the checksum recomputed from the written file matches when optional fields are undefined');
    assert(!('domain' in undefPkg.tenant) && !('assetScope' in undefPkg.reports.systemSecurityPlan.metadata) && !('description' in undefPkg.evidenceIndex[0]), 'OB-413b: the returned package holds exactly the fields the file holds');
    const dashSrc = readFileSync(join(process.cwd(), 'src/components/admin/SuperAdminDashboard.tsx'), 'utf8').replace(/\r\n/g, '\n');
    assert(
      /ApiClient\.getEvidence\(\s*\w+,\s*\w+\)/.test(dashSrc) && /getControls\(\s*\w+,\s*undefined,\s*\w+\)/.test(dashSrc) && dashSrc.includes('generateEnclaveHandoverPackage(tenant.id, tenant, assets, undefined, undefined, { overlays: readBrowserOverlayFilters(tenant.id) })'),
      'OB-E3: SuperAdminDashboard fetches the server controls and evidence of a chosen program, and keeps the direct call for a browser-only tenant'
    );
  }

  // Test Group 1d: the handover per program (issue #27)
  console.log('\n🧭 Test Group 1d: Handover Package per Program');
  {
    const progTenant: Tenant = { ...testTenant, id: 'tenant-programs-01', serverBacked: true };
    const mk = (over: Partial<Program>): Program => ({
      id: 'p-default', name: 'Default program', description: '', framework: 'CMMC_L1', baseline: null, privacyBaseline: false, boundarySummary: '',
      scoping: {}, vmTarget: false, isDefault: true, archived: false, ...over,
    });
    const nistLow = mk({ id: 'p-nist-low', name: 'NIST Low', framework: 'NIST_800_53_REV5', baseline: 'LOW', isDefault: false });
    const opts = (program: Program) => ({ program, download: false });

    const p1 = await generateEnclaveHandoverPackage(progTenant.id, progTenant, undefined, {}, [], opts(nistLow));
    const expected1 = programFrameworkControls(nistLow, scopingToOverlays({})).length;
    assert(p1.program?.id === 'p-nist-low' && p1.complianceSummary.totalControls === expected1, 'OB-P1: a program package holds that program\'s catalog and names the program', `${p1.complianceSummary.totalControls} vs ${expected1}`);

    const withBoundary = await generateEnclaveHandoverPackage(progTenant.id, progTenant, undefined, {}, [], opts({ ...nistLow, boundarySummary: 'LAB-BOUNDARY-77' }));
    assert(JSON.stringify(withBoundary.reports.systemSecurityPlan).includes('LAB-BOUNDARY-77'), 'OB-P2: the SSP uses the program\'s boundary text');

    const noWireless = { ...nistLow, scoping: { noWireless: true as const } };
    const p3 = await generateEnclaveHandoverPackage(progTenant.id, progTenant, undefined, {}, [], opts(noWireless));
    assert(
      p3.complianceSummary.totalControls === programFrameworkControls(noWireless, scopingToOverlays(noWireless.scoping)).length && p3.complianceSummary.totalControls <= p1.complianceSummary.totalControls,
      'OB-P3: the program\'s overlays narrow its package'
    );

    const plain = await generateEnclaveHandoverPackage(testTenant.id, testTenant, undefined, undefined, undefined, { download: false });
    assert(plain.program === undefined && plain.complianceSummary.totalControls === getFrameworkControls('CMMC_L1').length, 'OB-P4: without a program the package is the tenant\'s primary framework, as before');

    // #122: the handover states no cloud provider or environment of its own
    const plainMeta = plain.reports.systemSecurityPlan.metadata;
    assert(plainMeta.cloudServiceProviders === '' && plainMeta.systemEnvironment === '', 'OB-122a: the handover SSP names no cloud provider or environment the customer did not record', { csp: plainMeta.cloudServiceProviders, env: plainMeta.systemEnvironment });
    const plain13 = (plain.reports.systemSecurityPlan.sections.find((s: { id: string }) => s.id === 'sec-2-system-environment')?.subsections || []).find((s: { title: string }) => s.title.startsWith('2.2'));
    assert(plain13?.content === NO_CSP_RECORDED, 'OB-122b: the handover SSP section 2.2 states that no cloud service provider is recorded');

    // #151: the handover invents no organization, assessor or boundary
    const plain12 = (plain.reports.systemSecurityPlan.sections.find((s: { id: string }) => s.id === 'sec-2-system-environment')?.subsections || []).find((s: { title: string }) => s.title.startsWith('2.1 '));
    assert(plain12?.content === NO_BOUNDARY_RECORDED, 'S151-14: the handover SSP boundary says none is recorded when the customer recorded none');
    const plainItems = (plain.reports.systemSecurityPlan.sections[0].subsections || []).flatMap((s: { items?: { label: string; value: string }[] }) => s.items || []);
    assert(plainItems.find((i: { label: string }) => i.label === 'Primary Assessor / Author')?.value === NO_ASSESSOR_RECORDED, 'S151-15: the handover SSP names no assessor the customer did not record');
    const plainJson = JSON.stringify(plain);
    assert(!plainJson.includes('Pitch Black Cyber GRC Engine') && !plainJson.includes('operations and compliance boundary'), 'S151-16: the handover package carries no invented assessor or boundary text');
    const unknownCert = await executeCryptographicDestruction({ tenantId: 'tenant-unknown-151', serverBacked: false, actorName: 'A', actorEmail: 'a@b.c', clearEvidenceFiles: async () => {} });
    assert(unknownCert.systemName === NOT_RECORDED && unknownCert.cageCode === NOT_RECORDED, 'S151-17: a removal record for an unrecorded system says not recorded');
    const namedCert = await executeCryptographicDestruction({ tenantId: 'tenant-named-151', serverBacked: false, systemName: 'SYS-151', cageCode: '9Z9Z9', actorName: 'A', actorEmail: 'a@b.c', clearEvidenceFiles: async () => {} });
    assert(namedCert.systemName === 'SYS-151' && namedCert.cageCode === '9Z9Z9', 'S151-18: a removal record carries the recorded system name and CAGE code');

    // #131: a browser-only tenant's handover uses the overlays its matrix uses
    const noOverlays = JSON.stringify({ nonNetworkedOnly: false });
    assert(JSON.stringify(readBrowserOverlayFilters('tenant-no-overlays-01')) === noOverlays, 'OB-P11: a tenant with no saved overlays reads all off');
    localStorage.setItem('pbc_overlay_filters_tenant-ov-01', JSON.stringify({ noWireless: true }));
    const stored = readBrowserOverlayFilters('tenant-ov-01') as any;
    assert(stored.noWireless === true && Object.keys(stored).length === 4, 'OB-P12: saved overlays read back as the full four-key object', JSON.stringify(stored));
    localStorage.setItem('pbc_overlay_filters_tenant-ov-bad', '{not json');
    assert(JSON.stringify(readBrowserOverlayFilters('tenant-ov-bad')) === noOverlays, 'OB-P13: unreadable saved overlays fall back to all off');

    const ov = { nonNetworkedOnly: false, noWireless: true };
    const nistBrowser: Tenant = { ...testTenant, id: 'tenant-browser-nist-01', primaryFramework: 'NIST_800_53_REV5', enabledFrameworks: ['NIST_800_53_REV5'] };
    const p13 = await generateEnclaveHandoverPackage(nistBrowser.id, nistBrowser, undefined, undefined, undefined, { download: false, overlays: ov });
    const p13Unfiltered = getFrameworkControls('NIST_800_53_REV5', 'ALL_CONTROLS', { nonNetworkedOnly: false }).length;
    const p13Expected = getFrameworkControls('NIST_800_53_REV5', 'ALL_CONTROLS', ov).length;
    assert(p13.complianceSummary.totalControls === p13Expected && p13Expected < p13Unfiltered, 'OB-P14: a browser-only NIST handover applies the tenant\'s overlays', `${p13.complianceSummary.totalControls} vs ${p13Expected} of ${p13Unfiltered}`);

    const cmmcBrowser: Tenant = { ...testTenant, id: 'tenant-browser-cmmc-01', primaryFramework: 'CMMC_L2', enabledFrameworks: ['CMMC_L2'] };
    const p15 = await generateEnclaveHandoverPackage(cmmcBrowser.id, cmmcBrowser, undefined, undefined, undefined, { download: false, overlays: ov });
    assert(p15.complianceSummary.totalControls === getFrameworkControls('CMMC_L2').length, 'OB-P15: overlays do not change a CMMC browser-only handover');

    const p16 = await generateEnclaveHandoverPackage(progTenant.id, progTenant, undefined, {}, [], { program: nistLow, download: false, overlays: ov });
    assert(p16.complianceSummary.totalControls === expected1, 'OB-P16: a program wins over the browser overlays', `${p16.complianceSummary.totalControls} vs ${expected1}`);

    const freshId = 'tenant-programs-nocache-01';
    await generateEnclaveHandoverPackage(freshId, { ...progTenant, id: freshId }, undefined, {}, [], opts(nistLow));
    assert(localStorage.getItem(`pbc_cmmc_assessment_v3_${freshId}`) === null, 'OB-P5: a program package neither reads nor writes the browser cache');

    // Fake server: records what is asked
    const programs = [
      mk({ id: 'p-b', name: 'Second', isDefault: false, archived: true }),
      mk({ id: 'p-a', name: 'First', isDefault: true }),
    ];
    const controlCalls: string[] = [];
    const evidenceCalls: string[] = [];
    const deps = {
      listPrograms: async () => programs,
      getControls: async (_t: string, p: string) => { controlCalls.push(p); return []; },
      getEvidence: async (_t: string, p: string) => { evidenceCalls.push(p); return [{ id: `ev-${p}`, tenantId: progTenant.id, fileName: 'f.pdf' } as any]; },
    };
    const all = await buildProgramHandover(progTenant, { kind: 'all' }, undefined, deps);
    assert(
      all.packages.length === 2 && all.packages[0].program?.id === 'p-a' && all.packages[1].program?.archived === true
        && controlCalls.join() === 'p-a,p-b' && all.bundle?.integrityChecksum.length === 64 && all.bundle.programCount === 2
        && all.programIds.join() === [...programs].sort((a, b) => Number(b.isDefault) - Number(a.isDefault)).map((p) => p.id).join(),
      'OB-P6: "all programs" builds one package per program (default first, archived flagged) and one bundle',
      controlCalls.join()
    );

    controlCalls.length = 0;
    evidenceCalls.length = 0;
    const one = await buildProgramHandover(progTenant, { kind: 'program', programId: 'p-b' }, undefined, deps);
    assert(
      one.packages.length === 1 && one.bundle === null && one.programIds.join() === 'p-b' && controlCalls.join() === 'p-b' && one.packages[0].evidenceIndex[0]?.id === 'ev-p-b' && evidenceCalls.join() === 'p-b',
      'OB-P7: one program fetches only its own controls and evidence'
    );

    // #293: the program's objective narratives reach its SSP; a failed fetch leaves the control-level notes
    const obCtrl = programFrameworkControls(programs[1], scopingToOverlays({}))[0];
    const obLetter = guideObjectives(cmmcNumberOf(obCtrl.id)!, 'CMMC_L1')[0].letter;
    const obDeps = {
      ...deps,
      getControls: async () => [{ id: obCtrl.id, implementationNotes: 'Control-level statement.' } as any],
      getObjectives: async () => [{ objectiveId: `${obCtrl.id}[${obLetter}]`, controlId: obCtrl.id, status: 'MET' as const, narrative: 'Objective narrative OB-293.', linkedEvidenceIds: [], updatedBy: 'u', updatedAt: null }],
    };
    const sspText = (r: { packages: { reports: { systemSecurityPlan: unknown } }[] }) => JSON.stringify(r.packages[0].reports.systemSecurityPlan);
    const obWith = await buildProgramHandover(progTenant, { kind: 'program', programId: 'p-a' }, undefined, obDeps);
    assert(sspText(obWith).includes(`[${obLetter}] Objective narrative OB-293.`) && sspText(obWith).includes('Control-level statement.'), 'OB-293a: the handover SSP prints the objective narratives after the control notes');
    const obFailed = await buildProgramHandover(progTenant, { kind: 'program', programId: 'p-a' }, undefined, { ...obDeps, getObjectives: async () => { throw new Error('boom'); } });
    assert(sspText(obFailed).includes('Control-level statement.') && !sspText(obFailed).includes('OB-293'), 'OB-293b: a failed objectives fetch does not fail the handover; the SSP keeps the control-level notes');

    // #252: the handover shows each objective's responsibility label and the provider's name from the vendor register
    const rObjId = `${obCtrl.id}[${obLetter}]`;
    const rRecord = { objectiveId: rObjId, controlId: obCtrl.id, status: 'MET' as const, narrative: 'Objective narrative OB-252.', linkedEvidenceIds: [], responsibility: 'INHERITED' as const, providerVendorId: 'v1', updatedBy: 'u', updatedAt: null };
    const rDeps = { ...obDeps, getObjectives: async () => [rRecord] };
    let vendorCalls = 0;
    const rWith = await buildProgramHandover(progTenant, { kind: 'program', programId: 'p-a' }, undefined, { ...rDeps, getVendors: async () => { vendorCalls++; return [{ id: 'v1', name: 'Acme Cloud' }]; } });
    assert(
      sspText(rWith).includes(`[${obLetter}] Inherited from Acme Cloud: the provider fully implements this objective.`) && vendorCalls === 1,
      'OB-252a: the handover SSP names the provider from the vendor register for an Inherited objective'
    );
    const rPkg = rWith.packages[0];
    const { integrityChecksum: rSum, ...rRest } = rPkg;
    assert(
      JSON.stringify(rPkg.objectiveResponsibilities) === JSON.stringify([{ objectiveId: rObjId, controlId: obCtrl.id, responsibility: 'INHERITED', provider: 'Acme Cloud' }])
        && rSum === await computeSha256(canonicalJson(rRest)),
      'OB-252g: the package lists the non-Own objectives with the provider name, inside the checksummed payload'
    );
    const rNoVendors = await buildProgramHandover(progTenant, { kind: 'program', programId: 'p-a' }, undefined, rDeps);
    assert(
      sspText(rNoVendors).includes('Inherited from an external service provider') && rNoVendors.packages[0].objectiveResponsibilities?.[0]?.provider === null,
      'OB-252b: without a vendor register the SSP says "an external service provider" and the package lists no name'
    );
    const rFailed = await buildProgramHandover(progTenant, { kind: 'program', programId: 'p-a' }, undefined, { ...rDeps, getVendors: async () => { throw new Error('boom'); } });
    assert(
      rFailed.packages.length === 1 && sspText(rFailed).includes('Inherited from an external service provider') && !sspText(rFailed).includes('Acme Cloud'),
      'OB-252c: a failed vendor fetch does not fail the handover; the wording is generic'
    );
    assert(
      !sspText(obWith).includes('Inherited from') && !sspText(obWith).includes('Shared with') && obWith.packages[0].objectiveResponsibilities === undefined,
      'OB-252d: an objective without the label fields states no responsibility line and no list'
    );
    vendorCalls = 0;
    await buildProgramHandover(progTenant, { kind: 'all' }, undefined, { ...rDeps, getVendors: async () => { vendorCalls++; return []; } });
    assert(vendorCalls === 1, 'OB-252e: an "all programs" export reads the vendor register once', String(vendorCalls));
    const dashSrc252 = readFileSync(join(process.cwd(), 'src/components/admin/SuperAdminDashboard.tsx'), 'utf8').replace(/\r\n/g, '\n');
    assert(dashSrc252.includes('getVendors: async (t) => (await ApiClient.listInventoryVendors(t)).vendors'), 'OB-252f: SuperAdminDashboard hands the vendor register to the handover builder');

    // OB-P10: the package states the program's declared assets, or the whole inventory while it declares none (issue #26)
    const bAssets = [
      { id: 'a1', hostName: 'H1', cmmcAssetCategory: 'CUI_ASSET' },
      { id: 'a2', hostName: 'H2', cmmcAssetCategory: 'CUI_ASSET' },
    ] as any[];
    const declaredNarrative = boundaryNarrative(summarizeScope([bAssets[0]]));
    const wholeNarrative = boundaryNarrative(summarizeScope(bAssets));
    const declaredPkg = await buildProgramHandover(progTenant, { kind: 'program', programId: 'p-a' }, bAssets, {
      ...deps, getProgramAssets: async () => ({ declared: true, assetIds: ['a1'] }),
    });
    const undeclaredPkg = await buildProgramHandover(progTenant, { kind: 'program', programId: 'p-a' }, bAssets, {
      ...deps, getProgramAssets: async () => ({ declared: false, assetIds: [] }),
    });
    assert(
      declaredNarrative !== wholeNarrative
        && JSON.stringify(declaredPkg.packages[0].reports.systemSecurityPlan).includes(declaredNarrative)
        && JSON.stringify(undeclaredPkg.packages[0].reports.systemSecurityPlan).includes(wholeNarrative),
      'OB-P10: a declared program states only its assets; an undeclared one states the whole inventory'
    );
    let failedClosed: unknown = null;
    try {
      await buildProgramHandover(progTenant, { kind: 'program', programId: 'p-a' }, bAssets, { ...deps, getProgramAssets: async () => { throw new Error('boom'); } });
    } catch (err) { failedClosed = err; }
    assert(failedClosed instanceof Error, 'OB-P10b: if the declared assets cannot be read the export rejects (no package with the wrong boundary)');

    // #304: the program's recorded control POA&M fields reach the package's SSP and POA&M matrix, and a failed read rejects the export
    const cpCtrl = getFrameworkControls('CMMC_L1')[0];
    const cpDeps = { ...deps, getControls: async () => [{ id: cpCtrl.id, status: 'NOT_MET', implementationNotes: '', responsibleRole: 'Role', lastUpdated: '', tags: [] } as any] };
    const cpRecord = { controlId: cpCtrl.id, owner: 'CP-OWNER-304', scheduledCompletion: '2027-04-30', requiredResources: 'CP-RES-304', plan: 'CP-PLAN-304', milestones: [{ id: 'ms-aaaaaaaaaaaa', description: 'CP-MS-304', targetDate: '2027-02-01', completed: false }], createdAt: '2026-11-01T00:00:00.000Z', updatedAt: '2026-11-01T00:00:00.000Z', updatedBy: 'u' };
    let cpAsked = '';
    const cpWith = await buildProgramHandover(progTenant, { kind: 'program', programId: 'p-a' }, undefined, { ...cpDeps, getControlPoam: async (t, p) => { cpAsked = `${t}/${p}`; return [cpRecord]; } });
    const cpPkg = cpWith.packages[0].reports;
    const cpMatrix = cpPkg.poamMatrix.find((x) => x.controlId === cpCtrl.id);
    const cpSsp = (cpPkg.systemSecurityPlan.poamEntries ?? []).find((x) => x.controlId === cpCtrl.id);
    assert(
      cpAsked === `${progTenant.id}/p-a` && cpMatrix?.scheduledCompletionDate === '2027-04-30' && cpSsp?.scheduledCompletionDate === '2027-04-30' &&
        cpMatrix?.responsibleRole === 'CP-OWNER-304' && cpMatrix?.requiredResources === 'CP-RES-304' && cpMatrix?.remediationPlan === 'CP-PLAN-304' && cpMatrix?.milestones?.[0]?.id === 'M1' && cpMatrix.milestones[0].description === 'CP-MS-304',
      'OB-304a: the handover reads the program\'s recorded POA&M fields; both the POA&M matrix and the SSP entries carry the date, owner, resources, plan and milestones',
      cpMatrix
    );
    const cpNone = await buildProgramHandover(progTenant, { kind: 'program', programId: 'p-a' }, undefined, { ...cpDeps, getControlPoam: async () => [] });
    assert(cpNone.packages[0].reports.poamMatrix.find((x) => x.controlId === cpCtrl.id)?.scheduledCompletionDate === NOT_RECORDED, 'OB-304b: a program with no recorded fields prints Not recorded');
    let cpFailed: unknown = null;
    try {
      await buildProgramHandover(progTenant, { kind: 'program', programId: 'p-a' }, undefined, { ...cpDeps, getControlPoam: async () => { throw new Error('boom'); } });
    } catch (err) { cpFailed = err; }
    assert(cpFailed instanceof Error && !String((cpFailed as Error).message).includes('CP-'), 'OB-304c: if the POA&M fields cannot be read the handover rejects (no package that silently prints Not recorded)');
    const cpWithout = await buildProgramHandover(progTenant, { kind: 'program', programId: 'p-a' }, undefined, cpDeps);
    assert(cpWithout.packages[0].reports.poamMatrix.find((x) => x.controlId === cpCtrl.id)?.scheduledCompletionDate === NOT_RECORDED, 'OB-304d: a caller that supplies no getControlPoam gets the package as before');
    const cpAll = await buildProgramHandover(progTenant, { kind: 'all' }, undefined, { ...cpDeps, getControlPoam: async (_t, p) => (p === 'p-a' ? [cpRecord] : []) });
    assert(cpAll.packages.length >= 2 && cpAll.packages.some((p) => p.reports.poamMatrix.some((x) => x.scheduledCompletionDate === '2027-04-30')) && cpAll.packages.some((p) => p.reports.poamMatrix.every((x) => x.scheduledCompletionDate === NOT_RECORDED)), 'OB-304e: in a bundle each program gets its own recorded fields');

    const dashSrc = readFileSync(join(process.cwd(), 'src', 'components', 'admin', 'SuperAdminDashboard.tsx'), 'utf8');
    assert(/getControlPoam: async \(t, p\) => \(await ApiClient\.listControlPoam\(t, p\)\)\.entries/.test(dashSrc), 'OB-304f: the dashboard binds getControlPoam to ApiClient.listControlPoam (no catch: a failure rejects the export)');

    // #84: a program's package states that program's own SSP details from the server
    const mPkg = await generateEnclaveHandoverPackage(progTenant.id, progTenant, undefined, {}, [], {
      program: nistLow, download: false, sspMetadata: { systemEnvironment: 'ENV-84', cloudServiceProviders: 'CSP-84', systemBoundaryScope: 'BOUNDARY-84' },
    });
    const mMeta = mPkg.reports.systemSecurityPlan.metadata;
    assert(mMeta.systemEnvironment === 'ENV-84' && mMeta.cloudServiceProviders === 'CSP-84', 'OB-M1: a program package carries the SSP environment and cloud providers it was given', JSON.stringify({ env: mMeta.systemEnvironment, csp: mMeta.cloudServiceProviders }));
    assert(JSON.stringify(mPkg.reports.systemSecurityPlan).includes('BOUNDARY-84'), 'OB-M1b: the server\'s SSP boundary text wins over the tenant\'s');
    const sspCalls: string[] = [];
    const sspByProgram: Record<string, { metadata: Record<string, string> | null }> = {
      'p-a': { metadata: { systemEnvironment: 'ENV-A', cloudServiceProviders: 'CSP-A' } },
      'p-b': { metadata: { systemEnvironment: 'ENV-B', cloudServiceProviders: 'CSP-B' } },
    };
    const mAll = await buildProgramHandover(progTenant, { kind: 'all' }, undefined, {
      ...deps, getSspMetadata: async (_t: string, p: string) => { sspCalls.push(p); return sspByProgram[p]; },
    });
    const mEnv = (i: number) => mAll.packages[i].reports.systemSecurityPlan.metadata;
    assert(
      sspCalls.join() === 'p-a,p-b' && mEnv(0).systemEnvironment === 'ENV-A' && mEnv(0).cloudServiceProviders === 'CSP-A' && mEnv(1).systemEnvironment === 'ENV-B' && mEnv(1).cloudServiceProviders === 'CSP-B',
      'OB-M2: every program of the bundle carries its own SSP details, and each program is asked for them', sspCalls.join()
    );
    const mNone = await buildProgramHandover(progTenant, { kind: 'program', programId: 'p-a' }, undefined, deps);
    const mNoneMeta = mNone.packages[0].reports.systemSecurityPlan.metadata;
    assert(mNoneMeta.systemEnvironment === '' && mNoneMeta.cloudServiceProviders === '', 'OB-M3: without a way to read the SSP details the package states none (OB-122a still holds)');
    let sspFailed: unknown = null;
    try {
      await buildProgramHandover(progTenant, { kind: 'program', programId: 'p-a' }, undefined, { ...deps, getSspMetadata: async () => { throw new Error('boom'); } });
    } catch (err) { sspFailed = err; }
    assert(sspFailed instanceof Error, 'OB-M4: if the SSP details cannot be read the export rejects');

    // SSP profile (#241, #242, #246): a program's package prints the identifier, roles and maintenance the server holds
    const profFor = { systemIdentifier: 'SYS-ID-1', roles: [{ id: 'r1', roleKey: 'system_owner' as const, name: 'Jane Owner', email: 'jane@x.test' }], maintenance: { hardwareMaintainedByOrg: true, hardwareOwnedByOrg: true, softwareMaintainedByOrg: true, softwareOwnedByOrg: true, exceptions: '' } };
    const pWith = await buildProgramHandover(progTenant, { kind: 'program', programId: 'p-a' }, undefined, { ...deps, getSspProfile: async () => ({ profile: profFor }) });
    const pWithSsp = pWith.packages[0].reports.systemSecurityPlan;
    const pWithItems = (pWithSsp.sections[0].subsections || []).flatMap((s: { items?: { label: string; value: string }[] }) => s.items || []);
    assert(pWithItems.find((i: { label: string }) => i.label === 'System Unique Identifier')?.value === 'SYS-ID-1' && JSON.stringify(pWithSsp).includes('Jane Owner'), 'OB-SP1: a program package built with getSspProfile prints the identifier in 1.1 and the roles in 1.2');
    const pWithout = await buildProgramHandover(progTenant, { kind: 'program', programId: 'p-a' }, undefined, deps);
    const pWithoutSsp = pWithout.packages[0].reports.systemSecurityPlan;
    assert(pWithoutSsp.metadata.sspProfile === undefined && !('sspProfile' in pWithoutSsp.metadata) && (pWithoutSsp.sections[0].subsections || []).flatMap((s: { items?: { label: string; value: string }[] }) => s.items || []).find((i: { label: string }) => i.label === 'System Unique Identifier')?.value === 'Not recorded', 'OB-SP2: without the dependency the package carries no profile and states the identifier as not recorded');
    let profFailed: unknown = null;
    try {
      await buildProgramHandover(progTenant, { kind: 'program', programId: 'p-a' }, undefined, { ...deps, getSspProfile: async () => { throw new Error('boom'); } });
    } catch (err) { profFailed = err; }
    assert(profFailed instanceof Error, 'OB-SP3: if the SSP profile cannot be read the export rejects');

    let notFound: unknown = null;
    try { await buildProgramHandover(progTenant, { kind: 'program', programId: 'nope' }, undefined, deps); } catch (err) { notFound = err; }
    assert(notFound instanceof Error && /not found/.test(notFound.message), 'OB-P8: an unknown program rejects with "not found"');

    if (all.bundle) {
      const { integrityChecksum, ...rest } = all.bundle;
      assert(await computeSha256(canonicalJson(rest)) === integrityChecksum, 'OB-P9: the bundle checksum covers everything but itself');
    } else {
      assert(false, 'OB-P9: the bundle checksum covers everything but itself');
    }

    // #413: the same for the bundle file and each package in it
    const undefAll = await buildProgramHandover({ ...progTenant, domain: undefined }, { kind: 'all' }, undefined, deps);
    const { integrityChecksum: bundleSum, ...bundleRest } = JSON.parse(JSON.stringify(undefAll.bundle, null, 2));
    let packagesMatch = bundleRest.packages.length === programs.length;
    for (const { integrityChecksum: sum, ...rest } of bundleRest.packages) {
      if (sum !== (await computeSha256(canonicalJson(rest)))) packagesMatch = false;
    }
    assert(bundleSum === (await computeSha256(canonicalJson(bundleRest))) && packagesMatch, 'OB-413c: the bundle checksum and every package checksum recomputed from the written file match');

    const dialogSrc = readFileSync(join(process.cwd(), 'src/components/admin/OffboardingProgramDialog.tsx'), 'utf8');
    const dashSrc2 = readFileSync(join(process.cwd(), 'src/components/admin/SuperAdminDashboard.tsx'), 'utf8');
    assert(dashSrc2.includes('OffboardingProgramDialog') && dashSrc2.includes('buildProgramHandover('), 'OB-U1: the dashboard opens the program chooser and builds the handover per program');
    assert(dialogSrc.includes('<DialogOverlay') && dialogSrc.includes('includeArchived: true') && dialogSrc.includes('<legend'), 'OB-U2: the chooser is a dialog with a legend, listing archived programs too');
    assert(!/console\./.test(dialogSrc), 'OB-U3: the chooser logs nothing');
    assert(dialogSrc.includes('You are not a member of this tenant') && dashSrc2.includes('NOT_MEMBER_MESSAGE'), 'OB-U4: the not-a-member text is still shown');

    // #134: the dashboard logs an error's name only and shows fixed texts
    const dashNorm = dashSrc2.replace(/\r\n/g, '\n');
    const nameOnly = `err instanceof Error ? err.name : 'unknown error'`;
    const consoleLines = dashNorm.split('\n').filter((l) => /console\.\w+\(/.test(l));
    assert(
      consoleLines.length > 0 && consoleLines.every((l) => !/\berr\b|errorMessage\(|err\.message/.test(l.split(nameOnly).join(''))),
      'OB-L1: no console line of the dashboard carries a raw error'
    );
    assert(
      dashNorm.includes(`console.error('Failed to export offboarding package:', ${nameOnly});`)
        && dashNorm.includes(`console.error('Cryptographic destruction failed:', ${nameOnly});`),
      'OB-L2: the two dashboard error logs state the error name only'
    );
    assert(
      !dashNorm.includes('Failed to export offboarding package: ${errorMessage(err)') && !dashNorm.includes('Destruction protocol failed: ${errorMessage(err)'),
      'OB-L3: the export and destruction toasts no longer show raw error text'
    );
    const engineSrc = readFileSync(join(process.cwd(), 'src/data/storage/offboardingEngine.ts'), 'utf8');
    assert(
      /export const EVIDENCE_CLEAR_FAILED_MESSAGE\b/.test(engineSrc) && /import \{[^}]*EVIDENCE_CLEAR_FAILED_MESSAGE[^}]*\} from '..\/..\/data\/storage\/offboardingEngine'/.test(dashNorm),
      'OB-L4: the engine exports the evidence-clear message and the dashboard imports it'
    );
    assert(
      dashNorm.includes('<ErrorNotice message={destructionError}')
        && dashNorm.includes("role={notificationToast.type === 'error' ? 'alert' : 'status'}")
        && dashNorm.includes('z-[70]')
        && dashNorm.includes('aria-label="Dismiss notification"'),
      'OB-L5: a failed destruction is shown inside the dialog and the toast is an announced, dismissible alert above dialogs'
    );
    assert(
      dashNorm.includes('The invitation link could not be copied')
        && dashNorm.includes('The enclave ID could not be copied')
        && dashNorm.includes('A new invitation link was created but could not be copied'),
      'OB-L6: clipboard failures name what could not be copied, and resend does not claim a copy that failed'
    );
    assert(
      /if \(notificationToast && notificationToast\.type !== 'error'\)/.test(dashNorm),
      'OB-L7: error toasts are not auto-dismissed'
    );

    // #141: the team modal and the dashboard copy through copyText, which never throws and never logs
    const teamNorm = readFileSync(join(process.cwd(), 'src/components/settings/TeamSettingsModal.tsx'), 'utf8').replace(/\r\n/g, '\n');
    const clipNorm = readFileSync(join(process.cwd(), 'src/utils/clipboard.ts'), 'utf8').replace(/\r\n/g, '\n');
    assert(!teamNorm.includes('navigator.clipboard') && !teamNorm.includes('copyToClipboard(') && teamNorm.includes('copyText('), 'S141-1: the team modal has no bare navigator.clipboard and copies through copyText');
    assert(teamNorm.includes('The link could not be copied. Select and copy it from the field.'), 'S141-2: the team modal states a failed copy in fixed text');
    assert(teamNorm.includes('readOnly') && teamNorm.includes('value={copyFailedUrl}') && teamNorm.includes('htmlFor="team-invite-link-fallback"'), 'S141-3: the link is shown in a labelled read-only field');
    assert(!/console\./.test(teamNorm) && !teamNorm.includes("'New invitation link created: ' +"), 'S141-4: the team modal logs nothing and never puts the link into a notice');
    assert(dashNorm.includes('copyText(') && !dashNorm.includes('copyToClipboard(') && !dashNorm.includes('Clipboard write failed'), 'S141-5: the dashboard copies through copyText and logs no clipboard failure');
    const copyTextBody = clipNorm.slice(clipNorm.indexOf('export async function copyText'));
    assert(/export async function copyText\(text: string\): Promise<boolean>/.test(clipNorm) && !copyTextBody.includes('console.'), 'S141-6: copyText returns a boolean and logs nothing');

    const g = globalThis as Record<string, unknown>;
    const saved = { document: g.document, HTMLElement: g.HTMLElement, log: console.log, warn: console.warn, error: console.error, info: console.info, debug: console.debug };
    const logged: string[] = [];
    const capture = (...a: unknown[]) => { logged.push(a.map(String).join(' ')); };
    const secret = 'https://grc.local/#accept-invite?token=S141-SECRET';
    let execResult = true;
    const field = { value: '', setAttribute() {}, style: { cssText: '' }, focus() {}, select() {}, setSelectionRange() {}, remove() {} };
    let noDom: boolean | string, copied: boolean | string, refused: boolean | string;
    console.log = console.warn = console.error = console.info = console.debug = capture;
    try {
      noDom = await copyText(secret).catch(() => 'rejected');
      g.HTMLElement = class {};
      g.document = { createElement: () => field, body: { appendChild() {} }, activeElement: null, execCommand: () => execResult };
      copied = await copyText(secret).catch(() => 'rejected');
      execResult = false;
      refused = await copyText(secret).catch(() => 'rejected');
    } finally {
      Object.assign(console, { log: saved.log, warn: saved.warn, error: saved.error, info: saved.info, debug: saved.debug });
      if (saved.document === undefined) delete g.document; else g.document = saved.document;
      if (saved.HTMLElement === undefined) delete g.HTMLElement; else g.HTMLElement = saved.HTMLElement;
    }
    assert(noDom === false, 'S141-7: with no clipboard and no DOM, copyText resolves false instead of rejecting');
    assert(copied === true, 'S141-8: when the fallback copy succeeds, copyText resolves true');
    assert(refused === false, 'S141-9: when the browser refuses the copy, copyText resolves false');
    assert(logged.length === 0 && !logged.some(l => l.includes('S141-SECRET')), 'S141-10: copyText writes nothing to the console, least of all the text');

    // #189: every copy button reports a refused copy instead of always showing "Copied"
    const srcNorm = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8').replace(/\r\n/g, '\n');
    const reportsFailure = [
      'src/components/vault/EvidenceVaultView.tsx',
      'src/components/common/EvidencePreviewModal.tsx',
      'src/components/ssp/SSPBuilder.tsx',
      'src/components/common/LegalModal.tsx',
      'src/components/settings/EnclaveSettings.tsx',
      'src/views/PolicyLibraryView.tsx',
      'src/components/stigs/StigAutomationModal.tsx',
      'src/components/audit/AuditTrailViewer.tsx',
      'src/components/matrix/InspectDocumentModal.tsx',
    ];
    for (const rel of reportsFailure) {
      const s = srcNorm(rel);
      assert(s.includes('copyText(') && s.includes('COPY_FAILED_MESSAGE') && !s.includes('copyToClipboard') && !s.includes('Clipboard write failed'), `S189-1: ${rel} copies through copyText and reports a refused copy`);
    }
    const card189 = srcNorm('src/components/dashboard/ControlCard.tsx');
    assert(!card189.includes('copyText(') && !card189.includes('copyToClipboard') && !card189.includes('COPY_FAILED_MESSAGE'), 'S189-1: the control card copies nothing (hashes are copied in the inspect modal, #276)');
    const financeNorm = srcNorm('src/components/admin/FinanceProvisioningLog.tsx');
    assert(financeNorm.includes('copyText(') && !financeNorm.includes('copyToClipboard') && !financeNorm.includes('Clipboard write failed'), 'S189-1: the finance log copies through copyText and reports a refused copy');
    for (const rel of ['src/components/settings/InviteStaffModal.tsx', 'src/components/admin/NewTenantModal.tsx', 'src/pages/SetupPage.tsx', 'src/components/auth/MfaEnrolmentPanel.tsx']) {
      const s = srcNorm(rel);
      assert(s.includes('copyText(') && !s.includes('copyToClipboard(') && !s.includes('Clipboard write failed'), `S189-2: ${rel} copies through copyText and logs no clipboard failure`);
    }
    const bareCallers = (readdirSync(join(process.cwd(), 'src'), { recursive: true }) as string[])
      .map((p) => String(p).replace(/\\/g, '/'))
      .filter((p) => /\.tsx?$/.test(p))
      .filter((p) => readFileSync(join(process.cwd(), 'src', p), 'utf8').includes('copyToClipboard('))
      .map((p) => 'src/' + p)
      .sort();
    assert(JSON.stringify(bareCallers) === JSON.stringify(['src/components/auth/UnsavedTextBanner.tsx', 'src/utils/clipboard.ts']), 'S189-3: only clipboard.ts and the unsaved-text banner (which handles a rejection) call copyToClipboard directly');
    assert(COPY_FAILED_MESSAGE === 'Not copied: the browser blocked the clipboard.', 'S189-4: the refused-copy message is fixed text');
    assert(financeNorm.includes('readOnly') && financeNorm.includes('value={copyFailedUrl}') && financeNorm.includes('htmlFor="finance-invite-link-fallback"') && !/console\./.test(financeNorm), 'S189-5: the finance log shows a refused invitation link in a labelled read-only field and logs nothing');
    assert(
      dashSrc2.includes('getProgramAssets: (t, p) => ApiClient.getProgramAssets(t, p)') && dialogSrc.includes('declared its assets') && !dialogSrc.includes('Each package states the whole asset inventory'),
      'OB-U5: the handover follows the program\'s declared assets (the dashboard reads them, the chooser says so)'
    );
  }

  // Test Group 2: Browser removal of a browser-only enclave
  console.log('\n🔥 Test Group 2: Browser Removal');
  {
    const mockTenantId = 'tenant-decom-alpha-09';
    const mockTenant = {
      ...testTenant,
      id: mockTenantId,
      name: 'Alpha Decommissioned Defense Corp',
      cageCode: '1A2B3',
    };

    const cert = await executeCryptographicDestruction({
      tenantId: mockTenant.id,
      serverBacked: false,
      systemName: mockTenant.systemName,
      cageCode: mockTenant.cageCode,
      actorName: 'Devin Erickson',
      actorEmail: 'devin@pitchblackcyber.com',
    });

    assert(
      Boolean(cert.certificateId && cert.certificateId.startsWith('BROWSER-REMOVAL-')),
      'Removal record generated with the BROWSER-REMOVAL prefix',
      `Got: ${cert.certificateId}`
    );

    assert(
      cert.tenantId === mockTenantId,
      'Removal record names the removed tenant enclave ID'
    );

    assert(
      cert.cageCode === '1A2B3',
      'Removal record carries the recorded CAGE code'
    );

    assert(
      cert.purgedObjectsCount > 0,
      `Removed entries count reflects the records counted (count: ${cert.purgedObjectsCount})`
    );

    assert(
      Boolean(cert.certificateSha256 && cert.certificateSha256.length === 64),
      'Removal record contains a 64-character SHA-256 checksum',
      `Got: ${cert.certificateSha256}`
    );
  }

  // Test Group 2b: browser evidence files are cleared first, and removal fails closed
  console.log('\n🧹 Test Group 2b: Evidence File Clearing (fail closed)');
  {
    const base = { actorName: 'Devin Erickson', actorEmail: 'devin@pitchblackcyber.com', serverBacked: false };

    const calls: string[] = [];
    let certReturned = false;
    const okCert = await executeCryptographicDestruction({
      ...base,
      tenantId: 'tenant-evidence-spy',
      clearEvidenceFiles: async (id) => { calls.push(id); },
    });
    certReturned = Boolean(okCert.certificateId);
    assert(
      calls.length === 1 && calls[0] === 'tenant-evidence-spy' && certReturned,
      'OD1: evidence clearing is called once with the tenant id and the removal record is still issued',
      `calls=${JSON.stringify(calls)}`
    );

    let threw: unknown = null;
    let failCert: unknown = null;
    try {
      failCert = await executeCryptographicDestruction({
        ...base,
        tenantId: 'tenant-evidence-fail',
        clearEvidenceFiles: async () => { throw new Error('idb down'); },
      });
    } catch (err) {
      threw = err;
    }
    assert(
      failCert === null && threw instanceof Error && /no removal record was issued/.test(threw.message),
      'OD2: a failing evidence clear issues no removal record and surfaces an error',
      String(threw)
    );

    let noIdbCert: { certificateId?: string } | null = null;
    let noIdbErr: unknown = null;
    try {
      noIdbCert = await executeCryptographicDestruction({ ...base, tenantId: 'tenant-evidence-noidb' });
    } catch (err) {
      noIdbErr = err;
    }
    assert(
      typeof (globalThis as any).indexedDB === 'undefined' && noIdbErr === null && Boolean(noIdbCert?.certificateId),
      'OD3: without indexedDB and without an injected function there is nothing to clear and the removal record is issued',
      String(noIdbErr)
    );

    const engineSrc = readFileSync(join(process.cwd(), 'src/data/storage/offboardingEngine.ts'), 'utf8');
    assert(
      !engineSrc.includes('pbc_evidence_${'),
      'OD4: offboardingEngine no longer removes the dead pbc_evidence_<tenant> localStorage key'
    );

    const ctxSrc = readFileSync(join(process.cwd(), 'src/context/TenantContext.tsx'), 'utf8');
    const deleteBody = ctxSrc.slice(ctxSrc.indexOf('const deleteTenant = useCallback'));
    const deleteFn = deleteBody.slice(0, deleteBody.indexOf('}, ['));
    assert(
      deleteFn.includes('EvidenceVault.clearTenant(tenantId)'),
      'OD5: deleteTenant clears the tenant IndexedDB evidence files'
    );

    const vaultSrc = readFileSync(join(process.cwd(), 'src/services/evidenceVault.ts'), 'utf8').replace(/\r\n/g, '\n');
    const strictBody = vaultSrc.slice(vaultSrc.indexOf('async clearTenantStrict('), vaultSrc.indexOf('async clearAll('));
    assert(
      engineSrc.includes('EvidenceVault.clearTenantStrict(') && strictBody.length > 0 && !/catch\s*[({]/.test(strictBody),
      'OD6: removal defaults to the strict clear, which has no catch (a failure rejects, so no removal record is issued)'
    );
    assert(
      strictBody.includes('legacyEvidenceIds') && strictBody.includes('`${EVIDENCE_STORE_PREFIX}${id}`'),
      'OD7: the strict clear also removes the legacy unpartitioned keys of the tenant evidence ids'
    );
  }

  // Test Group 2c: the removal says only what it does, and never covers an enclave kept on the server
  console.log('\n🧾 Test Group 2c: Browser Removal Record');
  {
    const who = { actorName: 'A', actorEmail: 'a@b.c' };
    const ls = (globalThis as any).window.localStorage;
    const attempt = async (p: any) => { try { return { cert: await executeCryptographicDestruction(p), err: null as any }; } catch (err) { return { cert: null, err: err as any }; } };

    let cleared = 0;
    const clearEvidenceFiles = async () => { cleared++; };
    ls.setItem('pbc_assessment_dc-srv', 'keep');
    const r1 = await attempt({ ...who, tenantId: 'dc-srv', serverBacked: true, clearEvidenceFiles });
    assert(r1.cert === null && r1.err?.message === SERVER_BACKED_REMOVAL_MESSAGE && cleared === 0 && ls.getItem('pbc_assessment_dc-srv') === 'keep', 'DC-1: a server-backed enclave gets no record and nothing is cleared');

    const registryBefore = ls.getItem('pbc_live_tenants_v4');
    ls.setItem('pbc_live_tenants_v4', JSON.stringify([{ ...testTenant, id: 'dc-reg', serverBacked: true }]));
    const r2 = await attempt({ ...who, tenantId: 'dc-reg', serverBacked: false, clearEvidenceFiles });
    if (registryBefore === null) ls.removeItem('pbc_live_tenants_v4'); else ls.setItem('pbc_live_tenants_v4', registryBefore);
    assert(r2.cert === null && r2.err?.message === SERVER_BACKED_REMOVAL_MESSAGE && cleared === 0, 'DC-2: the browser registry overrules a caller that says the enclave is browser-only');

    const keys = ['pbc_cmmc_assessment_v3_', 'pbc_assessment_', 'pbc_audit_ledger_', 'pbc_enclave_fleet_v1_', 'pbc_enclave_assets_v1_'].map((p) => `${p}dc-local`);
    keys.slice(1).forEach((k) => ls.setItem(k, '[]'));
    const r3 = await attempt({ ...who, tenantId: 'dc-local', serverBacked: false, clearEvidenceFiles });
    assert(r3.cert !== null && keys.every((k) => ls.getItem(k) === null), 'DC-3: every listed key is gone, the asset inventory and the ledger included', String(r3.err));
    const json = JSON.stringify(r3.cert);
    assert(!/NIST|DoD|DFARS|signed|revocation|cryptographic|noise/i.test(json) && !('complianceStandard' in r3.cert!) && !('auditTrailReference' in r3.cert!), 'DC-4: the record names no standard, signature, key revocation or cryptographic erase', json);
    assert(r3.cert!.clearedStores.includes('Asset inventory') && r3.cert!.limits.includes('not media sanitization'), 'DC-5: the record lists the cleared stores and states its limits');
    const { certificateSha256, ...rest } = r3.cert!;
    assert(certificateSha256 === await computeSha256(canonicalJson(rest)), 'DC-6: the checksum can be recomputed from the record itself');

    const realRemove = ls.removeItem;
    ls.setItem('pbc_assessment_dc-stuck', 'x');
    ls.removeItem = () => {};
    const r7 = await attempt({ ...who, tenantId: 'dc-stuck', serverBacked: false, clearEvidenceFiles });
    ls.removeItem = realRemove;
    assert(r7.cert === null && /no removal record was issued/.test(r7.err?.message ?? ''), 'DC-7: storage that keeps an entry means no record');

    const cryptoDesc = Object.getOwnPropertyDescriptor(globalThis, 'crypto')!;
    Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true, writable: true });
    const r8 = await attempt({ ...who, tenantId: 'dc-http', serverBacked: false, clearEvidenceFiles });
    Object.defineProperty(globalThis, 'crypto', cryptoDesc);
    assert(r8.cert !== null && (r8.cert.certificateSha256 === null || /^[0-9a-f]{64}$/.test(r8.cert.certificateSha256)), 'DC-8: without Web Crypto the checksum is null or a real SHA-256, never a placeholder');

    const src = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8').replace(/\r\n/g, '\n');
    const dash = src('src/components/admin/SuperAdminDashboard.tsx');
    assert(/floatingMenu\.tenant\.serverBacked \? \(\s*<p [^>]*>\{SERVER_BACKED_REMOVAL_MESSAGE\}<\/p>/.test(dash) && dash.includes('if (tenant.serverBacked) return;') && dash.includes('serverBacked: latest.serverBacked === true,'), 'DC-9: the console shows the server note instead of the action and guards the handlers');
    assert(dash.includes('onClick={() => handleExportOffboarding(floatingMenu.tenant)}') && dash.includes('It is not digitally signed;') && dash.includes('this is not media sanitization'), 'DC-10: the export stays available and the dialog states the limits');

    const banned = ['800-88', '5220', 'Key Revocation', 'Certificate of Destruction', 'Issued & Signed', 'digitally signed Certificate', 'cryptographically destroyed', 'cryptographically overwrite', 'cryptographic noise', '3-Pass', 'Cryptographic Wipe', 'Cryptographic Sanitize', 'Revoking certificates', 'immutable audit ledger'];
    const flow = ['src/components/admin/SuperAdminDashboard.tsx', 'src/data/storage/offboardingEngine.ts', 'src/data/storage/retentionPolicy.ts', 'src/types/audit.ts', 'src/components/audit/AuditTrailViewer.tsx'];
    const found = flow.flatMap((f) => banned.filter((b) => src(f).includes(b)).map((b) => `${f}: ${b}`));
    assert(found.length === 0, 'DC-11: no file of the flow carries a claim the code does not back', found.join(', '));

    const builders = (readdirSync(join(process.cwd(), 'src'), { recursive: true }) as string[]).map((p) => 'src/' + String(p).replace(/\\/g, '/')).filter((p) => /\.tsx?$/.test(p) && src(p).includes('buildBrowserRemovalRecord(')).sort();
    assert(JSON.stringify(builders) === JSON.stringify(['src/data/storage/offboardingEngine.ts', 'src/data/storage/retentionPolicy.ts']), 'DC-12: only the guarded engine builds a removal record', builders.join(', '));
  }

  // Test Group 3: Cryptographic Integrity Verification Check
  console.log('\n🔐 Test Group 3: Cryptographic Digest Consistency');
  {
    const testData = 'Pitch Black Cyber Defense Enclave Cryptographic Audit Ledger';
    const digest1 = await computeSha256(testData);
    const digest2 = await computeSha256(testData);

    assert(
      digest1 === digest2,
      'Cryptographic SHA-256 digest computation is deterministic'
    );

    assert(
      digest1.length === 64,
      'SHA-256 produces exact 256-bit hexadecimal digest (64 chars)'
    );

    // #413: canonicalJson is unchanged, so ledgers stored by earlier versions still validate (also an entry stored without an actor email)
    const ledgerTenant = 'tenant-ledger-413';
    await recordAuditEvent({ tenantId: ledgerTenant, actorEmail: 'a@b.c', actionType: 'CONTROL_STATUS_UPDATED', targetEntity: 'AC.L1-3.1.1', newState: 'MET' });
    await recordAuditEvent({ tenantId: ledgerTenant, actorEmail: undefined as unknown as string, actionType: 'EVIDENCE_DELETED', targetEntity: 'ev-1' });
    const storedLedger = loadLedger(ledgerTenant);
    assert(storedLedger.length === 2 && !('actorEmail' in storedLedger[1]) && (await verifyAuditChain(storedLedger)).isValid, 'OB-413d: a ledger read back from storage still validates, also with a missing top-level field');
  }

  console.log('\n====================================================================');
  console.log(`📊 RESULTS: ${passedTests} / ${totalTests} TESTS PASSED (${Math.round((passedTests / totalTests) * 100)}%)`);
  console.log('====================================================================\n');

  if (passedTests !== totalTests) {
    process.exit(1);
  }
}

runTests().catch(err => {
  console.error('Test execution error:', err);
  process.exit(1);
});
