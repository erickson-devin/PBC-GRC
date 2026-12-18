import React, { useId } from 'react';
import { ErrorNotice } from '../common/ErrorNotice';
import { CATEGORY_INFO, CMMC_ASSET_CATEGORIES } from '../../data/telemetry/assetScope';
import { INVENTORY_UI_TEXT, costGroupCells, formatUsd } from '../../data/inventory/inventoryUiView';
import type { CostGroup, CostRollup } from '../../data/inventory/costRollup';

interface ToolCostSummaryProps {
  total: CostRollup;
  program: { name: string; rollup: CostRollup } | null;
  renewals: { id: string; name: string; renewalDate: string; daysLeft: number }[];
  perProgram: {
    status: 'loading' | 'ready' | 'error' | 'unsupported';
    rows: { programId: string; name: string; archived: boolean; declared: boolean; toolCount: number; totalCents: number }[];
  };
  /** Per tool type and per vendor, labelled by the caller; empty when the role cannot see cost. */
  byType: (CostGroup & { label: string })[];
  byVendor: (CostGroup & { label: string })[];
  onRetry: () => void;
}

const card = 'rounded-xl border border-slate-800 bg-slate-950/60 p-3';
const secondaryButton = 'px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500';

const withoutCaption = (r: CostRollup): string => `${r.withCost} with a cost, ${r.missingCost} without`;

const CostGroupTable: React.FC<{ heading: string; caption: string; firstColumn: string; groups: (CostGroup & { label: string })[] }> = ({ heading, caption, firstColumn, groups }) => {
  if (groups.length === 0) return null;
  return (
    <div className="space-y-2">
      <h4 className="text-xs font-semibold text-slate-300">{heading}</h4>
      <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950/60">
        <table className="table w-full text-left text-xs border-collapse">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="border-b border-slate-800 bg-slate-900/80 text-slate-400 font-semibold">
              <th scope="col" className="py-2.5 px-3">{firstColumn}</th>
              <th scope="col" className="py-2.5 px-3">Tools</th>
              <th scope="col" className="py-2.5 px-3">Annual cost</th>
              <th scope="col" className="py-2.5 px-3">Without a cost</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/60">
            {groups.map((g) => {
              const c = costGroupCells(g);
              return (
                <tr key={g.key}>
                  <th scope="row" className="py-2.5 px-3 font-normal text-white break-words max-w-[16rem]">{g.label}</th>
                  <td className="py-2.5 px-3 text-slate-300">{c.tools}</td>
                  <td className="py-2.5 px-3 font-mono text-slate-200">{c.total}</td>
                  <td className={`py-2.5 px-3 ${g.missingCost > 0 ? 'text-amber-300' : 'text-slate-300'}`}>{c.missing}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};

/** Annual cost and renewals of the register. Rendered only for the write roles; a missing cost is never counted as zero. Presentational. */
export const ToolCostSummary: React.FC<ToolCostSummaryProps> = ({ total, program, renewals, perProgram, byType, byVendor, onRetry }) => {
  const hId = useId();
  return (
    <section aria-labelledby={hId} className="space-y-4">
      <h3 id={hId} className="text-sm font-bold text-white">Costs and renewals</h3>
      <p className="text-xs text-slate-400">{INVENTORY_UI_TEXT.costsIntro}</p>

      <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
        <div className={card}>
          <p className="text-[11px] text-slate-400">Annual cost, whole register</p>
          <p className="text-lg font-bold text-white">{formatUsd(total.totalCents)}</p>
          <p className="text-[11px] text-slate-400">{withoutCaption(total)}</p>
        </div>
        {program && (
          <div className={card}>
            <p className="text-[11px] text-slate-400">{`In ${program.name}`}</p>
            <p className="text-lg font-bold text-white">{formatUsd(program.rollup.totalCents)}</p>
            <p className="text-[11px] text-slate-400">{withoutCaption(program.rollup)}</p>
          </div>
        )}
        {CMMC_ASSET_CATEGORIES.filter((c) => c !== 'OUT_OF_SCOPE').map((c) => (
          <div key={c} className={card}>
            <p className="text-[11px] text-slate-400">{CATEGORY_INFO[c].label}</p>
            <p className="text-lg font-bold text-white">{formatUsd(total.byCategory[c])}</p>
          </div>
        ))}
        <div className={card}>
          <p className="text-[11px] text-slate-400">Not classified</p>
          <p className="text-lg font-bold text-white">{formatUsd(total.byCategory.UNCLASSIFIED)}</p>
        </div>
      </div>

      <div className="space-y-2">
        <h4 className="text-xs font-semibold text-slate-300">Renewals in the next 60 days</h4>
        {renewals.length === 0 ? (
          <p className="text-xs text-slate-400">No renewals in the next 60 days.</p>
        ) : (
          <ul className="space-y-1">
            {renewals.map((r) => (
              <li key={r.id} className="text-xs text-slate-300">
                <span className="font-semibold text-white">{r.name}</span>
                {' · '}
                <span className="font-mono">{r.renewalDate}</span>
                {' · '}
                {r.daysLeft === 0 ? 'Renews today' : `Renews in ${r.daysLeft} ${r.daysLeft === 1 ? 'day' : 'days'}`}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-2">
        <h4 className="text-xs font-semibold text-slate-300">By program</h4>
        {perProgram.status === 'loading' && <p role="status" className="text-xs text-slate-400">Loading the program totals…</p>}
        {perProgram.status === 'error' && (
          <div className="flex items-center justify-between gap-3">
            <ErrorNotice message={INVENTORY_UI_TEXT.membershipsFailed} className="flex-1" />
            <button type="button" onClick={onRetry} className={secondaryButton}>Retry</button>
          </div>
        )}
        {perProgram.status === 'ready' && (
          <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950/60">
            <table className="table w-full text-left text-xs border-collapse">
              <caption className="sr-only">Annual cost by program</caption>
              <thead>
                <tr className="border-b border-slate-800 bg-slate-900/80 text-slate-400 font-semibold">
                  <th scope="col" className="py-2.5 px-3">Program</th>
                  <th scope="col" className="py-2.5 px-3">Tools</th>
                  <th scope="col" className="py-2.5 px-3">Annual cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {perProgram.rows.map((r) => (
                  <tr key={r.programId}>
                    <td className="py-2.5 px-3 text-white">{r.name}{r.archived ? ' (archived)' : ''}</td>
                    <td className="py-2.5 px-3 text-slate-300">{r.declared ? r.toolCount : `Whole register (${r.toolCount})`}</td>
                    <td className="py-2.5 px-3 font-mono text-slate-200">{formatUsd(r.totalCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {(byType.length > 0 || byVendor.length > 0) && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <CostGroupTable heading="By tool type" caption="Annual cost by tool type" firstColumn="Tool type" groups={byType} />
          <CostGroupTable heading="By vendor" caption="Annual cost by vendor" firstColumn="Vendor" groups={byVendor} />
        </div>
      )}
    </section>
  );
};
