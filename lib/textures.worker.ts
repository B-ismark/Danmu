// Builds the wood and floor textures off the main thread. Dispatch only: the bytes come
// from `packMaps` (lib/texture-pack.ts), which the inline fallback runs too.

import { packMaps, type TextureRequest, type TextureResponse } from './texture-pack';

// `self` is typed as a Window under the DOM lib this project compiles with.
const scope = self as unknown as {
  onmessage: ((e: MessageEvent<TextureRequest>) => void) | null;
  postMessage(message: TextureResponse, transfer: Transferable[]): void;
};

scope.onmessage = (e) => {
  const { kind } = e.data;
  try {
    const maps = packMaps(kind);
    // Transferred, not copied: three megabytes of texture handed over, not cloned.
    scope.postMessage({ kind, ok: true, maps }, [maps.map.buffer, maps.normalMap.buffer, maps.roughnessMap.buffer]);
  } catch (err) {
    scope.postMessage({ kind, ok: false, error: err instanceof Error ? err.message : String(err) }, []);
  }
};
