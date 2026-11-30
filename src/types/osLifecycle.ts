/** Operating system lifecycle types (#245): the verified lifecycle table, the matcher's answers and the user-device summary. */

export interface OsLifecycleTable {
  meta: { version: string; verified: boolean; transcribedBy: string; verifiedBy: string; verifiedOn: string /* YYYY-MM-DD or '' */ };
  products: OsProduct[];
  rows: OsLifecycleRow[];
}

export interface OsProduct {
  /** /^[a-z0-9][a-z0-9._-]{0,63}$/, e.g. 'windows-11' */
  id: string;
  family: 'windows' | 'macos' | 'linux' | 'ios' | 'ipados' | 'android' | 'other';
  name: string;
  deviceClass: 'client' | 'server' | 'mobile';
  /** False: no row may carry an endOfLife. */
  vendorPublishesDates: boolean;
  /** Recorded profile keys (the asset form's OS profile) that name this product but not a release, e.g. 'win11'. */
  recordedProfiles?: string[];
}

export interface OsLifecycleRow {
  /** Stable key, also the database key (same pattern as the product id). */
  id: string;
  productId: string;
  /** '23H2', '22.04', '9' */
  release: string;
  /** Only where the date differs. */
  edition: string | null;
  datePolicy: 'DATE' | 'NO_VENDOR_DATE';
  /** Last supported day, YYYY-MM-DD; null if and only if NO_VENDOR_DATE. */
  endOfLife: string | null;
  /** Paid extended support; never makes a row "supported". */
  extendedSupportEnd: string | null;
  match: {
    /** Exact, case-insensitive after whitespace collapse. */
    observedNames: string[];
    /** e.g. '10.0.22631', '22.04' */
    versionPrefixes: string[];
    /** e.g. ['ubuntu2204']; empty when a profile key cannot identify the row. */
    recordedProfiles: string[];
  };
  source: { name: string; url: string; retrievedOn: string; sha256: string };
  verified: boolean;
}

export type OsMatch =
  | { kind: 'row'; rowId: string }
  | { kind: 'product'; productId: string; candidateRowIds: string[] }
  | { kind: 'unrecognised'; reason: 'blank' | 'custom' | 'no_match' | 'ambiguous' };

export type LifecycleVerdict = 'supported' | 'ends_today' | 'past_eol' | 'no_vendor_date' | 'unknown' | 'unverified';

/** One line of the user-device table: a lifecycle row, or a whole product when the release is not known. Counts and asset ids only, never names. */
export interface UserDeviceRow {
  /** The lifecycle row id; null when only the product is known. */
  lifecycleId: string | null;
  productId: string;
  label: string;
  release: string;
  edition: string | null;
  endOfLife: string | null;
  extendedSupportEnd: string | null;
  sourceName: string;
  verdict: LifecycleVerdict;
  inventoryCount: number;
  unmanagedCount: number;
  /** Assets of this row whose scanner reports a different OS than the recorded one. */
  scannerDiffers: number;
  /** Assets counted here from scanner data alone (nothing usable recorded). */
  scannerOnly: number;
  /** Assets whose recorded product was narrowed to this release by the scanner. */
  refinedByScanner: number;
  unconfirmedCount: number;
  assetIds: string[];
}

export interface UserDeviceSummary {
  asOf: string;
  tableVersion: string;
  tableVerified: boolean;
  rows: UserDeviceRow[];
  /** Assets whose OS neither the recorded value nor the scanner identifies. */
  unrecognisedCount: number;
  /** Assets whose resolved product is a server product. */
  nonUserDeviceCount: number;
  observedStatus: 'loaded' | 'not_loaded';
}

/** A POA&M draft the summary supports: one per lifecycle row. */
export interface EolDraftPlan {
  lifecycleId: string;
  endOfLife: string;
  deviceCount: number;
  controlIds: string[];
}

export const OS_LIFECYCLE_DRAFT_STATUSES = ['PROPOSED', 'ACCEPTED', 'DISMISSED'] as const;
export type OsLifecycleDraftStatus = (typeof OS_LIFECYCLE_DRAFT_STATUSES)[number];

export const DEVICE_LIFECYCLE_EVENT_ACTIONS = ['unmanaged_set', 'unmanaged_cleared', 'draft_staged', 'draft_accepted', 'draft_dismissed'] as const;
export type DeviceLifecycleEventAction = (typeof DEVICE_LIFECYCLE_EVENT_ACTIONS)[number];

/** A count of devices a person recorded for a lifecycle row that no inventory covers. The note may be CUI. */
export interface UnmanagedDeviceCount {
  lifecycleId: string;
  count: number;
  note: string;
  updatedBy: string;
  updatedAt: string;
}

/** A staged end-of-life POA&M draft. Nothing here is a POA&M item until a person accepts it. */
export interface OsLifecycleDraft {
  id: string;
  lifecycleId: string;
  tableVersion: string;
  endOfLife: string;
  deviceCount: number;
  controlIds: string[];
  status: OsLifecycleDraftStatus;
  stagedBy: string;
  stagedAt: string;
  resolvedBy: string | null;
  resolvedAt: string | null;
}

/** A draft as the API lists it: the label and weakness text are built for display. */
export interface OsLifecycleDraftView extends OsLifecycleDraft {
  label: string;
  weakness: string;
}

/** History entry: a digest and a length stand in for the note, never the note. */
export interface DeviceLifecycleEvent {
  id: string;
  action: DeviceLifecycleEventAction;
  lifecycleId: string;
  draftId: string | null;
  oldCount: number | null;
  newCount: number | null;
  noteSha256: string | null;
  noteLength: number | null;
  actor: string;
  createdAt: string;
}

export interface DeviceLifecycleResponse {
  asOf: string;
  table: { version: string; verified: boolean };
  summary: UserDeviceSummary;
  unmanaged: UnmanagedDeviceCount[];
  drafts: OsLifecycleDraftView[];
}
