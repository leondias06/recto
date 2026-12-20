/** Reading progress maths: where you are, how much is left, and how fast you read. */
import { countWords } from './layout';
import type { Book } from './types';

export const DEFAULT_WPM = 230;

/** Words before a given point (block index + character offset inside it). */
export function wordsBefore(book: Book, blockIndex: number, offset = 0): number {
  let n = 0;
  for (let i = 0; i < blockIndex && i < book.blocks.length; i++) n += book.blocks[i].words;
  const block = book.blocks[blockIndex];
  if (block && offset > 0) n += countWords(block.text.slice(0, offset));
  return n;
}

export function percentAt(book: Book, blockIndex: number, offset = 0): number {
  if (!book.totalWords) return 0;
  return Math.min(1, wordsBefore(book, blockIndex, offset) / book.totalWords);
}

export interface Whereabouts {
  chapterIndex: number;
  chapterTitle: string;
  /** 0..1 through the current chapter. */
  chapterPercent: number;
  minutesLeftInChapter: number;
  minutesLeftInBook: number;
  percent: number;
}

export function whereabouts(book: Book, blockIndex: number, offset: number, wpm = DEFAULT_WPM): Whereabouts {
  const i = Math.max(0, Math.min(blockIndex, book.blocks.length - 1));
  const chapterIndex = book.blocks[i]?.chapter ?? 0;
  const chapter = book.chapters[chapterIndex];
  const before = wordsBefore(book, i, offset);
  const chapterStartWords = wordsBefore(book, chapter?.start ?? 0);
  const intoChapter = before - chapterStartWords;
  const chapterWords = chapter?.words || 1;
  const speed = wpm > 30 ? wpm : DEFAULT_WPM;
  return {
    chapterIndex,
    chapterTitle: chapter?.title ?? '',
    chapterPercent: Math.min(1, Math.max(0, intoChapter / chapterWords)),
    minutesLeftInChapter: Math.max(0, (chapterWords - intoChapter) / speed),
    minutesLeftInBook: Math.max(0, (book.totalWords - before) / speed),
    percent: book.totalWords ? Math.min(1, before / book.totalWords) : 0,
  };
}

/**
 * Learn your reading speed from page turns. Only turns that look like real
 * reading count: too quick is skimming, too slow is a break.
 */
export function updateWpm(current: number, wordsOnPage: number, seconds: number): number {
  if (wordsOnPage < 40 || seconds < 8 || seconds > 600) return current;
  const sample = wordsOnPage / (seconds / 60);
  if (sample < 60 || sample > 900) return current;
  const base = current > 30 ? current : DEFAULT_WPM;
  return Math.round(base * 0.8 + sample * 0.2);
}

export function formatMinutes(min: number): string {
  if (min < 1) return 'under a minute';
  if (min < 60) return `${Math.round(min)} min`;
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return m ? `${h} h ${m} min` : `${h} h`;
}

export function formatAgo(ms: number, now = Date.now()): string {
  const s = Math.max(0, (now - ms) / 1000);
  if (s < 90) return 'just now';
  const m = s / 60;
  if (m < 60) return `${Math.round(m)} minutes ago`;
  const h = m / 60;
  if (h < 24) return `${Math.round(h)} hour${Math.round(h) === 1 ? '' : 's'} ago`;
  const d = Math.round(h / 24);
  if (d === 1) return 'yesterday';
  if (d < 14) return `${d} days ago`;
  const w = Math.round(d / 7);
  return `${w} weeks ago`;
}

/** Start and end of the sentence containing `offset`. */
export function sentenceBounds(text: string, offset: number): [number, number] {
  const o = Math.max(0, Math.min(offset, text.length));
  let start = 0;
  const re = /[.!?]["'”’)]?\s+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) && m.index + m[0].length <= o) start = m.index + m[0].length;
  re.lastIndex = start;
  const endMatch = re.exec(text);
  const end = endMatch ? endMatch.index + endMatch[0].trimEnd().length : text.length;
  return [start, end];
}

/** The sentence you stopped on, with a little context before it, for the Welcome back card. */
export function snippetAt(text: string, offset: number): { before: string; sentence: string; after: string } {
  const [start, end] = sentenceBounds(text, offset);
  const beforeStart = Math.max(0, start - 70);
  const before = text.slice(beforeStart, start);
  const after = text.slice(end, end + 40);
  return {
    before: beforeStart > 0 ? '…' + before.replace(/^\S*\s/, '') : before,
    sentence: text.slice(start, end).trim(),
    after: after.trim() ? after.replace(/\s\S*$/, '') + '…' : '',
  };
}
