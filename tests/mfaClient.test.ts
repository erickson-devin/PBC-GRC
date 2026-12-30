import fs from 'fs';
import path from 'path';
import { ApiClient, ApiError, getLastRequestAt, mfaErrorMessage, parseLocalLoginResult } from '../src/services/apiClient';
import { clearLock, writeLock } from '../src/services/idleLock';
import { MFA_REQUIRED_MESSAGE, SESSION_IDLE_MESSAGE } from '../src/services/sessionSignal';
import { pinTabSession, resetTabSession } from '../src/services/tabSession';
import { scrubLegacySessionToken } from '../src/services/legacySessionScrub';
import { buildUserProfile } from '../src/utils/userProfile';
import { groupSecret } from '../src/components/auth/MfaEnrolmentPanel';
import { ACCOUNT_EVENTS_PAGE_SIZE, ACCOUNT_EVENT_FILTER_ACTIONS, ACCOUNT_EVENT_LABELS, ACCOUNT_EVENTS_FILTER_REJECTED, accountEventFilterActive, accountEventFilterSummary, accountEventLabel, accountEventRows, accountEventsErrorText, accountEventsLoadedText, accountFilterOptions, actionFilterOptions, formatEventTime } from '../src/utils/accountEvents';
import { showOwnerMfaNotice } from '../src/utils/sessionLock';
import type { AccountEvent } from '../src/services/apiClient';
import { accountEventDetails } from '../src/utils/accountEvents';
import { enclaveNames } from '../src/data/platformTenantsView';
import { acknowledgeSystemUseNotice, acknowledgedSystemUseNotice, resetSystemUseNoticeAck } from '../src/services/systemUseNoticeAck';
import { DEFAULT_SYSTEM_USE_NOTICE, SYSTEM_USE_NOTICE_MAX, noticeGateView, parseSystemUseNotice, validateNoticeDraft, type NoticeLoad } from '../src/data/systemUseNotice';

/**
 * Phase 5.9 client: the sign-in response parser, the plain-language error messages, the second-factor calls (against a stubbed
 * fetch) and static checks that no secret, code, link or recovery code is ever stored or logged by the client.
 * Pure test: no server, no browser.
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
function throwsApiError(fn: () => unknown, status: number): boolean {
  try {
    fn();
    return false;
  } catch (err: unknown) {
    return err instanceof ApiError && err.status === status;
  }
}

const session = { sessionRef: 'r', expiresAt: '2030-01-01T00:00:00.000Z', expiresIn: 28800, user: { id: 'lu_1', email: 'ann@enclave.mil', name: 'Ann' } };

console.log('--- parseLocalLoginResult ---');
const s1 = parseLocalLoginResult(session);
assert(s1.kind === 'session' && s1.kind === 'session' && s1.sessionRef === 'r' && s1.user.email === 'ann@enclave.mil', 'a session body parses to kind session');
assert(s1.kind === 'session' && s1.mustChangePassword === false && s1.mfaEnrolled === false, 'the flags default to false when the server sent none');
const s2 = parseLocalLoginResult({ ...session, mustChangePassword: true, mfaEnrolled: true });
assert(s2.kind === 'session' && s2.mustChangePassword === true && s2.mfaEnrolled === true, 'mustChangePassword and mfaEnrolled are carried through on the session kind');
const s3 = parseLocalLoginResult({ ...session, mfaEnrolled: true, recoveryCodesRemaining: 7 });
assert(s3.kind === 'session' && s3.recoveryCodesRemaining === 7, 'recoveryCodesRemaining is carried through');
const v = parseLocalLoginResult({ mfa: 'verify', mfaToken: 'm', expiresAt: 'x', methods: ['totp', 'recovery_code'] });
assert(v.kind === 'mfa' && v.stage === 'verify' && v.mfaToken === 'm' && v.methods?.length === 2, 'verify stage parses with its methods');
const e1 = parseLocalLoginResult({ mfa: 'enrol', mfaToken: 'm', expiresAt: 'x' });
assert(e1.kind === 'mfa' && e1.stage === 'enrol' && e1.methods === undefined, 'enrol stage parses');
assert(throwsApiError(() => parseLocalLoginResult({}), 502), 'an empty body is a 502 ApiError');
assert(throwsApiError(() => parseLocalLoginResult(null), 502) && throwsApiError(() => parseLocalLoginResult('x'), 502), 'null and a string are 502 ApiErrors');
assert(throwsApiError(() => parseLocalLoginResult({ mfa: 'bogus', mfaToken: 'm' }), 502), 'an unknown mfa stage is a 502 ApiError');
assert(throwsApiError(() => parseLocalLoginResult({ mfa: 'verify', expiresAt: 'x' }), 502), 'a pending step without a token is a 502 ApiError');
assert(throwsApiError(() => parseLocalLoginResult({ ...session, sessionRef: '' }), 502) && throwsApiError(() => parseLocalLoginResult({ ...session, user: null }), 502), 'a session without a reference or user is a 502 ApiError');
// C43-1: the old token-style body (no sessionRef) is not a session
assert(throwsApiError(() => parseLocalLoginResult({ token: 't', user: { email: 'a' }, expiresAt: 'x' }), 502), 'a body with a token but no sessionRef is a 502 ApiError');

console.log('\n--- mfaErrorMessage ---');
assert(!/session has expired|expired/i.test(mfaErrorMessage(401, { reason: 'invalid_code' })) && /code/i.test(mfaErrorMessage(401, { reason: 'invalid_code' })), 'invalid_code does not say the session expired');
assert(!/session has expired|expired/i.test(mfaErrorMessage(403, { reason: 'invalid_code' })), 'invalid_code on a 403 does not say it either');
assert(/sign in again/i.test(mfaErrorMessage(401, { reason: 'mfa_token_invalid' })), 'mfa_token_invalid says to sign in again');
assert(/wait|try again/i.test(mfaErrorMessage(429, {})), '429 says to wait and try again');
assert(/change/i.test(mfaErrorMessage(403, { reason: 'password_change_required' })) && /password/i.test(mfaErrorMessage(403, { reason: 'password_change_required' })), 'password_change_required mentions changing the password');
assert(/administrator/i.test(mfaErrorMessage(503, { reason: 'mfa_unavailable' })), 'mfa_unavailable says to contact the administrator');
assert(/not correct/i.test(mfaErrorMessage(403, { reason: 'invalid_current_password' })), 'invalid_current_password is plain');
assert(mfaErrorMessage(400, { reason: 'weak_password', error: 'Password must be at least 12 characters.' }) === 'Password must be at least 12 characters.', 'weak_password shows the server\'s own explanation');
assert(mfaErrorMessage(400, { reason: 'password_reused' }) === 'That password was used recently. Choose one you have not used before.', 'password_reused has its own plain text');
assert(/own account/i.test(mfaErrorMessage(409, { reason: 'self' })), 'self explains the restriction');
assert(mfaErrorMessage(400, null).length > 0 && mfaErrorMessage(500, undefined).length > 0, 'unknown shapes still give a message');
for (const m of [mfaErrorMessage(401, { reason: 'invalid_code' }), mfaErrorMessage(401, { reason: 'mfa_token_invalid' }), mfaErrorMessage(429, {}), mfaErrorMessage(403, { reason: 'password_change_required' })]) {
  assert(!/mfa_|invalid_code|reason|undefined|\[object/i.test(m), `no machine code leaks into "${m.slice(0, 40)}..."`);
}

console.log('\n--- groupSecret ---');
assert(groupSecret('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ') === 'GEZD GNBV GY3T QOJQ GEZD GNBV GY3T QOJQ', 'a 32-character secret is grouped in fours');
assert(groupSecret('ABCDEF') === 'ABCD EF' && groupSecret('ABCD') === 'ABCD' && groupSecret('') === '', 'short and empty secrets');

console.log('\n--- The calls, against a stubbed fetch ---');
type Call = { url: string; init: RequestInit };
const calls: Call[] = [];
const realFetch = globalThis.fetch;
// The stored session the account calls read their bearer token from
Object.defineProperty(globalThis, 'localStorage', {
  value: { getItem: () => 'sess', setItem: () => undefined, removeItem: () => undefined },
  configurable: true,
  writable: true,
});
function stub(status: number, body: unknown) {
  calls.length = 0;
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    calls.push({ url: String(input), init: init ?? {} });
    return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
  }) as typeof fetch;
}
const headerOf = (c: Call, name: string): string | undefined => (c.init.headers as Record<string, string> | undefined)?.[name];

(async () => {
  try {
    stub(200, { mfa: 'verify', mfaToken: 'tok', expiresAt: 'x', methods: ['totp'] });
    const login = await ApiClient.localLogin('ann@enclave.mil', 'pw');
    assert(login.kind === 'mfa' && login.stage === 'verify' && login.mfaToken === 'tok', 'localLogin returns the pending step as a union member');

    stub(401, { error: 'Invalid email or password' });
    let err: unknown;
    try { await ApiClient.localLogin('ann@enclave.mil', 'bad'); } catch (e) { err = e; }
    assert(err instanceof ApiError && err.status === 401 && err.message === 'Invalid email or password', 'a failed login keeps the server\'s message');

    stub(200, { ...session, mfaEnrolled: true, recoveryCodesRemaining: 3 });
    const verified = await ApiClient.verifyMfa('tok', { recoveryCode: 'ABCDE-FGHJK' });
    const verifyBody = JSON.parse(String(calls[0].init.body));
    assert(verified.sessionRef === 'r' && verified.recoveryCodesRemaining === 3 && !('kind' in verified), 'verifyMfa returns the session (without the union tag)');
    assert(verifyBody.mfaToken === 'tok' && verifyBody.recoveryCode === 'ABCDE-FGHJK' && !('code' in verifyBody), 'a recovery code is sent as recoveryCode');
    assert(headerOf(calls[0], 'X-PBC-Session') === undefined, 'verifyMfa sends no session marker header (the pending token travels in the body)');

    stub(401, { error: 'x', reason: 'invalid_code' });
    err = undefined;
    try { await ApiClient.verifyMfa('tok', { code: '000000' }); } catch (e) { err = e; }
    assert(err instanceof ApiError && err.status === 401 && err.reason === 'invalid_code' && !/expired/i.test(err.message), 'a wrong code is an ApiError with reason invalid_code and no "expired" message', err);

    stub(401, { error: 'x', reason: 'mfa_token_invalid' });
    err = undefined;
    try { await ApiClient.verifyMfa('tok', { code: '000000' }); } catch (e) { err = e; }
    assert(err instanceof ApiError && err.reason === 'mfa_token_invalid' && /sign in again/i.test(err.message), 'a dead pending token says to sign in again');

    stub(200, { secret: 'GEZDGNBVGY3TQOJQ', otpauthUri: 'otpauth://totp/x', issuer: 'PBC-GRC', accountName: 'ann@enclave.mil', algorithm: 'SHA1', digits: 6, period: 30 });
    const start = await ApiClient.startMfaEnrolment('tok');
    assert(start.secret === 'GEZDGNBVGY3TQOJQ' && start.digits === 6 && JSON.parse(String(calls[0].init.body)).mfaToken === 'tok' && headerOf(calls[0], 'X-PBC-Session') === undefined, 'startMfaEnrolment(token) posts the pending token and no session header');

    stub(200, { recoveryCodes: ['AAAAA-BBBBB', 'CCCCC-DDDDD'], enrolledAt: '2030-01-01T00:00:00.000Z', ...session, mfaEnrolled: true });
    const confirmed = await ApiClient.confirmMfaEnrolment('123456', 'tok');
    assert(confirmed.recoveryCodes.length === 2 && confirmed.session?.sessionRef === 'r', 'confirmMfaEnrolment on the pending path returns the codes and the session');

    stub(200, { recoveryCodes: ['AAAAA-BBBBB'], enrolledAt: '2030-01-01T00:00:00.000Z' });
    const confirmed2 = await ApiClient.confirmMfaEnrolment('123456');
    assert(confirmed2.session === null, 'without a pending token there is no session in the result');

    stub(200, { recoveryCodes: 'not an array' });
    err = undefined;
    try { await ApiClient.confirmMfaEnrolment('123456', 'tok'); } catch (e) { err = e; }
    assert(err instanceof ApiError && err.status === 502, 'malformed recovery codes are a 502');

    stub(200, { ...session, mustChangePassword: false, mfaEnrolled: true });
    const changed = await ApiClient.changePassword('old-old-old-1', 'new-new-new-1', '123456', 'sess');
    const changeBody = JSON.parse(String(calls[0].init.body));
    assert(changed.sessionRef === 'r' && changeBody.currentPassword === 'old-old-old-1' && changeBody.newPassword === 'new-new-new-1' && changeBody.code === '123456' && headerOf(calls[0], 'X-PBC-Session') === 'sess', 'changePassword sends the credentials and code with the session and returns the new session');

    stub(403, { error: 'You must change your password before continuing', reason: 'password_change_required' });
    err = undefined;
    try { await ApiClient.getMfaStatus(); } catch (e) { err = e; }
    assert(err instanceof ApiError && err.status === 403 && err.reason === 'password_change_required' && /change your password/i.test(err.message), 'a 403 password_change_required surfaces its reason and a plain message');

    stub(200, { enrolled: true, enrolledAt: '2030-01-01T00:00:00.000Z', recoveryCodesRemaining: 5, required: true, mode: 'all' });
    const status = await ApiClient.getMfaStatus();
    assert(status.enrolled && status.recoveryCodesRemaining === 5 && status.mode === 'all' && headerOf(calls[0], 'X-PBC-Session') === 'sess', 'getMfaStatus maps the status and sends the session');
    // C43-2: cookie requests are same-origin and carry no Authorization header
    assert(calls[0].init.credentials === 'same-origin' && headerOf(calls[0], 'Authorization') === undefined, 'getMfaStatus sends credentials same-origin and no Authorization header');

    stub(403, { error: 'x', reason: 'invalid_current_password' });
    err = undefined;
    try { await ApiClient.changePassword('a', 'b', undefined, 'sess'); } catch (e) { err = e; }
    assert(err instanceof ApiError && err.status === 403 && err.reason === 'invalid_current_password' && /not correct/i.test(err.message), 'a wrong current password is a 403 with its reason, not an expired session');

    stub(200, { users: [{ id: 'lu_2', email: 'bob@enclave.mil', name: 'Bob', disabled: false, mfaEnrolled: true, mustChangePassword: true, lockedUntil: null, lastLoginAt: null, createdAt: '2030-01-01T00:00:00.000Z' }] });
    const users = await ApiClient.listLocalUsers();
    assert(users.length === 1 && users[0].mfaEnrolled && users[0].mustChangePassword && headerOf(calls[0], 'X-PBC-Session') === 'sess', 'listLocalUsers maps the accounts and sends the session');

    stub(200, { user: users[0], mustChangePassword: true, message: 'ok' });
    const reset = await ApiClient.adminResetPassword('lu_2', 'a-temporary-pass-1', '123456');
    assert(calls[0].url.endsWith('/platform/users/lu_2/reset-password') && JSON.parse(String(calls[0].init.body)).newPassword === 'a-temporary-pass-1' && reset.user.id === 'lu_2', 'adminResetPassword posts to the reset-password route');
    // C38-1: the administrator's own authenticator code travels in the body
    const resetBody = JSON.parse(String(calls[0].init.body));
    assert(JSON.stringify(resetBody) === JSON.stringify({ newPassword: 'a-temporary-pass-1', code: '123456' }), 'adminResetPassword sends the new password and the step-up code', resetBody);
    stub(200, { user: users[0] });
    await ApiClient.adminResetMfa('lu_2', '123456');
    await ApiClient.disableUser('lu_2', '123456');
    await ApiClient.enableUser('lu_2', '123456');
    assert(calls.map((c) => c.url.split('/platform/users/')[1]).join(',') === 'lu_2/reset-mfa,lu_2/disable,lu_2/enable', 'reset-mfa, disable and enable post to their routes');
    // C38-2
    assert(calls.length === 3 && calls.every((c) => String(c.init.body) === JSON.stringify({ code: '123456' })), 'reset-mfa, disable and enable send exactly { code }', calls.map((c) => c.init.body));

    stub(409, { error: 'x', reason: 'self' });
    err = undefined;
    try { await ApiClient.disableUser('lu_1', '123456'); } catch (e) { err = e; }
    assert(err instanceof ApiError && err.status === 409 && err.reason === 'self', 'acting on your own account is a 409 with reason self');

    // #454: the count of organizations left without an Owner: a non-negative integer, or null for anything else
    const counted: unknown[] = [];
    for (const value of [2, undefined, 'x', -1]) {
      stub(200, { user: users[0], organizationsWithoutOwner: value });
      counted.push((await ApiClient.disableUser('lu_2', '123456')).organizationsWithoutOwner);
    }
    assert(JSON.stringify(counted) === '[2,null,null,null]', 'disableUser keeps a count of organizations without an Owner; a missing, text or negative value is null', counted);

    stub(200, { recoveryCodes: ['AAAAA-BBBBB'], recoveryCodesRemaining: 1 });
    const regen = await ApiClient.regenerateRecoveryCodes('123456');
    assert(calls[0].url.endsWith('/auth/mfa/recovery-codes') && regen.recoveryCodes.length === 1 && regen.recoveryCodesRemaining === 1, 'regenerateRecoveryCodes posts the code and returns the new set');

    // C43-3: signOut never throws, whatever the server (or the network) does
    stub(401, { error: 'x' });
    let signOutOk = true;
    try { await ApiClient.signOut(); } catch { signOutOk = false; }
    assert(signOutOk && calls[0].url.endsWith('/auth/logout') && calls[0].init.method === 'POST', 'signOut posts to /auth/logout and resolves on a 401');
    calls.length = 0;
    globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
      calls.push({ url: String(input), init: init ?? {} });
      throw new Error('network down');
    }) as typeof fetch;
    signOutOk = true;
    try { await ApiClient.signOut(); } catch { signOutOk = false; }
    assert(signOutOk && calls.length === 1 && calls[0].url.endsWith('/auth/logout') && calls[0].init.method === 'POST', 'signOut resolves when the network call throws');
  } finally {
    globalThis.fetch = realFetch;
  }

  console.log('\n--- buildUserProfile: the server id, no invented "verified" flag ---');
  const profileOpts = { tenantId: 't1', role: 'TENANT_OWNER' as const, organization: 'Focus', provider: 'password' as const };
  const withId = buildUserProfile({ id: 'u-123', email: 'devin.erickson@focus.com', name: 'Devin Erickson' }, profileOpts);
  assert(withId.id === 'u-123', 'the profile id is the server user id', withId.id);
  assert(JSON.stringify(withId.roles) === JSON.stringify({ t1: 'TENANT_OWNER' }), 'the role is keyed by the tenant id', withId.roles);
  assert(!('emailVerified' in withId), 'no emailVerified flag is made up');
  const noId = buildUserProfile({ id: '', email: 'devin.erickson@focus.com', name: 'Devin Erickson' }, profileOpts);
  assert(noId.id === 'user-devin-erickson-focus', 'without a server id the e-mail-derived id is the fallback', noId.id);
  const noName = buildUserProfile({ id: 'u-123', email: 'devin.erickson@focus.com', name: null }, profileOpts);
  assert(noName.name === 'Devin Erickson', 'without a name the display name comes from the e-mail', noName.name);

  console.log('\n--- Static checks: nothing secret is stored or logged by the client ---');
  const root = process.cwd();
  const files = ['src/context/AuthContext.tsx', 'src/services/apiClient.ts', 'src/components/auth/MfaEnrolmentPanel.tsx', 'src/components/auth/MfaChallengeForm.tsx'];
  const sources = files.map((f) => ({ f, lines: fs.readFileSync(path.join(root, f), 'utf8').split(/\r?\n/) }));
  const storageHits = sources.flatMap(({ f, lines }) =>
    lines.map((line, i) => ({ f, i: i + 1, line })).filter(({ line }) => /localStorage|sessionStorage|indexedDB/i.test(line) && /mfa|secret|recovery|otpauth/i.test(line))
  );
  assert(storageHits.length === 0, 'no line that touches localStorage, sessionStorage or IndexedDB mentions mfa, secret, recovery or otpauth', storageHits);
  const setItemHits = sources.flatMap(({ f, lines }) => lines.map((line, i) => ({ f, i: i + 1, line })).filter(({ line }) => /\.setItem\(/.test(line) && /mfa|secret|recovery|otpauth/i.test(line)));
  assert(setItemHits.length === 0, 'no setItem call carries anything named mfa, secret, recovery or otpauth', setItemHits);
  const consoleHits = sources.flatMap(({ f, lines }) => lines.map((line, i) => ({ f, i: i + 1, line })).filter(({ line }) => /console\./.test(line) && /\b(secret|otpauthUri|otpauth|recoveryCodes?|mfaToken|code|codes|password|newPassword|currentPassword|info)\b/i.test(line)));
  assert(consoleHits.length === 0, 'no console call in those files mentions a secret, code, recovery code, token or password', consoleHits);
  const authCtx = fs.readFileSync(path.join(root, 'src/context/AuthContext.tsx'), 'utf8');
  const storedKeys = Array.from(authCtx.matchAll(/const (AUTH_[A-Z_]+_KEY) = '([^']+)'/g)).map((m) => m[2]);
  assert(storedKeys.length === 3 && storedKeys.every((k) => /^pbc_session_(auth_user_v2|flags_v2|ref_v3)$/.test(k)), 'AuthContext stores exactly three keys: the user, the session reference and two account flags', storedKeys);
  assert(/const \[mfaChallenge, setMfaChallenge\] = useState/.test(authCtx) && !/localStorage\.setItem\([^)]*[Cc]hallenge/.test(authCtx), 'the pending second step is React state only');
  const authLf = authCtx.replace(/\r?\n/g, '\n');
  const fnBody = (head: string, tail: string) => {
    const start = authLf.indexOf(head);
    const end = authLf.indexOf(tail, start);
    return start >= 0 && end > start ? authLf.slice(start, end) : '';
  };
  assert(/syncAuthUser\(/.test(fnBody('const changePassword = useCallback', 'const registerWithInvite')), 'changePassword re-syncs the tenants and roles after the change');
  assert(/resetForSignOut\(\)/.test(fnBody('const logout = useCallback', 'const openAuthModal')), 'logout clears the cached tenant state');
  const applyBody = fnBody('const applySession = useCallback', 'const loginWithEmailPassword');
  assert(/session\.mustChangePassword\s*\)/.test(applyBody) && /skipServerSync/.test(fnBody('const handleUserSession = useCallback', 'const applySession')), 'applySession hands the forced-change flag to the sign-in sync, which skips the server calls');

  const logoutRegion = fnBody('const logout = useCallback', 'const openAuthModal');
  assert(/onSessionRejected\(/.test(logoutRegion) && /latestSessionRef\.current/.test(logoutRegion), 'a session the server rejected signs the person out (and only for the token still in use)');
  const signalSrc = fs.readFileSync(path.join(root, 'src/services/sessionSignal.ts'), 'utf8');
  assert(signalSrc.includes("'Your session has ended. Please sign in again.'") && authLf.includes('sessionEndedMessage('), 'the sign-out message after a rejected session is plain, and chosen by the reason');
  const changeRegion = fnBody('const changePassword = useCallback', 'const registerWithInvite');
  const setItemAt = changeRegion.indexOf('localStorage.setItem(AUTH_SESSION_REF_KEY');
  assert(/holdSessionSignal\(/.test(changeRegion) && setItemAt >= 0 && changeRegion.indexOf('releaseSessionSignal(', setItemAt) > setItemAt, 'changePassword holds the old token\'s signal and releases it after the new token is stored');

  // C43-4: the client holds no bearer credential and no longer knows the old token key
  const clientSrc = fs.readFileSync(path.join(root, 'src/services/apiClient.ts'), 'utf8');
  assert(!clientSrc.includes('Bearer ') && !authCtx.includes('Bearer '), 'apiClient.ts and AuthContext.tsx contain no "Bearer " text');
  assert(!clientSrc.includes('pbc_session_id_token_v2') && !authCtx.includes('pbc_session_id_token_v2'), 'neither file mentions the old token storage key');
  assert(!authCtx.includes('sessionStorage'), 'AuthContext.tsx does not touch sessionStorage');

  // #143: the Accretion modal shows a service-token push, not a session token the browser cannot hand out
  const modal = fs.readFileSync(path.join(root, 'src/components/telemetry/AccretionIntegrationModal.tsx'), 'utf8').replace(/\r\n/g, '\n');
  const tokensModal = fs.readFileSync(path.join(root, 'src/components/auth/ApiTokensModal.tsx'), 'utf8').replace(/\r\n/g, '\n');
  assert(!modal.includes('SESSION_TOKEN'), 'S143-1 AccretionIntegrationModal.tsx shows no SESSION_TOKEN (the session is an HttpOnly cookie)');
  assert(!/no separate sensor key/i.test(modal), 'S143-2 AccretionIntegrationModal.tsx no longer says there is no separate sensor key');
  const header = '-H "Authorization: Bearer <SERVICE_TOKEN>"';
  assert(modal.includes(header) && tokensModal.includes(header), 'S143-3 the Accretion and API Keys modals show the same service-token header');
  assert(modal.includes('exporters/pbc-vm-exporter'), 'S143-4 AccretionIntegrationModal.tsx names the exporter as the supported scanner path');
  assert(modal.includes('copyText(') && !modal.includes('copyToClipboard('), 'S143-5 AccretionIntegrationModal.tsx reports a failed copy');

  // C144: the session reference has session-reference names in code (the stored idToken field keeps its historical name)
  const renamedFiles = ['src/services/apiClient.ts', 'src/context/AuthContext.tsx', 'src/context/TenantContext.tsx', 'src/context/AssessmentContext.tsx', 'src/hooks/useStorageConfig.ts', 'src/hooks/useLocalEvidenceCopies.ts', 'src/hooks/useFailedMoveAssets.ts', 'src/hooks/useLocalAssetScrub.ts', 'src/hooks/useFailedMoveControls.ts', 'src/data/audit/storageDriver.ts'];
  assert(renamedFiles.every(rel => !/\bgetToken\(/.test(fs.readFileSync(path.join(root, rel), 'utf8'))), 'C144-1 no client file calls getToken(): it is getSessionRef()');
  assert(!/\b(setIdToken|idTokenRef)\b/.test(authCtx) && authCtx.includes('const [sessionRef, setSessionRef] = useState'), 'C144-2 AuthContext holds the session reference as sessionRef');
  assert(/\bgetSessionRef\(\): string \| null/.test(clientSrc), 'C144-3 ApiClient exposes getSessionRef()');
  assert(/idToken\?: string;/.test(fs.readFileSync(path.join(root, 'src/types/tenant.ts'), 'utf8')) && fs.readFileSync(path.join(root, 'src/services/legacySessionScrub.ts'), 'utf8').includes('record.idToken') && authCtx.includes("const AUTH_SESSION_REF_KEY = 'pbc_session_ref_v3'"), 'C144-4 the stored idToken field and the storage key keep their names');

  console.log('\n--- scrubLegacySessionToken ---');
  const jwtLike = 'h.p.s';
  const store = new Map<string, string>([
    ['pbc_session_id_token_v2', jwtLike],
    ['pbc_session_auth_user_v2', JSON.stringify({ email: 'a@b', idToken: jwtLike })],
    ['pbc_active_user_v4', JSON.stringify({ name: 'A', idToken: jwtLike })],
  ]);
  const mapStorage = {
    getItem: (k: string) => (store.has(k) ? (store.get(k) as string) : null),
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  };
  assert(scrubLegacySessionToken(mapStorage) === 3, 'the first run changes three things');
  const scrubbedUser = JSON.parse(store.get('pbc_session_auth_user_v2') as string);
  const scrubbedActive = JSON.parse(store.get('pbc_active_user_v4') as string);
  assert(!store.has('pbc_session_id_token_v2') && scrubbedUser.email === 'a@b' && !('idToken' in scrubbedUser) && scrubbedActive.name === 'A' && !('idToken' in scrubbedActive), 'the token key is gone and both user records keep their fields without idToken');
  assert(scrubLegacySessionToken(mapStorage) === 0, 'a second run changes nothing');
  store.set('pbc_active_user_v4', JSON.stringify({ name: 'A', idToken: 'abcDEF_-123' }));
  store.set('pbc_session_auth_user_v2', '{bad');
  assert(scrubLegacySessionToken(mapStorage) === 0 && JSON.parse(store.get('pbc_active_user_v4') as string).idToken === 'abcDEF_-123' && store.get('pbc_session_auth_user_v2') === '{bad', 'a session reference that is not JWT-shaped is kept and invalid JSON is left alone');

  console.log('\n--- C38: administrator step-up ---');
  // C38-3
  assert(/two-step verification/.test(mfaErrorMessage(409, { reason: 'mfa_not_enrolled' })) && !/mfa_/.test(mfaErrorMessage(409, { reason: 'mfa_not_enrolled' })), 'mfa_not_enrolled gets a plain message');
  // C38-4
  const dashLf = fs.readFileSync(path.join(root, 'src/components/admin/SuperAdminDashboard.tsx'), 'utf8').replace(/\r\n/g, '\n');
  assert(dashLf.includes('id="admin-step-up-code"') && dashLf.includes('autoComplete="one-time-code"') && dashLf.includes('inputMode="numeric"'), 'the account-action dialog has a one-time-code input');
  const runStart = dashLf.indexOf('const runAccountAction = async');
  const runBody = dashLf.slice(runStart, dashLf.indexOf('// Destruction state', runStart));
  const closeBody = dashLf.slice(dashLf.indexOf('const closeAccountAction'), runStart);
  const apiCalls = runBody.match(/ApiClient\.\w+\([^)]*\)/g) ?? [];
  assert(runStart > 0 && apiCalls.length === 4 && apiCalls.every((c) => c.includes('stepUpCode')), 'all four account actions pass stepUpCode', apiCalls);
  const finallyBody = runBody.slice(runBody.indexOf('finally {'));
  assert(closeBody.includes("setStepUpCode('')") && finallyBody.includes("setStepUpCode('')"), 'the code is cleared on close and in finally');
  assert(!/console\./.test(runBody) && !/localStorage/.test(runBody), 'runAccountAction neither logs nor stores anything');
  // #416
  assert(runBody.includes('await suspendTenant(') && apiCalls.length === 4, 'TSU3 suspending uses the same step-up dialog and adds no fifth ApiClient call', apiCalls);
  assert(!dashLf.includes('User access is frozen') && !dashLf.includes('Full operational access restored') && dashLf.includes('This enclave exists only in this browser, so there is no server access to suspend.'), 'TSU4 the console claims no freeze it cannot enforce');
  // #424: the organizations of the whole server, held by the console alone
  const listAt = dashLf.indexOf('const [platformList');
  const listBody = dashLf.slice(listAt, dashLf.indexOf('[isSuperAdmin, tenantSyncSettled, platformVersion]', listAt));
  const callAt = listBody.indexOf('ApiClient.listPlatformTenants()');
  assert(listAt > 0 && callAt > 0 && ['if (!isSuperAdmin)', 'if (!tenantSyncSettled) return;'].every((s) => listBody.indexOf(s) >= 0 && listBody.indexOf(s) < callAt), 'PT13 the list is asked for only by an administrator, after the tenant sync');
  const src424 = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
  assert(
    !/localStorage|sessionStorage|indexedDB/.test(listBody + src424('src/data/platformTenantsView.ts') + src424('src/components/admin/OtherEnclaveRows.tsx'))
      && ['src/context/TenantContext.tsx', 'src/components/layout/TenantSwitcher.tsx'].every((f) => !/listPlatformTenants|PlatformTenant/.test(src424(f))),
    'PT14 the list is not stored in the browser and never reaches the tenant context or the switcher',
  );
  assert(['PLATFORM_LIST_TEXT.loadError', 'Try again', 'aria-busy={platformListLoading}', 'registryHeadingRef.current?.focus()'].every((s) => dashLf.includes(s)), 'PT15 the console says when the list failed, offers a retry and keeps focus');

  console.log('\n--- S163: idle lock and role change ---');
  assert(mfaErrorMessage(401, { reason: 'mfa_required' }) === MFA_REQUIRED_MESSAGE, 'S163-M1 mfa_required has its plain text');
  assert(mfaErrorMessage(401, { reason: 'session_idle' }) === SESSION_IDLE_MESSAGE, 'S163-M2 session_idle has its plain text');
  const lockStore = new Map<string, string>([['pbc_session_ref_v3', 'sess']]);
  const realStorage = (globalThis as { localStorage?: unknown }).localStorage;
  Object.defineProperty(globalThis, 'localStorage', {
    value: { getItem: (k: string) => (lockStore.has(k) ? (lockStore.get(k) as string) : null), setItem: (k: string, v: string) => void lockStore.set(k, v), removeItem: (k: string) => void lockStore.delete(k) },
    configurable: true,
    writable: true,
  });
  try {
    resetTabSession();
    pinTabSession('sess', 'lu_1');
    writeLock(globalThis.localStorage, 'sess', Date.now());
    stub(200, { enrolled: false });
    let lockErr: unknown;
    try { await ApiClient.getMfaStatus(); } catch (e) { lockErr = e; }
    assert(calls.length === 0 && lockErr instanceof ApiError && lockErr.status === 401 && lockErr.reason === 'session_locked' && lockErr.message === SESSION_IDLE_MESSAGE, 'S163-M3 while locked a request with the session marker is refused without a fetch', { calls: calls.length });
    stub(200, { sessionIdleSeconds: 900 });
    const cfg = await ApiClient.getAuthConfig();
    assert(cfg.sessionIdleSeconds === 900 && calls.length === 1 && headerOf(calls[0], 'X-PBC-Session') === undefined && calls[0].url.endsWith('/auth/config'), 'S163-M4 getAuthConfig is anonymous and works while locked');
    stub(204, null);
    await ApiClient.signOut();
    assert(calls.length === 1 && calls[0].url.endsWith('/auth/logout'), 'S163-M5 signOut (no marker) still goes out while locked');
    clearLock(globalThis.localStorage);
    stub(200, { enrolled: false });
    await ApiClient.getMfaStatus();
    assert(calls.length === 1, 'S163-M6 after the lock is cleared requests go out again');
    assert(getLastRequestAt() > 0, 'S163-M7 apiFetch records when it last sent a request');
    stub(200, { events: [{ id: 12, at: 'x', actorKind: 'admin', actorUserId: 'a', targetUserId: 't', action: 'account_disabled', tenantId: null, details: { via: 'session' } }, { nope: true }], nextBefore: 12 });
    const page = await ApiClient.listAccountEvents(50, '99');
    assert(calls[0].url.endsWith('/platform/account-events?limit=50&before=99') && page.events.length === 1 && page.events[0].id === '12' && page.nextBefore === '12', 'S163-M8 listAccountEvents sends limit and before, reads ids as strings and drops malformed rows', { url: calls[0].url, page });
    stub(200, { events: [] });
    const empty = await ApiClient.listAccountEvents();
    assert(calls[0].url.endsWith('/platform/account-events') && empty.nextBefore === null, 'S163-M9 listAccountEvents without arguments has no query and no next page');
    stub(200, { events: [] });
    await ApiClient.listAccountEvents(50, '99', { target: 'u_1', action: 'account_disabled' });
    assert(calls[0].url.endsWith('?limit=50&before=99&target=u_1&action=account_disabled'), 'S194-C1 listAccountEvents sends the account and event filters after limit and before', { url: calls[0].url });
    stub(200, { events: [] });
    await ApiClient.listAccountEvents(50, undefined, { target: '', action: null });
    assert(calls[0].url.endsWith('?limit=50'), 'S194-C2 empty filter values send no query', { url: calls[0].url });
    stub(200, { events: [] });
    await ApiClient.listAccountEvents(50, undefined, { action: 'mfa_reset' });
    assert(calls[0].url.endsWith('?limit=50&action=mfa_reset'), 'S194-C3 an event filter alone is sent alone', { url: calls[0].url });
    stub(200, { users: [{ id: 'lu_3', email: 'cy@enclave.mil', name: 'Cy', disabled: true, disabledReason: 'dormant', disabledAt: '2030-02-01T00:00:00.000Z', mfaEnrolled: false, mustChangePassword: false, lockedUntil: null, lastLoginAt: null, createdAt: '2030-01-01T00:00:00.000Z' }], dormantDays: 90 });
    const dormant = await ApiClient.listLocalUsersWithPolicy();
    assert(dormant.dormantDays === 90 && dormant.users[0].disabled && dormant.users[0].disabledReason === 'dormant' && dormant.users[0].disabledAt === '2030-02-01T00:00:00.000Z', 'M257-1 listLocalUsersWithPolicy maps the reason, the date and the period', dormant);
    stub(200, { users: [{ id: 'lu_4', email: 'di@enclave.mil', disabled: true, disabledReason: 'gone' }] });
    const odd = await ApiClient.listLocalUsersWithPolicy();
    assert(odd.dormantDays === null && odd.users[0].disabledReason === null && odd.users[0].disabledAt === null, 'M257-2 a bad reason and no period give null and null', odd);
    stub(200, { recoveryCodes: ['AAAAA-BBBBB'], enrolledAt: 'x', ...session, mfaEnrolled: true });
    const replaced = await ApiClient.confirmMfaEnrolment('123456');
    assert(replaced.session?.sessionRef === 'r' && replaced.session.mfaEnrolled === true, 'S163-M10 enrolment from a session returns the replacement session');
  } finally {
    globalThis.fetch = realFetch;
    resetTabSession();
    Object.defineProperty(globalThis, 'localStorage', { value: realStorage, configurable: true, writable: true });
  }

  console.log('\n--- S40 account events / S39 owner notice ---');
  {
    const readUi = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8').replace(/\r\n/g, '\n');
    const codes = ['password_changed', 'password_reset', 'mfa_enrolled', 'mfa_reset', 'recovery_codes_regenerated', 'account_disabled', 'account_enabled', 'role_changed', 'member_removed', 'signed_out', 'session_revoked', 'step_up_failed', 'system_use_acknowledged', 'system_use_notice_updated', 'vm_token_created', 'vm_token_revoked', 'membership_updated', 'announcement_posted', 'announcement_withdrawn', 'tenant_suspended', 'tenant_reactivated'];
    assert(codes.every((c) => accountEventLabel(c) !== c && !accountEventLabel(c).startsWith('Unrecognised')) && accountEventLabel('password_reset') === 'Password reset by an administrator' && accountEventLabel('x_y') === 'Unrecognised event (x_y)', 'S40-U1 every action code has a plain label; unknown codes are named as unrecognised');
    const ev = (over: Partial<AccountEvent>): AccountEvent => ({ id: '1', at: '2026-01-01T00:00:00Z', actorKind: 'admin', actorUserId: 'u_admin', targetUserId: 'u_t', action: 'account_disabled', tenantId: null, details: {}, ...over });
    const accounts = [{ id: 'u_admin', email: 'admin@x.test' }, { id: 'u_t', email: 't@x.test' }];
    const r2 = accountEventRows([ev({})], accounts, [])[0];
    assert(r2.actor === 'admin@x.test (administrator)' && r2.target === 't@x.test' && r2.tenant === 'None' && r2.details.length === 0, 'S40-U2 an administrator disabling an account', r2);
    assert(accountEventRows([ev({ targetUserId: 'abcdef0123456789' })], [], [])[0].target === 'abcdef01…' && accountEventRows([ev({ targetUserId: 'u_9' })], [], [])[0].target === 'u_9', 'S40-U3 long ids are shortened, short ones stay');
    assert(accountEventRows([ev({ actorKind: 'cli', actorUserId: null })], [], [])[0].actor === 'Command line' && accountEventRows([ev({ actorKind: 'system', actorUserId: null })], [], [])[0].actor === 'System', 'S40-U3 cli and system actors');
    assert(accountEventRows([ev({ actorKind: 'user', actorUserId: 'u_t' })], [], [])[0].actor === 'The account itself' && accountEventRows([ev({ actorKind: 'user', actorUserId: null })], [], [])[0].actor === 'Unknown', 'S40-U3 an account acting on itself, and an unknown user');
    const r4 = accountEventRows([ev({ action: 'role_changed', tenantId: 't1', details: { previousRole: 'ASSESSOR', newRole: 'TENANT_OWNER', via: 'member_update' } })], [], [{ id: 't1', name: 'Acme' }])[0];
    assert(JSON.stringify(r4.details) === JSON.stringify(['Previous role: Assessor', 'New role: Tenant Owner', 'Via: team settings']) && r4.tenant === 'Acme', 'S40-U4 role change details use role labels and the tenant name', r4);
    assert(accountEventRows([ev({ tenantId: 't9' })], [], [{ id: 't1', name: 'Acme' }])[0].tenant === 't9', 'S40-U4 a tenant that is not listed shows its id');
    // #429: an organization the administrator has not joined is named from the platform list
    const names429 = enclaveNames({ tenants: [{ id: 't1', name: 'Stale name', suspendedAt: null, memberCount: 1, isMember: true }, { id: 'o1', name: 'Other Org', suspendedAt: null, memberCount: 2, isMember: false }, { id: 'o2', name: '', suspendedAt: null, memberCount: 0, isMember: false }], truncated: false }, [{ id: 't1', name: 'Acme' } as never]);
    const tenantOf429 = (id: string) => accountEventRows([ev({ action: 'tenant_suspended', tenantId: id })], [], names429)[0].tenant;
    assert(tenantOf429('o1') === 'Other Org' && tenantOf429('t1') === 'Acme' && tenantOf429('o2') === 'o2' && tenantOf429('zz') === 'zz' && JSON.stringify(enclaveNames(null, [])) === '[]', 'EV429-1 a suspension names an organization the administrator has not joined; the console\'s own name wins; an unknown id stays an id', [tenantOf429('o1'), tenantOf429('t1'), tenantOf429('o2')]);
    assert(JSON.stringify(accountEventRows([ev({ details: { mustChangePassword: true } })], [], [])[0].details) === JSON.stringify(['Must change password: yes']), 'S40-U5 booleans read yes/no');
    assert(JSON.stringify(accountEventRows([ev({ details: { attempted: 'disable' } })], [], [])[0].details) === JSON.stringify(['Attempted: disable account']), 'S40-U5 attempted actions read in words');
    assert(JSON.stringify(accountEventRows([ev({ details: { foo: 'bar', nested: { a: 1 } } })], [], [])[0].details) === JSON.stringify(['foo: bar']), 'S40-U5 unknown string keys follow; nested values are not shown');
    assert(accountEventsErrorText(403) === 'Only a platform administrator can read account events.' && accountEventsErrorText(0) === 'Cannot reach the server, so the account events could not be loaded.' && accountEventsErrorText(500) === 'The account events could not be loaded. Try again.' && formatEventTime('not-a-date') === 'not-a-date' && ACCOUNT_EVENTS_PAGE_SIZE === 50, 'S40-U6 error texts, time fallback and page size');
    const rTok = accountEventRows([ev({ actorKind: 'user', actorUserId: 'u_t', targetUserId: 'u_t', action: 'vm_token_created', tenantId: 't1', details: { tokenId: 'vmt_0123456789abcdef' } })], accounts, [{ id: 't1', name: 'Acme' }])[0];
    assert(rTok.actor === 't@x.test' && rTok.target.startsWith('Service token vmt_0123') && rTok.tenant === 'Acme' && JSON.stringify(rTok.details) === JSON.stringify(['Service token: vmt_0123456789abcdef']), 'S40-U6 a service token event names the person, the token id and the tenant', rTok);
    const panelSrc = readUi('src/components/admin/AccountEventsPanel.tsx');
    const dashSrc = readUi('src/components/admin/SuperAdminDashboard.tsx');
    assert(['ApiClient.listAccountEvents(ACCOUNT_EVENTS_PAGE_SIZE, nextBefore, filter)', 'Load older', 'No account events have been recorded yet.', '<caption className="sr-only">', 'scope="col"'].every((s) => panelSrc.includes(s)) && !/dangerouslySetInnerHTML|console\.|errorMessage\(|\.message/.test(panelSrc) && dashSrc.includes('<AccountEventsPanel localUsers={localUsers} tenants={eventTenants} refreshKey={usersVersion} filter={eventFilter} onFilterChange={setEventFilter} headingRef={eventsHeadingRef} />'), 'S40-U7 the panel pages, has a captioned table, shows no raw message; the console mounts it');
    // #194: the account / event filter
    assert(ACCOUNT_EVENT_FILTER_ACTIONS.join() === Object.keys(ACCOUNT_EVENT_LABELS).join() && ACCOUNT_EVENT_FILTER_ACTIONS[0] === 'password_changed' && ACCOUNT_EVENT_FILTER_ACTIONS.includes('vm_token_revoked'), 'S194-U1 the event filter offers every labelled action in label order');
    assert(!accountEventFilterActive({}) && !accountEventFilterActive({ target: '' }) && !accountEventFilterActive({ target: null, action: null }) && accountEventFilterActive({ target: 'u' }) && accountEventFilterActive({ action: 'x' }), 'S194-U2 an empty or blank filter is not active');
    const fo = accountFilterOptions([{ id: 'b', email: 'b@x' }, { id: 'a', email: 'a@x' }], null);
    assert(JSON.stringify(fo.map((o) => o.label)) === JSON.stringify(['All accounts', 'a@x', 'b@x']) && JSON.stringify(fo.map((o) => o.value)) === JSON.stringify(['', 'a', 'b']), 'S194-U3 accounts are listed by email after All accounts', fo);
    const foGone = accountFilterOptions([{ id: 'b', email: 'b@x' }, { id: 'a', email: 'a@x' }], 'gone0123456789');
    assert(foGone[1].value === 'gone0123456789' && foGone[1].label === 'Account no longer listed (gone0123…)' && foGone.length === 4, 'S194-U3 a target that is not listed stays selectable by short id', foGone);
    assert(JSON.stringify(accountFilterOptions(null, 'u_1')) === JSON.stringify([{ value: '', label: 'All accounts' }, { value: 'u_1', label: 'Selected account (u_1)' }]), 'S194-U3 while the list is not loaded the target is called the selected account');
    assert(accountFilterOptions([{ id: 'a', email: 'a@x' }], 'a').length === 2, 'S194-U3 a listed target adds no extra option');
    const ao = actionFilterOptions(null);
    assert(ao.length === 1 + ACCOUNT_EVENT_FILTER_ACTIONS.length && ao[0].value === '' && ao[0].label === 'All events', 'S194-U4 All events comes first, then every action');
    const aoX = actionFilterOptions('x_y');
    assert(aoX[aoX.length - 1].value === 'x_y' && aoX[aoX.length - 1].label === 'Unrecognised event (x_y)', 'S194-U4 an unknown action stays selectable');
    assert(accountEventFilterSummary({}, []) === '' && accountEventFilterSummary({ target: 'a' }, [{ id: 'a', email: 'a@x' }]) === 'Showing all events for a@x.' && accountEventFilterSummary({ action: 'account_disabled' }, []) === 'Showing "Account disabled" events for every account.' && accountEventFilterSummary({ target: 'a', action: 'account_disabled' }, [{ id: 'a', email: 'a@x' }]) === 'Showing "Account disabled" events for a@x.', 'S194-U5 the filter summary names the account and the event');
    assert(accountEventsLoadedText(0, false) === 'No matching account events.' && accountEventsLoadedText(1, false) === '1 matching event loaded.' && accountEventsLoadedText(3, true) === '3 matching events loaded. Older ones can be loaded with Load older.', 'S194-U6 the loaded-count announcement');
    assert(accountEventsErrorText(400, true) === ACCOUNT_EVENTS_FILTER_REJECTED && accountEventsErrorText(400) === 'The account events could not be loaded. Try again.' && accountEventsErrorText(403, true) === 'Only a platform administrator can read account events.', 'S194-U7 a refused filter has its own text; other statuses are unchanged');
    assert(['<legend className="sr-only">Filter account events</legend>', 'htmlFor={`${titleId}-target`}', 'htmlFor={`${titleId}-action`}', 'Clear filter', 'ACCOUNT_EVENTS_FILTERED_EMPTY', 'ApiClient.listAccountEvents(ACCOUNT_EVENTS_PAGE_SIZE, undefined, current)', 'tabIndex={-1}', 'gen !== generation.current'].every((s) => panelSrc.includes(s)), 'S194-S1 the panel has a labelled filter, a clear button, a focusable heading and drops stale pages');
    assert(['useState<AccountEventFilter>({})', 'setEventFilter({ target: userId, action: null })', '>History</button>', 'h.focus({ preventScroll: true })'].every((s) => dashSrc.includes(s)), 'S194-S2 the console has a History button that sets the filter and moves focus');
    // #257: dormant accounts in the event trail and the console
    assert(JSON.stringify(accountEventDetails({ reason: 'dormant', via: 'sweep' })) === JSON.stringify(['Reason: account unused for too long', 'Via: automatic inactivity check']), 'M257-4 the inactivity check reads in words');
    assert(JSON.stringify(accountEventDetails({ attempted: 'restore' })) === JSON.stringify(['Attempted: restore an account blocked for inactivity']), 'M257-4 a refused restore reads in words');
    // #426: every action the server names in a refused step-up has words
    assert(JSON.stringify([accountEventDetails({ attempted: 'reset_password' }), accountEventDetails({ attempted: 'reset_mfa' })]) === JSON.stringify([['Attempted: reset password'], ['Attempted: reset two-step verification']]), 'SU426-1 the two resets read in words');
    const stepUpValues = [...new Set(fs.readdirSync(path.join(process.cwd(), 'server', 'routes')).filter((f) => f.endsWith('.ts')).flatMap((f) => [...fs.readFileSync(path.join(process.cwd(), 'server', 'routes', f), 'utf8').matchAll(/requireAdminStepUp\(req, res, '([^']+)'\)/g)].map((m) => m[1])))].sort();
    const unlabelled = stepUpValues.filter((v) => accountEventDetails({ attempted: v })[0] === `Attempted: ${v}`);
    assert(stepUpValues.length >= 8 && unlabelled.length === 0, 'SU426-2 every step-up action in server/routes has a label', unlabelled.length ? unlabelled : stepUpValues.length);
    assert(['listLocalUsersWithPolicy()', 'dormancyPolicyText(dormantDays)', 'formatLastSignIn('].every((s) => dashSrc.includes(s)), 'M257-5 the console loads the period and shows the policy and the last sign-in');
    assert(showOwnerMfaNotice('privileged', false) && showOwnerMfaNotice('all', false) && !showOwnerMfaNotice('privileged', true) && !showOwnerMfaNotice('off', false) && !showOwnerMfaNotice(null, false), 'S39-U1 the owner notice shows only for a person without two-step verification under privileged or all');
    assert(readUi('src/components/onboarding/OnboardingModal.tsx').includes('<OwnerMfaNotice') && readUi('src/components/layout/TenantSwitcher.tsx').includes('<OwnerMfaNotice') && readUi('src/components/auth/OwnerMfaNotice.tsx').includes('ApiClient.getMfaStatus()') && readUi('src/pages/AcceptInvitePage.tsx').includes('ROLE_TEXT.acceptTwoStep') && readUi('src/pages/AcceptInvitePage.tsx').includes('canRoleWrite(invitation.role)') && readUi('src/data/roleView.ts').includes('two-step verification for Owners and Admins'), 'S39-U1 the notice is wired into onboarding, the tenant switcher and the invitation page');
  }

  console.log('\n--- #256 system use notice (client) ---');
  {
    const readUi = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8').replace(/\r\n/g, '\n');
    const notice = (enabled: boolean, version: number): NoticeLoad => ({ kind: 'loaded', notice: { enabled, text: 'T', version } });
    assert(noticeGateView({ kind: 'loading' }, null) === 'loading' && noticeGateView({ kind: 'failed' }, 1) === 'failed', 'N1 loading and failed are their own views, whatever was acknowledged');
    assert(noticeGateView(notice(false, 0), null) === 'form' && noticeGateView(notice(true, 1), null) === 'notice' && noticeGateView(notice(true, 1), 1) === 'form' && noticeGateView(notice(true, 2), 1) === 'notice' && noticeGateView(notice(true, 0), 0) === 'form', 'N1 a disabled notice shows the form; an enabled one needs the current version acknowledged (a stale one shows it again)');
    assert(parseSystemUseNotice({}) === null && parseSystemUseNotice(null) === null && parseSystemUseNotice({ enabled: true, text: 'x', version: '1' }) === null && parseSystemUseNotice({ enabled: true, text: 'x', version: -1 }) === null && parseSystemUseNotice({ enabled: true, text: 'x', version: 1.5 }) === null, 'N2 a malformed body (missing fields, a string or negative or fractional version) is null');
    assert(parseSystemUseNotice({ enabled: true, text: '  ', version: 3 })?.text === DEFAULT_SYSTEM_USE_NOTICE && parseSystemUseNotice({ enabled: false, text: '', version: 0 })?.text === '', 'N2 an enabled notice with blank text shows the default text');
    assert(JSON.stringify(parseSystemUseNotice({ enabled: true, text: 'Hello', version: 2 })) === JSON.stringify({ enabled: true, text: 'Hello', version: 2 }), 'N2 a well-formed body round-trips');
    assert(DEFAULT_SYSTEM_USE_NOTICE.includes('Controlled Unclassified Information (CUI)') && !DEFAULT_SYSTEM_USE_NOTICE.includes('USG') && DEFAULT_SYSTEM_USE_NOTICE.length < SYSTEM_USE_NOTICE_MAX && SYSTEM_USE_NOTICE_MAX === 4000, 'N2 the default text is the contractor wording and fits the limit');
    assert(validateNoticeDraft(true, '') !== null && validateNoticeDraft(false, '   ') !== null && validateNoticeDraft(true, 'x'.repeat(SYSTEM_USE_NOTICE_MAX + 1)) === `The notice can be at most ${SYSTEM_USE_NOTICE_MAX} characters.` && validateNoticeDraft(true, 'ok') === null && validateNoticeDraft(false, 'ok') === null && validateNoticeDraft(true, 'a\u0001b') !== null && validateNoticeDraft(true, 'a\r\nb\tc') === null && validateNoticeDraft(true, 'x'.repeat(11), 10) !== null, 'N3 the editor needs text (on or off), at most the limit, without control characters');

    let nerr: unknown;
    stub(200, { enabled: true, text: 'T', version: 4 });
    const pub = await ApiClient.getSystemUseNotice();
    assert(pub.version === 4 && pub.enabled && calls[0].url.endsWith('/api/v1/auth/system-use-notice') && (calls[0].init.method ?? 'GET') === 'GET' && headerOf(calls[0], 'X-PBC-Session') === undefined, 'N4 getSystemUseNotice is an anonymous GET of /auth/system-use-notice');
    stub(200, { enabled: 'yes' });
    try { await ApiClient.getSystemUseNotice(); } catch (e) { nerr = e; }
    assert(nerr instanceof ApiError && nerr.status === 502, 'N4 an answer that is not a notice is a 502 ApiError');
    stub(200, { enabled: true, text: 'T', version: 5, updatedAt: null, updatedByUserId: null, defaultText: 'D', maxLength: 4000 });
    const saved = await ApiClient.updatePlatformSystemUseNotice({ enabled: true, text: 'T', code: '123456' });
    assert(calls[0].init.method === 'PUT' && calls[0].url.endsWith('/api/v1/platform/system-use-notice') && JSON.parse(String(calls[0].init.body)).code === '123456' && saved.maxLength === 4000 && saved.defaultText === 'D' && headerOf(calls[0], 'X-PBC-Session') === 'sess', 'N4 the administrator PUT carries the step-up code and the session marker');

    const loginBody = async (): Promise<Record<string, unknown>> => {
      stub(401, { error: 'x' });
      try { await ApiClient.localLogin('a@b.test', 'pw'); } catch { /* the body is what is checked */ }
      return JSON.parse(String(calls[0].init.body));
    };
    resetSystemUseNoticeAck();
    assert(!('systemUseAck' in (await loginBody())), 'N5 without an acknowledgement the sign-in body has no systemUseAck key');
    acknowledgeSystemUseNotice(3);
    assert((await loginBody()).systemUseAck === 3 && acknowledgedSystemUseNotice() === 3, 'N5 after acknowledging version 3 the sign-in body carries systemUseAck 3 (also the unlock sign-in, which calls the same method)');
    stub(401, { error: 'x' });
    try { await ApiClient.localLogin('a@b.test', 'pw', 7); } catch { /* checked below */ }
    assert(JSON.parse(String(calls[0].init.body)).systemUseAck === 7, 'N5 an explicit acknowledgement wins');
    stub(409, { error: 'x', reason: 'system_use_notice_changed' });
    nerr = undefined;
    try { await ApiClient.registerWithInvite({ token: 'inv_x', password: 'pw' }); } catch (e) { nerr = e; }
    assert(JSON.parse(String(calls[0].init.body)).systemUseAck === 3 && (nerr as { reason?: string }).reason === 'system_use_notice_changed', 'N5 registerWithInvite sends the acknowledged version and keeps the server reason');
    resetSystemUseNoticeAck();
    assert(acknowledgedSystemUseNotice() === null && !('systemUseAck' in (await loginBody())), 'N5 resetting forgets the acknowledgement');
    assert(JSON.stringify(accountEventDetails({ noticeVersion: '3', noticeEnabled: true })) === JSON.stringify(['Notice version: 3', 'Notice shown: yes']), 'N5 notice event details read as words');

    const gateSrc = readUi('src/components/auth/SystemUseNoticeGate.tsx');
    const ackSrc = readUi('src/services/systemUseNoticeAck.ts');
    const sectionSrc = readUi('src/components/admin/SystemUseNoticeSection.tsx');
    assert(!/dangerouslySetInnerHTML|console\./.test(gateSrc) && ['whitespace-pre-wrap', 'role="status"', '<ErrorNotice', 'max-h-[50vh]', 'resetSystemUseNoticeAck()'].every((s) => gateSrc.includes(s)), 'N6 the gate renders plain text, logs nothing, announces loading, fails closed with an error and resets the acknowledgement on mount');
    assert(!/localStorage|sessionStorage|console\./.test(ackSrc), 'N6 the acknowledgement is kept in memory only');
    assert(readUi('src/components/auth/LoginPage.tsx').includes('<SystemUseNoticeGate>') && readUi('src/components/auth/AuthModal.tsx').includes('<SystemUseNoticeGate>') && readUi('src/pages/AcceptInvitePage.tsx').includes('<SystemUseNoticeGate>'), 'N6 the sign-in page, the sign-in modal and the invitation page wrap their password form in the gate');
    assert(['htmlFor={textId}', 'Reset to default', '<fieldset disabled={busy}', 'Code from your authenticator app'].every((s) => sectionSrc.includes(s)) && !/dangerouslySetInnerHTML|console\./.test(sectionSrc) && readUi('src/components/admin/SuperAdminDashboard.tsx').includes('<SystemUseNoticeSection />'), 'N6 the editor labels its fields, asks for the step-up code, renders plain text; the console mounts it');
    const authSrc = readUi('src/context/AuthContext.tsx');
    const unlockBody = authSrc.slice(authSrc.indexOf('const unlockWithPassword'), authSrc.indexOf('const stayActive'));
    assert(unlockBody.includes('system_use_notice_changed') && unlockBody.includes('Sign out and sign in again to read the updated notice') && authSrc.slice(authSrc.indexOf('const logout = useCallback'), authSrc.indexOf('const openAuthModal')).includes('resetSystemUseNoticeAck()'), 'N6 the lock screen unlock explains a changed notice, and sign-out forgets the acknowledgement');
  }

  console.log('\n================================================================');
  console.log(`📊 TEST RESULTS: ${passed} / ${total} TESTS PASSED (${Math.round((passed / total) * 100)}%)`);
  console.log('================================================================\n');
  process.exit(passed === total ? 0 : 1);
})();
