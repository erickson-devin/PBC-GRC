import { MAX_CRM_CELL, MAX_CRM_ROWS, type CrmSkipReason, type CrmSkippedRow } from '../../types/responsibilityImport';
import type { CrmResolver } from './resolveIds';

/**
 * Reads a provider's responsibility matrix (CSV) into suggested objective labels (#334). Pure: the file is text and cells are never evaluated (a cell that starts
 * with = + - or @ simply fails to resolve; the screen shows text through React). Only the control, objective and responsibility columns are read: every other
 * column (descriptions, notes) is ignored here and is never returned, stored or logged. No reason or error quotes a cell: they are fixed codes.
 */

export type CrmLabel = 'SHARED' | 'INHERITED' | 'OWN';

/** What the file as a whole is refused for (the router answers 400 csv_invalid). */
export type CrmParseError = 'nul_byte' | 'no_header' | 'no_responsibility_column' | 'no_control_column' | 'too_many_rows';

/** One suggestion the file proposes: one per objective, the line of the (first) record that proposes it. */
export interface CrmRow {
  line: number;
  controlId: string;
  objectiveId: string;
  responsibility: 'SHARED' | 'INHERITED';
}

export interface CrmMatrix {
  rows: CrmRow[];
  skipped: CrmSkippedRow[];
  /** The data records read (blank records are not counted); the skipped and staged counts are against this. */
  rowCount: number;
  errors: CrmParseError[];
}

interface CsvRecord {
  fields: string[];
  line: number;
}

/**
 * RFC 4180: quoted fields, a doubled quote inside one, commas and line breaks inside quotes, CRLF or LF (a lone CR too). A leading BOM is dropped.
 * Each record carries the line it starts on. A field is whatever lies between the separators: nothing is trimmed here.
 */
function parseRecords(text: string): CsvRecord[] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const records: CsvRecord[] = [];
  let fields: string[] = [];
  let field = '';
  let quoted = false;
  let line = 1;
  let startLine = 1;
  let touched = false; // the current record has any character (an empty line is not a record of one empty field)
  const endField = (): void => {
    fields.push(field);
    field = '';
  };
  const endRecord = (): void => {
    if (touched || fields.length > 0) {
      endField();
      records.push({ fields, line: startLine });
    }
    fields = [];
    touched = false;
  };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        if (ch === '\n') line++;
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field === '') {
      if (!touched) startLine = line;
      quoted = true;
      touched = true;
    } else if (ch === ',') {
      if (!touched) startLine = line;
      touched = true;
      endField();
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      endRecord();
      line++;
      startLine = line;
    } else {
      if (!touched) startLine = line;
      touched = true;
      field += ch;
    }
  }
  endRecord();
  return records;
}

/** The records of a CSV text as rows of fields (RFC 4180). Text with a NUL byte gives no rows: a text file never holds one. */
export function parseCsv(text: string): string[][] {
  if ((text ?? '').includes('\u0000')) return [];
  return parseRecords(text ?? '').map((r) => r.fields);
}

/** The label a responsibility cell means (case-insensitive, trimmed), or null when it means none. */
export function normalizeResponsibility(raw: string): CrmLabel | null {
  switch ((raw ?? '').trim().toLowerCase()) {
    case 'inherited':
    case 'provider':
    case 'csp':
      return 'INHERITED';
    case 'shared':
    case 'hybrid':
      return 'SHARED';
    case 'own':
    case 'customer':
    case 'organization':
      return 'OWN';
    default:
      return null;
  }
}

const headerKey = (h: string): string => h.trim().toLowerCase().replace(/[\s-]+/g, '_');

const CONTROL_HEADERS = ['control_id', 'control', 'requirement', 'practice'];
const LETTER_HEADERS = ['objective', 'objective_letter'];
const OBJECTIVE_ID_HEADERS = ['objective_id'];
const RESPONSIBILITY_HEADERS = ['responsibility', 'responsibility_type'];

const columnOf = (header: string[], names: string[]): number => {
  for (let i = 0; i < header.length; i++) if (names.includes(headerKey(header[i]))) return i;
  return -1;
};

const cell = (fields: string[], at: number): string => (at >= 0 && at < fields.length ? fields[at].slice(0, MAX_CRM_CELL) : '');

/**
 * Reads the matrix: header columns are found by name, in any order (see the header lists above). A record becomes one suggestion per objective it
 * names. Skipped (fixed reasons): unknown_control, unknown_objective, unknown_responsibility, own_ignored (an import never sets Own), not_in_program,
 * duplicate_conflict (two records give one objective different labels: every record involved is skipped and the objective is not staged; the same
 * label twice stages it once). A record can be skipped for a conflict and still stage its other objectives, so the skipped lines are counted by line.
 */
export function parseResponsibilityMatrix(text: string, resolve: CrmResolver): CrmMatrix {
  const out: CrmMatrix = { rows: [], skipped: [], rowCount: 0, errors: [] };
  if ((text ?? '').includes('\u0000')) {
    out.errors.push('nul_byte');
    return out;
  }
  const records = parseRecords(text ?? '');
  const headerAt = records.findIndex((r) => r.fields.some((f) => f.trim() !== ''));
  if (headerAt < 0) {
    out.errors.push('no_header');
    return out;
  }
  const header = records[headerAt].fields;
  const controlAt = columnOf(header, CONTROL_HEADERS);
  const letterAt = columnOf(header, LETTER_HEADERS);
  const objectiveIdAt = columnOf(header, OBJECTIVE_ID_HEADERS);
  const responsibilityAt = columnOf(header, RESPONSIBILITY_HEADERS);
  if (responsibilityAt < 0) out.errors.push('no_responsibility_column');
  if (controlAt < 0 && objectiveIdAt < 0) out.errors.push('no_control_column');
  const data = records.slice(headerAt + 1).filter((r) => r.fields.some((f) => f.trim() !== ''));
  if (data.length > MAX_CRM_ROWS) out.errors.push('too_many_rows');
  if (out.errors.length > 0) return out;
  out.rowCount = data.length;

  // objective id -> the proposals of the file for it
  const proposals = new Map<string, { controlId: string; entries: { line: number; label: 'SHARED' | 'INHERITED' }[] }>();
  const skip = (line: number, reason: CrmSkipReason): void => {
    out.skipped.push({ line, reason });
  };
  for (const record of data) {
    const label = normalizeResponsibility(cell(record.fields, responsibilityAt));
    if (label === null) {
      skip(record.line, 'unknown_responsibility');
      continue;
    }
    if (label === 'OWN') {
      skip(record.line, 'own_ignored');
      continue;
    }
    const resolved = resolve(cell(record.fields, controlAt), cell(record.fields, letterAt), cell(record.fields, objectiveIdAt));
    if (!resolved.ok) {
      skip(record.line, resolved.reason);
      continue;
    }
    for (const objectiveId of resolved.objectiveIds) {
      const p = proposals.get(objectiveId) ?? { controlId: resolved.controlId, entries: [] };
      p.entries.push({ line: record.line, label });
      proposals.set(objectiveId, p);
    }
  }
  const conflictLines = new Set<number>();
  for (const [objectiveId, p] of proposals) {
    if (new Set(p.entries.map((e) => e.label)).size > 1) {
      for (const e of p.entries) conflictLines.add(e.line);
      continue;
    }
    out.rows.push({ line: Math.min(...p.entries.map((e) => e.line)), controlId: p.controlId, objectiveId, responsibility: p.entries[0].label });
  }
  for (const line of [...conflictLines].sort((a, b) => a - b)) skip(line, 'duplicate_conflict');
  out.skipped.sort((a, b) => a.line - b.line);
  out.rows.sort((a, b) => a.line - b.line);
  return out;
}
