import { useCallback, useEffect, useRef, useState } from 'react';
import { keys as idbKeys } from 'idb-keyval';
import { clearOrganizationEvidence, useTenant } from '../context/TenantContext';
import { recordAuditEvent } from '../data/audit/auditLogger';
import type { AttachResult, LeftoverOrganization, ParkedOrganization } from '../data/leftoverOrganizationsView';
import { organizationReference } from '../data/organizationReference';
import { isUnfinishedDraft, normalizeOrgName } from '../data/tenantSync';
import { ApiClient } from '../services/apiClient';
import { findLeftoverOrganizations, leftoverTenant } from '../services/leftoverOrganizations';
import { listParkedOrganizations, parkedOrganization, removeOrganizationCache, removeParkedOrganization } from '../services/organizationCache';
import { tabOwnsStoredSession } from '../services/tabSession';
import type { AuditActionType } from '../types/audit';
import type { ComplianceFramework } from '../types/framework';

export interface LeftoverOrganizations {
  status: 'loading' | 'ready';
  parked: ParkedOrganization[];
  leftovers: LeftoverOrganization[];
  /** The server's full list of organizations could not be read, so no leftover is identified. */
  leftoversUnavailable: boolean;
  takeOver: (id: string) => Promise<AttachResult>;
  reattach: (id: string, input: { name: string; framework: ComplianceFramework }) => Promise<AttachResult>;
  /** False when the data could not be removed completely; the row then stays for another try. */
  remove: (id: string) => Promise<boolean>;
  refresh: () => void;
}

type Lists = Pick<LeftoverOrganizations, 'status' | 'parked' | 'leftovers' | 'leftoversUnavailable'>;
const NOTHING: Lists = { status: 'ready', parked: [], leftovers: [], leftoversUnavailable: false };

/** A reference that says nothing about the organization (an id can contain its name). */

/** The keys of the evidence files in this browser; none when they cannot be listed. No file is read. */
const evidenceKeys = (): Promise<string[]> => idbKeys().then((all) => all.map(String), () => []);
const evidenceCount = (all: readonly string[], id: string): number => all.filter((k) => k.startsWith(`pbc_evidence_${id}_`)).length;

/** Every organization id on this server; null when the list could not be read completely. */
const readServerIds = async (): Promise<Set<string> | null> => {
  try {
    const list = await ApiClient.listPlatformTenants();
    return list.truncated ? null : new Set(list.tenants.map((t) => t.id));
  } catch {
    return null;
  }
};

/**
 * Organizations whose data is still in this browser but which nobody can open: parked at a sign-out (#449) or in no list at
 * all (#448). Platform administrators only, confirmed with the server again at every action.
 */
export function useLeftoverOrganizations(): LeftoverOrganizations {
  const { isSuperAdmin, currentUser, currentTenant, tenants, attachBrowserOrganization } = useTenant();
  const [lists, setLists] = useState<Lists>({ ...NOTHING, status: 'loading' });
  const latest = useRef(0); // an older load that answers late changes nothing

  const load = useCallback(async () => {
    const seq = ++latest.current;
    if (!isSuperAdmin) return;
    setLists((prev) => ({ ...prev, status: 'loading' }));
    const [serverIds, stored] = await Promise.all([readServerIds(), evidenceKeys()]);
    // Browser storage is read after the awaits, so an action that finished meanwhile is already in it
    const parked = await Promise.all(listParkedOrganizations(localStorage, currentUser.id).map(async (row) => (
      { ...row, tag: await organizationReference(row.id), evidenceFiles: evidenceCount(stored, row.id) }
    )));
    const leftovers = await Promise.all((serverIds ? findLeftoverOrganizations(localStorage, serverIds) : []).map(async (row) => (
      { ...row, tag: await organizationReference(row.id), evidenceFiles: evidenceCount(stored, row.id) }
    )));
    if (seq === latest.current) setLists({ status: 'ready', parked, leftovers, leftoversUnavailable: !serverIds });
  }, [isSuperAdmin, currentUser.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const refresh = useCallback(() => {
    void load();
  }, [load]);

  /** Takes the row away at once, then reads everything again (which also supersedes a load already under way). */
  const settle = useCallback((id: string) => {
    setLists((prev) => ({ ...prev, parked: prev.parked.filter((r) => r.id !== id), leftovers: prev.leftovers.filter((r) => r.id !== id) }));
    void load();
  }, [load]);

  /** One ledger entry: ids as a short reference and counts only, never a name or another account. */
  const record = useCallback(async (ledgerTenantId: string, actionType: AuditActionType, id: string, source: 'parked' | 'leftover', evidenceFiles: number) => recordAuditEvent({
    tenantId: ledgerTenantId,
    actorId: currentUser.id,
    actorEmail: currentUser.email,
    actorRole: currentUser.roles[ledgerTenantId] || 'Operator',
    actionType,
    targetEntity: `BrowserOrganization:${await organizationReference(id)}`,
    newState: { source, evidenceFiles },
  }), [currentUser]);

  const takeOver = useCallback(async (id: string): Promise<AttachResult> => {
    const tenant = parkedOrganization(localStorage, id);
    if (!isSuperAdmin || !tenant) return 'refused';
    const evidenceFiles = evidenceCount(await evidenceKeys(), id);
    const result = await attachBrowserOrganization(tenant, () => record(id, 'BROWSER_ORGANIZATION_ATTACHED', id, 'parked', evidenceFiles));
    if (result === 'attached') settle(id);
    return result;
  }, [isSuperAdmin, attachBrowserOrganization, record, settle]);

  const reattach = useCallback(async (id: string, input: { name: string; framework: ComplianceFramework }): Promise<AttachResult> => {
    const name = input.name.trim();
    if (!isSuperAdmin || !name) return 'refused';
    if (tenants.some((t) => !isUnfinishedDraft(t) && normalizeOrgName(t.name) === normalizeOrgName(name))) return 'duplicate';
    const serverIds = await readServerIds();
    if (!serverIds || !findLeftoverOrganizations(localStorage, serverIds).some((r) => r.id === id)) return 'refused';
    const evidenceFiles = evidenceCount(await evidenceKeys(), id);
    const result = await attachBrowserOrganization(
      leftoverTenant(id, name, input.framework, new Date().toISOString()),
      () => record(id, 'BROWSER_ORGANIZATION_ATTACHED', id, 'leftover', evidenceFiles)
    );
    if (result === 'attached') settle(id);
    return result;
  }, [isSuperAdmin, tenants, attachBrowserOrganization, record, settle]);

  const remove = useCallback(async (id: string): Promise<boolean> => {
    if (!isSuperAdmin) return false;
    try {
      if ((await ApiClient.getPlatformStatus())?.isPlatformAdmin !== true) return false;
      if (!tabOwnsStoredSession()) return false; // another tab owns the browser's session now (#32)
      const parked = parkedOrganization(localStorage, id) !== null;
      if (!parked) {
        const serverIds = await readServerIds();
        if (!serverIds || !findLeftoverOrganizations(localStorage, serverIds).some((r) => r.id === id)) return false;
      }
      // The ledger entry first: without it nothing is removed
      await record(currentTenant.id, 'BROWSER_ORGANIZATION_REMOVED', id, parked ? 'parked' : 'leftover', evidenceCount(await evidenceKeys(), id));
      await clearOrganizationEvidence(id);
      if (!removeOrganizationCache(localStorage, id)) return false;
      if (parked && !removeParkedOrganization(localStorage, id)) return false;
      settle(id);
      return true;
    } catch {
      return false;
    }
  }, [isSuperAdmin, currentTenant.id, record, settle]);

  return { ...(isSuperAdmin ? lists : NOTHING), takeOver, reattach, remove, refresh };
}
