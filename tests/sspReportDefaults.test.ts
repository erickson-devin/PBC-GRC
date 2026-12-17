import './testEnv';
import fs from 'fs';
import path from 'path';
import { server } from '../server/index';
import { savedSspReportOptionsKey, sspReportPreset, sspReportStartingOptions } from '../src/data/reports/sspReportOptions';
import { sspReportOptionsOffKeys, validateSspReportOptions } from '../src/data/ssp/sspReportOptionsShape';

/**
 * The SSP report options saved per program (#363): the strict shape check shared by the server and the client's program parser, the pure helpers the export
 * window uses, and PUT /tenants/:tenantId/programs/:id { sspReportOptions } over HTTP (the six booleans or null, 400 invalid_ssp_report_options for anything
 * else with nothing written, the write roles, an archived program, another tenant, the history of option keys only and no option in the server log). Runs
 * against the in-memory store; the SQL CHECK is pinned in tests/dbSchema.test.ts and run against a live database by `npm run db:verify-rls` (8ar).
 * Boots the server on port 8080: run it alone.
 */
const BASE = 'http://127.0.0.1:8080/api/v1';

let passed = 0;
let total = 0;
const origLog = console.log.bind(console);
const origError = console.error.bind(console);
function assert(condition: boolean, name: string, detail?: unknown) {
  total++;
  if (condition) {
    passed++;
    origLog(`  ✓ PASS: ${name}`);
  } else {
    origError(`  ✗ FAIL: ${name}${detail !== undefined ? ` -> ${JSON.stringify(detail)}` : ''}`);
  }
}

// every line the server writes while the tests run (the test's own output goes through origLog)
const captured: string[] = [];
for (const level of ['log', 'warn', 'error', 'info'] as const) {
  console[level] = (...args: unknown[]) => {
    captured.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
  };
}

const jwt = (claims: Record<string, unknown>) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64')}.mock_pbc_signature`;
const person = (sub: string) => jwt({ sub, email: `${sub}@test.mil`, name: sub, roles: { tenant_unrelated: 'VIEWER' } });
const withRole = (sub: string, tenant: string, role: string) => jwt({ sub, email: `${sub}@test.mil`, name: sub, roles: { [tenant]: role } });

type Json = Record<string, any>;
async function call(method: string, p: string, token: string | null, tenant?: string, body?: unknown, program?: string) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (tenant) headers['x-tenant-id'] = tenant;
  if (program) headers['x-program-id'] = program;
  const res = await fetch(`${BASE}${p}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json: Json | null = null;
  try {
    json = JSON.parse(text) as Json;
  } catch {
    json = null;
  }
  return { status: res.status, body: json, text, headers: res.headers };
}

const mgmt = sspReportPreset('managementSummary');
const FULL = sspReportPreset('full');
const MGMT_JSON = '{"sections":{"environment":false,"executiveSummary":true,"controlStatements":false},"objectiveDetail":false,"inventories":false,"diagrams":false}';
const MGMT_OFF = ['environment', 'controlStatements', 'objectiveDetail', 'inventories', 'diagrams'];
const OPTION_KEYS = ['environment', 'executiveSummary', 'controlStatements', 'objectiveDetail', 'inventories', 'diagrams'];

/** Every body the strict check must refuse (undefined is refused by the validator but is "absent" over HTTP, so it is not in this list). */
const withoutDiagrams = (() => { const { diagrams: _d, ...rest } = mgmt; return rest; })();
const BAD: unknown[] = [
  'x', 1, true, [], {},
  withoutDiagrams,
  { ...mgmt, sections: { environment: false, executiveSummary: true } },
  { ...mgmt, sections: [] },
  { ...mgmt, sections: null },
  { ...mgmt, objectiveDetail: 'false' },
  { ...mgmt, objectiveDetail: 0 },
  { ...mgmt, bogus: true },
  { ...mgmt, sections: { ...mgmt.sections, bogus: false } },
  JSON.parse('{"__proto__":{},' + MGMT_JSON.slice(1)),
];

function pureTests() {
  origLog('\n--- The strict check (pure) ---');
  const v1 = validateSspReportOptions(null);
  assert(v1.ok === true && v1.value === null, 'V1 null is accepted and stays null', v1);
  const v2 = validateSspReportOptions(FULL);
  assert(v2.ok === true && v2.value === null, 'V2 the full plan is accepted and stored as null (nothing saved and the full plan are one state)', v2);
  const v3 = validateSspReportOptions(mgmt);
  const reordered = { diagrams: false, inventories: false, objectiveDetail: false, sections: { controlStatements: false, executiveSummary: true, environment: false } };
  const v3b = validateSspReportOptions(reordered);
  assert(v3.ok === true && JSON.stringify(v3.value) === MGMT_JSON && v3b.ok === true && JSON.stringify(v3b.value) === MGMT_JSON, 'V3 a tailored object is accepted, and a key-reordered copy gives the same JSON', [v3, v3b]);
  assert(validateSspReportOptions(undefined).ok === false && BAD.every((b) => validateSspReportOptions(b).ok === false), 'V4 undefined and every malformed body is refused', BAD.filter((b) => validateSspReportOptions(b).ok));
  const input = JSON.parse(MGMT_JSON) as typeof mgmt;
  const v5 = validateSspReportOptions(input);
  if (v5.ok && v5.value) {
    v5.value.diagrams = true;
    v5.value.sections.environment = true;
  }
  assert(JSON.stringify(input) === MGMT_JSON, 'V5 changing the returned value leaves the input unchanged');
  assert(sspReportOptionsOffKeys(null).length === 0 && JSON.stringify(sspReportOptionsOffKeys(mgmt)) === JSON.stringify(MGMT_OFF), 'V6 the keys that are off: none for null, the five of the management summary in a fixed order', sspReportOptionsOffKeys(mgmt));
  const startNone = sspReportStartingOptions(undefined);
  const startNull = sspReportStartingOptions(null);
  const startMgmt = sspReportStartingOptions(mgmt);
  assert(
    JSON.stringify(startNone) === JSON.stringify(FULL) && JSON.stringify(startNull) === JSON.stringify(FULL) && JSON.stringify(startMgmt) === JSON.stringify(mgmt) && startMgmt !== mgmt &&
      savedSspReportOptionsKey(FULL) === 'null' && savedSspReportOptionsKey(null) === 'null' && savedSspReportOptionsKey(mgmt) === MGMT_JSON,
    'V7 the window starts from the saved tailored options (a fresh copy) or the full plan, and the saved key of the full plan is the key of nothing saved'
  );
}

async function apiTests() {
  await new Promise((r) => setTimeout(r, 500));
  process.env.PLATFORM_ADMIN_EMAILS = 'u_ro_owner@test.mil,u_ro_owner_u@test.mil'; // a platform administrator may enable the frameworks of the tenant it creates
  const owner = person('u_ro_owner');
  const T = (await call('POST', '/tenants', owner, undefined, { name: 'Report Options Org', primaryFramework: 'CMMC_L2', enabledFrameworks: ['CMMC_L2', 'NIST_800_53_REV5'] })).body?.tenant?.id as string;
  const ownerU = person('u_ro_owner_u');
  const U = (await call('POST', '/tenants', ownerU, undefined, { name: 'Report Options Other Org', primaryFramework: 'CMMC_L2', enabledFrameworks: ['CMMC_L2'] })).body?.tenant?.id as string;
  const viewer = withRole('u_ro_viewer', T, 'VIEWER');
  const assessor = withRole('u_ro_assessor', T, 'ASSESSOR');
  const mkProgram = async (tenant: string, token: string, name: string, frameworkId: string, baseline?: string) =>
    (await call('POST', `/tenants/${tenant}/programs`, token, tenant, { name, frameworkId, ...(baseline ? { baseline } : {}) })).body?.program?.id as string;
  const P1 = await mkProgram(T, owner, 'RO Program 1', 'CMMC_L2');
  const P2 = await mkProgram(T, owner, 'RO Program 2', 'NIST_800_53_REV5', 'LOW');
  const P3 = await mkProgram(T, owner, 'RO Program 3', 'CMMC_L2');
  const PU = await mkProgram(U, ownerU, 'RO Program U', 'CMMC_L2');
  assert(Boolean(T) && Boolean(U) && Boolean(P1) && Boolean(P2) && Boolean(P3) && Boolean(PU), 'setup: tenant T with P1 (CMMC_L2), P2 (NIST 800-53 LOW) and P3 (CMMC_L2), tenant U with PU', [T, U, P1, P2, P3, PU]);

  const put = (program: string, body: Json, token: string | null = owner, tenant: string = T) => call('PUT', `/tenants/${tenant}/programs/${program}`, token, tenant, body);
  const list = async () => ((await call('GET', `/tenants/${T}/programs`, owner, T)).body?.programs ?? []) as Json[];
  const optionsOf = async (id: string) => (await list()).find((p) => p.id === id)?.sspReportOptions;

  origLog('\n--- Saving and reading ---');
  const first = await list();
  assert(first.find((p) => p.id === P1)?.sspReportOptions === null && first.find((p) => p.id === P2)?.sspReportOptions === null, 'H1 a new program has no saved options: sspReportOptions is null', first.map((p) => p.sspReportOptions));

  // the real changes made to P1, counted with the same key the window uses
  let saved = 'null';
  let realChanges = 0;
  const setOptions = async (value: unknown) => {
    const res = await put(P1, { sspReportOptions: value });
    const next = res.status === 200 ? savedSspReportOptionsKey(value as typeof mgmt | null) : saved;
    if (next !== saved) realChanges++;
    saved = next;
    return res;
  };

  const h2 = await setOptions(mgmt);
  assert(h2.status === 200 && JSON.stringify(h2.body?.program?.sspReportOptions) === MGMT_JSON, 'H2 an owner saves the management summary -> 200 and the program carries it', h2.body?.program?.sspReportOptions);
  const afterSave = await list();
  assert(JSON.stringify(afterSave.find((p) => p.id === P1)?.sspReportOptions) === MGMT_JSON && afterSave.find((p) => p.id === P2)?.sspReportOptions === null, 'H3 the program list shows it on P1 and nothing on P2');
  const h4a = await setOptions(FULL);
  const h4b = await setOptions(null);
  assert(h4a.status === 200 && h4a.body?.program?.sspReportOptions === null && h4b.status === 200 && h4b.body?.program?.sspReportOptions === null, 'H4 saving the full plan stores null, and null clears', [h4a.body?.program?.sspReportOptions, h4b.body?.program?.sspReportOptions]);

  origLog('\n--- Refused bodies write nothing ---');
  await setOptions(mgmt);
  const refusals = [];
  for (const bad of BAD) refusals.push(await put(P1, { sspReportOptions: bad }));
  assert(refusals.every((r) => r.status === 400 && r.body?.code === 'invalid_ssp_report_options'), 'H5 every malformed body -> 400 invalid_ssp_report_options', refusals.map((r) => [r.status, r.body?.code]));
  assert(JSON.stringify(await optionsOf(P1)) === MGMT_JSON, 'H5b after the refusals the program still holds the saved options');
  const h6 = await put(P1, { name: 'RO Program 1 renamed' });
  assert(h6.status === 200 && JSON.stringify(h6.body?.program?.sspReportOptions) === MGMT_JSON, 'H6 a request without sspReportOptions leaves them unchanged');
  const goalBefore = (await list()).find((p) => p.id === P1)?.sprsGoal;
  const h7 = await put(P1, { sprsGoal: 90, sspReportOptions: { sections: 'x' } });
  const goalAfter = (await list()).find((p) => p.id === P1)?.sprsGoal;
  assert(h7.status === 400 && h7.body?.code === 'invalid_ssp_report_options' && goalAfter === goalBefore && goalBefore === null, 'H7 a valid goal with invalid options is refused as a whole: the goal is not written', [h7.status, goalBefore, goalAfter]);

  origLog('\n--- Roles, tenants and an archived program ---');
  const hv = await put(P1, { sspReportOptions: FULL }, viewer);
  const ha = await put(P1, { sspReportOptions: FULL }, assessor);
  assert(hv.status === 403 && ha.status === 403 && JSON.stringify(await optionsOf(P1)) === MGMT_JSON, 'H8 a viewer and an assessor cannot save (403) and nothing changes', [hv.status, ha.status]);
  const hu = await put(P1, { sspReportOptions: mgmt }, ownerU, U);
  const ht = await put(PU, { sspReportOptions: mgmt }, owner, U);
  assert(hu.status === 404 && hu.body?.code === 'program_not_found' && ht.status === 403, "H9 another tenant's owner cannot reach this program (404 program_not_found), and this tenant's owner cannot write to another tenant (403)", [hu.status, hu.body?.code, ht.status]);
  assert((await call('POST', `/tenants/${T}/programs/${P3}/archive`, owner, T)).status === 200, 'P3 is archived');
  const h10 = await put(P3, { sspReportOptions: mgmt });
  assert(h10.status === 409 && h10.body?.code === 'program_archived', 'H10 an archived program takes no options (409 program_archived)', [h10.status, h10.body?.code]);
  const h11 = await setOptions(mgmt);
  assert(h11.status === 200 && JSON.stringify(h11.body?.program?.sspReportOptions) === MGMT_JSON, 'H11 saving the same value again is accepted');

  origLog('\n--- History and logs ---');
  const events = ((await call('GET', '/program-inventory/events?limit=200', owner, T, undefined, P1)).body?.events ?? []) as Json[];
  const optionEvents = events.filter((e) => e.action === 'ssp_report_options_changed');
  assert(realChanges === 3 && optionEvents.length === realChanges, 'H12 one history event per real change (null to management summary, back to null, and again), none for a repeat or a refusal', [realChanges, optionEvents.length]);
  assert(
    optionEvents.every((e) => Object.keys(e.detail).sort().join() === 'new,old' && [...e.detail.old, ...e.detail.new].every((k: unknown) => OPTION_KEYS.includes(String(k)))),
    'H12b each event holds only the two lists of option keys that are off', optionEvents.map((e) => e.detail)
  );
  const newest = optionEvents[0]?.detail;
  assert(JSON.stringify(newest) === JSON.stringify({ old: [], new: MGMT_OFF }), 'H12c the newest event is the change from the full plan to the management summary', newest);
  assert(captured.length > 0 && !captured.some((l) => l.includes('objectiveDetail') || l.includes('executiveSummary')), 'H13 no line the server logged contains an option', captured.filter((l) => l.includes('objectiveDetail') || l.includes('executiveSummary')));
}

function sourceTests() {
  origLog('\n--- Source ---');
  const read = (...p: string[]) => fs.readFileSync(path.join(process.cwd(), ...p), 'utf8').replace(/\r\n/g, '\n');
  const readers = [['src', 'data', 'storage', 'offboardingEngine.ts'], ['src', 'data', 'reports', 'documentCompilers.ts'], ['src', 'data', 'ssp', 'sspVersionsUiView.ts']];
  assert(readers.every((p) => !/\.sspReportOptions\b/.test(read(...p))), 'S1 the off-boarding export, the report compilers and the version records never read a program\'s saved options (only the export window does)');
  const shape = read('src', 'data', 'ssp', 'sspReportOptionsShape.ts');
  const imports = shape.split('\n').filter((l) => /^\s*import\b/.test(l));
  assert(!/console\./.test(shape) && !/localStorage|sessionStorage/.test(shape) && imports.length > 0 && imports.every((l) => l.startsWith('import type ')), 'S2 the shape module logs nothing, stores nothing and has type-only imports (it loads at startup)', imports);
  const pkg = read('package.json');
  const all = pkg.slice(pkg.indexOf('"test:all"'));
  const own = all.indexOf('tsx tests/sspReportDefaults.test.ts');
  assert(own > 0 && own < all.indexOf('tsx tests/findUnused.test.ts') && pkg.includes('"test:ssp-report-defaults": "tsx tests/sspReportDefaults.test.ts"'), 'S3 the suite has its script and runs in test:all before the find-unused suite');
}

async function run() {
  pureTests();
  await apiTests();
  sourceTests();

  origLog('\n================================================================');
  origLog(`📊 TEST RESULTS: ${passed} / ${total} TESTS PASSED (${Math.round((passed / total) * 100)}%)`);
  origLog('================================================================\n');
  process.exitCode = passed === total ? 0 : 1;
  server.closeAllConnections();
  server.close();
}

run().catch((err) => {
  origError('Unexpected test error:', err);
  process.exitCode = 1;
  server.closeAllConnections();
  server.close();
});
