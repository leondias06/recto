import { useCallback, useEffect, useRef, useState } from 'react';
import { convertPdf, type ConvertProgress } from '../book/extract';
import { formatAgo, formatMinutes, whereabouts } from '../book/progress';
import type { Book, ReadingPosition } from '../book/types';
import { dayKey, loadDaily, streak, type Prefs } from '../prefs';
import { openPdf, renderCover } from '../book/pdf';
import { deleteBook, getBook, getFile, listBooks, listPositions, saveBook } from '../store/db';
import { onLaunchFiles } from '../install';
import { recordDelete, syncIfReady } from '../sync/service';
import { Cover } from './Cover';
import { Icon } from './icons';
import { TopBar } from './TopBar';

interface Entry {
  book: Book;
  pos?: ReadingPosition;
}

function blockIndex(book: Book, blockId?: string) {
  const i = book.blocks.findIndex((b) => b.id === blockId);
  return i < 0 ? 0 : i;
}

export function Library({ prefs, open, toast }: { prefs: Prefs; open: (id: string) => void; toast: (m: string) => void }) {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [progress, setProgress] = useState<{ name: string; p: ConvertProgress | null; index: number; count: number } | null>(null);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const [books, positions] = await Promise.all([listBooks(), listPositions()]);
    const byId = new Map(positions.map((p) => [p.bookId, p]));
    const list = books.map((book) => ({ book, pos: byId.get(book.id) }));
    list.sort((a, b) => (b.pos?.lastOpenedAt ?? b.book.createdAt) - (a.pos?.lastOpenedAt ?? a.book.createdAt));
    setEntries(list);
    // Books added before real covers existed get theirs now, one at a time.
    const missing = books.filter((b) => !b.cover);
    if (missing.length) {
      void (async () => {
        let changed = false;
        for (const b of missing) {
          const bytes = await getFile(b.id);
          if (!bytes) continue;
          const task = openPdf(bytes);
          try {
            const cover = await renderCover(await task.promise);
            if (cover) {
              await saveBook({ ...b, cover });
              changed = true;
            }
          } catch {
            /* keep the cloth cover */
          } finally {
            void task.destroy();
          }
        }
        if (changed) {
          const fresh = new Map((await listBooks()).map((b) => [b.id, b]));
          setEntries((cur) => cur && cur.map((e) => ({ ...e, book: fresh.get(e.book.id) ?? e.book })));
        }
      })();
    }
  }, []);

  useEffect(() => {
    void load();
    const onSync = () => void load();
    window.addEventListener('recto:synced', onSync);
    return () => window.removeEventListener('recto:synced', onSync);
  }, [load]);

  const importFiles = async (files: File[]) => {
    const pdfs = files.filter((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    if (!pdfs.length) {
      toast('Recto reads PDF files. That one isn’t a PDF.');
      return;
    }
    let lastId: string | null = null;
    for (let i = 0; i < pdfs.length; i++) {
      const f = pdfs[i];
      setProgress({ name: f.name, p: null, index: i, count: pdfs.length });
      try {
        const { book, bytes } = await convertPdf(f, (p) => setProgress({ name: f.name, p, index: i, count: pdfs.length }));
        if (await getBook(book.id)) {
          toast(`“${book.title}” is already on your shelf.`);
        } else {
          await saveBook(book, bytes);
        }
        lastId = book.id;
      } catch (err) {
        console.error(err);
        toast(`Couldn’t open “${f.name}”. It may be damaged or password-protected.`);
      }
    }
    setProgress(null);
    await load();
    void syncIfReady();
    if (lastId && pdfs.length === 1) open(lastId);
  };

  // Files opened with "Open with > Recto" in Windows.
  const importRef = useRef(importFiles);
  importRef.current = importFiles;
  useEffect(() => onLaunchFiles((files) => void importRef.current(files)), []);

  const remove = async (b: Book) => {
    if (!window.confirm(`Remove “${b.title}” from your library on every device?`)) return;
    await deleteBook(b.id);
    await recordDelete(b.id);
    await load();
    void syncIfReady();
  };

  const daily = loadDaily();
  const today = daily[dayKey()] ?? 0;
  const goal = prefs.dailyGoal;
  const ring = Math.min(1, today / goal);
  const week = Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (6 - i));
    return { label: d.toLocaleDateString(undefined, { weekday: 'narrow' }), min: daily[dayKey(d)] ?? 0, today: i === 6 };
  });
  const weekMax = Math.max(goal, ...week.map((w) => w.min));
  const weekTotal = week.reduce((n, w) => n + w.min, 0);
  const days = streak(daily);

  const current = entries?.find((e) => e.pos);

  const dropProps = {
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault();
      setOver(true);
    },
    onDragLeave: () => setOver(false),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      setOver(false);
      void importFiles([...e.dataTransfer.files]);
    },
  };

  return (
    <div {...dropProps} style={{ minHeight: '100%' }}>
      <TopBar active="library">
        <button className="btn primary" onClick={() => input.current?.click()}>
          <Icon.plus /> Add a PDF
        </button>
      </TopBar>
      <input ref={input} type="file" accept="application/pdf,.pdf" multiple hidden onChange={(e) => void importFiles([...(e.target.files ?? [])])} />

      {entries && entries.length === 0 ? (
        <main className="empty">
          <h1>Every PDF, read like a book.</h1>
          <p>Add any PDF, even one with thousands of pages. Recto lays it out as clean book pages, remembers the exact line you stop on, and keeps everything on your device unless you turn on encrypted sync.</p>
          <button className={`drop ${over ? 'over' : ''}`} style={{ maxWidth: 420 }} onClick={() => input.current?.click()}>
            <Icon.upload />
            <b>Drop a PDF here, or choose one</b>
            <small>Converted right here in your browser. Scanned pages work too.</small>
          </button>
        </main>
      ) : (
        <main className="library">
          <div className="library-main">
            {current && <ContinueCard entry={current} open={open} />}
            <section aria-label="Your shelf" className="stack" style={{ gap: 18 }}>
              <div className="shelf-head">
                <h2>Your shelf</h2>
                <span style={{ color: 'var(--muted)', fontSize: 13 }}>{entries ? `${entries.length} book${entries.length === 1 ? '' : 's'}` : ''}</span>
              </div>
              <div className="shelf">
                {entries?.map(({ book, pos }) => {
                  const pct = Math.round((pos?.percent ?? 0) * 100);
                  return (
                    <div key={book.id} className="book-tile">
                      <a href={`#/read/${book.id}`} className="book-tile" style={{ gap: 10 }} aria-label={`${book.title}, ${pct}% read`}>
                        <Cover id={book.id} title={book.title} pages={book.pageCount} image={book.cover} ribbon={!!pos && pct > 0 && pct < 100} />
                        <span className="title">{book.title}</span>
                        <span className="bar">
                          <span style={{ width: `${pct}%` }} />
                        </span>
                        <span className="status">{!pos ? 'New' : pct >= 99 ? 'Finished' : `${pct}% · ${formatAgo(pos.lastOpenedAt)}`}</span>
                      </a>
                      <button className="icon-btn tile-menu" aria-label={`Remove ${book.title}`} onClick={() => void remove(book)}>
                        <Icon.trash />
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>

          <aside className="library-aside" aria-label="Reading habits">
            <div className="card goal">
              <svg width="132" height="132" viewBox="0 0 132 132" role="img" aria-label={`${Math.round(today)} of ${goal} minutes read today`}>
                <circle cx="66" cy="66" r="56" fill="none" stroke="var(--rule)" strokeWidth="10" />
                {ring > 0.01 && (
                  <circle cx="66" cy="66" r="56" fill="none" stroke="var(--accent)" strokeWidth="10" strokeLinecap="round" strokeDasharray={`${ring * 352} 352`} transform="rotate(-90 66 66)" />
                )}
                <text x="66" y="68" textAnchor="middle" fontFamily="Literata, serif" fontSize="30" fontWeight="600" fill="var(--ink)">
                  {Math.round(today)}
                </text>
                <text x="66" y="90" textAnchor="middle" fontSize="12" fill="var(--muted)">
                  of {goal} min
                </text>
              </svg>
              <b>Today’s reading goal</b>
              <small>
                {today >= goal ? 'Goal reached. Nice work.' : `${Math.ceil(goal - today)} more minutes`}
                {days > 1 ? ` · ${days}-day streak` : ''}
              </small>
            </div>
            <div className="card week">
              <b>This week</b>
              <div className="bars" aria-hidden="true">
                {week.map((w, i) => (
                  <span key={i} className={w.today ? 'today' : ''} style={{ height: `${(w.min / weekMax) * 100}%` }} />
                ))}
              </div>
              <div className="days" aria-hidden="true">
                {week.map((w, i) => (
                  <span key={i}>{w.label}</span>
                ))}
              </div>
              <small>{formatMinutes(weekTotal)} read in the last 7 days</small>
            </div>
            <button className={`drop ${over ? 'over' : ''}`} onClick={() => input.current?.click()}>
              <Icon.upload />
              <b>Drop a PDF here</b>
              <small>It becomes a book in moments. Scanned pages work too.</small>
            </button>
          </aside>
        </main>
      )}

      {progress && (
        <div className="scrim" role="dialog" aria-modal="true" aria-label="Making your book">
          <div className="dialog">
            <h2>Making your book</h2>
            <p style={{ overflowWrap: 'anywhere' }}>
              {progress.name}
              {progress.count > 1 ? ` (${progress.index + 1} of ${progress.count})` : ''}
            </p>
            <div className="bar">
              <span style={{ width: `${progress.p ? (progress.p.page / progress.p.total) * 100 : 2}%` }} />
            </div>
            <div className="meta-row" aria-live="polite">
              <span>
                {!progress.p
                  ? 'Opening the file…'
                  : progress.p.stage === 'ocr'
                    ? `Reading scanned page ${progress.p.page} with text recognition…`
                    : progress.p.stage === 'layout'
                      ? 'Setting the pages…'
                      : `Reading page ${progress.p.page.toLocaleString()} of ${progress.p.total.toLocaleString()}`}
              </span>
              <span>Stays on this device</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ContinueCard({ entry, open }: { entry: Entry; open: (id: string) => void }) {
  const { book, pos } = entry;
  const i = blockIndex(book, pos?.blockId);
  const w = whereabouts(book, i, pos?.offset ?? 0, pos?.wpm);
  return (
    <section className="card continue" aria-label="Continue reading">
      <Cover id={book.id} title={book.title} pages={book.pageCount} image={book.cover} large ribbon />
      <div className="stack" style={{ flex: '1 1 280px', gap: 12 }}>
        <div className="eyebrow">Continue reading</div>
        <h1>{book.title}</h1>
        <div className="chapter">{w.chapterTitle}</div>
        <div className="stack" style={{ gap: 8, maxWidth: 520 }}>
          <div className="bar">
            <span style={{ width: `${(pos?.percent ?? w.percent) * 100}%` }} />
          </div>
          <div className="meta-row">
            <span>
              {Math.round((pos?.percent ?? w.percent) * 100)}% of the book · last read {formatAgo(pos?.lastOpenedAt ?? 0)}
            </span>
            <span>{formatMinutes(w.minutesLeftInChapter)} left in chapter</span>
          </div>
        </div>
        <div className="row" style={{ marginTop: 6 }}>
          <button className="btn primary" onClick={() => open(book.id)}>
            Continue from where I stopped
          </button>
        </div>
      </div>
    </section>
  );
}
