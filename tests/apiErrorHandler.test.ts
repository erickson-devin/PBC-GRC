/**
 * #437: a request that fails outside a route (a body that does not parse, a body over the limit, a route that throws) is
 * answered with a fixed message, and nothing of the request reaches the log. Express does not print errors when NODE_ENV is
 * "test", so the handler runs here in its own small application on a free port (not 8080), with the console captured.
 */

import './testEnv';
import express from 'express';
import fs from 'fs';
import path from 'path';
import type { AddressInfo } from 'net';
import { apiErrorHandler } from '../server/middleware/errorHandler';

let passed = 0;
let total = 0;
function assert(cond: boolean, name: string, detail?: unknown) {
  total++;
  if (cond) {
    passed++;
    console.log(`  ✓ PASS: ${name}`);
  } else {
    console.log(`  ✗ FAIL: ${name}`, detail !== undefined ? JSON.stringify(detail) : '');
  }
}

const MARKER = 'CUI-MARKER-7f3a';

async function main() {
  const app = express();
  // What Express would do without the handler: print the whole error. Recorded, so a test can tell it was not used.
  app.set('env', 'development');
  app.use(express.json({ limit: '1kb' }));
  app.post('/ok', (_req, res) => void res.json({ ok: true }));
  app.post('/throws', () => {
    throw Object.assign(new Error(`route failed for ${MARKER}`), { detail: MARKER });
  });
  app.post('/odd-status', () => {
    throw Object.assign(new Error(MARKER), { status: 200, type: `Type With ${MARKER}` });
  });
  app.post('/teapot', () => {
    throw Object.assign(new Error(MARKER), { status: 418 });
  });
  app.post('/half-sent', (_req, res) => {
    res.status(200).write('partial');
    throw new Error(MARKER);
  });
  app.use(apiErrorHandler);
  const listener = app.listen(0, '127.0.0.1');
  await new Promise((r) => listener.once('listening', r));
  const base = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`;

  const logged: string[] = [];
  const consoleBefore = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  const capture = async <T>(fn: () => Promise<T>): Promise<T> => {
    for (const k of ['log', 'info', 'warn', 'error'] as const) console[k] = (...args: unknown[]) => void logged.push(args.map((a) => (a instanceof Error ? `${a.stack} ${JSON.stringify(a)}` : typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
    try {
      return await fn();
    } finally {
      Object.assign(console, consoleBefore);
    }
  };
  const post = async (p: string, body: string) => {
    const res = await fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    const text = await res.text();
    return { status: res.status, text, type: res.headers.get('content-type') ?? '' };
  };
  const clean = (r: { text: string }) => !r.text.includes(MARKER) && !/node_modules|\bat\s+\S+\s+\(|SyntaxError/.test(r.text);

  console.log('--- EH1-EH3: a body that does not parse ---');
  const before1 = logged.length;
  const bad = await capture(() => post('/ok', `{"password":"${MARKER}","narrative":"${MARKER} unterminated`));
  const lines1 = logged.slice(before1);
  assert(bad.status === 400 && bad.type.includes('application/json') && JSON.parse(bad.text).code === 'malformed_request', 'EH1 malformed JSON -> 400 JSON with a fixed code', bad);
  assert(clean(bad), 'EH2 the answer holds no part of the body, no stack and no parser message', bad.text);
  assert(
    lines1.length === 1 && lines1[0] === '[API] Request failed outside a route (type entity.parse.failed, status 400)',
    'EH3 exactly one log line, the type and status only: nothing of the body',
    lines1
  );

  console.log('\n--- EH4: a body over the limit ---');
  const before2 = logged.length;
  const big = await capture(() => post('/ok', JSON.stringify({ a: MARKER + 'x'.repeat(3000) })));
  const lines2 = logged.slice(before2);
  assert(
    big.status === 413 && JSON.parse(big.text).code === 'request_too_large' && clean(big) && lines2.length === 1 && lines2[0].endsWith('(type entity.too.large, status 413)'),
    'EH4 too large -> 413 with a fixed code, one log line without the body',
    [big, lines2]
  );

  console.log('\n--- EH5-EH7: a route that throws ---');
  const before3 = logged.length;
  const thrown = await capture(() => post('/throws', '{}'));
  const odd = await capture(() => post('/odd-status', '{}'));
  const teapot = await capture(() => post('/teapot', '{}'));
  const lines3 = logged.slice(before3);
  assert(thrown.status === 500 && JSON.parse(thrown.text).code === 'internal_error' && clean(thrown), 'EH5 a thrown error -> 500 with a fixed message, not the error message', thrown);
  assert(odd.status === 500 && teapot.status === 418 && JSON.parse(teapot.text).code === 'bad_request' && clean(odd) && clean(teapot), 'EH6 a status outside 400-599 becomes 500; another 4xx keeps its status with a fixed message', [odd, teapot]);
  assert(
    lines3.length === 3 && lines3.every((l) => !l.includes(MARKER)) && lines3[0].endsWith('(type unhandled, status 500)') && lines3[1].endsWith('(type unhandled, status 500)'),
    'EH7 the log holds no error message, and a type outside the known vocabulary is logged as "unhandled"',
    lines3
  );

  console.log('\n--- EH8: part of the answer was already sent ---');
  const before4 = logged.length;
  const half = await capture(async () => {
    try {
      const r = await post('/half-sent', '{}');
      return `answered:${r.text}`;
    } catch {
      return 'closed';
    }
  });
  const lines4 = logged.slice(before4);
  assert(!half.includes(MARKER) && lines4.length === 1 && !lines4[0].includes(MARKER), 'EH8 the connection ends, and Express does not print the error', [half, lines4]);

  const ok = await capture(() => post('/ok', '{"a":1}'));
  assert(ok.status === 200, 'EH9 a valid request is untouched', ok);
  // Closed fully before the process ends: exiting with sockets still closing aborts Node on Windows
  listener.closeAllConnections();
  await new Promise((r) => listener.close(r));

  console.log('\n--- EH10-EH11: wiring ---');
  const index = fs.readFileSync(path.join(process.cwd(), 'server/index.ts'), 'utf8');
  const lastUse = index.lastIndexOf('app.use(');
  assert(
    index.split('app.use(apiErrorHandler)').length === 2 && index.indexOf('app.use(apiErrorHandler)') === lastUse && lastUse < index.indexOf('app.listen('),
    'EH10 server/index.ts mounts the handler once, as its last app.use, before listening'
  );
  const src = fs.readFileSync(path.join(process.cwd(), 'server/middleware/errorHandler.ts'), 'utf8');
  assert(!/err\.message|err\.stack|err\.body|\.stack\b|console\.error\(err/.test(src), 'EH11 source: the handler never reads the error message, stack or body');
  const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8'));
  assert(
    String(pkg.scripts['test:all']).includes('tsx tests/apiErrorHandler.test.ts && tsx tests/findUnused.test.ts'),
    'EH12 the suite is in test:all, before the dead-code suite'
  );

  console.log(`\n==============================================`);
  console.log(`📊 TEST RESULTS: ${passed} / ${total} TESTS PASSED (${Math.round((passed / total) * 100)}%)`);
  process.exitCode = passed === total ? 0 : 1;
}

main().catch((err) => {
  console.error('Unexpected failure:', err);
  process.exit(1);
});
