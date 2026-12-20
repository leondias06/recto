/**
 * The book view.
 *
 * Text is poured into CSS columns, one column per page, and pages are turned
 * by sliding the columns sideways. Only the current chapter is laid out at a
 * time, so a 2,000-page PDF opens as quickly as a 20-page one.
 *
 * Your place is saved as (block, character offset) rather than a page number,
 * so it survives font, size and window changes, and syncs between devices
 * with different screens.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { formatAgo, formatMinutes, percentAt, sentenceBounds, snippetAt, updateWpm, whereabouts, wordsBefore, DEFAULT_WPM } from '../book/progress';
import type { Block, Book, ReadingPosition } from '../book/types';
import { addMinutes, FONTS, THEMES, type Prefs } from '../prefs';
import { getBook, getPosition, savePosition } from '../store/db';
import { syncIfReady } from '../sync/service';
import { Icon } from './icons';

interface Anchor {
  block: number;
  offset: number;
}

interface Geometry {
  spread: boolean;
  pageW: number;
  pageH: number;
  padX: number;
  padTop: number;
  padBottom: number;
  colW: number;
  gap: number;
}

const LABEL = /^((?:chapter|part|section|lecture|unit|book)\s+\S+?)[.:]\s+(.+)$/i;

function geometry(prefs: Prefs): Geometry {
  const w = window.innerWidth - 32;
  const narrow = window.innerWidth < 700;
  const h = window.innerHeight - 64 - (narrow ? 104 : 64) - 16;
  const pageH = Math.max(320, Math.min(h, 940));
  const spread = prefs.pageMode === 'spread' || (prefs.pageMode === 'auto' && w >= 1080);
  const ideal = Math.round(pageH * 0.72);
  const pageW = spread ? Math.min(Math.floor(w / 2), Math.max(ideal, 420)) : Math.min(w, Math.max(Math.min(ideal + 40, 680), 300));
  const padX = Math.round(Math.max(22, Math.min(64, pageW * 0.11)));
  const padTop = pageH < 520 ? 32 : 56;
  const padBottom = pageH < 520 ? 40 : 52;
  return { spread, pageW, pageH, padX, padTop, padBottom, colW: pageW - 2 * padX, gap: 2 * padX };
}

function BlockView({ block, index }: { block: Block; index: number }) {
  if (block.kind === 'h1') {
    const m = block.text.match(LABEL);
    return (
      <h1 data-i={index}>
        {m ? (
          <>
            <span className="label">{m[1]}</span>
            {m[2]}
          </>
        ) : (
          block.text
        )}
      </h1>
    );
  }
  if (block.kind === 'h2') return <h2 data-i={index}>{block.text}</h2>;
  if (block.kind === 'h3') return <h3 data-i={index}>{block.text}</h3>;
  return <p data-i={index}>{block.text}</p>;
}

export function Reader({ bookId, prefs, setPrefs, close }: { bookId: string; prefs: Prefs; setPrefs: (p: Prefs) => void; close: () => void }) {
  const [book, setBook] = useState<Book | null>(null);
  const [saved, setSaved] = useState<ReadingPosition | null>(null);
  const [chapter, setChapter] = useState(0);
  const [page, setPage] = useState(0);
  const [pages, setPages] = useState(1);
  const [geo, setGeo] = useState(() => geometry(prefs));
  const [panel, setPanel] = useState<'none' | 'type' | 'contents'>('none');
  const [welcome, setWelcome] = useState(false);
  const [calm, setCalm] = useState(false);
  const [anchor, setAnchor] = useState<Anchor>({ block: 0, offset: 0 });
  const [ready, setReady] = useState(false);

  const flowRef = useRef<HTMLDivElement>(null);
  const pendingRestore = useRef<Anchor | 'end' | null>(null);
  const instant = useRef(true);
  const stats = useRef({ wpm: DEFAULT_WPM, minutes: 0, lastTurn: Date.now() });
  const anchorRef = useRef(anchor);
  anchorRef.current = anchor;

  const step = geo.spread ? 2 : 1;
  const stride = geo.colW + geo.gap;

  // Load the book and where you were.
  useEffect(() => {
    let alive = true;
    void (async () => {
      const [b, pos] = await Promise.all([getBook(bookId), getPosition(bookId)]);
      if (!alive) return;
      if (!b) {
        close();
        return;
      }
      setBook(b);
      setSaved(pos ?? null);
      stats.current.wpm = pos?.wpm ?? DEFAULT_WPM;
      stats.current.minutes = pos?.minutesRead ?? 0;
      const i = pos ? Math.max(0, b.blocks.findIndex((x) => x.id === pos.blockId)) : 0;
      const a = { block: i, offset: pos?.offset ?? 0 };
      setAnchor(a);
      setChapter(b.blocks[i]?.chapter ?? 0);
      pendingRestore.current = a;
      // A gentle welcome back after a real break.
      if (pos && Date.now() - pos.lastOpenedAt > 10 * 60_000 && pos.percent > 0.002) setWelcome(true);
    })();
    return () => {
      alive = false;
    };
  }, [bookId, close]);

  // Re-measure the page shape when the window or the type settings change.
  useEffect(() => {
    const onResize = () => {
      pendingRestore.current = anchorRef.current;
      setGeo(geometry(prefs));
    };
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [prefs]);

  const range = useMemo(() => {
    if (!book) return { start: 0, end: 0 };
    const start = book.chapters[chapter]?.start ?? 0;
    const end = book.chapters[chapter + 1]?.start ?? book.blocks.length;
    return { start, end };
  }, [book, chapter]);

  // --- Geometry helpers on the laid-out columns ---
  const flowLeft = () => flowRef.current!.getBoundingClientRect().left;
  const pageOfRect = (left: number) => Math.max(0, Math.floor((left - flowLeft() + 1) / stride));
  const blockEl = (i: number) => flowRef.current?.querySelector<HTMLElement>(`[data-i="${i}"]`) ?? null;
  const pageOfBlock = (i: number) => {
    const el = blockEl(i);
    const r = el?.getClientRects()[0];
    return r ? pageOfRect(r.left) : 0;
  };
  const pageOfChar = (i: number, offset: number) => {
    const el = blockEl(i);
    const node = el?.lastChild;
    if (!el || !node || node.nodeType !== Node.TEXT_NODE || offset <= 0) return pageOfBlock(i);
    const len = (node as Text).length;
    const r = document.createRange();
    // A space at a column break can have no box of its own, so look at the next few characters.
    for (let o = Math.min(offset, len - 1); o < Math.min(len, offset + 12); o++) {
      r.setStart(node, o);
      r.setEnd(node, o + 1);
      const rect = r.getClientRects()[0];
      if (rect && rect.width > 0) return pageOfRect(rect.left);
    }
    return pageOfBlock(i);
  };

  /** The first character showing on a page. */
  const anchorForPage = useCallback(
    (p: number): Anchor => {
      let lo = range.start;
      let hi = range.end - 1;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (pageOfBlock(mid) <= p) lo = mid;
        else hi = mid - 1;
      }
      let i = lo;
      if (pageOfBlock(i) >= p) {
        // The block above may run on to the top of this page; if so, that's where the page starts.
        const prevNode = i > range.start ? blockEl(i - 1)?.lastChild : null;
        if (prevNode && prevNode.nodeType === Node.TEXT_NODE && pageOfChar(i - 1, (prevNode as Text).length - 1) >= p) i = i - 1;
        else return { block: i, offset: 0 };
      }
      const node = blockEl(i)?.lastChild;
      if (!node || node.nodeType !== Node.TEXT_NODE) return { block: i, offset: 0 };
      let a = 0;
      let b = (node as Text).length - 1;
      while (a < b) {
        const mid = Math.floor((a + b) / 2);
        if (pageOfChar(i, mid) < p) a = mid + 1;
        else b = mid;
      }
      // Step back to the start of the word, unless the word was hyphenated across the page turn.
      const text = (node as Text).data;
      while (a > 0 && !/\s/.test(text[a - 1]) && pageOfChar(i, a - 1) >= p) a--;
      return { block: i, offset: a };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [range, stride],
  );

  // After the chapter or page shape changes: count pages and go back to your place.
  useLayoutEffect(() => {
    if (!book || !flowRef.current) return;
    let cancelled = false;
    const settle = () => {
      if (cancelled || !flowRef.current) return;
      const total = Math.max(1, Math.round((flowRef.current.scrollWidth + geo.gap) / stride));
      setPages(total);
      const target = pendingRestore.current;
      pendingRestore.current = null;
      instant.current = true;
      if (target === 'end') {
        const last = Math.max(0, total - 1);
        setPage(last - (last % step));
      } else if (target) {
        const p = Math.min(total - 1, pageOfChar(target.block, target.offset));
        setPage(p - (p % step));
      } else {
        setPage((p) => Math.min(p, total - 1 - ((total - 1) % step)));
      }
      setReady(true);
    };
    // Wait for web fonts so measurements are final.
    void document.fonts.ready.then(() => requestAnimationFrame(settle));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book, chapter, geo, prefs.font, prefs.size, prefs.leading]);

  // Keep the anchor in step with the page you're looking at.
  const userTurned = useRef(false);
  useEffect(() => {
    if (!ready || !book || !userTurned.current) return;
    userTurned.current = false;
    const next = anchorForPage(page);
    const prev = anchorRef.current;
    setAnchor(next);
    // Learn reading speed from forward turns.
    const now = Date.now();
    const seconds = (now - stats.current.lastTurn) / 1000;
    stats.current.lastTurn = now;
    const words = wordsBefore(book, next.block, next.offset) - wordsBefore(book, prev.block, prev.offset);
    if (words > 0) stats.current.wpm = updateWpm(stats.current.wpm, words, seconds);
    const active = Math.min(seconds, 300) / 60;
    if (seconds < 600) {
      stats.current.minutes += active;
      addMinutes(active);
    }
  }, [page, chapter, ready, book, anchorForPage]);

  // Save your place shortly after each turn.
  useEffect(() => {
    if (!book || !ready) return;
    {
      const blk = book.blocks[anchor.block];
      if (!blk) return;
      const now = Date.now();
      void savePosition({
        bookId: book.id,
        blockId: blk.id,
        offset: anchor.offset,
        percent: percentAt(book, anchor.block, anchor.offset),
        updatedAt: now,
        lastOpenedAt: now,
        wpm: stats.current.wpm,
        minutesRead: Math.round(stats.current.minutes * 10) / 10,
      });
    }
  }, [anchor, book, ready]);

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

  const turn = useCallback(
    (dir: 1 | -1) => {
      if (!book) return;
      instant.current = false;
      userTurned.current = true;
      const next = page + dir * step;
      if (next >= pages) {
        if (chapter + 1 < book.chapters.length) {
          pendingRestore.current = { block: book.chapters[chapter + 1].start, offset: 0 };
          setReady(false);
          setChapter(chapter + 1);
          setPage(0);
        }
        return;
      }
      if (next < 0) {
        if (chapter > 0) {
          pendingRestore.current = 'end';
          setReady(false);
          setChapter(chapter - 1);
        }
        return;
      }
      setPage(next);
    },
    [book, page, pages, step, chapter],
  );

  const goTo = useCallback(
    (a: Anchor) => {
      if (!book) return;
      const ch = book.blocks[a.block]?.chapter ?? 0;
      userTurned.current = false;
      setAnchor(a);
      pendingRestore.current = a;
      if (ch !== chapter) {
        setReady(false);
        setChapter(ch);
      } else {
        const p = pageOfChar(a.block, a.offset);
        instant.current = true;
        setPage(p - (p % step));
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [book, chapter, step],
  );

  // Keyboard.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (welcome || (e.target as HTMLElement)?.closest?.('input, select, textarea')) return;
      if (['ArrowRight', 'PageDown', ' '].includes(e.key)) {
        e.preventDefault();
        turn(1);
      } else if (['ArrowLeft', 'PageUp'].includes(e.key)) {
        e.preventDefault();
        turn(-1);
      } else if (e.key === 'Escape') {
        if (panel !== 'none') setPanel('none');
        else close();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [turn, panel, close, welcome]);

  // Fade the controls away while you read.
  useEffect(() => {
    let t = setTimeout(() => setCalm(true), 3000);
    const wake = () => {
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

  /** Briefly highlight the sentence you stopped on. */
  const flashHere = useCallback((a: Anchor) => {
    const hl = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
    const H = (window as unknown as { Highlight?: new (r: Range) => unknown }).Highlight;
    const node = blockEl(a.block)?.lastChild;
    if (!hl || !H || !node || node.nodeType !== Node.TEXT_NODE) return;
    const [s, e] = sentenceBounds((node as Text).data, a.offset);
    const r = document.createRange();
    r.setStart(node, s);
    r.setEnd(node, Math.min(e, (node as Text).length));
    hl.set('recto-here', new H(r));
    setTimeout(() => hl.delete('recto-here'), 2600);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!book) return <div className="reader" aria-busy="true" />;

  const where = whereabouts(book, anchor.block, anchor.offset, stats.current.wpm);
  const blk = book.blocks[anchor.block];
  const textW = geo.spread ? geo.colW * 2 + geo.gap : geo.colW;
  const chapterTotalPages = pages;
  const shownPage = Math.min(page, pages - 1);

  const sheet = (side: 'left' | 'right' | 'single', n: number) => (
    <div className={`sheet ${side}`} style={{ width: geo.pageW, height: geo.pageH }}>
      {n < chapterTotalPages && <div className="folio">{n + 1}</div>}
    </div>
  );

  const ticks = book.chapters.slice(1).map((c) => wordsBefore(book, c.start) / (book.totalWords || 1));
  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const target = ((e.clientX - rect.left) / rect.width) * book.totalWords;
    let acc = 0;
    let i = 0;
    for (; i < book.blocks.length - 1; i++) {
      if (acc + book.blocks[i].words > target) break;
      acc += book.blocks[i].words;
    }
    goTo({ block: i, offset: 0 });
  };

  return (
    <div
      className={`reader ${calm && panel === 'none' ? 'calm' : ''}`}
      style={
        {
          '--reading-font': FONTS[prefs.font].css,
          '--reading-size': `${prefs.size}px`,
          '--reading-leading': String(prefs.leading),
        } as React.CSSProperties
      }
    >
      <header className="reader-top">
        <button className="icon-btn" aria-label="Back to library" onClick={close}>
          <Icon.back />
        </button>
        <button className="icon-btn" aria-label="Contents" aria-expanded={panel === 'contents'} onClick={() => setPanel(panel === 'contents' ? 'none' : 'contents')}>
          <Icon.menu />
        </button>
        <div className="where">
          <b>{book.title}</b> · {where.chapterTitle}
        </div>
        <button
          className="icon-btn"
          aria-label="Text and theme"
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

      <main className="stage" aria-label="Book pages">
        <div className="book" style={{ opacity: ready ? 1 : 0 }}>
          {geo.spread ? (
            <>
              {sheet('left', shownPage)}
              {sheet('right', shownPage + 1)}
            </>
          ) : (
            sheet('single', shownPage)
          )}
          <div
            className="text-layer"
            style={{ left: geo.padX, top: geo.padTop, width: textW, height: geo.pageH - geo.padTop - geo.padBottom }}
            aria-live="polite"
          >
            <div
              ref={flowRef}
              className={`flow ${instant.current ? 'instant' : ''}`}
              lang="en"
              style={{
                width: textW,
                columnWidth: geo.colW,
                columnGap: geo.gap,
                columnCount: geo.spread ? 2 : 1,
                transform: `translateX(${-shownPage * stride}px)`,
              }}
            >
              {book.blocks.slice(range.start, range.end).map((b, k) => (
                <BlockView key={b.id} block={b} index={range.start + k} />
              ))}
            </div>
          </div>
          <button className="turn-zone prev" aria-label="Previous page" onClick={() => turn(-1)} />
          <button className="turn-zone next" aria-label="Next page" onClick={() => turn(1)} />
        </div>
      </main>

      <footer className="reader-foot">
        <div className="track" onClick={seek} role="slider" aria-label="Position in book" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(where.percent * 100)} tabIndex={-1}>
          <div className="fill" style={{ width: `${where.percent * 100}%` }} />
          {ticks.map((t, i) => (
            <div key={i} className="tick" style={{ left: `${t * 100}%` }} />
          ))}
        </div>
        <div className="foot-row">
          <span>
            {Math.round(where.percent * 100)}% of the book · PDF page {blk?.page ?? 1} of {book.pageCount.toLocaleString()}
          </span>
          <span>
            Page {shownPage + 1} of {chapterTotalPages} in this chapter
          </span>
          <span>
            {formatMinutes(where.minutesLeftInChapter)} left in chapter · {formatMinutes(where.minutesLeftInBook)} in book
          </span>
        </div>
      </footer>

      {panel === 'type' && <TypePanel prefs={prefs} setPrefs={setPrefs} />}
      {panel === 'contents' && (
        <ContentsPanel
          book={book}
          current={where.chapterIndex}
          chapterPercent={where.chapterPercent}
          close={() => setPanel('none')}
          jump={(i) => {
            setPanel('none');
            goTo({ block: book.chapters[i].start, offset: 0 });
          }}
        />
      )}
      {welcome && saved && (
        <WelcomeBack
          book={book}
          pos={saved}
          onContinue={() => {
            setWelcome(false);
            setTimeout(() => flashHere(anchorRef.current), 350);
          }}
          onChapterStart={() => {
            setWelcome(false);
            goTo({ block: book.chapters[where.chapterIndex].start, offset: 0 });
          }}
        />
      )}
    </div>
  );
}

export function TypePanel({ prefs, setPrefs }: { prefs: Prefs; setPrefs: (p: Prefs) => void }) {
  const set = (patch: Partial<Prefs>) => setPrefs({ ...prefs, ...patch });
  return (
    <div className="popover" role="dialog" aria-label="View and theme">
      <h3>View</h3>
      <div className="seg">
        {(
          [
            ['original', 'Original pages'],
            ['reflow', 'Text only'],
          ] as const
        ).map(([v, l]) => (
          <button key={v} aria-pressed={prefs.layout === v} onClick={() => set({ layout: v })}>
            {l}
          </button>
        ))}
      </div>
      <p className="hint">
        {prefs.layout === 'original'
          ? 'Every page exactly as it is in the PDF.'
          : 'Just the words, re-set so you can change the font and size. Pictures and layout are left out.'}
      </p>
      <h3>Theme</h3>
      <div className="swatches">
        {THEMES.map((t) => (
          <button key={t.id} className="swatch" aria-pressed={prefs.theme === t.id} style={{ background: t.page, color: t.ink }} onClick={() => set({ theme: t.id })}>
            {t.label === 'High contrast' ? 'Contrast' : t.label}
          </button>
        ))}
      </div>
      {prefs.layout === 'original' && prefs.theme === 'night' && (
        <label className="check">
          <input type="checkbox" checked={prefs.darkPages} onChange={(e) => set({ darkPages: e.target.checked })} /> Dark pages (pictures will look inverted)
        </label>
      )}
      {prefs.layout === 'original' && (
        <label className="check">
          <input type="checkbox" checked={prefs.ruler} onChange={(e) => set({ ruler: e.target.checked })} /> Reading ruler in focus mode
        </label>
      )}
      {prefs.layout === 'reflow' && (
        <>
      <h3>Font</h3>
      <div className="seg" style={{ flexWrap: 'wrap', borderRadius: 16 }}>
        {(Object.keys(FONTS) as Prefs['font'][]).map((f) => (
          <button key={f} aria-pressed={prefs.font === f} style={{ fontFamily: FONTS[f].css, flex: '1 1 40%' }} onClick={() => set({ font: f })}>
            {FONTS[f].label}
          </button>
        ))}
      </div>
      <h3>Size</h3>
      <div className="stepper">
        <button className="icon-btn" aria-label="Smaller text" onClick={() => set({ size: Math.max(13, prefs.size - 1) })}>
          <span style={{ fontSize: 14, fontFamily: 'Literata, serif' }}>A</span>
        </button>
        <div className="bar" style={{ flex: 1 }}>
          <span style={{ width: `${((prefs.size - 13) / (30 - 13)) * 100}%` }} />
        </div>
        <button className="icon-btn" aria-label="Larger text" onClick={() => set({ size: Math.min(30, prefs.size + 1) })}>
          <span style={{ fontSize: 22, fontFamily: 'Literata, serif' }}>A</span>
        </button>
      </div>
      <h3>Line spacing</h3>
      <div className="seg">
        {[
          [1.4, 'Snug'],
          [1.6, 'Comfy'],
          [1.85, 'Airy'],
        ].map(([v, l]) => (
          <button key={l} aria-pressed={prefs.leading === v} onClick={() => set({ leading: v as number })}>
            {l}
          </button>
        ))}
      </div>
        </>
      )}
      <h3>Pages</h3>
      <div className="seg">
        {(
          [
            ['auto', 'Auto'],
            ['single', 'One page'],
            ['spread', 'Two pages'],
          ] as const
        ).map(([v, l]) => (
          <button key={v} aria-pressed={prefs.pageMode === v} onClick={() => set({ pageMode: v })}>
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}

function ContentsPanel({
  book,
  current,
  chapterPercent,
  close,
  jump,
}: {
  book: Book;
  current: number;
  chapterPercent: number;
  close: () => void;
  jump: (i: number) => void;
}) {
  return (
    <aside className="panel" aria-label="Contents">
      <div className="panel-head">
        <h2>{book.title}</h2>
        <button className="icon-btn" aria-label="Close contents" onClick={close}>
          <Icon.close />
        </button>
      </div>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h3>Contents</h3>
        {book.contentsGenerated && <span className="badge">Made for you, the PDF had none</span>}
      </div>
      <ol className="toc">
        {book.chapters.map((c, i) => {
          const pct = i < current ? 100 : i === current ? chapterPercent * 100 : 0;
          return (
            <li key={i}>
              <button aria-current={i === current} onClick={() => jump(i)}>
                <span className="n">{i + 1}</span>
                <span className="t">{c.title}</span>
                <span className="mini" aria-hidden="true">
                  <span style={{ width: `${pct}%`, background: i === current ? 'var(--ribbon)' : undefined }} />
                </span>
                <span className="n" style={{ width: 44 }}>
                  p.{book.blocks[c.start]?.page ?? 1}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      <small style={{ color: 'var(--muted)' }}>
        {book.chapters.length} parts · {book.totalWords.toLocaleString()} words
        {book.ocrPages ? ` · ${book.ocrPages} scanned pages read with text recognition` : ''}
      </small>
    </aside>
  );
}

export function WelcomeBack({
  book,
  pos,
  pageLabel,
  extra,
  onContinue,
  onChapterStart,
}: {
  book: Book;
  pos: ReadingPosition;
  pageLabel?: string;
  extra?: React.ReactNode;
  onContinue: () => void;
  onChapterStart: () => void;
}) {
  const i = Math.max(0, book.blocks.findIndex((b) => b.id === pos.blockId));
  const w = whereabouts(book, i, pos.offset, pos.wpm);
  const s = snippetAt(book.blocks[i]?.text ?? '', pos.offset);
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <div className="scrim" role="dialog" aria-modal="true" aria-labelledby="wb-title">
      <div className="dialog welcome">
        <div>
          <div className="eyebrow">Welcome back</div>
          <h2 id="wb-title">You stopped here {formatAgo(pos.lastOpenedAt)}</h2>
        </div>
        {pageLabel ? (
          s.sentence && (
            <blockquote>
              <mark>{s.sentence}</mark> {s.after}
            </blockquote>
          )
        ) : (
          <blockquote>
            {s.before} <mark>{s.sentence}</mark> {s.after}
          </blockquote>
        )}
        <div className="stats">
          <div>
            <b>{w.chapterIndex + 1}</b>
            <span>{book.chapters.length > 1 ? `of ${book.chapters.length} parts` : 'part'}</span>
          </div>
          <div>
            <b>{Math.round(w.chapterPercent * 100)}%</b>
            <span>of this part</span>
          </div>
          <div>
            <b>{formatMinutes(w.minutesLeftInChapter)}</b>
            <span>left in it</span>
          </div>
        </div>
        <p style={{ fontSize: 14 }}>
          {pageLabel && <b style={{ color: 'var(--ink)' }}>{pageLabel} · </b>}
          {w.chapterTitle && <b style={{ color: 'var(--ink)' }}>{w.chapterTitle} · </b>}
          {Math.round((pageLabel ? pos.percent : w.percent) * 100)}% through the book
        </p>
        {extra}
        <div className="stack">
          <button ref={ref} className="btn primary" style={{ minHeight: 52 }} onClick={onContinue}>
            Continue reading
          </button>
          <button className="btn" onClick={onChapterStart}>
            Go to the start of this part
          </button>
        </div>
      </div>
    </div>
  );
}
