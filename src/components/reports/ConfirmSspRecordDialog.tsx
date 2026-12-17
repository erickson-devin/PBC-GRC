import React, { useId, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { DialogOverlay, DialogTitle } from '../common/DialogOverlay';
import { ErrorNotice } from '../common/ErrorNotice';
import type { ConfirmText } from '../../data/ssp/sspVersionsUiView';

interface ConfirmSspRecordDialogProps {
  text: ConfirmText;
  tone: 'emerald' | 'rose';
  /** Runs the change. The error text to show, or null when it is done (the dialog then closes). */
  onConfirm: () => Promise<string | null>;
  onClose: () => void;
}

const CONFIRM_TONE = {
  emerald: 'bg-emerald-950/40 text-emerald-300 border-emerald-800/50 hover:bg-emerald-900/50',
  rose: 'bg-rose-950/40 text-rose-300 border-rose-800/50 hover:bg-rose-900/50',
} as const;

/**
 * Confirmation before an SSP version is approved or deleted, or an SPRS submission is voided: says what changes, stays open (and ignores
 * Escape) while the change runs, closes when it is done and stays open with the reason when it was refused.
 */
export const ConfirmSspRecordDialog: React.FC<ConfirmSspRecordDialogProps> = ({ text, tone, onConfirm, onClose }) => {
  const descId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);

  // Always passed to DialogOverlay: an undefined onClose would drop this dialog from the Escape stack
  const handleCancel = () => {
    if (busyRef.current) return;
    onClose();
  };

  const handleConfirm = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    const failure = await onConfirm();
    busyRef.current = false;
    if (failure === null) {
      onClose();
      return;
    }
    setBusy(false);
    setError(failure);
  };

  return (
    <DialogOverlay
      role="alertdialog"
      onClose={handleCancel}
      aria-describedby={descId}
      className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-fadeIn"
    >
      <div aria-busy={busy} className="w-full max-w-md rounded-3xl bg-slate-900 border border-slate-800 p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
        <DialogTitle as="h3" className="text-sm font-bold text-white">{text.title}</DialogTitle>
        <div id={descId} className="space-y-3 text-xs text-slate-300 leading-relaxed">
          {text.body.map((line) => <p key={line}>{line}</p>)}
        </div>
        <ErrorNotice message={error} />
        <div className="flex items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            autoFocus
            onClick={handleCancel}
            disabled={busy}
            className="px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white transition-colors disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => { void handleConfirm(); }}
            disabled={busy}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${CONFIRM_TONE[tone]}`}
          >
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />}
            {busy ? text.busy : text.confirm}
          </button>
        </div>
      </div>
    </DialogOverlay>
  );
};
