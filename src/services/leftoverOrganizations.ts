/**
 * Assessment caches no registry entry and no record of server organizations points at (#448): an older version left them
 * at sign-out, or their server has since been reinstalled. A platform administrator may re-attach one as a browser-only
 * organization. Pure module: the storage is injected. Never throws, never logs.
 */

import { getFrameworkControls } from '../data/frameworks';
import { PROGRAM_FRAMEWORKS } from '../data/tenantFrameworkPolicy';
import type { AssessmentState } from '../types/cmmc';
import type { ComplianceFramework } from '../types/framework';
import type { Tenant } from '../types/tenant';
import { ASSESSMENT_KEY_PREFIX, registeredTenantIds, type ScrubStorage } from './browserStorageScrub';
import { readFailedControlMoves, readFailedMoves } from './failedMoves';
import { cacheLastSaved, recordedServerOrganizationIds, type LeftoverSummary } from './organizationCache';

export interface FoundLeftover extends LeftoverSummary {
  answeredControls: number;
  suggestedFramework: ComplianceFramework | null;
}

/**
 * The framework whose controls cover the most answered ids. Every CMMC Level 1 id is a Level 2 id too, so among equals the
 * one whose controls all belong to the others wins; any other tie, or no match, is null.
 */
function suggestFramework(answered: readonly string[], catalog: ReadonlyArray<readonly [ComplianceFramework, Set<string>]>): ComplianceFramework | null {
  const scored = catalog.map(([framework, ids]) => ({ framework, ids, hits: answered.filter((id) => ids.has(id)).length }));
  const best = Math.max(0, ...scored.map((s) => s.hits));
  if (best === 0) return null;
  const top = scored.filter((s) => s.hits === best);
  return top.find((a) => top.every((b) => [...a.ids].every((id) => b.ids.has(id))))?.framework ?? null;
}

/**
 * Organizations with something to lose that nothing knows: not registered (parked entries are), not recorded as a server
 * organization for any account, not on this server, not part of a failed move, and without the marks a server organization
 * leaves in its cache. An unreadable registry or record finds nothing.
 */
export function findLeftoverOrganizations(storage: ScrubStorage, serverIds: ReadonlySet<string>): FoundLeftover[] {
  try {
    const registered = registeredTenantIds(storage);
    const recorded = recordedServerOrganizationIds(storage);
    if (!registered || !recorded) return [];
    const moved = new Set([...readFailedMoves(storage), ...readFailedControlMoves(storage)].flatMap((r) => [r.fromTenantId, r.toTenantId]));

    const ids = new Set<string>();
    const withPrograms = new Set<string>();
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key || !key.startsWith(ASSESSMENT_KEY_PREFIX)) continue;
      const rest = key.slice(ASSESSMENT_KEY_PREFIX.length);
      const id = rest.split('::')[0];
      if (!id) continue;
      ids.add(id);
      if (rest !== id) withPrograms.add(id);
    }

    const catalog = PROGRAM_FRAMEWORKS.map((f) => [f, new Set(getFrameworkControls(f).map((c) => c.id))] as const);
    const out: FoundLeftover[] = [];
    for (const id of ids) {
      if (registered.has(id) || recorded.has(id) || serverIds.has(id) || moved.has(id) || withPrograms.has(id)) continue;
      try {
        const state = JSON.parse(storage.getItem(ASSESSMENT_KEY_PREFIX + id) ?? 'null') as Partial<AssessmentState> | null;
        if (!state || state.objectivesMigratedAt || state.sspMetadataMigratedAt) continue;
        const answered = Object.entries(state.controls ?? {})
          .filter(([, c]) => typeof c?.status === 'string' && c.status !== 'NOT_STARTED')
          .map(([controlId]) => controlId);
        const narratives = Object.values(state.objectives ?? {}).some((o) => Boolean(o?.implementationNarrative?.trim()));
        const evidence = Array.isArray(state.evidenceIndex) && state.evidenceIndex.length > 0;
        if (answered.length === 0 && !narratives && !evidence) continue;
        out.push({ id, lastSaved: cacheLastSaved(storage, id), answeredControls: answered.length, suggestedFramework: suggestFramework(answered, catalog) });
      } catch {
        // a malformed cache is not offered
      }
    }
    return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  } catch {
    return [];
  }
}

/** The browser-only organization a leftover cache is re-attached as, under its old id so that everything keyed by it is found. */
export function leftoverTenant(id: string, name: string, framework: ComplianceFramework, nowIso: string): Tenant {
  return {
    id,
    name,
    cageCode: '',
    samStatus: 'NOT_REGISTERED',
    systemName: '',
    systemOwner: '',
    industry: '',
    createdAt: nowIso,
    updatedAt: nowIso,
    isConfigured: true,
    serverBacked: false,
    primaryFramework: framework,
    enabledFrameworks: [framework],
  };
}
