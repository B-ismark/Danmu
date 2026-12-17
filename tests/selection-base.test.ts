import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { ShapeUtils } from 'three';
import { BASE_LIFT, BASE_THICKNESS, selectionBase, selectionShapes } from '@/lib/selection-base';

// The translucent base under a selected piece. It is a cue about THIS piece, so it
// has to sit against the surface the piece is fixed to and show round every edge
// of it — never float, never hide behind it entirely, never swallow a neighbour.

describe('the selection base', () => {
  it('lies on the floor under a floor piece, a margin past its footprint on every side', () => {
    const sofa = selectionBase('floor', [2000, 900, 850]);
    expect(sofa.plane).toBe('floor');
    expect(sofa.at).toBe(BASE_LIFT);
    expect(sofa.size[0]).toBeCloseTo(2 + 2 * sofa.margin, 9);
    expect(sofa.size[1]).toBeCloseTo(0.9 + 2 * sofa.margin, 9);
    expect(sofa.margin).toBeGreaterThan(0);
    // A slab, not a box round it: well under the piece's own height.
    expect(sofa.thickness).toBe(BASE_THICKNESS);
    expect(sofa.at + sofa.thickness).toBeLessThan(0.85 / 10);
  });

  it('stands against the plaster behind a wall piece, sized by width and height', () => {
    const tv = selectionBase('wall-mid', [1200, 60, 700]);
    expect(tv.plane).toBe('wall');
    // Just in front of the piece's back face, never in its plane: the two coplanar
    // striped a selected TV seen from behind its cut-away wall.
    expect(tv.at).toBeCloseTo(-0.03 + BASE_LIFT, 9);
    expect(tv.at).toBeGreaterThan(-0.03);
    expect(tv.size[0]).toBeCloseTo(1.2 + 2 * tv.margin, 9);
    expect(tv.size[1]).toBeCloseTo(0.7 + 2 * tv.margin, 9);
    for (const a of ['wall-high', 'wall-low', 'wall-floor'] as const) expect(selectionBase(a, [500, 40, 500]).plane).toBe('wall');
  });

  it('stays inside a wall or ceiling piece, never through the face you look at', () => {
    for (const [anchor, dim] of [
      ['wall-mid', [600, 15, 900]],
      ['wall-mid', [800, 30, 600]],
      ['wall-high', [1200, 80, 700]],
      ['ceiling', [300, 10, 12]],
      ['ceiling', [1000, 1000, 400]],
    ] as const) {
      const b = selectionBase(anchor, [...dim]);
      const half = (b.plane === 'wall' ? dim[1] : dim[2]) / 2000;
      const [near, far] = b.plane === 'wall' ? [b.at, b.at + b.thickness] : [b.at - b.thickness, b.at];
      expect(near).toBeGreaterThan(-half);
      expect(far).toBeLessThan(half);
      expect(b.thickness).toBeGreaterThan(0);
    }
    expect(selectionBase('wall-mid', [1200, 80, 700]).thickness).toBe(BASE_THICKNESS);
  });

  it('sits up against the slab over a ceiling piece', () => {
    const fan = selectionBase('ceiling', [1000, 1000, 400]);
    expect(fan.plane).toBe('ceiling');
    // The piece is centred on its origin, so its top is h/2 — and the base stops
    // just short of it, for the same reason as the wall's.
    expect(fan.at).toBeCloseTo(0.2 - BASE_LIFT, 9);
    expect(fan.at).toBeLessThan(0.2);
  });

  it('keeps its margin in proportion: visible on a vase, not a moat round a bed', () => {
    const vase = selectionBase('floor', [120, 120, 300]);
    const bed = selectionBase('floor', [1800, 2100, 500]);
    expect(vase.margin).toBeGreaterThanOrEqual(0.02);
    expect(vase.margin).toBeLessThan(0.12 / 2);
    expect(bed.margin).toBeLessThanOrEqual(0.06);
    expect(bed.margin).toBeGreaterThan(vase.margin);
  });

  it('rounds its corners without the rounding eating a narrow side', () => {
    // A 20 mm shelf is the case that bites: its base is 60 mm across, so a
    // fixed 50 mm corner would be wider than the whole short side.
    for (const dim of [[120, 120, 300], [2000, 60, 800], [600, 20, 20], [3000, 3000, 10]] as const) {
      const b = selectionBase('floor', [...dim]);
      expect(b.radius).toBeGreaterThan(0);
      expect(b.radius * 2).toBeLessThanOrEqual(Math.min(...b.size) + 1e-9);
    }
  });

  it('is a frame: hollow exactly where the piece stands, so it covers none of it', () => {
    for (const [anchor, dim] of [
      ['floor', [2000, 1400, 10]],
      ['floor', [2000, 900, 850]],
      ['wall-mid', [1200, 60, 700]],
      ['ceiling', [1000, 1000, 400]],
    ] as const) {
      const b = selectionBase(anchor, [...dim]);
      const hole = b.hole!;
      const [a, c] = b.plane === 'wall' ? [dim[0], dim[2]] : [dim[0], dim[1]];
      expect(hole[0]).toBeCloseTo(a / 1000, 9);
      expect(hole[1]).toBeCloseTo(c / 1000, 9);
      // what is drawn is the margin, and only the margin
      expect(b.size[0] - hole[0]).toBeCloseTo(2 * b.margin, 9);
      expect(b.size[1] - hole[1]).toBeCloseTo(2 * b.margin, 9);
      expect(b.holeRadius).toBeGreaterThanOrEqual(0);
      expect(b.holeRadius).toBeLessThanOrEqual(b.radius);
      expect(b.holeRadius * 2).toBeLessThanOrEqual(Math.min(...hole) + 1e-9);
    }
  });

  it('follows the outer corner in by the margin, as an offset outline would', () => {
    const vase = selectionBase('floor', [120, 120, 300]);
    expect(vase.holeRadius).toBeCloseTo(Math.max(0, vase.radius - vase.margin), 9);
  });

  it('never stands prouder than a flat piece: a rug wears a rim, not a kerb', () => {
    // The user could not see a rug's new weave through 24 mm of frosted slab over 10 mm of pile.
    for (const h of [3, 6, 10, 20]) {
      const rug = selectionBase('floor', [2000, 1400, h]);
      expect(rug.at + rug.thickness).toBeLessThanOrEqual(h / 1000 + 1e-9);
      expect(rug.thickness).toBeGreaterThan(0);
    }
    expect(selectionBase('floor', [2000, 1400, 10]).thickness).toBeCloseTo(0.01 - BASE_LIFT, 9);
    // a piece taller than the slab keeps the whole slab
    expect(selectionBase('floor', [600, 600, 26]).thickness).toBe(BASE_THICKNESS);
  });

  it('draws only the margin: the frame is the outline less the footprint, the rim the outline alone', () => {
    for (const dim of [[2000, 1400, 10], [2000, 900, 850], [120, 120, 300]] as const) {
      const b = selectionBase('floor', [...dim]);
      const { frame, outline } = selectionShapes(b);
      const area = (pts: { x: number; y: number }[]) => Math.abs(ShapeUtils.area(pts));
      const { shape, holes } = frame.extractPoints(6);
      expect(holes).toHaveLength(1);
      expect(outline.holes).toHaveLength(0);
      // the hole is the footprint, less its rounded corners
      const hole = area(holes[0]);
      expect(hole).toBeLessThanOrEqual((dim[0] * dim[1]) / 1e6 + 1e-9);
      expect(hole).toBeGreaterThan((dim[0] * dim[1]) / 1e6 - (4 - Math.PI) * b.holeRadius ** 2 - 1e-4);
      expect(area(outline.extractPoints(6).shape)).toBeCloseTo(area(shape), 9);
    }
  });

  it('goes solid when the piece is refused: a red slab over a rug, not a red line round it', () => {
    const rug = selectionBase('floor', [2000, 1400, 10], { refused: true });
    expect(rug.hole).toBeNull();
    expect(rug.thickness).toBe(BASE_THICKNESS);
    // over the rug, not inside it
    expect(rug.at + rug.thickness).toBeGreaterThan(0.01);
    expect(selectionShapes(rug).frame.holes).toHaveLength(0);
    // the same size and margin as the frame it replaces, so nothing jumps
    const framed = selectionBase('floor', [2000, 1400, 10]);
    expect(rug.size).toEqual(framed.size);
    // and only while refused
    expect(framed.hole).not.toBeNull();
    expect(selectionBase('floor', [2000, 1400, 10], { refused: false }).hole).not.toBeNull();
    // a wall piece's slab stays inside it, refused or not
    const tv = selectionBase('wall-mid', [1200, 15, 700], { refused: true });
    expect(tv.hole).toBeNull();
    expect(tv.thickness).toBe(selectionBase('wall-mid', [1200, 15, 700]).thickness);
  });

  it('is asked for by the renderer whenever the move is refused', () => {
    expect(readFileSync('components/three/Highlight.tsx', 'utf8')).toContain("selectionBase(anchor, sizeMM, { refused: state === 'invalid' })");
  });
});
