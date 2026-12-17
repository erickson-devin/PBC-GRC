import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'fs';
import path from 'path';
import { isChunkLoadError, toChunkLoadError, LAZY_SCREEN_TEXT } from '../src/utils/chunkLoad';
import { DeferredMount, ScreenLoading } from '../src/components/common/LazyScreen';
import { ENTRY_CHUNK_BUDGET_KB, entryChunkBudget, entryChunksOverBudget } from '../scripts/entryChunkBudget';

/** Screens loaded on demand (#340): the chunk-load error, the loading and mount helpers, the App wiring and the entry-chunk build guard. No server. */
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
const app = read('src/App.tsx');

// LS1, LS2: the error a failed download turns into
const chunkErr = toChunkLoadError(new TypeError('Failed to fetch dynamically imported module: /assets/a.js'));
assert(isChunkLoadError(chunkErr) && chunkErr.message.includes('/assets/a.js'), 'LS1 a failed download becomes a chunk-load error that names the asset');
assert(!isChunkLoadError(new Error('boom')) && !isChunkLoadError('x') && !isChunkLoadError(null), 'LS2 other errors, strings and null are not chunk-load errors');

// LS3: the loading state is a live region and says nothing before the delay
const loadingHtml = renderToStaticMarkup(React.createElement(ScreenLoading, { variant: 'inline' }));
assert(loadingHtml.includes('role="status"') && loadingHtml.includes('aria-live="polite"') && !loadingHtml.includes(LAZY_SCREEN_TEXT.loading), 'LS3 the loading state is a polite live region with no text until the delay has passed');

// LS4: deferred mount
assert(renderToStaticMarkup(React.createElement(DeferredMount, { when: false }, React.createElement('span', null, 'x'))) === '', 'LS4 a deferred child is not mounted while closed');
assert(renderToStaticMarkup(React.createElement(DeferredMount, { when: true }, React.createElement('span', null, 'x'))) === '<span>x</span>', 'LS4 a deferred child is mounted once open');

// LS5: no logging, storage or raw HTML in the new files
const lazySrc = read('src/components/common/LazyScreen.tsx');
const chunkSrc = read('src/utils/chunkLoad.ts');
const FORBIDDEN = /console\.|localStorage|sessionStorage|dangerouslySetInnerHTML|alert\(/;
assert(!FORBIDDEN.test(lazySrc) && !FORBIDDEN.test(chunkSrc), 'LS5 the lazy-screen files log nothing, touch no browser storage and render no raw HTML');
assert(lazySrc.includes('window.location.reload()') && lazySrc.includes('role="alert"') && lazySrc.includes('role="alertdialog"') && lazySrc.includes('if (!isChunkLoadError('), 'LS5 the boundary offers Reload, uses alert roles and rethrows errors that are not chunk-load errors');

// LS6: the twenty-one screens
const LAZY = [
  'ControlsList', 'SSPBuilder', 'EvidenceVaultView', 'AssessmentGuidanceView', 'AuditTrailViewer', 'AssetInventoryManager', 'SoftwareInventoryPanel',
  'ToolsServicesPage', 'ConfigurationResultsView', 'EnclaveSettings', 'PolicyLibraryView', 'DocumentsPage', 'SspImportView', 'ProgramsPage',
  'ResponsibilitiesView', 'ReviewQueueView', 'ArtifactExportModal', 'TeamSettingsModal', 'StigAutomationModal', 'SuperAdminDashboard', 'AcceptInvitePage',
];
assert(LAZY.length === 21, 'LS6 twenty-one screens are loaded on demand');
const notLazy = LAZY.filter((n) => app.includes(`import { ${n} } from`) || !app.includes(`const ${n} = lazyScreen(() => import(`));
assert(notLazy.length === 0, 'LS6 each of them is declared with lazyScreen and has no static import', notLazy);

// LS7: what must stay in the first download
const EAGER = [
  "import { ComplianceOverview } from './components/dashboard/ComplianceOverview';",
  "import { LoginPage } from './components/auth/LoginPage';",
  "import { SetupPage } from './pages/SetupPage';",
  "import { InspectDocumentModal } from './components/matrix/InspectDocumentModal';",
  "import { IdleWarningBanner, SessionLockScreen } from './components/auth/SessionLockScreen';",
];
assert(EAGER.every((l) => app.includes(l)), 'LS7 the dashboard, sign-in, setup, control dialog and session lock stay in the first download', EAGER.filter((l) => !app.includes(l)));

// LS8: the preload effect sits before the early returns, and only for a signed-in app route
const preloadAt = app.indexOf('window.setTimeout(preloadScreens');
const holdAt = app.indexOf('if (shouldHoldForVerification(sessionCheck)) return');
assert(preloadAt > app.indexOf('const AppContent') && holdAt > preloadAt, 'LS8 the preload effect is declared before the early returns');
assert(app.slice(Math.max(0, preloadAt - 300), preloadAt).includes("currentRoute !== 'app'"), 'LS8 the preload runs only on the app route');

// LS9: the root dialogs mount on first open
assert(['isTeamModalOpen', 'isStigModalOpen', 'isExportModalOpen'].every((f) => app.includes(`<DeferredMount when={${f}}>`)), 'LS9 the team, STIG and export dialogs mount on first open');

// LS10, LS11: the budget check
const entry = (code: string, extra: { isEntry?: boolean } = { isEntry: true }) => ({ 'assets/index-a.js': { type: 'chunk', fileName: 'assets/index-a.js', code, ...extra } });
const overOne = entryChunksOverBudget(entry('x'.repeat(1_000_001)), 1000);
assert(overOne.length === 1 && overOne[0].fileName === 'assets/index-a.js', 'LS10 an entry chunk over the budget is reported');
assert(entryChunksOverBudget(entry('x'.repeat(1_000_000)), 1000).length === 0, 'LS10 an entry chunk exactly at the budget is not');
assert(entryChunksOverBudget({ ...entry('x'.repeat(5_000_000), { isEntry: false }), 'assets/a.css': { type: 'asset', fileName: 'assets/a.css' } }, 1000).length === 0, 'LS11 an on-demand chunk and an asset are never checked');

// LS12: the plugin fails the build
const hook = entryChunkBudget(1).generateBundle as unknown as (this: { error: (m: string) => never }, o: unknown, b: Record<string, unknown>) => void;
const ctx = { error: (m: string): never => { throw new Error(m); } };
let message = '';
try { hook.call(ctx, {}, entry('x'.repeat(2000))); } catch (e) { message = (e as Error).message; }
assert(message.includes('assets/index-a.js'), 'LS12 the plugin fails the build for an entry over the budget and names the file', message);
let threw = false;
try { hook.call(ctx, {}, entry('x'.repeat(900))); } catch { threw = true; }
assert(!threw, 'LS12 the plugin passes an entry under the budget');

// LS13: the build configuration
const vite = read('vite.config.ts');
assert(vite.includes('entryChunkBudget()') && vite.includes('chunkSizeWarningLimit: 1500') && !vite.includes("'/src/components/telemetry/'") && ENTRY_CHUNK_BUDGET_KB < 1500, 'LS13 the build uses the budget plugin, keeps the warning limit and no longer pins the telemetry screens into the engine chunk');

console.log(`\n📊 TEST RESULTS: ${passed} / ${total}`);
process.exit(passed === total ? 0 : 1);
