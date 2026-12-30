import { Request, Response, NextFunction } from 'express';
import { adoptLegacyRowsOnce, getProgram, getTenantDefaultProgram } from '../programs';
import { errorMessage } from '../../src/utils/errors';

/** The same shape the tenant id has: letters, digits, underscore and hyphen (the ids are UUIDs, or VARCHAR(64) ones). */
const PROGRAM_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const READ_ONLY_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Resolves the program (authorization boundary) a request runs in, from the stateless `x-program-id` header, and sets req.programId and
 * req.program. Must run after authMiddleware, which sets req.tenantId.
 *   - header absent: the tenant's organization default program (the tenant's legacy rows are adopted on first use); a tenant with no
 *     program gets 409 program_required (a program is never created implicitly);
 *   - header malformed: 400; unknown, or another tenant's program: 404 program_not_found (the two are indistinguishable);
 *   - archived program: reads (GET / HEAD / OPTIONS) go through, any other method is refused with 409 program_archived (the two named
 *     exceptions below: programReadContext and programExportContext).
 * It is not mounted on /tenants/:tenantId/programs (the programs API works on archived programs and names them in the URL).
 */
export async function programContext(req: Request, res: Response, next: NextFunction): Promise<void> {
  await resolveProgram(req, res, next, true);
}

/**
 * Like programContext, but a request without the header and a tenant with no default program goes on with no program (req.programId
 * stays unset). For routes that mostly work tenant-wide (the VM module). A supplied header is validated exactly the same way.
 */
export async function optionalProgramContext(req: Request, res: Response, next: NextFunction): Promise<void> {
  await resolveProgram(req, res, next, false);
}

/**
 * Like programContext, for a route that only READS although it is not a GET (the global search takes its query in a POST body, so it never lands in a
 * URL or an access log): the archived-program refusal of non-GET methods is skipped. It must never be mounted on a route that writes.
 */
export async function programReadContext(req: Request, res: Response, next: NextFunction): Promise<void> {
  await resolveProgram(req, res, next, true, true);
}

/**
 * Like programContext, only for recording that a program's document was exported (#423): an archived program can still be exported, so
 * the refusal is skipped. The route adds one history row and changes nothing in the program; mount it on nothing else.
 */
export async function programExportContext(req: Request, res: Response, next: NextFunction): Promise<void> {
  await resolveProgram(req, res, next, true, true);
}

async function resolveProgram(req: Request, res: Response, next: NextFunction, required: boolean, readOnly = false): Promise<void> {
  const tenantId = req.tenantId;
  if (!tenantId) {
    res.status(401).json({ error: 'Unauthorized: no tenant context' });
    return;
  }
  const raw = req.headers['x-program-id'];
  const header = Array.isArray(raw) ? raw[0] : raw;
  if (header !== undefined && (typeof header !== 'string' || !PROGRAM_ID_PATTERN.test(header))) {
    res.status(400).json({ error: 'Invalid x-program-id header format' });
    return;
  }

  try {
    // Always: it also adopts the tenant's legacy rows (no program yet), which a read counts as the program's own until then
    await adoptLegacyRowsOnce(tenantId);
    const program = header === undefined ? await getTenantDefaultProgram(tenantId) : await getProgram(tenantId, header);
    if (!program && header === undefined) {
      if (!required) {
        next();
        return;
      }
      res.status(409).json({ error: 'This tenant has no program yet: create one first', code: 'program_required' });
      return;
    }
    if (!program) {
      res.status(404).json({ error: 'Program not found', code: 'program_not_found' });
      return;
    }
    if (program.archivedAt && !readOnly && !READ_ONLY_METHODS.has(req.method)) {
      res.status(409).json({ error: 'This program is archived: it can be read but not changed', code: 'program_archived' });
      return;
    }
    req.programId = program.id;
    req.program = program;
    next();
  } catch (err: unknown) {
    console.error(`[Program Context] Failed to resolve the program for tenant ${tenantId}:`, errorMessage(err));
    res.status(500).json({ error: 'Failed to resolve the program' });
  }
}
