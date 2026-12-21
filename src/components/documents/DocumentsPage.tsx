import React, { useEffect, useState } from 'react';
import { LibraryBig, ListChecks } from 'lucide-react';
import { useTenant } from '../../context/TenantContext';
import { usePendingFocusContext } from '../../context/AssessmentContext';
import { ErrorBoundary } from '../common/ErrorBoundary';
import { DocumentRegisterPanel } from './DocumentRegisterPanel';
import { ExpectedDocumentsPanel } from './ExpectedDocumentsPanel';
import { segmentClass } from '../common/segmentClass';

/**
 * The Document Register tab (#240, #250): the organization's register and the open program's expected-documents checklist. The register is
 * organization-wide, so this tab is not program-scoped; the checklist says so itself when no program is open.
 */
export const DocumentsPage: React.FC = () => {
  const { activeProgram } = useTenant();
  // A request for a checklist entry (the SSP diagrams panel) opens the page on the checklist; reading it here does not consume it
  const pf = usePendingFocusContext()?.pendingFocus ?? null;
  const [view, setView] = useState<'register' | 'expected'>(() => (pf?.kind === 'expected_document' ? 'expected' : 'register'));
  useEffect(() => { if (pf?.kind === 'expected_document') setView('expected'); }, [pf?.seq, pf?.kind]);
  return (
    <div className="space-y-4">
      <div role="group" aria-label="Document view" className="flex flex-wrap gap-2">
        <button type="button" aria-pressed={view === 'register'} onClick={() => setView('register')} className={segmentClass(view === 'register')}>
          <LibraryBig className="w-3.5 h-3.5 inline mr-1" aria-hidden="true" />
          Register
        </button>
        <button type="button" aria-pressed={view === 'expected'} onClick={() => setView('expected')} className={segmentClass(view === 'expected')}>
          <ListChecks className="w-3.5 h-3.5 inline mr-1" aria-hidden="true" />
          Expected documents
        </button>
      </div>
      <ErrorBoundary name="Document Register" variant="panel" resetKeys={[activeProgram?.id, view]}>
        {view === 'register' ? <DocumentRegisterPanel /> : <ExpectedDocumentsPanel />}
      </ErrorBoundary>
    </div>
  );
};
