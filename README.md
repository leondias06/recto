# Recto

**Every PDF, read like a book.**

Recto turns long, messy PDFs (textbooks, reports, manuals, papers) into clean, book-style pages that always remember exactly where you left off.

> Status: in design. Phase 1 (the book view) is next.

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
| 2. Reading tools | Highlights, notes, favourites, bookmark ribbon, search, contents, notebook export |
| 3. AI study tools | Explain this, chapter summaries, session recaps, ask the book, flashcards |
| 4. Focus and listening | Focus mode, read aloud, reading map, original page view, stats |

## Tech (planned)

Web app (TypeScript), PDF.js and Tesseract.js for reading PDFs in the browser, Supabase for sync, Cloudflare Pages for hosting, WebLLM for private on-device AI. Runs on free tiers.

## Design

Plan and screen designs are described in [`docs`](docs).

## Licence

MIT
