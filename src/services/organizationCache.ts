/**
 * What this browser keeps about one organization, and when it is removed without being asked (#430).
 *
 * After a complete GET /tenants answer, the cache (the browser-only audit ledger included) of every server-backed
 * organization the server no longer lists for this person is removed. Sign-out deletes the tenant registry, so a small
 * record of ids only, per account, survives sign-out and says which organizations were server-backed. Browser-only
 * organizations and ids found neither in that record nor in the cached list are never touched, and an organization
 * recorded for another account keeps its cache.
 *
 * Deliberately not removed here: IndexedDB evidence (`pbc_evidence_<id>_*`) and the failed-move notes. They may be the
 * only copy of unsent work (follow-up).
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

/** After a verified sync. Returns how many organizations were cleared. Never throws, never logs. */
export function reconcileOrganizationCaches(
  storage: ScrubStorage,
  listing: VerifiedTenantListing,
  cached: ReadonlyArray<Pick<Tenant, 'id' | 'serverBacked'>>
): number {
  try {
    const { userId, listedIds, memberIds } = listing;
    const read = readKnown(storage);
    const known = read ?? {};
    const failed: string[] = [];
    let cleared = 0;
    // An unreadable record deletes nothing: it is only written afresh
    if (read) {
      const listed = new Set(listedIds);
      const browserOnly = new Set(cached.filter((t) => t.serverBacked !== true).map((t) => t.id));
      const othersIds = new Set(Object.entries(known).filter(([user]) => user !== userId).flatMap(([, ids]) => ids));
      const candidates = new Set([...(known[userId] ?? []), ...cached.filter((t) => t.serverBacked === true).map((t) => t.id)]);
      for (const id of candidates) {
        if (listed.has(id) || browserOnly.has(id) || othersIds.has(id)) continue;
        if (removeOrganizationCache(storage, id)) cleared++;
        else failed.push(id); // stays recorded, so the next sync retries
      }
    }
    const mine = [...new Set([...memberIds, ...failed])];
    if (mine.length > 0) known[userId] = mine;
    else delete known[userId];
    if (Object.keys(known).length > 0) storage.setItem(KNOWN_KEY, JSON.stringify(known));
    else storage.removeItem(KNOWN_KEY);
    return cleared;
  } catch {
    return 0;
  }
}
