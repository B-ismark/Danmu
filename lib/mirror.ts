// Where a mirror's reflecting surface goes, and when it is worth drawing.
//
// On "Best looking" a mirror reflects the room: a plane laid a hair in front of its glass
// renders the scene again from the mirrored camera. That is
// a whole extra pass of the room per mirror, which three's `Reflector` makes only while the
// mirror is in view and turned toward the camera. Pure, so the pane can be tested against
// the glass it covers; the renderer is `components/three/MirrorGlass.tsx`.

import { mirrorForm, ovalMirrorForm, type HardPart } from './hard-goods';

/** How far in front of the glass the reflecting plane sits: enough to win the depth test
 *  against the glass at any distance the camera reaches, too little to see. */
export const PANE_LIFT_M = 0.0005;

export type MirrorPane =
  | { shape: 'rect'; w: number; h: number; x: number; y: number; z: number }
  /** A polygon of `segments` sides inscribed in the glass disc's own, so it never reaches
   *  past the disc's flat edges; an oval mirror's renderer stretches it to the height, as
   *  it does the glass under it. */
  | { shape: 'circle'; r: number; segments: number; x: number; y: number; z: number };

/** How many sides `HardParts` gives a disc (`DynamicPart.tsx`, its `cylinderGeometry`). */
export const DISC_SEGMENTS = 28;

/** The reflecting surface over a mirror's glass, read off the same form that draws the
 *  glass, so the two cannot drift: exactly the glass's face, `PANE_LIFT_M` in front of it. */
export function mirrorPane(dimMM: readonly number[], oval: boolean): MirrorPane {
  const parts: HardPart[] = oval ? ovalMirrorForm(dimMM) : mirrorForm(dimMM);
  const glass = parts.find((p) => p.key === 'glass');
  if (!glass) throw new Error('a mirror form without its glass');
  if (glass.kind === 'disc') {
    // The cylinder's polygon and the pane's need not start at the same angle, so the pane
    // is the circle INSCRIBED in the disc's polygon: inside every one of its flat edges.
    return {
      shape: 'circle',
      r: glass.r * Math.cos(Math.PI / DISC_SEGMENTS),
      segments: DISC_SEGMENTS * 2,
      x: glass.pos[0],
      y: glass.pos[1],
      z: glass.pos[2] + glass.t / 2 + PANE_LIFT_M,
    };
  }
  if (glass.kind === 'box') {
    return {
      shape: 'rect',
      w: glass.size[0],
      h: glass.size[1],
      x: glass.pos[0],
      y: glass.pos[1],
      z: glass.pos[2] + glass.size[2] / 2 + PANE_LIFT_M,
    };
  }
  throw new Error(`a mirror's glass drawn as a ${glass.kind}`);
}

type Vec3 = readonly [number, number, number];

/** Where three's `Reflector` puts the eye it draws a mirror's reflection from: the
 *  camera mirrored through the pane's plane (`Reflector.js`, `view.reflect(normal)
 *  .negate()` plus the pane's position, which is `eye + 2(v·n)n` for `v = pane − eye`).
 *  `null` when the pane faces away from the camera, which is where the Reflector returns
 *  without drawing — so nothing has to be prepared for a pass that will not happen. The
 *  cut-away is re-asked from this eye (`lib/cut-away-reveal.ts`). */
export function mirroredEye(eye: Vec3, pane: Vec3, normal: Vec3): [number, number, number] | null {
  const v = [pane[0] - eye[0], pane[1] - eye[1], pane[2] - eye[2]];
  const d = v[0] * normal[0] + v[1] * normal[1] + v[2] * normal[2];
  if (d > 0) return null;
  return [eye[0] + 2 * d * normal[0], eye[1] + 2 * d * normal[1], eye[2] + 2 * d * normal[2]];
}
