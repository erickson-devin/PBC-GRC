import { Router, Request, Response } from 'express';
import { createHash } from 'node:crypto';
import type { ProgramScope } from '../db';
import { readObjectives, writeObjectiveLabels, type ObjectiveActor } from '../controlObjectives';
import { ensureObjectiveCatalogCurrent } from '../objectiveCatalogMigration';
import { programCatalogIds } from '../programs';
import { getVendor } from '../inventory/registerStore';
import { createImport, deleteImport, getImport, getSuggestion, listImports, listSuggestions, setReviewState, type ImportActor } from '../responsibilityImport/store';
import { ensureControlInFrameworkPolicy, ensureFrameworkEnabled } from '../middleware/frameworkGuard';
import { requireWriteRole } from '../middleware/roleGuard';
import { parseResponsibilityMatrix } from '../../src/data/responsibilityImport/crmCsv';
import { resolveCrmRow } from '../../src/data/responsibilityImport/resolveIds';
import { isCrmImportFramework, MAX_CRM_CSV_BYTES, MAX_CRM_SUGGESTIONS, type ResponsibilitySuggestion, type ResponsibilitySuggestionView } from '../../src/types/responsibilityImport';
import { errorMessage } from '../../src/utils/errors';

const router = Router();

// Read-only roles (ASSESSOR, VIEWER) may GET but never POST / DELETE: requireWriteRole lets GET through for every role.
router.use(requireWriteRole);

/** The tenant and program of the request (set by authMiddleware and the programContext middleware that is mounted before this router). */
const scopeOf = (req: Request): ProgramScope => ({ tenantId: req.tenantId!, programId: req.programId! });

const nameOf = (req: Request): string => req.user?.name || req.user?.email || 'Compliance Assessor';

/** The signed-in user, as recorded with a decision: never a name taken from the request body. */
const importActorOf = (req: Request): ImportActor => ({ actor: nameOf(req), userId: req.user?.uid ?? null });

/** An accepted label is recorded in the objective history as a person's change (source 'human', no new source value). */
const objectiveActorOf = (req: Request): ObjectiveActor => ({ source: 'human', actor: nameOf(req), userId: req.user?.uid ?? null });

function fail(res: Response, req: Request, what: string, err: unknown): void {
  // errorMessage only: a database error can carry the row's values, and nothing of the file may reach the log
  console.error(`[Responsibility Imports API] Error ${what} for tenant ${req.tenantId}:`, errorMessage(err));
  res.status(500).json({ error: `Failed ${what}` });
}

const notFound = (res: Response): void => {
  res.status(404).json({ error: 'Import or suggestion not found', code: 'import_not_found' });
};

/** Brings a CMMC program's stored answers up to the current objective catalog before they are read or changed (never throws; see objectiveCatalogMigration.ts). */
const catalogCurrent = (req: Request): Promise<unknown> => ensureObjectiveCatalogCurrent(scopeOf(req), req.program?.frameworkId, req.program);

/**
 * GET /api/v1/responsibility-imports -> { imports }: the program's imports, newest first (every role). Counts, ids and who imported only: the file, its name
 * and the provider's name are not stored.
 */
router.get('/', async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ imports: await listImports(scopeOf(req)) });
  } catch (err: unknown) {
    fail(res, req, 'listing the responsibility imports', err);
  }
});

/**
 * POST /api/v1/responsibility-imports (owner / admin / MSP, by requireWriteRole)
 * Body { csv, providerVendorId }: a provider's responsibility matrix as CSV text and the vendor of the register it belongs to. Every row that says Shared (or Hybrid) or
 * Inherited (or Provider, CSP) for a control or objective of the program becomes a PENDING suggestion, one per objective; Own rows and rows that name nothing are skipped
 * (fixed reason codes, never a cell). Nothing changes until a suggestion is accepted. 201 { import, suggestions, skipped }, 413 csv_too_large (over 1 MiB),
 * 400 framework_not_supported (the program is not CMMC Level 1 / 2 or NIST SP 800-171 Rev. 3), 400 csv_invalid (no header, no responsibility or control column, too many rows,
 * a NUL byte), 400 too_many_suggestions (more than 2000), 404 vendor_not_found, 403 framework_not_enabled, 409 program_archived.
 * The file text is parsed in memory and dropped: only its SHA-256, byte length and counts are stored, and nothing of it is logged.
 */
router.post('/', async (req: Request, res: Response): Promise<void> => {
  const body = (req.body ?? {}) as { csv?: unknown; providerVendorId?: unknown };
  if (typeof body.csv !== 'string' || typeof body.providerVendorId !== 'string' || body.providerVendorId === '' || body.providerVendorId.length > 64) {
    res.status(400).json({ error: 'csv and providerVendorId are required', code: 'invalid_request' });
    return;
  }
  const csv = body.csv;
  const bytes = Buffer.byteLength(csv, 'utf8');
  if (bytes > MAX_CRM_CSV_BYTES) {
    res.status(413).json({ error: 'The file is too large', code: 'csv_too_large' });
    return;
  }
  const program = req.program!;
  if (!isCrmImportFramework(program.frameworkId)) {
    res.status(400).json({ error: 'A responsibility matrix can be imported into CMMC Level 1, CMMC Level 2 and NIST SP 800-171 Rev. 3 programs only', code: 'framework_not_supported' });
    return;
  }
  if (!(await ensureFrameworkEnabled(req, res, program.frameworkId))) return;
  try {
    const catalog = programCatalogIds(program);
    const matrix = parseResponsibilityMatrix(csv, (control, objective, objectiveId) => resolveCrmRow(program.frameworkId, catalog, control, objective, objectiveId));
    if (matrix.errors.length > 0) {
      res.status(400).json({ error: 'The file could not be read as a responsibility matrix', code: 'csv_invalid' });
      return;
    }
    if (matrix.rows.length > MAX_CRM_SUGGESTIONS) {
      res.status(400).json({ error: `A file can stage at most ${MAX_CRM_SUGGESTIONS} suggestions`, code: 'too_many_suggestions' });
      return;
    }
    const vendor = await getVendor(req.tenantId!, body.providerVendorId);
    if (!vendor) {
      res.status(404).json({ error: 'The vendor was not found in this organization', code: 'vendor_not_found' });
      return;
    }
    const created = await createImport(
      scopeOf(req),
      {
        providerVendorId: vendor.id,
        frameworkId: program.frameworkId,
        csvSha256: createHash('sha256').update(csv, 'utf8').digest('hex'),
        csvBytes: bytes,
        rowCount: matrix.rowCount,
        skippedCount: matrix.skipped.length,
      },
      matrix.rows.map((r) => ({ controlId: r.controlId, objectiveId: r.objectiveId, responsibility: r.responsibility, providerVendorId: vendor.id, sourceLine: r.line })),
      importActorOf(req)
    );
    console.log('[Responsibility Imports API] ' + req.user!.uid + ' imported ' + created.import.id + ' (' + created.suggestions.length + ' suggestions, ' + matrix.skipped.length + ' skipped) in ' + req.tenantId);
    res.status(201).json({ import: created.import, suggestions: created.suggestions, skipped: matrix.skipped });
  } catch (err: unknown) {
    fail(res, req, 'importing the responsibility matrix', err);
  }
});

/**
 * GET /api/v1/responsibility-imports/:id -> { import, suggestions } (every role): each suggestion carries `current` (the objective's label and provider now, null when it has
 * no row) and `conflict` (the objective already has a different Shared / Inherited label or provider, so accepting needs replace). 404 import_not_found.
 */
router.get('/:id', async (req: Request, res: Response): Promise<void> => {
  const scope = scopeOf(req);
  try {
    const imp = await getImport(scope, String(req.params.id));
    if (!imp) {
      notFound(res);
      return;
    }
    await catalogCurrent(req);
    const [suggestions, objectives] = await Promise.all([listSuggestions(scope, imp.id), readObjectives(scope)]);
    const byId = new Map(objectives.map((o) => [o.objectiveId, o]));
    const view = suggestions.map((s): ResponsibilitySuggestionView => {
      const row = byId.get(s.objectiveId);
      const current = row ? { responsibility: row.responsibility, providerVendorId: row.providerVendorId } : null;
      const conflict = current !== null && current.responsibility !== 'OWN' && (current.responsibility !== s.responsibility || current.providerVendorId !== s.providerVendorId);
      return { ...s, current, conflict };
    });
    res.json({ import: imp, suggestions: view });
  } catch (err: unknown) {
    fail(res, req, 'reading the responsibility import', err);
  }
});

/**
 * POST /api/v1/responsibility-imports/:id/suggestions/:sid/accept (write roles). Body { replace? }: sets the objective's responsibility label and provider (a label only: no status,
 * roll-up, score or POA&M change; the history records the person). 200 { suggestion }, 409 label_conflict (the objective has a different Shared / Inherited label or provider and
 * replace is not true: nothing changes), 409 suggestion_already_decided, 404 import_not_found, 403 framework_not_enabled, 409 program_archived. A provider that has left the vendor
 * register since the file was read is stored as none.
 */
router.post('/:id/suggestions/:sid/accept', async (req: Request, res: Response): Promise<void> => {
  const scope = scopeOf(req);
  const importId = String(req.params.id);
  const replace = ((req.body ?? {}) as { replace?: unknown }).replace === true;
  try {
    const s = await getSuggestion(scope, importId, String(req.params.sid));
    if (!s) {
      notFound(res);
      return;
    }
    if (s.reviewState !== 'PENDING') {
      res.status(409).json({ error: 'This suggestion was already decided', code: 'suggestion_already_decided' });
      return;
    }
    if (!(await ensureControlInFrameworkPolicy(req, res, s.controlId))) return;
    await catalogCurrent(req);
    const [written] = await writeObjectiveLabels(
      scope,
      [{ objectiveId: s.objectiveId, controlId: s.controlId, responsibility: s.responsibility, providerVendorId: s.providerVendorId }],
      objectiveActorOf(req),
      { replace, dropUnknownProvider: true }
    );
    if (written?.result === 'kept_existing') {
      res.status(409).json({ error: 'The objective already has a different label', code: 'label_conflict' });
      return;
    }
    const decided = await setReviewState(scope, importId, s.id, 'ACCEPTED', importActorOf(req));
    if (!decided) {
      res.status(409).json({ error: 'This suggestion was already decided', code: 'suggestion_already_decided' });
      return;
    }
    console.log('[Responsibility Imports API] ' + req.user!.uid + ' accepted suggestion ' + s.id + ' of ' + importId + ' in ' + req.tenantId);
    res.json({ suggestion: decided as ResponsibilitySuggestion });
  } catch (err: unknown) {
    fail(res, req, 'accepting the suggestion', err);
  }
});

/**
 * POST /api/v1/responsibility-imports/:id/suggestions/:sid/reject (write roles): records the decision and changes no objective. 200 { suggestion }, 409 suggestion_already_decided,
 * 404 import_not_found, 409 program_archived.
 */
router.post('/:id/suggestions/:sid/reject', async (req: Request, res: Response): Promise<void> => {
  const scope = scopeOf(req);
  const importId = String(req.params.id);
  try {
    const s = await getSuggestion(scope, importId, String(req.params.sid));
    if (!s) {
      notFound(res);
      return;
    }
    const decided = s.reviewState === 'PENDING' ? await setReviewState(scope, importId, s.id, 'REJECTED', importActorOf(req)) : null;
    if (!decided) {
      res.status(409).json({ error: 'This suggestion was already decided', code: 'suggestion_already_decided' });
      return;
    }
    console.log('[Responsibility Imports API] ' + req.user!.uid + ' rejected suggestion ' + s.id + ' of ' + importId + ' in ' + req.tenantId);
    res.json({ suggestion: decided });
  } catch (err: unknown) {
    fail(res, req, 'rejecting the suggestion', err);
  }
});

/** DELETE /api/v1/responsibility-imports/:id (write roles): removes the import and its suggestions; labels already accepted stay. 204, 404 import_not_found, 409 program_archived. */
router.delete('/:id', async (req: Request, res: Response): Promise<void> => {
  const importId = String(req.params.id);
  try {
    if (!(await deleteImport(scopeOf(req), importId))) {
      notFound(res);
      return;
    }
    console.log('[Responsibility Imports API] ' + req.user!.uid + ' deleted import ' + importId + ' in ' + req.tenantId);
    res.status(204).end();
  } catch (err: unknown) {
    fail(res, req, 'deleting the responsibility import', err);
  }
});

export default router;
