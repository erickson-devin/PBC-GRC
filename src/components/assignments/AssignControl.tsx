import React, { useId, useRef, useState } from 'react';
import { AlertTriangle, CalendarClock } from 'lucide-react';
import { ErrorNotice } from '../common/ErrorNotice';
import { ASSIGNMENT_TEXT, decodeAssignee, dueChangeText, encodeAssignee } from '../../data/assignments/assignmentsUiView';
import type { assigneeChip, assigneeOptions } from '../../data/assignments/assignmentsUiView';
import type { AssigneeRef, Assignment, AssignmentDuty } from '../../types/assignments';
import { useAssignControlProps } from './useAssignControlProps';

export interface AssignControlProps {
  duty: AssignmentDuty;
  /** What is assigned, for the accessible names ("AC.L2-3.1.1", "objective AC.L2-3.1.1[a]", "Roles"). */
  targetLabel: string;
  assignment: Assignment | null;
  options: ReturnType<typeof assigneeOptions>;
  chip: ReturnType<typeof assigneeChip>;
  /** The due date's label (dueLabel), null when none is set. */
  due?: { text: string; tone: 'none' | 'soon' | 'late' } | null;
  canAssign: boolean;
  lockedReason: string | null;
  busy: boolean;
  error: string | null;
  compact?: boolean;
  showHint?: boolean;
  /** Hides the duty name visually (a table column already names it); screen readers still hear it. */
  hideLabel?: boolean;
  /** Resolves true when the change was saved. `dueOn` (YYYY-MM-DD or null) is ignored when `next` is null. */
  onSave: (next: AssigneeRef | null, dueOn: string | null) => Promise<boolean>;
}

const CHIP_TONE: Record<AssignControlProps['chip']['tone'], string> = {
  warn: 'border-amber-500/40 bg-amber-500/10 text-amber-200',
  none: 'border-dashed border-slate-700 text-slate-400',
  ok: 'border-slate-700 bg-slate-800 text-slate-200',
};

const DUE_TONE: Record<'none' | 'soon' | 'late', string> = {
  late: 'border-rose-500/40 bg-rose-500/10 text-rose-200',
  soon: 'border-amber-500/40 bg-amber-500/10 text-amber-200',
  none: 'border-slate-700 bg-slate-800 text-slate-300',
};

/** A due date as a tag: the words carry the state (colour and icon only repeat it). Nothing for an empty label. */
export const DueTag: React.FC<{ due: { text: string; tone: 'none' | 'soon' | 'late' }; className: string }> = ({ due, className }) =>
  due.text ? (
    <span className={`inline-flex items-center gap-1 border ${className} ${DUE_TONE[due.tone]}`}>
      {due.tone === 'late' ? <AlertTriangle className="w-3 h-3" aria-hidden="true" /> : <CalendarClock className="w-3 h-3" aria-hidden="true" />}
      {due.text}
    </span>
  ) : null;

/**
 * Who holds a duty on one control, objective or SSP section: a chip, and for a Tenant Owner or Admin a native picker with an explicit Save (a closed
 * select fires `change` on every arrow key, so it never saves on change). Props only: the glue is useAssignControlProps. An assignment is a label.
 */
export const AssignControl: React.FC<AssignControlProps> = ({
  duty, targetLabel, assignment, options, chip, due, canAssign, lockedReason, busy, error, compact, showHint, hideLabel, onSave,
}) => {
  const labelId = useId();
  const selectId = useId();
  const dueId = useId();
  const dueHintId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [draftDue, setDraftDue] = useState('');
  const [announce, setAnnounce] = useState('');
  const dutyName = duty === 'owner' ? 'owner' : 'reviewer';
  const currentValue = encodeAssignee(assignment?.assignee ?? null);
  const currentDue = assignment?.dueOn ?? '';
  const unchanged = draft === currentValue && (draft === '' || draftDue === currentDue);

  const focusTrigger = () => requestAnimationFrame(() => triggerRef.current?.focus());
  const cancel = () => {
    setEditing(false);
    focusTrigger();
  };
  const onEscape = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cancel();
    }
  };
  const save = async () => {
    const next = decodeAssignee(draft);
    const nextDue = next ? draftDue || null : null;
    const ok = await onSave(next, nextDue);
    if (!ok) return;
    const chosen = [...options.people, ...options.teams].find((o) => o.value === draft);
    setEditing(false);
    const who = draft !== currentValue ? `${duty === 'owner' ? ASSIGNMENT_TEXT.owner : ASSIGNMENT_TEXT.reviewer} set to ${chosen ? chosen.label : ASSIGNMENT_TEXT.unassigned}.` : '';
    setAnnounce(`${who} ${next ? dueChangeText(currentDue || null, nextDue) : ''}`.trim());
    focusTrigger();
  };

  return (
    <div className={compact ? 'space-y-1' : 'space-y-1.5'}>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span id={labelId} className={hideLabel ? 'sr-only' : 'font-semibold text-slate-400'}>{duty === 'owner' ? ASSIGNMENT_TEXT.owner : ASSIGNMENT_TEXT.reviewer}</span>
        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border ${CHIP_TONE[chip.tone]}`}>
          {chip.tone === 'warn' && <AlertTriangle className="w-3 h-3" aria-hidden="true" />}
          {chip.text}
          {chip.tag && <span className="font-semibold">· {chip.tag}</span>}
        </span>
        {due && <DueTag due={due} className="px-2 py-0.5 rounded-lg" />}
        {canAssign && !editing && (
          <button
            type="button"
            ref={triggerRef}
            onClick={() => { setDraft(currentValue); setDraftDue(currentDue); setEditing(true); }}
            aria-label={`${assignment ? 'Change' : 'Assign'} ${dutyName} of ${targetLabel}`}
            className="font-semibold text-cyan-300 hover:text-cyan-200 hover:underline underline-offset-2 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
          >
            {assignment ? 'Change' : 'Assign'}
          </button>
        )}
      </div>
      {editing && (
        <div role="group" aria-labelledby={labelId} className="flex flex-wrap items-center gap-2">
          <label htmlFor={selectId} className="sr-only">{`${duty === 'owner' ? 'Owner' : 'Reviewer'} of ${targetLabel}`}</label>
          <select
            id={selectId}
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onEscape}
            className="bg-slate-800/80 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:ring-1 focus:ring-cyan-500"
          >
            <option value="">Unassigned</option>
            {options.currentExtra && <option value={options.currentExtra.value} disabled>{options.currentExtra.label}</option>}
            <optgroup label="People">
              {options.people.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}
            </optgroup>
            {options.teams.length > 0 && (
              <optgroup label="Teams">
                {options.teams.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}
              </optgroup>
            )}
          </select>
          <label htmlFor={dueId} className="text-[11px] font-semibold text-slate-400">
            {ASSIGNMENT_TEXT.dueLabel}<span className="sr-only">{` for ${dutyName} of ${targetLabel}`}</span>
          </label>
          <input
            id={dueId}
            type="date"
            value={draft === '' ? '' : draftDue}
            disabled={draft === ''}
            aria-describedby={draft === '' ? dueHintId : undefined}
            onChange={(e) => setDraftDue(e.target.value)}
            onKeyDown={onEscape}
            className="bg-slate-800/80 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white focus:outline-none focus:ring-1 focus:ring-cyan-500 disabled:opacity-50"
          />
          {draft === '' && <span id={dueHintId} className="text-[11px] text-slate-400">{ASSIGNMENT_TEXT.dueNeedsAssignee}</span>}
          <button type="button" onClick={() => void save()} disabled={busy || unchanged} className="btn-primary px-3 py-1.5 text-xs rounded-lg disabled:opacity-50">
            {busy ? 'Saving…' : 'Save'}
          </button>
          <button type="button" onClick={cancel} className="px-3 py-1.5 text-xs font-semibold text-slate-300 hover:text-white">Cancel</button>
        </div>
      )}
      {!canAssign && lockedReason && !compact && <p className="text-[11px] text-slate-400">{lockedReason}</p>}
      {showHint && <p className="text-[11px] text-slate-400">{ASSIGNMENT_TEXT.labelOnly}</p>}
      <ErrorNotice message={error} />
      <span role="status" aria-live="polite" className="sr-only">{announce}</span>
    </div>
  );
};

/** The owner of one objective, a compact row beside its status (the hook cannot be called inside a map). */
export const ObjectiveOwner: React.FC<{ objectiveId: string; label: string }> = ({ objectiveId, label }) => {
  const props = useAssignControlProps('objective', objectiveId, 'owner', label);
  return <AssignControl {...props} compact />;
};

/** The owner of one SSP section. */
export const SectionOwner: React.FC<{ sectionId: string; label: string }> = ({ sectionId, label }) => {
  const props = useAssignControlProps('ssp_section', sectionId, 'owner', label);
  return <AssignControl {...props} showHint />;
};

/** The accountable owner of one tool in the open program, a cell of the tools register (the column header names the duty and the program). */
export const ToolOwner: React.FC<{ toolId: string; label: string }> = ({ toolId, label }) => {
  const props = useAssignControlProps('tool', toolId, 'owner', label);
  return <AssignControl {...props} compact hideLabel />;
};
