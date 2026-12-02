import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Clock, Loader2, Lock, Search } from 'lucide-react';
import { Badge } from '../common/Badge';
import { DialogOverlay, DialogTitle } from '../common/DialogOverlay';
import { ErrorNotice } from '../common/ErrorNotice';
import type { DeviceLifecycleStatus } from '../../hooks/useDeviceLifecycle';
import type { DeviceLifecycleResponse, OsLifecycleDraftView } from '../../types/osLifecycle';
import {
  OS_POAM_COPY, osPoamActionError, osPoamControlsText, osPoamGroups, osPoamStageAvailability, osPoamStageResultText, osPoamWeaknessId, osPoamWhoWhen,
} from '../../data/reports/osLifecyclePoamView';
import { PoamGroupPanel, SMALL_BUTTON } from './PoamGroupPanel';

export interface PoamOsLifecycleSectionProps {
  status: DeviceLifecycleStatus;
  errorKind: 'no_program' | 'failed' | null;
  data: DeviceLifecycleResponse | null;
  framework: string;
  /** The controls of the program's framework an end-of-life item is a POA&M item against (empty: none mapped). */
  controlIds: string[];
  /** False when the framework permits no POA&M (CMMC Level 1): no Check button, and drafts staged earlier can only be dismissed. */
  poamPermitted: boolean;
  canEdit: boolean;
  archived: boolean;
  headingRef?: React.Ref<HTMLHeadingElement>;
  onRetry: () => void;
  onReloadQuiet: () => void;
  onStage: () => Promise<{ staged: number; skipped: number; asOf: string }>;
  onAccept: (id: string) => Promise<void>;
  onDismiss: (id: string) => Promise<void>;
}

const NOTE_CLASS = 'rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-2.5 text-xs text-slate-400';
const PRIMARY = 'px-4 py-2 rounded-xl text-xs font-semibold bg-brand-600 text-white border border-brand-500/40 hover:bg-brand-500 shadow-lg shadow-brand-500/25 transition-colors disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center gap-1.5';
const DANGER = 'px-4 py-2 rounded-xl text-xs font-semibold bg-rose-950/40 text-rose-300 border border-rose-800/50 hover:bg-rose-900/50 transition-colors disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center gap-1.5';

type Confirm = { kind: 'accept' | 'dismiss'; draft: OsLifecycleDraftView };

/** A confirmation before an accept or a dismiss: an alertdialog that stays open while the request is in flight. It opens over the export modal, so it sits one layer above it. */
const ConfirmDraftDialog: React.FC<{
  confirm: Confirm; framework: string; busy: boolean; error: string | null; onConfirm: () => void; onCancel: () => void;
}> = ({ confirm, framework, busy, error, onConfirm, onCancel: cancel }) => {
  const { kind, draft } = confirm;
  return (
    <DialogOverlay
      role="alertdialog"
      onClose={busy ? undefined : cancel}
      className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-fadeIn"
    >
      <div className="w-full max-w-md rounded-3xl bg-slate-900 border border-slate-800 p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
        <DialogTitle as="h3" className="text-sm font-bold text-white">{kind === 'accept' ? OS_POAM_COPY.acceptTitle : OS_POAM_COPY.dismissTitle}</DialogTitle>
        <p className="text-xs text-slate-300 leading-relaxed">
          {kind === 'accept' ? OS_POAM_COPY.acceptBody(draft.label, draft.deviceCount, osPoamControlsText(draft.controlIds, framework)) : OS_POAM_COPY.dismissBody(draft.label)}
        </p>
        <ErrorNotice message={error} />
        <div className="flex items-center justify-end gap-2.5 pt-1">
          <button type="button" onClick={cancel} disabled={busy} className="px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white transition-colors disabled:opacity-50">{OS_POAM_COPY.cancel}</button>
          <button type="button" onClick={onConfirm} disabled={busy} className={kind === 'accept' ? PRIMARY : DANGER}>
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />}
            {kind === 'accept' ? OS_POAM_COPY.accept : OS_POAM_COPY.dismiss}
          </button>
        </div>
      </div>
    </DialogOverlay>
  );
};

/**
 * The "Operating system end of life" half of the POA&M screen (#245): draft POA&M items for operating systems past their vendor end of life.
 * A draft is staged on request and is not a POA&M item until a person accepts it; only accepted drafts print in the exports. Props only;
 * labels, counts and dates are rendered as text and held in React state only. A failed load never claims there are no drafts.
 */
export const PoamOsLifecycleSection: React.FC<PoamOsLifecycleSectionProps> = ({
  status, errorKind, data, framework, controlIds, poamPermitted, canEdit, archived, headingRef, onRetry, onReloadQuiet, onStage, onAccept, onDismiss,
}) => {
  const uid = useId();
  const headingId = `${uid}-heading`;
  const hintId = `${uid}-hint`;
  const reasonId = `${uid}-reason`;
  const [staging, setStaging] = useState(false);
  const [stageResult, setStageResult] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [dismissedOpen, setDismissedOpen] = useState(false);
  const [focusProposed, setFocusProposed] = useState(false);
  const proposedHeadingRef = useRef<HTMLHeadingElement>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const groups = useMemo(() => osPoamGroups(data?.drafts ?? []), [data]);
  const avail = osPoamStageAvailability({ status, tableVerified: data?.table.verified ?? false, controlIds, canEdit, archived, poamPermitted });
  // Dismiss stays available to a write role on a framework that permits no POA&M; Accept does not
  const canResolve = canEdit && !archived;

  // After the commit that closed the confirmation (and updated the lists): the "Drafts to review" heading
  useEffect(() => {
    if (!focusProposed || confirm) return;
    setFocusProposed(false);
    requestAnimationFrame(() => proposedHeadingRef.current?.focus());
  }, [focusProposed, confirm, data]);

  const runStage = async () => {
    if (staging) return;
    setStaging(true);
    setActionError(null);
    setStageResult(null);
    try {
      const r = await onStage();
      if (mounted.current) setStageResult(osPoamStageResultText(r));
    } catch (err: unknown) {
      if (!mounted.current) return;
      const f = osPoamActionError(err);
      if (f.kind === 'session') return;
      setActionError(f.text);
      if (f.reload) onReloadQuiet();
    } finally {
      if (mounted.current) setStaging(false);
    }
  };

  const runConfirm = async () => {
    if (!confirm || busy) return;
    const { kind, draft } = confirm;
    setBusy(true);
    setConfirmError(null);
    try {
      if (kind === 'accept') await onAccept(draft.id);
      else await onDismiss(draft.id);
      if (!mounted.current) return;
      setConfirm(null);
      setStageResult(null);
      setActionError(null);
      setAnnouncement(kind === 'accept' ? OS_POAM_COPY.acceptedText(draft.label) : OS_POAM_COPY.dismissedText(draft.label));
      setFocusProposed(true);
    } catch (err: unknown) {
      if (!mounted.current) return;
      const f = osPoamActionError(err);
      if (f.kind === 'session') {
        setConfirm(null);
      } else if (f.reload) {
        setConfirm(null);
        setActionError(f.text);
        onReloadQuiet();
        setFocusProposed(true);
      } else {
        setConfirmError(f.text);
      }
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  const cancel = () => {
    if (busy) return;
    setConfirm(null);
    setConfirmError(null);
  };

  const tableWrap = 'overflow-x-auto rounded-xl border border-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400';
  const headClass = 'bg-slate-950 text-slate-400 uppercase text-xs tracking-wider border-b border-slate-800';

  return (
    <section aria-labelledby={headingId} className="space-y-3">
      <h3
        id={headingId}
        ref={headingRef}
        tabIndex={-1}
        className="text-sm font-bold uppercase tracking-wider text-slate-300 flex items-center gap-2 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
      >
        <Clock className="w-4 h-4 text-amber-400" aria-hidden="true" />
        {OS_POAM_COPY.heading}
      </h3>
      {status === 'unsupported' && <p role="note" className={NOTE_CLASS}>{OS_POAM_COPY.browserOnly}</p>}
      {status === 'loading' && (
        <p role="status" aria-live="polite" className="text-xs text-slate-400 flex items-center gap-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          {OS_POAM_COPY.loading}
        </p>
      )}
      {status === 'error' && (errorKind === 'no_program'
        ? <p role="note" className={NOTE_CLASS}>{OS_POAM_COPY.noProgram}</p>
        : (
          <div className="space-y-2">
            <ErrorNotice message={OS_POAM_COPY.loadError} />
            <button type="button" onClick={onRetry} className={SMALL_BUTTON}>{OS_POAM_COPY.retry}</button>
          </div>
        ))}
      {status === 'ready' && data && (
        <div className="space-y-3">
          <p className="text-xs text-slate-400 leading-relaxed">{poamPermitted ? OS_POAM_COPY.intro : OS_POAM_COPY.introNotPermitted}</p>
          {(!canEdit || archived) && (
            <p role="note" className={`${NOTE_CLASS} flex items-center gap-2`}>
              <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              {archived ? OS_POAM_COPY.archived : OS_POAM_COPY.readOnly}
            </p>
          )}
          {avail.show && (
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => { void runStage(); }}
                disabled={staging || avail.reason !== null}
                aria-describedby={avail.reason ? reasonId : hintId}
                className="btn-primary px-3.5 py-2 rounded-xl text-xs flex items-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {staging ? <Loader2 className="w-4 h-4 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Search className="w-4 h-4" aria-hidden="true" />}
                {staging ? OS_POAM_COPY.staging : OS_POAM_COPY.stage}
              </button>
              <p id={hintId} className="text-xs text-slate-400 flex-1 min-w-[12rem]">{OS_POAM_COPY.stageHint}</p>
            </div>
          )}
          {avail.reason && (
            <p id={reasonId} role="note" className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" aria-hidden="true" />
              <span>{avail.reason}</span>
            </p>
          )}
          {stageResult && <p role="status" className="text-xs text-slate-300">{stageResult}</p>}
          <ErrorNotice message={actionError} />
          <p role="status" aria-live="polite" className="sr-only">{announcement}</p>

          <h4 ref={proposedHeadingRef} tabIndex={-1} className="text-xs font-bold uppercase tracking-wider text-amber-300 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400">
            {OS_POAM_COPY.proposedHeading(groups.proposed.length)}
          </h4>
          {groups.proposed.length === 0 ? (
            <p className="text-xs text-slate-400">{OS_POAM_COPY.proposedEmpty}</p>
          ) : (
            <ul className="space-y-3">
              {groups.proposed.map((d) => (
                <li key={d.id} className="rounded-2xl border border-dashed border-amber-500/50 bg-amber-500/5 p-4 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="amber" pill={false}><AlertTriangle className="w-3 h-3" aria-hidden="true" />{OS_POAM_COPY.draftBadge}</Badge>
                    <span className="text-sm font-semibold text-white">{d.label}</span>
                  </div>
                  <p className="text-xs text-slate-300 whitespace-pre-wrap break-words">{d.weakness}</p>
                  <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-1 text-xs">
                    <div><dt className="text-slate-400">{OS_POAM_COPY.fields.controls}</dt><dd className="font-mono text-slate-200">{osPoamControlsText(d.controlIds, framework)}</dd></div>
                    <div><dt className="text-slate-400">{OS_POAM_COPY.fields.devices}</dt><dd className="font-mono text-slate-200">{d.deviceCount}</dd></div>
                    <div><dt className="text-slate-400">{OS_POAM_COPY.fields.endOfLife}</dt><dd className="font-mono text-slate-200">{d.endOfLife}</dd></div>
                    <div><dt className="text-slate-400">{OS_POAM_COPY.fields.staged}</dt><dd className="text-slate-200">{osPoamWhoWhen(d.stagedBy, d.stagedAt)}</dd></div>
                  </dl>
                  <p className="text-xs text-amber-200/80">{OS_POAM_COPY.draftNote}</p>
                  {!poamPermitted && <p className="text-xs text-amber-200/80">{OS_POAM_COPY.proposedNotPermitted}</p>}
                  {canResolve && (
                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={() => setConfirm({ kind: 'dismiss', draft: d })} aria-label={OS_POAM_COPY.dismissAria(d.label)} className={SMALL_BUTTON}>{OS_POAM_COPY.dismiss}</button>
                      {poamPermitted && <button type="button" onClick={() => setConfirm({ kind: 'accept', draft: d })} aria-label={OS_POAM_COPY.acceptAria(d.label)} className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-brand-600 hover:bg-brand-500 text-white transition-colors">{OS_POAM_COPY.accept}</button>}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}

          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300">{OS_POAM_COPY.acceptedHeading(groups.accepted.length)}</h4>
          <p className="text-xs text-slate-400">{OS_POAM_COPY.acceptedNote}</p>
          {groups.accepted.length > 0 && (
            <div className={tableWrap} tabIndex={0} role="region" aria-label={OS_POAM_COPY.acceptedCaption}>
              <table className="w-full min-w-[720px] lg:min-w-0 text-left text-xs">
                <caption className="sr-only">{OS_POAM_COPY.acceptedCaption}</caption>
                <thead className={headClass}>
                  <tr>
                    <th scope="col" className="p-3">Weakness ID</th>
                    <th scope="col" className="p-3">Operating system</th>
                    <th scope="col" className="p-3">{OS_POAM_COPY.fields.controls}</th>
                    <th scope="col" className="p-3">{OS_POAM_COPY.fields.devices}</th>
                    <th scope="col" className="p-3">{OS_POAM_COPY.fields.endOfLife}</th>
                    <th scope="col" className="p-3">{OS_POAM_COPY.fields.accepted}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {groups.accepted.map((d, i) => (
                    <tr key={d.id} className="hover:bg-slate-850/50">
                      <th scope="row" className="p-3 font-mono font-bold text-amber-300 whitespace-nowrap text-left">{osPoamWeaknessId(i)}</th>
                      <td className="p-3 max-w-xs">
                        <span className="text-white">{d.label}</span>
                        <p className="mt-1 text-slate-400 whitespace-pre-wrap break-words">{d.weakness}</p>
                      </td>
                      <td className="p-3 font-mono text-slate-200">{osPoamControlsText(d.controlIds, framework)}</td>
                      <td className="p-3 font-mono text-slate-200">{d.deviceCount}</td>
                      <td className="p-3 font-mono text-slate-300 whitespace-nowrap">{d.endOfLife}</td>
                      <td className="p-3 text-slate-300">{osPoamWhoWhen(d.resolvedBy, d.resolvedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {groups.dismissed.length > 0 && (
            <PoamGroupPanel title={OS_POAM_COPY.dismissedToggle(groups.dismissed.length)} countText="" expanded={dismissedOpen} onToggle={() => setDismissedOpen((v) => !v)}>
              <p className="px-4 pt-3 text-xs text-slate-400">{OS_POAM_COPY.dismissedNote}</p>
              <ul className="px-4 py-3 space-y-1 text-xs text-slate-300">
                {groups.dismissed.map((d) => <li key={d.id}>{d.label}: dismissed {osPoamWhoWhen(d.resolvedBy, d.resolvedAt)}</li>)}
              </ul>
            </PoamGroupPanel>
          )}
        </div>
      )}
      {confirm && <ConfirmDraftDialog confirm={confirm} framework={framework} busy={busy} error={confirmError} onConfirm={() => { void runConfirm(); }} onCancel={cancel} />}
    </section>
  );
};
