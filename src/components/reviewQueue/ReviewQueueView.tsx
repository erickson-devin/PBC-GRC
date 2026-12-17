import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Ban, CheckCircle2, Clock, CloudOff, Inbox, Info, Lock, RefreshCw } from 'lucide-react';
import { useTenant } from '../../context/TenantContext';
import { useAssessment } from '../../context/AssessmentContext';
import { useReviewQueue } from '../../hooks/useReviewQueue';
import { ErrorNotice } from '../common/ErrorNotice';
import { VmRemediationModal } from '../telemetry/VmRemediationModal';
import { reviewQueueRows, reviewQueueTotal } from '../../data/reviewQueue/reviewQueueView';
import type { ReviewQueueTarget } from '../../data/reviewQueue/reviewQueueView';
import {
  REVIEW_QUEUE_HINTS,
  REVIEW_QUEUE_TEXT as T,
  reviewQueueAction,
  reviewQueueDisplay,
  reviewQueueHeadline,
  reviewQueueOldest,
  reviewQueueScopeText,
  reviewQueueStatus,
} from '../../data/reviewQueue/reviewQueueUiView';
import type { ReviewQueueDisplay, ReviewQueueTone } from '../../data/reviewQueue/reviewQueueUiView';
import { frameworkLabel } from '../../data/tenantFrameworkPolicy';
import type { ReviewQueueResponse } from '../../types/reviewQueue';

/**
 * The review queue (#365): per source, how many items wait for a person and where they are confirmed, for the active program. Read-only: nothing is
 * accepted, rejected or dismissed here, and AI output stays staged. Counts only, React state only: nothing is stored or logged.
 */

const TABLE_HEAD_CLASS = 'border-b border-slate-800 bg-slate-900/80 text-slate-400 font-semibold';
const BUTTON_CLASS = 'px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold flex items-center gap-1.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500';
// Status is always written out; colour and icon only repeat it
const TONE: Record<ReviewQueueTone, { cls: string; Icon: React.ElementType }> = {
  waiting: { cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30', Icon: Clock },
  clear: { cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30', Icon: CheckCircle2 },
  role: { cls: 'bg-slate-800 text-slate-300 border-slate-700', Icon: Lock },
  not_applicable: { cls: 'bg-slate-800 text-slate-300 border-slate-700', Icon: Ban },
  error: { cls: 'bg-rose-500/15 text-rose-300 border-rose-500/30', Icon: AlertTriangle },
};

export const ReviewQueueView: React.FC = () => {
  const { currentTenant, activeProgram, programsStatus } = useTenant();
  const { setActiveTab, requestFocus } = useAssessment();
  const { load, reload } = useReviewQueue();
  const serverBacked = Boolean(currentTenant.serverBacked);
  const programId = activeProgram?.id ?? null;
  const programName = activeProgram?.name ?? 'This program';
  const frameworkName = activeProgram ? frameworkLabel(activeProgram.framework) : '';
  const headingId = useId();
  const [snapshot, setSnapshot] = useState<ReviewQueueResponse | null>(null);
  const [remediationOpen, setRemediationOpen] = useState(false);
  const retryRef = useRef<HTMLButtonElement>(null);
  const headlineRef = useRef<HTMLParagraphElement>(null);
  // After Try again / Refresh: focus the result (headline) or the Try again button. After the remediation window: only if it failed.
  const refocus = useRef<'result' | 'error-only' | null>(null);

  useEffect(() => {
    if (load.status === 'ready') setSnapshot(load.data);
  }, [load]);
  const display: ReviewQueueDisplay = reviewQueueDisplay(load, snapshot, programId);
  const rows = useMemo(() => (display.data ? reviewQueueRows(display.data) : []), [display.data]);
  const totals = useMemo(() => (display.data ? reviewQueueTotal(display.data) : null), [display.data]);
  const failed = rows.filter((r) => r.reason === 'error').length;

  useEffect(() => {
    if (!refocus.current || display.phase === 'loading' || display.refreshing) return;
    const mode = refocus.current;
    refocus.current = null;
    if (display.phase === 'error') requestAnimationFrame(() => retryRef.current?.focus());
    else if (mode === 'result' && display.phase === 'ready') requestAnimationFrame(() => headlineRef.current?.focus());
  }, [display.phase, display.refreshing]);

  const recount = (mode: 'result' | 'error-only'): void => {
    if (display.refreshing) return;
    refocus.current = mode;
    void reload();
  };

  const open = (target: ReviewQueueTarget): void => {
    if (target.kind === 'tab') setActiveTab(target.tab);
    else if (target.kind === 'focus') requestFocus(target.focusKind, target.id, target.tab);
    else setRemediationOpen(true);
  };

  if (!serverBacked) {
    return (
      <div className="space-y-3 animate-fadeIn">
        <h2 className="text-2xl font-black text-white tracking-tight">{T.title}</h2>
        <p className="flex items-start gap-2 rounded-xl border border-slate-700 bg-slate-900/60 p-3 text-xs text-slate-300">
          <CloudOff className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{T.browserOnly}</span>
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5 animate-fadeIn">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-[20rem]">
          <h2 id={headingId} className="text-2xl font-black text-white tracking-tight flex items-center gap-2.5">
            <Inbox className="w-6 h-6 text-cyan-400 shrink-0" aria-hidden="true" />
            <span>{T.title}</span>
          </h2>
          <p className="text-xs text-slate-400 mt-1">{T.intro(programName)}</p>
        </div>
        {display.phase === 'ready' && (
          <button
            type="button"
            onClick={() => recount('result')}
            aria-disabled={display.refreshing || undefined}
            className={`shrink-0 ${BUTTON_CLASS} aria-disabled:opacity-60 aria-disabled:cursor-not-allowed`}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${display.refreshing ? 'animate-spin motion-reduce:animate-none' : ''}`} aria-hidden="true" />
            {T.refresh}
          </button>
        )}
      </div>

      <p role="note" data-testid="review-queue-read-only" className="flex items-start gap-2 rounded-xl border border-dashed border-brand-800/50 bg-brand-950/20 p-3 text-xs text-brand-200">
        <Info className="w-4 h-4 text-brand-300 shrink-0 mt-0.5" aria-hidden="true" />
        <span>{T.readOnly}</span>
      </p>

      {activeProgram?.archived && (
        <p role="note" className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">{T.archived(programName)}</p>
      )}

      <p role="status" aria-live="polite" className="sr-only">{display.refreshing ? T.refreshing : ''}</p>

      {display.phase === 'unsupported' && (
        programsStatus === 'error'
          ? <ErrorNotice message={T.programUnavailable} />
          : <p role="status" className="text-xs text-slate-400">{T.programLoading}</p>
      )}
      {display.phase === 'loading' && <p role="status" aria-live="polite" className="text-xs text-slate-400">{T.loading}</p>}
      {display.phase === 'error' && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <ErrorNotice message={T.error} className="flex-1 min-w-[14rem]" />
          <button ref={retryRef} type="button" onClick={() => recount('result')} className={BUTTON_CLASS}>{T.retry}</button>
        </div>
      )}

      {display.phase === 'ready' && totals && (
        <section aria-labelledby={headingId} className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 space-y-3">
          <p ref={headlineRef} tabIndex={-1} className="text-sm font-bold text-white focus:outline-none">{reviewQueueHeadline(totals)}</p>
          <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950/60">
            <table aria-busy={display.refreshing || undefined} className="w-full text-left text-xs border-collapse">
              <caption className="sr-only">{T.tableCaption}</caption>
              <thead>
                <tr className={TABLE_HEAD_CLASS}>
                  <th scope="col" className="py-2.5 px-3">{T.colSource}</th>
                  <th scope="col" className="py-2.5 px-3">{T.colScope}</th>
                  <th scope="col" className="py-2.5 px-3">{T.colWaiting}</th>
                  <th scope="col" className="py-2.5 px-3">{T.colOldest}</th>
                  <th scope="col" className="py-2.5 px-3 text-right">{T.colOpen}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {rows.map((row) => {
                  const status = reviewQueueStatus(row, frameworkName);
                  const tone = TONE[status.tone];
                  const ToneIcon = tone.Icon;
                  const oldest = reviewQueueOldest(row);
                  const action = reviewQueueAction(row);
                  const hint = row.available ? REVIEW_QUEUE_HINTS[row.id] : row.reason === 'role' ? T.roleHint : null;
                  return (
                    <tr key={row.id} className="align-top hover:bg-slate-800/40 transition-colors">
                      <th scope="row" className="py-3 px-3 font-normal">
                        <span className="block text-xs font-bold text-white">{row.label}</span>
                        {hint && <span className="block text-slate-400 mt-0.5 max-w-md">{hint}</span>}
                      </th>
                      <td className="py-3 px-3 text-slate-300 whitespace-nowrap">{reviewQueueScopeText(row.scope)}</td>
                      <td className="py-3 px-3">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold border whitespace-nowrap ${tone.cls}`}>
                          <ToneIcon className="w-3 h-3" aria-hidden="true" />
                          <span>{status.text}</span>
                        </span>
                      </td>
                      <td className="py-3 px-3 text-slate-300 whitespace-nowrap">
                        {oldest.dateTime ? <time dateTime={oldest.dateTime}>{oldest.text}</time> : oldest.text}
                      </td>
                      <td className="py-3 px-3 text-right">
                        {action && row.target && (
                          <button
                            type="button"
                            onClick={() => open(row.target!)}
                            aria-label={action.ariaLabel}
                            aria-haspopup={row.target.kind === 'vm_remediation' ? 'dialog' : undefined}
                            className="px-3 py-1.5 rounded-xl text-xs font-semibold border bg-cyan-500/20 text-cyan-200 border-cyan-500/40 hover:bg-cyan-500/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 max-w-[14rem]"
                          >
                            {action.text}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {failed > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <ErrorNotice message={T.failed(failed)} className="flex-1 min-w-[14rem]" />
              <button ref={retryRef} type="button" onClick={() => recount('result')} aria-disabled={display.refreshing || undefined} className={`${BUTTON_CLASS} aria-disabled:opacity-60`}>{T.retry}</button>
            </div>
          )}
        </section>
      )}

      {remediationOpen && (
        <VmRemediationModal
          key={currentTenant.id}
          onClose={() => {
            setRemediationOpen(false);
            recount('error-only');
          }}
        />
      )}
    </div>
  );
};
