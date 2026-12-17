import fs from 'fs';
import path from 'path';
import {
  REVIEW_QUEUE_HINTS,
  REVIEW_QUEUE_TEXT,
  reviewQueueAction,
  reviewQueueCountText,
  reviewQueueDisplay,
  reviewQueueHeadline,
  reviewQueueOldest,
  reviewQueueScopeText,
  reviewQueueStatus,
} from '../src/data/reviewQueue/reviewQueueUiView';
import { reviewQueueRows, reviewQueueTotal } from '../src/data/reviewQueue/reviewQueueView';
import { PROGRAM_SCOPED_TABS } from '../src/data/programDefaultChoice';
import { REVIEW_QUEUE_SOURCES } from '../src/types/reviewQueue';
import type { ReviewQueueResponse } from '../src/types/reviewQueue';

/**
 * #365: what the review queue screen says. The status, date and button texts per source, the headline, which counts stay on screen during a reload,
 * the copy, and the source rules (lazy screen, wiring, read-only, nothing stored or logged).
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

const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8').replace(/\r\n/g, '\n');

const fixture = (programId = 'p1'): ReviewQueueResponse => ({
  programId,
  generatedAt: '2026-12-16T00:00:00.000Z',
  sources: [
    { id: 'ssp_import', scope: 'program', available: true, count: 2, oldestAt: '2026-12-03T10:00:00.000Z', focusId: null },
    { id: 'responsibility_import', scope: 'program', available: true, count: 1, oldestAt: null, focusId: 'v1' },
    { id: 'eol_draft', scope: 'program', available: true, count: 0, oldestAt: null, focusId: null },
    { id: 'unconfirmed_asset', scope: 'tenant', available: true, count: 3, oldestAt: null, focusId: null },
    { id: 'vm_decision', scope: 'tenant', available: true, count: 0, oldestAt: null, focusId: null },
    { id: 'config_review', scope: 'program', available: false, reason: 'not_applicable' },
    { id: 'draft_document', scope: 'tenant', available: false, reason: 'error' },
  ],
});
const rows = reviewQueueRows(fixture());
const row = (id: string) => rows.find((r) => r.id === id)!;

console.log('\n--- RQU1: reviewQueueStatus ---');
{
  assert(JSON.stringify(reviewQueueStatus(row('unconfirmed_asset'), 'CMMC')) === JSON.stringify({ text: '3 items waiting', tone: 'waiting' }), 'RQU1 several items');
  assert(reviewQueueStatus(row('responsibility_import'), 'CMMC').text === '1 item waiting', 'RQU1 one item');
  assert(JSON.stringify(reviewQueueStatus(row('eol_draft'), 'CMMC')) === JSON.stringify({ text: 'Clear', tone: 'clear' }), 'RQU1 zero is Clear');
  assert(JSON.stringify(reviewQueueStatus(row('config_review'), 'SOC 2')) === JSON.stringify({ text: 'Does not apply to SOC 2', tone: 'not_applicable' }), 'RQU1 not applicable names the framework');
  assert(reviewQueueStatus(row('config_review'), '').text === 'Does not apply to this program', 'RQU1 not applicable without a framework name');
  assert(JSON.stringify(reviewQueueStatus(row('draft_document'), 'CMMC')) === JSON.stringify({ text: 'Could not be counted', tone: 'error' }), 'RQU1 error');
  const roleRow = reviewQueueRows({ ...fixture(), sources: [{ id: 'ssp_import', scope: 'program', available: false, reason: 'role' }] })[0];
  assert(JSON.stringify(reviewQueueStatus(roleRow, 'CMMC')) === JSON.stringify({ text: 'Not shown for your role', tone: 'role' }), 'RQU1 role');
  assert(rows.every((r) => reviewQueueStatus(r, 'CMMC').text.length > 0), 'RQU1 every status is written out');
  const big = reviewQueueRows({ ...fixture(), sources: [{ id: 'ssp_import', scope: 'program', available: true, count: 1234, oldestAt: null, focusId: null }] })[0];
  assert(reviewQueueStatus(big, 'CMMC').text === '1,234 items waiting', 'RQU1 thousands separator');
}

console.log('\n--- RQU2: reviewQueueScopeText ---');
{
  assert(reviewQueueScopeText('program') === 'This program' && reviewQueueScopeText('tenant') === 'Whole organization', 'RQU2 scope text');
}

console.log('\n--- RQU3: reviewQueueOldest ---');
{
  assert(JSON.stringify(reviewQueueOldest(row('ssp_import'))) === JSON.stringify({ text: '3 Dec 2026', dateTime: '2026-12-03T10:00:00.000Z' }), 'RQU3 a dated source');
  assert(reviewQueueOldest(row('unconfirmed_asset')).text === 'Not dated', 'RQU3 an undated source');
  assert(reviewQueueOldest(row('eol_draft')).text === '' && reviewQueueOldest(row('config_review')).text === '', 'RQU3 nothing waiting or unavailable is empty');
  const bad = reviewQueueRows({ ...fixture(), sources: [{ id: 'ssp_import', scope: 'program', available: true, count: 2, oldestAt: 'yesterday', focusId: null }] })[0];
  assert(reviewQueueOldest(bad).text === 'Not dated' && reviewQueueOldest(bad).dateTime === null, 'RQU3 a date that is not a date');
}

console.log('\n--- RQU4: reviewQueueAction ---');
{
  const a = (id: string) => reviewQueueAction(row(id));
  assert(JSON.stringify(a('ssp_import')) === JSON.stringify({ text: 'Open SSP Import', ariaLabel: 'Open SSP Import, 2 waiting' }), 'RQU4 SSP import');
  assert(a('eol_draft')?.text === 'Open the POA&M' && a('eol_draft')?.ariaLabel === 'Open the POA&M, nothing waiting', 'RQU4 POA&M, nothing waiting');
  assert(a('responsibility_import')?.text === 'Open the vendor in Tools & Services' && a('responsibility_import')?.ariaLabel.endsWith(', 1 waiting') === true, 'RQU4 vendor focus');
  assert(a('vm_decision')?.text === 'Open Vulnerability Remediation', 'RQU4 remediation');
  assert(a('unconfirmed_asset')?.text === 'Open Asset Inventory & Fleet', 'RQU4 assets');
  assert(a('config_review') === null && a('draft_document') === null, 'RQU4 unavailable sources have no button');
  assert(rows.every((r) => { const x = reviewQueueAction(r); return x === null || x.ariaLabel.startsWith(x.text); }), 'RQU4 the accessible name starts with the visible text');
}

console.log('\n--- RQU5: reviewQueueHeadline ---');
{
  assert(reviewQueueHeadline({ total: 0, sourcesWithItems: 0, unavailable: 0 }) === 'Nothing is waiting for review.', 'RQU5 nothing');
  assert(reviewQueueHeadline({ total: 0, sourcesWithItems: 0, unavailable: 2 }) === 'Nothing is waiting in the sources counted here. 2 sources are not counted: the list says why.', 'RQU5 nothing, some not counted');
  assert(reviewQueueHeadline({ total: 1, sourcesWithItems: 1, unavailable: 0 }) === '1 item waits for review in 1 source.', 'RQU5 one item');
  assert(reviewQueueHeadline({ total: 9, sourcesWithItems: 5, unavailable: 1 }) === '9 items wait for review in 5 sources. 1 source is not counted: the list says why.', 'RQU5 several');
  assert(reviewQueueHeadline(reviewQueueTotal(fixture())) === '6 items wait for review in 3 sources. 2 sources are not counted: the list says why.', 'RQU5 the fixture');
}

console.log('\n--- RQU6: reviewQueueDisplay ---');
{
  const A = fixture('p1');
  const B = fixture('p2');
  const d1 = reviewQueueDisplay({ status: 'unsupported' }, null, 'p1');
  assert(d1.phase === 'unsupported' && d1.data === null, 'RQU6 unsupported');
  const d2 = reviewQueueDisplay({ status: 'ready', data: A }, null, 'p1');
  assert(d2.phase === 'ready' && d2.data === A && !d2.refreshing, 'RQU6 ready');
  const d3 = reviewQueueDisplay({ status: 'loading' }, A, 'p1');
  assert(d3.phase === 'ready' && d3.data === A && d3.refreshing, 'RQU6 the same program keeps its counts while reloading');
  const d4 = reviewQueueDisplay({ status: 'loading' }, B, 'p1');
  assert(d4.phase === 'loading' && d4.data === null, 'RQU6 another program\'s counts never show');
  assert(reviewQueueDisplay({ status: 'loading' }, null, 'p1').phase === 'loading', 'RQU6 first load');
  const d5 = reviewQueueDisplay({ status: 'error' }, A, 'p1');
  assert(d5.phase === 'error' && d5.data === null, 'RQU6 error');
  assert(reviewQueueDisplay({ status: 'loading' }, A, null).phase === 'loading', 'RQU6 no program, no counts');
}

console.log('\n--- RQU7: copy ---');
{
  assert(REVIEW_QUEUE_SOURCES.every((id) => REVIEW_QUEUE_HINTS[id].length > 0), 'RQU7 every source has a hint');
  assert(REVIEW_QUEUE_TEXT.readOnly.includes('Nothing is accepted, rejected or dismissed here'), 'RQU7 the read-only note');
  assert(REVIEW_QUEUE_TEXT.failed(1) === 'One source could not be counted. Try again to count it.', 'RQU7 failed, one');
  assert(REVIEW_QUEUE_TEXT.failed(2).startsWith('2 sources'), 'RQU7 failed, several');
}

console.log('\n--- RQU8: wiring ---');
{
  const app = read('src/App.tsx');
  const context = read('src/context/AssessmentContext.tsx');
  const sidebar = read('src/components/layout/Sidebar.tsx');
  assert(app.includes('const ReviewQueueView = lazyScreen(() => import(') && app.includes("activeTab === 'reviewqueue' && <ReviewQueueView />") && !app.includes('import { ReviewQueueView } from'), 'RQU8 App loads the screen on demand and mounts it');
  assert(context.includes("| 'reviewqueue'"), 'RQU8 the tab exists');
  assert(PROGRAM_SCOPED_TABS.has('reviewqueue'), 'RQU8 the tab needs a program');
  const iResp = sidebar.indexOf("id: 'responsibilities'");
  const iQueue = sidebar.indexOf("id: 'reviewqueue'");
  const iMatrix = sidebar.indexOf("id: 'matrix'");
  assert(iResp >= 0 && iQueue > iResp && iMatrix > iQueue, 'RQU8 the sidebar entry sits after My Responsibilities and before the Control Matrix');
  assert(sidebar.includes("currentTenant.serverBacked ? [{ id: 'reviewqueue'"), 'RQU8 the sidebar entry is for server-backed organizations');
  assert(!sidebar.includes('useReviewQueue') && !app.includes('useReviewQueue'), 'RQU8 the counts are fetched only when the screen opens');
}

console.log('\n--- RQU9: the screen ---');
{
  const view = read('src/components/reviewQueue/ReviewQueueView.tsx');
  const parts = [
    'useReviewQueue()',
    'reviewQueueRows(',
    'reviewQueueTotal(',
    '<caption className="sr-only">',
    'scope="col"',
    'scope="row"',
    'aria-label={action.ariaLabel}',
    'requestFocus(target.focusKind, target.id, target.tab)',
    'setActiveTab(target.tab)',
    '<VmRemediationModal',
    "aria-haspopup={row.target.kind === 'vm_remediation' ? 'dialog' : undefined}",
    '{T.readOnly}',
    'ref={retryRef}',
    'ref={headlineRef} tabIndex={-1}',
    'aria-busy={display.refreshing || undefined}',
    '<ErrorNotice',
    'activeProgram?.archived',
  ];
  const missing = parts.filter((p) => !view.includes(p));
  assert(missing.length === 0, 'RQU9 the screen has its table semantics, controls and states', missing);
}

console.log('\n--- RQU10: read-only, no CUI channels ---');
{
  const view = read('src/components/reviewQueue/ReviewQueueView.tsx');
  const helper = read('src/data/reviewQueue/reviewQueueUiView.ts');
  const FORBIDDEN = /console\.|localStorage|sessionStorage|indexedDB|dangerouslySetInnerHTML/;
  assert(!/ApiClient|services\/apiClient/.test(view), 'RQU10 the screen makes no API call of its own');
  assert(!FORBIDDEN.test(view) && !FORBIDDEN.test(helper), 'RQU10 nothing is logged, stored or rendered as raw HTML');
  assert(!/from 'react'|services\/|context\/|hooks\//.test(helper), 'RQU10 the text helper imports no react, services, context or hooks');
}

console.log('\n--- RQU11: the profile menu entry stays ---');
{
  assert(read('src/components/auth/UserProfileDropdown.tsx').includes('<VmRemediationModal'), 'RQU11 the profile menu still opens the remediation window');
}

console.log('\n--- RQU-C: reviewQueueCountText ---');
assert(reviewQueueCountText(0) === 'Nothing waiting' && reviewQueueCountText(1) === '1 item waiting' && reviewQueueCountText(1234) === '1,234 items waiting', 'RQU-C 0 -> Nothing waiting, 1 -> 1 item waiting, 1234 -> 1,234 items waiting');

console.log(`\n📊 TEST RESULTS: ${passed} / ${total} TESTS PASSED (${Math.round((passed / total) * 100)}%)`);
if (passed !== total) process.exit(1);
