import fs from 'node:fs';
import path from 'node:path';
import { OBJECTIVE_RESPONSIBILITIES, validateObjectiveInput } from '../src/types/controlObjectives';
import type { ObjectiveRecord } from '../src/types/controlObjectives';
import type { AssessmentObjective, ObjectiveStatus } from '../src/types/assessment';
import type { ControlState } from '../src/types/cmmc';
import type { ReportMetadata } from '../src/types/report';
import { GENERIC_PROVIDER, RESPONSIBILITY_LABELS, providerLabel, providerNameMap, responsibilityOf, responsibilitySspLine } from '../src/data/objectiveResponsibility';
import { composeImplementationStatement } from '../src/data/cmmcGuide/sspStatement';
import type { ObjectiveAnswer } from '../src/data/cmmcGuide/sspStatement';
import { hasSspStatement } from '../src/data/cmmcGuide/sspStatementView';
import { cmmcGuideLetter } from '../src/data/cmmcGuide/displayId';
import { getControlObjectives } from '../src/data/cmmcGuide/objectives';
import { cmmcNumberOf, guideObjectives } from '../src/data/cmmcGuide/guide';
import { inheritanceDomainRows, inheritanceSummaryText, objectiveInheritanceBreakdown } from '../src/data/dashboard/inheritanceBreakdown';
import { backupProviderNames, mergeServerObjectives, objectivesToUpload, resolveBackupProviders } from '../src/data/objectiveSync';
import { RESPONSIBILITY_FILTER_LABELS, RESPONSIBILITY_FILTER_OPTIONS, controlMatchesResponsibility } from '../src/data/matrixView';
import { refusedMetControls } from '../src/data/cmmcGuide/controlStatusGuard';
import { calculateControlRollup } from '../src/data/frameworks/assessmentObjectives';
import { getFrameworkControls } from '../src/data/frameworks';
import { compileNistSSP, generatePOAMEntries } from '../src/data/reports/documentCompilers';
import { calculateSprsScore } from '../src/data/reports/sprsCompiler';

/**
 * #252: an objective's responsibility (Own, Shared, Inherited) is a label. The pure client data layer only: the validation rules, the SSP
 * wording, the dashboard counts, the browser sync, and the proof that the label changes no status, roll-up, POA&M or score.
 * Does not boot the server.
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

const L2 = 'CMMC_L2';
const ENUM_MESSAGE = 'responsibility must be one of: OWN, SHARED, INHERITED';
const NEEDS_MESSAGE = 'providerVendorId needs responsibility SHARED or INHERITED in the same request';
const VENDOR_MESSAGE = 'providerVendorId must be a vendor id or null';
const OBJ = { objectiveId: 'AC.L2-3.1.1[a]', controlId: 'AC.L2-3.1.1' };

console.log('--- Validation and the helpers ---');
assert(validateObjectiveInput({ ...OBJ, responsibility: 'INHERITED' }) === null, 'V1: a valid responsibility is accepted');
assert(validateObjectiveInput({ ...OBJ, responsibility: 'inherited' }) === ENUM_MESSAGE, 'V2: a lowercase value is refused with the list of values');
assert(validateObjectiveInput({ ...OBJ, providerVendorId: 'v1' }) === NEEDS_MESSAGE, 'V3: a provider without a responsibility is refused');
assert(validateObjectiveInput({ ...OBJ, responsibility: 'OWN', providerVendorId: 'v1' }) === NEEDS_MESSAGE, 'V4: Own with a provider is refused');
assert(validateObjectiveInput({ ...OBJ, providerVendorId: null }) === null, 'V5: a null provider alone is valid (clears the provider)');
assert(
  validateObjectiveInput({ ...OBJ, responsibility: 'SHARED', providerVendorId: 'bad id!' }) === VENDOR_MESSAGE &&
    validateObjectiveInput({ ...OBJ, responsibility: 'SHARED', providerVendorId: 42 }) === VENDOR_MESSAGE,
  'V6: a malformed or non-text provider id is refused'
);
assert(OBJECTIVE_RESPONSIBILITIES.join() === 'OWN,SHARED,INHERITED', 'V7: the three values, Own first');
assert(
  responsibilityOf(undefined) === 'OWN' && responsibilityOf({ responsibility: 'x' }) === 'OWN' && responsibilityOf({ responsibility: 'SHARED' }) === 'SHARED',
  'V8: a missing or invalid value is Own'
);
assert(RESPONSIBILITY_LABELS.OWN === 'Own' && RESPONSIBILITY_LABELS.SHARED === 'Shared' && RESPONSIBILITY_LABELS.INHERITED === 'Inherited', 'V9: the labels');
const names = providerNameMap([{ id: 'v1', name: 'Acme Cloud' }]);
assert(names.v1 === 'Acme Cloud', 'V10: providerNameMap keys names by vendor id');
assert(providerLabel('v1', names).text === 'Acme Cloud' && providerLabel('v1', names).known, 'V11: a known provider is named');
assert(!providerLabel('gone', names).known && providerLabel(null, names).text === GENERIC_PROVIDER, 'V12: an unknown or missing provider reads as the generic wording');
assert(responsibilitySspLine('a', 'OWN', 'Acme Cloud') === null, 'V13: Own prints no line');

console.log('--- SSP wording ---');
const ID = 'AC.L1-3.1.1';
const letters = guideObjectives(cmmcNumberOf(ID)!, L2).map((g) => g.letter);
assert(letters.length >= 2, 'setup: the control has at least two guide objectives', letters);
const L0 = cmmcGuideLetter(ID, letters[0], L2);
const L1 = cmmcGuideLetter(ID, letters[1], L2);
const key = (letter: string, id = ID) => `${id}[${letter}]`;
const INHERITED_LINE = (letter: string, name: string) => `[${letter}] Inherited from ${name}: the provider fully implements this objective.`;
const opts = { providerNames: { v1: 'Acme Cloud' } };

// S1: every objective Own, or without the field: identical output
const fixtures: Array<{ id: string; fw: string; notes: string; answers: Record<string, ObjectiveAnswer> }> = [
  { id: ID, fw: L2, notes: 'Policy X.', answers: { [key(letters[0])]: { status: 'MET', implementationNarrative: 'A' }, [key(letters[1])]: { status: 'NOT_MET', implementationNarrative: 'B' } } },
  { id: ID, fw: L2, notes: '', answers: { [key(letters[0])]: { status: 'NOT_APPLICABLE', implementationNarrative: 'Out of scope' } } },
  { id: ID, fw: L2, notes: 'Kept  \n', answers: {} },
  { id: 'AC-2', fw: 'NIST_800_53_REV5', notes: '**AC-2** notes', answers: { 'AC-2[a01]': { status: 'MET', implementationNarrative: 'N' } } },
];
for (const [i, f] of fixtures.entries()) {
  const plain = composeImplementationStatement(f.id, f.notes, f.answers, f.fw);
  const withOwn = composeImplementationStatement(
    f.id,
    f.notes,
    Object.fromEntries(Object.entries(f.answers).map(([k, v]) => [k, { ...v, responsibility: 'OWN', providerVendorId: null }])),
    f.fw,
    opts
  );
  assert(JSON.stringify(plain) === JSON.stringify(withOwn), `S1.${i + 1}: Own everywhere prints exactly what no label prints`, { plain, withOwn });
}

const s2 = composeImplementationStatement(
  ID,
  'N0',
  { [key(letters[0])]: { status: 'MET', implementationNarrative: 'N-a' }, [key(letters[1])]: { status: 'NOT_STARTED', responsibility: 'INHERITED', providerVendorId: 'v1' } },
  L2,
  opts
);
assert(s2.text === `N0\n\n[${L0}] N-a\n\n${INHERITED_LINE(L1, 'Acme Cloud')}` && s2.objectiveLetters.join() === L0, 'S2: notes, narratives, then the responsibility lines', s2);

const shared = composeImplementationStatement(ID, '', { [key(letters[0])]: { status: 'NOT_STARTED', responsibility: 'SHARED', providerVendorId: null } }, L2, opts);
const sharedGeneric = `[${L0}] Shared with ${GENERIC_PROVIDER}: the provider implements part of this objective and the organization implements the rest.`;
assert(shared.text === sharedGeneric, 'S3a: Shared with no provider uses the generic wording', shared);
const unknown = composeImplementationStatement(ID, '', { [key(letters[0])]: { status: 'NOT_STARTED', responsibility: 'SHARED', providerVendorId: 'gone' } }, L2, opts);
assert(unknown.text === sharedGeneric, 'S3b: a provider id the register does not hold uses the generic wording', unknown);
const noOptions = composeImplementationStatement(ID, '', { [key(letters[0])]: { status: 'NOT_STARTED', responsibility: 'SHARED', providerVendorId: 'v1' } }, L2);
assert(noOptions.text === sharedGeneric, 'S3c: no provider names at all uses the generic wording', noOptions);

const only = composeImplementationStatement(ID, '', { [key(letters[1])]: { status: 'NOT_STARTED', responsibility: 'INHERITED', providerVendorId: 'v1' } }, L2, opts);
assert(only.text === INHERITED_LINE(L1, 'Acme Cloud') && only.objectiveLetters.length === 0, 'S4: no notes and no narratives gives exactly the one line', only);

const na = composeImplementationStatement(ID, '', { [key(letters[0])]: { status: 'NOT_APPLICABLE', implementationNarrative: 'Out', responsibility: 'INHERITED', providerVendorId: 'v1' } }, L2, opts);
assert(na.text === `[${L0}] Not applicable: Out`, 'S5: a Not applicable objective prints no responsibility line', na);

const off = composeImplementationStatement(ID, 'N0', { [key(letters[1])]: { status: 'NOT_STARTED', responsibility: 'INHERITED', providerVendorId: 'v1' } }, L2, { ...opts, responsibility: false });
assert(off.text === 'N0', 'S5b: responsibility: false prints no line', off);

const r3Control = getFrameworkControls('NIST_800_171_R3')[0];
const r3First = getControlObjectives(r3Control.id, r3Control.title, undefined, undefined, 'NIST_800_171_R3')[0];
const r3Letter = /\[([a-z0-9]+)\]$/i.exec(r3First.id)![1];
const r3 = composeImplementationStatement(r3Control.id, 'Notes', { [r3First.id]: { status: 'NOT_STARTED', responsibility: 'INHERITED', providerVendorId: 'v1' } }, 'NIST_800_171_R3', opts);
assert(r3.text === `Notes\n\n${INHERITED_LINE(r3Letter, 'Acme Cloud')}`, 'S6a: a Rev. 3 control prints the line after its notes', r3);
assert(composeImplementationStatement(r3Control.id, 'Notes', { [r3First.id]: { status: 'NOT_STARTED' } }, 'NIST_800_171_R3', opts).text === 'Notes', 'S6b: without a responsibility the notes print as before');

const s7 = composeImplementationStatement(
  'AC-2',
  '',
  { 'AC-2[a01]': { status: 'NOT_STARTED', responsibility: 'INHERITED', providerVendorId: 'v1' }, 'AC-20[a01]': { status: 'NOT_STARTED', responsibility: 'SHARED', providerVendorId: 'v1' } },
  'NIST_800_53_REV5',
  opts
);
assert(s7.text === INHERITED_LINE('a01', 'Acme Cloud'), 'S7: only the objectives of the control itself print (AC-20 is not AC-2)', s7);

assert(
  !hasSspStatement(ID, '', { [key(letters[1])]: { status: 'NOT_STARTED', responsibility: 'INHERITED' } }, L2),
  'S8: a responsibility label alone is not an implementation statement'
);

console.log('--- Dashboard counts ---');
const empty = objectiveInheritanceBreakdown([], () => []);
assert(
  empty.total === 0 && empty.inherited === 0 && empty.shared === 0 && empty.own === 0 && empty.notApplicable === 0 && empty.withoutProvider === 0 && Object.keys(empty.byDomain).length === 0,
  'B1a: no objectives gives all zeros'
);
assert(inheritanceSummaryText(empty) === 'No assessment objectives in this program.', 'B1b: the empty summary');

type Row = Pick<AssessmentObjective, 'id' | 'status' | 'responsibility' | 'providerVendorId'>;
const row = (id: string, status: ObjectiveStatus, responsibility?: 'OWN' | 'SHARED' | 'INHERITED', providerVendorId?: string | null): Row => {
  const r: Row = { id, status };
  if (responsibility !== undefined) r.responsibility = responsibility;
  if (providerVendorId !== undefined) r.providerVendorId = providerVendorId;
  return r;
};
const fixture: Record<string, Row[]> = {
  C1: [row('C1[a]', 'MET', 'OWN'), row('C1[b]', 'NOT_STARTED', 'INHERITED', 'v1')],
  C2: [row('C2[a]', 'MET', 'SHARED'), row('C2[b]', 'IN_PROGRESS'), row('C2[c]', 'NOT_APPLICABLE', 'INHERITED')],
  C3: [row('C3[a]', 'MET', 'INHERITED', 'v2')],
};
const ctrls = [{ id: 'C1', domain: 'AC' }, { id: 'C2', domain: 'AC' }, { id: 'C3', domain: 'IA' }];
const b2 = objectiveInheritanceBreakdown(ctrls, (id) => fixture[id] ?? []);
const counts = (c: { inherited: number; shared: number; own: number; notApplicable: number; total: number }) => [c.inherited, c.shared, c.own, c.notApplicable, c.total].join();
assert(counts(b2) === '2,1,2,1,6' && b2.withoutProvider === 1, 'B2a: totals and objectives without a provider', b2);
assert(counts(b2.byDomain.AC) === '1,1,2,1,5' && counts(b2.byDomain.IA) === '1,0,0,0,1', 'B2b: counts per domain', b2.byDomain);
assert(b2.inherited + b2.shared + b2.own + b2.notApplicable === b2.total, 'B2c: the four buckets add up to the total');
assert(
  inheritanceSummaryText(b2) === '2 fully inherited, 1 partially inherited (shared) and 2 not inherited, of 5 applicable objectives. 1 Not applicable objective is not counted.',
  'B2d: the summary',
  inheritanceSummaryText(b2)
);
const domainRows = inheritanceDomainRows(b2, { IA: { name: 'Identification' }, AC: { name: 'Access' }, XX: { name: 'Empty' } });
assert(domainRows.map((r) => r.code).join() === 'IA,AC,XX' && domainRows[2].text === 'XX: no objectives' && domainRows[1].text.startsWith('AC: 1 inherited, 1 shared, 2 own'), 'B2e: rows follow the registry order', domainRows);
const allOwn = objectiveInheritanceBreakdown([{ id: 'C1' }], () => [row('C1[a]', 'MET'), row('C1[b]', 'NOT_STARTED')]);
assert(
  allOwn.byDomain.GEN?.total === 2 && inheritanceSummaryText(allOwn) === 'All 2 applicable objectives are your own; none is recorded as inherited or shared with a service provider.',
  'B2f: a control without a domain counts under GEN; all own gives the plain sentence',
  allOwn
);
const dup = objectiveInheritanceBreakdown(ctrls, () => [row('SAME[a]', 'MET', 'INHERITED', 'v1')]);
assert(dup.total === 1 && dup.inherited === 1, 'B3: one objective id seen twice counts once', dup);

const catalogControl = getFrameworkControls(L2)[0];
const catalog = getControlObjectives(catalogControl.id, catalogControl.title, undefined, undefined, L2);
const b4 = objectiveInheritanceBreakdown([catalogControl], () => catalog.map((o, i) => (i === 0 ? { ...o, responsibility: 'INHERITED' as const, providerVendorId: 'v1' } : o)));
assert(catalog.length > 0 && b4.inherited === 1 && b4.own === catalog.length - 1 && b4.total === catalog.length, 'B4: the real catalog, first objective Inherited', b4);

console.log('--- A label changes nothing else ---');
const withLabels = (list: AssessmentObjective[]): AssessmentObjective[] =>
  list.map((o, i) => ({ ...o, responsibility: i % 2 === 0 ? 'INHERITED' : 'SHARED', providerVendorId: 'v1' }));
const mixed = catalog.map((o, i): AssessmentObjective => ({ ...o, status: (['MET', 'NOT_MET', 'IN_PROGRESS', 'NOT_STARTED', 'NOT_APPLICABLE'] as const)[i % 5] }));
const allMet = catalog.map((o): AssessmentObjective => ({ ...o, status: 'MET' }));
assert(
  JSON.stringify(calculateControlRollup(allMet)) === JSON.stringify(calculateControlRollup(withLabels(allMet))) &&
    JSON.stringify(calculateControlRollup(mixed)) === JSON.stringify(calculateControlRollup(withLabels(mixed))),
  'L1: the control roll-up is the same with and without labels'
);

const toRecord = (list: AssessmentObjective[]): Record<string, AssessmentObjective> => Object.fromEntries(list.map((o) => [o.id, o]));
const l2Controls = getFrameworkControls(L2).slice(0, 6);
const controlStates: Record<string, ControlState> = {};
for (const [i, c] of l2Controls.entries()) {
  controlStates[c.id] = { id: c.id, tenantId: 't', status: i % 2 === 0 ? 'MET' : 'NOT_MET', implementationNotes: '', responsibleRole: 'IT', lastUpdated: '2026-01-01T00:00:00.000Z', tags: [] } as ControlState;
}
const objectivesOfAll = (label: boolean): Record<string, AssessmentObjective> => {
  const out: Record<string, AssessmentObjective> = {};
  for (const c of l2Controls) {
    const objs = getControlObjectives(c.id, c.title, undefined, undefined, L2).map((o, i): AssessmentObjective => ({ ...o, status: (['MET', 'NOT_MET', 'IN_PROGRESS'] as const)[i % 3] }));
    Object.assign(out, toRecord(label ? withLabels(objs) : objs));
  }
  return out;
};
const plainObjs = objectivesOfAll(false);
const labelledObjs = objectivesOfAll(true);
assert(
  JSON.stringify(refusedMetControls(controlStates, plainObjs, L2)) === JSON.stringify(refusedMetControls(controlStates, labelledObjs, L2)) && refusedMetControls(controlStates, plainObjs, L2).length > 0,
  'L2: the Met-control refusals are the same with and without labels'
);
assert(
  JSON.stringify(generatePOAMEntries(l2Controls, controlStates, plainObjs, L2)) === JSON.stringify(generatePOAMEntries(l2Controls, controlStates, labelledObjs, L2)),
  'L3: the POA&M is the same with and without labels'
);
// The score takes no objectives at all: its inputs are the controls, their states and the SSP identity
assert(calculateSprsScore.length === 3, 'L4: calculateSprsScore takes controls, states and the SSP identity only (no objectives)');
const meta: ReportMetadata = {
  systemName: 'S', organizationName: 'O', cageCode: '1', samStatus: 'ACTIVE', systemOwner: 'Own', primaryAssessor: 'A', boundaryDescription: 'B', systemEnvironment: 'E',
  operationalStatus: 'Operational', cloudServiceProviders: 'C', classificationLevel: 'UNCLASSIFIED // CUI', assessmentDate: '2026-09-15', version: '1', framework: L2,
  providerNames: { v1: 'Acme Cloud' },
};
const ssp1 = compileNistSSP(meta, l2Controls, controlStates, [], plainObjs);
const ssp2 = compileNistSSP(meta, l2Controls, controlStates, [], labelledObjs);
assert(JSON.stringify(ssp1.summaryMetrics) === JSON.stringify(ssp2.summaryMetrics), 'L5: the SSP summary metrics are the same with and without labels');

const ctxSource = fs.readFileSync(path.join(process.cwd(), 'src', 'context', 'AssessmentContext.tsx'), 'utf8').replace(/\r\n/g, '\n');
const from = ctxSource.indexOf('const updateObjectiveResponsibility');
const to = ctxSource.indexOf('\n  const ', from);
const slice = ctxSource.slice(from, to);
assert(from > 0 && to > from, 'L6a: the writer is found in the context source');
assert(!slice.includes('calculateControlRollup') && !slice.includes('saveControl(') && !slice.includes('controls:'), 'L6b: the writer never rolls up, updates or saves a control');

console.log('--- Browser sync ---');
const cached = (over: Partial<AssessmentObjective> = {}): AssessmentObjective => ({
  id: 'AC.L2-3.1.1[a]',
  controlId: 'AC.L2-3.1.1',
  letter: 'a',
  text: 't',
  status: 'NOT_STARTED',
  prefilledTemplate: '',
  implementationNarrative: '',
  linkedEvidenceIds: [],
  isAutoVerifiedByTelemetry: false,
  ...over,
});
const up1 = objectivesToUpload({ 'AC.L2-3.1.1[a]': cached({ responsibility: 'INHERITED', providerVendorId: 'v1' }) });
assert(
  up1.items.length === 1 && up1.items[0].responsibility === 'INHERITED' && !('providerVendorId' in up1.items[0]),
  'O1: an otherwise untouched Inherited objective goes up with its label and never its provider',
  up1
);
const up2 = objectivesToUpload({ 'AC.L2-3.1.1[a]': cached({ status: 'MET' }) });
assert(up2.items.length === 1 && !('responsibility' in up2.items[0]), 'O2: an entry without the field sends no label (an older backup never overwrites the server)', up2);
const up3 = objectivesToUpload({ 'AC.L2-3.1.1[a]': cached({ responsibility: 'OWN' }) });
assert(up3.items.length === 0, 'O2b: an untouched Own objective is still not uploaded', up3);

const rec = (over: Partial<ObjectiveRecord> = {}): ObjectiveRecord => ({
  objectiveId: 'AC.L2-3.1.1[a]',
  controlId: 'AC.L2-3.1.1',
  status: 'MET',
  narrative: '',
  linkedEvidenceIds: [],
  responsibility: 'OWN',
  providerVendorId: null,
  updatedBy: 'x',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...over,
});
const merged = mergeServerObjectives({}, { 'AC.L2-3.1.1[a]': rec({ responsibility: 'SHARED', providerVendorId: 'v1' }) });
assert(merged['AC.L2-3.1.1[a]'].responsibility === 'SHARED' && merged['AC.L2-3.1.1[a]'].providerVendorId === 'v1', 'O3a: the server record sets the label and provider');
const mergedOld = mergeServerObjectives({}, { 'AC.L2-3.1.1[a]': { ...rec(), responsibility: undefined, providerVendorId: undefined } as unknown as ObjectiveRecord });
assert(mergedOld['AC.L2-3.1.1[a]'].responsibility === 'OWN' && mergedOld['AC.L2-3.1.1[a]'].providerVendorId === null, 'O3b: a record without the fields becomes Own with no provider');

console.log('--- Backup restore keeps the provider (#334) ---');
const labelled = (id: string, over: Partial<AssessmentObjective>): [string, AssessmentObjective] => [id, cached({ id, responsibility: 'INHERITED', providerVendorId: 'v1', ...over })];
const reg = (...v: [string, string][]) => v.map(([id, name]) => ({ id, name }));
const br1 = resolveBackupProviders(Object.fromEntries([labelled('AC.L2-3.1.1[a]', { providerVendorId: 'obj1' })]), undefined, reg(['obj1', 'Acme Cloud']));
assert(br1['AC.L2-3.1.1[a]'] === 'obj1' && Object.keys(br1).length === 1, 'BR1: a provider id that is in the register stays', br1);
const br2 = resolveBackupProviders(Object.fromEntries([labelled('AC.L2-3.1.1[a]', { providerVendorId: 'gone' })]), { gone: 'Acme Cloud' }, reg(['v9', ' acme cloud ']));
assert(br2['AC.L2-3.1.1[a]'] === 'v9', 'BR2: an id that is gone is found again by the backup name (trimmed, case-insensitive)', br2);
const br3 = resolveBackupProviders(Object.fromEntries([labelled('AC.L2-3.1.1[a]', { providerVendorId: 'gone' })]), { gone: 'Acme Cloud' }, reg(['v8', 'Acme Cloud'], ['v9', 'ACME CLOUD ']));
assert(Object.keys(br3).length === 0, 'BR3: two register entries with the same name give no provider', br3);
const br4 = resolveBackupProviders(Object.fromEntries([labelled('AC.L2-3.1.1[a]', { providerVendorId: 'gone' })]), undefined, reg(['v9', 'Acme Cloud']));
assert(Object.keys(br4).length === 0, 'BR4: no backup name and the id gone gives no provider', br4);
const br5 = resolveBackupProviders(Object.fromEntries([labelled('AC.L2-3.1.1[a]', { responsibility: 'OWN', providerVendorId: 'obj1' })]), undefined, reg(['obj1', 'Acme Cloud']));
assert(Object.keys(br5).length === 0, 'BR5: an Own objective gets no provider', br5);
const br6 = objectivesToUpload({ 'AC.L2-3.1.1[a]': cached({ responsibility: 'INHERITED', providerVendorId: 'v1' }) }, undefined, { 'AC.L2-3.1.1[a]': 'v9' });
assert(br6.items.length === 1 && br6.items[0].responsibility === 'INHERITED' && br6.items[0].providerVendorId === 'v9', 'BR6: the resolved provider goes up with its label', br6);
const br6b = objectivesToUpload({ 'AC.L2-3.1.1[a]': cached({ status: 'MET' }) }, undefined, { 'AC.L2-3.1.1[a]': 'v9' });
assert(br6b.items.length === 1 && !('providerVendorId' in br6b.items[0]), 'BR6b: a provider never goes without a Shared or Inherited label', br6b);
assert(backupProviderNames(Object.fromEntries([labelled('AC.L2-3.1.1[a]', { providerVendorId: 'obj1' }), labelled('AC.L2-3.1.1[b]', { providerVendorId: 'unused2' })]), reg(['obj1', 'Acme Cloud'], ['other', 'Other'])).obj1 === 'Acme Cloud', 'BR6c: a backup names the vendors its objectives reference');
assert(Object.keys(backupProviderNames(Object.fromEntries([labelled('AC.L2-3.1.1[a]', { responsibility: 'OWN', providerVendorId: null })]), reg(['obj1', 'Acme Cloud']))).length === 0, 'BR6d: nothing referenced gives no names');
assert(
  ctxSource.includes('delete imported.backupProviderNames') && ctxSource.includes('objectivesToUpload(imported.objectives, isKnownControl, ') && ctxSource.indexOf('delete imported.backupProviderNames') < ctxSource.indexOf('setState(imported)'),
  'BR7: the restore removes the vendor names from the state before it is kept and passes the resolved providers to the upload'
);
const exportSlice = ctxSource.slice(ctxSource.indexOf('const exportAssessmentJSON'), ctxSource.indexOf('// Action: Export Markdown'));
assert(exportSlice.includes("recordExport('ASSESSMENT_BACKUP', 'json')") && !exportSlice.includes('recordAuditEvent(') && !exportSlice.includes('console.'), 'BR8: the export is recorded by kind and format only and logs nothing');

console.log('--- Responsibility filter of the matrix (#334) ---');
const obj = (status: ObjectiveStatus, responsibility?: 'OWN' | 'SHARED' | 'INHERITED') => ({ status, ...(responsibility ? { responsibility } : {}) });
assert(controlMatchesResponsibility([obj('MET', 'INHERITED')], 'PROVIDER') === true, 'RF1: an Inherited objective matches Shared or inherited');
assert(controlMatchesResponsibility([obj('MET', 'SHARED')], 'PROVIDER') === true && controlMatchesResponsibility([obj('MET', 'SHARED')], 'SHARED') === true && controlMatchesResponsibility([obj('MET', 'SHARED')], 'INHERITED') === false, 'RF2: Shared matches Shared and Shared or inherited, not Inherited');
assert(controlMatchesResponsibility([obj('NOT_APPLICABLE', 'INHERITED')], 'PROVIDER') === false, 'RF3: a Not applicable objective does not count');
assert(controlMatchesResponsibility([obj('MET')], 'OWN') === true && controlMatchesResponsibility([obj('MET')], 'SHARED') === false && controlMatchesResponsibility([obj('MET')], 'ALL') === true, 'RF4: a missing label is Own');
assert(controlMatchesResponsibility([obj('MET', 'OWN'), obj('IN_PROGRESS', 'SHARED')], 'PROVIDER') === true && controlMatchesResponsibility([obj('MET', 'OWN'), obj('IN_PROGRESS', 'SHARED')], 'OWN') === true, 'RF5: a control with mixed labels matches each label it has');
assert(controlMatchesResponsibility([], 'ALL') === true && controlMatchesResponsibility([], 'OWN') === false, 'RF6: a control without objectives matches only All');
assert(RESPONSIBILITY_FILTER_OPTIONS.join() === 'ALL,OWN,SHARED,INHERITED,PROVIDER' && RESPONSIBILITY_FILTER_LABELS.PROVIDER === 'Shared or inherited', 'RF7: the filter options and the label of the combined one');
const matrixSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'dashboard', 'AssessmentMatrix.tsx'), 'utf8').replace(/\r\n/g, '\n');
assert(
  matrixSrc.includes('controlMatchesResponsibility(') && matrixSrc.includes("setSelectedResponsibilityFilter('ALL')") && matrixSrc.includes('disabled={!objectivesReady}') && matrixSrc.includes('objectivesReady && selectedResponsibilityFilter'),
  'RF8: the matrix filters on the label once the objectives are ready, resets it with the others and disables the select until then'
);
assert(ctxSource.includes("setSelectedResponsibilityFilter('ALL');") && ctxSource.includes('selectedResponsibilityFilter,'), 'RF9: the context holds the filter and resets it on a tenant or program change');

console.log(`\n📊 TEST RESULTS: ${passed} / ${total}`);
process.exit(passed === total ? 0 : 1);
