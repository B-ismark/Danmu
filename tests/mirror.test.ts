import { describe, expect, it } from 'vitest';
import { mirrorForm, ovalMirrorForm } from '@/lib/hard-goods';
import { DISC_SEGMENTS, PANE_LIFT_M, mirrorPane } from '@/lib/mirror';

const DIMS = [700, 40, 1100];

/** The front of everything a form draws: the pane must sit in front of all of it, or the
 *  frame's lip would cover the reflection's edge. */
function frontOf(parts: ReturnType<typeof mirrorForm>, key: string): number {
  const p = parts.find((q) => q.key === key)!;
  if (p.kind === 'box') return p.pos[2] + p.size[2] / 2;
  if (p.kind === 'disc') return p.pos[2] + p.t / 2;
  throw new Error(p.kind);
}

describe('mirrorPane', () => {
  it('lies exactly over a rectangular mirror’s glass, a hair in front of it', () => {
    const glass = mirrorForm(DIMS).find((p) => p.key === 'glass')!;
    if (glass.kind !== 'box') throw new Error('expected a box');
    const pane = mirrorPane(DIMS, false);
    expect(pane).toEqual({
      shape: 'rect',
      w: glass.size[0],
      h: glass.size[1],
      x: glass.pos[0],
      y: glass.pos[1],
      z: frontOf(mirrorForm(DIMS), 'glass') + PANE_LIFT_M,
    });
    // Inside the piece's stored depth: a pane that floats proud of the piece would read as
    // a sheet stuck on the front.
    expect(pane.z).toBeLessThan(DIMS[1] / 2000 + 1e-9);
  });

  it('lies exactly over an oval mirror’s glass disc', () => {
    const parts = ovalMirrorForm(DIMS);
    const glass = parts.find((p) => p.key === 'glass')!;
    if (glass.kind !== 'disc') throw new Error('expected a disc');
    const pane = mirrorPane(DIMS, true);
    // inscribed in the disc's polygon, so it never reaches past a flat edge of it
    expect(pane).toEqual({
      shape: 'circle',
      r: glass.r * Math.cos(Math.PI / DISC_SEGMENTS),
      segments: 2 * DISC_SEGMENTS,
      x: glass.pos[0],
      y: glass.pos[1],
      z: frontOf(parts, 'glass') + PANE_LIFT_M,
    });
    // The oval's glass IS its front face, so the pane is the lift proud of the stored depth
    // and no more: half a millimetre, under any size a person could see.
    expect(pane.z).toBeCloseTo(DIMS[1] / 2000 + PANE_LIFT_M, 12);
  });

  it('follows the stored size', () => {
    const small = mirrorPane([400, 30, 600], false);
    const big = mirrorPane([900, 30, 1500], false);
    if (small.shape !== 'rect' || big.shape !== 'rect') throw new Error('rect');
    expect(big.w).toBeGreaterThan(small.w);
    expect(big.h).toBeGreaterThan(small.h);
  });
});
