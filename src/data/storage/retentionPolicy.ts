/**
 * Event Horizon: Singularity - Audit retention periods, and the record of removing a browser-only enclave from this browser
 */

import { CertificateOfDestruction } from '../../types/audit';
import { AssessmentState } from '../../types/cmmc';
import { computeSha256, canonicalJson } from '../audit/auditLogger';
import { recordedSha256 } from '../evidenceRecordView';
import { NOT_RECORDED } from '../reports/documentDefaults';

export const MIN_RETENTION_DAYS = 1095; // 3 Years (DFARS 252.204-7012 & FAR 4.703)
export const MIN_INCIDENT_RETENTION_DAYS = 90; // Minimum 90 days following forensic report

/** What executeCryptographicDestruction deletes. Keep in step with its key list. */
const CLEARED_STORES = [
  'Evidence files (IndexedDB)',
  'Assessments of every program: control records and notes, objectives, SSP details and evidence list',
  'Asset inventory',
  'Activity ledger',
  'Active-program choice',
];

/**
 * Builds the record of a removal; it deletes nothing itself. The caller hands it out only after every deletion succeeded.
 */
export async function buildBrowserRemovalRecord(params: {
  tenantId: string;
  systemName?: string;
  cageCode?: string;
  actorName: string;
  actorEmail: string;
  state?: AssessmentState;
}): Promise<CertificateOfDestruction> {
  const controlCount = params.state ? Object.keys(params.state.controls).length : 0;
  const evidenceCount = params.state?.evidenceIndex?.length || 0;

  const record: Omit<CertificateOfDestruction, 'certificateSha256'> = {
    recordType: 'BROWSER_DATA_REMOVAL_RECORD',
    certificateId: `BROWSER-REMOVAL-${params.tenantId.toUpperCase()}-${Date.now()}`,
    tenantId: params.tenantId,
    systemName: params.systemName || NOT_RECORDED,
    cageCode: params.cageCode || NOT_RECORDED,
    actorName: params.actorName,
    actorEmail: params.actorEmail,
    destructionDate: new Date().toISOString(),
    removalMethod: 'Entries deleted from the storage of this browser (localStorage and IndexedDB)',
    clearedStores: [...CLEARED_STORES],
    limits: 'Entries were deleted, not overwritten. This is not media sanitization: traces can remain on the disk, and copies in other browsers, in backups and in exported files are not touched.',
    purgedObjectsCount: controlCount + evidenceCount + 1, // +1 for the SSP details
  };

  // A page without Web Crypto has no SHA-256: the record then says null, never a placeholder
  return { ...record, certificateSha256: recordedSha256(await computeSha256(canonicalJson(record))) };
}

/**
 * Downloads the removal record as a JSON file.
 */
export function downloadCertificateOfDestruction(certificate: CertificateOfDestruction): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const blob = new Blob([JSON.stringify(certificate, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `browser_removal_record_${certificate.certificateId}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
