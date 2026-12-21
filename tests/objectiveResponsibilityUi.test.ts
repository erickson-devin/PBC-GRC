import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'fs';
import path from 'path';
import {
  RESPONSIBILITY_TEXT,
  providerDraftOf,
  providerOptions,
  providerAddedAnnouncement,
  providerPickerNote,
  responsibilityAnnouncement,
  responsibilityChip,
  responsibilitySaveArgs,
} from '../src/data/objectiveResponsibilityView';
import { INHERITANCE_TEXT, inheritanceEmptyText, inheritanceView, notApplicableText, withoutProviderHint } from '../src/data/dashboard/inheritanceView';
import type { InheritanceBreakdown, InheritanceCounts } from '../src/data/dashboard/inheritanceBreakdown';
import { ObjectiveResponsibilityControl } from '../src/components/matrix/ObjectiveResponsibilityControl';
import { InheritanceBreakdownSection } from '../src/components/dashboard/InheritanceBreakdownSection';

/**
 * #252: the responsibility label on an assessment objective and the dashboard's inheritance section. The two pure view helpers (every string), the
 * two components rendered without a browser, and the source rules (a label only: never a status; no storage, console or raw HTML).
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

const read = (...p: string[]) => fs.readFileSync(path.join(process.cwd(), ...p), 'utf8').replace(/\r\n/g, '\n');
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

console.log('\n--- OR1: responsibilityChip ---');
{
  const names = { v1: 'Acme Cloud' };
  assert(eq(responsibilityChip({}, names, 'ready'), { text: 'Own', tone: 'own' }), 'OR1 missing is Own');
  assert(eq(responsibilityChip({ responsibility: 'OWN' }, names, 'ready'), { text: 'Own', tone: 'own' }), 'OR1 Own');
  assert(eq(responsibilityChip({ responsibility: 'INHERITED', providerVendorId: 'v1' }, names, 'unsupported'), { text: 'Inherited', tone: 'provider' }), 'OR1 browser-only organization');
  assert(eq(responsibilityChip({ responsibility: 'SHARED', providerVendorId: null }, names, 'ready'), { text: 'Shared · no provider chosen', tone: 'hint' }), 'OR1 Shared, no provider');
  assert(eq(responsibilityChip({ responsibility: 'SHARED', providerVendorId: null }, names, 'loading'), { text: 'Shared · no provider chosen', tone: 'hint' }), 'OR1 Shared, no provider, loading');
  assert(eq(responsibilityChip({ responsibility: 'INHERITED', providerVendorId: 'v1' }, names, 'loading'), { text: 'Inherited · provider loading…', tone: 'provider' }), 'OR1 loading');
  assert(eq(responsibilityChip({ responsibility: 'INHERITED', providerVendorId: 'v1' }, {}, 'error'), { text: 'Inherited · provider name not loaded', tone: 'hint' }), 'OR1 error');
  assert(eq(responsibilityChip({ responsibility: 'INHERITED', providerVendorId: 'v1' }, names, 'ready'), { text: 'Inherited · Acme Cloud', tone: 'provider' }), 'OR1 named');
  assert(eq(responsibilityChip({ responsibility: 'INHERITED', providerVendorId: 'gone' }, names, 'ready'), { text: 'Inherited · provider removed from the vendor register', tone: 'hint' }), 'OR1 removed');
}

console.log('\n--- OR2: providerPickerNote ---');
{
  const T = RESPONSIBILITY_TEXT;
  assert(eq(providerPickerNote('unsupported', 0, ''), { text: T.browserOnly, alert: false, kind: 'browserOnly' }), 'OR2 unsupported');
  assert(eq(providerPickerNote('loading', 0, ''), { text: T.vendorsLoading, alert: false, kind: 'loading' }), 'OR2 loading');
  assert(eq(providerPickerNote('error', 0, ''), { text: T.vendorsError, alert: true, kind: 'error' }), 'OR2 error');
  assert(eq(providerPickerNote('ready', 0, ''), { text: T.noVendors, alert: false, kind: 'noVendors' }), 'OR2 no vendors');
  assert(eq(providerPickerNote('ready', 3, ''), { text: T.noProviderHint, alert: false, kind: 'noProvider' }), 'OR2 none chosen');
  assert(T.addProvider === 'Add a provider to the vendor register', 'OR2 the add-provider button text');
  assert(providerAddedAnnouncement('Acme Cloud') === 'Acme Cloud was added to the vendor register and chosen as the provider. Select Save to keep the label.', 'OR2 the announcement after adding a provider');
  assert(providerPickerNote('ready', 3, 'v1') === null, 'OR2 chosen: no note');
  assert(T.noVendors.includes('Tools & Services page'), 'OR2 the page name is the sidebar label', T.noVendors);
}

console.log('\n--- OR3: providerOptions and providerDraftOf ---');
{
  assert(eq(providerOptions([{ id: '2', name: 'beta' }, { id: '1', name: 'Alpha' }]), [{ value: '1', label: 'Alpha' }, { value: '2', label: 'beta' }]), 'OR3 sorted by name, case-insensitive');
  assert(providerDraftOf({ providerVendorId: 'gone' }, { v1: 'A' }) === '', 'OR3 a removed provider starts empty');
  assert(providerDraftOf({ providerVendorId: null }, { v1: 'A' }) === '' && providerDraftOf({}, { v1: 'A' }) === '', 'OR3 null starts empty');
  assert(providerDraftOf({ providerVendorId: 'v1' }, { v1: 'A' }) === 'v1', 'OR3 a known provider is kept');
}

console.log('\n--- OR4: responsibilitySaveArgs ---');
{
  assert(eq(responsibilitySaveArgs('OWN', 'v1'), ['OWN', null]), 'OR4 Own drops the provider');
  assert(eq(responsibilitySaveArgs('SHARED', ''), ['SHARED', null]), 'OR4 empty is no provider');
  assert(eq(responsibilitySaveArgs('INHERITED', 'v1'), ['INHERITED', 'v1']), 'OR4 Inherited keeps it');
}

console.log('\n--- OR5: responsibilityAnnouncement ---');
{
  assert(responsibilityAnnouncement('b', 'INHERITED', 'Acme Cloud') === 'Responsibility of objective [b] set to Inherited (Acme Cloud). Its status is unchanged.', 'OR5 with a provider');
  assert(responsibilityAnnouncement('b', 'OWN', null) === 'Responsibility of objective [b] set to Own. Its status is unchanged.', 'OR5 Own');
  assert(responsibilityAnnouncement('b', 'SHARED', null) === 'Responsibility of objective [b] set to Shared. Its status is unchanged.', 'OR5 Shared, no provider');
}

console.log('\n--- OR6: ObjectiveResponsibilityControl ---');
{
  const render = (p: Record<string, unknown>, o: Record<string, unknown> = {}) =>
    renderToStaticMarkup(
      React.createElement(ObjectiveResponsibilityControl, {
        objective: { id: 'X-1.1[b]', letter: 'b', status: 'NOT_STARTED', responsibility: 'OWN', providerVendorId: null, ...o },
        letterLabel: 'b',
        targetLabel: 'objective X[b]',
        providers: [{ id: 'v1', name: 'Acme Cloud' }],
        providerNames: { v1: 'Acme Cloud' },
        providerStatus: 'ready',
        canEdit: true,
        lockedReason: null,
        onSave: () => {},
        ...p,
      } as never)
    );
  const ro = render({ canEdit: false });
  assert(!ro.includes('Change') && ro.includes('Own'), 'OR6 read-only: the chip and no Change');
  const ed = render({});
  assert(ed.includes('aria-label="Change responsibility of objective X[b]"'), 'OR6 an editor sees Change', ed);
  assert(ed.includes('role="status"') && ed.includes('aria-live="polite"'), 'OR6 a polite live region');
  const na = render({}, { status: 'NOT_APPLICABLE' });
  assert(na.includes(RESPONSIBILITY_TEXT.notApplicable) && !na.includes('Change'), 'OR6 Not applicable: the reason and no Change');
  const locked = render({ lockedReason: RESPONSIBILITY_TEXT.archived });
  assert(locked.includes(RESPONSIBILITY_TEXT.archived) && !locked.includes('Change'), 'OR6 archived: the reason and no Change');
  const lockedRo = render({ canEdit: false, lockedReason: RESPONSIBILITY_TEXT.archived });
  assert(!lockedRo.includes(RESPONSIBILITY_TEXT.archived), 'OR6 read-only role is not told about the archive');
  assert(render({}, { responsibility: 'INHERITED', providerVendorId: 'v1' }).includes('Inherited · Acme Cloud'), 'OR6 the chip names the provider');
}

console.log('\n--- OR7: inheritanceView ---');
{
  const counts = (inherited: number, shared: number, own: number, notApplicable: number): InheritanceCounts => ({ inherited, shared, own, notApplicable, total: inherited + shared + own + notApplicable });
  const domains = { AC: { name: 'Access Control' }, PE: { name: 'Physical Protection' }, SC: { name: 'System Protection' } };
  const none: InheritanceBreakdown = { ...counts(0, 0, 0, 0), byDomain: {}, withoutProvider: 0 };
  assert(inheritanceView(none, domains).state === 'none', 'OR7 no applicable objectives: none');

  const allOwn: InheritanceBreakdown = { ...counts(0, 0, 12, 2), byDomain: { AC: counts(0, 0, 12, 2) }, withoutProvider: 0 };
  const e = inheritanceView(allOwn, domains);
  assert(e.state === 'empty' && e.applicable === 12, 'OR7 all own: empty');
  assert(e.emptyText === "When a service provider covers one, mark it Shared or Inherited on its control's Assessment Objectives tab.", 'OR7 the empty guidance', e.emptyText);
  assert(e.summary === 'All 12 applicable objectives are your own; none is recorded as inherited or shared with a service provider.', 'OR7 the empty summary', e.summary);
  assert(e.notApplicableText === '2 Not applicable objectives are not counted.', 'OR7 not applicable text in the empty state', e.notApplicableText);
  assert(!e.emptyText.includes('are your own'), 'OR7 the guidance does not repeat the summary');

  const mixed: InheritanceBreakdown = {
    ...counts(2, 3, 5, 1),
    byDomain: { AC: counts(1, 1, 2, 1), SC: counts(1, 2, 3, 0) },
    withoutProvider: 3,
  };
  const m = inheritanceView(mixed, domains);
  assert(m.state === 'populated' && m.applicable === 10, 'OR7 mixed: populated');
  assert(eq(m.counts, { INHERITED: 2, SHARED: 3, OWN: 5 }), 'OR7 counts');
  assert(m.rows.map((r) => r.code).join() === 'AC,PE,SC', 'OR7 rows in the registry order');
  for (const r of m.rows.filter((x) => x.applicable > 0)) assert(r.segments.reduce((n, s) => n + s.pct, 0) === 100, `OR7 ${r.code} segments sum to 100`);
  const pe = m.rows.find((r) => r.code === 'PE')!;
  assert(pe.applicable === 0 && pe.srText === 'Physical Protection: no objectives' && pe.segments.every((s) => s.pct === 0), 'OR7 a domain without objectives', pe);
  const ac = m.rows.find((r) => r.code === 'AC')!;
  assert(ac.srText === 'Access Control: 1 inherited, 1 shared, 2 own, 1 not applicable, of 5 objectives', 'OR7 the row screen-reader text names the domain, not the code', ac.srText);
  assert(!ac.srText.startsWith('AC:') && ac.text === 'AC: 1 inherited, 1 shared, 2 own, 1 not applicable, of 5' && ac.short === '1 inherited, 1 shared', 'OR7 text and short');
  assert(m.withoutProviderText === '3 shared or inherited objectives have no service provider chosen. The SSP names "an external service provider" for them.', 'OR7 without provider', m.withoutProviderText);
  assert(m.notApplicableText === null && m.summary.includes('1 Not applicable objective is not counted.'), 'OR7 populated: the summary carries the not-applicable count once', m.summary);

  assert(inheritanceEmptyText(1) === "When a service provider covers it, mark it Shared or Inherited on its control's Assessment Objectives tab.", 'OR7 empty text, one objective');
  assert(inheritanceEmptyText(12) === "When a service provider covers one, mark it Shared or Inherited on its control's Assessment Objectives tab.", 'OR7 empty text, many');
  assert(notApplicableText(0) === null && notApplicableText(1) === '1 Not applicable objective is not counted.' && notApplicableText(5) === '5 Not applicable objectives are not counted.', 'OR7 not applicable texts');
  assert(withoutProviderHint(0) === null, 'OR7 no hint for none');
  assert(withoutProviderHint(1) === '1 shared or inherited objective has no service provider chosen. The SSP names "an external service provider" for it.', 'OR7 hint, one');
  assert(withoutProviderHint(3) === m.withoutProviderText, 'OR7 hint, many');
}

console.log('\n--- OR8: InheritanceBreakdownSection ---');
{
  const counts = (inherited: number, shared: number, own: number, notApplicable: number): InheritanceCounts => ({ inherited, shared, own, notApplicable, total: inherited + shared + own + notApplicable });
  const domains = { AC: { name: 'Access Control' }, SC: { name: 'System Protection' } };
  const render = (view: ReturnType<typeof inheritanceView> | null) => renderToStaticMarkup(React.createElement(InheritanceBreakdownSection, { view }));
  const nul = render(null);
  assert(nul.includes('role="status"') && nul.includes('Counting objectives…'), 'OR8 loading');
  const emptyHtml = render(inheritanceView({ ...counts(0, 0, 4, 0), byDomain: { AC: counts(0, 0, 4, 0) }, withoutProvider: 0 }, domains));
  assert(emptyHtml.includes('are your own') && !emptyHtml.includes('<table'), 'OR8 empty: the summary and no table');
  assert((emptyHtml.match(/are your own/g) ?? []).length === 1, 'OR8 empty: said once');
  const populated = render(inheritanceView({ ...counts(1, 1, 2, 0), byDomain: { AC: counts(1, 1, 2, 0) }, withoutProvider: 1 }, domains));
  for (const needle of ['<table', '<caption', 'scope="row"', 'repeating-linear-gradient', 'Fully inherited', 'sr-only', 'Access Control: 1 inherited, 1 shared, 2 own, 0 not applicable, of 4 objectives']) assert(populated.includes(needle), `OR8 populated contains ${needle}`);
  assert(populated.includes('no service provider chosen'), 'OR8 populated: the provider hint');
  const noneHtml = render(inheritanceView({ ...counts(0, 0, 0, 0), byDomain: {}, withoutProvider: 0 }, domains));
  assert(noneHtml.includes(INHERITANCE_TEXT.noApplicable), 'OR8 none');
  for (const [n, h] of [['loading', nul], ['empty', emptyHtml], ['populated', populated], ['none', noneHtml]]) assert(h.includes(INHERITANCE_TEXT.copyNote), `OR8 ${n} carries the copy note`);
}

console.log('\n--- OR9: source rules ---');
{
  const checklist = read('src', 'components', 'matrix', 'ObjectiveChecklist.tsx');
  const at = checklist.indexOf('<ObjectiveResponsibilityControl');
  const block = at >= 0 ? checklist.slice(at, checklist.indexOf('/>', at)) : '';
  assert(at >= 0 && checklist.includes('updateObjectiveResponsibility(obj.id, r, p)'), 'OR9 the checklist mounts the control and saves through updateObjectiveResponsibility');
  assert(block.length > 0 && !block.includes('updateObjectiveStatus') && !block.includes('reportRolledStatus'), 'OR9 saving a label never touches a status');
  assert(checklist.includes('currentTenant.serverBacked &&') && checklist.includes('<ObjectiveOwner'), 'OR9 the owner control is intact');

  const control = read('src', 'components', 'matrix', 'ObjectiveResponsibilityControl.tsx');
  assert(!control.includes('onChange={(e) => onSave') && control.includes("e.key === 'Escape'") && control.includes('e.stopPropagation()'), 'OR9 never saves on change; Escape cancels only the editor');

  const modal = read('src', 'components', 'matrix', 'InspectDocumentModal.tsx');
  const guard = modal.indexOf('if (!activeId || !control) return null;');
  const hook = modal.indexOf('useVendorRegister()');
  assert(hook > 0 && hook < guard && modal.includes('activeFramework, { providerNames })'), 'OR9 the modal reads the vendors before its early return and passes the names to the SSP preview');

  const builder = read('src', 'components', 'ssp', 'SSPBuilder.tsx');
  assert((builder.match(/\{ providerNames \}\)/g) ?? []).length === 2 && (builder.match(/composeImplementationStatement\(/g) ?? []).length === 2 && builder.includes('docs.snapshot, providerNames, deviceLc.summary)'), 'OR9 the SSP builder passes the names to both statements and the export');

  const exportModal = read('src', 'components', 'reports', 'ArtifactExportModal.tsx');
  const cAt = exportModal.indexOf('compileReportDocument(');
  const cBlock = cAt >= 0 ? exportModal.slice(cAt, exportModal.indexOf('frameworkControls,', cAt)) : '';
  assert(exportModal.includes('useVendorRegister({ enabled: isOpen })') && cBlock.includes('providerNames,'), 'OR9 the export modal passes the names in the report metadata');

  const overview = read('src', 'components', 'dashboard', 'ComplianceOverview.tsx');
  assert(overview.includes('objectiveInheritanceBreakdown(') && overview.includes('objectivesReady ?'), 'OR9 the dashboard counts once the objectives are loaded');
  assert(read('src', 'components', 'audit', 'AuditTrailViewer.tsx').includes('value="OBJECTIVE_RESPONSIBILITY_UPDATED"'), 'OR9 the audit filter lists the action');

  // #334 4b: add a provider from the editor (the Add vendor form, lazy and stacked over the control dialog)
  const vendorDialog = read('src', 'components', 'inventory', 'VendorDialog.tsx');
  assert(control.includes('onAddProvider') && control.includes('providerRef') && control.includes('RESPONSIBILITY_TEXT.addProvider'), 'OR9 the editor offers to add a provider and moves focus to the provider select');
  assert(checklist.includes('onAddProvider={onAddProvider}'), 'OR9 the checklist passes the add-provider callback through');
  assert(modal.includes("lazyScreen(() => import('../inventory/VendorDialog')") && modal.includes('<LazyVendorDialog') && modal.includes('stacked'), 'OR9 the modal loads the Add vendor form on demand and stacks it');
  assert(modal.indexOf('const [addProvider') > 0 && modal.indexOf('const [addProvider') < guard, 'OR9 the add-provider state is above the early return');
  assert(vendorDialog.includes("stacked ? 'z-[60]' : 'z-50'"), 'OR9 the vendor dialog sits above the control dialog when stacked');

  // #334 4c: an archived program locks the objective statuses and the starter templates
  assert(checklist.includes('canEdit && !statusLocked ? (') && checklist.includes('{OBJECTIVE_STATUS_ARCHIVED}'), 'OR9 archived: status buttons are replaced and the banner shows');
  const clickAt = checklist.indexOf('const handleStatusClick');
  assert(clickAt > 0 && checklist.slice(clickAt, checklist.indexOf('const handleConfirmNotApplicable')).includes('statusLocked'), 'OR9 archived: handleStatusClick refuses');
  const naAt = checklist.indexOf('const handleConfirmNotApplicable');
  assert(naAt > 0 && checklist.slice(naAt, checklist.indexOf('const afterTemplate')).includes('statusLocked'), 'OR9 archived: the Not applicable submit refuses');
  const prefAt = checklist.indexOf('const handleApplyPrefilled');
  assert(prefAt > 0 && checklist.slice(prefAt, checklist.indexOf('const applyAll')).includes('statusLocked'), 'OR9 archived: handleApplyPrefilled refuses');
  assert(checklist.slice(checklist.indexOf('const handleBulkApplyAll'), checklist.indexOf('const handleNarrativeChange')).split('statusLocked').length === 3, 'OR9 archived: the bulk fill and its confirmation refuse');
  assert(checklist.includes('disabled={!canEdit || statusLocked}') && (checklist.match(/disabled=\{!canEdit \|\| statusLocked\}/g) ?? []).length === 3, 'OR9 archived: the bulk button and both per-objective template buttons are disabled');

  const files: [string, string][] = [
    ['objectiveResponsibilityView.ts', read('src', 'data', 'objectiveResponsibilityView.ts')],
    ['inheritanceView.ts', read('src', 'data', 'dashboard', 'inheritanceView.ts')],
    ['ObjectiveResponsibilityControl.tsx', control],
    ['InheritanceBreakdownSection.tsx', read('src', 'components', 'dashboard', 'InheritanceBreakdownSection.tsx')],
  ];
  for (const [n, s] of files) assert(!/\b(localStorage|sessionStorage|console\.|dangerouslySetInnerHTML)/.test(s), `OR9 ${n} has no storage, console or raw HTML`);
  for (const [n, s] of files.slice(0, 2)) assert(!/from 'react'|\/hooks\/|\/services\/|\/context\//.test(s), `OR9 ${n} imports nothing from react, hooks, services or context`);
}

console.log('\n================================================================');
console.log(`📊 TEST RESULTS: ${passed} / ${total} TESTS PASSED (${Math.round((passed / total) * 100)}%)`);
console.log('================================================================\n');
if (passed !== total) process.exit(1);
