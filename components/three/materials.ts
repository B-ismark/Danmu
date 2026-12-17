// Shared PBR surface presets for the hand-built primitives. Spreading one of
// these onto a <meshStandardMaterial> gives each surface type believable
// roughness/metalness instead of the old uniform flat Lambert look.
//
// NOTE: metals (metalness > 0) only look metallic when there's an environment
// to reflect — see the inline <Environment> in Room.tsx. Without it they go
// near-black. Keep that env mounted whenever these presets are used.
//
// wood, fabric and metal carry procedural maps via lazy getters — spreading the
// preset reads them (client-only, memoised), so each set builds once on first use
// and never during SSR. `map` is a GREY tone layer multiplied over `color`, so the
// user's recolour keeps its hue; see `lib/textures.ts` for why the relief alone
// changed nothing anyone could see.
//
// The maps are laid out in METRES, which only holds on geometry with metric UVs:
// `Box` rewrites its own (`lib/surface-uv.ts`) and cloth is built with them
// (`lib/soft-goods.ts`). A primitive with 0..1 UVs per face — a cylinder leg, an
// instanced shelf board — still shows the texture, just at its own scale.

import { Vector2, type Texture } from 'three';
import { woodMaps, fabricMaps, metalMaps, velvetMaps, boucleMaps, paintedWoodMaps } from '@/lib/textures';

const NORMAL_SCALE_WOOD = new Vector2(0.6, 0.6);
const NORMAL_SCALE_FABRIC = new Vector2(0.9, 0.9);
const NORMAL_SCALE_METAL = new Vector2(0.35, 0.35);
const NORMAL_SCALE_PAINTED = new Vector2(0.45, 0.45);
const NORMAL_SCALE_LACQUER = new Vector2(0.25, 0.25);
const NORMAL_SCALE_VELVET = new Vector2(0.5, 0.5);
const NORMAL_SCALE_BOUCLE = new Vector2(0.4, 0.4);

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
  metal: {
    roughness: 0.52,
    metalness: 0.55,
    envMapIntensity: 0.9,
    get map(): Texture { return metalMaps().map; },
    get normalMap(): Texture { return metalMaps().normalMap; },
    get roughnessMap(): Texture { return metalMaps().roughnessMap; },
    normalScale: NORMAL_SCALE_METAL,
  },
  /** Dark matte metal — feet, thin frames. */
  metalDark: {
    roughness: 0.6,
    metalness: 0.45,
    envMapIntensity: 0.7,
    get map(): Texture { return metalMaps().map; },
    get normalMap(): Texture { return metalMaps().normalMap; },
    get roughnessMap(): Texture { return metalMaps().roughnessMap; },
    normalScale: NORMAL_SCALE_METAL,
  },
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
    get map(): Texture { return fabricMaps().map; },
    get normalMap(): Texture { return fabricMaps().normalMap; },
    get roughnessMap(): Texture { return fabricMaps().roughnessMap; },
    normalScale: NORMAL_SCALE_FABRIC,
  },
  // ── Finishes a piece can be given (`lib/part-finish.ts`) ──────────────────
  // Never asked for by a renderer directly: `components/three/part-finish.tsx` swaps
  // `wood`/`woodSatin` and `fabric` for these when the user picks a finish.
  /** Painted wood: flat colour, the grain only as relief under the paint. */
  woodPainted: {
    roughness: 0.6,
    metalness: 0.0,
    get map(): Texture { return paintedWoodMaps().map; },
    get normalMap(): Texture { return paintedWoodMaps().normalMap; },
    get roughnessMap(): Texture { return paintedWoodMaps().roughnessMap; },
    normalScale: NORMAL_SCALE_PAINTED,
  },
  /** Lacquered wood: the grain under a high gloss. Low enough that the room's image
   *  light shows as a reflection, which is what makes it read as lacquer at all. */
  woodLacquer: {
    roughness: 0.16,
    metalness: 0.0,
    get map(): Texture { return woodMaps().map; },
    get normalMap(): Texture { return woodMaps().normalMap; },
    get roughnessMap(): Texture { return woodMaps().roughnessMap; },
    normalScale: NORMAL_SCALE_LACQUER,
  },
  /** Velvet: a tight, bright sheen lobe (low `sheenRoughness`) over a crushed pile.
   *  The sheen is the material — it is why velvet looks paler at its edges and deeper
   *  face-on. Physical only, like `fabric`. */
  velvet: {
    roughness: 0.9,
    metalness: 0.0,
    sheen: 1,
    sheenRoughness: 0.3,
    sheenColor: '#ffffff',
    get map(): Texture { return velvetMaps().map; },
    get normalMap(): Texture { return velvetMaps().normalMap; },
    get roughnessMap(): Texture { return velvetMaps().roughnessMap; },
    normalScale: NORMAL_SCALE_VELVET,
  },
  /** Bouclé: deep loops, a soft wide sheen. The relief does the work. */
  boucle: {
    roughness: 1,
    metalness: 0.0,
    sheen: 0.7,
    sheenRoughness: 0.95,
    sheenColor: '#fff4e6',
    get map(): Texture { return boucleMaps().map; },
    get normalMap(): Texture { return boucleMaps().normalMap; },
    get roughnessMap(): Texture { return boucleMaps().roughnessMap; },
    normalScale: NORMAL_SCALE_BOUCLE,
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
