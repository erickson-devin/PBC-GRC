// The count and one-line status the sidebar shows beside Tools & Services, Document Register and Team (#358), read from the program summary the
// journey bar and the dashboard already load. Nothing is shown outside a program, while the summary is loading, after it failed, or for a browser-only
// organization (no summary). The rules are the journey's (programJourney.ts): in-scope tools, expected documents. Pure: types only.

import type { ProgramSummary } from '../types/programSummary';

export interface SidebarRegisterStatus {
  /** The badge figure; null for a row that keeps its own badge (Team shows the role). */
  count: number | null;
  /** What the figure counts, read by a screen reader in place of the bare number. */
  countText: string | null;
  /** One line under the label. */
  status: string;
  /** Something is missing or overdue: the line is amber. */
  attention: boolean;
}

interface SidebarRegisters {
  tools?: SidebarRegisterStatus;
  documents?: SidebarRegisterStatus;
  rbac?: SidebarRegisterStatus;
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

export function sidebarRegisterStatus(summary: ProgramSummary | null, o: { ready: boolean; inProgram: boolean }): SidebarRegisters {
  if (!summary || !o.ready || !o.inProgram) return {};
  const out: SidebarRegisters = {};

  if (summary.inventory.supported) {
    const inScope = summary.inventory.tools.filter((t) => t.assetCategory !== 'OUT_OF_SCOPE');
    const counted = inScope.filter((t) => t.endUsers !== null && t.privilegedUsers !== null).length;
    out.tools = inScope.length === 0
      ? { count: 0, countText: 'none in scope', status: 'None in the boundary yet', attention: true }
      : { count: inScope.length, countText: `${inScope.length} in scope`, status: `${counted} of ${inScope.length} with user counts`, attention: counted < inScope.length };
  }

  const docs = summary.documents;
  if (docs && docs.supported) {
    let status: string;
    let attention: boolean;
    if (docs.overdueCount > 0) { status = `${docs.overdueCount} past review date`; attention = true; }
    else if (docs.expected && docs.expected.total > 0) { status = `${docs.expected.present} of ${docs.expected.total} expected present`; attention = docs.expected.present < docs.expected.total; }
    else if (docs.approvedCount === 0) { status = 'No approved documents yet'; attention = true; }
    else { status = 'None past review date'; attention = false; }
    out.documents = { count: docs.approvedCount, countText: plural(docs.approvedCount, 'approved document', 'approved documents'), status, attention };
  }

  const owners = summary.people.ownerLevelMembers;
  out.rbac = { count: null, countText: null, status: owners === 0 ? 'No owner-level member' : plural(owners, 'owner-level member', 'owner-level members'), attention: owners === 0 };
  return out;
}
