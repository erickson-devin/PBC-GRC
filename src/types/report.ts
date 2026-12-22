import { ComplianceFramework, BaselineTier } from './framework';
import { ControlStatus, ComplianceMetrics, DomainStat } from './cmmc';
import type { AssetScopeSummary } from '../data/telemetry/assetScope';
import type { FipsModuleRef } from '../data/telemetry/fipsValidation';
import type { SspProfile } from './sspProfile';
import type { SspInventorySnapshot } from '../data/inventory/sspInventory';
import type { SspDocumentsSnapshot } from '../data/documents/sspDocuments';
import type { VmRemediationPolicy } from '../data/vmRemediation';
import type { UserDeviceSummary } from './osLifecycle';
import type { OsLifecyclePoamItem } from '../data/ssp/sspUserDevices';

export type ReportDocumentType =
  | 'NIST_SP_800_18_SSP'
  | 'POAM'
  | 'SOC_2_SYSTEM_DESCRIPTION'
  | 'HIPAA_SECURITY_ASSESSMENT'
  | 'HARDWARE_INVENTORY'
  | 'SOFTWARE_INVENTORY';

export type SystemOperationalStatus =
  | 'Operational'
  | 'Under Development'
  | 'Major Modification'
  | 'Decommissioning';

export type DocumentClassificationLevel =
  | 'UNCLASSIFIED // CUI'
  | 'CONFIDENTIAL'
  | 'PROPRIETARY'
  | 'RESTRICTED // LAW ENFORCEMENT SENSITIVE'
  | 'PUBLIC';

export interface ReportMetadata {
  systemName: string;
  organizationName: string;
  cageCode: string;
  samStatus: string;
  systemOwner: string;
  primaryAssessor: string;
  boundaryDescription: string;
  systemEnvironment: string;
  operationalStatus: SystemOperationalStatus;
  cloudServiceProviders: string;
  classificationLevel: DocumentClassificationLevel;
  assessmentDate: string;
  version: string;
  framework: ComplianceFramework;
  baselineTier?: BaselineTier;
  /** Vendor id to vendor name, so the SSP can name the provider of a Shared or Inherited objective (#252). Never stored. */
  providerNames?: Record<string, string>;
  /**
   * The enclave's CMMC asset scope (counts per category). When present, the SSP states it in the boundary section; when
   * absent (inventory not loaded) the SSP makes no claim about asset counts.
   */
  assetScope?: AssetScopeSummary;
  /**
   * Validated cryptographic modules recorded on the enclave's Security Protection Assets (collectFipsModules). When
   * present the SSP cites them under 3.13.11; an empty list makes the SSP say that none are recorded.
   */
  cryptoModules?: FipsModuleRef[];
  /** The principal service commitments and system requirements a SOC 2 system description states (1.2). */
  serviceCommitments?: string;
  /**
   * The program's SSP profile (system identifier, categorization, roles, maintenance and ownership). Set only when a profile is
   * recorded, so a package built without one is unchanged; the SSP states each item as not recorded otherwise.
   */
  sspProfile?: SspProfile;
  /**
   * The Tools and Services register and the data inventory as the SSP prints them (sections 1.3 and 1.4). Set only when it was loaded, so a package
   * built without it is unchanged: the SSP prints nothing for 1.3 and 1.4 then. `supported: false` prints "not available".
   */
  sspInventory?: SspInventorySnapshot;
  /**
   * The approved governance documents of the program as the SSP prints them (section 1.3.2). Set only when the document register was loaded, so a
   * package built without it is unchanged: the SSP prints nothing for 1.3.2 then. `supported: false` prints "not available".
   */
  sspDocuments?: SspDocumentsSnapshot;
  /**
   * The tenant's vulnerability remediation policy (#268) and the date it is stated as of. When present, the CMMC SSP appends a labelled, generated
   * paragraph about it to RA.L2-3.11.3 and SI.L1-3.14.1 (never stored in a narrative); a package built without it is unchanged.
   */
  vmRemediationPolicy?: { policy: VmRemediationPolicy; asOf: string };
  /** User devices by operating system (#245). When present the SSP adds section 2.1.3; a package built without it is unchanged. */
  userDevices?: UserDeviceSummary;
  /** End-of-life drafts a person accepted (#245), printed in the POA&M as their own block. Accepted drafts only; absent or empty leaves the POA&M unchanged. */
  osLifecyclePoam?: OsLifecyclePoamItem[];
}

export interface POAMMilestone {
  id: string;
  description: string;
  targetDate: string;
  completed?: boolean;
}

export interface POAMEntry {
  weaknessId: string;
  controlId: string;
  /** The guide's control id for display and export (CMMC); controlId stays the stored id. */
  controlDisplayId?: string;
  controlTitle: string;
  weaknessDescription: string;
  scheduledCompletionDate: string;
  requiredResources: string;
  responsibleRole: string;
  remediationPlan: string;
  status: ControlStatus | 'OPEN' | 'DELAYED';
  milestones?: POAMMilestone[];
}

export interface ReportTableRow {
  cells: (string | number)[];
  highlight?: 'success' | 'warning' | 'danger' | 'info';
}

export interface ReportTable {
  headers: string[];
  rows: (string | number)[][] | ReportTableRow[];
}

/** A diagram file of the SSP (2.1.4 / 2.1.5): descriptive fields only. The image bytes never travel in the document; the printable HTML takes them from memory by `evidenceId`. */
export interface ReportFigure {
  evidenceId: string | null;
  caption: string;
  fileName: string;
  sha256: string | null;
  display: 'image' | 'listed';
  note?: string;
}

export interface ReportSubsection {
  title: string;
  content?: string;
  items?: { label: string; value: string }[];
  table?: ReportTable;
  figures?: ReportFigure[];
}

export interface ReportSection {
  id: string;
  title: string;
  summary?: string;
  content?: string;
  subsections?: ReportSubsection[];
  table?: ReportTable;
}

export interface DocumentSummaryMetrics {
  totalControls: number;
  metCount: number;
  inProgressCount: number;
  notMetCount: number;
  notStartedCount: number;
  completionPercentage: number;
  domainStats: Record<string, DomainStat>;
}

/** The Hardware / Software Inventory rows, as structured data (issue #229). Optional so other packages keep their checksums. */
export interface InventoryPackageSection {
  kind: 'HARDWARE_INVENTORY' | 'SOFTWARE_INVENTORY';
  hardware?: Array<{
    assetId: string;
    hostName: string;
    cmmcAssetCategory: string;
    manufacturer: string;
    model: string;
    serialNumber: string;
    location: string;
    owner: string;
    osProfile: string;
    ipAddress: string;
    macAddress: string;
    discoveryStatus: string;
    /** What a scanner reports for the asset, as text (NOT_RECORDED when it reports nothing); the recorded fields above are never replaced. */
    osVersion?: string;
    cpu?: string;
    memory?: string;
    /** The newest scanner report of the asset, raw; null when no scanner reports it (or none was loaded). */
    observed?: {
      sourceLabel: string;
      lastSeenAt: string;
      osName: string;
      osVersion: string;
      cpuName: string;
      cpuCores: number | null;
      memoryBytes: number | null;
      serialNumber: string;
      ipAddress: string;
      macAddress: string;
    } | null;
  }>;
  software?: Array<{
    id: string | null;
    name: string;
    version: string;
    vendor: string;
    approved: boolean | null;
    assetId: string | null;
    hostName: string | null;
    source: 'MANUAL' | 'SCANNER' | 'MANUAL_AND_SCANNER' | 'ASSET_OS';
    /** Scanner-reported rows: how many assets report it, which sources, and when it was last reported. */
    assetCount?: number;
    sourceLabels?: string[];
    lastReportedAt?: string;
  }>;
}

export interface CompiledDocument {
  documentType: ReportDocumentType;
  title: string;
  subtitle: string;
  framework: ComplianceFramework;
  generatedAt: string;
  metadata: ReportMetadata;
  sections: ReportSection[];
  summaryMetrics: DocumentSummaryMetrics;
  poamEntries?: POAMEntry[];
  /** #274: open vulnerability POA&M items (POA&M document only); never part of poamEntries, so SPRS counts stay controls-only. */
  vmPoamEntries?: POAMEntry[];
  inventory?: InventoryPackageSection;
}

export interface MachineReadablePackage {
  schemaVersion: string;
  packageId: string;
  tenantId: string;
  framework: ComplianceFramework;
  exportTimestamp: string;
  integrityChecksum: string;
  metadata: ReportMetadata;
  metrics: ComplianceMetrics;
  controls: Record<string, {
    status: ControlStatus;
    implementationNotes: string;
    responsibleRole: string;
    lastUpdated: string;
    tags: string[];
    evidenceCount: number;
  }>;
  evidenceIndex: {
    id: string;
    controlId: string;
    name: string;
    fileSize: number;
    mimeType: string;
    uploadedAt: string;
    fileHash: string | null; // the SHA-256 recorded at upload, null when none was (#397)
    // browser-only organizations: the key in this browser's vault; absent for a server-backed organization (#402)
    gcsPath?: string;
  }[];
  poamEntries?: POAMEntry[];
  /** #274: open vulnerability POA&M items, present only when there are some. */
  vmPoamEntries?: POAMEntry[];
  /** #245: accepted end-of-life operating system items (POAM-OS-nnn), present only when there are some. */
  osLifecyclePoamEntries?: POAMEntry[];
  inventory?: InventoryPackageSection;
}
