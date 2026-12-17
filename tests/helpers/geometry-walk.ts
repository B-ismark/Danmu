// Walks a shape's RENDERED geometry and reports its true horizontal footprint.
//
// Why this exists: `lib/geometry.ts` gives every piece ONE box (or one ellipse),
// and `docs/research/suggest-and-collision.md` § 4.1 says a compound footprint is
// unmeasured. It cannot be measured without a ground truth for what each shape
// actually occupies, and that truth lives in TSX renderers — which is exactly the
// place CLAUDE.md rule 2 says arithmetic hides, because no test can reach it.
//
// It reaches it by CALLING the component functions rather than rendering them: a
// React element is a plain object, so `type(props)` plus a walk of `props.children`
// gives the whole tree with no renderer, no jsdom and no WebGL. Components that use
// hooks cannot be called that way; they are declared below with a reason rather than
// skipped silently, and anything unrecognised is COUNTED and reported, never dropped.
// A run whose `unhandled` is non-empty is measuring less than the shape draws.

import { Euler, Matrix4, Vector3 } from 'three';
import { isValidElement, type ReactNode } from 'react';
import { LEAF_MESH, PLANT_STEM_TAPER } from '@/lib/plant-form';

const UNIT_LEAF: Array<[number, number, number]> = [];
for (let i = 0; i < LEAF_MESH.positions.length; i += 3) {
  UNIT_LEAF.push([LEAF_MESH.positions[i], LEAF_MESH.positions[i + 1], LEAF_MESH.positions[i + 2]]);
}

/** A flat-array mesh as points, once per mesh: a unit cushion is shared by every
 *  instance and every bed. */
const MESH_POINTS = new WeakMap<object, Array<[number, number, number]>>();
function meshPoints(mesh: { positions: readonly number[] }): Array<[number, number, number]> {
  let pts = MESH_POINTS.get(mesh);
  if (!pts) {
    pts = [];
    for (let i = 0; i < mesh.positions.length; i += 3) pts.push([mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]]);
    MESH_POINTS.set(mesh, pts);
  }
  return pts;
}

/** A primitive's footprint: its projection onto the floor, as a convex point set. */
export type Prim = {
  /** what drew it, for attribution in a report */
  kind: string;
  /** XZ points whose convex hull is the floor projection */
  pts: Array<[number, number]>;
  /** vertical extent, so a canopy can be told from a leg */
  y: [number, number];
  /** drawn inside a `Spin`, so what it occupies is the disc it SWEEPS about the
   *  part's Y axis, not where the blade happens to sit at rest. Measured at rest, a
   *  ceiling fan reads as 22% of its own box and the box looks wildly too generous;
   *  swept, it is the inscribed circle the box is drawn around. */
  spun: boolean;
  /** The surface it is drawn in, where the walk can tell: the `surface` (or
   *  `look.surface`) of the innermost component that drew it, or the finish material
   *  inside its mesh. Absent for a plain material the finish never reaches. */
  surface?: string;
};

export type WalkReport = {
  prims: Prim[];
  /** components descended into without calling, and why */
  descended: Record<string, number>;
  /** components deliberately not walked, and why */
  declared: Record<string, number>;
  /** anything the walk did not recognise — MUST be empty for a run to mean anything */
  unhandled: Record<string, number>;
  /** primitives whose floor projection has no area — a plane standing vertically.
   *  They cannot overlap anything, so a shape drawn ENTIRELY from them silently
   *  stops colliding; counted here so that shows up as a number rather than a zero. */
  degenerate: number;
  /** components that threw when called */
  threw: Record<string, string>;
  /** Every surface the piece asks for, as the renderer named it: a preset KEY where it
   *  passed one (`Box`, `FinishMaterial`), or what a preset OBJECT identifies itself as
   *  where it passed that (the instanced sets). An object that cannot say is recorded
   *  as `'<object>'`, never dropped — `tests/part-finish.test.ts` reads this to decide
   *  which pieces get a wood or a fabric control, and a surface it cannot see is a
   *  control that silently goes missing. */
  surfaces: string[];
};

/** Wrappers that animate their children without displacing them at rest.
 *  Descend into `children`; do not call, because they use `useFrame`. */
const ANIMATION_WRAPPERS = new Set(['Sway', 'Spin', 'Billow']);

/** Renders no geometry — a light, or a material component that picks which material to
 *  draw (and may read the store, so must not be called here). Declared rather than
 *  skipped by accident. `MirrorGlass` is a reflecting pane laid on the glass a mirror
 *  form already draws, and it reads the store. It adds no volume, with one exception
 *  `tests/mirror.test.ts` pins: an oval's glass is its front face, so its pane is
 *  `PANE_LIFT_M` (half a millimetre) proud of the stored depth. */
const NO_GEOMETRY = new Set(['PartLight', 'GlassMaterial', 'MirrorGlass']);

/** Components that ARE a material — no geometry, but the surface they name is recorded.
 *  `FinishMaterial` reads the piece's finish from context, so it cannot be called. */
const MATERIALS = new Set(['FinishMaterial']);

const REACT_CONTEXT = Symbol.for('react.context');

/** How a surface prop is recorded: a key as itself, a preset object by the `__key` a
 *  test's stable mock gives it. */
function surfaceName(v: unknown): string | null {
  if (v == null) return null;
  if (typeof v === 'string') return v;
  if (typeof v === 'object') {
    const k = (v as { __key?: unknown }).__key;
    return typeof k === 'string' ? k : '<object>';
  }
  return '<unknown>';
}

const _e = new Euler();
const _v = new Vector3();

function xform(
  base: Matrix4,
  position?: number[],
  rotation?: number[],
  scale?: number | number[],
): Matrix4 {
  const p = position ?? [0, 0, 0];
  const r = rotation ?? [0, 0, 0];
  const s = typeof scale === 'number' ? [scale, scale, scale] : (scale ?? [1, 1, 1]);
  const m = new Matrix4();
  _e.set(r[0] ?? 0, r[1] ?? 0, r[2] ?? 0, 'XYZ');
  m.makeRotationFromEuler(_e);
  m.scale(_v.set(s[0] ?? 1, s[1] ?? 1, s[2] ?? 1));
  m.setPosition(p[0] ?? 0, p[1] ?? 0, p[2] ?? 0);
  return base.clone().multiply(m);
}

function push(out: Prim[], kind: string, local: Array<[number, number, number]>, m: Matrix4, spun: boolean) {
  const pts: Array<[number, number]> = [];
  let lo = Infinity;
  let hi = -Infinity;
  for (const [x, y, z] of local) {
    _v.set(x, y, z).applyMatrix4(m);
    pts.push([_v.x, _v.z]);
    lo = Math.min(lo, _v.y);
    hi = Math.max(hi, _v.y);
  }
  out.push({ kind, pts, y: [lo, hi], spun });
}

const boxCorners = (w: number, h: number, d: number): Array<[number, number, number]> => {
  const c: Array<[number, number, number]> = [];
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1])
    c.push([(sx * w) / 2, (sy * h) / 2, (sz * d) / 2]);
  return c;
};

/** A round primitive as two rings. 64 segments — the projection error is under
 *  0.13% of the radius, a tenth of a millimetre at furniture scale. */
const RING_SEG = 64;
const rings = (rTop: number, rBot: number, h: number): Array<[number, number, number]> => {
  const c: Array<[number, number, number]> = [];
  for (let i = 0; i < RING_SEG; i++) {
    const a = (i / RING_SEG) * Math.PI * 2;
    c.push([Math.cos(a) * rTop, h / 2, Math.sin(a) * rTop]);
    c.push([Math.cos(a) * rBot, -h / 2, Math.sin(a) * rBot]);
  }
  return c;
};

/** A sphere as a lat/long shell — a single ring cannot express a tilt. */
const shell = (r: number): Array<[number, number, number]> => {
  const c: Array<[number, number, number]> = [];
  for (let j = 0; j <= 8; j++) {
    const phi = (j / 8) * Math.PI;
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      c.push([r * Math.sin(phi) * Math.cos(a), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(a)]);
    }
  }
  return c;
};

/** Geometry elements, by R3F host name, to local points. The vocabulary is derived
 *  (`grep -o '<[a-z]*Geometry'`), not recalled; anything outside it lands in
 *  `unhandled` rather than contributing nothing in silence. */
function geometryPoints(type: string, args: unknown[]): Array<[number, number, number]> | null {
  const n = (i: number, d = 0) => (typeof args[i] === 'number' ? (args[i] as number) : d);
  switch (type) {
    case 'boxGeometry':
      return boxCorners(n(0, 1), n(1, 1), n(2, 1));
    case 'cylinderGeometry':
      return rings(n(0, 1), n(1, 1), n(2, 1));
    case 'coneGeometry':
      return rings(0, n(0, 1), n(1, 1));
    case 'sphereGeometry':
      return shell(n(0, 1));
    case 'circleGeometry':
      // A disc in the XY plane, so its own rotation is what puts it on the floor.
      return rings(n(0, 1), n(0, 1), 0).map(([x, y, z]) => [x, z, y] as [number, number, number]);
    case 'planeGeometry':
      return boxCorners(n(0, 1), n(1, 1), 0);
    case 'torusGeometry': {
      // A torus lies in the XY plane with its axis on Z — NOT on Y like a cylinder.
      // Written with the cylinder's orientation first, it put a washing machine's door
      // ring 220 mm through the back of the machine and the row read as a real finding
      // about the app. The tell was that the number did not move with the size.
      //
      // Outer envelope only: the hole is real, but treating the annulus as a disc is
      // the CONSERVATIVE direction, and it is said here rather than assumed.
      const rr = n(0, 1) + n(1, 0);
      const tube = n(1, 0);
      const c: Array<[number, number, number]> = [];
      for (let i = 0; i < RING_SEG; i++) {
        const a = (i / RING_SEG) * Math.PI * 2;
        c.push([Math.cos(a) * rr, Math.sin(a) * rr, tube]);
        c.push([Math.cos(a) * rr, Math.sin(a) * rr, -tube]);
      }
      return c;
    }
    default:
      return null;
  }
}

type AnyProps = Record<string, unknown>;

const REACT_FRAGMENT = Symbol.for('react.fragment');

export function walk(node: ReactNode): WalkReport {
  const rep: WalkReport = { prims: [], descended: {}, declared: {}, unhandled: {}, threw: {}, degenerate: 0, surfaces: [] };
  const noteSurface = (v: unknown) => {
    const s = surfaceName(v);
    if (s) rep.surfaces.push(s);
  };
  const bump = (m: Record<string, number>, k: string) => {
    m[k] = (m[k] ?? 0) + 1;
  };

  /** The surface an element draws its own primitives in, if it names one. */
  const surfaceOf = (n: ReactNode): string | null => {
    if (!isValidElement(n)) return null;
    const props = (n.props ?? {}) as AnyProps;
    if (n.type === 'mesh' || n.type === 'instancedMesh') {
      const kids = ([] as ReactNode[]).concat(props.children as ReactNode).flat(Infinity as 1);
      for (const k of kids) {
        if (!isValidElement(k)) continue;
        const t = k.type as { displayName?: string; name?: string };
        if (typeof k.type !== 'string' && MATERIALS.has(t.displayName ?? t.name ?? '')) {
          return surfaceName((k.props as AnyProps).surface) ?? '';
        }
      }
      // A plain material: drawn in no finishable surface. '' rather than null, so a
      // parent's `look` cannot claim it — a mirror's glass is not its frame's wood.
      return '';
    }
    const pr = props as { surface?: unknown; look?: { surface?: unknown } };
    const t = n.type as { displayName?: string; name?: string };
    if (typeof n.type !== 'string' && (t.displayName ?? t.name) === 'Box') return surfaceName(pr.surface) ?? '';
    return surfaceName(pr.surface) ?? surfaceName(pr.look?.surface);
  };

  const visit = (n: ReactNode, m: Matrix4, spun = false): void => {
    const start = rep.prims.length;
    const named = rep.surfaces.length;
    visitInner(n, m, spun);
    let s = surfaceOf(n);
    // A mesh whose material is a component of its own (`LampShade`) names its surface
    // while it is walked, not as a prop the mesh can be read for.
    if (s === '' && isValidElement(n) && n.type === 'mesh' && rep.surfaces.length > named) s = rep.surfaces[rep.surfaces.length - 1];
    if (s !== null) for (let i = start; i < rep.prims.length; i++) rep.prims[i].surface ??= s;
  };

  const visitInner = (n: ReactNode, m: Matrix4, spun = false): void => {
    if (n == null || typeof n === 'boolean' || typeof n === 'string' || typeof n === 'number') return;
    if (Array.isArray(n)) {
      for (const c of n) visit(c, m, spun);
      return;
    }
    if (!isValidElement(n)) return;

    const props = (n.props ?? {}) as AnyProps;
    const t = n.type as unknown;

    if (t === REACT_FRAGMENT) {
      visit(props.children as ReactNode, m, spun);
      return;
    }

    // A context provider (React 19 renders the context object itself). It places
    // nothing — `PartGeometry` wraps a finished piece in one — so descend.
    if (typeof t === 'object' && t !== null && (t as { $$typeof?: unknown }).$$typeof === REACT_CONTEXT) {
      bump(rep.descended, 'Context');
      visit(props.children as ReactNode, m, spun);
      return;
    }

    // ── host elements ────────────────────────────────────────────────────────
    if (typeof t === 'string') {
      if (t === 'group' || t === 'mesh' || t === 'instancedMesh' || t === 'primitive') {
        const child = xform(m, props.position as number[], props.rotation as number[], props.scale as number | number[]);
        visit(props.children as ReactNode, child, spun);
        return;
      }
      if (t.endsWith('Geometry')) {
        const pts = geometryPoints(t, (props.args as unknown[]) ?? []);
        if (pts) push(rep.prims, t, pts, m, spun);
        else bump(rep.unhandled, t);
        return;
      }
      if (t.endsWith('Material')) return; // carries no geometry
      bump(rep.unhandled, t);
      return;
    }

    // ── components ───────────────────────────────────────────────────────────
    const name =
      (t as { displayName?: string })?.displayName ?? (t as { name?: string })?.name ?? '<anonymous>';

    if (NO_GEOMETRY.has(name)) {
      bump(rep.declared, name);
      return;
    }

    if (MATERIALS.has(name)) {
      bump(rep.declared, name);
      noteSurface(props.surface);
      return;
    }

    // Every component below that draws takes its surface as a prop.
    noteSurface(props.surface);

    if (ANIMATION_WRAPPERS.has(name)) {
      bump(rep.descended, name);
      visit(props.children as ReactNode, m, spun || name === 'Spin');
      return;
    }

    if (name === 'Box') {
      const child = xform(m, props.position as number[], props.rotation as number[]);
      const s = props.size as number[];
      push(rep.prims, 'Box', boxCorners(s[0], s[1], s[2]), child, spun);
      visit(props.children as ReactNode, child, spun); // Box renders children in the same group
      return;
    }

    if (name === 'BoxInstances') {
      // MISSING and EMPTY are different answers and only one of them is legitimate.
      // `?? []` alone made them one: rename the `items` prop and every caller
      // (`BookshelfGeo`'s spines, `ShoeRackGeo`'s slats, `ClothesRackGeo`'s hangers)
      // contributes no primitives at all, every area in this
      // instrument shrinks, and nothing anywhere says so. An absent prop is reported
      // like any other thing the walk could not handle; a present, empty array is a
      // renderer that legitimately drew none at this size.
      if (!Array.isArray(props.items)) {
        bump(rep.unhandled, `${name}.items`);
        return;
      }
      const items = props.items as Array<{ pos: number[]; size: number[]; rot?: number[] }>;
      for (const it of items) {
        const child = xform(m, it.pos, it.rot);
        const [w, h, d] = it.size;
        push(rep.prims, name, boxCorners(w, h, d), child, spun);
      }
      return;
    }

    if (name === 'RoundInstances') {
      // A unit cylinder or sphere of diameter 1 per item, scaled by `size` and turned by
      // `rot`, as `useInstanceTransforms` composes it. An unknown `unit` is reported.
      if (!Array.isArray(props.items)) {
        bump(rep.unhandled, `${name}.items`);
        return;
      }
      const unit = props.unit === 'tube' ? rings(0.5, 0.5, 1) : props.unit === 'ball' ? shell(0.5) : null;
      if (!unit) {
        bump(rep.unhandled, `${name}.unit`);
        return;
      }
      for (const it of props.items as Array<{ pos: number[]; size: number[]; rot?: number[] }>) {
        push(rep.prims, name, unit, xform(m, it.pos, it.rot, it.size), spun);
      }
      return;
    }

    if (name === 'LeafInstances' || name === 'StemInstances') {
      // The plant's two instanced sets. Each item is a unit mesh scaled by `size`, turned
      // by `rot` and set at `pos`, exactly as `useInstanceTransforms` composes it; the unit
      // leaf's points are `LEAF_MESH`'s, the same array the drawn geometry is built from.
      if (!Array.isArray(props.items)) {
        bump(rep.unhandled, `${name}.items`);
        return;
      }
      const unit = name === 'LeafInstances' ? UNIT_LEAF : rings(PLANT_STEM_TAPER, 1, 1);
      for (const it of props.items as Array<{ pos: number[]; size: number[]; rot?: number[] }>) {
        push(rep.prims, name, unit, xform(m, it.pos, it.rot, it.size), spun);
      }
      return;
    }

    if (name === 'SoftInstances' || name === 'SoftMesh') {
      // The cloth (`lib/soft-goods.ts`). Both use hooks, so neither can be called; both
      // carry the mesh they draw as a prop, so its own vertices are the ground truth.
      // `SoftInstances` composes each item as `useInstanceTransforms` does, unit mesh
      // scaled by `size`; `SoftMesh` is a per-piece mesh placed at `position`.
      const mesh = props.mesh as { positions?: readonly number[] } | undefined;
      if (!mesh || !Array.isArray(mesh.positions)) {
        bump(rep.unhandled, `${name}.mesh`);
        return;
      }
      const unit = meshPoints(mesh as { positions: readonly number[] });
      if (name === 'SoftMesh') {
        push(rep.prims, name, unit, xform(m, props.position as number[], props.rotation as number[]), spun);
        return;
      }
      if (!Array.isArray(props.items)) {
        bump(rep.unhandled, `${name}.items`);
        return;
      }
      for (const it of props.items as Array<{ pos: number[]; size: number[]; rot?: number[] }>) {
        push(rep.prims, name, unit, xform(m, it.pos, it.rot, it.size), spun);
      }
      return;
    }

    if (typeof t !== 'function') {
      bump(rep.unhandled, name);
      return;
    }

    // Anything else: call it. A hook inside throws, and that is REPORTED.
    try {
      const out = (t as (p: AnyProps) => ReactNode)(props);
      visit(out, m, spun);
    } catch (err) {
      rep.threw[name] = err instanceof Error ? err.message : String(err);
    }
  };

  visit(node, new Matrix4());
  for (const p of rep.prims) if (convexHull(p.pts).length < 3) rep.degenerate++;
  return rep;
}

/** How many sides the swept disc is polygonised into. `footFromPart` polygonises a
 *  round piece the same way, so a round thing is never reported hitting what it does
 *  not touch. */
const DISC_SIDES = 32;

/** What a primitive OCCUPIES on the floor — its own points, or, for a spun one, the
 *  disc it sweeps about the part's Y axis.
 *
 *  **This exists because `spun` was declared, documented, and read by exactly one of
 *  the three functions that answer the question it exists for.** `worldHulls` swept;
 *  `horizontalBounds` and `unionArea` took the rest pose, so `footprint-outcomes` and
 *  `footprint-fidelity` gave two different answers about the same piece — the
 *  two-readers defect, inside the helper written to be the single reader.
 *
 *  It reported as a size defect rather than as an instrument one. A ceiling fan came
 *  out 819 x 946 against a declared 1000 x 1000 and was filed as a renderer drawing
 *  smaller than it declares. It is not: three blades at 0/120/240 have an asymmetric
 *  rest bbox (x runs -319.3 to +500.0), and the fan sweeps its full declared circle.
 *  **A measurement disagreeing with a declared number is exactly as likely to be the
 *  instrument as the subject.**
 *
 *  One shape reaches this today — `fan`, 1 of 46, derived by walking every shape
 *  rather than by grepping for `Spin`. The reason to fix the helper rather than the
 *  row is that the next `Spin` is measured at rest in silence, and reads as a shape
 *  that draws small. */
export function occupiedPts(p: Prim): Array<[number, number]> {
  if (!p.spun) return p.pts;
  const r = Math.max(...p.pts.map(([x, z]) => Math.hypot(x, z)));
  const disc: Array<[number, number]> = [];
  for (let i = 0; i < DISC_SIDES; i++) {
    const a = (i / DISC_SIDES) * Math.PI * 2;
    disc.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return disc;
}

/** The walk's answer as a floor rectangle: the axis-aligned bounds of everything
 *  drawn, in the part's own local frame, metres. Spun primitives contribute the disc
 *  they sweep, via `occupiedPts`. */
export function horizontalBounds(prims: Prim[], keep?: (p: Prim) => boolean) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const p of prims) {
    if (keep && !keep(p)) continue;
    for (const [x, z] of occupiedPts(p)) {
      x0 = Math.min(x0, x); x1 = Math.max(x1, x);
      z0 = Math.min(z0, z); z1 = Math.max(z1, z);
    }
  }
  return { x0, x1, z0, z1 };
}

/** Monotone-chain hull. Every primitive this file emits projects to a CONVEX set
 *  (box, cylinder, cone, sphere, disc, plane), so the hull is the exact projection
 *  rather than an approximation of it — the one exception, `torusGeometry`, is
 *  emitted as its outer disc and says so at the point it is built. */
export function convexHull(pts: Array<[number, number]>): Array<[number, number]> {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: number[], a: number[], b: number[]) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (src: Array<[number, number]>) => {
    const h: Array<[number, number]> = [];
    for (const q of src) {
      while (h.length >= 2 && cross(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop();
      h.push(q);
    }
    h.pop();
    return h;
  };
  return [...half(p), ...half([...p].reverse())];
}

function inHull(x: number, z: number, h: Array<[number, number]>): boolean {
  if (h.length < 3) return false;
  for (let i = 0; i < h.length; i++) {
    const a = h[i];
    const b = h[(i + 1) % h.length];
    if ((b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0]) < -1e-12) return false;
  }
  return true;
}

/** Floor area the geometry actually covers, by rasterising the union of the
 *  primitives' hulls. Sampling, so the STEP is part of the answer and every caller
 *  that quotes an area must quote it too. */
export function unionArea(
  prims: Prim[],
  box: { x0: number; x1: number; z0: number; z1: number },
  step: number,
): number {
  const hulls = prims.map((p) => convexHull(occupiedPts(p))).filter((h) => h.length >= 3);
  let cells = 0;
  let total = 0;
  for (let x = box.x0 + step / 2; x < box.x1; x += step) {
    for (let z = box.z0 + step / 2; z < box.z1; z += step) {
      total++;
      if (hulls.some((h) => inHull(x, z, h))) cells++;
    }
  }
  return total === 0 ? 0 : cells * step * step;
}

/** True when two convex polygons overlap, `pad` inflating BOTH (negative shrinks).
 *  Separating-axis, the same test `lib/geometry.ts` runs over a piece's one box —
 *  so a caller can swap the footprint and change nothing else. */
export function hullsOverlap(a: Array<[number, number]>, b: Array<[number, number]>, pad = 0): boolean {
  if (a.length < 3 || b.length < 3) return false;
  // The pad is applied as the DEPTH the overlap must reach on every separating axis,
  // not as a shrink of each polygon toward its centroid. `lib/geometry.ts` pads by
  // `inflate`, which moves each EDGE — on the polygon's own axes that costs exactly
  // `pad/2` per side, so the two together cost `pad`.
  //
  // Written as a radial shrink first, and it is wrong in a way that only shows on a
  // long thin piece: pulling the corners of a 1000 x 110 soundbar toward its centre
  // moves them almost entirely along the LONG axis, so the 110 mm depth barely
  // narrows. It reported 62 collisions the production test did not, and the row read
  // as a finding about the app until the cross-check below refused it.
  //
  // ONE decision, at the bottom. The early exit inside `scan` used to `return true` for
  // "separated", which made the final `minOverlap > -pad` unreachable as false — it could
  // only ever return true, so mutating it to `minOverlap > 0` changed no answer and no test
  // could pin the pad at all. A line that cannot be wrong is a line nothing is checking.
  // The exit is still there and still a fast path; it just stops being a second answer.
  let minOverlap = Infinity;
  const scan = (poly: Array<[number, number]>) => {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i];
      const q = poly[(i + 1) % poly.length];
      let nx = -(q[1] - p[1]);
      let nz = q[0] - p[0];
      const len = Math.hypot(nx, nz);
      if (len < 1e-12) continue;
      nx /= len;
      nz /= len;
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (const [x, z] of a) { const d = x * nx + z * nz; a0 = Math.min(a0, d); a1 = Math.max(a1, d); }
      for (const [x, z] of b) { const d = x * nx + z * nz; b0 = Math.min(b0, d); b1 = Math.max(b1, d); }
      minOverlap = Math.min(minOverlap, Math.min(a1, b1) - Math.max(a0, b0));
      if (minOverlap <= -pad) return; // separated by more than the pad allows; no axis undoes it
    }
  };
  // BOTH polygons edge normals. Either set alone answers a rotated pair wrong, and which
  // one is wrong depends on the order the caller happened to pass them in.
  scan(a);
  scan(b);
  return minOverlap > -pad;
}

/** Is the point inside this convex polygon? */
export function pointInHull(x: number, z: number, h: Array<[number, number]>): boolean {
  return inHull(x, z, h);
}

/** A part's drawn primitives placed in the ROOM: local XZ rotated by `rot` about the
 *  part origin and translated to `pos`, matching what `Draggable` assigns to
 *  `rotation.y`. Returns one convex hull per primitive, with its world y-range. */
export function worldHulls(
  prims: Prim[],
  pos: [number, number, number],
  rot: number,
): Array<{ hull: Array<[number, number]>; y: [number, number] }> {
  const c = Math.cos(rot), s = Math.sin(rot);
  const out: Array<{ hull: Array<[number, number]>; y: [number, number] }> = [];
  for (const p of prims) {
    if (p.spun) {
      // The disc comes from `occupiedPts`, translated. It is deliberately NOT rotated
      // by `rot`: a disc is invariant under rotation about its own centre, which is
      // the whole point of sweeping. This branch used to build the 32-gon itself, and
      // that copy is how the other two readers came to answer differently.
      out.push({
        hull: occupiedPts(p).map(([x, z]) => [pos[0] + x, pos[2] + z] as [number, number]),
        y: [pos[1] + p.y[0], pos[1] + p.y[1]],
      });
      continue;
    }
    const hull = convexHull(p.pts.map(([x, z]) => [pos[0] + x * c + z * s, pos[2] - x * s + z * c] as [number, number]));
    if (hull.length >= 3) out.push({ hull, y: [pos[1] + p.y[0], pos[1] + p.y[1]] });
  }
  return out;
}
