import { useCallback } from 'react';
import { useTenant } from '../context/TenantContext';
import { recordDocumentExport } from '../data/audit/documentExport';
import type { DocumentExportFormat, DocumentExportKind } from '../types/documentExport';

/** Records a download or print for the open organization, program and signed-in user (#419). */
export function useRecordExport(): (kind: DocumentExportKind, format: DocumentExportFormat) => Promise<void> {
  const { currentTenant, activeProgram, currentUser } = useTenant();
  const tenantId = currentTenant.id;
  const programId = activeProgram?.id ?? null;
  const serverBacked = currentTenant.serverBacked;

  return useCallback(
    (kind: DocumentExportKind, format: DocumentExportFormat) =>
      recordDocumentExport({ tenantId, programId, user: currentUser, serverPrograms: serverBacked && programId ? [programId] : [] }, kind, format),
    [tenantId, programId, serverBacked, currentUser]
  );
}
