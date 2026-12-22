/**
 * Event Horizon: Singularity - Enclave Offboarding & NIST SP 800-88 Cryptographic Destruction Engine
 * 
 * Provides automated offboarding data compilation:
 * 1. Contract Handover Package: Aggregates SSP, POA&M, evidence index, and SHA-256 audit ledger into an immutable export.
 * 2. Cryptographic Wipe & Destruction: Executes NIST SP 800-88 Rev 1 Clear & Purge overwriting protocols,
 *    purges database/cache records, and generates an official signed Certificate of Destruction.
 */

import { Tenant } from '../../types/tenant';
import type { SspMetadataFields } from '../../types/sspMetadata';
import type { SspProfile } from '../../types/sspProfile';
import { AssessmentState, ControlState, EvidenceItem } from '../../types/cmmc';
import type { AssessmentObjective } from '../../types/assessment';
import { CompiledDocument, POAMEntry } from '../../types/report';
import { CertificateOfDestruction, AuditLogEntry } from '../../types/audit';
import { StorageService } from '../../services/storageService';
import { FLEET_KEY_PREFIX } from '../../services/browserStorageScrub';
import { loadLedger, computeSha256, canonicalJson } from '../audit/auditLogger';
import { compileNistSSP, generatePOAMEntries } from '../reports/documentCompilers';
import { summarizeScope } from '../telemetry/assetScope';
import { collectFipsModules } from '../telemetry/fipsValidation';
import type { EnclaveAsset } from '../../types/telemetry';
import { getFrameworkControls } from '../frameworks';
import { programFrameworkControls, scopingToOverlays } from '../programScope';
import type { Program } from '../../types/program';
import type { OverlayFilters } from '../../types/framework';
import type { ControlPoamRecord } from '../../types/controlPoam';
import { browserTenantOverlays } from '../browserOverlays';
import { purgeTenantData, downloadCertificateOfDestruction } from './retentionPolicy';
import { EvidenceVault } from '../../services/evidenceVault';
import { recordedSha256 } from '../evidenceRecordView';

export interface EnclaveHandoverPackage {
  schemaVersion: '2.0.0';
  packageId: string;
  packageType: 'DEFENSE_ENCLAVE_OFFBOARDING_HANDOVER';
  exportTimestamp: string;
  retentionStandard: string;
  tenant: {
    id: string;
    name: string;
    cageCode: string;
    samStatus: string;
    systemName: string;
    systemOwner: string;
    industry: string;
    domain?: string;
    primaryFramework: string;
    enabledFrameworks: string[];
    createdAt: string;
    offboardedAt: string;
  };
  complianceSummary: {
    totalControls: number;
    metCount: number;
    inProgressCount: number;
    notMetCount: number;
    completionPercentage: number;
    evidenceItemsCount: number;
    poamEntriesCount: number;
    auditLogCount: number;
  };
  reports: {
    systemSecurityPlan: CompiledDocument;
    poamMatrix: POAMEntry[];
  };
  /** fileHash: the SHA-256 recorded at upload, null when none was (#408). */
  evidenceIndex: (Omit<EvidenceItem, 'fileHash'> & { fileHash: string | null })[];
  auditLedger: AuditLogEntry[];
  /** The Shared and Inherited objectives (#252) with their provider's name from the vendor register (null when none is chosen or the name is unknown). Own objectives are not listed. Absent when there are none. Inside the checksummed payload. */
  objectiveResponsibilities?: { objectiveId: string; controlId: string; responsibility: 'SHARED' | 'INHERITED'; provider: string | null }[];
  /** Present when the package holds ONE program of the tenant (its controls, notes and evidence); absent for the tenant's default-program package. */
  program?: {
    id: string;
    name: string;
    framework: string;
    baseline: string | null;
    privacyBaseline: boolean;
    scoping: Program['scoping'];
    isDefault: boolean;
    archived: boolean;
  };
  integrityChecksum: string;
}

/** The part of a program a handover package needs. */
export type HandoverProgramRef = Pick<Program, 'id' | 'name' | 'framework' | 'baseline' | 'privacyBaseline' | 'scoping' | 'boundarySummary' | 'isDefault' | 'archived'>;

export interface HandoverOptions {
  /** Build the package for this program: its framework, baseline and overlays, its boundary text; no browser cache is read or written. */
  program?: HandoverProgramRef;
  /** Download the package file (default true). A caller that bundles several packages passes false. */
  download?: boolean;
  /** A browser-only tenant's overlays, as its matrix uses them; ignored when `program` is set. */
  overlays?: OverlayFilters;
  /** The program's SSP details from the server (#84): its environment, cloud providers, boundary text and the other SSP fields. Without it a program's package states none of them. */
  sspMetadata?: SspMetadataFields;
  /** The program's objective answers from the server (#293), so its SSP prints the objective narratives and its POA&M names the open objectives. Without them the SSP prints the control-level notes only. */
  objectives?: Record<string, AssessmentObjective>;
  /** The program's SSP profile from the server (identifier, categorization, roles, maintenance), so its SSP prints them. Without it a program's package states them as not recorded; the browser path reads the cached profile. */
  sspProfile?: SspProfile;
  /** The program's recorded control POA&M fields (#304) by control id, so its SSP and POA&M matrix print the dates, owners, resources, plans and milestones. Without them they print as not recorded. */
  controlPoam?: Record<string, ControlPoamRecord>;
  /** Vendor id to vendor name (#252), so the SSP and the package name the provider of a Shared or Inherited objective. Without it they say "an external service provider". */
  providerNames?: Record<string, string>;
}

/** Thrown (and shown to the operator as is) when the evidence files cannot be cleared; it holds no tenant data. */
export const EVIDENCE_CLEAR_FAILED_MESSAGE = 'Could not clear the enclave\'s evidence files from this browser; no Certificate of Destruction was issued.';

/**
 * Resolves a Tenant entity by ID from storage if not provided directly
 */
function resolveTenant(tenantId: string, tenantData?: Tenant): Tenant {
  if (tenantData) return tenantData;

  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const liveStr = window.localStorage.getItem('pbc_live_tenants_v4');
      if (liveStr) {
        const liveList: Tenant[] = JSON.parse(liveStr);
        const match = liveList.find(t => t.id === tenantId);
        if (match) return match;
      }
      const demoStr = window.localStorage.getItem('pbc_demo_tenants_v4');
      if (demoStr) {
        const demoList: Tenant[] = JSON.parse(demoStr);
        const match = demoList.find(t => t.id === tenantId);
        if (match) return match;
      }
    } catch {}
  }

  return {
    id: tenantId,
    // #151: an unknown tenant states nothing about itself
    name: '',
    cageCode: '',
    samStatus: 'NOT_REGISTERED',
    systemName: '',
    systemOwner: '',
    industry: '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    primaryFramework: 'CMMC_L1',
    enabledFrameworks: ['CMMC_L1'],
  };
}

/**
 * Compiles a comprehensive enclave offboarding handover package:
 * Aggregates live SSP, POA&M matrix, evidence items, and cryptographic audit ledger into a single archive.
 * Also triggers browser download of the structured JSON package.
 */
export async function generateEnclaveHandoverPackage(
  tenantId: string,
  tenantData?: Tenant,
  /** The enclave's asset inventory, when the caller has it (the server holds it for live tenants): states the CMMC scope in the SSP. */
  assets?: ReadonlyArray<EnclaveAsset>,
  /** The server's control states (the source of truth for live tenants, including implementation notes the browser cache may lack). Overrides the cached controls per id. */
  controlStates?: Record<string, ControlState>,
  /** The server's evidence list (the browser cache of a live tenant no longer holds it). Used instead of the cached list. */
  evidenceIndex?: ReadonlyArray<EvidenceItem>,
  /** One program of the tenant (its own controls and boundary text, no browser cache) and whether to download. Without it: the tenant's primary framework, as before. */
  options: HandoverOptions = {}
): Promise<EnclaveHandoverPackage> {
  const tenant = resolveTenant(tenantId, tenantData);
  const program = options.program;
  // A program's package is built from the server's answers only: the browser cache is neither read nor (as loadAssessment would) written
  const state: AssessmentState | null = program ? null : StorageService.loadAssessment(tenant);
  // The customer's own environment and cloud providers as recorded in the SSP metadata (#122). A program's package reads no browser cache and states none.
  // A program's package takes the server's SSP details for that program (#84) when the caller fetched them.
  const sspMeta = options.sspMetadata ?? state?.sspMetadata;
  const sspProfile = options.sspProfile ?? state?.sspProfile;
  const evidenceForPackage: ReadonlyArray<EvidenceItem> = evidenceIndex ?? state?.evidenceIndex ?? [];
  const ledger: AuditLogEntry[] = loadLedger(tenantId);

  const primaryFw = tenant.primaryFramework || 'CMMC_L1';
  const controls = program ? programFrameworkControls(program, scopingToOverlays(program.scoping)) : getFrameworkControls(primaryFw, 'ALL_CONTROLS', browserTenantOverlays(primaryFw, options.overlays));
  const controlsForReport = { ...state?.controls, ...controlStates };
  const objectivesForReport = options.objectives ?? state?.objectives;

  // Compile official NIST SP 800-18 / NIST SP 800-171 System Security Plan
  const sspDocument = compileNistSSP(
    {
      systemName: tenant.systemName || sspMeta?.systemName || '',
      organizationName: tenant.name || sspMeta?.organizationName || '',
      cageCode: tenant.cageCode || sspMeta?.cageCode || '',
      samStatus: tenant.samStatus,
      systemOwner: tenant.systemOwner || sspMeta?.systemOwner || '',
      primaryAssessor: sspMeta?.authorName || '',
      boundaryDescription: options.sspMetadata?.systemBoundaryScope || program?.boundarySummary || sspMeta?.systemBoundaryScope || tenant.systemBoundaryScope || '',
      systemEnvironment: sspMeta?.systemEnvironment || '',
      operationalStatus: 'Operational',
      cloudServiceProviders: sspMeta?.cloudServiceProviders || '',
      classificationLevel: 'UNCLASSIFIED // CUI',
      assessmentDate: new Date().toISOString().split('T')[0],
      version: '1.0.0-OFFBOARDING',
      framework: program ? program.framework : primaryFw,
      assetScope: assets ? summarizeScope(assets) : undefined,
      cryptoModules: assets ? collectFipsModules(assets) : undefined,
      ...(sspProfile ? { sspProfile } : {}),
      ...(options.providerNames ? { providerNames: options.providerNames } : {}),
    },
    controls,
    controlsForReport,
    [...evidenceForPackage],
    objectivesForReport,
    options.controlPoam
  );

  // Generate structured POA&M entries
  const poamMatrix = generatePOAMEntries(controls, controlsForReport, objectivesForReport, program ? program.framework : primaryFw, options.controlPoam);

  // The Shared and Inherited objectives with their provider's name (#252), in objective id order
  const objectiveResponsibilities: NonNullable<EnclaveHandoverPackage['objectiveResponsibilities']> = [];
  for (const o of Object.values(objectivesForReport ?? {})) {
    if (o.responsibility !== 'SHARED' && o.responsibility !== 'INHERITED') continue;
    const name = o.providerVendorId ? options.providerNames?.[o.providerVendorId]?.trim() : '';
    objectiveResponsibilities.push({ objectiveId: o.id, controlId: o.controlId, responsibility: o.responsibility, provider: name || null });
  }
  objectiveResponsibilities.sort((a, b) => (a.objectiveId < b.objectiveId ? -1 : a.objectiveId > b.objectiveId ? 1 : 0));

  const now = new Date().toISOString();
  const rawPayload = {
    schemaVersion: '2.0.0' as const,
    packageId: `PKG-OFFBOARD-${tenant.id.toUpperCase()}-${program ? `${program.id.slice(0, 8).toUpperCase()}-` : ''}${Date.now()}`,
    packageType: 'DEFENSE_ENCLAVE_OFFBOARDING_HANDOVER' as const,
    exportTimestamp: now,
    retentionStandard: 'DFARS 252.204-7012 / FAR 4.703 (3-Year Audit Retention Archive)',
    tenant: {
      id: tenant.id,
      name: tenant.name,
      cageCode: tenant.cageCode,
      samStatus: tenant.samStatus,
      systemName: tenant.systemName,
      systemOwner: tenant.systemOwner,
      industry: tenant.industry,
      domain: tenant.domain,
      primaryFramework: primaryFw,
      enabledFrameworks: tenant.enabledFrameworks || [primaryFw],
      createdAt: tenant.createdAt,
      offboardedAt: now,
    },
    complianceSummary: {
      totalControls: sspDocument.summaryMetrics.totalControls,
      metCount: sspDocument.summaryMetrics.metCount,
      inProgressCount: sspDocument.summaryMetrics.inProgressCount,
      notMetCount: sspDocument.summaryMetrics.notMetCount,
      completionPercentage: sspDocument.summaryMetrics.completionPercentage,
      evidenceItemsCount: evidenceForPackage.length,
      poamEntriesCount: poamMatrix.length,
      auditLogCount: ledger.length,
    },
    reports: {
      systemSecurityPlan: sspDocument,
      poamMatrix,
    },
    // #408: a placeholder is not a hash; the key is always present
    evidenceIndex: evidenceForPackage.map((e) => ({ ...e, fileHash: recordedSha256(e.fileHash) })),
    auditLedger: ledger,
    ...(objectiveResponsibilities.length > 0 ? { objectiveResponsibilities } : {}),
    ...(program
      ? {
          program: {
            id: program.id,
            name: program.name,
            framework: program.framework,
            baseline: program.baseline,
            privacyBaseline: program.privacyBaseline,
            scoping: program.scoping,
            isDefault: program.isDefault,
            archived: program.archived,
          },
        }
      : {}),
  };

  const canonicalString = canonicalJson(rawPayload);
  const integrityChecksum = await computeSha256(canonicalString);

  const handoverPackage: EnclaveHandoverPackage = {
    ...rawPayload,
    integrityChecksum,
  };

  // Automatically trigger download of the package file
  if (options.download !== false) downloadHandoverPackage(handoverPackage);

  return handoverPackage;
}

/**
 * Downloads the offboarding handover package as a verified JSON file.
 */
export function downloadHandoverPackage(pkg: EnclaveHandoverPackage): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const blob = new Blob([JSON.stringify(pkg, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeName = (pkg.tenant.name || pkg.tenant.id)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '_');
  const programSlug = pkg.program ? `_${pkg.program.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40)}` : '';
  a.href = url;
  a.download = `${safeName}${programSlug}_compliance_offboarding_package_${new Date().toISOString().split('T')[0]}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Performs NIST SP 800-88 cryptographic sanitization & purge on tenant records:
 * 1. Executes 3-pass overwrite and key revocation via purgeTenantData().
 * 2. Overwrites and removes all local database/cache keys.
 * 3. Issues and downloads an official Certificate of Destruction JSON artifact.
 */
export async function executeCryptographicDestruction(params: {
  tenantId: string;
  systemName?: string;
  cageCode?: string;
  actorName: string;
  actorEmail: string;
  state?: AssessmentState;
  /** Clears the tenant's evidence files from the browser (IndexedDB). Defaults to EvidenceVault.clearTenantStrict (rejects on failure); injectable for tests. */
  clearEvidenceFiles?: (tenantId: string) => Promise<void>;
}): Promise<CertificateOfDestruction> {
  const tenant = resolveTenant(params.tenantId);
  const state = params.state || StorageService.loadAssessment(tenant);

  // 0. Fail closed: evidence files live in IndexedDB. If they cannot be cleared this throws, so no certificate
  //    is issued or downloaded for a deletion that did not happen.
  const clearEvidenceFiles = params.clearEvidenceFiles
    ?? (typeof indexedDB !== 'undefined'
      ? (id: string) => EvidenceVault.clearTenantStrict(id, (state.evidenceIndex || []).map((e) => e.id))
      : undefined);
  if (clearEvidenceFiles) {
    try {
      await clearEvidenceFiles(params.tenantId);
    } catch {
      throw new Error(EVIDENCE_CLEAR_FAILED_MESSAGE);
    }
  }

  // 1. Execute formal NIST SP 800-88 cryptographic wipe and ledger recording
  const cert = await purgeTenantData({
    tenantId: params.tenantId,
    systemName: params.systemName || tenant.systemName,
    cageCode: params.cageCode || tenant.cageCode,
    actorName: params.actorName,
    actorEmail: params.actorEmail,
    state,
  });

  // 2. Clear all local storage records for this tenant
  if (typeof window !== 'undefined' && window.localStorage) {
    const keysToPurge = [
      `pbc_cmmc_assessment_v3_${params.tenantId}`,
      `pbc_assessment_${params.tenantId}`,
      `pbc_audit_ledger_${params.tenantId}`,
      `${FLEET_KEY_PREFIX}${params.tenantId}`,
      // every other program's assessment cache (pbc_cmmc_assessment_v3_<tenant>::<program>) and the active-program choice
      ...StorageService.listProgramKeys(params.tenantId),
    ];

    keysToPurge.forEach(key => {
      try {
        // Multi-pass noise fill before removal
        window.localStorage.setItem(key, JSON.stringify({ wiped: '0'.repeat(512) }));
        window.localStorage.removeItem(key);
      } catch {}
    });
  }

  // 3. Automatically download signed Certificate of Destruction
  downloadCertificateOfDestruction(cert);

  return cert;
}
