import fs from 'fs';
import path from 'path';
import { ATTENTION_ROW_IDS, ATTENTION_TARGETS, ATTENTION_TEXT, attentionCard, parseProgramAttention } from '../src/data/dashboard/attentionView';
import type { AttentionCardView, AttentionInput, AttentionRowId } from '../src/data/dashboard/attentionView';
import { REVIEW_QUEUE_SOURCES, REVIEW_QUEUE_SOURCE_SCOPE } from '../src/types/reviewQueue';
import type { ReviewQueueResponse, ReviewQueueSource } from '../src/types/reviewQueue';
import type { ProgramAttention, ProgramSummary } from '../src/types/programSummary';

/**
 * #366: what the dashboard "Attention and health" card says. The rows, their status text and tone per state, the failure flag, and the check of the
 * server's attention block. Pure: no server, no port; the view source is also checked to hold no storage, console, fetch or react import.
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

const SNAP = '2026-12-01T03:00:00.000Z';

const attention = (over: Partial<ProgramAttention> = {}): ProgramAttention => ({
  documents: { drafts: 0, reviewOverdue: 0 },
  scanners: { total: 2, stale: 0, failed: 0 },
  tokenPushes: { available: true, refused: 0 },
  snapshot: { lastAt: SNAP, inThisProgram: true },
  myResponsibilities: { dueThisWeek: 0, overdue: 0 },
  ...over,
});
// only the fields the card reads are filled in
const summaryOf = (overdueCount: number, att?: unknown): ProgramSummary => {
  const s: Record<string, unknown> = { programId: 'p1', generatedAt: '2026-12-16T00:00:00.000Z', poam: { overdueCount } };
  if (att !== undefined) s.attention = att;
  return s as unknown as ProgramSummary;
};
const src = (id: string, count: number): ReviewQueueSource => ({ id, scope: REVIEW_QUEUE_SOURCE_SCOPE[id as keyof typeof REVIEW_QUEUE_SOURCE_SCOPE], available: true, count, oldestAt: null, focusId: null }) as ReviewQueueSource;
const down = (id: string, reason: 'role' | 'not_applicable' | 'error'): ReviewQueueSource => ({ id, scope: REVIEW_QUEUE_SOURCE_SCOPE[id as keyof typeof REVIEW_QUEUE_SOURCE_SCOPE], available: false, reason }) as ReviewQueueSource;
const queueOf = (counts: Record<string, number>, unavailable: Record<string, 'role' | 'not_applicable' | 'error'> = {}): ReviewQueueResponse => ({
  programId: 'p1',
  generatedAt: '2026-12-16T00:00:00.000Z',
  sources: REVIEW_QUEUE_SOURCES.map((id) => (unavailable[id] ? down(id, unavailable[id]) : src(id, counts[id] ?? 0))),
});
const ready = (summary: ProgramSummary, queue: ReviewQueueResponse = queueOf({})): AttentionInput => ({
  serverBacked: true,
  summary: { status: 'ready', summary },
  reviewQueue: { status: 'ready', data: queue },
});
const rowOf = (v: AttentionCardView, id: AttentionRowId) => v.rows.find((r) => r.id === id)!;
const texts = (v: AttentionCardView) => v.rows.map((r) => r.status);

console.log('\n--- AV1: browser-only ---');
{
  const v = attentionCard({ serverBacked: false, summary: { status: 'unsupported', summary: null }, reviewQueue: { status: 'unsupported' } });
  assert(v.phase === 'browser_only' && v.failed === false, 'AV1 a browser-only organization -> phase browser_only, not failed');
  assert(v.rows.map((r) => r.id).join() === ATTENTION_ROW_IDS.join(), 'AV1 six rows in the fixed order');
  assert(v.rows.every((r) => r.status === 'Needs a server-backed organization' && r.status === ATTENTION_TEXT.browserOnly && r.tone === 'browser_only'), 'AV1 every row says it needs a server-backed organization');
  assert(v.rows.every((r) => JSON.stringify(r.target) === JSON.stringify(ATTENTION_TARGETS[r.id])), 'AV1 each row keeps its target');
}

console.log('\n--- AV2: no program ---');
{
  const v = attentionCard({ serverBacked: true, summary: { status: 'no_program', summary: null }, reviewQueue: { status: 'unsupported' } });
  assert(JSON.stringify(v) === JSON.stringify({ phase: 'no_program', rows: [], failed: false }), 'AV2 no open program -> no rows, not failed');
}

console.log('\n--- AV3: loading ---');
{
  const v = attentionCard({ serverBacked: true, summary: { status: 'loading', summary: null }, reviewQueue: { status: 'loading' } });
  assert(v.phase === 'loading' && v.rows.length === 6 && v.rows.every((r) => r.status === 'Checking…' && r.tone === 'loading') && v.failed === false, 'AV3 both loading -> six "Checking…" rows');
}

console.log('\n--- AV4: all clear ---');
{
  const v = attentionCard(ready(summaryOf(0, attention())));
  assert(v.phase === 'ready' && v.failed === false, 'AV4 phase ready, not failed');
  assert(
    JSON.stringify(texts(v)) === JSON.stringify(['None overdue', 'No drafts or overdue reviews', 'Nothing waiting', 'All 2 reporting', 'Last taken 1 Dec 2026', 'Nothing due this week']),
    'AV4 the six clear texts',
    texts(v)
  );
  assert(rowOf(v, 'snapshot').dateTime === SNAP && rowOf(v, 'snapshot').tone === 'info', 'AV4 the snapshot row carries its timestamp');
  assert(ATTENTION_ROW_IDS.filter((id) => id !== 'snapshot').every((id) => rowOf(v, id).tone === 'clear' && rowOf(v, id).dateTime === null), 'AV4 the other rows are clear with no date');
}

console.log('\n--- AV5: many ---');
{
  const v = attentionCard(
    ready(
      summaryOf(3, attention({ documents: { drafts: 2, reviewOverdue: 1 }, scanners: { total: 3, stale: 1, failed: 1 }, tokenPushes: { available: true, refused: 2 }, snapshot: { lastAt: null, inThisProgram: true }, myResponsibilities: { dueThisWeek: 2, overdue: 1 } })),
      queueOf({ ssp_import: 2, eol_draft: 1 })
    )
  );
  assert(
    JSON.stringify(texts(v)) === JSON.stringify(['3 overdue', '2 drafts · 1 review overdue', '3 items waiting', '1 stale · 1 failed · 2 pushes refused', 'No snapshot yet', '1 overdue · 2 due this week']),
    'AV5 the six attention texts',
    texts(v)
  );
  assert(rowOf(v, 'snapshot').tone === 'info' && ATTENTION_ROW_IDS.filter((id) => id !== 'snapshot').every((id) => rowOf(v, id).tone === 'attention'), 'AV5 the snapshot row is info, the others need attention');
  assert(v.failed === false, 'AV5 nothing failed to load');
}

console.log('\n--- AV6: singulars ---');
{
  const one = attentionCard(ready(summaryOf(1, attention({ documents: { drafts: 1, reviewOverdue: 0 }, scanners: { total: 1, stale: 0, failed: 0 }, myResponsibilities: { dueThisWeek: 1, overdue: 0 } })), queueOf({ ssp_import: 1 })));
  assert(rowOf(one, 'poam_overdue').status === '1 overdue', 'AV6 1 -> 1 overdue');
  assert(rowOf(one, 'documents').status === '1 draft', 'AV6 {1,0} -> 1 draft');
  assert(rowOf(one, 'review_queue').status === '1 item waiting', 'AV6 queue 1 -> 1 item waiting');
  assert(rowOf(one, 'scanners').status === '1 scanner reporting', 'AV6 {1,0,0} -> 1 scanner reporting');
  assert(rowOf(one, 'responsibilities').status === '1 due this week', 'AV6 {1,0} -> 1 due this week');
  const od = attentionCard(ready(summaryOf(0, attention({ documents: { drafts: 0, reviewOverdue: 1 } }))));
  assert(rowOf(od, 'documents').status === '1 review overdue', 'AV6 {0,1} -> 1 review overdue');
  const push = attentionCard(ready(summaryOf(0, attention({ tokenPushes: { available: true, refused: 1 } }))));
  assert(rowOf(push, 'scanners').status === '1 push refused' && rowOf(push, 'scanners').tone === 'attention', 'AV6 refused 1 -> 1 push refused');
}

console.log('\n--- AV7 to AV9: token pushes ---');
{
  const role = attentionCard(ready(summaryOf(0, attention({ tokenPushes: { available: false, reason: 'role' } }))));
  assert(rowOf(role, 'scanners').status === 'All 2 reporting' && rowOf(role, 'scanners').tone === 'clear' && role.failed === false, 'AV7 pushes hidden by role -> nothing appended, clear, not failed');
  const err = attentionCard(ready(summaryOf(0, attention({ tokenPushes: { available: false, reason: 'error' } }))));
  assert(rowOf(err, 'scanners').status === 'All 2 reporting · push results not checked' && rowOf(err, 'scanners').tone === 'info' && err.failed === true, 'AV8 pushes error -> push results not checked, info, failed');
  const none = attentionCard(ready(summaryOf(0, attention({ scanners: { total: 0, stale: 0, failed: 0 } }))));
  assert(rowOf(none, 'scanners').status === 'No scanners connected' && rowOf(none, 'scanners').tone === 'info', 'AV9 no scanners, none refused -> No scanners connected, info');
  const refused = attentionCard(ready(summaryOf(0, attention({ scanners: { total: 0, stale: 0, failed: 0 }, tokenPushes: { available: true, refused: 1 } }))));
  assert(rowOf(refused, 'scanners').status === '1 push refused' && rowOf(refused, 'scanners').tone === 'attention', 'AV9 no scanners, 1 refused -> 1 push refused, attention');
  const mixed = attentionCard(ready(summaryOf(0, attention({ scanners: { total: 2, stale: 1, failed: 0 }, tokenPushes: { available: false, reason: 'error' } }))));
  assert(rowOf(mixed, 'scanners').status === '1 stale · push results not checked' && rowOf(mixed, 'scanners').tone === 'attention', 'AV8 something wrong plus a push error -> attention, suffix appended');
}

console.log('\n--- AV10: a section could not be read ---');
{
  const v = attentionCard(ready(summaryOf(2, attention({ documents: null }))));
  assert(rowOf(v, 'documents').status === 'Could not be checked' && rowOf(v, 'documents').tone === 'unavailable' && v.failed === true, 'AV10 documents null -> Could not be checked, unavailable, failed');
  assert(rowOf(v, 'poam_overdue').status === '2 overdue' && rowOf(v, 'scanners').status === 'All 2 reporting' && rowOf(v, 'responsibilities').status === 'Nothing due this week', 'AV10 the other rows are unchanged');
  const each = (['scanners', 'snapshot', 'myResponsibilities'] as const).map((k) => attentionCard(ready(summaryOf(0, attention({ [k]: null })))));
  assert(each.every((c) => c.failed && c.rows.filter((r) => r.tone === 'unavailable').length === 1), 'AV10 each other null section marks exactly one row unavailable and the card failed');
}

console.log('\n--- AV11: the review queue count ---');
{
  const base = summaryOf(0, attention());
  const mixed = attentionCard(ready(base, queueOf({ ssp_import: 4 }, { eol_draft: 'error', config_review: 'role' })));
  assert(rowOf(mixed, 'review_queue').status === '4 items waiting · 1 source not counted' && mixed.failed === true, 'AV11 4 waiting, one error source and one role source -> only the error source is not counted');
  const roleOnly = attentionCard(ready(base, queueOf({}, { ssp_import: 'role', config_review: 'not_applicable' })));
  assert(rowOf(roleOnly, 'review_queue').status === 'Nothing waiting' && rowOf(roleOnly, 'review_queue').tone === 'clear' && roleOnly.failed === false, 'AV11 only role and not-applicable sources -> Nothing waiting, clear, not failed');
  const two = attentionCard(ready(base, queueOf({ ssp_import: 1 }, { eol_draft: 'error', vm_decision: 'error' })));
  assert(rowOf(two, 'review_queue').status === '1 item waiting · 2 sources not counted', 'AV11 two error sources -> 2 sources not counted', rowOf(two, 'review_queue').status);
}

console.log('\n--- AV12 to AV14: loads that fail ---');
{
  const qErr = attentionCard({ serverBacked: true, summary: { status: 'ready', summary: summaryOf(1, attention()) }, reviewQueue: { status: 'error' } });
  assert(rowOf(qErr, 'review_queue').status === 'Could not be checked' && rowOf(qErr, 'review_queue').tone === 'unavailable' && qErr.failed === true, 'AV12 queue load error -> that row unavailable, failed');
  assert(rowOf(qErr, 'poam_overdue').status === '1 overdue' && rowOf(qErr, 'scanners').status === 'All 2 reporting', 'AV12 the summary rows are unaffected');

  const sErr = attentionCard({ serverBacked: true, summary: { status: 'error', summary: null }, reviewQueue: { status: 'ready', data: queueOf({ ssp_import: 3 }) } });
  const unavailable = sErr.rows.filter((r) => r.id !== 'review_queue');
  assert(sErr.phase === 'ready' && sErr.failed === true && unavailable.length === 5 && unavailable.every((r) => r.status === 'Could not be checked' && r.tone === 'unavailable'), 'AV13 summary error with no data -> five rows could not be checked, phase ready, failed');
  assert(rowOf(sErr, 'review_queue').status === '3 items waiting', 'AV13 the queue row is read from its own data');

  const older = attentionCard({ serverBacked: true, summary: { status: 'error', summary: summaryOf(2, attention({ documents: { drafts: 1, reviewOverdue: 0 } })) }, reviewQueue: { status: 'ready', data: queueOf({}) } });
  assert(rowOf(older, 'poam_overdue').status === '2 overdue' && rowOf(older, 'documents').status === '1 draft' && older.failed === true && older.phase === 'ready', 'AV14 summary error with older data -> rows from that data, failed');

  const qLoading = attentionCard({ serverBacked: true, summary: { status: 'ready', summary: summaryOf(0, attention()) }, reviewQueue: { status: 'loading' } });
  assert(rowOf(qLoading, 'review_queue').tone === 'loading' && rowOf(qLoading, 'poam_overdue').tone === 'clear' && qLoading.failed === false, 'AV12 queue still loading -> only that row says Checking…');
}

console.log('\n--- AV15: the snapshot in another program ---');
{
  const v = attentionCard(ready(summaryOf(0, attention({ snapshot: { lastAt: SNAP, inThisProgram: false } }))));
  assert(rowOf(v, 'snapshot').status === 'Last taken 1 Dec 2026 (kept in another program)' && rowOf(v, 'snapshot').dateTime === SNAP, 'AV15 not in this program -> the text says so');
}

console.log('\n--- AV16: parseProgramAttention ---');
{
  const nothing = parseProgramAttention(undefined);
  assert(
    nothing.documents === null && nothing.scanners === null && nothing.snapshot === null && nothing.myResponsibilities === null && JSON.stringify(nothing.tokenPushes) === JSON.stringify({ available: false, reason: 'error' }),
    'AV16 undefined -> four nulls and pushes error'
  );
  assert(parseProgramAttention({ ...attention(), documents: { drafts: -1, reviewOverdue: 0 } }).documents === null, 'AV16 drafts -1 -> documents null');
  assert(parseProgramAttention({ ...attention(), documents: { drafts: 1.5, reviewOverdue: 0 } }).documents === null, 'AV16 drafts 1.5 -> documents null');
  assert(parseProgramAttention({ ...attention(), snapshot: { lastAt: 5, inThisProgram: true } }).snapshot === null, 'AV16 lastAt 5 -> snapshot null');
  assert(parseProgramAttention({ ...attention(), snapshot: { lastAt: null, inThisProgram: 'yes' } }).snapshot === null, 'AV16 inThisProgram not a boolean -> snapshot null');
  assert(JSON.stringify(parseProgramAttention({ ...attention(), tokenPushes: { available: true, refused: -2 } }).tokenPushes) === JSON.stringify({ available: false, reason: 'error' }), 'AV16 a bad refused count -> pushes error');
  assert(JSON.stringify(parseProgramAttention({ ...attention(), tokenPushes: { available: false, reason: 'role' } }).tokenPushes) === JSON.stringify({ available: false, reason: 'role' }), 'AV16 role is kept');
  assert(JSON.stringify(parseProgramAttention(attention())) === JSON.stringify(attention()), 'AV16 a valid object comes back equal');
  const extra = parseProgramAttention({ ...attention(), documents: { drafts: 1, reviewOverdue: 2, title: 'X' }, title: 'X' });
  assert(JSON.stringify(extra.documents) === JSON.stringify({ drafts: 1, reviewOverdue: 2 }) && !JSON.stringify(extra).includes('"X"'), 'AV16 an extra key is dropped');
}

console.log('\n--- AV17: a summary without the attention block ---');
{
  const v = attentionCard(ready(summaryOf(4)));
  assert(rowOf(v, 'poam_overdue').status === '4 overdue', 'AV17 the POA&M row comes from the summary');
  const others = (['documents', 'scanners', 'snapshot', 'responsibilities'] as const).map((id) => rowOf(v, id));
  assert(others.every((r) => r.status === 'Could not be checked' && r.tone === 'unavailable') && v.failed === true, 'AV17 the other four summary rows are unavailable, failed');
}

console.log('\n--- AV18: source ---');
{
  const source = fs.readFileSync(path.join(process.cwd(), 'src', 'data', 'dashboard', 'attentionView.ts'), 'utf8').replace(/\r\n/g, '\n');
  assert(!/localStorage|sessionStorage|console\.|fetch\(/.test(source), 'AV18 no storage, console or fetch');
  assert(!/from '[^']*(react|\/services\/|\/context\/|\/hooks\/)[^']*'/.test(source), 'AV18 no import from react, services, context or hooks');
  assert(!/Date\.now|new Date\(/.test(source), 'AV18 no clock');
}

console.log('\n================================================================');
console.log(`📊 TEST RESULTS: ${passed} / ${total} TESTS PASSED (${Math.round((passed / total) * 100)}%)`);
console.log('================================================================\n');
process.exit(passed === total ? 0 : 1);
