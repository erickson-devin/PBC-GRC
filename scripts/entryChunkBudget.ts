import type { Plugin } from 'vite';

// Fails `npm run build` when the entry chunk (the file every visitor downloads first, sign-in page included) grows past a budget (#340).
// Vite's own 1500 kB warning stays for the other chunks, which are fetched on demand or are generated catalogs.
// Measured 2026-11-30: the entry was about 1520 kB before the screens were loaded on demand (the Vite warning limit is 1500 kB).
export const ENTRY_CHUNK_BUDGET_KB = 1000;

export interface BundleItem {
  type: string;
  fileName: string;
  isEntry?: boolean;
  code?: string;
}

/** The entry chunks larger than the budget. A kB is 1000 bytes, the unit Vite prints. */
export function entryChunksOverBudget(bundle: Record<string, BundleItem>, budgetKb: number): Array<{ fileName: string; kb: number }> {
  const over: Array<{ fileName: string; kb: number }> = [];
  for (const item of Object.values(bundle)) {
    if (item.type !== 'chunk' || item.isEntry !== true) continue;
    const kb = Buffer.byteLength(item.code ?? '', 'utf8') / 1000;
    if (kb > budgetKb) over.push({ fileName: item.fileName, kb });
  }
  return over;
}

export function entryChunkBudget(budgetKb: number = ENTRY_CHUNK_BUDGET_KB): Plugin {
  return {
    name: 'pbc-entry-chunk-budget',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const over = entryChunksOverBudget(bundle as unknown as Record<string, BundleItem>, budgetKb);
      if (over.length === 0) return;
      const list = over.map((o) => `${o.fileName} is ${o.kb.toFixed(1)} kB`).join('; ');
      this.error(`Entry chunk over budget: ${list}, the budget is ${budgetKb} kB. Load the screen on demand (lazyScreen in App.tsx) instead of raising the budget.`);
    },
  };
}
