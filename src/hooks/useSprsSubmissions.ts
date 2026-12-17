import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTenant } from '../context/TenantContext';
import { ApiClient, ApiError } from '../services/apiClient';
import type { CreateSprsSubmissionInput, SprsSubmission } from '../types/sspVersions';
import type { SspRecordsStatus } from './useSspVersions';

interface UseSprsSubmissions {
  /** 'unsupported' = organization stored only in this browser (no submissions, no request). Disabled = 'loading' with no request. */
  status: SspRecordsStatus;
  /** Newest first, as the server lists them (voided ones included, marked). */
  submissions: SprsSubmission[];
  /** quiet: keep the list on screen while the same tenant and program reload. Resolves true when this request's data was applied. */
  reload: (quiet?: boolean) => Promise<boolean>;
  record: (input: CreateSprsSubmissionInput) => Promise<void>;
  voidOne: (id: string) => Promise<void>;
}

/**
 * The active program's recorded SPRS submissions (#362) of a server-backed organization. Does nothing until `enabled`. A mutation that finds
 * the record gone or changed (404, 409) reloads the list before it rejects. React state only: a note may be CUI, so nothing here is cached in
 * browser storage or logged, and a failed load never shows the server's message.
 */
export function useSprsSubmissions({ enabled = true }: { enabled?: boolean } = {}): UseSprsSubmissions {
  const { currentTenant, activeProgram } = useTenant();
  const tenantId = currentTenant.id;
  const programId = activeProgram?.id ?? null;
  const supported = Boolean(currentTenant.serverBacked);
  const scope = `${tenantId}|${programId ?? ''}`;

  const [submissions, setSubmissions] = useState<SprsSubmission[]>([]);
  const [status, setStatus] = useState<SspRecordsStatus>(supported ? 'loading' : 'unsupported');
  const latest = useRef(0);
  const shown = useRef<string | null>(null);

  const reload = useCallback(async (quiet = false): Promise<boolean> => {
    const request = ++latest.current;
    if (!supported) {
      shown.current = null;
      setSubmissions([]);
      setStatus('unsupported');
      return false;
    }
    if (!enabled) {
      shown.current = null;
      setSubmissions([]);
      setStatus('loading');
      return false;
    }
    const keep = quiet && shown.current === scope;
    if (!keep) {
      shown.current = null;
      setSubmissions([]); // another program's submissions never stay on screen
      setStatus('loading');
    }
    try {
      const next = await ApiClient.listSprsSubmissions(tenantId, programId);
      if (request !== latest.current) return false; // a newer request superseded this one
      shown.current = scope;
      setSubmissions(next);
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

  const record = useCallback(async (input: CreateSprsSubmissionInput): Promise<void> => {
    try {
      await ApiClient.createSprsSubmission(tenantId, input, programId);
    } catch (err: unknown) {
      if (err instanceof ApiError && (err.status === 404 || err.status === 409)) void reload(true);
      throw err;
    }
    await reload(true);
  }, [tenantId, programId, reload]);

  const voidOne = useCallback(async (id: string): Promise<void> => {
    try {
      await ApiClient.voidSprsSubmission(tenantId, id, programId);
    } catch (err: unknown) {
      if (err instanceof ApiError && (err.status === 404 || err.status === 409)) void reload(true);
      throw err;
    }
    await reload(true);
  }, [tenantId, programId, reload]);

  return useMemo<UseSprsSubmissions>(
    () => ({ status, submissions, reload, record, voidOne }),
    [status, submissions, reload, record, voidOne],
  );
}
