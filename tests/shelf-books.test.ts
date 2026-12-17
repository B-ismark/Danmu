import { describe, it, expect } from 'vitest';
import { bookParts, partBounds, shelfBooks, bookFrontLimit, COVER, SQUARE, type ShelfBook } from '../lib/shelf-books';
import { moduleCount, moduleRangeFor } from '../lib/scene-spec';
import { dimRangeFor } from '../lib/dimension-ranges';

const E = 1e-9;
const bookBounds = (b: ShelfBook) => {
  const all = bookParts(b).map(partBounds);
  return {
    min: [0, 1, 2].map((i) => Math.min(...all.map((p) => p.min[i]))),
    max: [0, 1, 2].map((i) => Math.max(...all.map((p) => p.max[i]))),
  };
};

describe('shelfBooks — every part of every book stands inside its bay', () => {
  const { min, max } = dimRangeFor('shelf', 'bookshelf');
  const SHELF = moduleRangeFor('bookshelf')!;
  const mid = (i: number) => (min[i] + max[i]) / 2;
  const ws = [min[0], mid(0), max[0]];
  const ds = [min[1], mid(1), max[1]];
  const hs = [min[2], mid(2), max[2]];
  for (const wMM of ws) for (const dMM of ds) for (const hMM of hs) for (const id of ['shelf-x', 'shelf-y', 'shelf-z']) {
    it(`${id} ${wMM}×${dMM}×${hMM}`, () => {
      const [w, d, h] = [wMM / 1000, dMM / 1000, hMM / 1000];
      const bays = moduleCount(h, SHELF);
      const gap = h / bays;
      const books = shelfBooks(id, [w, d, h], bays, 8);
      expect(books.length).toBeGreaterThan(0);
      const rows = new Map<number, ReturnType<typeof bookBounds>[]>();
      for (const b of books) {
        const bb = bookBounds(b);
        const row = Math.floor((bb.min[1] - 0.018) / gap + 1e-6);
        // on its shelf board, and clear of the next one up
        expect(bb.min[1]).toBeGreaterThanOrEqual(row * gap + 0.018 - E);
        // under the next board up, or under the top board on the top row
        expect(bb.max[1]).toBeLessThan(Math.min((row + 1) * gap, h - 0.018));
        // clear of the back panel, behind the shelf's front edge
        expect(bb.min[2]).toBeGreaterThanOrEqual(-d / 2 + 0.014 - E);
        expect(bb.max[2]).toBeLessThanOrEqual(bookFrontLimit(d) + E);
        // between the carcass sides
        expect(Math.max(-bb.min[0], bb.max[0])).toBeLessThan(w / 2 - 0.018);
        expect(b.colour).toBeGreaterThanOrEqual(0);
        expect(b.colour).toBeLessThan(8);
        expect(Math.abs(b.light)).toBeLessThanOrEqual(6);
        // a standing or lying book rests ON the board or on the book below, not above it
        if (b.pose !== 'lie') expect(bb.min[1]).toBeCloseTo(row * gap + 0.018, 9);
        rows.set(row, [...(rows.get(row) ?? []), bb]);
      }
      // no two books in a row occupy the same space, or even touch: a shared face flickers
      for (const list of rows.values()) {
        for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
          const a = list[i];
          const c = list[j];
          const overlap = [0, 1, 2].every((k) => a.min[k] < c.max[k] + 0.0004 && c.min[k] < a.max[k] + 0.0004);
          expect(overlap).toBe(false);
        }
      }
    });
  }
});

describe('shelfBooks — a lived-in shelf, seeded per shelf', () => {
  const dim: [number, number, number] = [0.9, 0.3, 1.8];
  it('two shelves differ, one shelf repeats itself', () => {
    const a = shelfBooks('a', dim, 5, 8);
    expect(shelfBooks('a', dim, 5, 8)).toEqual(a);
    const b = shelfBooks('b', dim, 5, 8);
    expect(a.map((x) => x.colour)).not.toEqual(b.map((x) => x.colour));
  });
  it('thickness, height, depth and fronts are not all one value', () => {
    const books = shelfBooks('a', dim, 5, 8).filter((b) => b.pose === 'stand');
    expect(new Set(books.map((x) => x.dims[0].toFixed(4))).size).toBeGreaterThan(10);
    expect(new Set(books.map((x) => x.dims[1].toFixed(4))).size).toBeGreaterThan(10);
    expect(new Set(books.map((x) => x.dims[2].toFixed(4))).size).toBeGreaterThan(10);
    expect(new Set(books.map((x) => (x.pos[2] + x.dims[2] / 2).toFixed(4))).size).toBeGreaterThan(10);
  });
  it('across shelves, rows end in leaning books and in stacks, on both sides, and some spines carry bands', () => {
    const all = Array.from({ length: 12 }, (_, i) => shelfBooks(`s${i}`, dim, 5, 8)).flat();
    const lean = all.filter((b) => b.pose === 'lean');
    const lie = all.filter((b) => b.pose === 'lie');
    expect(lean.length).toBeGreaterThan(5);
    expect(lie.length).toBeGreaterThan(5);
    expect(lean.some((b) => b.roll > 0) && lean.some((b) => b.roll < 0)).toBe(true);
    expect(lie.some((b) => b.pagesOut)).toBe(true);
    expect(all.filter((b) => b.bands > 0).length / all.length).toBeGreaterThan(0.3);
    expect(all.some((b) => b.gilt && b.bands > 0) && all.some((b) => !b.gilt && b.bands > 0)).toBe(true);
    // a row is not packed wall to wall: there is air at its end
    for (let i = 0; i < 12; i++) {
      const row0 = shelfBooks(`s${i}`, dim, 5, 8).filter((b) => b.pos[1] < 1.8 / 5);
      const span = Math.max(...row0.map((b) => bookBounds(b).max[0])) - Math.min(...row0.map((b) => bookBounds(b).min[0]));
      expect(span).toBeLessThan(0.9 - 0.08 - 0.02);
    }
  });
  it('a leaning book rests its top corner on its neighbour, below that neighbour\'s top', () => {
    for (let i = 0; i < 20; i++) {
      const books = shelfBooks(`L${i}`, dim, 5, 8);
      for (const lean of books.filter((b) => b.pose === 'lean')) {
        const lb = bookBounds(lean);
        const row = books.filter((b) => b.pose === 'stand' && Math.abs(bookBounds(b).min[1] - lb.min[1]) < 1e-6);
        const side = Math.sign(lean.roll); // + leans toward -x
        const n = side > 0
          ? row.reduce((m, b) => (b.pos[0] < lean.pos[0] && b.pos[0] > m.pos[0] ? b : m), { pos: [-Infinity] } as unknown as ShelfBook)
          : row.reduce((m, b) => (b.pos[0] > lean.pos[0] && b.pos[0] < m.pos[0] ? b : m), { pos: [Infinity] } as unknown as ShelfBook);
        const nb = bookBounds(n);
        const gapX = side > 0 ? lb.min[0] - nb.max[0] : nb.min[0] - lb.max[0];
        expect(gapX).toBeGreaterThan(0);
        expect(gapX).toBeLessThan(0.003);
        expect(lb.max[1]).toBeLessThan(nb.max[1]);
        expect(Math.abs(lean.roll)).toBeGreaterThan(0.15);
      }
    }
  });
});

describe('bookParts — boards, spine, pages set back, bands proud of the spine', () => {
  const base: ShelfBook = { pos: [0, 0.2, 0], dims: [0.03, 0.22, 0.16], pose: 'stand', roll: 0, pagesOut: false, colour: 0, light: 0, bands: 2, gilt: true };
  it('a standing book: pages shy of the head, tail and fore-edge, spine at the front', () => {
    const parts = bookParts(base);
    const pages = parts.find((p) => p.kind === 'pages')!;
    const pb = partBounds(pages);
    expect(pb.max[1]).toBeCloseTo(0.2 + 0.11 - SQUARE, 9);
    expect(pb.min[1]).toBeCloseTo(0.2 - 0.11 + SQUARE, 9);
    expect(pb.min[2]).toBeCloseTo(-0.08 + SQUARE, 9);
    expect(pb.max[2]).toBeCloseTo(0.08 - COVER, 9);
    expect(pb.max[0]).toBeLessThan(0.015 - COVER);
    const covers = parts.filter((p) => p.kind === 'cover');
    expect(covers).toHaveLength(3);
    const bands = parts.filter((p) => p.kind === 'band').map(partBounds);
    expect(bands).toHaveLength(2);
    for (const b of bands) expect(b.min[2]).toBeCloseTo(0.08, 9);
  });
  it('turned pages-out, the spine and bands go to the back', () => {
    const parts = bookParts({ ...base, pagesOut: true });
    for (const b of parts.filter((p) => p.kind === 'band').map(partBounds)) expect(b.max[2]).toBeCloseTo(-0.08, 9);
    expect(partBounds(parts.find((p) => p.kind === 'pages')!).max[2]).toBeCloseTo(0.08 - SQUARE, 9);
  });
  it('lying, the height runs along x and the thickness up y', () => {
    const lie = bookParts({ ...base, pose: 'lie', bands: 0 });
    const all = lie.map(partBounds);
    expect(Math.max(...all.map((b) => b.max[0])) - Math.min(...all.map((b) => b.min[0]))).toBeCloseTo(0.22, 9);
    expect(Math.max(...all.map((b) => b.max[1])) - Math.min(...all.map((b) => b.min[1]))).toBeCloseTo(0.03, 9);
  });
  it('leaning, every part turns with the book about its centre', () => {
    const roll = 0.3;
    const lean = bookParts({ ...base, pose: 'lean', roll, bands: 0 });
    for (const p of lean) expect(p.rot).toEqual([0, 0, roll]);
    const board = lean[1]; // the +thickness board
    expect(board.pos[0]).toBeCloseTo((0.015 - COVER / 2) * Math.cos(roll), 9);
    expect(board.pos[1]).toBeCloseTo(0.2 + (0.015 - COVER / 2) * Math.sin(roll), 9);
  });
  it('one band sits near the head; none, none', () => {
    expect(bookParts({ ...base, bands: 1 }).filter((p) => p.kind === 'band').map((p) => p.pos[1] > 0.2)).toEqual([true]);
    expect(bookParts({ ...base, bands: 0 }).some((p) => p.kind === 'band')).toBe(false);
  });
});
