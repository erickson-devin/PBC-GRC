import JSZip from 'jszip';
import { CompiledDocument, ReportTable } from '../../types/report';
import {
  PITCH_BLACK_CYBER_LOGO_BASE64,
  documentFileName,
  escapeHtml,
  figureImageUri,
  figureListedText,
  isIdCell,
  saveBlob,
  statusBadgeClass,
} from './reportExporters';
import { NOT_RECORDED, SIGNATURE_BLANK } from './documentDefaults';
import { isInventoryDocumentType } from './inventoryDocuments';

/**
 * Word (.docx) export of a compiled document. It mirrors what generatePrintableHtml renders (same texts, labels and fallbacks) as an editable
 * file. Text is written verbatim: no Markdown is parsed. Loaded on demand (its own chunk) because it carries the zip library.
 */

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
// A fixed timestamp for every part, so the same document always produces the same bytes
const DOCX_ZIP_DATE = new Date('2000-01-01T12:00:00Z');
const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const EMU_PER_PIXEL = 9525;
const LOGO_MAX_CX = 552450; // 0.6 inch
const FIGURE_MAX_CX = 5943600; // 6.5 inch, the text width
const TABLE_WIDTH_DXA = 9360;

const NS_W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const REL_BASE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/** Escapes text for XML and drops the characters XML 1.0 cannot hold. */
function xml(s: string | number | null | undefined): string {
  return escapeHtml(String(s ?? '').replace(/[^\x09\x0A\x0D\x20-퟿-�\u{10000}-\u{10FFFF}]/gu, ''));
}

/** One run: lines joined by a line break, tabs kept as tabs. */
function run(text: string, opts: { b?: boolean; i?: boolean } = {}): string {
  const rPr = opts.b || opts.i ? `<w:rPr>${opts.b ? '<w:b/>' : ''}${opts.i ? '<w:i/>' : ''}</w:rPr>` : '';
  const lines = xml(text)
    .split(/\r?\n/)
    .map(line => line.split('\t').map(part => `<w:t xml:space="preserve">${part}</w:t>`).join('<w:tab/>'))
    .join('<w:br/>');
  return `<w:r>${rPr}${lines}</w:r>`;
}

function para(
  text: string,
  opts: { style?: string; b?: boolean; i?: boolean; pageBreakBefore?: boolean; borderBottom?: boolean } = {}
): string {
  const pPr =
    (opts.style ? `<w:pStyle w:val="${opts.style}"/>` : '') +
    (opts.pageBreakBefore ? '<w:pageBreakBefore/>' : '') +
    (opts.borderBottom ? '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="0F172A"/></w:pBdr>' : '');
  return `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${text ? run(text, opts) : ''}</w:p>`;
}

function cell(text: string, bold: boolean, shaded = false): string {
  const tcPr = shaded ? '<w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/></w:tcPr>' : '';
  return `<w:tc>${tcPr}${para(text, { b: bold })}</w:tc>`;
}

function tableXml(columnCount: number, rows: string[]): string {
  const border = (side: string) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/>`;
  const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('');
  const grid = `<w:gridCol w:w="${Math.floor(TABLE_WIDTH_DXA / columnCount)}"/>`.repeat(columnCount);
  return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${borders}</w:tblBorders></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${rows.join('')}</w:tbl>`;
}

function table(tbl: ReportTable): string {
  const rows = tbl.rows.map(row => (Array.isArray(row) ? row : row.cells).map(c => String(c ?? '')));
  const n = Math.max(1, tbl.headers.length, ...rows.map(r => r.length));
  const head = `<w:tr><w:trPr><w:tblHeader/></w:trPr>${Array.from({ length: n }, (_, idx) => cell(tbl.headers[idx] ?? '', true, true)).join('')}</w:tr>`;
  const body = rows.map(cells => {
    const padded = Array.from({ length: n }, (_, idx) => cells[idx] ?? '');
    return `<w:tr>${padded
      .map((text, idx) => {
        const headerName = tbl.headers[idx] || '';
        const bold = isIdCell(text) || (/status|compliance posture/i.test(headerName) && statusBadgeClass(text) !== null);
        return cell(text, bold);
      })
      .join('')}</w:tr>`;
  });
  return tableXml(n, [head, ...body]);
}

function kvTable(pairs: { label: string; value: string }[]): string {
  return tableXml(
    2,
    pairs.map(p => `<w:tr>${cell(p.label, true)}${cell(p.value, false)}</w:tr>`)
  );
}

function image(rid: string, cx: number, cy: number, id: number, name: string): string {
  return (
    `<w:p><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/>` +
    `<wp:docPr id="${id}" name="Picture ${id}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`
  );
}

// ------------------------------------------------------------------------------------------------------------------ images

type ImageExt = 'png' | 'jpeg' | 'gif';
interface DocxImage {
  n: number;
  ext: ImageExt;
  bytes: Uint8Array;
}

/** Pixel size read from the file header, or null when it cannot be read. */
function imageSize(bytes: Uint8Array, ext: ImageExt): { w: number; h: number } | null {
  const u16be = (o: number) => (bytes[o] << 8) | bytes[o + 1];
  const u32be = (o: number) => ((bytes[o] << 24) | (bytes[o + 1] << 16) | (bytes[o + 2] << 8) | bytes[o + 3]) >>> 0;
  let size: { w: number; h: number } | null = null;
  if (ext === 'png' && bytes.length >= 24) {
    size = { w: u32be(16), h: u32be(20) };
  } else if (ext === 'gif' && bytes.length >= 10) {
    size = { w: bytes[6] | (bytes[7] << 8), h: bytes[8] | (bytes[9] << 8) };
  } else if (ext === 'jpeg') {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = bytes[i + 1];
      if (marker === 0xff) {
        i++;
      } else if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2;
      } else if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        size = { h: u16be(i + 5), w: u16be(i + 7) };
        break;
      } else {
        i += 2 + u16be(i + 2);
      }
    }
  }
  return size && size.w > 0 && size.h > 0 ? size : null;
}

function drawingSize(size: { w: number; h: number } | null, maxCx: number): { cx: number; cy: number } {
  if (!size) return { cx: maxCx, cy: Math.round(maxCx * 0.75) };
  const cx = Math.min(size.w * EMU_PER_PIXEL, maxCx);
  return { cx, cy: Math.round((size.h * cx) / size.w) };
}

/** Decodes an image data URI into a part; null when it is not a png, jpeg or gif (webp is listed instead). */
function decodeImage(uri: string, n: number): DocxImage | null {
  const m = /^data:image\/(png|jpeg|gif);base64,(.*)$/s.exec(uri);
  if (!m) return null;
  return { n, ext: m[1] as ImageExt, bytes: Uint8Array.from(atob(m[2]), c => c.charCodeAt(0)) };
}

// ------------------------------------------------------------------------------------------------------------------- parts

const STYLES_XML =
  `${XML_DECLARATION}<w:styles ${NS_W}>` +
  '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr></w:rPrDefault>' +
  '<w:pPrDefault><w:pPr><w:spacing w:after="120"/></w:pPr></w:pPrDefault></w:docDefaults>' +
  '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
  '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:rPr><w:b/><w:sz w:val="48"/><w:szCs w:val="48"/></w:rPr></w:style>' +
  '<w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:rPr><w:sz w:val="26"/><w:szCs w:val="26"/></w:rPr></w:style>' +
  '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="360" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr></w:style>' +
  '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:style>' +
  '<w:style w:type="paragraph" w:styleId="Caption"><w:name w:val="caption"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:rPr><w:i/><w:sz w:val="17"/><w:szCs w:val="17"/></w:rPr></w:style>' +
  '</w:styles>';

function bannerParagraph(text: string): string {
  return `<w:p><w:pPr><w:jc w:val="center"/></w:pPr>${run(text, { b: true })}</w:p>`;
}

function headerXml(classification: string): string {
  return `${XML_DECLARATION}<w:hdr ${NS_W}>${bannerParagraph(`${classification} — EVENT HORIZON: SINGULARITY (PITCH BLACK CYBER)`)}</w:hdr>`;
}

function footerXml(classification: string): string {
  const page = '<w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:fldSimple w:instr="PAGE"><w:r><w:t>1</w:t></w:r></w:fldSimple></w:p>';
  return `${XML_DECLARATION}<w:ftr ${NS_W}>${bannerParagraph(`${classification} — GENERATED BY EVENT HORIZON: SINGULARITY (PITCH BLACK CYBER)`)}${page}</w:ftr>`;
}

function contentTypesXml(): string {
  const wml = 'application/vnd.openxmlformats-officedocument.wordprocessingml';
  return (
    `${XML_DECLARATION}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Default Extension="png" ContentType="image/png"/>' +
    '<Default Extension="jpeg" ContentType="image/jpeg"/>' +
    '<Default Extension="gif" ContentType="image/gif"/>' +
    `<Override PartName="/word/document.xml" ContentType="${wml}.document.main+xml"/>` +
    `<Override PartName="/word/styles.xml" ContentType="${wml}.styles+xml"/>` +
    `<Override PartName="/word/header1.xml" ContentType="${wml}.header+xml"/>` +
    `<Override PartName="/word/footer1.xml" ContentType="${wml}.footer+xml"/>` +
    '</Types>'
  );
}

function rootRelsXml(): string {
  return (
    `${XML_DECLARATION}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="${REL_BASE}/officeDocument" Target="word/document.xml"/></Relationships>`
  );
}

function documentRelsXml(images: DocxImage[]): string {
  const imageRels = images
    .map(img => `<Relationship Id="rId${img.n + 3}" Type="${REL_BASE}/image" Target="media/image${img.n}.${img.ext}"/>`)
    .join('');
  return (
    `${XML_DECLARATION}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="${REL_BASE}/styles" Target="styles.xml"/>` +
    `<Relationship Id="rId2" Type="${REL_BASE}/header" Target="header1.xml"/>` +
    `<Relationship Id="rId3" Type="${REL_BASE}/footer" Target="footer1.xml"/>` +
    `${imageRels}</Relationships>`
  );
}

const DOCUMENT_OPEN =
  `<w:document ${NS_W} xmlns:r="${REL_BASE}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ` +
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">';

const SECT_PR =
  '<w:sectPr><w:headerReference w:type="default" r:id="rId2"/><w:footerReference w:type="default" r:id="rId3"/>' +
  '<w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>';

// ------------------------------------------------------------------------------------------------------------------ export

/** Builds the .docx file (a zip of WordprocessingML parts) for a compiled document. The same document always gives the same bytes. */
export async function generateDocx(
  doc: CompiledDocument,
  options: { diagramImages?: Readonly<Record<string, string>> } = {}
): Promise<Uint8Array> {
  const meta = doc.metadata;
  const metrics = doc.summaryMetrics;
  const classification = meta.classificationLevel || 'UNCLASSIFIED // CUI';
  const images: DocxImage[] = [];
  const addImage = (uri: string): DocxImage | null => {
    const img = decodeImage(uri, images.length + 1);
    if (img) images.push(img);
    return img;
  };
  const drawing = (img: DocxImage, maxCx: number): string => {
    const { cx, cy } = drawingSize(imageSize(img.bytes, img.ext), maxCx);
    return image(`rId${img.n + 3}`, cx, cy, img.n, `image${img.n}.${img.ext}`);
  };

  const body: string[] = [];

  const logo = addImage(PITCH_BLACK_CYBER_LOGO_BASE64);
  if (logo) body.push(drawing(logo, LOGO_MAX_CX));
  body.push(para('Event Horizon: Singularity (Pitch Black Cyber)', { b: true }));
  body.push(para('Central Governance & Compliance Engine', { b: true }));
  body.push(para(`${meta.framework} • NIST / AICPA / HHS DEFENSE GRADE`, { b: true }));
  body.push(para(doc.title, { style: 'Title' }));
  body.push(para(doc.subtitle, { style: 'Subtitle' }));
  body.push(
    kvTable([
      { label: 'Information System', value: meta.systemName || NOT_RECORDED },
      { label: 'Governing Organization', value: meta.organizationName || NOT_RECORDED },
      { label: 'CAGE Code / SAM Status', value: `${meta.cageCode || NOT_RECORDED} • ${meta.samStatus || NOT_RECORDED}` },
      { label: 'Operational Status', value: meta.operationalStatus },
      { label: 'System Owner', value: meta.systemOwner || NOT_RECORDED },
      { label: 'Primary Assessor / Author', value: meta.primaryAssessor || NOT_RECORDED },
      { label: 'Assessment Date', value: meta.assessmentDate },
      { label: 'Document Revision', value: meta.version },
    ])
  );
  if (!isInventoryDocumentType(doc.documentType)) {
    body.push(para('Assessment Compliance Readiness Posture', { b: true }));
    body.push(
      para(`${metrics.metCount} of ${metrics.totalControls} Controls Implemented (${metrics.inProgressCount} In-Progress, ${metrics.notMetCount} Unmet)`)
    );
    body.push(para(`${metrics.completionPercentage}% MET`, { b: true }));
  }
  for (const role of ['System Owner', 'Assessor / Author']) {
    body.push(para('', { borderBottom: true }));
    body.push(para(role, { b: true }));
    body.push(para(`Name: ${SIGNATURE_BLANK} — Date: ${SIGNATURE_BLANK}`));
  }
  body.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');

  for (let i = 0; i < doc.sections.length; i++) {
    const sec = doc.sections[i];
    body.push(para(sec.title, { style: 'Heading1', pageBreakBefore: i > 0 && i % 2 === 0 }));
    if (sec.summary) body.push(para(sec.summary, { i: true }));
    if (sec.content) body.push(para(sec.content));
    if (sec.table && sec.table.headers.length > 0) body.push(table(sec.table));

    for (const sub of sec.subsections ?? []) {
      body.push(para(sub.title, { style: 'Heading2' }));
      if (sub.content) body.push(para(sub.content));
      if (sub.items && sub.items.length > 0) body.push(kvTable(sub.items));
      if (sub.table && sub.table.headers.length > 0) body.push(table(sub.table));
      for (const fig of sub.figures ?? []) {
        const uri = figureImageUri(fig, options.diagramImages);
        const img = uri ? addImage(uri) : null;
        if (img) {
          body.push(drawing(img, FIGURE_MAX_CX));
          body.push(para(`${fig.caption} — ${fig.fileName}`, { style: 'Caption' }));
        } else {
          body.push(para(figureListedText(fig)));
        }
      }
    }
  }

  const zip = new JSZip();
  const add = (path: string, data: string | Uint8Array) => zip.file(path, data, { date: DOCX_ZIP_DATE, createFolders: false });
  add('[Content_Types].xml', contentTypesXml());
  add('_rels/.rels', rootRelsXml());
  add('word/document.xml', `${XML_DECLARATION}${DOCUMENT_OPEN}<w:body>${body.join('')}${SECT_PR}</w:body></w:document>`);
  add('word/styles.xml', STYLES_XML);
  add('word/_rels/document.xml.rels', documentRelsXml(images));
  add('word/header1.xml', headerXml(classification));
  add('word/footer1.xml', footerXml(classification));
  for (const img of images) add(`word/media/image${img.n}.${img.ext}`, img.bytes);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/** Downloads the document as an editable Word file. */
export async function downloadDocxDocument(doc: CompiledDocument, diagramImages?: Readonly<Record<string, string>>): Promise<void> {
  const bytes = await generateDocx(doc, { diagramImages });
  saveBlob(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: DOCX_MIME }), documentFileName(doc, 'docx'));
}
