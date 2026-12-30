import { writeControlAssessment } from '../controlAssessments';
import type { ProgramScope } from '../db';
import { VM_SNAPSHOT_CONTROLS, composeCommittedNotes } from '../vm/snapshot';
import { hashLiveControl } from './runner';
import { commitStaged, listStaged, updateJob } from './store';
import type { SspImportJob } from './types';

/**
 * The ONLY place an SSP import writes to the live control answers, and only for suggestions a reviewer accepted (or edited).
 *
 *  - It never changes a control's status: the document's text is not evidence that a practice is met. Only the
 *    implementation notes change (a control with no answer yet starts as NOT_STARTED).
 *    On the vulnerability-management snapshot controls the existing snapshot block is kept; status and role are passed
 *    as NULL and therefore never changed.
 *  - A suggestion is committed only if the control still looks the way it did when the suggestion was staged. If someone
 *    changed it meanwhile the item becomes CONFLICT and nothing is written for it.
 *  - Items that were rejected, are still pending or are in conflict are left alone.
 *  - Each item is one transaction (store.commitStaged): its decision, the control write, the history event and the new state
 *    commit together. An item decided otherwise, or committed by someone else, after the commit listed it is skipped.
 *  - It writes only into the program the import belongs to (the scope the job was read in); another program's controls are never touched.
 */
export interface CommitResult {
  committed: string[];
  conflicts: string[];
  /** Items whose decision changed while the commit ran: nothing was written for them. */
  skipped: string[];
}

export async function commitReviewedSuggestions(
  scope: ProgramScope,
  job: SspImportJob,
  reviewer: string,
  onlyIds?: string[],
  reviewerUserId: string | null = null
): Promise<CommitResult> {
  if (job.programId && job.programId !== scope.programId) throw new Error('The import belongs to another program');
  const result: CommitResult = { committed: [], conflicts: [], skipped: [] };
  const staged = (await listStaged(scope, job.id)).filter(
    (s) => (s.reviewState === 'ACCEPTED' || s.reviewState === 'EDITED') && (!onlyIds || onlyIds.includes(s.id))
  );
  if (staged.length === 0) return result;

  const updatedBy = `SSP import ${job.id} - reviewed by ${reviewer}`.slice(0, 255);

  for (const listed of staged) {
    const state = await commitStaged(scope, job.id, listed.id, async (item, client) => {
      const notes = item.reviewState === 'EDITED' ? (item.editedNotes ?? '') : item.suggestedNotes;
      // A vulnerability-management snapshot control keeps its snapshot block (docs/VULNERABILITY_MANAGEMENT.md, section 7.3):
      // the block is machine-owned, so any block inside the reviewed text is dropped and the one the control carried is re-appended.
      const keepsBlock = (VM_SNAPSHOT_CONTROLS as readonly string[]).includes(item.controlId);
      const written = await writeControlAssessment(
        scope,
        item.controlId,
        (locked) =>
          hashLiveControl(locked) !== item.baseHash
            ? null // changed since the suggestion was staged: nothing is written
            : { status: null, notes: keepsBlock ? composeCommittedNotes(locked?.notes ?? '', notes, null) : notes, role: null, updatedBy },
        { source: 'ssp-commit', actor: reviewer, userId: reviewerUserId },
        client,
      );
      return written !== null;
    });
    if (state === 'COMMITTED') result.committed.push(listed.id);
    else if (state === 'CONFLICT') result.conflicts.push(listed.id);
    else result.skipped.push(listed.id);
  }

  // The job is done once nothing is waiting for a decision any more
  const remaining = (await listStaged(scope, job.id)).filter((s) => ['PENDING', 'ACCEPTED', 'EDITED', 'CONFLICT'].includes(s.reviewState));
  if (result.committed.length > 0 && remaining.length === 0) await updateJob(scope, job.id, { status: 'COMMITTED' });

  console.log(`[SSP Import] ${job.id}: committed ${result.committed.length} control(s), ${result.conflicts.length} conflict(s), ${result.skipped.length} skipped`);
  return result;
}
