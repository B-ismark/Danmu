import { describe, it, expect } from 'vitest';
import { backlitCurtains, coveredShare, curtainGlow, hiddenWindows, MAX_GLOW } from '../lib/curtain-cover';
import { localToWorld } from '../lib/geometry';
import type { ScenePart } from '../lib/scene-spec';

const part = (id: string, shape: string, pos: [number, number, number], rot: number, dimMM: [number, number, number]) =>
  ({ id, shape, category: shape, label: id, pos, rot, dimMM }) as unknown as ScenePart;

// a 1.2 × 1.4 m window on a wall turned to `rot`, and a 1.5 m curtain hung in front of it as
// the seeder hangs one: along the window's own facing direction, wider than the glass
function pair(rot: number, ahead = 0.1, along = 0, cw = 1500, ch = 2200, cy = 1.3) {
  const win = part('w', 'window', [1, 1.3, 2], rot, [1200, 100, 1400]);
  const [ox, oz] = localToWorld(rot, along, ahead);
  const cur = part('c', 'curtain', [1 + ox, cy, 2 + oz], rot, [cw, 80, ch]);
  return { win, cur };
}

describe('curtain cover', () => {
  for (const rot of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    it(`a curtain hung in front hides the window on a wall turned ${rot.toFixed(2)}`, () => {
      const { win, cur } = pair(rot);
      expect(coveredShare(win, [cur])).toBe(1);
      expect([...hiddenWindows([win, cur])]).toEqual(['w']);
      expect([...backlitCurtains([win, cur])]).toEqual(['c']);
    });
  }
  it('behind the glass, across the room, or turned to another wall, it covers nothing', () => {
    for (const { win, cur } of [pair(0, -0.1), pair(0, 0.8), { ...pair(0), cur: { ...pair(0).cur, rot: Math.PI / 2 } }]) {
      expect(coveredShare(win, [cur])).toBe(0);
      expect(hiddenWindows([win, cur]).size).toBe(0);
      expect(backlitCurtains([win, cur]).size).toBe(0);
    }
  });
  it('an open curtain, gathered to the ends of its rod, neither hides the glass nor glows', () => {
    const { win, cur } = pair(0);
    const opened = { ...cur, curtainOpen: true } as ScenePart;
    expect(coveredShare(win, [opened])).toBe(0);
    expect(hiddenWindows([win, opened]).size).toBe(0);
    expect(backlitCurtains([win, opened]).size).toBe(0);
  });
  it('a curtain over half the window leaves it showing, but is still backlit', () => {
    const { win, cur } = pair(0, 0.1, 0.3, 600);
    expect(coveredShare(win, [cur])).toBeCloseTo(0.5, 1);
    expect(hiddenWindows([win, cur]).size).toBe(0);
    expect(backlitCurtains([win, cur]).size).toBe(1);
  });
  it('two curtains that overlap well hide it; two that only meet leave a sight line between', () => {
    const { win, cur: a } = pair(0, 0.1, -0.3, 1000);
    const b = { ...pair(0, 0.1, 0.3, 1000).cur, id: 'c2' };
    expect([...hiddenWindows([win, a, b])]).toEqual(['w']);
    const { cur: c } = pair(0, 0.1, -0.3, 600);
    const d = { ...pair(0, 0.1, 0.25, 700).cur, id: 'c2' };
    expect(coveredShare(win, [c, d])).toBe(1);
    expect(hiddenWindows([win, c, d]).size).toBe(0);
  });
  it('a curtain no wider than the glass leaves its edges in view from the side', () => {
    // 60 mm of air behind it: at 60° from straight on, ~100 mm of glass shows past each edge
    const { win, cur } = pair(0, 0.1, 0, 1200);
    expect(coveredShare(win, [cur])).toBe(1);
    expect(hiddenWindows([win, cur]).size).toBe(0);
    // reaching ~104 mm past each edge, it does hide it; ~90 mm does not
    expect(hiddenWindows([win, pair(0, 0.1, 0, 1420).cur]).size).toBe(1);
    expect(hiddenWindows([win, pair(0, 0.1, 0, 1380).cur]).size).toBe(0);
  });
  it('a curtain hung well out from the glass is backlit but hides nothing', () => {
    const { win, cur } = pair(0, 0.3, 0, 2400, 3000);
    expect(coveredShare(win, [cur])).toBe(1);
    expect(hiddenWindows([win, cur]).size).toBe(0);
    expect(backlitCurtains([win, cur]).size).toBe(1);
  });
  it('one sample short of the whole face is not hidden', () => {
    // 10 mm of air behind it, its sight-line edge stopping 20 mm short of the glass's left side
    const m = 0.01 * Math.tan(Math.PI / 3);
    const { win, cur } = pair(0, 0.05, -0.58 + 0.75 - m, 1500);
    expect(coveredShare(win, [cur])).toBeGreaterThan(0.97);
    expect(hiddenWindows([win, cur]).size).toBe(0);
  });
  it('a short curtain that stops above the sill leaves the bottom of the glass showing', () => {
    const { win, cur } = pair(0, 0.1, 0, 1200, 1000, 1.6);
    // it reaches down to 1.1 m of a window running 0.6 to 2.0 m
    expect(coveredShare(win, [cur])).toBeCloseTo(0.9 / 1.4, 1);
    expect(hiddenWindows([win, cur]).size).toBe(0);
  });
  it('one open corner of glass, 5 mm square, keeps the window drawn as glass', () => {
    // 10 mm of air behind each curtain, so each covers its rectangle less the sight line
    const m = 0.01 * Math.tan(Math.PI / 3);
    // A: the full width, its covered edge stopping 5 mm above the sill (0.6 m)
    const { win, cur: a } = pair(0, 0.05, 0, 1500, 2400, 0.605 - m + 1.2);
    // B: across the sill, its covered edge stopping 5 mm short of the glass's left side
    const b = { ...pair(0, 0.05, -0.595 + 0.6 - m, 1200, 400, 0.6).cur, id: 'c2' };
    expect(coveredShare(win, [a, b], true)).toBeGreaterThan(0.99);
    expect(coveredShare(win, [a, b], true)).toBeLessThan(1);
    expect(hiddenWindows([win, a, b]).size).toBe(0);
    // and closing that corner hides it
    const c = { ...pair(0, 0.05, 0, 1500, 400, 0.6).cur, id: 'c3' };
    expect([...hiddenWindows([win, a, c])]).toEqual(['w']);
  });
  it('no curtains: nothing hidden', () => {
    expect(hiddenWindows([pair(0).win]).size).toBe(0);
  });
});

describe('curtainGlow', () => {
  it('only with a window behind it and the sun up, rising with the sun to a cap', () => {
    expect(curtainGlow(false, 40)).toBe(0);
    expect(curtainGlow(true, -5)).toBe(0);
    expect(curtainGlow(true, 0)).toBe(0);
    expect(curtainGlow(true, 10)).toBeGreaterThan(0);
    expect(curtainGlow(true, 10)).toBeLessThan(curtainGlow(true, 20));
    expect(curtainGlow(true, 60)).toBe(MAX_GLOW);
  });
});
