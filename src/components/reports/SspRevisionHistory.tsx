import React, { useId, useState } from 'react';
import { CheckCircle2, Copy, Edit3, History, Info, Layers, Trash2 } from 'lucide-react';
import { ErrorNotice } from '../common/ErrorNotice';
import { ConfirmSspRecordDialog } from './ConfirmSspRecordDialog';
import { SMALL_BUTTON } from './PoamGroupPanel';
import { copyText, COPY_FAILED_MESSAGE } from '../../utils/clipboard';
import type { TenantRole } from '../../types/tenant';
import type { SspVersion } from '../../types/sspVersions';
import type { SspRecordsStatus } from '../../hooks/useSspVersions';
import { sspVersionActions } from '../../data/ssp/sspVersionsView';
import type { SspVersionDisplayStatus } from '../../data/ssp/sspVersionsView';
import { SSP_RECORDS_COPY, approveConfirmText, deleteConfirmText, historyReadOnlyReason, sspVersionRowView } from '../../data/ssp/sspVersionsUiView';

export interface SspRevisionHistoryProps {
  status: SspRecordsStatus;
  versions: readonly SspVersion[];
  role: TenantRole | null;
  archived: boolean;
  isSspSelected: boolean;
  frameworkShortName: (id: string) => string;
  onRetry: () => void;
  /** The error text to show, or null when done. */
  onApprove: (versionNumber: number) => Promise<string | null>;
  onDelete: (versionNumber: number) => Promise<string | null>;
}

const BADGE: Record<SspVersionDisplayStatus, { cls: string; Icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }> }> = {
  DRAFT: { cls: 'bg-slate-800 text-slate-300 border-dashed border-slate-600', Icon: Edit3 },
  APPROVED: { cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30', Icon: CheckCircle2 },
  SUPERSEDED: { cls: 'bg-slate-800 text-slate-400 border-slate-700', Icon: Layers },
  DELETED: { cls: 'bg-rose-500/10 text-rose-300 border-rose-500/30', Icon: Trash2 },
};

/** The saved versions of the System Security Plan (#361): status, fingerprint, what was recorded with each, and the approve and delete actions the role allows. */
export const SspRevisionHistory: React.FC<SspRevisionHistoryProps> = ({ status, versions, role, archived, isSspSelected, frameworkShortName, onRetry, onApprove, onDelete }) => {
  const headingId = useId();
  const [pending, setPending] = useState<{ kind: 'approve' | 'delete'; v: SspVersion } | null>(null);
  const [copiedN, setCopiedN] = useState<number | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const readOnly = historyReadOnlyReason(role, archived);

  const copyFingerprint = async (v: SspVersion) => {
    const ok = await copyText(v.contentSha256);
    setCopyFailed(!ok);
    setCopiedN(ok ? v.versionNumber : null);
  };

  return (
    <section aria-labelledby={headingId} className="max-w-6xl mx-auto p-6 rounded-3xl bg-slate-900 border border-slate-800 shadow-2xl space-y-4">
      <h3 id={headingId} className="text-lg font-black text-white tracking-tight flex items-center gap-2">
        <History className="w-5 h-5 text-cyan-300" aria-hidden="true" />
        {SSP_RECORDS_COPY.heading}
      </h3>

      {status === 'unsupported' && (
        <p role="note" className="flex items-start gap-2 p-3.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-300">
          <Info className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" aria-hidden="true" />
          {SSP_RECORDS_COPY.browserOnly}
        </p>
      )}
      {status === 'loading' && <p role="status" className="text-xs text-slate-400">{SSP_RECORDS_COPY.loading}</p>}
      {status === 'error' && (
        <div className="space-y-2">
          <ErrorNotice message={SSP_RECORDS_COPY.loadError} />
          <button type="button" onClick={onRetry} className={SMALL_BUTTON}>{SSP_RECORDS_COPY.retry}</button>
        </div>
      )}
      {status === 'ready' && (
        <>
          {readOnly && <p role="note" className="text-xs text-slate-400">{readOnly}</p>}
          {!isSspSelected && <p role="note" className="text-xs text-slate-400">{SSP_RECORDS_COPY.notSspNote}</p>}
          {versions.length === 0 ? (
            <div className="space-y-1">
              <p className="text-sm text-slate-300">{SSP_RECORDS_COPY.empty}</p>
              <p className="text-xs text-slate-400">{SSP_RECORDS_COPY.emptyHelp}</p>
            </div>
          ) : (
            <div className="overflow-x-auto focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400" tabIndex={0} role="region" aria-label={SSP_RECORDS_COPY.caption}>
              <table className="w-full min-w-[900px] text-left text-xs">
                <caption className="sr-only">{SSP_RECORDS_COPY.caption}</caption>
                <thead className="bg-slate-950 text-slate-400 uppercase text-xs tracking-wider border-b border-slate-800">
                  <tr>
                    {SSP_RECORDS_COPY.cols.map((c) => <th key={c} scope="col" className="p-3">{c}</th>)}
                    <th scope="col" className="p-3"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {versions.map((v) => {
                    const row = sspVersionRowView(v, versions, frameworkShortName(v.frameworkId));
                    const { canApprove, canDelete } = sspVersionActions(v, role, archived);
                    const { cls, Icon } = BADGE[row.statusKey];
                    const n = v.versionNumber;
                    return (
                      <tr key={v.id} className={row.statusKey === 'DELETED' ? 'opacity-60' : undefined}>
                        <th scope="row" className={`p-3 font-mono font-bold text-cyan-300 whitespace-nowrap text-left ${row.statusKey === 'DELETED' ? 'line-through' : ''}`}>{row.versionText}</th>
                        <td className="p-3 text-slate-300">{row.savedText}</td>
                        <td className="p-3 text-slate-300 whitespace-nowrap">{row.sprsText}</td>
                        <td className="p-3 text-slate-300">{row.scopeText}</td>
                        <td className="p-3 text-slate-300 whitespace-nowrap">{row.poamText}</td>
                        <td className="p-3 text-slate-300 whitespace-nowrap">{row.sectionsText}</td>
                        <td className="p-3 whitespace-nowrap">
                          <span className="font-mono text-slate-300" title={v.contentSha256}>{row.fingerprintShort}</span>{' '}
                          <button type="button" aria-label={`${SSP_RECORDS_COPY.copy} of version ${n}`} className={SMALL_BUTTON} onClick={() => { void copyFingerprint(v); }}>
                            {copiedN === n ? SSP_RECORDS_COPY.copied : <Copy className="w-3 h-3" aria-hidden="true" />}
                          </button>
                        </td>
                        <td className="p-3">
                          <span className={`badge inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold border ${cls}`}>
                            <Icon className="w-3 h-3" aria-hidden="true" />
                            {row.statusLabel}
                          </span>
                          {row.deletedText && <span className="block text-xs text-slate-400">{row.deletedText}</span>}
                          {row.approvedText && <span className="block text-xs text-slate-400">{row.approvedText}</span>}
                        </td>
                        <td className="p-3 whitespace-nowrap text-right">
                          <div className="flex items-center justify-end gap-2">
                            {canApprove && (
                              <button type="button" aria-label={`Approve version ${n}`} aria-haspopup="dialog" className={`${SMALL_BUTTON} text-emerald-300`} onClick={() => setPending({ kind: 'approve', v })}>
                                {SSP_RECORDS_COPY.approve}
                              </button>
                            )}
                            {canDelete && (
                              <button type="button" aria-label={`Delete version ${n}`} aria-haspopup="dialog" className={`${SMALL_BUTTON} text-rose-300`} onClick={() => setPending({ kind: 'delete', v })}>
                                {SSP_RECORDS_COPY.delete}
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
          )}
          {copyFailed && <p role="alert" className="text-xs text-rose-300">{COPY_FAILED_MESSAGE}</p>}
        </>
      )}

      {pending && (
        <ConfirmSspRecordDialog
          key={`${pending.kind}-${pending.v.id}`}
          text={pending.kind === 'approve' ? approveConfirmText(pending.v) : deleteConfirmText(pending.v)}
          tone={pending.kind === 'approve' ? 'emerald' : 'rose'}
          onConfirm={() => (pending.kind === 'approve' ? onApprove(pending.v.versionNumber) : onDelete(pending.v.versionNumber))}
          onClose={() => setPending(null)}
        />
      )}
    </section>
  );
};
