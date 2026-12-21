import React from 'react';
import { designationView, type DesignationTone } from '../../data/ssp/sspInventoryView';

const PILL: Record<DesignationTone, string> = {
  slate: 'bg-slate-800 text-slate-300 border-slate-700',
  amber: 'bg-amber-500/10 text-amber-300 border-amber-500/30',
  violet: 'bg-violet-500/10 text-violet-300 border-violet-500/30',
};

/** The Basic / Specified marker of a CUI category, in text and colour; nothing for a category the registry lists no banner for. */
export const DesignationPill: React.FC<{ designation: string | null | undefined }> = ({ designation }) => {
  const v = designationView(designation);
  return v ? <span className={`px-1.5 py-0.5 rounded border text-[10px] font-semibold ${PILL[v.tone]}`}>{v.label}</span> : null;
};
