import { describe, it, expect } from 'vitest';
import { signed, toneLightness } from '../lib/vary';

describe('signed — a stable draw in [-1, 1)', () => {
  it('is stable, bounded, and differs by salt', () => {
    expect(signed('a', 'x')).toBe(signed('a', 'x'));
    expect(signed('a', 'x')).not.toBe(signed('a', 'y'));
    for (let i = 0; i < 500; i++) {
      const v = signed(`id${i}`, 's');
      expect(v).toBeGreaterThanOrEqual(-1);
      expect(v).toBeLessThan(1);
    }
  });
});

describe('toneLightness — the unused high part of a tone index varies the shade', () => {
  it('spans exactly ±pct in even steps and keeps the palette pick independent', () => {
    const count = 8;
    const seen = new Set<number>();
    for (let tone = 0; tone < 64; tone++) seen.add(toneLightness(tone, count, 6));
    expect([...seen].sort((a, b) => a - b)).toEqual([-6, -3, 0, 3, 6]);
    // Tones that pick the same palette entry are not all one shade.
    const same = [3, 11, 19, 27, 35].map((t) => toneLightness(t, count, 6));
    expect(new Set(same).size).toBe(5);
  });

  it('is zero with one step', () => {
    expect(toneLightness(40, 8, 6, 1)).toBe(0);
  });
});
