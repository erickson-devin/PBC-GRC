import { cmmcNumberOf } from '../cmmcGuide/guide';
import { cmmcStoredIds, cmmcStoredObjectiveId } from '../cmmcGuide/displayId';
import { getControlObjectives } from '../cmmcGuide/objectives';
import { canonicalR3Id } from '../frameworks/nist171r3/objectives';
import type { CrmSkipReason } from '../../types/responsibilityImport';

/**
 * Reads the control and objective cells of a provider's responsibility matrix (#334) into the ids the platform stores. Pure: the cells are plain text,
 * never evaluated, and nothing here logs or quotes one.
 *
 * CMMC (Level 1 and 2): the stored id ('AC.L1-3.1.1'), the Level 2 guide id ('AC.L2-3.1.1'), the Level 1 FAR id ('AC.L1-b.1.i') or the bare 800-171 number
 * ('3.1.1'). NIST SP 800-171 Rev. 3: the two-digit id ('03.01.01') only; a Rev. 2 number is not read as a Rev. 3 id (the two can never answer for each other).
 * An objective is a letter ('a'), the full objective id ('AC.L2-3.1.1[a]') or nothing (every objective of the control).
 */

export type CrmResolution =
  | { ok: true; controlId: string; objectiveIds: string[] }
  | { ok: false; reason: Extract<CrmSkipReason, 'unknown_control' | 'unknown_objective' | 'not_in_program'> };

/** Binds the cells of one row (control, objective letter, full objective id) to a framework and a program catalog. */
export type CrmResolver = (control: string, objective: string, objectiveId: string) => CrmResolution;

const BARE_NUMBER = /^3\.\d{1,2}\.\d{1,2}$/;
const OBJECTIVE_ID = /^(.+)\[([A-Za-z0-9]{1,16})\]$/;

/** The stored control id a cell names in the framework, or null (a Level 1 FAR id that covers several controls names none: it is ambiguous). */
function controlFrom(framework: string, raw: string, catalog: ReadonlySet<string>): string | null {
  const text = raw.trim();
  if (!text) return null;
  if (framework === 'NIST_800_171_R3') {
    const id = canonicalR3Id(text);
    return id || null;
  }
  const ids = cmmcStoredIds(text);
  if (ids.length === 1) return ids[0];
  if (ids.length === 0 && BARE_NUMBER.test(text)) {
    // "3.1.1": the catalog control whose 800-171 number it is
    for (const id of catalog) if (cmmcNumberOf(id) === text) return id;
  }
  return null;
}

/** The stored objective id a full objective id cell names, with its control; null when it names none. */
function objectiveIdFrom(framework: string, raw: string): { controlId: string; objectiveId: string } | null {
  const text = raw.trim();
  if (!text) return null;
  if (framework === 'NIST_800_171_R3') {
    const m = OBJECTIVE_ID.exec(text);
    const controlId = m ? canonicalR3Id(m[1]) : '';
    return m && controlId ? { controlId, objectiveId: `${controlId}[${m[2].toLowerCase()}]` } : null;
  }
  const objectiveId = cmmcStoredObjectiveId(text);
  const m = objectiveId ? OBJECTIVE_ID.exec(objectiveId) : null;
  return objectiveId && m ? { controlId: m[1], objectiveId } : null;
}

/**
 * The control and objective ids a row names, or why it names none: unknown_control (the control cell is not a control of the framework),
 * unknown_objective (the control has no such objective) or not_in_program (a control of the framework that the program's catalog does not hold).
 * `objectiveIdRaw` (the full id) overrides the control and letter cells. An empty letter means every objective of the control.
 */
export function resolveCrmRow(framework: string, catalog: ReadonlySet<string>, controlRaw: string, objectiveRaw: string, objectiveIdRaw = ''): CrmResolution {
  let controlId: string | null;
  let only: string | null = null; // the one objective id named, when the row names one
  if (objectiveIdRaw.trim()) {
    const full = objectiveIdFrom(framework, objectiveIdRaw);
    if (!full) return { ok: false, reason: controlFrom(framework, objectiveIdRaw.replace(/\[.*$/, ''), catalog) ? 'unknown_objective' : 'unknown_control' };
    controlId = full.controlId;
    only = full.objectiveId;
  } else {
    controlId = controlFrom(framework, controlRaw, catalog);
  }
  if (!controlId) return { ok: false, reason: 'unknown_control' };
  if (!catalog.has(controlId)) return { ok: false, reason: 'not_in_program' };
  const all = getControlObjectives(controlId, undefined, undefined, undefined, framework).map((o) => o.id);
  let objectiveIds = all;
  if (only) {
    objectiveIds = all.filter((id) => id === only);
  } else if (objectiveRaw.trim()) {
    const letter = objectiveRaw.trim().toLowerCase();
    objectiveIds = all.filter((id) => id.slice(id.indexOf('[') + 1, -1).toLowerCase() === letter);
  }
  return objectiveIds.length === 0 ? { ok: false, reason: 'unknown_objective' } : { ok: true, controlId, objectiveIds };
}

/**
 * The plain-shape resolver of the plan: the control and its objective ids, or null when the cells name nothing in the framework and catalog
 * (resolveCrmRow says why). Rev. 2 numbers never resolve in a Rev. 3 program, and Rev. 3 ids never resolve in a CMMC program.
 */
export function resolveCrmTarget(framework: string, catalog: ReadonlySet<string>, controlRaw: string, objectiveRaw: string): { controlId: string; objectiveIds: string[] } | null {
  const r = resolveCrmRow(framework, catalog, controlRaw, objectiveRaw);
  return r.ok ? { controlId: r.controlId, objectiveIds: r.objectiveIds } : null;
}
