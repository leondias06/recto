/** One shared PDF.js setup, plus helpers for showing the real pages of a PDF. */
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export { pdfjs };

/** Open a PDF from bytes. PDF.js takes ownership of the buffer, so pass a copy. */
export function openPdf(bytes: ArrayBuffer) {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes.slice(0)) });
  return task;
}

export interface OutlineItem {
  title: string;
  page: number;
  depth: number;
}

/** The PDF's own bookmarks, flattened, with 1-based page numbers. */
export async function readFullOutline(doc: pdfjs.PDFDocumentProxy, maxDepth = 3): Promise<OutlineItem[]> {
  const out: OutlineItem[] = [];
  try {
    const outline = await doc.getOutline();
    const walk = async (items: Awaited<ReturnType<typeof doc.getOutline>>, depth: number) => {
      for (const item of items ?? []) {
        const page = await destPage(doc, item.dest);
        if (page && item.title.trim()) out.push({ title: item.title.trim(), page, depth });
        if (depth + 1 < maxDepth && item.items?.length) await walk(item.items, depth + 1);
      }
    };
    await walk(outline, 0);
  } catch {
    /* no outline */
  }
  return out;
}

/** Resolve a PDF destination (named or explicit) to a 1-based page number. */
export async function destPage(doc: pdfjs.PDFDocumentProxy, dest: unknown): Promise<number | null> {
  try {
    let d = dest;
    if (typeof d === 'string') d = await doc.getDestination(d);
    if (!Array.isArray(d) || d[0] == null) return null;
    const ref = d[0];
    const index = typeof ref === 'number' ? ref : await doc.getPageIndex(ref);
    return index + 1;
  } catch {
    return null;
  }
}

/** A small picture of page 1, used as the book's cover on the shelf. */
export async function renderCover(doc: pdfjs.PDFDocumentProxy, width = 360): Promise<string | undefined> {
  try {
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: width / base.width });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    await page.render({ canvas, viewport }).promise;
    const url = canvas.toDataURL('image/jpeg', 0.86);
    canvas.width = canvas.height = 0;
    return url;
  } catch {
    return undefined;
  }
}
