import fs from 'fs';
import path from 'path';
import catalogJson from '../src/data/documents/expectedDocuments.json';
import { applicableExpected, expectedStatus, type ExpectedDocument, type ExpectedDocumentCatalog } from '../src/data/documents/expectedDocuments';
import {
  MAX_DIAGRAMS_PER_SLOT,
  MAX_EMBEDDED_DIAGRAM_BYTES,
  SSP_DIAGRAM_EXPECTED_IDS,
  buildSspDiagramsSnapshot,
  bytesToBase64,
  diagramCompletenessItems,
  isSafeImageDataUri,
  sniffImageType,
  sspDiagramSubsections,
  sspDiagramsMarkdown,
  sspDiagramsPlainText,
  toDiagramDataUri,
  diagramNotRecorded,
  type SspDiagramSlot,
  type SspDiagramsSnapshot,
} from '../src/data/ssp/sspDiagrams';
import { documentCompletenessItems, type SspDocumentsSnapshot } from '../src/data/documents/sspDocuments';
import { computeSspCompleteness } from '../src/data/ssp/sspCompleteness';
import { getExportGaps } from '../src/data/reports/exportReadiness';
import { compileNistSSP } from '../src/data/reports/documentCompilers';
import { generateMachineReadablePackage, generatePrintableHtml } from '../src/data/reports/reportExporters';
import { buildSspMarkdown } from '../src/services/storageService';
import { getFrameworkControls } from '../src/data/frameworks';
import type { GovernanceDocument, ProgramDocuments } from '../src/types/documents';
import type { ReportMetadata } from '../src/types/report';
import type { AssessmentState } from '../src/types/cmmc';
import type { UserDeviceSummary } from '../src/types/osLifecycle';

/**
 * #244: the network and data flow diagram slots of the SSP (2.1.4 and 2.1.5). Pure suite: hand-built fixtures, no server, no browser.
 */
const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const catalog = catalogJson as unknown as ExpectedDocumentCatalog;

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

const NET = 'cmmc-l2-network-boundary-diagram';
const FLOW = 'cmmc-l2-data-flow-diagram';
const entry = (id: string): ExpectedDocument => {
  for (const list of Object.values(catalog.frameworks)) {
    const e = (list ?? []).find((x) => x.id === id);
    if (e) return e;
  }
  throw new Error('no such entry');
};

function gdoc(id: string, title: string, o: Partial<GovernanceDocument> = {}): GovernanceDocument {
  return {
    id, tenantId: 't', kind: 'ARTIFACT', title, reference: '', owner: '', version: '1', status: 'APPROVED', approvalDate: '2026-01-01', reviewBy: null,
    approvedBy: 'A', approvedAt: '2026-01-01T00:00:00Z', locationUrl: null, origin: 'MANUAL', seedKey: null, notes: '', createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z', updatedBy: null, ...o,
  };
}
function prog(o: Partial<ProgramDocuments> = {}): ProgramDocuments {
  return { programId: 'p', declared: false, documentIds: [], controlLinks: [], attachments: [], expectations: [], ...o };
}
const att = (documentId: string, evidenceId: string) => ({ documentId, evidenceId, isPrimary: true, linkedAt: '2026-01-01T00:00:00Z', linkedBy: null });
const ev = (id: string, o: { name?: string; mimeType?: string; fileSize?: number; fileHash?: string } = {}) => ({
  id, name: o.name ?? `${id}.png`, mimeType: o.mimeType ?? 'image/png', fileSize: o.fileSize ?? 1000, fileHash: o.fileHash ?? 'a'.repeat(64),
});

type Fixture = { documents: GovernanceDocument[]; program: ProgramDocuments; evidence: ReturnType<typeof ev>[]; slot?: string };
const build = (f: Fixture, ids: string[] = [NET, FLOW]) => buildSspDiagramsSnapshot({ entries: ids.map((id) => ({ id })), documents: f.documents, program: f.program, evidence: f.evidence });
const netOf = (s: SspDiagramsSnapshot | null) => s!.slots.find((x) => x.slot === 'network')!;
const flowOf = (s: SspDiagramsSnapshot | null) => s!.slots.find((x) => x.slot === 'dataflow')!;
/** One approved network document with one live primary of the given evidence. */
const oneNet = (e: ReturnType<typeof ev>, d: Partial<GovernanceDocument> = {}): Fixture => ({
  documents: [gdoc('d1', 'Network diagram', d)],
  program: prog({ attachments: [att('d1', e.id)], expectations: [{ expectedId: NET, documentId: 'd1' }] }),
  evidence: [e],
});
/** present equals what the checklist itself says for the same row. */
const agrees = (f: Fixture, id: string, slotState: { present: boolean }) =>
  expectedStatus([entry(id)], f.documents, f.program, new Set(f.evidence.filter((e) => !e.id.includes('__inh_')).map((e) => e.id)))[0].present === slotState.present;

// ------------------------------------------------------------------------------------------------------------------ D1
console.log('\n--- D1 catalog ---');
{
  const prefix: Record<string, string> = { 'cmmc-l1-': 'CMMC_L1', 'cmmc-l2-': 'CMMC_L2', 'nist-80053-': 'NIST_800_53_REV5', 'nist-171r3-': 'NIST_800_171_R3' };
  for (const slot of ['network', 'dataflow'] as SspDiagramSlot[]) {
    for (const id of SSP_DIAGRAM_EXPECTED_IDS[slot]) {
      const fw = Object.entries(prefix).find(([p]) => id.startsWith(p))?.[1] ?? '';
      const e = (catalog.frameworks as Record<string, ExpectedDocument[] | undefined>)[fw]?.find((x) => x.id === id);
      assert(!!e && e.kind === 'ARTIFACT', `D1 ${id} exists as an ARTIFACT under ${fw}`);
    }
  }
  const want: Record<string, string[]> = {
    'cmmc-l2-data-flow-diagram': ['AC.L2-3.1.3'],
    'nist-80053-network-diagram': ['SC-7', 'PL-2'],
    'nist-80053-data-flow-diagram': ['AC-4', 'PL-2'],
    'nist-171r3-network-diagram': ['03.15.02', '03.13.01'],
    'nist-171r3-data-flow-diagram': ['03.01.03'],
  };
  for (const [id, controls] of Object.entries(want)) {
    const e = entry(id);
    assert(e.requirement === 'RECOMMENDED' && JSON.stringify(e.controls) === JSON.stringify(controls), `D1 ${id} is RECOMMENDED with exactly its controls`, e);
  }
  const slotsFor = (fw: string) => {
    const ids = new Set(getFrameworkControls(fw as never).map((c) => c.id));
    const s = buildSspDiagramsSnapshot({ entries: applicableExpected(catalog, fw, ids), documents: [], program: prog(), evidence: [] });
    return s ? s.slots.map((x) => x.slot).join() : null;
  };
  assert(slotsFor('CMMC_L1') === 'network', 'D1 CMMC_L1 has the network slot only', slotsFor('CMMC_L1'));
  assert(slotsFor('CMMC_L2') === 'network,dataflow', 'D1 CMMC_L2 has both slots', slotsFor('CMMC_L2'));
  assert(slotsFor('NIST_800_53_REV5') === 'network,dataflow', 'D1 NIST_800_53_REV5 has both slots', slotsFor('NIST_800_53_REV5'));
  assert(slotsFor('SOC_2_TYPE_II') === null, 'D1 a framework without a checklist has no snapshot');
  assert(slotsFor('NIST_800_171_R3') === 'network,dataflow', 'D1 NIST_800_171_R3 has both slots', slotsFor('NIST_800_171_R3'));
  assert(slotsFor('HIPAA_SECURITY') === null, 'D1 HIPAA has no snapshot');
}

// ------------------------------------------------------------------------------------------------------------------ D2
console.log('\n--- D2 snapshot ---');
{
  const none = buildSspDiagramsSnapshot({ entries: [{ id: 'cmmc-l2-access-control-policy' }], documents: [], program: prog(), evidence: [] });
  assert(none === null, 'D2 no slot entry gives null');
  const empty = build({ documents: [], program: prog(), evidence: [] });
  assert(netOf(empty).present === false && netOf(empty).files.length === 0 && netOf(empty).expectedId === NET && flowOf(empty).expectedId === FLOW, 'D2 empty slots');

  const png = oneNet(ev('ev1'));
  const s1 = build(png);
  assert(netOf(s1).present && netOf(s1).files[0].display === 'image' && netOf(s1).files[0].reason === null && netOf(s1).files[0].evidenceId === 'ev1', 'D2 live PNG primary is an image', netOf(s1));
  assert(netOf(s1).files[0].sha256 === 'a'.repeat(64) && netOf(s1).files[0].fileName === 'ev1.png', 'D2 file name and SHA-256 carried');
  assert(agrees(png, NET, netOf(s1)), 'D2 present equals the checklist (png)');

  const draft: Fixture = { documents: [gdoc('d2', 'Flow', { status: 'DRAFT' })], program: prog({ attachments: [att('d2', 'ev2')], expectations: [{ expectedId: FLOW, documentId: 'd2' }] }), evidence: [ev('ev2')] };
  const s2 = build(draft);
  assert(!flowOf(s2).present && flowOf(s2).files.length === 0 && flowOf(s2).notPresentCount === 1 && flowOf(s2).removedCount === 0, 'D2 a draft is counted, never listed', flowOf(s2));
  assert(agrees(draft, FLOW, flowOf(s2)), 'D2 present equals the checklist (draft)');

  const gone = oneNet(ev('ev1'));
  gone.evidence = [];
  const s3 = build(gone);
  assert(!netOf(s3).present && netOf(s3).removedCount === 1 && netOf(s3).files.length === 0, 'D2 a removed primary is counted as removed', netOf(s3));
  assert(agrees(gone, NET, netOf(s3)), 'D2 present equals the checklist (removed)');

  const inh = oneNet(ev('ev1'));
  inh.evidence = [ev('ev1__inh_X')];
  const s4 = build(inh);
  assert(!netOf(s4).present && netOf(s4).removedCount === 1, 'D2 an inherited copy alone counts as missing', netOf(s4));
  assert(agrees(inh, NET, netOf(s4)), 'D2 present equals the checklist (inherited only)');

  const pdf = build(oneNet(ev('ev1', { name: 'n.pdf', mimeType: 'application/pdf' })));
  assert(netOf(pdf).present && netOf(pdf).files[0].display === 'listed' && netOf(pdf).files[0].reason === 'not_image', 'D2 a PDF is listed', netOf(pdf).files);
  const svg = build(oneNet(ev('ev1', { name: 'n.svg', mimeType: 'image/svg+xml' })));
  assert(netOf(svg).files[0].display === 'listed' && netOf(svg).files[0].reason === 'not_image', 'D2 an SVG is listed, never an image');
  const html = build(oneNet(ev('ev1', { name: 'n.html', mimeType: 'text/html' })));
  assert(netOf(html).files[0].display === 'listed' && netOf(html).files[0].reason === 'not_image', 'D2 HTML is listed');
  const visio = build(oneNet(ev('ev1', { name: 'n.vsdx', mimeType: 'application/vnd.ms-visio.drawing' })));
  assert(netOf(visio).files[0].display === 'listed', 'D2 Visio is listed');
  const big = build(oneNet(ev('ev1', { fileSize: MAX_EMBEDDED_DIAGRAM_BYTES + 1 })));
  assert(netOf(big).present && netOf(big).files[0].display === 'listed' && netOf(big).files[0].reason === 'too_large', 'D2 over the size limit is listed as too large');
  const exact = build(oneNet(ev('ev1', { fileSize: MAX_EMBEDDED_DIAGRAM_BYTES })));
  assert(netOf(exact).files[0].display === 'image', 'D2 exactly the limit is still an image');

  const retired = oneNet(ev('ev1'), { status: 'RETIRED' });
  const s5 = build(retired);
  assert(!netOf(s5).present && netOf(s5).files.length === 0 && netOf(s5).notPresentCount === 0 && netOf(s5).removedCount === 0, 'D2 a retired document is ignored', netOf(s5));
  assert(agrees(retired, NET, netOf(s5)), 'D2 present equals the checklist (retired)');

  const titles = ['Echo', 'alpha', 'Delta', 'Bravo', 'Charlie'];
  const many: Fixture = {
    documents: titles.map((t, i) => gdoc(`m${i}`, t)),
    program: prog({ attachments: titles.map((_, i) => att(`m${i}`, `e${i}`)), expectations: titles.map((_, i) => ({ expectedId: NET, documentId: `m${i}` })) }),
    evidence: titles.map((_, i) => ev(`e${i}`)),
  };
  const s6 = build(many);
  assert(netOf(s6).files.length === MAX_DIAGRAMS_PER_SLOT && netOf(s6).files.map((f) => f.documentTitle).join() === 'alpha,Bravo,Charlie,Delta', 'D2 five documents give four files sorted by title', netOf(s6).files.map((f) => f.documentTitle));
  assert(netOf(s6).omittedCount === 1, 'D2 five documents: one is omitted', netOf(s6).omittedCount);
  assert(agrees(many, NET, netOf(s6)), 'D2 present equals the checklist (many)');

  const loc: Fixture = { documents: [gdoc('l1', 'Wiki page', { locationUrl: 'https://wiki.example.test/net' })], program: prog({ expectations: [{ expectedId: NET, documentId: 'l1' }] }), evidence: [] };
  const s7 = build(loc);
  assert(netOf(s7).present && netOf(s7).files[0].source === 'location' && netOf(s7).files[0].display === 'listed' && netOf(s7).files[0].reason === 'location' && netOf(s7).files[0].evidenceId === null, 'D2 a location-only document is present and listed', netOf(s7).files);
  assert(agrees(loc, NET, netOf(s7)), 'D2 present equals the checklist (location)');

  const mixed: Fixture = {
    documents: [gdoc('a', 'A'), gdoc('b', 'B', { status: 'DRAFT' })],
    program: prog({ attachments: [att('a', 'e1'), att('b', 'e2')], expectations: [{ expectedId: NET, documentId: 'a' }, { expectedId: NET, documentId: 'b' }] }),
    evidence: [ev('e1'), ev('e2')],
  };
  const s8 = build(mixed);
  assert(netOf(s8).present && netOf(s8).files.length === 1 && netOf(s8).notPresentCount === 1, 'D2 one approved and one draft: present, draft counted', netOf(s8));
  assert(netOf(s8).omittedCount === 0 && netOf(s7).omittedCount === 0 && netOf(s5).omittedCount === 0, 'D2 omittedCount is zero below the limit', [netOf(s8).omittedCount, netOf(s7).omittedCount, netOf(s5).omittedCount]);
  assert(agrees(mixed, NET, netOf(s8)), 'D2 present equals the checklist (mixed)');

  const l1 = buildSspDiagramsSnapshot({ entries: [{ id: 'cmmc-l1-boundary-diagram' }], documents: [], program: prog(), evidence: [] });
  assert(l1!.slots.length === 1 && l1!.slots[0].expectedId === 'cmmc-l1-boundary-diagram', 'D2 the Level 1 entry makes the network slot');
}

// ------------------------------------------------------------------------------------------------------------------ D3
console.log('\n--- D3 sniffing and data URIs ---');
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const GIF = Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0]);
const WEBP = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50]);
const text = (s: string) => Uint8Array.from(Buffer.from(s, 'utf8'));
{
  assert(sniffImageType(PNG) === 'image/png', 'D3 PNG');
  assert(sniffImageType(JPEG) === 'image/jpeg', 'D3 JPEG');
  assert(sniffImageType(GIF) === 'image/gif' && sniffImageType(Uint8Array.from(Buffer.from('GIF87a'))) === 'image/gif', 'D3 GIF89a and GIF87a');
  assert(sniffImageType(WEBP) === 'image/webp', 'D3 WebP');
  assert(sniffImageType(Uint8Array.from([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x41, 0x56, 0x45])) === null, 'D3 RIFF that is not WebP');
  for (const s of ['<svg xmlns="http://www.w3.org/2000/svg"></svg>', '<?xml version="1.0"?><svg/>', '<html><body></body></html>', 'GIF8']) assert(sniffImageType(text(s)) === null, `D3 not an image: ${s.slice(0, 8)}`);
  assert(sniffImageType(new Uint8Array(0)) === null, 'D3 empty input');

  assert(toDiagramDataUri(PNG, 'image/png', 'a.png')!.startsWith('data:image/png;base64,'), 'D3 PNG declared PNG');
  assert(toDiagramDataUri(text('<svg/>'), 'image/png', 'a.png') === null, 'D3 SVG bytes declared PNG are refused');
  assert(toDiagramDataUri(PNG, 'image/svg+xml', 'a.svg') === null, 'D3 PNG bytes declared SVG are refused');
  assert(toDiagramDataUri(PNG, 'application/pdf', 'a.pdf') === null, 'D3 declared PDF is refused');
  assert(toDiagramDataUri(PNG, 'text/html', 'a.html') === null, 'D3 declared HTML is refused');
  assert(toDiagramDataUri(JPEG, 'image/png', 'a.png')!.startsWith('data:image/jpeg;base64,'), 'D3 the sniffed type wins over the declared one');
  const over = new Uint8Array(MAX_EMBEDDED_DIAGRAM_BYTES + 1);
  over.set(PNG);
  assert(toDiagramDataUri(over, 'image/png', 'a.png') === null, 'D3 over the size limit is refused');
  assert(toDiagramDataUri(new Uint8Array(0), 'image/png', 'a.png') === null, 'D3 empty bytes are refused');

  let same = true;
  for (const n of [0, 1, 2, 3, 4, 5, 1000]) {
    const b = Uint8Array.from({ length: n }, (_, i) => (i * 37 + 11) & 255);
    if (bytesToBase64(b) !== Buffer.from(b).toString('base64')) same = false;
  }
  assert(same, 'D3 bytesToBase64 equals Buffer base64 for lengths 0 to 5 and 1000');
  const everyByte = Uint8Array.from({ length: 256 }, (_, i) => i);
  assert(bytesToBase64(everyByte) === Buffer.from(everyByte).toString('base64'), 'D3 bytesToBase64 for every byte value');

  assert(isSafeImageDataUri('data:image/png;base64,AAAA') && isSafeImageDataUri('data:image/webp;base64,QQ==') && isSafeImageDataUri(toDiagramDataUri(GIF, 'image/gif', 'a.gif')), 'D3 isSafeImageDataUri accepts the four types');
  for (const bad of ['data:image/svg+xml;base64,AA', 'javascript:x', 'data:image/png;base64,AA"onerror=x', 'blob:x', 'https://x', 'data:image/png;base64,AA\n', 'data:text/html;base64,AA', ' data:image/png;base64,AA']) {
    assert(!isSafeImageDataUri(bad), `D3 isSafeImageDataUri rejects ${bad.replace(/\n/g, '\\n').slice(0, 30)}`);
  }
  assert(!isSafeImageDataUri(undefined) && !isSafeImageDataUri(42) && !isSafeImageDataUri(null) && !isSafeImageDataUri({}), 'D3 isSafeImageDataUri rejects a non-string');
}

// ------------------------------------------------------------------------------------------------------------------ fixtures for D4 to D7
const meta = (framework: ReportMetadata['framework'], extra: Partial<ReportMetadata> = {}): ReportMetadata => ({
  systemName: 'Sys', organizationName: 'Org', cageCode: 'X', samStatus: 'ACTIVE', systemOwner: 'Owner', primaryAssessor: 'Assessor',
  boundaryDescription: 'b', systemEnvironment: 'e', operationalStatus: 'Operational', cloudServiceProviders: 'c',
  classificationLevel: 'UNCLASSIFIED // CUI', assessmentDate: '2026-09-15', version: '1', framework, ...extra,
});
const docsBase: SspDocumentsSnapshot = { supported: true, rows: [], draftCount: 0, overdueCount: 0, expected: null };
const l2 = getFrameworkControls('CMMC_L2');
const l1 = getFrameworkControls('CMMC_L1');
const fixedAt = <T extends { generatedAt: string }>(d: T): T => ({ ...d, generatedAt: '2026-01-01T00:00:00Z' });
const secOf = (d: ReturnType<typeof compileNistSSP>, id: string) => d.sections.find((s) => s.id === id)!;
const ENV = 'sec-2-system-environment';
const subTitles = (d: ReturnType<typeof compileNistSSP>) => secOf(d, ENV).subsections!.map((s) => s.title);

const withBoth = (net: ReturnType<typeof ev>[], flow: ReturnType<typeof ev>[] = []): SspDiagramsSnapshot => {
  const docs: GovernanceDocument[] = [];
  const attachments: ProgramDocuments['attachments'] = [];
  const expectations: ProgramDocuments['expectations'] = [];
  net.forEach((e, i) => { docs.push(gdoc(`n${i}`, `Net ${i}`)); attachments.push(att(`n${i}`, e.id)); expectations.push({ expectedId: NET, documentId: `n${i}` }); });
  flow.forEach((e, i) => { docs.push(gdoc(`f${i}`, `Flow ${i}`)); attachments.push(att(`f${i}`, e.id)); expectations.push({ expectedId: FLOW, documentId: `f${i}` }); });
  return buildSspDiagramsSnapshot({ entries: [{ id: NET }, { id: FLOW }], documents: docs, program: prog({ attachments, expectations }), evidence: [...net, ...flow] })!;
};
const imageSnap = withBoth([ev('ev1', { name: 'net.png' })], [ev('ev2', { name: 'flow.pdf', mimeType: 'application/pdf' })]);
const emptySnap = withBoth([], []);

// ------------------------------------------------------------------------------------------------------------------ D4
console.log('\n--- D4 compiled SSP ---');
{
  const base = compileNistSSP(meta('CMMC_L2', { sspDocuments: docsBase }), l2, {});
  const withNoDiagrams = compileNistSSP(meta('CMMC_L2', { sspDocuments: { ...docsBase, diagrams: undefined } }), l2, {});
  assert(JSON.stringify(fixedAt(withNoDiagrams).sections) === JSON.stringify(fixedAt(base).sections), 'D4 a snapshot without diagrams compiles as before');
  assert(subTitles(base).every((t) => !t.startsWith('2.1.4') && !t.startsWith('2.1.5')), 'D4 no diagram subsection without diagrams');

  const full = compileNistSSP(meta('CMMC_L2', { sspDocuments: { ...docsBase, diagrams: imageSnap } }), l2, {});
  const titles = subTitles(full);
  assert(titles.map((t) => t.split(' ')[0]).join() === '2.1,2.1.4,2.1.5,2.2,2.3', 'D4 2.1, 2.1.4, 2.1.5, 2.2, 2.3 in order', titles);
  const withAll = compileNistSSP(
    meta('CMMC_L2', { sspDocuments: { ...docsBase, diagrams: imageSnap }, assetScope: { total: 1, inScope: 1, unconfirmed: 0, byCategory: { CUI_ASSET: 1, SECURITY_PROTECTION_ASSET: 0, CONTRACTOR_RISK_MANAGED_ASSET: 0, SPECIALIZED_ASSET: 0, OUT_OF_SCOPE: 0 } } as never, cryptoModules: [] }),
    l2,
    {}
  );
  assert(subTitles(withAll).map((t) => t.split(' ')[0]).join() === '2.1,2.1.1,2.1.2,2.1.4,2.1.5,2.2,2.3', 'D4 diagrams follow 2.1.1 and 2.1.2', subTitles(withAll));
  assert(JSON.stringify(full.sections.filter((s) => s.id !== ENV)) === JSON.stringify(base.sections.filter((s) => s.id !== ENV)), 'D4 every other section is JSON-equal');
  const strip = (d: ReturnType<typeof compileNistSSP>) => JSON.stringify(secOf(d, ENV).subsections!.filter((s) => !s.title.startsWith('2.1.4') && !s.title.startsWith('2.1.5')));
  assert(strip(full) === JSON.stringify(secOf(base, ENV).subsections), 'D4 section 2 is otherwise JSON-equal');
  assert(full.sections.length === base.sections.length, 'D4 the section count is unchanged');

  const net = secOf(full, ENV).subsections!.find((s) => s.title.startsWith('2.1.4'))!;
  const flow = secOf(full, ENV).subsections!.find((s) => s.title.startsWith('2.1.5'))!;
  assert(net.title === '2.1.4 Network Diagram' && flow.title === '2.1.5 Data Flow Diagram', 'D4 titles');
  assert(net.figures!.length === 1 && net.figures![0].display === 'image' && net.figures![0].evidenceId === 'ev1' && net.figures![0].caption === 'Net 0', 'D4 the image slot carries a figure record');
  assert(flow.figures![0].display === 'listed' && !!flow.figures![0].note && flow.figures![0].fileName === 'flow.pdf', 'D4 a PDF is listed with a note');
  assert(!JSON.stringify(full.sections).includes('data:'), 'D4 no data URI in the compiled sections');

  const l1doc = compileNistSSP(meta('CMMC_L1', { sspDocuments: { ...docsBase, diagrams: buildSspDiagramsSnapshot({ entries: [{ id: 'cmmc-l1-boundary-diagram' }], documents: [], program: prog(), evidence: [] })! } }), l1, {});
  const l1titles = subTitles(l1doc);
  assert(l1titles.some((t) => t.startsWith('2.1.4')) && !l1titles.some((t) => t.startsWith('2.1.5')), 'D4 CMMC_L1 has only 2.1.4', l1titles);

  const emptySub = sspDiagramSubsections(emptySnap);
  assert(emptySub.length === 2 && emptySub.every((s) => (s.content ?? '').startsWith('Not recorded') && s.figures === undefined), 'D4 an empty slot prints the fixed "not recorded" text and no figures', emptySub);
  const mixedCounts = sspDiagramSubsections(build({ documents: [gdoc('d1', 'A', { status: 'DRAFT' }), gdoc('d2', 'B')], program: prog({ attachments: [att('d2', 'gone')], expectations: [{ expectedId: NET, documentId: 'd1' }, { expectedId: NET, documentId: 'd2' }] }), evidence: [] })!);
  assert((mixedCounts[0].content ?? '').includes('1 linked document is not listed') && (mixedCounts[0].content ?? '').includes('1 linked document has a file that was removed'), 'D4 counts of not-approved and removed files are mentioned', mixedCounts[0].content);
}

// ------------------------------------------------------------------------------------------------------------------ D5
console.log('\n--- D5 printable HTML ---');
{
  const count = (h: string, needle: string) => h.split(needle).length - 1;
  const doc = fixedAt(compileNistSSP(meta('CMMC_L2', { sspDocuments: { ...docsBase, diagrams: imageSnap } }), l2, {}));
  const baseline = generatePrintableHtml(doc);
  const logo = count(baseline, 'data:image/png;base64,');
  const goodUri = toDiagramDataUri(PNG, 'image/png', 'net.png')!;
  const withImage = generatePrintableHtml(doc, { diagramImages: { ev1: goodUri } });
  assert(logo >= 1 && count(withImage, 'data:image/png;base64,') === logo + 1, 'D5 a valid image adds exactly one data URI', [logo, count(withImage, 'data:image/png;base64,')]);
  assert(withImage.includes('<figure') && withImage.includes('<figcaption'), 'D5 a figure and its caption');
  assert(count(baseline, '<figure') === 0 && baseline.includes('net.png'), 'D5 without the map the image is listed by name');
  const withSvg = generatePrintableHtml(doc, { diagramImages: { ev1: 'data:image/svg+xml;base64,PHN2Zz4=' } });
  assert(count(withSvg, 'data:image/png;base64,') === logo && !withSvg.includes('data:image/svg+xml'), 'D5 an SVG data URI in the map is never written');
  const withHostile = generatePrintableHtml(doc, { diagramImages: { ev1: 'data:image/png;base64,AA"onerror="x' } });
  assert(withHostile === baseline, 'D5 a hostile value in the map is ignored');
  const wrongKey = generatePrintableHtml(doc, { diagramImages: { other: goodUri } });
  assert(wrongKey === baseline, 'D5 an image under another evidence id is ignored');
  const pdfOnly = fixedAt(compileNistSSP(meta('CMMC_L2', { sspDocuments: { ...docsBase, diagrams: withBoth([], [ev('ev2', { name: 'flow.pdf', mimeType: 'application/pdf' })]) } }), l2, {}));
  const pdfHtml = generatePrintableHtml(pdfOnly, { diagramImages: { ev2: goodUri } });
  assert(pdfHtml.includes('flow.pdf') && count(pdfHtml, '<img') === count(generatePrintableHtml(compileNistSSP(meta('CMMC_L2'), l2, {})), '<img'), 'D5 a PDF figure prints its file name and adds no <img');
  assert(pdfHtml.includes('SHA-256 ' + 'a'.repeat(64)), 'D5 a listed file prints its SHA-256');

  const hostile = withBoth([ev('ev1', { name: '"><img src=x>.png' })]);
  hostile.slots[0].files[0].documentTitle = '<script>alert(1)</script>';
  const hostileDoc = fixedAt(compileNistSSP(meta('CMMC_L2', { sspDocuments: { ...docsBase, diagrams: hostile } }), l2, {}));
  const hostileHtml = generatePrintableHtml(hostileDoc, { diagramImages: { ev1: goodUri } });
  assert(!hostileHtml.includes('<script>alert') && hostileHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'D5 a hostile title appears escaped only');
  assert(!hostileHtml.includes('<img src=x>'), 'D5 a hostile file name is escaped');

  const plain = fixedAt(compileNistSSP(meta('CMMC_L2'), l2, {}));
  assert(generatePrintableHtml(plain) === generatePrintableHtml(plain, { diagramImages: { ev1: goodUri } }), 'D5 a document with no figures is identical with and without a map');
  assert(generatePrintableHtml(plain, { theme: 'light' }) === generatePrintableHtml(plain), 'D5 options default is unchanged');
}

// ------------------------------------------------------------------------------------------------------------------ D6
console.log('\n--- D6 Markdown ---');
{
  const state = {
    version: '2.0.0', tenantId: 't', controls: {}, evidenceIndex: [], lastSaved: '2026-01-01T00:00:00Z',
    sspMetadata: { version: '1', organizationName: 'Org', cageCode: '', samStatus: '', systemName: 'Sys', systemOwner: 'Own', authorName: 'Auth', assessmentDate: '2026-01-01', systemBoundaryScope: 'Scope text', systemEnvironment: 'Env', cloudServiceProviders: 'CSP' },
  } as unknown as AssessmentState;
  const without = buildSspMarkdown(state, l2, 'CMMC_L2', null, null, docsBase);
  const withNone = buildSspMarkdown(state, l2, 'CMMC_L2', null, null, { ...docsBase, diagrams: undefined });
  const noDocs = buildSspMarkdown(state, l2, 'CMMC_L2', null, null, null);
  assert(without === withNone, 'D6 without diagrams the Markdown is as before');
  assert(!noDocs.includes('2.1.4') && !without.includes('2.1.4'), 'D6 no diagram heading without diagrams');
  const md = buildSspMarkdown(state, l2, 'CMMC_L2', null, null, { ...docsBase, diagrams: imageSnap });
  const a = md.indexOf('## 2.1 ');
  const d4 = md.indexOf('### 2.1.4');
  const d5 = md.indexOf('### 2.1.5');
  const b = md.indexOf('## 2.2 ');
  assert(a >= 0 && a < d4 && d4 < d5 && d5 < b, 'D6 2.1.4 and 2.1.5 sit between 2.1 and 2.2', [a, d4, d5, b]);
  assert(md.includes('net.png') && md.includes('flow.pdf') && md.includes('a'.repeat(64)), 'D6 file names and SHA-256 are listed');
  assert(!md.includes('data:') && !md.includes('base64'), 'D6 no data URI and no base64');
  assert(md.includes('printable SSP only'), 'D6 the note that images are embedded in the printable SSP only');
  assert(md.replace(sspDiagramsMarkdown(imageSnap), '') === without, 'D6 apart from the diagram blocks the Markdown is unchanged');
  assert(sspDiagramsMarkdown(emptySnap).includes('Not recorded'), 'D6 an empty slot says not recorded');

  // D6c (#372): with the user-device summary, 2.1.3 comes right before the diagrams
  const userDevices: UserDeviceSummary = { asOf: '2026-07-15', tableVersion: 't', tableVerified: false, rows: [], unrecognisedCount: 0, nonUserDeviceCount: 0, observedStatus: 'not_loaded' };
  const both = buildSspMarkdown(state, l2, 'CMMC_L2', null, null, { ...docsBase, diagrams: imageSnap }, undefined, userDevices);
  const x21 = both.indexOf('## 2.1 ');
  const x213 = both.indexOf('### 2.1.3');
  const x214 = both.indexOf('### 2.1.4');
  const x215 = both.indexOf('### 2.1.5');
  const x22 = both.indexOf('## 2.2 ');
  assert(x21 >= 0 && x21 < x213 && x213 < x214 && x214 < x215 && x215 < x22, 'D6c 2.1.3 comes before 2.1.4 and 2.1.5, all between 2.1 and 2.2', [x21, x213, x214, x215, x22]);
}

// ------------------------------------------------------------------------------------------------------------------ D6b
console.log('\n--- D6b plain text ---');
{
  const t = sspDiagramsPlainText(imageSnap);
  const h4 = t.indexOf('2.1.4 NETWORK DIAGRAM:');
  const h5 = t.indexOf('2.1.5 DATA FLOW DIAGRAM:');
  assert(h4 >= 0 && h4 < h5, 'D6b 2.1.4 then 2.1.5 headings in uppercase', [h4, h5]);
  const files = imageSnap.slots.flatMap((s) => s.files);
  assert(files.length > 0 && files.every((f) => t.includes(`- ${f.documentTitle}: ${f.fileName}, SHA-256 ${f.sha256 ?? 'not recorded'}`)), 'D6b every file is listed by title, file name and SHA-256');
  const dashLines = (v: string) => v.split('\n').filter((l) => l.startsWith('- '));
  assert(JSON.stringify(dashLines(t)) === JSON.stringify(dashLines(sspDiagramsMarkdown(imageSnap).replace(/\*\*/g, ''))), 'D6b the file lines equal the Markdown lines without markup');
  assert(!/data:|base64|\*\*|###/.test(t), 'D6b no data URI, base64 or Markdown markup');
  assert(t.includes('printable SSP only'), 'D6b the note that images are embedded in the printable SSP only');
  const empty = sspDiagramsPlainText(emptySnap);
  assert(empty.includes(diagramNotRecorded('network')) && empty.includes(diagramNotRecorded('dataflow')), 'D6b an empty slot says not recorded');
  const multi = JSON.parse(JSON.stringify(imageSnap)) as SspDiagramsSnapshot;
  multi.slots[0].files[0].documentTitle = 'A\nB';
  assert(sspDiagramsPlainText(multi).includes('- A B:'), 'D6b a line break in a title is flattened');
  const l1t = sspDiagramsPlainText(buildSspDiagramsSnapshot({ entries: [{ id: 'cmmc-l1-boundary-diagram' }], documents: [], program: prog(), evidence: [] })!);
  assert(l1t.includes('2.1.4') && !l1t.includes('2.1.5'), 'D6b CMMC_L1 has only 2.1.4');
}

// ------------------------------------------------------------------------------------------------------------------ D8 (before D7: D7 is async and ends the run)
console.log('\n--- D8 completeness ---');
{
  const base = { supported: true, approvedCount: 1, overdueCount: 0, expected: null };
  const exact = documentCompletenessItems('CMMC_L2', base);
  assert(exact.length === 2, 'D8 two items without diagrams (the existing pin)', exact.length);
  const items = documentCompletenessItems('CMMC_L2', { ...base, diagrams: [{ slot: 'network', present: false }, { slot: 'dataflow', present: true }] });
  assert(items.length === exact.length + 2, 'D8 two items more with diagrams');
  const net = items.find((i) => i.id === 'diagram:network')!;
  const flow = items.find((i) => i.id === 'diagram:dataflow')!;
  assert(net.missing && net.severity === 'advisory' && net.sectionId === 'environment' && !flow.missing, 'D8 diagram:network missing, advisory, environment; dataflow present', [net, flow]);
  assert(JSON.stringify(diagramCompletenessItems([{ slot: 'network', present: true }])) === JSON.stringify([{ id: 'diagram:network', sectionId: 'environment', label: net.label, severity: 'advisory', missing: false }]), 'D8 diagramCompletenessItems shape');

  const withIn = computeSspCompleteness({ framework: 'CMMC_L2', metadata: {}, profile: null, documents: { ...base, diagrams: [{ slot: 'network', present: false }, { slot: 'dataflow', present: true }] } });
  const withOut = computeSspCompleteness({ framework: 'CMMC_L2', metadata: {}, profile: null, documents: base });
  const envOf = (c: typeof withIn) => c.sections.find((s) => s.sectionId === 'environment')!;
  assert(withIn.requiredMissing === withOut.requiredMissing && envOf(withIn).requiredMissing === envOf(withOut).requiredMissing, 'D8 requiredMissing is unchanged');
  assert(envOf(withIn).advisoryMissing === envOf(withOut).advisoryMissing + 1, 'D8 the environment advisory count goes up by one', [envOf(withIn).advisoryMissing, envOf(withOut).advisoryMissing]);

  const gaps = getExportGaps('NIST_SP_800_18_SSP', {}, { profile: null, framework: 'CMMC_L2', documents: { ...base, diagrams: [{ slot: 'network', present: false }, { slot: 'dataflow', present: true }] } });
  const gap = gaps.find((g) => g.field === 'diagram:network');
  assert(!!gap && gap.sspSection === 'environment' && gap.advisory === true, 'D8 getExportGaps reports the missing diagram as advisory in environment', gap);
  assert(!gaps.some((g) => g.field === 'diagram:dataflow'), 'D8 a present diagram is not a gap');
}

// ------------------------------------------------------------------------------------------------------------------ D9
console.log('\n--- D9 source checks ---');
{
  const src = read('src/data/ssp/sspDiagrams.ts');
  for (const needle of ['console.', 'localStorage', 'sessionStorage', 'indexedDB', 'fetch(', 'Date.now', 'new Date()', 'dangerouslySetInnerHTML']) {
    assert(!src.includes(needle), `D9 sspDiagrams.ts has no ${needle}`);
  }
  const hook = read('src/hooks/useSspDiagramImages.ts');
  for (const needle of ['console.', 'localStorage', 'sessionStorage', 'indexedDB', 'recordAuditEvent']) {
    assert(!hook.includes(needle), `D9 useSspDiagramImages.ts has no ${needle}`);
  }
  assert(hook.includes('getEvidenceFileBlob') && hook.includes('serverBacked'), 'D9 the hook fetches through getEvidenceFileBlob and checks serverBacked');
  const exporters = read('src/data/reports/reportExporters.ts');
  assert(exporters.includes('isSafeImageDataUri(uri)'), 'D9 the printable HTML gates every <img> on isSafeImageDataUri');
}

// ------------------------------------------------------------------------------------------------------------------ D7
console.log('\n--- D7 JSON package ---');
void (async () => {
  const state = { version: '2.0.0', tenantId: 't', controls: {}, evidenceIndex: [], lastSaved: '2026-01-01T00:00:00Z' } as unknown as AssessmentState;
  const strip = (p: unknown) => {
    const { packageId, exportTimestamp, integrityChecksum, ...rest } = p as Record<string, unknown>;
    void packageId; void exportTimestamp; void integrityChecksum;
    return JSON.stringify(rest);
  };
  const baseDoc = fixedAt(compileNistSSP(meta('CMMC_L2', { sspDocuments: docsBase }), l2, {}));
  const diagDoc = fixedAt(compileNistSSP(meta('CMMC_L2', { sspDocuments: { ...docsBase, diagrams: imageSnap } }), l2, {}));
  const pkg = JSON.stringify(await generateMachineReadablePackage(diagDoc, state));
  assert(!pkg.includes('base64') && !pkg.includes('data:image'), 'D7 the JSON package has no base64 and no data:image');
  assert(pkg.includes('ev1'), 'D7 the JSON package includes the evidence id');
  const plainA = await generateMachineReadablePackage(baseDoc, state);
  const plainB = await generateMachineReadablePackage(fixedAt(compileNistSSP(meta('CMMC_L2', { sspDocuments: { ...docsBase, diagrams: undefined } }), l2, {})), state);
  assert(strip(plainA) === strip(plainB), 'D7 without diagrams the package equals the baseline');

  console.log(`\n📊 TEST RESULTS: ${passed} / ${total} TESTS PASSED (${Math.round((passed / total) * 100)}%)`);
  process.exit(passed === total ? 0 : 1);
})();
