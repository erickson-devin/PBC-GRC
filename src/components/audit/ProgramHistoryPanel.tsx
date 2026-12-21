import React, { useEffect, useId, useRef, useState } from 'react';
import { Building2, History, Info, Link2Off, RotateCw, Server } from 'lucide-react';
import { ErrorNotice } from '../common/ErrorNotice';
import {
  PROGRAM_HISTORY_COPY,
  programHistoryAreaFromValue,
  programHistoryAreaOptions,
  programHistoryCaption,
  programHistoryEmptyText,
  programHistoryIntro,
  programHistoryLoadedOlderText,
  programHistoryShownText,
  type ProgramHistoryRowView,
  type ProgramHistoryStatus,
} from '../../data/history/programHistoryView';
import type { ProgramHistoryArea } from '../../types/programHistory';

interface ProgramHistoryPanelProps {
  programName: string | null;
  archived: boolean;
  status: ProgramHistoryStatus;
  errorText: string | null;
  rows: readonly ProgramHistoryRowView[];
  area: ProgramHistoryArea | null;
  onAreaChange: (area: ProgramHistoryArea | null) => void;
  hasOlder: boolean;
  loadingOlder: boolean;
  olderError: string | null;
  onLoadOlder: () => Promise<{ added: number; hasOlder: boolean } | null>;
  onReload: () => void;
  /** 'h1' in the switched view (default); 'h2' when the panel sits under another heading. */
  headingLevel?: 'h1' | 'h2';
}

/** The program's server-side change history as a read-only table (#373). Presentational: the rows arrive already as text. */
export const ProgramHistoryPanel: React.FC<ProgramHistoryPanelProps> = ({
  programName, archived, status, errorText, rows, area, onAreaChange, hasOlder, loadingOlder, olderError, onLoadOlder, onReload, headingLevel,
}) => {
  const headingId = useId();
  const [announcement, setAnnouncement] = useState('');
  const [focusRow, setFocusRow] = useState<number | null>(null);
  const tbodyRef = useRef<HTMLTableSectionElement>(null);
  const announceNextLoad = useRef(false);

  const changeArea = (value: string) => {
    announceNextLoad.current = true;
    onAreaChange(programHistoryAreaFromValue(value));
  };
  useEffect(() => {
    if (status !== 'ready' || !announceNextLoad.current) return;
    announceNextLoad.current = false;
    setAnnouncement(programHistoryShownText(rows.length, hasOlder, area));
  }, [status, rows.length, hasOlder, area]);

  const handleLoadOlder = async () => {
    if (loadingOlder) return;
    const firstNew = rows.length;
    const result = await onLoadOlder();
    if (!result) return;
    setAnnouncement(programHistoryLoadedOlderText(result.added, result.hasOlder));
    if (result.added > 0) setFocusRow(firstNew);
  };
  useEffect(() => {
    if (focusRow === null) return;
    (tbodyRef.current?.rows.item(focusRow) as HTMLTableRowElement | null)?.focus();
    setFocusRow(null);
  }, [focusRow, rows.length]);

  const Heading = headingLevel ?? 'h1';
  const showFilter = status === 'loading' || status === 'ready' || status === 'error';
  const caption = programHistoryCaption(programName, area);

  return (
    <section aria-labelledby={headingId} className="space-y-4">
      <p role="status" aria-live="polite" className="sr-only">{announcement}</p>
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 p-5 rounded-2xl bg-gradient-to-r from-slate-900 via-slate-900 to-slate-950 border border-slate-800 shadow-xl">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-800 text-slate-300 border border-slate-700"><Server className="w-3 h-3" aria-hidden="true" />{PROGRAM_HISTORY_COPY.serverPill}</span>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-500/10 text-amber-200 border border-amber-500/30"><Link2Off className="w-3 h-3" aria-hidden="true" />{PROGRAM_HISTORY_COPY.notChainedPill}</span>
            {archived && <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-800 text-slate-400 border border-slate-700">{PROGRAM_HISTORY_COPY.archivedPill}</span>}
          </div>
          <Heading id={headingId} className="text-xl sm:text-2xl font-black text-white tracking-tight flex items-center gap-2"><History className="w-5 h-5 text-cyan-300" aria-hidden="true" /><span>{PROGRAM_HISTORY_COPY.heading}</span></Heading>
          <p className="text-xs text-slate-300 max-w-2xl">{programHistoryIntro(programName)}</p>
          <p className="text-xs text-slate-400 max-w-2xl">{PROGRAM_HISTORY_COPY.notLedger}</p>
          {archived && <p role="note" className="text-xs text-slate-400">{PROGRAM_HISTORY_COPY.archivedNote}</p>}
        </div>
        {showFilter && (
          <button
            type="button"
            onClick={() => { if (status !== 'loading') onReload(); }}
            aria-disabled={status === 'loading' || undefined}
            className="btn-base btn-secondary px-3 py-2 text-xs shrink-0 min-h-[44px] aria-disabled:opacity-60 aria-disabled:cursor-not-allowed"
          >
            <RotateCw className="w-3.5 h-3.5" aria-hidden="true" /><span>{PROGRAM_HISTORY_COPY.refresh}</span>
          </button>
        )}
      </div>

      {(status === 'unsupported' || status === 'no_program') && (
        <p role="note" className="flex items-start gap-2 p-3.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-300">
          <Info className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" aria-hidden="true" />
          {status === 'unsupported' ? PROGRAM_HISTORY_COPY.browserOnly : PROGRAM_HISTORY_COPY.noProgram}
        </p>
      )}

      {showFilter && (
        <div className="p-4 rounded-2xl bg-slate-900/60 border border-slate-800 flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="sm:w-72 shrink-0">
            <label htmlFor={`${headingId}-area`} className="block text-xs font-semibold text-slate-300 mb-1">{PROGRAM_HISTORY_COPY.areaLabel}</label>
            <select
              id={`${headingId}-area`}
              value={area ?? ''}
              onChange={(e) => changeArea(e.target.value)}
              aria-describedby={`${headingId}-area-help`}
              className="w-full min-h-[44px] px-3 py-2 text-xs bg-slate-950 border border-slate-800 rounded-xl text-white focus:outline-none focus:border-cyan-400 focus:ring-1 focus:ring-cyan-400"
            >
              {programHistoryAreaOptions().map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
          <p id={`${headingId}-area-help`} className="text-xs text-slate-400 sm:pb-3">{PROGRAM_HISTORY_COPY.orgWideHelp}</p>
        </div>
      )}

      {status === 'loading' && <p role="status" className="text-xs text-slate-400">{PROGRAM_HISTORY_COPY.loading}</p>}
      {status === 'error' && (
        <div className="space-y-2">
          <ErrorNotice message={errorText ?? PROGRAM_HISTORY_COPY.errorFailed} />
          <button type="button" onClick={onReload} className="btn-base btn-secondary px-4 py-2 text-xs min-h-[44px]">{PROGRAM_HISTORY_COPY.retry}</button>
        </div>
      )}

      {status === 'ready' && rows.length === 0 && (
        <div className="p-6 rounded-2xl border border-dashed border-slate-800 text-center space-y-1">
          <p className="text-sm text-slate-300">{programHistoryEmptyText(area)}</p>
          {area === null && <p className="text-xs text-slate-400">{PROGRAM_HISTORY_COPY.emptyHelp}</p>}
        </div>
      )}

      {status === 'ready' && rows.length > 0 && (
        <div className="overflow-x-auto rounded-2xl border border-slate-800/80 bg-slate-950/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400" tabIndex={0} role="region" aria-label={caption}>
          <table className="w-full min-w-[760px] text-left text-xs">
            <caption className="sr-only">{caption}</caption>
            <thead className="bg-slate-950/80 text-slate-400 uppercase font-semibold text-xs tracking-wider border-b border-slate-800">
              <tr>{PROGRAM_HISTORY_COPY.cols.map((c) => <th key={c} scope="col" className="py-3 px-4">{c}</th>)}</tr>
            </thead>
            <tbody ref={tbodyRef} className="divide-y divide-slate-800/80 font-sans">
              {rows.map((r) => (
                <tr key={r.key} tabIndex={-1} className="even:bg-slate-950/40 odd:bg-slate-900/20 align-top focus:outline-none focus:ring-2 focus:ring-inset focus:ring-cyan-500">
                  <th scope="row" className="py-3 px-4 text-left font-normal text-slate-300 whitespace-nowrap"><time dateTime={r.whenIso}>{r.when}</time></th>
                  <td className="py-3 px-4 font-mono text-slate-300 break-all">{r.who}</td>
                  <td className="py-3 px-4">
                    <span className="block font-semibold text-slate-200">{r.areaLabel}</span>
                    {r.scopeNote && <span className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold bg-indigo-500/10 text-indigo-200 border border-indigo-500/30"><Building2 className="w-3 h-3" aria-hidden="true" />{r.scopeNote}</span>}
                  </td>
                  <td className={`py-3 px-4 ${r.unknownKind ? 'text-slate-400' : 'text-slate-200'}`}>{r.what}</td>
                  <td className={`py-3 px-4 text-slate-300 break-words${r.subjectMono ? ' font-mono' : ''}`}>{r.subject}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <ErrorNotice message={olderError} />
      {status === 'ready' && rows.length > 0 && (hasOlder ? (
        <div className="flex justify-center">
          <button
            type="button"
            onClick={() => { void handleLoadOlder(); }}
            aria-disabled={loadingOlder || undefined}
            aria-busy={loadingOlder || undefined}
            className="btn-base btn-secondary px-4 py-2 text-xs min-h-[44px] aria-disabled:opacity-60 aria-disabled:cursor-not-allowed"
          >
            {loadingOlder ? PROGRAM_HISTORY_COPY.loadingOlder : PROGRAM_HISTORY_COPY.loadOlder}
          </button>
        </div>
      ) : <p className="text-center text-xs text-slate-400">{PROGRAM_HISTORY_COPY.oldest}</p>)}
    </section>
  );
};
