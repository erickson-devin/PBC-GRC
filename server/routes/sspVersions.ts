import { Router, Request, Response } from 'express';
import type { ProgramScope } from '../db';
import { readProgramControlFacts } from '../programSummary';
import { readSspReviews } from '../sspReviews';
import { approveSspVersion, createSspVersion, deleteSspVersion, listSspVersions, SspRecordError, type RecordActor } from '../sspVersions/store';
import { requireWriteRole } from '../middleware/roleGuard';
import { ensureOwnerRole } from './tenantGuards';
import { sprsAppliesTo } from '../../src/data/reports/sprsCompiler';
import type { SspSectionId } from '../../src/data/ssp/sspSections';
import { validateCreateSspVersion, type CreateSspVersionResponse, type SspVersionSectionReview } from '../../src/types/sspVersions';
import { errorMessage } from '../../src/utils/errors';

const router = Router();

// Read-only roles (ASSESSOR, VIEWER) may GET but never POST / DELETE: requireWriteRole lets GET through for every role.
router.use(requireWriteRole);

/** The tenant and program of the request (set by authMiddleware and the programContext middleware that is mounted before this router). */
const scopeOf = (req: Request): ProgramScope => ({ tenantId: req.tenantId!, programId: req.programId! });

/** The signed-in user, as recorded: never a name taken from the request body. Null when the session carries no user id. */
const actorOf = (req: Request): RecordActor | null => {
  const uid = req.user?.uid;
  return uid ? { userId: uid, name: req.user?.name || req.user?.email || uid, role: String(req.tenantRole ?? 'UNKNOWN') } : null;
};

function fail(res: Response, req: Request, what: string, err: unknown): void {
  // errorMessage only: a database error can carry the row's values
  console.error(`[SSP Versions API] Error ${what} for tenant ${req.tenantId}:`, errorMessage(err));
  res.status(500).json({ error: `Failed ${what}` });
}

/** The answer to a store refusal: not found is 404, every other refusal is a conflict with the record's state. Anything else is not ours (false). */
function refuse(res: Response, err: unknown): boolean {
  if (!(err instanceof SspRecordError)) return false;
  res.status(err.code === 'version_not_found' ? 404 : 409).json({ error: 'That cannot be done to this SSP version', code: err.code });
  return true;
}

/** The version number of a `:n` parameter, or null (not a positive whole number of at most nine digits). */
const versionNumberOf = (req: Request): number | null => (/^[1-9]\d{0,8}$/.test(String(req.params.n)) ? Number(req.params.n) : null);

const unknownActor = (res: Response): void => {
  res.status(403).json({ error: 'The user could not be identified', code: 'actor_unknown' });
};

const versionNotFound = (res: Response): void => {
  res.status(404).json({ error: 'That cannot be done to this SSP version', code: 'version_not_found' });
};

/** GET /api/v1/ssp-versions -> { versions }: the program's stored SSP versions, newest first, with each one's status (every role). */
router.get('/', async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ versions: await listSspVersions(scopeOf(req)) });
  } catch (err: unknown) {
    fail(res, req, 'listing the SSP versions', err);
  }
});

/**
 * POST /api/v1/ssp-versions (owner / admin / MSP, by requireWriteRole)
 * Body { documentType, contentSha256, contentLength, fileFormat?, clientSprsScore? }: the SHA-256 and byte length of the SSP the person generated. The text is
 * never sent or stored. The SPRS score, the POA&M dates, the control count and the section sign-offs are read here, from what is stored: a client's score only
 * decides `differs` in the answer. 201 { version, sprs }.
 */
router.post('/', async (req: Request, res: Response): Promise<void> => {
  const parsed = validateCreateSspVersion(req.body);
  if (!parsed.ok) {
    res.status(400).json({ error: 'The SSP version is not valid', code: 'invalid_ssp_version', field: parsed.field });
    return;
  }
  const who = actorOf(req);
  if (!who) {
    unknownActor(res);
    return;
  }
  const scope = scopeOf(req);
  const program = req.program!;
  const input = parsed.value;
  try {
    const today = new Date().toISOString().slice(0, 10);
    const [facts, reviews] = await Promise.all([readProgramControlFacts(program, today, { sprs: true }), readSspReviews(scope)]);
    const sectionReviews: SspVersionSectionReview[] = reviews.sections.map((s) => ({ sectionId: s.sectionId as SspSectionId, digest: s.currentDigest, reviewed: s.reviewed, reviewId: s.latest?.id ?? null }));
    const serverScore = facts.sprs?.score ?? null;
    const version = await createSspVersion(
      scope,
      {
        documentType: input.documentType,
        fileFormat: input.fileFormat,
        frameworkId: program.frameworkId,
        baseline: program.baseline ?? null,
        scoping: Object.entries(program.scoping)
          .filter(([, on]) => on === true)
          .map(([key]) => key)
          .sort(),
        controlCount: facts.controlCount,
        contentSha256: input.contentSha256,
        contentLength: input.contentLength,
        sprsScore: serverScore,
        sprsStatus: facts.sprs ? facts.sprs.scoreStatus : null,
        poamLatestDate: facts.poam.latestDate,
        poamOpenCount: facts.poam.openCount,
        poamUndatedCount: facts.poam.undatedCount,
        sectionReviews,
      },
      who
    );
    const clientScore = input.clientSprsScore ?? null;
    const body: CreateSspVersionResponse = {
      version,
      sprs: {
        serverScore,
        serverStatus: version.sprsStatus,
        clientScore,
        differs: input.clientSprsScore !== undefined && sprsAppliesTo(program.frameworkId) && input.clientSprsScore !== serverScore,
      },
    };
    res.status(201).json(body);
  } catch (err: unknown) {
    fail(res, req, 'saving the SSP version', err);
  }
});

/** POST /api/v1/ssp-versions/:n/approve (owner level) -> { version }: a draft becomes the approved version. Approved versions are never changed. */
router.post('/:n/approve', async (req: Request, res: Response): Promise<void> => {
  if (!ensureOwnerRole(req, res)) return;
  const n = versionNumberOf(req);
  if (n === null) {
    versionNotFound(res);
    return;
  }
  const who = actorOf(req);
  if (!who) {
    unknownActor(res);
    return;
  }
  try {
    res.json({ version: await approveSspVersion(scopeOf(req), n, who) });
  } catch (err: unknown) {
    if (!refuse(res, err)) fail(res, req, 'approving the SSP version', err);
  }
});

/** DELETE /api/v1/ssp-versions/:n (write roles) -> { version }: a draft is deleted (it stays listed as DELETED and keeps its number). An approved version cannot be deleted. */
router.delete('/:n', async (req: Request, res: Response): Promise<void> => {
  const n = versionNumberOf(req);
  if (n === null) {
    versionNotFound(res);
    return;
  }
  const who = actorOf(req);
  if (!who) {
    unknownActor(res);
    return;
  }
  try {
    res.json({ version: await deleteSspVersion(scopeOf(req), n, who) });
  } catch (err: unknown) {
    if (!refuse(res, err)) fail(res, req, 'deleting the SSP version', err);
  }
});

export default router;
