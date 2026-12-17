import fs from 'fs';
import path from 'path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  SPRS_FIELD_MESSAGES, SSP_RECORDS_COPY, approveConfirmText, deleteConfirmText, historyReadOnlyReason, recordTimeText, saveVersionAvailability, savedVersionNotice,
  sprsFormCheck, sprsRecordFailure, sprsSubmissionRowView, sspRecordErrorText, sspVersionRowView, submissionsReadOnlyReason, voidConfirmText,
} from '../src/data/ssp/sspVersionsUiView';
import { formatSprsScore } from '../src/data/reports/sprsCompiler';
import { SspRevisionHistory, type SspRevisionHistoryProps } from '../src/components/reports/SspRevisionHistory';
import { SprsSubmissionsPanel, type SprsSubmissionsPanelProps } from '../src/components/reports/SprsSubmissionsPanel';
import type { CreateSspVersionResponse, SprsSubmission, SspVersion } from '../src/types/sspVersions';

/**
 * #361 / #362: the revision history and the SPRS submissions panel of the export window: their wording and decisions as pure functions, both
 * components rendered on the server (no browser) and source pins on the wiring. Synthetic fixtures only. Pure test: no server boots.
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
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const read = (p: string): string => fs.readFileSync(path.join(process.cwd(), p), 'utf8').replace(/\r\n/g, '\n');

const v = (o: Partial<SspVersion> = {}): SspVersion => ({
  id: 'v-1', versionNumber: 1, documentType: 'NIST_SP_800_18_SSP', fileFormat: 'html', frameworkId: 'CMMC_L2', baseline: 'Moderate', scoping: ['CUI'], controlCount: 110,
  contentSha256: 'a'.repeat(64), contentLength: 1234, sprsScore: 88, sprsStatus: 'SCORED', poamLatestDate: '2027-06-30', poamOpenCount: 4, poamUndatedCount: 0,
  sectionReviews: [
    { sectionId: 'roles', digest: 'd1', reviewed: true, reviewId: 'r1' }, { sectionId: 'boundary', digest: 'd2', reviewed: false, reviewId: null },
    { sectionId: 'inventory', digest: 'd3', reviewed: false, reviewId: null },
  ] as SspVersion['sectionReviews'],
  generatedBy: 'Test Person', generatedByUserId: 'u1', generatedByRole: 'TENANT_OWNER', generatedAt: '2026-12-16T14:05:09Z', status: 'DRAFT',
  approvedBy: null, approvedByUserId: null, approvedAt: null, deletedBy: null, deletedAt: null, ...o,
});
const approved = (n: number): SspVersion => v({ id: `v-${n}`, versionNumber: n, status: 'APPROVED', approvedBy: 'Approver', approvedByUserId: 'u2', approvedAt: '2026-12-17T09:30:00Z' });
const sub = (o: Partial<SprsSubmission> = {}): SprsSubmission => ({
  id: 's-1', submittedOn: '2026-12-01', score: 88, sspVersionNumber: 2, note: null, recordedBy: 'Recorder', recordedByUserId: 'u1', recordedAt: '2026-12-02T08:00:00Z',
  voided: false, voidedBy: null, voidedAt: null, ...o,
});
const err = (status: number, reason?: string, field?: string) => Object.assign(new Error('x-secret'), { name: 'ApiError', status, reason, field });
const four = [approved(1), approved(2), v({ id: 'v-3', versionNumber: 3 }), v({ id: 'v-4', versionNumber: 4, status: 'DELETED', deletedBy: 'Deleter', deletedAt: '2026-12-18T10:00:00Z' })];
const noop = async () => null;

console.log('--- UV1-UV4 times, availability, row view, statuses ---');
{
  assert(recordTimeText('2026-12-16T14:05:09Z') === '2026-12-16 14:05 UTC', 'UV1 record time text');
  const base = { isSsp: true, serverBacked: true, canEdit: true, archived: false, inputsLoading: false, saving: false };
  assert(!saveVersionAvailability({ ...base, isSsp: false }).show, 'UV2 not shown for another document');
  assert(!saveVersionAvailability({ ...base, serverBacked: false }).show, 'UV2 not shown for a browser-only organization');
  assert(!saveVersionAvailability({ ...base, canEdit: false }).show, 'UV2 not shown without a write role');
  assert(!saveVersionAvailability({ ...base, archived: true }).show, 'UV2 not shown in an archived program');
  assert(same(saveVersionAvailability({ ...base, inputsLoading: true }), { show: true, disabled: true, hint: SSP_RECORDS_COPY.saveWaiting }), 'UV2 disabled while inputs load');
  assert(same(saveVersionAvailability(base), { show: true, disabled: false, hint: SSP_RECORDS_COPY.saveHint }), 'UV2 enabled when loaded');
  assert(saveVersionAvailability({ ...base, saving: true }).disabled, 'UV2 disabled while saving');
  assert(same(saveVersionAvailability({ ...base, tailored: true }), { show: true, disabled: true, hint: SSP_RECORDS_COPY.saveTailored }), 'UV2t a tailored edition cannot be saved as a version');
  assert(saveVersionAvailability({ ...base, tailored: true, inputsLoading: true }).hint === SSP_RECORDS_COPY.saveWaiting, 'UV2u the loading hint wins over the tailored hint');
  assert(same(saveVersionAvailability({ ...base, tailored: false }), { show: true, disabled: false, hint: SSP_RECORDS_COPY.saveHint }), 'UV2v tailored false is the same as not tailored');

  const r = (o: Partial<SspVersion>) => sspVersionRowView(v(o), [v(o)], 'CMMC L2');
  assert(r({ sprsStatus: null, sprsScore: null }).sprsText === 'n/a', 'UV3 no score recorded');
  assert(r({ sprsStatus: 'NOT_SCORED', sprsScore: null }).sprsText === 'Not scored', 'UV3 not scored');
  assert(r({}).sprsText === formatSprsScore({ score: 88 }), 'UV3 scored text', r({}).sprsText);
  assert(r({ poamOpenCount: 0 }).poamText === 'No open items', 'UV3 no open POA&M items');
  assert(r({ poamUndatedCount: 2 }).poamText === '2027-06-30 (2 undated)', 'UV3 undated count', r({ poamUndatedCount: 2 }).poamText);
  assert(r({}).fingerprintShort === 'aaaaaaaaaaaa…', 'UV3 short fingerprint');
  assert(r({}).sectionsText === '1 of 3', 'UV3 sections signed off', r({}).sectionsText);
  assert(r({}).scopeText.includes('controls') && r({}).scopeText.includes(' · '), 'UV3 scope text', r({}).scopeText);
  assert(r({}).versionText === 'v1' && r({}).savedText === '2026-12-16 14:05 UTC by Test Person', 'UV3 version and saved text', r({}).savedText);

  const labels = four.map((x) => sspVersionRowView(x, four, 'CMMC L2').statusLabel);
  assert(same(labels, ['Superseded', 'Approved', 'Draft', 'Deleted']), 'UV4 display statuses', labels);
  assert((sspVersionRowView(four[3], four, 'CMMC L2').deletedText ?? '').startsWith('Deleted by '), 'UV4 deleted text');
  assert((sspVersionRowView(four[1], four, 'CMMC L2').approvedText ?? '').startsWith('Approved by '), 'UV4 approved text');
}

console.log('--- UV5-UV7 read-only reasons, notices, confirmations ---');
{
  assert(historyReadOnlyReason('VIEWER', false) === SSP_RECORDS_COPY.readOnly, 'UV5 viewer');
  assert(historyReadOnlyReason('TENANT_ADMIN', false) === SSP_RECORDS_COPY.adminNoApprove, 'UV5 admin');
  assert(historyReadOnlyReason('TENANT_OWNER', false) === null, 'UV5 owner');
  assert(historyReadOnlyReason('TENANT_OWNER', true) === SSP_RECORDS_COPY.archived, 'UV5 archived owner');
  assert(submissionsReadOnlyReason('VIEWER', false) === SSP_RECORDS_COPY.sprsReadOnly && submissionsReadOnlyReason('TENANT_ADMIN', false) === null && submissionsReadOnlyReason('TENANT_OWNER', true) === SSP_RECORDS_COPY.archived, 'UV5 submissions reasons');

  const resp = (differs: boolean): CreateSspVersionResponse => ({ version: v({ versionNumber: 5 }), sprs: { serverScore: 105, serverStatus: 'SCORED', clientScore: 100, differs } });
  const n = savedVersionNotice(resp(true));
  assert(n.title === 'Saved as version 5 (Draft).', 'UV6 title', n.title);
  assert((n.differsText ?? '').includes(formatSprsScore({ score: 105 })) && (n.differsText ?? '').includes(formatSprsScore({ score: 100 })), 'UV6 both scores named', n.differsText);
  assert(n.stored.includes('not sent'), 'UV6 says the text was not sent');
  assert(savedVersionNotice(resp(false)).differsText === null, 'UV6 no warning when the scores agree');

  const a = approveConfirmText(v({ versionNumber: 3 }));
  assert(a.title === 'Approve version 3?' && a.body.join(' ').includes('cannot be undone'), 'UV7 approve text', a);
  assert(deleteConfirmText(v({ versionNumber: 3 })).body.join(' ').includes('not reused'), 'UV7 delete text');
  const voidText = voidConfirmText(sub({ note: 'SECRET-NOTE' }));
  assert(!JSON.stringify(voidText).includes('SECRET-NOTE') && voidText.body[0].includes('2026-12-01'), 'UV7 void text never has the note', voidText);
}

console.log('--- UV8-UV10 errors and the form check ---');
{
  const codes: Record<string, string> = {
    owner_required: 'Only a Tenant Owner can do this.',
    version_not_found: 'That version no longer exists. The list was reloaded.',
    version_already_approved: 'This version was already approved. The list was reloaded.',
    version_deleted: 'This version was deleted. The list was reloaded.',
    version_approved: 'An approved version cannot be deleted. The list was reloaded.',
    program_archived: SSP_RECORDS_COPY.archived,
    invalid_ssp_version: 'The document fingerprint was refused, so nothing was saved. Try again.',
    framework_not_supported: 'SPRS submissions can only be recorded for a CMMC Level 2 program.',
    version_not_approved: 'Only an approved SSP version can be linked. The list was reloaded.',
    submission_not_found: 'That submission no longer exists. The list was reloaded.',
    submission_voided: 'This submission was already voided. The list was reloaded.',
  };
  for (const [code, text] of Object.entries(codes)) assert(sspRecordErrorText(err(409, code), 'fb') === text, `UV8 ${code}`, sspRecordErrorText(err(409, code), 'fb'));
  assert(sspRecordErrorText(err(403), 'fb') === 'Your role cannot make this change.', 'UV8 403 without a code');
  assert(sspRecordErrorText(err(500), 'fb') === 'fb', 'UV8 500 gives the fallback');
  assert(sspRecordErrorText('boom', 'fb') === 'fb' && sspRecordErrorText(null, 'fb') === 'fb', 'UV8 not an error object');
  assert(!Object.values(codes).some((t) => t.includes('x-secret')) && !sspRecordErrorText(err(500), 'fb').includes('x-secret') && !sprsRecordFailure(err(500)).message.includes('x-secret'), 'UV8 the error message is never shown');

  const f = sprsRecordFailure(err(400, 'invalid_sprs_submission', 'score'));
  assert(f.field === 'score' && f.message === SPRS_FIELD_MESSAGES.score, 'UV9 known field', f);
  const g = sprsRecordFailure(err(400, 'invalid_sprs_submission', 'bogus'));
  assert(g.field === null && g.message === 'The submission could not be recorded. Try again.', 'UV9 unknown field', g);

  const form = { submittedOn: '2026-12-01', score: '88', version: '', note: '' };
  const today = '2026-12-16';
  const bad = (o: Partial<typeof form>) => { const r = sprsFormCheck({ ...form, ...o }, today); return r.ok ? null : r.field; };
  assert(bad({ score: '' }) === 'score', 'UV10 empty score');
  assert(bad({ score: '111' }) === 'score', 'UV10 score over 110');
  assert(bad({ submittedOn: '2016-12-31' }) === 'submittedOn', 'UV10 date before 2017');
  const ok = sprsFormCheck(form, today);
  assert(ok.ok && ok.value.sspVersionNumber === null && ok.value.score === 88 && ok.value.note === null, 'UV10 valid, no version', ok);
  const withVersion = sprsFormCheck({ ...form, version: '2', note: ' hello ' }, today);
  assert(withVersion.ok && withVersion.value.sspVersionNumber === 2 && withVersion.value.note === 'hello', 'UV10 valid with a version and a note', withVersion);

  const row = sprsSubmissionRowView(sub({ voided: true, voidedBy: 'Voider', voidedAt: '2026-12-03T00:00:00Z', sspVersionNumber: null }));
  assert(row.versionText === 'None' && row.noteText === '—' && row.statusLabel === 'Voided' && (row.voidedText ?? '').startsWith('Voided by '), 'UV10 submission row view', row);
}

console.log('--- RH1-RH8 SspRevisionHistory ---');
{
  const props = (o: Partial<SspRevisionHistoryProps> = {}): SspRevisionHistoryProps => ({
    status: 'ready', versions: [], role: 'TENANT_OWNER', archived: false, isSspSelected: true, frameworkShortName: () => 'CMMC L2', onRetry: () => undefined, onApprove: noop, onDelete: noop, ...o,
  });
  const html = (o: Partial<SspRevisionHistoryProps> = {}) => renderToStaticMarkup(React.createElement(SspRevisionHistory, props(o)));
  const un = html({ status: 'unsupported' });
  assert(un.includes(SSP_RECORDS_COPY.browserOnly) && !un.includes('<table'), 'RH1 unsupported');
  const lo = html({ status: 'loading' });
  assert(lo.includes(SSP_RECORDS_COPY.loading) && lo.includes('role="status"'), 'RH2 loading');
  const er = html({ status: 'error' });
  assert(er.includes('role="alert"') && er.includes('Try again'), 'RH3 error with retry');
  const em = html();
  assert(em.includes(SSP_RECORDS_COPY.empty) && em.includes('Select the SSP, then Save as version'), 'RH4 empty');
  const rd = html({ versions: four });
  assert(rd.includes('Approve version 3') && rd.includes('Delete version 3') && !rd.includes('Approve version 1') && !rd.includes('Delete version 1'), 'RH5 owner actions on the draft only');
  assert(['Draft', 'Approved', 'Superseded', 'Deleted'].every((t) => rd.includes(`${t}</span>`)), 'RH5 four badges');
  assert(rd.includes('line-through') && rd.includes('<caption'), 'RH5 deleted row struck, table has a caption');
  assert(rd.includes('Copy full SHA-256 of version 1'), 'RH5 copy button');
  const vw = html({ versions: four, role: 'VIEWER' });
  assert(!vw.includes('Approve version') && !vw.includes('Delete version') && vw.includes(SSP_RECORDS_COPY.readOnly), 'RH6 viewer');
  const ar = html({ versions: four, archived: true });
  assert(!ar.includes('Approve version') && !ar.includes('Delete version') && ar.includes(SSP_RECORDS_COPY.archived), 'RH7 archived');
  assert(html({ isSspSelected: false }).includes(SSP_RECORDS_COPY.notSspNote), 'RH8 another document selected');
  const ad = html({ versions: four, role: 'TENANT_ADMIN' });
  assert(!ad.includes('Approve version') && ad.includes('Delete version 3'), 'RH9 admin deletes but does not approve');
}

console.log('--- SP1-SP7 SprsSubmissionsPanel ---');
{
  const props = (o: Partial<SprsSubmissionsPanelProps> = {}): SprsSubmissionsPanelProps => ({
    status: 'ready', submissions: [], approvedVersions: [approved(2)], role: 'TENANT_ADMIN', archived: false, currentScore: 88, today: '2026-12-16', onRetry: () => undefined,
    onRecord: async () => ({ ok: true }), onVoid: noop, ...o,
  });
  const html = (o: Partial<SprsSubmissionsPanelProps> = {}) => renderToStaticMarkup(React.createElement(SprsSubmissionsPanel, props(o)));
  assert(html({ status: 'unsupported' }).includes(SSP_RECORDS_COPY.sprsBrowserOnly), 'SP1 unsupported');
  assert(html({ status: 'loading' }).includes(SSP_RECORDS_COPY.sprsLoading), 'SP1 loading');
  assert(html({ status: 'error' }).includes('Try again') && html({ status: 'error' }).includes(SSP_RECORDS_COPY.sprsLoadError), 'SP1 error');
  assert(html().includes(SSP_RECORDS_COPY.sprsEmpty), 'SP1 empty');
  assert(!html({ status: 'loading' }).includes('<form'), 'SP1 no form while loading');

  const form = html();
  const labels = [...form.matchAll(/<label[^>]*for="([^"]+)"/g)].map((m) => m[1]);
  assert(labels.length === 4 && labels.every((id) => form.includes(`id="${id}"`)), 'SP2 four labels point at inputs', labels);
  assert(form.includes('max="2026-12-16"') && form.includes('maxLength="500"') && form.includes(SSP_RECORDS_COPY.noteWarn) && form.includes('0 / 500'), 'SP2 date limit, note limit, warning and counter');
  assert(!form.includes('>Void<'), 'SP2 admin has no void button');

  const rows = [sub(), sub({ id: 's-2', voided: true, voidedBy: 'Voider', voidedAt: '2026-12-03T00:00:00Z', note: 'a note' })];
  const owner = html({ role: 'TENANT_OWNER', submissions: rows });
  assert(owner.split('>Void<').length === 2 && owner.includes('Voided'), 'SP3 one void button, one voided row');
  assert(owner.includes('line-through') && owner.includes('a note'), 'SP3 voided score struck, note shown as text');
  const vw = html({ role: 'VIEWER' });
  assert(!vw.includes('<form') && vw.includes(SSP_RECORDS_COPY.sprsReadOnly), 'SP4 viewer');
  assert(!html({ archived: true }).includes('<form') && html({ archived: true }).includes(SSP_RECORDS_COPY.archived), 'SP4 archived');
  assert(form.includes('value="88"'), 'SP5 score defaults to the score on screen');
  assert(html({ currentScore: null }).includes('Not Scored'), 'SP6 not scored hint');
  assert(html({ approvedVersions: [] }).includes(SSP_RECORDS_COPY.noApproved) && !form.includes(SSP_RECORDS_COPY.noApproved), 'SP7 no approved version');
  assert(form.includes('value="2"') && form.includes('v2, approved 2026-12-17'), 'SP7 approved version offered');
}

console.log('--- SC1-SC5 source pins ---');
{
  const files = [
    'src/data/ssp/sspVersionsUiView.ts', 'src/hooks/useSspVersions.ts', 'src/hooks/useSprsSubmissions.ts', 'src/components/reports/ConfirmSspRecordDialog.tsx',
    'src/components/reports/SspRevisionHistory.tsx', 'src/components/reports/SprsSubmissionsPanel.tsx',
  ];
  for (const f of files) {
    const s = read(f);
    assert(!/console\.|localStorage|sessionStorage|dangerouslySetInnerHTML|recordAuditEvent/.test(s), `SC1 ${f} has no console, browser storage, innerHTML or audit ledger`);
  }
  const dlg = read('src/components/reports/ConfirmSspRecordDialog.tsx');
  const at = dlg.indexOf('<DialogOverlay');
  const maxH = dlg.indexOf('max-h-[', at);
  assert(at >= 0 && maxH > at && maxH - at < 900 && dlg.includes('role="alertdialog"'), 'SC2 dialog is an alertdialog with a max height');
  const modal = read('src/components/reports/ArtifactExportModal.tsx');
  assert(modal.includes("sspDocumentDigest(generatePrintableHtml(doc, { theme: 'light', diagramImages: images }))"), 'SC3 digest of the downloaded document');
  assert(modal.includes("sspDiagramImages.status === 'loading'"), 'SC3 waits for the diagram images');
  // The scanner inventory loads only for the inventory documents: on the SSP its hook stays "loading", which left Save as version disabled for good
  const inputsLoading = modal.slice(modal.indexOf('inputsLoading:'), modal.indexOf('saving: savingVersion'));
  assert(inputsLoading.length > 0 && !inputsLoading.includes('scanner.status'), 'SC3 Save as version does not wait on the scanner inventory, which never loads for the SSP');
  assert(modal.includes('downloadHtmlDocument(savedVersion.doc, savedVersion.images)'), 'SC3 downloads the saved document');
  assert(modal.includes("activeTab === 'versions'"), 'SC3 revision history tab');
  const cond = modal.indexOf("activeTab === 'sprs' && sprsApplies && sprsResult");
  const panel = modal.indexOf('<SprsSubmissionsPanel');
  const other = modal.indexOf("activeTab === 'sprs' && !sprsApplies");
  assert(cond >= 0 && panel > cond && other > panel, 'SC3 panel sits inside the Level 2 SPRS view');
  assert(!/recordAuditEvent|localStorage/.test(read('src/hooks/useSspVersions.ts') + read('src/hooks/useSprsSubmissions.ts')), 'SC5 hooks keep nothing in browser storage');
  const pkg = read('package.json');
  assert(pkg.includes('"test:ssp-versions-ui"') && pkg.indexOf('&& tsx tests/sspVersionsUi.test.ts') > 0 && pkg.indexOf('&& tsx tests/sspVersionsUi.test.ts') < pkg.indexOf('&& tsx tests/findUnused.test.ts'), 'SC6 suite is in test:all before findUnused');
}

console.log(`\n📊 TEST RESULTS: ${passed} / ${total} TESTS PASSED (${Math.round((passed / total) * 100)}%)`);
process.exit(passed === total ? 0 : 1);
