import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeResponsibility, parseCsv, parseResponsibilityMatrix } from '../src/data/responsibilityImport/crmCsv';
import { resolveCrmRow, resolveCrmTarget } from '../src/data/responsibilityImport/resolveIds';
import {
  CRM_FRAMEWORK_LABELS,
  IMPORT_TEXT,
  clientFileError,
  deleteImportConfirmText,
  filterSuggestions,
  importErrorMessage,
  replaceConfirmText,
  reviewCounts,
  skippedSummary,
  uploadResultLine,
} from '../src/data/responsibilityImport/importView';
import { getControlObjectives } from '../src/data/cmmcGuide/objectives';
import { nist171r3ObjectiveTemplate } from '../src/data/frameworks/nist171r3/objectives';
import { getFrameworkControls } from '../src/data/frameworks';
import { MAX_CRM_ROWS, type ResponsibilitySuggestionView } from '../src/types/responsibilityImport';

/**
 * Provider responsibility matrix import (#334), pure parts: the CSV reader, the label words, the id resolver, the matrix rules (Own rows, conflicts, limits),
 * the dialog's view model (fixed error text, summaries, filters, confirmations) and source checks on the screens and the routes. No server.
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
const readSrc = (rel: string): string => readFileSync(join(process.cwd(), rel), 'utf8').replace(/\r\n/g, '\n');

const L2 = 'CMMC_L2';
const R3 = 'NIST_800_171_R3';
const catalogOf = (fw: string): Set<string> => new Set(getFrameworkControls(fw).map((c) => c.id));
const l2Catalog = catalogOf(L2);
const r3Catalog = catalogOf(R3);
const resolveL2 = (c: string, o: string, oid: string) => resolveCrmRow(L2, l2Catalog, c, o, oid);
const resolveR3 = (c: string, o: string, oid: string) => resolveCrmRow(R3, r3Catalog, c, o, oid);
const objectivesOf = (control: string, fw = L2): string[] => getControlObjectives(control, undefined, undefined, undefined, fw).map((o) => o.id);

console.log('--- RP1 parseCsv (RFC 4180) ---');
{
  assert(JSON.stringify(parseCsv('a,b\r\n"x, y","q""z"')) === JSON.stringify([['a', 'b'], ['x, y', 'q"z']]), 'RP1a: quoted fields keep commas, a doubled quote is one quote, CRLF ends a record');
  assert(JSON.stringify(parseCsv('a,b\nc,d\n')) === JSON.stringify([['a', 'b'], ['c', 'd']]), 'RP1b: LF line breaks, and a final line break adds no empty record');
  assert(JSON.stringify(parseCsv('a,"line1\nline2",c')) === JSON.stringify([['a', 'line1\nline2', 'c']]), 'RP1c: a line break inside quotes stays in the field');
  assert(JSON.stringify(parseCsv('﻿a,b')) === JSON.stringify([['a', 'b']]), 'RP1d: a leading BOM is dropped');
  assert(JSON.stringify(parseCsv('a,,c')) === JSON.stringify([['a', '', 'c']]) && JSON.stringify(parseCsv('a,\n')) === JSON.stringify([['a', '']]), 'RP1e: empty fields are kept');
  assert(parseCsv('a,b\u0000c').length === 0, 'RP1f: text with a NUL byte gives no records');
  assert(JSON.stringify(parseCsv('"he said ""hi""",x')) === JSON.stringify([['he said "hi"', 'x']]) && JSON.stringify(parseCsv('x,"a\\b"')) === JSON.stringify([['x', 'a\\b']]), 'RP1g: a backslash is an ordinary character');
}

console.log('--- RP2 normalizeResponsibility ---');
{
  assert(normalizeResponsibility(' Customer ') === 'OWN' && normalizeResponsibility('own') === 'OWN' && normalizeResponsibility('ORGANIZATION') === 'OWN', 'RP2a: own, customer and organization mean Own');
  assert(normalizeResponsibility('Hybrid') === 'SHARED' && normalizeResponsibility('shared') === 'SHARED', 'RP2b: shared and hybrid mean Shared');
  assert(normalizeResponsibility('Provider') === 'INHERITED' && normalizeResponsibility('CSP') === 'INHERITED' && normalizeResponsibility('Inherited') === 'INHERITED', 'RP2c: inherited, provider and csp mean Inherited');
  assert(normalizeResponsibility('maybe') === null && normalizeResponsibility('') === null && normalizeResponsibility('=1+1') === null, 'RP2d: anything else is null (a formula is just an unknown word)');
}

console.log('--- RP3 resolveCrmTarget ---');
{
  const all = resolveCrmTarget(L2, l2Catalog, 'AC.L2-3.1.1', '');
  assert(all?.controlId === 'AC.L1-3.1.1' && JSON.stringify(all.objectiveIds) === JSON.stringify(objectivesOf('AC.L1-3.1.1')) && all.objectiveIds.length > 1, 'RP3a: a Level 2 guide id names the stored control and every objective of it', all);
  const letter = resolveCrmTarget(L2, l2Catalog, 'AC.L2-3.1.1', 'a');
  assert(JSON.stringify(letter?.objectiveIds) === JSON.stringify(['AC.L1-3.1.1[a]']), 'RP3b: a letter names one objective', letter);
  assert(JSON.stringify(resolveCrmTarget(L2, l2Catalog, 'AC.L1-3.1.1', ' A ')?.objectiveIds) === JSON.stringify(['AC.L1-3.1.1[a]']), 'RP3c: the stored id works too, and the letter is trimmed and case-insensitive');
  assert(resolveCrmTarget(L2, l2Catalog, '3.1.1', '')?.controlId === 'AC.L1-3.1.1', 'RP3d: the bare 800-171 number names the catalog control');
  assert(resolveCrmTarget(L2, l2Catalog, '03.01.01', '') === null && resolveCrmTarget(L2, l2Catalog, 'nonsense', '') === null && resolveCrmTarget(L2, l2Catalog, '', '') === null, 'RP3e: a Rev. 3 id or an unknown id names nothing in a CMMC program');
  assert(resolveCrmTarget(L2, l2Catalog, 'AC.L2-3.1.1', 'zz') === null, 'RP3f: a letter the control does not have names nothing');
  const full = resolveL2('', '', 'AC.L2-3.1.1[b]');
  assert(full.ok && full.controlId === 'AC.L1-3.1.1' && JSON.stringify(full.objectiveIds) === JSON.stringify(['AC.L1-3.1.1[b]']), 'RP3g: the full objective id overrides the control and letter cells', full);
  const l1Catalog = catalogOf('CMMC_L1');
  const l1 = resolveCrmRow('CMMC_L1', l1Catalog, 'AC.L1-b.1.i', '', '');
  assert(l1.ok && l1.controlId === 'AC.L1-3.1.1' && JSON.stringify(l1.objectiveIds) === JSON.stringify(objectivesOf('AC.L1-3.1.1', 'CMMC_L1')), 'RP3h: a Level 1 program reads the FAR id and the Level 1 objectives', l1);
  assert(resolveCrmRow('CMMC_L1', l1Catalog, 'PE.L1-b.1.ix', '', '').ok === false, 'RP3i: a Level 1 id that covers several controls is ambiguous and names none');
  assert(resolveCrmRow(L2, new Set(['AC.L1-3.1.2']), 'AC.L2-3.1.1', '', '').ok === false && (resolveCrmRow(L2, new Set(['AC.L1-3.1.2']), 'AC.L2-3.1.1', '', '') as { reason: string }).reason === 'not_in_program', 'RP3j: a control of the framework that is not in the program catalog is not_in_program');
  assert((resolveCrmRow(L2, l2Catalog, 'nonsense', '', '') as { reason: string }).reason === 'unknown_control' && (resolveCrmRow(L2, l2Catalog, 'AC.L2-3.1.1', 'zz', '') as { reason: string }).reason === 'unknown_objective', 'RP3k: the reasons are unknown_control and unknown_objective');
}

console.log('--- RP4 Rev. 3 ids ---');
{
  const template = nist171r3ObjectiveTemplate('03.01.01');
  const expected = template ? template.objectives.map((o) => `03.01.01[${o.letter}]`) : [];
  const r = resolveCrmTarget(R3, r3Catalog, '03.01.01', '');
  assert(expected.length > 1 && r?.controlId === '03.01.01' && JSON.stringify(r.objectiveIds) === JSON.stringify(expected), 'RP4a: a Rev. 3 id names every objective of the template', r?.objectiveIds.length);
  assert(resolveCrmTarget(R3, r3Catalog, '3.1.1', '') === null && resolveCrmTarget(R3, r3Catalog, 'AC.L2-3.1.1', '') === null, 'RP4b: a Rev. 2 number or a CMMC id is never read as a Rev. 3 id');
  const first = template?.objectives[0].letter ?? '';
  assert(JSON.stringify(resolveCrmTarget(R3, r3Catalog, '03.01.01', first.toUpperCase())?.objectiveIds) === JSON.stringify([`03.01.01[${first}]`]), 'RP4c: a Rev. 3 letter such as odp01 names one objective');
  const byId = resolveR3('', '', `03.01.01[${first}]`);
  assert(byId.ok && byId.controlId === '03.01.01' && byId.objectiveIds.length === 1, 'RP4d: a full Rev. 3 objective id resolves', byId);
}

console.log('--- RP5 parseResponsibilityMatrix ---');
{
  const csv = [
    'Requirement,Description,Responsibility,Objective',
    '"AC.L2-3.1.1","Limit system access, to ""authorised"" users",Inherited,a',
    'AC.L2-3.1.2,"Another",Customer,',
    'AC.L2-3.1.3,x,Hybrid,',
    'ZZ-9.9.9,x,Shared,',
    'AC.L2-3.1.4,x,perhaps,',
    ',,,',
  ].join('\r\n');
  const m = parseResponsibilityMatrix(csv, resolveL2);
  assert(m.errors.length === 0 && m.rowCount === 5, 'RP5a: five data records are read (the blank record is not counted)', [m.errors, m.rowCount]);
  assert(m.rows[0].objectiveId === 'AC.L1-3.1.1[a]' && m.rows[0].responsibility === 'INHERITED' && m.rows[0].line === 2, 'RP5b: columns are found by name in any order, a quoted comma does not shift them', m.rows[0]);
  const reasons = Object.fromEntries(m.skipped.map((s) => [s.line, s.reason]));
  assert(reasons[3] === 'own_ignored' && reasons[5] === 'unknown_control' && reasons[6] === 'unknown_responsibility', 'RP5c: Customer is own_ignored, an unknown control and an unknown word are skipped with fixed codes', reasons);
  const shared = m.rows.filter((r) => r.line === 4);
  assert(shared.length === objectivesOf('AC.L2-3.1.3').length && shared.every((r) => r.responsibility === 'SHARED'), 'RP5d: a row with no letter stages every objective of the control, one suggestion each');
  assert(!JSON.stringify(m).includes('authorised') && !JSON.stringify(m).includes('Description') && !JSON.stringify(m).includes('Another'), 'RP5e: no cell of an ignored column is returned');
  assert(Object.keys(m.rows[0]).sort().join() === 'controlId,line,objectiveId,responsibility', 'RP5f: a suggestion holds an id, a line and a label only');

  const dup = parseResponsibilityMatrix('control_id,objective,responsibility\nAC.L2-3.1.1,a,Shared\nAC.L2-3.1.1,a,Inherited\nAC.L2-3.1.2,a,Shared\nAC.L2-3.1.2,a,shared', resolveL2);
  assert(dup.rows.length === 1 && dup.rows[0].objectiveId === 'AC.L1-3.1.2[a]' && dup.rows[0].line === 4, 'RP5g: the same label twice stages once, with the first line', dup.rows);
  assert(dup.skipped.length === 2 && dup.skipped.every((s) => s.reason === 'duplicate_conflict') && dup.skipped.map((s) => s.line).join() === '2,3', 'RP5h: two different labels for one objective skip both rows as duplicate_conflict and stage nothing', dup.skipped);

  const bom = parseResponsibilityMatrix('﻿control_id,responsibility\nAC.L2-3.1.1,Shared', resolveL2);
  assert(bom.errors.length === 0 && bom.rows.length > 0, 'RP5i: a BOM-prefixed header still finds its columns');
  const aliases = parseResponsibilityMatrix('Practice,Responsibility_Type,objective-letter\nAC.L2-3.1.1,CSP,a\n', resolveL2);
  assert(aliases.rows.length === 1 && aliases.rows[0].responsibility === 'INHERITED', 'RP5j: the header aliases and the case of the header do not matter');
  const byObjectiveId = parseResponsibilityMatrix('objective_id,responsibility\nAC.L2-3.1.1[c],Shared', resolveL2);
  assert(byObjectiveId.errors.length === 0 && byObjectiveId.rows.length === 1 && byObjectiveId.rows[0].objectiveId === 'AC.L1-3.1.1[c]', 'RP5k: an objective_id column alone is enough');
  assert(parseResponsibilityMatrix('control_id,notes\nAC.L2-3.1.1,x', resolveL2).errors.includes('no_responsibility_column'), 'RP5l: no responsibility column is an error');
  assert(parseResponsibilityMatrix('responsibility\nShared', resolveL2).errors.includes('no_control_column'), 'RP5m: no control column is an error');
  assert(parseResponsibilityMatrix('', resolveL2).errors.includes('no_header') && parseResponsibilityMatrix('\r\n\r\n', resolveL2).errors.includes('no_header'), 'RP5n: no header is an error');
  assert(parseResponsibilityMatrix('control_id,responsibility\nAC.L2-3.1.1,Shared\u0000', resolveL2).errors.includes('nul_byte'), 'RP5o: a NUL byte is an error');
  const many = 'control_id,responsibility\n' + Array.from({ length: MAX_CRM_ROWS + 1 }, () => 'AC.L2-3.1.1,Own').join('\n');
  assert(parseResponsibilityMatrix(many, resolveL2).errors.includes('too_many_rows') && parseResponsibilityMatrix(many.replace(/\nAC.L2-3.1.1,Own$/, ''), resolveL2).errors.length === 0, 'RP5p: more than MAX_CRM_ROWS data rows is an error, exactly MAX_CRM_ROWS is not');
  const formula = parseResponsibilityMatrix('control_id,responsibility\n=cmd|calc,Shared\n+1,Shared\n@SUM(A1),Shared\n-2,Shared', resolveL2);
  assert(formula.rows.length === 0 && formula.skipped.length === 4 && formula.skipped.every((s) => s.reason === 'unknown_control'), 'RP5q: a cell that starts with = + - or @ is plain text that names no control');
  const multiline = parseResponsibilityMatrix('control_id,description,responsibility\nAC.L2-3.1.1,"a\nb\nc",Shared\nZZ,x,Shared', resolveL2);
  assert(multiline.skipped.length === 1 && multiline.skipped[0].line === 5, 'RP5r: a line number is the line the record starts on, whatever a quoted cell spans', multiline.skipped);
  const r3 = parseResponsibilityMatrix('control_id,responsibility\n03.01.01,Shared\n3.1.1,Shared', resolveR3);
  assert(r3.rows.length === (nist171r3ObjectiveTemplate('03.01.01')?.objectives.length ?? -1) && r3.skipped.length === 1 && r3.skipped[0].reason === 'unknown_control', 'RP5s: a Rev. 3 program stages the template objectives and skips a Rev. 2 number');
}

console.log('--- RV the dialog view model ---');
{
  const MARK = 'MARK-PRIVATE-TEXT';
  const cases: { err: unknown; action: 'upload' | 'accept' | 'reject' | 'delete' | 'load'; has: string }[] = [
    { err: { status: 413, reason: 'csv_too_large', message: MARK }, action: 'upload', has: '1 MiB' },
    { err: { status: 400, reason: 'csv_invalid', message: MARK }, action: 'upload', has: 'control id column' },
    { err: { status: 400, reason: 'framework_not_supported', message: MARK }, action: 'upload', has: 'Rev. 3 programs only' },
    { err: { status: 400, reason: 'too_many_suggestions', message: MARK }, action: 'upload', has: '2,000 suggestions' },
    { err: { status: 404, reason: 'vendor_not_found', message: MARK }, action: 'upload', has: 'no longer in the vendor register' },
    { err: { status: 404, reason: 'import_not_found', message: MARK }, action: 'accept', has: 'no longer exists' },
    { err: { status: 404, message: MARK }, action: 'delete', has: 'no longer exists' },
    { err: { status: 409, reason: 'label_conflict', message: MARK }, action: 'accept', has: 'different Shared or Inherited label' },
    { err: { status: 409, reason: 'suggestion_already_decided', message: MARK }, action: 'reject', has: 'Someone already decided' },
    { err: { status: 409, reason: 'program_archived', message: MARK }, action: 'upload', has: 'archived' },
    { err: { status: 403, message: MARK }, action: 'accept', has: 'Tenant Owner or Admin' },
    { err: { status: 0, message: MARK }, action: 'upload', has: 'could not be reached' },
  ];
  for (const c of cases) {
    const text = importErrorMessage(c.err, c.action);
    assert(text.includes(c.has) && !text.includes(MARK), `RV1: ${(c.err as { reason?: string }).reason ?? (c.err as { status: number }).status} -> fixed text, never the error's own message`, text);
  }
  assert(importErrorMessage({ status: 409, reason: 'label_conflict' }, 'accept', 'AC.L2-3.1.1[a]').includes('Objective AC.L2-3.1.1[a] got'), 'RV1: the conflict message names the objective by its display id');
  const defaults = (['upload', 'accept', 'reject', 'delete', 'load'] as const).map((a) => importErrorMessage(new Error(MARK), a));
  assert(defaults.every((d) => !d.includes(MARK) && d.endsWith('Try again.')) && new Set(defaults).size === 5, 'RV1: an error with no status falls back to one fixed text per action', defaults);
  assert(!/Tenant Owner or MSP Admin/.test(defaults.join(' ') + IMPORT_TEXT.readOnlyRole), 'RV1: the phrase "Tenant Owner or MSP Admin" is not used');

  const two = skippedSummary([{ line: 4, reason: 'own_ignored' }, { line: 9, reason: 'own_ignored' }]);
  assert(JSON.stringify(two) === JSON.stringify([{ reason: 'own_ignored', count: 2, lines: '4, 9' }]), 'RV2: skipped lines are grouped by reason', two);
  const lots = skippedSummary(Array.from({ length: 25 }, (_, i) => ({ line: i + 2, reason: 'unknown_control' as const })));
  assert(lots[0].count === 25 && lots[0].lines.startsWith('2, 3, 4') && lots[0].lines.endsWith('21, and 5 more'), 'RV2: only the first 20 lines are listed, then how many more', lots[0].lines);
  assert(skippedSummary([{ line: 2, reason: 'not_in_program' }, { line: 3, reason: 'unknown_control' }]).map((s) => s.reason).join() === 'unknown_control,not_in_program', 'RV2: the reasons keep their fixed order');

  assert(uploadResultLine({ rowCount: 412, stagedCount: 318, skippedCount: 94 }) === 'Read 412 rows: 318 suggestions staged, 94 rows skipped.', 'RV3: the upload result line');
  assert(uploadResultLine({ rowCount: 5, stagedCount: 5, skippedCount: 0 }) === 'Read 5 rows: 5 suggestions staged.', 'RV3: no skipped clause when nothing was skipped');
  assert(uploadResultLine({ rowCount: 1, stagedCount: 1, skippedCount: 1 }) === 'Read 1 row: 1 suggestion staged, 1 row skipped.', 'RV3: singulars');

  const s = (id: string, control: string, objective: string, over: Partial<ResponsibilitySuggestionView> = {}): ResponsibilitySuggestionView => ({
    id,
    importId: 'i1',
    controlId: control,
    objectiveId: objective,
    responsibility: 'INHERITED',
    providerVendorId: 'v1',
    sourceLine: 2,
    reviewState: 'PENDING',
    reviewedBy: null,
    reviewedAt: null,
    current: null,
    conflict: false,
    ...over,
  });
  const list = [
    s('a', 'AC.L1-3.1.10', 'AC.L1-3.1.10[a]'),
    s('b', 'AC.L1-3.1.2', 'AC.L1-3.1.2[b]', { conflict: true, current: { responsibility: 'SHARED', providerVendorId: 'v2' } }),
    s('c', 'AC.L1-3.1.2', 'AC.L1-3.1.2[a]'),
    s('d', 'AC.L1-3.1.1', 'AC.L1-3.1.1[a]', { reviewState: 'ACCEPTED', reviewedBy: 'x', reviewedAt: '2030-01-01T00:00:00.000Z' }),
    s('e', 'AC.L1-3.1.1', 'AC.L1-3.1.1[b]', { reviewState: 'REJECTED', reviewedBy: 'x', reviewedAt: '2030-01-01T00:00:00.000Z' }),
    s('f', 'AC.L1-3.1.3', 'AC.L1-3.1.3[a]', { conflict: true, reviewState: 'ACCEPTED', reviewedBy: 'x', reviewedAt: '2030-01-01T00:00:00.000Z' }),
  ];
  const counts = reviewCounts(list);
  assert(counts.pending === 3 && counts.conflicts === 1 && counts.accepted === 2 && counts.rejected === 1 && counts.all === 6, 'RV4: reviewCounts (a conflict only counts while pending)', counts);
  const conflicts = filterSuggestions(list, 'CONFLICTS', '', L2);
  assert(conflicts.length === 1 && conflicts[0].rows.map((r) => r.id).join() === 'b', 'RV4: the Conflicts filter keeps pending rows with a conflict only');
  const pending = filterSuggestions(list, 'PENDING', '', L2);
  assert(pending.map((g) => g.controlId).join() === 'AC.L1-3.1.2,AC.L1-3.1.10', 'RV4: groups are in numeric order (3.1.2 before 3.1.10)', pending.map((g) => g.controlId));
  assert(pending[0].rows.map((r) => r.id).join() === 'c,b' && pending[0].pending === 2 && pending[0].total === 2, 'RV4: rows are in objective order, and a group counts all its suggestions');
  assert(filterSuggestions(list, 'ALL', '', L2).length === 4 && filterSuggestions(list, 'ACCEPTED', '', L2).map((g) => g.controlId).join() === 'AC.L1-3.1.1,AC.L1-3.1.3', 'RV4: All and Accepted');
  assert(filterSuggestions(list, 'ALL', '3.1.10', L2).map((g) => g.controlId).join() === 'AC.L1-3.1.10' && filterSuggestions(list, 'ALL', 'ac.l2-3.1.2', L2).map((g) => g.controlId).join() === 'AC.L1-3.1.2', 'RV4: the search matches stored and displayed ids');
  const g1 = filterSuggestions(list, 'PENDING', '', L2).find((g) => g.controlId === 'AC.L1-3.1.1');
  assert(g1 === undefined, 'RV4: a control with no pending row is not listed under Pending');

  const replace = replaceConfirmText('AC.L2-3.1.1[a]', 'Shared', 'Inherited');
  const del = deleteImportConfirmText('2030-01-01', 12);
  assert(replace === "Replace the Shared label on objective AC.L2-3.1.1[a] with Inherited from this provider? The objective's status does not change." && !/Acme|vendor/i.test(replace), 'RV5: the replace confirmation carries ids and label words only');
  assert(del === 'Delete the import of 2030-01-01? Its 12 suggestions are removed. Labels already accepted from it stay on their objectives.' && deleteImportConfirmText('2030-01-01', 1).includes('Its 1 suggestion is removed'), 'RV5: the delete confirmation carries a date and a count only');

  assert(clientFileError(0) === IMPORT_TEXT.emptyFile && clientFileError(1048577) === IMPORT_TEXT.tooLarge && clientFileError(1048576) === null && clientFileError(10) === null, 'RV6: the client checks the size before reading the file');
  assert(CRM_FRAMEWORK_LABELS.NIST_800_171_R3 === 'NIST SP 800-171 Rev. 3' && CRM_FRAMEWORK_LABELS.CMMC_L1 === 'CMMC Level 1', 'RV6: the framework labels');
}

console.log('--- RV7 source checks ---');
{
  const dialog = readSrc('src/components/responsibilityImport/ResponsibilityImportDialog.tsx');
  assert(dialog.includes('max-h-[') && dialog.includes('<DialogTitle') && dialog.includes('role="status"') && dialog.includes('aria-live="polite"'), 'RV7a: the dialog is height-capped, titled, and announces through a polite live region');
  assert(!/console\.|localStorage|sessionStorage|dangerouslySetInnerHTML|\balert\(|\.message\)/.test(dialog), 'RV7b: no console, browser storage, raw HTML, alert or error message text in the dialog');
  assert(!/file\.name|\.name\b.*logger|FileReader/.test(dialog), 'RV7c: the file name is never read');
  const panel = readSrc('src/components/inventory/VendorRegisterPanel.tsx');
  assert(panel.includes("lazyScreen(() => import('../responsibilityImport/ResponsibilityImportDialog')") && !/^import .*ResponsibilityImportDialog/m.test(panel), 'RV7d: the panel loads the dialog on demand (the entry chunk does not grow)');
  assert(panel.includes('usePendingFocus(\'vendor\'') && panel.includes('data-vendor-id={v.id}') && panel.includes('PENDING_FOCUS_MISSED'), 'RV7e: the vendor panel keeps its global-search hand-off');
  for (const f of ['src/data/responsibilityImport/crmCsv.ts', 'src/data/responsibilityImport/resolveIds.ts', 'src/data/responsibilityImport/importView.ts', 'src/types/responsibilityImport.ts']) {
    assert(!/console\.|localStorage|sessionStorage|fetch\(/.test(readSrc(f)), `RV7f: ${f} writes no log and uses no storage or network`);
  }
}

console.log('--- RS routes and store: the file never reaches a log, a table or an error ---');
{
  const route = readSrc('server/routes/responsibilityImports.ts');
  const store = readSrc('server/responsibilityImport/store.ts');
  assert(!/console\.(log|error|warn)\([^;]*(\bcsv\b|body\.csv|vendor\.name|\.name\b)/.test(route), 'RS1: no log line in the route names the file text or a vendor name');
  assert(route.includes('errorMessage(err)') && !/\.message/.test(route), 'RS2: a failure is logged through errorMessage only');
  const accept = readSrc('server/responsibilityImport/accept.ts');
  assert(route.includes('acceptSuggestion(') && accept.includes("source: 'human'") && accept.includes('writeObjectiveLabels(') && accept.includes('dropUnknownProvider: true'), 'RS3: accepting writes labels through the shared label writer as a person (source human)');
  assert(!/writeObjective\(|writeObjectivesBulk\(|status:/.test(route), 'RS4: the route never writes a status');
  assert(!/csv_text|file_name|vendor_name/i.test(store) && /csv_sha256/.test(store), 'RS5: the store keeps a digest, never the text, a file name or a vendor name');
  assert(route.includes('suggestion_already_decided') && route.includes('too_many_suggestions') && route.includes('label_conflict') && route.includes('csv_too_large'), 'RS6: the reason codes of the plan and of decision D2 are answered');
  const api = readSrc('server/routes/api.ts');
  assert(/router\.use\('\/responsibility-imports', authMiddleware, programContext, responsibilityImportsRouter\)/.test(api), 'RS7: the router is mounted behind authentication and the program context');
}

console.log(`\n📊 TEST RESULTS: ${passed} / ${total}`);
if (passed !== total) process.exitCode = 1;
