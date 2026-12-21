// The logic and the wording of the dialog that suggests CUI categories from questions (#369). Pure: the registry is a parameter, nothing here touches
// storage or the network, and nothing is logged. The answers are never saved: the dialog keeps them in React state only.

import type { DataInventoryRecord } from '../../types/inventory';
import type { CuiRegistry } from './cuiRegistry';
import { CUI_INTERVIEW_QUESTIONS, type CuiInterviewQuestion } from './cuiInterviewQuestions';

export type CuiInterviewAnswer = 'yes' | 'no' | 'unsure';
export type CuiInterviewAnswers = Readonly<Record<string, CuiInterviewAnswer>>; // missing key = not answered

export interface CuiInterviewSuggestion {
  categoryId: string;
  tier: 'suggest' | 'check';                          // 'suggest' iff some Yes answer reaches it through a rule without tier 'check'
  reasons: { questionId: string; reason: string }[];  // in question order
}

export const CUI_INTERVIEW_TEXT = {
  kicker: 'CUI categories',
  title: 'Find the CUI categories that may apply',
  draft: 'Draft wording, not yet reviewed',
  close: 'Close',
  howItWorks: 'Answer what you can about the work this system supports. A Yes ticks the categories it points to. Not sure lists them under Worth checking, unticked. Nothing is added until you press Add.',
  notSaved: 'Your answers are not saved: they are kept only while this section is open. Only the categories you add are saved to this SSP.',
  l1Note: 'This program is CMMC Level 1. If this system holds information in any CUI category, CMMC Level 2 applies to it instead.',
  questionsLabel: 'Questions',
  whereToLook: 'Where to look:',
  sourcesLabel: 'Sources:',
  exportNotes: {
    matches: 'Matches the Yes to ITAR or EAR in section 1.4.',
    answerFlags: 'Also answer the ITAR and EAR questions in section 1.4. These questions do not change them.',
    conflict: 'This answer differs from the ITAR and EAR answers in section 1.4. Check both.',
  },
  suggestionsHeading: 'Suggested categories',
  suggestionsLabel: 'Suggested categories',
  suggestedHeading: 'Suggested',
  suggestedIntro: 'Ticked because you answered Yes. Untick any that do not fit.',
  checkHeading: 'Worth checking',
  checkIntro: 'These may apply. They are not ticked: check the contract and the markings on the information first.',
  alreadyHeading: 'Already in your inventory',
  emptyNotStarted: 'Answer a question to see suggested categories.',
  emptyNone: 'Your answers do not point to any CUI category. If the contract or the documents carry CUI markings, add those categories from the list.',
  emptyAllSelected: 'Every category your answers point to is already in your inventory.',
  countNone: 'No categories to add.',
  disclaimer: 'Suggestions only. The contract and the markings on the information decide what is CUI.',
  startOver: 'Start over',
} as const;

export const INTERVIEW_ANSWER_CHOICES: ReadonlyArray<{ value: CuiInterviewAnswer; label: string }> = [
  { value: 'yes', label: 'Yes' },
  { value: 'no', label: 'No' },
  { value: 'unsure', label: 'Not sure' },
];

/** The export question starts as Yes when section 1.4 already says ITAR or EAR is handled; nothing else is pre-answered. */
export function initialInterviewAnswers(
  r: Pick<DataInventoryRecord, 'handlesItar' | 'handlesEar'>,
  questions: readonly CuiInterviewQuestion[] = CUI_INTERVIEW_QUESTIONS,
): CuiInterviewAnswers {
  const flagYes = r.handlesItar === true || r.handlesEar === true;
  const out: Record<string, CuiInterviewAnswer> = {};
  if (flagYes) for (const q of questions) if (q.prefill === 'itar_or_ear') out[q.id] = 'yes';
  return out;
}

/**
 * What the answers point to. A Yes contributes each rule at its own tier, a Not sure contributes each rule as "check", a No or no answer nothing.
 * One entry per category (first appearance in question order); categories already selected are listed apart; an id the registry lacks is dropped.
 */
export function interviewSuggestions(
  answers: CuiInterviewAnswers,
  record: Pick<DataInventoryRecord, 'categories'>,
  registry: CuiRegistry,
  questions: readonly CuiInterviewQuestion[] = CUI_INTERVIEW_QUESTIONS,
): { suggestions: CuiInterviewSuggestion[]; alreadySelected: string[] } {
  const known = new Set(registry.categories.map((c) => c.id));
  const selected = new Set(record.categories.map((c) => c.categoryId));
  const byId = new Map<string, CuiInterviewSuggestion>();
  const alreadySelected: string[] = [];
  for (const q of questions) {
    const a = answers[q.id];
    if (a !== 'yes' && a !== 'unsure') continue;
    for (const rule of q.suggests) {
      if (!known.has(rule.categoryId)) continue;
      if (selected.has(rule.categoryId)) {
        if (!alreadySelected.includes(rule.categoryId)) alreadySelected.push(rule.categoryId);
        continue;
      }
      const tier = a === 'yes' && rule.tier !== 'check' ? 'suggest' : 'check';
      const have = byId.get(rule.categoryId);
      if (!have) {
        byId.set(rule.categoryId, { categoryId: rule.categoryId, tier, reasons: [{ questionId: q.id, reason: rule.reason }] });
        continue;
      }
      if (tier === 'suggest') have.tier = 'suggest';
      if (!have.reasons.some((r) => r.questionId === q.id && r.reason === rule.reason)) have.reasons.push({ questionId: q.id, reason: rule.reason });
    }
  }
  return { suggestions: [...byId.values()], alreadySelected };
}

/** The number of questions answered (an id that is not a question is ignored). */
export function answeredCount(answers: CuiInterviewAnswers, questions: readonly CuiInterviewQuestion[] = CUI_INTERVIEW_QUESTIONS): number {
  return questions.filter((q) => answers[q.id] !== undefined).length;
}

export function interviewProgressText(answered: number, total: number): string {
  return `${answered} of ${total} questions answered.`;
}

/** The ids the Add button adds, in list order: a person's tick or untick wins; otherwise a Yes suggestion is ticked and a "worth checking" one is not. */
export function pickedIds(suggestions: readonly CuiInterviewSuggestion[], overrides: Readonly<Record<string, boolean>>): string[] {
  return suggestions.filter((s) => overrides[s.categoryId] ?? s.tier === 'suggest').map((s) => s.categoryId);
}

export function interviewAddLabel(n: number): string {
  return n === 0 ? 'Add categories' : `Add ${n} ${n === 1 ? 'category' : 'categories'}`;
}

export function interviewCountText(suggestionCount: number, pickedCount: number): string {
  if (suggestionCount === 0) return CUI_INTERVIEW_TEXT.countNone;
  return `${pickedCount} of ${suggestionCount} ${suggestionCount === 1 ? 'category' : 'categories'} ticked to add.`;
}

/** The text shown in place of the suggestion lists; null while there is something to suggest. */
export function interviewEmptyText(answered: number, result: { suggestions: readonly unknown[]; alreadySelected: readonly string[] }): string | null {
  if (result.suggestions.length > 0) return null;
  if (answered === 0) return CUI_INTERVIEW_TEXT.emptyNotStarted;
  if (result.alreadySelected.length > 0) return CUI_INTERVIEW_TEXT.emptyAllSelected;
  return CUI_INTERVIEW_TEXT.emptyNone;
}

type ExportQuestionNote = 'matches' | 'answerFlags' | 'conflict';

/** For the question linked to the 1.4 ITAR / EAR answers only: how this answer relates to them. It reads the flags and never changes them. */
export function exportQuestionNote(
  q: Pick<CuiInterviewQuestion, 'prefill'>,
  answer: CuiInterviewAnswer | undefined,
  r: Pick<DataInventoryRecord, 'handlesItar' | 'handlesEar'>,
): ExportQuestionNote | null {
  if (q.prefill !== 'itar_or_ear') return null;
  const flagYes = r.handlesItar === true || r.handlesEar === true;
  const bothNo = r.handlesItar === false && r.handlesEar === false;
  if (answer === 'yes') return flagYes ? 'matches' : bothNo ? 'conflict' : 'answerFlags';
  if (answer === 'no') return flagYes ? 'conflict' : null;
  return null;
}

export function interviewFrameworkNote(framework: string): string | null {
  return framework === 'CMMC_L1' ? CUI_INTERVIEW_TEXT.l1Note : null;
}

/** The reasons shown under a suggestion, each with where to look when its question was answered "Not sure". */
export function suggestionReasonLines(
  s: CuiInterviewSuggestion,
  answers: CuiInterviewAnswers,
  questions: readonly CuiInterviewQuestion[] = CUI_INTERVIEW_QUESTIONS,
): { questionId: string; text: string; checkWith: string | null }[] {
  return s.reasons.map((r) => ({
    questionId: r.questionId,
    text: r.reason,
    checkWith: answers[r.questionId] === 'unsure' ? questions.find((q) => q.id === r.questionId)?.checkWith ?? null : null,
  }));
}
