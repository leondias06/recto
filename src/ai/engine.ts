/**
 * Recto's private AI. The model runs in this browser on the laptop's graphics chip
 * (WebGPU), so the text of your PDFs never leaves the device. The model is downloaded
 * once and then kept in the browser's storage, so it also works offline.
 */
import type { ChatMessage } from './prompts';

export type AiModelChoice = 'standard' | 'light';

export const MODELS: Record<AiModelChoice, { label: string; f16: string; f32: string; size: string; about: string }> = {
  standard: {
    label: 'Standard',
    f16: 'Qwen2.5-3B-Instruct-q4f16_1-MLC',
    f32: 'Qwen2.5-3B-Instruct-q4f32_1-MLC',
    size: 'about 2 GB',
    about: 'Better answers. Best on laptops with 8 GB of memory or more.',
  },
  light: {
    label: 'Light',
    f16: 'Llama-3.2-1B-Instruct-q4f16_1-MLC',
    f32: 'Llama-3.2-1B-Instruct-q4f32_1-MLC',
    size: 'about 0.9 GB',
    about: 'Faster and smaller, simpler answers. For older laptops.',
  },
};

export type AiStatus =
  | { kind: 'checking' }
  | { kind: 'unsupported'; reason: string }
  | { kind: 'idle'; downloaded: boolean }
  | { kind: 'loading'; progress: number; text: string }
  | { kind: 'ready' }
  | { kind: 'error'; message: string };

export interface GenerateOptions {
  onToken?: (textSoFar: string) => void;
  maxTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
}

interface Engine {
  generate(messages: ChatMessage[], opts: GenerateOptions): Promise<string>;
  stop(): void;
}

const KEY = 'recto.ai.model';
export const getModelChoice = (): AiModelChoice => (localStorage.getItem(KEY) === 'light' ? 'light' : 'standard');

let status: AiStatus = { kind: 'checking' };
const listeners = new Set<(s: AiStatus) => void>();
const set = (s: AiStatus) => {
  status = s;
  listeners.forEach((l) => l(s));
};
export const aiStatus = () => status;
export function onAiStatus(fn: (s: AiStatus) => void) {
  listeners.add(fn);
  fn(status);
  return () => void listeners.delete(fn);
}

let engine: Engine | null = null;
let f16 = false;
let checked: Promise<void> | null = null;
const fake = import.meta.env.MODE === 'e2e';

const modelId = (c: AiModelChoice) => (f16 ? MODELS[c].f16 : MODELS[c].f32);

/** Can this device run the model, and is it already downloaded? */
export function checkAi(): Promise<void> {
  checked ??= (async () => {
    if (fake) {
      set({ kind: 'idle', downloaded: localStorage.getItem('recto.ai.fake.downloaded') === '1' });
      return;
    }
    const gpu = (navigator as unknown as { gpu?: { requestAdapter(o?: object): Promise<{ features: Set<string> } | null> } }).gpu;
    if (!gpu) {
      set({ kind: 'unsupported', reason: 'This browser can’t use the graphics chip for AI (WebGPU). Use the latest Chrome or Edge.' });
      return;
    }
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null);
    if (!adapter) {
      set({ kind: 'unsupported', reason: 'No compatible graphics chip was found. Check that hardware acceleration is on in your browser settings.' });
      return;
    }
    f16 = adapter.features.has('shader-f16');
    const { hasModelInCache } = await import('@mlc-ai/web-llm');
    const downloaded = await hasModelInCache(modelId(getModelChoice())).catch(() => false);
    set({ kind: 'idle', downloaded });
  })();
  return checked;
}

export async function setModelChoice(c: AiModelChoice) {
  localStorage.setItem(KEY, c);
  engine = null;
  checked = null;
  await checkAi();
}

let loading: Promise<Engine> | null = null;

/** Download (first time) and start the model. */
export function loadAi(): Promise<Engine> {
  if (engine) return Promise.resolve(engine);
  loading ??= (async () => {
    await checkAi();
    if (status.kind === 'unsupported') throw new Error(status.reason);
    set({ kind: 'loading', progress: 0, text: 'Starting…' });
    try {
      engine = fake ? await fakeEngine((p) => set({ kind: 'loading', progress: p, text: 'Downloading' })) : await realEngine(modelId(getModelChoice()));
      if (fake) localStorage.setItem('recto.ai.fake.downloaded', '1');
      set({ kind: 'ready' });
      return engine;
    } catch (err) {
      const message = String((err as Error)?.message ?? err);
      set({
        kind: 'error',
        message: /memory|OOM|allocate/i.test(message)
          ? 'The model needs more graphics memory than this laptop has free. Try the Light model, or close other tabs.'
          : /fetch|network/i.test(message)
            ? 'The model couldn’t be downloaded. Check your internet connection and try again.'
            : message,
      });
      throw err;
    } finally {
      loading = null;
    }
  })();
  return loading;
}

async function realEngine(id: string): Promise<Engine> {
  const { CreateWebWorkerMLCEngine } = await import('@mlc-ai/web-llm');
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  const e = await CreateWebWorkerMLCEngine(worker, id, {
    initProgressCallback: (r) => set({ kind: 'loading', progress: r.progress, text: r.text }),
  });
  return {
    async generate(messages, opts) {
      const stream = await e.chat.completions.create({
        messages,
        stream: true,
        temperature: opts.temperature ?? 0.3,
        max_tokens: opts.maxTokens ?? 600,
      });
      let out = '';
      const onAbort = () => void e.interruptGenerate();
      opts.signal?.addEventListener('abort', onAbort);
      try {
        for await (const chunk of stream) {
          out += chunk.choices[0]?.delta?.content ?? '';
          opts.onToken?.(out);
        }
      } finally {
        opts.signal?.removeEventListener('abort', onAbort);
      }
      return out.trim();
    },
    stop: () => void e.interruptGenerate(),
  };
}

/** A stand-in model for automated browser tests (only in the e2e build). */
async function fakeEngine(progress: (p: number) => void): Promise<Engine> {
  for (let i = 1; i <= 4; i++) {
    progress(i / 4);
    await new Promise((r) => setTimeout(r, 60));
  }
  return {
    async generate(messages, opts) {
      const sys = messages[0].content;
      const user = messages[messages.length - 1].content;
      let out: string;
      if (sys.includes('flashcards')) out = 'Q: What does the text say first?\nA: ' + user.split(/\s+/).slice(0, 6).join(' ') + '\n\nQ: What is a key term?\nA: ' + (user.match(/\b\w{6,}\b/)?.[0] ?? 'none');
      else if (sys.includes('numbered sources')) out = `The book covers this directly [1]. More detail is given later [2]. A made-up source [9] is removed.`;
      else if (sys.includes('Key ideas')) out = 'This chapter introduces the topic.\n\nKey ideas:\n- First idea\n- Second idea';
      else if (sys.includes('bullet')) out = '- A point from this part\n- Another point';
      else if (sys.includes('returning')) out = 'You read about the opening ideas and stopped partway through the chapter.';
      else out = 'In plain words: ' + user.split('Selected text:')[1]?.slice(0, 80).trim();
      let shown = '';
      for (const word of out.split(/(\s+)/)) {
        if (opts.signal?.aborted) break;
        shown += word;
        opts.onToken?.(shown);
        await new Promise((r) => setTimeout(r, 4));
      }
      return shown.trim();
    },
    stop: () => undefined,
  };
}

/** Run one request at a time; the model can only think about one thing at once. */
let queue: Promise<unknown> = Promise.resolve();
export function generate(messages: ChatMessage[], opts: GenerateOptions = {}): Promise<string> {
  const run = queue.then(async () => {
    const e = await loadAi();
    if (opts.signal?.aborted) return '';
    return e.generate(messages, opts);
  });
  queue = run.catch(() => undefined);
  return run;
}

/** Remove the downloaded model to free up space. */
export async function deleteModel() {
  if (fake) {
    localStorage.removeItem('recto.ai.fake.downloaded');
  } else {
    const { deleteModelAllInfoInCache } = await import('@mlc-ai/web-llm');
    for (const c of Object.keys(MODELS) as AiModelChoice[]) {
      await deleteModelAllInfoInCache(MODELS[c].f16).catch(() => undefined);
      await deleteModelAllInfoInCache(MODELS[c].f32).catch(() => undefined);
    }
  }
  engine = null;
  checked = null;
  await checkAi();
}
