import type { ControlParameter } from '../types/framework';

type DefaultOf = Pick<ControlParameter, 'defaultValue' | 'defaultSource'>;

/** A DoD entry that is guidance on how to choose a value, not a value: the memo starts it with "Guidance:". */
export function isDodGuidance(p: DefaultOf): boolean {
  return p.defaultSource === 'DOD_ODP' && /^guidance:/i.test((p.defaultValue ?? '').trim());
}

/** One line of at most `max` characters: line breaks become spaces, a longer text ends with an ellipsis. */
function oneLine(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

/** The label of the button that fills a parameter with its suggested value, or null when there is none. */
export function odpDefaultButtonLabel(p: DefaultOf): string | null {
  if (!p.defaultValue) return null;
  if (isDodGuidance(p)) return 'Use DoD guidance text';
  if (p.defaultSource === 'DOD_ODP') return `Use DoD value (${oneLine(p.defaultValue, 60)})`;
  return `Use baseline (${p.defaultValue})`;
}

/** The placeholder of the value field: the suggested value when it is short enough to read there, otherwise the general hint. */
export function odpValuePlaceholder(p: DefaultOf): string {
  const flat = (p.defaultValue ?? '').replace(/\s+/g, ' ').trim();
  if (flat === '' || flat.length > 60 || isDodGuidance(p)) return 'An explicit value, e.g. every 90 days';
  return `e.g. ${flat}`;
}

/** Where a DoD value comes from, for the line under the parameter; null for any other parameter. */
export function odpDefaultProvenance(p: DefaultOf, meta: { date: string } | null): string | null {
  if (p.defaultSource !== 'DOD_ODP' || !p.defaultValue) return null;
  const memo = `the DoD CIO memorandum "Organization-Defined Parameters for NIST SP 800-171 Revision 3"${meta?.date ? ` (${meta.date})` : ''}`;
  if (isDodGuidance(p)) return `For this parameter ${memo} gives guidance, not a value. Use it to write your own explicit value.`;
  return `DoD value from ${memo}. Confirm it applies to your contract before using it.`;
}
