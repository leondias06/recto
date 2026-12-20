import { useEffect, useState } from 'react';
import { formatAgo } from '../book/progress';
import type { Annotation, Book, ReadingPosition } from '../book/types';
import { decodePages } from '../book/visited';
import { bestStreak, dayKey, loadDaily, streak } from '../prefs';
import { listAllAnnotations, listBooks, listPositions } from '../store/db';
import { Cover } from './Cover';
import { TopBar } from './TopBar';

interface Row {
  book: Book;
  pos?: ReadingPosition;
  pages: number;
  highlights: number;
  notes: number;
  favourites: number;
}

function formatTime(min: number): string {
  if (min < 1) return min > 0 ? '<1 min' : '0 min';
  if (min < 60) return `${Math.round(min)} min`;
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return m ? `${h} h ${m} min` : `${h} h`;
}

const plural = (n: number, w: string) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;

/** Your reading over time: minutes, streaks, pages, highlights, and each book. */
export function Stats() {
  const [rows, setRows] = useState<Row[] | null>(null);

  useEffect(() => {
    void (async () => {
      const [books, positions, notes] = await Promise.all([listBooks(), listPositions(), listAllAnnotations()]);
      const byBook = new Map<string, Annotation[]>();
      for (const n of notes) byBook.set(n.bookId, [...(byBook.get(n.bookId) ?? []), n]);
      const out = books.map((book) => {
        const pos = positions.find((p) => p.bookId === book.id);
        const mine = byBook.get(book.id) ?? [];
        const hl = mine.filter((n) => n.type === 'highlight');
        return {
          book,
          pos,
          pages: decodePages(pos?.visited).size,
          highlights: hl.length,
          notes: hl.filter((n) => n.note?.trim()).length,
          favourites: mine.filter((n) => n.type === 'favourite').length,
        };
      });
      out.sort((a, b) => (b.pos?.lastOpenedAt ?? 0) - (a.pos?.lastOpenedAt ?? 0));
      setRows(out);
    })();
  }, []);

  const daily = loadDaily();
  const days = Array.from({ length: 30 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (29 - i));
    return { date: d, min: daily[dayKey(d)] ?? 0 };
  });
  const max = Math.max(10, ...days.map((d) => d.min));
  const month = days.reduce((n, d) => n + d.min, 0);
  const allTime = Object.values(daily).reduce((n, m) => n + m, 0);
  const sum = (f: (r: Row) => number) => (rows ?? []).reduce((n, r) => n + f(r), 0);
  const finished = (rows ?? []).filter((r) => (r.pos?.percent ?? 0) >= 0.99).length;

  const tiles = [
    { label: 'Read in total', value: formatTime(allTime) },
    { label: 'Last 30 days', value: formatTime(month) },
    { label: 'Current streak', value: plural(streak(daily), 'day') },
    { label: 'Best streak', value: plural(bestStreak(daily), 'day') },
    { label: 'Pages read', value: sum((r) => r.pages).toLocaleString() },
    { label: 'Highlights', value: sum((r) => r.highlights).toLocaleString() },
    { label: 'Notes', value: sum((r) => r.notes).toLocaleString() },
    { label: 'Favourite pages', value: sum((r) => r.favourites).toLocaleString() },
  ];

  return (
    <>
      <TopBar active="stats" />
      <main className="stats-page">
        <h1>Your reading</h1>
        <div className="stat-tiles">
          {tiles.map((t) => (
            <div key={t.label} className="card stat-tile">
              <b>{t.value}</b>
              <span>{t.label}</span>
            </div>
          ))}
        </div>

        <section className="card month" aria-label="Minutes read in the last 30 days">
          <div className="month-head">
            <h2>Last 30 days</h2>
            <span>{finished ? `${finished} book${finished === 1 ? '' : 's'} finished · ` : ''}minutes per day</span>
          </div>
          <div className="month-chart" role="img" aria-label={`${Math.round(month)} minutes over 30 days`}>
            <span className="gridline" style={{ bottom: '100%' }}>
              <i>{Math.round(max)}</i>
            </span>
            <span className="gridline" style={{ bottom: '50%' }}>
              <i>{Math.round(max / 2)}</i>
            </span>
            {days.map((d, i) => (
              <div key={i} className={`col ${i === 29 ? 'today' : ''}`} title={`${d.date.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}: ${formatTime(d.min)}`}>
                <span style={{ height: `${(d.min / max) * 100}%` }} />
              </div>
            ))}
          </div>
          <div className="month-axis" aria-hidden="true">
            <span>{days[0].date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span>
            <span>{days[15].date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span>
            <span>Today</span>
          </div>
        </section>

        <section className="card per-book" aria-label="Each book">
          <h2>Books</h2>
          {rows && rows.length === 0 && <p className="muted">Add a PDF to your library and your reading shows up here.</p>}
          {rows?.map((r) => {
            const pct = Math.round((r.pos?.percent ?? 0) * 100);
            return (
              <a key={r.book.id} href={`#/read/${r.book.id}`} className="book-row">
                <span className="mini-cover">
                  <Cover id={r.book.id} title={r.book.title} pages={r.book.pageCount} image={r.book.cover} />
                </span>
                <span className="info">
                  <b>{r.book.title}</b>
                  <span className="bar">
                    <span style={{ width: `${pct}%` }} />
                  </span>
                  <small>
                    {pct}% · {r.pages.toLocaleString()} of {r.book.pageCount.toLocaleString()} pages seen · {formatTime(r.pos?.minutesRead ?? 0)}
                    {r.pos ? ` · ${formatAgo(r.pos.lastOpenedAt)}` : ' · not started'}
                  </small>
                </span>
                <span className="counts">
                  <span>{plural(r.highlights, 'highlight')}</span>
                  <span>{plural(r.notes, 'note')}</span>
                  <span>{plural(r.favourites, 'favourite')}</span>
                </span>
              </a>
            );
          })}
        </section>
        <p className="muted small">Reading time counts while a book is open and you’re turning pages. It stays on this device.</p>
      </main>
    </>
  );
}
