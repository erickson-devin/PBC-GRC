import React, { useId } from 'react';
import { AlertTriangle, Info } from 'lucide-react';
import { INHERITANCE_ORDER, INHERITANCE_TEXT, type InheritanceKind, type InheritanceView } from '../../data/dashboard/inheritanceView';

// Colour is never the only cue: each kind has its own pattern as well (solid, diagonal stripes, plain)
const INHERITANCE_STYLE: Record<InheritanceKind, React.CSSProperties> = {
  INHERITED: { backgroundColor: '#6366f1' },
  SHARED: { backgroundImage: 'repeating-linear-gradient(45deg,#818cf8 0 4px,#312e81 4px 8px)' },
  OWN: { backgroundColor: '#475569' },
};

/** Objectives per domain by who implements them (#252): counts, stacked bars with their text, and the same numbers as a table. A label count only. */
/** `onOpenRow` (optional): a domain row with Shared or Inherited objectives becomes a button that opens that domain in the matrix. */
export const InheritanceBreakdownSection: React.FC<{ view: InheritanceView | null; onOpenRow?: (code: string) => void }> = ({ view, onOpenRow }) => {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="space-y-3 pt-4 border-t border-slate-800">
      <div>
        <h4 id={headingId} className="text-sm font-bold text-white tracking-tight">{INHERITANCE_TEXT.title}</h4>
        {view && <p className="text-xs text-slate-400">{view.summary}</p>}
      </div>
      {view === null ? (
        <p role="status" className="text-xs text-slate-400">{INHERITANCE_TEXT.loading}</p>
      ) : view.state === 'none' ? (
        <p className="text-xs text-slate-400">{INHERITANCE_TEXT.noApplicable}</p>
      ) : (
        <>
          <dl className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {INHERITANCE_ORDER.map((k) => (
              <div key={k} className="p-3 rounded-xl bg-slate-850/80 border border-slate-800">
                <dt className="flex items-center gap-1.5 text-xs text-slate-400">
                  <span aria-hidden="true" className="inline-block w-4 h-3 rounded-sm" style={INHERITANCE_STYLE[k]} />
                  {INHERITANCE_TEXT.legend[k]}
                </dt>
                <dd className="mt-1 text-lg font-bold font-mono text-white">{view.counts[k]}</dd>
              </div>
            ))}
          </dl>
          {view.notApplicableText && <p className="text-xs text-slate-400">{view.notApplicableText}</p>}
          {view.state === 'empty' ? (
            <p className="text-xs text-slate-300">{view.emptyText}</p>
          ) : (
            <>
              <ul aria-label={INHERITANCE_TEXT.listLabel} className="space-y-1.5">
                {view.rows.map((r) =>
                  r.applicable === 0 ? (
                    <li key={r.code} className="grid grid-cols-[minmax(0,12rem)_1fr] items-center gap-3 px-2 py-1.5 text-xs text-slate-500">
                      <span className="truncate"><span className="font-mono mr-1.5">{r.code}</span>{r.name}</span>
                      <span>{INHERITANCE_TEXT.noObjectivesRow}</span>
                    </li>
                  ) : onOpenRow && r.inherited + r.shared > 0 ? (
                    <li key={r.code}>
                      <button
                        type="button"
                        onClick={() => onOpenRow(r.code)}
                        aria-label={`${r.srText}. Show the controls with shared or inherited objectives in the matrix`}
                        className="w-full grid grid-cols-[minmax(0,12rem)_1fr_auto] items-center gap-3 px-2 py-1.5 rounded-lg text-left hover:bg-slate-800/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
                      >
                        <span aria-hidden="true" className="truncate text-xs text-slate-200"><span className="font-mono text-slate-400 mr-1.5">{r.code}</span>{r.name}</span>
                        <span aria-hidden="true" className="flex h-3.5 w-full gap-px overflow-hidden rounded bg-slate-800 forced-colors:border">
                          {r.segments.filter((s) => s.count > 0).map((s) => (
                            <span key={s.kind} className="h-full" style={{ ...INHERITANCE_STYLE[s.kind], width: `${s.pct}%` }} />
                          ))}
                        </span>
                        <span aria-hidden="true" className="text-xs font-mono text-slate-300 whitespace-nowrap">{r.short}</span>
                      </button>
                    </li>
                  ) : (
                    <li key={r.code} className="grid grid-cols-[minmax(0,12rem)_1fr_auto] items-center gap-3 px-2 py-1.5">
                      <span aria-hidden="true" className="truncate text-xs text-slate-200"><span className="font-mono text-slate-400 mr-1.5">{r.code}</span>{r.name}</span>
                      <span aria-hidden="true" className="flex h-3.5 w-full gap-px overflow-hidden rounded bg-slate-800 forced-colors:border">
                        {r.segments.filter((s) => s.count > 0).map((s) => (
                          <span key={s.kind} className="h-full" style={{ ...INHERITANCE_STYLE[s.kind], width: `${s.pct}%` }} />
                        ))}
                      </span>
                      <span aria-hidden="true" className="text-xs font-mono text-slate-300 whitespace-nowrap">{r.short}</span>
                      <span className="sr-only">{r.srText}</span>
                    </li>
                  )
                )}
              </ul>
              <details className="text-xs text-slate-300">
                <summary className="cursor-pointer select-none font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 rounded">{INHERITANCE_TEXT.showTable}</summary>
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <caption className="sr-only">{INHERITANCE_TEXT.tableCaption}</caption>
                    <thead className="border-b border-slate-800 text-slate-400">
                      <tr>
                        <th scope="col" className="py-1.5 pr-3">Domain</th>
                        {INHERITANCE_ORDER.map((k) => <th key={k} scope="col" className="py-1.5 pr-3">{INHERITANCE_TEXT.legend[k]}</th>)}
                        <th scope="col" className="py-1.5 pr-3">Not applicable</th>
                        <th scope="col" className="py-1.5">Applicable</th>
                      </tr>
                    </thead>
                    <tbody>
                      {view.rows.map((r) => (
                        <tr key={r.code} className="border-b border-slate-800/60">
                          <th scope="row" className="py-1.5 pr-3 font-medium text-slate-200">{r.code} {r.name}</th>
                          <td className="py-1.5 pr-3 font-mono">{r.inherited}</td>
                          <td className="py-1.5 pr-3 font-mono">{r.shared}</td>
                          <td className="py-1.5 pr-3 font-mono">{r.own}</td>
                          <td className="py-1.5 pr-3 font-mono">{r.notApplicable}</td>
                          <td className="py-1.5 font-mono">{r.applicable}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            </>
          )}
          {view.withoutProviderText && (
            <p className="flex items-start gap-2 text-xs text-amber-300">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
              {view.withoutProviderText}
            </p>
          )}
        </>
      )}
      <p role="note" className="flex items-start gap-2 text-[11px] text-slate-400">
        <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
        {INHERITANCE_TEXT.labelOnly} {INHERITANCE_TEXT.copyNote}
      </p>
    </section>
  );
};

export default InheritanceBreakdownSection;
