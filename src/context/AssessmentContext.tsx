import React, { createContext, useContext, useState, useEffect, useMemo, useCallback, useRef } from 'react';
import confetti from 'canvas-confetti';
import {
  AssessmentState,
  ControlStatus,
  EvidenceItem,
  SSPMetadata,
  ComplianceMetrics,
  ControlState,
} from '../types/cmmc';
import { AssessmentObjective, ObjectiveResponsibility, ObjectiveStatus } from '../types/assessment';
import { responsibilityOf } from '../data/objectiveResponsibility';
import { controlIdOfObjective, type ObjectiveInput, type ObjectiveRecord } from '../types/controlObjectives';
import { FrameworkControlDefinition } from '../types/framework';
import { ReportDocumentType } from '../types/report';
import {
  getFrameworkControls,
  getEquivalentControlIds,
  FRAMEWORK_REGISTRY,
  findControlDefinition,
  calculateControlRollup,
} from '../data/frameworks';
import { getControlObjectives, hasWrittenTemplate } from '../data/cmmcGuide/objectives';
import { migrateCachedObjectives } from '../data/cmmcGuide/migration';
import { browserCatalogUpdate } from '../data/cmmcGuide/catalogUpdateReview';
import { checkControlStatusWrite, lowerRefusedMet, type ControlStatusDecision } from '../data/cmmcGuide/controlStatusGuard';
import { cmmcGuideObjectiveId, normalizeImportedCmmcIds } from '../data/cmmcGuide/displayId';
import { objectiveNarrativesInSsp } from '../data/cmmcGuide/sspStatementView';
import { CMMC_OBJECTIVE_CATALOG_REV, withGuideTitle } from '../data/cmmcGuide/guide';
import { StorageService, createDefaultSspMetadata, createInitialState } from '../services/storageService';
import { EvidenceVault } from '../services/evidenceVault';
import { useEvidenceBlobScrub } from '../hooks/useEvidenceBlobScrub';
import { useLocalAssetScrub } from '../hooks/useLocalAssetScrub';
import { computeSha256 } from '../services/evidenceIntegrity';
import { generateEvidenceObjectPath } from '../data/audit/storageDriver';
import { computeDomainStats } from '../data/frameworks/domainStats';
import { hasNist80053Objectives } from '../data/frameworks/nist80053/objectives';
import { loadNist80053Objectives } from '../data/frameworks/nist80053/objectivesLazy';
import { ApiClient, ApiError } from '../services/apiClient';
import { unsavedControlNotes, unsavedSspMetadataFields } from '../services/unsavedText';
import { SSP_METADATA_FIELDS, type SspField, type SspMetadataFields } from '../types/sspMetadata';
import { validateSspProfile, type SspProfile } from '../types/sspProfile';
import type { SspInventorySnapshot } from '../data/inventory/sspInventory';
import type { SspDocumentsSnapshot } from '../data/documents/sspDocuments';
import type { UserDeviceSummary } from '../types/osLifecycle';
import type { SspSectionId } from '../data/ssp/sspSections';
import {
  SSP_METADATA_STALE_MESSAGE,
  createDebouncedSave,
  mergeServerSspMetadata,
  pickSspFields,
  reconcileSspMetadata,
} from '../data/sspMetadataSync';
import { registerBeforeLock } from '../services/idleLock';
import { useUnsavedTextProvider } from '../hooks/useUnsavedTextProvider';
import { computeNotesStatus, NotesStatus } from '../services/browserStorageScrub';
import { programCacheSegment, programScopeKey, shouldPersistAssessment } from '../data/programSync';
import { programFrameworkControls } from '../data/programScope';
import {
  OBJECTIVE_CASCADE_EVENT,
  applyImportResult,
  backupProviderNames,
  mergeServerObjectives,
  objectivesToUpload,
  pruneResolvedReviews,
  reconcileObjectives,
  resolveBackupProviders,
  resolveConflict,
  stackCascadeFill,
  type ObjectiveCascadeDetail,
} from '../data/objectiveSync';
import {
  clearNotesNotSaved,
  coalesceSaveFailure,
  controlSaveFailureMessage,
  isStaleWriteError,
  markNotesNotSaved,
  retryableNotes,
  revertFailedControlFields,
  staleWriteMessage,
  type ControlSaveFailure,
  type NotesNotSaved,
} from '../data/controlSave';
import {
  markObjectiveSaves,
  objectiveNotSavedNotice,
  objectiveSaveFailureOf,
  settleObjectiveSaves,
  type ObjectiveSaveMap,
} from '../data/objectiveSaveState';
import { createNotesAutosave, createSaveChain, createStampedSaveChain, newerStamp, notesKey, type NotesDraft } from '../data/notesAutosave';
import { errorMessage } from '../utils/errors';
import type { ResponsibilityFilter } from '../data/matrixView';
import { useTenant } from './TenantContext';
import { recordAuditEvent, describeNotesForLedger } from '../data/audit/auditLogger';
import { planStigNarratives } from '../utils/stigNarrativePlan';
import { applyControlNext, planControlRole, planControlStatus, planStarterTemplate } from '../utils/controlEditPlan';
import type { ControlDecisionOutcome } from '../data/telemetry/configResultsView';
import { evidenceHashMismatch, inheritedCopyId, recordedSha256, storedEvidenceHash, withUploadedEvidence } from '../data/evidenceRecordView';
import { useRecordExport } from '../hooks/useRecordExport';

export type NavigationTab =
  | 'dashboard'
  | 'matrix'      // Control Matrix (renamed from 'controls')
  | 'controls'    // Legacy alias → renders same as 'matrix'
  | 'assets'      // Asset Inventory & Fleet
  | 'tools'       // Tools and Services register and vendors (#239, #248)
  | 'evidence'    // Evidence Vault (renamed from 'vault')
  | 'vault'       // Legacy alias → renders same as 'evidence'
  | 'policies'    // Living Policy Library
  | 'documents'   // Document Register and expected documents (#240, #250)
  | 'ssp'         // System Security Plan
  | 'configresults' // Configuration results: received XCCDF / ARF scans and the control statuses they suggest (#103)
  | 'sspimport'   // SSP import: upload an existing plan and review the controls it maps to
  | 'poam'        // Plan of Action & Milestones
  | 'export'      // Export Audit Package
  | 'rbac'        // Team & Role RBAC
  | 'audit_logs'  // Audit Trail (renamed from 'audit')
  | 'audit'       // Legacy alias → renders same as 'audit_logs'
  | 'guidance'    // Framework Guidance & Authority
  | 'settings'    // Enclave Settings
  | 'programs'    // Programs & Boundaries (the programs page)
  | 'responsibilities' // My and team responsibilities (#253)
  | 'reviewqueue' // Review queue: what waits for a person across the staged sources, read-only counts (#365)
  | 'stigs';      // Legacy — now external link, kept for backwards compat

/** The stored status of each objective by id, for the Met rule (#292). */
const statusesOf = (objectives: Record<string, { status: ObjectiveStatus }> | undefined): Record<string, ObjectiveStatus> => {
  const out: Record<string, ObjectiveStatus> = {};
  for (const [id, o] of Object.entries(objectives ?? {})) if (o) out[id] = o.status;
  return out;
};

/** What one upload returns: the record, and whether the server's SHA-256 differed from this browser's (#398). The flag is never stored. */
type UploadedEvidence = EvidenceItem & { hashMismatch: boolean };

interface AssessmentContextType {
  state: AssessmentState;
  /** Where this tenant's implementation notes come from right now (browser, loading / loaded from the server, or unavailable). */
  notesStatus: NotesStatus;
  /** False while a server-backed tenant's notes are not loaded: editing them would overwrite the server copy blindly. */
  notesEditable: boolean;
  /** The last control edit the server did not save (status, notes or role), with how many failed since it was dismissed. */
  controlSaveError: ControlSaveFailure | null;
  dismissControlSaveError: () => void;
  /** Controls whose notes did not reach the server (current program only), and why. Never holds the text. */
  notesNotSaved: NotesNotSaved;
  /** Sends again the notes of controls whose save failed (all of them, or just one). */
  retryUnsavedNotes: (onlyControlId?: string) => Promise<{ saved: number; failed: number }>;
  metrics: ComplianceMetrics;
  frameworkControls: FrameworkControlDefinition[];
  activeTab: NavigationTab;
  setActiveTab: (tab: NavigationTab) => void;
  selectedControlId: string | null;
  setSelectedControlId: (id: string | null) => void;
  /** Set with the control when it was opened on one objective (the objective update's list); the checklist clears it once it has scrolled there. */
  focusObjective: FocusObjectiveRequest | null;
  /** Opens a control (on the objective, when one is given, with the status the objective update set it back from). */
  openControlAtObjective: (controlId: string, objectiveId: string | null, previousStatus?: ObjectiveStatus | null) => void;
  clearFocusObjective: () => void;
  /** Browser-only tenants: hides the objective update notice (records the time in the cache). */
  dismissCatalogUpdate: () => void;
  selectedDomainFilter: string;
  setSelectedDomainFilter: (domain: string) => void;
  selectedStatusFilter: ControlStatus | 'ALL';
  setSelectedStatusFilter: (status: ControlStatus | 'ALL') => void;
  /** The matrix's responsibility filter (#334): a view filter only, nothing is recorded. */
  selectedResponsibilityFilter: ResponsibilityFilter;
  setSelectedResponsibilityFilter: (filter: ResponsibilityFilter) => void;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  previewEvidence: EvidenceItem | null;
  setPreviewEvidence: (item: EvidenceItem | null) => void;

  // Actions with RBAC enforcement
  /** Sets a control's status. A Met the objectives do not support (CMMC) is refused with the counts and nothing is changed or sent (#292). */
  updateControlStatus: (controlId: string, status: ControlStatus) => ControlStatusDecision;
  /** Records a status a person chose from a configuration-results suggestion (#103): only ever called from a click, saved with the control's stamp so a newer change is refused, never alerts. */
  decideControlStatus: (controlId: string, status: ControlStatus) => Promise<ControlDecisionOutcome>;
  updateControlNotes: (controlId: string, notes: string) => void;
  /** Sends a control's typed notes to the server now (the notes are otherwise saved a moment after the last keystroke). */
  flushControlNotes: (controlId: string) => void;
  updateControlRole: (controlId: string, role: string) => void;
  applyStarterTemplate: (controlId: string, narrative: string) => void;
  bulkApplyStigNarratives: (narratives: Record<string, string>) => number;
  updateSSPMetadata: (metadata: Partial<SSPMetadata>) => void;
  /** False while a server-backed tenant's SSP details are not safe to edit: the server copy is not loaded or reconciled yet, or an edit was refused as stale. Role is separate (canEdit). */
  sspMetadataEditable: boolean;
  /** Where the SSP details are saved: this browser, still loading from the server, ready, being saved, or saved. */
  sspMetadataStatus: 'browser' | 'loading' | 'ready' | 'saving' | 'saved';
  /** The one-time upload found fields set differently in this browser and on the server (names only, never the text). Null when there is none. */
  sspMetadataConflict: { fields: SspField[] } | null;
  /** Settles that conflict: 'server' keeps the server's details, 'browser' saves this browser's to the server. Rejects when the save fails. */
  resolveSspMetadataConflict: (choice: 'browser' | 'server') => Promise<void>;
  /** True while this browser holds SSP details that are not on the server and this user cannot save them (a Tenant Owner or Admin has to open the program). */
  sspMetadataNeedsOwner: boolean;
  uploadEvidence: (controlId: string, file: File, description?: string) => Promise<UploadedEvidence>;
  /** Resolves true when the evidence was removed, false when it was refused (no permission, or the server could not delete it). */
  removeEvidence: (evidenceId: string) => Promise<boolean>;
  resetAssessment: () => Promise<void>;
  importAssessmentJSON: (file: File) => Promise<boolean>;
  /** Controls the last successful import set to their objectives' status because the file had them Met without every objective Met (#292). */
  importControlsLowered: () => number;
  exportAssessmentJSON: () => void;
  /** Downloads the Markdown SSP; `profile` is the program's SSP profile (identifier, categorization, roles, maintenance), null when none is recorded; `userDevices` is the 2.1.3 summary (left out when null). */
  exportAssessmentMarkdown: (profile?: SspProfile | null, inventory?: SspInventorySnapshot | null, documents?: SspDocumentsSnapshot | null, providerNames?: Record<string, string>, userDevices?: UserDeviceSummary | null) => void;
  /** Browser-only tenants: saves the SSP profile in this browser's cache. Does nothing for a server-backed tenant (its profile lives on the server) or a read-only role. */
  setBrowserSspProfile: (profile: SspProfile) => void;
  /** The SSP builder section another screen asked to open (the export modal's gap list). The builder consumes it and calls clearSspFocusSection. */
  sspFocusSection: SspSectionId | null;
  /** Opens the SSP tab on this section. Asking for the same section again re-focuses it once the builder has cleared the request. */
  openSspSection: (id: SspSectionId) => void;
  clearSspFocusSection: () => void;

  // NIST SP 800-171A Objective-Level Evaluation & Rollup
  getObjectivesForControl: (controlId: string) => AssessmentObjective[];
  /** `narrative`, when given, is saved with the status in one write (the Not applicable reason). */
  updateObjectiveStatus: (objectiveId: string, status: ObjectiveStatus, narrative?: string) => void;
  /** A label only (#252): never changes a status, a roll-up or a control. The provider is null for Own or when none is chosen. */
  updateObjectiveResponsibility: (objectiveId: string, responsibility: ObjectiveResponsibility, providerVendorId: string | null) => void;
  updateObjectiveNarrative: (objectiveId: string, narrative: string) => void;
  applyObjectivePrefilledNarrative: (objectiveId: string) => void;
  applyAllObjectiveTemplatesForControl: (controlId: string) => void;
  linkEvidenceToObjective: (objectiveId: string, evidenceId: string) => void;
  recalculateControlStatusFromObjectives: (controlId: string) => ControlStatus;
  /** True while this browser holds objective narratives that are not on the server and this user cannot move them (a Tenant Owner or Admin has to open the organization). */
  objectivesNeedOwner: boolean;
  /** True once the objectives on screen are the server's (browser-only tenants: always). Until then a cached status must not be flagged against them. */
  objectivesReady: boolean;
  /** The save state of each objective answer saved in this program (saving, saved, failed); ids, statuses and times only. */
  objectiveSaves: ObjectiveSaveMap;
  /** Objective ids whose cached narrative differs from the server's (write roles only; empty for everybody else). */
  objectivePendingReview: string[];
  /** The server's narrative for an objective ('' when it has none). */
  serverObjectiveNarrative: (objectiveId: string) => string;
  /** Settles one conflict: 'browser' saves this browser's text to the server, 'server' keeps the server's. Rejects when the save fails. */
  resolveObjectiveConflict: (objectiveId: string, choice: 'browser' | 'server') => Promise<void>;

  // Artifact & Compliance Export Center Modal
  isExportModalOpen: boolean;
  setIsExportModalOpen: (open: boolean) => void;
  exportModalInitialDocType?: ReportDocumentType;
  openExportModal: (initialDocType?: ReportDocumentType) => void;

  /** A row another screen asked to show (global search). Ids only; React state, never stored. The screen calls clearPendingFocus(seq) once it has handled it. */
  pendingFocus: PendingFocus | null;
  requestFocus: (kind: PendingFocusKind, id: string, tab: NavigationTab) => void;
  clearPendingFocus: (seq: number) => void;
}

/** The rows a search result can ask a screen to scroll to and focus (a control, an objective, evidence and a document have their own helpers), and the SSP diagrams panel asks for a checklist entry (expected_document). */
export type PendingFocusKind = 'asset' | 'tool' | 'vendor' | 'poam_control' | 'poam_vm' | 'expected_document';
export interface PendingFocus {
  kind: PendingFocusKind;
  id: string;
  seq: number;
}

/** A control opened on one of its objectives; `previousStatus` is what the objective update set the answer back from. */
export interface FocusObjectiveRequest {
  controlId: string;
  objectiveId: string;
  previousStatus: ObjectiveStatus | null;
}

const AssessmentContext = createContext<AssessmentContextType | undefined>(undefined);

export const AssessmentProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    currentTenant,
    canEdit,
    currentUser,
    liveControls,
    liveScopeKey,
    liveEvidence,
    activeProgram,
    syncError,
    updateLiveControl,
    liveObjectives,
    liveSspMetadata,
    updateLiveObjective,
    updateLiveSspMetadata,
    updateLiveObjectivesBulk,
    importLiveObjectives,
    createLiveEvidenceUploadUrl,
    mergeLiveEvidence,
    deleteLiveEvidence,
    activeFramework,
    activeBaselineTier,
    activeOverlayFilters,
    ciaTriad,
  } = useTenant();

  // What is on screen: the tenant, or tenant::program. Live data, the cache and every save are matched against it.
  const programId = activeProgram?.id;
  const programScope = programScopeKey(currentTenant.id, programId);
  // Every program has its own cache key (the legacy tenant-level key is read once as a migration source, never written; see the load effect)
  const cacheSegment = programCacheSegment(activeProgram);
  // Every ledger entry says which program it was made in (the ledger itself stays one per tenant)
  const auditMetadata = useMemo(() => ({ programId: programId ?? null }), [programId]);
  const recordExport = useRecordExport();

  // Notes count as loaded only when the live controls are those of this very program (scope keys in both fields)
  const notesStatus = computeNotesStatus({
    serverBacked: Boolean(currentTenant.serverBacked),
    liveControlsTenantId: liveScopeKey,
    tenantId: programScope,
    syncError,
    hasToken: Boolean(ApiClient.getSessionRef()),
  });
  const notesEditable = notesStatus === 'browser' || notesStatus === 'loaded';
  const NOTES_NOT_EDITABLE_MESSAGE =
    'Implementation notes are not loaded from the server, so they cannot be edited right now. They are not kept in this browser.';

  // Dynamically resolve controls for the currently selected framework, baseline/CIA triad, and overlay filters
  const frameworkControls = useMemo(() => {
    const isNist80053 = activeFramework === 'NIST_800_53_REV5' || activeFramework === 'nist-800-53-r5';
    // A NIST program with the privacy baseline adds the SP 800-53B privacy controls to its security baseline (each control once)
    if (isNist80053 && activeProgram) {
      return programFrameworkControls(
        { framework: activeFramework, baseline: activeProgram.baseline ?? null, privacyBaseline: activeProgram.privacyBaseline },
        activeOverlayFilters
      ).map(withGuideTitle);
    }
    const baseline = isNist80053 ? ciaTriad : activeBaselineTier;
    return getFrameworkControls(
      activeFramework,
      baseline,
      activeOverlayFilters
    ).map(withGuideTitle);
  }, [activeFramework, activeBaselineTier, ciaTriad, activeOverlayFilters, activeProgram]);

  // Load tenant-isolated assessment state
  // (the program's cache is loaded by the effect below once the program is known; until then this is the tenant / default cache)
  const [state, setState] = useState<AssessmentState>(() => StorageService.loadAssessment(currentTenant));
  // The scope this state was loaded for
  const stateScope = programScopeKey(state.tenantId, state.programId);
  // Latest state for actions that must read it without a state dependency (import diff)
  const stateRef = useRef(state);
  stateRef.current = state;
  // Notes are saved a moment after the last keystroke (one draft per control), and a control's saves go out one at a time. The stamps are
  // the server's updated_at of the last save per control; a control whose save was refused as stale keeps the text on screen.
  const sendNotesRef = useRef<(key: string, draft: NotesDraft) => void>(() => {});
  const notesAutosaveRef = useRef(createNotesAutosave((k, d) => sendNotesRef.current(k, d)));
  const saveChainRef = useRef(createSaveChain());
  const serverStampRef = useRef(new Map<string, string>());
  // Objective saves are queued the same way, one objective at a time, each reusing the stamp the last answer returned
  const objectiveSavesRef = useRef(createStampedSaveChain());
  const staleNotesRef = useRef(new Set<string>());
  const [activeTab, setActiveTab] = useState<NavigationTab>('dashboard');
  const [selectedControlId, setSelectedControlId] = useState<string | null>(null);
  const [focusObjective, setFocusObjective] = useState<FocusObjectiveRequest | null>(null);
  const [sspFocusSection, setSspFocusSection] = useState<SspSectionId | null>(null);
  const [selectedDomainFilter, setSelectedDomainFilter] = useState<string>('ALL');
  const [selectedStatusFilter, setSelectedStatusFilter] = useState<ControlStatus | 'ALL'>('ALL');
  const [selectedResponsibilityFilter, setSelectedResponsibilityFilter] = useState<ResponsibilityFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [previewEvidence, setPreviewEvidence] = useState<EvidenceItem | null>(null);
  const [isExportModalOpen, setIsExportModalOpen] = useState<boolean>(false);
  const [exportModalInitialDocType, setExportModalInitialDocType] = useState<ReportDocumentType | undefined>(undefined);

  const focusSeqRef = useRef(0);
  const [pendingFocus, setPendingFocus] = useState<PendingFocus | null>(null);
  const requestFocus = useCallback((kind: PendingFocusKind, id: string, tab: NavigationTab) => {
    setPendingFocus({ kind, id, seq: ++focusSeqRef.current });
    setActiveTab(tab);
  }, []);
  const clearPendingFocus = useCallback((seq: number) => setPendingFocus((p) => (p && p.seq === seq ? null : p)), []);

  const openExportModal = useCallback((initialDocType?: ReportDocumentType) => {
    setExportModalInitialDocType(initialDocType);
    setIsExportModalOpen(true);
  }, []);

  const openControlAtObjective = useCallback((controlId: string, objectiveId: string | null, previousStatus: ObjectiveStatus | null = null) => {
    setFocusObjective(objectiveId ? { controlId, objectiveId, previousStatus } : null);
    setSelectedControlId(controlId);
  }, []);
  const clearFocusObjective = useCallback(() => setFocusObjective(null), []);
  const openSspSection = useCallback((id: SspSectionId) => {
    setSspFocusSection(id);
    setActiveTab('ssp');
  }, []);
  const clearSspFocusSection = useCallback(() => setSspFocusSection(null), []);
  const dismissCatalogUpdate = useCallback(() => {
    setState((prev) => (prev.catalogUpdate ? { ...prev, catalogUpdate: { ...prev.catalogUpdate, dismissedAt: new Date().toISOString() } } : prev));
  }, []);

  // When the active tenant or program changes, reload that scope's partitioned assessment from its own cache key and reset what
  // was selected in the previous one. (Nothing of the previous program survives in `state`: it is replaced as a whole.)
  useEffect(() => {
    const framework = activeProgram?.framework ?? 'CMMC_L1';
    let scopeState: AssessmentState;
    if (currentTenant.serverBacked && !cacheSegment) {
      // No program: nothing of any program's cache is read (and nothing is written until one exists)
      scopeState = StorageService.blankAssessment(currentTenant);
    } else if (
      currentTenant.serverBacked && cacheSegment && activeProgram?.isDefault &&
      !StorageService.hasAssessmentCache(currentTenant.id, cacheSegment) && StorageService.hasAssessmentCache(currentTenant.id, null)
    ) {
      // One-time migration: the organization default program that has no cache of its own yet starts from the legacy tenant-level
      // cache (the old default program's). The legacy key is only ever read; the auto-save below writes the program's own key.
      scopeState = StorageService.loadAssessment(currentTenant, framework, null);
    } else {
      scopeState = StorageService.loadAssessment(currentTenant, activeProgram?.framework ?? 'CMMC_L1', cacheSegment);
    }
    // Answers given under the earlier wording of a CMMC objective are re-flagged (see migrateCachedObjectives); nothing is deleted
    const migrated = migrateCachedObjectives(scopeState, framework);
    if (!currentTenant.serverBacked) {
      // A browser-only tenant has no server history: the ledger records each changed control (ids and statuses only, never a narrative),
      // marked as the objective update's so it can be told from a person's edit
      const auditMetadata = { programId: programId ?? null, source: 'catalog-update', catalogRev: CMMC_OBJECTIVE_CATALOG_REV };
      for (const change of migrated.changedControls) {
        recordAuditEvent({
          tenantId: currentTenant.id,
          metadata: auditMetadata,
          actorId: currentUser.id,
          actorEmail: currentUser.email,
          actorRole: currentUser.roles[currentTenant.id] || 'Operator',
          actionType: 'CONTROL_STATUS_UPDATED',
          targetEntity: change.id,
          previousState: change.from,
          newState: change.to,
        }).catch(() => {});
      }
    }
    // A browser-only cache keeps what the update changed (ids and statuses only) so the matrix can say so; a server-backed tenant reads it from the server
    const catalogUpdate = !currentTenant.serverBacked && (migrated.changedObjectives.length > 0 || migrated.changedControls.length > 0)
      ? browserCatalogUpdate(migrated.changedObjectives, migrated.changedControls, CMMC_OBJECTIVE_CATALOG_REV, new Date().toISOString())
      : undefined;
    setState({ ...migrated.state, ...(catalogUpdate ? { catalogUpdate } : {}), programId });
    setSelectedControlId(null);
    setSspFocusSection(null);
    setFocusObjective(null);
    setSelectedDomainFilter('ALL');
    setSelectedStatusFilter('ALL');
    setSelectedResponsibilityFilter('ALL');
    setSearchQuery('');
    setPreviewEvidence(null);
    setPendingFocus(null);
    setIsExportModalOpen(false);
  }, [currentTenant.id, programScope]);

  // Synchronize live backend data into assessment state when received from PostgreSQL. Scoped: only live data of the scope on
  // screen is merged, and only into a state loaded for that same scope (program A's controls never reach program B).
  useEffect(() => {
    if (liveControls && liveScopeKey === programScope) {
      setState(prev => {
        if (programScopeKey(prev.tenantId, prev.programId) !== programScope) return prev;
        const controls = { ...prev.controls, ...liveControls };
        // A control whose notes are being typed, are on their way to the server, or were refused keeps the text on screen: a server
        // copy (an earlier save's answer) must not put older text back over it
        for (const id of Object.keys(liveControls)) {
          const key = notesKey(programScope, id);
          const local = prev.controls[id];
          if (local && (notesAutosaveRef.current.has(key) || saveChainRef.current.busy(key) || staleNotesRef.current.has(key))) {
            controls[id] = { ...controls[id], implementationNotes: local.implementationNotes };
          }
        }
        return {
          ...prev,
          tenantId: currentTenant.id,
          controls,
          evidenceIndex: liveEvidence ? liveEvidence : prev.evidenceIndex,
        };
      });
    }
  }, [liveControls, liveEvidence, liveScopeKey, programScope, stateScope, currentTenant.id]);

  // Server-backed tenants keep evidence files only on the server: remove a leftover browser copy once the server verifies it
  useEvidenceBlobScrub();

  // Same for a leftover browser-local asset list, once the server holds every asset in it
  useLocalAssetScrub();

  // Auto-save state changes under the scope's own cache key. Never save a state under a scope it was not loaded for: while a
  // program switch is settling `state` still belongs to the previous program and must not land in the new program's key.
  useEffect(() => {
    if (shouldPersistAssessment(stateScope, programScope)) {
      // Server-backed tenants never keep implementation notes in this browser (Phase 5.6)
      StorageService.saveAssessment(currentTenant.id, state, { keepNotes: !currentTenant.serverBacked, segment: cacheSegment });
    }
  }, [state, stateScope, programScope, cacheSegment, currentTenant.id, currentTenant.serverBacked]);

  // Calculate Real-time Compliance Metrics dynamically for active framework controls
  const metrics: ComplianceMetrics = useMemo(() => {
    const totalControls = frameworkControls.length;
    const currentFwDef = FRAMEWORK_REGISTRY[activeFramework];
    const domainStats = computeDomainStats(
      frameworkControls,
      state.controls,
      currentFwDef?.domains ? Object.keys(currentFwDef.domains) : []
    );

    let metCount = 0;
    let inProgressCount = 0;
    let notStartedCount = 0;
    let notMetCount = 0;
    for (const stat of Object.values(domainStats)) {
      metCount += stat.met;
      inProgressCount += stat.inProgress;
      notMetCount += stat.notMet;
      notStartedCount += stat.notStarted;
    }

    const completionPercentage = totalControls > 0 ? Math.round((metCount / totalControls) * 100) : 0;
    const isSprsReady = metCount === totalControls && totalControls > 0;

    return {
      totalControls,
      metCount,
      inProgressCount,
      notStartedCount,
      notMetCount,
      completionPercentage,
      isSprsReady,
      domainStats,
    };
  }, [frameworkControls, state.controls, activeFramework]);

  // Celebrate SPRS readiness
  const triggerSprsCelebration = useCallback(() => {
    try {
      confetti({
        particleCount: 100,
        spread: 70,
        origin: { y: 0.6 },
        colors: ['#0e8ee9', '#10b981', '#f59e0b', '#8b5cf6'],
      });
    } catch {
      // Confetti fallback
    }
  }, []);

  // -------------------------------------------------------------------------
  // Saving control edits. A server-backed tenant's status, notes and role are saved with one PUT each. The screen shows the edit at
  // once; when the server refuses it or cannot be reached the edit is not shown as saved: the status / role go back to the server's
  // value and a notice says what was not saved (it never repeats the text: notes may contain CUI).
  // -------------------------------------------------------------------------
  const liveControlsRef = useRef(liveControls);
  liveControlsRef.current = liveControls;
  // Notes typed but not on the server yet are reported to the unsaved-text rescue (a session the server ends takes them with it).
  // Server-backed tenants only: a browser-only tenant keeps its notes in the browser cache. Read through refs: the rescue runs synchronously.
  const liveScopeKeyRef = useRef(liveScopeKey);
  liveScopeKeyRef.current = liveScopeKey;
  const serverBackedRef = useRef(currentTenant.serverBacked);
  serverBackedRef.current = currentTenant.serverBacked;
  const tenantRef = useRef(currentTenant);
  tenantRef.current = currentTenant;
  useUnsavedTextProvider(() => {
    const s = stateRef.current;
    if (!serverBackedRef.current || programScopeKey(s.tenantId, s.programId) !== liveScopeKeyRef.current) return [];
    return unsavedControlNotes(s.controls, liveControlsRef.current);
  });
  const programScopeRef = useRef(programScope);
  programScopeRef.current = programScope;
  const [controlSaveError, setControlSaveError] = useState<ControlSaveFailure | null>(null);
  // How many controls the last JSON import set to their objectives' status instead of Met (#292); a count, never text
  // A ref with a getter, not state: the caller reads it right after `await importAssessmentJSON(...)`, before a re-render
  const importLoweredRef = useRef(0);
  const getImportControlsLowered = useCallback(() => importLoweredRef.current, []);
  // Per-objective save state (#294): ids, statuses and times only, never text. A token tells a newer save from an older one.
  const [objectiveSaves, setObjectiveSaves] = useState<ObjectiveSaveMap>({});
  const objectiveSaveSeqRef = useRef(0);
  const dismissControlSaveError = useCallback(() => setControlSaveError(null), []);
  const [notesNotSaved, setNotesNotSaved] = useState<NotesNotSaved>({});
  const notesNotSavedRef = useRef(notesNotSaved);
  notesNotSavedRef.current = notesNotSaved;
  // A notice belongs to the program it was raised in
  useEffect(() => {
    setControlSaveError(null);
    setNotesNotSaved({});
    setObjectiveSaves({});
    serverStampRef.current.clear();
    staleNotesRef.current.clear();
    objectiveSavesRef.current.clear();
  }, [currentTenant.id, programScope]);

  /**
   * Saves a control edit to the server. Never rejects: a failure is shown in the notice. Resolves with how it went. A control's saves
   * go out one at a time, in the order they were made. `opts.programId` is the program a debounced notes save was typed in.
   */
  const saveControl = useCallback(async (
    controlId: string,
    update: Partial<ControlState>,
    opts?: { programId?: string; fromAutosave?: boolean; checkStale?: boolean; quiet?: boolean }
  ): Promise<'saved' | 'stale' | 'archived' | 'failed' | 'unreachable'> => {
    // A browser-only tenant keeps its controls in this browser: nothing to send
    if (!currentTenant.serverBacked) return 'saved';
    const hasNotes = 'implementationNotes' in update;
    // The scope the text was typed in (a flush after a program switch still belongs to the old program)
    const scope = opts?.fromAutosave ? programScopeKey(currentTenant.id, opts.programId) : programScope;
    const key = notesKey(scope, controlId);
    // An edit made now supersedes a draft that has not gone out yet
    if (!opts?.fromAutosave && hasNotes) notesAutosaveRef.current.cancel(key);
    return saveChainRef.current.run(key, async (): Promise<'saved' | 'stale' | 'archived' | 'failed' | 'unreachable'> => {
      // After a stale refusal nothing goes out until the page is reloaded: the server's text was not seen
      if (hasNotes && staleNotesRef.current.has(key)) return 'failed';
      try {
        let sendUpdate: Partial<ControlState> & { expectedUpdatedAt?: string | null } = update;
        if (hasNotes || opts?.checkStale) {
          const base = newerStamp(serverStampRef.current.get(key), liveControlsRef.current?.[controlId]?.updatedAt);
          // A checked status decision with no stamp at all expects no stored row (null): a row saved meanwhile is refused as stale
          if (base !== undefined) sendUpdate = { ...update, expectedUpdatedAt: base };
          else if (opts?.checkStale) sendUpdate = { ...update, expectedUpdatedAt: null };
        }
        const saved = await updateLiveControl(controlId, sendUpdate, opts?.programId);
        if (saved?.updatedAt) serverStampRef.current.set(key, saved.updatedAt);
        if (hasNotes && scope === programScopeRef.current) setNotesNotSaved(p => clearNotesNotSaved(p, controlId));
        return 'saved';
      } catch (err: unknown) {
        if (isStaleWriteError(err) && hasNotes) staleNotesRef.current.add(key);
        if (hasNotes && scope === programScopeRef.current) setNotesNotSaved(p => markNotesNotSaved(p, controlId, err));
        setState(prev => {
          if (programScopeKey(prev.tenantId, prev.programId) !== scope) return prev;
          const local = prev.controls[controlId];
          if (!local) return prev;
          const next = revertFailedControlFields(local, liveControlsRef.current?.[controlId], update);
          return next === local ? prev : { ...prev, controls: { ...prev.controls, [controlId]: next } };
        });
        const message = opts?.quiet ? null : controlSaveFailureMessage(controlId, update, err, activeFramework);
        if (message !== null) setControlSaveError(p => coalesceSaveFailure(p, message));
        if (isStaleWriteError(err)) return 'stale';
        if ((err as { reason?: unknown } | null)?.reason === 'program_archived') return 'archived';
        return (err as { status?: unknown } | null)?.status === 0 ? 'unreachable' : 'failed';
      }
    });
  }, [currentTenant.id, currentTenant.serverBacked, programScope, updateLiveControl, activeFramework]);

  /** Puts a control's status back to the server's when a rolled-up status was never sent (its objectives failed to save), in the program it was made in. */
  const revertLocalControlStatus = useCallback((controlId: string, status: ControlStatus, scope: string) => {
    setState(prev => {
      if (programScopeKey(prev.tenantId, prev.programId) !== scope) return prev;
      const local = prev.controls[controlId];
      if (!local) return prev;
      const next = revertFailedControlFields(local, liveControlsRef.current?.[controlId], { status });
      return next === local ? prev : { ...prev, controls: { ...prev.controls, [controlId]: next } };
    });
  }, []);

  /** Sends again the notes of controls whose save failed (current text, not a copy). Status / role were reverted on failure, so there is nothing else to resend. */
  const retryUnsavedNotes = useCallback(async (onlyControlId?: string): Promise<{ saved: number; failed: number }> => {
    if (!canEdit || !notesEditable || activeProgram?.archived) return { saved: 0, failed: 0 };
    const ids = retryableNotes(notesNotSavedRef.current).filter((id) => !onlyControlId || id === onlyControlId);
    setControlSaveError(null);
    let saved = 0;
    let failed = 0;
    for (const id of ids) {
      const outcome = await saveControl(id, { implementationNotes: stateRef.current.controls[id]?.implementationNotes ?? '', updatedBy: currentUser.name });
      if (outcome === 'saved') saved++; else failed++;
      if (outcome === 'unreachable') break;
    }
    return { saved, failed };
  }, [canEdit, notesEditable, activeProgram?.archived, saveControl, currentUser.name]);

  // Action: Update Control Status with RBAC Check
  const updateControlStatus = useCallback((controlId: string, status: ControlStatus): ControlStatusDecision => {
    if (!canEdit) {
      alert('Read-Only access: You do not have permission to modify controls for this tenant.');
      return { allowed: true };
    }
    if (!notesEditable) {
      alert(NOTES_NOT_EDITABLE_MESSAGE);
      return { allowed: true };
    }
    // Met needs every objective Met or Not applicable (CMMC): a refusal changes and sends nothing, the caller shows the counts (#292)
    if (status === 'MET') {
      const decision = checkControlStatusWrite(controlId, status, statusesOf(stateRef.current.objectives), activeFramework);
      if (!decision.allowed) return decision;
    }

    // Worked out once from the current controls: the ledger entry and the save are made here, never inside the state updater
    const plan = planControlStatus(
      stateRef.current.controls, controlId, status,
      { tenantId: currentTenant.id, updatedBy: currentUser.name, timestamp: new Date().toISOString() }
    );

    // Sync to the server
    void saveControl(controlId, { status, updatedBy: currentUser.name });

    // Asynchronously append to the audit ledger
    recordAuditEvent({
      tenantId: currentTenant.id,
      metadata: auditMetadata,
      actorId: currentUser.id,
      actorEmail: currentUser.email,
      actorRole: currentUser.roles[currentTenant.id] || 'Operator',
      actionType: 'CONTROL_STATUS_UPDATED',
      targetEntity: controlId,
      previousState: plan.previousStatus,
      newState: status,
    }).catch(() => {});

    // Check if this action achieved 100% SPRS readiness
    const controlsAfter = { ...stateRef.current.controls, [controlId]: plan.next };
    const metAfter = Object.entries(controlsAfter).filter(
      ([id, c]) => id !== controlId ? c.status === 'MET' : status === 'MET'
    ).length;

    const totalRequired = FRAMEWORK_REGISTRY[activeFramework]?.totalControls || frameworkControls.length;
    if (metAfter === totalRequired && status === 'MET') {
      setTimeout(triggerSprsCelebration, 150);
    }

    setState(prev => applyControlNext(prev, controlId, plan.next));
    return { allowed: true };
  }, [canEdit, notesEditable, currentTenant.id, auditMetadata, currentUser.id, currentUser.email, currentUser.roles, currentUser.name, triggerSprsCelebration, activeFramework, frameworkControls, saveControl]);

  // Notes go to the server a moment after the last keystroke (or on blur / tab hide / unmount), one PUT per burst and one ledger entry
  // per PUT. Assigned in an effect, not in render: the flush on a tenant or program switch runs in the previous render's cleanup, and
  // must still send with the previous tenant's closure.
  useEffect(() => {
    sendNotesRef.current = (_key, d) => {
      // Notes may contain CUI and the ledger sits in localStorage: record a digest and length only, never text
      if (d.previous !== d.text) {
        // The program the text was typed in, which may no longer be the one on screen
        const auditMetadata = { programId: d.programId ?? null };
        Promise.all([describeNotesForLedger(d.previous), describeNotesForLedger(d.text)])
          .then(([previousState, newState]) => recordAuditEvent({
            tenantId: currentTenant.id,
            metadata: auditMetadata,
            actorId: currentUser.id,
            actorEmail: currentUser.email,
            actorRole: currentUser.roles[currentTenant.id] || 'Operator',
            actionType: 'CONTROL_NOTES_UPDATED',
            targetEntity: d.controlId,
            previousState,
            newState,
          }))
          .catch(() => {});
      }
      void saveControl(d.controlId, { implementationNotes: d.text, updatedBy: d.updatedBy }, { programId: d.programId, fromAutosave: true });
    };
  });

  const flushControlNotes = useCallback((controlId: string) => {
    notesAutosaveRef.current.flush(notesKey(programScope, controlId));
  }, [programScope]);

  // Action: Record a status chosen from a configuration-results suggestion (#103). Only ever called from a person's click on Apply and its
  // confirmation; the suggestion itself is never written. The save carries the control's stamp, so a status someone else saved since is
  // refused (409) instead of overwritten. Nothing is shown as saved before the server says so; the ledger gets the id and statuses only.
  const decideControlStatus = useCallback(async (controlId: string, status: ControlStatus): Promise<ControlDecisionOutcome> => {
    if (!canEdit) return 'read_only';
    if (activeProgram?.archived) return 'archived';
    if (!notesEditable) return 'not_loaded';
    // A Met the control's objectives do not support is not sent (#292)
    if (!checkControlStatusWrite(controlId, status, statusesOf(stateRef.current.objectives), activeFramework).allowed) return 'objectives_not_met';
    const scope = programScope;
    const outcome = await saveControl(controlId, { status, updatedBy: currentUser.name }, { checkStale: true, quiet: true });
    if (outcome !== 'saved') return outcome;
    if (programScopeRef.current !== scope) return 'saved';
    const plan = planControlStatus(
      stateRef.current.controls, controlId, status,
      { tenantId: currentTenant.id, updatedBy: currentUser.name, timestamp: new Date().toISOString() }
    );
    recordAuditEvent({
      tenantId: currentTenant.id,
      metadata: auditMetadata,
      actorId: currentUser.id,
      actorEmail: currentUser.email,
      actorRole: currentUser.roles[currentTenant.id] || 'Operator',
      actionType: 'CONTROL_STATUS_UPDATED',
      targetEntity: controlId,
      previousState: plan.previousStatus,
      newState: status,
    }).catch(() => {});
    setState(prev => (programScopeKey(prev.tenantId, prev.programId) === scope ? applyControlNext(prev, controlId, plan.next) : prev));
    return 'saved';
  }, [canEdit, activeProgram?.archived, notesEditable, programScope, saveControl, activeFramework, currentTenant.id, currentUser.id, currentUser.email, currentUser.roles, currentUser.name, auditMetadata]);

  // Leaving the program or the page sends what is typed; a tab that is hidden sends it too (it may never come back)
  useEffect(() => () => { notesAutosaveRef.current.flushAll(); }, [currentTenant.id, programScope]);
  // The idle lock (#163) ends the server session: typed notes are sent first, and the lock waits for them (it gives up after 3 s)
  useEffect(() => registerBeforeLock('notes', async () => {
    notesAutosaveRef.current.flushAll();
    const giveUpAt = Date.now() + 5000;
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    while (saveChainRef.current.active() > 0 && Date.now() < giveUpAt) {
      await new Promise<void>((resolve) => setTimeout(resolve, 50));
    }
  }), []);
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') notesAutosaveRef.current.flushAll();
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (notesAutosaveRef.current.size() > 0 || saveChainRef.current.active() > 0 || staleNotesRef.current.size > 0) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, []);

  // Action: Update Control Notes with RBAC Check
  const updateControlNotes = useCallback((controlId: string, notes: string) => {
    if (!canEdit) {
      alert('Read-Only access: You do not have permission to modify narratives for this tenant.');
      return;
    }
    if (!notesEditable) {
      alert(NOTES_NOT_EDITABLE_MESSAGE);
      return;
    }

    // Sync to the server a moment after the last keystroke (a burst of typing is one save)
    notesAutosaveRef.current.push(notesKey(programScope, controlId), {
      controlId,
      programId,
      updatedBy: currentUser.name,
      previous: stateRef.current.controls[controlId]?.implementationNotes ?? '',
      text: notes,
    });

    setState(prev => {
      const current = prev.controls[controlId] || {
        id: controlId,
        tenantId: currentTenant.id,
        status: 'NOT_STARTED',
        implementationNotes: '',
        responsibleRole: 'IT / Security Lead',
        lastUpdated: new Date().toISOString(),
        tags: [],
      };

      return {
        ...prev,
        controls: {
          ...prev.controls,
          [controlId]: {
            ...current,
            implementationNotes: notes,
            lastUpdated: new Date().toISOString(),
            updatedBy: currentUser.name,
          },
        },
      };
    });
  }, [canEdit, notesEditable, currentTenant.id, programScope, programId, currentUser.name]);

  // Action: Update Control Role with RBAC Check
  const updateControlRole = useCallback((controlId: string, role: string) => {
    if (!canEdit) return;
    if (!notesEditable) {
      alert(NOTES_NOT_EDITABLE_MESSAGE);
      return;
    }

    const plan = planControlRole(
      stateRef.current.controls, controlId, role,
      { tenantId: currentTenant.id, updatedBy: currentUser.name, timestamp: new Date().toISOString() }
    );

    // Sync to the server (the audited writer records the change)
    void saveControl(controlId, { responsibleRole: role, updatedBy: currentUser.name });

    recordAuditEvent({
      tenantId: currentTenant.id,
      metadata: auditMetadata,
      actorId: currentUser.id,
      actorEmail: currentUser.email,
      actorRole: currentUser.roles[currentTenant.id] || 'Operator',
      actionType: 'CONTROL_ROLE_UPDATED',
      targetEntity: controlId,
      previousState: plan.previousRole,
      newState: role,
    }).catch(() => {});

    setState(prev => applyControlNext(prev, controlId, plan.next));
  }, [canEdit, notesEditable, currentTenant.id, auditMetadata, currentUser.id, currentUser.email, currentUser.roles, currentUser.name, saveControl]);

  // Action: Apply Starter Template
  const applyStarterTemplate = useCallback((controlId: string, narrative: string) => {
    if (!canEdit) {
      alert('Read-Only access: You do not have permission to apply templates.');
      return;
    }
    if (!notesEditable) {
      alert(NOTES_NOT_EDITABLE_MESSAGE);
      return;
    }

    const plan = planStarterTemplate(
      stateRef.current.controls, controlId, narrative,
      { tenantId: currentTenant.id, updatedBy: currentUser.name, timestamp: new Date().toISOString() }
    );

    recordAuditEvent({
      tenantId: currentTenant.id,
      metadata: auditMetadata,
      actorId: currentUser.id,
      actorEmail: currentUser.email,
      actorRole: currentUser.roles[currentTenant.id] || 'Operator',
      actionType: 'TEMPLATE_APPLIED',
      targetEntity: controlId,
      newState: plan.auditNewState,
    }).catch(() => {});

    // Save through the audited server writer; only the fields that change
    void saveControl(controlId, plan.serverUpdate);

    setState(prev => applyControlNext(prev, controlId, plan.next));
  }, [canEdit, notesEditable, currentTenant.id, auditMetadata, currentUser.id, currentUser.email, currentUser.roles, currentUser.name, saveControl]);

  // Action: Bulk Apply STIG Policy Narratives across mapped controls
  const bulkApplyStigNarratives = useCallback((narratives: Record<string, string>): number => {
    if (!canEdit) {
      alert('Read-Only access: You do not have permission to modify narratives for this tenant.');
      return 0;
    }
    if (!notesEditable) {
      alert(NOTES_NOT_EDITABLE_MESSAGE);
      return 0;
    }

    // Computed once from the state on screen, outside the updater: StrictMode runs updaters twice and React may defer them (#79)
    const changes = planStigNarratives(stateRef.current.controls, narratives, { tenantId: currentTenant.id, updatedBy: currentUser.name, timestamp: new Date().toISOString() });
    if (changes.length === 0) return 0;
    for (const c of changes) void saveControl(c.id, c.serverUpdate);
    setState(prev => {
      const controls = { ...prev.controls };
      for (const c of changes) controls[c.id] = c.next;
      return { ...prev, controls };
    });
    return changes.length;
  }, [canEdit, notesEditable, currentTenant.id, currentUser.name, saveControl]);

  // -------------------------------------------------------------------------
  // NIST SP 800-171A Objective-Level Evaluation & Rollup Engine
  // -------------------------------------------------------------------------

  // The SP 800-53A objectives (1.3 MB) are fetched only once an SP 800-53 program is open
  const [nistObjectivesReady, setNistObjectivesReady] = useState(hasNist80053Objectives());
  useEffect(() => {
    if (nistObjectivesReady || (activeFramework !== 'NIST_800_53_REV5' && activeFramework !== 'nist-800-53-r5')) return;
    let alive = true;
    loadNist80053Objectives().then(() => alive && setNistObjectivesReady(true)).catch(() => {});
    return () => {
      alive = false;
    };
  }, [activeFramework, nistObjectivesReady]);

  const getObjectivesForControl = useCallback((controlId: string): AssessmentObjective[] => {
    const ctrl = frameworkControls.find(c => c.id === controlId) || findControlDefinition(controlId);
    return getControlObjectives(
      controlId,
      ctrl?.title,
      ctrl?.assessmentObjectives,
      state.objectives,
      activeFramework
    );
  }, [frameworkControls, state.objectives, nistObjectivesReady, activeFramework]);

  const recalculateControlStatusFromObjectives = useCallback((controlId: string): ControlStatus => {
    const objectives = getObjectivesForControl(controlId);
    if (!objectives || objectives.length === 0) return 'NOT_STARTED';
    const rollup = calculateControlRollup(objectives);
    return rollup.calculatedStatus;
  }, [getObjectivesForControl]);

  // -------------------------------------------------------------------------
  // Objectives held by the server. A server-backed tenant's objective status, narrative and evidence links live on the server (Tenant Owner, Admin and
  // MSP Admin write, everybody reads); this browser keeps only status, evidence links and times for offline reading. Every writer updates the
  // screen at once and saves through the audited server call: a failed save is reported and rolled back. A browser-only tenant keeps
  // everything in its own cache.
  // -------------------------------------------------------------------------
  const liveObjectivesRef = useRef(liveObjectives);
  liveObjectivesRef.current = liveObjectives;
  // The scope whose cache holds narratives that are not on the server and that this user cannot move (viewer / assessor)
  const [needOwnerScope, setNeedOwnerScope] = useState<string | null>(null);
  const objectivesNeedOwner = Boolean(currentTenant.serverBacked) && needOwnerScope === programScope;
  const objectivesReady = !currentTenant.serverBacked || (Boolean(liveObjectives) && liveScopeKey === programScope && stateScope === programScope && !objectivesNeedOwner);
  // The scope an upload is running for: one upload at a time
  const migratingScope = useRef<string | null>(null);

  const isKnownControl = useCallback((controlId: string) => Boolean(findControlDefinition(controlId)), []);

  /** The catalog objective for an id the cache does not hold yet (the server's record is laid over it). */
  const seedObjective = useCallback((objectiveId: string, controlId: string): AssessmentObjective | undefined => {
    const ctrl = frameworkControls.find(c => c.id === controlId) || findControlDefinition(controlId);
    return getControlObjectives(controlId, ctrl?.title, ctrl?.assessmentObjectives, undefined, activeFramework).find(o => o.id === objectiveId);
  }, [frameworkControls, activeFramework]);

  // Merge the server's objectives into the state, only for the scope on screen and only into a state of that scope. The server's
  // narratives reach the state only once the marker is set (or is set in the same step because nothing is left to upload): before that
  // the cache is the only copy of its narratives, and the cache would keep the server's too. Cached objectives that are not on the
  // server yet are uploaded first (write roles), or left alone with a notice (everybody else).
  useEffect(() => {
    if (!currentTenant.serverBacked || !liveObjectives || liveScopeKey !== programScope || stateScope !== programScope) return;
    const reconcileOptions = { canWrite: canEdit, now: new Date().toISOString(), seedFor: seedObjective, isKnownControl };
    const { outcome } = reconcileObjectives(stateRef.current, liveObjectives, reconcileOptions);
    if (outcome === 'blocked') {
      setNeedOwnerScope(programScope);
      return;
    }
    setNeedOwnerScope(null);
    if (outcome === 'merged' || outcome === 'marked') {
      setState(prev => (programScopeKey(prev.tenantId, prev.programId) !== programScope ? prev : reconcileObjectives(prev, liveObjectives, reconcileOptions).state));
      return;
    }

    // Upload what this browser holds. Nothing is stripped unless every chunk went through: a failure leaves the cache as it is and
    // the next load tries again.
    if (migratingScope.current === programScope) return;
    migratingScope.current = programScope;
    const selection = objectivesToUpload(stateRef.current.objectives, isKnownControl);
    void (async () => {
      try {
        const { results, records } = await importLiveObjectives(selection.items);
        setState(prev => (programScopeKey(prev.tenantId, prev.programId) !== programScope ? prev : applyImportResult(prev, results, new Date().toISOString(), selection.unsendable, records)));
      } catch {
        // network or server failure: keep everything, retry on the next load
      } finally {
        if (migratingScope.current === programScope) migratingScope.current = null;
      }
    })();
  }, [currentTenant.serverBacked, liveObjectives, liveScopeKey, programScope, stateScope, state.objectivesMigratedAt, canEdit, seedObjective, isKnownControl, importLiveObjectives]);

  // A browser-only tenant's stack cascade (raised by TenantContext.updateStackProfile): fills the empty narratives of this program's objectives
  useEffect(() => {
    if (currentTenant.serverBacked) return;
    const onCascade = (e: Event) => {
      const detail = (e as CustomEvent<ObjectiveCascadeDetail>).detail;
      if (!detail || detail.scope !== programScope || !canEdit) return;
      const current = stateRef.current.objectives || {};
      const items = stackCascadeFill(frameworkControls.map(c => c.id), detail.profile, id => current[id]?.implementationNarrative ?? '', activeFramework);
      if (items.length === 0) return;
      const now = new Date().toISOString();
      setState(prev => {
        if (programScopeKey(prev.tenantId, prev.programId) !== programScope) return prev;
        const objectives = { ...(prev.objectives || {}) };
        for (const item of items) {
          if ((objectives[item.objectiveId]?.implementationNarrative || '').trim() !== '') continue;
          const base = objectives[item.objectiveId] ?? seedObjective(item.objectiveId, item.controlId);
          if (!base) continue;
          objectives[item.objectiveId] = { ...base, implementationNarrative: item.narrative ?? '', lastUpdated: now, updatedBy: 'Enclave Stack Auto-Cascade' };
        }
        return { ...prev, objectives };
      });
    };
    window.addEventListener(OBJECTIVE_CASCADE_EVENT, onCascade);
    return () => window.removeEventListener(OBJECTIVE_CASCADE_EVENT, onCascade);
  }, [currentTenant.serverBacked, programScope, canEdit, frameworkControls, seedObjective, activeFramework]);

  /** True (after telling the user) when objectives cannot be changed right now: read-only role, or a server-backed tenant whose data is not loaded. */
  const objectiveWriteBlocked = useCallback((what: 'objectives' | 'narratives'): boolean => {
    if (!canEdit) {
      alert(`Read-Only access: You do not have permission to modify ${what} for this tenant.`);
      return true;
    }
    if (!notesEditable) {
      alert(NOTES_NOT_EDITABLE_MESSAGE);
      return true;
    }
    return false;
  }, [canEdit, notesEditable]);

  /** The state the writers start from, or null while it is not the one on screen (a program switch is settling). */
  const writableState = useCallback((): AssessmentState | null => {
    const s = stateRef.current;
    return programScopeKey(s.tenantId, s.programId) === programScope ? s : null;
  }, [programScope]);

  /** The cached objectives of a control and the catalog objectives over them. */
  const objectivesOf = useCallback((s: AssessmentState, controlId: string): AssessmentObjective[] => {
    const ctrl = frameworkControls.find(c => c.id === controlId) || findControlDefinition(controlId);
    return getControlObjectives(controlId, ctrl?.title, ctrl?.assessmentObjectives, s.objectives || {}, activeFramework);
  }, [frameworkControls, activeFramework]);

  // Narratives may contain CUI and the ledger sits in localStorage: record a digest and length only, never text
  const recordObjectiveNarrativeChange = useCallback((objectiveId: string, previous: string, next: string) => {
    if (previous === next) return;
    Promise.all([describeNotesForLedger(previous), describeNotesForLedger(next)])
      .then(([previousState, newState]) => recordAuditEvent({
        tenantId: currentTenant.id,
        metadata: auditMetadata,
        actorId: currentUser.id,
        actorEmail: currentUser.email,
        actorRole: currentUser.roles[currentTenant.id] || 'Operator',
        actionType: 'OBJECTIVE_NARRATIVE_UPDATED',
        targetEntity: objectiveId,
        previousState,
        newState,
      }))
      .catch(() => {});
  }, [currentTenant.id, auditMetadata, currentUser.id, currentUser.email, currentUser.roles]);

  /** After a failed save: shows the server's records again for these ids. Only once the cache holds no narrative that has not been uploaded. */
  const revertObjectives = useCallback((ids: string[], scope: string) => {
    const live = liveObjectivesRef.current;
    setState(prev => {
      if (!prev.objectivesMigratedAt || programScopeKey(prev.tenantId, prev.programId) !== scope) return prev;
      const objectives = { ...(prev.objectives || {}) };
      const serverSubset: Record<string, ObjectiveRecord> = {};
      for (const id of ids) {
        const record = live?.[id];
        if (record) serverSubset[id] = record;
        else delete objectives[id];
      }
      return { ...prev, objectives: mergeServerObjectives(objectives, serverSubset, { seedFor: seedObjective, pending: prev.objectivesPendingReview }) };
    });
  }, [seedObjective]);

  /**
   * Saves objectives to the server (server-backed tenants), and optionally the rolled-up control change with them. The objective call starts
   * now and the control call follows once the objectives are saved (the server refuses a Met control whose objectives are not all Met, #292);
   * both belong to the program on screen at the click. Resolves true when the objectives were saved (or there was nothing to send).
   */
  const saveObjectives = useCallback((inputs: Array<ObjectiveInput & { checkStale?: boolean }>, control?: { id: string; update: Partial<ControlState> }): Promise<boolean> => {
    if (inputs.length === 0) return Promise.resolve(true);
    const token = ++objectiveSaveSeqRef.current;
    if (!currentTenant.serverBacked) {
      setObjectiveSaves(m => settleObjectiveSaves(markObjectiveSaves(m, inputs, token), inputs, token, { state: 'saved', at: new Date().toISOString() }));
      return Promise.resolve(true);
    }
    const scope = programScope;
    // A queued save goes to the program it was made in, even if another is opened before it runs
    const program = programId ?? null;
    // A single objective's saves go out one at a time, each carrying the stamp the previous answer returned (the server refuses a
    // narrative save made against an older stamp, so back-to-back edits must not reuse the one read at call time)
    const objectiveSave = inputs.length === 1
      ? objectiveSavesRef.current.run(
        notesKey(scope, inputs[0].objectiveId),
        () => liveObjectivesRef.current?.[inputs[0].objectiveId]?.updatedAt ?? null,
        expected => updateLiveObjective(
          inputs[0].objectiveId,
          inputs[0].controlId,
          { status: inputs[0].status, narrative: inputs[0].narrative, linkedEvidenceIds: inputs[0].linkedEvidenceIds, ...(inputs[0].responsibility !== undefined ? { responsibility: inputs[0].responsibility } : {}), ...(inputs[0].providerVendorId !== undefined ? { providerVendorId: inputs[0].providerVendorId } : {}), ...(inputs[0].checkStale ? { expectedUpdatedAt: expected ?? null } : {}) },
          program
        )
      )
      : updateLiveObjectivesBulk(inputs);
    // The per-objective marker: saving now, saved or failed when the server answers (only in the program it was made in)
    setObjectiveSaves(m => markObjectiveSaves(m, inputs, token));
    void objectiveSave.then(
      () => { if (programScopeRef.current === scope) setObjectiveSaves(m => settleObjectiveSaves(m, inputs, token, { state: 'saved', at: new Date().toISOString() })); },
      (err: unknown) => { if (programScopeRef.current === scope) setObjectiveSaves(m => settleObjectiveSaves(m, inputs, token, { state: 'failed', reason: objectiveSaveFailureOf(err) })); },
    );
    // The control part reports its own failure (saveControl never rejects), apart from the objective part
    // A status rolled up from objectives the server never got is not sent (the screen is rolled back below); notes or a role in the same update still go
    if (control) {
      void objectiveSave.then(
        () => saveControl(control.id, control.update),
        () => {
          const { status, ...rest } = control.update;
          if (status !== undefined) revertLocalControlStatus(control.id, status, scope);
          return Object.keys(rest).some(k => k !== 'updatedBy') ? saveControl(control.id, rest) : undefined;
        }
      );
    }
    void objectiveSave.catch((err: unknown) => {
      // A 401 means the session has ended: the sign-in screen says so, and an alert here would come after the sign-out
      // A stale write (someone else saved this objective first) is a notice, not an alert; the text stays on screen (nothing to revert to)
      if (isStaleWriteError(err)) {
        setControlSaveError(p => coalesceSaveFailure(p, staleWriteMessage('objective', cmmcGuideObjectiveId(inputs[0].objectiveId, activeFramework))));
        return;
      }
      if (!(err instanceof ApiError && err.status === 401)) {
        setControlSaveError(p => coalesceSaveFailure(p, objectiveNotSavedNotice(inputs.length)));
      }
      revertObjectives(inputs.map(i => i.objectiveId), scope);
    });
    return objectiveSave.then(() => true, () => false);
  }, [currentTenant.serverBacked, programScope, programId, updateLiveObjective, updateLiveObjectivesBulk, saveControl, revertObjectives, revertLocalControlStatus, activeFramework]);

  // Review of a conflict the one-time upload found: the id keeps its cached narrative until the user picks a text
  // Ids whose cached narrative is empty or equal to the server's need no decision: they are dropped (this heals caches from older builds)
  useEffect(() => {
    if (!currentTenant.serverBacked || !liveObjectives || liveScopeKey !== programScope || stateScope !== programScope) return;
    if (!stateRef.current.objectivesPendingReview?.length) return;
    setState(prev => (programScopeKey(prev.tenantId, prev.programId) !== programScope ? prev : pruneResolvedReviews(prev, liveObjectives)));
  }, [currentTenant.serverBacked, liveObjectives, liveScopeKey, programScope, stateScope, state.objectivesPendingReview]);
  const objectivePendingReview = useMemo(
    () => (canEdit && currentTenant.serverBacked && stateScope === programScope ? state.objectivesPendingReview ?? [] : []),
    [canEdit, currentTenant.serverBacked, stateScope, programScope, state.objectivesPendingReview]
  );
  const serverObjectiveNarrative = useCallback((objectiveId: string): string => liveObjectives?.[objectiveId]?.narrative ?? '', [liveObjectives]);

  const resolveObjectiveConflict = useCallback(async (objectiveId: string, choice: 'browser' | 'server'): Promise<void> => {
    if (!canEdit) throw new Error('Read-only access: only a Tenant Owner or Admin can resolve this.');
    const s = writableState();
    if (!s) throw new Error('The program on screen changed; open it again.');
    const serverText = liveObjectivesRef.current?.[objectiveId]?.narrative ?? '';
    if (choice === 'browser') {
      const controlId = controlIdOfObjective(objectiveId);
      if (controlId === null) throw new Error('This objective id is not valid, so its text cannot be saved to the server.');
      const browserText = s.objectives?.[objectiveId]?.implementationNarrative ?? '';
      if (browserText.trim() === '') throw new Error('This browser has no text for this objective, so there is nothing to save.');
      // Only the narrative is sent: a stale cached status or evidence list must never overwrite the server's
      await updateLiveObjective(objectiveId, controlId, { narrative: browserText });
      recordObjectiveNarrativeChange(objectiveId, serverText, browserText);
    }
    setState(prev => (programScopeKey(prev.tenantId, prev.programId) !== programScope ? prev : resolveConflict(prev, objectiveId, choice, serverText)));
  }, [canEdit, writableState, programScope, updateLiveObjective, recordObjectiveNarrativeChange]);

  const updateObjectiveStatus = useCallback((objectiveId: string, status: ObjectiveStatus, narrative?: string) => {
    if (objectiveWriteBlocked('objectives')) return;
    const s = writableState();
    if (!s) return;

    const match = objectiveId.match(/^(.+?)\[([a-z0-9]+)\]$/i);
    const controlId = match ? match[1] : objectiveId;

    const baseObjectives = objectivesOf(s, controlId);
    const target = baseObjectives.find(o => o.id === objectiveId) || {
      id: objectiveId,
      controlId,
      letter: match ? match[2] : 'a',
      text: 'Objective determination',
      status,
      prefilledTemplate: '',
      implementationNarrative: '',
      linkedEvidenceIds: [],
      isAutoVerifiedByTelemetry: false,
    };

    const now = new Date().toISOString();
    const updatedObjective: AssessmentObjective = {
      ...target,
      status,
      ...(narrative !== undefined ? { implementationNarrative: narrative } : {}),
      lastUpdated: now,
      updatedBy: currentUser.name,
    };

    // Recalculate control status according to rollup spec:
    const allObjs = baseObjectives.map(o => o.id === objectiveId ? updatedObjective : o);
    const rollup = calculateControlRollup(allObjs);
    const rolledStatus: ControlStatus = rollup.calculatedStatus;

    const currentCtrl = s.controls[controlId] || {
      id: controlId,
      tenantId: currentTenant.id,
      status: 'NOT_STARTED',
      implementationNotes: '',
      responsibleRole: 'IT / Security Lead',
      lastUpdated: now,
      tags: [],
    };

    setState(prev => ({
      ...prev,
      objectives: {
        ...(prev.objectives || {}),
        [objectiveId]: updatedObjective,
      },
      controls: {
        ...prev.controls,
        [controlId]: {
          ...(prev.controls[controlId] || currentCtrl),
          status: rolledStatus,
          lastUpdated: now,
          updatedBy: currentUser.name,
        },
      },
    }));

    // Digest and length only: the reason is never logged
    if (narrative !== undefined) recordObjectiveNarrativeChange(objectiveId, target.implementationNarrative || '', narrative);

    if (rolledStatus === 'MET') {
      const metAfter = Object.entries(s.controls).filter(([id, c]) => id !== controlId && c.status === 'MET').length + 1;
      const totalRequired = FRAMEWORK_REGISTRY[activeFramework]?.totalControls || frameworkControls.length;
      if (metAfter === totalRequired) {
        setTimeout(triggerSprsCelebration, 150);
      }
    }

    // Save: the objective, and the rolled-up control status when it changed (otherwise the next live merge reverts it)
    if (currentTenant.serverBacked) {
      // The control's status goes out only after its objective is saved (the server checks Met against the saved objectives, #292)
      // A reason sent with the status is a narrative save: the server refuses it when someone else changed this objective first
      const sent = saveObjectives([narrative !== undefined ? { objectiveId, controlId, status, narrative, checkStale: true } : { objectiveId, controlId, status }]);
      if (rolledStatus !== currentCtrl.status) {
        const scope = programScope;
        void sent.then(ok => {
          if (ok) void saveControl(controlId, { status: rolledStatus, updatedBy: currentUser.name });
          else revertLocalControlStatus(controlId, rolledStatus, scope);
        });
      }
    }

    recordAuditEvent({
      tenantId: currentTenant.id,
      metadata: auditMetadata,
      actorId: currentUser.id,
      actorEmail: currentUser.email,
      actorRole: currentUser.roles[currentTenant.id] || 'Operator',
      actionType: 'CONTROL_STATUS_UPDATED',
      targetEntity: objectiveId,
      // Both sides are the control's status (the objective click rolls up into it)
      previousState: currentCtrl.status,
      newState: rolledStatus,
    }).catch(() => {});
  }, [objectiveWriteBlocked, writableState, objectivesOf, frameworkControls, currentUser, currentTenant.id, currentTenant.serverBacked, auditMetadata, activeFramework, triggerSprsCelebration, saveObjectives, saveControl, revertLocalControlStatus, programScope, recordObjectiveNarrativeChange]);

  // A label only (#252): who implements the objective. It never changes a status, a roll-up or a control, so there is no rollup, no control update and no control save
  const updateObjectiveResponsibility = useCallback((objectiveId: string, responsibility: ObjectiveResponsibility, providerVendorId: string | null) => {
    if (objectiveWriteBlocked('objectives')) return;
    const s = writableState();
    if (!s) return;

    const match = objectiveId.match(/^(.+?)\[([a-z0-9]+)\]$/i);
    const controlId = match ? match[1] : objectiveId;

    const target = objectivesOf(s, controlId).find(o => o.id === objectiveId) || {
      id: objectiveId,
      controlId,
      letter: match ? match[2] : 'a',
      text: 'Objective determination',
      status: 'NOT_STARTED' as ObjectiveStatus,
      prefilledTemplate: '',
      implementationNarrative: '',
      linkedEvidenceIds: [],
      isAutoVerifiedByTelemetry: false,
    };
    const provider = responsibility === 'OWN' ? null : providerVendorId;
    const previous = responsibilityOf(target);
    if (previous === responsibility && (target.providerVendorId ?? null) === provider) return;

    const updatedObjective: AssessmentObjective = {
      ...target,
      responsibility,
      providerVendorId: provider,
      lastUpdated: new Date().toISOString(),
      updatedBy: currentUser.name,
    };
    setState(prev => ({
      ...prev,
      objectives: {
        ...(prev.objectives || {}),
        [objectiveId]: updatedObjective,
      },
    }));

    // No status and no narrative: a failed save is never retried with a status the person did not choose
    if (currentTenant.serverBacked) void saveObjectives([{ objectiveId, controlId, responsibility, providerVendorId: provider }]);

    // The enum values only: never a vendor name or id
    recordAuditEvent({
      tenantId: currentTenant.id,
      metadata: auditMetadata,
      actorId: currentUser.id,
      actorEmail: currentUser.email,
      actorRole: currentUser.roles[currentTenant.id] || 'Operator',
      actionType: 'OBJECTIVE_RESPONSIBILITY_UPDATED',
      targetEntity: objectiveId,
      previousState: previous,
      newState: responsibility,
    }).catch(() => {});
  }, [objectiveWriteBlocked, writableState, objectivesOf, currentUser, currentTenant.id, currentTenant.serverBacked, auditMetadata, saveObjectives]);

  const updateObjectiveNarrative = useCallback((objectiveId: string, narrative: string) => {
    if (objectiveWriteBlocked('narratives')) return;
    const s = writableState();
    if (!s) return;

    const match = objectiveId.match(/^(.+?)\[([a-z0-9]+)\]$/i);
    const controlId = match ? match[1] : objectiveId;

    const target = objectivesOf(s, controlId).find(o => o.id === objectiveId);
    if (!target) return;
    const previous = target.implementationNarrative || '';
    if (previous === narrative) return;

    const updatedObjective: AssessmentObjective = {
      ...target,
      implementationNarrative: narrative,
      lastUpdated: new Date().toISOString(),
      updatedBy: currentUser.name,
    };

    setState(prev => ({
      ...prev,
      objectives: {
        ...(prev.objectives || {}),
        [objectiveId]: updatedObjective,
      },
    }));
    recordObjectiveNarrativeChange(objectiveId, previous, narrative);
    // The server refuses the save when someone else changed this objective since this browser read it (null: no record existed yet)
    saveObjectives([{ objectiveId, controlId, narrative, checkStale: true }]);
  }, [objectiveWriteBlocked, writableState, objectivesOf, currentUser, recordObjectiveNarrativeChange, saveObjectives]);

  const applyObjectivePrefilledNarrative = useCallback((objectiveId: string) => {
    if (objectiveWriteBlocked('narratives')) return;
    const s = writableState();
    if (!s) return;

    const match = objectiveId.match(/^(.+?)\[([a-z0-9]+)\]$/i);
    const controlId = match ? match[1] : objectiveId;

    const baseObjectives = objectivesOf(s, controlId);
    const target = baseObjectives.find(o => o.id === objectiveId);
    if (!target) return;
    // The generic wording is not an implementation statement: it is never written (#282)
    if (!hasWrittenTemplate(controlId, target.letter, activeFramework)) return;

    const now = new Date().toISOString();
    const confirmedNarrative = target.prefilledTemplate;
    // A template is sample wording: the objective goes to In progress for the user to review and mark MET; MET and N/A are kept
    const nextStatus: ObjectiveStatus = target.status === 'MET' || target.status === 'NOT_APPLICABLE' ? target.status : 'IN_PROGRESS';
    const updatedObjective: AssessmentObjective = {
      ...target,
      implementationNarrative: confirmedNarrative,
      status: nextStatus,
      lastUpdated: now,
      updatedBy: currentUser.name,
    };

    const allObjs = baseObjectives.map(o => o.id === objectiveId ? updatedObjective : o);
    const total = allObjs.length;
    let metOrNaCount = 0;
    let hasNotMet = false;
    for (const obj of allObjs) {
      if (obj.status === 'NOT_MET') hasNotMet = true;
      if (obj.status === 'MET' || obj.status === 'NOT_APPLICABLE') metOrNaCount++;
    }

    const rolledStatus: ControlStatus = hasNotMet
      ? 'NOT_MET'
      : metOrNaCount === total && total > 0
      ? 'MET'
      : 'IN_PROGRESS';

    const currentCtrl = s.controls[controlId] || {
      id: controlId,
      tenantId: currentTenant.id,
      status: 'NOT_STARTED',
      implementationNotes: '',
      responsibleRole: 'IT / Security Lead',
      lastUpdated: now,
      tags: [],
    };

    // Where the SSP prints the objective narratives itself (CMMC), the template is written once, to the narrative: the notes are left alone
    const writesNotes = !objectiveNarrativesInSsp(controlId, activeFramework);
    let combinedNotes = currentCtrl.implementationNotes || '';
    const sectionHeader = `[Objective ${target.letter.toUpperCase()} - ${target.text}]:\n${confirmedNarrative}`;
    if (writesNotes && !combinedNotes.includes(confirmedNarrative)) {
      combinedNotes = combinedNotes ? `${combinedNotes}\n\n${sectionHeader}` : sectionHeader;
    }

    setState(prev => ({
      ...prev,
      objectives: {
        ...(prev.objectives || {}),
        [objectiveId]: updatedObjective,
      },
      controls: {
        ...prev.controls,
        [controlId]: {
          ...(prev.controls[controlId] || currentCtrl),
          status: rolledStatus,
          implementationNotes: combinedNotes,
          lastUpdated: now,
          updatedBy: currentUser.name,
        },
      },
    }));
    recordObjectiveNarrativeChange(objectiveId, target.implementationNarrative || '', confirmedNarrative);

    // Save through the audited server writers; only the control fields that change
    const controlUpdate: Partial<ControlState> = { updatedBy: currentUser.name };
    if (combinedNotes !== (currentCtrl.implementationNotes || '')) controlUpdate.implementationNotes = combinedNotes;
    if (rolledStatus !== currentCtrl.status) controlUpdate.status = rolledStatus;
    const controlChanged = controlUpdate.implementationNotes !== undefined || controlUpdate.status !== undefined;
    saveObjectives(
      [{ objectiveId, controlId, status: nextStatus, narrative: confirmedNarrative }],
      controlChanged ? { id: controlId, update: controlUpdate } : undefined
    );
  }, [objectiveWriteBlocked, writableState, objectivesOf, currentUser, currentTenant.id, activeFramework, recordObjectiveNarrativeChange, saveObjectives]);

  const applyAllObjectiveTemplatesForControl = useCallback((controlId: string) => {
    if (objectiveWriteBlocked('narratives')) return;
    const s = writableState();
    if (!s) return;

    const now = new Date().toISOString();
    const baseObjectives = objectivesOf(s, controlId);
    const nextObjectives = { ...(s.objectives || {}) };
    const narrativeSections: string[] = [];
    const inputs: ObjectiveInput[] = [];

    // Only an objective with a hand-written template is filled; one with only the generic wording is left as it is (#282)
    const templated = baseObjectives.filter(obj => hasWrittenTemplate(controlId, obj.letter, activeFramework));
    if (templated.length === 0) return;

    templated.forEach(obj => {
      const narrative = obj.prefilledTemplate;
      // A template is sample wording: In progress for the user to review and mark MET; MET and N/A are kept
      const nextStatus: ObjectiveStatus = obj.status === 'MET' || obj.status === 'NOT_APPLICABLE' ? obj.status : 'IN_PROGRESS';
      nextObjectives[obj.id] = {
        ...obj,
        status: nextStatus,
        implementationNarrative: narrative,
        lastUpdated: now,
        updatedBy: currentUser.name,
      };
      narrativeSections.push(`[Objective ${obj.letter.toUpperCase()} - ${obj.text}]:\n${narrative}`);
      inputs.push({ objectiveId: obj.id, controlId, status: nextStatus, narrative });
      recordObjectiveNarrativeChange(obj.id, obj.implementationNarrative || '', narrative);
    });

    const currentCtrl = s.controls[controlId] || {
      id: controlId,
      tenantId: currentTenant.id,
      status: 'NOT_STARTED',
      implementationNotes: '',
      responsibleRole: 'IT / Security Lead',
      lastUpdated: now,
      tags: [],
    };

    // Where the SSP prints the objective narratives itself (CMMC), the templates are written once, to the narratives: the notes are left alone
    const writesNotes = !objectiveNarrativesInSsp(controlId, activeFramework);
    const newNotes = writesNotes ? narrativeSections.join('\n\n') : (currentCtrl.implementationNotes || '');
    // The control rolls up from all its objectives: one already NOT_MET, or one left without a template, keeps it from MET
    const rolledStatus: ControlStatus = calculateControlRollup(baseObjectives.map(o => nextObjectives[o.id] ?? o)).calculatedStatus;
    setState(prev => ({
      ...prev,
      objectives: { ...(prev.objectives || {}), ...nextObjectives },
      controls: {
        ...prev.controls,
        [controlId]: {
          ...(prev.controls[controlId] || currentCtrl),
          status: rolledStatus,
          implementationNotes: newNotes,
          lastUpdated: now,
          updatedBy: currentUser.name,
        },
      },
    }));

    // Save through the audited server writers: one bulk write for the objectives, and the control only for the fields that change
    const controlUpdate: Partial<ControlState> = { updatedBy: currentUser.name };
    if (newNotes !== (currentCtrl.implementationNotes || '')) controlUpdate.implementationNotes = newNotes;
    if (rolledStatus !== currentCtrl.status) controlUpdate.status = rolledStatus;
    const controlChanged = controlUpdate.implementationNotes !== undefined || controlUpdate.status !== undefined;
    saveObjectives(inputs, controlChanged ? { id: controlId, update: controlUpdate } : undefined);
  }, [objectiveWriteBlocked, writableState, objectivesOf, currentUser, currentTenant.id, activeFramework, recordObjectiveNarrativeChange, saveObjectives]);

  const linkEvidenceToObjective = useCallback((objectiveId: string, evidenceId: string) => {
    if (objectiveWriteBlocked('objectives')) return;
    const s = writableState();
    if (!s) return;

    const match = objectiveId.match(/^(.+?)\[([a-z0-9]+)\]$/i);
    const controlId = match ? match[1] : objectiveId;

    const target = objectivesOf(s, controlId).find(o => o.id === objectiveId) || {
      id: objectiveId,
      controlId,
      letter: match ? match[2] : 'a',
      text: 'Objective determination',
      status: 'NOT_STARTED' as ObjectiveStatus,
      prefilledTemplate: '',
      implementationNarrative: '',
      linkedEvidenceIds: [],
      isAutoVerifiedByTelemetry: false,
    };

    const currentLinked = target.linkedEvidenceIds || [];
    const updatedLinked = currentLinked.includes(evidenceId)
      ? currentLinked.filter(id => id !== evidenceId)
      : [...currentLinked, evidenceId];

    setState(prev => ({
      ...prev,
      objectives: {
        ...(prev.objectives || {}),
        [objectiveId]: {
          ...target,
          linkedEvidenceIds: updatedLinked,
          lastUpdated: new Date().toISOString(),
          updatedBy: currentUser.name,
        },
      },
    }));
    saveObjectives([{ objectiveId, controlId, linkedEvidenceIds: updatedLinked }]);
  }, [objectiveWriteBlocked, writableState, objectivesOf, currentUser, saveObjectives]);

  // -------------------------------------------------------------------------
  // SSP metadata held by the server (#84). A server-backed program's system name, boundary text, environment and the other SSP details
  // live on the server (write roles write, everybody reads); this browser keeps them only until the one-time upload has run. The edit
  // shows at once and is saved a moment after the last keystroke, one save at a time, each carrying the stamp of the last answer.
  // The values can be CUI: no message, notice or log line below ever contains one (field names at most).
  // -------------------------------------------------------------------------
  const SSP_NOT_EDITABLE_MESSAGE =
    'The SSP details are not loaded from the server, so they cannot be edited right now. They are not kept in this browser.';
  const SSP_SAVE_FAILED_MESSAGE =
    'The SSP details could not be saved to the server, so your last edit was not saved. Check the connection, then edit the field again.';
  interface SspSnapshot { scope: string; programId: string | null; fields: SspMetadataFields }
  const liveSspMetadataRef = useRef(liveSspMetadata);
  liveSspMetadataRef.current = liveSspMetadata;
  // The newest server stamp seen per scope: a save that runs after a program switch still expects its own program's stamp
  const sspSeenStampRef = useRef(new Map<string, string | null>());
  if (liveSspMetadata && liveScopeKey === programScope) sspSeenStampRef.current.set(programScope, liveSspMetadata.updatedAt);
  const sspSavesRef = useRef(createStampedSaveChain());
  const sspSendRef = useRef<(key: string, snapshot: SspSnapshot) => void>(() => {});
  const sspDraftsRef = useRef(createDebouncedSave<SspSnapshot>((k, s) => sspSendRef.current(k, s)));
  const sspInFlightRef = useRef(0);
  const sspKey = notesKey(programScope, 'ssp-metadata');
  // The scope whose last edit the server refused as stale: nothing more is sent for it until the page is reloaded
  const [sspStaleScope, setSspStaleScope] = useState<string | null>(null);
  const [sspSaveState, setSspSaveState] = useState<{ scope: string; value: 'saving' | 'saved' } | null>(null);
  const [sspNeedOwnerScope, setSspNeedOwnerScope] = useState<string | null>(null);
  const [sspConflictState, setSspConflictState] = useState<{ scope: string; fields: SspField[] } | null>(null);
  // The scope an upload is running for: one upload at a time
  const sspMigratingScope = useRef<string | null>(null);
  const sspStale = sspStaleScope === programScope;
  const sspReady = Boolean(liveSspMetadata) && liveScopeKey === programScope && stateScope === programScope;
  const sspMetadataEditable = !currentTenant.serverBacked
    || (notesEditable && sspReady && Boolean(state.sspMetadataMigratedAt) && !sspStale);
  const sspMetadataNeedsOwner = Boolean(currentTenant.serverBacked) && sspNeedOwnerScope === programScope;
  const sspMetadataConflict = currentTenant.serverBacked && sspConflictState?.scope === programScope ? { fields: sspConflictState.fields } : null;
  const sspMetadataStatus: AssessmentContextType['sspMetadataStatus'] = !currentTenant.serverBacked
    ? 'browser'
    : sspSaveState?.scope === programScope
      ? sspSaveState.value
      : sspMetadataEditable ? 'ready' : 'loading';

  // Typed but not yet saved SSP fields are reported to the unsaved-text rescue (server-backed tenants only; read through refs)
  useUnsavedTextProvider(() => {
    const s = stateRef.current;
    const live = liveSspMetadataRef.current;
    if (!serverBackedRef.current || !live || programScopeKey(s.tenantId, s.programId) !== liveScopeKeyRef.current) return [];
    return unsavedSspMetadataFields(s.sspMetadata as unknown as Record<string, string | undefined>, live.metadata ?? {}, s.programId ?? 'default', createDefaultSspMetadata(tenantRef.current) as unknown as Record<string, string>);
  });

  // The send is assigned in an effect (not in render) so the flush on a program switch, which runs in the previous render's cleanup,
  // still sends with the previous program's closure.
  useEffect(() => {
    sspSendRef.current = (key, snapshot) => {
      if (snapshot.scope === sspStaleScope) return;
      sspInFlightRef.current++;
      void sspSavesRef.current.run(
        key,
        () => sspSeenStampRef.current.get(snapshot.scope) ?? null,
        expected => updateLiveSspMetadata(snapshot.fields, expected ?? null, snapshot.programId)
      )
        .then(() => {
          setSspSaveState(prev => (prev?.scope === snapshot.scope && !sspDraftsRef.current.has(key) ? { scope: snapshot.scope, value: 'saved' } : prev));
        })
        .catch((err: unknown) => {
          setSspSaveState(null);
          if (isStaleWriteError(err)) {
            setSspStaleScope(snapshot.scope);
            if (programScopeRef.current === snapshot.scope) setControlSaveError(p => coalesceSaveFailure(p, SSP_METADATA_STALE_MESSAGE));
            return;
          }
          // A 401 means the session has ended: the sign-in screen says so
          if (err instanceof ApiError && err.status === 401) return;
          if (programScopeRef.current === snapshot.scope) setControlSaveError(p => coalesceSaveFailure(p, SSP_SAVE_FAILED_MESSAGE));
        })
        .finally(() => { sspInFlightRef.current--; });
    };
  });
  // Leaving the program or the page sends what is typed; a tab that is hidden sends it too (it may never come back)
  useEffect(() => () => { sspDraftsRef.current.flushAll(); }, [currentTenant.id, programScope]);
  useEffect(() => { sspSavesRef.current.clear(); }, [currentTenant.id, programScope]);
  // The idle lock (#163) ends the server session: typed SSP details are sent first, and the lock waits for them (it gives up after 5 s)
  useEffect(() => registerBeforeLock('ssp-metadata', async () => {
    sspDraftsRef.current.flushAll();
    const giveUpAt = Date.now() + 5000;
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    while (sspInFlightRef.current > 0 && Date.now() < giveUpAt) {
      await new Promise<void>((resolve) => setTimeout(resolve, 50));
    }
  }), []);
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') sspDraftsRef.current.flushAll();
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (sspDraftsRef.current.has(sspKey) || sspInFlightRef.current > 0) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [sspKey]);

  // Merge the server's SSP details into the state, only for the scope on screen and only into a state of that scope. They reach the
  // state's cache only through the marker: before it is set, the cache is the only copy of anything it holds. Cache text the server
  // lacks is uploaded first (write roles), or left alone with a notice (everybody else); a field set differently on both sides asks
  // the user which to keep and changes nothing until they choose.
  useEffect(() => {
    if (!currentTenant.serverBacked || !liveSspMetadata || liveScopeKey !== programScope || stateScope !== programScope) return;
    const options = { canWrite: canEdit, now: new Date().toISOString(), defaults: createDefaultSspMetadata(currentTenant) };
    const { outcome, upload, expected, conflictFields } = reconcileSspMetadata(stateRef.current, liveSspMetadata, options);
    if (outcome === 'blocked') {
      setSspNeedOwnerScope(programScope);
      setSspConflictState(null);
      return;
    }
    setSspNeedOwnerScope(null);
    if (outcome === 'conflict') {
      setSspConflictState({ scope: programScope, fields: conflictFields ?? [] });
      return;
    }
    setSspConflictState(null);
    if (outcome === 'merged' || outcome === 'marked') {
      // What is being typed, on its way to the server or refused keeps the text on screen: an older server copy must not put old text back
      setState(prev => {
        if (programScopeKey(prev.tenantId, prev.programId) !== programScope) return prev;
        if (sspDraftsRef.current.has(sspKey) || sspSavesRef.current.busy(sspKey) || sspStaleScope === programScope) return prev;
        return reconcileSspMetadata(prev, liveSspMetadata, options).state;
      });
      return;
    }

    // Upload what this browser holds. The marker is set only once the server has it: a failure leaves the cache as it is and the next load tries again.
    if (sspMigratingScope.current === programScope || !upload) return;
    sspMigratingScope.current = programScope;
    const scope = programScope;
    void (async () => {
      try {
        const saved = await updateLiveSspMetadata(upload, expected ?? null, programId ?? null);
        setState(prev => (programScopeKey(prev.tenantId, prev.programId) !== scope
          ? prev
          : { ...prev, sspMetadata: mergeServerSspMetadata(options.defaults, saved), sspMetadataMigratedAt: new Date().toISOString() }));
      } catch {
        // network or server failure (or a stale stamp): keep everything, retry on the next load
      } finally {
        if (sspMigratingScope.current === scope) sspMigratingScope.current = null;
      }
    })();
  }, [currentTenant.serverBacked, liveSspMetadata, liveScopeKey, programScope, stateScope, state.sspMetadataMigratedAt, canEdit, sspStaleScope, sspKey, programId, updateLiveSspMetadata]);

  const resolveSspMetadataConflict = useCallback(async (choice: 'browser' | 'server'): Promise<void> => {
    if (!canEdit) throw new Error('Read-only access: only a Tenant Owner or Admin can resolve this.');
    const s = stateRef.current;
    const live = liveSspMetadataRef.current;
    if (programScopeKey(s.tenantId, s.programId) !== programScope || !live) throw new Error('The program on screen changed; open it again.');
    const scope = programScope;
    const defaults = createDefaultSspMetadata(currentTenant);
    if (choice === 'server') {
      setState(prev => (programScopeKey(prev.tenantId, prev.programId) !== scope
        ? prev
        : { ...prev, sspMetadata: mergeServerSspMetadata(defaults, live), sspMetadataMigratedAt: new Date().toISOString() }));
      setSspConflictState(null);
      return;
    }
    // This browser's text goes up over the server's, with the stamp the server showed; fields this browser holds empty keep the server's text
    const server = pickSspFields(live.metadata);
    const cached = pickSspFields(s.sspMetadata);
    const merged: SspMetadataFields = { ...server };
    for (const field of SSP_METADATA_FIELDS) {
      const text = cached[field] ?? '';
      if (text === '') continue;
      if (field === 'assessmentDate' && (server[field] ?? '') !== '') continue;
      merged[field] = text;
    }
    const saved = await updateLiveSspMetadata(merged, live.updatedAt, programId ?? null);
    setState(prev => (programScopeKey(prev.tenantId, prev.programId) !== scope
      ? prev
      : { ...prev, sspMetadata: mergeServerSspMetadata(defaults, saved), sspMetadataMigratedAt: new Date().toISOString() }));
    setSspConflictState(null);
  }, [canEdit, programScope, programId, currentTenant, updateLiveSspMetadata]);

  // Action: Update SSP Metadata with RBAC Check
  const updateSSPMetadata = useCallback((metadata: Partial<SSPMetadata>) => {
    if (!canEdit) {
      alert('Read-Only access: You do not have permission to update SSP metadata.');
      return;
    }
    // A server-backed program's details are only edited once the server copy is loaded and reconciled: a blind edit would overwrite it
    if (currentTenant.serverBacked && !sspMetadataEditable) {
      alert(SSP_NOT_EDITABLE_MESSAGE);
      return;
    }

    const now = new Date().toISOString();
    const next: SSPMetadata = { ...stateRef.current.sspMetadata, ...metadata, lastUpdated: now };
    // Consecutive calls before the next render build on this one
    stateRef.current = { ...stateRef.current, sspMetadata: next };
    setState(prev => ({
      ...prev,
      sspMetadata: {
        ...prev.sspMetadata,
        ...metadata,
        lastUpdated: now,
      },
    }));
    if (currentTenant.serverBacked) {
      sspDraftsRef.current.push(sspKey, { scope: programScope, programId: programId ?? null, fields: pickSspFields(next) });
      setSspSaveState({ scope: programScope, value: 'saving' });
    }
  }, [canEdit, currentTenant.serverBacked, sspMetadataEditable, sspKey, programScope, programId]);

  // Action: Upload Evidence with Vault Path & SHA-256 Hashing
  const uploadEvidence = useCallback(async (
    controlId: string,
    file: File,
    description?: string
  ): Promise<UploadedEvidence> => {
    if (!canEdit) {
      throw new Error('Read-Only access: Evidence uploads are restricted for your role.');
    }

    // The program the upload belongs to is fixed here: a switch while it runs does not move it
    const uploadScope = programScope;
    const fileHash = await computeSha256(file);

    // Upload via the server (signed URL) and record it in evidence_metadata
    try {
      const uploadResp = await createLiveEvidenceUploadUrl({
        controlId,
        fileName: file.name,
        fileSize: file.size,
        mimeType: file.type || 'application/octet-stream',
        fileHash,
        description: description || `Audit evidence for control ${controlId}`,
      }, programId ?? null);

      if (uploadResp) {
        // Upload binary to the local evidence vault via the server-relative URL
        let stored: { fileHash: string | null };
        try {
          stored = await ApiClient.uploadEvidenceFile(uploadResp.uploadUrl, file, file.type, currentTenant.id, programId ?? null);
        } catch (putErr) {
          // The record was made before the bytes were sent: remove it (and its copies), best effort, so a failed upload leaves none
          await deleteLiveEvidence(uploadResp.evidence.id, programId ?? null).catch(() => undefined);
          throw putErr;
        }
        // The server hashed the bytes it received: that hash is the record (the browser's may be a placeholder)
        const storedHash = storedEvidenceHash(fileHash, stored.fileHash);
        const primary: EvidenceItem = { ...uploadResp.evidence, fileHash: storedHash };

        // Cross-Framework Evidence Inheritance:
        // Associate upload with mapped controls in local state
        const mappedControlIds = getEquivalentControlIds(controlId);
        const inheritedItems: EvidenceItem[] = mappedControlIds.map(mappedId => ({
          id: inheritedCopyId(uploadResp.evidence.id, mappedId),
          tenantId: currentTenant.id,
          controlId: mappedId,
          name: file.name,
          fileSize: file.size,
          mimeType: file.type || 'application/octet-stream',
          uploadedAt: new Date().toISOString(),
          description: `[Inherited from ${controlId}] ${description || `Audit evidence for ${controlId}`}`,
          hasBlob: true,
          fileHash: storedHash,
          syncStatus: 'local_storage',
          uploadedBy: currentUser.name,
        }));

        // The live list the index is rebuilt from holds the same records, so a rebuild keeps the server's hash
        mergeLiveEvidence([primary, ...inheritedItems], programId ?? null);

        // Only into the program the upload was made for (the user may have switched while it ran; the server has the file either way)
        setState(prev => (programScopeKey(prev.tenantId, prev.programId) !== uploadScope ? prev : {
          ...prev,
          evidenceIndex: withUploadedEvidence(prev.evidenceIndex, [primary, ...inheritedItems]),
        }));

        return { ...primary, hashMismatch: evidenceHashMismatch(fileHash, stored.fileHash) };
      }
    } catch {
      // Browser-only tenants fall back to the local vault below
    }
    // A server-backed tenant's file lives only on the server: it is never kept in this browser instead
    if (currentTenant.serverBacked) throw new Error('The evidence file was not saved to the server.');

    // Browser-only tenants: keep the file in the local vault
    const evidenceId = `ev_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const gcsPath = generateEvidenceObjectPath(currentTenant.id, controlId, evidenceId, file.name);

    // Store in tenant-partitioned IndexedDB vault
    await EvidenceVault.saveFile(currentTenant.id, evidenceId, file, gcsPath, fileHash);

    const newItem: EvidenceItem = {
      id: evidenceId,
      tenantId: currentTenant.id,
      controlId,
      name: file.name,
      fileSize: file.size,
      mimeType: file.type || 'application/octet-stream',
      uploadedAt: new Date().toISOString(),
      description: description || `Audit evidence for control ${controlId}`,
      hasBlob: true,
      gcsPath,
      fileHash,
      syncStatus: 'local_storage',
      uploadedBy: currentUser.name,
    };

    // Cross-Framework Evidence Inheritance in local state
    const mappedControlIds = getEquivalentControlIds(controlId);
    const inheritedItems: EvidenceItem[] = mappedControlIds.map(mappedId => ({
      id: inheritedCopyId(newItem.id, mappedId),
      tenantId: currentTenant.id,
      controlId: mappedId,
      name: file.name,
      fileSize: file.size,
      mimeType: file.type || 'application/octet-stream',
      uploadedAt: new Date().toISOString(),
      description: `[Inherited from ${controlId}] ${description || `Audit evidence for ${controlId}`}`,
      hasBlob: true,
      gcsPath,
      fileHash,
      syncStatus: 'local_storage',
      uploadedBy: currentUser.name,
    }));

    setState(prev => (programScopeKey(prev.tenantId, prev.programId) !== uploadScope ? prev : {
      ...prev,
      evidenceIndex: [newItem, ...inheritedItems, ...prev.evidenceIndex],
    }));

    const fileNameDescriptor = await describeNotesForLedger(file.name);
    recordAuditEvent({
      tenantId: currentTenant.id,
      metadata: auditMetadata,
      actorId: currentUser.id,
      actorEmail: currentUser.email,
      actorRole: currentUser.roles[currentTenant.id] || 'Operator',
      actionType: 'EVIDENCE_UPLOADED',
      targetEntity: newItem.id,
      newState: { controlId, sha256: recordedSha256(fileHash), sizeBytes: file.size, fileName: fileNameDescriptor },
    }).catch(() => {});

    return { ...newItem, hashMismatch: false };
  }, [canEdit, currentTenant.id, currentTenant.serverBacked, programId, programScope, auditMetadata, currentUser.id, currentUser.email, currentUser.roles, currentUser.name, createLiveEvidenceUploadUrl, mergeLiveEvidence, deleteLiveEvidence]);

  // Action: Remove Evidence
  const removeEvidence = useCallback(async (evidenceId: string): Promise<boolean> => {
    if (!canEdit) {
      alert('Read-Only access: You do not have permission to delete evidence.');
      return false;
    }

    // The server is the home of a server-backed tenant's evidence: it must delete first, and a refusal leaves everything in place
    const deleteScope = programScope;
    let removedIds: string[] = [evidenceId];
    if (currentTenant.serverBacked) {
      try {
        removedIds = (await deleteLiveEvidence(evidenceId, programId ?? null)).removedIds;
      } catch (err) {
        alert(`The evidence could not be deleted on the server: ${errorMessage(err) || 'unknown error'}`);
        return false;
      }
    }

    await EvidenceVault.deleteFile(currentTenant.id, evidenceId).catch(() => undefined);

    recordAuditEvent({
      tenantId: currentTenant.id,
      metadata: auditMetadata,
      actorId: currentUser.id,
      actorEmail: currentUser.email,
      actorRole: currentUser.roles[currentTenant.id] || 'Operator',
      actionType: 'EVIDENCE_DELETED',
      targetEntity: evidenceId,
    }).catch(() => {});

    const gone = new Set(removedIds);
    setState(prev => (programScopeKey(prev.tenantId, prev.programId) !== deleteScope ? prev : {
      ...prev,
      evidenceIndex: prev.evidenceIndex.filter(e => !gone.has(e.id)),
    }));
    return true;
  }, [canEdit, currentTenant.id, currentTenant.serverBacked, programId, programScope, auditMetadata, currentUser.id, currentUser.email, currentUser.roles, deleteLiveEvidence]);

  // Action: Reset Assessment
  const resetAssessment = useCallback(async () => {
    if (!canEdit) {
      alert('Read-Only access: Cannot reset assessment.');
      return;
    }
    // A server-backed tenant's other programs keep their evidence: delete only the files this program's index lists. (A browser-only
    // tenant has a single boundary: its whole vault goes.)
    if (currentTenant.serverBacked) {
      for (const item of stateRef.current.evidenceIndex) await EvidenceVault.deleteFile(currentTenant.id, item.id);
    } else {
      await EvidenceVault.clearTenant(currentTenant.id);
    }

    recordAuditEvent({
      tenantId: currentTenant.id,
      metadata: auditMetadata,
      actorId: currentUser.id,
      actorEmail: currentUser.email,
      actorRole: currentUser.roles[currentTenant.id] || 'Operator',
      actionType: 'ASSESSMENT_RESET',
      targetEntity: `Tenant Enclave (${currentTenant.name})`,
    }).catch(() => {});

    const blank = createInitialState(currentTenant, activeProgram?.framework);
    // The server's SSP details are not touched by a reset: a server-backed program keeps its marker and shows the server copy again
    const marker = stateRef.current.sspMetadataMigratedAt;
    const kept = currentTenant.serverBacked && marker
      ? { sspMetadataMigratedAt: marker, sspMetadata: mergeServerSspMetadata(blank.sspMetadata, liveSspMetadataRef.current) }
      : {};
    setState({ ...blank, programId, ...kept });
  }, [canEdit, currentTenant, activeProgram?.framework, programId, auditMetadata, currentUser.id, currentUser.email, currentUser.roles]);

  // Action: Import Assessment JSON
  const importAssessmentJSON = useCallback(async (file: File): Promise<boolean> => {
    if (!canEdit) {
      alert('Read-Only access: Cannot import data.');
      return false;
    }
    if (!notesEditable) {
      alert(NOTES_NOT_EDITABLE_MESSAGE);
      return false;
    }

    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as AssessmentState & { backupProviderNames?: unknown };

      if (!parsed.controls || !parsed.sspMetadata) {
        throw new Error('Invalid assessment JSON structure');
      }
      // The vendor names a backup carries for its provider ids (#334): used to find the provider again, never kept (removed from the state below)
      const rawBackupNames = parsed.backupProviderNames;
      const backupNames: Record<string, string> = {};
      if (rawBackupNames && typeof rawBackupNames === 'object' && !Array.isArray(rawBackupNames)) {
        for (const [vid, name] of Object.entries(rawBackupNames as Record<string, unknown>)) {
          if (typeof name === 'string') backupNames[vid] = name;
        }
      }
      // A file that names controls by the CMMC Assessment Guide's ids is re-keyed to the stored ids first (a copy; nothing is logged)
      const normalized = normalizeImportedCmmcIds(parsed, activeFramework).state;
      // A backup made under the earlier objective wording gets the same re-flagging as a cache (nothing is deleted)
      const migratedImport = migrateCachedObjectives(normalized, activeFramework).state;
      // A Met control whose objectives are not all Met is imported at its objectives' status (#292); only the count is kept, never text
      const lowering = lowerRefusedMet(migratedImport, activeFramework);
      const imported: AssessmentState & { backupProviderNames?: unknown } = lowering.state;
      // Vendor names never reach the state, so never the browser cache (#252)
      delete imported.backupProviderNames;

      // Ensure all framework controls are present in imported state
      const targetControls = frameworkControls.length > 0 ? frameworkControls : getFrameworkControls(activeFramework);
      for (const ctrl of targetControls) {
        if (!imported.controls[ctrl.id]) {
          imported.controls[ctrl.id] = {
            id: ctrl.id,
            tenantId: currentTenant.id,
            status: 'NOT_STARTED',
            implementationNotes: '',
            responsibleRole: 'IT / Security Lead',
            lastUpdated: new Date().toISOString(),
            tags: [],
          };
        }
      }

      imported.tenantId = currentTenant.id;
      imported.programId = programId;
      imported.lastSaved = new Date().toISOString();
      // The upload marker and the review list describe this browser's cache, never a backup file's
      imported.objectivesMigratedAt = stateRef.current.objectivesMigratedAt;
      imported.objectivesPendingReview = stateRef.current.objectivesPendingReview;
      if (!imported.objectivesMigratedAt) delete imported.objectivesMigratedAt;
      if (!imported.objectivesPendingReview) delete imported.objectivesPendingReview;
      // Same for the SSP metadata marker; a server-backed program's SSP details go to the server, or stay as they are when it cannot take them now
      imported.sspMetadataMigratedAt = stateRef.current.sspMetadataMigratedAt;
      if (!imported.sspMetadataMigratedAt) delete imported.sspMetadataMigratedAt;
      if (currentTenant.serverBacked && !sspMetadataEditable) imported.sspMetadata = stateRef.current.sspMetadata;
      // The SSP profile of a backup file: a server-backed program keeps its own on the server; a browser-only one takes a valid profile only
      if (currentTenant.serverBacked || !validateSspProfile(imported.sspProfile ?? {}).ok) delete imported.sspProfile;

      // A server-backed tenant's notes, status and roles live on the server: send each control that differs from the
      // current state through the audited writer (one PUT per control, sequential, only the changed fields)
      const serverUpdates: Array<[string, Partial<ControlState>]> = [];
      if (currentTenant.serverBacked) {
        for (const [id, next] of Object.entries(imported.controls)) {
          const cur = stateRef.current.controls[id];
          const curNotes = cur?.implementationNotes || '';
          const curStatus = cur?.status || 'NOT_STARTED';
          const curRole = cur?.responsibleRole || 'IT / Security Lead';
          const update: Partial<ControlState> = {};
          if ((next.implementationNotes || '') !== curNotes) update.implementationNotes = next.implementationNotes || '';
          if (next.status && next.status !== curStatus) update.status = next.status;
          if (next.responsibleRole && next.responsibleRole !== curRole) update.responsibleRole = next.responsibleRole;
          if (Object.keys(update).length > 0) serverUpdates.push([id, { ...update, updatedBy: currentUser.name }]);
        }
      }
      setState(imported);
      if (currentTenant.serverBacked && sspMetadataEditable) {
        sspDraftsRef.current.push(sspKey, { scope: programScope, programId: programId ?? null, fields: pickSspFields(imported.sspMetadata) });
        setSspSaveState({ scope: programScope, value: 'saving' });
      }
      // Objectives of a server-backed tenant go to the server in chunks of 500 (each chunk all-or-nothing). The control writes below wait
      // for them: the server checks a Met control against the objectives it has saved (#292)
      let objectivesSent: Promise<void> = Promise.resolve();
      if (currentTenant.serverBacked) {
        // The provider of a Shared or Inherited objective is found again in this organization's vendor register: by id, else by the backup's name. A failed fetch restores the labels without providers.
        let providerFor: Record<string, string> = {};
        if (Object.values(imported.objectives ?? {}).some((o) => typeof o?.providerVendorId === 'string' && o.providerVendorId !== '')) {
          try {
            providerFor = resolveBackupProviders(imported.objectives, backupNames, (await ApiClient.listInventoryVendors(currentTenant.id)).vendors);
          } catch {
            providerFor = {};
          }
        }
        const objectiveUploads = objectivesToUpload(imported.objectives, isKnownControl, providerFor).items;
        if (objectiveUploads.length > 0) {
          objectivesSent = updateLiveObjectivesBulk(objectiveUploads).then(() => undefined, (err: unknown) => {
            alert(`The objectives of the imported file could not all be saved to the server: ${errorMessage(err) || 'unknown error'}`);
          });
        }
      }
      importLoweredRef.current = lowering.lowered.length;
      if (serverUpdates.length > 0) {
        const IMPORT_PUT_CAP = 1000;
        if (serverUpdates.length > IMPORT_PUT_CAP) {
          console.warn(`Import changes ${serverUpdates.length} controls; only the first ${IMPORT_PUT_CAP} are saved to the server.`);
        }
        const importScope = programScope;
        void (async () => {
          await objectivesSent;
          const attempts = serverUpdates.slice(0, IMPORT_PUT_CAP);
          let saved = 0;
          let failed = 0;
          for (const [id, update] of attempts) {
            const outcome = await saveControl(id, update);
            if (outcome === 'saved') saved++;
            else failed++;
            // The server cannot be reached: the rest would fail the same way
            if (outcome === 'unreachable') break;
          }
          // Counts only, never text
          if (failed > 0 && programScopeRef.current === importScope) {
            setControlSaveError({ message: `The import saved ${saved} of ${attempts.length} controls to the server. The others were not saved.`, count: failed });
          }
        })();
      }
      return true;
    } catch {
      alert('Failed to import JSON file. Please ensure it is a valid PBC-GRC backup.');
      return false;
    }
  }, [canEdit, notesEditable, currentTenant.id, currentTenant.serverBacked, programId, currentUser.name, frameworkControls, activeFramework, programScope, saveControl, updateLiveObjectivesBulk, isKnownControl, sspMetadataEditable, sspKey]);

  // Action: Export JSON
  const exportAssessmentJSON = useCallback(async () => {
    // A server-backed tenant's provider ids mean nothing in another organization: the backup also carries their names (#334).
    // A failed fetch exports without names.
    let providerNames: Record<string, string> | undefined;
    if (currentTenant.serverBacked && Object.values(state.objectives ?? {}).some((o) => typeof o?.providerVendorId === 'string' && o.providerVendorId !== '')) {
      try {
        providerNames = backupProviderNames(state.objectives, (await ApiClient.listInventoryVendors(currentTenant.id)).vendors);
      } catch {
        providerNames = undefined;
      }
    }
    StorageService.exportJSON(state, activeFramework, providerNames);
    void recordExport('ASSESSMENT_BACKUP', 'json');
  }, [state, activeFramework, currentTenant.id, currentTenant.serverBacked, recordExport]);

  // Action: Export Markdown
  const exportAssessmentMarkdown = useCallback((profile?: SspProfile | null, inventory?: SspInventorySnapshot | null, documents?: SspDocumentsSnapshot | null, providerNames?: Record<string, string>, userDevices?: UserDeviceSummary | null) => {
    StorageService.exportMarkdown(state, frameworkControls, activeFramework, profile ?? (currentTenant.serverBacked ? null : state.sspProfile ?? null), inventory, documents, providerNames, userDevices);
    void recordExport('NIST_SP_800_18_SSP', 'md');
  }, [state, frameworkControls, activeFramework, currentTenant.serverBacked, recordExport]);

  // Browser-only tenants keep the SSP profile in the cache (a server-backed tenant's is on the server and never held here)
  const setBrowserSspProfile = useCallback((profile: SspProfile) => {
    if (!canEdit || currentTenant.serverBacked) return;
    stateRef.current = { ...stateRef.current, sspProfile: profile };
    setState(prev => ({ ...prev, sspProfile: profile }));
  }, [canEdit, currentTenant.serverBacked]);

  const value = useMemo(() => ({
    state,
    notesStatus,
    notesEditable,
    controlSaveError,
    dismissControlSaveError,
    notesNotSaved,
    retryUnsavedNotes,
    metrics,
    frameworkControls,
    activeTab,
    setActiveTab,
    selectedControlId,
    setSelectedControlId,
    focusObjective,
    openControlAtObjective,
    clearFocusObjective,
    dismissCatalogUpdate,
    selectedDomainFilter,
    setSelectedDomainFilter,
    selectedStatusFilter,
    setSelectedStatusFilter,
    selectedResponsibilityFilter,
    setSelectedResponsibilityFilter,
    searchQuery,
    setSearchQuery,
    previewEvidence,
    setPreviewEvidence,

    decideControlStatus,

    updateControlStatus,
    updateControlNotes,
    flushControlNotes,
    updateControlRole,
    applyStarterTemplate,
    bulkApplyStigNarratives,
    updateSSPMetadata,
    sspMetadataEditable,
    sspMetadataStatus,
    sspMetadataConflict,
    resolveSspMetadataConflict,
    sspMetadataNeedsOwner,
    uploadEvidence,
    removeEvidence,
    resetAssessment,
    importAssessmentJSON,
    importControlsLowered: getImportControlsLowered,
    exportAssessmentJSON,
    exportAssessmentMarkdown,
    setBrowserSspProfile,
    sspFocusSection,
    openSspSection,
    clearSspFocusSection,

    isExportModalOpen,
    setIsExportModalOpen,
    exportModalInitialDocType,
    openExportModal,
    pendingFocus,
    requestFocus,
    clearPendingFocus,

    // NIST SP 800-171A Objective-Level Evaluation & Rollup
    getObjectivesForControl,
    updateObjectiveStatus,
    updateObjectiveResponsibility,
    updateObjectiveNarrative,
    applyObjectivePrefilledNarrative,
    applyAllObjectiveTemplatesForControl,
    linkEvidenceToObjective,
    recalculateControlStatusFromObjectives,
    objectivesNeedOwner,
    objectivesReady,
    objectiveSaves,
    objectivePendingReview,
    serverObjectiveNarrative,
    resolveObjectiveConflict,
  }), [
    state,
    notesStatus,
    notesEditable,
    controlSaveError,
    dismissControlSaveError,
    notesNotSaved,
    retryUnsavedNotes,
    metrics,
    frameworkControls,
    activeTab,
    selectedControlId,
    focusObjective,
    openControlAtObjective,
    clearFocusObjective,
    dismissCatalogUpdate,
    selectedDomainFilter,
    selectedStatusFilter,
    selectedResponsibilityFilter,
    searchQuery,
    previewEvidence,
    decideControlStatus,
    updateControlStatus,
    updateControlNotes,
    flushControlNotes,
    updateControlRole,
    applyStarterTemplate,
    bulkApplyStigNarratives,
    updateSSPMetadata,
    sspMetadataEditable,
    sspMetadataStatus,
    sspMetadataConflict,
    resolveSspMetadataConflict,
    sspMetadataNeedsOwner,
    uploadEvidence,
    removeEvidence,
    resetAssessment,
    importAssessmentJSON,
    getImportControlsLowered,
    exportAssessmentJSON,
    exportAssessmentMarkdown,
    setBrowserSspProfile,
    sspFocusSection,
    openSspSection,
    clearSspFocusSection,
    isExportModalOpen,
    exportModalInitialDocType,
    openExportModal,
    pendingFocus,
    requestFocus,
    clearPendingFocus,
    getObjectivesForControl,
    updateObjectiveStatus,
    updateObjectiveResponsibility,
    updateObjectiveNarrative,
    applyObjectivePrefilledNarrative,
    applyAllObjectiveTemplatesForControl,
    linkEvidenceToObjective,
    recalculateControlStatusFromObjectives,
    objectivesNeedOwner,
    objectivesReady,
    objectiveSaves,
    objectivePendingReview,
    serverObjectiveNarrative,
    resolveObjectiveConflict,
  ]);

  return (
    <AssessmentContext.Provider value={value}>
      {children}
    </AssessmentContext.Provider>
  );
};

export const useAssessment = (): AssessmentContextType => {
  const context = useContext(AssessmentContext);
  if (!context) {
    throw new Error('useAssessment must be used within an AssessmentProvider');
  }
  return context;
};

/** The pending focus request alone, or null outside the provider (a screen rendered on its own, as a test does, has none). */
export const usePendingFocusContext = (): Pick<AssessmentContextType, 'pendingFocus' | 'clearPendingFocus'> | null => {
  const context = useContext(AssessmentContext);
  return context ? { pendingFocus: context.pendingFocus, clearPendingFocus: context.clearPendingFocus } : null;
};
