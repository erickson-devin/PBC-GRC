import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTenant } from '../context/TenantContext';
import { ApiClient, ApiError } from '../services/apiClient';
import type { CreateSspVersionInput, CreateSspVersionResponse, SspVersion } from '../types/sspVersions';

export type SspRecordsStatus = 'unsupported' | 'loading' | 'ready' | 'error';

interface UseSspVersions {
  /** 'unsupported' = organization stored only in this browser (no versions, no request). Disabled = 'loading' with no request. */
  status: SspRecordsStatus;
  /** Newest first, as the server lists them (deleted ones included, marked). */
  versions: SspVersion[];
  /** quiet: keep the list on screen while the same tenant and program reload. Resolves true when this request's data was applied. */
  reload: (quiet?: boolean) => Promise<boolean>;
  create: (input: CreateSspVersionInput) => Promise<CreateSspVersionResponse>;
  approve: (versionNumber: number) => Promise<void>;
  remove: (versionNumber: number) => Promise<void>;
}

/**
 * The active program's saved SSP versions (#361) of a server-backed organization. Does nothing until `enabled`, except `create`, which works
 * any time. A mutation that finds the version gone or changed (404, 409) reloads the list before it rejects. React state only; a failed load
 * never shows the server's message.
 */
export function useSspVersions({ enabled = true }: { enabled?: boolean } = {}): UseSspVersions {
  const { currentTenant, activeProgram } = useTenant();
  const tenantId = currentTenant.id;
  const programId = activeProgram?.id ?? null;
  const supported = Boolean(currentTenant.serverBacked);
  const scope = `${tenantId}|${programId ?? ''}`;

  const [versions, setVersions] = useState<SspVersion[]>([]);
  const [status, setStatus] = useState<SspRecordsStatus>(supported ? 'loading' : 'unsupported');
  const latest = useRef(0);
  const shown = useRef<string | null>(null);

  const reload = useCallback(async (quiet = false): Promise<boolean> => {
    const request = ++latest.current;
    if (!supported) {
      shown.current = null;
      setVersions([]);
      setStatus('unsupported');
      return false;
    }
    if (!enabled) {
      shown.current = null;
      setVersions([]);
      setStatus('loading');
      return false;
    }
    const keep = quiet && shown.current === scope;
    if (!keep) {
      shown.current = null;
      setVersions([]); // another program's versions never stay on screen
      setStatus('loading');
    }
    try {
      const next = await ApiClient.listSspVersions(tenantId, programId);
      if (request !== latest.current) return false; // a newer request superseded this one
      shown.current = scope;
      setVersions(next);
      setStatus('ready');
      return true;
    } catch {
      if (request !== latest.current) return false;
      if (!keep) setStatus('error'); // fixed state only; a failed quiet reload keeps the list on screen
      return false;
    }
  }, [tenantId, programId, supported, enabled, scope]);

  useEffect(() => {
    void reload(true); // quiet only takes effect for the scope already on screen
  }, [reload]);

  const afterConflict = useCallback((err: unknown) => {
    if (err instanceof ApiError && (err.status === 404 || err.status === 409)) void reload(true);
  }, [reload]);

  const create = useCallback(async (input: CreateSspVersionInput): Promise<CreateSspVersionResponse> => {
    let response: CreateSspVersionResponse;
    try {
      response = await ApiClient.createSspVersion(tenantId, input, programId);
    } catch (err: unknown) {
      afterConflict(err);
      throw err;
    }
    await reload(true);
    return response;
  }, [tenantId, programId, reload, afterConflict]);

  const approve = useCallback(async (versionNumber: number): Promise<void> => {
    try {
      await ApiClient.approveSspVersion(tenantId, versionNumber, programId);
    } catch (err: unknown) {
      afterConflict(err);
      throw err;
    }
    await reload(true);
  }, [tenantId, programId, reload, afterConflict]);

  const remove = useCallback(async (versionNumber: number): Promise<void> => {
    try {
      await ApiClient.deleteSspVersion(tenantId, versionNumber, programId);
    } catch (err: unknown) {
      afterConflict(err);
      throw err;
    }
    await reload(true);
  }, [tenantId, programId, reload, afterConflict]);

  return useMemo<UseSspVersions>(
    () => ({ status, versions, reload, create, approve, remove }),
    [status, versions, reload, create, approve, remove],
  );
}
