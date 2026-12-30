import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'fs';
import path from 'path';
import {
  DOCUMENT_EXPORT_LABEL,
  NO_SUBJECT_NAMES,
  PROGRAM_HISTORY_AREA_ORDER,
  PROGRAM_HISTORY_COPY,
  appendHistoryPage,
  historySubjectNames,
  programHistoryAreaFromValue,
  programHistoryAreaOptions,
  programHistoryEmptyText,
  programHistoryErrorText,
  programHistoryLoadedOlderText,
  programHistoryRowView,
  type ProgramHistoryRowView,
} from '../src/data/history/programHistoryView';
import { ProgramHistoryPanel } from '../src/components/audit/ProgramHistoryPanel';
import { controlPoamEventView } from '../src/data/reports/controlPoamForm';
import { cmmcDisplayId } from '../src/data/cmmcGuide/displayId';
import { pageHelpView } from '../src/data/pageHelp';
import { formatUtcDateTime, inUtcDayRange, utcDayRange } from '../src/utils/utcDates';
import { DOCUMENT_EXPORT_KINDS } from '../src/types/documentExport';
import type { ProgramHistoryArea, ProgramHistoryFact, ProgramHistoryRow } from '../src/types/programHistory';

/** The program history view (#373): row texts, labels, the panel markup and the source pins. No server. */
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
const count = (hay: string, needle: string) => hay.split(needle).length - 1;

const AT = '2026-11-20T14:05:00.000Z';
function mk(area: ProgramHistoryArea | string, kind: string, facts: Record<string, ProgramHistoryFact> = {}, extra: Partial<ProgramHistoryRow> = {}): ProgramHistoryRow {
  return { id: `${area}-${kind}`, area: area as ProgramHistoryArea, at: AT, kind, actor: 'Dana', subjectType: null, subjectId: null, facts, ...extra };
}
const view = (row: ProgramHistoryRow, names = NO_SUBJECT_NAMES) => programHistoryRowView(row, 'CMMC_L2', names);

console.log('\n--- Row texts ---');
const KINDS: ProgramHistoryRow[] = [
  mk('device_lifecycle', 'unmanaged_set', { oldCount: 2, newCount: 5, noteRecorded: true }, { subjectType: 'lifecycle_row', subjectId: 'win10' }),
  mk('device_lifecycle', 'unmanaged_cleared', { oldCount: 2 }),
  mk('device_lifecycle', 'draft_staged', { newCount: 3 }),
  mk('device_lifecycle', 'draft_accepted', { newCount: 1 }),
  mk('device_lifecycle', 'draft_dismissed', {}),
  mk('program_inventory', 'tools_changed', { addedCount: 2, removedCount: 1, forced: true, linksRemoved: 4, cuiLinksRemoved: 1 }),
  mk('program_inventory', 'controls_changed', { addedCount: 2, removedCount: 0, evidenceSourceChangedCount: 1 }, { subjectType: 'tool', subjectId: 't1' }),
  mk('program_inventory', 'data_inventory_changed', { categoryCount: 3, handlesFciChanged: true, categoriesAddedCount: 2, categoriesRemovedCount: 1, toolRowsChanged: true }),
  mk('program_inventory', 'vendor_document_linked', { docKind: 'CRM' }, { subjectType: 'vendor', subjectId: 'v1' }),
  mk('program_inventory', 'vendor_document_unlinked', {}, { subjectType: 'vendor', subjectId: 'v1' }),
  mk('program_inventory', 'document_membership_changed', { addedCount: 1, removedCount: 0 }),
  mk('program_inventory', 'document_controls_changed', { addedCount: 1, removedCount: 2, controlCount: 5 }, { subjectType: 'document', subjectId: 'd1' }),
  mk('program_inventory', 'document_attachment_linked', { primary: true }, { subjectType: 'document', subjectId: 'd1' }),
  mk('program_inventory', 'document_primary_changed', { primary: false }, { subjectType: 'document', subjectId: 'd1' }),
  mk('program_inventory', 'document_attachment_unlinked', { wasPrimary: true }, { subjectType: 'document', subjectId: 'd1' }),
  mk('program_inventory', 'document_expectation_changed', { addedCount: 1, removedCount: 1, documentCount: 2 }, { subjectType: 'expected_document', subjectId: 'e1' }),
  mk('program_inventory', 'assignment_changed', { targetKind: 'control', targetId: 'AC.L2-3.1.1', duty: 'OWNER', fromKind: null, toKind: 'USER', dueChanged: true }),
  mk('program_inventory', 'sprs_goal_changed', { oldGoal: null, newGoal: 88 }),
  mk('program_inventory', 'ssp_report_options_changed', { offBefore: 0, offAfter: 2 }),
  mk('program_inventory', 'evidence_hash_mismatch', {}, { subjectType: 'control', subjectId: 'AC.L2-3.1.1' }),
  mk('program_inventory', 'evidence_file_checked', { result: 'match' }, { subjectType: 'control', subjectId: 'AC.L2-3.1.1' }),
  mk('program_inventory', 'document_exported', { docKind: 'POAM', format: 'csv' }),
  mk('control_poam', 'entry_changed', { controlStatus: 'PARTIALLY_IMPLEMENTED', ownerChanged: true, milestonesChanged: true, milestoneCount: 2, milestonesCompleted: 1 }, { subjectType: 'control', subjectId: 'AC.L2-3.1.1' }),
  mk('vm_poam', 'item_changed', { source: 'human', oldStatus: 'OPEN', newStatus: 'IN_PROGRESS', ownerChanged: true }, { subjectType: 'poam_item', subjectId: 'i1' }),
  mk('register', 'created', {}, { subjectType: 'tool', subjectId: 't1' }),
  mk('register', 'updated', { changedFields: 'annualCostCents,name' }, { subjectType: 'tool', subjectId: 't1' }),
  mk('register', 'deleted', {}, { subjectType: 'vendor', subjectId: 'v1' }),
  mk('register', 'approved', { changedFields: 'status', reviewedConfirmed: true }, { subjectType: 'document', subjectId: 'd1' }),
  mk('register', 'status_changed', { status: 'RETIRED', withdrawnApproval: true }, { subjectType: 'document', subjectId: 'd1' }),
  mk('register', 'order_changed', { count: 4 }),
  mk('register', 'members_changed', { addedCount: 2, removedCount: 0 }, { subjectType: 'team', subjectId: 'm1' }),
];
const known = KINDS.map((r) => view(r));
assert(known.every((v) => v.what.length > 0 && !/undefined|null|NaN/.test(v.what)), 'V1 every kind of the table reads as plain text with no undefined, null or NaN', known.filter((v) => !v.what || /undefined|null|NaN/.test(v.what)).map((v) => v.what));
assert(known.every((v) => !v.unknownKind), 'V1b none of the known kinds falls to the generic line', known.filter((v) => v.unknownKind).map((v) => v.what));
const bare = KINDS.map((r) => view({ ...r, facts: {} }));
assert(bare.every((v) => v.what.length > 0 && !/undefined|null|NaN/.test(v.what)), 'V1c every kind with no facts at all still reads as plain text', bare.filter((v) => /undefined|null|NaN/.test(v.what)).map((v) => v.what));
const byKind = (area: string, kind: string) => view(KINDS.find((r) => r.area === area && r.kind === kind)!);
assert(byKind('device_lifecycle', 'unmanaged_set').what === 'Unmanaged devices recorded: 2 to 5. Note recorded.', 'V1d unmanaged_set text', byKind('device_lifecycle', 'unmanaged_set').what);
assert(byKind('program_inventory', 'tools_changed').what === 'Boundary tools: 2 added, 1 removed (4 control links and 1 data inventory links removed)', 'V1e tools_changed text', byKind('program_inventory', 'tools_changed').what);
assert(byKind('register', 'updated').what === 'Tool changed: annual cost cents, name', 'V1f a register update lists the changed field names in words', byKind('register', 'updated').what);
{
  // the server sets toolRowsChanged for an added or removed category too, so the text names tool roles only when no category changed
  const withCategory = view(mk('program_inventory', 'data_inventory_changed', { categoryCount: 1, categoriesAddedCount: 1, categoriesRemovedCount: 0, toolRowsChanged: true })).what;
  const rolesOnly = view(mk('program_inventory', 'data_inventory_changed', { categoryCount: 1, categoriesAddedCount: 0, categoriesRemovedCount: 0, toolRowsChanged: true })).what;
  assert(withCategory === 'Data inventory saved: 1 CUI category. +1 / -0 categories.' && rolesOnly === 'Data inventory saved: 1 CUI category. tool roles changed.', 'V1j an added category alone is not reported as a tool role change', [withCategory, rolesOnly]);
}
assert(byKind('register', 'status_changed').what === 'Document status set to Retired (approval withdrawn)', 'V1g status_changed text', byKind('register', 'status_changed').what);
assert(byKind('program_inventory', 'assignment_changed').what === 'Owner of control AC.L2-3.1.1: assigned to a user, due date changed', 'V1h assignment_changed text', byKind('program_inventory', 'assignment_changed').what);
assert(byKind('program_inventory', 'sprs_goal_changed').what === 'SPRS goal: None to 88', 'V1i sprs_goal_changed text', byKind('program_inventory', 'sprs_goal_changed').what);

const mismatch = byKind('program_inventory', 'evidence_hash_mismatch');
assert(mismatch.what === "Evidence upload: the server's SHA-256 differed from the browser's. The server's value is recorded." && mismatch.subject === cmmcDisplayId('AC.L2-3.1.1', 'CMMC_L2') && mismatch.subjectMono === true, 'V1k evidence_hash_mismatch text, with the control as its subject', mismatch);

const checkRow = KINDS.find((r) => r.kind === 'evidence_file_checked')!;
const checkTexts = ['match', 'mismatch', 'missing', 'no_hash', 'other'].map((result) => view({ ...checkRow, facts: { result } }).what);
assert(
  JSON.stringify(checkTexts) === JSON.stringify([
    'Evidence file check: the file matches its recorded SHA-256.',
    'Evidence file check: the file does not match its recorded SHA-256.',
    'Evidence file check: the file was not found on the server.',
    'Evidence file check: no SHA-256 is recorded, so nothing was compared.',
    'Evidence file check: the result was not recorded.',
  ]) && checkTexts.every((t) => !/verified/i.test(t)),
  'V1l evidence_file_checked text per result, an unknown result says it was not recorded',
  checkTexts
);

assert(byKind('program_inventory', 'document_exported').what === 'Document exported: Plan of Action & Milestones (csv)', 'V1m document_exported text', byKind('program_inventory', 'document_exported').what);
assert(DOCUMENT_EXPORT_KINDS.every((k) => Boolean(DOCUMENT_EXPORT_LABEL[k]) && view(mk('program_inventory', 'document_exported', { docKind: k, format: 'json' })).what === `Document exported: ${DOCUMENT_EXPORT_LABEL[k]} (json)`), 'V1n every export kind has a label');
const oddExports = [{ docKind: 'NOPE', format: 'csv' }, { docKind: 'toString', format: 'csv' }, { docKind: 'POAM', format: 'exe' }].map((facts) => view(mk('program_inventory', 'document_exported', facts)).what);
assert(oddExports.every((w) => w === 'Document exported'), 'V1o an unknown export kind or format reads as Document exported', oddExports);

const odd = [
  view(mk('nope', 'zzz', {})),
  view({ ...mk('nope', 'zzz'), facts: undefined as unknown as Record<string, ProgramHistoryFact> }),
  view(mk('program_inventory', 'future_thing', { count: 3 })),
  view(mk('control_poam', 'something_else', {})),
  view(mk('register', 'unknown', {})),
];
assert(odd.every((v) => v.unknownKind) && odd[0].what.startsWith('Other: change recorded') && odd[2].what === 'Program inventory: change recorded (future thing)', 'V2 an unknown area or kind reads as a generic line and never throws', odd.map((v) => v.what));

const poamFacts = { controlStatus: 'IMPLEMENTED', oldScheduledCompletion: '2026-12-01', newScheduledCompletion: '2027-01-15', ownerChanged: true, resourcesChanged: false, planChanged: true, milestonesChanged: true, milestoneCount: 0, milestonesCompleted: null };
const cp = view(mk('control_poam', 'entry_changed', poamFacts, { subjectType: 'control', subjectId: 'AC.L2-3.1.1' }));
assert(cp.what === controlPoamEventView({ id: 'x', controlId: 'AC.L2-3.1.1', actor: 'Dana', createdAt: AT, ...poamFacts } as Parameters<typeof controlPoamEventView>[0]).what, 'V3 a control POA&M row reads as the dialog history reads it', cp.what);
const vmSystem = view(mk('vm_poam', 'item_changed', { source: 'system', oldStatus: 'OPEN', newStatus: 'COMPLETED' }, { actor: 'system:vm-worker' }));
assert(vmSystem.who === 'Scanner integration' && vmSystem.what.startsWith('Completed automatically'), 'V4 a scanner-made vulnerability POA&M change names the scanner integration', vmSystem);
const vmOddStatus = view(mk('vm_poam', 'item_changed', { source: 'human', newStatus: 'bogus' }));
assert(!/undefined|bogus/.test(vmOddStatus.what), 'V4b an unrecognised POA&M status is left out of the sentence', vmOddStatus.what);
assert(view(mk('register', 'created')).when === '20 Nov 2026, 14:05 UTC' && view(mk('register', 'created')).whenIso === AT, 'V5 the time is shown in UTC', view(mk('register', 'created')).when);

console.log('\n--- Paging and errors ---');
const r1 = mk('register', 'created', {}, { id: 'r1' });
const r2 = mk('register', 'created', {}, { id: 'r2' });
const r3 = mk('register', 'created', {}, { id: 'r3' });
assert(appendHistoryPage([r1, r2], { events: [r2, r3] }).map((r) => r.id).join(',') === 'r1,r2,r3', 'V6 an older page leaves out ids already shown');
const err500 = programHistoryErrorText({ name: 'ApiError', status: 500, message: 'SECRET' });
assert(!err500.includes('SECRET') && err500 === PROGRAM_HISTORY_COPY.errorFailed, 'V8 an error shows fixed text, never the server message', err500);
assert(programHistoryErrorText({ status: 0 }) === PROGRAM_HISTORY_COPY.errorOffline && programHistoryErrorText({ status: 401 }) === PROGRAM_HISTORY_COPY.errorSession && programHistoryErrorText({ status: 404 }) === PROGRAM_HISTORY_COPY.errorNotFound && programHistoryErrorText(null) === PROGRAM_HISTORY_COPY.errorFailed, 'HV5 offline, session and not-found errors have their own text');
assert(
  programHistoryLoadedOlderText(1, true) === 'Loaded 1 older change.' && programHistoryLoadedOlderText(3, false) === 'Loaded 3 older changes. That is the oldest recorded change.' && programHistoryLoadedOlderText(0, true) === 'No older changes were found.',
  'HV1 the live-region text after Load older'
);
assert(
  programHistoryEmptyText(null) === 'No changes have been recorded for this program yet.' && programHistoryEmptyText('register') === 'No register changes have been recorded for this organization yet.' && programHistoryEmptyText('device_lifecycle') === 'No device lifecycle changes have been recorded for this program yet.',
  'HV2 the empty texts'
);
assert(programHistoryAreaFromValue('') === null && programHistoryAreaFromValue('register') === 'register' && programHistoryAreaFromValue('nope') === null, 'HV3 a select value maps to an area, or to all areas');
const opts = programHistoryAreaOptions();
assert(
  opts.length === 6 && opts[0].value === '' && opts[0].label === 'All areas' && opts.find((o) => o.value === 'register')?.label === 'Registers (organization-wide)' && opts.slice(1).map((o) => o.value).join(',') === PROGRAM_HISTORY_AREA_ORDER.join(','),
  'HV4 the area filter has all areas and the five areas in display order', opts
);

console.log('\n--- Subjects ---');
const names = historySubjectNames({
  tool: { status: 'ready', items: [{ id: 't1', name: 'Firewall' }, { id: 't2', name: '  ' }] },
  vendor: { status: 'loading', items: [] },
  document: { status: 'ready', items: [] },
  team: { status: 'error', items: [] },
});
const subjectOf = (type: ProgramHistoryRow['subjectType'], id: string | null) => view(mk('register', 'updated', {}, { subjectType: type, subjectId: id }), names).subject;
assert(
  subjectOf('tool', 't1') === 'Firewall' && subjectOf('tool', 't9') === 'A removed tool' && subjectOf('tool', 't2') === 'A removed tool' && subjectOf('vendor', 'v1') === 'A vendor' && subjectOf('document', 'd1') === 'A removed document' && subjectOf('team', 'm1') === 'A team' && subjectOf('tool', null) === 'A tool',
  'HV6 a subject is named from the register lists, "A removed ..." when a list is loaded without it, generic while a list is not ready'
);
assert(view(mk('register', 'updated', {}, { subjectType: 'tool', subjectId: 't1' })).subject === 'A tool', 'HV6b without names a tool reads as "A tool"');
const ctl = view(mk('control_poam', 'entry_changed', {}, { subjectType: 'control', subjectId: 'AC.L2-3.1.1' }));
assert(ctl.subject === cmmcDisplayId('AC.L2-3.1.1', 'CMMC_L2') && ctl.subjectMono === true, 'HV7 a control subject uses the guide id in monospace', ctl);
assert(view(mk('register', 'order_changed')).subject === 'Whole organization' && view(mk('device_lifecycle', 'draft_staged')).subject === 'Whole program', 'HV8 a row with no subject is the whole organization (register) or the whole program');
assert(view(mk('register', 'created')).scopeNote === 'Organization-wide' && view(mk('device_lifecycle', 'draft_staged')).scopeNote === null, 'HV9 register rows are marked organization-wide');
assert(!/Owner|Admin|Assessor|Viewer/.test(JSON.stringify(PROGRAM_HISTORY_COPY)), 'HV10 the screen text lists no roles');

console.log('\n--- Panel markup ---');
const base = {
  programName: 'Lab', archived: false, status: 'ready' as const, errorText: null as string | null, rows: [] as ProgramHistoryRowView[], area: null as ProgramHistoryArea | null,
  onAreaChange: () => undefined, hasOlder: true, loadingOlder: false, olderError: null as string | null, onLoadOlder: async () => null, onReload: () => undefined,
};
const three: ProgramHistoryRowView[] = [
  view(mk('device_lifecycle', 'unmanaged_set', { newCount: 2 }, { id: 'a', subjectType: 'lifecycle_row', subjectId: 'win10' })),
  view(mk('register', 'updated', { changedFields: 'name' }, { id: 'b', subjectType: 'tool', subjectId: 't1' })),
  view(mk('program_inventory', 'future_thing', {}, { id: 'c' })),
];
const html = (props: Partial<typeof base> & { headingLevel?: 'h1' | 'h2' }) => renderToStaticMarkup(React.createElement(ProgramHistoryPanel, { ...base, ...props }));

const m1 = html({ rows: three });
const headingId = /<h1 id="([^"]+)"/.exec(m1)?.[1];
assert(
  m1.includes('<caption class="sr-only">Program change history for Lab, newest first</caption>') && count(m1, 'scope="row"') === 3 && m1.includes('<time dateTime="2026-11-20T14:05:00.000Z">20 Nov 2026, 14:05 UTC</time>')
    && count(m1, 'Organization-wide') === 1 && m1.includes('Verify Chain does not check them') && m1.includes('role="status"') && m1.includes('aria-live="polite"')
    && Boolean(headingId) && m1.includes(`aria-labelledby="${headingId}"`) && m1.includes('role="region"') && count(m1, 'tabindex="-1"') === 3 && m1.includes('Load older changes'),
  'HR1 the table, caption, times, organization-wide mark, ledger notice, live region, heading link and Load older'
);
const m2 = html({ rows: three, hasOlder: false });
assert(m2.includes('That is the oldest recorded change.') && !m2.includes('Load older changes'), 'HR2 at the end the button is replaced by the oldest-change line');
const m3 = html({ rows: three, loadingOlder: true });
const loadBtn = m3.slice(m3.lastIndexOf('<button'), m3.indexOf('</button>', m3.lastIndexOf('<button')));
assert(loadBtn.includes('aria-disabled="true"') && loadBtn.includes('Loading…') && !loadBtn.includes(' disabled=""'), 'HR3 while loading the button is aria-disabled, not disabled, so focus stays on it', loadBtn);
const m4 = html({ status: 'loading' });
assert(m4.includes('Loading the program history') && m4.includes('<select') && !m4.includes('<table'), 'HR4 loading shows the filter and a loading line, no table');
const m5 = html({ status: 'error', errorText: 'X-ERR' });
assert(m5.includes('role="alert"') && m5.includes('X-ERR') && m5.includes('Try again') && !m5.includes('<table'), 'HR5 an error is announced with a retry');
const m6a = html({ rows: [], area: null });
const m6b = html({ rows: [], area: 'register' });
assert(
  m6a.includes(programHistoryEmptyText(null)) && m6a.includes('appear here') && m6b.includes(programHistoryEmptyText('register')) && !m6b.includes('appear here') && !m6a.includes('Load older changes') && !m6b.includes('Load older changes'),
  'HR6 an empty list says so, with help only for all areas, and no Load older'
);
const m7 = html({ status: 'no_program' });
assert(m7.includes('No program is open') && !m7.includes('<select') && !m7.includes('<table') && !m7.includes('Refresh'), 'HR7 with no program there is a note and no controls');
const m8 = html({ status: 'unsupported' });
assert(m8.includes('stored only in this browser') && !m8.includes('<select'), 'HR8 a browser-only organization gets a note and no filter');
assert(html({ archived: true }).includes('Archived program') && html({ archived: true }).includes('stays readable') && !html({}).includes('Archived program') && !html({}).includes('stays readable'), 'HR9 an archived program is marked');
const m10 = html({ rows: [{ ...three[0], who: '<img src=x>' }] });
assert(m10.includes('&lt;img src=x&gt;') && !m10.includes('<img src=x>'), 'HR10 text from a row is escaped');
const selId = /<select id="([^"]+)"/.exec(m1)?.[1];
assert(
  Boolean(selId) && m1.includes(`<label for="${selId}"`) && Boolean(/aria-describedby="([^"]+)"/.exec(m1)) && m1.includes(`<p id="${/aria-describedby="([^"]+)"/.exec(m1)?.[1]}"`) && count(m1, '<option') === 6,
  'HR11 the area select is labelled and described, with six options'
);
assert(html({ rows: three }).includes(`<td class="py-3 px-4 text-slate-400">${three[2].what}</td>`), 'HR12 an unknown kind is shown muted', three[2].what);
const m13 = html({ rows: three, headingLevel: 'h2' });
assert(m13.includes('<h2 id=') && !m13.includes('<h1'), 'HR13 the heading level can be h2');

console.log('\n--- Source pins ---');
const panelSrc = read('src/components/audit/ProgramHistoryPanel.tsx');
const sectionSrc = read('src/components/audit/ProgramHistorySection.tsx');
const hookSrc = read('src/hooks/useProgramHistory.ts');
const viewSrc = read('src/data/history/programHistoryView.ts');
const viewerSrc = read('src/components/audit/AuditTrailViewer.tsx');
assert(
  [panelSrc, sectionSrc, hookSrc, viewSrc].every((s) => !/localStorage|sessionStorage|console\.|dangerouslySetInnerHTML/.test(s)),
  'V7 the history files never use browser storage, console or raw HTML'
);
assert(viewerSrc.includes('ProgramHistorySection') && viewerSrc.includes('serverBacked') && hookSrc.includes('ApiClient.getProgramHistory('), 'V7b the viewer mounts the section for server-backed organizations and the hook calls the ApiClient');
assert(
  viewerSrc.includes('<ProgramHistorySection key={`${currentTenant.id}|${activeProgram?.id ?? \'\'}`} />') && viewerSrc.includes('aria-pressed={showHistory}') && viewerSrc.includes('hidden={showHistory}')
    && viewerSrc.includes("const showHistory = serverBacked && view === 'history';") && viewerSrc.includes('exportAuditPackageJson(currentTenant.id, currentTenant.name)') && !viewerSrc.includes('getProgramHistory'),
  'HS1 the viewer switches views, keeps the ledger mounted, remounts the section per program and keeps its export'
);
assert(!/programHistory|ProgramHistory/.test(read('src/data/audit/auditLogger.ts')), 'HS2 the server history never enters the browser ledger or its export');
assert(!panelSrc.includes('useTenant') && !panelSrc.includes('/hooks/'), 'HS4 the panel is presentational');
assert(
  ['useToolRegister()', 'useVendorRegister()', 'useDocumentRegister()', 'useTeams()', 'historySubjectNames('].every((s) => sectionSrc.includes(s)) && !sectionSrc.includes('ApiClient'),
  'HS5 the section names subjects through the register hooks, not its own requests'
);
assert(['ApiClient.getProgramHistory(', 'generation.current', 'olderBusy.current', "'program_required'"].every((s) => hookSrc.includes(s)), 'HS6 the hook guards stale pages and treats program_required as no program');
for (const f of ['CMMC_L1', 'CMMC_L2', 'NIST_800_53_REV5', 'NIST_800_171_R3']) {
  assert(Boolean(pageHelpView('audit', f)?.goodToKnow.some((l) => l.includes('not part of the hash chain'))), `HS7 the audit trail help mentions program history (${f})`);
}

// The ledger's "Timestamp (UTC)" cell shows UTC, not the machine's local time (#392)
assert(
  viewerSrc.includes('<time dateTime={entry.timestamp} title={entry.timestamp}>{formatUtcDateTime(entry.timestamp)}</time>') && !viewerSrc.includes('toLocaleString('),
  'AT1 the ledger timestamp cell renders formatUtcDateTime in a <time> element and never toLocaleString'
);
assert(formatUtcDateTime('2026-11-20T14:05:59.999Z') === '20 Nov 2026, 14:05 UTC', 'AT2 a Z instant reads as UTC day, month, year and HH:MM', formatUtcDateTime('2026-11-20T14:05:59.999Z'));
assert(formatUtcDateTime('2026-01-01T00:30:00.000+02:00') === '31 Dec 2025, 22:30 UTC', 'AT3 an offset instant is converted to UTC, across the year boundary', formatUtcDateTime('2026-01-01T00:30:00.000+02:00'));
assert(formatUtcDateTime('not-a-date') === 'not-a-date' && formatUtcDateTime('') === '', 'AT4 an unparsable value comes back unchanged');

// The From / To filter is whole UTC days, both ends included (#404); every instant has an explicit zone
const P = Date.parse;
const day20 = utcDayRange('2026-11-20', '2026-11-20');
const at = (iso: string, r = day20) => inUtcDayRange(iso, r);
assert(day20.fromMs === P('2026-11-20T00:00:00.000Z') && day20.toMs === P('2026-11-20T23:59:59.999Z'), 'AT5 one day runs from 00:00:00.000 to 23:59:59.999 UTC', day20);
assert(at('2026-11-20T00:00:00.000Z') && at('2026-11-20T23:59:59.999Z'), 'AT6 both ends of the day are included');
assert(!at('2026-11-19T23:59:59.999Z') && !at('2026-11-21T00:00:00.000Z'), 'AT6b the millisecond before and after the day are out');
assert(at('2026-11-20T16:30:00-07:00'), 'AT7 an offset instant is placed by its UTC day');
assert(!at('2026-11-20T23:30:00-07:00') && at('2026-11-20T23:30:00-07:00', utcDayRange('2026-11-21', '2026-11-21')), 'AT7b 23:30 at -07:00 is the next UTC day');
assert(at('2026-11-21T01:00:00+02:00'), 'AT7c 01:00 at +02:00 is still the previous UTC day');
const open = utcDayRange('', '');
assert(open.fromMs === null && open.toMs === null && at('2026-11-20T12:00:00Z', open) && at('not-a-date', open), 'AT8 no dates is no bounds and everything passes');
const fromOnly = utcDayRange('2026-11-20', '');
assert(fromOnly.toMs === null && at('2030-01-01T00:00:00Z', fromOnly) && !at('2026-11-19T23:59:59.999Z', fromOnly), 'AT9 a From alone has no upper bound');
const toOnly = utcDayRange('', '2026-11-20');
assert(toOnly.fromMs === null && at('1999-01-01T00:00:00Z', toOnly) && !at('2026-11-21T00:00:00.000Z', toOnly), 'AT9b a To alone has no lower bound');
for (const bad of ['2026-02-30', '2026-13-01', '26-11-20', '0099-01-01', '2026-11-20T00:00:00Z', 'x']) {
  const asFrom = utcDayRange(bad, '');
  const asTo = utcDayRange('', bad);
  assert(asFrom.fromMs === null && asFrom.toMs === null && asTo.fromMs === null && asTo.toMs === null, `AT10 "${bad}" is no bound, as From or as To`);
}
assert(inUtcDayRange('not-a-date', day20) === true, 'AT11 an unreadable entry time stays visible');
const backwards = utcDayRange('2026-11-21', '2026-11-20');
assert(!at('2026-11-20T12:00:00Z', backwards) && !at('2026-11-21T12:00:00Z', backwards), 'AT12 a From after the To is not swapped: nothing matches');
assert(
  !viewerSrc.includes('T23:59:59') && !viewerSrc.includes('new Date(startDate)')
    && ['utcDayRange(startDate, endDate)', 'inUtcDayRange(entry.timestamp, dateRange)', '<label htmlFor={fromId}>From (UTC):</label>', '<label htmlFor={toId}>To (UTC):</label>', 'aria-describedby={rangeHelpId}'].every((s) => viewerSrc.includes(s)),
  'AT13 the viewer filters by UTC days through the helpers and labels both date inputs'
);

console.log(`\n📊 TEST RESULTS: ${passed} / ${total}`);
if (passed !== total) process.exit(1);
