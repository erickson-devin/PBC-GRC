import React, { useId, useRef } from 'react';
import { AlertTriangle, Bookmark, CheckCircle2, Loader2, Save, SlidersHorizontal } from 'lucide-react';
import { SMALL_BUTTON } from './PoamGroupPanel';
import { ErrorNotice } from '../common/ErrorNotice';
import { SSP_REPORT_ALWAYS_INCLUDED, sspReportLeftOutLabels, sspReportPreset, sspReportPresetOf, type SspReportOptions, type SspReportPresetId } from '../../data/reports/sspReportOptions';
import { SSP_REPORT_OPTIONS_COPY as C, sspReportDefaultView, sspReportEditionText, sspReportOptionRows, withSspReportOption, type SspReportProgramDefault } from '../../data/reports/sspReportOptionsView';

/**
 * #363: the report options of the System Security Plan. A toggle changes this export only (React state in the export window). A server-backed
 * program can keep a default, saved only with its own button; the window starts from it. Nothing is logged. The notice next to the export buttons
 * says a tailored edition is selected. Props only.
 */
const CHOICE = 'mt-0.5 h-4 w-4 shrink-0 accent-brand-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900 disabled:cursor-not-allowed';
const PRESETS: readonly SspReportPresetId[] = ['full', 'managementSummary'];

interface SspReportOptionsFieldsetProps {
  options: SspReportOptions;
  onChange: (next: SspReportOptions) => void;
  /** The organization is kept in this browser: nothing can be saved, the intro says so. */
  browserOnly: boolean;
  /** The open program's default (server-backed organization with a program open), or null: no default block. */
  programDefault: SspReportProgramDefault | null;
  onSaveDefault: () => void;
  onUseSavedDefault: () => void;
}

export const SspReportOptionsFieldset: React.FC<SspReportOptionsFieldsetProps> = ({ options, onChange, browserOnly, programDefault, onSaveDefault, onUseSavedDefault }) => {
  const uid = useId();
  const preset = sspReportPresetOf(options);
  const rows = sspReportOptionRows(options);
  const leftOut = sspReportLeftOutLabels(options);
  const customId = `${uid}-custom`;
  const dv = programDefault ? sspReportDefaultView(options, programDefault) : null;
  const defaultHeadingId = `${uid}-default-h`;
  const defaultStateId = `${uid}-default-state`;
  const saveRef = useRef<HTMLButtonElement>(null);
  const stateRef = useRef<HTMLParagraphElement>(null);
  // The way back hides itself: focus goes to the save button, or to the state line for a role that cannot save
  const applySaved = () => {
    onUseSavedDefault();
    requestAnimationFrame(() => (saveRef.current ?? stateRef.current)?.focus());
  };
  return (
    <div data-testid="ssp-report-options" className="p-5 sm:p-6 rounded-2xl bg-slate-900 border border-slate-800 shadow-md">
      <fieldset aria-describedby={`${uid}-intro`} className="min-w-0 space-y-4">
        <legend className="text-base font-bold text-white flex items-center gap-2">
          <SlidersHorizontal className="w-4 h-4 text-brand-400 shrink-0" aria-hidden="true" />
          {C.legend}
        </legend>
        <p id={`${uid}-intro`} className="text-xs text-slate-400 leading-relaxed">{`${C.intro} ${browserOnly ? C.introBrowserOnly : C.introProgram}`}</p>
        {programDefault && dv && (
          <div role="group" aria-labelledby={defaultHeadingId} data-testid="ssp-report-default" className="rounded-xl border border-slate-800 bg-slate-950 p-3 space-y-2">
            <p id={defaultHeadingId} className="text-xs font-semibold text-slate-300">{C.defaultHeading}</p>
            <p id={defaultStateId} ref={stateRef} tabIndex={-1} className="flex items-start gap-2 text-xs text-slate-300 break-words rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
              {dv.changed
                ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
                : <Bookmark className="mt-0.5 h-4 w-4 shrink-0 text-brand-400" aria-hidden="true" />}
              <span className="min-w-0">{dv.line}</span>
            </p>
            {(programDefault.lockedReason === null || dv.showUseSaved) && (
              <div className="flex flex-wrap items-center gap-2">
                {programDefault.lockedReason === null && (
                  <button type="button" ref={saveRef}
                    onClick={() => { if (dv.canClickSave) onSaveDefault(); }}
                    aria-disabled={!dv.canClickSave || undefined}
                    aria-busy={programDefault.saving || undefined}
                    aria-describedby={defaultStateId}
                    className={`${SMALL_BUTTON} inline-flex items-center gap-1.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 aria-disabled:opacity-60 aria-disabled:cursor-not-allowed`}>
                    {programDefault.saving
                      ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                      : <Save className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                    <span>{dv.saveText}</span>
                  </button>
                )}
                {dv.showUseSaved && (
                  <button type="button" onClick={applySaved} className={`${SMALL_BUTTON} focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500`}>{C.useSaved}</button>
                )}
              </div>
            )}
            {programDefault.lockedReason !== null && <p className="text-[11px] text-slate-400 break-words">{programDefault.lockedReason}</p>}
            <ErrorNotice message={programDefault.error} />
            <p role="status" aria-live="polite" className={programDefault.savedJustNow ? 'flex items-start gap-2 text-xs text-emerald-300 break-words' : 'sr-only'}>
              {programDefault.savedJustNow && <><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" /><span>{dv.success}</span></>}
            </p>
          </div>
        )}

        <fieldset aria-describedby={preset === 'custom' ? customId : undefined} className="min-w-0 space-y-2">
          <legend className="block text-xs font-semibold text-slate-300 mb-1.5">{C.presetLegend}</legend>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {PRESETS.map((id) => {
              const inputId = `${uid}-preset-${id}`;
              const on = preset === id;
              return (
                <div key={id} className={`flex items-start gap-2.5 rounded-xl border px-3 py-2 ${on ? 'border-brand-500 bg-brand-500/10' : 'border-slate-800 bg-slate-950 hover:bg-slate-800/40'}`}>
                  <input type="radio" id={inputId} name={`${uid}-preset`} value={id} checked={on} onChange={() => onChange(sspReportPreset(id))} aria-describedby={`${inputId}-hint`} className={CHOICE} />
                  <label htmlFor={inputId} className="flex-1 min-w-0 cursor-pointer text-slate-200">
                    <span className="block text-xs font-semibold">{C.presets[id]}</span>
                    <span id={`${inputId}-hint`} className="block text-[11px] text-slate-400">{C.presetHints[id]}</span>
                  </label>
                </div>
              );
            })}
          </div>
          {preset === 'custom' && (
            <p id={customId} className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <span className="badge px-2 py-0.5 rounded-full text-xs font-bold uppercase tracking-wider bg-amber-500/15 text-amber-300 border border-amber-500/30">{C.custom}</span>
              <span>{C.customHint}</span>
            </p>
          )}
        </fieldset>

        <fieldset className="min-w-0 space-y-1">
          <legend className="block text-xs font-semibold text-slate-300 mb-1.5">{C.includeLegend}</legend>
          {rows.map((r) => {
            const id = `${uid}-opt-${r.key}`;
            return (
              <div key={r.key} className={`flex items-start gap-2.5 rounded-xl px-2 py-2 ${r.indent ? 'ml-6' : ''} ${r.disabled ? '' : 'hover:bg-slate-800/40'}`}>
                <input type="checkbox" id={id} checked={r.checked} disabled={r.disabled}
                  onChange={(e) => onChange(withSspReportOption(options, r.key, e.target.checked))}
                  aria-describedby={r.note ? `${id}-hint ${id}-note` : `${id}-hint`} className={CHOICE} />
                <label htmlFor={id} className={`flex-1 min-w-0 ${r.disabled ? 'cursor-not-allowed text-slate-400' : 'cursor-pointer text-slate-200'}`}>
                  <span className="block text-xs font-semibold break-words">{r.label}</span>
                  <span id={`${id}-hint`} className="block text-[11px] text-slate-400 break-words">{r.hint}</span>
                  {r.note && <span id={`${id}-note`} className="block text-[11px] text-amber-300 break-words">{r.note}</span>}
                </label>
              </div>
            );
          })}
        </fieldset>

        <div className="rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs text-slate-400 space-y-1.5 leading-relaxed">
          <p><span className="font-semibold text-slate-300">{C.alwaysIncluded}</span> {SSP_REPORT_ALWAYS_INCLUDED.join('; ')}.</p>
          {leftOut.length === 0
            ? <p>{C.nothingLeftOut}</p>
            : <p><span className="font-semibold text-amber-300">{C.leftOutHeading}</span> {leftOut.join('; ')}. {C.placeholderNote}</p>}
        </div>
      </fieldset>
    </div>
  );
};

interface SspReportEditionNoticeProps {
  options: SspReportOptions;
  /** Save as version is on screen (it is then disabled for a tailored edition). */
  saveBlocked: boolean;
  /** The options on screen are the program's saved tailored default (why the window opened tailored). */
  fromSavedDefault?: boolean;
  onReset: () => void;
  className?: string;
}

/** The only live region for the options: one short sentence per change, never the list. The visible box shows only for a tailored edition. */
export const SspReportEditionNotice: React.FC<SspReportEditionNoticeProps> = ({ options, saveBlocked, fromSavedDefault = false, onReset, className = '' }) => {
  const t = sspReportEditionText(options);
  return (
    <>
      <p role="status" aria-live="polite" className="sr-only">{t.status}</p>
      {t.notice !== null && (
        <div data-testid="ssp-tailored-notice" className={`flex flex-wrap items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200 ${className}`}>
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
          <p className="flex-1 min-w-[12rem] break-words"><span className="font-semibold">{t.status}</span> {t.notice}{fromSavedDefault ? ` ${C.noticeSavedDefault}` : ''}{saveBlocked ? ` ${C.saveBlocked}` : ''}</p>
          <button type="button" onClick={onReset} className={`${SMALL_BUTTON} shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500`}>{C.reset}</button>
        </div>
      )}
    </>
  );
};
