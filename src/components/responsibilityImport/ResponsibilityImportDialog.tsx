import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertTriangle, FileUp, Loader2, Lock, Trash2, X } from 'lucide-react';
import { DialogOverlay, DialogTitle } from '../common/DialogOverlay';
import { ErrorNotice } from '../common/ErrorNotice';
import { useTenant } from '../../context/TenantContext';
import { ApiClient } from '../../services/apiClient';
import { getFrameworkControls } from '../../data/frameworks';
import { getControlObjectives } from '../../data/cmmcGuide/objectives';
import { cmmcDisplayId, cmmcGuideObjectiveId } from '../../data/cmmcGuide/displayId';
import { FRAMEWORK_REGISTRY } from '../../data/frameworks/frameworkRegistry';
import { RESPONSIBILITY_LABELS } from '../../data/objectiveResponsibility';
import { responsibilityChip } from '../../data/objectiveResponsibilityView';
import {
  CONTROLS_PER_PAGE,
  CRM_FRAMEWORK_LABELS,
  IMPORT_TEXT,
  REVIEW_FILTER_ORDER,
  SKIP_REASON_LABELS,
  acceptedAnnouncement,
  clientFileError,
  deleteImportConfirmText,
  filterOptionLabel,
  filterSuggestions,
  importErrorMessage,
  rejectedAnnouncement,
  replaceConfirmText,
  reviewCounts,
  shownText,
  skippedSummary,
  unsupportedFrameworkText,
  uploadResultLine,
  type ReviewFilter,
} from '../../data/responsibilityImport/importView';
import { isCrmImportFramework, MAX_CRM_ROWS, type CrmSkippedRow, type ResponsibilityImport, type ResponsibilitySuggestionView } from '../../types/responsibilityImport';

type View = 'list' | 'review';
type Busy = null | 'upload' | 'load' | { kind: 'accept' | 'reject' | 'delete'; id: string };

const secondaryButton = 'px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500';
const primaryButton = 'btn-primary px-3 py-1.5 rounded-xl text-xs flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed';
const confirmButton = 'px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 disabled:opacity-50';
const fieldClass = 'bg-slate-800/80 border border-slate-700 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-cyan-500';
const headingClass = 'text-sm font-semibold text-white focus:outline-none';
const noteClass = 'flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900/60 p-3 text-xs text-slate-300';
const smallButton = 'px-2.5 py-1 rounded-lg text-xs font-semibold disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500';
const pillTone = { amber: 'bg-amber-500/15 border-amber-500/30 text-amber-300', emerald: 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300', slate: 'bg-slate-800 border-slate-700 text-slate-300' } as const;
// the same colours as the committed chip of the responsibility control (a suggestion is dashed instead of solid)
const CHIP_TONE = {
  own: 'border-slate-700 bg-slate-800 text-slate-200',
  provider: 'border-indigo-500/40 bg-indigo-500/10 text-indigo-200',
  hint: 'border-dashed border-amber-500/40 text-amber-200',
} as const;

interface ResponsibilityImportDialogProps {
  vendor: { id: string; name: string };
  /** Vendor id to name, from the register: only used to show a provider (never sent, stored or logged). */
  providerNames: Record<string, string>;
  onClose: () => void;
}

const dateOf = (iso: string): string => iso.slice(0, 10);

/**
 * Import a provider's responsibility matrix (CSV) as suggested objective labels (#334): choose a file, read the suggestions, accept or reject each one.
 * Accepting sets a label only (the status never changes). The file is sent to the server and dropped: nothing of it, no file name, no cell and no provider
 * name is kept in the browser, written to a log or put in an error message (every message is fixed text).
 */
export const ResponsibilityImportDialog: React.FC<ResponsibilityImportDialogProps> = ({ vendor, providerNames, onClose }) => {
  const { currentTenant, activeProgram, activeFramework, canEdit, refreshLiveData } = useTenant();
  const tenantId = currentTenant.id;
  const programId = activeProgram?.id ?? null;
  const archived = Boolean(activeProgram?.archived);
  const supported = isCrmImportFramework(activeFramework);
  const writer = canEdit && !archived;
  const frameworkLabel = CRM_FRAMEWORK_LABELS[activeFramework] ?? FRAMEWORK_REGISTRY[activeFramework]?.name ?? activeFramework;

  const [view, setView] = useState<View>('list');
  const [imports, setImports] = useState<ResponsibilityImport[] | null>(null);
  const [listStatus, setListStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [openImport, setOpenImport] = useState<ResponsibilityImport | null>(null);
  const [suggestions, setSuggestions] = useState<ResponsibilitySuggestionView[]>([]);
  const [reviewStatus, setReviewStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [uploadResult, setUploadResult] = useState<{ importId: string; skipped: CrmSkippedRow[] } | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const [fileError, setFileError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [filter, setFilter] = useState<ReviewFilter>('PENDING');
  const [query, setQuery] = useState('');
  const [pages, setPages] = useState(1);
  const [confirmReplace, setConfirmReplace] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null);

  const mounted = useRef(true);
  const seq = useRef(0);
  const openedOn = useRef(`${tenantId}|${programId}`);
  const acceptedThisSession = useRef(0);
  const focusNext = useRef<string | null>(null);
  const uploadHeadingRef = useRef<HTMLHeadingElement>(null);
  const earlierHeadingRef = useRef<HTMLHeadingElement>(null);
  const resultHeadingRef = useRef<HTMLHeadingElement>(null);
  const reviewHeadingRef = useRef<HTMLHeadingElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const filterRef = useRef<HTMLSelectElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const reviewButtons = useRef(new Map<string, HTMLButtonElement>());
  const deleteButtons = useRef(new Map<string, HTMLButtonElement>());
  const decisionButtons = useRef(new Map<string, HTMLButtonElement>());
  const showId = useId();
  const fileId = useId();
  const fileErrId = useId();
  const captionId = useId();
  const baseId = useId();

  const examples = useMemo(() => {
    const first = getFrameworkControls(activeFramework)[0];
    if (!first) return { control: '', letter: '', objectiveId: '' };
    const o = getControlObjectives(first.id, undefined, undefined, undefined, activeFramework)[0];
    return { control: cmmcDisplayId(first.id, activeFramework), letter: o?.letter ?? '', objectiveId: o ? cmmcGuideObjectiveId(o.id, activeFramework) : '' };
  }, [activeFramework]);

  const providerText = (id: string | null): string => (id ? providerNames[id] ?? IMPORT_TEXT.removedProvider : IMPORT_TEXT.removedProvider);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // Another organization or program: the dialog (and anything it has read) is closed
  useEffect(() => {
    // compared with the ids the dialog opened on (not a "first run" flag: React's development double-run of effects would close it at once)
    if (openedOn.current === `${tenantId}|${programId}`) return;
    seq.current += 1;
    onClose();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId, programId]);

  const loadList = async (): Promise<void> => {
    const request = ++seq.current;
    setListStatus('loading');
    try {
      const next = await ApiClient.listResponsibilityImports(tenantId, programId);
      if (!mounted.current || request !== seq.current) return;
      setImports(next);
      setListStatus('ready');
    } catch {
      if (!mounted.current || request !== seq.current) return;
      setListStatus('error');
    }
  };

  useEffect(() => {
    void loadList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The first section heading takes focus when the dialog opens and when the list comes back
  useEffect(() => {
    if (view !== 'list') return;
    const raf = requestAnimationFrame(() => (uploadHeadingRef.current ?? earlierHeadingRef.current)?.focus());
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // After a decision: focus moves to the next pending row (or to "Show more" / the filter)
  useEffect(() => {
    const target = focusNext.current;
    if (!target) return;
    focusNext.current = null;
    const el = target === '@more' ? moreRef.current : target === '@filter' ? filterRef.current : decisionButtons.current.get(target) ?? filterRef.current;
    el?.focus();
  }, [suggestions, pages]);

  if (!activeProgram) return null;

  const requestClose = (): void => {
    if (acceptedThisSession.current > 0) void refreshLiveData().catch(() => undefined);
    onClose();
  };

  const openReview = async (id: string, fromUpload: CrmSkippedRow[] | null): Promise<void> => {
    const request = ++seq.current;
    setView('review');
    setReviewStatus('loading');
    setDialogError(null);
    setRowError(null);
    setConfirmReplace(null);
    setFilter('PENDING');
    setQuery('');
    setPages(1);
    setUploadResult(fromUpload ? { importId: id, skipped: fromUpload } : null);
    try {
      const data = await ApiClient.getResponsibilityImport(tenantId, id, activeProgram.id);
      if (!mounted.current || request !== seq.current) return;
      setOpenImport(data.import);
      setSuggestions(data.suggestions);
      setReviewStatus('ready');
      requestAnimationFrame(() => (fromUpload ? resultHeadingRef.current : reviewHeadingRef.current)?.focus());
    } catch {
      if (!mounted.current || request !== seq.current) return;
      setOpenImport((imports ?? []).find((i) => i.id === id) ?? null);
      setReviewStatus('error');
    }
  };

  /** The review reads the server again (after a refused decision), keeping the filter and the page. */
  const reloadReview = async (id: string): Promise<void> => {
    try {
      const data = await ApiClient.getResponsibilityImport(tenantId, id, activeProgram.id);
      if (!mounted.current) return;
      setOpenImport(data.import);
      setSuggestions(data.suggestions);
    } catch {
      /* the row keeps its own message */
    }
  };

  const backToList = (): void => {
    const id = openImport?.id ?? null;
    setView('list');
    setUploadResult(null);
    setDialogError(null);
    setRowError(null);
    setConfirmReplace(null);
    void loadList();
    requestAnimationFrame(() => {
      const back = id ? reviewButtons.current.get(id) : undefined;
      if (back) back.focus();
      else (uploadHeadingRef.current ?? earlierHeadingRef.current)?.focus();
    });
  };

  const chooseFile = (e: React.ChangeEvent<HTMLInputElement>): void => {
    const f = e.target.files?.[0] ?? null;
    setFile(f);
    setFileError(f ? clientFileError(f.size) : null);
  };

  const upload = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!file || busy !== null || !writer) return;
    const problem = clientFileError(file.size);
    if (problem) {
      setFileError(problem);
      fileInputRef.current?.focus();
      return;
    }
    const request = ++seq.current;
    setBusy('upload');
    setDialogError(null);
    setFileError(null);
    try {
      const text = await file.text();
      const created = await ApiClient.createResponsibilityImport(tenantId, text, vendor.id, activeProgram.id);
      if (!mounted.current || request !== seq.current) return;
      setFile(null);
      setFileKey((k) => k + 1);
      setAnnouncement(uploadResultLine(created.import));
      setImports((list) => [created.import, ...(list ?? [])]);
      setBusy(null);
      await openReview(created.import.id, created.skipped);
    } catch (err: unknown) {
      if (!mounted.current || request !== seq.current) return;
      setDialogError(importErrorMessage(err, 'upload'));
      setBusy(null);
    }
  };

  const doDelete = async (imp: ResponsibilityImport): Promise<void> => {
    if (busy !== null) return;
    setBusy({ kind: 'delete', id: imp.id });
    setDeleteError(null);
    try {
      await ApiClient.deleteResponsibilityImport(tenantId, imp.id, activeProgram.id);
      if (!mounted.current) return;
      setPendingDelete(null);
      setImports((list) => (list ?? []).filter((i) => i.id !== imp.id));
      setAnnouncement('Import deleted. Labels already accepted stay.');
      requestAnimationFrame(() => earlierHeadingRef.current?.focus());
    } catch (err: unknown) {
      if (!mounted.current) return;
      setDeleteError(importErrorMessage(err, 'delete'));
      if ((err as { status?: unknown } | null)?.status === 404) {
        setPendingDelete(null);
        void loadList();
      }
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  const cancelDelete = (id: string): void => {
    setPendingDelete(null);
    setDeleteError(null);
    requestAnimationFrame(() => deleteButtons.current.get(id)?.focus());
  };

  const groups = filterSuggestions(suggestions, filter, query, activeFramework);
  const counts = reviewCounts(suggestions);
  const visibleGroups = groups.slice(0, pages * CONTROLS_PER_PAGE);
  const visibleRows = visibleGroups.flatMap((g) => g.rows);
  const shownSuggestions = groups.reduce((n, g) => n + g.rows.length, 0);
  const hiddenControls = groups.length - visibleGroups.length;

  /** The pending suggestion after `id` in the order shown (or the one before it), so focus does not fall to the page when a row leaves the filter. */
  const nextPendingAfter = (id: string): string | null => {
    const at = visibleRows.findIndex((r) => r.id === id);
    const after = visibleRows.slice(at + 1).find((r) => r.reviewState === 'PENDING' && r.id !== id);
    const before = visibleRows.slice(0, Math.max(at, 0)).find((r) => r.reviewState === 'PENDING' && r.id !== id);
    return (after ?? before)?.id ?? null;
  };

  const decide = async (s: ResponsibilitySuggestionView, kind: 'accept' | 'reject', replace: boolean): Promise<void> => {
    if (busy !== null || !openImport || !writer) return;
    const next = nextPendingAfter(s.id);
    const displayId = cmmcGuideObjectiveId(s.objectiveId, activeFramework);
    setBusy({ kind, id: s.id });
    setRowError(null);
    try {
      const decided =
        kind === 'accept'
          ? await ApiClient.acceptResponsibilitySuggestion(tenantId, openImport.id, s.id, replace, activeProgram.id)
          : await ApiClient.rejectResponsibilitySuggestion(tenantId, openImport.id, s.id, activeProgram.id);
      if (!mounted.current) return;
      const pendingAfter = counts.pending - 1;
      if (kind === 'accept') acceptedThisSession.current += 1;
      setConfirmReplace(null);
      focusNext.current = next ?? (hiddenControls > 0 ? '@more' : '@filter');
      setSuggestions((list) =>
        list.map((x) =>
          x.id === s.id
            ? { ...x, ...decided, conflict: false, current: kind === 'accept' ? { responsibility: s.responsibility, providerVendorId: s.providerVendorId && providerNames[s.providerVendorId] ? s.providerVendorId : null } : x.current }
            : x
        )
      );
      setAnnouncement(
        kind === 'accept'
          ? acceptedAnnouncement(displayId, RESPONSIBILITY_LABELS[s.responsibility], s.providerVendorId ? providerNames[s.providerVendorId] ?? null : null, pendingAfter)
          : rejectedAnnouncement(displayId, pendingAfter)
      );
    } catch (err: unknown) {
      if (!mounted.current) return;
      const reason = (err as { reason?: unknown } | null)?.reason;
      const status = (err as { status?: unknown } | null)?.status;
      setRowError({ id: s.id, message: importErrorMessage(err, kind, displayId) });
      if (reason === 'label_conflict') {
        focusNext.current = s.id;
        await reloadReview(openImport.id);
      } else if (status === 404 || reason === 'suggestion_already_decided') {
        await reloadReview(openImport.id);
      } else {
        decisionButtons.current.get(s.id)?.focus();
      }
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  const importName = (imp: ResponsibilityImport): string => `${dateOf(imp.createdAt)} from ${providerText(imp.providerVendorId)}`;
  const isBusyOn = (kind: 'accept' | 'reject' | 'delete', id: string): boolean => typeof busy === 'object' && busy !== null && busy.kind === kind && busy.id === id;
  const busyRequest = busy !== null && busy !== 'load';
  const colCount = writer ? 6 : 5;

  const skipped = uploadResult ? skippedSummary(uploadResult.skipped) : [];

  return (
    <DialogOverlay onClose={busy === 'upload' ? undefined : requestClose} className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-950/80 backdrop-blur-sm animate-fadeIn">
      <div aria-hidden="true" className="absolute inset-0" onClick={busy === 'upload' ? undefined : requestClose} />
      <div className="relative w-full max-w-5xl rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl p-4 sm:p-6 text-slate-100 z-10 space-y-4 max-h-[90vh] overflow-y-auto" aria-busy={busy !== null}>
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-800">
          <div className="flex items-start gap-2.5">
            <div className="p-2 rounded-xl bg-cyan-500/15 border border-cyan-500/30 text-cyan-400">
              <FileUp className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <DialogTitle as="h2" className="text-base font-bold text-white">{`Responsibility matrix: ${vendor.name}`}</DialogTitle>
              <p className="text-xs text-slate-400 mt-0.5">{`Into "${activeProgram.name}" (${frameworkLabel}). Each row becomes a suggestion for one objective. Nothing changes until you accept it.`}</p>
            </div>
          </div>
          <button type="button" onClick={requestClose} disabled={busy === 'upload'} aria-label="Close"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors disabled:opacity-50">
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <p role="status" aria-live="polite" className="sr-only">{announcement}</p>
        <ErrorNotice message={dialogError} />

        {view === 'list' ? (
          <>
            {writer && supported ? (
              <form onSubmit={(e) => void upload(e)} className="space-y-3 rounded-xl border border-slate-800 p-3 sm:p-4">
                <h3 ref={uploadHeadingRef} tabIndex={-1} className={headingClass}>Import a CSV file</h3>
                <p className="text-xs text-slate-300">{`One file per provider. Every row of this file is read as ${vendor.name}'s responsibility.`}</p>
                <div className="text-xs text-slate-300">
                  <p className="font-semibold text-slate-200">Columns read (header names, any order):</p>
                  <ul className="mt-1 space-y-1 list-disc pl-5">
                    <li><code className="font-mono text-cyan-300">control_id</code> (or <code className="font-mono text-cyan-300">control</code>, <code className="font-mono text-cyan-300">requirement</code>, <code className="font-mono text-cyan-300">practice</code>): required, for example {examples.control}.</li>
                    <li>
                      <code className="font-mono text-cyan-300">objective</code> (or <code className="font-mono text-cyan-300">objective_letter</code>): optional, for example {examples.letter}. Leave it empty to cover every objective of the control.
                      Or <code className="font-mono text-cyan-300">objective_id</code>, the full objective id, for example {examples.objectiveId}.
                    </li>
                    <li><code className="font-mono text-cyan-300">responsibility</code> (or <code className="font-mono text-cyan-300">responsibility_type</code>): required. Shared or Hybrid; Inherited, Provider or CSP. Own, Customer or Organization rows are skipped: an import never sets Own.</li>
                  </ul>
                </div>
                <p role="note" className="flex items-start gap-2 rounded-xl border border-slate-700 bg-slate-900/60 p-3 text-xs text-slate-300">
                  <Lock className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                  <span>{IMPORT_TEXT.privacy}</span>
                </p>
                <div>
                  <label htmlFor={fileId} className="block text-xs font-medium text-slate-300 mb-1">{`CSV file (at most 1 MiB and ${MAX_CRM_ROWS.toLocaleString('en-US')} rows)`}</label>
                  <input
                    id={fileId}
                    key={fileKey}
                    ref={fileInputRef}
                    type="file"
                    accept=".csv,text/csv"
                    onChange={chooseFile}
                    aria-invalid={fileError ? true : undefined}
                    aria-describedby={fileError ? fileErrId : undefined}
                    disabled={busy !== null}
                    className="block w-full text-xs text-slate-300 file:mr-3 file:px-3 file:py-1.5 file:rounded-lg file:border file:border-slate-700 file:bg-slate-800 file:text-slate-200 file:text-xs"
                  />
                  <div id={fileErrId}><ErrorNotice message={fileError} className="mt-2" /></div>
                </div>
                <div className="flex justify-end">
                  <button type="submit" disabled={!file || busy !== null || Boolean(fileError)} className={primaryButton}>
                    {busy === 'upload' && <Loader2 className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />}
                    <span>{busy === 'upload' ? 'Reading the file…' : 'Read the file and stage suggestions'}</span>
                  </button>
                </div>
              </form>
            ) : !canEdit ? (
              <div role="status" className={noteClass}>
                <Lock className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                <span>{IMPORT_TEXT.readOnlyRole}</span>
              </div>
            ) : archived ? (
              <div role="status" className={noteClass}>
                <Lock className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                <span>{IMPORT_TEXT.archived}</span>
              </div>
            ) : (
              <div role="status" className={noteClass}>
                <Lock className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                <span>{unsupportedFrameworkText(activeProgram.name, frameworkLabel)}</span>
              </div>
            )}

            <section aria-labelledby={`${baseId}-earlier`} className="space-y-2">
              <h3 id={`${baseId}-earlier`} ref={earlierHeadingRef} tabIndex={-1} className={headingClass}>Earlier imports</h3>
              {listStatus === 'loading' ? (
                <p role="status" className="text-xs text-slate-400">Loading earlier imports…</p>
              ) : listStatus === 'error' ? (
                <div className="flex items-center justify-between gap-3">
                  <ErrorNotice message={importErrorMessage(null, 'load')} className="flex-1" />
                  <button type="button" onClick={() => void loadList()} className={secondaryButton}>Retry</button>
                </div>
              ) : (imports ?? []).length === 0 ? (
                <p className="rounded-xl border border-dashed border-slate-700 p-3 text-xs text-slate-400">No responsibility matrix has been imported into this program yet.</p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950/60">
                  <table className="w-full min-w-[40rem] text-left text-xs border-collapse">
                    <caption className="sr-only">{`Responsibility matrix imports in ${activeProgram.name}`}</caption>
                    <thead>
                      <tr className="border-b border-slate-800 bg-slate-900/80 text-slate-400 font-semibold">
                        <th scope="col" className="py-2.5 px-3">Imported</th>
                        <th scope="col" className="py-2.5 px-3">By</th>
                        <th scope="col" className="py-2.5 px-3">Provider</th>
                        <th scope="col" className="py-2.5 px-3 text-right">Rows read</th>
                        <th scope="col" className="py-2.5 px-3 text-right">Suggestions</th>
                        <th scope="col" className="py-2.5 px-3 text-right">Skipped</th>
                        <th scope="col" className="py-2.5 px-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {(imports ?? []).map((imp) => (
                        <React.Fragment key={imp.id}>
                          <tr className={imp.providerVendorId === vendor.id ? 'bg-cyan-500/5' : undefined}>
                            <th scope="row" className="py-2.5 px-3 font-mono text-slate-200 text-left">{dateOf(imp.createdAt)}</th>
                            <td className="py-2.5 px-3 text-slate-300">{imp.createdBy}</td>
                            <td className="py-2.5 px-3 text-slate-300">{providerText(imp.providerVendorId)}</td>
                            <td className="py-2.5 px-3 text-right font-mono text-slate-300">{imp.rowCount}</td>
                            <td className="py-2.5 px-3 text-right font-mono text-slate-300">{imp.stagedCount}</td>
                            <td className="py-2.5 px-3 text-right font-mono text-slate-300">{imp.skippedCount}</td>
                            <td className="py-2.5 px-3 text-right">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={busyRequest}
                                  ref={(el) => {
                                    if (el) reviewButtons.current.set(imp.id, el);
                                    else reviewButtons.current.delete(imp.id);
                                  }}
                                  onClick={() => void openReview(imp.id, null)}
                                  aria-label={`${writer ? 'Review' : 'View'} the import of ${importName(imp)}`}
                                  className={secondaryButton}
                                >
                                  {writer ? 'Review' : 'View'}
                                </button>
                                {writer && (
                                  <button
                                    type="button"
                                    disabled={busyRequest}
                                    ref={(el) => {
                                      if (el) deleteButtons.current.set(imp.id, el);
                                      else deleteButtons.current.delete(imp.id);
                                    }}
                                    aria-label={`Delete the import of ${importName(imp)}`}
                                    aria-expanded={pendingDelete === imp.id}
                                    aria-controls={pendingDelete === imp.id ? `${baseId}-delete-${imp.id}` : undefined}
                                    onClick={() => { setDeleteError(null); setPendingDelete(imp.id); }}
                                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-slate-800 transition-colors disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                          {pendingDelete === imp.id && (
                            <tr id={`${baseId}-delete-${imp.id}`} className="bg-slate-900/70">
                              <td colSpan={7} className="py-3 px-3">
                                <div
                                  role="group"
                                  aria-label="Delete this import?"
                                  className="flex flex-wrap items-center gap-3 text-xs"
                                  onKeyDown={(e) => {
                                    if (e.key === 'Escape') {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      cancelDelete(imp.id);
                                    }
                                  }}
                                >
                                  <p className="flex-1 min-w-[16rem] text-slate-200">{deleteImportConfirmText(dateOf(imp.createdAt), imp.stagedCount)}</p>
                                  <button type="button" autoFocus disabled={busyRequest} onClick={() => void doDelete(imp)} className="btn-danger px-3 py-1 rounded-lg text-xs disabled:opacity-50">
                                    {isBusyOn('delete', imp.id) ? 'Deleting…' : 'Delete import'}
                                  </button>
                                  <button type="button" disabled={busyRequest} onClick={() => cancelDelete(imp.id)} className={confirmButton}>Cancel</button>
                                  <ErrorNotice message={deleteError} className="basis-full" />
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        ) : (
          <>
            <div>
              <button type="button" onClick={backToList} className={secondaryButton}>Back to imports</button>
            </div>

            {uploadResult && openImport && openImport.id === uploadResult.importId && (
              <section aria-labelledby={`${baseId}-result`} className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 space-y-2 text-xs">
                <h3 id={`${baseId}-result`} ref={resultHeadingRef} tabIndex={-1} className={headingClass}>File read</h3>
                <p className="text-slate-200">{uploadResultLine(openImport)}</p>
                {skipped.length > 0 && (
                  <details open={uploadResult.skipped.length <= 20}>
                    <summary className="cursor-pointer font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 rounded">Skipped rows by reason</summary>
                    <ul className="mt-1 space-y-1">
                      {skipped.map((r) => (
                        <li key={r.reason} className="text-slate-300">{`${SKIP_REASON_LABELS[r.reason]} (${r.count}): ${r.count === 1 ? 'line' : 'lines'} ${r.lines}`}</li>
                      ))}
                    </ul>
                  </details>
                )}
                {skipped.length > 0 && <p className="text-slate-400">{IMPORT_TEXT.skippedOnce}</p>}
              </section>
            )}

            {!(uploadResult && openImport && openImport.id === uploadResult.importId) && openImport && (
              <div className="space-y-1">
                <h3 ref={reviewHeadingRef} tabIndex={-1} className={headingClass}>{`Import of ${importName(openImport)}`}</h3>
                <p className="text-xs text-slate-400">{`${openImport.rowCount} rows read, ${openImport.stagedCount} suggestions, ${openImport.skippedCount} skipped.`}</p>
              </div>
            )}

            <p role="note" className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{IMPORT_TEXT.untrusted}</span>
            </p>

            {reviewStatus === 'loading' ? (
              <p role="status" className="text-xs text-slate-400">Loading the suggestions…</p>
            ) : reviewStatus === 'error' ? (
              <div className="flex items-center justify-between gap-3">
                <ErrorNotice message="The suggestions could not be loaded." className="flex-1" />
                <button type="button" onClick={() => (openImport ? void openReview(openImport.id, null) : backToList())} className={secondaryButton}>Retry</button>
              </div>
            ) : suggestions.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-700 p-3 text-xs text-slate-400">{IMPORT_TEXT.noSuggestions}</p>
            ) : (
              <>
                <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-3">
                  <div className="flex items-center gap-2">
                    <label htmlFor={showId} className="text-xs font-medium text-slate-300">Show</label>
                    <select id={showId} ref={filterRef} value={filter} onChange={(e) => { setFilter(e.target.value as ReviewFilter); setPages(1); }} className={fieldClass}>
                      {REVIEW_FILTER_ORDER.map((f) => (
                        <option key={f} value={f}>{filterOptionLabel(f, counts)}</option>
                      ))}
                    </select>
                  </div>
                  <input
                    type="search"
                    aria-label="Find a control"
                    placeholder="Find by control or objective ID…"
                    value={query}
                    onChange={(e) => { setQuery(e.target.value); setPages(1); }}
                    className={`${fieldClass} flex-1 min-w-[14rem]`}
                  />
                  <p aria-live="polite" className="text-xs text-slate-400">{shownText(visibleGroups.length, groups.length, shownSuggestions, counts.all)}</p>
                </div>

                {counts.pending === 0 && <p className="text-xs text-emerald-300">{IMPORT_TEXT.allDecided}</p>}

                {groups.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-700 p-3 text-xs text-slate-400">
                    {IMPORT_TEXT.noMatch}{' '}
                    {(filter !== 'ALL' || query !== '') && (
                      <button type="button" onClick={() => { setFilter('ALL'); setQuery(''); setPages(1); }} className="underline text-cyan-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 rounded">Show all</button>
                    )}
                  </p>
                ) : (
                  <div role="region" aria-labelledby={captionId} tabIndex={0} className="max-h-[50vh] overflow-auto rounded-xl border border-slate-800 bg-slate-950/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500">
                    <table className="w-full min-w-[46rem] text-left text-xs">
                      <caption id={captionId} className="sr-only">Suggested responsibility labels, grouped by control</caption>
                      <thead className="sticky top-0 z-10 bg-slate-950 text-slate-400 font-semibold">
                        <tr>
                          <th scope="col" className="py-2 px-3 sticky left-0 z-10 bg-slate-950">Objective</th>
                          <th scope="col" className="py-2 px-3">Suggested label</th>
                          <th scope="col" className="py-2 px-3">Provider</th>
                          <th scope="col" className="py-2 px-3">Current label</th>
                          <th scope="col" className="py-2 px-3">State</th>
                          {writer && <th scope="col" className="py-2 px-3">Decision</th>}
                        </tr>
                      </thead>
                      {visibleGroups.map((g) => (
                        <tbody key={g.controlId} className="divide-y divide-slate-800/60">
                          <tr>
                            <th scope="rowgroup" colSpan={colCount} className="py-2 px-3 bg-slate-900/80 font-mono font-bold text-cyan-300 text-left">
                              {cmmcDisplayId(g.controlId, activeFramework)}{' '}
                              <span className="font-sans font-normal text-slate-400">{`${g.pending} pending of ${g.total}`}</span>
                            </th>
                          </tr>
                          {g.rows.map((s) => {
                            const shownId = cmmcGuideObjectiveId(s.objectiveId, activeFramework);
                            const chip = responsibilityChip({ responsibility: s.current?.responsibility ?? 'OWN', providerVendorId: s.current?.providerVendorId ?? null }, providerNames, 'ready');
                            const decidable = writer && s.reviewState === 'PENDING';
                            return (
                              <React.Fragment key={s.id}>
                                <tr data-suggestion-id={s.id}>
                                  <th scope="row" className="py-2 px-3 sticky left-0 z-[5] bg-slate-950 text-left align-top">
                                    <span className="font-mono text-slate-200" title={shownId !== s.objectiveId ? `Stored as ${s.objectiveId}` : undefined}>{shownId}</span>
                                    <span className="block text-slate-500 font-normal">{`line ${s.sourceLine}`}</span>
                                  </th>
                                  <td className="py-2 px-3 align-top">
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-dashed border-indigo-500/40 bg-indigo-500/5 text-indigo-200">
                                      <span className="sr-only">Suggested: </span>
                                      {RESPONSIBILITY_LABELS[s.responsibility]}
                                    </span>
                                  </td>
                                  <td className="py-2 px-3 align-top text-slate-300">{providerText(s.providerVendorId)}</td>
                                  <td className="py-2 px-3 align-top">
                                    <span className={`inline-flex px-2 py-0.5 rounded-lg border ${CHIP_TONE[chip.tone]}`}>{chip.text}</span>
                                  </td>
                                  <td className="py-2 px-3 align-top">
                                    {s.reviewState === 'PENDING' && s.conflict ? (
                                      <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border text-[11px] font-semibold ${pillTone.amber}`}>
                                        <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                                        Different label set
                                        <span className="sr-only">. This objective already has a different Shared or Inherited label.</span>
                                      </span>
                                    ) : s.reviewState === 'PENDING' ? (
                                      <span className={`inline-flex px-1.5 py-0.5 rounded-full border text-[11px] font-semibold ${pillTone.slate}`}>Pending</span>
                                    ) : (
                                      <>
                                        <span className={`inline-flex px-1.5 py-0.5 rounded-full border text-[11px] font-semibold ${s.reviewState === 'ACCEPTED' ? pillTone.emerald : pillTone.slate}`}>{s.reviewState === 'ACCEPTED' ? 'Accepted' : 'Rejected'}</span>
                                        <span className="block text-[11px] text-slate-400 mt-0.5">{`by ${s.reviewedBy ?? 'a reviewer'}${s.reviewedAt ? `, ${dateOf(s.reviewedAt)}` : ''}`}</span>
                                      </>
                                    )}
                                  </td>
                                  {writer && (
                                    <td className="py-2 px-3 align-top">
                                      {decidable && (
                                        <div className="flex flex-wrap gap-1.5">
                                          {s.conflict ? (
                                            <button
                                              type="button"
                                              disabled={busyRequest}
                                              ref={(el) => {
                                                if (el) decisionButtons.current.set(s.id, el);
                                                else decisionButtons.current.delete(s.id);
                                              }}
                                              onClick={() => setConfirmReplace(s.id)}
                                              aria-label={`Accept and replace the label for objective ${shownId}`}
                                              className={`${smallButton} border border-amber-500/40 bg-amber-500/10 text-amber-200`}
                                            >
                                              Accept and replace
                                            </button>
                                          ) : (
                                            <button
                                              type="button"
                                              disabled={busyRequest}
                                              ref={(el) => {
                                                if (el) decisionButtons.current.set(s.id, el);
                                                else decisionButtons.current.delete(s.id);
                                              }}
                                              onClick={() => void decide(s, 'accept', false)}
                                              aria-label={`Accept the suggestion for objective ${shownId}`}
                                              className={`${smallButton} btn-primary`}
                                            >
                                              {isBusyOn('accept', s.id) ? <span className="inline-flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin motion-reduce:animate-none" aria-hidden="true" />Accepting…</span> : 'Accept'}
                                            </button>
                                          )}
                                          <button
                                            type="button"
                                            disabled={busyRequest}
                                            onClick={() => void decide(s, 'reject', false)}
                                            aria-label={`Reject the suggestion for objective ${shownId}`}
                                            className={`${smallButton} bg-slate-800 border border-slate-700 text-slate-200`}
                                          >
                                            {isBusyOn('reject', s.id) ? <span className="inline-flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin motion-reduce:animate-none" aria-hidden="true" />Rejecting…</span> : 'Reject'}
                                          </button>
                                        </div>
                                      )}
                                    </td>
                                  )}
                                </tr>
                                {confirmReplace === s.id && decidable && (
                                  <tr className="bg-slate-900/70">
                                    <td colSpan={colCount} className="py-3 px-3">
                                      <div
                                        role="group"
                                        aria-label="Replace this label?"
                                        className="flex flex-wrap items-center gap-3 text-xs"
                                        onKeyDown={(e) => {
                                          if (e.key === 'Escape') {
                                            e.preventDefault();
                                            e.stopPropagation();
                                            setConfirmReplace(null);
                                            requestAnimationFrame(() => decisionButtons.current.get(s.id)?.focus());
                                          }
                                        }}
                                      >
                                        <p className="flex-1 min-w-[16rem] text-slate-200">{replaceConfirmText(shownId, RESPONSIBILITY_LABELS[s.current?.responsibility ?? 'OWN'], RESPONSIBILITY_LABELS[s.responsibility])}</p>
                                        <button type="button" autoFocus disabled={busyRequest} onClick={() => void decide(s, 'accept', true)} className="btn-danger px-3 py-1 rounded-lg text-xs disabled:opacity-50">
                                          {isBusyOn('accept', s.id) ? 'Replacing…' : 'Replace label'}
                                        </button>
                                        <button type="button" disabled={busyRequest} onClick={() => { setConfirmReplace(null); requestAnimationFrame(() => decisionButtons.current.get(s.id)?.focus()); }} className={confirmButton}>Cancel</button>
                                      </div>
                                    </td>
                                  </tr>
                                )}
                                {rowError?.id === s.id && (
                                  <tr>
                                    <td colSpan={colCount} className="py-2 px-3"><ErrorNotice message={rowError.message} /></td>
                                  </tr>
                                )}
                              </React.Fragment>
                            );
                          })}
                        </tbody>
                      ))}
                    </table>
                  </div>
                )}

                {hiddenControls > 0 && (
                  <div className="flex flex-col items-center gap-1 py-2" role="status">
                    <p className="text-xs text-slate-400">{`${visibleGroups.length} of ${groups.length} controls shown.`}</p>
                    <button type="button" ref={moreRef} onClick={() => setPages((p) => p + 1)} className="btn-secondary text-xs px-3.5 py-2">{`Show ${Math.min(CONTROLS_PER_PAGE, hiddenControls)} more controls`}</button>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>
    </DialogOverlay>
  );
};

export default ResponsibilityImportDialog;
