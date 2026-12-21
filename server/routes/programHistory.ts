import { Router, Request, Response } from 'express';
import { parseProgramHistoryQuery, readProgramHistory } from '../history/programHistory';
import { canRoleWrite } from '../../src/utils/roles';
import { logDetail } from '../ssp/logDetail';

/**
 * GET /api/v1/program-history (#373). Mounted after authMiddleware and programContext: the program comes from x-program-id (archived programs stay
 * readable) and every member may read it, as each source's own route allows. Ids, counts, flags and dates only; the tool cost is left out for roles
 * that cannot write; Cache-Control: no-store. Nothing else is served here (a write method finds no route).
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

export default router;
