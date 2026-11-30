import React, { useEffect, useId, useRef, useState } from 'react';
import { Laptop, Loader2, X } from 'lucide-react';
import { DialogOverlay, DialogTitle } from '../common/DialogOverlay';
import { ErrorNotice } from '../common/ErrorNotice';
import { useUnsavedTextProvider } from '../../hooks/useUnsavedTextProvider';
import type { UnmanagedDeviceCount, UserDeviceRow } from '../../types/osLifecycle';
import {
  UNMANAGED_COUNT_MAX, UNMANAGED_NOTE_MAX, USER_DEVICES_COPY, rebaseUnmanagedForm, unmanagedFieldNames, unmanagedFormBody, unmanagedFormDirty,
  unmanagedFormErrors, unmanagedFormFrom, unmanagedNeedsRemoveConfirm, unmanagedSaveError, unmanagedUnsavedText,
  type UnmanagedField, type UnmanagedForm, type UnmanagedSaveBody,
} from '../../data/ssp/userDevicesPanelView';
import { SMALL_BUTTON } from '../reports/PoamGroupPanel';

export interface UnmanagedDevicesDialogProps {
  mode: 'edit' | 'add';
  /** The table row the count belongs to (edit mode); null in add mode, where the person picks the release. */
  row: UserDeviceRow | null;
  /** The stored count as loaded; null when the row has none yet. */
  entry: UnmanagedDeviceCount | null;
  /** The releases an add can choose from. */
  options: { id: string; label: string }[];
  writable: boolean;
  save: (lifecycleId: string, body: UnmanagedSaveBody) => Promise<{ entry: UnmanagedDeviceCount | null; changed: boolean }>;
  refresh: (lifecycleId: string) => Promise<{ ok: true; entry: UnmanagedDeviceCount | null } | { ok: false }>;
  onClose: (saved?: { lifecycleId: string; label: string; count: number; changed: boolean }) => void;
}

type StaleState = null | { phase: 'error' } | { phase: 'loading' } | { phase: 'loaded'; conflicts: ('count' | 'note')[] } | { phase: 'failed' };

const inputClass = 'w-full px-3 py-2 text-xs bg-slate-950 border border-slate-800 rounded-xl text-white placeholder-slate-400 focus:outline-none focus:border-brand-500 disabled:opacity-60';
const labelClass = 'block text-xs font-medium text-slate-300 mb-1';

/**
 * View or edit the count of unmanaged devices of one operating system release (#245): devices a person counted that no inventory covers.
 * The count is added to the inventory count and never replaces it. The note is user text and may be CUI: it lives in this component's React
 * state only, is rendered as text, is never logged, stored or announced, and is offered to the session rescue when unsaved. Saving happens
 * only on Save. Every failed save shows fixed copy, never the server's message.
 */
export const UnmanagedDevicesDialog: React.FC<UnmanagedDevicesDialogProps> = ({ mode, row, entry, options, writable, save, refresh, onClose }) => {
  const uid = useId();
  const initialId = row?.lifecycleId ?? '';
  // The stored count as loaded: later prop changes are ignored so the stale-write check stays honest
  const [base, setBase] = useState<UnmanagedDeviceCount | null>(entry);
  const [form, setForm] = useState<UnmanagedForm>(() => unmanagedFormFrom(initialId, entry));
  const [showErrors, setShowErrors] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<ReturnType<typeof unmanagedSaveError> | null>(null);
  const [serverField, setServerField] = useState<'count' | 'note' | null>(null);
  const [lockedReason, setLocked] = useState<null | 'archived' | 'forbidden' | 'not_found' | 'no_program'>(null);
  const locked = lockedReason !== null;
  const [stale, setStale] = useState<StaleState>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const selectRef = useRef<HTMLSelectElement>(null);
  const countRef = useRef<HTMLInputElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  // Focus the first field once the dialog has opened: the focus attribute loses to the focus trap, which focuses the dialog root afterwards
  useEffect(() => {
    if (writable) (mode === 'add' ? selectRef.current : countRef.current)?.focus({ preventScroll: true });
  }, []);

  // Text typed here and not saved yet is reported to the unsaved-text rescue (the label carries the row id only)
  useUnsavedTextProvider(() => unmanagedUnsavedText(base, form));

  const dirty = unmanagedFormDirty(base, form);
  const errors = unmanagedFormErrors(form);
  const editable = writable && !locked;
  const shownErrors: Partial<Record<UnmanagedField, string>> = showErrors ? errors : {};
  const label = row?.label ?? options.find((o) => o.id === form.lifecycleId)?.label ?? '';

  const focusCancel = () => requestAnimationFrame(() => cancelRef.current?.focus());

  const requestClose = () => {
    if (saving) return;
    if (confirmDiscard) {
      setConfirmDiscard(false);
      focusCancel();
      return;
    }
    if (confirmRemove) {
      setConfirmRemove(false);
      focusCancel();
      return;
    }
    if (editable && dirty) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  };

  const focusField = (field: UnmanagedField) => {
    if (field === 'lifecycleId') selectRef.current?.focus();
    else if (field === 'count') countRef.current?.focus();
    else noteRef.current?.focus();
  };

  const doSave = async () => {
    setSaving(true);
    setSaveError(null);
    setServerField(null);
    setConfirmRemove(false);
    try {
      const res = await save(form.lifecycleId, unmanagedFormBody(form, base));
      onClose({ lifecycleId: form.lifecycleId, label, count: res.entry?.count ?? 0, changed: res.changed });
    } catch (err: unknown) {
      if (!mounted.current) return;
      const f = unmanagedSaveError(err);
      if (f.kind === 'session') return; // the session rescue keeps the text; nothing to show here
      if (f.kind === 'stale') setStale({ phase: 'error' });
      else if (f.kind === 'archived' || f.kind === 'forbidden' || f.kind === 'not_found' || f.kind === 'no_program') setLocked(f.kind);
      else if (f.kind === 'invalid' && f.field) setServerField(f.field);
      setSaveError(f);
    } finally {
      if (mounted.current) setSaving(false);
    }
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || locked || stale?.phase === 'error' || stale?.phase === 'loading') return;
    setShowErrors(true);
    const first = (['lifecycleId', 'count', 'note'] as UnmanagedField[]).find((f) => errors[f]);
    if (first) {
      focusField(first);
      return;
    }
    if (unmanagedNeedsRemoveConfirm(base, form) && !confirmRemove) {
      setConfirmRemove(true);
      return;
    }
    void doSave();
  };

  const loadCurrent = async () => {
    setStale({ phase: 'loading' });
    const r = await refresh(form.lifecycleId);
    if (!mounted.current) return;
    if (!r.ok) {
      setStale({ phase: 'failed' });
      return;
    }
    const merged = rebaseUnmanagedForm(base, r.entry, form);
    setBase(r.entry);
    setForm(merged.form);
    setStale({ phase: 'loaded', conflicts: merged.conflicts });
    setSaveError(null);
    setServerField(null);
  };

  const useCurrentValues = () => {
    setForm(unmanagedFormFrom(form.lifecycleId, base));
    setStale(null);
  };

  const set = <K extends keyof UnmanagedForm>(key: K, value: UnmanagedForm[K]) => {
    if (locked) return;
    setForm((prev) => ({ ...prev, [key]: value }));
    if (key === 'count' || key === 'note') setServerField(null);
  };

  const osHintId = `${uid}-os-hint`;
  const osErrorId = `${uid}-os-error`;
  const countHintId = `${uid}-count-hint`;
  const countErrorId = `${uid}-count-error`;
  const noteHintId = `${uid}-note-hint`;
  const noteCountId = `${uid}-note-count`;
  const noteErrorId = `${uid}-note-error`;
  const join = (ids: Array<string | false | null>): string | undefined => ids.filter(Boolean).join(' ') || undefined;
  const conflictNames = stale?.phase === 'loaded' ? unmanagedFieldNames(stale.conflicts) : '';
  const countInvalid = Boolean(shownErrors.count) || serverField === 'count';
  const noteInvalid = Boolean(shownErrors.note) || serverField === 'note';

  return (
    <DialogOverlay onClose={saving ? undefined : requestClose} className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/80 backdrop-blur-sm animate-fadeIn">
      <div className="w-full max-w-lg rounded-3xl bg-slate-900 border border-slate-800 p-6 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-3">
          <div className="min-w-0 space-y-1">
            <DialogTitle as="h3" className="text-sm font-bold text-white flex items-center gap-2">
              <Laptop className="w-4 h-4 text-cyan-400 shrink-0" aria-hidden="true" />
              <span className="break-words">{mode === 'add' ? USER_DEVICES_COPY.titleAdd : USER_DEVICES_COPY.titleEdit(label)}</span>
            </DialogTitle>
            {base && <p className="text-xs text-slate-400">{USER_DEVICES_COPY.updatedBy(base.updatedBy, base.updatedAt)}</p>}
          </div>
          <button type="button" aria-label="Close" onClick={requestClose} disabled={saving} className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors disabled:opacity-50">
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {!writable ? (
          <>
            <p role="note" className="text-xs text-slate-400">{USER_DEVICES_COPY.readOnlyNote}</p>
            <dl className="space-y-3 text-xs">
              <div><dt className="text-slate-400">{USER_DEVICES_COPY.countLabel}</dt><dd className="font-mono text-slate-200">{base?.count ?? 0}</dd></div>
              <div>
                <dt className="text-slate-400">Note</dt>
                <dd className="text-slate-200 whitespace-pre-wrap break-words">{(base?.note ?? '').trim() ? base?.note : USER_DEVICES_COPY.notRecorded}</dd>
              </div>
            </dl>
            <div className="pt-2 flex items-center justify-end gap-2.5">
              <button type="button" ref={cancelRef} onClick={() => onClose()} className="px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white transition-colors">{USER_DEVICES_COPY.close}</button>
            </div>
          </>
        ) : (
          <form onSubmit={submit} noValidate aria-busy={saving} className="space-y-3.5">
            {mode === 'add' && (
              <div>
                <label htmlFor={`${uid}-os`} className={labelClass}>{USER_DEVICES_COPY.osLabel}</label>
                <select
                  id={`${uid}-os`}
                  ref={selectRef}
                  disabled={saving}
                  value={form.lifecycleId}
                  onChange={(e) => set('lifecycleId', e.target.value)}
                  aria-invalid={shownErrors.lifecycleId ? true : undefined}
                  aria-describedby={join([osHintId, shownErrors.lifecycleId ? osErrorId : null])}
                  className={inputClass}
                >
                  <option value="">{USER_DEVICES_COPY.osPlaceholder}</option>
                  {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                </select>
                <p id={osHintId} className="mt-1 text-xs text-slate-400">{USER_DEVICES_COPY.osHint}</p>
                {shownErrors.lifecycleId && <p id={osErrorId} className="mt-1 text-xs text-rose-300">{shownErrors.lifecycleId}</p>}
              </div>
            )}

            <div>
              <label htmlFor={`${uid}-count`} className={labelClass}>{USER_DEVICES_COPY.countLabel}</label>
              <input
                id={`${uid}-count`}
                ref={countRef}
                type="number"
                inputMode="numeric"
                min={0}
                max={UNMANAGED_COUNT_MAX}
                step={1}
                readOnly={locked}
                disabled={saving}
                value={form.count}
                onChange={(e) => set('count', e.target.value)}
                aria-invalid={countInvalid ? true : undefined}
                aria-describedby={join([countHintId, shownErrors.count || serverField === 'count' ? countErrorId : null])}
                className={`${inputClass} font-mono`}
              />
              <p id={countHintId} className="mt-1 text-xs text-slate-400">{USER_DEVICES_COPY.countHint}</p>
              {(shownErrors.count || serverField === 'count') && <p id={countErrorId} className="mt-1 text-xs text-rose-300">{USER_DEVICES_COPY.countError}</p>}
            </div>

            <div>
              <label htmlFor={`${uid}-note`} className={labelClass}>{USER_DEVICES_COPY.noteLabel}</label>
              <textarea
                id={`${uid}-note`}
                ref={noteRef}
                rows={3}
                maxLength={UNMANAGED_NOTE_MAX}
                readOnly={locked}
                disabled={saving}
                value={form.note}
                onChange={(e) => set('note', e.target.value)}
                aria-invalid={noteInvalid ? true : undefined}
                aria-describedby={join([noteHintId, noteCountId, shownErrors.note || serverField === 'note' ? noteErrorId : null])}
                className={`${inputClass} resize-y`}
              />
              <p id={noteHintId} className="mt-1 text-xs text-slate-400">{USER_DEVICES_COPY.noteHint}</p>
              <p id={noteCountId} className={`mt-1 text-xs text-right font-mono ${form.note.length > UNMANAGED_NOTE_MAX - 200 ? 'text-amber-300' : 'text-slate-400'}`}>{form.note.length} / {UNMANAGED_NOTE_MAX}</p>
              {(shownErrors.note || serverField === 'note') && <p id={noteErrorId} className="mt-1 text-xs text-rose-300">{USER_DEVICES_COPY.noteError}</p>}
            </div>

            <ErrorNotice message={saveError?.text ?? null} />

            {(stale?.phase === 'error' || stale?.phase === 'failed') && (
              <div className="space-y-2">
                {stale.phase === 'failed' && <ErrorNotice message={USER_DEVICES_COPY.loadCurrentFailed} />}
                <button type="button" onClick={() => { void loadCurrent(); }} className={SMALL_BUTTON}>{USER_DEVICES_COPY.loadCurrent}</button>
              </div>
            )}
            {stale?.phase === 'loading' && <p role="status" className="text-xs text-slate-400">{USER_DEVICES_COPY.loadingCurrent}</p>}
            {stale?.phase === 'loaded' && (
              <div role="status" className="space-y-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                <p>{stale.conflicts.length === 0 ? USER_DEVICES_COPY.loadedNoConflict : USER_DEVICES_COPY.loadedConflict(conflictNames)}</p>
                {stale.conflicts.length > 0 && (
                  <button type="button" onClick={useCurrentValues} className={SMALL_BUTTON}>{USER_DEVICES_COPY.useCurrent}</button>
                )}
              </div>
            )}

            {confirmDiscard ? (
              <div
                role="group"
                aria-labelledby={`${uid}-discard`}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    setConfirmDiscard(false);
                    focusCancel();
                  }
                }}
                className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 space-y-2.5"
              >
                <p id={`${uid}-discard`} className="text-xs text-amber-200">{USER_DEVICES_COPY.discardQuestion}</p>
                <div className="flex justify-end gap-2.5">
                  <button type="button" autoFocus onClick={() => { setConfirmDiscard(false); focusCancel(); }} className="px-4 py-2 text-xs font-semibold text-slate-300 hover:text-white">{USER_DEVICES_COPY.keepEditing}</button>
                  <button type="button" onClick={() => onClose()} className="px-4 py-2 rounded-xl text-xs font-semibold bg-rose-950/40 text-rose-300 border border-rose-800/50 hover:bg-rose-900/50">{USER_DEVICES_COPY.discard}</button>
                </div>
              </div>
            ) : confirmRemove && base ? (
              <div
                role="group"
                aria-labelledby={`${uid}-remove`}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    setConfirmRemove(false);
                    focusCancel();
                  }
                }}
                className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 space-y-2.5"
              >
                <p id={`${uid}-remove`} className="text-xs text-amber-200">{USER_DEVICES_COPY.removeQuestion(base.count, label)}</p>
                <div className="flex justify-end gap-2.5">
                  <button type="button" autoFocus onClick={() => { setConfirmRemove(false); focusCancel(); }} className="px-4 py-2 text-xs font-semibold text-slate-300 hover:text-white">{USER_DEVICES_COPY.keepCount}</button>
                  <button type="button" onClick={() => { void doSave(); }} disabled={saving} className="px-4 py-2 rounded-xl text-xs font-semibold bg-rose-950/40 text-rose-300 border border-rose-800/50 hover:bg-rose-900/50 disabled:opacity-50">{USER_DEVICES_COPY.removeCount}</button>
                </div>
              </div>
            ) : (
              <div className="pt-2 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  ref={cancelRef}
                  onClick={requestClose}
                  disabled={saving}
                  className="px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white transition-colors disabled:opacity-50"
                >
                  {locked ? USER_DEVICES_COPY.close : USER_DEVICES_COPY.cancel}
                </button>
                {!locked && (
                  <button
                    type="submit"
                    disabled={saving || !dirty || stale?.phase === 'error' || stale?.phase === 'loading'}
                    className="px-5 py-2 text-xs font-bold text-white bg-brand-600 hover:bg-brand-500 rounded-xl shadow-lg shadow-brand-500/25 transition-colors disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center gap-1.5"
                  >
                    {saving && <Loader2 className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />}
                    {saving ? USER_DEVICES_COPY.saving : USER_DEVICES_COPY.save}
                  </button>
                )}
              </div>
            )}
          </form>
        )}
      </div>
    </DialogOverlay>
  );
};
