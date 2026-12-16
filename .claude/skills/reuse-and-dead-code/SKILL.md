---
name: reuse-and-dead-code
description: Keep PBC-GRC changes lean - find and reuse an existing helper, hook, component or route guard before writing a new one, and delete the exports, files, props and ApiClient methods a change leaves unused. Use before writing any new function, hook or component, after a refactor, rename or replacement, before committing a branch, or when the user asks about dead code, unused exports, duplication or cleanup.
---

# Reuse first, leave no dead code (PBC-GRC)

`tsc` already fails on unused locals and parameters (`noUnusedLocals`, `noUnusedParameters` in `tsconfig.json`). It cannot see an export nobody imports, a file nothing loads, or a second helper that does the same job as the first. This skill covers those.

## 1. Before writing new code: look for what exists

1. Describe the job in plain words (verb + noun: "format a control ID", "check the user can write", "confirm before delete").
2. Search, in this order:
   - `node floorplan/query.mjs find "<words>"` when `floorplan/` exists (it is local only and can lag; confirm in the code).
   - Grep the behaviour, not just the name you would pick: the key call (`canRoleWrite`, `queryWithProgram`, `DialogOverlay`), the error text, the regex.
   - The shared places: `src/utils/`, `src/hooks/`, `src/services/` (including `apiClient.ts`), `src/components/common/`, `server/middleware/`, `server/routes/tenantGuards.ts`, and the feature's own folder.
3. Decide:
   - **Fits**: call it.
   - **Almost fits**: extend it (a parameter, an option, a prop) and update its existing callers and tests; do not copy it.
   - **Nothing fits**: write the new one where the next person will look (the shared folder, not inside a component), and say in one line why nothing fit.

Never touch the frozen files to make something reusable (`server/ssp/{analyze,retrieval,retrieval53,controlMapper,gapAnalysis,prompts,scope,grounding}.ts`, `src/data/frameworks/**`, `src/data/stigs/**`): wrap them instead.

## 2. While changing code: delete what you orphan

When you replace, move, rename or stop calling something, in the same change remove:
- exports and whole files nothing imports any more;
- props no caller passes, state no one reads, CSS classes no markup uses;
- `ApiClient` methods and server routes no client calls (and their entry in `tests/programClient.test.ts` when scoped);
- `package.json` scripts that point at a deleted file, and a deleted suite's place in `test:all`.

No commented-out code, `_unused` renames, or `// TODO remove` stubs. Code used only by tests is not dead, but say so if its last production caller went away.

## 3. Check

```bash
npm run dead-code -- --base origin/main
npm run typecheck
```

`--base` reports only what the branch made unused; without it you get the whole codebase (expect older findings). Each finding in a file you touched is removed, or added to `scripts/findUnused.allow.json` with a reason when something loads it the compiler cannot see (a path string, a fork, a `package.json` script). Then run the suites that pinned the removed code, and `npm run build` after `.tsx` changes.

Before committing, the built-in `/simplify` command reviews the diff for reuse and simplification and can apply the fixes.
