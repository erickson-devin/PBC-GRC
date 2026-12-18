import React, { useState } from 'react';
import { HelpCircle } from 'lucide-react';
import { useAssessment } from '../../context/AssessmentContext';
import { useTenant } from '../../context/TenantContext';
import { DeferredMount, lazyScreen } from '../common/LazyScreen';

// The help text of every page is fetched when the dialog first opens (or in the background after sign-in), never in the first download
const PageHelpDialog = lazyScreen(() => import('../common/PageHelpDialog').then((m) => m.PageHelpDialog), { name: 'About this page', kind: 'dialog' });

const LABEL = 'About this page';

/** "About this page" (#368): one button in the header for every screen, for every role, whatever the program state and in browser-only organizations. Reads nothing from the server, stores nothing. */
export const PageHelpButton: React.FC = () => {
  const { activeTab } = useAssessment();
  const { activeFramework } = useTenant();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" aria-label={LABEL} title={LABEL}
        className="flex items-center gap-1.5 p-2 xl:px-2.5 xl:py-1.5 text-xs font-semibold text-slate-300 hover:text-white bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500">
        <HelpCircle className="w-4 h-4 text-cyan-300" aria-hidden="true" />
        <span className="hidden xl:inline">{LABEL}</span>
      </button>
      <DeferredMount when={open}>
        <PageHelpDialog isOpen={open} onClose={() => setOpen(false)} tab={activeTab} framework={activeFramework} />
      </DeferredMount>
    </>
  );
};
