/**
 * Stage 4 tools for the original-pages view: read aloud and the reading map.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { OutlineItem } from '../book/pdf';
import type { Annotation, Book } from '../book/types';
import { decodePages } from '../book/visited';
import { Icon } from './icons';

// ---------- Read aloud ----------

/** The sentences on a page, from the book's text. */
export function sentencesOnPage(book: Book, page: number): string[] {
  // Each block on its own, so a heading is read as a heading, not run into the first sentence.
  return book.blocks
    .filter((b) => b.page === page)
    .flatMap((b) => b.text.match(/[^.!?]+[.!?]+["')\]]*|[^.!?]+$/g) ?? [])
    .map((s) => s.trim())
    .filter((s) => /[\p{L}\p{N}]/u.test(s));
}

const SPEEDS = [0.8, 1, 1.2, 1.5, 1.8];
const VOICE_KEY = 'recto.voice';
const RATE_KEY = 'recto.rate';

export function useVoices() {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  useEffect(() => {
    if (!('speechSynthesis' in window)) return;
    const load = () => setVoices(speechSynthesis.getVoices().filter((v) => /^en/i.test(v.lang) || !v.lang));
    load();
    speechSynthesis.addEventListener('voiceschanged', load);
    return () => speechSynthesis.removeEventListener('voiceschanged', load);
  }, []);
  return voices;
}

/**
 * Reads the pages out loud, one sentence at a time (which keeps long reads reliable
 * in every browser), turning the page when it reaches the end of the text on it.
 */
export function ReadAloud({
  book,
  pages,
  total,
  goPage,
  onStop,
}: {
  book: Book;
  /** Pages on screen right now, in reading order. */
  pages: number[];
  total: number;
  goPage: (p: number) => void;
  onStop: () => void;
}) {
  const voices = useVoices();
  const [voiceName, setVoiceName] = useState(() => localStorage.getItem(VOICE_KEY) ?? '');
  const [rate, setRate] = useState(() => Number(localStorage.getItem(RATE_KEY)) || 1);
  const [paused, setPaused] = useState(false);
  const [current, setCurrent] = useState<{ page: number; i: number; text: string } | null>(null);
  const run = useRef(0);
  const supported = 'speechSynthesis' in window;

  const voice = useMemo(() => voices.find((v) => v.name === voiceName) ?? voices.find((v) => v.default) ?? voices[0], [voices, voiceName]);

  // Start reading from the first page on screen, and keep going.
  const startAt = useRef<{ page: number; i: number }>({ page: pages[0], i: 0 });
  useEffect(() => {
    if (!supported || paused) return;
    const id = ++run.current;
    speechSynthesis.cancel();
    let page = startAt.current.page;
    let i = startAt.current.i;
    let sentences = sentencesOnPage(book, page);
    const next = () => {
      if (id !== run.current) return;
      // Skip pages with nothing to read (pictures, blank pages).
      while (i >= sentences.length) {
        page++;
        i = 0;
        if (page > total) {
          onStop();
          return;
        }
        sentences = sentencesOnPage(book, page);
        goPage(page);
      }
      const text = sentences[i];
      setCurrent({ page, i, text });
      startAt.current = { page, i };
      const u = new SpeechSynthesisUtterance(text);
      if (voice) u.voice = voice;
      u.rate = rate;
      u.onend = () => {
        i++;
        startAt.current = { page, i };
        next();
      };
      u.onerror = (e) => {
        if (e.error !== 'interrupted' && e.error !== 'canceled') {
          i++;
          next();
        }
      };
      speechSynthesis.speak(u);
    };
    next();
    return () => {
      run.current++;
      speechSynthesis.cancel();
    };
    // Restart when the voice, speed or pause changes; page turns are handled inside.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paused, rate, voice?.name, supported]);

  // If you turn the page yourself, carry on from there.
  useEffect(() => {
    if (!current || pages.includes(current.page)) return;
    startAt.current = { page: pages[0], i: 0 };
    setCurrent(null);
    if (!paused) {
      // Re-run the reading effect from the new page.
      setPaused(true);
      setTimeout(() => setPaused(false), 0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pages.join(',')]);

  useEffect(() => () => void (supported && speechSynthesis.cancel()), [supported]);

  if (!supported)
    return (
      <div className="player" role="region" aria-label="Read aloud">
        <span className="caption">Read aloud isn’t available in this browser.</span>
        <button className="icon-btn" aria-label="Close" onClick={onStop}>
          <Icon.close />
        </button>
      </div>
    );

  return (
    <div className="player" role="region" aria-label="Read aloud">
      <button className="icon-btn play" aria-label={paused ? 'Play' : 'Pause'} onClick={() => setPaused(!paused)}>
        {paused ? <Icon.play /> : <Icon.pause />}
      </button>
      <span className="caption" aria-live="off">
        {current ? (
          <>
            <b>p.{current.page}</b> {current.text}
          </>
        ) : (
          'Starting…'
        )}
      </span>
      <select
        aria-label="Speed"
        value={rate}
        onChange={(e) => {
          const r = Number(e.target.value);
          setRate(r);
          localStorage.setItem(RATE_KEY, String(r));
        }}
      >
        {SPEEDS.map((s) => (
          <option key={s} value={s}>
            {s}×
          </option>
        ))}
      </select>
      {voices.length > 1 && (
        <select
          aria-label="Voice"
          value={voice?.name ?? ''}
          onChange={(e) => {
            setVoiceName(e.target.value);
            localStorage.setItem(VOICE_KEY, e.target.value);
          }}
          className="voice"
        >
          {voices.map((v) => (
            <option key={v.name} value={v.name}>
              {v.name.replace(/^Microsoft\s+/, '').replace(/\s+Online.*$/, '')}
            </option>
          ))}
        </select>
      )}
      <button className="icon-btn" aria-label="Stop reading aloud" onClick={onStop}>
        <Icon.close />
      </button>
    </div>
  );
}

// ---------- Reading map ----------

export function ReadingMap({
  book,
  total,
  visited,
  current,
  notes,
  contents,
  jump,
  close,
}: {
  book: Book;
  total: number;
  visited?: string;
  current: number[];
  notes: Annotation[];
  contents: OutlineItem[];
  jump: (p: number) => void;
  close: () => void;
}) {
  const seen = useMemo(() => decodePages(visited), [visited]);
  const marks = useMemo(() => {
    const hl = new Map<number, number>();
    const fav = new Set<number>();
    for (const n of notes) {
      if (n.type === 'favourite') fav.add(n.page);
      else hl.set(n.page, (hl.get(n.page) ?? 0) + 1);
    }
    return { hl, fav };
  }, [notes]);
  const sections = useMemo(() => {
    const tops = contents.filter((c) => c.depth === 0 && c.page >= 1 && c.page <= total).sort((a, b) => a.page - b.page);
    if (!tops.length || tops[0].page > 1) tops.unshift({ title: tops.length ? 'Opening pages' : book.title, page: 1, depth: 0 });
    return tops.map((t, i) => ({ title: t.title, from: t.page, to: (tops[i + 1]?.page ?? total + 1) - 1 })).filter((s) => s.to >= s.from);
  }, [contents, total, book.title]);
  const pct = Math.round((seen.size / Math.max(1, total)) * 100);
  return (
    <aside className="panel map" aria-label="Reading map">
      <div className="panel-head">
        <h2>Reading map</h2>
        <button className="icon-btn" aria-label="Close reading map" onClick={close}>
          <Icon.close />
        </button>
      </div>
      <div className="map-summary">
        <b>{pct}%</b> of pages read · {seen.size.toLocaleString()} of {total.toLocaleString()}
      </div>
      <div className="map-key">
        <span>
          <i className="cell seen" /> Read
        </span>
        <span>
          <i className="cell" /> Not yet
        </span>
        <span>
          <i className="cell here" /> You are here
        </span>
        <span>
          <i className="cell"><em className="hl-dot" /></i> Highlights
        </span>
      </div>
      <div className="map-scroll">
        {sections.map((s) => {
          const n = s.to - s.from + 1;
          let read = 0;
          for (let p = s.from; p <= s.to; p++) if (seen.has(p)) read++;
          return (
            <section key={s.from} className="map-section">
              <h3>
                <span>{s.title}</span>
                <small>{Math.round((read / n) * 100)}%</small>
              </h3>
              <div className="cells">
                {Array.from({ length: n }, (_, k) => {
                  const p = s.from + k;
                  const cls = ['cell', seen.has(p) ? 'seen' : '', current.includes(p) ? 'here' : ''].join(' ');
                  return (
                    <button key={p} className={cls} title={`Page ${p}`} aria-label={`Page ${p}${seen.has(p) ? ', read' : ''}`} onClick={() => jump(p)}>
                      {marks.hl.has(p) && <em className="hl-dot" />}
                      {marks.fav.has(p) && <em className="fav-dot" />}
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </aside>
  );
}
