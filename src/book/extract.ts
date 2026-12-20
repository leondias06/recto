/**
 * Reads a PDF in the browser with PDF.js and turns it into a Book.
 * Nothing is uploaded: the file never leaves the device during conversion.
 */
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { sha256Hex } from './hash';
import { layoutPages, type OutlineEntry } from './layout';
import type { Book, PageText, TextFragment } from './types';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export interface ConvertProgress {
  stage: 'reading' | 'ocr' | 'layout';
  page: number;
  total: number;
}

/** Pages with fewer characters than this are treated as scanned images and sent to OCR. */
const OCR_THRESHOLD = 25;

function cleanTitle(raw: string | undefined, fileName: string): string {
  const fromMeta = (raw ?? '').trim();
  if (fromMeta && !/^(untitled|microsoft word|document\d*|\.pdf)/i.test(fromMeta) && fromMeta.length < 160) return fromMeta;
  return fileName
    .replace(/\.pdf$/i, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function readOutline(doc: pdfjs.PDFDocumentProxy): Promise<OutlineEntry[]> {
  try {
    const outline = await doc.getOutline();
    if (!outline) return [];
    const entries: OutlineEntry[] = [];
    for (const item of outline) {
      let dest = item.dest;
      if (typeof dest === 'string') dest = await doc.getDestination(dest);
      if (!Array.isArray(dest) || !dest[0]) continue;
      const ref = dest[0];
      const index = typeof ref === 'number' ? ref : await doc.getPageIndex(ref);
      entries.push({ title: item.title.trim(), page: index + 1 });
    }
    return entries;
  } catch {
    return [];
  }
}

function fontIsBold(page: pdfjs.PDFPageProxy, fontName: string, family: string | undefined): boolean {
  if (/bold|black|heavy|semibold/i.test(family ?? '')) return true;
  try {
    const objs = (page as unknown as { commonObjs: { has(n: string): boolean; get(n: string): { name?: string } } }).commonObjs;
    if (objs.has(fontName)) return /bold|black|heavy|semibold/i.test(objs.get(fontName)?.name ?? '');
  } catch {
    /* font not loaded yet: treat as regular */
  }
  return false;
}

async function ocrPage(page: pdfjs.PDFPageProxy, pageNumber: number): Promise<PageText> {
  const scale = 2;
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  await page.render({ canvas, viewport }).promise;
  const worker = await getOcrWorker();
  const { data } = await worker.recognize(canvas, {}, { blocks: true });
  const base = page.getViewport({ scale: 1 });
  const fragments: TextFragment[] = [];
  for (const block of data.blocks ?? []) {
    for (const para of block.paragraphs) {
      for (const line of para.lines) {
        if (line.confidence < 40 || !line.text.trim()) continue;
        const h = (line.bbox.y1 - line.bbox.y0) / scale;
        fragments.push({
          text: line.text.trim(),
          x: line.bbox.x0 / scale,
          y: base.height - line.bbox.y1 / scale,
          width: (line.bbox.x1 - line.bbox.x0) / scale,
          fontSize: Math.max(4, h * 0.8),
          bold: false,
        });
      }
    }
  }
  canvas.width = canvas.height = 0;
  return { page: pageNumber, width: base.width, height: base.height, fragments, ocr: true };
}

type OcrWorker = Awaited<ReturnType<typeof import('tesseract.js').createWorker>>;
let ocrWorker: Promise<OcrWorker> | null = null;
function getOcrWorker(): Promise<OcrWorker> {
  // Loaded only when a scanned page is found, so normal PDFs stay fast.
  ocrWorker ??= import('tesseract.js').then((t) => t.createWorker('eng'));
  return ocrWorker;
}

export async function convertPdf(file: File, onProgress?: (p: ConvertProgress) => void): Promise<{ book: Book; bytes: ArrayBuffer }> {
  const bytes = await file.arrayBuffer();
  const id = await sha256Hex(bytes);
  // PDF.js takes ownership of the buffer it is given, so hand it a copy.
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes.slice(0)) });
  const doc = await task.promise;
  const total = doc.numPages;
  const pages: PageText[] = [];
  let ocrPages = 0;

  try {
    for (let n = 1; n <= total; n++) {
      onProgress?.({ stage: 'reading', page: n, total });
      const page = await doc.getPage(n);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const fragments: TextFragment[] = [];
      let chars = 0;
      for (const item of content.items) {
        if (!('str' in item) || !item.str) continue;
        const [a, b, , d, e, f] = item.transform as number[];
        const fontSize = Math.hypot(b, d) || Math.abs(a) || item.height;
        // Convert to page space from the bottom-left, accounting for cropped pages.
        const x = e - (viewport.viewBox?.[0] ?? 0);
        const y = f - (viewport.viewBox?.[1] ?? 0);
        const style = content.styles[item.fontName];
        fragments.push({ text: item.str, x, y, width: item.width, fontSize, bold: fontIsBold(page, item.fontName, style?.fontFamily) });
        chars += item.str.trim().length;
      }
      let pageText: PageText = { page: n, width: viewport.width, height: viewport.height, fragments };
      if (chars < OCR_THRESHOLD) {
        onProgress?.({ stage: 'ocr', page: n, total });
        try {
          const scanned = await ocrPage(page, n);
          if (scanned.fragments.length) {
            pageText = scanned;
            ocrPages++;
          }
        } catch (err) {
          console.warn(`OCR failed on page ${n}`, err);
        }
      }
      pages.push(pageText);
      page.cleanup();
      // Let the screen update between pages on very long files.
      if (n % 20 === 0) await new Promise((r) => setTimeout(r, 0));
    }

    onProgress?.({ stage: 'layout', page: total, total });
    const outline = await readOutline(doc);
    const meta = await doc.getMetadata().catch(() => null);
    const info = (meta?.info ?? {}) as { Title?: string };
    const result = layoutPages(pages, outline);

    const book: Book = {
      id,
      title: cleanTitle(info.Title, file.name),
      pageCount: total,
      ...result,
      ocrPages,
      createdAt: Date.now(),
      fileSize: file.size,
    };
    return { book, bytes };
  } finally {
    await task.destroy();
  }
}
