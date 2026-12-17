// What a mirror sees that the camera does not: the dollhouse cut-away, asked again from
// the mirror's own eye.
//
// The cut-away hides the walls the CAMERA is outside of, and their pieces with them. A
// mirror's reflection is drawn from a second eye — three's `Reflector` puts it at the
// camera mirrored through the pane (`mirroredEye`, lib/mirror.ts) — and that eye is
// outside a different set of walls. The plaster needs nothing for this: it is removed by
// back-face culling, which asks each camera afresh. The pieces do: they are hidden by
// state set once per frame against the main camera (`CutAway.tsx`, `WallSkirting`), and
// that state was still set when the mirror drew, so the curtain on the wall a mirror
// faces was missing from the glass.
//
// **Re-asked, not revealed.** The first version simply showed every hidden piece for the
// mirror's pass. A corner view cuts away TWO walls, and mirroring the eye through a pane
// on a third flips only the axis across that pane: the eye is still outside the side
// wall, whose plaster stays culled — so its curtain and skirting hung in the glass over
// the outdoors. Each hider is asked what it would be from this eye, which makes the
// pieces agree with the plaster in every case.
//
// **Except the mirror's own wall.** The mirrored eye is behind the pane, so it is
// outside the wall the mirror hangs on, and asking that wall would cut everything on it
// — a shelf or a sconce standing proud of the glass, which a real mirror shows. The
// plaster there needs nothing (the Reflector's clip plane takes it), and the pieces are
// exempt: whatever the main camera does to them, it does not cut the wall it is
// looking at the mirror on. `cutInPass` is that whole decision, pure.
//
// A stack, because a mirror reflecting a mirror draws inside the outer pass from yet
// another eye: entering a pass applies its eye, leaving it puts back the eye of the pass
// it was inside — or, outside every pass, the main camera's answer (`null`).
//
// No three.js here: a hider is one callback, so the stack is testable under node.

export type Eye = readonly [number, number, number];

/** A mirror's pass: the eye it draws from, and the pane it is drawn for. */
export type MirrorView = { eye: Eye; pane: Eye; normal: Eye };

export type CutAwayHider = {
  /** Hide or show the piece as the cut-away would in this mirror's pass; `null`
   *  restores the main camera's answer, which the hider decided this frame. */
  seenFrom(view: MirrorView | null): void;
};

const hiders = new Set<CutAwayHider>();
const views: MirrorView[] = [];

/** How far off the pane's plane a piece facing the same way still counts as hung on the
 *  mirror's wall: the deepest wall piece stands well inside it, and anything behind the
 *  pane is clipped by the Reflector whatever this says. */
export const MIRROR_WALL_BAND_M = 0.5;

/** Whether a piece at `pos`, facing `rot` (three's convention: front is
 *  `(sin rot, cos rot)` in x/z), hangs on the wall the mirror does. */
export function onMirrorWall(view: MirrorView, pos: Eye, rot: number): boolean {
  const n = view.normal;
  if (Math.sin(rot) * n[0] + Math.cos(rot) * n[2] < 0.99) return false;
  const off = (pos[0] - view.pane[0]) * n[0] + (pos[1] - view.pane[1]) * n[1] + (pos[2] - view.pane[2]) * n[2];
  return Math.abs(off) < MIRROR_WALL_BAND_M;
}

/** Whether a wall piece is cut in this pass. Outside every pass (`view` null) it is
 *  whatever the main camera decided; on the mirror's own wall never; otherwise what the
 *  cut-away says from the mirror's eye. */
export function cutInPass(
  view: MirrorView | null,
  mainCut: boolean,
  pos: Eye,
  rot: number,
  hidesFrom: (eye: Eye) => boolean,
): boolean {
  if (!view) return mainCut;
  if (onMirrorWall(view, pos, rot)) return false;
  return hidesFrom(view.eye);
}

/** Register a hider for as long as its piece is mounted; returns the unregister. */
export function registerCutAwayHider(h: CutAwayHider): () => void {
  hiders.add(h);
  return () => {
    hiders.delete(h);
  };
}

/** Run `draw` with every cut-away piece as this mirror's pass would see it, then put
 *  back the pass it was drawn inside. */
export function withCutAwaySeenFrom<T>(view: MirrorView, draw: () => T): T {
  views.push(view);
  for (const h of hiders) h.seenFrom(view);
  try {
    return draw();
  } finally {
    views.pop();
    const outer = views.length ? views[views.length - 1] : null;
    for (const h of hiders) h.seenFrom(outer);
  }
}

/** The part of a three.js material the cut-away touches. */
export type CuttableMaterial = {
  colorWrite: boolean;
  depthWrite: boolean;
  userData: { __cutDepthWrite?: boolean };
};

/** Stop a material drawing (cut) or let it draw again, keeping what it had. Idempotent
 *  either way: cutting a cut material changes nothing, and so does restoring one that
 *  was never cut. A material that was already `colorWrite: false` before the cut-away —
 *  the shell's shadow-only ceiling, say — is never recorded, so it is never "restored"
 *  into drawing. Not `visible`: that would take it out of the shadow pass too (see
 *  `CutAway.tsx`). */
export function cutMaterial(m: CuttableMaterial, cut: boolean): void {
  if (cut) {
    if (m.colorWrite === false) return;
    m.userData.__cutDepthWrite = m.depthWrite;
    m.colorWrite = false;
    m.depthWrite = false;
  } else if (m.userData.__cutDepthWrite !== undefined) {
    m.colorWrite = true;
    m.depthWrite = m.userData.__cutDepthWrite;
    delete m.userData.__cutDepthWrite;
  }
}
