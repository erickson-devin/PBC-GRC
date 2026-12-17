import type { ComplianceFramework, OverlayFilters } from './framework';
import type { EnclaveStackProfile } from './tenant';
import type { SspReportOptions } from '../data/reports/sspReportOptions';

/** NIST SP 800-53 baseline of a program, as the server holds it (upper case). Privacy is not a value; it is the separate `privacyBaseline` add-on. */
export type ProgramBaseline = 'LOW' | 'MODERATE' | 'HIGH';

/** The overlays of a program (NIST SP 800-53 only), as the server stores them: only the switches that are on, always true. */
export type ProgramScoping = { nonNetworkedOnly?: true; noWireless?: true; noMobileDevices?: true; noPiiProcessing?: true };

/**
 * A program: one authorization boundary (an ATO effort or project) of a tenant, with one framework and, for NIST SP 800-53,
 * one baseline (and optionally the SP 800-53B privacy baseline on top of it). All are fixed at creation. Control answers, evidence, SSP imports and POA&M items belong to one program.
 * Not to be confused with `src/data/tenantFrameworkPolicy.ts`, the tenant's licensed frameworks.
 */
export interface Program {
  id: string;
  name: string;
  description: string;
  framework: ComplianceFramework;
  baseline: ProgramBaseline | null;
  /** NIST SP 800-53 only: the SP 800-53B privacy baseline is added to the security baseline. False for every other program. */
  privacyBaseline: boolean;
  boundarySummary: string;
  /** The overlays of the program; `{}` when none is on (and for every non-NIST program). */
  scoping: ProgramScoping;
  /** True for the tenant's VM target: the program that receives vulnerability-management snapshots and POA&M items. */
  vmTarget: boolean;
  /** The organization's fallback program (at most one, never archived): where people land when they have not chosen their own. */
  isDefault: boolean;
  /** The signed-in user's own landing program (their choice, next sign-in); absent from servers that predate it. */
  isMyDefault?: boolean;
  /** The enclave technology stack of this program. null: the tenant's profile applies. */
  stackProfile: EnclaveStackProfile | null;
  /** CMMC Level 2 only: the SPRS score the organization is aiming for (-203 to 110). Absent or null: no goal set (the dashboard shows 110). */
  sprsGoal?: number | null;
  /** The SSP report options the export window starts from (#363). Absent (an older server) or null: the full plan. */
  sspReportOptions?: SspReportOptions | null;
  archived: boolean;
  createdAt?: string;
  updatedAt?: string;
}

/** Counts for one program card; null while unknown. */
export interface ProgramMetrics {
  documented: number | null;
  total: number | null;
  openPoam: number | null;
  /** POA&M control entries: catalog controls not MET (the POA&M screen's count). */
  controlPoam: number | null;
  /** The server's `evidence` field. */
  evidenceCount: number | null;
}

export type ProgramSeed = 'blank' | 'clone';

/** What the create form collects. */
export interface ProgramInput {
  name: string;
  framework: ComplianceFramework | string;
  baseline?: ProgramBaseline | string | null;
  /** NIST SP 800-53 only; ignored (false) for other frameworks. */
  privacyBaseline?: boolean;
  description?: string;
  boundarySummary?: string;
  /** NIST SP 800-53 only. */
  scoping?: Partial<OverlayFilters>;
  seed?: ProgramSeed;
  sourceProgramId?: string | null;
}

/** What an edit may change (framework, baseline and privacy baseline are immutable). */
export interface ProgramUpdate {
  name?: string;
  description?: string;
  boundarySummary?: string;
  scoping?: Partial<OverlayFilters>;
  /** The overlays the caller last saw: the server answers 409 scoping_conflict when they have changed since. */
  expectedScoping?: Partial<OverlayFilters>;
  /** The program's enclave stack profile; null clears it (the tenant's profile applies again). */
  stackProfile?: EnclaveStackProfile | null;
  /** CMMC Level 2 only: a whole number from -203 to 110; null clears the goal. The server answers 400 invalid_sprs_goal otherwise. */
  sprsGoal?: number | null;
  /** The SSP report options the export window starts from (#363); null clears the default (the full plan). The server answers 400 invalid_ssp_report_options otherwise. */
  sspReportOptions?: SspReportOptions | null;
}
