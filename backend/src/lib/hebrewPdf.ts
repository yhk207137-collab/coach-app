import PDFDocument from 'pdfkit';
import path from 'path';
import bidiFactory from 'bidi-js';

// PDF with right-to-left Hebrew. pdfkit lays text out left to right only, so each line is
// wrapped here, put into visual order by the Unicode bidi algorithm, and drawn as is.

const bidi = bidiFactory();
const FONT_DIR = path.join(__dirname, '..', '..', 'assets', 'fonts');
export const FONT_REGULAR = path.join(FONT_DIR, 'Heebo_400Regular.ttf');
export const FONT_BOLD = path.join(FONT_DIR, 'Heebo_700Bold.ttf');

// Logical text → the order its characters are drawn from left to right.
export function visualLine(line: string) {
  const levels = bidi.getEmbeddingLevels(line, 'rtl');
  const order = bidi.getReorderedIndices(line, levels);
  const mirrored = bidi.getMirroredCharactersMap(line, levels.levels);
  return order.map((i) => mirrored.get(i) ?? line[i]).join('');
}

type Doc = InstanceType<typeof PDFDocument>;

// The font's own layout would reverse Hebrew a second time: visual text is laid out as is.
function forceLtr(doc: Doc) {
  const f: any = (doc as any)._font?.font;
  if (!f || f.__ltr) return;
  const layout = f.layout.bind(f);
  f.layout = (s: string, features?: any, script?: any, lang?: any) => layout(s, features, script, lang, 'ltr');
  f.__ltr = true;
}

export function useFont(doc: Doc, file: string, size: number) {
  doc.font(file).fontSize(size);
  forceLtr(doc);
}

// Splits a paragraph into lines that fit the width (measured on the logical text; width does not depend on order).
function wrap(doc: Doc, text: string, width: number) {
  const out: string[] = [];
  for (const para of text.replace(/\r/g, '').split('\n')) {
    const words = para.split(/ +/);
    let line = '';
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (doc.widthOfString(next) <= width || !line) {
        // A single word longer than the line is cut by characters.
        if (!line && doc.widthOfString(word) > width) {
          let part = '';
          for (const ch of word) {
            if (doc.widthOfString(part + ch) > width && part) { out.push(part); part = ''; }
            part += ch;
          }
          line = part;
        } else line = next;
      } else {
        out.push(line);
        line = word;
      }
    }
    out.push(line);
  }
  return out;
}

export interface RtlOptions { width?: number; lineGap?: number; color?: string; align?: 'right' | 'center' }

// Draws right-aligned (or centered) Hebrew text at the current y, adding pages as needed. Returns the new y.
export function rtlText(doc: Doc, text: string, opts: RtlOptions = {}) {
  const left = doc.page.margins.left;
  const width = opts.width ?? doc.page.width - left - doc.page.margins.right;
  const right = left + width;
  const gap = opts.lineGap ?? 3;
  if (opts.color) doc.fillColor(opts.color);
  for (const line of wrap(doc, text, width)) {
    const h = doc.currentLineHeight(true);
    if (doc.y + h > doc.page.height - doc.page.margins.bottom) {
      doc.addPage();
      doc.y = doc.page.margins.top;
    }
    const vis = visualLine(line);
    const w = doc.widthOfString(vis);
    const x = opts.align === 'center' ? left + (width - w) / 2 : right - w;
    const y = doc.y;
    doc.text(vis, x, y, { lineBreak: false });
    doc.y = y + h + gap;
  }
  doc.x = left;
  return doc.y;
}

export function toBuffer(doc: Doc): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });
}
