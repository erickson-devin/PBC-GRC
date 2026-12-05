import React, { useId, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { ErrorNotice } from '../common/ErrorNotice';
import type { AssessmentObjective, ObjectiveResponsibility } from '../../types/assessment';
import { responsibilityOf } from '../../data/objectiveResponsibility';
import {
  RESPONSIBILITY_CHOICES,
  RESPONSIBILITY_HELP,
  RESPONSIBILITY_OPTION_TEXT,
  RESPONSIBILITY_TEXT,
  providerDraftOf,
  providerOptions,
  providerAddedAnnouncement,
  providerPickerNote,
  responsibilityAnnouncement,
  responsibilityChip,
  responsibilitySaveArgs,
  type ProviderListStatus,
} from '../../data/objectiveResponsibilityView';

interface ObjectiveResponsibilityControlProps {
  objective: Pick<AssessmentObjective, 'id' | 'letter' | 'status' | 'responsibility' | 'providerVendorId'>;
  /** The objective's letter as shown, e.g. "b". */
  letterLabel: string;
  /** What is labelled, for the accessible names ("objective AC.L2-3.1.1[b]"). */
  targetLabel: string;
  providers: ReadonlyArray<{ id: string; name: string }>;
  providerNames: Record<string, string>;
  providerStatus: ProviderListStatus;
  canEdit: boolean;
  /** Why the label cannot be changed (an archived program), or null. */
  lockedReason: string | null;
  onSave: (r: ObjectiveResponsibility, providerVendorId: string | null) => void;
  /** Opens "add a provider" without leaving the dialog; `done` gets the new vendor's id, or null when it was cancelled. */
  onAddProvider?: (done: (vendorId: string | null) => void) => void;
}

// Away from the status colours (emerald, rose, amber, slate) and from the violet of AI output
const CHIP_TONE = {
  own: 'border-slate-700 bg-slate-800 text-slate-200',
  provider: 'border-indigo-500/40 bg-indigo-500/10 text-indigo-200',
  hint: 'border-dashed border-amber-500/40 text-amber-200',
} as const;

const SELECT_CLASS = 'bg-slate-800/80 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:ring-1 focus:ring-cyan-500';

/**
 * Who implements one objective (#252): a chip, and for a write role a native picker with an explicit Save (a closed select fires `change` on every
 * arrow key, so it never saves on change). Props only. A label: saving it never changes the objective's status.
 */
export const ObjectiveResponsibilityControl: React.FC<ObjectiveResponsibilityControlProps> = ({
  objective, letterLabel, targetLabel, providers, providerNames, providerStatus, canEdit, lockedReason, onSave, onAddProvider,
}) => {
  const labelId = useId();
  const rId = useId();
  const pId = useId();
  const helpId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const providerRef = useRef<HTMLSelectElement>(null);
  // the names as of the latest render: the add-provider callback runs after the register has reloaded
  const namesRef = useRef(providerNames);
  namesRef.current = providerNames;
  const [editing, setEditing] = useState(false);
  const [draftR, setDraftR] = useState<ObjectiveResponsibility>('OWN');
  const [draftP, setDraftP] = useState('');
  const [announce, setAnnounce] = useState('');

  const current = responsibilityOf(objective);
  const na = objective.status === 'NOT_APPLICABLE';
  const editable = canEdit && !lockedReason && !na;
  const unchanged = draftR === current && (draftR === 'OWN' || (draftP || null) === (objective.providerVendorId ?? null));
  const chip = responsibilityChip(objective, providerNames, providerStatus);
  const note = providerPickerNote(providerStatus, providers.length, draftP);

  const focusTrigger = () => requestAnimationFrame(() => triggerRef.current?.focus());
  const startEdit = () => {
    setDraftR(current);
    setDraftP(providerDraftOf(objective, providerNames));
    setEditing(true);
  };
  const cancel = () => {
    setEditing(false);
    focusTrigger();
  };
  const save = () => {
    const [r, p] = responsibilitySaveArgs(draftR, draftP);
    onSave(r, p);
    setEditing(false);
    setAnnounce(responsibilityAnnouncement(letterLabel, r, p ? providerNames[p] ?? null : null));
    focusTrigger();
  };

  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span id={labelId} className="font-semibold text-slate-400">{RESPONSIBILITY_TEXT.heading}</span>
        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border ${CHIP_TONE[chip.tone]}`}>
          {chip.tone === 'hint' && <AlertTriangle className="w-3 h-3" aria-hidden="true" />}
          {chip.text}
        </span>
        {editable && !editing && (
          <button
            type="button"
            ref={triggerRef}
            onClick={startEdit}
            aria-label={`Change responsibility of ${targetLabel}`}
            className="font-semibold text-cyan-300 hover:text-cyan-200 hover:underline underline-offset-2 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
          >
            Change
          </button>
        )}
      </div>
      {editing && (
        <div
          role="group"
          aria-labelledby={labelId}
          className="flex flex-wrap items-center gap-2"
          onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(); } }}
        >
          <label htmlFor={rId} className="sr-only">{`Responsibility of ${targetLabel}`}</label>
          <select id={rId} autoFocus value={draftR} aria-describedby={helpId} onChange={(e) => setDraftR(e.target.value as ObjectiveResponsibility)} className={SELECT_CLASS}>
            {RESPONSIBILITY_CHOICES.map((r) => <option key={r} value={r}>{RESPONSIBILITY_OPTION_TEXT[r]}</option>)}
          </select>
          {draftR !== 'OWN' && providerStatus === 'ready' && providers.length > 0 && (
            <>
              <label htmlFor={pId} className="sr-only">{`Service provider for ${targetLabel}`}</label>
              <select id={pId} ref={providerRef} value={draftP} onChange={(e) => setDraftP(e.target.value)} className={SELECT_CLASS}>
                <option value="">{RESPONSIBILITY_TEXT.providerNone}</option>
                {providerOptions(providers).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </>
          )}
          <button type="button" onClick={save} disabled={unchanged} className="btn-primary px-3 py-1.5 text-xs rounded-lg disabled:opacity-50">Save</button>
          <button type="button" onClick={cancel} className="px-3 py-1.5 text-xs font-semibold text-slate-300 hover:text-white">Cancel</button>
        </div>
      )}
      {editing && <p id={helpId} className="text-[11px] text-slate-400">{RESPONSIBILITY_HELP[draftR]} {RESPONSIBILITY_TEXT.labelOnly}</p>}
      {editing && draftR !== 'OWN' && note && (note.alert ? <ErrorNotice message={note.text} /> : note.kind === 'noVendors' && onAddProvider ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-[11px] text-slate-400">{note.text}</p>
          <button
            type="button"
            onClick={() => onAddProvider((id) => {
              if (!id) return;
              setDraftP(id);
              requestAnimationFrame(() => { setAnnounce(providerAddedAnnouncement(namesRef.current[id] ?? '')); providerRef.current?.focus(); });
            })}
            className="px-2 py-0.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-[11px] font-semibold text-cyan-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
          >
            {RESPONSIBILITY_TEXT.addProvider}
          </button>
        </div>
      ) : <p className="text-[11px] text-slate-400">{note.text}</p>)}
      {!editing && na && <p className="text-[11px] text-slate-400">{RESPONSIBILITY_TEXT.notApplicable}</p>}
      {!editing && canEdit && lockedReason && <p className="text-[11px] text-slate-400">{lockedReason}</p>}
      <span role="status" aria-live="polite" className="sr-only">{announce}</span>
    </div>
  );
};

export default ObjectiveResponsibilityControl;
