/** Reading preferences, kept on this device. */
export type Theme = 'paper' | 'sepia' | 'night' | 'contrast';
export type PageMode = 'auto' | 'single' | 'spread';
/** original: the PDF's real pages, exactly as printed. reflow: the text re-set as a book. */
export type Layout = 'original' | 'reflow';

export interface Prefs {
  theme: Theme;
  font: 'literata' | 'atkinson' | 'lexend' | 'georgia';
  size: number;
  leading: number;
  pageMode: PageMode;
  dailyGoal: number;
  layout: Layout;
  /** In the Night theme, turn white pages dark (pictures are colour-inverted too). */
  darkPages: boolean;
  /** In focus mode, a band that follows the pointer and dims the lines above and below. */
  ruler: boolean;
}

export const FONTS: Record<Prefs['font'], { label: string; css: string }> = {
  literata: { label: 'Literata', css: "Literata, Georgia, serif" },
  georgia: { label: 'Georgia', css: "Georgia, 'Times New Roman', serif" },
  atkinson: { label: 'Atkinson Hyperlegible', css: "'Atkinson Hyperlegible', Verdana, sans-serif" },
  lexend: { label: 'Lexend', css: "Lexend, Inter, sans-serif" },
};

export const THEMES: { id: Theme; label: string; page: string; ink: string }[] = [
  { id: 'paper', label: 'Paper', page: '#FBF8F1', ink: '#1F1B16' },
  { id: 'sepia', label: 'Sepia', page: '#EFE2CA', ink: '#3B2F22' },
  { id: 'night', label: 'Night', page: '#16181B', ink: '#D9D4CA' },
  { id: 'contrast', label: 'High contrast', page: '#FFFFFF', ink: '#000000' },
];

const KEY = 'recto.prefs';
export const DEFAULT_PREFS: Prefs = { theme: 'paper', font: 'literata', size: 19, leading: 1.6, pageMode: 'auto', dailyGoal: 30, layout: 'original', darkPages: false, ruler: true };

export function loadPrefs(): Prefs {
  try {
    return { ...DEFAULT_PREFS, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs>) };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function savePrefs(p: Prefs) {
  localStorage.setItem(KEY, JSON.stringify(p));
}

/** Minutes read per day, for the goal ring and week chart. */
const DAILY = 'recto.daily';
export function dayKey(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function loadDaily(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(DAILY) ?? '{}') as Record<string, number>;
  } catch {
    return {};
  }
}
export function addMinutes(min: number) {
  const d = loadDaily();
  const k = dayKey();
  d[k] = (d[k] ?? 0) + min;
  localStorage.setItem(DAILY, JSON.stringify(d));
}
export function streak(daily: Record<string, number>, today = new Date()): number {
  let n = 0;
  const d = new Date(today);
  if (!(daily[dayKey(d)] > 0)) d.setDate(d.getDate() - 1);
  while (daily[dayKey(d)] > 0) {
    n++;
    d.setDate(d.getDate() - 1);
  }
  return n;
}

/** The longest run of days in a row with some reading. */
export function bestStreak(daily: Record<string, number>): number {
  const days = Object.keys(daily)
    .filter((k) => daily[k] > 0)
    .sort();
  let best = 0;
  let run = 0;
  let prev: Date | null = null;
  for (const k of days) {
    const [y, m, d] = k.split('-').map(Number);
    const day = new Date(y, m - 1, d);
    if (prev) {
      const next = new Date(prev);
      next.setDate(next.getDate() + 1);
      run = dayKey(next) === dayKey(day) ? run + 1 : 1;
    } else run = 1;
    best = Math.max(best, run);
    prev = day;
  }
  return best;
}
