import type { ReportSubsection, ReportTable } from '../../types/report';

/**
 * A report subsection (title, content, table) as Markdown and as the plain text of "Copy Plaintext", so the Markdown SSP and the copied
 * text word a section exactly as the compiled SSP does. Pure. Items and figures are not rendered (2.1.4 / 2.1.5 have their own in sspDiagrams.ts).
 */

/** One line: a CRLF, LF or CR becomes a space. */
export const oneLine = (v: string | number): string => String(v).replace(/\r?\n|\r/g, ' ');
const mdCell = (v: string | number): string => oneLine(v).replace(/\|/g, '\\|');

/** A Markdown table; every cell on one line with its pipes escaped. Ends with one newline. */
export const markdownTable = (headers: readonly string[], rows: ReadonlyArray<ReadonlyArray<string | number>>): string =>
  `| ${headers.map(mdCell).join(' | ')} |\n| ${headers.map(() => '---').join(' | ')} |\n${rows.map((r) => `| ${r.map(mdCell).join(' | ')} |`).join('\n')}\n`;

type TextSubsection = Pick<ReportSubsection, 'title' | 'content' | 'table'>;
const cellsOf = (row: ReportTable['rows'][number]): (string | number)[] => (Array.isArray(row) ? row : row.cells);
const contentLines = (content: string | undefined): string[] => (content ?? '').split(/\r?\n|\r/).filter((l) => l.trim() !== '');

/** `### title`, each content line its own paragraph, then the table. Ends with a blank line. */
export function reportSubsectionMarkdown(sub: TextSubsection): string {
  let md = `### ${oneLine(sub.title)}\n\n`;
  const lines = contentLines(sub.content);
  if (lines.length > 0) md += `${lines.join('\n\n')}\n\n`;
  if (sub.table && sub.table.headers.length > 0) md += `${markdownTable(sub.table.headers, sub.table.rows.map(cellsOf))}\n`;
  return md;
}

/** `TITLE:`, the content lines, then one `- Header: value; ...` line per table row. No markup. Ends with a blank line. */
export function reportSubsectionPlainText(sub: TextSubsection): string {
  let text = `${oneLine(sub.title).toUpperCase()}:\n`;
  for (const line of contentLines(sub.content)) text += `${line}\n`;
  const table = sub.table;
  if (table && table.headers.length > 0) {
    for (const row of table.rows) {
      const cells = cellsOf(row);
      text += `- ${table.headers.map((h, i) => `${oneLine(h)}: ${oneLine(cells[i] ?? '')}`).join('; ')}\n`;
    }
  }
  return `${text}\n`;
}
