import { describe, expect, it } from 'vitest';
import type { Book } from '../book/types';
import { citationsIn, fitPassages, parseFlashcards, splitWords, stripInvalidCitations } from './prompts';
import { buildIndex, passagesOf, search, stem, terms } from './retrieval';

const book = (paras: { text: string; page: number; chapter?: number }[]): Book => ({
  id: 'x',
  title: 'T',
  pageCount: 10,
  blocks: paras.map((p, i) => ({ id: `b${i}`, kind: 'p', text: p.text, page: p.page, chapter: p.chapter ?? 0, words: p.text.split(/\s+/).length })),
  chapters: [
    { title: 'One', start: 0, words: 1 },
    { title: 'Two', start: 2, words: 1 },
  ],
  contentsGenerated: false,
  totalWords: 100,
  ocrPages: 0,
  createdAt: 0,
  fileSize: 0,
});

describe('retrieval', () => {
  it('stems simple word forms', () => {
    expect(stem('engines')).toBe('engine');
    expect(stem('measured')).toBe('measur');
    expect(terms('The Engines are running')).toEqual(['engine', 'runn']);
  });

  it('keeps passages inside chapters and remembers their pages', () => {
    const b = book([
      { text: 'Heat flows from hot to cold.', page: 1 },
      { text: 'Entropy always increases.', page: 2 },
      { text: 'Carnot engines are ideal.', page: 5, chapter: 1 },
    ]);
    const ps = passagesOf(b);
    expect(ps).toHaveLength(2);
    expect(ps[0]).toMatchObject({ page: 1, endPage: 2, chapter: 0 });
    expect(ps[1]).toMatchObject({ page: 5, chapter: 1 });
  });

  it('finds the passage that answers a question, by rare terms first', () => {
    const b = book([
      { text: 'The torque wrench must be set to 45 newton metres before fitting the hub.', page: 3 },
      { text: 'Always wear gloves. The workshop must be kept clean and tidy at all times.', page: 4 },
      { text: 'Hub bearings should be greased every 10,000 km with lithium grease.', page: 9, chapter: 1 },
    ]);
    const idx = buildIndex(passagesOf(b, 15));
    const hits = search(idx, 'What torque for the hub?');
    expect(hits[0].passage.page).toBe(3);
    expect(search(idx, 'grease bearings')[0].passage.page).toBe(9);
    expect(search(idx, 'the and of')).toEqual([]);
  });

  it('fits passages into the model window', () => {
    const long = Array.from({ length: 5 }, (_, i) => ({ index: i, page: i, endPage: i, chapter: 0, text: 'word '.repeat(600), words: 600 }));
    expect(fitPassages(long, 2300).length).toBe(2);
  });
});

describe('prompt helpers', () => {
  it('checks citations against the real sources', () => {
    expect(citationsIn('Yes [1]. Also [2][7] and [1-3].', 3)).toEqual({ valid: [1, 2, 3], invalid: [7] });
    expect(stripInvalidCitations('A [1] B [9].', 3)).toBe('A [1] B .');
  });

  it('reads flashcards even when the model adds formatting', () => {
    const out = '1. **Q:** What flows from hot to cold?\n**A:** Heat.\n\nQuestion: What always increases?\nAnswer: Entropy.\nQ: dangling';
    expect(parseFlashcards(out)).toEqual([
      { q: 'What flows from hot to cold?', a: 'Heat.' },
      { q: 'What always increases?', a: 'Entropy.' },
    ]);
  });

  it('splits long chapters into parts', () => {
    const text = Array.from({ length: 10 }, () => 'word '.repeat(300).trim()).join('\n');
    const parts = splitWords(text, 1300);
    expect(parts.length).toBe(3);
    expect(parts.every((p) => p.split(/\s+/).length <= 1300)).toBe(true);
  });
});
