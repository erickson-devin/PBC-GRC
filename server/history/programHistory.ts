import type { ProgramScope } from '../db';
import { PROGRAM_HISTORY_AREAS, PROGRAM_HISTORY_PAGE_DEFAULT, PROGRAM_HISTORY_PAGE_MAX, type ProgramHistoryArea, type ProgramHistoryFact, type ProgramHistoryPage, type ProgramHistoryRow } from '../../src/types/programHistory';
import type { ControlPoamEvent } from '../../src/types/controlPoam';
import type { InventoryEvent, ProgramInventoryEvent } from '../../src/types/inventory';
import type { DeviceLifecycleEvent } from '../../src/types/osLifecycle';
import type { VmPoamItemEvent } from '../../src/types/vm';
import { DOCUMENT_EXPORT_FORMATS, DOCUMENT_EXPORT_KINDS, type DocumentExportFormat, type DocumentExportKind } from '../../src/types/documentExport';
import { listDeviceLifecycleEvents } from '../deviceLifecycle';
import { listProgramInventoryEvents } from '../inventory/programInventoryStore';
import { listControlPoamEvents } from '../controlPoam';
import { listVmPoamItemEvents } from '../vm/findingsStore';
import { listInventoryEvents, redactEventsForRole } from '../inventory/events';
import type { HistoryBound } from './historyPage';

/**
 * The open program's server-side change history as one merged, newest-first timeline (#373). Each source is read through its own store reader (so its
 * tenant and program settings apply), every row is reduced to ids, counts, flags, dates and fixed tokens by a per-kind allowlist, and the sources are
 * merged here. A digest, a length or a free-text value never leaves: a string survives only when it is a short token without spaces.
 *
 * Order: newest first by the instant (to the millisecond), then area, then id, all descending. The cursor `before` is `${at}|${area}|${id}` of the
 * last row returned; each source is asked for the rows after it and for one row more than the page, so the merge knows whether older rows exist.
 */

const SAFE_TOKEN = /^[A-Za-z0-9._:[\]()-]{1,96}$/;
const SAFE_KIND = /^[a-z][a-z_]{0,31}$/;
const CURSOR_AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const CURSOR_ID = /^[A-Za-z0-9_-]{1,64}$/;

export interface HistoryCursor {
  at: string;
  area: ProgramHistoryArea;
  id: string;
}

const isArea = (v: string): v is ProgramHistoryArea => (PROGRAM_HISTORY_AREAS as readonly string[]).includes(v);

export function parseHistoryCursor(s: string): HistoryCursor | null {
  const parts = s.split('|');
  if (parts.length !== 3) return null;
  const [at, area, id] = parts;
  if (!CURSOR_AT.test(at) || Number.isNaN(Date.parse(at)) || !isArea(area) || !CURSOR_ID.test(id)) return null;
  return { at, area, id };
}

export const historyCursorOf = (row: { at: string; area: ProgramHistoryArea; id: string }): string => `${row.at}|${row.area}|${row.id}`;

/** The rows of `area` that come after the cursor in the timeline's order (the areas sort descending, so a smaller area comes after). */
export function boundFor(cursor: HistoryCursor | null, area: ProgramHistoryArea): HistoryBound | null {
  if (cursor === null) return null;
  if (area < cursor.area) return { op: 'le', at: cursor.at };
  if (area > cursor.area) return { op: 'lt', at: cursor.at };
  return { op: 'row', at: cursor.at, id: cursor.id };
}

// ------------------------------------------------------------------------------------------------ reduction

type SubjectType = ProgramHistoryRow['subjectType'];
type RawFacts = Record<string, unknown>;

/** A kind's reduction: the subject and the facts it keeps. The keys of `facts` are the kind's allowlist: nothing else is ever read from the event. */
interface KindSpec {
  subject: SubjectType;
  facts: (raw: RawFacts) => RawFacts;
}

const obj = (v: unknown): RawFacts => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as RawFacts) : {});
const listLength = (v: unknown): number | null => (Array.isArray(v) ? v.length : null);
const pick = (raw: RawFacts, keys: readonly string[]): RawFacts => Object.fromEntries(keys.map((k) => [k, raw[k]]));

const COUNT_PAIR = ['addedCount', 'removedCount'] as const;

/** program_inventory_events: the detail objects of programInventoryStore, programDocumentsStore, assignmentsStore, programs, the evidence route and the export record. */
const PROGRAM_INVENTORY_KINDS: Record<string, KindSpec> = {
  tools_changed: { subject: null, facts: (d) => pick(d, [...COUNT_PAIR, 'forced', 'linksRemoved', 'cuiLinksRemoved']) },
  controls_changed: { subject: 'tool', facts: (d) => pick(d, [...COUNT_PAIR, 'evidenceSourceChangedCount']) },
  data_inventory_changed: {
    subject: null,
    facts: (d) => ({
      ...pick(d, ['handlesFci', 'handlesFciChanged', 'handlesItar', 'handlesItarChanged', 'handlesEar', 'handlesEarChanged', 'categoryCount', 'toolRowCount', 'toolRowsChanged']),
      categoriesAddedCount: listLength(d.categoriesAdded),
      categoriesRemovedCount: listLength(d.categoriesRemoved),
    }),
  },
  vendor_document_linked: { subject: 'vendor', facts: (d) => pick(d, ['docKind']) },
  vendor_document_unlinked: { subject: 'vendor', facts: () => ({}) },
  document_membership_changed: { subject: null, facts: (d) => pick(d, [...COUNT_PAIR, 'forced', 'controlLinksRemoved', 'attachmentsRemoved', 'expectationsRemoved']) },
  document_controls_changed: { subject: 'document', facts: (d) => pick(d, [...COUNT_PAIR, 'controlCount']) },
  document_attachment_linked: { subject: 'document', facts: (d) => pick(d, ['primary']) },
  document_primary_changed: { subject: 'document', facts: (d) => pick(d, ['primary']) },
  document_attachment_unlinked: { subject: 'document', facts: (d) => pick(d, ['wasPrimary']) },
  document_expectation_changed: { subject: 'expected_document', facts: (d) => pick(d, [...COUNT_PAIR, 'documentCount']) },
  assignment_changed: {
    subject: null,
    facts: (d) => ({
      ...pick(d, ['targetKind', 'targetId', 'duty']),
      fromKind: obj(d.from).kind,
      toKind: obj(d.to).kind,
      dueChanged: 'due' in d,
    }),
  },
  sprs_goal_changed: { subject: null, facts: (d) => ({ oldGoal: d.old, newGoal: d.new }) },
  ssp_report_options_changed: { subject: null, facts: (d) => ({ offBefore: listLength(d.old), offAfter: listLength(d.new) }) },
  evidence_hash_mismatch: { subject: 'control', facts: () => ({}) },
  evidence_file_checked: { subject: 'control', facts: (d) => pick(d, ['result']) },
  document_exported: { subject: null, facts: (d) => pick(d, ['docKind', 'format']) },
};

const DEVICE_LIFECYCLE_KINDS: Record<string, KindSpec> = {
  unmanaged_set: { subject: 'lifecycle_row', facts: (e) => ({ oldCount: e.oldCount, newCount: e.newCount, noteRecorded: typeof e.noteLength === 'number' && e.noteLength > 0 }) },
  unmanaged_cleared: { subject: 'lifecycle_row', facts: (e) => pick(e, ['oldCount']) },
  draft_staged: { subject: 'lifecycle_row', facts: (e) => pick(e, ['newCount']) },
  draft_accepted: { subject: 'lifecycle_row', facts: (e) => pick(e, ['newCount']) },
  draft_dismissed: { subject: 'lifecycle_row', facts: (e) => pick(e, ['newCount']) },
};

const CONTROL_POAM_FACTS = ['controlStatus', 'oldScheduledCompletion', 'newScheduledCompletion', 'ownerChanged', 'resourcesChanged', 'planChanged', 'milestonesChanged', 'milestoneCount', 'milestonesCompleted'] as const;
const VM_POAM_FACTS = ['source', 'oldStatus', 'newStatus', 'oldScheduledCompletion', 'newScheduledCompletion', 'ownerChanged', 'mitigationChanged', 'milestonesChanged', 'milestoneCount', 'milestonesCompleted'] as const;

/** The names of the changed fields: each one a short token (they are code constants); `origin` and the flags are facts of their own, not fields. */
const NOT_FIELDS: ReadonlySet<string> = new Set(['origin', 'approvalCleared', 'withdrawnApproval', 'reviewedConfirmed']);
function changedFieldNames(fields: RawFacts): string | null {
  const names = Object.keys(fields).filter((k) => !NOT_FIELDS.has(k) && SAFE_TOKEN.test(k)).sort();
  return names.length > 0 ? names.join(',') : null;
}

/** inventory_events (the tenant-wide registers). `fields` holds digests and enum values: only the names of the fields, and a few plain flags, are kept. */
const REGISTER_KINDS: Record<string, (f: RawFacts) => RawFacts> = {
  created: (f) => ({ changedFields: changedFieldNames(f) }),
  updated: (f) => ({ changedFields: changedFieldNames(f) }),
  deleted: (f) => ({ changedFields: changedFieldNames(f) }),
  approved: (f) => ({ changedFields: changedFieldNames(f), reviewedConfirmed: f.reviewedConfirmed }),
  status_changed: (f) => ({ status: f.status, withdrawnApproval: f.withdrawnApproval }),
  order_changed: (f) => pick(f, ['count']),
  members_changed: (f) => pick(f, COUNT_PAIR),
};

const REGISTER_SUBJECTS: Record<string, SubjectType> = { tool: 'tool', vendor: 'vendor', document: 'document', team: 'team' };

/** Numbers: finite integers only. Strings: short tokens only (no space, so no prose). Booleans pass; everything else is null. */
function safeFact(v: unknown): ProgramHistoryFact {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return Number.isSafeInteger(v) ? v : null;
  if (typeof v === 'string') return SAFE_TOKEN.test(v) ? v : null;
  return null;
}

type RawHistoryEvent = DeviceLifecycleEvent | ProgramInventoryEvent | ControlPoamEvent | VmPoamItemEvent | InventoryEvent;

export function reduceHistoryEvent(area: ProgramHistoryArea, raw: RawHistoryEvent, canSeeCost: boolean): ProgramHistoryRow {
  let action: string;
  let subjectId: string | null = null;
  let spec: KindSpec | null = null;
  let source: RawFacts = {};
  let fixedKind: string | null = null;

  if (area === 'device_lifecycle') {
    const e = raw as DeviceLifecycleEvent;
    action = e.action;
    subjectId = e.lifecycleId;
    source = { ...e };
    spec = DEVICE_LIFECYCLE_KINDS[action] ?? null;
  } else if (area === 'program_inventory') {
    const e = raw as ProgramInventoryEvent;
    action = e.action;
    subjectId = e.entityId;
    source = obj(e.detail);
    spec = PROGRAM_INVENTORY_KINDS[action] ?? null;
  } else if (area === 'control_poam') {
    const e = raw as ControlPoamEvent;
    action = 'entry_changed';
    fixedKind = action;
    subjectId = e.controlId;
    source = { ...e };
    spec = { subject: 'control', facts: (f) => pick(f, CONTROL_POAM_FACTS) };
  } else if (area === 'vm_poam') {
    const e = raw as VmPoamItemEvent;
    action = 'item_changed';
    fixedKind = action;
    subjectId = e.itemId;
    source = { ...e };
    spec = { subject: 'poam_item', facts: (f) => pick(f, VM_POAM_FACTS) };
  } else {
    const e = redactEventsForRole([raw as InventoryEvent], canSeeCost)[0];
    action = e.action;
    subjectId = e.entityId;
    source = obj(e.fields);
    const factsOf = REGISTER_KINDS[action];
    spec = factsOf ? { subject: REGISTER_SUBJECTS[e.entityKind] ?? null, facts: factsOf } : null;
  }

  const kind = fixedKind ?? (SAFE_KIND.test(action) ? action : 'unknown');
  const facts: Record<string, ProgramHistoryFact> = {};
  if (spec !== null) {
    for (const [key, value] of Object.entries(spec.facts(source))) {
      // changedFields is the one string with commas: changedFieldNames already checked every name in it as a token
      facts[key] = key === 'changedFields' && typeof value === 'string' ? value : safeFact(value);
    }
  }
  const idValue = (raw as { id: string }).id;
  return {
    id: idValue,
    area,
    at: (raw as { createdAt: string }).createdAt,
    kind,
    actor: (raw as { actor: string }).actor,
    subjectType: spec?.subject ?? null,
    subjectId: typeof subjectId === 'string' && SAFE_TOKEN.test(subjectId) ? subjectId : null,
    facts,
  };
}

// ------------------------------------------------------------------------------------------------ reading

/** Newest first by instant, then area, then id: the order of the timeline, and of the cursor. */
function compareRows(a: ProgramHistoryRow, b: ProgramHistoryRow): number {
  if (a.at !== b.at) return a.at < b.at ? 1 : -1;
  if (a.area !== b.area) return a.area < b.area ? 1 : -1;
  if (a.id !== b.id) return a.id < b.id ? 1 : -1;
  return 0;
}

export async function readProgramHistory(
  scope: ProgramScope,
  opts: { area: ProgramHistoryArea | null; limit: number; before: string | null; canSeeCost: boolean }
): Promise<ProgramHistoryPage> {
  const cursor = opts.before === null ? null : parseHistoryCursor(opts.before);
  const take = opts.limit + 1;
  const areas = PROGRAM_HISTORY_AREAS.filter((a) => opts.area === null || a === opts.area);
  const readers: Record<ProgramHistoryArea, (page: { bound: HistoryBound | null }) => Promise<RawHistoryEvent[]>> = {
    control_poam: (page) => listControlPoamEvents(scope, null, take, page),
    device_lifecycle: (page) => listDeviceLifecycleEvents(scope, take, page),
    program_inventory: (page) => listProgramInventoryEvents(scope, take, page),
    register: (page) => listInventoryEvents(scope.tenantId, { limit: take, page }),
    vm_poam: (page) => listVmPoamItemEvents(scope, null, take, page),
  };
  // any one source failing fails the whole read: a partial page would make the cursor skip that source's rows for good
  const perArea = await Promise.all(areas.map(async (area) => (await readers[area]({ bound: boundFor(cursor, area) })).map((e) => reduceHistoryEvent(area, e, opts.canSeeCost))));
  const merged = perArea.flat().sort(compareRows);
  if (merged.length <= opts.limit) return { events: merged, nextBefore: null };
  const events = merged.slice(0, opts.limit);
  return { events, nextBefore: historyCursorOf(events[events.length - 1]) };
}

/** The query of GET /program-history: every value a single string, `limit` 1 to 100 (50 by default), a known `area`, a `before` cursor of this endpoint. */
export function parseProgramHistoryQuery(query: Record<string, unknown>): { ok: true; value: { limit: number; area: ProgramHistoryArea | null; before: string | null } } | { ok: false } {
  const { limit, area, before } = query;
  for (const v of [limit, area, before]) if (v !== undefined && typeof v !== 'string') return { ok: false };
  let n = PROGRAM_HISTORY_PAGE_DEFAULT;
  if (limit !== undefined) {
    if (!/^\d{1,3}$/.test(limit as string)) return { ok: false };
    n = Number(limit);
    if (n < 1 || n > PROGRAM_HISTORY_PAGE_MAX) return { ok: false };
  }
  if (area !== undefined && !isArea(area as string)) return { ok: false };
  if (before !== undefined && parseHistoryCursor(before as string) === null) return { ok: false };
  return { ok: true, value: { limit: n, area: (area as ProgramHistoryArea | undefined) ?? null, before: (before as string | undefined) ?? null } };
}

/** The body of POST /program-history/exports (#423): exactly a known `kind` and a known `format`, so nothing else can reach the history. */
export function parseDocumentExport(body: unknown): { kind: DocumentExportKind; format: DocumentExportFormat } | null {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return null;
  const { kind, format } = body as Record<string, unknown>;
  if (Object.keys(body).length !== 2 || !(DOCUMENT_EXPORT_KINDS as readonly unknown[]).includes(kind) || !(DOCUMENT_EXPORT_FORMATS as readonly unknown[]).includes(format)) return null;
  return { kind: kind as DocumentExportKind, format: format as DocumentExportFormat };
}
