// What the dashboard's objective inheritance section says (#252): the counts, the per-domain rows with their screen-reader text, the empty and
// not-applicable wording. A label count only: never a status or a score. Pure: types and the two dashboard helpers only.

import type { InheritanceBreakdown } from './inheritanceBreakdown';
import { inheritanceDomainRows, inheritanceSummaryText } from './inheritanceBreakdown';
import { percentages } from './domainChart';

export type InheritanceKind = 'INHERITED' | 'SHARED' | 'OWN';
export const INHERITANCE_ORDER: InheritanceKind[] = ['INHERITED', 'SHARED', 'OWN'];

export const INHERITANCE_TEXT = {
  title: 'Objective inheritance',
  legend: { INHERITED: 'Fully inherited', SHARED: 'Partially inherited (shared)', OWN: 'Not inherited (your own)' },
  loading: 'Counting objectives…',
  noApplicable: 'No applicable objectives in this program yet.',
  noObjectivesRow: 'No applicable objectives',
  listLabel: 'Objectives per domain by responsibility',
  tableCaption: 'Objectives per domain by responsibility',
  showTable: 'Show as table',
  labelOnly: 'Responsibility is a label: it never changes a status, the score or the POA&M. An inherited objective is still marked Met by a person.',
  copyNote: 'Evidence copied between frameworks is not inheritance and is not counted.',
} as const;

export interface InheritanceRow {
  code: string;
  name: string;
  applicable: number;
  inherited: number;
  shared: number;
  own: number;
  notApplicable: number;
  /** Always the three kinds in INHERITANCE_ORDER; `pct` sums to 100 (all zeros for a domain with no applicable objectives). */
  segments: { kind: InheritanceKind; count: number; pct: number }[];
  /** The data layer's row text, e.g. "AC: 1 inherited, 1 shared, 2 own, 1 not applicable, of 5". */
  text: string;
  /** What a screen reader hears: the domain name in place of its code, e.g. "Access Control: 1 inherited, 1 shared, 2 own, 1 not applicable, of 5 objectives". */
  srText: string;
  /** e.g. "1 inherited, 1 shared". */
  short: string;
}

export interface InheritanceView {
  state: 'none' | 'empty' | 'populated';
  applicable: number;
  counts: Record<InheritanceKind, number>;
  /** Null in the populated state: the summary already says how many are not counted. */
  notApplicableText: string | null;
  withoutProviderText: string | null;
  /** Only the guidance: in the empty state the summary above it already says every objective is your own. */
  emptyText: string;
  summary: string;
  rows: InheritanceRow[];
}

/** What to do when nothing is inherited or shared (the summary line has already said every applicable objective is your own). */
export function inheritanceEmptyText(applicable: number): string {
  return `When a service provider covers ${applicable === 1 ? 'it' : 'one'}, mark it Shared or Inherited on its control's Assessment Objectives tab.`;
}

export function notApplicableText(n: number): string | null {
  if (n <= 0) return null;
  return n === 1 ? '1 Not applicable objective is not counted.' : `${n} Not applicable objectives are not counted.`;
}

export function withoutProviderHint(n: number): string | null {
  if (n <= 0) return null;
  return n === 1
    ? '1 shared or inherited objective has no service provider chosen. The SSP names "an external service provider" for it.'
    : `${n} shared or inherited objectives have no service provider chosen. The SSP names "an external service provider" for them.`;
}

export function inheritanceView(b: InheritanceBreakdown, domains: Record<string, { name: string }>): InheritanceView {
  const applicable = b.inherited + b.shared + b.own;
  const state: InheritanceView['state'] = applicable === 0 ? 'none' : b.inherited + b.shared === 0 ? 'empty' : 'populated';
  const rows: InheritanceRow[] = inheritanceDomainRows(b, domains).map((r) => {
    const c = r.counts;
    const rowApplicable = c.inherited + c.shared + c.own;
    const pct = percentages([c.inherited, c.shared, c.own]);
    const counts = [c.inherited, c.shared, c.own];
    return {
      code: r.code,
      name: r.name,
      applicable: rowApplicable,
      inherited: c.inherited,
      shared: c.shared,
      own: c.own,
      notApplicable: c.notApplicable,
      segments: INHERITANCE_ORDER.map((kind, i) => ({ kind, count: counts[i], pct: pct[i] })),
      text: r.text,
      srText:
        c.total === 0
          ? `${r.name}: no objectives`
          : `${r.name}: ${c.inherited} inherited, ${c.shared} shared, ${c.own} own, ${c.notApplicable} not applicable, of ${c.total} objectives`,
      short: `${c.inherited} inherited, ${c.shared} shared`,
    };
  });
  return {
    state,
    applicable,
    counts: { INHERITED: b.inherited, SHARED: b.shared, OWN: b.own },
    notApplicableText: state === 'populated' ? null : notApplicableText(b.notApplicable),
    withoutProviderText: withoutProviderHint(b.withoutProvider),
    emptyText: inheritanceEmptyText(applicable),
    summary: inheritanceSummaryText(b),
    rows,
  };
}
