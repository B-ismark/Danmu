// Seeded variation between instances of one thing — the books on a shelf, the shoes on a
// rack, the clothes on a rail — so a set reads as things someone collected rather than one
// thing copied. Every draw is a pure function of an id and a salt (`softHash`), so a room
// looks the same after a reload and adding a draw for one property never shifts another.
//
// It varies AROUND a colour, never instead of it: a lightness offset of a few percent keeps
// each palette tone recognisably itself, which is what the user's palette promises.

import { softHash } from './soft-goods';

/** A signed draw in [-1, 1), stable for `id` and `salt`. */
export function signed(id: string, salt: string): number {
  return softHash(id, salt) * 2 - 1;
}

/** A lightness offset, in `shade`'s percent, for one of `count` tones drawn from a tone
 *  index: the index's low part picks the palette entry (`tone % count`) and its high part
 *  picks how far that entry is lightened or darkened, in `steps`
 *  even steps across ±`pct`. So two shoes of one palette colour still differ, with no new
 *  random draw and nothing new to persist.
 *
 *  Only for an index whose high part nothing else reads. A garment's does — `garmentKind`
 *  reads `floor(tone / 8)` — so a garment's lightness tied to it would be tied to its kind
 *  (short trousers only ever came out at two of the five shades); garments draw their own
 *  with `signed`. A shoe's kind is a separate draw, so shoes may use this. */
export function toneLightness(tone: number, count: number, pct: number, steps = 5): number {
  const k = Math.floor(tone / count) % steps;
  return steps > 1 ? -pct + (2 * pct * k) / (steps - 1) : 0;
}
