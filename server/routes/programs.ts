import { Router, Request, Response } from 'express';
import {
  ProgramError,
  type ProgramErrorCode,
  adoptLegacyRowsOnce,
  archiveProgram,
  createProgram,
  deleteProgram,
  getProgram,
  getProgramMetrics,
  listPrograms,
  listProgramEvents,
  resolveVmTargetProgram,
  setTenantDefaultProgram,
  setVmTargetProgram,
  unarchiveProgram,
  updateProgram,
  type Program,
  type ProgramPatch,
} from '../programs';
import { changeProgramAssets, getProgramBoundary, listAssetMemberships, parseAssetChange } from '../programAssets';
import { getUserDefaultProgramId } from '../userProgramDefaults';
import { requireWriteRole } from '../middleware/roleGuard';
import { ensureActiveTenant, ensureOwnerRole } from './tenantGuards';
import { errorMessage } from '../../src/utils/errors';
import { countOpenPoamItems, countOverdueWithoutItem } from '../vm/findingsStore';
import { loadTierRules } from '../vm/remediationStore';
import { isPoamAutocreateEnabled } from '../vm/transitions';
import type { VmTargetPreview } from '../../src/types/vm';

/**
 * The programs of a tenant (authorization boundaries): /api/v1/tenants/:tenantId/programs. Mounted by routes/tenants.ts after
 * authMiddleware, without the programContext middleware: a program is named in the URL here, and an archived one can be unarchived.
 * Creating, editing and archiving are for TENANT_OWNER, TENANT_ADMIN and MSP_ADMIN (requireWriteRole), deleting for TENANT_OWNER
 * and MSP_ADMIN only; every role may read.
 */
const router = Router({ mergeParams: true });

router.use(requireWriteRole);

const STATUS_BY_CODE: Record<ProgramErrorCode, number> = {
  invalid_name: 400,
  invalid_baseline: 400,
  framework_immutable: 400,
  framework_not_enabled: 403,
  program_not_found: 404,
  program_required: 409,
  program_name_taken: 409,
  program_limit: 409,
  program_archived: 409,
  scoping_conflict: 409,
  program_not_empty: 409,
  invalid_scoping: 400,
  invalid_vm_target: 400,
  invalid_stack_profile: 400,
  invalid_sprs_goal: 400,
  invalid_ssp_report_options: 400,
  invalid_asset_ids: 400,
  unknown_assets: 400,
  program_is_vm_target: 409,
  not_implemented: 501,
};

/** Answers a ProgramError with its status and `code`; anything else is a 500. */
function fail(res: Response, err: unknown, what: string): void {
  if (err instanceof ProgramError) {
    res.status(STATUS_BY_CODE[err.code] ?? 400).json({ error: err.message, code: err.code, ...(err.details ?? {}) });
    return;
  }
  console.error(`[Programs API] Failed to ${what}:`, errorMessage(err));
  res.status(500).json({ error: `Failed to ${what}` });
}

const idOf = (req: Request): string => String(req.params.id);

/** The frameworks whose programs can be the VM target (the same list as VM_TARGET_FRAMEWORKS in ../programs, which does not export it). */
const VM_TARGET_FRAMEWORK_IDS: readonly string[] = ['CMMC_L1', 'CMMC_L2'];

/**
 * GET /api/v1/tenants/:tenantId/programs[?includeArchived=true]
 * The tenant's programs, the organization default first, each with its metrics ({ documented, total, evidence, openPoam, controlPoam }) and `isMyDefault`
 * (the signed-in user's personal default). A tenant with no program gets an empty list: nothing is created here.
 */
router.get('/', async (req: Request, res: Response): Promise<void> => {
  if (!ensureActiveTenant(req, res)) return;
  const tenantId = req.tenantId!;
  try {
    await adoptLegacyRowsOnce(tenantId);
    const programs = await listPrograms(tenantId, { includeArchived: req.query.includeArchived === 'true' });
    const mine = await getUserDefaultProgramId(tenantId, req.user?.uid ?? '');
    const withMetrics = await Promise.all(programs.map(async (p) => ({ ...p, isMyDefault: p.id === mine, metrics: await getProgramMetrics(p) })));
    res.json({ tenantId, totalCount: withMetrics.length, programs: withMetrics });
  } catch (err: unknown) {
    fail(res, err, 'list the programs');
  }
});

/**
 * GET /api/v1/tenants/:tenantId/programs/asset-memberships
 * -> { memberships: [{ programId, archived, assetIds }] }: the assets each program declares in its boundary, every program (archived
 * ones included) in the order of the program list. Declared before the /:id routes.
 */
router.get('/asset-memberships', async (req: Request, res: Response): Promise<void> => {
  if (!ensureActiveTenant(req, res)) return;
  const tenantId = req.tenantId!;
  try {
    res.json({ memberships: await listAssetMemberships(tenantId) });
  } catch (err: unknown) {
    fail(res, err, 'list the asset memberships');
  }
});

/**
 * POST /api/v1/tenants/:tenantId/programs
 * Body: { name, frameworkId, baseline?, privacyBaseline?, scoping?, description?, systemBoundarySummary?, seed?: { cloneFrom: programId } }.
 * 201 { program }. The framework must be enabled for the tenant (403 framework_not_enabled); NIST SP 800-53 takes LOW, MODERATE or HIGH,
 * and may add the privacy baseline (privacyBaseline: true; any other framework, or a non-boolean, is a 400 invalid_baseline).
 * `scoping` (NIST SP 800-53 only) is an object of the overlay switches that are on: { nonNetworkedOnly?, noWireless?, noMobileDevices?, noPiiProcessing? };
 * anything else is a 400 invalid_scoping.
 */
router.post('/', async (req: Request, res: Response): Promise<void> => {
  if (!ensureActiveTenant(req, res)) return;
  const tenantId = req.tenantId!;
  const b = (req.body ?? {}) as Record<string, unknown>;
  const seed = b.seed;
  if (seed !== undefined && seed !== null && (typeof seed !== 'object' || Array.isArray(seed))) {
    res.status(400).json({ error: 'Invalid seed: expected { cloneFrom: programId }', code: 'invalid_seed' });
    return;
  }
  const who = req.user?.name || req.user?.email || req.user?.uid || 'Compliance Assessor';
  try {
    const program = await createProgram(
      tenantId,
      {
        name: b.name as string,
        frameworkId: b.frameworkId as string,
        baseline: b.baseline as string | null | undefined,
        privacyBaseline: b.privacyBaseline as boolean | null | undefined,
        scoping: b.scoping,
        description: b.description as string | undefined,
        systemBoundarySummary: b.systemBoundarySummary as string | undefined,
        seed: (seed ?? null) as { cloneFrom?: string } | null,
      },
      who,
      { source: 'human', actor: who, userId: req.user?.uid ?? null }
    );
    console.log(`[Programs API] ${req.user?.uid} created program ${program.id} (${program.frameworkId}) in ${tenantId}`);
    res.status(201).json({ program });
  } catch (err: unknown) {
    fail(res, err, 'create the program');
  }
});

/**
 * PUT /api/v1/tenants/:tenantId/programs/:id
 * Body: any of { name, description, systemBoundarySummary, scoping, expectedScoping, stackProfile, sprsGoal, sspReportOptions }. sspReportOptions is the SSP report options the export window starts from (#363): exactly the six known booleans, or null for the full plan; anything else is a 400 invalid_ssp_report_options. sprsGoal is the SPRS score a CMMC Level 2 program aims for (a whole number from -203 to 110, or null for the default 110; any other value, or a program that is not CMMC Level 2, is a 400 invalid_sprs_goal). stackProfile is the program's own enclave stack profile (a validated object, or null to fall back to the tenant's; 400 invalid_stack_profile). frameworkId, baseline and privacyBaseline are immutable: sending a different value is a 400.
 * expectedScoping is the overlays the client last saw: when the stored ones differ the answer is 409 scoping_conflict and nothing is written.
 */
router.put('/:id', async (req: Request, res: Response): Promise<void> => {
  if (!ensureActiveTenant(req, res)) return;
  const tenantId = req.tenantId!;
  const b = (req.body ?? {}) as Record<string, unknown>;
  const patch: ProgramPatch = {};
  for (const field of ['name', 'description', 'systemBoundarySummary', 'frameworkId'] as const) {
    if (b[field] === undefined) continue;
    if (typeof b[field] !== 'string') {
      res.status(400).json({ error: `Invalid ${field}: expected text` });
      return;
    }
    patch[field] = b[field] as string;
  }
  if (b.baseline !== undefined) patch.baseline = b.baseline as string | null;
  if (b.privacyBaseline !== undefined) patch.privacyBaseline = b.privacyBaseline as boolean | null;
  if (b.scoping !== undefined) {
    if (b.scoping === null || typeof b.scoping !== 'object' || Array.isArray(b.scoping)) {
      res.status(400).json({ error: 'Invalid scoping: expected an object of overlay switches', code: 'invalid_scoping' });
      return;
    }
    patch.scoping = b.scoping;
  }
  if (b.expectedScoping !== undefined) {
    if (b.expectedScoping === null || typeof b.expectedScoping !== 'object' || Array.isArray(b.expectedScoping)) {
      res.status(400).json({ error: 'Invalid expectedScoping: expected an object of overlay switches', code: 'invalid_scoping' });
      return;
    }
    patch.expectedScoping = b.expectedScoping;
  }
  if (b.stackProfile !== undefined) patch.stackProfile = b.stackProfile;
  if (b.sprsGoal !== undefined) patch.sprsGoal = b.sprsGoal;
  if (b.sspReportOptions !== undefined) patch.sspReportOptions = b.sspReportOptions;
  const who = req.user?.name || req.user?.email || req.user?.uid || 'Compliance Assessor';
  try {
    const program = await updateProgram(tenantId, idOf(req), patch, { actor: who, userId: req.user?.uid ?? null });
    res.json({ program });
  } catch (err: unknown) {
    fail(res, err, 'update the program');
  }
});

/**
 * PUT /api/v1/tenants/:tenantId/programs/:id/default
 * Makes the program the organization default (the fallback landing program of everyone who has no personal default). 200 { program }.
 * Owner, Admin or MSP admin only (the write guard of this router). 404 program_not_found, 409 program_archived.
 */
router.put('/:id/default', async (req: Request, res: Response): Promise<void> => {
  if (!ensureActiveTenant(req, res)) return;
  try {
    const program = await setTenantDefaultProgram(req.tenantId!, idOf(req));
    console.log(`[Programs API] ${req.user?.uid} set program ${program.id} as the default in ${req.tenantId}`);
    res.json({ program });
  } catch (err: unknown) {
    fail(res, err, 'set the default program');
  }
});

/**
 * PUT /api/v1/tenants/:tenantId/programs/:id/vm-target
 * Makes the program the tenant's VM target (the program that receives vulnerability-management snapshots and POA&M items); the flag of
 * the previous target is cleared. 200 { program, previousId, openPoamInPrevious }: existing data stays in the previous target, and
 * openPoamInPrevious is how many open POA&M items it still holds. Only a CMMC_L1 / CMMC_L2 program (400 invalid_vm_target), not an
 * archived one (409 program_archived).
 */
router.put('/:id/vm-target', async (req: Request, res: Response): Promise<void> => {
  if (!ensureActiveTenant(req, res)) return;
  const who = req.user?.name || req.user?.email || req.user?.uid || 'Compliance Assessor';
  try {
    const result = await setVmTargetProgram(req.tenantId!, idOf(req), { actor: who, userId: req.user?.uid ?? null });
    console.log(`[Programs API] ${req.user?.uid} set program ${result.program.id} as the VM target in ${req.tenantId}`);
    res.json(result);
  } catch (err: unknown) {
    fail(res, err, 'set the VM target');
  }
});

/**
 * GET /api/v1/tenants/:tenantId/programs/:id/vm-target/preview (every role): what making the program the VM target would mean, nothing is
 * changed. 200 VmTargetPreview { programId, isTarget, eligible, ineligibleReason, currentTargetId, currentTargetExplicit, openPoamInCurrent,
 * overdueWithoutItem, autocreateEnabled }. overdueWithoutItem is about how many open findings are past their deadline with no POA&M item in
 * the program (deadlines can pass before the next run). 404 program_not_found for an unknown id or another tenant's program.
 */
router.get('/:id/vm-target/preview', async (req: Request, res: Response): Promise<void> => {
  if (!ensureActiveTenant(req, res)) return;
  const tenantId = req.tenantId!;
  try {
    const program = await getProgram(tenantId, idOf(req));
    if (!program) throw new ProgramError('program_not_found', 'Program not found');
    const current = await resolveVmTargetProgram(tenantId);
    const ineligibleReason: VmTargetPreview['ineligibleReason'] = program.archivedAt ? 'program_archived' : !VM_TARGET_FRAMEWORK_IDS.includes(program.frameworkId) ? 'invalid_vm_target' : null;
    const now = new Date().toISOString();
    const preview: VmTargetPreview = {
      programId: program.id,
      isTarget: current?.program.id === program.id,
      eligible: ineligibleReason === null,
      ineligibleReason,
      currentTargetId: current?.program.id ?? null,
      currentTargetExplicit: current?.explicit ?? false,
      openPoamInCurrent: current ? await countOpenPoamItems({ tenantId, programId: current.program.id }) : 0,
      // Gaps only (#268): an overdue finding the policy treats as a warning, or that has an approved decision, would not get an item
      overdueWithoutItem: await countOverdueWithoutItem({ tenantId, programId: program.id }, now, undefined, await loadTierRules(tenantId, now)),
      autocreateEnabled: isPoamAutocreateEnabled(),
    };
    res.json(preview);
  } catch (err: unknown) {
    fail(res, err, 'preview the VM target');
  }
});

/**
 * GET /api/v1/tenants/:tenantId/programs/:id/assets
 * -> { programId, declared, assetIds, summary }: the assets the program declares in its boundary. `declared` is false when it names none,
 * and then `summary` (summarizeScope) covers the whole inventory.
 */
router.get('/:id/assets', async (req: Request, res: Response): Promise<void> => {
  if (!ensureActiveTenant(req, res)) return;
  try {
    res.json(await getProgramBoundary(req.tenantId!, idOf(req)));
  } catch (err: unknown) {
    fail(res, err, 'read the program assets');
  }
});

/**
 * PATCH /api/v1/tenants/:tenantId/programs/:id/assets
 * Body: { add?: string[], remove?: string[] } (deltas, so two editors do not overwrite each other). 200 { programId, declared, assetIds, added, removed }.
 * 400 invalid_asset_ids (bad shape, nothing to change, an id in both lists, more than 5000 ids), 400 unknown_assets ({ count }: not in this
 * tenant's inventory), 404 program_not_found, 409 program_archived. Records an assets_changed event (counts and ids) when something changed.
 */
router.patch('/:id/assets', async (req: Request, res: Response): Promise<void> => {
  if (!ensureActiveTenant(req, res)) return;
  const who = req.user?.name || req.user?.email || req.user?.uid || 'Compliance Assessor';
  try {
    const result = await changeProgramAssets(req.tenantId!, idOf(req), parseAssetChange(req.body), { actor: who, userId: req.user?.uid ?? null });
    if (result.added + result.removed > 0) {
      console.log(`[Programs API] ${req.user?.uid} changed the assets of program ${result.programId} in ${req.tenantId} (+${result.added} -${result.removed})`);
    }
    res.json(result);
  } catch (err: unknown) {
    fail(res, err, 'change the program assets');
  }
});

/** GET /api/v1/tenants/:tenantId/programs/:id/events[?limit=n] -> { events }: scoping and VM target changes, newest first (booleans and ids only). */
router.get('/:id/events', async (req: Request, res: Response): Promise<void> => {
  if (!ensureActiveTenant(req, res)) return;
  try {
    const program = await getProgram(req.tenantId!, idOf(req));
    if (!program) throw new ProgramError('program_not_found', 'Program not found');
    const limit = Number(req.query.limit);
    res.json({ events: await listProgramEvents({ tenantId: program.tenantId, programId: program.id }, Number.isFinite(limit) && limit > 0 ? limit : undefined) });
  } catch (err: unknown) {
    fail(res, err, 'read the program events');
  }
});

/**
 * POST /api/v1/tenants/:tenantId/programs/:id/archive: reads stay possible, writes are refused. Archiving the default program makes the
 * oldest active one the default; archiving the last active program leaves the tenant with none. Not the VM target (409 program_is_vm_target).
 */
router.post('/:id/archive', async (req: Request, res: Response): Promise<void> => {
  if (!ensureActiveTenant(req, res)) return;
  try {
    res.json({ program: await archiveProgram(req.tenantId!, idOf(req)) });
  } catch (err: unknown) {
    fail(res, err, 'archive the program');
  }
});

/** POST /api/v1/tenants/:tenantId/programs/:id/unarchive */
router.post('/:id/unarchive', async (req: Request, res: Response): Promise<void> => {
  if (!ensureActiveTenant(req, res)) return;
  try {
    res.json({ program: await unarchiveProgram(req.tenantId!, idOf(req)) });
  } catch (err: unknown) {
    fail(res, err, 'unarchive the program');
  }
});

/**
 * DELETE /api/v1/tenants/:tenantId/programs/:id
 * Tenant Owner or MSP admin only (an Admin can archive but not delete: 403 owner_required).
 * 204. Never one that holds evidence, SSP imports or POA&M items (409 program_not_empty, with the counts): archive those instead.
 * Deleting the default program makes the oldest active one the default.
 */
router.delete('/:id', async (req: Request, res: Response): Promise<void> => {
  if (!ensureActiveTenant(req, res) || !ensureOwnerRole(req, res)) return;
  try {
    await deleteProgram(req.tenantId!, idOf(req));
    res.status(204).end();
  } catch (err: unknown) {
    fail(res, err, 'delete the program');
  }
});

/** GET /api/v1/tenants/:tenantId/programs/:id/metrics -> { documented, total, evidence, openPoam, controlPoam } (openPoam: vulnerability items; controlPoam: control entries not MET) */
router.get('/:id/metrics', async (req: Request, res: Response): Promise<void> => {
  if (!ensureActiveTenant(req, res)) return;
  try {
    const program: Program | null = await getProgram(req.tenantId!, idOf(req));
    if (!program) throw new ProgramError('program_not_found', 'Program not found');
    res.json(await getProgramMetrics(program));
  } catch (err: unknown) {
    fail(res, err, 'read the program metrics');
  }
});

export default router;
