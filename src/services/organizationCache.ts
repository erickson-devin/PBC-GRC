/**
 * What this browser keeps about one organization, and when it is removed without being asked (#430).
 *
 * After a complete GET /tenants answer, the cache (the browser-only audit ledger included) of every server-backed
 * organization the server no longer lists for this person is removed. Sign-out drops server organizations from the tenant
 * registry, so a small record of ids only, per account, survives sign-out and says which organizations were server-backed.
 * Browser-only organizations have no other copy: sign-out parks them in the registry for that account (#435). Those and
 * ids found neither in that record nor in the cached list are never touched, and an organization recorded for another
 * account keeps its cache.
 *
 * The organization's IndexedDB evidence copies and what failed moves left for it go too (#432), even where they are the
 * only copy of unsent work. An id stays recorded until its evidence is confirmed gone.
 *
 * Nothing here is logged.
 */

import type { Tenant, TenantRole, User } from '../types/tenant';
import type { VerifiedTenantListing } from '../data/tenantSync';
import { overlayFiltersStorageKey } from '../data/browserOverlays';
import { activeProgramStorageKey } from '../data/programSync';
import { catalogUpdateKeyPrefix } from '../data/cmmcGuide/catalogUpdateReview';
import {
  ASSESSMENT_KEY_PREFIX,
  ENCLAVE_ASSETS_KEY_PREFIX,
  FLEET_KEY_PREFIX,
  LEDGER_KEY_PREFIX,
  LEGACY_ASSESSMENT_KEY_PREFIX,
  TENANT_REGISTRY_KEYS,
  type ScrubStorage,
} from './browserStorageScrub';
import { removeFailedMovesTo } from './failedMoves';

const KNOWN_KEY = 'pbc_server_organizations_v1'; // { [userId]: organization ids }: ids only, kept across sign-out

function organizationCacheKeys(storage: ScrubStorage, id: string): string[] {
  const assessment = ASSESSMENT_KEY_PREFIX + id;
  const keys = [LEGACY_ASSESSMENT_KEY_PREFIX + id, LEDGER_KEY_PREFIX + id, FLEET_KEY_PREFIX + id,
    ENCLAVE_ASSETS_KEY_PREFIX + id, overlayFiltersStorageKey(id), activeProgramStorageKey(id)];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k && (k.startsWith(`${assessment}::`) || k.startsWith(catalogUpdateKeyPrefix(id)))) keys.push(k);
  }
  // The assessment cache goes last: after a removal that stopped part way the organization is still found (#448)
  return [...keys, assessment];
}

/** Removes every browser-storage key of one organization. False when anything stayed. Never throws, never logs. */
export function removeOrganizationCache(storage: ScrubStorage, id: string): boolean {
  try {
    const keys = organizationCacheKeys(storage, id);
    for (const k of keys) storage.removeItem(k);
    return keys.every((k) => storage.getItem(k) === null);
  } catch {
    return false;
  }
}

const isParkedEntry = (t: Tenant): boolean => typeof t?.id === 'string' && t.serverBacked !== true && typeof t.parkedFor?.userId === 'string';

/** The browser-only registry entries parked at a sign-out; empty when the registry cannot be read. */
function parkedEntries(storage: ScrubStorage): Tenant[] {
  try {
    const list = JSON.parse(storage.getItem(TENANT_REGISTRY_KEYS[0]) ?? '[]') as Tenant[];
    return list.filter(isParkedEntry);
  } catch {
    return [];
  }
}

/** The list plus every parked entry it does not hold, so writing it to the registry keeps them. A first-run draft displaces none. */
export function withParkedOrganizations(storage: ScrubStorage, list: ReadonlyArray<Tenant>): Tenant[] {
  const held = new Set(list.filter((t) => t.isConfigured !== false).map((t) => t.id));
  return [...list, ...parkedEntries(storage).filter((t) => !held.has(t.id))];
}

/**
 * At sign-out: the registry keeps only the browser-only organizations, parked for this account with its role, and those
 * already parked for others. Never throws; a failed write leaves the old value.
 */
export function parkBrowserOnlyOrganizations(storage: ScrubStorage, list: ReadonlyArray<Tenant>, user: Pick<User, 'id' | 'roles'>): void {
  try {
    // No account to park for (the stored user was already gone): parked for nobody, so the data is still protected
    const userId = user?.id ?? '';
    const parked = list
      .filter((t) => t.serverBacked !== true && t.isConfigured !== false)
      .map((t) => {
        const role = user?.roles?.[t.id];
        return { ...t, parkedFor: { userId, ...(role ? { role } : {}) } };
      });
    const next = withParkedOrganizations(storage, parked);
    if (next.length > 0) storage.setItem(TENANT_REGISTRY_KEYS[0], JSON.stringify(next));
    else storage.removeItem(TENANT_REGISTRY_KEYS[0]);
  } catch {
    // storage unavailable: the old value stays
  }
}

/** The organizations parked for one account, unparked, and the roles it had in them. */
export function parkedOrganizationsOf(storage: ScrubStorage, userId: string): { tenants: Tenant[]; roles: Record<string, TenantRole> } {
  const tenants: Tenant[] = [];
  const roles: Record<string, TenantRole> = {};
  for (const { parkedFor, ...tenant } of parkedEntries(storage)) {
    if (!userId || parkedFor?.userId !== userId) continue;
    tenants.push(tenant);
    if (parkedFor.role) roles[tenant.id] = parkedFor.role;
  }
  return { tenants, roles };
}

/** One row of an organization whose data only this browser holds: an id and a date, never a name. */
export interface LeftoverSummary { id: string; lastSaved: string | null }

/** When the organization's cache was last saved; null when there is no cache or no valid date. Never throws. */
export function cacheLastSaved(storage: ScrubStorage, id: string): string | null {
  try {
    const saved = (JSON.parse(storage.getItem(ASSESSMENT_KEY_PREFIX + id) ?? 'null') as { lastSaved?: unknown } | null)?.lastSaved;
    return typeof saved === 'string' && !Number.isNaN(Date.parse(saved)) ? saved : null;
  } catch {
    return null;
  }
}

/** Every parked organization, for any account: no name and no user id leave this module (#449). */
export function listParkedOrganizations(storage: ScrubStorage, userId: string): (LeftoverSummary & { parkedFor: 'this_account' | 'other_account' | 'nobody' })[] {
  return parkedEntries(storage).map(({ id, parkedFor }) => ({
    id,
    lastSaved: cacheLastSaved(storage, id),
    parkedFor: !parkedFor?.userId ? 'nobody' : parkedFor.userId === userId ? 'this_account' : 'other_account',
  }));
}

/** The parked entry as the organization it was, or null. */
export function parkedOrganization(storage: ScrubStorage, id: string): Tenant | null {
  const found = parkedEntries(storage).find((t) => t.id === id);
  if (!found) return null;
  const { parkedFor, ...tenant } = found;
  return tenant;
}

/** Rewrites the registry without that parked entry. False when it is not parked or the write fails; unparked entries stay. */
export function removeParkedOrganization(storage: ScrubStorage, id: string): boolean {
  try {
    const list = JSON.parse(storage.getItem(TENANT_REGISTRY_KEYS[0]) ?? '[]') as Tenant[];
    const next = list.filter((t) => !(t?.id === id && isParkedEntry(t)));
    if (next.length === list.length) return false;
    if (next.length > 0) storage.setItem(TENANT_REGISTRY_KEYS[0], JSON.stringify(next));
    else storage.removeItem(TENANT_REGISTRY_KEYS[0]);
    return true;
  } catch {
    return false;
  }
}

/** The per-account record: empty when there is none, null when it cannot be read. */
function readKnown(storage: ScrubStorage): Record<string, string[]> | null {
  try {
    const raw = storage.getItem(KNOWN_KEY);
    if (raw === null) return {};
    const known = JSON.parse(raw) as unknown;
    if (!known || typeof known !== 'object' || Array.isArray(known)) return null;
    const valid = Object.values(known).every((ids) => Array.isArray(ids) && ids.every((id) => typeof id === 'string'));
    return valid ? (known as Record<string, string[]>) : null;
  } catch {
    return null;
  }
}

/** Ids recorded as server organizations for any account; null when the record cannot be read. */
export function recordedServerOrganizationIds(storage: ScrubStorage): Set<string> | null {
  const known = readKnown(storage);
  return known ? new Set(Object.values(known).flat()) : null;
}

function writeKnown(storage: ScrubStorage, known: Record<string, string[]>, userId: string, ids: string[]): void {
  if (ids.length > 0) known[userId] = ids;
  else delete known[userId];
  if (Object.keys(known).length > 0) storage.setItem(KNOWN_KEY, JSON.stringify(known));
  else storage.removeItem(KNOWN_KEY);
}

/**
 * After a verified sync. Returns the organizations whose browser-storage keys were removed. They stay recorded until
 * removeDroppedOrganizations confirms their evidence is gone. Never throws, never logs.
 */
export function reconcileOrganizationCaches(
  storage: ScrubStorage,
  listing: VerifiedTenantListing,
  cached: ReadonlyArray<Pick<Tenant, 'id' | 'serverBacked'>>
): string[] {
  const cleared: string[] = [];
  try {
    const { userId, listedIds, memberIds } = listing;
    const read = readKnown(storage);
    const known = read ?? {};
    const failed: string[] = [];
    // An unreadable record deletes nothing: it is only written afresh
    if (read) {
      // Listed, browser-only, or recorded for another account
      const keep = new Set([
        ...listedIds,
        ...cached.filter((t) => t.serverBacked !== true).map((t) => t.id),
        ...Object.entries(known).filter(([user]) => user !== userId).flatMap(([, ids]) => ids),
      ]);
      const candidates = new Set([...(known[userId] ?? []), ...cached.filter((t) => t.serverBacked === true).map((t) => t.id)]);
      for (const id of candidates) {
        if (keep.has(id)) continue;
        const cacheGone = removeOrganizationCache(storage, id);
        const movesGone = removeFailedMovesTo(storage, id, keep);
        (cacheGone && movesGone ? cleared : failed).push(id);
      }
    }
    writeKnown(storage, known, userId, [...new Set([...memberIds, ...cleared, ...failed])]);
  } catch {
    // What was cleared is still reported, so its evidence goes too
  }
  return cleared;
}

/**
 * The whole removal: browser storage at once, then each organization's evidence. `clearEvidence` rejects on failure. An id
 * leaves the record only when its evidence is gone and the sync is still current; otherwise the next sync retries.
 */
export async function removeDroppedOrganizations(
  storage: ScrubStorage,
  listing: VerifiedTenantListing,
  cached: ReadonlyArray<Pick<Tenant, 'id' | 'serverBacked'>>,
  clearEvidence: (id: string) => Promise<void>,
  isCurrent: () => boolean
): Promise<void> {
  for (const id of reconcileOrganizationCaches(storage, listing, cached)) {
    try {
      if (!isCurrent()) return;
      await clearEvidence(id);
      if (!isCurrent()) return;
      const known = readKnown(storage);
      if (known) writeKnown(storage, known, listing.userId, (known[listing.userId] ?? []).filter((k) => k !== id));
    } catch {
      // Still recorded: the next sync retries
    }
  }
}
