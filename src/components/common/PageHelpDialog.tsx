import React, { useId } from 'react';
import { HelpCircle, X } from 'lucide-react';
import { DialogOverlay, DialogTitle } from './DialogOverlay';
import { frameworkLabel } from '../../data/tenantFrameworkPolicy';
import { PAGE_HELP_TEXT, pageHelpView, type PageHelpView } from '../../data/pageHelp';
import type { NavigationTab } from '../../context/AssessmentContext';

interface PageHelpDialogProps {
  isOpen: boolean;
  onClose: () => void;
  tab: NavigationTab;
  framework: string;
}

/** The sections of one page's help, as plain text nodes: never HTML, never a link (the product may be offline). */
export const PageHelpBody: React.FC<{ view: PageHelpView }> = ({ view }) => {
  const uid = useId();
  const heading = 'text-xs font-bold uppercase tracking-wider text-slate-400';
  return (
    <div className="space-y-5 text-sm">
      <section aria-labelledby={`${uid}-purpose`} className="space-y-2">
        <h3 id={`${uid}-purpose`} className={heading}>{PAGE_HELP_TEXT.purposeHeading}</h3>
        {view.purpose.map((p) => <p key={p} className="text-slate-300 leading-relaxed break-words">{p}</p>)}
      </section>
      <section aria-labelledby={`${uid}-assessor`} className="space-y-2">
        <h3 id={`${uid}-assessor`} className={heading}>{PAGE_HELP_TEXT.assessorHeading}</h3>
        <ul className="list-disc pl-5 space-y-1 text-slate-300 leading-relaxed">
          {view.assessor.map((b) => <li key={b} className="break-words">{b}</li>)}
        </ul>
      </section>
      <section aria-labelledby={`${uid}-sources`} className="space-y-2">
        <h3 id={`${uid}-sources`} className={heading}>{PAGE_HELP_TEXT.sourcesHeading}</h3>
        <ul className="list-disc pl-5 space-y-1 text-slate-400 leading-relaxed">
          {view.sources.map((s) => <li key={s} className="break-words">{s}</li>)}
        </ul>
      </section>
      {view.goodToKnow.length > 0 && (
        <section aria-labelledby={`${uid}-good`} className="space-y-2">
          <h3 id={`${uid}-good`} className={heading}>{PAGE_HELP_TEXT.goodToKnowHeading}</h3>
          <ul className="list-disc pl-5 space-y-1 text-slate-300 leading-relaxed">
            {view.goodToKnow.map((g) => <li key={g} className="break-words">{g}</li>)}
          </ul>
        </section>
      )}
    </div>
  );
};

/** "About this page" (#368): offline help for the screen on show. Reads nothing from the server and stores nothing: reopening is the replay. */
export const PageHelpDialog: React.FC<PageHelpDialogProps> = ({ isOpen, onClose, tab, framework }) => {
  if (!isOpen) return null;
  const view = pageHelpView(tab, framework);
  return (
    <DialogOverlay onClose={onClose} onClick={onClose} className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-950/80 backdrop-blur-sm">
      <div onClick={(e) => e.stopPropagation()} className="w-full max-w-2xl max-h-[85vh] flex flex-col bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl">
        <div className="flex items-start justify-between gap-3 px-5 sm:px-6 py-4 border-b border-slate-800 shrink-0">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider text-cyan-300 flex items-center gap-1.5">
              <HelpCircle className="w-3.5 h-3.5" aria-hidden="true" />
              {PAGE_HELP_TEXT.kicker}
            </p>
            <DialogTitle as="h2" className="mt-1 text-lg font-extrabold text-white tracking-tight break-words">
              {view ? view.title : PAGE_HELP_TEXT.missingTitle}
            </DialogTitle>
            <p className="mt-0.5 text-xs text-slate-400">{PAGE_HELP_TEXT.forFramework(frameworkLabel(framework), view?.variant === 'GENERAL')}</p>
          </div>
          <button type="button" onClick={onClose} className="modal-close-trigger shrink-0" aria-label={PAGE_HELP_TEXT.close} title={PAGE_HELP_TEXT.close}>
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>
        <div role="region" aria-label={PAGE_HELP_TEXT.bodyLabel} tabIndex={0}
          className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-6 py-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cyan-500">
          {view ? <PageHelpBody view={view} /> : <p className="text-sm text-slate-300">{PAGE_HELP_TEXT.missingBody}</p>}
        </div>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 sm:px-6 py-3 border-t border-slate-800 shrink-0">
          <p className="text-xs text-slate-400">{PAGE_HELP_TEXT.disclaimer}</p>
          <button type="button" onClick={onClose} className="btn-base btn-secondary px-4 py-2 text-xs shrink-0 self-end sm:self-auto">
            {PAGE_HELP_TEXT.close}
          </button>
        </div>
      </div>
    </DialogOverlay>
  );
};
