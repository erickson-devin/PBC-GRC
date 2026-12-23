import React from 'react';
import { CheckCircle2, PauseCircle, PlayCircle, UserX } from 'lucide-react';
import type { OtherEnclave } from '../../data/platformTenantsView';

/** The Status cell of an enclave row: shared by the enclaves the operator belongs to and the others. */
export const EnclaveStatusBadge: React.FC<{ suspended: boolean }> = ({ suspended }) => (
  <div className="space-y-0.5">
    {suspended ? (
      <span className="badge inline-flex items-center gap-1 text-amber-400 font-bold font-mono text-xs bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/30">
        <PauseCircle aria-hidden="true" className="w-3 h-3" /> Suspended
      </span>
    ) : (
      <span className="badge inline-flex items-center gap-1 text-emerald-400 font-bold font-mono text-xs bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/20">
        <CheckCircle2 aria-hidden="true" className="w-3 h-3" /> Active
      </span>
    )}
    <div className="text-xs text-slate-400">{suspended ? 'Members refused' : 'RLS Enforced'}</div>
  </div>
);

interface OtherEnclaveRowsProps {
  rows: OtherEnclave[];
  onChangeSuspension: (row: OtherEnclave) => void;
}

/** Table rows for the enclaves the platform administrator has not joined (#424): Suspend or Reactivate is the only action. */
export const OtherEnclaveRows: React.FC<OtherEnclaveRowsProps> = ({ rows, onChangeSuspension }) => (
  <>
    {rows.map((r) => {
      const verb = r.suspended ? 'Reactivate' : 'Suspend';
      return (
        <tr key={r.id} className={r.suspended ? 'bg-amber-950/15 border-l-2 border-l-amber-500/60' : 'even:bg-slate-950/40 odd:bg-slate-900/20'}>
          <td className="py-3.5 px-4">
            <div className="font-bold text-white text-xs">{r.name}</div>
            <div className="text-xs font-mono text-slate-400 mt-0.5">{r.id}</div>
          </td>
          <td colSpan={3} className="py-3.5 px-4">
            <span className="badge inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-bold bg-slate-800 text-slate-200 border border-dashed border-slate-600">
              <UserX aria-hidden="true" className="w-3 h-3" /> {r.marker}
            </span>
            <p className="text-xs text-slate-400 mt-1">{r.note}</p>
          </td>
          <td className="py-3.5 px-4 text-xs text-slate-300">{r.members}</td>
          <td className="py-3.5 px-4"><EnclaveStatusBadge suspended={r.suspended} /></td>
          <td className="py-3.5 px-4 text-right">
            <button
              type="button"
              onClick={() => onChangeSuspension(r)}
              aria-label={`${verb} enclave ${r.name}`}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border bg-slate-800 hover:bg-slate-700 border-slate-700 text-xs font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 ${r.suspended ? 'text-emerald-300' : 'text-amber-300'}`}
            >
              {r.suspended ? <PlayCircle aria-hidden="true" className="w-3.5 h-3.5" /> : <PauseCircle aria-hidden="true" className="w-3.5 h-3.5" />}
              <span>{verb}</span>
            </button>
          </td>
        </tr>
      );
    })}
  </>
);
