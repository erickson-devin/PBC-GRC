import { Router, Request, Response } from 'express';
import { buildReviewQueue } from '../reviewQueue';
import { membershipNowMs } from '../db';
import { logDetail } from '../ssp/logDetail';

/**
 * GET /api/v1/review-queue (#365). Mounted after authMiddleware and programContext: the program comes from x-program-id and every member may read it
 * (the SSP import source answers by role inside). Counts, dates and container ids only (no title, note or item id); Cache-Control: no-store. Nothing
 * else is served here (a write method finds no route).
 */
const router = Router();

router.get('/', async (req: Request, res: Response): Promise<void> => {
  try {
    const queue = await buildReviewQueue(req.program!, req.tenantRole, new Date(membershipNowMs()));
    res.set('Cache-Control', 'no-store');
    res.json(queue);
  } catch (err: unknown) {
    // the code or error class only: a database error can carry a row's values
    console.error('[Review Queue API] Failed to build the review queue for tenant ' + req.tenantId + ': ' + logDetail(err, { codeOnly: true }));
    res.status(500).json({ error: 'Failed to build the review queue' });
  }
});

export default router;
