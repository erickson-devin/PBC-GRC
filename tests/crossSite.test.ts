import './testEnv';
import './localAuthEnv';
import type { Request } from 'express';
import app, { server } from '../server/index';
import { isCrossSiteRequest } from '../server/auth/session';
import { createLocalUser } from '../server/auth/localUsers';
import { __resetLoginThrottleForTests } from '../server/routes/auth';
import { rawSetCookie, sessionCookieFrom } from './sessionCookieJar';

/**
 * The cross-site check where the browser sends no Sec-Fetch-Site (plain HTTP on anything but localhost): Origin must name
 * the host the request was sent to (#471). Node's fetch sends the Origin header as given, which a browser would not allow.
 */
const BASE = 'http://127.0.0.1:8080/api/v1';
const PASSWORD = 'correct horse battery staple';
const EMAIL = 'origin471@enclave.mil';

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

async function call(method: string, path: string, headers: Record<string, string> = {}, body?: unknown) {
  const res = await fetch(`${BASE}${path}`, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = (await res.json().catch(() => null)) as Record<string, any> | null;
  return { status: res.status, headers: res.headers, body: json };
}
const rawLogin = (headers: Record<string, string> = {}) => call('POST', '/auth/login', headers, { email: EMAIL, password: PASSWORD });

function shutdown(code: number) {
  process.exitCode = code;
  server.closeAllConnections();
  server.close();
}

async function run() {
  await new Promise((r) => setTimeout(r, 500));
  __resetLoginThrottleForTests();
  await createLocalUser({ email: EMAIL, name: 'Origin Holder', password: PASSWORD });

  console.log('--- Sign-in without Sec-Fetch-Site ---');
  const own = await rawLogin({ Origin: 'http://127.0.0.1:8080' });
  assert(own.status === 200, 'OR1: an Origin that is this host signs in', own.status);
  const other = await rawLogin({ Origin: 'http://evil.example' });
  assert(other.status === 403 && other.body?.reason === 'csrf_rejected' && rawSetCookie(other.headers) === undefined, 'OR2: another host is refused 403 csrf_rejected and no cookie is set', [other.status, other.body]);
  const otherPort = await rawLogin({ Origin: 'http://127.0.0.1:9999' });
  assert(otherPort.status === 403, 'OR3: the same host on another port is refused', otherPort.status);
  const opaque = await rawLogin({ Origin: 'null' });
  assert(opaque.status === 403, 'OR4: Origin null is refused', opaque.status);
  const declared = await rawLogin({ Origin: 'http://evil.example', 'Sec-Fetch-Site': 'same-origin' });
  assert(declared.status === 200, 'OR5: Sec-Fetch-Site wins over Origin when the browser sends it', declared.status);

  console.log('\n--- Behind a proxy ---');
  const forwarded = { Origin: 'https://grc.example.mil', 'X-Forwarded-Host': 'grc.example.mil' };
  app.set('trust proxy', false);
  const untrusted = await rawLogin(forwarded);
  assert(untrusted.status === 403, 'OR6: X-Forwarded-Host from an address that is not trusted is ignored', untrusted.status);
  app.set('trust proxy', 'loopback');
  try {
    const trusted = await rawLogin(forwarded);
    assert(trusted.status === 200, 'OR7: X-Forwarded-Host from a trusted proxy is the host Origin is compared with', trusted.status);
  } finally {
    app.set('trust proxy', false);
  }

  console.log('\n--- Sessions and scripts ---');
  const token = sessionCookieFrom(own.headers) ?? '';
  const cookie = { Cookie: `pbc_session=${token}`, 'X-PBC-Session': String(own.body?.sessionRef) };
  const foreignCookie = await call('GET', '/auth/me', { ...cookie, Origin: 'http://evil.example' });
  assert(foreignCookie.status === 403 && foreignCookie.body?.reason === 'csrf_rejected', 'OR8: a cookie request from another origin is refused 403 csrf_rejected', [foreignCookie.status, foreignCookie.body]);
  const bearer = await call('GET', '/auth/me', { Authorization: `Bearer ${token}`, Origin: 'http://evil.example' });
  assert(bearer.status === 200, 'OR9: the Authorization path is not subject to the check', bearer.status);
  const ingest = await call('POST', '/vm/ingest', { Origin: 'http://evil.example' }, {});
  assert(ingest.status === 401, 'OR10: the scanner ingest route asks for its token (401), not 403', ingest.status);

  console.log('\n--- Host and Origin comparison ---');
  const cross = (origin: string | undefined, host: string) => isCrossSiteRequest({ headers: origin === undefined ? {} : { origin }, host } as unknown as Request);
  assert(!cross('https://grc.mil', 'grc.mil:443'), 'a default port written out is the same host');
  assert(!cross('http://GRC.mil', 'grc.mil'), 'host names compare without case');
  assert(cross('https://grc.mil:8443', 'grc.mil'), 'a non-default port that Host does not carry is another site');
  assert(!cross(undefined, 'grc.mil'), 'neither header (scripts, curl) is not cross-site');

  console.log('\n================================================================');
  console.log(`📊 TEST RESULTS: ${passed} / ${total} TESTS PASSED (${Math.round((passed / total) * 100)}%)`);
  console.log('================================================================\n');
  shutdown(passed === total ? 0 : 1);
}

run().catch((err) => {
  console.error('Unexpected test error:', err);
  shutdown(1);
});
