// The wood and floor textures as bytes, ready to upload. One function for both callers:
// `lib/textures.worker.ts` runs it off the main thread, and `lib/textures.ts` runs it
// inline where there is no worker (the node tests, a browser without module workers, a
// worker that failed to load). The same seed gives the same bytes either way.
//
// Building them is ~0.2 s of arithmetic at 512 px, measured in node: on the main thread
// that was a frozen first frame. Pure, so the worker needs nothing from the DOM.

import { floorField, grayBytes, heightToNormalBytes, woodField } from './wood-grain';

export type MapKind = 'wood' | 'floor';
export const MAP_KINDS: readonly MapKind[] = ['wood', 'floor'];
export type PackedMaps = { map: Uint8Array; normalMap: Uint8Array; roughnessMap: Uint8Array };

export const MAP_SIZE = 512;
const SPEC: Record<MapKind, { seed: number; strength: number }> = {
  wood: { seed: 1, strength: 6 },
  floor: { seed: 2, strength: 5 },
};

export function packMaps(kind: MapKind, size = MAP_SIZE): PackedMaps {
  const { seed, strength } = SPEC[kind];
  const f = kind === 'wood' ? woodField(size, seed) : floorField(size, seed);
  return {
    map: grayBytes(f.tone),
    normalMap: heightToNormalBytes(f.height, size, strength),
    roughnessMap: grayBytes(f.rough),
  };
}

/** What a texture shows before its bytes arrive: white modulation, a flat normal and a
 *  roughness multiplier of 1 — the preset's own colour and gloss, untouched. */
export function neutralMaps(size = MAP_SIZE): PackedMaps {
  const n = size * size * 4;
  const normalMap = new Uint8Array(n);
  for (let i = 0; i < n; i += 4) {
    normalMap[i] = 128;
    normalMap[i + 1] = 128;
    normalMap[i + 2] = 255;
    normalMap[i + 3] = 255;
  }
  return { map: new Uint8Array(n).fill(255), normalMap, roughnessMap: new Uint8Array(n).fill(255) };
}

export type TextureRequest = { kind: MapKind };
export type TextureResponse = { kind: MapKind; ok: true; maps: PackedMaps } | { kind: MapKind; ok: false; error: string };
