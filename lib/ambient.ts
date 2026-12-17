// The arithmetic of the room's idle motion, kept out of the renderers so a test can reach
// it (CLAUDE.md rule 2's `fanBlade` lesson: a number inside a TSX renderer is a number no
// test can reach). Pure functions of time and a seed — no clock, no state — so the same
// candle flickers the same way after a reload and two candles never flicker in step.

const TAU = Math.PI * 2;

/** A candle flame's brightness at time `t` (seconds), in [0, 1].
 *
 *  Three incommensurate sines rather than noise: a flame's flicker is a fast tremble over a
 *  slower breathing, and the sum of a few unrelated periods never visibly repeats while
 *  staying bounded by construction. `seed` in [0, 1) shifts every phase, so each candle
 *  has its own flicker. The weights sum to 1, which is what keeps the result in range. */
export function flicker(t: number, seed: number): number {
  const p = seed * TAU;
  const v =
    0.5 * Math.sin(t * 1.7 + p) +
    0.3 * Math.sin(t * 6.3 + p * 2.3) +
    0.2 * Math.sin(t * 13.1 + p * 4.1);
  return 0.5 + 0.5 * v;
}

/** How a plant's idle sway differs from its neighbour's: a phase and a slightly different
 *  speed, both from one seed in [0, 1). The phase alone keeps two plants out of step at the
 *  start; the speed is what keeps them from drifting back INTO step, which two equal-speed
 *  oscillators with different phases never do but which reads as lockstep all the same
 *  when the difference is small. */
export function swayFor(seed: number): { phase: number; speed: number } {
  return { phase: seed * TAU, speed: 0.8 + 0.25 * seed };
}

/** The room's breeze at time `t`, in [0, 1]: a slow swell with long lulls.
 *
 *  One shared idea of "how windy is it now" for everything the air moves — a plant and the
 *  curtain beside it lifting in the same gust is what reads as air rather than as two
 *  animations. Two slow, unrelated periods (~30 s and ~12 s) so the swell never visibly
 *  repeats; squared, so the room is mostly still with the odd stir, which is what indoor
 *  air does. `seed` shifts the phase, so two rooms are not breathing together. */
export function gust(t: number, seed: number): number {
  const p = seed * TAU;
  const v = 0.6 * Math.sin(t * 0.21 + p) + 0.4 * Math.sin(t * 0.53 + p * 1.9);
  const g = 0.5 + 0.5 * v;
  return g * g;
}

/** How far a curtain's hem is lifted at `t`, as a share of `CURTAIN_LIFT_RAD`, in [0, 1].
 *
 *  ONE-SIDED, which is the point of it: cloth hanging against a window can lift off it into
 *  the room, and can never swing back through the glass. A symmetric sine (what `Sway` does
 *  for a plant) would push the hem through the window on every other beat. The ripple rides
 *  the gust, so a lull is a still curtain and not a slow one. */
export function billow(t: number, seed: number): number {
  const p = seed * TAU;
  return gust(t, seed) * (0.5 + 0.5 * Math.sin(t * 1.4 + p * 1.3));
}

/** The curtain's turn about its rod (+X, through the rod's line) at `t`, in radians.
 *
 *  NEGATIVE, and the sign is the whole point: turning about +X by a positive angle swings a
 *  point below the pivot toward -Z, which for a wall piece is into the glass. Kept here rather
 *  than in the renderer so a test can hold the hem on the room's side. */
export function curtainLift(t: number, seed: number): number {
  return -CURTAIN_LIFT_RAD * billow(t, seed);
}

/** The largest angle a curtain swings about its rod, in radians. About 1.4°: a 2.4 m drop's
 *  hem lifts at most ~60 mm off the window — a stir, not a gale. */
export const CURTAIN_LIFT_RAD = 0.025;

/** A plant's flutter: a quicker, smaller shiver on the other axis from its sway, so the
 *  plant trembles while it leans. About 18 mm at the top of a 1.5 m plant. Seeded like
 *  `swayFor`, from the same seed, at a different phase. */
export function flutterFor(seed: number): { phase: number; speed: number; amp: number } {
  return { phase: seed * TAU * 1.7, speed: 2.6 + 0.9 * seed, amp: 0.012 };
}

// ─── Dust in a sunbeam ────────────────────────────────────────────────────

/** A window's place in the room, as much as a beam needs: its centre, its turn about the
 *  vertical (three.js convention: local +Z, the side facing the room, is `(sin rot, cos rot)`)
 *  and its opening's width and height in metres. */
export type BeamWindow = { pos: readonly [number, number, number]; rot: number; w: number; h: number };

/** Longest stretch of beam drawn, in metres. A low sun's beam crosses a whole room before it
 *  meets the floor; dust far from the window is too dim to read and costs the same to draw. */
export const BEAM_MAX_M = 3;

/** The direction the sun's light TRAVELS through this window, or null when it does not come
 *  in through it at all — the sun below the horizon, or on the far side of the wall.
 *  `sunDir` is the key light's direction, from the room toward the sun. */
export function beamDirection(win: BeamWindow, sunDir: readonly [number, number, number]): [number, number, number] | null {
  const L: [number, number, number] = [-sunDir[0], -sunDir[1], -sunDir[2]];
  if (L[1] >= -1e-3) return null;
  const into = Math.sin(win.rot) * L[0] + Math.cos(win.rot) * L[2];
  // Grazing light through a window is a sliver, not a beam.
  if (into < 0.05) return null;
  return L;
}

/** How far a ray across the floor plan runs from (x, z) along (dx, dz) before it leaves
 *  the room's outline — in the units of (dx, dz), so a unit direction gives metres. Hits
 *  nearer than `skip` are ignored: the ray starts on the wall its window is in. Infinity when
 *  it never crosses an edge (a start outside the outline looking away from it). */
export function exitDistance(poly: ReadonlyArray<readonly [number, number]>, x: number, z: number, dx: number, dz: number, skip = 0.02): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const [ax, az] = poly[i];
    const [bx, bz] = poly[(i + 1) % poly.length];
    const ex = bx - ax;
    const ez = bz - az;
    const den = dx * ez - dz * ex;
    if (Math.abs(den) < 1e-12) continue;
    const px = ax - x;
    const pz = az - z;
    const t = (px * ez - pz * ex) / den;
    const u = (px * dz - pz * dx) / den;
    if (u < 0 || u > 1 || t <= skip) continue;
    if (t < best) best = t;
  }
  return best;
}

/** A point of the beam: `a` across the window's width and `b` up its height (both 0..1),
 *  `s` the share of the way from the glass to where that ray meets the floor, the far wall
 *  (when `room`, the floor outline, is given) or `BEAM_MAX_M`, whichever is nearest. Without
 *  the wall, a low sun's dust hangs outside the house wherever the cutaway hides a wall.
 *  `L` is `beamDirection`'s answer. */
export function beamPoint(
  win: BeamWindow,
  L: readonly [number, number, number],
  a: number,
  b: number,
  s: number,
  room?: ReadonlyArray<readonly [number, number]>,
): [number, number, number] {
  const c = Math.cos(win.rot);
  const sn = Math.sin(win.rot);
  const dx = (a - 0.5) * win.w;
  const x = win.pos[0] + dx * c;
  const y = win.pos[1] + (b - 0.5) * win.h;
  const z = win.pos[2] - dx * sn;
  let len = Math.min(BEAM_MAX_M, Math.max(0, y) / -L[1]);
  if (room) len = Math.min(len, exitDistance(room, x, z, L[0], L[2]));
  return [x + s * len * L[0], y + s * len * L[1], z + s * len * L[2]];
}

/** One mote's resting place in the beam and how it wanders, all from a seed. */
export type Mote = { a: number; b: number; s: number; ph: number; w: number };

/** `n` motes for one window, the same ones every time for the same seed (so a reload does not
 *  reshuffle the dust). A small integer hash rather than `Math.random`, which a test cannot pin. */
export function moteSeeds(n: number, seed: number): Mote[] {
  let h = (Math.floor(seed * 0x7fffffff) ^ 0x9e3779b9) >>> 0;
  const next = () => {
    h = (h + 0x6d2b79f5) >>> 0;
    let x = h;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const out: Mote[] = [];
  for (let i = 0; i < n; i++) {
    out.push({ a: 0.04 + 0.92 * next(), b: next(), s: next(), ph: next() * TAU, w: 0.15 + 0.25 * next() });
  }
  return out;
}

/** Where a mote is at `t`, as beam coordinates, and how bright, in [0, 1].
 *
 *  Dust does not stream along a beam; it hangs, drifts a little and settles. So each mote
 *  wanders a few centimetres about its place and sinks slowly, re-entering at the top. The
 *  wrap is the one discontinuity, and the brightness hides it: `sin(πb)` is zero at both
 *  ends, so a mote fades out as it leaves the bottom and fades in at the top. */
export function moteAt(m: Mote, t: number): { a: number; b: number; s: number; glow: number } {
  const a = m.a + 0.03 * Math.sin(t * m.w + m.ph);
  const fall = m.b - t * 0.006 + 0.02 * Math.sin(t * m.w * 0.7 + m.ph * 2);
  const b = fall - Math.floor(fall);
  const s = Math.min(1, Math.max(0, m.s + 0.03 * Math.sin(t * m.w * 0.5 + m.ph * 3)));
  const twinkle = 0.6 + 0.4 * Math.sin(t * m.w * 3 + m.ph * 5);
  return { a, b, s, glow: Math.sin(Math.PI * b) * twinkle };
}
