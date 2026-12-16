import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import ts from 'typescript';

/**
 * Dead-code report: exports nobody imports, and files nothing reaches. `npm run dead-code` (see --help for the flags).
 *
 * The analysis is syntactic: every .ts / .tsx file is parsed on its own (no type checker, so it takes a second or two)
 * and imports are matched to exports by name. Tests count as importers, so an export only a test uses is not reported.
 * A file nothing reaches from an entry (see discoverEntries) is an orphan; its own exports are not listed separately.
 * An import from an orphan does not count as a use.
 *
 * `--base <ref>` keeps only the findings that look new relative to the merge base of <ref>: findings in a changed file,
 * exports whose name appears on a removed line, and orphans whose module name appears in a removed import path. The
 * working tree is compared (committed and uncommitted changes, plus untracked files). It is a heuristic, so:
 *   - it over-reports the older findings of a file you touched;
 *   - it over-reports when a removed line merely shares a name with an unrelated export;
 *   - it misses an export that became unused because an `export *` line was removed from a barrel;
 *   - CI would need the base ref fetched (a shallow clone has no merge base), which is why no CI step uses it.
 *
 * Blind spots of the syntactic approach:
 *   - a local name that shadows an export inflates the "used only in its own file" count;
 *   - a namespace or dynamic import used in a way the script cannot follow (passed to a function, spread, iterated)
 *     counts as using every export of that module;
 *   - class and enum members are not analysed;
 *   - a module path built at run time is missed (none exists today; paths given as literals to new URL(), fork(),
 *     spawn() and the like, are followed).
 */

interface AllowList {
  roots: { file: string; reason: string }[];
  exports: { file: string; symbol: string; reason: string }[];
  files: { file: string; reason: string }[];
}

interface AnalyzeOptions {
  rootDir: string;
  /** Directories whose files are reported on. */
  scanDirs: string[];
  /** Directories whose files only count as users (tests). */
  importerDirs: string[];
  /** Files that start the reachability walk (repo-relative). */
  entries: string[];
  /** Single files outside the scanned directories that import scanned files (vite.config.ts). */
  extraImporters?: string[];
  allow?: AllowList;
  /** Path prefixes that are report-only; defaults to FROZEN_PREFIXES. */
  frozen?: string[];
}

interface Finding {
  kind: 'unused-export' | 'local-only-export' | 'orphan-file';
  file: string;
  line: number;
  symbol?: string;
  isType?: boolean;
  frozen?: boolean;
  /** Orphans only: tests that name the file in a string (read as text, not imported). */
  textRefs?: string[];
  /** Allow-listed findings only. */
  reason?: string;
}

interface AnalyzeResult {
  findings: Finding[];
  allowed: Finding[];
  staleAllow: string[];
  /** `file:line spec` of relative imports that matched no file. */
  warnings: string[];
  fileCount: number;
  exportCount: number;
}

/** Files the project never edits by hand (generated catalogs, the tuned SSP pipeline): reported, never failed on. */
const FROZEN_PREFIXES = [
  'server/ssp/analyze.ts',
  'server/ssp/retrieval.ts',
  'server/ssp/retrieval53.ts',
  'server/ssp/controlMapper.ts',
  'server/ssp/gapAnalysis.ts',
  'server/ssp/prompts.ts',
  'server/ssp/scope.ts',
  'server/ssp/grounding.ts',
  'src/data/frameworks/',
  'src/data/stigs/',
];

type Names = Set<string> | 'ALL' | 'NONE';

interface LocalExport { name: string; local?: string; line: number; isType: boolean; used: boolean }
interface ReExportName { exported: string; imported: string; line: number; isType: boolean; used: boolean }
interface ReExport { spec: string; line: number; star: boolean; names: ReExportName[] }
interface ImportRef { spec: string; line: number; names: Names }
interface FileInfo {
  rel: string;
  isDecl: boolean;
  exports: Map<string, LocalExport>;
  reexports: ReExport[];
  imports: ImportRef[];
  pathLoads: string[];
  textRefs: { target: string; line: number }[];
  uses: Map<string, number>;
}

const SKIP_DIRS = new Set(['node_modules', 'dist', 'fixtures']);
const PATH_LITERAL = /^(src|server|scripts)\/.+\.tsx?$/;
const PROCESS_CALLS = new Set(['fork', 'spawn', 'spawnSync', 'execFile', 'execFileSync']);

function walk(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name) && !entry.name.startsWith('.')) walk(path.join(dir, entry.name), out);
    } else if (/\.tsx?$/.test(entry.name)) {
      out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

const toRel = (rootDir: string, abs: string) => path.relative(rootDir, abs).split(path.sep).join('/');

function lineOf(sf: ts.SourceFile, node: ts.Node): number {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

function mergeNames(a: Names, b: Names): Names {
  if (a === 'ALL' || b === 'ALL') return 'ALL';
  if (a === 'NONE') return b;
  if (b === 'NONE') return a;
  return new Set([...a, ...b]);
}

/** True when the identifier names a declaration or a property key, not a reference to a binding. */
function isNonReference(id: ts.Identifier): boolean {
  const p = id.parent as ts.Node & { name?: ts.Node; propertyName?: ts.Node };
  if (!p) return false;
  if (ts.isShorthandPropertyAssignment(p)) return false;
  if (p.name === id) return true;
  if ((ts.isBindingElement(p) || ts.isImportSpecifier(p) || ts.isExportSpecifier(p)) && p.propertyName === id) return true;
  if (ts.isQualifiedName(p) && p.right === id) return true;
  return false;
}

/** Which members of a namespace object (an `import * as ns`, or the module a dynamic import resolved to) are read inside `root`. */
function trackNamespace(root: ts.Node, name: string): Names {
  const names = new Set<string>();
  let all = false;
  const visit = (n: ts.Node) => {
    if (ts.isIdentifier(n) && n.text === name) {
      const p = n.parent;
      if (ts.isPropertyAccessExpression(p) && p.expression === n) names.add(p.name.text);
      else if (ts.isQualifiedName(p) && p.left === n) names.add(p.right.text);
      else if (!isNonReference(n) && !ts.isNamespaceImport(p)) all = true;
    }
    ts.forEachChild(n, visit);
  };
  visit(root);
  return all ? 'ALL' : names.size > 0 ? names : 'NONE';
}

function bindingNames(pattern: ts.ObjectBindingPattern): Names {
  const names = new Set<string>();
  for (const el of pattern.elements) {
    if (el.dotDotDotToken) return 'ALL';
    names.add(el.propertyName && ts.isIdentifier(el.propertyName) ? el.propertyName.text : ts.isIdentifier(el.name) ? el.name.text : '');
  }
  names.delete('');
  return names.size > 0 ? names : 'ALL';
}

/** What a dynamic `import('lit')` call takes from its module, judged from how the result is bound. */
function dynamicImportNames(call: ts.CallExpression): Names {
  let cur: ts.Node = call;
  while (cur.parent && (ts.isAwaitExpression(cur.parent) || ts.isParenthesizedExpression(cur.parent))) cur = cur.parent;
  const p = cur.parent;
  if (ts.isVariableDeclaration(p) && p.initializer === cur) {
    if (ts.isObjectBindingPattern(p.name)) return bindingNames(p.name);
    if (ts.isIdentifier(p.name)) {
      // The enclosing block: `const db = await import(...)` is repeated with different modules in one test file.
      const scope = p.parent?.parent?.parent ?? p.getSourceFile();
      return trackNamespace(scope, p.name.text);
    }
    return 'ALL';
  }
  if (ts.isPropertyAccessExpression(p) && p.expression === cur) {
    if (p.name.text === 'catch') return 'NONE';
    if (p.name.text === 'then') {
      const outer = p.parent;
      const fn = ts.isCallExpression(outer) && outer.expression === p ? outer.arguments[0] : undefined;
      if (fn && (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))) {
        const param = fn.parameters[0];
        if (!param) return 'NONE';
        if (ts.isObjectBindingPattern(param.name)) return bindingNames(param.name);
        if (ts.isIdentifier(param.name)) return trackNamespace(fn.body, param.name.text);
      }
      return 'ALL';
    }
    return new Set([p.name.text]);
  }
  if (ts.isExpressionStatement(p) || ts.isVoidExpression(p)) return 'NONE';
  return 'ALL';
}

function collectStrings(node: ts.Node, out: string[]) {
  if (ts.isStringLiteralLike(node)) out.push(node.text);
  else if (ts.isArrayLiteralExpression(node)) node.elements.forEach((e) => collectStrings(e, out));
}

function parseFile(rootDir: string, rel: string, isImporter: boolean): FileInfo {
  const text = fs.readFileSync(path.join(rootDir, rel), 'utf8');
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, rel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const info: FileInfo = {
    rel,
    isDecl: rel.endsWith('.d.ts'),
    exports: new Map(),
    reexports: [],
    imports: [],
    pathLoads: [],
    textRefs: [],
    uses: new Map(),
  };
  const dir = path.posix.dirname(rel);
  const addExport = (name: string, local: string | undefined, node: ts.Node, isType: boolean) => {
    if (!info.exports.has(name)) info.exports.set(name, { name, local, line: lineOf(sf, node), isType, used: false });
  };
  const addBinding = (b: ts.BindingName, node: ts.Node) => {
    if (ts.isIdentifier(b)) addExport(b.text, b.text, node, false);
    else for (const el of b.elements) if (!ts.isOmittedExpression(el)) addBinding(el.name, el);
  };

  for (const st of sf.statements) {
    const mods = ts.canHaveModifiers(st) ? ts.getModifiers(st) : undefined;
    const exported = !!mods?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    const isDefault = !!mods?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
    if (exported) {
      if (ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) {
        if (isDefault) addExport('default', st.name?.text, st, false);
        else if (st.name) addExport(st.name.text, st.name.text, st, false);
      } else if (ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st)) {
        addExport(st.name.text, st.name.text, st, true);
      } else if (ts.isEnumDeclaration(st)) {
        addExport(st.name.text, st.name.text, st, false);
      } else if (ts.isModuleDeclaration(st)) {
        if (ts.isIdentifier(st.name) && !(st.flags & ts.NodeFlags.GlobalAugmentation)) addExport(st.name.text, st.name.text, st, false);
      } else if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations) addBinding(d.name, d);
      }
    } else if (ts.isExportAssignment(st) && !st.isExportEquals) {
      addExport('default', ts.isIdentifier(st.expression) ? st.expression.text : undefined, st, false);
    } else if (ts.isExportDeclaration(st) && !st.moduleSpecifier && st.exportClause && ts.isNamedExports(st.exportClause)) {
      for (const el of st.exportClause.elements) addExport(el.name.text, el.propertyName?.text ?? el.name.text, el, st.isTypeOnly || el.isTypeOnly);
    }
  }

  const visit = (n: ts.Node) => {
    if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier)) {
      const c = n.importClause;
      let names: Names = 'NONE';
      if (c) {
        if (c.name) names = mergeNames(names, new Set(['default']));
        const nb = c.namedBindings;
        if (nb && ts.isNamespaceImport(nb)) names = mergeNames(names, trackNamespace(sf, nb.name.text));
        else if (nb) names = mergeNames(names, new Set(nb.elements.map((e) => (e.propertyName ?? e.name).text)));
      }
      info.imports.push({ spec: n.moduleSpecifier.text, line: lineOf(sf, n), names });
    } else if (ts.isImportEqualsDeclaration(n) && ts.isExternalModuleReference(n.moduleReference) && ts.isStringLiteral(n.moduleReference.expression)) {
      info.imports.push({ spec: n.moduleReference.expression.text, line: lineOf(sf, n), names: 'ALL' });
    } else if (ts.isExportDeclaration(n) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) {
      const re: ReExport = { spec: n.moduleSpecifier.text, line: lineOf(sf, n), star: !n.exportClause, names: [] };
      const clause = n.exportClause;
      if (clause && ts.isNamedExports(clause)) {
        for (const el of clause.elements) {
          re.names.push({ exported: el.name.text, imported: (el.propertyName ?? el.name).text, line: lineOf(sf, el), isType: n.isTypeOnly || el.isTypeOnly, used: false });
        }
      } else if (clause && ts.isNamespaceExport(clause)) {
        re.names.push({ exported: clause.name.text, imported: '*', line: re.line, isType: n.isTypeOnly, used: false });
      }
      info.reexports.push(re);
    } else if (ts.isCallExpression(n)) {
      if (n.expression.kind === ts.SyntaxKind.ImportKeyword && n.arguments[0] && ts.isStringLiteralLike(n.arguments[0])) {
        info.imports.push({ spec: n.arguments[0].text, line: lineOf(sf, n), names: dynamicImportNames(n) });
      }
      const callee = ts.isIdentifier(n.expression) ? n.expression.text : ts.isPropertyAccessExpression(n.expression) ? n.expression.name.text : '';
      if (PROCESS_CALLS.has(callee)) {
        const lits: string[] = [];
        n.arguments.forEach((a) => collectStrings(a, lits));
        for (const lit of lits) if (PATH_LITERAL.test(lit)) info.pathLoads.push(lit);
      }
    } else if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'URL' && n.arguments && n.arguments.length >= 2) {
      const a = n.arguments[0];
      if (ts.isStringLiteralLike(a) && /\.tsx?$/.test(a.text)) info.pathLoads.push(path.posix.join(dir, a.text));
    } else if (ts.isImportTypeNode(n) && ts.isLiteralTypeNode(n.argument) && ts.isStringLiteral(n.argument.literal)) {
      let names: Names = 'ALL';
      if (n.qualifier && !n.isTypeOf) {
        let q: ts.EntityName = n.qualifier;
        while (ts.isQualifiedName(q)) q = q.left;
        names = new Set([q.text]);
      }
      info.imports.push({ spec: n.argument.literal.text, line: lineOf(sf, n), names });
    } else if (ts.isIdentifier(n) && !isNonReference(n) && !(ts.isExportAssignment(n.parent) && n.parent.expression === n)) {
      // `export default X;` is the export itself, not a use of X: counting it would hide a component that is dead under both names
      info.uses.set(n.text, (info.uses.get(n.text) ?? 0) + 1);
    }
    if (isImporter && ts.isStringLiteralLike(n) && PATH_LITERAL.test(n.text)) info.textRefs.push({ target: n.text, line: lineOf(sf, n) });
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return info;
}

export function analyze(opts: AnalyzeOptions): AnalyzeResult {
  const { rootDir } = opts;
  const frozenPrefixes = opts.frozen ?? FROZEN_PREFIXES;
  const allow: AllowList = opts.allow ?? { roots: [], exports: [], files: [] };
  const warnings: string[] = [];

  const scanned = new Set<string>();
  const importerFiles = new Set<string>();
  for (const d of opts.scanDirs) for (const f of walk(path.join(rootDir, d))) scanned.add(toRel(rootDir, f));
  for (const d of opts.importerDirs) for (const f of walk(path.join(rootDir, d))) importerFiles.add(toRel(rootDir, f));
  for (const f of opts.extraImporters ?? []) if (fs.existsSync(path.join(rootDir, f))) importerFiles.add(f);
  for (const f of importerFiles) scanned.delete(f);

  const infos = new Map<string, FileInfo>();
  for (const f of scanned) infos.set(f, parseFile(rootDir, f, false));
  for (const f of importerFiles) infos.set(f, parseFile(rootDir, f, true));

  const resolveCache = new Map<string, string | null>();
  const resolveSpec = (from: string, spec: string): string | null => {
    const key = `${from}\0${spec}`;
    const hit = resolveCache.get(key);
    if (hit !== undefined) return hit;
    let base: string | null = null;
    if (spec.startsWith('@/')) base = `src/${spec.slice(2)}`;
    else if (spec.startsWith('.')) base = path.posix.join(path.posix.dirname(from), spec);
    let found: string | null = null;
    if (base !== null) {
      const candidates = /\.(tsx?|json|css)$/.test(base) ? [base] : [`${base}.ts`, `${base}.tsx`, `${base}.d.ts`, `${base}/index.ts`, `${base}/index.tsx`];
      found = candidates.find((c) => infos.has(c)) ?? null;
      if (!found && !/\.(json|css)$/.test(base) && !candidates.some((c) => fs.existsSync(path.join(rootDir, c))) && !fs.existsSync(path.join(rootDir, base))) {
        warnings.push(`${from} ${spec}`);
      }
    }
    resolveCache.set(key, found);
    return found;
  };

  // Reachability.
  const roots = new Set<string>();
  for (const e of [...opts.entries, ...allow.roots.map((r) => r.file)]) if (infos.has(e)) roots.add(e);
  for (const f of importerFiles) roots.add(f);
  for (const [f, info] of infos) if (info.isDecl) roots.add(f);
  const reached = new Set<string>(roots);
  const queue = [...roots];
  while (queue.length > 0) {
    const f = queue.pop() as string;
    const info = infos.get(f) as FileInfo;
    const next = [
      ...info.imports.map((i) => resolveSpec(f, i.spec)),
      ...info.reexports.map((r) => resolveSpec(f, r.spec)),
      ...info.pathLoads.map((p) => (infos.has(p) ? p : null)),
    ];
    for (const t of next) {
      if (t && !reached.has(t)) {
        reached.add(t);
        queue.push(t);
      }
    }
  }

  // Usage, from the imports of reachable files only.
  const markAll = (file: string, seen: Set<string>) => {
    const key = `${file}\0*`;
    if (seen.has(key)) return;
    seen.add(key);
    const info = infos.get(file);
    if (!info) return;
    for (const e of info.exports.values()) e.used = true;
    for (const re of info.reexports) {
      const target = resolveSpec(file, re.spec);
      for (const n of re.names) n.used = true;
      if (target) markAll(target, seen);
    }
  };
  const markUsed = (file: string, name: string, seen: Set<string>) => {
    const key = `${file}\0${name}`;
    if (seen.has(key)) return;
    seen.add(key);
    const info = infos.get(file);
    if (!info) return;
    const local = info.exports.get(name);
    if (local) {
      local.used = true;
      return;
    }
    for (const re of info.reexports) {
      for (const n of re.names) {
        if (n.exported !== name) continue;
        n.used = true;
        const target = resolveSpec(file, re.spec);
        if (target) {
          if (n.imported === '*') markAll(target, seen);
          else markUsed(target, n.imported, seen);
        }
        return;
      }
    }
    if (name === 'default') return;
    for (const re of info.reexports) {
      if (!re.star) continue;
      const target = resolveSpec(file, re.spec);
      if (target) markUsed(target, name, seen);
    }
  };
  for (const f of reached) {
    const info = infos.get(f) as FileInfo;
    for (const imp of info.imports) {
      const target = resolveSpec(f, imp.spec);
      if (!target || imp.names === 'NONE') continue;
      if (imp.names === 'ALL') markAll(target, new Set());
      else for (const name of imp.names) markUsed(target, name, new Set());
    }
  }

  // Findings.
  const isFrozen = (f: string) => frozenPrefixes.some((p) => f.startsWith(p));
  const all: Finding[] = [];
  let exportCount = 0;
  for (const f of scanned) {
    const info = infos.get(f) as FileInfo;
    if (!reached.has(f)) {
      const textRefs: string[] = [];
      for (const imp of importerFiles) {
        for (const r of (infos.get(imp) as FileInfo).textRefs) if (r.target === f) textRefs.push(`${imp}:${r.line}`);
      }
      all.push({ kind: 'orphan-file', file: f, line: 1, ...(textRefs.length > 0 ? { textRefs } : {}) });
      continue;
    }
    if (info.isDecl) continue;
    for (const e of info.exports.values()) {
      exportCount++;
      if (e.used) continue;
      // An unused default export is always reported: the `export default` line can go even when the local it names stays in use
      const kind = e.name !== 'default' && (info.uses.get(e.local ?? e.name) ?? 0) > 0 ? 'local-only-export' : 'unused-export';
      all.push({ kind, file: f, line: e.line, symbol: e.name, ...(e.isType ? { isType: true } : {}) });
    }
    for (const re of info.reexports) {
      for (const n of re.names) {
        exportCount++;
        if (!n.used) all.push({ kind: 'unused-export', file: f, line: n.line, symbol: n.exported, ...(n.isType ? { isType: true } : {}) });
      }
    }
  }

  // Allow list.
  const usedAllow = new Set<string>();
  const findings: Finding[] = [];
  const allowed: Finding[] = [];
  for (const f of all) {
    if (isFrozen(f.file)) f.frozen = true;
    const hit =
      f.kind === 'orphan-file'
        ? allow.files.find((a) => a.file === f.file)
        : allow.exports.find((a) => a.file === f.file && a.symbol === f.symbol);
    if (hit) {
      usedAllow.add(f.kind === 'orphan-file' ? `file ${hit.file}` : `export ${f.file} ${f.symbol}`);
      allowed.push({ ...f, reason: hit.reason });
    } else {
      findings.push(f);
    }
  }
  const staleAllow: string[] = [];
  for (const a of allow.exports) if (!usedAllow.has(`export ${a.file} ${a.symbol}`)) staleAllow.push(`export ${a.file} ${a.symbol}`);
  for (const a of allow.files) if (!usedAllow.has(`file ${a.file}`)) staleAllow.push(`file ${a.file}`);
  for (const a of allow.roots) if (!infos.has(a.file)) staleAllow.push(`root ${a.file}`);

  const order = (a: Finding, b: Finding) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1);
  findings.sort(order);
  allowed.sort(order);
  return { findings, allowed, staleAllow, warnings, fileCount: infos.size, exportCount };
}

const tag = (f: Finding) => (f.isType ? ' (type)' : '');

export function formatReport(r: AnalyzeResult, opts: { showLocal: boolean; elapsedMs: number }): string {
  const live = r.findings.filter((f) => !f.frozen);
  const unused = live.filter((f) => f.kind === 'unused-export');
  const orphans = live.filter((f) => f.kind === 'orphan-file');
  const local = live.filter((f) => f.kind === 'local-only-export');
  const frozen = r.findings.filter((f) => f.frozen);
  const out: string[] = [];
  const section = (title: string, items: string[]) => {
    out.push(`${title}: ${items.length}`, ...items.map((i) => `  ${i}`), '');
  };
  const describe = (f: Finding) =>
    f.kind === 'orphan-file'
      ? `${f.file}${f.textRefs ? `  (read as text by ${f.textRefs.join(', ')})` : ''}`
      : `${f.file}:${f.line}  ${f.symbol}${tag(f)}${f.kind === 'local-only-export' ? '  (used only in this file)' : ''}`;

  section('Unused exports (no importer)', unused.map(describe));
  section('Orphaned files (nothing imports them)', orphans.map(describe));
  if (opts.showLocal) section('Exports used only in their own file', local.map(describe));
  else out.push(`Exports used only in their own file: ${local.length}${local.length > 0 ? '  (list them with --local)' : ''}`, '');
  section('Frozen files (report only, do not edit)', frozen.map((f) => `${describe(f)}  [${f.kind}]`));
  section('Allow-listed', r.allowed.map((f) => `${describe(f)}  - ${f.reason}`));
  section('Stale allow-list entries (remove them from scripts/findUnused.allow.json)', r.staleAllow);
  if (r.warnings.length > 0) section('Imports that matched no file', r.warnings);
  out.push(
    `Summary: ${unused.length} unused exports, ${orphans.length} orphaned files, ${local.length} used only locally, ${frozen.length} frozen, ` +
      `${r.allowed.length} allow-listed, ${r.staleAllow.length} stale allow entries (${r.fileCount} files, ${r.exportCount} exports) in ${(opts.elapsedMs / 1000).toFixed(1)}s`,
  );
  return out.join('\n');
}

/** What `--fail` counts: unused exports and orphaned files, not local-only, frozen or allow-listed ones. */
export function countForFail(r: AnalyzeResult): number {
  return r.findings.filter((f) => !f.frozen && (f.kind === 'unused-export' || f.kind === 'orphan-file')).length;
}

const moduleStem = (file: string) => {
  const base = path.posix.basename(file).replace(/\.(d\.)?tsx?$/, '');
  return base === 'index' ? path.posix.basename(path.posix.dirname(file)) : base;
};

export function filterNewFindings(findings: Finding[], changed: Set<string>, removedIdents: Set<string>, removedSpecs: Set<string>): Finding[] {
  const specStems = new Set([...removedSpecs].map((s) => (s.split('/').pop() ?? '').replace(/\.(tsx?|jsx?|mjs)$/, '')));
  return findings.filter((f) => {
    if (changed.has(f.file)) return true;
    if (f.kind === 'orphan-file') return specStems.has(moduleStem(f.file));
    return f.symbol !== undefined && removedIdents.has(f.symbol);
  });
}

export function parseArgs(argv: string[]): { fail: boolean; base: string | null; local: boolean; help: boolean } | { error: string } {
  const r = { fail: false, base: null as string | null, local: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--fail') r.fail = true;
    else if (a === '--local') r.local = true;
    else if (a === '--help') r.help = true;
    else if (a === '--base') {
      const v = argv[++i];
      if (!v || v.startsWith('--')) return { error: '--base needs a git ref, for example --base origin/main' };
      r.base = v;
    } else return { error: `Unknown argument ${a}` };
  }
  return r;
}

export function discoverEntries(rootDir: string): string[] {
  const entries = new Set<string>();
  const exists = (f: string) => fs.existsSync(path.join(rootDir, f));
  const html = path.join(rootDir, 'index.html');
  if (fs.existsSync(html)) {
    const m = /<script[^>]*type="module"[^>]*src="\/([^"]+)"/.exec(fs.readFileSync(html, 'utf8'));
    if (m && exists(m[1])) entries.add(m[1]);
  }
  const scriptsDir = path.join(rootDir, 'scripts');
  if (fs.existsSync(scriptsDir)) for (const f of fs.readdirSync(scriptsDir)) if (/\.ts$/.test(f)) entries.add(`scripts/${f}`);
  const sources: string[] = [];
  const pkg = path.join(rootDir, 'package.json');
  if (fs.existsSync(pkg)) sources.push(...Object.values((JSON.parse(fs.readFileSync(pkg, 'utf8')).scripts ?? {}) as Record<string, string>));
  const docker = path.join(rootDir, 'Dockerfile');
  if (fs.existsSync(docker)) sources.push(fs.readFileSync(docker, 'utf8'));
  const re = /\btsx(?:\s+watch)?["',\s]+((?:server|scripts|src)\/[\w./-]+\.tsx?)/g;
  for (const s of sources) {
    for (const m of s.matchAll(re)) if (exists(m[1])) entries.add(m[1]);
  }
  return [...entries].sort();
}

const HELP = `Dead-code report: exports nobody imports and files nothing reaches.

Usage: npm run dead-code -- [flags]

Flags:
  --fail          Exit 1 when there is at least one unused export or orphaned file (not counting local-only, frozen
                  or allow-listed ones, and after the --base filter).
  --local         Also list the exports that are used only inside their own file (otherwise only counted).
  --base <ref>    Only findings that look new relative to the merge base of <ref> (for example origin/main), working
                  tree included. A heuristic: it over-reports the older findings of files you touched and names that
                  collide, and misses an export orphaned by removing an \`export *\` line. See the header of
                  scripts/findUnused.ts.
  --help          This text.

Buckets:
  Unused exports      Exported, imported by no other file (tests count as importers). Types are tagged (type).
                      An unused \`export *\` line is not reported, only the names behind it.
  Orphaned files      No entry point, test or other reachable file imports them. Annotated when a test names the file
                      in a string (read as text, not imported).
  Used only locally   Exported, never imported, but used inside their own file: probably just needs the \`export\` removed.
  Frozen files        Findings in files that are never edited by hand (SSP pipeline, framework and STIG catalogs).
                      Report only, excluded from --fail.
  Allow-listed        Findings accepted in scripts/findUnused.allow.json, each with a reason. Allow-list entries that
                      match nothing are listed as stale.

Exit codes: 0 report printed (or --fail and nothing found), 1 --fail and findings, 2 usage or git error.`;

function git(rootDir: string, args: string[]): string {
  return execFileSync('git', args, { cwd: rootDir, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}

function main(): number {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const args = parseArgs(process.argv.slice(2));
  if ('error' in args) {
    console.error(args.error);
    console.error('Run with --help for usage.');
    return 2;
  }
  if (args.help) {
    console.log(HELP);
    return 0;
  }
  const started = Date.now();
  const allowPath = path.join(rootDir, 'scripts', 'findUnused.allow.json');
  const allowRaw = fs.existsSync(allowPath) ? JSON.parse(fs.readFileSync(allowPath, 'utf8')) : {};
  const allow: AllowList = { roots: allowRaw.roots ?? [], exports: allowRaw.exports ?? [], files: allowRaw.files ?? [] };
  const result = analyze({
    rootDir,
    scanDirs: ['src', 'server', 'scripts'],
    importerDirs: ['tests'],
    entries: discoverEntries(rootDir),
    extraImporters: ['vite.config.ts'],
    allow,
  });

  let header = '';
  if (args.base) {
    const ref = args.base;
    try {
      if (ref.startsWith('-')) throw new Error('bad ref');
      git(rootDir, ['rev-parse', '--verify', `${ref}^{commit}`]);
    } catch {
      console.error(`Unknown ref ${ref}`);
      return 2;
    }
    try {
      const changed = new Set(git(rootDir, ['diff', '--merge-base', '--name-only', '-M', '--diff-filter=ACMR', ref]).split(/\r?\n/).filter(Boolean));
      for (const f of git(rootDir, ['ls-files', '--others', '--exclude-standard']).split(/\r?\n/).filter(Boolean)) changed.add(f);
      const diff = git(rootDir, ['diff', '--merge-base', '-U0', '-M', ref, '--', 'src', 'server', 'scripts', 'tests', 'vite.config.ts']);
      const removedIdents = new Set<string>();
      const removedSpecs = new Set<string>();
      for (const line of diff.split(/\r?\n/)) {
        if (!line.startsWith('-') || line.startsWith('---')) continue;
        for (const m of line.matchAll(/[A-Za-z_$][\w$]*/g)) removedIdents.add(m[0]);
        for (const m of line.matchAll(/['"](\.{1,2}\/[^'"]+)['"]/g)) removedSpecs.add(m[1]);
      }
      result.findings = filterNewFindings(result.findings, changed, removedIdents, removedSpecs);
    } catch {
      console.error(`Could not compare with ${ref} (git diff failed)`);
      return 2;
    }
    header = `Only findings new relative to ${ref} (merge base, working tree included)\n\n`;
  }

  console.log(header + formatReport(result, { showLocal: args.local, elapsedMs: Date.now() - started }));
  return args.fail && countForFail(result) > 0 ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
