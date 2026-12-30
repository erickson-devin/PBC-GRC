/**
 * Organizations whose data is still in this browser but which nobody can open (#448, #449): the wording and row text of the
 * administrator panel. Pure: no React, no storage. An organization's id can contain its name, so no function here reads it.
 */
import type { ComplianceFramework } from '../types/framework';
import { formatUtcDateTime } from '../utils/utcDates';

export interface ParkedOrganization {
  id: string;
  tag: string;
  lastSaved: string | null;
  evidenceFiles: number;
  parkedFor: 'this_account' | 'other_account' | 'nobody';
}
export interface LeftoverOrganization {
  id: string;
  tag: string;
  lastSaved: string | null;
  evidenceFiles: number;
  answeredControls: number;
  suggestedFramework: ComplianceFramework | null;
}
export type LeftoverAction = 'takeOver' | 'reattach' | 'remove';
export type AttachResult = 'attached' | 'duplicate' | 'refused';

export const LEFTOVER_TEXT = {
  heading: 'Organizations left in this browser',
  lead: 'This browser still holds data for organizations that nobody can open from here. Their names are not shown because the data may belong to another person. Each one has a short reference instead.',
  parkedHeading: 'Kept at sign-out',
  parkedLead: 'These organizations exist only in this browser. They were kept when someone signed out.',
  leftoversHeading: 'Not linked to any organization',
  leftoversLead: 'This data is in no organization list. An older version of the app left it at sign-out, or it belonged to an organization on a server that has since been reinstalled.',
  unavailable: 'The full list of organizations on the server could not be read, so other leftover data cannot be identified safely. Nothing was changed.',
  checkAgain: 'Check again',
  empty: 'There is no leftover organization data to show.',
  cancel: 'Cancel',
  cannotUndo: 'This cannot be undone.',
  takeOverWarning: 'The data may belong to another person. Take it over only if you are allowed to see it.',
  reattachWarning: 'The data may belong to another person. It may also have come from an organization stored on a server.',
  reattachNotes: 'Implementation notes from before cannot be recovered.',
  nameLabel: 'Organization name (required)',
  frameworkLabel: 'Framework (required)',
  frameworkPlaceholder: 'Choose a framework',
  frameworkSuggested: 'Suggested from the saved data. Check that it is right.',
  frameworkUnknown: 'The framework could not be worked out from the saved data.',
  removeWarning: 'This may be the only copy, evidence files included.',
  removeServer: 'The data may have come from an organization stored on a server. Nothing on a server is changed.',
} as const;

export const ACTION_TEXT: Record<LeftoverAction, { button: string; title: string; confirm: string; busy: string }> = {
  takeOver: { button: 'Take over', title: 'Take over this organization?', confirm: 'Take over', busy: 'Taking over…' },
  reattach: { button: 'Re-attach', title: 'Re-attach this data?', confirm: 'Re-attach', busy: 'Re-attaching…' },
  remove: { button: 'Remove from this browser', title: 'Remove this data from this browser?', confirm: 'Remove from this browser', busy: 'Removing…' },
};

const KEPT_FOR: Record<ParkedOrganization['parkedFor'], string> = {
  this_account: 'Kept for this account',
  other_account: 'Kept for another account',
  nobody: 'Not kept for any account',
};

const count = (n: number, one: string, many: string): string => (n === 0 ? `no ${many}` : `${n} ${n === 1 ? one : many}`);

export const isParked = (row: ParkedOrganization | LeftoverOrganization): row is ParkedOrganization => 'parkedFor' in row;

/** Never echoes a value that is not a date: it would be raw browser storage. */
export function lastSavedText(lastSaved: string | null): string {
  return `Last saved: ${lastSaved && !Number.isNaN(Date.parse(lastSaved)) ? formatUtcDateTime(lastSaved) : 'not known'}`;
}

/** "3 answered controls and 1 evidence file"; answered controls are known for leftovers only. */
export function contentsText(row: ParkedOrganization | LeftoverOrganization): string {
  const files = count(row.evidenceFiles, 'evidence file', 'evidence files');
  return isParked(row) ? files : `${count(row.answeredControls, 'answered control', 'answered controls')} and ${files}`;
}

export function rowMetaText(row: ParkedOrganization | LeftoverOrganization): string {
  return [...(isParked(row) ? [KEPT_FOR[row.parkedFor]] : []), lastSavedText(row.lastSaved), contentsText(row)].join(' · ');
}

export const actionLabel = (action: LeftoverAction, tag: string): string =>
  action === 'remove' ? `Remove organization ${tag} from this browser` : `${ACTION_TEXT[action].button} organization ${tag}`;

/** What happens to the account the data was kept for. */
export function takeOverAccountText(parkedFor: ParkedOrganization['parkedFor']): string {
  if (parkedFor === 'other_account') return 'It was kept for another account. That account will no longer get it back when it signs in.';
  if (parkedFor === 'this_account') return 'It was kept for the account you are signed in with.';
  return 'It was not kept for any account.';
}

export const successText = (action: LeftoverAction, tag: string): string =>
  action === 'remove'
    ? `The data of organization ${tag} was removed from this browser.`
    : `Organization ${tag} was added to your list. You can now open it from the organization switcher.`;

export function failureText(action: LeftoverAction, result: AttachResult | false | 'error'): string {
  if (result === 'duplicate') {
    return `An organization with the same name or domain is already in this browser. Nothing was changed.${action === 'reattach' ? ' Enter a different name and try again.' : ''}`;
  }
  if (result === 'refused') return 'Your platform administrator rights could not be confirmed, or your session changed. Nothing was changed. Sign in again and retry.';
  if (result === false) return 'The data could not be removed completely. Try again.';
  return 'The action did not finish. Close this window, check the list, and try again.';
}

/** The removal is confirmed by typing the reference shown in the dialog. */
export const removalConfirmed = (typed: string, tag: string): boolean => typed.trim().toLowerCase() === tag.toLowerCase();
