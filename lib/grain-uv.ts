// Which way the grain runs on a box. Three's box UVs are 0–1 on every face, so a wood
// texture is stretched to each face whatever its size — a 2 m worktop and a 40 mm leg
// carry the same number of rings — and the grain always follows the face's V, which on
// half the faces of a long board runs ACROSS it. Real boards are cut along their length.
//
// `grainUVs` replaces a box's UVs with a projection in metres: each vertex is projected
// onto the face its normal points out of, V is laid along the box's longest side, and the
// scale is the same on every box, so a texel is the same size of wood everywhere in the
// room. An end face (the one the longest side points out of) shows its two other axes.
//
// Pure: positions and normals in, UVs out. `Box.tsx` applies it.

/** One texture tile covers this much wood: narrow across, long along the grain. */
export const TILE_ACROSS_M = 0.4;
export const TILE_ALONG_M = 1.2;

export type Vec3 = readonly [number, number, number];

/** The axis (0 x, 1 y, 2 z) the grain runs along: the longest side. Ties go to x, then z,
 *  which keeps a square panel's grain horizontal rather than up a wall. */
export function grainAxis(size: Vec3): 0 | 1 | 2 {
  const [w, h, d] = size;
  if (w >= h && w >= d) return 0;
  if (d >= h) return 2;
  return 1;
}

/** UVs for every vertex, two per vertex, in tile units. `offset` shifts the whole box
 *  within the texture so neighbouring boards do not show the same figure.
 *
 *  `perTriangle`: choose the face once per triangle (from the sum of its three normals)
 *  rather than per vertex. Required for a NON-INDEXED geometry whose normals turn through
 *  45° inside one triangle — drei's RoundedBox, along every bevel. Chosen per vertex, one
 *  corner of such a triangle projects as "top" and another as "front", the UV jumps most of
 *  a tile across a few millimetres, and the edge shows a smeared streak of compressed
 *  grain (measured: 168 of 1004 triangles of a 600×720×400 carcass over 3× stretch, worst
 *  120×). An indexed box shares no vertex between faces, so per vertex is exact there. */
export function grainUVs(
  position: ArrayLike<number>,
  normal: ArrayLike<number>,
  size: Vec3,
  offset: readonly [number, number] = [0, 0],
  perTriangle = false,
): Float32Array {
  const g = grainAxis(size);
  const n = Math.floor(position.length / 3);
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    let ax: number, ay: number, az: number;
    if (perTriangle) {
      const t = i - (i % 3);
      ax = Math.abs(normal[t * 3] + normal[t * 3 + 3] + normal[t * 3 + 6]);
      ay = Math.abs(normal[t * 3 + 1] + normal[t * 3 + 4] + normal[t * 3 + 7]);
      az = Math.abs(normal[t * 3 + 2] + normal[t * 3 + 5] + normal[t * 3 + 8]);
    } else {
      ax = Math.abs(normal[i * 3]);
      ay = Math.abs(normal[i * 3 + 1]);
      az = Math.abs(normal[i * 3 + 2]);
    }
    // The face this vertex belongs to: the axis its normal is most nearly along.
    const face = ax >= ay && ax >= az ? 0 : ay >= az ? 1 : 2;
    let along: number;
    let across: number;
    if (face === g) {
      // End grain: the two axes other than the grain, in order.
      const [a, b] = ([0, 1, 2] as const).filter((k) => k !== g);
      across = a;
      along = b;
    } else {
      along = g;
      across = 3 - face - g;
    }
    out[i * 2] = position[i * 3 + across] / TILE_ACROSS_M + offset[0];
    out[i * 2 + 1] = position[i * 3 + along] / TILE_ALONG_M + offset[1];
  }
  return out;
}

/** A stable offset for a box, from its size and where it stands, so two boards in a room
 *  start at different places in the texture and the same board always starts at the same
 *  one. In [0, 1)². */
export function grainOffset(size: Vec3, position: Vec3 = [0, 0, 0]): [number, number] {
  let h = 2166136261;
  for (const v of [...size, ...position]) {
    h ^= Math.round(v * 1000);
    h = Math.imul(h, 16777619);
  }
  const a = (h >>> 0) / 4294967296;
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  const b = (h >>> 0) / 4294967296;
  return [a, b];
}
