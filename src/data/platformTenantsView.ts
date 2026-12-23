import type { PlatformTenantList } from '../services/apiClient';
import type { Tenant } from '../types/tenant';
import { isTenantSuspended } from './tenantSync';

/** Pure view logic for the organizations a platform administrator has not joined (#424). They live only in the console's component state. */

export const PLATFORM_LIST_TEXT = {
  loading: 'Loading the other enclaves on this server…',
  loadError: 'The other enclaves on this server could not be loaded, so only your own are listed and counted.',
  refreshError: 'The list of enclaves on this server could not be refreshed, so it may be out of date.',
} as const;

export type EnclaveStatusFilter = 'ALL' | 'ACTIVE' | 'SUSPENDED';

export interface OtherEnclave {
  id: string;
  name: string;
  suspended: boolean;
  members: string;
  marker: string;
  note: string;
}

/** The server's organizations that the console does not already show as a server-backed enclave. */
export function otherEnclaves(list: PlatformTenantList | null, tenants: readonly Tenant[]): OtherEnclave[] {
  const shown = new Set(tenants.filter((t) => t.serverBacked).map((t) => t.id));
  return (list?.tenants ?? []).filter((o) => !shown.has(o.id)).map((o) => ({
    id: o.id,
    name: o.name || o.id,
    suspended: o.suspendedAt !== null,
    members: `${o.memberCount} member${o.memberCount === 1 ? '' : 's'}`,
    marker: o.isMember ? 'Membership not loaded' : 'You are not a member',
    note: o.isMember
      ? 'You are a member, but this browser has not loaded the enclave. Reload the page to open it.'
      : 'You can only suspend or reactivate it. To open, edit or export it, you must be added as a member.',
  }));
}

export function filterOtherEnclaves(rows: readonly OtherEnclave[], status: EnclaveStatusFilter, search: string): OtherEnclave[] {
  const q = search.toLowerCase();
  return rows
    .filter((r) => status === 'ALL' || r.suspended === (status === 'SUSPENDED'))
    .filter((r) => r.name.toLowerCase().includes(q) || r.id.toLowerCase().includes(q));
}

export function enclaveCounts(tenants: readonly Tenant[], others: readonly OtherEnclave[]): { all: number; active: number; suspended: number } {
  const all = tenants.length + others.length;
  const suspended = tenants.filter(isTenantSuspended).length + others.filter((o) => o.suspended).length;
  return { all, active: all - suspended, suspended };
}

/** Names for the account events (#429): every organization the server listed, then the ones the console already shows, whose names win. */
export function enclaveNames(list: PlatformTenantList | null, tenants: readonly Tenant[]): Array<{ id: string; name: string }> {
  return [...(list?.tenants ?? []).map((o) => ({ id: o.id, name: o.name || o.id })), ...tenants.map((t) => ({ id: t.id, name: t.name }))];
}

/** The line above the table. Says when the server has more organizations than it listed. */
export function platformListSummary(list: PlatformTenantList): string {
  if (list.tenants.length === 0) return 'There are no enclaves on this server yet.';
  const n = list.tenants.filter((t) => !t.isMember).length;
  const joined = n === 0
    ? (list.truncated ? '' : 'You are a member of every enclave on this server.')
    : `This server has ${list.truncated ? 'at least ' : ''}${n} enclave${n === 1 ? '' : 's'} that you are not a member of.`;
  const more = list.truncated
    ? `Only the first ${list.tenants.length} enclaves by name were loaded. Search and filters do not find the others.`
    : '';
  return [joined, more].filter(Boolean).join(' ');
}
