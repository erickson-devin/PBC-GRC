// What the assignment due dates show (#364): the dates of a responsibility, what falls due this week, the label of a date, and the batch item that changes a
// due date. Pure: the day is injected (YYYY-MM-DD, UTC), nothing here reads a clock. A due date is a label and never blocks or grants anything.

import type { Assignment, AssignmentChange, ResponsibilitiesResponse, ResponsibilityItem } from '../../types/assignments';
import { formatPoamDate } from '../dashboard/poamTarget';
import { daysUntil } from '../documents/documentRegisterView';
import { isIsoDate } from '../inventory/inventorySchema';
import { responsibilityIsOpen } from './assignmentsView';

/** "This week" is a rolling window: today and the six days after it. */
export const DUE_WEEK_DAYS = 7;

export type DueSource = 'assignment' | 'poam_completion' | 'poam_milestone';
export interface DueDate {
  date: string;
  source: DueSource;
}
export interface DueEntry {
  programId: string;
  programName: string;
  archived: boolean;
  item: ResponsibilityItem;
  date: string;
  source: DueSource;
  /** Whole days from today: negative when the date has passed. */
  days: number;
}

const SOURCE_RANK: Record<DueSource, number> = { assignment: 0, poam_completion: 1, poam_milestone: 2 };

/**
 * The item's open dates, ascending (ties: assignment, poam_completion, poam_milestone). The assignment's dueOn only while responsibilityIsOpen(item); the
 * POA&M dates whenever the server sent poamDates. Malformed dates are dropped.
 */
export function responsibilityDueDates(item: ResponsibilityItem): DueDate[] {
  const out: DueDate[] = [];
  if (isIsoDate(item.dueOn) && responsibilityIsOpen(item)) out.push({ date: item.dueOn, source: 'assignment' });
  if (item.poamDates) {
    if (isIsoDate(item.poamDates.scheduledCompletion)) out.push({ date: item.poamDates.scheduledCompletion, source: 'poam_completion' });
    for (const date of item.poamDates.milestoneDates) if (isIsoDate(date)) out.push({ date, source: 'poam_milestone' });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : SOURCE_RANK[a.source] - SOURCE_RANK[b.source]));
}

/** The earliest of responsibilityDueDates, or null. */
export function nextDueDate(item: ResponsibilityItem): string | null {
  return responsibilityDueDates(item)[0]?.date ?? null;
}

/** Dated items first by nextDueDate ascending, undated last; stable. Returns a new array. */
export function sortResponsibilitiesByDue(items: readonly ResponsibilityItem[]): ResponsibilityItem[] {
  const dated = items.map((item) => ({ item, next: nextDueDate(item) }));
  return dated
    .sort((a, b) => (a.next === b.next ? 0 : a.next === null ? 1 : b.next === null ? -1 : a.next < b.next ? -1 : 1))
    .map((d) => d.item);
}

/** Every due date of every program: overdue (days < 0) and thisWeek (0 <= days < DUE_WEEK_DAYS), each by date, then the response's program order, then item order. */
export function dueThisWeek(r: ResponsibilitiesResponse, today: string): { overdue: DueEntry[]; thisWeek: DueEntry[] } {
  const overdue: DueEntry[] = [];
  const thisWeek: DueEntry[] = [];
  for (const p of r.programs) {
    for (const item of p.items) {
      for (const d of responsibilityDueDates(item)) {
        const days = daysUntil(today, d.date);
        if (Number.isNaN(days)) continue;
        const entry: DueEntry = { programId: p.programId, programName: p.name, archived: p.archived, item, date: d.date, source: d.source, days };
        if (days < 0) overdue.push(entry);
        else if (days < DUE_WEEK_DAYS) thisWeek.push(entry);
      }
    }
  }
  const byDate = (a: DueEntry, b: DueEntry): number => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  return { overdue: overdue.sort(byDate), thisWeek: thisWeek.sort(byDate) };
}

/**
 * 'Due today' | 'Due tomorrow' | 'Due in n days' (soon, within the week) | 'Overdue by 1 day' / 'Overdue by n days' (late) | 'Due <date>' (none);
 * { text: '', tone: 'none' } for a malformed date.
 */
export function dueLabel(date: string, today: string): { text: string; tone: 'none' | 'soon' | 'late' } {
  const days = daysUntil(today, date);
  if (Number.isNaN(days)) return { text: '', tone: 'none' };
  if (days < 0) return { text: days === -1 ? 'Overdue by 1 day' : `Overdue by ${-days} days`, tone: 'late' };
  if (days === 0) return { text: 'Due today', tone: 'soon' };
  if (days === 1) return { text: 'Due tomorrow', tone: 'soon' };
  if (days < DUE_WEEK_DAYS) return { text: `Due in ${days} days`, tone: 'soon' };
  return { text: `Due ${formatPoamDate(date)}`, tone: 'none' };
}

/** The batch item that changes only the due date of an existing assignment (expectedAssignee is its assignee, so a stale write is refused). */
export function dueDateChange(a: Assignment, dueOn: string | null): AssignmentChange {
  return { targetKind: a.targetKind, targetId: a.targetId, duty: a.duty, assignee: a.assignee, expectedAssignee: a.assignee, dueOn };
}
