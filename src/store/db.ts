/** Local, offline-first storage in IndexedDB. Sync is layered on top of this. */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Annotation, Book, ReadingPosition } from '../book/types';

interface RectoDB extends DBSchema {
  books: { key: string; value: Book };
  files: { key: string; value: { id: string; bytes: ArrayBuffer } };
  positions: { key: string; value: ReadingPosition };
  meta: { key: string; value: unknown };
  annotations: { key: string; value: Annotation; indexes: { bookId: string } };
  /** Saved AI results (summaries, flashcards), so nothing is worked out twice. */
  ai: { key: string; value: { key: string; value: unknown; at: number } };
}

let dbPromise: Promise<IDBPDatabase<RectoDB>> | null = null;

export function db(): Promise<IDBPDatabase<RectoDB>> {
  dbPromise ??= openDB<RectoDB>('recto', 3, {
    upgrade(d, oldVersion) {
      if (oldVersion < 1) {
        d.createObjectStore('books', { keyPath: 'id' });
        d.createObjectStore('files', { keyPath: 'id' });
        d.createObjectStore('positions', { keyPath: 'bookId' });
        d.createObjectStore('meta');
      }
      if (oldVersion < 2) {
        const s = d.createObjectStore('annotations', { keyPath: 'id' });
        s.createIndex('bookId', 'bookId');
      }
      if (oldVersion < 3) d.createObjectStore('ai', { keyPath: 'key' });
    },
  });
  return dbPromise;
}

/** For tests: forget the open connection. */
export function resetDbForTests() {
  dbPromise = null;
}

export async function saveBook(book: Book, bytes?: ArrayBuffer) {
  const d = await db();
  const tx = d.transaction(['books', 'files'], 'readwrite');
  await tx.objectStore('books').put(book);
  if (bytes) await tx.objectStore('files').put({ id: book.id, bytes });
  await tx.done;
}

export async function getBook(id: string): Promise<Book | undefined> {
  return (await db()).get('books', id);
}

export async function hasFile(id: string): Promise<boolean> {
  return (await (await db()).getKey('files', id)) !== undefined;
}

export async function getFile(id: string): Promise<ArrayBuffer | undefined> {
  return (await (await db()).get('files', id))?.bytes;
}

export async function listBooks(): Promise<Book[]> {
  return (await db()).getAll('books');
}

export async function deleteBook(id: string) {
  const d = await db();
  const tx = d.transaction(['books', 'files', 'positions', 'annotations'], 'readwrite');
  const notes = await tx.objectStore('annotations').index('bookId').getAllKeys(id);
  await Promise.all([
    tx.objectStore('books').delete(id),
    tx.objectStore('files').delete(id),
    tx.objectStore('positions').delete(id),
    ...notes.map((k) => tx.objectStore('annotations').delete(k)),
  ]);
  await tx.done;
}

export async function getAi<T>(key: string): Promise<T | undefined> {
  return (await (await db()).get('ai', key))?.value as T | undefined;
}

export async function setAi(key: string, value: unknown) {
  await (await db()).put('ai', { key, value, at: Date.now() });
}

/** Highlights and favourites for one book (removed ones left out unless asked). */
export async function listAnnotations(bookId: string, includeDeleted = false): Promise<Annotation[]> {
  const all = await (await db()).getAllFromIndex('annotations', 'bookId', bookId);
  return includeDeleted ? all : all.filter((a) => !a.deleted);
}

export async function listAllAnnotations(): Promise<Annotation[]> {
  return (await db()).getAll('annotations');
}

export async function saveAnnotation(a: Annotation) {
  await (await db()).put('annotations', a);
}

export async function getPosition(bookId: string): Promise<ReadingPosition | undefined> {
  return (await db()).get('positions', bookId);
}

export async function listPositions(): Promise<ReadingPosition[]> {
  return (await db()).getAll('positions');
}

export async function savePosition(pos: ReadingPosition) {
  await (await db()).put('positions', pos);
}

export async function getMeta<T>(key: string): Promise<T | undefined> {
  return (await (await db()).get('meta', key)) as T | undefined;
}

export async function setMeta(key: string, value: unknown) {
  await (await db()).put('meta', value, key);
}
