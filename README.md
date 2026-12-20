# Recto

**Every PDF, read like a book.**

Recto turns long, messy PDFs (textbooks, reports, manuals, papers) into clean, book-style pages that always remember exactly where you left off.

**[Open Recto in your browser](https://leondias06.github.io/recto/)** · install it as an app from there, no download needed.

![CI](https://github.com/leondias06/recto/actions/workflows/ci.yml/badge.svg)

## Why

Long PDFs are hard to read on a screen. Tiny print, two columns, sideways pages and repeated headers break your focus, and with hundreds of pages it is easy to lose your place. Printed books solved this centuries ago: a cover, facing pages, a ribbon in the page you stopped on. Recto brings that to any PDF, and adds the study tools a paper book can't have.

## Features

**The book**
- **Original pages, exactly as printed**, shown as a real book: the cover on its own, then two facing pages with a soft spine, sharp at any screen density, with selectable text and working links
- Real covers on your shelf, taken from the PDF's first page
- **Never lose your place**: every page turn is saved, and a Welcome back card shows where you stopped, how far through you are and the time left
- A **Text only** view as well, which re-lays out the text with your choice of font, size and spacing
- Scanned pages are read with OCR in the browser

**Reading tools**
- **Highlights** right on the page as Key idea, Quote, Question or Remember, with notes; selections snap to whole words
- **Favourite pages** with a red bookmark ribbon
- **Search** the whole book (Ctrl+F) with matches marked on the page
- **Notebook** of every highlight, note and favourite, grouped by chapter, with Markdown export

**Private AI, on your laptop**
- **Ask the book** anything and get an answer with page citations you can click
- **Explain this**: select any passage for a plain-words explanation
- **Chapter summaries**, **flashcards** made from the chapter, and a **recap** of your last session when you come back
- Runs fully on your device with [WebLLM](https://github.com/mlc-ai/web-llm) (Qwen2.5 3B or Llama 3.2 1B). Your PDFs never leave your computer. See [`docs/ai-plan.md`](docs/ai-plan.md)

**Focus and listening**
- **Focus mode** (press F): everything but the pages fades away, with an optional **reading ruler** that follows your pointer
- **Read aloud** with your system's voices, sentence by sentence, turning the pages for you, at 0.8× to 1.8×
- **Reading map**: every page of the book as a grid, by chapter, showing what you've read, where you are, and your highlights and favourites
- **Stats**: total reading time, streaks, pages read, highlights and a 30-day chart, plus a daily goal on the shelf

**Your data**
- Everything is stored on your device. Optional sync between devices is **end-to-end encrypted** with your passphrase (AES-256-GCM): the server only ever sees scrambled files
- **Installable app** that opens and works offline, and on Windows can open PDFs straight from File Explorer (Open with > Recto)

## Install it

1. Open https://leondias06.github.io/recto/ in Chrome or Edge.
2. Click **Install app** in the top bar (or the install icon in the address bar).
3. Recto opens in its own window, gets a Start menu entry, and works without internet.

See the [changelog](CHANGELOG.md) for what is in each release.

## Keyboard

| Key | Does |
| --- | --- |
| ← → / Page Up, Page Down / Space | Turn the page |
| Home, End | First or last page |
| Ctrl+F | Search the book |
| F | Focus mode (Esc to leave) |

## Run it yourself

```bash
npm install
npm run dev       # http://localhost:5173
npm test          # unit tests
npm run build     # production build in dist/
```

On Windows PowerShell, use `npm.cmd` instead of `npm` if scripts are blocked.

The live site is deployed to GitHub Pages by [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) on every push to `main`.

To turn on sync, create a free [Supabase](https://supabase.com) project, run [`docs/supabase-setup.sql`](docs/supabase-setup.sql) in its SQL editor, then paste the project URL and anon key into Recto's Settings (or copy `.env.example` to `.env.local`).

## Tech

React and TypeScript (Vite), PDF.js and Tesseract.js for reading PDFs in the browser, IndexedDB for local storage, Web Crypto for encryption, Supabase Storage for sync, WebLLM (WebGPU) for on-device AI, a service worker and web app manifest for the installable offline app, and GitHub Pages for hosting. Everything runs on free tiers.

## Design

Plan, design notes and setup guides are in [`docs`](docs).

## Licence

MIT
