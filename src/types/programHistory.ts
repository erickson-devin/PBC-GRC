// The open program's server-side change history as one timeline (#373). The server reduces every stored event to this shape:
// ids, counts, flags, dates and fixed tokens only. Digests, lengths and free text are never sent.

/** In ascending text order: this is also the tie-break order of the timeline's cursor. */
export const PROGRAM_HISTORY_AREAS = ['control_poam', 'device_lifecycle', 'program_inventory', 'register', 'vm_poam'] as const;
export type ProgramHistoryArea = (typeof PROGRAM_HISTORY_AREAS)[number];

/** Whether an area's events belong to one program or to the whole organization (the registers). */
export const PROGRAM_HISTORY_AREA_SCOPE: Readonly<Record<ProgramHistoryArea, 'program' | 'tenant'>> = {
  control_poam: 'program',
  device_lifecycle: 'program',
  program_inventory: 'program',
  register: 'tenant',
  vm_poam: 'program',
};

export const PROGRAM_HISTORY_PAGE_DEFAULT = 50;
export const PROGRAM_HISTORY_PAGE_MAX = 100;

export type ProgramHistoryFact = string | number | boolean | null;

export interface ProgramHistoryRow {
  id: string;
  area: ProgramHistoryArea;
  at: string;     // ISO UTC, truncated to the millisecond
  kind: string;   // lower_snake action, or 'unknown'
  actor: string;  // as recorded
  subjectType: 'lifecycle_row' | 'tool' | 'vendor' | 'document' | 'expected_document' | 'team' | 'control' | 'poam_item' | null;
  subjectId: string | null;
  facts: Record<string, ProgramHistoryFact>;
}

export interface ProgramHistoryPage {
  events: ProgramHistoryRow[];
  nextBefore: string | null; // the cursor of the last row when older rows exist, else null
}
