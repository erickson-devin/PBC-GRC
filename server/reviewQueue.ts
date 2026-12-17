import type { ProgramScope } from './db';
import type { Program } from './programs';
import { listJobs, countPendingStaged } from './ssp/store';
import { listImports, listSuggestions } from './responsibilityImport/store';
import { listDrafts } from './deviceLifecycle';
import { listAssets } from './assets';
import { loadTenantEffectiveDecisions } from './vm/remediationStore';
import { readProgramConfigSuggestions } from './vm/programConfigSuggestions';
import { listDocuments } from './documents/registerStore';
import { logDetail } from './ssp/logDetail';
import { canRoleReviewSspImports } from '../src/utils/roles';
import { REVIEW_QUEUE_SOURCES, REVIEW_QUEUE_SOURCE_SCOPE } from '../src/types/reviewQueue';
import type { ReviewQueueResponse, ReviewQueueSource, ReviewQueueSourceId } from '../src/types/reviewQueue';
import type { TenantRole } from '../src/types/tenant';

/**
 * The review queue (#365): per source, how many items wait for a person to confirm them. Read only: it counts what the existing stores already hold, writes
 * nothing, and carries no title, note or item id. Each source degrades on its own (one that cannot be read is marked unavailable, the others still answer).
 */

export interface ReviewQueueContext {
  program: Program;
  scope: ProgramScope;
  nowIso: string;
}

export interface ReviewQueueReading {
  count: number;
  oldestAt: string | null;
  focusId: string | null;
}

/** null: the source does not apply to this program (reason not_applicable). */
export type ReviewQueueReader = (ctx: ReviewQueueContext) => Promise<ReviewQueueReading | null>;

/** The earliest of some ISO timestamps, or null for none. */
const earliest = (stamps: string[]): string | null => (stamps.length === 0 ? null : stamps.reduce((a, b) => (b < a ? b : a)));

export const REVIEW_QUEUE_READERS: Readonly<Record<ReviewQueueSourceId, ReviewQueueReader>> = {
  ssp_import: async ({ scope }) => {
    const jobs = (await listJobs(scope)).filter((j) => j.status === 'READY_FOR_REVIEW');
    const pending = await countPendingStaged(scope, jobs.map((j) => j.id));
    const waiting = jobs.filter((j) => (pending.get(j.id) ?? 0) > 0);
    return {
      count: waiting.reduce((sum, j) => sum + (pending.get(j.id) ?? 0), 0),
      oldestAt: earliest(waiting.map((j) => j.finishedAt ?? j.createdAt)),
      focusId: null,
    };
  },
  responsibility_import: async ({ scope }) => {
    const waiting: Array<{ createdAt: string; providerVendorId: string | null }> = [];
    let count = 0;
    for (const imp of await listImports(scope)) {
      const pending = (await listSuggestions(scope, imp.id)).filter((s) => s.reviewState === 'PENDING').length;
      if (pending === 0) continue;
      count += pending;
      waiting.push({ createdAt: imp.createdAt, providerVendorId: imp.providerVendorId });
    }
    // the imports come newest first: the first one with a provider names the vendor to open
    return { count, oldestAt: earliest(waiting.map((w) => w.createdAt)), focusId: waiting.find((w) => w.providerVendorId !== null)?.providerVendorId ?? null };
  },
  eol_draft: async ({ scope }) => {
    const proposed = (await listDrafts(scope)).filter((d) => d.status === 'PROPOSED');
    return { count: proposed.length, oldestAt: proposed[0]?.stagedAt ?? null, focusId: null };
  },
  unconfirmed_asset: async ({ program }) => {
    const unconfirmed = (await listAssets(program.tenantId)).filter((a) => a.discoveryStatus === 'UNCONFIRMED_DISCOVERY');
    return { count: unconfirmed.length, oldestAt: null, focusId: null };
  },
  vm_decision: async ({ program, nowIso }) => {
    const { pending } = await loadTenantEffectiveDecisions(program.tenantId, nowIso);
    return { count: pending, oldestAt: null, focusId: null };
  },
  config_review: async ({ program }) => {
    const suggestions = await readProgramConfigSuggestions(program);
    if (!suggestions.supported) return null;
    return { count: suggestions.controls.filter((c) => c.suggestion === 'REVIEW').length, oldestAt: null, focusId: null };
  },
  draft_document: async ({ program }) => {
    const drafts = (await listDocuments(program.tenantId)).filter((d) => d.status === 'DRAFT');
    return { count: drafts.length, oldestAt: earliest(drafts.map((d) => d.createdAt)), focusId: null };
  },
};

/** A source only some roles may see: the reader does not run for any other role, so nothing of it (not even a count) leaves the server. */
const ROLE_GATE: Partial<Record<ReviewQueueSourceId, (role: TenantRole | null | undefined) => boolean>> = { ssp_import: canRoleReviewSspImports };

export async function buildReviewQueue(
  program: Program,
  role: TenantRole | null | undefined,
  now: Date,
  readers: Readonly<Record<ReviewQueueSourceId, ReviewQueueReader>> = REVIEW_QUEUE_READERS
): Promise<ReviewQueueResponse> {
  const ctx: ReviewQueueContext = { program, scope: { tenantId: program.tenantId, programId: program.id }, nowIso: now.toISOString() };
  const sources = await Promise.all(
    REVIEW_QUEUE_SOURCES.map(async (id): Promise<ReviewQueueSource> => {
      const scope = REVIEW_QUEUE_SOURCE_SCOPE[id];
      if (ROLE_GATE[id] && !ROLE_GATE[id]!(role)) return { id, scope, available: false, reason: 'role' };
      try {
        const reading = await readers[id](ctx);
        if (!reading) return { id, scope, available: false, reason: 'not_applicable' };
        return { id, scope, available: true, count: reading.count, oldestAt: reading.oldestAt, focusId: reading.focusId };
      } catch (err: unknown) {
        // the error class or code only: a message can carry a title or a note
        console.error('[Review Queue] ' + id + ' could not be read for tenant ' + program.tenantId + ' program ' + program.id + ': ' + logDetail(err, { codeOnly: true }));
        return { id, scope, available: false, reason: 'error' };
      }
    })
  );
  return { programId: program.id, generatedAt: ctx.nowIso, sources };
}
