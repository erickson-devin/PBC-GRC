import fs from 'fs';
import path from 'path';
import {
  ACTION_TEXT,
  LEFTOVER_TEXT,
  actionLabel,
  contentsText,
  failureText,
  lastSavedText,
  removalConfirmed,
  rowMetaText,
  successText,
  takeOverAccountText,
  type LeftoverOrganization,
  type ParkedOrganization,
} from '../src/data/leftoverOrganizationsView';
import { formatUtcDateTime } from '../src/utils/utcDates';

/**
 * Organizations left in this browser (#448, #449): the view rules of the administrator panel and the wiring in the components
 * (source checks). Pure test: no server, no browser.
 */
let passed = 0;
let total = 0;
function assert(condition: boolean, name: string, detail?: unknown) {
  total++;
  if (condition) {
    passed++;
    console.log(`  ✓ PASS: ${name}`);
  } else {
    console.log(`  ✗ FAIL: ${name}`, detail === undefined ? '' : JSON.stringify(detail));
  }
}
const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8').replace(/\r\n/g, '\n');

const parkedRow = (o: Partial<ParkedOrganization> = {}): ParkedOrganization => ({
  id: 'acme-secret', tag: 'a1b2c3d4', lastSaved: null, evidenceFiles: 0, parkedFor: 'this_account', ...o,
});
const leftoverRow = (o: Partial<LeftoverOrganization> = {}): LeftoverOrganization => ({
  id: 'acme-secret', tag: 'a1b2c3d4', lastSaved: null, evidenceFiles: 0, answeredControls: 0, suggestedFramework: null, ...o,
});

console.log('--- L1 row texts ---');
assert(lastSavedText(null) === 'Last saved: not known' && lastSavedText('Acme Corp') === 'Last saved: not known', 'L1: no date, or a value that is not one, is never echoed');
const saved = '2026-11-20T14:05:00.000Z';
assert(lastSavedText(saved) === `Last saved: ${formatUtcDateTime(saved)}` && lastSavedText(saved).includes('2026'), 'L1: a date is shown in UTC', lastSavedText(saved));
assert(contentsText(parkedRow()) === 'no evidence files', 'L1: a parked row counts evidence files only', contentsText(parkedRow()));
const answered = leftoverRow({ answeredControls: 1, evidenceFiles: 2 });
assert(contentsText(answered) === '1 answered control and 2 evidence files', 'L1: a leftover also counts answered controls', contentsText(answered));
assert(
  rowMetaText(parkedRow()).startsWith('Kept for this account') &&
    rowMetaText(parkedRow({ parkedFor: 'other_account' })).startsWith('Kept for another account') &&
    rowMetaText(parkedRow({ parkedFor: 'nobody' })).startsWith('Not kept for any account'),
  'L1: a parked row says for whom it was kept'
);

console.log('\n--- L2 the id is not in any text ---');
const texts = [parkedRow(), leftoverRow()].flatMap((row) => [rowMetaText(row), contentsText(row)])
  .concat((['takeOver', 'reattach', 'remove'] as const).flatMap((a) => [actionLabel(a, 'a1b2c3d4'), successText(a, 'a1b2c3d4')]));
assert(texts.every((t) => !t.includes('acme-secret')), 'L2: no helper output contains the id', texts);
assert(actionLabel('remove', 'a1b2c3d4') === 'Remove organization a1b2c3d4 from this browser', 'L2: the remove label');
assert(actionLabel('takeOver', 'a1b2c3d4') === 'Take over organization a1b2c3d4', 'L2: the take over label');

console.log('\n--- L3 confirmations and failures ---');
assert(takeOverAccountText('other_account').includes('will no longer get it back'), 'L3: the other account loses it');
assert(!takeOverAccountText('nobody').includes('will no longer get it back') && !takeOverAccountText('this_account').includes('will no longer get it back'), 'L3: nobody else loses it');
assert(failureText('takeOver', 'duplicate').includes('Nothing was changed') && failureText('takeOver', 'refused').includes('Nothing was changed'), 'L3: duplicate and refused changed nothing');
assert(
  failureText('reattach', 'duplicate').includes('Enter a different name') &&
    !failureText('takeOver', 'duplicate').includes('Enter a different name') &&
    !failureText('reattach', 'refused').includes('Enter a different name'),
  'L3: only a duplicate re-attach asks for another name'
);
assert(failureText('remove', false).includes('could not be removed completely'), 'L3: an incomplete removal');
assert(failureText('remove', 'error').includes('did not finish'), 'L3: an action that threw');
assert(removalConfirmed(' A1B2C3D4 ', 'a1b2c3d4'), 'L3: the reference confirms, whatever its case and padding');
assert(!removalConfirmed('', 'a1b2c3d4') && !removalConfirmed('a1b2', 'a1b2c3d4'), 'L3: nothing or part of it does not');

console.log('\n--- L4 wording ---');
assert(!JSON.stringify([LEFTOVER_TEXT, ACTION_TEXT]).includes('\u2014'), 'L4: no em dash in the texts');
assert(LEFTOVER_TEXT.reattachWarning.includes('stored on a server'), 'L4: a re-attach warns about server data');
assert(LEFTOVER_TEXT.removeWarning.includes('only copy'), 'L4: a removal warns about the only copy');

console.log('\n--- SRC wiring ---');
const panel = read('src/components/admin/LeftoverOrganizationsPanel.tsx');
const view = read('src/data/leftoverOrganizationsView.ts');
const hook = read('src/hooks/useLeftoverOrganizations.ts');
const dash = read('src/components/admin/SuperAdminDashboard.tsx');
const panelRest = ['key={row.id}', 'remove(row.id)', 'takeOver(row.id)', 'reattach(row.id, details)'].reduce((s, use) => s.split(use).join(''), panel);
assert(!/\.id\b/.test(panelRest), 'SRC1: in the panel an id is only a React key and an argument');
assert(!/\.id\b/.test(view), 'SRC1: the view rules never read an id');
assert([panel, view].every((s) => !/dangerouslySetInnerHTML|console\.|localStorage|sessionStorage|\balert\(|\bconfirm\(/.test(s)), 'SRC2: panel and view log nothing, read no storage and use no browser dialog');
const needed = [
  "'alertdialog'", '<DialogTitle', 'max-h-[94vh]', 'busyRef', 'role="status"', 'tone="warning"', 'removalConfirmed(',
  'PROGRAM_FRAMEWORKS.map(', 'headingRef.current?.focus()', 'if (nothing && !used && !target) return null;',
];
assert(needed.every((t) => panel.includes(t)), 'SRC3: the panel dialog, status, focus and empty state', needed.filter((t) => !panel.includes(t)));
assert(dash.indexOf('<AnnouncementsSection />') !== -1 && dash.indexOf('<LeftoverOrganizationsPanel />') > dash.indexOf('<AnnouncementsSection />'), 'SRC4: the console mounts the panel after the announcements');
const removeAt = hook.indexOf('const remove = useCallback');
const removeBody = hook.slice(removeAt, hook.indexOf('\n  }, [', removeAt));
assert(!hook.includes('console.') && !hook.includes('.setItem('), 'SRC5: the hook logs nothing and writes no storage itself');
assert(
  removeAt > 0 && removeBody.indexOf('getPlatformStatus(') > 0 && removeBody.indexOf('getPlatformStatus(') < removeBody.indexOf('clearOrganizationEvidence('),
  'SRC5: a removal is confirmed with the server before anything is deleted'
);
const ownsAt = removeBody.indexOf('tabOwnsStoredSession()');
assert(ownsAt > removeBody.indexOf('getPlatformStatus(') && ownsAt < removeBody.indexOf('clearOrganizationEvidence('), 'SRC5: and only by the tab that owns the stored session (#32)');

console.log(`\n📊 TEST RESULTS: ${passed} / ${total}`);
if (passed !== total) process.exitCode = 1;
