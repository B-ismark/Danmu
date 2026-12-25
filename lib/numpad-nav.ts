// The number pad flies the 3D camera, in the layout every 3D tool shares (Blender's):
//
//      7 top      8 up       9 other side
//      4 left     5 —        6 right
//      1 front    2 down     3 side
//      0 corner              . fly to the selection        + / −  zoom
//
// Matched on `e.code`, the physical key, never on `e.key`. With Num Lock off the same
// keys arrive as ArrowUp, Home, PageUp and — on the dot — `Delete`, so reading the
// character would make a lock light nobody looks at decide whether a press moves the
// camera, pans it, or removes the furniture. `KeyboardShortcuts` asks
// `isNumpadCameraKey` before it honours a Delete for that reason.
//
// 5 has no job: elsewhere it switches perspective off, and this room has one lens.

/** Held: the camera moves for as long as the key is down. */
export type NumpadHold = 'orbit-left' | 'orbit-right' | 'orbit-up' | 'orbit-down' | 'zoom-in' | 'zoom-out';
/** Pressed: one flight per press. */
export type NumpadPress = 'front' | 'side' | 'top' | 'iso' | 'opposite' | 'frame';

const HOLD: Record<string, NumpadHold> = {
  Numpad4: 'orbit-left',
  Numpad6: 'orbit-right',
  Numpad8: 'orbit-up',
  Numpad2: 'orbit-down',
  NumpadAdd: 'zoom-in',
  NumpadSubtract: 'zoom-out',
};

const PRESS: Record<string, NumpadPress> = {
  Numpad1: 'front',
  Numpad3: 'side',
  Numpad7: 'top',
  Numpad0: 'iso',
  Numpad9: 'opposite',
  NumpadDecimal: 'frame',
};

type KeyLike = Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'metaKey' | 'altKey'>;

/** Ctrl and Cmd belong to the browser (Ctrl + is page zoom, Ctrl 1 a tab), and Alt plus
 *  the pad is how Windows types a character. Shift is let through: it only flips Num Lock. */
const modified = (e: KeyLike) => e.ctrlKey || e.metaKey || e.altKey;

export function numpadHold(e: KeyLike): NumpadHold | null {
  return modified(e) ? null : (HOLD[e.code] ?? null);
}

export function numpadPress(e: KeyLike): NumpadPress | null {
  return modified(e) ? null : (PRESS[e.code] ?? null);
}

export function isNumpadCameraKey(e: KeyLike): boolean {
  return numpadHold(e) !== null || numpadPress(e) !== null;
}
