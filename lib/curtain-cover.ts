// Which windows a curtain hides, and which curtains have a window behind them.
//
// Two renderers ask the same geometric question from opposite sides. A window's glass is
// the one transmissive material in a room, and three runs a whole extra pass to draw it
// whenever it is in view, curtain or no curtain: a pane hidden behind a closed curtain
// costs that pass and shows nothing. So a window covered by a curtain draws its glass
// with the plain translucent material, and a room whose every window is curtained runs
// no transmission pass at all. And a curtain with daylight behind it glows a little, as
// cloth does against a window.
//
// Pure, on resolved parts, so the answer follows a drag and a test can reach it.

import type { ScenePart } from './scene-spec';
import { worldToLocal } from './geometry';

/** How far in front of a window's centre plane a curtain may hang and still be "on" it. */
const MAX_STANDOFF_M = 0.5;
/** How far the two may be turned from each other and still be one wall's pair. */
const MAX_TURN_RAD = (5 * Math.PI) / 180;
/** A window is hidden only when ALL of its face is behind curtains: drawing visible glass
 *  as the cheap sheet is the worse mistake, so there is no tolerance for a corner. */
export const HIDDEN_SHARE = 1;
/** For hiding, a curtain this far or less in front of the glass: further out, the gap
 *  behind it is open to a view from the side. */
export const HIDE_STANDOFF_M = 0.15;
/** How steeply, from straight on, someone in the room may look past a curtain's edge at the
 *  glass behind it: the curtain must reach `gap · tan` beyond each edge of the window. */
const VIEW_TAN = Math.tan((60 * Math.PI) / 180);
/** A curtain is backlit once it covers this share of some window. */
export const BACKLIT_SHARE = 0.25;

const turnBetween = (a: number, b: number) => {
  const t = (((a - b) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI;
  return Math.abs(t);
};

/** The window-face rectangle a curtain covers, in the window's own frame, or null. With
 *  `strict`, the rectangle it covers from every angle in the room: only close enough to
 *  the glass, and shrunk by the sight line past each of its edges across the gap behind it. */
function coverRect(win: ScenePart, cur: ScenePart, strict = false): [number, number, number, number] | null {
  // An OPEN curtain is gathered into a stack at each end of its rod: the window between
  // is clear, so it neither hides the glass nor glows with the light behind it. Counted as
  // covering nothing — the stacks' slivers are not worth the cheap glass's risk.
  if (cur.curtainOpen) return null;
  if (turnBetween(win.rot, cur.rot) > MAX_TURN_RAD) return null;
  const [lx, lz] = worldToLocal(win.rot, cur.pos[0] - win.pos[0], cur.pos[2] - win.pos[2]);
  // in front of the window (its +Z is the room), not behind it or across the room
  if (lz <= 0 || lz > (strict ? HIDE_STANDOFF_M : MAX_STANDOFF_M)) return null;
  // the open gap between the glass (the window's centre plane) and the curtain's back
  const gap = Math.max(0, lz - cur.dimMM[1] / 2000);
  const m = strict ? gap * VIEW_TAN : 0;
  const ww = win.dimMM[0] / 2000;
  const wh = win.dimMM[2] / 2000;
  const cw = cur.dimMM[0] / 2000;
  const ch = cur.dimMM[2] / 2000;
  const dy = cur.pos[1] - win.pos[1];
  const x0 = Math.max(-ww, lx - cw + m);
  const x1 = Math.min(ww, lx + cw - m);
  const y0 = Math.max(-wh, dy - ch + m);
  const y1 = Math.min(wh, dy + ch - m);
  return x1 > x0 && y1 > y0 ? [x0, x1, y0, y1] : null;
}

/** Share of a window's face behind the given curtains. Overlapping curtains are counted
 *  once: the face is sampled on a grid rather than the rectangles summed. */
export function coveredShare(win: ScenePart, curtains: readonly ScenePart[], strict = false): number {
  const rects = curtains.map((c) => coverRect(win, c, strict)).filter((r): r is [number, number, number, number] => r !== null);
  if (rects.length === 0) return 0;
  const ww = win.dimMM[0] / 2000;
  const wh = win.dimMM[2] / 2000;
  const N = 24;
  let hit = 0;
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      // strict: corner to corner, so a sliver along an edge cannot fall between samples
      const x = strict ? Math.min(ww, -ww + (i / (N - 1)) * 2 * ww) : -ww + ((i + 0.5) / N) * 2 * ww;
      const y = strict ? Math.min(wh, -wh + (j / (N - 1)) * 2 * wh) : -wh + ((j + 0.5) / N) * 2 * wh;
      if (rects.some(([x0, x1, y0, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1)) hit++;
    }
  }
  return hit / (N * N);
}

const isWindow = (p: ScenePart) => p.shape === 'window';
const isCurtain = (p: ScenePart) => p.shape === 'curtain';

/** Ids of windows whose glass nobody in the room can see: every point of it behind a
 *  curtain, from any angle. Pass only the parts that are drawn — a hidden curtain hides
 *  nothing. */
export function hiddenWindows(parts: readonly ScenePart[]): Set<string> {
  const curtains = parts.filter(isCurtain);
  const out = new Set<string>();
  if (curtains.length === 0) return out;
  for (const w of parts) if (isWindow(w) && coveredShare(w, curtains, true) >= HIDDEN_SHARE) out.add(w.id);
  return out;
}

/** Ids of curtains hanging over a window. */
export function backlitCurtains(parts: readonly ScenePart[]): Set<string> {
  const windows = parts.filter(isWindow);
  const out = new Set<string>();
  for (const c of parts) if (isCurtain(c) && windows.some((w) => coveredShare(w, [c]) >= BACKLIT_SHARE)) out.add(c.id);
  return out;
}

/** The strongest a curtain glows, as a share of its own colour, with the sun well up. */
export const MAX_GLOW = 0.22;
/** The sun's height at which the glow is full. */
const FULL_GLOW_DEG = 25;

/** How much a curtain glows: nothing unless there is a window behind it and the sun is
 *  up, then rising with the sun to `MAX_GLOW`. */
export function curtainGlow(backlit: boolean, sunElevationDeg: number): number {
  if (!backlit) return 0;
  return MAX_GLOW * Math.max(0, Math.min(1, sunElevationDeg / FULL_GLOW_DEG));
}
