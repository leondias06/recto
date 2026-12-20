/**
 * What Recto says to the model. Small on-device models do best with short, firm
 * instructions and numbered sources, so every prompt here is built that way.
 */
import type { Passage } from './retrieval';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/** Rough token count (about 0.75 words per token for English). */
export const tokensOf = (text: string) => Math.ceil(text.split(/\s+/).filter(Boolean).length / 0.75);

/** Keep only as many passages as fit the model's window, best first. */
export function fitPassages(passages: Passage[], budgetTokens = 2300): Passage[] {
  const out: Passage[] = [];
  let used = 0;
  for (const p of passages) {
    const t = tokensOf(p.text) + 12;
    if (used + t > budgetTokens) break;
    out.push(p);
    used += t;
  }
  return out;
}

const pages = (p: Passage) => (p.endPage > p.page ? `pages ${p.page}–${p.endPage}` : `page ${p.page}`);

export function askPrompt(question: string, sources: Passage[], bookTitle: string): ChatMessage[] {
  const numbered = sources.map((p, i) => `[${i + 1}] (${pages(p)})\n${p.text}`).join('\n\n');
  return [
    {
      role: 'system',
      content:
        `You are a careful reading assistant for the book "${bookTitle}". ` +
        'Answer ONLY from the numbered sources. After every sentence that uses a source, cite it like [1] or [2][3]. ' +
        'If the sources do not contain the answer, say exactly: "I couldn\'t find that in this book." ' +
        'Be clear and concise: at most 6 sentences, or a short list.',
    },
    { role: 'user', content: `Sources:\n\n${numbered}\n\nQuestion: ${question}` },
  ];
}

export function explainPrompt(selection: string, context: string, bookTitle: string): ChatMessage[] {
  return [
    {
      role: 'system',
      content:
        `You help someone reading "${bookTitle}" understand a passage. Explain the selected text in plain, simple words, ` +
        'as a friendly expert would. Define any jargon. Use the surrounding text only for context. ' +
        'Do not add facts that are not supported by the text. 3 to 6 sentences.',
    },
    { role: 'user', content: `Surrounding text:\n${context}\n\nSelected text:\n"${selection}"\n\nExplain the selected text.` },
  ];
}

export function summarisePartPrompt(text: string, title: string): ChatMessage[] {
  return [
    {
      role: 'system',
      content: 'Summarise the text into 3 to 5 short bullet points that capture the key ideas, facts and conclusions. Use only the text. Start each bullet with "- ".',
    },
    { role: 'user', content: `From "${title}":\n\n${text}` },
  ];
}

export function combineSummaryPrompt(bullets: string, title: string): ChatMessage[] {
  return [
    {
      role: 'system',
      content:
        'You write chapter summaries. From the notes, write: one short paragraph (2 to 3 sentences) on what the chapter is about, ' +
        'then "Key ideas:" followed by 4 to 7 bullet points starting with "- ". Use only the notes. No preamble.',
    },
    { role: 'user', content: `Notes on "${title}":\n\n${bullets}` },
  ];
}

export function recapPrompt(text: string, bookTitle: string): ChatMessage[] {
  return [
    {
      role: 'system',
      content:
        'Someone is returning to a book after a break. In 3 to 4 sentences, remind them what they read last time: the main points and where it left off. ' +
        'Speak to them directly ("You read about…"). Use only the text.',
    },
    { role: 'user', content: `What they read last time in "${bookTitle}":\n\n${text}` },
  ];
}

export function flashcardPrompt(text: string, count = 6): ChatMessage[] {
  return [
    {
      role: 'system',
      content:
        `Write ${count} flashcards that test the most important ideas in the text. Each card is two lines:\n` +
        'Q: a clear question\nA: a short answer (one sentence)\nLeave a blank line between cards. Use only the text. No numbering, no other text.',
    },
    { role: 'user', content: text },
  ];
}

export interface Flashcard {
  q: string;
  a: string;
}

export function parseFlashcards(out: string): Flashcard[] {
  const cards: Flashcard[] = [];
  let q: string | null = null;
  for (const raw of out.split('\n')) {
    const line = raw.replace(/\*\*/g, '').trim().replace(/^\d+[.)]\s*/, '');
    const mq = line.match(/^(?:Q|Question)\s*[:.]\s*(.+)/i);
    const ma = line.match(/^(?:A|Answer)\s*[:.]\s*(.+)/i);
    if (mq) q = mq[1].replace(/\*\*/g, '').trim();
    else if (ma && q) {
      cards.push({ q, a: ma[1].replace(/\*\*/g, '').trim() });
      q = null;
    }
  }
  return cards;
}

/** Citations like [2] or [1][3] in an answer, checked against the sources that were given. */
export function citationsIn(answer: string, sourceCount: number): { valid: number[]; invalid: number[] } {
  const valid = new Set<number>();
  const invalid = new Set<number>();
  for (const m of answer.matchAll(/\[(\d+(?:\s*[,–-]\s*\d+)*)\]/g)) {
    for (const part of m[1].split(/\s*,\s*/)) {
      const range = part.split(/\s*[–-]\s*/).map(Number);
      const [a, b = a] = range;
      for (let n = a; n <= b && n - a < 20; n++) (n >= 1 && n <= sourceCount ? valid : invalid).add(n);
    }
  }
  return { valid: [...valid].sort((x, y) => x - y), invalid: [...invalid] };
}

/** Remove citations that point at sources that don't exist, so nothing made-up is shown as sourced. */
export function stripInvalidCitations(answer: string, sourceCount: number): string {
  return answer.replace(/\[(\d+)\]/g, (m, n) => (Number(n) >= 1 && Number(n) <= sourceCount ? m : ''));
}

/** Split text into parts of at most `maxWords` words, on paragraph boundaries where possible. */
export function splitWords(text: string, maxWords = 1300): string[] {
  const paras = text.split(/\n+/);
  const out: string[] = [];
  let buf: string[] = [];
  let n = 0;
  for (const p of paras) {
    const w = p.split(/\s+/).filter(Boolean);
    if (n && n + w.length > maxWords) {
      out.push(buf.join('\n'));
      buf = [];
      n = 0;
    }
    if (w.length > maxWords) {
      for (let i = 0; i < w.length; i += maxWords) out.push(w.slice(i, i + maxWords).join(' '));
      continue;
    }
    buf.push(p);
    n += w.length;
  }
  if (buf.length) out.push(buf.join('\n'));
  return out.filter((s) => s.trim());
}
