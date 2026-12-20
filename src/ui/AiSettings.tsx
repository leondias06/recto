import { useState } from 'react';
import { deleteModel, getModelChoice, loadAi, MODELS, setModelChoice, type AiModelChoice } from '../ai/engine';
import { useAiStatus } from './AiPanel';

export function AiSettings() {
  const status = useAiStatus();
  const [choice, setChoice] = useState<AiModelChoice>(getModelChoice());
  const downloaded = status.kind === 'ready' || (status.kind === 'idle' && status.downloaded);
  return (
    <section className="card" aria-labelledby="ai-h">
      <h2 id="ai-h">Private AI</h2>
      <p>Explain, Ask the book, summaries, recaps and flashcards run on this laptop’s graphics chip. Nothing is sent to an AI company.</p>
      {status.kind === 'unsupported' ? (
        <p className="ai-error">{status.reason}</p>
      ) : (
        <>
          <div className="seg" style={{ maxWidth: 360 }}>
            {(Object.keys(MODELS) as AiModelChoice[]).map((c) => (
              <button
                key={c}
                aria-pressed={choice === c}
                onClick={() => {
                  setChoice(c);
                  void setModelChoice(c);
                }}
              >
                {MODELS[c].label} · {MODELS[c].size.replace('about ', '')}
              </button>
            ))}
          </div>
          <p className="ai-note">{MODELS[choice].about}</p>
          {status.kind === 'loading' && (
            <div className="bar big" style={{ maxWidth: 360 }}>
              <span style={{ width: `${Math.round(status.progress * 100)}%` }} />
            </div>
          )}
          {status.kind === 'error' && <p className="ai-error">{status.message}</p>}
          <div className="row" style={{ gap: 8 }}>
            <button className="btn primary" disabled={status.kind === 'loading' || status.kind === 'ready'} onClick={() => void loadAi().catch(() => undefined)}>
              {status.kind === 'ready' ? 'AI is ready' : status.kind === 'loading' ? `Downloading ${Math.round(status.progress * 100)}%` : downloaded ? 'Start the AI' : 'Download the AI'}
            </button>
            {downloaded && (
              <button className="btn" onClick={() => void deleteModel()}>
                Remove download
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
