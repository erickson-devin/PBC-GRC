import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Ban, CheckCircle2, CircleDashed, Clock, Eye, Info, Laptop, Loader2, Lock, Pencil, Plus } from 'lucide-react';
import { ErrorNotice } from '../common/ErrorNotice';
import { useTenant } from '../../context/TenantContext';
import { useDeviceLifecycle } from '../../hooks/useDeviceLifecycle';
import type { UnmanagedDeviceCount, UserDeviceRow, UserDeviceSummary } from '../../types/osLifecycle';
import {
  USER_DEVICES_COPY, pastEolNote, pastEolRowCount, unmanagedButtonLabel, unmanagedPickerOptions, unmanagedSavedText, userDeviceCells, userDeviceHeaders,
  userDeviceRowKey, userDeviceRowNotes, userDeviceStatusView, userDeviceSummaryLines, userDevicesPanelState,
  type StatusIcon, type StatusTone, type UserDevicesPanelState,
} from '../../data/ssp/userDevicesPanelView';
import { eolDraftsPermitted } from '../../data/lifecycle/osLifecycle';
import { SMALL_BUTTON } from '../reports/PoamGroupPanel';
import { UnmanagedDevicesDialog } from './UnmanagedDevicesDialog';

const NOTE_CLASS = 'rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-2.5 text-xs text-slate-400';
const AMBER_NOTE = 'flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200';
const STATUS_CLASS: Record<StatusTone, string> = { rose: 'text-rose-300 font-semibold', amber: 'text-amber-300', emerald: 'text-emerald-300', neutral: 'text-slate-400' };
const STATUS_ICON: Record<StatusIcon, React.ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>> = {
  past: Ban, today: Clock, ok: CheckCircle2, review: AlertTriangle, unverified: CircleDashed,
};

export interface UserDevicesViewProps {
  state: UserDevicesPanelState;
  summary: UserDeviceSummary | null;
  unmanaged: UnmanagedDeviceCount[];
  browserOnly: boolean;
  writable: boolean;
  readOnlyReason: 'role' | 'archived' | null;
  /** How many releases an unmanaged count can still be added for. */
  optionCount: number;
  announcement: string;
  onRetry: () => void;
  onOpenPoam: () => void;
  onOpenRow: (row: UserDeviceRow, kind: 'edit' | 'add' | 'view') => void;
  onAdd: () => void;
  headingRef?: React.Ref<HTMLHeadingElement>;
  addButtonRef?: React.Ref<HTMLButtonElement>;
  rowButtonRef?: (key: string, el: HTMLButtonElement | null) => void;
  /** False when the framework permits no POA&M (CMMC Level 1): the past-end-of-life note says to upgrade or replace and has no POA&M button. Defaults to true. */
  poamPermitted?: boolean;
}

/** The user-devices panel, props only (what the tests render): the table of operating systems with the inventory and unmanaged counts. */
export const UserDevicesView: React.FC<UserDevicesViewProps> = ({
  state, summary, unmanaged, browserOnly, writable, readOnlyReason, optionCount, announcement, onRetry, onOpenPoam, onOpenRow, onAdd, headingRef, addButtonRef, rowButtonRef, poamPermitted = true,
}) => {
  const headingId = `${useId()}-heading`;
  const pastEol = pastEolNote(poamPermitted);
  return (
    <section aria-labelledby={headingId} className="space-y-3 pt-5 border-t border-slate-800">
      <h4 id={headingId} ref={headingRef} tabIndex={-1} className="text-sm font-bold text-white flex items-center gap-2 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400">
        <Laptop className="w-4 h-4 text-cyan-400" aria-hidden="true" />{USER_DEVICES_COPY.heading}
      </h4>
      <p className="text-xs text-slate-400">{USER_DEVICES_COPY.intro}</p>
      <p role="status" aria-live="polite" className="sr-only">{announcement}</p>
      {state === 'loading' && <p role="status" aria-live="polite" className="text-xs text-slate-400 flex items-center gap-2"><Loader2 className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />{USER_DEVICES_COPY.loading}</p>}
      {(state === 'error' || state === 'browser_error') && (
        <div className="space-y-2">
          <ErrorNotice message={state === 'error' ? USER_DEVICES_COPY.loadError : USER_DEVICES_COPY.browserLoadError} />
          <button type="button" onClick={onRetry} className={SMALL_BUTTON}>{USER_DEVICES_COPY.retry}</button>
        </div>
      )}
      {state === 'no_program' && <p role="note" className={NOTE_CLASS}>{USER_DEVICES_COPY.noProgram}</p>}
      {summary && (state === 'empty' || state === 'populated') && (
        <>
          {browserOnly && <p role="note" className={NOTE_CLASS}>{USER_DEVICES_COPY.browserOnly}</p>}
          {!summary.tableVerified && <p role="note" className={AMBER_NOTE}><Info className="w-4 h-4 shrink-0 text-amber-400" aria-hidden="true" /><span>{USER_DEVICES_COPY.tableUnverified}</span></p>}
          {!browserOnly && summary.observedStatus === 'not_loaded' && <p role="note" className={NOTE_CLASS}>{USER_DEVICES_COPY.scannerNotLoaded}</p>}
          {readOnlyReason && (
            <p role="note" className={`${NOTE_CLASS} flex items-center gap-2`}>
              <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />{readOnlyReason === 'archived' ? USER_DEVICES_COPY.archived : USER_DEVICES_COPY.readOnly}
            </p>
          )}
          <ul className="text-xs text-slate-300 space-y-0.5">{userDeviceSummaryLines(summary, browserOnly).map((l) => <li key={l}>{l}</li>)}</ul>
          {state === 'empty' && <p className="p-6 text-center rounded-2xl bg-slate-900/60 border border-slate-800 text-sm text-slate-300">{USER_DEVICES_COPY.empty}</p>}
          {state === 'populated' && (
            <div className="overflow-x-auto rounded-xl border border-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400" tabIndex={0} role="region" aria-label={USER_DEVICES_COPY.caption}>
              <table className="w-full min-w-[720px] lg:min-w-0 text-left text-xs">
                <caption className="sr-only">{USER_DEVICES_COPY.caption}</caption>
                <thead className="bg-slate-950 text-slate-400 uppercase text-xs tracking-wider border-b border-slate-800">
                  <tr>
                    {userDeviceHeaders(browserOnly).map((h) => <th key={h} scope="col" className="p-3">{h}</th>)}
                    {!browserOnly && <th scope="col" className="p-3"><span className="sr-only">Actions</span></th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {summary.rows.map((row) => {
                    const cells = userDeviceCells(row);
                    const st = userDeviceStatusView(row, summary.tableVerified);
                    const Icon = STATUS_ICON[st.icon];
                    const notes = userDeviceRowNotes(row);
                    const entry = unmanaged.find((u) => u.lifecycleId === row.lifecycleId) ?? null;
                    const kind: 'edit' | 'add' | 'view' | null = row.lifecycleId === null ? null : writable ? (entry ? 'edit' : 'add') : entry ? 'view' : null;
                    const key = userDeviceRowKey(row);
                    return (
                      <tr key={key} className="hover:bg-slate-850/50">
                        <th scope="row" className="p-3 text-left font-semibold text-white">{cells.product}</th>
                        <td className="p-3 text-slate-300">{cells.release}</td>
                        <td className="p-3 text-slate-300">{cells.edition}</td>
                        <td className="p-3 font-mono text-slate-200">{row.inventoryCount}</td>
                        {!browserOnly && <td className="p-3 font-mono text-slate-200">{row.unmanagedCount}</td>}
                        <td className="p-3 font-mono text-slate-300 whitespace-nowrap">{cells.endOfLife}</td>
                        <td className="p-3">
                          <span className={`inline-flex items-start gap-1.5 ${STATUS_CLASS[st.tone]}`}>
                            <Icon className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" /><span>{st.text}</span>
                          </span>
                          {notes.map((n) => <p key={n} className="mt-1 text-slate-400">{n}</p>)}
                        </td>
                        {!browserOnly && (
                          <td className="p-3 text-right">
                            {kind && (
                              <button
                                type="button"
                                ref={(el) => rowButtonRef?.(key, el)}
                                onClick={() => onOpenRow(row, kind)}
                                aria-label={unmanagedButtonLabel(kind, row.label)}
                                className={`${SMALL_BUTTON} inline-flex items-center gap-1.5`}
                              >
                                {kind === 'view' ? <Eye className="w-3.5 h-3.5" aria-hidden="true" /> : <Pencil className="w-3.5 h-3.5" aria-hidden="true" />}
                                <span>{kind === 'edit' ? 'Edit' : kind === 'add' ? 'Add' : 'View'}</span>
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {!browserOnly && summary.observedStatus === 'loaded' && <p className="text-xs text-slate-400">{USER_DEVICES_COPY.recordedWins}</p>}
          {!browserOnly && pastEolRowCount(summary) > 0 && (
            <p role="note" className={AMBER_NOTE}>
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" aria-hidden="true" />
              <span className="flex-1">{pastEol.text}</span>
              {pastEol.showOpenPoam && <button type="button" onClick={onOpenPoam} className={`${SMALL_BUTTON} shrink-0`}>{USER_DEVICES_COPY.openPoam}</button>}
            </p>
          )}
          {!browserOnly && writable && (optionCount > 0
            ? <button type="button" ref={addButtonRef} onClick={onAdd} className={`${SMALL_BUTTON} inline-flex items-center gap-1.5`}><Plus className="w-3.5 h-3.5" aria-hidden="true" />{USER_DEVICES_COPY.add}</button>
            : <p className="text-xs text-slate-400">{USER_DEVICES_COPY.noOptions}</p>)}
        </>
      )}
    </section>
  );
};

type OpenDialog = { mode: 'edit' | 'add'; row: UserDeviceRow | null; key: string };

/** Section 2.1.3 of the SSP builder (#245): the user devices by operating system and the unmanaged-device counts. Derived data, not part of the section's sign-off. */
export const SspUserDevicesPanel: React.FC<{ onOpenPoam: () => void }> = ({ onOpenPoam }) => {
  const { canEdit, activeFramework } = useTenant();
  const lc = useDeviceLifecycle();
  const [open, setOpen] = useState<OpenDialog | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const rowButtons = useRef(new Map<string, HTMLButtonElement>());
  const addRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const focusAfter = useRef<string | null>(null);

  const browserOnly = lc.status === 'unsupported';
  const state = userDevicesPanelState({ status: lc.status, errorKind: lc.errorKind, browserLoad: lc.browserLoad, summary: lc.summary });
  const readOnlyReason = browserOnly ? null : lc.archived ? 'archived' : !canEdit ? 'role' : null;
  const options = useMemo(() => unmanagedPickerOptions(lc.summary?.rows ?? []), [lc.summary]);

  const close = (saved?: { lifecycleId: string; label: string; count: number; changed: boolean }) => {
    focusAfter.current = saved?.lifecycleId ?? open?.key ?? null;
    setOpen(null);
    if (saved) setAnnouncement(unmanagedSavedText(saved.label, saved.count, saved.changed));
  };

  // After the commit that removed the dialog: the row's button, else the Add button, else the heading
  useEffect(() => {
    const key = focusAfter.current;
    if (key === null || open) return;
    focusAfter.current = null;
    requestAnimationFrame(() => {
      const btn = rowButtons.current.get(key);
      if (btn?.isConnected) { btn.focus(); return; }
      if (addRef.current?.isConnected) { addRef.current.focus(); return; }
      headingRef.current?.focus();
    });
  }, [open, lc.data]);

  const entry = open ? lc.data?.unmanaged.find((u) => u.lifecycleId === (open.row?.lifecycleId ?? '')) ?? null : null;

  return (
    <>
      <UserDevicesView
        state={state}
        summary={lc.summary}
        unmanaged={lc.data?.unmanaged ?? []}
        browserOnly={browserOnly}
        writable={lc.writable}
        readOnlyReason={readOnlyReason}
        optionCount={options.length}
        announcement={announcement}
        onRetry={() => { void lc.reload(); }}
        onOpenPoam={onOpenPoam}
        poamPermitted={eolDraftsPermitted(activeFramework)}
        onOpenRow={(row) => setOpen({ mode: 'edit', row, key: userDeviceRowKey(row) })}
        onAdd={() => setOpen({ mode: 'add', row: null, key: 'add' })}
        headingRef={headingRef}
        addButtonRef={addRef}
        rowButtonRef={(key, el) => {
          if (el) rowButtons.current.set(key, el);
          else rowButtons.current.delete(key);
        }}
      />
      {open && !browserOnly && (
        <UnmanagedDevicesDialog
          mode={open.mode}
          row={open.row}
          entry={entry}
          options={open.mode === 'add' ? options : []}
          writable={lc.writable}
          save={lc.saveUnmanaged}
          refresh={lc.refreshUnmanaged}
          onClose={close}
        />
      )}
    </>
  );
};
