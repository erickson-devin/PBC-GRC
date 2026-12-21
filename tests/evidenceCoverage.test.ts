import fs from 'fs';
import path from 'path';
import { evidenceCoverage } from '../src/data/evidenceCoverage';
import { getFrameworkControls } from '../src/data/frameworks/frameworkRegistry';
import { EVIDENCE_RECORD_TEXT, evidenceHashSummary, evidenceStorageBadge, evidenceStorageLine, evidenceUploadHint, evidenceUploadingText, recordedSha256 } from '../src/data/evidenceRecordView';

/** The Evidence Vault coverage tile: evidence counts only against the controls of the active program. No rendering. */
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
const outputs = [evidenceStorageBadge(true), evidenceStorageBadge(false), evidenceStorageLine(true), evidenceStorageLine(false), evidenceUploadHint(true, 100 * 1024 * 1024), evidenceUploadHint(false), evidenceUploadingText(true), evidenceUploadingText(false), evidenceHashSummary([{ fileHash: H }]), ...Object.values(EVIDENCE_RECORD_TEXT)];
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
assert(['evidenceHashSummary(state.evidenceIndex)', 'EVIDENCE_RECORD_TEXT.hashColumn', 'recordedSha256(item.fileHash)', 'evidenceStorageLine('].every((s) => vault.includes(s)) && !vault.includes('<Shield'), 'ER12 the vault shows the recorded hash and where files are kept, with no shield');
assert(['recordedSha256(ev.fileHash)', 'evidenceUploadHint(Boolean(currentTenant.serverBacked), storageConfig.maxUploadSizeBytes)', 'evidenceStorageBadge('].every((s) => modal.includes(s)) && !modal.includes('storageConfig.provider') && !modal.includes('ShieldCheck'), 'ER13 the control dialog shows the recorded hash, the real limit and where files are kept');
assert(['recordedSha256(previewEvidence.fileHash)', 'evidenceStorageBadge(serverBacked)'].every((s) => preview.includes(s)) && !preview.includes('CheckCircle2') && !preview.includes('<Shield'), 'ER14 the preview shows the recorded hash and where files are kept, with no check mark');

console.log('\n================================================================');
console.log(`📊 TEST RESULTS: ${passed} / ${total} TESTS PASSED (${Math.round((passed / total) * 100)}%)`);
console.log('================================================================\n');
process.exit(passed === total ? 0 : 1);
