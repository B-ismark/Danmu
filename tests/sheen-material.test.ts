import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { needsPhysical, PHYSICAL_PROPS, PHYSICAL_SURFACES, SURFACE, type SurfaceKey } from '@/components/three/materials';

// A physical-only preset spread onto `meshStandardMaterial` does not fail — three
// drops `sheen` silently and the cloth renders as flat as before. Lamp shades and
// curtains were both drawn that way. `Box` and the instanced primitives choose the
// material themselves; this holds the hand-written materials to the same rule.
const DIR = join(process.cwd(), 'components/three');
const files = readdirSync(DIR).filter((f) => f.endsWith('.tsx'));

describe('physical-only surfaces reach a physical material', () => {
  it('scans the renderers it claims to', () => {
    expect(files).toContain('DynamicPart.tsx');
    expect(files).toContain('Box.tsx');
  });

  for (const key of PHYSICAL_SURFACES) {
    it(`no <meshStandardMaterial> spreads SURFACE.${key}`, () => {
      const bad = new RegExp(`<meshStandardMaterial[^>]*\\{\\.\\.\\.SURFACE\\.${key}\\}`);
      const hits = files.filter((f) => bad.test(readFileSync(join(DIR, f), 'utf8')));
      expect(hits).toEqual([]);
    });
  }

  it('the list is derived from the presets: cloth, velvet, boucle and the satin finish are on it, matte wood is not', () => {
    expect([...PHYSICAL_SURFACES].sort()).toEqual(['boucle', 'fabric', 'velvet', 'woodSatin']);
    for (const k of Object.keys(SURFACE) as SurfaceKey[]) {
      expect(PHYSICAL_SURFACES.includes(k)).toBe(PHYSICAL_PROPS.some((p) => p in SURFACE[k]));
    }
  });

  it('needsPhysical answers for every physical-only property, not just sheen', () => {
    for (const p of PHYSICAL_PROPS) expect(needsPhysical({ [p]: 1 })).toBe(true);
    expect(needsPhysical({ roughness: 0.5, map: null })).toBe(false);
    expect(needsPhysical(undefined)).toBe(false);
  });

  it('no material switch tests one property in place of the derived list', () => {
    for (const f of ['Box.tsx', 'part-finish.tsx']) {
      const src = readFileSync(join(DIR, f), 'utf8');
      expect(src).not.toMatch(/'(sheen|clearcoat)' in/);
    }
    const box = readFileSync(join(DIR, 'Box.tsx'), 'utf8');
    expect(box).toMatch(/PHYSICAL_SURFACES\.includes\(fin\.key\)/);
    expect(box).toMatch(/needsPhysical\(surface\)/);
  });

  it('no hand-written <meshStandardMaterial> spreads a preset it was handed by name', () => {
    // HardParts used to: `<meshStandardMaterial {...SURFACE[surface]} />` dropped a satin
    // top's clearcoat on every round leg and rim. FinishMaterial chooses instead.
    const bad = /<meshStandardMaterial[^>]*\{\.\.\.\(?surface \? SURFACE\[surface\]/;
    const hits = files.filter((f) => bad.test(readFileSync(join(DIR, f), 'utf8')));
    expect(hits).toEqual([]);
  });
});
