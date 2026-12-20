/**
 * Finding the right passages of a book for a question, entirely on the device.
 *
 * The book is cut into passages of about 200 words that never cross a chapter, and
 * each keeps the PDF page it starts on so answers can cite it. Passages are ranked
 * with BM25, the classic search-engine formula, which needs no model download and
 * is very good at the exact terms (names, part numbers, jargon) work documents use.
 */
import type { Book } from '../book/types';

export interface Passage {
  /** Position in the book, from 0. */
  index: number;
  page: number;
  endPage: number;
  chapter: number;
  text: string;
  words: number;
}

const STOP = new Set(
  'a an and are as at be but by for from has have he her his i if in into is it its of on or our she so that the their them then there these they this to was we were what when where which who why will with you your not no can do does did how than also may been more most other some such only over any each about after before between both during through under again further once all very just should would could'.split(' '),
);

/** Lower-case word stems, without common filler words. */
export function terms(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.toLowerCase().normalize('NFKD').match(/[\p{L}\p{N}]+/gu) ?? []) {
    if (raw.length < 2 || STOP.has(raw)) continue;
    out.push(stem(raw));
  }
  return out;
}

/** A light stemmer: enough to match "engines" with "engine" and "measured" with "measure". */
export function stem(w: string): string {
  if (w.length > 5 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2);
  if (w.length > 4 && w.endsWith('es') && /(ss|sh|ch|x|z)es$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

export function passagesOf(book: Book, target = 200): Passage[] {
  const out: Passage[] = [];
  let cur: Passage | null = null;
  const flush = () => {
    if (cur && cur.words) out.push(cur);
    cur = null;
  };
  for (const b of book.blocks) {
    if (cur && (cur.chapter !== b.chapter || cur.words >= target)) flush();
    // Long paragraphs are split on sentences so a passage stays focused.
    const pieces = b.words > target * 1.5 ? splitSentences(b.text, target) : [b.text];
    for (const piece of pieces) {
      const words = piece.split(/\s+/).filter(Boolean).length;
      if (cur && cur.words + words > target * 1.4) flush();
      cur ??= { index: out.length, page: b.page, endPage: b.page, chapter: b.chapter, text: '', words: 0 };
      cur.text += (cur.text ? (b.kind === 'p' ? '\n' : '\n\n') : '') + piece;
      cur.words += words;
      cur.endPage = b.page;
    }
  }
  flush();
  return out.map((p, i) => ({ ...p, index: i }));
}

function splitSentences(text: string, target: number): string[] {
  const sentences = text.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) ?? [text];
  const out: string[] = [];
  let buf = '';
  let n = 0;
  for (const s of sentences) {
    const w = s.split(/\s+/).filter(Boolean).length;
    if (n && n + w > target) {
      out.push(buf.trim());
      buf = '';
      n = 0;
    }
    buf += s;
    n += w;
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

export interface Index {
  passages: Passage[];
  df: Map<string, number>;
  tf: Map<string, number>[];
  lengths: number[];
  avgLength: number;
}

export function buildIndex(passages: Passage[]): Index {
  const df = new Map<string, number>();
  const tf: Map<string, number>[] = [];
  const lengths: number[] = [];
  for (const p of passages) {
    const t = terms(p.text);
    const m = new Map<string, number>();
    for (const w of t) m.set(w, (m.get(w) ?? 0) + 1);
    for (const w of m.keys()) df.set(w, (df.get(w) ?? 0) + 1);
    tf.push(m);
    lengths.push(t.length);
  }
  const avgLength = lengths.reduce((a, b) => a + b, 0) / Math.max(1, lengths.length);
  return { passages, df, tf, lengths, avgLength };
}

export interface Hit {
  passage: Passage;
  score: number;
}

/** BM25 (k1 = 1.4, b = 0.75), with a small boost for passages that contain the exact phrase. */
export function search(index: Index, query: string, k = 6, onlyChapter?: number): Hit[] {
  const q = [...new Set(terms(query))];
  if (!q.length) return [];
  const N = index.passages.length;
  const phrase = query.trim().toLowerCase();
  const hits: Hit[] = [];
  for (let i = 0; i < N; i++) {
    const p = index.passages[i];
    if (onlyChapter != null && p.chapter !== onlyChapter) continue;
    const tf = index.tf[i];
    let score = 0;
    for (const w of q) {
      const f = tf.get(w);
      if (!f) continue;
      const n = index.df.get(w) ?? 0;
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      score += (idf * f * 2.4) / (f + 1.4 * (0.25 + (0.75 * index.lengths[i]) / (index.avgLength || 1)));
    }
    if (score > 0 && phrase.length > 6 && p.text.toLowerCase().includes(phrase)) score *= 1.5;
    if (score > 0) hits.push({ passage: p, score });
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, k);
}
