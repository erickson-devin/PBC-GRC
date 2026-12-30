import { listTenantMembers, listUserTenants } from './db';
import { listBlockedAccountIds } from './auth/localUsers';

/**
 * How many of the organizations these accounts own are left with no Tenant Owner who can sign in (#454): every Owner disabled or
 * dormant. An Owner with no local account counts as working. A number only, so it can be logged and returned. Read one organization
 * at a time, each under its own row policies.
 */
export async function countTenantsWithoutWorkingOwner(userIds: readonly string[]): Promise<number> {
  const owned = new Set<string>();
  for (const userId of userIds) {
    for (const t of await listUserTenants(userId)) if (t.role === 'TENANT_OWNER') owned.add(t.id);
  }
  let count = 0;
  for (const tenantId of owned) {
    const owners = (await listTenantMembers(tenantId)).filter((m) => m.role === 'TENANT_OWNER').map((m) => m.userId);
    const blocked = await listBlockedAccountIds(owners);
    if (owners.every((id) => blocked.has(id))) count += 1;
  }
  return count;
}
