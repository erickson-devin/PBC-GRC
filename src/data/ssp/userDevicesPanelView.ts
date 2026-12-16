import type { OsLifecycleTable, UnmanagedDeviceCount, UserDeviceRow, UserDeviceSummary } from '../../types/osLifecycle';
import type { UnsavedTextEntry } from '../../services/unsavedText';
import { compareOsEntries, lifecycleRowLabel, parseUnmanagedCountInput, verdictLabel, type OsSortKey } from '../lifecycle/osLifecycle';
import { OS_LIFECYCLE_TABLE } from '../lifecycle/osLifecycleTable';

/**
 * Wording and decisions of the user-devices panel of the SSP builder (#245): pure, no React, no hooks, no services. The components only
 * place these. Counts, labels and dates only: no asset id, asset name or host name, and the unmanaged-count note never goes into any text
 * built here (it may be CUI).
 */

export const UNMANAGED_COUNT_MAX = 100000;
export const UNMANAGED_NOTE_MAX = 1000;

export const USER_DEVICES_COPY = {
  heading: '2.1.3 User devices and operating system support',
  intro: 'User devices (workstations, laptops, phones and tablets) in the program boundary, counted by operating system from the asset inventory, plus devices a person counted that no inventory covers. Printed in the SSP as section 2.1.3. Derived from the inventory, so it is not part of this section\'s sign-off.',
  caption: 'User devices by operating system',
  loading: 'Loading the user devices…',
  loadError: 'The user devices could not be loaded. The SSP leaves out section 2.1.3 until they load.',
  browserLoadError: 'The asset inventory could not be loaded, so the user devices cannot be counted.',
  noProgram: 'No program is selected, so the user devices cannot be shown.',
  retry: 'Retry',
  empty: 'No user devices are recorded in this program boundary. Record each workstation, laptop, phone or tablet in the asset inventory with its operating system, or add a count of unmanaged devices.',
  tableUnverified: 'The operating system lifecycle table has not been verified yet, so no end-of-life status is shown. The device counts are shown and print in the SSP.',
  browserOnly: 'This organization is stored only in this browser: devices are counted from the operating system recorded on each asset. Scanner data, unmanaged-device counts and end-of-life POA&M drafts need an organization stored on the server.',
  scannerNotLoaded: 'Scanner data is not included: devices are counted from the operating system recorded on each asset.',
  recordedWins: 'The scanner never changes the operating system recorded on an asset. Where the two differ, the recorded one is counted.',
  readOnly: 'Only a Tenant Owner or Admin can record unmanaged devices.',
  archived: 'This program is archived, so its unmanaged-device counts are read-only.',
  pastEolPointer: 'Operating systems past end of life can be staged as draft POA&M items in the POA&M section "Operating system end of life".',
  pastEolNotPermitted: 'Operating systems past end of life have to be upgraded or replaced: POA&Ms are not permitted for this program\'s framework.',
  openPoam: 'Open the POA&M page',
  add: 'Add unmanaged devices',
  noOptions: 'The operating system lifecycle table lists no releases without devices here, so no other count can be added.',
  notAvailable: 'Not available',
  // editor
  osLabel: 'Operating system',
  osPlaceholder: 'Choose an operating system…',
  osHint: 'Releases in the lifecycle table that have no devices in this program yet.',
  osError: 'Choose an operating system.',
  countLabel: 'Unmanaged devices',
  countHint: 'Devices running this operating system that are not in the asset inventory, for example personal laptops used for work. Added to the inventory count, never replacing it. 0 removes the count.',
  countError: `Unmanaged devices: a whole number from 0 to ${UNMANAGED_COUNT_MAX}.`,
  noteLabel: 'Note (optional)',
  noteHint: 'Where the count comes from, for example a purchase list or a survey. Do not enter device names, host names or CUI.',
  noteError: `Note: at most ${UNMANAGED_NOTE_MAX} characters. Line breaks and tabs are allowed; other control characters are not.`,
  titleAdd: 'Add unmanaged devices',
  titleEdit: (label: string) => `Unmanaged devices: ${label}`,
  readOnlyNote: 'Only a Tenant Owner or Admin can change this count.',
  notRecorded: 'Not recorded',
  updatedBy: (who: string, when: string) => `Last changed by ${who} on ${when.slice(0, 10)}.`,
  save: 'Save', saving: 'Saving…', cancel: 'Cancel', close: 'Close',
  removeQuestion: (n: number, label: string) => `Remove the count of ${n} unmanaged devices for ${label}? Its note is removed too.`,
  keepCount: 'Keep the count', removeCount: 'Remove the count',
  discardQuestion: 'Discard your changes to this count? They have not been saved.',
  keepEditing: 'Keep editing', discard: 'Discard changes',
  saveStale: 'Someone else changed this count while you were editing. Nothing was saved, and your entries are still in the form.',
  saveNotFound: 'This operating system is not in the lifecycle table of this version of the app. Nothing was saved.',
  saveNotUserDevice: 'This operating system is a server operating system, so unmanaged user devices are not counted for it. Nothing was saved.',
  saveArchived: 'This program was archived while you were editing, so its counts are read-only. Nothing was saved.',
  saveForbidden: 'Your role cannot record unmanaged devices. Only a Tenant Owner or Admin can. Nothing was saved.',
  saveNoProgram: 'No program is selected, so the count cannot be saved. Nothing was saved.',
  saveInvalid: 'One of the values was not accepted. Check the fields and try again.',
  saveNetwork: 'The server could not be reached. Nothing was saved; your entries are still in the form. Try again.',
  saveFailed: 'The count could not be saved. Your entries are still in the form. Try again.',
  loadCurrent: 'Load the current values',
  loadingCurrent: 'Loading the current values…',
  loadCurrentFailed: 'The current values could not be loaded. Try again.',
  loadedNoConflict: 'The current values are loaded. Your changes are kept; save again to apply them.',
  loadedConflict: (fields: string) => `The current values are loaded. Saved meanwhile and different from your entries: ${fields}. Saving now replaces them.`,
  useCurrent: 'Use the current values instead',
  nothingToSave: 'Nothing to save: the count already had these values.',
};

export const userDeviceHeaders = (browserOnly: boolean): string[] =>
  ['Operating system', 'Release', 'Edition', 'Devices in inventory', ...(browserOnly ? [] : ['Unmanaged devices']), 'End of life', 'Status'];

export type UserDevicesPanelState = 'loading' | 'error' | 'no_program' | 'browser_error' | 'empty' | 'populated';
export interface UserDevicesLoadInput {
  status: 'unsupported' | 'loading' | 'ready' | 'error';
  errorKind: 'no_program' | 'failed' | null;
  browserLoad: 'loading' | 'ready' | 'error';
  summary: UserDeviceSummary | null;
}

export function userDevicesPanelState(i: UserDevicesLoadInput): UserDevicesPanelState {
  if (i.status === 'unsupported') {
    if (i.browserLoad === 'loading') return 'loading';
    if (i.browserLoad === 'error') return 'browser_error';
  } else if (i.status === 'loading') {
    return 'loading';
  } else if (i.status === 'error') {
    return i.errorKind === 'no_program' ? 'no_program' : 'error';
  }
  if (!i.summary) return 'loading';
  return i.summary.rows.length === 0 ? 'empty' : 'populated';
}

export const userDeviceRowKey = (r: UserDeviceRow): string => r.lifecycleId ?? `product:${r.productId}`;

export type StatusTone = 'rose' | 'amber' | 'emerald' | 'neutral';
export type StatusIcon = 'past' | 'today' | 'ok' | 'review' | 'unverified';

/** The status of a row: meaning is always carried by the text and an icon, never by colour alone. A review state is never green. */
export function userDeviceStatusView(row: UserDeviceRow, tableVerified: boolean): { tone: StatusTone; icon: StatusIcon; text: string } {
  if (!tableVerified && row.verdict !== 'no_vendor_date') return { tone: 'neutral', icon: 'unverified', text: verdictLabel('unverified') };
  const text = verdictLabel(row.verdict);
  switch (row.verdict) {
    case 'past_eol': return { tone: 'rose', icon: 'past', text };
    case 'ends_today': return { tone: 'amber', icon: 'today', text };
    case 'supported': return { tone: 'emerald', icon: 'ok', text };
    case 'unverified': return { tone: 'neutral', icon: 'unverified', text };
    default: return { tone: 'amber', icon: 'review', text };
  }
}

export function userDeviceCells(row: UserDeviceRow, t: OsLifecycleTable = OS_LIFECYCLE_TABLE): { product: string; release: string; edition: string; endOfLife: string } {
  const product = t.products.find((p) => p.id === row.productId)?.name ?? row.label;
  return {
    product,
    release: row.lifecycleId === null ? 'Not known' : row.release,
    edition: row.lifecycleId === null ? 'Not known' : row.edition ?? 'All editions',
    endOfLife: row.endOfLife ?? (row.verdict === 'no_vendor_date' ? 'None published' : 'Not shown'),
  };
}

export function userDeviceRowNotes(row: UserDeviceRow): string[] {
  const notes: string[] = [];
  if (row.extendedSupportEnd) notes.push(`Paid extended support until ${row.extendedSupportEnd} (does not count as supported).`);
  if (row.scannerOnly > 0) notes.push(`${row.scannerOnly} counted from scanner data only (no operating system recorded).`);
  if (row.scannerDiffers > 0) notes.push(`${row.scannerDiffers} where the scanner reports a different operating system (the recorded one is counted).`);
  if (row.refinedByScanner > 0) notes.push(`${row.refinedByScanner} with the release taken from the scanner.`);
  if (row.unconfirmedCount > 0) notes.push(`${row.unconfirmedCount} awaiting confirmation in the inventory.`);
  if (row.lifecycleId === null) notes.push('Release not known: record the release on the asset to check its end of life.');
  return notes;
}

const sumOf = (rows: readonly UserDeviceRow[], pick: (r: UserDeviceRow) => number): number => rows.reduce((t, r) => t + pick(r), 0);

export function userDeviceSummaryLines(s: UserDeviceSummary, browserOnly: boolean): string[] {
  const inv = sumOf(s.rows, (r) => r.inventoryCount);
  const unm = sumOf(s.rows, (r) => r.unmanagedCount);
  const lines = [`${inv} ${inv === 1 ? 'user device' : 'user devices'} in the inventory${browserOnly ? '' : `, ${unm} unmanaged`}.`];
  const u = s.unrecognisedCount;
  if (u > 0) lines.push(`${u} ${u === 1 ? 'device has' : 'devices have'} an operating system that is not recognised and ${u === 1 ? 'is' : 'are'} not counted above: review ${u === 1 ? 'it' : 'them'} in the asset inventory.`);
  const n = s.nonUserDeviceCount;
  if (n > 0) lines.push(`${n} ${n === 1 ? 'server is' : 'servers are'} not counted (not a user device).`);
  lines.push(`As of ${s.asOf}. Lifecycle table ${s.tableVersion}, ${s.tableVerified ? 'verified' : 'not verified'}.`);
  return lines;
}

/** How many rows are past end of life (0 while the table is unverified). */
export const pastEolRowCount = (s: UserDeviceSummary): number => (s.tableVerified ? s.rows.filter((r) => r.verdict === 'past_eol').length : 0);

/** The note under the table when a row is past end of life: a pointer to the POA&M page, or (a framework that permits no POA&M) that the system must be upgraded or replaced, with no pointer. */
export const pastEolNote = (poamPermitted: boolean): { text: string; showOpenPoam: boolean } =>
  poamPermitted ? { text: USER_DEVICES_COPY.pastEolPointer, showOpenPoam: true } : { text: USER_DEVICES_COPY.pastEolNotPermitted, showOpenPoam: false };

/** The releases a count can be added for: client and mobile rows of the table that have no row in the summary yet. */
export function unmanagedPickerOptions(rows: UserDeviceRow[], t: OsLifecycleTable = OS_LIFECYCLE_TABLE): { id: string; label: string }[] {
  const taken = new Set(rows.map((r) => r.lifecycleId).filter((id): id is string => id !== null));
  const options: (OsSortKey & { id: string; label: string })[] = [];
  for (const row of t.rows) {
    const product = t.products.find((p) => p.id === row.productId);
    if (!product || (product.deviceClass !== 'client' && product.deviceClass !== 'mobile') || taken.has(row.id)) continue;
    options.push({ id: row.id, label: lifecycleRowLabel(row, product), product: product.name, release: row.release, edition: row.edition });
  }
  return options.sort(compareOsEntries).map(({ id, label }) => ({ id, label }));
}

export const unmanagedButtonLabel = (kind: 'edit' | 'add' | 'view', label: string): string =>
  `${kind === 'edit' ? 'Edit' : kind === 'add' ? 'Add' : 'View'} unmanaged devices for ${label}`;

/** The one line the Export Center shows under the SSP: what 2.1.3 will print, or why it is left out. */
export function userDevicesExportLine(i: UserDevicesLoadInput): string {
  const state = userDevicesPanelState(i);
  if (state === 'loading') return 'User devices (2.1.3): loading…';
  if (state === 'error' || state === 'no_program' || state === 'browser_error') return 'User devices (2.1.3): could not be loaded, so section 2.1.3 is left out.';
  const s = i.summary as UserDeviceSummary;
  const browser = i.status === 'unsupported';
  const inv = sumOf(s.rows, (r) => r.inventoryCount);
  const unm = sumOf(s.rows, (r) => r.unmanagedCount);
  const n = s.rows.length;
  return `User devices (2.1.3): ${inv} in the inventory${browser ? '' : `, ${unm} unmanaged`}, ${n} operating system${n === 1 ? '' : 's'}${browser ? ' (recorded operating system only)' : ''}${s.tableVerified ? '.' : '; the lifecycle table is not verified, so no end-of-life status prints.'}`;
}

// ---------------------------------------------------------------------------------------------- editor form

export type UnmanagedSaveBody = { count: number; note: string; expectedUpdatedAt: string | null };
export interface UnmanagedForm { lifecycleId: string; count: string; note: string }
export type UnmanagedField = 'lifecycleId' | 'count' | 'note';

export const unmanagedFormFrom = (lifecycleId: string, e: UnmanagedDeviceCount | null): UnmanagedForm => ({ lifecycleId, count: e ? String(e.count) : '', note: e?.note ?? '' });

export function unmanagedFormErrors(form: UnmanagedForm): Partial<Record<UnmanagedField, string>> {
  const errors: Partial<Record<UnmanagedField, string>> = {};
  if (form.lifecycleId === '') errors.lifecycleId = USER_DEVICES_COPY.osError;
  const countOk = /^\d+$/.test(form.count);
  if (!countOk) errors.count = USER_DEVICES_COPY.countError;
  const r = parseUnmanagedCountInput({ count: countOk ? Number(form.count) : 0, note: form.note });
  if (!r.ok) {
    if (r.field === 'count') errors.count = USER_DEVICES_COPY.countError;
    else if (r.field === 'note') errors.note = USER_DEVICES_COPY.noteError;
  }
  return errors;
}

export const unmanagedFormDirty = (base: UnmanagedDeviceCount | null, f: UnmanagedForm): boolean => f.count !== (base ? String(base.count) : '') || f.note !== (base?.note ?? '');
export const unmanagedFormBody = (f: UnmanagedForm, base: UnmanagedDeviceCount | null): UnmanagedSaveBody => ({ count: Number(f.count), note: f.note, expectedUpdatedAt: base?.updatedAt ?? null });
/** Setting an existing count to 0 removes it (and its note): ask first. */
export const unmanagedNeedsRemoveConfirm = (base: UnmanagedDeviceCount | null, f: UnmanagedForm): boolean => base !== null && f.count === '0';

/** Three-way merge after a stale write: a field the person did not touch takes the new server value; a conflict = touched by both, to different values. */
export function rebaseUnmanagedForm(was: UnmanagedDeviceCount | null, now: UnmanagedDeviceCount | null, form: UnmanagedForm): { form: UnmanagedForm; conflicts: ('count' | 'note')[] } {
  const wasForm = unmanagedFormFrom(form.lifecycleId, was);
  const nowForm = unmanagedFormFrom(form.lifecycleId, now);
  const next: UnmanagedForm = { ...nowForm };
  const conflicts: ('count' | 'note')[] = [];
  for (const k of ['count', 'note'] as const) {
    if (form[k] === wasForm[k]) continue;
    next[k] = form[k];
    if (nowForm[k] !== wasForm[k] && nowForm[k] !== form[k]) conflicts.push(k);
  }
  return { form: next, conflicts };
}

export const unmanagedFieldNames = (c: ('count' | 'note')[]): string => c.map((f) => (f === 'count' ? 'unmanaged devices' : 'note')).join(', ');

export type UnmanagedSaveErrorKind = 'stale' | 'archived' | 'forbidden' | 'no_program' | 'not_found' | 'invalid' | 'network' | 'session' | 'failed';

/** Fixed copy for a failed save: never the server's message, never a value. Same ApiError check as controlPoamSaveError. */
export function unmanagedSaveError(err: unknown): { kind: UnmanagedSaveErrorKind; field: 'count' | 'note' | null; text: string | null } {
  const e = err as { name?: unknown; status?: unknown; reason?: unknown; field?: unknown } | null;
  if (!e || e.name !== 'ApiError') return { kind: 'failed', field: null, text: USER_DEVICES_COPY.saveFailed };
  const status = e.status;
  const reason = e.reason;
  if (status === 401) return { kind: 'session', field: null, text: null };
  if (status === 409 && reason === 'stale_write') return { kind: 'stale', field: null, text: USER_DEVICES_COPY.saveStale };
  if (reason === 'program_archived') return { kind: 'archived', field: null, text: USER_DEVICES_COPY.saveArchived };
  if (reason === 'program_required') return { kind: 'no_program', field: null, text: USER_DEVICES_COPY.saveNoProgram };
  if (reason === 'not_a_user_device_row') return { kind: 'not_found', field: null, text: USER_DEVICES_COPY.saveNotUserDevice };
  if (status === 404) return { kind: 'not_found', field: null, text: USER_DEVICES_COPY.saveNotFound };
  if (status === 400) {
    if (e.field === 'count') return { kind: 'invalid', field: 'count', text: USER_DEVICES_COPY.countError };
    if (e.field === 'note') return { kind: 'invalid', field: 'note', text: USER_DEVICES_COPY.noteError };
    return { kind: 'invalid', field: null, text: USER_DEVICES_COPY.saveInvalid };
  }
  if (status === 403) return { kind: 'forbidden', field: null, text: USER_DEVICES_COPY.saveForbidden };
  if (status === 0) return { kind: 'network', field: null, text: USER_DEVICES_COPY.saveNetwork };
  return { kind: 'failed', field: null, text: USER_DEVICES_COPY.saveFailed };
}

/** The polite announcement after a save: the label and the count only, never the note. */
export const unmanagedSavedText = (label: string, count: number, changed: boolean): string =>
  !changed ? USER_DEVICES_COPY.nothingToSave : count === 0 ? `Removed the unmanaged-device count for ${label}.` : `Saved: ${count} unmanaged ${count === 1 ? 'device' : 'devices'} for ${label}.`;

/** The typed note that is not saved, for the session rescue. The label carries the row id only, never the text. */
export function unmanagedUnsavedText(base: UnmanagedDeviceCount | null, f: UnmanagedForm): UnsavedTextEntry[] {
  if (f.note === '' || f.note === (base?.note ?? '')) return [];
  return [{ key: `unmanaged:${f.lifecycleId}:note`, label: `Unmanaged devices note, ${f.lifecycleId}`, text: f.note }];
}
