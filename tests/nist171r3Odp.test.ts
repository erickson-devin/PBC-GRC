import fs from 'node:fs';
import path from 'node:path';
import catalogJson from '../src/data/frameworks/nist171r3/catalog.generated.json';
import type { GeneratedR3CatalogFile } from '../src/data/frameworks/nist171r3/types';
import { DOD_ODP_DEFAULTS, draft, type DodOdpDefaults } from '../src/data/frameworks/nist171r3/odpDefaults';
import { attachDodDefaults, checkDodDefaults, dodDefaultsMeta } from '../src/data/frameworks/nist171r3/odp';
import { NIST_171_R3_CONTROLS, buildR3Controls } from '../src/data/frameworks/nist171r3/controls';
import { isDodGuidance, odpDefaultButtonLabel, odpDefaultProvenance, odpValuePlaceholder } from '../src/data/odpDefaultView';

/**
 * The DoD ODP default values for NIST SP 800-171 Rev. 3 (issue #255): the mechanism, and the draft table transcribed from the
 * text of the DoD memo. Nothing from the table is in use until a person has checked it against the memo. Pure: does not boot the server.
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

const catalog = catalogJson as unknown as GeneratedR3CatalogFile;

// ---- the committed table
const keys = Object.keys(DOD_ODP_DEFAULTS.values);
assert(keys.every((k) => catalog.odps[k] !== undefined), 'O1: every key of the committed DoD values is an ODP id of the catalog', keys.filter((k) => !catalog.odps[k]));
assert(checkDodDefaults(DOD_ODP_DEFAULTS, catalog.odps).length === 0, 'O2: the committed table passes checkDodDefaults (placement TAG, provenance when verified)', checkDodDefaults(DOD_ODP_DEFAULTS, catalog.odps));
const entries = Object.entries(DOD_ODP_DEFAULTS.values);
// The owner checked all 80 values against the memo on 2026-11-24 (docs/DOD_ODP_VERIFICATION.md). A table marked verified must
// name who verified it, and an entry nobody has checked stays out of use.
assert(DOD_ODP_DEFAULTS.meta.verified === true && DOD_ODP_DEFAULTS.meta.verifiedBy.trim() !== '' && entries.every(([, v]) => v.verified === true), 'O3: the committed DoD table is verified: the table and every entry are marked verified and the verifier is named', { verified: DOD_ODP_DEFAULTS.meta.verified, verifiedBy: DOD_ODP_DEFAULTS.meta.verifiedBy, unverifiedEntries: entries.filter(([, v]) => !v.verified).map(([k]) => k) });
assert(/^\d{4}-\d{2}-\d{2}$/.test(DOD_ODP_DEFAULTS.meta.date) && /^[0-9a-f]{64}$/.test(DOD_ODP_DEFAULTS.meta.sha256) && DOD_ODP_DEFAULTS.meta.transcribedBy !== '' && /^https:\/\/[^/]+\.(gov|mil)\//.test(DOD_ODP_DEFAULTS.meta.url), 'O4: the table records the memo date, a government address for the memo, the sha256 of the PDF it was read from and who transcribed it', DOD_ODP_DEFAULTS.meta);
const checklist = fs.readFileSync(path.join(process.cwd(), 'docs', 'DOD_ODP_VERIFICATION.md'), 'utf8');
const ticked = [...checklist.matchAll(/^\| (\S+) \| (\d+) \| `([^`]+)` \| .* \| \[[xX]\] \|\s*$/gm)].map((m) => ({ memoId: m[1], page: Number(m[2]), id: m[3] }));
assert(ticked.length === entries.length && ticked.every((t) => DOD_ODP_DEFAULTS.values[t.id]?.memoId === t.memoId && DOD_ODP_DEFAULTS.values[t.id]?.page === t.page), 'O4m: the verification checklist has a ticked row for every entry, with the same memo identifier and page', { ticked: ticked.length, entries: entries.length });
const flat = (s: string) => s.replace(/<br>/g, ' ').replace(/\\\|/g, '|').replace(/\s+/g, ' ').trim();
const checklistValues = new Map([...checklist.matchAll(/^\| \S+ \| \d+ \| `([^`]+)` \| (.*) \| \[[xX ]\] \|\s*$/gm)].map((m) => [m[1], flat(m[2])]));
assert(entries.every(([k, v]) => checklistValues.get(k) === flat(v.value)), 'O4n: every value in the table is the value that was ticked in the checklist', entries.filter(([k, v]) => checklistValues.get(k) !== flat(v.value)).map(([k]) => k));
const tagIds = Object.entries(catalog.odps).filter(([, o]) => o.placement === 'TAG').map(([id]) => id);
assert(keys.length === tagIds.length && tagIds.every((id) => DOD_ODP_DEFAULTS.values[id] !== undefined), 'O4a: the draft has one entry for every ODP that has a statement tag of its own', { keys: keys.length, tags: tagIds.length, missing: tagIds.filter((id) => !DOD_ODP_DEFAULTS.values[id]) });
assert(entries.every(([, v]) => v.value.trim() !== '' && v.value === v.value.trim() && Number.isInteger(v.page) && v.page >= 3 && v.page <= 53), 'O4b: every entry has a value and a page of Attachment A (3 to 53)', entries.filter(([, v]) => v.value.trim() === '' || !(v.page >= 3 && v.page <= 53)).map(([k]) => k));
// "A.03.01.01.ODP[01]" belongs to requirement 03.01.01, and its memo identifier starts with that number
assert(entries.every(([k, v]) => typeof v.memoId === 'string' && (v.memoId === k.slice(2, 10) || v.memoId.startsWith(`${k.slice(2, 10)}.`))), 'O4c: every memo identifier belongs to the requirement of its key', entries.filter(([k, v]) => !(v.memoId === k.slice(2, 10) || (v.memoId ?? '').startsWith(`${k.slice(2, 10)}.`))).map(([k]) => k));
const memoIds = entries.map(([, v]) => v.memoId);
assert(new Set(memoIds).size === memoIds.length, 'O4d: no memo identifier is used twice', memoIds.filter((m, i) => memoIds.indexOf(m) !== i));
// within a requirement the memo lists its ODPs in statement order, and the pages never go backwards through the table
const orderProblems: string[] = [];
for (const r of catalog.requirements) {
  const ids = r.odps.map((id) => DOD_ODP_DEFAULTS.values[id]?.memoId ?? '');
  if (ids.join('|') !== [...ids].sort().join('|')) orderProblems.push(r.id);
}
assert(orderProblems.length === 0, 'O4e: within each requirement the memo identifiers follow the order of the statement tags', orderProblems);
const pages = catalog.requirements.flatMap((r) => r.odps.map((id) => DOD_ODP_DEFAULTS.values[id]?.page ?? 0));
assert(pages.every((p, i) => i === 0 || p >= pages[i - 1]), 'O4f: the pages rise through the catalog, as the memo follows the order of the requirements', pages);
assert(entries.every(([, v]) => !/[a-z]\d(\s|,|$)/.test(v.value.replace(/\b(R2|SP 800-\d+|OMB21-31 ML 1)\b/g, ''))), 'O4g: no footnote mark of the memo is left on a word', entries.filter(([, v]) => /[a-z]\d(\s|,|$)/.test(v.value.replace(/\b(R2|SP 800-\d+|OMB21-31 ML 1)\b/g, ''))).map(([k]) => k));
// the verified table at work: every tagged parameter of the catalog gets its DoD value
const verifiedControls = NIST_171_R3_CONTROLS;
const withDefault = verifiedControls.flatMap((c) => (c.parameters ?? []).filter((p) => p.defaultSource === 'DOD_ODP'));
const allParameters = verifiedControls.flatMap((c) => c.parameters ?? []);
assert(withDefault.length === keys.length && withDefault.length === allParameters.length, 'O4h: every parameter of the Rev. 3 catalog as shipped takes a DoD value', { withDefault: withDefault.length, parameters: allParameters.length });
assert(checkDodDefaults(DOD_ODP_DEFAULTS, catalog.odps).length === 0 && checkDodDefaults({ ...DOD_ODP_DEFAULTS, meta: { ...DOD_ODP_DEFAULTS.meta, url: '' } }, catalog.odps).length === 1, 'O4i: a verified table without the address of the memo fails checkDodDefaults');
// an entry changed later goes back to unverified and drops out of use, alone
const oneDraft: DodOdpDefaults = { ...DOD_ODP_DEFAULTS, values: { ...DOD_ODP_DEFAULTS.values, 'A.03.01.01.ODP[01]': draft('03.01.01.f.02', 3, 'changed') } };
const afterDraft = attachDodDefaults(buildR3Controls(), oneDraft).flatMap((c) => (c.parameters ?? []).filter((p) => p.defaultSource === 'DOD_ODP'));
assert(afterDraft.length === keys.length - 1 && !afterDraft.some((p) => p.id === '03.01.01#1'), 'O4l: an entry put back to draft is the only one that is no longer offered', afterDraft.length);
const p3101 = verifiedControls.find((c) => c.id === '03.01.01')!.parameters!;
assert(p3101.length === 6 && p3101[0].defaultValue === 'at most 90 days' && p3101[5].defaultValue === 'the work period ends, for privileged users at a minimum', 'O4j: 03.01.01 takes its six values in statement order', p3101.map((p) => p.defaultValue));
const p3604 = verifiedControls.find((c) => c.id === '03.06.04')!.parameters!;
assert(p3604.length === 4 && p3604[0].defaultValue!.startsWith('ten (10) days') && p3604[3].defaultValue!.startsWith('significant, novel incidents'), 'O4k: 03.06.04 takes time period, frequency, frequency, events in that order', p3604.map((p) => p.defaultValue));
assert(dodDefaultsMeta()?.date === '2025-04-10', 'O5: dodDefaultsMeta gives the memo date now that the table is verified', dodDefaultsMeta());
assert(buildR3Controls().every((c) => (c.parameters ?? []).every((p) => p.defaultValue === undefined && p.defaultSource === undefined)), 'O6: the catalog itself carries no default: the DoD values are added on top by attachDodDefaults');

// ---- a fixture table
const tagOdps = Object.entries(catalog.odps).filter(([, o]) => o.placement === 'TAG');
const req = catalog.requirements.find((r) => r.odps.length >= 2 && r.odps.every((id) => catalog.odps[id]?.placement === 'TAG'));
assert(!!req, 'O7: the catalog has a requirement with two tagged ODPs to test with');
if (req) {
  const [first, second] = req.odps;
  const fixture: DodOdpDefaults = {
    meta: { ...DOD_ODP_DEFAULTS.meta, date: '2000-01-01', url: 'https://example.invalid/memo', sha256: 'a'.repeat(64), verified: true },
    values: { [first]: { value: 'FIXTURE ONE', page: 1, verified: true }, [second]: { value: 'FIXTURE TWO', page: 2, verified: false } },
  };
  const before = JSON.stringify(buildR3Controls());
  const input = buildR3Controls();
  const out = attachDodDefaults(input, fixture);
  assert(JSON.stringify(input) === before, 'O8: attachDodDefaults does not change its input');
  const c = out.find((x) => x.id === req.id)!;
  const p1 = c.parameters!.find((p) => p.id === `${req.id}#1`)!;
  const p2 = c.parameters!.find((p) => p.id === `${req.id}#2`)!;
  assert(p1.defaultValue === 'FIXTURE ONE' && p1.defaultSource === 'DOD_ODP', 'O9: the verified entry sets defaultValue and defaultSource on parameter #1', p1);
  assert(p2.defaultValue === undefined && p2.defaultSource === undefined, 'O10: the unverified entry sets nothing on parameter #2', p2);
  const withValue = out.flatMap((x) => (x.parameters ?? []).filter((p) => p.defaultValue !== undefined).map((p) => p.id));
  assert(withValue.length === 1 && withValue[0] === `${req.id}#1`, 'O11: only that one parameter in the whole catalog has a default', withValue);
  const off = attachDodDefaults(buildR3Controls(), { ...fixture, meta: { ...fixture.meta, verified: false } });
  assert(off.every((x) => (x.parameters ?? []).every((p) => p.defaultValue === undefined)), 'O12: meta.verified false: no parameter has a defaultValue even with verified entries');
  assert(dodDefaultsMeta(fixture)?.date === '2000-01-01', 'O13: dodDefaultsMeta returns the meta when verified');

  assert(checkDodDefaults(fixture, catalog.odps).length === 0, 'O14: a well-formed verified fixture passes checkDodDefaults');
  assert(checkDodDefaults({ ...fixture, meta: { ...fixture.meta, sha256: '' } }, catalog.odps).length === 1, 'O15: a verified table without a 64-hex sha256 fails checkDodDefaults');
  assert(checkDodDefaults({ ...fixture, meta: { ...fixture.meta, date: '' } }, catalog.odps).length === 1, 'O16: a verified table without a date fails checkDodDefaults');
  assert(checkDodDefaults({ ...fixture, values: { 'A.99.99.99.ODP[01]': { value: 'x', page: 1, verified: true } } }, catalog.odps).length === 1, 'O17: an unknown ODP id fails checkDodDefaults');
}
const notTag = Object.entries(catalog.odps).find(([, o]) => o.placement !== 'TAG');
if (notTag) {
  const bad: DodOdpDefaults = { meta: DOD_ODP_DEFAULTS.meta, values: { [notTag[0]]: { value: 'x', page: 1, verified: true } } };
  assert(checkDodDefaults(bad, catalog.odps).length === 1, 'O18: an ODP with placement NESTED or OBJECTIVES cannot take a default');
}
assert(tagOdps.length > 0, 'O19: the catalog has ODPs with their own statement tag');

// ---- the panel's wording (UI plan case 22)
assert(odpDefaultButtonLabel({}) === null && odpDefaultButtonLabel({ defaultSource: 'DOD_ODP' }) === null, 'O20: no defaultValue: no button label');
assert(odpDefaultButtonLabel({ defaultValue: 'x', defaultSource: 'DOD_ODP' }) === 'Use DoD value (x)', 'O21: a DoD value reads "Use DoD value (x)"');
const long = 'v'.repeat(100);
const longLabel = odpDefaultButtonLabel({ defaultValue: long, defaultSource: 'DOD_ODP' })!;
assert(longLabel.startsWith('Use DoD value (') && longLabel.includes('…') && !longLabel.includes(long) && longLabel === `Use DoD value (${'v'.repeat(60)}…)`, 'O22: a 100-character DoD value is truncated to 60 with an ellipsis', longLabel);
assert(odpDefaultButtonLabel({ defaultValue: 'every 90 days' }) === 'Use baseline (every 90 days)', 'O23: any other default keeps "Use baseline (x)"');
assert(odpDefaultProvenance({ defaultValue: 'x' }, { date: '2000-01-01' }) === null && odpDefaultProvenance({}, null) === null, 'O24: no provenance without DOD_ODP');
const prov = odpDefaultProvenance({ defaultValue: 'x', defaultSource: 'DOD_ODP' }, { date: '2000-01-01' })!;
assert(prov.includes('(2000-01-01)') && prov.includes('Confirm it applies to your contract before using it.'), 'O25: DoD provenance names the memo date and asks the reader to confirm');
assert(!odpDefaultProvenance({ defaultValue: 'x', defaultSource: 'DOD_ODP' }, null)!.includes('('), 'O26: a null meta drops the date');

// long, multi-line and guidance values (the real table has all three)
const guidance = { defaultValue: 'Guidance: At a minimum, establish a policy.', defaultSource: 'DOD_ODP' as const };
assert(isDodGuidance(guidance) && !isDodGuidance({ defaultValue: 'at least weekly', defaultSource: 'DOD_ODP' }) && !isDodGuidance({ defaultValue: 'Guidance: x' }), 'O29: a DoD entry that starts with "Guidance:" is guidance; a value, or a default of another source, is not');
assert(odpDefaultButtonLabel(guidance) === 'Use DoD guidance text', 'O30: a guidance entry is not offered as a "DoD value"', odpDefaultButtonLabel(guidance));
const guidanceProv = odpDefaultProvenance(guidance, { date: '2025-04-10' })!;
assert(guidanceProv.includes('gives guidance, not a value') && guidanceProv.includes('(2025-04-10)') && !guidanceProv.startsWith('DoD value'), 'O31: the line under a guidance entry says it is guidance and to write an explicit value', guidanceProv);
assert(odpDefaultButtonLabel({ defaultValue: 'first line\n  a) second line', defaultSource: 'DOD_ODP' }) === 'Use DoD value (first line a) second line)', 'O32: line breaks in a DoD value read as spaces on the button');
assert(odpValuePlaceholder({ defaultValue: 'at least weekly', defaultSource: 'DOD_ODP' }) === 'e.g. at least weekly', 'O33: a short default is shown as the placeholder');
assert(odpValuePlaceholder({ defaultValue: 'v'.repeat(61), defaultSource: 'DOD_ODP' }) === 'An explicit value, e.g. every 90 days' && odpValuePlaceholder(guidance) === 'An explicit value, e.g. every 90 days' && odpValuePlaceholder({}) === 'An explicit value, e.g. every 90 days', 'O34: a long default, a guidance entry and no default keep the general placeholder');
const guidanceIds = entries.filter(([, v]) => isDodGuidance({ defaultValue: v.value, defaultSource: 'DOD_ODP' })).map(([, v]) => v.memoId);
assert(guidanceIds.join(',') === '03.01.20.b,03.04.06.b,03.13.10,03.16.01', 'O35: the four entries the memo gives as guidance are the ones recognised as guidance', guidanceIds);

const panel = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'matrix', 'OdpPanel.tsx'), 'utf8');
assert(panel.includes('odpDefaultButtonLabel(') && panel.includes('odpDefaultProvenance(') && panel.includes("'DOD_ODP'"), 'O27: OdpPanel uses odpDefaultButtonLabel and odpDefaultProvenance');
assert(!panel.includes('Use baseline ('), 'O28: the "Use baseline" wording now lives in odpDefaultView, not in the panel');

console.log(`\n📊 TEST RESULTS: ${passed} / ${total}`);
if (passed !== total) process.exitCode = 1;
