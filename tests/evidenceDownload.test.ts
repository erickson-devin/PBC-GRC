import './testEnv';
import { EVIDENCE_TEST_VAULT } from './evidenceEnv';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { server } from '../server/index';
import { firstProgram } from './programFixture';
import { resolveTenantLocalPath } from '../server/evidence/storage';
import { queryWithProgram } from '../server/db';

/**
 * Evidence download over HTTP: upload (upload-url, then the raw PUT), GET /evidence/:id/file as the owner and as a VIEWER member,
 * the 401 without a token, the no-store and nosniff headers, verify-integrity, an inherited copy's file, and a record whose bytes
 * were never uploaded (404). Section H: every /api response (public, 401, 200, ingest, malformed-JSON 400) carries Cache-Control: no-store. Runs against the in-memory store and a throw-away vault. Boots the server on port 8080: run it alone.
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

const BASE = 'http://127.0.0.1:8080/api/v1';
const jwt = (claims: Record<string, unknown>) => `h.${Buffer.from(JSON.stringify(claims)).toString('base64')}.mock_pbc_signature`;
/** Claims name only an unrelated tenant, so all tenant access comes from tenant_users (memberships). */
const person = (sub: string, email = `${sub}@test.mil`) => jwt({ sub, email, name: sub, roles: { tenant_unrelated: 'VIEWER' } });
type Json = Record<string, any>;
async function call(method: string, p: string, token: string | null, tenant?: string, body?: unknown, rawBody?: string, program?: string) {
  const headers: Record<string, string> = { 'Content-Type': rawBody !== undefined ? 'application/octet-stream' : 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (tenant) headers['x-tenant-id'] = tenant;
  if (program) headers['x-program-id'] = program;
  const res = await fetch(`${BASE}${p}`, { method, headers, body: rawBody !== undefined ? rawBody : body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json: Json | null = null;
  try {
    json = JSON.parse(text) as Json;
  } catch {
    json = null;
  }
  return { status: res.status, body: json, text, headers: res.headers };
}

const AC1 = 'AC.L1-3.1.1';
/** True when a response body holds the vault root of this server (the server's own storage path is never sent in an upload, verify, delete or error response). */
const vaultInBody = (b: unknown) => JSON.stringify(b ?? null).includes(JSON.stringify(path.resolve(EVIDENCE_TEST_VAULT)).slice(1, -1));
const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

async function run() {
  await new Promise((r) => setTimeout(r, 500));
  process.env.PLATFORM_ADMIN_EMAILS = 'u_ed_admin@test.mil';
  const owner = person('u_ed_admin'); // a platform administrator, and the TENANT_OWNER of the tenant they create
  const viewer = person('u_ed_viewer');

  console.log('--- Setup: a tenant with a VIEWER member ---');
  const T = (await call('POST', '/tenants', owner, undefined, { name: 'Evidence Download T', primaryFramework: 'CMMC_L2', enabledFrameworks: ['CMMC_L1', 'CMMC_L2', 'NIST_800_53_REV5'] })).body?.tenant?.id as string;
  assert(Boolean(T), 'tenant created', T);
  await firstProgram(T, 'CMMC_L2'); // a tenant starts with no program: the first one is its organization default
  await call('POST', `/tenants/${T}/members`, owner, T, { userId: 'u_ed_viewer', email: 'u_ed_viewer@test.mil', role: 'VIEWER' });

  console.log('\n--- D1: upload ---');
  const up = await call('POST', '/evidence/upload-url', owner, T, { controlId: AC1, fileName: 'hello.txt', fileSize: 5, mimeType: 'text/plain', fileHash: sha256('hello') });
  const E = up.body?.evidenceId as string;
  assert(up.status === 201 && Boolean(E), 'D1 POST upload-url -> 201', up.body);
  const put = await call('PUT', `/evidence/upload-local/${E}`, owner, T, undefined, 'hello');
  assert(put.status === 200 && put.body?.hashVerified === true, 'D1 PUT the bytes -> 200, hashVerified true', put.body);
  assert(!Object.prototype.hasOwnProperty.call(put.body ?? {}, 'storagePath') && !vaultInBody(put.body), 'P400-1 the upload response has no storagePath and no vault path (#400)', put.body);

  console.log('\n--- D55: one storage root (server/evidence/storage.ts) ---');
  const info = await call('GET', '/evidence/config/storage-info', owner, T);
  assert(info.status === 200 && info.body?.localStoragePath === path.resolve(EVIDENCE_TEST_VAULT), 'D55-1 storage-info reports the vault root', [info.status, info.body?.localStoragePath]);
  const controlDir = path.join(EVIDENCE_TEST_VAULT, 'tenants', T, 'controls', AC1);
  const stored = fs.existsSync(controlDir) ? fs.readdirSync(controlDir) : [];
  const helloFiles = stored.filter((n) => n.endsWith('_hello.txt'));
  const helloPath = helloFiles.length === 1 ? path.join(controlDir, helloFiles[0]) : '';
  assert(helloFiles.length === 1 && fs.readFileSync(helloPath, 'utf8') === 'hello' && resolveTenantLocalPath(T, helloPath) !== null, 'D55-2 the upload landed under <root>/tenants/<T>/controls/<control>/ and the shared guard accepts that path', stored);
  const otherRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pbc-evidence-other-'));
  const originalRoot = process.env.LOCAL_STORAGE_PATH;
  try {
    process.env.LOCAL_STORAGE_PATH = otherRoot;
    const moved = await call('GET', '/evidence/config/storage-info', owner, T);
    assert(moved.status === 200 && moved.body?.localStoragePath === path.resolve(otherRoot), 'D55-3 storage-info follows LOCAL_STORAGE_PATH per call', [moved.status, moved.body?.localStoragePath]);
  } finally {
    process.env.LOCAL_STORAGE_PATH = originalRoot;
    fs.rmSync(otherRoot, { recursive: true, force: true });
  }
  const restored = await call('GET', '/evidence/config/storage-info', owner, T);
  assert(restored.body?.localStoragePath === path.resolve(EVIDENCE_TEST_VAULT), 'D55-3 after the restore the root is the vault again', restored.body?.localStoragePath);
  const vInfo = await call('GET', '/evidence/config/storage-info', viewer, T);
  assert(vInfo.status === 200 && vInfo.body?.provider === 'local' && !Object.prototype.hasOwnProperty.call(vInfo.body ?? {}, 'localStoragePath'), 'D55-5 a member who is not a platform administrator gets no storage path', [vInfo.status, vInfo.body]);
  const readSrc = (p: string) => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
  const routeSrc = readSrc('server/routes/evidence.ts');
  assert(
    !routeSrc.includes('process.env.LOCAL_STORAGE_PATH') && !routeSrc.includes('function resolveWithin(') && !routeSrc.includes('function resolveTenantLocalPath(') && routeSrc.includes("from '../evidence/storage'"),
    'D55-4 source: evidence.ts has no private root or path guards and imports server/evidence/storage'
  );
  const vaultSrc = readSrc('server/ssp/policyVault.ts');
  assert(!vaultSrc.includes('process.env.LOCAL_STORAGE_PATH') && !/console\.[a-z]+\([^\n]*err\.message/.test(vaultSrc) && !vaultSrc.includes('err instanceof Error ? err.message'), 'D55-4 source: policyVault.ts uses the shared root and logs no error message');
  const serverTs = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? serverTs(path.join(dir, d.name)) : d.name.endsWith('.ts') ? [path.join(dir, d.name)] : []));
  const readers = serverTs('server').filter((f) => readSrc(f).includes('process.env.LOCAL_STORAGE_PATH')).map((f) => path.relative('.', f).split(path.sep).join('/'));
  assert(JSON.stringify(readers) === JSON.stringify(['server/evidence/storage.ts']), 'D55-4 source: only server/evidence/storage.ts reads process.env.LOCAL_STORAGE_PATH', readers);

  console.log('\n--- D2-D4: GET /file ---');
  const file = await call('GET', `/evidence/${E}/file`, owner, T);
  assert(file.status === 200 && file.text === 'hello', 'D2 owner: 200 with the uploaded bytes', [file.status, file.text]);
  assert(file.headers.get('cache-control') === 'no-store', 'D2 Cache-Control is exactly no-store', file.headers.get('cache-control'));
  assert(file.headers.get('x-content-type-options') === 'nosniff', 'D2 X-Content-Type-Options is nosniff', file.headers.get('x-content-type-options'));
  assert(file.headers.get('content-security-policy') === "default-src 'none'; sandbox", "D2 the file response carries Content-Security-Policy: default-src 'none'; sandbox", file.headers.get('content-security-policy'));
  assert((file.headers.get('content-disposition') ?? '').startsWith('attachment;'), 'D2 Content-Disposition is attachment, never inline', file.headers.get('content-disposition'));
  const anon = await call('GET', `/evidence/${E}/file`, null, T);
  assert(anon.status === 401 && !anon.text.includes('hello'), 'D3 no Authorization -> 401 and the bytes are not in the body', [anon.status, anon.text]);
  const asViewer = await call('GET', `/evidence/${E}/file`, viewer, T);
  assert(asViewer.status === 200 && asViewer.text === 'hello', 'D4 a VIEWER member can download -> 200', [asViewer.status, asViewer.text]);

  console.log('\n--- D5-D6: list and verify-integrity ---');
  const list = await call('GET', '/evidence', owner, T);
  assert(list.status === 200 && list.headers.get('cache-control') === 'no-store', 'D5 GET /evidence: Cache-Control no-store', [list.status, list.headers.get('cache-control')]);
  const ver = await call('GET', `/evidence/${E}/verify-integrity`, owner, T);
  assert(ver.status === 200 && ver.body?.verified === true && ver.body?.currentHash === sha256('hello'), 'D6 verify-integrity: verified, currentHash is the SHA-256 of hello', ver.body);

  console.log('\n--- D7: an inherited copy ---');
  const inherited = ((list.body?.evidence ?? []) as Json[]).find((e) => String(e.id).startsWith(`${E}__inh_`));
  if (!inherited) {
    console.log('  - SKIP: D7 the upload created no inherited rows for this control (nothing to download)');
  } else {
    const inh = await call('GET', `/evidence/${inherited.id}/file`, owner, T);
    assert(inh.status === 200 && inh.text === 'hello', `D7 /file for the inherited id ${inherited.id} -> 200 with the same bytes`, [inh.status, inh.text]);
  }

  console.log('\n--- D8: a record whose bytes were never uploaded ---');
  const up2 = await call('POST', '/evidence/upload-url', owner, T, { controlId: AC1, fileName: 'empty.txt', fileHash: sha256('never') });
  const E2 = up2.body?.evidenceId as string;
  const file2 = await call('GET', `/evidence/${E2}/file`, owner, T);
  const ver2 = await call('GET', `/evidence/${E2}/verify-integrity`, owner, T);
  assert(up2.status === 201 && file2.status === 404 && ver2.status === 404, 'D8 upload-url without a PUT: /file and verify-integrity are 404', [up2.status, file2.status, ver2.status]);

  console.log('\n--- D9-D10: a browser copy uploaded without a local hash, an orphan record removed ---');
  const up9 = await call('POST', '/evidence/upload-url', owner, T, { controlId: AC1, fileName: 'nohash.txt', fileSize: 5, mimeType: 'text/plain', fileHash: 'sha256-unavailable' });
  const E9 = up9.body?.evidenceId as string;
  const put9 = await call('PUT', `/evidence/upload-local/${E9}`, owner, T, undefined, 'hello');
  const ver9 = await call('GET', `/evidence/${E9}/verify-integrity`, owner, T);
  assert(up9.status === 201 && put9.status === 200 && put9.body?.fileHash === sha256('hello'), 'D9 a placeholder hash at upload-url: the PUT re-computes the real SHA-256', [up9.status, put9.status, put9.body]);
  assert(ver9.status === 200 && ver9.body?.verified === true && ver9.body?.currentHash === sha256('hello'), 'D9 verify-integrity: verified, and currentHash is the SHA-256 of hello', ver9.body);
  // #388: the cross-framework copies carry the hash and size the server computed, not the placeholder the browser sent
  const listAfter = await call('GET', '/evidence', owner, T);
  const copiesOf = (id: string) => ((listAfter.body?.evidence ?? []) as Json[]).filter((e) => String(e.id).startsWith(`${id}__inh_`));
  const copies9 = copiesOf(E9);
  assert(copies9.length > 0 && copies9.every((c) => c.fileHash === sha256('hello') && c.fileSize === 5), 'D11 the copies of a placeholder-hash upload get the server hash and size', copies9.map((c) => [c.fileHash, c.fileSize]));
  const copiesE = copiesOf(E);
  assert(copiesE.length > 0 && copiesE.every((c) => c.fileHash === sha256('hello') && c.fileSize === 5), 'D11 the copies of a normal upload keep the right hash and size', copiesE.map((c) => [c.fileHash, c.fileSize]));
  const verCopy = await call('GET', `/evidence/${copies9[0]?.id}/verify-integrity`, owner, T);
  assert(verCopy.status === 200 && verCopy.body?.verified === true, 'D11 verify-integrity on a copy is verified', [verCopy.status, verCopy.body]);
  const origin9 = ((listAfter.body?.evidence ?? []) as Json[]).find((e) => e.id === E9);
  assert(origin9?.fileHash === sha256('hello') && copies9.every((c) => c.syncStatus === 'inherited'), 'D11 the original has the server hash and the copies keep their status', [origin9?.fileHash, copies9.map((c) => c.syncStatus)]);
  // A fresh orphan (E2 is deleted by X8 below)
  const up10 = await call('POST', '/evidence/upload-url', owner, T, { controlId: AC1, fileName: 'orphan.txt', fileHash: sha256('orphan') });
  const E10 = up10.body?.evidenceId as string;
  const del10 = await call('DELETE', `/evidence/${E10}`, owner, T);
  assert(up10.status === 201 && del10.status === 200 && (del10.body?.removedIds ?? []).includes(E10), 'D10 DELETE of a record whose bytes were never uploaded -> 200 and its id is removed', [up10.status, del10.status, del10.body]);

  console.log("\n--- M398: the browser's and the server's SHA-256 differ (#398) ---");
  const historyOf = async () => call('GET', '/program-history?area=program_inventory', owner, T);
  const mismatchesIn = (r: { body: Json | null }) => ((r.body?.events ?? []) as Json[]).filter((e) => e.kind === 'evidence_hash_mismatch');
  const h398a = await historyOf();
  assert(h398a.status === 200 && mismatchesIn(h398a).length === 0, 'M398-1 the matching and the placeholder uploads recorded no mismatch', [h398a.status, mismatchesIn(h398a)]);
  const upCase = await call('POST', '/evidence/upload-url', owner, T, { controlId: AC1, fileName: 'upper.txt', fileHash: sha256('hello').toUpperCase() });
  const putCase = await call('PUT', `/evidence/upload-local/${upCase.body?.evidenceId}`, owner, T, undefined, 'hello');
  const h398b = await historyOf();
  assert(upCase.status === 201 && putCase.status === 200 && h398b.status === 200 && mismatchesIn(h398b).length === 0, 'M398-2 the same hash in upper case is not a mismatch', [upCase.status, putCase.status, mismatchesIn(h398b)]);
  const upDiff = await call('POST', '/evidence/upload-url', owner, T, { controlId: AC1, fileName: 'mismatch-secret.txt', fileHash: sha256('sent') });
  const EM = upDiff.body?.evidenceId as string;
  const logged: string[] = [];
  const consoleBefore = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  let putDiff: Awaited<ReturnType<typeof call>>;
  try {
    for (const k of ['log', 'info', 'warn', 'error'] as const) console[k] = (...args: unknown[]) => void logged.push(args.map(String).join(' '));
    putDiff = await call('PUT', `/evidence/upload-local/${EM}`, owner, T, undefined, 'received');
  } finally {
    Object.assign(console, consoleBefore);
  }
  const h398c = await historyOf();
  const events398 = mismatchesIn(h398c);
  assert(upDiff.status === 201 && putDiff.status === 200 && putDiff.body?.fileHash === sha256('received'), "M398-3 a different hash: the upload succeeds with the server's value", [upDiff.status, putDiff.status, putDiff.body]);
  assert(events398.length === 1 && events398[0].subjectType === 'control' && events398[0].subjectId === AC1 && JSON.stringify(events398[0].facts) === '{}', 'M398-3 exactly one program history event: the control and no fact', events398);
  const raw398 = await call('GET', '/program-inventory/events', owner, T);
  const rawMismatch = ((raw398.body?.events ?? []) as Json[]).filter((e) => e.action === 'evidence_hash_mismatch');
  const secrets = ['mismatch-secret', EM, sha256('sent'), sha256('received')];
  assert(
    raw398.status === 200 && rawMismatch.length === 1 && JSON.stringify(rawMismatch[0].detail) === '{}' && secrets.every((s) => !h398c.text.includes(s) && !raw398.text.includes(s)),
    'M398-4 neither history response holds the file name, evidence id or a hash, and the event detail is empty',
    [raw398.status, rawMismatch]
  );
  assert(logged.every((line) => !/mismatch/.test(line) && !line.includes(sha256('sent')) && !line.includes(sha256('received'))), 'M398-5 nothing about the mismatch, the file name or a hash is logged', logged);

  console.log('\n--- H: /api no-store ---');
  const noStore = (r: { headers: Headers }) => r.headers.get('cache-control') === 'no-store';
  const h1 = await call('GET', '/health', null);
  assert(h1.status === 200 && noStore(h1) && h1.headers.get('x-content-type-options') === 'nosniff', 'H1 GET /health without a token -> 200, no-store, nosniff', [h1.status, h1.headers.get('cache-control')]);
  assert(h1.body?.version === JSON.parse(fs.readFileSync('package.json', 'utf8')).version && typeof h1.body?.buildCommit === 'string' && h1.body.buildCommit.length > 0, 'H1b GET /health reports the package.json version and a buildCommit', [h1.body?.version, typeof h1.body?.buildCommit]);
  const h2 = await call('GET', '/tenants', null);
  assert(h2.status === 401 && noStore(h2), 'H2 GET /tenants without a token -> 401, no-store', [h2.status, h2.headers.get('cache-control')]);
  const h3 = await call('GET', `/evidence/${E}/file`, null);
  assert(h3.status === 401 && noStore(h3), 'H3 GET /evidence/:id/file without a token -> 401, no-store', [h3.status, h3.headers.get('cache-control')]);
  const h4 = await call('GET', '/tenants', owner);
  assert(h4.status === 200 && noStore(h4), 'H4 GET /tenants as the owner -> 200, no-store', [h4.status, h4.headers.get('cache-control')]);
  const h5 = await call('GET', `/tenants/${T}/assets`, owner, T);
  assert(h5.status === 200 && noStore(h5), 'H5 GET /tenants/:id/assets as the owner -> 200, no-store', [h5.status, h5.headers.get('cache-control')]);
  const h6 = await call('POST', '/vm/ingest', null, undefined, {});
  assert(h6.status === 401 && noStore(h6), 'H6 POST /vm/ingest without Authorization -> 401, no-store', [h6.status, h6.headers.get('cache-control')]);
  const h7 = await fetch(`${BASE}/tenants`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${owner}` }, body: '{bad' });
  await h7.text();
  assert(h7.status === 400 && noStore(h7), 'H7 POST /tenants with a malformed JSON body -> 400, no-store', [h7.status, h7.headers.get('cache-control')]);
  const h8 = await call('GET', '/auth/config', null);
  assert(noStore(h8), 'H8 GET /auth/config -> no-store', [h8.status, h8.headers.get('cache-control')]);

  console.log('\n--- H9-H12: security response headers, vault umask ---');
  const hardened = (r: { headers: Headers }) => {
    const csp = r.headers.get('content-security-policy') ?? '';
    return r.headers.get('referrer-policy') === 'no-referrer' && r.headers.get('x-powered-by') === null && r.headers.get('x-xss-protection') === '0' &&
      (r.headers.get('permissions-policy') ?? '').includes('camera=()') && csp.includes("frame-ancestors 'none'") && csp.includes("script-src 'self'") && !csp.includes('unsafe-eval');
  };
  const h9 = await call('GET', '/health', null);
  assert(h9.status === 200 && hardened(h9), 'H9 GET /health: Referrer-Policy no-referrer, no X-Powered-By, X-XSS-Protection 0, Permissions-Policy, an enforced CSP without unsafe-eval', [...h9.headers.entries()]);
  const h10 = await fetch('http://127.0.0.1:8080/some/spa/path');
  await h10.text();
  assert(hardened(h10) && h10.headers.get('x-frame-options') === 'DENY' && h10.headers.get('x-content-type-options') === 'nosniff', 'H10 a non-API (SPA) path carries the same headers plus X-Frame-Options DENY and nosniff', [...h10.headers.entries()]);
  assert(h7.headers.get('x-content-type-options') === 'nosniff' && h7.headers.get('referrer-policy') === 'no-referrer', 'H11 the body-parser 400 (malformed JSON) carries the security headers too', [...h7.headers.entries()]);
  const indexSrc = fs.readFileSync('server/index.ts', 'utf8').replace(/\r\n/g, '\n');
  const iJson = indexSrc.indexOf('express.json(');
  assert(indexSrc.indexOf("app.disable('x-powered-by')") >= 0 && indexSrc.indexOf("app.disable('x-powered-by')") < iJson && indexSrc.indexOf("'X-Frame-Options'") >= 0 && indexSrc.indexOf("'X-Frame-Options'") < iJson, 'H12 source: x-powered-by is disabled and the header middleware is registered before the body parsers', [indexSrc.indexOf("app.disable('x-powered-by')"), indexSrc.indexOf("'X-Frame-Options'"), iJson]);
  const iUmask = indexSrc.indexOf('process.umask(0o077)');
  assert(iUmask >= 0 && iUmask < indexSrc.indexOf('app.listen'), 'H12 source: process.umask(0o077) is set before app.listen (CUI vault files are owner-only)', iUmask);
  const evidenceSrc = fs.readFileSync('server/routes/evidence.ts', 'utf8').replace(/\r\n/g, '\n');
  assert(!/console\.(error|warn)\([^\n]*,\s*(err|dbErr)\)/.test(evidenceSrc) && !/console\.[a-z]+\([^\n]*errorMessage\(/.test(evidenceSrc), 'H13 source: evidence.ts logs no raw error object and no error message (they can carry paths or row values)');
  assert(!/details:\s*errorMessage\(/.test(evidenceSrc) && !/error:\s*errorMessage\(/.test(evidenceSrc), 'H13 source: evidence.ts never returns a raw error message to the client');

  console.log('\n--- X: DELETE /evidence/:id ---');
  const listOf = async (program?: string) => (((await call('GET', '/evidence', owner, T, undefined, undefined, program)).body?.evidence ?? []) as Json[]);
  // The list no longer carries the stored path (#402): it is derived from the upload layout the D55-2 pin checks
  const pathOf = (id: string, fileName: string) => path.resolve(EVIDENCE_TEST_VAULT, 'tenants', T, 'controls', AC1, `${id}_${fileName}`);
  const gcsE = pathOf(E, 'hello.txt');
  assert(gcsE !== '' && fs.existsSync(gcsE), 'X0 the uploaded file is on disk before the deletes', gcsE === '' ? 'no path' : fs.existsSync(gcsE));

  const x1 = await call('DELETE', `/evidence/${E}`, viewer, T);
  const x1file = await call('GET', `/evidence/${E}/file`, owner, T);
  assert(x1.status === 403 && x1file.status === 200 && x1file.text === 'hello', 'X1 a VIEWER cannot delete -> 403 and the file still downloads', [x1.status, x1file.status]);
  const x2 = await call('DELETE', `/evidence/${E}`, null, T);
  assert(x2.status === 401, 'X2 no token -> 401', x2.status);
  const x3 = await call('DELETE', '/evidence/bad.id', owner, T);
  assert(x3.status === 400 && x3.body?.error === 'Invalid evidence ID', 'X3 an id with a dot -> 400', [x3.status, x3.body]);
  const x4 = await call('DELETE', '/evidence/ev_0_zzzzz', owner, T);
  assert(x4.status === 404 && x4.body?.error === 'Evidence not found', 'X4 an unknown id -> 404', [x4.status, x4.body]);

  const inhRow = (await listOf()).find((e) => String(e.id).startsWith(`${E}__inh_`));
  if (!inhRow) {
    console.log('  - SKIP: X5 the upload created no inherited rows for this control (nothing to delete on its own)');
  } else {
    const x5 = await call('DELETE', `/evidence/${inhRow.id}`, owner, T);
    const x5file = await call('GET', `/evidence/${E}/file`, owner, T);
    assert(
      x5.status === 200 && JSON.stringify(x5.body?.removedIds) === JSON.stringify([inhRow.id]) && x5.body?.fileRemoved === false && fs.existsSync(gcsE) && x5file.status === 200 && x5file.text === 'hello',
      'X5 deleting an inherited copy removes only that row and keeps the file',
      x5.body
    );
  }

  const beforeX6 = (await listOf()).map((e) => String(e.id)).filter((id) => id === E || id.startsWith(`${E}__inh_`)).sort();
  const x6 = await call('DELETE', `/evidence/${E}`, owner, T);
  const afterX6 = (await listOf()).map((e) => String(e.id));
  const x6file = await call('GET', `/evidence/${E}/file`, owner, T);
  assert(
    x6.status === 200 && x6.body?.deleted === true && JSON.stringify([...(x6.body?.removedIds ?? [])].sort()) === JSON.stringify(beforeX6) && x6.body?.fileRemoved === true,
    'X6 deleting the base record removes it and its remaining copies and the file',
    [x6.status, x6.body, beforeX6]
  );
  assert(!fs.existsSync(gcsE) && !afterX6.some((id) => id === E || id.startsWith(`${E}__inh_`)) && x6file.status === 404, 'X6 the file is gone from disk, the list has none of the rows and /file is 404', [fs.existsSync(gcsE), x6file.status]);
  assert(x6.headers.get('cache-control') === 'no-store', 'X6 the DELETE response is no-store', x6.headers.get('cache-control'));
  const x7 = await call('DELETE', `/evidence/${E}`, owner, T);
  assert(x7.status === 404, 'X7 deleting it again -> 404', x7.status);
  const x8 = await call('DELETE', `/evidence/${E2}`, owner, T);
  assert(x8.status === 200 && x8.body?.fileRemoved === false && (x8.body?.removedIds ?? []).includes(E2), 'X8 a record whose bytes were never uploaded is deleted, with no file removed', x8.body);

  console.log('\n--- X9-X10: another program, an archived program ---');
  const px = await call('POST', `/tenants/${T}/programs`, owner, T, { name: 'Evidence delete P', frameworkId: 'CMMC_L1' });
  const P = px.body?.program?.id as string;
  assert(px.status === 201 && Boolean(P), 'X9 program created', [px.status, px.body]);
  const up3 = await call('POST', '/evidence/upload-url', owner, T, { controlId: AC1, fileName: 'program.txt', fileSize: 7, mimeType: 'text/plain', fileHash: sha256('program') }, undefined, P);
  const E3 = up3.body?.evidenceId as string;
  const put3 = await call('PUT', `/evidence/upload-local/${E3}`, owner, T, undefined, 'program', P);
  const gcs3 = pathOf(E3, 'program.txt');
  assert(up3.status === 201 && put3.status === 200 && gcs3 !== '' && fs.existsSync(gcs3), 'X9 evidence uploaded under the program', [up3.status, put3.status]);
  const x9 = await call('DELETE', `/evidence/${E3}`, owner, T);
  assert(x9.status === 404 && fs.existsSync(gcs3), 'X9 deleting it in the default program (no x-program-id) -> 404 and the file stays', [x9.status, fs.existsSync(gcs3)]);
  const arch = await call('POST', `/tenants/${T}/programs/${P}/archive`, owner, T);
  const x10 = await call('DELETE', `/evidence/${E3}`, owner, T, undefined, undefined, P);
  assert(arch.status === 200 && x10.status === 409 && x10.body?.code === 'program_archived' && fs.existsSync(gcs3), 'X10 an archived program refuses the delete -> 409 program_archived and the file stays', [arch.status, x10.status, x10.body]);
  const unarch = await call('POST', `/tenants/${T}/programs/${P}/unarchive`, owner, T);
  const x10b = await call('DELETE', `/evidence/${E3}`, owner, T, undefined, undefined, P);
  assert(unarch.status === 200 && x10b.status === 200 && x10b.body?.fileRemoved === true && !fs.existsSync(gcs3), 'X10 after unarchiving the delete -> 200 and the file is removed', [unarch.status, x10b.status, x10b.body]);

  console.log('\n--- X11-X12: a shared file, system-managed evidence ---');
  const defaultProgram = (((await call('GET', `/tenants/${T}/programs`, owner, T)).body?.programs ?? []) as Json[]).find((p) => p.isDefault)?.id as string;
  assert(Boolean(defaultProgram), 'X11 the default program id is known', defaultProgram);
  const up4 = await call('POST', '/evidence/upload-url', owner, T, { controlId: AC1, fileName: 'shared.txt', fileSize: 6, mimeType: 'text/plain', fileHash: sha256('shared') });
  const E4 = up4.body?.evidenceId as string;
  await call('PUT', `/evidence/upload-local/${E4}`, owner, T, undefined, 'shared');
  const gcs4 = pathOf(E4, 'shared.txt');
  const insertRow = `
    INSERT INTO evidence_metadata (
      id, tenant_id, control_id, file_name, file_size, mime_type,
      gcs_path, file_hash, sync_status, description, uploaded_by, uploaded_at, program_id
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW(), $12
    )
    RETURNING *;
  `;
  const E4b = 'ev_shared_second_row';
  await queryWithProgram({ tenantId: T, programId: defaultProgram }, insertRow, [E4b, T, AC1, 'shared.txt', 6, 'text/plain', gcs4, sha256('shared'), 'local_storage', 'second row on the same file', 'Assessor', defaultProgram]);
  const x11 = await call('DELETE', `/evidence/${E4}`, owner, T);
  assert(x11.status === 200 && x11.body?.fileRemoved === false && fs.existsSync(gcs4), 'X11 a second row uses the file: deleting the first keeps it', [x11.status, x11.body]);
  const x11b = await call('DELETE', `/evidence/${E4b}`, owner, T);
  assert(x11b.status === 200 && x11b.body?.fileRemoved === true && !fs.existsSync(gcs4), 'X11 deleting the last row that uses the file removes it', [x11b.status, x11b.body]);

  const E5 = 'ev_vm_snapshot_row';
  await queryWithProgram({ tenantId: T, programId: defaultProgram }, insertRow, [E5, T, AC1, 'snapshot.json', 2, 'application/json', 'vm-snapshot-not-a-file', sha256('snap'), 'local_storage', 'VM snapshot', 'system:vm-snapshot', defaultProgram]);
  const x12 = await call('DELETE', `/evidence/${E5}`, owner, T);
  const x12list = await listOf();
  assert(x12.status === 409 && x12.body?.code === 'evidence_system_managed' && x12list.some((e) => e.id === E5), 'X12 VM snapshot evidence -> 409 evidence_system_managed and the row stays', [x12.status, x12.body]);

  console.log('\n--- K387: "Check file now" ---');
  const assessor = person('u_ed_assessor');
  await call('POST', `/tenants/${T}/members`, owner, T, { userId: 'u_ed_assessor', email: 'u_ed_assessor@test.mil', role: 'ASSESSOR' });
  const upK = await call('POST', '/evidence/upload-url', owner, T, { controlId: AC1, fileName: 'check-secret.txt', fileSize: 11, mimeType: 'text/plain', fileHash: sha256('check-bytes') });
  const EC = upK.body?.evidenceId as string;
  const putK = await call('PUT', `/evidence/upload-local/${EC}`, owner, T, undefined, 'check-bytes');
  const checksIn = (r: { body: Json | null }) => ((r.body?.events ?? []) as Json[]).filter((e) => e.kind === 'evidence_file_checked');
  const checkCount = async () => checksIn(await historyOf()).length;
  assert(upK.status === 201 && putK.status === 200 && (await checkCount()) === 0, 'K387-0 a file to check is uploaded and no check is recorded yet', [upK.status, putK.status]);

  const kLogged: string[] = [];
  const kConsole = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  const checkOf = async (id: string, token: string | null, program?: string) => {
    try {
      for (const k of ['log', 'info', 'warn', 'error'] as const) console[k] = (...args: unknown[]) => void kLogged.push(args.map(String).join(' '));
      return await call('POST', `/evidence/${id}/check`, token, T, undefined, undefined, program);
    } finally {
      Object.assign(console, kConsole);
    }
  };
  const gave = (r: Awaited<ReturnType<typeof call>>, result: string) => r.status === 200 && r.body?.result === result;

  const k1 = await checkOf(EC, owner);
  assert(
    gave(k1, 'match') && JSON.stringify(Object.keys(k1.body ?? {}).sort()) === '["checkedAt","result"]' && !Number.isNaN(Date.parse(k1.body?.checkedAt)) && k1.headers.get('cache-control') === 'no-store',
    'K387-1 the owner: 200 match with the result and the time only, no-store',
    [k1.status, k1.body]
  );
  const k2v = await checkOf(EC, viewer);
  const k2a = await checkOf(EC, assessor);
  const k2up = await call('POST', '/evidence/upload-url', viewer, T, { controlId: AC1, fileName: 'no.txt', fileHash: sha256('no') });
  assert(gave(k2v, 'match') && gave(k2a, 'match') && k2up.status === 403, 'K387-2 a VIEWER and an ASSESSOR may check, and a VIEWER still cannot upload', [k2v.status, k2a.status, k2up.status]);
  const before3 = await checkCount();
  const k3 = await call('GET', `/evidence/${EC}/verify-integrity`, owner, T);
  assert(k3.status === 200 && (await checkCount()) === before3, 'K387-3 verify-integrity records no check', [k3.status, before3]);
  fs.writeFileSync(pathOf(EC, 'check-secret.txt'), 'changed');
  const k4 = await checkOf(EC, owner);
  assert(gave(k4, 'mismatch'), 'K387-4 a changed file -> mismatch', [k4.status, k4.body]);
  fs.unlinkSync(pathOf(EC, 'check-secret.txt'));
  const k5 = await checkOf(EC, owner);
  assert(gave(k5, 'missing'), 'K387-5 a file that is gone -> 200 missing', [k5.status, k5.body]);
  const noHashPath = pathOf('ev_no_hash_row', 'nohash-secret.txt');
  fs.writeFileSync(noHashPath, 'nohash');
  await queryWithProgram({ tenantId: T, programId: defaultProgram }, insertRow, ['ev_no_hash_row', T, AC1, 'nohash-secret.txt', 6, 'text/plain', noHashPath, 'sha256-unavailable', 'local_storage', 'no recorded hash', 'Assessor', defaultProgram]);
  const k6 = await checkOf('ev_no_hash_row', owner);
  assert(gave(k6, 'no_hash'), 'K387-6 no recorded SHA-256 -> no_hash', [k6.status, k6.body]);
  const k7 = await checkOf(String(copies9[0]?.id), owner);
  const k7events = checksIn(await historyOf());
  assert(gave(k7, 'match') && k7events.some((e) => e.subjectId === copies9[0]?.controlId), 'K387-7 an inherited copy can be checked and the event names its control', [k7.status, k7.body]);
  const before8 = await checkCount();
  const k8unknown = await checkOf('ev_0_zzzzz', owner);
  const k8program = await checkOf(EC, owner, P);
  const k8anon = await checkOf(EC, null);
  assert(k8unknown.status === 404 && k8program.status === 404 && k8anon.status === 401 && (await checkCount()) === before8, 'K387-8 an unknown id and another program are 404, no token is 401, and none adds an event', [k8unknown.status, k8program.status, k8anon.status]);
  await call('POST', `/tenants/${T}/programs/${P}/archive`, owner, T);
  const k9 = await checkOf(EC, owner, P);
  const k9un = await call('POST', `/tenants/${T}/programs/${P}/unarchive`, owner, T);
  assert(k9.status === 409 && k9.body?.code === 'program_archived' && k9un.status === 200, 'K387-9 an archived program refuses the check -> 409 program_archived', [k9.status, k9.body, k9un.status]);
  const kHistory = await historyOf();
  const kEvents = checksIn(kHistory);
  assert(
    kEvents.length === 7 && kEvents.every((e) => e.subjectType === 'control' && JSON.stringify(Object.keys(e.facts)) === '["result"]') && kEvents.some((e) => e.actor === 'u_ed_viewer') && kEvents.some((e) => e.actor === 'u_ed_assessor'),
    'K387-10 seven checks are in the history: the control, the result only, and who checked',
    kEvents
  );
  const kRaw = await call('GET', '/program-inventory/events', owner, T);
  const kSecrets = ['check-secret', 'nohash-secret', EC, sha256('check-bytes'), sha256('changed')];
  assert(
    kRaw.status === 200 && kSecrets.every((s) => !kHistory.text.includes(s) && !kRaw.text.includes(s) && !kLogged.some((line) => line.includes(s))),
    'K387-11 neither history response nor a log line holds a file name, the evidence id or a hash',
    [kRaw.status, kLogged]
  );
  assert(
    evidenceSrc.indexOf("router.post('/:evidenceId/check'") >= 0 && evidenceSrc.indexOf("router.post('/:evidenceId/check'") < evidenceSrc.indexOf('router.use(requireWriteRole)') &&
      /'evidence_file_checked'[\s\S]{0,200}\.catch\(/.test(evidenceSrc) && evidenceSrc.split("'evidence_file_checked'").length === 2,
    'K387-12 source: the check is registered above the write guard, written once, and a failed history write does not fail it'
  );

  console.log('\n--- P400: no response carries the server storage path ---');
  // Storage-info is left out: it shows the root to a platform administrator by design.
  const listNow = await call('GET', '/evidence', owner, T);
  const listInP = await call('GET', '/evidence', owner, T, undefined, undefined, P);
  const oneOriginal = await call('GET', `/evidence/${E9}`, owner, T);
  const oneCopy = await call('GET', `/evidence/${copies9[0]?.id}`, owner, T);
  const noVault: [string, { body: unknown }][] = [
    ['put', put], ['put9', put9], ['put3', put3], ['verify-integrity', ver], ['verify-integrity (no bytes)', ver2], ['verify-integrity (placeholder upload)', ver9], ['verify-integrity (copy)', verCopy],
    ['delete (orphan)', del10], ['delete as a VIEWER', x1], ['delete without a token', x2], ['delete bad id', x3], ['delete unknown id', x4], ['delete base record', x6], ['delete again', x7], ['delete no bytes', x8],
    ['delete in another program', x9], ['delete archived', x10], ['delete after unarchive', x10b], ['delete shared file', x11], ['delete last shared row', x11b], ['delete system managed', x12],
    ['upload-url', up], ['upload-url (no bytes)', up2], ['upload-url (placeholder hash)', up9], ['upload-url (orphan)', up10], ['upload-url (program)', up3], ['upload-url (shared)', up4],
    ['list', list], ['list (after copies)', listAfter], ['list (now)', listNow], ['list (program)', listInP], ['single record', oneOriginal], ['single record (inherited copy)', oneCopy],
    ['check', k1], ['check as a VIEWER', k2v], ['check as an ASSESSOR', k2a], ['check mismatch', k4], ['check missing', k5], ['check no hash', k6], ['check a copy', k7], ['check unknown id', k8unknown], ['check in another program', k8program], ['check without a token', k8anon], ['check archived', k9],
  ];
  const leaking = noVault.filter(([, r]) => vaultInBody(r.body)).map(([name]) => name);
  assert(leaking.length === 0, 'P400-2 no upload, verify-integrity, delete or error response holds the vault path', leaking);
  assert(!/\bstoragePath\b/.test(evidenceSrc), 'P400-3 source: the evidence route never mentions storagePath');

  console.log('\n--- P402: no evidence response carries gcsPath ---');
  const hasOwn = (o: unknown, k: string) => Object.prototype.hasOwnProperty.call(o ?? {}, k);
  const uploads = [up, up2, up9, up10, up3, up4];
  assert(
    uploads.every((r) => r.status === 201 && !hasOwn(r.body, 'gcsPath') && !hasOwn(r.body?.evidence, 'gcsPath') && !vaultInBody(r.body)),
    'P402-1 no upload-url response has gcsPath (top level or in evidence) or the vault path (#402)',
    uploads.map((r) => [r.status, hasOwn(r.body, 'gcsPath'), hasOwn(r.body?.evidence, 'gcsPath')])
  );
  const lists = [list, listAfter, listNow, listInP];
  const items = lists.flatMap((r) => ((r.body?.evidence ?? []) as Json[]));
  assert(lists.every((r) => r.status === 200 && !vaultInBody(r.body)) && items.length > 0 && items.every((e) => !hasOwn(e, 'gcsPath')), 'P402-2 the list responses (default program and the x-program-id one) are 200, no item has gcsPath and no body holds the vault path', [lists.map((r) => r.status), items.length]);
  assert(
    oneOriginal.status === 200 && oneOriginal.body?.id === E9 && oneCopy.status === 200 && oneCopy.body?.id === copies9[0]?.id &&
      !hasOwn(oneOriginal.body, 'gcsPath') && !hasOwn(oneCopy.body, 'gcsPath') && !vaultInBody(oneOriginal.body) && !vaultInBody(oneCopy.body),
    'P402-3 GET /evidence/:id for an original and for an inherited copy: 200, the right id, no gcsPath, no vault path',
    [oneOriginal.status, oneCopy.status]
  );
  const found = await call('POST', '/search', owner, T, { q: 'nohash', kinds: ['evidence'] });
  const evidenceHits = ((found.body?.groups ?? []) as Json[]).flatMap((g) => (g.results ?? []) as Json[]);
  assert(found.status === 200 && evidenceHits.some((h) => h.id === E9) && !vaultInBody(found.body), 'P402-4 POST /search finds an uploaded file and its response holds no vault path', [found.status, evidenceHits.length]);
  assert(!/\bgcsPath\b/.test(evidenceSrc), 'P402-6 source: the evidence route never mentions gcsPath');

  console.log('\n--- R436: a record takes its file once ---');
  const upR = await call('POST', '/evidence/upload-url', owner, T, { controlId: AC1, fileName: 'once.txt', fileSize: 5, mimeType: 'text/plain', fileHash: sha256('first') });
  const ER = upR.body?.evidenceId as string;
  const putR1 = await call('PUT', `/evidence/upload-local/${ER}`, owner, T, undefined, 'first');
  const fileR = pathOf(ER, 'once.txt');
  const putR2 = await call('PUT', `/evidence/upload-local/${ER}`, owner, T, undefined, 'second');
  const postR2 = await call('POST', `/evidence/upload-local/${ER}`, owner, T, undefined, 'second');
  const rowR = await call('GET', `/evidence/${ER}`, owner, T);
  assert(
    putR1.status === 200 && putR2.status === 409 && postR2.status === 409 && putR2.body?.code === 'evidence_already_uploaded' && !vaultInBody(putR2.body) &&
      fs.readFileSync(fileR, 'utf8') === 'first' && rowR.body?.fileHash === sha256('first'),
    'R436-1 different bytes for a record that has its file: 409 on PUT and POST, the file and the recorded hash are unchanged',
    [putR1.status, putR2.status, postR2.status, putR2.body, rowR.body?.fileHash]
  );
  const putR3 = await call('PUT', `/evidence/upload-local/${ER}`, owner, T, undefined, 'first');
  assert(putR3.status === 200 && putR3.body?.fileHash === sha256('first') && fs.readFileSync(fileR, 'utf8') === 'first', 'R436-2 the same bytes again (a retry) -> 200, nothing changes', [putR3.status, putR3.body]);
  assert(fs.readdirSync(path.dirname(fileR)).every((f) => !f.endsWith('.part')), 'R436-3 no part file is left beside the evidence', fs.readdirSync(path.dirname(fileR)).length);
  const ES = 'ev_snapshot_upload_row';
  const snapPath = pathOf(ES, 'snapshot.json');
  await queryWithProgram({ tenantId: T, programId: defaultProgram }, insertRow, [ES, T, AC1, 'snapshot.json', 2, 'application/json', snapPath, sha256('{}'), 'local_storage', 'VM snapshot', 'system:vm-snapshot', defaultProgram]);
  const putS = await call('PUT', `/evidence/upload-local/${ES}`, owner, T, undefined, 'forged');
  const rowS = await call('GET', `/evidence/${ES}`, owner, T);
  assert(
    putS.status === 409 && putS.body?.code === 'evidence_system_managed' && !fs.existsSync(snapPath) && rowS.body?.fileHash === sha256('{}'),
    'R436-4 a record the vulnerability snapshot wrote takes no upload, even with no file on disk: 409, nothing written, hash unchanged',
    [putS.status, putS.body, rowS.body?.fileHash]
  );
  const upLost = await call('POST', '/evidence/upload-url', owner, T, { controlId: AC1, fileName: 'lost.txt', fileSize: 4, mimeType: 'text/plain', fileHash: sha256('lost') });
  const EL = upLost.body?.evidenceId as string;
  await call('PUT', `/evidence/upload-local/${EL}`, owner, T, undefined, 'lost');
  fs.rmSync(pathOf(EL, 'lost.txt'));
  const putLost = await call('PUT', `/evidence/upload-local/${EL}`, owner, T, undefined, 'lost');
  assert(putLost.status === 200 && fs.readFileSync(pathOf(EL, 'lost.txt'), 'utf8') === 'lost', 'R436-5 a record whose file is not on disk can be uploaded again', [putLost.status, putLost.body]);
}

run()
  .catch((err) => {
    console.error('Unexpected error:', err);
    total++;
  })
  .finally(() => {
    console.log(`\n📊 TEST RESULTS: ${passed} / ${total} TESTS PASSED (${total ? Math.round((passed / total) * 100) : 0}%)`);
    process.exitCode = passed === total ? 0 : 1;
    server.closeAllConnections();
    server.close();
  });
