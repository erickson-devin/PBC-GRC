import fs from 'fs';
import path from 'path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  UNMANAGED_COUNT_MAX, UNMANAGED_NOTE_MAX, USER_DEVICES_COPY, pastEolNote, pastEolRowCount, rebaseUnmanagedForm, unmanagedButtonLabel, unmanagedFieldNames, unmanagedFormBody,
  unmanagedFormDirty, unmanagedFormErrors, unmanagedFormFrom, unmanagedNeedsRemoveConfirm, unmanagedPickerOptions, unmanagedSaveError, unmanagedSavedText,
  unmanagedUnsavedText, userDeviceCells, userDeviceHeaders, userDeviceRowKey, userDeviceRowNotes, userDeviceStatusView, userDeviceSummaryLines,
  userDevicesExportLine, userDevicesPanelState,
} from '../src/data/ssp/userDevicesPanelView';
import { OS_LIFECYCLE_TABLE } from '../src/data/lifecycle/osLifecycleTable';
import { UserDevicesView, type UserDevicesViewProps } from '../src/components/ssp/SspUserDevicesPanel';
import type { OsLifecycleRow, OsLifecycleTable, UnmanagedDeviceCount, UserDeviceRow, UserDeviceSummary } from '../src/types/osLifecycle';

/**
 * #245: the user-devices panel of the SSP builder: its wording and decisions as pure functions (status, cells, notes, summary lines, panel
 * state, export line, the unmanaged-count form, merge, fixed error texts), the panel rendered on the server (no browser) and source pins on
 * the wiring. Synthetic fixtures only: no real product, release, build number or date. Pure test: no server boots.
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

const row = (o: Partial<UserDeviceRow> = {}): UserDeviceRow => ({
  lifecycleId: 'c1', productId: 'test-client', label: 'Test Client OS R1', release: 'R1', edition: null, endOfLife: '2031-01-01', extendedSupportEnd: null,
  sourceName: 'Test source', verdict: 'supported', inventoryCount: 1, unmanagedCount: 0, scannerDiffers: 0, scannerOnly: 0, refinedByScanner: 0,
  unconfirmedCount: 0, assetIds: ['asset-secret-1'], ...o,
});
const summary = (rows: UserDeviceRow[], o: Partial<UserDeviceSummary> = {}): UserDeviceSummary => ({
  asOf: '2031-06-01', tableVersion: 'test-1', tableVerified: true, rows, unrecognisedCount: 0, nonUserDeviceCount: 0, observedStatus: 'loaded', ...o,
});
const entry = (o: Partial<UnmanagedDeviceCount> = {}): UnmanagedDeviceCount => ({ lifecycleId: 'c1', count: 3, note: 'a', updatedBy: 'u1', updatedAt: '2031-01-02T00:00:00Z', ...o });
const apiError = (status: number, reason?: string, field?: string) => Object.assign(new Error('x-secret'), { name: 'ApiError', status, reason, field });

const lcRow = (id: string, productId: string, release: string): OsLifecycleRow => ({
  id, productId, release, edition: null, datePolicy: 'DATE', endOfLife: '2031-01-01', extendedSupportEnd: null,
  match: { observedNames: [], versionPrefixes: [], recordedProfiles: [] },
  source: { name: 'Test source', url: 'https://example.invalid/t', retrievedOn: '2031-01-01', sha256: '0'.repeat(64) }, verified: true,
});
const fixtureTable: OsLifecycleTable = {
  meta: { version: 'test-1', verified: true, transcribedBy: 't', verifiedBy: 't', verifiedOn: '2031-01-01' },
  products: [
    { id: 'test-client', family: 'other', name: 'Test Client OS', deviceClass: 'client', vendorPublishesDates: true },
    { id: 'test-server', family: 'other', name: 'Test Server OS', deviceClass: 'server', vendorPublishesDates: true },
    { id: 'test-mobile', family: 'other', name: 'Test Mobile OS', deviceClass: 'mobile', vendorPublishesDates: true },
  ],
  rows: [lcRow('c1', 'test-client', 'R1'), lcRow('s1', 'test-server', 'R1'), lcRow('m1', 'test-mobile', 'R1')],
};

console.log('--- UD1-UD3 status ---');
{
  assert(same(userDeviceStatusView(row({ verdict: 'past_eol' }), true), { tone: 'rose', icon: 'past', text: 'Past end of life' }), 'UD1 past end of life is rose with the Ban icon and text');
  assert(same(userDeviceStatusView(row({ verdict: 'ends_today' }), true), { tone: 'amber', icon: 'today', text: 'Support ends today' }), 'UD1 ends today is amber');
  const ok = userDeviceStatusView(row({ verdict: 'supported' }), true);
  assert(ok.tone === 'emerald' && ok.icon === 'ok' && ok.text === 'Supported', 'UD1 supported is emerald', ok);
  for (const verified of [true, false]) {
    const v = userDeviceStatusView(row({ verdict: 'no_vendor_date', endOfLife: null }), verified);
    assert(v.tone === 'amber' && v.icon === 'review' && v.text === 'Vendor publishes no end-of-life date: review manually', `UD2 no vendor date is amber review (table verified ${verified})`, v);
  }
  const unk = userDeviceStatusView(row({ verdict: 'unknown' }), true);
  assert(unk.tone === 'amber' && unk.text === 'Not recognised: review manually', 'UD2 not recognised is amber', unk);
  assert(same(userDeviceStatusView(row({ verdict: 'supported' }), false), { tone: 'neutral', icon: 'unverified', text: 'Date not verified yet' }), 'UD3 an unverified table shows Date not verified yet, never a verdict');
  assert(userDeviceStatusView(row({ verdict: 'past_eol' }), false).text === 'Date not verified yet', 'UD3 an unverified table never says past end of life');
}

console.log('\n--- UD4-UD6 notes, cells, summary lines ---');
{
  const notes = userDeviceRowNotes(row({ scannerOnly: 2, scannerDiffers: 1, refinedByScanner: 1, unconfirmedCount: 1, extendedSupportEnd: '2032-02-02' }));
  assert(same(notes, [
    'Paid extended support until 2032-02-02 (does not count as supported).',
    '2 counted from scanner data only (no operating system recorded).',
    '1 where the scanner reports a different operating system (the recorded one is counted).',
    '1 with the release taken from the scanner.',
    '1 awaiting confirmation in the inventory.',
  ]), 'UD4 the five notes in order', notes);
  assert(userDeviceRowNotes(row({ lifecycleId: null })).includes('Release not known: record the release on the asset to check its end of life.'), 'UD4 a product-level row says the release is not known');
  assert(same(userDeviceRowNotes(row()), []), 'UD4 all-zero gives no notes');

  const product = row({ lifecycleId: null, productId: 'test-client' });
  const c0 = userDeviceCells(product, fixtureTable);
  assert(c0.release === 'Not known' && c0.edition === 'Not known' && c0.product === 'Test Client OS', 'UD5 a product-level row has no release or edition', c0);
  assert(userDeviceCells(row({ edition: null }), fixtureTable).edition === 'All editions', 'UD5 no edition means All editions');
  assert(userDeviceCells(row({ edition: 'Pro' }), fixtureTable).edition === 'Pro', 'UD5 an edition is shown');
  assert(userDeviceCells(row({ endOfLife: null, verdict: 'no_vendor_date' }), fixtureTable).endOfLife === 'None published', 'UD5 no end of life and no vendor date reads None published');
  assert(userDeviceCells(row({ endOfLife: null, verdict: 'unverified' }), fixtureTable).endOfLife === 'Not shown', 'UD5 an end of life that is not shown reads Not shown');
  assert(userDeviceCells(row({ productId: 'nope' }), fixtureTable).product === 'Test Client OS R1', 'UD5 an unknown product falls back to the row label');

  const s = summary([row({ inventoryCount: 3, unmanagedCount: 2 }), row({ lifecycleId: 'm1', inventoryCount: 1 })], { unrecognisedCount: 3, nonUserDeviceCount: 1 });
  const lines = userDeviceSummaryLines(s, false);
  assert(lines[0] === '4 user devices in the inventory, 2 unmanaged.', 'UD6 the first line counts inventory and unmanaged', lines[0]);
  assert(lines[1] === '3 devices have an operating system that is not recognised and are not counted above: review them in the asset inventory.', 'UD6 the unrecognised line', lines[1]);
  assert(lines[2] === '1 server is not counted (not a user device).', 'UD6 the server line', lines[2]);
  assert(lines[3] === 'As of 2031-06-01. Lifecycle table test-1, verified.', 'UD6 the as-of line', lines[3]);
  assert(userDeviceSummaryLines(s, true)[0] === '4 user devices in the inventory.', 'UD6 browser-only drops the unmanaged count');
  assert(userDeviceSummaryLines(summary([row()]), false).length === 2, 'UD6 zero counts drop the two middle lines');
  assert(userDeviceSummaryLines(summary([row()], { unrecognisedCount: 1 }), false)[1] === '1 device has an operating system that is not recognised and is not counted above: review it in the asset inventory.', 'UD6 the singular unrecognised line');
  assert(same(userDeviceHeaders(true), ['Operating system', 'Release', 'Edition', 'Devices in inventory', 'End of life', 'Status']) && userDeviceHeaders(false).includes('Unmanaged devices'), 'UD6 the unmanaged column is for server-backed organizations only');
  assert(pastEolRowCount(summary([row({ verdict: 'past_eol' })])) === 1 && pastEolRowCount(summary([row({ verdict: 'past_eol' })], { tableVerified: false })) === 0, 'UD6 past-end-of-life rows count only for a verified table');
  assert(userDeviceRowKey(row()) === 'c1' && userDeviceRowKey(row({ lifecycleId: null })) === 'product:test-client', 'UD6 row keys');
}

console.log('\n--- UD7-UD8 panel state and export line ---');
{
  const none = summary([]);
  const some = summary([row()]);
  assert(userDevicesPanelState({ status: 'loading', errorKind: null, browserLoad: 'ready', summary: null }) === 'loading', 'UD7 loading');
  assert(userDevicesPanelState({ status: 'error', errorKind: 'no_program', browserLoad: 'ready', summary: null }) === 'no_program', 'UD7 no program');
  assert(userDevicesPanelState({ status: 'error', errorKind: 'failed', browserLoad: 'ready', summary: null }) === 'error', 'UD7 failed');
  assert(userDevicesPanelState({ status: 'unsupported', errorKind: null, browserLoad: 'error', summary: null }) === 'browser_error', 'UD7 browser load error');
  assert(userDevicesPanelState({ status: 'unsupported', errorKind: null, browserLoad: 'loading', summary: null }) === 'loading', 'UD7 browser load pending');
  assert(userDevicesPanelState({ status: 'ready', errorKind: null, browserLoad: 'ready', summary: none }) === 'empty', 'UD7 ready with no rows is empty');
  assert(userDevicesPanelState({ status: 'ready', errorKind: null, browserLoad: 'ready', summary: some }) === 'populated', 'UD7 ready with rows is populated');
  assert(userDevicesPanelState({ status: 'ready', errorKind: null, browserLoad: 'ready', summary: null }) === 'loading', 'UD7 ready without a summary is still loading');

  const loadingLine = 'User devices (2.1.3): loading…';
  const errorLine = 'User devices (2.1.3): could not be loaded, so section 2.1.3 is left out.';
  assert(userDevicesExportLine({ status: 'loading', errorKind: null, browserLoad: 'ready', summary: null }) === loadingLine, 'UD8 loading line');
  assert(userDevicesExportLine({ status: 'unsupported', errorKind: null, browserLoad: 'loading', summary: null }) === loadingLine, 'UD8 browser loading line');
  assert(userDevicesExportLine({ status: 'error', errorKind: 'failed', browserLoad: 'ready', summary: null }) === errorLine, 'UD8 error line');
  assert(userDevicesExportLine({ status: 'error', errorKind: 'no_program', browserLoad: 'ready', summary: null }) === errorLine, 'UD8 no-program line');
  assert(userDevicesExportLine({ status: 'unsupported', errorKind: null, browserLoad: 'error', summary: null }) === errorLine, 'UD8 browser error line');
  const two = summary([row({ inventoryCount: 3, unmanagedCount: 2 }), row({ lifecycleId: 'm1', inventoryCount: 1 })], { tableVerified: false });
  const line = userDevicesExportLine({ status: 'ready', errorKind: null, browserLoad: 'ready', summary: two });
  assert(line === 'User devices (2.1.3): 4 in the inventory, 2 unmanaged, 2 operating systems; the lifecycle table is not verified, so no end-of-life status prints.', 'UD8 populated unverified server line', line);
  const b = userDevicesExportLine({ status: 'unsupported', errorKind: null, browserLoad: 'ready', summary: summary([row()]) });
  assert(b === 'User devices (2.1.3): 1 in the inventory, 1 operating system (recorded operating system only).', 'UD8 browser verified line', b);
}

console.log('\n--- UD9-UD11 the form ---');
{
  const form = (o: Partial<ReturnType<typeof unmanagedFormFrom>> = {}) => ({ ...unmanagedFormFrom('c1', null), count: '1', ...o });
  for (const bad of ['', '-1', '1.5', '100001', 'abc']) {
    assert(same(unmanagedFormErrors(form({ count: bad })), { count: USER_DEVICES_COPY.countError }), `UD9 count "${bad}" is refused`);
  }
  assert(same(unmanagedFormErrors(form({ count: '0' })), {}) && same(unmanagedFormErrors(form({ count: String(UNMANAGED_COUNT_MAX) })), {}), 'UD9 0 and the maximum are accepted');
  assert(same(unmanagedFormErrors(form({ note: 'x'.repeat(UNMANAGED_NOTE_MAX + 1) })), { note: USER_DEVICES_COPY.noteError }), 'UD9 a note over the limit is refused');
  assert(same(unmanagedFormErrors(form({ note: 'ab\u0007' })), { note: USER_DEVICES_COPY.noteError }), 'UD9 a control character in the note is refused');
  assert(same(unmanagedFormErrors(form({ note: 'a\n\tb' })), {}), 'UD9 line breaks and tabs are allowed in the note');
  assert(same(unmanagedFormErrors(form({ lifecycleId: '' })), { lifecycleId: USER_DEVICES_COPY.osError }), 'UD9 add mode needs an operating system');
  assert(same(unmanagedFormErrors(form({ count: 'abc', note: 'x'.repeat(UNMANAGED_NOTE_MAX + 1) })), { count: USER_DEVICES_COPY.countError, note: USER_DEVICES_COPY.noteError }), 'UD9 both fields can fail at once');

  const base = entry({ updatedAt: '2031-01-01T00:00:00Z' });
  assert(same(unmanagedFormBody({ lifecycleId: 'x', count: '3', note: 'n' }, base), { count: 3, note: 'n', expectedUpdatedAt: '2031-01-01T00:00:00Z' }), 'UD10 the body carries the stamp of the loaded entry');
  assert(unmanagedFormBody({ lifecycleId: 'x', count: '3', note: 'n' }, null).expectedUpdatedAt === null, 'UD10 no entry sends a null stamp');
  assert(unmanagedNeedsRemoveConfirm(base, { lifecycleId: 'c1', count: '0', note: '' }) && !unmanagedNeedsRemoveConfirm(null, { lifecycleId: 'c1', count: '0', note: '' }), 'UD10 only an existing count needs the remove confirmation');
  assert(!unmanagedFormDirty(base, unmanagedFormFrom('c1', base)) && unmanagedFormDirty(base, { ...unmanagedFormFrom('c1', base), count: '4' }), 'UD10 dirty compares with the loaded entry');

  const c1 = rebaseUnmanagedForm(entry({ count: 3, note: 'a' }), entry({ count: 5, note: 'a' }), { lifecycleId: 'c1', count: '4', note: 'a' });
  assert(same(c1.conflicts, ['count']) && c1.form.count === '4', 'UD11 a field changed by both is a conflict and keeps the typed value', c1);
  const c2 = rebaseUnmanagedForm(entry({ count: 3, note: 'a' }), entry({ count: 5, note: 'b' }), { lifecycleId: 'c1', count: '3', note: 'a' });
  assert(same(c2.form, { lifecycleId: 'c1', count: '5', note: 'b' }) && c2.conflicts.length === 0, 'UD11 untouched fields take the current values', c2);
  assert(unmanagedFieldNames(['count', 'note']) === 'unmanaged devices, note', 'UD11 conflict names');
}

console.log('\n--- UD12 fixed save errors ---');
{
  const k = (e: unknown) => unmanagedSaveError(e);
  assert(k(apiError(409, 'stale_write')).kind === 'stale' && k(apiError(409, 'stale_write')).text === USER_DEVICES_COPY.saveStale, 'UD12 409 stale_write is stale');
  const nf = k(apiError(404, 'lifecycle_not_found'));
  assert(nf.kind === 'not_found' && nf.text === USER_DEVICES_COPY.saveNotFound, 'UD12 404 lifecycle_not_found', nf);
  assert(same(k(apiError(400, 'invalid_unmanaged_count', 'note')), { kind: 'invalid', field: 'note', text: USER_DEVICES_COPY.noteError }), 'UD12 400 with the note field');
  assert(same(k(apiError(400, 'invalid_unmanaged_count', 'count')), { kind: 'invalid', field: 'count', text: USER_DEVICES_COPY.countError }), 'UD12 400 with the count field');
  assert(same(k(apiError(400, 'invalid_unmanaged_count')), { kind: 'invalid', field: null, text: USER_DEVICES_COPY.saveInvalid }), 'UD12 400 without a field');
  assert(same(k(apiError(400, 'invalid_unmanaged_count', 'expectedUpdatedAt')), { kind: 'invalid', field: null, text: USER_DEVICES_COPY.saveInvalid }), 'UD12 400 on the stamp is the generic text');
  const sv = k(apiError(400, 'not_a_user_device_row'));
  assert(sv.kind === 'not_found' && sv.text === USER_DEVICES_COPY.saveNotUserDevice && /server operating system/.test(sv.text ?? ''), 'UD12 400 not_a_user_device_row says it is a server operating system', sv);
  assert(k(apiError(409, 'program_archived')).kind === 'archived', 'UD12 archived');
  assert(k(apiError(409, 'program_required')).kind === 'no_program', 'UD12 no program');
  assert(k(apiError(403)).kind === 'forbidden', 'UD12 403 is forbidden');
  assert(same(k(apiError(401)), { kind: 'session', field: null, text: null }), 'UD12 401 is the session case');
  assert(k(apiError(0)).kind === 'network', 'UD12 0 is network');
  assert(k(apiError(500)).kind === 'failed' && k(new Error('x')).kind === 'failed', 'UD12 anything else fails with fixed text');
  const everything = [apiError(409, 'stale_write'), apiError(404), apiError(400, 'invalid_unmanaged_count', 'note'), apiError(403), apiError(0), apiError(500), new Error('x-secret')].map((e) => k(e).text ?? '').join('|');
  assert(!everything.includes('x-secret'), 'UD12 no text echoes the server message');
}

console.log('\n--- UD13-UD15 picker, unsaved text, saved text ---');
{
  const opts = unmanagedPickerOptions([row({ lifecycleId: 'c1' })], fixtureTable);
  assert(same(opts, [{ id: 'm1', label: 'Test Mobile OS R1' }]), 'UD13 the picker lists client and mobile rows without a row yet, never a server row', opts);
  assert(same(unmanagedPickerOptions([], { ...fixtureTable, rows: [] }), []), 'UD13 a table with no rows gives an empty picker');
  const shipped = unmanagedPickerOptions([]);
  assert(shipped.length > 0 && shipped.every((o) => /^Windows 1[01] /.test(o.label)) && new Set(shipped.map((o) => o.id)).size === shipped.length, 'UD13 the shipped table offers its Windows 10 and Windows 11 rows, each once', shipped.slice(0, 3));
  const rowOf = (id: string) => OS_LIFECYCLE_TABLE.rows.find((r) => r.id === id)!;
  const win10 = shipped.filter((o) => o.label.startsWith('Windows 10 '));
  const win10Releases = win10.map((o) => rowOf(o.id).release).filter((r, i, a) => i === 0 || r !== a[i - 1]);
  assert(same(win10Releases, OS_LIFECYCLE_TABLE.rows.filter((r) => r.productId === 'windows-10' && r.edition === 'Home and Pro').map((r) => r.release).reverse()), 'UD13b the picker lists the Windows 10 releases oldest to newest', win10Releases);
  assert(win10[0].label.endsWith('(Enterprise and Education)') && win10[1].label.endsWith('(Home and Pro)'), 'UD13b within a release the editions are in name order', win10.slice(0, 2));
  const win11 = shipped.filter((o) => o.label.startsWith('Windows 11 '));
  assert(win11.findIndex((o) => rowOf(o.id).release === '26H1') < win11.findIndex((o) => rowOf(o.id).release === '26H2'), 'UD13b Windows 11 26H1 comes before 26H2');
  assert(unmanagedPickerOptions([row({ lifecycleId: null })], fixtureTable).length === 2, 'UD13 a product-level row does not take a release off the list');

  const un = unmanagedUnsavedText(null, { lifecycleId: 'c1', count: '2', note: 'NOTE-MARK' });
  assert(un.length === 1 && un[0].text === 'NOTE-MARK' && !un[0].key.includes('NOTE-MARK') && !un[0].label.includes('NOTE-MARK'), 'UD14 the unsaved note is offered, its key and label never carry it', un);
  assert(same(unmanagedUnsavedText(entry({ note: 'same' }), { lifecycleId: 'c1', count: '2', note: 'same' }), []), 'UD14 an unchanged note is not offered');
  assert(same(unmanagedUnsavedText(null, { lifecycleId: 'c1', count: '2', note: '' }), []), 'UD14 an empty note is not offered');

  assert(unmanagedSavedText('Test Client OS R1', 0, true) === 'Removed the unmanaged-device count for Test Client OS R1.', 'UD15 removed text');
  assert(unmanagedSavedText('Test Client OS R1', 1, true) === 'Saved: 1 unmanaged device for Test Client OS R1.', 'UD15 saved singular');
  assert(unmanagedSavedText('Test Client OS R1', 2, true) === 'Saved: 2 unmanaged devices for Test Client OS R1.', 'UD15 saved plural');
  assert(unmanagedSavedText('Test Client OS R1', 2, false) === USER_DEVICES_COPY.nothingToSave, 'UD15 nothing to save');
  assert(unmanagedButtonLabel('edit', 'X') === 'Edit unmanaged devices for X' && unmanagedButtonLabel('add', 'X') === 'Add unmanaged devices for X' && unmanagedButtonLabel('view', 'X') === 'View unmanaged devices for X', 'UD15 button labels');
}

console.log('\n--- R1-R7 the panel rendered ---');
{
  const noop = () => undefined;
  const props = (o: Partial<UserDevicesViewProps> = {}): UserDevicesViewProps => ({
    state: 'populated', summary: summary([row({ verdict: 'past_eol', inventoryCount: 2 })]), unmanaged: [], browserOnly: false, writable: true, readOnlyReason: null,
    optionCount: 1, announcement: '', onRetry: noop, onOpenPoam: noop, onOpenRow: noop, onAdd: noop, ...o,
  });
  const html = (o: Partial<UserDevicesViewProps> = {}) => renderToStaticMarkup(React.createElement(UserDevicesView, props(o)));

  const r1 = html();
  assert(r1.includes('<caption class="sr-only">User devices by operating system</caption>') && r1.includes('scope="col"') && r1.includes('scope="row"'), 'R1 a captioned table with column and row headers');
  assert(/<svg[^>]*aria-hidden="true"[^>]*>(?:(?!<\/svg>)[^])*<\/svg><span>Past end of life<\/span>/.test(r1), 'R1 past end of life is carried by an icon and the text, not colour alone');
  assert(r1.includes('>Open the POA&amp;M page<'), 'R1 the pointer to the POA&M page');
  assert(r1.includes(esc(USER_DEVICES_COPY.pastEolPointer).replace(/"/g, '&quot;')) && !r1.includes(esc(USER_DEVICES_COPY.pastEolNotPermitted).replace(/'/g, '&#x27;')), 'R1 a permitted framework keeps the staging pointer');
  const rNo = html({ poamPermitted: false });
  assert(rNo.includes(esc(USER_DEVICES_COPY.pastEolNotPermitted).replace(/'/g, '&#x27;')) && !rNo.includes('Open the POA&amp;M page') && !rNo.includes(esc(USER_DEVICES_COPY.pastEolPointer).replace(/'/g, '&#x27;')) && !rNo.includes('draft POA&amp;M items'), 'R1 a framework that permits no POA&M says to upgrade or replace and has no POA&M page action');
  const rNoEmpty = html({ poamPermitted: false, summary: summary([row({ verdict: 'supported' })]) });
  assert(!rNoEmpty.includes(esc(USER_DEVICES_COPY.pastEolNotPermitted).replace(/'/g, '&#x27;')), 'R1 the sentence shows only when a row is past end of life');
  assert(pastEolNote(true).showOpenPoam && pastEolNote(true).text === USER_DEVICES_COPY.pastEolPointer && !pastEolNote(false).showOpenPoam && pastEolNote(false).text === USER_DEVICES_COPY.pastEolNotPermitted, 'R1 pastEolNote picks the text and the action');
  assert(r1.includes('aria-label="Add unmanaged devices for Test Client OS R1"') && r1.includes(esc(USER_DEVICES_COPY.add)), 'R1 an Add button with a full name, and the Add unmanaged devices button');
  assert(r1.includes('<h4') && r1.includes('tabindex="-1"') && r1.includes(esc(USER_DEVICES_COPY.heading)), 'R1 a focusable heading');
  assert(r1.includes('aria-live="polite"'), 'R1 a live region');

  const withEntry = html({ unmanaged: [entry()] });
  assert(withEntry.includes('aria-label="Edit unmanaged devices for Test Client OS R1"'), 'R1 a row with a count has Edit');

  const r2 = html({ summary: summary([row({ verdict: 'supported' })], { tableVerified: false }) });
  assert(r2.includes(esc(USER_DEVICES_COPY.tableUnverified)) && r2.includes('Date not verified yet') && !r2.includes('Past end of life') && !r2.includes('>Supported<'), 'R2 an unverified table shows the note and no verdict');
  assert(!html({ summary: summary([row({ verdict: 'past_eol' })], { tableVerified: false }) }).includes('Open the POA&amp;M page'), 'R2 no POA&M pointer while the table is unverified');

  const r3 = html({ browserOnly: true, writable: false, summary: summary([row({ verdict: 'past_eol' })], { observedStatus: 'not_loaded' }) });
  assert(r3.includes(esc(USER_DEVICES_COPY.browserOnly)), 'R3 the browser-only note');
  assert(!r3.includes('Unmanaged devices</th>') && !r3.includes('>Actions<') && !r3.includes('Add unmanaged devices') && !r3.includes('Open the POA&amp;M page'), 'R3 browser-only has no unmanaged column, actions, add button or POA&M pointer');
  assert(!html({ browserOnly: true }).includes('Add unmanaged devices'), 'R3 browser-only never offers an add even when writable is set');

  const r4 = html({ writable: false, readOnlyReason: 'role', unmanaged: [entry()] });
  assert(r4.includes(esc(USER_DEVICES_COPY.readOnly)) && r4.includes('aria-label="View unmanaged devices for Test Client OS R1"'), 'R4 a read-only role gets the note and View');
  assert(!r4.includes('>Edit<') && !r4.includes('Add unmanaged devices'), 'R4 a read-only role has no Edit and no Add');
  assert(!html({ writable: false, readOnlyReason: 'role' }).includes('aria-label="View unmanaged'), 'R4 a row without a count has no button for a read-only role');

  assert(html({ writable: false, readOnlyReason: 'archived' }).includes(esc(USER_DEVICES_COPY.archived)), 'R5 an archived program says so');

  assert(html({ state: 'empty', summary: summary([]) }).includes(esc(USER_DEVICES_COPY.empty)), 'R6 empty copy');
  assert(html({ state: 'empty', summary: summary([]), optionCount: 0 }).includes(esc(USER_DEVICES_COPY.noOptions)) && !html({ optionCount: 0 }).includes('>Add unmanaged devices<'), 'R6 an empty picker says so instead of showing the button');
  const loading = html({ state: 'loading', summary: null });
  assert(/role="status"[^>]*>(<svg[^>]*><\/svg>)?Loading the user devices…/.test(loading) || (loading.includes('role="status"') && loading.includes(USER_DEVICES_COPY.loading)), 'R6 loading is a status');
  const err = html({ state: 'error', summary: null });
  assert(err.includes('role="alert"') && err.includes('>Retry<') && err.includes(esc(USER_DEVICES_COPY.loadError)), 'R6 an error is an alert with Retry');
  assert(html({ state: 'browser_error', summary: null }).includes(esc(USER_DEVICES_COPY.browserLoadError)), 'R6 a browser inventory error');
  assert(html({ state: 'no_program', summary: null }).includes(esc(USER_DEVICES_COPY.noProgram)), 'R6 no program');

  assert(!html().includes('asset-secret-1') && !html({ unmanaged: [entry({ note: 'NOTE-MARK' })] }).includes('NOTE-MARK'), 'R7 asset ids and notes never reach the markup');
  assert(html({ announcement: 'Saved: 1 unmanaged device for X.' }).includes('Saved: 1 unmanaged device for X.'), 'R7 the announcement is rendered in the live region');
}

console.log('\n--- P1-P5 source pins ---');
{
  const hook = read('src/hooks/useDeviceLifecycle.ts');
  for (const needle of ['ApiClient.getDeviceLifecycle(', 'request !== latest.current', '[tenantId, programId, supported, enabled, scope]', 'buildUserDeviceSummary(', 'observed: null', 'shown.current === scope']) {
    assert(hook.includes(needle), `P1 the hook contains ${needle}`);
  }
  const dialog = read('src/components/ssp/UnmanagedDevicesDialog.tsx');
  for (const needle of ['z-50', 'max-h-[90vh]', '<DialogTitle', 'useUnsavedTextProvider(', 'type="number"', 'maxLength={UNMANAGED_NOTE_MAX}', 'onClose={saving ? undefined : requestClose}', 'role="group"']) {
    assert(dialog.includes(needle), `P2 the dialog contains ${needle}`);
  }
  assert(!dialog.includes('onBlur') && (dialog.match(/void doSave\(\)/g) ?? []).length === 2 && !/onChange=\{[^}]*doSave/.test(dialog), 'P2 nothing saves on change or blur: saving runs only from Save and the remove confirmation');
  const builder = read('src/components/ssp/SSPBuilder.tsx');
  assert(builder.includes('<SspUserDevicesPanel') && builder.includes("onOpenPoam={() => setActiveTab('poam')}"), 'P3 the SSP builder renders the panel');
  assert(!read('src/components/ssp/SspEnvironmentSection.tsx').includes('SspUserDevicesPanel'), 'P3 the environment section is untouched');
  assert((builder.match(/composeImplementationStatement\(/g) ?? []).length === 2, 'P3 composeImplementationStatement( is still used twice in the builder');
  const files = [
    'src/hooks/useDeviceLifecycle.ts', 'src/data/ssp/userDevicesPanelView.ts', 'src/components/ssp/SspUserDevicesPanel.tsx', 'src/components/ssp/UnmanagedDevicesDialog.tsx',
  ];
  for (const f of files) assert(!/console\.|localStorage|sessionStorage|dangerouslySetInnerHTML|\balert\(/.test(read(f)), `P4 ${f} has no console, storage, raw HTML or alert`);
  const view = read('src/data/ssp/userDevicesPanelView.ts');
  const imports = view.split('\n').filter((l) => /^import /.test(l));
  assert(!imports.some((l) => /from 'react'/.test(l)), 'P5 the view module imports no react');
  assert(imports.every((l) => !/\/(hooks|context)\//.test(l)) && imports.filter((l) => /\/services\//.test(l)).every((l) => l.startsWith('import type') && l.includes('unsavedText')), 'P5 the view module imports no hooks, context or services (except the unsavedText type)', imports);
}

console.log('\n================================================================');
console.log(`📊 TEST RESULTS: ${passed} / ${total} TESTS PASSED (${Math.round((passed / total) * 100)}%)`);
console.log('================================================================\n');
process.exit(passed === total ? 0 : 1);
