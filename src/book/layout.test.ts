import { describe, expect, it } from 'vitest';
import { buildSegments, countWords, layoutPages, orderSegments } from './layout';
import type { PageText, TextFragment } from './types';

const W = 600;
const H = 800;

function frag(text: string, x: number, y: number, fontSize = 10, bold = false): TextFragment {
  return { text, x, y, width: text.length * fontSize * 0.5, fontSize, bold };
}

/** Lay text into lines of `chars` characters starting at (x, y), one fragment per line. */
function column(text: string, x: number, y: number, chars = 60, fontSize = 10): TextFragment[] {
  const words = text.split(' ');
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    if ((line + ' ' + w).trim().length > chars) {
      lines.push(line.trim());
      line = w;
    } else line += ' ' + w;
  }
  if (line.trim()) lines.push(line.trim());
  return lines.map((l, i) => frag(l, x, y - i * fontSize * 1.25, fontSize));
}

function page(n: number, fragments: TextFragment[]): PageText {
  return { page: n, width: W, height: H, fragments };
}

const LOREM =
  'Leave a cup of hot tea on the desk and it will cool. Leave a cold glass of water in the sun and it will warm. Nobody has ever seen the tea grow hotter on its own while the room grows colder.';

describe('countWords', () => {
  it('counts words with apostrophes and numbers', () => {
    expect(countWords("It's 10 o'clock, isn't it?")).toBe(5);
    expect(countWords('')).toBe(0);
  });
});

describe('buildSegments', () => {
  it('joins word fragments on one line and splits at a column gutter', () => {
    const segs = buildSegments(
      page(1, [frag('Hello', 50, 700), frag('world', 80, 700), frag('Right', 340, 700), frag('side', 368, 700)]),
    );
    expect(segs.map((s) => s.text)).toEqual(['Hello world', 'Right side']);
  });
});

describe('orderSegments', () => {
  it('reads the left column before the right column', () => {
    const frags = [...column(LOREM, 50, 700, 40), ...column('Second column text. ' + LOREM, 320, 700, 40)];
    const segs = orderSegments(buildSegments(page(1, frags)), W);
    const text = segs.map((s) => s.text).join(' ');
    expect(text.indexOf('Second column')).toBeGreaterThan(text.indexOf('grows colder'));
  });
});

describe('layoutPages', () => {
  it('removes running headers and page numbers, keeps body text', () => {
    const pages = [1, 2, 3, 4].map((n) =>
      page(n, [frag('Thermodynamics Lecture Notes', 50, 770, 8), ...column(`Page ${n} body. ` + LOREM, 50, 700), frag(String(n), 295, 30, 8)]),
    );
    const { blocks } = layoutPages(pages);
    const all = blocks.map((b) => b.text).join('\n');
    expect(all).not.toContain('Lecture Notes');
    expect(all).toContain('Page 3 body.');
    expect(blocks.every((b) => !/^\d+$/.test(b.text))).toBe(true);
  });

  it('repairs words hyphenated across lines', () => {
    const pages = [page(1, [frag('The idea of entro-', 50, 700), frag('py is simple.', 50, 687.5)])];
    expect(layoutPages(pages).blocks[0].text).toBe('The idea of entropy is simple.');
  });

  it('finds headings and builds chapters from them', () => {
    const pages = [
      page(1, [frag('Chapter 1', 50, 740, 18, true), frag('What is temperature?', 50, 715, 22, true), ...column(LOREM, 50, 680)]),
      page(2, [frag('Chapter 2', 50, 740, 18, true), frag('Energy and work', 50, 715, 22, true), ...column(LOREM, 50, 680)]),
    ];
    const { blocks, chapters, contentsGenerated } = layoutPages(pages);
    expect(chapters.map((c) => c.title)).toEqual(['Chapter 1: What is temperature?', 'Chapter 2: Energy and work']);
    expect(blocks[0].kind).toBe('h1');
    expect(contentsGenerated).toBe(true);
    expect(chapters[1].words).toBeGreaterThan(20);
  });

  it('uses the PDF outline when there is one', () => {
    const pages = [1, 2, 3].map((n) => page(n, column(`Section ${n}. ` + LOREM, 50, 700)));
    const { chapters, contentsGenerated } = layoutPages(pages, [
      { title: 'Intro', page: 1 },
      { title: 'Main part', page: 3 },
    ]);
    expect(chapters.map((c) => c.title)).toEqual(['Intro', 'Main part']);
    expect(contentsGenerated).toBe(false);
  });

  it('makes page-range contents when a long PDF has no structure', () => {
    const pages = Array.from({ length: 30 }, (_, i) => page(i + 1, column(`Page ${i + 1}. ` + LOREM, 50, 700)));
    const { chapters, contentsGenerated } = layoutPages(pages);
    expect(contentsGenerated).toBe(true);
    expect(chapters[0].title).toBe('Pages 1–10');
    expect(chapters).toHaveLength(3);
  });

  it('starts a new paragraph after a short line that ends a sentence', () => {
    const pages = [
      page(1, [
        ...column(LOREM, 50, 700, 60),
        frag('Short end.', 50, 650),
        frag('A new paragraph begins here and runs across the line.', 50, 637.5),
      ]),
    ];
    const texts = layoutPages(pages).blocks.map((b) => b.text);
    expect(texts[texts.length - 1]).toBe('A new paragraph begins here and runs across the line.');
  });
});

describe('row grouping', () => {
  it('does not glue a big title to small body text sitting at nearly the same height', () => {
    const segs = buildSegments(page(1, [frag('Big Title', 50, 700, 22, true), frag('small body text', 320, 698, 10)]));
    expect(segs.map((s) => s.text).sort()).toEqual(['Big Title', 'small body text']);
  });
});
