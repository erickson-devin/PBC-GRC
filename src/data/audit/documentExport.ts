import type { User } from '../../types/tenant';
import type { DocumentExportFormat, DocumentExportKind } from '../../types/documentExport';
import { ApiClient } from '../../services/apiClient';
import { recordAuditEvent } from './auditLogger';

/**
 * Records that a document was downloaded or printed (#419): the kind and the format only, so nothing from the document
 * reaches the ledger. Never rejects: a ledger that cannot be written must not block or fail a download. Each of `serverPrograms`
 * (server-backed programs the document came from) also gets the export in its server history (#423), without being waited for.
 */
export async function recordDocumentExport(
  who: { tenantId: string; programId: string | null; user: Pick<User, 'id' | 'email' | 'roles'>; serverPrograms?: readonly string[] },
  kind: DocumentExportKind,
  format: DocumentExportFormat
): Promise<void> {
  try {
    for (const id of who.serverPrograms ?? []) void ApiClient.recordDocumentExport(who.tenantId, kind, format, id).catch(() => undefined);
    await recordAuditEvent({
      tenantId: who.tenantId,
      metadata: { programId: who.programId },
      actorId: who.user.id,
      actorEmail: who.user.email,
      actorRole: who.user.roles[who.tenantId] || 'Operator',
      actionType: 'DOCUMENT_EXPORTED',
      targetEntity: kind,
      newState: { format },
    });
  } catch {
    // never blocks or fails a download
  }
}
