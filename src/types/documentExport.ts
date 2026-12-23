/** What a download or print of a document is recorded as in the audit ledger (#419): a kind and a format, never a name. */
export const DOCUMENT_EXPORT_KINDS = [
  'NIST_SP_800_18_SSP', 'POAM', 'SOC_2_SYSTEM_DESCRIPTION', 'HIPAA_SECURITY_ASSESSMENT', 'HARDWARE_INVENTORY', 'SOFTWARE_INVENTORY',
  'CONTROL_MATRIX_CSV', 'SPRS_SUMMARY', 'COMPLIANCE_PACKAGE', 'ASSESSMENT_BACKUP', 'AUDIT_LEDGER',
  'OFFBOARDING_PACKAGE', 'OFFBOARDING_BUNDLE', 'TOOL_REGISTER', 'VENDOR_REGISTER', 'DOCUMENT_REGISTER', 'EXPECTED_DOCUMENTS',
  'FAMILY_POLICY', 'GENERATED_DRAFT', 'STIG_CHECKLIST', 'STIG_SCRIPT',
] as const;
export type DocumentExportKind = (typeof DOCUMENT_EXPORT_KINDS)[number];

export const DOCUMENT_EXPORT_FORMATS = ['html', 'docx', 'print', 'json', 'csv', 'md', 'yml', 'ps1', 'ckl'] as const;
export type DocumentExportFormat = (typeof DOCUMENT_EXPORT_FORMATS)[number];
