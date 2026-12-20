/** A cloth-bound style cover, coloured from the book's id so every book looks different but stays the same. */
const CLOTHS = [
  { bg: '#24403E', ink: '#F2EBDD' },
  { bg: '#7A2E2A', ink: '#F6E7DA' },
  { bg: '#2E3F63', ink: '#E7ECF6' },
  { bg: '#5D6B3A', ink: '#F1F2E6' },
  { bg: '#C9B48A', ink: '#2A2117' },
  { bg: '#4B3A5E', ink: '#EFE8F6' },
  { bg: '#8A5A2B', ink: '#FBF0E2' },
  { bg: '#D9D2C3', ink: '#1F1B16' },
];

export function Cover({ id, title, pages, ribbon, large, image }: { id: string; title: string; pages: number; ribbon?: boolean; large?: boolean; image?: string }) {
  if (image) {
    // The book's real cover: a picture of the PDF's first page, at its true shape.
    return (
      <div className="cover real" style={{ width: large ? 168 : undefined, flex: large ? 'none' : undefined }} aria-hidden="true">
        <img src={image} alt="" draggable={false} />
        {ribbon && <div className="ribbon" />}
      </div>
    );
  }
  const c = CLOTHS[parseInt(id.slice(0, 6), 16) % CLOTHS.length];
  // Shrink the title so the longest word fits on one line instead of breaking mid-word.
  const longest = Math.max(1, ...title.split(/\s+/).map((w) => w.length));
  const base = large ? 20 : 15;
  const room = large ? 140 : 118;
  const fontSize = Math.max(10, Math.min(base, room / (longest * 0.62)));
  return (
    <div className="cover" style={{ background: c.bg, color: c.ink, width: large ? 168 : undefined, flex: large ? 'none' : undefined }} aria-hidden="true">
      <div className="ct" style={{ fontSize }}>
        {title}
      </div>
      <div className="cp">{pages.toLocaleString()} pages</div>
      {ribbon && <div className="ribbon" />}
    </div>
  );
}
