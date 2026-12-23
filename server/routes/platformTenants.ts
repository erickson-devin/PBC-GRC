import { Router, Request, Response } from 'express';
import { isPlatformAdminUser } from '../auth/platformAdmin';
import { recordAccountEvent } from '../auth/accountEvents';
import { listPlatformTenants, setTenantSuspension } from '../db';
import { requireAdminStepUp } from './auth';
import { TENANT_ID_PATTERN } from './tenants';

/**
 * Organization suspension (issue #416), mounted at /api/v1/platform/tenants behind authOnlyMiddleware. Platform administrators only.
 * GET / (issue #424) -> 200 { tenants: [{ id, name, suspendedAt, memberCount, isMember }], truncated }, by name then id.
 * PUT /:tenantId/suspension { suspended, code } -> 200 { tenantId, suspended, suspendedAt, changed }. The id and `suspended` are checked first
 * (400 invalid_request), then the administrator's step-up code (requireAdminStepUp), then the organization (404 not_found). Asking for the
 * current state answers changed: false and records nothing. No organization name or id is logged.
 */
const router = Router();

const FORBIDDEN = { error: 'Forbidden: only a platform administrator can suspend or reactivate an organization' };

router.get('/', async (req: Request, res: Response): Promise<void> => {
  try {
    if (!(await isPlatformAdminUser(req.user))) {
      res.status(403).json({ error: 'Forbidden: only a platform administrator can list the organizations' });
      return;
    }
    const list = await listPlatformTenants(req.user!.uid);
    res.setHeader('Cache-Control', 'no-store');
    res.json(list);
  } catch {
    console.error('[PlatformTenants] Listing the organizations failed');
    res.status(500).json({ error: 'The organizations could not be listed' });
  }
});

router.put('/:tenantId/suspension', async (req: Request, res: Response): Promise<void> => {
  try {
    if (!(await isPlatformAdminUser(req.user))) {
      res.status(403).json(FORBIDDEN);
      return;
    }
    const tenantId = String(req.params.tenantId);
    const suspended: unknown = req.body?.suspended;
    if (!TENANT_ID_PATTERN.test(tenantId) || typeof suspended !== 'boolean') {
      res.status(400).json({ error: 'Expected an organization id and suspended: true or false', reason: 'invalid_request' });
      return;
    }
    if (!(await requireAdminStepUp(req, res, 'tenant-suspension'))) return;
    const uid = req.user!.uid;
    const result = await setTenantSuspension(tenantId, suspended, (client) =>
      recordAccountEvent({ actorKind: 'admin', actorUserId: uid, targetUserId: uid, action: suspended ? 'tenant_suspended' : 'tenant_reactivated', scopeTenantId: tenantId }, client)
    );
    if (!result) {
      res.status(404).json({ error: 'Organization not found', reason: 'not_found' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ tenantId, suspended: result.suspendedAt !== null, suspendedAt: result.suspendedAt, changed: result.changed });
  } catch {
    console.error('[PlatformTenants] Changing the suspension of an organization failed');
    res.status(500).json({ error: 'The organization could not be updated' });
  }
});

export default router;
