/**
 * Assessment-objective records (NIST SP 800-171A / 800-53A): the status, narrative and evidence links a program holds for one objective
 * of a control (`AC.L2-3.1.3[a]`, `AC-2[a01]`). The narrative may contain CUI, so the history (control_objective_events) records only
 * its SHA-256 and length, never the text. server/schema.ts interpolates OBJECTIVE_STATUSES and OBJECTIVE_CHANGE_SOURCES into the CHECKs.
 * Timestamps are ISO strings.
 */

import type { ControlStatus } from './cmmc';

/** The same statuses an objective has in the assessment model (src/types/assessment.ts). */
export const OBJECTIVE_STATUSES = ['MET', 'NOT_MET', 'IN_PROGRESS', 'NOT_STARTED', 'NOT_APPLICABLE'] as const;
export type ObjectiveStatus = (typeof OBJECTIVE_STATUSES)[number];

/** Append-only: the CHECK on control_objective_events.source is re-created from this list on every boot. */
export const OBJECTIVE_CHANGE_SOURCES = ['human', 'browser-import', 'clone', 'catalog-update'] as const;
export type ObjectiveChangeSource = (typeof OBJECTIVE_CHANGE_SOURCES)[number];

export const MAX_OBJECTIVE_NARRATIVE_LENGTH = 20000;
export const MAX_OBJECTIVE_EVIDENCE_LINKS = 50;
/** Objectives per bulk write, and per browser import. */
export const MAX_OBJECTIVE_BULK = 500;
export const MAX_OBJECTIVE_IMPORT = 5000;

/**
 * Who implements an objective (#252, #96): the organization itself (Own, the default), partly a service provider (Shared) or fully a
 * service provider (Inherited). A LABEL: nothing reads it to change a status, a roll-up, the SPRS score or the POA&M.
 * The database CHECK is a pattern; this list is what the application accepts.
 */
export const OBJECTIVE_RESPONSIBILITIES = ['OWN', 'SHARED', 'INHERITED'] as const;
export type ObjectiveResponsibility = (typeof OBJECTIVE_RESPONSIBILITIES)[number];

/**
 * What a client sends for one objective: a field left out keeps its stored value, an empty narrative clears it.
 * `providerVendorId` is a vendor of the organization's vendor register: left out keeps the stored one, null clears it, and it is
 * only accepted together with responsibility SHARED or INHERITED.
 */
export interface ObjectiveInput {
  objectiveId: string;
  controlId: string;
  status?: ObjectiveStatus;
  narrative?: string;
  linkedEvidenceIds?: string[];
  responsibility?: ObjectiveResponsibility;
  providerVendorId?: string | null;
}

export interface ObjectiveRecord {
  objectiveId: string;
  controlId: string;
  status: ObjectiveStatus;
  narrative: string;
  linkedEvidenceIds: string[];
  responsibility: ObjectiveResponsibility;
  /** Null for Own, when no provider was chosen, and after the vendor was deleted from the register. */
  providerVendorId: string | null;
  updatedBy: string;
  updatedAt: string | null;
}

export type ObjectiveImportResult = 'created' | 'unchanged' | 'conflict';

/** A Met control the server lowered because an objective write left its objectives short of Met (#307). No notes: they may be CUI. */
export interface LoweredControl {
  controlId: string;
  status: ControlStatus;
  updatedAt: string | null;
  updatedBy: string;
}

export interface ObjectiveEvent {
  id: string;
  tenantId: string;
  programId: string;
  controlId: string;
  objectiveId: string;
  source: ObjectiveChangeSource;
  actor: string;
  actorUserId: string | null;
  oldStatus: string | null;
  newStatus: string;
  narrativeChanged: boolean;
  oldNarrativeSha256: string | null;
  newNarrativeSha256: string;
  oldNarrativeLength: number | null;
  newNarrativeLength: number;
  evidenceChanged: boolean;
  /** The responsibility values only, never a vendor name or id; null on events written before #252. */
  oldResponsibility: string | null;
  newResponsibility: string | null;
  providerChanged: boolean;
  createdAt: string;
}

/** The most objectives (and, separately, controls) the catalog-update listing returns; `truncated` says when more exist. */
export const MAX_CATALOG_UPDATE_ITEMS = 1000;

/** One objective answer the CMMC Assessment Guide update re-flagged. Ids and statuses only: never narrative text, hashes, lengths or who. */
export interface CatalogUpdateObjectiveChange {
  objectiveId: string;
  controlId: string;
  oldStatus: string | null;
  newStatus: string;
  /** The objective's status now; null when its row is gone. */
  currentStatus: string | null;
  /** True when a person has changed the objective since the update. */
  reviewed: boolean;
  changedAt: string;
}

/** One control whose status the update re-rolled down. */
export interface CatalogUpdateControlChange {
  controlId: string;
  oldStatus: string | null;
  newStatus: string;
  changedAt: string;
}

/** GET /api/v1/objectives/catalog-update: what the current guide revision's update changed in the program. */
export interface CatalogUpdateChanges {
  /** False for a program that is not CMMC Level 1 / 2 (the lists are then empty). */
  applies: boolean;
  catalogRev: string;
  /** Sorted by objectiveId. */
  objectives: CatalogUpdateObjectiveChange[];
  /** Sorted by controlId. */
  controls: CatalogUpdateControlChange[];
  /** True when a list was cut at MAX_CATALOG_UPDATE_ITEMS. */
  truncated: boolean;
}

const OBJECTIVE_ID_PATTERN =/^([A-Za-z0-9.()_-]{1,64})\[[a-z0-9]{1,16}\]$/;
const EVIDENCE_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const VENDOR_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export const isObjectiveResponsibility = (value: unknown): value is ObjectiveResponsibility =>
  typeof value === 'string' && (OBJECTIVE_RESPONSIBILITIES as readonly string[]).includes(value);

export const isObjectiveStatus = (value: unknown): value is ObjectiveStatus =>
  typeof value === 'string' && (OBJECTIVE_STATUSES as readonly string[]).includes(value);

/** The control part of an objective id (`AC.L2-3.1.3[a]` -> `AC.L2-3.1.3`), or null when the id is malformed. */
export function controlIdOfObjective(objectiveId: unknown): string | null {
  if (typeof objectiveId !== 'string') return null;
  const m = OBJECTIVE_ID_PATTERN.exec(objectiveId);
  return m ? m[1] : null;
}

/** A readable reason when the id is malformed or does not belong to `controlId`; null when it is valid. Never echoes request text. */
export function validateObjectiveId(objectiveId: unknown, controlId: unknown): string | null {
  const own = controlIdOfObjective(objectiveId);
  if (own === null) return 'objectiveId must look like CONTROL-ID[a] (letters, digits and . ( ) _ - then a bracketed lowercase letter or number)';
  if (typeof controlId !== 'string' || controlId === '') return 'controlId is required';
  if (own !== controlId) return 'objectiveId does not belong to controlId';
  return null;
}

/** A readable reason when one objective input is invalid; null when it is valid. Never echoes request text. */
export function validateObjectiveInput(input: unknown): string | null {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return 'each objective must be an object';
  const o = input as Record<string, unknown>;
  const idProblem = validateObjectiveId(o.objectiveId, o.controlId);
  if (idProblem) return idProblem;
  if (o.status !== undefined && !isObjectiveStatus(o.status)) return `status must be one of: ${OBJECTIVE_STATUSES.join(', ')}`;
  if (o.narrative !== undefined) {
    if (typeof o.narrative !== 'string') return 'narrative must be text';
    if (o.narrative.length > MAX_OBJECTIVE_NARRATIVE_LENGTH) return `narrative is longer than ${MAX_OBJECTIVE_NARRATIVE_LENGTH} characters`;
  }
  if (o.linkedEvidenceIds !== undefined) {
    if (!Array.isArray(o.linkedEvidenceIds)) return 'linkedEvidenceIds must be a list';
    if (o.linkedEvidenceIds.length > MAX_OBJECTIVE_EVIDENCE_LINKS) return `linkedEvidenceIds holds more than ${MAX_OBJECTIVE_EVIDENCE_LINKS} items`;
    if (!o.linkedEvidenceIds.every((e) => typeof e === 'string' && EVIDENCE_ID_PATTERN.test(e))) return 'linkedEvidenceIds holds an invalid evidence id';
  }
  if (o.responsibility !== undefined && !isObjectiveResponsibility(o.responsibility)) return `responsibility must be one of: ${OBJECTIVE_RESPONSIBILITIES.join(', ')}`;
  if (o.providerVendorId !== undefined && o.providerVendorId !== null) {
    if (typeof o.providerVendorId !== 'string' || !VENDOR_ID_PATTERN.test(o.providerVendorId)) return 'providerVendorId must be a vendor id or null';
    if (o.responsibility !== 'SHARED' && o.responsibility !== 'INHERITED') return 'providerVendorId needs responsibility SHARED or INHERITED in the same request';
  }
  return null;
}
