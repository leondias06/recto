const s = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };

export const Icon = {
  back: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" {...s} /></svg>
  ),
  menu: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h10" {...s} /></svg>
  ),
  close: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" {...s} /></svg>
  ),
  plus: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" {...s} strokeWidth={2.4} /></svg>
  ),
  upload: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4M7 9l5-5 5 5M5 20h14" {...s} /></svg>
  ),
  search: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5L20 20" {...s} /></svg>
  ),
  notebook: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h11a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H6zM6 3v18M9.5 8h5M9.5 12h5" {...s} /></svg>
  ),
  ribbon: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h10v18l-5-4-5 4z" {...s} /></svg>
  ),
  note: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h14v11l-5 5H5zM14 20v-5h5" {...s} /></svg>
  ),
  copy: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 9h10v11H9zM5 15V4h10" {...s} /></svg>
  ),
  download: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14" {...s} /></svg>
  ),
  sparkle: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.7 1.8 1.8.7-1.8.7L19 21l-.7-1.8-1.8-.7 1.8-.7z" {...s} /></svg>
  ),
  play: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" {...s} fill="currentColor" /></svg>
  ),
  pause: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14M16 5v14" {...s} strokeWidth={3} /></svg>
  ),
  listen: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 14v-2a8 8 0 0 1 16 0v2M4 14h3v6H5a1 1 0 0 1-1-1zM20 14h-3v6h2a1 1 0 0 0 1-1z" {...s} /></svg>
  ),
  focus: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V5h4M20 9V5h-4M4 15v4h4M20 15v4h-4M9 12h6" {...s} /></svg>
  ),
  map: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" {...s} /></svg>
  ),
  chart: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 20V10M12 20V4M19 20v-7" {...s} strokeWidth={2.4} /></svg>
  ),
  install: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v12M7 11l5 5 5-5M5 20h14" {...s} /></svg>
  ),
  trash: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" {...s} /></svg>
  ),
  cloud: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 18a5 5 0 01-.6-9.96A6 6 0 0118 9a4.5 4.5 0 01-1 9z" {...s} /></svg>
  ),
  full: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9V5a2 2 0 012-2h4M15 3h4a2 2 0 012 2v4M21 15v4a2 2 0 01-2 2h-4M9 21H5a2 2 0 01-2-2v-4" {...s} /></svg>
  ),
  minus: () => (
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14" {...s} /></svg>
  ),
};

export function Logo({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <path d="M8 14c8-4 16-4 24 2v36c-8-6-16-6-24-2z" fill="none" stroke="var(--accent)" strokeWidth="3.5" strokeLinejoin="round" />
      <path d="M56 14c-8-4-16-4-24 2v36c8-6 16-6 24-2z" fill="none" stroke="var(--accent)" strokeWidth="3.5" strokeLinejoin="round" />
      <path d="M44 12v18l4-3 4 3V12z" fill="var(--ribbon)" />
    </svg>
  );
}
