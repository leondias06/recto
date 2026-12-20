import { describe, expect, it } from 'vitest';
import type { Annotation, Book, ReadingPosition } from '../book/types';
import { syncNow, type LocalStore } from './engine';
import { emptyState, mergeState } from './merge';
import { MemoryProvider } from './provider';
import { Vault, WrongPassphraseError } from './vault';

const pos = (bookId: string, updatedAt: number, minutesRead = 1): ReadingPosition => ({
  bookId,
  blockId: `b${updatedAt}`,
  offset: 0,
  percent: 0.1,
  updatedAt,
  lastOpenedAt: updatedAt,
  wpm: 230,
  minutesRead,
});

describe('Vault', () => {
  it('round-trips data and never stores plain text', async () => {
    const { vault, header } = await Vault.create('correct horse battery', 1000);
    const sealed = await vault.encryptJson({ note: 'private work document' });
    expect(new TextDecoder().decode(sealed)).not.toContain('private');
    const reopened = await Vault.open('correct horse battery', header);
    expect(await reopened.decryptJson(sealed)).toEqual({ note: 'private work document' });
  });

  it('rejects a wrong passphrase', async () => {
    const { header } = await Vault.create('correct horse battery', 1000);
    await expect(Vault.open('wrong passphrase!', header)).rejects.toBeInstanceOf(WrongPassphraseError);
  });

  it('uses a fresh IV every time', async () => {
    const { vault } = await Vault.create('correct horse battery', 1000);
    const a = await vault.encryptJson('same');
    const b = await vault.encryptJson('same');
    expect(a).not.toEqual(b);
  });

  it('refuses short passphrases', async () => {
    await expect(Vault.create('short')).rejects.toThrow();
  });
});

describe('mergeState', () => {
  it('keeps the newest reading position from either device', () => {
    const laptop = { ...emptyState(), books: { a: { addedAt: 1, hasFile: true } }, positions: { a: pos('a', 50, 30) } };
    const phone = { ...emptyState(), books: { a: { addedAt: 1, hasFile: false } }, positions: { a: pos('a', 80, 10) } };
    const merged = mergeState(laptop, phone);
    expect(merged.positions.a.updatedAt).toBe(80);
    expect(merged.positions.a.minutesRead).toBe(30);
    expect(merged.books.a.hasFile).toBe(true);
  });

  it('lets a later delete win over an earlier add', () => {
    const a = { ...emptyState(), books: { x: { addedAt: 10, hasFile: true } }, positions: { x: pos('x', 12) } };
    const b = { ...emptyState(), deleted: { x: 20 } };
    const merged = mergeState(a, b);
    expect(merged.books.x).toBeUndefined();
    expect(merged.positions.x).toBeUndefined();
  });

  it('brings back a book re-added after it was deleted', () => {
    const a = { ...emptyState(), books: { x: { addedAt: 30, hasFile: true } } };
    const b = { ...emptyState(), deleted: { x: 20 } };
    expect(mergeState(a, b).books.x).toBeDefined();
  });
});

function memoryStore(): LocalStore & {
  books: Map<string, Book>;
  files: Map<string, ArrayBuffer>;
  positions: Map<string, ReadingPosition>;
  notes: Map<string, Annotation>;
} {
  const notes = new Map<string, Annotation>();
  const books = new Map<string, Book>();
  const files = new Map<string, ArrayBuffer>();
  const positions = new Map<string, ReadingPosition>();
  return {
    books,
    files,
    positions,
    notes,
    listBooks: async () => [...books.values()],
    saveBook: async (b, bytes) => {
      books.set(b.id, b);
      if (bytes) files.set(b.id, bytes);
    },
    getFile: async (id) => files.get(id),
    hasFile: async (id) => files.has(id),
    deleteBook: async (id) => {
      books.delete(id);
      files.delete(id);
      positions.delete(id);
    },
    listPositions: async () => [...positions.values()],
    savePosition: async (p) => void positions.set(p.bookId, p),
    getDeleted: async () => ({}),
    listAnnotations: async () => [...notes.values()],
    saveAnnotation: async (a) => void notes.set(a.id, a),
  };
}

const sampleBook = (id: string): Book => ({
  id,
  title: 'Confidential board report',
  pageCount: 1,
  blocks: [{ id: 'b0', kind: 'p', text: 'Secret numbers', page: 1, chapter: 0, words: 2 }],
  chapters: [{ title: 'Opening pages', start: 0, words: 2 }],
  contentsGenerated: true,
  totalWords: 2,
  ocrPages: 0,
  createdAt: 5,
  fileSize: 3,
});

describe('syncNow', () => {
  it('moves a book and its place from laptop to phone, encrypted on the server', async () => {
    const server = new MemoryProvider();
    const { vault, header } = await Vault.create('correct horse battery', 1000);
    const laptop = memoryStore();
    const phone = memoryStore();
    await laptop.saveBook(sampleBook('zzz-board'), new Uint8Array([1, 2, 3]).buffer);
    await laptop.savePosition(pos('zzz-board', 100));

    const up = await syncNow(laptop, server, vault, header);
    expect(up.uploaded).toBe(1);
    for (const bytes of server.files.values()) {
      const text = new TextDecoder().decode(bytes);
      expect(text).not.toContain('Secret');
      expect(text).not.toContain('Confidential');
    }
    // Object names are salted hashes (hex), so the book id (not hex) can never appear in them.
    expect([...server.files.keys()].some((k) => k.includes('zzz-board'))).toBe(false);

    const down = await syncNow(phone, server, vault, header);
    expect(down.downloaded).toBe(1);
    expect(phone.books.get('zzz-board')?.title).toBe('Confidential board report');
    expect(new Uint8Array(phone.files.get('zzz-board')!)).toEqual(new Uint8Array([1, 2, 3]));
    expect(phone.positions.get('zzz-board')?.updatedAt).toBe(100);

    // Read further on the phone; the laptop picks it up.
    await phone.savePosition(pos('zzz-board', 200));
    await syncNow(phone, server, vault, header);
    await syncNow(laptop, server, vault, header);
    expect(laptop.positions.get('zzz-board')?.updatedAt).toBe(200);
  });

  it('syncs highlights and notes, encrypted, and syncs their removal', async () => {
    const server = new MemoryProvider();
    const { vault, header } = await Vault.create('correct horse battery', 1000);
    const laptop = memoryStore();
    const phone = memoryStore();
    await laptop.saveBook(sampleBook('abc'), new Uint8Array([1]).buffer);
    await laptop.saveAnnotation(note('h1', 10, { text: 'Quarterly loss', note: 'Ask finance' }));
    await syncNow(laptop, server, vault, header);
    for (const bytes of server.files.values()) expect(new TextDecoder().decode(bytes)).not.toContain('Quarterly');

    await syncNow(phone, server, vault, header);
    expect(phone.notes.get('h1')?.note).toBe('Ask finance');

    // Remove it on the phone; the laptop loses it too.
    await phone.saveAnnotation({ ...phone.notes.get('h1')!, deleted: true, updatedAt: 20 });
    await syncNow(phone, server, vault, header);
    await syncNow(laptop, server, vault, header);
    expect(laptop.notes.get('h1')?.deleted).toBe(true);
  });
});

describe('merging pages read', () => {
  it('adds up the pages read on every device', () => {
    const books = { abc: { addedAt: 1, hasFile: true } };
    const a = { ...emptyState(), books, positions: { abc: { ...pos('abc', 10), visited: '1-5' } } };
    const b = { ...emptyState(), books, positions: { abc: { ...pos('abc', 20), visited: '8-9' } } };
    expect(mergeState(a, b).positions.abc.visited).toBe('1-5,8-9');
    expect(mergeState(b, a).positions.abc.visited).toBe('1-5,8-9');
  });
});

describe('merging highlights', () => {
  it('keeps the newest edit of each highlight', () => {
    const books = { abc: { addedAt: 1, hasFile: true } };
    const a = { ...emptyState(), books, annotations: { h1: note('h1', 10, { note: 'old' }) } };
    const b = { ...emptyState(), books, annotations: { h1: note('h1', 30, { note: 'new' }), h2: note('h2', 5) } };
    const m = mergeState(a, b);
    expect(m.annotations!.h1.note).toBe('new');
    expect(m.annotations!.h2).toBeDefined();
  });

  it('drops highlights of deleted books and reads old states without highlights', () => {
    const a = { ...emptyState(), deleted: { abc: 50 }, annotations: { h1: note('h1', 10) } };
    const old = { version: 1 as const, books: {}, positions: {}, deleted: {} };
    expect(mergeState(a, old).annotations).toEqual({});
  });
});

function note(id: string, updatedAt: number, extra: Partial<Annotation> = {}): Annotation {
  return { id, bookId: 'abc', type: 'highlight', page: 1, kind: 'key', text: 'x', rects: [[0, 0, 0.1, 0.1]], createdAt: 1, updatedAt, ...extra };
}
