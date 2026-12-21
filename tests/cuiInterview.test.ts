import fs from 'fs';
import path from 'path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CUI_CATEGORY_ID_PATTERN, type CuiRegistry } from '../src/data/cui/cuiRegistry';
import { CUI_INTERVIEW_META, CUI_INTERVIEW_QUESTIONS } from '../src/data/cui/cuiInterviewQuestions';
import {
  CUI_INTERVIEW_TEXT,
  answeredCount,
  exportQuestionNote,
  initialInterviewAnswers,
  interviewAddLabel,
  interviewCountText,
  interviewEmptyText,
  interviewFrameworkNote,
  interviewProgressText,
  interviewSuggestions,
  pickedIds,
  type CuiInterviewAnswers,
} from '../src/data/cui/cuiInterview';
import { EXPORT_CONTROLLED_CATEGORY_ID, SSP_INVENTORY_TEXT, addCategories, interviewAddedText } from '../src/data/ssp/sspInventoryView';
import { SspDataInventorySection } from '../src/components/ssp/SspDataInventorySection';
import { CuiInterviewBody } from '../src/components/ssp/CuiInterviewDialog';
import type { DataInventoryRecord } from '../src/types/inventory';

/**
 * #369: the questions that suggest CUI categories in SSP section 1.4. The question data is checked against the shipped registry, the logic is pure,
 * the section and the dialog body are rendered on the server (the dialog shell portals to document.body, so its wiring is pinned in the source).
 * Pure test: no server, no browser, no timers. Nothing here requires CUI_INTERVIEW_META.reviewed to be true.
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

const read = (rel: string): string => fs.readFileSync(path.join(process.cwd(), rel), 'utf8').replace(/\r\n/g, '\n');
const count = (text: string, needle: string): number => text.split(needle).length - 1;
const noop = () => undefined;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');

const registry = JSON.parse(read('src/data/cui/cuiRegistry.json')) as CuiRegistry;
const blank = (): DataInventoryRecord => ({ handlesFci: null, handlesItar: null, handlesEar: null, categories: [], updatedAt: null, updatedBy: null });
const withCategory = (id: string, rows: { toolId: string; stores: boolean; processes: boolean; transmits: boolean }[] = []): DataInventoryRecord => ({ ...blank(), categories: [{ categoryId: id, tools: rows }] });
const Q = CUI_INTERVIEW_QUESTIONS;
const qById = (id: string) => Q.find((q) => q.id === id)!;
const exportQ = Q.find((q) => q.prefill === 'itar_or_ear')!;
const ids = (r: { suggestions: { categoryId: string }[] }) => r.suggestions.map((s) => s.categoryId);

console.log('\n🧭 CUI category questions (#369)');

// ---------------------------------------------------------------- the question data
console.log('--- Question data ---');
const allRules = Q.flatMap((q) => q.suggests.map((r) => ({ q, r })));
const texts = Q.flatMap((q) => [q.id, q.prompt, q.help, q.checkWith, q.source, ...q.suggests.map((r) => r.reason)]);
assert(new Set(Q.map((q) => q.id)).size === Q.length && Q.every((q) => /^[a-z][a-z0-9-]+$/.test(q.id)), 'CI1 question ids are unique kebab-case');
assert(Q.every((q) => q.prompt.endsWith('?')), 'CI1b every prompt ends with a question mark');
assert(Q.every((q) => [q.help, q.checkWith, q.source].every((t) => t.length > 0 && t === t.trim()) && q.suggests.length > 0 && q.suggests.every((r) => r.reason.length > 0 && r.reason === r.reason.trim())), 'CI1c help, checkWith, source and every reason are present and trimmed');
assert(Q.length >= 8 && Q.length <= 14, 'CI1d between 8 and 14 questions', Q.length);
assert(Q.every((q) => new Set(q.suggests.map((r) => r.categoryId)).size === q.suggests.length), 'CI1e no question repeats a category');
assert(texts.every((t) => !/http|<|&\w+;/.test(t)), 'CI1f no link, markup or entity in any text');
const known = new Set(registry.categories.map((c) => c.id));
const missing = allRules.map((x) => x.r.categoryId).filter((id) => !known.has(id));
assert(missing.length === 0, 'CI2 every mapped category exists in the registry', missing);
assert(allRules.every((x) => CUI_CATEGORY_ID_PATTERN.test(x.r.categoryId)), 'CI2b every mapped id has the registry id shape');
const tierOf = (qid: string, cat: string) => qById(qid).suggests.find((r) => r.categoryId === cat)?.tier;
assert(tierOf('dod-installation-security', 'PHYS') === 'check' && tierOf('personal-information-for-government', 'CONTRACT') === 'check' && tierOf('foreign-government-nato', 'INTL') === 'check', 'CI2c PHYS, CONTRACT and INTL are only ever worth checking');
const union = new Set(allRules.map((x) => x.r.categoryId));
assert(['CTI', 'EXPT', 'DCRIT', 'NNPI', 'PRVCY', 'PERS', 'SSEL', 'PROCURE', 'PROPIN'].every((id) => union.has(id)), 'CI3 the main categories are covered');
assert(Q.filter((q) => q.prefill === 'itar_or_ear').length === 1 && exportQ.suggests.some((r) => r.categoryId === EXPORT_CONTROLLED_CATEGORY_ID && (r.tier ?? 'suggest') === 'suggest'), 'CI4 exactly one question is linked to ITAR / EAR and it suggests Export Controlled');
assert(typeof CUI_INTERVIEW_META.reviewed === 'boolean', 'CI4b the sign-off marker exists (its value is not pinned)');

// ---------------------------------------------------------------- suggestions
console.log('--- Suggestions ---');
const allNo: CuiInterviewAnswers = Object.fromEntries(Q.map((q) => [q.id, 'no' as const]));
const none = { suggestions: [], alreadySelected: [] };
assert(JSON.stringify(interviewSuggestions(allNo, blank(), registry)) === JSON.stringify(none) && JSON.stringify(interviewSuggestions({}, blank(), registry)) === JSON.stringify(none), 'CI5 No answers and no answers suggest nothing');
const drawings = interviewSuggestions({ 'drawings-from-customer': 'yes' }, blank(), registry);
const drawingsRules = qById('drawings-from-customer').suggests;
const cti = drawings.suggestions.find((s) => s.categoryId === 'CTI');
assert(JSON.stringify(ids(drawings)) === JSON.stringify(drawingsRules.map((r) => r.categoryId)), 'CI6 a Yes gives the question\'s categories in rule order');
assert(cti?.tier === 'suggest' && cti.reasons.length === 1 && drawings.suggestions.find((s) => s.categoryId === 'EXPT')?.tier === 'check', 'CI6b the direct category is suggested, the other only worth checking');
const merged = interviewSuggestions({ 'drawings-from-customer': 'yes', 'technical-data-you-create': 'unsure' }, blank(), registry).suggestions.filter((s) => s.categoryId === 'CTI');
assert(merged.length === 1 && merged[0].tier === 'suggest' && merged[0].reasons.length === 2 && merged[0].reasons[0].questionId === 'drawings-from-customer' && merged[0].reasons[1].questionId === 'technical-data-you-create', 'CI7 two questions reaching one category give one entry with both reasons, in question order');
const unsure = interviewSuggestions({ 'technical-data-you-create': 'unsure' }, blank(), registry);
assert(unsure.suggestions.length === 1 && unsure.suggestions[0].categoryId === 'CTI' && unsure.suggestions[0].tier === 'check', 'CI8 Not sure lists the category as worth checking');
const already = interviewSuggestions({ 'drawings-from-customer': 'yes' }, withCategory('CTI'), registry);
assert(!ids(already).includes('CTI') && JSON.stringify(already.alreadySelected) === JSON.stringify(['CTI']), 'CI9 a category already in the inventory is not suggested again');
const bogus = [{ id: 'bogus', prompt: 'Bogus?', help: 'h', checkWith: 'c', source: 's', suggests: [{ categoryId: 'NOPE', reason: 'r' }] }];
assert(interviewSuggestions({ bogus: 'yes' }, blank(), registry, bogus).suggestions.length === 0, 'CI10 an id the registry lacks is dropped');
const allYes: CuiInterviewAnswers = Object.fromEntries(Q.map((q) => [q.id, 'yes' as const]));
const order = [...new Set(allRules.map((x) => x.r.categoryId))];
const everything = interviewSuggestions(allYes, blank(), registry);
assert(JSON.stringify(ids(everything)) === JSON.stringify(order) && everything.suggestions.length === union.size, 'CI11 every question Yes gives each category once, in first-appearance order');
assert(JSON.stringify(initialInterviewAnswers({ handlesItar: true, handlesEar: null })) === JSON.stringify({ [exportQ.id]: 'yes' })
  && JSON.stringify(initialInterviewAnswers({ handlesItar: null, handlesEar: true })) === JSON.stringify({ [exportQ.id]: 'yes' })
  && Object.keys(initialInterviewAnswers({ handlesItar: false, handlesEar: false })).length === 0
  && Object.keys(initialInterviewAnswers({ handlesItar: null, handlesEar: null })).length === 0, 'CI12 the export question starts Yes only when ITAR or EAR is answered Yes');

// ---------------------------------------------------------------- addCategories
console.log('--- Adding several categories ---');
const two = addCategories(blank(), ['CTI', 'EXPT']);
assert(JSON.stringify(two.categories) === JSON.stringify([{ categoryId: 'CTI', tools: [] }, { categoryId: 'EXPT', tools: [] }]), 'CI13 adds each category with no tools, in order');
const held = withCategory('CTI', [{ toolId: 'a', stores: true, processes: false, transmits: false }]);
assert(addCategories(held, ['CTI']) === held && addCategories(held, []) === held, 'CI13b a category already held (with its tool rows) leaves the record as it is');
const flagged = addCategories({ ...blank(), handlesItar: true, handlesFci: false }, ['CTI']);
assert(flagged.handlesItar === true && flagged.handlesFci === false && flagged.handlesEar === null, 'CI13c the yes / no answers are untouched');

// ---------------------------------------------------------------- purity
console.log('--- Source pins: data modules ---');
const qSrc = read('src/data/cui/cuiInterviewQuestions.ts');
const logicSrc = read('src/data/cui/cuiInterview.ts');
for (const [name, text] of [['cuiInterviewQuestions.ts', qSrc], ['cuiInterview.ts', logicSrc]] as const) {
  assert(!/cuiRegistry\.json/.test(text) && !/console\.|localStorage|sessionStorage|indexedDB|fetch\(|dangerouslySetInnerHTML/.test(text) && !text.includes("from 'react'") && !/(services|context)\//.test(text), `CI14 ${name} is pure: no registry file, storage, network, logging, React or services`);
  assert(!/\bprogramSummary\b|\bprogramOf\b|\bTenantProgram\b/.test(text), `CI14b ${name} uses no tenant program helper`);
}
assert(!/^import (?!type)/m.test(qSrc), 'CI14c the question file has no non-type import');
assert(!/REVIEW:/.test(qSrc) && !qSrc.includes('(verify)') && (CUI_INTERVIEW_META.reviewed === false || /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(CUI_INTERVIEW_META.reviewedOn ?? '')), 'CI14d no reviewer marks are shipped, and a sign-off carries its date');

// ---------------------------------------------------------------- the section
console.log('--- Section 1.4 ---');
const dataProps = (over: Record<string, unknown> = {}) => ({
  framework: 'CMMC_L2',
  data: { status: 'ready' as const, record: blank(), saving: false, saveError: null },
  editable: true, registry, registryStatus: 'ready' as const, boundaryTools: [{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }],
  section: undefined, onChange: noop, onReload: noop, onRetryRegistry: noop, onOpenRegister: noop, ...over,
});
const diHtml = (over?: Record<string, unknown>) => renderToStaticMarkup(React.createElement(SspDataInventorySection, dataProps(over) as never));
const di = diHtml();
assert(di.includes(SSP_INVENTORY_TEXT.interviewOpen) && di.includes(esc(SSP_INVENTORY_TEXT.interviewHint)) && di.includes('aria-haspopup="dialog"') && di.includes('Add CUI categories'), 'CI16 an editor sees the trigger next to the category picker, with its hint');
assert(!diHtml({ editable: false }).includes(SSP_INVENTORY_TEXT.interviewOpen), 'CI16b read-only: no trigger');
assert(!diHtml({ registry: null, registryStatus: 'error' }).includes(SSP_INVENTORY_TEXT.interviewOpen), 'CI16c registry not loaded: no trigger');
assert(!diHtml({ editable: false, data: { status: 'unsupported', record: blank(), saving: false, saveError: null } }).includes(SSP_INVENTORY_TEXT.interviewOpen), 'CI16d browser-only organization: no trigger');
assert(!di.includes('role="dialog"') && count(di, '<fieldset') === 3 && count(di, 'type="radio"') === 9, 'CI17 closed: no dialog, still the 3 section questions and 9 radios');
const dataSrc = read('src/components/ssp/SspDataInventorySection.tsx');
const openerAt = dataSrc.indexOf('{editable && registry && (');
const mountAt = dataSrc.indexOf('<DeferredMount when={interviewOpen}>');
assert(dataSrc.includes('addCategories(record, ids)') && dataSrc.includes("lazyScreen(() => import('./CuiInterviewDialog')") && dataSrc.includes('onClose={closeInterview}') && openerAt >= 0 && mountAt > openerAt, 'CI18 the dialog loads on demand, inside the editable block, and adds through one record');
assert(!/^import .*CuiInterviewDialog/m.test(dataSrc), 'CI18b the section never imports the dialog statically');
assert(dataSrc.includes("from './DesignationPill'") && !dataSrc.includes('const PILL'), 'CI18c the section uses the shared designation pill');
assert(read('src/components/ssp/DesignationPill.tsx').includes('designationView('), 'CI18d the pill file holds the designation view');

// ---------------------------------------------------------------- the wording helpers
console.log('--- Dialog helpers ---');
const sample = [{ categoryId: 'CTI', tier: 'suggest' as const, reasons: [] }, { categoryId: 'EXPT', tier: 'check' as const, reasons: [] }];
assert(JSON.stringify(pickedIds(sample, {})) === '["CTI"]' && JSON.stringify(pickedIds(sample, { EXPT: true })) === '["CTI","EXPT"]' && pickedIds(sample, { CTI: false }).length === 0 && JSON.stringify(pickedIds(sample, { NOPE: true })) === '["CTI"]', 'CI19 a Yes suggestion is ticked, a worth-checking one is not, and a person\'s choice wins');
assert(interviewAddLabel(0) === 'Add categories' && interviewAddLabel(1) === 'Add 1 category' && interviewAddLabel(3) === 'Add 3 categories', 'CI20 the Add button names the count');
assert(interviewCountText(0, 0) === CUI_INTERVIEW_TEXT.countNone && interviewCountText(3, 2) === '2 of 3 categories ticked to add.' && interviewCountText(1, 1) === '1 of 1 category ticked to add.', 'CI20b the count line');
assert(interviewProgressText(2, 14) === '2 of 14 questions answered.' && answeredCount({ [Q[0].id]: 'no', bogus: 'yes' } as never) === 1, 'CI20c the progress line counts questions only');
assert(interviewAddedText(['CTI', 'EXPT']).startsWith('Added 2 CUI categories: CTI, EXPT.') && interviewAddedText(['CTI']).includes('1 CUI category: CTI.') && interviewAddedText([]) === 'No categories were added.', 'CI20d the announcement after Add lists ids only');
assert(interviewEmptyText(0, none) === CUI_INTERVIEW_TEXT.emptyNotStarted && interviewEmptyText(Q.length, interviewSuggestions(allNo, blank(), registry)) === CUI_INTERVIEW_TEXT.emptyNone, 'CI21 the empty text says whether nothing is answered or nothing applies');
const exportYes = { [exportQ.id]: 'yes' as const };
assert(interviewEmptyText(1, interviewSuggestions(exportYes, withCategory('EXPT'), registry)) === CUI_INTERVIEW_TEXT.emptyAllSelected && interviewEmptyText(1, drawings) === null, 'CI21b everything already selected says so; a non-empty list has no empty text');
const flags = (itar: boolean | null, ear: boolean | null) => ({ handlesItar: itar, handlesEar: ear });
const note = (a: 'yes' | 'no' | 'unsure' | undefined, itar: boolean | null, ear: boolean | null) => exportQuestionNote({ prefill: 'itar_or_ear' }, a, flags(itar, ear));
assert(note('yes', true, null) === 'matches' && note('yes', null, true) === 'matches' && note('yes', null, null) === 'answerFlags' && note('yes', false, null) === 'answerFlags' && note('yes', false, false) === 'conflict', 'CI22 a Yes is compared with the 1.4 answers');
assert(note('no', true, null) === 'conflict' && note('no', null, null) === null && note('unsure', true, null) === null && note(undefined, true, true) === null && exportQuestionNote({}, 'yes', flags(true, true)) === null, 'CI22b a No, Not sure or other question gets no note');
assert(interviewFrameworkNote('CMMC_L1') === CUI_INTERVIEW_TEXT.l1Note && interviewFrameworkNote('CMMC_L2') === null && interviewFrameworkNote('NIST_800_171_R3') === null, 'CI22c the Level 1 note is for Level 1 only');

// ---------------------------------------------------------------- the dialog body
console.log('--- Dialog body ---');
const body = (answers: CuiInterviewAnswers, record: DataInventoryRecord = blank(), framework = 'CMMC_L2') => {
  const result = interviewSuggestions(answers, record, registry);
  return renderToStaticMarkup(React.createElement(CuiInterviewBody, {
    introId: 'i', answers, picked: pickedIds(result.suggestions, {}), result, record, registry, framework, onAnswer: noop, onTick: noop,
  }));
};
const b0 = body({});
assert(count(b0, '<fieldset') === Q.length && count(b0, 'type="radio"') === Q.length * 3 && Q.every((q) => b0.includes(esc(q.prompt))), 'CI23 one fieldset per question, three radios each, every prompt shown');
assert(b0.includes(CUI_INTERVIEW_TEXT.emptyNotStarted) && !b0.includes('checked=""') && count(b0, 'aria-describedby=') >= Q.length && b0.includes('Not sure') && !b0.includes(esc(CUI_INTERVIEW_TEXT.l1Note)), 'CI23b nothing answered: nothing ticked, the empty text, no Level 1 note');
const b1 = body({ 'drawings-from-customer': 'yes' });
assert(b1.includes('Controlled Technical Information') && b1.includes('Specified') && b1.includes(CUI_INTERVIEW_TEXT.suggestedHeading) && b1.includes(CUI_INTERVIEW_TEXT.checkHeading) && b1.includes(esc(drawingsRules[0].reason)), 'CI24 a Yes shows the category with its designation and its reason');
assert(count(b1, 'checked=""') === 2 && b1.includes('border-dashed'), 'CI24b the Yes suggestion is ticked, the worth-checking one is not and looks different');
const b2 = body({ 'drawings-from-customer': 'unsure' });
assert(b2.includes(CUI_INTERVIEW_TEXT.whereToLook) && b2.includes(esc(qById('drawings-from-customer').checkWith)) && count(b2, 'checked=""') === 1, 'CI25 Not sure shows where to look and ticks nothing');
const b3 = body({ 'drawings-from-customer': 'yes' }, withCategory('CTI'));
assert(b3.includes(CUI_INTERVIEW_TEXT.alreadyHeading) && count(b3, 'type="checkbox"') === 1, 'CI26 a category already held is listed as such and not offered again');
assert(body({}, blank(), 'CMMC_L1').includes(esc(CUI_INTERVIEW_TEXT.l1Note)) && body({}, blank(), 'CMMC_L1').includes('role="note"'), 'CI26b the Level 1 note shows on Level 1');
assert(body(initialInterviewAnswers({ handlesItar: true, handlesEar: null }), { ...blank(), handlesItar: true }).includes(esc(CUI_INTERVIEW_TEXT.exportNotes.matches)), 'CI26c an ITAR Yes in 1.4 pre-answers the export question and says so');
assert(body(exportYes).includes(esc(CUI_INTERVIEW_TEXT.exportNotes.answerFlags)), 'CI26d a Yes with ITAR and EAR unanswered points back to 1.4');

// ---------------------------------------------------------------- the dialog shell
console.log('--- Source pins: dialog ---');
const dlg = read('src/components/ssp/CuiInterviewDialog.tsx');
const overlayAt = dlg.indexOf('<DialogOverlay');
assert(overlayAt >= 0 && dlg.slice(overlayAt, overlayAt + 900).includes('max-h-[85vh]'), 'CI27 the panel is capped at 85vh inside the overlay');
assert(['<DialogTitle', 'aria-describedby={introId}', 'role="status"', 'aria-live="polite"', 'onAdd(picked)', 'disabled={picked.length === 0}', 'CUI_INTERVIEW_META.reviewed', '<legend', 'htmlFor={inputId}', 'min-h-[44px]'].every((s) => dlg.includes(s)), 'CI27b title, description, live count, Add only with a pick, draft marker, legends, labels and touch targets');
assert(!/dangerouslySetInnerHTML|console\.|localStorage|sessionStorage|fetch\(|ApiClient|<a |Tenant Owner or MSP Admin|cuiRegistry\.json/.test(dlg), 'CI27c the dialog logs nothing, stores nothing, sends nothing and has no links or raw HTML');
assert(!/<DialogOverlay[^>]*(onClick|onMouseDown|onPointerDown)/.test(dlg), 'CI27d the overlay has no click handler of its own, so a click on the backdrop does not close it');

console.log('\n================================================================');
console.log(`📊 TEST RESULTS: ${passed} / ${total} TESTS PASSED (${Math.round((passed / total) * 100)}%)`);
console.log('================================================================\n');
process.exit(passed === total ? 0 : 1);
