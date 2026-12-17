import { describe, expect, it } from 'vitest';
import { BoxGeometry } from 'three';
import { grainAxis, grainOffset, grainUVs, TILE_ACROSS_M, TILE_ALONG_M } from '@/lib/grain-uv';

/** UVs of a real three box, and the index of the vertex nearest a corner on a face. */
function project(size: [number, number, number], offset: [number, number] = [0, 0]) {
  const g = new BoxGeometry(...size);
  const p = g.getAttribute('position').array;
  const n = g.getAttribute('normal').array;
  return { uv: grainUVs(p, n, size, offset), p, n, count: p.length / 3 };
}

/** The UV span of the vertices of one face (the ones whose normal is `axis` · `sign`). */
function faceSpan(size: [number, number, number], axis: 0 | 1 | 2, sign = 1) {
  const { uv, n, count } = project(size);
  const us: number[] = [], vs: number[] = [];
  for (let i = 0; i < count; i++) if (n[i * 3 + axis] === sign) { us.push(uv[i * 2]); vs.push(uv[i * 2 + 1]); }
  return { du: Math.max(...us) - Math.min(...us), dv: Math.max(...vs) - Math.min(...vs) };
}

describe('grain along the board', () => {
  it('picks the longest side, preferring x then z on a tie', () => {
    expect(grainAxis([2, 0.04, 0.6])).toBe(0);
    expect(grainAxis([0.04, 2, 0.6])).toBe(1);
    expect(grainAxis([0.6, 0.04, 2])).toBe(2);
    expect(grainAxis([1, 1, 1])).toBe(0);
    expect(grainAxis([0.5, 1, 1])).toBe(2);
  });

  it('a long board carries the grain (V) down its length on its top and its front', () => {
    const size: [number, number, number] = [1.8, 0.03, 0.6];
    const top = faceSpan(size, 1);
    expect(top.dv).toBeCloseTo(1.8 / TILE_ALONG_M, 6);
    expect(top.du).toBeCloseTo(0.6 / TILE_ACROSS_M, 6);
    const front = faceSpan(size, 2);
    expect(front.dv).toBeCloseTo(1.8 / TILE_ALONG_M, 6);
    expect(front.du).toBeCloseTo(0.03 / TILE_ACROSS_M, 6);
  });

  it('a tall post carries it up, on every side face', () => {
    const size: [number, number, number] = [0.05, 0.9, 0.05];
    for (const axis of [0, 2] as const) expect(faceSpan(size, axis).dv).toBeCloseTo(0.9 / TILE_ALONG_M, 6);
  });

  it('end grain shows the two other axes', () => {
    const size: [number, number, number] = [1.8, 0.03, 0.6];
    const end = faceSpan(size, 0);
    expect(end.du).toBeCloseTo(0.03 / TILE_ACROSS_M, 6);
    expect(end.dv).toBeCloseTo(0.6 / TILE_ALONG_M, 6);
  });

  it('is the same scale on every box: a texel is the same size of wood everywhere', () => {
    expect(faceSpan([2, 0.03, 0.5], 1).dv / 2).toBeCloseTo(faceSpan([0.5, 0.03, 0.2], 1).dv / 0.5, 9);
  });

  it('shifts every UV by the offset', () => {
    const a = project([1, 0.2, 0.4]).uv;
    const b = project([1, 0.2, 0.4], [0.25, 0.5]).uv;
    for (let i = 0; i < a.length; i += 2) {
      expect(b[i] - a[i]).toBeCloseTo(0.25, 6);
      expect(b[i + 1] - a[i + 1]).toBeCloseTo(0.5, 6);
    }
  });
});

describe('grain offset', () => {
  it('is stable, in [0,1), and different for boards in different places', () => {
    const a = grainOffset([1, 0.03, 0.5], [0, 0.7, 0]);
    expect(grainOffset([1, 0.03, 0.5], [0, 0.7, 0])).toEqual(a);
    for (const x of a) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThan(1); }
    const b = grainOffset([1, 0.03, 0.5], [0, 0.3, 0]);
    expect(b[0]).not.toBeCloseTo(a[0], 3);
    expect(b[1]).not.toBeCloseTo(a[1], 3);
  });
});
