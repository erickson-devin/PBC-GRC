import React from 'react';
import { useAssignments } from '../../hooks/useAssignments';
import { ASSIGNMENT_TEXT, REGISTER_LABELS } from '../../data/assignments/assignmentsUiView';
import type { RegisterId } from '../../types/assignments';
import { SspReviewerChipView } from '../ssp/SspReviewerChip';
import { useAssignControlProps } from './useAssignControlProps';

/**
 * The assigned reviewer of one register (#364) in the open program: a label for follow-up with no sign-off. Nothing on a browser-only organization
 * or without an open program (assignments belong to a program).
 */
export const RegisterReviewerChip: React.FC<{ registerId: RegisterId }> = ({ registerId }) => {
  const control = useAssignControlProps('register', registerId, 'reviewer', REGISTER_LABELS[registerId]);
  const { supported, status } = useAssignments();
  if (!supported || status === 'no_program') return null;
  return <SspReviewerChipView control={control} note={ASSIGNMENT_TEXT.registerReviewerNote} />;
};
