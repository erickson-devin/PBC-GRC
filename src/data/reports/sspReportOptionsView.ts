// The wording and the row view of the SSP report options (#363), and the program-default line, button and error texts: fixed text and pure decisions only. Nothing is stored or logged.

import { SSP_REPORT_OPTION_LABELS, savedSspReportOptionsKey, sspReportLeftOutLabels, type SspReportOptions, type SspReportSectionKey } from './sspReportOptions';

import { isTailoredSspReport, type SspReportOptionKey as OptionKey } from '../ssp/sspReportOptionsShape';

export const SSP_REPORT_OPTIONS_COPY = {
  legend: 'Report options',
  intro: 'Tailor the System Security Plan for its reader. These options change Download Official Document, Print / Save PDF and Download Word (.docx); the JSON package and the POA&M, control matrix and SPRS files always hold everything.',
  introProgram: "Changing an option changes this export only. A Tenant Owner or Admin can save the options as the program's default, and the export window then opens on them for everyone in the program.",
  introBrowserOnly: 'Changing an option changes this export only, and nothing is saved: this organization is kept in this browser, so the export window always opens on the full plan.',
  presetLegend: 'Start from',
  presets: { full: 'Full plan', managementSummary: 'Management summary' },
  presetHints: {
    full: 'Every section and every detail.',
    managementSummary: 'Sections 1, 3 and 5 only: identification and governance (without the inventories), the executive summary and the attestation.',
  },
  custom: 'Custom',
  customHint: 'Your selection matches neither starting point.',
  includeLegend: 'Include',
  hints: {
    environment: 'Boundary, asset scoping, FIPS modules, cloud providers, maintenance, user devices and diagrams.',
    executiveSummary: 'Compliance posture and counts.',
    controlStatements: 'The implementation statement of every control.',
    objectiveDetail: 'The [a], [b] objective paragraphs and the Shared / Inherited lines. Off: each control keeps its control-level statement and says the detail was left out.',
    inventories: '1.3 System Details (tools and users), 1.3.2 Governance documents and 2.1.3 User Devices. 1.4 Information Types always prints.',
    diagrams: '2.1.4 Network and 2.1.5 Data Flow diagrams.',
  },
  dependsOnControlStatements: 'Left out with section 4. Your choice comes back when section 4 is included.',
  dependsOnEnvironment: 'Left out with section 2. Your choice comes back when section 2 is included.',
  alwaysIncluded: 'Always included:',
  leftOutHeading: 'Left out of this edition:',
  nothingLeftOut: 'Nothing is left out: this is the full System Security Plan.',
  placeholderNote: 'Each part left out prints as a numbered placeholder that says it was left out on purpose, so the section numbers do not change.',
  fullStatus: 'Full plan: nothing is left out.',
  reset: 'Reset to full plan',
  saveBlocked: 'Only the full plan can be saved as a version.',
  defaultHeading: "This program's default",
  defaultLines: {
    matchesSaved: "These match this program's saved default. The export window opens on it for everyone in the program.",
    fullDefault: "This program's default is the full plan.",
    changedFromSaved: "Changed from this program's saved default (not saved).",
    changedFromFull: "Changed from this program's default, the full plan (not saved).",
  },
  saveDefault: "Save as this program's default",
  saveFullDefault: "Make the full plan this program's default",
  savingDefault: 'Saving the default…',
  useSaved: 'Use the saved default',
  savedTailored: 'Saved. The export window now opens on these options for everyone in this program.',
  savedFull: 'Saved. The export window now opens on the full plan for everyone in this program.',
  lockedRole: "Only a Tenant Owner or Admin can change this program's default. These options still change this export.",
  lockedArchived: 'This program is archived, so its default cannot be changed. These options still change this export.',
  noticeSavedDefault: "This is this program's saved default.",
  errorInvalid: 'The server did not accept these options, so the default was not changed. Reload the page and try again.',
  errorArchived: 'This program is archived, so its default was not changed. Restore the program to change it.',
  errorForbidden: "Only a Tenant Owner or Admin can change this program's default, so it was not changed.",
  errorOther: 'The default was not saved. Try again; these options still change this export.',
} as const;

const ROWS: readonly { key: OptionKey; parent: SspReportSectionKey | null }[] = [
  { key: 'environment', parent: null },
  { key: 'diagrams', parent: 'environment' },
  { key: 'executiveSummary', parent: null },
  { key: 'controlStatements', parent: null },
  { key: 'objectiveDetail', parent: 'controlStatements' },
  { key: 'inventories', parent: null },
];
const isSection = (k: OptionKey): k is SspReportSectionKey => k === 'environment' || k === 'executiveSummary' || k === 'controlStatements';
const valueOf = (o: SspReportOptions, k: OptionKey): boolean => (isSection(k) ? o.sections[k] : o[k]);

interface SspReportOptionRow { key: OptionKey; label: string; hint: string; checked: boolean; disabled: boolean; note: string | null; indent: boolean }

/** One row per option, dependents under their section. A dependent of a section that is off shows unchecked and disabled (that is what prints) while its own value is kept. */
export function sspReportOptionRows(o: SspReportOptions): SspReportOptionRow[] {
  return ROWS.map(({ key, parent }) => {
    const parentOff = parent !== null && !o.sections[parent];
    return {
      key, label: SSP_REPORT_OPTION_LABELS[key], hint: SSP_REPORT_OPTIONS_COPY.hints[key],
      checked: valueOf(o, key) && !parentOff, disabled: parentOff,
      note: parentOff ? (parent === 'controlStatements' ? SSP_REPORT_OPTIONS_COPY.dependsOnControlStatements : SSP_REPORT_OPTIONS_COPY.dependsOnEnvironment) : null,
      indent: parent !== null,
    };
  });
}

/** A new options object with one option set; the input is never changed. */
export function withSspReportOption(o: SspReportOptions, key: OptionKey, value: boolean): SspReportOptions {
  return isSection(key) ? { ...o, sections: { ...o.sections, [key]: value } } : { ...o, [key]: value };
}

/** The short status (for the live region and the notice title) and the notice body; notice is null for the full plan. */
export function sspReportEditionText(o: SspReportOptions): { status: string; notice: string | null } {
  const left = sspReportLeftOutLabels(o);
  if (left.length === 0) return { status: SSP_REPORT_OPTIONS_COPY.fullStatus, notice: null };
  return {
    status: `Tailored edition: ${left.length === 1 ? '1 part' : `${left.length} parts`} left out.`,
    notice: `Left out: ${left.join('; ')}. ${SSP_REPORT_OPTIONS_COPY.placeholderNote}`,
  };
}

/** A server-backed program's default, as the export window passes it to the options card. */
export interface SspReportProgramDefault {
  /** The program's saved default; null is the full plan (the full plan is never stored). */
  saved: SspReportOptions | null;
  /** Why this user cannot change the default (archived program, role), or null when they can. */
  lockedReason: string | null;
  saving: boolean;
  error: string | null;
  savedJustNow: boolean;
}
type SspReportDefaultState = 'matchesSaved' | 'fullDefault' | 'changedFromSaved' | 'changedFromFull';

/** The default line, the save button and the way back, for the options on screen. Equal keys mean the same options. */
export function sspReportDefaultView(options: SspReportOptions, d: SspReportProgramDefault): {
  state: SspReportDefaultState; line: string; changed: boolean; canClickSave: boolean; saveText: string; showUseSaved: boolean; success: string;
} {
  const savedTailored = isTailoredSspReport(d.saved);
  const changed = savedSspReportOptionsKey(options) !== savedSspReportOptionsKey(d.saved);
  const state: SspReportDefaultState = changed ? (savedTailored ? 'changedFromSaved' : 'changedFromFull') : (savedTailored ? 'matchesSaved' : 'fullDefault');
  const tailoredNow = isTailoredSspReport(options);
  return {
    state, changed, line: SSP_REPORT_OPTIONS_COPY.defaultLines[state],
    canClickSave: d.lockedReason === null && !d.saving && changed,
    saveText: d.saving ? SSP_REPORT_OPTIONS_COPY.savingDefault : tailoredNow ? SSP_REPORT_OPTIONS_COPY.saveDefault : SSP_REPORT_OPTIONS_COPY.saveFullDefault,
    showUseSaved: changed && savedTailored,
    success: tailoredNow ? SSP_REPORT_OPTIONS_COPY.savedTailored : SSP_REPORT_OPTIONS_COPY.savedFull,
  };
}

/** An archived program first (its owner cannot change it either), then the role. */
export function sspReportDefaultLockedReason(i: { archived: boolean; canManagePrograms: boolean }): string | null {
  if (i.archived) return SSP_REPORT_OPTIONS_COPY.lockedArchived;
  if (!i.canManagePrograms) return SSP_REPORT_OPTIONS_COPY.lockedRole;
  return null;
}

/** The text for a failed default save. It never echoes what the server said. */
export function sspReportDefaultErrorMessage(err: unknown): string {
  const e = (err && typeof err === 'object' ? err : {}) as { status?: unknown; reason?: unknown };
  if (e.reason === 'program_archived') return SSP_REPORT_OPTIONS_COPY.errorArchived;
  if (e.reason === 'invalid_ssp_report_options' || e.status === 400) return SSP_REPORT_OPTIONS_COPY.errorInvalid;
  if (e.status === 403) return SSP_REPORT_OPTIONS_COPY.errorForbidden;
  return SSP_REPORT_OPTIONS_COPY.errorOther;
}
