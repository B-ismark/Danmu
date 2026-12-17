// Procedural surface textures — generated in code, zero binary assets, no network. Fits
// the offline / browser-only architecture.
//
// Colour policy: a texture never REPLACES a colour. Normal and roughness maps carry
// relief; the wood and floor `map`s are grey MODULATION, held to [TONE_MIN, 1] by
// `lib/wood-grain.ts` and stored linear, so three multiplies them over the user's colour:
// a recoloured cabinet stays the colour that was picked, with figure in it. That is the
// one exception to the old "never albedo" rule, and the bound is what keeps it one —
// anything that could brighten or hue-shift a surface is still out.
//
// Wood and floor are seeded (`lib/wood-grain.ts`), so the grain is the same on every
// load; the fabric weave is a fixed pattern.
//
// Each generator is memoised: one texture is created and shared across every material
// that uses it (single GPU upload).

import { CanvasTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, type Texture } from 'three';
import { clothAt, patternBytes, rugAt, type ClothPattern, type RugPattern } from './cloth-pattern';
import { MAP_KINDS, MAP_SIZE, neutralMaps, packMaps, type MapKind, type PackedMaps, type TextureRequest, type TextureResponse } from './texture-pack';

function canvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return [c, c.getContext('2d')!];
}

// Convert a grayscale height field to a tangent-space normal map (Sobel).
function heightToNormal(height: HTMLCanvasElement, strength = 2): CanvasTexture {
  const s = height.width;
  const hctx = height.getContext('2d')!;
  const src = hctx.getImageData(0, 0, s, s).data;
  const [out, octx] = canvas(s);
  const img = octx.createImageData(s, s);
  const at = (x: number, y: number) => src[(((y + s) % s) * s + ((x + s) % s)) * 4] / 255;
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const dx = (at(x - 1, y) - at(x + 1, y)) * strength;
      const dy = (at(x, y - 1) - at(x, y + 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * s + x) * 4;
      img.data[i] = ((dx / len) * 0.5 + 0.5) * 255;
      img.data[i + 1] = ((dy / len) * 0.5 + 0.5) * 255;
      img.data[i + 2] = (1 / len) * 0.5 * 255 + 128;
      img.data[i + 3] = 255;
    }
  }
  octx.putImageData(img, 0, 0);
  const tex = new CanvasTexture(out);
  tex.wrapS = tex.wrapT = RepeatWrapping;
  return tex;
}

// ─── Fabric weave ────────────────────────────────────────────────────────────
function fabricHeight(): HTMLCanvasElement {
  const S = 128;
  const [c, ctx] = canvas(S);
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, S, S);
  const step = 6;
  for (let y = 0; y < S; y += step) {
    for (let x = 0; x < S; x += step) {
      const up = ((x / step) + (y / step)) % 2 === 0;
      ctx.fillStyle = up ? '#b0b0b0' : '#606060';
      ctx.fillRect(x, y, step - 1, step - 1);
    }
  }
  return c;
}

/** A texture of `size`² RGBA bytes, repeating and mipmapped. DataTexture defaults to
 *  nearest filtering with no mipmaps, which shimmers on a floor seen at a glancing angle;
 *  anisotropy is asked for generously because three clamps it to what the GPU allows. */
function dataTexture(bytes: Uint8Array, size: number): DataTexture {
  const tex = new DataTexture(bytes, size, size);
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

export type Maps = { map: DataTexture; normalMap: DataTexture; roughnessMap: DataTexture };

// ─── Wood and floor: built off the main thread ───────────────────────────────
//
// The textures exist from the first call, NEUTRAL (`neutralMaps`: the preset's own colour
// and gloss), and their bytes are filled IN PLACE when the worker answers. In place and at
// full size from the start, never a small placeholder swapped for a big one: three
// allocates a texture's GPU storage once (texStorage2D, immutable in WebGL2), so a texture
// that changed size after its first upload would be written past its own allocation.
//
// The 3D tab's veil stays up until `texturesStatus()` is 'ready' (CanvasVeil), so the
// grain never pops in on a room someone is already looking at. A worker that cannot load
// is a slower path, not a broken one: the bytes are built inline instead, once.

const maps: Partial<Record<MapKind, Maps>> = {};
let status: 'idle' | 'building' | 'ready' = 'idle';
const listeners = new Set<() => void>();

/** 'ready' once both sets carry their real bytes. */
export function texturesStatus(): 'idle' | 'building' | 'ready' {
  return status;
}
/** Called when the status changes. Returns the unsubscribe. */
export function subscribeTextures(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
// Deferred: the first request comes from a getter read during a React render, and a
// listener that set state synchronously there would update one component while React is
// rendering another.
const notify = () => queueMicrotask(() => listeners.forEach((l) => l()));

function setOf(kind: MapKind): Maps {
  let m = maps[kind];
  if (!m) {
    const n = neutralMaps();
    m = { map: dataTexture(n.map, MAP_SIZE), normalMap: dataTexture(n.normalMap, MAP_SIZE), roughnessMap: dataTexture(n.roughnessMap, MAP_SIZE) };
    maps[kind] = m;
  }
  return m;
}

/** Writes real bytes into a set's existing textures. Exported for the tests. */
export function fillMaps(m: Maps, p: PackedMaps): void {
  for (const k of ['map', 'normalMap', 'roughnessMap'] as const) {
    (m[k].image.data as Uint8Array).set(p[k]);
    m[k].needsUpdate = true;
  }
}

let pendingKinds = new Set<MapKind>();
function landed(kind: MapKind) {
  pendingKinds.delete(kind);
  if (pendingKinds.size === 0 && status === 'building') {
    status = 'ready';
    notify();
  }
}

function buildInline(kinds: readonly MapKind[]) {
  for (const kind of kinds) {
    fillMaps(setOf(kind), packMaps(kind));
    landed(kind);
  }
}

/** Starts building both sets, once. Safe to call from render. */
export function prepareTextures(): void {
  if (status !== 'idle') return;
  status = 'building';
  pendingKinds = new Set(MAP_KINDS);
  for (const kind of MAP_KINDS) setOf(kind);
  notify();
  let worker: Worker | null = null;
  try {
    // The `new URL(…, import.meta.url)` form is what the bundler emits as a same-origin
    // worker chunk; `worker-src 'self'` already allows it (see lib/layout-offload.ts).
    if (typeof Worker !== 'undefined') worker = new Worker(new URL('./textures.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    worker = null;
  }
  if (!worker) {
    // No module workers here (the node tests among them): build now.
    buildInline(MAP_KINDS);
    return;
  }
  const w = worker;
  let fellBack = false;
  const fallback = () => {
    if (fellBack || pendingKinds.size === 0) return;
    fellBack = true;
    w.terminate();
    // Off the event that reported the failure, and only what has not landed yet.
    setTimeout(() => buildInline([...pendingKinds]), 0);
  };
  w.onmessage = (e: MessageEvent<TextureResponse>) => {
    const r = e.data;
    if (!r.ok) return fallback();
    if (fellBack) return;
    fillMaps(setOf(r.kind), r.maps);
    landed(r.kind);
    if (pendingKinds.size === 0) w.terminate();
  };
  w.onerror = fallback;
  w.onmessageerror = fallback;
  for (const kind of MAP_KINDS) w.postMessage({ kind } satisfies TextureRequest);
  // A worker that neither answers nor errors would hold the 3D tab's veil up for good.
  // Measured ~0.2 s of work; eight seconds is a worker that is not coming back.
  setTimeout(fallback, WORKER_PATIENCE_MS);
}

const WORKER_PATIENCE_MS = 8000;

/** Wood: one tile per `TILE_ACROSS_M` × `TILE_ALONG_M` of board on a `Box` (whose UVs
 *  `lib/grain-uv.ts` lays out in metres), once across any other primitive. */
export function woodMaps(): Maps {
  prepareTextures();
  return setOf('wood');
}

/** Floor boards. The floor's UVs are its shape's own coordinates, in metres, so the
 *  repeat is the tile's size: four 150 mm boards across, two 1.2 m lengths along. */
export const FLOOR_TILE_M: readonly [number, number] = [0.6, 2.4];
export function floorMaps(): Maps {
  prepareTextures();
  const m = setOf('floor');
  for (const t of Object.values(m)) t.repeat.set(1 / FLOOR_TILE_M[0], 1 / FLOOR_TILE_M[1]);
  return m;
}

let _fabric: Texture | null = null;

export function fabricNormal(): Texture {
  if (!_fabric) { _fabric = heightToNormal(fabricHeight(), 1.1); _fabric.repeat.set(6, 6); }
  return _fabric;
}

// ─── Woven patterns: small, built on first use ───────────────────────────────
//
// A garment's stripes and a rug's border are grey modulation over the piece's colour
// (`lib/cloth-pattern.ts`). They are small enough to build inline — a 64-texel tile for
// cloth, 256 for a whole rug — so they need none of the worker's machinery above.

const CLOTH_TILE = 64;
const RUG_TILE = 256;
/** How many tiles of each cloth pattern span a garment's unit width and drop: the drop is
 *  about one and a half times the width, so a check stays square. */
export const CLOTH_REPEAT: Readonly<Record<ClothPattern, readonly [number, number]>> = {
  plain: [1, 1],
  stripe: [3, 4.5],
  gingham: [3, 4.5],
  twill: [6, 9],
};
const clothCache: Partial<Record<ClothPattern, DataTexture>> = {};
const rugCache = new Map<string, DataTexture>();

export function clothMap(kind: ClothPattern): DataTexture {
  let tex = clothCache[kind];
  if (!tex) {
    tex = dataTexture(patternBytes((u, v) => clothAt(kind, u, v), CLOTH_TILE), CLOTH_TILE);
    tex.repeat.set(...CLOTH_REPEAT[kind]);
    clothCache[kind] = tex;
  }
  return tex;
}

/** A rug's woven top, `u` across its width and `v` along its length. Cached per pattern
 *  and per aspect, rounded to a tenth, so rugs of one shape share a texture. */
export function rugMap(kind: RugPattern, aspect = 1): DataTexture {
  const a = Math.max(1, Math.round(aspect * 10) / 10);
  const key = `${kind}:${a}`;
  let tex = rugCache.get(key);
  if (!tex) {
    tex = dataTexture(patternBytes((u, v) => rugAt(kind, u, v, a), RUG_TILE), RUG_TILE);
    rugCache.set(key, tex);
  }
  return tex;
}
