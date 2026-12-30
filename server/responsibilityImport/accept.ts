import { writeObjectiveLabels } from '../controlObjectives';
import type { ProgramScope } from '../db';
import type { ResponsibilitySuggestion } from '../../src/types/responsibilityImport';
import { setReviewState, type ImportActor } from './store';

/** Thrown inside the label's transaction, so that it rolls back. */
class AlreadyDecided extends Error {}

/**
 * Accepts a suggestion: the objective's label and the decision are one transaction, so a suggestion decided meanwhile changes nothing.
 * The label is recorded in the objective history as a person's change (source 'human', no new source value).
 */
export async function acceptSuggestion(
  scope: ProgramScope,
  s: ResponsibilitySuggestion,
  replace: boolean,
  who: ImportActor
): Promise<ResponsibilitySuggestion | 'label_conflict' | 'already_decided'> {
  const accepted: { suggestion: ResponsibilitySuggestion | null } = { suggestion: null };
  try {
    await writeObjectiveLabels(
      scope,
      [{ objectiveId: s.objectiveId, controlId: s.controlId, responsibility: s.responsibility, providerVendorId: s.providerVendorId }],
      { source: 'human', ...who },
      {
        replace,
        dropUnknownProvider: true,
        finish: async (client, [label]) => {
          if (label.result === 'kept_existing') return;
          accepted.suggestion = await setReviewState(scope, s.importId, s.id, 'ACCEPTED', who, client);
          if (!accepted.suggestion) throw new AlreadyDecided();
        },
      }
    );
  } catch (err) {
    if (err instanceof AlreadyDecided) return 'already_decided';
    throw err;
  }
  return accepted.suggestion ?? 'label_conflict';
}
