import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTenant } from '../context/TenantContext';
import { ApiClient, ApiError } from '../services/apiClient';
import { assetBackendMode, getAssetBackend, subscribeAssets } from '../services/assetService';
import { buildUserDeviceSummary } from '../data/lifecycle/osLifecycle';
import { todayIso } from '../data/reports/controlPoamForm';
import type { UnmanagedSaveBody } from '../data/ssp/userDevicesPanelView';
import type { DeviceLifecycleResponse, UnmanagedDeviceCount, UserDeviceSummary } from '../types/osLifecycle';

export type { UnmanagedSaveBody };
export type DeviceLifecycleStatus = 'unsupported' | 'loading' | 'ready' | 'error';

export interface UseDeviceLifecycle {
  /** 'unsupported' = organization stored only in this browser: the summary is computed here from the recorded OS (observed null); no writes. Disabled = 'loading' with no request. */
  status: DeviceLifecycleStatus;
  errorKind: 'no_program' | 'failed' | null;
  data: DeviceLifecycleResponse | null;
  /** The server's summary when ready; the browser's own once the local inventory is read; else null. */
  summary: UserDeviceSummary | null;
  browserLoad: 'loading' | 'ready' | 'error';
  archived: boolean;
  /** Server-backed, write role, program not archived, data loaded. */
  writable: boolean;
  /** quiet: keep the data on screen while the same tenant and program reload. Resolves true when this request's data was applied. */
  reload: (quiet?: boolean) => Promise<boolean>;
  refreshUnmanaged: (lifecycleId: string) => Promise<{ ok: true; entry: UnmanagedDeviceCount | null } | { ok: false }>;
  saveUnmanaged: (lifecycleId: string, body: UnmanagedSaveBody) => Promise<{ entry: UnmanagedDeviceCount | null; changed: boolean }>;
  stage: () => Promise<{ staged: number; skipped: number; asOf: string }>;
  accept: (draftId: string) => Promise<void>;
  dismiss: (draftId: string) => Promise<void>;
}

/**
 * The active program's user devices by operating system, its unmanaged-device counts and its end-of-life POA&M drafts (#245). A server-backed
 * organization reads them from the server; an organization stored only in this browser gets the summary computed here from the recorded
 * operating system (no scanner data, no counts, no drafts). Does nothing until `enabled`. React state only: the notes may be CUI, so nothing
 * here is cached in browser storage or logged, and a failed load never shows the server's message.
 */
export function useDeviceLifecycle({ enabled = true }: { enabled?: boolean } = {}): UseDeviceLifecycle {
  const { currentTenant, activeProgram, canEdit } = useTenant();
  const tenantId = currentTenant.id;
  const programId = activeProgram?.id ?? null;
  const archived = Boolean(activeProgram?.archived);
  const supported = Boolean(currentTenant.serverBacked);
  const scope = `${tenantId}|${programId ?? ''}`;

  const [data, setData] = useState<DeviceLifecycleResponse | null>(null);
  const [status, setStatus] = useState<DeviceLifecycleStatus>(supported ? 'loading' : 'unsupported');
  const [errorKind, setErrorKind] = useState<'no_program' | 'failed' | null>(null);
  const [browserSummary, setBrowserSummary] = useState<UserDeviceSummary | null>(null);
  const [browserLoad, setBrowserLoad] = useState<'loading' | 'ready' | 'error'>(supported ? 'ready' : 'loading');
  const latest = useRef(0);
  const shown = useRef<string | null>(null);

  const reload = useCallback(async (quiet = false): Promise<boolean> => {
    const request = ++latest.current;
    if (!enabled) {
      shown.current = null;
      setData(null);
      setStatus(supported ? 'loading' : 'unsupported');
      return false;
    }
    if (!supported) {
      setStatus('unsupported');
      setData(null);
      setErrorKind(null);
      shown.current = null;
      if (!quiet) {
        setBrowserSummary(null);
        setBrowserLoad('loading');
      }
      try {
        const assets = await getAssetBackend(tenantId, assetBackendMode({ serverBacked: false })).list();
        if (request !== latest.current) return false; // a newer request superseded this one
        setBrowserSummary(buildUserDeviceSummary({ assets, observed: null, unmanaged: [], today: todayIso() }));
        setBrowserLoad('ready');
        return true;
      } catch {
        if (request !== latest.current) return false;
        setBrowserSummary(null);
        setBrowserLoad('error');
        return false;
      }
    }
    const keep = quiet && shown.current === scope;
    if (!keep) {
      shown.current = null;
      setData(null);
      setStatus('loading'); // another program's counts never stay on screen
      setErrorKind(null);
    }
    try {
      const next = await ApiClient.getDeviceLifecycle(tenantId, programId);
      if (request !== latest.current) return false;
      shown.current = scope;
      setData(next);
      setStatus('ready');
      setErrorKind(null);
      return true;
    } catch (err: unknown) {
      if (request !== latest.current) return false;
      // Fixed states only: the server's message is never shown or logged. A failed quiet reload keeps the data on screen.
      if (!keep) {
        setStatus('error');
        setErrorKind(err instanceof ApiError && err.status === 409 && err.reason === 'program_required' ? 'no_program' : 'failed');
      }
      return false;
    }
  }, [tenantId, programId, supported, enabled, scope]);

  useEffect(() => {
    void reload(true); // quiet only takes effect for the scope already on screen
    if (supported) return undefined;
    return subscribeAssets((changed) => { if (changed === tenantId) void reload(true); });
  }, [reload, supported, tenantId]);

  const saveUnmanaged = useCallback(async (lifecycleId: string, body: UnmanagedSaveBody) => {
    const r = await ApiClient.putUnmanagedDeviceCount(tenantId, lifecycleId, body, programId);
    void reload(true);
    return r;
  }, [tenantId, programId, reload]);

  const refreshUnmanaged = useCallback(async (lifecycleId: string): Promise<{ ok: true; entry: UnmanagedDeviceCount | null } | { ok: false }> => {
    try {
      const fresh = await ApiClient.getDeviceLifecycle(tenantId, programId);
      return { ok: true, entry: fresh.unmanaged.find((u) => u.lifecycleId === lifecycleId) ?? null };
    } catch {
      return { ok: false };
    }
  }, [tenantId, programId]);

  const stage = useCallback(async () => {
    const r = await ApiClient.stageEolDrafts(tenantId, programId);
    await reload(true);
    return { staged: r.staged.length, skipped: r.skipped, asOf: r.asOf };
  }, [tenantId, programId, reload]);

  const accept = useCallback(async (draftId: string): Promise<void> => {
    await ApiClient.acceptEolDraft(tenantId, draftId, programId);
    await reload(true);
  }, [tenantId, programId, reload]);

  const dismiss = useCallback(async (draftId: string): Promise<void> => {
    await ApiClient.dismissEolDraft(tenantId, draftId, programId);
    await reload(true);
  }, [tenantId, programId, reload]);

  const summary = supported ? (status === 'ready' && data ? data.summary : null) : browserSummary;
  const writable = supported && canEdit && !archived && status === 'ready';

  return useMemo<UseDeviceLifecycle>(
    () => ({ status, errorKind, data, summary, browserLoad, archived, writable, reload, refreshUnmanaged, saveUnmanaged, stage, accept, dismiss }),
    [status, errorKind, data, summary, browserLoad, archived, writable, reload, refreshUnmanaged, saveUnmanaged, stage, accept, dismiss],
  );
}
