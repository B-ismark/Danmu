// Procedural wood, as numbers. Everything here is pure and seeded: the same seed gives the
// same board on every load and every machine, which `Math.random` (the first generator's
// source) could not, and the arithmetic is testable without a canvas. `lib/textures.ts`
// turns these fields into GPU textures; nothing else should need to.
//
// Three fields per texel, all in [0, 1]:
//   · `tone`   — an ALBEDO MODULATION, multiplied over the user's colour. It never
//                replaces it: the range is held to [TONE_MIN, 1], so a recoloured
//                cabinet is still the colour the user picked, with figure in it. This is
//                the one sanctioned exception to "never albedo" (see `lib/textures.ts`).
//   · `height` — microrelief, for the normal map.
//   · `rough`  — a roughness MULTIPLIER (three multiplies the preset's roughness by it).
//
// The grain runs along V (the texture's y): `lib/grain-uv.ts` lays V along each board's
// longest side. Every field is periodic in both directions, so the tile repeats with no
// seam — a ring that leaves the right edge comes back in on the left.

/** Darkest the modulation may take the user's colour (×0.82). */
export const TONE_MIN = 0.82;
/** Roughness multiplier range: latewood is a little glossier than earlywood. */
export const ROUGH_MIN = 0.82;

export type GrainField = {
  size: number;
  tone: Float32Array;
  height: Float32Array;
  rough: Float32Array;
};

/** Integer hash → [0, 1). Deterministic and seed-dependent. */
export function hash3(x: number, y: number, seed: number): number {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 2246822519)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const fade = (t: number) => t * t * (3 - 2 * t);
const mod = (a: number, n: number) => ((a % n) + n) % n;

/** Value noise on a lattice that wraps every `px` × `py` cells, so it tiles. x, y are in
 *  cells. */
export function periodicNoise(x: number, y: number, px: number, py: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = fade(x - x0);
  const fy = fade(y - y0);
  const a = mod(x0, px), b = mod(x0 + 1, px);
  const c = mod(y0, py), d = mod(y0 + 1, py);
  const v00 = hash3(a, c, seed), v10 = hash3(b, c, seed);
  const v01 = hash3(a, d, seed), v11 = hash3(b, d, seed);
  return (v00 + (v10 - v00) * fx) * (1 - fy) + (v01 + (v11 - v01) * fx) * fy;
}

const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

type Sample = { tone: number; height: number; rough: number };

/** One texel of flat-sawn wood at tile coordinates (u, v) ∈ [0,1)². `rings` is how many
 *  growth rings cross the tile; it must be an integer for the tile to wrap. */
export function woodAt(u: number, v: number, seed: number, rings = 9): Sample {
  // Figure: the rings wander sideways as they run along the board, slowly (2 cells
  // along) and a little faster (5 along), so the cathedral arches of a flat-sawn face
  // appear without drawing any.
  const warp =
    (periodicNoise(u * 3, v * 2, 3, 2, seed) - 0.5) * 1.1 +
    (periodicNoise(u * 6, v * 5, 6, 5, seed + 1) - 0.5) * 0.35;
  const r = u * rings + warp * 1.6;
  const s = r - Math.floor(r);
  // Latewood: a narrow dark band at the end of each year's growth.
  const late = smooth(0.62, 0.86, s) * (1 - smooth(0.9, 1, s));
  // Fibres: fine streaks, long along the grain (64 across, 4 along).
  const fibre = periodicNoise(u * 96, v * 4, 96, 4, seed + 2);
  // Pores: short dark flecks, also stretched along the grain.
  const pc = periodicNoise(u * 160, v * 12, 160, 12, seed + 3);
  const pore = smooth(0.78, 0.92, pc);
  const dark = 0.62 * late + 0.22 * (fibre - 0.5) + 0.3 * pore;
  const tone = 1 - (1 - TONE_MIN) * Math.min(1, Math.max(0, dark + 0.12));
  const height = Math.min(1, Math.max(0, 0.55 + 0.35 * late + 0.12 * (fibre - 0.5) - 0.45 * pore));
  const rough = 1 - (1 - ROUGH_MIN) * Math.min(1, Math.max(0, late * 0.9 + (1 - pore) * 0.1 - pore * 0.5));
  return { tone, height, rough };
}

function field(size: number, at: (u: number, v: number) => Sample): GrainField {
  const n = size * size;
  const out: GrainField = { size, tone: new Float32Array(n), height: new Float32Array(n), rough: new Float32Array(n) };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const s = at(x / size, y / size);
      const i = y * size + x;
      out.tone[i] = s.tone;
      out.height[i] = s.height;
      out.rough[i] = s.rough;
    }
  }
  return out;
}

/** A tile of wood grain. */
export function woodField(size: number, seed: number): GrainField {
  return field(size, (u, v) => woodAt(u, v, seed));
}

/** Floor boards: `across` boards side by side, each cut into `joints` lengths per tile at
 *  staggered positions. Every board takes its own grain (a sideways offset into the wood
 *  field) and its own tone (± `boardTone`), and the seams between boards are a dark, low
 *  groove. Periodic like the rest: the tile edge falls on a board edge across, and a board
 *  that runs off the top of the tile is the same board coming in at the bottom. */
export function floorField(size: number, seed: number, across = 4, joints = 2, boardTone = 0.04): GrainField {
  const SEAM = 0.006; // in tile units across ≈ one board width × 2.4%
  return field(size, (u, v) => {
    const col = Math.min(across - 1, Math.floor(u * across));
    const inCol = u * across - col; // 0..1 across this board
    const stagger = hash3(col, 0, seed + 7);
    const along = mod(v - stagger / joints, 1) * joints;
    const piece = Math.floor(along); // which length of this column
    const inPiece = along - piece; // 0..1 along it
    const board = hash3(col, piece, seed + 11);
    // Grain: each board reads its own strip of the wood field, wrapped so it stays periodic.
    // 14 rings across the tile: finer than furniture, because a floor is seen from further
    // away and coarse rings at that distance read as camouflage blotches, not as oak.
    const g = woodAt(mod(inCol / across + board * 0.73, 1), v, seed, 14);
    // Half the furniture's contrast, for the same reason — a floor fills the frame.
    const grain = 1 - (1 - g.tone) * 0.5;
    const shift = (board - 0.5) * 2 * boardTone;
    const edgeAcross = Math.min(inCol, 1 - inCol) / across; // tile units
    const edgeAlong = Math.min(inPiece, 1 - inPiece) / joints;
    const seam = 1 - smooth(0, SEAM, Math.min(edgeAcross, edgeAlong * 0.5));
    // The seam may sit a little below TONE_MIN: it is a gap between boards, not wood.
    const tone = Math.min(1, Math.max(TONE_MIN * 0.9, grain * (1 + shift) - 0.12 * seam));
    return {
      tone,
      height: g.height * (1 - seam),
      rough: Math.min(1, g.rough + 0.15 * seam),
    };
  });
}

/** A tangent-space normal map from a periodic height field (central differences, wrapped
 *  at the edges). RGBA bytes, 128/128/255 where the surface is flat. `strength` scales the
 *  slope. Y follows three's convention: +V up. */
export function heightToNormalBytes(height: Float32Array, size: number, strength: number): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  const at = (x: number, y: number) => height[mod(y, size) * size + mod(x, size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x - 1, y) - at(x + 1, y)) * strength;
      const dy = (at(x, y - 1) - at(x, y + 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      out[i] = Math.round(((dx / len) * 0.5 + 0.5) * 255);
      out[i + 1] = Math.round(((dy / len) * 0.5 + 0.5) * 255);
      out[i + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
      out[i + 3] = 255;
    }
  }
  return out;
}

/** A [0,1] field as grey RGBA bytes. */
export function grayBytes(values: Float32Array): Uint8Array {
  const out = new Uint8Array(values.length * 4);
  for (let i = 0; i < values.length; i++) {
    const g = Math.round(Math.min(1, Math.max(0, values[i])) * 255);
    out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = g;
    out[i * 4 + 3] = 255;
  }
  return out;
}
