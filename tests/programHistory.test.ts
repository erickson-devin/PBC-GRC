import './testEnv';
import { compareHistoryDesc, historyBoundSql, historyOrderSql, inHistoryBound } from '../server/history/historyPage';
import { boundFor, historyCursorOf, parseDocumentExport, parseHistoryCursor, parseProgramHistoryQuery, readProgramHistory, reduceHistoryEvent } from '../server/history/programHistory';
import { DOCUMENT_EXPORT_FORMATS, DOCUMENT_EXPORT_KINDS } from '../src/types/documentExport';
import { __pushProgramInventoryEventForMemory } from '../server/inventory/programInventoryStore';
import { pushMemoryInventoryEvent } from '../server/inventory/events';
import { writeControlPoam } from '../server/controlPoam';
import { memoryPoamEvents } from '../server/vm/findingsStore';
import { PROGRAM_HISTORY_AREAS, type ProgramHistoryArea } from '../src/types/programHistory';

/**
 * The program history timeline (#373), without the HTTP server: the paged-read helper (SQL fragments and their memory twin), the cursor, the reduction
 * of every kind to its allowlist of facts (no free text, digest or length can pass), the cost redaction, and the merge and paging over the in-memory
 * store (the same rows read in one page or many give the same sequence, ties at the same millisecond included).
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

const MARK = 'MARK free text';
const AT = '2030-01-01T00:00:00.123Z';

async function run() {
  console.log('--- historyPage: SQL fragments, memory twin ---');
  assert(JSON.stringify(historyBoundSql(null, 3)) === JSON.stringify({ sql: '', params: [] }), 'HB1 no bound -> no SQL and no parameters');
  const lt = historyBoundSql({ op: 'lt', at: AT }, 3);
  const le = historyBoundSql({ op: 'le', at: AT }, 3);
  const row = historyBoundSql({ op: 'row', at: AT, id: 'm' }, 3);
  assert(lt.sql === " AND date_trunc('milliseconds', created_at) < $3::timestamptz" && JSON.stringify(lt.params) === JSON.stringify([AT]), 'HB2 lt: the instant only, parameter $3', lt);
  assert(le.sql === " AND date_trunc('milliseconds', created_at) <= $3::timestamptz" && JSON.stringify(le.params) === JSON.stringify([AT]), 'HB2 le: <= with parameter $3', le);
  assert(
    row.sql === ` AND (date_trunc('milliseconds', created_at) < $3::timestamptz OR (date_trunc('milliseconds', created_at) = $3::timestamptz AND id COLLATE "C" < $4::text))` && JSON.stringify(row.params) === JSON.stringify([AT, 'm']),
    'HB2 row: the (instant, id) pair with $3 and $4, params [at, id]',
    row
  );
  assert(historyOrderSql() === `date_trunc('milliseconds', created_at) DESC, id COLLATE "C" DESC` && historyOrderSql('t.at', 't.id') === `date_trunc('milliseconds', t.at) DESC, t.id COLLATE "C" DESC`, 'HB2 the ORDER BY uses the same expressions as the bound, with other column names on request');

  const cur = { at: '2030-01-01T00:00:00.123Z', area: 'program_inventory' as ProgramHistoryArea, id: 'm' };
  const bounds = PROGRAM_HISTORY_AREAS.map((a) => boundFor(cur, a));
  assert(
    JSON.stringify(bounds) === JSON.stringify([{ op: 'le', at: AT }, { op: 'le', at: AT }, { op: 'row', at: AT, id: 'm' }, { op: 'lt', at: AT }, { op: 'lt', at: AT }]) && boundFor(null, 'register') === null,
    'HB3 a smaller area reads at <= the cursor, the same area (at, id) < the cursor, a larger area at < the cursor',
    bounds
  );
  const sorted = [{ at: '2030-01-01T00:00:01.000Z', id: 'b' }, { at: '2030-01-01T00:00:02.000Z', id: 'a' }, { at: '2030-01-01T00:00:01.000Z', id: 'c' }].sort(compareHistoryDesc).map((r) => r.id);
  assert(JSON.stringify(sorted) === JSON.stringify(['a', 'c', 'b']), 'HB4 newest first, then id descending', sorted);
  assert(
    inHistoryBound({ op: 'row', at: AT, id: 'm' }, AT, 'a') && !inHistoryBound({ op: 'row', at: AT, id: 'm' }, AT, 'm') && !inHistoryBound({ op: 'row', at: AT, id: 'm' }, AT, 'z') && inHistoryBound({ op: 'le', at: AT }, AT, 'z') && !inHistoryBound({ op: 'lt', at: AT }, AT, 'a') && inHistoryBound(null, AT, 'a'),
    'HB5 the memory twin agrees with the SQL fragments'
  );

  console.log('--- Cursor ---');
  const sample = { id: 'abc-123', area: 'register' as ProgramHistoryArea, at: AT };
  const back = parseHistoryCursor(historyCursorOf(sample));
  assert(back !== null && back.at === sample.at && back.area === sample.area && back.id === sample.id, 'HC1 a cursor round-trips', back);
  const bad = ['x', '2030-01-01T00:00:00Z|register|a', `${AT}|nope|a`, `${AT}|register|a b`, `${AT}|register|${'a'.repeat(65)}`, `${AT}|register`, `${AT}|register|a|b`, '2030-13-45T00:00:00.000Z|register|a'];
  assert(bad.every((b) => parseHistoryCursor(b) === null), 'HC2 malformed cursors are refused', bad.map((b) => parseHistoryCursor(b)));
  const q = (o: Record<string, unknown>) => parseProgramHistoryQuery(o);
  assert(JSON.stringify(q({})) === JSON.stringify({ ok: true, value: { limit: 50, area: null, before: null } }) && q({ limit: '100', area: 'vm_poam', before: historyCursorOf(sample) }).ok, 'HQ1 defaults are 50 / every area / no cursor; the limit 100 is accepted');
  assert([{ limit: '0' }, { limit: '101' }, { limit: 'abc' }, { limit: '' }, { limit: ['1', '2'] }, { area: 'nope' }, { area: '' }, { before: 'garbage' }, { before: { a: '1' } }].every((o) => !q(o).ok), 'HQ2 a bad limit, area or cursor, or a repeated parameter, is refused');

  console.log('--- Reduction: every kind keeps exactly its allowlist ---');
  const base = { id: 'e1', actor: 'Some Person', createdAt: AT };
  const cases: Array<{ name: string; area: ProgramHistoryArea; raw: Record<string, unknown>; keys: string[] }> = [];
  const dl = (action: string, keys: string[]) => cases.push({ name: `device_lifecycle/${action}`, area: 'device_lifecycle', raw: { ...base, action, lifecycleId: 'tc-past', draftId: 'd1', oldCount: 1, newCount: 2, noteSha256: 'a'.repeat(64), noteLength: 5, secret: MARK }, keys });
  dl('unmanaged_set', ['newCount', 'noteRecorded', 'oldCount']);
  dl('unmanaged_cleared', ['oldCount']);
  dl('draft_staged', ['newCount']);
  dl('draft_accepted', ['newCount']);
  dl('draft_dismissed', ['newCount']);
  const pi = (action: string, keys: string[], detail: Record<string, unknown> = {}) =>
    cases.push({ name: `program_inventory/${action}`, area: 'program_inventory', raw: { ...base, action, entityId: 'ent-1', detail: { ...detail, secret: MARK, evidenceId: MARK } }, keys });
  pi('tools_changed', ['addedCount', 'cuiLinksRemoved', 'forced', 'linksRemoved', 'removedCount'], { addedCount: 1, removedCount: 0, forced: true, linksRemoved: 2, cuiLinksRemoved: 1 });
  pi('controls_changed', ['addedCount', 'evidenceSourceChangedCount', 'removedCount'], { addedCount: 1 });
  pi('data_inventory_changed', ['categoriesAddedCount', 'categoriesRemovedCount', 'categoryCount', 'handlesEar', 'handlesEarChanged', 'handlesFci', 'handlesFciChanged', 'handlesItar', 'handlesItarChanged', 'toolRowCount', 'toolRowsChanged'], { categoriesAdded: ['a', 'b'], categoriesRemoved: [] });
  pi('vendor_document_linked', ['docKind'], { docKind: 'SOC2' });
  pi('vendor_document_unlinked', []);
  pi('document_membership_changed', ['addedCount', 'attachmentsRemoved', 'controlLinksRemoved', 'expectationsRemoved', 'forced', 'removedCount']);
  pi('document_controls_changed', ['addedCount', 'controlCount', 'removedCount']);
  pi('document_attachment_linked', ['primary']);
  pi('document_primary_changed', ['primary']);
  pi('document_attachment_unlinked', ['wasPrimary']);
  pi('document_expectation_changed', ['addedCount', 'documentCount', 'removedCount']);
  pi('assignment_changed', ['dueChanged', 'duty', 'fromKind', 'targetId', 'targetKind', 'toKind'], { targetKind: 'control', targetId: 'AC.L2-3.1.1', duty: 'OWNER', from: { kind: 'user', id: 'u1' }, to: null, due: { from: null, to: '2030-01-01' } });
  pi('sprs_goal_changed', ['newGoal', 'oldGoal'], { old: 80, new: 90 });
  pi('ssp_report_options_changed', ['offAfter', 'offBefore'], { old: ['a'], new: [] });
  pi('evidence_hash_mismatch', []);
  pi('evidence_file_checked', ['result'], { result: 'match' });
  cases.push({
    name: 'control_poam/entry_changed',
    area: 'control_poam',
    raw: { ...base, controlId: 'AC.L2-3.1.1', controlStatus: 'NOT_MET', oldScheduledCompletion: null, newScheduledCompletion: '2030-02-01', ownerChanged: true, resourcesChanged: false, planChanged: false, milestonesChanged: true, milestoneCount: 2, milestonesCompleted: 1, secret: MARK },
    keys: ['controlStatus', 'milestoneCount', 'milestonesChanged', 'milestonesCompleted', 'newScheduledCompletion', 'oldScheduledCompletion', 'ownerChanged', 'planChanged', 'resourcesChanged'],
  });
  cases.push({
    name: 'vm_poam/item_changed',
    area: 'vm_poam',
    raw: { ...base, itemId: 'item-1', source: 'human', oldStatus: 'OPEN', newStatus: 'IN_PROGRESS', oldScheduledCompletion: null, newScheduledCompletion: null, ownerChanged: false, mitigationChanged: true, milestonesChanged: false, milestoneCount: null, milestonesCompleted: null, runId: 'r1', secret: MARK },
    keys: ['milestoneCount', 'milestonesChanged', 'milestonesCompleted', 'mitigationChanged', 'newScheduledCompletion', 'newStatus', 'oldScheduledCompletion', 'oldStatus', 'ownerChanged', 'source'],
  });
  const reg = (entityKind: string, action: string, keys: string[], fields: Record<string, unknown> = {}) =>
    cases.push({ name: `register/${action}`, area: 'register', raw: { ...base, entityKind, entityId: 'ent-1', action, fields: { name: { sha256: 'b'.repeat(64), length: 4 }, secret: MARK, ...fields } }, keys });
  reg('tool', 'created', ['changedFields']);
  reg('vendor', 'updated', ['changedFields']);
  reg('document', 'deleted', ['changedFields']);
  reg('document', 'approved', ['changedFields', 'reviewedConfirmed'], { reviewedConfirmed: true });
  reg('document', 'status_changed', ['status', 'withdrawnApproval'], { status: 'RETIRED', withdrawnApproval: true });
  reg('order', 'order_changed', ['count'], { count: 3 });
  reg('team', 'members_changed', ['addedCount', 'removedCount'], { addedCount: 1, removedCount: 0 });
  for (const c of cases) {
    const r = reduceHistoryEvent(c.area, c.raw as never, true);
    assert(JSON.stringify(Object.keys(r.facts).sort()) === JSON.stringify(c.keys) && !JSON.stringify(r).includes('MARK') && !JSON.stringify(r).includes('sha256') && r.kind !== 'unknown', `HR1 ${c.name}: exactly its allowlist, no free text`, { keys: Object.keys(r.facts), r });
  }

  const unknownKind = reduceHistoryEvent('program_inventory', { ...base, action: 'future_thing', entityId: null, detail: { count: 3, text: 'hello world' } } as never, true);
  assert(unknownKind.kind === 'future_thing' && JSON.stringify(unknownKind.facts) === '{}' && unknownKind.subjectType === null, 'HR2 an unknown kind keeps no fact', unknownKind);
  assert(reduceHistoryEvent('program_inventory', { ...base, action: 'Bad Action!', entityId: null, detail: {} } as never, true).kind === 'unknown', 'HR3 a kind that is not lower_snake -> unknown');
  const spaced = reduceHistoryEvent('program_inventory', { ...base, action: 'vendor_document_linked', entityId: 'v1', detail: { docKind: 'has space' } } as never, true);
  assert(spaced.facts.docKind === null && spaced.subjectType === 'vendor' && spaced.subjectId === 'v1', 'HR4 a string fact with a space is null; the subject is the vendor', spaced);
  const odd = reduceHistoryEvent('program_inventory', { ...base, action: 'tools_changed', entityId: 'has a space', detail: { addedCount: 1.5, removedCount: Number.NaN, forced: 'has space', linksRemoved: 3 } } as never, true);
  assert(odd.facts.addedCount === null && odd.facts.removedCount === null && odd.facts.forced === null && odd.facts.linksRemoved === 3 && odd.subjectId === null, 'HR4 a non-integer number, NaN or a string with a space for a flag is null; an unsafe subject id is null', odd);
  const fields = { name: { sha256: 'c'.repeat(64), length: 5 }, annualCostCents: { sha256: 'd'.repeat(64), length: 6 }, origin: 'MANUAL' };
  const regRow = { ...base, entityKind: 'tool', entityId: 't1', action: 'updated', fields };
  assert(
    reduceHistoryEvent('register', regRow as never, false).facts.changedFields === 'name' && reduceHistoryEvent('register', regRow as never, true).facts.changedFields === 'annualCostCents,name',
    'HR5 the cost field name is left out for a reader without a write role, kept (sorted) for the others; origin is never a field'
  );
  const mismatch = reduceHistoryEvent('program_inventory', { ...base, action: 'evidence_hash_mismatch', entityId: 'AC.L1-3.1.1', detail: {} } as never, true);
  assert(mismatch.subjectType === 'control' && mismatch.subjectId === 'AC.L1-3.1.1' && JSON.stringify(mismatch.facts) === '{}', 'HR6 an upload hash mismatch names its control and keeps no fact', mismatch);
  const fileCheck = reduceHistoryEvent('program_inventory', { ...base, action: 'evidence_file_checked', entityId: 'AC.L1-3.1.1', detail: { result: 'mismatch', fileName: MARK, hash: 'a'.repeat(64) } } as never, true);
  assert(fileCheck.subjectType === 'control' && fileCheck.subjectId === 'AC.L1-3.1.1' && JSON.stringify(fileCheck.facts) === '{"result":"mismatch"}', 'HR7 an evidence file check names its control and keeps the result only', fileCheck);

  const exported = reduceHistoryEvent('program_inventory', { ...base, action: 'document_exported', entityId: null, detail: { docKind: 'POAM', format: 'csv', fileName: 'report.csv' } } as never, true);
  assert(exported.subjectType === null && JSON.stringify(exported.facts) === '{"docKind":"POAM","format":"csv"}' && !JSON.stringify(exported).includes('report'), 'HR8 a document export keeps the kind and the format only, never a file name', exported);

  console.log('--- The body of an export record (#423) ---');
  const pairs = DOCUMENT_EXPORT_KINDS.flatMap((kind) => DOCUMENT_EXPORT_FORMATS.map((format) => ({ kind, format })));
  assert(pairs.length === DOCUMENT_EXPORT_KINDS.length * DOCUMENT_EXPORT_FORMATS.length && pairs.every((p) => JSON.stringify(parseDocumentExport({ ...p })) === JSON.stringify(p)), 'DE1 every kind with every format is accepted');
  const refused: unknown[] = [{ kind: 'POAM' }, { format: 'csv' }, { kind: 'POAM', format: 'csv', fileName: 'x' }, { kind: 'NOPE', format: 'csv' }, { kind: 'POAM', format: 'exe' }, ['POAM', 'csv'], null, 'POAM', { kind: 'poam', format: 'csv' }];
  assert(refused.every((b) => parseDocumentExport(b) === null), 'DE2 a missing or extra key, an unknown or lowercase value, an array, null and a string are refused', refused.filter((b) => parseDocumentExport(b) !== null));

  console.log('--- Memory store: merge and paging ---');
  const T = 'tenant_hist_unit';
  const P = 'program_hist_unit';
  const scope = { tenantId: T, programId: P };
  const same = '2031-05-05T05:05:05.555Z';
  for (let i = 0; i < 3; i++) {
    memoryPoamEvents.push({
      id: `vm-ev-${i}`, itemId: `item-${i % 2}`, source: 'human', actor: 'a', oldStatus: null, newStatus: 'OPEN', oldScheduledCompletion: null, newScheduledCompletion: null, ownerChanged: false, mitigationChanged: false,
      milestonesChanged: false, milestoneCount: null, milestonesCompleted: null, runId: null, createdAt: same, tenantId: T, programId: P,
    });
  }
  memoryPoamEvents.push({
    id: 'vm-other-program', itemId: 'x', source: 'system', actor: 'a', oldStatus: null, newStatus: 'OPEN', oldScheduledCompletion: null, newScheduledCompletion: null, ownerChanged: false, mitigationChanged: false,
    milestonesChanged: false, milestoneCount: null, milestonesCompleted: null, runId: null, createdAt: same, tenantId: T, programId: 'program_hist_other',
  });
  const who = { actor: 'Unit Tester', userId: 'u_unit' };
  await writeControlPoam(scope, 'AC.L2-3.1.1', { owner: 'OWNER-MARK-373', scheduledCompletion: '2031-06-01' }, who, { expectedUpdatedAt: null });
  const cp = await writeControlPoam(scope, 'AC.L2-3.1.2', { scheduledCompletion: '2031-06-02' }, who, { expectedUpdatedAt: null });
  __pushProgramInventoryEventForMemory(scope, 'tools_changed', null, who, { addedCount: 1, removedCount: 0 });
  __pushProgramInventoryEventForMemory(scope, 'sprs_goal_changed', null, who, { old: null, new: 88 });
  pushMemoryInventoryEvent(T, 'tool', 'tool-1', 'created', who, { name: { sha256: 'e'.repeat(64), length: 3 }, origin: 'MANUAL' });
  pushMemoryInventoryEvent(T, 'tool', 'tool-1', 'updated', who, { annualCostCents: { sha256: 'f'.repeat(64), length: 3 } });
  assert(cp.changed, 'setup: the control POA&M writes made events');

  const opts = (o: Partial<{ area: ProgramHistoryArea | null; limit: number; before: string | null }> = {}) => ({ area: null, limit: 100, before: null, canSeeCost: true, ...o });
  const full = await readProgramHistory(scope, opts());
  const fullIds = full.events.map((e) => e.id);
  assert(full.events.length === 9 && full.nextBefore === null && new Set(fullIds).size === 9, 'HM1 one read of 3 vm + 2 control + 2 program inventory + 2 register events (not the other program)', full.events.map((e) => [e.area, e.id]));
  const ordered = full.events.every((e, i) => i === 0 || e.at < full.events[i - 1].at || (e.at === full.events[i - 1].at && (e.area < full.events[i - 1].area || (e.area === full.events[i - 1].area && e.id < full.events[i - 1].id))));
  assert(ordered, 'HM1 the page is newest first, then area, then id, all descending');
  const walked: string[] = [];
  let before: string | null = null;
  let pages = 0;
  do {
    const page = await readProgramHistory(scope, opts({ limit: 1, before }));
    walked.push(...page.events.map((e) => e.id));
    before = page.nextBefore;
    pages++;
  } while (before !== null && pages < 30);
  assert(JSON.stringify(walked) === JSON.stringify(fullIds) && pages === 9, 'HM1 limit 1 through nextBefore returns the same id sequence, no duplicate, ends with null', { walked, fullIds });
  const walked4: string[] = [];
  before = null;
  do {
    const page = await readProgramHistory(scope, opts({ limit: 4, before }));
    walked4.push(...page.events.map((e) => e.id));
    before = page.nextBefore;
  } while (before !== null && walked4.length < 40);
  assert(JSON.stringify(walked4) === JSON.stringify(fullIds), 'HM1 limit 4 pages give the same sequence');
  const vmOnly = await readProgramHistory(scope, opts({ area: 'vm_poam' }));
  assert(vmOnly.events.length === memoryPoamEvents.filter((e) => e.programId === P).length && vmOnly.events.every((e) => e.area === 'vm_poam'), 'HM2 area=vm_poam returns only that area', vmOnly.events.length);
  const noCost = await readProgramHistory(scope, opts({ area: 'register', canSeeCost: false }));
  const costed = await readProgramHistory(scope, opts({ area: 'register' }));
  assert(JSON.stringify(noCost).includes('annualCostCents') === false && JSON.stringify(costed).includes('annualCostCents') && !JSON.stringify(full).includes('OWNER-MARK-373'), 'HM3 the cost field is left out without a write role, and no free text from the POA&M write reaches a row');
  const other = await readProgramHistory({ tenantId: 'tenant_hist_none', programId: 'program_hist_none' }, opts());
  assert(other.events.length === 0 && other.nextBefore === null, 'HM4 another tenant and program read nothing');

  console.log('\n================================================================');
  console.log(`📊 TEST RESULTS: ${passed} / ${total} TESTS PASSED (${Math.round((passed / total) * 100)}%)`);
  console.log('================================================================\n');
  process.exitCode = passed === total ? 0 : 1;
}

run().catch((err) => {
  console.error('Unexpected test error:', err);
  process.exitCode = 1;
});
