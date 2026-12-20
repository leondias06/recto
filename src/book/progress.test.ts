import { describe, expect, it } from 'vitest';
import { formatAgo, formatMinutes, percentAt, snippetAt, updateWpm, whereabouts } from './progress';
import type { Book } from './types';

const book: Book = {
  id: 'x',
  title: 'T',
  pageCount: 2,
  blocks: [
    { id: 'b0', kind: 'h1', text: 'One', page: 1, chapter: 0, words: 1 },
    { id: 'b1', kind: 'p', text: 'a b c d e f g h i', page: 1, chapter: 0, words: 9 },
    { id: 'b2', kind: 'h1', text: 'Two', page: 2, chapter: 1, words: 1 },
    { id: 'b3', kind: 'p', text: 'j k l m n o p q r', page: 2, chapter: 1, words: 9 },
  ],
  chapters: [
    { title: 'One', start: 0, words: 10 },
    { title: 'Two', start: 2, words: 10 },
  ],
  contentsGenerated: false,
  totalWords: 20,
  ocrPages: 0,
  createdAt: 0,
  fileSize: 0,
};

describe('progress', () => {
  it('computes percent through the book by words', () => {
    expect(percentAt(book, 0)).toBe(0);
    expect(percentAt(book, 2)).toBe(0.5);
    expect(percentAt(book, 1, 4)).toBeCloseTo(3 / 20);
  });

  it('knows the chapter and time left', () => {
    const w = whereabouts(book, 3, 0, 1);
    expect(w.chapterTitle).toBe('Two');
    expect(w.chapterPercent).toBeCloseTo(0.1);
    expect(w.percent).toBeCloseTo(0.55);
  });

  it('learns reading speed only from believable page turns', () => {
    expect(updateWpm(230, 300, 2)).toBe(230); // skimming
    expect(updateWpm(230, 300, 1200)).toBe(230); // a break
    expect(updateWpm(230, 300, 60)).toBe(244); // 300 wpm sample nudges it up
  });

  it('formats times for people', () => {
    expect(formatMinutes(0.4)).toBe('under a minute');
    expect(formatMinutes(25)).toBe('25 min');
    expect(formatMinutes(125)).toBe('2 h 5 min');
    const now = Date.UTC(2026, 0, 10);
    expect(formatAgo(now - 2 * 86400_000, now)).toBe('2 days ago');
    expect(formatAgo(now - 30_000, now)).toBe('just now');
  });

  it('picks out the sentence you stopped on', () => {
    const t = 'First sentence here. The second one is where you stopped. Third.';
    const s = snippetAt(t, t.indexOf('second'));
    expect(s.sentence).toBe('The second one is where you stopped.');
    expect(s.before).toContain('First');
  });
});
