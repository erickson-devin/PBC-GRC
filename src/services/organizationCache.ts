/**
 * What this browser keeps about one organization, and when it is removed without being asked (#430).
 *
 * After a complete GET /tenants answer, the cache (the browser-only audit ledger included) of every server-backed
 * organization the server no longer lists for this person is removed. Sign-out deletes the tenant registry, so a small
 * record of ids only, per account, survives sign-out and says which organizations were server-backed. Browser-only
 * organizations and ids found neither in that record nor in the cached list are never touched, and an organization
 * recorded for another account keeps its cache.
 *
 * The organization's IndexedDB evidence copies and what failed moves left for it go too (#432), even where they are the
 * only copy of unsent work. An id stays recorded until its evidence is confirmed gone.
 *
 * Nothing here is logged.
 */

import type { Tenant } from '../types/tenant';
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
  type ScrubStorage,
} from './browserStorageScrub';
import { removeFailedMovesTo } from './failedMoves';

const KNOWN_KEY = 'pbc_server_organizations_v1'; // { [userId]: organization ids }: ids only, kept across sign-out

function organizationCacheKeys(storage: ScrubStorage, id: string): string[] {
  const assessment = ASSESSMENT_KEY_PREFIX + id;
  const keys = [assessment, LEGACY_ASSESSMENT_KEY_PREFIX + id, LEDGER_KEY_PREFIX + id, FLEET_KEY_PREFIX + id,
    ENCLAVE_ASSETS_KEY_PREFIX + id, overlayFiltersStorageKey(id), activeProgramStorageKey(id)];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k && (k.startsWith(`${assessment}::`) || k.startsWith(catalogUpdateKeyPrefix(id)))) keys.push(k);
  }
  return keys;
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
