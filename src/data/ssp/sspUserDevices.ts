import type { POAMEntry, ReportSection, ReportSubsection, ReportTable } from '../../types/report';
import type { UserDeviceRow, UserDeviceSummary } from '../../types/osLifecycle';
import { getFrameworkControls } from '../frameworks/frameworkRegistry';
import { cmmcDisplayId } from '../cmmcGuide/displayId';
import { eolDraftsPermitted, eolPoamControlIds, verdictLabel } from '../lifecycle/osLifecycle';
import { NOT_RECORDED } from '../reports/documentDefaults';

/**
 * SSP section 2.1.3 (User Devices and Operating System Support) and the POA&M block for accepted end-of-life drafts (#245). Pure: counts and
 * dates only, never an asset id, asset name or host name. With an unverified lifecycle table no end-of-life status and no date is printed.
 */

export const NO_USER_DEVICES = 'No user devices were found in the asset inventory for this program, so no operating system support is stated.';
export const LIFECYCLE_TABLE_UNVERIFIED = 'The operating system lifecycle table has not been verified. No end-of-life status is shown.';
export const OBSERVED_NOT_LOADED = 'Scanner data was not available when this document was generated, so the counts use the recorded operating system only.';

/** An end-of-life draft a person accepted. The UI passes these into the report metadata. */
export interface OsLifecyclePoamItem {
  id: string;
  label: string;
  weakness: string;
  controlIds: string[];
  endOfLife: string;
  deviceCount: number;
  acceptedBy: string;
  acceptedAt: string;
}

export const OS_LIFECYCLE_POAM_TITLE = 'Operating system end of life';

const isCmmc = (framework: string): boolean => framework === 'CMMC_L1' || framework === 'CMMC_L2';
/** The id a document prints for a stored control id (the guide id for CMMC; any other framework prints its own). */
const displayIds = (ids: readonly string[], framework: string): string[] => [...new Set(ids.map((id) => (isCmmc(framework) ? cmmcDisplayId(id, framework) : id)))];
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
const sum = (rows: readonly UserDeviceRow[], pick: (r: UserDeviceRow) => number): number => rows.reduce((t, r) => t + pick(r), 0);

export function userDevicesSubsection(s: UserDeviceSummary, framework: string): ReportSubsection {
  const title = '2.1.3 User Devices and Operating System Support';
  const lines: string[] = [
    `Stated as of ${s.asOf}. Operating system lifecycle table version ${s.tableVersion}, ${s.tableVerified ? 'verified' : 'not verified'}.`,
  ];
  if (!s.tableVerified) lines.push(LIFECYCLE_TABLE_UNVERIFIED);
  if (s.observedStatus === 'not_loaded') lines.push(OBSERVED_NOT_LOADED);

  let table: ReportTable | undefined;
  if (s.rows.length === 0) {
    lines.push(NO_USER_DEVICES);
  } else if (s.tableVerified) {
    const extended = s.rows.some((r) => r.extendedSupportEnd !== null);
    table = {
      headers: ['Operating System', 'Devices in Inventory', 'Unmanaged Devices', 'End of Life', ...(extended ? ['Extended Support Ends'] : []), 'Status'],
      rows: s.rows.map((r) => [
        r.label,
        r.inventoryCount,
        r.unmanagedCount,
        r.endOfLife ?? 'n/a',
        ...(extended ? [r.extendedSupportEnd ?? 'n/a'] : []),
        verdictLabel(r.verdict),
      ]),
    };
  } else {
    table = {
      headers: ['Operating System', 'Devices in Inventory', 'Unmanaged Devices'],
      rows: s.rows.map((r) => [r.label, r.inventoryCount, r.unmanagedCount]),
    };
  }

  if (s.rows.length > 0 || s.unrecognisedCount > 0 || s.nonUserDeviceCount > 0) {
    lines.push(`${plural(s.unrecognisedCount, 'asset has an operating system that was not recognised', 'assets have an operating system that was not recognised')}. ${plural(s.nonUserDeviceCount, 'asset is', 'assets are')} not user devices (servers).`);
  }

  const notes: string[] = [];
  const scannerOnly = sum(s.rows, (r) => r.scannerOnly);
  const differs = sum(s.rows, (r) => r.scannerDiffers);
  const refined = sum(s.rows, (r) => r.refinedByScanner);
  const unconfirmed = sum(s.rows, (r) => r.unconfirmedCount);
  if (scannerOnly > 0) notes.push(`${scannerOnly} counted from scanner data only`);
  if (differs > 0) notes.push(`${differs} where the scanner reports a different operating system`);
  if (refined > 0) notes.push(`${refined} with the release taken from the scanner`);
  if (unconfirmed > 0) notes.push(`${unconfirmed} unconfirmed ${unconfirmed === 1 ? 'discovery' : 'discoveries'}`);
  if (notes.length > 0) lines.push(`Scanner notes: ${notes.join('; ')}.`);

  if (s.tableVerified) {
    const available = new Set(getFrameworkControls(framework).map((c) => c.id));
    const mapped = displayIds(eolPoamControlIds(framework, available), framework);
    const permitted = eolDraftsPermitted(framework);
    for (const r of s.rows) {
      if (r.verdict !== 'past_eol') continue;
      const devices = r.inventoryCount + r.unmanagedCount;
      const head = `${r.label} is past end of life${r.endOfLife ? ` (vendor support ended on ${r.endOfLife})` : ''} on ${plural(devices, 'device', 'devices')}.`;
      if (!permitted) lines.push(`${head} POA&Ms are not permitted for this framework: upgrade or replace the operating system${mapped.length > 0 ? ` to meet ${mapped.join(' and ')}` : ''}.`);
      else lines.push(mapped.length > 0 ? `${head} A POA&M item belongs under ${mapped.join(' and ')}.` : head);
    }
  }

  return { title, content: lines.join('\n'), ...(table ? { table } : {}) };
}

/** The accepted drafts as POA&M entries, for the CSV and any list of entries. [] when there are none. */
export function osLifecyclePoamEntries(items: readonly OsLifecyclePoamItem[] | undefined, framework: string): POAMEntry[] {
  return (items ?? []).map((it, i) => ({
    weaknessId: `POAM-OS-${String(i + 1).padStart(3, '0')}`,
    controlId: it.controlIds[0] ?? '',
    controlDisplayId: displayIds(it.controlIds, framework).join(', '),
    controlTitle: OS_LIFECYCLE_POAM_TITLE,
    weaknessDescription: it.weakness,
    scheduledCompletionDate: NOT_RECORDED,
    requiredResources: NOT_RECORDED,
    responsibleRole: it.acceptedBy || NOT_RECORDED,
    remediationPlan: NOT_RECORDED,
    status: 'OPEN',
  }));
}

/** The POA&M document block for the accepted drafts; null when there are none, so the document is unchanged. */
export function osLifecyclePoamSection(items: readonly OsLifecyclePoamItem[] | undefined, framework: string): ReportSection | null {
  if (!items || items.length === 0) return null;
  return {
    id: 'poam-sec-2c-os-lifecycle',
    title: `2c. ${OS_LIFECYCLE_POAM_TITLE}`,
    summary: 'Each row is an operating system past its vendor end of life that a person accepted as a POA&M item. These rows are separate from the control entries in section 2.',
    table: {
      headers: ['Weakness ID', 'Control ID', 'Deficiency Description', 'Devices', 'End of Life', 'Accepted By', 'Accepted On'],
      rows: items.map((it, i) => [
        `POAM-OS-${String(i + 1).padStart(3, '0')}`,
        displayIds(it.controlIds, framework).join(', '),
        it.weakness,
        it.deviceCount,
        it.endOfLife,
        it.acceptedBy || NOT_RECORDED,
        it.acceptedAt,
      ]),
    },
  };
}
