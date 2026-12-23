import React from 'react';
import { PauseCircle } from 'lucide-react';
import { useTenant } from '../../context/TenantContext';
import { ErrorNotice } from '../common/ErrorNotice';

/**
 * Shown in place of the workspace while a platform administrator has suspended the organization (#416). The server refuses
 * every request for its data, so this only says why nothing is here and offers to check again.
 */
export const SuspendedOrganizationNotice: React.FC = () => {
  const { currentTenant, tenantSync, syncTenantsFromServer } = useTenant();
  return (
    <section aria-labelledby="suspended-organization-title" className="rounded-2xl bg-slate-900/60 border border-dashed border-slate-700 p-8 text-center space-y-3">
      <PauseCircle className="w-7 h-7 text-slate-400 mx-auto" aria-hidden="true" />
      <h2 id="suspended-organization-title" className="text-sm font-semibold text-white">This organization is suspended</h2>
      <p className="text-xs text-slate-400 max-w-xl mx-auto">
        A platform administrator has suspended {currentTenant.name}. Nobody in the organization can open or change its data until it is reactivated. Nothing has been deleted.
      </p>
      <p className="text-xs text-slate-400 max-w-xl mx-auto">
        Contact your platform administrator to ask about it. If you belong to another organization, you can switch to it from the top of the page.
      </p>
      <button
        type="button"
        onClick={() => void syncTenantsFromServer(undefined, { force: true })}
        disabled={tenantSync.status === 'syncing'}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors bg-slate-800/60 text-slate-200 border-slate-700 hover:bg-slate-800 hover:text-white disabled:opacity-50"
      >
        Check again
      </button>
      <ErrorNotice message={tenantSync.error} />
    </section>
  );
};
