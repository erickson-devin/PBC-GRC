import { INHERITED_COPY } from '../src/data/evidenceRecordView';
import { TENANT_ROLES } from '../src/utils/roles';
import { AFFILIATIONS, US_PERSON_VALUES } from '../src/utils/memberProfile';
import { CMMC_ASSET_CATEGORIES } from '../src/data/telemetry/assetScope';
import { FIPS_STANDARDS, FIPS_STATUSES } from '../src/data/telemetry/fipsValidation';
import { CONTROL_CHANGE_SOURCES } from '../src/types/controlHistory';
import { OBJECTIVE_CHANGE_SOURCES, OBJECTIVE_STATUSES } from '../src/types/controlObjectives';
import { SSP_METADATA_FIELDS, SSP_METADATA_MAX_BYTES } from '../src/types/sspMetadata';
import { STACK_PROFILE_ENUM_KEYS, STACK_PROFILE_MAX_BYTES } from '../src/data/stackProfileSchema';
import { CONTROL_POAM_OWNER_MAX, CONTROL_POAM_PLAN_MAX, CONTROL_POAM_RESOURCES_MAX } from '../src/types/controlPoam';
import { VM_POAM_DATE_MAX, VM_POAM_DATE_MIN } from '../src/data/poamDates';
import { POAM_MILESTONES_MAX, POAM_MILESTONES_MAX_BYTES } from '../src/data/poamMilestones';
import { VM_CONFIG_RESULTS,VM_CONFIG_SEVERITIES, VM_FINDING_STATUSES, VM_HUMAN_DECISIONS, VM_POAM_STATUSES, VM_PUSH_ERROR_CODES, VM_PUSH_STATUSES, VM_RUN_STATUSES, VM_SEVERITIES, VM_SOURCE_KINDS, VM_TOKEN_SCOPES, VM_VULN_SOURCES } from '../src/types/vm';

/**
 * A table whose rows belong to exactly one tenant. Every table listed here gets
 * ENABLE + FORCE ROW LEVEL SECURITY and a policy tying rows to `app.current_tenant_id`.
 *
 * FORCE matters: without it the table OWNER (normally the role the app connects as) silently bypasses RLS.
 * Note that PostgreSQL superusers and roles with BYPASSRLS always bypass RLS regardless of FORCE, so the
 * application must connect as an ordinary role.
 */
export interface RlsTable {
  table: string;
  /** Column holding the tenant id (`id` for the tenants table itself). */
  tenantColumn: 'tenant_id' | 'id';
}

export const RLS_TENANT_TABLES: readonly RlsTable[] = [
  { table: 'tenants', tenantColumn: 'id' },
  { table: 'tenant_users', tenantColumn: 'tenant_id' },
  { table: 'control_assessments', tenantColumn: 'tenant_id' },
  { table: 'control_assessment_events', tenantColumn: 'tenant_id' },
  { table: 'evidence_metadata', tenantColumn: 'tenant_id' },
  { table: 'tenant_invitations', tenantColumn: 'tenant_id' },
  { table: 'enclave_assets', tenantColumn: 'tenant_id' },
  { table: 'ssp_import_jobs', tenantColumn: 'tenant_id' },
  { table: 'staged_controls', tenantColumn: 'tenant_id' },
  { table: 'vm_service_tokens', tenantColumn: 'tenant_id' },
  { table: 'vm_sources', tenantColumn: 'tenant_id' },
  { table: 'vm_runs', tenantColumn: 'tenant_id' },
  { table: 'vm_findings', tenantColumn: 'tenant_id' },
  { table: 'vm_sightings', tenantColumn: 'tenant_id' },
  { table: 'vm_run_assets', tenantColumn: 'tenant_id' },
  { table: 'vm_poam_items', tenantColumn: 'tenant_id' },
  { table: 'vm_config_scans', tenantColumn: 'tenant_id' },
  { table: 'vm_config_results', tenantColumn: 'tenant_id' },
  { table: 'vm_host_inventory', tenantColumn: 'tenant_id' },
  { table: 'vm_host_software', tenantColumn: 'tenant_id' },
  { table: 'programs', tenantColumn: 'tenant_id' },
  { table: 'control_objectives', tenantColumn: 'tenant_id' },
  { table: 'control_objective_events', tenantColumn: 'tenant_id' },
  { table: 'program_events', tenantColumn: 'tenant_id' },
  { table: 'program_assets', tenantColumn: 'tenant_id' },
  { table: 'program_ssp_metadata', tenantColumn: 'tenant_id' },
  { table: 'user_program_defaults', tenantColumn: 'tenant_id' },
  { table: 'software_items', tenantColumn: 'tenant_id' },
  { table: 'vm_poam_item_events', tenantColumn: 'tenant_id' },
  { table: 'program_ssp_profile', tenantColumn: 'tenant_id' },
  { table: 'program_ssp_section_reviews', tenantColumn: 'tenant_id' },
  { table: 'control_poam_entries', tenantColumn: 'tenant_id' },
  { table: 'control_poam_events', tenantColumn: 'tenant_id' },
  { table: 'inventory_vendors', tenantColumn: 'tenant_id' },
  { table: 'inventory_tools', tenantColumn: 'tenant_id' },
  { table: 'inventory_events', tenantColumn: 'tenant_id' },
  { table: 'program_tools', tenantColumn: 'tenant_id' },
  { table: 'program_tool_controls', tenantColumn: 'tenant_id' },
  { table: 'program_data_inventory', tenantColumn: 'tenant_id' },
  { table: 'program_cui_categories', tenantColumn: 'tenant_id' },
  { table: 'program_cui_category_tools', tenantColumn: 'tenant_id' },
  { table: 'program_vendor_documents', tenantColumn: 'tenant_id' },
  { table: 'program_inventory_events', tenantColumn: 'tenant_id' },
  { table: 'vm_remediation_policy', tenantColumn: 'tenant_id' },
  { table: 'vm_remediation_policy_events', tenantColumn: 'tenant_id' },
  { table: 'vm_finding_decisions', tenantColumn: 'tenant_id' },
  { table: 'vm_finding_decision_events', tenantColumn: 'tenant_id' },
  { table: 'governance_documents', tenantColumn: 'tenant_id' },
  { table: 'program_governance_documents', tenantColumn: 'tenant_id' },
  { table: 'program_document_controls', tenantColumn: 'tenant_id' },
  { table: 'program_document_attachments', tenantColumn: 'tenant_id' },
  { table: 'program_document_expectations', tenantColumn: 'tenant_id' },
  { table: 'tenant_teams', tenantColumn: 'tenant_id' },
  { table: 'tenant_team_members', tenantColumn: 'tenant_id' },
  { table: 'program_assignments', tenantColumn: 'tenant_id' },
  { table: 'program_framework_copy_items', tenantColumn: 'tenant_id' },
  { table: 'program_framework_copy_runs', tenantColumn: 'tenant_id' },
  { table: 'program_unmanaged_device_counts', tenantColumn: 'tenant_id' },
  { table: 'program_os_lifecycle_drafts', tenantColumn: 'tenant_id' },
  { table: 'program_device_lifecycle_events', tenantColumn: 'tenant_id' },
  { table: 'program_responsibility_imports', tenantColumn: 'tenant_id' },
  { table: 'program_responsibility_suggestions', tenantColumn: 'tenant_id' },
  { table: 'program_ssp_versions', tenantColumn: 'tenant_id' },
  { table: 'program_sprs_submissions', tenantColumn: 'tenant_id' },
  { table: 'program_ssp_record_events', tenantColumn: 'tenant_id' },
];

export const rlsPolicyName = (table: string): string => `rls_${table}_tenant_isolation`;

/**
 * Tables whose rows belong to exactly one PROGRAM of their tenant (an authorization boundary, see server/programs.ts). Each is also in
 * RLS_TENANT_TABLES; on top of the tenant policy it gets a RESTRICTIVE policy tying rows to `app.current_program_id`, so the database
 * itself keeps program B from reading or overwriting program A, whatever a query's WHERE clause says.
 */
export const RLS_PROGRAM_TABLES: readonly string[] = [
  'control_assessments',
  'control_assessment_events',
  'evidence_metadata',
  'ssp_import_jobs',
  'staged_controls',
  'vm_poam_items',
  'control_objectives',
  'control_objective_events',
  'program_events',
  'program_assets',
  'program_ssp_metadata',
  'vm_poam_item_events',
  'program_ssp_profile',
  'program_ssp_section_reviews',
  'control_poam_entries',
  'control_poam_events',
  'program_tools',
  'program_tool_controls',
  'program_data_inventory',
  'program_cui_categories',
  'program_cui_category_tools',
  'program_vendor_documents',
  'program_inventory_events',
  'program_governance_documents',
  'program_document_controls',
  'program_document_attachments',
  'program_document_expectations',
  'program_assignments',
  'program_framework_copy_items',
  'program_framework_copy_runs',
  'program_unmanaged_device_counts',
  'program_os_lifecycle_drafts',
  'program_device_lifecycle_events',
  'program_responsibility_imports',
  'program_responsibility_suggestions',
  'program_ssp_versions',
  'program_sprs_submissions',
  'program_ssp_record_events',
];

/**
 * The legacy tables whose program_id column was added nullable and is finalized (validated, NOT NULL) once every row has a program.
 * Must equal PROGRAM_SCOPED_TABLES in server/programs.ts (not imported: that file imports this one). The two objective tables and program_events
 * are NOT NULL from creation and are not listed.
 */
export const PROGRAM_BACKFILL_TABLES = [
  'control_assessments',
  'control_assessment_events',
  'evidence_metadata',
  'ssp_import_jobs',
  'staged_controls',
  'vm_poam_items',
] as const;

export const rlsProgramPolicyName = (table: string): string => `rls_${table}_program_isolation`;

const tenantPredicate = (column: string): string =>
  `${column} = NULLIF(current_setting('app.current_tenant_id', true), '')`;

const roleList = TENANT_ROLES.map((r) => `'${r}'`).join(', ');
const affiliationList = AFFILIATIONS.map((a) => `'${a}'`).join(', ');
const usPersonList = US_PERSON_VALUES.map((a) => `'${a}'`).join(', ');
const fipsStatusList = FIPS_STATUSES.map((s) => `'${s}'`).join(', ');
const fipsStandardList = FIPS_STANDARDS.map((s) => `'${s}'`).join(', ');
const assetCategoryList = CMMC_ASSET_CATEGORIES.map((c) => `'${c}'`).join(', ');
const controlChangeSourceList = CONTROL_CHANGE_SOURCES.map((s) => `'${s}'`).join(', ');
const objectiveStatusList = OBJECTIVE_STATUSES.map((s) => `'${s}'`).join(', ');
const objectiveChangeSourceList = OBJECTIVE_CHANGE_SOURCES.map((s) => `'${s}'`).join(', ');
const vmSourceKindList =VM_SOURCE_KINDS.map((k) => `'${k}'`).join(', ');
const vmScopeList = VM_TOKEN_SCOPES.map((s) => `'${s}'`).join(', ');
const vmPushStatusList = VM_PUSH_STATUSES.map((s) => `'${s}'`).join(', ');
const vmPushErrorCodeList = VM_PUSH_ERROR_CODES.map((s) => `'${s}'`).join(', ');
const vmRunStatusList = VM_RUN_STATUSES.map((s) => `'${s}'`).join(', ');
const vmSeverityList = VM_SEVERITIES.map((s) => `'${s}'`).join(', ');
const vmFindingStatusList = VM_FINDING_STATUSES.map((s) => `'${s}'`).join(', ');
const vmPoamStatusList = VM_POAM_STATUSES.map((s) => `'${s}'`).join(', ');
const vmHumanDecisionList = VM_HUMAN_DECISIONS.map((s) => `'${s}'`).join(', ');
const vmVulnSourceList = VM_VULN_SOURCES.map((s) => `'${s}'`).join(', ');
const vmConfigResultList = VM_CONFIG_RESULTS.map((r) => `'${r}'`).join(', ');
const vmConfigSeverityList = VM_CONFIG_SEVERITIES.map((s) => `'${s}'`).join(', ');

/** The framework ids a program may carry: the registry ids (src/data/frameworks/frameworkRegistry.ts), canonical spelling only. */
export const PROGRAM_FRAMEWORK_IDS = ['CMMC_L1', 'CMMC_L2', 'NIST_800_53_REV5', 'SOC_2_TYPE_II', 'HIPAA_SECURITY', 'NIST_800_171_R3'] as const;
const programFrameworkList = PROGRAM_FRAMEWORK_IDS.map((f) => `'${f}'`).join(', ');
const sspMetadataFieldList = SSP_METADATA_FIELDS.map((f) => `'${f}'`).join(', ');
const stackProfileKeyList = [...STACK_PROFILE_ENUM_KEYS, 'odpParams', 'customLabels'].map((k) => `'${k}'`).join(', ');

/**
 * The one-time repair of cross-framework evidence copies stored with a placeholder hash (#396): each copy takes the size and SHA-256 of its original, in the
 * same tenant, only when the original holds a real SHA-256. The original's program is not compared; a copy with no program yet is skipped, because
 * rewriting it would fail the evidence_metadata_program_required CHECK and stop the start. It sits inside a DO $$ block of TABLES_SQL, so it must
 * never contain two dollar signs in a row.
 */
export const EVIDENCE_COPY_HASH_REPAIR_SQL = `UPDATE evidence_metadata c
     SET file_hash = o.file_hash, file_size = o.file_size
    FROM evidence_metadata o
   WHERE position('${INHERITED_COPY}' in c.id) > 0
     AND o.id = split_part(c.id, '${INHERITED_COPY}', 1)
     AND o.tenant_id = c.tenant_id
     AND c.program_id IS NOT NULL
     AND o.file_hash ~* '^[0-9a-f]{64}$'
     AND (c.file_hash IS DISTINCT FROM o.file_hash OR c.file_size IS DISTINCT FROM o.file_size)`;

/** Tables and columns (idempotent). */
export const TABLES_SQL = `
  CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
  CREATE EXTENSION IF NOT EXISTS "pgcrypto";

  CREATE TABLE IF NOT EXISTS tenants (
      id VARCHAR(64) PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      cage_code VARCHAR(10),
      sam_status VARCHAR(32) DEFAULT 'ACTIVE',
      system_name VARCHAR(255) NOT NULL,
      system_owner VARCHAR(255) NOT NULL,
      industry VARCHAR(128) DEFAULT 'Defense Industrial Base (DIB)',
      enabled_frameworks TEXT[] DEFAULT '{"CMMC_L1"}',
      primary_framework VARCHAR(64) DEFAULT 'CMMC_L1',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );

  ALTER TABLE tenants ADD COLUMN IF NOT EXISTS enabled_frameworks TEXT[] DEFAULT '{"CMMC_L1"}';
  ALTER TABLE tenants ADD COLUMN IF NOT EXISTS primary_framework VARCHAR(64) DEFAULT 'CMMC_L1';
  -- Enclave stack profile (issue #84): the five tool choices and ODP parameters. Keys and size are pinned by the CHECK below.
  ALTER TABLE tenants ADD COLUMN IF NOT EXISTS stack_profile JSONB;
  ALTER TABLE tenants DROP CONSTRAINT IF EXISTS tenants_stack_profile_check;
  ALTER TABLE tenants ADD CONSTRAINT tenants_stack_profile_check CHECK (stack_profile IS NULL OR (jsonb_typeof(stack_profile) = 'object' AND (stack_profile - ARRAY[${stackProfileKeyList}]) = '{}'::jsonb AND octet_length(stack_profile::text) <= ${STACK_PROFILE_MAX_BYTES}));
  -- Suspension (issue #416): set while a platform administrator has suspended the organization. Who and when is in local_account_events.
  ALTER TABLE tenants ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ;

  -- Membership & RBAC: who belongs to which tenant, and with which role.
  CREATE TABLE IF NOT EXISTS tenant_users (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      user_id VARCHAR(128) NOT NULL,
      user_email VARCHAR(255) NOT NULL,
      user_name VARCHAR(255) NOT NULL,
      tenant_id VARCHAR(64) NOT NULL,
      role VARCHAR(32) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT unq_user_tenant UNIQUE (user_id, tenant_id)
  );
  ALTER TABLE tenant_users ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
  -- Older deployments created this table from schema.sql without MSP_ADMIN in the allowed roles.
  ALTER TABLE tenant_users DROP CONSTRAINT IF EXISTS tenant_users_role_check;
  ALTER TABLE tenant_users ADD CONSTRAINT tenant_users_role_check CHECK (role IN (${roleList}));
  CREATE INDEX IF NOT EXISTS idx_tenant_users_user_id ON tenant_users(user_id);
  CREATE INDEX IF NOT EXISTS idx_tenant_users_tenant_id ON tenant_users(tenant_id);
  -- Membership profile (issues #258, #259): an access expiry (the last day of access, UTC; owner-level roles never carry one, which the
  -- application enforces, not a CHECK), an affiliation, an optional US person flag recorded by an owner, and one primary contact per tenant.
  -- An older image ignores these columns and the index.
  ALTER TABLE tenant_users ADD COLUMN IF NOT EXISTS access_expires_on DATE;
  ALTER TABLE tenant_users ADD COLUMN IF NOT EXISTS affiliation VARCHAR(16);
  ALTER TABLE tenant_users ADD COLUMN IF NOT EXISTS us_person VARCHAR(16);
  ALTER TABLE tenant_users ADD COLUMN IF NOT EXISTS us_person_recorded_by VARCHAR(128);
  ALTER TABLE tenant_users ADD COLUMN IF NOT EXISTS us_person_recorded_at TIMESTAMPTZ;
  ALTER TABLE tenant_users ADD COLUMN IF NOT EXISTS is_primary_contact BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE tenant_users DROP CONSTRAINT IF EXISTS tenant_users_affiliation_check;
  ALTER TABLE tenant_users ADD CONSTRAINT tenant_users_affiliation_check CHECK (affiliation IS NULL OR affiliation IN (${affiliationList}));
  ALTER TABLE tenant_users DROP CONSTRAINT IF EXISTS tenant_users_us_person_check;
  ALTER TABLE tenant_users ADD CONSTRAINT tenant_users_us_person_check CHECK (us_person IS NULL OR us_person IN (${usPersonList}));
  CREATE UNIQUE INDEX IF NOT EXISTS uq_tenant_users_primary_contact ON tenant_users (tenant_id) WHERE is_primary_contact;

  CREATE TABLE IF NOT EXISTS control_assessments (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL,
      control_id VARCHAR(64) NOT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'NOT_STARTED',
      implementation_notes TEXT DEFAULT '',
      responsible_role VARCHAR(128) DEFAULT 'IT / Security Lead',
      tags TEXT[] DEFAULT '{}',
      updated_by VARCHAR(255),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT unq_tenant_control UNIQUE (tenant_id, control_id)
  );

  -- Notes may hold CUI, so an event records only their SHA-256 and length, never the text.
  -- No foreign key to control_assessments: the history outlives the row it describes.
  CREATE TABLE IF NOT EXISTS control_assessment_events (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL,
      control_id VARCHAR(64) NOT NULL,
      source VARCHAR(16) NOT NULL,
      actor VARCHAR(255) NOT NULL,
      actor_user_id VARCHAR(128),
      old_status VARCHAR(32),
      new_status VARCHAR(32) NOT NULL,
      old_role VARCHAR(128),
      new_role VARCHAR(128) NOT NULL,
      notes_changed BOOLEAN NOT NULL,
      old_notes_sha256 CHAR(64),
      new_notes_sha256 CHAR(64) NOT NULL,
      old_notes_length INTEGER,
      new_notes_length INTEGER NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT control_assessment_events_sha_check CHECK ((old_notes_sha256 IS NULL OR old_notes_sha256 ~ '^[0-9a-f]{64}$') AND new_notes_sha256 ~ '^[0-9a-f]{64}$'),
      CONSTRAINT control_assessment_events_length_check CHECK ((old_notes_length IS NULL OR old_notes_length >= 0) AND new_notes_length >= 0)
  );
  ALTER TABLE control_assessment_events DROP CONSTRAINT IF EXISTS control_assessment_events_source_check;
  ALTER TABLE control_assessment_events ADD CONSTRAINT control_assessment_events_source_check CHECK (source IN (${controlChangeSourceList}));
  CREATE INDEX IF NOT EXISTS idx_control_assessment_events_control ON control_assessment_events (tenant_id, control_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_control_assessment_events_created ON control_assessment_events (tenant_id, created_at);

  CREATE TABLE IF NOT EXISTS evidence_metadata (
      id VARCHAR(64) PRIMARY KEY,
      tenant_id VARCHAR(64) NOT NULL,
      control_id VARCHAR(64) NOT NULL,
      file_name VARCHAR(255) NOT NULL,
      file_size BIGINT NOT NULL,
      mime_type VARCHAR(128) NOT NULL,
      gcs_path TEXT NOT NULL,
      file_hash VARCHAR(64) NOT NULL,
      sync_status VARCHAR(32) DEFAULT 'local_storage',
      description TEXT,
      uploaded_by VARCHAR(255),
      uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  ALTER TABLE evidence_metadata ALTER COLUMN sync_status SET DEFAULT 'local_storage';

  -- ssp_documents had no reader or writer (issue #25). It is dropped where it is empty; a table that still holds rows is kept with
  -- FORCE RLS restored (the probe has to lift FORCE: with no tenant context FORCE hides every row, so "empty" would always be true).
  DO $$
  BEGIN
    IF EXISTS (SELECT 1 FROM pg_class WHERE relname = 'ssp_documents' AND relkind = 'r' AND relnamespace = current_schema()::regnamespace) THEN
      ALTER TABLE ssp_documents NO FORCE ROW LEVEL SECURITY;
      IF NOT EXISTS (SELECT 1 FROM ssp_documents) THEN
        DROP TABLE ssp_documents;
      ELSE
        ALTER TABLE ssp_documents FORCE ROW LEVEL SECURITY;
        RAISE WARNING 'ssp_documents still holds rows and was not dropped';
      END IF;
    END IF;
  END
  $$;

  -- Invitations to join a tenant. The secret token is NEVER stored: only its SHA-256 hash, so a database leak does not
  -- hand out working invitations. An invitation is single-use (accepted_at) and can be revoked or expire.
  CREATE TABLE IF NOT EXISTS tenant_invitations (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL,
      token_hash CHAR(64) NOT NULL,
      email VARCHAR(255) NOT NULL,
      role VARCHAR(32) NOT NULL,
      created_by VARCHAR(255) NOT NULL,
      created_by_user_id VARCHAR(128),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at TIMESTAMPTZ NOT NULL,
      accepted_at TIMESTAMPTZ,
      accepted_by_user_id VARCHAR(128),
      revoked_at TIMESTAMPTZ,
      CONSTRAINT unq_invitation_token_hash UNIQUE (token_hash),
      CONSTRAINT tenant_invitations_role_check CHECK (role IN (${roleList}))
  );
  CREATE INDEX IF NOT EXISTS idx_tenant_invitations_tenant ON tenant_invitations(tenant_id);
  CREATE INDEX IF NOT EXISTS idx_tenant_invitations_email ON tenant_invitations(tenant_id, email);
  -- Older databases have the CHECK from the CREATE TABLE above, which predates TENANT_ADMIN: widen it from the same role list.
  ALTER TABLE tenant_invitations DROP CONSTRAINT IF EXISTS tenant_invitations_role_check;
  ALTER TABLE tenant_invitations ADD CONSTRAINT tenant_invitations_role_check CHECK (role IN (${roleList}));

  -- CMMC scoping: the assets that make up the assessment boundary, each with its CMMC asset category. Server-owned so the
  -- SSP boundary summary and scoring do not depend on one person's browser.
  CREATE TABLE IF NOT EXISTS enclave_assets (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL,
      asset_name VARCHAR(255) NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      cmmc_category VARCHAR(32) NOT NULL,
      owner VARCHAR(255) NOT NULL DEFAULT '',
      fips_validation_status VARCHAR(16),
      fips_certificate_number VARCHAR(16),
      fips_module_name VARCHAR(255),
      fips_standard VARCHAR(8),
      ip_address VARCHAR(64) NOT NULL DEFAULT '',
      mac_address VARCHAR(32) NOT NULL DEFAULT '',
      os_profile VARCHAR(64) NOT NULL DEFAULT 'custom',
      status VARCHAR(32) NOT NULL DEFAULT 'NEVER_SCANNED',
      source_origin VARCHAR(32) NOT NULL DEFAULT 'MANUAL_ENTRY',
      discovery_status VARCHAR(32) NOT NULL DEFAULT 'ACTIVE',
      accretion_metadata JSONB,
      last_scanned_at TIMESTAMPTZ,
      compliance_score INTEGER,
      created_by VARCHAR(255),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_by VARCHAR(255),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT enclave_assets_category_check CHECK (cmmc_category IN (${assetCategoryList})),
      CONSTRAINT enclave_assets_score_check CHECK (compliance_score IS NULL OR (compliance_score BETWEEN 0 AND 100))
  );
  -- Cryptographic module validation (FIPS 140-2/3, CMVP). Added after the first release, so older databases get the columns here.
  ALTER TABLE enclave_assets ADD COLUMN IF NOT EXISTS fips_validation_status VARCHAR(16);
  ALTER TABLE enclave_assets ADD COLUMN IF NOT EXISTS fips_certificate_number VARCHAR(16);
  ALTER TABLE enclave_assets ADD COLUMN IF NOT EXISTS fips_module_name VARCHAR(255);
  ALTER TABLE enclave_assets ADD COLUMN IF NOT EXISTS fips_standard VARCHAR(8);
  -- Optional hardware details (issue #229): free text, blank when unknown.
  ALTER TABLE enclave_assets ADD COLUMN IF NOT EXISTS manufacturer VARCHAR(255) NOT NULL DEFAULT '';
  ALTER TABLE enclave_assets ADD COLUMN IF NOT EXISTS model VARCHAR(255) NOT NULL DEFAULT '';
  ALTER TABLE enclave_assets ADD COLUMN IF NOT EXISTS serial_number VARCHAR(128) NOT NULL DEFAULT '';
  ALTER TABLE enclave_assets ADD COLUMN IF NOT EXISTS location VARCHAR(255) NOT NULL DEFAULT '';
  ALTER TABLE enclave_assets DROP CONSTRAINT IF EXISTS enclave_assets_fips_status_check;
  ALTER TABLE enclave_assets ADD CONSTRAINT enclave_assets_fips_status_check CHECK (fips_validation_status IS NULL OR fips_validation_status IN (${fipsStatusList}));
  ALTER TABLE enclave_assets DROP CONSTRAINT IF EXISTS enclave_assets_fips_standard_check;
  ALTER TABLE enclave_assets ADD CONSTRAINT enclave_assets_fips_standard_check CHECK (fips_standard IS NULL OR fips_standard IN (${fipsStandardList}));
  ALTER TABLE enclave_assets DROP CONSTRAINT IF EXISTS enclave_assets_fips_cert_check;
  ALTER TABLE enclave_assets ADD CONSTRAINT enclave_assets_fips_cert_check CHECK (fips_certificate_number IS NULL OR fips_certificate_number ~ '^[0-9]{1,6}$');
  CREATE UNIQUE INDEX IF NOT EXISTS unq_enclave_assets_name ON enclave_assets(tenant_id, lower(asset_name));
  CREATE INDEX IF NOT EXISTS idx_enclave_assets_tenant_category ON enclave_assets(tenant_id, cmmc_category);

  -- Simulator-era scan columns (#216): no longer written or shown. Kept so an older server still starts; nulled once.
  -- Like the ssp_documents block above, the data fix lifts FORCE RLS (with no tenant context FORCE hides every row, so the UPDATE
  -- would touch none) and restores it in the same statement batch. Row security itself is applied after all tables (buildRlsSql),
  -- so on a fresh database FORCE here is a harmless early set that the RLS step repeats. The comment marks the fix as done.
  DO $$
  BEGIN
    IF col_description('enclave_assets'::regclass, (SELECT attnum FROM pg_attribute WHERE attrelid = 'enclave_assets'::regclass AND attname = 'compliance_score' AND NOT attisdropped))
       IS DISTINCT FROM 'Retired (#216): not written or shown' THEN
      ALTER TABLE enclave_assets NO FORCE ROW LEVEL SECURITY;
      UPDATE enclave_assets SET compliance_score = NULL, last_scanned_at = NULL WHERE compliance_score IS NOT NULL OR last_scanned_at IS NOT NULL;
      ALTER TABLE enclave_assets FORCE ROW LEVEL SECURITY;
      COMMENT ON COLUMN enclave_assets.compliance_score IS 'Retired (#216): not written or shown';
      COMMENT ON COLUMN enclave_assets.last_scanned_at IS 'Retired (#216): not written or shown';
    END IF;
  END
  $$;

  -- Local identities. Global, not tenant-bound: a person logs in first and
  -- belongs to tenants through tenant_users. Passwords are stored only as bcrypt hashes.
  CREATE TABLE IF NOT EXISTS local_users (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      email VARCHAR(255) NOT NULL,
      name VARCHAR(255) NOT NULL,
      password_hash VARCHAR(100) NOT NULL,
      disabled BOOLEAN NOT NULL DEFAULT FALSE,
      failed_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until TIMESTAMPTZ,
      last_login_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT unq_local_users_email UNIQUE (email)
  );

  -- Second factor (TOTP) and session revocation. token_version is bumped on a password change, a disable and an MFA
  -- reset; a session or pending token carrying an older version is rejected. totp_secret_enc is AES-256-GCM ciphertext
  -- (never the secret); recovery_code_hashes are keyed HMAC-SHA256 hex digests, never the codes.
  ALTER TABLE local_users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE local_users ADD COLUMN IF NOT EXISTS totp_secret_enc TEXT;
  ALTER TABLE local_users ADD COLUMN IF NOT EXISTS totp_confirmed_at TIMESTAMPTZ;
  ALTER TABLE local_users ADD COLUMN IF NOT EXISTS totp_last_used_step BIGINT;
  ALTER TABLE local_users ADD COLUMN IF NOT EXISTS recovery_code_hashes TEXT[] NOT NULL DEFAULT '{}';
  ALTER TABLE local_users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT false;
  ALTER TABLE local_users DROP CONSTRAINT IF EXISTS local_users_totp_secret_enc_check;
  ALTER TABLE local_users ADD CONSTRAINT local_users_totp_secret_enc_check CHECK (totp_secret_enc IS NULL OR totp_secret_enc ~ '^v1[.][A-Za-z0-9_-]{16}[.][A-Za-z0-9_-]+[.][A-Za-z0-9_-]{22}$');
  ALTER TABLE local_users DROP CONSTRAINT IF EXISTS local_users_recovery_codes_check;
  ALTER TABLE local_users ADD CONSTRAINT local_users_recovery_codes_check CHECK (cardinality(recovery_code_hashes) <= 16 AND array_to_string(recovery_code_hashes, ',') ~ '^([0-9a-f]{64}(,[0-9a-f]{64})*)?$');
  ALTER TABLE local_users DROP CONSTRAINT IF EXISTS local_users_totp_confirm_check;
  ALTER TABLE local_users ADD CONSTRAINT local_users_totp_confirm_check CHECK (totp_confirmed_at IS NULL OR totp_secret_enc IS NOT NULL);

  -- SSP import (see server/ssp): an uploaded System Security Plan is extracted and mapped to controls, and the result is
  -- held HERE, in a staging area. Nothing in these tables is ever a compliance answer: control_assessments changes only
  -- through an explicit, reviewed commit, so these tables deliberately have no foreign key into it.
  CREATE TABLE IF NOT EXISTS ssp_import_jobs (
      id VARCHAR(64) PRIMARY KEY,
      tenant_id VARCHAR(64) NOT NULL,
      created_by VARCHAR(255) NOT NULL,
      created_by_user_id VARCHAR(64),
      file_name VARCHAR(255) NOT NULL,
      mime_type VARCHAR(128) NOT NULL,
      file_size BIGINT NOT NULL,
      file_sha256 VARCHAR(64) NOT NULL,
      framework VARCHAR(32) NOT NULL,
      status VARCHAR(24) NOT NULL DEFAULT 'QUEUED',
      stage_progress JSONB NOT NULL DEFAULT '{}'::jsonb,
      stored_provider VARCHAR(8) NOT NULL,
      stored_path TEXT NOT NULL,
      page_count INTEGER,
      char_count INTEGER,
      chunk_count INTEGER,
      analyzer VARCHAR(32) NOT NULL DEFAULT 'regex-v1',
      coverage_report JSONB,
      unmapped_findings JSONB NOT NULL DEFAULT '[]'::jsonb,
      error TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      started_at TIMESTAMPTZ,
      finished_at TIMESTAMPTZ,
      CONSTRAINT ssp_import_jobs_status_check CHECK (status IN ('QUEUED','EXTRACTING','ANALYZING','READY_FOR_REVIEW','COMMITTED','FAILED','CANCELLED')),
      CONSTRAINT ssp_import_jobs_framework_check CHECK (framework IN ('CMMC_L1','CMMC_L2','NIST_800_53_REV5'))
  );
  CREATE INDEX IF NOT EXISTS idx_ssp_import_jobs_tenant ON ssp_import_jobs (tenant_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS staged_controls (
      id VARCHAR(64) PRIMARY KEY,
      tenant_id VARCHAR(64) NOT NULL,
      job_id VARCHAR(64) NOT NULL REFERENCES ssp_import_jobs(id) ON DELETE CASCADE,
      control_id VARCHAR(64) NOT NULL,
      framework VARCHAR(32) NOT NULL,
      match_kind VARCHAR(24) NOT NULL,
      origin VARCHAR(8) NOT NULL DEFAULT 'RULES',
      section_heading TEXT NOT NULL DEFAULT '',
      suggested_notes TEXT NOT NULL DEFAULT '',
      confidence NUMERIC(3,2) NOT NULL DEFAULT 0,
      source_quotes JSONB NOT NULL DEFAULT '[]'::jsonb,
      gap_analysis JSONB NOT NULL DEFAULT '{}'::jsonb,
      base_hash VARCHAR(64),
      review_state VARCHAR(16) NOT NULL DEFAULT 'PENDING',
      edited_notes TEXT,
      reviewed_by VARCHAR(255),
      reviewed_at TIMESTAMPTZ,
      committed_at TIMESTAMPTZ,
      CONSTRAINT unq_staged_job_control UNIQUE (job_id, control_id),
      CONSTRAINT staged_controls_state_check CHECK (review_state IN ('PENDING','ACCEPTED','EDITED','REJECTED','COMMITTED','CONFLICT'))
  );
  CREATE INDEX IF NOT EXISTS idx_staged_controls_job ON staged_controls (job_id);

  -- Tables created by an earlier version of the SSP import: bring them up to date
  ALTER TABLE staged_controls ADD COLUMN IF NOT EXISTS origin VARCHAR(8) NOT NULL DEFAULT 'RULES';
  ALTER TABLE ssp_import_jobs DROP CONSTRAINT IF EXISTS ssp_import_jobs_status_check;
  ALTER TABLE ssp_import_jobs ADD CONSTRAINT ssp_import_jobs_status_check
    CHECK (status IN ('QUEUED','EXTRACTING','ANALYZING','READY_FOR_REVIEW','COMMITTED','FAILED','CANCELLED'));

  -- Phase 3 (NIST SP 800-53 Rev. 5): imports can target the 800-53 catalog, measured against one SP 800-53B baseline.
  -- A control id such as AC-2(1) fits staged_controls.control_id (VARCHAR(64)) unchanged.
  ALTER TABLE ssp_import_jobs ADD COLUMN IF NOT EXISTS baseline VARCHAR(16);
  ALTER TABLE ssp_import_jobs DROP CONSTRAINT IF EXISTS ssp_import_jobs_framework_check;
  ALTER TABLE ssp_import_jobs ADD CONSTRAINT ssp_import_jobs_framework_check
    CHECK (framework IN ('CMMC_L1','CMMC_L2','NIST_800_53_REV5'));
  ALTER TABLE ssp_import_jobs DROP CONSTRAINT IF EXISTS ssp_import_jobs_baseline_check;
  ALTER TABLE ssp_import_jobs ADD CONSTRAINT ssp_import_jobs_baseline_check
    CHECK (baseline IS NULL OR baseline IN ('LOW','MODERATE','HIGH'));

  -- Vulnerability management (docs/VULNERABILITY_MANAGEMENT.md). An external exporter PUSHES normalized scanner output
  -- with a tenant-scoped service token. A finding is closed (RESOLVED) only by machine confirmation; a person may record
  -- RISK_ACCEPTED or FALSE_POSITIVE with a justification. Keys between tenant tables include tenant_id: PostgreSQL checks
  -- foreign keys WITHOUT row-level security, so a key on the id alone would accept another tenant's row.
  ALTER TABLE enclave_assets ADD COLUMN IF NOT EXISTS agent_ids JSONB NOT NULL DEFAULT '{}'::jsonb;
  ALTER TABLE enclave_assets ADD COLUMN IF NOT EXISTS last_vuln_seen_at TIMESTAMPTZ;
  CREATE UNIQUE INDEX IF NOT EXISTS unq_enclave_assets_tenant_id ON enclave_assets(tenant_id, id);

  -- Machine credentials for the exporter. Like tenant_invitations, only the SHA-256 hash of the token is stored.
  CREATE TABLE IF NOT EXISTS vm_service_tokens (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL,
      name VARCHAR(255) NOT NULL,
      token_hash CHAR(64) NOT NULL,
      token_prefix VARCHAR(16) NOT NULL DEFAULT '',
      scopes TEXT[] NOT NULL DEFAULT '{}',
      created_by VARCHAR(255) NOT NULL,
      created_by_user_id VARCHAR(128),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at TIMESTAMPTZ NOT NULL,
      last_used_at TIMESTAMPTZ,
      revoked_at TIMESTAMPTZ,
      CONSTRAINT unq_vm_service_token_hash UNIQUE (token_hash),
      CONSTRAINT vm_service_tokens_hash_check CHECK (token_hash ~ '^[0-9a-f]{64}$'),
      CONSTRAINT vm_service_tokens_scopes_check CHECK (cardinality(scopes) > 0 AND scopes <@ ARRAY[${vmScopeList}]::text[])
  );
  CREATE INDEX IF NOT EXISTS idx_vm_service_tokens_tenant ON vm_service_tokens(tenant_id);
  ALTER TABLE vm_service_tokens ADD COLUMN IF NOT EXISTS last_push_at TIMESTAMPTZ;
  ALTER TABLE vm_service_tokens ADD COLUMN IF NOT EXISTS last_push_status VARCHAR(16);
  ALTER TABLE vm_service_tokens ADD COLUMN IF NOT EXISTS last_push_error_code VARCHAR(32);
  ALTER TABLE vm_service_tokens DROP CONSTRAINT IF EXISTS vm_service_tokens_push_status_check;
  ALTER TABLE vm_service_tokens ADD CONSTRAINT vm_service_tokens_push_status_check CHECK (last_push_status IN (${vmPushStatusList}));
  ALTER TABLE vm_service_tokens DROP CONSTRAINT IF EXISTS vm_service_tokens_push_error_code_check;
  ALTER TABLE vm_service_tokens ADD CONSTRAINT vm_service_tokens_push_error_code_check CHECK (last_push_error_code IN (${vmPushErrorCodeList}));

  CREATE TABLE IF NOT EXISTS vm_sources (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL,
      kind VARCHAR(16) NOT NULL,
      label VARCHAR(255) NOT NULL,
      enabled BOOLEAN NOT NULL DEFAULT TRUE,
      expected_interval_minutes INTEGER NOT NULL DEFAULT 1440,
      last_run_id VARCHAR(64),
      last_run_at TIMESTAMPTZ,
      stale_since TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT unq_vm_sources_tenant_id UNIQUE (tenant_id, id),
      CONSTRAINT vm_sources_interval_check CHECK (expected_interval_minutes BETWEEN 5 AND 43200)
  );
  -- New scanner kinds are added to VM_SOURCE_KINDS (src/types/vm.ts); the check is re-created so older databases accept them.
  ALTER TABLE vm_sources DROP CONSTRAINT IF EXISTS vm_sources_kind_check;
  ALTER TABLE vm_sources ADD CONSTRAINT vm_sources_kind_check CHECK (kind IN (${vmSourceKindList}));
  CREATE UNIQUE INDEX IF NOT EXISTS unq_vm_sources_label ON vm_sources(tenant_id, lower(label));

  CREATE TABLE IF NOT EXISTS vm_runs (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL,
      source_id VARCHAR(64) NOT NULL,
      received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      collected_at TIMESTAMPTZ,
      exporter_name VARCHAR(64) NOT NULL DEFAULT '',
      exporter_version VARCHAR(64) NOT NULL DEFAULT '',
      host_count INTEGER NOT NULL DEFAULT 0,
      finding_count INTEGER NOT NULL DEFAULT 0,
      raw_path TEXT NOT NULL,
      raw_sha256 VARCHAR(64) NOT NULL,
      raw_bytes BIGINT NOT NULL DEFAULT 0,
      status VARCHAR(16) NOT NULL DEFAULT 'RECEIVED',
      error TEXT,
      started_at TIMESTAMPTZ,
      finished_at TIMESTAMPTZ,
      CONSTRAINT unq_vm_runs_tenant_id UNIQUE (tenant_id, id),
      CONSTRAINT unq_vm_runs_raw_sha256 UNIQUE (tenant_id, raw_sha256),
      CONSTRAINT fk_vm_runs_source FOREIGN KEY (tenant_id, source_id) REFERENCES vm_sources (tenant_id, id),
      CONSTRAINT vm_runs_status_check CHECK (status IN (${vmRunStatusList})),
      CONSTRAINT vm_runs_counts_check CHECK (host_count >= 0 AND finding_count >= 0)
  );
  CREATE INDEX IF NOT EXISTS idx_vm_runs_source ON vm_runs (tenant_id, source_id, received_at DESC);
  CREATE INDEX IF NOT EXISTS idx_vm_runs_status ON vm_runs (tenant_id, status);
  ALTER TABLE vm_runs ADD COLUMN IF NOT EXISTS warning TEXT;
  ALTER TABLE vm_runs ADD COLUMN IF NOT EXISTS config_result_count INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE vm_runs ADD COLUMN IF NOT EXISTS token_id VARCHAR(64);

  -- Staleness is measured from the newest NORMALIZED run (issue #59), not from receipt. The column is added once and backfilled from
  -- vm_runs in the same step; a re-run finds the column and skips. The scheduler setting only lets this block LIST the tenants; each
  -- tenant's rows are then written under that tenant's own app.current_tenant_id. Both settings are reset at the end because the whole
  -- schema script is one implicit transaction and a transaction-local setting would otherwise outlive this block.
  DO $$
  DECLARE
    tenant_ids text[];
    tid text;
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'vm_sources'::regclass AND attname = 'last_normalized_at' AND NOT attisdropped) THEN
      ALTER TABLE vm_sources ADD COLUMN IF NOT EXISTS last_normalized_at TIMESTAMPTZ;
      PERFORM set_config('app.vm_scheduler', 'on', true);
      SELECT array_agg(DISTINCT tenant_id::text) INTO tenant_ids FROM vm_sources;
      IF tenant_ids IS NOT NULL THEN
        FOREACH tid IN ARRAY tenant_ids LOOP
          PERFORM set_config('app.current_tenant_id', tid, true);
          UPDATE vm_sources s SET last_normalized_at = r.latest
            FROM (SELECT source_id, max(received_at) AS latest FROM vm_runs WHERE tenant_id = tid AND status = 'NORMALIZED' GROUP BY source_id) r
            WHERE s.tenant_id = tid AND s.id = r.source_id;
        END LOOP;
      END IF;
      PERFORM set_config('app.vm_scheduler', '', true);
      PERFORM set_config('app.current_tenant_id', '', true);
    END IF;
  END
  $$;

  -- Global reference data (not tenant-bound, no RLS), like control_mappings. Tenant ingest may only INSERT a
  -- missing vuln_id (source INGEST) and never UPDATEs one. title, cvss_v3, severity, published_at, kev and epss are written only
  -- by the feed job or a platform administrator, which overwrite INGEST rows. Exporter-reported details live in
  -- vm_sightings.detail and vm_findings.severity.
  CREATE TABLE IF NOT EXISTS vm_vulns (
      vuln_id VARCHAR(64) PRIMARY KEY,
      title TEXT NOT NULL DEFAULT '',
      cvss_v3 NUMERIC(3,1),
      severity VARCHAR(16),
      published_at TIMESTAMPTZ,
      kev BOOLEAN NOT NULL DEFAULT FALSE,
      kev_added_at TIMESTAMPTZ,
      epss NUMERIC(5,4),
      epss_percentile NUMERIC(5,4),
      refs JSONB NOT NULL DEFAULT '[]'::jsonb,
      source VARCHAR(16) NOT NULL DEFAULT 'INGEST',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT vm_vulns_id_check CHECK (vuln_id ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$'),
      CONSTRAINT vm_vulns_cvss_check CHECK (cvss_v3 IS NULL OR (cvss_v3 BETWEEN 0 AND 10)),
      CONSTRAINT vm_vulns_severity_check CHECK (severity IS NULL OR severity IN (${vmSeverityList})),
      CONSTRAINT vm_vulns_epss_check CHECK ((epss IS NULL OR epss BETWEEN 0 AND 1) AND (epss_percentile IS NULL OR epss_percentile BETWEEN 0 AND 1)),
      CONSTRAINT vm_vulns_source_check CHECK (source IN (${vmVulnSourceList}))
  );

  CREATE TABLE IF NOT EXISTS vm_findings (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL,
      asset_id VARCHAR(64) NOT NULL,
      vuln_id VARCHAR(64) NOT NULL REFERENCES vm_vulns(vuln_id),
      status VARCHAR(16) NOT NULL DEFAULT 'OPEN',
      severity VARCHAR(16) NOT NULL,
      first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      resolved_at TIMESTAMPTZ,
      resolved_run_id VARCHAR(64),
      sla_due_at TIMESTAMPTZ,
      package_name VARCHAR(255) NOT NULL DEFAULT '',
      package_version VARCHAR(128) NOT NULL DEFAULT '',
      fixed_version VARCHAR(128),
      justification TEXT,
      decided_by VARCHAR(255),
      decided_by_user_id VARCHAR(128),
      decided_at TIMESTAMPTZ,
      CONSTRAINT unq_vm_finding UNIQUE (tenant_id, asset_id, vuln_id),
      CONSTRAINT unq_vm_findings_tenant_id UNIQUE (tenant_id, id),
      CONSTRAINT fk_vm_findings_asset FOREIGN KEY (tenant_id, asset_id) REFERENCES enclave_assets (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT fk_vm_findings_resolved_run FOREIGN KEY (tenant_id, resolved_run_id) REFERENCES vm_runs (tenant_id, id),
      CONSTRAINT vm_findings_status_check CHECK (status IN (${vmFindingStatusList})),
      CONSTRAINT vm_findings_severity_check CHECK (severity IN (${vmSeverityList})),
      -- RESOLVED is machine-confirmed: it always names the run that no longer reported the finding.
      CONSTRAINT vm_findings_resolved_check CHECK ((status = 'RESOLVED') = (resolved_at IS NOT NULL AND resolved_run_id IS NOT NULL)),
      CONSTRAINT vm_findings_decision_check CHECK (status NOT IN ('RISK_ACCEPTED', 'FALSE_POSITIVE') OR (justification IS NOT NULL AND btrim(justification) <> '' AND decided_by IS NOT NULL AND decided_at IS NOT NULL)),
      CONSTRAINT vm_findings_seen_check CHECK (last_seen_at >= first_seen_at)
  );
  ALTER TABLE vm_findings ADD COLUMN IF NOT EXISTS affected_packages JSONB NOT NULL DEFAULT '[]'::jsonb;
  ALTER TABLE vm_findings ADD COLUMN IF NOT EXISTS affected_package_count INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX IF NOT EXISTS idx_vm_findings_tenant_status ON vm_findings (tenant_id, status, severity);
  CREATE INDEX IF NOT EXISTS idx_vm_findings_asset ON vm_findings (tenant_id, asset_id);
  CREATE INDEX IF NOT EXISTS idx_vm_findings_vuln ON vm_findings (vuln_id);
  CREATE INDEX IF NOT EXISTS idx_vm_findings_sla ON vm_findings (tenant_id, sla_due_at) WHERE status = 'OPEN';

  CREATE TABLE IF NOT EXISTS vm_sightings (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL,
      finding_id VARCHAR(64) NOT NULL,
      run_id VARCHAR(64) NOT NULL,
      source_id VARCHAR(64) NOT NULL,
      reported_severity VARCHAR(32),
      reported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      detail JSONB NOT NULL DEFAULT '{}'::jsonb,
      CONSTRAINT unq_vm_sighting UNIQUE (tenant_id, run_id, finding_id),
      CONSTRAINT fk_vm_sightings_finding FOREIGN KEY (tenant_id, finding_id) REFERENCES vm_findings (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT fk_vm_sightings_run FOREIGN KEY (tenant_id, run_id) REFERENCES vm_runs (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT fk_vm_sightings_source FOREIGN KEY (tenant_id, source_id) REFERENCES vm_sources (tenant_id, id)
  );
  CREATE INDEX IF NOT EXISTS idx_vm_sightings_finding ON vm_sightings (tenant_id, finding_id, reported_at DESC);
  CREATE INDEX IF NOT EXISTS idx_vm_sightings_run ON vm_sightings (run_id);

  -- Which assets each run reported (ids only): a run that drops a finding closes it only if no other source's latest report of the asset still lists it.
  CREATE TABLE IF NOT EXISTS vm_run_assets (
      tenant_id VARCHAR(64) NOT NULL,
      run_id VARCHAR(64) NOT NULL,
      asset_id VARCHAR(64) NOT NULL,
      PRIMARY KEY (tenant_id, run_id, asset_id),
      CONSTRAINT fk_vm_run_assets_run FOREIGN KEY (tenant_id, run_id) REFERENCES vm_runs (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT fk_vm_run_assets_asset FOREIGN KEY (tenant_id, asset_id) REFERENCES enclave_assets (tenant_id, id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_vm_run_assets_asset ON vm_run_assets (tenant_id, asset_id);

  CREATE TABLE IF NOT EXISTS vm_poam_items (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL,
      finding_id VARCHAR(64),
      control_id VARCHAR(64) NOT NULL,
      weakness TEXT NOT NULL,
      mitigation TEXT NOT NULL DEFAULT '',
      owner VARCHAR(255) NOT NULL DEFAULT '',
      scheduled_completion DATE,
      status VARCHAR(16) NOT NULL DEFAULT 'OPEN',
      created_by VARCHAR(255) NOT NULL DEFAULT 'system:vm-worker',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT fk_vm_poam_items_finding FOREIGN KEY (tenant_id, finding_id) REFERENCES vm_findings (tenant_id, id) ON DELETE SET NULL (finding_id),
      CONSTRAINT vm_poam_items_status_check CHECK (status IN (${vmPoamStatusList}))
  );
  CREATE INDEX IF NOT EXISTS idx_vm_poam_items_tenant ON vm_poam_items (tenant_id, status);
  CREATE INDEX IF NOT EXISTS idx_vm_poam_items_finding ON vm_poam_items (tenant_id, finding_id);

  -- Configuration scan results (issue #103): tenant-wide like every VM table; one row per scan of an asset in a run.
  CREATE TABLE IF NOT EXISTS vm_config_scans (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL,
      run_id VARCHAR(64) NOT NULL,
      source_id VARCHAR(64) NOT NULL,
      asset_id VARCHAR(64) NOT NULL,
      benchmark_id VARCHAR(255) NOT NULL,
      benchmark_version VARCHAR(64) NOT NULL DEFAULT '',
      benchmark_title VARCHAR(255) NOT NULL DEFAULT '',
      profile_id VARCHAR(255) NOT NULL DEFAULT '',
      profile_title VARCHAR(255) NOT NULL DEFAULT '',
      scanner_name VARCHAR(128) NOT NULL,
      scanner_version VARCHAR(64) NOT NULL DEFAULT '',
      started_at TIMESTAMPTZ,
      scanned_at TIMESTAMPTZ NOT NULL,
      received_at TIMESTAMPTZ NOT NULL,
      source_sha256 CHAR(64),
      result_counts JSONB NOT NULL DEFAULT '{}'::jsonb,
      CONSTRAINT unq_vm_config_scans_tenant_id UNIQUE (tenant_id, id),
      CONSTRAINT unq_vm_config_scan UNIQUE (tenant_id, run_id, asset_id, benchmark_id, profile_id, scanned_at),
      CONSTRAINT fk_vm_config_scans_run FOREIGN KEY (tenant_id, run_id) REFERENCES vm_runs (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT fk_vm_config_scans_source FOREIGN KEY (tenant_id, source_id) REFERENCES vm_sources (tenant_id, id),
      CONSTRAINT fk_vm_config_scans_asset FOREIGN KEY (tenant_id, asset_id) REFERENCES enclave_assets (tenant_id, id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_vm_config_scans_asset ON vm_config_scans (tenant_id, asset_id, scanned_at DESC);
  CREATE INDEX IF NOT EXISTS idx_vm_config_scans_run ON vm_config_scans (tenant_id, run_id);
  CREATE TABLE IF NOT EXISTS vm_config_results (
      tenant_id VARCHAR(64) NOT NULL,
      scan_id VARCHAR(64) NOT NULL,
      rule_id VARCHAR(255) NOT NULL,
      cce VARCHAR(16),
      result VARCHAR(16) NOT NULL,
      severity VARCHAR(16),
      title TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (tenant_id, scan_id, rule_id),
      CONSTRAINT fk_vm_config_results_scan FOREIGN KEY (tenant_id, scan_id) REFERENCES vm_config_scans (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT vm_config_results_result_check CHECK (result IN (${vmConfigResultList})),
      CONSTRAINT vm_config_results_severity_check CHECK (severity IS NULL OR severity IN (${vmConfigSeverityList}))
  );

  -- Host inventory (issue #229 phase 2): the CURRENT view one source has of one host, replaced on every run that reports it. Tenant-wide like
  -- every VM table. last_run_id carries no foreign key: pruning a run must not delete the inventory it last reported.
  CREATE TABLE IF NOT EXISTS vm_host_inventory (
      tenant_id VARCHAR(64) NOT NULL,
      asset_id VARCHAR(64) NOT NULL,
      source_id VARCHAR(64) NOT NULL,
      agent_id VARCHAR(128) NOT NULL DEFAULT '',
      hostname VARCHAR(255) NOT NULL DEFAULT '',
      ip_address VARCHAR(64) NOT NULL DEFAULT '',
      mac_address VARCHAR(32) NOT NULL DEFAULT '',
      os_name VARCHAR(128) NOT NULL DEFAULT '',
      os_version VARCHAR(64) NOT NULL DEFAULT '',
      os_platform VARCHAR(32) NOT NULL DEFAULT '',
      os_kernel VARCHAR(128) NOT NULL DEFAULT '',
      architecture VARCHAR(32) NOT NULL DEFAULT '',
      cpu_name VARCHAR(255) NOT NULL DEFAULT '',
      cpu_cores INTEGER,
      cpu_mhz INTEGER,
      memory_bytes BIGINT,
      serial_number VARCHAR(128) NOT NULL DEFAULT '',
      hardware_reported BOOLEAN NOT NULL DEFAULT false,
      software_reported BOOLEAN NOT NULL DEFAULT false,
      software_count INTEGER NOT NULL DEFAULT 0,
      collected_at TIMESTAMPTZ NOT NULL,
      first_seen_at TIMESTAMPTZ NOT NULL,
      last_seen_at TIMESTAMPTZ NOT NULL,
      last_run_id VARCHAR(64) NOT NULL,
      PRIMARY KEY (tenant_id, asset_id, source_id),
      CONSTRAINT fk_vm_host_inventory_asset FOREIGN KEY (tenant_id, asset_id) REFERENCES enclave_assets (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT fk_vm_host_inventory_source FOREIGN KEY (tenant_id, source_id) REFERENCES vm_sources (tenant_id, id)
  );
  -- The packages a source reports for a host (the scanner's view; software_items stays the manual list).
  CREATE TABLE IF NOT EXISTS vm_host_software (
      tenant_id VARCHAR(64) NOT NULL,
      asset_id VARCHAR(64) NOT NULL,
      source_id VARCHAR(64) NOT NULL,
      name VARCHAR(255) NOT NULL,
      version VARCHAR(128) NOT NULL DEFAULT '',
      architecture VARCHAR(32) NOT NULL DEFAULT '',
      vendor VARCHAR(255) NOT NULL DEFAULT '',
      type VARCHAR(32) NOT NULL DEFAULT '',
      installed_at TIMESTAMPTZ,
      first_seen_at TIMESTAMPTZ NOT NULL,
      last_seen_at TIMESTAMPTZ NOT NULL,
      PRIMARY KEY (tenant_id, asset_id, source_id, name, version, architecture),
      CONSTRAINT fk_vm_host_software_host FOREIGN KEY (tenant_id, asset_id, source_id) REFERENCES vm_host_inventory (tenant_id, asset_id, source_id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_vm_host_software_name ON vm_host_software (tenant_id, lower(name));

  -- Platform administrators created through the first-time setup wizard (the operators of this installation; see
  -- server/platformSetup.ts). Global, not tenant-bound.
  CREATE TABLE IF NOT EXISTS platform_admins (
      user_id VARCHAR(64) PRIMARY KEY,
      email VARCHAR(255) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT unq_platform_admins_email UNIQUE (email)
  );

  -- The first-time setup lock. At most ONE row can ever exist (id is pinned to 1), so "claim the setup" is an atomic
  -- INSERT that only one caller can win. It is never deleted by the application once setup completed.
  CREATE TABLE IF NOT EXISTS platform_setup (
      id INTEGER PRIMARY KEY DEFAULT 1,
      admin_user_id VARCHAR(64) NOT NULL,
      completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT platform_setup_singleton CHECK (id = 1)
  );

  -- Global reference data (not tenant-bound, no RLS)
  CREATE TABLE IF NOT EXISTS control_mappings (
      id VARCHAR(64) PRIMARY KEY,
      source_framework VARCHAR(64) NOT NULL,
      source_control_id VARCHAR(64) NOT NULL,
      target_framework VARCHAR(64) NOT NULL,
      target_control_id VARCHAR(64) NOT NULL,
      mapping_type VARCHAR(32) DEFAULT 'EQUIVALENT',
      notes TEXT DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT unq_source_target_mapping UNIQUE (source_framework, source_control_id, target_framework, target_control_id)
  );

  -- Dual-framework crosswalk (SP 800-171 Rev. 2 / CMMC <-> SP 800-53 Rev. 5), idempotent.
  -- provenance: where a row comes from (empty for the hand-curated rows).
  ALTER TABLE control_mappings ADD COLUMN IF NOT EXISTS provenance TEXT DEFAULT '';
  -- Lookups run from either side of a mapping.
  CREATE INDEX IF NOT EXISTS idx_control_mappings_target ON control_mappings (target_framework, target_control_id);
  CREATE INDEX IF NOT EXISTS idx_control_mappings_source ON control_mappings (source_framework, source_control_id);
  -- Only EXACT / EQUIVALENT mappings carry evidence between frameworks; SUBSET / SUPERSET are references.
  UPDATE control_mappings SET mapping_type = 'EQUIVALENT' WHERE mapping_type IS NULL OR mapping_type NOT IN ('EXACT', 'EQUIVALENT', 'SUBSET', 'SUPERSET');
  ALTER TABLE control_mappings DROP CONSTRAINT IF EXISTS control_mappings_mapping_type_check;
  ALTER TABLE control_mappings ADD CONSTRAINT control_mappings_mapping_type_check CHECK (mapping_type IN ('EXACT', 'EQUIVALENT', 'SUBSET', 'SUPERSET'));

  -- Programs (authorization boundaries), additive data layer: a tenant owns several programs, each with one framework (and, for
  -- NIST SP 800-53, one baseline). All program DDL lives here, after the VM and local_users blocks (tests pin their layout).
  -- program_id starts nullable at the column level (server/programs.ts backfills it lazily, per tenant, under that tenant's RLS context);
  -- the NOT VALID checks, the per-program unique key and the program row policies (buildProgramRlsSql) enforce it meanwhile, and
  -- buildProgramIdNotNullSql (the last step of buildSchemaSql) finalizes each table once none of its rows lacks a program.
  CREATE TABLE IF NOT EXISTS programs (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL,
      name VARCHAR(255) NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      framework_id VARCHAR(64) NOT NULL,
      baseline VARCHAR(16),
      system_boundary_summary TEXT NOT NULL DEFAULT '',
      is_default BOOLEAN NOT NULL DEFAULT FALSE,
      archived_at TIMESTAMPTZ,
      created_by VARCHAR(255),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT unq_programs_tenant_id UNIQUE (tenant_id, id),
      CONSTRAINT programs_default_not_archived CHECK (NOT (is_default AND archived_at IS NOT NULL))
  );
  ALTER TABLE programs DROP CONSTRAINT IF EXISTS programs_framework_check;
  ALTER TABLE programs ADD CONSTRAINT programs_framework_check CHECK (framework_id IN (${programFrameworkList}));
  ALTER TABLE programs DROP CONSTRAINT IF EXISTS programs_baseline_check;
  ALTER TABLE programs ADD CONSTRAINT programs_baseline_check CHECK (baseline IS NULL OR (framework_id = 'NIST_800_53_REV5' AND baseline IN ('LOW', 'MODERATE', 'HIGH')));
  -- The privacy baseline (NIST SP 800-53B) is an immutable add-on to a NIST program's security baseline; false for every other program.
  ALTER TABLE programs ADD COLUMN IF NOT EXISTS privacy_baseline BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE programs DROP CONSTRAINT IF EXISTS programs_privacy_check;
  ALTER TABLE programs ADD CONSTRAINT programs_privacy_check CHECK (NOT privacy_baseline OR framework_id = 'NIST_800_53_REV5');
  -- Scope overlays (issue #22): booleans only, known keys only, only true is stored; NIST SP 800-53 programs only, and a privacy
  -- program keeps its PII controls. Set at creation, changed by owner/admin (each change is a program_events row).
  ALTER TABLE programs ADD COLUMN IF NOT EXISTS scoping JSONB NOT NULL DEFAULT '{}'::jsonb;
  ALTER TABLE programs DROP CONSTRAINT IF EXISTS programs_scoping_check;
  ALTER TABLE programs ADD CONSTRAINT programs_scoping_check CHECK (jsonb_typeof(scoping) = 'object' AND (scoping - ARRAY['nonNetworkedOnly', 'noWireless', 'noMobileDevices', 'noPiiProcessing']) = '{}'::jsonb AND NOT jsonb_path_exists(scoping, '$.* ? (@ != true)'));
  ALTER TABLE programs DROP CONSTRAINT IF EXISTS programs_scoping_privacy_check;
  ALTER TABLE programs ADD CONSTRAINT programs_scoping_privacy_check CHECK (NOT (privacy_baseline AND scoping ? 'noPiiProcessing'));
  ALTER TABLE programs DROP CONSTRAINT IF EXISTS programs_scoping_framework_check;
  ALTER TABLE programs ADD CONSTRAINT programs_scoping_framework_check CHECK (scoping = '{}'::jsonb OR framework_id = 'NIST_800_53_REV5');
  -- The program that receives the tenant's vulnerability data (issue #21): at most one per tenant, a live CMMC program.
  ALTER TABLE programs ADD COLUMN IF NOT EXISTS vm_target BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE programs DROP CONSTRAINT IF EXISTS programs_vm_target_check;
  ALTER TABLE programs ADD CONSTRAINT programs_vm_target_check CHECK (NOT vm_target OR (archived_at IS NULL AND framework_id IN ('CMMC_L1', 'CMMC_L2')));
  CREATE UNIQUE INDEX IF NOT EXISTS unq_programs_vm_target ON programs (tenant_id) WHERE vm_target;
  -- The program's own enclave stack profile (issue #230); NULL means the tenant's profile applies. Same keys and size as the tenant CHECK.
  ALTER TABLE programs ADD COLUMN IF NOT EXISTS stack_profile JSONB;
  ALTER TABLE programs DROP CONSTRAINT IF EXISTS programs_stack_profile_check;
  ALTER TABLE programs ADD CONSTRAINT programs_stack_profile_check CHECK (stack_profile IS NULL OR (jsonb_typeof(stack_profile) = 'object' AND (stack_profile - ARRAY[${stackProfileKeyList}]) = '{}'::jsonb AND octet_length(stack_profile::text) <= ${STACK_PROFILE_MAX_BYTES}));
  -- The SPRS score a CMMC Level 2 program aims for (#252); NULL shows the default 110. The CHECK rides on ADD COLUMN, so it is created once with the column
  -- and never dropped and re-added: an older image ignores the column and still starts (no one-way upgrade).
  ALTER TABLE programs ADD COLUMN IF NOT EXISTS sprs_goal SMALLINT CONSTRAINT programs_sprs_goal_check CHECK (sprs_goal IS NULL OR (sprs_goal BETWEEN -203 AND 110 AND framework_id = 'CMMC_L2'));
  -- The SSP report options a program's export window starts from (#363). NULL is the full plan: the full plan is never stored, so "none saved" and "full plan"
  -- are one state. Exactly six known booleans. Like sprs_goal the CHECK rides on ADD COLUMN: created once, never dropped and re-added (an older image ignores the column).
  ALTER TABLE programs ADD COLUMN IF NOT EXISTS ssp_report_options JSONB CONSTRAINT programs_ssp_report_options_check CHECK (ssp_report_options IS NULL OR CASE WHEN jsonb_typeof(ssp_report_options) = 'object' AND jsonb_typeof(ssp_report_options -> 'sections') = 'object' THEN (ssp_report_options - ARRAY['sections', 'objectiveDetail', 'inventories', 'diagrams']) = '{}'::jsonb AND ((ssp_report_options -> 'sections') - ARRAY['environment', 'executiveSummary', 'controlStatements']) = '{}'::jsonb AND COALESCE(jsonb_typeof(ssp_report_options -> 'objectiveDetail') = 'boolean' AND jsonb_typeof(ssp_report_options -> 'inventories') = 'boolean' AND jsonb_typeof(ssp_report_options -> 'diagrams') = 'boolean' AND jsonb_typeof(ssp_report_options #> '{sections,environment}') = 'boolean' AND jsonb_typeof(ssp_report_options #> '{sections,executiveSummary}') = 'boolean' AND jsonb_typeof(ssp_report_options #> '{sections,controlStatements}') = 'boolean', false) AND NOT ssp_report_options @> '{"sections": {"environment": true, "executiveSummary": true, "controlStatements": true}, "objectiveDetail": true, "inventories": true, "diagrams": true}'::jsonb ELSE false END);
  -- One default program per tenant, and program names are unique per tenant ignoring case.
  CREATE UNIQUE INDEX IF NOT EXISTS unq_programs_default ON programs (tenant_id) WHERE is_default;
  CREATE UNIQUE INDEX IF NOT EXISTS unq_programs_name ON programs (tenant_id, lower(name));

  ALTER TABLE control_assessments ADD COLUMN IF NOT EXISTS program_id VARCHAR(64);
  ALTER TABLE control_assessment_events ADD COLUMN IF NOT EXISTS program_id VARCHAR(64);
  ALTER TABLE evidence_metadata ADD COLUMN IF NOT EXISTS program_id VARCHAR(64);
  ALTER TABLE ssp_import_jobs ADD COLUMN IF NOT EXISTS program_id VARCHAR(64);
  ALTER TABLE staged_controls ADD COLUMN IF NOT EXISTS program_id VARCHAR(64);
  ALTER TABLE vm_poam_items ADD COLUMN IF NOT EXISTS program_id VARCHAR(64);

  -- Composite foreign keys, added once (a re-run finds the constraint and skips). control_assessment_events deliberately has NO key:
  -- the history outlives the control row and its program. Files on disk, vault documents and the compliance record are RESTRICT.
  DO $$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_control_assessments_program' AND conrelid = 'control_assessments'::regclass) THEN
      ALTER TABLE control_assessments ADD CONSTRAINT fk_control_assessments_program FOREIGN KEY (tenant_id, program_id) REFERENCES programs (tenant_id, id) ON DELETE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_staged_controls_program' AND conrelid = 'staged_controls'::regclass) THEN
      ALTER TABLE staged_controls ADD CONSTRAINT fk_staged_controls_program FOREIGN KEY (tenant_id, program_id) REFERENCES programs (tenant_id, id) ON DELETE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_evidence_metadata_program' AND conrelid = 'evidence_metadata'::regclass) THEN
      ALTER TABLE evidence_metadata ADD CONSTRAINT fk_evidence_metadata_program FOREIGN KEY (tenant_id, program_id) REFERENCES programs (tenant_id, id) ON DELETE RESTRICT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_ssp_import_jobs_program' AND conrelid = 'ssp_import_jobs'::regclass) THEN
      ALTER TABLE ssp_import_jobs ADD CONSTRAINT fk_ssp_import_jobs_program FOREIGN KEY (tenant_id, program_id) REFERENCES programs (tenant_id, id) ON DELETE RESTRICT;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_vm_poam_items_program' AND conrelid = 'vm_poam_items'::regclass) THEN
      ALTER TABLE vm_poam_items ADD CONSTRAINT fk_vm_poam_items_program FOREIGN KEY (tenant_id, program_id) REFERENCES programs (tenant_id, id) ON DELETE RESTRICT;
    END IF;
  END
  $$;

  CREATE INDEX IF NOT EXISTS idx_control_assessment_events_program ON control_assessment_events (tenant_id, program_id, control_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_evidence_metadata_program ON evidence_metadata (tenant_id, program_id, uploaded_at DESC);
  -- Cross-framework copies stored with a placeholder hash (#396): an upload used to leave the browser's hash on the copies of a record, so the vault showed
  -- "Not recorded" for them. Each copy takes the size and SHA-256 of its original, once, and only when the original holds a real SHA-256 (see
  -- EVIDENCE_COPY_HASH_REPAIR_SQL; sync_status, gcs_path and program_id are not touched). Like the fixes above, it lifts FORCE (with no tenant context
  -- FORCE hides every row, so the UPDATE would touch none) and restores it in the same batch; the column comment marks the fix as done.
  DO $$
  BEGIN
    IF col_description('evidence_metadata'::regclass, (SELECT attnum FROM pg_attribute WHERE attrelid = 'evidence_metadata'::regclass AND attname = 'file_hash' AND NOT attisdropped))
       IS DISTINCT FROM 'SHA-256 of the file; cross-framework copies repaired from their original once (#396)' THEN
      ALTER TABLE evidence_metadata NO FORCE ROW LEVEL SECURITY;
      ${EVIDENCE_COPY_HASH_REPAIR_SQL};
      ALTER TABLE evidence_metadata FORCE ROW LEVEL SECURITY;
      COMMENT ON COLUMN evidence_metadata.file_hash IS 'SHA-256 of the file; cross-framework copies repaired from their original once (#396)';
    END IF;
  END
  $$;
  CREATE INDEX IF NOT EXISTS idx_ssp_import_jobs_program ON ssp_import_jobs (tenant_id, program_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_vm_poam_items_program ON vm_poam_items (tenant_id, program_id, status);
  -- The episode (the finding's first_seen_at) an automatic item was created for: one item per finding episode and program (#275).
  -- Items from before it have a NULL episode and fall outside the index. The old (tenant_id, finding_id) index is dropped last.
  ALTER TABLE vm_poam_items ADD COLUMN IF NOT EXISTS finding_first_seen_at TIMESTAMPTZ;
  CREATE UNIQUE INDEX IF NOT EXISTS unq_vm_poam_items_auto_episode ON vm_poam_items (tenant_id, program_id, finding_id, finding_first_seen_at) WHERE created_by = 'system:vm-worker' AND finding_id IS NOT NULL AND finding_first_seen_at IS NOT NULL;
  DROP INDEX IF EXISTS unq_vm_poam_items_auto;
  -- The per-program key replaces the old (tenant_id, control_id) one: the same control id holds one row per program. Every ON CONFLICT
  -- on control_assessments names (tenant_id, program_id, control_id) (server/controlAssessments.ts, server/routes/controls.ts).
  CREATE UNIQUE INDEX IF NOT EXISTS unq_control_assessments_program_control ON control_assessments (tenant_id, program_id, control_id);
  ALTER TABLE control_assessments DROP CONSTRAINT IF EXISTS unq_tenant_control;

  -- program_id is required on every new or changed row. Each check is added unvalidated: it applies to writes from now on without
  -- scanning the table (a plain NOT NULL column constraint scans every row whatever the row policies say, and would stop the boot on a
  -- row that is not backfilled yet). Validating them is buildProgramIdNotNullSql's job; a table it has already finalized (column
  -- NOT NULL, check dropped) must not get its check back, or every boot would scan it again.
  DO $$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'control_assessments_program_required' AND conrelid = 'control_assessments'::regclass) AND NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'control_assessments'::regclass AND attname = 'program_id' AND attnotnull) THEN
      ALTER TABLE control_assessments ADD CONSTRAINT control_assessments_program_required CHECK (program_id IS NOT NULL) NOT VALID;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'control_assessment_events_program_required' AND conrelid = 'control_assessment_events'::regclass) AND NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'control_assessment_events'::regclass AND attname = 'program_id' AND attnotnull) THEN
      ALTER TABLE control_assessment_events ADD CONSTRAINT control_assessment_events_program_required CHECK (program_id IS NOT NULL) NOT VALID;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'evidence_metadata_program_required' AND conrelid = 'evidence_metadata'::regclass) AND NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'evidence_metadata'::regclass AND attname = 'program_id' AND attnotnull) THEN
      ALTER TABLE evidence_metadata ADD CONSTRAINT evidence_metadata_program_required CHECK (program_id IS NOT NULL) NOT VALID;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ssp_import_jobs_program_required' AND conrelid = 'ssp_import_jobs'::regclass) AND NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'ssp_import_jobs'::regclass AND attname = 'program_id' AND attnotnull) THEN
      ALTER TABLE ssp_import_jobs ADD CONSTRAINT ssp_import_jobs_program_required CHECK (program_id IS NOT NULL) NOT VALID;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'staged_controls_program_required' AND conrelid = 'staged_controls'::regclass) AND NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'staged_controls'::regclass AND attname = 'program_id' AND attnotnull) THEN
      ALTER TABLE staged_controls ADD CONSTRAINT staged_controls_program_required CHECK (program_id IS NOT NULL) NOT VALID;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vm_poam_items_program_required' AND conrelid = 'vm_poam_items'::regclass) AND NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'vm_poam_items'::regclass AND attname = 'program_id' AND attnotnull) THEN
      ALTER TABLE vm_poam_items ADD CONSTRAINT vm_poam_items_program_required CHECK (program_id IS NOT NULL) NOT VALID;
    END IF;
  END
  $$;

  -- Assessment objectives (NIST SP 800-171A / 800-53A): the status, narrative and evidence links of one objective in one program.
  -- New tables, so program_id is NOT NULL from the start (no legacy rows to backfill) and the program key is inline.
  CREATE TABLE IF NOT EXISTS control_objectives (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL,
      program_id VARCHAR(64) NOT NULL,
      control_id VARCHAR(64) NOT NULL,
      objective_id VARCHAR(96) NOT NULL,
      status VARCHAR(16) NOT NULL DEFAULT 'NOT_STARTED',
      narrative TEXT NOT NULL DEFAULT '',
      linked_evidence_ids TEXT[] NOT NULL DEFAULT '{}',
      updated_by VARCHAR(255),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT unq_control_objectives_program_objective UNIQUE (tenant_id, program_id, objective_id),
      CONSTRAINT fk_control_objectives_program FOREIGN KEY (tenant_id, program_id) REFERENCES programs (tenant_id, id) ON DELETE CASCADE
  );
  -- The objective catalog revision the row was written against (NULL: written before the CMMC Assessment Guide objectives; see server/objectiveCatalogMigration.ts).
  ALTER TABLE control_objectives ADD COLUMN IF NOT EXISTS objective_catalog_rev VARCHAR(32);
  ALTER TABLE control_objectives DROP CONSTRAINT IF EXISTS control_objectives_status_check;
  ALTER TABLE control_objectives ADD CONSTRAINT control_objectives_status_check CHECK (status IN (${objectiveStatusList}));
  CREATE INDEX IF NOT EXISTS idx_control_objectives_control ON control_objectives (tenant_id, program_id, control_id);

  -- The narrative may hold CUI, so an event records only its SHA-256 and length, never the text.
  -- No foreign key to control_objectives or programs: the history outlives the row and its program.
  CREATE TABLE IF NOT EXISTS control_objective_events (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL,
      program_id VARCHAR(64) NOT NULL,
      control_id VARCHAR(64) NOT NULL,
      objective_id VARCHAR(96) NOT NULL,
      source VARCHAR(16) NOT NULL,
      actor VARCHAR(255) NOT NULL,
      actor_user_id VARCHAR(128),
      old_status VARCHAR(16),
      new_status VARCHAR(16) NOT NULL,
      narrative_changed BOOLEAN NOT NULL,
      old_narrative_sha256 CHAR(64),
      new_narrative_sha256 CHAR(64) NOT NULL,
      old_narrative_length INTEGER,
      new_narrative_length INTEGER NOT NULL,
      evidence_changed BOOLEAN NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT control_objective_events_sha_check CHECK ((old_narrative_sha256 IS NULL OR old_narrative_sha256 ~ '^[0-9a-f]{64}$') AND new_narrative_sha256 ~ '^[0-9a-f]{64}$'),
      CONSTRAINT control_objective_events_length_check CHECK ((old_narrative_length IS NULL OR old_narrative_length >= 0) AND new_narrative_length >= 0)
  );
  ALTER TABLE control_objective_events DROP CONSTRAINT IF EXISTS control_objective_events_source_check;
  ALTER TABLE control_objective_events ADD CONSTRAINT control_objective_events_source_check CHECK (source IN (${objectiveChangeSourceList}));
  CREATE INDEX IF NOT EXISTS idx_control_objective_events_objective ON control_objective_events (tenant_id, program_id, objective_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_control_objective_events_created ON control_objective_events (tenant_id, created_at);

  -- Program events (issues #21, #22): scoping and VM-target changes. Booleans and ids only, never a name or a note.
  -- No foreign key to programs: the history outlives the program. program_id is NOT NULL from creation (nothing to backfill).
  CREATE TABLE IF NOT EXISTS program_events (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL,
      program_id VARCHAR(64) NOT NULL,
      kind VARCHAR(32) NOT NULL,
      actor VARCHAR(255) NOT NULL,
      actor_user_id VARCHAR(128),
      old_value JSONB,
      new_value JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
  ALTER TABLE program_events DROP CONSTRAINT IF EXISTS program_events_kind_check;
  ALTER TABLE program_events ADD CONSTRAINT program_events_kind_check CHECK (kind IN ('scoping_set', 'scoping_changed', 'vm_target_set', 'vm_target_cleared', 'assets_changed', 'ssp_metadata_changed', 'stack_profile_changed'));
  CREATE INDEX IF NOT EXISTS idx_program_events_program ON program_events (tenant_id, program_id, created_at DESC);

  -- Boundary asset membership (issue #26): the assets a program declares inside its boundary. Assets stay tenant-wide
  -- (enclave_assets); one asset may belong to several programs. Ids only: never a host name, address or note.
  CREATE TABLE IF NOT EXISTS program_assets (
      tenant_id VARCHAR(64) NOT NULL,
      program_id VARCHAR(64) NOT NULL,
      asset_id VARCHAR(64) NOT NULL,
      added_by VARCHAR(255),
      added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT pk_program_assets PRIMARY KEY (tenant_id, program_id, asset_id),
      CONSTRAINT fk_program_assets_program FOREIGN KEY (tenant_id, program_id) REFERENCES programs (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT fk_program_assets_asset FOREIGN KEY (tenant_id, asset_id) REFERENCES enclave_assets (tenant_id, id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_program_assets_asset ON program_assets (tenant_id, asset_id);

  -- Password history (IA.L2-3.5.8, issue #162): bcrypt hashes of a local account's previous passwords. Global identity data
  -- like local_users (no tenant_id, no row security), removed with the account. Never a password, only a hash.
  CREATE TABLE IF NOT EXISTS local_user_password_history (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      user_id VARCHAR(64) NOT NULL,
      password_hash VARCHAR(100) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT fk_local_user_password_history_user FOREIGN KEY (user_id) REFERENCES local_users (id) ON DELETE CASCADE,
      CONSTRAINT local_user_password_history_hash_check CHECK (password_hash ~ '^[$]2[aby][$][0-9]{2}[$]')
  );
  CREATE INDEX IF NOT EXISTS idx_local_user_password_history_user ON local_user_password_history (user_id, id DESC);

  -- Server-side sessions (AC.L2-3.1.10 / 3.1.11, issue #163): one row per signed token, keyed by the token's random sid,
  -- so a sign-out and an idle timeout can end a session before the token expires. Global identity data like local_users
  -- (no tenant_id, no row security), removed with the account. Never the token itself, only its random sid.
  CREATE TABLE IF NOT EXISTS local_sessions (
      sid VARCHAR(64) PRIMARY KEY,
      user_id VARCHAR(64) NOT NULL,
      issued_at TIMESTAMPTZ NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      revoked_at TIMESTAMPTZ,
      revoke_reason VARCHAR(32),
      mfa_verified BOOLEAN NOT NULL DEFAULT FALSE,
      CONSTRAINT fk_local_sessions_user FOREIGN KEY (user_id) REFERENCES local_users (id) ON DELETE CASCADE,
      CONSTRAINT local_sessions_sid_check CHECK (sid ~ '^[A-Za-z0-9_-]{16,64}$'),
      CONSTRAINT local_sessions_reason_check CHECK (revoke_reason IS NULL OR revoke_reason IN ('signed_out', 'idle', 'mfa_required', 'admin')),
      CONSTRAINT local_sessions_revoked_check CHECK ((revoked_at IS NULL) = (revoke_reason IS NULL))
  );
  CREATE INDEX IF NOT EXISTS idx_local_sessions_user ON local_sessions (user_id);
  CREATE INDEX IF NOT EXISTS idx_local_sessions_expires ON local_sessions (expires_at);

  -- Account events (issue #40): an append-only trail of security-relevant changes to local accounts (password and MFA
  -- changes, disable / enable, role changes, sign-out). Global like local_users (no tenant column, no row security):
  -- scope_tenant_id only names the tenant a role change applied to. No foreign key: the trail outlives the account.
  -- The details column holds ids and codes only; the check refuses anything containing an '@' (an email address).
  CREATE TABLE IF NOT EXISTS local_account_events (
      id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      actor_kind VARCHAR(8) NOT NULL,
      actor_user_id VARCHAR(64),
      target_user_id VARCHAR(64) NOT NULL,
      action VARCHAR(40) NOT NULL,
      scope_tenant_id VARCHAR(64),
      details JSONB NOT NULL DEFAULT '{}'::jsonb,
      CONSTRAINT local_account_events_actor_check CHECK (actor_kind IN ('user', 'admin', 'cli', 'system')),
      CONSTRAINT local_account_events_action_check CHECK (action IN ('password_changed', 'password_reset', 'mfa_enrolled', 'mfa_reset', 'recovery_codes_regenerated', 'account_disabled', 'account_enabled', 'role_changed', 'member_removed', 'signed_out', 'session_revoked', 'step_up_failed', 'system_use_acknowledged', 'system_use_notice_updated', 'vm_token_created', 'vm_token_revoked', 'membership_updated', 'announcement_posted', 'announcement_withdrawn', 'tenant_suspended', 'tenant_reactivated')),
      CONSTRAINT local_account_events_details_check CHECK (jsonb_typeof(details) = 'object' AND octet_length(details::text) <= 2048 AND position('@' in details::text) = 0)
  );
  CREATE INDEX IF NOT EXISTS idx_local_account_events_at ON local_account_events (id DESC);
  CREATE INDEX IF NOT EXISTS idx_local_account_events_target ON local_account_events (target_user_id, id DESC);

  -- Append-only guard: UPDATE is always refused; DELETE only inside the retention sweep, which sets
  -- app.account_event_retention for its own transaction. TRUNCATE is refused outright. This guards against application
  -- bugs; the table owner can still drop the trigger.
  CREATE OR REPLACE FUNCTION local_account_events_guard() RETURNS trigger AS $$
  BEGIN
    IF TG_OP = 'DELETE' AND current_setting('app.account_event_retention', true) = 'on' THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'local_account_events is append-only' USING ERRCODE = '42501';
  END;
  $$ LANGUAGE plpgsql;
  DROP TRIGGER IF EXISTS trg_local_account_events_guard ON local_account_events;
  CREATE TRIGGER trg_local_account_events_guard BEFORE UPDATE OR DELETE ON local_account_events
      FOR EACH ROW EXECUTE FUNCTION local_account_events_guard();
  DROP TRIGGER IF EXISTS trg_local_account_events_no_truncate ON local_account_events;
  CREATE TRIGGER trg_local_account_events_no_truncate BEFORE TRUNCATE ON local_account_events
      FOR EACH STATEMENT EXECUTE FUNCTION local_account_events_guard();

  -- The action list grows with the product (issues #256, #214, #258, #260 and #416 added the system use notice, service token, membership update, announcement and organization suspension actions): replace the check on an existing database.
  -- It runs only while the stored check lacks the newest action, so the trail is read once, not at every start.
  DO $$
  BEGIN
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
       WHERE conrelid = 'local_account_events'::regclass AND conname = 'local_account_events_action_check'
         AND pg_get_constraintdef(oid) LIKE '%tenant_reactivated%'
    ) THEN
      ALTER TABLE local_account_events DROP CONSTRAINT IF EXISTS local_account_events_action_check;
      ALTER TABLE local_account_events ADD CONSTRAINT local_account_events_action_check CHECK (action IN ('password_changed', 'password_reset', 'mfa_enrolled', 'mfa_reset', 'recovery_codes_regenerated', 'account_disabled', 'account_enabled', 'role_changed', 'member_removed', 'signed_out', 'session_revoked', 'step_up_failed', 'system_use_acknowledged', 'system_use_notice_updated', 'vm_token_created', 'vm_token_revoked', 'membership_updated', 'announcement_posted', 'announcement_withdrawn', 'tenant_suspended', 'tenant_reactivated'));
    END IF;
  END $$;

  -- Dormant accounts (IA.L2-3.5.6, issue #257): why and when an account was disabled, and when its inactivity clock last restarted.
  -- dormancy_reset_at defaults to the time the column is added, so existing accounts get a full grace period after the upgrade.
  ALTER TABLE local_users ADD COLUMN IF NOT EXISTS disabled_reason VARCHAR(16);
  ALTER TABLE local_users ADD COLUMN IF NOT EXISTS disabled_at TIMESTAMPTZ;
  ALTER TABLE local_users ADD COLUMN IF NOT EXISTS dormancy_reset_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
  ALTER TABLE local_users DROP CONSTRAINT IF EXISTS local_users_disabled_reason_check;
  ALTER TABLE local_users ADD CONSTRAINT local_users_disabled_reason_check CHECK (disabled_reason IS NULL OR disabled_reason IN ('admin', 'dormant'));

  -- System use notification (issue #256): the notice shown before sign-in, one platform-wide row (id is pinned to 1). Global like
  -- platform_setup (no tenant column, no row security): it must be readable before anyone signs in. No row means off. The text is public by
  -- design but is never logged; account events carry only the version.
  CREATE TABLE IF NOT EXISTS platform_system_use_notice (
      id INTEGER PRIMARY KEY DEFAULT 1,
      enabled BOOLEAN NOT NULL DEFAULT FALSE,
      notice_text TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_by_user_id VARCHAR(64),
      CONSTRAINT platform_system_use_notice_singleton CHECK (id = 1),
      CONSTRAINT platform_system_use_notice_text_check CHECK (char_length(notice_text) BETWEEN 1 AND 4000)
  );

  -- Platform announcements (issue #260): short messages a platform administrator posts to every user of every tenant. Global like
  -- platform_system_use_notice (no tenant column, no row security). Plain text, shown to all users, so never CUI; the text is never logged
  -- and account events carry only the announcement id. A withdrawn row is kept (withdrawn_at); at most 5 are active, enforced by the application.
  CREATE TABLE IF NOT EXISTS platform_announcements (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      title VARCHAR(120) NOT NULL,
      body TEXT NOT NULL,
      severity VARCHAR(8) NOT NULL DEFAULT 'info',
      expires_at TIMESTAMPTZ,
      created_by_user_id VARCHAR(64) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      withdrawn_at TIMESTAMPTZ,
      withdrawn_by_user_id VARCHAR(64),
      CONSTRAINT platform_announcements_title_check CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
      CONSTRAINT platform_announcements_body_check CHECK (char_length(body) BETWEEN 1 AND 2000),
      CONSTRAINT platform_announcements_severity_check CHECK (severity IN ('info', 'warning')),
      CONSTRAINT platform_announcements_window_check CHECK (expires_at IS NULL OR expires_at > created_at),
      CONSTRAINT platform_announcements_withdrawn_check CHECK ((withdrawn_at IS NULL) = (withdrawn_by_user_id IS NULL))
  );
  CREATE INDEX IF NOT EXISTS idx_platform_announcements_active ON platform_announcements (created_at DESC) WHERE withdrawn_at IS NULL;

  -- What a user has read of the release notes and announcements (issue #260): per user, so it follows them across tenants and browsers.
  -- Global like local_sessions (keyed by the account, not tenant data); gone with the account.
  CREATE TABLE IF NOT EXISTS user_notice_reads (
      user_id VARCHAR(64) NOT NULL,
      kind VARCHAR(16) NOT NULL,
      ref VARCHAR(64) NOT NULL,
      read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT pk_user_notice_reads PRIMARY KEY (user_id, kind, ref),
      CONSTRAINT fk_user_notice_reads_user FOREIGN KEY (user_id) REFERENCES local_users (id) ON DELETE CASCADE,
      CONSTRAINT user_notice_reads_kind_check CHECK (kind IN ('release', 'announcement')),
      CONSTRAINT user_notice_reads_ref_check CHECK (ref ~ '^[A-Za-z0-9._-]{1,64}$')
  );

  -- SSP metadata (issue #84): one row per program holding the SSP text fields (system name, environment, boundary and cloud
  -- service providers). The text is CUI: it is never logged and never written to program_events (digests only). Keys, value type and size
  -- are pinned by the CHECK below. Not backfilled: no row means the browser copy has not been uploaded yet.
  CREATE TABLE IF NOT EXISTS program_ssp_metadata (
      tenant_id VARCHAR(64) NOT NULL,
      program_id VARCHAR(64) NOT NULL,
      metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_by VARCHAR(255),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT pk_program_ssp_metadata PRIMARY KEY (tenant_id, program_id),
      CONSTRAINT fk_program_ssp_metadata_program FOREIGN KEY (tenant_id, program_id) REFERENCES programs (tenant_id, id) ON DELETE CASCADE
  );
  ALTER TABLE program_ssp_metadata DROP CONSTRAINT IF EXISTS program_ssp_metadata_shape_check;
  ALTER TABLE program_ssp_metadata ADD CONSTRAINT program_ssp_metadata_shape_check CHECK (jsonb_typeof(metadata) = 'object' AND (metadata - ARRAY[${sspMetadataFieldList}]) = '{}'::jsonb AND NOT jsonb_path_exists(metadata, '$.* ? (@.type() != "string")') AND octet_length(metadata::text) <= ${SSP_METADATA_MAX_BYTES});

  -- Per-user default program: the program a user lands in when no program is chosen in the browser. Preference only (one row per user and
  -- tenant, ids only); the programs.is_default flag stays the organization fallback. No foreign key to tenant_users: a platform admin may
  -- have no membership row, so removing a member deletes the row in code instead.
  CREATE TABLE IF NOT EXISTS user_program_defaults (
      tenant_id VARCHAR(64) NOT NULL,
      user_id VARCHAR(128) NOT NULL,
      program_id VARCHAR(64) NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT pk_user_program_defaults PRIMARY KEY (tenant_id, user_id),
      CONSTRAINT fk_user_program_defaults_program FOREIGN KEY (tenant_id, program_id) REFERENCES programs (tenant_id, id) ON DELETE CASCADE
  );

  -- Software inventory (CM.L2-3.4.1 / 3.4.8, issue #229): manual entries, tenant-wide like enclave_assets. Name, vendor and notes may be CUI: never logged.
  CREATE TABLE IF NOT EXISTS software_items (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL,
      name VARCHAR(255) NOT NULL,
      version VARCHAR(128) NOT NULL DEFAULT '',
      vendor VARCHAR(255) NOT NULL DEFAULT '',
      approved BOOLEAN,
      asset_id VARCHAR(64),
      notes TEXT NOT NULL DEFAULT '',
      created_by VARCHAR(255),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_by VARCHAR(255),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT software_items_name_check CHECK (length(btrim(name)) > 0),
      CONSTRAINT fk_software_items_asset FOREIGN KEY (tenant_id, asset_id) REFERENCES enclave_assets (tenant_id, id) ON DELETE SET NULL (asset_id)
  );
  CREATE INDEX IF NOT EXISTS idx_software_items_tenant ON software_items (tenant_id, lower(name));
  CREATE INDEX IF NOT EXISTS idx_software_items_asset ON software_items (tenant_id, asset_id);

  -- Vulnerability POA&M item edits and history (#295, #297). The worker completes an item a later scan confirmed fixed; a person edits one.
  -- auto_complete goes FALSE when a person reopens an item. Events carry statuses, dates, flags, digests and ids: never the owner or mitigation text.
  -- No foreign key: the history outlives the item and the program (like program_events). program_id is NOT NULL from creation (nothing to backfill).
  ALTER TABLE vm_poam_items ADD COLUMN IF NOT EXISTS updated_by VARCHAR(255);
  ALTER TABLE vm_poam_items ADD COLUMN IF NOT EXISTS status_changed_by VARCHAR(255);
  ALTER TABLE vm_poam_items ADD COLUMN IF NOT EXISTS status_changed_at TIMESTAMPTZ;
  ALTER TABLE vm_poam_items ADD COLUMN IF NOT EXISTS auto_complete BOOLEAN NOT NULL DEFAULT TRUE;
  CREATE TABLE IF NOT EXISTS vm_poam_item_events (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL,
      program_id VARCHAR(64) NOT NULL,
      item_id VARCHAR(64) NOT NULL,
      source VARCHAR(16) NOT NULL,
      actor VARCHAR(255) NOT NULL,
      actor_user_id VARCHAR(128),
      run_id VARCHAR(64),
      old_status VARCHAR(16),
      new_status VARCHAR(16) NOT NULL,
      old_scheduled_completion DATE,
      new_scheduled_completion DATE,
      owner_changed BOOLEAN NOT NULL DEFAULT FALSE,
      new_owner_sha256 VARCHAR(64),
      new_owner_length INTEGER,
      mitigation_changed BOOLEAN NOT NULL DEFAULT FALSE,
      new_mitigation_sha256 VARCHAR(64),
      new_mitigation_length INTEGER,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT vm_poam_item_events_source_check CHECK (source IN ('human', 'system')),
      CONSTRAINT vm_poam_item_events_status_check CHECK (new_status IN (${vmPoamStatusList}) AND (old_status IS NULL OR old_status IN (${vmPoamStatusList}))),
      CONSTRAINT vm_poam_item_events_sha_check CHECK ((new_owner_sha256 IS NULL OR new_owner_sha256 ~ '^[0-9a-f]{64}$') AND (new_mitigation_sha256 IS NULL OR new_mitigation_sha256 ~ '^[0-9a-f]{64}$')),
      CONSTRAINT vm_poam_item_events_system_check CHECK (source = 'human' OR (actor = 'system:vm-worker' AND actor_user_id IS NULL))
  );
  CREATE INDEX IF NOT EXISTS idx_vm_poam_item_events_item ON vm_poam_item_events (tenant_id, program_id, item_id, created_at DESC);

  -- POA&M milestones and stable item numbers (#304, #305). Every change is additive (a new column that is nullable or has a default, a new
  -- CHECK on the new column only, a new index): an image from before this release still starts against the upgraded database, ignores the columns
  -- (it reads the item with SELECT p.*) and inserts items without them (milestones defaults to [], item_number to NULL).
  -- Milestones are one JSON list per item; the descriptions are user text and may be CUI: events record the count, the completed count and a digest.
  ALTER TABLE vm_poam_items ADD COLUMN IF NOT EXISTS milestones JSONB NOT NULL DEFAULT '[]'::jsonb;
  ALTER TABLE vm_poam_items ADD COLUMN IF NOT EXISTS item_number INTEGER;
  ALTER TABLE vm_poam_item_events ADD COLUMN IF NOT EXISTS milestones_changed BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE vm_poam_item_events ADD COLUMN IF NOT EXISTS new_milestone_count INTEGER;
  ALTER TABLE vm_poam_item_events ADD COLUMN IF NOT EXISTS new_milestones_completed INTEGER;
  ALTER TABLE vm_poam_item_events ADD COLUMN IF NOT EXISTS new_milestones_sha256 VARCHAR(64);
  -- The checks are added once (a re-run finds them and skips), so a boot does not scan the table again.
  DO $$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vm_poam_items_milestones_check' AND conrelid = 'vm_poam_items'::regclass) THEN
      ALTER TABLE vm_poam_items ADD CONSTRAINT vm_poam_items_milestones_check CHECK (jsonb_typeof(milestones) = 'array' AND jsonb_array_length(milestones) <= ${POAM_MILESTONES_MAX} AND octet_length(milestones::text) <= ${POAM_MILESTONES_MAX_BYTES});
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vm_poam_items_item_number_check' AND conrelid = 'vm_poam_items'::regclass) THEN
      ALTER TABLE vm_poam_items ADD CONSTRAINT vm_poam_items_item_number_check CHECK (item_number IS NULL OR item_number > 0);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vm_poam_item_events_milestones_check' AND conrelid = 'vm_poam_item_events'::regclass) THEN
      ALTER TABLE vm_poam_item_events ADD CONSTRAINT vm_poam_item_events_milestones_check CHECK ((new_milestones_sha256 IS NULL OR new_milestones_sha256 ~ '^[0-9a-f]{64}$') AND (new_milestone_count IS NULL OR new_milestone_count >= 0) AND (new_milestones_completed IS NULL OR new_milestones_completed >= 0));
    END IF;
  END
  $$;
  -- Item numbers (#305): a stored per-program sequence, so completing an item never renumbers the later ones in an export. Assigned when the item
  -- is created (the largest number of the tenant and program + 1, under an advisory lock; server/vm/findingsStore.ts insertPoamItems). The existing
  -- items are numbered once, oldest first per tenant and program. The probe and the UPDATE have to lift FORCE (with no tenant context FORCE hides
  -- every row, so nothing would be found or numbered); the column comment marks the fix as done, so it runs once, and FORCE is set again
  -- (a harmless early set on a fresh database, which the RLS step repeats). An item with no program yet stays unnumbered until it has one and
  -- an older image's item stays unnumbered too: the exports number those after the stored ones (src/data/reports/vmPoamView.ts). updated_at is not touched.
  DO $$
  BEGIN
    IF col_description('vm_poam_items'::regclass, (SELECT attnum FROM pg_attribute WHERE attrelid = 'vm_poam_items'::regclass AND attname = 'item_number' AND NOT attisdropped))
       IS DISTINCT FROM 'Stable per-program number (#305); backfilled once, oldest first' THEN
      ALTER TABLE vm_poam_items NO FORCE ROW LEVEL SECURITY;
      UPDATE vm_poam_items p SET item_number = n.rn
        FROM (
          SELECT u.id, COALESCE(m.mx, 0) + ROW_NUMBER() OVER (PARTITION BY u.tenant_id, u.program_id ORDER BY u.created_at, u.id) AS rn
            FROM vm_poam_items u
            LEFT JOIN (SELECT tenant_id, program_id, MAX(item_number) AS mx FROM vm_poam_items WHERE item_number IS NOT NULL GROUP BY tenant_id, program_id) m
              ON m.tenant_id = u.tenant_id AND m.program_id = u.program_id
           WHERE u.item_number IS NULL AND u.program_id IS NOT NULL
        ) n
       WHERE p.id = n.id;
      ALTER TABLE vm_poam_items FORCE ROW LEVEL SECURITY;
      COMMENT ON COLUMN vm_poam_items.item_number IS 'Stable per-program number (#305); backfilled once, oldest first';
    END IF;
  END
  $$;
  CREATE UNIQUE INDEX IF NOT EXISTS unq_vm_poam_items_number ON vm_poam_items (tenant_id, program_id, item_number);

  -- Control POA&M entries (#304): the owner, scheduled completion, required resources, plan and milestones of one control in one program. Keyed by
  -- control id (never by weakness id, which shifts with the controls' statuses). Only what a person recorded: the weakness text stays generated
  -- from the control. The text columns may be CUI: never logged, history holds digests and lengths only. A control that becomes Met keeps its row
  -- and prints no entry. Cascades with the program (like its control answers); the history has no foreign key and outlives it.
  CREATE TABLE IF NOT EXISTS control_poam_entries (
      tenant_id VARCHAR(64) NOT NULL,
      program_id VARCHAR(64) NOT NULL,
      control_id VARCHAR(64) NOT NULL,
      owner VARCHAR(255) NOT NULL DEFAULT '',
      scheduled_completion DATE,
      required_resources TEXT NOT NULL DEFAULT '',
      plan TEXT NOT NULL DEFAULT '',
      milestones JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_by VARCHAR(255),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_by VARCHAR(255),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT pk_control_poam_entries PRIMARY KEY (tenant_id, program_id, control_id),
      CONSTRAINT fk_control_poam_entries_program FOREIGN KEY (tenant_id, program_id) REFERENCES programs (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT control_poam_entries_text_check CHECK (length(owner) <= ${CONTROL_POAM_OWNER_MAX} AND length(required_resources) <= ${CONTROL_POAM_RESOURCES_MAX} AND length(plan) <= ${CONTROL_POAM_PLAN_MAX}),
      CONSTRAINT control_poam_entries_date_check CHECK (scheduled_completion IS NULL OR scheduled_completion BETWEEN DATE '${VM_POAM_DATE_MIN}' AND DATE '${VM_POAM_DATE_MAX}'),
      CONSTRAINT control_poam_entries_milestones_check CHECK (jsonb_typeof(milestones) = 'array' AND jsonb_array_length(milestones) <= ${POAM_MILESTONES_MAX} AND octet_length(milestones::text) <= ${POAM_MILESTONES_MAX_BYTES})
  );
  CREATE TABLE IF NOT EXISTS control_poam_events (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL,
      program_id VARCHAR(64) NOT NULL,
      control_id VARCHAR(64) NOT NULL,
      actor VARCHAR(255) NOT NULL,
      actor_user_id VARCHAR(128),
      control_status VARCHAR(32),
      old_scheduled_completion DATE,
      new_scheduled_completion DATE,
      owner_changed BOOLEAN NOT NULL DEFAULT FALSE,
      new_owner_sha256 VARCHAR(64),
      new_owner_length INTEGER,
      resources_changed BOOLEAN NOT NULL DEFAULT FALSE,
      new_resources_sha256 VARCHAR(64),
      new_resources_length INTEGER,
      plan_changed BOOLEAN NOT NULL DEFAULT FALSE,
      new_plan_sha256 VARCHAR(64),
      new_plan_length INTEGER,
      milestones_changed BOOLEAN NOT NULL DEFAULT FALSE,
      new_milestone_count INTEGER,
      new_milestones_completed INTEGER,
      new_milestones_sha256 VARCHAR(64),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT control_poam_events_sha_check CHECK (
        (new_owner_sha256 IS NULL OR new_owner_sha256 ~ '^[0-9a-f]{64}$') AND (new_resources_sha256 IS NULL OR new_resources_sha256 ~ '^[0-9a-f]{64}$')
        AND (new_plan_sha256 IS NULL OR new_plan_sha256 ~ '^[0-9a-f]{64}$') AND (new_milestones_sha256 IS NULL OR new_milestones_sha256 ~ '^[0-9a-f]{64}$'))
  );
  CREATE INDEX IF NOT EXISTS idx_control_poam_events_control ON control_poam_events (tenant_id, program_id, control_id, created_at DESC);
  -- SSP profile and section reviews (issues #238, #241, #242, #246). The profile holds the structured SSP fields (categorization, system
  -- identifier, roles, maintenance); it may be CUI: never logged, history holds digests only. The CHECK pins type and size only (keys are
  -- validated by the application), so a later image may add profile keys without making this one fail to start.
  CREATE TABLE IF NOT EXISTS program_ssp_profile (
      tenant_id VARCHAR(64) NOT NULL,
      program_id VARCHAR(64) NOT NULL,
      profile JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_by VARCHAR(255),
      updated_by_user_id VARCHAR(128),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT pk_program_ssp_profile PRIMARY KEY (tenant_id, program_id),
      CONSTRAINT fk_program_ssp_profile_program FOREIGN KEY (tenant_id, program_id) REFERENCES programs (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT program_ssp_profile_shape_check CHECK (jsonb_typeof(profile) = 'object' AND octet_length(profile::text) <= 262144)
  );
  -- Append-only sign-offs: who (server user id, never the request body), when, and the SHA-256 of the section's saved content.
  CREATE TABLE IF NOT EXISTS program_ssp_section_reviews (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL,
      program_id VARCHAR(64) NOT NULL,
      section_id VARCHAR(32) NOT NULL,
      action VARCHAR(16) NOT NULL DEFAULT 'signed_off',
      content_sha256 VARCHAR(64) NOT NULL,
      reviewer_user_id VARCHAR(128) NOT NULL,
      reviewer_name VARCHAR(255) NOT NULL,
      reviewer_role VARCHAR(32) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT fk_program_ssp_section_reviews_program FOREIGN KEY (tenant_id, program_id) REFERENCES programs (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT program_ssp_section_reviews_action_check CHECK (action IN ('signed_off', 'withdrawn')),
      CONSTRAINT program_ssp_section_reviews_sha_check CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
      CONSTRAINT program_ssp_section_reviews_section_check CHECK (section_id ~ '^[a-z][a-z0-9_]{0,31}$')
  );
  CREATE INDEX IF NOT EXISTS idx_program_ssp_section_reviews_section ON program_ssp_section_reviews (tenant_id, program_id, section_id, created_at DESC);
  CREATE OR REPLACE FUNCTION program_ssp_section_reviews_guard() RETURNS trigger AS $$
  BEGIN
    RAISE EXCEPTION 'program_ssp_section_reviews is append-only' USING ERRCODE = '42501';
  END;
  $$ LANGUAGE plpgsql;
  DROP TRIGGER IF EXISTS trg_program_ssp_section_reviews_guard ON program_ssp_section_reviews;
  CREATE TRIGGER trg_program_ssp_section_reviews_guard BEFORE UPDATE ON program_ssp_section_reviews
      FOR EACH ROW EXECUTE FUNCTION program_ssp_section_reviews_guard();
  DROP TRIGGER IF EXISTS trg_program_ssp_section_reviews_no_truncate ON program_ssp_section_reviews;
  CREATE TRIGGER trg_program_ssp_section_reviews_no_truncate BEFORE TRUNCATE ON program_ssp_section_reviews
      FOR EACH STATEMENT EXECUTE FUNCTION program_ssp_section_reviews_guard();
  -- Tools and services register (#239, #247, #249) and vendors / external service providers (#248): tenant-wide like enclave_assets.
  -- Names, vendors, missions, services and notes may be CUI: never logged; history holds digests. Every CHECK is inline (never dropped and re-added at start:
  -- the enum columns are pattern checks and the application validates the exact lists, so a later image may add a value and an older one still starts).
  CREATE TABLE IF NOT EXISTS inventory_vendors (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL,
      name VARCHAR(255) NOT NULL,
      kind VARCHAR(16) NOT NULL DEFAULT 'VENDOR',
      services TEXT NOT NULL DEFAULT '',
      contract_start DATE,
      contract_end DATE,
      renewal_date DATE,
      fedramp_status VARCHAR(24) NOT NULL DEFAULT 'UNKNOWN',
      fedramp_reference VARCHAR(128) NOT NULL DEFAULT '',
      fedramp_verified_on DATE,
      crm_on_file BOOLEAN,
      last_review_date DATE,
      notes TEXT NOT NULL DEFAULT '',
      created_by VARCHAR(255),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_by VARCHAR(255),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT unq_inventory_vendors_tenant_id UNIQUE (tenant_id, id),
      CONSTRAINT inventory_vendors_name_check CHECK (length(btrim(name)) > 0),
      CONSTRAINT inventory_vendors_enum_check CHECK (kind ~ '^[A-Z][A-Z_]{0,15}$' AND fedramp_status ~ '^[A-Z][A-Z_]{0,23}$'),
      CONSTRAINT inventory_vendors_contract_check CHECK (contract_end IS NULL OR contract_start IS NULL OR contract_end >= contract_start)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS unq_inventory_vendors_name ON inventory_vendors (tenant_id, lower(name));

  CREATE TABLE IF NOT EXISTS inventory_tools (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL,
      name VARCHAR(255) NOT NULL,
      vendor_name VARCHAR(255) NOT NULL DEFAULT '',
      vendor_id VARCHAR(64),
      mission VARCHAR(1000) NOT NULL DEFAULT '',
      tool_type VARCHAR(32),
      deployment VARCHAR(16),
      asset_category VARCHAR(32),
      fedramp_status VARCHAR(24) NOT NULL DEFAULT 'UNKNOWN',
      fedramp_verified_on DATE,
      crm_on_file BOOLEAN,
      end_users INTEGER,
      privileged_users INTEGER,
      recovery_rank INTEGER,
      annual_cost_cents BIGINT,
      renewal_date DATE,
      origin VARCHAR(16) NOT NULL DEFAULT 'MANUAL',
      seed_key VARCHAR(96),
      notes TEXT NOT NULL DEFAULT '',
      created_by VARCHAR(255),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_by VARCHAR(255),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT unq_inventory_tools_tenant_id UNIQUE (tenant_id, id),
      CONSTRAINT fk_inventory_tools_vendor FOREIGN KEY (tenant_id, vendor_id) REFERENCES inventory_vendors (tenant_id, id) ON DELETE SET NULL (vendor_id),
      CONSTRAINT inventory_tools_name_check CHECK (length(btrim(name)) > 0),
      CONSTRAINT inventory_tools_enum_check CHECK ((tool_type IS NULL OR tool_type ~ '^[A-Z][A-Z0-9_]{0,31}$') AND (deployment IS NULL OR deployment ~ '^[A-Z][A-Z_]{0,15}$') AND (asset_category IS NULL OR asset_category ~ '^[A-Z][A-Z_]{0,31}$') AND fedramp_status ~ '^[A-Z][A-Z_]{0,23}$' AND origin ~ '^[A-Z]{1,16}$'),
      CONSTRAINT inventory_tools_counts_check CHECK ((end_users IS NULL OR end_users BETWEEN 0 AND 10000000) AND (privileged_users IS NULL OR privileged_users BETWEEN 0 AND 10000000)),
      CONSTRAINT inventory_tools_rank_check CHECK (recovery_rank IS NULL OR recovery_rank BETWEEN 1 AND 100000),
      CONSTRAINT inventory_tools_cost_check CHECK (annual_cost_cents IS NULL OR annual_cost_cents BETWEEN 0 AND 100000000000),
      CONSTRAINT inventory_tools_seed_check CHECK (seed_key IS NULL OR seed_key ~ '^(survey|catalog):[A-Za-z0-9_.-]{1,80}$')
  );
  CREATE UNIQUE INDEX IF NOT EXISTS unq_inventory_tools_name ON inventory_tools (tenant_id, lower(name));
  CREATE UNIQUE INDEX IF NOT EXISTS unq_inventory_tools_seed ON inventory_tools (tenant_id, seed_key) WHERE seed_key IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS unq_inventory_tools_rank ON inventory_tools (tenant_id, recovery_rank) WHERE recovery_rank IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_inventory_tools_vendor ON inventory_tools (tenant_id, vendor_id);

  -- Register history: ids, field names, enum values, dates and digests only (never a name, mission, note or cost value). Append-only; DELETE stays allowed (a later retention sweep).
  CREATE TABLE IF NOT EXISTS inventory_events (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL,
      entity_kind VARCHAR(16) NOT NULL,
      entity_id VARCHAR(64),
      action VARCHAR(32) NOT NULL,
      actor VARCHAR(255) NOT NULL,
      actor_user_id VARCHAR(128),
      fields JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT inventory_events_shape_check CHECK (entity_kind ~ '^[a-z][a-z_]{0,15}$' AND action ~ '^[a-z][a-z_]{0,31}$' AND jsonb_typeof(fields) = 'object' AND octet_length(fields::text) <= 16384)
  );
  CREATE INDEX IF NOT EXISTS idx_inventory_events_entity ON inventory_events (tenant_id, entity_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_inventory_events_created ON inventory_events (tenant_id, created_at DESC);

  -- Program side: boundary membership (ids only; none declared = the whole register), control links, data inventory (#243), vendor documents.
  CREATE TABLE IF NOT EXISTS program_tools (
      tenant_id VARCHAR(64) NOT NULL,
      program_id VARCHAR(64) NOT NULL,
      tool_id VARCHAR(64) NOT NULL,
      added_by VARCHAR(255),
      added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT pk_program_tools PRIMARY KEY (tenant_id, program_id, tool_id),
      CONSTRAINT fk_program_tools_program FOREIGN KEY (tenant_id, program_id) REFERENCES programs (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT fk_program_tools_tool FOREIGN KEY (tenant_id, tool_id) REFERENCES inventory_tools (tenant_id, id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_program_tools_tool ON program_tools (tenant_id, tool_id);

  CREATE TABLE IF NOT EXISTS program_tool_controls (
      tenant_id VARCHAR(64) NOT NULL,
      program_id VARCHAR(64) NOT NULL,
      tool_id VARCHAR(64) NOT NULL,
      control_id VARCHAR(64) NOT NULL,
      evidence_source BOOLEAN NOT NULL DEFAULT FALSE,
      linked_by VARCHAR(255),
      linked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT pk_program_tool_controls PRIMARY KEY (tenant_id, program_id, tool_id, control_id),
      CONSTRAINT fk_program_tool_controls_program FOREIGN KEY (tenant_id, program_id) REFERENCES programs (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT fk_program_tool_controls_tool FOREIGN KEY (tenant_id, tool_id) REFERENCES inventory_tools (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT program_tool_controls_control_check CHECK (control_id ~ '^[A-Za-z0-9._-]{1,64}$')
  );
  CREATE INDEX IF NOT EXISTS idx_program_tool_controls_control ON program_tool_controls (tenant_id, program_id, control_id);

  -- The data inventory of a program (#243): the FCI answer, the CUI categories it handles (ids of the shipped CUI Registry; the application validates them) and the tools that store, process or transmit each.
  CREATE TABLE IF NOT EXISTS program_data_inventory (
      tenant_id VARCHAR(64) NOT NULL,
      program_id VARCHAR(64) NOT NULL,
      handles_fci BOOLEAN,
      updated_by VARCHAR(255),
      updated_by_user_id VARCHAR(128),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT pk_program_data_inventory PRIMARY KEY (tenant_id, program_id),
      CONSTRAINT fk_program_data_inventory_program FOREIGN KEY (tenant_id, program_id) REFERENCES programs (tenant_id, id) ON DELETE CASCADE
  );
  ALTER TABLE program_data_inventory ADD COLUMN IF NOT EXISTS handles_itar BOOLEAN;
  ALTER TABLE program_data_inventory ADD COLUMN IF NOT EXISTS handles_ear BOOLEAN;
  CREATE TABLE IF NOT EXISTS program_cui_categories (
      tenant_id VARCHAR(64) NOT NULL,
      program_id VARCHAR(64) NOT NULL,
      category_id VARCHAR(48) NOT NULL,
      added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT pk_program_cui_categories PRIMARY KEY (tenant_id, program_id, category_id),
      CONSTRAINT fk_program_cui_categories_inventory FOREIGN KEY (tenant_id, program_id) REFERENCES program_data_inventory (tenant_id, program_id) ON DELETE CASCADE,
      CONSTRAINT program_cui_categories_id_check CHECK (category_id ~ '^[A-Z][A-Z0-9_-]{0,47}$')
  );
  CREATE TABLE IF NOT EXISTS program_cui_category_tools (
      tenant_id VARCHAR(64) NOT NULL,
      program_id VARCHAR(64) NOT NULL,
      category_id VARCHAR(48) NOT NULL,
      tool_id VARCHAR(64) NOT NULL,
      stores BOOLEAN NOT NULL DEFAULT FALSE,
      processes BOOLEAN NOT NULL DEFAULT FALSE,
      transmits BOOLEAN NOT NULL DEFAULT FALSE,
      CONSTRAINT pk_program_cui_category_tools PRIMARY KEY (tenant_id, program_id, category_id, tool_id),
      CONSTRAINT fk_program_cui_category_tools_category FOREIGN KEY (tenant_id, program_id, category_id) REFERENCES program_cui_categories (tenant_id, program_id, category_id) ON DELETE CASCADE,
      CONSTRAINT fk_program_cui_category_tools_tool FOREIGN KEY (tenant_id, tool_id) REFERENCES inventory_tools (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT program_cui_category_tools_role_check CHECK (stores OR processes OR transmits)
  );
  CREATE INDEX IF NOT EXISTS idx_program_cui_category_tools_tool ON program_cui_category_tools (tenant_id, tool_id);

  -- A vendor's CRM / SRM / contract in this program: an evidence id of the same program (checked by the server; no foreign key, like control_objectives.linked_evidence_ids).
  CREATE TABLE IF NOT EXISTS program_vendor_documents (
      tenant_id VARCHAR(64) NOT NULL,
      program_id VARCHAR(64) NOT NULL,
      vendor_id VARCHAR(64) NOT NULL,
      evidence_id VARCHAR(64) NOT NULL,
      doc_kind VARCHAR(16) NOT NULL,
      linked_by VARCHAR(255),
      linked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT pk_program_vendor_documents PRIMARY KEY (tenant_id, program_id, vendor_id, evidence_id),
      CONSTRAINT fk_program_vendor_documents_program FOREIGN KEY (tenant_id, program_id) REFERENCES programs (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT fk_program_vendor_documents_vendor FOREIGN KEY (tenant_id, vendor_id) REFERENCES inventory_vendors (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT program_vendor_documents_check CHECK (doc_kind ~ '^[A-Z][A-Z_]{0,15}$' AND evidence_id ~ '^[A-Za-z0-9_-]{1,64}$')
  );

  -- The program's side of the register history: ids, counts and flags only. No foreign key (the history outlives the program), program_id NOT NULL from creation.
  CREATE TABLE IF NOT EXISTS program_inventory_events (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL,
      program_id VARCHAR(64) NOT NULL,
      action VARCHAR(32) NOT NULL,
      entity_id VARCHAR(64),
      actor VARCHAR(255) NOT NULL,
      actor_user_id VARCHAR(128),
      detail JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT program_inventory_events_shape_check CHECK (action ~ '^[a-z][a-z_]{0,31}$' AND jsonb_typeof(detail) = 'object' AND octet_length(detail::text) <= 32768)
  );
  CREATE INDEX IF NOT EXISTS idx_program_inventory_events_program ON program_inventory_events (tenant_id, program_id, created_at DESC);

  CREATE OR REPLACE FUNCTION inventory_events_guard() RETURNS trigger AS $$
  BEGIN
    RAISE EXCEPTION 'inventory history is append-only' USING ERRCODE = '42501';
  END;
  $$ LANGUAGE plpgsql;
  DROP TRIGGER IF EXISTS trg_inventory_events_guard ON inventory_events;
  CREATE TRIGGER trg_inventory_events_guard BEFORE UPDATE ON inventory_events
      FOR EACH ROW EXECUTE FUNCTION inventory_events_guard();
  DROP TRIGGER IF EXISTS trg_inventory_events_no_truncate ON inventory_events;
  CREATE TRIGGER trg_inventory_events_no_truncate BEFORE TRUNCATE ON inventory_events
      FOR EACH STATEMENT EXECUTE FUNCTION inventory_events_guard();
  DROP TRIGGER IF EXISTS trg_program_inventory_events_guard ON program_inventory_events;
  CREATE TRIGGER trg_program_inventory_events_guard BEFORE UPDATE ON program_inventory_events
      FOR EACH ROW EXECUTE FUNCTION inventory_events_guard();
  DROP TRIGGER IF EXISTS trg_program_inventory_events_no_truncate ON program_inventory_events;
  CREATE TRIGGER trg_program_inventory_events_no_truncate BEFORE TRUNCATE ON program_inventory_events
      FOR EACH STATEMENT EXECUTE FUNCTION inventory_events_guard();

  -- Objective responsibility (#252, #96): Own (default), Shared or Inherited, and the provider from the vendor register. A LABEL: nothing reads it to change
  -- a status, a roll-up, the SPRS score or the POA&M. After inventory_vendors (the provider key points at it). Pattern CHECK inline with the column and
  -- guarded constraints (never dropped and re-added at start): no one-way upgrade, an older image ignores the columns and its UPSERT leaves them as they are.
  ALTER TABLE control_objectives ADD COLUMN IF NOT EXISTS responsibility VARCHAR(16) NOT NULL DEFAULT 'OWN' CONSTRAINT control_objectives_responsibility_check CHECK (responsibility ~ '^[A-Z][A-Z_]{0,15}$');
  ALTER TABLE control_objectives ADD COLUMN IF NOT EXISTS provider_vendor_id VARCHAR(64);
  DO $$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_control_objectives_provider' AND conrelid = 'control_objectives'::regclass) THEN
      ALTER TABLE control_objectives ADD CONSTRAINT fk_control_objectives_provider FOREIGN KEY (tenant_id, provider_vendor_id) REFERENCES inventory_vendors (tenant_id, id) ON DELETE SET NULL (provider_vendor_id);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'control_objectives_provider_check' AND conrelid = 'control_objectives'::regclass) THEN
      ALTER TABLE control_objectives ADD CONSTRAINT control_objectives_provider_check CHECK (provider_vendor_id IS NULL OR responsibility <> 'OWN');
    END IF;
  END
  $$;
  CREATE INDEX IF NOT EXISTS idx_control_objectives_provider ON control_objectives (tenant_id, provider_vendor_id) WHERE provider_vendor_id IS NOT NULL;
  -- History: the enum values and whether the provider changed; never a vendor name.
  ALTER TABLE control_objective_events ADD COLUMN IF NOT EXISTS old_responsibility VARCHAR(16);
  ALTER TABLE control_objective_events ADD COLUMN IF NOT EXISTS new_responsibility VARCHAR(16);
  ALTER TABLE control_objective_events ADD COLUMN IF NOT EXISTS provider_changed BOOLEAN NOT NULL DEFAULT FALSE;

  -- Vulnerability remediation policy and risk decisions (#268). Everything here is a NEW table or function (no existing table, CHECK or list is changed),
  -- so an image from before this release still starts against the upgraded database: it ignores these tables, goes back to the environment deadlines and
  -- drafts a POA&M item for every overdue finding. Nothing it does deletes a row here. Only structural ranges are checked in the database; the product
  -- rules (ordering, which severities may be warn-only, the grace cap) are the application's, so a later image can relax them without a migration.
  -- The policy is one row per tenant (numbers only: an event may record the values). The history of the policy and of the decisions is append-only.
  CREATE TABLE IF NOT EXISTS vm_remediation_policy (
      tenant_id VARCHAR(64) PRIMARY KEY,
      days_critical INTEGER NOT NULL,
      days_high INTEGER NOT NULL,
      days_medium INTEGER NOT NULL,
      days_low INTEGER NOT NULL,
      warn_only TEXT[] NOT NULL DEFAULT '{}',
      grace_days INTEGER NOT NULL DEFAULT 0,
      updated_by VARCHAR(255) NOT NULL,
      updated_by_user_id VARCHAR(128),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT vm_remediation_policy_days_check CHECK (days_critical BETWEEN 1 AND 3650 AND days_high BETWEEN 1 AND 3650 AND days_medium BETWEEN 1 AND 3650 AND days_low BETWEEN 1 AND 3650),
      CONSTRAINT vm_remediation_policy_warn_check CHECK (warn_only <@ ARRAY[${vmSeverityList}]::text[]),
      CONSTRAINT vm_remediation_policy_grace_check CHECK (grace_days BETWEEN 0 AND 365)
  );
  CREATE TABLE IF NOT EXISTS vm_remediation_policy_events (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL,
      actor VARCHAR(255) NOT NULL,
      actor_user_id VARCHAR(128),
      actor_role VARCHAR(32),
      old_policy JSONB,
      new_policy JSONB NOT NULL,
      open_findings_recomputed INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT vm_remediation_policy_events_shape_check CHECK (jsonb_typeof(new_policy) = 'object' AND (old_policy IS NULL OR jsonb_typeof(old_policy) = 'object') AND octet_length(new_policy::text) <= 4096)
  );
  CREATE INDEX IF NOT EXISTS idx_vm_remediation_policy_events_tenant ON vm_remediation_policy_events (tenant_id, created_at DESC);

  -- Risk decisions: one row per request, keyed by the finding row (which persists across episodes). The justification is user text and may be CUI:
  -- it lives only here (events and the evidence snapshot carry ids, digests and lengths). The state is derived from the events and the dates, never stored.
  CREATE TABLE IF NOT EXISTS vm_finding_decisions (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL,
      finding_id VARCHAR(64) NOT NULL,
      asset_id VARCHAR(64) NOT NULL,
      vuln_id VARCHAR(64) NOT NULL,
      kind VARCHAR(16) NOT NULL,
      justification TEXT NOT NULL,
      justification_sha256 CHAR(64) NOT NULL,
      package_fingerprint CHAR(64) NOT NULL,
      finding_first_seen_at TIMESTAMPTZ NOT NULL,
      requested_by VARCHAR(255) NOT NULL,
      requested_by_user_id VARCHAR(128) NOT NULL,
      requested_by_role VARCHAR(32) NOT NULL,
      requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at TIMESTAMPTZ NOT NULL,
      CONSTRAINT unq_vm_finding_decisions_tenant_id UNIQUE (tenant_id, id),
      CONSTRAINT fk_vm_finding_decisions_finding FOREIGN KEY (tenant_id, finding_id) REFERENCES vm_findings (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT vm_finding_decisions_kind_check CHECK (kind IN (${vmHumanDecisionList})),
      CONSTRAINT vm_finding_decisions_text_check CHECK (btrim(justification) <> '' AND char_length(justification) <= 4000),
      CONSTRAINT vm_finding_decisions_sha_check CHECK (justification_sha256 ~ '^[0-9a-f]{64}$' AND package_fingerprint ~ '^[0-9a-f]{64}$'),
      CONSTRAINT vm_finding_decisions_expiry_check CHECK (expires_at > requested_at)
  );
  CREATE INDEX IF NOT EXISTS idx_vm_finding_decisions_finding ON vm_finding_decisions (tenant_id, finding_id, requested_at DESC);
  CREATE TABLE IF NOT EXISTS vm_finding_decision_events (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL,
      decision_id VARCHAR(64) NOT NULL,
      action VARCHAR(16) NOT NULL,
      actor VARCHAR(255) NOT NULL,
      actor_user_id VARCHAR(128) NOT NULL,
      actor_role VARCHAR(32) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT fk_vm_finding_decision_events_decision FOREIGN KEY (tenant_id, decision_id) REFERENCES vm_finding_decisions (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT vm_finding_decision_events_action_check CHECK (action IN ('approved', 'rejected', 'withdrawn', 'revoked'))
  );
  CREATE INDEX IF NOT EXISTS idx_vm_finding_decision_events_decision ON vm_finding_decision_events (tenant_id, decision_id, created_at);
  -- A request is resolved once (approved, rejected or withdrawn) and an approval is revoked once: two people acting at the same moment cannot both win.
  CREATE UNIQUE INDEX IF NOT EXISTS unq_vm_finding_decision_resolution ON vm_finding_decision_events (tenant_id, decision_id) WHERE action IN ('approved', 'rejected', 'withdrawn');
  CREATE UNIQUE INDEX IF NOT EXISTS unq_vm_finding_decision_revoked ON vm_finding_decision_events (tenant_id, decision_id) WHERE action = 'revoked';

  -- One guard for the three append-only tables: UPDATE and TRUNCATE are refused. A DELETE is not (a finding deleted with its asset cascades to its decisions).
  CREATE OR REPLACE FUNCTION vm_append_only_guard() RETURNS trigger AS $$
  BEGIN
    RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = '42501';
  END;
  $$ LANGUAGE plpgsql;
  DROP TRIGGER IF EXISTS trg_vm_remediation_policy_events_guard ON vm_remediation_policy_events;
  CREATE TRIGGER trg_vm_remediation_policy_events_guard BEFORE UPDATE ON vm_remediation_policy_events
      FOR EACH ROW EXECUTE FUNCTION vm_append_only_guard();
  DROP TRIGGER IF EXISTS trg_vm_remediation_policy_events_no_truncate ON vm_remediation_policy_events;
  CREATE TRIGGER trg_vm_remediation_policy_events_no_truncate BEFORE TRUNCATE ON vm_remediation_policy_events
      FOR EACH STATEMENT EXECUTE FUNCTION vm_append_only_guard();
  DROP TRIGGER IF EXISTS trg_vm_finding_decisions_guard ON vm_finding_decisions;
  CREATE TRIGGER trg_vm_finding_decisions_guard BEFORE UPDATE ON vm_finding_decisions
      FOR EACH ROW EXECUTE FUNCTION vm_append_only_guard();
  DROP TRIGGER IF EXISTS trg_vm_finding_decisions_no_truncate ON vm_finding_decisions;
  CREATE TRIGGER trg_vm_finding_decisions_no_truncate BEFORE TRUNCATE ON vm_finding_decisions
      FOR EACH STATEMENT EXECUTE FUNCTION vm_append_only_guard();
  DROP TRIGGER IF EXISTS trg_vm_finding_decision_events_guard ON vm_finding_decision_events;
  CREATE TRIGGER trg_vm_finding_decision_events_guard BEFORE UPDATE ON vm_finding_decision_events
      FOR EACH ROW EXECUTE FUNCTION vm_append_only_guard();
  DROP TRIGGER IF EXISTS trg_vm_finding_decision_events_no_truncate ON vm_finding_decision_events;
  CREATE TRIGGER trg_vm_finding_decision_events_no_truncate BEFORE TRUNCATE ON vm_finding_decision_events
      FOR EACH STATEMENT EXECUTE FUNCTION vm_append_only_guard();

  -- Document register (#240) and expected documents checklist (#250). Everything here is a NEW table (no existing table, CHECK or list is changed, and
  -- every CHECK is inline: never added by an ALTER at start), so an image from before this release still starts against the upgraded database and
  -- ignores these tables: there is no one-way upgrade. Titles, owners, locations and notes may be sensitive: never logged; the history goes to
  -- inventory_events (entity_kind 'document') and program_inventory_events (document_* actions) as digests, ids, counts and flags.
  -- Documents are tenant-wide like inventory_tools (one policy serves every program, approved once); membership, control links, attachments and the
  -- checklist links are per program (control ids are framework-specific, evidence is per program).
  CREATE TABLE IF NOT EXISTS governance_documents (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL,
      kind VARCHAR(32) NOT NULL,
      title VARCHAR(255) NOT NULL,
      reference VARCHAR(64) NOT NULL DEFAULT '',
      owner VARCHAR(255) NOT NULL DEFAULT '',
      version VARCHAR(32) NOT NULL DEFAULT '',
      status VARCHAR(16) NOT NULL DEFAULT 'DRAFT',
      approval_date DATE,
      review_by DATE,
      approved_by VARCHAR(255),
      approved_by_user_id VARCHAR(128),
      approved_at TIMESTAMPTZ,
      location_url VARCHAR(2048),
      origin VARCHAR(16) NOT NULL DEFAULT 'MANUAL',
      seed_key VARCHAR(96),
      notes TEXT NOT NULL DEFAULT '',
      created_by VARCHAR(255),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_by VARCHAR(255),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT unq_governance_documents_tenant_id UNIQUE (tenant_id, id),
      CONSTRAINT governance_documents_title_check CHECK (length(btrim(title)) > 0),
      CONSTRAINT governance_documents_enum_check CHECK (kind ~ '^[A-Z][A-Z_]{0,31}$' AND status ~ '^[A-Z][A-Z_]{0,15}$' AND origin ~ '^[A-Z][A-Z_]{0,15}$'),
      CONSTRAINT governance_documents_approval_check CHECK (status <> 'APPROVED' OR (approval_date IS NOT NULL AND approved_at IS NOT NULL AND length(btrim(version)) > 0)),
      CONSTRAINT governance_documents_location_check CHECK (location_url IS NULL OR (length(location_url) > 0 AND location_url !~ '[[:cntrl:]]')),
      CONSTRAINT governance_documents_seed_check CHECK (seed_key IS NULL OR seed_key ~ '^generated:[A-Za-z0-9_.:-]{1,80}$'),
      CONSTRAINT governance_documents_notes_check CHECK (length(notes) <= 4000)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS unq_governance_documents_title ON governance_documents (tenant_id, lower(title)) WHERE status <> 'RETIRED';
  CREATE UNIQUE INDEX IF NOT EXISTS unq_governance_documents_seed ON governance_documents (tenant_id, seed_key) WHERE seed_key IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_governance_documents_kind ON governance_documents (tenant_id, kind);

  -- Which documents a program declares (none declared = every document of the tenant applies, like program_tools).
  CREATE TABLE IF NOT EXISTS program_governance_documents (
      tenant_id VARCHAR(64) NOT NULL,
      program_id VARCHAR(64) NOT NULL,
      document_id VARCHAR(64) NOT NULL,
      added_by VARCHAR(255),
      added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT pk_program_governance_documents PRIMARY KEY (tenant_id, program_id, document_id),
      CONSTRAINT fk_program_governance_documents_program FOREIGN KEY (tenant_id, program_id) REFERENCES programs (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT fk_program_governance_documents_document FOREIGN KEY (tenant_id, document_id) REFERENCES governance_documents (tenant_id, id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS idx_program_governance_documents_document ON program_governance_documents (tenant_id, document_id);

  CREATE TABLE IF NOT EXISTS program_document_controls (
      tenant_id VARCHAR(64) NOT NULL,
      program_id VARCHAR(64) NOT NULL,
      document_id VARCHAR(64) NOT NULL,
      control_id VARCHAR(64) NOT NULL,
      linked_by VARCHAR(255),
      linked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT pk_program_document_controls PRIMARY KEY (tenant_id, program_id, document_id, control_id),
      CONSTRAINT fk_program_document_controls_program FOREIGN KEY (tenant_id, program_id) REFERENCES programs (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT fk_program_document_controls_document FOREIGN KEY (tenant_id, document_id) REFERENCES governance_documents (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT program_document_controls_control_check CHECK (control_id ~ '^[A-Za-z0-9._-]{1,64}$')
  );
  CREATE INDEX IF NOT EXISTS idx_program_document_controls_control ON program_document_controls (tenant_id, program_id, control_id);

  -- A document's copies in this program: evidence ids of the same program (checked by the server; no foreign key, like program_vendor_documents), at most one primary.
  CREATE TABLE IF NOT EXISTS program_document_attachments (
      tenant_id VARCHAR(64) NOT NULL,
      program_id VARCHAR(64) NOT NULL,
      document_id VARCHAR(64) NOT NULL,
      evidence_id VARCHAR(64) NOT NULL,
      is_primary BOOLEAN NOT NULL DEFAULT FALSE,
      linked_by VARCHAR(255),
      linked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT pk_program_document_attachments PRIMARY KEY (tenant_id, program_id, document_id, evidence_id),
      CONSTRAINT fk_program_document_attachments_program FOREIGN KEY (tenant_id, program_id) REFERENCES programs (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT fk_program_document_attachments_document FOREIGN KEY (tenant_id, document_id) REFERENCES governance_documents (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT program_document_attachments_evidence_check CHECK (evidence_id ~ '^[A-Za-z0-9_-]{1,64}$')
  );
  CREATE UNIQUE INDEX IF NOT EXISTS unq_program_document_attachments_primary ON program_document_attachments (tenant_id, program_id, document_id) WHERE is_primary;

  -- Which documents satisfy an entry of the expected documents checklist (the entry id is a catalog code shipped with the app, so no foreign key).
  CREATE TABLE IF NOT EXISTS program_document_expectations (
      tenant_id VARCHAR(64) NOT NULL,
      program_id VARCHAR(64) NOT NULL,
      expected_id VARCHAR(64) NOT NULL,
      document_id VARCHAR(64) NOT NULL,
      linked_by VARCHAR(255),
      linked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT pk_program_document_expectations PRIMARY KEY (tenant_id, program_id, expected_id, document_id),
      CONSTRAINT fk_program_document_expectations_program FOREIGN KEY (tenant_id, program_id) REFERENCES programs (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT fk_program_document_expectations_document FOREIGN KEY (tenant_id, document_id) REFERENCES governance_documents (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT program_document_expectations_id_check CHECK (expected_id ~ '^[a-z0-9][a-z0-9-]{1,63}$')
  );

  -- Teams and responsibilities (#253). Teams are tenant-wide like tenant_users; names may be sensitive: never logged, history holds digests. Assignments are
  -- labels, never access: nothing reads them to grant a permission. No foreign key to tenant_users: a member who leaves keeps their team rows and assignments,
  -- shown as "no longer a member". Everything here is a NEW table with inline CHECKs (never dropped and re-added at start): no one-way upgrade, an older image
  -- ignores these tables. The history goes to inventory_events (entity_kind 'team') and program_inventory_events (assignment_changed).
  CREATE TABLE IF NOT EXISTS tenant_teams (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL,
      name VARCHAR(120) NOT NULL,
      description VARCHAR(1000) NOT NULL DEFAULT '',
      created_by VARCHAR(255),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_by VARCHAR(255),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT unq_tenant_teams_tenant_id UNIQUE (tenant_id, id),
      CONSTRAINT tenant_teams_name_check CHECK (length(btrim(name)) > 0)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS unq_tenant_teams_name ON tenant_teams (tenant_id, lower(name));
  CREATE TABLE IF NOT EXISTS tenant_team_members (
      tenant_id VARCHAR(64) NOT NULL,
      team_id VARCHAR(64) NOT NULL,
      user_id VARCHAR(128) NOT NULL,
      added_by VARCHAR(255),
      added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT pk_tenant_team_members PRIMARY KEY (tenant_id, team_id, user_id),
      CONSTRAINT fk_tenant_team_members_team FOREIGN KEY (tenant_id, team_id) REFERENCES tenant_teams (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT tenant_team_members_user_check CHECK (user_id ~ '^[A-Za-z0-9._:@-]{1,128}$')
  );
  CREATE INDEX IF NOT EXISTS idx_tenant_team_members_user ON tenant_team_members (tenant_id, user_id);
  CREATE TABLE IF NOT EXISTS program_assignments (
      tenant_id VARCHAR(64) NOT NULL,
      program_id VARCHAR(64) NOT NULL,
      target_kind VARCHAR(16) NOT NULL,
      target_id VARCHAR(96) NOT NULL,
      duty VARCHAR(16) NOT NULL,
      assignee_kind VARCHAR(8) NOT NULL,
      assignee_id VARCHAR(128) NOT NULL,
      assigned_by VARCHAR(255),
      assigned_by_user_id VARCHAR(128),
      assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT pk_program_assignments PRIMARY KEY (tenant_id, program_id, target_kind, target_id, duty),
      CONSTRAINT fk_program_assignments_program FOREIGN KEY (tenant_id, program_id) REFERENCES programs (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT program_assignments_shape_check CHECK (target_kind ~ '^[a-z][a-z_]{0,15}$' AND duty ~ '^[a-z][a-z_]{0,15}$' AND assignee_kind ~ '^[a-z]{1,8}$'
        AND target_id ~ '^[A-Za-z0-9.()_-]{1,64}(\\[[a-z0-9]{1,16}\\])?$' AND assignee_id ~ '^[A-Za-z0-9._:@-]{1,128}$')
  );
  CREATE INDEX IF NOT EXISTS idx_program_assignments_assignee ON program_assignments (tenant_id, program_id, assignee_kind, assignee_id);
  -- #364: an optional due date (a label like the rest; nullable, an older image ignores it). The kinds register and tool fit the pattern CHECK.
  ALTER TABLE program_assignments ADD COLUMN IF NOT EXISTS due_on DATE;

  -- NIST SP 800-171 Rev. 3 "copy from Rev. 2" (#255). program_id is the TARGET (Rev. 3) program. One row per copied item: the idempotency marker (a
  -- re-run appends nothing for a pair already copied). Ids and digests only, never narrative text or file names. No foreign key to the source program, so the
  -- record outlives it. Both tables are NEW with inline CHECKs (never dropped and re-added at start): no one-way upgrade, an older image ignores them.
  CREATE TABLE IF NOT EXISTS program_framework_copy_items (
      tenant_id VARCHAR(64) NOT NULL,
      program_id VARCHAR(64) NOT NULL,
      source_program_id VARCHAR(64) NOT NULL,
      item_kind VARCHAR(16) NOT NULL,
      target_control_id VARCHAR(64) NOT NULL,
      source_key VARCHAR(128) NOT NULL,
      run_id VARCHAR(64) NOT NULL,
      source_sha256 VARCHAR(64),
      target_ref VARCHAR(64),
      copied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT pk_program_framework_copy_items PRIMARY KEY (tenant_id, program_id, source_program_id, item_kind, target_control_id, source_key),
      CONSTRAINT fk_program_framework_copy_items_program FOREIGN KEY (tenant_id, program_id) REFERENCES programs (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT program_framework_copy_items_check CHECK (item_kind ~ '^[A-Z][A-Z_]{0,15}$' AND target_control_id ~ '^[A-Za-z0-9._-]{1,64}$' AND source_key ~ '^[][A-Za-z0-9._-]{1,128}$'
        AND (source_sha256 IS NULL OR source_sha256 ~ '^[0-9a-f]{64}$') AND (target_ref IS NULL OR target_ref ~ '^[A-Za-z0-9_-]{1,64}$'))
  );
  CREATE INDEX IF NOT EXISTS idx_program_framework_copy_items_run ON program_framework_copy_items (tenant_id, program_id, run_id);
  CREATE TABLE IF NOT EXISTS program_framework_copy_runs (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL,
      program_id VARCHAR(64) NOT NULL,
      source_program_id VARCHAR(64) NOT NULL,
      source_framework VARCHAR(64) NOT NULL,
      mapping_sha256 VARCHAR(64) NOT NULL,
      actor VARCHAR(255) NOT NULL,
      actor_user_id VARCHAR(128),
      summary JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT fk_program_framework_copy_runs_program FOREIGN KEY (tenant_id, program_id) REFERENCES programs (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT program_framework_copy_runs_check CHECK (source_framework ~ '^[A-Z0-9_]{1,64}$' AND mapping_sha256 ~ '^[0-9a-f]{64}$' AND jsonb_typeof(summary) = 'object' AND octet_length(summary::text) <= 65536)
  );
  CREATE INDEX IF NOT EXISTS idx_program_framework_copy_runs_program ON program_framework_copy_runs (tenant_id, program_id, created_at DESC);

  -- User devices by operating system (#245). Everything here is a NEW table (no existing table, CHECK or list is changed, every CHECK is inline).
  -- Counts of unmanaged devices a person records per lifecycle row. The note may be CUI: never logged; events hold a digest and a length.
  CREATE TABLE IF NOT EXISTS program_unmanaged_device_counts (
      tenant_id VARCHAR(64) NOT NULL,
      program_id VARCHAR(64) NOT NULL,
      lifecycle_id VARCHAR(64) NOT NULL,
      device_count INTEGER NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      updated_by VARCHAR(255) NOT NULL,
      updated_by_user_id VARCHAR(128),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT pk_program_unmanaged_device_counts PRIMARY KEY (tenant_id, program_id, lifecycle_id),
      CONSTRAINT fk_program_unmanaged_device_counts_program FOREIGN KEY (tenant_id, program_id) REFERENCES programs (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT program_unmanaged_device_counts_check CHECK (lifecycle_id ~ '^[a-z0-9][a-z0-9._-]{0,63}$' AND device_count BETWEEN 1 AND 100000 AND char_length(note) <= 1000)
  );
  -- End-of-life POA&M drafts: STAGED for a person. Nothing here is a POA&M item until it is ACCEPTED, and an accepted draft stays in this table.
  CREATE TABLE IF NOT EXISTS program_os_lifecycle_drafts (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL,
      program_id VARCHAR(64) NOT NULL,
      lifecycle_id VARCHAR(64) NOT NULL,
      table_version VARCHAR(32) NOT NULL,
      end_of_life DATE NOT NULL,
      device_count INTEGER NOT NULL,
      control_ids TEXT[] NOT NULL,
      status VARCHAR(16) NOT NULL DEFAULT 'PROPOSED',
      staged_by VARCHAR(255) NOT NULL,
      staged_by_user_id VARCHAR(128),
      staged_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      resolved_by VARCHAR(255),
      resolved_by_user_id VARCHAR(128),
      resolved_at TIMESTAMPTZ,
      CONSTRAINT unq_program_os_lifecycle_drafts_row UNIQUE (tenant_id, program_id, lifecycle_id),
      CONSTRAINT fk_program_os_lifecycle_drafts_program FOREIGN KEY (tenant_id, program_id) REFERENCES programs (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT program_os_lifecycle_drafts_check CHECK (status IN ('PROPOSED', 'ACCEPTED', 'DISMISSED') AND lifecycle_id ~ '^[a-z0-9][a-z0-9._-]{0,63}$' AND device_count >= 0 AND cardinality(control_ids) BETWEEN 1 AND 4 AND ((status = 'PROPOSED') = (resolved_at IS NULL)))
  );
  -- History: no foreign key (it outlives the program, like control_poam_events) and append-only through the vm_append_only_guard() function above.
  CREATE TABLE IF NOT EXISTS program_device_lifecycle_events (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL,
      program_id VARCHAR(64) NOT NULL,
      action VARCHAR(24) NOT NULL,
      lifecycle_id VARCHAR(64) NOT NULL,
      draft_id VARCHAR(64),
      old_count INTEGER,
      new_count INTEGER,
      note_sha256 CHAR(64),
      note_length INTEGER,
      actor VARCHAR(255) NOT NULL,
      actor_user_id VARCHAR(128),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT program_device_lifecycle_events_check CHECK (action IN ('unmanaged_set', 'unmanaged_cleared', 'draft_staged', 'draft_accepted', 'draft_dismissed') AND (note_sha256 IS NULL OR note_sha256 ~ '^[0-9a-f]{64}$'))
  );
  CREATE INDEX IF NOT EXISTS idx_program_device_lifecycle_events ON program_device_lifecycle_events (tenant_id, program_id, created_at DESC);
  DROP TRIGGER IF EXISTS trg_program_device_lifecycle_events_guard ON program_device_lifecycle_events;
  CREATE TRIGGER trg_program_device_lifecycle_events_guard BEFORE UPDATE ON program_device_lifecycle_events
      FOR EACH ROW EXECUTE FUNCTION vm_append_only_guard();
  DROP TRIGGER IF EXISTS trg_program_device_lifecycle_events_no_truncate ON program_device_lifecycle_events;
  CREATE TRIGGER trg_program_device_lifecycle_events_no_truncate BEFORE TRUNCATE ON program_device_lifecycle_events
      FOR EACH STATEMENT EXECUTE FUNCTION vm_append_only_guard();

  -- Provider responsibility matrix imports (#334): a provider's CRM (CSV) read into SUGGESTED objective labels, decided one by one by a person. Two NEW tables (no existing
  -- table, CHECK or list is changed, every CHECK and key is inline, no ALTER), so an older image ignores them. The file itself, its name and the provider's name are never
  -- stored: an import holds ids, the file's SHA-256 and byte length, and counts; a suggestion holds ids and a label. Accepting writes a LABEL through the objective store.
  CREATE TABLE IF NOT EXISTS program_responsibility_imports (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL,
      program_id VARCHAR(64) NOT NULL,
      provider_vendor_id VARCHAR(64),
      framework_id VARCHAR(64) NOT NULL,
      csv_sha256 CHAR(64) NOT NULL,
      csv_bytes INTEGER NOT NULL,
      row_count INTEGER NOT NULL,
      staged_count INTEGER NOT NULL,
      skipped_count INTEGER NOT NULL,
      created_by VARCHAR(255) NOT NULL,
      created_by_user_id VARCHAR(128),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT unq_program_responsibility_imports_program UNIQUE (tenant_id, program_id, id),
      CONSTRAINT fk_program_responsibility_imports_program FOREIGN KEY (tenant_id, program_id) REFERENCES programs (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT fk_program_responsibility_imports_provider FOREIGN KEY (tenant_id, provider_vendor_id) REFERENCES inventory_vendors (tenant_id, id) ON DELETE SET NULL (provider_vendor_id),
      CONSTRAINT program_responsibility_imports_check CHECK (csv_sha256 ~ '^[0-9a-f]{64}$' AND csv_bytes >= 0 AND row_count >= 0 AND staged_count >= 0 AND skipped_count >= 0 AND framework_id ~ '^[A-Z0-9_]{1,64}$')
  );
  CREATE INDEX IF NOT EXISTS idx_program_responsibility_imports_program ON program_responsibility_imports (tenant_id, program_id, created_at DESC);
  CREATE TABLE IF NOT EXISTS program_responsibility_suggestions (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL,
      program_id VARCHAR(64) NOT NULL,
      import_id VARCHAR(64) NOT NULL,
      control_id VARCHAR(64) NOT NULL,
      objective_id VARCHAR(96) NOT NULL,
      responsibility VARCHAR(16) NOT NULL,
      provider_vendor_id VARCHAR(64),
      source_line INTEGER NOT NULL,
      review_state VARCHAR(16) NOT NULL DEFAULT 'PENDING',
      reviewed_by VARCHAR(255),
      reviewed_by_user_id VARCHAR(128),
      reviewed_at TIMESTAMPTZ,
      CONSTRAINT unq_program_responsibility_suggestions_objective UNIQUE (tenant_id, program_id, import_id, objective_id),
      CONSTRAINT fk_program_responsibility_suggestions_program FOREIGN KEY (tenant_id, program_id) REFERENCES programs (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT fk_program_responsibility_suggestions_import FOREIGN KEY (tenant_id, program_id, import_id) REFERENCES program_responsibility_imports (tenant_id, program_id, id) ON DELETE CASCADE,
      CONSTRAINT fk_program_responsibility_suggestions_provider FOREIGN KEY (tenant_id, provider_vendor_id) REFERENCES inventory_vendors (tenant_id, id) ON DELETE SET NULL (provider_vendor_id),
      CONSTRAINT program_responsibility_suggestions_check CHECK (responsibility IN ('SHARED', 'INHERITED') AND review_state IN ('PENDING', 'ACCEPTED', 'REJECTED') AND source_line >= 1
        AND control_id ~ '^[A-Za-z0-9._-]{1,64}$' AND objective_id ~ '^[A-Za-z0-9.()_-]{1,64}(\\[[a-z0-9]{1,16}\\])?$' AND ((review_state = 'PENDING') = (reviewed_at IS NULL)))
  );
  CREATE INDEX IF NOT EXISTS idx_program_responsibility_suggestions_import ON program_responsibility_suggestions (tenant_id, program_id, import_id);
  -- SSP versions (#361) and SPRS submissions (#362): three NEW append-only tables (inline CHECKs and keys, no ALTER). A version holds the generated
  -- document's SHA-256 and byte length, never its text; nothing here is free text except a submission's short note.
  CREATE TABLE IF NOT EXISTS program_ssp_versions (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL, program_id VARCHAR(64) NOT NULL,
      version_number INTEGER NOT NULL, document_type VARCHAR(64) NOT NULL, file_format VARCHAR(8),
      framework_id VARCHAR(64) NOT NULL, baseline VARCHAR(32), scoping VARCHAR(32)[] NOT NULL DEFAULT '{}', control_count INTEGER NOT NULL,
      content_sha256 CHAR(64) NOT NULL, content_length INTEGER NOT NULL,
      sprs_score SMALLINT, sprs_status VARCHAR(16),
      poam_latest_date DATE, poam_open_count INTEGER NOT NULL, poam_undated_count INTEGER NOT NULL,
      section_reviews JSONB NOT NULL,
      generated_by VARCHAR(255) NOT NULL, generated_by_user_id VARCHAR(128) NOT NULL, generated_by_role VARCHAR(32) NOT NULL,
      generated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT unq_program_ssp_versions_number UNIQUE (tenant_id, program_id, version_number),
      CONSTRAINT unq_program_ssp_versions_row UNIQUE (tenant_id, program_id, id),
      CONSTRAINT fk_program_ssp_versions_program FOREIGN KEY (tenant_id, program_id) REFERENCES programs (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT program_ssp_versions_check CHECK (version_number >= 1 AND document_type ~ '^[A-Z0-9_]{1,64}$' AND (file_format IS NULL OR file_format IN ('html', 'docx'))
        AND framework_id ~ '^[A-Z0-9_]{1,64}$' AND cardinality(scoping) <= 8 AND control_count >= 0 AND content_sha256 ~ '^[0-9a-f]{64}$' AND content_length >= 1
        AND (sprs_score IS NULL OR sprs_score BETWEEN -203 AND 110) AND (sprs_status IS NULL OR sprs_status IN ('SCORED', 'NOT_SCORED'))
        AND COALESCE(sprs_status = 'SCORED', false) = (sprs_score IS NOT NULL) AND poam_open_count >= 0 AND poam_undated_count BETWEEN 0 AND poam_open_count
        AND jsonb_typeof(section_reviews) = 'array' AND octet_length(section_reviews::text) <= 4096)
  );
  CREATE TABLE IF NOT EXISTS program_sprs_submissions (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL, program_id VARCHAR(64) NOT NULL,
      submitted_on DATE NOT NULL, score SMALLINT NOT NULL, ssp_version_number INTEGER, note VARCHAR(500),
      recorded_by VARCHAR(255) NOT NULL, recorded_by_user_id VARCHAR(128) NOT NULL, recorded_by_role VARCHAR(32) NOT NULL,
      recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT unq_program_sprs_submissions_row UNIQUE (tenant_id, program_id, id),
      CONSTRAINT fk_program_sprs_submissions_program FOREIGN KEY (tenant_id, program_id) REFERENCES programs (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT fk_program_sprs_submissions_version FOREIGN KEY (tenant_id, program_id, ssp_version_number) REFERENCES program_ssp_versions (tenant_id, program_id, version_number) ON DELETE CASCADE,
      CONSTRAINT program_sprs_submissions_check CHECK (score BETWEEN -203 AND 110 AND submitted_on >= DATE '2017-01-01' AND (ssp_version_number IS NULL OR ssp_version_number >= 1)
        AND (note IS NULL OR char_length(note) BETWEEN 1 AND 500))
  );
  CREATE INDEX IF NOT EXISTS idx_program_sprs_submissions_program ON program_sprs_submissions (tenant_id, program_id, submitted_on DESC);
  CREATE TABLE IF NOT EXISTS program_ssp_record_events (
      id VARCHAR(64) PRIMARY KEY DEFAULT uuid_generate_v4()::text,
      tenant_id VARCHAR(64) NOT NULL, program_id VARCHAR(64) NOT NULL,
      version_id VARCHAR(64), submission_id VARCHAR(64), action VARCHAR(16) NOT NULL,
      actor VARCHAR(255) NOT NULL, actor_user_id VARCHAR(128) NOT NULL, actor_role VARCHAR(32) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT unq_program_ssp_record_events_version UNIQUE (tenant_id, program_id, version_id, action),
      CONSTRAINT unq_program_ssp_record_events_submission UNIQUE (tenant_id, program_id, submission_id, action),
      CONSTRAINT fk_program_ssp_record_events_program FOREIGN KEY (tenant_id, program_id) REFERENCES programs (tenant_id, id) ON DELETE CASCADE,
      CONSTRAINT fk_program_ssp_record_events_version FOREIGN KEY (tenant_id, program_id, version_id) REFERENCES program_ssp_versions (tenant_id, program_id, id) ON DELETE CASCADE,
      CONSTRAINT fk_program_ssp_record_events_submission FOREIGN KEY (tenant_id, program_id, submission_id) REFERENCES program_sprs_submissions (tenant_id, program_id, id) ON DELETE CASCADE,
      CONSTRAINT program_ssp_record_events_check CHECK ((version_id IS NOT NULL AND submission_id IS NULL AND action IN ('approved', 'deleted'))
        OR (submission_id IS NOT NULL AND version_id IS NULL AND action = 'voided'))
  );
  DROP TRIGGER IF EXISTS trg_program_ssp_versions_guard ON program_ssp_versions;
  CREATE TRIGGER trg_program_ssp_versions_guard BEFORE UPDATE ON program_ssp_versions
      FOR EACH ROW EXECUTE FUNCTION vm_append_only_guard();
  DROP TRIGGER IF EXISTS trg_program_ssp_versions_no_truncate ON program_ssp_versions;
  CREATE TRIGGER trg_program_ssp_versions_no_truncate BEFORE TRUNCATE ON program_ssp_versions
      FOR EACH STATEMENT EXECUTE FUNCTION vm_append_only_guard();
  DROP TRIGGER IF EXISTS trg_program_sprs_submissions_guard ON program_sprs_submissions;
  CREATE TRIGGER trg_program_sprs_submissions_guard BEFORE UPDATE ON program_sprs_submissions
      FOR EACH ROW EXECUTE FUNCTION vm_append_only_guard();
  DROP TRIGGER IF EXISTS trg_program_sprs_submissions_no_truncate ON program_sprs_submissions;
  CREATE TRIGGER trg_program_sprs_submissions_no_truncate BEFORE TRUNCATE ON program_sprs_submissions
      FOR EACH STATEMENT EXECUTE FUNCTION vm_append_only_guard();
  DROP TRIGGER IF EXISTS trg_program_ssp_record_events_guard ON program_ssp_record_events;
  CREATE TRIGGER trg_program_ssp_record_events_guard BEFORE UPDATE ON program_ssp_record_events
      FOR EACH ROW EXECUTE FUNCTION vm_append_only_guard();
  DROP TRIGGER IF EXISTS trg_program_ssp_record_events_no_truncate ON program_ssp_record_events;
  CREATE TRIGGER trg_program_ssp_record_events_no_truncate BEFORE TRUNCATE ON program_ssp_record_events
      FOR EACH STATEMENT EXECUTE FUNCTION vm_append_only_guard();
`;

const currentUserPredicate = "NULLIF(current_setting('app.current_user_id', true), '')";
const inviteTokenPredicate = "NULLIF(current_setting('app.invite_token_hash', true), '')";
const vmTokenPredicate = "NULLIF(current_setting('app.vm_token_hash', true), '')";
const vmSchedulerPredicate = "NULLIF(current_setting('app.vm_scheduler', true), '')";
const eventRetentionPredicate = "NULLIF(current_setting('app.event_retention', true), '')";
const platformDirectoryPredicate = "NULLIF(current_setting('app.platform_directory', true), '')";

/**
 * Tenant DISCOVERY: lets a signed-in user see which tenants they belong to ("list my tenants") without any
 * tenant context, using `app.current_user_id` (set by the server inside a transaction, never by clients).
 *
 * Policies are permissive, so they are OR'd with the tenant-isolation policies above. They are SELECT-only and
 * have no WITH CHECK: they can reveal a user's OWN memberships and the tenants those point at, and can never
 * grant a write or expose anyone else's rows.
 *
 * The tenants policy reads tenant_users, which is itself under RLS for the same session, so tenant_users needs
 * the matching self-visibility policy; without it the subquery would see nothing.
 */
export interface DiscoveryPolicy {
  table: string;
  name: string;
  using: string;
}

export const DISCOVERY_POLICIES: readonly DiscoveryPolicy[] = [
  {
    table: 'tenant_users',
    name: 'rls_tenant_users_self_discovery',
    using: `user_id = ${currentUserPredicate}`,
  },
  {
    table: 'tenants',
    name: 'rls_tenants_member_discovery',
    using: `id IN (SELECT tenant_id FROM tenant_users WHERE user_id = ${currentUserPredicate})`,
  },
  // Invitation REDEMPTION: whoever holds the secret token (hashed by the server, set as app.invite_token_hash for
  // one transaction) can see that single invitation, and the tenant it points at, before they belong to any tenant.
  {
    table: 'tenant_invitations',
    name: 'rls_tenant_invitations_redeem',
    using: `token_hash = ${inviteTokenPredicate}`,
  },
  {
    table: 'tenants',
    name: 'rls_tenants_invite_redeem',
    using: `id IN (SELECT tenant_id FROM tenant_invitations WHERE token_hash = ${inviteTokenPredicate})`,
  },
  // Service-token lookup: whoever presents a token (hashed by the server, set as app.vm_token_hash for one
  // transaction) can see that single vm_service_tokens row, and nothing else, before any tenant context exists.
  {
    table: 'vm_service_tokens',
    name: 'rls_vm_service_tokens_lookup',
    using: `token_hash = ${vmTokenPredicate}`,
  },
  // Scheduler enumeration: the in-process VM scheduler (and only it) sets app.vm_scheduler = 'on' for one
  // transaction to list (tenant_id, source_id, last_run_at, expected_interval_minutes) across tenants. Every
  // write it then performs happens under that tenant's app.current_tenant_id.
  {
    table: 'vm_sources',
    name: 'rls_vm_sources_scheduler',
    using: `${vmSchedulerPredicate} = 'on'`,
  },
  // Retention sweep enumeration: the daily assessment-history sweep (and only it) sets app.event_retention = 'on' for one
  // transaction to list (tenant_id, id) of every program. The deletes then run under each program's own tenant and program settings.
  {
    table: 'programs',
    name: 'rls_programs_retention_sweep',
    using: `${eventRetentionPredicate} = 'on'`,
  },
  // Platform organization list (issue #424): listPlatformTenants (and only it) sets app.platform_directory = 'on' for one read-only
  // transaction, after the route has checked for a platform administrator. tenants only: tenant_users has no such policy.
  {
    table: 'tenants',
    name: 'rls_tenants_platform_directory',
    using: `${platformDirectoryPredicate} = 'on'`,
  },
];

/** ENABLE + FORCE row level security and the tenant-isolation policy for every tenant-bound table. */
export function buildRlsSql(
  tables: readonly RlsTable[] = RLS_TENANT_TABLES,
  discovery: readonly DiscoveryPolicy[] = DISCOVERY_POLICIES
): string {
  const alters = tables
    .map(
      ({ table }) =>
        `ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;\n  ALTER TABLE ${table} FORCE ROW LEVEL SECURITY;`
    )
    .join('\n  ');

  const policies = tables
    .map(({ table, tenantColumn }) => {
      const name = rlsPolicyName(table);
      const predicate = tenantPredicate(tenantColumn);
      return `    IF NOT EXISTS (
      SELECT 1 FROM pg_policies WHERE schemaname = current_schema() AND tablename = '${table}' AND policyname = '${name}'
    ) THEN
      CREATE POLICY ${name} ON ${table}
        FOR ALL
        USING (${predicate})
        WITH CHECK (${predicate});
    END IF;`;
    })
    .join('\n\n');

  // Permissive, SELECT-only, no WITH CHECK: see DISCOVERY_POLICIES
  const discoveryPolicies = discovery
    .map(
      ({ table, name, using }) => `    IF NOT EXISTS (
      SELECT 1 FROM pg_policies WHERE schemaname = current_schema() AND tablename = '${table}' AND policyname = '${name}'
    ) THEN
      CREATE POLICY ${name} ON ${table}
        FOR SELECT
        USING (${using});
    END IF;`
    )
    .join('\n\n');

  return `
  ${alters}

  DO $$
  BEGIN
${policies}

${discoveryPolicies}
  END
  $$;
`;
}

const programContext = "NULLIF(current_setting('app.current_program_id', true), '')";
const tenantContext = "NULLIF(current_setting('app.current_tenant_id', true), '')";
/** The tenant's default program: what a row that has no program yet (not backfilled) belongs to. Row-independent, so evaluated once per query. */
const tenantDefaultProgram = `(SELECT p.id FROM programs p WHERE p.tenant_id = ${tenantContext} AND p.is_default)`;

/**
 * The program-isolation policy of every RLS_PROGRAM_TABLES table, created once (a re-run finds it in pg_policies and skips).
 *
 * RESTRICTIVE: it is AND-ed with the tenant policy, so a row must belong to the session's tenant AND to the session's program.
 * USING: a row without a program counts as the tenant's default program's, so the lazy backfill (server/programs.ts) can still see and
 * adopt it. WITH CHECK: no such mapping, a written row must carry exactly the session's program. A session with no program set
 * (`app.current_program_id` unset or empty) sees no rows and cannot write: every path that touches these tables sets both settings.
 */
export function buildProgramRlsSql(tables: readonly string[] = RLS_PROGRAM_TABLES): string {
  const policies = tables
    .map((table) => {
      const name = rlsProgramPolicyName(table);
      return `    IF NOT EXISTS (
      SELECT 1 FROM pg_policies WHERE schemaname = current_schema() AND tablename = '${table}' AND policyname = '${name}'
    ) THEN
      CREATE POLICY ${name} ON ${table}
        AS RESTRICTIVE
        FOR ALL
        USING (COALESCE(program_id, ${tenantDefaultProgram}) = ${programContext})
        WITH CHECK (program_id = ${programContext});
    END IF;`;
    })
    .join('\n\n');

  return `
  DO $$
  BEGIN
${policies}
  END
  $$;
`;
}

/**
 * Finalizes program_id on the legacy tables (issue #24): per table, VALIDATE the NOT VALID check, SET NOT NULL (PostgreSQL skips the
 * scan once a valid check proves it), then drop the now redundant check. VALIDATE scans the table whatever the row policies say, so a
 * row without a program raises check_violation: that table stays as it is (nullable, check NOT VALID) and the boot goes on. Only
 * check_violation is tolerated; any other error still fails the boot. The warning names the table, never row data.
 */
export function buildProgramIdNotNullSql(tables: readonly string[] = PROGRAM_BACKFILL_TABLES): string {
  const blocks = tables
    .map(
      (t) => `    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = '${t}_program_required' AND conrelid = '${t}'::regclass) THEN
      BEGIN
        ALTER TABLE ${t} VALIDATE CONSTRAINT ${t}_program_required;
        ALTER TABLE ${t} ALTER COLUMN program_id SET NOT NULL;
        ALTER TABLE ${t} DROP CONSTRAINT ${t}_program_required;
      EXCEPTION WHEN check_violation THEN
        RAISE WARNING '${t}: rows without a program remain; program_id stays nullable until every tenant is backfilled';
      END;
    END IF;`,
    )
    .join('\n');

  return `
  DO $$
  BEGIN
${blocks}
  END
  $$;
`;
}

/** Rows still without a program, per table and tenant: counts only, never row content. Needs a session that can see every tenant. */
export function buildLegacyProgramRowCountSql(tables: readonly string[] = PROGRAM_BACKFILL_TABLES): string {
  return tables
    .map((t) => `SELECT '${t}' AS table_name, tenant_id, count(*)::int AS n FROM ${t} WHERE program_id IS NULL GROUP BY tenant_id`)
    .join('\nUNION ALL\n');
}

/** Complete, idempotent schema bootstrap executed by initDb(). */
export function buildSchemaSql(): string {
  return `${TABLES_SQL}\n${buildRlsSql()}\n${buildProgramRlsSql()}\n${buildProgramIdNotNullSql()}`;
}
