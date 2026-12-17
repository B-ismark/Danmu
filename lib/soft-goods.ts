// The soft things in a room, drawn as cloth rather than as boxes: pillows and cushions,
// a duvet, the clothes on a rail, the shoes on a rack, a curtain.
//
// They were boxes, and boxes read as furniture: a bed's pillow was a slab with rounded
// corners, a duvet was a board lying on the mattress, a shirt was two planks on a stick and
// a shoe was three bricks. What makes cloth read as cloth is its edge — a pillow swelling to
// a seam, a duvet rolling over the side of a mattress and hanging, a garment narrowing at
// the shoulders — so that is what is modelled here, and nothing is simulated.
//
// **Pure, in metres, and no mesh leaves the box it is placed by.** A unit mesh (a cushion,
// a garment, a shoe) lies inside [-0.5, 0.5] on every axis, so an instance scaled to `size`
// occupies `size` and no more: the box `lib/geometry.ts` collides, the plan draws and
// `tests/footprint-fidelity.test.tsx` measures is the box the cloth was drawn inside. The
// cushions FILL theirs on every axis; a garment and a shoe's upper fill theirs top to bottom
// — a garment hangs from its hook and an upper stands on its sole — and are narrower than
// it, because trousers are not as wide as a coat's shoulders. A mesh
// built per piece (a duvet, a curtain) is authored at the piece's own `dimMM`, CLAUDE.md
// rule 2's first corollary, because a renderer that draws a fixed size draws the wrong size
// at scale 1. The arithmetic is here rather than in `components/three/DynamicPart.tsx` for
// the reason `fanBlade` gives: a number inside a TSX renderer is a number no test can reach.
//
// Colours are not here. A mesh carries a `tone` index at most; the palette is
// `lib/scene-palette.ts`'s, as for the books and the shoes before.

type V3 = [number, number, number];

/** A mesh as flat arrays, the form three's BufferGeometry takes and a test can sweep.
 *
 *  `uvs` lay a texture along the cloth by DISTANCE over its surface — each sheet's U and V
 *  are the arc length walked from its first sample, in the mesh's own units — so a weave
 *  neither stretches over a cushion's crown nor bunches at its seam. Without them a
 *  material's maps have nowhere to land: three samples one texel for the whole mesh,
 *  and every cushion, duvet and curtain rendered plain while carrying a fabric texture
 *  (measured: 0.0 grey levels of detail added, against 0.6 on a box with UVs). */
export type SoftMeshData = { readonly positions: readonly number[]; readonly index: readonly number[]; readonly uvs: readonly number[] };

class Builder {
  readonly positions: number[] = [];
  readonly index: number[] = [];
  readonly uvs: number[] = [];

  /** A sheet over two sample axes: `at(a, b)` for every pair, two triangles per cell. With
   *  `a` running toward +x and `b` toward +z, the unflipped winding faces +y. */
  grid(as: readonly number[], bs: readonly number[], at: (a: number, b: number) => V3, flip = false): void {
    const base = this.positions.length / 3;
    const pts: V3[] = [];
    for (const b of bs) for (const a of as) pts.push(at(a, b));
    for (const p of pts) this.positions.push(...p);
    const row = as.length;
    // Arc length along each row (U) and down each column (V), from the sheet's first sample.
    const dist = (p: V3, q: V3) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
    const vAt = new Array<number>(pts.length).fill(0);
    for (let j = 1; j < bs.length; j++) {
      for (let i = 0; i < row; i++) vAt[j * row + i] = vAt[(j - 1) * row + i] + dist(pts[j * row + i], pts[(j - 1) * row + i]);
    }
    for (let j = 0; j < bs.length; j++) {
      let u = 0;
      for (let i = 0; i < row; i++) {
        if (i > 0) u += dist(pts[j * row + i], pts[j * row + i - 1]);
        this.uvs.push(u, vAt[j * row + i]);
      }
    }
    for (let j = 0; j < bs.length - 1; j++) {
      for (let i = 0; i < row - 1; i++) {
        const p = base + j * row + i;
        const q = p + 1;
        const r = p + row;
        const s = r + 1;
        if (flip) this.index.push(p, q, r, q, s, r);
        else this.index.push(p, r, q, q, r, s);
      }
    }
  }

  done(): SoftMeshData {
    return { positions: this.positions, index: this.index, uvs: this.uvs };
  }
}

/** `n + 1` samples from `lo` to `hi`, evenly. */
function even(lo: number, hi: number, n: number): number[] {
  return Array.from({ length: n + 1 }, (_, i) => lo + ((hi - lo) * i) / n);
}

/** Samples from `lo` to `hi` at about `step` apart, at least one segment. */
function stepped(lo: number, hi: number, step: number): number[] {
  return even(lo, hi, Math.max(1, Math.ceil((hi - lo) / step)));
}

/** Breakpoints joined into one ascending axis, each run at its own step, no repeats. */
function axis(runs: ReadonlyArray<[number, number, number]>): number[] {
  const out: number[] = [];
  for (const [lo, hi, step] of runs) {
    if (hi <= lo) continue;
    for (const v of stepped(lo, hi, step)) if (out.length === 0 || v > out[out.length - 1] + 1e-12) out.push(v);
  }
  return out;
}

const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const smooth = (t: number) => {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
};

/** Piecewise-smooth through `[t, value]` keys (ascending `t`), flat beyond the ends. */
function keyed(keys: ReadonlyArray<readonly [number, number]>, t: number): number {
  if (t <= keys[0][0]) return keys[0][1];
  for (let k = 1; k < keys.length; k++) {
    const [t1, v1] = keys[k];
    if (t <= t1) {
      const [t0, v0] = keys[k - 1];
      return v0 + (v1 - v0) * smooth((t - t0) / (t1 - t0));
    }
  }
  return keys[keys.length - 1][1];
}

/** A small stable hash of a string to [0, 1), for a tone or a phase that must not change
 *  across a reload. Not `seededRand`'s sequence: one draw per salt, so adding a draw for
 *  one prop never shifts another's. */
export function softHash(id: string, salt: string): number {
  let h = 2166136261;
  const s = `${id}:${salt}`;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

// ─── Cushions ────────────────────────────────────────────────────────────────
//
// One unit cushion per style, thickness on +Y, width on X, depth on Z. Two sheets, top and
// bottom, meet at a seam round the middle; the thickness at a point is
// `((1 − |u|^p)(1 − |v|^p))^q`, so a low `p` and a high `q` give a pillow's dome and a high
// `p` with a low `q` a box cushion's flat top and rounded edge. `pinch` draws the middle of
// each side in toward the centre, which is what makes a pillow's corners point.
//
// The grid is spaced by `sin`, so the samples crowd toward the seam, where the surface
// turns fastest; the centre is flat and needs few.

export type CushionStyle = 'pillow' | 'scatter' | 'box';

export const CUSHION_FORM: Readonly<Record<CushionStyle, { p: number; q: number; pinch: number }>> = {
  /** A bed pillow: full in the middle, soft edge, corners a little proud. */
  pillow: { p: 2.2, q: 0.55, pinch: 0.06 },
  /** A scatter cushion: fuller still and more pinched, so its corners point. */
  scatter: { p: 2.4, q: 0.5, pinch: 0.11 },
  /** A sofa's seat or back cushion: a flat face, a rounded boxed edge. */
  box: { p: 8, q: 0.22, pinch: 0.015 },
};

const CUSHION_SEG = 18;

function buildCushion(style: CushionStyle): SoftMeshData {
  const { p, q, pinch } = CUSHION_FORM[style];
  const s = even(-1, 1, CUSHION_SEG).map((t) => Math.sin((Math.PI / 2) * t));
  const b = new Builder();
  for (const sign of [1, -1] as const) {
    b.grid(
      s,
      s,
      (u, v) => {
        const f = Math.pow(Math.max(0, (1 - Math.abs(u) ** p) * (1 - Math.abs(v) ** p)), q);
        return [0.5 * u * (1 - pinch * (1 - v * v)), sign * 0.5 * f, 0.5 * v * (1 - pinch * (1 - u * u))];
      },
      sign < 0,
    );
  }
  return b.done();
}

/** The unit cushions, built once. */
export const CUSHION_MESH: Readonly<Record<CushionStyle, SoftMeshData>> = {
  pillow: buildCushion('pillow'),
  scatter: buildCushion('scatter'),
  box: buildCushion('box'),
};

/** One instance of a unit mesh: its centre, the box it fills, and its turn. */
export type SoftItem = { pos: V3; size: V3; rot?: V3; tone?: number };

/** Where a unit mesh actually reaches once scaled to `size` and turned by `rot` (three's
 *  XYZ Euler, as `useInstanceTransforms` composes it), relative to its centre.
 *
 *  A turned cushion does not reach the corners of its turned box: its edges are a seam with
 *  no thickness, so the lowest point of a cushion leaning back is its bottom seam, not the
 *  box's front-bottom corner. Placed by the box, every leaning cushion hovered above the seat
 *  it sat on — by 8 mm on a long sofa, by most of 30 mm for a pillow tipped against a headboard. So a
 *  cushion is placed by its own surface. */
export function meshExtent(mesh: SoftMeshData, size: V3, rot: V3 = [0, 0, 0]): { lo: V3; hi: V3 } {
  const lo: V3 = [Infinity, Infinity, Infinity];
  const hi: V3 = [-Infinity, -Infinity, -Infinity];
  eachPoint(mesh, size, rot, (v) => {
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], v[k]);
      hi[k] = Math.max(hi[k], v[k]);
    }
  });
  return { lo, hi };
}

/** Every vertex of a unit mesh scaled to `size` and turned by `rot`, relative to its centre. */
function eachPoint(mesh: SoftMeshData, size: V3, rot: V3, at: (v: V3) => void): void {
  const [cx, sx] = [Math.cos(rot[0]), Math.sin(rot[0])];
  const [cy, sy] = [Math.cos(rot[1]), Math.sin(rot[1])];
  const [cz, sz] = [Math.cos(rot[2]), Math.sin(rot[2])];
  const p = mesh.positions;
  for (let i = 0; i < p.length; i += 3) {
    // Scale, then Rz, Ry, Rx — the order an XYZ Euler's matrix Rx·Ry·Rz applies them in.
    let x = p[i] * size[0];
    let y = p[i + 1] * size[1];
    let z = p[i + 2] * size[2];
    [x, y] = [x * cz - y * sz, x * sz + y * cz];
    [x, z] = [x * cy + z * sy, -x * sy + z * cy];
    [y, z] = [y * cx - z * sx, y * sx + z * cx];
    at([x, y, z]);
  }
}

/** The middle of the width two items share, where `restOn` compares them. */
function sharedBand(item: SoftItem, onto: SoftItem): readonly [number, number] | null {
  const x0 = Math.max(item.pos[0] - item.size[0] * 0.3, onto.pos[0] - onto.size[0] * 0.3);
  const x1 = Math.min(item.pos[0] + item.size[0] * 0.3, onto.pos[0] + onto.size[0] * 0.3);
  return x1 > x0 ? [x0, x1] : null;
}

/** How far `item` must move along +Z for its back to rest on `front`, the front of the cloth
 *  behind it, settled in by `sink`: the two compared height by height across `band`, so the
 *  leaning one touches the other where they actually meet rather than where their boxes say
 *  they might. `front` is cut once by the caller, so a search that turns one cloth against a
 *  still one cuts the still one once. `meets` is the depth where they meet once moved, the
 *  leaning cloth's back there; `null` when the two share no height, which is a cushion with
 *  nothing behind it.
 *
 *  Each cloth is cut by its EDGES at every height, not read off whichever vertices fall in
 *  a band of heights: read off vertices, where two cloths met jumped from vertex to vertex
 *  as one turned, so a bed 10 mm taller laid its cushions back 49° where its neighbours lay
 *  them 40°. Cut by edges, both answers move smoothly with the cloth. */
function restOn(mesh: SoftMeshData, item: SoftItem, band: readonly [number, number], front: Profile, sink: number): { gap: number; meets: number } | null {
  const back = depthProfile(mesh, item, band, -1);
  let need = -Infinity;
  let meets = 0;
  const k0 = Math.max(back.k0, front.k0);
  const k1 = Math.min(back.k0 + back.z.length, front.k0 + front.z.length);
  for (let k = k0; k < k1; k++) {
    const z = -back.z[k - back.k0];
    const f = front.z[k - front.k0];
    // A height either cloth misses is −∞ or +∞ here, and loses this comparison on its own.
    if (f - sink - z > need) {
      need = f - sink - z;
      meets = f - sink;
    }
  }
  return need === -Infinity ? null : { gap: need, meets };
}

/** The height step `restOn` compares two cloths at, metres. */
const PROFILE_STEP = 0.002;

/** A cloth's furthest depth at each multiple of `PROFILE_STEP` in height, from step `k0`
 *  up, signed by `dir` (+1 its front, the most +Z; −1 its back, stored negated); `-Infinity`
 *  at a height it does not reach. */
type Profile = { k0: number; z: Float64Array };

/** A placed mesh's `Profile` across `band` in x: each edge with an end in the band cut at
 *  every height it crosses. */
function depthProfile(m: SoftMeshData, it: SoftItem, band: readonly [number, number], dir: 1 | -1): Profile {
  const n = m.positions.length / 3;
  const w = new Float64Array(n * 3);
  let i = 0;
  let lo = Infinity;
  let hi = -Infinity;
  eachPoint(m, it.size, it.rot ?? [0, 0, 0], (v) => {
    w[i++] = v[0] + it.pos[0];
    w[i++] = v[1] + it.pos[1];
    w[i++] = dir * (v[2] + it.pos[2]);
    lo = Math.min(lo, v[1] + it.pos[1]);
    hi = Math.max(hi, v[1] + it.pos[1]);
  });
  const k0 = Math.ceil(lo / PROFILE_STEP);
  const z = new Float64Array(Math.max(0, Math.floor(hi / PROFILE_STEP) - k0 + 1)).fill(-Infinity);
  const inX = (a: number) => w[a * 3] >= band[0] && w[a * 3] <= band[1];
  const cut = (a: number, b: number) => {
    if (!inX(a) && !inX(b)) return;
    let [ya, za, yb, zb] = [w[a * 3 + 1], w[a * 3 + 2], w[b * 3 + 1], w[b * 3 + 2]];
    if (ya > yb) [ya, za, yb, zb] = [yb, zb, ya, za];
    for (let k = Math.ceil(ya / PROFILE_STEP); k * PROFILE_STEP <= yb; k++) {
      const at = yb - ya < 1e-12 ? Math.max(za, zb) : za + ((zb - za) * (k * PROFILE_STEP - ya)) / (yb - ya);
      const j = k - k0;
      if (j >= 0 && j < z.length && at > z[j]) z[j] = at;
    }
  };
  const ix = m.index;
  for (let t = 0; t < ix.length; t += 3) {
    cut(ix[t], ix[t + 1]);
    cut(ix[t + 1], ix[t + 2]);
    cut(ix[t + 2], ix[t]);
  }
  return { k0, z };
}

/** A turn about X that stands a unit cushion up (its thickness, unit +Y, toward +Z) and
 *  leans its top back by `lean` radians. */
export function standUp(lean: number): V3 {
  return [Math.PI / 2 - lean, 0, 0];
}

/** How tall a scatter cushion of side 1 and thickness `share` stands when leaned back by
 *  `lean`: its CLOTH's height, measured off the mesh, not its turned box's. A cushion's
 *  height is linear in its size, so dividing the room above its seat by this sizes it to
 *  reach that limit exactly. The box's height (`share·sin + cos`) is the obvious cap and
 *  overstates the cloth by its rounded corners, so a cushion capped by it stopped short of
 *  the line it was sized to, by an amount no test of the cloth could see. */
export function standingHeight(share: number, lean: number): number {
  const { lo, hi } = meshExtent(CUSHION_MESH.scatter, [1, share, 1], standUp(lean));
  return hi[1] - lo[1];
}

/** How far a cushion settles into what it rests on and against, metres. Cloth gives; a
 *  cushion balanced on the very top of another reads as a prop placed on a shelf. */
export const CUSHION_SINK = 0.012;

/** A scatter cushion stood up and leaning back against a face at `backZ`, sitting on a
 *  surface at `seatY` — against a sofa's back, in front of a bed's pillows. Its own bottom
 *  seam is on the seat and its own back on the face, each settled in by `CUSHION_SINK`. */
export function leaningCushion(x: number, w: number, thick: number, tall: number, lean: number, seatY: number, backZ: number): SoftItem {
  const size: V3 = [w, thick, tall];
  const rot = standUp(lean);
  const { lo } = meshExtent(CUSHION_MESH.scatter, size, rot);
  return { pos: [x, seatY - lo[1] - CUSHION_SINK, backZ - lo[2] - CUSHION_SINK], size, rot };
}

// ─── Sofa ────────────────────────────────────────────────────────────────────

/** How far a sofa's back cushions lean back, and its scatter cushions. */
export const SOFA_BACK_LEAN = 0.08;
export const THROW_LEAN = 0.3;

/** A sofa's frame and its cushions, at its own `dimMM`.
 *
 *  The frame numbers are the ones `SofaGeo` always drew by, moved here so the scatter
 *  cushions can be placed against them where a test can check it. A sofa gets a scatter
 *  cushion in each end seat when its back is tall enough to lean one on, each sized to the seat and the back it leans on and in a tone taken from the piece's
 *  id, so a sofa keeps its cushions across a reload. */
export function sofaForm(part: { id: string; dimMM: readonly number[] }) {
  const w = part.dimMM[0] / 1000;
  const d = part.dimMM[1] / 1000;
  const h = part.dimMM[2] / 1000;
  const arm = Math.min(0.18, w * 0.12);
  const legH = 0.1;
  const seatTop = Math.min(0.46, Math.max(0.34, h * 0.5));
  const innerW = Math.max(0.4, w - arm * 2);
  const backTh = Math.min(0.2, d * 0.2);
  const seatH = 0.2;
  const seatY = seatTop + 0.06;
  const seatD = d * 0.72;
  const backH = (h - seatTop) * 0.82;
  const backT = 0.16;
  const backY = seatTop + (h - seatTop) * 0.45;
  const backZ = -d * 0.3;
  const cushionTop = seatY + seatH / 2;
  // The back cushion's front face, where its centre plane is, plus half its thickness.
  const backFront = backZ + backT / 2;
  const s = Math.min(0.45, (h - cushionTop + CUSHION_SINK) / standingHeight(0.3, THROW_LEAN), innerW * 0.38);
  const thick = s * 0.3;
  const throws: SoftItem[] = [];
  // Two, one in each end seat, or none. There is no one-cushion sofa: `s` is at most
  // 0.38 of the seat, so two of them and the 0.2 m between fit any seat wider than
  // 0.83 m, and the narrowest sofa the band allows has 0.91.
  if (s >= 0.2) {
    for (const side of [-1, 1]) {
      const x = side * (innerW / 2 - s / 2 - 0.04);
      throws.push({ ...leaningCushion(x, s, thick, s, THROW_LEAN, cushionTop, backFront), tone: Math.floor(softHash(part.id, `throw${side}`) * 64) });
    }
  }
  return { w, d, h, arm, legH, seatTop, innerW, backTh, seatH, seatY, seatD, backH, backT, backY, backZ, throws };
}

// ─── Bed ─────────────────────────────────────────────────────────────────────

/** How far in from the frame's side and ends the mattress stands, metres a side. Not a
 *  share of the width: at 2% a single bed's mattress side rose inside the frame's 30 mm
 *  rounded edge, and the line where one met the other ran along a curve. */
export const MATTRESS_INSET = 0.04;
/** The headboard's thickness, metres. It stands on the bed's head line, half each side. */
export const HEADBOARD_T = 0.05;

/** A bed's layers at its own `dimMM`, in the bed's frame (head at −Z): the mattress, the
 *  pillows, a scatter cushion per sleeper, the duvet and the sheet turned back over it.
 *
 *  `pillows` is the `bedPillows` answer the caller already has — one pillow, or two from
 *  1.3 m — passed in rather than imported, so the count has one home and that home is
 *  `lib/layout-rules.ts`, which the nightstands read as well.
 *
 *  The pillows lie on the mattress with their backs to the headboard. They used to be
 *  tipped 10° to look propped, and a rigid tilt rests on ONE edge: a 500 mm pillow touched
 *  the mattress along its front seam and stood 90 mm clear of it at the headboard, an air
 *  wedge under every pillow that read, from the side, as linen floating over the bed. A
 *  real pillow is soft and settles flat, so these do, sunk `CUSHION_SINK / 2` in; a scatter
 *  cushion stands in front of each on the turned-back sheet, sized so it stays below
 *  `SCATTER_TOP` of the bed's height — the headboard is drawn to 1.4 h, and a cushion
 *  showing over it reads as a bed with no headboard. */
export const SCATTER_TOP = 1.3;

/** A bed pillow's loft, metres, at the smallest and largest bed: 0.27 of the bed's height
 *  between them, 162 mm on the Library's 600. */
export const PILLOW_LOFT = { min: 0.08, max: 0.18 } as const;

export function bedForm(part: { id: string; dimMM: readonly number[] }, pillows: { w: number; xs: readonly number[] }) {
  return bedMemo(part.id, part.dimMM[0], part.dimMM[1], part.dimMM[2], pillows.w, pillows.xs.join(','));
}

const bedMemo = memoLast(
  (id: string, wMM: number, dMM: number, hMM: number, pw: number, xsKey: string) => {
    const w = wMM / 1000;
    const d = dMM / 1000;
    const h = hMM / 1000;
    const xs = xsKey.split(',').map(Number);
    const frameTop = h * 0.4;
    const mattress = { size: [w - 2 * MATTRESS_INSET, h * 0.35, d - 2 * MATTRESS_INSET] as V3, y: h * 0.5 };
    const top = mattress.y + mattress.size[1] / 2;
    // A pillow's loft is a pillow's, not a share of the bed: 0.15 h was 75 mm on the
    // Library bed, 22 mm above the sheet turned back in front of it, so the scatter
    // cushions had nothing to lean on.
    const pt = Math.min(PILLOW_LOFT.max, Math.max(PILLOW_LOFT.min, h * 0.27));
    const pd = d * 0.25;
    // Its back seam against the headboard's face, its underside on the mattress.
    const reach = meshExtent(CUSHION_MESH.pillow, [pw, pt, pd]);
    const pz = -d / 2 + HEADBOARD_T / 2 - reach.lo[2] - CUSHION_SINK;
    const pillowY = top - reach.lo[1] - CUSHION_SINK / 2;
    const pillowItems: SoftItem[] = xs.map((x) => ({ pos: [x, pillowY, pz], size: [pw, pt, pd] }));
    const pillowFront = pz + reach.hi[2];
    const duvet = duvetMesh(w, d, h, pillowFront - 0.02, frameTop);
    const foldTop = duvet.fold.pos[1] + duvet.fold.size[1] / 2;
    // Every pillow is the same pillow moved along X, so one cushion is found and each one
    // is it moved the same way.
    const one = scatterOnPillow(pw, h, foldTop, pillowFront, { pos: [0, pillowY, pz], size: [pw, pt, pd] });
    const scatter: SoftItem[] = one
      ? xs.map((x, i) => ({ ...one, pos: [x, one.pos[1], one.pos[2]] as V3, tone: Math.floor(softHash(id, `scatter${i}`) * 64) }))
      : [];
    return { w, d, h, frameTop, mattress, top, pillows: pillowItems, scatter, duvet: duvet.mesh, fold: duvet.fold };
  },
  (...a) => a.join('|'),
);

/** The duvet, as a cloth laid over the mattress from just short of the pillows to the
 *  foot and falling over both sides and the foot to a level hem.
 *
 *  Built as a tablecloth is: flat coordinates over the cloth, wrapped round a rounded
 *  edge onto the top face of the mattress. A point's distance beyond the top rectangle
 *  is how far down the drape it lies, so at the two foot corners the cloth falls as a
 *  cone and the hem stays level; past the hem it turns in by `DUVET_LIP`, so the edge
 *  shows a thickness rather than a sheet of paper. A quilted puff on the top and soft
 *  folds in the fall. Inside the bed's outline on both floor axes (the drop stands a
 *  centimetre inside the frame's side), and above the frame, which it would otherwise
 *  hang through. */
export const DUVET_LIP = 0.02;
/** How far in front of where a scatter cushion meets its pillow its centre must be, metres,
 *  for the pillow to be holding it up rather than balancing it. */
export const SCATTER_SETTLE = 0.015;

/** The most a bed's scatter cushion lies back, radians: past this it is lying down. */
const SCATTER_LEAN_MAX = 1.25;

/** A bed's scatter cushion, centred on `pillow`, its foot on the turned-back sheet and its
 *  back lying on the pillow, or `null` when the bed is too low to carry one.
 *
 *  Stood up against the pillow at the sofa's `THROW_LEAN`, it met the pillow low on its front
 *  edge, a few centimetres above the sheet, with its centre BEHIND that point at every size
 *  the bed sweep in `tests/soft-goods.test.ts` reaches: a cushion that would fall back onto the pillow, standing in the air
 *  instead — the floating the user reported third. A sofa's back is tall enough to hold a
 *  cushion that upright; a pillow lying flat is not. So it lies back as far as it would
 *  fall: until its centre is in front of where its back meets the pillow, by
 *  `SCATTER_SETTLE`, so it lies between the two things holding it up. How far that is
 *  depends on the pillow, so it is searched rather than set.
 *
 *  Sized as it would stand, to the largest that stood up would stay below `SCATTER_TOP`, so
 *  it is one cushion whichever way it lies. */
function scatterOnPillow(pw: number, h: number, foldTop: number, pillowFront: number, pillow: SoftItem): SoftItem | null {
  const x = pillow.pos[0];
  const share = 0.28;
  const cs = Math.min(0.42, pw * 0.62, (SCATTER_TOP * h - foldTop + CUSHION_SINK) / standingHeight(share, THROW_LEAN));
  if (cs < 0.2) return null;
  // The pillow does not move while the cushion turns, so it is cut once. The cushion turns
  // only about X, so the band of its width that faces the pillow is the same at every lean.
  const band = sharedBand({ pos: [x, 0, 0], size: [cs, 0, 0] }, pillow);
  if (!band) return null;
  const front = depthProfile(CUSHION_MESH.pillow, pillow, band, 1);
  const at = (lean: number) => {
    // Its foot on the sheet, then moved back until it rests on its pillow.
    const c = leaningCushion(x, cs, cs * share, cs, lean, foldTop, pillowFront);
    const rest = restOn(CUSHION_MESH.scatter, c, band, front, CUSHION_SINK);
    const item: SoftItem = { ...c, pos: [x, c.pos[1], c.pos[2] + (rest?.gap ?? 0)] };
    return { item, held: !!rest && item.pos[2] - rest.meets >= SCATTER_SETTLE };
  };
  // Coarse, then fine across the step it was first held in: the first lean that holds it.
  let lean = THROW_LEAN;
  while (lean < SCATTER_LEAN_MAX && !at(lean).held) lean = Math.min(SCATTER_LEAN_MAX, lean + 0.05);
  for (let fine = Math.max(THROW_LEAN, lean - 0.05); fine < lean; fine += 0.01) {
    const r = at(fine);
    if (r.held) return r.item;
  }
  return at(lean).item;
}

/** How far the duvet's fall stands out from the mattress's side, metres. */
export const DUVET_LOFT = 0.022;
const DUVET_FOLD_AMP = 0.008;

function duvetMesh(w: number, d: number, h: number, headZ: number, frameTop: number): { mesh: SoftMeshData; fold: SoftItem } {
  const mw = w / 2 - MATTRESS_INSET;
  const mattressTop = h * 0.675;
  const t = Math.min(0.035, h * 0.06);
  const yTop = mattressTop + t;
  const side = mw + DUVET_LOFT;
  const foot = d / 2 - MATTRESS_INSET + DUVET_LOFT;
  const R = Math.min(0.05, t * 1.2 + 0.01);
  const ax = side - R;
  const bz = foot - R;
  const hem = frameTop + 0.012;
  const arc = (R * Math.PI) / 2;
  const fall = Math.max(0, yTop - R - hem);
  const L = arc + fall;
  const L2 = L + DUVET_LIP;
  // Quilting cells close to 300 mm, a whole number across the top.
  const cellA = (2 * ax) / Math.max(1, Math.round((2 * ax) / 0.3));
  const cellB = (bz - headZ) / Math.max(1, Math.round((bz - headZ) / 0.3));
  const as = axis([
    [-ax - L2, -ax, 0.012],
    [-ax, ax, 0.035],
    [ax, ax + L2, 0.012],
  ]);
  const bs = axis([
    [headZ, bz, 0.035],
    [bz, bz + L2, 0.012],
  ]);
  const b = new Builder();
  b.grid(as, bs, (a, z) => {
    const dx = Math.max(Math.abs(a) - ax, 0);
    const dz = Math.max(z - bz, 0);
    const dist = Math.hypot(dx, dz);
    const ex = Math.sign(a) * Math.min(Math.abs(a), ax);
    const ez = Math.min(z, bz);
    if (dist === 0) {
      // On top: the quilting puffs, highest mid-cell, and a gentle crown across the bed.
      const qa = Math.sin((Math.PI * (a + ax)) / cellA) ** 2;
      const qb = Math.sin((Math.PI * (z - headZ)) / cellB) ** 2;
      const crown = 0.006 * (1 - (a / ax) ** 2);
      return [a, yTop + 0.007 * qa * qb + crown, z];
    }
    const nx = (Math.sign(a) * dx) / dist;
    const nz = dz / dist;
    const s = Math.min(dist, L2);
    let out: number;
    let down: number;
    if (s <= arc) {
      out = R * Math.sin(s / R);
      down = R * (1 - Math.cos(s / R));
    } else if (s <= L) {
      out = R;
      down = R + (s - arc);
    } else {
      out = R - (s - L);
      down = R + fall;
    }
    // Soft folds in the fall, deepest at the hem, running along the edge they hang from.
    const k = fall > 0 ? clamp01((Math.min(s, L) - arc) / fall) : 0;
    const along = nz * a + Math.abs(nx) * z;
    const fold = DUVET_FOLD_AMP * k * Math.sin((2 * Math.PI * along) / 0.23 + 0.7) * (0.6 + 0.4 * Math.sin((2 * Math.PI * along) / 0.71 + 2.1));
    return [ex + nx * (out + fold), yTop - down, ez + nz * (out + fold)];
  });
  // The sheet turned back over the duvet at the head: a soft band the width of the top.
  const foldD = Math.min(0.24, (bz - headZ) * 0.3);
  const fold: SoftItem = { pos: [0, yTop + 0.012, headZ + foldD / 2], size: [2 * side, 0.03, foldD] };
  return { mesh: b.done(), fold };
}

// ─── Garments ────────────────────────────────────────────────────────────────
//
// One unit garment per kind, hung from its top: thickness on X, the drop on Y (shoulders at
// +0.5, hem at −0.5) and the width on Z, so a garment on a rail is placed by the
// `[thick, length, width]` box `clothesRail` already gives it. The outline is a half-width
// along the drop — a shirt's sloping shoulders and sleeves, a dress's bodice and flared
// hem — and the thickness is a lens across the width with folds running down it. Closed at
// the shoulders, where it folds over its hanger, open at the hem, as clothes are.

export const GARMENT_KINDS = ['shirt', 'trousers', 'dress', 'coat'] as const;
export type GarmentKind = (typeof GARMENT_KINDS)[number];

/** Which garment a rail's seeded `tone` hangs, for a long or a short one. The colour
 *  reads `tone % palette`; the kind reads the tone's high bits, so the two vary
 *  independently and the rail's draw sequence is untouched. */
export function garmentKind(long: boolean, tone: number): GarmentKind {
  const k = Math.floor(tone / 8);
  if (long) return k % 2 === 1 ? 'coat' : 'dress';
  return k % 3 === 2 ? 'trousers' : 'shirt';
}

/** Half-width (of a unit width) along the drop `t`, 0 at the shoulders, 1 at the hem. */
const GARMENT_OUTLINE: Readonly<Record<GarmentKind, ReadonlyArray<readonly [number, number]>>> = {
  shirt: [[0, 0.12], [0.12, 0.5], [0.48, 0.5], [0.6, 0.4], [1, 0.38]],
  trousers: [[0, 0.22], [0.05, 0.3], [1, 0.25]],
  dress: [[0, 0.17], [0.1, 0.3], [0.32, 0.25], [1, 0.5]],
  coat: [[0, 0.14], [0.1, 0.5], [0.62, 0.5], [0.7, 0.46], [1, 0.47]],
};
/** How many folds run down each kind, and how deep they are as a share of its thickness.
 *  `n` is the typical count across the width; each drape variant draws its own folds
 *  around it, so no two garments on a rail repeat the same ridges. */
const GARMENT_FOLDS: Readonly<Record<GarmentKind, { n: number; amp: number }>> = {
  shirt: { n: 3, amp: 0.3 },
  trousers: { n: 2, amp: 0.24 },
  dress: { n: 5, amp: 0.38 },
  coat: { n: 3, amp: 0.22 },
};

export function garmentHalfWidth(kind: GarmentKind, t: number): number {
  return keyed(GARMENT_OUTLINE[kind], t);
}

/** Where a shirt's or a coat's sleeves hang beside its body: the run of the drop they cover
 *  and where across the width they meet the body, as a share of the half-width. */
export const SLEEVES: Partial<Record<GarmentKind, { from: number; to: number; seam: number }>> = {
  shirt: { from: 0.12, to: 0.48, seam: 0.76 },
  coat: { from: 0.1, to: 0.62, seam: 0.8 },
};

/** The deepest a sleeve's crease goes, as a share of the garment's thickness, and how wide
 *  it is across the width. A sleeve hangs AGAINST the body, so the line between them is a
 *  soft valley a finger wide, not a cut: the first version was 0.6 deep and 0.05 wide,
 *  which drew a hard dark rule down both sides of every shirt. */
export const SLEEVE_CREASE = 0.32;
const SLEEVE_CREASE_WIDTH = 0.1;

/** How deep the crease is, as a share of the garment's thickness, between a sleeve and the
 *  body it hangs against at `s` across (-1 to 1) and `t` down: the line that makes a
 *  sleeve read as a sleeve rather than a wider body. Nothing outside the sleeves' run. */
export function sleeveCrease(kind: GarmentKind, s: number, t: number): number {
  const sl = SLEEVES[kind];
  if (!sl) return 0;
  const run = smooth(clamp01((t - sl.from) / 0.06)) * smooth(clamp01((sl.to - t) / 0.06));
  return SLEEVE_CREASE * run * Math.exp(-(((Math.abs(s) - sl.seam) / SLEEVE_CREASE_WIDTH) ** 2));
}

/** The most a sleeve's tube lifts the garment's thickness above the body's lens, which is
 *  1 at the centre; the lens is scaled down by it so the garment still fits its box. */
export const SLEEVE_TUBE_MAX = 1.08;

/** How thick a sleeve holds the cloth at `s` across and `t` down, on the body lens's scale:
 *  a round tube centred halfway between the seam and the edge, as tall as the sleeve's run.
 *  0 where there is no sleeve. */
export function sleeveTube(kind: GarmentKind, s: number, t: number): number {
  const sl = SLEEVES[kind];
  if (!sl) return 0;
  const run = smooth(clamp01((t - sl.from) / 0.05)) * smooth(clamp01((sl.to - t) / 0.05));
  const half = (1 - sl.seam) / 2;
  const off = (Math.abs(s) - (sl.seam + half)) / (half * 1.1);
  return run * SLEEVE_TUBE_MAX * Math.sqrt(Math.max(0, 1 - off * off));
}

/** How many drapes each kind is built in. A rail picks one per garment by seed, so
 *  neighbours hang differently while a rail of any length still draws in a few batches. */
export const DRAPE_VARIANTS = 3;

/** One fold of a hanging garment: a ridge across the width, `f` ridges to the width,
 *  at phase `phase`, drifting `lean` of a ridge sideways from shoulder to hem. */
type Fold = { f: number; phase: number; amp: number; lean: number };

/** The folds of one drape: two to three ridges at irregular spacing and depth around the
 *  kind's `n`. Real cloth on a hanger falls in pipe folds from the hanger's two ends,
 *  uneven, and opening out toward the hem; a single sine at one spacing is the ruled
 *  corduroy look this replaced. Deterministic per kind and variant. */
export function garmentFolds(kind: GarmentKind, variant: number): Fold[] {
  const { n } = GARMENT_FOLDS[kind];
  const r = (salt: string) => softHash(`${kind}:${variant}`, salt);
  const folds: Fold[] = [
    // the main folds, near the kind's own count
    { f: n * (0.8 + 0.4 * r('f0')), phase: 2 * Math.PI * r('p0'), amp: 0.62, lean: 0.5 * (r('l0') - 0.5) },
    // a broader, shallower swing of the whole panel
    { f: Math.max(1, n * 0.5) * (0.8 + 0.4 * r('f1')), phase: 2 * Math.PI * r('p1'), amp: 0.28, lean: 0.4 * (r('l1') - 0.5) },
    // and a finer ripple, mostly near the hem
    { f: n * (1.7 + 0.6 * r('f2')), phase: 2 * Math.PI * r('p2'), amp: 0.16, lean: 0.8 * (r('l2') - 0.5) },
  ];
  return folds;
}

/** The fold offset, as a share of the garment's thickness, at `s` across (-1 to 1) and `t`
 *  down: nothing at the shoulders, where the hanger holds the cloth flat, growing to the
 *  hem, where it hangs free. Bounded by `amp` by construction (the fold amplitudes sum to
 *  at most 1.06, scaled by `amp / 1.06`). */
export function garmentFold(kind: GarmentKind, variant: number, s: number, t: number): number {
  const { amp } = GARMENT_FOLDS[kind];
  const grow = 0.2 + 0.8 * smooth(t / 0.7);
  let sum = 0;
  for (const fold of garmentFolds(kind, variant)) {
    const ripple = fold.amp < 0.2 ? smooth(t / 0.9) : 1;
    sum += fold.amp * ripple * Math.sin(Math.PI * fold.f * (s + 1) + fold.phase + 2 * Math.PI * fold.lean * t);
  }
  return 0.5 * amp * grow * (sum / 1.06);
}

/** Half the garment's thickness at `s` across and `t` down, as a share of its box, before
 *  the folds move it. It grows from nothing at the fold over the hanger, so the top is
 *  closed; a sleeve is a tube hanging beside the body, so outside its seam the cloth stands
 *  proud rather than thinning to the edge. At most `0.5 × (1 − amp)`, which with the folds'
 *  `0.5 × amp` keeps every garment inside its box. */
export function garmentLens(kind: GarmentKind, s: number, t: number): number {
  const { amp } = GARMENT_FOLDS[kind];
  const body = Math.sqrt(Math.max(0, 1 - s * s));
  return ((0.5 * (1 - amp)) / SLEEVE_TUBE_MAX) * Math.max(body, sleeveTube(kind, s, t)) * Math.sqrt(smooth(t / 0.14)) * (1 - sleeveCrease(kind, s, t));
}

function buildGarment(kind: GarmentKind, variant: number): SoftMeshData {
  const { amp } = GARMENT_FOLDS[kind];
  const across = even(-1, 1, 24);
  const down = even(0, 1, 30);
  const b = new Builder();
  for (const sign of [1, -1] as const) {
    b.grid(
      across,
      down,
      (s, t) => {
        const lens = garmentLens(kind, s, t);
        const fold = garmentFold(kind, variant, s, t);
        // The folds take up cloth: the hem pulls in a little where it folds deepest, so the
        // outline is not a ruler-straight edge either.
        const hw = garmentHalfWidth(kind, t) * (1 - 0.06 * smooth(t) * Math.abs(fold) / Math.max(1e-9, 0.5 * amp));
        return [sign * lens + fold, 0.5 - t, s * hw];
      },
      sign < 0,
    );
  }
  return b.done();
}

/** Every drape of every kind, indexed `[kind][variant]`. */
export const GARMENT_MESH: Readonly<Record<GarmentKind, readonly SoftMeshData[]>> = {
  shirt: Array.from({ length: DRAPE_VARIANTS }, (_, v) => buildGarment('shirt', v)),
  trousers: Array.from({ length: DRAPE_VARIANTS }, (_, v) => buildGarment('trousers', v)),
  dress: Array.from({ length: DRAPE_VARIANTS }, (_, v) => buildGarment('dress', v)),
  coat: Array.from({ length: DRAPE_VARIANTS }, (_, v) => buildGarment('coat', v)),
};

/** Which drape a garment hangs in, seeded per garment. */
export function garmentDrape(seed: string): number {
  return Math.floor(softHash(seed, 'drape') * DRAPE_VARIANTS) % DRAPE_VARIANTS;
}

// ─── Shoes ───────────────────────────────────────────────────────────────────
//
// A unit shoe in two parts, each filling its own box: a sole, the foot's outline extruded,
// and an upper standing on it, heel at −Z and toe at +Z, height on +Y. The upper is a run
// of arched cross-sections along the foot, each as wide as the outline there and as tall as
// the kind's profile, with the foot opening pressed down into the top; a lining mesh, drawn
// dark, sits at the floor of that opening so it reads as a way in rather than a dent.

export const SHOE_KINDS = ['loafer', 'trainer', 'boot'] as const;
export type ShoeKind = (typeof SHOE_KINDS)[number];

/** The foot's half-width at `u` along it (0 heel, 1 toe), as a share of the box's: round
 *  at both ends, widest across the ball. */
export function footHalfWidth(u: number): number {
  const c = Math.abs(2 * clamp01(u) - 1);
  const ends = Math.pow(Math.max(0, 1 - c ** 3), 1 / 3);
  const ball = keyed([[0, 0.8], [0.3, 0.84], [0.66, 1], [1, 0.8]], u);
  return 0.5 * ends * ball;
}

type ShoeShape = {
  /** height of the upper's crown along the foot, as a share of the box */
  top: ReadonlyArray<readonly [number, number]>;
  /** the foot opening: its centre and half-length along the foot, and the height of its floor */
  open: { at: number; half: number; floor: number };
};

const SHOE_SHAPE: Readonly<Record<ShoeKind, ShoeShape>> = {
  loafer: { top: [[0, 0.82], [0.3, 0.84], [0.55, 1], [0.8, 0.78], [1, 0.52]], open: { at: 0.27, half: 0.24, floor: 0.2 } },
  trainer: { top: [[0, 0.9], [0.12, 1], [0.3, 0.86], [0.45, 0.96], [0.7, 0.62], [0.9, 0.5], [1, 0.42]], open: { at: 0.24, half: 0.17, floor: 0.24 } },
  boot: { top: [[0, 1], [0.38, 1], [0.6, 0.36], [0.85, 0.3], [1, 0.22]], open: { at: 0.2, half: 0.17, floor: 0.7 } },
};

/** The shape a cross-section rises in: steep sides, a rounded crown. */
const ARCH = 0.35;

function shoeOpening(kind: ShoeKind, u: number): number {
  const { at, half } = SHOE_SHAPE[kind].open;
  const r = (u - at) / half;
  return Math.sqrt(Math.max(0, 1 - r * r));
}

const UPPER_US = even(0, 1, 28).map((t) => 0.5 - 0.5 * Math.cos(Math.PI * t));
const UPPER_THETAS = even(0, Math.PI, 16);

/** How high the upper stands over its sole at one sample, as a share of the crown table. */
function upperRise(kind: ShoeKind, th: number, u: number): number {
  const shape = SHOE_SHAPE[kind];
  const crown = keyed(shape.top, u);
  const rise = Math.pow(Math.sin(th), ARCH);
  const dip = Math.max(0, crown - shape.open.floor) * shoeOpening(kind, u) * Math.sin(th) ** 4;
  return crown * rise - dip;
}

/** The highest sample of each upper. Dividing by it is what makes an upper fill its box's
 *  height EXACTLY: the crown table peaks at 1 only where the collar does not dip into it,
 *  and the trainer's tallest undipped crown is its 0.96 toe cap — drawn as it was, a
 *  trainer stood 4% short of the height `shoeRow` sizes it to. */
const UPPER_PEAK: Readonly<Record<ShoeKind, number>> = Object.fromEntries(
  SHOE_KINDS.map((k) => [k, Math.max(...UPPER_US.flatMap((u) => UPPER_THETAS.map((th) => upperRise(k, th, u))))]),
) as Record<ShoeKind, number>;

function buildUpper(kind: ShoeKind): SoftMeshData {
  const b = new Builder();
  b.grid(UPPER_THETAS, UPPER_US, (th, u) => [footHalfWidth(u) * Math.cos(th), -0.5 + upperRise(kind, th, u) / UPPER_PEAK[kind], u - 0.5]);
  return b.done();
}

function buildLining(kind: ShoeKind): SoftMeshData {
  const { at, half, floor } = SHOE_SHAPE[kind].open;
  const b = new Builder();
  const rs = even(0, 1, 4);
  const as = even(0, 2 * Math.PI, 18);
  // On the collar's floor, scaled with the upper it lines.
  const y = -0.5 + (floor + 0.01) / UPPER_PEAK[kind];
  b.grid(as, rs, (a, r) => {
    const u = at + half * 0.92 * r * Math.sin(a);
    const x = footHalfWidth(u) * 0.55 * r * Math.cos(a);
    return [x, y, u - 0.5];
  });
  return b.done();
}

/** How far a sole's tread lifts off the ground toward the toe, as a share of its
 *  thickness: a worn shoe's toe spring, so the toe does not sit flat as a brick's would. */
export const TOE_SPRING = 0.5;
export function toeSpring(u: number): number {
  return TOE_SPRING * smooth(clamp01((u - 0.78) / 0.22));
}

function buildSole(): SoftMeshData {
  const us = even(0, 1, 28).map((t) => 0.5 - 0.5 * Math.cos(Math.PI * t));
  const b = new Builder();
  // Side wall: round the outline, bottom to top.
  const ring = [...us.map((u) => [footHalfWidth(u), u] as const), ...[...us].reverse().map((u) => [-footHalfWidth(u), u] as const)];
  b.grid(
    ring.map((_, i) => i),
    [-0.5, 0.5],
    (i, y) => {
      const [x, u] = ring[i];
      return [x, y < 0 ? y + toeSpring(u) : y, u - 0.5];
    },
  );
  // Top and bottom: across the outline at each station.
  for (const y of [0.5, -0.5]) {
    b.grid(
      [-1, 1],
      us,
      (s, u) => [s * footHalfWidth(u), y < 0 ? y + toeSpring(u) : y, u - 0.5],
      y < 0,
    );
  }
  return b.done();
}

export const SHOE_UPPER_MESH: Readonly<Record<ShoeKind, SoftMeshData>> = {
  loafer: buildUpper('loafer'),
  trainer: buildUpper('trainer'),
  boot: buildUpper('boot'),
};
export const SHOE_LINING_MESH: Readonly<Record<ShoeKind, SoftMeshData>> = {
  loafer: buildLining('loafer'),
  trainer: buildLining('trainer'),
  boot: buildLining('boot'),
};
export const SHOE_SOLE_MESH: SoftMeshData = buildSole();

/** A shoe as a rack places it (`shoeRow`'s box), for the helpers below. */
type PlacedShoe = { tier: number; kind: ShoeKind; side: -1 | 1; pos: V3; size: V3 };

/** The largest a shoe is turned toes-out, radians: its heel swings in by half its length
 *  times this, which a pair's 12 mm gap has to hold for both shoes. */
export const SHOE_SPLAY_MAX = 0.035;
/** The furthest a shoe is set forward or back of its partner. */
export const SHOE_NUDGE_MAX = 0.006;

/** How a shoe has been set down: turned a little toes-out, and a little forward or back of
 *  its partner, so a pair is a pair someone put there rather than two parts on a grid.
 *  Seeded by the rack and the shoe's place on it, so its sole and its upper agree. */
export function shoePose(rackId: string, b: PlacedShoe): { yaw: number; dz: number } {
  const key = `${b.tier}:${b.pos[0].toFixed(4)}`;
  const yaw = b.side * SHOE_SPLAY_MAX * (0.45 + 0.55 * softHash(rackId, `yaw${key}`));
  const dz = SHOE_NUDGE_MAX * (2 * softHash(rackId, `dz${key}`) - 1);
  return { yaw, dz };
}

/** A part of a shoe beyond its sole and upper, in the rack tier's frame. */
export type ShoeTrim = { pos: V3; size: V3; rot: V3 };

/** Where a trainer's lace bars go along its foot (0 heel, 1 toe): in front of the opening. */
const LACE_US = [0.45, 0.5, 0.55, 0.6, 0.65];

/** A trainer's laces and tongue, on its upper as `shoePose` sets it down: five bars across
 *  the vamp in front of the opening, and the tongue standing up out of the opening's front
 *  edge. Other kinds have none. */
export function shoeTrim(upper: PlacedShoe, pose: { yaw: number; dz: number }): { laces: ShoeTrim[]; tongue: ShoeTrim[] } {
  if (upper.kind !== 'trainer') return { laces: [], tongue: [] };
  const [sx, sy, sz] = upper.size;
  const c = Math.cos(pose.yaw);
  const sn = Math.sin(pose.yaw);
  const at = (lz: number, y: number): V3 => [upper.pos[0] + lz * sn, upper.pos[1] + y, upper.pos[2] + pose.dz + lz * c];
  const crownY = (u: number) => (-0.5 + upperRise('trainer', Math.PI / 2, u) / UPPER_PEAK.trainer) * sy;
  const laces = LACE_US.map((u) => ({
    // on the crown, but never proud of the box the rack gave the shoe
    pos: at((u - 0.5) * sz, Math.min(crownY(u) + 0.0015, sy / 2 - 0.0015)),
    size: [footHalfWidth(u) * sx, 0.003, 0.005] as V3,
    rot: [0, pose.yaw, 0] as V3,
  }));
  const { at: open, half } = SHOE_SHAPE.trainer.open;
  const front = open + half;
  // from the opening's floor to a little above the collar in front of it
  const floorY = (-0.5 + SHOE_SHAPE.trainer.open.floor / UPPER_PEAK.trainer) * sy;
  const tongueH = Math.min(crownY(front) + 0.006, sy / 2) - floorY;
  const tongue = [{
    pos: at((front - 0.03 - 0.5) * sz, floorY + tongueH / 2),
    size: [footHalfWidth(front) * sx * 0.8, tongueH, 0.004] as V3,
    rot: [0, pose.yaw, 0] as V3,
  }];
  return { laces, tongue };
}

// ─── Curtain ─────────────────────────────────────────────────────────────────

/** Air between the two panels of a pair, where they meet at the middle. */
export const CURTAIN_PAIR_GAP = 0.008;
/** A curtain this wide or wider hangs as a pair of panels drawn to meet in the middle. */
export const CURTAIN_PAIR_MIN_M = 1.0;
/** A curtain ring's radius, round the rod's centre line: its foot is where the cloth starts. */
export const CURTAIN_RING_R = 0.026;
/** The header: the top band where the cloth is gathered onto the rings. */
const HEADER_M = 0.09;
/** How far below the rod's top the cloth starts, which is where the rings hold it. */
export const CURTAIN_TOP_DROP = 0.04;

export type CurtainPanel = {
  /** The panel's two edges. */
  x0: number;
  x1: number;
  /** Where each fold starts and ends across the panel, ascending, `x0` to `x1`: one fold
   *  (a crest toward the room and one toward the wall) between each pair. */
  folds: number[];
  /** Each fold's depth, as a share of the deepest. */
  depth: number[];
};

/** How a drawn curtain hangs: one panel, or a pair drawn to meet in the middle once it is
 *  wide enough, each with its folds of uneven width and depth. A fold per two pleats of
 *  `moduleCount`, shared between the panels. Seeded by its size, so a curtain keeps its
 *  folds while nothing about it changes. */
export function curtainPanels(dimMM: readonly number[], pleats: number): CurtainPanel[] {
  const w = dimMM[0] / 1000;
  const pair = w >= CURTAIN_PAIR_MIN_M;
  const spans: [number, number][] = pair
    ? [[-w / 2, -CURTAIN_PAIR_GAP / 2], [CURTAIN_PAIR_GAP / 2, w / 2]]
    : [[-w / 2, w / 2]];
  const totalFolds = Math.max(spans.length, Math.round(Math.max(1, pleats) / 2));
  const seed = dimMM.join('x');
  return spans.map(([x0, x1], p) => {
    const k = Math.max(1, Math.round(totalFolds / spans.length));
    const weights = Array.from({ length: k }, (_, i) => 1 + 0.5 * (softHash(seed, `fw${p}:${i}`) - 0.5));
    const sum = weights.reduce((a, b) => a + b, 0);
    const folds = [x0];
    for (const wt of weights) folds.push(folds[folds.length - 1] + ((x1 - x0) * wt) / sum);
    folds[k] = x1;
    const raw = Array.from({ length: k }, (_, i) => 0.72 + 0.28 * softHash(seed, `fd${p}:${i}`));
    // the deepest fold reaches the curtain's full depth; the rest are shallower
    const deepest = Math.max(...raw);
    const depth = raw.map((v) => v / deepest);
    return { x0, x1, folds, depth };
  });
}

/** Where the rings sit on the rod. Drawn: one at each fold's edges, where the cloth
 *  crosses the rod's line, so the cloth falls forward and back between them. Open: the
 *  same rings bunched into the two stacks at the ends of the rod. */
export function curtainRings(dimMM: readonly number[], pleats: number, open = false): number[] {
  const rings = curtainPanels(dimMM, pleats).flatMap((p) => p.folds);
  if (!open) return rings;
  const w = dimMM[0] / 1000;
  const sw = w * CURTAIN_STACK_SHARE;
  const half = Math.ceil(rings.length / 2);
  const stack = (n: number, side: -1 | 1) =>
    Array.from({ length: n }, (_, i) => side * (w / 2 - (n > 1 ? (sw * i) / (n - 1) : 0)));
  return [...stack(half, -1), ...stack(rings.length - half, 1)].sort((a, b) => a - b);
}

/** A curtain as cloth hanging from rings on the rod, at its own `dimMM`. DRAWN (the
 *  default) it hangs in folds across the rod — each fold its own width and depth, pinched
 *  tight in the header and falling open toward the weighted hem, drifting a little off the
 *  vertical on the way down, a panel's edges flatter than its middle. OPEN it is folded up
 *  into two tied-back stacks, one at each end (`buildOpenCurtain`). Inside the curtain's
 *  depth on both sides of its centre plane. */
export const curtainCloth = memoLast(
  buildCurtain,
  (dimMM: readonly number[], pleats: number, open = false) => `${dimMM.join('x')}|${pleats}|${open ? 'open' : 'drawn'}`,
);

/** The share of the rod each stack of an OPEN curtain covers, at the header. The rest
 *  of the cloth is folded into those two stacks, so the window between them is clear. */
export const CURTAIN_STACK_SHARE = 0.2;

/** How far the tie-back pinches an open curtain's stack in toward its outer edge, and
 *  where — a share of the stack's width and of the drop from the hem. */
const TIE_PINCH = 0.4;
const TIE_AT = 0.42;

function buildCurtain(dimMM: readonly number[], pleats: number, open = false): SoftMeshData {
  return open ? buildOpenCurtain(dimMM, pleats) : buildDrawnCurtain(dimMM, pleats);
}

/** Open: the same cloth folded up into a stack at each end of the rod and caught by a
 *  tie-back a little below half its drop — the hourglass a gathered curtain makes. The
 *  folds are deeper than a drawn curtain's, because the same width of cloth now sits in a
 *  fifth of the rod; still inside the curtain's depth, so its box is unchanged. */
function buildOpenCurtain(dimMM: readonly number[], pleats: number): SoftMeshData {
  const w = dimMM[0] / 1000;
  const d = dimMM[1] / 1000;
  const h = dimMM[2] / 1000;
  const sw = w * CURTAIN_STACK_SHARE;
  const n = Math.max(1, Math.ceil(Math.max(1, pleats) / 2));
  const strip = sw / n;
  const amp = Math.max(0, Math.min(d / 2 - 0.002, strip * 0.9));
  const ts = even(0, 1, n * 4);
  const ys = even(-h / 2, h / 2 - 0.04, 24);
  const b = new Builder();
  for (const side of [-1, 1] as const) {
    const outer = side * (w / 2);
    b.grid(
      ts,
      ys,
      (t, y) => {
        const yn = (y + h / 2) / h;
        // 1 at the header and the hem, 1 − TIE_PINCH at the tie-back.
        const pinch = 1 - TIE_PINCH * Math.exp(-(((yn - TIE_AT) / 0.14) ** 2));
        const x = outer - side * t * sw * pinch;
        const xi = t * n * 2;
        const vary = 0.85 + 0.15 * Math.sin(Math.floor(xi / 2) * 2.39 + side);
        return [x, y, amp * vary * Math.sin(Math.PI * xi)];
      },
      side > 0,
    );
  }
  return b.done();
}

function buildDrawnCurtain(dimMM: readonly number[], pleats: number): SoftMeshData {
  const d = dimMM[1] / 1000;
  const h = dimMM[2] / 1000;
  const top = h / 2 - CURTAIN_TOP_DROP;
  const header = Math.min(HEADER_M, (top + h / 2) * 0.1);
  const ys = axis([
    [-h / 2, top - header, Math.max(0.02, h / 18)],
    [top - header, top, 0.015],
  ]);
  const b = new Builder();
  const seed = dimMM.join('x');
  for (const panel of curtainPanels(dimMM, pleats)) {
    const { x0, x1, folds, depth } = panel;
    const k = depth.length;
    const narrowest = Math.min(...folds.slice(1).map((f, i) => f - folds[i]));
    // a fold's crest is a quarter of its width out from the rod's line, at most, and never
    // past the curtain's own depth
    const amp = Math.max(0, Math.min(d / 2 - 0.002, narrowest * 0.24));
    const xs: number[] = [];
    for (let i = 0; i < k; i++) {
      for (const x of even(folds[i], folds[i + 1], 8)) if (xs.length === 0 || x > xs[xs.length - 1] + 1e-12) xs.push(x);
    }
    const edge = Math.min(0.06, (x1 - x0) * 0.1);
    b.grid(xs, ys, (x, y) => {
      // which fold, and how far through it (0 → 2: forward crest, back crest)
      let i = 0;
      while (i < k - 1 && x > folds[i + 1]) i++;
      const phase = (2 * (x - folds[i])) / (folds[i + 1] - folds[i]);
      const yn = (y + h / 2) / (top + h / 2); // 0 at the hem, 1 at the rings
      // tight in the header, opening toward the hem, the hem fullest
      const open = yn > 1 - header / (top + h / 2) ? 0.55 : 0.7 + 0.3 * (1 - yn);
      // folds wander a little off the vertical as they fall: a shift of phase, so the
      // cloth's own x stays where its weave says
      const drift = 0.12 * (1 - yn) * Math.sin(3.1 * yn + 6.28 * softHash(seed, `dr${x0}`));
      const flat = Math.min(1, 0.15 + (0.85 * Math.min(x - x0, x1 - x)) / edge);
      return [x, y, amp * depth[i] * open * flat * Math.sin(Math.PI * (phase + drift))];
    });
  }
  return b.done();
}

// ─── Memo ────────────────────────────────────────────────────────────────────

/** A small most-recent cache for the per-piece meshes. A resize drag asks for a new size
 *  every frame; the cache keeps the last few rather than every size the drag passed. */
export function memoLast<A extends unknown[], R>(fn: (...a: A) => R, key: (...a: A) => string, keep = 24): (...a: A) => R {
  const cache = new Map<string, R>();
  return (...a: A) => {
    const k = key(...a);
    const hit = cache.get(k);
    if (hit !== undefined) {
      cache.delete(k);
      cache.set(k, hit);
      return hit;
    }
    const v = fn(...a);
    cache.set(k, v);
    if (cache.size > keep) cache.delete(cache.keys().next().value as string);
    return v;
  };
}
