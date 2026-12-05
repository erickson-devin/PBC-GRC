import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  Clock,
  Paperclip,
  Check,
  ChevronDown,
  ChevronUp,
  FileText,
  ExternalLink,
  Ban,
  FileCheck,
  Sliders,
  RefreshCw,
  Loader2,
  Lock,
  type LucideIcon,
} from 'lucide-react';
import { useAssessment } from '../../context/AssessmentContext';
import { useTenant } from '../../context/TenantContext';
import { AssessmentObjective, ObjectiveStatus } from '../../types/assessment';
import { calculateControlRollup } from '../../data/frameworks/assessmentObjectives';
import { hasWrittenTemplate, starterTemplateVariants } from '../../data/cmmcGuide/objectives';
import { normalizeLegacyTemplateSections } from '../../data/cmmcGuide/sspStatement';
import { notApplicableReasonDraft, notApplicableReasonError } from '../../data/objectiveNotApplicable';
import { cmmcGuideLetter, cmmcGuideObjectiveId } from '../../data/cmmcGuide/displayId';
import { objectiveNotInChecklist, previousStatusBadge } from '../../data/cmmcGuide/catalogUpdateReview';
import { planConfirmAll, confirmAllResultMessage, confirmAllTitle, confirmAllConfirmLabel, confirmAllIntro, type ConfirmAllPlan } from '../../data/confirmAllTemplates';
import { statusDisplayLabel } from '../../data/statusLabels';
import { objectiveSspBadge, objectiveNarrativesInSsp } from '../../data/cmmcGuide/sspStatementView';
import { objectiveSaveView, objectiveSaveAnnouncement } from '../../data/objectiveSaveState';
import { DialogOverlay, DialogTitle } from '../common/DialogOverlay';
import { ObjectiveOwner } from '../assignments/AssignControl';
import { ObjectiveResponsibilityControl } from './ObjectiveResponsibilityControl';
import { providerNameMap } from '../../data/objectiveResponsibility';
import { RESPONSIBILITY_TEXT, type ProviderListStatus } from '../../data/objectiveResponsibilityView';
import { useUnsavedTextProvider } from '../../hooks/useUnsavedTextProvider';
import { unsavedObjectiveDrafts } from '../../services/unsavedText';
import { isR3ControlId } from '../../data/frameworkCopy/copyView';
import { OBJECTIVE_STATUS_ARCHIVED } from '../../data/controlDialogView';

const OBJECTIVE_STATUS_OPTIONS: { id: ObjectiveStatus; icon: LucideIcon; active: string; short?: string }[] = [
  { id: 'MET', icon: CheckCircle2, active: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' },
  { id: 'NOT_MET', icon: AlertTriangle, active: 'bg-rose-500/20 text-rose-300 border-rose-500/40' },
  { id: 'IN_PROGRESS', icon: Clock, active: 'bg-amber-500/20 text-amber-300 border-amber-500/40' },
  { id: 'NOT_APPLICABLE', icon: Ban, active: 'bg-slate-700 text-slate-200 border-slate-600', short: 'N/A' },
];

interface ObjectiveChecklistProps {
  controlId: string;
  onStatusChange?: (status: string) => void;
  /** Open on this objective: scrolled into view, focused and marked. */
  focusObjective?: { objectiveId: string; previousStatus: ObjectiveStatus | null } | null;
  onFocusHandled?: () => void;
  /** The vendor register's entries, for the objectives' service provider choice (#252). */
  providers: ReadonlyArray<{ id: string; name: string }>;
  providerStatus: ProviderListStatus;
  /** Opens "add a provider" over the control dialog; `done` gets the new vendor's id, or null when cancelled. */
  onAddProvider?: (done: (id: string | null) => void) => void;
}

export const ObjectiveChecklist: React.FC<ObjectiveChecklistProps> = ({
  controlId,
  onStatusChange,
  focusObjective,
  onFocusHandled,
  providers,
  providerStatus,
  onAddProvider,
}) => {
  const {
    state,
    getObjectivesForControl,
    updateObjectiveStatus,
    updateObjectiveResponsibility,
    updateObjectiveNarrative,
    applyObjectivePrefilledNarrative,
    applyAllObjectiveTemplatesForControl,
    linkEvidenceToObjective,
    setPreviewEvidence,
    notesEditable,
    serverObjectiveNarrative,
    objectiveSaves,
  } = useAssessment();

  // Objective status, narratives and evidence links of a server-backed tenant live on the server: no editing until they are loaded
  const { canEdit: roleCanEdit, currentTenant, activeFramework, activeProgram } = useTenant();
  const canEdit = roleCanEdit && notesEditable;
  // An archived program is read-only: statuses and starter templates are locked (the server refuses them too)
  const statusLocked = Boolean(activeProgram?.archived);
  const lockNoteId = useId();
  const providerNames = useMemo(() => providerNameMap(providers), [providers]);

  // Retrieve objectives for this control
  const objectives = getObjectivesForControl(controlId);
  const rollup = calculateControlRollup(objectives);

  // A CMMC objective with only the generic wording has no starter template to offer (#282); other frameworks are unchanged
  const hasTemplate = (o: { letter: string }) => hasWrittenTemplate(controlId, o.letter, activeFramework);
  const templatedCount = objectives.filter(hasTemplate).length;
  // The letter the CMMC Assessment Guide prints (a Level 1 program re-letters the three PE controls); the stored letter stays the key
  const shownLetter = (letter: string) => cmmcGuideLetter(controlId, letter, activeFramework);
  const narrativeBaseId = useId();

  // Control evidence
  const controlEvidence = state.evidenceIndex.filter((e) => e.controlId === controlId);

  // Local state for expanded pre-filled cards and narrative edits
  const [expandedTemplates, setExpandedTemplates] = useState<Record<string, boolean>>({});
  const [editingNarratives, setEditingNarratives] = useState<Record<string, string>>({});
  // A narrative typed here and not saved yet is reported to the unsaved-text rescue (the draft dies with this component)
  // Compared with what the server confirmed, not the local copy: a save updates that copy before the server answers, so text
  // whose save is still in flight (or refused because the session ended) counts as unsaved. A browser-only tenant has no server copy.
  useUnsavedTextProvider(() => unsavedObjectiveDrafts(
    editingNarratives,
    Object.fromEntries(objectives.map((o) => [o.id, currentTenant.serverBacked ? serverObjectiveNarrative(o.id) : o.implementationNarrative])),
  ));
  const [appliedNoticeId, setAppliedNoticeId] = useState<string | null>(null);
  const [bulkResult, setBulkResult] = useState<{ filled: number; skipped: number } | null>(null);
  const [showEvidenceSelectorForId, setShowEvidenceSelectorForId] = useState<string | null>(null);
  const [pendingPlan, setPendingPlan] = useState<ConfirmAllPlan | null>(null);
  // The reason box that opens before an objective is marked Not applicable (the text may contain CUI: it lives here only until saved)
  const [naDialog, setNaDialog] = useState<{ objId: string; text: string; touched: boolean } | null>(null);
  const naReasonId = useId();

  // Per-objective save line: announced politely (never moves focus); Retry hands focus to the line it replaces
  const saveLineRefs = useRef(new Map<string, HTMLParagraphElement>());
  const prevSavesRef = useRef(objectiveSaves);
  const [saveAnnouncement, setSaveAnnouncement] = useState('');
  useEffect(() => {
    const text = objectiveSaveAnnouncement(
      prevSavesRef.current,
      objectiveSaves,
      objectives.map((o) => ({ id: o.id, label: shownLetter(o.letter) })),
      { serverBacked: Boolean(currentTenant.serverBacked) },
    );
    prevSavesRef.current = objectiveSaves;
    if (text) setSaveAnnouncement(text);
  }, [objectiveSaves]);

  // Opened on one objective (the objective update's list): scroll to it once, focus it, and mark it until the control changes
  const cardRefs = useRef(new Map<string, HTMLDivElement>());
  const [highlight, setHighlight] = useState<{ objectiveId: string; previousStatus: ObjectiveStatus | null } | null>(null);
  const [missingObjectiveId, setMissingObjectiveId] = useState<string | null>(null);
  useEffect(() => { setHighlight(null); setMissingObjectiveId(null); }, [controlId]);
  useEffect(() => {
    if (!focusObjective) return;
    const el = cardRefs.current.get(focusObjective.objectiveId);
    if (el) {
      const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
      setHighlight(focusObjective);
      setMissingObjectiveId(null);
    } else {
      setMissingObjectiveId(focusObjective.objectiveId);
    }
    onFocusHandled?.();
  }, [focusObjective, onFocusHandled]);

  // Local state for Organization-Defined Parameters (ODPs) inline customization
  const [odpCustomValues, setOdpCustomValues] = useState<Record<string, Record<string, string>>>({});
  const [odpAppliedNoticeId, setOdpAppliedNoticeId] = useState<string | null>(null);

  const is80053 = !controlId.includes('.L');

  // Helper to highlight Organization-Defined Parameters (ODPs) with a distinct cyan badge
  const renderTextWithOdpBadges = (text: string) => {
    if (!text) return null;
    const parts = text.split(/(\[ODP:[^\]]+\])/g);
    return parts.map((part, index) => {
      const match = part.match(/\[ODP:\s*([^\]]+)\]/);
      if (match) {
        const val = match[1].trim();
        return (
          <span
            key={index}
            className="inline-flex items-center gap-1 mx-1 px-2 py-0.5 rounded-md bg-cyan-950/90 text-cyan-300 border border-cyan-400/50 font-mono text-xs font-bold shadow-sm shadow-cyan-950/40 align-baseline"
            title="Organization-Defined Parameter (NIST SP 800-53B Tailoring)"
          >
            <Sliders className="w-3 h-3 text-cyan-400 shrink-0" />
            <span>ODP: {val}</span>
          </span>
        );
      }
      return <React.Fragment key={index}>{part}</React.Fragment>;
    });
  };

  const handleOdpInputChange = (objId: string, paramId: string, value: string) => {
    setOdpCustomValues((prev) => ({
      ...prev,
      [objId]: {
        ...(prev[objId] || {}),
        [paramId]: value,
      },
    }));
  };

  const handleApplyOdpValue = (
    obj: AssessmentObjective,
    param: { id: string; label: string; defaultValue: string; currentValue?: string },
    newValue: string
  ) => {
    if (!canEdit || !newValue.trim()) return;
    const oldValue = param.currentValue || param.defaultValue;

    const baseNarrative =
      editingNarratives[obj.id] !== undefined
        ? editingNarratives[obj.id]
        : obj.implementationNarrative || (hasTemplate(obj) ? obj.prefilledTemplate : '');

    let updated = baseNarrative;
    if (oldValue && updated.includes(oldValue)) {
      updated = updated.split(oldValue).join(newValue);
    }
    if (updated.includes(`[ODP: ${oldValue}]`)) {
      updated = updated.split(`[ODP: ${oldValue}]`).join(`[ODP: ${newValue}]`);
    }

    setEditingNarratives((prev) => ({
      ...prev,
      [obj.id]: updated,
    }));
    updateObjectiveNarrative(obj.id, updated);

    // Update parameter currentValue in param reference
    param.currentValue = newValue;

    setOdpAppliedNoticeId(obj.id);
    setTimeout(() => setOdpAppliedNoticeId(null), 3000);
  };

  const toggleTemplateExpand = (objId: string) => {
    setExpandedTemplates((prev) => ({
      ...prev,
      [objId]: !prev[objId],
    }));
  };

  // Every text that is the objective's starter wording (today's template and the older ones): none of them is an answer or a reason
  const starterTexts = (o: AssessmentObjective): string[] =>
    [o.prefilledTemplate, ...starterTemplateVariants(controlId, o.letter, activeFramework)].filter((t) => (t ?? '').trim() !== '');

  const reportRolledStatus = (objId: string, status: ObjectiveStatus) => {
    if (onStatusChange) {
      // Pass the rolled up status to parent if needed
      const updatedObjs = objectives.map((o) => (o.id === objId ? { ...o, status } : o));
      const nextRollup = calculateControlRollup(updatedObjs);
      onStatusChange(nextRollup.calculatedStatus);
    }
  };

  const handleStatusClick = (obj: AssessmentObjective, status: ObjectiveStatus) => {
    if (!canEdit || statusLocked) return;
    if (status === 'NOT_APPLICABLE') {
      // The objective's narrative is the reason it does not apply (the SSP prints it): ask for it before saving anything
      setNaDialog({ objId: obj.id, text: notApplicableReasonDraft(obj, editingNarratives[obj.id], starterTexts(obj)), touched: false });
      return;
    }
    updateObjectiveStatus(obj.id, status);
    reportRolledStatus(obj.id, status);
  };

  const handleConfirmNotApplicable = () => {
    const dialog = naDialog;
    const obj = dialog ? objectives.find((o) => o.id === dialog.objId) : undefined;
    if (!dialog || !obj) return;
    if (notApplicableReasonError(dialog.text, starterTexts(obj)) !== null) {
      setNaDialog({ ...dialog, touched: true });
      return;
    }
    setNaDialog(null);
    if (!canEdit || statusLocked) return;
    updateObjectiveStatus(obj.id, 'NOT_APPLICABLE', dialog.text.trim());
    // The box keeps the reason: once saved it equals the stored narrative (no longer a draft); if the save fails it stays on screen for Retry
    const reason = dialog.text.trim();
    setEditingNarratives((prev) => ({ ...prev, [obj.id]: reason }));
    reportRolledStatus(obj.id, 'NOT_APPLICABLE');
  };

  // A template is sample wording: the objective goes to In progress (a MET or N/A objective keeps its status), never straight to MET
  const afterTemplate = (o: AssessmentObjective): AssessmentObjective =>
    ({ ...o, status: o.status === 'MET' || o.status === 'NOT_APPLICABLE' ? o.status : ('IN_PROGRESS' as ObjectiveStatus), implementationNarrative: o.prefilledTemplate });

  const handleApplyPrefilled = (obj: AssessmentObjective) => {
    if (!canEdit || statusLocked || !hasTemplate(obj)) return;
    applyObjectivePrefilledNarrative(obj.id);
    setAppliedNoticeId(obj.id);
    setTimeout(() => setAppliedNoticeId(null), 2500);

    if (onStatusChange) {
      const updatedObjs = objectives.map((o) => (o.id === obj.id ? afterTemplate(o) : o));
      const nextRollup = calculateControlRollup(updatedObjs);
      onStatusChange(nextRollup.calculatedStatus);
    }
  };

  const applyAll = (plan: ConfirmAllPlan) => {
    applyAllObjectiveTemplatesForControl(controlId);
    setBulkResult({ filled: plan.filled.length, skipped: plan.skipped.length });
    setTimeout(() => setBulkResult(null), 8000);
    if (onStatusChange) {
      const filledIds = new Set(plan.filled.map((o) => o.id));
      onStatusChange(calculateControlRollup(objectives.map((o) => (filledIds.has(o.id) ? afterTemplate(o) : o))).calculatedStatus);
    }
  };

  // Always ask first: the fill writes draft wording, and may overwrite notes or narratives that already hold text
  const handleBulkApplyAll = () => {
    if (!canEdit || statusLocked) return;
    const plan = planConfirmAll(objectives, state.controls[controlId]?.implementationNotes ?? '', hasTemplate, !objectiveNarrativesInSsp(controlId, activeFramework));
    if (plan.filled.length === 0) return;
    // Starter text is a draft: the fill is always confirmed, never applied straight from the button
    setPendingPlan(plan);
  };

  const handleConfirmReplace = () => {
    const plan = pendingPlan;
    setPendingPlan(null);
    if (!canEdit || statusLocked || !plan) return;
    applyAll(plan);
  };

  const handleNarrativeChange = (objId: string, value: string) => {
    setEditingNarratives((prev) => ({
      ...prev,
      [objId]: value,
    }));
  };

  const handleSaveNarrative = (objId: string) => {
    if (!canEdit) return;
    const customText = editingNarratives[objId];
    if (customText !== undefined) {
      updateObjectiveNarrative(objId, customText);
    }
  };

  // Resends only what failed: the status attempted and the draft still in the box
  const handleRetrySave = (obj: AssessmentObjective) => {
    const e = objectiveSaves[obj.id];
    if (!canEdit || e?.state !== 'failed') return;
    const draft = editingNarratives[obj.id];
    // A Not applicable answer goes out with its reason in one write, as it did the first time
    if (e.status === 'NOT_APPLICABLE' && draft !== undefined && draft.trim() !== '') updateObjectiveStatus(obj.id, e.status, draft.trim());
    else {
      if (e.status) updateObjectiveStatus(obj.id, e.status);
      if (e.narrative && draft !== undefined) updateObjectiveNarrative(obj.id, draft);
    }
    requestAnimationFrame(() => saveLineRefs.current.get(obj.id)?.focus());
  };

  const percentMet =
    rollup.totalObjectives > 0
      ? Math.round(((rollup.metCount + rollup.notApplicableCount) / rollup.totalObjectives) * 100)
      : 0;

  // The notes as the SSP prints them: an older starter section the notes still hold is not text a narrative can be a copy of
  const sspNotes = normalizeLegacyTemplateSections(controlId, state.controls[controlId]?.implementationNotes ?? '', objectives, activeFramework);

  return (
    <div className="space-y-6">
      {roleCanEdit && !notesEditable && (
        <p role="status" className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          Objectives are not loaded from the server, so they cannot be edited right now.
        </p>
      )}
      {canEdit && statusLocked && (
        <p id={lockNoteId} role="status" className="flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900/60 px-3 py-2 text-xs text-slate-300">
          <Lock className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
          {OBJECTIVE_STATUS_ARCHIVED}
        </p>
      )}
      {/* ── Top Rollup Summary & Quick Actions ── */}
      <div className="p-4 rounded-2xl bg-slate-900/90 border border-slate-800 shadow-lg flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-3">
            <span className="text-xs font-mono font-bold uppercase tracking-wider text-slate-400">
              {isR3ControlId(controlId) ? 'NIST SP 800-171A Rev. 3 Objective Rollup' : is80053 ? 'NIST SP 800-53A Objective Rollup' : 'NIST SP 800-171A Objective Rollup'}
            </span>
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                rollup.calculatedStatus === 'MET'
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                  : rollup.calculatedStatus === 'NOT_MET'
                  ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                  : rollup.calculatedStatus === 'IN_PROGRESS'
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                  : 'bg-slate-800 text-slate-300 border border-slate-700'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  rollup.calculatedStatus === 'MET'
                    ? 'bg-emerald-400 animate-pulse motion-reduce:animate-none'
                    : rollup.calculatedStatus === 'NOT_MET'
                    ? 'bg-rose-400'
                    : rollup.calculatedStatus === 'IN_PROGRESS'
                    ? 'bg-amber-400 animate-pulse motion-reduce:animate-none'
                    : 'bg-slate-400'
                }`}
              />
              Objectives add up to: {statusDisplayLabel(rollup.calculatedStatus)}
            </span>
          </div>

          <div className="flex items-center gap-2 text-sm">
            <span className="font-semibold text-white">
              {rollup.metCount} of {rollup.totalObjectives} objectives Met
            </span>
            {rollup.notApplicableCount > 0 && (
              <span className="text-xs text-slate-400">({rollup.notApplicableCount} not applicable)</span>
            )}
            {rollup.notMetCount > 0 && (
              <span className="text-xs text-rose-400 font-medium">({rollup.notMetCount} not met)</span>
            )}
          </div>

          {/* Micro Progress Bar */}
          <div className="w-full sm:w-64 bg-slate-800 rounded-full h-1.5 overflow-hidden">
            <div
              className={`h-full transition-all duration-500 ${
                percentMet === 100
                  ? 'bg-gradient-to-r from-emerald-500 to-teal-400'
                  : 'bg-gradient-to-r from-cyan-500 to-blue-500'
              }`}
              style={{ width: `${percentMet}%` }}
            />
          </div>
        </div>

        {/* Bulk Action Button */}
        <div className="flex items-center gap-2 self-start md:self-auto">
          {templatedCount > 0 ? (
            <button
              type="button"
              onClick={handleBulkApplyAll}
              disabled={!canEdit || statusLocked}
              aria-describedby={statusLocked ? lockNoteId : undefined}
              className="btn-accent flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs disabled:opacity-50 disabled:cursor-not-allowed"
              title="Writes the starter template of each objective that has one and sets those objectives to In progress. Review each one, then mark it Met yourself. Objectives without a template are left as they are."
            >
              <FileText className="w-4 h-4 text-cyan-300" aria-hidden="true" />
              <span>Use starter templates ({templatedCount} of {objectives.length})</span>
            </button>
          ) : (
            <p className="text-xs text-slate-400 max-w-xs">No starter templates exist for this control&apos;s objectives. Write each narrative below.</p>
          )}
        </div>
      </div>
      {!objectiveNarrativesInSsp(controlId, activeFramework) && (
        <p className="text-xs text-slate-400">Objective narratives are kept for the assessment. The SSP prints the implementation statement written on the System Security Plan (SSP) tab.</p>
      )}
      {objectives.length > 0 && <p className="text-xs text-slate-400">{RESPONSIBILITY_TEXT.intro}</p>}

      {pendingPlan && (
        <DialogOverlay
          role="alertdialog"
          onClose={() => setPendingPlan(null)}
          className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-fadeIn"
        >
          <div className="w-full max-w-md rounded-3xl bg-slate-900 border border-slate-800 p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <DialogTitle as="h3" className="text-sm font-bold text-white">{confirmAllTitle(pendingPlan)}</DialogTitle>
            <div className="space-y-3 text-xs text-slate-300 leading-relaxed">
              <p>{confirmAllIntro(pendingPlan.filled.length)}</p>
              {pendingPlan.notesReplaced && (
                <p>The control's implementation notes ({(state.controls[controlId]?.implementationNotes ?? '').length} characters) will be replaced with {pendingPlan.filled.length} template sections.</p>
              )}
              {pendingPlan.narrativesReplaced.length > 0 && (
                <p>
                  The narratives of objectives {pendingPlan.narrativesReplaced.map((o) => `[${shownLetter(o.letter)}]`).join(', ')} differ from the template and will be replaced.
                </p>
              )}
              {pendingPlan.statusChanged.length > 0 && (
                <p>Objectives {pendingPlan.statusChanged.map((o) => `[${shownLetter(o.letter)}]`).join(', ')} will be set to In progress.</p>
              )}
              {pendingPlan.skipped.length > 0 && (
                <p>Objectives {pendingPlan.skipped.map((o) => `[${shownLetter(o.letter)}]`).join(', ')} have no starter template and are left as they are.</p>
              )}
            </div>
            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setPendingPlan(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white transition-colors"
              >
                Cancel
              </button>
              <button type="button" onClick={handleConfirmReplace} className="btn-accent px-4 py-2 rounded-xl text-xs">
                {confirmAllConfirmLabel(pendingPlan)}
              </button>
            </div>
          </div>
        </DialogOverlay>
      )}

      {naDialog && (() => {
        const naObj = objectives.find((o) => o.id === naDialog.objId);
        if (!naObj) return null;
        const naError = notApplicableReasonError(naDialog.text, starterTexts(naObj));
        const showError = naError !== null && naDialog.touched;
        return (
          <DialogOverlay
            onClose={() => setNaDialog(null)}
            className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-fadeIn"
          >
            <form
              onSubmit={(e) => { e.preventDefault(); handleConfirmNotApplicable(); }}
              className="w-full max-w-md rounded-3xl bg-slate-900 border border-slate-800 p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto"
            >
              <DialogTitle as="h3" className="text-sm font-bold text-white">Why does objective [{shownLetter(naObj.letter)}] not apply?</DialogTitle>
              <div className="space-y-2">
                <label htmlFor={`${naReasonId}-reason`} className="text-xs font-medium text-slate-300">Reason</label>
                <textarea
                  id={`${naReasonId}-reason`}
                  autoFocus
                  rows={4}
                  value={naDialog.text}
                  onChange={(e) => setNaDialog({ ...naDialog, text: e.target.value, touched: true })}
                  onBlur={() => setNaDialog((d) => (d ? { ...d, touched: true } : d))}
                  aria-invalid={showError}
                  aria-describedby={`${naReasonId}-help${showError ? ` ${naReasonId}-error` : ''}`}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-cyan-500/50 focus:border-cyan-500/50 transition-all font-sans leading-relaxed"
                />
                <p id={`${naReasonId}-help`} className="text-xs text-slate-400">The reason prints in the SSP for this objective.</p>
                {showError && <p id={`${naReasonId}-error`} className="text-xs text-rose-300">{naError}</p>}
              </div>
              <div className="flex items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setNaDialog(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white transition-colors"
                >
                  Cancel
                </button>
                <button type="submit" disabled={naError !== null} className="btn-accent px-4 py-2 rounded-xl text-xs disabled:opacity-50">
                  Mark Not applicable
                </button>
              </div>
            </form>
          </DialogOverlay>
        );
      })()}

      <p role="status" aria-live="polite" className="sr-only">{saveAnnouncement}</p>
      <div role="status" aria-live="polite">
        {bulkResult && (
          <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs flex items-center gap-2 animate-fadeIn">
            <Check className="w-4 h-4 text-emerald-400" aria-hidden="true" />
            <span>{confirmAllResultMessage(bulkResult.filled, bulkResult.skipped)}</span>
          </div>
        )}
      </div>

      {/* ── Individual Assessment Objectives List ── */}
      {missingObjectiveId && <p role="status" className="rounded-xl border border-slate-700 bg-slate-900/60 px-3 py-2 text-xs text-slate-300">{objectiveNotInChecklist(cmmcGuideObjectiveId(missingObjectiveId, activeFramework))}</p>}
      <div className="space-y-4">
        {objectives.map((obj) => {
          const isTemplateOpen = expandedTemplates[obj.id] ?? false;
          const currentNarrative =
            editingNarratives[obj.id] !== undefined
              ? editingNarratives[obj.id]
              : obj.implementationNarrative;
          const hasConfirmedNarrative = Boolean(obj.implementationNarrative?.trim());
          const isAppliedJustNow = appliedNoticeId === obj.id;
          const objHasTemplate = hasTemplate(obj);
          const narrativeId = `${narrativeBaseId}-${obj.letter}`;
          const hasDraft = editingNarratives[obj.id] !== undefined && editingNarratives[obj.id] !== obj.implementationNarrative;
          const saveView = objectiveSaveView(objectiveSaves[obj.id], { serverBacked: Boolean(currentTenant.serverBacked), canEdit, hasDraft });
          const sspBadge = objectiveSspBadge(controlId, activeFramework, obj, sspNotes);

          // Compute effective ODPs
          const effectiveOdps =
            obj.odpParameters && obj.odpParameters.length > 0
              ? obj.odpParameters
              : (() => {
                  const combined = `${obj.text} ${obj.prefilledTemplate}`;
                  const matches = [...combined.matchAll(/\[ODP:\s*([^\]]+)\]/g)];
                  const uniqueValues = Array.from(new Set(matches.map((m) => m[1].trim())));
                  return uniqueValues.map((val, idx) => ({
                    id: `${obj.id}-odp-${idx}`,
                    label: `Organization-Defined Parameter`,
                    defaultValue: val,
                    currentValue: val,
                  }));
                })();

          // Evidence attached specifically to this objective
          const linkedEvidence = state.evidenceIndex.filter((e) =>
            obj.linkedEvidenceIds?.includes(e.id)
          );

          return (
            <div
              key={obj.id}
              ref={(el) => { if (el) cardRefs.current.set(obj.id, el); else cardRefs.current.delete(obj.id); }}
              data-objective-id={obj.id} tabIndex={-1} role="group" aria-label={`Objective ${cmmcGuideObjectiveId(obj.id, activeFramework)}`}
              className={`outline-none scroll-mt-4 motion-reduce:transition-none ${highlight?.objectiveId === obj.id ? 'ring-2 ring-cyan-400 ring-offset-2 ring-offset-slate-900' : ''} p-5 rounded-2xl border transition-all duration-200 ${
                obj.status === 'MET'
                  ? 'bg-slate-900/80 border-emerald-500/30 shadow-sm shadow-emerald-950/20'
                  : obj.status === 'NOT_MET'
                  ? 'bg-slate-900/80 border-rose-500/30 shadow-sm shadow-rose-950/20'
                  : obj.status === 'IN_PROGRESS'
                  ? 'bg-slate-900/80 border-amber-500/30 shadow-sm shadow-amber-950/20'
                  : 'bg-slate-900/50 border-slate-800'
              }`}
            >
              {/* Header: Letter, Determination Text, Status Toggles */}
              <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  {/* Objective Letter Badge */}
                  <span className="shrink-0 font-mono font-bold text-sm px-2.5 py-1 rounded-xl bg-cyan-950/80 text-cyan-300 border border-cyan-500/40 shadow-sm shadow-cyan-950/40">
                    [{shownLetter(obj.letter)}]
                  </span>

                  {/* Determination Statement Text */}
                  <div className="space-y-1 min-w-0">
                    <p className="text-sm font-semibold text-slate-100 tracking-tight leading-relaxed">
                      {renderTextWithOdpBadges(obj.text)}
                    </p>
                    <div className="flex items-center gap-2 flex-wrap text-xs text-slate-400">
                      <span
                        className="font-mono text-cyan-400/80"
                        title={cmmcGuideObjectiveId(obj.id, activeFramework) !== obj.id ? `Stored as ${obj.id}` : undefined}
                      >
                        {cmmcGuideObjectiveId(obj.id, activeFramework)}
                      </span>

                      {highlight?.objectiveId === obj.id && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-cyan-500/15 text-cyan-200 border border-cyan-400/60 font-mono text-xs">
                          <RefreshCw className="w-3 h-3" aria-hidden="true" />
                          {highlight.previousStatus ? previousStatusBadge(highlight.previousStatus) : 'Opened from the objective update list'}
                        </span>
                      )}

                      {obj.scapRuleId && (
                        <span
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-800 text-slate-300 border border-slate-700 font-mono text-xs"
                          title="SCAP Security Guide rule mapped to this objective. A reference only: no scan result is linked here."
                        >
                          SCAP rule (reference): {obj.scapRuleId}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Status Toggle Buttons: toggle buttons (aria-pressed), not a radiogroup, because every choice saves */}
                {canEdit && !statusLocked ? (
                  <div role="group" aria-label={`Status of objective [${shownLetter(obj.letter)}]`} className="flex flex-wrap items-center gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800 shrink-0 self-start">
                    {OBJECTIVE_STATUS_OPTIONS.map((s) => {
                      const isSelected = obj.status === s.id;
                      const IconComponent = s.icon;
                      return (
                        <button
                          key={s.id}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => { if (!isSelected) handleStatusClick(obj, s.id); }}
                          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold transition-all border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 ${
                            isSelected
                              ? `${s.active} shadow-sm underline underline-offset-4 decoration-2`
                              : 'border-transparent text-slate-400 hover:text-slate-200 hover:bg-slate-850'
                          }`}
                        >
                          <IconComponent className="w-3.5 h-3.5" aria-hidden="true" />
                          {s.short ? <><span aria-hidden="true">{s.short}</span><span className="sr-only">{statusDisplayLabel(s.id)}</span></> : <span>{statusDisplayLabel(s.id)}</span>}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <span className={`inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-semibold border shrink-0 self-start ${OBJECTIVE_STATUS_OPTIONS.find((o) => o.id === obj.status)?.active ?? 'bg-slate-800 text-slate-300 border-slate-700'}`}>
                    <span className="sr-only">Status: </span>{statusDisplayLabel(obj.status)}
                  </span>
                )}
              </div>
              <div className="mt-2 flex flex-col gap-1.5 lg:flex-row lg:flex-wrap lg:items-start lg:gap-x-6">
                {currentTenant.serverBacked && (
                  <ObjectiveOwner objectiveId={obj.id} label={`objective ${cmmcGuideObjectiveId(obj.id, activeFramework)}`} />
                )}
                <ObjectiveResponsibilityControl
                  objective={obj}
                  letterLabel={shownLetter(obj.letter)}
                  targetLabel={`objective ${cmmcGuideObjectiveId(obj.id, activeFramework)}`}
                  providers={providers}
                  providerNames={providerNames}
                  providerStatus={providerStatus}
                  canEdit={canEdit}
                  lockedReason={activeProgram?.archived ? RESPONSIBILITY_TEXT.archived : null}
                  onSave={(r, p) => updateObjectiveResponsibility(obj.id, r, p)}
                  onAddProvider={onAddProvider}
                />
              </div>
              {saveView && (
                <p
                  id={`${narrativeId}-save`}
                  tabIndex={-1}
                  ref={(el) => { if (el) saveLineRefs.current.set(obj.id, el); else saveLineRefs.current.delete(obj.id); }}
                  className={`mt-2 flex flex-wrap items-center gap-2 text-xs lg:justify-end focus:outline-none ${saveView.tone === 'warn' ? 'text-amber-300' : saveView.tone === 'ok' ? 'text-emerald-300' : 'text-slate-400'}`}
                >
                  {saveView.tone === 'warn' ? <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> : saveView.tone === 'ok' ? <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> : <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" />}
                  <span>{saveView.text}</span>
                  {saveView.retry && (
                    <button
                      type="button"
                      onClick={() => handleRetrySave(obj)}
                      className="px-2 py-0.5 rounded-lg border border-amber-500/40 bg-amber-500/10 font-semibold text-amber-200 hover:bg-amber-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
                    >
                      Retry<span className="sr-only"> objective [{shownLetter(obj.letter)}]</span>
                    </button>
                  )}
                </p>
              )}

              {/* ── Starter template card (only for an objective that has a written template) ── */}
              {objHasTemplate ? (
              <div className="mt-4 rounded-xl border border-slate-800 bg-slate-950/60 overflow-hidden">
                <button type="button" aria-expanded={isTemplateOpen}
                  onClick={() => toggleTemplateExpand(obj.id)}
                  className="w-full text-left px-4 py-2.5 flex items-center justify-between cursor-pointer hover:bg-slate-900/60 transition-colors"
                >
                  <div className="flex items-center gap-2">
                    <FileText className="w-3.5 h-3.5 text-cyan-400" aria-hidden="true" />
                    <span className="text-xs font-semibold text-cyan-200">
                      Starter template
                    </span>
                    <span className="text-xs font-mono px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/30">
                      Sample wording: review before use
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-slate-400">
                      {isTemplateOpen ? 'Collapse' : 'Preview'}
                    </span>
                    {isTemplateOpen ? (
                      <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                    )}
                  </div>
                </button>

                {isTemplateOpen && (
                  <div className="p-4 border-t border-slate-800/80 bg-slate-900/40 space-y-3">
                    <div className="text-xs text-slate-300 leading-relaxed font-sans whitespace-pre-wrap">
                      {renderTextWithOdpBadges(obj.prefilledTemplate)}
                    </div>
                    <div className="flex items-center justify-between gap-4 pt-1">
                      <span className="text-xs text-slate-400 italic">
                        Using it writes this sample wording as objective [{shownLetter(obj.letter)}]'s narrative and sets the objective to In progress. Edit it to match your environment, then mark the objective Met yourself.
                      </span>
                      <button
                        type="button"
                        onClick={() => handleApplyPrefilled(obj)}
                        disabled={!canEdit || statusLocked}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-200 border border-cyan-500/40 hover:border-cyan-400 disabled:opacity-50 shrink-0 shadow-sm"
                      >
                        <Check className="w-3.5 h-3.5 text-cyan-300" aria-hidden="true" />
                        <span>Use template for [{shownLetter(obj.letter)}]</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
              ) : (
                <p className="mt-4 rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-2.5 text-xs text-slate-400">No starter template exists for this objective. Write how your organization meets it in the narrative below.</p>
              )}

              {/* ── Organization-Defined Parameters (ODPs) Inline Editor ── */}
              {effectiveOdps.length > 0 && (
                <div className="mt-3.5 p-3.5 rounded-xl bg-cyan-950/30 border border-cyan-500/30 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Sliders className="w-4 h-4 text-cyan-400" />
                      <span className="text-xs font-bold text-cyan-200">
                        Organization-Defined Parameters (ODPs)
                      </span>
                      <span className="text-xs font-mono px-2 py-0.5 rounded-full bg-cyan-900/60 text-cyan-300 border border-cyan-700/50">
                        NIST SP 800-53B Tailoring
                      </span>
                    </div>
                    <span className="text-xs text-cyan-300/80 font-mono">
                      {effectiveOdps.length} parameter{effectiveOdps.length > 1 ? 's' : ''}
                    </span>
                  </div>

                  <div className="space-y-2">
                    {effectiveOdps.map((param) => {
                      const customValue =
                        odpCustomValues[obj.id]?.[param.id] !== undefined
                          ? odpCustomValues[obj.id][param.id]
                          : param.currentValue || param.defaultValue;

                      return (
                        <div
                          key={param.id}
                          className="p-2.5 rounded-xl bg-slate-950/80 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs font-semibold text-slate-200">{param.label}</span>
                              <span className="text-xs font-mono text-slate-400">
                                (Default: {param.defaultValue})
                              </span>
                            </div>
                            <div className="mt-1 flex items-center gap-1.5">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-cyan-950/90 text-cyan-300 border border-cyan-400/50 font-mono text-xs font-bold">
                                <Sliders className="w-3 h-3 text-cyan-400" />
                                <span>ODP: {param.currentValue || param.defaultValue}</span>
                              </span>
                            </div>
                          </div>

                          {/* Inline "Edit Parameter" Input & Apply Button */}
                          <div className="flex items-center gap-2 shrink-0">
                            <input
                              type="text"
                              value={customValue}
                              onChange={(e) => handleOdpInputChange(obj.id, param.id, e.target.value)}
                              disabled={!canEdit}
                              placeholder="Adjust parameter..."
                              className="w-40 sm:w-48 px-2.5 py-1.5 rounded-lg bg-slate-900 border border-cyan-500/40 text-xs text-cyan-200 font-mono focus:outline-none focus:ring-1 focus:ring-cyan-400 placeholder-slate-400 disabled:opacity-50"
                            />
                            <button
                              type="button"
                              onClick={() => handleApplyOdpValue(obj, param, customValue)}
                              disabled={!canEdit || !customValue.trim()}
                              className="px-3 py-1.5 rounded-lg text-xs font-bold bg-cyan-600 hover:bg-cyan-500 text-white transition-colors flex items-center gap-1.5 shadow-sm shadow-cyan-950/40 disabled:opacity-50 shrink-0"
                              title="Update parameter value inside template and narrative"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Apply Parameter</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {odpAppliedNoticeId === obj.id && (
                    <div className="p-2 rounded-lg bg-emerald-500/20 border border-emerald-500/40 text-emerald-200 text-xs flex items-center gap-2 animate-fadeIn">
                      <Check className="w-3.5 h-3.5 text-emerald-300" />
                      <span>Organization-Defined Parameter (ODP) updated in template & narrative!</span>
                    </div>
                  )}
                </div>
              )}

              {isAppliedJustNow && (
                <div role="status" className="mt-2 p-2 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs flex items-center gap-2 animate-fadeIn">
                  <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                  <span>Starter template written to objective [{shownLetter(obj.letter)}]. Review it, then mark the objective Met.</span>
                </div>
              )}

              {/* ── Implementation Narrative Box ── */}
              <div className="mt-4 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 flex-wrap">
                  <label htmlFor={narrativeId} className="text-xs font-medium text-slate-300 flex items-center gap-2">
                    <FileText className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                    <span>{obj.status === 'NOT_APPLICABLE' ? `Reason objective [${shownLetter(obj.letter)}] does not apply` : `Narrative for objective [${shownLetter(obj.letter)}]`}</span>
                  </label>
                  {sspBadge && (
                    <span id={`${narrativeId}-ssp`} className={`text-xs font-mono px-1.5 py-0.5 rounded border ${sspBadge.kind === 'prints' ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30' : sspBadge.kind === 'starter' ? 'bg-amber-500/10 text-amber-300 border-amber-500/30' : 'bg-slate-800 text-slate-300 border-slate-700'}`}>{sspBadge.text}</span>
                  )}
                  </div>
                  {objHasTemplate && !isTemplateOpen && !hasConfirmedNarrative && (
                    <button
                      type="button"
                      onClick={() => handleApplyPrefilled(obj)}
                      disabled={!canEdit || statusLocked}
                      className="text-xs text-cyan-400 hover:text-cyan-300 flex items-center gap-1 font-semibold transition-colors disabled:opacity-50"
                    >
                      <FileText className="w-3 h-3" aria-hidden="true" />
                      <span>Use template for [{shownLetter(obj.letter)}]</span>
                    </button>
                  )}
                </div>

                <div className="relative">
                  <textarea
                    id={narrativeId}
                    aria-describedby={[sspBadge ? `${narrativeId}-ssp` : '', saveView ? `${narrativeId}-save` : ''].filter(Boolean).join(' ') || undefined}
                    rows={3}
                    value={currentNarrative}
                    onChange={(e) => handleNarrativeChange(obj.id, e.target.value)}
                    onBlur={() => handleSaveNarrative(obj.id)}
                    disabled={!canEdit}
                    placeholder={objHasTemplate ? `Describe how requirement [${shownLetter(obj.letter)}] (${obj.text}) is implemented in your enclave, or use the starter template above...` : `Describe how requirement [${shownLetter(obj.letter)}] (${obj.text}) is implemented in your enclave...`}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-cyan-500/50 focus:border-cyan-500/50 transition-all font-sans leading-relaxed disabled:opacity-60"
                  />
                  {editingNarratives[obj.id] !== undefined &&
                    editingNarratives[obj.id] !== obj.implementationNarrative && (
                      <div className="absolute bottom-2.5 right-2.5 flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleSaveNarrative(obj.id)}
                          aria-label={`Save the narrative for objective [${shownLetter(obj.letter)}]`}
                          className="px-2 py-1 rounded-md text-xs font-bold bg-cyan-600 text-white hover:bg-cyan-500 shadow-sm transition-colors"
                        >
                          Save changes
                        </button>
                      </div>
                    )}
                </div>
              </div>

              {/* ── Evidence pinned to this objective ── */}
              <div className="mt-4 pt-3 border-t border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-semibold text-slate-400 flex items-center gap-1">
                    <Paperclip className="w-3.5 h-3.5 text-slate-400" />
                    <span>Evidence:</span>
                  </span>

                  {linkedEvidence.length === 0 ? (
                    <span className="text-xs text-slate-400 italic">
                      No specific evidence files pinned yet.
                    </span>
                  ) : (
                    linkedEvidence.map((ev) => (
                      <div
                        key={ev.id}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-800 border border-slate-700 text-xs text-slate-200 font-mono shadow-sm group hover:border-cyan-500/40 transition-colors"
                      >
                        <FileCheck className="w-3 h-3 text-cyan-400" />
                        <span className="truncate max-w-[140px] text-slate-300" title={ev.name}>
                          {ev.name}
                        </span>
                        <button
                          onClick={() => setPreviewEvidence(ev)}
                          className="text-slate-400 hover:text-cyan-300 ml-1"
                          title="Preview Evidence"
                        >
                          <ExternalLink className="w-3 h-3" />
                        </button>
                        {canEdit && (
                          <button
                            onClick={() => linkEvidenceToObjective(obj.id, ev.id)}
                            className="text-slate-400 hover:text-rose-400 ml-0.5 text-xs font-bold"
                            title="Unlink from this objective"
                          >
                            ×
                          </button>
                        )}
                      </div>
                    ))
                  )}

                </div>

                {/* Evidence Attach Trigger */}
                {controlEvidence.length > 0 && canEdit && (
                  <div className="relative">
                    <button
                      onClick={() =>
                        setShowEvidenceSelectorForId(
                          showEvidenceSelectorForId === obj.id ? null : obj.id
                        )
                      }
                      className="text-xs text-slate-400 hover:text-cyan-300 flex items-center gap-1 transition-colors font-medium"
                    >
                      <Paperclip className="w-3 h-3" />
                      <span>Pin Control Evidence ({controlEvidence.length})</span>
                    </button>

                    {showEvidenceSelectorForId === obj.id && (
                      <div className="absolute right-0 bottom-full mb-2 w-72 rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl p-3 z-30 space-y-2 animate-scaleUp">
                        <div className="flex items-center justify-between pb-1 border-b border-slate-800">
                          <span className="text-xs font-bold text-white">Attach Evidence to [{shownLetter(obj.letter)}]</span>
                          <button
                            onClick={() => setShowEvidenceSelectorForId(null)}
                            className="text-slate-400 hover:text-white text-xs"
                          >
                            ×
                          </button>
                        </div>
                        <div className="max-h-48 overflow-y-auto space-y-1">
                          {controlEvidence.map((ev) => {
                            const isLinked = obj.linkedEvidenceIds?.includes(ev.id);
                            return (
                              <button
                                key={ev.id}
                                onClick={() => {
                                  linkEvidenceToObjective(obj.id, ev.id);
                                }}
                                className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between transition-colors ${
                                  isLinked
                                    ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40'
                                    : 'hover:bg-slate-800 text-slate-300'
                                }`}
                              >
                                <span className="truncate pr-2 font-mono text-xs">{ev.name}</span>
                                {isLinked && <Check className="w-3 h-3 text-cyan-400 shrink-0" />}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default ObjectiveChecklist;
