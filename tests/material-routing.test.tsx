import { describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { BoxGeometry, BufferAttribute, BufferGeometry } from 'three';

// GlassMaterial reads quality from the store; the store's persist wants localStorage.
let quality: 'high' | 'low' = 'high';
vi.mock('@/lib/store', () => ({ useStudio: (sel: (s: unknown) => unknown) => sel({ quality }) }));
// ...and which windows a curtain hides, from the scene.
let hidden = new Set<string>();
vi.mock('@/lib/room-scene', () => ({ useWindowHidden: (id: string | undefined) => id !== undefined && hidden.has(id), useCurtainBacklit: () => false }));

import { applyGrain, SurfaceMaterial } from '@/components/three/Box';
import { GlassMaterial } from '@/components/three/GlassMaterial';
import { FLOOR_TILE_M, floorMaps } from '@/lib/textures';
import { grainOffset, grainUVs } from '@/lib/grain-uv';

type El = ReactElement<Record<string, unknown>>;

describe('SurfaceMaterial', () => {
  it('draws a satin preset on the physical material, so the clearcoat is kept', () => {
    const el = SurfaceMaterial({ surface: 'woodSatin' }) as El;
    expect(el.type).toBe('meshPhysicalMaterial');
    expect(el.props.clearcoat).toBeGreaterThan(0);
  });
  it('keeps matte wood and plain parts on the standard material', () => {
    expect((SurfaceMaterial({ surface: 'wood' }) as El).type).toBe('meshStandardMaterial');
    expect((SurfaceMaterial({}) as El).type).toBe('meshStandardMaterial');
  });
});

describe('GlassMaterial', () => {
  it('transmits on "Best looking" and falls back to a translucent sheet on "Smoother"', () => {
    quality = 'high';
    const hi = GlassMaterial({ opacity: 0.3 }) as El;
    expect(hi.type).toBe('meshPhysicalMaterial');
    expect(hi.props.transmission).toBe(1);
    quality = 'low';
    const lo = GlassMaterial({ opacity: 0.3, roughness: 0.18 }) as El;
    expect(lo.type).toBe('meshStandardMaterial');
    expect(lo.props).toMatchObject({ transparent: true, opacity: 0.3, roughness: 0.18 });
  });
  it('a window a curtain hides draws the plain sheet even on "Best looking", and only that window', () => {
    quality = 'high';
    hidden = new Set(['w1']);
    expect((GlassMaterial({ opacity: 0.32, windowId: 'w1' }) as El).type).toBe('meshStandardMaterial');
    expect((GlassMaterial({ opacity: 0.32, windowId: 'w2' }) as El).type).toBe('meshPhysicalMaterial');
    // a partition's pane belongs to no window
    expect((GlassMaterial({ opacity: 0.3 }) as El).type).toBe('meshPhysicalMaterial');
    hidden = new Set();
  });
});

describe('applyGrain', () => {
  it('writes grainUVs onto an indexed box, per vertex', () => {
    const g = new BoxGeometry(1.2, 0.03, 0.5);
    applyGrain(g, [1.2, 0.03, 0.5], [0, 0.7, 0]);
    const want = grainUVs(g.getAttribute('position').array, g.getAttribute('normal').array, [1.2, 0.03, 0.5], grainOffset([1.2, 0.03, 0.5], [0, 0.7, 0]));
    expect(Array.from(g.getAttribute('uv').array)).toEqual(Array.from(want));
  });

  it('projects a non-indexed geometry per triangle, so a bevel triangle is not torn across two faces', () => {
    // One triangle on a bevel: two corners lean "top", one leans "front".
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array([0, 0.5, 0.2, 0.1, 0.5, 0.2, 0, 0.45, 0.25]), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array([0, 0.8, 0.6, 0, 0.8, 0.6, 0, 0.6, 0.8]), 3));
    applyGrain(g, [1, 0.6, 0.6], [0, 0, 0]);
    const uv = g.getAttribute('uv').array;
    // All three on one projection: u spans only the 50 mm the triangle covers, not a jump
    // between z/0.4 and y/0.4 (~0.6 of a tile).
    const us = [uv[0], uv[2], uv[4]];
    expect(Math.max(...us) - Math.min(...us)).toBeLessThan(0.15);
  });
});

describe('floor maps', () => {
  it('repeat once per tile of boards, in metres', () => {
    const m = floorMaps();
    for (const t of [m.map, m.normalMap, m.roughnessMap]) {
      expect(t.repeat.x).toBeCloseTo(1 / FLOOR_TILE_M[0], 9);
      expect(t.repeat.y).toBeCloseTo(1 / FLOOR_TILE_M[1], 9);
    }
  });
});
