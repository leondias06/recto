import { useState } from 'react';
import { recap } from '../ai/tasks';
import type { Book } from '../book/types';
import { useAiStatus } from './AiPanel';
import { Icon } from './icons';

/** On the Welcome back card: a short AI recap of what you read last time. */
export function RecapButton({ book, from, to }: { book: Book; from: number; to: number }) {
  const status = useAiStatus();
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const usable = status.kind === 'ready' || (status.kind === 'idle' && status.downloaded);
  if (!usable) return null;
  if (text) return <p className="recap">{text}</p>;
  return (
    <button
      className="btn"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        void recap(book, from, to, (t) => setText(t)).finally(() => setBusy(false));
      }}
    >
      <Icon.sparkle /> {busy ? 'Remembering…' : 'Recap what I read last time'}
    </button>
  );
}
