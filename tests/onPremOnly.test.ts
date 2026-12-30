import fs from 'fs';
import os from 'os';
import path from 'path';
import { builtinModules } from 'module';
import { readAppVersion } from '../server/version';
import { assertStorageWritable } from '../server/evidence/storage';
import { logDetail } from '../server/ssp/logDetail';
import { DB_IMAGE_WORKFLOWS, SYNC_DB_IMAGE_COMMAND, composeDbImage as pinnedDbImage, syncDbImage, withDbImage } from '../scripts/syncDbImage';

/**
 * On-prem only guard (Phase 5.8). PBC-GRC is deployed on the customer's own hardware: local accounts, local disk,
 * PostgreSQL. This pure suite (no server, no port) fails if a cloud-provider code path, dependency, deploy script or
 * identifier creeps back into the repository, and it pins the network shape of docker-compose.yml.
 *
 * Part 1 scans code and config for removed-cloud tokens. It does not scan prose for vendor names in general: option catalogs
 * (the stack survey, Enclave Settings), guidance text and placeholder="e.g. …" examples may name a vendor. It does pin (#122)
 * that no SSP, export or handover DEFAULT names a cloud vendor: the customer states its own providers (empty value, an
 * example in the placeholder). Catalog content (below) is exempt because it must never be edited.
 * Part 2 reads docker-compose.yml textually (no YAML library).
 */
const root = process.cwd();
const rel = (p: string) => path.relative(root, p).replace(/\\/g, '/');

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

// ----------------------------------------------------------------------------- file walking

const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', '.venv', 'venv', '__pycache__', '.pytest_cache', 'build', 'coverage']);
const CODE_EXT = /\.(ts|tsx|js|mjs|cjs|json|sql|sh|ps1|css|html|yml|yaml)$/i;

function walk(dir: string, accept: (file: string) => boolean, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(path.join(dir, entry.name), accept, out);
    } else if (accept(path.join(dir, entry.name))) {
      out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

// Catalog content that describes customer environments and must never be edited: exempt from the whole scan.
const CATALOG_EXEMPT: Array<(r: string) => boolean> = [
  (r) => r.startsWith('src/data/frameworks/'),
  (r) => r.startsWith('src/data/stigs/'),
  (r) => r === 'src/data/cmmcLevel1Controls.ts',
  (r) => r === 'scripts/seed80053Objectives.ts',
  (r) => r.endsWith('.generated.json'),
];
const isCatalog = (r: string) => CATALOG_EXEMPT.some((f) => f(r));

const SELF = 'tests/onPremOnly.test.ts';
const files: string[] = [
  ...walk(path.join(root, 'server'), (f) => CODE_EXT.test(f)),
  ...walk(path.join(root, 'src'), (f) => CODE_EXT.test(f)),
  ...walk(path.join(root, 'scripts'), (f) => CODE_EXT.test(f)),
  ...walk(path.join(root, 'tests'), (f) => CODE_EXT.test(f)),
  ...walk(path.join(root, 'exporters'), (f) => /\.py$/i.test(f)),
  ...walk(path.join(root, '.github', 'workflows'), (f) => /\.ya?ml$/i.test(f)),
  ...['package.json', 'Dockerfile', 'docker-compose.yml', '.env.example', 'vite.config.ts'].map((f) => path.join(root, f)).filter((f) => fs.existsSync(f)),
]
  .filter((f) => rel(f) !== SELF)
  .filter((f) => !isCatalog(rel(f)));
const text = new Map(files.map((f) => [rel(f), fs.readFileSync(f, 'utf8')]));

// ----------------------------------------------------------------------------- Part 1: guard scan

console.log('--- Removed files ---');
for (const f of [
  'deploy-gcp.sh',
  'deploy-gcp.ps1',
  'cors.json',
  'src/config/firebase.ts',
  'src/config/devAuthToken.ts',
  'src/services/gcsService.ts',
  'src/data/schema.sql',
]) {
  assert(!fs.existsSync(path.join(root, f)), `${f} does not exist`);
}

console.log('\n--- Dependencies ---');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const REMOVED_DEPS = ['firebase', 'firebase-admin', '@google-cloud/storage'];
for (const block of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
  const names = Object.keys(pkg[block] ?? {});
  assert(REMOVED_DEPS.every((d) => !names.includes(d)), `package.json ${block} lists none of ${REMOVED_DEPS.join(', ')}`, names.filter((n) => REMOVED_DEPS.includes(n)));
}
const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
const lockKeys = Object.keys(lock.packages ?? {});
for (const d of REMOVED_DEPS) {
  assert(!lockKeys.includes(`node_modules/${d}`), `package-lock.json has no node_modules/${d}`);
}

console.log('\n--- Removed tokens (code and config only, never prose) ---');
// Case-insensitive tokens, exempt nowhere (catalog files are excluded from the scan entirely).
const TOKENS: Array<{ name: string; re: RegExp }> = [
  { name: 'firebase', re: /firebase/i },
  { name: '@google-cloud', re: /@google-cloud/i },
  { name: 'gcsService', re: /gcsService/i },
  { name: 'verifyIdToken', re: /verifyIdToken/i },
  { name: 'getSignedUrl', re: /getSignedUrl/i },
  { name: 'VITE_FIREBASE', re: /VITE_FIREBASE/i },
  { name: 'VITE_GCP', re: /VITE_GCP/i },
  { name: 'VITE_GCS', re: /VITE_GCS/i },
  { name: '/cloudsql/', re: /\/cloudsql\//i },
  { name: 'deploy-gcp', re: /deploy-gcp/i },
  { name: 'isLocalAuthMode', re: /isLocalAuthMode/i },
  { name: 'uploadFileToGcs', re: /uploadFileToGcs/i },
  { name: 'getAuthMode', re: /getAuthMode/i },
  // The removed server helper, as a call. Case-SENSITIVE and not preceded by an identifier character, so the client
  // function getStorageProvider() in src/data/audit/storageDriver.ts is not a hit.
  { name: 'storageProvider(', re: /(^|[^A-Za-z0-9_$])storageProvider\(/ },
];
for (const t of TOKENS) {
  const hits: string[] = [];
  for (const [file, body] of text) {
    body.split(/\r?\n/).forEach((line, i) => {
      if (t.re.test(line)) hits.push(`${file}:${i + 1}: ${line.trim().slice(0, 120)}`);
    });
  }
  assert(hits.length === 0, `no file contains ${t.name}`, hits.slice(0, 10));
}

// Legacy stored values: these names may still appear where old rows or types are described, nowhere else.
const LEGACY_EXEMPT: Array<{ token: string; re: RegExp; allowedIn: string[]; why: string }> = [
  { token: 'gcs_signed_url', re: /gcs_signed_url/i, allowedIn: ['src/types/cmmc.ts', 'server/db.ts'], why: 'type union of historic sync_status values; in-memory test emulator' },
  { token: 'gcs_synced', re: /gcs_synced/i, allowedIn: ['src/types/cmmc.ts', 'server/db.ts'], why: 'type union of historic sync_status values; in-memory test emulator' },
];
console.log('\n  Exemptions for legacy sync_status values (file -> token -> reason):');
for (const e of LEGACY_EXEMPT) console.log(`    ${e.allowedIn.join(', ')} -> ${e.token} -> ${e.why}`);
for (const e of LEGACY_EXEMPT) {
  const hits: string[] = [];
  for (const [file, body] of text) {
    if (e.allowedIn.includes(file)) continue;
    body.split(/\r?\n/).forEach((line, i) => {
      if (e.re.test(line)) hits.push(`${file}:${i + 1}: ${line.trim().slice(0, 120)}`);
    });
  }
  assert(hits.length === 0, `${e.token} appears only in ${e.allowedIn.join(' and ')}`, hits.slice(0, 10));
}

// The install never points at the vendor's hosted domain: URLs are built from the install's own origin. Only the legal
// text may carry a vendor URL; the sidebar's Photon link comes from VITE_PHOTON_URL (#93).
console.log('\n--- Vendor URLs ---');
const VENDOR_URL = /https?:\/\/[A-Za-z0-9.-]*pitchblackcyber\.com/i;
const VENDOR_URL_ALLOWED = ['src/components/common/LegalModal.tsx'];
{
  const hits: string[] = [];
  for (const [file, body] of text) {
    if (VENDOR_URL_ALLOWED.includes(file)) continue;
    body.split(/\r?\n/).forEach((line, i) => {
      if (VENDOR_URL.test(line)) hits.push(`${file}:${i + 1}: ${line.trim().slice(0, 120)}`);
    });
  }
  assert(hits.length === 0, `a pitchblackcyber.com URL appears only in ${VENDOR_URL_ALLOWED.join(' and ')}`, hits.slice(0, 10));
}

// The Photon link is opt-in: no built-in vendor URL in the sidebar.
{
  const sb = (text.get('src/components/layout/Sidebar.tsx') ?? '').replace(/\r\n/g, '\n');
  assert(sb.includes('VITE_PHOTON_URL'), 'Sidebar.tsx reads VITE_PHOTON_URL');
  assert(!/beta\.vpn|:8800/.test(sb), 'Sidebar.tsx has no built-in Photon host or port');
  assert(/\.\.\.\(photonUrl\s*\?/.test(sb), 'Sidebar.tsx adds the Photon item only when photonUrl is set');
}

// The Accretion modal has no fake sensor key: the endpoint is built from the install's own origin.
{
  const registry = (text.get('src/data/telemetry/assetRegistry.ts') ?? '').replace(/\r\n/g, '\n');
  const modal = (text.get('src/components/telemetry/AccretionIntegrationModal.tsx') ?? '').replace(/\r\n/g, '\n');
  assert(registry.length > 0 && !registry.includes('acc_live_sk_'), 'assetRegistry.ts generates no acc_live_sk_ key');
  assert(!registry.includes('pbc_accretion_cfg_v1_'), 'assetRegistry.ts keeps no pbc_accretion_cfg_v1_ browser config');
  assert(modal.length > 0 && !modal.includes('secretKey'), 'AccretionIntegrationModal.tsx has no secretKey');
  assert(modal.includes('discoveryEndpointUrl('), 'AccretionIntegrationModal.tsx builds the URL with discoveryEndpointUrl(');
  assert(modal.includes('/api/v1/vm/ingest'), 'AccretionIntegrationModal.tsx points scheduled pushes at /api/v1/vm/ingest');
}

console.log('\n  Whole-file exemptions (catalog content, never edited): src/data/frameworks/**, src/data/stigs/**, src/data/cmmcLevel1Controls.ts, scripts/seed80053Objectives.ts, *.generated.json');
assert(files.length > 100, 'the scan actually covered the repository', files.length);
assert(text.has('server/index.ts') && text.has('package.json') && text.has('docker-compose.yml') && text.has('Dockerfile') && text.has('.env.example'), 'the scan includes server, package.json, compose, Dockerfile and .env.example');
assert(![...text.keys()].some((k) => isCatalog(k)), 'no exempt catalog file was scanned');

// ----------------------------------------------------------------------------- Vendor defaults (#122)

console.log('\n--- Vendor defaults (#122) ---');
const VENDOR = /Microsoft|Google|Cloudflare|\bAWS\b|Amazon Web Services|Azure|Okta|\bGCS\b|\bGCP\b|Cloud SQL|Firebase|GCC High|Entra|CrowdStrike|Intune|Splunk/;
// A string literal that follows `||` or `??` (a fallback), or that is the value of an SSP / boundary / content field.
const FALLBACK_LITERAL = /(?:\|\||\?\?)\s*[`'"]([^`'"]*)/g;
const FIELD_LITERAL = /\b(?:cloudServiceProviders|systemEnvironment|boundaryDescription|systemBoundaryScope|boundarySummary|content)\s*:\s*[`'"]([^`'"]*)/g;
function vendorDefaults(body: string): string[] {
  const src = body.replace(/\r\n/g, '\n');
  const found: string[] = [];
  for (const re of [FALLBACK_LITERAL, FIELD_LITERAL]) {
    for (const m of src.matchAll(re)) found.push(m[1]);
  }
  return found.filter((s) => VENDOR.test(s)).map((s) => s.trim().slice(0, 80));
}
assert(vendorDefaults("x || 'Google Cloud Platform, Microsoft 365.'").length === 1, 'helper: a vendor fallback literal is found');
assert(vendorDefaults('{text ||\n  `The boundary includes Microsoft 365 services`}').length === 1, 'helper: a vendor fallback template on the next line is found');
assert(vendorDefaults("cloudServiceProviders: 'AWS GovCloud'").length === 1, 'helper: a vendor field literal is found');
assert(vendorDefaults('placeholder="e.g. Microsoft 365 GCC High (leave empty if none)"').length === 0, 'helper: a placeholder example is not a default');
assert(vendorDefaults("name: 'Microsoft Entra ID (Commercial)'").length === 0, 'helper: an option catalog entry is not a default');
assert(vendorDefaults("cloudServiceProviders: meta.cloudServiceProviders || ''").length === 0, 'helper: an empty default is clean');

const DEFAULT_SCOPE = (k: string) =>
  k.startsWith('src/components/') || k.startsWith('src/data/reports/') || k.startsWith('src/data/storage/') || k === 'src/data/onboardingDefaults.ts';
{
  const offenders: string[] = [];
  for (const [k, body] of text) {
    if (!DEFAULT_SCOPE(k)) continue;
    for (const lit of vendorDefaults(body)) offenders.push(`${k}: ${lit}`);
  }
  assert(offenders.length === 0, 'S122-1: no SSP, export or handover default names a cloud vendor', offenders);
}
{
  const offenders: string[] = [];
  for (const [k, body] of text) {
    if (!k.startsWith('src/data/reports/') && !k.startsWith('src/data/storage/')) continue;
    body.replace(/\r\n/g, '\n').split('\n').forEach((line, i) => { if (VENDOR.test(line)) offenders.push(`${k}:${i + 1}`); });
  }
  assert(offenders.length === 0, 'S122-2: no line of the report compilers or storage engines names a vendor', offenders);
}
const T122 = ['src/components/reports/ArtifactExportModal.tsx', 'src/data/reports/documentCompilers.ts', 'src/data/storage/offboardingEngine.ts', 'src/components/settings/EnclaveSettings.tsx'];
assert(T122.every((k) => text.has(k)), 'S122-3: the scan includes the four #122 target files');
{
  const modal122 = text.get('src/components/reports/ArtifactExportModal.tsx') ?? '';
  const off122 = text.get('src/data/storage/offboardingEngine.ts') ?? '';
  const dc122 = text.get('src/data/reports/documentCompilers.ts') ?? '';
  assert(modal122.includes("cloudServiceProviders: meta.cloudServiceProviders || '',") && modal122.includes("systemEnvironment: meta.systemEnvironment || '',"), 'S122-4: the export form starts with an empty provider list and environment');
  assert(off122.includes("cloudServiceProviders: sspMeta?.cloudServiceProviders || '',"), 'S122-4: the handover package reads the SSP provider list and states none of its own');
  assert(dc122.includes('|| NO_CSP_RECORDED'), 'S122-4: the SSP section 1.3 falls back to NO_CSP_RECORDED');
}

// ----------------------------------------------------------------------------- Invented values (#151)

console.log('\n--- Invented values (#151) ---');
const INVENTED_151 = ['Pitch Black Cyber Enclave', 'Pitch Black Cyber Cloud Services', 'Pitch Black Cyber GRC Engine', 'Pitch Black Cyber Super Admin', 'Health Technologies Group', 'Defense Contracting Information Network', 'Enterprise SaaS Multi-Tenant Platform', 'Electronic Health Data Enclave', 'Defense Industrial Base Contractor', 'Corporate Operations Enclave', '99.95%', 'uptime availability', 'encrypted at rest using AES-256', 'reviewed bi-weekly', 'reviewed monthly', 'Third-Party Compliance Assessor', 'Third-Party Healthcare Compliance Assessor', 'AICPA Certified CPA Firm', 'Lead Information System Owner', 'operations and compliance boundary', 'Organization Enclave', 'Lead Compliance Assessor', 'Compliance & Audit Assessment Team', 'The system boundary encompasses', 'The ePHI boundary encompasses', 'automated continuous checks verified', 'Defense Enclave Organization', 'CAGE-DEF', 'Boundary Enclave', 'Information System Security Manager', 'Security Engineering Lead', 'HIPAA Compliance Officer', '$4,200 estimated', '$10,500 estimated', 'continuously enforced through automated integration', 'hardware destruction'];
function fallback151(body: string): string[] {
  const src = body.replace(/\r\n/g, '\n');
  const found: string[] = [];
  for (const re of [FALLBACK_LITERAL, FIELD_LITERAL]) {
    for (const m of src.matchAll(re)) found.push(m[1]);
  }
  return found.filter((s) => INVENTED_151.some((lit) => s.includes(lit))).map((s) => s.trim().slice(0, 80));
}
assert(fallback151("x || 'Health Technologies Group'").length === 1, 'S151-19 helper: an invented fallback literal is found');
assert(fallback151('placeholder="e.g. Corporate Operations Enclave (COE)"').length === 0, 'S151-19 helper: a placeholder example is not a default');
{
  const offenders: string[] = [];
  for (const [k, body] of text) {
    if (!k.startsWith('src/data/reports/') && !k.startsWith('src/data/storage/')) continue;
    body.replace(/\r\n/g, '\n').split('\n').forEach((line, i) => { if (INVENTED_151.some((lit) => line.includes(lit))) offenders.push(`${k}:${i + 1}`); });
  }
  assert(offenders.length === 0, 'S151-20: no line of the report compilers or storage engines carries an invented literal', offenders);
}
{
  const offenders: string[] = [];
  for (const [k, body] of text) {
    if (!DEFAULT_SCOPE(k) && k !== 'src/services/storageService.ts') continue;
    for (const lit of fallback151(body)) offenders.push(`${k}: ${lit}`);
  }
  assert(offenders.length === 0, 'S151-21: no fallback or field default in a component, report, storage engine or storageService is an invented value', offenders);
}
{
  const ss151 = (text.get('src/services/storageService.ts') ?? '').replace(/\r\n/g, '\n');
  const defaults151 = ss151.slice(ss151.indexOf('export function createDefaultSspMetadata('), ss151.indexOf('export function createInitialState('));
  assert(defaults151.includes("authorName: '',") && !defaults151.includes('Compliance & Audit Assessment Team'), 'S151-22 a new tenant\'s SSP metadata has no author');
}
{
  const norm151 = (k: string) => (text.get(k) ?? '').replace(/\r\n/g, '\n');
  const dc151 = norm151('src/data/reports/documentCompilers.ts');
  const modal151 = norm151('src/components/reports/ArtifactExportModal.tsx');
  const off151 = norm151('src/data/storage/offboardingEngine.ts');
  const ret151 = norm151('src/data/storage/retentionPolicy.ts');
  assert(['|| NO_BOUNDARY_RECORDED', '|| NO_ORGANIZATION_RECORDED', '|| NO_SYSTEM_NAME_RECORDED', 'NO_SERVICE_COMMITMENTS_RECORDED'].every((s) => dc151.includes(s)), 'S151-23 the compilers fall back to the not-recorded constants');
  assert(modal151.includes("organizationName: meta.organizationName || currentTenant.name || '',") && modal151.includes("primaryAssessor: meta.authorName || '',"), 'S151-23 the export form starts with no invented organization or assessor');
  assert(off151.includes("primaryAssessor: sspMeta?.authorName || '',"), 'S151-23 the handover package states no assessor of its own');
  assert(ret151.includes('params.systemName || NOT_RECORDED'), 'S151-23 the certificate says not recorded for a missing system name');
}
{
  const need151 = ['src/data/reports/documentDefaults.ts', 'src/data/reports/documentCompilers.ts', 'src/data/reports/reportExporters.ts', 'src/data/reports/policyDocumentGenerator.ts', 'src/data/storage/offboardingEngine.ts', 'src/data/storage/retentionPolicy.ts', 'src/components/reports/ArtifactExportModal.tsx', 'src/components/ssp/SSPBuilder.tsx'];
  assert(need151.every((k) => text.has(k)), 'S151-24 the scan includes the #151 target files');
}

// ----------------------------------------------------------------------------- Documents state only what is recorded (#196 #197 #198 #200)

console.log('\n--- Documents honesty (#196 to #200) ---');
{
  const offenders: string[] = [];
  const dated: string[] = [];
  for (const [k, body] of text) {
    if (!k.startsWith('src/data/reports/') && !k.startsWith('src/data/storage/')) continue;
    const src = body.replace(/\r\n/g, '\n');
    src.split('\n').forEach((line, i) => { if (/responsibleRole\s*\|\|\s*['"`]/.test(line)) offenders.push(`${k}:${i + 1}`); });
    if (src.includes('addDaysToDate')) dated.push(k);
  }
  assert(offenders.length === 0, 'S198-6: no report compiler or storage engine falls back to an invented responsible role', offenders);
  assert(dated.length === 0, 'S198-6: no report compiler or storage engine computes a due date', dated);
  const ret198 = (text.get('src/data/storage/retentionPolicy.ts') ?? '').replace(/\r\n/g, '\n');
  assert(!ret198.includes(': 17;'), 'S198-7: the destruction certificate counts no invented controls');
  const pol200 = (text.get('src/data/reports/policyDocumentGenerator.ts') ?? '').replace(/\r\n/g, '\n');
  assert(pol200.includes('NO_STACK_PROFILE_RECORDED') && !pol200.includes('ENTRA_ID_COMMERCIAL'), 'S200-4: the policy generator invents no Microsoft stack');
  const SUFFIXES_197 = ['(Signature on Record)', '(Attested)', '(Approved)', '(Concurred)', '(Signed)', '(Verified)'];
  const suffixed: string[] = [];
  for (const [k, body] of text) {
    if (!k.startsWith('src/data/reports/')) continue;
    body.replace(/\r\n/g, '\n').split('\n').forEach((line, i) => { if (SUFFIXES_197.some((s) => line.includes(s))) suffixed.push(`${k}:${i + 1}`); });
  }
  assert(suffixed.length === 0, 'S197-5: no report line appends a signature or approval suffix to a name', suffixed);
}
{
  const m = (text.get('src/components/reports/ArtifactExportModal.tsx') ?? '').replace(/\r\n/g, '\n');
  assert(m.includes("import { getExportGaps } from '../../data/reports/exportReadiness';") && m.includes('getExportGaps(selectedDocType, formData, { profile: sspProfile.profile, framework: activeFramework, inventory: sspInventory.completenessInput, documents: sspDocs.completenessInput })'), 'S151-25 the export modal lists the gaps of the selected document');
  const region = m.slice(m.indexOf('data-testid="export-readiness"'), m.indexOf('{/* Modal Bottom Action Footer */}'));
  assert(region.length > 0 && m.includes('<div role="status" data-testid="export-readiness"'), 'S151-26 the readiness checklist is a status region above the footer');
  assert(!region.includes('formData.') && !region.includes('disabled='), 'S151-27 the checklist never echoes a value and never disables an export');
  assert(region.includes('(optional for this document)') && region.includes('(required)') && region.includes('All recorded values are present.'), 'S151-28 advisory and required gaps differ in text, not only colour');
  assert(m.includes("setActiveTab('metadata');") && m.includes('document.getElementById(metaId(pendingFocusField))'), 'S151-29 a gap opens Boundary Metadata and focuses its input');
  const fields151 = ['systemName', 'organizationName', 'systemOwner', 'primaryAssessor', 'boundaryDescription', 'cageCode', 'samStatus', 'serviceCommitments'];
  const missing151 = fields151.filter((f) => !m.includes(`htmlFor={metaId('${f}')}`) || !m.includes(`id={metaId('${f}')}`));
  assert(missing151.length === 0, 'S151-30 every field getExportGaps can report has a labelled input with an id', missing151);
  assert(m.includes("serviceCommitments: meta.serviceCommitments || '',") && m.includes('serviceCommitments: formData.serviceCommitments'), 'S199-5 the export form loads and saves the service commitments');
  const saveBlock = m.slice(m.indexOf('const handleSaveMetadata'), m.indexOf('// Dynamic Live Document Compilation'));
  assert(saveBlock.length > 0 && m.includes('readOnly') && !saveBlock.includes('systemOwner:') && m.includes('openSspSection('), 'S151-31 the export form shows the system owner read-only, never saves it, and opens the SSP builder for a profile gap');
}

// ----------------------------------------------------------------------------- Verification claims with nothing behind them (#277)

console.log('\n--- Unbacked verification claims (#277) ---');
{
  const UNBACKED_277 = ['Telemetry Verified', 'SCAP Scan Finding', 'Scan Finding: PASS', 'continuous telemetry finding'];
  const offenders: string[] = [];
  for (const [k, body] of text) {
    if (!k.startsWith('src/')) continue;
    body.replace(/\r\n/g, '\n').split('\n').forEach((line, i) => { if (UNBACKED_277.some((lit) => line.includes(lit))) offenders.push(`${k}:${i + 1}`); });
  }
  assert(offenders.length === 0, 'S277-1: no screen claims a telemetry verification or a scan result it does not have', offenders);
  const oc277 = (text.get('src/components/matrix/ObjectiveChecklist.tsx') ?? '').replace(/\r\n/g, '\n');
  assert(oc277.length > 0 && !oc277.includes('isAutoVerifiedByTelemetry') && !oc277.includes('getStigRulesForControl') && !oc277.includes('CCE: '), 'S277-2: the objective checklist reads no telemetry flag, matches no STIG rule by letter and labels no rule id a CCE');
  assert(oc277.includes('SCAP rule (reference): {obj.scapRuleId}'), 'S277-3: a mapped SCAP rule is shown as a reference');
}

console.log('\n--- Evidence hash wording in the legal text (#385) ---');
{
  const legal385 = (text.get('src/components/common/LegalModal.tsx') ?? '').replace(/\r\n/g, '\n');
  const policy385 = fs.readFileSync(path.join(root, 'docs/PRIVACY_POLICY.md'), 'utf8').replace(/\r\n/g, '\n').replace(/\*\*/g, '');
  const OLD_385 = ['hashed client-side', 'verified upon retrieval'];
  const offenders = [...text].filter(([k, body]) => k.startsWith('src/') && OLD_385.some((s) => body.includes(s))).map(([k]) => k);
  assert(offenders.length === 0 && OLD_385.every((s) => !policy385.includes(s)), 'S385-1: no screen and no privacy policy says files are hashed client-side or verified upon retrieval', offenders);
  assert([legal385, policy385].every((s) => !s.includes('Cryptographic Evidence Integrity') && !s.includes('to prevent tampering')), 'S385-2: the old heading and the tampering claim are gone');
  const NEW_385 = [
    'Evidence File Hashes: For an organization kept on the on-premises server, the server computes the SHA-256 of each evidence file it receives and records it with the file. The server can check a stored file against its recorded SHA-256 when a user asks for it. Opening or downloading a file does not run that check.',
    "Organizations Kept Only in a Browser: Evidence files stay in that browser unless the organization is moved to the server. The browser records a file's SHA-256 only when the page is opened over HTTPS, or as localhost on the computer that runs PBC-GRC; otherwise none is recorded. The check on request is not available for these files.",
  ];
  assert(NEW_385.every((s) => legal385.includes(s) && policy385.includes(s)), 'S385-3: the Legal Center and docs/PRIVACY_POLICY.md carry the same signed-off wording', NEW_385.filter((s) => !legal385.includes(s) || !policy385.includes(s)).map((s) => s.slice(0, 40)));
}

console.log('\n--- MFA, TLS and evidence wording in the legal text (#411) ---');
{
  const legal411 = (text.get('src/components/common/LegalModal.tsx') ?? '').replace(/\r\n/g, '\n');
  const policy411 = fs.readFileSync(path.join(root, 'docs/PRIVACY_POLICY.md'), 'utf8').replace(/\r\n/g, '\n').replace(/\*\*/g, '');
  const both411 = [legal411, policy411];
  const OLD_411 = ['multi-factor authentication within the platform is planned', 'all data in transit is encrypted', 'cryptographic evidence vault', 'cryptographic verification'];
  const left411 = OLD_411.filter((s) => both411.some((t) => t.toLowerCase().includes(s)));
  assert(legal411.length > 0 && left411.length === 0, 'S411-1: the Legal Center and the privacy policy no longer say MFA is planned, all traffic is encrypted, or evidence is verified cryptographically', left411);
  const NEW_411 = [
    'local password accounts (accounts lock after repeated failed attempts) and time-based one-time-password multi-factor authentication, which the operator can require for every account or for privileged accounts.',
    'Encryption in Transit & at Rest: When the installation is served over HTTPS with the supplied nginx configuration, data in transit between a browser and the installation is encrypted using TLS 1.3. The operator can require HTTPS; plain-HTTP requests are then refused or redirected, except the health check.',
    'System Security Plan (SSP) authoring tools, and evidence vault management to Defense Industrial Base',
    'strict tenant isolation, recorded evidence hashes, and minimal data collection.',
  ];
  const missing411 = NEW_411.filter((s) => both411.some((t) => !t.includes(s))).map((s) => s.slice(0, 40));
  assert(missing411.length === 0, 'S411-2: both documents carry the same signed-off wording', missing411);
  assert(legal411.includes("protected at rest by the customer's volume encryption.") && policy411.includes("encryption at rest is provided by the customer's disk or volume encryption"), 'S411-3: each document keeps its at-rest sentence');

  // #415, #417: the product is installed on the customer's infrastructure, so the vendor purges nothing and hosts nothing
  const OLD_415 = ['5220', '800-88', 'days of subscription termination', 'permanently purged', 'software-as-a-service', 'saas', 'immutable', 'user agent', 'diagnostic telemetry necessary', 'ip addresses', 'we retain your', 'designed for federal contract information (fci) and'];
  const terms415 = fs.readFileSync(path.join(root, 'docs/TERMS_OF_SERVICE.md'), 'utf8').replace(/\r\n/g, '\n').replace(/\*\*/g, '');
  const left415 = OLD_415.filter((s) => [...both411, terms415].some((t) => t.toLowerCase().includes(s)));
  assert(left415.length === 0, 'S415-1: no purge standard, hosted-service wording, immutable-log claim or unrecorded log field is left in the legal text', left415);
  const NEW_415 = [
    "While the Software Is in Use: Tenant configuration, compliance narratives and evidence files are kept on the customer's own infrastructure for as long as the customer keeps them there. Pitch Black Cyber holds no copy.",
    "Upon Contract Termination: The customer operates the installation and holds its data. Pitch Black Cyber has no access to it and cannot delete it. Removing the database, the evidence files and any backups at the end of a contract is the customer's own action on its own servers and storage. The software does not overwrite or sanitize storage media.",
    "Audit Logs: Timestamps and acting accounts of control modifications, evidence uploads and other recorded actions, kept in the installation's audit records. The server log records the network address of failed sign-in attempts. No diagnostic telemetry is sent to Pitch Black Cyber.",
  ];
  const missing415 = NEW_415.filter((s) => both411.some((t) => !t.includes(s))).map((s) => s.slice(0, 40));
  assert(missing415.length === 0, 'S415-2: both documents carry the same retention and audit-log wording', missing415);
  assert(legal411.includes("software installed on the customer's own infrastructure.") && legal411.includes('Controlled Unclassified Information (CUI) kept on the customer') && legal411.includes('software license agreement') && legal411.includes('5. Maintaining audit records and detecting unauthorized access.') && policy411.includes('To maintain audit records, prevent unauthorized access'), 'S415-3: the Legal Center describes installed software that handles CUI, and neither document calls its logs immutable');
}

// ----------------------------------------------------------------------------- Part 2: container and config shape

console.log('\n--- docker-compose.yml ---');
const composeRaw = fs.readFileSync(path.join(root, 'docker-compose.yml'), 'utf8').split(/\r?\n/);
const compose = composeRaw.filter((l) => !/^\s*#/.test(l));

interface Service {
  name: string;
  lines: string[];
}
const services: Service[] = [];
{
  let inServices = false;
  let cur: Service | null = null;
  for (const line of compose) {
    if (/^\S/.test(line)) {
      inServices = /^services:\s*$/.test(line);
      cur = null;
      continue;
    }
    if (!inServices) continue;
    const m = /^ {2}([A-Za-z0-9_.-]+):\s*$/.exec(line);
    if (m) {
      cur = { name: m[1], lines: [] };
      services.push(cur);
    } else if (cur) {
      cur.lines.push(line);
    }
  }
}

/** Items of a 4-space-indented list section (`ports:`, `volumes:`) in a service. */
function listOf(svc: Service, key: string): string[] {
  const out: string[] = [];
  let inList = false;
  for (const line of svc.lines) {
    if (/^ {4}\S/.test(line)) {
      inList = new RegExp(`^ {4}${key}:\\s*$`).test(line);
      continue;
    }
    if (inList) {
      const m = /^\s+-\s*(.*?)\s*$/.exec(line);
      if (m) out.push(m[1].replace(/^["']|["']$/g, ''));
    }
  }
  return out;
}
/** Keys of a 4-space-indented mapping section (`environment:`) in a service. */
function mapOf(svc: Service, key: string): Record<string, string> {
  const out: Record<string, string> = {};
  let inMap = false;
  for (const line of svc.lines) {
    if (/^ {4}\S/.test(line)) {
      inMap = new RegExp(`^ {4}${key}:\\s*$`).test(line);
      continue;
    }
    if (inMap) {
      const m = /^ {6}([A-Za-z0-9_]+):\s*(.*?)\s*$/.exec(line);
      if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
  return out;
}

const APP = 'singularity-app';
const app = services.find((s) => s.name === APP);
assert(services.length >= 3 && !!app, 'compose declares the database, the app and the optional ollama service', services.map((s) => s.name));
for (const svc of services.filter((s) => s.name !== APP)) {
  const ports = listOf(svc, 'ports');
  assert(ports.every((p) => p.startsWith('127.0.0.1:')), `${svc.name}: every published port is bound to 127.0.0.1 (or none is published)`, ports);
}
const db = services.find((s) => s.name === 'singularity-db');
assert(!!db && listOf(db, 'ports').length === 1, 'singularity-db publishes exactly one port, on localhost', db && listOf(db, 'ports'));
const ollama = services.find((s) => s.name === 'ollama');
assert(!!ollama && listOf(ollama, 'ports').length === 0, 'ollama publishes no port');
if (app) {
  const ports = listOf(app, 'ports');
  assert(ports.length === 1 && ports[0] === '${APP_PUBLISH_ADDRESS:-0.0.0.0}:${APP_PORT:-3000}:3000', 'the app publishes exactly "${APP_PUBLISH_ADDRESS:-0.0.0.0}:${APP_PORT:-3000}:3000" (APP_PUBLISH_ADDRESS=127.0.0.1 behind a TLS proxy)', ports);
  const env = mapOf(app, 'environment');
  assert('ALLOW_TENANT_CREATION' in env && 'LOCAL_AUTH_TOKEN_TTL_SECONDS' in env, 'app environment passes ALLOW_TENANT_CREATION and LOCAL_AUTH_TOKEN_TTL_SECONDS through', Object.keys(env));
  assert(!app.lines.some((l) => /^\s+disable:\s*true\b/.test(l)), 'the app service does not disable the image healthcheck');
  assert(app.lines.some((l) => /^ {4}mem_limit:\s*\$\{APP_MEMORY_LIMIT:-\d+g\}\s*$/.test(l)), 'the app service has a memory ceiling that APP_MEMORY_LIMIT overrides (#473)');
  assert(/^# APP_MEMORY_LIMIT=\d+g\s*$/m.test(fs.readFileSync(path.join(root, '.env.example'), 'utf8')), '.env.example documents APP_MEMORY_LIMIT');
  assert(app.lines.some((l) => /^ {4}logging:\s*$/.test(l)) && /max-size/.test(app.lines.join('\n')), 'the app service rotates its container logs (logging with max-size)');
  assert(env.APP_BIND_ADDRESS === '${APP_BIND_ADDRESS:-0.0.0.0}', 'app environment: APP_BIND_ADDRESS: ${APP_BIND_ADDRESS:-0.0.0.0}', env.APP_BIND_ADDRESS);
  assert(env.AUTH_MODE === 'local', 'app environment: AUTH_MODE: local', env.AUTH_MODE);
  assert(!('APP_PORT' in env), 'app environment has no APP_PORT key (the container always listens on 3000)');
  assert(env.MFA_REQUIRED === '${MFA_REQUIRED:-}', 'app environment: MFA_REQUIRED: ${MFA_REQUIRED:-} (empty means the default, all)', env.MFA_REQUIRED);
  assert(env.MFA_ENCRYPTION_KEY === '${MFA_ENCRYPTION_KEY:-}', 'app environment: MFA_ENCRYPTION_KEY: ${MFA_ENCRYPTION_KEY:-} (optional)', env.MFA_ENCRYPTION_KEY);
  assert(env.SESSION_IDLE_MINUTES === '${SESSION_IDLE_MINUTES:-}', 'app environment: SESSION_IDLE_MINUTES: ${SESSION_IDLE_MINUTES:-} (empty means the default, 15)', env.SESSION_IDLE_MINUTES);
  assert(env.ACCOUNT_EVENT_RETENTION_DAYS === '${ACCOUNT_EVENT_RETENTION_DAYS:-}', 'app environment: ACCOUNT_EVENT_RETENTION_DAYS: ${ACCOUNT_EVENT_RETENTION_DAYS:-} (empty means the default, 1095)', env.ACCOUNT_EVENT_RETENTION_DAYS);
  assert(env.ACCOUNT_DORMANT_DAYS === '${ACCOUNT_DORMANT_DAYS:-}', 'app environment: ACCOUNT_DORMANT_DAYS: ${ACCOUNT_DORMANT_DAYS:-} (empty means the default, 90)', env.ACCOUNT_DORMANT_DAYS);
  assert(env.REQUIRE_TLS === '${REQUIRE_TLS:-}', 'app environment: REQUIRE_TLS: ${REQUIRE_TLS:-} (empty means off)', env.REQUIRE_TLS);
  assert(env.VM_WARN_ONLY_SEVERITIES === '${VM_WARN_ONLY_SEVERITIES:-}' && env.VM_GRACE_DAYS === '${VM_GRACE_DAYS:-}' && env.VM_SLA_DAYS_LOW === '${VM_SLA_DAYS_LOW:-}', 'app environment: VM_WARN_ONLY_SEVERITIES and VM_GRACE_DAYS are passed through like the VM_SLA_DAYS_* lines (empty means the default, #268)', [env.VM_WARN_ONLY_SEVERITIES, env.VM_GRACE_DAYS]);
  assert(!('GOOGLE_APPLICATION_CREDENTIALS' in env) && Object.keys(env).every((k) => !/^(GOOGLE_|GCP_|GCS_|FIREBASE_)/i.test(k)), 'app environment has no cloud-provider variables', Object.keys(env));
}
assert(services.every((s) => s.lines.some((l) => /^ {4}logging:\s*$/.test(l)) && /max-size/.test(s.lines.join('\n'))), 'every service rotates its container logs (logging with max-size)', services.filter((s) => !s.lines.some((l) => /^ {4}logging:\s*$/.test(l))).map((s) => s.name));
assert(compose.some((l) => /^\s+-?\s*subnet:\s*172\.30\.0\.0\/24\s*$/.test(l)), 'the bridge network pins subnet 172.30.0.0/24 (a stable TRUST_PROXY address for a host proxy)');
assert(!compose.some((l) => /network_mode\s*:\s*["']?host/.test(l)), 'no service uses network_mode: host');
assert(!!db && listOf(db, 'volumes').some((v) => v.startsWith('${INITDB_DIR:-./docker/postgres}:')), 'the db init mount uses ${INITDB_DIR:-./docker/postgres}', db && listOf(db, 'volumes'));
assert(!!db && listOf(db, 'volumes').some((v) => v.startsWith('${DB_DATA_DIR:-postgres_data}:/var/lib/postgresql/data')), 'the db data volume is ${DB_DATA_DIR:-postgres_data} (host path on Unraid, named volume elsewhere)', db && listOf(db, 'volumes'));
assert(!!app && listOf(app, 'volumes').some((v) => v.startsWith('${EVIDENCE_DIR:-./data/evidence}:/app/data/evidence')), 'the evidence vault mount is ${EVIDENCE_DIR:-./data/evidence}', app && listOf(app, 'volumes'));
assert(!!ollama && listOf(ollama, 'volumes').some((v) => v.startsWith('${OLLAMA_MODELS_DIR:-ollama-models}:/root/.ollama')), 'the ollama model store is ${OLLAMA_MODELS_DIR:-ollama-models}', ollama && listOf(ollama, 'volumes'));
assert(!compose.some((l) => /\/mnt\//.test(l)), 'no host-specific /mnt path is hard-coded outside comments (Unraid values live in .env)', compose.filter((l) => /\/mnt\//.test(l)));

console.log('\n--- Dockerfile and .env.example ---');
const dockerfile = fs.readFileSync(path.join(root, 'Dockerfile'), 'utf8');
assert(!/GOOGLE_/.test(dockerfile), 'Dockerfile has no GOOGLE_ variable');
const healthcheck = dockerfile.split(/\r?\n/).filter((l) => !/^\s*#/.test(l)).join('\n').match(/HEALTHCHECK[\s\S]*?(?:\n(?=[A-Z]+\s)|$)/);
assert(!!healthcheck && /\/api\/v1\/health\b/.test(healthcheck[0]), 'the Dockerfile HEALTHCHECK targets /api/v1/health', healthcheck && healthcheck[0]);
assert(!!healthcheck && /127\.0\.0\.1:3000/.test(healthcheck[0]) && !/localhost/.test(healthcheck[0]), 'the Dockerfile HEALTHCHECK uses 127.0.0.1:3000 (localhost may resolve to IPv6 against an IPv4 bind)', healthcheck && healthcheck[0]);
// Global tsx installs in a Dockerfile: the pinned version, or null for an unpinned install. Comments are ignored.
function globalTsxPins(text: string): (string | null)[] {
  const code = text.split(/\r?\n/).filter((l) => !/^\s*#/.test(l)).join('\n');
  return [...code.matchAll(/npm\s+(?:install|i)\s+(?:-g|--global)\s+tsx(?:@(\S+))?(?=\s|$)/g)].map((m) => m[1] ?? null);
}
assert(JSON.stringify(globalTsxPins('RUN npm install -g tsx\n')) === '[null]', 'globalTsxPins reports an unpinned install as null');
assert(JSON.stringify(globalTsxPins('RUN npm install -g tsx@4.23.13\r\n')) === '["4.23.13"]', 'globalTsxPins reads a pinned version from a CRLF line');
assert(globalTsxPins('# RUN npm install -g tsx\n').length === 0, 'globalTsxPins ignores a commented-out install');
// The Dockerfile has no global npm install: tsx (and its esbuild) is a production dependency installed from package-lock.json.
const dockerCode = dockerfile.split(/\r?\n/).filter((l) => !/^\s*#/.test(l));
const runnerStart = dockerCode.findIndex((l) => /^FROM\s+\S+\s+AS\s+runner\s*$/i.test(l));
const runner = runnerStart < 0 ? [] : dockerCode.slice(runnerStart + 1);
function globalNpmInstalls(text: string): number {
  const code = text.split(/\r?\n/).filter((l) => !/^\s*#/.test(l)).join('\n');
  return (code.match(/npm\s+(?:install|i)\s+(?:-g|--global)\b/g) ?? []).length;
}
assert(globalTsxPins(dockerfile).length === 0, 'the Dockerfile does not install tsx globally', globalTsxPins(dockerfile));
assert(globalNpmInstalls('RUN npm i --global esbuild\n') === 1 && globalNpmInstalls('# RUN npm install -g x\n') === 0 && globalNpmInstalls(dockerfile) === 0, 'the Dockerfile has no global npm install of anything');
assert(/^CMD \["node_modules\/\.bin\/tsx", "server\/index\.ts"\]\s*$/m.test(dockerfile) && !/^CMD \["tsx",/m.test(dockerfile), 'the Dockerfile starts the server with the tsx from node_modules');
assert(dockerCode.filter((l) => /^CMD\s/.test(l)).length === 1 && !dockerCode.some((l) => /^ENTRYPOINT\s/.test(l)), 'the Dockerfile has exactly one CMD and no ENTRYPOINT');
{
  // Proprietary licence and third-party notices
  const licence = fs.readFileSync(path.join(root, 'LICENSE'), 'utf8');
  const pkgJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { license?: string; private?: boolean };
  assert(/PROPRIETARY AND CONFIDENTIAL/.test(licence) && /Pitch Black Cyber, LLC/.test(licence) && /All rights reserved/.test(licence), 'LICENSE declares the software proprietary to Pitch Black Cyber, LLC');
  assert(fs.readFileSync(path.join(root, 'exporters/pbc-vm-exporter/LICENSE'), 'utf8') === licence, 'the exporter carries the same LICENSE');
  assert(pkgJson.license === 'UNLICENSED' && pkgJson.private === true, 'package.json is private and "UNLICENSED" (npm: proprietary)', pkgJson.license);
  assert(/License :: Other\/Proprietary License/.test(fs.readFileSync(path.join(root, 'exporters/pbc-vm-exporter/pyproject.toml'), 'utf8')), 'the exporter is classified as proprietary');
  assert(dockerCode.some((l) => /^COPY --from=builder \/app\/LICENSE \.\/LICENSE\s*$/.test(l)) && dockerCode.some((l) => /^RUN node_modules\/\.bin\/tsx scripts\/generateThirdPartyNotices\.ts --out \/app\/THIRD_PARTY_NOTICES\.txt\s*$/.test(l)), 'the image carries LICENSE and generates THIRD_PARTY_NOTICES.txt at build time');
  const notices = await import('../scripts/generateThirdPartyNotices');
  const pkgs = notices.collectPackages(root);
  const refused = pkgs.filter((p) => !p.allowed).map((p) => `${p.name}: ${p.declared}`);
  assert(refused.length === 0, 'every production dependency has a licence on the notices allow list', refused);
  const direct = Object.keys((JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }).dependencies);
  assert(direct.every((d) => pkgs.some((p) => p.name === d)), 'the notices list every direct production dependency', direct.filter((d) => !pkgs.some((p) => p.name === d)));
  assert(notices.electLicense('(MIT OR GPL-3.0-or-later)').allowed && /^MIT \(elected from/.test(notices.electLicense('(MIT OR GPL-3.0-or-later)').used), 'a dual licence is used under its permissive option');
  assert(!notices.electLicense('GPL-3.0-only').allowed && !notices.electLicense('(MIT AND GPL-2.0-only)').allowed && notices.electLicense('(MIT AND Zlib)').allowed, 'a copyleft licence, alone or in an AND, is refused');
  const rendered = notices.renderNotices(root, path.join(root, 'no-such-apk-db'));
  assert(/aports/.test(rendered) && /GNU General Public License version 2/.test(rendered) && /SIL Open Font License 1\.1/.test(rendered), 'the notices point to the GPL source and name the font licence');
}
{
  // Offline install bundle (docs/OFFLINE_INSTALL.md)
  const build = fs.readFileSync(path.join(root, 'scripts', 'build-offline-bundle.sh'), 'utf8');
  const load = fs.readFileSync(path.join(root, 'scripts', 'offline-load.sh'), 'utf8');
  const guide = fs.readFileSync(path.join(root, 'docs', 'OFFLINE_INSTALL.md'), 'utf8');
  const lines = (f: string) => fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n');
  assert(!build.includes('\r') && !load.includes('\r') && build.startsWith('#!/usr/bin/env bash\n') && load.startsWith('#!/usr/bin/env bash\n'), 'the offline scripts are bash with LF line endings');
  assert(build.includes('set -euo pipefail') && load.includes('set -euo pipefail'), 'the offline scripts stop on the first error');
  assert(build.includes('docker save') && build.includes('SHA256SUMS') && build.includes('IMAGES.txt') && build.includes('-pbc-${digest:0:12}'), 'the bundle saves the images under plain tags, records their IDs and writes SHA256SUMS');
  assert(build.includes('POSTGRES_IMAGE=') && build.includes('OLLAMA_IMAGE_TAG=') && build.includes('env -u POSTGRES_IMAGE -u OLLAMA_IMAGE_TAG'), 'the bundle points compose at the retagged images and ignores overrides in the builder\'s shell');
  const copies = build.split('\n').filter((l) => /^\s*cp\s/.test(l));
  assert(copies.length > 0 && copies.every((l) => !/(^|\s)\.env(\s|$)/.test(l)), 'the bundle never copies a .env (only .env.example)', copies);
  assert(load.includes('sha256sum --check') && load.includes("docker image inspect --format '{{.Id}}'") && load.includes('chmod 0600 .env'), 'the loader checks the checksums and every image ID, and keeps .env private');
  assert(!/docker pull|docker login|curl |wget /.test(load), 'the loader never reaches the network');
  const layerTemplate = "'{{range .RootFS.Layers}}{{println .}}{{end}}'";
  assert(build.includes(layerTemplate) && load.includes(layerTemplate) && build.includes('"$plain" "$id" "$layers" "$ref"'), 'the build records each image\'s layer fingerprint and the loader computes it the same way (the image ID differs between image stores)');
  assert(['POSTGRES_PASSWORD', 'APP_DB_PASSWORD', 'LOCAL_AUTH_SECRET', 'MFA_ENCRYPTION_KEY', 'SETUP_TOKEN'].every((k) => load.includes(k)) && load.includes('openssl rand -hex 32') && load.includes('cp .env.example .env.new') && !/cp \.env\.example \.env\s*$/m.test(load), 'the loader generates the secrets only for a .env it is creating, under another name');
  const iRename = load.indexOf('mv .env.new .env');
  assert(load.lastIndexOf('>> .env.new') > 0 && iRename > load.lastIndexOf('>> .env.new') && iRename < load.indexOf('done < offline.env') && iRename < load.indexOf('mkdir -p "$evidence"'), 'the new .env gets its name only when every secret is in it, before any later step can fail');
  assert(!load.split('\n').some((l) => /^\s*(echo|printf)\b.*\$\{?(secret|current)\b/.test(l) && !/>>\s*\.env\.new\s*$/.test(l)), 'the loader never prints a secret value (it only appends it to .env.new)');
  assert(load.includes("grep '^SETUP_TOKEN=' .env"), 'the loader says how to read SETUP_TOKEN without printing it');
  assert(load.includes('$key is blank: second factors'), 'the loader reports a blank MFA_ENCRYPTION_KEY in an existing .env');
  assert(load.includes("grep -m1 '^EVIDENCE_DIR=' .env") && load.includes('${evidence:-./data/evidence}') && load.includes('chown -R 1000:1000 "$evidence"'), 'the loader creates the evidence folder for the app\'s uid 1000 (Docker would create it as root and the app would not start)');
  assert(guide.includes('docker compose up -d --pull never'), 'the guide starts compose with --pull never');
  assert(/^offline-bundle-\*\/$/m.test(lines('.gitignore')) && /^offline-bundle-\*$/m.test(lines('.dockerignore')), 'bundles stay out of git and out of the image build context');
}
assert(runner.length > 0 && runner.filter((l) => /^RUN npm ci --omit=dev\s*$/.test(l)).length === 1 && runner.some((l) => /^COPY package\*\.json \.\/\s*$/.test(l)) && !runner.some((l) => /\bnpx\b/.test(l)), 'the runner stage installs from the lockfile once (npm ci --omit=dev) and never calls npx');
{
  // #146: the runner stage ends as the unprivileged node user, after its last RUN and before CMD
  const lastRun = runner.reduce((n, l, i) => (/^RUN\s/.test(l) ? i : n), -1);
  const userLines = runner.filter((l) => /^USER\s/.test(l));
  const userIdx = runner.findIndex((l) => /^USER\s+node\s*$/.test(l));
  const cmdIdx = runner.findIndex((l) => /^CMD\s/.test(l));
  assert(userLines.length === 1 && userIdx > lastRun && lastRun >= 0 && userIdx < cmdIdx, 'the runner stage switches to USER node once, after its last RUN and before CMD (#146)', { lastRun, userIdx, cmdIdx, userLines });
  assert(runner.some((l) => /^RUN mkdir -p \/app\/data\/evidence && chown -R node:node \/app\/data\s*$/.test(l)), 'the runner stage creates /app/data/evidence owned by node (#146)');
  assert(!!app && !app.lines.some((l) => /^ {4}user:/.test(l)), 'the app service does not override the image user (#146)');
}
assert(typeof pkg.dependencies?.tsx === 'string' && pkg.devDependencies?.tsx === undefined, 'tsx is a production dependency, not a devDependency', { dep: pkg.dependencies?.tsx, dev: pkg.devDependencies?.tsx });
const lockRoot = lock.packages?.[''] ?? {};
assert(lockRoot.dependencies?.tsx === pkg.dependencies?.tsx && lockRoot.devDependencies?.tsx === undefined, 'package-lock.json lists tsx under the root dependencies with the same range', { lock: lockRoot.dependencies?.tsx, pkg: pkg.dependencies?.tsx });
const tsxLock = lock.packages?.['node_modules/tsx'];
assert(!!tsxLock && tsxLock.dev !== true && /^\d+\.\d+\.\d+$/.test(tsxLock.version ?? '') && String(tsxLock.integrity ?? '').startsWith('sha512-'), 'the tsx lock entry is not dev-only and has an exact version and an integrity hash', tsxLock && { dev: tsxLock.dev, version: tsxLock.version });
const esbuildLock = lock.packages?.['node_modules/tsx/node_modules/esbuild'] ?? lock.packages?.['node_modules/esbuild'];
const esbuildRange = /^~(\d+)\.(\d+)\./.exec(tsxLock?.dependencies?.esbuild ?? '');
assert(!!esbuildLock && esbuildLock.dev !== true && !!esbuildRange && String(esbuildLock.version).startsWith(`${esbuildRange[1]}.${esbuildRange[2]}.`), 'the esbuild tsx resolves to is installed with --omit=dev and satisfies its range', { range: tsxLock?.dependencies?.esbuild, esbuild: esbuildLock && { dev: esbuildLock.dev, version: esbuildLock.version } });
const nestedTsx = lockKeys.filter((k) => k.startsWith('node_modules/tsx/node_modules/'));
assert(nestedTsx.length > 0 && nestedTsx.every((k) => lock.packages[k].dev !== true), 'every package nested under tsx is installed with --omit=dev', nestedTsx.filter((k) => lock.packages[k].dev === true));
for (const p of ['linux-x64', 'linux-arm64']) {
  const x = lock.packages?.[`node_modules/tsx/node_modules/@esbuild/${p}`] ?? lock.packages?.[`node_modules/@esbuild/${p}`];
  assert(!!x && x.dev !== true && x.version === esbuildLock?.version, `the esbuild binary for ${p} is installed with --omit=dev and matches esbuild`, x && { dev: x.dev, version: x.version });
}
// Every package the server imports at runtime must be a production dependency (the image has no devDependencies).
const serverPackages = new Set<string>();
for (const file of walk(path.join(root, 'server'), (f) => /\.ts$/.test(f))) {
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (/^\s*(import|export)\s+type\b/.test(line)) continue;
    const specs = [
      /^\s*(?:import|export|\})[^'"]*\bfrom\s+['"]([^'"\s]+)['"]/.exec(line)?.[1],
      /\bimport\(\s*['"]([^'"\s]+)['"]\s*\)/.exec(line)?.[1],
      /^\s*import\s+['"]([^'"\s]+)['"]/.exec(line)?.[1],
    ];
    for (const spec of specs) {
      if (!spec || spec.startsWith('.')) continue;
      const bare = spec.replace(/^node:/, '');
      if (builtinModules.includes(bare)) continue;
      const parts = bare.split('/');
      serverPackages.add(bare.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]);
    }
  }
}
const missingDeps = [...serverPackages].filter((n) => !(n in (pkg.dependencies ?? {})));
console.log(`  server runtime packages: ${[...serverPackages].sort().join(', ')}`);
assert(serverPackages.size > 0 && missingDeps.length === 0, 'every package server/ imports at runtime is a production dependency', missingDeps);
// The fork itself is in isolatedChild.ts, which the extraction and the control mapping (#468) both use
const extractSrc = ['server/ssp/extract.ts', 'server/ssp/mapDocument.ts', 'server/ssp/isolatedChild.ts'].map((f) => fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n')).join('\n');
assert(extractSrc.includes('fork(childPath') && (extractSrc.match(/runInChild<[^(]*\(\s*CHILD_PATH/g) ?? []).length === 2 && /\.\.\.process\.execArgv/.test(extractSrc) && !/(spawn|exec|execFile|fork)\(\s*['"]tsx['"]/.test(extractSrc), 'the SSP import children are forked with the parent execArgv (the local tsx loader), never a global tsx');
const onPremDoc = fs.readFileSync(path.join(root, 'docs/ON_PREM_DATABASE.md'), 'utf8').replace(/\r\n/g, '\n');
assert(!/singularity-app\s+tsx\s/.test(onPremDoc), 'docs/ON_PREM_DATABASE.md does not tell the operator to run a global tsx in the container');
const envExample = fs.readFileSync(path.join(root, '.env.example'), 'utf8');
assert(/^LOCAL_AUTH_SECRET=/m.test(envExample), '.env.example contains LOCAL_AUTH_SECRET=');
assert(/^# SESSION_IDLE_MINUTES=/m.test(envExample), '.env.example documents SESSION_IDLE_MINUTES');
assert(/^# ACCOUNT_DORMANT_DAYS=/m.test(envExample), '.env.example documents ACCOUNT_DORMANT_DAYS');
{
  // A comment after an empty value can be read as the value (#471)
  const valueWithHash = (l: string) => /^[A-Z_][A-Z0-9_]*=/.test(l) && l.slice(l.indexOf('=') + 1).includes('#');
  const emptyThenComment = (l: string) => /^#\s*[A-Z][A-Z0-9_]*=\s+#/.test(l);
  const envLines = envExample.split(/\r?\n/);
  assert(envLines.filter(valueWithHash).length === 0, '.env.example has no comment on the line of a setting', envLines.filter(valueWithHash));
  assert(envLines.filter(emptyThenComment).length === 0, '.env.example has no comment after an empty commented setting', envLines.filter(emptyThenComment));
  assert(valueWithHash('A=   # x') && emptyThenComment('# A=   # x'), 'the two rules catch a comment after an empty value');
  assert(/^# SETUP_TOKEN=\s*$/m.test(envExample) && fs.readFileSync(path.join(root, 'README.md'), 'utf8').includes('SETUP_TOKEN'), '.env.example and README.md document SETUP_TOKEN');
}
assert(!/VITE_FIREBASE|VITE_GCP|VITE_GCS/i.test(envExample), '.env.example has no VITE_FIREBASE / VITE_GCP / VITE_GCS');
assert(/^# MFA_REQUIRED=/m.test(envExample), '.env.example documents MFA_REQUIRED');
assert(/^# MFA_ENCRYPTION_KEY=/m.test(envExample), '.env.example documents MFA_ENCRYPTION_KEY');
assert(/^# REQUIRE_TLS=/m.test(envExample), '.env.example documents REQUIRE_TLS (#166)');
assert(/^# VM_WARN_ONLY_SEVERITIES=/m.test(envExample) && /^# VM_GRACE_DAYS=/m.test(envExample), '.env.example documents VM_WARN_ONLY_SEVERITIES and VM_GRACE_DAYS (#268)');

console.log('\n--- Non-root container and evidence directory (#146) ---');
assert(onPremDoc.includes('chown -R 1000:1000'), 'docs/ON_PREM_DATABASE.md tells the operator to chown the evidence directory to uid 1000');
const goLiveDoc = fs.readFileSync(path.join(root, 'docs/GO_LIVE_CHECKLIST.md'), 'utf8').replace(/\r\n/g, '\n');
assert(!/runs as root inside the image/.test(goLiveDoc), 'docs/GO_LIVE_CHECKLIST.md no longer lists the root container as a known gap');
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'evw-'));
  let threw = '';
  try { assertStorageWritable(tmp); } catch (e) { threw = String(e); }
  assert(threw === '', 'assertStorageWritable accepts a writable directory', threw);
  const child = path.join(tmp, 'a', 'b');
  threw = '';
  try { assertStorageWritable(child); } catch (e) { threw = String(e); }
  assert(threw === '' && fs.existsSync(child), 'assertStorageWritable creates a missing evidence root', threw);
  let message = '';
  try {
    assertStorageWritable(tmp, () => { throw Object.assign(new Error('x'), { code: 'EACCES' }); });
  } catch (e) { message = e instanceof Error ? e.message : String(e); }
  assert(message.includes('not readable and writable') && message.includes('EACCES') && message.includes('chown -R 1000:1000'), 'assertStorageWritable reports an unwritable root with the code and the chown fix', message);
  fs.rmSync(tmp, { recursive: true, force: true });
}
const indexSource = fs.readFileSync(path.join(root, 'server/index.ts'), 'utf8').replace(/\r\n/g, '\n');
assert(indexSource.indexOf('assertStorageWritable();') > indexSource.indexOf('assertStorageConfig();') && indexSource.indexOf('assertStorageConfig();') > 0, 'server/index.ts checks the evidence directory right after the storage config');
assert(/^DB_USER=grc_app\s*$/m.test(envExample) && !/^DB_USER=postgres/m.test(envExample), '.env.example connects as DB_USER=grc_app, never the superuser');
const gitignoreLines = fs.readFileSync(path.join(root, '.gitignore'), 'utf8').split(/\r?\n/);
const dockerignoreLines = fs.readFileSync(path.join(root, '.dockerignore'), 'utf8').split(/\r?\n/);
assert(gitignoreLines.includes('data/'), '.gitignore ignores data/ (the local evidence vault)');
assert(dockerignoreLines.includes('data/') && dockerignoreLines.includes('.env.*') && dockerignoreLines.includes('!.env.example'), '.dockerignore excludes data/ and .env.* (but keeps .env.example)');
assert(!('cors' in (pkg.dependencies ?? {})) && !('@types/cors' in (pkg.devDependencies ?? {})), 'package.json has no cors / @types/cors (the SPA is same-origin)');
const testAll: string = pkg.scripts?.['test:all'] ?? '';
assert(['totp', 'mfa', 'mfaClient'].every((n) => testAll.includes(`tests/${n}.test.ts`)), 'package.json test:all runs tests/totp.test.ts, tests/mfa.test.ts and tests/mfaClient.test.ts');

console.log('\n--- Releases and pins (#157) ---');
assert(/^\d+\.\d+\.\d+$/.test(pkg.version) && readAppVersion() === pkg.version, 'readAppVersion() returns the package.json version (what /api/v1/health reports)', [readAppVersion(), pkg.version]);
assert(readAppVersion(path.join(root, 'no-such-file.json')) === 'unknown', 'readAppVersion of a missing file is "unknown"');
assert(readAppVersion(path.join(root, 'tsconfig.json')) === 'unknown', 'readAppVersion of a JSON file with no version is "unknown"');
const fromLines = dockerCode.filter((l) => /^FROM\s/i.test(l));
assert(fromLines.length === 2 && fromLines.every((l) => /^FROM node:22-alpine@sha256:[0-9a-f]{64} AS (builder|runner)\s*$/.test(l)), 'both Dockerfile stages start FROM node:22-alpine pinned by a sha256 digest', fromLines);
assert(new Set(fromLines.map((l) => l.split(/\s+/)[1])).size === 1, 'both Dockerfile stages use the same base image digest', fromLines);
if (app) {
  assert(app.lines.some((l) => l.trim() === 'image: ghcr.io/erickson-devin/pbc-grc:${IMAGE_TAG:-v' + pkg.version + '}'), 'the app image is ghcr.io/erickson-devin/pbc-grc:${IMAGE_TAG:-v<package.json version>}', app.lines.filter((l) => /^\s+image:/.test(l)));
  assert(!app.lines.some((l) => /^\s+image:.*latest/.test(l)), 'the app image never references latest');
  assert(!('IMAGE_TAG' in mapOf(app, 'environment')), 'IMAGE_TAG is a compose variable only, not passed into the app environment');
}
assert(!!db && db.lines.some((l) => /^image: \$\{POSTGRES_IMAGE:-postgres:16-alpine@sha256:[0-9a-f]{64}\}$/.test(l.trim())), 'the db service image is postgres:16-alpine pinned by a sha256 digest (POSTGRES_IMAGE overrides it only for an offline install)', db && db.lines.filter((l) => /^\s+image:/.test(l)));
const composeImages = services.flatMap((s) => s.lines).filter((l) => /^\s+image:/.test(l));
assert(composeImages.length >= 3 && composeImages.every((l) => !/latest/i.test(l)), 'no compose image: line references latest (#169)', composeImages);
assert(!!ollama && ollama.lines.some((l) => /^image: ollama\/ollama:\$\{OLLAMA_IMAGE_TAG:-\d+\.\d+\.\d+@sha256:[0-9a-f]{64}\}$/.test(l.trim())), 'the ollama image is ollama/ollama pinned by version and sha256 digest in the OLLAMA_IMAGE_TAG default (#169)', ollama && ollama.lines.filter((l) => /^\s+image:/.test(l)));
assert(/^# IMAGE_TAG=v\d+\.\d+\.\d+\s*$/m.test(envExample), '.env.example documents IMAGE_TAG=v<x.y.z>');
const dependabotPath = path.join(root, '.github', 'dependabot.yml');
const dependabot = fs.existsSync(dependabotPath) ? fs.readFileSync(dependabotPath, 'utf8') : '';
assert(/package-ecosystem:\s*"docker"/.test(dependabot) && /package-ecosystem:\s*"github-actions"/.test(dependabot) && /package-ecosystem:\s*"npm"/.test(dependabot), '.github/dependabot.yml watches the docker, github-actions and npm ecosystems');
const npmBlock = (dependabot.split(/\r?\n(?=  - package-ecosystem:)/).find((b) => /package-ecosystem:\s*"npm"/.test(b)) ?? '');
assert(/dependency-name:\s*"\*"\s*\r?\n\s*update-types:\s*\["version-update:semver-major"\]/.test(npmBlock), '.github/dependabot.yml ignores major versions of every npm package (a major is planned work, never a bot PR)');
assert(/groups:\s*\r?\n\s+[\w-]+:\s*\r?\n\s+update-types:\s*\["minor", "patch"\]/.test(npmBlock), '.github/dependabot.yml groups the in-range npm updates into one pull request');
for (const dep of ['node', 'postgres']) {
  assert(new RegExp(`dependency-name:\\s*"${dep}"\\s*\\r?\\n\\s*update-types:\\s*\\["version-update:semver-major"\\]`).test(dependabot), `.github/dependabot.yml ignores major versions of ${dep} (the pinned majors are tested majors)`);
}
for (const wf of ['ci.yml', 'docker-publish.yml']) {
  const lines = fs.readFileSync(path.join(root, '.github', 'workflows', wf), 'utf8').split(/\r?\n/).filter((l) => !/^\s*#/.test(l));
  const uses = lines.map((l) => /^\s*(?:-\s+)?uses:\s*(\S+)(.*)$/.exec(l)).filter((m): m is RegExpExecArray => !!m);
  const external = uses.filter((m) => !m[1].startsWith('./'));
  assert(uses.length > 0 && external.length > 0, `${wf} has uses: references to check`, uses.length);
  assert(external.every((m) => /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/.test(m[1]) && /#\s*v\d+(\.\d+){0,2}\s*$/.test(m[2])), `${wf}: every external action is pinned to a 40-hex commit with a version comment`, external.filter((m) => !/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/.test(m[1])).map((m) => m[1]));
}
const publishWf = fs.readFileSync(path.join(root, '.github', 'workflows', 'docker-publish.yml'), 'utf8').replace(/\r\n/g, '\n');
const publishNeeds = ['tags: [ "v[0-9]+.[0-9]+.[0-9]+" ]', 'latest=false', 'type=raw,value=latest,enable={{is_default_branch}}', 'type=sha,enable={{is_default_branch}}', 'type=semver,pattern=v{{version}}', 'type=semver,pattern=v{{major}}.{{minor}}', 'type=semver,pattern=v{{major}}', 'git merge-base --is-ancestor HEAD origin/main', 'jq -r .version package.json', 'steps.build.outputs.digest'];
assert(publishNeeds.every((s) => publishWf.includes(s)), 'docker-publish.yml publishes SemVer tags, checks the release tag against main and package.json, and records the digest', publishNeeds.filter((s) => !publishWf.includes(s)));
assert(!publishWf.includes('type=raw,value=latest\n'), 'docker-publish.yml never tags latest unconditionally');
// The v0.5.0 tag build failed with exit 141: under pipefail, `docker logs | grep -q` is killed by SIGPIPE when grep exits at its first match.
for (const wf of ['ci.yml', 'docker-publish.yml']) {
  const text = fs.readFileSync(path.join(root, '.github', 'workflows', wf), 'utf8');
  assert(!/\|\s*grep\s+-[a-zA-Z]*q/.test(text), `${wf}: no command is piped into grep -q (SIGPIPE under pipefail); grep a file instead`);
}
assert(publishWf.includes('docker logs pbc-smoke > "$RUNNER_TEMP/pbc-smoke.log" 2>&1') && publishWf.includes("grep -qF '[PostgreSQL] Database schema, control mappings, and RLS policies verified.' \"$RUNNER_TEMP/pbc-smoke.log\""), 'the smoke test reads the container log from a file');

console.log('\n--- Live PostgreSQL CI and image smoke (#159, #156) ---');
function jobsOf(wf: string): Map<string, string> {
  const out = new Map<string, string>();
  const start = /^jobs:\s*$/m.exec(wf);
  if (!start) return out;
  const parts = wf.slice(start.index + start[0].length).split(/^ {2}([A-Za-z0-9_-]+):\s*$/m);
  for (let i = 1; i < parts.length; i += 2) out.set(parts[i], parts[i + 1] ?? '');
  return out;
}
const stepsOf = (block: string): string[] => block.split('\n      - name:');
const imagesOf = (text: string): string[] => [...text.matchAll(/^\s+image:\s*(\S+)\s*$/gm)].map((m) => m[1]);
const jobsSelf = jobsOf('jobs:\n  a:\n    x: 1\n  b:\n    y: 2\n');
assert(JSON.stringify([...jobsSelf.keys()]) === '["a","b"]' && (jobsSelf.get('a') ?? '').includes('x: 1') && !(jobsSelf.get('a') ?? '').includes('y: 2'), 'jobsOf splits a workflow into its jobs (self-test)', [...jobsSelf.keys()]);
const composeDbImage = ((db ? db.lines.map((l) => /^\s*image:\s*(\S+)\s*$/.exec(l)).find((m) => !!m)?.[1] : undefined) ?? '').replace(/^\$\{POSTGRES_IMAGE:-(.*)\}$/, '$1');
assert(/^postgres:16-alpine@sha256:[0-9a-f]{64}$/.test(composeDbImage), 'the compose db image is readable for the CI digest comparison', composeDbImage);
const ciWf = fs.readFileSync(path.join(root, '.github', 'workflows', 'ci.yml'), 'utf8').replace(/\r\n/g, '\n');
const ciJobs = jobsOf(ciWf);
assert(JSON.stringify(imagesOf(ciWf)) === JSON.stringify([composeDbImage]), `ci.yml has one service image, postgres:16-alpine pinned by the same digest as docker-compose.yml (#159); when they differ, run: ${SYNC_DB_IMAGE_COMMAND}`, imagesOf(ciWf));
const ciTest = ciJobs.get('test') ?? '';
assert(ciTest.includes('npm run test:all') && !/^\s+services:/m.test(ciTest), 'the fast gates stay without a database (#159)');
const ciLive = ciJobs.get('live-postgres') ?? '';
const liveNeeds = ['services:', 'docker/postgres/10-app-role.sh', 'npm run db:verify-rls', 'npm run db:verify-vm', 'npm run db:prove-control-serialization'];
assert(liveNeeds.every((s) => ciLive.includes(s)), 'ci.yml live-postgres job starts a PostgreSQL service, creates the app role with the shipped script and runs the three live scripts (#159)', liveNeeds.filter((s) => !ciLive.includes(s)));
assert(/DATABASE_URL:\s*postgres:\/\/grc_app:/.test(ciWf) && !/postgres:\/\/postgres[:@]/.test(ciWf), 'the live scripts connect as the app role, never the superuser (#159)');
const publishJobs = jobsOf(publishWf);
assert((publishJobs.get('test') ?? '').includes('uses: ./.github/workflows/ci.yml') && (publishJobs.get('build-and-push-image') ?? '').includes('needs: test'), 'the live checks gate publishing: docker-publish.yml calls ci.yml and the build job needs it (#159)');
const buildJob = publishJobs.get('build-and-push-image') ?? '';
assert(JSON.stringify(imagesOf(buildJob)) === JSON.stringify([composeDbImage]), `the publish job smoke database is the same pinned postgres image as docker-compose.yml (#156); when they differ, run: ${SYNC_DB_IMAGE_COMMAND}`, imagesOf(buildJob));

console.log('\n--- One command copies the database image into the workflows (#466) ---');
{
  const oldImage = `postgres:16-alpine@sha256:${'a'.repeat(64)}`;
  const newImage = `postgres:16-alpine@sha256:${'b'.repeat(64)}`;
  const wfText = `    services:\n      postgres:\n        image: ${oldImage}\n    env:\n      DATABASE_URL: postgres://grc_app:ci-throwaway-app@127.0.0.1:5432/db\n`;
  const synced = withDbImage(wfText, newImage);
  assert(
    synced === wfText.replace(oldImage, newImage) && synced.includes('postgres://grc_app:ci-throwaway-app@') && withDbImage(synced, newImage) === synced,
    'withDbImage replaces the pinned image only, leaves a connection URL alone and changes nothing the second time',
    synced,
  );
  assert(
    pinnedDbImage(fs.readFileSync(path.join(root, 'docker-compose.yml'), 'utf8')) === composeDbImage && pinnedDbImage('    image: postgres:16-alpine\n') === null,
    'the script reads the same compose image as this suite, and nothing from an image without a digest',
  );
  assert(
    JSON.stringify(DB_IMAGE_WORKFLOWS) === JSON.stringify(['.github/workflows/ci.yml', '.github/workflows/docker-publish.yml']) && syncDbImage(root, false).changed.length === 0,
    `both workflows are in step with docker-compose.yml (${SYNC_DB_IMAGE_COMMAND} -- --check)`,
    syncDbImage(root, false).changed,
  );
  // What a Dependabot database update leaves behind: compose changed, the workflows not
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pbc-sync-db-image-'));
  try {
    fs.mkdirSync(path.join(tmp, '.github', 'workflows'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'docker-compose.yml'), `services:\n  db:\n    image: \${POSTGRES_IMAGE:-${newImage}}\n`);
    for (const rel of DB_IMAGE_WORKFLOWS) fs.writeFileSync(path.join(tmp, rel), wfText);
    const dry = syncDbImage(tmp, false);
    const untouched = DB_IMAGE_WORKFLOWS.every((rel) => fs.readFileSync(path.join(tmp, rel), 'utf8') === wfText);
    const wrote = syncDbImage(tmp, true);
    const after = DB_IMAGE_WORKFLOWS.map((rel) => fs.readFileSync(path.join(tmp, rel), 'utf8'));
    assert(
      dry.image === newImage && dry.changed.length === 2 && untouched && wrote.changed.length === 2 && after.every((t) => t === synced) && syncDbImage(tmp, true).changed.length === 0,
      'after a compose-only update, the check names both workflows and writes nothing; the command updates both, and a second run changes nothing',
      { dry, wrote },
    );
    fs.writeFileSync(path.join(tmp, 'docker-compose.yml'), 'services:\n  db:\n    image: postgres:16-alpine\n');
    let refused = '';
    try { syncDbImage(tmp, true); } catch (err) { refused = err instanceof Error ? err.message : 'x'; }
    assert(refused.includes('does not pin the db image by digest') && DB_IMAGE_WORKFLOWS.every((rel, i) => fs.readFileSync(path.join(tmp, rel), 'utf8') === after[i]), 'a compose file without a pinned image is refused and no workflow is written', refused);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  const pkgScripts = (JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts;
  assert(pkgScripts['sync:db-image'] === 'tsx scripts/syncDbImage.ts' && SYNC_DB_IMAGE_COMMAND === 'npm run sync:db-image', 'package.json has the command the failure message names');
}
const buildSteps = stepsOf(buildJob);
const loadStep = buildSteps.find((s) => s.includes('load: true')) ?? '';
assert(loadStep.includes('push: false') && !loadStep.includes('cache-to'), 'the smoke build loads into the local engine, pushes nothing and writes no cache (#156)');
const smokeStep = buildSteps.find((s) => s.includes('id: smoke')) ?? '';
const smokeNeeds = ['/api/v1/health', '.database == "connected"', '[FATAL]', '90', 'npm run db:verify-rls'];
assert(smokeNeeds.every((s) => smokeStep.includes(s)), 'the smoke step waits for healthy + database connected within 90 s, rejects [FATAL] and runs db:verify-rls in the image (#156)', smokeNeeds.filter((s) => !smokeStep.includes(s)));
assert(buildJob.indexOf('load: true') > -1 && buildJob.indexOf('load: true') < buildJob.indexOf('id: smoke') && buildJob.indexOf('id: smoke') < buildJob.indexOf('id: build'), 'order in the publish job: build for smoke, smoke test, then the push (#156)');
const pushStep = buildSteps.find((s) => s.includes('id: build')) ?? '';
assert(pushStep.includes('push: true') && pushStep.includes("if: steps.smoke.outcome == 'success'"), 'push runs only after the smoke test passed (#156)');

// the operator scripts (the live PostgreSQL checks) run only against a real database in CI: the typecheck gate must cover them so an undefined identifier fails early
const tsconfigText = fs.readFileSync(path.join(root, 'tsconfig.json'), 'utf8').replace(/\r\n/g, '\n');
const tsconfigInclude = tsconfigText.match(/"include"\s*:\s*\[([^\]]*)\]/)?.[1] ?? '';
assert(/"scripts"/.test(tsconfigInclude), 'tsconfig.json includes scripts/, so npm run typecheck covers the operator scripts', tsconfigInclude);

console.log('\n--- CUI in SSP import logs (#290) ---');
// an uploaded file's name can be sensitive: it must not reach the server log, the control's updated_by or a history event
const sspLogSources = ['server/ssp/commit.ts', 'server/ssp/runner.ts', 'server/ssp/policyVault.ts', 'server/routes/sspImports.ts'].map((f) => ({
  f,
  text: fs.readFileSync(path.join(root, f), 'utf8').replace(/\r\n/g, '\n'),
}));
const sspConsoleCalls = (text: string) => [...text.matchAll(/console\.\w+\(([\s\S]*?)\);/g)].map((m) => m[1]);
const sspLeaks = sspLogSources.flatMap(({ f, text }) => sspConsoleCalls(text).filter((c) => c.includes('fileName') || c.includes('originalname')).map((c) => `${f}: ${c.slice(0, 80)}`));
assert(sspLeaks.length === 0 && sspConsoleCalls(sspLogSources[0].text).length > 0, 'no SSP import console call names the uploaded file (fileName / originalname) (#290)', sspLeaks);
const sspCommitSrc = sspLogSources[0].text;
assert(!/updatedBy\s*=[^;]*fileName/.test(sspCommitSrc) && sspCommitSrc.includes('`SSP import ${job.id} - reviewed by ${reviewer}`'), 'the commit label carries the job id, not the file name (#290)');
const sspRoutesSrc = sspLogSources[3].text;
assert(!sspConsoleCalls(sspRoutesSrc).some((c) => c.includes('errorMessage(')), 'no console call in the SSP import routes logs errorMessage(err) (#290)');
assert(sspLogSources[1].text.includes('failed:`, logDetail(err))'), 'the SSP import failure log uses logDetail(err) (#290)');
const enoent = Object.assign(new Error("ENOENT: no such file or directory, open 'sspj_1_Secret_Plan.pdf'"), { code: 'ENOENT' });
assert(logDetail(enoent) === 'code ENOENT' && !logDetail(enoent).includes('Secret'), 'logDetail keeps only the code of an fs error (#290)', logDetail(enoent));
assert(logDetail(Object.assign(new Error('duplicate key value'), { code: '23505' })) === 'code 23505', 'logDetail keeps only the code of a pg error (#290)');
assert(logDetail(new Error('Control AC.L1-3.1.1 could not be written')) === 'Control AC.L1-3.1.1 could not be written', 'logDetail keeps the message of an error without a code (#290)');
assert(logDetail('plain') === 'plain' && logDetail(null) === 'unknown' && logDetail({ code: 42 }) === 'unknown', 'logDetail handles a string, null and a non-string code (#290)');
assert(logDetail(new Error('MARK secret'), { codeOnly: true }) === 'Error' && logDetail(Object.assign(new Error('MARK secret'), { code: '23505' }), { codeOnly: true }) === 'code 23505' && logDetail('plain', { codeOnly: true }) === 'unknown', 'logDetail with codeOnly names an error without a code by its class, never its message (#365)');

console.log('\n================================================================');
console.log(`📊 TEST RESULTS: ${passed} / ${total} TESTS PASSED (${Math.round((passed / total) * 100)}%)`);
console.log('================================================================\n');
process.exit(passed === total ? 0 : 1);
