import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTenant } from '../context/TenantContext';
import { ApiClient, ApiError } from '../services/apiClient';
import { PROGRAM_HISTORY_PAGE_DEFAULT, type ProgramHistoryArea, type ProgramHistoryRow } from '../types/programHistory';
import { PROGRAM_HISTORY_COPY, appendHistoryPage, programHistoryErrorText, type ProgramHistoryStatus } from '../data/history/programHistoryView';

interface UseProgramHistory {
  status: ProgramHistoryStatus;
  /** Fixed text (programHistoryErrorText) while status is 'error', else null. */
  errorText: string | null;
  events: readonly ProgramHistoryRow[];
  area: ProgramHistoryArea | null;
  /** Clears the list and sets status 'loading' in the same render, then loads page 1 of the new area. */
  setArea: (area: ProgramHistoryArea | null) => void;
  hasOlder: boolean;
  loadingOlder: boolean;
  olderError: string | null;
  /** Appends the next page. Null when nothing is older, a load is already running, the result is stale (scope, area or reload changed meanwhile) or it failed (olderError set). */
  loadOlder: () => Promise<{ added: number; hasOlder: boolean } | null>;
  reload: () => void;
}

/**
 * The open program's server-side change history (#373), newest first, one page at a time. Does nothing for an organization stored only in
 * this browser. Another program's rows never stay on screen, and a page that arrives after the scope, area or a reload changed is dropped.
 * React state only; a failed load never shows the server's message.
 */
export function useProgramHistory(): UseProgramHistory {
  const { currentTenant, activeProgram, programsStatus } = useTenant();
  const tenantId = currentTenant.id;
  const programId = activeProgram?.id ?? null;
  const supported = Boolean(currentTenant.serverBacked);
  const noProgram = programsStatus === 'ready' && activeProgram === null;

  const [events, setEvents] = useState<readonly ProgramHistoryRow[]>([]);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [status, setStatus] = useState<ProgramHistoryStatus>(supported ? 'loading' : 'unsupported');
  const [errorText, setErrorText] = useState<string | null>(null);
  const [area, setAreaState] = useState<ProgramHistoryArea | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [olderError, setOlderError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const generation = useRef(0);
  const olderBusy = useRef(false);

  useEffect(() => {
    const gen = ++generation.current;
    olderBusy.current = false;
    setEvents([]);
    setNextBefore(null);
    setErrorText(null);
    setOlderError(null);
    setLoadingOlder(false);
    if (!supported) { setStatus('unsupported'); return; }
    if (noProgram) { setStatus('no_program'); return; }
    if (!programId) { setStatus('loading'); return; }
    setStatus('loading');
    ApiClient.getProgramHistory(tenantId, { area, limit: PROGRAM_HISTORY_PAGE_DEFAULT }, programId).then((page) => {
      if (gen !== generation.current) return;
      setEvents(page.events);
      setNextBefore(page.nextBefore);
      setStatus('ready');
    }).catch((err: unknown) => {
      if (gen !== generation.current) return;
      if (err instanceof ApiError && err.reason === 'program_required') { setStatus('no_program'); return; }
      setErrorText(programHistoryErrorText(err));
      setStatus('error');
    });
  }, [tenantId, programId, supported, noProgram, area, reloadKey]);

  const setArea = useCallback((next: ProgramHistoryArea | null) => {
    if (next === area) return;
    setAreaState(next);
    setEvents([]);
    setNextBefore(null);
    setStatus((s) => (s === 'unsupported' || s === 'no_program' ? s : 'loading'));
  }, [area]);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  const loadOlder = useCallback(async (): Promise<{ added: number; hasOlder: boolean } | null> => {
    if (!nextBefore || olderBusy.current || !programId) return null;
    olderBusy.current = true;
    const gen = generation.current;
    setLoadingOlder(true);
    setOlderError(null);
    try {
      const page = await ApiClient.getProgramHistory(tenantId, { area, before: nextBefore, limit: PROGRAM_HISTORY_PAGE_DEFAULT }, programId);
      if (gen !== generation.current) return null;
      const merged = appendHistoryPage(events, page);
      const added = merged.length - events.length;
      setEvents(merged);
      setNextBefore(page.nextBefore);
      return { added, hasOlder: page.nextBefore !== null };
    } catch {
      if (gen === generation.current) setOlderError(PROGRAM_HISTORY_COPY.olderError);
      return null;
    } finally {
      if (gen === generation.current) {
        olderBusy.current = false;
        setLoadingOlder(false);
      }
    }
  }, [tenantId, programId, area, nextBefore, events]);

  return useMemo<UseProgramHistory>(
    () => ({ status, errorText, events, area, setArea, hasOlder: nextBefore !== null, loadingOlder, olderError, loadOlder, reload }),
    [status, errorText, events, area, setArea, nextBefore, loadingOlder, olderError, loadOlder, reload],
  );
}
