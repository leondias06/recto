/**
 * The original-pages view: the PDF's real pages, exactly as they were made,
 * presented as a book.
 *
 * - Pages are drawn by PDF.js at the screen's full pixel density, so text is sharp.
 * - The cover sits on its own, then pages face each other in spreads (2–3, 4–5, ...)
 *   the way a printed book opens, with odd pages on the right.
 * - An invisible text layer sits on top, so words can be selected and copied.
 * - Links inside the PDF (like a clickable contents page) work.
 * - The next and previous spreads are drawn ahead of time, so turning is instant.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { destPage, openPdf, pdfjs, readFullOutline, renderCover, type OutlineItem } from '../book/pdf';
import { formatMinutes, updateWpm, whereabouts, wordsBefore, DEFAULT_WPM } from '../book/progress';
import type { Annotation, Book, HighlightKind, ReadingPosition } from '../book/types';
import { addMinutes, type Prefs } from '../prefs';
import { getBook, getFile, getPosition, listAnnotations, saveAnnotation, saveBook, savePosition } from '../store/db';
import { syncIfReady } from '../sync/service';
import { Icon } from './icons';
import { AiPanel, startExplain, type AiItem } from './AiPanel';
import { RecapButton } from './Recap';
import { ReadAloud, ReadingMap } from './listen';
import { decodePages, encodePages } from '../book/visited';
import { favouriteId, HighlightEditor, kindOf, newId, NotebookPanel, readSelection, SearchPanel, SelectionBar, type PageSelection } from './notes';
import { TypePanel, WelcomeBack } from './Reader';

type Doc = pdfjs.PDFDocumentProxy;

// ---------- Drawing pages, with a small cache so turning back and forth is instant ----------

const cache = new Map<string, Promise<HTMLCanvasElement>>();
const order: string[] = [];
const CACHE_LIMIT = 16;

function remember(key: string, value: Promise<HTMLCanvasElement>) {
  cache.set(key, value);
  order.push(key);
  while (order.length > CACHE_LIMIT) {
    const old = order.shift()!;
    const p = cache.get(old);
    cache.delete(old);
    // Free the memory of canvases that are no longer on screen.
    void p?.then((c) => {
      if (!c.isConnected) c.width = c.height = 0;
    });
  }
}

function drawPage(bookId: string, doc: Doc, n: number, scale: number): Promise<HTMLCanvasElement> {
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const key = `${bookId}|${n}|${scale.toFixed(4)}|${dpr}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const job = (async () => {
    const page = await doc.getPage(n);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width * dpr);
    canvas.height = Math.floor(viewport.height * dpr);
    canvas.style.width = `${viewport.width}px`;
    canvas.style.height = `${viewport.height}px`;
    await page.render({ canvas, viewport, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined }).promise;
    return canvas;
  })();
  job.catch(() => cache.delete(key));
  remember(key, job);
  return job;
}

/** Scale that fits page n inside a slot, keeping its shape. */
async function fitScale(doc: Doc, n: number, slotW: number, slotH: number) {
  const page = await doc.getPage(n);
  const base = page.getViewport({ scale: 1 });
  return Math.min(slotW / base.width, slotH / base.height);
}

// Search matches are painted with the CSS Highlight API, gathered from every page on screen.
const searchRanges = new Map<string, Range[]>();
function paintSearch() {
  const hl = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
  const H = (window as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
  if (!hl || !H) return;
  const all = [...searchRanges.values()].flat();
  if (all.length) hl.set('recto-search', new H(...all));
  else hl.delete('recto-search');
}
function markSearch(key: string, layer: HTMLElement | null, query: string) {
  searchRanges.delete(key);
  const q = query.trim().toLowerCase();
  if (layer && q.length >= 2) {
    const ranges: Range[] = [];
    for (const span of layer.querySelectorAll('span')) {
      const node = span.firstChild;
      if (!node || node.nodeType !== Node.TEXT_NODE) continue;
      const text = (node as Text).data.toLowerCase();
      let i = text.indexOf(q);
      while (i >= 0) {
        const r = document.createRange();
        r.setStart(node, i);
        r.setEnd(node, i + q.length);
        ranges.push(r);
        i = text.indexOf(q, i + q.length);
      }
    }
    if (ranges.length) searchRanges.set(key, ranges);
  }
  paintSearch();
}

interface Link {
  left: number;
  top: number;
  width: number;
  height: number;
  page?: number;
  url?: string;
}

function PdfPage({
  bookId,
  doc,
  n,
  slotW,
  slotH,
  side,
  goPage,
  highlights,
  favourite,
  toggleFavourite,
  search,
}: {
  bookId: string;
  doc: Doc;
  n: number;
  slotW: number;
  slotH: number;
  side: 'left' | 'right' | 'single';
  goPage: (p: number) => void;
  highlights: Annotation[];
  favourite: boolean;
  toggleFavourite: () => void;
  search: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [links, setLinks] = useState<Link[]>([]);
  const [textReady, setTextReady] = useState(0);

  useEffect(() => {
    let alive = true;
    let textLayer: pdfjs.TextLayer | null = null;
    void (async () => {
      const page = await doc.getPage(n);
      const scale = await fitScale(doc, n, slotW, slotH);
      const viewport = page.getViewport({ scale });
      if (!alive) return;
      setSize({ w: viewport.width, h: viewport.height });
      const canvas = await drawPage(bookId, doc, n, scale);
      if (!alive || !host.current) return;
      // Swap in the new page only once it is fully drawn, so there is never a blank flash.
      host.current.querySelector('canvas')?.remove();
      host.current.prepend(canvas);

      // Invisible, selectable text on top of the picture of the page.
      const tl = textRef.current;
      if (tl) {
        tl.replaceChildren();
        tl.style.setProperty('--total-scale-factor', String(scale));
        tl.style.setProperty('--scale-round-x', '1px');
        tl.style.setProperty('--scale-round-y', '1px');
        textLayer = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: tl, viewport });
        await textLayer.render().catch(() => undefined);
        if (alive) setTextReady((x) => x + 1);
      }

      // Links inside the PDF.
      const annots = await page.getAnnotations({ intent: 'display' }).catch(() => []);
      const found: Link[] = [];
      for (const a of annots as { subtype?: string; rect?: number[]; dest?: unknown; url?: string; unsafeUrl?: string }[]) {
        if (a.subtype !== 'Link' || !a.rect) continue;
        const [x1, y1] = viewport.convertToViewportPoint(a.rect[0], a.rect[1]) as number[];
        const [x2, y2] = viewport.convertToViewportPoint(a.rect[2], a.rect[3]) as number[];
        const box = { left: Math.min(x1, x2), top: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
        if (a.url && /^https?:/i.test(a.url)) found.push({ ...box, url: a.url });
        else if (a.dest) {
          const p = await destPage(doc, a.dest);
          if (p) found.push({ ...box, page: p });
        }
      }
      if (alive) setLinks(found);
    })();
    return () => {
      alive = false;
      textLayer?.cancel();
    };
  }, [bookId, doc, n, slotW, slotH]);

  // Paint search matches once the page's text is in place.
  useEffect(() => {
    markSearch(side, textRef.current, search);
  }, [side, search, textReady, n]);
  useEffect(() => () => markSearch(side, null, ''), [side]);

  return (
    <div
      ref={host}
      className={`ppage ${side}`}
      style={{ width: size?.w ?? slotW, height: size?.h ?? slotH }}
      data-page={n}
      aria-label={`Page ${n}`}
    >
      <div className="hl-layer" aria-hidden="true">
        {highlights.flatMap((h) =>
          (h.rects ?? []).map((r, i) => (
            <div
              key={`${h.id}-${i}`}
              className="hl"
              style={{ left: `${r[0] * 100}%`, top: `${r[1] * 100}%`, width: `${r[2] * 100}%`, height: `${r[3] * 100}%`, background: kindOf(h.kind).color }}
            />
          )),
        )}
        {highlights
          .filter((h) => h.note && h.rects?.length)
          .map((h) => {
            const last = h.rects![h.rects!.length - 1];
            return (
              <div
                key={`${h.id}-note`}
                className="hl-note"
                style={{ left: `${(last[0] + last[2]) * 100}%`, top: `${(last[1] + last[3] / 2) * 100}%`, background: kindOf(h.kind).ink }}
              />
            );
          })}
      </div>
      <div ref={textRef} className="textLayer" />
      <button
        className={`fav-ribbon ${favourite ? 'on' : ''}`}
        aria-pressed={favourite}
        aria-label={favourite ? `Remove page ${n} from favourites` : `Add page ${n} to favourites`}
        title={favourite ? 'Favourite page' : 'Add to favourites'}
        onClick={(e) => {
          e.stopPropagation();
          toggleFavourite();
        }}
      >
        <Icon.ribbon />
      </button>
      {links.map((l, i) =>
        l.url ? (
          <a key={i} className="plink" href={l.url} target="_blank" rel="noopener noreferrer" style={{ left: l.left, top: l.top, width: l.width, height: l.height }} aria-label={`Open ${l.url}`} />
        ) : (
          <button
            key={i}
            className="plink"
            style={{ left: l.left, top: l.top, width: l.width, height: l.height }}
            aria-label={`Go to page ${l.page}`}
            onClick={(e) => {
              e.stopPropagation();
              goPage(l.page!);
            }}
          />
        ),
      )}
      {side !== 'single' && <div className={`gutter ${side}`} aria-hidden="true" />}
    </div>
  );
}

// ---------- Layout ----------

interface View {
  spread: boolean;
  slotW: number;
  slotH: number;
}

/** Width of a side panel that sits beside the pages (rather than over them) on wide screens. */
export const DOCK_W = 400;

function computeView(prefs: Prefs, aspect: number, dock = 0): View {
  const narrow = window.innerWidth < 700;
  const availH = Math.max(240, window.innerHeight - 64 - (narrow ? 92 : 72) - 12);
  const availW = Math.max(240, window.innerWidth - dock - (narrow ? 16 : 120));
  const pageWAtFullHeight = availH * aspect;
  const twoFit = availW >= pageWAtFullHeight * 2 * 0.8;
  const spread = prefs.pageMode === 'spread' || (prefs.pageMode === 'auto' && !narrow && window.innerWidth >= 900 && twoFit);
  const perW = spread ? availW / 2 : availW;
  const scaleH = availH;
  const slotH = Math.min(scaleH, perW / aspect);
  return { spread, slotW: Math.floor(slotH * aspect), slotH: Math.floor(slotH) };
}

/** First page of the spread that contains page p. The cover stands alone; then 2–3, 4–5, ... */
function spreadStart(p: number, spread: boolean) {
  if (!spread || p <= 1) return Math.max(1, p);
  return p % 2 === 0 ? p : p - 1;
}

function spreadPages(start: number, spread: boolean, total: number): number[] {
  if (!spread || start === 1) return [start];
  return start + 1 <= total ? [start, start + 1] : [start];
}

/** The first text block on or after a page, used to keep your place in step with the reflowed view. */
function blockForPage(book: Book, page: number) {
  if (!book.blocks.length) return -1;
  let lo = 0;
  let hi = book.blocks.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (book.blocks[mid].page < page) lo = mid + 1;
    else hi = mid;
  }
  if (book.blocks[lo].page < page) return book.blocks.length - 1;
  // If a chapter begins on this page, point at its heading, so a small label above the
  // heading ("CHAPTER 1") doesn't make the page look like part of the previous chapter.
  for (let j = lo; j < book.blocks.length && book.blocks[j].page === book.blocks[lo].page; j++) {
    if (book.chapters.some((c) => c.start === j)) return j;
  }
  return lo;
}

// ---------- The reader ----------

export function PageReader({ bookId, prefs, setPrefs, close }: { bookId: string; prefs: Prefs; setPrefs: (p: Prefs) => void; close: () => void }) {
  const [book, setBook] = useState<Book | null>(null);
  const [doc, setDoc] = useState<Doc | null>(null);
  const [aspect, setAspect] = useState(0.75);
  const [view, setView] = useState<View>(() => computeView(prefs, 0.75));
  const [page, setPage] = useState(1);
  const [saved, setSaved] = useState<ReadingPosition | null>(null);
  const [welcome, setWelcome] = useState(false);
  const [panel, setPanel] = useState<'none' | 'type' | 'contents' | 'notebook' | 'search' | 'ai' | 'map'>('none');
  const [focus, setFocus] = useState(false);
  const [aloud, setAloud] = useState(false);
  const [visited, setVisited] = useState<string | undefined>(undefined);
  const [rulerY, setRulerY] = useState<number | null>(null);
  const [aiItems, setAiItems] = useState<AiItem[]>([]);
  const sessionFrom = useRef(1);
  const [notes, setNotes] = useState<Annotation[]>([]);
  const [sel, setSel] = useState<PageSelection | null>(null);
  const [editing, setEditing] = useState<{ id: string; anchor: { x: number; y: number; bottom: number }; focus: boolean } | null>(null);
  const [query, setQuery] = useState('');
  const sidePanel = panel === 'contents' || panel === 'notebook' || panel === 'search' || panel === 'ai' || panel === 'map';
  const [outline, setOutline] = useState<OutlineItem[]>([]);
  const [calm, setCalm] = useState(false);
  const [jumping, setJumping] = useState(false);
  const [failed, setFailed] = useState(false);
  const stats = useRef({ wpm: DEFAULT_WPM, minutes: 0, lastTurn: Date.now() });
  const lastPage = useRef(1);

  const total = doc?.numPages ?? book?.pageCount ?? 1;

  // Open the book and the PDF.
  useEffect(() => {
    let alive = true;
    let task: ReturnType<typeof openPdf> | null = null;
    void (async () => {
      const [b, pos, bytes] = await Promise.all([getBook(bookId), getPosition(bookId), getFile(bookId)]);
      if (!alive) return;
      if (!b) {
        close();
        return;
      }
      setBook(b);
      if (!bytes) {
        setFailed(true);
        return;
      }
      task = openPdf(bytes);
      const d = await task.promise.catch(() => null);
      if (!alive || !d) {
        if (alive) setFailed(true);
        return;
      }
      const first = await d.getPage(1);
      const base = first.getViewport({ scale: 1 });
      setAspect(base.width / base.height);
      const start =
        pos?.page ??
        (() => {
          const i = pos ? b.blocks.findIndex((x) => x.id === pos.blockId) : -1;
          return i >= 0 ? b.blocks[i].page : 1;
        })();
      setPage(Math.min(Math.max(1, start), d.numPages));
      lastPage.current = start;
      sessionFrom.current = start;
      setVisited(pos?.visited);
      setSaved(pos ?? null);
      stats.current.wpm = pos?.wpm ?? DEFAULT_WPM;
      stats.current.minutes = pos?.minutesRead ?? 0;
      if (pos && Date.now() - pos.lastOpenedAt > 10 * 60_000 && (pos.page ?? 1) > 1) setWelcome(true);
      setNotes(await listAnnotations(bookId));
      setDoc(d);
      void readFullOutline(d).then((o) => alive && setOutline(o));
      // Books added before covers existed get one now.
      if (!b.cover)
        void renderCover(d).then((cover) => {
          if (cover) void saveBook({ ...b, cover });
        });
    })();
    return () => {
      alive = false;
      void task?.destroy();
    };
  }, [bookId, close]);

  // Fit the pages to the window.
  useEffect(() => {
    const onResize = () => setView(computeView(prefs, aspect, sidePanel && window.innerWidth >= 1100 ? DOCK_W : 0));
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [prefs, aspect, sidePanel]);

  const start = spreadStart(page, view.spread);
  const shown = spreadPages(start, view.spread, total);

  // A new page clears any half-made highlight.
  useEffect(() => {
    setSel(null);
    setEditing(null);
  }, [start]);

  // Show the highlight bar when words are selected; hide it when the selection goes.
  // On touch screens there is no mouse-up, so pick up a long-press selection once it settles.
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    let pressing = false;
    const onDown = (e: PointerEvent) => (pressing = e.pointerType === 'mouse');
    const onUp = () => (pressing = false);
    const onChange = () => {
      clearTimeout(t);
      if (window.getSelection()?.isCollapsed) {
        setSel(null);
        return;
      }
      t = setTimeout(() => {
        if (pressing) return;
        const s = readSelection();
        if (s) setSel(s);
      }, 400);
    };
    document.addEventListener('selectionchange', onChange);
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('pointerup', onUp);
    return () => {
      clearTimeout(t);
      document.removeEventListener('selectionchange', onChange);
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointerup', onUp);
    };
  }, []);

  const goPage = useCallback(
    (p: number) => {
      setPage(Math.min(Math.max(1, Math.round(p)), total));
    },
    [total],
  );

  // ----- Highlights, notes and favourites -----
  const putNote = useCallback((n: Annotation) => {
    void saveAnnotation(n);
    setNotes((cur) => {
      const rest = cur.filter((x) => x.id !== n.id);
      return n.deleted ? rest : [...rest, n];
    });
  }, []);

  const highlightSelection = (kind: HighlightKind, withNote = false) => {
    if (!sel || !book) return;
    const now = Date.now();
    const n: Annotation = { id: newId(), bookId: book.id, type: 'highlight', page: sel.page, kind, text: sel.text, rects: sel.rects, createdAt: now, updatedAt: now };
    putNote(n);
    window.getSelection()?.removeAllRanges();
    if (withNote) setEditing({ id: n.id, anchor: sel.anchor, focus: true });
    setSel(null);
  };

  const toggleFavourite = (p: number) => {
    if (!book) return;
    const id = favouriteId(book.id, p);
    const existing = notes.find((x) => x.id === id);
    const now = Date.now();
    if (existing) putNote({ ...existing, deleted: true, updatedAt: now });
    else putNote({ id, bookId: book.id, type: 'favourite', page: p, createdAt: now, updatedAt: now });
  };

  const turn = useCallback(
    (dir: 1 | -1) => {
      if (dir === 1) {
        const next = view.spread ? (start === 1 ? 2 : start + 2) : start + 1;
        if (next <= total) setPage(next);
      } else {
        const prev = view.spread ? (start <= 2 ? 1 : start - 2) : start - 1;
        if (prev >= 1) setPage(prev);
      }
    },
    [start, total, view.spread],
  );

  // Where you are, in words, for reading time and the reflowed view.
  const blockIndex = book ? blockForPage(book, start) : -1;
  const where = useMemo(() => (book && blockIndex >= 0 ? whereabouts(book, blockIndex, 0, stats.current.wpm) : null), [book, blockIndex]);
  const percent = total > 1 ? (start - 1) / (total - 1) : 0;

  // Learn reading speed, count minutes and save your place after each turn.
  useEffect(() => {
    if (!book || !doc) return;
    const prev = lastPage.current;
    lastPage.current = start;
    const now = Date.now();
    if (prev === start) {
      // Only the pages-read list changed: just save.
      const i = blockForPage(book, start);
      void savePosition({
        bookId: book.id,
        blockId: i >= 0 ? book.blocks[i].id : '',
        offset: 0,
        page: start,
        session: { from: Math.min(sessionFrom.current, start), to: Math.max(sessionFrom.current, start) },
        visited,
        percent,
        updatedAt: now,
        lastOpenedAt: now,
        wpm: stats.current.wpm,
        minutesRead: Math.round(stats.current.minutes * 10) / 10,
      });
      return;
    }
    const seconds = (now - stats.current.lastTurn) / 1000;
    stats.current.lastTurn = now;
    if (start > prev && book.blocks.length) {
      const words = wordsBefore(book, blockForPage(book, start)) - wordsBefore(book, blockForPage(book, prev));
      if (words > 0 && start - prev <= 2) stats.current.wpm = updateWpm(stats.current.wpm, words, seconds);
    }
    if (seconds < 600 && start !== prev) {
      const active = Math.min(seconds, 300) / 60;
      stats.current.minutes += active;
      addMinutes(active);
    }
    // Saved straight away (it's tiny), so nothing is lost if you switch views or close the tab.
    {
      const i = blockForPage(book, start);
      void savePosition({
        bookId: book.id,
        blockId: i >= 0 ? book.blocks[i].id : '',
        offset: 0,
        page: start,
        session: { from: Math.min(sessionFrom.current, start), to: Math.max(sessionFrom.current, start) },
        visited,
        percent,
        updatedAt: Date.now(),
        lastOpenedAt: Date.now(),
        wpm: stats.current.wpm,
        minutesRead: Math.round(stats.current.minutes * 10) / 10,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start, book, doc, visited]);

  // A page counts as read once it has been on screen for a few seconds.
  useEffect(() => {
    if (!doc) return;
    const t = setTimeout(() => {
      setVisited((cur) => {
        const set = decodePages(cur);
        const before = set.size;
        for (const p of spreadPages(start, view.spread, total)) set.add(p);
        return set.size === before ? cur : encodePages(set);
      });
    }, 4000);
    return () => clearTimeout(t);
  }, [start, doc, view.spread, total]);

  // Draw the next and previous spreads ahead of time.
  useEffect(() => {
    if (!doc || !book) return;
    const t = setTimeout(() => {
      const next = view.spread ? (start === 1 ? 2 : start + 2) : start + 1;
      const prev = view.spread ? (start <= 2 ? 1 : start - 2) : start - 1;
      const ahead = [...spreadPages(next, view.spread, total), ...(prev >= 1 ? spreadPages(prev, view.spread, total) : [])];
      for (const n of ahead) {
        if (n < 1 || n > total) continue;
        void fitScale(doc, n, view.slotW, view.slotH).then((s) => drawPage(book.id, doc, n, s));
      }
    }, 120);
    return () => clearTimeout(t);
  }, [doc, book, start, view, total]);

  // Sync now and then while reading, and when you leave.
  useEffect(() => {
    const id = setInterval(() => void syncIfReady(), 3 * 60_000);
    const onHide = () => document.visibilityState === 'hidden' && void syncIfReady();
    document.addEventListener('visibilitychange', onHide);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onHide);
      void syncIfReady();
    };
  }, []);

  // Keyboard: arrows, Page Up/Down, space, Home/End.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setPanel('search');
        return;
      }
      if (welcome || editing || (e.target as HTMLElement)?.closest?.('input, select, textarea')) return;
      if (['ArrowRight', 'PageDown', ' ', 'ArrowDown'].includes(e.key)) {
        e.preventDefault();
        turn(1);
      } else if (['ArrowLeft', 'PageUp', 'ArrowUp'].includes(e.key)) {
        e.preventDefault();
        turn(-1);
      } else if (e.key.toLowerCase() === 'f' && !e.ctrlKey && !e.metaKey) setFocus((f) => !f);
      else if (e.key === 'Home') goPage(1);
      else if (e.key === 'End') goPage(total);
      else if (e.key === 'Escape') {
        if (panel !== 'none') setPanel('none');
        else if (focus) setFocus(false);
        else close();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [turn, goPage, panel, close, welcome, total, editing, focus]);

  // Trackpad and mouse wheel turn pages, one turn per gesture.
  const wheel = useRef({ acc: 0, lock: 0 });
  const onWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || (panel !== 'none' && panel !== 'search') || editing) return;
    const now = Date.now();
    if (now < wheel.current.lock) return;
    wheel.current.acc += Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (Math.abs(wheel.current.acc) > 60) {
      turn(wheel.current.acc > 0 ? 1 : -1);
      wheel.current = { acc: 0, lock: now + 450 };
    }
  };

  // Click the left third to go back, the right third to go forward, the middle to show the controls.
  const down = useRef({ x: 0, y: 0 });
  const onPageUp = () => {
    // Let the browser finish the selection first.
    setTimeout(() => {
      const s = readSelection();
      if (s) setSel(s);
    }, 0);
  };
  const onPageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('.plink, .fav-ribbon')) return;
    if (Math.hypot(e.clientX - down.current.x, e.clientY - down.current.y) > 6) return;
    if (!window.getSelection()?.isCollapsed) return;
    // Clicked on a highlight: open it.
    const pageEl = (e.target as HTMLElement).closest<HTMLElement>('.ppage');
    if (pageEl) {
      const box = pageEl.getBoundingClientRect();
      const px = (e.clientX - box.left) / box.width;
      const py = (e.clientY - box.top) / box.height;
      const p = Number(pageEl.dataset.page);
      const hit = notes.find(
        (n) => n.type === 'highlight' && n.page === p && n.rects?.some(([x, y, w, h]) => px >= x && px <= x + w && py >= y - 0.002 && py <= y + h + 0.002),
      );
      if (hit) {
        setEditing({ id: hit.id, anchor: { x: e.clientX, y: e.clientY - 12, bottom: e.clientY + 12 }, focus: false });
        return;
      }
    }
    const r = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    if (x < 1 / 3) turn(-1);
    else if (x > 2 / 3) turn(1);
    else setCalm((c) => !c);
  };

  // Fade the controls away while you read.
  useEffect(() => {
    let t = setTimeout(() => setCalm(true), 3000);
    const wake = (e: MouseEvent | TouchEvent) => {
      if (e instanceof MouseEvent && e.movementX === 0 && e.movementY === 0) return;
      setCalm(false);
      clearTimeout(t);
      t = setTimeout(() => setCalm(true), 3000);
    };
    window.addEventListener('mousemove', wake);
    window.addEventListener('touchstart', wake);
    return () => {
      clearTimeout(t);
      window.removeEventListener('mousemove', wake);
      window.removeEventListener('touchstart', wake);
    };
  }, []);

  // Contents: the PDF's own bookmarks, or Recto's chapters when it has none.
  const contents: OutlineItem[] = useMemo(() => {
    if (outline.length) return outline;
    if (!book) return [];
    return book.chapters.map((c) => ({ title: c.title, page: book.blocks[c.start]?.page ?? 1, depth: 0 }));
  }, [outline, book]);
  const currentEntry = useMemo(() => {
    let k = -1;
    contents.forEach((c, i) => {
      if (c.page <= shown[shown.length - 1]) k = i;
    });
    return k;
  }, [contents, shown]);

  // The chapter you're in, as a page range, for summaries and flashcards.
  const section = useMemo(() => {
    const tops = contents.filter((c) => c.depth === 0);
    let k = -1;
    tops.forEach((c, i) => {
      if (c.page <= start) k = i;
    });
    if (k < 0) return tops.length ? { title: 'Opening pages', from: 1, to: Math.max(1, tops[0].page - 1) } : { title: book?.title ?? 'This book', from: 1, to: total };
    const next = tops.slice(k + 1).find((c) => c.page > tops[k].page);
    return { title: tops[k].title, from: tops[k].page, to: next ? next.page - 1 : total };
  }, [contents, start, total, book]);

  // Reading time left, measured in words, to the next top-level contents entry and to the end.
  const timeLeft = useMemo(() => {
    if (!book || blockIndex < 0 || !book.totalWords) return null;
    const speed = stats.current.wpm > 30 ? stats.current.wpm : DEFAULT_WPM;
    const here = wordsBefore(book, blockIndex);
    const nextTop = contents.find((c) => c.depth === 0 && c.page > start);
    const end = nextTop ? wordsBefore(book, blockForPage(book, nextTop.page)) : book.totalWords;
    return { chapter: Math.max(0, end - here) / speed, book: Math.max(0, book.totalWords - here) / speed };
  }, [book, blockIndex, contents, start]);

  if (!book) return <div className="reader" aria-busy="true" />;

  const chapterTitle = currentEntry >= 0 ? contents[currentEntry].title : where?.chapterTitle ?? '';
  const ticks = contents.filter((c) => c.depth === 0 && c.page > 1).map((c) => (c.page - 1) / Math.max(1, total - 1));
  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    goPage(1 + ((e.clientX - r.left) / r.width) * (total - 1));
  };
  const pagesLabel = shown.length === 2 ? `Pages ${shown[0]}–${shown[1]}` : `Page ${shown[0]}`;

  return (
    <div className={`reader original ${focus ? 'focus' : ''} ${aloud ? 'aloud' : ''} ${sidePanel ? 'docked' : ''} ${calm && panel === 'none' && !jumping ? 'calm' : ''} ${prefs.theme === 'night' && prefs.darkPages ? 'dark-pages' : ''}`}>
      <header className="reader-top">
        <button className="icon-btn" aria-label="Back to library" onClick={close}>
          <Icon.back />
        </button>
        <button className="icon-btn" aria-label="Contents" aria-expanded={panel === 'contents'} onClick={() => setPanel(panel === 'contents' ? 'none' : 'contents')}>
          <Icon.menu />
        </button>
        <div className="where">
          <b>{book.title}</b>
          {chapterTitle ? ` · ${chapterTitle}` : ''}
        </div>
        <button className="icon-btn" aria-label="Reading map" aria-expanded={panel === 'map'} onClick={() => setPanel(panel === 'map' ? 'none' : 'map')}>
          <Icon.map />
        </button>
        <button className="icon-btn" aria-label="Read aloud" aria-pressed={aloud} onClick={() => setAloud(!aloud)}>
          <Icon.listen />
        </button>
        <button className="icon-btn" aria-label="Focus mode" aria-pressed={focus} title="Focus mode (F)" onClick={() => setFocus(!focus)}>
          <Icon.focus />
        </button>
        <button className="icon-btn" aria-label="Ask AI" aria-expanded={panel === 'ai'} onClick={() => setPanel(panel === 'ai' ? 'none' : 'ai')}>
          <Icon.sparkle />
        </button>
        <button className="icon-btn" aria-label="Search" aria-expanded={panel === 'search'} onClick={() => setPanel(panel === 'search' ? 'none' : 'search')}>
          <Icon.search />
        </button>
        <button className="icon-btn" aria-label="Notebook" aria-expanded={panel === 'notebook'} onClick={() => setPanel(panel === 'notebook' ? 'none' : 'notebook')}>
          <Icon.notebook />
          {notes.length > 0 && <span className="badge-count">{notes.length}</span>}
        </button>
        <button
          className="icon-btn"
          aria-label="View and theme"
          aria-expanded={panel === 'type'}
          onClick={() => setPanel(panel === 'type' ? 'none' : 'type')}
          style={{ fontFamily: 'Literata, serif', fontWeight: 600, fontSize: 16, width: 'auto', padding: '0 12px' }}
        >
          Aa
        </button>
        <button
          className="icon-btn"
          aria-label="Full screen"
          onClick={() => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => undefined)}
        >
          <Icon.full />
        </button>
      </header>

      <main className="stage" aria-label="Book pages" onWheel={onWheel} style={sidePanel && window.innerWidth >= 1100 ? { marginLeft: DOCK_W } : undefined}>
        {failed ? (
          <div className="empty" style={{ maxWidth: 420, textAlign: 'center' }}>
            <h2>This PDF isn’t on this device yet</h2>
            <p>It may still be syncing. You can read the text version in the meantime.</p>
            <button className="btn primary" onClick={() => setPrefs({ ...prefs, layout: 'reflow' })}>
              Read the text version
            </button>
          </div>
        ) : (
          doc && (
            <>
              <button className="side-turn prev" aria-label="Previous page" onClick={() => turn(-1)} disabled={start <= 1}>
                <Icon.back />
              </button>
              <div
                className={`pbook ${shown.length === 2 ? 'spread' : 'one'}`}
                onMouseDown={(e) => (down.current = { x: e.clientX, y: e.clientY })}
                onMouseUp={onPageUp}
                onClick={onPageClick}
                onMouseMove={(e) => focus && prefs.ruler && setRulerY(e.clientY - e.currentTarget.getBoundingClientRect().top)}
                onMouseLeave={() => setRulerY(null)}
              >
                {focus && prefs.ruler && rulerY != null && (
                  <div className="ruler" aria-hidden="true">
                    <div className="shade" style={{ top: 0, height: Math.max(0, rulerY - 34) }} />
                    <div className="shade" style={{ top: rulerY + 34, bottom: 0 }} />
                  </div>
                )}
                {shown.length === 2 ? (
                  <>
                    <PdfPage key="left" bookId={book.id} doc={doc} n={shown[0]} slotW={view.slotW} slotH={view.slotH} side="left" goPage={goPage} highlights={notes.filter((x) => x.type === 'highlight' && x.page === shown[0])} favourite={notes.some((x) => x.type === 'favourite' && x.page === shown[0])} toggleFavourite={() => toggleFavourite(shown[0])} search={panel === 'search' ? query : ''} />
                    <PdfPage key="right" bookId={book.id} doc={doc} n={shown[1]} slotW={view.slotW} slotH={view.slotH} side="right" goPage={goPage} highlights={notes.filter((x) => x.type === 'highlight' && x.page === shown[1])} favourite={notes.some((x) => x.type === 'favourite' && x.page === shown[1])} toggleFavourite={() => toggleFavourite(shown[1])} search={panel === 'search' ? query : ''} />
                  </>
                ) : (
                  <PdfPage key="single" bookId={book.id} doc={doc} n={shown[0]} slotW={view.slotW} slotH={view.slotH} side="single" goPage={goPage} highlights={notes.filter((x) => x.type === 'highlight' && x.page === shown[0])} favourite={notes.some((x) => x.type === 'favourite' && x.page === shown[0])} toggleFavourite={() => toggleFavourite(shown[0])} search={panel === 'search' ? query : ''} />
                )}
              </div>
              <button className="side-turn next" aria-label="Next page" onClick={() => turn(1)} disabled={shown[shown.length - 1] >= total}>
                <Icon.back />
              </button>
            </>
          )
        )}
      </main>

      <footer className="reader-foot">
        <div className="track" onClick={seek} role="slider" aria-label="Position in book" aria-valuemin={1} aria-valuemax={total} aria-valuenow={start} tabIndex={-1}>
          <div className="fill" style={{ width: `${percent * 100}%` }} />
          {ticks.map((t, i) => (
            <div key={i} className="tick" style={{ left: `${t * 100}%` }} />
          ))}
        </div>
        <div className="foot-row">
          <span>{Math.round(percent * 100)}% of the book</span>
          {jumping ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const v = Number(new FormData(e.currentTarget).get('p'));
                if (v) goPage(v);
                setJumping(false);
              }}
            >
              <label>
                Go to page{' '}
                <input name="p" type="number" min={1} max={total} defaultValue={shown[0]} autoFocus onBlur={() => setJumping(false)} className="page-input" />
              </label>{' '}
              of {total.toLocaleString()}
            </form>
          ) : (
            <button className="linkish" onClick={() => setJumping(true)} title="Go to a page">
              {pagesLabel} of {total.toLocaleString()}
            </button>
          )}
          <span>
            {timeLeft ? `${formatMinutes(timeLeft.chapter)} left in chapter · ${formatMinutes(timeLeft.book)} in book` : ' '}
          </span>
        </div>
      </footer>

      {panel === 'type' && <TypePanel prefs={prefs} setPrefs={setPrefs} />}
      {panel === 'contents' && (
        <aside className="panel" aria-label="Contents">
          <div className="panel-head">
            <h2>{book.title}</h2>
            <button className="icon-btn" aria-label="Close contents" onClick={() => setPanel('none')}>
              <Icon.close />
            </button>
          </div>
          <h3>Contents</h3>
          {contents.length ? (
            <ol className="toc">
              {contents.map((c, i) => (
                <li key={i} style={{ paddingLeft: c.depth * 16 }}>
                  <button
                    aria-current={i === currentEntry}
                    onClick={() => {
                      setPanel('none');
                      goPage(c.page);
                    }}
                  >
                    <span className="t" style={{ fontWeight: c.depth === 0 ? 600 : 400 }}>
                      {c.title}
                    </span>
                    <span className="n" style={{ width: 52 }}>
                      p.{c.page}
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          ) : (
            <p style={{ color: 'var(--muted)' }}>This PDF has no contents list.</p>
          )}
          <small style={{ color: 'var(--muted)' }}>{total.toLocaleString()} pages</small>
        </aside>
      )}
      {panel === 'notebook' && (
        <NotebookPanel
          book={book}
          notes={notes}
          contents={contents}
          close={() => setPanel('none')}
          jump={(p) => {
            setPanel('none');
            goPage(p);
          }}
          edit={(n) => {
            setPanel('none');
            goPage(n.page);
            setTimeout(() => setEditing({ id: n.id, anchor: { x: window.innerWidth / 2, y: window.innerHeight / 2 - 100, bottom: window.innerHeight / 2 }, focus: true }), 60);
          }}
        />
      )}
      {panel === 'map' && (
        <ReadingMap
          book={book}
          total={total}
          visited={visited}
          current={shown}
          notes={notes}
          contents={contents}
          jump={goPage}
          close={() => setPanel('none')}
        />
      )}
      {aloud && <ReadAloud book={book} pages={shown} total={total} goPage={goPage} onStop={() => setAloud(false)} />}
      {focus && (
        <button className="focus-exit" onClick={() => setFocus(false)}>
          Leave focus mode (Esc)
        </button>
      )}
      {panel === 'ai' && (
        <AiPanel book={book} range={section} notes={notes} items={aiItems} setItems={setAiItems} jump={goPage} close={() => setPanel('none')} />
      )}
      {panel === 'search' && <SearchPanel book={book} query={query} setQuery={setQuery} close={() => setPanel('none')} jump={goPage} />}
      {sel && !editing && (
        <SelectionBar
          sel={sel}
          onPick={(k) => highlightSelection(k)}
          onNote={() => highlightSelection('key', true)}
          onExplain={() => {
            startExplain(book, sel.text, sel.page, setAiItems);
            window.getSelection()?.removeAllRanges();
            setSel(null);
            setPanel('ai');
          }}
          onCopy={() => {
            void navigator.clipboard?.writeText(sel.text);
            window.getSelection()?.removeAllRanges();
            setSel(null);
          }}
        />
      )}
      {editing &&
        (() => {
          const n = notes.find((x) => x.id === editing.id);
          return n ? (
            <HighlightEditor
              key={n.id}
              note={n}
              anchor={editing.anchor}
              autoFocus={editing.focus}
              onChange={putNote}
              onDelete={() => {
                putNote({ ...n, deleted: true, updatedAt: Date.now() });
                setEditing(null);
              }}
              onClose={() => setEditing(null)}
            />
          ) : null;
        })()}
      {welcome && saved && (
        <WelcomeBack
          book={book}
          pos={saved}
          pageLabel={`Page ${saved.page ?? 1} of ${total.toLocaleString()}`}
          extra={saved.session && book.totalWords > 0 ? <RecapButton book={book} from={saved.session.from} to={saved.session.to} /> : undefined}
          onContinue={() => setWelcome(false)}
          onChapterStart={() => {
            setWelcome(false);
            const k = contents.reduce((acc, c, i) => (c.page <= (saved.page ?? 1) ? i : acc), -1);
            if (k >= 0) goPage(contents[k].page);
          }}
        />
      )}
    </div>
  );
}
