import React, { useId, useRef, useState } from 'react';
import { AlertTriangle, Archive, Loader2, RotateCw } from 'lucide-react';
import { useLeftoverOrganizations } from '../../hooks/useLeftoverOrganizations';
import type { ComplianceFramework } from '../../types/framework';
import { PROGRAM_FRAMEWORKS, frameworkLabel } from '../../data/tenantFrameworkPolicy';
import {
  ACTION_TEXT, LEFTOVER_TEXT, actionLabel, contentsText, failureText, isParked, removalConfirmed, rowMetaText, successText, takeOverAccountText,
  type AttachResult, type LeftoverAction, type LeftoverOrganization, type ParkedOrganization,
} from '../../data/leftoverOrganizationsView';
import { DialogOverlay, DialogTitle } from '../common/DialogOverlay';
import { ErrorNotice } from '../common/ErrorNotice';

type Row = ParkedOrganization | LeftoverOrganization;
type Details = { name: string; framework: ComplianceFramework };

const FIELD = 'w-full px-3 py-2 text-xs bg-slate-900 border border-slate-700 rounded-xl text-white focus:outline-none focus:border-brand-500';

interface ConfirmDialogProps {
  action: LeftoverAction;
  row: Row;
  /** `details` is null except for a re-attach. */
  run: (details: Details | null) => Promise<AttachResult | boolean>;
  onClose: () => void;
  onDone: () => void;
}

/** One confirmation, mounted per opening, so its fields and error start empty. A failure keeps it open with the reason. */
const ConfirmDialog: React.FC<ConfirmDialogProps> = ({ action, row, run, onClose, onDone }) => {
  const descId = useId();
  const nameId = useId();
  const frameworkId = useId();
  const frameworkHelpId = useId();
  const typedId = useId();
  const suggested = isParked(row) ? null : row.suggestedFramework;
  const [name, setName] = useState('');
  const [framework, setFramework] = useState<ComplianceFramework | ''>(suggested ?? '');
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);
  const text = ACTION_TEXT[action];
  const ready = action === 'takeOver' || (action === 'reattach' ? name.trim() !== '' && framework !== '' : removalConfirmed(typed, row.tag));

  const cancel = () => {
    if (!busyRef.current) onClose();
  };

  const submit = async () => {
    if (busyRef.current || !ready) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    let result: AttachResult | boolean | 'error';
    try {
      result = await run(action === 'reattach' && framework !== '' ? { name: name.trim(), framework } : null);
    } catch {
      result = 'error';
    }
    busyRef.current = false;
    if (result === true || result === 'attached') {
      onDone();
      return;
    }
    setBusy(false);
    setError(failureText(action, result));
  };

  return (
    <DialogOverlay role={action === 'reattach' ? 'dialog' : 'alertdialog'} onClose={cancel} aria-describedby={descId} className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md animate-fadeIn">
      <div className={`w-full max-w-md p-1.5 rounded-[2rem] bg-gradient-to-b ${action === 'remove' ? 'from-rose-500/20' : 'from-brand-500/20'} via-slate-800/40 to-slate-950 ring-1 ring-white/10 shadow-2xl max-h-[94vh] flex flex-col`}>
        <form noValidate aria-busy={busy} onSubmit={(e) => { e.preventDefault(); void submit(); }} className="max-h-[calc(94vh-0.75rem)] overflow-y-auto p-6 rounded-[calc(2rem-0.375rem)] bg-slate-950/95 border border-slate-800 space-y-4 text-xs">
          <DialogTitle as="h3" className="text-base font-bold text-white">{text.title}</DialogTitle>
          <div id={descId} className="space-y-3 text-slate-300 leading-relaxed">
            {action === 'takeOver' && isParked(row) && (
              <>
                <p>Organization <strong className="font-mono text-white">{row.tag}</strong> will be added to your list and you become its Owner. It stays in this browser only.</p>
                <p className="text-amber-200">{LEFTOVER_TEXT.takeOverWarning}</p>
                <p>{takeOverAccountText(row.parkedFor)}</p>
              </>
            )}
            {action === 'reattach' && (
              <>
                <p>The data with reference <strong className="font-mono text-white">{row.tag}</strong> ({contentsText(row)}) will become an organization in your list. It stays in this browser only.</p>
                <p className="text-amber-200">{LEFTOVER_TEXT.reattachWarning}</p>
                <p>{LEFTOVER_TEXT.reattachNotes}</p>
              </>
            )}
            {action === 'remove' && (
              <>
                <p>This deletes everything this browser holds for organization <strong className="font-mono text-white">{row.tag}</strong>, including {contentsText(row)}.</p>
                <p className="font-semibold text-rose-300">{LEFTOVER_TEXT.removeWarning}</p>
                <p>{isParked(row) ? takeOverAccountText(row.parkedFor) : LEFTOVER_TEXT.removeServer}</p>
              </>
            )}
            {action !== 'reattach' && <p className="font-semibold text-rose-300">{LEFTOVER_TEXT.cannotUndo}</p>}
          </div>
          {action === 'reattach' && (
            <fieldset disabled={busy} className="space-y-3">
              <legend className="sr-only">Details of the organization</legend>
              <div>
                <label htmlFor={nameId} className="block font-semibold text-slate-300 mb-1">{LEFTOVER_TEXT.nameLabel}</label>
                <input id={nameId} type="text" required autoFocus autoComplete="off" value={name} onChange={(e) => { setName(e.target.value); setError(null); }} className={FIELD} />
              </div>
              <div>
                <label htmlFor={frameworkId} className="block font-semibold text-slate-300 mb-1">{LEFTOVER_TEXT.frameworkLabel}</label>
                <select id={frameworkId} required value={framework} onChange={(e) => setFramework(e.target.value as ComplianceFramework | '')} aria-describedby={frameworkHelpId} className={FIELD}>
                  <option value="" disabled>{LEFTOVER_TEXT.frameworkPlaceholder}</option>
                  {PROGRAM_FRAMEWORKS.map((f) => <option key={f} value={f}>{frameworkLabel(f)}</option>)}
                </select>
                <p id={frameworkHelpId} className="mt-1 text-slate-400">{suggested ? LEFTOVER_TEXT.frameworkSuggested : LEFTOVER_TEXT.frameworkUnknown}</p>
              </div>
            </fieldset>
          )}
          {action === 'remove' && (
            <div>
              <label htmlFor={typedId} className="block font-semibold text-slate-300 mb-1">To confirm, type <span className="font-mono text-rose-300">{row.tag}</span></label>
              <input id={typedId} type="text" autoFocus autoComplete="off" spellCheck={false} value={typed} disabled={busy} onChange={(e) => setTyped(e.target.value)} className={`${FIELD} font-mono`} />
            </div>
          )}
          <ErrorNotice message={error} />
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" autoFocus={action === 'takeOver'} onClick={cancel} disabled={busy} className="btn-secondary px-4 py-2 text-xs">{LEFTOVER_TEXT.cancel}</button>
            <button type="submit" disabled={busy || !ready} className={`${action === 'remove' ? 'btn-danger' : 'btn-primary'} px-4 py-2 text-xs`}>
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />}
              <span>{busy ? text.busy : text.confirm}</span>
            </button>
          </div>
        </form>
      </div>
    </DialogOverlay>
  );
};

/**
 * Data of organizations nobody can open from this browser (#448, #449), for platform administrators: take over, re-attach or
 * remove. An id can contain an organization's name, so it is only a React key and an argument: people see the tag.
 */
export const LeftoverOrganizationsPanel: React.FC = () => {
  const { status, parked, leftovers, leftoversUnavailable, takeOver, reattach, remove, refresh } = useLeftoverOrganizations();
  const titleId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [target, setTarget] = useState<{ action: LeftoverAction; row: Row } | null>(null);
  const [notice, setNotice] = useState('');
  // Once the administrator has acted here the section stays, so the result can be read and focus has a place to go
  const [used, setUsed] = useState(false);

  const nothing = parked.length === 0 && leftovers.length === 0 && !leftoversUnavailable;
  if (nothing && !used && !target) return null;

  const open = (action: LeftoverAction, row: Row) => {
    setNotice('');
    setTarget({ action, row });
  };

  const run = ({ action, row }: { action: LeftoverAction; row: Row }, details: Details | null): Promise<AttachResult | boolean> => {
    if (action === 'remove') return remove(row.id);
    if (action === 'takeOver') return takeOver(row.id);
    return details ? reattach(row.id, details) : Promise.resolve('refused');
  };

  const done = ({ action, row }: { action: LeftoverAction; row: Row }) => {
    setUsed(true);
    setTarget(null);
    setNotice(successText(action, row.tag));
    requestAnimationFrame(() => headingRef.current?.focus()); // the row and its buttons are gone
  };

  const checkAgain = () => {
    setUsed(true);
    setNotice('');
    headingRef.current?.focus(); // this button goes away when the check succeeds
    refresh();
  };

  const item = (row: Row) => {
    const main: LeftoverAction = isParked(row) ? 'takeOver' : 'reattach';
    return (
      <li key={row.id} className="py-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1">
          <p className="font-semibold text-white">Organization <span className="font-mono">{row.tag}</span></p>
          <p className="text-slate-400 break-words">{rowMetaText(row)}</p>
        </div>
        <div className="flex flex-wrap gap-2 sm:shrink-0">
          <button type="button" onClick={() => open(main, row)} aria-label={actionLabel(main, row.tag)} className="btn-secondary px-3 py-1.5 text-xs">{ACTION_TEXT[main].button}</button>
          <button type="button" onClick={() => open('remove', row)} aria-label={actionLabel('remove', row.tag)} className="btn-ghost px-3 py-1.5 text-xs text-rose-300 hover:text-rose-200">{ACTION_TEXT.remove.button}</button>
        </div>
      </li>
    );
  };

  return (
    <section aria-labelledby={titleId} aria-busy={status === 'loading'} className="stitch-card p-6 space-y-4 text-xs">
      <div>
        <h2 id={titleId} ref={headingRef} tabIndex={-1} className="text-base font-bold text-white flex items-center gap-2 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500">
          <Archive className="w-4 h-4 text-amber-400" aria-hidden="true" />
          <span>{LEFTOVER_TEXT.heading}</span>
        </h2>
        <p className="text-slate-400 mt-1">{LEFTOVER_TEXT.lead}</p>
      </div>
      <p role="status" aria-live="polite" className="text-emerald-300">{notice}</p>
      {nothing && status === 'ready' && <p className="text-slate-400">{LEFTOVER_TEXT.empty}</p>}
      {parked.length > 0 && (
        <div>
          <h3 className="text-sm font-bold text-white">{`${LEFTOVER_TEXT.parkedHeading} (${parked.length})`}</h3>
          <p className="text-slate-400 mt-1">{LEFTOVER_TEXT.parkedLead}</p>
          <ul className="divide-y divide-slate-800/80">{parked.map(item)}</ul>
        </div>
      )}
      {leftoversUnavailable ? (
        <div className="space-y-2">
          <ErrorNotice tone="warning" message={LEFTOVER_TEXT.unavailable} />
          <button type="button" onClick={checkAgain} className="btn-secondary px-3 py-1.5 text-xs">
            <RotateCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{LEFTOVER_TEXT.checkAgain}</span>
          </button>
        </div>
      ) : leftovers.length > 0 && (
        <div>
          <h3 className="text-sm font-bold text-white">{`${LEFTOVER_TEXT.leftoversHeading} (${leftovers.length})`}</h3>
          <p className="text-slate-400 mt-1 flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
            <span>{LEFTOVER_TEXT.leftoversLead}</span>
          </p>
          <ul className="divide-y divide-slate-800/80">{leftovers.map(item)}</ul>
        </div>
      )}
      {target && (
        <ConfirmDialog action={target.action} row={target.row} run={(details) => run(target, details)} onClose={() => setTarget(null)} onDone={() => done(target)} />
      )}
    </section>
  );
};
