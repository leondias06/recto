/** A single run of text as it sits on a PDF page, in PDF units (origin bottom-left). */
export interface TextFragment {
  text: string;
  x: number;
  /** Baseline y, measured from the bottom of the page. */
  y: number;
  width: number;
  fontSize: number;
  bold: boolean;
}

export interface PageText {
  /** 1-based page number in the original PDF. */
  page: number;
  width: number;
  height: number;
  fragments: TextFragment[];
  /** True when the text came from OCR rather than the PDF's own text layer. */
  ocr?: boolean;
}

export type BlockKind = 'h1' | 'h2' | 'h3' | 'p';

export interface Block {
  /** Stable id, used to save your place and, later, to cite pages in AI answers. */
  id: string;
  kind: BlockKind;
  text: string;
  /** 1-based page in the original PDF where this block starts. */
  page: number;
  /** Index into Book.chapters. */
  chapter: number;
  words: number;
}

export interface Chapter {
  title: string;
  /** Index of the chapter's first block. */
  start: number;
  words: number;
}

export interface Book {
  /** SHA-256 of the original PDF, so the same file is never imported twice. */
  id: string;
  title: string;
  pageCount: number;
  blocks: Block[];
  chapters: Chapter[];
  /** True when the PDF had no usable outline and Recto made the contents itself. */
  contentsGenerated: boolean;
  totalWords: number;
  ocrPages: number;
  createdAt: number;
  fileSize: number;
  /** A small JPEG of the PDF's first page (data URL), shown as the cover on the shelf. */
  cover?: string;
}

export interface ReadingPosition {
  bookId: string;
  blockId: string;
  /** Character offset inside the block. */
  offset: number;
  /** 1-based PDF page you were on in the original-pages view. */
  page?: number;
  /** The pages covered in your most recent reading session, for "recap what I read". */
  session?: { from: number; to: number };
  /** Every page you've spent a few seconds on, as ranges like "1-5,8" (see book/visited.ts). */
  visited?: string;
  /** 0..1 through the whole book, by words. */
  percent: number;
  updatedAt: number;
  lastOpenedAt: number;
  /** Measured reading speed in words per minute (smoothed). */
  wpm: number;
  minutesRead: number;
}

export type HighlightKind = 'key' | 'quote' | 'question' | 'remember';

/** A highlight (with an optional note) or a favourite page. */
export interface Annotation {
  id: string;
  bookId: string;
  type: 'highlight' | 'favourite';
  /** 1-based PDF page. */
  page: number;
  kind?: HighlightKind;
  /** The words that were highlighted. */
  text?: string;
  note?: string;
  /** Highlight boxes as fractions of the page: [left, top, width, height], top-left origin. */
  rects?: [number, number, number, number][];
  createdAt: number;
  updatedAt: number;
  /** Removed: kept as a marker so the removal syncs to other devices. */
  deleted?: boolean;
}
