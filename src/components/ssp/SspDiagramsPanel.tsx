import React, { useId } from 'react';
import { AlertTriangle, CheckCircle2, CircleDashed, Eye, FileText, ImageOff, ListChecks, Loader2, Lock, Network, Workflow } from 'lucide-react';
import { ErrorNotice } from '../common/ErrorNotice';
import { SMALL_BUTTON } from '../reports/PoamGroupPanel';
import type { ReportSubsection } from '../../types/report';
import type { SspDiagramsSnapshot } from '../../data/ssp/sspDiagrams';
import {
  SSP_DIAGRAMS_COPY, diagramChecklistTarget, diagramFigureView, diagramFileView, diagramSlotHeading, diagramSlotNotes, diagramSlotSource, diagramSlotStatus,
  diagramsImagesAnnouncement, diagramsPanelState, noSlotsText, openChecklistHint, type DiagramDocsStatus, type DiagramImagesStatus,
} from '../../data/ssp/sspDiagramsPanelView';

const NOTE_CLASS = 'rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-2.5 text-xs text-slate-400';
const AMBER_NOTE = 'flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200';
const CHIP = { emerald: 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300', neutral: 'bg-slate-800 border-slate-700 text-slate-300' };

export interface SspDiagramsPanelProps {
  docsStatus: DiagramDocsStatus;
  diagrams: SspDiagramsSnapshot | undefined;
  browserOnly: boolean;
  checklistApplies: boolean;
  frameworkTitle: string;
  readOnlyReason: 'role' | 'archived' | null;
  images: Readonly<Record<string, string>>;
  imagesStatus: DiagramImagesStatus;
  onView: (evidenceId: string) => void;
  onOpenChecklist: (expectedId: string) => void;
  onRetry: () => void;
}

/** The diagrams of 2.1.4 / 2.1.5 (#244), read-only: what the register holds for each slot, and how to add a diagram. Props only, so the tests can render it. */
export const SspDiagramsPanel: React.FC<SspDiagramsPanelProps> = ({
  docsStatus, diagrams, browserOnly, checklistApplies, frameworkTitle, readOnlyReason, images, imagesStatus, onView, onOpenChecklist, onRetry,
}) => {
  const baseId = useId();
  const headingId = `${baseId}-heading`;
  const openHintId = `${baseId}-open-hint`;
  const state = diagramsPanelState({ docsStatus, browserOnly, checklistApplies, diagrams });
  const slots = diagrams ? diagrams.slots : [];
  return (
    <section aria-labelledby={headingId} className="space-y-3 pt-5 border-t border-slate-800">
      <h4 id={headingId} className="text-sm font-bold text-white flex items-center gap-2">
        <Network className="w-4 h-4 text-cyan-400" aria-hidden="true" />{SSP_DIAGRAMS_COPY.heading}
      </h4>
      <p className="text-xs text-slate-400">{SSP_DIAGRAMS_COPY.intro}</p>
      <p role="status" aria-live="polite" className="sr-only">{state === 'ready' ? diagramsImagesAnnouncement(imagesStatus) : ''}</p>
      {state === 'loading' && <p role="status" aria-live="polite" className="text-xs text-slate-400 flex items-center gap-2"><Loader2 className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />{SSP_DIAGRAMS_COPY.loading}</p>}
      {(state === 'error' || state === 'checklist_error') && (
        <div className="space-y-2">
          <ErrorNotice message={state === 'error' ? SSP_DIAGRAMS_COPY.loadError : SSP_DIAGRAMS_COPY.checklistError} />
          <button type="button" onClick={onRetry} className={SMALL_BUTTON}>{SSP_DIAGRAMS_COPY.retry}</button>
        </div>
      )}
      {state === 'browser_only' && <p role="note" className={NOTE_CLASS}>{SSP_DIAGRAMS_COPY.browserOnly}</p>}
      {state === 'no_program' && <p role="note" className={NOTE_CLASS}>{SSP_DIAGRAMS_COPY.noProgram}</p>}
      {state === 'no_slots' && <p role="note" className={NOTE_CLASS}>{noSlotsText(frameworkTitle)}</p>}
      {state === 'ready' && (
        <>
          {readOnlyReason && (
            <p role="note" className={`${NOTE_CLASS} flex items-center gap-2`}>
              <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />{readOnlyReason === 'archived' ? SSP_DIAGRAMS_COPY.archived : SSP_DIAGRAMS_COPY.readOnly}
            </p>
          )}
          <ul aria-label={SSP_DIAGRAMS_COPY.slotsLabel} className="space-y-3">
            {slots.map((s) => {
              const status = diagramSlotStatus(s);
              const heading = diagramSlotHeading(s.slot);
              const SlotIcon = s.slot === 'network' ? Network : Workflow;
              const StatusIcon = status.present ? CheckCircle2 : CircleDashed;
              return (
                <li key={s.slot} className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <SlotIcon className="w-4 h-4 text-cyan-400" aria-hidden="true" />
                    <span className="text-xs font-semibold text-white">{heading}</span>
                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-semibold ${CHIP[status.tone]}`}>
                      <StatusIcon className="w-3 h-3" aria-hidden="true" />{status.text}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400">{diagramSlotSource(s.slot)}</p>
                  {s.files.length === 0 && <p className="text-xs text-slate-400">{SSP_DIAGRAMS_COPY.empty}</p>}
                  {s.files.length > 0 && (
                    <ul className="grid grid-cols-1 sm:grid-cols-2 gap-3" aria-label={`${heading}: files`}>
                      {s.files.map((file) => {
                        const f = diagramFileView(file, images, imagesStatus);
                        const viewId = f.viewId;
                        return (
                          <li key={f.key}>
                            <figure className="h-full rounded-lg border border-slate-800 bg-slate-900 p-2 space-y-2">
                              {f.imageSrc ? (
                                <img src={f.imageSrc} alt={f.alt} className="max-h-40 w-full object-contain rounded bg-white" />
                              ) : (
                                <div aria-hidden="true" className="h-24 flex items-center justify-center rounded bg-slate-950 text-slate-400">
                                  {f.state === 'image_loading' ? <Loader2 className="w-6 h-6 animate-spin motion-reduce:animate-none" /> : f.state === 'image_failed' ? <ImageOff className="w-6 h-6" /> : <FileText className="w-6 h-6" />}
                                </div>
                              )}
                              <figcaption className="text-xs space-y-0.5">
                                <span className="block font-semibold text-white break-words">{f.title}</span>
                                <span className="block text-slate-400 break-all">{f.detail}</span>
                                {f.reason && <span className={`block ${f.state === 'image_failed' ? 'text-amber-300' : 'text-slate-400'}`}>{f.reason}</span>}
                              </figcaption>
                              {viewId !== null && (
                                <button type="button" onClick={() => onView(viewId)} aria-label={f.viewLabel} className={`${SMALL_BUTTON} inline-flex items-center gap-1.5`}>
                                  <Eye className="w-3.5 h-3.5" aria-hidden="true" /><span>{SSP_DIAGRAMS_COPY.view}</span>
                                </button>
                              )}
                            </figure>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {diagramSlotNotes(s).map((n) => <p key={n} className="text-xs text-amber-300">{n}</p>)}
                </li>
              );
            })}
          </ul>
          {imagesStatus === 'partial' && (
            <p role="note" className={AMBER_NOTE}><AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" aria-hidden="true" /><span>{SSP_DIAGRAMS_COPY.imagesPartial}</span></p>
          )}
          {readOnlyReason === null && slots.some((s) => !s.present) && (
            <div className={NOTE_CLASS}>
              <p className="font-semibold text-slate-300">{SSP_DIAGRAMS_COPY.howToHeading}</p>
              <ol className="mt-1 list-decimal pl-5 space-y-0.5">{SSP_DIAGRAMS_COPY.howToSteps.map((step) => <li key={step}>{step}</li>)}</ol>
            </div>
          )}
          {diagrams && (
            <div className="space-y-1">
              <button type="button" onClick={() => onOpenChecklist(diagramChecklistTarget(diagrams).expectedId)} aria-describedby={openHintId} className={`${SMALL_BUTTON} inline-flex items-center gap-1.5`}>
                <ListChecks className="w-3.5 h-3.5" aria-hidden="true" />{SSP_DIAGRAMS_COPY.openChecklist}
              </button>
              <p id={openHintId} className="text-[11px] text-slate-400">{openChecklistHint(diagramChecklistTarget(diagrams).slot)}</p>
            </div>
          )}
        </>
      )}
    </section>
  );
};

/** One of 2.1.4 / 2.1.5 in the light document view of the SSP builder: the compiled text and the figures. */
export const SspDiagramsDocumentBlock: React.FC<{ sub: ReportSubsection; images: Readonly<Record<string, string>>; imagesStatus: DiagramImagesStatus }> = ({ sub, images, imagesStatus }) => (
  <div className="space-y-2">
    <h4 className="text-xs font-semibold text-slate-700">{sub.title}</h4>
    {sub.content && <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 text-xs text-slate-800 whitespace-pre-wrap">{sub.content}</div>}
    {sub.figures && sub.figures.length > 0 && (
      <ul className="space-y-3" aria-label={`${sub.title}: diagrams`}>
        {sub.figures.map((fig, i) => {
          const fv = diagramFigureView(fig, images, imagesStatus);
          return (
            <li key={i}>
              <figure className="print-avoid-break p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-2">
                {fv.imageSrc && <img src={fv.imageSrc} alt={fv.alt} className="mx-auto max-h-[32rem] w-auto max-w-full object-contain bg-white" />}
                {fv.placeholder && <p className="text-xs text-slate-500 italic">{fv.placeholder}</p>}
                <figcaption className="text-xs text-slate-800">
                  <span className="font-semibold text-slate-900">{fv.caption}</span>
                  {fv.detail && <span className="block text-slate-600 break-all">{fv.detail}</span>}
                </figcaption>
              </figure>
            </li>
          );
        })}
      </ul>
    )}
  </div>
);
