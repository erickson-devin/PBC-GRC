import { Router, Request, Response } from 'express';
import type { ProgramScope } from '../db';
import { createSprsSubmission, listSprsSubmissions, SspRecordError, voidSprsSubmission, type RecordActor } from '../sspVersions/store';
import { requireWriteRole } from '../middleware/roleGuard';
import { ensureOwnerRole } from './tenantGuards';
import { sprsAppliesTo } from '../../src/data/reports/sprsCompiler';
import { validateCreateSprsSubmission } from '../../src/types/sspVersions';
import { errorMessage } from '../../src/utils/errors';

const router = Router();

// Read-only roles (ASSESSOR, VIEWER) may GET but never POST: requireWriteRole lets GET through for every role.
router.use(requireWriteRole);

/** The tenant and program of the request (set by authMiddleware and the programContext middleware that is mounted before this router). */
const scopeOf = (req: Request): ProgramScope => ({ tenantId: req.tenantId!, programId: req.programId! });

/** The signed-in user, as recorded: never a name taken from the request body. Null when the session carries no user id. */
const actorOf = (req: Request): RecordActor | null => {
  const uid = req.user?.uid;
  return uid ? { userId: uid, name: req.user?.name || req.user?.email || uid, role: String(req.tenantRole ?? 'UNKNOWN') } : null;
};

function fail(res: Response, req: Request, what: string, err: unknown): void {
  // errorMessage only: a database error can carry the row's values, and a submission's note is never logged
  console.error(`[SPRS Submissions API] Error ${what} for tenant ${req.tenantId}:`, errorMessage(err));
  res.status(500).json({ error: `Failed ${what}` });
}

/** The answer to a store refusal: not found is 404, every other refusal is a conflict with the record's state. Anything else is not ours (false). */
function refuse(res: Response, err: unknown): boolean {
  if (!(err instanceof SspRecordError)) return false;
  res.status(err.code === 'version_not_found' || err.code === 'submission_not_found' ? 404 : 409).json({ error: 'That cannot be done to this SPRS submission', code: err.code });
  return true;
}

const unknownActor = (res: Response): void => {
  res.status(403).json({ error: 'The user could not be identified', code: 'actor_unknown' });
};

/** GET /api/v1/sprs-submissions -> { submissions }: the program's SPRS submission history, newest first (every role). Empty for a program that has no SPRS score. */
router.get('/', async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ submissions: sprsAppliesTo(req.program?.frameworkId) ? await listSprsSubmissions(scopeOf(req)) : [] });
  } catch (err: unknown) {
    fail(res, req, 'listing the SPRS submissions', err);
  }
});

/**
 * POST /api/v1/sprs-submissions (owner / admin / MSP, by requireWriteRole; CMMC Level 2 programs only)
 * Body { submittedOn, score, sspVersionNumber?, note? }: a score somebody submitted to SPRS, on a date, optionally tied to an APPROVED stored SSP version. The
 * note (500 characters at most) is kept as typed and never logged. 201 { submission }.
 */
router.post('/', async (req: Request, res: Response): Promise<void> => {
  if (!sprsAppliesTo(req.program?.frameworkId)) {
    res.status(400).json({ error: 'SPRS submissions apply to CMMC Level 2 programs only', code: 'framework_not_supported' });
    return;
  }
  const parsed = validateCreateSprsSubmission(req.body, new Date().toISOString().slice(0, 10));
  if (!parsed.ok) {
    res.status(400).json({ error: 'The SPRS submission is not valid', code: 'invalid_sprs_submission', field: parsed.field });
    return;
  }
  const who = actorOf(req);
  if (!who) {
    unknownActor(res);
    return;
  }
  try {
    res.status(201).json({ submission: await createSprsSubmission(scopeOf(req), parsed.value, who) });
  } catch (err: unknown) {
    if (!refuse(res, err)) fail(res, req, 'recording the SPRS submission', err);
  }
});

/** POST /api/v1/sprs-submissions/:id/void (owner level) -> { submission }: marks a submission as voided (it stays in the history). */
router.post('/:id/void', async (req: Request, res: Response): Promise<void> => {
  if (!ensureOwnerRole(req, res)) return;
  const who = actorOf(req);
  if (!who) {
    unknownActor(res);
    return;
  }
  try {
    res.json({ submission: await voidSprsSubmission(scopeOf(req), String(req.params.id), who) });
  } catch (err: unknown) {
    if (!refuse(res, err)) fail(res, req, 'voiding the SPRS submission', err);
  }
});

export default router;
