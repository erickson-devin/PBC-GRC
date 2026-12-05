// What the SSP builder's diagrams panel (2.1.4 / 2.1.5, #244), the export modal's scope line and the checklist hint say and decide. Pure: no react, hooks,
// context, services, console or storage. A diagram may be CUI: nothing here is logged or kept, and an image source only ever comes from a value that passed
// isSafeImageDataUri.

import type { ComplianceFramework } from '../../types/framework';
import type { ReportFigure } from '../../types/report';
import { EXPECTED_FRAMEWORKS } from '../documents/expectedDocuments';
import { MAX_DIAGRAMS_PER_SLOT, SSP_DIAGRAM_EXPECTED_IDS, isSafeImageDataUri, type SspDiagramFile, type SspDiagramSlot, type SspDiagramSlotState, type SspDiagramsSnapshot } from './sspDiagrams';

export type DiagramDocsStatus = 'unsupported' | 'loading' | 'ready' | 'error';
export type DiagramImagesStatus = 'idle' | 'loading' | 'ready' | 'partial' | 'unsupported';
export type DiagramsPanelState = 'browser_only' | 'no_program' | 'loading' | 'error' | 'checklist_error' | 'no_slots' | 'ready';

export interface DiagramFileView {
  key: string;
  title: string;
  alt: string;
  imageSrc: string | null;
  state: 'image' | 'image_loading' | 'image_failed' | 'listed';
  detail: string;
  reason: string | null;
  viewId: string | null;
  viewLabel: string;
}

export interface DiagramFigureView {
  alt: string;
  caption: string;
  imageSrc: string | null;
  placeholder: string | null;
  detail: string;
  viewId: string | null;
  viewLabel: string;
}

export const SSP_DIAGRAMS_COPY = {
  heading: 'Network and data flow diagrams',
  intro: 'The SSP shows the approved diagrams linked to the checklist on the Documents page. This panel is read-only: diagrams are added on the Documents page.',
  loading: 'Loading the diagrams…',
  loadError: 'The diagrams could not be loaded.',
  retry: 'Try again',
  checklistError: 'The documents checklist could not be loaded, so the diagrams cannot be shown.',
  browserOnly: 'Not available: diagrams come from the Document Register, which needs a server-backed organization.',
  noProgram: 'Open a program to see its diagrams.',
  readOnly: 'You have read-only access: ask a Tenant Owner or Admin to add or approve a diagram.',
  archived: 'This program is archived, so its diagrams cannot change.',
  slotsLabel: 'Diagram sections of the SSP',
  empty: 'No approved diagram is linked to this checklist entry, so the SSP prints "not recorded" here.',
  imagesLoading: 'Loading the diagram images…',
  imagesReady: 'Diagram images loaded.',
  imagesPartial: 'Some diagram images could not be loaded or checked. The SSP lists them by file name and SHA-256 instead.',
  howToHeading: 'To add a diagram',
  howToSteps: [
    'On the Documents page, add the diagram to the Register as an "Artifact or record".',
    'Attach the file. PNG, JPEG, GIF and WebP images are shown in the SSP; other files are listed by name.',
    'Approve the document.',
    'Under Expected documents, link it to the checklist entry named above.',
  ],
  openChecklist: 'Open the checklist',
  view: 'View',
} as const;

const LOADING_IMAGE = 'Loading the image…';
const REASONS = {
  not_image: 'Not embedded: not a PNG, JPEG, GIF or WebP image. The SSP lists it by file name and SHA-256.',
  too_large: 'Not embedded: larger than 5 MiB. The SSP lists it by file name and SHA-256.',
  location: 'Kept outside the app: the SSP lists where it is kept.',
  image_failed: 'Not embedded: the image could not be loaded or checked, or the 20 MiB total for the SSP is reached. The SSP lists it by file name and SHA-256.',
} as const;
const FIGURE_FAILED = 'Not embedded: the image could not be loaded or checked. The printed SSP lists it by name.';

const NO_DIAGRAM_FILES: readonly SspDiagramFile[] = Object.freeze([]);

export function diagramChecklistApplies(fw: ComplianceFramework): boolean {
  return (EXPECTED_FRAMEWORKS as readonly string[]).includes(fw);
}

export function noSlotsText(frameworkTitle: string): string {
  return `Diagrams are not part of the SSP for ${frameworkTitle}: the Documents checklist does not cover this framework.`;
}

interface PanelInput {
  docsStatus: DiagramDocsStatus;
  browserOnly: boolean;
  checklistApplies: boolean;
  diagrams: SspDiagramsSnapshot | undefined;
}

export function diagramsPanelState(i: PanelInput): DiagramsPanelState {
  if (i.browserOnly) return 'browser_only';
  if (i.docsStatus === 'unsupported') return 'no_program';
  if (i.docsStatus === 'loading') return 'loading';
  if (i.docsStatus === 'error') return 'error';
  if (i.diagrams) return 'ready';
  return i.checklistApplies ? 'checklist_error' : 'no_slots';
}

/** The files of every slot in slot order; one shared frozen array when there are none, so a memo on it keeps its identity. */
export function sspDiagramFilesOf(d: SspDiagramsSnapshot | undefined): readonly SspDiagramFile[] {
  if (!d) return NO_DIAGRAM_FILES;
  const all = d.slots.flatMap((s) => s.files);
  return all.length > 0 ? all : NO_DIAGRAM_FILES;
}

export function diagramSlotHeading(slot: SspDiagramSlot): string {
  return slot === 'network' ? '2.1.4 Network diagram' : '2.1.5 Data flow diagram';
}

export function diagramSlotSource(slot: SspDiagramSlot): string {
  return slot === 'network' ? 'Checklist entry: Network and boundary diagram' : 'Checklist entry: Data flow diagram';
}

/** The checklist entry the panel's button opens: the first slot with no diagram in the SSP, else the first slot. */
export function diagramChecklistTarget(d: SspDiagramsSnapshot): { expectedId: string; slot: SspDiagramSlot } {
  const s = d.slots.find((x) => !x.present) ?? d.slots[0];
  return { expectedId: s.expectedId, slot: s.slot };
}

export function openChecklistHint(slot: SspDiagramSlot): string {
  return `Opens Expected documents on the Documents page at the ${slot === 'network' ? 'Network and boundary diagram' : 'Data flow diagram'} entry.`;
}

export function diagramSlotStatus(s: Pick<SspDiagramSlotState, 'present'>): { present: boolean; tone: 'emerald' | 'neutral'; text: string } {
  return s.present ? { present: true, tone: 'emerald', text: 'In the SSP' } : { present: false, tone: 'neutral', text: 'Not recorded (optional)' };
}

export function diagramSlotNotes(s: Pick<SspDiagramSlotState, 'notPresentCount' | 'removedCount' | 'omittedCount'>): string[] {
  const notes: string[] = [];
  const n1 = s.notPresentCount;
  if (n1 > 0) notes.push(`${n1} linked ${n1 === 1 ? 'document is' : 'documents are'} not approved yet, so ${n1 === 1 ? 'it is' : 'they are'} not in the SSP. Approve ${n1 === 1 ? 'it' : 'them'} on the Documents page.`);
  const n2 = s.removedCount;
  if (n2 > 0) notes.push(`${n2} approved ${n2 === 1 ? 'document has' : 'documents have'} lost ${n2 === 1 ? 'its' : 'their'} file (file removed), so ${n2 === 1 ? 'it is' : 'they are'} not in the SSP. Attach the file again on the Documents page.`);
  const n3 = s.omittedCount;
  if (n3 > 0) notes.push(`Only the first ${MAX_DIAGRAMS_PER_SLOT} diagrams by title are in the SSP; ${n3} more ${n3 === 1 ? 'is' : 'are'} left out.`);
  return notes;
}

function safeSrc(display: 'image' | 'listed', evidenceId: string | null, images: Readonly<Record<string, string>>): string | null {
  if (display !== 'image' || !evidenceId) return null;
  const v = images[evidenceId];
  return isSafeImageDataUri(v) ? v : null;
}

const isPending = (status: DiagramImagesStatus): boolean => status === 'loading' || status === 'idle';

export function diagramFileView(f: SspDiagramFile, images: Readonly<Record<string, string>>, imagesStatus: DiagramImagesStatus): DiagramFileView {
  const imageSrc = safeSrc(f.display, f.evidenceId, images);
  const state: DiagramFileView['state'] = f.display === 'listed' ? 'listed' : imageSrc ? 'image' : isPending(imagesStatus) ? 'image_loading' : 'image_failed';
  const reason = state === 'listed' ? (f.reason ? REASONS[f.reason] : null) : state === 'image_loading' ? LOADING_IMAGE : state === 'image_failed' ? REASONS.image_failed : null;
  return {
    key: `${f.documentId}:${f.evidenceId ?? 'location'}`,
    title: f.documentTitle,
    alt: f.documentTitle,
    imageSrc,
    state,
    detail: f.sha256 ? `${f.fileName} · SHA-256 ${f.sha256.slice(0, 12)}…` : f.fileName,
    reason,
    viewId: f.source === 'file' ? f.evidenceId : null,
    viewLabel: `View ${f.documentTitle}`,
  };
}

export function diagramFigureView(fig: ReportFigure, images: Readonly<Record<string, string>>, imagesStatus: DiagramImagesStatus): DiagramFigureView {
  const imageSrc = safeSrc(fig.display, fig.evidenceId, images);
  const placeholder = fig.display === 'listed' || imageSrc ? null : isPending(imagesStatus) ? LOADING_IMAGE : FIGURE_FAILED;
  const detail = [fig.fileName, fig.sha256 ? `SHA-256 ${fig.sha256}` : null, imageSrc ? null : fig.note ?? null].filter(Boolean).join(' · ');
  return { alt: fig.caption, caption: fig.caption, imageSrc, placeholder, detail, viewId: fig.evidenceId, viewLabel: `View ${fig.caption}` };
}

export function diagramsImagesAnnouncement(status: DiagramImagesStatus): string {
  return status === 'loading' ? SSP_DIAGRAMS_COPY.imagesLoading : status === 'partial' ? SSP_DIAGRAMS_COPY.imagesPartial : status === 'ready' ? SSP_DIAGRAMS_COPY.imagesReady : '';
}

export function diagramChecklistHint(entryId: string): string | null {
  if (SSP_DIAGRAM_EXPECTED_IDS.network.includes(entryId)) return 'Shown in the SSP (2.1.4) once a linked document is approved.';
  if (SSP_DIAGRAM_EXPECTED_IDS.dataflow.includes(entryId)) return 'Shown in the SSP (2.1.5) once a linked document is approved.';
  return null;
}

export function diagramsExportLine(i: PanelInput & { images: Readonly<Record<string, string>>; imagesStatus: DiagramImagesStatus }): string {
  if (i.docsStatus === 'loading') return 'Diagrams: loading…';
  if (i.docsStatus === 'unsupported') return i.browserOnly ? 'Diagrams: not available for an organization stored only in this browser.' : 'Diagrams: not available without an open program.';
  if (i.docsStatus === 'error') return 'Diagrams: could not be loaded, so the SSP has no diagram sections.';
  if (!i.diagrams) return i.checklistApplies ? 'Diagrams: the documents checklist could not be loaded, so the SSP has no diagram sections.' : 'Diagrams: this framework has no diagram sections in the SSP.';
  const files = i.diagrams.slots.flatMap((s) => s.files);
  if (files.length === 0) {
    const one = i.diagrams.slots.length === 1;
    const secs = one ? '2.1.4' : '2.1.4 and 2.1.5';
    return `Diagrams: none approved and linked yet, so ${secs} ${one ? 'prints' : 'print'} "not recorded".`;
  }
  let e = 0;
  let p = 0;
  let f = 0;
  let l = 0;
  for (const file of files) {
    if (file.display === 'listed') l++;
    else if (safeSrc(file.display, file.evidenceId, i.images)) e++;
    else if (isPending(i.imagesStatus)) p++;
    else f++;
  }
  const parts = [
    `${e} ${e === 1 ? 'image' : 'images'} embedded in the printed or downloaded file`,
    l > 0 ? `${l} ${l === 1 ? 'file' : 'files'} listed by name and SHA-256` : '',
    f > 0 ? `${f} could not be embedded and ${f === 1 ? 'is' : 'are'} listed instead` : '',
  ].filter(Boolean);
  let line = `Diagrams: ${parts.join(', ')}.`;
  if (p > 0) line += ` ${p} still loading: printing or downloading now lists ${p === 1 ? 'it' : 'them'} by name instead.`;
  return `${line} The JSON package and Markdown never contain the images.`;
}
