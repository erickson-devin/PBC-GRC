import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'fs';
import path from 'path';
import { ErrorNotice } from '../src/components/common/ErrorNotice';
import { evidenceCoverage } from '../src/data/evidenceCoverage';
import { getFrameworkControls } from '../src/data/frameworks/frameworkRegistry';
import { EVIDENCE_RECORD_TEXT, distinctEvidenceFiles, evidenceHashMismatch, evidenceHashSummary,evidenceHashText, evidenceStorageBadge, evidenceStorageLine, evidenceUploadHint, evidenceUploadingText, inheritedCopyId, inheritedCopyNote, isInheritedEvidenceCopy, recordedSha256, sourceEvidenceId } from '../src/data/evidenceRecordView';
import { EVIDENCE_FILE_CHECK_TEXT, NO_SHA256, evidenceFileCheckOffered, evidenceFileCheckView, evidenceUploadFailedText } from '../src/data/evidenceRecordView';
import { computeSha256 } from '../src/services/evidenceIntegrity';
import { formatUtcDateTime } from '../src/utils/utcDates';

/** The Evidence Vault coverage tile: evidence counts only against the controls of the active program. */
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

const l2Ids = getFrameworkControls('CMMC_L2').map((c) => c.id);
const l1Ids = getFrameworkControls('CMMC_L1').map((c) => c.id);

const a = evidenceCoverage([{ controlId: 'AC.L1-3.1.1' }, { controlId: 'AC.L1-3.1.1' }, { controlId: 'AC.L2-3.1.3' }], l2Ids);
assert(a.covered === 2 && a.total === l2Ids.length, 'distinct covered controls out of the program controls', a);
const b = evidenceCoverage([{ controlId: 'AC-2' }], l1Ids);
assert(b.covered === 0 && b.total === l1Ids.length, 'evidence on a control outside the program does not count', b);
const c = evidenceCoverage([], []);
assert(c.covered === 0 && c.total === 0, 'nothing in, nothing out', c);
const d = evidenceCoverage([{ controlId: 'X' }], ['X', 'X', 'Y']);
assert(d.covered === 1 && d.total === 2, 'duplicate control ids count once', d);

const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8').replace(/\r\n/g, '\n');
const vault = read('src/components/vault/EvidenceVaultView.tsx');
assert(!vault.includes('/ 17'), 'the vault has no fixed 17-control total');
assert(vault.includes('evidenceCoverage('), 'the tile uses evidenceCoverage');
assert(vault.includes('<optgroup') && vault.includes('htmlFor="vault-upload-control"'), 'the picker is grouped by domain and has a label');
assert(!vault.includes("|| 'AC.L1-3.1.1'"), 'the picker has no made-up first control');

// #371: evidence screens say what is recorded, never a check, encryption or storage the code does not perform
const H = 'a'.repeat(64);
assert(recordedSha256(H) === H && recordedSha256(H.toUpperCase()) === H.toUpperCase() && recordedSha256(`  ${H} `) === H, 'ER1 a 64-digit hex hash is accepted, upper case too, and trimmed');
const notHashes = [undefined, null, '', 'sha256-unavailable', 'sha256_18c2f_ab12cd34', 'a'.repeat(63), 'g'.repeat(64)];
assert(notHashes.every((v) => recordedSha256(v) === null), 'ER2 a missing value or a placeholder is not a recorded SHA-256');
assert(evidenceHashSummary([]) === 'No files uploaded yet', 'ER3 no files says so');
assert(evidenceHashSummary([{ fileHash: H }, { fileHash: H }]) === '2 of 2 files with a SHA-256 recorded at upload', 'ER4 the summary counts recorded hashes');
assert(evidenceHashSummary([{ fileHash: H }, {}, { fileHash: 'sha256-unavailable' }]) === '1 of 3 files with a SHA-256 recorded at upload', 'ER5 a placeholder does not count');
assert(evidenceHashSummary([{}]) === '0 of 1 file with a SHA-256 recorded at upload', 'ER6 one file is singular');
const outputs = [evidenceStorageBadge(true), evidenceStorageBadge(false), evidenceStorageLine(true), evidenceStorageLine(false), evidenceUploadHint(true, 100 * 1024 * 1024), evidenceUploadHint(false), evidenceUploadingText(true), evidenceUploadingText(false), evidenceHashSummary([{ fileHash: H }]), inheritedCopyNote('AC.L1-3.1.1'), inheritedCopyNote(null), ...Object.values(EVIDENCE_RECORD_TEXT), evidenceUploadFailedText(1, 1)!, evidenceUploadFailedText(1, 3)!, evidenceUploadFailedText(3, 3)!];
assert(evidenceStorageBadge(true) === 'Stored on the server' && evidenceStorageBadge(false) === 'Kept in this browser', 'ER7 the badges name where the files are');
assert(evidenceStorageLine(true).startsWith("Files are stored on this organization's server") && evidenceStorageLine(true).endsWith('it re-checks a file only when you choose Check file now.') && evidenceStorageLine(false).startsWith('Files are kept in this browser only.') && evidenceStorageLine(false).endsWith('it does not re-check the files.') && !evidenceStorageLine(false).includes('Check file now'), 'ER7 the storage lines say where, and when a file is re-checked');
assert(outputs.every((s) => !/verified|immutab|encrypt|CHECKED|enclave/i.test(s)), 'ER7 no helper text claims a check, encryption or an enclave');
assert(evidenceUploadHint(true, 100 * 1024 * 1024) === 'Any file type, up to 100 MB each. The server records the SHA-256 of each file it receives.', 'ER8 the server hint names the size limit');
assert(evidenceUploadHint(true) === 'Any file type. The server records the SHA-256 of each file it receives.' && !evidenceUploadHint(false).includes('MB'), 'ER8 no size: no limit stated; browser-only: no MB');
assert(evidenceUploadingText(true) === 'Uploading to the server…' && evidenceUploadingText(false) === 'Saving in this browser…', 'ER9 the uploading text says where the file goes');
const helperSource = read('src/data/evidenceRecordView.ts');
assert(['import ', 'console.', 'localStorage', 'sessionStorage'].every((s) => !helperSource.includes(s)), 'ER10 the helper imports nothing and does not log or store');
const FALSE_CLAIMS = ['immutability verification', 'Checksums Verified', 'SHA-256 Pipeline', 'SHA-256 Immutability', 'ENCLAVE STORAGE', 'SHA-256 CHECKED', 'Encrypting', 'audit immutability', 'Audit Verified Immutability', 'verified SHA-256', 'verifying SHA-256', 'Server Vault', 'Local Vault', 'LOCAL VAULT', 'Hash Generated dynamically', 'Uncalculated'];
const modal = read('src/components/matrix/InspectDocumentModal.tsx');
const preview = read('src/components/common/EvidencePreviewModal.tsx');
const confirmDelete = read('src/components/common/ConfirmDeleteEvidenceDialog.tsx');
const enclave = read('src/components/settings/EnclaveSettings.tsx');
for (const [name, src] of [['EvidenceVaultView', vault], ['InspectDocumentModal', modal], ['EvidencePreviewModal', preview], ['ConfirmDeleteEvidenceDialog', confirmDelete], ['EnclaveSettings', enclave]] as const) {
  assert(FALSE_CLAIMS.every((s) => !src.includes(s)), `ER11 ${name} makes none of the false evidence claims`, FALSE_CLAIMS.filter((s) => src.includes(s)));
}
assert(['evidenceHashSummary(distinctFiles)', 'EVIDENCE_RECORD_TEXT.hashColumn', 'recordedSha256(item.fileHash)', 'evidenceStorageLine('].every((s) => vault.includes(s)) && !vault.includes('<Shield'), 'ER12 the vault shows the recorded hash and where files are kept, with no shield');
assert(['recordedSha256(ev.fileHash)', 'evidenceUploadHint(Boolean(currentTenant.serverBacked), storageConfig.maxUploadSizeBytes)', 'evidenceStorageBadge('].every((s) => modal.includes(s)) && !modal.includes('storageConfig.provider') && !modal.includes('ShieldCheck'), 'ER13 the control dialog shows the recorded hash, the real limit and where files are kept');
assert(['recordedSha256(previewEvidence.fileHash)', 'evidenceStorageBadge(serverBacked)'].every((s) => preview.includes(s)) && !preview.includes('CheckCircle2') && !preview.includes('<Shield'), 'ER14 the preview shows the recorded hash and where files are kept, with no check mark');

// #386 / #389: a hash is shown only when it is a SHA-256; a file copied to other frameworks is one file
assert(evidenceHashText(H, 8, '...') === 'aaaaaaaa...' && evidenceHashText(H, 8) === 'aaaaaaaa' && evidenceHashText(H) === H, 'EH1 a recorded hash is cut to the asked length and suffixed, or whole');
assert(evidenceHashText('sha256-unavailable', 8, '...') === 'Not recorded' && evidenceHashText(undefined) === 'Not recorded' && evidenceHashText('sha256_18c2f_ab12cd34', 16) === 'Not recorded', 'EH1 a placeholder or nothing reads "Not recorded"');
const base = { id: 'ev1', fileSize: 1048576, fileHash: H };
const copyOf = (controlId: string, extra: Partial<typeof base> = {}) => ({ ...base, ...extra, id: inheritedCopyId('ev1', controlId) });
const fileSet = distinctEvidenceFiles([base, copyOf('AC-2'), copyOf('AC-3'), copyOf('AC-4')]);
assert(fileSet.length === 1 && fileSet[0].id === 'ev1' && fileSet.reduce((n, e) => n + e.fileSize, 0) === 1048576, 'EC1 an original and three copies are one file, counted once in size');
assert(distinctEvidenceFiles([base, { ...base, id: 'ev2' }]).length === 2, 'EC2 two different files stay two');
assert(distinctEvidenceFiles([copyOf('AC-2')]).length === 1, 'EC3 a copy whose original is absent still counts');
assert(distinctEvidenceFiles([copyOf('AC-2'), base])[0].id === 'ev1', 'EC4 the original is kept over a copy that came first');
assert(distinctEvidenceFiles([base, base]).length === 1 && distinctEvidenceFiles([copyOf('AC-2'), copyOf('AC-2')]).length === 1, 'EC4 exact duplicate ids collapse');
assert(distinctEvidenceFiles([{ ...base, id: 'b' }, { ...base, id: 'a' }, copyOf('x')]).map((e) => e.id).join() === 'b,a,ev1__inh_x', 'EC4 first-seen order of the sources is kept');
assert(evidenceHashSummary(distinctEvidenceFiles([base, copyOf('A'), copyOf('B')])) === '1 of 1 file with a SHA-256 recorded at upload', 'EC5 copies do not add to the hash summary');
assert(evidenceHashSummary(distinctEvidenceFiles([{ ...base, fileHash: 'sha256-unavailable' }, copyOf('A'), copyOf('B')])) === '0 of 1 file with a SHA-256 recorded at upload', 'EC5 a placeholder original counts as one file without a hash');
assert(inheritedCopyId('ev1', '164.308(a)(1)') === 'ev1__inh_164_308_a__1_' && isInheritedEvidenceCopy('ev1__inh_164_308_a__1_') && sourceEvidenceId('ev1__inh_164_308_a__1_') === 'ev1', 'EC6 a copy id is the source id, the marker and the cleaned control id');
assert(!isInheritedEvidenceCopy('ev10') && sourceEvidenceId('ev10') === 'ev10' && sourceEvidenceId('ev1') === 'ev1', 'EC6 an original is not a copy and is its own source');
assert(inheritedCopyNote('AC.L1-3.1.1') === 'Same file as the upload on AC.L1-3.1.1' && inheritedCopyNote(null) === 'Same file as an upload on another control', 'EC7 the copy note names the control, or says another control');
assert(['distinctEvidenceFiles(state.evidenceIndex)', '{distinctFiles.length}', 'distinctFiles.reduce(', 'inheritedCopyNote('].every((s) => vault.includes(s)) && !vault.includes('state.evidenceIndex.reduce(') && !vault.includes('{state.evidenceIndex.length}'), 'EC8 the vault counts and sizes each file once and labels its copies');

// #398: a warning only when both sides computed a real SHA-256 and they differ
const H2 = 'b'.repeat(64);
assert(evidenceHashMismatch(H, H2) === true, 'HM-1 two different SHA-256 values are a mismatch');
assert(!evidenceHashMismatch(H, H) && !evidenceHashMismatch(H.toUpperCase(), H), 'HM-2 the same value, in either case, is not a mismatch');
assert(([['sha256_18c2f_ab12cd34', H], ['sha256-unavailable', H], [H, null], [H, undefined], [H, 'garbage']] as const).every(([x, y]) => evidenceHashMismatch(x, y) === false), 'HM-3 a placeholder, a missing or an unusable value is never a mismatch');
const MISMATCH_TEXT = "The server's SHA-256 differs from the one this browser computed. The server's value is recorded. Upload the file again if this is unexpected.";
assert(EVIDENCE_RECORD_TEXT.hashMismatch === MISMATCH_TEXT, 'HM-4 the mismatch sentence', EVIDENCE_RECORD_TEXT.hashMismatch);
const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const sentenceAt = walk('src').flatMap((f) => Array(fs.readFileSync(f, 'utf8').split('SHA-256 differs from the one this browser computed').length - 1).fill(f.split(path.sep).join('/')));
assert(JSON.stringify(sentenceAt) === JSON.stringify(['src/data/evidenceRecordView.ts']), 'HM5 the sentence is written once, in src/data/evidenceRecordView.ts', sentenceAt);
const notice = (props: React.ComponentProps<typeof ErrorNotice>) => renderToStaticMarkup(React.createElement(ErrorNotice, props));
const warning = notice({ tone: 'warning', message: 'x' });
assert(warning.includes('role="status"') && warning.includes('amber') && !warning.includes('role="alert"') && notice({ message: 'x' }).includes('role="alert"') && notice({ tone: 'warning', message: null }) === '', 'HM6 the warning tone is announced politely; the default is an alert; no message renders nothing', warning);
const times = (src: string, needle: string) => src.split(needle).length - 1;
assert([vault, modal].every((s) => times(s, 'uploaded.hashMismatch === true') === 1 && times(s, '<ErrorNotice tone="warning"') === 1) && times(modal, 'await uploadFiles(') === 2, 'HM7 every upload path of the vault and the control dialog shows the warning, once each');
assert([vault, modal].every((s) => !s.split('\n').some((line) => line.includes('console.') && line.includes('ismatch'))), 'HM8 no console line about a mismatch');

// #409: a failed upload is shown inline, counted, and never names a file
assert(evidenceUploadFailedText(0, 3) === null && evidenceUploadFailedText(0, 0) === null, 'UF1 no failure, no notice');
assert(evidenceUploadFailedText(1, 1) === 'The file could not be uploaded. Try again.', 'UF2 a single file', evidenceUploadFailedText(1, 1));
assert(evidenceUploadFailedText(1, 3) === '1 of 3 files could not be uploaded. Try again with only the file that failed.', 'UF3 one of several', evidenceUploadFailedText(1, 3));
assert(evidenceUploadFailedText(2, 3) === '2 of 3 files could not be uploaded. Try again with only the files that failed.', 'UF4 some of several', evidenceUploadFailedText(2, 3));
assert(evidenceUploadFailedText(3, 3) === '3 of 3 files could not be uploaded. Try again.', 'UF5 all of several', evidenceUploadFailedText(3, 3));
assert([vault, modal].every((s) => !/\balert\(/.test(s)), 'UF6 no alert( remains in the vault or the control dialog');
assert([vault, modal].every((s) => times(s, 'failed++') === 1 && times(s, 'evidenceUploadFailedText(failed, files.length)') === 1 && times(s, 'setUploadFailure(null)') === 1), 'UF7 a failure is counted, the loop goes on, and the next attempt clears the notice');
const modalError = modal.indexOf('<ErrorNotice message={uploadFailure?.key === uploadKey ? uploadFailure.message : null} />');
const vaultError = vault.indexOf('<ErrorNotice message={uploadFailure?.scope === uploadScope ? uploadFailure.message : null} />');
assert(modalError > 0 && modalError < modal.indexOf('<ErrorNotice tone="warning"') && vaultError > 0 && vaultError < vault.indexOf('<ErrorNotice tone="warning"'), 'UF8 the failure notice is separate from the hash warning, scoped the same way, and comes first');
assert(vault.includes('downloadFailure?.id === item.id') && times(vault, 'setDownloadFailure({ id: item.id') === 2 && times(vault, 'setDownloadFailure(null)') === 2, 'UF9 a failed download is shown in its own row and cleared on the next try or a program switch');
assert(!vault.includes("console.error('Upload failed:'"), 'UF10 the vault does not log the upload error');
assert(/\{!canEdit && \([\s\S]*?CONTROL_READ_ONLY_NOTE/.test(modal) && vault.includes('Evidence uploads are disabled in Read-Only Viewer mode.'), 'UF11 a read-only role is told inline in both screens');

// #412: the dashboard banner is driven by control statuses only, so it claims nothing about evidence
const assuranceAt = walk('src').filter((f) => /cryptographic evidence assurance/i.test(fs.readFileSync(f, 'utf8'))).map((f) => f.split(path.sep).join('/'));
assert(assuranceAt.length === 0, 'CB412-1 no file in src/ claims cryptographic evidence assurance', assuranceAt);
assert(read('src/components/dashboard/ComplianceOverview.tsx').includes('for <strong>{currentTenant.name}</strong> are marked <strong>MET</strong>.'), 'CB412-2 the banner says the practices are marked MET, and stops there');

// #408: a page that cannot hash stores one fixed placeholder, and no export or ledger entry carries it as a hash
assert(recordedSha256(NO_SHA256) === null && NO_SHA256 === 'sha256-unavailable', 'PH408-1 the placeholder is not a recorded SHA-256');
const consoleError = console.error;
let unhashed = '';
try {
  console.error = () => {};
  unhashed = await computeSha256({ arrayBuffer: async () => { throw new Error('x'); } } as unknown as Blob);
} finally {
  console.error = consoleError;
}
assert(unhashed === NO_SHA256, 'PH408-2 a failed hash returns the placeholder, never a made-up value', unhashed);
const literalAt = walk('src').filter((f) => fs.readFileSync(f, 'utf8').includes("'sha256-unavailable'")).map((f) => f.split(path.sep).join('/'));
assert(JSON.stringify(literalAt) === JSON.stringify(['src/data/evidenceRecordView.ts']) && !read('src/services/evidenceIntegrity.ts').includes('Math.random'), 'PH408-3 the placeholder is written once, and the hashing helper makes nothing up', literalAt);
const context = read('src/context/AssessmentContext.tsx');
assert(context.includes('newState: { controlId, sha256: recordedSha256(fileHash), sizeBytes: file.size, fileName: fileNameDescriptor }') && !context.includes('sha256: fileHash'), 'PH408-4 the upload ledger entry records a SHA-256 or null');
// #409: a record whose bytes did not arrive is removed again
assert(/try \{\s*stored = await ApiClient\.uploadEvidenceFile\([^\n]*\);\s*\} catch \(putErr\) \{[^}]*?await deleteLiveEvidence\(uploadResp\.evidence\.id, programId \?\? null\)\.catch\(\(\) => undefined\);\s*throw putErr;\s*\}/.test(context), 'PH409-C a failed byte upload removes the record it created, in the catch path, and rethrows');

// #387: the words for "Check file now"
const at = '2026-11-20T14:05:00.000Z';
const fc = (result: 'match' | 'mismatch' | 'missing' | 'no_hash') => evidenceFileCheckView({ result, checkedAt: at }, formatUtcDateTime);
const views = [fc('match'), fc('mismatch'), fc('missing'), fc('no_hash'), evidenceFileCheckView(null, formatUtcDateTime)];
assert(views[0].state === 'match' && views[0].message === 'Matches the SHA-256 recorded at upload, checked 20 Nov 2026, 14:05 UTC', 'FC-1 a match names the time of the check', views[0]);
assert(views[1].state === 'mismatch' && views[1].message === 'Does not match the recorded SHA-256', 'FC-2 a mismatch', views[1]);
assert(views[2].state === 'missing' && views[2].message === 'The file was not found on the server, so nothing was compared' && views[3].state === 'no_hash' && views[3].message === 'No SHA-256 is recorded for this file, so nothing was compared' && views[4].state === 'failed' && views[4].message === 'The check did not complete, so there is no result. Try again.', 'FC-3 a missing file, no hash and a failed request each say so', views.slice(2));
assert(views.every((v) => !/verified/i.test(v.message)) && JSON.stringify(views.map((v) => v.message.includes('Matches'))) === '[true,false,false,false,false]', 'FC-4 nothing says verified, and only a match says Matches');

// #387: Check file now
const checkSrc = read('src/components/common/EvidenceFileCheck.tsx');
const offered = { serverBacked: true, archived: false, noOpenProgram: false };
assert(evidenceFileCheckOffered(offered), 'CF-1 offered for an open program of a server-backed organization');
assert(!evidenceFileCheckOffered({ ...offered, serverBacked: false }), 'CF-2 absent for a browser-only organization');
assert(!evidenceFileCheckOffered({ ...offered, archived: true }) && !evidenceFileCheckOffered({ ...offered, noOpenProgram: true }), 'CF-3 absent in an archived program, and when every program is archived');
assert(checkSrc.includes('if (!evidenceFileCheckOffered({') && checkSrc.includes('serverBacked: Boolean(currentTenant.serverBacked)') && checkSrc.includes('archived: Boolean(activeProgram?.archived)') && checkSrc.includes("noOpenProgram: programsStatus === 'ready' && activeProgram === null") && checkSrc.includes('})) return null;'), 'CF-4 the component renders nothing when the check is not offered');
assert(!checkSrc.includes('canEdit') && [vault, preview].every((s) => s.split('<EvidenceFileCheck').length === 2 && !/canEdit && \(?\s*<EvidenceFileCheck/.test(s)), 'CF-5 the vault row and the preview each show it once, for every role');
assert(checkSrc.includes('ApiClient.checkEvidenceFile(tenantId, fileId, programId)') && checkSrc.includes('sourceEvidenceId(item.id)') && [checkSrc, vault, preview].every((s) => !s.includes('verifyEvidenceIntegrity')), 'CF-6 the button uses checkEvidenceFile on the source file, never verifyEvidenceIntegrity');
const checkStates = [null, ...(['match', 'mismatch', 'missing', 'no_hash'] as const).map((result) => ({ result, checkedAt: '2026-12-22T10:00:00.000Z' }))].map((c) => evidenceFileCheckView(c, (iso) => iso));
assert(checkStates.map((v) => v.state).join() === 'failed,match,mismatch,missing,no_hash' && new Set(checkStates.map((v) => v.message)).size === 5 && checkStates.every((v) => checkSrc.includes(`  ${v.state}: { className:`)), 'CF-7 five states, each with its own sentence and its own tone', checkStates);
assert(new Set([...checkSrc.matchAll(/, Icon: (\w+) \}/g)].map((m) => m[1])).size === 5, 'CF-8 each state has its own icon, so colour is not the only signal');
assert(!/verif|shield|CheckCircle/i.test(checkSrc) && [...Object.values(EVIDENCE_FILE_CHECK_TEXT), evidenceStorageLine(true)].every((s) => !/verif/i.test(s)) && FALSE_CLAIMS.every((s) => !checkSrc.includes(s)), 'CF-9 no new text says verified, and there is no shield or check-mark badge');
assert(checkSrc.includes('run?.scope === scope ? run : null') && checkSrc.includes('}, [scope]);') && checkSrc.includes('if (seq !== runSeq.current) return;') && checkSrc.includes('`${programScopeKey(tenantId, programId)}|${fileId}`'), 'CF-10 a result is dropped when the tenant, program or file changes, also while a check runs');
assert(checkSrc.includes('if (busy) return;') && checkSrc.includes('aria-disabled={busy || undefined}') && !/\sdisabled=/.test(checkSrc) && !checkSrc.includes('.focus('), 'CF-11 one check at a time, and focus stays on the button');
assert(checkSrc.split('role="status"').length === 2 && !checkSrc.includes('role="alert"'), 'CF-12 one polite live region for the busy text and the result');
assert(/>\s*Check file now\s*<\/button>/.test(checkSrc) && checkSrc.includes('aria-label={`Check file now: ${item.name}`}'), 'CF-13 the label is exact and the accessible name says which file');
assert(['console.', 'localStorage', 'sessionStorage', 'indexedDB', 'dangerouslySetInnerHTML'].every((s) => !checkSrc.includes(s)), 'CF-14 nothing is logged or stored');
assert(preview.includes('{EVIDENCE_RECORD_TEXT.noHash}') && preview.includes('<EvidenceFileCheck item={previewEvidence} />') && vault.includes('<EvidenceFileCheck item={item}'), 'CF-15 the preview shows the check also for a file with no recorded SHA-256');

console.log('\n================================================================');
console.log(`📊 TEST RESULTS: ${passed} / ${total} TESTS PASSED (${Math.round((passed / total) * 100)}%)`);
console.log('================================================================\n');
process.exit(passed === total ? 0 : 1);
