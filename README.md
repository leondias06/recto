# Recto

**Every PDF, read like a book.**

Recto turns long, messy PDFs (textbooks, reports, manuals, papers) into clean, book-style pages that always remember exactly where you left off.

> Status: Phase 1 (the book view, saved place and encrypted sync) is built. Phase 2 (reading tools) is next.

![CI](https://github.com/leondias06/recto/actions/workflows/ci.yml/badge.svg)

## Why

Long PDFs are hard to read on a screen. Tiny print, two columns, sideways pages and repeated headers break your focus, and with hundreds of pages it is easy to lose your place. Printed books solved this centuries ago: comfortable line width, generous margins, and a page you can feel yourself moving through. Recto brings that to any PDF.

## Features (planned)

- **Book view**: any PDF re-laid out as single pages or a two-page spread, with page turns, chapters and a drop cap
- **Never lose your place**: saves the exact line; a "Welcome back" card shows chapter, % done and time left
- **Highlights you can name**: Key idea, Quote, Question, Remember, plus notes and favourite pages
- **Reading map**: see which sections you've read, skimmed or not opened
- **Original page side by side**: tap any paragraph to see it on the real PDF page
- **Focus mode and read aloud**
- **Private AI**: explain a passage, summarise a chapter, recap your last session, all running in your browser
- **Sync** between your devices

## Roadmap

| Phase | What ships |
| --- | --- |
| 1. The book | Upload and convert, book pages and themes, sync, auto-saved place, Welcome back |
| 2. Reading tools ✓ | Highlights, notes, favourites, bookmark ribbon, search, contents, notebook export |
| 3. AI study tools | Explain this, chapter summaries, session recaps, ask the book, flashcards |
| 4. Focus and listening | Focus mode, read aloud, reading map, original page view, stats |

## What works today

- **Original pages, exactly as printed**, shown as a real book: the cover on its own, then two facing pages with a soft spine, sharp at any screen density, with selectable text and working links (a clickable contents page jumps to the chapter)
- Real covers on your shelf, taken from the PDF's first page
- **Highlights** right on the page as Key idea, Quote, Question or Remember, with notes; selections snap to whole words
- **Favourite pages** with a red bookmark ribbon
- **Search** the whole book (Ctrl+F) with matches marked on the page
- **Notebook** of every highlight, note and favourite, grouped by chapter, with Markdown export
- Highlights, notes and favourites sync between devices, end-to-end encrypted
- A **Text only** view as well: running headers, page numbers and two-column layouts are cleaned up, paragraphs and hyphenated words are rejoined, and chapters come from the PDF outline or its headings
- Scanned pages are read with OCR in the browser
- Book pages with single page or two-page spreads, four themes, four fonts, adjustable size and spacing
- Your exact place is saved (down to the word), and a Welcome back card shows where you stopped after a break
- Daily reading goal, streak and a weekly chart
- Optional sync between devices, **end-to-end encrypted** with your passphrase (AES-256-GCM); the server only ever sees scrambled files

## Run it

```bash
npm install
npm run dev       # http://localhost:5173
npm test          # unit tests
npm run build     # production build in dist/
```

To turn on sync, create a free [Supabase](https://supabase.com) project, run [`docs/supabase-setup.sql`](docs/supabase-setup.sql) in its SQL editor, then paste the project URL and anon key into Recto's Settings (or copy `.env.example` to `.env.local`).

## Tech

React and TypeScript (Vite), PDF.js and Tesseract.js for reading PDFs in the browser, IndexedDB for local storage, Web Crypto for encryption, Supabase Storage for sync, Cloudflare Pages for hosting. AI (Phase 3) runs on-device with WebLLM, see [`docs/ai-plan.md`](docs/ai-plan.md). Everything runs on free tiers.

## Design

Plan, design notes and setup guides are in [`docs`](docs).

## Licence

MIT
