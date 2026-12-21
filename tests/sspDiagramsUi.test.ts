import fs from 'fs';
import path from 'path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  SSP_DIAGRAMS_COPY, diagramChecklistApplies, diagramChecklistHint, diagramChecklistTarget, diagramFigureView, diagramFileView, diagramSlotHeading, diagramSlotNotes,
  diagramSlotSource, diagramSlotStatus, diagramsExportLine, diagramsImagesAnnouncement, diagramsPanelState, noSlotsText, openChecklistHint, sspDiagramFilesOf,
  type DiagramImagesStatus,
} from '../src/data/ssp/sspDiagramsPanelView';
import type { SspDiagramFile, SspDiagramSlotState, SspDiagramsSnapshot } from '../src/data/ssp/sspDiagrams';
import { SspDiagramsDocumentBlock, SspDiagramsPanel, type SspDiagramsPanelProps } from '../src/components/ssp/SspDiagramsPanel';

/**
 * #244: the diagrams panel of the SSP builder (2.1.4 / 2.1.5): its wording and decisions as pure functions, the panel rendered on the server (no browser)
 * and source pins on the wiring. Synthetic fixtures only. Pure test: no server boots.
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
const read = (p: string): string => fs.readFileSync(path.join(process.cwd(), p), 'utf8').replace(/\r\n/g, '\n');

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const SVG = 'data:image/svg+xml;base64,AA';
const HASH = 'a'.repeat(64);

const file = (o: Partial<SspDiagramFile> = {}): SspDiagramFile => ({
  documentId: 'd1', documentTitle: 'Network A', source: 'file', evidenceId: 'ev1', fileName: 'net.png', fileSize: 100, sha256: HASH, display: 'image', reason: null, ...o,
});
const slot = (o: Partial<SspDiagramSlotState> = {}): SspDiagramSlotState => ({
  slot: 'network', expectedId: 'cmmc-l2-network-boundary-diagram', present: true, files: [file()], notPresentCount: 0, removedCount: 0, omittedCount: 0, ...o,
});
const snap = (...s: SspDiagramSlotState[]): SspDiagramsSnapshot => ({ slots: s });
const flow = (o: Partial<SspDiagramSlotState> = {}): SspDiagramSlotState => slot({ slot: 'dataflow', expectedId: 'cmmc-l2-data-flow-diagram', ...o });

console.log('\n--- U: the pure helpers ---');
{
  assert(diagramChecklistApplies('CMMC_L1') && diagramChecklistApplies('CMMC_L2') && diagramChecklistApplies('NIST_800_53_REV5') && diagramChecklistApplies('NIST_800_171_R3'), 'U1 the checklist covers CMMC L1, L2, 800-53 and 800-171 Rev. 3');
  assert(!diagramChecklistApplies('SOC_2_TYPE_II') && !diagramChecklistApplies('HIPAA_SECURITY'), 'U1 and not SOC 2 or HIPAA');

  const d = snap(slot());
  const st = (docsStatus: 'unsupported' | 'loading' | 'ready' | 'error', browserOnly: boolean, checklistApplies: boolean, diagrams?: SspDiagramsSnapshot) =>
    diagramsPanelState({ docsStatus, browserOnly, checklistApplies, diagrams });
  assert(st('ready', true, true, d) === 'browser_only', 'U2 browser-only wins over everything');
  assert(st('unsupported', false, true) === 'no_program', 'U2 unsupported gives no_program');
  assert(st('loading', false, true) === 'loading' && st('error', false, true) === 'error', 'U2 loading and error');
  assert(st('ready', false, true, d) === 'ready', 'U2 ready with slots');
  assert(st('ready', false, true) === 'checklist_error', 'U2 ready, checklist framework, no slots: checklist_error');
  assert(st('ready', false, false) === 'no_slots', 'U2 ready, no checklist for the framework: no_slots');

  assert(sspDiagramFilesOf(undefined) === sspDiagramFilesOf(undefined) && sspDiagramFilesOf(undefined).length === 0, 'U3 no snapshot gives one shared empty array');
  assert(sspDiagramFilesOf(snap(slot({ present: false, files: [] }))) === sspDiagramFilesOf(undefined), 'U3 empty slots give the same shared array');
  const three = sspDiagramFilesOf(snap(slot({ files: [file({ documentId: 'a' })] }), flow({ files: [file({ documentId: 'b' }), file({ documentId: 'c' })] })));
  assert(three.length === 3 && three.map((f) => f.documentId).join() === 'a,b,c', 'U3 files of all slots in slot order');

  assert(diagramSlotHeading('network') === '2.1.4 Network diagram' && diagramSlotHeading('dataflow') === '2.1.5 Data flow diagram', 'U3 slot headings');
  assert(diagramSlotSource('network') === 'Checklist entry: Network and boundary diagram' && diagramSlotSource('dataflow') === 'Checklist entry: Data flow diagram', 'U3 slot sources');
  assert(diagramSlotStatus({ present: true }).text === 'In the SSP' && diagramSlotStatus({ present: true }).tone === 'emerald', 'U3 present status');
  assert(diagramSlotStatus({ present: false }).text === 'Not recorded (optional)' && diagramSlotStatus({ present: false }).tone === 'neutral', 'U3 absent status');

  // U4
  const ok = diagramFileView(file(), { ev1: PNG }, 'ready');
  assert(ok.state === 'image' && ok.imageSrc === PNG && ok.reason === null, 'U4 a safe PNG URI is an image', ok);
  assert(ok.viewId === 'ev1' && ok.viewLabel === 'View Network A' && ok.alt === 'Network A' && ok.title === 'Network A', 'U4 view id, label and alt', ok);
  assert(ok.detail === `net.png · SHA-256 ${'a'.repeat(12)}…` && ok.key === 'd1:ev1', 'U4 detail has a short hash, key is stable', ok);
  for (const bad of [SVG, 'javascript:x', 'data:image/png;base64,AA"onerror=x']) {
    const v = diagramFileView(file(), { ev1: bad }, 'ready');
    assert(v.imageSrc === null && v.state === 'image_failed', `U4 an unsafe URI gives no image: ${bad.slice(0, 20)}`, v);
  }
  const loading = diagramFileView(file(), {}, 'loading');
  assert(loading.state === 'image_loading' && loading.reason === 'Loading the image…', 'U4 loading', loading);
  assert(diagramFileView(file(), {}, 'idle').state === 'image_loading', 'U4 idle counts as loading');
  assert(diagramFileView(file(), {}, 'partial').state === 'image_failed' && diagramFileView(file(), {}, 'partial').reason !== null, 'U4 partial gives a failed image with a reason');
  assert(diagramFileView(file({ display: 'listed', reason: 'not_image', fileName: 'x.pdf' }), { ev1: PNG }, 'ready').imageSrc === null, 'U4 a listed file never has an image even if the map has one');
  assert(diagramFileView(file({ display: 'listed', reason: 'not_image' }), {}, 'ready').reason === 'Not embedded: not a PNG, JPEG, GIF or WebP image. The SSP lists it by file name and SHA-256.', 'U4 not_image reason');
  assert(diagramFileView(file({ display: 'listed', reason: 'too_large' }), {}, 'ready').reason === 'Not embedded: larger than 5 MiB. The SSP lists it by file name and SHA-256.', 'U4 too_large reason');
  const loc = diagramFileView(file({ source: 'location', evidenceId: null, display: 'listed', reason: 'location', sha256: null, fileName: 'Wiki page' }), {}, 'ready');
  assert(loc.reason === 'Kept outside the app: the SSP lists where it is kept.' && loc.viewId === null && loc.detail === 'Wiki page' && loc.key === 'd1:location', 'U4 location reason, no view id, no hash', loc);

  // U5
  assert(diagramSlotNotes({ notPresentCount: 0, removedCount: 0, omittedCount: 0 }).length === 0, 'U5 no counts give no notes');
  assert(diagramSlotNotes({ notPresentCount: 1, removedCount: 0, omittedCount: 0 })[0] === '1 linked document is not approved yet, so it is not in the SSP. Approve it on the Documents page.', 'U5 one not approved');
  assert(diagramSlotNotes({ notPresentCount: 2, removedCount: 0, omittedCount: 0 })[0] === '2 linked documents are not approved yet, so they are not in the SSP. Approve them on the Documents page.', 'U5 two not approved');
  assert(diagramSlotNotes({ notPresentCount: 0, removedCount: 1, omittedCount: 0 })[0] === '1 approved document has lost its file (file removed), so it is not in the SSP. Attach the file again on the Documents page.', 'U5 one removed');
  assert(diagramSlotNotes({ notPresentCount: 0, removedCount: 2, omittedCount: 0 })[0] === '2 approved documents have lost their file (file removed), so they are not in the SSP. Attach the file again on the Documents page.', 'U5 two removed');
  assert(diagramSlotNotes({ notPresentCount: 0, removedCount: 0, omittedCount: 3 })[0] === 'Only the first 4 diagrams by title are in the SSP; 3 more are left out.', 'U5c three omitted');
  assert(diagramSlotNotes({ notPresentCount: 0, removedCount: 0, omittedCount: 1 })[0] === 'Only the first 4 diagrams by title are in the SSP; 1 more is left out.', 'U5c one omitted');

  // U6
  const line = (o: Partial<Parameters<typeof diagramsExportLine>[0]>): string =>
    diagramsExportLine({ docsStatus: 'ready', browserOnly: false, checklistApplies: true, diagrams: snap(slot()), images: {}, imagesStatus: 'ready', ...o });
  assert(line({ docsStatus: 'loading' }) === 'Diagrams: loading…', 'U6 loading');
  assert(line({ docsStatus: 'unsupported', browserOnly: true }) === 'Diagrams: not available for an organization stored only in this browser.', 'U6 browser only');
  assert(line({ docsStatus: 'unsupported' }) === 'Diagrams: not available without an open program.', 'U6 no program');
  assert(line({ docsStatus: 'error' }) === 'Diagrams: could not be loaded, so the SSP has no diagram sections.', 'U6 error');
  assert(line({ diagrams: undefined }) === 'Diagrams: the documents checklist could not be loaded, so the SSP has no diagram sections.', 'U6 checklist error');
  assert(line({ diagrams: undefined, checklistApplies: false }) === 'Diagrams: this framework has no diagram sections in the SSP.', 'U6 no sections');
  assert(line({ diagrams: snap(slot({ present: false, files: [] })) }) === 'Diagrams: none approved and linked yet, so 2.1.4 prints "not recorded".', 'U6 L1 none');
  assert(line({ diagrams: snap(slot({ present: false, files: [] }), flow({ present: false, files: [] })) }) === 'Diagrams: none approved and linked yet, so 2.1.4 and 2.1.5 print "not recorded".', 'U6 L2 none');
  const listed = file({ documentId: 'l', display: 'listed', reason: 'not_image', evidenceId: 'ev9' });
  assert(line({ diagrams: snap(slot({ files: [file(), listed] })), images: { ev1: PNG } }) === 'Diagrams: 1 image embedded in the printed or downloaded file, 1 file listed by name and SHA-256. The JSON package and Markdown never contain the images.', 'U6 E1 L1 exactly');
  const pending = line({ imagesStatus: 'loading' });
  assert(pending.includes('0 images embedded') && pending.includes('1 still loading: printing or downloading now lists it by name instead.'), 'U6 pending', pending);
  assert(line({ imagesStatus: 'partial' }).includes('1 could not be embedded and is listed instead'), 'U6 partial');
  assert(line({ images: { ev1: SVG } }).includes('1 could not be embedded'), 'U6 an SVG URI counts as not embedded');
  assert(line({}).endsWith(' The JSON package and Markdown never contain the images.'), 'U6 ends with the package note');

  // U7
  const fig = { evidenceId: 'ev1', caption: 'Network A', fileName: 'net.png', sha256: HASH, display: 'image' as const };
  assert(diagramFigureView(fig, { ev1: PNG }, 'ready').imageSrc === PNG, 'U7 a safe image gives the src');
  const bad = diagramFigureView(fig, { ev1: SVG }, 'ready');
  assert(bad.imageSrc === null && bad.placeholder === 'Not embedded: the image could not be loaded or checked. The printed SSP lists it by name.', 'U7 an unsafe image gives a placeholder', bad);
  assert(diagramFigureView(fig, {}, 'loading').placeholder === 'Loading the image…', 'U7 loading placeholder');
  const pdf = diagramFigureView({ evidenceId: 'ev2', caption: 'Flow', fileName: 'flow.pdf', sha256: HASH, display: 'listed', note: 'Not embedded.' }, {}, 'ready');
  assert(pdf.imageSrc === null && pdf.placeholder === null && pdf.detail === `flow.pdf · SHA-256 ${HASH} · Not embedded.`, 'U7 a listed figure', pdf);
  const okFig = diagramFigureView({ ...fig, note: 'ignored' }, { ev1: PNG }, 'ready');
  assert(!okFig.detail.includes('ignored'), 'U7 an embedded image drops the note', okFig);

  assert(diagramsImagesAnnouncement('loading') === SSP_DIAGRAMS_COPY.imagesLoading && diagramsImagesAnnouncement('partial') === SSP_DIAGRAMS_COPY.imagesPartial && diagramsImagesAnnouncement('ready') === SSP_DIAGRAMS_COPY.imagesReady, 'U7 announcements');
  assert(diagramsImagesAnnouncement('idle') === '' && diagramsImagesAnnouncement('unsupported') === '', 'U7 idle and unsupported announce nothing');

  // U8
  assert(diagramChecklistHint('cmmc-l1-boundary-diagram') === 'Shown in the SSP (2.1.4) once a linked document is approved.', 'U8 network hint');
  assert(diagramChecklistHint('nist-80053-data-flow-diagram') === 'Shown in the SSP (2.1.5) once a linked document is approved.', 'U8 data flow hint');
  assert(diagramChecklistHint('cmmc-l2-x') === null, 'U8 other entries have no hint');

  // U7b: the export dialog's View button
  const viewFig = diagramFigureView(fig, { ev1: PNG }, 'ready');
  assert(viewFig.viewId === 'ev1' && viewFig.viewLabel === 'View Network A', 'U7b a figure with a file has a view id and label', viewFig);
  assert(diagramFigureView({ ...fig, evidenceId: null, display: 'listed', note: 'x' }, {}, 'ready').viewId === null, 'U7b a figure without a file has no view id');

  // U9: the checklist target of the panel's button
  const target = (s: SspDiagramsSnapshot) => diagramChecklistTarget(s);
  const t1 = target(snap(slot(), flow({ present: false, files: [] })));
  assert(t1.expectedId === 'cmmc-l2-data-flow-diagram' && t1.slot === 'dataflow', 'U9 the first missing slot: data flow when only it is missing', t1);
  const t2 = target(snap(slot({ present: false, files: [] }), flow({ present: false, files: [] })));
  assert(t2.expectedId === 'cmmc-l2-network-boundary-diagram' && t2.slot === 'network', 'U9 both missing: the network entry', t2);
  const t3 = target(snap(slot(), flow()));
  assert(t3.expectedId === 'cmmc-l2-network-boundary-diagram' && t3.slot === 'network', 'U9 both present: the first slot', t3);
  const t4 = target(snap(slot()));
  assert(t4.expectedId === 'cmmc-l2-network-boundary-diagram' && t4.slot === 'network', 'U9 one slot (CMMC L1 shape): its entry', t4);
  assert(openChecklistHint('network').includes('Network and boundary diagram') && openChecklistHint('dataflow').includes('Data flow diagram'), 'U9 the hint names the entry');
}

console.log('\n--- R: the panel rendered on the server ---');
{
  const noop = (): void => undefined;
  const props = (o: Partial<SspDiagramsPanelProps> = {}): SspDiagramsPanelProps => ({
    docsStatus: 'ready', diagrams: snap(slot()), browserOnly: false, checklistApplies: true, frameworkTitle: 'CMMC Level 2', readOnlyReason: null, images: { ev1: PNG },
    imagesStatus: 'ready', onView: noop, onOpenChecklist: noop, onRetry: noop, ...o,
  });
  const html = (o: Partial<SspDiagramsPanelProps> = {}): string => renderToStaticMarkup(React.createElement(SspDiagramsPanel, props(o)));
  const count = (s: string, needle: string): number => s.split(needle).length - 1;

  const r1 = html();
  assert(count(r1, '<img') === 1 && r1.includes(`src="${PNG}"`) && r1.includes('alt="Network A"'), 'R1 one image with the safe src and the title as alt', r1.slice(0, 200));
  assert(r1.includes('<figcaption') && r1.includes('aria-label="View Network A"') && r1.includes('aria-label="Diagram sections of the SSP"'), 'R1 caption, view button and list label');
  assert(r1.includes('2.1.4 Network diagram') && r1.includes('In the SSP') && r1.includes('Open the checklist'), 'R1 heading, status and Open the checklist');
  assert(r1.includes('aria-describedby=') && r1.includes('Opens Expected documents on the Documents page at the Network and boundary diagram entry.') && !r1.includes('Open Documents'), 'R1 the button has a visible hint it is described by');

  assert(!html({ images: { ev1: SVG } }).includes('<img') && !html({ images: { ev1: 'data:image/png;base64,AA"onerror=x' } }).includes('<img'), 'R2 an unsafe URI renders no <img');
  const r3 = html({ diagrams: snap(slot({ files: [file({ documentTitle: '<script>alert(1)</script>' })] })) });
  assert(r3.includes('&lt;script&gt;alert(1)&lt;/script&gt;') && !r3.includes('<script>alert(1)'), 'R3 a hostile title is escaped');

  assert(html({ docsStatus: 'loading', diagrams: undefined }).includes(SSP_DIAGRAMS_COPY.loading), 'R4 loading text');
  const err = html({ docsStatus: 'error', diagrams: undefined });
  assert(err.includes(SSP_DIAGRAMS_COPY.loadError) && err.includes('Try again'), 'R4 error text and Try again');
  assert(html({ browserOnly: true, diagrams: undefined, docsStatus: 'unsupported' }).includes(SSP_DIAGRAMS_COPY.browserOnly), 'R4 browser-only');
  assert(html({ docsStatus: 'unsupported', diagrams: undefined }).includes(SSP_DIAGRAMS_COPY.noProgram), 'R4 no program');
  assert(html({ diagrams: undefined, checklistApplies: false, frameworkTitle: 'SOC 2' }).includes(noSlotsText('SOC 2')), 'R4 no slots names the framework');
  const ce = html({ diagrams: undefined });
  assert(ce.includes(SSP_DIAGRAMS_COPY.checklistError) && ce.includes('Try again'), 'R4 checklist error and Try again');
  assert(html({ diagrams: snap(slot({ present: false, files: [] })) }).includes('prints &quot;not recorded&quot; here.'), 'R4 empty slot text');
  assert(html({ diagrams: snap(slot({ removedCount: 1 })) }).includes('lost its file (file removed)'), 'R4 removed-file note');

  const r5 = html({ imagesStatus: 'loading', images: {} });
  assert(/role="status"[^>]*>Loading the diagram images…</.test(r5), 'R5 loading announcement in the status region');
  assert(html({ imagesStatus: 'partial' }).includes(SSP_DIAGRAMS_COPY.imagesPartial), 'R5 partial note');

  const missing = html({ diagrams: snap(slot({ present: false, files: [] })) });
  assert(count(missing, '<ol') === 1 && count(missing.slice(missing.indexOf('<ol')), '<li>') === 4, 'R6 the steps list has 4 items when a slot is missing');
  const ro = html({ readOnlyReason: 'role', diagrams: snap(slot({ present: false, files: [] })) });
  assert(ro.includes(SSP_DIAGRAMS_COPY.readOnly) && !ro.includes('<ol') && ro.includes('Open the checklist') && missing.includes('Open the checklist'), 'R6 read-only role: note, no steps, Open the checklist still there');
  assert(html({ readOnlyReason: 'archived' }).includes(SSP_DIAGRAMS_COPY.archived), 'R6 archived note');
  assert(!html({ diagrams: snap(slot(), flow()) }).includes('<ol'), 'R6 no steps when every slot is present');

  const states: Partial<SspDiagramsPanelProps>[] = [
    {}, { docsStatus: 'loading', diagrams: undefined }, { docsStatus: 'error', diagrams: undefined }, { browserOnly: true }, { docsStatus: 'unsupported', diagrams: undefined },
    { diagrams: undefined }, { diagrams: undefined, checklistApplies: false }, { readOnlyReason: 'role' }, { readOnlyReason: 'archived' }, { imagesStatus: 'partial' },
    { diagrams: snap(slot({ present: false, files: [] }), flow({ files: [file({ display: 'listed', reason: 'not_image' })] })) },
  ];
  assert(states.every((o) => { const h = html(o); return !/<input|<textarea|<select|disabled=/.test(h); }), 'R7 no inputs and no disabled= in any state');

  const block = renderToStaticMarkup(React.createElement(SspDiagramsDocumentBlock, {
    sub: { title: '2.1.4 Network Diagram', content: 'Approved.', figures: [{ evidenceId: 'ev1', caption: 'Network A', fileName: 'net.png', sha256: HASH, display: 'image' }] },
    images: { ev1: PNG }, imagesStatus: 'ready',
  }));
  assert(block.includes('<figure') && block.includes('print-avoid-break') && count(block, '<img') === 1, 'R8 the document block has a figure and one image');
  const block2 = renderToStaticMarkup(React.createElement(SspDiagramsDocumentBlock, {
    sub: { title: '2.1.4 Network Diagram', figures: [{ evidenceId: 'ev1', caption: 'Network A', fileName: 'net.png', sha256: HASH, display: 'image' }] },
    images: { ev1: SVG }, imagesStatus: 'ready' as DiagramImagesStatus,
  }));
  assert(!block2.includes('<img') && block2.includes('Not embedded'), 'R8 an unsafe URI gives no image in the document block');
}

console.log('\n--- S: source pins on the wiring ---');
{
  const builder = read('src/components/ssp/SSPBuilder.tsx');
  const panelAt = builder.indexOf('<SspDiagramsPanel');
  assert(panelAt > builder.indexOf('<SspUserDevicesPanel') && panelAt < builder.indexOf("activeSection === 'maintenance'"), 'S1 the panel sits after the user devices and before maintenance');
  assert(builder.includes("onOpenChecklist={(id) => requestFocus('expected_document', id, 'documents')}") && builder.includes('useSspDiagramImages('), 'S1 Open the checklist and the image hook are wired');
  const plainAt = builder.indexOf('sspDiagramsPlainText(docs.snapshot.diagrams)');
  assert(plainAt > builder.indexOf('SYSTEM BOUNDARY & SCOPE:') && plainAt < builder.indexOf('RESPONSIBLE ROLES:'), 'S1 Copy Plaintext adds the diagrams between the boundary and the roles');
  const blockAt = builder.indexOf('<SspDiagramsDocumentBlock');
  assert(blockAt > builder.indexOf('2.1 System Boundary') && blockAt < builder.indexOf('2.2 Cloud Service Providers'), 'S1 the document block sits between 2.1 and 2.2');
  assert(builder.split('composeImplementationStatement(').length - 1 === 2, 'S1 composeImplementationStatement( still appears twice');
  const hookAt = builder.indexOf('useSspDiagramImages(');
  assert(hookAt > 0 && hookAt < builder.indexOf('  return (\n'), 'S1 the hook is called before the first return');
  const devicesAt = builder.indexOf('{userDevicesSub && (');
  assert(builder.includes('const deviceLc = useDeviceLifecycle();') && builder.includes('userDevicesSubsection(deviceLc.summary, activeFramework)') && devicesAt > builder.indexOf('2.1 System Boundary') && devicesAt < blockAt && builder.indexOf('useDeviceLifecycle(') < builder.indexOf('  return (\n') && !builder.includes("'2.1.3 User Devices"), 'S1b the on-screen document shows 2.1.3 from the same helper as the export, between 2.1 and the diagrams, fed by a hook called before the first return');

  // S1c (#372): Copy Plaintext and Download MD carry 2.1.3 too, and the hook is loaded in both views
  const copyAt = builder.indexOf('reportSubsectionPlainText(userDevicesSub)');
  assert(copyAt > builder.indexOf('SYSTEM BOUNDARY & SCOPE:') && copyAt < plainAt, 'S1c Copy Plaintext adds 2.1.3 after the boundary and before the diagrams');
  assert(builder.includes('providerNames, deviceLc.summary)'), 'S1c Download MD passes the summary');
  const storage = read('src/services/storageService.ts');
  const mdFn = storage.slice(storage.indexOf('export function buildSspMarkdown('));
  const mdAt = mdFn.indexOf('reportSubsectionMarkdown(userDevicesSubsection(userDevices, framework))');
  assert(mdAt > 0 && mdAt < mdFn.indexOf('sspDiagramsMarkdown(documents.diagrams)'), 'S1c the Markdown builds 2.1.3 before the diagrams');

  const env = read('src/components/ssp/SspEnvironmentSection.tsx');
  assert(!/diagram/i.test(env), 'S2 the environment section does not mention diagrams');

  const modal = read('src/components/reports/ArtifactExportModal.tsx');
  assert(modal.includes('downloadHtmlDocument(compiledDoc, diagramImagesForExport)') && modal.includes('triggerBrowserPrint(compiledDoc, diagramImagesForExport)'), 'S3 print and download pass the images');
  assert(modal.indexOf('useSspDiagramImages(') > 0 && modal.indexOf('useSspDiagramImages(') < modal.indexOf('if (!isOpen) return null;'), 'S3 the hook is called before the early return');
  assert(modal.indexOf('data-testid="ssp-diagrams-scope"') > 0 && modal.indexOf('data-testid="ssp-diagrams-scope"') < modal.indexOf('data-testid="export-readiness"'), 'S3 the scope line comes before the readiness region');
  const readiness = modal.slice(modal.indexOf('data-testid="export-readiness"'), modal.indexOf('{/* Modal Bottom Action Footer */}'));
  assert(readiness.length > 0 && !readiness.includes('sspDiagram') && !readiness.includes('diagramImages'), 'S3 the readiness region does not mention diagrams');
  assert(!modal.includes('console.'), 'S3 the modal has no console.');
  assert(modal.includes('setPreviewEvidence(') && modal.includes('aria-label={fv.viewLabel}') && modal.includes('fv.viewId !== null') && modal.includes('state.evidenceIndex.some((e) => e.id === fv.viewId)'), 'S3b the modal has a View button only for a file still in the evidence index');
  const previewSrc = read('src/components/common/EvidencePreviewModal.tsx');
  const overlayLine = previewSrc.split('\n').find((l) => l.includes('<DialogOverlay')) ?? '';
  assert(overlayLine.includes('z-[60]') && !overlayLine.includes('z-50'), 'S9 the preview opens above the export dialog (z-[60])', overlayLine);

  const panel = read('src/components/ssp/SspDiagramsPanel.tsx');
  const srcs = (s: string): string[] => s.match(/src=\{[^}]*\}/g) ?? [];
  assert(srcs(panel).length > 0 && srcs(panel).every((x) => x === 'src={f.imageSrc}' || x === 'src={fv.imageSrc}'), 'S4 every img src in the panel is a checked image source', srcs(panel));
  assert(srcs(modal).every((x) => x === 'src={fv.imageSrc}'), 'S4 every src in the modal is a checked image source', srcs(modal));
  assert(![panel, modal, builder].some((s) => s.includes('createObjectURL') || s.includes('dangerouslySetInnerHTML')), 'S4 no object URLs and no raw HTML');

  assert(read('src/components/documents/ExpectedDocumentsPanel.tsx').includes('diagramChecklistHint(entry.id)'), 'S5 the checklist shows the hint');

  const view = read('src/data/ssp/sspDiagramsPanelView.ts');
  for (const [name, s] of [['view', view], ['panel', panel]] as const) {
    assert(!/console\.|localStorage|sessionStorage|indexedDB|alert\(/.test(s), `S6 the ${name} has no console, storage or alert`);
  }
  const imports = view.split('\n').filter((l) => l.startsWith('import '));
  assert(imports.length > 0 && imports.every((l) => !/from 'react'|\/hooks\/|\/context\/|\/services\//.test(l)), 'S6 the view module imports no react, hooks, context or services', imports);
}

console.log('\n================================================================');
console.log(`📊 TEST RESULTS: ${passed} / ${total} TESTS PASSED (${Math.round((passed / total) * 100)}%)`);
console.log('================================================================\n');
process.exit(passed === total ? 0 : 1);
