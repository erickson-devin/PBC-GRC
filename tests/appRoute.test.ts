import { routeFromUrl, resolveRoot, initialTabFromUrl, routeAfterSessionEnd, safeRedirectTarget, redirectFromLocation, loginHref } from '../src/utils/appRoute';
import fs from 'fs';
import path from 'path';

/**
 * The application has no public site. Only /login, /invite (/accept-invite), the app and /admin are routes; "/" and every
 * unknown path (including the old marketing paths) resolve to the login page, or the app when there is a session.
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
const route = (pathname: string, hash = '', search = '') => routeFromUrl({ pathname, hash, search });

console.log('--- Known routes ---');
assert(route('/login') === 'login' && route('/', '#login') === 'login' && route('/', '#login?redirectUrl=%2Fapp') === 'login' && route('/', '', '?view=login') === 'login', 'login: /login, #login (with a redirect), ?view=login');
assert(route('/invite') === 'accept-invite' && route('/accept-invite', '', '?token=inv_x') === 'accept-invite' && route('/', '#accept-invite?token=inv_x') === 'accept-invite' && route('/', '#invite') === 'accept-invite', 'invitation: /invite and /accept-invite (existing links keep working), also by hash');
assert(route('/app') === 'app' && route('/dashboard') === 'app' && route('/', '#app') === 'app', 'app: /app, /dashboard, #app');
assert(route('/admin') === 'admin' && route('/', '#admin') === 'admin', 'administration: /admin, #admin');
assert(route('/setup') === 'setup' && route('/', '#setup') === 'setup' && route('/', '', '?view=setup') === 'setup', 'setup: /setup, #setup (the page itself only renders while the server says setup is required)');
assert(route('/LOGIN') === 'login' && route('/Invite') === 'accept-invite', 'matching is case-insensitive');

console.log('\n--- "/" and unknown paths never show a page of their own ---');
assert(route('/') === 'root' && route('') === 'root', '"/" is resolved (root)');
for (const p of ['/pricing', '/about', '/contact', '/request-license', '/landing', '/demo', '/sandbox', '/features', '/does-not-exist', '/login/extra', '/app/x']) {
  assert(route(p) === 'root', `${p} is not a route: it is resolved like "/"`, route(p));
}
assert(route('/', '#demo') === 'root' && route('/', '#sandbox') === 'root' && route('/', '', '?mode=sandbox') === 'root' && route('/', '', '?view=demo') === 'root', 'the demo sandbox has no route any more (path, hash or query)');
assert(route('/privacy') === 'root' && route('/terms') === 'root', 'the legal paths are not pages either (the app opens its legal dialog for them, then resolves)');

console.log('\n--- The programs page ---');
assert(route('/', '#programs') === 'app' && route('/programs') === 'app' && route('/', '#PROGRAMS') === 'app', 'R1 #programs and /programs resolve to the app');
assert(initialTabFromUrl({ pathname: '/', hash: '#programs', search: '' }) === 'programs' && initialTabFromUrl({ pathname: '/programs', hash: '', search: '' }) === 'programs', 'R2 initialTabFromUrl returns "programs" for #programs and /programs');
assert(initialTabFromUrl({ pathname: '/', hash: '#app', search: '' }) === null && initialTabFromUrl({ pathname: '/app', hash: '', search: '' }) === null && route('/programs/x') === 'root', 'R2b other URLs name no tab, and /programs/x is not a route');
const programsPage = fs.readFileSync(path.join(process.cwd(), 'src/components/programs/ProgramsPage.tsx'), 'utf8');
assert(/import \{[^}]*DialogOverlay[^}]*\} from '..\/common\/DialogOverlay'/.test(programsPage) && /import \{ ProgramFormModal \} from '.\/ProgramFormModal'/.test(programsPage), 'ProgramsPage imports DialogOverlay and ProgramFormModal');

console.log('\n--- Resolving "/" ---');
assert(resolveRoot(false) === 'login', 'without a session: the login page');
assert(resolveRoot(true) === 'app', 'with a session: the app');

console.log('\n--- Nothing of the public site is left in the repository ---');
const root = path.join(process.cwd());
const gone = [
  'src/components/landing',
  'src/components/auth/LicenseRequestModal.tsx',
  'src/data/marketingPlans.ts',
  'public/privacy.html',
  'public/terms.html',
];
for (const g of gone) assert(!fs.existsSync(path.join(root, g)), `${g} is deleted`);
const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const source = [...walk(path.join(root, 'src')), ...walk(path.join(root, 'server'))].filter((f) => /\.(ts|tsx)$/.test(f));
const offenders = (re: RegExp) => source.filter((f) => re.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(root, f));
assert(offenders(/components\/landing|marketingPlans|LicenseRequestModal|PricingSection|LandingPage|SampleSspModal/).length === 0, 'no source file imports a removed marketing module', offenders(/components\/landing|marketingPlans|LicenseRequestModal|PricingSection|LandingPage|SampleSspModal/));
assert(offenders(/submitLicenseRequest|openLicenseModal|licenseRequests/).length === 0, 'the lead-capture state and its callers are gone', offenders(/submitLicenseRequest|openLicenseModal|licenseRequests/));
const sandboxRe = /isSandboxMode|SEED_TENANTS|PRESET_USERS|SEED_INVITATIONS|SEED_TEAM_MEMBERS|local-demo|generateDefaultEnclaveAssets|getInvitationByToken|\.isDemo\b/;
assert(offenders(sandboxRe).length === 0, 'no source file refers to the removed demo sandbox (mode flag, demo tenants/users/seeds, local demo backends)', offenders(sandboxRe));
const nginx = fs.readFileSync(path.join(root, 'nginx.conf'), 'utf8').replace(/\r\n/g, '\n');
const nginxCode = nginx.replace(/^\s*#.*$/gm, '');
assert(/location \^~ \/api\//.test(nginx) && /server 127\.0\.0\.1:3000;/.test(nginx) && !/privacy|terms/i.test(nginx.replace(/#[^\n]*/g, '')), 'nginx.conf is a TLS proxy to the app on 127.0.0.1:3000 with an /api/ location, with no routes of the public site');
assert(/^\s*ssl_protocols TLSv1\.3;/m.test(nginx) && !/TLSv1\.2|TLSv1\.1/.test(nginxCode), 'nginx.conf allows TLS 1.3 only (TLS 1.2 appears only in a comment)');
assert(/X-Forwarded-Proto https;/.test(nginx), 'nginx.conf sets X-Forwarded-Proto https');
assert(/client_max_body_size 100m;/.test(nginx) && /proxy_read_timeout 300s;/.test(nginx), 'nginx.conf allows 100 MB uploads and waits 300 s for the AI helper on /api/');
assert(/proxy_max_temp_file_size 0;/.test(nginx), 'nginx.conf never spools responses to disk');
const logFormat = /log_format[^;]*;/.exec(nginxCode);
assert(!!logFormat && !/\$request\b|\$args|\$query_string|\$http_referer/.test(logFormat[0]), 'the nginx log_format carries no query string and no Referer (invitation tokens travel in the URL)');
assert(!/location[^{]*\{[^}]*add_header/.test(nginxCode), 'no add_header inside a location block (it would drop the server-level HSTS header there)');
const tenantCtx = fs.readFileSync(path.join(root, 'src/context/TenantContext.tsx'), 'utf8').replace(/\r\n/g, '\n');
assert(tenantCtx.includes('isOwnerLevel(currentRole)') && tenantCtx.includes('canDeletePrograms') && tenantCtx.includes('canManageTenant = useMemo(() => canRoleWrite(currentRole)'), 'TenantContext derives canManageTenant from canRoleWrite (an Admin gets the team screen) and exposes isOwnerLevel and canDeletePrograms');
const financeLog = fs.readFileSync(path.join(root, 'src/components/admin/FinanceProvisioningLog.tsx'), 'utf8').replace(/\r\n/g, '\n');
const badLinks = offenders(/(?<!#accept-)invite\?token=/);
assert(badLinks.length === 0, 'every invitation link uses the #accept-invite?token= fragment route, never a path', badLinks);
const linkBuilders = offenders(/#accept-invite\?token=\$\{/);
assert(linkBuilders.length === 1 && linkBuilders[0] === path.join('src', 'context', 'TenantContext.tsx'), 'only buildInviteUrl (TenantContext.tsx) writes the link', linkBuilders);
const setupSrc = fs.readFileSync(path.join(root, 'src/pages/SetupPage.tsx'), 'utf8');
assert(setupSrc.includes('buildInviteUrl(') && financeLog.includes('buildInviteUrl('), 'the setup wizard and the provisioning log use buildInviteUrl (#472)');
const acceptSrc = fs.readFileSync(path.join(root, 'src/pages/AcceptInvitePage.tsx'), 'utf8');
assert(acceptSrc.includes("urlParams.get('token')") && acceptSrc.includes("hashParams.get('token')"), 'the accept page reads the token from the query and from the fragment');
const serverIndex = fs.readFileSync(path.join(root, 'server/index.ts'), 'utf8');
assert(!/privacy|terms/i.test(serverIndex), 'the Express server has no static routes for public pages');

console.log('\n--- Dialogs: portalled to <body>, capped to the viewport; menu and label fixes ---');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
const dialogOverlay = read('src/components/common/DialogOverlay.tsx');
assert(/import \{ createPortal \} from 'react-dom'/.test(dialogOverlay) && /createPortal\([\s\S]*document\.body\s*\)/.test(dialogOverlay), 'DialogOverlay renders through a portal into document.body (a backdrop-blur ancestor such as the header would otherwise become the containing block of `fixed inset-0`)');
assert(/no-print/.test(dialogOverlay), 'the portalled overlay is still hidden when printing (no-print)');
const componentFiles = walk(path.join(root, 'src/components')).filter((f) => /\.tsx$/.test(f)).filter((f) => !/common[\\/]DialogOverlay\.tsx$|reports[\\/]ArtifactExportModal\.tsx$/.test(f));
const uncapped: string[] = [];
for (const f of componentFiles) {
  const text = fs.readFileSync(f, 'utf8');
  for (const m of text.matchAll(/<DialogOverlay\s/g)) {
    if (!/max-h-\[|my-auto/.test(text.slice(m.index, m.index + 900))) uncapped.push(`${path.relative(root, f)}:${text.slice(0, m.index).split('\n').length}`);
  }
}
assert(uncapped.length === 0, 'heuristic: every <DialogOverlay> call site has a max-h-[..] cap or a my-auto panel within 900 characters (so a short viewport scrolls instead of clipping)', uncapped);
assert(!/guidance\.standardRef/.test(read('src/components/layout/Sidebar.tsx')), 'Sidebar: the audit-trail item carries no standard badge that squeezes its label');
const profileMenu = read('src/components/auth/UserProfileDropdown.tsx');
assert(profileMenu.includes('Programs') && !profileMenu.includes('Switch Organization'), 'UserProfileDropdown: a "Programs" menu item replaces "Switch Organization"');
assert(profileMenu.includes('ROLE_LABELS[currentRole]') && profileMenu.includes('<RoleBadge role={currentRole}') && /MSP_ADMIN:\s*\{ Icon/.test(read('src/components/common/RoleBadge.tsx')), 'UserProfileDropdown: the role line uses ROLE_LABELS and the badge comes from RoleBadge, which styles MSP_ADMIN');
const accountModal = read('src/components/auth/AccountSettingsModal.tsx');
assert(!/>\s*Verified\s*</.test(accountModal) && accountModal.includes('ROLE_LABELS[currentRole]'), 'AccountSettingsModal: no hard-coded "Verified" badge; the role shows its label');
assert(!read('src/components/layout/TenantSwitcher.tsx').includes('/17 Met'), 'TenantSwitcher: the met count is not hard-coded to 17');
const frameworkSwitcher = read('src/components/layout/FrameworkSwitcher.tsx');
assert(!frameworkSwitcher.includes('toggleNonNetworkedOverlay') && frameworkSwitcher.split("toggleOverlayFilter('nonNetworkedOnly', seen)").length - 1 === 1, 'FrameworkSwitcher: one control for the Stand-Alone / Air-Gapped overlay (the scope-menu row), no header duplicate');

// #35: a session that ends on /admin shows the sign-in screen (not /accept-invite: it works without a session and keeps its ?token=)
assert(routeAfterSessionEnd('admin') === 'login', 'routeAfterSessionEnd: /admin goes to the sign-in screen');
assert((['app', 'login', 'root', 'setup', 'accept-invite'] as const).every((r) => routeAfterSessionEnd(r) === null), 'routeAfterSessionEnd: every other route stays');
const appSrc = read('src/App.tsx').replace(/\r\n/g, '\n');
const sessionEndAt = appSrc.indexOf('routeAfterSessionEnd(currentRoute)');
const sessionEndReplaceAt = appSrc.indexOf("window.history.replaceState(null, '', '/#login')", sessionEndAt);
const earlyReturnAt = appSrc.indexOf('if (shouldHoldForVerification(sessionCheck)) return');
assert(sessionEndAt > 0 && sessionEndReplaceAt > sessionEndAt && earlyReturnAt > sessionEndReplaceAt, 'App: the session-end redirect is an effect declared before the early returns');
assert(!read('src/components/admin/SuperAdminDashboard.tsx').replace(/\r\n/g, '\n').includes('if (onNavigateToLogin) onNavigateToLogin();'), 'SuperAdminDashboard: sign-out no longer pushes a history entry itself');

// #140: sign-in honours a safe redirectUrl, and only a safe one
console.log('\n--- Sign-in redirect (#140) ---');
const safe = (v: unknown) => safeRedirectTarget(v);
assert(safe('/#app') === '/#app' && safe('/programs') === '/programs' && safe('#programs') === '/#programs' && safe('/#admin') === '/#admin' && safe('/admin') === '/admin', 'S140-1: app and admin addresses are accepted');
assert(['https://evil.example/#app', '//evil.example/#app', '/\\evil.example', '\\\\evil'].every((v) => safe(v) === null), 'S140-2: absolute, protocol-relative and backslash targets are refused');
assert(['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,x', '%2F%2Fevil.example'].every((v) => safe(v) === null), 'S140-3: schemes and encoded slashes are refused');
assert([' /#app', '/#app\n', '/#a\tpp'].every((v) => safe(v) === null), 'S140-4: whitespace and control characters are refused');
assert(['/#login', '/#setup', '/#accept-invite?token=x', '/pricing', '/'].every((v) => safe(v) === null), 'S140-5: any route other than app or admin is refused');
assert(['', null, undefined, 42, '/#app' + 'x'.repeat(600)].every((v) => safe(v) === null), 'S140-6: empty, non-string and over-long values are refused');
assert(
  redirectFromLocation({ hash: loginHref('/#programs').slice(1), search: '' }) === '/#programs'
    && redirectFromLocation({ hash: '#login?redirectUrl=https%3A%2F%2Fevil.example', search: '' }) === '/#app'
    && redirectFromLocation({ hash: '#login', search: '?redirectUrl=%2Fprograms' }) === '/programs'
    && redirectFromLocation({ hash: '#login', search: '' }) === '/#app',
  'S140-7: redirectFromLocation reads the hash query, then the search, and falls back to the app'
);
const loginSrc = read('src/components/auth/LoginPage.tsx');
const afterSignInAt = appSrc.indexOf('const navigateAfterSignIn = useCallback');
const afterSignIn = appSrc.slice(afterSignInAt, appSrc.indexOf('}, [setActiveTab]);', afterSignInAt));
const toLoginAt = appSrc.indexOf('const navigateToLogin = useCallback');
const toLogin = appSrc.slice(toLoginAt, appSrc.indexOf('}, []);', toLoginAt));
assert(
  appSrc.includes('onSuccessRedirect={navigateAfterSignIn}') && !appSrc.includes('onSuccessRedirect={navigateToApp}')
    && afterSignInAt > 0 && afterSignIn.includes('safeRedirectTarget(') && afterSignIn.includes('replaceState(')
    && toLogin.includes('loginHref(')
    && loginSrc.includes('redirectFromLocation(') && !loginSrc.includes('new URLSearchParams(window.location.search)')
    && !read('src/utils/appRoute.ts').includes('console.'),
  'S140-8: App and LoginPage use the validated redirect; appRoute logs nothing'
);

console.log('\n================================================================');
console.log(`📊 TEST RESULTS: ${passed} / ${total} TESTS PASSED (${Math.round((passed / total) * 100)}%)`);
console.log('================================================================\n');
process.exit(passed === total ? 0 : 1);
