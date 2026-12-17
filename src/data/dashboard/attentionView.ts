import type { ProgramAttention, ProgramSummary } from '../../types/programSummary';
import type { ReviewQueueResponse } from '../../types/reviewQueue';
import { reviewQueueRows, reviewQueueTotal } from '../reviewQueue/reviewQueueView';
import { reviewQueueCountText } from '../reviewQueue/reviewQueueUiView';
import { formatPoamDate } from './poamTarget';
import { overdueText } from './dashboardUiView';

/**
 * What the dashboard "Attention and health" card shows (#366), pure: one row per thing that may need a person, its plain-text status, its tone, the
 * place it is looked at, and the check of the server's attention block. Counts, flags and dates only: no name, title or note. No react, storage, clock or fetch.
 */

export const ATTENTION_ROW_IDS = ['poam_overdue', 'documents', 'review_queue', 'scanners', 'snapshot', 'responsibilities'] as const;
export type AttentionRowId = (typeof ATTENTION_ROW_IDS)[number];

export const ATTENTION_LABELS: Record<AttentionRowId, string> = {
  poam_overdue: 'Overdue POA&M entries',
  documents: 'Documents in draft or past review',
  review_queue: 'Waiting in the review queue',
  scanners: 'Scanner connections',
  snapshot: 'Last evidence snapshot',
  responsibilities: 'Your responsibilities due this week',
};

/** What a row counts: this program, the whole organization, both, or the signed-in person. */
export type AttentionScope = 'program' | 'tenant' | 'program_and_tenant' | 'me';

export const ATTENTION_SCOPES: Record<AttentionRowId, AttentionScope> = {
  poam_overdue: 'program',
  documents: 'tenant',
  review_queue: 'program_and_tenant',
  scanners: 'tenant',
  snapshot: 'tenant',
  responsibilities: 'me',
};

type AttentionTab = 'poam' | 'documents' | 'reviewqueue' | 'evidence' | 'responsibilities';

/** Where a row is looked at: a tab, or the service tokens dialog (profile menu). */
export type AttentionTarget = { kind: 'tab'; tab: AttentionTab } | { kind: 'dialog'; dialog: 'api_tokens' };

export const ATTENTION_TARGETS: Record<AttentionRowId, AttentionTarget> = {
  poam_overdue: { kind: 'tab', tab: 'poam' },
  documents: { kind: 'tab', tab: 'documents' },
  review_queue: { kind: 'tab', tab: 'reviewqueue' },
  scanners: { kind: 'dialog', dialog: 'api_tokens' },
  snapshot: { kind: 'tab', tab: 'evidence' },
  responsibilities: { kind: 'tab', tab: 'responsibilities' },
};

export type AttentionTone = 'clear' | 'attention' | 'info' | 'loading' | 'unavailable' | 'browser_only';

export interface AttentionRow {
  id: AttentionRowId;
  label: string;
  scope: AttentionScope;
  status: string;
  tone: AttentionTone;
  dateTime: string | null;
  target: AttentionTarget;
}

export const ATTENTION_TEXT = {
  browserOnly: 'Needs a server-backed organization',
  loading: 'Checking…',
  unavailable: 'Could not be checked',
} as const;

export interface AttentionInput {
  serverBacked: boolean;
  summary: { status: 'unsupported' | 'no_program' | 'loading' | 'ready' | 'error'; summary: ProgramSummary | null };
  reviewQueue: { status: 'unsupported' | 'loading' | 'ready' | 'error'; data?: ReviewQueueResponse };
}

export interface AttentionCardView {
  phase: 'browser_only' | 'no_program' | 'loading' | 'ready';
  rows: AttentionRow[];
  /** True when any part could not be checked: the card says so once, in text. */
  failed: boolean;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

/** The server's attention block, or the same shape with every section unread: a section with a bad field is null, bad token pushes read as an error, unknown keys are dropped. */
export function parseProgramAttention(raw: unknown): ProgramAttention {
  const r = isRecord(raw) ? raw : {};
  const section = (v: unknown): Record<string, unknown> | null => (isRecord(v) ? v : null);
  const documents = section(r.documents);
  const scanners = section(r.scanners);
  const snapshot = section(r.snapshot);
  const mine = section(r.myResponsibilities);
  const pushes = section(r.tokenPushes);
  return {
    documents: documents && isCount(documents.drafts) && isCount(documents.reviewOverdue) ? { drafts: documents.drafts, reviewOverdue: documents.reviewOverdue } : null,
    scanners: scanners && isCount(scanners.total) && isCount(scanners.stale) && isCount(scanners.failed) ? { total: scanners.total, stale: scanners.stale, failed: scanners.failed } : null,
    tokenPushes:
      pushes?.available === true && isCount(pushes.refused)
        ? { available: true, refused: pushes.refused }
        : pushes?.available === false && pushes.reason === 'role'
          ? { available: false, reason: 'role' }
          : { available: false, reason: 'error' },
    snapshot: snapshot && (typeof snapshot.lastAt === 'string' || snapshot.lastAt === null) && typeof snapshot.inThisProgram === 'boolean' ? { lastAt: snapshot.lastAt, inThisProgram: snapshot.inThisProgram } : null,
    myResponsibilities: mine && isCount(mine.dueThisWeek) && isCount(mine.overdue) ? { dueThisWeek: mine.dueThisWeek, overdue: mine.overdue } : null,
  };
}

type Cell = { status: string; tone: AttentionTone; dateTime?: string | null };

const row = (id: AttentionRowId, cell: Cell): AttentionRow => ({
  id,
  label: ATTENTION_LABELS[id],
  scope: ATTENTION_SCOPES[id],
  status: cell.status,
  tone: cell.tone,
  dateTime: cell.dateTime ?? null,
  target: ATTENTION_TARGETS[id],
});

const BROWSER_ONLY: Cell = { status: ATTENTION_TEXT.browserOnly, tone: 'browser_only' };
const LOADING: Cell = { status: ATTENTION_TEXT.loading, tone: 'loading' };
const UNAVAILABLE: Cell = { status: ATTENTION_TEXT.unavailable, tone: 'unavailable' };

const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);

function documentsCell(a: ProgramAttention): Cell {
  if (!a.documents) return UNAVAILABLE;
  // the Document Register's own words (its summaryLine), written here so the dashboard does not put the register's code in the first download
  const { drafts, reviewOverdue } = a.documents;
  const parts: string[] = [];
  if (drafts > 0) parts.push(drafts + ' ' + plural(drafts, 'draft', 'drafts'));
  if (reviewOverdue > 0) parts.push(reviewOverdue + ' review overdue');
  return parts.length === 0 ? { status: 'No drafts or overdue reviews', tone: 'clear' } : { status: parts.join(' · '), tone: 'attention' };
}

function scannersCell(a: ProgramAttention): Cell {
  const s = a.scanners;
  if (!s) return UNAVAILABLE;
  const refused = a.tokenPushes.available ? a.tokenPushes.refused : 0;
  const notChecked = a.tokenPushes.available === false && a.tokenPushes.reason === 'error' ? ' · push results not checked' : '';
  if (s.total === 0 && refused === 0) return { status: 'No scanners connected' + notChecked, tone: 'info' };
  if (s.stale === 0 && s.failed === 0 && refused === 0) {
    return { status: (s.total === 1 ? '1 scanner reporting' : `All ${s.total} reporting`) + notChecked, tone: notChecked ? 'info' : 'clear' };
  }
  const parts: string[] = [];
  if (s.stale > 0) parts.push(`${s.stale} stale`);
  if (s.failed > 0) parts.push(`${s.failed} failed`);
  if (refused > 0) parts.push(`${refused} ${plural(refused, 'push', 'pushes')} refused`);
  return { status: parts.join(' · ') + notChecked, tone: 'attention' };
}

function snapshotCell(a: ProgramAttention): Cell {
  const s = a.snapshot;
  if (!s) return UNAVAILABLE;
  if (s.lastAt === null) return { status: 'No snapshot yet', tone: 'info' };
  return { status: `Last taken ${formatPoamDate(s.lastAt.slice(0, 10))}${s.inThisProgram ? '' : ' (kept in another program)'}`, tone: 'info', dateTime: s.lastAt };
}

function responsibilitiesCell(a: ProgramAttention): Cell {
  const m = a.myResponsibilities;
  if (!m) return UNAVAILABLE;
  if (m.dueThisWeek === 0 && m.overdue === 0) return { status: 'Nothing due this week', tone: 'clear' };
  const parts: string[] = [];
  if (m.overdue > 0) parts.push(`${m.overdue} overdue`);
  if (m.dueThisWeek > 0) parts.push(`${m.dueThisWeek} due this week`);
  return { status: parts.join(' · '), tone: 'attention' };
}

/** Sources that could not be read (reason 'error') are named; a role or not-applicable source is expected and is never counted as missing. */
function reviewQueueCell(q: AttentionInput['reviewQueue']): { cell: Cell; failed: boolean } {
  if (q.status === 'unsupported') return { cell: BROWSER_ONLY, failed: false };
  if (q.status === 'loading') return { cell: LOADING, failed: false };
  if (q.status === 'error' || !q.data) return { cell: UNAVAILABLE, failed: true };
  const total = reviewQueueTotal(q.data).total;
  const errors = reviewQueueRows(q.data).filter((r) => !r.available && r.reason === 'error').length;
  const suffix = errors > 0 ? ` · ${errors} ${plural(errors, 'source', 'sources')} not counted` : '';
  return { cell: { status: reviewQueueCountText(total) + suffix, tone: total > 0 ? 'attention' : errors > 0 ? 'info' : 'clear' }, failed: errors > 0 };
}

/** The card: every row in the fixed order, in one phase. A refresh that failed keeps the last good data and still reports `failed`. */
export function attentionCard(input: AttentionInput): AttentionCardView {
  const { summary, reviewQueue } = input;
  if (!input.serverBacked || summary.status === 'unsupported') {
    return { phase: 'browser_only', rows: ATTENTION_ROW_IDS.map((id) => row(id, BROWSER_ONLY)), failed: false };
  }
  if (summary.status === 'no_program') return { phase: 'no_program', rows: [], failed: false };
  const queue = reviewQueueCell(reviewQueue);
  const data = summary.summary;
  if (!data) {
    const loading = summary.status === 'loading';
    const cell = loading ? LOADING : UNAVAILABLE;
    return {
      phase: loading ? 'loading' : 'ready',
      rows: [
        row('poam_overdue', cell),
        row('documents', cell),
        row('review_queue', queue.cell),
        row('scanners', cell),
        row('snapshot', cell),
        row('responsibilities', cell),
      ],
      failed: summary.status === 'error' || queue.failed,
    };
  }
  const attention = parseProgramAttention((data as { attention?: unknown }).attention);
  const overdue = data.poam.overdueCount;
  const failed =
    summary.status === 'error' ||
    queue.failed ||
    attention.documents === null ||
    attention.scanners === null ||
    attention.snapshot === null ||
    attention.myResponsibilities === null ||
    (attention.tokenPushes.available === false && attention.tokenPushes.reason === 'error');
  return {
    phase: 'ready',
    rows: [
      row('poam_overdue', overdue === 0 ? { status: 'None overdue', tone: 'clear' } : { status: overdueText(overdue), tone: 'attention' }),
      row('documents', documentsCell(attention)),
      row('review_queue', queue.cell),
      row('scanners', scannersCell(attention)),
      row('snapshot', snapshotCell(attention)),
      row('responsibilities', responsibilitiesCell(attention)),
    ],
    failed,
  };
}
