import fs from 'fs';
import path from 'path';
import { REVIEW_QUEUE_LABELS, parseReviewQueue, reviewQueueRows, reviewQueueTarget, reviewQueueTotal } from '../src/data/reviewQueue/reviewQueueView';
import { REVIEW_QUEUE_SOURCES, REVIEW_QUEUE_SOURCE_SCOPE } from '../src/types/reviewQueue';
import type { ReviewQueueResponse, ReviewQueueSource } from '../src/types/reviewQueue';

/**
 * The view of the review queue (#365): the check of the server's body, the rows and totals, and where each source is confirmed. Pure: no server, no port,
 * no storage; the hook and the view source are also checked to hold no storage and no console call.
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

const IDS = [...REVIEW_QUEUE_SOURCES] as string[];
const avail = (id: string, count: number, extra: Record<string, unknown> = {}) => ({ id, scope: REVIEW_QUEUE_SOURCE_SCOPE[id as keyof typeof REVIEW_QUEUE_SOURCE_SCOPE], available: true, count, oldestAt: null, focusId: null, ...extra });
const body = (sources: unknown[]) => ({ programId: 'p1', generatedAt: '2026-12-16T00:00:00.000Z', sources });
const sevenSources = () => [avail('ssp_import', 2), avail('responsibility_import', 2, { focusId: 'v1', oldestAt: '2026-12-01T00:00:00.000Z' }), avail('eol_draft', 1), avail('unconfirmed_asset', 2), avail('vm_decision', 0), { id: 'config_review', scope: 'program', available: false, reason: 'not_applicable' }, avail('draft_document', 2)];

console.log('\n--- parseReviewQueue ---');
assert(parseReviewQueue(null) === null && parseReviewQueue({}) === null && parseReviewQueue({ programId: 'p1', generatedAt: 'g', sources: 'x' }) === null, 'V1 null, an empty object and a body whose sources is not an array are refused');
const full = parseReviewQueue(body(sevenSources()));
assert(full !== null && JSON.stringify(full.sources.map((s) => s.id)) === JSON.stringify(IDS) && full.programId === 'p1', 'V2 a valid body with seven sources parses to seven in order', full?.sources.map((s) => s.id));
const dropped = parseReviewQueue(body([{ id: 'bogus', scope: 'program', available: true, count: 1, oldestAt: null, focusId: null }, avail('ssp_import', 3), avail('ssp_import', 9)]));
assert(dropped?.sources.length === 1 && dropped.sources[0].id === 'ssp_import' && (dropped.sources[0] as { count: number }).count === 3, 'V3 an unknown id is dropped and the first of a repeated id is kept', dropped?.sources);
const badCounts = parseReviewQueue(body([avail('ssp_import', -1), avail('eol_draft', 1.5), avail('draft_document', '3' as unknown as number), avail('unconfirmed_asset', 1, { oldestAt: 5 }), { id: 'vm_decision', scope: 'tenant', available: false, reason: 'because' }, { id: 'config_review', scope: 'program', available: 'yes' }]));
assert(badCounts !== null && badCounts.sources.length === 0, 'V4 a count of -1, 1.5 or "3", a bad date, an unknown reason or a bad flag drops the source', badCounts?.sources);
const rowsOfBad = reviewQueueRows(parseReviewQueue(body([avail('ssp_import', -1)]))!);
assert(rowsOfBad[0].available === false && rowsOfBad[0].reason === 'error' && rowsOfBad[0].count === null, 'V4 a dropped source shows as unavailable (error) in the rows', rowsOfBad[0]);

console.log('\n--- Totals, rows and targets ---');
const queue = full as ReviewQueueResponse;
assert(JSON.stringify(reviewQueueTotal(queue)) === JSON.stringify({ total: 9, sourcesWithItems: 5, unavailable: 1 }), 'V5 the totals of the fixture: 9 items, 5 sources with items, 1 unavailable', reviewQueueTotal(queue));
const targets = IDS.map((id) => JSON.stringify(reviewQueueTarget(id as never, null)));
assert(
  targets.join('|') ===
    [{ kind: 'tab', tab: 'sspimport' }, { kind: 'tab', tab: 'tools' }, { kind: 'tab', tab: 'poam' }, { kind: 'tab', tab: 'assets' }, { kind: 'vm_remediation' }, { kind: 'tab', tab: 'configresults' }, { kind: 'tab', tab: 'documents' }].map((t) => JSON.stringify(t)).join('|'),
  'V6 each source is confirmed on its tab; the vulnerability decisions open the remediation dialog',
  targets
);
assert(JSON.stringify(reviewQueueTarget('responsibility_import', 'v1')) === JSON.stringify({ kind: 'focus', focusKind: 'vendor', id: 'v1', tab: 'tools' }) && JSON.stringify(reviewQueueTarget('responsibility_import', null)) === JSON.stringify({ kind: 'tab', tab: 'tools' }), 'V6 the responsibility source opens its vendor when it has one, else the tools tab');
assert(JSON.stringify(reviewQueueTarget('eol_draft', 'x')) === JSON.stringify({ kind: 'tab', tab: 'poam' }), 'V6 a focus id means nothing to another source');
const rows = reviewQueueRows(queue);
const config = rows.find((r) => r.id === 'config_review')!;
assert(JSON.stringify(rows.map((r) => r.id)) === JSON.stringify(IDS) && rows.every((r) => r.label.length > 0 && r.label === REVIEW_QUEUE_LABELS[r.id] && r.scope === REVIEW_QUEUE_SOURCE_SCOPE[r.id]), 'V7 the rows are in source order, each with its label and scope');
assert(config.available === false && config.count === null && config.target === null && config.reason === 'not_applicable', 'V7 an unavailable row has no count and no target and keeps its reason', config);
assert(rows[1].count === 2 && rows[1].oldestAt === '2026-12-01T00:00:00.000Z' && JSON.stringify(rows[1].target) === JSON.stringify({ kind: 'focus', focusKind: 'vendor', id: 'v1', tab: 'tools' }), 'V7 an available row carries its count, date and target', rows[1]);
const missing = reviewQueueRows({ programId: 'p1', generatedAt: 'g', sources: [] });
assert(missing.length === 7 && missing.every((r) => !r.available && r.reason === 'error'), 'V7 an empty response still gives seven rows, all unavailable (error)');
const unavailableRole: ReviewQueueSource = { id: 'ssp_import', scope: 'program', available: false, reason: 'role' };
assert(reviewQueueRows({ programId: 'p1', generatedAt: 'g', sources: [unavailableRole] })[0].reason === 'role', 'V7 the role reason is kept');

console.log('\n--- Source ---');
const read = (...p: string[]) => fs.readFileSync(path.join(process.cwd(), ...p), 'utf8').replace(/\r\n/g, '\n');
const viewSrc = read('src', 'data', 'reviewQueue', 'reviewQueueView.ts');
const hookSrc = read('src', 'hooks', 'useReviewQueue.ts');
assert(!/localStorage|sessionStorage|console\./.test(viewSrc) && !/localStorage|sessionStorage|console\./.test(hookSrc), 'V8 neither the view nor the hook uses storage or the console');
assert(hookSrc.includes('ApiClient.getReviewQueue(') && hookSrc.includes('request !== latest.current') && hookSrc.includes('data.programId === programId') && hookSrc.includes('serverBacked'), 'V8 the hook reads through ApiClient, drops a stale answer and another program\'s answer, and makes no request for a browser-only organization');
assert(IDS.length === 7 && IDS.every((id) => (REVIEW_QUEUE_SOURCE_SCOPE as Record<string, string>)[id] === 'program' || (REVIEW_QUEUE_SOURCE_SCOPE as Record<string, string>)[id] === 'tenant'), 'V9 seven sources, each with a scope');

console.log('\n================================================================');
console.log(`📊 TEST RESULTS: ${passed} / ${total} TESTS PASSED (${Math.round((passed / total) * 100)}%)`);
console.log('================================================================\n');
process.exit(passed === total ? 0 : 1);
