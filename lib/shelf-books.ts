// The books on a bookshelf, laid out per shelf. Here rather than in the renderer for the
// reason `fanBlade` gives in CLAUDE.md rule 2: a number inside a TSX renderer is a number
// no test can reach, and these numbers decide whether a book stands inside its shelf.
//
// Seeded per shelf (the caller passes the room-salted id), so two bookshelves do not hold
// the same books in the same order. A row is what a lived-in shelf looks like rather than
// a ruled line of identical slabs: books of different thickness, height and depth, some
// space left at the end, and at one end either a book leaning on its neighbour or a short
// stack lying flat, with the occasional book in that stack turned page-edge out.
//
// Each book is drawn as the parts a real one has (`bookParts`): two boards and a spine in
// its cover colour, a cream page block set back from the boards' edges so the pages show
// along the top and the fore-edge, and on some spines a band or two of gilt or black.

import { signed } from './vary';

export type BookPose = 'stand' | 'lean' | 'lie';

export type ShelfBook = {
  /** Centre of the book. */
  pos: [number, number, number];
  /** The book's own thickness, height and depth (spine to fore-edge), whatever its pose. */
  dims: [number, number, number];
  pose: BookPose;
  /** A leaning book's turn about the shelf's Z axis, radians; 0 otherwise. */
  roll: number;
  /** The fore-edge (the pages) faces the room instead of the spine. */
  pagesOut: boolean;
  /** Index into the caller's book palette. */
  colour: number;
  /** Lightness offset, in `shade`'s percent. */
  light: number;
  /** Bands across the spine: 0, 1 (near the head) or 2 (head and tail). */
  bands: 0 | 1 | 2;
  /** Bands in gilt rather than black. */
  gilt: boolean;
};

export type BookPartKind = 'cover' | 'pages' | 'band';
export type BookPart = {
  kind: BookPartKind;
  pos: [number, number, number];
  size: [number, number, number];
  rot?: [number, number, number];
};

/** Clear air kept between a book's back and the shelf's back panel (12 mm thick at the
 *  carcass's back face), so the two never share a plane. */
const BACK_CLEAR = 0.014;
/** The carcass sides are 18 mm; books stand within 40 mm of side room in total. */
const SIDE_ROOM = 0.08;
/** A shelf board's thickness: books stand on `row * gap + BOARD`. */
const BOARD = 0.018;
/** Air between neighbouring books, so no two share a face. */
const BETWEEN = 0.0015;
/** A cover board's thickness, and how far the boards stand proud of the pages. */
export const COVER = 0.0025;
export const SQUARE = 0.003;
/** How far a spine band stands proud of the spine. */
export const BAND_PROUD = 0.0012;

const unit = (id: string, salt: string) => (signed(id, salt) + 1) / 2;

/** The shelf's front limit for a book's frontmost part (bands included). */
export function bookFrontLimit(d: number): number {
  return d * 0.34;
}

export function shelfBooks(id: string, dimM: readonly [number, number, number], bays: number, palette: number): ShelfBook[] {
  const [w, d, h] = dimM;
  const gap = h / bays;
  const usable = w - SIDE_ROOM;
  const frontZ = bookFrontLimit(d) - BAND_PROUD;
  const backLimit = -d / 2 + BACK_CLEAR;
  // tallest a book may be and still clear the board above with a hand's gap
  const maxH = Math.max(0.08, gap - BOARD - 0.03);
  const out: ShelfBook[] = [];
  for (let row = 0; row < bays; row++) {
    const floor = row * gap + BOARD;
    const r = `${row}`;
    const row_: ShelfBook[] = [];
    const L = -usable / 2;
    const R = usable / 2;
    const end = unit(id, `end${r}`);
    const stack = end < 0.35;
    const lean = end >= 0.35 && end < 0.75;
    const pick = (salt: string, extra = 0): Pick<ShelfBook, 'colour' | 'light' | 'bands' | 'gilt'> => {
      const b = unit(id, `b${salt}`);
      return {
        colour: Math.floor(unit(id, `c${salt}`) * palette) % palette,
        light: 6 * signed(id, `l${salt}`) + extra,
        bands: b < 0.4 ? 0 : b < 0.65 ? 1 : 2,
        gilt: unit(id, `g${salt}`) < 0.6,
      };
    };
    const depthAt = (front: number, salt: string) => Math.min(front - backLimit - BAND_PROUD, d * (0.58 + 0.08 * signed(id, `d${salt}`)));

    let x = L;
    if (stack) {
      // A short stack lying flat at the row's start: two to four books, the biggest at the
      // bottom, each nudged a little off the one below.
      const n = 2 + Math.floor(unit(id, `n${r}`) * 3);
      const longest = Math.min(0.24, usable * 0.38, 0.16 + 0.08 * unit(id, `sl${r}`));
      let y = floor;
      for (let k = 0; k < n; k++) {
        const s = `${r}s${k}`;
        const length = longest * (1 - 0.07 * k) * (0.96 + 0.04 * signed(id, `sh${s}`));
        const t = 0.018 + 0.016 * unit(id, `st${s}`);
        if (y + t > floor + maxH) break;
        const front = frontZ - 0.008 * unit(id, `sz${s}`);
        const bd = depthAt(front, s);
        const slack = (longest - length) / 2;
        const cx = L + longest / 2 + slack * signed(id, `sx${s}`);
        row_.push({ pos: [cx, y + t / 2, front - bd / 2], dims: [t, length, bd], pose: 'lie', roll: 0, pagesOut: unit(id, `po${s}`) < 0.35, ...pick(s) });
        y += t + 0.0005;
      }
      x = L + longest + 0.012 + 0.02 * unit(id, `sg${r}`);
    }

    // Standing books, left to right, leaving some of the row empty at the end — room for
    // the leaning book if there is one.
    const reserve = lean ? 0.08 : 0;
    const stopAt = R - reserve - usable * (0.03 + 0.14 * unit(id, `e${r}`));
    for (let j = 0; ; j++) {
      const s = `${r}:${j}`;
      const t = 0.016 + 0.034 * unit(id, `t${s}`) ** 1.6;
      if (x + t > stopAt) break;
      const tall = unit(id, `tt${s}`) < 0.08;
      const bh = Math.min(maxH, tall ? 0.27 + 0.03 * unit(id, `h${s}`) : 0.215 + 0.04 * signed(id, `h${s}`));
      const front = frontZ - 0.006 * (1 + signed(id, `z${s}`));
      const bd = depthAt(front, s);
      row_.push({ pos: [x + t / 2, floor + bh / 2, front - bd / 2], dims: [t, bh, bd], pose: 'stand', roll: 0, pagesOut: unit(id, `po${s}`) < 0.03, ...pick(s) });
      x += t + BETWEEN;
      // now and then a book's worth of space, as if one were out being read
      if (unit(id, `gap${s}`) < 0.05) x += 0.02 + 0.02 * unit(id, `gw${s}`);
    }

    const last = [...row_].reverse().find((b) => b.pose === 'stand');
    if (lean && last) {
      // A book leaning on the last one standing: its top corner rests on its neighbour's
      // side, below that neighbour's top, and its foot stays on the board.
      const s = `${r}lean`;
      const theta = 0.2 + 0.14 * unit(id, `a${s}`);
      const t = 0.02 + 0.02 * unit(id, `t${s}`);
      const bh = Math.min(last.dims[1] - 0.01, 0.17 + 0.05 * unit(id, `h${s}`));
      const lastRight = last.pos[0] + last.dims[0] / 2;
      const halfX = (t / 2) * Math.cos(theta) + (bh / 2) * Math.sin(theta);
      const cx = lastRight + BETWEEN + halfX;
      if (bh > 0.08 && cx + halfX <= R) {
        const front = frontZ - 0.004 * unit(id, `z${s}`);
        const bd = depthAt(front, s);
        const cy = floor + (t / 2) * Math.sin(theta) + (bh / 2) * Math.cos(theta);
        row_.push({ pos: [cx, cy, front - bd / 2], dims: [t, bh, bd], pose: 'lean', roll: theta, pagesOut: false, ...pick(s) });
      }
    }

    // Half the rows run the other way, so the stack and the lean are not always on the
    // same side.
    const flip = unit(id, `f${r}`) < 0.5;
    for (const b of row_) out.push(flip ? { ...b, pos: [-b.pos[0], b.pos[1], b.pos[2]], roll: -b.roll } : b);
  }
  return out;
}

/** The parts of one book, in the shelf's frame: its boards and spine (`cover`), its page
 *  block, and its spine bands. A book's own frame is thickness × height × depth with the
 *  spine at +depth; `pose` maps that onto the shelf. */
export function bookParts(b: ShelfBook): BookPart[] {
  const [t, h, d] = b.dims;
  // [a (thickness), b (height), c (depth, spine +)] offsets and sizes in the book's frame
  const local: { kind: BookPartKind; o: [number, number, number]; s: [number, number, number] }[] = [
    { kind: 'cover', o: [-(t / 2 - COVER / 2), 0, 0], s: [COVER, h, d] },
    { kind: 'cover', o: [t / 2 - COVER / 2, 0, 0], s: [COVER, h, d] },
    { kind: 'cover', o: [0, 0, d / 2 - COVER / 2], s: [t - 2 * COVER, h, COVER] },
    // the page block sits between the boards, shy of them by a hair so no face is shared,
    // and short of their edges by `SQUARE` at the head, the tail and the fore-edge
    { kind: 'pages', o: [0, 0, (SQUARE - COVER) / 2], s: [t - 2 * COVER - 0.0008, h - 2 * SQUARE, d - COVER - SQUARE] },
  ];
  const bandAt = b.bands === 0 ? [] : b.bands === 1 ? [h / 2 - 0.022] : [h / 2 - 0.022, -(h / 2 - 0.022)];
  for (const y of bandAt) local.push({ kind: 'band', o: [0, y, d / 2 + BAND_PROUD / 2], s: [t - 0.001, Math.min(0.005, h * 0.03), BAND_PROUD] });

  const dir = b.pagesOut ? -1 : 1;
  return local.map(({ kind, o, s }) => {
    const [oa, ob, oc] = o;
    if (b.pose === 'lie') {
      return { kind, pos: [b.pos[0] + ob, b.pos[1] + oa, b.pos[2] + dir * oc], size: [s[1], s[0], s[2]] };
    }
    if (b.pose === 'lean') {
      const c = Math.cos(b.roll);
      const sn = Math.sin(b.roll);
      return { kind, pos: [b.pos[0] + oa * c - ob * sn, b.pos[1] + oa * sn + ob * c, b.pos[2] + dir * oc], size: s, rot: [0, 0, b.roll] };
    }
    return { kind, pos: [b.pos[0] + oa, b.pos[1] + ob, b.pos[2] + dir * oc], size: s };
  });
}

/** The axis-aligned box a part fills in the shelf's frame (a leaning part's turned corners
 *  included). */
export function partBounds(p: BookPart): { min: [number, number, number]; max: [number, number, number] } {
  const roll = p.rot?.[2] ?? 0;
  const hx = (p.size[0] / 2) * Math.abs(Math.cos(roll)) + (p.size[1] / 2) * Math.abs(Math.sin(roll));
  const hy = (p.size[0] / 2) * Math.abs(Math.sin(roll)) + (p.size[1] / 2) * Math.abs(Math.cos(roll));
  const hz = p.size[2] / 2;
  return {
    min: [p.pos[0] - hx, p.pos[1] - hy, p.pos[2] - hz],
    max: [p.pos[0] + hx, p.pos[1] + hy, p.pos[2] + hz],
  };
}
