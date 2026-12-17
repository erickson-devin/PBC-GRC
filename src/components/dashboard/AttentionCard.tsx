import React, { useEffect, useId, useRef, useState } from 'react';
import {
  Activity, AlertCircle, AlertTriangle, CalendarClock, CheckCircle2, ChevronRight, CircleDashed, CloudOff, Inbox, Info, LibraryBig, Paperclip, Radar, RefreshCw, UserCheck,
  type LucideIcon,
} from 'lucide-react';
import { ErrorNotice } from '../common/ErrorNotice';
import type { AttentionCardView, AttentionRow, AttentionRowId, AttentionTarget, AttentionTone } from '../../data/dashboard/attentionView';
import { ATTENTION_CARD_TEXT as T, attentionFailedText, attentionRowName, attentionScopeText } from '../../data/dashboard/attentionUiView';

/**
 * The dashboard's "Attention and health" card (#366): one row per check, each a button that opens the screen where it is handled. The status is always
 * written out (the icon and colour only repeat it). Nothing is changed from here. Counts only, React state only: nothing is stored or logged.
 */
interface AttentionCardProps {
  view: AttentionCardView;
  /** The organization's programs could not be loaded (read only while no program is open). */
  programUnavailable: boolean;
  onOpen: (target: AttentionTarget) => void;
  /** Repeats the loads that failed. Never rejects. */
  onRetry: () => Promise<void>;
}

const ROW_ICON: Record<AttentionRowId, LucideIcon> = {
  poam_overdue: CalendarClock,
  documents: LibraryBig,
  review_queue: Inbox,
  scanners: Radar,
  snapshot: Paperclip,
  responsibilities: UserCheck,
};
const TONE: Record<AttentionTone, { cls: string; Icon: LucideIcon }> = {
  clear: { cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30', Icon: CheckCircle2 },
  attention: { cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30', Icon: AlertTriangle },
  info: { cls: 'bg-slate-800 text-slate-300 border-slate-700', Icon: Info },
  loading: { cls: 'bg-slate-800 text-slate-400 border-slate-700', Icon: CircleDashed },
  unavailable: { cls: 'bg-rose-500/15 text-rose-300 border-rose-500/30', Icon: AlertCircle },
  browser_only: { cls: 'bg-slate-800 text-slate-300 border-slate-700', Icon: CloudOff },
};

export const AttentionCard: React.FC<AttentionCardProps> = ({ view, programUnavailable, onOpen, onRetry }) => {
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const retryRef = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  const [retrying, setRetrying] = useState(false);
  const interactive = view.phase !== 'browser_only';
  const failedText = attentionFailedText(view);

  // After Try again: Try again again if something still failed, else the heading (the button is gone)
  useEffect(() => {
    if (!refocus.current || retrying || view.phase === 'loading') return;
    refocus.current = false;
    requestAnimationFrame(() => (view.failed ? retryRef.current : headingRef.current)?.focus());
  }, [retrying, view.phase, view.failed]);

  const retry = async (): Promise<void> => {
    if (retrying) return;
    refocus.current = true;
    setRetrying(true);
    try {
      await onRetry();
    } finally {
      setRetrying(false);
    }
  };

  const rowBody = (row: AttentionRow) => {
    const RowIcon = ROW_ICON[row.id];
    const tone = TONE[row.tone];
    const ToneIcon = tone.Icon;
    return (
      <>
        <span className="w-8 h-8 rounded-lg bg-slate-800 border border-slate-700 text-slate-300 flex items-center justify-center shrink-0">
          <RowIcon className="w-4 h-4" aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-xs font-bold text-white break-words">{row.label}</span>
          <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className={`inline-flex items-start gap-1 px-2 py-0.5 rounded-lg text-xs font-semibold border max-w-full break-words ${tone.cls}`}>
              <ToneIcon className="w-3.5 h-3.5 shrink-0 mt-px" aria-hidden="true" />
              {row.dateTime ? <time dateTime={row.dateTime}>{row.status}</time> : <span>{row.status}</span>}
            </span>
            <span className="text-[11px] text-slate-400">{attentionScopeText(row.scope)}</span>
          </span>
        </span>
      </>
    );
  };

  return (
    <section aria-labelledby={headingId} className="stitch-card p-6 shadow-xl border-slate-800 flex flex-col gap-3 min-w-0">
      <div className="flex items-center gap-2.5">
        <div className="w-9 h-9 rounded-xl bg-cyan-500/15 border border-cyan-500/30 text-cyan-400 flex items-center justify-center shrink-0">
          <Activity className="w-4 h-4" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <h3 id={headingId} ref={headingRef} tabIndex={-1} className="text-sm font-bold text-white tracking-tight focus:outline-none">{T.title}</h3>
          <p className="text-xs text-slate-400">{T.intro}</p>
        </div>
      </div>

      <p role="status" aria-live="polite" className="sr-only">{view.phase === 'loading' ? T.loading : retrying ? T.retrying : ''}</p>

      {view.phase === 'no_program' ? (
        programUnavailable ? <ErrorNotice message={T.programUnavailable} /> : <p role="status" className="text-xs text-slate-400">{T.programLoading}</p>
      ) : (
        <ul aria-busy={view.phase === 'loading' || retrying || undefined} className="space-y-2">
          {view.rows.map((row) => (
            <li key={row.id}>
              {interactive ? (
                <button
                  type="button"
                  onClick={() => onOpen(row.target)}
                  aria-label={attentionRowName(row, true)}
                  aria-haspopup={row.target.kind === 'dialog' ? 'dialog' : undefined}
                  className="w-full text-left p-3 rounded-xl bg-slate-850/90 hover:bg-slate-800 border border-slate-800 hover:border-cyan-500/40 transition-colors motion-reduce:transition-none group flex items-center gap-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
                >
                  {rowBody(row)}
                  <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-cyan-400 shrink-0" aria-hidden="true" />
                </button>
              ) : (
                <div className="p-3 rounded-xl bg-slate-850/90 border border-slate-800 flex items-center gap-3">{rowBody(row)}</div>
              )}
            </li>
          ))}
        </ul>
      )}

      {view.phase === 'browser_only' && (
        <p role="note" className="flex items-start gap-2 rounded-xl border border-slate-700 bg-slate-900/60 p-3 text-xs text-slate-300">
          <CloudOff className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{T.browserOnly}</span>
        </p>
      )}

      {failedText && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <ErrorNotice message={failedText} className="flex-1 min-w-[14rem]" />
          <button
            ref={retryRef}
            type="button"
            onClick={() => void retry()}
            aria-disabled={retrying || undefined}
            className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold flex items-center gap-1.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 aria-disabled:opacity-60 aria-disabled:cursor-not-allowed"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${retrying ? 'animate-spin motion-reduce:animate-none' : ''}`} aria-hidden="true" />
            {T.retry}
          </button>
        </div>
      )}
    </section>
  );
};
