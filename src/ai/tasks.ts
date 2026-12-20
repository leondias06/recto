/** The AI features, built from retrieval + prompts + the on-device model. */
import type { Annotation, Book } from '../book/types';
import { getAi, setAi } from '../store/db';
import { generate, getModelChoice } from './engine';
import {
  askPrompt,
  citationsIn,
  combineSummaryPrompt,
  explainPrompt,
  fitPassages,
  flashcardPrompt,
  parseFlashcards,
  recapPrompt,
  splitWords,
  stripInvalidCitations,
  summarisePartPrompt,
  type Flashcard,
} from './prompts';
import { buildIndex, passagesOf, search, type Index, type Passage } from './retrieval';

const indexes = new Map<string, Index>();
export function indexFor(book: Book): Index {
  let i = indexes.get(book.id);
  if (!i) {
    i = buildIndex(passagesOf(book));
    indexes.set(book.id, i);
  }
  return i;
}

/** The book's words between two PDF pages (inclusive). */
export function textBetween(book: Book, from: number, to: number): string {
  return book.blocks
    .filter((b) => b.page >= from && b.page <= to)
    .map((b) => b.text)
    .join('\n');
}

const lastWords = (text: string, n: number) => {
  const w = text.split(/\s+/);
  return w.length > n ? w.slice(-n).join(' ') : text;
};
const firstWords = (text: string, n: number) => text.split(/\s+/).slice(0, n).join(' ');

export interface Answer {
  text: string;
  sources: Passage[];
  /** Which sources the answer actually cited (1-based). */
  cited: number[];
  done: boolean;
  notFound?: boolean;
}

export async function ask(book: Book, question: string, onUpdate: (a: Answer) => void, signal?: AbortSignal): Promise<Answer> {
  const hits = search(indexFor(book), question, 10);
  const sources = fitPassages(hits.map((h) => h.passage));
  if (!sources.length) {
    const a = { text: "I couldn't find that in this book.", sources: [], cited: [], done: true, notFound: true };
    onUpdate(a);
    return a;
  }
  const raw = await generate(askPrompt(question, sources, book.title), {
    signal,
    onToken: (t) => onUpdate({ text: stripInvalidCitations(t, sources.length), sources, cited: citationsIn(t, sources.length).valid, done: false }),
  });
  const text = stripInvalidCitations(raw, sources.length).replace(/ {2,}/g, ' ').replace(/\s+([.,;])/g, '$1');
  const a: Answer = { text, sources, cited: citationsIn(raw, sources.length).valid, done: true, notFound: /couldn.t find that/i.test(text) };
  onUpdate(a);
  return a;
}

export async function explain(book: Book, selection: string, page: number, onToken: (t: string) => void, signal?: AbortSignal) {
  const around = textBetween(book, Math.max(1, page - 1), page + 1);
  const at = around.indexOf(selection.slice(0, 40));
  const context = at >= 0 ? around.slice(Math.max(0, at - 1200), at + selection.length + 1200) : firstWords(textBetween(book, page, page), 450);
  return generate(explainPrompt(selection.slice(0, 1500), context, book.title), { onToken, signal, maxTokens: 400 });
}

export interface Range {
  title: string;
  from: number;
  to: number;
}

export async function summarise(book: Book, range: Range, onProgress: (step: string, text?: string) => void, signal?: AbortSignal): Promise<string> {
  const key = `sum:${book.id}:${range.from}-${range.to}:${getModelChoice()}`;
  const cached = await getAi<string>(key);
  if (cached) return cached;
  const text = textBetween(book, range.from, range.to);
  if (!text.trim()) return 'There is no text in this part to summarise (it may be pictures only).';
  const parts = splitWords(text, 1300);
  const notes: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    if (signal?.aborted) return '';
    onProgress(parts.length > 1 ? `Reading part ${i + 1} of ${parts.length}…` : 'Reading…');
    notes.push(await generate(summarisePartPrompt(parts[i], range.title), { signal, maxTokens: 220 }));
  }
  // Very long chapters: fold the notes down until they fit.
  let joined = notes.join('\n');
  while (joined.split(/\s+/).length > 1300) {
    const chunks = splitWords(joined, 1100);
    const folded: string[] = [];
    for (const c of chunks) folded.push(await generate(summarisePartPrompt(c, range.title), { signal, maxTokens: 220 }));
    joined = folded.join('\n');
  }
  onProgress('Writing the summary…');
  const out = await generate(combineSummaryPrompt(joined, range.title), { signal, maxTokens: 450, onToken: (t) => onProgress('Writing the summary…', t) });
  if (out && !signal?.aborted) await setAi(key, out);
  return out;
}

export async function recap(book: Book, from: number, to: number, onToken: (t: string) => void, signal?: AbortSignal) {
  const text = lastWords(textBetween(book, Math.min(from, to), Math.max(from, to)), 1300);
  if (!text.trim()) return '';
  return generate(recapPrompt(text, book.title), { onToken, signal, maxTokens: 220 });
}

export interface Deck {
  cards: (Flashcard & { known?: boolean })[];
  made: number;
}

export async function flashcards(book: Book, range: Range, highlights: Annotation[], signal?: AbortSignal): Promise<Deck> {
  const key = `cards:${book.id}:${range.from}-${range.to}`;
  const cached = await getAi<Deck>(key);
  if (cached?.cards.length) return cached;
  const marked = highlights.filter((h) => h.type === 'highlight' && h.page >= range.from && h.page <= range.to && h.text);
  const text = textBetween(book, range.from, range.to);
  const parts = splitWords(text, 1100).slice(0, 2);
  const cards: Flashcard[] = [];
  if (marked.length >= 3) {
    const src = marked.map((h) => `- ${h.text}${h.note ? ` (note: ${h.note})` : ''}`).join('\n');
    cards.push(...parseFlashcards(await generate(flashcardPrompt(firstWords(src, 1100), 6), { signal, maxTokens: 500 })));
  }
  for (const p of parts) {
    if (cards.length >= 10 || signal?.aborted) break;
    cards.push(...parseFlashcards(await generate(flashcardPrompt(p, 5), { signal, maxTokens: 450 })));
  }
  const deck = { cards, made: Date.now() };
  if (cards.length) await setAi(key, deck);
  return deck;
}

export async function saveDeck(book: Book, range: Range, deck: Deck) {
  await setAi(`cards:${book.id}:${range.from}-${range.to}`, deck);
}
