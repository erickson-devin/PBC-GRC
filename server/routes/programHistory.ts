import { Router, Request, Response } from 'express';
import { parseDocumentExport, parseProgramHistoryQuery, readProgramHistory } from '../history/programHistory';
import { recordProgramInventoryEvent } from '../inventory/programInventoryStore';
import { createRateLimiter } from '../middleware/rateLimit';
import { actorOf } from './programInventory';
import { canRoleWrite } from '../../src/utils/roles';
import { logDetail } from '../ssp/logDetail';

/**
 * GET /api/v1/program-history (#373). Mounted after authMiddleware and programContext: the program comes from x-program-id (archived programs stay
 * readable) and every member may read it, as each source's own route allows. Ids, counts, flags and dates only; the tool cost is left out for roles
 * that cannot write; Cache-Control: no-store. The router serves only this read (a write method finds no route); recording a document export
 * (POST /program-history/exports, #423) is mounted on its own in api.ts, from the limiter and the handler below.
 */
const router = Router();

router.get('/', async (req: Request, res: Response): Promise<void> => {
  const query = parseProgramHistoryQuery(req.query);
  if (!query.ok) {
    res.status(400).json({ error: 'Invalid query: limit must be 1 to 100, area a known area and before a cursor from this endpoint', code: 'invalid_history_query' });
    return;
  }
  try {
    const page = await readProgramHistory({ tenantId: req.tenantId!, programId: req.programId! }, { ...query.value, canSeeCost: canRoleWrite(req.tenantRole) });
    res.set('Cache-Control', 'no-store');
    res.json(page);
  } catch (err: unknown) {
    // the tenant and the code or error class only: a database error can carry a row's values
    console.error('[Program History API] Failed to read the history for tenant ' + req.tenantId + ': ' + logDetail(err, { codeOnly: true }));
    res.status(500).json({ error: 'Failed to read the program history' });
  }
});

// Recording an export is open to every member (read-only roles can export) and adds a row each time, so it is limited per user
export const documentExportLimiter = createRateLimiter({ windowMs: 60_000, max: 120, key: (req) => `${req.tenantId ?? ''}:${req.user?.uid ?? req.ip ?? 'unknown'}` });

/** POST /api/v1/program-history/exports (#423): Body: { kind, format }. One history row for the program, 204. */
export const recordDocumentExportHandler = async (req: Request, res: Response): Promise<void> => {
  const record = parseDocumentExport(req.body);
  if (!record) {
    res.status(400).json({ error: 'Invalid export record: kind and format must each be a known value', code: 'invalid_export_record' });
    return;
  }
  try {
    await recordProgramInventoryEvent({ tenantId: req.tenantId!, programId: req.programId! }, 'document_exported', null, actorOf(req), { docKind: record.kind, format: record.format });
    res.status(204).end();
  } catch (err: unknown) {
    console.error('[Program History API] Failed to record an export: ' + logDetail(err, { codeOnly: true }));
    res.status(500).json({ error: 'Failed to record the export' });
  }
};

export default router;
