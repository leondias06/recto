/**
 * Two-way sync of your library, encrypted on this device before upload.
 *
 * Remote layout (all inside your private folder):
 *   vault.json        salt + passphrase check (no secrets)
 *   state.bin         encrypted: which books exist, reading positions, deletions,
 *                     highlights, notes and favourite pages
 *   b-<name>.bin      encrypted converted book (text, chapters)
 *   f-<name>.bin      encrypted original PDF, when under the provider's size limit
 * <name> is a salted hash of the book id, so file names don't reveal which PDF it is.
 */
import type { Annotation, Book, ReadingPosition } from '../book/types';
import { sha256Hex } from '../book/hash';
import { emptyState, mergeState, type SyncState } from './merge';
import type { SyncProvider } from './provider';
import type { Vault, VaultHeader } from './vault';

export interface LocalStore {
  listBooks(): Promise<Book[]>;
  saveBook(book: Book, bytes?: ArrayBuffer): Promise<void>;
  getFile(id: string): Promise<ArrayBuffer | undefined>;
  hasFile(id: string): Promise<boolean>;
  deleteBook(id: string): Promise<void>;
  listPositions(): Promise<ReadingPosition[]>;
  savePosition(p: ReadingPosition): Promise<void>;
  getDeleted(): Promise<Record<string, number>>;
  listAnnotations(): Promise<Annotation[]>;
  saveAnnotation(a: Annotation): Promise<void>;
}

export interface SyncReport {
  uploaded: number;
  downloaded: number;
  skippedLargeFiles: string[];
  at: number;
}

async function objectName(header: VaultHeader, id: string): Promise<string> {
  const hex = await sha256Hex(new TextEncoder().encode(`${header.salt}:${id}`).buffer as ArrayBuffer);
  return hex.slice(0, 40);
}

export async function syncNow(local: LocalStore, remote: SyncProvider, vault: Vault, header: VaultHeader): Promise<SyncReport> {
  const report: SyncReport = { uploaded: 0, downloaded: 0, skippedLargeFiles: [], at: Date.now() };

  const remoteSealed = await remote.get('state.bin');
  const remoteState: SyncState = remoteSealed ? await vault.decryptJson<SyncState>(remoteSealed) : emptyState();

  const books = await local.listBooks();
  const localState: SyncState = emptyState();
  localState.deleted = await local.getDeleted();
  for (const b of books) localState.books[b.id] = { addedAt: b.createdAt, hasFile: await local.hasFile(b.id) };
  for (const p of await local.listPositions()) localState.positions[p.bookId] = p;
  for (const a of await local.listAnnotations()) localState.annotations![a.id] = a;

  const merged = mergeState(localState, remoteState);
  const localIds = new Set(books.map((b) => b.id));

  // Books deleted elsewhere.
  for (const id of localIds) if (!merged.books[id]) await local.deleteBook(id);

  // Books this device doesn't have yet.
  for (const id of Object.keys(merged.books)) {
    if (localIds.has(id)) continue;
    const name = await objectName(header, id);
    const sealedBook = await remote.get(`b-${name}.bin`);
    if (!sealedBook) continue;
    const book = await vault.decryptJson<Book>(sealedBook);
    let bytes: ArrayBuffer | undefined;
    if (merged.books[id].hasFile) {
      const sealedFile = await remote.get(`f-${name}.bin`);
      if (sealedFile) bytes = (await vault.decrypt(sealedFile)).buffer as ArrayBuffer;
    }
    await local.saveBook(book, bytes);
    report.downloaded++;
  }

  // Books the server doesn't have yet.
  for (const b of books) {
    if (!merged.books[b.id] || remoteState.books[b.id]) continue;
    const name = await objectName(header, b.id);
    await remote.put(`b-${name}.bin`, await vault.encryptJson(b));
    const file = await local.getFile(b.id);
    let hasFile = false;
    if (file) {
      const sealed = await vault.encrypt(file);
      if (sealed.byteLength <= remote.maxFileSize) {
        await remote.put(`f-${name}.bin`, sealed);
        hasFile = true;
      } else report.skippedLargeFiles.push(b.title);
    }
    merged.books[b.id] = { ...merged.books[b.id], hasFile: hasFile || merged.books[b.id].hasFile };
    report.uploaded++;
  }

  // Removed books: clean their files off the server.
  for (const id of Object.keys(merged.deleted)) {
    if (remoteState.books[id] && !merged.books[id]) {
      const name = await objectName(header, id);
      await remote.remove(`b-${name}.bin`).catch(() => undefined);
      await remote.remove(`f-${name}.bin`).catch(() => undefined);
    }
  }

  // Newest positions everywhere.
  for (const p of Object.values(merged.positions)) {
    const mine = localState.positions[p.bookId];
    if (!mine || mine.updatedAt < p.updatedAt) await local.savePosition(p);
  }

  // Newest highlights, notes and favourites everywhere.
  for (const a of Object.values(merged.annotations ?? {})) {
    const mine = localState.annotations![a.id];
    if (!mine || mine.updatedAt < a.updatedAt) await local.saveAnnotation(a);
  }

  await remote.put('state.bin', await vault.encryptJson(merged));
  return report;
}
