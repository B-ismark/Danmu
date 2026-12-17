import { describe, expect, it } from 'vitest';
import { floorField, grayBytes, heightToNormalBytes, periodicNoise, ROUGH_MIN, TONE_MIN, woodAt, woodField } from '@/lib/wood-grain';

const S = 64;
const range = (a: Float32Array) => [Math.min(...a), Math.max(...a)];
/** Mean |difference| between neighbouring texels, along u (x) and along v (y). */
function roughnessAlong(f: Float32Array, size: number) {
  let du = 0, dv = 0;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      du += Math.abs(f[y * size + x] - f[y * size + ((x + 1) % size)]);
      dv += Math.abs(f[y * size + x] - f[((y + 1) % size) * size + x]);
    }
  return { du, dv };
}

describe('wood grain', () => {
  const f = woodField(S, 1);

  it('modulates the colour and never replaces it: tone stays in [TONE_MIN, 1]', () => {
    const [lo, hi] = range(f.tone);
    expect(lo).toBeGreaterThanOrEqual(TONE_MIN - 1e-6); // Float32 storage
    expect(hi).toBeLessThanOrEqual(1);
    // …and it is not flat: figure is visible.
    expect(hi - lo).toBeGreaterThan(0.1);
  });

  it('keeps roughness a multiplier in [ROUGH_MIN, 1] and height in [0, 1]', () => {
    const [rlo, rhi] = range(f.rough);
    expect(rlo).toBeGreaterThanOrEqual(ROUGH_MIN - 1e-6);
    expect(rhi).toBeLessThanOrEqual(1);
    const [hlo, hhi] = range(f.height);
    expect(hlo).toBeGreaterThanOrEqual(0);
    expect(hhi).toBeLessThanOrEqual(1);
  });

  it('is the same board for the same seed, and a different one for another', () => {
    expect(woodField(S, 1).tone).toEqual(f.tone);
    expect(woodField(S, 2).tone).not.toEqual(f.tone);
  });

  it('tiles: a texel one tile over is the same texel', () => {
    for (const [u, v] of [[0.1, 0.2], [0.73, 0.05], [0.5, 0.99]]) {
      const a = woodAt(u, v, 3);
      expect(woodAt(u + 1, v, 3).tone).toBeCloseTo(a.tone, 9);
      expect(woodAt(u, v + 1, 3).tone).toBeCloseTo(a.tone, 9);
      expect(woodAt(u + 1, v + 1, 3).height).toBeCloseTo(a.height, 9);
    }
  });

  it('runs along V: texels change far less along the grain than across it', () => {
    const { du, dv } = roughnessAlong(f.tone, S);
    expect(dv * 2).toBeLessThan(du);
  });

  it('has figure: the rings wander sideways along the board rather than running ruler-straight', () => {
    // Rows half a tile apart, blurred across to wash out fibres and pores. Measured 0.018
    // with the warp and 0.0086 with the rings straight (`late` read off u alone).
    const N = 128;
    const g = woodField(N, 1);
    const row = (y: number) => Array.from({ length: N }, (_, x) => {
      let s = 0;
      for (let k = -4; k <= 4; k++) s += g.tone[y * N + ((x + k + N) % N)];
      return s / 9;
    });
    const a = row(0), b = row(N / 2);
    expect(a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / N).toBeGreaterThan(0.013);
  });

  it('periodic noise wraps on its lattice', () => {
    expect(periodicNoise(0.3, 0.6, 4, 3, 9)).toBeCloseTo(periodicNoise(4.3, 3.6, 4, 3, 9), 12);
    expect(periodicNoise(0.3, 0.6, 4, 3, 9)).not.toBeCloseTo(periodicNoise(1.3, 0.6, 4, 3, 9), 3);
  });
});

describe('floor boards', () => {
  const N = 128;
  const f = floorField(N, 2, 4, 2);
  const at = (u: number, v: number) => f.tone[Math.floor(v * N) * N + Math.floor(u * N)];

  it('gives each board its own tone', () => {
    // Board centres: four columns, sampled mid-length of a board well away from joints.
    const means = [0, 1, 2, 3].map((c) => {
      let s = 0;
      for (let y = 0; y < N; y++) s += at((c + 0.5) / 4, y / N);
      return s / N;
    });
    expect(Math.max(...means) - Math.min(...means)).toBeGreaterThan(0.015);
  });

  it('darkens and lowers the seams between boards', () => {
    // u = 0.25 is the edge between the first two boards.
    let seam = 0, mid = 0, seamH = 0, midH = 0;
    for (let y = 0; y < N; y++) {
      const ys = y * N;
      seam += f.tone[ys + N / 4];
      mid += f.tone[ys + N / 8];
      seamH += f.height[ys + N / 4];
      midH += f.height[ys + N / 8];
    }
    expect(seam).toBeLessThan(mid);
    expect(seamH).toBeLessThan(midH * 0.5);
  });

  it('never lifts a board above the colour the user chose', () => {
    expect(Math.max(...f.tone)).toBeLessThanOrEqual(1);
    expect(Math.min(...f.tone)).toBeGreaterThanOrEqual(TONE_MIN * 0.9 - 1e-6);
  });
});

describe('normal bytes', () => {
  it('a flat field points straight out', () => {
    const b = heightToNormalBytes(new Float32Array(16).fill(0.5), 4, 5);
    for (let i = 0; i < 16; i++) expect([b[i * 4], b[i * 4 + 1], b[i * 4 + 2]]).toEqual([128, 128, 255]);
  });

  it('a surface rising toward +x tilts its normal toward −x, and toward −y for +y', () => {
    const size = 8;
    const rx = new Float32Array(size * size), ry = new Float32Array(size * size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { rx[y * size + x] = x / size; ry[y * size + x] = y / size; }
    const bx = heightToNormalBytes(rx, size, 4), by = heightToNormalBytes(ry, size, 4);
    const mid = (3 * size + 3) * 4;
    expect(bx[mid]).toBeLessThan(128);
    expect(bx[mid + 1]).toBe(128);
    expect(by[mid + 1]).toBeLessThan(128);
    expect(by[mid]).toBe(128);
  });

  it('grey bytes clamp and repeat the value in r, g, b', () => {
    expect([...grayBytes(new Float32Array([0.5, 2, -1]))]).toEqual([128, 128, 128, 255, 255, 255, 255, 255, 0, 0, 0, 255]);
  });
});
