import { Router, Request, Response } from 'express';
import type { ProgramScope } from '../db';
import {
  DeviceLifecycleError,
  draftViews,
  lifecycleTable,
  listDeviceLifecycleEvents,
  programEolControlIds,
  readDeviceLifecycle,
  resolveEolDraft,
  stageEolDrafts,
  writeUnmanagedCount,
  type DeviceLifecycleActor,
} from '../deviceLifecycle';
import { StaleWriteError } from '../controlAssessments';
import { eolDraftsPermitted, parseUnmanagedCountInput } from '../../src/data/lifecycle/osLifecycle';
import { requireWriteRole } from '../middleware/roleGuard';
import { errorMessage } from '../../src/utils/errors';

const router = Router();

const NOT_PERMITTED_TEXT = 'The framework of this program permits no POA&M, so an end-of-life operating system must be upgraded or replaced';

// Read-only roles (ASSESSOR, VIEWER) may GET but never PUT or POST: requireWriteRole lets GET through for every role.
router.use(requireWriteRole);

/** The tenant and program of the request (set by authMiddleware and the programContext middleware that is mounted before this router). */
const scopeOf = (req: Request): ProgramScope => ({ tenantId: req.tenantId!, programId: req.programId! });

const actorOf = (req: Request): DeviceLifecycleActor => {
  const user = req.user!;
  return { actor: user.name || user.email || user.uid || 'Compliance Assessor', userId: user.uid ?? null };
};

function fail(res: Response, req: Request, what: string, err: unknown): void {
  // errorMessage only: a database error can carry the row's values, and the note may be CUI
  console.error(`[Device Lifecycle API] Error ${what} for tenant ${req.tenantId}:`, errorMessage(err));
  res.status(500).json({ error: `Failed ${what}` });
}

/**
 * GET /api/v1/device-lifecycle -> { asOf, table: { version, verified }, summary, unmanaged, drafts }: the program's user devices counted by operating
 * system (recorded OS, refined by what the scanners observed), the unmanaged counts a person recorded, and the staged end-of-life drafts (with the
 * label and weakness text built for display). Derived on every read from the server's local date. Every role may read. Read only.
 */
router.get('/', async (req: Request, res: Response): Promise<void> => {
  try {
    res.json(await readDeviceLifecycle(req.program!));
  } catch (err: unknown) {
    fail(res, req, 'reading the device lifecycle', err);
  }
});

/**
 * PUT /api/v1/device-lifecycle/unmanaged/:lifecycleId (owner / admin, by requireWriteRole)
 * Body { count, note?, expectedUpdatedAt }: the number of devices of this lifecycle row that no inventory covers (0 deletes the entry), a note, and the
 * entry's updatedAt as loaded (null = no entry yet). 200 { entry, changed } (entry null when the count is 0; a body that alters nothing: changed false, no
 * event), 400 invalid_unmanaged_count with `field` (never the value), 400 not_a_user_device_row (the row is a server product: the summary would never show
 * it), 404 lifecycle_not_found (the id is not a row of the lifecycle table), 409 stale_write (with the current stamp and writer) / program_archived.
 * The log carries ids only; the history holds the note's digest and length, never the note.
 */
router.put('/unmanaged/:lifecycleId', async (req: Request, res: Response): Promise<void> => {
  const lifecycleId = String(req.params.lifecycleId);
  const parsed = parseUnmanagedCountInput(req.body);
  if (!parsed.ok) {
    res.status(400).json({ error: 'Invalid ' + parsed.field, code: 'invalid_unmanaged_count', field: parsed.field });
    return;
  }
  try {
    const result = await writeUnmanagedCount(scopeOf(req), lifecycleId, { count: parsed.count, note: parsed.note, expectedUpdatedAt: parsed.expectedUpdatedAt }, actorOf(req));
    if (result.changed) console.log('[Device Lifecycle API] ' + req.user!.uid + ' set the unmanaged count of ' + lifecycleId + ' to ' + parsed.count + ' in ' + req.tenantId);
    res.json(result);
  } catch (err: unknown) {
    if (err instanceof StaleWriteError) {
      res.status(409).json({ error: 'This count was saved by someone else after you loaded it.', code: 'stale_write', current: err.current });
      return;
    }
    if (err instanceof DeviceLifecycleError && err.code === 'lifecycle_not_found') {
      res.status(404).json({ error: 'Lifecycle row not found', code: 'lifecycle_not_found' });
      return;
    }
    if (err instanceof DeviceLifecycleError && err.code === 'not_a_user_device_row') {
      res.status(400).json({ error: 'Unmanaged devices are counted for user device products only', code: 'not_a_user_device_row' });
      return;
    }
    fail(res, req, 'saving the unmanaged device count', err);
  }
});

/** GET /api/v1/device-lifecycle/events -> { events }: the history of counts and drafts, newest first, at most 100 (every role). Digests and lengths only, never the note. */
router.get('/events', async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ events: await listDeviceLifecycleEvents(scopeOf(req), 100) });
  } catch (err: unknown) {
    fail(res, req, 'listing the device lifecycle history', err);
  }
});

/**
 * POST /api/v1/device-lifecycle/drafts/stage (owner / admin): stages a draft POA&M item for every past-end-of-life row that has devices and no draft
 * yet (a row with a draft of ANY status is skipped, so a dismissed draft is never recreated). 200 { staged, skipped, asOf } (staged: the new drafts for
 * display), 409 lifecycle_unverified (the lifecycle table is not verified), 409 poam_not_permitted (the program's framework permits no POA&M, as
 * CMMC Level 1: nothing is staged), 409 no_mapped_controls (the program's framework has no controls an end-of-life item is against), 409
 * program_archived, checked in that order. Staged only: no POA&M item, control status or score changes.
 */
router.post('/drafts/stage', async (req: Request, res: Response): Promise<void> => {
  try {
    if (!lifecycleTable().meta.verified) {
      res.status(409).json({ error: 'The operating system lifecycle table has not been verified', code: 'lifecycle_unverified' });
      return;
    }
    if (!eolDraftsPermitted(req.program!.frameworkId)) {
      res.status(409).json({ error: NOT_PERMITTED_TEXT, code: 'poam_not_permitted' });
      return;
    }
    if (programEolControlIds(req.program!).length === 0) {
      res.status(409).json({ error: 'No controls of this program\'s framework map to end-of-life operating systems', code: 'no_mapped_controls' });
      return;
    }
    const result = await stageEolDrafts(req.program!, actorOf(req));
    if (result.staged.length > 0) console.log('[Device Lifecycle API] ' + req.user!.uid + ' staged ' + result.staged.length + ' end-of-life draft(s) in ' + req.tenantId);
    res.json({ staged: draftViews(result.staged), skipped: result.skipped, asOf: result.asOf });
  } catch (err: unknown) {
    fail(res, req, 'staging end-of-life drafts', err);
  }
});

/**
 * Accepts or dismisses one draft: 200 { draft }, 404 draft_not_found (unknown, or another program's id), 409 draft_resolved (it is not PROPOSED), 409
 * program_archived. Accepting also answers 409 poam_not_permitted when the program's framework permits no POA&M (a draft staged earlier stays
 * PROPOSED); dismissing is always allowed.
 */
function resolveRoute(status: 'ACCEPTED' | 'DISMISSED') {
  return async (req: Request, res: Response): Promise<void> => {
    const id = String(req.params.id);
    if (status === 'ACCEPTED' && !eolDraftsPermitted(req.program!.frameworkId)) {
      res.status(409).json({ error: NOT_PERMITTED_TEXT, code: 'poam_not_permitted' });
      return;
    }
    try {
      const draft = await resolveEolDraft(scopeOf(req), id, status, actorOf(req));
      console.log('[Device Lifecycle API] ' + req.user!.uid + ' ' + status.toLowerCase() + ' draft ' + id + ' in ' + req.tenantId);
      res.json({ draft: draftViews([draft])[0] });
    } catch (err: unknown) {
      if (err instanceof DeviceLifecycleError && err.code === 'draft_not_found') {
        res.status(404).json({ error: 'Draft not found', code: 'draft_not_found' });
        return;
      }
      if (err instanceof DeviceLifecycleError && err.code === 'draft_resolved') {
        res.status(409).json({ error: 'This draft was already accepted or dismissed', code: 'draft_resolved' });
        return;
      }
      fail(res, req, 'resolving the end-of-life draft', err);
    }
  };
}

router.post('/drafts/:id/accept', resolveRoute('ACCEPTED'));
router.post('/drafts/:id/dismiss', resolveRoute('DISMISSED'));

export default router;
