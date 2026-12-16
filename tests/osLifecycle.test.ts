import fs from 'node:fs';
import path from 'node:path';
import type { EnclaveAsset } from '../src/types/telemetry';
import type { OsLifecycleRow, OsLifecycleTable, UserDeviceSummary } from '../src/types/osLifecycle';
import { OS_LIFECYCLE_TABLE } from '../src/data/lifecycle/osLifecycleTable';
import {
  buildUserDeviceSummary, checkLifecycleTable, compareOsEntries, eolDraftsPermitted, eolDraftWeakness, eolPoamControlIds, evaluateLifecycle, lifecycleRowLabel,
  matchObservedOs, matchRecordedOs, parseUnmanagedCountInput, planEolDrafts, usableRows, verdictLabel,
} from '../src/data/lifecycle/osLifecycle';
import { getFrameworkControls } from '../src/data/frameworks';

/**
 * #245: the operating system lifecycle table, the matcher, the verdicts and the user-device counts. Pure: does not boot the server.
 * The shipped table has no rows, so every behaviour is tested on an injected FIXTURE table whose products, strings and dates are
 * made up for the test and mean nothing in the real world.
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

// ---- the fixture
const SRC = { name: 'Fixture vendor page', url: 'https://example.invalid/lifecycle', retrievedOn: '2000-01-01', sha256: 'a'.repeat(64) };
const fixtureRow = (over: Partial<OsLifecycleRow> & Pick<OsLifecycleRow, 'id' | 'productId' | 'release'>): OsLifecycleRow => ({
  edition: null, datePolicy: 'DATE', endOfLife: '2030-01-01', extendedSupportEnd: null,
  match: { observedNames: [], versionPrefixes: [], recordedProfiles: [] }, source: SRC, verified: true, ...over,
});
const FIXTURE: OsLifecycleTable = {
  meta: { version: 'fixture-1', verified: true, transcribedBy: 'Fixture Transcriber', verifiedBy: 'Fixture Verifier', verifiedOn: '2000-01-02' },
  products: [
    { id: 'test-client', family: 'other', name: 'Test Client OS', deviceClass: 'client', vendorPublishesDates: true, recordedProfiles: ['tcprod'] },
    { id: 'test-server', family: 'other', name: 'Test Server OS', deviceClass: 'server', vendorPublishesDates: true },
    { id: 'test-mobile', family: 'other', name: 'Test Mobile OS', deviceClass: 'mobile', vendorPublishesDates: false },
  ],
  rows: [
    fixtureRow({ id: 'tc-1', productId: 'test-client', release: '1', endOfLife: '2026-06-30', match: { observedNames: ['FixtureOS Client'], versionPrefixes: ['1.0'], recordedProfiles: ['tc1'] } }),
    fixtureRow({ id: 'tc-2', productId: 'test-client', release: '2', edition: 'Pro', endOfLife: '2030-01-01', extendedSupportEnd: '2031-01-01', verified: false, match: { observedNames: ['FixtureOS Client'], versionPrefixes: ['2.0'], recordedProfiles: [] } }),
    fixtureRow({ id: 'ts-1', productId: 'test-server', release: '1', endOfLife: '2026-06-30', match: { observedNames: ['FixtureOS Server'], versionPrefixes: ['1.0'], recordedProfiles: ['ts1'] } }),
    fixtureRow({ id: 'tm-1', productId: 'test-mobile', release: '1', datePolicy: 'NO_VENDOR_DATE', endOfLife: null, match: { observedNames: ['FixtureMobile'], versionPrefixes: [], recordedProfiles: ['tm1'] } }),
  ],
};
const TODAY = '2026-07-01';
const withMeta = (over: Partial<OsLifecycleTable['meta']>): OsLifecycleTable => ({ ...FIXTURE, meta: { ...FIXTURE.meta, ...over } });
const withRows = (rows: OsLifecycleRow[]): OsLifecycleTable => ({ ...FIXTURE, rows });
const row = (id: string) => FIXTURE.rows.find((r) => r.id === id)!;

// ---- the shipped table and its checklist
assert(checkLifecycleTable(OS_LIFECYCLE_TABLE).length === 0, 'L1: the shipped table passes checkLifecycleTable', checkLifecycleTable(OS_LIFECYCLE_TABLE));
assert(OS_LIFECYCLE_TABLE.meta.verified === true && OS_LIFECYCLE_TABLE.meta.verifiedBy.trim() !== '' && /^\d{4}-\d{2}-\d{2}$/.test(OS_LIFECYCLE_TABLE.meta.verifiedOn) && usableRows().length === OS_LIFECYCLE_TABLE.rows.filter((r) => r.verified).length, 'L2: the shipped table is verified, names who verified it and when, and only its verified rows are usable');
// The owner checked the rows against Microsoft's pages on 2026-11-30: 39 as transcribed, and the Windows 11 26H2 Home and Pro row after it was corrected by a day.
// This assertion is the guard: a row added or changed later goes in with draft(...) and this list must then name it.
const draftIds = OS_LIFECYCLE_TABLE.rows.filter((r) => !r.verified).map((r) => r.id);
assert(OS_LIFECYCLE_TABLE.rows.length === 40 && draftIds.length === 0 && OS_LIFECYCLE_TABLE.meta.transcribedBy !== '', 'L2a: all 40 shipped rows are verified; no draft row is left', draftIds);
const odd = OS_LIFECYCLE_TABLE.rows.find((r) => r.id === 'win11-26h2-home-pro')!;
assert(odd.endOfLife === '2028-10-10' && /release-health\/windows11-release-information$/.test(odd.source.url), 'L2a2: the corrected row takes its date from the release information page', odd.endOfLife);
// every end-of-life date falls on a Tuesday, the vendor's monthly update day: this is the check that caught the row above
const notTuesday = OS_LIFECYCLE_TABLE.rows.filter((r) => r.endOfLife !== null && new Date(`${r.endOfLife}T12:00:00Z`).getUTCDay() !== 2).map((r) => `${r.id} ${r.endOfLife}`);
assert(notTuesday.length === 0, 'L2a3: every Windows end-of-life date in the table is a Tuesday', notTuesday);
assert(OS_LIFECYCLE_TABLE.rows.every((r) => /^https:\/\/learn\.microsoft\.com\//.test(r.source.url) && /^\d{4}-\d{2}-\d{2}$/.test(r.source.retrievedOn) && /^[0-9a-f]{64}$/.test(r.source.sha256)), 'L2c: every draft row names the vendor page it was read from, the day it was fetched and the hash of the page');
assert(new Set(OS_LIFECYCLE_TABLE.rows.map((r) => r.productId)).size === 2 && OS_LIFECYCLE_TABLE.rows.every((r) => r.productId === 'windows-10' || r.productId === 'windows-11'), 'L2d: the draft rows cover Windows 10 and Windows 11 only');
// the scanner strings the fixtures use resolve to a row; the verdict stays "unverified" until a person has checked the dates
const wazuh = matchObservedOs({ name: 'Microsoft Windows 11 Pro', version: '10.0.22631' });
const sentinel = matchObservedOs({ name: 'Windows 11 Pro', version: '22631' });
const action1 = matchObservedOs({ name: 'Windows 11 Pro 23H2', version: '' });
assert(wazuh.kind === 'row' && sentinel.kind === 'row' && wazuh.rowId === sentinel.rowId && wazuh.rowId === 'win11-23h2-home-pro', 'L2e: the Wazuh and SentinelOne forms of Windows 11 Pro build 22631 resolve to the same draft row', [wazuh, sentinel]);
assert(action1.kind === 'product' && action1.productId === 'windows-11' && action1.candidateRowIds.join() === 'win11-23h2-home-pro', 'L2f: a name that carries the release but comes with no version is matched conservatively: the product, with that release as the only candidate', action1);
assert(matchObservedOs({ name: 'Microsoft Windows 11 Enterprise', version: '10.0.22631.4037' }).kind === 'row' && (matchObservedOs({ name: 'Microsoft Windows 11 Enterprise', version: '10.0.22631.4037' }) as { rowId: string }).rowId === 'win11-23h2-ent-edu', 'L2g: the edition group decides the row, and a longer build string still matches its build');
const row23h2 = OS_LIFECYCLE_TABLE.rows.find((r) => r.id === 'win11-23h2-home-pro')!;
const dayAfter = new Date(new Date(`${row23h2.endOfLife}T12:00:00Z`).getTime() + 86400000).toISOString().slice(0, 10);
assert(evaluateLifecycle(wazuh, row23h2.endOfLife!) === 'ends_today' && evaluateLifecycle(wazuh, dayAfter) === 'past_eol' && evaluateLifecycle(wazuh, '2000-01-01') === 'supported', 'L2h: a verified row gives a verdict from its own date: supported before it, ends today on it, past end of life the day after');
assert(evaluateLifecycle({ kind: 'row', rowId: 'win11-26h2-home-pro' }, '2028-10-10') === 'ends_today' && evaluateLifecycle({ kind: 'row', rowId: 'win11-26h2-home-pro' }, '2028-10-11') === 'past_eol' && matchRecordedOs('win11').kind === 'product', 'L2h2: the corrected 26H2 Home and Pro row is in use with its confirmed date, and the recorded profile win11 names the product only');
// a row put back to draft drops out of use on its own, and the rest of the table stays in use
const oneDraft: OsLifecycleTable = { ...OS_LIFECYCLE_TABLE, rows: OS_LIFECYCLE_TABLE.rows.map((r) => (r.id === 'win11-26h2-home-pro' ? { ...r, verified: false } : r)) };
assert(evaluateLifecycle({ kind: 'row', rowId: 'win11-26h2-home-pro' }, '2099-01-01', oneDraft) === 'unverified' && evaluateLifecycle({ kind: 'row', rowId: 'win11-25h2-home-pro' }, '2099-01-01', oneDraft) === 'past_eol', 'L2h3: a single draft row gives no verdict while verified rows still do');
assert(matchObservedOs({ name: 'Microsoft Windows Server 2019', version: '10.0.17763' }).kind !== 'row', 'L2i: Windows Server 2019 shares build 17763 with a Windows 10 release and is not matched to it');
assert(OS_LIFECYCLE_TABLE.products.filter((p) => ['macos', 'ios', 'ipados', 'android'].includes(p.id)).length === 4 && OS_LIFECYCLE_TABLE.products.filter((p) => ['macos', 'ios', 'ipados', 'android'].includes(p.id)).every((p) => !p.vendorPublishesDates), 'L2b: macOS, iOS, iPadOS and Android are products whose vendor publishes no end-of-life date');

/** The problems between a checklist document and a table: every row listed with the same id, dates and address, every verified row ticked. */
function checklistProblems(table: OsLifecycleTable, doc: string): string[] {
  const lines = doc.replace(/\r\n/g, '\n').split('\n').filter((l) => /^\| /.test(l) && !/^\| Row id /.test(l) && !/^\| ---/.test(l));
  const listed = new Map(lines.map((l) => {
    const cells = l.replace(/^\| /, '').replace(/ \|\s*$/, '').split(' | ').map((c) => c.trim());
    return [cells[0], cells] as const;
  }));
  const problems: string[] = [];
  const dash = (s: string | null) => s ?? '-';
  if (listed.size !== table.rows.length) problems.push(`the checklist has ${listed.size} rows, the table ${table.rows.length}`);
  for (const r of table.rows) {
    const c = listed.get(r.id);
    if (!c) { problems.push(`${r.id}: not in the checklist`); continue; }
    if (c[3] !== dash(r.edition) || c[2] !== r.release) problems.push(`${r.id}: release or edition differs`);
    if (c[4] !== dash(r.endOfLife) || c[5] !== dash(r.extendedSupportEnd)) problems.push(`${r.id}: dates differ`);
    if (c[7] !== r.source.url) problems.push(`${r.id}: url differs`);
    if (r.verified && !/^\[[xX]\]$/.test(c[8] ?? '')) problems.push(`${r.id}: verified but not ticked`);
  }
  return problems;
}
const doc = fs.readFileSync(path.join(process.cwd(), 'docs', 'OS_LIFECYCLE_VERIFICATION.md'), 'utf8');
assert(checklistProblems(OS_LIFECYCLE_TABLE, doc).length === 0, 'L3: the checklist has one row per table row with the same id, dates and address, and every verified row is ticked', checklistProblems(OS_LIFECYCLE_TABLE, doc));
assert(/^\*\*Status: not verified\./m.test(doc.replace(/\r\n/g, '\n')) === !OS_LIFECYCLE_TABLE.meta.verified, 'L3a: the checklist status line agrees with meta.verified');
const fixtureDoc = [
  '| Row id | Product | Release | Edition | End of life | Extended support ends | Source | URL | Checked |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ...FIXTURE.rows.map((r) => `| ${r.id} | p | ${r.release} | ${r.edition ?? '-'} | ${r.endOfLife ?? '-'} | ${r.extendedSupportEnd ?? '-'} | ${r.source.name} | ${r.source.url} | ${r.verified ? '[x]' : '[ ]'} |`),
].join('\r\n');
assert(checklistProblems(FIXTURE, fixtureDoc).length === 0, 'L3b: the checklist comparison accepts a matching document', checklistProblems(FIXTURE, fixtureDoc));
assert(checklistProblems(FIXTURE, fixtureDoc.replace('2026-06-30', '2026-06-29')).length === 1 && checklistProblems(FIXTURE, fixtureDoc.replace(/\| \[x\] \|/, '| [ ] |')).length === 1 && checklistProblems(FIXTURE, fixtureDoc.replace('\r\n| tm-1', '\r\n| tm-x')).length === 1, 'L3c: the checklist comparison catches a changed date, an unticked verified row and a missing row');

// ---- table checks
assert(checkLifecycleTable(FIXTURE).length === 0, 'T1: the fixture table is consistent', checkLifecycleTable(FIXTURE));
assert(checkLifecycleTable(withRows([...FIXTURE.rows, fixtureRow({ id: 'tm-2', productId: 'test-mobile', release: '2' })])).length === 1, 'T2: a dated row on a product whose vendor publishes no date is one problem');
assert(checkLifecycleTable(withRows([fixtureRow({ id: 'x-1', productId: 'test-client', release: '9', source: { ...SRC, sha256: '' } })])).length === 1, 'T3: a verified row with an empty sha256 is one problem');
assert(checkLifecycleTable(withRows([...FIXTURE.rows, fixtureRow({ id: 'ts-2', productId: 'test-server', release: '2', match: { observedNames: ['  fixtureos   CLIENT '], versionPrefixes: [], recordedProfiles: [] } })])).length === 1, 'T4: two products sharing an observed name is one problem');
assert(checkLifecycleTable(withMeta({ verifiedBy: '' })).length === 1, 'T5: a verified table without verifiedBy is one problem');
assert(checkLifecycleTable(withMeta({ verifiedOn: '' })).length === 1, 'T5a: a verified table without a verification date is one problem');
assert(checkLifecycleTable(withRows([fixtureRow({ id: 'tc-1', productId: 'test-client', release: '1' }), fixtureRow({ id: 'tc-1', productId: 'test-client', release: '2' })])).length === 1, 'T6: a row id used twice is one problem');
assert(checkLifecycleTable(withRows([fixtureRow({ id: 'tc-9', productId: 'nope', release: '1' })])).length === 1, 'T7: a row of an unknown product is one problem');
assert(checkLifecycleTable(withRows([fixtureRow({ id: 'Bad Id', productId: 'test-client', release: '1' })])).length === 1, 'T8: a row id outside the id pattern is one problem');
assert(checkLifecycleTable(withRows([fixtureRow({ id: 'tc-9', productId: 'test-client', release: '1', endOfLife: '2026-13-40' })])).length === 1, 'T9: an end of life that is not a calendar date is one problem');
assert(checkLifecycleTable(withRows([fixtureRow({ id: 'tc-9', productId: 'test-client', release: '1', endOfLife: '2030-01-01', extendedSupportEnd: '2029-01-01' })])).length === 1, 'T10: extended support that ends before the end of life is one problem');
assert(checkLifecycleTable(withRows([fixtureRow({ id: 'tc-9', productId: 'test-client', release: '1', datePolicy: 'NO_VENDOR_DATE' })])).length === 1, 'T11: NO_VENDOR_DATE with an end of life is one problem');
assert(checkLifecycleTable(withRows([fixtureRow({ id: 'tc-9', productId: 'test-client', release: '1', source: { ...SRC, url: 'http://example.invalid/x' } })])).length === 1, 'T12: a verified row without an https address is one problem');
assert(checkLifecycleTable({ ...FIXTURE, products: [...FIXTURE.products, { ...FIXTURE.products[0] }] }).length === 1, 'T13: a product id used twice is one problem');

// ---- usable rows
assert(usableRows(FIXTURE).map((r) => r.id).join() === 'tc-1,ts-1,tm-1', 'U1: only verified rows of a verified table are usable', usableRows(FIXTURE).map((r) => r.id));
assert(usableRows(withMeta({ verified: false })).length === 0, 'U2: no row is usable in an unverified table');

// ---- the recorded and observed matchers
const a1 = matchObservedOs({ name: 'FixtureOS Client', version: '1.0.4 LTS' }, FIXTURE);
const a2 = matchObservedOs({ name: 'FixtureOS Client', version: '1.0' }, FIXTURE);
assert(a1.kind === 'row' && a1.rowId === 'tc-1' && JSON.stringify(a1) === JSON.stringify(a2), 'M1: the same row for version 1.0.4 LTS and 1.0');
assert(JSON.stringify(matchObservedOs({ name: '  fixtureos   client ', version: '1.0' }, FIXTURE)) === JSON.stringify(a2), 'M2: names compare case-insensitively after whitespace collapse');
const p1 = matchObservedOs({ name: 'FixtureOS Client', version: '3.0' }, FIXTURE);
assert(p1.kind === 'product' && p1.productId === 'test-client' && p1.candidateRowIds.join() === 'tc-1,tc-2', 'M3: a known name with a version that fits no prefix is the product with its candidate rows', p1);
assert(matchObservedOs({ name: 'FixtureOS Client', version: '1.00' }, FIXTURE).kind === 'product', 'M3a: a prefix must end at a boundary: 1.0 does not match 1.00');
assert(matchObservedOs({ name: 'FixtureOS Client', version: '' }, FIXTURE).kind === 'product', 'M3b: a blank version leaves only the product');
const ambiguousTable = withRows([...FIXTURE.rows, fixtureRow({ id: 'ts-2', productId: 'test-server', release: '2', match: { observedNames: ['FixtureOS Client'], versionPrefixes: ['1.0'], recordedProfiles: [] } })]);
const amb = matchObservedOs({ name: 'FixtureOS Client', version: '1.0' }, ambiguousTable);
assert(amb.kind === 'unrecognised' && amb.reason === 'ambiguous', 'M4: a name that belongs to two products is ambiguous', amb);
const nm = matchObservedOs({ name: 'Something Else', version: '1.0' }, FIXTURE);
assert(nm.kind === 'unrecognised' && nm.reason === 'no_match', 'M5: an unknown name is no_match', nm);
const bl = matchObservedOs({ name: '  ', version: '1.0' }, FIXTURE);
assert(bl.kind === 'unrecognised' && bl.reason === 'blank', 'M5a: a blank name is blank', bl);
const tie = withRows([...FIXTURE.rows, fixtureRow({ id: 'tc-3', productId: 'test-client', release: '1', edition: 'Home', match: { observedNames: ['FixtureOS Client'], versionPrefixes: ['1.0'], recordedProfiles: [] } })]);
const tieM = matchObservedOs({ name: 'FixtureOS Client', version: '1.0' }, tie);
assert(tieM.kind === 'product' && tieM.candidateRowIds.join() === 'tc-1,tc-3', 'M5b: two rows that fit equally well leave the product with both as candidates', tieM);
const unv = matchObservedOs({ name: 'FixtureOS Client', version: '2.0.1' }, FIXTURE);
assert(unv.kind === 'row' && unv.rowId === 'tc-2', 'M5c: an unverified row still identifies the OS');
const rc = matchRecordedOs('custom', FIXTURE);
assert(rc.kind === 'unrecognised' && rc.reason === 'custom', 'M6: custom is unrecognised/custom', rc);
const rb = matchRecordedOs('', FIXTURE);
assert(rb.kind === 'unrecognised' && rb.reason === 'blank', 'M7: a blank profile is unrecognised/blank', rb);
const rr = matchRecordedOs('TC1', FIXTURE);
assert(rr.kind === 'row' && rr.rowId === 'tc-1', 'M8: a profile key listed in recordedProfiles gives the row (any case)', rr);
const rp = matchRecordedOs('tcprod', FIXTURE);
assert(rp.kind === 'product' && rp.productId === 'test-client' && rp.candidateRowIds.join() === 'tc-1,tc-2', 'M9: a profile that names only the product gives the product', rp);
const rn = matchRecordedOs('Some Free Text OS', FIXTURE);
assert(rn.kind === 'unrecognised' && rn.reason === 'no_match', 'M10: free text that is no profile key is no_match', rn);
const rAmb = matchRecordedOs('tc1', withRows([...FIXTURE.rows, fixtureRow({ id: 'ts-2', productId: 'test-server', release: '2', match: { observedNames: [], versionPrefixes: [], recordedProfiles: ['tc1'] } })]));
assert(rAmb.kind === 'unrecognised' && rAmb.reason === 'ambiguous', 'M11: a profile key shared by two products is ambiguous', rAmb);
assert(matchRecordedOs('tc1', OS_LIFECYCLE_TABLE).kind === 'unrecognised' && matchObservedOs({ name: 'FixtureOS Client', version: '1' }).kind === 'unrecognised', 'M12: with the shipped table (no rows) a fixture string is not recognised');

// ---- dates
const ev = (id: string, today: string, t = FIXTURE) => evaluateLifecycle({ kind: 'row', rowId: id }, today, t);
assert(ev('tc-1', '2026-06-29') === 'supported', 'D1: a day before the end of life is supported');
assert(ev('tc-1', '2026-06-30') === 'ends_today', 'D2: the end of life day itself is ends_today');
assert(ev('tc-1', '2026-07-01') === 'past_eol', 'D3: the day after is past_eol');
assert(['2000-01-01', '2026-06-30', '2099-01-01'].every((d) => ev('tc-2', d) === 'unverified'), 'D4: an unverified row is unverified on any day');
assert(ev('tm-1', TODAY) === 'no_vendor_date', 'D5: a row with no vendor date says so');
assert(evaluateLifecycle({ kind: 'product', productId: 'test-client', candidateRowIds: ['tc-1', 'tc-2'] }, TODAY, FIXTURE) === 'unknown', 'D6: a product whose candidates include an unverified row is unknown');
assert(evaluateLifecycle({ kind: 'product', productId: 'test-client', candidateRowIds: ['tc-1'] }, TODAY, FIXTURE) === 'past_eol' && evaluateLifecycle({ kind: 'product', productId: 'test-client', candidateRowIds: ['tc-1'] }, '2026-06-30', FIXTURE) === 'unknown', 'D6a: a product is past_eol only when every candidate is past');
assert(evaluateLifecycle({ kind: 'product', productId: 'test-mobile', candidateRowIds: ['tm-1'] }, TODAY, FIXTURE) === 'no_vendor_date', 'D6b: a product whose candidates have no vendor date is no_vendor_date');
assert(['tc-1', 'ts-1', 'tc-2'].every((id) => ev(id, TODAY, withMeta({ verified: false })) === 'unverified'), 'D7: an unverified table makes every dated row unverified');
assert(evaluateLifecycle({ kind: 'unrecognised', reason: 'no_match' }, TODAY, FIXTURE) === 'unknown', 'D8: an unrecognised OS is unknown, never supported');
assert(evaluateLifecycle({ kind: 'row', rowId: 'nope' }, TODAY, FIXTURE) === 'unknown', 'D9: a row id that is not in the table is unknown');
const ext = withRows([fixtureRow({ id: 'tc-1', productId: 'test-client', release: '1', endOfLife: '2026-06-30', extendedSupportEnd: '2028-06-30' })]);
assert(ev('tc-1', TODAY, ext) === 'past_eol', 'D10: paid extended support does not make a row supported');
assert(verdictLabel('past_eol') === 'Past end of life' && verdictLabel('supported') === 'Supported' && verdictLabel('ends_today') === 'Support ends today' && verdictLabel('no_vendor_date') === 'Vendor publishes no end-of-life date: review manually' && verdictLabel('unknown') === 'Not recognised: review manually' && verdictLabel('unverified') === 'Date not verified yet', 'D11: the verdict wording');

// ---- the user-device summary
type Asset = Pick<EnclaveAsset, 'id' | 'osProfile' | 'discoveryStatus' | 'cmmcAssetCategory' | 'sourceOrigin'> & { hostName: string };
const asset = (id: string, osProfile: string, over: Partial<Asset> = {}): Asset => ({ id, osProfile, discoveryStatus: 'ACTIVE', cmmcAssetCategory: 'CUI_ASSET', sourceOrigin: 'MANUAL_ENTRY', hostName: `SECRET-HOST-${id}`, ...over });
const host = (assetId: string, name: string, version: string, lastSeenAt = '2026-06-01T00:00:00Z') => ({ assetId, os: { name, version }, lastSeenAt });
const build = (assets: Asset[], observed: ReturnType<typeof host>[] | null = [], unmanaged: { lifecycleId: string; count: number }[] = [], t = FIXTURE): UserDeviceSummary => buildUserDeviceSummary({ assets, observed, unmanaged, today: TODAY }, t);

const empty = build([]);
assert(empty.rows.length === 0 && empty.unrecognisedCount === 0 && empty.nonUserDeviceCount === 0 && empty.asOf === TODAY && empty.tableVersion === 'fixture-1' && empty.tableVerified === true && empty.observedStatus === 'loaded', 'S1: no assets gives no rows and zero counts', empty);
const recOnly = build([asset('a1', 'tc1'), asset('a2', 'tc1')], null);
assert(recOnly.observedStatus === 'not_loaded' && recOnly.rows.length === 1 && recOnly.rows[0].lifecycleId === 'tc-1' && recOnly.rows[0].inventoryCount === 2 && recOnly.rows[0].verdict === 'past_eol' && recOnly.rows[0].endOfLife === '2026-06-30', 'S2: observed null counts the recorded OS only and says not_loaded', recOnly);
const differs = build([asset('a1', 'tc1')], [host('a1', 'FixtureMobile', '')]);
assert(differs.rows.length === 1 && differs.rows[0].lifecycleId === 'tc-1' && differs.rows[0].scannerDiffers === 1 && differs.rows[0].scannerOnly === 0, 'S3: recorded and observed on different products stays under recorded with scannerDiffers 1', differs);
const only = build([asset('a1', 'custom')], [host('a1', 'FixtureOS Client', '1.0.2')]);
assert(only.rows.length === 1 && only.rows[0].lifecycleId === 'tc-1' && only.rows[0].scannerOnly === 1 && only.rows[0].inventoryCount === 1 && only.unrecognisedCount === 0, 'S4: recorded custom with an observed row is counted under the row with scannerOnly 1', only);
const refined = build([asset('a1', 'tcprod')], [host('a1', 'FixtureOS Client', '1.0.2')]);
assert(refined.rows.length === 1 && refined.rows[0].lifecycleId === 'tc-1' && refined.rows[0].refinedByScanner === 1 && refined.rows[0].scannerDiffers === 0, 'S5: a product-level recorded OS is narrowed to the observed row of the same product', refined);
const productLevel = build([asset('a1', 'tcprod')], []);
assert(productLevel.rows.length === 1 && productLevel.rows[0].lifecycleId === null && productLevel.rows[0].label === 'Test Client OS' && productLevel.rows[0].verdict === 'unknown' && productLevel.rows[0].endOfLife === null, 'S5a: a product-level count has no lifecycle id, no date and the verdict unknown', productLevel);
const sameProductOtherRelease = build([asset('a1', 'tc1')], [host('a1', 'FixtureOS Client', '2.0.1')]);
assert(sameProductOtherRelease.rows[0].lifecycleId === 'tc-1' && sameProductOtherRelease.rows[0].scannerDiffers === 1, 'S5b: a different release of the same product reported by the scanner counts as differing');
const excluded = build([asset('a1', 'tc1', { discoveryStatus: 'DECOMMISSIONED' }), asset('a2', 'tc1', { cmmcAssetCategory: 'OUT_OF_SCOPE' }), asset('a3', 'tc1')]);
assert(excluded.rows.length === 1 && excluded.rows[0].inventoryCount === 1 && excluded.rows[0].assetIds.join() === 'a3', 'S6: DECOMMISSIONED and OUT_OF_SCOPE assets are left out', excluded);
const unconfirmed = build([asset('a1', 'tc1', { discoveryStatus: 'UNCONFIRMED_DISCOVERY' }), asset('a2', 'tc1')]);
assert(unconfirmed.rows[0].inventoryCount === 2 && unconfirmed.rows[0].unconfirmedCount === 1, 'S6a: an unconfirmed asset is counted and also counted as unconfirmed', unconfirmed.rows[0]);
const server = build([asset('a1', 'ts1'), asset('a2', 'tc1')]);
assert(server.nonUserDeviceCount === 1 && server.rows.length === 1 && server.rows[0].lifecycleId === 'tc-1', 'S7: a server-class asset adds to nonUserDeviceCount and makes no row', server);
const unrec = build([asset('a1', 'whatever'), asset('a2', 'custom'), asset('a3', '')], [host('a3', 'Nope', '1')]);
assert(unrec.unrecognisedCount === 3 && unrec.rows.length === 0, 'S8: assets neither side identifies are counted as unrecognised', unrec);
const unmanaged = build([asset('a1', 'tc1')], [], [{ lifecycleId: 'tc-1', count: 4 }, { lifecycleId: 'tm-1', count: 2 }, { lifecycleId: 'not-in-table', count: 9 }, { lifecycleId: 'ts-1', count: 5 }]);
assert(unmanaged.rows.length === 2 && unmanaged.rows.find((r) => r.lifecycleId === 'tc-1')!.unmanagedCount === 4 && unmanaged.rows.find((r) => r.lifecycleId === 'tc-1')!.inventoryCount === 1, 'S9: an unmanaged count is added to its row', unmanaged);
const tm = unmanaged.rows.find((r) => r.lifecycleId === 'tm-1');
assert(!!tm && tm.inventoryCount === 0 && tm.unmanagedCount === 2 && tm.verdict === 'no_vendor_date', 'S9a: an unmanaged count creates a row when there is no inventory', tm);
assert(!unmanaged.rows.some((r) => r.lifecycleId === 'not-in-table' || r.lifecycleId === 'ts-1'), 'S9b: an unmanaged id that is not in the table, or is a server row, is ignored');
const sorted = build([asset('a1', 'tm1'), asset('a2', 'tc1'), asset('a3', 'tcprod')]);
assert(sorted.rows.map((r) => r.productId + ':' + r.release).join() === 'test-client:,test-client:1,test-mobile:1', 'S10: rows sort by product name, then release', sorted.rows.map((r) => r.productId + ':' + r.release));
{
  const k = (r: string, e: string | null = null) => ({ product: 'P', release: r, edition: e });
  assert(['22H2', '1511', '20H2', '2004', '21H1', '1607', '21H2'].map((r) => k(r)).sort(compareOsEntries).map((e) => e.release).join() === '1511,1607,2004,20H2,21H1,21H2,22H2', 'S10b: releases sort oldest to newest, not as text');
  assert(compareOsEntries(k('26H1'), k('26H2')) < 0 && compareOsEntries({ product: 'A', release: '22H2', edition: null }, { product: 'B', release: '1511', edition: null }) < 0, 'S10c: H1 before H2, and the product still comes first');
  assert(compareOsEntries(k('1511', 'Enterprise and Education'), k('1511', 'Home and Pro')) < 0 && ['22.04', '9', '20.04'].map((r) => k(r)).sort(compareOsEntries).map((e) => e.release).join() === '9,20.04,22.04' && compareOsEntries(k(''), k('1')) < 0, 'S10d: edition breaks a tie; other release names sort numerically; empty first');
  const rel = (id: string, release: string, profile: string) => fixtureRow({ id, productId: 'test-client', release, match: { observedNames: [], versionPrefixes: [], recordedProfiles: [profile] } });
  const wide = build([asset('a1', 'tc20h2'), asset('a2', 'tc1511')], [], [], withRows([...FIXTURE.rows, rel('tc-20h2', '20H2', 'tc20h2'), rel('tc-1511', '1511', 'tc1511')]));
  assert(wide.rows.filter((r) => r.productId === 'test-client').map((r) => r.release).join() === '1511,20H2', 'S10e: summary rows of one product sort oldest to newest', wide.rows.map((r) => r.release));
}
const newestPick = build([asset('a1', 'custom')], [host('a1', 'FixtureOS Client', '2.0.1', '2026-05-01T00:00:00Z'), host('a1', 'FixtureOS Client', '1.0.1', '2026-06-01T00:00:00Z')]);
assert(newestPick.rows.length === 1 && newestPick.rows[0].lifecycleId === 'tc-1', 'S11: the newest observed host of an asset decides');
const unv2 = build([asset('a1', 'tc1')], [], [], withMeta({ verified: false }));
assert(unv2.tableVerified === false && unv2.rows[0].inventoryCount === 1 && unv2.rows[0].verdict === 'unverified' && unv2.rows[0].endOfLife === null, 'S12: with an unverified table the count prints, the verdict is unverified and no date is carried', unv2.rows[0]);

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object') { Object.values(o as object).forEach(deepFreeze); Object.freeze(o); }
  return o;
}
const frozenAssets = deepFreeze([asset('a1', 'tc1'), asset('a2', 'custom')]);
const frozenObserved = deepFreeze([host('a2', 'FixtureOS Client', '1.0')]);
const frozenUnmanaged = deepFreeze([{ lifecycleId: 'tc-1', count: 2 }]);
let threw = false;
let frozenOut: UserDeviceSummary | null = null;
try { frozenOut = buildUserDeviceSummary({ assets: frozenAssets, observed: frozenObserved, unmanaged: frozenUnmanaged, today: TODAY }, deepFreeze(JSON.parse(JSON.stringify(FIXTURE)) as OsLifecycleTable)); } catch { threw = true; }
assert(!threw && frozenOut !== null && frozenOut.rows.length === 1 && frozenOut.rows[0].inventoryCount === 2, 'S13: deep-frozen input does not throw and is not mutated');
const json = JSON.stringify([recOnly, differs, only, excluded, server, unmanaged]);
assert(!json.includes('SECRET-HOST') && !json.includes('hostName'), 'S14: the summary holds no host name');

// ---- mapping to controls
const idsOf = (fw: string) => new Set(getFrameworkControls(fw as never).map((c) => c.id));
assert(eolPoamControlIds('SOC_2_TYPE_II', idsOf('SOC_2_TYPE_II')).length === 0 && eolPoamControlIds('nonsense', new Set(['CM.L2-3.4.1'])).length === 0, 'C1: a framework without a mapping gives no controls');
const l2 = idsOf('CMMC_L2');
assert(eolPoamControlIds('CMMC_L2', l2).join() === 'CM.L2-3.4.1,SI.L1-3.14.1' && l2.has('CM.L2-3.4.1') && l2.has('SI.L1-3.14.1'), 'C2: CMMC Level 2 maps to CM.L2-3.4.1 and SI.L1-3.14.1, both ids of the catalog', eolPoamControlIds('CMMC_L2', l2));
const l1 = idsOf('CMMC_L1');
assert(eolPoamControlIds('CMMC_L1', l1).join() === 'SI.L1-3.14.1', 'C3: CMMC Level 1 maps to SI.L1-3.14.1', eolPoamControlIds('CMMC_L1', l1));
assert(eolDraftsPermitted('CMMC_L1') === false && eolDraftsPermitted('nonsense') === false, 'C3b: end-of-life drafts are not permitted for CMMC Level 1 or an unknown framework');
assert(['CMMC_L2', 'NIST_800_171_R3', 'NIST_800_53_REV5'].every((f) => eolDraftsPermitted(f) === true), 'C3b: they are permitted for CMMC Level 2, Rev. 3 and 800-53');
const r3 = idsOf('NIST_800_171_R3');
assert(eolPoamControlIds('NIST_800_171_R3', r3).join() === '03.16.02,03.14.01', 'C4: Rev. 3 maps to 03.16.02 and 03.14.01, both ids of the catalog', { mapped: eolPoamControlIds('NIST_800_171_R3', r3), has: [r3.has('03.16.02'), r3.has('03.14.01')] });
const r5 = idsOf('NIST_800_53_REV5');
const mapped53 = eolPoamControlIds('NIST_800_53_REV5', r5);
assert(mapped53.join() === ['SA-22', 'SI-2'].filter((id) => r5.has(id)).join() && r5.has('SI-2'), 'C5: 800-53 maps to SA-22 and SI-2, filtered to the ids the loaded catalog has', { mapped: mapped53, hasSA22: r5.has('SA-22') });
assert(eolPoamControlIds('CMMC_L2', new Set(['CM.L2-3.4.1'])).join() === 'CM.L2-3.4.1', 'C6: ids the framework does not have are filtered out');
assert(eolPoamControlIds('toString', new Set(['toString'])).length === 0, 'C7: a framework name that is an object property is not a mapping');

// ---- drafts
const draftsSummary = build([asset('a1', 'tc1'), asset('a2', 'tc1'), asset('a3', 'tm1')], [], [{ lifecycleId: 'tc-1', count: 1 }]);
const plans = planEolDrafts(draftsSummary, new Set(), ['CM.L2-3.4.1', 'SI.L1-3.14.1']);
assert(plans.length === 1 && plans[0].lifecycleId === 'tc-1' && plans[0].deviceCount === 3 && plans[0].endOfLife === '2026-06-30' && plans[0].controlIds.join() === 'CM.L2-3.4.1,SI.L1-3.14.1', 'P1: a past-end-of-life row with devices gets one plan counting inventory and unmanaged devices', plans);
assert(planEolDrafts(draftsSummary, new Set(['tc-1']), ['X']).length === 0, 'P2: a row that already has a draft is skipped');
assert(planEolDrafts(draftsSummary, new Set(), []).length === 0, 'P3: no controls gives no plan');
const noPlan = build([asset('a1', 'tc1'), asset('a2', 'tm1'), asset('a3', 'tcprod')], [host('a1', 'FixtureOS Client', '2.0.1')]);
assert(planEolDrafts({ ...noPlan, rows: noPlan.rows.filter((r) => r.lifecycleId !== 'tc-1') }, new Set(), ['X']).length === 0, 'P4: no plan for no-vendor-date or unknown rows');
assert(planEolDrafts(build([asset('a1', 'tc1')], [], [], withMeta({ verified: false })), new Set(), ['X']).length === 0, 'P5: no plan for an unverified row');
const laterSummary = buildUserDeviceSummary({ assets: [asset('a1', 'tc1')], observed: [], unmanaged: [], today: '2026-06-29' }, FIXTURE);
assert(planEolDrafts(laterSummary, new Set(), ['X']).length === 0 && planEolDrafts(buildUserDeviceSummary({ assets: [asset('a1', 'tc1')], observed: [], unmanaged: [], today: '2026-06-30' }, FIXTURE), new Set(), ['X']).length === 0, 'P6: no plan for a supported row or one that ends today');
assert(planEolDrafts(build([], [], [{ lifecycleId: 'tc-1', count: 0 }]), new Set(), ['X']).length === 0, 'P7: no plan for zero devices');
const w = eolDraftWeakness(row('tc-1'), FIXTURE.products[0], 3);
assert(w === '3 devices run Test Client OS 1; vendor support ended on 2026-06-30 (Fixture vendor page).', 'P8: the weakness text is built from the row', w);
assert(eolDraftWeakness(row('tc-1'), FIXTURE.products[0], 1).startsWith('1 device runs ') && lifecycleRowLabel(row('tc-2'), FIXTURE.products[0]) === 'Test Client OS 2 (Pro)', 'P9: singular for one device, edition in brackets');

// ---- the unmanaged-count request
const parse = (b: unknown) => parseUnmanagedCountInput(b);
const refusedField = (b: unknown) => { const r = parse(b); return r.ok ? null : r.field; };
assert(refusedField({ count: -1 }) === 'count' && refusedField({ count: 1.5 }) === 'count' && refusedField({ count: '3' }) === 'count' && refusedField({ count: 100001 }) === 'count' && refusedField({}) === 'count' && refusedField(null) === 'count', 'N1: a count that is not an integer from 0 to 100000 is refused with field count');
assert(refusedField({ count: 1, note: 'x'.repeat(1001) }) === 'note' && refusedField({ count: 1, note: 'bad\u0007bell' }) === 'note' && refusedField({ count: 1, note: 'cr\rhere' }) === 'note' && refusedField({ count: 1, note: 5 }) === 'note', 'N2: a note over 1000 characters, with a control character or not a string is refused with field note');
assert(refusedField({ count: 1, expectedUpdatedAt: 5 }) === 'expectedUpdatedAt', 'N3: an expectedUpdatedAt that is not a string is refused');
const ok0 = parse({ count: 0 });
const ok1 = parse({ count: 100000, note: `line one\n\tline two ${'x'.repeat(10)}`, expectedUpdatedAt: '2026-06-01T00:00:00Z' });
assert(ok0.ok && ok0.count === 0 && ok0.note === '' && ok0.expectedUpdatedAt === null, 'N4: 0 is accepted with an empty note and no stamp', ok0);
assert(ok1.ok && ok1.count === 100000 && ok1.note.includes('\n\t') && ok1.expectedUpdatedAt === '2026-06-01T00:00:00Z', 'N5: 100000 is accepted, newline and tab are allowed in a note', ok1);
assert(parse({ count: 1, note: 'x'.repeat(1000), expectedUpdatedAt: null }).ok === true, 'N6: a note of exactly 1000 characters is accepted');

console.log(`\n📊 TEST RESULTS: ${passed} / ${total}`);
process.exit(passed === total ? 0 : 1);
