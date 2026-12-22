import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, AlertTriangle, Check, FileX, Info, Loader2 } from 'lucide-react';
import { useTenant } from '../../context/TenantContext';
import { ApiClient } from '../../services/apiClient';
import { evidenceFileCheckOffered, evidenceFileCheckView, sourceEvidenceId } from '../../data/evidenceRecordView';
import { programScopeKey } from '../../data/programSync';
import { formatUtcDateTime } from '../../utils/utcDates';

type CheckView = ReturnType<typeof evidenceFileCheckView>;

// Each state has its own icon and sentence as well as its colour
const TONE: Record<CheckView['state'], { className: string; Icon: typeof Check }> = {
  match: { className: 'text-emerald-300', Icon: Check },
  mismatch: { className: 'text-rose-300 font-semibold', Icon: AlertTriangle },
  missing: { className: 'text-amber-300', Icon: FileX },
  no_hash: { className: 'text-slate-300', Icon: Info },
  failed: { className: 'text-amber-200', Icon: AlertCircle },
};

interface EvidenceFileCheckProps {
  item: { id: string; name: string };
  className?: string;
}

/**
 * "Check file now" (#387): asks the server to compare one stored file with the SHA-256 recorded at upload, for every role.
 * The result lives in this component only, and is dropped when the tenant, the program or the file changes.
 */
export const EvidenceFileCheck: React.FC<EvidenceFileCheckProps> = ({ item, className = '' }) => {
  const { currentTenant, activeProgram, programsStatus } = useTenant();
  const tenantId = currentTenant.id;
  const programId = activeProgram?.id ?? null;
  // A copied row checks the file it was copied from
  const fileId = sourceEvidenceId(item.id);
  const scope = `${programScopeKey(tenantId, programId)}|${fileId}`;
  const [run, setRun] = useState<{ scope: string; view: CheckView | null } | null>(null);
  const runSeq = useRef(0);

  // Leaving a scope clears its result and makes a check still running for it stale
  useEffect(() => () => {
    runSeq.current += 1;
    setRun(null);
  }, [scope]);

  if (!evidenceFileCheckOffered({
    serverBacked: Boolean(currentTenant.serverBacked),
    archived: Boolean(activeProgram?.archived),
    noOpenProgram: programsStatus === 'ready' && activeProgram === null,
  })) return null;

  const current = run?.scope === scope ? run : null;
  const busy = current !== null && current.view === null;

  const handleCheck = async () => {
    if (busy) return;
    const seq = ++runSeq.current;
    setRun({ scope, view: null });
    const result = await ApiClient.checkEvidenceFile(tenantId, fileId, programId);
    if (seq !== runSeq.current) return;
    setRun({ scope, view: evidenceFileCheckView(result, formatUtcDateTime) });
  };

  const tone = current?.view ? TONE[current.view.state] : null;
  const Icon = tone ? tone.Icon : Loader2;

  return (
    <div className={`flex flex-wrap items-center gap-2 font-sans text-xs ${className}`}>
      <button
        type="button"
        onClick={() => void handleCheck()}
        // aria-disabled, not disabled: a disabled button would lose keyboard focus while the check runs
        aria-disabled={busy || undefined}
        aria-label={`Check file now: ${item.name}`}
        className={`px-2 py-1 rounded-lg bg-slate-800 text-slate-200 border border-slate-700 font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 ${busy ? 'opacity-50 cursor-not-allowed' : 'hover:bg-slate-700 hover:text-white'}`}
      >
        Check file now
      </button>
      {current && (
        <p role="status" className={`flex items-start gap-1.5 ${tone ? tone.className : 'text-slate-300'}`}>
          <Icon className={`mt-0.5 w-3.5 h-3.5 shrink-0 ${tone ? '' : 'animate-spin motion-reduce:animate-none'}`} aria-hidden="true" />
          <span>{current.view ? current.view.message : 'Checking the file…'}</span>
        </p>
      )}
    </div>
  );
};
