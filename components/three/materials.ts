// Shared PBR surface presets for the hand-built primitives. Spreading one of
// these onto a <meshStandardMaterial> gives each surface type believable
// roughness/metalness instead of the old uniform flat Lambert look.
//
// NOTE: metals (metalness > 0) only look metallic when there's an environment
// to reflect — see the inline <Environment> in Room.tsx. Without it they go
// near-black. Keep that env mounted whenever these presets are used.
//
// wood + fabric carry procedural maps via lazy getters — spreading the preset reads
// them (client-only, memoised), so a texture builds once on first use and never during
// SSR. Colour stays driven by `color`/themes: fabric's normal map is relief only, and
// wood's `map` is grey modulation bounded below by TONE_MIN (see `lib/textures.ts`), so
// the grain darkens the chosen colour in places and never replaces it.

import { Vector2, type Texture } from 'three';
import { woodMaps, fabricNormal } from '@/lib/textures';

const NORMAL_SCALE_WOOD = new Vector2(0.35, 0.35);
const NORMAL_SCALE_FABRIC = new Vector2(0.5, 0.5);

// Tuned-hybrid: matte-leaning. Metals are brushed (not mirror), gloss is gentle.
//
// `envMapIntensity` is per surface, and it scales with how glossy the surface is. Every
// material used to sit at a flat 0.5 (`Box.tsx`'s default, still the fallback for a part
// with no preset), which halved the studio environment's reflection on exactly the
// surfaces that live by it: satin wood, metal, glaze and glass had nothing to shine with,
// while cloth — which scatters too broadly to show a reflection — lost nothing. So matte
// surfaces keep 0.5 and the reflection rises as roughness falls. Matte wood — most of a
// room's casework — stays at 0.5 on purpose: the lighting moods' `envMul` was calibrated
// against 0.5 everywhere (`lib/lighting-moods.ts`), and lifting the surface that fills
// the room would brighten every evening back toward the lit amber room that fixed.
export const SURFACE = {
  /** Matte solid wood / MDF — most casework, tabletops, frames. */
  wood: {
    roughness: 0.72,
    metalness: 0.0,
    envMapIntensity: 0.5,
    get map(): Texture { return woodMaps().map; },
    get normalMap(): Texture { return woodMaps().normalMap; },
    get roughnessMap(): Texture { return woodMaps().roughnessMap; },
    normalScale: NORMAL_SCALE_WOOD,
  },
  /** Lacquered / satin wood — worktops and tabletops. The clearcoat is a thin glossy
   *  layer over a still-matte base, which is what a finished top actually is: the window
   *  shows in it at a glancing angle while the grain stays visible underneath. Physical
   *  only — see PHYSICAL_SURFACES. */
  woodSatin: {
    roughness: 0.6,
    metalness: 0.0,
    envMapIntensity: 0.65,
    clearcoat: 0.3,
    clearcoatRoughness: 0.35,
    get map(): Texture { return woodMaps().map; },
    get normalMap(): Texture { return woodMaps().normalMap; },
    get roughnessMap(): Texture { return woodMaps().roughnessMap; },
    normalScale: NORMAL_SCALE_WOOD,
  },
  /** Brushed metal — chair bases, table legs, lamp poles, hardware. */
  metal: { roughness: 0.52, metalness: 0.55, envMapIntensity: 0.9 },
  /** Dark matte metal — feet, thin frames. */
  metalDark: { roughness: 0.6, metalness: 0.45, envMapIntensity: 0.7 },
  /** Upholstery — sofas, cushions, ottomans, lamp shades.
   *
   *  `sheen` is the cloth term, and it is the difference between a sofa and a
   *  painted box. Real fabric scatters a pale rim of light at grazing angles as
   *  the fibres catch it; a plain rough dielectric has no such lobe, which is
   *  exactly why upholstery used to read as matte plastic. It is the
   *  most-looked-at surface in the app.
   *
   *  Requires `meshPhysicalMaterial` — meshStandardMaterial silently ignores
   *  these three. See SURFACE_PHYSICAL below. */
  fabric: {
    roughness: 0.97,
    metalness: 0.0,
    envMapIntensity: 0.5,
    sheen: 1,
    sheenRoughness: 0.85,
    // Slightly warm rather than pure white, so the rim reads as fibre rather than
    // as a specular highlight sitting on top of the colour.
    sheenColor: '#fff4e6',
    get normalMap(): Texture { return fabricNormal(); },
    normalScale: NORMAL_SCALE_FABRIC,
  },
  /** Painted plastic / appliance shell. */
  plastic: { roughness: 0.55, metalness: 0.0, envMapIntensity: 0.6 },
  /** Glazed ceramic / pot. */
  ceramic: { roughness: 0.45, metalness: 0.0, envMapIntensity: 0.8 },
  /** Foliage — leaves. */
  foliage: { roughness: 0.85, metalness: 0.0, envMapIntensity: 0.5 },
  /** Glass — table tops, panes (cheap: no transmission, just gloss). */
  glass: { roughness: 0.18, metalness: 0.0, envMapIntensity: 1.0 },
};

export type SurfaceKey = keyof typeof SURFACE;

/** Surfaces drawn with the wood grain maps. On a `Box` their UVs are re-laid in metres
 *  along the board (`lib/grain-uv.ts`); on anything else the tile spans the primitive. */
export const GRAINED_SURFACES: readonly SurfaceKey[] = (Object.keys(SURFACE) as SurfaceKey[]).filter((k) => 'map' in SURFACE[k]);

/** Material properties only `meshPhysicalMaterial` implements. `meshStandardMaterial`
 *  does not fail on them — three drops them silently, and the surface renders exactly as
 *  flat as before, which is the kind of change that gets written twice because the first
 *  time left no trace. Lamp shades and curtains lost their sheen that way. */
export const PHYSICAL_PROPS = ['sheen', 'clearcoat', 'transmission', 'iridescence'] as const;

/** Does this set of material props need `meshPhysicalMaterial`? `in` does not run the
 *  presets' texture getters, so this is safe during SSR. */
export function needsPhysical(props: object | undefined): boolean {
  return !!props && PHYSICAL_PROPS.some((k) => k in props);
}

/** Surfaces whose preset uses a physical-only property, DERIVED from the presets rather
 *  than kept by hand: a hand-kept list is how a satin finish with a clearcoat could be
 *  added and drawn without one. Anything listed here must reach `<meshPhysicalMaterial>`. */
export const PHYSICAL_SURFACES: readonly SurfaceKey[] = (Object.keys(SURFACE) as SurfaceKey[]).filter((k) => needsPhysical(SURFACE[k]));
