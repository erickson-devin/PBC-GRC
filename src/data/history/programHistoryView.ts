// The program's server-side change history on screen (#373). Pure: texts, labels and row views for ProgramHistoryPanel.
// The server sends ids, counts, flags, dates and fixed tokens only (src/types/programHistory.ts); every sentence here is built from those and never from free text.
import { PROGRAM_HISTORY_AREAS, PROGRAM_HISTORY_AREA_SCOPE, type ProgramHistoryArea, type ProgramHistoryFact, type ProgramHistoryRow } from '../../types/programHistory';
import type { ControlPoamEvent } from '../../types/controlPoam';
import type { VmPoamItemEvent, VmPoamStatus } from '../../types/vm';
import type { VendorDocumentKind } from '../../types/inventory';
import { DOCUMENT_EXPORT_FORMATS, type DocumentExportKind } from '../../types/documentExport';
import { formatUtcDateTime } from '../../utils/utcDates';
import { cmmcDisplayId } from '../cmmcGuide/displayId';
import { controlPoamEventView } from '../reports/controlPoamForm';
import { VM_POAM_STATUS_LABEL, vmPoamEventView } from '../reports/vmPoamItemForm';
import { DOC_KIND_LABELS } from '../inventory/vendorRegisterView';

export type ProgramHistoryStatus = 'unsupported' | 'loading' | 'ready' | 'error' | 'no_program';

export const PROGRAM_HISTORY_COPY = {
  viewGroup: 'Audit view',
  ledgerView: 'Browser ledger',
  historyView: 'Program history',
  heading: 'Program change history',
  serverPill: 'Kept on the server',
  notChainedPill: 'Not hash-chained',
  archivedPill: 'Archived program',
  notLedger: 'These records are not part of the hash-chained browser ledger: Verify Chain does not check them, and the JSON audit package does not include them.',
  archivedNote: 'This program is archived. Its recorded history stays readable.',
  refresh: 'Refresh',
  areaLabel: 'Area',
  allAreas: 'All areas',
  orgWide: 'Organization-wide',
  orgWideHelp: 'Register changes (tools, vendors, documents and teams) belong to the whole organization, so they appear in the history of every program.',
  loading: 'Loading the program history…',
  loadOlder: 'Load older changes',
  loadingOlder: 'Loading…',
  olderError: 'Older changes could not be loaded. Try again.',
  oldest: 'That is the oldest recorded change.',
  retry: 'Try again',
  errorFailed: 'The program history could not be loaded. Try again.',
  errorOffline: 'The server could not be reached. Check the connection and try again.',
  errorSession: 'Your session has ended. Sign in again to see the program history.',
  errorNotFound: 'This program could not be found. It may have been deleted: choose another program from the program menu in the header.',
  noProgram: 'No program is open, so there is no program history to show. Open or create a program from the program menu in the header.',
  browserOnly: 'Program history is kept on the server, so it needs a server-backed organization. This organization is stored only in this browser.',
  emptyHelp: 'Saved changes to boundary tools, the data inventory, program documents, evidence hash mismatches and file checks, document exports, assignments, the device lifecycle, POA&M entries and the registers appear here.',
  cols: ['When (UTC)', 'Who', 'Area', 'What', 'Subject'],
  noSubjectProgram: 'Whole program',
  noSubjectOrg: 'Whole organization',
} as const;

export const PROGRAM_HISTORY_AREA_LABEL: Readonly<Record<ProgramHistoryArea, string>> = {
  program_inventory: 'Program inventory', device_lifecycle: 'Device lifecycle', control_poam: 'Control POA&M', vm_poam: 'Vulnerability POA&M', register: 'Registers',
};
const AREA_NOUN: Readonly<Record<ProgramHistoryArea, string>> = {
  program_inventory: 'program inventory', device_lifecycle: 'device lifecycle', control_poam: 'control POA&M', vm_poam: 'vulnerability POA&M', register: 'register',
};
/** Display order of the filter (not the tie-break order of PROGRAM_HISTORY_AREAS). */
export const PROGRAM_HISTORY_AREA_ORDER: readonly ProgramHistoryArea[] = ['program_inventory', 'device_lifecycle', 'control_poam', 'vm_poam', 'register'];

export function programHistoryAreaOptions(): { value: '' | ProgramHistoryArea; label: string }[] {
  return [
    { value: '', label: PROGRAM_HISTORY_COPY.allAreas },
    ...PROGRAM_HISTORY_AREA_ORDER.map((a) => ({ value: a, label: a === 'register' ? 'Registers (organization-wide)' : PROGRAM_HISTORY_AREA_LABEL[a] })),
  ];
}

/** A select value back to an area; '' and anything unknown mean "all areas". */
export function programHistoryAreaFromValue(value: string): ProgramHistoryArea | null {
  return (PROGRAM_HISTORY_AREAS as readonly string[]).includes(value) ? (value as ProgramHistoryArea) : null;
}

export const programHistoryIntro = (programName: string | null): string =>
  programName ? `Changes the server recorded for ${programName}, newest first. Read-only.` : 'Changes the server recorded for the open program, newest first. Read-only.';

export const programHistoryCaption = (programName: string | null, area: ProgramHistoryArea | null): string =>
  `Program change history${programName ? ` for ${programName}` : ''}${area ? `, ${PROGRAM_HISTORY_AREA_LABEL[area]} only` : ''}, newest first`;

export function programHistoryEmptyText(area: ProgramHistoryArea | null): string {
  if (area === null) return 'No changes have been recorded for this program yet.';
  if (area === 'register') return 'No register changes have been recorded for this organization yet.';
  return `No ${AREA_NOUN[area]} changes have been recorded for this program yet.`;
}

export function programHistoryLoadedOlderText(added: number, hasOlder: boolean): string {
  if (added === 0) return 'No older changes were found.';
  return `Loaded ${added} older change${added === 1 ? '' : 's'}.${hasOlder ? '' : ' That is the oldest recorded change.'}`;
}

export function programHistoryShownText(count: number, hasOlder: boolean, area: ProgramHistoryArea | null): string {
  if (count === 0) return programHistoryEmptyText(area);
  return `Showing ${count} change${count === 1 ? '' : 's'} ${area ? `in ${PROGRAM_HISTORY_AREA_LABEL[area]}` : 'in all areas'}${hasOlder ? ', with older changes to load' : ''}.`;
}

/** Fixed text by status: the server's own message is never shown. */
export function programHistoryErrorText(err: unknown): string {
  const status = ((err ?? {}) as { status?: unknown }).status;
  if (status === 0) return PROGRAM_HISTORY_COPY.errorOffline;
  if (status === 401) return PROGRAM_HISTORY_COPY.errorSession;
  if (status === 404) return PROGRAM_HISTORY_COPY.errorNotFound;
  return PROGRAM_HISTORY_COPY.errorFailed;
}

/** Adds an older page to the list, leaving out ids already shown (a row written between two requests cannot repeat). */
export function appendHistoryPage(rows: readonly ProgramHistoryRow[], page: { events: readonly ProgramHistoryRow[] }): ProgramHistoryRow[] {
  const seen = new Set(rows.map((r) => r.id));
  return [...rows, ...page.events.filter((e) => !seen.has(e.id))];
}

// ------------------------------------------------------------------------------------------------ subject names (D8)

type SubjectNameKind = 'tool' | 'vendor' | 'document' | 'team';
interface SubjectNameList { status: 'unsupported' | 'loading' | 'ready' | 'error'; items: ReadonlyArray<{ id: string; name?: string; title?: string }> }
type HistorySubjectNames = Readonly<Record<SubjectNameKind, { ready: boolean; byId: ReadonlyMap<string, string> }>>;

export const NO_SUBJECT_NAMES: HistorySubjectNames = {
  tool: { ready: false, byId: new Map() }, vendor: { ready: false, byId: new Map() }, document: { ready: false, byId: new Map() }, team: { ready: false, byId: new Map() },
};

/** The names the register lists already hold, by id. Blank names are left out. */
export function historySubjectNames(lists: Readonly<Record<SubjectNameKind, SubjectNameList>>): HistorySubjectNames {
  const one = (list: SubjectNameList) => {
    const byId = new Map<string, string>();
    for (const item of list.items) {
      const name = (item.name ?? item.title ?? '').trim();
      if (name) byId.set(item.id, name);
    }
    return { ready: list.status === 'ready', byId };
  };
  return { tool: one(lists.tool), vendor: one(lists.vendor), document: one(lists.document), team: one(lists.team) };
}

// ------------------------------------------------------------------------------------------------ rows

export interface ProgramHistoryRowView {
  key: string;
  whenIso: string;
  when: string;
  who: string;
  areaLabel: string;
  /** 'Organization-wide' for register rows, else null. */
  scopeNote: string | null;
  what: string;
  unknownKind: boolean;
  subject: string;
  subjectMono: boolean;
}

type Facts = Readonly<Record<string, ProgramHistoryFact | undefined>>;

const num = (f: Facts, k: string): number | null => (typeof f[k] === 'number' ? (f[k] as number) : null);
const str = (f: Facts, k: string): string | null => (typeof f[k] === 'string' ? (f[k] as string) : null);
const flag = (f: Facts, k: string): boolean => f[k] === true;
const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);
const words = (token: string): string => token.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase();
const addedRemoved = (f: Facts): string => `${num(f, 'addedCount') ?? 0} added, ${num(f, 'removedCount') ?? 0} removed`;

const DOC_STATUS_LABEL: Readonly<Record<string, string>> = { DRAFT: 'Draft', APPROVED: 'Approved', RETIRED: 'Retired' };
const FILE_CHECK_WHAT: Readonly<Record<string, string>> = {
  match: 'Evidence file check: the file matches its recorded SHA-256.',
  mismatch: 'Evidence file check: the file does not match its recorded SHA-256.',
  missing: 'Evidence file check: the file was not found on the server.',
  no_hash: 'Evidence file check: no SHA-256 is recorded, so nothing was compared.',
};
const DUTY_LABEL: Readonly<Record<string, string>> = { OWNER: 'Owner', REVIEWER: 'Reviewer' };
const REGISTER_NOUN: Readonly<Record<string, string>> = { tool: 'Tool', vendor: 'Vendor', document: 'Document', team: 'Team' };

function lifecycleWhat(kind: string, f: Facts): string | null {
  const count = num(f, 'newCount');
  const draftTail = count === null ? '' : ` (${count} ${plural(count, 'device', 'devices')})`;
  if (kind === 'unmanaged_set') {
    const before = num(f, 'oldCount');
    const text = count === null ? 'Unmanaged devices recorded' : before !== null && before > 0 && before !== count ? `Unmanaged devices recorded: ${before} to ${count}` : `Unmanaged devices recorded: ${count}`;
    return flag(f, 'noteRecorded') ? `${text}. Note recorded.` : text;
  }
  if (kind === 'unmanaged_cleared') {
    const before = num(f, 'oldCount');
    return before === null ? 'Unmanaged device count removed' : `Unmanaged device count removed (was ${before})`;
  }
  if (kind === 'draft_staged') return `End-of-life POA&M draft staged${draftTail}`;
  if (kind === 'draft_accepted') return `End-of-life POA&M draft accepted${draftTail}`;
  if (kind === 'draft_dismissed') return `End-of-life POA&M draft dismissed${draftTail}`;
  return null;
}

function dataInventoryWhat(f: Facts): string {
  const categories = num(f, 'categoryCount');
  const parts: string[] = [];
  if (flag(f, 'handlesFciChanged')) parts.push('FCI answer changed');
  if (flag(f, 'handlesItarChanged')) parts.push('ITAR answer changed');
  if (flag(f, 'handlesEarChanged')) parts.push('EAR answer changed');
  const added = num(f, 'categoriesAddedCount') ?? 0;
  const removed = num(f, 'categoriesRemovedCount') ?? 0;
  if (added > 0 || removed > 0) parts.push(`+${added} / -${removed} categories`);
  // the recorded flag is also set by an added or removed category, so it only says "tool roles" when no category changed
  if (flag(f, 'toolRowsChanged') && added === 0 && removed === 0) parts.push('tool roles changed');
  const head = categories === null ? 'Data inventory saved' : `Data inventory saved: ${categories} CUI ${plural(categories, 'category', 'categories')}`;
  return parts.length > 0 ? `${head}. ${parts.join(', ')}.` : head;
}

function assignmentWhat(f: Facts): string {
  const duty = DUTY_LABEL[(str(f, 'duty') ?? '').toUpperCase()] ?? 'Responsibility';
  const target = [str(f, 'targetKind'), str(f, 'targetId')].filter((x): x is string => x !== null).map((x, i) => (i === 0 ? words(x) : x)).join(' ');
  const toKind = (str(f, 'toKind') ?? '').toLowerCase();
  const to = toKind === 'user' || toKind === 'team' ? `assigned to a ${toKind}` : 'unassigned';
  return `${duty}${target ? ` of ${target}` : ''}: ${to}${flag(f, 'dueChanged') ? ', due date changed' : ''}`;
}

export const DOCUMENT_EXPORT_LABEL: Readonly<Record<DocumentExportKind, string>> = {
  NIST_SP_800_18_SSP: 'NIST SP 800-18 / 171 SSP', POAM: 'Plan of Action & Milestones', SOC_2_SYSTEM_DESCRIPTION: 'SOC 2 Type II System Description',
  HIPAA_SECURITY_ASSESSMENT: 'HIPAA Security Assessment', HARDWARE_INVENTORY: 'Hardware Inventory', SOFTWARE_INVENTORY: 'Software Inventory',
  CONTROL_MATRIX_CSV: 'Control matrix', SPRS_SUMMARY: 'SPRS summary', COMPLIANCE_PACKAGE: 'Compliance package', ASSESSMENT_BACKUP: 'Assessment backup', AUDIT_LEDGER: 'Audit ledger',
  OFFBOARDING_PACKAGE: 'Offboarding package', OFFBOARDING_BUNDLE: 'Offboarding bundle (all programs)', TOOL_REGISTER: 'Tool register', VENDOR_REGISTER: 'Vendor register',
  DOCUMENT_REGISTER: 'Document register', EXPECTED_DOCUMENTS: 'Expected documents', FAMILY_POLICY: 'Family policy', GENERATED_DRAFT: 'Generated draft',
  STIG_CHECKLIST: 'STIG checklist', STIG_SCRIPT: 'STIG script',
};

function documentExportWhat(f: Facts): string {
  const kind = str(f, 'docKind');
  const format = str(f, 'format');
  const known = kind !== null && Object.prototype.hasOwnProperty.call(DOCUMENT_EXPORT_LABEL, kind) && (DOCUMENT_EXPORT_FORMATS as readonly (string | null)[]).includes(format);
  return known ? `Document exported: ${DOCUMENT_EXPORT_LABEL[kind as DocumentExportKind]} (${format})` : 'Document exported';
}

function programInventoryWhat(kind: string, f: Facts): string | null {
  switch (kind) {
    case 'tools_changed': {
      const forced = flag(f, 'forced') ? ` (${num(f, 'linksRemoved') ?? 0} control links and ${num(f, 'cuiLinksRemoved') ?? 0} data inventory links removed)` : '';
      return `Boundary tools: ${addedRemoved(f)}${forced}`;
    }
    case 'controls_changed': return `Control links of a tool: ${addedRemoved(f)}, ${num(f, 'evidenceSourceChangedCount') ?? 0} evidence flags changed`;
    case 'data_inventory_changed': return dataInventoryWhat(f);
    case 'vendor_document_linked': {
      const docKind = str(f, 'docKind');
      const label = docKind === null ? null : DOC_KIND_LABELS[docKind as VendorDocumentKind];
      return label ? `Vendor document linked (${label})` : 'Vendor document linked';
    }
    case 'vendor_document_unlinked': return 'Vendor document unlinked';
    case 'document_membership_changed': return `Program documents: ${addedRemoved(f)}`;
    case 'document_controls_changed': {
      const linked = num(f, 'controlCount');
      return `Document control links: ${addedRemoved(f)}${linked === null ? '' : ` (${linked} linked)`}`;
    }
    case 'document_attachment_linked': return flag(f, 'primary') ? 'Attachment linked to a document as the primary file' : 'Attachment linked to a document';
    case 'document_primary_changed': return f.primary === false ? 'Primary attachment cleared' : 'Primary attachment set';
    case 'document_attachment_unlinked': return flag(f, 'wasPrimary') ? 'Attachment unlinked from a document (it was the primary file)' : 'Attachment unlinked from a document';
    case 'document_expectation_changed': return `Expected document links: ${addedRemoved(f)}`;
    case 'assignment_changed': return assignmentWhat(f);
    case 'sprs_goal_changed': return `SPRS goal: ${num(f, 'oldGoal') ?? 'None'} to ${num(f, 'newGoal') ?? 'None'}`;
    case 'ssp_report_options_changed': return 'SSP report options changed';
    case 'evidence_hash_mismatch': return "Evidence upload: the server's SHA-256 differed from the browser's. The server's value is recorded.";
    case 'evidence_file_checked': return FILE_CHECK_WHAT[str(f, 'result') ?? ''] ?? 'Evidence file check: the result was not recorded.';
    case 'document_exported': return documentExportWhat(f);
    default: return null;
  }
}

function controlPoamWhat(row: ProgramHistoryRow, f: Facts): string | null {
  if (row.kind !== 'entry_changed') return null;
  const event: ControlPoamEvent = {
    id: row.id, controlId: row.subjectId ?? '', actor: row.actor, controlStatus: str(f, 'controlStatus'),
    oldScheduledCompletion: str(f, 'oldScheduledCompletion'), newScheduledCompletion: str(f, 'newScheduledCompletion'),
    ownerChanged: flag(f, 'ownerChanged'), resourcesChanged: flag(f, 'resourcesChanged'), planChanged: flag(f, 'planChanged'),
    milestonesChanged: flag(f, 'milestonesChanged'), milestoneCount: num(f, 'milestoneCount'), milestonesCompleted: num(f, 'milestonesCompleted'), createdAt: row.at,
  };
  return controlPoamEventView(event).what;
}

const poamStatus = (f: Facts, k: string): VmPoamStatus | null => {
  const v = str(f, k);
  return v !== null && Object.prototype.hasOwnProperty.call(VM_POAM_STATUS_LABEL, v) ? (v as VmPoamStatus) : null;
};

function vmPoamView(row: ProgramHistoryRow, f: Facts): { what: string; who: string } | null {
  if (row.kind !== 'item_changed') return null;
  // An unrecognised status is left out of the sentence rather than shown as a guess
  const next = poamStatus(f, 'newStatus') ?? poamStatus(f, 'oldStatus') ?? 'OPEN';
  const event: VmPoamItemEvent = {
    id: row.id, itemId: row.subjectId ?? '', source: str(f, 'source') === 'system' ? 'system' : 'human', actor: row.actor,
    oldStatus: poamStatus(f, 'newStatus') === null ? next : poamStatus(f, 'oldStatus'), newStatus: next,
    oldScheduledCompletion: str(f, 'oldScheduledCompletion'), newScheduledCompletion: str(f, 'newScheduledCompletion'),
    ownerChanged: flag(f, 'ownerChanged'), mitigationChanged: flag(f, 'mitigationChanged'),
    milestonesChanged: flag(f, 'milestonesChanged'), milestoneCount: num(f, 'milestoneCount'), milestonesCompleted: num(f, 'milestonesCompleted'), runId: null, createdAt: row.at,
  };
  const view = vmPoamEventView(event);
  return { what: view.what, who: view.who };
}

function registerWhat(row: ProgramHistoryRow, f: Facts): string | null {
  const noun = REGISTER_NOUN[row.subjectType ?? ''] ?? 'Register item';
  switch (row.kind) {
    case 'created': return `${noun} added`;
    case 'deleted': return `${noun} removed`;
    case 'updated': {
      const fields = (str(f, 'changedFields') ?? '').split(',').filter((x) => x !== '').map(words);
      return fields.length > 0 ? `${noun} changed: ${fields.join(', ')}` : `${noun} changed`;
    }
    case 'approved': return 'Document approved';
    case 'status_changed': {
      const label = DOC_STATUS_LABEL[(str(f, 'status') ?? '').toUpperCase()];
      return `${label ? `Document status set to ${label}` : 'Document status changed'}${flag(f, 'withdrawnApproval') ? ' (approval withdrawn)' : ''}`;
    }
    case 'order_changed': {
      const count = num(f, 'count');
      return count === null ? 'Recovery order of tools changed' : `Recovery order of tools changed (${count} ${plural(count, 'tool', 'tools')})`;
    }
    case 'members_changed': return `Team members: ${addedRemoved(f)}`;
    default: return null;
  }
}

function subjectText(row: ProgramHistoryRow, frameworkId: string, names: HistorySubjectNames): { text: string; mono: boolean } {
  const type = row.subjectType;
  const id = row.subjectId;
  if (type === null || type === undefined) return { text: row.area === 'register' ? PROGRAM_HISTORY_COPY.noSubjectOrg : PROGRAM_HISTORY_COPY.noSubjectProgram, mono: false };
  if (type === 'control' && id) return { text: cmmcDisplayId(id, frameworkId), mono: true };
  if (type === 'tool' || type === 'vendor' || type === 'document' || type === 'team') {
    const list = names[type];
    const name = id ? list.byId.get(id) : undefined;
    if (name) return { text: name, mono: false };
    return { text: id && list.ready ? `A removed ${type}` : `A ${type}`, mono: false };
  }
  if (type === 'expected_document') return { text: 'An expected document', mono: false };
  if (type === 'poam_item') return { text: 'A vulnerability POA&M item', mono: false };
  if (type === 'lifecycle_row') return { text: id ? `Operating system ${id}` : 'An operating system', mono: false };
  return { text: row.area === 'register' ? PROGRAM_HISTORY_COPY.noSubjectOrg : PROGRAM_HISTORY_COPY.noSubjectProgram, mono: false };
}

/** One timeline row as text. An unknown area or kind reads as a generic "change recorded" line and never throws; a missing fact reads as absent. */
export function programHistoryRowView(row: ProgramHistoryRow, frameworkId: string, names: HistorySubjectNames = NO_SUBJECT_NAMES): ProgramHistoryRowView {
  const facts: Facts = row.facts && typeof row.facts === 'object' ? row.facts : {};
  const kind = typeof row.kind === 'string' ? row.kind : 'unknown';
  let what: string | null = null;
  let who = row.actor;
  switch (row.area) {
    case 'device_lifecycle': what = lifecycleWhat(kind, facts); break;
    case 'program_inventory': what = programInventoryWhat(kind, facts); break;
    case 'control_poam': what = controlPoamWhat(row, facts); break;
    case 'register': what = registerWhat(row, facts); break;
    case 'vm_poam': {
      const v = vmPoamView(row, facts);
      if (v) { what = v.what; who = v.who; }
      break;
    }
    default: break;
  }
  const areaLabel = PROGRAM_HISTORY_AREA_LABEL[row.area] ?? 'Other';
  const subject = subjectText(row, frameworkId, names);
  return {
    key: row.id,
    whenIso: row.at,
    when: formatUtcDateTime(row.at),
    who,
    areaLabel,
    scopeNote: PROGRAM_HISTORY_AREA_SCOPE[row.area] === 'tenant' ? PROGRAM_HISTORY_COPY.orgWide : null,
    what: what ?? `${areaLabel}: change recorded (${kind.replace(/_/g, ' ')})`,
    unknownKind: what === null,
    subject: subject.text,
    subjectMono: subject.mono,
  };
}
