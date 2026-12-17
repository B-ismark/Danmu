// What a mirror sees that the camera does not: the dollhouse cut-away's pieces.
//
// The cut-away hides the near wall's pieces (curtains, frames, the skirting) because the
// CAMERA is outside that wall looking through it. A mirror on the far wall is not: its
// reflection is drawn from a virtual camera on the room side of the near wall, facing it,
// so the curtain hanging there belongs in the glass. The wall itself needed nothing — it is
// removed by back-face culling, which asks each camera afresh — but the pieces are hidden by
// state set once per frame against the main camera (`CutAway.tsx`, `WallSkirting`), and that
// state was still set when the mirror drew.
//
// So each hider registers how to undo and redo its hiding, and a mirror wraps its pass in
// `withCutAwayRevealed`. Nested on purpose: a mirror reflecting another mirror draws inside
// the outer pass, and if the inner pass re-hid on its way out the outer one would lose the
// curtain halfway through drawing. Only the outermost pass reveals and re-hides.
//
// No three.js here: a hider is two callbacks, so the counting is testable under node.

export type CutAwayHider = {
  /** Undo the hiding, if the piece is currently hidden. */
  reveal(): void;
  /** Redo it, if the piece is currently hidden. */
  hide(): void;
};

const hiders = new Set<CutAwayHider>();
let depth = 0;

/** Register a hider for as long as its piece is mounted; returns the unregister. */
export function registerCutAwayHider(h: CutAwayHider): () => void {
  hiders.add(h);
  return () => {
    hiders.delete(h);
  };
}

/** Run `draw` with every cut-away piece shown, then put the cut-away back. */
export function withCutAwayRevealed<T>(draw: () => T): T {
  if (depth++ === 0) for (const h of hiders) h.reveal();
  try {
    return draw();
  } finally {
    if (--depth === 0) for (const h of hiders) h.hide();
  }
}
