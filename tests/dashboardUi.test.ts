import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'fs';
import path from 'path';
import {
  GOAL_RANGE_TEXT,
  goalGapText,
  heroBarLabel,
  overdueText,
  parseGoalInput,
  poamSourceText,
  scalePosition,
  sprsGoalErrorMessage,
  undatedText,
  utcToday,
} from '../src/data/dashboard/dashboardUiView';
import { domainChartRows, domainChartSummary } from '../src/data/dashboard/domainChart';
import { sprsGoalView } from '../src/data/dashboard/sprsGoal';
import { computeDomainStats } from '../src/data/frameworks/domainStats';
import { SprsGoalCard } from '../src/components/dashboard/SprsGoalCard';
import { PoamTargetCard } from '../src/components/dashboard/PoamTargetCard';
import { DomainStatusChart } from '../src/components/dashboard/DomainStatusChart';
import { AttentionCard } from '../src/components/dashboard/AttentionCard';
import { ATTENTION_CARD_TEXT, attentionFailedText, attentionQueueLoad, attentionRetryPlan, attentionRowName, attentionScopeText } from '../src/data/dashboard/attentionUiView';
import { ATTENTION_LABELS, ATTENTION_ROW_IDS, ATTENTION_SCOPES, ATTENTION_TARGETS, attentionCard } from '../src/data/dashboard/attentionView';
import type { AttentionCardView, AttentionInput, AttentionRow, AttentionRowId, AttentionTone } from '../src/data/dashboard/attentionView';
import { InheritanceBreakdownSection } from '../src/components/dashboard/InheritanceBreakdownSection';
import { inheritanceView } from '../src/data/dashboard/inheritanceView';
import type { InheritanceCounts } from '../src/data/dashboard/inheritanceBreakdown';
import type { SprsScoreResult } from '../src/types/audit';
import type { PoamTargetSummary, ProgramSummary } from '../src/types/programSummary';
import type { ReviewQueueResponse } from '../src/types/reviewQueue';

/**
 * #252: the goal and deadline cards and the status-per-domain chart; #366: the attention card's text, retry plan and wiring. The field parsing and the texts, the three components rendered without a
 * browser, and the source rules (no storage, console or raw HTML; the screen keeps its existing pins).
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

console.log('\n--- DU1: parseGoalInput ---');
{
  const v = (s: string) => parseGoalInput(s);
  assert(JSON.stringify(v('')) === JSON.stringify({ ok: true, value: null }) && JSON.stringify(v('   ')) === JSON.stringify({ ok: true, value: null }), 'DU1 empty means no goal');
  assert(JSON.stringify(v('88')) === JSON.stringify({ ok: true, value: 88 }), 'DU1 88');
  assert(JSON.stringify(v('-203')) === JSON.stringify({ ok: true, value: -203 }), 'DU1 -203');
  assert(JSON.stringify(v('−50')) === JSON.stringify({ ok: true, value: -50 }), 'DU1 a typed minus sign');
  assert(JSON.stringify(v(' 12 ')) === JSON.stringify({ ok: true, value: 12 }), 'DU1 spaces around');
  assert(JSON.stringify(v('110')) === JSON.stringify({ ok: true, value: 110 }), 'DU1 110');
  for (const bad of ['111', '1.5', '1e2', 'abc', '-204', '1 2', '+5', '1000']) assert(v(bad).ok === false, `DU1 ${JSON.stringify(bad)} is refused`);
}

console.log('\n--- DU2: sprsGoalErrorMessage ---');
{
  const a = sprsGoalErrorMessage({ status: 400, reason: 'invalid_sprs_goal' });
  const b = sprsGoalErrorMessage({ status: 409, reason: 'program_archived' });
  const c = sprsGoalErrorMessage({ status: 403 });
  const d = sprsGoalErrorMessage(new Error('MARK'));
  assert(a === 'Enter a whole number from −203 to 110.' && a === GOAL_RANGE_TEXT, 'DU2 invalid goal', a);
  assert(b === 'This program is archived. Restore it to change the goal.', 'DU2 archived', b);
  assert(c === 'Only a Tenant Owner or Admin can change the goal.', 'DU2 403', c);
  assert(d === 'The goal was not saved. Try again.', 'DU2 anything else', d);
  assert(![a, b, c, d].some((x) => x.includes('MARK')), 'DU2 nothing is echoed');
  assert(sprsGoalErrorMessage(null) === d && sprsGoalErrorMessage('x') === d, 'DU2 a non-object error');
}

console.log('\n--- DU3 / DU4: counts and scale ---');
{
  assert(undatedText(1) === '1 entry has no date' && undatedText(3) === '3 entries have no date', 'DU3 undated text');
  assert(overdueText(2) === '2 overdue', 'DU3 overdue text');
  assert(poamSourceText('control') === "Latest date is on a control's POA&M entry" && poamSourceText('vulnerability') === 'Latest date is on a vulnerability POA&M item' && poamSourceText(null) === null, 'DU3 source text');
  assert(scalePosition(-203) === 0 && scalePosition(110) === 100 && scalePosition(0) === (203 / 313) * 100, 'DU4 scale ends and zero');
  assert(scalePosition(500) === 100 && scalePosition(-500) === 0, 'DU4 clamped');
  assert(utcToday(Date.UTC(2027, 5, 30, 23, 59, 59)) === '2027-06-30', 'DU4 the UTC day');
  assert(heroBarLabel({ met: 1, inProgress: 2, notMet: 3, notStarted: 4, total: 10 }) === '1 met, 2 in progress, 3 not met, 4 not started, of 10 controls', 'DU4 hero bar label');
  const scored = sprsGoalView({ score: 88, scoreStatus: 'SCORED' }, null);
  assert(goalGapText(scored.text) === '22 points to goal', 'DU4 the goal line without its lead', goalGapText(scored.text));
  assert(goalGapText(sprsGoalView({ score: null, scoreStatus: 'NOT_SCORED' }, 90).text) === 'Not scored: SSP required', 'DU4 not scored');
}

const sprs = (over: Partial<SprsScoreResult> = {}): SprsScoreResult => ({
  score: 88, scoreStatus: 'SCORED', sspGaps: [], maxScore: 110, totalControls: 110, metCount: 100, inProgressCount: 5, notMetCount: 3, notStartedCount: 2,
  totalDeductions: 22, deductionsByWeight: { fivePoint: [], threePoint: [], onePoint: [] }, completionPercentage: 90, ...over,
} as SprsScoreResult);

console.log('\n--- DU5: SprsGoalCard ---');
{
  const card = (p: Record<string, unknown>) => renderToStaticMarkup(React.createElement(SprsGoalCard, { sprs: sprs(), goal: 100, canEditGoal: true, lockedReason: null, onSave: async () => {}, ...p }));
  const ro = card({ canEditGoal: false });
  assert(!ro.includes('Edit goal') && ro.includes('Set by a Tenant Owner or Admin.'), 'DU5 read-only: no Edit, the reason');
  assert(card({ canEditGoal: false, lockedReason: 'This program is archived. Restore it to change the goal.' }).includes('This program is archived.'), 'DU5 a given reason shows');
  const def = card({ goal: null });
  assert(def.includes('Default') && def.includes('No goal set'), 'DU5 the default is marked', def.slice(0, 80));
  assert(card({ sprs: sprs({ score: null, scoreStatus: 'NOT_SCORED' }) }).includes('Not scored'), 'DU5 not scored');
  const ed = card({});
  assert(ed.includes('Edit goal') && ed.includes('aria-expanded="false"') && ed.includes('12 points to goal'), 'DU5 an editor sees Edit goal and the gap', ed);
  assert(ed.includes('role="status"') && ed.includes('aria-labelledby'), 'DU5 a labelled section with a status region');
  assert(ed.includes('<dl') && ed.includes('<dt'), 'DU5 current and goal as a description list');
}

console.log('\n--- DU6: PoamTargetCard ---');
{
  const sum = (over: Partial<PoamTargetSummary> = {}): PoamTargetSummary => ({ openCount: 5, datedCount: 2, undatedCount: 3, latestDate: '2027-06-30', latestSource: 'control', overdueCount: 2, ...over });
  const card = (p: Record<string, unknown>) => renderToStaticMarkup(React.createElement(PoamTargetCard, { status: 'ready', summary: sum(), poamPermitted: true, frameworkTitle: 'SOC 2', onOpenPoam: () => {}, onRetry: () => {}, ...p }));
  assert(card({ status: 'loading', summary: null }).includes('role="status"'), 'DU6 loading');
  const err = card({ status: 'error', summary: null });
  assert(err.includes('role="alert"') && err.includes('Try again') && err.includes('POA&amp;M dates could not be loaded.'), 'DU6 error with Try again');
  const ok = card({});
  assert(ok.includes('3 entries have no date') && ok.includes('2 overdue'), 'DU6 undated and overdue counts', ok);
  assert(ok.includes('30 Jun 2027') && ok.includes('Open POA&amp;M'), 'DU6 the date and the open button');
  assert(ok.includes("Latest date is on a control&#x27;s POA&amp;M entry"), 'DU6 the source line');
  const none = card({ summary: sum({ latestDate: null, latestSource: null, datedCount: 0, undatedCount: 5, overdueCount: 0 }) });
  assert(!/\d{1,2} [A-Z][a-z]{2} \d{4}/.test(none) && none.includes('5 entries have no date'), 'DU6 no date is ever shown when none is set', none);
  assert(card({ summary: sum({ openCount: 0, datedCount: 0, undatedCount: 0, latestDate: null, latestSource: null, overdueCount: 0 }) }).includes('No open POA&amp;M entries'), 'DU6 empty');
  const denied = card({ poamPermitted: false });
  assert(denied.includes('POA&amp;M not permitted') && !denied.includes('Open POA&amp;M'), 'DU6 not permitted: the headline and no Open button');
  assert(card({ status: 'local' }).includes('this organization keeps its data in this browser only'), 'DU6 browser-only note');
}

console.log('\n--- DU7: DomainStatusChart ---');
{
  const controls = [
    { id: 'a1', domain: 'AC' }, { id: 'a2', domain: 'AC' }, { id: 'a3', domain: 'AC' }, { id: 'a4', domain: 'AC' },
    { id: 's1', domain: 'SC' },
  ];
  const states = { a1: { status: 'MET' as const }, a2: { status: 'IN_PROGRESS' as const }, a3: { status: 'NOT_MET' as const }, s1: { status: 'MET' as const } };
  const rows = domainChartRows(computeDomainStats(controls, states), { AC: { name: 'Access Control' }, PE: { name: 'Physical Protection' }, SC: { name: 'System Protection' } });
  const html = renderToStaticMarkup(React.createElement(DomainStatusChart, { rows, summary: domainChartSummary(rows), inheritance: null, onOpenDomain: () => {} }));
  for (const needle of ['<figure', '<figcaption', '<table', '<caption', 'scope="col"', 'scope="row"', '<details', 'Show as table']) assert(html.includes(needle), `DU7 contains ${needle}`);
  const ac = rows.find((r) => r.code === 'AC')!;
  assert(html.includes(`aria-label="Access Control: ${ac.text}. Show these controls in the matrix"`), 'DU7 the AC button carries the row text', ac.text);
  const peAt = html.indexOf('Physical Protection');
  const pe = html.slice(html.lastIndexOf('<li', peAt), html.indexOf('</li>', peAt));
  assert(html.includes('No controls in this program') && !pe.includes('<button'), 'DU7 a domain without controls is no button', pe);
  assert(['Met', 'In progress', 'Not met', 'Not started'].every((l) => html.includes(l)), 'DU7 the status labels the app uses');
  assert(html.includes('repeating-linear-gradient'), 'DU7 patterns as well as colour');
  assert(html.includes('Objective inheritance') && html.includes('Evidence copied between frameworks is not inheritance') && html.includes('Counting objectives') && !html.includes('is not available yet'), 'DU7 the inheritance section replaces the note');
  assert(html.includes('1/4 met') && html.includes('1/1 met'), 'DU7 the met counts');
}

console.log('\n--- DU7b: inheritance rows open the matrix (#334) ---');
{
  const counts = (inherited: number, shared: number, own: number, notApplicable: number): InheritanceCounts => ({ inherited, shared, own, notApplicable, total: inherited + shared + own + notApplicable });
  const domains = { AC: { name: 'Access Control' }, SC: { name: 'System Protection' } };
  const view = inheritanceView({ ...counts(1, 1, 2, 0), byDomain: { AC: counts(1, 0, 1, 0), SC: counts(0, 0, 2, 0) }, withoutProvider: 1 }, domains);
  const render = (onOpenRow?: (code: string) => void) => renderToStaticMarkup(React.createElement(InheritanceBreakdownSection, { view, onOpenRow }));
  const withRows = render(() => {});
  const acAt = withRows.indexOf('Access Control');
  const acRow = withRows.slice(withRows.lastIndexOf('<li', acAt), withRows.indexOf('</li>', acAt));
  const scAt = withRows.indexOf('System Protection');
  const scRow = withRows.slice(withRows.lastIndexOf('<li', scAt), withRows.indexOf('</li>', scAt));
  assert(acRow.includes('<button') && acRow.includes('aria-label="Access Control: 1 inherited, 0 shared, 1 own, 0 not applicable, of 2 objectives. Show the controls with shared or inherited objectives in the matrix"'), 'DU7b a domain with an inherited objective is a button with its text', acRow);
  assert(!scRow.includes('<button') && scRow.includes('<li'), 'DU7b a domain with only Own objectives stays a plain row', scRow);
  const listOf = (h: string) => h.slice(h.indexOf('<ul'), h.indexOf('</ul>'));
  assert(!listOf(render()).includes('<button'), 'DU7b without onOpenRow no row is a button');
  const co = read('src', 'components', 'dashboard', 'ComplianceOverview.tsx');
  assert(
    co.includes("onOpenInheritance={(code) => { setSelectedDomainFilter(code); setSelectedResponsibilityFilter('PROVIDER'); setSelectedStatusFilter('ALL'); setActiveTab('controls'); }}"),
    'DU7b the dashboard row opens the domain filtered to Shared or inherited with the status filter reset'
  );
  const dsc = read('src', 'components', 'dashboard', 'DomainStatusChart.tsx');
  assert(dsc.includes('onOpenRow={onOpenInheritance}'), 'DU7b the chart passes the handler to the section');
}

console.log('\n--- DU8: source rules ---');
{
  const co = read('src', 'components', 'dashboard', 'ComplianceOverview.tsx');
  assert(co.includes('<SprsGoalCard') && co.includes('<PoamTargetCard') && co.includes('<DomainStatusChart'), 'DU8 the dashboard mounts the three');
  assert(co.indexOf('<DomainStatusChart') < co.indexOf('<DomainCards />'), 'DU8 the chart comes before the domain cards');
  assert(co.includes('role="img" aria-label={heroBarLabel('), 'DU8 the hero bar has a text alternative');
  assert(co.includes("const showSprs = activeFramework === 'CMMC_L2'") && !co.includes('useStorageConfig'), 'DU8 the existing pins are intact; the dashboard no longer reads the storage config (#357)');
  assert(co.includes('{sprsResult && (') && co.includes('canEditGoal={serverBacked && canManagePrograms && !!activeProgram && !activeProgram.archived}'), 'DU8 the goal is for a CMMC Level 2 score and for write roles on an open program');
  const files: [string, string][] = [
    ['SprsGoalCard.tsx', read('src', 'components', 'dashboard', 'SprsGoalCard.tsx')],
    ['PoamTargetCard.tsx', read('src', 'components', 'dashboard', 'PoamTargetCard.tsx')],
    ['DomainStatusChart.tsx', read('src', 'components', 'dashboard', 'DomainStatusChart.tsx')],
    ['dashboardUiView.ts', read('src', 'data', 'dashboard', 'dashboardUiView.ts')],
    ['InheritanceBreakdownSection.tsx', read('src', 'components', 'dashboard', 'InheritanceBreakdownSection.tsx')],
    ['inheritanceView.ts', read('src', 'data', 'dashboard', 'inheritanceView.ts')],
    ['AttentionCard.tsx', read('src', 'components', 'dashboard', 'AttentionCard.tsx')],
    ['attentionUiView.ts', read('src', 'data', 'dashboard', 'attentionUiView.ts')],
  ];
  for (const [n, s] of files) assert(!/\b(localStorage|sessionStorage|console\.|dangerouslySetInnerHTML|alert\()/.test(s) && !/javascript:/.test(s), `DU8 ${n} has no storage, console, alert or raw HTML`);
  assert(!/from 'react'|\/services\/|\/context\//.test(files[3][1]), 'DU8 dashboardUiView.ts imports nothing from react, services or context');
  assert(!/from 'react'|\/services\/|\/context\/|\/hooks\//.test(files[7][1]), 'DU8 attentionUiView.ts imports nothing from react, services, context or hooks');
  assert(!/<form/.test(files[0][1]) && files[0][1].includes("e.key === 'Escape'") && files[0][1].includes('e.preventDefault()'), 'DU8 the goal editor is no form and Escape only cancels it');
}

console.log('\n--- DU9: attention card text and retry plan (#366) ---');
const r = (id: AttentionRowId, status: string, tone: AttentionTone, dateTime: string | null = null): AttentionRow => ({ id, label: ATTENTION_LABELS[id], scope: ATTENTION_SCOPES[id], status, tone, dateTime, target: ATTENTION_TARGETS[id] });
{
  assert(attentionScopeText('program') === 'This program' && attentionScopeText('tenant') === 'Whole organization', 'DU9a program and tenant scope words');
  assert(attentionScopeText('program_and_tenant') === 'This program and the whole organization' && attentionScopeText('me') === 'You, in this program', 'DU9a both and me scope words');
  const poam = r('poam_overdue', '3 overdue', 'attention');
  assert(attentionRowName(poam, true) === 'Overdue POA&M entries: 3 overdue. This program. Opens the POA&M.', 'DU9b a button names its status, scope and destination');
  assert(attentionRowName(poam, false) === 'Overdue POA&M entries: 3 overdue. This program.', 'DU9b a plain row has no destination');
  const ends: [AttentionRowId, string][] = [
    ['scanners', ' Opens the API Keys & Service Tokens window.'],
    ['documents', ' Opens the Document Register.'],
    ['review_queue', ' Opens the Review Queue.'],
    ['snapshot', ' Opens the Evidence Vault.'],
    ['responsibilities', ' Opens My Responsibilities.'],
  ];
  for (const [id, end] of ends) assert(attentionRowName(r(id, 'x', 'clear'), true).endsWith(end), `DU9c ${id} says where it opens`);

  const clearRows = ATTENTION_ROW_IDS.map((id) => r(id, 'ok', 'clear'));
  const view = (phase: AttentionCardView['phase'], rows: AttentionRow[], failed: boolean): AttentionCardView => ({ phase, rows, failed });
  assert(attentionFailedText(view('ready', clearRows, false)) === null, 'DU9d nothing failed: no line');
  assert(attentionFailedText(view('ready', [r('poam_overdue', 'Could not be checked', 'unavailable'), ...clearRows.slice(1)], true)) === 'Some of these could not be checked.', 'DU9d one failed row: some');
  assert(attentionFailedText(view('ready', ATTENTION_ROW_IDS.map((id) => r(id, 'Could not be checked', 'unavailable')), true)) === 'None of these could be checked.', 'DU9d all six failed: none');
  assert(attentionFailedText(view('browser_only', clearRows, false)) === null && attentionFailedText(view('loading', clearRows, true)) === null, 'DU9d browser-only and loading say nothing');

  const attentionOk = {
    documents: { drafts: 0, reviewOverdue: 0 },
    scanners: { total: 1, stale: 0, failed: 0 },
    tokenPushes: { available: true, refused: 0 },
    snapshot: { lastAt: null, inThisProgram: true },
    myResponsibilities: { dueThisWeek: 0, overdue: 0 },
  };
  const sum = (attention: unknown): AttentionInput['summary'] => ({ status: 'ready', summary: { attention } as unknown as ProgramSummary });
  const queue = (reason?: 'error' | 'role'): AttentionInput['reviewQueue'] => {
    const data: ReviewQueueResponse = {
      programId: 'p1',
      generatedAt: '2026-12-01T00:00:00.000Z',
      sources: [reason ? { id: 'draft_document', scope: 'tenant', available: false, reason } : { id: 'draft_document', scope: 'tenant', available: true, count: 0, oldestAt: null, focusId: null }],
    };
    return { status: 'ready', data };
  };
  const plan = (summary: AttentionInput['summary'], reviewQueue: AttentionInput['reviewQueue']) => JSON.stringify(attentionRetryPlan({ serverBacked: true, summary, reviewQueue }));
  const P = (summary: boolean, reviewQueue: boolean) => JSON.stringify({ summary, reviewQueue });
  assert(plan({ status: 'error', summary: null }, queue()) === P(true, false), 'DU9e a failed summary repeats only the summary');
  assert(plan(sum({ ...attentionOk, scanners: null }), queue()) === P(true, false), 'DU9e an unreadable section repeats the summary');
  assert(plan(sum({ ...attentionOk, tokenPushes: { available: false, reason: 'error' } }), queue()) === P(true, false), 'DU9e unread token pushes repeat the summary');
  assert(plan(sum(attentionOk), { status: 'error' }) === P(false, true), 'DU9e a failed queue repeats only the queue');
  assert(plan(sum(attentionOk), queue('error')) === P(false, true), 'DU9e a source that failed repeats the queue');
  assert(plan(sum({ ...attentionOk, tokenPushes: { available: false, reason: 'role' } }), queue('role')) === P(true, true), 'DU9e nothing failed (role only): both, never neither');
  assert(plan({ status: 'error', summary: null }, { status: 'error' }) === P(true, true), 'DU9e both failed: both');

  const data = queue().data as ReviewQueueResponse;
  const loading = attentionQueueLoad({ status: 'ready', data: { ...data, programId: 'p2' } }, 'p1');
  assert(JSON.stringify(loading) === JSON.stringify({ status: 'loading' }), 'DU9f another program\'s queue counts as loading');
  const same: AttentionInput['reviewQueue'] = { status: 'ready', data: { ...data, programId: 'p2' } };
  assert(attentionQueueLoad(same, 'p2') === same, 'DU9f the open program\'s queue is kept');
  const failedLoad: AttentionInput['reviewQueue'] = { status: 'error' };
  assert(attentionQueueLoad(failedLoad, 'p1') === failedLoad, 'DU9f an error is kept');
}

console.log('\n--- DU10: attention card rendered (#366) ---');
{
  const card = (view: AttentionCardView, p: Partial<React.ComponentProps<typeof AttentionCard>> = {}) =>
    renderToStaticMarkup(React.createElement(AttentionCard, { view, programUnavailable: false, onOpen: () => {}, onRetry: async () => {}, ...p }));
  const count = (html: string, needle: string) => html.split(needle).length - 1;
  const rows = [
    r('poam_overdue', '3 overdue', 'attention'),
    r('documents', 'No drafts or overdue reviews', 'clear'),
    r('review_queue', 'Nothing waiting', 'clear'),
    r('scanners', '1 stale', 'attention'),
    r('snapshot', 'Last taken 1 Dec 2026', 'info', '2026-12-01T03:00:00.000Z'),
    r('responsibilities', 'Nothing due this week', 'clear'),
  ];
  const ready: AttentionCardView = { phase: 'ready', rows, failed: false };

  const a = card(ready);
  assert(a.includes('<section') && a.includes('aria-labelledby') && /<h3[^>]*>Attention and health<\/h3>/.test(a) && /<h3[^>]*tabindex="-1"/.test(a), 'DU10a a labelled section with a focusable heading');
  assert(count(a, '<li') === 6 && count(a, '<button') === 6, 'DU10a six rows, six buttons');
  assert(a.includes('aria-label="Overdue POA&amp;M entries: 3 overdue. This program. Opens the POA&amp;M."'), 'DU10a a row button carries its full name');
  assert(a.includes('aria-label="Scanner connections: 1 stale. Whole organization. Opens the API Keys &amp; Service Tokens window."'), 'DU10a the scanner row names the window');
  assert(count(a, 'aria-haspopup="dialog"') === 1, 'DU10a only the scanner row opens a dialog');

  assert(/<time date[tT]ime="2026-12-01T03:00:00.000Z"/.test(a) && a.includes('Last taken 1 Dec 2026'), 'DU10b the snapshot date is a time element');
  assert(rows.every((row) => a.includes(row.status)), 'DU10b every status is written out');
  assert(!a.includes('Try again') && !a.includes('role="alert"') && a.includes('focus-visible:ring-2'), 'DU10b nothing failed: no retry; buttons show focus');

  const b = card(attentionCard({ serverBacked: false, summary: { status: 'unsupported', summary: null }, reviewQueue: { status: 'unsupported' } }));
  assert(count(b, '<button') === 0 && count(b, '<li') === 6, 'DU10c browser-only: six plain rows, no button');
  assert(count(b, 'Needs a server-backed organization') === 6 && b.includes(ATTENTION_CARD_TEXT.browserOnly) && b.includes('role="note"'), 'DU10c browser-only: the status on every row and the note');

  const c = card(attentionCard({ serverBacked: true, summary: { status: 'loading', summary: null }, reviewQueue: { status: 'loading' } }));
  assert(c.includes('aria-busy="true"') && /role="status"[^>]*>Checking what needs attention…</.test(c), 'DU10d loading: busy list and a polite status');
  assert(count(c, '<button') === 6 && count(c, '>Checking…<') === 6, 'DU10d loading: six buttons show Checking… as visible text');

  const d = card({ phase: 'ready', rows: [r('poam_overdue', 'Could not be checked', 'unavailable'), ...rows.slice(1)], failed: true });
  assert(d.includes('role="alert"') && d.includes('Some of these could not be checked.') && d.includes('Try again') && count(d, '<button') === 7, 'DU10e a failure: the line and Try again');
  const e = card({ phase: 'ready', rows: ATTENTION_ROW_IDS.map((id) => r(id, 'Could not be checked', 'unavailable')), failed: true });
  assert(e.includes('None of these could be checked.'), 'DU10e all six failed says none');

  const f = card({ phase: 'no_program', rows: [], failed: false });
  assert(f.includes('Loading the program…') && !f.includes('<ul'), 'DU10f no program yet: a loading line, no list');
  const g = card({ phase: 'no_program', rows: [], failed: false }, { programUnavailable: true });
  assert(g.includes('role="alert"') && g.includes('The program could not be loaded, so nothing can be checked.'), 'DU10f programs failed to load: an alert');
}

console.log('\n--- DU11: dashboard wiring (#366) ---');
{
  const co = read('src', 'components', 'dashboard', 'ComplianceOverview.tsx').replace(/\r\n/g, '\n');
  assert(co.includes('<AttentionCard view={attention}') && co.includes('useReviewQueue()') && co.includes('attentionCard(attentionInput)') && co.includes('attentionQueueLoad(reviewQueue.load, activeProgram?.id ?? null)'), 'DU11a the dashboard feeds the card from the summary and the queue');
  assert(co.includes("if (target.kind === 'tab') setActiveTab(target.tab);") && co.includes('{tokensOpen && <ApiTokensModal isOpen'), 'DU11b a row opens its tab or the tokens window');
  assert(co.indexOf('High-Yield Remediation Priority') < co.indexOf('<AttentionCard') && co.indexOf('<AttentionCard') < co.indexOf('Domain Assessment Breakdown'), 'DU11c the card sits beside the remediation list, above the domains');
  assert(!['evidenceVaultCardView', 'SERVER VAULT', 'LOCAL VAULT', 'Integrity Digest', 'notesStatus'].some((t) => co.includes(t)) && !read('src', 'data', 'dashboard', 'dashboardUiView.ts').includes('evidenceVaultCardView'), 'DU11d the old evidence widget is gone');
  assert(read('src', 'components', 'auth', 'UserProfileDropdown.tsx').includes("import { ApiTokensModal } from './ApiTokensModal';"), 'DU11e the dialog is already in the first download; if the header loads it on demand, the dashboard must too');
}

console.log('\n================================================================');
console.log(`📊 TEST RESULTS: ${passed} / ${total} TESTS PASSED (${Math.round((passed / total) * 100)}%)`);
console.log('================================================================\n');
if (passed !== total) process.exit(1);
