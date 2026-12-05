import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Search,
  Filter,
  Shield,
  Layers,
  HelpCircle,
  LayoutGrid,
  List,
  CheckCircle2,
  AlertTriangle,
  Clock,
  Sparkles,
  ChevronRight,
  Paperclip,
  FileEdit,
  SlidersHorizontal,
  RefreshCw,
  Check,
  ListChecks,
  UserCheck,
  ArrowLeftRight,
  Building2,
} from 'lucide-react';
import { ControlStatus } from '../../types/cmmc';
import { useAssessment } from '../../context/AssessmentContext';
import { ErrorBoundary } from '../common/ErrorBoundary';
import { useTenant } from '../../context/TenantContext';
import { FRAMEWORK_REGISTRY, getFrameworkControls } from '../../data/frameworks';
import { getSprsPointDeduction } from '../../data/reports/sprsCompiler';
import { sprsWeightCounts } from '../../data/reports/sprsWeightCounts';
import { frameworkHasBaselines } from '../../data/frameworkCapabilities';
import { menuLockReason, overlayBannerText, overlayRemovals } from '../../data/overlayScoping';
import { programFrameworkControls } from '../../data/programScope';
import { cmmcDisplayId } from '../../data/cmmcGuide/displayId';
import type { OverlayFilters } from '../../types/framework';
import { ControlCard, CONFIG_SUGGESTION_CLASS, REV2_SUGGESTION_CLASS } from './ControlCard';
import { FailedMoveControlsNotice } from './FailedMoveControlsNotice';
import { CatalogUpdateNotice } from './CatalogUpdateNotice';
import { CatalogUpdateList } from './CatalogUpdateList';
import { BulkAssignDialog } from '../assignments/BulkAssignDialog';
import { MetMismatchNotice } from './MetMismatchNotice';
import { useCatalogUpdateChanges } from '../../hooks/useCatalogUpdateChanges';
import { useConfigSuggestions } from '../../hooks/useConfigSuggestions';
import { useRev3Suggestions } from '../../hooks/useFrameworkCopy';
import { chipSuggestion, suggestionIndex as rev2SuggestionIndex, chipText } from '../../data/frameworkCopy/copyView';
import { CopyFromRev2Entry } from '../frameworkCopy/CopyFromRev2Entry';
import { cardSuggestionFor, cardSuggestionIndex, cardSuggestionText } from '../../data/telemetry/configResultsView';
import { catalogUpdateNoticeCopy, catalogUpdateNoticeMode } from '../../data/cmmcGuide/catalogUpdateReview';
import { refusedMetControls } from '../../data/cmmcGuide/controlStatusGuard';
import { metMismatchesInView } from '../../data/cmmcGuide/controlStatusView';
import { hasSspStatement } from '../../data/cmmcGuide/sspStatementView';
import { statusDisplayLabel } from '../../data/statusLabels';
import { RESPONSIBILITY_FILTER_LABELS, RESPONSIBILITY_FILTER_OPTIONS, controlMatchesResponsibility, matrixEmptyFilterMessage, matrixSearchPlaceholder, objectiveNarrativeIndex, type ResponsibilityFilter } from '../../data/matrixView';

interface AssessmentMatrixProps {
  onSelectControl?: (controlId: string) => void;
}

const AssessmentMatrixContent: React.FC<AssessmentMatrixProps> = ({ onSelectControl }) => {
  const {
    frameworkControls,
    state,
    metrics,
    selectedDomainFilter,
    setSelectedDomainFilter,
    selectedStatusFilter,
    setSelectedStatusFilter,
    selectedResponsibilityFilter,
    setSelectedResponsibilityFilter,
    getObjectivesForControl,
    searchQuery,
    setSearchQuery,
    setSelectedControlId,
    openControlAtObjective,
    objectivesReady,
    notesEditable,
  } = useAssessment();

  const {
    currentTenant,
    activeFramework,
    activeBaselineTier,
    activeProgram,
    activeOverlayFilters,
    ciaTriad,
    canEdit,
    canManagePrograms,
    programsStatus,
  } = useTenant();

  const overlayHeadingId = useId();
  const respFilterId = useId();
  const respHintId = useId();
  const overlayLock = menuLockReason({ serverBacked: Boolean(currentTenant.serverBacked), programsStatus, canManagePrograms, framework: activeFramework, program: activeProgram });
  // What the active overlays take out of the control list (NIST SP 800-53 only), counted the way the control list itself is
  const removals = useMemo(() => {
    const isNist80053 = activeFramework === 'NIST_800_53_REV5' || activeFramework === 'nist-800-53-r5';
    if (!isNist80053) return { overlays: [], before: 0, after: 0, totalRemoved: 0 };
    const controlsFor = (o: OverlayFilters) => activeProgram
      ? programFrameworkControls({ framework: activeFramework, baseline: activeProgram.baseline ?? null, privacyBaseline: activeProgram.privacyBaseline }, o)
      : getFrameworkControls(activeFramework, ciaTriad, o);
    return overlayRemovals(controlsFor, activeOverlayFilters);
  }, [activeFramework, activeProgram, ciaTriad, activeOverlayFilters]);
  const banner = overlayBannerText(removals, overlayLock);

  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards');
  const [selectedWeightFilter, setSelectedWeightFilter] = useState<'ALL' | 5 | 3 | 1 | 0>('ALL');
  const [selectedBaselineFilter, setSelectedBaselineFilter] = useState<'ALL' | 'LOW' | 'MODERATE' | 'HIGH' | 'PRIVACY'>('ALL');
  const [selectedKindFilter, setSelectedKindFilter] = useState<'ALL' | 'BASE' | 'ENHANCEMENT'>('ALL');
  // The SP 800-53 catalog has hundreds of controls: draw a page at a time
  const PAGE_SIZE = 60;
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  // The objective update (#287): which answers it set back to In progress, a filter for the controls they are on, and the list that reviews them
  const catalogUpdate = useCatalogUpdateChanges();
  const [catalogUpdateFilter, setCatalogUpdateFilter] = useState<Set<string> | null>(null); // a snapshot: a control stays listed after its answers are reviewed
  const [catalogListOpen, setCatalogListOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false); // assign one owner to the shown controls (#253)
  const [bulkNotice, setBulkNotice] = useState('');
  const catalogChipRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const noticeMode = catalogUpdateNoticeMode(catalogUpdate);
  const noticeCopy = catalogUpdateNoticeCopy(catalogUpdate.summary, { canEdit, rev: catalogUpdate.rev });
  const controlTitles = useMemo(() => new Map(frameworkControls.map((c) => [c.id, c.title])), [frameworkControls]);
  const toggleCatalogFilter = () => setCatalogUpdateFilter((f) => (f ? null : new Set(catalogUpdate.summary.controlIds)));
  const showCatalogChip = catalogUpdateFilter !== null || (catalogUpdate.status === 'ready' && catalogUpdate.summary.unreviewedControls > 0);
  // Another program's filter and list must not carry over
  useEffect(() => { setCatalogUpdateFilter(null); setCatalogListOpen(false); setMetMismatchFilter(null); }, [currentTenant.id, activeProgram?.id]);

  // Controls recorded as Met while their objectives do not add up to Met (#292): a notice, a filter and a marker. Hidden until the server's objectives are merged.
  const frameworkIds = useMemo(() => new Set(frameworkControls.map((c) => c.id)), [frameworkControls]);
  const metMismatches = useMemo(
    () => (objectivesReady && notesEditable ? metMismatchesInView(refusedMetControls(state.controls, state.objectives, activeFramework), frameworkIds) : []),
    [objectivesReady, notesEditable, state.controls, state.objectives, activeFramework, frameworkIds]
  );
  const mismatchById = useMemo(() => new Map(metMismatches.map((m) => [m.controlId, m])), [metMismatches]);
  // What the latest configuration scans suggest for this program (#205): one read per visit, looked up by control id. Text only: nothing here changes a status.
  const configSuggestions = useConfigSuggestions();
  const suggestionIndex = useMemo(
    () => cardSuggestionIndex(configSuggestions.load.status === 'ready' ? configSuggestions.load.data : null, frameworkIds),
    [configSuggestions.load, frameworkIds]
  );
  // What the Rev. 2 program suggests for a Rev. 3 program (#255): the same, a chip only
  const rev2Suggestions = useRev3Suggestions(activeFramework === 'NIST_800_171_R3');
  const rev2Index = useMemo(
    () => rev2SuggestionIndex(rev2Suggestions.load.status === 'ready' ? rev2Suggestions.load.data : null, frameworkIds),
    [rev2Suggestions.load, frameworkIds]
  );
  const [metMismatchFilter, setMetMismatchFilter] = useState<Set<string> | null>(null); // a snapshot, like the catalog filter
  const toggleMetMismatchFilter = () => setMetMismatchFilter((f) => (f ? null : new Set(metMismatches.map((m) => m.controlId))));

  const currentFrameworkDef = useMemo(() => {
    return FRAMEWORK_REGISTRY[activeFramework] || FRAMEWORK_REGISTRY.CMMC_L1;
  }, [activeFramework]);

  // Available domain families for the active framework
  const availableDomains = useMemo(() => {
    return Object.values(currentFrameworkDef.domains || {});
  }, [currentFrameworkDef]);

  // Impact weight counts for CMMC Level 2
  const weightCounts = useMemo(() => {
    if (activeFramework !== 'CMMC_L2') return { five: 0, three: 0, one: 0, none: 0 };
    return sprsWeightCounts(frameworkControls); // the four classes add up to the controls (3.12.4 has no point value)
  }, [activeFramework, frameworkControls]);

  // The search also reads the objective narratives (#305)
  const narrativeIndex = useMemo(() => objectiveNarrativeIndex(state.objectives), [state.objectives]);

  // Filtered Controls
  const filteredControls = useMemo(() => {
    return frameworkControls.filter((ctrl) => {
      // Domain filter
      if (selectedDomainFilter !== 'ALL' && ctrl.domain !== selectedDomainFilter) {
        return false;
      }

      // Controls with answers the objective update set back to In progress
      if (catalogUpdateFilter && !catalogUpdateFilter.has(ctrl.id)) return false;

      // Controls recorded as Met while their objectives do not add up to Met
      if (metMismatchFilter && !metMismatchFilter.has(ctrl.id)) return false;

      // Base controls and control enhancements (SP 800-53)
      if (selectedKindFilter !== 'ALL' && ctrl.controlKind && ctrl.controlKind !== selectedKindFilter) {
        return false;
      }

      // Status filter
      const ctrlState = state.controls[ctrl.id];
      const status = ctrlState?.status || 'NOT_STARTED';
      if (selectedStatusFilter !== 'ALL' && status !== selectedStatusFilter) {
        return false;
      }

      // Responsibility filter (#334): a label only; waits for the objectives so a half-loaded list never empties the matrix
      if (objectivesReady && selectedResponsibilityFilter !== 'ALL' && !controlMatchesResponsibility(getObjectivesForControl(ctrl.id), selectedResponsibilityFilter)) {
        return false;
      }

      // Baseline impact filter (per NIST SP 800-53B guidelines)
      if (!frameworkHasBaselines(activeFramework)) {
        // No baselines in this framework: the filter is not offered, and a choice made on another framework must not hide controls
      } else if (selectedBaselineFilter !== 'ALL' && ctrl.baselines) {
        // SP 800-53B baseline membership, exactly (SP 800-53 controls carry it)
        if (!ctrl.baselines[selectedBaselineFilter.toLowerCase() as 'low' | 'moderate' | 'high' | 'privacy']) return false;
      } else if (selectedBaselineFilter !== 'ALL') {
        if (selectedBaselineFilter === 'LOW') {
          const isLow = ctrl.baselineImpact === 'LOW' || ctrl.baselineTiers?.includes('LOW_LOW_LOW');
          if (!isLow) return false;
        } else if (selectedBaselineFilter === 'MODERATE') {
          const isLowOrMod =
            ctrl.baselineImpact === 'LOW' ||
            ctrl.baselineImpact === 'MODERATE' ||
            ctrl.baselineTiers?.some((t) => ['LOW_LOW_LOW', 'MOD_MOD_MOD', 'LOW_LOW_MOD'].includes(t));
          if (!isLowOrMod) return false;
        }
      }

      // Search query
      if (searchQuery.trim() !== '') {
        const query = searchQuery.toLowerCase();
        const matchesId = ctrl.id.toLowerCase().includes(query) || cmmcDisplayId(ctrl.id, activeFramework).toLowerCase().includes(query);
        const matchesTitle = ctrl.title.toLowerCase().includes(query);
        const refText = (ctrl.authorityReference || ctrl.farReference || '').toLowerCase();
        const matchesRef = refText.includes(query);
        const matchesSummary = (ctrl.plainEnglishSummary || '').toLowerCase().includes(query);
        const matchesNotes = (ctrlState?.implementationNotes || '').toLowerCase().includes(query);
        const matchesObjectives = (narrativeIndex.get(ctrl.id) ?? '').includes(query); // objective narratives, held in memory only
        if (!matchesId && !matchesTitle && !matchesRef && !matchesSummary && !matchesNotes && !matchesObjectives) {
          return false;
        }
      }

      // Impact weight filter (specifically for CMMC Level 2)
      if (activeFramework === 'CMMC_L2' && selectedWeightFilter !== 'ALL') {
        const weight = getSprsPointDeduction(ctrl.id);
        if (weight !== selectedWeightFilter) {
          return false;
        }
      }

      return true;
    });
  }, [frameworkControls, selectedDomainFilter, selectedStatusFilter, selectedResponsibilityFilter, objectivesReady, getObjectivesForControl, selectedBaselineFilter, selectedKindFilter, selectedWeightFilter, activeFramework, searchQuery, state.controls, narrativeIndex, catalogUpdateFilter, metMismatchFilter]);

  // A new filter starts again at the first page
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [selectedDomainFilter, selectedStatusFilter, selectedResponsibilityFilter, selectedBaselineFilter, selectedKindFilter, selectedWeightFilter, activeFramework, searchQuery, frameworkControls, catalogUpdateFilter, metMismatchFilter]);
  const shownControls = useMemo(() => filteredControls.slice(0, visibleCount), [filteredControls, visibleCount]);
  // Bulk owner assignment (#253): server-backed organizations with an open program; the server refuses it for read roles and archived programs
  const assignSupported = Boolean(currentTenant.serverBacked) && programsStatus !== 'unsupported' && Boolean(activeProgram);
  const bulkControlIds = useMemo(() => filteredControls.map((c) => c.id), [filteredControls]);

  const handleControlClick = (id: string) => {
    if (onSelectControl) {
      onSelectControl(id);
    } else {
      setSelectedControlId(id);
    }
  };

  // Subtitle progress posture
  const getPostureSubtitle = () => {
    switch (activeFramework) {
      case 'CMMC_L1':
        return 'Zero Allowable POA&Ms for CMMC Level 1 FCI Safeguards';
      case 'CMMC_L2':
        return '110 Requirements • Controlled Unclassified Information (CUI) • DoD SPRS Assessment';
      case 'NIST_800_53_REV5':
        return `NIST SP 800-53 Baseline: ${activeBaselineTier}${activeProgram?.privacyBaseline ? ' + Privacy' : ''} • FedRAMP / FISMA Authorization`;
      case 'NIST_800_171_R3':
        return `NIST SP 800-171 Rev. 3 • ${frameworkControls.length} Requirements • Controlled Unclassified Information (CUI) • Completion tracking (no SPRS score)`;
      case 'SOC_2_TYPE_II':
        return 'AICPA Trust Services Criteria (Security, Availability, Confidentiality) • Type II Attestation';
      case 'HIPAA_SECURITY':
        return 'HHS OCR 45 CFR Part 164 Subpart C • Administrative, Physical & Technical Safeguards';
      default:
        return 'Multi-Framework Baseline Posture';
    }
  };

  const totalControlsCount = frameworkControls.length;

  // The program the matrix belongs to: its name and, for NIST SP 800-53, its baseline
  const programLabel = activeProgram
    ? `${activeProgram.name}${activeProgram.framework === 'NIST_800_53_REV5' && activeProgram.baseline ? ` · ${activeProgram.baseline.charAt(0)}${activeProgram.baseline.slice(1).toLowerCase()}` : ''}`
    : null;

  return (
    <div className="space-y-6 animate-fadeIn">
      {canEdit && <FailedMoveControlsNotice />}
      <MetMismatchNotice count={metMismatches.length} canEdit={canEdit} filterOn={metMismatchFilter !== null} onToggleFilter={toggleMetMismatchFilter} />
      <CatalogUpdateNotice mode={noticeMode} copy={noticeCopy} filterOn={catalogUpdateFilter !== null} onToggleFilter={toggleCatalogFilter}
        onOpenList={() => setCatalogListOpen(true)}
        onDismiss={() => { catalogUpdate.dismiss(); requestAnimationFrame(() => (catalogChipRef.current ?? searchInputRef.current)?.focus()); }} />
      {catalogListOpen && (
        <CatalogUpdateList view={catalogUpdate} titles={controlTitles} programName={activeProgram?.name ?? currentTenant.name}
          onOpen={(row) => openControlAtObjective(row.controlId, row.orphan ? null : row.objectiveId, row.previousStatus)}
          onClose={() => setCatalogListOpen(false)} />
      )}

      {bulkOpen && (
        <BulkAssignDialog controlIds={bulkControlIds} onClose={() => setBulkOpen(false)} onDone={(msg) => { setBulkOpen(false); setBulkNotice(msg); }} />
      )}
      <p role="status" aria-live="polite" className="sr-only">{bulkNotice}</p>

      {/* Top Header & Framework Target Banner */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-full text-xs font-mono font-bold bg-cyan-950/60 text-cyan-300 border border-cyan-500/30 mb-1.5">
            <Sparkles className="w-3 h-3 text-cyan-400" />
            <span>{currentFrameworkDef.authority.toUpperCase()} COMPLIANCE MATRIX</span>
            {programLabel && <span className="text-cyan-200 normal-case font-semibold" title="Active program">· {programLabel}</span>}
          </div>
          <h2 className="text-2xl sm:text-3xl font-black text-white tracking-tight flex items-center gap-2.5">
            <Shield className="w-7 h-7 text-cyan-400" />
            <span>{currentFrameworkDef.name}</span>
          </h2>
          <p className="text-xs sm:text-sm text-slate-400 mt-1 max-w-3xl">
            {currentFrameworkDef.description}
          </p>
        </div>

        {/* Status Pill & View Toggles */}
        <div className="flex items-center gap-3 shrink-0 flex-wrap">
          <div className="text-xs text-slate-300 bg-slate-900/80 border border-slate-800 px-3 py-1.5 rounded-xl font-mono shadow-sm">
            Showing <strong className="text-cyan-300 font-bold">{filteredControls.length}</strong> of {totalControlsCount} controls
          </div>

          {assignSupported && canEdit && !activeProgram?.archived && (
            <button type="button" onClick={() => { setBulkNotice(''); setBulkOpen(true); }} disabled={filteredControls.length === 0} aria-haspopup="dialog"
              className="btn-secondary py-1.5 px-3 text-xs flex items-center gap-1.5">
              <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />Assign owner ({filteredControls.length})
            </button>
          )}

          <div className="flex items-center p-1 bg-slate-900/80 border border-slate-800 rounded-xl">
            <button
              onClick={() => setViewMode('cards')}
              className={`p-1.5 rounded-lg transition-colors ${
                viewMode === 'cards'
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30'
                  : 'text-slate-400 hover:text-white'
              }`}
              title="Expanded Cards View"
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
            <button
              onClick={() => setViewMode('table')}
              className={`p-1.5 rounded-lg transition-colors ${
                viewMode === 'table'
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30'
                  : 'text-slate-400 hover:text-white'
              }`}
              title="Compact Table Matrix"
            >
              <List className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {activeFramework === 'NIST_800_171_R3' && <CopyFromRev2Entry onCopied={() => void rev2Suggestions.reload()} />}

      {/* Operational overlays of the program (NIST SP 800-53): what they remove; changed from the header's Overlays menu */}
      {removals.overlays.length > 0 && (
        <section aria-labelledby={overlayHeadingId} className="p-3.5 bg-amber-500/10 border border-amber-500/30 rounded-2xl text-xs text-amber-300 space-y-2.5 animate-fadeIn">
          <div className="flex items-start gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-amber-500/20 flex items-center justify-center shrink-0">
              <SlidersHorizontal className="w-4 h-4 text-amber-400" aria-hidden="true" />
            </div>
            <div className="min-w-0 space-y-0.5">
              <h3 id={overlayHeadingId} className="font-bold text-white flex flex-wrap items-center gap-2">
                <span>{banner.heading}</span>
                <span className="text-xs font-mono uppercase px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40">Filtered</span>
              </h3>
              <p className="text-amber-200/80">{banner.summary}</p>
            </div>
          </div>
          <ul className="flex flex-wrap gap-1.5" aria-label="Active overlays">
            {removals.overlays.map((o) => (
              <li key={o.key} className="inline-flex items-center gap-1.5 max-w-full px-2 py-0.5 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-200">
                <span className="font-semibold break-words">{o.title}</span>
                <span className="font-mono text-amber-300/90 whitespace-nowrap">{o.removed} removed</span>
              </li>
            ))}
          </ul>
          {banner.overlap && <p className="text-amber-200/80">{banner.overlap}</p>}
          <p className="text-amber-200/80">{banner.pointer}</p>
        </section>
      )}

      {/* Progress & Baseline Mini-Bar */}
      <div className="stitch-card p-4 space-y-2">
        <div className="flex items-center justify-between text-xs font-medium">
          <span className="text-slate-400">
            Enclave Progress: <strong className="text-white">{currentTenant.name}</strong> • <span className="text-brand-300">{currentFrameworkDef.shortName}</span>
          </span>
          <span className="font-mono text-cyan-300 font-bold">
            {metrics.metCount} / {totalControlsCount} Controls Met ({metrics.completionPercentage}%)
          </span>
        </div>

        <div className="w-full bg-slate-950 rounded-full h-2.5 overflow-hidden flex shadow-inner border border-slate-800">
          <div
            className="bg-emerald-500 transition-all duration-500"
            style={{ width: `${totalControlsCount > 0 ? (metrics.metCount / totalControlsCount) * 100 : 0}%` }}
            title={`${metrics.metCount} Met`}
          />
          <div
            className="bg-amber-500 transition-all duration-500"
            style={{ width: `${totalControlsCount > 0 ? (metrics.inProgressCount / totalControlsCount) * 100 : 0}%` }}
            title={`${metrics.inProgressCount} ${statusDisplayLabel('IN_PROGRESS')}`}
          />
          <div
            className="bg-rose-500 transition-all duration-500"
            style={{ width: `${totalControlsCount > 0 ? (metrics.notMetCount / totalControlsCount) * 100 : 0}%` }}
            title={`${metrics.notMetCount} ${statusDisplayLabel('NOT_MET')}`}
          />
        </div>

        <div className="flex items-center justify-between text-xs text-slate-400 pt-0.5 flex-wrap gap-2">
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-emerald-500" /> {statusDisplayLabel('MET')} ({metrics.metCount})
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-amber-500" /> {statusDisplayLabel('IN_PROGRESS')} ({metrics.inProgressCount})
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-slate-600" /> {statusDisplayLabel('NOT_STARTED')} ({metrics.notStartedCount})
            </span>
            {metrics.notMetCount > 0 && (
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-rose-500" /> {statusDisplayLabel('NOT_MET')} ({metrics.notMetCount})
              </span>
            )}
          </div>
          <span className="font-mono text-slate-400">
            {getPostureSubtitle()}
          </span>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="stitch-card p-4 sm:p-5 space-y-4">
        {/* Search Input */}
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={matrixSearchPlaceholder(currentFrameworkDef.shortName, frameworkControls[0]?.id, activeFramework)}
            className="w-full pl-10 pr-16 py-2.5 rounded-xl bg-slate-950/80 border border-slate-800 focus:border-cyan-400 focus:ring-1 focus:ring-cyan-400 focus:outline-none text-xs sm:text-sm text-white placeholder-slate-400 transition-all duration-200"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              className="absolute right-3.5 top-1/2 -translate-y-1/2 text-xs text-slate-400 hover:text-white px-2 py-0.5 rounded bg-slate-800 transition-colors"
            >
              Clear
            </button>
          )}
        </div>

        {(metMismatchFilter !== null || metMismatches.length > 0) && (
          <div className="flex items-center gap-1.5 flex-wrap pt-3 border-t border-slate-800/80">
            <span className="text-xs font-semibold text-slate-400 mr-1 flex items-center gap-1"><ListChecks className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" /> Objectives:</span>
            <button type="button" aria-pressed={metMismatchFilter !== null} onClick={toggleMetMismatchFilter}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-all flex items-center gap-1.5 ${metMismatchFilter !== null ? 'bg-amber-500/20 text-amber-300 border border-amber-500/50 ring-1 ring-amber-500/30 font-bold shadow-sm' : 'bg-slate-950 text-slate-400 hover:text-amber-300 hover:bg-slate-800 border border-slate-800'}`}>
              {metMismatchFilter !== null && <Check className="w-3 h-3" aria-hidden="true" />}<span>Met with open objectives</span>
              <span className="text-xs font-mono opacity-80">({metMismatchFilter !== null ? metMismatchFilter.size : metMismatches.length})</span>
            </button>
          </div>
        )}

        {showCatalogChip && (
          <div className="flex items-center gap-1.5 flex-wrap pt-3 border-t border-slate-800/80">
            <span className="text-xs font-semibold text-slate-400 mr-1 flex items-center gap-1"><RefreshCw className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" /> Objective update:</span>
            <button ref={catalogChipRef} type="button" aria-pressed={catalogUpdateFilter !== null} onClick={toggleCatalogFilter}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-all flex items-center gap-1.5 ${catalogUpdateFilter !== null ? 'bg-amber-500/20 text-amber-300 border border-amber-500/50 ring-1 ring-amber-500/30 font-bold shadow-sm' : 'bg-slate-950 text-slate-400 hover:text-amber-300 hover:bg-slate-800 border border-slate-800'}`}>
              {catalogUpdateFilter !== null && <Check className="w-3 h-3" aria-hidden="true" />}
              <span>Changed by the objective update</span>
              <span className="text-xs font-mono opacity-80">({catalogUpdateFilter !== null ? catalogUpdateFilter.size : catalogUpdate.summary.unreviewedControls})</span>
            </button>
            <button type="button" onClick={() => setCatalogListOpen(true)} className="px-2 py-1 text-xs font-semibold text-cyan-300 hover:text-cyan-200 underline underline-offset-2">Review the list</button>
          </div>
        )}

        {/* Filter Chips: Domain & Status */}
        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4 pt-3 border-t border-slate-800/80">
          
          {/* Domain / Family Selector */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-xs font-semibold text-slate-400 mr-1 flex items-center gap-1">
              <Layers className="w-3.5 h-3.5 text-cyan-400" /> Family/Domain:
            </span>
            <button
              onClick={() => setSelectedDomainFilter('ALL')}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-all ${
                selectedDomainFilter === 'ALL'
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 font-bold'
                  : 'bg-slate-950 text-slate-400 hover:text-slate-200 hover:bg-slate-800 border border-slate-800'
              }`}
            >
              All ({totalControlsCount})
            </button>
            {availableDomains.map((domain) => {
              const isSelected = selectedDomainFilter === domain.code;
              const count = frameworkControls.filter((c) => c.domain === domain.code).length;
              if (count === 0 && !isSelected) return null;
              return (
                <button
                  key={domain.code}
                  onClick={() => setSelectedDomainFilter(domain.code)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-all ${
                    isSelected
                      ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 font-bold'
                      : 'bg-slate-950 text-slate-400 hover:text-slate-200 hover:bg-slate-800 border border-slate-800'
                  }`}
                >
                  {domain.code} ({count})
                </button>
              );
            })}
          </div>

          {/* Status Selector */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-xs font-semibold text-slate-400 mr-1 flex items-center gap-1">
              <Filter className="w-3.5 h-3.5 text-cyan-400" /> Status:
            </span>
            {(
              [
                { id: 'ALL' },
                { id: 'MET' },
                { id: 'IN_PROGRESS' },
                { id: 'NOT_STARTED' },
                { id: 'NOT_MET' },
              ] as { id: ControlStatus | 'ALL' }[]
            ).map((item) => {
              const isSelected = selectedStatusFilter === item.id;
              return (
                <button
                  key={item.id}
                  aria-pressed={isSelected}
                  onClick={() => setSelectedStatusFilter(item.id)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-all ${
                    isSelected
                      ? 'bg-slate-200 text-slate-900 font-bold shadow-sm'
                      : 'bg-slate-950 text-slate-400 hover:text-slate-200 hover:bg-slate-800 border border-slate-800'
                  }`}
                >
                  {item.id === 'ALL' ? 'All' : statusDisplayLabel(item.id)}
                </button>
              );
            })}
          </div>

          {/* Responsibility filter (#334): lists a control when one of its applicable objectives has the label; waits for the objectives */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <label htmlFor={respFilterId} className="text-xs font-semibold text-slate-400 mr-1 flex items-center gap-1">
              <Building2 className="w-3.5 h-3.5 text-cyan-400" aria-hidden="true" /> Responsibility:
            </label>
            <select
              id={respFilterId}
              value={selectedResponsibilityFilter}
              disabled={!objectivesReady}
              aria-describedby={respHintId}
              onChange={(e) => setSelectedResponsibilityFilter(e.target.value as ResponsibilityFilter)}
              className="bg-slate-950 text-cyan-300 border border-slate-800 rounded-lg px-2.5 py-1 text-xs font-medium focus:outline-none focus:border-cyan-400 focus:ring-1 focus:ring-cyan-400 cursor-pointer shadow-sm hover:border-slate-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {RESPONSIBILITY_FILTER_OPTIONS.map((f) => (
                <option key={f} value={f}>{RESPONSIBILITY_FILTER_LABELS[f]}</option>
              ))}
            </select>
            <span id={respHintId} className={objectivesReady ? 'sr-only' : 'text-[11px] text-slate-400'}>
              {objectivesReady ? 'Lists a control when at least one of its applicable objectives has this label.' : 'Available once the objectives are loaded.'}
            </span>
          </div>

          {/* Baseline Filter Dropdown (only a framework with baselines offers it) */}
          {frameworkHasBaselines(activeFramework) && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-xs font-semibold text-slate-400 mr-1 flex items-center gap-1">
              <SlidersHorizontal className="w-3.5 h-3.5 text-cyan-400" /> Baseline:
            </span>
            <select
              value={selectedBaselineFilter}
              onChange={(e) => setSelectedBaselineFilter(e.target.value as typeof selectedBaselineFilter)}
              className="bg-slate-950 text-cyan-300 border border-slate-800 rounded-lg px-2.5 py-1 text-xs font-medium focus:outline-none focus:border-cyan-400 focus:ring-1 focus:ring-cyan-400 cursor-pointer shadow-sm hover:border-slate-700 transition-colors"
            >
              <option value="ALL">All Controls</option>
              <option value="LOW">Low Baseline</option>
              <option value="MODERATE">Moderate Baseline</option>
              <option value="HIGH">High Baseline</option>
              {activeFramework === 'NIST_800_53_REV5' && <option value="PRIVACY">Privacy Baseline</option>}
            </select>
          </div>
          )}

          {/* SP 800-53: base controls and control enhancements */}
          {activeFramework === 'NIST_800_53_REV5' && (
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-xs font-semibold text-slate-400 mr-1">Show:</span>
              <select
                aria-label="Base controls or enhancements"
                value={selectedKindFilter}
                onChange={(e) => setSelectedKindFilter(e.target.value as typeof selectedKindFilter)}
                className="bg-slate-950 text-cyan-300 border border-slate-800 rounded-lg px-2.5 py-1 text-xs font-medium focus:outline-none focus:border-cyan-400 focus:ring-1 focus:ring-cyan-400 cursor-pointer"
              >
                <option value="ALL">Controls and enhancements</option>
                <option value="BASE">Base controls only</option>
                <option value="ENHANCEMENT">Enhancements only</option>
              </select>
            </div>
          )}

          {/* CMMC Level 2 Impact Weight Filter */}
          {activeFramework === 'CMMC_L2' && (
            <div className="w-full pt-3 border-t border-slate-800/60 flex items-center gap-1.5 flex-wrap">
              <span className="text-xs font-semibold text-slate-400 mr-1 flex items-center gap-1">
                <Sparkles className="w-3.5 h-3.5 text-rose-400" /> Filter by Impact Weight:
              </span>
              <button
                onClick={() => setSelectedWeightFilter('ALL')}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-all ${
                  selectedWeightFilter === 'ALL'
                    ? 'bg-slate-200 text-slate-900 font-bold shadow-sm'
                    : 'bg-slate-950 text-slate-400 hover:text-slate-200 hover:bg-slate-800 border border-slate-800'
                }`}
              >
                All ({totalControlsCount})
              </button>
              <button
                onClick={() => setSelectedWeightFilter(5)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-all flex items-center gap-1.5 ${
                  selectedWeightFilter === 5
                    ? 'bg-rose-500/20 text-rose-300 border border-rose-500/50 ring-1 ring-cyan-400/40 font-bold shadow-[0_0_10px_rgba(244,63,94,0.3)]'
                    : 'bg-slate-950 text-slate-400 hover:text-rose-300 hover:bg-slate-800 border border-slate-800'
                }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-pulse motion-reduce:animate-none" />
                <span>5-Pt (High Impact)</span>
                <span className="text-xs font-mono opacity-80">({weightCounts.five})</span>
              </button>
              <button
                onClick={() => setSelectedWeightFilter(3)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-all flex items-center gap-1.5 ${
                  selectedWeightFilter === 3
                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/50 ring-1 ring-amber-500/30 font-bold shadow-sm'
                    : 'bg-slate-950 text-slate-400 hover:text-amber-300 hover:bg-slate-800 border border-slate-800'
                }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                <span>3-Pt (Mod Impact)</span>
                <span className="text-xs font-mono opacity-80">({weightCounts.three})</span>
              </button>
              <button
                onClick={() => setSelectedWeightFilter(1)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-all flex items-center gap-1.5 ${
                  selectedWeightFilter === 1
                    ? 'bg-slate-800 text-slate-200 border border-slate-600 font-bold shadow-sm'
                    : 'bg-slate-950 text-slate-400 hover:text-slate-200 hover:bg-slate-800 border border-slate-800'
                }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-slate-500" />
                <span>1-Pt (Std Impact)</span>
                <span className="text-xs font-mono opacity-80">({weightCounts.one})</span>
              </button>
              {weightCounts.none > 0 && (
                <button
                  onClick={() => setSelectedWeightFilter(0)}
                  title="3.12.4 (System Security Plan) carries no SPRS point value: without a plan the assessment cannot be scored."
                  className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-all flex items-center gap-1.5 ${
                    selectedWeightFilter === 0
                      ? 'bg-slate-800 text-slate-200 border border-slate-600 font-bold shadow-sm'
                      : 'bg-slate-950 text-slate-400 hover:text-slate-200 hover:bg-slate-800 border border-slate-800'
                  }`}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-slate-700" />
                  <span>No point value</span>
                  <span className="text-xs font-mono opacity-80">({weightCounts.none})</span>
                </button>
              )}
            </div>
          )}

        </div>
      </div>

      {/* Controls Display: Cards View vs Table View */}
      {filteredControls.length === 0 ? (
        <div className="stitch-card text-center py-16 p-8 space-y-3">
          <HelpCircle className="w-10 h-10 text-slate-400 mx-auto" />
          <h3 className="text-base font-bold text-white">No controls match your filter criteria</h3>
          <p className="text-xs text-slate-400 max-w-sm mx-auto">
            {matrixEmptyFilterMessage({
              catalog: catalogUpdateFilter !== null,
              metMismatch: metMismatchFilter !== null,
              responsibility: objectivesReady && selectedResponsibilityFilter !== 'ALL' ? RESPONSIBILITY_FILTER_LABELS[selectedResponsibilityFilter] : null,
            })}
          </p>
          <button
            onClick={() => {
              setSelectedDomainFilter('ALL');
              setSelectedStatusFilter('ALL');
              setSelectedResponsibilityFilter('ALL');
              setSearchQuery('');
              setCatalogUpdateFilter(null);
              setMetMismatchFilter(null);
            }}
            className="btn-secondary text-xs px-3.5 py-2 mt-2"
          >
            Reset Filters
          </button>
        </div>
      ) : viewMode === 'cards' ? (
        /* Cards View using ControlCard component */
        <div className="grid grid-cols-1 gap-4">
          {shownControls.map((ctrl) => {
            const domainInfo = currentFrameworkDef.domains[ctrl.domain] || {
              code: ctrl.domain,
              name: ctrl.domainName || ctrl.domain,
              description: '',
              totalControls: 0,
              iconName: 'Shield',
              color: '#06b6d4',
            };
            return (
              <ControlCard
                key={ctrl.id}
                control={ctrl}
                domainInfo={domainInfo}
                onOpenDetailModal={() => handleControlClick(ctrl.id)}
                metMismatch={mismatchById.get(ctrl.id) ?? null}
                configSuggestion={cardSuggestionFor(suggestionIndex, ctrl.id, state.controls[ctrl.id]?.status ?? 'NOT_STARTED', notesEditable)}
                rev2Suggestion={chipSuggestion(rev2Index, ctrl.id, state.controls[ctrl.id]?.status ?? 'NOT_STARTED', notesEditable)}
              />
            );
          })}
        </div>
      ) : (
        /* High-Density Matrix Table View */
        <div className="overflow-x-auto rounded-xl border border-slate-800 stitch-card">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-950/80 text-slate-400 uppercase font-mono font-semibold text-xs tracking-wider border-b border-slate-800">
              <tr>
                <th className="py-3.5 px-4">Control ID</th>
                <th className="py-3.5 px-4">Title & Authority Reference</th>
                <th className="py-3.5 px-4">Family / Domain</th>
                <th className="py-3.5 px-4">Audit Status</th>
                <th className="py-3.5 px-4">Reference mappings</th>
                <th className="py-3.5 px-4">Evidence</th>
                <th className="py-3.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-sans">
              {shownControls.map((ctrl) => {
                const ctrlState = state.controls[ctrl.id];
                const status = ctrlState?.status || 'NOT_STARTED';
                const domainInfo = currentFrameworkDef.domains[ctrl.domain] || {
                  code: ctrl.domain,
                  name: ctrl.domainName || ctrl.domain,
                  color: '#06b6d4',
                };
                const evidenceList = state.evidenceIndex.filter((e) => e.controlId === ctrl.id);
                const evidenceCount = evidenceList.length;
                const hasInheritedEvidence = evidenceList.some(
                  (e) => e.syncStatus === 'inherited' || (e.description && e.description.startsWith('[Inherited'))
                );
                const hasNotes = hasSspStatement(ctrl.id, ctrlState?.implementationNotes, state.objectives, activeFramework);
                const mismatch = mismatchById.get(ctrl.id);
                const tableSuggestion = cardSuggestionFor(suggestionIndex, ctrl.id, status, notesEditable);
                const tableRev2Suggestion = chipSuggestion(rev2Index, ctrl.id, status, notesEditable);
                const authorityRef = ctrl.authorityReference || ctrl.farReference || 'Baseline';
                const mappings = ctrl.mappings || [];

                return (
                  <tr
                    key={ctrl.id}
                    className="hover:bg-slate-800/50 transition-colors even:bg-slate-950/30 odd:bg-transparent"
                  >
                    {/* Control ID in Bold Monospace */}
                    <td className="py-3 px-4">
                      <span
                        className="font-mono font-bold text-xs px-2.5 py-1 rounded bg-cyan-950/50 text-cyan-300 border border-cyan-500/30"
                        title={cmmcDisplayId(ctrl.id, activeFramework) !== ctrl.id ? `Stored as ${ctrl.id}` : undefined}
                      >
                        {cmmcDisplayId(ctrl.id, activeFramework)}
                      </span>
                    </td>

                    {/* Title & Authority Reference */}
                    <td className="py-3 px-4 max-w-sm">
                      <button type="button" 
                        onClick={() => handleControlClick(ctrl.id)}
                        className="text-left font-bold text-white hover:text-cyan-300 cursor-pointer transition-colors truncate"
                      >
                        {ctrl.title}
                      </button>
                      <div className="text-xs font-mono text-slate-400 mt-0.5">
                        {authorityRef}
                      </div>
                    </td>

                    {/* Domain */}
                    <td className="py-3 px-4">
                      <span
                        className="text-xs font-semibold px-2 py-0.5 rounded"
                        style={{
                          backgroundColor: `${domainInfo.color}15`,
                          color: domainInfo.color,
                          border: `1px solid ${domainInfo.color}30`,
                        }}
                      >
                        {domainInfo.name}
                      </span>
                    </td>

                    {/* Status Badge */}
                    <td className="py-3 px-4">
                      {status === 'MET' ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold font-mono bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                          <CheckCircle2 className="w-3 h-3 text-emerald-400" aria-hidden="true" /> {statusDisplayLabel(status)}
                        </span>
                      ) : status === 'NOT_MET' ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold font-mono bg-rose-500/15 text-rose-300 border border-rose-500/30">
                          <AlertTriangle className="w-3 h-3 text-rose-400" aria-hidden="true" /> {statusDisplayLabel(status)}
                        </span>
                      ) : status === 'IN_PROGRESS' ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold font-mono bg-amber-500/15 text-amber-300 border border-amber-500/30">
                          <Clock className="w-3 h-3 text-amber-400" aria-hidden="true" /> {statusDisplayLabel(status)}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold font-mono bg-slate-800 text-slate-400 border border-slate-700">
                          <HelpCircle className="w-3 h-3 text-slate-400" aria-hidden="true" /> {statusDisplayLabel(status)}
                        </span>
                      )}
                      {mismatch && (
                        <span className="ml-1.5 inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs font-semibold bg-amber-500/10 text-amber-300 border border-amber-500/30">
                          {mismatch.open} of {mismatch.total} objectives open
                        </span>
                      )}
                      {tableSuggestion && (
                        <span className={`mt-1 flex w-fit items-center gap-1 px-1.5 py-0.5 rounded text-xs font-semibold border ${CONFIG_SUGGESTION_CLASS[tableSuggestion]}`}>
                          <ListChecks className="w-3 h-3 shrink-0" aria-hidden="true" />
                          <span>{cardSuggestionText(tableSuggestion)}</span>
                        </span>
                      )}
                      {tableRev2Suggestion && (
                        <span className={`mt-1 flex w-fit items-center gap-1 px-1.5 py-0.5 rounded text-xs font-semibold border ${REV2_SUGGESTION_CLASS[tableRev2Suggestion]}`}>
                          <ArrowLeftRight className="w-3 h-3 shrink-0" aria-hidden="true" />
                          <span>{chipText(tableRev2Suggestion)}</span>
                        </span>
                      )}
                    </td>

                    {/* Cross-Framework Mappings */}
                    <td className="py-3 px-4">
                      {mappings.length > 0 ? (
                        <div className="flex items-center gap-1 flex-wrap max-w-[180px]">
                          {mappings.slice(0, 2).map((m, idx) => (
                            <span
                              key={idx}
                              title={`${FRAMEWORK_REGISTRY[m.targetFramework]?.shortName ?? m.targetFramework} (reference): ${m.targetTitle || m.targetControlId}`}
                              className="text-xs font-mono px-1.5 py-0.5 rounded bg-indigo-950/60 text-indigo-300 border border-indigo-500/30"
                            >
                              {m.targetControlId}
                            </span>
                          ))}
                          {mappings.length > 2 && (
                            <span className="text-xs text-slate-400 font-mono">+{mappings.length - 2}</span>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400 font-mono">—</span>
                      )}
                    </td>

                    {/* Evidence & Narrative */}
                    <td className="py-3 px-4 text-xs">
                      <div className="flex items-center gap-2 text-slate-400">
                        <span className={`flex items-center gap-1 ${hasNotes ? 'text-emerald-400' : 'text-slate-400'}`}>
                          <FileEdit className="w-3 h-3" />
                          {hasNotes ? 'Drafted' : 'None'}
                        </span>
                        <span>•</span>
                        <span className={`flex items-center gap-1 ${evidenceCount > 0 ? 'text-cyan-400' : 'text-slate-400'}`}>
                          <Paperclip className="w-3 h-3" />
                          {evidenceCount}
                          {hasInheritedEvidence && (
                            <span className="text-xs font-mono text-amber-300 bg-amber-500/20 border border-amber-500/30 px-1 rounded ml-1">
                              Inherited
                            </span>
                          )}
                        </span>
                      </div>
                    </td>

                    {/* Action */}
                    <td className="py-3 px-4 text-right">
                      <button
                        onClick={() => handleControlClick(ctrl.id)}
                        className="btn-primary text-xs px-2.5 py-1"
                      >
                        <span>Document</span>
                        <ChevronRight className="w-3 h-3" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {filteredControls.length > shownControls.length && (
        <div className="flex flex-col items-center gap-1 py-2" role="status">
          <p className="text-xs text-slate-400">
            Showing {shownControls.length} of {filteredControls.length} controls
          </p>
          <button type="button" onClick={() => setVisibleCount((n) => n + PAGE_SIZE)} className="btn-secondary text-xs px-3.5 py-2">
            Show {Math.min(PAGE_SIZE, filteredControls.length - shownControls.length)} more
          </button>
        </div>
      )}

    </div>
  );
};

export const AssessmentMatrix: React.FC<AssessmentMatrixProps> = (props) => {
  const { activeFramework } = useTenant();
  return (
    <ErrorBoundary name="Control Matrix" variant="panel" resetKeys={[activeFramework]}>
      <AssessmentMatrixContent {...props} />
    </ErrorBoundary>
  );
};

export default AssessmentMatrix;
