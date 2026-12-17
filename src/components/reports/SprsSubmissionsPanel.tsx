import React, { useId, useState } from 'react';
import { Info, ShieldCheck } from 'lucide-react';
import { ErrorNotice } from '../common/ErrorNotice';
import { ConfirmSspRecordDialog } from './ConfirmSspRecordDialog';
import { SMALL_BUTTON } from './PoamGroupPanel';
import { formatSprsScore } from '../../data/reports/sprsCompiler';
import { canRoleWrite } from '../../utils/roles';
import type { TenantRole } from '../../types/tenant';
import { SPRS_NOTE_MAX } from '../../types/sspVersions';
import type { CreateSprsSubmissionInput, SprsSubmission, SspVersion } from '../../types/sspVersions';
import type { SspRecordsStatus } from '../../hooks/useSspVersions';
import { sprsSubmissionActions } from '../../data/ssp/sspVersionsView';
import { SPRS_FIELD_MESSAGES, SSP_RECORDS_COPY, sprsFormCheck, sprsSubmissionRowView, submissionsReadOnlyReason, voidConfirmText } from '../../data/ssp/sspVersionsUiView';
import type { SprsField } from '../../data/ssp/sspVersionsUiView';

export interface SprsSubmissionsPanelProps {
  status: SspRecordsStatus;
  submissions: readonly SprsSubmission[];
  approvedVersions: readonly SspVersion[];
  role: TenantRole | null;
  archived: boolean;
  /** The score shown on this screen, or null while not scored. */
  currentScore: number | null;
  today: string;
  onRetry: () => void;
  onRecord: (input: CreateSprsSubmissionInput) => Promise<{ ok: true } | { ok: false; message: string; field: SprsField | null }>;
  /** The error text to show, or null when done. */
  onVoid: (id: string) => Promise<string | null>;
}

const LABEL = 'block text-xs font-semibold text-slate-300 mb-1.5';
const INPUT = 'w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white focus:border-brand-500 focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed';

/** The SPRS scores recorded as submitted (#362): the list, the form that records one (a write role) and the void action (an owner). The note is plain text. */
export const SprsSubmissionsPanel: React.FC<SprsSubmissionsPanelProps> = ({ status, submissions, approvedVersions, role, archived, currentScore, today, onRetry, onRecord, onVoid }) => {
  const headingId = useId();
  const formHeadingId = useId();
  const idBase = useId();
  const fieldId = (f: string) => `${idBase}-${f}`;
  const [date, setDate] = useState(today);
  const [score, setScore] = useState(currentScore === null ? '' : String(currentScore));
  const [version, setVersion] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [fieldError, setFieldError] = useState<{ field: SprsField; message: string } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pendingVoid, setPendingVoid] = useState<SprsSubmission | null>(null);
  const readOnly = submissionsReadOnlyReason(role, archived);
  const showForm = status === 'ready' && canRoleWrite(role) && !archived;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setDone(false);
    setFormError(null);
    const checked = sprsFormCheck({ submittedOn: date, score, version, note }, today);
    if (!checked.ok) {
      setFieldError({ field: checked.field, message: SPRS_FIELD_MESSAGES[checked.field] });
      return;
    }
    setFieldError(null);
    setBusy(true);
    const result = await onRecord(checked.value);
    setBusy(false);
    if (result.ok) {
      setNote('');
      setVersion('');
      setDone(true);
    } else if (result.field) {
      setFieldError({ field: result.field, message: result.message });
    } else {
      setFormError(result.message);
    }
  };

  const errorProps = (f: SprsField, hintId?: string) => {
    const err = fieldError?.field === f;
    const describedBy = [err ? fieldId(`${f}-err`) : null, hintId ?? null].filter(Boolean).join(' ') || undefined;
    return { 'aria-invalid': err || undefined, 'aria-describedby': describedBy };
  };
  const fieldMessage = (f: SprsField) => fieldError?.field === f
    ? <p id={fieldId(`${f}-err`)} role="alert" className="mt-1 text-xs text-rose-300">{fieldError.message}</p>
    : null;

  const scoreHintId = fieldId('score-hint');
  const noteWarnId = fieldId('note-warn');
  const counterId = fieldId('note-count');

  return (
    <section aria-labelledby={headingId} className="p-6 sm:p-8 rounded-3xl bg-slate-900 border border-slate-800 shadow-2xl space-y-4">
      <h3 id={headingId} className="text-lg font-black text-white tracking-tight flex items-center gap-2">
        <ShieldCheck className="w-5 h-5 text-cyan-300" aria-hidden="true" />
        {SSP_RECORDS_COPY.sprsHeading}
      </h3>

      {status === 'unsupported' && (
        <p role="note" className="flex items-start gap-2 p-3.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-300">
          <Info className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" aria-hidden="true" />
          {SSP_RECORDS_COPY.sprsBrowserOnly}
        </p>
      )}
      {status === 'loading' && <p role="status" className="text-xs text-slate-400">{SSP_RECORDS_COPY.sprsLoading}</p>}
      {status === 'error' && (
        <div className="space-y-2">
          <ErrorNotice message={SSP_RECORDS_COPY.sprsLoadError} />
          <button type="button" onClick={onRetry} className={SMALL_BUTTON}>{SSP_RECORDS_COPY.retry}</button>
        </div>
      )}
      {status === 'ready' && (
        <>
          {readOnly && <p role="note" className="text-xs text-slate-400">{readOnly}</p>}
          {submissions.length === 0 ? (
            <p className="text-sm text-slate-300">{SSP_RECORDS_COPY.sprsEmpty}</p>
          ) : (
            <div className="overflow-x-auto focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400" tabIndex={0} role="region" aria-label={SSP_RECORDS_COPY.sprsCaption}>
              <table className="w-full min-w-[640px] text-left text-xs">
                <caption className="sr-only">{SSP_RECORDS_COPY.sprsCaption}</caption>
                <thead className="bg-slate-950 text-slate-400 uppercase text-xs tracking-wider border-b border-slate-800">
                  <tr>
                    {SSP_RECORDS_COPY.sprsCols.map((c) => <th key={c} scope="col" className="p-3">{c}</th>)}
                    <th scope="col" className="p-3"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {submissions.map((s) => {
                    const row = sprsSubmissionRowView(s);
                    const { canVoid } = sprsSubmissionActions(s, role, archived);
                    return (
                      <tr key={s.id} className={s.voided ? 'opacity-60' : undefined}>
                        <th scope="row" className="p-3 font-mono font-bold text-cyan-300 whitespace-nowrap text-left">{s.submittedOn}</th>
                        <td className={`p-3 font-mono text-slate-200 whitespace-nowrap ${s.voided ? 'line-through' : ''}`}>{row.scoreText}</td>
                        <td className="p-3 text-slate-300 whitespace-nowrap">{row.versionText}</td>
                        <td className="p-3 text-slate-300 max-w-xs whitespace-pre-wrap break-words">{row.noteText}</td>
                        <td className="p-3 text-slate-300">{row.recordedText}</td>
                        <td className="p-3">
                          <span className="font-semibold text-slate-200">{row.statusLabel}</span>
                          {row.voidedText && <span className="block text-xs text-slate-400">{row.voidedText}</span>}
                        </td>
                        <td className="p-3 whitespace-nowrap text-right">
                          {canVoid && (
                            <button type="button" aria-label={`Void the submission of ${s.submittedOn}`} aria-haspopup="dialog" className={`${SMALL_BUTTON} text-rose-300`} onClick={() => setPendingVoid(s)}>
                              {SSP_RECORDS_COPY.void}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {showForm && (
        <form onSubmit={(e) => { void submit(e); }} noValidate aria-labelledby={formHeadingId} className="space-y-3 pt-4 border-t border-slate-800">
          <h4 id={formHeadingId} className="text-xs font-bold uppercase tracking-wider text-slate-300">{SSP_RECORDS_COPY.formHeading}</h4>
          <fieldset disabled={busy} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor={fieldId('submittedOn')} className={LABEL}>{SSP_RECORDS_COPY.fDate}</label>
              <input id={fieldId('submittedOn')} type="date" min="2017-01-01" max={today} value={date} onChange={(e) => setDate(e.target.value)} className={INPUT} {...errorProps('submittedOn')} />
              {fieldMessage('submittedOn')}
            </div>
            <div>
              <label htmlFor={fieldId('score')} className={LABEL}>{SSP_RECORDS_COPY.fScore}</label>
              <input id={fieldId('score')} type="number" min={-203} max={110} step={1} value={score} onChange={(e) => setScore(e.target.value)} className={INPUT} {...errorProps('score', scoreHintId)} />
              <p id={scoreHintId} className="mt-1 text-xs text-slate-400">
                {currentScore !== null
                  ? `The score on this screen is ${formatSprsScore({ score: currentScore })}. Enter the score you actually submitted in SPRS.`
                  : 'This program has no SPRS score on this screen yet (Not Scored). Enter the score you submitted.'}
              </p>
              {fieldMessage('score')}
            </div>
            <div>
              <label htmlFor={fieldId('sspVersionNumber')} className={LABEL}>{SSP_RECORDS_COPY.fVersion}</label>
              <select id={fieldId('sspVersionNumber')} value={version} onChange={(e) => setVersion(e.target.value)} className={INPUT} {...errorProps('sspVersionNumber', approvedVersions.length === 0 ? fieldId('version-hint') : undefined)}>
                <option value="">{SSP_RECORDS_COPY.fVersionNone}</option>
                {approvedVersions.map((v) => (
                  <option key={v.id} value={String(v.versionNumber)}>{`v${v.versionNumber}, approved ${(v.approvedAt ?? v.generatedAt).slice(0, 10)}`}</option>
                ))}
              </select>
              {approvedVersions.length === 0 && <p id={fieldId('version-hint')} className="mt-1 text-xs text-slate-400">{SSP_RECORDS_COPY.noApproved}</p>}
              {fieldMessage('sspVersionNumber')}
            </div>
            <div className="sm:col-span-3">
              <label htmlFor={fieldId('note')} className={LABEL}>{SSP_RECORDS_COPY.fNote}</label>
              <textarea id={fieldId('note')} rows={3} maxLength={SPRS_NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} className={INPUT} {...errorProps('note', `${noteWarnId} ${counterId}`)} />
              <p id={noteWarnId} className="text-xs text-amber-300">{SSP_RECORDS_COPY.noteWarn}</p>
              <p id={counterId} className="text-xs text-slate-400">{`${note.length} / ${SPRS_NOTE_MAX}`}</p>
              {fieldMessage('note')}
            </div>
          </fieldset>
          <ErrorNotice message={formError} />
          {done && <p role="status" className="text-xs text-emerald-300">{SSP_RECORDS_COPY.recorded}</p>}
          <button type="submit" disabled={busy} aria-busy={busy || undefined} className="btn-primary px-4 py-2 rounded-xl text-xs">
            {busy ? SSP_RECORDS_COPY.recording : SSP_RECORDS_COPY.record}
          </button>
        </form>
      )}

      {pendingVoid && (
        <ConfirmSspRecordDialog
          key={pendingVoid.id}
          text={voidConfirmText(pendingVoid)}
          tone="rose"
          onConfirm={() => onVoid(pendingVoid.id)}
          onClose={() => setPendingVoid(null)}
        />
      )}
    </section>
  );
};
