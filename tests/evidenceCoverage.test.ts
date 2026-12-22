import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'fs';
import path from 'path';
import { ErrorNotice } from '../src/components/common/ErrorNotice';
import { evidenceCoverage } from '../src/data/evidenceCoverage';
import { getFrameworkControls } from '../src/data/frameworks/frameworkRegistry';
import { EVIDENCE_RECORD_TEXT, distinctEvidenceFiles, evidenceHashMismatch, evidenceHashSummary,evidenceHashText, evidenceStorageBadge, evidenceStorageLine, evidenceUploadHint, evidenceUploadingText, inheritedCopyId, inheritedCopyNote, isInheritedEvidenceCopy, recordedSha256, sourceEvidenceId } from '../src/data/evidenceRecordView';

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
const outputs = [evidenceStorageBadge(true), evidenceStorageBadge(false), evidenceStorageLine(true), evidenceStorageLine(false), evidenceUploadHint(true, 100 * 1024 * 1024), evidenceUploadHint(false), evidenceUploadingText(true), evidenceUploadingText(false), evidenceHashSummary([{ fileHash: H }]), inheritedCopyNote('AC.L1-3.1.1'), inheritedCopyNote(null), ...Object.values(EVIDENCE_RECORD_TEXT)];
assert(evidenceStorageBadge(true) === 'Stored on the server' && evidenceStorageBadge(false) === 'Kept in this browser', 'ER7 the badges name where the files are');
assert(evidenceStorageLine(true).startsWith("Files are stored on this organization's server") && evidenceStorageLine(false).startsWith('Files are kept in this browser only.') && [true, false].every((s) => evidenceStorageLine(s).endsWith('it does not re-check the files.')), 'ER7 the storage lines say where, and that the page does not re-check');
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
assert(times(vault, 'uploaded.hashMismatch === true') === 1 && times(modal, 'uploaded.hashMismatch === true') === 2 && [vault, modal].every((s) => times(s, '<ErrorNotice tone="warning"') === 1), 'HM7 every upload path of the vault and the control dialog shows the warning, once each');
assert([vault, modal].every((s) => !s.split('\n').some((line) => line.includes('console.') && line.includes('ismatch'))), 'HM8 no console line about a mismatch');

console.log('\n================================================================');
console.log(`📊 TEST RESULTS: ${passed} / ${total} TESTS PASSED (${Math.round((passed / total) * 100)}%)`);
console.log('================================================================\n');
process.exit(passed === total ? 0 : 1);
