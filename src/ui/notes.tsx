/**
 * Reading tools for the original-pages view: highlights with notes, favourite pages,
 * search and the notebook.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { OutlineItem } from '../book/pdf';
import type { Annotation, Book, HighlightKind } from '../book/types';
import { Icon } from './icons';

export const KINDS: { id: HighlightKind; label: string; color: string; ink: string }[] = [
  { id: 'key', label: 'Key idea', color: 'rgba(247, 208, 56, 0.48)', ink: '#C99A00' },
  { id: 'quote', label: 'Quote', color: 'rgba(110, 176, 236, 0.42)', ink: '#2E7BC4' },
  { id: 'question', label: 'Question', color: 'rgba(240, 128, 150, 0.40)', ink: '#C9475F' },
  { id: 'remember', label: 'Remember', color: 'rgba(118, 200, 128, 0.44)', ink: '#3C9A4B' },
];
export const kindOf = (k?: HighlightKind) => KINDS.find((x) => x.id === k) ?? KINDS[0];

export const newId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
export const favouriteId = (bookId: string, page: number) => `fav-${bookId.slice(0, 16)}-${page}`;

/** A text selection on one page, as page fractions, with merged line boxes. */
export interface PageSelection {
  page: number;
  text: string;
  rects: [number, number, number, number][];
  /** Where to show the toolbar, in window coordinates. */
  anchor: { x: number; y: number; bottom: number };
}

const WORD = /[\p{L}\p{N}_'’-]/u;

/** Grow a selection to whole words, the way a reader expects. */
function snapToWords(range: Range) {
  const s = range.startContainer;
  if (s.nodeType === Node.TEXT_NODE) {
    const t = (s as Text).data;
    let i = range.startOffset;
    while (i > 0 && WORD.test(t[i - 1]) && WORD.test(t[i] ?? ' ')) i--;
    range.setStart(s, i);
  }
  const e = range.endContainer;
  if (e.nodeType === Node.TEXT_NODE) {
    const t = (e as Text).data;
    let j = range.endOffset;
    while (j < t.length && WORD.test(t[j]) && j > 0 && WORD.test(t[j - 1])) j++;
    range.setEnd(e, j);
  }
}

export function readSelection(): PageSelection | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const range = sel.getRangeAt(0);
  snapToWords(range);
  if (sel.getRangeAt(0) !== range) {
    sel.removeAllRanges();
    sel.addRange(range);
  }
  const startEl = (range.startContainer.nodeType === Node.TEXT_NODE ? range.startContainer.parentElement : (range.startContainer as Element)) as Element | null;
  const pageEl = startEl?.closest<HTMLElement>('.ppage');
  if (!pageEl) return null;
  const text = sel.toString().replace(/\s+/g, ' ').trim();
  if (!text) return null;
  const box = pageEl.getBoundingClientRect();
  const raw = [...range.getClientRects()].filter(
    (r) => r.width > 1 && r.height > 1 && r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top,
  );
  if (!raw.length) return null;
  // Merge the many small boxes of one line into one box per line.
  const lines: DOMRect[] = [];
  for (const r of raw.sort((a, b) => a.top - b.top || a.left - b.left)) {
    const line = lines.find((l) => Math.abs(l.top + l.height / 2 - (r.top + r.height / 2)) < Math.min(l.height, r.height) * 0.5 && r.left <= l.right + r.height);
    if (line) {
      const left = Math.min(line.left, r.left);
      const top = Math.min(line.top, r.top);
      const right = Math.max(line.right, r.right);
      const bottom = Math.max(line.bottom, r.bottom);
      lines[lines.indexOf(line)] = new DOMRect(left, top, right - left, bottom - top);
    } else lines.push(new DOMRect(r.left, r.top, r.width, r.height));
  }
  const clip = (v: number) => Math.min(1, Math.max(0, v));
  const rects = lines.map((l) => {
    const x = clip((l.left - box.left) / box.width);
    const y = clip((l.top - box.top) / box.height);
    return [x, y, clip((l.right - box.left) / box.width) - x, clip((l.bottom - box.top) / box.height) - y] as [number, number, number, number];
  });
  const first = lines[0];
  const last = lines[lines.length - 1];
  return {
    page: Number(pageEl.dataset.page),
    text,
    rects,
    anchor: { x: (Math.min(...lines.map((l) => l.left)) + Math.max(...lines.map((l) => l.right))) / 2, y: first.top, bottom: last.bottom },
  };
}

function placeNear(anchor: { x: number; y: number; bottom: number }, w: number, h: number) {
  const left = Math.min(Math.max(8, anchor.x - w / 2), window.innerWidth - w - 8);
  const above = anchor.y - h - 10;
  const top = above > 8 ? above : Math.min(anchor.bottom + 10, window.innerHeight - h - 8);
  return { left, top };
}

/** The little bar that appears over selected words. */
export function SelectionBar({
  sel,
  onPick,
  onNote,
  onCopy,
  onExplain,
}: {
  sel: PageSelection;
  onPick: (k: HighlightKind) => void;
  onNote: () => void;
  onCopy: () => void;
  onExplain?: () => void;
}) {
  const pos = placeNear(sel.anchor, onExplain ? 400 : 300, 48);
  return (
    <div className="selbar" style={pos} role="toolbar" aria-label="Highlight" onMouseDown={(e) => e.preventDefault()}>
      {KINDS.map((k) => (
        <button key={k.id} className="dot" title={k.label} aria-label={`Highlight as ${k.label}`} onClick={() => onPick(k.id)}>
          <span style={{ background: k.ink }} />
        </button>
      ))}
      <span className="sep" />
      <button className="tool" onClick={onNote} aria-label="Highlight and add a note">
        <Icon.note /> Note
      </button>
      {onExplain && (
        <button className="tool" onClick={onExplain} aria-label="Explain with AI">
          <Icon.sparkle /> Explain
        </button>
      )}
      <button className="tool" onClick={onCopy} aria-label="Copy">
        <Icon.copy />
      </button>
    </div>
  );
}

/** Edit one highlight: change its kind, write a note, copy or remove it. */
export function HighlightEditor({
  note,
  anchor,
  autoFocus,
  onChange,
  onDelete,
  onClose,
}: {
  note: Annotation;
  anchor: { x: number; y: number; bottom: number };
  autoFocus?: boolean;
  onChange: (n: Annotation) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(note.note ?? '');
  const ref = useRef<HTMLDivElement>(null);
  const pos = placeNear(anchor, 340, 230);
  const save = () => {
    if ((note.note ?? '') !== text.trim()) onChange({ ...note, note: text.trim() || undefined, updatedAt: Date.now() });
  };
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        save();
        onClose();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        save();
        onClose();
      }
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey, true);
    };
  });
  return (
    <div ref={ref} className="hl-editor" style={pos} role="dialog" aria-label="Highlight">
      <div className="row kinds">
        {KINDS.map((k) => (
          <button
            key={k.id}
            className="kind"
            aria-pressed={note.kind === k.id}
            onClick={() => onChange({ ...note, kind: k.id, note: text.trim() || undefined, updatedAt: Date.now() })}
          >
            <span style={{ background: k.ink }} /> {k.label}
          </button>
        ))}
      </div>
      <textarea
        value={text}
        autoFocus={autoFocus}
        placeholder="Add a note…"
        onChange={(e) => setText(e.target.value)}
        onBlur={save}
        rows={3}
        aria-label="Note"
      />
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <small>Page {note.page}</small>
        <div className="row" style={{ gap: 4 }}>
          <button className="btn small" onClick={() => void navigator.clipboard?.writeText(note.text ?? '')}>
            <Icon.copy /> Copy
          </button>
          <button className="btn small danger" onClick={onDelete}>
            <Icon.trash /> Remove
          </button>
        </div>
      </div>
    </div>
  );
}

/** Which contents entry a page belongs to. */
function sectionFor(contents: OutlineItem[], page: number) {
  let title = '';
  for (const c of contents) if (c.depth === 0 && c.page <= page) title = c.title;
  return title;
}

export function toMarkdown(book: Book, notes: Annotation[], contents: OutlineItem[]): string {
  const date = new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  const out = [`# ${book.title}`, '', `Notes exported from Recto on ${date}.`, ''];
  const hl = notes.filter((n) => n.type === 'highlight').sort((a, b) => a.page - b.page || (a.rects?.[0]?.[1] ?? 0) - (b.rects?.[0]?.[1] ?? 0));
  let section: string | null = null;
  for (const n of hl) {
    const s = sectionFor(contents, n.page);
    if (s !== section) {
      section = s;
      if (s) out.push(`## ${s}`, '');
    }
    out.push(`> ${n.text ?? ''}`, '', `— page ${n.page} · ${kindOf(n.kind).label}`, '');
    if (n.note) out.push(`**Note:** ${n.note}`, '');
  }
  const favs = notes.filter((n) => n.type === 'favourite').sort((a, b) => a.page - b.page);
  if (favs.length) {
    out.push('## Favourite pages', '');
    for (const f of favs) {
      const s = sectionFor(contents, f.page);
      out.push(`- Page ${f.page}${s ? ` (${s})` : ''}`);
    }
    out.push('');
  }
  return out.join('\n');
}

export function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type Filter = 'all' | HighlightKind | 'favourite';

export function NotebookPanel({
  book,
  notes,
  contents,
  close,
  jump,
  edit,
}: {
  book: Book;
  notes: Annotation[];
  contents: OutlineItem[];
  close: () => void;
  jump: (page: number) => void;
  edit: (n: Annotation) => void;
}) {
  const [filter, setFilter] = useState<Filter>('all');
  const shown = useMemo(
    () =>
      notes
        .filter((n) => (filter === 'all' ? true : filter === 'favourite' ? n.type === 'favourite' : n.type === 'highlight' && n.kind === filter))
        .sort((a, b) => a.page - b.page || (a.rects?.[0]?.[1] ?? 0) - (b.rects?.[0]?.[1] ?? 0)),
    [notes, filter],
  );
  const count = (f: Filter) => notes.filter((n) => (f === 'all' ? true : f === 'favourite' ? n.type === 'favourite' : n.kind === f && n.type === 'highlight')).length;
  let lastSection: string | null = null;
  return (
    <aside className="panel notebook" aria-label="Notebook">
      <div className="panel-head">
        <h2>Notebook</h2>
        <button className="icon-btn" aria-label="Close notebook" onClick={close}>
          <Icon.close />
        </button>
      </div>
      <div className="chips" role="group" aria-label="Show">
        {(
          [
            ['all', 'All'],
            ...KINDS.map((k) => [k.id, k.label]),
            ['favourite', 'Favourite pages'],
          ] as [Filter, string][]
        ).map(([f, l]) => (
          <button key={f} className="chip" aria-pressed={filter === f} onClick={() => setFilter(f)}>
            {f !== 'all' && f !== 'favourite' && <span className="swatch-dot" style={{ background: kindOf(f).ink }} />}
            {f === 'favourite' && <span className="swatch-dot ribbon-dot" />}
            {l} <span className="count">{count(f)}</span>
          </button>
        ))}
      </div>
      {shown.length ? (
        <ol className="nb-list">
          {shown.map((n) => {
            const s = sectionFor(contents, n.page);
            const head = s !== lastSection ? s : null;
            lastSection = s;
            return (
              <li key={n.id}>
                {head && <h3 className="nb-section">{head}</h3>}
                {n.type === 'favourite' ? (
                  <button className="nb-item fav" onClick={() => jump(n.page)}>
                    <span className="nb-bar ribbon-dot" />
                    <span className="nb-body">
                      <span className="nb-meta">Favourite page</span>
                      <span className="nb-text">Page {n.page}</span>
                    </span>
                  </button>
                ) : (
                  <div className="nb-item">
                    <span className="nb-bar" style={{ background: kindOf(n.kind).ink }} />
                    <button className="nb-body" onClick={() => jump(n.page)}>
                      <span className="nb-meta">
                        {kindOf(n.kind).label} · page {n.page}
                      </span>
                      <span className="nb-text">{n.text}</span>
                      {n.note && <span className="nb-note">{n.note}</span>}
                    </button>
                    <button className="icon-btn nb-edit" aria-label="Edit note" onClick={() => edit(n)}>
                      <Icon.note />
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      ) : (
        <div className="nb-empty">
          {notes.length ? (
            <p>Nothing here yet.</p>
          ) : (
            <>
              <p>
                <b>Select any words on a page</b> to highlight them as a Key idea, Quote, Question or Remember, and add a note.
              </p>
              <p>Tap the ribbon at the top corner of a page to keep it as a favourite.</p>
            </>
          )}
        </div>
      )}
      <button
        className="btn"
        disabled={!notes.length}
        onClick={() => download(`${book.title.replace(/[\\/:*?"<>|]+/g, '').slice(0, 80)} - notes.md`, toMarkdown(book, notes, contents))}
      >
        <Icon.download /> Export as Markdown
      </button>
    </aside>
  );
}

export interface SearchHit {
  page: number;
  before: string;
  match: string;
  after: string;
}

export function searchBook(book: Book, query: string, limit = 300): SearchHit[] {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  const hits: SearchHit[] = [];
  for (const b of book.blocks) {
    const lower = b.text.toLowerCase();
    let i = lower.indexOf(q);
    while (i >= 0) {
      const start = Math.max(0, i - 50);
      const end = Math.min(b.text.length, i + q.length + 70);
      hits.push({
        page: b.page,
        before: (start > 0 ? '…' : '') + b.text.slice(start, i),
        match: b.text.slice(i, i + q.length),
        after: b.text.slice(i + q.length, end) + (end < b.text.length ? '…' : ''),
      });
      if (hits.length >= limit) return hits;
      i = lower.indexOf(q, i + q.length);
    }
  }
  return hits;
}

export function SearchPanel({ book, query, setQuery, close, jump }: { book: Book; query: string; setQuery: (q: string) => void; close: () => void; jump: (page: number) => void }) {
  const hits = useMemo(() => searchBook(book, query), [book, query]);
  return (
    <aside className="panel search" aria-label="Search">
      <div className="panel-head">
        <h2>Search</h2>
        <button className="icon-btn" aria-label="Close search" onClick={close}>
          <Icon.close />
        </button>
      </div>
      <label className="search-box">
        <Icon.search />
        <input autoFocus type="search" placeholder="Search this book" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search this book" />
      </label>
      {query.trim().length >= 2 && (
        <small style={{ color: 'var(--muted)' }}>
          {hits.length >= 300 ? 'First 300 matches' : `${hits.length} ${hits.length === 1 ? 'match' : 'matches'}`}
        </small>
      )}
      <ol className="hits">
        {hits.map((h, i) => (
          <li key={i}>
            <button onClick={() => jump(h.page)}>
              <span className="n">p.{h.page}</span>
              <span className="t">
                {h.before}
                <mark>{h.match}</mark>
                {h.after}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </aside>
  );
}
