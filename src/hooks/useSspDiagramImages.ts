import { useEffect, useMemo, useState } from 'react';
import { useTenant } from '../context/TenantContext';
import { ApiClient } from '../services/apiClient';
import { sourceEvidenceId } from '../data/evidenceRecordView';
import { MAX_EMBEDDED_DIAGRAM_TOTAL_BYTES, toDiagramDataUri, type SspDiagramFile } from '../data/ssp/sspDiagrams';

/** 'unsupported': a browser-only organization (no file to fetch); 'partial': some image was left out (a failed fetch, a failed check, or the total limit). */
export type SspDiagramImagesStatus = 'idle' | 'loading' | 'ready' | 'partial' | 'unsupported';

export interface UseSspDiagramImages {
  /** Data URIs by evidence id, only for files that passed `toDiagramDataUri`. Held in React state only. */
  images: Record<string, string>;
  status: SspDiagramImagesStatus;
}

const NO_IMAGES: Record<string, string> = {};

interface Loaded {
  key: string;
  images: Record<string, string>;
  partial: boolean;
}

/**
 * The image bytes of the SSP's diagrams, for the printable HTML (#244). A diagram may be CUI: each image is fetched on demand through the evidence file
 * route (never cached by the browser), checked by `toDiagramDataUri` (declared type, first bytes, size) and kept in React state only: nothing is stored,
 * logged or sent anywhere. At most MAX_EMBEDDED_DIAGRAM_TOTAL_BYTES are embedded; a file left out stays a listed file in the document. A failure
 * leaves that file out and sets `partial`; nothing about it is logged. Server-backed organizations only.
 */
export function useSspDiagramImages(files: readonly SspDiagramFile[], enabled: boolean): UseSspDiagramImages {
  const { currentTenant, activeProgram } = useTenant();
  const serverBacked = Boolean(currentTenant.serverBacked);
  const tenantId = currentTenant.id;
  const programId = activeProgram?.id ?? null;

  const wanted = useMemo(() => files.filter((f) => f.display === 'image' && f.evidenceId), [files]);
  // Identifies the request: another tenant, program or file list is another key, so a stale answer is never shown
  const key = useMemo(() => `${tenantId}::${programId ?? ''}::${wanted.map((f) => `${f.evidenceId}:${f.fileSize}`).join(',')}`, [tenantId, programId, wanted]);
  const active = enabled && serverBacked && wanted.length > 0;

  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    if (!active) return undefined;
    let cancelled = false;
    const run = async (): Promise<void> => {
      const images: Record<string, string> = {};
      let partial = false;
      let total = 0;
      for (const f of wanted) {
        if (cancelled) return;
        const evidenceId = f.evidenceId as string;
        if (total + f.fileSize > MAX_EMBEDDED_DIAGRAM_TOTAL_BYTES) {
          partial = true;
          continue;
        }
        try {
          // An inherited row shows the file of the evidence it was inherited from, as the preview does
          const result = await ApiClient.getEvidenceFileBlob(tenantId, sourceEvidenceId(evidenceId), programId);
          const bytes = new Uint8Array(await result.blob.arrayBuffer());
          const uri = toDiagramDataUri(bytes, result.contentType, f.fileName);
          if (cancelled) return;
          if (uri && total + bytes.length <= MAX_EMBEDDED_DIAGRAM_TOTAL_BYTES) {
            images[evidenceId] = uri;
            total += bytes.length;
          } else {
            partial = true;
          }
        } catch {
          if (cancelled) return;
          partial = true;
        }
      }
      if (!cancelled) setLoaded({ key, images, partial });
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [active, wanted, key, tenantId, programId]);

  const current = active && loaded !== null && loaded.key === key ? loaded : null;
  const status: SspDiagramImagesStatus = !serverBacked ? 'unsupported' : !active ? 'idle' : current === null ? 'loading' : current.partial ? 'partial' : 'ready';
  return useMemo<UseSspDiagramImages>(() => ({ images: current ? current.images : NO_IMAGES, status }), [current, status]);
}
