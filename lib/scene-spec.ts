// Scene spec — single source of truth for parts in the 3D + 2D views.
// Either default (hand-curated demo room) or built from AI detections across all 4 wall captures.

import { ROOM } from './parts-catalog';
import { BLOCK_SHAPES, blocksJoin, type BlockStyle } from './block-style';
// Type only: `made-piece` imports this module's vocabularies at run time.
import type { MadeSpec } from './made-piece';
import type { FabricFinish, WoodFinish } from './part-finish';
import {
  roomFootprint,
  footprintBounds,
  clampIntoFootprint,
  interiorPoint,
  pointInFootprint,
  polygonCentroid,
  type Footprint,
  type LayoutId,
} from './footprint';
import {
  anchorFor,
  groundY,
  ridesWall,
  wallAffinity,
  wallStandoff,
  hangOnWall,
  CURTAIN_STANDOFF,
  curtainStandoff,
  snapToWall,
  pullToward,
  findSupportDetailed,
  seeksSurface,
  verticalExtent,
} from './physics';
import type { CaptureSlot, RoomData, Transforms } from './storage';
import { detectionPartIds, placedSlot, splitSlotSuffix } from './detection-record';
import { clampDims, dimRangeFor } from './dimension-ranges';
import {
  footArea,
  footFromPart,
  footInsidePoly,
  footIntersectionArea,
  footOverlap,
  localToWorld,
  TOUCH_M,
  nearestEdge,
  obbGap,
  worldToLocal,
  type Foot,
  type Poly,
} from './geometry';
import { aabbExtents, polygonWinding } from './geometry';
import { lampForm } from './lamp-form';
import { backWall, baySides, roomBays, splitBay, type Bay } from './room-bays';
import {
  accessZones,
  belongTogether,
  doorPath,
  fixedBand,
  formsRoute,
  isObstacle,
  isSoftFurnishing,
  roleOf,
  routeWidth,
  rugOffset,
  tuckProfile,
  tuckedAt,
  TUCKED_CLASH_SHARE,
  WALK_COMFORT,
  WALK_MIN,
  WALL_GAP,
} from './layout-rules';
import { openingsForRoom, type Opening } from './room-openings';
import { garmentKind, type GarmentKind, type ShoeKind } from './soft-goods';
import { containedXZ, settleHeights, settleParts } from './layout-settle';
// Runtime, but not a cycle: `layout-score` takes only `ScenePart` from here and takes
// it as a TYPE, so the edge back is erased at compile.
import {
  costBreakdown,
  prepare,
  DEFAULT_WEIGHTS,
  NAV_CELL,
  STRANDED_PIECE,
  angleDelta,
  type LayoutContext,
} from './layout-score';

// The shape / category / decor vocabularies are written as `as const` arrays with
// the union DERIVED from each, rather than as hand-written unions.
//
// The type is what the compiler checks; the array is what code can check at
// RUNTIME, and `lib/scene-file.ts` needs the second kind: an imported file is a
// stranger's JSON, and "is this a shape we can render" is a question no type can
// answer once the value is already in memory. The alternative — a union plus a
// separate `Set` of the same strings — is a pair that drifts, and it would drift
// silently in the direction that matters, a validator quietly refusing a shape the
// app grew last week. `CATALOG_SHAPES_ORDERED` below is deliberately NOT that list:
// it is the catalog's running order and omits `closet` and the three primitives.
export const SHAPES = [
  'sofa', 'tv', 'closet', 'rug', 'plant',
  // chairs
  'chair-dining', 'chair-office', 'chair-armchair', 'ottoman',
  // beds
  'bed-single', 'bed-double',
  // tables / desks
  'desk-standard', 'desk-l', 'coffee-table', 'side-table', 'nightstand',
  // lamps
  'lamp-floor', 'lamp-table', 'lamp-ceiling',
  // wall-hung
  'mirror', 'mirror-oval', 'painting', 'ac-unit', 'window',
  // others
  'monitor', 'laptop', 'fan', 'fridge', 'wardrobe', 'curtain',
  'bookshelf', 'shoe-rack', 'clothes-rack', 'door',
  // appliances
  'soundbar', 'radiator', 'air-purifier', 'washing-machine', 'microwave', 'water-dispenser',
  'fan-standing', 'chest-freezer', 'tv-console', 'stool',
  // building blocks — `BLOCK_SHAPES` in lib/block-style.ts; never produced by a photo
  'worktop', 'screen', 'drawer-unit', 'open-shelf', 'door-cabinet', 'slat-panel', 'seat-pad',
  // a made piece — blocks a person saved as one (`lib/made-piece.ts`); never a photo, never the Library
  'made',
  'box', 'cylinder', 'plane',
] as const;
export type Shape = (typeof SHAPES)[number];

// Decor collection — small props the user can add to / remove from a furniture
// surface. Positions are local-metre offsets from the part centre.
export const DECOR_KINDS = ['books', 'vase', 'plant', 'bowl', 'candle'] as const;
export type DecorKind = (typeof DECOR_KINDS)[number];
export type DecorItem = { id: string; kind: DecorKind; x: number; z: number };

// ─── Light emission ─────────────────────────────────────────────────────────
// A lamp described the way a lamp on a shelf is described. Until this existed,
// every "light" in the scene was an emissive material: the fixture LOOKED lit and
// emitted nothing, so switching to the Evening mood darkened a room while the
// floor lamp standing in it contributed exactly nothing.
//
// Units are real (see lib/light-units.ts) so two lamps relate correctly to each
// other. Where the bulb physically sits inside each shape belongs with that
// shape's geometry, not here — see `lightAnchor` below, which reads the function each
// lamp's mesh is drawn from (`ceilingLight().glowY`, `lampForm().bulb`) rather than a
// copy of last year's answer to it.

export type PartLight = {
  /** Luminous flux off the box. 800 lm is the usual "60 W equivalent". */
  lumens: number;
  /** Colour temperature. 2700 K is a warm domestic bulb, 6500 K daylight. */
  kelvin: number;
  /** Full cone angle in degrees for a shaded downward fixture. Omitted means a
   *  bare bulb radiating in every direction. */
  coneDeg?: number;
};

/** What each fixture emits when the user has not said otherwise. Values are
 *  ordinary domestic bulbs, not stage lighting. */
const LIGHT_BY_SHAPE: Partial<Record<Shape, PartLight>> = {
  'lamp-table': { lumens: 400, kelvin: 2700 },
  'lamp-floor': { lumens: 800, kelvin: 2700 },
  // A flush-mount ceiling light: the round opal-diffuser fitting, very often an LED
  // surface panel, that is the everyday room light in Ghanaian homes (it replaced the
  // pendant this row used to describe). An 18-20 W LED fitting puts out roughly
  // 1600 lm, at the neutral 4000 K those panels are usually sold in, and the diffuser
  // throws it into a wide cone rather than a shade's 110 degrees — which is also why
  // its on-axis brightness is close to the old pendant's (308 cd against 336) while
  // the floor it lights is much wider.
  'lamp-ceiling': { lumens: 1600, kelvin: 4000, coneDeg: 160 },
};

/** The light a part emits: the user's override, else the shape's default, else
 *  none. Most furniture is not a lamp. */
export function lightFor(part: Pick<ScenePart, 'shape' | 'light'>): PartLight | null {
  return part.light ?? LIGHT_BY_SHAPE[part.shape] ?? null;
}

/** How WIDE one ceiling-fan blade is, in metres — the axis that makes the swept
 *  radius a corner rather than the blade's tip. A module constant rather than a
 *  literal in the returned object, because `fanBlade` now has to read it before it
 *  can size the blade. */
const FAN_BLADE_CHORD = 0.16;

/** Radius of a ceiling fan's motor housing, in metres. The blades start here and
 *  `FanGeo` draws the same cylinder, so it is one number rather than two. */
export const FAN_HUB_R = 0.1;

/** Where one blade of a ceiling fan sits, given the fan's declared width.
 *
 *  Pulled out of `FanGeo` because it was WRONG and nothing could say so. The blade
 *  was `size: [r * 1.6]` at `position: [r * 0.6]`, and a box of length 1.6r centred
 *  at 0.6r runs from −0.2r to **1.4r** — so the catalog's 1000 mm fan swept 1.40 m,
 *  and every blade also crossed 100 mm through the far side of its own motor.
 *
 *  Rule 2's corollary, exactly: a shape's geometry must be authored at
 *  `part.dimMM`, because `Draggable` scales by `storedDim / part.dimMM` and a
 *  renderer with its own idea of the size renders the wrong size at scale 1. It was
 *  visible without opening the 3D tab, too — the plan draws a fan as a circle
 *  straight off `dimMM` (`circle: true`), so the two tabs disagreed by 40% on the
 *  same piece.
 *
 *  Returns metres. **`sweep` is the invariant worth testing, and it is NOT `tip`.**
 *  A blade is a box, not a line: the point that travels furthest from the axis is a
 *  CORNER, at `hypot(tip, chord/2)`. Sizing `tip` to the fan's own radius therefore
 *  swept `hypot(0.5, 0.08)` = 506.4 mm for a declared 500, so a 1000 mm fan swept
 *  1012.7 mm while the plan drew the 1000 mm circle `dimMM` asks for. Same defect as
 *  the 1.4r one this function was extracted to fix, two orders of magnitude smaller
 *  and in the same direction.
 *
 *  It survived because the three assertions pinning it all read `tip`, which is the
 *  blade's centre-line and sweeps nothing. `sweep` exists so the quantity that has to
 *  equal the declared radius is the quantity a test can name. `tip` is still returned,
 *  because `FanGeo` needs somewhere to end the box.
 *
 *  The one case where `sweep` is not the declared radius is the `Math.max` floor
 *  below, which is unreachable through `clampDims` and exists so three.js is never
 *  handed a negative box. */
export function fanBlade(widthMM: number): {
  hub: number;
  length: number;
  centre: number;
  tip: number;
  sweep: number;
  thickness: number;
  chord: number;
} {
  const r = widthMM / 2000;
  // The blade CORNER is what sweeps, so the centre-line stops short of `r` by exactly
  // enough that `hypot(tip, chord/2)` lands on it. `r - FAN_HUB_R` put the corner
  // 6.4 mm outside the declared circle on every fan in the catalogue band.
  const reach = Math.sqrt(Math.max(0, r * r - FAN_BLADE_CHORD * FAN_BLADE_CHORD * 0.25));
  // A fan narrower than its own hub is not reachable through `clampDims` (the
  // range starts at 900 mm) but the floor keeps this total rather than returning a
  // negative box, which three.js renders inside-out rather than refusing.
  const length = Math.max(0.05, reach - FAN_HUB_R);
  return {
    hub: FAN_HUB_R,
    length,
    centre: FAN_HUB_R + length / 2,
    tip: FAN_HUB_R + length,
    sweep: Math.hypot(FAN_HUB_R + length, FAN_BLADE_CHORD / 2),
    // The blade's other two sides, and they are CONSTANTS rather than functions of
    // `widthMM` on purpose: a fan declares one dimension that means anything - the
    // swept circle, which is `sweep` - and a blade's depth is a style choice like a
    // cord's diameter. `chord` is the exception that proves it: it is a style choice
    // that the swept radius READS, which is why it had to become a module constant
    // rather than a literal here. They live here anyway, because `thickness` interacts with
    // `fanColumn`'s housing (a blade thicker than the hub sticks out of the motor)
    // and the test saying so had to re-type `0.012` out of the TSX to reach it.
    // Two sources of truth, and measured: with the copy in place, moving the
    // renderer's literal to 200 mm - a blade three times its own motor - left that
    // assertion green.
    thickness: 0.012,
    chord: FAN_BLADE_CHORD,
  };
}

/** A ceiling fan's motor housing, in metres — how THICK it is, where `FAN_HUB_R`
 *  is how wide. Capped against the fan's own height by `fanColumn`. */
export const FAN_HUB_H = 0.08;

/** The ceiling fan's VERTICAL geometry — `fanBlade` for the other axis, and here
 *  for the same reason.
 *
 *  `FanGeo` drew a 0.08 hub at y = 0 and a 0.18 downrod at y = 0.13, so its extent
 *  was `[-0.04, +0.22]` — **260 mm of geometry for a shape whose `dimMM[2]` is
 *  200 mm**, and off-centre besides. A ceiling anchor's `pos[1]` is the mesh
 *  CENTRE (`verticalExtent`), so the drawing has to be symmetric about zero or the
 *  app and the picture disagree about where the fan ends. Worse, none of it read
 *  `dimMM[2]` at all: the catalogue band is 150–450 mm and every fan in it drew the
 *  same 260 mm.
 *
 *  What the declared height MEANS here is the downrod plus the housing, which is
 *  what makes a taller fan hang lower — so the housing keeps its thickness and the
 *  rod takes the rest. The cap matters at the bottom of the band: a 150 mm fan
 *  cannot spare 80 mm for its motor.
 *
 *  Returns metres, centred on the part's origin. `top`/`bottom` are the invariant
 *  worth testing — they must equal `verticalExtent`'s answer for the same `dimMM`. */
export function fanColumn(heightMM: number): {
  hubH: number;
  hubY: number;
  rodH: number;
  rodY: number;
  bottom: number;
  top: number;
} {
  const h = heightMM / 1000;
  const hubH = Math.min(FAN_HUB_H, h * 0.4);
  const rodH = h - hubH;
  return {
    hubH,
    hubY: -h / 2 + hubH / 2,
    rodH,
    rodY: h / 2 - rodH / 2,
    bottom: -h / 2,
    top: h / 2,
  };
}

/** How thick the ceiling light's decorative ring is at most, in metres. A trim band is
 *  a few millimetres of metal whatever the fitting's size — the one ABSOLUTE in
 *  `ceilingLight`, and the reason `lamp-ceiling` is in `PARAMETRIC_SHAPES`. */
export const CEILING_RING_H = 0.008;

/** The flush-mount ceiling light's whole geometry, both axes — the round fitting with
 *  an opal diffuser, usually an LED surface panel, that is the everyday room light in
 *  Ghanaian homes. It replaced the pendant (`lamp-pendant`, retired; see
 *  `migrateRetiredPart`).
 *
 *  Pulled out of the renderer for the reason `fanBlade` and the pendant's own helper
 *  were: arithmetic that lives only in a TSX file is arithmetic no test can reach, and
 *  every ceiling fixture before this one drew a size it did not declare.
 *
 *  **What the declared height means is the whole fitting, ceiling face to the bottom of
 *  the diffuser.** There is no cord and no drop: the housing's top IS the part's top,
 *  which `groundY` puts `MOUNT_PAD` under the slab, so the fitting sits flush. The
 *  housing takes the top 40% and the diffuser the rest; the diffuser is a shallow
 *  drum hanging from the housing's underside, narrower than the housing so the white
 *  rim and its trim ring read from below. The ring is the widest element and is
 *  exactly `widthMM` across, which is what the plan's circle draws.
 *
 *  `glowY` is where the light comes from — the middle of the diffuser — and
 *  `lightAnchor` reads it, so the emitter and the glowing disc are one number.
 *
 *  Returns metres, centred on the part's origin. `top`/`bottom` are the invariant worth
 *  testing — they must equal `verticalExtent`'s answer for the same `dimMM`. */
export function ceilingLight(widthMM: number, heightMM: number): {
  /** The housing against the ceiling: radius, thickness, centre height. */
  baseR: number;
  baseH: number;
  baseY: number;
  /** The decorative trim ring round the housing's lower edge. */
  ringR: number;
  ringH: number;
  ringY: number;
  /** The opal diffuser: radius, depth, and the height of its flat top face. */
  diffR: number;
  diffH: number;
  diffTopY: number;
  glowY: number;
  bottom: number;
  top: number;
} {
  const h = heightMM / 1000;
  const r = widthMM / 2000;
  const baseH = h * 0.4;
  const diffH = h - baseH;
  const ringH = Math.min(CEILING_RING_H, baseH * 0.3);
  const diffTopY = h / 2 - baseH;
  return {
    // A hair inside the ring, so the two side walls are not coplanar and do not fight.
    baseR: r * 0.97,
    baseH,
    baseY: h / 2 - baseH / 2,
    ringR: r,
    ringH,
    ringY: diffTopY + ringH / 2,
    diffR: r * 0.88,
    diffH,
    diffTopY,
    glowY: diffTopY - diffH / 2,
    bottom: -h / 2,
    top: h / 2,
  };
}

// ─── § 36's remaining caps ──────────────────────────────────────────────
//
// In one place, for the reason `fanBlade` established: arithmetic that lives only
// inside a TSX renderer is arithmetic no test can reach.
//
// Each of these is a `min(absolute, proportion)` — a real-world size that must not
// grow with the piece, floored by a proportion so a short piece does not get a detail
// thicker than itself. That shape is exactly what a group scale destroys, so every
// shape below is in `PARAMETRIC_SHAPES` and `tests/parametric-caps.test.ts` says why.
//
// These are smaller violations than the fan and the pendant — 1.5x to 1.6x rather
// than 4x, and cosmetic where those two were structural. They are here because the
// class is the finding: an absolute constant in a non-parametric renderer is the
// defect, and choosing which instances to fix by how ugly they look is how the next
// one gets missed.
//
// A `//` header rather than a docblock, because a docblock immediately above another
// docblock documents nothing — `tests/docblock-adjacency.test.ts` gates exactly that,
// and caught this one.

/** How many panes a window of this width is divided into.
 *
 *  A MODULE COUNT off an absolute pitch, which is the same class as a capped detail
 *  and arrives at it from the other side: the count is an integer chosen at one width,
 *  and stretching the mesh afterwards stretches the panes instead of adding any. A
 *  catalogue 1200 mm window widened to 3.2 m drew TWO 1.6 m panes with one mullion,
 *  where its own arithmetic says five panes and four mullions. */
export function windowPanes(widthMM: number): number {
  return Math.max(1, Math.round(widthMM / 1000 / 0.7));
}

/** How many fins a radiator of this width has. The same shape as `windowPanes`, and
 *  the renderer's own comment — "33 fins on a 2m radiator" — was describing a
 *  radiator that drew 13, because a stretched one keeps the count it was authored
 *  with and widens each fin instead. */
export function radiatorFins(widthMM: number): number {
  return Math.max(6, Math.round(widthMM / 1000 / 0.06));
}

/** A TV console's top slab and the height of the legs it stands on, in metres. 30 mm
 *  and 110 mm are joinery, not proportions of the piece: a taller console is a deeper
 *  carcass on the same legs, not a carcass on stilts. (`foot` was a 60 mm plinth until
 *  `tvConsoleForm` stood it on legs.) */
export function consoleSlabs(heightMM: number): { top: number; foot: number } {
  const h = heightMM / 1000;
  return { top: Math.min(0.03, h * 0.08), foot: Math.min(0.11, h * 0.2) };
}

/** A stool's seat thickness, in metres. 50 mm is a seat pad. */
export function stoolSeat(heightMM: number): number {
  return Math.min(0.05, (heightMM / 1000) * 0.12);
}

/** How far a nightstand's drawer slides when fully open, in metres. 180 mm is a
 *  drawer runner; the proportion is what stops a shallow cabinet's drawer sliding
 *  further than the cabinet is deep. */
export function drawerSlide(depthMM: number): number {
  return Math.min(0.18, (depthMM / 1000) * 0.6);
}

/** A door handle's height above the floor, in metres. A handle is at a hand's
 *  height, which is a fact about people rather than about the door — so a taller
 *  door does not get a higher handle, it gets the same handle further from its top.
 *  The proportion catches a door short enough that 1 m would be above its own
 *  midpoint. */
export function doorHandleY(heightMM: number): number {
  return Math.min(1.0, (heightMM / 1000) * 0.45);
}

// The plant is drawn by `plantForm` (`lib/plant-form.ts`), which picks its habit from
// its proportions. Re-exported here because this module is where a shape's geometry is
// looked up.
export {
  PLANT_POT_H, PLANT_POT_R, PLANT_LEAF_TONES, PLANT_MAX_LEAVES, PLANT_MIN_LEAVES, PLANT_STEM_TAPER,
  LEAF_MESH, plantForm, plantLeafPoints, type PlantForm, type PlantLeaf, type PlantStem,
} from './plant-form';

/** The bulb's local position for a part, derived where the geometry derives: every
 *  fixture reads the same function its renderer draws the bulb from, so the emitter and
 *  the glowing bulb are one number by construction rather than by two people
 *  remembering. A light at the origin would sit on the floor and illuminate the inside
 *  of its own shade, which is what anything that is not a lamp gets — none of it emits.
 *
 *  `lamp-ceiling` reads `ceilingLight().glowY`, the middle of its diffuser. The pendant
 *  it replaced is why this is a branch and not a row: that fixture's row in the old
 *  `LIGHT_ANCHORS` table read `[0, -0.05, 0]`, a hand-typed copy of the `sphereGeometry`
 *  position in its renderer — correct while that position was a literal, and silently
 *  wrong the moment it became a function of `dimMM`. At 350x900 the emitter sat 285 mm
 *  above its own glowing sphere and **190 mm above the shade's own rim** (§ 34).
 *
 *  The floor and table lamps are the same defect, and were kept in that table on a claim
 *  that was false: that they "draw their bulbs at literals". Their geometry was literals
 *  inside `FitToDim` (since deleted), which stretched it to the declared size, so their shades moved with
 *  the size and their light did not. A 1500 mm floor lamp emitted from 1.66 m — 160 mm
 *  above its own top; a 900 mm table lamp from 0.40 m, in its stem 150 mm below the
 *  shade. They read `lampForm` now, and the table is gone. */
export function lightAnchor(
  shape: Shape,
  dimMM: [number, number, number],
): [number, number, number] {
  if (shape === 'lamp-ceiling') return [0, ceilingLight(dimMM[0], dimMM[2]).glowY, 0];
  return lampForm(shape, dimMM)?.bulb ?? [0, 0, 0];
}

/** True for shapes that are fixtures — the Inspector shows lighting controls for
 *  these and nothing else. */
export function isLightFixture(shape: Shape): boolean {
  return shape in LIGHT_BY_SHAPE;
}

/** Derived-from-array for the same reason as `SHAPES` above. */
export const CATEGORIES = [
  'sofa', 'tv', 'chair', 'table', 'lamp', 'plant', 'shelf', 'rug',
  'bed', 'desk', 'monitor', 'fan', 'fridge', 'wardrobe', 'curtain',
  'mirror', 'painting', 'nightstand', 'ottoman', 'ac', 'door',
  'other',
] as const;
export type Category = (typeof CATEGORIES)[number];

export type ScenePart = {
  id: string;
  category: Category;
  name: string;
  shape: Shape;
  /** default scene transform — overridable via studio store */
  pos: [number, number, number];
  rot: number;
  dimMM: [number, number, number];
  /** True for a piece that came out of the user's own photo, false for one they
   *  added from the Library. Two consequences: a theme restyle skips it
   *  (`PartTree`), and it draws in `--locked` aubergine rather than `--accent`
   *  terracotta, solid rather than dashed, everywhere a plan or thumbnail draws
   *  furniture.
   *
   *  **The field name is the last place the word "locked" survives, and it is
   *  wrong.** Nothing about such a piece is locked — it drags, resizes, recolours
   *  and deletes like any other. The user-facing surfaces say "From photo" now;
   *  the name stays because `lib/scene-file.ts` writes this key into a saved room
   *  file, so renaming it is a file-format break for a word only developers read. */
  locked: boolean;
  /** circular footprint in plan */
  circle?: boolean;
  /** wall-mounted */
  wallMounted?: boolean;
  /** original detection bbox if scene came from detection */
  fromDetection?: { slot: CaptureSlot; bbox: [number, number, number, number]; conf: number };
  /** Body colour (#rrggbb). From photo sampling on detection, or the user's
   *  recolour. When absent the renderer falls back to the per-shape default. */
  color?: string;
  /** User-managed decor collection placed on the part's top surface. When
   *  undefined, an auto-suggested arrangement is shown; once the user edits it
   *  this array (possibly empty) takes over. See components/three/Dressing.tsx. */
  decor?: DecorItem[];
  /** What this fixture emits, overriding the per-shape default. Absent means the
   *  default for its shape (see `lightFor`), which for anything that is not a
   *  lamp is no light at all. */
  light?: PartLight;
  /** The options of a building block (`lib/block-style.ts`): a worktop's ends, a
   *  screen's top band, whether a drawer unit locks. Absent means the shape's defaults,
   *  which is what `blockStyleFor` resolves — so only a choice somebody made is stored,
   *  and a piece that is not a block never carries one. */
  blockStyle?: BlockStyle;
  /** The blocks a made piece is built from (`shape: 'made'` only), in its own frame.
   *  The piece moves, turns, collides and resizes as ONE part; the blocks are how it
   *  is drawn. `lib/made-piece.ts` packs, lays out and explodes it. */
  made?: MadeSpec;
  /** How its wood is finished (`lib/part-finish.ts`). Absent = natural, the grain
   *  as the piece is drawn. Only a shape in `WOOD_SHAPES` is offered the choice. */
  woodFinish?: WoodFinish;
  /** What its upholstery is (`lib/part-finish.ts`). Absent = linen, the weave every
   *  piece is drawn in. Only a shape in `FABRIC_SHAPES` is offered the choice. */
  fabricFinish?: FabricFinish;
  /** A curtain folded up into two tied-back stacks at the ends of its rod, the window
   *  between them clear. Absent = drawn across the rod, which is how every curtain is
   *  placed. `shape: 'curtain'` only; any other piece never carries it. */
  curtainOpen?: boolean;
  /** group id — parts sharing one move together (multi-select merge). */
  groupId?: string;
};

export type { BlockStyle };

// ─── Default scene (used until detection runs) ────────────────────────────
//
// The starter furniture a brand-new room opens with, and the first thing anyone
// sees of this product.
//
// It used to be written against the footprint's BOUNDING BOX — `±width/2`,
// `±depth/2` — and a bounding box is not a room. Every non-rectangular preset
// therefore furnished the void its own walls cut away: the L-shape's entire
// reading nook (armchair, side table) plus its floor lamp stood outside the room in
// mid-air, the U put the bed and both nightstands in its north notch, and the T put
// the sofa, the coffee table and the rug off the side of its stem. Five of the L's
// nine pieces were outside the house.
//
// So nothing here is authored in room coordinates any more. `lib/room-bays.ts`
// finds the rectangles of floor the room actually HAS, `backWall` picks the wall
// each group works off, and every piece is placed in that wall's own frame — `u`
// along it, `v` out from it. A rectangle gets one bay and reads exactly as it did
// before; an L gets its long leg and its wing; a custom footprint the user dragged
// into some shape nobody anticipated gets whatever it has.
//
// Two rules hold every piece placed here:
//
//   · **It must fit.** A piece is only kept if its whole footprint lands inside the
//     room and clear of what is already there. Nothing is ever shrunk to fit — a
//     one-metre room gets a plant and no sofa, which is the honest answer, and
//     `lib/clearance.ts` says the rest.
//   · **The numbers are the shared ones.** Gaps come from `lib/layout-rules.ts`'s
//     bands (450 mm sofa-to-table, a nightstand touching the bed), sizes go through
//     `clampDims`, and heights through `groundY`. The seed and the room report
//     cannot disagree, because they read the same table.
//
// Nothing is locked — it is all a starting point the user edits.

/** A place to arrange things: a wall, and the coordinates of that wall. `u` runs
 *  along it (0 = its middle), `v` out from it into the room (0 = the wall face). */
type SeedFrame = {
  /** The yaw that makes a part's front face into the room from this wall. */
  yaw: number;
  /** Inward normal, so a cluster can tell two frames apart. */
  nx: number;
  nz: number;
  /** Wall length, and how far the bay reaches from it. */
  width: number;
  depth: number;
  onWall: boolean;
  /** Midpoint of the wall — the frame's origin, so a world position can be read
   *  back as `(u, v)`. */
  mx: number;
  mz: number;
  at: (u: number, v: number) => [number, number];
};

/** Gap left between a piece and the wall behind it — `layout-rules`' figure, so a
 *  seeded piece, a user-snapped one and a settled one land in the same place. The
 *  local alias is kept because it reads at every one of its fifteen call sites
 *  below. */
const SEED_WALL_GAP = WALL_GAP;

/** Share of the smaller footprint two seeded pieces may share before the placement
 *  is refused. A seeding epsilon for floating-point contact, NOT the room report's
 *  collision bar — see `seats`. */
const SEED_TOUCH_SHARE = 0.02;

/** How far a dining chair is pushed under the table. Seating tucked under a work
 *  surface is what `tucksUnder` is about — and it is how a laid table looks. */
const CHAIR_TUCK = 0.12;

/** The seeded floor lamp. Named because its own width is part of where it stands:
 *  `lamp-seat` is a GAP between footprints, so an offset that ignores the lamp's half
 *  width is off by that much. */
const LAMP_DIM: [number, number, number] = [300, 300, 1700];

/** The seeded side table, named for the same reason as `LAMP_DIM`: `side-table-seat`
 *  is a gap between footprints, so an offset that ignores this width is off by it. */
const SIDE_TABLE_DIM: [number, number, number] = [450, 450, 550];

/** The three-seater the living group is built around. Named because two different
 *  decisions read it: what to place, and how much wall a room needs before that
 *  wall can hold it. */
const SOFA: [number, number, number] = [2200, 950, 880];

/** …and the two-seater for a bay whose wall cannot leave a route past a three-seater.
 *
 *  A DIFFERENT piece of furniture, not a shrunken one — the same distinction the
 *  screen sizes make, and the one non-negotiable 2 is about. The T's stem is 2.42 m
 *  across; a 2.2 m sofa in it leaves 110 mm at each end, which seals the alcove, and
 *  the room report duly said so: "Coffee table sits in part of the room that nothing
 *  connects to the door". A 1.6 m loveseat leaves 410 mm each side, and the arrangement
 *  is one people actually build in a narrow room. */
const LOVESEAT: [number, number, number] = [1600, 900, 850];

/** Area rugs the living group will try, largest first. Ordinary retail sizes — a rug
 *  is a thing you buy in a size, so a narrow room gets the smaller rug rather than the
 *  big one drawn small. */
const RUGS: Array<[number, number, number]> = [
  [2400, 1600, 5],
  [1700, 1200, 5],
];


/** Real panel sizes, largest first. The starter scene picks between them; the Library
 *  offers ONE row, the middle size, because a TV is a TV at any diagonal and the size
 *  is what the inspector is for — three rows of the same drawing read as three
 *  products. All three are named "TV" for the same reason, and because a starter piece
 *  is named as the Library row it is (`tests/seed-library-names.test.ts`).
 *
 *  A shallow room gets a SMALLER SET, never a shrunken one. `layout-rules` puts
 *  comfortable viewing at 1.2–2.5 × the diagonal, which is a property of the screen,
 *  so the honest way to satisfy it in a 2.1 m-deep bay is to choose a screen whose
 *  diagonal suits 2.1 m. Scaling the 65″ down would make the room *look* right and
 *  every measurement in it a lie. */
export const SCREENS: ReadonlyArray<{ name: string; dimMM: [number, number, number] }> = [
  { name: 'TV', dimMM: [1450, 60, 820] }, // 65″
  { name: 'TV', dimMM: [1230, 60, 710] }, // 55″
  { name: 'TV', dimMM: [970, 60, 570] }, // 43″
];
// `PART_LIBRARY`'s TV row is built FROM this list rather than typed out again beside
// it, so the starter room's screen and the Library's are one name and a real size.

/** The furthest a sofa is worth putting from the biggest screen there is — the top of
 *  `layout-rules`' 1.2–2.5 × diagonal band, resolved for `SCREENS[0]` rather than
 *  written down again.
 *
 *  Backing the sofa onto the far side of a deep bay is right until the bay is deeper
 *  than any television can carry. Measured on the 7.5 × 5.6 open plan: 5.4 m, which the
 *  room report reads as too FAR and which no catalog panel can fix, because scaling one
 *  up would be inventing a screen nobody sells. Past this the sofa comes off the wall
 *  instead — which is what a large living room looks like anyway, and it leaves a route
 *  behind it. */
const MAX_VIEW = (2.5 * Math.hypot(SCREENS[0].dimMM[0], SCREENS[0].dimMM[2])) / 1000;

/** The biggest screen a given viewing distance can seat someone in front of. Falls
 *  back to the smallest — a room too shallow even for that keeps a real 43″ set and
 *  lets the room report say the seat is close, which is true and fixable by moving
 *  the sofa, unlike a fake dimension. */
function screenFor(distance: number): { name: string; dimMM: [number, number, number] } {
  for (const s of SCREENS) {
    const diag = Math.hypot(s.dimMM[0], s.dimMM[2]) / 1000;
    if (distance >= diag * 1.2) return s;
  }
  return SCREENS[SCREENS.length - 1];
}

/** Does this opening sit in this frame's wall?
 *
 *  Same normal, and its centre projects inside the frame's run. What makes "not the
 *  door's wall, and not a window wall for a screen" answerable at all — and it is a
 *  question about the WALL, not about a distance, because a 65″ panel hung 200 mm to
 *  the side of a window is still on the window's wall. */
function frameCarries(f: SeedFrame, o: { x: number; z: number; rot: number }): boolean {
  const [onx, onz] = localToWorld(o.rot, 0, 1);
  if (onx * f.nx + onz * f.nz < 0.9) return false;
  // Along the frame, measured from its midpoint — the frame's own `u`.
  const [u] = worldToLocal(f.yaw, o.x - f.mx, o.z - f.mz);
  return Math.abs(u) <= f.width / 2 + 0.05;
}

/** The bay's sides as frames, best wall first. */
function seedFrames(bay: Bay, poly: Footprint, wantDepth?: number): SeedFrame[] {
  const sides = baySides(bay, poly);
  const best = backWall(sides, wantDepth);
  // A bay split out of the middle of an open plan touches no wall on its cut side;
  // it still has a longest axis, and something has to face down it.
  const ordered = [...sides].sort((a, b) => {
    if (a.onWall !== b.onWall) return a.onWall ? -1 : 1;
    if (a === best) return -1;
    if (b === best) return 1;
    return b.depth - a.depth || b.length - a.length;
  });
  return ordered.map((s) => ({
    yaw: s.yaw,
    nx: s.nx,
    nz: s.nz,
    width: s.length,
    depth: s.depth,
    onWall: s.onWall,
    mx: s.mx,
    mz: s.mz,
    at: (u: number, v: number) => {
      const [dx, dz] = localToWorld(s.yaw, u, v);
      return [s.mx + dx, s.mz + dz] as [number, number];
    },
  }));
}

/** A frame perpendicular to `f` — the side wall a wardrobe wants when the bed has
 *  taken the back one.
 *
 *  A wall carrying a window is taken last. Full-height storage is exactly what the
 *  window rule exists to keep off a window wall, and with nothing stopping it the
 *  seeded U put its 2.1 m wardrobe squarely in front of one — a fault the room report
 *  raised on the first open, on the app's own starter room. */
function crossFrame(frames: SeedFrame[], f: SeedFrame, openings: Opening[] = []): SeedFrame | undefined {
  const square = frames.filter((c) => c.onWall && Math.abs(c.nx * f.nx + c.nz * f.nz) < 0.1);
  return square.find((c) => !openings.some((o) => frameCarries(c, o))) ?? square[0];
}

/** How far a candidate spot is from a piece already placed. */
function spotDistance(frame: SeedFrame, spot: { u: number; v: number }, from: ScenePart): number {
  const [x, z] = frame.at(spot.u, spot.v);
  return Math.hypot(x - from.pos[0], z - from.pos[2]);
}

/** Clear wall a piece of this width needs before that wall can hold it. */
const wallFor = (widthMM: number) => widthMM / 1000 + 0.2;

/** How far along its wall a group should sit, given how much spare wall there is.
 *
 *  Centred when the wall can spare a route at BOTH ends, and pushed to one side when
 *  it can only spare one — because one usable 600 mm route beats two unusable 410 mm
 *  ones, and a bay whose every route is unusable is a bay nothing can be reached in.
 *  Zero when there is not even one route to make, since sliding the group then only
 *  moves which end is blocked.
 *
 *  It is also the first thing here that does not put everything at `u = 0`, which is
 *  its own small part of why the starter rooms read as drawn rather than lived in. */
function offCentre(wallWidth: number, pieceWidth: number): number {
  const slack = wallWidth - pieceWidth;
  if (slack >= 2 * WALK_MIN || slack < WALK_MIN) return 0;
  // Leave a full walkway on one side; the remainder falls to the other.
  return -(slack - WALK_MIN) / 2;
}

const clampU = (u: number, travel: number) => Math.max(-travel, Math.min(travel, u));

/** Where a placed part sits along its frame — the `u` that put it there, read back.
 *  What lets the rest of a group follow a piece whose own position was searched for
 *  rather than computed. */
function frameU(f: SeedFrame, part: ScenePart): number {
  return worldToLocal(f.yaw, part.pos[0] - f.mx, part.pos[2] - f.mz)[0];
}

/** Past this, more depth is not a better living room — it is a sofa too far from
 *  the screen. The top of the largest catalog screen's comfortable band plus the
 *  sofa, so the term stops rewarding depth exactly where the viewing rule does. */
const VIEW_DEPTH_ENOUGH = 3.3;

/** The wall to hang a screen on: one long enough for the sofa to stand against the
 *  other end of the bay, and of those, the one with enough depth to back away and
 *  the most wall to arrange along.
 *
 *  Rotating the group is free and the room report cares a great deal — a bay's short
 *  wall can offer twice the viewing distance of its long one. But depth is a
 *  requirement, not a maximand: picking the deepest wall outright put a 6 m room's
 *  sofa on the short wall, 5.4 m from the screen, which the report reads as too FAR.
 *  Where no wall can hold the sofa, `null` hands the choice back to the default
 *  ordering, which at least puts the screen on a real wall. */
function viewingWall(frames: SeedFrame[], sofaDepthMM: number, openings: Opening[] = []): SeedFrame | null {
  return viewingWalls(frames, sofaDepthMM, openings)[0] ?? null;
}

/** Every wall that could carry the screen, best first — the ranked form of the
 *  choice above, and the reason `defaultScene` can search at all.
 *
 *  The score is a local opinion about one bay, formed before the seeder knows what
 *  the other bay will do, where the sofa will actually fit along the wall, or whether
 *  the result leaves a route. Those are the things that turn out to decide whether a
 *  room reads as arranged. So the runner-up walls are kept rather than discarded, and
 *  §3.10.3 part VI's constructive search builds a whole room on each of the first few
 *  and lets `costBreakdown` settle it. */
function viewingWalls(frames: SeedFrame[], sofaDepthMM: number, openings: Opening[] = []): SeedFrame[] {
  // Two walls are ruled out before any arithmetic, and this is where the starter
  // room stops being decided by arithmetic at all:
  //
  //   · **Not the door's wall.** A screen hung beside a doorway is watched from the
  //     other end of the room, which is where the door's own route in runs.
  //   · **Not a window wall.** A television in front of a window is the one placement
  //     every viewing guide names, and `layout-rules`' window rule would report it on
  //     the first open. Backing the sofa onto the window instead is the arrangement
  //     people actually build, and it is the one this now produces.
  //
  // Falling back rather than failing: a bedsit whose every wall carries an opening
  // still needs somewhere for the screen, and a reported window beats no room.
  const clear = frames.filter((f) => !openings.some((o) => frameCarries(f, o)));
  const pool = clear.length > 0 ? clear : frames;
  const ok: Array<{ f: SeedFrame; score: number }> = [];
  for (const f of pool) {
    if (!f.onWall) continue;
    if (f.width < wallFor(SOFA[0])) continue;
    // Depth has to seat the sofa at all before it is worth comparing.
    if (f.depth < sofaDepthMM / 1000 + 0.3) continue;
    ok.push({ f, score: Math.min(f.depth, VIEW_DEPTH_ENOUGH) * 2 + f.width });
  }
  // `pool` comes out of `seedFrames` in a deterministic order and the sort is stable,
  // so equal-scoring walls keep it: the search below must enumerate the same plans in
  // the same order every time, or a room would seed differently on its second open.
  ok.sort((a, b) => b.score - a.score);
  return ok.map((e) => e.f);
}

/** How far a group could sit from a screen in this bay — the depth of the wall the
 *  living group would actually use. What decides which bay a living room gets. */
function viewingDepth(bay: Bay, poly: Footprint, openings: Opening[]): number {
  const f = viewingWall(seedFrames(bay, poly), SOFA[1], openings);
  return f ? Math.min(f.depth, VIEW_DEPTH_ENOUGH) : 0;
}

/** The side facing the one given — where a sofa backed against `f`'s far end ends
 *  up. Whether THAT is a wall or an opening onto the rest of the room decides
 *  whether a route has to be left behind the sofa. */
function oppositeFrame(frames: SeedFrame[], f: SeedFrame): SeedFrame | undefined {
  return frames.find((c) => c.nx * f.nx + c.nz * f.nz < -0.9);
}

/** The choices a starter room is made of that the seeder cannot make well on its own.
 *
 *  Each one used to be decided greedily, in isolation, before the thing that would
 *  settle it was known — which wall a group backs onto is chosen by one bay's own
 *  arithmetic, and which bay a group gets is chosen from a viewing depth, both of them
 *  blind to what the other group is about to do with the room. See §3.10.3 part VI. */
type SeedPlan = {
  /** Swap the living and dining groups between the two bays. */
  swap: boolean;
  /** Rank into `viewingWalls` for the living group. */
  livingWall: number;
  /** Rank into `seedFrames` for whatever the second bay gets. */
  secondWall: number;
  /** Which rung of `BED_LADDER` the bedroom starts at. */
  bedRung: number;
};

/** How many runners-up each choice keeps — **four, because a bay has four sides.**
 *
 *  Not a budget. It was three to begin with, which is a budget wearing the clothes of a
 *  cap: it silently withheld one wall of every rectangular bay from the search, and the
 *  T's seeded cost went **5.5 → 1.6, with a sixteenth piece placed**, the moment the
 *  fourth was allowed. Five measures identical to four in every preset, which is the
 *  confirmation that four is the real ceiling and not another guess.
 *
 *  The product is what it bounds: 2 × 4 × 4 = **32 plans at most**, one build-and-score
 *  being 264–461 µs plus the clearance field, so the worst preset seeds in ~53 ms and a
 *  plain rectangle in 0.5 ms. §3.10.3 part VI has the arithmetic for why it is not 200.
 *
 *  `bedRung` does not raise that 32. It is only ever > 1 for the `u`, which has no
 *  swap and no second wall, so its product is 1 × 4 × 1 × 3 = 12; the `t`/`open`
 *  pair that sets the ceiling seeds no bedroom and stays at 2 × 4 × 4. */
const PLAN_RANKS = 4;

/** The bed sizes a starter bedroom may be built from, widest first.
 *
 *  EU mattress standards, and the widths `classSize` gives "queen", "double" and
 *  "single" bed, so the seeded room and the search agree about what a Queen is. Every
 *  one of them is 2000 long — width is the only axis that separates them, which is
 *  why a bed that does not work in a bay cannot be fixed by shortening it.
 *
 *  **Every rung is the Library's one Bed** — its shape, its name — at a width. `size`
 *  is the ladder's own word and is never shown: a seeded room holds only pieces the
 *  Library sells, under the names it sells them by, so a person never meets a
 *  "Queen bed" they cannot find to add (`tests/seed-library-names.test.ts`).
 *
 *  It is a LADDER rather than one size because a single fits rooms a double does
 *  not. The seeder walks down it when a rung will not
 *  fit, and `SeedPlan.bedRung` lets the plan search start further down — which is
 *  what it needs when a rung fits geometrically and still strands the floor behind
 *  it. Correcting the bed's transposed dims made that case real: at 6 × 5 the U's
 *  bay holds a 1600 × 2000 queen with bed, wardrobe and nightstands, and leaves no
 *  route to the door wider than 600 mm, so `navigabilityCost` charged the winning
 *  plan 750.6 where the mis-shaped bed had scored 0. The search was never blind; it
 *  had no better room to choose. This gives it one. */
export const BED_LADDER: ReadonlyArray<{ size: 'queen' | 'double' | 'single'; shape: Shape; dim: [number, number, number] }> = [
  { size: 'queen', shape: 'bed-double', dim: [1600, 2000, 600] },
  { size: 'double', shape: 'bed-double', dim: [1400, 2000, 600] },
  { size: 'single', shape: 'bed-double', dim: [900, 2000, 600] },
];


export function defaultScene(
  layoutId: LayoutId = 'rect',
  w: number = ROOM.width,
  d: number = ROOM.depth,
  opts: { footprint?: Footprint; height?: number } = {},
): ScenePart[] {
  const poly: Footprint = roomFootprint({ width: w, depth: d, layoutId, footprint: opts.footprint });
  const height = opts.height ?? ROOM.height;
  const bays = roomBays(poly, { max: 2, minSide: 0.9, minArea: 1.2 });
  if (bays.length === 0) return [];

  const build = (plan: SeedPlan): ScenePart[] => {
    const parts: ScenePart[] = [];
    const counters: Record<string, number> = {};

    // ── The openings, before any furniture ───────────────────────────────────
    //
    // A room with no door has no reason for any wall to be its back wall, which is
    // exactly why the arrangements below used to be decided by wall arithmetic and read
    // as arbitrary. Placed first so every group is arranged AGAINST them: the screen
    // avoids the door's wall and the windows, the door's swing and the way in from it
    // are floor nothing may be seeded onto, and a desk can find its daylight. See
    // `lib/room-openings.ts` for the two rules that choose them.
    const openings = openingsForRoom(poly);
    for (const o of openings) {
      const category: Category = o.kind === 'door' ? 'door' : 'other';
      const shape: Shape = o.kind === 'door' ? 'door' : 'window';
      counters[category] = (counters[category] ?? 0) + 1;
      parts.push({
        id: `${category}-${counters[category]}`,
        category,
        name: o.name,
        shape,
        pos: [o.x, o.y, o.z],
        rot: o.rot,
        dimMM: clampDims(category, shape, o.dimMM),
        locked: false,
        // Derived here too, though a door and a window are both wall-mounted and both
        // square, so neither answer changes. The point is that the seeder now has ONE
        // answer at every site it builds a part: this was the fourth, and a hand-set
        // flag that happens to be right is indistinguishable from one that is not.
        wallMounted: isWallMountedPart(category, shape) || undefined,
        circle: isRoundPart(shape) || undefined,
      });
    }
    /** The floor an opening claims: a door's swing, and the route in from it. Nothing
     *  is seeded into either — the room report would report it on the first open, and
     *  a starter room that fails its own check is the worst possible first impression. */
    const openingZones: Foot[] = [];
    for (const p of parts) {
      if (p.category === 'door') {
        for (const zn of accessZones(p, p.pos[0], p.pos[2], p.rot)) openingZones.push(zn.foot);
        openingZones.push(doorPath(p, routeWidth(poly)));
      }
    }

    /** Place one piece in a frame, or don't. Returns null when the piece would end up
     *  outside the room or inside something already placed — the caller can then try
     *  another spot, or do without. The id counter only advances on a piece that was
     *  actually kept, so ids stay dense. */
    const place = (
      category: Category,
      name: string,
      shape: Shape,
      dimMM: [number, number, number],
      frame: SeedFrame,
      u: number,
      v: number,
      opt: { turn?: number; extra?: Partial<ScenePart>; keepClear?: boolean } = {},
    ): ScenePart | null => {
      const dim = clampDims(category, shape, dimMM);
      const [x, z] = frame.at(u, v);
      const candidate: ScenePart = {
        id: '',
        category,
        name,
        shape,
        pos: [x, groundY(category, shape, dim, height), z],
        // Wrapped to (−π, π]. `angleDelta(x, 0)` is that, and reusing it beats a second
        // way of saying the same thing. A frame on the −π wall plus any turn away from
        // the room lands outside the principal range — the same rotation, written as
        // −188°, which is what `PlanChrome` would then print at the user.
        rot: angleDelta(frame.yaw + (opt.turn ?? 0), 0),
        dimMM: dim,
        locked: false,
        // DERIVED, for the reason the `wallMounted` comment in `dress`'s `add` gives at
        // length: a flag hand-set at the call sites is a flag that is right at the sites
        // someone remembered. `circle` was set that way at four of the five places this
        // seeder makes a round piece, and the fifth — the `u` layout's bedside lamp — was
        // seeded square. `normalizeStoredParts` re-derives both flags, but ONLY on the
        // three paths that load a persisted snapshot; the seed path hands `defaultScene`
        // straight to `setParts`, by design, because the seeder is supposed to author it.
        // So that lamp had a square footprint in a fresh room and a round one after a save
        // and a reload, in both the plan and the collision test, while the 3D tab drew a
        // cylinder throughout.
        //
        // `|| undefined` matches what every reader does: the field is optional and absent
        // is the same answer as `false`.
        circle: isRoundPart(shape) || undefined,
        wallMounted: isWallMountedPart(category, shape) || undefined,
        ...opt.extra,
      };
      if (!seats(candidate, parts, poly)) return null;
      if (blocksOpening(candidate, openingZones)) return null;
      if (opt.keepClear && pinches(candidate, parts)) return null;
      counters[category] = (counters[category] ?? 0) + 1;
      candidate.id = `${category}-${counters[category]}`;
      parts.push(candidate);
      return candidate;
    };

    /** The first of several spots that works.
     *
     *  `away` reorders the candidates furthest-first from a point — how a bookshelf
     *  ends up at the far end of the wall from the armchair rather than 340 mm from
     *  its side table, which is a gap the room report calls a tight walkway and is
     *  right to. Spacing is not something a fit test can see. */
    const placeSomewhere = (
      category: Category,
      name: string,
      shape: Shape,
      dimMM: [number, number, number],
      frame: SeedFrame,
      spots: Array<{ u: number; v: number; turn?: number }>,
      extra: Partial<ScenePart> = {},
      away?: ScenePart | null,
      keepClear = false,
    ): ScenePart | null => {
      const ordered = away
        ? [...spots].sort((a, b) => spotDistance(frame, b, away) - spotDistance(frame, a, away))
        : spots;
      for (const s of ordered) {
        const hit = place(category, name, shape, dimMM, frame, s.u, s.v, { turn: s.turn, extra, keepClear });
        if (hit) return hit;
      }
      return null;
    };

    // ── Living room: a screen on the wall, a sofa the right distance from it ───
    const living = (bay: Bay, opt: { routeBehind?: boolean; wall?: number } = {}) => {
      const frames = seedFrames(bay, poly);
      const candidates = viewingWalls(frames, SOFA[1], openings);
      const f = candidates[opt.wall ?? 0] ?? candidates[0] ?? frames[0];

      // A three-seater only where the wall can still leave a route past one. A bay
      // narrower than that gets a two-seater, which is a different piece of furniture
      // rather than a shrunken one — see `LOVESEAT`, and rule 2.
      const sofaDim = f.width >= SOFA[0] / 1000 + WALK_MIN ? SOFA : LOVESEAT;
      const sofaHalf = sofaDim[1] / 2000;
      // Backed onto the far side of the bay — unless another group is on the other
      // side of that edge, in which case a route comes first. Circulation outranks
      // screen size here for the same reason it does in `layout-score`'s weights: a
      // walkway you cannot use is a worse room than a screen one size down. In the
      // T-shape this is the whole difference — 25 cm between the sofa's back and a
      // dining chair, or 60 cm and a 43″ set.
      //
      // …and never further from the screen than any screen can be watched from. A bay
      // deeper than `MAX_VIEW` stops being a reason to back the sofa further away and
      // starts being a room with a walkway behind the sofa, which is what it is.
      const behind = opt.routeBehind && !oppositeFrame(frames, f)?.onWall ? WALK_MIN : SEED_WALL_GAP;
      const vSofa = Math.max(
        sofaHalf + SEED_WALL_GAP,
        Math.min(f.depth - sofaHalf - behind, MAX_VIEW),
      );
      // The screen is CHOSEN, not scaled: the biggest panel in the catalog whose own
      // 1.2 × diagonal minimum fits the distance this wall can actually offer. A 43″
      // set in a shallow room is a different product, not a 65″ one drawn small — the
      // same distinction as a single bed instead of a double.
      const screen = screenFor(vSofa - 0.06);

      // ── Where along the wall the group sits ──────────────────────────────────
      //
      // Not `u = 0`. Two different things push it off centre, and both were reported
      // as faults on the app's own starter rooms before it did:
      //
      //   · **A seat across a narrow alcove is a wall.** The T's stem is 2.42 m and a
      //     centred two-seater leaves 410 mm at each end, so the room report said what
      //     it should — "Coffee table sits in part of the room that nothing connects to
      //     the door". Slid to one side the same furniture leaves one 600 mm route in.
      //   · **A door on the NEXT wall reaches round the corner.** The open plan's sofa
      //     clipped the swing of a door on the wall beside it by 5 % of its own
      //     footprint, so the placement was refused and the room came out with a
      //     television, a coffee table and nowhere to sit.
      //
      // So the offset is searched rather than computed: the composed answer first, then
      // steps out along the wall either way. Whatever the sofa accepts is where the
      // whole group goes, so the screen still faces the seat.
      const sofaW = sofaDim[0] / 1000;
      const travel = Math.max(0, (f.width - sofaW) / 2);
      const uBase = offCentre(f.width, sofaW);
      const uTries = [uBase];
      for (let step = 0.3; step <= travel + 1e-9; step += 0.3) {
        uTries.push(clampU(uBase + step, travel), clampU(uBase - step, travel));
      }
      const sofa = placeSomewhere(
        'sofa',
        'Sofa',
        'sofa',
        sofaDim,
        f,
        uTries.map((u) => ({ u, v: vSofa, turn: Math.PI })),
      );
      const uGroup = sofa ? frameU(f, sofa) : uBase;
      place('tv', screen.name, 'tv', screen.dimMM, f, uGroup, 0.06);

      // 450 mm off the sofa — the middle of layout-rules' reach-from-the-seat band —
      // but never through the screen wall behind it. Pulling the sofa forward for a
      // route (above) walks the table toward that wall, and in the T's stem it walked
      // 20 mm past it: the gap the relation wants is not always a gap the room has, and
      // the wall wins. The 400 mm end of the band absorbs the difference.
      const tableDim: [number, number, number] = [1100, 600, 420];
      const tableHalf = tableDim[1] / 2000;
      const vTable = Math.max(tableHalf + SEED_WALL_GAP, vSofa - sofaHalf - 0.45 - tableHalf);
      place('table', 'Coffee table', 'coffee-table', tableDim, f, uGroup, vTable);

      // A rug with the sofa's front legs on it, where `rugOffset` — the rule the solver
      // scores it against — puts one. It used to sit halfway between the sofa and the
      // table, which ran a 2.4 × 1.6 rug 350 mm under the sofa: back legs and all.
      // Rugs come in sizes, so a narrow bay gets a smaller one rather than a large one
      // shoved through the wall — the T's stem is 2.42 m across and a 2.4 m rug touches
      // both sides of it. Largest first; if neither fits, the group does without, which
      // is honest: no rug is a valid answer.
      if (sofa) {
        for (const dim of RUGS) {
          // Laid square to the wall (turn 0), so its depth is what runs out from the
          // sofa's front — which points toward the screen, down `v`.
          const vRug = vSofa - rugOffset('seat', sofaHalf, dim[1] / 2000);
          if (place('rug', 'Rug', 'rug', dim, f, uGroup, vRug)) break;
        }
      }

      // A plant in the corner by the screen — but only where it is not in the way of
      // anything. It is the one piece here that is pure filler: it has no relation to
      // the group, so a walkway it narrows is a walkway narrowed for nothing, and a
      // narrow bay is better off without it than with a tight-passage finding. Tried at
      // both ends, furthest from the sofa first.
      placeSomewhere(
        'plant',
        'Plant',
        'plant',
        [400, 400, 1600],
        f,
        [
          { u: -(f.width / 2 - 0.4), v: 0.4 },
          { u: f.width / 2 - 0.4, v: 0.4 },
          { u: -(f.width / 2 - 0.4), v: f.depth - 0.4 },
        ],
        {},
        sofa,
        true,
      );
      // Beside the sofa, at either end — and never in FRONT of it. A fallback spot at
      // `vSofa − 0.6` used to land the lamp inside the sofa's own 350 mm stand-up zone
      // in a narrow bay, which the room report then reported: "Sofa has 0 cm in front".
      // A floor lamp is not one of the sofa's zone guests, and it should not be.
      //
      // Beside the sofa, at a gap taken from `lamp-seat` itself rather than restated
      // here. A quarter of the band keeps the lamp at the near end of what the rule
      // allows — "beside the seat it lights" means beside it — while staying inside
      // whatever the rule currently says, which a copied figure cannot promise.
      // Derived from the sofa actually placed too, so a loveseat's lamp comes in
      // closer rather than sitting at a three-seater's offset.
      const lampGap = (fixedBand('lamp-seat')?.[1] ?? 0.7) * 0.25;
      const lampU = sofaDim[0] / 2000 + LAMP_DIM[0] / 2000 + lampGap;
      placeSomewhere(
        'lamp',
        'Floor lamp',
        'lamp-floor',
        LAMP_DIM,
        f,
        // Beside the sofa FIRST, the ends of the wall only as a fallback — and beside
        // the sofa where the sofa actually is, not where `u = 0` is.
        //
        // Both halves of that were wrong, and together they were the single largest
        // fault left in any starter room. `lamp-seat` asks for a 0–0.7 m gap to the
        // seat it lights; the wall-end spots came first in this list and fit, so the
        // lamp took one — 2.75 m from the sofa on the L's 6 m wall. That one piece was
        // 3.7–5.0 of the L's 6.63 relation cost, and moving it was the biggest single
        // gain Suggest could find on a brand-new room. Which is the complaint this
        // whole line of work started from: the app shipping a room, then immediately
        // offering to fix it.
        //
        // The `u = 0` half is drift. These offsets were written when the group was
        // centred on its wall; the sofa's `u` is SEARCHED now (see `uTries`), and
        // nothing moved these with it — so on any wall where the search shifted the
        // group, "beside the sofa" pointed at empty floor.
        [
          { u: uGroup + lampU, v: vSofa },
          { u: uGroup - lampU, v: vSofa },
          { u: f.width / 2 - 0.25, v: vSofa },
          { u: -(f.width / 2 - 0.25), v: vSofa },
        ],
      );
    };

    // ── Dining: a table off the middle of the bay, chairs tucked under it ──────
    const dining = (bay: Bay, opt: { wall?: number } = {}) => {
      const frames = seedFrames(bay, poly);
      const f = frames[opt.wall ?? 0] ?? frames[0];
      const dim: [number, number, number] = [1500, 850, 750];
      const hw = dim[0] / 2000;
      const hd = dim[1] / 2000;
      // Centred if the bay can give a seated diner the 900 mm pull-back on BOTH long
      // sides; otherwise against the wall, which is what `layout-rules` means by
      // asking for three sides of four. Centring a table in a 2.1 m-deep bay gives
      // 630 mm on each side — two sides too tight instead of one side against a wall
      // and three that work, which is the arrangement people actually build.
      const vTable = f.depth / 2 - hd >= WALK_COMFORT ? f.depth / 2 : hd + SEED_WALL_GAP;
      if (!place('table', 'Dining table', 'desk-standard', dim, f, 0, vTable)) return;

      const chair: [number, number, number] = [480, 520, 850];
      const reach = chair[1] / 2000 - CHAIR_TUCK;
      for (const spot of [
        { u: 0, v: vTable - hd - reach, turn: 0 },
        { u: 0, v: vTable + hd + reach, turn: Math.PI },
        { u: -(hw + reach), v: vTable, turn: Math.PI / 2 },
        { u: hw + reach, v: vTable, turn: -Math.PI / 2 },
      ]) {
        place('chair', 'Dining chair', 'chair-dining', chair, f, spot.u, spot.v, { turn: spot.turn });
      }
    };

    // ── Bedroom: head of the bed to the wall, a side to get in on ─────────────
    const bedroom = (bay: Bay, opt: { wall?: number; rung?: number } = {}) => {
      const frames = seedFrames(bay, poly);
      const f = frames[opt.wall ?? 0] ?? frames[0];
      // Down the ladder from wherever the plan starts. `bed` is whatever actually
      // landed, so `bedHalfW` below is the placed bed's width and not the wished-for
      // one — the nightstands follow the bed that exists.
      const start = Math.min(opt.rung ?? 0, BED_LADDER.length - 1);
      let sleeper: ScenePart | null = null;
      let bed: [number, number, number] = BED_LADDER[start].dim;
      for (let i = start; i < BED_LADDER.length && !sleeper; i++) {
        const rung = BED_LADDER[i];
        // Derived from the rung, never typed beside it: half the LENGTH is how far the
        // bed stands off the wall its head is against.
        sleeper = place('bed', 'Bed', rung.shape, rung.dim, f, 0, rung.dim[1] / 2000 + SEED_WALL_GAP);
        if (sleeper) bed = rung.dim;
      }
      const bedHalfW = bed[0] / 2000;
      // Touching the head end on both sides — layout-rules wants a nightstand within
      // 150 mm of the bed, and both sides of a double are somebody's side.
      const stand: [number, number, number] = [450, 400, 550];
      const uStand = bedHalfW + stand[0] / 2000 + SEED_WALL_GAP;
      for (const u of [-uStand, uStand]) {
        place('nightstand', 'Nightstand', 'nightstand', stand, f, u, stand[1] / 2000 + SEED_WALL_GAP);
      }

      // Wardrobe on a side wall, where its 600 mm of door swing is not the bed.
      const side = crossFrame(frames, f, openings) ?? f;
      const wardrobe: [number, number, number] = [1800, 600, 2100];
      const vWardrobe = wardrobe[1] / 2000 + SEED_WALL_GAP;
      placeSomewhere(
        'wardrobe',
        'Wardrobe',
        'wardrobe',
        wardrobe,
        side,
        [
          { u: 0, v: vWardrobe },
          { u: -side.width / 4, v: vWardrobe },
          { u: side.width / 4, v: vWardrobe },
        ],
        {},
        sleeper,
      );
    };

    // ── A reading nook, for the wing of an L (or any leftover corner) ─────────
    const nook = (bay: Bay, opt: { wall?: number } = {}) => {
      const frames = seedFrames(bay, poly);
      const f = frames[opt.wall ?? 0] ?? frames[0];
      const chair: [number, number, number] = [800, 800, 900];
      const chairHalf = chair[1] / 2000;
      const vChair = Math.min(f.depth - chairHalf - SEED_WALL_GAP, chairHalf + 0.35);
      // Along the wing, AWAY from the living group and not pinching it. A wing opens off
      // the room's main bay, so the nook's default end is the shared edge — which put
      // the armchair 250 mm behind the sofa's back, i.e. across the only route from one
      // half of the room to the other.
      const group = parts.find((p) => p.category === 'sofa') ?? null;
      // …and TURNED TOWARD it, which is the half of `armchair-sofa` that a distance
      // cannot state. `relationCost` charges a `faces` relation twice: once for the gap,
      // once for the heading — `2 × angleCost` — and the seeder was only ever answering
      // the first. On the L that was the WHOLE of its relation cost: the armchair sat
      // 2.355 m from the sofa with a 1.2–2.6 m band, i.e. dead centre, and was still
      // charged 0.479 for sitting square to its own wall while the sofa lay 43° off its
      // nose. `Suggest` then answered the only way it could — by shoving a chair that
      // was already in the right place, up to 735 mm, on every seed.
      //
      // Derived from the spot, not chosen: each candidate carries the turn that aims it
      // at the group from THERE, so `seats` tests the footprint the chair will actually
      // have. An angled chair is also free under `alignment`, which asks for a quarter
      // turn from something and forgives 45° outright.
      const aimAtGroup = (u: number, v: number): number => {
        if (!group) return 0;
        const [x, z] = f.at(u, v);
        return angleDelta(Math.atan2(group.pos[0] - x, group.pos[2] - z), f.yaw);
      };
      const armchair = placeSomewhere(
        'chair',
        'Armchair',
        'chair-armchair',
        chair,
        f,
        [0.35, -0.35, 0].map((u) => ({ u, v: vChair, turn: aimAtGroup(u, vChair) })),
        {},
        group,
        true,
      );
      if (armchair) {
        // Within reach of the arm of the chair, on whichever side has the room — at a
        // gap taken from `side-table-seat` rather than restated here, for the same
        // reason the floor lamp's is. A quarter of the band: "within reach of the arm"
        // means the near end of what the rule allows, not the middle of it.
        const [uChair] = worldToLocal(f.yaw, armchair.pos[0] - f.mx, armchair.pos[2] - f.mz);
        const sideGap = (fixedBand('side-table-seat')?.[1] ?? 0.4) * 0.25;
        const reach = chair[0] / 2000 + SIDE_TABLE_DIM[0] / 2000 + sideGap;
        placeSomewhere(
          'table',
          'Side table',
          'side-table',
          SIDE_TABLE_DIM,
          f,
          [
            { u: uChair + reach, v: vChair },
            { u: uChair - reach, v: vChair },
          ],
          {},
          group,
        );
      }
      const shelf: [number, number, number] = [900, 350, 1800];
      const side = crossFrame(frames, f, openings) ?? f;
      const vShelf = shelf[1] / 2000 + SEED_WALL_GAP;
      placeSomewhere(
        'shelf',
        'Bookshelf',
        'bookshelf',
        shelf,
        side,
        [
          { u: -side.width / 3, v: vShelf },
          { u: side.width / 3, v: vShelf },
          { u: 0, v: vShelf },
        ],
        {},
        armchair,
      );
    };

    /** Somewhere green, for a bay too small to furnish. */
    const alcove = (bay: Bay) => {
      const f = seedFrames(bay, poly)[0];
      placeSomewhere(
        'plant',
        'Plant',
        'plant',
        [400, 400, 1600],
        f,
        [
          { u: 0, v: 0.4 },
          { u: 0, v: f.depth / 2 },
        ],
      );
    };

    // Which bay gets what. The layout preset states an intention — layout-pick sells
    // the U as a bedroom and the T as "living + dining" — but the BAYS decide whether
    // the room can keep the promise, so every secondary group is conditional on there
    // being somewhere to put it.
    const second = (minArea: number) => secondBay(bays, minArea);
    const halves = (minArea: number) => halveBays(bays, minArea);

    switch (layoutId) {
      case 'u': {
        bedroom(bays[0], { wall: plan.livingWall, rung: plan.bedRung });
        const spare = second(1.2);
        if (spare) alcove(spare);
        break;
      }
      case 't':
      case 'open': {
        const pair = halves(4.5);
        if (pair) {
          // The living group goes where the VIEWING DEPTH is, not where the floor is.
          // Handing it the larger bay by area put the sofa 1.6 m from a 65″ screen in
          // the T's 2.1 m-deep bar while its 2.6 m-deep stem — which needs no viewing
          // distance to seat four at a table — got the dining set. Swapping the two
          // costs nothing and is what a person would have done.
          //
          // That reading is still the plan the search starts from — `plan.swap` is
          // false for the first candidate — but it is now a starting point and not the
          // answer: viewing depth is one bay's opinion of itself, and which bay should
          // hold the sofa also depends on where the dining set then has to go.
          const [a, b] = pair;
          const deeper = viewingDepth(b, poly, openings) > viewingDepth(a, poly, openings) + 0.05;
          const flip = plan.swap ? !deeper : deeper;
          living(flip ? b : a, { routeBehind: true, wall: plan.livingWall });
          dining(flip ? a : b, { wall: plan.secondWall });
        } else {
          living(bays[0], { wall: plan.livingWall });
        }
        break;
      }
      case 'l': {
        living(bays[0], { wall: plan.livingWall });
        const wing = second(2.5);
        if (wing) nook(wing, { wall: plan.secondWall });
        break;
      }
      default: {
        living(bays[0], { wall: plan.livingWall });
        // A custom footprint can have a wing the presets don't; furnish it if so.
        const wing = second(2.5);
        if (wing) nook(wing, { wall: plan.secondWall });
      }
    }

    // ── Dressing, once the furniture is settled ──────────────────────────────
    //
    // The other half of "it doesn't look like a room someone lives in". Everything
    // above answers where the furniture goes; none of it answers why the room looks
    // like a showroom, and the answer to that is that a showroom has no pictures, no
    // curtains and one light. Five to nine pieces of furniture on bare walls is a
    // vignette.
    //
    // Every piece here is **wall- or ceiling-mounted**, which is what makes it safe to
    // add late: `isObstacle` is false for all of them, so none of it takes floor, blocks
    // a route, narrows a walkway or enters anybody's access zone. It is most of the
    // difference in the scene, and the catalog already carries every one of them.
    //
    // **It no longer costs nothing in the room report, and that sentence used to be
    // here.** `clash-mounted` (rule 2b) gates on `wallMounted`, not on `isObstacle`, so
    // the whole of this pass IS its mounted side: a dressing piece hung where a wardrobe
    // stands is a reported error. The presets are quiet today and
    // `tests/mounted-clash.test.ts` sweeps all twelve to keep them that way — but
    // anything added here has to fit around the furniture, not merely avoid the floor.
    dress(parts, poly, height, counters);

    // Belt and braces. Everything above is gated on fitting, so this normally has
    // nothing to do — but it is the same guarantee the detection path needs, and one
    // function making it for both beats two hand-checked seeds.
    return settleParts(parts, poly);
  };

  // ── The search: build a few whole rooms and keep the one that scores best ──
  //
  // §3.10.3 part VI. Every choice above is a local one: which wall the sofa backs
  // onto is decided from one bay's own width and depth, and which bay the living
  // group gets is decided from a viewing depth — both of them before the seeder knows
  // what the other group will do, where the sofa will actually fit along that wall, or
  // whether the result leaves anyone a way through. That is measurable rather than
  // aesthetic: the seeded T scored **85.5** against a cost function that was sitting
  // right there and was never asked.
  //
  // So the choices become a plan, a few plans get built in full, and `costBreakdown`
  // — the same function the solver descends — says which room won. The seeder can no
  // longer emit a room its own cost function hates, because that room now has to beat
  // the others.
  //
  // **Including the clearance field, on every candidate.** The solver cannot afford
  // that and tiers instead; this does not have to, and the difference is the size of
  // the candidate set, not a difference of opinion about the cost. `solveLayout`
  // evaluates around sixteen thousand proposals, where a term 65–92× an evaluation is
  // the entire budget; `enumeratePlans` returns **thirty-two at the very most**, where
  // the same term is ~1.5 ms each and the worst preset seeds in 48 ms.
  //
  // Two tiers were tried here first, and were wrong twice over. Circulation is not
  // predictable from the other terms — that is the whole reason it exists as a term —
  // so any filter that ranks without it drops rooms that would have won. Measured on
  // the T, where every plan but one strands floor: a 15-piece plan sealing off 2.36 m²
  // filled all four finalist slots, and reserving a slot per part count only moved the
  // failure down a level, since the cheapest 14-piece plan strands 2.43 m² while the
  // third-cheapest strands none. The room that shipped had two clearance findings on
  // its first open. A cheap filter in front of an unpredictable term is a way of not
  // asking the question.
  const plans = enumeratePlans(layoutId, bays, poly);
  if (plans.length === 1) return build(plans[0]);

  const built = plans.map(build);
  // A plan that simply failed to place things is not a tidy room, it is an empty one,
  // and every term here gets CHEAPER as furniture is removed. So a piece that could
  // not be placed is charged at exactly what a piece nobody can reach is charged —
  // `STRANDED_PIECE` at the navigation weight — which is the same failure stated
  // twice: part of the room is not part of the room.
  //
  // That charge is FLAT, and the sentence above is true of a nightstand and false of
  // the piece the room is named after. A missing nightstand and a missing bed are both
  // 240 units, which is why a bedless plan could win a bedroom: measured at the U's
  // 6 × 4, the bedless room scored 484.06 against the best bed-bearing room's 496.95
  // and took the room by 2.7%. Rule (B) below is what answers that, rather than a
  // heavier charge — a weight tuned until the bed wins is a weight tuned against the
  // one size someone happened to print.
  const most = Math.max(...built.map((p) => p.length));

  const scored = built.map((parts, i) => {
    const ctx: LayoutContext = { parts, movable: parts.map(() => true), footprint: poly };
    const model = prepare(ctx);
    const places = parts.map((p) => ({ x: p.pos[0], z: p.pos[2], yaw: p.rot }));
    const missing = (most - parts.length) * STRANDED_PIECE * DEFAULT_WEIGHTS.navigation;
    const bd = costBreakdown(model, places, DEFAULT_WEIGHTS, NAV_CELL);
    return {
      parts,
      rung: plans[i].bedRung,
      hasBed: parts.some((q) => q.category === 'bed'),
      navigation: bd.navigation,
      total: bd.total + missing,
    };
  });

  // Strictly less than, so an exact tie keeps the earlier plan — and plan zero is
  // the greedy one, so a room the search cannot improve on comes out unchanged.
  const cheapest = (of: typeof scored): ScenePart[] => {
    let best = of[0].parts;
    let bestCost = Infinity;
    for (const c of of) {
      if (c.total < bestCost) {
        bestCost = c.total;
        best = c.parts;
      }
    }
    return best;
  };

  // ── Which BED, before which wall ─────────────────────────────────────────────
  //
  // The rung is not a cost dimension, and letting it be one was measured doing real
  // damage: at the U's 8 × 7.5 all three rungs place thirteen pieces with navigation
  // 0.0 and nothing missing, and their totals are 4.31 / 4.29 / 4.28 — so the bed in
  // a user's starter bedroom was decided by 0.03 on 4.3, under 1%, in terms that say
  // nothing about beds. 8 × 6.5 gave the queen and 8 × 7.5 the single off the same
  // ladder, which is a BIGGER room getting a SMALLER bed; the U's bays are strictly
  // monotonic in depth (measured), so that was never the footprint's doing.
  //
  // `DEFAULT_WEIGHTS` has no opinion about bed size, and the honest answer to that is
  // to take the choice away from it rather than to add a term that gives it one. A
  // lexicographic "cheapest, then widest" does not work either: 4.28 and 4.29 are not
  // a tie, so the widest-bed criterion never runs unless it is "within ε", and ε is
  // the tuned constant in a different coat.
  //
  // So the rung is chosen first, by a predicate, and the wall search runs inside it:
  //
  //   (A) the widest rung whose best plan places the bed AND strands nothing.
  //       `navigation === 0` is not a threshold — it is the definition of "this room
  //       strands no floor", and it is already computed. Monotonic by construction: a
  //       deeper bay cannot make a narrow rung qualify where a wide one did not.
  //   (B) failing that, the widest rung that places a bed AT ALL, and `clearance.ts`
  //       reports the route. This is rule 2 of CLAUDE.md where nobody had applied it —
  //       dropping the piece is the limit case of silently resizing it to fit, and the
  //       one form of it the user cannot see. A stranded route is a warning they can
  //       act on; a missing bed is absence.
  //   (C) no plan places a bed — every preset but the `u`, which seeds no bedroom at
  //       all — and the global cheapest stands, exactly as before.
  const rungsPresent = [...new Set(scored.map((c) => c.rung))].sort((a, b) => a - b);
  for (const stage of [(c: (typeof scored)[number]) => c.hasBed && c.navigation === 0, (c: (typeof scored)[number]) => c.hasBed]) {
    for (const rung of rungsPresent) {
      const ok = scored.filter((c) => c.rung === rung && stage(c));
      if (ok.length) return cheapest(ok);
    }
  }
  return cheapest(scored);
}

/** Which bay a second group would get, and how a lone bay is cut in half for two. */
function secondBay(bays: Bay[], minArea: number): Bay | null {
  return bays[1] && bays[1].area >= minArea ? bays[1] : null;
}
function halveBays(bays: Bay[], minArea: number): [Bay, Bay] | null {
  const b = secondBay(bays, minArea);
  if (b) return [bays[0], b];
  if (bays[0].area >= minArea * 2.4) return splitBay(bays[0]);
  return null;
}

/** The plans worth building for this room.
 *
 *  Bounded by construction rather than by a budget: the product of how many real
 *  alternatives each choice has, capped at `PLAN_RANKS`. A room with one usable
 *  viewing wall and no second group therefore gets **one plan and no search at all**,
 *  which is the common case and costs exactly what the seeder cost before.
 *
 *  It mirrors the switch in `defaultScene` rather than approximating it, and that is
 *  load-bearing in both directions: enumerating a knob the layout does not read builds
 *  the identical room several times over — the first draft did, three times for a plain
 *  rectangle — and enumerating too few silently narrows the search to the greedy
 *  answer. Both are invisible; only the second is harmful, and it is the one that
 *  looks like success.
 *
 *  Plan zero is always the greedy plan — no swap, top-ranked wall for both groups —
 *  which is the room the seeder produced before this existed. The search can therefore
 *  only ever return that room or one that scores better than it. */
function enumeratePlans(layoutId: LayoutId, bays: Bay[], poly: Footprint): SeedPlan[] {
  const openings = openingsForRoom(poly);
  /** How many walls of this bay are genuinely different choices for this group. */
  const ranks = (bay: Bay | null | undefined, viewing: boolean): number => {
    if (!bay) return 1;
    const frames = seedFrames(bay, poly);
    const n = viewing ? viewingWalls(frames, SOFA[1], openings).length : frames.length;
    return Math.max(1, Math.min(PLAN_RANKS, n));
  };

  let first = 1;
  let second = 1;
  let swaps = [false];
  // Only a preset that seeds a bedroom has a rung to choose.
  let rungs = 1;
  switch (layoutId) {
    case 'u':
      // The bed's wall is the whole room's axis, and the alcove is a plant: nothing
      // to swap and no second wall to choose.
      first = ranks(bays[0], false);
      rungs = BED_LADDER.length;
      break;
    case 't':
    case 'open': {
      const pair = halveBays(bays, 4.5);
      if (pair) {
        // Either half may end up holding the living group, so the index has to span
        // whichever offers more — a rank that no plan can use costs one build.
        first = Math.max(ranks(pair[0], true), ranks(pair[1], true));
        second = Math.max(ranks(pair[0], false), ranks(pair[1], false));
        swaps = [false, true];
      } else {
        first = ranks(bays[0], true);
      }
      break;
    }
    default: {
      // `l`, and any footprint the presets do not name. A wing is furnished if there
      // is one; if there is not, the second wall is not a choice.
      first = ranks(bays[0], true);
      second = ranks(secondBay(bays, 2.5), false);
    }
  }

  const plans: SeedPlan[] = [];
  for (const swap of swaps) {
    for (let livingWall = 0; livingWall < first; livingWall++) {
      for (let secondWall = 0; secondWall < second; secondWall++) {
        for (let bedRung = 0; bedRung < rungs; bedRung++) {
          plans.push({ swap, livingWall, secondWall, bedRung });
        }
      }
    }
  }
  return plans;
}

// ─── Dressing ───────────────────────────────────────────────────────────────
//
// What turns a plan into a room. Each rule is one sentence of ordinary domestic
// sense, applied to whatever the seeder actually managed to place:
//
//   · a picture goes over the sofa or the bed, centred on it, at gallery height;
//   · every window gets curtains;
//   · a ceiling light sits flush over the dining table;
//   · a lamp stands on each nightstand.
//
// Nothing here is placed unless the thing it belongs to exists, so a room with no bed
// gets no bedside lamp and a room with no window gets no curtains. And nothing here
// takes floor: `isObstacle` is false for every one of them.

/** Centre height of a picture hung over furniture. Museums hang to a 1.45 m centre
 *  and living rooms hang lower over a sofa; this is the compromise both look right
 *  at, and it is clamped to the room so a low ceiling does not put art in the coving. */
const ART_CENTRE = 1.45;

/** How far a curtain overhangs the window it dresses, each side. Curtains that stop
 *  at the reveal look like blinds. */
const CURTAIN_OVERHANG = 0.2;


/** Add the wall- and ceiling-mounted pieces that make a room look inhabited.
 *
 *  Mutates `parts`, which is what everything else in `defaultScene` does — it runs
 *  once, at the end, and `settleParts` leaves wall-mounted pieces alone. */
function dress(
  parts: ScenePart[],
  poly: Footprint,
  height: number,
  counters: Record<string, number>,
): void {
  const add = (
    category: Category,
    name: string,
    shape: Shape,
    dimMM: [number, number, number],
    pos: [number, number, number],
    rot: number,
    extra: Partial<ScenePart> = {},
  ) => {
    counters[category] = (counters[category] ?? 0) + 1;
    parts.push({
      id: `${category}-${counters[category]}`,
      category,
      name,
      shape,
      pos,
      rot,
      dimMM: clampDims(category, shape, dimMM),
      locked: false,
      // DERIVED, not `true` with exceptions. This read `wallMounted: true` because the
      // dressing pass is mostly curtains and pictures, and then two of its three
      // callers overrode it -- one of them WRONGLY. A pendant was added
      // `wallMounted: false` directly under a comment saying "Ceiling-anchored, so
      // `groundY` decides the height", so its `pos[1]` was a mesh CENTRE while its flag
      // said floor-standing: `findSupportDetailed` did not skip it and measured its top
      // as `pos[1] + h` = 3.05 m in a 2.8 m room, 250 mm through the slab, where a
      // lamp could come to rest.
      //
      // Measured by danmu-bc across `rect`/`l`/`t`/`u`/`open` at five sizes: 8 of 323
      // parts had a stored flag disagreeing with the derived one, and every one of
      // them was that pendant. `tests/scene-build.test.ts` sweeps the same ground as
      // an assertion now, so the ceiling light's `add` in `dress` below (the pendant's
      // successor) cannot grow a sibling.
      // (This named a line number, `:1429`, and this commit's own additions to `dress`
      // moved it to 1449 - where 1429 lands inside the painting block instead.)
      //
      // Two overrides, not three: the `wallMounted: true` that used to sit here was
      // this default itself, and the bedside lamp's `false` was correct.
      //
      // `isWallMountedPart(category, shape)` is `anchorFor(...) !== 'floor'`, which is
      // the whole of what this field means. Both hand-set answers are gone;
      // `extra` can still override for a piece that genuinely needs it, and nothing
      // does.
      wallMounted: isWallMountedPart(category, shape) || undefined,
      // Same rule, same reason, the other flag. See `place` above.
      circle: isRoundPart(shape) || undefined,
      ...extra,
    });
  };

  const roles = parts.map(roleOf);
  const at = (i: number) => parts[i];

  // ── Curtains, one pair per window ────────────────────────────────────────
  for (let i = 0; i < parts.length; i++) {
    if (roles[i] !== 'window') continue;
    const w = at(i);
    const width = w.dimMM[0] / 1000 + CURTAIN_OVERHANG * 2;
    // Hung from the ceiling, on the window's own wall and facing the way it does, so
    // a window on any wall of any footprint is dressed by the same two lines. The Y
    // comes from `groundY`, which is the one place that knows a curtain is ceiling-
    // anchored — writing 0 here left every pair of curtains lying on the floor.
    // Floor to just under the ceiling, and positioned at its MESH CENTRE — which is
    // what `placementForSlot` does for a curtain and what `groundY` does not: its
    // `ceiling` branch is for a ceiling light or a fan, and using it put a 2.6 m curtain's
    // centre at 2.65 m, i.e. most of it through the ceiling.
    //
    // **That number is history, and the reason is not.** § 35 replaced the flat drop
    // that produced it, so the ceiling branch would now centre the same curtain at
    // 1.48 and pass. The branch is still the wrong one to ask: a curtain is
    // `wall-high`, which hangs a rod BELOW the slab on purpose, and the two arms differ
    // by their pads rather than by accident. Written out because the old sentence
    // reads as a live justification and would fail the first reader who checked it.
    const drop = Math.max(1.2, height - 0.2);
    const dim: [number, number, number] = [width * 1000, 80, drop * 1000];
    // In FRONT of the glass, along the window's own facing direction — `w.rot` is
    // the wall's yaw and local +Z faces into the room, so `localToWorld` is the
    // one expression that gets this right on all four walls of any footprint.
    // Measured from the WALL, the way `snapToWall` hangs a curtain, so the first drag
    // does not jump it: the window's back and the curtain's back both sit on the
    // wall-gap line, and the curtain's is `curtainStandoff` further out — clear of the
    // window's sill, not merely of its frame.
    const [ox, oz] = localToWorld(w.rot, 0, dim[1] / 2000 + curtainStandoff(w.dimMM[1] / 1000) - w.dimMM[1] / 2000);
    add('curtain', 'Curtain', 'curtain', dim, [w.pos[0] + ox, height - drop / 2 - 0.05, w.pos[2] + oz], w.rot);
  }

  // ── A picture over the sofa, or over the bed ─────────────────────────────
  //
  // Only when the piece has a wall behind it to hang on. `nearestEdge` from the
  // piece's own BACK rather than its centre, because that is the wall it is against.
  for (const want of ['sofa', 'bed'] as const) {
    const i = parts.findIndex((_, k) => roles[k] === want);
    if (i < 0) continue;
    const p = at(i);
    const [bx, bz] = localToWorld(p.rot, 0, -(p.dimMM[1] / 2000));
    const back = nearestEdge(poly, p.pos[0] + bx, p.pos[2] + bz);
    if (!back || back.dist > 0.35) continue;
    // Facing the same way the piece does: the wall behind a sofa faces the room.
    if (Math.cos(back.yaw - p.rot) < 0.9) continue;
    const w = Math.min(1.2, (p.dimMM[0] / 1000) * 0.6);
    add(
      'painting',
      'Painting',
      'painting',
      [w * 1000, 30, w * 700],
      [back.px + back.nx * 0.03, Math.min(ART_CENTRE, height - 0.5), back.pz + back.nz * 0.03],
      back.yaw,
    );
  }

  // ── A ceiling light over the dining table ────────────────────────────────
  //
  // The flush-mount disc the Library sells as "Ceiling light" (it was a pendant): centred
  // on the table in plan, its top against the slab. Ceiling-anchored, so `groundY` decides
  // the height rather than a number here. Its size is the Library row's, read rather than
  // re-typed, so the seeded light and the one a person adds are the same fitting.
  const table = parts.findIndex((_, k) => roles[k] === 'dining-table');
  if (table >= 0) {
    const t = at(table);
    const light = ceilingLightRow();
    add('lamp', light.label, 'lamp-ceiling', [...light.dimMM], [t.pos[0], 0, t.pos[2]], t.rot);
    const last = parts[parts.length - 1];
    last.pos[1] = groundY('lamp', 'lamp-ceiling', last.dimMM, height);
  }

  // ── A lamp on each nightstand ────────────────────────────────────────────
  for (let i = 0; i < parts.length; i++) {
    if (roles[i] !== 'nightstand') continue;
    const s = at(i);
    // No override: `lamp-table` has no entry in `ANCHOR_BY_SHAPE` and `lamp` none in
    // `ANCHOR_BY_CATEGORY`, so it derives `floor` -- which is what the override said.
    // Correct, and now not said twice.
    // `verticalExtent`, even though `s` is a nightstand and `pos[1] + h` is genuinely its
    // top today. Converted anyway so the sweep in `tests/scene-build.test.ts` can assert
    // ZERO hand-written tops in `lib/` rather than "zero except this one" - an exception
    // list is how the eighth copy gets in. It also stops being correct the moment anyone
    // makes this rule fire for a centred support.
    const sTop = verticalExtent(s.category, s.shape, s.dimMM, s.pos[1])[1];
    add('lamp', 'Table lamp', 'lamp-table', [250, 250, 500], [s.pos[0], sTop, s.pos[2]], s.rot, {});
  }
}

/** Would this piece stand in a door's swing, or across the way in from it?
 *
 *  A rug may — it is what goes inside a doorway — and nothing wall-mounted or
 *  ankle-high is in anybody's way. Everything else is refused the spot and the caller
 *  tries the next one, which is the whole mechanism by which a seeded room now has a
 *  door you can open. */
function blocksOpening(part: ScenePart, zones: Foot[]): boolean {
  if (zones.length === 0 || part.wallMounted || !isObstacle(part)) return false;
  const foot = footFromPart(part.pos, part.rot, part.dimMM, part.circle, part.shape);
  const area = footArea(foot) || 1;
  for (const zn of zones) {
    if (footIntersectionArea(foot, zn) / area > SEED_TOUCH_SHARE) return true;
  }
  return false;
}

/** Would this piece leave a gap too narrow to walk down, against anything already
 *  placed?
 *
 *  The room report's own reading of a pinch, so a piece rejected here is exactly a
 *  piece that would have produced a "tight walkway" finding: flush is deliberate
 *  composition and fine, wide open is fine, and the band between is the problem.
 *  Pairs the relation table puts together are exempt — a lamp beside the sofa it
 *  lights is not a corridor. */
function pinches(part: ScenePart, placed: ScenePart[]): boolean {
  const foot = footFromPart(part.pos, part.rot, part.dimMM, part.circle, part.shape);
  // Only between pieces whose gap is a route someone walks down — `formsRoute`, the
  // same predicate the report and the solver read. Without it this refused to seed a
  // dining chair beside its neighbour, which is not a corridor and is how a table
  // ends up with three chairs.
  if (!formsRoute(roleOf(part))) return false;
  for (const o of placed) {
    if (o.wallMounted || o.category === 'rug' || !isObstacle(o)) continue;
    if (!formsRoute(roleOf(o))) continue;
    if (belongTogether(part, o)) continue;
    const gap = obbGap(foot, footFromPart(o.pos, o.rot, o.dimMM, o.circle, o.shape));
    if (gap > 0.12 && gap < WALK_MIN) return true;
  }
  return false;
}

/** Would this piece sit properly here — wholly inside the room, and clear of what
 *  is already placed?
 *
 *  The EXEMPTIONS are the room report's — rugs go under things, seating tucks under a
 *  table on purpose — but the share is a seeding epsilon, not the report's collision
 *  bar (`CLASH_SHARE = 0.5` there). Nothing being placed for the first time has any
 *  business overlapping anything, so this is as tight as floating point allows, and
 *  the same figure `lib/layout-settle.ts` names `TOUCH_SHARE`. */
function seats(part: ScenePart, placed: ScenePart[], poly: Footprint): boolean {
  if (part.wallMounted) return pointInFootprint(part.pos[0], part.pos[2], poly);
  const foot = footFromPart(part.pos, part.rot, part.dimMM, part.circle, part.shape);
  // Corner-exact, NOT the sampled share: `outsideShare`'s outermost samples sit 10%
  // in from the edges, so it forgave a coffee table 20 mm through the wall of the
  // T-shape's stem — and the test that was supposed to catch that asked the same
  // forgiving question.
  if (!footInsidePoly(foot, poly as Poly)) return false;
  if (part.category === 'rug') return true;
  const fit = tuckProfile(part);
  const area = footArea(foot);
  for (const o of placed) {
    if (o.wallMounted || o.category === 'rug') continue;
    const other = footFromPart(o.pos, o.rot, o.dimMM, o.circle, o.shape);
    if (tuckedAt(fit, foot, tuckProfile(o), other)) continue;
    if (!footOverlap(foot, other, -0.01)) continue;
    const smaller = Math.min(area, footArea(other));
    if (smaller > 0 && footIntersectionArea(foot, other) / smaller > SEED_TOUCH_SHARE) return false;
  }
  return true;
}

// ─── Local model library ──────────────────────────────────────────────────
// Curated list of common room items the user can drop in directly (no AI call).
// Each entry maps to a procedural primitive in components/three/DynamicPart.tsx.
// `group` only drives section headers in the Add-model picker.
export type LibraryItem = {
  label: string;
  group: 'Seating' | 'Tables' | 'Storage' | 'Bedroom' | 'Lighting' | 'Decor' | 'Tech' | 'Appliances' | 'Openings' | 'Blocks';
  category: Category;
  shape: Shape;
  dimMM: [number, number, number];
};

/** drag-and-drop MIME for dragging catalog items onto the 3D canvas. */
export const DND_MIME = 'application/x-danmu-item';

// Parametric shapes rebuild their geometry from the CURRENT dimensions rather than
// being stretched. For these, Draggable does NOT group-scale the mesh: the geometry
// owns its size, so resizing reads correct + never distorts. All other shapes still
// group-scale.
//
// **Two reasons to be in this set, and only the first one tiles.** The original six
// add MODULES as they grow — pleats, shelves, bays, seats — and each has a
// `MODULE_RANGE` row; `tests/module-tiling.test.ts` holds that direction.
//
// `fan` and `lamp-ceiling` are here for the second reason (§ 36): their geometry
// contains a CAP against an absolute, and a cap is not a proportion, so a group scale
// walks straight through it. `fanColumn`'s `min(FAN_HUB_H, h * 0.4)` is a motor
// housing, which is a real object with a real thickness. Both are chosen at the
// AUTHORED size and never see the scale, so the catalogue fan resized to 450 mm drew a
// 180 mm motor where its own helper says 80 — and the pendant this catalogue used to
// sell, resized to 150 x 900, drew a 360 mm shade where its cap asked for 90. The
// ceiling light that replaced it keeps the membership for the same reason:
// `ceilingLight`'s trim ring is `min(CEILING_RING_H, baseH * 0.3)`, a few millimetres of
// metal that a group scale would turn into a 25 mm band on a 200 mm-deep fitting.
//
// Neither tiles, so neither has a `MODULE_RANGE` row, and that is legal:
// `moduleRangeFor` returns `null` rather than `undefined` precisely so a member with
// no range is something a renderer must handle rather than spread into NaN.
// `tests/parametric-caps.test.ts` is the gate, and it is written about the CLASS
// rather than these two shapes — if drawing at the authored size and scaling
// disagrees with drawing at the stored size, the shape belongs here.
const PARAMETRIC_SHAPES = new Set<Shape>([
  'sofa', 'curtain', 'wardrobe', 'closet', 'bookshelf', 'shoe-rack',
  'fan', 'lamp-ceiling',
  // `railPipe`: a pipe is plumbing, and a wider rail is not thicker plumbing.
  'clothes-rack',
  // …and the rest of § 36's class: `consoleSlabs`, `stoolSeat`, `drawerSlide` and
  // `doorHandleY` are all `min(absolute, proportion)`, which is the shape a group
  // scale destroys. Smaller violations than the two above — 1.5x to 1.6x, and
  // cosmetic — but the same defect, and picking which to fix by how ugly they look is
  // how the next one gets missed.
  'tv-console', 'stool', 'nightstand', 'door',
  // …and two the first sweep missed, because they reach the class from the other
  // side: `window` and `radiator` divide their width into a MODULE COUNT off an
  // absolute pitch (`windowPanes`, `radiatorFins`). An integer chosen at one width and
  // then stretched is the same defect as a cap chosen at one height and then stretched
  // — 2.50x and 2.54x respectively, worse than four of the six above. Found by asking
  // what else has this SHAPE rather than by looking for things that looked wrong.
  'window', 'radiator',
  // …and `plant`: a 400 × 400 × 1600 plant drawn from a fixed 880 × 1940 one and scaled
  // per axis came out as squashed leaves in a tube of a pot. `plantForm` redraws it at
  // its size instead, choosing a fig or a bush from its proportions, and caps the pot.
  'plant',
  // …and three that are module counts again, all three from the one-Library-row
  // merge: a bed's pillows (`bedPillows`), a fridge's doors (`fridgeDoors`) and a
  // dining table's legs (`DINING_LEG`, a real 55 mm square that `surfacePostsLocal`
  // also hands the tuck rule). Drawn at the catalogue size and stretched, the Library
  // bed narrowed to a single kept two pillows, the fridge widened to French-door width
  // kept one door 900 mm wide, and a table resized drew legs the tuck rule disagreed
  // with. `bed-single` stays out: its band stops at 1200, below `SLEEPS_TWO_MM`, so its
  // pillow count cannot change and there is nothing for a scale to distort.
  'bed-double', 'fridge', 'desk-standard',
  // …and `desk-l`, for the dining table's reason one shape over: its side panel and two
  // legs are `surfacePostsLocal`'s real 18 mm and 50 mm, the rectangles the tuck rule
  // stops a chair at. Stretched from the Library's 1600, a 2600 mm L drew 81 mm legs
  // centred 65 mm in from the edge while the rule kept the chair out of 50 mm ones
  // centred 40 mm in.
  'desk-l',
  // …and the building blocks that are not photographable at all. Six of the seven: each
  // draws an absolute (a 25 mm slab, a 20 mm aluminium edge, a drawer front, a board, a
  // slat) or tiles a module count off one, so each owns its size. `seat-pad` is a pure
  // proportion of its box and is group-scaled like the ottoman it is filed with.
  // `lib/block-forms.ts` has the arithmetic and `tests/block-forms.test.ts` the sweep.
  'worktop', 'screen', 'drawer-unit', 'open-shelf', 'door-cabinet', 'slat-panel',
  // A made piece draws its blocks at the size asked (`layoutMade`): a group scale would
  // squash every handle, slat and plinth in it, which is the thing blocks exist to avoid.
  'made',
]);
export function isParametric(shape: Shape): boolean {
  return PARAMETRIC_SHAPES.has(shape);
}

/**
 * The three.js group scale that draws a piece authored at `base` at `dim`.
 *
 * The axis mapping is the whole content and it is not the identity: a `dimMM` is
 * `[width, DEPTH, HEIGHT]` while a three.js scale is `(x, y = up, z)`, so depth and
 * height cross over. Getting it backwards swaps a wardrobe's depth with its height
 * — invisible on anything square, gross on anything that is not.
 *
 * Here rather than in the component that uses it, because arithmetic that exists
 * only inside a TSX renderer is arithmetic no test can reach. That is the
 * `fanBlade` scar. `renderBaseDim` in lib/transforms.ts is what decides `base`.
 *
 * It had an inverse, `dimFromGroupScale`, while drei's scale gizmo wrote the scale
 * and `Draggable` had to read a size back off it. The stretch handles carry their
 * size as a number, so nothing reads a scale back any more and the inverse went.
 */
export function groupScaleForDim(
  base: [number, number, number],
  dim: [number, number, number],
): [number, number, number] {
  return [dim[0] / base[0], dim[2] / base[2], dim[1] / base[1]];
}

/** How wide (or tall) one module of a parametric shape wants to be, in METRES.
 *
 *  A parametric shape tiles: a wider wardrobe gains a bay, a longer sofa gains a
 *  cushion. Every one of them used to derive its count the same way, inline in its
 *  renderer — `Math.round(span / nominal)` — and that expression minimises the error
 *  in the COUNT while saying nothing about the module, which is the thing with a
 *  real-world size. The wardrobe showed it worst: at 890 mm, `round(0.89 / 0.6)` is
 *  1, so it drew a single 890 mm door; at 900 mm it drew two of 450. Dragging the
 *  width handle through that band made the doors grow to an impossible width and
 *  then snap to a different count, which is what "the models are not modular
 *  enough" describes.
 *
 *  So the count comes off the MODULE's range instead. Three numbers rather than
 *  one, and the pair of bounds is what does the work — the same argument
 *  `boundsToUnit` is built on in `lib/units.ts`: one end cannot tell you whether an
 *  interval survived.
 *
 *  `max >= 2 * min` for every row below, and that is a constraint rather than a
 *  coincidence. Where it fails there are spans no integer count can tile inside the
 *  range at all — with min 450 and max 750, an 890 mm wardrobe has no legal answer,
 *  since one bay is over the max and two are under the min. `moduleCount` still
 *  returns something there (see below), but the range would be quietly unsatisfiable
 *  in a band nobody had noticed, which is the shape of defect this replaces.
 *
 *  The nominals are chosen so that **every shipped catalog preset keeps the count it
 *  has today**. That is deliberate and it is not a "keep the look" dodge: the defect
 *  is in the bands between the presets, and a change that also redrew the four
 *  pieces the presets describe would make it impossible to tell a fix from a
 *  restyle. `tests/module-tiling.test.ts` pins both halves — the presets by name and
 *  the whole legal range by sweep. */
export type ModuleRange = { min: number; nominal: number; max: number };

export const MODULE_RANGE: Partial<Record<Shape, ModuleRange>> = {
  // A wardrobe bay is a door. 400–800 mm covers a narrow single through a wide
  // slider; 600 is the classic single-door width and keeps the 2400 mm preset at the
  // four bays it draws today.
  wardrobe: { min: 0.4, nominal: 0.6, max: 0.8 },
  closet: { min: 0.4, nominal: 0.6, max: 0.8 },
  // A seat cushion. The nominal is high in its own range on purpose: 900 mm is a
  // two-seater's cushion and it is what keeps the 2200 mm preset at two rather than
  // silently promoting it to a three-seater.
  sofa: { min: 0.47, nominal: 0.9, max: 0.95 },
  // A shelf gap.
  bookshelf: { min: 0.22, nominal: 0.35, max: 0.45 },
  // A shoe tier.
  'shoe-rack': { min: 0.13, nominal: 0.2, max: 0.26 },
  // A curtain pleat. The old floor of 8 pleats produced 50 mm pleats on a 400 mm
  // curtain — below any plausible minimum — so the floor goes and the range answers.
  curtain: { min: 0.07, nominal: 0.11, max: 0.14 },
  // The building blocks. Each satisfies `max >= 2 * min` and `nominal / min >= 4/3`
  // (`tests/module-tiling.test.ts` holds both), which is why none of them is the round
  // "0.15 to 0.25" the brief first wrote: a range narrower than a factor of two has spans
  // no integer count tiles, and 0.25 / 0.15 is 1.67.
  //
  // A drawer front: 130-270 mm, nominal 200, so the Library's 600 mm pedestal draws three.
  'drawer-unit': { min: 0.13, nominal: 0.2, max: 0.27 },
  // One cubby cell, in BOTH directions — rows up the height, columns across the width —
  // so the Library's 800 x 800 draws a two-by-two grid.
  'open-shelf': { min: 0.22, nominal: 0.38, max: 0.45 },
  // A cabinet door: 300-600 mm, nominal 420, so the 800 mm preset draws a pair.
  'door-cabinet': { min: 0.3, nominal: 0.42, max: 0.6 },
  // A slat's pitch (slat plus gap): 45-90 mm, nominal 65.
  'slat-panel': { min: 0.045, nominal: 0.065, max: 0.09 },
};

/** How many modules tile `span` metres, preferring a module near `nominal` and
 *  keeping it inside `[min, max]` whenever an integer count can.
 *
 *  Monotonic in `span` — a piece that gets wider never loses a module. `Math.round`
 *  on its own is not: it flips at each half-step, which is the jump the wardrobe
 *  showed. All three quantities here are non-decreasing in `span`, and
 *  `tests/module-tiling.test.ts` sweeps for it rather than trusting the argument.
 *
 *  When no count keeps the module in range — possible only if a row breaks the
 *  `max >= 2 * min` rule above — it falls back to the count nearest `nominal`, which
 *  is exactly the old behaviour. So a bad range degrades to what shipped rather than
 *  to nonsense, and the sweep is what says whether any row is in that state. */
export function moduleCount(span: number, r: ModuleRange): number {
  if (!Number.isFinite(span) || span <= 0) return 1;
  const target = Math.max(1, Math.round(span / r.nominal));
  const lo = Math.max(1, Math.ceil(span / r.max));
  const hi = Math.floor(span / r.min);
  // Not a two-sided clamp: `hi < lo` means the interval is empty, and clamping
  // through an inverted interval lands on whichever bound is applied second — the
  // `NumberField` scar in CLAUDE.md, where a door's inverted range made every press
  // land on `min` and DOWN raise its maximum.
  if (hi < lo) return target;
  return Math.min(hi, Math.max(lo, target));
}

/** The module range a parametric shape tiles by, or `null` for a shape that does not
 *  tile. Separate from `MODULE_RANGE` so a caller reads one shape rather than the
 *  table, and so a shape added to `PARAMETRIC_SHAPES` without a range is a `null`
 *  a renderer must handle rather than an `undefined` it will spread into NaN. */
export function moduleRangeFor(shape: Shape): ModuleRange | null {
  return MODULE_RANGE[shape] ?? null;
}

// Categories whose flat top surface can hold a decor collection (vase, books…).
const DECOR_CATEGORIES = new Set<Category>(['table', 'desk', 'nightstand', 'shelf', 'wardrobe', 'ottoman']);
export function supportsDecor(category: Category, shape: Shape): boolean {
  if (shape === 'shoe-rack') return false; // angled tiers, no flat top
  if (shape === 'clothes-rack') return false; // a pipe, no top at all
  if (shape === 'seat-pad') return false; // a cushion on a bench or a cabinet, not a shelf
  if (shape === 'made') return false; // its tops are its blocks', and the decor roll cannot see them
  return DECOR_CATEGORIES.has(category);
}

function seededRand(s: string): () => number {
  let h = 1779033703 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = (h ^= h >>> 16) >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** One box of a drawn prop, in the frame its renderer places it in, metres. `tone` is
 *  an index into the prop's own `DECOR` list, so the palette stays in
 *  `scene-palette.ts` and the arithmetic stays here, where a test can reach it. */
export type PropBox = { pos: [number, number, number]; size: [number, number, number]; tone: number };

/** One box of a shoe on a rack: its sole, or the upper standing on it, and which kind of
 *  shoe it is, in its tier's frame. `side` is which of the pair: -1 the left shoe (at -x),
 *  1 the right. */
export type ShoeBox = PropBox & { tier: number; sole: boolean; kind: ShoeKind; side: -1 | 1 };

/** How far a shoe rack's tiers lean back, radians. Shared with `ShoeRackGeo`, which
 *  tilts each tier group by it, so the shoes and the slats lean together. */
export const SHOE_TIER_TILT = 0.12;

/** The shoes standing on a shoe rack — which tiers, which slots, which shoes.
 *
 *  Seeded by the part's id, like the books and the decor, so a rack keeps its shoes
 *  across a reload and two racks do not carry the same pairs. Some slots are left
 *  empty on purpose: a rack filled shoe-to-shoe reads as a shop display.
 *
 *  Each box is in its TIER's frame — the tilted group `ShoeRackGeo` draws the slats
 *  in, origin at the slats' centre line — and `tier` says which. Everything is sized
 *  against the rack it stands on rather than at a fixed shoe size: a shoe is as long
 *  as the tier is deep (to 280 mm), as tall as the tier above leaves room for, and the
 *  top tier is bounded by the rack's own height, so a shoe never stands proud of the
 *  `dimMM` the plan draws. A boot's shaft is cut to the headroom its tier has. */
export function shoeRow(part: { id: string; dimMM: readonly number[] }): ShoeBox[] {
  const w = part.dimMM[0] / 1000;
  const d = part.dimMM[1] / 1000;
  const h = part.dimMM[2] / 1000;
  const range = MODULE_RANGE['shoe-rack'];
  if (!range) return [];
  const tiers = moduleCount(h, range);
  const gap = h / tiers;
  const rise = Math.sin(SHOE_TIER_TILT) * (d / 2);
  // Between the side rails (which stand 30 mm in, 20 mm thick) with a finger's clearance.
  const inner = w - 0.1;
  const len = Math.min(0.28, d - 0.04);
  if (len < 0.12 || inner < 0.2) return [];
  const shoeW = len * 0.34;
  const pairW = shoeW * 2 + 0.012;
  const pitch = pairW + 0.035;
  const slots = Math.max(1, Math.floor(inner / pitch));
  const used = slots * pitch - 0.035;
  const rand = seededRand(`${part.id}:shoes`);
  const slatTop = 0.006;
  const out: ShoeBox[] = [];
  for (let t = 0; t < tiers; t++) {
    // Room above this tier's slats: to the underside of the next tier's, or to the
    // top of the posts for the last one — measured where it is tightest, at the front.
    const room = t < tiers - 1 ? gap * Math.cos(SHOE_TIER_TILT) - 0.03 : gap / 2 - rise - slatTop - 0.005;
    if (room < 0.04) continue;
    for (let i = 0; i < slots; i++) {
      if (rand() < 0.22) continue;
      const kind = rand();
      const tone = Math.floor(rand() * 64);
      // boot ≥ 0.82, trainer ≥ 0.4, loafer otherwise
      const shoe: ShoeKind = kind >= 0.82 ? 'boot' : kind >= 0.4 ? 'trainer' : 'loafer';
      const want = shoe === 'boot' ? 0.24 : shoe === 'trainer' ? 0.1 : 0.06;
      const sh = Math.min(want, room);
      const cx = -used / 2 + i * pitch + pairW / 2;
      for (const side of [-1, 1] as const) {
        const x = cx + side * (shoeW / 2 + 0.006);
        const soleH = Math.min(0.018, sh * 0.3);
        out.push({ tier: t, sole: true, kind: shoe, tone, side, pos: [x, slatTop + soleH / 2, 0], size: [shoeW, soleH, len] });
        // The upper stands on the sole and a hair inside its edge all round, so the sole
        // shows as a welt; its shape — a boot's shaft, a trainer's collar, a loafer's low
        // vamp — is `lib/soft-goods.ts`'s, drawn inside this box.
        const upH = sh - soleH;
        out.push({ tier: t, sole: false, kind: shoe, tone, side, pos: [x, slatTop + soleH + upH / 2, 0], size: [shoeW * 0.94, upH, len * 0.97] });
      }
    }
  }
  return out;
}

/** How many doors a fridge's upper compartment has. One Library fridge is resized from
 *  a 600 mm under-counter to a 910 mm French door, so the doors follow the width rather
 *  than the shape: from 800 mm a single door would swing most of a metre into the
 *  kitchen, which is why nobody builds one. */
export const FRENCH_DOOR_MM = 800;
export function fridgeDoors(widthMM: number): 1 | 2 {
  return widthMM >= FRENCH_DOOR_MM ? 2 : 1;
}

/** A clothes rail's pipe radius, metres. 13.5 mm is a 27 mm black-iron pipe — the
 *  rail is plumbing, and plumbing does not get thicker because the rail got wider —
 *  and the proportion catches a narrow rail, which would otherwise be all pipe. */
export function railPipe(widthMM: number): number {
  return Math.min(0.0135, (widthMM / 1000) * 0.018);
}

/** One garment on a rail: where it hangs, the `[thick, length, width]` box it fills below
 *  `top`, its tone, and what it is. */
export type Garment = { x: number; thick: number; width: number; top: number; length: number; tone: number; kind: GarmentKind };

/** What a clothes rail is built from — pipe frame, flanged feet, and the clothes on it.
 *
 *  Pure, like `fanBlade`, so the geometry that decides whether anything hangs past the
 *  rail's own `dimMM` lives where a test can reach it. Every number is measured from
 *  the rail: the feet run the full depth and their flanges finish at its faces, the
 *  uprights stand a flange in from the ends so the flange finishes at the width, and
 *  the top bar's crown is the height. Garments are seeded per part id (as the shoes
 *  are) and hang from the top bar to above the lower bar, never into it; a rail
 *  widened gains garments rather than wider ones. */
export function clothesRail(part: { id: string; dimMM: readonly number[] }): {
  pipe: number;
  flange: number;
  postX: number;
  footY: number;
  topY: number;
  lowY: number;
  garments: Garment[];
} {
  const w = part.dimMM[0] / 1000;
  const d = part.dimMM[1] / 1000;
  const h = part.dimMM[2] / 1000;
  const pipe = railPipe(part.dimMM[0]);
  const flange = Math.min(0.045, d * 0.12, w * 0.06);
  const postX = w / 2 - flange;
  const footY = flange + pipe;
  const topY = h - pipe;
  const lowY = Math.min(0.28, h * 0.16);
  const rand = seededRand(`${part.id}:rail`);
  const width = Math.min(0.44, d - 0.04);
  // A hanger's hook drops 60 mm below the bar; the garment hangs from its shoulders.
  const top = topY - pipe - 0.06;
  const floor = lowY + pipe + 0.04;
  const garments: Garment[] = [];
  const lo = -postX + pipe + 0.06;
  const hi = postX - pipe - 0.06;
  let x = lo;
  while (true) {
    // 40–95 mm front to back: a shirt on a hanger holds the hanger's shoulders open and a
    // coat more, and the folds need depth to fold into. The first rails hung 25–60 mm
    // panels, so every garment read as a flat card seen edge-on.
    const thick = 0.04 + rand() * 0.055;
    if (x + thick > hi) break;
    const long = rand() < 0.3;
    const length = Math.min(long ? 1.0 + rand() * 0.15 : 0.62 + rand() * 0.16, top - floor);
    const tone = Math.floor(rand() * 64);
    if (length > 0.15 && width > 0.1) garments.push({ x: x + thick / 2, thick, width, top, length, tone, kind: garmentKind(long, tone) });
    // Mostly hung close, now and then a gap where something was taken off the rail.
    x += thick + (rand() < 0.15 ? 0.09 : 0.012 + rand() * 0.02);
  }
  return { pipe, flange, postX, footY, topY, lowY, garments };
}

/** Seeded suggested decor arrangement for a decor-capable part. */
export function autoSurfaceDecor(category: Category, shape: Shape, dim: [number, number, number], id: string): DecorItem[] {
  if (!supportsDecor(category, shape)) return [];
  const w = dim[0] / 1000;
  const d = dim[1] / 1000;
  const rand = seededRand(id);
  const n = shape === 'nightstand' || category === 'ottoman' ? 1 : 2 + Math.floor(rand() * 2);
  const out: DecorItem[] = [];
  for (let i = 0; i < n; i++) {
    out.push({
      id: `${id}-d${i}`,
      kind: DECOR_KINDS[Math.floor(rand() * DECOR_KINDS.length)],
      x: (rand() - 0.5) * w * 0.66,
      z: (rand() - 0.5) * d * 0.55,
    });
  }
  return out;
}

export const PART_LIBRARY: LibraryItem[] = [
  // Seating
  { label: 'Sofa', group: 'Seating', category: 'sofa', shape: 'sofa', dimMM: [2200, 950, 880] },
  { label: 'Armchair', group: 'Seating', category: 'chair', shape: 'chair-armchair', dimMM: [700, 700, 900] },
  { label: 'Dining chair', group: 'Seating', category: 'chair', shape: 'chair-dining', dimMM: [500, 500, 850] },
  { label: 'Office chair', group: 'Seating', category: 'chair', shape: 'chair-office', dimMM: [600, 600, 1100] },
  { label: 'Ottoman', group: 'Seating', category: 'ottoman', shape: 'ottoman', dimMM: [550, 400, 420] },
  { label: 'Stool', group: 'Seating', category: 'chair', shape: 'stool', dimMM: [350, 350, 450] },
  // Tables
  { label: 'Coffee table', group: 'Tables', category: 'table', shape: 'coffee-table', dimMM: [1100, 600, 420] },
  { label: 'Side table', group: 'Tables', category: 'table', shape: 'side-table', dimMM: [450, 450, 550] },
  // Two rows for one shape, and that is the point of the split. `desk-standard` draws
  // as a dining table or as a desk by `roleOf`, which reads the CATEGORY, so the one
  // row this used to be ("Dining / desk table", category `desk`) could only ever be a
  // desk: a side panel down one end and a cable rail, wherever it was put. The
  // dining table arrives at the starter room's own size.
  { label: 'Dining table', group: 'Tables', category: 'table', shape: 'desk-standard', dimMM: [1500, 850, 750] },
  { label: 'Desk', group: 'Tables', category: 'desk', shape: 'desk-standard', dimMM: [1400, 700, 750] },
  { label: 'L-shaped desk', group: 'Tables', category: 'desk', shape: 'desk-l', dimMM: [1600, 1400, 750] },
  { label: 'Nightstand', group: 'Tables', category: 'nightstand', shape: 'nightstand', dimMM: [450, 400, 550] },
  // Storage
  { label: 'Wardrobe', group: 'Storage', category: 'wardrobe', shape: 'wardrobe', dimMM: [2400, 600, 2200] },
  { label: 'Bookshelf', group: 'Storage', category: 'shelf', shape: 'bookshelf', dimMM: [900, 350, 1800] },
  { label: 'Shoe rack', group: 'Storage', category: 'shelf', shape: 'shoe-rack', dimMM: [800, 300, 900] },
  { label: 'Clothes rail', group: 'Storage', category: 'wardrobe', shape: 'clothes-rack', dimMM: [1200, 450, 1600] },
  // Bedroom. ONE bed, resized from a single to a king, and it draws the size it is:
  // `sleepsTwo` puts a second pillow on it from 1.3 m wide, and every reader that asks
  // whether a bed is a double asks that rather than the shape. The four rows this used
  // to be (single, double, queen, king) differed only in width, which the Inspector
  // already sets, and looked alike in the list. The class words still work in the
  // search box — `king bed` arrives 1800 wide (`CLASS_SIZES` in `lib/shape-search.ts`).
  // dimMM is [W, L, H] here as everywhere: width is the axis a mattress size names.
  { label: 'Bed', group: 'Bedroom', category: 'bed', shape: 'bed-double', dimMM: [1400, 2000, 600] },
  // Lighting
  { label: 'Floor lamp', group: 'Lighting', category: 'lamp', shape: 'lamp-floor', dimMM: [300, 300, 1700] },
  { label: 'Table lamp', group: 'Lighting', category: 'lamp', shape: 'lamp-table', dimMM: [250, 250, 500] },
  // The flush-mount disc: 350 mm across and 80 deep is the common LED surface fitting.
  { label: 'Ceiling light', group: 'Lighting', category: 'lamp', shape: 'lamp-ceiling', dimMM: [350, 350, 80] },
  // Decor
  { label: 'Rug', group: 'Decor', category: 'rug', shape: 'rug', dimMM: [2400, 1600, 5] },
  { label: 'Plant', group: 'Decor', category: 'plant', shape: 'plant', dimMM: [400, 400, 1600] },
  { label: 'Mirror', group: 'Decor', category: 'mirror', shape: 'mirror', dimMM: [600, 30, 1400] },
  { label: 'Oval mirror', group: 'Decor', category: 'mirror', shape: 'mirror-oval', dimMM: [600, 30, 1100] },
  { label: 'Painting', group: 'Decor', category: 'painting', shape: 'painting', dimMM: [800, 30, 600] },
  { label: 'Curtain', group: 'Decor', category: 'curtain', shape: 'curtain', dimMM: [1600, 80, 2200] },
  // Tech — one TV, at the middle of `SCREENS`' real sizes; the starter scene still
  // picks a smaller SET for a small room rather than a scaled one.
  { label: SCREENS[1].name, group: 'Tech', category: 'tv', shape: 'tv', dimMM: SCREENS[1].dimMM },
  { label: 'Monitor', group: 'Tech', category: 'monitor', shape: 'monitor', dimMM: [600, 200, 400] },
  { label: 'Laptop', group: 'Tech', category: 'monitor', shape: 'laptop', dimMM: [340, 240, 220] },
  // Appliances
  // One fridge, for the same reason as the bed: the French-door model was this row
  // 310 mm wider, and `FridgeGeo` draws a fridge that wide with two doors. `french
  // door fridge` in the search box still arrives at that size.
  { label: 'Fridge', group: 'Appliances', category: 'fridge', shape: 'fridge', dimMM: [600, 650, 1700] },
  { label: 'Washing machine', group: 'Appliances', category: 'fridge', shape: 'washing-machine', dimMM: [600, 600, 850] },
  { label: 'Microwave', group: 'Appliances', category: 'fridge', shape: 'microwave', dimMM: [500, 380, 300] },
  { label: 'Water dispenser', group: 'Appliances', category: 'fridge', shape: 'water-dispenser', dimMM: [330, 330, 1000] },
  { label: 'Air purifier', group: 'Appliances', category: 'fridge', shape: 'air-purifier', dimMM: [300, 300, 620] },
  { label: 'Radiator', group: 'Appliances', category: 'fridge', shape: 'radiator', dimMM: [800, 120, 580] },
  { label: 'TV console', group: 'Storage', category: 'shelf', shape: 'tv-console', dimMM: [1600, 400, 500] },
  { label: 'Soundbar', group: 'Tech', category: 'tv', shape: 'soundbar', dimMM: [1000, 110, 90] },
  { label: 'Ceiling fan', group: 'Appliances', category: 'fan', shape: 'fan', dimMM: [1000, 1000, 200] },
  // A pedestal fan is the fan most rooms actually have, and `fan` is the ceiling one.
  // `dimMM[0]` is the HEAD's swept diameter rather than the base's, because that is the
  // widest thing about it — authoring the base there would let the head reach outside
  // the footprint every other module measures, which is the `fanBlade` scar in a new
  // shape.
  //
  // Roundness is NOT stated on this row, and that is the fix rather than the omission
  // it used to be. It is a property of the SHAPE (`isRoundPart`), so the fan and the
  // stool are round wherever they come from. When this row was written `LibraryItem`
  // had no `circle` field and `spawn` set none, so a piece added from the picker was
  // square-footed whatever its shape — the CEILING FAN included — while the same shape
  // found in a photograph was round. That was § 32 and it is closed.
  // Depth is the BASE, not the cage. § 39: the guard disc is 450 across and 50 thick,
  // so the deepest thing this piece stands on is the base cylinder at 306 mm. Declaring
  // 450 deep made `footFromPart` reserve a 450 circle over a piece 144 mm shallower than
  // it in one axis, and the solver kept that floor clear. Nothing here oscillates, so the
  // swept-circle reading the old number implied was describing a motion the app does not
  // model. 310 rather than 306 leaves the drawn geometry a little room inside its own
  // declaration rather than exactly on it.
  { label: 'Standing fan', group: 'Appliances', category: 'fan', shape: 'fan-standing', dimMM: [450, 310, 1300] },
  { label: 'Chest freezer', group: 'Appliances', category: 'fridge', shape: 'chest-freezer', dimMM: [1250, 650, 850] },
  { label: 'AC unit', group: 'Appliances', category: 'ac', shape: 'ac-unit', dimMM: [800, 220, 280] },
  // Openings — their own shelf, because the shelf is also what the Inspector shows
  // beside a piece's name, and a door is not an appliance nor a window decor. Not
  // "Doors & windows": the shelf is searched as well as shown, so that name made
  // renaming a piece "window" offer the Door model (`tests/label-suggest.test.ts`),
  // and it would have read "Door · Doors & windows" — the echo the header lost.
  { label: 'Door', group: 'Openings', category: 'door', shape: 'door', dimMM: [900, 50, 2100] },
  { label: 'Window', group: 'Openings', category: 'other', shape: 'window', dimMM: [1200, 60, 1200] },
  // Blocks — pieces a person builds a workspace or a run of storage from, each with its own
  // option or two (`blockStyle`). None of them is something a photograph can name: they are
  // in `BLOCK_SHAPES`, not `CATALOG_SHAPES_ORDERED`, so the detector's vocabulary is untouched.
  { label: 'Worktop', group: 'Blocks', category: 'desk', shape: 'worktop', dimMM: [1200, 600, 750] },
  { label: 'Screen', group: 'Blocks', category: 'other', shape: 'screen', dimMM: [1200, 30, 1100] },
  { label: 'Drawer unit', group: 'Blocks', category: 'shelf', shape: 'drawer-unit', dimMM: [400, 500, 600] },
  { label: 'Open shelf', group: 'Blocks', category: 'shelf', shape: 'open-shelf', dimMM: [800, 350, 800] },
  { label: 'Door cabinet', group: 'Blocks', category: 'shelf', shape: 'door-cabinet', dimMM: [800, 450, 850] },
  { label: 'Slat panel', group: 'Blocks', category: 'other', shape: 'slat-panel', dimMM: [1200, 40, 2000] },
  { label: 'Seat pad', group: 'Blocks', category: 'ottoman', shape: 'seat-pad', dimMM: [1200, 450, 60] },
];

/** The Library's ceiling light, which the starter dressing seeds and `migrateRetiredPart`
 *  sizes an old pendant from — one row, so the three never disagree about the fitting.
 *  A function because `dress` is declared above the table it reads. */
function ceilingLightRow(): LibraryItem {
  const row = PART_LIBRARY.find((r) => r.shape === 'lamp-ceiling');
  if (!row) throw new Error('PART_LIBRARY sells no ceiling light');
  return row;
}

/** The Library shelf a shape sits on — "Appliances" for a radiator — shown beside a
 *  piece's name in the Inspector and the hover card. Never `category`, which is an
 *  internal key and calls six appliances "Fridge" (§ 41).
 *
 *  A shape the Library does not sell (a scanned single bed, an old room's closet) takes
 *  its CATEGORY's shelf, so a scanned bed reads "Bedroom" like the starter room's —
 *  which is only an answer while every category sits on one shelf, and
 *  `tests/library-shelf.test.ts` fails the catalogue row that breaks that. Otherwise
 *  null, and nothing is shown. Read off `PART_LIBRARY` once rather than kept beside it. */
const SHELF_BY_SHAPE = new Map<Shape, string>(PART_LIBRARY.map((r) => [r.shape, r.group]));
const SHELF_BY_CATEGORY = new Map<Category, string>(
  // `other` is the catch-all, not a kind: the Library's one `other` is the window, and
  // a scanned box of unknown kind is not a window.
  // …and `Blocks` is not a category's shelf either: a scanned shelf or desk is not a
  // building block, and a block shares its category with the piece a scan WOULD make.
  PART_LIBRARY.filter((r) => r.category !== 'other' && r.group !== 'Blocks').map((r) => [r.category, r.group]),
);
export function libraryShelf(shape: Shape, category: Category): string | null {
  return SHELF_BY_SHAPE.get(shape) ?? SHELF_BY_CATEGORY.get(category) ?? null;
}

// ─── Detection → scene builder ────────────────────────────────────────────
// Map detected category to a sensible primitive + default mm dimensions.
// No `circle` here any more: roundness is a property of the SHAPE (`isRoundPart`), and
// a copy on the category was the reason the detection path and the add path disagreed
// about the same fan.
const CATEGORY_DEFAULTS: Record<Category, { shape: Shape; dim: [number, number, number] }> = {
  sofa: { shape: 'sofa', dim: [2200, 950, 880] },
  tv: { shape: 'tv', dim: [1450, 60, 820] },
  chair: { shape: 'chair-dining', dim: [500, 500, 850] },
  table: { shape: 'desk-standard', dim: [1200, 600, 750] },
  desk: { shape: 'desk-standard', dim: [1400, 700, 750] },
  lamp: { shape: 'lamp-floor', dim: [300, 300, 1700] },
  plant: { shape: 'plant', dim: [400, 400, 1600] },
  shelf: { shape: 'bookshelf', dim: [900, 350, 1800] },
  wardrobe: { shape: 'wardrobe', dim: [2000, 600, 2100] },
  rug: { shape: 'rug', dim: [2400, 1600, 5] },
  bed: { shape: 'bed-single', dim: [900, 2000, 600] },
  monitor: { shape: 'monitor', dim: [600, 200, 400] },
  fan: { shape: 'fan', dim: [1000, 1000, 200] },
  fridge: { shape: 'fridge', dim: [550, 550, 850] },
  curtain: { shape: 'curtain', dim: [1600, 80, 2200] },
  mirror: { shape: 'mirror', dim: [600, 30, 1400] },
  painting: { shape: 'painting', dim: [800, 30, 600] },
  nightstand: { shape: 'nightstand', dim: [450, 400, 550] },
  ottoman: { shape: 'ottoman', dim: [550, 400, 420] },
  ac: { shape: 'ac-unit', dim: [800, 220, 280] },
  door: { shape: 'door', dim: [900, 50, 2100] },
  other: { shape: 'box', dim: [600, 600, 800] },
};

/** The catalogue's typical size on ONE axis for a category, narrowed to the
 *  shape's own legal range. Axis 0 = W, 1 = D, 2 = H.
 *
 *  For the axes a photo cannot see. Every caller is a measurement that came back
 *  short, so this is the number that fills the gap — derived from the same two
 *  tables the scene builder uses, never a literal at the call site.
 *
 *  Clamping an INVENTED number is not the "silently resize it to fit" that rule 2
 *  forbids. That rule protects measurements; these axes have none to protect.
 *
 *  `CATEGORY_DEFAULTS` stays unexported on purpose — handing out the whole table
 *  invites a caller to read `.dim` and skip `clampDims` altogether. */
export function defaultAxisFor(category: Category, shape: Shape, axis: 0 | 1 | 2): number {
  const r = dimRangeFor(category, shape);
  // A band's own typical before the category's: a double bed's is not a single's.
  const typical = r.typical?.[axis] ?? (CATEGORY_DEFAULTS[category] ?? CATEGORY_DEFAULTS.other).dim[axis];
  return Math.min(Math.max(typical, r.min[axis]), r.max[axis]);
}

/** Depth — the axis NO single photo can observe. Kept as its own name because
 *  that fact is a property of photography, not of a particular anchor.
 *
 *  `GeoPlacement` in lib/photo-geometry.ts returns W and H and says so in the type,
 *  so the detection path has to supply the third number from somewhere, and the
 *  honest somewhere is the two tables that already hold typical sizes and legal
 *  bounds. It used to be a bare `?? 500` on the detect screen, which sits outside
 *  the allowed depth of a TV (40–120), a mirror or a painting (15–60) and a curtain
 *  (40–200): every thin wall-mounted piece the on-device detector found arrived half
 *  a metre deep, because that path sends no dimension hint at all. */
export function defaultDepthFor(category: Category, shape: Shape): number {
  return defaultAxisFor(category, shape, 1);
}

/** How far a photo's width estimate may move a scanned piece off its catalogue width. */
export const APPROX_WIDTH_BAND = 0.25;

/** The shapes whose width a photo may only ever WIDEN: an opening or a hanging that
 *  reads small is a framing artefact (a window cut by the frame, a curtain pulled to
 *  its rail), never a reason to draw a 400 mm window or a hand's-width curtain. */
const WIDEN_ONLY: ReadonlySet<Shape> = new Set<Shape>(['window', 'door', 'curtain']);

/** The size a scanned piece is BUILT at: an approximate, catalogue-standard one.
 *
 *  Photo-derived sizes were wrong often enough (a window with a protruding depth, a
 *  curtain a hand wide) that the scan no longer measures anything. The piece starts at
 *  the Library's own size for its shape (`PART_LIBRARY`, else the category's
 *  `CATEGORY_DEFAULTS`), and the hint may nudge the WIDTH only, within +-25% of that or
 *  the shape's legal range, whichever is tighter. Depth and height are always the
 *  catalogue's, so a wall opening is as thin as one added from the Library and a
 *  curtain keeps its drop. A window, door or curtain is never narrower than its default.
 *  A round piece whose default is as deep as it is wide stays round when nudged.
 *
 *  A generic primitive (`box` and friends, what an unrecognised object becomes) has no
 *  catalogue size to approximate, so it keeps its hint clamped into the category's
 *  range - the one place a photo estimate still sizes a piece. No hint, or one with an
 *  unusable width, gives the default. */
export function approximateDims(category: Category, shape: Shape, hint?: readonly number[]): [number, number, number] {
  const row =
    PART_LIBRARY.find((r) => r.shape === shape && r.category === category) ?? PART_LIBRARY.find((r) => r.shape === shape);
  const cfg = CATEGORY_DEFAULTS[category] ?? CATEGORY_DEFAULTS.other;
  const base = row ? row.dimMM : cfg.dim;
  const def = clampDims(category, shape, [base[0], base[1], base[2]]);
  const usable = !!hint && hint.length >= 3 && hint.every((n) => Number.isFinite(n) && n > 0);
  if (shape === 'box' || shape === 'cylinder' || shape === 'plane') {
    return usable ? clampDims(category, shape, [hint![0], hint![1], hint![2]]) : def;
  }
  if (!usable) return def;
  const range = dimRangeFor(category, shape);
  const lo = Math.max(range.min[0], WIDEN_ONLY.has(shape) ? def[0] : def[0] * (1 - APPROX_WIDTH_BAND));
  const hi = Math.min(range.max[0], def[0] * (1 + APPROX_WIDTH_BAND));
  const w = Math.round(Math.min(hi, Math.max(lo, hint![0])));
  return [w, def[0] === def[1] ? w : def[1], def[2]];
}

/** The shapes a detector — cloud or on-device — is allowed to name, in the order
 *  the detection prompt lists them.
 *
 *  ONE list, exported, because there were three that had drifted apart:
 *    · `'window'` was missing here while lib/local-detect.ts maps a detected
 *      window onto it, so the gate in buildSceneFromRoom rejected the hint and a
 *      window rendered as a plain box — even though WindowGeo exists.
 *    · `'shoe-rack'` was here but absent from the prompt's catalog, so the cloud
 *      path could never produce a shape this gate would accept.
 *  lib/detection.ts now interpolates this array into the prompt instead of
 *  restating it.
 *
 *  `'closet'` is deliberately NOT here: it is a legacy alias for `'wardrobe'`
 *  that persisted rooms may still hold (ShapeDispatch and the dimension ranges
 *  keep handling it), but nothing should mint a new one. */
export const CATALOG_SHAPES_ORDERED: readonly Shape[] = [
  'sofa', 'tv', 'wardrobe', 'rug', 'plant',
  'chair-dining', 'chair-office', 'chair-armchair', 'ottoman',
  'bed-single', 'bed-double',
  'desk-standard', 'desk-l', 'coffee-table', 'side-table', 'nightstand',
  'lamp-floor', 'lamp-table', 'lamp-ceiling',
  'mirror', 'mirror-oval', 'painting', 'ac-unit', 'window',
  'monitor', 'laptop', 'fan', 'fridge', 'curtain',
  'bookshelf', 'shoe-rack', 'clothes-rack', 'door',
  'soundbar', 'radiator', 'air-purifier', 'washing-machine', 'microwave', 'water-dispenser',
  'fan-standing', 'chest-freezer', 'tv-console', 'stool',
] as const;

const CATALOG_SHAPES = new Set<Shape>(CATALOG_SHAPES_ORDERED);

/** Every shape a person can ADD from the Library: the detector's vocabulary plus the
 *  building blocks.
 *
 *  `CATALOG_SHAPES_ORDERED` is what a photograph may be called — the cloud prompt
 *  interpolates it and `refineShape` must land inside it — so the seven blocks are
 *  deliberately NOT in it: nothing a camera sees is a "worktop" or a "slat panel", and
 *  offering them to a detector would invite one to name a bookshelf a door cabinet. The
 *  contract's add-path clauses (`tests/shape-contract.test.ts`) sweep THIS list, so a block
 *  is held to every rule a catalogue shape is; only the detection clauses read the other. */
export const ADD_PATH_SHAPES: readonly Shape[] = [...CATALOG_SHAPES_ORDERED, ...BLOCK_SHAPES];

/** The words for an open clothes rail, read under both categories a detector might file
 *  one under. `rack` and `rail` only with a clothes word in front, because a bare "rack"
 *  is as likely to be the shoe rack or a towel rail. */
// A word boundary in FRONT, none behind: "coat stands" is still a rack, while
// "undress rail" or a "wainscoat rail" label off a detector is not a clothes rail.
const CLOTHES_RAIL = /\b(cloth(es|ing)?|garment|coat|closet|hanging|dress) ?(rack|rail|stand)|\bclothes ?horse/;

/** Refine the default shape based on label keywords — turns a generic chair into
 *  an office chair if the AI detected it as such.
 *
 *  Exported for `tests/shape-contract.test.ts` and for no other caller. This is the
 *  function that decides WHICH MODEL a photograph produces, and it was unreachable
 *  from a test while every label table feeding it was unguarded too — which is how a
 *  detected pedestal fan came out as a ceiling fan. A shape nothing here can name is
 *  a shape the detector can never produce, however good its geometry. */
export function refineShape(category: Category, label: string): Shape {
  const l = label.toLowerCase();
  switch (category) {
    case 'chair':
      if (/ottoman|footstool|pouf/.test(l)) return 'ottoman';
      if (/office|swivel|desk chair|computer chair|gaming/.test(l)) return 'chair-office';
      // `sofa|couch|loveseat` too: a chair still carrying a sofa word is a "sofa" that
      // was too narrow to be one — what Room check's label repair offers as "Chair?"
      // for a 0.8 m couch — and the seat it is, is an armchair, not a dining chair.
      if (/arm|lounge|accent|recliner|wingback|easy|sofa|couch|loveseat/.test(l)) return 'chair-armchair';
      if (/stool/.test(l)) return 'stool';
      return 'chair-dining';
    case 'bed':
      if (/double|queen|king|matrimonial/.test(l)) return 'bed-double';
      return 'bed-single';
    case 'desk':
      if (/l-shape|l shape|corner/.test(l)) return 'desk-l';
      return 'desk-standard';
    case 'table':
      if (/coffee|center/.test(l)) return 'coffee-table';
      if (/side|end|accent|console/.test(l)) return 'side-table';
      if (/night|bedside/.test(l)) return 'nightstand';
      if (/l-shape|corner/.test(l)) return 'desk-l';
      return 'desk-standard';
    case 'lamp':
      // Every overhead light is the flush-mount ceiling light — the Library sells no other
      // (the pendant was retired into it), so "pendant" and "chandelier" still land here.
      if (/pendant|ceiling|chandelier|bulb|hanging|flush|downlight|light panel|panel light/.test(l)) return 'lamp-ceiling';
      if (/table|desk|bedside|nightstand/.test(l)) return 'lamp-table';
      return 'lamp-floor';
    case 'shelf':
      // Before the wardrobe test: a "closet rack" is a rail, and a shelf a detector
      // calls a clothes rack is the open rail, not a cabinet.
      if (CLOTHES_RAIL.test(l)) return 'clothes-rack';
      if (/wardrobe|closet|cupboard/.test(l)) return 'wardrobe';
      if (/shoe|footwear/.test(l)) return 'shoe-rack';
      if (/tv (console|stand|unit|bench|cabinet)|media (console|unit)|entertainment/.test(l)) return 'tv-console';
      // After the tv-console test: "TV cabinet" is a TV console, not a wardrobe.
      if (/cabinet/.test(l)) return 'wardrobe';
      return 'bookshelf';
    // A fan's category means the CEILING one, so without this case every fan a photo
    // finds arrived on the ceiling — including `electric fan`, which is what OIV7 and
    // the YOLO-World prompts call a pedestal fan.
    //
    // BOTH directions are spelled out and the bare label keeps the old default. The
    // tempting version — "ceiling if it says ceiling, else standing" — reads better and
    // silently re-answers every unlabelled fan, which is a behaviour change no
    // measurement here supports.
    case 'fan':
      if (/ceiling|hanging|hugger|paddle/.test(l)) return 'fan';
      if (/stand|pedestal|tower|electric|floor|desk|table|box fan/.test(l)) return 'fan-standing';
      return 'fan';
    case 'fridge':
      // "chest freezer", not bare "chest": a chest of drawers is a wardrobe, and it
      // only avoids this branch because its category is `wardrobe`. Relying on that
      // is one re-categorisation away from turning a dresser into a freezer.
      if (/chest freez|deep freez|freezer box/.test(l)) return 'chest-freezer';
      if (/washing|washer|laundry/.test(l)) return 'washing-machine';
      if (/microwave/.test(l)) return 'microwave';
      if (/dispenser|water cooler/.test(l)) return 'water-dispenser';
      if (/purifier|air cleaner/.test(l)) return 'air-purifier';
      if (/radiator|heater/.test(l)) return 'radiator';
      return 'fridge';
    // A wardrobe category's bare label keeps its default; only a rail word makes it open.
    case 'wardrobe':
      if (CLOTHES_RAIL.test(l)) return 'clothes-rack';
      return CATEGORY_DEFAULTS.wardrobe.shape;
    case 'monitor':
      if (/laptop|notebook|macbook|ultrabook|chromebook/.test(l)) return 'laptop';
      return 'monitor';
    case 'mirror':
      if (/oval|round|circular|arch|ellipse/.test(l)) return 'mirror-oval';
      return 'mirror';
    default:
      return CATEGORY_DEFAULTS[category]?.shape ?? 'box';
  }
}

/** Place a detection from a given slot into world space.
 *  Cameras stand at room center facing each wall. bbox.x along wall, no depth → snap to wall.
 *  Returns { pos, rot } in scene coords. */
function placementForSlot(
  slot: CaptureSlot,
  bbox: [number, number, number, number],
  dimMM: [number, number, number],
  wallMounted: boolean,
  shape: Shape,
  room: { width: number; depth: number; height: number } = ROOM,
): { pos: [number, number, number]; rot: number } {
  const cx = bbox[0] + bbox[2] / 2;
  const w = room.width;
  const d = room.depth;
  const dM = dimMM[1] / 1000;
  const hM = dimMM[2] / 1000;

  // Ceiling-mounted (fan) → at ceiling, snap to room center area
  if (shape === 'fan') {
    return { pos: [(cx - 0.5) * (w * 0.5), room.height - 0.15, 0], rot: 0 };
  }

  // Curtain hangs from above window height → top edge at ceiling, anchored to wall
  const yPos = wallMounted
    ? shape === 'curtain'
      ? room.height - hM / 2 - 0.05
      : Math.max(1.2, room.height - hM / 2 - 0.2)
    : 0;

  // How far the part's centre stands off the wall. A curtain takes the extra
  // standoff for the same reason the seeded pair does: hung flush it is coplanar
  // with the window it dresses, and the two z-fight.
  const inset = dM / 2 + 0.05 + (shape === 'curtain' ? CURTAIN_STANDOFF : 0);

  switch (slot) {
    case 'n':
      return { pos: [(cx - 0.5) * (w * 0.85), yPos, -d / 2 + inset], rot: 0 };
    case 's':
      return { pos: [(0.5 - cx) * (w * 0.85), yPos, d / 2 - inset], rot: Math.PI };
    case 'e':
      return { pos: [w / 2 - inset, yPos, (cx - 0.5) * (d * 0.85)], rot: -Math.PI / 2 };
    case 'w':
      return { pos: [-w / 2 + inset, yPos, (0.5 - cx) * (d * 0.85)], rot: Math.PI / 2 };
  }
}

/** The shape a detected row becomes in the room.
 *
 *  Label-based refinement takes priority over the AI's generic shape: the detector
 *  often returns shape:'monitor' for a laptop or shape:'mirror' for an oval mirror.
 *  When the label maps to a *specific* variant (anything other than the category's
 *  generic default), trust the label; only fall back to the raw AI shape when the
 *  label is generic. Exported for the same reason as `startingSpot` below. */
export function sceneShapeFor(cat: Category, cleanLabel: string, aiShape: string | undefined): Shape {
  const labelShape = refineShape(cat, cleanLabel);
  const catDefaultShape = CATEGORY_DEFAULTS[cat]?.shape ?? 'box';
  return labelShape !== catDefaultShape
    ? labelShape
    : aiShape && CATALOG_SHAPES.has(aiShape as Shape) && aiShape !== 'box'
      ? (aiShape as Shape)
      : labelShape;
}

/** Whether `startingSpot` takes a row's own estimate: a position inside the room,
 *  give or take 200 mm. Exported so a caller reading anything else off that estimate
 *  — the scan screen compares a wall piece at its estimated height — reads it only
 *  when the spot came from it too, rather than pairing one estimate's height with
 *  another place's floor. */
export function estimateInRoom(
  aiPos: { x: number; z: number } | undefined,
  room: { width: number; depth: number },
): aiPos is { x: number; z: number } {
  return (
    !!aiPos &&
    typeof aiPos.x === 'number' &&
    typeof aiPos.z === 'number' &&
    Math.abs(aiPos.x) <= room.width / 2 + 0.2 &&
    Math.abs(aiPos.z) <= room.depth / 2 + 0.2
  );
}

/** Where a detected piece starts in the room, before gravity, wall affinity and the
 *  footprint have had their say: its own estimate when that is inside the room,
 *  else the spot on its photo's wall under the middle of its box.
 *
 *  Exported because the scan screen asks the same question about rows the camera
 *  could not place (`lib/repeat-sightings.ts`): a bed cut off by the bottom of the
 *  frame has no measured spot, and it still becomes a bed here, at this one. The list
 *  judging it anywhere else would be judging a different room.
 *
 *  **Y is deliberately neither read nor tested.** `groundY` overwrites pos[1]
 *  unconditionally after this, so passing `aiPos.y` through was dead. The height
 *  check was worse than dead: it gated x and z — the axes we keep — on an axis
 *  nothing consumes, so a detection whose Y was out of the room lost its perfectly
 *  good floor position and fell back to slot-snapping. A fan the model put 3.2 m up
 *  in a 2.8 m room is a fan with a wrong height, not a fan in the wrong corner. Y is
 *  owned by the anchor, and only there. */
export function startingSpot(
  slot: CaptureSlot,
  box: [number, number, number, number],
  dimMM: [number, number, number],
  mounted: boolean,
  shape: Shape,
  aiPos: { x: number; z: number } | undefined,
  aiYaw: number | undefined,
  room: { width: number; depth: number; height: number },
): { pos: [number, number, number]; rot: number } {
  if (estimateInRoom(aiPos, room)) {
    return {
      pos: [aiPos.x, 0, aiPos.z],
      rot: typeof aiYaw === 'number' ? aiYaw : 0,
    };
  }
  return placementForSlot(slot, box, dimMM, mounted, shape, room);
}

export function buildSceneFromRoom(room: RoomData): ScenePart[] {
  const dets = room.detectedObjects ?? [];

  // The USER's room dims, not the demo defaults — detection positions come back
  // in metres relative to the real room, so placing them against ROOM's default
  // 5.6×4.2 box silently mis-scaled every layout that wasn't that exact size.
  const rw = room.width ?? ROOM.width;
  const rd = room.depth ?? ROOM.depth;
  const rh = room.height ?? ROOM.height;

  // Non-rectangular rooms: keep detected items inside the actual footprint
  // (detection still reasons about a rectangle, so an item can land in the
  // void of an L/U/T notch — pull it back in). A saved custom footprint wins.
  const footprint = roomFootprint(room);

  // The starter scene is seeded from the same polygon, not from the layout preset's
  // idealised rectangle: a room whose walls the user has dragged has a footprint the
  // preset no longer describes, and furnishing the preset put the furniture through
  // the walls.
  if (dets.length === 0) {
    return defaultScene((room.layoutId ?? 'rect') as LayoutId, rw, rd, { footprint, height: rh });
  }

  const parts: ScenePart[] = [];
  const ids = detectionPartIds(dets);

  for (const [i, d] of dets.entries()) {
    const cleanLabel = splitSlotSuffix(d.label as string).name;
    const realSlot = placedSlot(d.label as string);
    const cat = ((d as { category?: Category }).category ?? 'other') as Category;
    // Prefer the detection's own stable key. The positional `${cat}-${n}` is an
    // ordinal, not an identity, and every per-part user edit — positions,
    // rotations, dims, hidden — is stored in a map keyed by this string. So
    // re-running detection with a different set of objects used to re-point the
    // old `sofa-1`'s saved transform at whatever the new `sofa-1` happened to be,
    // and deleting one detection shifted every id after it.
    //
    // Rooms detected before `uid` shipped have none, and fall back to the ordinal
    // — which keeps their existing transforms attached rather than orphaning every
    // one of them in the name of the fix. The rule lives beside the record codec,
    // because the review screen needs the same answer (`fromRecords`).
    const id = ids[i];
    // **Only kept pieces go into the room.** An unticked row is a piece the scan
    // screen showed and the user did not keep — a wrong guess, or a second sighting
    // of something already kept — and building it anyway is how one bed seen from
    // three walls became three beds. The skip is AFTER the ids are counted: a
    // room saved before `uid` keys its transforms by that ordinal, so counting only
    // the kept rows would re-point `sofa-2`'s saved move at whatever sofa is kept
    // next. A room saved before this rule has every row kept (`migrateRoom`).
    //
    // The starter branch above reads the RAW list, so a scan where nothing was kept
    // opens an empty room rather than furniture the user never had.
    if (!d.locked) continue;
    const refined = sceneShapeFor(cat, cleanLabel, (d as { shape?: string }).shape);
    // Keyed on the SHAPE, like every other answer to this question in the app.
    // `CATEGORY_DEFAULTS` used to carry its own `wallMounted` copy and this line read
    // it, which made the detected builder the one path that answered by CATEGORY while
    // `groundY` two lines below answered by shape — so a detected door got a ceiling
    // clamp and a flag saying floor. Saving that room and opening it again derived the
    // flag honestly, `isAperture` flipped, and the wall grew a light hole with `dropped`
    // empty. The copy is deleted rather than corrected: a second answer to a question
    // with one right answer drifts in the direction nobody notices.
    const mounted = isWallMountedPart(cat, refined);
    // A scanned piece is built at an APPROXIMATE, catalogue-standard size: the photo's
    // estimate may only nudge the width within a narrow band (`approximateDims`), and
    // depth and height come from the catalogue. The user adjusts it in the studio.
    const dim = approximateDims(cat, refined, (d as { dimMM?: [number, number, number] }).dimMM);
    // Prefer the estimated position/yaw when present and in-room; otherwise snap
    // to wall (`startingSpot`). "Estimated" is either measured (lib/detect-refine.ts
    // wrote it from the calibrated camera) or the model's own guess on an
    // uncalibrated slot; this cannot tell them apart and does not need to, because
    // the only axes it reads are the two a photo can actually locate.
    const ownPos = (d as { position?: { x: number; y: number; z: number } }).position;
    // A floor piece the person linked to other sightings of it stands where those
    // sightings put it together (`lib/sighting-links.ts`, written on Continue). Its
    // own `position` is kept on the record so the next Continue combines the same
    // readings again; only the floor axes are replaced, which is all it carries.
    const seen = (d as { seenAt?: { x: number; z: number } }).seenAt;
    const aiPos =
      seen && Number.isFinite(seen.x) && Number.isFinite(seen.z)
        ? { x: seen.x, y: ownPos?.y ?? 0, z: seen.z }
        : ownPos;
    const aiYaw = (d as { yaw?: number }).yaw;
    /** Does the model's own yaw survive a wall snap?
     *
     *  Hoisted because it is read three times and used to be written out twice —
     *  and the third reader is the one that made it matter. `snapToWall` clamps a
     *  piece by its extent ALONG the wall, which is `dimMM[0]` only when the piece
     *  is turned to the wall's heading. Where the model's yaw wins it is not, so
     *  the clamp has to be told the rotation that will really apply. A third copy
     *  of the predicate is how the two would have drifted apart. */
    const keepsAiYaw = typeof aiYaw === 'number' && Math.abs(aiYaw) >= 0.05;
    /** …and therefore the yaw the clamp must measure across. `undefined` lets
     *  `snapToWall` use the wall's own heading, which is what will really apply
     *  whenever the snapped `rot` wins. */
    const clampRot = keepsAiYaw ? aiYaw : undefined;
    const placement = startingSpot(realSlot, d.box, dim, mounted, refined, aiPos, aiYaw, {
      width: rw,
      depth: rd,
      height: rh,
    });
    // Gravity: floor-standing items must touch the floor. Wall-mounted / ceiling
    // items snap to their canonical mounting height for the current part height.
    placement.pos[1] = groundY(cat, refined, dim, rh);

    // Logical placement: certain items only make sense against walls (door, fridge,
    // wardrobe, TV) or in the middle (rugs, coffee tables). Nudge accordingly.
    // snapToWall is footprint-edge exact, so L/T/U inner walls count too.
    const aff = wallAffinity(cat, refined);
    // Named `bounds`, not `room` — that shadowed this function's own `room`
    // parameter for the rest of the block.
    const bounds = { width: rw, depth: rd };
    if (aff === 'must-wall') {
      const snapped = snapToWall(placement.pos, dim, footprint, wallStandoff(refined), null, { alongRot: clampRot });
      placement.pos[0] = snapped.x;
      placement.pos[2] = snapped.z;
      if (snapped.rot !== undefined && !keepsAiYaw) {
        placement.rot = snapped.rot;
      }
    } else if (aff === 'prefers-wall') {
      const halfW = bounds.width / 2;
      const halfD = bounds.depth / 2;
      const distFromWall = Math.min(
        halfD + placement.pos[2],
        halfD - placement.pos[2],
        halfW + placement.pos[0],
        halfW - placement.pos[0],
      );
      // Always snap via footprint-aware snapToWall — works for L/T/U inner edges too.
      if (distFromWall > 0.2) {
        const snapped = snapToWall(placement.pos, dim, footprint, wallStandoff(refined), null, { alongRot: clampRot });
        placement.pos[0] = snapped.x;
        placement.pos[2] = snapped.z;
        if (snapped.rot !== undefined && !keepsAiYaw) {
          placement.rot = snapped.rot;
        }
      }
    } else if (aff === 'prefers-middle') {
      // gentle pull toward room center (only if AI placed it near a wall by mistake).
      const halfW = bounds.width / 2;
      const halfD = bounds.depth / 2;
      const distFromWall = Math.min(
        halfD + placement.pos[2],
        halfD - placement.pos[2],
        halfW + placement.pos[0],
        halfW - placement.pos[0],
      );
      if (distFromWall < 0.6) {
        const pulled = pullToward(placement.pos, [0, 0], 0.4);
        placement.pos[0] = pulled[0];
        placement.pos[2] = pulled[1];
      }
    }
    // Keep the footprint (XZ) inside non-rectangular rooms.
    const [fpx, fpz] = clampIntoFootprint(placement.pos[0], placement.pos[2], footprint);
    placement.pos[0] = fpx;
    placement.pos[2] = fpz;

    parts.push({
      id,
      category: cat,
      name: cleanLabel || cat,
      shape: refined,
      pos: placement.pos,
      rot: placement.rot,
      dimMM: dim,
      // Every row that reaches here was kept, and `ScenePart.locked` means "from
      // your photo" — so this is true by construction, not a copy of the tick.
      locked: true,
      circle: isRoundPart(refined) || undefined,
      wallMounted: mounted || undefined,
      fromDetection: { slot: realSlot, bbox: d.box, conf: d.conf },
    });
  }

  // ─── Floor pass: inside the room, out of each other ─────────────────────
  // The per-detection placement above clamps each item's CENTRE into the footprint,
  // which leaves a 2.2 m sofa whose centre is 150 mm inside the wall still half in
  // the garden — and it resolves nothing between two items, so two detections of
  // the same sofa, or a bed and a wardrobe the AI both put against the north wall,
  // arrive interpenetrating. Same guarantee, same code, as the starter scene.
  //
  // A `locked` piece is not exempt: locked means "this came from your photo", and a
  // photo cannot make a piece of furniture be outside the room.
  const settled = settleParts(parts, footprint);

  // ─── Settle pass ─────────────────────────────────────────────────────────
  // Snap tabletop-prone pieces onto a real surface, drop anything left in mid-air,
  // clamp to the ceiling. This used to be written out here, which is exactly why
  // Suggest did not have it: a nightstand standing on an armchair the solver then
  // moved kept the armchair's height and hung in the air, because the only code that
  // puts a rider back on something lived inside this builder. It is `settleHeights`
  // in `lib/layout-settle.ts` now and both paths call it.
  for (const fix of settleHeights(settled, rh)) {
    const p = settled.find((q) => q.id === fix.id);
    if (p) p.pos[1] = fix.y;
  }

  return settled;
}

/** What a plain click or press on `id` selects.
 *
 *  A merged set is selected WHOLE: clicking one sideboard of a merged pair selects
 *  both, because that is what "merged" means to a pointer.
 *
 *  It does not mean a drag carries the group. `lib/drag-convoy.ts` used to close
 *  the travelling set over `groupId` AFTER the selection, so dragging one piece
 *  moved its whole group even when only that piece was selected — and rotation
 *  never did, so the two gestures disagreed about what a one-member selection
 *  meant. Unreachable until the layer tree made a single member selectable, and
 *  reported the moment it did. The selection is the unit now: merge decides what a
 *  CLICK selects, and a drag carries what is selected.
 *
 *  Both tabs read this, which is the other half of the same fix. `Pickable` had it
 *  inline and the plan had NOTHING — a press there selected one piece of a merged
 *  pair and the convoy's closure quietly put the rest back, so the plan looked
 *  right for a reason that had nothing to do with selection. Removing the closure
 *  without this would have left the two tabs dragging different sets.
 *
 *  DRILL-IN is the third parameter, and it is the whole reason this takes the
 *  current selection rather than just the part. Click a merged set and you get the
 *  set; click again, inside it, and you get the one piece you pointed at. The rule
 *  is stated once, as a question about the selection and not as a click counter:
 *  **you are inside a group when the selection lies entirely within it**, and a
 *  pick made from inside names one piece. So the set comes whole from outside, the
 *  member comes alone from inside, and pointing at a SIBLING while drilled in keeps
 *  you at the member level rather than throwing you back out to the set — which is
 *  what a click counter would have done, and which reads as the drill-in randomly
 *  forgetting itself.
 *
 *  Climbing back out needs nothing new: Escape and a click on empty floor both
 *  clear the selection (`KeyboardShortcuts`, `PlanView`, `Room`), and an empty
 *  selection is outside every group by this rule, so the next click on the set
 *  takes it whole again. A dedicated "leave group" gesture would be a fourth thing
 *  to teach for an answer the two existing ones already give in both tabs.
 *
 *  `current` is REQUIRED, not defaulted. A caller that forgets it would silently
 *  keep the old whole-group behaviour, which is drill-in working in one tab and not
 *  the other — this repo's most-repeated defect, and one the compiler will catch
 *  here instead. Note that it answers a different question from the click/drag gate
 *  in `lib/drag-click.ts`, which deliberately holds NO part id: "was this press a
 *  drag" is not "which member did it land on", and giving that gate an id is the
 *  scar recorded there. */
export function selectionForPick(parts: ScenePart[], id: string, current: readonly string[]): string[] {
  const me = parts.find((p) => p.id === id);
  if (!me?.groupId) return [id];
  const group = parts.filter((p) => p.groupId === me.groupId).map((p) => p.id);
  // Already inside this group — the whole selection is within it — so this pick is
  // a drill-in and names the one piece. An empty selection is deliberately NOT
  // "inside": `every` over nothing is true, and treating that as inside would make
  // the very first click on a merged set select one piece of it.
  const inside = current.length > 0 && current.every((c) => group.includes(c));
  return inside ? [id] : group;
}

/** Shapes whose footprint is a CIRCLE rather than a box.
 *
 *  Roundness is a property of the SHAPE, and until this existed it was written down in
 *  two other places instead — `CATEGORY_DEFAULTS.circle`, which only the detection
 *  builder read, and four hand-written `{ circle: true }` literals in the seeder — which
 *  covered four of the five places that seeder makes a round piece, and the fifth seeded
 *  the `u` layout's bedside lamp square. Every builder derives it now. The
 *  add path had it nowhere at all: `LibraryItem` has no such field and `spawn` never set
 *  one, so **every piece added from the Library was square-footed, the ceiling fan
 *  included** — the same shape drawn as a circle when a photo found it and as a square
 *  when the picker added it. Seen in the plan, not merely inferred: see
 *  `docs/what-is-still-open.md` § 32.
 *
 *  It matters beyond the drawing. `footFromPart` feeds `lib/plan-hit.ts` (so a round
 *  piece is picked by the ellipse it draws), `footOverlap`, `footArea` — a circle is
 *  π/4 of its box — and every clearance and collision answer downstream.
 *
 *  Deliberately NOT here: `mirror-oval`, which is oval on the WALL and a thin rectangle
 *  in plan; and `side-table` / `ottoman`, which the catalogue ships square and which
 *  come in both shapes in life. Guessing at those is how this table starts drifting from
 *  what is drawn. */
const ROUND_SHAPES = new Set<Shape>([
  'fan', 'fan-standing', 'lamp-floor', 'lamp-table', 'lamp-ceiling',
  'plant', 'stool', 'cylinder',
]);

/** Whether a part's footprint is a circle. The companion to `isWallMountedPart`, and
 *  derived for the same reason: a persisted flag can be older than the answer. */
export function isRoundPart(shape: Shape): boolean {
  return ROUND_SHAPES.has(shape);
}

/** Whether a part renders as a wall/ceiling-mounted item (geometry centred on
 *  the group origin) rather than floor-anchored. SHAPE-aware: a mirror/tv/etc.
 *  is wall-mounted even if the AI labelled it with an off category — relying on
 *  category alone let a "mirror" come back as category:other → wallMounted:false
 *  → centred geometry sinking half-way through the floor. */
export function isWallMountedPart(cat: Category, shape: Shape): boolean {
  return anchorFor(cat, shape) !== 'floor';
}

/** Re-derive what a PERSISTED part is not allowed to be trusted about.
 *
 *  The same trust boundary `lib/scene-file.ts`'s `readPart` draws for a file someone
 *  else produced, drawn for a snapshot THIS app wrote — because the snapshot can be
 *  older than the derivation. `wallMounted` used to be written by the builders as a
 *  stored value, and `dress` wrote `false` on the dining pendant; every room saved
 *  before that changed still holds it. Without this, the same part is read two ways at
 *  once after a load: derived (ceiling) by `settleHeights`, `findSupportDetailed`,
 *  `lib/plan-export.ts` and `lib/wall-move.ts`, and stored-flag (floor furniture) by
 *  `layout-solve`, `layout-score`, `lib/clearance.ts`, `lib/apertures.ts`,
 *  `lib/item-snap.ts` and the Inspector. Press Suggest on such a room and the solver
 *  re-places the pendant as movable furniture while `settleHeights` refuses to drop it.
 *
 *  **This is the boundary a fresh install can never reach, and that is why it needed
 *  finding by hand.** Every fixture in the suite builds a scene rather than loading one,
 *  so no test was in a position to notice, and CI is a fresh install by definition. It
 *  bites exactly the users who have history.
 *
 *  **Since verified in a browser, which is the only place it can be.** A room record was
 *  written straight into IndexedDB with no `version` field (a pre-stamp record, which
 *  `storage.ts` says to treat as 0) and two parts whose stored flag disagreed with their
 *  own anchor — a `lamp-ceiling` at `false`, a `sofa` at `true` — then loaded from a
 *  production build. The tell needs no instrumentation, because `Inspector.tsx` branches
 *  on this flag into two MUTUALLY EXCLUSIVE rows: `{!part.wallMounted && …}` renders the
 *  placement buttons, `{part.wallMounted && …}` renders "Height off the floor". The
 *  pendant showed the height row and no Wall button; the sofa showed Wall and Floor and
 *  no height row. Both wrong on disk, both right on screen. (That observation was made
 *  when the row held Wall / Surface / Floor. § B.17 dropped Surface, because a drag
 *  reproduces it exactly; the branch this paragraph is about is unchanged, and the two
 *  buttons named above are the two that remain.)
 *
 *  Seeding both directions wrong is the whole design and not thoroughness: any single
 *  default gets one of the two right, so only a derivation gets both. And the Inspector's
 *  own comment is what makes the pendant's half matter — `snapToWallPhys` "would slide a
 *  ceiling fan sideways onto a wall", so a stale flag does not merely mislabel a piece,
 *  it offers the user a button that ruins it.
 *
 *  Few fields, deliberately: the mount flag, `circle` below, and a detected piece's
 *  name. Sizes went through `clampDims` when they were written and shapes were checked
 *  against the vocabulary then, so re-deriving those would be re-litigating a decision
 *  rather than closing a gap. If another field ever becomes derivable-not-stored, it
 *  belongs here rather than at a call site — there are three call sites and they are the
 *  reason this function exists at all. */
export function normalizeStoredParts(parts: ScenePart[]): ScenePart[] {
  return parts.map(migrateRetiredPart).map((p) => {
    const derived = isWallMountedPart(p.category, p.shape);
    const round = isRoundPart(p.shape);
    // `circle` is re-derived for the same reason and with the same `|| undefined`: a
    // room saved before `ROUND_SHAPES` existed holds `circle` only where the DETECTION
    // path happened to set it, so the identical fan is round or square depending on how
    // it got into the room. Nothing has ever let a user choose, so deriving can only
    // correct.
    // A detected piece built before § 49.18 kept a saved wall suffix the old reader
    // could not read in its name — `Sofa__slot:south` — and a room the user has edited
    // opens from this snapshot rather than rebuilding, so the name is cleaned here, the
    // way the builder now names it. Only the name: the piece stands where the user has
    // seen it since, and moving furniture on a load is an edit nobody made.
    const name = p.fromDetection && typeof p.name === 'string' ? splitSlotSuffix(p.name).name || p.category : p.name;
    if (!!p.wallMounted === derived && !!p.circle === round && name === p.name) return p;
    // `|| undefined` rather than `false`, to match what the builders emit: the flag is
    // optional and floor-standing furniture omits it, so ABSENT and `false` are one
    // answer everywhere that reads it.
    return { ...p, name, wallMounted: derived || undefined, circle: round || undefined };
  });
}

/** Shapes this app no longer draws, and what each one comes back as.
 *
 *  `lamp-pendant` — a cone shade on a cord — was replaced by `lamp-ceiling`, the round
 *  flush-mount disc that is the everyday ceiling light in a Ghanaian home. A shape is
 *  RETIRED here rather than kept in the vocabulary, and mapped rather than forgotten,
 *  because rooms and scene files written before the change still say `lamp-pendant` and
 *  the vocabulary check (`lib/scene-file.ts`) drops a part whose shape it does not know:
 *  forgetting the id would delete every old room's light on its next open. The old id is
 *  in no table the app draws from — only here, as a key a reader maps away. */
const RETIRED_SHAPES: Readonly<Record<string, Shape>> = { 'lamp-pendant': 'lamp-ceiling' };

/** The Library size the pendant shipped at. The only evidence of an old part's size when
 *  the part itself was never saved — a starter light in a room the user moved things in
 *  but never edited, whose override still holds the pendant's centre height. */
const LEGACY_PENDANT_DIM: readonly [number, number, number] = [350, 350, 400];

/** Default names that named the retired shape. A name the user typed is theirs and stays. */
const RETIRED_NAMES: Readonly<Record<string, string>> = { 'Pendant lamp': 'Ceiling light', Pendant: 'Ceiling light' };

/** What a retired shape id comes back as, or null for anything that is not one. */
export function retiredShapeFor(shape: unknown): Shape | null {
  return typeof shape === 'string' && Object.prototype.hasOwnProperty.call(RETIRED_SHAPES, shape)
    ? RETIRED_SHAPES[shape]
    : null;
}

/** A pendant's size as a ceiling light: its WIDTH is kept (the one axis a user would
 *  recognise — how big the fitting looks from below), the footprint goes round, and the
 *  height is the Library's disc depth, because a pendant's 400 mm was cord and shade and
 *  says nothing about a flush disc. */
function ceilingDimsFromPendant(dim: readonly number[]): [number, number, number] {
  const row = PART_LIBRARY.find((r) => r.shape === 'lamp-ceiling');
  const h = row ? row.dimMM[2] : 80;
  const w = Number.isFinite(dim[0]) ? dim[0] : LEGACY_PENDANT_DIM[0];
  return clampDims('lamp', 'lamp-ceiling', [w, w, h]);
}

/** One stored part, with a retired shape mapped to its replacement. Anything else comes
 *  back as the same object.
 *
 *  The TOP stays where it was. A pendant hung from the slab with its top `MOUNT_PAD`
 *  under it; keeping the top keeps the new disc flush in the same room without needing
 *  to know the room's height. Idempotent: the result's shape is not retired. */
export function migrateRetiredPart<T extends Pick<ScenePart, 'shape' | 'name' | 'dimMM' | 'pos'>>(p: T): T {
  const to = retiredShapeFor(p.shape);
  if (!to) return p;
  const oldDim: readonly number[] = Array.isArray(p.dimMM) ? p.dimMM : LEGACY_PENDANT_DIM;
  const dimMM = ceilingDimsFromPendant(oldDim);
  const oldH = (Number.isFinite(oldDim[2]) ? oldDim[2] : LEGACY_PENDANT_DIM[2]) / 1000;
  const pos = Array.isArray(p.pos)
    ? ([p.pos[0], p.pos[1] + oldH / 2 - dimMM[2] / 2000, p.pos[2]] as [number, number, number])
    : p.pos;
  const name = typeof p.name === 'string' && Object.prototype.hasOwnProperty.call(RETIRED_NAMES, p.name)
    ? RETIRED_NAMES[p.name]
    : p.name;
  return { ...p, shape: to, name, dimMM, pos };
}

/** A part that was a retired shape when its overrides were written: its id, the size its
 *  position override was measured for, and the size it has now. */
export type RetiredOverride = { id: string; oldDim: readonly number[]; newDim: [number, number, number] };

/** Which of a room's parts were a retired shape when its transforms were last written.
 *
 *  The evidence is exact where there is a saved scene: the raw parts still carry the old
 *  shape and size. A room with NO saved scene is rebuilt from its record on every open, so
 *  its parts are built as `lamp-ceiling` already; there the evidence is the record's
 *  schema version — before 3 this app could only have built a pendant, so every built
 *  ceiling light in such a room was one, at the Library size it shipped at. */
export function retiredOverridesFor(
  savedScene: readonly unknown[] | undefined,
  built: readonly ScenePart[],
  schemaVersion: number | undefined,
): RetiredOverride[] {
  if (Array.isArray(savedScene)) {
    const out: RetiredOverride[] = [];
    for (const raw of savedScene) {
      if (!raw || typeof raw !== 'object') continue;
      const r = raw as Partial<ScenePart>;
      if (typeof r.id !== 'string' || !retiredShapeFor(r.shape)) continue;
      const oldDim: readonly number[] = Array.isArray(r.dimMM) ? r.dimMM : LEGACY_PENDANT_DIM;
      out.push({ id: r.id, oldDim, newDim: ceilingDimsFromPendant(oldDim) });
    }
    return out;
  }
  if ((schemaVersion ?? 1) >= 3) return [];
  return built
    .filter((p) => p.shape === 'lamp-ceiling')
    .map((p) => ({ id: p.id, oldDim: LEGACY_PENDANT_DIM, newDim: p.dimMM }));
}

/** A room's user overrides, brought along with a retired part.
 *
 *  A dims override is the pendant's size and is migrated the way the part is. A position
 *  override holds the pendant's CENTRE — 200 mm under the slab for the default pendant —
 *  so left alone it would hang the new disc a hand-span below the ceiling. The top is kept
 *  instead, capped at the ceiling when the room height is known, which also makes a second
 *  pass a no-op. Returns the SAME object when nothing changed, so a caller can tell whether
 *  there is anything to write back. */
export function migrateRetiredOverrides(
  t: Transforms,
  retired: readonly RetiredOverride[],
  roomHeight?: number,
): Transforms {
  if (retired.length === 0) return t;
  let positions = t.positions;
  let dims = t.dims;
  for (const r of retired) {
    const userDim = dims?.[r.id];
    const fromDim: readonly number[] = userDim ?? r.oldDim;
    const toDim = userDim ? ceilingDimsFromPendant(userDim) : r.newDim;
    if (userDim && (userDim[0] !== toDim[0] || userDim[1] !== toDim[1] || userDim[2] !== toDim[2])) {
      dims = { ...dims, [r.id]: toDim };
    }
    const at = positions?.[r.id];
    if (!at) continue;
    const oldH = (Number.isFinite(fromDim[2]) ? fromDim[2] : LEGACY_PENDANT_DIM[2]) / 1000;
    const newH = toDim[2] / 1000;
    let y = at[1] + oldH / 2 - newH / 2;
    // The flush height `groundY` gives a fresh one — the same answer every ceiling clamp
    // in the app agrees on, rather than a fifth copy of it.
    if (roomHeight !== undefined && Number.isFinite(roomHeight)) y = Math.min(y, groundY('lamp', 'lamp-ceiling', toDim, roomHeight));
    if (Math.abs(y - at[1]) > 1e-9) positions = { ...positions, [r.id]: [at[0], y, at[2]] };
  }
  return positions === t.positions && dims === t.dims ? t : { ...t, positions, dims };
}

/** The pieces a room OPENS with: its saved scene when it has one, and otherwise the room
 *  built from its record — the starter arrangement, or its detections — which is what
 *  `RoomSync` puts on screen (`loadFromRoom`, then the saved scene over it).
 *
 *  The rooms list reads this too. It counted the saved scene alone, and a room nobody
 *  has edited has none — the starter is rebuilt on every open, never written
 *  (`lib/room-start.ts`) — so a card read "0 pieces" over an empty drawing for a room
 *  that opened with twelve. Writing the build on first open would have closed it the
 *  other way and taken *Re-scan* away from every photographed room for good, because a
 *  saved scene is preferred over the detections forever (`RoomSync`'s pin note).
 *
 *  An empty array is a room the user emptied on purpose and stays empty. */
export function partsOnOpen(room: RoomData, saved: ScenePart[] | undefined): ScenePart[] {
  return Array.isArray(saved) ? normalizeStoredParts(saved) : buildSceneFromRoom(room);
}

/** How high a wall- or ceiling-mounted piece hangs in a room of this height.
 *
 *  `groundY` owns the canonical height for the shape; this adds the room's own say —
 *  the bottom edge never dips below the floor and the top never passes the ceiling.
 *  The bound is exactly `h / 2` rather than `h / 2` plus a pad, because a door's
 *  canonical height IS `h / 2` and padding it stood every door 2 cm off its own
 *  threshold.
 *
 *  **Exported because the 3D tab needs to AIM at this height, not merely place at it.**
 *  `components/three/Room.tsx` raycasts a drop against a plane; for anything that hangs,
 *  that plane has to be the one the piece will hang in. It used to be the floor
 *  unconditionally, which was harmless only while a ceiling piece discarded its aim —
 *  the moment `ceilingSpot` began honouring one, a fan released over the middle of the
 *  ceiling was resolved at the ray's y = 0 crossing and landed in the far corner, about
 *  1.65 m out per metre of height at the default camera. Two readers, one answer: a
 *  second copy of this arithmetic in the drop handler would drift the aim away from the
 *  placement silently, and the symptom would be a piece that lands near where you
 *  dropped it. */
export function mountedY(
  cat: Category,
  shape: Shape,
  dimMM: [number, number, number],
  roomHeight: number,
): number {
  const h = dimMM[2] / 1000;
  return Math.max(h / 2, Math.min(roomHeight - h / 2, groundY(cat, shape, dimMM, roomHeight)));
}

/** Does this piece hang from the ceiling — centred geometry that rides no wall?
 *
 *  The conjunction had exactly one site in the repo and it was an early return that has
 *  since been deleted; naming it here rather than re-spelling it in a component keeps
 *  it from becoming the kind of predicate that grows a second, subtly different copy. */
export function hangsFromCeiling(cat: Category, shape: Shape): boolean {
  return isWallMountedPart(cat, shape) && !ridesWall(cat, shape);
}

/** The height a DROP should be aimed at — the plane a pointer ray is resolved against.
 *
 *  Zero for anything that stands on the floor, and the piece's own mounting height for
 *  anything that hangs. `components/three/Room.tsx` raycasts against this; the 2D plan
 *  needs no equivalent because `svgToWorldAt` maps screen to world directly and is exact
 *  at every height.
 *
 *  **This is a whole class of defect rather than one bug.** A pointer ray carries no
 *  depth, so the plane you resolve it against IS the answer, and resolving a ceiling
 *  piece against the floor puts it `height × (camera horizontal / camera elevation)`
 *  away — about 1.65 m per metre at this app's default camera. It stayed invisible for
 *  as long as it did because `ceilingSpot` discarded the aim, so the wrong number was
 *  computed and then thrown away; the moment the aim began to matter, so did it. */
export function dropPlaneY(
  cat: Category,
  shape: Shape,
  dimMM: [number, number, number],
  roomHeight: number,
): number {
  return hangsFromCeiling(cat, shape) ? mountedY(cat, shape, dimMM, roomHeight) : 0;
}

/** The same height as the `constant` a three `Plane` with normal `(0, 1, 0)` needs.
 *
 *  `Plane` is `normal · x + constant = 0`, so a plane at `y = h` carries `-h`. That one
 *  negation is the whole of this function, and it exists because it was otherwise written
 *  twice — once in `Room.tsx`'s drop handler and once in the test that checks it. A test
 *  that rebuilds the arithmetic it is checking cannot see that arithmetic change: flip
 *  the sign in the handler and a fan aims at `y = -2.38`, a plane BELOW the floor that
 *  the ray never reaches from above, so the drop silently does nothing — and the gate
 *  stays green because it flipped its own copy back. One owner for the sign. */
export function dropPlaneConstant(
  cat: Category,
  shape: Shape,
  dimMM: [number, number, number],
  roomHeight: number,
): number {
  return -dropPlaneY(cat, shape, dimMM, roomHeight);
}

/** Compute a sane spawn transform for a NEW part added at `at` — or, with no `at`,
 *  at the room centre. A Library CLICK has no aim, so `openSpotForNewPart` supplies
 *  one rather than letting every click land on the same spot (§ H.3).
 *  Mirrors the gravity rules used by the detection builder so added items never
 *  spawn buried in the floor (wall-mounted) or floating in mid-air.
 *    • wall/ceiling-mounted → canonical mounting height (groundY)
 *    • small tabletop-prone items (lamp, monitor, plant…) → rest on a surface
 *      under the centre if one exists, else the floor
 *    • everything else (sofa, bed, table, wardrobe, chair…) → ALWAYS the floor,
 *      so adding a piece never lands it stacked on whatever happens to sit at
 *      room centre (e.g. the starter coffee table).
 */
export function placeNewPart(
  cat: Category,
  shape: Shape,
  dimMM: [number, number, number],
  room: { width: number; depth: number; height: number; footprint?: Footprint },
  existing: ScenePart[],
  /** Where the user aimed, if they aimed — the drop point on the floor. A wall
   *  part takes the wall nearest it; everything else is placed there, kept inside
   *  the room by `intoRoom` below. */
  at?: [number, number],
): { pos: [number, number, number]; rot: number; wallMounted: boolean; supportId: string | null } {
  const wallMounted = isWallMountedPart(cat, shape);
  const ax = at?.[0] ?? 0;
  const az = at?.[1] ?? 0;

  /** The drop point, kept inside the room it is being dropped into.
   *
   *  Both drop handlers used to do this themselves, and both did it only
   *  `if (!wallMounted)` — which is `isWallMountedPart`, true for a ceiling fan.
   *  A fan rides no wall, so nothing above put it on one, and that guard meant
   *  nothing below pulled it in either: a fan dragged from the Library landed
   *  exactly where the pointer was released, outside the walls included. One
   *  clamp, here, for everything that is not placed BY a wall.
   *
   *  The bounds inset, and deliberately ONLY that. The notch an L / T / U cuts
   *  away is invisible to a bounding box, and `clampIntoFootprint` is the function
   *  that answers it. It used not to be able to: it walked toward `polygonCentroid`,
   *  the average of the VERTICES rather than of the area, which for an L is the reflex
   *  corner itself, so every step of the walk stayed in the notch. That is fixed — it
   *  aims at `interiorPoint` and CHECKS the answer — and the reason this function does
   *  not call it is now a scope decision rather than an impossibility.
   *
   *  **That diff is this one, and the clamp is not `clampIntoFootprint`.** The reason
   *  recorded here was that it clamps a CENTRE, which a point 5 cm inside the leg of a
   *  U satisfies with a 2 m sofa mostly through the wall — so a centre clamp would
   *  have closed the ticket and left the defect. The function that reads a piece's
   *  FOOTPRINT is `contain` in `lib/layout-settle.ts`, which every solved placement
   *  already ends on; it is `containedXZ` there now, pure and exported, and this is
   *  its second caller rather than a second copy of it. A drop into an L's notch is no
   *  longer a drop into the notch.
   *
   *  **The bounds inset stays, and runs first.** It is not made redundant: it owns the
   *  one case `containedXZ` deliberately has no answer for — a piece WIDER than the
   *  room, which cannot be inset from both sides and is centred rather than pinned
   *  against one wall. It keeps its real size and `lib/clearance.ts` reports that it
   *  does not fit; silently shrinking it is what rule 2 forbids. `containedXZ` returns
   *  its input unchanged when nothing it tries is an improvement, so that centring
   *  survives it.
   *
   *  (`polygonCentroid` is untouched and still has callers. `wallSegments` is one, and
   *  it flips its inward normals toward that vertex average, which is the defect
   *  `wallOutwardNormal` was fixed for — it reads the polygon's winding now. Same
   *  reflex corner, one function over; not this change's to make. And it is why the
   *  `centre` handed down below is `interiorPoint`, which CHECKS its answer, rather
   *  than that average: on a T the vertex average lands in the notch and on a U
   *  between the arms, so a walk toward it walks out of the room.)
   *
   *  The support probe below reads the CLAMPED point either way: a piece let go
   *  outside the room was asking what it could stand on out there. */
  function intoRoom(x: number, z: number, rot: number): [number, number] {
    if (!room.footprint) return [x, z];
    const b = footprintBounds(room.footprint);
    // The extent the piece will have AT THE ANGLE IT IS ABOUT TO BE GIVEN, which is
    // why `rot` is a parameter and why the caller below resolves the yaw before it
    // calls this. It used to read `dimMM[0] / 2000` and `dimMM[1] / 2000` — the half-
    // extents before rotation — while the yaw was chosen afterwards, on the line that
    // returns. A 1600 × 2000 bed was therefore inset by its 800 mm half-width, then
    // turned 90° to face its wall, where it needs 1000, and kept the 200 mm difference
    // inside the plaster: every bed, sofa, wardrobe and bookshelf added at an east or
    // west wall, in every room.
    //
    // Invisible at the north and south walls, where the yaw is 0 or 180° and the
    // unrotated extents ARE the rotated ones — so the three tests written for the
    // heading fix all passed, and so did the two walls anybody would think to check
    // first. `aabbExtents` is the one place this arithmetic lives; `lib/drag-resolve.ts`
    // had its own copy of the same four lines and now reads this one too.
    const { ex: halfW, ez: halfD } = aabbExtents(rot, dimMM);
    // A piece wider than the room cannot be inset from both sides — centre it,
    // rather than letting the min beat the max and pin it against one wall. It
    // keeps its real size and `lib/clearance.ts` reports that it does not fit;
    // silently shrinking it to suit is what rule 2 forbids.
    const cx = halfW * 2 >= b.maxX - b.minX ? (b.minX + b.maxX) / 2 : Math.max(b.minX + halfW, Math.min(b.maxX - halfW, x));
    const cz = halfD * 2 >= b.maxZ - b.minZ ? (b.minZ + b.maxZ) / 2 : Math.max(b.minZ + halfD, Math.min(b.maxZ - halfD, z));
    // …and then out of the quadrant an L / T / U cuts away, which a bounding box
    // cannot see. A rectangle is unaffected: the inset above already puts the piece
    // inside, `containedXZ` finds no escape and no shortfall and returns the same pair.
    // (This named `escapeAt`, which is not a function in this repo and never was.)
    const poly = room.footprint as Poly;
    // No `circle`: this function is not told whether the piece is round, so the
    // subject is its bounding box. That errs in the safe direction — a box's extent
    // along any normal is at least a circle's, so a round piece is never left
    // outside and is at most pulled a few centimetres further in than it needed to
    // be. Passing a guess would be worse than passing nothing.
    return containedXZ(
      { rot, dimMM },
      cx,
      cz,
      poly,
      interiorPoint(poly) ?? polygonCentroid(poly),
      polygonWinding(poly),
    );
  }

  /** Where a ceiling piece hangs the moment it is added: where it was aimed, and
   *  the middle of the room when it was aimed nowhere.
   *
   *  **An explicit aim wins — decided by the user, 2026-09-04, § H.3 residue 1.** The
   *  earlier rule was the other way round and this docblock argued for it: "not under
   *  the pointer; a fan belongs in the middle of a ceiling far more often than wherever
   *  the cursor happened to be". That is still true of the case it describes, and it is
   *  still what happens — a Library CLICK carries no aim, so the first fan into a room
   *  goes to the middle exactly as before. What the old rule could not survive is the
   *  case it did not describe: an aim was read ONLY when the midpoint fell outside the
   *  footprint, so in any rectangular room EVERY aim resolved to the same point. That
   *  made a drag onto the ceiling land somewhere the user did not drop it, and it made
   *  the § H.3 fan-out structurally impossible for this one family — 127 ring candidates
   *  all collapsing onto the midpoint, so a second fan was placed exactly inside the
   *  first. Honouring the aim fixes the drag and the fan-out with one rule instead of
   *  two, and `openSpotForNewPart` no longer has to skip this family.
   *
   *  **The unaimed midpoint goes through `intoRoom` too, and that is a fix rather than
   *  tidying.** It used to be gated with `pointInFootprint(mx, mz)` — a test on the
   *  POINT, not on the piece — and returned raw whenever that passed. On the `u` preset
   *  at 6 x 5 the bounding-box midpoint is (0, 0), which sits exactly ON the notch's
   *  inner edge: `pointInFootprint` answers true and a 1000 mm fan centred there hangs
   *  half over the cut-away quadrant. Swept across all five presets, `u` is the only one
   *  that fails — which is why every fixture built on a rectangle or an L missed it. An
   *  L's bounds midpoint is strictly INSIDE its arm, so an L cannot reach this branch at
   *  all; the comment that used to sit here named the L as the motivating case and was
   *  wrong about the one shape it named. Containment is a question about the FOOTPRINT
   *  and `containedXZ` answers it; a point test never could.
   *
   *  It fixes the frame at the same time. The old fallback was `intoRoom(ax, az, 0)`,
   *  and with no aim `ax = az = 0`, so it clamped the WORLD ORIGIN into the room — a
   *  point that says nothing about this room once the walls have been dragged off
   *  centre. The midpoint is the honest seed, and `openSpotForNewPart` centres its whole
   *  ring on this answer, so getting it wrong scattered every candidate too.
   *
   *  `ridesWall` is false for this family, so nothing snaps it anywhere and a drag
   *  moves it freely afterwards either way. */
  function ceilingSpot(): [number, number] {
    // `rot: 0` throughout — a ceiling piece is returned with `rot: 0` by the branch
    // that calls this, so 0 is the angle it will actually have rather than a stand-in.
    if (!room.footprint) return [0, 0];
    if (at) return intoRoom(ax, az, 0);
    const b = footprintBounds(room.footprint);
    return intoRoom((b.minX + b.maxX) / 2, (b.minZ + b.maxZ) / 2, 0);
  }
  if (wallMounted) {
    const y = mountedY(cat, shape, dimMM, room.height);
    // Against a wall, facing into the room — not hovering in the middle of it.
    // `Draggable` already snaps these on the first drag, so spawning at the
    // centre only meant the piece jumped the moment it was touched; for a DOOR
    // it was worse than cosmetic, since `wallApertures` cuts its hole in
    // whichever wall is nearest and a door at the centre cut one in a wall it
    // was nowhere near. Ceiling parts (fan, ceiling light) are wall-mounted by the
    // centred-geometry test but do not ride a wall — hence `ridesWall`.
    if (room.footprint && ridesWall(cat, shape)) {
      const snapped = hangOnWall([ax, 0, az], dimMM, room.footprint, shape, existing);
      // `supportId: null` for the whole wall-mounted family, and it is a fact rather
      // than a placeholder: a piece fixed to a wall or hung from the slab does not REST
      // on furniture, so there is no riding edge to record. `seeksSurface` is false
      // for every one of them, so the probe below never ran for these branches either.
      return { pos: [snapped.x, y, snapped.z], rot: snapped.rot ?? 0, wallMounted, supportId: null };
    }
    // Ceiling family: hung at `y`, where it was aimed — or in the middle of the room
    // when it was aimed nowhere. `ceilingSpot` owns that choice; this line used to
    // state the rule itself and said "in the middle of the room" for a commit after
    // the rule had been reversed twenty lines above it.
    const [cx, cz] = ceilingSpot();
    return { pos: [cx, y, cz], rot: 0, wallMounted, supportId: null };
  }
  // …facing the wall it belongs against, which used to be a flat `rot: 0` for every
  // floor-standing piece there is. Add three beds to three different walls and all
  // three point the same way — headboards north, two of them into open floor — which
  // is what the user saw and reported as "all beds face that side".
  //
  // The app already owns this answer twice over and neither reader was the add path.
  // `lib/layout-score.ts` charges every `prefers-wall` piece
  // `FACING_GAIN * angleCost(yaw, edge.yaw)` — being turned the wrong way against
  // your own wall is priced, and priced highly, because "which way a sofa faces is
  // not a matter of taste". So Shuffle fixes this on the first press: measured over
  // three seeds on a 6×5 rect with a bed dropped at each of three walls, every seed
  // returns 0 / 90 / −90 degrees, each headboard against its own wall. The defect
  // was never that the room could not be arranged; it was that adding a piece
  // produced a heading the solver would immediately overrule, and the user had to
  // press a button to get an orientation the app already knew.
  //
  // A DEFAULT, not a rule, in the same sense `ceilingSpot` above means it. Only the
  // YAW is taken from the wall; the piece is not moved to it, because being placed
  // where you aimed is a promise and facing north is not. That is also why this does
  // not make a floor piece ride its wall: `lib/drag-resolve.ts` snaps `ridesWall`
  // pieces only, a bed is not one, and a bed that snapped on add but not on the next
  // drag would be two behaviours for one piece.
  //
  // Nearest wall unconditionally rather than within some threshold. A piece with a
  // wall affinity dropped in the middle of the floor is going to a wall sooner or
  // later, so the nearest one is a better guess than a fixed heading, and a distance
  // cutoff here would be a number with nothing to derive it from.
  //
  // ── Order: the YAW is resolved BEFORE the containment clamp, and that ordering is
  // the whole of the 200 mm fix described in `intoRoom`. A piece's extent along X is a
  // function of its angle, so a clamp that runs first is clamping the wrong number.
  //
  // Which needs a point to name a wall from, before there is a clamped one — hence two
  // passes. The first is rotation-blind and exists only to bring a drop released
  // outside the room to somewhere inside it, so that `snapToWall` is asked about a wall
  // of this room rather than one behind the user's pointer; `rot` is not yet known, and
  // 0 is honest about that rather than a guess at it. The second pass is the real
  // clamp, at the angle the piece is actually getting. Both agree on the wall for any
  // drop that was inside to begin with, which is every drop the UI can produce except
  // a drag released past the wall.
  const affinity = wallAffinity(cat, shape);
  const wantsWall = affinity === 'must-wall' || affinity === 'prefers-wall';
  const [nameWallFromX, nameWallFromZ] = intoRoom(ax, az, 0);
  const rot =
    room.footprint && wantsWall
      ? (snapToWall([nameWallFromX, 0, nameWallFromZ], dimMM, room.footprint).rot ?? 0)
      : 0;

  // Only small "goes on a table" items seek a surface; everything else floors. The
  // support probe reads the FINAL point, not the rotation-blind one above: a piece
  // asks what it can stand on where it is going to be standing — and at the turn and
  // outline it will be standing with. It used to be asked as an unturned box, so a
  // monitor turned to face a side wall was tested along the wrong axis, and a table
  // lamp at a coffee table's corner by the square around it: each was stood on the
  // floor while more than half of it was over the surface. `addPart` stamps `circle`
  // from the shape too, so this is the outline the piece is then drawn and dragged
  // with.
  const [fx, fz] = intoRoom(ax, az, rot);
  const support = seeksSurface(cat, shape, dimMM)
    ? findSupportDetailed(existing, { id: '__new__', category: cat, shape }, fx, fz, dimMM, rot, isRoundPart(shape))
    : null;
  // The id and the height are gated on ONE condition on purpose. A piece whose
  // support fails the 0.3 m bar floors, and recording an edge to something it is not
  // standing on would be worse than recording none: `deriveRiderYs` rule 2 honours a
  // recorded edge unconditionally, so a wrong one lifts the piece rather than being
  // ignored. Two expressions reading `support` separately is exactly how they drift.
  const seated = support !== null && support.y > 0.3;
  return { pos: [fx, seated ? support!.y : 0, fz], rot, wallMounted, supportId: seated ? support!.id : null };
}

/** Clear air left between a fanned-out piece and whatever it stepped around. */
const SPAWN_GAP = 0.1;
/** How many rings the search walks before giving up.
 *
 *  **The reach is a function of the PIECE, not a fixed distance**, because `step` below
 *  is the piece's own diagonal. So this cannot be described as "n metres" — an earlier
 *  version of this comment said six rings reach "roughly 6 m, past the far wall of every
 *  room the picker offers", which was worked out for a bed and is wrong by a factor of
 *  six for a table lamp in the direction that matters (short, not long).
 *
 *  The asymmetry is the right way round: a big piece has to get clear of what it stepped
 *  around, a small one wants to stay near where the list was clicked. What bounds the
 *  search in practice is `clear()` — every candidate outside the footprint is rejected —
 *  so the ring count only decides when to give up, not how far the piece may go. */
const SPAWN_RINGS = 6;

/**
 * Where an ADDED piece should aim when the user did not aim it — a Library click
 * rather than a drag onto the canvas.
 *
 * **§ H.3, decided 2026-09-03: fan out from the drop point, with a legality gate.**
 * The complaint was three beds at `pos [0,0,0] rot 0`, stacked inside one another and
 * all facing the same way. Both halves come from the same cause and this fixes both:
 * with no aim point `placeNewPart` reads `ax = az = 0`, so every piece is placed at the
 * middle of the room AND asks `snapToWall` which wall is nearest to the middle — which
 * is the same wall every time. Move the aim and the heading follows for free.
 *
 * Returns `undefined` when the middle is free, so the FIRST piece into an empty room is
 * placed exactly as before. Also `undefined` when nothing in range works, because a
 * piece that will not fit is added anyway at its real size and `lib/clearance.ts`
 * reports it — silently refusing to add what the user asked for is the same rule as
 * silently resizing it. (The one refusal on the add path, a piece WIDER than the
 * space it would have, is `addPieceToRoom`'s and is said out loud, which is the
 * difference: see `lib/space-bound.ts`. Crowding is still never a refusal there.)
 *
 * **Gated with `footInsidePoly`, not `outsideShare`.** The latter samples, and its
 * samples sit 10% in from the edges, so it forgives a piece 20 mm through the plaster.
 *
 * **The ceiling family works here now, and for one commit it provably could not.** The
 * history is worth keeping because the shape of it recurs: this function was correct,
 * every one of its own tests was green, and the feature was inert in that family
 * because a function it CALLS discarded the input it was being handed. `ceilingSpot`
 * returned the bounds midpoint whenever that point was inside the footprint and read
 * the aim only in the branch where it was not — so in a rectangle all 127 candidates
 * resolved to the identical point and a second fan was placed exactly inside the first,
 * the original § H.3 complaint surviving inside the fix written to close it. There was
 * an early return here that skipped the family rather than running 127 probes to
 * re-derive one answer, and that skip was honest about the limitation without removing
 * it. The user reversed the underlying default on 2026-09-04 (an explicit aim wins);
 * `ceilingSpot` honours a candidate now, so the skip is gone and this family fans out
 * like every other. **A saving that exists only because a callee is broken is a
 * measurement of the bug, not an optimisation** — it has to go with the bug.
 *
 * The other residue is untouched and still filed: a click can rest a tabletop-prone
 * piece on another one, because `collidesAt` permits stacking by design and only the
 * physically impossible half is gated here (§ 31 — nothing based where its top passes
 * the ceiling). Whether an UNAIMED click should stack at all is a product question in
 * `docs/what-is-still-open.md` § H.3, not something to settle inside a defect fix.
 */
export function openSpotForNewPart(
  cat: Category,
  shape: Shape,
  dimMM: [number, number, number],
  room: { width: number; depth: number; height: number; footprint?: Footprint },
  existing: ScenePart[],
): [number, number] | undefined {
  const PROBE = '__spawn-probe__';
  const poly = room.footprint;

  // Roundness is a property of the SHAPE (`isRoundPart`), and this is a GATE, not a
  // clamp. `intoRoom` above declines to read it and errs by pulling a round piece a
  // little further in, which is safe. The same omission HERE errs the other way: a
  // square foot on a round piece is rejected where the circle would have fitted, so an
  // L's notch turns away a plant every other gate in the app seats — `lib/footprint.ts`
  // has the measured case, a 400 mm pot whose box corner sits 135 mm into the notch.
  // Rejecting enough legal spots is how the search runs out of rings and drops the
  // piece back on the heap it exists to avoid. That was § 32 and it stays closed.
  const round = isRoundPart(shape) || undefined;

  /** Would a piece added with this aim stand clear, and inside the room? */
  function clear(aim?: [number, number]): boolean {
    const p = placeNewPart(cat, shape, dimMM, room, existing, aim);
    if (poly && !footInsidePoly(footFromPart(p.pos, p.rot, dimMM, round, shape), poly as Poly)) return false;
    // **Inside the room is a THREE-dimensional question, and `collidesAt` cannot ask
    // it.** That function permits stacking on purpose — a lamp belongs on a desk — so
    // two pieces at one x/z with non-overlapping vertical extents read as clear. For a
    // tabletop-prone family that is a ladder: `placeNewPart` rests each new piece on the
    // one before it, `clear(undefined)` says yes every time, and no aim is ever asked
    // for. Measured on an L before this line existed: four potted plants at y = 0.00,
    // 0.90, 1.80 and **2.70 — a 900 mm plant based 200 mm above a 2.5 m ceiling**, in a
    // tower, from four clicks of one Library row.
    //
    // Rule 2's "nothing physically impossible should be encouraged" (§ 31) is the gate,
    // and it is deliberately the only vertical rule here: a click that lands a lamp on a
    // desk is still allowed, because that one fits under the ceiling and is what the
    // user meant. Whether an unaimed click should stack AT ALL is a product question and
    // is filed, not answered inside a defect fix.
    // `verticalExtent` owns the base-versus-centre question for both anchors, which is
    // why there is no `pos[1] + dimMM[2] / 1000` here. The first version of this line
    // wrote exactly that and gated it on `!p.wallMounted` to cover the difference — a
    // seventh hand-written copy of a rule with one owner, and `tests/scene-build.test.ts`
    // sweeps `lib/` for precisely that spelling. A mounted piece is already clamped by
    // `placeNewPart` into `[h/2, height - h/2]`, so asking it costs nothing and the
    // special case disappears with the copy.
    if (verticalExtent(cat, shape, dimMM, p.pos[1])[1] > room.height + 1e-6) return false;
    const probe: ScenePart = {
      id: PROBE, category: cat, shape, name: '', locked: false,
      dimMM, pos: p.pos, rot: p.rot, wallMounted: p.wallMounted, circle: round,
    };
    // The probe has to be IN the list it is tested against: `collidesAt` looks the
    // mover up and returns `false` when it is absent, so passing `existing` alone
    // would turn collision detection off and report every spot clear.
    return !collidesAt([...existing, probe], PROBE, p.pos, p.rot, dimMM);
  }

  if (clear(undefined)) return undefined;

  // **The ring is centred on where this piece would have gone with NO aim, not on the
  // world origin.** Those are the same point only while the room is centred there, and
  // `footprintBounds` says in as many words that it is not guaranteed to be — walls
  // move independently, so a room can sit anywhere. Measured on a 6 × 5 rect whose
  // walls had been dragged to x ∈ [4, 10], z ∈ [4.5, 9.5]: every one of the 126
  // candidates fell outside the room, `intoRoom` clamped each of them back to the SAME
  // wall inset, and four dining chairs landed on one point — the § H.3 defect verbatim,
  // in the function written to close it. Every fixture missed it because
  // `footprintForLayout` builds a room centred on the origin by construction.
  const home = placeNewPart(cat, shape, dimMM, room, existing, undefined);
  const hx = home.pos[0];
  const hz = home.pos[2];

  // Sized by the piece, so a nightstand takes small steps and a wardrobe large ones —
  // a fixed step would either overlap beds or scatter lamps across the room.
  const step = Math.hypot(dimMM[0], dimMM[1]) / 1000 + SPAWN_GAP;
  for (let ring = 1; ring <= SPAWN_RINGS; ring++) {
    const r = ring * step;
    const n = ring * 6;
    for (let i = 0; i < n; i++) {
      // The half-ring twist stops successive rings sharing spokes, so a piece that
      // could not fit at due north does not try due north again one step further out.
      const a = ((i + ring / 2) / n) * Math.PI * 2;
      const aim: [number, number] = [hx + r * Math.cos(a), hz + r * Math.sin(a)];
      if (clear(aim)) return aim;
    }
  }
  return undefined;
}

/** Which pieces are in the way of `mover` standing at height `y` at all — the pair rule
 *  `collidesAt` applies before it compares footprints. A soft furnishing is in nobody's
 *  way and has nothing in its way, and two pieces at different heights stack rather
 *  than collide. Exported for the arrow key's magnet (`snapAhead`), which stops a press
 *  at a neighbour's edge only when the two could collide: a rug slides under a sofa and
 *  a lamp on a table passes over a stool, from the keyboard as with the mouse.
 *
 *  A predicate rather than a pair test because the mover's half is the same for every
 *  neighbour, and `collidesAt` asks it of every piece in the room, up to three times a
 *  frame during a drag. */
export function canCollideWith(
  mover: Pick<ScenePart, 'category' | 'shape'>,
  dimMM: [number, number, number],
  y: number,
): (o: ScenePart) => boolean {
  if (isSoftFurnishing(mover)) return () => false;
  // `pos[1]` is a BOTTOM for a floor-anchored part and a mesh CENTRE for every
  // other anchor, so the extent is `verticalExtent`'s answer and not `[y, y + h]`.
  // This function spelled the floor version out for both sides, which put a
  // television half its own height too high — and then skipped wall-mounted
  // obstacles entirely, which hid that rather than avoiding it and meant nothing in
  // the room could collide with a mounted TV or a floating shelf at all. A ceiling
  // fan was never skipped and was mis-measured the same way.
  const [myBottom, myTop] = verticalExtent(mover.category, mover.shape, dimMM, y);
  return (o) => {
    if (isSoftFurnishing(o)) return false;
    const [oyBottom, oyTop] = verticalExtent(o.category, o.shape, o.dimMM, o.pos[1]);
    // Vertical separation → no collision (stacking allowed).
    return !(myTop <= oyBottom + 0.005 || myBottom >= oyTop - 0.005);
  };
}

/** Y-aware collision. Used for placement clamping. Soft furnishings exempt.
 *  Allows stacking — if one part's vertical extent doesn't overlap the other's, no collision.
 *  This lets users put a lamp on a desk, monitor on a desk, etc.
 *
 *  "Soft" was "rug", and a curtain is not a rug: the exemption read `category === 'rug'`
 *  on both sides, so a nightstand could not be dragged in front of the curtains — in a
 *  room this app seeds that way. `isSoftFurnishing` is the shared answer, and
 *  `lib/clearance.ts`'s mounted-clash rule asks it the same question, so a pair the drag
 *  refuses is a pair the room report names.
 *
 *  **A tucked seat is not a collision** while it is less than `TUCKED_CLASH_SHARE`
 *  inside the surface it `tucksUnder` — the room report's own bar, so a chair the drag
 *  lets under its table is a chair Room check calls fine. That was § 17's open
 *  decision; the user decided it on 2026-09-30, after the drag had refused every lone
 *  chair pushed under its table while the report, the seeder and Suggest all tucked
 *  them. Gravity is untouched: a seat still never STANDS on the surface it tucks
 *  under (`findSupportDetailed`, § H.6.3), so it slides under and stays on the floor.
 *
 *  `ignore` names pieces whose overlap with the mover is not this call's to judge. Its
 *  one producer is `lib/drag-convoy.ts` — a set that already overlapped when it was
 *  picked up and is translating by one delta, so the overlap cannot change. It covers
 *  what the tuck rule does not: a pair already deeper than the bar, and pairs that are
 *  not seats at all. */
export function collidesAt(
  parts: ScenePart[],
  movingId: string,
  pos: [number, number, number],
  rot: number,
  dimMM: [number, number, number],
  ignore?: ReadonlySet<string>,
): boolean {
  const mover = parts.find((p) => p.id === movingId);
  if (!mover) return false;
  if (isSoftFurnishing(mover)) return false;
  const me = footFromPart(pos, rot, dimMM, mover.circle, mover.shape);
  const inTheWay = canCollideWith(mover, dimMM, pos[1]);
  const myTuck = tuckProfile({ ...mover, dimMM });
  for (const o of parts) {
    if (o.id === movingId) continue;
    if (ignore?.has(o.id)) continue;
    if (!inTheWay(o)) continue;

    // XZ overlap — exact separating-axis test, over the ROUND footprint where a
    // piece has one. The tiny negative pad lets flush side-by-side placement read
    // as touching, not colliding.
    const theirs = footFromPart(o.pos, o.rot, o.dimMM, o.circle, o.shape);
    if (!footOverlap(me, theirs, -TOUCH_M)) continue;
    // Building blocks join (`blocksJoin`) — judged at the CANDIDATE placement, so a block
    // dragged mostly inside another is refused like any other crash.
    if (blocksJoin({ shape: mover.shape, pos, rot, dimMM, circle: mover.circle }, o)) continue;
    // A seat pushed under the surface it tucks under, not yet past the room report's
    // tucked bar, is composition rather than a crash — the report's rule 2 asks the
    // same predicate against the same share, so the pair the drag lets through is the
    // pair Room check calls fine — and `tuckedAt`, so a chair pushed in back-first is
    // not a tuck. The mover's height is the CANDIDATE size, so a chair stretched taller
    // mid-drag is asked about the chair it is becoming.
    if (tuckedAt(myTuck, me, tuckProfile(o), theirs)) {
      const smaller = Math.min(footArea(me), footArea(theirs));
      if (smaller > 0 && footIntersectionArea(me, theirs) / smaller < TUCKED_CLASH_SHARE) continue;
    }
    return true;
  }
  return false;
}
