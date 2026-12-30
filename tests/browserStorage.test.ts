/**
 * Phase 5.6: implementation notes (possible CUI) never sit in the browser cache of server-backed tenants.
 * Pure test: no server, a fake Storage, the real scrub, ledger redaction and storageService.
 */

import fs from 'fs';
import path from 'path';
import {
  ASSESSMENT_KEY_PREFIX,
  LEGACY_ASSESSMENT_KEY_PREFIX,
  LEDGER_KEY_PREFIX,
  FLEET_KEY_PREFIX,
  stripFailingAssetsForCache,
  stripImplementationNotesForCache,
  stripObjectiveNarrativesForCache,
  stripEvidenceIndexForCache,
  stripTenantRegistryForCache,
  stripSspMetadataForCache,
  planLocalAssetCleanup,
  scrubAssessmentJson,
  stripFailingAssetsJson,
  removeLegacyFleetCache,
  computeNotesStatus,
  runBrowserStorageScrub,
} from '../src/services/browserStorageScrub';
import { StorageService } from '../src/services/storageService';
import {
  listParkedOrganizations,
  parkBrowserOnlyOrganizations,
  parkedOrganization,
  parkedOrganizationsOf,
  reconcileOrganizationCaches,
  removeDroppedOrganizations,
  removeOrganizationCache,
  removeParkedOrganization,
  withParkedOrganizations,
} from '../src/services/organizationCache';
import { findLeftoverOrganizations, leftoverTenant } from '../src/services/leftoverOrganizations';
import { deduplicateTenants, mergeServerTenants, parseServerTenants } from '../src/data/tenantSync';
import { getFrameworkControls } from '../src/data/frameworks';
import { redactLedgerNotesExcerpts, recordAuditEvent, verifyAuditChain, loadLedger, describeNotesForLedger, describeAddressForLedger } from '../src/data/audit/auditLogger';
import { ingestAccretionDiscoveryPayload } from '../src/data/telemetry/assetRegistry';
import type { AssessmentState } from '../src/types/cmmc';
import type { AuditLogEntry } from '../src/types/audit';
import type { Tenant } from '../src/types/tenant';

let passed = 0;
let total = 0;
function assert(cond: boolean, name: string, detail?: unknown) {
  total++;
  if (cond) {
    passed++;
    console.log(`  ✓ PASS: ${name}`);
  } else {
    console.log(`  ✗ FAIL: ${name}`, detail !== undefined ? JSON.stringify(detail) : '');
  }
}

class MemoryStorage {
  private map = new Map<string, string>();
  setCalls: string[] = [];
  throwOnGet: string | null = null;
  get length() { return this.map.size; }
  key(i: number) { return Array.from(this.map.keys())[i] ?? null; }
  getItem(k: string) {
    if (this.throwOnGet === k) throw new Error('boom');
    return this.map.has(k) ? this.map.get(k)! : null;
  }
  setItem(k: string, v: string) { this.setCalls.push(k); this.map.set(k, v); }
  removeItem(k: string) { this.map.delete(k); }
  clear() { this.map.clear(); }
}

const MARKER = 'CUI-MARKER-91';

// storageService and the ledger use the global localStorage / window.localStorage
const globalStore = new MemoryStorage();
(globalThis as any).localStorage = globalStore;
(globalThis as any).window = { localStorage: globalStore };

function makeState(tenantId: string, notes: string): AssessmentState {
  return {
    version: '2.0.0',
    tenantId,
    sspMetadata: { tenantId, systemName: 's', organizationName: 'o', cageCode: '', samStatus: 'NOT_REGISTERED', systemOwner: '', authorName: '', assessmentDate: '2026-01-01', systemBoundaryScope: '', systemEnvironment: '', cloudServiceProviders: '', version: '1.0.0', lastUpdated: '2026-01-01' } as any,
    controls: {
      'AC.L1-3.1.1': { id: 'AC.L1-3.1.1', tenantId, status: 'IMPLEMENTED', implementationNotes: notes, responsibleRole: 'r', lastUpdated: 'x', tags: [] } as any,
      'AC.L1-3.1.2': { id: 'AC.L1-3.1.2', tenantId, status: 'NOT_STARTED', implementationNotes: notes, responsibleRole: 'r', lastUpdated: 'x', tags: [] } as any,
    },
    evidenceIndex: [],
    lastSaved: 'x',
  };
}

function makeTenant(id: string, serverBacked: boolean): Tenant {
  return { id, name: id, serverBacked, primaryFramework: 'CMMC_L1' } as unknown as Tenant;
}

async function main() {
  console.log('\n--- Cache helpers ---');

  // S1
  const src = makeState('t1', `notes ${MARKER}`);
  const stripped = stripImplementationNotesForCache(src);
  assert(
    Object.values(stripped.controls).every((c) => !('implementationNotes' in c)) && src.controls['AC.L1-3.1.1'].implementationNotes === `notes ${MARKER}`,
    'S1 strip removes notes from every control and never mutates its input'
  );

  // S2 / S3 / S4
  const sTenant = makeTenant('srv-a', true);
  const bTenant = makeTenant('brw-a', false);
  globalStore.clear();
  StorageService.saveAssessment('srv-a', makeState('srv-a', `notes ${MARKER}`));
  assert(!globalStore.getItem(ASSESSMENT_KEY_PREFIX + 'srv-a')!.includes(MARKER), 'S2 saveAssessment strips notes from the stored JSON');
  StorageService.saveAssessment('brw-a', makeState('brw-a', `notes ${MARKER}`), { keepNotes: true });
  assert(globalStore.getItem(ASSESSMENT_KEY_PREFIX + 'brw-a')!.includes(MARKER), 'S3 keepNotes keeps the notes');
  const loadedSrv = StorageService.loadAssessment(sTenant);
  assert(Object.values(loadedSrv.controls).filter((c) => c.id.startsWith('AC.L1')).every((c) => c.implementationNotes === ''), 'S4a loadAssessment gives server-backed tenants empty notes');
  // even a legacy cache that still holds notes must not surface them for a server-backed tenant
  globalStore.setItem(ASSESSMENT_KEY_PREFIX + 'srv-a', JSON.stringify(makeState('srv-a', `legacy ${MARKER}`)));
  const loadedLegacy = StorageService.loadAssessment(sTenant);
  assert(loadedLegacy.controls['AC.L1-3.1.1'].implementationNotes === '', 'S4b a legacy cached note is not surfaced for a server-backed tenant');
  const loadedBrw = StorageService.loadAssessment(bTenant);
  assert(loadedBrw.controls['AC.L1-3.1.1'].implementationNotes === `notes ${MARKER}`, 'S4c loadAssessment keeps notes for a browser-only tenant');

  console.log('\n--- scrubAssessmentJson ---');
  // S5
  const rawWith = JSON.stringify(makeState('t', `x ${MARKER}`));
  const sc = scrubAssessmentJson(rawWith);
  assert(sc.changed && sc.strippedControls === 2 && sc.json !== null && !sc.json.includes(MARKER), 'S5a scrub changes JSON that holds notes');
  const again = scrubAssessmentJson(sc.json!);
  assert(!again.changed && again.json === sc.json && again.strippedControls === 0, 'S5b scrub is idempotent and returns the same string when unchanged');

  // S6
  let threw = false;
  const bad: string[] = ['', 'not json', 'null', '[]', '"x"', '{}', '{"controls":5}', '{"controls":{"a":null,"b":3}}'];
  const outs: ReturnType<typeof scrubAssessmentJson>[] = [];
  try { for (const b of bad) outs.push(scrubAssessmentJson(b)); } catch { threw = true; }
  assert(!threw && outs.slice(0, 7).every((o) => o.malformed === true && o.json === null && !o.changed), 'S6a malformed inputs never throw and are flagged malformed');
  assert(outs[7].changed === false && outs[7].json === bad[7], 'S6b controls that are not objects are left as they are');

  console.log('\n--- runBrowserStorageScrub ---');
  // S7
  const st = new MemoryStorage();
  st.setItem('pbc_live_tenants_v4', JSON.stringify([{ id: 'srv1', serverBacked: true }, { id: 'srv2', serverBacked: true }, { id: 'brw1' }]));
  st.setItem(ASSESSMENT_KEY_PREFIX + 'srv1', JSON.stringify(makeState('srv1', `a ${MARKER}`)));
  st.setItem(ASSESSMENT_KEY_PREFIX + 'srv2', JSON.stringify(makeState('srv2', `b ${MARKER}`)));
  st.setItem(LEGACY_ASSESSMENT_KEY_PREFIX + 'srv1', JSON.stringify(makeState('srv1', `c ${MARKER}`)));
  st.setItem(ASSESSMENT_KEY_PREFIX + 'brw1', JSON.stringify(makeState('brw1', `d ${MARKER}`)));
  st.setItem('pbc_unrelated', `unrelated ${MARKER}`);
  st.setCalls.length = 0;
  const logs: string[] = [];
  const r1 = await runBrowserStorageScrub(st, (m) => logs.push(m));
  assert(r1.scrubbed === 3 && r1.keptBrowserOnly === 1 && r1.malformed === 0 && r1.failed === 0 && !r1.registryUnreadable, 'S7a first run: scrubbed 3, keptBrowserOnly 1', r1);
  assert(st.setCalls.length === 3, 'S7b exactly three writes', st.setCalls);
  assert(st.getItem('pbc_unrelated') === `unrelated ${MARKER}`, 'S7c an unrelated key is untouched');
  assert(
    ![ASSESSMENT_KEY_PREFIX + 'srv1', ASSESSMENT_KEY_PREFIX + 'srv2', LEGACY_ASSESSMENT_KEY_PREFIX + 'srv1'].some((k) => st.getItem(k)!.includes(MARKER)) &&
      st.getItem(ASSESSMENT_KEY_PREFIX + 'brw1')!.includes(MARKER),
    'S7d no marker left for server-backed keys; the browser-only key keeps its notes'
  );
  // S8
  st.setCalls.length = 0;
  const r2 = await runBrowserStorageScrub(st, () => undefined);
  assert(r2.scrubbed === 0 && st.setCalls.length === 0 && r2.keptBrowserOnly === 1, 'S8 second run is a no-op (no writes)', r2);

  // S9
  const st2 = new MemoryStorage();
  st2.setItem('pbc_live_tenants_v4', JSON.stringify([{ id: 'srv1', serverBacked: true }]));
  st2.setItem(ASSESSMENT_KEY_PREFIX + 'srv1', 'not json {');
  st2.setItem(ASSESSMENT_KEY_PREFIX + 'srv9', JSON.stringify(makeState('srv9', `z ${MARKER}`)));
  const r3 = await runBrowserStorageScrub(st2, () => undefined);
  assert(r3.malformed === 1 && r3.scrubbed === 1 && st2.getItem(ASSESSMENT_KEY_PREFIX + 'srv1') === 'not json {', 'S9a a malformed value is counted and left, no throw', r3);
  const st3 = new MemoryStorage();
  st3.setItem('pbc_live_tenants_v4', 'garbage');
  st3.setItem(ASSESSMENT_KEY_PREFIX + 'srv1', JSON.stringify(makeState('srv1', `z ${MARKER}`)));
  st3.setCalls.length = 0;
  const r4 = await runBrowserStorageScrub(st3, () => undefined);
  assert(r4.registryUnreadable && r4.scrubbed === 0 && st3.setCalls.length === 0 && st3.getItem(ASSESSMENT_KEY_PREFIX + 'srv1')!.includes(MARKER), 'S9b an unreadable registry scrubs no assessment key', r4);
  const st3b = new MemoryStorage();
  st3b.setItem('pbc_live_tenants_v4', 'garbage');
  st3b.setItem('pbc_tenants_registry_v3', JSON.stringify([{ id: 'srv1', serverBacked: true }]));
  st3b.setItem(ASSESSMENT_KEY_PREFIX + 'srv1', JSON.stringify(makeState('srv1', `z ${MARKER}`)));
  const r4b = await runBrowserStorageScrub(st3b, () => undefined);
  assert(!r4b.registryUnreadable && r4b.scrubbed === 1, 'S9c the v3 registry is used when v4 is unreadable', r4b);

  // S10
  const st4 = new MemoryStorage();
  st4.setItem('pbc_live_tenants_v4', JSON.stringify([{ id: 'srv1', serverBacked: true }]));
  st4.setItem(ASSESSMENT_KEY_PREFIX + 'srv1', JSON.stringify(makeState('srv1', `z ${MARKER}`)));
  st4.throwOnGet = ASSESSMENT_KEY_PREFIX + 'srv1';
  let threw2 = false;
  let r5: Awaited<ReturnType<typeof runBrowserStorageScrub>> | undefined;
  try { r5 = await runBrowserStorageScrub(st4, () => undefined); } catch { threw2 = true; }
  assert(!threw2 && !!r5 && r5.failed >= 1, 'S10 a throwing getItem is counted as failed, never thrown', r5);

  // S11
  const st5 = new MemoryStorage();
  st5.setItem('pbc_live_tenants_v4', JSON.stringify([{ id: 'secret-tenant-id-77', serverBacked: true }]));
  st5.setItem(ASSESSMENT_KEY_PREFIX + 'secret-tenant-id-77', JSON.stringify(makeState('secret-tenant-id-77', `z ${MARKER}`)));
  const logs2: string[] = [];
  await runBrowserStorageScrub(st5, (m) => logs2.push(m));
  assert(logs2.length === 1 && !logs2[0].includes('secret-tenant-id-77') && !logs2[0].includes(MARKER) && /scrubbed 1/.test(logs2[0]), 'S11a one log line with counts only', logs2);
  const logs3: string[] = [];
  await runBrowserStorageScrub(st5, (m) => logs3.push(m));
  assert(logs3.length === 0, 'S11b nothing changed means no log line', logs3);

  // S14: a program cache of a server-backed tenant is scrubbed like the tenant cache; a browser-only tenant's is kept
  const st8 = new MemoryStorage();
  st8.setItem('pbc_live_tenants_v4', JSON.stringify([{ id: 'srv1', serverBacked: true }, { id: 'brw1' }]));
  st8.setItem(ASSESSMENT_KEY_PREFIX + 'srv1::p2', JSON.stringify(makeState('srv1', `z ${MARKER}`)));
  st8.setItem(ASSESSMENT_KEY_PREFIX + 'brw1', JSON.stringify(makeState('brw1', `z ${MARKER}`)));
  const r8 = await runBrowserStorageScrub(st8, () => undefined);
  assert(r8.scrubbed === 1 && r8.keptBrowserOnly === 1, 'S14a the program cache of a server-backed tenant is scrubbed, the browser-only tenant is kept', r8);
  assert(!st8.getItem(ASSESSMENT_KEY_PREFIX + 'srv1::p2')!.includes(MARKER) && st8.getItem(ASSESSMENT_KEY_PREFIX + 'brw1')!.includes(MARKER), 'S14b srv1::p2 holds no marker, brw1 keeps it');

  // S15: a program save goes to the program's key, strips the notes, and leaves the legacy key alone
  globalStore.clear();
  globalStore.setItem(ASSESSMENT_KEY_PREFIX + 't1', 'legacy-untouched');
  StorageService.saveAssessment('t1', makeState('t1', MARKER), { segment: 'p2' });
  const p2Raw = globalStore.getItem(ASSESSMENT_KEY_PREFIX + 't1::p2');
  assert(p2Raw !== null && !p2Raw.includes(MARKER), 'S15a saveAssessment with a segment writes <key>::p2 without the notes');
  assert(globalStore.getItem(ASSESSMENT_KEY_PREFIX + 't1') === 'legacy-untouched', 'S15b the legacy key is untouched by a program save');

  console.log('\n--- Objective narratives ---');
  const NARR = 'CUI-NARRATIVE-123';
  const withObjectives = (tenantId: string, migratedAt?: string, pending?: string[]): AssessmentState => ({
    ...makeState(tenantId, ''),
    objectives: {
      'obj-1': { objectiveId: 'obj-1', status: 'MET', implementationNarrative: `n1 ${NARR}`, linkedEvidenceIds: ['ev-1'], updatedBy: 'a@x.com', lastUpdated: '2026-01-02' } as any,
      'obj-2': { objectiveId: 'obj-2', status: 'NOT_MET', implementationNarrative: `n2 ${NARR}`, linkedEvidenceIds: [], updatedBy: 'b@x.com', lastUpdated: '2026-01-03' } as any,
    },
    ...(migratedAt ? { objectivesMigratedAt: migratedAt } : {}),
    ...(pending ? { objectivesPendingReview: pending } : {}),
  });
  const reg = JSON.stringify([{ id: 'srv1', serverBacked: true }, { id: 'brw1' }]);

  // O1 (a): no marker keeps the narratives, in the scrub and in saveAssessment
  const so1 = new MemoryStorage();
  so1.setItem('pbc_live_tenants_v4', reg);
  so1.setItem(ASSESSMENT_KEY_PREFIX + 'srv1', JSON.stringify(withObjectives('srv1')));
  const ro1 = await runBrowserStorageScrub(so1, () => undefined);
  assert(ro1.narrativesRemoved === 0 && so1.getItem(ASSESSMENT_KEY_PREFIX + 'srv1')!.includes(NARR), 'O1a start-up scrub keeps narratives when objectivesMigratedAt is not set', ro1);
  globalStore.clear();
  StorageService.saveAssessment('srv1', withObjectives('srv1'));
  assert(globalStore.getItem(ASSESSMENT_KEY_PREFIX + 'srv1')!.includes(NARR), 'O1b saveAssessment keeps narratives when objectivesMigratedAt is not set');
  const unmarked = withObjectives('srv1');
  assert(stripObjectiveNarrativesForCache(unmarked) === unmarked, 'O1c the strip helper returns the same state without the marker');

  // O2 (b): marker removes narratives, keeps the other fields
  const so2 = new MemoryStorage();
  so2.setItem('pbc_live_tenants_v4', reg);
  so2.setItem(ASSESSMENT_KEY_PREFIX + 'srv1', JSON.stringify(withObjectives('srv1', '2026-02-01T00:00:00Z')));
  const ro2 = await runBrowserStorageScrub(so2, () => undefined);
  const stored2 = JSON.parse(so2.getItem(ASSESSMENT_KEY_PREFIX + 'srv1')!) as AssessmentState;
  const o2 = stored2.objectives!['obj-1'] as any;
  assert(ro2.narrativesRemoved === 2 && ro2.scrubbed === 1 && !JSON.stringify(stored2).includes(NARR), 'O2a the marker makes the start-up scrub remove every narrative (counted)', ro2);
  assert(o2.status === 'MET' && o2.linkedEvidenceIds[0] === 'ev-1' && o2.updatedBy === 'a@x.com' && o2.lastUpdated === '2026-01-02' && !('implementationNarrative' in o2) && stored2.objectivesMigratedAt === '2026-02-01T00:00:00Z', 'O2b status, linkedEvidenceIds, updatedBy, lastUpdated and the marker are kept');
  const pure = withObjectives('srv1', '2026-02-01T00:00:00Z');
  const pureOut = stripObjectiveNarrativesForCache(pure);
  assert(!JSON.stringify(pureOut).includes(NARR) && (pure.objectives!['obj-1'] as any).implementationNarrative === `n1 ${NARR}`, 'O2c the strip helper removes narratives and never mutates its input');

  // O3 (c): a pending-review id keeps its narrative
  const so3 = new MemoryStorage();
  so3.setItem('pbc_live_tenants_v4', reg);
  so3.setItem(ASSESSMENT_KEY_PREFIX + 'srv1', JSON.stringify(withObjectives('srv1', '2026-02-01T00:00:00Z', ['obj-2'])));
  const ro3 = await runBrowserStorageScrub(so3, () => undefined);
  const stored3 = JSON.parse(so3.getItem(ASSESSMENT_KEY_PREFIX + 'srv1')!) as AssessmentState;
  assert(ro3.narrativesRemoved === 1 && !('implementationNarrative' in (stored3.objectives!['obj-1'] as any)) && (stored3.objectives!['obj-2'] as any).implementationNarrative === `n2 ${NARR}`, 'O3a the scrub keeps the narrative of a pending-review id', ro3);
  const pend = stripObjectiveNarrativesForCache(withObjectives('srv1', '2026-02-01T00:00:00Z', ['obj-2']));
  assert((pend.objectives!['obj-2'] as any).implementationNarrative === `n2 ${NARR}` && !('implementationNarrative' in (pend.objectives!['obj-1'] as any)), 'O3b the strip helper keeps the narrative of a pending-review id');

  // O4 (d): a browser-only tenant is never stripped
  const so4 = new MemoryStorage();
  so4.setItem('pbc_live_tenants_v4', reg);
  const brwRaw = JSON.stringify(withObjectives('brw1', '2026-02-01T00:00:00Z'));
  so4.setItem(ASSESSMENT_KEY_PREFIX + 'brw1', brwRaw);
  so4.setCalls.length = 0;
  const ro4 = await runBrowserStorageScrub(so4, () => undefined);
  assert(ro4.keptBrowserOnly === 1 && ro4.narrativesRemoved === 0 && so4.setCalls.length === 0 && so4.getItem(ASSESSMENT_KEY_PREFIX + 'brw1') === brwRaw, 'O4 a browser-only tenant with the marker is untouched', ro4);

  // O5 (e): idempotent
  so2.setCalls.length = 0;
  const ro5 = await runBrowserStorageScrub(so2, () => undefined);
  assert(ro5.scrubbed === 0 && ro5.narrativesRemoved === 0 && so2.setCalls.length === 0, 'O5a a second scrub run changes nothing', ro5);
  assert(JSON.stringify(stripObjectiveNarrativesForCache(pureOut)) === JSON.stringify(pureOut), 'O5b the strip helper is idempotent');

  // O6 (f): saveAssessment of a server-backed tenant with the marker stores no narrative text
  globalStore.clear();
  StorageService.saveAssessment('srv1', withObjectives('srv1', '2026-02-01T00:00:00Z'));
  const savedRaw = globalStore.getItem(ASSESSMENT_KEY_PREFIX + 'srv1')!;
  const savedObj = (JSON.parse(savedRaw) as AssessmentState).objectives!['obj-1'] as any;
  assert(!savedRaw.includes(NARR) && !savedRaw.includes('implementationNarrative') && savedObj.status === 'MET' && savedObj.linkedEvidenceIds[0] === 'ev-1', 'O6 saveAssessment with the marker stores no narrative but keeps the other objective fields');

  console.log('\n--- Static checks ---');
  const root = process.cwd();
  const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  const ssSource = fs.readFileSync(path.join(root, 'src/services/storageService.ts'), 'utf8');
  const setItems = ssSource.match(/localStorage\.setItem\(/g) || [];
  const saveBody = ssSource.slice(ssSource.indexOf('saveAssessment('));
  const callIdx = saveBody.indexOf('localStorage.setItem(');
  assert(setItems.length === 1 && saveBody.slice(0, callIdx).includes('stripImplementationNotesForCache('), 'S12 storageService has exactly one localStorage.setItem and the strip helper runs before it');

  const writers = walk(path.join(root, 'src'))
    .filter((f) => /\.(ts|tsx)$/.test(f))
    .filter((f) => /\.setItem\(/.test(fs.readFileSync(f, 'utf8')))
    .map((f) => path.relative(root, f).replace(/\\/g, '/'))
    .sort();
  const allowed = [
    'src/context/AuthContext.tsx',
    'src/context/TenantContext.tsx',
    'src/data/audit/auditLogger.ts',
    'src/data/telemetry/assetRegistry.ts',
    'src/hooks/useCatalogUpdateChanges.ts', // that the user dismissed the objective-update notice: a timestamp under a key of ids, never an answer or CUI (#287)
    'src/services/browserStorageScrub.ts',
    'src/services/failedMoves.ts',
    'src/services/idleLock.ts', // the session lock record (an opaque session reference and a timestamp) and the last-input time, never a session or CUI (#163)
    'src/services/legacySessionScrub.ts', // writes the stored user records back with the legacy session JWT removed (#43)
    'src/services/organizationCache.ts', // the per-account record of server organizations: user and organization ids only, never content (#430)
    'src/services/storageService.ts',
  ].sort();
  assert(JSON.stringify(writers) === JSON.stringify(allowed), 'S13 the set of src files that write browser storage equals the reviewed allow-list', writers);

  console.log('\n--- Evidence index (server tenants never cache it) ---');
  const EVMARK = 'CUI-FILE-55';
  const withEvidence = (tenantId: string): AssessmentState => ({
    ...makeState(tenantId, ''),
    evidenceIndex: [
      { id: 'ev-1', tenantId, fileName: `a-${EVMARK}.pdf` } as any,
      { id: 'ev-2', tenantId, fileName: `b-${EVMARK}.pdf` } as any,
    ],
  });
  globalStore.clear();
  StorageService.saveAssessment('srv1', withEvidence('srv1'));
  const e1Raw = globalStore.getItem(ASSESSMENT_KEY_PREFIX + 'srv1')!;
  assert((JSON.parse(e1Raw) as AssessmentState).evidenceIndex.length === 0 && !e1Raw.includes(EVMARK), 'E1 saveAssessment for a server tenant stores no evidence index');
  globalStore.clear();
  StorageService.saveAssessment('brw1', withEvidence('brw1'), { keepNotes: true });
  const e2Raw = globalStore.getItem(ASSESSMENT_KEY_PREFIX + 'brw1')!;
  assert((JSON.parse(e2Raw) as AssessmentState).evidenceIndex.length === 2 && e2Raw.includes(EVMARK), 'E2 keepNotes keeps the evidence index');
  const evSrc = withEvidence('srv1');
  assert(stripEvidenceIndexForCache(evSrc).evidenceIndex.length === 0 && evSrc.evidenceIndex.length === 2, 'E2b the strip helper never mutates its input');
  globalStore.clear();
  globalStore.setItem(ASSESSMENT_KEY_PREFIX + 'srv1', JSON.stringify(withEvidence('srv1')));
  globalStore.setItem(ASSESSMENT_KEY_PREFIX + 'brw1', JSON.stringify(withEvidence('brw1')));
  assert(StorageService.loadAssessment(makeTenant('srv1', true)).evidenceIndex.length === 0, 'E3a loadAssessment blanks a cached evidence index for a server tenant');
  assert(StorageService.loadAssessment(makeTenant('brw1', false)).evidenceIndex.length === 2, 'E3b loadAssessment keeps it for a browser-only tenant');

  const stE = new MemoryStorage();
  stE.setItem('pbc_live_tenants_v4', JSON.stringify([{ id: 'srv1', serverBacked: true }, { id: 'brw1' }]));
  stE.setItem(ASSESSMENT_KEY_PREFIX + 'srv1', JSON.stringify(withEvidence('srv1')));
  const brwEvRaw = JSON.stringify(withEvidence('brw1'));
  stE.setItem(ASSESSMENT_KEY_PREFIX + 'brw1', brwEvRaw);
  const logsE: string[] = [];
  const rE4 = await runBrowserStorageScrub(stE, (m) => logsE.push(m));
  assert(
    rE4.evidenceItemsCleared === 2 && rE4.keptBrowserOnly === 1 && (JSON.parse(stE.getItem(ASSESSMENT_KEY_PREFIX + 'srv1')!) as AssessmentState).evidenceIndex.length === 0 && stE.getItem(ASSESSMENT_KEY_PREFIX + 'brw1') === brwEvRaw,
    'E4 start-up scrub clears the server tenant evidence index and leaves the browser-only one',
    rE4
  );
  stE.setCalls.length = 0;
  const rE5 = await runBrowserStorageScrub(stE, () => undefined);
  assert(rE5.evidenceItemsCleared === 0 && stE.setCalls.length === 0, 'E5 a second run writes nothing', rE5);
  assert(logsE.length === 1 && !logsE[0].includes('srv1') && !logsE[0].includes(EVMARK), 'E6 the log line holds no tenant id and no file name', logsE);

  const stE7 = new MemoryStorage();
  stE7.setItem('pbc_live_tenants_v4', JSON.stringify([{ id: 'srv1', serverBacked: true }]));
  stE7.setItem(ASSESSMENT_KEY_PREFIX + 'srv1::prog2', JSON.stringify(withEvidence('srv1')));
  stE7.setItem(ASSESSMENT_KEY_PREFIX + 'orphan9', JSON.stringify(withEvidence('orphan9')));
  const rE7 = await runBrowserStorageScrub(stE7, () => undefined);
  assert(
    rE7.evidenceItemsCleared === 2 &&
      (JSON.parse(stE7.getItem(ASSESSMENT_KEY_PREFIX + 'srv1::prog2')!) as AssessmentState).evidenceIndex.length === 0 &&
      (JSON.parse(stE7.getItem(ASSESSMENT_KEY_PREFIX + 'orphan9')!) as AssessmentState).evidenceIndex.length === 2,
    'E7 a server program cache loses its evidence index; an unregistered id (failed-move leftover) keeps it',
    rE7
  );

  console.log('\n--- SSP metadata (server tenants keep it on the server once uploaded, #84) ---');
  const ENVMARK = 'ENV-MARK-84';
  const withSsp = (tenantId: string, marker: boolean): AssessmentState => {
    const base = makeState(tenantId, '');
    return {
      ...base,
      sspMetadata: { ...base.sspMetadata, systemName: 'SYS-84', systemEnvironment: ENVMARK, cloudServiceProviders: 'CSP-84' },
      ...(marker ? { sspMetadataMigratedAt: '2026-02-01T00:00:00.000Z' } : {}),
    };
  };
  globalStore.clear();
  StorageService.saveAssessment('srv1', withSsp('srv1', true));
  const m1Raw = globalStore.getItem(ASSESSMENT_KEY_PREFIX + 'srv1')!;
  const m1 = JSON.parse(m1Raw) as AssessmentState;
  assert(!m1Raw.includes(ENVMARK) && !m1Raw.includes('SYS-84') && m1.sspMetadata.tenantId === 'srv1' && m1.sspMetadataMigratedAt === '2026-02-01T00:00:00.000Z', 'M1 saveAssessment with the marker stores no SSP text and keeps tenantId and the marker', m1.sspMetadata);
  StorageService.saveAssessment('srv1', withSsp('srv1', true), { keepNotes: true });
  assert(globalStore.getItem(ASSESSMENT_KEY_PREFIX + 'srv1')!.includes(ENVMARK), 'M2 keepNotes (browser-only) keeps the SSP text even with a marker');
  StorageService.saveAssessment('srv1', withSsp('srv1', false));
  assert(globalStore.getItem(ASSESSMENT_KEY_PREFIX + 'srv1')!.includes(ENVMARK), 'M3 without the marker the cache keeps the SSP text (it is the only copy)');
  globalStore.setItem(ASSESSMENT_KEY_PREFIX + 'srv1', JSON.stringify(withSsp('srv1', true)));
  globalStore.setItem(ASSESSMENT_KEY_PREFIX + 'brw1', JSON.stringify(withSsp('brw1', true)));
  const m4a = StorageService.loadAssessment(makeTenant('srv1', true));
  assert(m4a.sspMetadata.systemEnvironment === '' && m4a.sspMetadata.systemName === '' && m4a.sspMetadata.tenantId === 'srv1', 'M4a loadAssessment of a marked server cache blanks the SSP text');
  assert(StorageService.loadAssessment(makeTenant('brw1', false)).sspMetadata.systemEnvironment === ENVMARK, 'M4b a browser-only tenant keeps it');

  const stM = new MemoryStorage();
  stM.setItem('pbc_live_tenants_v4', JSON.stringify([{ id: 'srv1', serverBacked: true }, { id: 'brw1' }, { id: 'srv2', serverBacked: true }]));
  stM.setItem(ASSESSMENT_KEY_PREFIX + 'srv1', JSON.stringify(withSsp('srv1', true)));
  const brwSspRaw = JSON.stringify(withSsp('brw1', true));
  stM.setItem(ASSESSMENT_KEY_PREFIX + 'brw1', brwSspRaw);
  stM.setItem(ASSESSMENT_KEY_PREFIX + 'srv2', JSON.stringify(withSsp('srv2', false)));
  const logsM: string[] = [];
  const rM5 = await runBrowserStorageScrub(stM, (m) => logsM.push(m));
  assert(
    rM5.sspMetadataCleared === 1 && stM.getItem(ASSESSMENT_KEY_PREFIX + 'brw1') === brwSspRaw && stM.getItem(ASSESSMENT_KEY_PREFIX + 'srv2')!.includes(ENVMARK) &&
      !stM.getItem(ASSESSMENT_KEY_PREFIX + 'srv1')!.includes(ENVMARK),
    'M5 the start-up scrub blanks a marked server cache; the marked browser-only and the unmarked server cache stay',
    rM5
  );
  stM.setCalls.length = 0;
  const rM6 = await runBrowserStorageScrub(stM, () => undefined);
  assert(rM6.sspMetadataCleared === 0 && stM.setCalls.length === 0, 'M6 a second run writes nothing', rM6);
  assert(logsM.length === 1 && !logsM[0].includes('srv1') && !logsM[0].includes(ENVMARK) && !logsM[0].includes('SYS-84'), 'M7 the log line holds no tenant id and no SSP text', logsM);

  const stM8 = new MemoryStorage();
  stM8.setItem('pbc_live_tenants_v4', JSON.stringify([{ id: 'srv1', serverBacked: true }]));
  stM8.setItem(ASSESSMENT_KEY_PREFIX + 'srv1::prog2', JSON.stringify(withSsp('srv1', true)));
  stM8.setItem(ASSESSMENT_KEY_PREFIX + 'orphan9', JSON.stringify(withSsp('orphan9', true)));
  const rM8 = await runBrowserStorageScrub(stM8, () => undefined);
  assert(
    rM8.sspMetadataCleared === 1 && !stM8.getItem(ASSESSMENT_KEY_PREFIX + 'srv1::prog2')!.includes(ENVMARK) && stM8.getItem(ASSESSMENT_KEY_PREFIX + 'orphan9')!.includes(ENVMARK),
    'M8 a marked server program cache is blanked; an unregistered id (failed-move leftover) keeps its text',
    rM8
  );

  const m9In = withSsp('srv1', true);
  const m9Before = JSON.stringify(m9In);
  const m9Out = stripSspMetadataForCache(m9In);
  const m9Plain = withSsp('srv1', false);
  assert(
    JSON.stringify(m9In) === m9Before && m9Out !== m9In && m9Out.sspMetadata.systemEnvironment === '' && m9Out.sspMetadata.tenantId === 'srv1' && m9Out.sspMetadata.lastUpdated === m9In.sspMetadata.lastUpdated && stripSspMetadataForCache(m9Plain) === m9Plain,
    'M9 the helper never mutates, blanks the text fields, and returns the same object without the marker'
  );
  assert(!/\.setItem\(|localStorage/.test(fs.readFileSync(path.join(process.cwd(), 'src/data/sspMetadataSync.ts'), 'utf8')), 'M10 the SSP sync module writes no browser storage');
  // M11/M12: the SOC 2 service commitments are SSP text like the rest: never kept in a marked server cache
  const SCMARK = 'SC-84';
  const withSc = (marker: boolean): AssessmentState => {
    const s = withSsp('srv1', marker);
    return { ...s, sspMetadata: { ...s.sspMetadata, serviceCommitments: SCMARK } };
  };
  globalStore.clear();
  StorageService.saveAssessment('srv1', withSc(true));
  assert(!globalStore.getItem(ASSESSMENT_KEY_PREFIX + 'srv1')!.includes(SCMARK), 'M11 saveAssessment with the marker stores no serviceCommitments text');
  const m12 = scrubAssessmentJson(JSON.stringify(withSc(true)));
  assert(m12.clearedSspMetadata === 1 && m12.json !== null && !m12.json.includes(SCMARK), 'M12 the scrub clears serviceCommitments from a marked cache', m12.clearedSspMetadata);

  // M13 to M16: the SSP profile (identifier, roles, maintenance) is server-only once the cache is marked, and stays in a browser-only cache
  const PROFMARK = 'PROF-MARK-84';
  const withProfile = (marker: boolean): AssessmentState => ({ ...withSsp('srv1', marker), sspProfile: { systemIdentifier: PROFMARK, roles: [{ id: 'r1', roleKey: 'system_owner', name: PROFMARK, email: '' }] } });
  const m13 = scrubAssessmentJson(JSON.stringify(withProfile(true)));
  assert(m13.json !== null && !m13.json.includes(PROFMARK) && !m13.json.includes('sspProfile') && m13.clearedSspMetadata === 1, 'M13 the scrub removes the SSP profile from a marked server cache');
  const m14 = scrubAssessmentJson(JSON.stringify(withProfile(false)));
  assert((m14.json ?? '').includes(PROFMARK), 'M14 a browser-only cache keeps its SSP profile');
  const m15In = withProfile(true);
  const m15Out = stripSspMetadataForCache(m15In);
  assert(m15In.sspProfile !== undefined && !('sspProfile' in m15Out) && !JSON.stringify(m15Out).includes(PROFMARK) && stripSspMetadataForCache(withProfile(false)).sspProfile?.systemIdentifier === PROFMARK, 'M15 the helper drops the profile of a marked cache without mutating, and keeps it without the marker');
  globalStore.clear();
  StorageService.saveAssessment('srv1', withProfile(true));
  assert(!globalStore.getItem(ASSESSMENT_KEY_PREFIX + 'srv1')!.includes(PROFMARK), 'M16 saveAssessment with the marker stores no SSP profile');
  StorageService.saveAssessment('brw1', withProfile(false), { keepNotes: true });
  assert(globalStore.getItem(ASSESSMENT_KEY_PREFIX + 'brw1')!.includes(PROFMARK), 'M16b a browser-only save keeps the SSP profile');

  console.log('\n--- Asset cache and discovery keys ---');
  const NOTE7 = 'CUI-NOTE-7';
  const realAssets = JSON.stringify([{ id: 'a-1', hostName: 'WS-01', macAddress: '', notes: NOTE7 }]);
  const demoOnly = JSON.stringify([{ id: 'asset-ws-01-srv2' }, { id: 'asset-srv-02-srv2' }]);
  const stA = new MemoryStorage();
  stA.setItem('pbc_live_tenants_v4', JSON.stringify([{ id: 'srv1', serverBacked: true }, { id: 'srv2', serverBacked: true }, { id: 'srv3', serverBacked: true }, { id: 'brw1' }]));
  stA.setItem('pbc_enclave_assets_v1_srv1', '[]');
  stA.setItem('pbc_enclave_assets_v1_srv2', demoOnly);
  stA.setItem('pbc_enclave_assets_v1_srv3', realAssets);
  stA.setItem('pbc_enclave_assets_v1_brw1', realAssets);
  stA.setItem('pbc_enclave_assets_v1_orphan9', realAssets);
  const logsA: string[] = [];
  const rA1 = await runBrowserStorageScrub(stA, (m) => logsA.push(m));
  assert(
    rA1.assetListsRemoved === 2 && rA1.assetListsKept === 1 && stA.getItem('pbc_enclave_assets_v1_srv1') === null && stA.getItem('pbc_enclave_assets_v1_srv2') === null &&
      stA.getItem('pbc_enclave_assets_v1_srv3') === realAssets && stA.getItem('pbc_enclave_assets_v1_brw1') === realAssets && stA.getItem('pbc_enclave_assets_v1_orphan9') === realAssets,
    'A1 empty and demo-only lists of server tenants go; real lists, browser-only and unregistered lists stay',
    rA1
  );
  const rA2 = await runBrowserStorageScrub(stA, () => undefined);
  assert(rA2.assetListsRemoved === 0 && rA2.accretionKeysRemoved === 0, 'A2 a second run removes nothing', rA2);
  const stA3 = new MemoryStorage();
  stA3.setItem('pbc_live_tenants_v4', 'garbage');
  stA3.setItem('pbc_enclave_assets_v1_srv1', '[]');
  const rA3 = await runBrowserStorageScrub(stA3, () => undefined);
  assert(rA3.registryUnreadable && rA3.assetListsRemoved === 0 && stA3.getItem('pbc_enclave_assets_v1_srv1') === '[]', 'A3 an unreadable registry removes no asset list', rA3);
  const stA4 = new MemoryStorage();
  stA4.setItem('pbc_live_tenants_v4', 'garbage');
  stA4.setItem('pbc_accretion_cfg_v1_srv1', '{"secret":"x"}');
  stA4.setItem('pbc_accretion_cfg_v1_brw1', '{"secret":"y"}');
  stA4.setItem('pbc_unrelated', 'keep');
  const rA4 = await runBrowserStorageScrub(stA4, () => undefined);
  assert(rA4.accretionKeysRemoved === 2 && stA4.getItem('pbc_accretion_cfg_v1_srv1') === null && stA4.getItem('pbc_accretion_cfg_v1_brw1') === null && stA4.getItem('pbc_unrelated') === 'keep', 'A4 discovery settings keys are removed even with an unreadable registry', rA4);
  const rA4b = await runBrowserStorageScrub(stA4, () => undefined);
  assert(rA4b.accretionKeysRemoved === 0, 'A4b a second run removes nothing', rA4b);
  assert(logsA.length === 1 && !/srv\d|brw1|orphan9/.test(logsA[0]) && !logsA[0].includes(NOTE7), 'A5 the log line holds no tenant id and no note', logsA);

  console.log('\n--- planLocalAssetCleanup ---');
  const mkAsset = (id: string, hostName: string, macAddress = ''): any => ({ id, hostName, macAddress });
  assert(planLocalAssetCleanup([mkAsset('a', '  WS-01 ')], [mkAsset('s', 'ws-01')], 't1').removable, 'P1 host names match trimmed and case-insensitive');
  assert(planLocalAssetCleanup([mkAsset('a', 'x', 'AA:BB:CC:00:11:22')], [mkAsset('s', 'y', 'aa-bb-cc-00-11-22')], 't1').removable, 'P2 MACs match across formats');
  const p3 = planLocalAssetCleanup([mkAsset('a', 'A'), mkAsset('b', 'B')], [mkAsset('s', 'A')], 't1');
  assert(!p3.removable && p3.unmatched === 1, 'P3 [A,B] against [A] is not removable, 1 unmatched', p3);
  const p4 = planLocalAssetCleanup([], [], 't1');
  assert(p4.removable && p4.unmatched === 0, 'P4 an empty local list is removable', p4);
  assert(planLocalAssetCleanup([mkAsset('asset-ws-01-t1', 'D')], [], 't1').removable, 'P5 a demo-only list is removable against an empty server list');
  const p6 = planLocalAssetCleanup([mkAsset('a', 'A', '00:00:00:00:00:00')], [mkAsset('s', 'B', '00:00:00:00:00:00')], 't1');
  assert(!p6.removable && p6.unmatched === 1, 'P6 all-zero MACs never match', p6);

  const readSrc = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
  assert(readSrc('src/context/AssessmentContext.tsx').includes('useLocalAssetScrub()'), 'P7 AssessmentContext mounts useLocalAssetScrub()');
  const hookSrc = readSrc('src/hooks/useLocalAssetScrub.ts');
  assert(hookSrc.includes('serverBacked') && hookSrc.includes('planLocalAssetCleanup(') && hookSrc.includes('clearLocalEnclaveAssets('), 'P8 the hook is gated on serverBacked, plans, and clears the list');

  console.log('\n--- Tenant registry text ---');
  const regInput = [
    { id: 's1', serverBacked: true, name: 'Acme', cageCode: 'CAGE1', samStatus: 'ACTIVE', systemName: 'SYS-MARK', systemOwner: 'OWNER-MARK', industry: 'IND-MARK', systemBoundaryScope: 'B', domain: 'acme.test', isConfigured: true, primaryFramework: 'CMMC_L1' },
    { id: 'b1', systemName: 'SYS-MARK' },
  ];
  const regBefore = JSON.stringify(regInput);
  const regOut = stripTenantRegistryForCache(regInput as any[]);
  assert(
    regOut[0].systemName === '' && regOut[0].systemOwner === '' && regOut[0].industry === '' && regOut[0].name === 'Acme' && regOut[0].cageCode === 'CAGE1' && regOut[0].samStatus === 'ACTIVE' &&
      regOut[0].systemBoundaryScope === 'B' && regOut[0].domain === 'acme.test' && regOut[0].isConfigured === true && regOut[0].primaryFramework === 'CMMC_L1' && regOut[1].systemName === 'SYS-MARK',
    'R1 a server entry loses its three text fields only; a browser-only entry is untouched'
  );
  assert(JSON.stringify(regInput) === regBefore, 'R1b the input is not mutated');
  assert(JSON.stringify(stripTenantRegistryForCache(regOut)) === JSON.stringify(regOut), 'R2 stripping is idempotent');
  const stR = new MemoryStorage();
  stR.setItem('pbc_live_tenants_v4', regBefore);
  stR.setItem(ASSESSMENT_KEY_PREFIX + 's1', JSON.stringify(makeState('s1', `n ${MARKER}`)));
  const rR3 = await runBrowserStorageScrub(stR, () => undefined);
  const storedReg = JSON.parse(stR.getItem('pbc_live_tenants_v4')!);
  assert(rR3.registryEntriesStripped === 1 && storedReg[0].systemName === '' && storedReg[0].name === 'Acme' && storedReg[1].systemName === 'SYS-MARK', 'R3 the start-up scrub writes the stripped registry', rR3);
  assert(rR3.scrubbed === 1 && !stR.getItem(ASSESSMENT_KEY_PREFIX + 's1')!.includes(MARKER), 'R4 the same run still scrubs a server assessment notes', rR3);
  stR.setCalls.length = 0;
  const rR3b = await runBrowserStorageScrub(stR, () => undefined);
  assert(rR3b.registryEntriesStripped === 0 && stR.setCalls.length === 0, 'R3b a second run does not write the registry', rR3b);
  const tcLine = readSrc('src/context/TenantContext.tsx').split(/\r?\n/).find((l) => l.includes('localStorage.setItem(LIVE_TENANTS_STORAGE_KEY')) || '';
  assert(tcLine.includes('stripTenantRegistryForCache('), 'R5 TenantContext writes the stripped registry', tcLine);
  const regMig = [
    { id: 's1', serverBacked: true, name: 'Acme', domain: 'acme.test', systemBoundaryScope: 'BOUND-84', stackProfile: { identityProvider: 'OKTA' }, browserFieldsMigratedAt: '2026-02-01T00:00:00.000Z' },
    { id: 's2', serverBacked: true, name: 'Beta', systemBoundaryScope: 'BOUND-84', stackProfile: { identityProvider: 'OKTA' } },
    { id: 'b1', name: 'Local', systemBoundaryScope: 'BOUND-84', stackProfile: { identityProvider: 'OKTA' }, browserFieldsMigratedAt: '2026-02-01T00:00:00.000Z' },
  ];
  const regMigBefore = JSON.stringify(regMig);
  const regMigOut = stripTenantRegistryForCache(regMig as any[]);
  assert(!('systemBoundaryScope' in regMigOut[0]) && !('stackProfile' in regMigOut[0]) && regMigOut[0].domain === 'acme.test' && regMigOut[0].name === 'Acme', 'R6 a server entry with browserFieldsMigratedAt loses the boundary text and stack profile and keeps its other fields');
  assert(regMigOut[1].systemBoundaryScope === 'BOUND-84' && regMigOut[1].stackProfile?.identityProvider === 'OKTA', 'R7 without the marker both stay');
  assert(regMigOut[2] === regMig[2], 'R8 a browser-only entry with the marker is untouched');
  assert(JSON.stringify(regMig) === regMigBefore && JSON.stringify(stripTenantRegistryForCache(regMigOut)) === JSON.stringify(regMigOut), 'R9 stripping is idempotent and never mutates its input');

  console.log('\n--- computeNotesStatus ---');
  const base = { serverBacked: true, liveControlsTenantId: null as string | null, tenantId: 't', syncError: null as string | null, hasToken: true };
  assert(computeNotesStatus({ ...base, serverBacked: false }) === 'browser', 'N1 not server-backed is browser');
  assert(computeNotesStatus({ ...base, liveControlsTenantId: 't' }) === 'loaded', 'N2 controls loaded for this tenant is loaded');
  assert(computeNotesStatus({ ...base, liveControlsTenantId: 'other' }) === 'loading', 'N3 controls of another tenant, no error, is loading');
  assert(computeNotesStatus({ ...base, syncError: 'offline' }) === 'unavailable', 'N4 a sync error is unavailable');
  assert(computeNotesStatus({ ...base, hasToken: false }) === 'unavailable', 'N5 no token is unavailable');
  assert(computeNotesStatus({ ...base, liveControlsTenantId: 't1::pA', tenantId: 't1::pB' }) === 'loading', 'N6 controls loaded for program A are not loaded for program B of the same tenant');
  assert(computeNotesStatus({ ...base, liveControlsTenantId: 't1::pB', tenantId: 't1::pB' }) === 'loaded', 'N7 controls loaded for the program on screen are loaded');

  console.log('\n--- Ledger redaction ---');
  const hex64 = 'a'.repeat(64);
  const mk = async (tid: string): Promise<AuditLogEntry[]> => {
    globalStore.clear();
    await recordAuditEvent({ tenantId: tid, actorEmail: 'a@x.com', actionType: 'CONTROL_STATUS_UPDATED', targetEntity: 'c1', previousState: 'NOT_STARTED', newState: 'IMPLEMENTED' });
    await recordAuditEvent({ tenantId: tid, actorEmail: 'a@x.com', actionType: 'CONTROL_NOTES_UPDATED', targetEntity: 'c1', previousState: '', newState: `Our MFA policy ${MARKER}` });
    await recordAuditEvent({ tenantId: tid, actorEmail: 'a@x.com', actionType: 'CONTROL_NOTES_UPDATED', targetEntity: 'c1', previousState: `sha256:${hex64} (12 chars)`, newState: '(12 chars)' });
    await recordAuditEvent({ tenantId: tid, actorEmail: 'a@x.com', actionType: 'CONTROL_STATUS_UPDATED', targetEntity: 'c2', previousState: 'NOT_STARTED', newState: 'PARTIAL' });
    return [...loadLedger(tid)];
  };
  const chain = await mk('L1');
  const okBefore = (await verifyAuditChain(chain)).isValid;
  const oldHead = chain[chain.length - 1].sha256Hash;
  const before = JSON.stringify(chain);
  const red = await redactLedgerNotesExcerpts(chain);
  assert(okBefore && red.redacted === 1 && JSON.stringify(chain) === before, 'L1 an excerpt is redacted (1 field) and the input is not mutated', red.redacted);
  assert(!JSON.stringify(red.entries[1]).includes(MARKER) && !JSON.stringify(red.entries).includes('MFA policy'), 'L2 the redacted entry holds no excerpt');
  assert(red.entries[2].previousState === `sha256:${hex64} (12 chars)` && red.entries[2].newState === '(12 chars)', 'L3 digest-and-length and length-only descriptors are kept');
  assert(red.entries[0].newState === 'IMPLEMENTED' && red.entries[3].previousState === 'NOT_STARTED' && red.entries[0].sha256Hash === chain[0].sha256Hash, 'L4 other action types and entries before the first redaction are untouched');
  const v = await verifyAuditChain(red.entries);
  const lastEntry = red.entries[red.entries.length - 1];
  assert(v.isValid === true && red.entries.length === 5, 'L5 the chain verifies after re-chaining and has 5 entries', v);
  assert(lastEntry.actionType === ('LEDGER_REDACTED' as any) && lastEntry.previousState === oldHead && lastEntry.actorEmail === 'system' && lastEntry.targetEntity === 'audit-ledger' && /redacted 1 notes excerpt/.test(String(lastEntry.newState)), 'L6 the last entry is LEDGER_REDACTED carrying the old head hash');
  const red2 = await redactLedgerNotesExcerpts(red.entries);
  assert(red2.redacted === 0 && red2.entries === red.entries && JSON.stringify(red2.entries) === JSON.stringify(red.entries), 'L7 redacting twice is a no-op');
  const noOp = await redactLedgerNotesExcerpts([chain[0], chain[3]]);
  assert(noOp.redacted === 0, 'L8 only CONTROL_NOTES_UPDATED entries are inspected');

  // malformed ledger JSON in storage
  const st6 = new MemoryStorage();
  st6.setItem(LEDGER_KEY_PREFIX + 'bad', '{{{ not json');
  st6.setItem(LEDGER_KEY_PREFIX + 'notarray', '{"a":1}');
  st6.setItem('pbc_live_tenants_v4', '[]');
  st6.setCalls.length = 0;
  let threw3 = false;
  let r6: Awaited<ReturnType<typeof runBrowserStorageScrub>> | undefined;
  try { r6 = await runBrowserStorageScrub(st6, () => undefined); } catch { threw3 = true; }
  assert(!threw3 && !!r6 && r6.malformed === 2 && st6.getItem(LEDGER_KEY_PREFIX + 'bad') === '{{{ not json' && st6.setCalls.length === 0, 'L9 malformed ledger JSON is counted, left unchanged, never thrown', r6);

  // storage scenario with a ledger holding an excerpt (registry unreadable: ledgers are still redacted)
  const st7 = new MemoryStorage();
  const withExcerpt = await mk('L2');
  st7.setItem(LEDGER_KEY_PREFIX + 'L1', JSON.stringify(withExcerpt));
  assert(JSON.stringify(withExcerpt).includes(MARKER), 'L10a the fixture ledger holds the marker');
  const r7 = await runBrowserStorageScrub(st7, () => undefined);
  const storedLedger = JSON.parse(st7.getItem(LEDGER_KEY_PREFIX + 'L1')!) as AuditLogEntry[];
  assert(r7.ledgersRedacted === 1 && r7.ledgerEntriesRedacted === 1 && r7.registryUnreadable && !st7.getItem(LEDGER_KEY_PREFIX + 'L1')!.includes(MARKER), 'L10b the stored ledger is redacted and holds no marker', r7);
  assert((await verifyAuditChain(storedLedger)).isValid, 'L10c the stored ledger verifies');
  const st7Again = await runBrowserStorageScrub(st7, () => undefined);
  assert(st7Again.ledgersRedacted === 0 && st7.setCalls.length === 2, 'L10d a second run leaves the ledger alone', st7Again);

  console.log('\n--- Identifier redaction ---');
  const IP = '10.91.0.1';
  const MAC = '00:91:00:00:00:01';
  const HOST = 'HOST-MARK-91';
  const mkIdent = async (tid: string): Promise<AuditLogEntry[]> => {
    globalStore.clear();
    const base = { tenantId: tid, actorEmail: 'a@x.com' };
    await recordAuditEvent({ ...base, actionType: 'CONTROL_STATUS_UPDATED', targetEntity: 'c1', previousState: 'NOT_STARTED', newState: 'IMPLEMENTED' });
    await recordAuditEvent({ ...base, actionType: 'EVIDENCE_UPLOADED', targetEntity: `${MARKER} plan.pdf`, newState: { controlId: 'AC.L1-3.1.1', sha256: hex64, sizeBytes: 5 } });
    await recordAuditEvent({ ...base, actionType: 'TELEMETRY_INGESTED', targetEntity: 'EnclaveAsset:a1', newState: { hostName: HOST, ipAddress: IP, macAddress: MAC, discoveryStatus: 'UNCONFIRMED_DISCOVERY' } });
    await recordAuditEvent({ ...base, actionType: 'EVIDENCE_UPLOADED', targetEntity: 'SCAP Scan: scan_1_abc', newState: { scanId: 'scan_1_abc', hostName: HOST, targetIp: IP, passedCount: 3 } });
    await recordAuditEvent({ ...base, actionType: 'EVIDENCE_UPLOADED', targetEntity: 'ev_1760000000000_ab12c', newState: { controlId: 'c1', sha256: hex64, sizeBytes: 1, fileName: `sha256:${hex64} (12 chars)` } });
    await recordAuditEvent({ ...base, actionType: 'TELEMETRY_INGESTED', targetEntity: 'EnclaveAsset:a2', newState: { hostName: '(7 chars)', ipAddress: '', macAddress: `sha256:${hex64} (17 chars)` } });
    return [...loadLedger(tid)];
  };
  const idChain = await mkIdent('L3');
  const idBefore = JSON.stringify(idChain);
  const idHead = idChain[idChain.length - 1].sha256Hash;
  const idRed = await redactLedgerNotesExcerpts(idChain);
  assert(idRed.redacted === 6 && idRed.identifiers === 6 && idRed.notes === 0 && JSON.stringify(idChain) === idBefore, 'I1 six identifiers are redacted, no notes, input untouched', idRed.redacted);
  const idOut = JSON.stringify(idRed.entries);
  assert(![MARKER, 'plan.pdf', HOST, IP, MAC].some((s) => idOut.includes(s)), 'I2 no file name, host name, IP or MAC is left in the ledger');
  assert(idRed.entries[1].targetEntity === await describeNotesForLedger(`${MARKER} plan.pdf`), 'I3 an evidence target holding a file name becomes its descriptor');
  const s2 = idRed.entries[2].newState as any;
  assert(s2.hostName === await describeNotesForLedger(HOST) && s2.ipAddress === await describeAddressForLedger(IP) && s2.ipAddress === `(${IP.length} chars)` && s2.macAddress === `(${MAC.length} chars)` && s2.discoveryStatus === 'UNCONFIRMED_DISCOVERY' && idRed.entries[2].targetEntity === 'EnclaveAsset:a1', 'I4 asset host name gets a digest descriptor, IP and MAC length only, rest unchanged', s2);
  const s3 = idRed.entries[3].newState as any;
  assert(idRed.entries[3].targetEntity === 'SCAP Scan: scan_1_abc' && s3.scanId === 'scan_1_abc' && s3.passedCount === 3 && s3.hostName === await describeNotesForLedger(HOST) && s3.targetIp === `(${IP.length} chars)`, 'I5 SCAP entry keeps target, scan id and counts; host and IP are descriptors', s3);
  assert(idRed.entries[0].sha256Hash === idChain[0].sha256Hash && JSON.stringify(idRed.entries[4].newState) === JSON.stringify(idChain[4].newState) && JSON.stringify(idRed.entries[5].newState) === JSON.stringify(idChain[5].newState), 'I6 entry 0 keeps its hash; entries holding descriptors, evidence ids and empty values are not changed');
  const idLast = idRed.entries[idRed.entries.length - 1];
  assert((await verifyAuditChain(idRed.entries)).isValid && idRed.entries.length === 7 && idLast.actionType === ('LEDGER_REDACTED' as any) && idLast.previousState === idHead && /0 notes excerpt\(s\), 6 identifier\(s\)/.test(String(idLast.newState)), 'I7 the chain verifies, 7 entries, LEDGER_REDACTED counts notes and identifiers', idLast.newState);
  const idRed2 = await redactLedgerNotesExcerpts(idRed.entries);
  assert(idRed2.redacted === 0 && idRed2.entries === idRed.entries, 'I8 redacting twice is a no-op (same array)');

  // browser-only tenant: still redacted by the start-up scrub
  const stI = new MemoryStorage();
  stI.setItem(LEDGER_KEY_PREFIX + 'L3', JSON.stringify(idChain));
  stI.setItem('pbc_live_tenants_v4', JSON.stringify([{ id: 'L3', serverBacked: false }]));
  stI.setCalls.length = 0;
  const rI = await runBrowserStorageScrub(stI, () => undefined);
  const storedI = stI.getItem(LEDGER_KEY_PREFIX + 'L3')!;
  assert(rI.ledgersRedacted === 1 && rI.ledgerEntriesRedacted === 6 && !storedI.includes(HOST) && (await verifyAuditChain(JSON.parse(storedI))).isValid, 'I9 a browser-only ledger is redacted by the scrub and verifies', rI);
  stI.setCalls.length = 0;
  const rI2 = await runBrowserStorageScrub(stI, () => undefined);
  assert(rI2.ledgersRedacted === 0 && stI.setCalls.length === 0, 'I9b a second run writes nothing', rI2);

  // writers record descriptors
  globalStore.clear();
  await ingestAccretionDiscoveryPayload('W1', [{ agentId: 's1', hostName: 'HOST-MARK-W1', ipAddress: '10.77.0.1', macAddress: '00:77:00:00:00:01', osFingerprint: 'Linux', discoveredPorts: [22], connectionType: 'ETHERNET' }]);
  const w1 = loadLedger('W1');
  const w1Last = w1[w1.length - 1];
  const w1s = w1Last?.newState as any;
  assert(w1Last?.actionType === 'TELEMETRY_INGESTED' && w1s.hostName === await describeNotesForLedger('HOST-MARK-W1') && w1s.ipAddress === '(9 chars)' && w1s.macAddress === '(17 chars)' && !['HOST-MARK-W1', '10.77.0.1', '00:77:00:00:00:01'].some((s) => JSON.stringify(w1).includes(s)), 'I10 the discovery writer records descriptors only', w1s);
  assert(!fs.existsSync(path.join(process.cwd(), 'src/data/telemetry/scapIngestEngine.ts')), 'I11 the browser SCAP writer is gone: configuration results reach the server through the exporter (#103)');

  // compare-and-set: another tab appends while the scrub is hashing
  const fix12 = await mkIdent('L4');
  const fix12Json = JSON.stringify(fix12);
  await recordAuditEvent({ tenantId: 'L4', actorEmail: 'a@x.com', actionType: 'TELEMETRY_INGESTED', targetEntity: 'EnclaveAsset:a3', newState: { hostName: HOST, ipAddress: IP, macAddress: MAC } });
  const ext12 = [...loadLedger('L4')];
  const ext12Json = JSON.stringify(ext12);
  class RacingStorage extends MemoryStorage {
    reads = 0;
    getItem(k: string) {
      if (k !== LEDGER_KEY_PREFIX + 'L4') return super.getItem(k);
      this.reads++;
      return this.reads === 1 ? fix12Json : ext12Json;
    }
  }
  const stRace = new RacingStorage();
  stRace.setItem(LEDGER_KEY_PREFIX + 'L4', fix12Json);
  stRace.setItem('pbc_live_tenants_v4', JSON.stringify([{ id: 'L4', serverBacked: false }]));
  const rRace = await runBrowserStorageScrub(stRace, () => undefined);
  const storedRace = MemoryStorage.prototype.getItem.call(stRace, LEDGER_KEY_PREFIX + 'L4')!;
  const raceEntries = JSON.parse(storedRace) as AuditLogEntry[];
  assert(rRace.failed === 0 && raceEntries.some((e) => e.id === ext12[ext12.length - 1].id) && !storedRace.includes(HOST) && !storedRace.includes(IP) && (await verifyAuditChain(raceEntries)).isValid, 'I12 an entry appended during the scrub is kept, redacted and the chain verifies', rRace);

  console.log('\n--- Legacy fleet cache (read and written by nothing since #206; the scrub removes every copy) ---');
  globalStore.clear();
  const enginePath = path.join(process.cwd(), 'src/data/telemetry/assetTelemetryEngine.ts');
  assert(!fs.existsSync(enginePath), 'FL1 the fleet engine file is gone');
  const flStale: string[] = [];
  const walkStale = (dir: string): void => {
    for (const e of fs.readdirSync(path.join(process.cwd(), dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) walkStale(rel);
      else if (/\.tsx?$/.test(e.name) && /\b(getEnclaveFleet|saveEnclaveFleet|clearEnclaveFleet|saveAssetRecord|fleetStorageMode|AssetTelemetryRecord|AssetRuleResult|FailingAssetInfo)\b/.test(fs.readFileSync(path.join(process.cwd(), rel), 'utf8'))) flStale.push(rel);
    }
  };
  walkStale('src');
  assert(flStale.length === 0, 'FL2 nothing in src names the removed fleet engine or its types', flStale);
  globalStore.setItem(FLEET_KEY_PREFIX + 'mv1', '[]');
  removeLegacyFleetCache(globalStore, 'mv1');
  assert(globalStore.getItem(FLEET_KEY_PREFIX + 'mv1') === null, 'FL3 removeLegacyFleetCache removes the tenant\'s fleet key');
  let flThrew = false;
  try {
    removeLegacyFleetCache({ removeItem() { throw new Error('blocked'); } }, 'a');
  } catch {
    flThrew = true;
  }
  assert(!flThrew, 'FL4 removeLegacyFleetCache never throws when storage is unavailable');

  const flOne = [{ assetId: 'a1', hostName: 'HOST-MARK-FL', ipAddress: '10.79.0.2', ruleResults: [] }] as any;
  const stF = new MemoryStorage();
  stF.setItem('pbc_live_tenants_v4', JSON.stringify([{ id: 'srv1', serverBacked: true }, { id: 'brw1' }]));
  for (const id of ['srv1', 'brw1', 'orphan9']) stF.setItem(FLEET_KEY_PREFIX + id, JSON.stringify(flOne));
  const fsLogs: string[] = [];
  const fs1 = await runBrowserStorageScrub(stF, (m) => fsLogs.push(m));
  assert(
    fs1.fleetCachesRemoved === 3 && stF.getItem(FLEET_KEY_PREFIX + 'srv1') === null &&
      stF.getItem(FLEET_KEY_PREFIX + 'brw1') === null && stF.getItem(FLEET_KEY_PREFIX + 'orphan9') === null,
    'FS1 the scrub removes every fleet key: server tenant, browser-only tenant and unregistered id', fs1
  );
  stF.setCalls.length = 0;
  const fs2 = await runBrowserStorageScrub(stF, () => undefined);
  assert(fs2.fleetCachesRemoved === 0 && stF.setCalls.length === 0, 'FS2 a second run removes nothing and writes nothing', fs2);
  const stF3 = new MemoryStorage();
  stF3.setItem('pbc_live_tenants_v4', 'garbage');
  stF3.setItem(FLEET_KEY_PREFIX + 'srv1', JSON.stringify(flOne));
  const fs3 = await runBrowserStorageScrub(stF3, () => undefined);
  assert(fs3.registryUnreadable && fs3.fleetCachesRemoved === 1 && stF3.getItem(FLEET_KEY_PREFIX + 'srv1') === null, 'FS3 an unreadable registry still removes the fleet key', fs3);
  assert(fsLogs.length > 0 && fsLogs.every((l) => !l.includes('srv1') && !l.includes('HOST-MARK-FL')), 'FS4 the scrub log line carries counts only', fsLogs);

  console.log('\n--- failingAssets (host names, IPs) never cached for server tenants ---');
  const faState = makeState('srv1', '');
  for (const c of Object.values(faState.controls)) (c as any).failingAssets = [{ hostName: 'HOST-MARK-FA', ipAddress: '10.80.0.1' }];
  globalStore.clear();
  StorageService.saveAssessment('srv1', faState);
  const faRaw = globalStore.getItem(ASSESSMENT_KEY_PREFIX + 'srv1')!;
  assert(!faRaw.includes('HOST-MARK-FA') && !faRaw.includes('10.80.0.1') && Object.values(JSON.parse(faRaw).controls).every((c: any) => c.failingAssets === undefined), 'FA1 saveAssessment strips failingAssets');
  StorageService.saveAssessment('brw1', faState, { keepNotes: true });
  assert(!globalStore.getItem(ASSESSMENT_KEY_PREFIX + 'brw1')!.includes('HOST-MARK-FA'), 'FA2 keepNotes no longer keeps failingAssets (#206)');
  globalStore.clear();
  globalStore.setItem(ASSESSMENT_KEY_PREFIX + 'srv1', JSON.stringify(faState));
  globalStore.setItem(ASSESSMENT_KEY_PREFIX + 'brw1', JSON.stringify(faState));
  const faSrv = StorageService.loadAssessment(makeTenant('srv1', true));
  const faBrw = StorageService.loadAssessment(makeTenant('brw1', false));
  assert(
    Object.values(faSrv.controls).every((c) => c.failingAssets === undefined) && Object.values(faBrw.controls).every((c) => c.failingAssets === undefined),
    'FA3 loadAssessment drops failingAssets for a server tenant and for a browser-only one'
  );
  const stFA = new MemoryStorage();
  stFA.setItem('pbc_live_tenants_v4', JSON.stringify([{ id: 'srv1', serverBacked: true }]));
  // no notes in the fixture, so only the failing-asset lists can make the scrub rewrite a key
  const faNoNotes = stripImplementationNotesForCache(faState);
  stFA.setItem(ASSESSMENT_KEY_PREFIX + 'srv1', JSON.stringify(faNoNotes));
  stFA.setItem(ASSESSMENT_KEY_PREFIX + 'orphan9', JSON.stringify(faNoNotes));
  const fa4 = await runBrowserStorageScrub(stFA, () => undefined);
  assert(
    fa4.failingAssetListsCleared === 2 * Object.keys(faState.controls).length && !stFA.getItem(ASSESSMENT_KEY_PREFIX + 'orphan9')!.includes('HOST-MARK-FA') &&
      !stFA.getItem(ASSESSMENT_KEY_PREFIX + 'srv1')!.includes('HOST-MARK-FA'),
    'FA4 the scrub clears failingAssets for a registered server tenant and for an unregistered id', fa4
  );
  const faBefore = JSON.stringify(faState);
  const faOut = stripFailingAssetsForCache(faState);
  assert(Object.values(faOut.controls).every((c) => c.failingAssets === undefined) && JSON.stringify(faState) === faBefore, 'FA5 stripFailingAssetsForCache never mutates its input');

  const stFB = new MemoryStorage();
  stFB.setItem('pbc_live_tenants_v4', JSON.stringify([{ id: 'brw1' }]));
  const faBrwState = makeState('brw1', 'BRW-NOTE-6');
  for (const c of Object.values(faBrwState.controls)) (c as any).failingAssets = [{ hostName: 'HOST-MARK-FA', ipAddress: '10.80.0.1' }];
  stFB.setItem(ASSESSMENT_KEY_PREFIX + 'brw1', JSON.stringify(faBrwState));
  const fa6 = await runBrowserStorageScrub(stFB, () => undefined);
  const fa6Raw = stFB.getItem(ASSESSMENT_KEY_PREFIX + 'brw1')!;
  assert(
    fa6.failingAssetListsCleared === Object.keys(faBrwState.controls).length && !fa6Raw.includes('HOST-MARK-FA') && fa6Raw.includes('BRW-NOTE-6') && fa6.keptBrowserOnly === 1,
    'FA6 the scrub clears failingAssets of a browser-only tenant and keeps its notes', fa6
  );
  const fa7a = stripFailingAssetsJson(JSON.stringify({ controls: { X: { id: 'X', implementationNotes: 'N', failingAssets: [{ hostName: 'h' }] } } }));
  const fa7Parsed = fa7a.json ? JSON.parse(fa7a.json) : null;
  const fa7Raw = '{"controls":{}}';
  const fa7c = stripFailingAssetsJson(fa7Raw);
  const fa7b = stripFailingAssetsJson('garbage');
  assert(
    fa7a.changed && fa7a.cleared === 1 && fa7Parsed.controls.X.implementationNotes === 'N' && fa7Parsed.controls.X.failingAssets === undefined &&
      !fa7b.changed && fa7b.json === null && fa7b.cleared === 0 && !fa7c.changed && fa7c.json === fa7Raw && fa7c.cleared === 0,
    'FA7 stripFailingAssetsJson clears only the lists, never throws and returns the same string when unchanged'
  );

  const readSrcN = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8').replace(/\r\n/g, '\n');
  const fleetCallers: string[] = [];
  const walkFleet = (dir: string): void => {
    for (const e of fs.readdirSync(path.join(process.cwd(), dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) walkFleet(rel);
      else if (/\.tsx?$/.test(e.name) && /\b(getEnclaveFleet|saveEnclaveFleet|clearEnclaveFleet|saveAssetRecord)\(/.test(readSrcN(rel))) fleetCallers.push(rel);
    }
  };
  for (const d of ['src/components', 'src/context', 'src/hooks']) walkFleet(d);
  const tenantCtxSrc = readSrcN('src/context/TenantContext.tsx');
  assert(fleetCallers.length === 0 && !tenantCtxSrc.includes('clearEnclaveFleet(') && tenantCtxSrc.includes('removeLegacyFleetCache(localStorage, target.id)'), 'FSrc1 no screen or context reads or writes the fleet any more; moving to the server still removes the old copy', fleetCallers);
  const scrubSrc = readSrcN('src/services/browserStorageScrub.ts');
  assert(scrubSrc.indexOf('FLEET_KEY_PREFIX)) continue') > 0 && scrubSrc.indexOf('FLEET_KEY_PREFIX)) continue') < scrubSrc.indexOf('const registry = readRegistryIds(storage)'), 'FSrc2 the fleet keys are removed before the registry is read');
  assert(readSrcN('src/data/storage/offboardingEngine.ts').includes('removeOrganizationCache(') && readSrcN('src/services/organizationCache.ts').includes('FLEET_KEY_PREFIX'), 'FSrc3 offboarding purges the fleet key');

  console.log('\n--- Organizations the server no longer lists (#430) ---');
  const KNOWN = 'pbc_server_organizations_v1';
  const orgKeys = (id: string): string[] => [
    ASSESSMENT_KEY_PREFIX + id, `${ASSESSMENT_KEY_PREFIX}${id}::p1`, LEGACY_ASSESSMENT_KEY_PREFIX + id, LEDGER_KEY_PREFIX + id, FLEET_KEY_PREFIX + id,
    `pbc_enclave_assets_v1_${id}`, `pbc_overlay_filters_${id}`, `pbc_active_program_${id}`, `pbc_catalog_update_reviewed_${id}_p1_r1_u1`,
  ];
  const seeded = (ids: string[], record?: unknown, store = new MemoryStorage()): MemoryStorage => {
    for (const id of ids) for (const k of orgKeys(id)) store.setItem(k, 'x');
    if (record !== undefined) store.setItem(KNOWN, typeof record === 'string' ? record : JSON.stringify(record));
    return store;
  };
  const kept = (store: MemoryStorage, id: string) => orgKeys(id).every((k) => store.getItem(k) !== null);
  const gone = (store: MemoryStorage, id: string) => orgKeys(id).every((k) => store.getItem(k) === null);
  const listing = (ids: string[], userId = 'u1') => ({ userId, listedIds: ids, memberIds: ids });
  const recordIs = (store: MemoryStorage, expected: unknown) => store.getItem(KNOWN) === JSON.stringify(expected);

  const oc1 = seeded(['a', 'b'], { u1: ['a', 'b'] });
  const n1 = reconcileOrganizationCaches(oc1, listing(['a']), []);
  assert(JSON.stringify(n1) === JSON.stringify(['b']) && gone(oc1, 'b') && kept(oc1, 'a') && recordIs(oc1, { u1: ['a', 'b'] }), 'OC1 after sign-out, a recorded organization that is no longer listed loses every key, ledger included', n1);
  const oc11 = seeded(['a'], { u1: ['a'] });
  assert(reconcileOrganizationCaches(oc11, listing(['a']), [{ id: 'a', serverBacked: true }]).length === 0 && kept(oc11, 'a'), 'OC11 an organization still listed keeps its keys');
  const oc2 = seeded(['b']);
  reconcileOrganizationCaches(oc2, listing(['a']), [{ id: 'b', serverBacked: true }]);
  assert(gone(oc2, 'b'), 'OC2 a cached server-backed organization that is no longer listed loses its keys with no record yet');
  const oc3 = seeded(['c'], { u1: ['c'] });
  assert(reconcileOrganizationCaches(oc3, listing([]), [{ id: 'c' }]).length === 0 && kept(oc3, 'c'), 'OC3 a browser-only organization is never touched');
  const oc4 = seeded(['x']);
  reconcileOrganizationCaches(oc4, listing([]), []);
  assert(kept(oc4, 'x'), 'OC4 an id in neither the record nor the cached list is never examined');
  const oc5 = seeded(['b'], { u1: ['b'], u2: ['b'] });
  reconcileOrganizationCaches(oc5, listing([]), []);
  assert(kept(oc5, 'b') && recordIs(oc5, { u2: ['b'] }), 'OC5a another account\'s record keeps the cache', oc5.getItem(KNOWN));
  reconcileOrganizationCaches(oc5, listing([], 'u2'), []);
  assert(gone(oc5, 'b') && recordIs(oc5, { u2: ['b'] }), 'OC5b its keys go once that account no longer lists it either, and it stays recorded until its evidence is gone');
  const oc6 = seeded(['b'], 'garbage');
  assert(reconcileOrganizationCaches(oc6, listing(['a']), [{ id: 'b', serverBacked: true }]).length === 0 && kept(oc6, 'b') && recordIs(oc6, { u1: ['a'] }), 'OC6 an unreadable record deletes nothing and is written afresh');
  class BlockedRemoval extends MemoryStorage {
    removeItem(_k: string): void { throw new Error('blocked'); }
  }
  const oc7 = seeded(['b'], { u1: ['b'] }, new BlockedRemoval());
  let n7: string[] | null = null;
  try { n7 = reconcileOrganizationCaches(oc7, listing([]), []); } catch {}
  assert((n7 as string[] | null)?.length === 0 && recordIs(oc7, { u1: ['b'] }), 'OC7 a removal that fails does not throw, and stays recorded for the next sync', n7);
  const oc8 = seeded(['t1', 't10']);
  assert(removeOrganizationCache(oc8, 't1') && gone(oc8, 't1') && kept(oc8, 't10'), 'OC8 removing t1 leaves every key of t10');
  assert(!readSrcN('src/services/organizationCache.ts').includes('console.'), 'OC9 the cache removal logs nothing');
  const syncStart = tenantCtxSrc.indexOf('const syncTenantsFromServer = useCallback');
  const syncBody = tenantCtxSrc.slice(syncStart, tenantCtxSrc.indexOf('catch (err', syncStart));
  const removeLine = syncBody.split('\n').find((l) => l.includes('removeDroppedOrganizations(')) ?? '';
  const currentLine = syncBody.split('\n').find((l) => l.includes('const isCurrent')) ?? '';
  assert(
    tenantCtxSrc.split('removeDroppedOrganizations(').length === 2 && syncBody.indexOf("outcome: 'verified'") > 0 && syncBody.indexOf('removeDroppedOrganizations(') > syncBody.indexOf("outcome: 'verified'") &&
      removeLine.includes('listed.listing && isCurrent()') && removeLine.includes('void ') &&
      currentLine.includes('teamEpoch.current') && currentLine.includes('syncSeq.current') && currentLine.includes('tabOwnsStoredSession()'),
    'OC10 the sync removes caches only after a verified, complete answer for this tab\'s own session', removeLine,
  );

  console.log('\n--- Evidence and failed moves of a dropped organization (#432) ---');
  const evidenceKeys = (id: string): string[] => [`pbc_evidence_${id}_e1`, `pbc_evidence_${id}_e2`];
  const vault = (ids: string[]) => {
    const keys = new Set(ids.flatMap(evidenceKeys));
    const calls: string[] = [];
    const clear = async (id: string): Promise<void> => {
      calls.push(id);
      for (const k of [...keys]) if (k.startsWith(`pbc_evidence_${id}_`)) keys.delete(k);
    };
    const has = (id: string) => evidenceKeys(id).every((k) => keys.has(k));
    const lacks = (id: string) => evidenceKeys(id).every((k) => !keys.has(k));
    return { calls, clear, has, lacks };
  };
  const always = () => true;
  const called = (v: { calls: string[] }, ids: string[]) => JSON.stringify(v.calls) === JSON.stringify(ids);

  const oe1 = seeded(['a', 'b'], { u1: ['a', 'b'] });
  const v1 = vault(['a', 'b']);
  await removeDroppedOrganizations(oe1, listing(['a']), [], v1.clear, always);
  assert(called(v1, ['b']) && v1.lacks('b') && v1.has('a') && recordIs(oe1, { u1: ['a'] }), 'OE1 a dropped organization loses its evidence and then leaves the record', v1.calls);

  const oe2 = seeded(['a', 'c'], { u1: ['a', 'c'] });
  const v2 = vault(['a', 'c']);
  await removeDroppedOrganizations(oe2, listing(['a']), [{ id: 'c' }], v2.clear, always);
  assert(called(v2, []) && v2.has('a') && v2.has('c'), 'OE2 a browser-only organization keeps its evidence', v2.calls);

  const oe3 = seeded(['a', 'b'], { u1: ['a', 'b'] });
  const v3 = vault(['a', 'b']);
  let oe3Threw = false;
  await removeDroppedOrganizations(oe3, listing(['a']), [], async () => { throw new Error('idb'); }, always).catch(() => { oe3Threw = true; });
  const stillRecorded = recordIs(oe3, { u1: ['a', 'b'] });
  await removeDroppedOrganizations(oe3, listing(['a']), [], v3.clear, always);
  assert(!oe3Threw && stillRecorded && called(v3, ['b']) && recordIs(oe3, { u1: ['a'] }), 'OE3 a failed evidence removal does not throw, stays recorded and is retried by the next sync', v3.calls);

  const oe4 = seeded(['a', 'b'], { u1: ['a', 'b'] });
  let current4 = true;
  let writes4 = -1;
  await removeDroppedOrganizations(oe4, listing(['a']), [], async () => { writes4 = oe4.setCalls.length; current4 = false; }, () => current4);
  assert(writes4 >= 0 && !oe4.setCalls.slice(writes4).includes(KNOWN) && recordIs(oe4, { u1: ['a', 'b'] }), 'OE4 a sync that is no longer current forgets nothing', oe4.getItem(KNOWN));

  const oe5 = seeded(['a', 'b', 'c'], { u1: ['a', 'b', 'c'] });
  const v5 = vault(['a', 'b', 'c']);
  let current5 = true;
  await removeDroppedOrganizations(oe5, listing(['a']), [], async (id) => { await v5.clear(id); current5 = false; }, () => current5);
  assert(called(v5, ['b']) && v5.has('c') && recordIs(oe5, { u1: ['a', 'b', 'c'] }), 'OE5 once the sync is stale no further evidence is removed', v5.calls);

  const oe6 = seeded(['b'], { u1: ['b'], u2: ['b'] });
  const v6 = vault(['b']);
  await removeDroppedOrganizations(oe6, listing([]), [], v6.clear, always);
  assert(called(v6, []) && v6.has('b') && kept(oe6, 'b') && recordIs(oe6, { u2: ['b'] }), 'OE6 another account\'s record keeps the evidence', v6.calls);

  const oe7 = seeded(['b'], 'garbage');
  const v7 = vault(['b']);
  await removeDroppedOrganizations(oe7, listing([]), [{ id: 'b', serverBacked: true }], v7.clear, always);
  assert(called(v7, []) && v7.has('b'), 'OE7 an unreadable record removes no evidence', v7.calls);

  const NOTES = 'pbc_failed_move_notes_v1_old1';
  const CONTROL_MOVES = 'pbc_failed_control_moves_v1';
  const movedTo = (): MemoryStorage => {
    const store = seeded(['a', 'b'], { u1: ['a', 'b'] });
    store.setItem(CONTROL_MOVES, JSON.stringify([{ fromTenantId: 'old1', toTenantId: 'b', at: 'x', controlIds: ['c1'] }]));
    store.setItem(NOTES, JSON.stringify({ c1: { status: 'IMPLEMENTED', implementationNotes: 'n', responsibleRole: 'r' } }));
    return store;
  };
  const oe8 = movedTo();
  await removeDroppedOrganizations(oe8, listing(['a']), [], vault(['a', 'b']).clear, always);
  const oe8b = movedTo();
  await removeDroppedOrganizations(oe8b, listing(['a']), [{ id: 'old1' }], vault(['a', 'b']).clear, always);
  assert(
    oe8.getItem(NOTES) === null && oe8.getItem(CONTROL_MOVES) === null && oe8b.getItem(NOTES) !== null && oe8b.getItem(CONTROL_MOVES) !== null,
    'OE8 the failed-move notes and record of a dropped organization go, unless the old id is still a browser-only organization',
  );

  const helperStart = tenantCtxSrc.indexOf('const clearOrganizationEvidence');
  const helper = helperStart < 0 ? '' : tenantCtxSrc.slice(helperStart, tenantCtxSrc.indexOf('\n};', helperStart));
  assert(
    helper.includes('EvidenceVault.clearTenantStrict(') && helper.includes('listLocalEvidenceCopies(') && !helper.includes('console.') && !helper.includes('catch'),
    'OE9 the evidence removal uses the strict clear, finds legacy copies, swallows and logs nothing', helper,
  );

  console.log('\n--- Browser-only organizations parked at sign-out (#435) ---');
  const REG = 'pbc_live_tenants_v4';
  const srv1 = makeTenant('srv1', true);
  const brw1 = makeTenant('brw1', false);
  const draft: Tenant = { ...makeTenant('tenant-live-default-01', false), isConfigured: false };
  const u1 = { id: 'u1', roles: { srv1: 'VIEWER' as const, brw1: 'TENANT_OWNER' as const } };
  const signedIn = (): MemoryStorage => {
    const store = new MemoryStorage();
    store.setItem(REG, JSON.stringify([srv1, brw1]));
    for (const id of ['srv1', 'brw1']) store.setItem(ASSESSMENT_KEY_PREFIX + id, JSON.stringify(makeState(id, `n ${MARKER}`)));
    return store;
  };
  const signedOut = (): MemoryStorage => {
    const store = signedIn();
    parkBrowserOnlyOrganizations(store, [srv1, brw1], u1);
    return store;
  };
  const registry = (store: MemoryStorage) => JSON.parse(store.getItem(REG) ?? '[]') as Tenant[];
  const parked1 = [{ ...brw1, parkedFor: { userId: 'u1', role: 'TENANT_OWNER' } }];
  const notesKept = (store: MemoryStorage, id: string) => store.getItem(ASSESSMENT_KEY_PREFIX + id)!.includes(MARKER);

  const bo1 = signedOut();
  assert(JSON.stringify(registry(bo1)) === JSON.stringify(parked1), 'BO1 sign-out leaves only the browser-only organization in the registry, parked with its account and role', registry(bo1));

  const bo2 = signedOut();
  bo2.setItem(REG, JSON.stringify(withParkedOrganizations(bo2, [draft])));
  const rBo2 = await runBrowserStorageScrub(bo2, () => undefined);
  assert(notesKept(bo2, 'brw1') && !notesKept(bo2, 'srv1') && rBo2.keptBrowserOnly === 1, 'BO2 the scrub at the next load keeps the notes of a parked organization and not those of a server one', rBo2);

  const bo3 = signedOut();
  const mine = parkedOrganizationsOf(bo3, 'u1');
  const theirs = parkedOrganizationsOf(bo3, 'u2');
  assert(
    JSON.stringify(mine) === JSON.stringify({ tenants: [brw1], roles: { brw1: 'TENANT_OWNER' } }) && theirs.tenants.length === 0 && Object.keys(theirs.roles).length === 0,
    'BO3 only the account that signed out gets its organization and role back', mine,
  );

  const bo4 = signedOut();
  bo4.setItem(REG, JSON.stringify(withParkedOrganizations(bo4, [srv1, brw1])));
  await runBrowserStorageScrub(bo4, () => undefined);
  assert(JSON.stringify(registry(bo4)) === JSON.stringify([srv1, brw1]) && notesKept(bo4, 'brw1'), 'BO4 once restored the entry is written unparked and once, and keeps its notes', registry(bo4));

  const bo5 = signedOut();
  parkBrowserOnlyOrganizations(bo5, [makeTenant('srv2', true)], { id: 'u2', roles: { srv2: 'VIEWER' } });
  const bo5b = signedOut();
  parkBrowserOnlyOrganizations(bo5b, [brw1], u1);
  assert(
    JSON.stringify(registry(bo5)) === JSON.stringify(parked1) && JSON.stringify(registry(bo5b)) === JSON.stringify(parked1),
    'BO5 another account signing out keeps the parked entry and adds no server one; parking twice gives one entry', registry(bo5),
  );

  const bo6 = new MemoryStorage();
  bo6.setItem(REG, JSON.stringify([{ ...makeTenant(draft.id, false), parkedFor: { userId: 'u1' } }]));
  const bo6Out = withParkedOrganizations(bo6, [draft]);
  assert(bo6Out.length === 2 && bo6Out[1].parkedFor?.userId === 'u1', 'BO6 a first-run draft does not displace a parked organization with the placeholder id', bo6Out);

  const bo7 = seeded(['a', 'b', 'brw1'], { u1: ['a', 'b'] });
  bo7.setItem(REG, JSON.stringify(parked1));
  const n7b = reconcileOrganizationCaches(bo7, listing(['a']), withParkedOrganizations(bo7, []));
  assert(JSON.stringify(n7b) === JSON.stringify(['b']) && kept(bo7, 'brw1'), 'BO7 a sync removes nothing of a parked organization', n7b);

  const bo8 = new MemoryStorage();
  bo8.setItem(REG, JSON.stringify([srv1]));
  parkBrowserOnlyOrganizations(bo8, [srv1], u1);
  const bo8b = new MemoryStorage();
  bo8b.setItem(REG, 'garbage');
  let bo8Threw = false;
  try { parkedOrganizationsOf(bo8b, 'u1'); parkBrowserOnlyOrganizations(bo8b, [srv1], u1); } catch { bo8Threw = true; }
  assert(
    bo8.getItem(REG) === null && !bo8Threw && parkedOrganizationsOf(bo8b, 'u1').tenants.length === 0,
    'BO8 with nothing to park the registry key goes; an unreadable registry never throws',
  );

  const bo9 = movedTo();
  bo9.setItem(REG, JSON.stringify([{ ...makeTenant('old1', false), parkedFor: { userId: 'u2' } }]));
  await removeDroppedOrganizations(bo9, listing(['a']), withParkedOrganizations(bo9, []), vault(['a', 'b']).clear, always);
  assert(bo9.getItem(NOTES) !== null && bo9.getItem(CONTROL_MOVES) !== null, 'BO9 the failed-move notes and record of a parked organization stay');

  const resetStart = tenantCtxSrc.indexOf('const resetForSignOut = useCallback');
  const resetBody = tenantCtxSrc.slice(resetStart, tenantCtxSrc.indexOf('}, [commitPrograms, dropLiveData]);', resetStart));
  const removalLine = resetBody.split('\n').find((l) => l.includes('.forEach(k => localStorage.removeItem(k))')) ?? '';
  const authStart = tenantCtxSrc.indexOf('const syncAuthUser = useCallback');
  const authBody = tenantCtxSrc.slice(authStart, tenantCtxSrc.indexOf('}, [liveTenants', authStart));
  const initialStart = tenantCtxSrc.indexOf('useState<Tenant[]>(() => {');
  const initialBody = tenantCtxSrc.slice(initialStart, tenantCtxSrc.indexOf('// Active tenant', initialStart));
  assert(
    resetBody.indexOf('tabOwnsStoredSession()') > 0 && resetBody.indexOf('parkBrowserOnlyOrganizations(') > resetBody.indexOf('tabOwnsStoredSession()') &&
      removalLine.includes('CURRENT_USER_KEY') && !removalLine.includes('LIVE_TENANTS_STORAGE_KEY') && authBody.includes('parkedOrganizationsOf(') && initialBody.includes('parkedFor'),
    'BO10 sign-out parks before clearing and keeps the registry, sign-in restores, and the first load hides parked entries', removalLine,
  );

  const bo11 = signedOut();
  parkBrowserOnlyOrganizations(bo11, [makeTenant('brw2', false)], { roles: {} } as unknown as typeof u1);
  const bo11Reg = registry(bo11) as Tenant[];
  assert(
    JSON.stringify(bo11Reg.filter(t => t.id !== 'brw2')) === JSON.stringify(parked1) && bo11Reg.find(t => t.id === 'brw2')?.parkedFor?.userId === '' &&
      parkedOrganizationsOf(bo11, '').tenants.length === 0,
    'BO11 parking without a user keeps what is already parked, and parks the rest for nobody so that no sign-in receives it', bo11Reg,
  );

  console.log('\n--- A configured organization under the placeholder id is not a draft (#450) ---');
  const listed = parseServerTenants({ tenants: [{ id: 'real', role: 'TENANT_OWNER' }] });
  const placeholderRun = async (isConfigured: boolean) => {
    const store = new MemoryStorage();
    const held: Tenant = { ...makeTenant(draft.id, false), isConfigured };
    store.setItem(REG, JSON.stringify([held]));
    store.setItem(ASSESSMENT_KEY_PREFIX + held.id, JSON.stringify(makeState(held.id, `n ${MARKER}`)));
    store.setItem(REG, JSON.stringify(withParkedOrganizations(store, mergeServerTenants([held], listed).tenants)));
    const result = await runBrowserStorageScrub(store, () => undefined);
    return { held: registry(store).some((t) => t.id === held.id), notes: notesKept(store, held.id), kept: result.keptBrowserOnly };
  };
  const bo12 = await placeholderRun(true);
  assert(bo12.held && bo12.notes && bo12.kept === 1, 'BO12 it stays registered beside a server organization and keeps its notes', bo12);
  const bo13 = await placeholderRun(false);
  assert(!bo13.held && !bo13.notes && bo13.kept === 0, 'BO13 an unfinished draft is dropped and its notes are not kept', bo13);

  console.log('\n--- Parked organizations an administrator may take over (#449) ---');
  const SAVED = '2026-11-30T10:00:00.000Z';
  const lo1 = signedOut();
  const lo1Mine = listParkedOrganizations(lo1, 'u1');
  const lo1Theirs = listParkedOrganizations(lo1, 'u2');
  const lo1Undated = lo1Mine[0]?.lastSaved;
  lo1.setItem(ASSESSMENT_KEY_PREFIX + 'brw1', JSON.stringify({ ...makeState('brw1', ''), lastSaved: SAVED }));
  assert(
    lo1Mine.length === 1 && lo1Mine[0].id === 'brw1' && lo1Mine[0].parkedFor === 'this_account' && lo1Undated === null &&
      lo1Theirs[0]?.parkedFor === 'other_account' && listParkedOrganizations(lo1, 'u1')[0].lastSaved === SAVED,
    'LO1 a parked organization is listed, with whose it is and only a real date', lo1Mine,
  );
  const lo2 = signedIn();
  parkBrowserOnlyOrganizations(lo2, [{ ...brw1, name: 'SECRET-ORG-NAME' }], { id: '', roles: {} });
  const lo2Out = JSON.stringify(listParkedOrganizations(lo2, 'u1'));
  assert(lo2Out.includes('"nobody"') && !lo2Out.includes('SECRET-ORG-NAME') && !lo2Out.includes(MARKER), 'LO2 parked for nobody is said so, and no name or note leaves the module', lo2Out);
  const lo3 = signedOut();
  assert(
    JSON.stringify(parkedOrganization(lo3, 'brw1')) === JSON.stringify(brw1) && parkedOrganization(lo3, 'srv1') === null && parkedOrganization(lo3, 'nope') === null,
    'LO3 the parked entry comes back without parkedFor; anything else is null',
  );
  const lo4 = signedOut();
  lo4.setItem(REG, JSON.stringify(withParkedOrganizations(lo4, [srv1, parkedOrganization(lo4, 'brw1')!])));
  await runBrowserStorageScrub(lo4, () => undefined);
  assert(JSON.stringify(registry(lo4)) === JSON.stringify([srv1, brw1]) && notesKept(lo4, 'brw1') && parkedOrganizationsOf(lo4, 'u1').tenants.length === 0, 'LO4 taken over, it is written once and unparked, and keeps its notes', registry(lo4));
  const lo5 = signedOut();
  const lo5Removed = removeParkedOrganization(lo5, 'brw1');
  const lo5b = signedIn();
  const lo5bBefore = lo5b.getItem(REG);
  const lo5c = new MemoryStorage();
  lo5c.setItem(REG, 'garbage');
  assert(
    lo5Removed && parkedOrganization(lo5, 'brw1') === null && !removeParkedOrganization(lo5b, 'brw1') && lo5b.getItem(REG) === lo5bBefore && !removeParkedOrganization(lo5c, 'brw1'),
    'LO5 only a parked entry is removed; an unparked one stays, an unreadable registry never throws',
  );
  const leftoverHook = readSrcN('src/hooks/useLeftoverOrganizations.ts');
  const removeAt = leftoverHook.indexOf('const remove = useCallback');
  const removeBody = leftoverHook.slice(removeAt, leftoverHook.indexOf('\n  }, [', removeAt));
  const attachAt = tenantCtxSrc.indexOf('const attachBrowserOrganization = useCallback');
  const attachBody = tenantCtxSrc.slice(attachAt, tenantCtxSrc.indexOf('\n  }, [', attachAt));
  assert(
    !leftoverHook.includes('console.') && removeAt > 0 && removeBody.indexOf('getPlatformStatus(') > 0 && removeBody.indexOf('getPlatformStatus(') < removeBody.indexOf('clearOrganizationEvidence(') &&
      leftoverHook.includes("'BROWSER_ORGANIZATION_ATTACHED'") && leftoverHook.includes("'BROWSER_ORGANIZATION_REMOVED'") &&
      attachAt > 0 && ['getPlatformStatus(', 'tabOwnsStoredSession()'].every((t) => attachBody.includes(t)),
    'LO6 both actions ask the server first, record themselves and log nothing',
  );
  const reattachAt = leftoverHook.indexOf('const reattach = useCallback');
  const reattachBody = leftoverHook.slice(reattachAt, leftoverHook.indexOf('\n  }, [', reattachAt));
  assert(
    reattachAt > 0 && reattachBody.indexOf("return 'duplicate'") > 0 && reattachBody.indexOf("return 'duplicate'") < reattachBody.indexOf('attachBrowserOrganization(') &&
      reattachBody.includes('normalizeOrgName(') && !attachBody.includes("'duplicate'"),
    'LO7 a re-attach under a name the list already has is refused before anything is written; a take over is not held to a name (#465)',
  );

  console.log('\n--- Repeated entries in the list (#465) ---');
  const org = (id: string, name: string, domain: string, over: Partial<Tenant> = {}): Tenant =>
    ({ id, name, domain, isConfigured: true, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-02-01T00:00:00Z', primaryFramework: 'CMMC_L1', ...over }) as unknown as Tenant;
  const idsOf = (list: Tenant[]) => list.map((t) => t.id).join();
  const draftOf = (id: string, name: string, domain: string, updatedAt = '2026-02-01T00:00:00Z') => org(id, name, domain, { isConfigured: false, updatedAt });
  const pairs: Array<[string, Tenant, Tenant]> = [
    ['the same email domain', org('tenant-a-1111', 'Alpha Division', 'acme.test'), org('tenant-b-2222', 'Beta Division', 'acme.test', { updatedAt: '2026-03-01T00:00:00Z' })],
    ['the same name once legal suffixes are dropped', org('tenant-a-1111', 'Acme LLC', ''), org('tenant-b-2222', 'Acme, Inc.', '', { updatedAt: '2026-03-01T00:00:00Z' })],
  ];
  for (const [label, a, b] of pairs) {
    const dd = new MemoryStorage();
    dd.setItem(ASSESSMENT_KEY_PREFIX + a.id, JSON.stringify(makeState(a.id, `a ${MARKER}`)));
    dd.setItem(ASSESSMENT_KEY_PREFIX + b.id, JSON.stringify(makeState(b.id, `b ${MARKER}`)));
    const kept = deduplicateTenants([a, b]);
    // Written the way the persist effect writes it, then the scrub of the next page load
    dd.setItem('pbc_live_tenants_v4', JSON.stringify(stripTenantRegistryForCache(kept)));
    const ddScrub = await runBrowserStorageScrub(dd, () => undefined);
    assert(
      idsOf(kept) === 'tenant-a-1111,tenant-b-2222' && ddScrub.scrubbed === 0 && ddScrub.keptBrowserOnly === 2 &&
        dd.getItem(ASSESSMENT_KEY_PREFIX + a.id)!.includes(MARKER) && dd.getItem(ASSESSMENT_KEY_PREFIX + b.id)!.includes(MARKER),
      `DD1 two configured browser-only organizations with ${label} both stay listed and keep their notes`,
      { kept: idsOf(kept), ddScrub },
    );
  }
  const real = org('tenant-real-1', 'Acme LLC', 'acme.test');
  assert(
    idsOf(deduplicateTenants([draftOf('tenant-draft-1', 'Acme', 'acme.test'), org('tenant-other-9', 'Other', 'other.test'), real])) === 'tenant-real-1,tenant-other-9' &&
      idsOf(deduplicateTenants([real, draftOf('tenant-draft-1', 'Acme', 'acme.test')])) === 'tenant-real-1',
    'DD2 an unfinished draft for a configured organization is dropped, whichever comes first, and the organization takes its place',
  );
  assert(
    idsOf(deduplicateTenants([draftOf('tenant-live-default-01', 'Acme', 'acme.test'), draftOf('tenant-draft-2', 'Acme', 'acme.test', '2026-03-01T00:00:00Z')])) === 'tenant-draft-2' &&
      idsOf(deduplicateTenants([draftOf('tenant-draft-2', 'Acme', 'acme.test', '2026-03-01T00:00:00Z'), draftOf('tenant-live-default-01', 'Acme', 'acme.test')])) === 'tenant-draft-2' &&
      idsOf(deduplicateTenants([draftOf('tenant-draft-1', 'Acme', 'acme.test'), draftOf('tenant-draft-3', 'Other', 'other.test')])) === 'tenant-draft-1,tenant-draft-3',
    'DD3 a doubled draft is still collapsed to the newer one; drafts for different organizations both stay',
  );
  const legacy = { id: 'tenant-legacy-1', name: 'Acme', domain: 'acme.test', createdAt: '2025-01-01T00:00:00Z' } as unknown as Tenant;
  const onServer = org('tenant-srv-1', 'Acme LLC', 'acme.test', { serverBacked: true });
  assert(
    idsOf(deduplicateTenants([real, { ...real, name: 'Renamed' }, onServer, org('tenant-srv-2', 'Acme LLC', 'acme.test', { serverBacked: true }), legacy])) === 'tenant-real-1,tenant-srv-1,tenant-srv-2,tenant-legacy-1' &&
      deduplicateTenants([real, { ...real, name: 'Renamed' }])[0].name === 'Acme LLC' &&
      deduplicateTenants([null as unknown as Tenant, { name: 'no id' } as unknown as Tenant]).length === 0,
    'DD4 a repeated id is dropped; organizations on the server and an entry of unknown state are never merged; an entry without an id is left out',
  );

  console.log('\n--- Caches no list points at (#448) ---');
  const NOTHING = new Set<string>();
  const old9State = (over: Partial<AssessmentState> = {}): AssessmentState => ({ ...makeState('old9', `n ${MARKER}`), ...over });
  const withOld9 = (state: AssessmentState | string = old9State()): MemoryStorage => {
    const store = signedIn();
    store.setItem(ASSESSMENT_KEY_PREFIX + 'old9', typeof state === 'string' ? state : JSON.stringify(state));
    return store;
  };
  const found = (store: MemoryStorage, serverIds: ReadonlySet<string> = NOTHING) => findLeftoverOrganizations(store, serverIds).map((l) => l.id);
  const lf1 = findLeftoverOrganizations(withOld9(), NOTHING);
  assert(lf1.length === 1 && lf1[0].id === 'old9' && lf1[0].answeredControls === 1 && !JSON.stringify(lf1).includes(MARKER), 'LF1 only the unregistered cache is found, and no note leaves the module', lf1);

  const lf2With = (key: string, value: unknown) => {
    const store = withOld9();
    store.setItem(key, JSON.stringify(value));
    return found(store);
  };
  const lf2 = [
    lf2With(REG, [srv1, brw1, makeTenant('old9', false)]),
    lf2With(REG, [srv1, brw1, { ...makeTenant('old9', false), parkedFor: { userId: 'u2' } }]),
    lf2With('pbc_server_organizations_v1', { u2: ['old9'] }),
    found(withOld9(), new Set(['old9'])),
    lf2With('pbc_failed_moves_v1', [{ fromTenantId: 'old9', toTenantId: 'srv1', at: 'x', assetsFailed: 1 }]),
    lf2With('pbc_failed_control_moves_v1', [{ fromTenantId: 'x', toTenantId: 'old9', at: 'x', controlIds: ['c1'] }]),
  ];
  assert(lf2.every((ids) => ids.length === 0), 'LF2 registered, parked, recorded, on the server or in a failed move: not offered', lf2);

  const lf3Program = withOld9();
  lf3Program.setItem(`${ASSESSMENT_KEY_PREFIX}old9::p1`, JSON.stringify(old9State()));
  const lf3 = [found(withOld9(old9State({ objectivesMigratedAt: SAVED }))), found(withOld9(old9State({ sspMetadataMigratedAt: SAVED }))), found(lf3Program)];
  assert(lf3.every((ids) => ids.length === 0), 'LF3 a cache with the marks of a server organization is not offered', lf3);

  const untouched = old9State();
  for (const c of Object.values(untouched.controls)) c.status = 'NOT_STARTED';
  assert(
    found(withOld9(untouched)).length === 0 && found(withOld9({ ...untouched, evidenceIndex: [{ id: 'ev-1' } as any] })).join() === 'old9',
    'LF4 an untouched cache is not offered; one evidence item is enough',
  );

  const lf5Registry = withOld9();
  lf5Registry.setItem(REG, 'garbage');
  const lf5Record = withOld9();
  lf5Record.setItem('pbc_server_organizations_v1', 'garbage');
  assert(found(lf5Registry).length === 0 && found(lf5Record).length === 0 && found(withOld9('not json {')).length === 0, 'LF5 an unreadable registry or record finds nothing; a malformed cache is skipped');

  const l1Ids = new Set(getFrameworkControls('CMMC_L1').map((c) => c.id));
  const answering = (...ids: string[]): AssessmentState => ({
    ...untouched,
    controls: Object.fromEntries(ids.map((id) => [id, { id, status: 'MET' } as any])),
    evidenceIndex: [{ id: 'ev-1' } as any],
  });
  const suggested = (...ids: string[]) => findLeftoverOrganizations(withOld9(answering(...ids)), NOTHING)[0]?.suggestedFramework;
  // Every Level 1 control is a Level 2 control too, so the Level 2 case answers one that Level 1 lacks
  const l1Only = getFrameworkControls('CMMC_L1')[0].id;
  const l2Only = getFrameworkControls('CMMC_L2').find((c) => !l1Ids.has(c.id))!.id;
  const soc2 = getFrameworkControls('SOC_2_TYPE_II')[0].id;
  assert(
    suggested(l1Only) === 'CMMC_L1' && suggested(l2Only) === 'CMMC_L2' && suggested(l1Only, l2Only) === 'CMMC_L2' && suggested(l1Only, soc2) === null && suggested() === null,
    'LF6 the framework covering the answers is suggested, the smaller CMMC level when both do, none on a tie or with nothing answered',
  );

  const lf7 = withOld9(old9State({ objectives: { o1: { objectiveId: 'o1', status: 'MET', implementationNarrative: `x ${MARKER}` } as any }, evidenceIndex: [{ id: 'ev-1' } as any] }));
  await runBrowserStorageScrub(lf7, () => undefined);
  const lf7State = JSON.parse(lf7.getItem(ASSESSMENT_KEY_PREFIX + 'old9')!) as AssessmentState;
  assert(
    found(lf7).join() === 'old9' && Object.values(lf7State.controls).every((c) => !c.implementationNotes) && lf7State.objectives!.o1.implementationNarrative === `x ${MARKER}` && lf7State.evidenceIndex.length === 1,
    'LF7 after the scrub it is still found: notes gone, narratives and evidence index kept', lf7State,
  );

  globalStore.clear();
  globalStore.setItem(REG, JSON.stringify([srv1, leftoverTenant('old9', 'N', 'CMMC_L1', SAVED)]));
  StorageService.saveAssessment('old9', makeState('old9', `new ${MARKER}`), { keepNotes: true });
  await runBrowserStorageScrub(globalStore, () => undefined);
  assert(notesKept(globalStore, 'old9') && found(globalStore).length === 0, 'LF8 once re-attached, a new note is kept and nothing is left over');

  console.log('\n================================================================');
  console.log(`📊 TEST RESULTS: ${passed} / ${total} TESTS PASSED (${Math.round((passed / total) * 100)}%)`);
  process.exit(passed === total ? 0 : 1);
}

main().catch((err) => {
  console.error('Unexpected failure:', err);
  process.exit(1);
});
