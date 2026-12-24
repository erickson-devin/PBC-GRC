import { ComplianceFramework } from './framework';

export type TenantRole = 'TENANT_OWNER' | 'TENANT_ADMIN' | 'ASSESSOR' | 'VIEWER' | 'MSP_ADMIN';

export type SamStatus = 'ACTIVE' | 'PENDING' | 'EXPIRED' | 'NOT_REGISTERED';

export type AuthProviderType = 'password';

export interface EnclaveStackProfile {
  identityProvider: 'ENTRA_ID_GOV' | 'ENTRA_ID_COMMERCIAL' | 'OKTA' | 'ACTIVE_DIRECTORY' | 'CUSTOM';
  edrSolution: 'CROWDSTRIKE_FALCON' | 'DEFENDER_FOR_ENDPOINT' | 'SENTINELONE' | 'GENERIC_AV' | 'CUSTOM';
  infrastructure: 'AZURE_GOV' | 'AWS_GOVCLOUD' | 'ON_PREM_RHEL' | 'HYBRID_CLOUD' | 'CUSTOM';
  mdmSolution: 'INTUNE' | 'JAMF' | 'WORKSPACE_ONE' | 'MANUAL_GPO' | 'CUSTOM';
  siemSolution: 'SENTINEL' | 'SPLUNK_GOV' | 'ELASTIC' | 'LOCAL_AUDITD' | 'CUSTOM';
  odpParams?: Record<string, string>;
  /** The product or approach name for each step set to CUSTOM (required then, rejected otherwise). */
  customLabels?: Partial<Record<'identityProvider' | 'edrSolution' | 'infrastructure' | 'mdmSolution' | 'siemSolution', string>>;
}

export interface Tenant {
  id: string; // e.g. "tenant-apex-01"
  name: string; // e.g. "Apex Defense Solutions, LLC"
  cageCode: string; // e.g. "9X7B4"
  samStatus: SamStatus;
  systemName: string; // e.g. "Corporate Operations Enclave (COE)"
  systemOwner: string;
  industry: string;
  domain?: string; // Associated corporate domain e.g. "apexdefense.us"
  createdAt: string; // ISO string
  updatedAt: string; // ISO string
  isConfigured?: boolean; // false if setup wizard / initial onboarding is needed
  systemBoundaryScope?: string;
  isSuspended?: boolean; // Server-backed organizations only: the server refuses members while true (issue #416)
  enabledFrameworks?: ComplianceFramework[]; // Enclave-scoped enabled frameworks e.g. ['CMMC_L1', 'CMMC_L2']
  primaryFramework?: ComplianceFramework;   // Default framework to render for this enclave
  stackProfile?: EnclaveStackProfile;
  /** True once this tenant has been confirmed by the server (GET /api/v1/tenants). Its name, settings and the user's role come from there. */
  serverBacked?: boolean;
  /** ISO time the client set once this tenant's browser-held boundary text and stack profile are on the server; the registry cache then drops them (#84). */
  browserFieldsMigratedAt?: string;
  /** Browser-only organizations in the stored registry only: the account that signed out, and its role. Hidden until that account signs in again (#435). */
  parkedFor?: { userId: string; role?: TenantRole };
}

export interface User {
  id: string;
  name: string;
  email: string;
  avatarUrl?: string;
  organization: string; // e.g. "Cyber Vanguard Managed Services (MSP)"
  googleWorkspaceEmail?: string;
  roles: Record<string, TenantRole>; // Map tenantId -> TenantRole
  authProvider?: AuthProviderType;
  domain?: string;
  // The session reference (a marker, not a credential). It keeps its historical name because it is part of the stored user records
  // ('pbc_session_auth_user_v2', 'pbc_active_user_v4') and legacySessionScrub.ts reads it.
  idToken?: string;
  isSuperAdmin?: boolean;
}

export interface TenantInvitation {
  id: string;
  token: string;
  tenantId: string;
  tenantName: string;
  email: string;
  role: TenantRole;
  invitedBy: string; // Email or name of inviter
  createdAt: string; // ISO string
  expiresAt: string; // ISO string
  status: 'PENDING' | 'ACCEPTED' | 'EXPIRED' | 'REVOKED';
  acceptedAt?: string;
  acceptedByUserId?: string;
  type: 'TENANT_ONBOARDING' | 'STAFF_INVITE';
  systemName?: string;
  cageCode?: string;
  /** True when issued and tracked by the server (the token is hashed there; this record is never persisted locally). */
  serverBacked?: boolean;
  /** The tenant's assessment program as the server holds it (primary framework + every enabled framework). */
  primaryFramework?: string;
  enabledFrameworks?: string[];
}

export interface TeamMember {
  id: string;
  tenantId: string;
  email: string;
  name: string;
  role: TenantRole;
  status: 'ACTIVE' | 'PENDING_INVITE';
  joinedAt?: string;
  invitedAt?: string;
  invitationToken?: string;
  /** The pending invitation this row represents (server-backed invitations have no retrievable token). */
  invitationId?: string;
  /** The member's user id, for server-backed members. */
  userId?: string;
  /** #257, write roles only (undefined when the server did not send it): the account's last sign-in, null when never. */
  lastLoginAt?: string | null;
  /** The account (not the membership) is disabled; disabledReason says why. */
  accountDisabled?: boolean;
  disabledReason?: 'admin' | 'dormant' | null;
  disabledAt?: string | null;
  /** #258, sent to every role on server tenants: this member is the organization's primary contact. */
  primaryContact?: boolean;
  /** #258, write roles only (undefined when the server did not send it): the last day of access, 'YYYY-MM-DD' in UTC, null for no end date. */
  accessExpiresOn?: string | null;
  /** #258, write roles only: the end date has passed, so the member cannot open the organization. */
  membershipExpired?: boolean;
  /** #258, write roles only: how this person relates to the organization, null when not recorded. */
  affiliation?: 'EMPLOYEE' | 'CONTRACTOR' | 'ESP' | null;
  /** #259, write roles only: recorded by an owner, never self-declared; null when not recorded. */
  usPerson?: 'US_PERSON' | 'OTHER' | null;
  /** #259, write roles only: when the US-person value was last recorded (an ISO instant). */
  usPersonRecordedAt?: string | null;
  avatarUrl?: string;
}
