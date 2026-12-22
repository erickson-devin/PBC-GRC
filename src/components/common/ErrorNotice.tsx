import React from 'react';
import { AlertCircle, AlertTriangle } from 'lucide-react';

interface ErrorNoticeProps {
  message: string | null | undefined;
  className?: string;
  /** 'warning': an amber, non-blocking notice announced politely (role="status"). Default 'error'. */
  tone?: 'error' | 'warning';
}

/**
 * Inline error banner for forms (failed API calls, validation). Announced to screen readers via role="alert".
 * The warning tone is an amber notice announced politely instead. Renders nothing when there is no message.
 */
export const ErrorNotice: React.FC<ErrorNoticeProps> = ({ message, className = '', tone = 'error' }) => {
  if (!message) return null;
  if (tone === 'warning') {
    return (
      <div
        role="status"
        className={`flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200 ${className}`}
      >
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
        <span>{message}</span>
      </div>
    );
  }
  return (
    <div
      role="alert"
      className={`flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300 ${className}`}
    >
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
};
