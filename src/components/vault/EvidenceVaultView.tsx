import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  Paperclip,
  Upload,
  Search,
  Eye,
  Download,
  Trash2,
  FileText,
  FileImage,
  FileCode,
  File,
  HardDrive,
  Building,
  Lock,
  Copy,
  Check,
} from 'lucide-react';
import { useAssessment } from '../../context/AssessmentContext';
import { useTenant } from '../../context/TenantContext';
import { FRAMEWORK_REGISTRY, findControlDefinition } from '../../data/frameworks';
import { withGuideTitle } from '../../data/cmmcGuide/guide';
import { cmmcDisplayId } from '../../data/cmmcGuide/displayId';
import { EvidenceItem } from '../../types/cmmc';
import { EvidenceVault } from '../../services/evidenceVault';
import { evidenceCoverage } from '../../data/evidenceCoverage';
import { EVIDENCE_RECORD_TEXT, distinctEvidenceFiles, evidenceHashSummary, evidenceStorageBadge, evidenceStorageLine, evidenceUploadFailedText, evidenceUploadingText, inheritedCopyNote, isInheritedEvidenceCopy, recordedSha256, sourceEvidenceId } from '../../data/evidenceRecordView';
import { ApiClient } from '../../services/apiClient';
import { ConfirmDeleteEvidenceDialog } from '../common/ConfirmDeleteEvidenceDialog';
import { EvidenceFileCheck } from '../common/EvidenceFileCheck';
import { ConfirmDiscardLocalCopyDialog } from './ConfirmDiscardLocalCopyDialog';
import { ErrorNotice } from '../common/ErrorNotice';
import { useLocalEvidenceCopies } from '../../hooks/useLocalEvidenceCopies';
import { programScopeKey } from '../../data/programSync';
import type { LocalEvidenceCopy } from '../../services/localEvidenceCopies';

import { copyText, COPY_FAILED_MESSAGE } from '../../utils/clipboard';
export const EvidenceVaultView: React.FC = () => {
  const {
    state,
    frameworkControls,
    uploadEvidence,
    removeEvidence,
    setPreviewEvidence,
    setSelectedControlId,
  } = useAssessment();

  const { currentTenant, canEdit, activeFramework, activeProgram } = useTenant();

  const currentFrameworkDef = useMemo(() => {
    return FRAMEWORK_REGISTRY[activeFramework] || FRAMEWORK_REGISTRY.CMMC_L1;
  }, [activeFramework]);

  const availableDomains = useMemo(() => {
    return Object.values(currentFrameworkDef.domains || {});
  }, [currentFrameworkDef]);

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedDomain, setSelectedDomain] = useState<string>('ALL');
  const [targetControlId, setTargetControlId] = useState<string>(() => frameworkControls[0]?.id || '');
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [hashMismatchScope, setHashMismatchScope] = useState<string | null>(null);
  const [uploadFailure, setUploadFailure] = useState<{ scope: string; message: string } | null>(null);
  const [downloadFailure, setDownloadFailure] = useState<{ id: string; message: string } | null>(null);
  const uploadScope = programScopeKey(currentTenant.id, activeProgram?.id);
  const [copiedHash, setCopiedHash] = useState<string | null>(null);
  const [copyFailedKey, setCopyFailedKey] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [pendingDelete, setPendingDelete] = useState<EvidenceItem | null>(null);

  const local = useLocalEvidenceCopies();
  const [pendingDiscard, setPendingDiscard] = useState<LocalEvidenceCopy | null>(null);
  const [controlChoice, setControlChoice] = useState<Record<string, string>>({});
  const [localMessage, setLocalMessage] = useState<string | null>(null);
  const programLabel = activeProgram?.name ?? 'the default program';

  // A tenant or program switch closes a pending confirmation: it named another boundary's file
  useEffect(() => { setPendingDelete(null); setPendingDiscard(null); setLocalMessage(null); setDownloadFailure(null); }, [currentTenant.id, activeProgram?.id]);

  const handleUploadLocal = async (copy: LocalEvidenceCopy, controlId: string) => {
    setLocalMessage(null);
    const result = await local.upload(copy, controlId);
    if (result.status === 'moved') setLocalMessage('Uploaded to the server and removed from this browser.');
    else if (result.status === 'uploadedUnverified') setLocalMessage('Uploaded. The server copy could not be checked against this one yet, so the browser copy is kept and checked again next time.');
    else if (result.status === 'needsControl') setLocalMessage('Choose a control first.');
    else if (result.status === 'missing') setLocalMessage('This file is no longer in this browser.');
    else setLocalMessage('Not uploaded. The file stays in this browser; try again.');
  };

  // Synchronize targetControlId when framework controls change
  useEffect(() => {
    if (frameworkControls.length > 0 && !frameworkControls.some(c => c.id === targetControlId)) {
      setTargetControlId(frameworkControls[0].id);
    }
  }, [frameworkControls, targetControlId]);

  // Storage calculation
  // A file uploaded to one control is copied to the controls it maps to in other frameworks: count and size each file once
  const distinctFiles = useMemo(() => distinctEvidenceFiles(state.evidenceIndex), [state.evidenceIndex]);
  const evidenceById = useMemo(() => new Map(state.evidenceIndex.map((e) => [e.id, e])), [state.evidenceIndex]);
  const totalBytes = useMemo(() => {
    return distinctFiles.reduce((acc, curr) => acc + curr.fileSize, 0);
  }, [distinctFiles]);

  // Only evidence on a control of this program counts, out of the program's own controls
  const coverage = useMemo(
    () => evidenceCoverage(state.evidenceIndex, frameworkControls.map((c) => c.id)),
    [state.evidenceIndex, frameworkControls]
  );

  // Pickers: controls grouped by domain in registry order; a control of an unknown domain goes under "Other"
  const controlGroups = useMemo(() => {
    const domains = currentFrameworkDef.domains || {};
    const groups: Array<{ key: string; label: string; controls: typeof frameworkControls }> = [];
    for (const [code, info] of Object.entries(domains)) {
      const controls = frameworkControls.filter((c) => c.domain === code);
      if (controls.length > 0) groups.push({ key: code, label: `${code} - ${info.name}`, controls });
    }
    const other = frameworkControls.filter((c) => !(c.domain in domains));
    if (other.length > 0) groups.push({ key: '__other', label: 'Other', controls: other });
    return groups;
  }, [frameworkControls, currentFrameworkDef]);

  const controlOptionGroups = controlGroups.map((g) => (
    <optgroup key={g.key} label={g.label}>
      {g.controls.map((c) => (
        <option key={c.id} value={c.id}>
          {cmmcDisplayId(c.id, activeFramework)} - {c.title}
        </option>
      ))}
    </optgroup>
  ));

  // Filtered evidence items
  const filteredItems = useMemo(() => {
    return state.evidenceIndex.filter((item) => {
      const ctrl = findControlDefinition(item.controlId);
      if (selectedDomain !== 'ALL' && ctrl && ctrl.domain !== selectedDomain) {
        return false;
      }
      if (searchQuery.trim() !== '') {
        const q = searchQuery.toLowerCase();
        const matchesName = item.name.toLowerCase().includes(q);
        const matchesCtrl = item.controlId.toLowerCase().includes(q) || cmmcDisplayId(item.controlId, activeFramework).toLowerCase().includes(q);
        const matchesDesc = (item.description || '').toLowerCase().includes(q);
        const matchesHash = (recordedSha256(item.fileHash) ?? '').toLowerCase().includes(q);
        if (!matchesName && !matchesCtrl && !matchesDesc && !matchesHash) {
          return false;
        }
      }
      return true;
    });
  }, [state.evidenceIndex, selectedDomain, searchQuery]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!canEdit) return; // the uploader is not rendered for a read-only role; the panel in its place says why
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;

    setIsUploading(true);
    setHashMismatchScope(null);
    setUploadFailure(null);
    // One file failing does not stop the others; the notice counts the failures and never names a file
    let failed = 0;
    for (const file of files) {
      try {
        const uploaded = await uploadEvidence(targetControlId, file);
        if (uploaded.hashMismatch === true) setHashMismatchScope(uploadScope);
      } catch {
        failed++;
      }
    }
    const message = evidenceUploadFailedText(failed, files.length);
    if (message) setUploadFailure({ scope: uploadScope, message });
    setIsUploading(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleDownloadFile = async (item: EvidenceItem) => {
    setDownloadFailure(null);
    let blob: Blob;
    if (currentTenant.serverBacked) {
      // The server is the only home of this file; an inherited row downloads the file it was inherited from
      try {
        blob = (await ApiClient.getEvidenceFileBlob(currentTenant.id, sourceEvidenceId(item.id), activeProgram?.id ?? null)).blob;
      } catch {
        setDownloadFailure({ id: item.id, message: EVIDENCE_RECORD_TEXT.downloadFailed });
        return;
      }
    } else {
      const fileData = await EvidenceVault.getFile(currentTenant.id, item.id);
      if (!fileData) {
        setDownloadFailure({ id: item.id, message: EVIDENCE_RECORD_TEXT.downloadNotInBrowser });
        return;
      }
      blob = fileData.blob;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = item.name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleCopyHash = (hash?: string) => {
    if (!hash) return;
    void copyText(hash).then((ok) => {
      if (!ok) { setCopyFailedKey(hash); return; }
      setCopyFailedKey(null);
      setCopiedHash(hash);
      setTimeout(() => setCopiedHash(null), 2000);
    });
  };

  const getFileIcon = (mimeType: string, filename: string) => {
    if (mimeType.includes('image') || filename.endsWith('.png') || filename.endsWith('.jpg') || filename.endsWith('.jpeg')) {
      return <FileImage className="w-5 h-5 text-purple-400" />;
    }
    if (mimeType.includes('pdf') || filename.endsWith('.pdf')) {
      return <FileText className="w-5 h-5 text-rose-400" />;
    }
    if (filename.endsWith('.csv') || filename.endsWith('.xlsx') || filename.endsWith('.json')) {
      return <FileCode className="w-5 h-5 text-emerald-400" />;
    }
    return <File className="w-5 h-5 text-brand-400" />;
  };

  return (
    <div className="space-y-6 animate-fadeIn">
      <span role="status" aria-live="polite" className="sr-only">{copyFailedKey ? COPY_FAILED_MESSAGE : ''}</span>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-extrabold text-white tracking-tight flex items-center gap-2.5">
            <Paperclip className="w-6 h-6 text-brand-400" aria-hidden="true" />
            Evidence Vault
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Evidence files for <strong>{currentTenant.name}</strong>. {evidenceStorageLine(Boolean(currentTenant.serverBacked))}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="px-3 py-1 rounded-xl bg-slate-900 border border-slate-800 text-xs text-brand-300 font-mono flex items-center gap-1.5">
            <Building className="w-3.5 h-3.5" />
            {currentTenant.cageCode || 'CAGE'}
          </span>
          <span className="px-3 py-1 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-300 flex items-center gap-1.5">
            <HardDrive className="w-3.5 h-3.5" aria-hidden="true" />
            {evidenceStorageBadge(Boolean(currentTenant.serverBacked))}
          </span>
        </div>
      </div>

      {/* Metrics Row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="p-5 rounded-2xl bg-slate-900/80 border border-slate-800">
          <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Tenant Evidence Files</span>
          <p className="text-3xl font-extrabold text-white font-mono mt-1">{distinctFiles.length}</p>
          <p className="text-xs text-slate-400 mt-1">Tenant Scoped: <span className="font-mono text-brand-300">{currentTenant.id}</span></p>
        </div>

        <div className="p-5 rounded-2xl bg-slate-900/80 border border-slate-800">
          <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Control Coverage</span>
          <p className="text-3xl font-extrabold text-brand-400 font-mono mt-1">{coverage.covered} / {coverage.total}</p>
          <p className="text-xs text-slate-400 mt-1">{coverage.total === 0 ? 'No controls loaded for this program yet' : 'Controls backed by audit artifacts'}</p>
        </div>

        <div className="p-5 rounded-2xl bg-slate-900/80 border border-slate-800">
          <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">Vault Storage Tracked</span>
          <p className="text-3xl font-extrabold text-purple-400 font-mono mt-1">
            {(totalBytes / (1024 * 1024)).toFixed(2)} MB
          </p>
          <p className="text-xs text-slate-400 mt-1">{evidenceHashSummary(distinctFiles)}</p>
        </div>
      </div>

      {/* Evidence files that exist only in this browser (never uploaded, or left behind by an older version) */}
      {currentTenant.serverBacked && (local.copies.length > 0 || local.status === 'error') && (
        <section aria-labelledby="local-copies-heading" className="p-5 rounded-2xl bg-amber-500/10 border border-amber-500/40 space-y-3">
          <div>
            <h3 id="local-copies-heading" className="text-sm font-bold text-amber-200 flex items-center gap-2">
              <HardDrive className="w-4 h-4" aria-hidden="true" /> Only in this browser ({local.copies.length})
            </h3>
            <p className="text-xs text-slate-300 mt-1">
              These evidence files are stored in this browser but not on the server, so nobody else can see them. {canEdit
                ? <>Upload each one to {programLabel}, or discard it. Nothing here is deleted automatically.</>
                : <>Only an editor can upload or discard them.</>}
            </p>
          </div>
          {local.status === 'error' && (
            <div className="flex items-center justify-between gap-3">
              <ErrorNotice message={local.error} className="flex-1" />
              <button type="button" onClick={local.refresh} className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 border border-slate-700">Check again</button>
            </div>
          )}
          <ul aria-label="Evidence files only in this browser" className="divide-y divide-amber-500/20">
            {local.copies.map((copy, i) => {
              const valid = (id: string | null) => !!id && frameworkControls.some(c => c.id === id);
              const chosen = controlChoice[copy.key] ?? (valid(copy.controlId) ? copy.controlId! : '');
              const busy = local.busyKey !== null;
              return (
                <li key={copy.key} className="py-2.5 flex flex-col sm:flex-row sm:items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-white text-xs truncate">{copy.name}</p>
                    <p className="text-xs text-slate-400 font-mono">{Math.round(copy.size / 1024)} KB · {copy.uploadedAt.split('T')[0]}</p>
                  </div>
                  {canEdit && (<>
                    <label htmlFor={`local-copy-control-${i}`} className="sr-only">Control for {copy.name}</label>
                    <select id={`local-copy-control-${i}`} value={chosen} disabled={busy}
                      onChange={(e) => setControlChoice(prev => ({ ...prev, [copy.key]: e.target.value }))}
                      className="w-full sm:w-64 text-xs rounded-xl px-3 py-2 bg-slate-950 border border-slate-800 text-white focus:outline-none focus:border-brand-500">
                      <option value="" disabled>Choose a control</option>
                      {controlOptionGroups}
                    </select>
                    <button type="button" disabled={busy || !chosen || Boolean(activeProgram?.archived)} onClick={() => void handleUploadLocal(copy, chosen)}
                      className="btn-primary px-3 py-1.5 text-xs disabled:opacity-50">
                      <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{local.busyKey === copy.key ? 'Uploading…' : 'Upload to server'}</span>
                    </button>
                    <button type="button" disabled={busy} onClick={() => setPendingDiscard(copy)} aria-label={`Discard ${copy.name}`}
                      className="px-3 py-1.5 rounded-xl text-xs font-semibold border bg-rose-950/40 text-rose-300 border-rose-800/50 hover:bg-rose-900/50 disabled:opacity-50">
                      Discard
                    </button>
                  </>)}
                </li>
              );
            })}
          </ul>
          <p role="status" aria-live="polite" className="text-xs text-amber-200">{localMessage}</p>
        </section>
      )}

      {/* Quick Upload Box */}
      {canEdit ? (
        <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 space-y-4 shadow-xl">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-2">
              <Upload className="w-4 h-4 text-brand-400" aria-hidden="true" />
              Upload Evidence to a Control
            </span>
          </div>

          <div className="flex flex-col sm:flex-row items-center gap-3">
            {/* Target Control Select */}
            <div className="w-full sm:w-80">
              <label htmlFor="vault-upload-control" className="sr-only">Control the uploaded files support</label>
              <select
                id="vault-upload-control"
                value={targetControlId}
                disabled={frameworkControls.length === 0}
                onChange={(e) => setTargetControlId(e.target.value)}
                className="w-full text-xs font-medium rounded-xl px-3 py-2.5 bg-slate-950 border border-slate-800 text-white focus:outline-none focus:border-brand-500 disabled:opacity-50"
              >
                {controlOptionGroups}
              </select>
            </div>

            {/* File Input */}
            <input
              type="file"
              ref={fileInputRef}
              onChange={handleFileUpload}
              multiple
              className="hidden"
            />

            <button
              type="button"
              aria-busy={isUploading || undefined}
              onClick={() => fileInputRef.current?.click()}
              disabled={isUploading || !targetControlId}
              className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-500 text-white font-semibold text-xs transition-all disabled:opacity-50 flex items-center justify-center gap-2 shadow-lg shadow-brand-500/20"
            >
              <Upload className="w-4 h-4" aria-hidden="true" />
              <span>{isUploading ? evidenceUploadingText(Boolean(currentTenant.serverBacked)) : 'Choose Files to Upload'}</span>
            </button>
          </div>
          <ErrorNotice message={uploadFailure?.scope === uploadScope ? uploadFailure.message : null} />
          <ErrorNotice tone="warning" message={hashMismatchScope === uploadScope ? EVIDENCE_RECORD_TEXT.hashMismatch : null} />
        </div>
      ) : (
        <div className="p-4 rounded-2xl bg-slate-900/60 border border-slate-800 text-center text-xs text-slate-400">
          <Lock className="w-4 h-4 inline-block mr-1 text-amber-400" /> Evidence uploads are disabled in Read-Only Viewer mode.
        </div>
      )}

      {/* Filter and Search Bar */}
      <div className="bg-slate-900/90 border border-slate-800 rounded-2xl p-4 space-y-3">
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
          {/* Search Input */}
          <div className="relative w-full sm:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              ref={searchInputRef}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by name, control, or SHA-256 hash..."
              aria-label="Search evidence by name, control or SHA-256"
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white placeholder-slate-400 focus:outline-none focus:border-brand-500"
            />
          </div>

          {/* Domain Chips */}
          <div className="flex items-center gap-1.5 flex-wrap w-full sm:w-auto justify-end">
            <button
              type="button"
              aria-pressed={selectedDomain === 'ALL'}
              onClick={() => setSelectedDomain('ALL')}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${
                selectedDomain === 'ALL'
                  ? 'bg-brand-600 text-white'
                  : 'bg-slate-800 text-slate-400 hover:text-white'
              }`}
            >
              All ({frameworkControls.length})
            </button>
            {availableDomains.map((d) => (
              <button
                key={d.code}
                type="button"
                aria-pressed={selectedDomain === d.code}
                onClick={() => setSelectedDomain(d.code)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${
                  selectedDomain === d.code
                    ? 'bg-brand-600 text-white'
                    : 'bg-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                {d.code}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Evidence Table */}
      {filteredItems.length === 0 ? (
        <div className="text-center py-16 bg-slate-900/40 border border-slate-800 rounded-3xl p-8 space-y-3">
          <Paperclip className="w-10 h-10 text-slate-400 mx-auto" />
          <h3 className="text-base font-bold text-white">No evidence files found for {currentTenant.name}</h3>
          <p className="text-xs text-slate-400 max-w-sm mx-auto">
            Upload policies, screenshots, or configuration audits using the uploader above or inside any control detail view.
          </p>
        </div>
      ) : (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-xl">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-850 text-slate-400 border-b border-slate-800 font-semibold uppercase tracking-wider">
                <tr>
                  <th className="py-3.5 px-4">Artifact Name</th>
                  <th className="py-3.5 px-4">Mapped Practice</th>
                  <th className="py-3.5 px-4">{EVIDENCE_RECORD_TEXT.hashColumn}</th>
                  <th className="py-3.5 px-4">Size</th>
                  <th className="py-3.5 px-4">Upload Date</th>
                  <th className="py-3.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 text-slate-300">
                {filteredItems.map((item) => {
                  const ctrl = findControlDefinition(item.controlId);
                  const copyOf = isInheritedEvidenceCopy(item.id) ? evidenceById.get(sourceEvidenceId(item.id)) : undefined;

                  return (
                    <tr key={item.id} className="hover:bg-slate-850/60 transition-colors">
                      {/* Name */}
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3">
                          {getFileIcon(item.mimeType, item.name)}
                          <div>
                            <p className="font-semibold text-white truncate max-w-xs" title={item.name}>{item.name}</p>
                            {isInheritedEvidenceCopy(item.id) && (
                              <p className="text-xs text-slate-400">{inheritedCopyNote(copyOf ? cmmcDisplayId(copyOf.controlId, activeFramework) : null)}</p>
                            )}
                            <ErrorNotice message={downloadFailure?.id === item.id ? downloadFailure.message : null} className="mt-2 max-w-xs" />
                          </div>
                        </div>
                      </td>

                      {/* Control Mapping */}
                      <td className="py-3 px-4">
                        {ctrl ? (
                          <button
                            onClick={() => setSelectedControlId(ctrl.id)}
                            className="flex items-center gap-1.5 hover:text-brand-300 text-left group"
                          >
                            <span
                              className="font-mono font-bold text-xs px-2 py-0.5 rounded bg-slate-800 text-slate-200 group-hover:bg-brand-500/20 group-hover:text-brand-300 transition-colors"
                              title={cmmcDisplayId(ctrl.id, activeFramework) !== ctrl.id ? `Stored as ${ctrl.id}` : undefined}
                            >
                              {cmmcDisplayId(ctrl.id, activeFramework)}
                            </span>
                            <span className="truncate max-w-[150px] text-xs text-slate-400">
                              {withGuideTitle(ctrl).title}
                            </span>
                          </button>
                        ) : (
                          <span className="font-mono text-xs text-slate-400" title={cmmcDisplayId(item.controlId, activeFramework) !== item.controlId ? `Stored as ${item.controlId}` : undefined}>{cmmcDisplayId(item.controlId, activeFramework)}</span>
                        )}
                      </td>

                      {/* SHA-256 recorded at upload; the file is compared with it only on request */}
                      <td className="py-3 px-4 font-mono text-xs">
                        {recordedSha256(item.fileHash) ? (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleCopyHash(recordedSha256(item.fileHash) ?? undefined)}
                              title={EVIDENCE_RECORD_TEXT.copyHash}
                              aria-label={EVIDENCE_RECORD_TEXT.copyHash}
                              className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-950 text-slate-300 hover:text-white border border-slate-800 hover:border-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
                            >
                              <span>{recordedSha256(item.fileHash)!.substring(0, 10)}…</span>
                              {copiedHash === recordedSha256(item.fileHash) ? <Check className="w-2.5 h-2.5 text-emerald-400" aria-hidden="true" /> : <Copy className="w-2.5 h-2.5" aria-hidden="true" />}
                            </button>
                            {copyFailedKey === recordedSha256(item.fileHash) && <span aria-hidden="true" className="text-xs text-amber-300">Not copied</span>}
                          </div>
                        ) : (
                          <span className="text-slate-400">{EVIDENCE_RECORD_TEXT.notRecorded}</span>
                        )}
                        <EvidenceFileCheck item={item} className="mt-1.5 max-w-[18rem]" />
                      </td>

                      {/* Size */}
                      <td className="py-3 px-4 font-mono text-slate-400">
                        {Math.round(item.fileSize / 1024)} KB
                      </td>

                      {/* Date */}
                      <td className="py-3 px-4 text-slate-400">
                        {item.uploadedAt.split('T')[0]}
                      </td>

                      {/* Actions */}
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            onClick={() => setPreviewEvidence(item)}
                            title="Preview File"
                            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>

                          <button
                            onClick={() => handleDownloadFile(item)}
                            title="Download File"
                            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>

                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => setPendingDelete(item)}
                              title="Delete File"
                              aria-label={`Delete ${item.name}`}
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-950/60 text-rose-400 hover:text-rose-300 transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {canEdit && pendingDelete && (
        <ConfirmDeleteEvidenceDialog
          item={pendingDelete}
          evidenceIndex={state.evidenceIndex}
          serverBacked={Boolean(currentTenant.serverBacked)}
          onConfirm={() => removeEvidence(pendingDelete.id)}
          onClose={() => setPendingDelete(null)}
          onDeleted={() => requestAnimationFrame(() => searchInputRef.current?.focus())}
        />
      )}

      {canEdit && pendingDiscard && <ConfirmDiscardLocalCopyDialog copy={pendingDiscard} onConfirm={() => local.discard(pendingDiscard)} onClose={() => setPendingDiscard(null)} onDiscarded={() => requestAnimationFrame(() => searchInputRef.current?.focus())} />}
    </div>
  );
};
