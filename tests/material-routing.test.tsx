import { describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';

// GlassMaterial reads quality from the store; the store's persist wants localStorage.
let quality: 'high' | 'low' = 'high';
vi.mock('@/lib/store', () => ({ useStudio: (sel: (s: unknown) => unknown) => sel({ quality }) }));
// ...and which windows a curtain hides, from the scene.
let hidden = new Set<string>();
vi.mock('@/lib/room-scene', () => ({ useWindowHidden: (id: string | undefined) => id !== undefined && hidden.has(id), useCurtainBacklit: () => false }));

// FinishMaterial reads the piece's finish from context; called outside a render it has none,
// which is the unfinished case these tests are about.
vi.mock('react', async (orig) => ({ ...(await orig<typeof import('react')>()), useContext: () => undefined }));

import { FinishMaterial } from '@/components/three/part-finish';
import { GlassMaterial } from '@/components/three/GlassMaterial';

type El = ReactElement<Record<string, unknown>>;

describe('FinishMaterial, unfinished', () => {
  it('draws a satin preset on the physical material, so the clearcoat is kept', () => {
    const el = FinishMaterial({ surface: 'woodSatin' }) as El;
    expect(el.type).toBe('meshPhysicalMaterial');
    expect(el.props.clearcoat).toBeGreaterThan(0);
  });
  it('keeps matte wood and plain parts on the standard material', () => {
    expect((FinishMaterial({ surface: 'wood' }) as El).type).toBe('meshStandardMaterial');
    expect((FinishMaterial({}) as El).type).toBe('meshStandardMaterial');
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
