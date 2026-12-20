/** Pages you've looked at, stored compactly as ranges like "1-5,8,10-12". */
export function decodePages(s?: string): Set<number> {
  const out = new Set<number>();
  if (!s) return out;
  for (const part of s.split(',')) {
    const [a, b] = part.split('-').map(Number);
    if (!a) continue;
    for (let n = a; n <= (b || a) && n - a < 100000; n++) out.add(n);
  }
  return out;
}

export function encodePages(pages: Iterable<number>): string {
  const sorted = [...new Set(pages)].filter((n) => n > 0).sort((x, y) => x - y);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const start = sorted[i];
    while (i + 1 < sorted.length && sorted[i + 1] === sorted[i] + 1) i++;
    parts.push(start === sorted[i] ? `${start}` : `${start}-${sorted[i]}`);
  }
  return parts.join(',');
}

export function unionPages(a?: string, b?: string): string {
  const s = decodePages(a);
  for (const n of decodePages(b)) s.add(n);
  return encodePages(s);
}
