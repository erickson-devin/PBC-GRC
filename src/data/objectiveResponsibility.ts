/**
 * Who implements an assessment objective (#252): the organization itself (Own), partly a service provider (Shared) or fully a service
 * provider (Inherited). A LABEL: nothing here changes a status, a roll-up, the SPRS score or the POA&M. Pure: no storage, no network.
 * The SSP names the provider by the vendor register's name; a vendor name is never written to a log, an audit event or browser storage.
 */
import { isObjectiveResponsibility, type ObjectiveResponsibility } from '../types/controlObjectives';

/** The label of an objective; a missing or invalid value is Own. */
export function responsibilityOf(o: { responsibility?: unknown } | null | undefined): ObjectiveResponsibility {
  const r = o?.responsibility;
  return isObjectiveResponsibility(r) ? r : 'OWN';
}

export const RESPONSIBILITY_LABELS: Record<ObjectiveResponsibility, string> = {
  OWN: 'Own',
  SHARED: 'Shared',
  INHERITED: 'Inherited',
};

/** What the SSP calls a provider whose name is not known. */
export const GENERIC_PROVIDER = 'an external service provider';

/** Vendor id to vendor name, for the SSP wording. */
export function providerNameMap(vendors: readonly { id: string; name: string }[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const v of vendors) out[v.id] = v.name;
  return out;
}

/** The SSP line for one objective, or null for an Own objective. */
export function responsibilitySspLine(letter: string, r: ObjectiveResponsibility, providerName: string | null): string | null {
  if (r === 'OWN') return null;
  const name = providerName?.trim() || GENERIC_PROVIDER;
  if (r === 'INHERITED') return `[${letter}] Inherited from ${name}: the provider fully implements this objective.`;
  return `[${letter}] Shared with ${name}: the provider implements part of this objective and the organization implements the rest.`;
}

/** The provider as a person reads it; `known` is false when no provider is chosen or the register no longer holds it. */
export function providerLabel(
  providerVendorId: string | null | undefined,
  names: Readonly<Record<string, string>>
): { text: string; known: boolean } {
  const name = providerVendorId ? names[providerVendorId]?.trim() : '';
  return name ? { text: name, known: true } : { text: GENERIC_PROVIDER, known: false };
}
