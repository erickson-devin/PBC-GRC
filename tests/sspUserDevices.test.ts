import type { ReportMetadata } from '../src/types/report';
import type { UserDeviceRow, UserDeviceSummary } from '../src/types/osLifecycle';
import type { AssessmentState } from '../src/types/cmmc';
import { LIFECYCLE_TABLE_UNVERIFIED, NO_USER_DEVICES, OBSERVED_NOT_LOADED, osLifecyclePoamEntries, userDevicesSubsection } from '../src/data/ssp/sspUserDevices';
import type { OsLifecyclePoamItem } from '../src/data/ssp/sspUserDevices';
import { compileNistSSP, compilePOAM } from '../src/data/reports/documentCompilers';
import { generateMachineReadablePackage, generatePoamCsv, generatePrintableHtml } from '../src/data/reports/reportExporters';
import { getFrameworkControls } from '../src/data/frameworks';
import { cmmcDisplayId } from '../src/data/cmmcGuide/displayId';
import { buildSspMarkdown } from '../src/services/storageService';
import { markdownTable, reportSubsectionMarkdown, reportSubsectionPlainText } from '../src/data/reports/subsectionText';

/**
 * #245: SSP section 2.1.3 (user devices by operating system) and the POA&M block for accepted end-of-life drafts.
 * Pure test: hand-built fixtures with synthetic products and dates, no server, no browser.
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

const EOL = '2026-06-30';
const AS_OF = '2026-07-15';

function row(o: Partial<UserDeviceRow> = {}): UserDeviceRow {
  return {
    lifecycleId: 'tc-1', productId: 'test-client', label: 'Test Client OS R1', release: 'R1', edition: null, endOfLife: EOL, extendedSupportEnd: null,
    sourceName: 'Synthetic source', verdict: 'past_eol', inventoryCount: 3, unmanagedCount: 1, scannerDiffers: 0, scannerOnly: 0, refinedByScanner: 0,
    unconfirmedCount: 0, assetIds: ['asset-id-aaa', 'asset-id-bbb', 'asset-id-ccc'], ...o,
  };
}
function summary(o: Partial<UserDeviceSummary> = {}): UserDeviceSummary {
  return { asOf: AS_OF, tableVersion: 'test-1', tableVerified: true, rows: [row()], unrecognisedCount: 2, nonUserDeviceCount: 5, observedStatus: 'loaded', ...o };
}
const textOf = (s: ReturnType<typeof userDevicesSubsection>): string => JSON.stringify(s);

const meta = (framework: ReportMetadata['framework'], extra: Partial<ReportMetadata> = {}): ReportMetadata => ({
  systemName: 'Sys', organizationName: 'Org', cageCode: 'X', samStatus: 'ACTIVE', systemOwner: 'Owner', primaryAssessor: 'Assessor',
  boundaryDescription: 'b', systemEnvironment: 'e', operationalStatus: 'Operational', cloudServiceProviders: 'c',
  classificationLevel: 'UNCLASSIFIED // CUI', assessmentDate: '2026-09-15', version: '1', framework, ...extra,
});
const l2 = getFrameworkControls('CMMC_L2');
const fixedAt = <T extends { generatedAt: string }>(d: T): T => ({ ...d, generatedAt: '2026-01-01T00:00:00Z' });

console.log('\n--- UD1 compiled SSP placement ---');
{
  const subTitles = (d: ReturnType<typeof compileNistSSP>) => d.sections.find((s) => s.id === 'sec-2-system-environment')!.subsections!.map((s) => s.title);
  const scope = { total: 1, inScope: 1, unconfirmed: 0, byCategory: { CUI_ASSET: 1, SECURITY_PROTECTION_ASSET: 0, CONTRACTOR_RISK_MANAGED_ASSET: 0, SPECIALIZED_ASSET: 0, OUT_OF_SCOPE: 0 } } as never;
  const full = compileNistSSP(meta('CMMC_L2', { userDevices: summary(), assetScope: scope, cryptoModules: [] }), l2, {});
  const titles = subTitles(full);
  const i = titles.findIndex((t) => t.startsWith('2.1.3'));
  assert(titles.filter((t) => t.startsWith('2.1.3')).length === 1, 'UD1 exactly one 2.1.3 subsection');
  assert(i > 0 && titles[i - 1].startsWith('2.1.2') && titles[i + 1].startsWith('2.2'), 'UD1 sits after 2.1.2 and before 2.2', titles);
  const only = subTitles(compileNistSSP(meta('CMMC_L2', { userDevices: summary(), assetScope: scope }), l2, {}));
  assert(only[only.findIndex((t) => t.startsWith('2.1.3')) - 1].startsWith('2.1.1'), 'UD1 after 2.1.1 when there is no 2.1.2', only);
  const bare = subTitles(compileNistSSP(meta('CMMC_L2', { userDevices: summary() }), l2, {}));
  assert(bare[bare.findIndex((t) => t.startsWith('2.1.3')) - 1].startsWith('2.1 '), 'UD1 after 2.1 when there is neither', bare);
  assert(bare.findIndex((t) => t.startsWith('2.1.3')) + 1 === bare.findIndex((t) => t.startsWith('2.2')), 'UD1 before 2.2 when there is neither');

  const without = compileNistSSP(meta('CMMC_L2'), l2, {});
  assert(subTitles(without).every((t) => !t.startsWith('2.1.3')), 'UD1 no 2.1.3 without userDevices');
  const withNone = compileNistSSP(meta('CMMC_L2', { userDevices: undefined }), l2, {});
  assert(JSON.stringify(fixedAt(withNone)) === JSON.stringify(fixedAt(without)), 'UD1 absent userDevices equals the baseline compile');
  assert(full.sections.slice(0, 5).map((s) => s.title.charAt(0)).join('') === '12345' && full.sections.length === without.sections.length, 'UD1 top-level titles stay 1-5');
}

console.log('\n--- UD2 verified, past end of life ---');
{
  const t2 = textOf(userDevicesSubsection(summary(), 'CMMC_L2'));
  assert(t2.includes('Past end of life'), 'UD2 status wording');
  assert(t2.includes(EOL), 'UD2 end-of-life date');
  assert(t2.includes('CM.L2-3.4.1') && t2.includes('SI.L2-3.14.1'), 'UD2 L2 controls as display ids');
  assert(!t2.includes('SI.L1-3.14.1'), 'UD2 not the stored Level 1 id in a Level 2 program');
  assert(t2.includes('test-1') && t2.includes('verified') && t2.includes(AS_OF), 'UD2 as-of date and table version');
  const t1 = textOf(userDevicesSubsection(summary(), 'CMMC_L1'));
  assert(!t1.includes('CM.L2-3.4.1') && !t1.includes('SI.L2-3.14.1'), 'UD2 Level 1 prints no Level 2 id');
  assert(/SI\.L1-/.test(t1), 'UD2 Level 1 prints the Level 1 display id', t1);
  const c1 = userDevicesSubsection(summary(), 'CMMC_L1').content ?? '';
  const l1Display = cmmcDisplayId('SI.L1-3.14.1', 'CMMC_L1');
  assert(c1.includes(`POA&Ms are not permitted for this framework: upgrade or replace the operating system to meet ${l1Display}.`) && /SI\.L1-/.test(l1Display), 'UD2 Level 1 says no POA&M is permitted and to upgrade or replace, naming the Level 1 display id', c1);
  assert(!c1.includes('A POA&M item belongs under') && !c1.includes('POA&M item belongs'), 'UD2 Level 1 never says a POA&M item belongs under a control');
  const c2 = userDevicesSubsection(summary(), 'CMMC_L2').content ?? '';
  assert(c2.includes(`is past end of life (vendor support ended on ${EOL}) on 4 devices. A POA&M item belongs under CM.L2-3.4.1 and SI.L2-3.14.1.`) && !c2.includes('not permitted'), 'UD2 Level 2 keeps its sentence exactly', c2);
  const r3 = textOf(userDevicesSubsection(summary(), 'NIST_800_171_R3'));
  assert(r3.includes('03.16.02'), 'UD2 Rev. 3 control');
  const soc = userDevicesSubsection(summary(), 'SOC_2_TYPE_II');
  assert(!textOf(soc).includes('POA&M item belongs') && textOf(soc).includes('past end of life'), 'UD2 no control sentence without a mapping');
  const withExt = textOf(userDevicesSubsection(summary({ rows: [row({ extendedSupportEnd: '2027-06-30' })] }), 'CMMC_L2'));
  assert(withExt.includes('Extended Support Ends') && withExt.includes('2027-06-30'), 'UD2 extended support printed beside the date');
  const sc = userDevicesSubsection(summary({ rows: [row({ scannerOnly: 2, scannerDiffers: 1, refinedByScanner: 3, unconfirmedCount: 4 })] }), 'CMMC_L2').content ?? '';
  assert(sc.includes('2 counted from scanner data only') && sc.includes('1 where the scanner reports a different operating system') && sc.includes('3 with the release taken from the scanner') && sc.includes('4 unconfirmed discoveries'), 'UD2 scanner notes', sc);
  const noNotes = userDevicesSubsection(summary(), 'CMMC_L2').content ?? '';
  assert(!noNotes.includes('Scanner notes'), 'UD2 no scanner notes when zero');
  assert(noNotes.includes('2 assets have an operating system that was not recognised') && noNotes.includes('5 assets are not user devices'), 'UD2 unrecognised and non-user counts', noNotes);
}

console.log('\n--- UD3 unverified, empty, not loaded, no vendor date ---');
{
  const unv = userDevicesSubsection(summary({ tableVerified: false, rows: [row({ endOfLife: null, verdict: 'unverified' })] }), 'CMMC_L2');
  const t = textOf(unv);
  assert((unv.content ?? '').includes(LIFECYCLE_TABLE_UNVERIFIED), 'UD3 unverified notice');
  assert(t.includes('"Test Client OS R1",3,1'), 'UD3 unverified counts present', t);
  assert(!/past end of life/i.test(t) && !t.includes(EOL), 'UD3 unverified: no past end of life and no date');
  assert(!/POA&M item belongs/.test(t), 'UD3 unverified: no control sentence');
  const empty = userDevicesSubsection(summary({ rows: [], unrecognisedCount: 0, nonUserDeviceCount: 0 }), 'CMMC_L2');
  assert((empty.content ?? '').includes(NO_USER_DEVICES) && !empty.table, 'UD3 empty summary');
  const nl = userDevicesSubsection(summary({ observedStatus: 'not_loaded' }), 'CMMC_L2');
  assert((nl.content ?? '').includes(OBSERVED_NOT_LOADED), 'UD3 observed not loaded');
  const nv = textOf(userDevicesSubsection(summary({ rows: [row({ lifecycleId: 'tm-1', label: 'Test Mobile OS R1', endOfLife: null, verdict: 'no_vendor_date' })] }), 'CMMC_L2'));
  assert(nv.includes('Vendor publishes no end-of-life date: review manually'), 'UD3 no-vendor-date wording');
  assert(!nv.includes('POA&M item belongs') && !/is past end of life/.test(nv), 'UD3 no-vendor-date: no control sentence');
}

console.log('\n--- UD4 no asset identifiers ---');
{
  for (const fw of ['CMMC_L2', 'CMMC_L1', 'NIST_800_171_R3']) {
    const t = textOf(userDevicesSubsection(summary(), fw));
    assert(!t.includes('asset-id-'), `UD4 no asset id in ${fw}`);
  }
}

console.log('\n--- UD8 subsection text helpers ---');
{
  assert(markdownTable(['A', 'B'], [['x|y', 'l1\nl2'], [3, 'z']]) === '| A | B |\n| --- | --- |\n| x\\|y | l1 l2 |\n| 3 | z |\n', 'UD8a a table escapes pipes, flattens line breaks and takes numbers');
  assert(reportSubsectionMarkdown({ title: 'T\nU', content: 'one\n\ntwo' }) === '### T U\n\none\n\ntwo\n\n', 'UD8b a heading on one line and each content line its own paragraph');
  assert(reportSubsectionMarkdown({ title: 'T' }) === '### T\n\n', 'UD8c a title alone');
  assert(reportSubsectionMarkdown({ title: 'T', table: { headers: ['H'], rows: [{ cells: ['v'] }] } }) === '### T\n\n| H |\n| --- |\n| v |\n\n', 'UD8d a table of row objects');
  assert(reportSubsectionPlainText({ title: 't', content: 'a\r\nb', table: { headers: ['H1', 'H2'], rows: [{ cells: ['p\nq', 2] }] } }) === 'T:\na\nb\n- H1: p q; H2: 2\n\n', 'UD8e plain text: upper-case title, content lines, one line per row');
  assert(reportSubsectionPlainText({ title: 't', table: { headers: [], rows: [['x']] } }) === 'T:\n\n', 'UD8f a table without headers prints nothing');
}

console.log('\n--- UD6 Markdown SSP ---');
{
  const state = {
    version: '2.0.0', tenantId: 't', controls: {}, evidenceIndex: [], lastSaved: '2026-01-01T00:00:00Z',
    sspMetadata: { version: '1', organizationName: 'Org', cageCode: '', samStatus: '', systemName: 'Sys', systemOwner: 'Own', authorName: 'Auth', assessmentDate: '2026-01-01', systemBoundaryScope: 'Scope text', systemEnvironment: 'Env', cloudServiceProviders: 'CSP' },
  } as unknown as AssessmentState;
  const base = buildSspMarkdown(state, l2, 'CMMC_L2', null, null, null);
  const md = buildSspMarkdown(state, l2, 'CMMC_L2', null, null, null, undefined, summary());
  const sub = userDevicesSubsection(summary(), 'CMMC_L2');
  const table = sub.table!;
  const unmanagedRow = `| ${(table.rows[0] as (string | number)[]).join(' | ')} |`;
  assert(md.includes('### 2.1.3 User Devices and Operating System Support\n\n') && md.includes(`| ${table.headers.join(' | ')} |\n`) && md.includes(`${unmanagedRow}\n`) && /\| Test Client OS R1 \| 3 \| 1 \|/.test(md), 'UD6a the heading, the table header and the row of the unmanaged device', unmanagedRow);
  const at21 = md.indexOf('## 2.1 ');
  const at213 = md.indexOf('### 2.1.3');
  assert(at21 >= 0 && at21 < at213 && at213 < md.indexOf('## 2.2 '), 'UD6b 2.1.3 sits between 2.1 and 2.2');
  assert(md.includes(reportSubsectionMarkdown(sub)) && md.replace(reportSubsectionMarkdown(sub), '') === base, 'UD6c apart from the subsection the Markdown is unchanged');
  const contentLines = (sub.content ?? '').split(/\r?\n|\r/).filter((l) => l.trim() !== '');
  assert(contentLines.length > 0 && contentLines.every((l) => md.includes(`${l}\n\n`)), 'UD6d every content line is a paragraph', contentLines);
  assert(buildSspMarkdown(state, l2, 'CMMC_L2', null, null, null, undefined, null) === base && buildSspMarkdown(state, l2, 'CMMC_L2', null, null, null, undefined, undefined) === base && !base.includes('2.1.3'), 'UD6e no summary: no 2.1.3, and null equals undefined');
  assert(!md.includes('asset-id-'), 'UD6f no asset identifier');
  const none = buildSspMarkdown(state, l2, 'CMMC_L2', null, null, null, undefined, summary({ rows: [], unrecognisedCount: 0, nonUserDeviceCount: 0 }));
  assert(none.includes('### 2.1.3') && none.includes(NO_USER_DEVICES) && !none.includes('| Operating System |'), 'UD6g a summary with no rows says so and prints no table');
  const unv = buildSspMarkdown(state, l2, 'CMMC_L2', null, null, null, undefined, summary({ tableVerified: false, rows: [row({ endOfLife: null, verdict: 'unverified' })] }));
  assert(unv.includes(LIFECYCLE_TABLE_UNVERIFIED) && unv.includes('| Operating System | Devices in Inventory | Unmanaged Devices |\n') && !unv.includes('End of Life |') && !unv.includes('| Status |') && !unv.includes(EOL), 'UD6h an unverified table prints the notice and no end-of-life date or status column');
  const l1 = buildSspMarkdown(state, l2, 'CMMC_L1', null, null, null, undefined, summary());
  const l1Display = cmmcDisplayId('SI.L1-3.14.1', 'CMMC_L1');
  assert(l1.includes(`POA&Ms are not permitted for this framework: upgrade or replace the operating system to meet ${l1Display}.`) && !l1.includes('A POA&M item belongs'), 'UD6i the framework is passed through: Level 1 wording');
}

console.log('\n--- UD5 POA&M block ---');
{
  const items: OsLifecyclePoamItem[] = [
    { id: 'd1', label: 'Test Client OS R1', weakness: '3 devices run Test Client OS R1; vendor support ended on 2026-06-30 (Synthetic source).', controlIds: ['CM.L2-3.4.1', 'SI.L1-3.14.1'], endOfLife: EOL, deviceCount: 3, acceptedBy: 'Reviewer One', acceptedAt: '2026-07-16T10:00:00Z' },
    { id: 'd2', label: 'Test Client OS R2', weakness: '1 device runs Test Client OS R2; vendor support ended on 2026-06-29 (Synthetic source).', controlIds: ['CM.L2-3.4.1'], endOfLife: '2026-06-29', deviceCount: 1, acceptedBy: 'Reviewer Two', acceptedAt: '2026-07-17T10:00:00Z' },
  ];
  const state = { version: '2.0.0', tenantId: 't', controls: {}, evidenceIndex: [], lastSaved: '2026-01-01T00:00:00Z' } as unknown as AssessmentState;
  const withDoc = fixedAt(compilePOAM(meta('CMMC_L2', { osLifecyclePoam: items }), l2, {}));
  const baseDoc = fixedAt(compilePOAM(meta('CMMC_L2'), l2, {}));
  const emptyDoc = fixedAt(compilePOAM(meta('CMMC_L2', { osLifecyclePoam: [] }), l2, {}));

  const html = generatePrintableHtml(withDoc);
  assert(html.includes('POAM-OS-001') && html.includes('POAM-OS-002') && html.includes('Operating system end of life'), 'UD5 document lists both ids under their own title');
  assert(html.includes(items[0].weakness) && html.includes('SI.L2-3.14.1') && html.includes('CM.L2-3.4.1'), 'UD5 document has the weakness and display control ids');
  assert(html.includes('Reviewer One') && html.includes(EOL), 'UD5 document has who accepted and the date');
  const block = withDoc.sections.find((s) => s.id === 'poam-sec-2c-os-lifecycle');
  assert(!!block && block.title.includes('Operating system end of life'), 'UD5 own block');
  assert(JSON.stringify(withDoc.sections.filter((s) => s.id !== 'poam-sec-2c-os-lifecycle')) === JSON.stringify(baseDoc.sections), 'UD5 existing sections unchanged');
  assert(JSON.stringify(withDoc.poamEntries) === JSON.stringify(baseDoc.poamEntries), 'UD5 control entries unchanged');
  assert(generatePrintableHtml(emptyDoc) === generatePrintableHtml(baseDoc), 'UD5 empty list: HTML is string-equal');
  assert(JSON.stringify(emptyDoc.sections) === JSON.stringify(baseDoc.sections), 'UD5 empty list: sections equal');

  const csv = generatePoamCsv([...(withDoc.poamEntries ?? []), ...osLifecyclePoamEntries(items, 'CMMC_L2')]);
  assert(csv.includes('POAM-OS-001') && csv.includes('POAM-OS-002') && csv.includes(items[1].weakness) && csv.includes('SI.L2-3.14.1'), 'UD5 CSV lists both items');
  assert(generatePoamCsv([...(baseDoc.poamEntries ?? []), ...osLifecyclePoamEntries(undefined, 'CMMC_L2'), ...osLifecyclePoamEntries([], 'CMMC_L2')]) === generatePoamCsv(baseDoc.poamEntries ?? []), 'UD5 no items: CSV string-equal');

  void (async () => {
    const strip = (p: Record<string, unknown>) => { const { packageId, exportTimestamp, integrityChecksum, ...rest } = p; void packageId; void exportTimestamp; void integrityChecksum; return rest; };
    const pkg = await generateMachineReadablePackage(withDoc, state);
    const pkgBase = await generateMachineReadablePackage(baseDoc, state);
    const pkgEmpty = await generateMachineReadablePackage(emptyDoc, state);
    const ids = (pkg.osLifecyclePoamEntries ?? []).map((e) => e.weaknessId);
    assert(ids.join() === 'POAM-OS-001,POAM-OS-002', 'UD5 JSON package lists both items', ids);
    assert(pkgBase.osLifecyclePoamEntries === undefined && pkgEmpty.osLifecyclePoamEntries === undefined, 'UD5 JSON package: no key without items');
    const noMeta = (p: Record<string, unknown>) => { const r = strip(p); const m = { ...(r.metadata as Record<string, unknown>) }; delete m.osLifecyclePoam; return JSON.stringify({ ...r, metadata: m }); };
    assert(noMeta(pkgEmpty as unknown as Record<string, unknown>) === noMeta(pkgBase as unknown as Record<string, unknown>), 'UD5 JSON package: empty list equals the baseline');

    console.log(`\n📊 TEST RESULTS: ${passed} / ${total} TESTS PASSED (${Math.round((passed / total) * 100)}%)`);
    process.exit(passed === total ? 0 : 1);
  })();
}
