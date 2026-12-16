import fs from 'fs';
import path from 'path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  OS_POAM_COPY, osPoamActionError, osPoamControlsText, osPoamExportItems, osPoamExportNotice, osPoamGroups, osPoamIntroText, osPoamNavText, osPoamStageAvailability,
  osPoamStageResultText, osPoamWeaknessId, osPoamWhoWhen,
} from '../src/data/reports/osLifecyclePoamView';
import { PoamOsLifecycleSection, type PoamOsLifecycleSectionProps } from '../src/components/reports/PoamOsLifecycleSection';
import { cmmcDisplayId } from '../src/data/cmmcGuide/displayId';
import type { DeviceLifecycleResponse, OsLifecycleDraftView } from '../src/types/osLifecycle';

/**
 * #245: the "Operating system end of life" section of the POA&M screen: its wording and decisions as pure functions (groups, export items,
 * availability, result and error texts, navigation and export notices), the section rendered on the server (no browser) and source pins on
 * the wiring. Synthetic fixtures only: no real product, release or date. Pure test: no server boots.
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
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const read = (p: string): string => fs.readFileSync(path.join(process.cwd(), p), 'utf8').replace(/\r\n/g, '\n');

const draft = (o: Partial<OsLifecycleDraftView> = {}): OsLifecycleDraftView => ({
  id: 'd1', lifecycleId: 'c1', tableVersion: 'test-1', endOfLife: '2031-01-01', deviceCount: 2, controlIds: ['CM.L2-3.4.1', 'SI.L1-3.14.1'], status: 'PROPOSED',
  stagedBy: 'Stager', stagedAt: '2031-06-01T10:00:00Z', resolvedBy: null, resolvedAt: null, label: 'Test Client OS R1', weakness: '2 devices run Test Client OS R1.', ...o,
});
const response = (drafts: OsLifecycleDraftView[], verified = true): DeviceLifecycleResponse => ({
  asOf: '2031-06-01', table: { version: 'test-1', verified },
  summary: { asOf: '2031-06-01', tableVersion: 'test-1', tableVerified: verified, rows: [], unrecognisedCount: 0, nonUserDeviceCount: 0, observedStatus: 'loaded' },
  unmanaged: [], drafts,
});
const apiError = (status: number, reason?: string) => Object.assign(new Error('x-secret'), { name: 'ApiError', status, reason });

console.log('--- OP1-OP3 groups, export items, ids ---');
{
  const g = osPoamGroups([
    draft({ id: 'p2', label: 'Zeta OS' }), draft({ id: 'p1', label: 'Alpha OS' }),
    draft({ id: 'a2', status: 'ACCEPTED', resolvedAt: '2031-07-02T00:00:00Z' }), draft({ id: 'a1', status: 'ACCEPTED', resolvedAt: '2031-07-01T00:00:00Z' }), draft({ id: 'a0', status: 'ACCEPTED', resolvedAt: '2031-07-01T00:00:00Z' }),
    draft({ id: 'x1', status: 'DISMISSED', resolvedAt: '2031-08-01T00:00:00Z' }), draft({ id: 'x2', status: 'DISMISSED', resolvedAt: '2031-08-05T00:00:00Z' }),
  ]);
  assert(same(g.proposed.map((d) => d.id), ['p1', 'p2']), 'OP1 to review by label', g.proposed.map((d) => d.id));
  assert(same(g.accepted.map((d) => d.id), ['a0', 'a1', 'a2']), 'OP1 accepted by acceptance time, then id', g.accepted.map((d) => d.id));
  assert(same(g.dismissed.map((d) => d.id), ['x2', 'x1']), 'OP1 dismissed newest first', g.dismissed.map((d) => d.id));

  assert(osPoamExportItems([draft(), draft({ id: 'x', status: 'DISMISSED' })]) === undefined, 'OP2 no accepted draft gives undefined');
  const items = osPoamExportItems([
    draft({ id: 'A', status: 'ACCEPTED', resolvedAt: '2031-07-02T00:00:00Z', resolvedBy: 'Person A', label: 'OS A' }),
    draft({ id: 'B', status: 'ACCEPTED', resolvedAt: '2031-07-01T00:00:00Z', resolvedBy: 'Person B', label: 'OS B', deviceCount: 5 }),
  ]);
  assert(items?.length === 2 && items[0].id === 'B' && items[1].id === 'A', 'OP2 accepted items in acceptance order', items);
  assert(same(items?.[0], { id: 'B', label: 'OS B', weakness: '2 devices run Test Client OS R1.', controlIds: ['CM.L2-3.4.1', 'SI.L1-3.14.1'], endOfLife: '2031-01-01', deviceCount: 5, acceptedBy: 'Person B', acceptedAt: '2031-07-01T00:00:00Z' }), 'OP2 the fields are mapped', items?.[0]);

  assert(osPoamWeaknessId(0) === 'POAM-OS-001' && osPoamWeaknessId(11) === 'POAM-OS-012', 'OP3 weakness ids');
  assert(osPoamWhoWhen('P', '2031-07-01T10:00:00Z') === '2031-07-01 by P' && osPoamWhoWhen(null, null) === 'Not recorded by Not recorded', 'OP3 who and when');
}

console.log('\n--- OP4-OP5 controls text and availability ---');
{
  const ids = ['CM.L2-3.4.1', 'SI.L1-3.14.1'];
  const t = osPoamControlsText(ids, 'CMMC_L2');
  assert(t === ids.map((id) => cmmcDisplayId(id, 'CMMC_L2')).join(', ') && t.includes('SI.L2-3.14.1'), 'OP4 CMMC ids print as the guide ids', t);
  assert(osPoamControlsText(['03.16.02', '03.14.01'], 'NIST_800_171_R3') === '03.16.02, 03.14.01', 'OP4 other frameworks print their own ids');

  const a = { status: 'ready' as const, tableVerified: true, controlIds: ['c'], canEdit: true, archived: false, poamPermitted: true };
  assert(!osPoamStageAvailability({ ...a, status: 'unsupported' }).show, 'OP5 browser-only organizations have no Check button');
  assert(!osPoamStageAvailability({ ...a, canEdit: false }).show, 'OP5 a read-only role has no Check button');
  assert(!osPoamStageAvailability({ ...a, archived: true }).show, 'OP5 an archived program has no Check button');
  assert(same(osPoamStageAvailability({ ...a, tableVerified: false }), { show: true, reason: OS_POAM_COPY.stageUnverified }), 'OP5 an unverified table shows the button disabled with the reason');
  assert(same(osPoamStageAvailability({ ...a, controlIds: [] }), { show: true, reason: OS_POAM_COPY.stageNoControls }), 'OP5 no mapped control shows the reason');
  assert(same(osPoamStageAvailability(a), { show: true, reason: null }), 'OP5 usable');
  assert(osPoamStageAvailability({ ...a, canEdit: false, tableVerified: false }).reason === OS_POAM_COPY.stageUnverified, 'OP5 the reason is there for every role');
  const np = { ...a, poamPermitted: false };
  assert(
    [np, { ...np, canEdit: false }, { ...np, archived: true }, { ...np, tableVerified: false }, { ...np, controlIds: [] }].every((i) => same(osPoamStageAvailability(i), { show: false, reason: null })),
    'OP5b a framework that permits no POA&M: no Check button for any role and no reason (the intro already says it)'
  );
  assert(osPoamStageAvailability({ ...np, status: 'unsupported' }).reason === null && osPoamStageAvailability({ ...np, status: 'loading' }).show === false, 'OP5b the reason waits for the data to load');
}

console.log('\n--- OP10 intro text ---');
{
  assert(osPoamIntroText(true, 0) === OS_POAM_COPY.intro && osPoamIntroText(true, 3) === OS_POAM_COPY.intro, 'OP10 a framework that permits a POA&M gets the intro, whatever the draft count');
  assert(osPoamIntroText(false, 0) === OS_POAM_COPY.introNotPermitted, 'OP10 no POA&M and no drafts: the one sentence');
  assert(osPoamIntroText(false, 2) === `${OS_POAM_COPY.introNotPermitted} ${OS_POAM_COPY.introDraftsBelow}`, 'OP10 no POA&M with drafts: the sentence and the pointer');
  assert(!OS_POAM_COPY.introNotPermitted.includes('Drafts staged earlier') && !('stageNotPermitted' in OS_POAM_COPY), 'OP10 the pointer is its own text and the second not-permitted sentence is gone');
}

console.log('\n--- OP6-OP9 texts ---');
{
  assert(osPoamStageResultText({ staged: 0, skipped: 0 }) === 'No operating system is past end of life with devices in this program. Nothing was staged.', 'OP6 (0,0)');
  assert(osPoamStageResultText({ staged: 0, skipped: 1 }) === 'No new drafts: 1 operating system past end of life already has a draft (dismissed drafts are not proposed again).', 'OP6 (0,1)');
  assert(osPoamStageResultText({ staged: 0, skipped: 2 }) === 'No new drafts: 2 operating systems past end of life already have a draft (dismissed drafts are not proposed again).', 'OP6 (0,2)');
  assert(osPoamStageResultText({ staged: 1, skipped: 0 }) === 'Staged 1 draft POA&M item for review.', 'OP6 (1,0)');
  assert(osPoamStageResultText({ staged: 2, skipped: 1 }) === 'Staged 2 draft POA&M items for review. 1 already had a draft.', 'OP6 (2,1)');

  const k = (e: unknown) => osPoamActionError(e);
  assert(k(apiError(409, 'lifecycle_unverified')).kind === 'unverified' && !k(apiError(409, 'lifecycle_unverified')).reload, 'OP7 unverified');
  assert(k(apiError(409, 'no_mapped_controls')).kind === 'no_controls', 'OP7 no mapped controls');
  assert(same(k(apiError(409, 'poam_not_permitted')), { kind: 'not_permitted', text: OS_POAM_COPY.errNotPermitted, reload: true }), 'OP7 poam_not_permitted -> not_permitted, fixed text, reload');
  assert(k(apiError(409, 'draft_resolved')).kind === 'resolved' && k(apiError(409, 'draft_resolved')).reload, 'OP7 resolved reloads');
  assert(k(apiError(409, 'program_archived')).kind === 'archived' && k(apiError(409, 'program_archived')).reload, 'OP7 archived reloads');
  assert(k(apiError(403)).kind === 'forbidden', 'OP7 403');
  assert(k(apiError(404, 'draft_not_found')).kind === 'not_found' && k(apiError(404, 'draft_not_found')).reload, 'OP7 404 reloads');
  assert(k(apiError(0)).kind === 'network', 'OP7 network');
  assert(same(k(apiError(401)), { kind: 'session', text: null, reload: false }), 'OP7 401 is the session case');
  assert(k(apiError(500)).kind === 'failed' && k(new Error('x')).kind === 'failed', 'OP7 anything else fails');
  const all = [apiError(409, 'lifecycle_unverified'), apiError(409, 'draft_resolved'), apiError(403), apiError(404), apiError(0), apiError(500), new Error('x-secret')].map((e) => k(e).text ?? '').join('|');
  assert(!all.includes('x-secret'), 'OP7 no text echoes the server message');

  assert(osPoamExportNotice('loading', null)?.text === OS_POAM_COPY.exportLoading && osPoamExportNotice('loading', null)?.retry === false, 'OP8 loading notice');
  assert(osPoamExportNotice('error', 'failed')?.text === OS_POAM_COPY.exportError && osPoamExportNotice('error', 'failed')?.retry === true, 'OP8 error notice with Retry');
  assert(osPoamExportNotice('error', 'no_program') === null && osPoamExportNotice('unsupported', null) === null && osPoamExportNotice('ready', null) === null, 'OP8 no notice otherwise');

  const data = response([draft({ id: 'p1' }), draft({ id: 'p2' }), draft({ id: 'a1', status: 'ACCEPTED' }), draft({ id: 'x1', status: 'DISMISSED' })]);
  assert(osPoamNavText('ready', data) === 'Operating system end of life (2 to review, 1 accepted)', 'OP9 ready');
  assert(osPoamNavText('loading', null) === 'Operating system end of life' && osPoamNavText('ready', null) === 'Operating system end of life', 'OP9 otherwise just the heading');
}

console.log('\n--- RS1-RS7 the section rendered ---');
{
  const noop = () => undefined;
  const props = (o: Partial<PoamOsLifecycleSectionProps> = {}): PoamOsLifecycleSectionProps => ({
    status: 'ready', errorKind: null, data: response([draft()]), framework: 'CMMC_L2', controlIds: ['CM.L2-3.4.1', 'SI.L1-3.14.1'], poamPermitted: true, canEdit: true, archived: false,
    onRetry: noop, onReloadQuiet: noop, onStage: async () => ({ staged: 0, skipped: 0, asOf: '2031-06-01' }), onAccept: async () => undefined, onDismiss: async () => undefined, ...o,
  });
  const html = (o: Partial<PoamOsLifecycleSectionProps> = {}) => renderToStaticMarkup(React.createElement(PoamOsLifecycleSection, props(o)));

  const r1 = html();
  assert(r1.includes('Draft POA&amp;M item') && r1.includes('border-dashed border-amber-500/50'), 'RS1 a draft is marked as a draft with a dashed frame');
  assert(r1.includes('aria-label="Accept the draft for Test Client OS R1"') && r1.includes('aria-label="Dismiss the draft for Test Client OS R1"'), 'RS1 Accept and Dismiss have full names');
  assert(r1.includes(esc(OS_POAM_COPY.stage)) && !r1.includes('disabled=""'),'RS1 the Check button is there and usable for a verified table');
  assert(r1.includes(esc(OS_POAM_COPY.proposedHeading(1))) && r1.includes('tabindex="-1"'), 'RS1 the drafts-to-review heading is focusable');
  assert(r1.includes('aria-live="polite"') && r1.includes(esc(OS_POAM_COPY.draftNote)), 'RS1 a live region and the not-in-exports note');

  assert(r1.includes(esc(OS_POAM_COPY.intro)) && !r1.includes(esc(OS_POAM_COPY.introNotPermitted)) && !r1.includes(esc(OS_POAM_COPY.proposedNotPermitted).replace(/'/g, '&#x27;')), 'RS1b a permitted framework keeps its intro and says nothing about the framework');
  const rn = html({ framework: 'CMMC_L1', controlIds: ['SI.L1-3.14.1'], poamPermitted: false });
  assert(!rn.includes(esc(OS_POAM_COPY.stage)) && !rn.includes(esc(OS_POAM_COPY.stageHint)), 'RS1c a framework that permits no POA&M: no Check button');
  assert(rn.includes(esc(OS_POAM_COPY.introNotPermitted)) && !rn.includes(esc(OS_POAM_COPY.intro)) && !rn.includes('can be staged as draft POA'), 'RS1c the not-permitted intro replaces the intro');
  assert(rn.split('upgraded or replaced').length - 1 === 1 && rn.includes(esc(OS_POAM_COPY.introDraftsBelow)) && !rn.includes('POA&amp;Ms are not permitted'), 'RS1c the not-permitted sentence is said once, with a pointer to the drafts shown below');
  const rnNone = html({ poamPermitted: false, data: response([]) });
  assert(rnNone.includes(esc(OS_POAM_COPY.introNotPermitted)) && !rnNone.includes('Drafts staged earlier') && rnNone.split('upgraded or replaced').length - 1 === 1 && !rnNone.includes('role="note"'), 'RS1d no drafts: the one sentence, no pointer, no note');
  assert(rn.includes('aria-label="Dismiss the draft for Test Client OS R1"') && !rn.includes('Accept the draft') && !rn.includes('>Accept<') && rn.includes(esc(OS_POAM_COPY.proposedNotPermitted).replace(/'/g, '&#x27;')), 'RS1c a PROPOSED draft can be dismissed, has no Accept and says why');
  const rnRead = html({ framework: 'CMMC_L1', poamPermitted: false, canEdit: false });
  assert(!rnRead.includes('Dismiss the draft') && rnRead.includes(esc(OS_POAM_COPY.proposedNotPermitted).replace(/'/g, '&#x27;')), 'RS1c a read-only role gets neither button');
  const rnAcc = html({ framework: 'CMMC_L1', poamPermitted: false, data: response([draft({ status: 'ACCEPTED', resolvedAt: '2031-07-01T00:00:00Z', resolvedBy: 'Person A' })]) });
  assert(rnAcc.includes('POAM-OS-001') && rnAcc.includes(esc(OS_POAM_COPY.acceptedHeading(1))), 'RS1c an accepted item keeps showing');

  const r2 = html({ canEdit: false });
  assert(r2.includes(esc(OS_POAM_COPY.readOnly)) && !r2.includes('Accept the draft') && !r2.includes('Check for end-of-life'), 'RS2 a read-only role gets the note and no write controls');
  assert(html({ archived: true }).includes(esc(OS_POAM_COPY.archived)), 'RS2 an archived program says so');

  const r3 = html({ data: response([draft({ status: 'ACCEPTED', resolvedAt: '2031-07-01T00:00:00Z', resolvedBy: 'Person A' })]) });
  assert(r3.includes('POAM-OS-001') && r3.includes('<caption class="sr-only">Accepted end-of-life POA&amp;M items</caption>') && r3.includes('scope="row"'), 'RS3 an accepted draft is a numbered row of a captioned table');
  assert(r3.includes(esc(OS_POAM_COPY.acceptedHeading(1))) && r3.includes(esc(OS_POAM_COPY.proposedEmpty)), 'RS3 the accepted heading and an empty to-review list');

  const r4 = html({ data: response([draft({ label: 'Dismissed OS R1', status: 'DISMISSED', resolvedAt: '2031-07-01T00:00:00Z', resolvedBy: 'P' })]) });
  assert(r4.includes('Dismissed drafts (1)') && r4.includes('aria-expanded="false"') && !r4.includes('Dismissed OS R1'), 'RS4 dismissed drafts are collapsed and not listed');

  assert(html({ status: 'unsupported', data: null }).includes(esc(OS_POAM_COPY.browserOnly)), 'RS5 browser-only note');
  assert(/role="status"/.test(html({ status: 'loading', data: null })) && html({ status: 'loading', data: null }).includes(esc(OS_POAM_COPY.loading)), 'RS5 loading is a status');
  const err = html({ status: 'error', errorKind: 'failed', data: null });
  assert(err.includes('role="alert"') && err.includes('>Retry<'), 'RS5 a failed load is an alert with Retry');
  assert(html({ status: 'error', errorKind: 'no_program', data: null }).includes(esc(OS_POAM_COPY.noProgram)), 'RS5 no program');

  const xss = html({ data: response([draft({ weakness: '<b>x</b>' })]) });
  assert(xss.includes('&lt;b&gt;x&lt;/b&gt;') && !xss.includes('<b>x</b>'), 'RS6 the weakness text is rendered as text');

  const r7 = html({ data: response([], false) });
  assert(r7.includes(esc(OS_POAM_COPY.stageUnverified)) && r7.includes('disabled=""') && r7.includes('aria-describedby'), 'RS7 an unverified table shows the reason and a disabled Check button');
  assert(!html({ data: response([draft()], false), canEdit: false }).includes('disabled=""') && html({ data: response([], false), canEdit: false }).includes(esc(OS_POAM_COPY.stageUnverified)), 'RS7 a read-only role sees the reason and no button');
  assert(html({ controlIds: [] }).includes(esc(OS_POAM_COPY.stageNoControls).replace(/'/g, '&#x27;')), 'RS7 no mapped control shows the reason');
}

console.log('\n--- OS1-OS4 source pins ---');
{
  const ws = read('src/components/reports/PoamWorkspace.tsx');
  assert(ws.includes('<PoamOsLifecycleSection') && ws.includes('eolPoamControlIds(') && ws.includes('canEdit={canEdit}') && ws.includes('itemApi={vm.itemApi}') && ws.includes('onOpenPrograms={openPrograms}'), 'OS1 the workspace renders the section and keeps the existing props');
  assert(ws.includes('osExportCount ?? 0'), 'OS1 the CSV button counts the accepted items');
  const modal = read('src/components/reports/ArtifactExportModal.tsx');
  assert(modal.includes('useDeviceLifecycle({ enabled: isOpen && !isInventoryDoc })') && modal.includes('osLifecycle={deviceLifecycle}') && modal.includes('data-testid="ssp-user-devices-scope"'), 'OS2 the modal wires the hook');
  assert(modal.indexOf('data-testid="os-poam-notice"') > modal.indexOf('data-testid="control-poam-notice"') && modal.includes('data-testid="os-poam-notice"'), 'OS2 the os notice sits after the control notice');
  const compile = modal.slice(modal.indexOf('compileReportDocument('), modal.indexOf('frameworkControls,', modal.indexOf('compileReportDocument(')));
  assert(compile.includes('userDevices: userDevicesSummary') && compile.includes('osLifecyclePoam,'), 'OS2 the compile call passes the summary and the accepted items');
  const region = modal.slice(modal.indexOf('data-testid="export-readiness"'), modal.indexOf('{/* Modal Bottom Action Footer */}'));
  assert(region.length > 0 && !region.includes('deviceLifecycle.') && !region.includes('disabled=') && !region.includes('formData.'), 'OS2 the readiness region has no deviceLifecycle., disabled= or formData.');
  assert(modal.includes('...vmEntries, ...osPoamEntries]') &&modal.includes('osExportCount={osPoamEntries.length}'), 'OS2 the CSV adds the accepted items after the document entries');
  assert(!/console\./.test(modal), 'OS2 no console in the modal');

  const section = read('src/components/reports/PoamOsLifecycleSection.tsx');
  for (const needle of ['role="alertdialog"', 'z-[60]', 'max-h-[90vh]', '<DialogTitle', 'onClose={busy ? undefined : cancel}']) {
    assert(section.includes(needle), `OS3 the section contains ${needle}`);
  }
  for (const f of ['src/data/reports/osLifecyclePoamView.ts', 'src/components/reports/PoamOsLifecycleSection.tsx']) {
    assert(!/console\.|localStorage|sessionStorage|dangerouslySetInnerHTML|\balert\(/.test(read(f)), `OS4 ${f} has no console, storage, raw HTML or alert`);
  }
  const imports = read('src/data/reports/osLifecyclePoamView.ts').split('\n').filter((l) => /^import /.test(l));
  assert(imports.every((l) => !/from 'react'|\/(hooks|context|services)\//.test(l)), 'OS4 the view module imports nothing from react, hooks, context or services', imports);
  const hookUse = read('src/hooks/useDeviceLifecycle.ts');
  assert(hookUse.includes('acceptEolDraft(') && hookUse.includes('dismissEolDraft(') && hookUse.includes('stageEolDrafts('), 'OS4 the hook only calls the three draft methods');
}

console.log('\n================================================================');
console.log(`📊 TEST RESULTS: ${passed} / ${total} TESTS PASSED (${Math.round((passed / total) * 100)}%)`);
console.log('================================================================\n');
process.exit(passed === total ? 0 : 1);
