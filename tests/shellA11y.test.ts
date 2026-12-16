import fs from 'fs';
import path from 'path';
import { sidebarRegisterStatus } from '../src/data/sidebarRegisterView';
import type { ProgramSummary } from '../src/types/programSummary';

/** Shell accessibility (#356) and the sidebar's register counts, sticky column and Deliverables entry (#358). Source checks and a pure helper; no server, no browser. */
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
const profile = read('src/components/auth/UserProfileDropdown.tsx');
const sidebar = read('src/components/layout/Sidebar.tsx');
const header = read('src/components/layout/Header.tsx');
const hook = read('src/hooks/useProgramSummary.ts');
const app = read('src/App.tsx');
const view = read('src/data/sidebarRegisterView.ts');

// SA1 to SA4: the profile menu button
const triggerStart = profile.indexOf('{/* User Button */}');
const trigger = profile.slice(triggerStart, profile.indexOf('</button>', triggerStart));
assert(triggerStart >= 0 && ['type="button"', 'ref={triggerRef}', 'aria-expanded={isOpen}', 'aria-controls={isOpen ? menuId : undefined}'].every((s) => trigger.includes(s)), 'SA1 the profile button is a typed disclosure: aria-expanded and aria-controls');
assert(trigger.includes('focus-visible:ring-2 focus-visible:ring-cyan-500'), 'SA2 the profile button shows a focus ring');
assert(/<ChevronDown aria-hidden="true"/.test(trigger), 'SA3 the chevron is hidden from a screen reader');
assert(trigger.includes('<span className="sr-only lg:hidden">Account menu</span>') && trigger.includes('<div aria-hidden="true"'), 'SA4 the button has a name below the lg breakpoint and the avatar letter is hidden');

// SA5: Escape and focus return
assert(
  profile.includes('useEscapeKey(closeMenu, isOpen)')
    && /const closeMenu = \(\) => \{\s*setIsOpen\(false\);\s*triggerRef\.current\?\.focus\(\);\s*\}/.test(profile)
    && (profile.match(/setIsOpen\(false\)/g) ?? []).length === 2,
  'SA5 Escape closes the menu, focus returns to the button, and every item closes through closeMenu'
);

// SA6: every button says what it is
const buttons = (src: string) => (src.match(/<button\b/g) ?? []).length;
const typedButtons = (src: string) => (src.match(/<button\s+type="button"/g) ?? []).length;
assert(buttons(profile) > 0 && buttons(profile) === typedButtons(profile), 'SA6 every profile-menu button has type="button" first');
assert(buttons(sidebar) > 0 && buttons(sidebar) === typedButtons(sidebar), 'SA6 every sidebar button has type="button" first');

// SA7 to SA9: the sidebar landmark
assert((sidebar.match(/<nav\b/g) ?? []).length === 1 && sidebar.includes('<nav aria-label="Main"'), 'SA7 the sidebar is one labelled navigation landmark');
assert(sidebar.includes('role="group" aria-labelledby={headingId}') && sidebar.includes('<p id={headingId}'), 'SA8 each section is a group named by its heading');
assert(sidebar.includes("aria-current={isActive ? 'page' : undefined}"), 'SA9 the current entry says so');

// SR1 to SR8: the register status helper
const sum = (over: Partial<ProgramSummary> = {}): ProgramSummary => ({
  programId: 'p1',
  generatedAt: '2026-12-16T00:00:00Z',
  people: { ownerLevelMembers: 1, primaryContactSet: true },
  inventory: { supported: true, tools: [], handlesFci: null, categories: [] },
  documents: { supported: true, approvedCount: 0, overdueCount: 0, expected: { present: 0, total: 0 }, recommendedPresent: 0, recommendedTotal: 0 },
  reviews: { reviewed: 0, total: 0 },
  poam: { openCount: 0, datedCount: 0, undatedCount: 0, latestDate: null, latestSource: null, overdueCount: 0 },
  ...over,
});
const ready = { ready: true, inProgram: true };
const tool = (assetCategory: 'CUI_ASSET' | 'SECURITY_PROTECTION' | 'OUT_OF_SCOPE', endUsers: number | null, privilegedUsers: number | null, id = 't') => ({ id, name: id, assetCategory, endUsers, privilegedUsers });
const withTools = (tools: ReturnType<typeof tool>[]) => sum({ inventory: { supported: true, tools, handlesFci: null, categories: [] } });
const withDocs = (d: Partial<NonNullable<ProgramSummary['documents']>>) => sum({ documents: { supported: true, approvedCount: 0, overdueCount: 0, expected: null, recommendedPresent: 0, recommendedTotal: 0, ...d } });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

assert(same(sidebarRegisterStatus(null, ready), {}), 'SR1 no summary shows nothing');
assert(same(sidebarRegisterStatus(sum(), { ready: false, inProgram: true }), {}), 'SR2 a summary that is not ready shows nothing');
assert(same(sidebarRegisterStatus(sum(), { ready: true, inProgram: false }), {}), 'SR3 outside a program shows nothing');

const mixed = sidebarRegisterStatus(withTools([tool('CUI_ASSET', 3, 1, 'a'), tool('SECURITY_PROTECTION', null, null, 'b'), tool('OUT_OF_SCOPE', 2, 0, 'c')]), ready);
assert(same(mixed.tools, { count: 2, countText: '2 in scope', status: '1 of 2 with user counts', attention: true }), 'SR4 tools count the in-scope ones and how many have user counts', mixed.tools);
assert(same(sidebarRegisterStatus(sum(), ready).tools, { count: 0, countText: 'none in scope', status: 'None in the boundary yet', attention: true }), 'SR5 no tools is flagged');
assert(same(sidebarRegisterStatus(withTools([tool('CUI_ASSET', 1, 1)]), ready).tools, { count: 1, countText: '1 in scope', status: '1 of 1 with user counts', attention: false }), 'SR5 one complete tool is calm');
assert(sidebarRegisterStatus(sum({ inventory: { supported: false, tools: [], handlesFci: null, categories: [] } }), ready).tools === undefined, 'SR6 an unsupported inventory shows no tools line');

assert(same(sidebarRegisterStatus(withDocs({ approvedCount: 3, overdueCount: 2, expected: { present: 4, total: 6 } }), ready).documents, { count: 3, countText: '3 approved documents', status: '2 past review date', attention: true }), 'SR7 overdue documents come first');
const d2 = sidebarRegisterStatus(withDocs({ approvedCount: 4, expected: { present: 4, total: 6 } }), ready).documents;
assert(d2?.status === '4 of 6 expected present' && d2.attention === true, 'SR7 missing expected documents are flagged', d2);
assert(sidebarRegisterStatus(withDocs({ approvedCount: 6, expected: { present: 6, total: 6 } }), ready).documents?.attention === false, 'SR7 every expected document present is calm');
const d4 = sidebarRegisterStatus(withDocs({ approvedCount: 1, expected: null }), ready).documents;
assert(d4?.countText === '1 approved document' && d4.status === 'None past review date' && d4.attention === false, 'SR7 one approved document and no catalog', d4);
const d5 = sidebarRegisterStatus(withDocs({ approvedCount: 0, expected: null }), ready).documents;
assert(d5?.status === 'No approved documents yet' && d5.attention === true, 'SR7 no approved document is flagged', d5);
assert(sidebarRegisterStatus(sum({ documents: null }), ready).documents === undefined, 'SR7 no document catalog shows no documents line');

const owners = (n: number) => sidebarRegisterStatus(sum({ people: { ownerLevelMembers: n, primaryContactSet: true } }), ready).rbac;
assert(same(owners(0), { count: null, countText: null, status: 'No owner-level member', attention: true }), 'SR8 no owner-level member is flagged');
assert(owners(1)?.status === '1 owner-level member' && owners(1)?.attention === false, 'SR8 one owner-level member');
assert(owners(2)?.status === '2 owner-level members', 'SR8 two owner-level members');

// SR9, SR10: the sidebar reads the summary without asking the server
assert(sidebar.includes('useProgramSummary({ passive: true })') && sidebar.includes('inProgram: chrome === \'program\''), 'SR9 the sidebar reads the shared summary passively and only inside a program');
assert(/if \(!live \|\| !programId \|\| passive\) return undefined;\s*return watchProgramSummary/.test(hook) && /if \(!live \|\| !programId \|\| passive\) \{/.test(hook), 'SR10 a passive reader neither watches nor invalidates the summary');

// SS1, SS2: the sticky column
assert(['md:sticky', 'md:top-[var(--app-header-h,4.25rem)]', 'md:self-start', 'md:h-[calc(100vh_-_var(--app-header-h,4.25rem))]', 'md:overflow-y-auto', 'no-print w-full md:w-64'].every((s) => sidebar.includes(s)), 'SS1 the sidebar sticks below the header and scrolls on its own');
assert(['<header ref={headerRef}', "setProperty('--app-header-h'", 'new ResizeObserver(', 'ro.disconnect()'].every((s) => header.includes(s)), 'SS2 the header publishes its measured height and stops observing on unmount');

// SD1, SD2: one Deliverables entry
assert(sidebar.includes("label: 'Deliverables'") && sidebar.includes("activeFor: ['poam']") && !sidebar.includes("'Export Audit Package'") && !sidebar.includes("id: 'poam'") && !sidebar.includes('ClipboardList'), 'SD1 one Deliverables entry, current for the POA&M tab too');
assert(app.includes("activeTab === 'poam' && <ArtifactExportModal") && app.includes("activeTab === 'export' && <ArtifactExportModal"), 'SD2 both tab ids keep their mount');

// SP1: no CUI-bearing channels
const forbidden = ['console.', 'localStorage', 'sessionStorage', 'dangerouslySetInnerHTML'];
assert([view, sidebar, profile].every((src) => forbidden.every((f) => !src.includes(f))), 'SP1 the shell sources use no console, web storage or raw HTML');
assert(!/from '[^']*(\/react|\/services\/|\/context\/)/.test(view) && !view.includes("from 'react'"), 'SP1 the register helper imports nothing from react, services or context');

console.log(`\n📊 TEST RESULTS: ${passed} / ${total}`);
process.exit(passed === total ? 0 : 1);
