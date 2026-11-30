// How many assessment objectives are the organization's own, shared with a service provider or inherited from one (#252), in total and per
// domain, for the dashboard. A label count only: it never feeds a status, a roll-up, the SPRS score or a readiness figure. Pure: types only.

import type { AssessmentObjective } from '../../types/assessment';
import { responsibilityOf } from '../objectiveResponsibility';

export interface InheritanceCounts {
  inherited: number;
  shared: number;
  own: number;
  /** Not applicable objectives: left out of the three buckets above. */
  notApplicable: number;
  total: number;
}

export interface InheritanceBreakdown extends InheritanceCounts {
  byDomain: Record<string, InheritanceCounts>;
  /** Applicable Shared or Inherited objectives with no provider chosen. */
  withoutProvider: number;
}

const emptyCounts = (): InheritanceCounts => ({ inherited: 0, shared: 0, own: 0, notApplicable: 0, total: 0 });

export function objectiveInheritanceBreakdown(
  controls: readonly { id: string; domain?: string }[],
  objectivesOf: (controlId: string) => readonly Pick<AssessmentObjective, 'id' | 'status' | 'responsibility' | 'providerVendorId'>[]
): InheritanceBreakdown {
  const result: InheritanceBreakdown = { ...emptyCounts(), byDomain: {}, withoutProvider: 0 };
  const seen = new Set<string>();
  for (const ctrl of controls) {
    const domain = ctrl.domain || 'GEN';
    for (const o of objectivesOf(ctrl.id)) {
      if (seen.has(o.id)) continue;
      seen.add(o.id);
      const d = (result.byDomain[domain] ??= emptyCounts());
      let key: 'inherited' | 'shared' | 'own' | 'notApplicable';
      if (o.status === 'NOT_APPLICABLE') key = 'notApplicable';
      else {
        const r = responsibilityOf(o);
        key = r === 'INHERITED' ? 'inherited' : r === 'SHARED' ? 'shared' : 'own';
        if (key !== 'own' && !o.providerVendorId) result.withoutProvider++;
      }
      result[key]++;
      result.total++;
      d[key]++;
      d.total++;
    }
  }
  return result;
}

/** One row per domain of `domains`, in its order (the registry's); a domain with objectives but not in `domains` follows, by code. */
export function inheritanceDomainRows(
  b: InheritanceBreakdown,
  domains: Record<string, { name: string }>
): { code: string; name: string; counts: InheritanceCounts; text: string }[] {
  const codes = [...Object.keys(domains), ...Object.keys(b.byDomain).filter((c) => !(c in domains)).sort()];
  return codes.map((code) => {
    const counts = b.byDomain[code] ?? emptyCounts();
    const name = domains[code]?.name ?? code;
    const text =
      counts.total === 0
        ? `${code}: no objectives`
        : `${code}: ${counts.inherited} inherited, ${counts.shared} shared, ${counts.own} own, ${counts.notApplicable} not applicable, of ${counts.total}`;
    return { code, name, counts, text };
  });
}

/** One sentence for the caption. */
export function inheritanceSummaryText(b: InheritanceBreakdown): string {
  if (b.total === 0) return 'No assessment objectives in this program.';
  const applicable = b.inherited + b.shared + b.own;
  const skipped = b.notApplicable === 1 ? ' 1 Not applicable objective is not counted.' : b.notApplicable > 1 ? ` ${b.notApplicable} Not applicable objectives are not counted.` : '';
  if (b.inherited + b.shared === 0) {
    return `All ${applicable} applicable objectives are your own; none is recorded as inherited or shared with a service provider.`;
  }
  return `${b.inherited} fully inherited, ${b.shared} partially inherited (shared) and ${b.own} not inherited, of ${applicable} applicable objectives.${skipped}`;
}
