import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'fs';
import path from 'path';
import { PAGE_HELP, PAGE_HELP_TAB, PAGE_HELP_TEXT, PAGE_HELP_VARIANTS, pageHelpVariant, pageHelpView, type PageHelpVariant } from '../src/data/pageHelp';
import { PageHelpBody } from '../src/components/common/PageHelpDialog';

/** "About this page" (#368): the help text of every screen, its framework wording, citations and the dialog / button wiring. No server. */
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

const root = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8').replace(/\r\n/g, '\n');

const FRAMEWORK_OF: Record<PageHelpVariant, string> = { CMMC_L1: 'CMMC_L1', CMMC_L2: 'CMMC_L2', NIST_800_53: 'NIST_800_53_REV5', GENERAL: 'NIST_800_171_R3' };
const CMMC_WORDS = /CMMC|SPRS|FAR 52|DFARS|32 CFR|C3PAO|\bFCI\b|Federal Contract Information|800-171|\b3\.\d{1,2}\.\d{1,2}\b|\.L[12]-|Level [12]\b/;
const NIST53_WORDS = /800-53|800-37|FISMA|FIPS 199|authorizing official|eMASS|\b(AC|AT|AU|CA|CM|CP|IA|IR|MA|MP|PE|PL|PM|PS|PT|RA|SA|SC|SI|SR)-\d+\b/;
const VENDORS = /\b(Microsoft|Google|Amazon|AWS|Azure|Wazuh|Tenable|Nessus|Qualys|CrowdStrike|SentinelOne|Action1|Okta|Splunk|Vanta|Drata|Secureframe|Hyperproof|Ollama|Llama|OpenAI|ChatGPT|Anthropic|Claude)\b/i;

const tabs = Object.keys(PAGE_HELP_TAB) as (keyof typeof PAGE_HELP_TAB)[];
const ids = Object.keys(PAGE_HELP) as (keyof typeof PAGE_HELP)[];
const viewOf = (tab: keyof typeof PAGE_HELP_TAB, v: PageHelpVariant) => pageHelpView(tab, FRAMEWORK_OF[v])!;
const linesOf = (v: NonNullable<ReturnType<typeof pageHelpView>>) => [...v.purpose, ...v.assessor, ...v.sources, ...v.goodToKnow];

// PH1: every tab maps to an entry or to none
assert(tabs.every((t) => PAGE_HELP_TAB[t] === null || PAGE_HELP_TAB[t]! in PAGE_HELP), 'PH1 every tab maps to a help entry or to none');
assert(PAGE_HELP_TAB.controls === 'matrix' && PAGE_HELP_TAB.vault === 'evidence' && PAGE_HELP_TAB.audit === 'audit_logs' && PAGE_HELP_TAB.stigs === null, 'PH1 the legacy aliases share their screen, stigs has none');

// PH2: no orphan entry
const targets = new Set(tabs.map((t) => PAGE_HELP_TAB[t]).filter((x) => x !== null));
assert(ids.every((id) => targets.has(id)) && ids.length === targets.size, 'PH2 every entry is shown by a tab and none is orphaned', { ids: ids.length, targets: targets.size });

// PH3: shape and size of every view
const shape: string[] = [];
const inRange = (n: number, lo: number, hi: number) => n >= lo && n <= hi;
for (const id of ids) {
  for (const variant of PAGE_HELP_VARIANTS) {
    const v = pageHelpView(id, FRAMEWORK_OF[variant]);
    if (!v) { shape.push(`${id}/${variant} missing`); continue; }
    if (!inRange(v.title.length, 1, 60)) shape.push(`${id}/${variant} title`);
    if (!inRange(v.purpose.length, 1, 3) || v.purpose.some((s) => !inRange(s.length, 20, 420))) shape.push(`${id}/${variant} purpose`);
    if (!inRange(v.assessor.length, 2, 6) || v.assessor.some((s) => s.length > 220)) shape.push(`${id}/${variant} assessor`);
    if (!inRange(v.sources.length, 1, 5) || v.sources.some((s) => s.length > 180)) shape.push(`${id}/${variant} sources`);
    if (!inRange(v.goodToKnow.length, 0, 3) || v.goodToKnow.some((s) => s.length > 240)) shape.push(`${id}/${variant} goodToKnow`);
    for (const list of [v.purpose, v.assessor, v.sources, v.goodToKnow]) {
      if (list.some((s) => s.length === 0 || s !== s.trim()) || new Set(list).size !== list.length) shape.push(`${id}/${variant} trim or duplicate`);
    }
  }
}
assert(shape.length === 0, 'PH3 every entry has a title, 1-3 purpose lines, 2-6 assessor lines and 1-5 sources for every framework family', shape.slice(0, 5));

// PH4: plain text only
const everyLine: string[] = [...Object.values(PAGE_HELP_TEXT).filter((x): x is string => typeof x === 'string')];
for (const id of ids) for (const variant of PAGE_HELP_VARIANTS) everyLine.push(...linesOf(viewOf(id, variant)));
assert(everyLine.every((s) => !/https?:|www\.|mailto:/i.test(s)), 'PH4 no link in any text');
assert(everyLine.every((s) => !/<\/?[a-z]/i.test(s) && !/&[a-z#0-9]+;/i.test(s)), 'PH4 no markup and no HTML entity in any text');
assert(everyLine.every((s) => !VENDORS.test(s)), 'PH4 no vendor or product name in any text');

// PH5: each family reads only its own wording
const textOf = (variant: PageHelpVariant) => ids.flatMap((id) => linesOf(viewOf(id, variant)));
assert(textOf('NIST_800_53').every((s) => !CMMC_WORDS.test(s)), 'PH5 a NIST SP 800-53 program never reads CMMC wording', textOf('NIST_800_53').filter((s) => CMMC_WORDS.test(s)));
assert(textOf('CMMC_L1').concat(textOf('CMMC_L2')).every((s) => !NIST53_WORDS.test(s)), 'PH5 a CMMC program never reads NIST SP 800-53 wording', textOf('CMMC_L1').concat(textOf('CMMC_L2')).filter((s) => NIST53_WORDS.test(s)));
assert(textOf('GENERAL').every((s) => !CMMC_WORDS.test(s) && !NIST53_WORDS.test(s)), 'PH5 the general wording names no framework', textOf('GENERAL').filter((s) => CMMC_WORDS.test(s) || NIST53_WORDS.test(s)));
assert(textOf('CMMC_L1').every((s) => !/DFARS|C3PAO|88 of 110|\bLevel 2\b/.test(s)), 'PH5 the Level 1 wording never mentions Level 2 rules');

// PH6: a plain-string line is framework-neutral
const plain: string[] = [];
for (const id of ids) {
  const e = PAGE_HELP[id];
  for (const list of [e.purpose, e.assessor, e.sources, e.goodToKnow ?? []]) for (const l of list) if (typeof l === 'string') plain.push(l);
}
assert(plain.length > 0 && plain.every((s) => !CMMC_WORDS.test(s) && !NIST53_WORDS.test(s)), 'PH6 every plain-string line is framework-neutral', plain.filter((s) => CMMC_WORDS.test(s) || NIST53_WORDS.test(s)));

// PH7: the framework family of each id
const variants: [string | null, PageHelpVariant][] = [
  ['CMMC_L1', 'CMMC_L1'], ['CMMC_L2', 'CMMC_L2'], ['NIST_800_53_REV5', 'NIST_800_53'], ['nist-800-53-r5', 'NIST_800_53'],
  ['NIST_800_171_R3', 'GENERAL'], ['SOC_2_TYPE_II', 'GENERAL'], ['HIPAA_SECURITY', 'GENERAL'], ['', 'GENERAL'], [null, 'GENERAL'], ['X', 'GENERAL'],
];
assert(variants.every(([f, want]) => pageHelpVariant(f) === want), 'PH7 each framework id reads the right wording family', variants.filter(([f, want]) => pageHelpVariant(f) !== want));

// PH8: aliases and the legacy tab
assert(JSON.stringify(pageHelpView('controls', 'CMMC_L2')) === JSON.stringify(pageHelpView('matrix', 'CMMC_L2')), 'PH8 controls shows the matrix help');
assert(JSON.stringify(pageHelpView('vault', 'CMMC_L2')) === JSON.stringify(pageHelpView('evidence', 'CMMC_L2')), 'PH8 vault shows the evidence help');
assert(JSON.stringify(pageHelpView('audit', 'CMMC_L2')) === JSON.stringify(pageHelpView('audit_logs', 'CMMC_L2')), 'PH8 audit shows the audit trail help');
assert(pageHelpView('stigs', 'CMMC_L2') === null, 'PH8 the legacy stigs tab has no help');

// PH9: pinned citations
const tools2 = viewOf('tools', 'CMMC_L2');
assert(tools2.sources.some((s) => s.includes('32 CFR 170.19')) && tools2.sources.some((s) => s.includes('DFARS 252.204-7012 (b)(2)(ii)(D)')), 'PH9 tools (CMMC L2) cites 32 CFR 170.19 and DFARS 252.204-7012');
assert(viewOf('tools', 'NIST_800_53').sources.some((s) => s.includes('SA-9')), 'PH9 tools (NIST SP 800-53) cites SA-9');
assert(viewOf('poam', 'CMMC_L1').purpose.some((s) => s.includes('does not allow a POA&M')), 'PH9 poam (CMMC L1) says no POA&M is allowed');
const poam2 = viewOf('poam', 'CMMC_L2');
assert(poam2.sources.some((s) => s.includes('32 CFR 170.21')) && poam2.sources.some((s) => s.includes('3.12.2')), 'PH9 poam (CMMC L2) cites 32 CFR 170.21 and requirement 3.12.2');
assert(poam2.purpose.some((s) => s.includes('88 of 110') && s.includes('180 days')), 'PH9 poam (CMMC L2) states the 88 of 110 and 180 day limits');
assert(viewOf('poam', 'NIST_800_53').sources.some((s) => s.includes('CA-5')), 'PH9 poam (NIST SP 800-53) cites CA-5');

// PH10: citations are written the way the app writes them
const sources = ids.flatMap((id) => PAGE_HELP_VARIANTS.flatMap((variant) => viewOf(id, variant).sources));
assert(sources.every((s) => !/32 CFR/.test(s) || /32 CFR (Part 170|170\.\d+)/.test(s)), 'PH10 32 CFR is cited as Part 170 or a 170.n section');
assert(sources.every((s) => !/DFARS/.test(s) || /DFARS 252\.204-70(12|19|20)/.test(s)), 'PH10 DFARS is cited as 252.204-7012, 7019 or 7020');
assert(sources.every((s) => !/FAR 52/.test(s) || /(^|[^D])FAR 52\.204-21/.test(s)), 'PH10 FAR is cited as 52.204-21');
assert(sources.every((s) => !/800-171 Rev\b(?!\.)/.test(s)), 'PH10 NIST SP 800-171 Rev. 2 is always written with the dot');

// PH11, PH12: the rendered body
const body = renderToStaticMarkup(React.createElement(PageHelpBody, { view: tools2 }));
const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;
assert(count(body, /<h3[ >]/g) === 4 && [PAGE_HELP_TEXT.purposeHeading, PAGE_HELP_TEXT.assessorHeading, PAGE_HELP_TEXT.sourcesHeading, PAGE_HELP_TEXT.goodToKnowHeading].every((h) => body.includes(h)), 'PH11 the body has the four section headings');
assert(count(body, /<section[ >]/g) === 4 && count(body, /<section[^>]*aria-labelledby=/g) === 4, 'PH11 each section is labelled by its heading');
assert(count(body, /<li[ >]/g) === tools2.assessor.length + tools2.sources.length + tools2.goodToKnow.length, 'PH11 one list item per assessor, source and good-to-know line');
assert(!/<a[ >]/.test(body), 'PH11 the body has no link');
const body2 = renderToStaticMarkup(React.createElement(PageHelpBody, { view: viewOf('evidence', 'CMMC_L2') }));
assert(count(body2, /<h3[ >]/g) === 3 && !body2.includes(PAGE_HELP_TEXT.goodToKnowHeading), 'PH12 a page without good-to-know lines shows three sections and no empty heading');

// PH13: the dialog source
const dialog = read('src/components/common/PageHelpDialog.tsx');
const at = dialog.indexOf('<DialogOverlay ');
assert(at >= 0 && dialog.slice(at, at + 900).includes('max-h-[85vh]'), 'PH13 the panel is capped at 85vh within the overlay');
assert(['<DialogTitle', 'onClose={onClose}', 'if (!isOpen) return null;', 'overflow-y-auto', 'role="region"', 'tabIndex={0}', 'PAGE_HELP_TEXT.disclaimer'].every((s) => dialog.includes(s)), 'PH13 the dialog is titled, closes, scrolls inside the panel and shows the disclaimer');
assert(['dangerouslySetInnerHTML', 'console.', 'localStorage', 'sessionStorage', 'href=', 'window.open'].every((s) => !dialog.includes(s)), 'PH13 the dialog has no raw HTML, logging, storage or link');

// PH14: the button source
const button = read('src/components/layout/PageHelpButton.tsx');
assert(['type="button"', 'aria-haspopup="dialog"', 'aria-label={LABEL}', 'focus-visible:ring-2 focus-visible:ring-cyan-500', "lazyScreen(() => import('../common/PageHelpDialog')", '<DeferredMount when={open}>'].every((s) => button.includes(s)), 'PH14 the button is accessible and loads the dialog on demand');
assert(!button.includes('data/pageHelp') && !button.includes("from '../common/PageHelpDialog'"), 'PH14 the button does not import the help text or the dialog eagerly');
assert(['canEdit', 'serverBacked', 'archived', 'console.', 'localStorage', 'sessionStorage'].every((s) => !button.includes(s)), 'PH14 the button is for every role and does not log or store');

// PH15: the mount
const header = read('src/components/layout/Header.tsx');
const mount = header.indexOf('<PageHelpButton />');
assert(header.includes("import { PageHelpButton } from './PageHelpButton';") && mount > header.indexOf('{/* Reset */}') && mount < header.indexOf("{/* What's new") && header.indexOf('<PageHelpButton />', mount + 1) === -1, 'PH15 the header mounts the button once, before What\'s new');
assert(!/pageHelp/.test(header), 'PH15 the header does not import the help text');
const app = read('src/App.tsx');
assert(!/pageHelp|PageHelp/.test(app), 'PH15 App.tsx does not load the help (the entry chunk stays clean)');

// PH16: the content file
const content = read('src/data/pageHelp.ts');
assert(['console.', 'localStorage', 'sessionStorage', "from 'react'", '/services/'].every((s) => !content.includes(s)) && !/\bprogramSummary\b/.test(content), 'PH16 the help text file is pure: no logging, storage, React or service import');

// PH17: the evidence help says what is recorded, not a check that is run (#371)
const evidencePurpose = viewOf('evidence', 'CMMC_L2').purpose;
assert(evidencePurpose.some((s) => s.includes('recorded when it is uploaded') && s.includes('does not re-check files on its own')) && evidencePurpose.some((s) => s.includes('Check file now')) && !evidencePurpose.some((s) => s.includes('can be detected')), 'PH17 the evidence help says the SHA-256 is recorded at upload and a file is re-checked only on request');
assert(viewOf('audit_logs', 'CMMC_L2').purpose.some((s) => s.includes('chained to the one before it with a SHA-256 hash')), 'PH17 the audit trail help still describes its hash chain');

// PH18: the audit trail help claims no more than the browser ledger does (#419)
assert(
  PAGE_HELP_VARIANTS.every((variant) => {
    const v = viewOf('audit_logs', variant);
    return v.title === 'Audit Trail' && v.goodToKnow.some((s) => s.includes('kept in this browser only')) && !linesOf(v).some((s) => /immutable|changed access/i.test(s));
  }),
  'PH18 the audit trail help says it is kept in this browser only and claims neither immutability nor access changes'
);

console.log(`\n📊 TEST RESULTS: ${passed} / ${total}`);
process.exit(passed === total ? 0 : 1);
