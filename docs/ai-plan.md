# AI in Recto (Phase 3 design)

Recto's PDFs are often private work documents, so the AI is designed **private first**:
by default nothing you read is ever sent to a server. This document is the plan the
Phase 3 build will follow.

## Principles

1. **Private by default.** The default model runs inside your browser (WebLLM on WebGPU).
   Text never leaves the device.
2. **Grounded, never guessing.** Every answer is built from passages of *your* book and
   cites them with page numbers you can tap. If the book does not say it, Recto says so.
3. **Cloud is opt-in, per book.** A cloud model (for example the Gemini free tier) can be
   switched on only for books you mark as public, with a clear warning that free-tier
   inputs may be used by the provider.
4. **Fast enough to feel instant.** Small model, short focused context, streaming output,
   and answers cached (encrypted) so you never pay twice for the same question.
5. **Honest about the device.** If WebGPU or memory is missing, Recto explains why and
   offers the smaller model, rather than failing silently.

## Features

| Feature | What it does | Context it uses |
| --- | --- | --- |
| Explain this | Select a passage, get a plain-language explanation | The selection plus the paragraphs around it |
| Summarise chapter | A short summary with key ideas and page citations | The chapter, summarised section by section, then combined |
| Session recap | "Last time you read about..." on the Welcome back card | Blocks read in your last session |
| Ask the book | Ask any question about the whole book | Top passages found by search (below) |
| Flashcards | Question and answer cards from a chapter or your highlights | Chapter text and highlights |

## How it works

```
PDF -> blocks (Phase 1 layout) -> chunks (~300 words, keeps headings) -> embeddings (on device)
                                                     |
question -> embedding -> hybrid search (vector + keyword) -> top 6 chunks -> prompt -> local LLM
                                                                                    |
                                              answer with [p. 42] citations <- verify citations
```

- **Chunking**: built from Phase 1 blocks so every chunk knows its chapter, block id and
  PDF page. Citations jump straight to the exact spot in the book view.
- **Embeddings**: a small sentence-embedding model (for example `bge-small` or
  `all-MiniLM-L6-v2` via Transformers.js) runs once per book in a Web Worker, in the
  background, and is stored encrypted in IndexedDB. A 1,000-page book is roughly 2,000 chunks.
- **Hybrid search**: vector similarity plus keyword (BM25) scores, merged, so exact terms
  like part numbers and names are not lost.
- **Prompting**: a fixed system prompt tells the model to answer only from the given
  passages and to cite pages. Passages are numbered; the model cites numbers, which Recto
  maps back to pages.
- **Citation check**: after the answer is written, Recto checks each cited passage
  actually exists and drops any citation that does not; uncited claims are flagged.
- **Long chapters**: summaries use map-reduce (summarise sections, then summarise the
  summaries) so they fit a small model's context window.

## Models

| Option | Where it runs | Notes |
| --- | --- | --- |
| Default: a ~3B instruct model (4-bit) | Browser, WebGPU | One-time download (~2 GB), cached. Works offline. |
| Light: a ~1B model | Browser, WebGPU | For laptops with less memory. Faster, simpler answers. |
| Cloud (opt-in, public books only) | Provider API, free tier | Better on very long or tricky questions. Never default. |

The exact models are chosen at build time after testing quality and speed on Leon's
laptop, since browser models improve quickly.

## Privacy and sync

- Embeddings, summaries and cached answers are encrypted with the same vault key as the
  books (AES-256-GCM) before they sync.
- The model download comes from a public model host; only the model files are fetched,
  nothing about your books is sent.
- Settings show a clear "AI is running on this device" badge, or a warning badge when
  a cloud model is on for that book.

## How we check it is good

- A small test set of real questions per sample book, with the expected pages.
- Retrieval check: is the right page in the top 6 results?
- Answer check: does every citation point to a passage that supports it?
- Speed targets: first words in under 2 seconds on a warm model; Explain this in under 5 seconds.
