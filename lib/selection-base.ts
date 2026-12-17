// The translucent base drawn under a selected, hovered or carried piece
// (`components/three/Highlight.tsx`): its size and where it sits, in the piece's
// own frame, in metres. Kept here so it can be tested without a canvas.
//
// It replaced an outlined bounding box, drawn through every wall, plus a footprint
// line, and the drag's dimension lines on top of that. A box AROUND a piece is a
// statement about the maths (this is the volume collision tests); a plinth UNDER it
// is a statement about the piece — that one, there, standing here — and it is the
// one cue that means the same thing held still, hovered, carried, and refused.
//
// It sits against whatever the piece is fixed to: on the floor (or the shelf it
// stands on) for a floor piece, against the plaster behind a wall piece, and up
// against the slab for a ceiling one. The piece covers most of it; the margin that
// shows round the edge is the cue.
//
// It is a FRAME, not a slab: hollow where the piece stands, and never taller than
// the piece. A solid frosted slab under a rug is a frosted slab OVER a rug — 24 mm of
// translucent paper laid across 10 mm of pile — so changing a rug's weave changed
// nothing anyone could see while it was selected, which is the only time anyone
// changes it (the user, 2026-12-17). The hole is the piece's own footprint, so
// whatever is under the piece is the piece; the rim round it still says "this one".

import { Path, Shape } from 'three';
import type { Anchor } from './physics';

export type SelectionBase = {
  /** Which surface the base lies against. */
  plane: 'floor' | 'ceiling' | 'wall';
  /** Its two lengths in that plane: across × along the floor (x × z), or across ×
   *  up the wall (x × y). */
  size: [number, number];
  /** The hole in its middle, the same two axes: the piece's own footprint, so the
   *  frame covers nothing of it — only the margin is drawn. `null` for a refusal,
   *  which is a solid slab: see `selectionBase`. */
  hole: [number, number] | null;
  /** The hole's corner radius. */
  holeRadius: number;
  /** How thick it is, off that surface. */
  thickness: number;
  /** Its corners' radius, in plan. */
  radius: number;
  /** How far it reaches past the piece on every side. */
  margin: number;
  /** The coordinate of its face nearest the surface: y for floor and ceiling, z
   *  for a wall — `BASE_LIFT` off the surface, never on it. The base runs from here
   *  toward the room by `thickness`. */
  at: number;
};

/** Thick enough to read as a slab from the default camera, thin enough that a
 *  sofa does not look stood in a tray. */
export const BASE_THICKNESS = 0.024;
/** Off its surface by this much, so the face against it does not flicker against
 *  whatever else lies in that plane. On every plane, not just the floor: a wall
 *  piece's base is laid at the piece's own back face (`-d/2` in its frame — the
 *  piece itself stands `WALL_GAP` or more off the plaster), so the base's outer face
 *  shared the piece's back plane exactly. From inside the room that face is turned away and never
 *  drawn, but once a held piece stayed in view through its cut-away wall it was the
 *  face the camera saw, and it striped a selected TV's black back with the base's
 *  frosted white (the user, 2026-09-30). A ceiling light seen from above is the same
 *  case one plane over. 2 mm is far inside a TV, and depth precision at room scale
 *  is hundredths of a millimetre. */
export const BASE_LIFT = 0.002;

/** What shows past the piece: about a twelfth of its smaller side, never less than
 *  a finger-width on screen at room scale, never so much a vase looks plated. */
function marginFor(a: number, b: number): number {
  return Math.min(0.06, Math.max(0.02, 0.08 * Math.min(a, b)));
}

/** The base for a piece of this anchor and REAL size (mm, `[w, d, h]`). The frame
 *  is the one a piece's geometry is authored in: a floor piece's origin is its
 *  foot, everything else is centred on its origin, and the front is +Z.
 *
 *  A REFUSED piece (`refused`, the spot it is being carried to will not take it) gets
 *  the solid slab back, full thickness on the floor: a frame tints only a 20–60 mm
 *  ring, which on a rug is a thin red line round a rug, not a "no" (the user,
 *  2026-12-17). Nobody is choosing a weave mid-drag, so covering the piece costs
 *  nothing there. */
export function selectionBase(
  anchor: Anchor,
  sizeMM: [number, number, number],
  { refused = false }: { refused?: boolean } = {},
): SelectionBase {
  const w = sizeMM[0] / 1000;
  const d = sizeMM[1] / 1000;
  const h = sizeMM[2] / 1000;
  const wall = anchor.startsWith('wall');
  const [a, b] = wall ? [w, h] : [w, d];
  const margin = marginFor(a, b);
  const size: [number, number] = [a + 2 * margin, b + 2 * margin];
  const radius = Math.min(0.05, Math.min(size[0], size[1]) / 4);
  const hole: [number, number] | null = refused ? null : [a, b];
  // Inset from the outer corner by the margin, as an offset curve would be. It cannot
  // pass the hole's short side: `radius` is at most a quarter of the outer one, so this
  // is at most a quarter of the hole's minus half a margin.
  const holeRadius = Math.max(0, radius - margin);
  // Behind a wall or ceiling piece the base is inside it, the margin all that shows,
  // so it must not be thicker than the piece: a 15 mm mirror would otherwise wear its
  // base's frosted face 11 mm in front of the glass.
  const inside = (t: number) => Math.min(BASE_THICKNESS, Math.max(BASE_LIFT, t - 2 * BASE_LIFT));
  // A floor piece's frame stands beside it, so the bound is the piece's height:
  // a rug's frame is a rim no prouder than the rug, not a kerb round it.
  // Never thinner than a millimetre, which a 3 mm mat still clears.
  const beside = (t: number) => Math.min(BASE_THICKNESS, Math.max(BASE_LIFT / 2, t - BASE_LIFT));
  const common = { size, hole, holeRadius, radius, margin };
  if (wall) return { plane: 'wall', ...common, thickness: inside(d), at: -d / 2 + BASE_LIFT };
  if (anchor === 'ceiling') return { plane: 'ceiling', ...common, thickness: inside(h), at: h / 2 - BASE_LIFT };
  return { plane: 'floor', ...common, thickness: refused ? BASE_THICKNESS : beside(h), at: BASE_LIFT };
}

function roundedRect<T extends Path>(s: T, w: number, l: number, r: number): T {
  const x = -w / 2;
  const y = -l / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + l - r);
  s.quadraticCurveTo(x + w, y + l, x + w - r, y + l);
  s.lineTo(x + r, y + l);
  s.quadraticCurveTo(x, y + l, x, y + l - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

/** The base's two outlines in its own plane, centred: the FRAME that is drawn (outline
 *  with the piece's footprint cut out of it), and the bare outline the rim is traced
 *  from. Here rather than in the renderer so the hole is testable. */
export function selectionShapes(b: Pick<SelectionBase, 'size' | 'hole' | 'radius' | 'holeRadius'>): {
  frame: Shape;
  outline: Shape;
} {
  const frame = roundedRect(new Shape(), b.size[0], b.size[1], b.radius);
  // three rewinds a hole itself, whichever way it is drawn.
  if (b.hole) frame.holes.push(roundedRect(new Path(), b.hole[0], b.hole[1], b.holeRadius));
  return { frame, outline: roundedRect(new Shape(), b.size[0], b.size[1], b.radius) };
}
