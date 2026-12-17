import { describe, it, expect } from 'vitest';
import { BEAM_MAX_M, beamDirection, beamPoint, billow, CURTAIN_LIFT_RAD, curtainLift, exitDistance, flicker, flutterFor, gust, moteAt, moteSeeds, swayFor, type BeamWindow } from '../lib/ambient';

describe('flicker — a candle flame stays in range and is its own', () => {
  it('is bounded in [0, 1] and actually moves', () => {
    for (const seed of [0, 0.13, 0.5, 0.999]) {
      let lo = Infinity;
      let hi = -Infinity;
      for (let t = 0; t < 60; t += 0.01) {
        const v = flicker(t, seed);
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
      expect(lo).toBeGreaterThanOrEqual(0);
      expect(hi).toBeLessThanOrEqual(1);
      // A flicker that barely moves is a still flame; the range is a property, not a floor.
      expect(hi - lo).toBeGreaterThan(0.6);
    }
  });

  it('is deterministic, and two seeds are not in step', () => {
    expect(flicker(3.21, 0.4)).toBe(flicker(3.21, 0.4));
    let differ = 0;
    for (let t = 0; t < 10; t += 0.1) if (Math.abs(flicker(t, 0.1) - flicker(t, 0.6)) > 0.05) differ++;
    expect(differ).toBeGreaterThan(50);
  });
});

describe('swayFor — plants do not sway in lockstep', () => {
  it('maps the seed to a full turn of phase and a speed band', () => {
    expect(swayFor(0)).toEqual({ phase: 0, speed: 0.8 });
    expect(swayFor(0.5).phase).toBeCloseTo(Math.PI, 12);
    expect(swayFor(0.5).speed).toBeCloseTo(0.925, 12);
    expect(swayFor(0.9999).speed).toBeLessThan(1.05);
  });
});

describe('gust and billow — the room breathes, and a curtain never swings into the glass', () => {
  it('gust is in [0, 1], mostly lull, and actually swells', () => {
    let lo = Infinity, hi = -Infinity, calm = 0, n = 0;
    for (let t = 0; t < 600; t += 0.1, n++) {
      const g = gust(t, 0.3);
      lo = Math.min(lo, g); hi = Math.max(hi, g);
      if (g < 0.25) calm++;
    }
    expect(lo).toBeGreaterThanOrEqual(0);
    expect(hi).toBeLessThanOrEqual(1);
    expect(hi).toBeGreaterThan(0.85);
    expect(lo).toBeLessThan(0.05);
    // Squared toward lulls: more time still than not.
    expect(calm / n).toBeGreaterThan(0.4);
  });
  it('two seeds are not in step', () => {
    let diff = 0;
    for (let t = 0; t < 60; t += 0.5) diff += Math.abs(gust(t, 0.1) - gust(t, 0.6));
    expect(diff / 120).toBeGreaterThan(0.1);
  });
  it('billow is one-sided and rides the gust', () => {
    let hi = 0;
    for (let t = 0; t < 600; t += 0.05) {
      const b = billow(t, 0.42);
      expect(b).toBeGreaterThanOrEqual(0);
      expect(b).toBeLessThanOrEqual(gust(t, 0.42) + 1e-12);
      hi = Math.max(hi, b);
    }
    expect(hi).toBeGreaterThan(0.7);
  });
  it('flutter is faster and smaller than sway', () => {
    for (const seed of [0, 0.5, 0.99]) {
      const f = flutterFor(seed);
      expect(f.speed).toBeGreaterThan(swayFor(seed).speed * 2);
      expect(f.amp).toBeLessThan(0.04);
      expect(f.amp).toBeGreaterThan(0);
    }
    expect(flutterFor(0.2).speed).not.toBe(flutterFor(0.7).speed);
  });
});

describe('sunbeam — dust only where light comes in, and only in the beam', () => {
  // A window on the north wall (z = -2), facing the room (+Z), 1.2 × 1.2 m, centre 1.5 m up.
  const win: BeamWindow = { pos: [0, 1.5, -2], rot: 0, w: 1.2, h: 1.2 };
  const norm = (v: number[]) => { const l = Math.hypot(...v); return v.map((x) => x / l) as [number, number, number]; };
  const sunNorth = norm([0, 1, -1]); // sun high in the north: shines in through it
  it('needs the sun above the horizon and outside this wall', () => {
    expect(beamDirection(win, sunNorth)).not.toBeNull();
    expect(beamDirection(win, norm([0, 1, 1]))).toBeNull(); // behind the wall
    expect(beamDirection(win, norm([0, -0.2, -1]))).toBeNull(); // below the horizon
    expect(beamDirection(win, norm([1, 1, -0.02]))).toBeNull(); // grazing
    const L = beamDirection(win, sunNorth)!;
    expect(L[2]).toBeGreaterThan(0); // travels into the room
    expect(L[1]).toBeLessThan(0); // and down
  });
  it('starts on the glass, inside the opening, and ends on the floor or at the cap', () => {
    const L = beamDirection(win, sunNorth)!;
    for (const [a, b] of [[0, 0], [1, 1], [0.5, 0.5], [0.2, 0.9]]) {
      const p0 = beamPoint(win, L, a, b, 0);
      expect(p0[2]).toBeCloseTo(-2, 9);
      expect(p0[0]).toBeCloseTo((a - 0.5) * 1.2, 9);
      expect(p0[1]).toBeCloseTo(1.5 + (b - 0.5) * 1.2, 9);
      const p1 = beamPoint(win, L, a, b, 1);
      const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]);
      expect(len).toBeLessThanOrEqual(BEAM_MAX_M + 1e-9);
      // 45° down from at most 2.1 m: it meets the floor before the cap.
      expect(p1[1]).toBeCloseTo(0, 9);
    }
    // A low sun runs out at the cap, still above the floor.
    const low = beamDirection(win, norm([0, 0.1, -1]))!;
    const p1 = beamPoint(win, low, 0.5, 0.5, 1);
    expect(p1[1]).toBeGreaterThan(0);
    expect(Math.hypot(p1[0], p1[1] - 1.5, p1[2] + 2)).toBeCloseTo(BEAM_MAX_M, 9);
  });
  it('turns with the window (three.js rotation convention)', () => {
    // East wall, facing -X into the room: rot = -π/2, front = (sin, cos) = (-1, 0).
    const east: BeamWindow = { pos: [2, 1.5, 0], rot: -Math.PI / 2, w: 1, h: 1 };
    const L = beamDirection(east, norm([1, 1, 0]))!;
    expect(L[0]).toBeLessThan(0);
    // Across the width runs along z on that wall: local +X is (cos rot, 0, −sin rot) = (0, 0, 1).
    expect(beamPoint(east, L, 1, 0.5, 0)[2]).toBeCloseTo(0.5, 9);
    expect(beamPoint(east, L, 1, 0.5, 0)[0]).toBeCloseTo(2, 9);
  });
});

describe('motes — dust hangs, drifts and fades at the wrap', () => {
  it('is deterministic per seed and varied within it', () => {
    expect(moteSeeds(5, 0.3)).toEqual(moteSeeds(5, 0.3));
    expect(moteSeeds(5, 0.3)).not.toEqual(moteSeeds(5, 0.31));
    const ms = moteSeeds(200, 0.5);
    for (const m of ms) {
      expect(m.a).toBeGreaterThanOrEqual(0.04);
      expect(m.a).toBeLessThanOrEqual(0.96);
      for (const k of [m.b, m.s]) { expect(k).toBeGreaterThanOrEqual(0); expect(k).toBeLessThan(1); }
    }
    // spread across the beam, not clumped
    const mean = ms.reduce((t, m) => t + m.s, 0) / ms.length;
    expect(mean).toBeGreaterThan(0.4);
    expect(mean).toBeLessThan(0.6);
  });
  it('stays inside the beam and fades to nothing where it wraps', () => {
    for (const m of moteSeeds(50, 0.7)) {
      for (let t = 0; t < 400; t += 0.7) {
        const p = moteAt(m, t);
        expect(p.a).toBeGreaterThanOrEqual(0);
        expect(p.a).toBeLessThanOrEqual(1);
        expect(p.b).toBeGreaterThanOrEqual(0);
        expect(p.b).toBeLessThan(1);
        expect(p.s).toBeGreaterThanOrEqual(0);
        expect(p.s).toBeLessThanOrEqual(1);
        expect(p.glow).toBeGreaterThanOrEqual(0);
        expect(p.glow).toBeLessThanOrEqual(1);
        expect(p.glow).toBeLessThanOrEqual(Math.sin(Math.PI * p.b) + 1e-12);
      }
    }
  });
  it('sinks slowly — a few millimetres of beam a second, not a stream', () => {
    const m = { a: 0.5, b: 0.8, s: 0.5, ph: 0, w: 0.2 };
    const d = moteAt(m, 0).b - moteAt(m, 10).b;
    expect(d).toBeGreaterThan(0.02);
    expect(d).toBeLessThan(0.12);
  });
});

describe('curtainLift — the hem lifts into the room, never into the glass', () => {
  it('swings a point below the rod toward +Z (the side a wall piece faces)', () => {
    let lifted = 0;
    for (let t = 0; t < 300; t += 0.25) {
      const th = curtainLift(t, 0.37);
      expect(th).toBeLessThanOrEqual(0);
      expect(th).toBeGreaterThanOrEqual(-CURTAIN_LIFT_RAD);
      // three.js rotation about +X: z' = y·sinθ + z·cosθ, for the hem at y = −2.4, z = 0.
      const z = -2.4 * Math.sin(th);
      expect(z).toBeGreaterThanOrEqual(0);
      lifted = Math.max(lifted, z);
    }
    expect(lifted).toBeGreaterThan(0.03);
    expect(lifted).toBeLessThan(0.07);
  });
});

describe('exitDistance and the wall cap — dust stays in the room', () => {
  const room: [number, number][] = [[-2, -2], [2, -2], [2, 2], [-2, 2]];
  it('measures to the far wall, skipping the wall the ray starts on', () => {
    expect(exitDistance(room, 0, -2, 0, 1)).toBeCloseTo(4, 9);
    expect(exitDistance(room, 0, 0, 1, 0)).toBeCloseTo(2, 9);
    const d = Math.SQRT1_2;
    expect(exitDistance(room, 1, -2, d, d)).toBeCloseTo(Math.SQRT2, 9);
    expect(exitDistance(room, 0, 3, 0, 1)).toBe(Infinity);
  });
  it('an L-shaped room stops the ray at the re-entrant wall', () => {
    const L: [number, number][] = [[-2, -2], [2, -2], [2, 0], [0, 0], [0, 2], [-2, 2]];
    expect(exitDistance(L, 1, -2, 0, 1)).toBeCloseTo(2, 9);
    expect(exitDistance(L, -1, -2, 0, 1)).toBeCloseTo(4, 9);
  });
  it('takes the NEAREST wall when a ray would cross several (a U)', () => {
    const U: [number, number][] = [[-3, -2], [3, -2], [3, 2], [1, 2], [1, 0], [-1, 0], [-1, 2], [-3, 2]];
    // From the west arm going east: the arm's inner wall at 1 m, not the far arms at 3 or 5.
    expect(exitDistance(U, -2, 1, 1, 0)).toBeCloseTo(1, 9);
  });
  it('a low, oblique sun stops at the side wall instead of running outside', () => {
    const win: BeamWindow = { pos: [1.5, 1.5, -2], rot: 0, w: 0.8, h: 1 };
    const n = Math.hypot(-1, 0.1, -0.4);
    const Ldir = beamDirection(win, [-1 / n, 0.1 / n, -0.4 / n])!;
    expect(Ldir).not.toBeNull();
    const free = beamPoint(win, Ldir, 0.5, 0.5, 1);
    expect(free[0]).toBeGreaterThan(2); // uncapped: through the east wall
    const capped = beamPoint(win, Ldir, 0.5, 0.5, 1, room);
    expect(capped[0]).toBeCloseTo(2, 6);
    for (let s = 0; s <= 1; s += 0.1) {
      const p = beamPoint(win, Ldir, 0.9, 0.2, s, room);
      expect(Math.abs(p[0])).toBeLessThanOrEqual(2 + 1e-9);
      expect(Math.abs(p[2])).toBeLessThanOrEqual(2 + 1e-9);
      expect(p[1]).toBeGreaterThanOrEqual(-1e-9);
    }
  });
  it('accepts a fairly oblique sun — only a near-graze is refused', () => {
    const win: BeamWindow = { pos: [0, 1.5, -2], rot: 0, w: 1, h: 1 };
    // into ≈ 0.1: light coming in at about 84° off the wall's normal.
    const into = 0.1;
    const side = Math.sqrt(1 - into * into);
    const dir: [number, number, number] = [side * 0.9, 0.4359, -into * 0.9];
    const len = Math.hypot(...dir);
    expect(beamDirection(win, [dir[0] / len, dir[1] / len, dir[2] / len])).not.toBeNull();
  });
});
