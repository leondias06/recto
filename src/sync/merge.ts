import type { Annotation, ReadingPosition } from '../book/types';
import { unionPages } from '../book/visited';

/** The small encrypted file that tells each device what the others have done. */
export interface SyncState {
  version: 1;
  books: Record<string, { addedAt: number; hasFile: boolean }>;
  positions: Record<string, ReadingPosition>;
  /** Books removed on some device, with when, so they are not brought back. */
  deleted: Record<string, number>;
  /** Highlights, notes and favourites, by id. Removed ones stay as markers so removals sync. */
  annotations?: Record<string, Annotation>;
}

export const emptyState = (): SyncState => ({ version: 1, books: {}, positions: {}, deleted: {}, annotations: {} });

/** Combine two devices' states. Newest reading position wins; a delete wins over an older add. */
export function mergeState(a: SyncState, b: SyncState): SyncState {
  const out = emptyState();
  for (const s of [a, b]) {
    for (const [id, t] of Object.entries(s.deleted)) out.deleted[id] = Math.max(out.deleted[id] ?? 0, t);
  }
  for (const s of [a, b]) {
    for (const [id, info] of Object.entries(s.books)) {
      if ((out.deleted[id] ?? 0) >= info.addedAt) continue;
      const prev = out.books[id];
      out.books[id] = prev ? { addedAt: Math.min(prev.addedAt, info.addedAt), hasFile: prev.hasFile || info.hasFile } : { ...info };
    }
  }
  for (const s of [a, b]) {
    for (const [id, pos] of Object.entries(s.positions)) {
      if (!out.books[id]) continue;
      const prev = out.positions[id];
      if (!prev || pos.updatedAt > prev.updatedAt) {
        out.positions[id] = {
          ...pos,
          // Time spent reading adds up across devices, so keep the larger total.
          minutesRead: Math.max(pos.minutesRead, prev?.minutesRead ?? 0),
          lastOpenedAt: Math.max(pos.lastOpenedAt, prev?.lastOpenedAt ?? 0),
          visited: unionPages(prev?.visited, pos.visited) || undefined,
        };
      } else if (pos.visited) {
        // Older position, but its pages still count as read.
        prev.visited = unionPages(prev.visited, pos.visited);
      }
    }
  }
  // Highlights and notes: the most recent edit of each one wins, removals included.
  out.annotations = {};
  for (const s of [a, b]) {
    for (const [id, note] of Object.entries(s.annotations ?? {})) {
      if (!out.books[note.bookId]) continue;
      const prev = out.annotations[id];
      if (!prev || note.updatedAt > prev.updatedAt) out.annotations[id] = note;
    }
  }
  return out;
}
