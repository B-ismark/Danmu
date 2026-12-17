// Woven patterns for the cloth in a room: a shirt's stripes or gingham, a pair of
// trousers' twill, a rug's border and field. Each is a grey MODULATION over the piece's own
// colour, as the wood and floor maps are (`lib/textures.ts`): white leaves the colour as it
// is and a darker grey deepens it, so a recolour still recolours the whole piece and the
// palette stays the one place colours come from.
//
// Pure: values are 0..1 per texel on a periodic square, so a pattern tiles without a seam.

import { softHash } from './soft-goods';
import type { GarmentKind } from './soft-goods';

export const CLOTH_PATTERNS = ['plain', 'stripe', 'pinstripe', 'gingham', 'twill', 'herringbone'] as const;
export type ClothPattern = (typeof CLOTH_PATTERNS)[number];

export const RUG_PATTERNS = ['border', 'lattice', 'bands'] as const;
export type RugPattern = (typeof RUG_PATTERNS)[number];

/** The darkest a pattern's lines go, as a share of the cloth's own colour. */
export const PATTERN_DEPTH = 0.62;

/** The darkest a GARMENT's pattern goes. Shirting is woven from two yarns close in tone —
 *  a blue stripe on a white ground, never a black one — so a rail of clothes reads as
 *  cloth, not as a barcode; at `PATTERN_DEPTH` every striped shirt was a set of dark rules. */
export const CLOTH_DEPTH = 0.8;

/** How far the yarn's own unevenness moves a cloth's tone: the heather and slubs every
 *  real weave has, which is what keeps a plain shirt from reading as a painted panel. */
export const HEATHER_DEPTH = 0.08;

const frac = (v: number) => v - Math.floor(v);
/** 1 inside a band `duty` wide of each period, 0 outside it, ramped over `soft` across
 *  its edges so it does not alias. */
export function band(t: number, duty: number, soft = 0.04): number {
  const f = frac(t);
  const out = f < duty ? -Math.min(f, duty - f) : Math.min(f - duty, 1 - f);
  return Math.min(1, Math.max(0, 0.5 - out / soft));
}

/** A stable hash of a lattice cell to [0, 1). */
function cell(i: number, j: number, salt: number): number {
  let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(salt, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Smooth value noise on a `nu × nv` lattice that wraps, so it tiles with the pattern. */
function wrapNoise(u: number, v: number, nu: number, nv: number, salt: number): number {
  const x = frac(u) * nu;
  const y = frac(v) * nv;
  const i0 = Math.floor(x);
  const j0 = Math.floor(y);
  const fx = x - i0;
  const fy = y - j0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const i1 = (i0 + 1) % nu;
  const j1 = (j0 + 1) % nv;
  const a = cell(i0, j0, salt) + (cell(i1, j0, salt) - cell(i0, j0, salt)) * sx;
  const b = cell(i0, j1, salt) + (cell(i1, j1, salt) - cell(i0, j1, salt)) * sx;
  return a + (b - a) * sy;
}

/** The yarn's unevenness at `u, v`, 0..1: a soft mottle, plus slubs — thicker runs of yarn
 *  that streak along the weft (`u`), as linen's and chambray's do. */
export function heather(u: number, v: number): number {
  const mottle = 0.6 * wrapNoise(u, v, 8, 8, 1) + 0.4 * wrapNoise(u, v, 24, 24, 2);
  const slub = wrapNoise(u, v, 3, 40, 3);
  // Both terms are 0..1 and the weights sum to 1, so it never needs clamping: a clamp
  // would flatten the brightest slubs into patches of full depth.
  return 0.6 * mottle + 0.4 * slub ** 1.5;
}

/** One texel of a cloth pattern at `u, v` in [0, 1): 1 is the cloth's own colour. Every
 *  pattern carries the heather; the woven figure darkens on top of it. */
export function clothAt(kind: ClothPattern, u: number, v: number): number {
  const yarn = 1 - HEATHER_DEPTH * heather(u, v);
  const dark = 1 - CLOTH_DEPTH;
  switch (kind) {
    case 'plain':
      return yarn;
    case 'stripe':
      // two stripes a tile, a hairline beside each: a bengal stripe
      return yarn * (1 - dark * Math.max(band(u * 2, 0.22, 0.03), 0.55 * band(u * 2 + 0.36, 0.035, 0.02)));
    case 'pinstripe':
      // a fine line every quarter tile, on a ground the colour of the cloth
      return yarn * (1 - dark * 0.8 * band(u * 4, 0.05, 0.03));
    case 'gingham': {
      // two crossing sets of bands, half-tone where one runs, full where they cross
      const a = band(u * 3, 0.5, 0.03);
      const b = band(v * 3, 0.5, 0.03);
      return yarn * (1 - dark * (0.5 * a + 0.5 * b));
    }
    case 'twill':
      // a faint diagonal, more felt than seen: denim and chino read as heather at a pace
      return yarn * (1 - 0.06 * band(u * 8 + v * 8, 0.45, 0.25));
    case 'herringbone': {
      // the twill reversing every eighth of a tile: the chevron of a wool coat
      const col = Math.floor(frac(u) * 8);
      const dir = col % 2 === 0 ? 1 : -1;
      return yarn * (1 - 0.1 * band(u * 8 + dir * v * 12, 0.45, 0.2));
    }
  }
}

/** A rug's pattern at `u` across its width and `v` along its length, over the whole rug:
 *  a border, a field of diamonds, or kilim bands across the length. `aspect` is length
 *  over width, so the pattern is measured in widths both ways — a border is as deep on the
 *  ends as on the sides, and a diamond is square, however long the rug. */
export function rugAt(kind: RugPattern, u: number, v: number, aspect = 1): number {
  const edge = Math.min(u, 1 - u, v * aspect, (1 - v) * aspect);
  const dark = 1 - PATTERN_DEPTH;
  switch (kind) {
    case 'border': {
      // a dark outer band, a pale line inside it, a quiet field
      if (edge < 0.07) return 1 - dark * 0.85;
      if (edge < 0.085) return 1;
      if (edge < 0.1) return 1 - dark * 0.55;
      return 1 - dark * 0.12 * band(u * 6 + v * 6 * aspect, 0.5, 0.15);
    }
    case 'lattice': {
      if (edge < 0.05) return 1 - dark * 0.8;
      // diamonds: the distance to the nearest diagonal grid line
      const a = frac(u * 5 + v * 5 * aspect);
      const b = frac(u * 5 - v * 5 * aspect);
      const line = Math.min(a, 1 - a, b, 1 - b);
      return line < 0.06 ? 1 - dark * 0.75 : 1 - dark * 0.08;
    }
    case 'bands':
      // kilim: bands across the length, of two weights, three wide bands to a width
      return 1 - dark * Math.max(0.85 * band(v * 3 * aspect, 0.16, 0.01), 0.45 * band(v * 9 * aspect + 0.3, 0.12, 0.02));
  }
}

/** `size × size` RGBA bytes of a pattern sampled at texel centres. */
export function patternBytes(at: (u: number, v: number) => number, size: number): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const g = Math.round(Math.min(1, Math.max(0, at((x + 0.5) / size, (y + 0.5) / size))) * 255);
      const i = (y * size + x) * 4;
      out[i] = out[i + 1] = out[i + 2] = g;
      out[i + 3] = 255;
    }
  }
  return out;
}

/** Which pattern a garment on a rail is woven in, seeded per garment. Trousers are always
 *  twill; a coat is plain wool or herringbone; dresses are mostly plain, some striped,
 *  some gingham; shirts split between plain, stripe, pinstripe and gingham, as a
 *  wardrobe's do. */
export function garmentPattern(seed: string, kind: GarmentKind): ClothPattern {
  const r = softHash(seed, 'pattern');
  if (kind === 'trousers') return 'twill';
  if (kind === 'coat') return r < 0.6 ? 'plain' : 'herringbone';
  if (kind === 'dress') return r < 0.6 ? 'plain' : r < 0.8 ? 'stripe' : 'gingham';
  return r < 0.4 ? 'plain' : r < 0.6 ? 'stripe' : r < 0.8 ? 'pinstripe' : 'gingham';
}

/** A rug's pattern, seeded per rug. */
export function rugPattern(id: string): RugPattern {
  return RUG_PATTERNS[Math.floor(softHash(id, 'rug') * RUG_PATTERNS.length) % RUG_PATTERNS.length];
}

export type FringeItem = { pos: [number, number, number]; size: [number, number, number] };

/** How long a rug's fringe lies on the floor beyond its pile. */
export const RUG_FRINGE_M = 0.035;

/** Which way a rug's fringe runs: along its shorter side, at the two ends of its length. */
const fringeAlongX = (dimMM: readonly number[]) => dimMM[0] <= dimMM[1];

/** A rug's length over its width, at least 1: the long side is its length, where the fringe is. */
export function rugAspect(dimMM: readonly number[]): number {
  return Math.max(dimMM[0], dimMM[1]) / Math.max(1, Math.min(dimMM[0], dimMM[1]));
}

/** The pile of a rug, inside its `dimMM`: the declared size less the fringe at each end,
 *  so pile and fringe together are the rug the plan draws. */
export function rugPile(dimMM: readonly number[]): [number, number] {
  const w = dimMM[0] / 1000;
  const d = dimMM[1] / 1000;
  return fringeAlongX(dimMM) ? [w, Math.max(0.01, d - 2 * RUG_FRINGE_M)] : [Math.max(0.01, w - 2 * RUG_FRINGE_M), d];
}

/** Fringe tassels along a rug's two short ends, at its own `dimMM`: one every 12 mm,
 *  lying on the floor from the pile's end to the rug's declared edge, so the fringe is
 *  part of the size the rug declares rather than past it. */
export function rugFringe(dimMM: readonly number[]): FringeItem[] {
  const w = dimMM[0] / 1000;
  const d = dimMM[1] / 1000;
  const alongX = fringeAlongX(dimMM);
  const run = alongX ? w : d;
  const reach = alongX ? d : w;
  const n = Math.max(2, Math.floor((run - 0.04) / 0.012));
  const len = RUG_FRINGE_M;
  const out: FringeItem[] = [];
  for (const end of [-1, 1]) {
    for (let i = 0; i < n; i++) {
      const a = -run / 2 + 0.02 + ((i + 0.5) * (run - 0.04)) / n;
      const b = end * (reach / 2 - len / 2);
      out.push(alongX
        ? { pos: [a, 0.002, b], size: [0.004, 0.004, len] }
        : { pos: [b, 0.002, a], size: [len, 0.004, 0.004] });
    }
  }
  return out;
}
