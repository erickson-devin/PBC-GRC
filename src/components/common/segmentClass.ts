/**
 * The look of a button in an aria-pressed view switch or filter group (role="group"): pressed is tinted, unpressed is slate.
 * Static strings so Tailwind sees every class.
 */
export const segmentClass = (pressed: boolean, tone: 'cyan' | 'amber' = 'cyan'): string =>
  `px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 ${
    pressed
      ? tone === 'amber'
        ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
        : 'bg-cyan-500/15 border-cyan-500/40 text-cyan-200'
      : 'bg-slate-800/60 border-slate-700 text-slate-300 hover:bg-slate-800'
  }`;
