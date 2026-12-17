import type { ReportSection, ReportSubsection } from '../../types/report';
import { isTailoredSspReport } from '../ssp/sspReportOptionsShape';

/**
 * #363: per-export options for the System Security Plan. They are applied once, in compileNistSSP. A server-backed program
 * may store a default (programs.ssp_report_options); the export window is the only reader and opens with it. The cover,
 * the classification marking, section 1 and the attestation are never optional.
 */
export type SspReportSectionKey = 'environment' | 'executiveSummary' | 'controlStatements';

export interface SspReportOptions {
  /** Sections 2, 3 and 4 (sections 1 and 5 always print). */
  sections: Record<SspReportSectionKey, boolean>;
  /** The [a] / [b] paragraphs and the Shared / Inherited lines in section 4. */
  objectiveDetail: boolean;
  /** 1.3, 1.3.1, 1.3.2 and 2.1.3. */
  inventories: boolean;
  /** 2.1.4 and 2.1.5. */
  diagrams: boolean;
}

export type SspReportPresetId = 'full' | 'managementSummary';

export const SSP_REPORT_DEFAULTS: Readonly<SspReportOptions> = Object.freeze({
  sections: Object.freeze({ environment: true, executiveSummary: true, controlStatements: true }),
  objectiveDetail: true,
  inventories: true,
  diagrams: true,
});

/** The compiled section id of each optional section. */
export const SSP_REPORT_SECTION_IDS: Record<SspReportSectionKey, string> = {
  environment: 'sec-2-system-environment',
  executiveSummary: 'sec-2-executive-summary',
  controlStatements: 'sec-3-control-narratives',
};

export const SSP_REPORT_OPTION_LABELS = {
  environment: '2. System Environment',
  executiveSummary: '3. Executive Summary & Assessment Posture',
  controlStatements: '4. Security Control Implementation Statements',
  objectiveDetail: 'Objective-level detail in the control statements',
  inventories: 'Inventories (1.3 System Details, 1.3.2 Governance documents, 2.1.3 User Devices)',
  diagrams: 'Diagrams (2.1.4 Network, 2.1.5 Data Flow)',
} as const;

/** What no option can remove, listed for the dialog. */
export const SSP_REPORT_ALWAYS_INCLUDED: readonly string[] = [
  'Cover page and classification marking',
  '1. System Identification & Governance Information (including 1.4 Information Types)',
  '5. System Security Plan Attestation & Approvals',
];

export const SSP_LEFT_OUT_NOTE = 'Left out of this edition of the System Security Plan on purpose (report options). This does not mean it is empty: the full edition includes it.';
export const OBJECTIVE_DETAIL_LEFT_OUT = 'Objective-level detail is left out of this edition on purpose (report options); the full System Security Plan includes it.';
export const SSP_TAILORED_SUBTITLE_SUFFIX = ' (tailored edition: content left out on purpose is marked where it would appear)';

const defaultsCopy = (): SspReportOptions => ({ ...SSP_REPORT_DEFAULTS, sections: { ...SSP_REPORT_DEFAULTS.sections } });

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Anything in, a complete options object out: a known key is taken only when it is a boolean, the rest is dropped. */
export function normalizeSspReportOptions(raw: unknown): SspReportOptions {
  const out = defaultsCopy();
  if (!isPlainObject(raw)) return out;
  if (typeof raw.objectiveDetail === 'boolean') out.objectiveDetail = raw.objectiveDetail;
  if (typeof raw.inventories === 'boolean') out.inventories = raw.inventories;
  if (typeof raw.diagrams === 'boolean') out.diagrams = raw.diagrams;
  if (isPlainObject(raw.sections)) {
    for (const k of Object.keys(out.sections) as SspReportSectionKey[]) {
      const v = raw.sections[k];
      if (typeof v === 'boolean') out.sections[k] = v;
    }
  }
  return out;
}

/** What the export window opens with: the program's saved default when it is a tailored edition, else the full plan. Always a fresh copy. */
export function sspReportStartingOptions(saved: SspReportOptions | null | undefined): SspReportOptions {
  return saved && isTailoredSspReport(saved) ? normalizeSspReportOptions(saved) : sspReportPreset('full');
}

/** A comparable key for a saved default: the full plan and nothing saved are the same key ('null'). */
export function savedSspReportOptionsKey(o: SspReportOptions | null | undefined): string {
  return JSON.stringify(o && isTailoredSspReport(o) ? normalizeSspReportOptions(o) : null);
}

export function sspReportPreset(id: SspReportPresetId): SspReportOptions {
  if (id === 'managementSummary') {
    return { sections: { environment: false, executiveSummary: true, controlStatements: false }, objectiveDetail: false, inventories: false, diagrams: false };
  }
  return defaultsCopy();
}

export function sspReportPresetOf(o: SspReportOptions): SspReportPresetId | 'custom' {
  // Compared by what prints: objective detail under a left-out section 4 and diagrams under a left-out section 2 change nothing
  const n = normalizeSspReportOptions(o);
  const effective: SspReportOptions = { sections: n.sections, objectiveDetail: n.objectiveDetail && n.sections.controlStatements, inventories: n.inventories, diagrams: n.diagrams && n.sections.environment };
  const same = (p: SspReportOptions) => JSON.stringify(effective) === JSON.stringify(p);
  if (same(sspReportPreset('full'))) return 'full';
  if (same(sspReportPreset('managementSummary'))) return 'managementSummary';
  return 'custom';
}

/** The labels of what is switched off, in label order. A choice already covered by a whole section being off is not repeated. */
export function sspReportLeftOutLabels(o: SspReportOptions): string[] {
  const out: string[] = [];
  if (!o.sections.environment) out.push(SSP_REPORT_OPTION_LABELS.environment);
  if (!o.sections.executiveSummary) out.push(SSP_REPORT_OPTION_LABELS.executiveSummary);
  if (!o.sections.controlStatements) out.push(SSP_REPORT_OPTION_LABELS.controlStatements);
  if (!o.objectiveDetail && o.sections.controlStatements) out.push(SSP_REPORT_OPTION_LABELS.objectiveDetail);
  // Inventories span sections 1 and 2, so turning section 2 off does not cover them
  if (!o.inventories) out.push(SSP_REPORT_OPTION_LABELS.inventories);
  if (!o.diagrams && o.sections.environment) out.push(SSP_REPORT_OPTION_LABELS.diagrams);
  return out;
}

/** A section kept in place (number, heading) with a note instead of its content. */
export function leftOutSection(sec: ReportSection): ReportSection {
  return { id: sec.id, title: sec.title, content: SSP_LEFT_OUT_NOTE };
}

export function leftOutSubsections(subs: ReportSubsection[]): ReportSubsection[] {
  return subs.map((s) => ({ title: s.title, content: SSP_LEFT_OUT_NOTE }));
}

/** The narrative without its objective paragraphs: `brief` is the same statement composed without objectives. */
export function withoutObjectiveDetail(full: string, brief: string): string {
  if (full === brief) return full;
  const head = brief.replace(/\s+$/, '');
  return head.trim() ? `${head}\n\n${OBJECTIVE_DETAIL_LEFT_OUT}` : OBJECTIVE_DETAIL_LEFT_OUT;
}
