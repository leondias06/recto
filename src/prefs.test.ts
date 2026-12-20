import { describe, expect, it } from 'vitest';
import { bestStreak, streak } from './prefs';

describe('reading streaks', () => {
  it('finds the longest run of days, across month ends', () => {
    const d = { '2026-11-29': 5, '2026-11-30': 3, '2026-12-01': 9, '2026-12-03': 4, '2026-12-04': 0, '2026-12-10': 2 };
    expect(bestStreak(d)).toBe(3);
    expect(bestStreak({})).toBe(0);
  });
  it('counts the current streak even before you read today', () => {
    const d = { '2026-12-18': 5, '2026-12-19': 3 };
    expect(streak(d, new Date(2026, 11, 20))).toBe(2);
    expect(streak({ ...d, '2026-12-20': 1 }, new Date(2026, 11, 20))).toBe(3);
  });
});
