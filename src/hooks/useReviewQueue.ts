import { useCallback, useEffect, useRef, useState } from 'react';
import { useTenant } from '../context/TenantContext';
import { ApiClient } from '../services/apiClient';
import type { ReviewQueueResponse } from '../types/reviewQueue';

type ReviewQueueLoad =
  | { status: 'unsupported' } // browser-only organization, or no active program
  | { status: 'loading' }
  | { status: 'ready'; data: ReviewQueueResponse }
  | { status: 'error' };

/** What waits for a person to confirm in the active program (#365), read once per mount and again on a tenant or program change. Every role reads. React state only: nothing is stored or logged, and nothing here confirms anything. */
export function useReviewQueue(): { load: ReviewQueueLoad; reload: () => Promise<void> } {
  const { currentTenant, activeProgram } = useTenant();
  const tenantId = currentTenant.id;
  const programId = activeProgram?.id ?? null;
  const serverBacked = Boolean(currentTenant.serverBacked) && programId !== null;
  const [load, setLoad] = useState<ReviewQueueLoad>(() => (serverBacked ? { status: 'loading' } : { status: 'unsupported' }));
  const latest = useRef(0);

  const reload = useCallback(async (): Promise<void> => {
    const request = ++latest.current;
    if (!serverBacked || !programId) {
      setLoad({ status: 'unsupported' });
      return;
    }
    setLoad({ status: 'loading' }); // another program's queue never stays on screen
    try {
      const data = await ApiClient.getReviewQueue(tenantId, programId);
      if (request !== latest.current) return;
      setLoad(data.programId === programId ? { status: 'ready', data } : { status: 'error' });
    } catch {
      if (request !== latest.current) return;
      setLoad({ status: 'error' });
    }
  }, [tenantId, programId, serverBacked]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { load, reload };
}
