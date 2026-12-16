import fs from 'fs';
import os from 'os';
import path from 'path';
import { analyze, countForFail, discoverEntries, filterNewFindings, formatReport, parseArgs } from '../scripts/findUnused';

/** The dead-code report (scripts/findUnused.ts): a fixture tree with one case per rule, then a smoke run on this repository. No server. */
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

const lines = (...l: string[]) => l.join('\n') + '\n';
const FILES: Record<string, string> = {
  'src/main.ts': lines(
    "import { used, type Shape } from './lib';",
    "import def from './withDefault';",
    "import { reexported } from './barrel';",
    "import * as ns from './nsTarget';",
    "import { Widget } from './widget';",
    "import './deadWidget';",
    "export const load = () => import('./lazy').then((m) => m.LazyThing);",
    'const s: Shape = { n: used() + def() + reexported + ns.nsUsed + Widget };',
    'void s;',
  ),
  'src/lib.ts': lines(
    'export interface Shape { n: number }',
    'export function used(): number { return localOnly; }',
    'export const localOnly = 3;',
    'export function deadExport(): number { return 2; }',
    'export function testOnly(): number { return 4; }',
    'export function allowed(): number { return 5; }',
    'export function onlyOrphanUses(): number { return 6; }',
  ),
  'src/withDefault.ts': lines('export default function () { return 1; }', 'export const unusedNamed = 1;'),
  'src/widget.ts': lines('export const Widget = 1;', 'export default Widget;'),
  'src/deadWidget.ts': lines('export const Gadget = 1;', 'export default Gadget;'),
  'src/barrel.ts': lines("export * from './leaf';", "export { leafB as renamed } from './leaf';"),
  'src/leaf.ts': ['export const reexported = 1;', 'export const leafUnused = 2;', 'export const leafB = 3;', ''].join('\r\n'),
  'src/nsTarget.ts': lines('export const nsUsed = 1;', 'export const nsUnused = 2;'),
  'src/lazy.ts': lines('export const LazyThing = 1;', 'export const LazyOther = 2;'),
  'src/orphan.ts': lines("import { onlyOrphanUses } from './lib';", 'export const nobody = onlyOrphanUses();'),
  'server/index.ts': lines(
    "import { fork } from 'child_process';",
    "import { fileURLToPath } from 'url';",
    "export const run = () => fork(fileURLToPath(new URL('./child.ts', import.meta.url)));",
  ),
  'server/child.ts': lines('export const childOnly = 1;'),
  'tests/lib.test.ts': lines("import { testOnly } from '../src/lib';", 'export const t = testOnly();', "const p = 'src/orphan.ts';", 'void p;'),
};

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'find-unused-'));
try {
  for (const [rel, body] of Object.entries(FILES)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), body);
  }
  const r = analyze({
    rootDir: dir,
    scanDirs: ['src', 'server'],
    importerDirs: ['tests'],
    entries: ['src/main.ts', 'server/index.ts'],
    allow: {
      roots: [],
      exports: [
        { file: 'src/lib.ts', symbol: 'allowed', reason: 'fixture' },
        { file: 'src/lib.ts', symbol: 'gone', reason: 'stale' },
      ],
      files: [],
    },
  });
  const find = (file: string, symbol: string) => r.findings.find((f) => f.file === file && f.symbol === symbol);
  const unusedKeys = r.findings.filter((f) => f.kind === 'unused-export').map((f) => `${f.file} ${f.symbol}`).sort();
  const EXPECTED_UNUSED = [
    'src/barrel.ts renamed',
    'src/lazy.ts LazyOther',
    'src/leaf.ts leafB',
    'src/leaf.ts leafUnused',
    'src/lib.ts deadExport',
    'src/lib.ts onlyOrphanUses',
    'src/nsTarget.ts nsUnused',
    'src/withDefault.ts unusedNamed',
    'src/widget.ts default',
    'src/deadWidget.ts Gadget',
    'src/deadWidget.ts default',
    'server/child.ts childOnly',
    'server/index.ts run',
    'src/main.ts load',
  ];

  console.log('--- Fixture analysis ---');
  assert(JSON.stringify(unusedKeys) === JSON.stringify([...EXPECTED_UNUSED].sort()), `F1 the unused exports are exactly the ${EXPECTED_UNUSED.length} expected`, unusedKeys);
  assert(!r.findings.some((f) => f.symbol === 'testOnly') && !r.allowed.some((f) => f.symbol === 'testOnly'), 'F2 an export only a test imports is not reported');
  assert(!find('src/leaf.ts', 'reexported') && find('src/barrel.ts', 'renamed')?.line === 2, 'F3 a name reached through export * is used; an unused named re-export is reported at its line');
  assert(find('src/leaf.ts', 'leafB')?.line === 3, 'F4 the line is right in a CRLF file');
  assert(!find('src/lazy.ts', 'LazyThing') && !!find('src/lazy.ts', 'LazyOther'), 'F5 import().then((m) => m.X) uses only X');
  assert(!find('src/lib.ts', 'Shape'), 'F6 a type used through a type-only import specifier is used');
  assert(!find('src/withDefault.ts', 'default') && !!find('src/withDefault.ts', 'unusedNamed'), 'F7 a default import uses the default export only');
  assert(
    find('src/widget.ts', 'default')?.kind === 'unused-export' && !find('src/widget.ts', 'Widget'),
    'F7b an `export default X` nobody imports is reported even though X is used by name',
  );
  assert(
    find('src/deadWidget.ts', 'Gadget')?.kind === 'unused-export' && find('src/deadWidget.ts', 'default')?.kind === 'unused-export',
    'F7c `export default X` is not a use of X: a value dead under both names is reported twice, not hidden as local-only',
  );
  assert(!find('src/nsTarget.ts', 'nsUsed') && !!find('src/nsTarget.ts', 'nsUnused'), 'F8 a namespace import uses the members it reads');
  assert(
    !r.findings.some((f) => f.symbol === 'allowed') && r.allowed.some((f) => f.symbol === 'allowed' && f.reason === 'fixture') && r.staleAllow.some((s) => s.includes('gone')),
    'F9 allow-listed finding moves to allowed; an entry that matches nothing is stale',
    { allowed: r.allowed.length, stale: r.staleAllow },
  );
  assert(find('src/lib.ts', 'localOnly')?.kind === 'local-only-export', 'F10 an export used only in its own file is local-only');
  const orphans = r.findings.filter((f) => f.kind === 'orphan-file');
  assert(
    orphans.length === 1 && orphans[0].file === 'src/orphan.ts' && !!orphans[0].textRefs?.includes('tests/lib.test.ts:3') && !r.findings.some((f) => f.symbol === 'nobody'),
    'F11 one orphan, annotated with the test that reads its path as text; its exports are not listed',
    orphans,
  );
  assert(find('src/lib.ts', 'onlyOrphanUses')?.kind === 'unused-export', 'F12 an import from an orphan does not count as a use');
  assert(!orphans.some((f) => f.file === 'server/child.ts'), 'F13 a file loaded by new URL() is not an orphan');
  assert(!r.findings.some((f) => f.file.startsWith('tests/')), 'F14 test files are never reported');
  assert(countForFail(r) === EXPECTED_UNUSED.length + 1, 'F15 countForFail is the unused exports plus the orphan', countForFail(r));

  console.log('\n--- --base filter ---');
  const keys = (fs: typeof r.findings) => fs.map((f) => `${f.file} ${f.symbol ?? ''}`.trim()).sort();
  assert(
    JSON.stringify(keys(filterNewFindings(r.findings, new Set(['src/leaf.ts']), new Set(), new Set()))) === JSON.stringify(['src/leaf.ts leafB', 'src/leaf.ts leafUnused']),
    'F16 a changed file keeps its findings only',
  );
  assert(
    JSON.stringify(keys(filterNewFindings(r.findings, new Set(), new Set(['deadExport']), new Set()))) === JSON.stringify(['src/lib.ts deadExport']),
    'F17 a removed identifier keeps the export of that name',
  );
  assert(
    JSON.stringify(keys(filterNewFindings(r.findings, new Set(), new Set(), new Set(['./orphan'])))) === JSON.stringify(['src/orphan.ts']),
    'F18 a removed import path keeps the orphan of that name',
  );

  console.log('\n--- Arguments and report ---');
  assert(JSON.stringify(parseArgs(['--fail'])) === JSON.stringify({ fail: true, base: null, local: false, help: false }), 'F19 --fail');
  const withBase = parseArgs(['--base', 'origin/main']);
  assert(!('error' in withBase) && withBase.base === 'origin/main', 'F20 --base takes a ref');
  assert('error' in parseArgs(['--base']) && 'error' in parseArgs(['--bogus']), 'F21 --base without a value and an unknown flag are errors');
  const help = parseArgs(['--help']);
  assert(!('error' in help) && help.help, 'F21b --help');
  const report = formatReport(r, { showLocal: false, elapsedMs: 1234 });
  assert(report.includes('Unused exports') && /src\/lib\.ts:\d+\s+deadExport/.test(report) && report.includes('Summary:'), 'F22 the report lists the unused export with file and line');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('\n--- This repository ---');
{
  const root = process.cwd();
  const allowRaw = JSON.parse(fs.readFileSync(path.join(root, 'scripts', 'findUnused.allow.json'), 'utf8'));
  const entries = discoverEntries(root);
  const real = analyze({ rootDir: root, scanDirs: ['src', 'server', 'scripts'], importerDirs: ['tests'], entries, extraImporters: ['vite.config.ts'], allow: allowRaw });
  const orphanFiles = real.findings.filter((f) => f.kind === 'orphan-file').map((f) => f.file);
  assert(!orphanFiles.includes('server/ssp/extractChild.ts') && !orphanFiles.includes('src/main.tsx'), 'F23a the forked child and the Vite entry are not orphans');
  assert(!real.findings.some((f) => f.file.startsWith('tests/') || f.file === 'vite.config.ts'), 'F23b no finding in tests or vite.config.ts');
  assert(!real.findings.some((f) => f.file === 'scripts/entryChunkBudget.ts' && f.kind !== 'local-only-export'), 'F23c what vite.config.ts imports is used');
  assert(real.staleAllow.length === 0, 'F23d the allow file has no stale entry', real.staleAllow);
  for (const e of ['src/main.tsx', 'server/index.ts', 'server/dev.ts', 'scripts/verifyRls.ts']) {
    assert(entries.includes(e), `F24 discoverEntries finds ${e}`);
  }
}

console.log(`\n📊 TEST RESULTS: ${passed} / ${total}`);
process.exit(passed === total ? 0 : 1);
