import { listTenantMembers, queryWithProgram, type ProgramScope } from './db';
import { readControlAssessments } from './controlAssessments';
import { readControlPoam } from './controlPoam';
import { readSspReviews } from './sspReviews';
import { readSspMetadata } from './sspMetadata';
import { summarizeOpenVmPoamDates } from './vm/findingsStore';
import { programCatalogControls } from './programCatalog';
import { programCatalogIds, resolveVmTargetProgram, type Program } from './programs';
import { listTools } from './inventory/registerStore';
import { readDataInventory, readProgramInventory } from './inventory/programInventoryStore';
import { listDocuments } from './documents/registerStore';
import { listSources, listRuns } from './vm/store';
import { listVmTokens } from './vm/tokens';
import { latestSnapshotAt } from './vm/snapshotWriter';
import { loadAssigneeContext, programResponsibilities, teamsOfUser } from './assignments/assignmentsService';
import { logDetail } from './ssp/logDetail';
import { readProgramDocuments } from './documents/programDocumentsStore';
import { EXPECTED_CATALOG, expectedFor } from './documents/expectedCatalog';
import { isInheritedEvidenceCopy } from '../src/data/evidenceRecordView';
import { applicableExpected, expectedStatus, presentCounts } from '../src/data/documents/expectedDocuments';
import { buildSspDocumentsCompletenessInput, buildSspDocumentsSnapshot } from '../src/data/documents/sspDocuments';
import { buildSspInventoryCompletenessInput } from '../src/data/inventory/sspInventory';
import { poamTargetSummary } from '../src/data/dashboard/poamTarget';
import { calculateSprsScore, sprsAppliesTo } from '../src/data/reports/sprsCompiler';
import { SSP_SIGNABLE_SECTION_IDS } from '../src/data/ssp/sspSections';
import { summaryCounts } from '../src/data/documents/documentUiView';
import { CONNECTED_SCANNERS_RUN_LIMIT, latestRunBySource, pushSummary, sourceStatus } from '../src/data/telemetry/vmSourcesView';
import { tokenState } from '../src/data/telemetry/vmTokensView';
import { dueThisWeek } from '../src/data/assignments/assignmentDueView';
import { membershipExpired } from '../src/utils/memberProfile';
import { OWNER_LEVEL_ROLES, canRoleWrite } from '../src/utils/roles';
import type { ControlState, ControlStatus } from '../src/types/cmmc';
import type { SprsScoreResult } from '../src/types/audit';
import type { TenantRole } from '../src/types/tenant';
import type {
  AttentionDocuments,
  AttentionResponsibilities,
  AttentionScanners,
  AttentionSnapshot,
  PoamTargetSummary,
  ProgramAttention,
  ProgramSummary,
} from '../src/types/programSummary';

/**
 * What the program journey bar and the dashboard need of the server (#251, #252): counts, flags and dates only, never a note, a name, a file name or any
 * text a person typed. SSP completeness, the assessment figures and the export gaps are NOT computed here: they need the tenant's fallbacks and the live
 * session, so the client computes them from the same registry as the SSP builder (the two would otherwise disagree). Read-only.
 */

const CONTROL_STATUSES: readonly string[] = ['NOT_STARTED', 'IN_PROGRESS', 'MET', 'NOT_MET'];

/** `now` as YYYY-MM-DD in UTC. */
const utcDay = (now: Date): string => now.toISOString().slice(0, 10);

export async function buildProgramSummary(program: Program, now: Date, viewer: { userId: string | null; role: TenantRole | null | undefined }): Promise<ProgramSummary> {
  const scope: ProgramScope = { tenantId: program.tenantId, programId: program.id };
  const today = utcDay(now);

  // People: owner-level members whose access has not ended, and whether one of the members whose access has not ended is the primary contact
  const members = (await listTenantMembers(program.tenantId)).filter((m) => !membershipExpired(m.profile.accessExpiresOn, now.getTime()));
  const people = {
    ownerLevelMembers: members.filter((m) => (OWNER_LEVEL_ROLES as readonly string[]).includes(m.role)).length,
    primaryContactSet: members.some((m) => m.profile.primaryContact === true),
  };

  // Tools and the data inventory (sections 1.3 and 1.4)
  const [tools, programInventory, data] = await Promise.all([listTools(program.tenantId), readProgramInventory(scope), readDataInventory(scope)]);
  const inventory = buildSspInventoryCompletenessInput({ supported: true, tools, program: programInventory, data, registry: null });

  // Documents (section 1.3.2): the expected documents present, with the shared "present" rule; null for a framework with no catalog
  let documents: ProgramSummary['documents'] = null;
  if (expectedFor(program.frameworkId).length > 0) {
    const [registered, programDocuments, evidence] = await Promise.all([listDocuments(program.tenantId), readProgramDocuments(scope), liveEvidence(scope)]);
    const entries = applicableExpected(EXPECTED_CATALOG, program.frameworkId, programCatalogIds(program));
    const counts = presentCounts(expectedStatus(entries, registered, programDocuments, new Set(evidence.map((e) => e.id)), today));
    const snapshot = buildSspDocumentsSnapshot({
      supported: true,
      documents: registered,
      program: programDocuments,
      evidence,
      today,
      expected: { present: counts.present, total: counts.total },
    });
    documents = { ...buildSspDocumentsCompletenessInput(snapshot), recommendedPresent: counts.recommendedPresent, recommendedTotal: counts.recommendedTotal };
  }

  // Sign-offs: the signable sections whose newest sign-off is current
  const reviews = await readSspReviews(scope);
  const reviewed = reviews.sections.filter((s) => s.reviewed).length;

  return {
    programId: program.id,
    generatedAt: now.toISOString(),
    people,
    inventory,
    documents,
    reviews: { reviewed, total: SSP_SIGNABLE_SECTION_IDS.length },
    poam: (await readProgramControlFacts(program, today)).poam,
    attention: await readProgramAttention({ program, scope, now, today, ...viewer }),
  };
}

/** What one attention reader needs: the program, the clock, and who is asking (the role gates the token pushes, the user picks the responsibilities). */
export interface AttentionContext {
  program: Program;
  scope: ProgramScope;
  now: Date;
  today: string;
  userId: string | null;
  role: TenantRole | null | undefined;
}

export interface AttentionReaders {
  documents: (c: AttentionContext) => Promise<AttentionDocuments>;
  scanners: (c: AttentionContext) => Promise<AttentionScanners>;
  tokenPushes: (c: AttentionContext) => Promise<{ refused: number }>;
  snapshot: (c: AttentionContext) => Promise<AttentionSnapshot>;
  myResponsibilities: (c: AttentionContext) => Promise<AttentionResponsibilities>;
}

/** Every reader reuses a store and a pure view that already exist; nothing here has SQL of its own. */
export const ATTENTION_READERS: AttentionReaders = {
  documents: async ({ program, today }) => {
    const c = summaryCounts(await listDocuments(program.tenantId), today);
    return { drafts: c.drafts, reviewOverdue: c.overdue };
  },
  scanners: async ({ program, now }) => {
    const [sources, runs] = await Promise.all([listSources(program.tenantId), listRuns(program.tenantId, { limit: CONNECTED_SCANNERS_RUN_LIMIT })]);
    const latest = latestRunBySource(runs);
    const states = sources.map((s) => sourceStatus(s, latest.get(s.id) ?? null, now.getTime(), s.expectedIntervalMinutes).state);
    return { total: sources.length, stale: states.filter((s) => s === 'stale').length, failed: states.filter((s) => s === 'failed').length };
  },
  tokenPushes: async ({ program, now }) => {
    const tokens = await listVmTokens(program.tenantId);
    return { refused: tokens.filter((t) => tokenState(t, now.getTime()) === 'active' && pushSummary(t).state === 'refused').length };
  },
  snapshot: async ({ program }) => {
    const [target, lastAt] = await Promise.all([resolveVmTargetProgram(program.tenantId), latestSnapshotAt(program.tenantId)]);
    return { lastAt, inThisProgram: target?.program.id === program.id };
  },
  myResponsibilities: async ({ program, scope, today, userId }) => {
    if (!userId) return { dueThisWeek: 0, overdue: 0 };
    const assignees = await loadAssigneeContext(program.tenantId);
    const items = await programResponsibilities(scope, { kind: 'user', userId, teamIds: teamsOfUser(assignees, userId) });
    const due = dueThisWeek({ programs: [{ programId: program.id, name: '', frameworkId: program.frameworkId, archived: program.archivedAt !== null, items }], truncated: false }, today);
    return { dueThisWeek: due.thisWeek.length, overdue: due.overdue.length };
  },
};

/**
 * The dashboard attention card's facts (#366). Each section degrades on its own (one that cannot be read is null, the others still answer); the token
 * pushes are for write roles only, so no other role's request even runs that reader. A failure logs the section, the ids and the error code or class only.
 */
export async function readProgramAttention(ctx: AttentionContext, readers: AttentionReaders = ATTENTION_READERS): Promise<ProgramAttention> {
  const section = async <T>(key: string, read: () => Promise<T>): Promise<T | null> => {
    try {
      return await read();
    } catch (err: unknown) {
      // the error class or code only: a message can carry a row's values
      console.error('[Program Summary] attention ' + key + ' could not be read for tenant ' + ctx.program.tenantId + ' program ' + ctx.program.id + ': ' + logDetail(err, { codeOnly: true }));
      return null;
    }
  };
  const [documents, scanners, snapshot, myResponsibilities, pushes] = await Promise.all([
    section('documents', () => readers.documents(ctx)),
    section('scanners', () => readers.scanners(ctx)),
    section('snapshot', () => readers.snapshot(ctx)),
    section('myResponsibilities', () => readers.myResponsibilities(ctx)),
    canRoleWrite(ctx.role) ? section('tokenPushes', () => readers.tokenPushes(ctx)) : Promise.resolve(undefined),
  ]);
  const tokenPushes: ProgramAttention['tokenPushes'] =
    pushes === undefined ? { available: false, reason: 'role' } : pushes === null ? { available: false, reason: 'error' } : { available: true, refused: pushes.refused };
  return { documents, scanners, tokenPushes, snapshot, myResponsibilities };
}

/**
 * What the program's controls say today, read once for the program summary and for a stored SSP version (#361): the POA&M target (every control not
 * recorded as Met, with the date of its entry, plus the open vulnerability items), the control count of the program's catalog and, when `opts.sprs` is
 * set and the framework has one (CMMC Level 2), the SPRS score computed here from the stored states and SSP identity fields: never a client's number.
 */
export async function readProgramControlFacts(program: Program, today: string, opts: { sprs?: boolean } = {}): Promise<{ poam: PoamTargetSummary; sprs: SprsScoreResult | null; controlCount: number }> {
  const scope: ProgramScope = { tenantId: program.tenantId, programId: program.id };
  const [assessments, controlPoam, vm] = await Promise.all([readControlAssessments(scope), readControlPoam(scope), summarizeOpenVmPoamDates(scope, today)]);
  const dateOf = new Map(controlPoam.map((e) => [e.controlId, e.scheduledCompletion] as const));
  const catalog = programCatalogControls(program);
  const controls = catalog.map((c) => {
    const stored = assessments.get(c.id)?.status ?? 'NOT_STARTED';
    return { status: (CONTROL_STATUSES.includes(stored) ? stored : 'NOT_STARTED') as ControlStatus, scheduledCompletion: dateOf.get(c.id) ?? null };
  });
  let sprs: SprsScoreResult | null = null;
  if (opts.sprs && sprsAppliesTo(program.frameworkId)) {
    const states: Record<string, ControlState> = {};
    catalog.forEach((c, i) => {
      states[c.id] = { id: c.id, status: controls[i].status } as ControlState;
    });
    const meta = (await readSspMetadata(scope)).metadata ?? {};
    sprs = calculateSprsScore(catalog, states, { systemName: meta.systemName ?? '', organizationName: meta.organizationName ?? '', systemOwner: meta.systemOwner ?? '', systemBoundaryScope: meta.systemBoundaryScope ?? '' });
  }
  return { poam: poamTargetSummary(controls, vm, today), sprs, controlCount: catalog.length };
}

/** The program's own evidence files (id and file name: the file name only resolves a primary copy, it is never returned), the inherited copies left out. */
async function liveEvidence(scope: ProgramScope): Promise<{ id: string; name: string }[]> {
  const res = await queryWithProgram(scope, 'SELECT id, file_name, tenant_id, program_id FROM evidence_metadata WHERE tenant_id = $1 AND (program_id = $2 OR program_id IS NULL)', [scope.tenantId, scope.programId]);
  return res.rows
    .filter((r) => r.tenant_id === scope.tenantId && !isInheritedEvidenceCopy(String(r.id)))
    .map((r) => ({ id: String(r.id), name: String(r.file_name ?? '') }));
}
