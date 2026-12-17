// #363: the stored shape of a program's default SSP report options, shared by the server (programs.ts) and the client's program parser (programSync.ts).
// Outside src/data/reports/ on purpose: the startup code reads a program without loading the report compilers. Pure; nothing is stored or logged.
import type { SspReportOptions } from '../reports/sspReportOptions';

const TOP_KEYS = ['sections', 'objectiveDetail', 'inventories', 'diagrams'] as const;
const SECTION_KEYS = ['environment', 'executiveSummary', 'controlStatements'] as const;
const OPTION_ORDER = ['environment', 'executiveSummary', 'controlStatements', 'objectiveDetail', 'inventories', 'diagrams'] as const;
export type SspReportOptionKey = (typeof OPTION_ORDER)[number];

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const hasExactly = (o: Record<string, unknown>, keys: readonly string[]): boolean =>
  Object.keys(o).length === keys.length && keys.every((k) => Object.prototype.hasOwnProperty.call(o, k));

/** True when any option leaves something out. */
export function isTailoredSspReport(o: SspReportOptions | null | undefined): boolean {
  if (!o) return false;
  return !(o.sections.environment && o.sections.executiveSummary && o.sections.controlStatements && o.objectiveDetail && o.inventories && o.diagrams);
}

/** Strict (unlike normalizeSspReportOptions): exactly the known keys, every leaf a boolean, else not ok. null and the full plan both give null: "nothing saved" and "full plan" are one state. */
export function validateSspReportOptions(v: unknown): { ok: true; value: SspReportOptions | null } | { ok: false } {
  if (v === null) return { ok: true, value: null };
  if (!isPlainObject(v) || !hasExactly(v, TOP_KEYS)) return { ok: false };
  const s = v.sections;
  if (!isPlainObject(s) || !hasExactly(s, SECTION_KEYS)) return { ok: false };
  const leaves = [s.environment, s.executiveSummary, s.controlStatements, v.objectiveDetail, v.inventories, v.diagrams];
  if (!leaves.every((b) => typeof b === 'boolean')) return { ok: false };
  const value: SspReportOptions = {
    sections: { environment: s.environment as boolean, executiveSummary: s.executiveSummary as boolean, controlStatements: s.controlStatements as boolean },
    objectiveDetail: v.objectiveDetail as boolean,
    inventories: v.inventories as boolean,
    diagrams: v.diagrams as boolean,
  };
  return { ok: true, value: isTailoredSspReport(value) ? value : null };
}

/** The options that are off, in a fixed order ([] for the full plan or none saved): what the history records. Keys only, never text. */
export function sspReportOptionsOffKeys(o: SspReportOptions | null): SspReportOptionKey[] {
  if (!o) return [];
  const on: Record<SspReportOptionKey, boolean> = { ...o.sections, objectiveDetail: o.objectiveDetail, inventories: o.inventories, diagrams: o.diagrams };
  return OPTION_ORDER.filter((k) => !on[k]);
}
