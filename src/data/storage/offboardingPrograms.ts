/**
 * Enclave offboarding handover, per program (issue #27): one package per program of the tenant, or all of them in one bundle file.
 * The server's answers (controls, notes, evidence) are fetched one program at a time and handed to the engine, which reads no
 * browser cache for a program. Ids, counts and the package content only: nothing is logged.
 */

import type { Tenant } from '../../types/tenant';
import type { Program } from '../../types/program';
import type { ControlState, EvidenceItem } from '../../types/cmmc';
import type { EnclaveAsset } from '../../types/telemetry';
import type { SspMetadataFields } from '../../types/sspMetadata';
import type { SspProfile } from '../../types/sspProfile';
import type { ControlPoamRecord } from '../../types/controlPoam';
import { controlPoamMap } from '../reports/controlPoamView';
import type { AssessmentObjective } from '../../types/assessment';
import type { ObjectiveRecord } from '../../types/controlObjectives';
import { computeSha256, canonicalJson } from '../audit/auditLogger';
import { boundaryAssets } from '../programAssets';
import { providerNameMap } from '../objectiveResponsibility';
import { generateEnclaveHandoverPackage, type EnclaveHandoverPackage } from './offboardingEngine';

export type HandoverSelection = { kind: 'all' } | { kind: 'program'; programId: string };

/** What the builder reads from the server; the dashboard binds these to ApiClient. */
export interface HandoverDeps {
  listPrograms: (tenantId: string, options: { includeArchived: boolean }) => Promise<Program[]>;
  getControls: (tenantId: string, programId: string) => Promise<ControlState[]>;
  getEvidence: (tenantId: string, programId: string) => Promise<EvidenceItem[]>;
  /** The assets the program declares (issue #26). A failure rejects the export: never a package with the wrong boundary. */
  getProgramAssets?: (tenantId: string, programId: string) => Promise<{ declared: boolean; assetIds: string[] }>;
  /** The program's SSP details (issue #84). A failure rejects the export: never a package that silently states no environment. */
  getSspMetadata?: (tenantId: string, programId: string) => Promise<{ metadata: SspMetadataFields | null }>;
  /** The program's objective answers (#293). Optional: a failure leaves the SSP with the control-level notes only, it does not reject the export. */
  getObjectives?: (tenantId: string, programId: string) => Promise<ObjectiveRecord[]>;
  /** The tenant's vendor register (#252), once per export, so the SSP names the provider of a Shared or Inherited objective. Optional: a failure gives the generic wording ("an external service provider"), it does not reject the export. */
  getVendors?: (tenantId: string) => Promise<{ id: string; name: string }[]>;
  /** The program's SSP profile (identifier, categorization, roles, maintenance). A failure rejects the export: never a package that silently states none. */
  getSspProfile?: (tenantId: string, programId: string) => Promise<{ profile: SspProfile | null }>;
  /** The program's recorded control POA&M fields (#304: dates, owners, resources, plans, milestones). A failure rejects the export: never a package that silently prints "Not recorded" for fields that exist. */
  getControlPoam?: (tenantId: string, programId: string) => Promise<ControlPoamRecord[]>;
}

export interface EnclaveHandoverBundle {
  bundleSchemaVersion: '1.0.0';
  bundleType: 'DEFENSE_ENCLAVE_OFFBOARDING_HANDOVER_BUNDLE';
  bundleId: string;
  exportTimestamp: string;
  tenantId: string;
  programCount: number;
  packages: EnclaveHandoverPackage[];
  integrityChecksum: string;
}

export interface HandoverResult {
  packages: EnclaveHandoverPackage[];
  /** Set when every program was chosen: the one file that holds the packages. */
  bundle: EnclaveHandoverBundle | null;
  /** The programs the handover covers, in package order: each one's history records the export (#423). */
  programIds: string[];
}

/**
 * Builds the handover for one program, or for every program (archived ones included, flagged in their package) of a
 * tenant. One program downloads its package; "all" downloads one bundle file (browsers block several downloads in a row).
 * Each package states its program's declared assets, or the whole inventory while the program declares none. An unknown program id rejects with "Program not found".
 */
export async function buildProgramHandover(
  tenant: Tenant,
  selection: HandoverSelection,
  assets: ReadonlyArray<EnclaveAsset> | undefined,
  deps: HandoverDeps
): Promise<HandoverResult> {
  const all = await deps.listPrograms(tenant.id, { includeArchived: true });
  // The default program first, then the order the server gave
  const ordered = [...all.filter((p) => p.isDefault), ...all.filter((p) => !p.isDefault)];
  const chosen = selection.kind === 'all' ? ordered : ordered.filter((p) => p.id === selection.programId);
  if (chosen.length === 0) throw new Error(selection.kind === 'all' ? 'The tenant has no programs to hand over' : 'Program not found');

  const single = selection.kind === 'program';
  // The vendor register's names, once per export. Nothing in the failure is kept: the SSP then names "an external service provider".
  let providerNames: Record<string, string> | undefined;
  if (deps.getVendors) {
    try {
      providerNames = providerNameMap(await deps.getVendors(tenant.id));
    } catch {
      providerNames = undefined;
    }
  }
  const packages: EnclaveHandoverPackage[] = [];
  for (const program of chosen) {
    const list = await deps.getControls(tenant.id, program.id);
    const evidence = await deps.getEvidence(tenant.id, program.id);
    const states = Object.fromEntries(list.map((c) => [c.id, c]));
    // The program's declared assets (issue #26), or the whole inventory while it declares none
    let programAssets = assets;
    if (assets && deps.getProgramAssets) {
      const membership = await deps.getProgramAssets(tenant.id, program.id);
      programAssets = boundaryAssets(assets, membership.assetIds, membership.declared);
    }
    // The program's own SSP details (environment, cloud providers, boundary text), or none while the server holds no row
    const sspMetadata = deps.getSspMetadata ? (await deps.getSspMetadata(tenant.id, program.id)).metadata ?? undefined : undefined;
    // The program's SSP profile, or none while the server holds no row
    const sspProfile = deps.getSspProfile ? (await deps.getSspProfile(tenant.id, program.id)).profile ?? undefined : undefined;
    // The program's recorded POA&M fields (#304). A failure rejects the handover (the error propagates): the package never silently loses them.
    const controlPoam = deps.getControlPoam ? controlPoamMap(await deps.getControlPoam(tenant.id, program.id)) : undefined;
    // The program's objective narratives, once per program. Nothing in the failure is kept: the SSP then prints the control-level notes only.
    let objectives: Record<string, AssessmentObjective> | undefined;
    if (deps.getObjectives) {
      try {
        const records = await deps.getObjectives(tenant.id, program.id);
        objectives = Object.fromEntries(
          records.map((r) => [
            r.objectiveId,
            // The guide supplies the text, letter and starter template when the SSP is composed
            { id: r.objectiveId, controlId: r.controlId, letter: '', text: '', status: r.status, prefilledTemplate: '', implementationNarrative: r.narrative, linkedEvidenceIds: r.linkedEvidenceIds, isAutoVerifiedByTelemetry: false, responsibility: r.responsibility ?? 'OWN', providerVendorId: r.providerVendorId ?? null } satisfies AssessmentObjective,
          ])
        );
      } catch {
        objectives = undefined;
      }
    }
    packages.push(await generateEnclaveHandoverPackage(tenant.id, tenant, programAssets, states, evidence, { program, download: single, sspMetadata, objectives, ...(providerNames ? { providerNames } : {}), ...(sspProfile ? { sspProfile } : {}), ...(controlPoam ? { controlPoam } : {}) }));
  }
  const programIds = chosen.map((p) => p.id);
  if (single) return { packages, bundle: null, programIds };

  const now = new Date().toISOString();
  const raw = {
    bundleSchemaVersion: '1.0.0' as const,
    bundleType: 'DEFENSE_ENCLAVE_OFFBOARDING_HANDOVER_BUNDLE' as const,
    bundleId: `BUNDLE-OFFBOARD-${tenant.id.toUpperCase()}-${Date.now()}`,
    exportTimestamp: now,
    tenantId: tenant.id,
    programCount: packages.length,
    packages,
  };
  const bundle: EnclaveHandoverBundle = { ...raw, integrityChecksum: await computeSha256(canonicalJson(raw)) };
  downloadHandoverBundle(bundle);
  return { packages, bundle, programIds };
}

/** Downloads the bundle as one JSON file. */
export function downloadHandoverBundle(bundle: EnclaveHandoverBundle): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeName = (bundle.packages[0]?.tenant.name || bundle.tenantId).toLowerCase().replace(/[^a-z0-9]/g, '_');
  a.href = url;
  a.download = `${safeName}_compliance_offboarding_bundle_${new Date().toISOString().split('T')[0]}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
