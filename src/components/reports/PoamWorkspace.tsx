import React, { useMemo, useRef } from 'react';
import { AlertTriangle, FileSpreadsheet } from 'lucide-react';
import { useAssessment } from '../../context/AssessmentContext';
import { useTenant } from '../../context/TenantContext';
import type { FrameworkControlDefinition } from '../../types/framework';
import type { POAMEntry } from '../../types/report';
import type { Program } from '../../types/program';
import type { UseVmPoam } from '../../hooks/useVmPoam';
import type { UseControlPoam } from '../../hooks/useControlPoam';
import type { UseDeviceLifecycle } from '../../hooks/useDeviceLifecycle';
import { eolDraftsPermitted, eolPoamControlIds } from '../../data/lifecycle/osLifecycle';
import { osPoamNavText } from '../../data/reports/osLifecyclePoamView';
import { poamExportNote, poamHeaderText } from '../../data/reports/vmPoamView';
import { CONTROL_POAM_COPY, controlPoamExportNotice } from '../../data/reports/controlPoamForm';
import { PoamControlsSection } from './PoamControlsSection';
import { PoamVulnerabilitiesSection } from './PoamVulnerabilitiesSection';
import { PoamOsLifecycleSection } from './PoamOsLifecycleSection';
import { SMALL_BUTTON } from './PoamGroupPanel';

export interface PoamWorkspaceProps {
  entries: POAMEntry[];
  framework: string;
  frameworkControls: FrameworkControlDefinition[];
  vm: UseVmPoam;
  /** The recorded POA&M fields of the control entries (#304); without it the control rows are read-only. */
  controlPoam?: UseControlPoam;
  /** The program's end-of-life drafts (#245); without it the section is not shown. */
  osLifecycle?: UseDeviceLifecycle;
  /** How many accepted end-of-life items the CSV adds. */
  osExportCount?: number;
  /** The open vulnerability items as the exports carry them (for the CSV button). */
  vmEntries: POAMEntry[];
  programs: Program[];
  onExportCsv: () => void;
  /** Called before the Programs page opens (the export modal closes itself here). */
  onNavigateAway?: () => void;
}

/**
 * The POA&M tab: the control entries (#278) and the vulnerability items (#274). A write role (Tenant Owner, Admin or MSP Admin) can edit a
 * vulnerability item (#297) and a control entry's owner, date, resources, plan and milestones (#304); other roles can view them. The exports always hold every open entry.
 */
export const PoamWorkspace: React.FC<PoamWorkspaceProps> = ({ entries, framework, frameworkControls, vm, controlPoam, osLifecycle, osExportCount, vmEntries, programs, onExportCsv, onNavigateAway }) => {
  const { setSelectedControlId, setActiveTab } = useAssessment();
  const { canEdit, activeProgram } = useTenant();
  const openPrograms = () => {
    onNavigateAway?.();
    setActiveTab('programs');
  };
  const controlsHeadingRef = useRef<HTMLHeadingElement>(null);
  const vulnHeadingRef = useRef<HTMLHeadingElement>(null);
  const osHeadingRef = useRef<HTMLHeadingElement>(null);
  const osDraftsPermitted = eolDraftsPermitted(framework);
  const osControlIds = useMemo(() => eolPoamControlIds(framework, new Set(frameworkControls.map((c) => c.id))), [framework, frameworkControls]);
  const jump = (r: React.RefObject<HTMLHeadingElement | null>) => {
    r.current?.scrollIntoView({ block: 'start' });
    r.current?.focus();
  };
  const { load } = vm;
  const exportNotice = controlPoam ? controlPoamExportNotice(controlPoam.load) : null;
  const targetProgramName = load.status === 'ready' ? programs.find((p) => p.id === load.data.rules.vmTargetProgramId)?.name ?? null : null;

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 flex items-start justify-between flex-wrap gap-4 shadow-lg">
        <div className="min-w-0 space-y-1">
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-amber-400" aria-hidden="true" />
            Plan of Action & Milestones (POA&M)
          </h3>
          <p className="text-xs text-slate-400">{poamHeaderText(entries.length, load)}</p>
          <p className="text-xs text-slate-400">{poamExportNote(load)}</p>
          {exportNotice && (
            <div role="note" className="flex flex-wrap items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" aria-hidden="true" />
              <span className="flex-1">{exportNotice.text}</span>
              {exportNotice.retry && <button type="button" onClick={() => { void controlPoam?.reload(); }} className={`${SMALL_BUTTON} shrink-0`}>{CONTROL_POAM_COPY.retry}</button>}
            </div>
          )}
          <nav aria-label="POA&M sections" className="flex flex-wrap gap-2 pt-1">
            <button type="button" onClick={() => jump(controlsHeadingRef)} className={SMALL_BUTTON}>Controls ({entries.length})</button>
            {load.status !== 'unsupported' && (
              <button type="button" onClick={() => jump(vulnHeadingRef)} className={SMALL_BUTTON}>
                Vulnerabilities{load.status === 'ready' ? ` (${load.data.openItemsTotal})` : ''}
              </button>
            )}
            {osLifecycle && <button type="button" onClick={() => jump(osHeadingRef)} className={SMALL_BUTTON}>{osPoamNavText(osLifecycle.status, osLifecycle.data)}</button>}
          </nav>
        </div>
        <button
          type="button"
          onClick={onExportCsv}
          disabled={entries.length + vmEntries.length + (osExportCount ?? 0) === 0}
          className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold flex items-center gap-2 transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
        >
          <FileSpreadsheet className="w-4 h-4 text-emerald-400" aria-hidden="true" />
          <span>Download POA&M (CSV)</span>
        </button>
      </div>
      <PoamControlsSection
        entries={entries}
        framework={framework}
        controls={frameworkControls}
        vmLoad={load}
        onOpenControl={setSelectedControlId}
        headingRef={controlsHeadingRef}
        controlPoam={controlPoam}
        canEdit={canEdit}
      />
      <PoamVulnerabilitiesSection
        load={load}
        onRetry={() => { void vm.reload(); }}
        framework={framework}
        targetProgramName={targetProgramName}
        headingRef={vulnHeadingRef}
        canEdit={canEdit}
        itemApi={vm.itemApi}
        includeClosed={vm.includeClosed}
        onIncludeClosedChange={vm.setIncludeClosed}
        refreshing={vm.refreshing}
        refreshFailed={vm.refreshFailed}
        onRefresh={() => { void vm.reload(true); }}
        onItemSaved={vm.applySaved}
        onOpenPrograms={openPrograms}
      />
      {osLifecycle && (
        <PoamOsLifecycleSection
          status={osLifecycle.status}
          errorKind={osLifecycle.errorKind}
          data={osLifecycle.data}
          framework={framework}
          controlIds={osControlIds}
          poamPermitted={osDraftsPermitted}
          canEdit={canEdit}
          archived={Boolean(activeProgram?.archived)}
          headingRef={osHeadingRef}
          onRetry={() => { void osLifecycle.reload(); }}
          onReloadQuiet={() => { void osLifecycle.reload(true); }}
          onStage={osLifecycle.stage}
          onAccept={osLifecycle.accept}
          onDismiss={osLifecycle.dismiss}
        />
      )}
    </div>
  );
};