/**
 * Paged reads of an append-only history table (#373). A page is "the rows older than a cursor", ordered newest first by the instant truncated to
 * the millisecond, then by id in byte order. PostgreSQL keeps microseconds but a JavaScript Date keeps milliseconds, so the same truncation is used
 * in ORDER BY and in the cursor comparison: a row at .123456 and a sibling at .123100 are then the same instant and are told apart by id.
 * The memory store applies the same rules to ISO strings.
 */

/** Which rows come before the cursor: `lt` / `le` compare the instant only, `row` compares the (instant, id) pair. */
export type HistoryBound = { op: 'lt' | 'le'; at: string } | { op: 'row'; at: string; id: string };

export const historyOrderSql = (at = 'created_at', id = 'id'): string => `date_trunc('milliseconds', ${at}) DESC, ${id} COLLATE "C" DESC`;

/** The extra WHERE conditions (starting with AND) for a bound; its parameters are numbered from `next`. */
export function historyBoundSql(bound: HistoryBound | null, next: number, at = 'created_at', id = 'id'): { sql: string; params: string[] } {
  if (bound === null) return { sql: '', params: [] };
  const instant = `date_trunc('milliseconds', ${at})`;
  if (bound.op === 'row') {
    return {
      sql: ` AND (${instant} < $${next}::timestamptz OR (${instant} = $${next}::timestamptz AND ${id} COLLATE "C" < $${next + 1}::text))`,
      params: [bound.at, bound.id],
    };
  }
  return { sql: ` AND ${instant} ${bound.op === 'lt' ? '<' : '<='} $${next}::timestamptz`, params: [bound.at] };
}

/** The memory-store twin of historyBoundSql, on ISO strings of the same length (so string order is time order). */
export function inHistoryBound(bound: HistoryBound | null, at: string, id: string): boolean {
  if (bound === null) return true;
  if (bound.op === 'row') return at < bound.at || (at === bound.at && id < bound.id);
  return bound.op === 'lt' ? at < bound.at : at <= bound.at;
}

/** Newest first, then id descending in byte order (the memory twin of historyOrderSql). */
export function compareHistoryDesc(a: { at: string; id: string }, b: { at: string; id: string }): number {
  if (a.at !== b.at) return a.at < b.at ? 1 : -1;
  if (a.id !== b.id) return a.id < b.id ? 1 : -1;
  return 0;
}
