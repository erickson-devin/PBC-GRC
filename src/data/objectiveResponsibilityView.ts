// What the responsibility control on an assessment objective says and does (#252): the chip, the provider picker notes, the save arguments and the
// announcement. A label only: nothing here touches a status. Pure: types and ./objectiveResponsibility only (no hook, no storage).

import type { AssessmentObjective, ObjectiveResponsibility } from '../types/assessment';
import { RESPONSIBILITY_LABELS, responsibilityOf } from './objectiveResponsibility';

/** Same union as VendorRegisterStatus (in useVendorRegister); redeclared so this module imports no hook. */
export type ProviderListStatus = 'unsupported' | 'loading' | 'ready' | 'error';

export type ProviderNoteKind = 'browserOnly' | 'loading' | 'error' | 'noVendors' | 'noProvider';

export const RESPONSIBILITY_CHOICES: readonly ObjectiveResponsibility[] = ['OWN', 'SHARED', 'INHERITED'];

export const RESPONSIBILITY_TEXT = {
  heading: 'Responsibility',
  intro: 'Responsibility (Own, Shared or Inherited) is a label for the SSP and the dashboard. It never marks an objective Met: an inherited objective is still assessed and marked Met by a person.',
  labelOnly: 'A label only: the status does not change.',
  providerNone: 'No provider chosen',
  noProviderHint: 'No service provider chosen. The SSP says "an external service provider" until you choose one.',
  browserOnly: 'Service providers come from the vendor register, which needs a server-backed organization. The label is saved without a provider.',
  noVendors: 'The vendor register has no entries yet. Add the provider on the Tools & Services page, then choose it here.',
  vendorsLoading: 'Loading the vendor register…',
  vendorsError: 'The vendor register could not be loaded, so no provider can be chosen right now. The label can still be saved.',
  notApplicable: 'Responsibility is not counted while this objective is Not applicable.',
  archived: 'This program is archived. Restore it to change the responsibility.',
  addProvider: 'Add a provider to the vendor register',
} as const;

export const RESPONSIBILITY_OPTION_TEXT: Record<ObjectiveResponsibility, string> = {
  OWN: 'Own: you implement it',
  SHARED: 'Shared: you and a service provider',
  INHERITED: 'Inherited: a service provider implements it',
};

export const RESPONSIBILITY_HELP: Record<ObjectiveResponsibility, string> = {
  OWN: 'Own: your organization implements this objective.',
  SHARED: 'Shared: your organization and a service provider each implement part of it.',
  INHERITED: 'Inherited: a service provider fully implements it.',
};

export interface ResponsibilityChip {
  text: string;
  tone: 'own' | 'provider' | 'hint';
}

/** The chip beside the heading: Own, or Shared / Inherited with the provider as far as the register has been read. */
export function responsibilityChip(
  o: Pick<AssessmentObjective, 'responsibility' | 'providerVendorId'>,
  names: Record<string, string>,
  status: ProviderListStatus
): ResponsibilityChip {
  const r = responsibilityOf(o);
  if (r === 'OWN') return { text: RESPONSIBILITY_LABELS.OWN, tone: 'own' };
  const label = RESPONSIBILITY_LABELS[r];
  const id = o.providerVendorId ?? null;
  if (!id) {
    // A browser-only organization has no register to choose from, so there is nothing to nag about
    return status === 'unsupported' ? { text: label, tone: 'provider' } : { text: `${label} · no provider chosen`, tone: 'hint' };
  }
  if (status === 'unsupported') return { text: label, tone: 'provider' };
  if (status === 'loading') return { text: `${label} · provider loading…`, tone: 'provider' };
  if (status === 'error') return { text: `${label} · provider name not loaded`, tone: 'hint' };
  const name = names[id]?.trim();
  return name ? { text: `${label} · ${name}`, tone: 'provider' } : { text: `${label} · provider removed from the vendor register`, tone: 'hint' };
}

/** The provider select's options, by name. */
export function providerOptions(vendors: ReadonlyArray<{ id: string; name: string }>): { value: string; label: string }[] {
  return vendors
    .map((v) => ({ value: v.id, label: v.name }))
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }));
}

/** The provider select's starting value: the saved provider while the register still holds it, otherwise none. */
export function providerDraftOf(o: Pick<AssessmentObjective, 'providerVendorId'>, names: Record<string, string>): string {
  const id = o.providerVendorId ?? null;
  return id && id in names ? id : '';
}

/** The line under the editor about the provider, or null when there is nothing to say. */
export function providerPickerNote(status: ProviderListStatus, vendorCount: number, draftProvider: string): { text: string; alert: boolean; kind: ProviderNoteKind } | null {
  if (status === 'unsupported') return { text: RESPONSIBILITY_TEXT.browserOnly, alert: false, kind: 'browserOnly' };
  if (status === 'loading') return { text: RESPONSIBILITY_TEXT.vendorsLoading, alert: false, kind: 'loading' };
  if (status === 'error') return { text: RESPONSIBILITY_TEXT.vendorsError, alert: true, kind: 'error' };
  if (vendorCount === 0) return { text: RESPONSIBILITY_TEXT.noVendors, alert: false, kind: 'noVendors' };
  return draftProvider ? null : { text: RESPONSIBILITY_TEXT.noProviderHint, alert: false, kind: 'noProvider' };
}

/** The polite live-region text after a provider was added from the editor. */
export function providerAddedAnnouncement(name: string): string {
  return `${name.trim() || 'The new vendor'} was added to the vendor register and chosen as the provider. Select Save to keep the label.`;
}

/** What Save sends: Own never carries a provider, and an empty choice is no provider. */
export function responsibilitySaveArgs(r: ObjectiveResponsibility, draftProvider: string): [ObjectiveResponsibility, string | null] {
  return [r, r === 'OWN' ? null : draftProvider || null];
}

/** The polite live-region text after a save. */
export function responsibilityAnnouncement(letter: string, r: ObjectiveResponsibility, providerName: string | null): string {
  const label = RESPONSIBILITY_LABELS[r];
  const who = r !== 'OWN' && providerName ? ` (${providerName})` : '';
  return `Responsibility of objective [${letter}] set to ${label}${who}. Its status is unchanged.`;
}
