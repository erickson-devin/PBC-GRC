import { cmmcDisplayId } from '../cmmcGuide/displayId';
import type { DeviceLifecycleResponse, OsLifecycleDraftView } from '../../types/osLifecycle';
import type { ReportMetadata } from '../../types/report';

/**
 * Wording and decisions of the "Operating system end of life" section of the POA&M screen (#245): pure, no React, no hooks, no services.
 * A draft is staged by the server and is not a POA&M item until a person accepts it; only accepted drafts reach the exports. Counts, labels
 * and dates only: no asset id, asset name or host name.
 */

export const OS_POAM_COPY = {
  heading: 'Operating system end of life',
  intro: 'Operating systems in this program that are past their vendor end-of-life date can be staged as draft POA&M items. A draft is not a POA&M item: it prints in the POA&M exports only after a person accepts it.',
  introNotPermitted: 'This framework permits no POA&M, so operating systems in this program that are past their vendor end-of-life date are not staged as draft POA&M items: they have to be upgraded or replaced.',
  introDraftsBelow: 'Drafts staged earlier are shown below.',
  proposedNotPermitted: 'These drafts cannot be accepted because this program\'s framework permits no POA&M. They can only be dismissed.',
  stage: 'Check for end-of-life operating systems', staging: 'Checking…',
  stageHint: 'Stages one draft for each operating system past end of life that has devices and no draft yet. Nothing is added to the POA&M until a draft is accepted.',
  stageUnverified: 'The operating system lifecycle table has not been verified yet, so no operating system can be found past end of life.',
  stageNoControls: 'End-of-life POA&M drafts are available for CMMC and NIST SP 800-171 Rev. 3 / 800-53 programs only: no control of this program\'s framework is mapped to them.',
  draftBadge: 'Draft POA&M item', draftNote: 'Not in the POA&M exports until accepted.',
  proposedHeading: (n: number) => `Drafts to review (${n})`, proposedEmpty: 'No drafts to review.',
  acceptedHeading: (n: number) => `Accepted POA&M items (${n})`, acceptedCaption: 'Accepted end-of-life POA&M items',
  acceptedNote: 'Printed in the POA&M exports as their own section, numbered POAM-OS-001, POAM-OS-002 and so on.',
  dismissedToggle: (n: number) => `Dismissed drafts (${n})`,
  dismissedNote: 'A dismissed draft is not proposed again for the same operating system, even while it is past end of life.',
  accept: 'Accept', dismiss: 'Dismiss', cancel: 'Cancel',
  acceptAria: (label: string) => `Accept the draft for ${label}`, dismissAria: (label: string) => `Dismiss the draft for ${label}`,
  acceptTitle: 'Accept this draft as a POA&M item?',
  acceptBody: (label: string, count: number, controls: string) => `${label}: ${count} ${count === 1 ? 'device' : 'devices'}, controls ${controls}. It will print in the POA&M exports as its own item. An accepted item cannot be dismissed later.`,
  dismissTitle: 'Dismiss this draft?',
  dismissBody: (label: string) => `${label}: the draft is kept as dismissed and is not proposed again for this operating system.`,
  acceptedText: (label: string) => `Accepted the draft for ${label}. It now prints in the POA&M exports.`,
  dismissedText: (label: string) => `Dismissed the draft for ${label}.`,
  readOnly: 'Only a Tenant Owner or Admin can stage, accept or dismiss drafts.',
  archived: 'This program is archived, so its drafts are read-only.',
  browserOnly: 'End-of-life POA&M drafts need an organization stored on the server. This organization is stored only in this browser.',
  loading: 'Loading the end-of-life drafts…',
  loadError: 'The end-of-life drafts could not be loaded. Accepted items do not print in the POA&M exports until they load.',
  noProgram: 'No program is selected, so the end-of-life drafts cannot be shown.',
  retry: 'Retry',
  errUnverified: 'The operating system lifecycle table has not been verified, so nothing was staged.',
  errNotPermitted: 'This program\'s framework permits no POA&M, so nothing was staged or accepted. The operating system has to be upgraded or replaced.',
  errNoControls:'This program\'s framework has no control mapped to end-of-life drafts, so nothing was staged.',
  errResolved: 'This draft was already accepted or dismissed by someone else. The list has been reloaded.',
  errNotFound: 'This draft is no longer in this program. The list has been reloaded.',
  errArchived: 'This program is archived, so its drafts cannot be changed. Nothing was changed.',
  errForbidden: 'Your role cannot stage, accept or dismiss drafts. Only a Tenant Owner or Admin can. Nothing was changed.',
  errNetwork: 'The server could not be reached. Nothing was changed. Try again.',
  errFailed: 'The request did not complete. Nothing was changed. Try again.',
  exportLoading: 'Accepted end-of-life POA&M items are still loading. Exporting now leaves them out.',
  exportError: 'Accepted end-of-life POA&M items could not be loaded. Exporting now leaves them out.',
  fields: { controls: 'Controls', devices: 'Devices', endOfLife: 'End of life', staged: 'Staged', accepted: 'Accepted' },
  notRecorded: 'Not recorded',
};

const cmp = (a: string, b: string): number => a.localeCompare(b, 'en', { numeric: true });

/** The drafts by state: to review by label; accepted by acceptance time (oldest first, then id) so the screen and the exports number them alike; dismissed newest first. */
export function osPoamGroups(drafts: OsLifecycleDraftView[]): { proposed: OsLifecycleDraftView[]; accepted: OsLifecycleDraftView[]; dismissed: OsLifecycleDraftView[] } {
  const byStatus = (s: OsLifecycleDraftView['status']) => drafts.filter((d) => d.status === s);
  return {
    proposed: byStatus('PROPOSED').sort((a, b) => cmp(a.label, b.label) || cmp(a.id, b.id)),
    accepted: byStatus('ACCEPTED').sort((a, b) => cmp(a.resolvedAt ?? '', b.resolvedAt ?? '') || cmp(a.id, b.id)),
    dismissed: byStatus('DISMISSED').sort((a, b) => cmp(b.resolvedAt ?? '', a.resolvedAt ?? '') || cmp(a.id, b.id)),
  };
}

export const osPoamWeaknessId = (index: number): string => `POAM-OS-${String(index + 1).padStart(3, '0')}`;
export const osPoamControlsText = (ids: string[], framework: string): string => ids.map((id) => cmmcDisplayId(id, framework)).join(', ');
export const osPoamWhoWhen = (who: string | null, when: string | null): string => `${(when ?? '').slice(0, 10) || OS_POAM_COPY.notRecorded} by ${who || OS_POAM_COPY.notRecorded}`;

/** The accepted drafts as the report metadata carries them; undefined when there are none, so the exports stay unchanged. */
export function osPoamExportItems(drafts: OsLifecycleDraftView[]): NonNullable<ReportMetadata['osLifecyclePoam']> | undefined {
  const accepted = osPoamGroups(drafts).accepted;
  if (accepted.length === 0) return undefined;
  return accepted.map((d) => ({
    id: d.id,
    label: d.label,
    weakness: d.weakness,
    controlIds: [...d.controlIds],
    endOfLife: d.endOfLife,
    deviceCount: d.deviceCount,
    acceptedBy: d.resolvedBy ?? '',
    acceptedAt: d.resolvedAt ?? '',
  }));
}

/** Whether the Check button shows (write role, server-backed, program not archived) and why it cannot be used, for every role. */
export function osPoamStageAvailability(i: { status: 'unsupported' | 'loading' | 'ready' | 'error'; tableVerified: boolean; controlIds: string[]; canEdit: boolean; archived: boolean; poamPermitted: boolean }): { show: boolean; reason: string | null } {
  // a framework that permits no POA&M never offers the button, whatever the role
  const show = i.status === 'ready' && i.canEdit && !i.archived && i.poamPermitted;
  const reason = i.status !== 'ready' || !i.poamPermitted ? null : !i.tableVerified ? OS_POAM_COPY.stageUnverified : i.controlIds.length === 0 ? OS_POAM_COPY.stageNoControls : null;
  return { show, reason };
}

/** The one intro sentence under the heading; a framework that permits no POA&M adds a pointer to earlier drafts only when there are some. */
export function osPoamIntroText(poamPermitted: boolean, draftCount: number): string {
  if (poamPermitted) return OS_POAM_COPY.intro;
  return draftCount > 0 ? `${OS_POAM_COPY.introNotPermitted} ${OS_POAM_COPY.introDraftsBelow}` : OS_POAM_COPY.introNotPermitted;
}

export function osPoamStageResultText(r: { staged: number; skipped: number }): string {
  const { staged: n, skipped: s } = r;
  if (n === 0 && s === 0) return 'No operating system is past end of life with devices in this program. Nothing was staged.';
  if (n === 0) return `No new drafts: ${s} ${s === 1 ? 'operating system past end of life already has' : 'operating systems past end of life already have'} a draft (dismissed drafts are not proposed again).`;
  const staged = `Staged ${n} draft POA&M ${n === 1 ? 'item' : 'items'} for review.`;
  return s === 0 ? staged : `${staged} ${s} already had a draft.`;
}

export type OsPoamErrorKind = 'unverified' | 'no_controls' | 'not_permitted' | 'resolved' | 'not_found' | 'archived' | 'forbidden' | 'session' | 'network' | 'failed';

/** Fixed copy for a failed stage, accept or dismiss: never the server's message. `reload`: the list on screen is out of date. */
export function osPoamActionError(err: unknown): { kind: OsPoamErrorKind; text: string | null; reload: boolean } {
  const e = err as { name?: unknown; status?: unknown; reason?: unknown } | null;
  if (!e || e.name !== 'ApiError') return { kind: 'failed', text: OS_POAM_COPY.errFailed, reload: false };
  if (e.status === 401) return { kind: 'session', text: null, reload: false };
  if (e.reason === 'lifecycle_unverified') return { kind: 'unverified', text: OS_POAM_COPY.errUnverified, reload: false };
  if (e.reason === 'poam_not_permitted') return { kind: 'not_permitted', text: OS_POAM_COPY.errNotPermitted, reload: true };
  if (e.reason === 'no_mapped_controls') return { kind: 'no_controls', text: OS_POAM_COPY.errNoControls, reload: false };
  if (e.reason === 'draft_resolved') return { kind: 'resolved', text: OS_POAM_COPY.errResolved, reload: true };
  if (e.reason === 'program_archived') return { kind: 'archived', text: OS_POAM_COPY.errArchived, reload: true };
  if (e.status === 403) return { kind: 'forbidden', text: OS_POAM_COPY.errForbidden, reload: false };
  if (e.status === 404) return { kind: 'not_found', text: OS_POAM_COPY.errNotFound, reload: true };
  if (e.status === 0) return { kind: 'network', text: OS_POAM_COPY.errNetwork, reload: false };
  return { kind: 'failed', text: OS_POAM_COPY.errFailed, reload: false };
}

/** The label of the section's button in the POA&M navigation. */
export function osPoamNavText(status: string, data: DeviceLifecycleResponse | null): string {
  if (status !== 'ready' || !data) return OS_POAM_COPY.heading;
  const g = osPoamGroups(data.drafts);
  return `${OS_POAM_COPY.heading} (${g.proposed.length} to review, ${g.accepted.length} accepted)`;
}

/** The notice the Export Center shows while accepted items are not loaded (so an export would leave them out); null when nothing is missing. */
export function osPoamExportNotice(status: string, errorKind: 'no_program' | 'failed' | null): { text: string; retry: boolean } | null {
  if (status === 'loading') return { text: OS_POAM_COPY.exportLoading, retry: false };
  if (status === 'error' && errorKind === 'failed') return { text: OS_POAM_COPY.exportError, retry: true };
  return null;
}
