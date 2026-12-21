import React, { useEffect, useId, useState } from 'react';
import { CheckCircle2, ListChecks, X } from 'lucide-react';
import { DialogOverlay, DialogTitle } from '../common/DialogOverlay';
import { DesignationPill } from './DesignationPill';
import type { CuiRegistry } from '../../data/cui/cuiRegistry';
import type { DataInventoryRecord } from '../../types/inventory';
import { CUI_INTERVIEW_INTRO, CUI_INTERVIEW_META, CUI_INTERVIEW_QUESTIONS } from '../../data/cui/cuiInterviewQuestions';
import {
  CUI_INTERVIEW_TEXT,
  INTERVIEW_ANSWER_CHOICES,
  answeredCount,
  exportQuestionNote,
  initialInterviewAnswers,
  interviewAddLabel,
  interviewCountText,
  interviewEmptyText,
  interviewFrameworkNote,
  interviewProgressText,
  interviewSuggestions,
  pickedIds,
  suggestionReasonLines,
  type CuiInterviewAnswer,
  type CuiInterviewAnswers,
  type CuiInterviewSuggestion,
} from '../../data/cui/cuiInterview';
import { bannerText, registryEntry } from '../../data/ssp/sspInventoryView';

interface CuiInterviewDialogProps {
  isOpen: boolean;
  onClose: () => void;
  record: DataInventoryRecord;   // the live prop, for prefill, the "already in" list and the ITAR / EAR notes
  registry: CuiRegistry;
  framework: string;             // the active program's framework, for the Level 1 note
  onAdd: (ids: string[]) => void;
}

type InterviewResult = ReturnType<typeof interviewSuggestions>;

const HEADING = 'text-xs font-bold uppercase tracking-wider text-slate-400';

const SuggestionRow: React.FC<{
  s: CuiInterviewSuggestion; inputId: string; checked: boolean; registry: CuiRegistry; answers: CuiInterviewAnswers;
  onTick: (categoryId: string, on: boolean) => void;
}> = ({ s, inputId, checked, registry, answers, onTick }) => {
  const entry = registryEntry(registry, s.categoryId);
  const name = entry?.category.name ?? s.categoryId;
  const marking = entry ? bannerText(entry.category) ?? s.categoryId : s.categoryId;
  return (
    <li className={`rounded-xl border p-3 ${s.tier === 'check' ? 'border-dashed border-amber-500/40 bg-amber-500/5' : 'border-slate-800 bg-slate-950/40'}`}>
      <div className="flex items-start gap-3">
        <input id={inputId} type="checkbox" checked={checked} onChange={(e) => onTick(s.categoryId, e.target.checked)} aria-describedby={`${inputId}-why`} className="mt-3 w-4 h-4 shrink-0 accent-brand-500" />
        <label htmlFor={inputId} className="flex-1 min-w-0 min-h-[44px] py-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold text-slate-200 cursor-pointer">
          <span>{name}</span>
          {marking !== name && <span className="font-mono text-[11px] font-normal text-slate-400">{marking}</span>}
          <DesignationPill designation={entry?.category.designation} />
        </label>
      </div>
      <ul id={`${inputId}-why`} className="mt-1 pl-7 space-y-1 text-[11px] text-slate-400 leading-relaxed">
        {suggestionReasonLines(s, answers).map((l) => (
          <li key={l.questionId}>
            {l.text}
            {l.checkWith && <> <span className="font-semibold text-amber-300">{CUI_INTERVIEW_TEXT.whereToLook}</span> {l.checkWith}</>}
          </li>
        ))}
      </ul>
    </li>
  );
};

interface CuiInterviewBodyProps {
  introId: string;
  answers: CuiInterviewAnswers;
  picked: readonly string[];
  result: InterviewResult;
  record: DataInventoryRecord;
  registry: CuiRegistry;
  framework: string;
  onAnswer: (questionId: string, a: CuiInterviewAnswer) => void;
  onTick: (categoryId: string, on: boolean) => void;
}

/** The questions and the suggestions, without the dialog shell (the shell portals to document.body, so a test renders this part). */
export const CuiInterviewBody: React.FC<CuiInterviewBodyProps> = ({ introId, answers, picked, result, record, registry, framework, onAnswer, onTick }) => {
  const uid = useId();
  const frameworkNote = interviewFrameworkNote(framework);
  const answered = answeredCount(answers);
  const empty = interviewEmptyText(answered, result);
  const suggested = result.suggestions.filter((s) => s.tier === 'suggest');
  const checking = result.suggestions.filter((s) => s.tier === 'check');
  const row = (s: CuiInterviewSuggestion) => (
    <SuggestionRow key={s.categoryId} s={s} inputId={`${uid}-pick-${s.categoryId}`} checked={picked.includes(s.categoryId)} registry={registry} answers={answers} onTick={onTick} />
  );
  return (
    <div className="flex-1 min-h-0 overflow-y-auto lg:overflow-hidden lg:grid lg:grid-cols-[minmax(0,1fr)_22rem] lg:grid-rows-[minmax(0,1fr)]">
      <div role="region" aria-label={CUI_INTERVIEW_TEXT.questionsLabel} className="lg:min-h-0 lg:overflow-y-auto px-5 sm:px-6 py-4 space-y-3">
        <div className="space-y-2 text-xs text-slate-300 leading-relaxed">
          <p>{CUI_INTERVIEW_INTRO}</p>
          <p id={introId}>{CUI_INTERVIEW_TEXT.howItWorks}</p>
          <p className="text-slate-400">{CUI_INTERVIEW_TEXT.notSaved}</p>
        </div>
        {frameworkNote && <p role="note" className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-300">{frameworkNote}</p>}
        <p className="text-[11px] text-slate-400">{interviewProgressText(answered, CUI_INTERVIEW_QUESTIONS.length)}</p>
        <ol className="space-y-3">
          {CUI_INTERVIEW_QUESTIONS.map((q, i) => {
            const a = answers[q.id];
            const name = `${uid}-${q.id}`;
            const note = exportQuestionNote(q, a, record);
            return (
              <li key={q.id}>
                <fieldset aria-describedby={`${name}-help`} className="rounded-xl border border-slate-800 bg-slate-950/40 p-3 sm:p-4 space-y-2">
                  <legend className="px-1 text-sm font-semibold text-slate-200 leading-snug">
                    <span className="text-slate-400">{i + 1}.</span> {q.prompt}
                  </legend>
                  <p id={`${name}-help`} className="px-1 text-xs text-slate-400 leading-relaxed">{q.help}</p>
                  <div className="flex flex-wrap gap-2 px-1 pt-1">
                    {INTERVIEW_ANSWER_CHOICES.map((o) => {
                      const on = a === o.value;
                      return (
                        <label key={o.value} className={`inline-flex items-center gap-2 min-h-[44px] px-3.5 rounded-xl border text-xs font-semibold cursor-pointer focus-within:ring-2 focus-within:ring-cyan-500 ${on ? 'border-brand-500/60 bg-brand-500/10 text-white' : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'}`}>
                          <input type="radio" name={name} value={o.value} checked={on} onChange={() => onAnswer(q.id, o.value)} className="w-4 h-4 accent-brand-500" />
                          {o.label}
                        </label>
                      );
                    })}
                  </div>
                  {a === 'unsure' && (
                    <p className="px-1 text-xs text-amber-300"><span className="font-semibold">{CUI_INTERVIEW_TEXT.whereToLook}</span> {q.checkWith}</p>
                  )}
                  {note && <p className={`px-1 text-xs ${note === 'matches' ? 'text-slate-400' : 'text-amber-300'}`}>{CUI_INTERVIEW_TEXT.exportNotes[note]}</p>}
                  <p className="px-1 text-[11px] text-slate-400"><span className="font-semibold">{CUI_INTERVIEW_TEXT.sourcesLabel}</span> {q.source}</p>
                </fieldset>
              </li>
            );
          })}
        </ol>
      </div>
      <div role="region" aria-label={CUI_INTERVIEW_TEXT.suggestionsLabel} tabIndex={0}
        className="lg:min-h-0 lg:overflow-y-auto border-t lg:border-t-0 lg:border-l border-slate-800 bg-slate-950/30 px-5 sm:px-6 py-4 space-y-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cyan-500">
        <h3 className="text-sm font-bold text-white">{CUI_INTERVIEW_TEXT.suggestionsHeading}</h3>
        {empty && <p className="text-xs text-slate-400">{empty}</p>}
        {suggested.length > 0 && (
          <section aria-labelledby={`${uid}-suggested`} className="space-y-2">
            <h4 id={`${uid}-suggested`} className={HEADING}>{CUI_INTERVIEW_TEXT.suggestedHeading} ({suggested.length})</h4>
            <p className="text-[11px] text-slate-400">{CUI_INTERVIEW_TEXT.suggestedIntro}</p>
            <ul className="space-y-2">{suggested.map(row)}</ul>
          </section>
        )}
        {checking.length > 0 && (
          <section aria-labelledby={`${uid}-check`} className="space-y-2">
            <h4 id={`${uid}-check`} className={HEADING}>{CUI_INTERVIEW_TEXT.checkHeading} ({checking.length})</h4>
            <p className="text-[11px] text-slate-400">{CUI_INTERVIEW_TEXT.checkIntro}</p>
            <ul className="space-y-2">{checking.map(row)}</ul>
          </section>
        )}
        {result.alreadySelected.length > 0 && (
          <section aria-labelledby={`${uid}-already`} className="space-y-2">
            <h4 id={`${uid}-already`} className={HEADING}>{CUI_INTERVIEW_TEXT.alreadyHeading} ({result.alreadySelected.length})</h4>
            <ul className="space-y-1 text-xs text-slate-300">
              {result.alreadySelected.map((id) => (
                <li key={id} className="flex flex-wrap items-center gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
                  <span>{registryEntry(registry, id)?.category.name ?? id}</span>
                  <span className="font-mono text-[11px] text-slate-400">{id}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
};

/** The questions that suggest CUI categories (#369). Answers live in this component only: not saved, not sent, not logged. Nothing is added until Add. */
export const CuiInterviewDialog: React.FC<CuiInterviewDialogProps> = ({ isOpen, onClose, record, registry, framework, onAdd }) => {
  const introId = useId();
  const [answers, setAnswers] = useState<CuiInterviewAnswers>(() => initialInterviewAnswers(record));
  const [overrides, setOverrides] = useState<Readonly<Record<string, boolean>>>({});
  // On each open, the export question takes the 1.4 ITAR / EAR answer if it is still unanswered; an answer given here wins
  useEffect(() => {
    if (isOpen) setAnswers((prev) => ({ ...initialInterviewAnswers(record), ...prev }));
  }, [isOpen]);
  if (!isOpen) return null;
  const result = interviewSuggestions(answers, record, registry);
  const picked = pickedIds(result.suggestions, overrides);
  const startOver = () => { setAnswers(initialInterviewAnswers(record)); setOverrides({}); };
  return (
    <DialogOverlay onClose={onClose} aria-describedby={introId} className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-950/80 backdrop-blur-sm">
      <div className="w-full max-w-4xl max-h-[85vh] flex flex-col bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl">
        <div className="flex items-start justify-between gap-3 px-5 sm:px-6 py-4 border-b border-slate-800 shrink-0">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider text-cyan-300 flex flex-wrap items-center gap-1.5">
              <ListChecks className="w-3.5 h-3.5" aria-hidden="true" />
              {CUI_INTERVIEW_TEXT.kicker}
              {!CUI_INTERVIEW_META.reviewed && (
                <span className="normal-case tracking-normal px-1.5 py-0.5 rounded bg-amber-500/10 border border-amber-500/30 text-[10px] font-semibold text-amber-300">{CUI_INTERVIEW_TEXT.draft}</span>
              )}
            </p>
            <DialogTitle as="h2" className="mt-1 text-lg font-extrabold text-white tracking-tight break-words">{CUI_INTERVIEW_TEXT.title}</DialogTitle>
          </div>
          <button type="button" onClick={onClose} className="modal-close-trigger shrink-0" aria-label={CUI_INTERVIEW_TEXT.close} title={CUI_INTERVIEW_TEXT.close}>
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>
        <CuiInterviewBody introId={introId} answers={answers} picked={picked} result={result} record={record} registry={registry} framework={framework}
          onAnswer={(id, a) => setAnswers((prev) => ({ ...prev, [id]: a }))}
          onTick={(id, on) => setOverrides((prev) => ({ ...prev, [id]: on }))} />
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 sm:px-6 py-3 border-t border-slate-800 shrink-0">
          <div className="min-w-0 space-y-0.5">
            <p role="status" aria-live="polite" className="text-xs font-semibold text-slate-200">{interviewCountText(result.suggestions.length, picked.length)}</p>
            <p className="text-[11px] text-slate-400">{CUI_INTERVIEW_TEXT.disclaimer}</p>
          </div>
          <div className="flex flex-wrap justify-end gap-2 shrink-0">
            <button type="button" onClick={startOver} className="btn-ghost min-h-[44px] px-3 py-2 text-xs">{CUI_INTERVIEW_TEXT.startOver}</button>
            <button type="button" onClick={onClose} className="btn-secondary min-h-[44px] px-4 py-2 text-xs">{CUI_INTERVIEW_TEXT.close}</button>
            <button type="button" onClick={() => onAdd(picked)} disabled={picked.length === 0} className="btn-primary min-h-[44px] px-4 py-2 text-xs">{interviewAddLabel(picked.length)}</button>
          </div>
        </div>
      </div>
    </DialogOverlay>
  );
};
