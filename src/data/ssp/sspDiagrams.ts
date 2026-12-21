// The network and data flow diagrams of the SSP (#244): sections 2.1.4 and 2.1.5. A diagram is a document of the register that a person approved and linked to its
// checklist entry (expectedDocuments.json); nothing new is stored. This module works the slots out of data the SSP builder already loads, words them for the
// compiled SSP and the Markdown export, and holds the rules for embedding an image. A diagram is an uploaded file and may be CUI: only a PNG, JPEG, GIF or WebP
// whose declared type AND first bytes agree is ever embedded, SVG and HTML never are, and the image bytes never enter a compiled document, the metadata, the
// JSON package or the Markdown (the printable HTML takes them from memory). Pure: no console, storage, network or clock.

import type { EvidenceItem } from '../../types/cmmc';
import type { GovernanceDocument, ProgramDocuments } from '../../types/documents';
import type { ReportFigure, ReportSubsection } from '../../types/report';
import { previewKind } from '../../services/evidenceBlobScrub';
import { isInheritedEvidenceCopy, recordedSha256 } from '../evidenceRecordView';
import { hasUsableCopy, type ExpectedDocument } from '../documents/expectedDocuments';
import { primarySource } from '../documents/documentRegisterView';
import { oneLine } from '../reports/subsectionText';
import type { SspItemStatus } from './sspCompleteness';

export type SspDiagramSlot = 'network' | 'dataflow';

/** The checklist entries that are a slot of the SSP, by slot. CMMC Level 1 has only a network entry. */
export const SSP_DIAGRAM_EXPECTED_IDS: Record<SspDiagramSlot, readonly string[]> = {
  network: ['cmmc-l1-boundary-diagram', 'cmmc-l2-network-boundary-diagram', 'nist-80053-network-diagram', 'nist-171r3-network-diagram'],
  dataflow: ['cmmc-l2-data-flow-diagram', 'nist-80053-data-flow-diagram', 'nist-171r3-data-flow-diagram'],
};

const SLOT_ORDER: readonly SspDiagramSlot[] = ['network', 'dataflow'];

export const MAX_DIAGRAMS_PER_SLOT = 4;
export const MAX_EMBEDDED_DIAGRAM_BYTES = 5 * 1024 * 1024;
export const MAX_EMBEDDED_DIAGRAM_TOTAL_BYTES = 20 * 1024 * 1024;

export type DiagramImageType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';

export interface SspDiagramFile {
  documentId: string;
  documentTitle: string;
  source: 'file' | 'location';
  /** The evidence file of the primary copy (null for a location). May be fetched with ApiClient.getEvidenceFileBlob. */
  evidenceId: string | null;
  /** The file name, or the recorded location of a document that has no attached file. */
  fileName: string;
  fileSize: number;
  sha256: string | null;
  display: 'image' | 'listed';
  reason: 'not_image' | 'too_large' | 'location' | null;
}

export interface SspDiagramSlotState {
  slot: SspDiagramSlot;
  /** The checklist entry of the program that makes this slot. */
  expectedId: string;
  /** Equal to the checklist's own "present" for the entry. */
  present: boolean;
  /** The present files, by title, at most MAX_DIAGRAMS_PER_SLOT. */
  files: SspDiagramFile[];
  /** Linked documents that are not approved (or have no usable copy): counted, never printed. */
  notPresentCount: number;
  /** Approved linked documents whose attached file was deleted afterwards. */
  removedCount: number;
  /** Present (approved, usable) documents left out because a slot shows at most MAX_DIAGRAMS_PER_SLOT. */
  omittedCount: number;
}

export interface SspDiagramsSnapshot {
  slots: SspDiagramSlotState[];
}

// ---------------------------------------------------------------------------------------------------------------- wording

export const DIAGRAM_TITLES: Record<SspDiagramSlot, string> = { network: '2.1.4 Network Diagram', dataflow: '2.1.5 Data Flow Diagram' };
const SLOT_NAMES: Record<SspDiagramSlot, string> = { network: 'network diagram', dataflow: 'data flow diagram' };
const SLOT_LABELS: Record<SspDiagramSlot, string> = { network: 'Network diagram recorded', dataflow: 'Data flow diagram recorded' };

/** What an empty slot prints. */
export const diagramNotRecorded = (slot: SspDiagramSlot): string => `Not recorded: no approved ${SLOT_NAMES[slot]} is linked to this system in the Document Register.`;
const diagramIntro = (slot: SspDiagramSlot): string => `Approved ${SLOT_NAMES[slot]} files recorded in the Document Register for this system. Images are shown in the printable SSP; other files are listed by file name and SHA-256.`;

export const NOT_IMAGE_NOTE = 'Not embedded: only PNG, JPEG, GIF and WebP images are embedded. Open the file from the Document Register.';
export const TOO_LARGE_NOTE = 'Not embedded: the image is larger than 5 MiB. Open the file from the Document Register.';
export const LOCATION_NOTE = 'Kept at a recorded location, not attached as a file.';
/** Printed in the printable HTML for an image figure whose bytes were not loaded into this export. */
export const IMAGE_NOT_EMBEDDED_NOTE = 'Image not embedded in this export.';
const LOCATION_FALLBACK_NAME = 'Recorded location';

const NOTE_BY_REASON: Record<NonNullable<SspDiagramFile['reason']>, string> = { not_image: NOT_IMAGE_NOTE, too_large: TOO_LARGE_NOTE, location: LOCATION_NOTE };

const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);

/** The sentence about linked documents that are not printed, '' when there are none. */
export function diagramCountsNote(s: Pick<SspDiagramSlotState, 'notPresentCount' | 'removedCount'> & { omittedCount?: number }): string {
  const parts: string[] = [];
  if (s.notPresentCount > 0) parts.push(`${s.notPresentCount} linked ${plural(s.notPresentCount, 'document is', 'documents are')} not listed (not yet approved or without a usable copy).`);
  if (s.removedCount > 0) parts.push(`${s.removedCount} linked ${plural(s.removedCount, 'document has', 'documents have')} a file that was removed.`);
  if (s.omittedCount !== undefined && s.omittedCount > 0) parts.push(`${s.omittedCount} more approved ${plural(s.omittedCount, 'diagram is', 'diagrams are')} not shown: only the first ${MAX_DIAGRAMS_PER_SLOT} by title are included.`);
  return parts.join(' ');
}

// ---------------------------------------------------------------------------------------------------------------- the snapshot

function byTitle(a: GovernanceDocument, b: GovernanceDocument): number {
  return a.title.toLowerCase().localeCompare(b.title.toLowerCase()) || a.title.localeCompare(b.title) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/**
 * The diagram slots of a program. A slot exists only when one of its checklist entries is among `entries` (the program's applicable entries); null when
 * none does (no checklist for the framework). A file is an approved document linked to the entry with a usable copy (the checklist's own rule), inherited
 * cross-framework evidence copies being ignored; retired documents are ignored.
 */
export function buildSspDiagramsSnapshot(a: {
  entries: Pick<ExpectedDocument, 'id'>[];
  documents: GovernanceDocument[];
  program: ProgramDocuments;
  evidence: Pick<EvidenceItem, 'id' | 'name' | 'mimeType' | 'fileSize' | 'fileHash'>[];
}): SspDiagramsSnapshot | null {
  const own = a.evidence.filter((e) => !isInheritedEvidenceCopy(e.id));
  const live = new Set(own.map((e) => e.id));
  const evidenceById = new Map(own.map((e) => [e.id, e]));
  const docById = new Map(a.documents.map((d) => [d.id, d]));
  const slots: SspDiagramSlotState[] = [];
  for (const slot of SLOT_ORDER) {
    const expectedId = SSP_DIAGRAM_EXPECTED_IDS[slot].find((id) => a.entries.some((e) => e.id === id));
    if (!expectedId) continue;
    const linked = [...new Set(a.program.expectations.filter((x) => x.expectedId === expectedId).map((x) => x.documentId))]
      .map((id) => docById.get(id))
      .filter((d): d is GovernanceDocument => !!d && d.status !== 'RETIRED')
      .sort(byTitle);
    const files: SspDiagramFile[] = [];
    let notPresentCount = 0;
    let removedCount = 0;
    for (const d of linked) {
      if (!hasUsableCopy(d, a.program, live)) {
        const primary = a.program.attachments.find((x) => x.documentId === d.id && x.isPrimary);
        if (d.status === 'APPROVED' && primary && !live.has(primary.evidenceId)) removedCount++;
        else notPresentCount++;
        continue;
      }
      const src = primarySource(d, a.program.attachments, live);
      const ev = src && src.type === 'attachment' ? evidenceById.get(src.evidenceId) : undefined;
      if (src && src.type === 'attachment' && ev) {
        const image = previewKind(ev.mimeType, ev.name) === 'image';
        const tooLarge = image && !(ev.fileSize <= MAX_EMBEDDED_DIAGRAM_BYTES);
        files.push({
          documentId: d.id,
          documentTitle: d.title,
          source: 'file',
          evidenceId: ev.id,
          fileName: ev.name,
          fileSize: ev.fileSize,
          sha256: recordedSha256(ev.fileHash)?.toLowerCase() ?? null,
          display: image && !tooLarge ? 'image' : 'listed',
          reason: !image ? 'not_image' : tooLarge ? 'too_large' : null,
        });
      } else {
        files.push({
          documentId: d.id,
          documentTitle: d.title,
          source: 'location',
          evidenceId: null,
          fileName: src && src.type === 'location' ? src.value : LOCATION_FALLBACK_NAME,
          fileSize: 0,
          sha256: null,
          display: 'listed',
          reason: 'location',
        });
      }
    }
    slots.push({ slot, expectedId, present: files.length > 0, files: files.slice(0, MAX_DIAGRAMS_PER_SLOT), notPresentCount, removedCount, omittedCount: Math.max(0, files.length - MAX_DIAGRAMS_PER_SLOT) });
  }
  return slots.length > 0 ? { slots } : null;
}

// ---------------------------------------------------------------------------------------------------------------- images

const startsWith = (b: Uint8Array, sig: readonly number[], at = 0): boolean => b.length >= at + sig.length && sig.every((v, i) => b[at + i] === v);
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_SIG = [0xff, 0xd8, 0xff];
const GIF87_SIG = [0x47, 0x49, 0x46, 0x38, 0x37, 0x61];
const GIF89_SIG = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61];
const RIFF_SIG = [0x52, 0x49, 0x46, 0x46];
const WEBP_SIG = [0x57, 0x45, 0x42, 0x50];

/** What the first bytes say the file is: PNG, JPEG, GIF or WebP; null for anything else (SVG, HTML, text, empty). */
export function sniffImageType(bytes: Uint8Array): DiagramImageType | null {
  if (startsWith(bytes, PNG_SIG)) return 'image/png';
  if (startsWith(bytes, JPEG_SIG)) return 'image/jpeg';
  if (startsWith(bytes, GIF87_SIG) || startsWith(bytes, GIF89_SIG)) return 'image/gif';
  if (startsWith(bytes, RIFF_SIG) && startsWith(bytes, WEBP_SIG, 8)) return 'image/webp';
  return null;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Standard base64 with padding (no btoa or Buffer: runs the same in the browser and in Node). */
export function bytesToBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  let chunk = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = bytes.length - i;
    const v = (bytes[i] << 16) | ((n > 1 ? bytes[i + 1] : 0) << 8) | (n > 2 ? bytes[i + 2] : 0);
    chunk += B64[(v >> 18) & 63] + B64[(v >> 12) & 63] + (n > 1 ? B64[(v >> 6) & 63] : '=') + (n > 2 ? B64[v & 63] : '=');
    if (chunk.length >= 8192) {
      parts.push(chunk);
      chunk = '';
    }
  }
  parts.push(chunk);
  return parts.join('');
}

/**
 * A data URI for the printable HTML, or null. The declared type must pass the app's preview rule as an image, the first bytes must be a PNG, JPEG, GIF or
 * WebP, and the file must be within the per-image limit. The URI carries the SNIFFED type, never the declared one.
 */
export function toDiagramDataUri(bytes: Uint8Array, declaredMime: string, name: string): string | null {
  if (previewKind(declaredMime, name) !== 'image') return null;
  if (bytes.length === 0 || bytes.length > MAX_EMBEDDED_DIAGRAM_BYTES) return null;
  const type = sniffImageType(bytes);
  if (!type) return null;
  return `data:${type};base64,${bytesToBase64(bytes)}`;
}

const SAFE_IMAGE_DATA_URI = /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/]*={0,2}$/;

/** True only for a base64 PNG, JPEG, GIF or WebP data URI: the one shape the printable HTML puts in an <img>. */
export function isSafeImageDataUri(v: unknown): v is string {
  return typeof v === 'string' && SAFE_IMAGE_DATA_URI.test(v);
}

// ---------------------------------------------------------------------------------------------------------------- output

function figureOf(f: SspDiagramFile): ReportFigure {
  return {
    evidenceId: f.evidenceId,
    caption: f.documentTitle,
    fileName: f.fileName,
    sha256: f.sha256,
    display: f.display,
    ...(f.reason ? { note: NOTE_BY_REASON[f.reason] } : {}),
  };
}

/** 2.1.4 Network Diagram and 2.1.5 Data Flow Diagram (the slots present in the snapshot): text and figure records only, never image bytes. */
export function sspDiagramSubsections(s: SspDiagramsSnapshot): ReportSubsection[] {
  return s.slots.map((st) => {
    const counts = diagramCountsNote(st);
    if (st.files.length === 0) return { title: DIAGRAM_TITLES[st.slot], content: [diagramNotRecorded(st.slot), counts].filter((n) => n !== '').join(' ') };
    return { title: DIAGRAM_TITLES[st.slot], content: [diagramIntro(st.slot), counts].filter((n) => n !== '').join(' '), figures: st.files.map(figureOf) };
  });
}

/** The Markdown of 2.1.4 and 2.1.5: files by title, file name and SHA-256 only. Ends with a blank line; goes between 2.1 and 2.2. */
export function sspDiagramsMarkdown(s: SspDiagramsSnapshot): string {
  let md = '';
  for (const st of s.slots) {
    const counts = diagramCountsNote(st);
    md += `### ${DIAGRAM_TITLES[st.slot]}\n\n`;
    if (st.files.length === 0) {
      md += `${[diagramNotRecorded(st.slot), counts].filter((n) => n !== '').join(' ')}\n\n`;
      continue;
    }
    md += `${[diagramIntro(st.slot), counts].filter((n) => n !== '').join(' ')}\n\n`;
    for (const f of st.files) md += `- **${oneLine(f.documentTitle)}**: ${oneLine(f.fileName)}, SHA-256 ${f.sha256 ?? NOT_RECORDED_HASH}\n`;
    md += `\nImages are embedded in the printable SSP only; this Markdown lists the files by name and SHA-256.\n\n`;
  }
  return md;
}

const NOT_RECORDED_HASH = 'not recorded';

/** The plain text of 2.1.4 and 2.1.5 for "Copy Plaintext": the Markdown's lines without markup, files by title, file name and SHA-256 only. Ends with a blank line. */
export function sspDiagramsPlainText(s: SspDiagramsSnapshot): string {
  let text = '';
  for (const st of s.slots) {
    const counts = diagramCountsNote(st);
    text += `${DIAGRAM_TITLES[st.slot].toUpperCase()}:\n`;
    if (st.files.length === 0) {
      text += `${[diagramNotRecorded(st.slot), counts].filter((n) => n !== '').join(' ')}\n\n`;
      continue;
    }
    text += `${[diagramIntro(st.slot), counts].filter((n) => n !== '').join(' ')}\n\n`;
    for (const f of st.files) text += `- ${oneLine(f.documentTitle)}: ${oneLine(f.fileName)}, SHA-256 ${f.sha256 ?? NOT_RECORDED_HASH}\n`;
    text += `\nImages are embedded in the printable SSP only; this text lists the files by name and SHA-256.\n\n`;
  }
  return text;
}

/** The advisory completeness items of section 2.1 (one per slot): a missing diagram never stops an export. */
export function diagramCompletenessItems(d: { slot: SspDiagramSlot; present: boolean }[]): SspItemStatus[] {
  return d.map((x) => ({ id: `diagram:${x.slot}`, sectionId: 'environment', label: SLOT_LABELS[x.slot], severity: 'advisory', missing: !x.present }));
}
