import { describe, expect, it } from 'vitest';
import { decodePages, encodePages, unionPages } from './visited';

describe('visited pages', () => {
  it('stores pages as short ranges', () => {
    expect(encodePages([5, 1, 2, 3, 8, 10, 11, 12, 3])).toBe('1-3,5,8,10-12');
    expect([...decodePages('1-3,5')]).toEqual([1, 2, 3, 5]);
    expect(encodePages([])).toBe('');
  });
  it('combines two devices', () => {
    expect(unionPages('1-4,9', '3-6,20')).toBe('1-6,9,20');
    expect(unionPages(undefined, '2')).toBe('2');
  });
});
