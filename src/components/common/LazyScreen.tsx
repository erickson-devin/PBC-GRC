import React, { Suspense, useEffect, useState } from 'react';
import { DialogOverlay, DialogTitle } from './DialogOverlay';
import { LAZY_LOADING_DELAY_MS, LAZY_SCREEN_TEXT, isChunkLoadError, toChunkLoadError } from '../../utils/chunkLoad';

/**
 * Screens loaded on demand (#340): each one is its own file, fetched the first time it is shown, so the up-front download stays small.
 * Every screen carries its own loading state and its own download-failure card, so a failed download never blanks the rest of the app.
 */

/** page: a tab inside the workspace. dialog: a modal (or the same component shown as a tab with `embedded`). route: a whole screen. */
export type LazyScreenKind = 'page' | 'dialog' | 'route';

/** The props a dialog screen is known to take; the helper reads them without knowing the component's other props. */
interface DialogLikeProps {
  isOpen?: boolean;
  onClose?: () => void;
  embedded?: boolean;
}

const preloaders: Array<() => Promise<unknown>> = [];

export function lazyScreen<P extends object>(
  load: () => Promise<React.ComponentType<P>>,
  opts: { name: string; kind: LazyScreenKind },
): React.FC<P> {
  // One download per screen: React caches a failed import, so a retry would fail the same way. Reload is the way out.
  let started: Promise<React.ComponentType<P>> | null = null;
  const once = (): Promise<React.ComponentType<P>> => {
    if (!started) started = load().catch((cause: unknown) => { throw toChunkLoadError(cause); });
    return started;
  };
  const Lazy = React.lazy(() => once().then((C) => ({ default: C })));
  if (opts.kind !== 'route') preloaders.push(once);

  const Screen: React.FC<P> = (props) => {
    const dialog = props as DialogLikeProps;
    const variant = opts.kind === 'route' ? 'page' : opts.kind === 'dialog' && !dialog.embedded ? 'overlay' : 'inline';
    return (
      <LazyBoundary name={opts.name} kind={opts.kind} isOpen={dialog.isOpen} embedded={dialog.embedded} onClose={dialog.onClose}>
        <Suspense fallback={<ScreenLoading variant={variant} />}>
          <Lazy {...props} />
        </Suspense>
      </LazyBoundary>
    );
  };
  return Screen;
}

/** Fetches every registered screen in the background; a failure is ignored here and shows up only if the screen is opened. */
export function preloadScreens(): void {
  for (const start of preloaders) start().catch(() => undefined);
}

/** A live region that says nothing until the load has taken a moment, so a fast load never flashes. */
export const ScreenLoading: React.FC<{ variant: 'inline' | 'overlay' | 'page' }> = ({ variant }) => {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setLate(true), LAZY_LOADING_DELAY_MS);
    return () => window.clearTimeout(t);
  }, []);
  const text = variant === 'overlay' ? LAZY_SCREEN_TEXT.opening : LAZY_SCREEN_TEXT.loading;
  if (variant === 'overlay') {
    // Not a dialog and no focus trap: the page behind stays usable while the dialog's file arrives
    return (
      <div role="status" aria-live="polite" className="fixed inset-x-0 top-4 z-50 flex justify-center pointer-events-none">
        {late && <span className="px-4 py-2 rounded-full bg-slate-900 border border-slate-700 text-slate-300 text-sm shadow-lg">{text}</span>}
      </div>
    );
  }
  if (variant === 'page') {
    return (
      <div role="status" aria-live="polite" className="min-h-screen bg-slate-950 text-slate-400 flex items-center justify-center text-sm">
        {late ? text : ''}
      </div>
    );
  }
  return (
    <div role="status" aria-live="polite" className="py-16 text-center text-slate-400 text-sm">
      {late ? text : ''}
    </div>
  );
};

/** Mounts its children the first time `when` is true and keeps them mounted after, so a dialog's state survives close and reopen. */
export const DeferredMount: React.FC<{ when: boolean; children: React.ReactNode }> = ({ when, children }) => {
  const [on, setOn] = useState(when);
  if (when && !on) setOn(true);
  return on ? <>{children}</> : null;
};

interface LazyBoundaryProps extends DialogLikeProps {
  name: string;
  kind: LazyScreenKind;
  children: React.ReactNode;
}

/** Handles the failure to download a screen only. Any other error is thrown on, to the application's own error boundary. */
class LazyBoundary extends React.Component<LazyBoundaryProps, { error: unknown }> {
  state: { error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (!isChunkLoadError(error)) throw error;
    const { name, kind, isOpen, embedded, onClose } = this.props;
    const card = (
      <div role="alert" className="max-w-xl mx-auto rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6 text-sm text-slate-200 space-y-3">
        <h2 className="text-base font-bold text-white">{LAZY_SCREEN_TEXT.failedTitle(name)}</h2>
        <p>{LAZY_SCREEN_TEXT.failedBody}</p>
        <button type="button" onClick={() => window.location.reload()} className="px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-500 text-white font-semibold">
          {LAZY_SCREEN_TEXT.reload}
        </button>
      </div>
    );
    if (kind === 'route') return <div className="min-h-screen bg-slate-950 flex items-center justify-center p-6">{card}</div>;
    if (kind === 'page' || embedded) return <div className="py-8">{card}</div>;
    // A dialog that is closed shows nothing; one that is open can always be dismissed, so a failed download never traps the user
    if (isOpen === false) return null;
    return (
      <DialogOverlay role="alertdialog" onClose={onClose} className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-950/80 backdrop-blur-md overflow-y-auto">
        <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl p-6 space-y-3 max-h-[90vh] overflow-y-auto text-sm text-slate-200">
          <DialogTitle as="h3" className="text-base font-bold text-white">{LAZY_SCREEN_TEXT.failedTitle(name)}</DialogTitle>
          <p>{LAZY_SCREEN_TEXT.failedBody}</p>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl border border-slate-700 text-slate-300 hover:bg-slate-800">
              {LAZY_SCREEN_TEXT.close}
            </button>
            <button type="button" onClick={() => window.location.reload()} className="px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-500 text-white font-semibold">
              {LAZY_SCREEN_TEXT.reload}
            </button>
          </div>
        </div>
      </DialogOverlay>
    );
  }
}
