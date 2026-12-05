import type { AssessmentObjective } from '../types/assessment';
import { cmmcDisplayId } from './cmmcGuide/displayId';
import { responsibilityOf } from './objectiveResponsibility';

/** The control matrix's search placeholder and empty-filter message (#294). Pure: no React, no storage, no logging. */

/** The example id is shown the way the program shows its ids (a Level 2 program shows the Level 2 guide id, not the stored one). */
export function matrixSearchPlaceholder(shortName: string, firstControlId: string | undefined, framework: string): string {
  return `Search ${shortName} by control ID (e.g. ${firstControlId ? cmmcDisplayId(firstControlId, framework) : 'AC-2'}), title, authority reference, or keywords...`;
}

/** `responsibility` is the label of the responsibility filter while it is on (#334), null or absent while it is off. */
export function matrixEmptyFilterMessage(f: { catalog: boolean; metMismatch: boolean; responsibility?: string | null }): string {
  const names: string[] = [];
  if (f.metMismatch) names.push('Met with open objectives');
  if (f.catalog) names.push('Changed by the objective update');
  if (f.responsibility) names.push(`Responsibility: ${f.responsibility}`);
  if (names.length === 0) return 'Try clearing your search query or switching family and status filters.';
  if (names.length === 1) return `The filter "${names[0]}" is on. Clear it or the other filters to see more controls.`;
  const quoted = names.map((n) => `"${n}"`);
  const list = `${quoted.slice(0, -1).join(', ')} and ${quoted[quoted.length - 1]}`;
  return `The filters ${list} are on. Clear them or the other filters to see more controls.`;
}

/** The matrix's responsibility filter (#334): which controls to list by the label of their objectives. PROVIDER is Shared or Inherited. */
export type ResponsibilityFilter = 'ALL' | 'OWN' | 'SHARED' | 'INHERITED' | 'PROVIDER';

export const RESPONSIBILITY_FILTER_OPTIONS: ResponsibilityFilter[] = ['ALL', 'OWN', 'SHARED', 'INHERITED', 'PROVIDER'];

export const RESPONSIBILITY_FILTER_LABELS: Record<ResponsibilityFilter, string> = {
  ALL: 'All',
  OWN: 'Own',
  SHARED: 'Shared',
  INHERITED: 'Inherited',
  PROVIDER: 'Shared or inherited',
};

/**
 * Whether a control is listed under a responsibility filter: at least one of its applicable (not Not applicable) objectives has the
 * label. A missing label is Own. Pure: a label only, no status is read except Not applicable.
 */
export function controlMatchesResponsibility(
  objectives: readonly Pick<AssessmentObjective, 'status' | 'responsibility'>[],
  filter: ResponsibilityFilter
): boolean {
  if (filter === 'ALL') return true;
  return objectives.some((o) => {
    if (o.status === 'NOT_APPLICABLE') return false;
    const r = responsibilityOf(o);
    return filter === 'PROVIDER' ? r !== 'OWN' : r === filter;
  });
}

/**
 * The matrix search reads objective narratives too (#305): control id -> that control's non-empty narratives, trimmed, lower-cased and joined
 * with a newline. Held in memory only (narratives can be sensitive); the input is not changed.
 */
export function objectiveNarrativeIndex(objectives: Record<string, { controlId?: string; implementationNarrative?: string }> | undefined): Map<string, string> {
  const byControl = new Map<string, string[]>();
  for (const [id, o] of Object.entries(objectives ?? {})) {
    const text = (o.implementationNarrative ?? '').trim().toLowerCase();
    if (!text) continue;
    const controlId = o.controlId || id.split('[')[0];
    const list = byControl.get(controlId);
    if (list) list.push(text);
    else byControl.set(controlId, [text]);
  }
  return new Map([...byControl].map(([controlId, list]) => [controlId, list.join('\n')]));
}
