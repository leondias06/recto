/**
 * Recto's private AI panel: ask the book, summaries and flashcards.
 * Everything runs on this laptop; nothing about the book is sent anywhere.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { aiStatus, checkAi, getModelChoice, loadAi, MODELS, onAiStatus, setModelChoice, type AiModelChoice, type AiStatus } from '../ai/engine';
import { ask, explain, flashcards, saveDeck, summarise, type Answer, type Deck, type Range } from '../ai/tasks';
import type { Annotation, Book } from '../book/types';
import { Icon } from './icons';

export interface AiItem {
  id: string;
  kind: 'ask' | 'explain';
  prompt: string;
  page?: number;
  answer?: Answer;
  text?: string;
  done: boolean;
  error?: string;
}

export function useAiStatus(): AiStatus {
  const [s, setS] = useState<AiStatus>(aiStatus());
  useEffect(() => {
    void checkAi();
    return onAiStatus(setS);
  }, []);
  return s;
}

/** Plain text with paragraphs, "- " bullets and [n] citations turned into page links. */
export function Rich({ text, cite }: { text: string; cite?: (n: number) => ReactNode }) {
  const lines = text.split('\n');
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const inline = (s: string, k: number) => {
    const parts = s.split(/(\[\d+\])/g);
    return parts.map((p, i) => {
      const m = p.match(/^\[(\d+)\]$/);
      if (m && cite) return <span key={`${k}-${i}`}>{cite(Number(m[1]))}</span>;
      return <span key={`${k}-${i}`}>{p.replace(/\*\*/g, '')}</span>;
    });
  };
  const flush = (k: number) => {
    if (list.length) blocks.push(<ul key={`ul${k}`}>{list.map((l, i) => <li key={i}>{inline(l, k * 100 + i)}</li>)}</ul>);
    list = [];
  };
  lines.forEach((l, k) => {
    const t = l.trim();
    if (/^[-*•]\s+/.test(t)) list.push(t.replace(/^[-*•]\s+/, ''));
    else {
      flush(k);
      if (t) blocks.push(<p key={k}>{inline(t, k)}</p>);
    }
  });
  flush(lines.length);
  return <div className="rich">{blocks}</div>;
}

function Setup({ status }: { status: AiStatus }) {
  const [choice, setChoice] = useState<AiModelChoice>(getModelChoice());
  if (status.kind === 'checking') return <p className="ai-note">Checking this laptop…</p>;
  if (status.kind === 'unsupported')
    return (
      <div className="ai-setup">
        <h3>AI isn’t available in this browser</h3>
        <p>{status.reason}</p>
      </div>
    );
  if (status.kind === 'loading')
    return (
      <div className="ai-setup">
        <h3>{status.progress < 1 ? 'Getting the AI ready' : 'Starting the AI'}</h3>
        <div className="bar big">
          <span style={{ width: `${Math.round(status.progress * 100)}%` }} />
        </div>
        <p className="ai-note">
          {Math.round(status.progress * 100)}% · This happens once. After that, the AI starts in seconds and works offline.
        </p>
      </div>
    );
  return (
    <div className="ai-setup">
      <h3>Private AI for your books</h3>
      <p>
        Recto’s AI runs <b>on this laptop</b>. Your PDFs, questions and notes are never sent anywhere, so it’s safe for work documents.
      </p>
      <div className="seg">
        {(Object.keys(MODELS) as AiModelChoice[]).map((c) => (
          <button
            key={c}
            aria-pressed={choice === c}
            onClick={() => {
              setChoice(c);
              void setModelChoice(c);
            }}
          >
            {MODELS[c].label}
          </button>
        ))}
      </div>
      <p className="ai-note">
        {MODELS[choice].about} One-time download, {MODELS[choice].size}.
      </p>
      {status.kind === 'error' && <p className="ai-error">{status.message}</p>}
      <button className="btn primary" onClick={() => void loadAi().catch(() => undefined)}>
        {status.kind === 'idle' && status.downloaded ? 'Start the AI' : `Download and start (${MODELS[choice].size})`}
      </button>
    </div>
  );
}

export function AiPanel({
  book,
  range,
  notes,
  items,
  setItems,
  jump,
  close,
}: {
  book: Book;
  range: Range | null;
  notes: Annotation[];
  items: AiItem[];
  setItems: (f: (cur: AiItem[]) => AiItem[]) => void;
  jump: (page: number) => void;
  close: () => void;
}) {
  const status = useAiStatus();
  const [tab, setTab] = useState<'ask' | 'summary' | 'cards'>('ask');
  const ready = status.kind === 'ready';
  return (
    <aside className="panel ai-panel" aria-label="AI">
      <div className="panel-head">
        <h2>
          Ask Recto <span className="private-badge">On this laptop</span>
        </h2>
        <button className="icon-btn" aria-label="Close AI" onClick={close}>
          <Icon.close />
        </button>
      </div>
      {!ready ? (
        <Setup status={status} />
      ) : (
        <>
          <div className="seg tabs">
            <button aria-pressed={tab === 'ask'} onClick={() => setTab('ask')}>
              Ask
            </button>
            <button aria-pressed={tab === 'summary'} onClick={() => setTab('summary')}>
              Summary
            </button>
            <button aria-pressed={tab === 'cards'} onClick={() => setTab('cards')}>
              Flashcards
            </button>
          </div>
          {tab === 'ask' && <AskTab book={book} items={items} setItems={setItems} jump={jump} />}
          {tab === 'summary' && <SummaryTab book={book} range={range} />}
          {tab === 'cards' && <CardsTab book={book} range={range} notes={notes} />}
        </>
      )}
    </aside>
  );
}

let seq = 0;

/** Start an "Explain this" request into the conversation. */
export function startExplain(book: Book, selection: string, page: number, setItems: (f: (cur: AiItem[]) => AiItem[]) => void) {
  const id = `x${++seq}`;
  setItems((cur) => [...cur, { id, kind: 'explain', prompt: selection, page, text: '', done: false }]);
  const upd = (patch: Partial<AiItem>) => setItems((cur) => cur.map((it) => (it.id === id ? { ...it, ...patch } : it)));
  void explain(book, selection, page, (t) => upd({ text: t }))
    .then((t) => upd({ text: t, done: true }))
    .catch((e) => upd({ done: true, error: String(e?.message ?? e) }));
}

function AskTab({ book, items, setItems, jump }: { book: Book; items: AiItem[]; setItems: (f: (cur: AiItem[]) => AiItem[]) => void; jump: (p: number) => void }) {
  const [q, setQ] = useState('');
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' });
  }, [items]);
  const busy = items.some((i) => !i.done);
  const submit = () => {
    const question = q.trim();
    if (!question || busy) return;
    setQ('');
    const id = `q${++seq}`;
    setItems((cur) => [...cur, { id, kind: 'ask', prompt: question, done: false }]);
    const upd = (patch: Partial<AiItem>) => setItems((cur) => cur.map((it) => (it.id === id ? { ...it, ...patch } : it)));
    void ask(book, question, (a) => upd({ answer: a, done: a.done })).catch((e) => upd({ done: true, error: String(e?.message ?? e) }));
  };
  return (
    <>
      <div className="convo">
        {!items.length && (
          <div className="ai-empty">
            <p>Ask anything about this book. Answers come only from its pages, with page numbers you can tap.</p>
            <p className="ai-note">Tip: select words on a page and choose “Explain” for a plain-English explanation.</p>
          </div>
        )}
        {items.map((it) => (
          <div key={it.id} className="turn">
            <div className="you">{it.kind === 'explain' ? <>Explain “{it.prompt.length > 160 ? it.prompt.slice(0, 160) + '…' : it.prompt}”</> : it.prompt}</div>
            <div className="ai">
              {it.error ? (
                <p className="ai-error">{it.error}</p>
              ) : it.kind === 'explain' ? (
                it.text ? <Rich text={it.text} /> : <Thinking />
              ) : it.answer ? (
                <>
                  <Rich
                    text={it.answer.text}
                    cite={(n) => {
                      const s = it.answer!.sources[n - 1];
                      return s ? (
                        <button className="cite" onClick={() => jump(s.page)} title={`Go to page ${s.page}`}>
                          p.{s.page}
                        </button>
                      ) : null;
                    }}
                  />
                  {it.done && !it.answer.notFound && it.answer.cited.length > 0 && (
                    <div className="sources">
                      From{' '}
                      {it.answer.cited.map((n) => {
                        const s = it.answer!.sources[n - 1];
                        return (
                          <button key={n} className="cite" onClick={() => jump(s.page)}>
                            {s.endPage > s.page ? `pp.${s.page}–${s.endPage}` : `p.${s.page}`}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {it.done && !it.answer.notFound && it.answer.cited.length === 0 && (
                    <div className="sources warn">This answer didn’t point to a page, so double-check it in the book.</div>
                  )}
                </>
              ) : (
                <Thinking />
              )}
            </div>
          </div>
        ))}
        <div ref={end} />
      </div>
      <form
        className="ask-box"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <textarea
          rows={2}
          value={q}
          placeholder="Ask about this book…"
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
          }}
          aria-label="Ask about this book"
        />
        <button className="btn primary" disabled={!q.trim() || busy}>
          Ask
        </button>
      </form>
    </>
  );
}

const Thinking = () => (
  <p className="thinking" aria-live="polite">
    <span />
    <span />
    <span /> Thinking
  </p>
);

function SummaryTab({ book, range }: { book: Book; range: Range | null }) {
  const [state, setState] = useState<{ key: string; step?: string; text?: string; done?: boolean }>({ key: '' });
  const key = range ? `${range.from}-${range.to}` : '';
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  if (!range) return <p className="ai-note">Open a chapter to summarise it.</p>;
  const mine = state.key === key ? state : { key };
  const run = () => {
    abort.current?.abort();
    const ac = new AbortController();
    abort.current = ac;
    setState({ key, step: 'Reading…' });
    void summarise(book, range, (step, text) => setState({ key, step, text }), ac.signal)
      .then((text) => !ac.signal.aborted && setState({ key, text, done: true }))
      .catch((e) => setState({ key, text: String(e?.message ?? e), done: true }));
  };
  return (
    <div className="summary">
      <div className="nb-meta">
        {range.title} · pages {range.from}–{range.to}
      </div>
      {mine.text ? <Rich text={mine.text} /> : null}
      {mine.step && !mine.done && !mine.text && <Thinking />}
      {mine.step && !mine.done && <p className="ai-note">{mine.step}</p>}
      {!mine.step && !mine.done && (
        <button className="btn primary" onClick={run}>
          Summarise this chapter
        </button>
      )}
      {mine.done && (
        <button className="btn small" onClick={() => void navigator.clipboard?.writeText(mine.text ?? '')}>
          <Icon.copy /> Copy summary
        </button>
      )}
    </div>
  );
}

function CardsTab({ book, range, notes }: { book: Book; range: Range | null; notes: Annotation[] }) {
  const [deck, setDeck] = useState<{ key: string; deck?: Deck; busy?: boolean; error?: string }>({ key: '' });
  const [i, setI] = useState(0);
  const [shown, setShown] = useState(false);
  const key = range ? `${range.from}-${range.to}` : '';
  if (!range) return <p className="ai-note">Open a chapter to make flashcards.</p>;
  const mine = deck.key === key ? deck : { key };
  const make = () => {
    setDeck({ key, busy: true });
    setI(0);
    setShown(false);
    void flashcards(book, range, notes)
      .then((d) => setDeck({ key, deck: d }))
      .catch((e) => setDeck({ key, error: String(e?.message ?? e) }));
  };
  const cards = mine.deck?.cards ?? [];
  const left = cards.filter((c) => !c.known);
  const card = left[i % Math.max(1, left.length)];
  const mark = (known: boolean) => {
    if (!mine.deck || !card) return;
    const next = { ...mine.deck, cards: mine.deck.cards.map((c) => (c === card ? { ...c, known } : c)) };
    setDeck({ key, deck: next });
    void saveDeck(book, range, next);
    setShown(false);
    if (!known) setI((x) => x + 1);
  };
  return (
    <div className="cards">
      <div className="nb-meta">
        {range.title} · pages {range.from}–{range.to}
      </div>
      {mine.error && <p className="ai-error">{mine.error}</p>}
      {!mine.deck && !mine.busy && (
        <>
          <p className="ai-note">Recto writes question-and-answer cards from this chapter{notes.some((n) => n.type === 'highlight') ? ' and your highlights' : ''}.</p>
          <button className="btn primary" onClick={make}>
            Make flashcards
          </button>
        </>
      )}
      {mine.busy && <Thinking />}
      {mine.deck && !cards.length && <p className="ai-note">No cards could be made from this part. Try another chapter.</p>}
      {mine.deck && cards.length > 0 && (
        <>
          <div className="nb-meta">
            {cards.length - left.length} of {cards.length} known
          </div>
          {card ? (
            <button className={`flashcard ${shown ? 'flipped' : ''}`} onClick={() => setShown(!shown)} aria-live="polite">
              <span className="side-label">{shown ? 'Answer' : 'Question'}</span>
              <span className="face">{shown ? card.a : card.q}</span>
              {!shown && <span className="hint">Tap to see the answer</span>}
            </button>
          ) : (
            <div className="flashcard done">
              <span className="face">You know them all.</span>
            </div>
          )}
          {card && shown && (
            <div className="row" style={{ gap: 8 }}>
              <button className="btn" style={{ flex: 1 }} onClick={() => mark(false)}>
                Again
              </button>
              <button className="btn primary" style={{ flex: 1 }} onClick={() => mark(true)}>
                Got it
              </button>
            </div>
          )}
          <button
            className="btn small"
            onClick={() => {
              if (!mine.deck) return;
              const reset = { ...mine.deck, cards: mine.deck.cards.map((c) => ({ ...c, known: false })) };
              setDeck({ key, deck: reset });
              void saveDeck(book, range, reset);
            }}
          >
            Start over
          </button>
        </>
      )}
    </div>
  );
}
