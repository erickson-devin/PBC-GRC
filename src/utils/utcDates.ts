/**
 * Date text and date filters for screens that deal with UTC calendar dates and instants (access end dates, release notes, announcements, the audit ledger).
 * Pure: nothing here reads the clock.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A real 'YYYY-MM-DD' date as the instant its UTC day starts; null for anything else (years 0-99 included: Date.UTC maps them to 19xx). */
function ymdUtcMs(ymd: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? t.getTime() : null;
}

/** '2026-12-31' -> '31 Dec 2026'. A value that is not a real Y-M-D date comes back unchanged. */
export function formatUtcDate(ymd: string): string {
  const ms = ymdUtcMs(ymd);
  if (ms === null) return ymd;
  const t = new Date(ms);
  return `${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}`;
}

/** A From / To date filter as instants: From's 00:00:00.000 UTC to To's 23:59:59.999 UTC, both included. An empty or invalid date is no bound; a From after To is kept as given (nothing matches). */
interface UtcDayRange { fromMs: number | null; toMs: number | null }

export function utcDayRange(from: string, to: string): UtcDayRange {
  const end = ymdUtcMs(to);
  return { fromMs: ymdUtcMs(from), toMs: end === null ? null : end + 86_400_000 - 1 };
}

/** True when the instant lies in the range. An instant that cannot be read always passes: it cannot be placed, and an odd audit entry is better seen than filtered away. */
export function inUtcDayRange(iso: string, range: UtcDayRange): boolean {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return true;
  return (range.fromMs === null || ms >= range.fromMs) && (range.toMs === null || ms <= range.toMs);
}

/** '2026-11-20T14:05:00.000Z' -> '20 Nov 2026, 14:05 UTC'. An unparsable value comes back unchanged. */
export function formatUtcDateTime(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  const t = new Date(ms);
  const hh = String(t.getUTCHours()).padStart(2, '0');
  const mm = String(t.getUTCMinutes()).padStart(2, '0');
  return `${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}, ${hh}:${mm} UTC`;
}

/** An instant in the viewer's own time zone; `fmt` is injectable so tests do not depend on the machine's locale. */
export function formatLocalDateTime(
  ms: number,
  fmt: (d: Date) => string = (d) => d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
): string {
  return fmt(new Date(ms));
}
