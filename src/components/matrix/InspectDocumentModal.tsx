import React, { useState, useRef, useEffect } from 'react';
import {
  X,
  BookOpen,
  ListChecks,
  FileCheck,
  CheckCircle2,
  Sparkles,
  Paperclip,
  Upload,
  Trash2,
  Eye,
  ChevronLeft,
  ChevronRight,
  Info,
  Check,
  Copy,
  Share2,
  ShieldAlert,
  HardDrive,
  Terminal,
  Download,
  RefreshCw,
  FileText,
  Sliders,
  AlertTriangle,
  Lock,
  ClipboardList,
} from 'lucide-react';
import { ControlStatus, EvidenceItem } from '../../types/cmmc';
import { ComplianceFramework } from '../../types/framework';
import { useAssessment } from '../../context/AssessmentContext';
import { NOTES_NOT_SAVED_DETAIL } from '../../data/controlSave';
import { useTenant } from '../../context/TenantContext';
import { useRecordExport } from '../../hooks/useRecordExport';
import { withEffectiveStack } from '../../data/effectiveStackProfile';
import { useStorageConfig } from '../../hooks/useStorageConfig';
import { EVIDENCE_RECORD_TEXT, evidenceHashSummary, evidenceStorageBadge, evidenceUploadFailedText, evidenceUploadHint, evidenceUploadingText, recordedSha256 } from '../../data/evidenceRecordView';
import { ErrorNotice } from '../common/ErrorNotice';
import { programScopeKey } from '../../data/programSync';
import {
  findControlDefinition,
  FRAMEWORK_REGISTRY,
  getCrossFrameworkMappings,
} from '../../data/frameworks';
import { getStigRulesForControl } from '../../data/stigs/stigCatalog';
import { StigRule } from '../../types/stig';
import { ObjectiveChecklist } from './ObjectiveChecklist';
import { CrosswalkPanel } from './CrosswalkPanel';
import { Rev2SuggestionStrip } from '../frameworkCopy/Rev2SuggestionStrip';
import { useRev3Suggestions } from '../../hooks/useFrameworkCopy';
import { isR3ControlId } from '../../data/frameworkCopy/copyView';
import { OdpPanel } from './OdpPanel';
import { SspStatementEditor, hasStatementItems } from './SspStatementEditor';
import { ImportAnalysisPanel } from './ImportAnalysisPanel';
import { generateFamilyPolicyDocument } from '../../data/reports/policyDocumentGenerator';
import { isFamilyPolicyControl } from '../../data/reports/familyPolicyControl';
import { getCascadedObjectiveNarrative } from '../../data/frameworks/policyCompiler';
import { NO_OBJECTIVE_TEMPLATE_RECORDED, NO_STACK_PROFILE_RECORDED } from '../../data/reports/documentDefaults';
import { cmmcNumberOf, withGuideTitle } from '../../data/cmmcGuide/guide';
import { cmmcDisplayId } from '../../data/cmmcGuide/displayId';
import { statusDisplayLabel } from '../../data/statusLabels';
import { frameworkGuidance } from '../../data/frameworkGuidance';
import {
  CONTROL_READ_ONLY_NOTE,
  assessmentMethodBanner,
  controlCatalogParameters,
  metWithOpenParametersWarning,
  parameterCounts,
  parameterLinkLabel,
  parameterSummaryText,
  poamPointerText,
} from '../../data/controlDialogView';
import { controlHeaderView } from '../../data/cmmcGuide/controlStatusView';
import { metRefusalMessage } from '../../data/cmmcGuide/controlStatusGuard';
import { composeImplementationStatement } from '../../data/cmmcGuide/sspStatement';
import { sspStatementLabel, sspPreviewCaption } from '../../data/cmmcGuide/sspStatementView';
import { cmmcCascadeSource, getControlObjectives } from '../../data/cmmcGuide/objectives';
import { stackValueLabel } from '../../data/stackDraftView';
import { useFipsModules } from '../../hooks/useFipsModules';
import { useVendorRegister } from '../../hooks/useVendorRegister';
import { providerNameMap } from '../../data/objectiveResponsibility';
import { NIST_800_171A_REGISTRY } from '../../data/frameworks/assessmentObjectives';
import { ErrorBoundary } from '../common/ErrorBoundary';
import { EnclaveStackSurveyModal } from '../admin/EnclaveStackSurveyModal';

import { activateOnKey } from '../../utils/a11y';
import { DialogOverlay, DialogTitle } from '../common/DialogOverlay';
import { copyText, COPY_FAILED_MESSAGE } from '../../utils/clipboard';
import { ConfirmDeleteEvidenceDialog } from '../common/ConfirmDeleteEvidenceDialog';
import { AssignControl } from '../assignments/AssignControl';
import { useAssignControlProps } from '../assignments/useAssignControlProps';
import { ASSIGNMENT_TEXT } from '../../data/assignments/assignmentsUiView';
import { lazyScreen } from '../common/LazyScreen';

// The Add vendor form is loaded only when a provider is added from a responsibility editor
const LazyVendorDialog = lazyScreen(() => import('../inventory/VendorDialog').then((m) => m.VendorDialog), { name: 'Add vendor', kind: 'dialog' });

const CONTROL_STATUS_OPTIONS: { id: ControlStatus; active: string }[] = [
  { id: 'NOT_STARTED', active: 'bg-slate-800 text-white border-slate-600' },
  { id: 'IN_PROGRESS', active: 'bg-amber-500/20 text-amber-300 border-amber-500/40' },
  { id: 'MET', active: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' },
  { id: 'NOT_MET', active: 'bg-rose-500/20 text-rose-300 border-rose-500/40' },
];

interface InspectDocumentModalProps {
  controlId?: string | null;
  onClose?: () => void;
}

const InspectDocumentModalContent: React.FC<InspectDocumentModalProps> = ({
  controlId: propControlId,
  onClose: propOnClose,
}) => {
  const {
    selectedControlId,
    setSelectedControlId,
    focusObjective,
    clearFocusObjective,
    frameworkControls,
    state,
    notesStatus,
    notesEditable,
    notesNotSaved,
    retryUnsavedNotes,
    updateControlStatus,
    updateControlNotes,
    flushControlNotes,
    applyStarterTemplate,
    uploadEvidence,
    removeEvidence,
    setPreviewEvidence,
    getObjectivesForControl,
    objectivesReady,
    requestFocus,
  } = useAssessment();

  const { canEdit, currentTenant, activeFramework, setActiveFramework, programs, activeProgram, refreshLiveData } = useTenant();
  const recordExport = useRecordExport();
  const storageConfig = useStorageConfig(currentTenant);
  // #230: the active program's stack profile, else the organization's
  const stackTenant = React.useMemo(() => withEffectiveStack(currentTenant, activeProgram), [currentTenant, activeProgram]);

  // Primary active tab defaults to 'objectives' as specified
  const [activeTab, setActiveTab] = useState<
    'objectives' | 'narrative' | 'guidance' | 'evidence' | 'mappings' | 'stigs' | 'living_policy'
  >('objectives');

  const [templateFilter, setTemplateFilter] = useState<'all' | 'm365' | 'gcp' | 'activedirectory' | 'physical'>('all');
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [hashMismatchFor, setHashMismatchFor] = useState<string | null>(null);
  const [uploadFailure, setUploadFailure] = useState<{ key: string; message: string } | null>(null);
  const [templateAppliedNotice, setTemplateAppliedNotice] = useState<boolean>(false);
  const [copiedHash, setCopiedHash] = useState<string | null>(null);
  const [appliedStigRuleId, setAppliedStigRuleId] = useState<string | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState<boolean>(false);
  const [recompileCount, setRecompileCount] = useState<number>(0);
  const [recompileNotice, setRecompileNotice] = useState<boolean>(false);
  const [copiedPolicy, setCopiedPolicy] = useState<boolean>(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [copyFailedKey, setCopyFailedKey] = useState<string | null>(null);
  const notesNotSavedId = React.useId();
  const notesTextareaId = React.useId();
  const [policyViewMode, setPolicyViewMode] = useState<'preview' | 'raw'>('preview');
  const [isSurveyModalOpen, setIsSurveyModalOpen] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pendingDelete, setPendingDelete] = useState<EvidenceItem | null>(null);
  const evidenceTabRef = useRef<HTMLButtonElement>(null);
  const [statusAnnouncement, setStatusAnnouncement] = useState('');
  const statusGroupLabelId = React.useId();
  const metReasonId = React.useId();
  const statusNoteId = React.useId();
  const sspPreviewHeadingId = React.useId();
  const statusButtonRefs = useRef(new Map<ControlStatus, HTMLButtonElement>());

  const activeId = propControlId !== undefined ? propControlId : selectedControlId;
  useEffect(() => { setStatusAnnouncement(''); }, [activeId]);

  const controlIndex = activeId ? frameworkControls.findIndex((c) => c.id === activeId) : -1;
  const fallbackDef = activeId && controlIndex < 0 ? findControlDefinition(activeId) : undefined;
  const control = activeId
    ? (controlIndex >= 0 ? frameworkControls[controlIndex] : fallbackDef && withGuideTitle(fallbackDef))
    : null;

  const getFamilyPrefix = (id?: string, domain?: string): string => {
    if (domain && domain.length <= 4) return domain.toUpperCase();
    if (!id) return '';
    if (id.includes('-')) {
      const part = id.split('-')[0];
      if (part.includes('.')) return part.split('.')[0].toUpperCase();
      return part.toUpperCase();
    }
    if (id.startsWith('3.1.')) return 'AC';
    if (id.startsWith('3.2.')) return 'AT';
    if (id.startsWith('3.3.')) return 'AU';
    if (id.startsWith('3.4.')) return 'CM';
    if (id.startsWith('3.5.')) return 'IA';
    if (id.startsWith('3.6.')) return 'IR';
    if (id.startsWith('3.7.')) return 'MA';
    if (id.startsWith('3.8.')) return 'MP';
    if (id.startsWith('3.9.')) return 'PS';
    if (id.startsWith('3.10.')) return 'PE';
    if (id.startsWith('3.11.')) return 'RA';
    if (id.startsWith('3.12.')) return 'CA';
    if (id.startsWith('3.13.')) return 'SC';
    if (id.startsWith('3.14.')) return 'SI';
    return (id.split('.')[0] || '').toUpperCase();
  };

  const isPolicyControl = isFamilyPolicyControl(control?.id);
  const familyPrefix = getFamilyPrefix(control?.id, control?.domain);
  const familyTitle = control?.domainName || control?.domain || familyPrefix;

  // Escape is handled by the shared <DialogOverlay> (top-most dialog only), not by a window listener here

  // Moving to another control, tenant or program closes a pending confirmation
  useEffect(() => { setPendingDelete(null); setAddProvider(null); }, [activeId, currentTenant?.id, activeProgram?.id]);

  // Tab sync: reset to 'objectives' if the inspected control is not a -1 policy control
  useEffect(() => {
    if (!isPolicyControl && activeTab === 'living_policy') {
      setActiveTab('objectives');
    }
  }, [isPolicyControl, activeTab]);

  // Opened on one objective (the objective update's review list): show the objectives tab
  useEffect(() => {
    if (focusObjective && focusObjective.controlId === activeId) setActiveTab('objectives');
  }, [focusObjective, activeId]);

  const compiledFamilyControls = React.useMemo(() => {
    if (!isPolicyControl || !familyPrefix) return [];
    const norm = familyPrefix.split('-')[0].trim().toUpperCase();
    const byNumber = (a: { controlNumber: string }, b: { controlNumber: string }) =>
      a.controlNumber.localeCompare(b.controlNumber, undefined, { numeric: true, sensitivity: 'base' });
    if (activeFramework === 'CMMC_L1' || activeFramework === 'CMMC_L2') {
      // A CMMC program lists the guide's requirements and objectives (not the 800-171A registry's): each objective is told from the
      // template it carried over from the earlier catalog, or says it has none
      return frameworkControls
        .map((c) => ({ c, number: cmmcNumberOf(c.id) }))
        .filter(({ c, number }) => number && ((c.domain || '').toUpperCase() === norm || c.id.toUpperCase().startsWith(`${norm}.`)))
        .map(({ c, number }) => ({
          controlNumber: number as string,
          title: withGuideTitle(c).title,
          objectives: getControlObjectives(c.id, c.title, undefined, undefined, activeFramework).map((o) => {
            const src = cmmcCascadeSource(c.id, o.letter, activeFramework);
            return { letter: o.letter, text: o.text, templateKey: src?.key, templateLetter: src?.letter };
          }),
        }))
        .sort(byNumber);
    }
    return Object.values(NIST_800_171A_REGISTRY)
      .filter((reg) => (reg.family || '').toUpperCase() === norm)
      .map((reg) => ({
        controlNumber: reg.controlNumber,
        title: reg.title,
        objectives: reg.objectives.map((o) => ({ letter: o.letter, text: o.text, templateKey: reg.controlNumber, templateLetter: o.letter })),
      }))
      .sort(byNumber);
  }, [isPolicyControl, familyPrefix, frameworkControls, activeFramework]);

  // CMVP certificates recorded on the Security Protection Assets: cited by the 3.13.11 policy text
  const cryptoModules = useFipsModules();

  const compiledPolicyMarkdown = React.useMemo(() => {
    if (!isPolicyControl || !currentTenant || !familyPrefix) return '';
    return generateFamilyPolicyDocument(stackTenant, familyPrefix, familyTitle, activeFramework, cryptoModules);
  }, [isPolicyControl, currentTenant, stackTenant, familyPrefix, familyTitle, activeFramework, recompileCount, cryptoModules]);

  // Who owns this control (#253): a label only, for server-backed organizations
  const ownerProps = useAssignControlProps('control', control?.id ?? '', 'owner', control ? cmmcDisplayId(control.id, activeFramework) : '');

  // What the Rev. 2 program suggests for this Rev. 3 control (#255); off for every other framework
  const rev2 = useRev3Suggestions(activeFramework === 'NIST_800_171_R3' && isR3ControlId(activeId ?? ''));

  // Service providers for the objectives' responsibility labels and the SSP preview (#252); a browser-only organization has none
  const vendorReg = useVendorRegister();
  const providerNames = React.useMemo(() => providerNameMap(vendorReg.vendors), [vendorReg.vendors]);
  // "Add a provider" from a responsibility editor: the Add vendor form stacked over this dialog; `done` hands the new vendor's id back to the editor
  const [addProvider, setAddProvider] = useState<{ key: number; done: (id: string | null) => void } | null>(null);
  const addedIdRef = useRef<string | null>(null);

  // Guard return ONLY AFTER all useState, useContext, useMemo, and useEffect hooks have been unconditionally initialized
  if (!activeId || !control) return null;

  const rev2Data = rev2.load.status === 'ready' ? rev2.load.data : null;
  const rev2Suggestion = rev2Data?.suggestions.find((s) => s.controlId === control.id) ?? null;
  const rev2SourceName = rev2Data?.sourceProgramId ? programs.find((p) => p.id === rev2Data.sourceProgramId)?.name ?? null : null;

  const currentFramework = control.framework || activeFramework;

  // Why this control's notes are not on the server, with a Retry for a plain failure. Never repeats the notes.
  const notesNotSavedReason = notesNotSaved[control.id];
  const notesNotSavedMarker = notesNotSavedReason ? (
    <div id={notesNotSavedId} className="flex flex-wrap items-center gap-2 px-1 text-xs text-amber-300">
      <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span className="font-semibold">Not saved</span>
      <span className="text-amber-200/90">{NOTES_NOT_SAVED_DETAIL[notesNotSavedReason]}</span>
      {notesNotSavedReason === 'failed' && canEdit && notesEditable && (
        <button type="button" onClick={() => void retryUnsavedNotes(control.id)}
          className="px-2 py-0.5 rounded-lg border border-amber-500/40 bg-amber-500/10 font-semibold text-amber-200 hover:bg-amber-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500">
          Retry
        </button>
      )}
    </div>
  ) : null;
  const currentFrameworkDef = FRAMEWORK_REGISTRY[currentFramework] || FRAMEWORK_REGISTRY.CMMC_L1;

  const ctrlState = state.controls[control.id] || {
    id: control.id,
    tenantId: currentTenant.id,
    status: 'NOT_STARTED',
    implementationNotes: '',
    responsibleRole: 'IT / Security Lead',
    lastUpdated: new Date().toISOString(),
    tags: [],
  };

  const domainInfo = currentFrameworkDef.domains[control.domain] || {
    code: control.domain,
    name: control.domainName || control.domain,
    description: '',
    totalControls: 0,
    iconName: 'Shield',
    color: '#06b6d4',
  };

  const authorityRef =
    control.authorityReference ||
    control.farReference ||
    'NIST SP 800-171 Requirement';
  const controlEvidence = state.evidenceIndex.filter((e) => e.controlId === control.id);
  const objectives = getObjectivesForControl(control.id);
  const metObjectivesCount = objectives.filter((o) => o.status === 'MET').length;

  // The recorded status (what is stored) and what the objectives add up to are told apart; Met is refused while objectives are open
  const statusEditable = canEdit && notesEditable;
  const storedStatus = ctrlState.status as ControlStatus;
  const paramCounts = parameterCounts(controlCatalogParameters(control), ctrlState.implementationNotes || '');
  const paramSummary = parameterSummaryText(paramCounts, notesEditable);
  const paramWarning = notesEditable ? metWithOpenParametersWarning(storedStatus, paramCounts) : null;
  const poamPointer = poamPointerText(storedStatus, frameworkGuidance(activeFramework).poamPermitted);
  const method = assessmentMethodBanner(control.framework, activeFramework);
  const header = objectivesReady
    ? controlHeaderView({ controlId: control.id, framework: activeFramework, stored: storedStatus, objectives })
    : { metRefusal: null, note: null };
  const announce = (text: string) => { setStatusAnnouncement(''); requestAnimationFrame(() => setStatusAnnouncement(text)); };
  const handleStatusClick = (next: ControlStatus, blocked: boolean) => {
    if (blocked) { announce(header.metRefusal ?? ''); return; }
    if (storedStatus === next) return;                       // no duplicate save or ledger entry
    const d = updateControlStatus(control.id, next);
    if (!d.allowed) announce(metRefusalMessage(d));
    else if (next === 'MET' && notesEditable && paramCounts.open > 0) announce(metWithOpenParametersWarning('MET', paramCounts) ?? '');
  };
  const handleFixStatus = (to: ControlStatus) => {
    const d = updateControlStatus(control.id, to);
    if (!d.allowed) return;
    announce(`Recorded status set to ${statusDisplayLabel(to)}.`);
    requestAnimationFrame(() => statusButtonRefs.current.get(to)?.focus());   // the note and its button disappear
  };
  const statementLabel = sspStatementLabel(control.id, activeFramework);
  const composed = composeImplementationStatement(control.id, ctrlState.implementationNotes, state.objectives, activeFramework, { providerNames });

  // Mappings
  const rawMappings =
    control.mappings && control.mappings.length > 0
      ? control.mappings
      : getCrossFrameworkMappings(control.id).map((m) => ({
          targetFramework: m.targetFramework === currentFramework ? m.sourceFramework : m.targetFramework,
          targetControlId: m.targetControlId === control.id ? m.sourceControlId : m.targetControlId,
          targetTitle: m.notes,
          mappingType: m.mappingType,
        }));

  // DISA STIG Benchmark mappings
  const mappedStigRules = getStigRulesForControl(control.id);

  const handleRecompile = () => {
    setRecompileCount((prev) => prev + 1);
    setRecompileNotice(true);
    setTimeout(() => setRecompileNotice(false), 3000);
  };

  const handleExportPolicyMarkdown = () => {
    const filename = `${familyPrefix}_Family_Living_Policy_${currentTenant.cageCode || 'Enclave'}.md`;
    const blob = new Blob([compiledPolicyMarkdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    void recordExport('FAMILY_POLICY', 'md');
  };

  const handleCopyPolicyMarkdown = () => {
    void copyText(compiledPolicyMarkdown).then((ok) => {
      setCopyFailed(!ok);
      if (!ok) return;
      setCopiedPolicy(true);
      setTimeout(() => setCopiedPolicy(false), 2000);
    });
  };

  const handleClose = () => {
    clearFocusObjective();
    if (propOnClose) {
      propOnClose();
    } else {
      setSelectedControlId(null);
    }
  };

  const handleOpenPoam = () => { handleClose(); requestFocus('poam_control', control.id, 'poam'); };

  const handlePrev = () => {
    clearFocusObjective();
    if (controlIndex > 0) {
      const prevControl = frameworkControls[controlIndex - 1];
      setSelectedControlId(prevControl.id);
    }
  };

  const handleNext = () => {
    clearFocusObjective();
    if (controlIndex >= 0 && controlIndex < frameworkControls.length - 1) {
      const nextControl = frameworkControls[controlIndex + 1];
      setSelectedControlId(nextControl.id);
    }
  };

  // The control and program an upload belongs to: its failure notice and hash warning show only there
  const uploadKey = `${programScopeKey(currentTenant.id, activeProgram?.id)}|${control.id}`;

  // One file failing does not stop the others; the notice counts the failures and never names a file
  const uploadFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setIsUploading(true);
    setHashMismatchFor(null);
    setUploadFailure(null);
    let failed = 0;
    for (const file of files) {
      try {
        const uploaded = await uploadEvidence(control.id, file);
        if (uploaded.hashMismatch === true) setHashMismatchFor(uploadKey);
      } catch {
        failed++;
      }
    }
    const message = evidenceUploadFailedText(failed, files.length);
    if (message) setUploadFailure({ key: uploadKey, message });
    setIsUploading(false);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    await uploadFiles(Array.from(e.target.files ?? []));
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleFileDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingOver(false);
    if (!canEdit) return;
    await uploadFiles(Array.from(e.dataTransfer.files));
  };

  const handleApplyTemplate = (narrative: string) => {
    applyStarterTemplate(control.id, narrative);
    setTemplateAppliedNotice(true);
    setTimeout(() => setTemplateAppliedNotice(false), 3000);
  };

  const handleCopyHash = (hash?: string) => {
    if (!hash) return;
    void copyText(hash).then((ok) => {
      if (!ok) { setCopyFailedKey(hash); return; }
      setCopyFailedKey(null);
      setCopiedHash(hash);
      setTimeout(() => setCopiedHash(null), 2000);
    });
  };

  const handleApplyStigNarrative = (rule: StigRule) => {
    if (!canEdit) return; // the button is disabled and CONTROL_READ_ONLY_NOTE is shown at the top of the dialog
    let newNotes = `[DISA STIG Baseline - ${rule.vulnId} / ${rule.ruleVersion}]:\n${rule.policyNarrative}`;
    if (ctrlState.implementationNotes && ctrlState.implementationNotes.trim()) {
      if (!ctrlState.implementationNotes.includes(rule.policyNarrative)) {
        newNotes = `${ctrlState.implementationNotes}\n\n[DISA STIG Baseline - ${rule.vulnId}]:\n${rule.policyNarrative}`;
      } else {
        newNotes = ctrlState.implementationNotes;
      }
    }
    updateControlNotes(control.id, newNotes);
    setAppliedStigRuleId(rule.id);
    setTimeout(() => setAppliedStigRuleId(null), 2500);
  };

  const starterTemplates = control.starterTemplates || [];
  const filteredTemplates = starterTemplates.filter((t) => {
    if (templateFilter === 'all') return true;
    return t.category === templateFilter;
  });

  // Jumping to another framework switches to a program of that framework: without one there is nowhere to go
  const canJumpTo = (targetFramework: ComplianceFramework): boolean =>
    targetFramework === activeFramework || programs.some((p) => !p.archived && p.framework === targetFramework);

  const handleNavigateToMapped = (targetFramework: ComplianceFramework, targetControlId: string) => {
    if (!canJumpTo(targetFramework)) return;
    if (FRAMEWORK_REGISTRY[targetFramework]) {
      setActiveFramework(targetFramework);
    }
    setSelectedControlId(targetControlId);
  };

  return (
    <DialogOverlay onClose={handleClose} className="no-print fixed inset-0 z-50 overflow-y-auto bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 animate-fadeIn">
      <span role="status" aria-live="polite" className="sr-only">{copyFailedKey ? COPY_FAILED_MESSAGE : ''}</span>
      <span role="status" aria-live="polite" className="sr-only">{statusAnnouncement}</span>
      <div className="bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-5xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden animate-scaleUp">
        {/* ── Top Header ── */}
        <div className="px-6 py-4 bg-slate-850 border-b border-slate-800 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 flex-wrap">
            <span
              className="font-mono font-bold text-sm tracking-wide px-3 py-1 rounded-xl bg-cyan-950/60 text-cyan-300 border border-cyan-500/40 shadow-sm shadow-cyan-950/40"
              title={cmmcDisplayId(control.id, activeFramework) !== control.id ? `Stored as ${control.id}` : undefined}
            >
              {cmmcDisplayId(control.id, activeFramework)}
            </span>
            <span
              className="text-xs font-semibold px-2.5 py-0.5 rounded-lg"
              style={{
                backgroundColor: `${domainInfo.color}15`,
                color: domainInfo.color,
                border: `1px solid ${domainInfo.color}30`,
              }}
            >
              {domainInfo.name}
            </span>
            <span className="hidden sm:inline text-xs font-mono text-slate-400 bg-slate-800 px-2 py-0.5 rounded border border-slate-700">
              {authorityRef}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {/* Prev / Next controls */}
            {frameworkControls.length > 0 && (
              <div className="flex items-center gap-1 mr-2 bg-slate-800 rounded-xl p-1 border border-slate-700">
                <button
                  type="button"
                  onClick={handlePrev}
                  disabled={controlIndex <= 0}
                  className="p-1 rounded-lg text-slate-400 hover:text-white disabled:opacity-30 disabled:hover:text-slate-400 transition-colors"
                  title="Previous Control"
                  aria-label="Previous control"
                >
                  <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                </button>
                <span className="text-xs font-mono text-slate-400 px-1">
                  {controlIndex >= 0 ? `${controlIndex + 1}/${frameworkControls.length}` : control.id}
                </span>
                <button
                  type="button"
                  onClick={handleNext}
                  disabled={controlIndex < 0 || controlIndex === frameworkControls.length - 1}
                  className="p-1 rounded-lg text-slate-400 hover:text-white disabled:opacity-30 disabled:hover:text-slate-400 transition-colors"
                  title="Next Control"
                  aria-label="Next control"
                >
                  <ChevronRight className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            )}

            {/* Fluid Close Trigger */}
            <button
              type="button"
              onClick={handleClose}
              className="modal-close-trigger p-1.5 rounded-xl bg-slate-800 text-slate-400 hover:text-white hover:bg-slate-700 transition-colors"
              title="Close modal"
              aria-label="Close"
            >
              <X className="w-5 h-5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {!canEdit && (
          <p className="px-6 py-2 bg-slate-950/60 border-b border-slate-800 text-xs text-slate-300 flex items-center gap-2 shrink-0">
            <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
            <span>{CONTROL_READ_ONLY_NOTE}</span>
          </p>
        )}

        {/* ── Title & Status Strip ── */}
        <div className="px-6 py-4 bg-slate-900 border-b border-slate-800/80 flex flex-col md:flex-row md:items-center justify-between gap-4 shrink-0">
          <div>
            <DialogTitle as="h2" className="text-xl font-bold text-white tracking-tight">{control.title}</DialogTitle>
            <p className="text-xs text-slate-400 mt-0.5">{control.plainEnglishSummary}</p>
            {currentTenant.serverBacked
              ? <div className="mt-2"><AssignControl {...ownerProps} showHint /></div>
              : <p className="mt-2 text-[11px] text-slate-400">{ASSIGNMENT_TEXT.browserOnly}</p>}
          </div>

          {/* Workflow Status Selector */}
          <div className="flex flex-col items-start md:items-end gap-1.5 shrink-0 self-start md:self-auto md:max-w-sm">
            <span id={statusGroupLabelId} className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Recorded status</span>
            {statusEditable ? (
              <div role="group" aria-labelledby={statusGroupLabelId} className="flex flex-wrap items-center gap-1.5 bg-slate-950 p-1 rounded-2xl border border-slate-800">
                {CONTROL_STATUS_OPTIONS.map((s) => {
                  const isSelected = storedStatus === s.id;
                  const blocked = s.id === 'MET' && header.metRefusal !== null && !isSelected;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      ref={(el) => { if (el) statusButtonRefs.current.set(s.id, el); else statusButtonRefs.current.delete(s.id); }}
                      aria-pressed={isSelected}
                      aria-disabled={blocked || undefined}
                      aria-describedby={s.id === 'MET' && header.metRefusal ? (header.note?.tone === 'warn' ? statusNoteId : metReasonId) : undefined}
                      onClick={() => handleStatusClick(s.id, blocked)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 ${
                        isSelected ? `${s.active} underline underline-offset-4 decoration-2` : blocked ? 'border-transparent text-slate-500 cursor-not-allowed' : 'border-transparent text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {statusDisplayLabel(s.id)}
                    </button>
                  );
                })}
              </div>
            ) : (
              <span className={`inline-flex items-center px-3 py-1.5 rounded-xl text-xs font-semibold border ${CONTROL_STATUS_OPTIONS.find((o) => o.id === storedStatus)?.active ?? 'bg-slate-800 text-white border-slate-600'}`}>
                {statusDisplayLabel(storedStatus)}
              </span>
            )}
            {canEdit && !notesEditable && <p className="text-xs text-amber-300 md:text-right">Not loaded from the server yet, so the status cannot be changed.</p>}
            {statusEditable && header.metRefusal && storedStatus !== 'MET' && (
              <p id={metReasonId} className="text-xs text-slate-400 md:text-right">{header.metRefusal}</p>
            )}
            {header.note && (
              <div id={statusNoteId} className={`flex flex-wrap items-center gap-2 text-xs md:justify-end ${header.note.tone === 'warn' ? 'text-amber-300' : 'text-slate-400'}`}>
                {header.note.tone === 'warn' ? <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" /> : <Info className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
                <span>{header.note.text}</span>
                {header.note.fixTo && statusEditable && !activeProgram?.archived && (
                  <button
                    type="button"
                    onClick={() => handleFixStatus(header.note!.fixTo!)}
                    className="px-2 py-0.5 rounded-lg border border-amber-500/40 bg-amber-500/10 font-semibold text-amber-200 hover:bg-amber-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
                  >
                    Set to {statusDisplayLabel(header.note.fixTo)}
                  </button>
                )}
              </div>
            )}
            {paramWarning && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-amber-300 md:justify-end">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{paramWarning}</span>
                <button
                  type="button"
                  onClick={() => setActiveTab('narrative')}
                  className="px-2 py-0.5 rounded-lg border border-amber-500/40 bg-amber-500/10 font-semibold text-amber-200 hover:bg-amber-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
                >
                  Open the SSP tab
                </button>
              </div>
            )}
            {poamPointer && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 md:justify-end">
                <ClipboardList className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{poamPointer}</span>
                <button
                  type="button"
                  onClick={handleOpenPoam}
                  className="px-2 py-0.5 rounded-lg border border-slate-700 bg-slate-800 font-semibold text-cyan-300 hover:bg-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
                >
                  Open the POA&amp;M
                </button>
              </div>
            )}
          </div>
        </div>

        {rev2Suggestion?.suggested && (
          <Rev2SuggestionStrip key={control.id} controlId={control.id} suggestion={rev2Suggestion} currentStatus={storedStatus} sourceProgramName={rev2SourceName} statusLoaded={notesEditable}
            onReload={() => { void refreshLiveData().catch(() => undefined); void rev2.reload(); }} />
        )}

        {/* ── Assessment method banner (follows the program's framework, #326) ── */}
        <div className="px-6 py-3 bg-gradient-to-r from-cyan-950/70 via-slate-900 to-indigo-950/60 border-b border-cyan-500/30 flex items-center gap-3 shrink-0">
          <ShieldAlert className="w-5 h-5 text-cyan-400 shrink-0 animate-pulse motion-reduce:animate-none" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-xs font-bold text-cyan-200 tracking-wide">{method.title}</p>
            <p className="text-xs text-slate-400">{method.body}</p>
          </div>
        </div>

        {/* ── Navigation Tabs ── */}
        <div className="px-6 border-b border-slate-800 flex items-center gap-6 text-sm font-semibold text-slate-400 shrink-0 overflow-x-auto">
          {/* PRIMARY TAB: Assessment Objectives */}
          <button
            onClick={() => setActiveTab('objectives')}
            className={`py-3 flex items-center gap-2 border-b-2 transition-colors shrink-0 ${
              activeTab === 'objectives'
                ? 'border-cyan-400 text-cyan-300 font-bold'
                : 'border-transparent hover:text-slate-200'
            }`}
          >
            <ListChecks className="w-4 h-4 text-cyan-400" />
            <span>Assessment Objectives</span>
            <span className="badge text-xs px-1.5 py-0.5 rounded-full bg-cyan-950 text-cyan-300 border border-cyan-800/60 font-mono">
              {metObjectivesCount}/{objectives.length}
            </span>
          </button>

          <button
            onClick={() => setActiveTab('narrative')}
            className={`py-3 flex items-center gap-2 border-b-2 transition-colors shrink-0 ${
              activeTab === 'narrative'
                ? 'border-cyan-400 text-cyan-300'
                : 'border-transparent hover:text-slate-200'
            }`}
          >
            <Sparkles className="w-4 h-4" />
            <span>System Security Plan (SSP)</span>
          </button>

          <button
            ref={evidenceTabRef}
            type="button"
            onClick={() => setActiveTab('evidence')}
            className={`py-3 flex items-center gap-2 border-b-2 transition-colors shrink-0 ${
              activeTab === 'evidence'
                ? 'border-cyan-400 text-cyan-300'
                : 'border-transparent hover:text-slate-200'
            }`}
          >
            <Paperclip className="w-4 h-4" />
            <span>Evidence Vault ({controlEvidence.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('guidance')}
            className={`py-3 flex items-center gap-2 border-b-2 transition-colors shrink-0 ${
              activeTab === 'guidance'
                ? 'border-cyan-400 text-cyan-300'
                : 'border-transparent hover:text-slate-200'
            }`}
          >
            <BookOpen className="w-4 h-4" />
            <span>Auditor Guidance</span>
          </button>

          <button
            onClick={() => setActiveTab('mappings')}
            className={`py-3 flex items-center gap-2 border-b-2 transition-colors shrink-0 ${
              activeTab === 'mappings'
                ? 'border-cyan-400 text-cyan-300'
                : 'border-transparent hover:text-slate-200'
            }`}
          >
            <Share2 className="w-4 h-4" />
            <span>Cross-Framework Mappings ({rawMappings.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('stigs')}
            className={`py-3 flex items-center gap-2 border-b-2 transition-colors shrink-0 ${
              activeTab === 'stigs'
                ? 'border-cyan-400 text-cyan-300 font-bold'
                : 'border-transparent hover:text-slate-200'
            }`}
          >
            <Terminal className="w-4 h-4" />
            <span>STIG Hardening ({mappedStigRules.length})</span>
          </button>

          {/* Generated Living Policy Tab Button (for the first requirement of a family) */}
          {isPolicyControl && (
            <button
              onClick={() => setActiveTab('living_policy')}
              className={`py-3 flex items-center gap-2 border-b-2 transition-colors shrink-0 ${
                activeTab === 'living_policy'
                  ? 'border-cyan-400 text-cyan-300 font-bold'
                  : 'border-transparent hover:text-slate-200'
              }`}
            >
              <FileText className="w-4 h-4 text-cyan-400" />
              <span>Generated Living Policy</span>
              <span className="badge text-xs px-1.5 py-0.5 rounded-full bg-cyan-950 text-cyan-300 border border-cyan-800/60 font-mono">
                LIVE STACK
              </span>
            </button>
          )}
        </div>

        {/* ── Scrollable Tab Body ── */}
        <div className="p-6 overflow-y-auto flex-1 min-h-[420px]">
          {/* 1. PRIMARY TAB: Objective-Level Evaluation */}
          {activeTab === 'objectives' && (
            <div className="space-y-4">
              <p className="text-xs text-slate-400">
                <strong className="text-slate-200">Audit view.</strong> Assess each determination statement and see what an SSP import found for this control.
                To write how the control is implemented, use the <button type="button" onClick={() => setActiveTab('narrative')} className="underline text-cyan-300 hover:text-cyan-200">System Security Plan (SSP)</button> tab.
              </p>
              {paramSummary && (
                <p className="text-xs text-slate-400 flex flex-wrap items-center gap-2">
                  <Sliders className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{paramSummary}</span>
                  <button type="button" onClick={() => setActiveTab('narrative')} className="underline text-cyan-300 hover:text-cyan-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 rounded">{parameterLinkLabel(paramCounts)}</button>
                </p>
              )}
              <ImportAnalysisPanel controlId={control.id} tenantId={currentTenant.id} programId={activeProgram?.id ?? null} />
              <ObjectiveChecklist controlId={control.id} focusObjective={focusObjective && focusObjective.controlId === control.id ? focusObjective : null} onFocusHandled={clearFocusObjective} providers={vendorReg.vendors} providerStatus={vendorReg.status} onAddProvider={vendorReg.canEdit ? (done) => { addedIdRef.current = null; setAddProvider({ key: Date.now(), done }); } : undefined} />
            </div>
          )}

          {/* 2. Implementation Narrative & SSP Tab */}
          {activeTab === 'narrative' && (
            <div className="space-y-6">
              {templateAppliedNotice && (
                <div className="p-3 rounded-xl bg-cyan-950/80 border border-cyan-500/40 text-cyan-300 text-xs flex items-center gap-2 animate-fadeIn">
                  <Check className="w-4 h-4 text-cyan-400" />
                  <span>Starter implementation template successfully applied to this control!</span>
                </div>
              )}

              {hasStatementItems(control) ? (
                <div className="space-y-3">
                  <p className="text-xs text-slate-400">
                    <strong className="text-slate-200">Authoring view.</strong> Describe how each item of this control is met. The answers are saved in the control&apos;s implementation narrative, under a &quot;Statement a:&quot; line for each item.
                    To assess objectives or review an SSP import, use the <button type="button" onClick={() => setActiveTab('objectives')} className="underline text-cyan-300 hover:text-cyan-200">Assessment Objectives</button> tab.
                  </p>
                  <SspStatementEditor control={control} notes={ctrlState.implementationNotes || ''} canEdit={canEdit && notesEditable} tenantId={currentTenant.id} onNotesChange={(next) => updateControlNotes(control.id, next)} onNotesBlur={() => flushControlNotes(control.id)} />
                  {notesNotSavedMarker}
                  {(notesStatus === 'loading' || notesStatus === 'unavailable') && (
                    <p role="status" className="text-xs text-amber-300">
                      {notesStatus === 'loading'
                        ? 'Loading implementation notes from the server…'
                        : 'Implementation notes could not be loaded from the server. They are not kept in this browser, so editing is off until the server is reachable.'}
                    </p>
                  )}
                </div>
              ) : (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label htmlFor={notesTextareaId} className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                    {statementLabel.label}
                  </label>
                  <span className="text-xs text-slate-400">
                    {ctrlState.lastUpdated ? `Last modified ${new Date(ctrlState.lastUpdated).toLocaleDateString()}` : ''}
                  </span>
                </div>
                <p className="text-xs text-slate-400">{statementLabel.help}</p>
                <textarea
                  id={notesTextareaId}
                  aria-describedby={notesNotSavedReason ? notesNotSavedId : undefined}
                  rows={8}
                  value={ctrlState.implementationNotes || ''}
                  onChange={(e) => updateControlNotes(control.id, e.target.value)}
                  onBlur={() => flushControlNotes(control.id)}
                  disabled={!canEdit || !notesEditable}
                  placeholder="Detail your organizational implementation for this requirement across people, processes, and technology..."
                  className="w-full p-4 rounded-2xl bg-slate-950 border border-slate-800 text-sm text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-cyan-500/40 focus:border-cyan-500/60 transition-all font-mono leading-relaxed disabled:opacity-60"
                />
                {notesNotSavedMarker}
                {(notesStatus === 'loading' || notesStatus === 'unavailable') && (
                  <p role="status" className="text-xs text-amber-300">
                    {notesStatus === 'loading'
                      ? 'Loading implementation notes from the server…'
                      : 'Implementation notes could not be loaded from the server. They are not kept in this browser, so editing is off until the server is reachable.'}
                  </p>
                )}
                <OdpPanel control={control} notes={ctrlState.implementationNotes || ''} canEdit={canEdit && notesEditable} tenantId={currentTenant.id} onNotesChange={(next) => updateControlNotes(control.id, next)} />
              </div>
              )}

              <section aria-labelledby={sspPreviewHeadingId} className="space-y-2 pt-4 border-t border-slate-800">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <h4 id={sspPreviewHeadingId} className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-2">
                    <FileCheck className="w-3.5 h-3.5 text-cyan-400" aria-hidden="true" /><span>What the SSP prints for this control</span>
                  </h4>
                  <span className="text-xs text-slate-400">Read-only preview</span>
                </div>
                {composed.text.trim() === '' ? (
                  <p className="rounded-2xl border border-dashed border-slate-700 bg-slate-950/40 p-4 text-xs text-slate-400 italic">Nothing prints for this control yet.</p>
                ) : (
                  <div
                    tabIndex={0}
                    aria-labelledby={sspPreviewHeadingId}
                    className="max-h-80 overflow-y-auto rounded-2xl border border-slate-800 bg-slate-950/60 p-4 text-sm text-slate-200 leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere] font-sans focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
                  >
                    {composed.text}
                  </div>
                )}
                <p className="text-xs text-slate-400">{sspPreviewCaption(control.id, activeFramework, composed.objectiveLetters)}</p>
              </section>

              {/* Starter Templates */}
              {starterTemplates.length > 0 && (
                <div className="space-y-4 pt-4 border-t border-slate-800">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-sm font-bold text-white flex items-center gap-2">
                        <Sparkles className="w-4 h-4 text-cyan-400" />
                        <span>Pre-Packaged Architecture Templates</span>
                      </h4>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Adopt pre-written compliance statements for popular cloud and on-prem baselines.
                      </p>
                    </div>

                    <div className="flex items-center gap-1 bg-slate-950 p-1 rounded-xl border border-slate-800 text-xs">
                      {(['all', 'm365', 'activedirectory', 'physical'] as const).map((cat) => (
                        <button
                          key={cat}
                          onClick={() => setTemplateFilter(cat)}
                          className={`px-2.5 py-1 rounded-lg capitalize font-medium transition-colors ${
                            templateFilter === cat ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          {cat === 'all' ? 'All' : cat === 'activedirectory' ? 'Active Directory' : cat.toUpperCase()}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {filteredTemplates.map((tmpl, idx) => (
                      <div
                        key={idx}
                        className="p-4 rounded-2xl bg-slate-950 border border-slate-800/80 hover:border-cyan-500/40 transition-colors flex flex-col justify-between"
                      >
                        <div>
                          <div className="flex items-center justify-between mb-2">
                            <span className="text-xs font-bold text-white">{tmpl.title}</span>
                            <span className="badge text-xs uppercase font-mono px-2 py-0.5 rounded bg-slate-800 text-cyan-300">
                              {tmpl.category}
                            </span>
                          </div>
                          <p className="text-xs text-slate-400 line-clamp-3 mb-3">{tmpl.narrative}</p>
                        </div>
                        <button
                          onClick={() => handleApplyTemplate(tmpl.narrative)}
                          disabled={!canEdit}
                          className="w-full py-2 rounded-xl text-xs font-bold bg-slate-800 hover:bg-cyan-600/30 text-cyan-300 border border-cyan-500/30 hover:border-cyan-400 transition-colors flex items-center justify-center gap-1.5"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>Apply to Narrative</span>
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 3. Evidence Vault Tab */}
          {activeTab === 'evidence' && (
            <div className="space-y-6">
              {/* Drag & Drop Upload Zone */}
              {canEdit && (
                <div role="button" tabIndex={0} onKeyDown={activateOnKey} aria-label="Upload evidence files: drop files here or press Enter to browse"
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDraggingOver(true);
                  }}
                  onDragLeave={() => setIsDraggingOver(false)}
                  onDrop={handleFileDrop}
                  onClick={() => fileInputRef.current?.click()}
                  className={`p-6 border-2 border-dashed rounded-2xl text-center cursor-pointer transition-all ${
                    isDraggingOver
                      ? 'border-cyan-400 bg-cyan-950/20'
                      : 'border-slate-800 hover:border-slate-700 bg-slate-950/40'
                  }`}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                  <Upload className="w-6 h-6 text-cyan-400 mx-auto mb-2" aria-hidden="true" />
                  <p className="text-xs font-bold text-white">
                    {isUploading ? evidenceUploadingText(Boolean(currentTenant.serverBacked)) : 'Click to Upload or Drag & Drop'}
                  </p>
                  <p className="text-xs text-slate-400 mt-1">
                    {evidenceUploadHint(Boolean(currentTenant.serverBacked), storageConfig.maxUploadSizeBytes)}
                  </p>
                </div>
              )}

              <ErrorNotice message={uploadFailure?.key === uploadKey ? uploadFailure.message : null} />
              <ErrorNotice tone="warning" message={hashMismatchFor === uploadKey ? EVIDENCE_RECORD_TEXT.hashMismatch : null} />

              {/* Uploaded Evidence Items */}
              <div className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-1">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Attached Evidence Artifacts ({controlEvidence.length})
                  </h4>
                  <span className="badge inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg bg-slate-800 text-slate-300 border border-slate-700 text-xs">
                    <HardDrive className="w-3 h-3 text-slate-400" aria-hidden="true" />
                    <span>{evidenceStorageBadge(Boolean(currentTenant.serverBacked))}</span>
                  </span>
                </div>
                {controlEvidence.length > 0 && (
                  <p className="text-xs text-slate-400">{evidenceHashSummary(controlEvidence)}</p>
                )}

              {controlEvidence.length === 0 ? (
                <div className="p-8 rounded-2xl bg-slate-950/40 border border-slate-800 text-center">
                  <Paperclip className="w-8 h-8 text-slate-400 mx-auto mb-2" />
                  <p className="text-sm font-semibold text-slate-300">No Evidence Uploaded Yet</p>
                  <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
                    Attach screenshots, GPO exports, network configs, or policy sign-off documents that show this control is in place.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3">
                  {controlEvidence.map((ev) => (
                    <div
                      key={ev.id}
                      className="p-4 rounded-xl bg-slate-950 border border-slate-800/80 flex items-center justify-between gap-4"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-center shrink-0">
                          <FileText className="w-5 h-5 text-cyan-400" aria-hidden="true" />
                        </div>
                        <div className="min-w-0 space-y-0.5">
                          <p className="text-xs font-bold text-white truncate">{ev.name}</p>
                          <div className="flex items-center gap-2 flex-wrap text-xs">
                            <span className="text-slate-400 font-mono">
                              {(ev.fileSize / 1024).toFixed(1)} KB • {new Date(ev.uploadedAt).toLocaleDateString()}
                            </span>
                          </div>
                          {recordedSha256(ev.fileHash) ? (
                            <p className="text-xs text-cyan-400/80 font-mono truncate max-w-md" title={recordedSha256(ev.fileHash) ?? undefined}>
                              {EVIDENCE_RECORD_TEXT.recordedPrefix} {recordedSha256(ev.fileHash)}
                            </p>
                          ) : (
                            <p className="text-xs text-slate-400">{EVIDENCE_RECORD_TEXT.noHash}</p>
                          )}
                        </div>
                      </div>

                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => setPreviewEvidence(ev)}
                            className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
                            title="Preview Evidence"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          {recordedSha256(ev.fileHash) && (
                            <button
                              type="button"
                              onClick={() => handleCopyHash(recordedSha256(ev.fileHash) ?? undefined)}
                              className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
                              title={EVIDENCE_RECORD_TEXT.copyHash}
                              aria-label={EVIDENCE_RECORD_TEXT.copyHash}
                            >
                              {copiedHash === recordedSha256(ev.fileHash) ? (
                                <Check className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                              ) : (
                                <Copy className="w-4 h-4" aria-hidden="true" />
                              )}
                            </button>
                          )}
                          {recordedSha256(ev.fileHash) && copyFailedKey === recordedSha256(ev.fileHash) && (
                            <span aria-hidden="true" className="text-xs text-amber-300">Not copied</span>
                          )}
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => setPendingDelete(ev)}
                              className="p-2 rounded-lg bg-slate-800 hover:bg-rose-900/40 text-slate-400 hover:text-rose-400 transition-colors"
                              title="Delete Evidence"
                              aria-label={`Delete ${ev.name}`}
                            >
                              <Trash2 className="w-4 h-4" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 4. Auditor Guidance & Discussion Tab */}
          {activeTab === 'guidance' && (
            <div className="space-y-6">
              <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800/80 space-y-2">
                <h4 className="text-xs font-bold text-cyan-300 uppercase tracking-wider flex items-center gap-2">
                  <Info className="w-4 h-4" />
                  <span>Discussion & Scope</span>
                </h4>
                <p className="text-xs text-slate-300 leading-relaxed font-sans">{control.discussion}</p>
              </div>

              {/* Auditor Checklist Items */}
              {control.auditorChecklist && control.auditorChecklist.length > 0 && (
                <div className="space-y-3">
                  <h4 className="text-xs font-bold text-white uppercase tracking-wider">
                    Auditor Examination Checklist
                  </h4>
                  <div className="space-y-2">
                    {control.auditorChecklist.map((item: string, idx: number) => (
                      <div
                        key={idx}
                        className="p-3 rounded-xl bg-slate-950/60 border border-slate-800/80 flex items-start gap-3"
                      >
                        <CheckCircle2 className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                        <span className="text-xs text-slate-300">{item}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 5. Cross-Framework Mappings Tab */}
          {activeTab === 'mappings' && (
            <div className="space-y-4">
              <CrosswalkPanel controlId={control.id}
                rev2={activeFramework === 'NIST_800_171_R3' ? { recorded: rev2Suggestion ? new Map(rev2Suggestion.sources.map((x) => [x.controlId, x.status])) : null, programName: rev2SourceName } : undefined} />
              <h4 className="text-xs font-bold text-white uppercase tracking-wider">
                Cross-Framework Harmonization ({rawMappings.length})
              </h4>
              {rawMappings.length === 0 ? (
                <p className="text-xs text-slate-400">No cross-framework mappings defined for this control.</p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {rawMappings.map((m, idx) => (
                    <button type="button"
                      key={idx}
                      onClick={() => handleNavigateToMapped(m.targetFramework, m.targetControlId)}
                      aria-disabled={!canJumpTo(m.targetFramework) || undefined}
                      title={canJumpTo(m.targetFramework) ? undefined : 'No program uses this framework. Create one on the Programs page to open this control.'}
                      className={`w-full text-left p-4 rounded-xl bg-slate-950 border border-slate-800/80 transition-colors ${canJumpTo(m.targetFramework) ? 'hover:border-cyan-500/40 cursor-pointer' : 'opacity-60 cursor-not-allowed'}`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="font-mono text-xs font-bold text-cyan-300">
                          {m.targetControlId}
                        </span>
                        <span className="badge text-xs font-mono px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                          {m.targetFramework}
                        </span>
                      </div>
                      <p className="text-xs text-slate-300 truncate">{m.targetTitle || 'Mapped Requirement'}</p>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 6. DISA STIG Hardening Tab */}
          {activeTab === 'stigs' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-sm font-bold text-white flex items-center gap-2">
                    <Terminal className="w-4 h-4 text-cyan-400" />
                    <span>DISA STIG Technical Hardening Rules ({mappedStigRules.length})</span>
                  </h4>
                  <p className="text-xs text-slate-400 mt-0.5">
                    DoD security configuration baselines applicable to this control.
                  </p>
                </div>
              </div>

              {mappedStigRules.length === 0 ? (
                <p className="text-xs text-slate-400">No DISA STIG rules currently mapped to this control.</p>
              ) : (
                <div className="space-y-3">
                  {mappedStigRules.map((rule) => (
                    <div
                      key={rule.id}
                      className="p-4 rounded-2xl bg-slate-950 border border-slate-800/80 space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-bold text-cyan-300">{rule.vulnId}</span>
                          <span className="font-mono text-xs text-slate-400">({rule.ruleVersion})</span>
                          <span
                            className={`badge text-xs px-2 py-0.5 rounded font-bold uppercase font-mono ${
                              rule.severity === 'CAT_I'
                                ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                                : rule.severity === 'CAT_II'
                                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                                : 'bg-slate-700 text-slate-300'
                            }`}
                          >
                            {rule.severity}
                          </span>
                        </div>
                        <button
                          onClick={() => handleApplyStigNarrative(rule)}
                          disabled={!canEdit}
                          className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-cyan-600/20 hover:bg-cyan-600/40 text-cyan-300 border border-cyan-500/30 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          {appliedStigRuleId === rule.id ? 'Applied!' : 'Adopt STIG Narrative'}
                        </button>
                      </div>

                      <p className="text-xs font-semibold text-white">{rule.title}</p>
                      <p className="text-xs text-slate-300 leading-relaxed font-sans">{rule.policyNarrative}</p>

                      <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between text-xs text-slate-400 font-mono">
                        <span>Benchmark: {rule.benchmarkId}</span>
                        <span>Rule: {rule.id}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 7. Generated Living Policy Tab (for the first requirement of a family) */}
          {isPolicyControl && activeTab === 'living_policy' && (
            <div className="space-y-6 animate-fadeIn">
              {/* Action Toolbar */}
              <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-bold text-white flex items-center gap-1.5">
                    <FileText className="w-4 h-4 text-cyan-400" />
                    Living Policy: {familyPrefix} ({familyTitle})
                  </span>
                  <span className="badge text-xs font-mono px-2 py-0.5 rounded-full bg-cyan-950 text-cyan-300 border border-cyan-800">
                    Compiled from Active Enclave Stack
                  </span>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  {/* Re-Compile from Enclave Stack Button */}
                  <button
                    onClick={handleRecompile}
                    className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 hover:text-white text-xs font-semibold flex items-center gap-1.5 border border-slate-700 transition-colors"
                    title="Re-run policy compilation engine with current enclave tech stack parameters"
                  >
                    <RefreshCw className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Re-Compile from Enclave Stack</span>
                  </button>

                  {/* Open Enclave Stack Survey Wizard Button */}
                  <button
                    onClick={() => setIsSurveyModalOpen(true)}
                    className="px-3 py-1.5 rounded-xl bg-cyan-950/60 hover:bg-cyan-900/60 text-cyan-300 hover:text-cyan-200 text-xs font-semibold flex items-center gap-1.5 border border-cyan-500/40 transition-colors"
                    title="Configure Identity, EDR, Cloud, MDM, SIEM, and ODP parameters"
                  >
                    <Sliders className="w-3.5 h-3.5" />
                    <span>Configure Stack</span>
                  </button>

                  {/* Export Policy Markdown Button */}
                  <button
                    onClick={handleExportPolicyMarkdown}
                    className="btn-primary px-3 py-1.5 rounded-xl text-xs flex items-center gap-1.5"
                    title="Download living policy as .md file"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export Policy Markdown</span>
                  </button>

                  {/* Copy Markdown */}
                  <button
                    onClick={handleCopyPolicyMarkdown}
                    className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 transition-colors"
                    title="Copy Markdown to Clipboard"
                  >
                    {copiedPolicy ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                  </button>
                  <span role="status" aria-live="polite" className={copyFailed ? 'text-xs text-amber-300' : 'sr-only'}>{copyFailed ? COPY_FAILED_MESSAGE : ''}</span>

                  {/* View Mode Toggle */}
                  <div className="flex items-center bg-slate-900 rounded-xl p-0.5 border border-slate-800">
                    <button
                      onClick={() => setPolicyViewMode('preview')}
                      className={`px-2 py-1 rounded-lg text-xs font-semibold transition-colors ${
                        policyViewMode === 'preview'
                          ? 'bg-slate-800 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Formatted
                    </button>
                    <button
                      onClick={() => setPolicyViewMode('raw')}
                      className={`px-2 py-1 rounded-lg text-xs font-semibold transition-colors ${
                        policyViewMode === 'raw'
                          ? 'bg-slate-800 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Raw .MD
                    </button>
                  </div>
                </div>
              </div>

              {/* Re-compile Feedback */}
              {recompileNotice && (
                <div className="p-3 rounded-xl bg-cyan-950/80 border border-cyan-500/40 text-cyan-300 text-xs flex items-center gap-2 animate-fadeIn">
                  <Check className="w-4 h-4 text-cyan-400" />
                  <span>Living Policy successfully re-compiled from active Enclave Stack profile and ODP parameters!</span>
                </div>
              )}

              {/* Active Stack Highlights Ribbon */}
              <div className="p-3 rounded-xl bg-slate-950/60 border border-slate-800/80 flex items-center gap-2 flex-wrap text-xs text-slate-400">
                <span className="font-semibold text-slate-300">Active Enclave Telemetry Stack:</span>
                <span className="badge px-2 py-0.5 rounded bg-cyan-950 text-cyan-300 border border-cyan-900/60 font-mono text-xs">
                  IAM: {stackValueLabel('identityProvider', stackTenant.stackProfile?.identityProvider, stackTenant.stackProfile?.customLabels) ?? 'Not set'}
                </span>
                <span className="badge px-2 py-0.5 rounded bg-indigo-950 text-indigo-300 border border-indigo-900/60 font-mono text-xs">
                  EDR: {stackValueLabel('edrSolution', stackTenant.stackProfile?.edrSolution, stackTenant.stackProfile?.customLabels) ?? 'Not set'}
                </span>
                <span className="badge px-2 py-0.5 rounded bg-blue-950 text-blue-300 border border-blue-900/60 font-mono text-xs">
                  Infra: {stackValueLabel('infrastructure', stackTenant.stackProfile?.infrastructure, stackTenant.stackProfile?.customLabels) ?? 'Not set'}
                </span>
                <span className="badge px-2 py-0.5 rounded bg-emerald-950 text-emerald-300 border border-emerald-900/60 font-mono text-xs">
                  MDM: {stackValueLabel('mdmSolution', stackTenant.stackProfile?.mdmSolution, stackTenant.stackProfile?.customLabels) ?? 'Not set'}
                </span>
                <span className="badge px-2 py-0.5 rounded bg-purple-950 text-purple-300 border border-purple-900/60 font-mono text-xs">
                  SIEM: {stackValueLabel('siemSolution', stackTenant.stackProfile?.siemSolution, stackTenant.stackProfile?.customLabels) ?? 'Not set'}
                </span>
              </div>

              {/* Document Rendering */}
              {policyViewMode === 'preview' ? (
                <div className="p-6 rounded-2xl bg-slate-950 border border-slate-800 text-slate-200 space-y-6 shadow-inner">
                  {/* Document Header Card */}
                  <div className="border-b border-slate-800 pb-5">
                    <div className="flex items-center justify-between gap-4 flex-wrap">
                      <div>
                        <span className="text-xs font-mono uppercase tracking-widest text-cyan-400 font-bold">
                          Enclave Living Policy Standard
                        </span>
                        <h1 className="text-xl font-extrabold text-white mt-1">
                          {familyTitle} ({familyPrefix}) Policy
                        </h1>
                      </div>
                      <div className="text-right text-xs text-slate-400 font-mono">
                        <div>Rev Date: {new Date().toISOString().split('T')[0]}</div>
                        <div className="text-emerald-400 font-semibold">Status: APPROVED & ENFORCED</div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-4 pt-4 border-t border-slate-800/80 text-xs font-mono">
                      <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800">
                        <span className="text-slate-400 block text-xs">Organization</span>
                        <span className="font-bold text-white">{currentTenant.name}</span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800">
                        <span className="text-slate-400 block text-xs">System Name</span>
                        <span className="font-bold text-white">{currentTenant.systemName}</span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800">
                        <span className="text-slate-400 block text-xs">CAGE Code / SAM</span>
                        <span className="font-bold text-white">{currentTenant.cageCode || 'N/A'} ({currentTenant.samStatus})</span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800">
                        <span className="text-slate-400 block text-xs">Authorizing Official</span>
                        <span className="font-bold text-white">{currentTenant.systemOwner}</span>
                      </div>
                    </div>
                  </div>

                  {/* Section 1 & 2: Purpose & Scope */}
                  <div className="space-y-4 text-xs leading-relaxed text-slate-300">
                    <div>
                      <h2 className="text-sm font-bold text-white mb-1.5 flex items-center gap-2">
                        <span className="w-5 h-5 rounded-md bg-cyan-950 text-cyan-400 flex items-center justify-center font-mono text-xs">1</span>
                        Purpose
                      </h2>
                      <p className="bg-slate-900/60 p-3 rounded-xl border border-slate-800/60">
                        The purpose of this policy is to establish formal management requirements and operational safeguards for the {familyTitle} family of controls in accordance with NIST SP 800-53 Rev. 5, NIST SP 800-171, and CMMC requirements.
                      </p>
                    </div>

                    <div>
                      <h2 className="text-sm font-bold text-white mb-1.5 flex items-center gap-2">
                        <span className="w-5 h-5 rounded-md bg-cyan-950 text-cyan-400 flex items-center justify-center font-mono text-xs">2</span>
                        Scope
                      </h2>
                      <p className="bg-slate-900/60 p-3 rounded-xl border border-slate-800/60">
                        This policy applies to all information systems, networks, software configurations, and personnel operating within or interacting with the {currentTenant.systemName} boundary.
                      </p>
                    </div>
                  </div>

                  {/* Section 3: Policy Statements */}
                  <div className="space-y-4">
                    <h2 className="text-sm font-bold text-white flex items-center gap-2">
                      <span className="w-5 h-5 rounded-md bg-cyan-950 text-cyan-400 flex items-center justify-center font-mono text-xs">3</span>
                      Policy Statements & Implementation Baselines
                    </h2>

                    <div className="space-y-3">
                      {compiledFamilyControls.map((ctrl) => (
                        <div key={ctrl.controlNumber} className="p-4 rounded-xl bg-slate-900/80 border border-slate-800 space-y-3">
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                              <span className="badge font-mono text-xs font-bold text-cyan-300 px-2 py-0.5 rounded bg-cyan-950 border border-cyan-800/60">
                                {ctrl.controlNumber}
                              </span>
                              <span className="text-xs font-bold text-white">{ctrl.title}</span>
                            </div>
                            <span className="badge text-xs font-mono text-emerald-400 bg-emerald-950/60 px-2 py-0.5 rounded border border-emerald-800/60">
                              {ctrl.objectives.length} Objectives Tailored
                            </span>
                          </div>

                          <div className="space-y-2.5 pt-1">
                            {ctrl.objectives.map((obj) => {
                              // No stack recorded: say so instead of inventing one
                              const narrative = stackTenant.stackProfile
                                ? (obj.templateKey && obj.templateLetter
                                  ? getCascadedObjectiveNarrative(obj.templateKey, obj.templateLetter, stackTenant.stackProfile, cryptoModules)
                                  : NO_OBJECTIVE_TEMPLATE_RECORDED)
                                : NO_STACK_PROFILE_RECORDED;
                              return (
                                <div key={obj.letter} className="text-xs bg-slate-950/70 p-3 rounded-lg border border-slate-800/60 space-y-1.5">
                                  <div className="font-semibold text-cyan-200">
                                    Objective [{obj.letter}]: <span className="text-slate-300 font-normal">{obj.text}</span>
                                  </div>
                                  <div className="text-slate-300 text-xs leading-relaxed pt-1 border-t border-slate-800/60">
                                    <strong className="text-slate-400">Implementation: </strong>
                                    {narrative}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Section 4: Revision History */}
                  <div className="space-y-2">
                    <h2 className="text-sm font-bold text-white flex items-center gap-2">
                      <span className="w-5 h-5 rounded-md bg-cyan-950 text-cyan-400 flex items-center justify-center font-mono text-xs">4</span>
                      Revision History
                    </h2>
                    <div className="overflow-x-auto rounded-xl border border-slate-800">
                      <table className="w-full text-xs text-left">
                        <thead className="bg-slate-900 text-slate-400 uppercase font-mono text-xs">
                          <tr>
                            <th className="p-2.5">Date</th>
                            <th className="p-2.5">Version</th>
                            <th className="p-2.5">Description</th>
                            <th className="p-2.5">Author</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800 text-slate-300">
                          <tr>
                            <td className="p-2.5 font-mono">{new Date().toISOString().split('T')[0]}</td>
                            <td className="p-2.5 font-mono">1.0</td>
                            <td className="p-2.5">Initial Living Policy generation from Enclave Stack</td>
                            <td className="p-2.5">Singularity Policy Compiler</td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Section 5: Authorizing Official Signature Block */}
                  <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 space-y-2 text-xs">
                    <h2 className="text-sm font-bold text-white flex items-center gap-2">
                      <span className="w-5 h-5 rounded-md bg-cyan-950 text-cyan-400 flex items-center justify-center font-mono text-xs">5</span>
                      Authorizing Official Approval
                    </h2>
                    <p className="text-slate-400">
                      I have reviewed and formally approved this policy for the {currentTenant.systemName} boundary.
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 font-mono text-xs">
                      <div>
                        <strong>Signature: </strong>
                        <span className="border-b border-slate-600 inline-block w-48 ml-1"></span>
                      </div>
                      <div>
                        <strong>Date: </strong>
                        <span className="border-b border-slate-600 inline-block w-32 ml-1"></span>
                      </div>
                      <div>
                        <strong>Name: </strong> {currentTenant.systemOwner}
                      </div>
                      <div>
                        <strong>Title: </strong> System Owner / Authorizing Official
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                /* Raw Markdown View */
                <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono text-slate-400">policy_document.md</span>
                    <button
                      onClick={handleCopyPolicyMarkdown}
                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 flex items-center gap-1 border border-slate-700 transition-colors"
                    >
                      {copiedPolicy ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedPolicy ? 'Copied' : 'Copy Raw'}</span>
                    </button>
                  </div>
                  <pre className="p-4 rounded-xl bg-slate-900 border border-slate-800 text-xs font-mono text-slate-300 overflow-x-auto whitespace-pre-wrap leading-relaxed max-h-[500px]">
                    {compiledPolicyMarkdown}
                  </pre>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Enclave Stack Survey Wizard Modal */}
        <EnclaveStackSurveyModal
          isOpen={isSurveyModalOpen}
          onClose={() => setIsSurveyModalOpen(false)}
          onSaved={() => {
            handleRecompile();
          }}
        />

        {/* Delete confirmation: over this dialog (z-[60] above z-50) */}
        {canEdit && pendingDelete && (
          <ConfirmDeleteEvidenceDialog
            item={pendingDelete}
            evidenceIndex={state.evidenceIndex}
            serverBacked={Boolean(currentTenant.serverBacked)}
            onConfirm={() => removeEvidence(pendingDelete.id)}
            onClose={() => setPendingDelete(null)}
            onDeleted={() => requestAnimationFrame(() => evidenceTabRef.current?.focus())}
          />
        )}

        {/* Add vendor: stacked over this dialog (z-[60]); rendered here, not inside the responsibility editor, so its keys never reach the editor */}
        {addProvider && (
          <LazyVendorDialog
            key={addProvider.key}
            stacked
            initial={null}
            toolNames={[]}
            latest={(id) => vendorReg.vendors.find((v) => v.id === id) ?? null}
            onSave={async (input) => { const v = await vendorReg.create(input); addedIdRef.current = v.id; }}
            onClose={() => { const done = addProvider.done; setAddProvider(null); done(addedIdRef.current); }}
          />
        )}
      </div>
    </DialogOverlay>
  );
};

export const InspectDocumentModal: React.FC<InspectDocumentModalProps> = (props) => {
  const { selectedControlId, setSelectedControlId } = useAssessment();
  const activeId = props.controlId !== undefined ? props.controlId : selectedControlId;

  // Nothing is open, so there is nothing to guard.
  if (!activeId) return null;

  return (
    <ErrorBoundary
      name="Control Inspector"
      variant="modal"
      resetKeys={[activeId]}
      onReset={() => (props.onClose ? props.onClose() : setSelectedControlId(null))}
    >
      <InspectDocumentModalContent {...props} />
    </ErrorBoundary>
  );
};
