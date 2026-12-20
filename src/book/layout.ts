/**
 * Turns the raw text of PDF pages into clean, book-shaped blocks.
 *
 * Everything here is pure (no PDF.js, no DOM) so it can be tested with
 * hand-made pages. The steps are:
 *   1. join text fragments into line segments
 *   2. drop running headers, footers and page numbers
 *   3. put segments in reading order (handles two-column pages)
 *   4. join lines into paragraphs, repairing hyphenated words
 *   5. spot headings from font size, weight and "Chapter 3" style labels
 *   6. split the book into chapters (PDF outline first, then headings)
 */
import type { Block, BlockKind, Chapter, PageText, TextFragment } from './types';

export interface Segment {
  page: number;
  text: string;
  x0: number;
  x1: number;
  y: number;
  fontSize: number;
  bold: boolean;
  /** 0 = full width or single column, 1 = left column, 2 = right column. */
  column: number;
}

export interface OutlineEntry {
  title: string;
  /** 1-based page. */
  page: number;
}

export interface LayoutResult {
  blocks: Block[];
  chapters: Chapter[];
  contentsGenerated: boolean;
  totalWords: number;
}

const SENTENCE_END = /[.!?:;"'”’)\]]$/;
const PAGE_NUMBER = /^[\s\-–—|•·]*(page\s+)?(\d{1,5}|[ivxlcdm]{1,7})(\s*(of|\/)\s*\d{1,5})?[\s\-–—|•·]*$/i;
const CHAPTER_LABEL = /^(chapter|part|section|lecture|unit|book)\s+([0-9]+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b[.:]?\s*/i;

export function countWords(text: string): number {
  const m = text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu);
  return m ? m.length : 0;
}

/** Step 1: fragments on the same baseline become one segment, split at wide gaps (column gutters). */
export function buildSegments(page: PageText): Segment[] {
  const frags = page.fragments
    .filter((f) => f.text.trim().length > 0 && f.fontSize > 0)
    .slice()
    .sort((a, b) => b.y - a.y || a.x - b.x);

  const rows: TextFragment[][] = [];
  for (const f of frags) {
    const row = rows[rows.length - 1];
    const similarSize = row && Math.max(row[0].fontSize, f.fontSize) / Math.min(row[0].fontSize, f.fontSize) < 1.3;
    if (row && similarSize && Math.abs(row[0].y - f.y) <= Math.max(row[0].fontSize, f.fontSize) * 0.45) row.push(f);
    else rows.push([f]);
  }

  const segments: Segment[] = [];
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
    let cur: Segment | null = null;
    let parts: string[] = [];
    let boldChars = 0;
    let chars = 0;
    const flush = () => {
      if (!cur) return;
      cur.text = parts.join('').replace(/\s+/g, ' ').trim();
      cur.bold = boldChars > chars / 2;
      if (cur.text) segments.push(cur);
      cur = null;
      parts = [];
      boldChars = 0;
      chars = 0;
    };
    for (const f of row) {
      const gap = cur ? f.x - cur.x1 : 0;
      if (cur && gap > Math.max(f.fontSize, cur.fontSize) * 1.2) flush();
      if (!cur) {
        cur = { page: page.page, text: '', x0: f.x, x1: f.x + f.width, y: f.y, fontSize: f.fontSize, bold: false, column: 0 };
      } else {
        const prev = parts[parts.length - 1] ?? '';
        if (gap > f.fontSize * 0.15 && !/\s$/.test(prev) && !/^\s/.test(f.text)) parts.push(' ');
        cur.x1 = Math.max(cur.x1, f.x + f.width);
        cur.fontSize = Math.max(cur.fontSize, f.fontSize);
      }
      parts.push(f.text);
      const n = f.text.trim().length;
      chars += n;
      if (f.bold) boldChars += n;
    }
    flush();
  }
  return segments;
}

function edgeKey(text: string): string {
  return text.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim();
}

/** Step 2: remove text that repeats at the top or bottom of many pages, and bare page numbers. */
export function removeRunningText(pages: { page: PageText; segments: Segment[] }[]): Segment[][] {
  const inEdge = (s: Segment, h: number) => s.y > h * 0.9 || s.y < h * 0.08;
  const counts = new Map<string, number>();
  for (const { page, segments } of pages) {
    const seen = new Set<string>();
    for (const s of segments) if (inEdge(s, page.height)) seen.add(edgeKey(s.text));
    for (const k of seen) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const minRepeats = Math.max(3, Math.ceil(pages.length * 0.3));
  return pages.map(({ page, segments }) =>
    segments.filter((s) => {
      if (!inEdge(s, page.height)) return true;
      if (PAGE_NUMBER.test(s.text)) return false;
      return pages.length < 3 || (counts.get(edgeKey(s.text)) ?? 0) < minRepeats;
    }),
  );
}

/** Step 3: reading order. Two-column pages read top spanning text, left column, right column, bottom spanning text. */
export function orderSegments(segments: Segment[], pageWidth: number): Segment[] {
  const mid = pageWidth / 2;
  const slack = pageWidth * 0.03;
  const left: Segment[] = [];
  const right: Segment[] = [];
  const span: Segment[] = [];
  for (const s of segments) {
    if (s.x1 <= mid + slack) left.push(s);
    else if (s.x0 >= mid - slack) right.push(s);
    else span.push(s);
  }
  const byY = (a: Segment, b: Segment) => b.y - a.y || a.x0 - b.x0;
  const twoColumn = left.length >= 3 && right.length >= 3 && span.length <= (left.length + right.length) * 0.4;
  if (!twoColumn) return segments.map((s) => ({ ...s, column: 0 })).sort(byY);

  const cols = [...left, ...right];
  const top = Math.max(...cols.map((s) => s.y));
  const bottom = Math.min(...cols.map((s) => s.y));
  const above = span.filter((s) => s.y > top).sort(byY);
  const below = span.filter((s) => s.y < bottom).sort(byY);
  // Spanning text in the middle of the columns (rare) is read with the left column.
  const middle = span.filter((s) => s.y <= top && s.y >= bottom);
  return [
    ...above.map((s) => ({ ...s, column: 0 })),
    ...[...left, ...middle].sort(byY).map((s) => ({ ...s, column: 1 })),
    ...right.sort(byY).map((s) => ({ ...s, column: 2 })),
    ...below.map((s) => ({ ...s, column: 0 })),
  ];
}

interface Para {
  text: string;
  page: number;
  fontSize: number;
  bold: boolean;
  lines: number;
}

function joinLine(prev: string, next: string): string {
  if (/[A-Za-z\u00C0-\u024F]-$/.test(prev) && /^[a-z\u00DF-\u00FF]/.test(next)) return prev.slice(0, -1) + next;
  return prev + ' ' + next;
}

/** Step 4: lines to paragraphs, across columns and page breaks. */
export function buildParagraphs(orderedPages: Segment[][]): Para[] {
  const paras: Para[] = [];
  let cur: Para | null = null;
  let prev: Segment | null = null;
  let prevBounds = { left: 0, right: 0 };

  for (const segs of orderedPages) {
    // Column bounds per (page, column) so indents and short lines can be judged.
    const bounds = new Map<number, { left: number; right: number }>();
    for (const s of segs) {
      const b = bounds.get(s.column) ?? { left: Infinity, right: -Infinity };
      b.left = Math.min(b.left, s.x0);
      b.right = Math.max(b.right, s.x1);
      bounds.set(s.column, b);
    }
    for (const s of segs) {
      const b = bounds.get(s.column)!;
      let breakHere = !cur || !prev;
      if (cur && prev) {
        const sizeJump = Math.abs(s.fontSize - prev.fontSize) > prev.fontSize * 0.15;
        const weightJump = s.bold !== prev.bold && (s.text.length < 100 || prev.text.length < 100);
        const sameFlow = s.page === prev.page && s.column === prev.column;
        const bigGap = sameFlow && prev.y - s.y > Math.max(s.fontSize, prev.fontSize) * 1.75;
        const indented = s.x0 > b.left + s.fontSize * 0.8 && SENTENCE_END.test(prev.text);
        const prevShort = prev.x1 < prevBounds.right - prev.fontSize * 3 && SENTENCE_END.test(prev.text);
        const newPageNewThought = !sameFlow && SENTENCE_END.test(prev.text) && /^[A-Z0-9“"(]/.test(s.text) && prevShort;
        breakHere = sizeJump || weightJump || bigGap || indented || prevShort || newPageNewThought;
      }
      if (breakHere) {
        cur = { text: s.text, page: s.page, fontSize: s.fontSize, bold: s.bold, lines: 1 };
        paras.push(cur);
      } else if (cur) {
        cur.text = joinLine(cur.text, s.text);
        cur.lines++;
      }
      prev = s;
      prevBounds = b;
    }
  }
  return paras;
}

/** The font size most characters are set in. */
export function bodyFontSize(paras: { text: string; fontSize: number }[]): number {
  const weight = new Map<number, number>();
  for (const p of paras) {
    const k = Math.round(p.fontSize * 2) / 2;
    weight.set(k, (weight.get(k) ?? 0) + p.text.length);
  }
  let best = 10;
  let bestW = -1;
  for (const [k, w] of weight) if (w > bestW) [best, bestW] = [k, w];
  return best;
}

/** Step 5: decide which paragraphs are headings. */
export function classify(paras: Para[]): { kind: BlockKind; text: string; page: number }[] {
  const body = bodyFontSize(paras);
  const out: { kind: BlockKind; text: string; page: number }[] = [];
  for (const p of paras) {
    const ratio = p.fontSize / body;
    const short = p.text.length <= 140;
    let kind: BlockKind = 'p';
    if (CHAPTER_LABEL.test(p.text) && p.text.length <= 90 && (ratio >= 1.05 || p.bold)) kind = 'h1';
    else if (short && ratio >= 1.6) kind = 'h1';
    else if (short && ratio >= 1.3) kind = 'h2';
    else if (short && ratio >= 1.12) kind = 'h3';
    else if (p.bold && p.lines <= 2 && p.text.length <= 90 && !/[.,;]$/.test(p.text)) kind = 'h3';

    const last = out[out.length - 1];
    // "Chapter 7" on its own line followed by its title becomes one heading.
    if (last && last.kind === 'h1' && CHAPTER_LABEL.test(last.text) && last.text.replace(CHAPTER_LABEL, '').trim() === '' && kind !== 'p') {
      last.text = `${last.text.replace(/[.:]\s*$/, '')}: ${p.text}`;
      continue;
    }
    out.push({ kind, text: p.text, page: p.page });
  }
  return out;
}

/** Step 6: chapters from the PDF outline, else from headings, else every ~25 pages. */
export function buildChapters(
  items: { kind: BlockKind; text: string; page: number }[],
  outline: OutlineEntry[],
  pageCount: number,
): LayoutResult {
  let list = items.slice();
  let starts: { index: number; title: string }[] = [];
  let contentsGenerated = false;

  const usableOutline = outline.filter((o) => o.page >= 1 && o.page <= pageCount).sort((a, b) => a.page - b.page);
  if (usableOutline.length >= 2) {
    for (const o of usableOutline) {
      let idx = list.findIndex((b) => b.page >= o.page);
      if (idx < 0) continue;
      const near = list.slice(idx, idx + 3).findIndex((b) => b.kind !== 'p' && b.page === list[idx].page);
      if (near >= 0) {
        idx += near;
        list[idx] = { ...list[idx], kind: 'h1' };
      } else {
        list.splice(idx, 0, { kind: 'h1', text: o.title, page: o.page });
      }
      if (!starts.some((s) => s.index === idx)) starts.push({ index: idx, title: o.title || list[idx].text });
    }
    // Re-index after inserts: rebuild from h1 markers matched above.
    starts = [];
    list.forEach((b, i) => {
      if (b.kind === 'h1') starts.push({ index: i, title: b.text });
    });
  } else {
    for (const level of ['h1', 'h2'] as const) {
      const found = list.map((b, i) => ({ b, i })).filter(({ b }) => b.kind === level);
      if (found.length >= 2) {
        if (level === 'h2') {
          list = list.map((b) => (b.kind === 'h2' ? { ...b, kind: 'h1' as BlockKind } : b.kind === 'h3' ? { ...b, kind: 'h2' as BlockKind } : b));
        }
        starts = found.map(({ b, i }) => ({ index: i, title: b.text }));
        break;
      }
    }
    if (starts.length < 2) {
      contentsGenerated = true;
      const step = pageCount > 60 ? 25 : pageCount > 20 ? 10 : Math.max(pageCount, 1);
      starts = [];
      for (let p = 1; p <= pageCount; p += step) {
        const idx = list.findIndex((b) => b.page >= p);
        if (idx >= 0 && !starts.some((s) => s.index === idx)) {
          const end = Math.min(p + step - 1, pageCount);
          starts.push({ index: idx, title: pageCount <= step ? 'The whole document' : `Pages ${p}–${end}` });
        }
      }
    } else {
      contentsGenerated = outline.length < 2;
    }
  }

  if (starts.length === 0 || starts[0].index > 0) {
    if (list.length > 0) starts.unshift({ index: 0, title: 'Opening pages' });
  }

  const blocks: Block[] = [];
  const chapters: Chapter[] = starts.map((s) => ({ title: s.title, start: s.index, words: 0 }));
  let ch = 0;
  list.forEach((b, i) => {
    while (ch + 1 < starts.length && i >= starts[ch + 1].index) ch++;
    const words = countWords(b.text);
    chapters[ch].words += words;
    blocks.push({ id: `b${i}`, kind: b.kind, text: b.text, page: b.page, chapter: ch, words });
  });
  const totalWords = chapters.reduce((n, c) => n + c.words, 0);
  return { blocks, chapters, contentsGenerated, totalWords };
}

/** The whole pipeline. */
export function layoutPages(pages: PageText[], outline: OutlineEntry[] = []): LayoutResult {
  const withSegs = pages.map((page) => ({ page, segments: buildSegments(page) }));
  const cleaned = removeRunningText(withSegs);
  const ordered = cleaned.map((segs, i) => orderSegments(segs, pages[i].width));
  const paras = buildParagraphs(ordered);
  const items = classify(paras);
  return buildChapters(items, outline, pages.length);
}
