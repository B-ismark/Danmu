// Scene-side semantic colours — one home for the values the 3D layer and the
// panels that edit it must agree on.
//
// Why hex literals rather than CSS tokens: Three.js materials take a colour
// value, not a computed custom property, so the 3D layer cannot read
// `var(--accent)`. These are therefore deliberate duplicates of the tokens in
// app/globals.css and must be kept numerically in sync with them by hand —
// which is exactly why they live in ONE file instead of being re-declared in
// DynamicPart, Highlight, RoomShell, WallHandles and DragTag. Before this
// existed there were four different blues for two semantics, so "kept as-is"
// rendered in three different colours depending on which shape you selected.
//
// Related but separate: lib/themes.ts is the user-facing restyle palette (whole
// -room recolour presets). It is already centralised and owns different values
// on purpose — do not merge the two.

import type { Category, Shape } from './scene-spec';

export const SCENE = {
  /** selection highlight — matches --accent */
  accent: '#5F8A52',
  /** hover highlight. Amber, not the old construction blue: it has to read as
   *  clearly distinct from the moss selection without importing a cold CAD hue
   *  the brand does not use. Matches --accent-2. */
  accentHover: '#D99A2B',
  /** drag position collides or leaves the room — matches --danger */
  invalid: '#B4432F',
  /** the frosted slab under a selected or hovered piece — matches --paper. The
   *  base is glass, and the brand hue is only its rim: a slab tinted with the
   *  selection colour competes with the refused red slab, and the refusal has to
   *  be the only coloured slab in the room. */
  glass: '#FFFCF5',
  /** "kept as-is". Warm aubergine, matching --locked; replaced an institutional
   *  blue (#3A78C2 / #6E94C8 / #7AA4D2) that belonged to no part of the brand. */
  locked: '#7A4B63',
  /** lighter aubergine for tinting a locked part's own material */
  lockedTint: '#9B7488',
  /** default wall paint before the user picks one */
  wall: '#ECE9E1',
  floor: '#D8C9B4',
  ceiling: '#F5F1E8',
} as const;

// ─── Furniture detail ───────────────────────────────────────────────────────
// The parts of a piece that are NOT its body: legs, brackets, hardware, and the
// outline every Box draws. They are deliberately absent from `BY_SHAPE` — these
// are not recolourable, because repainting a sofa should not repaint its feet,
// and the Inspector's "Default for this piece" swatch must keep showing the body.
//
// They are here anyway, for the reason the rest of this file exists: each was a
// literal repeated across several renderers, so it was several values pretending
// to be one, and the one that drifts is never the one you are looking at.
export const DETAIL = {
  /** The outline every `Box` draws, at whatever `edgeOpacity` the caller asks for.
   *  `components/three/Box.tsx` is its only writer — it lives out here so that a
   *  renderer wanting a different edge has to change the edge, not invent one. */
  edge: '#3A352E',
  /** Dark walnut — table legs, chair frames, a mirror's surround. */
  darkWood: '#3A2818',
  /** Near-black hardware — castors, brackets, a monitor's stem. */
  hardware: '#222222',
  /** Pale beech — a clothes rail's hangers. */
  lightWood: '#C9B79C',
  /** Brushed steel — a fridge's handles. */
  steel: '#B9BCC0',
  /** Cream bed linen — pillows and the sheet turned back over the duvet. A bed's linen
   *  stays this whatever colour the frame is, as real beds' does. */
  linen: '#F0ECE3',
  /** A mattress's ticking — the bed's secondary surface, so it still follows a recolour. */
  mattress: '#E8D5B0',
  /** Antique brass — a curtain's rod and finials. */
  brass: '#8A6D44',
  /** A book's page block, the cream showing along its head and fore-edge. */
  pages: '#EDE4CF',
  /** Gilt — the bands tooled across some book spines. */
  gilt: '#B8954A',
  /** The black of the other bands on a book spine. */
  bookBand: '#1E1B18',
  /** A trainer's midsole, the pale band between its upper and the ground. */
  midsole: '#ECE6DA',
  /** A trainer's laces. */
  lace: '#F4F1EA',
  /** The dark inside of a shoe, at the floor of its opening. */
  lining: '#2A2420',
  /** An appliance's smoked glass — a microwave's window, a washing machine's porthole. */
  glass: '#15181C',
  /** A dark readout panel; it carries a faint glow of `led`. */
  display: '#202226',
  /** A status light. */
  led: '#7FD3A0',
  /** A water dispenser's bottle, drawn translucent. */
  water: '#BCD6E6',
  /** A dispenser's hot and cold taps — the two colours every one of them uses. */
  tapHot: '#C0392B',
  tapCold: '#2B6FD4',
  /** A television's panel when it is off — near-black glass… */
  screen: '#10141C',
  /** …with the faint blue a switched-off panel still throws back at the room. */
  screenGlow: '#1C2E48',
  /** A lit bulb's glass and the warm light it gives off — every lamp in the catalogue. */
  bulb: '#FFE4A0',
  bulbGlow: '#FFD060',
  /** A flush ceiling light's opal diffuser — milky white plastic. It glows in the colour
   *  of the fitting's own light (`hexFromKelvin`), so it carries no glow colour here. */
  opal: '#FBFAF6',
  /** A table lamp's glazed body: a soft sage, the accent family's quiet end, so a
   *  linen shade over it reads as two materials rather than one painted object. */
  ceramicGlaze: '#AEB9A4',
  /** A dining chair's seat pad: an oat linen, so the pad and the frame it sits in read as
   *  cloth on wood. The frame takes the chair's colour; the pad keeps this, as a real
   *  chair's upholstery does when the frame is stained. */
  upholstery: '#CBBCA2',
  /** A mirror's silvered glass: a cool grey with a gentle gloss, not a chrome plate. */
  mirror: '#CDD7DF',
  /** A window's panes: a pale sky tint, drawn translucent. It was a literal in the
   *  renderer. */
  windowGlass: '#BFD9EC',
  /** A print's mat, the cream card between the frame and the picture. */
  mat: '#F2EEE6',
  /** A print's three colour fields, floated on the user's colour as its ground: the
   *  terracotta, an ochre, and a dusk blue. */
  artWarm: '#E2613A',
  artOchre: '#D4A24C',
  artCool: '#5C8DC2',
} as const;

// ─── Decor accents ──────────────────────────────────────────────────────────
// The small things `components/three/Dressing.tsx` scatters on a surface. Unlike
// DETAIL these ARE the object's whole body colour — but one drawn at random per
// item from a set, which is the one thing a single per-shape default cannot say.
export const DECOR = {
  /** Book spines. Two lists once: `Dressing`'s stack of six and
   *  `BookshelfGeo`'s row of eight, so the books ON a shelf and the books
   *  BESIDE it were different books. */
  book: ['#7A2A2A', '#2A4A7A', '#5D3820', '#A88A4A', '#3A5A3A', '#6A3A6A', '#8A6A2A', '#3A6A6A', '#E6DCC6', '#1F2326', '#C2683F', '#9DB0A0', '#D9B44A', '#4A5A78'],
  pot: ['#B5774D', '#C9B79C', '#3E5A52', '#8A8A86'],
  vase: ['#D9CFC0', '#6E8C84', '#B5734D', '#2E2A26'],
  pillow: ['#C9A98E', '#8FA98C', '#C57B53', '#3F5670', '#D6C7AE'],
  /** Shoes on a shoe rack — leather, canvas, a white trainer. */
  shoe: ['#2E2A26', '#6B4A32', '#F2EFE8', '#3F5670', '#8A6A4A', '#B5734D'],
  /** A shoe's sole, one per shoe tone above, so a white trainer gets a gum sole. */
  sole: ['#1E1B18', '#2E2A26', '#D9CFC0', '#E8E4DC', '#4A3B2E', '#3A3530'],
  /** Clothes on a rail — the palette's own warm neutrals with a couple of accents. */
  garment: ['#E8E0CB', '#3F5670', '#C57B53', '#8FA98C', '#2E2A26', '#D6C7AE', '#A88A6E', '#6E8C84'],
} as const;

// ─── Exported-artifact palette ──────────────────────────────────────────────
// lib/plan-export.ts draws to a <canvas>, which cannot read a custom property
// either — so it reads these rather than carrying its own hex set. It used to
// carry sixteen literals including #3E8FD8, the cold CAD blue this file records
// as deliberately removed from the brand.
//
// LIGHT ONLY, on purpose, and night mode does not reach it. The on-screen plan
// (`components/studio/PlanView.tsx`) is drawn with CSS tokens and themes with the
// app; the PNG is a document — saved, printed, sent to someone whose screen is in a
// different mode — and a sheet of dark paper prints as a block of toner. So it is
// always on light paper, whatever the studio looked like when Export was pressed.
export const PLAN = {
  /** page — matches --paper */
  paper: '#FFFCF5',
  /** the floor inside the footprint */
  floor: '#FFFFFF',
  /** titles, wall stroke, badge numerals — matches --ink */
  ink: '#262A20',
  /** secondary type (scale bar, dimension labels) — matches --ink-2 */
  ink2: '#4E4D3F',
  /** dimension lines + ticks — matches --hairline-strong, flattened to opaque */
  rule: '#AEAFA6',
  /** furniture outline */
  outline: '#3A3A36',
  /** furniture fill when the piece has no colour of its own, and the legend
   *  index — moss, matching --accent, NOT the retired CAD blue. */
  accent: SCENE.accent,
} as const;

// ─── Default body colour ────────────────────────────────────────────────────
// The albedo a part renders with when the user has not recoloured it. Keyed by
// SHAPE first (a dining chair and an office chair are both `chair` but do not
// look alike), with a per-CATEGORY fallback for the generic primitives.
//
// This has to be the SAME table the renderer uses, because the Inspector shows
// it as a swatch labelled "Default for this piece". It previously was not: the
// lookup was keyed on material-group names ('seating', 'soft', 'screen'…) while
// every caller passed a Category ('sofa', 'tv', 'chair'…), so eighteen of the
// twenty-two categories fell through to one tan default and the swatch showed a
// colour the furniture was not. The parameter was typed `string`, so nothing
// caught it. Both maps below are exhaustive `Record`s over their union — adding
// a shape or a category now fails the build until it has a colour.

const BY_SHAPE: Record<Shape, string> = {
  // seating
  sofa: '#C9A98E',
  'chair-dining': '#5D3820',
  'chair-office': '#3A3A3A',
  'chair-armchair': '#E8C7AE',
  ottoman: '#A88A6E',
  // beds
  'bed-single': '#6F4F35',
  'bed-double': '#6F4F35',
  // tables / desks
  'desk-standard': '#5D3820',
  'desk-l': '#5D3820',
  'coffee-table': '#5D3820',
  'side-table': '#9A7848',
  nightstand: '#5D3820',
  // storage
  wardrobe: '#E8B833',
  closet: '#E8B833',
  bookshelf: '#9A7848',
  'shoe-rack': '#8A6A45',
  // black-iron pipe, the one in the reference photo
  'clothes-rack': '#2B2B2E',
  // lighting
  'lamp-floor': '#E8E0CB',
  'lamp-table': '#E8E0CB',
  'lamp-ceiling': '#F2F1EB',
  // wall-hung
  mirror: '#5D3820',
  'mirror-oval': '#5D3820',
  painting: '#A88A6E',
  'ac-unit': '#F2F1EB',
  window: '#F4F1EA',
  door: '#5D3820',
  curtain: '#D4CDB8',
  // screens
  tv: '#0D0D0F',
  monitor: '#1E1E22',
  laptop: '#3A3D42',
  // soft goods / greenery
  rug: '#C8A88A',
  plant: '#B07555',
  // appliances
  fridge: '#E8E5DB',
  fan: '#C9A98E',
  soundbar: '#2B2B2E',
  radiator: '#ECEAE3',
  'air-purifier': '#EDEDEA',
  'washing-machine': '#EFEFEC',
  microwave: '#3A3A3D',
  'water-dispenser': '#EDEDEA',
  // Hand-synced to app/globals.css like everything else here; tests/color-tokens
  // reads the stylesheet rather than a literal.
  'fan-standing': '#E8E4DC',
  'chest-freezer': '#EDEDEA',
  'tv-console': '#8A6B44',
  stool: '#8A5A2B',
  // building blocks — warm timber and soft cloth, the tones the rest of the casework wears.
  // The aluminium, the glass and the lock are `DETAIL`'s, not these: a recolour reaches the
  // body and the hardware keeps its own metal.
  worktop: '#B58B5A',
  screen: '#B9B3A3',
  'drawer-unit': '#9A7848',
  'open-shelf': '#C9A877',
  'door-cabinet': '#8A6B44',
  'slat-panel': '#A8825A',
  'seat-pad': '#8F9A82',
  // A made piece's blocks carry their own tones; this is only the swatch it starts from.
  made: '#B58B5A',
  // generic primitives — resolved by category instead (see defaultBodyColor)
  box: '#C9A98E',
  cylinder: '#C9A98E',
  plane: '#C9A98E',
};

/** Generic primitives ('box' / 'cylinder' / 'plane') carry no look of their own,
 *  so they take the colour of their category's canonical shape — a low-confidence
 *  detection labelled "bed" reads as a bed rather than as anonymous tan. */
const BY_CATEGORY: Record<Category, string> = {
  sofa: BY_SHAPE.sofa,
  tv: BY_SHAPE.tv,
  chair: BY_SHAPE['chair-dining'],
  table: BY_SHAPE['coffee-table'],
  desk: BY_SHAPE['desk-standard'],
  lamp: BY_SHAPE['lamp-floor'],
  plant: BY_SHAPE.plant,
  shelf: BY_SHAPE.bookshelf,
  rug: BY_SHAPE.rug,
  bed: BY_SHAPE['bed-single'],
  monitor: BY_SHAPE.monitor,
  fan: BY_SHAPE.fan,
  fridge: BY_SHAPE.fridge,
  wardrobe: BY_SHAPE.wardrobe,
  curtain: BY_SHAPE.curtain,
  mirror: BY_SHAPE.mirror,
  painting: BY_SHAPE.painting,
  nightstand: BY_SHAPE.nightstand,
  ottoman: BY_SHAPE.ottoman,
  ac: BY_SHAPE['ac-unit'],
  door: BY_SHAPE.door,
  other: '#C9A98E',
};

const GENERIC = new Set<Shape>(['box', 'cylinder', 'plane']);

/** The albedo this part renders with when it has no `color` of its own. Both
 *  arguments are required — the shape is what actually decides the look, and
 *  passing the category alone is the bug this signature exists to prevent. */
export function defaultBodyColor(category: Category, shape: Shape): string {
  if (GENERIC.has(shape)) return BY_CATEGORY[category] ?? BY_SHAPE[shape];
  return BY_SHAPE[shape] ?? BY_CATEGORY[category] ?? BY_CATEGORY.other;
}

/** Default wall paint. Kept as its own export because a wall is not a part and
 *  has no shape. */
export function wallColor(): string {
  return SCENE.wall;
}
