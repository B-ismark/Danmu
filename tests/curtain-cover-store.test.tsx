// @vitest-environment jsdom
//
// The cover answer the renderers read is the one for what is DRAWN. A curtain toggled out
// of view with the eye button hides nothing, so its window must go back to real glass —
// the review that found this called it the worse direction of the two, glass in plain
// view drawn as the cheap sheet.
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { curtainCoverFor } from '@/lib/room-scene';
import type { ScenePart } from '@/lib/scene-spec';

const part = (id: string, shape: string, pos: [number, number, number], dimMM: [number, number, number]) =>
  ({ id, shape, category: shape, label: id, pos, rot: 0, dimMM }) as unknown as ScenePart;

const win = part('w', 'window', [0, 1.3, 0], [1200, 100, 1400]);
const cur = part('c', 'curtain', [0, 1.3, 0.1], [1600, 80, 2200]);

describe('curtain cover against the store', () => {
  it('a drawn curtain hides its window and is backlit', () => {
    const cover = curtainCoverFor([win, cur], 2.8, {}, {}, {}, {}, {});
    expect([...cover.hidden]).toEqual(['w']);
    expect([...cover.backlit]).toEqual(['c']);
  });

  it('a curtain toggled out of view hides nothing and glows at nothing', () => {
    const cover = curtainCoverFor([win, cur], 2.8, {}, {}, {}, {}, { c: true });
    expect(cover.hidden.size).toBe(0);
    expect(cover.backlit.size).toBe(0);
  });

  it('follows a curtain dragged off the window', () => {
    const cover = curtainCoverFor([win, cur], 2.8, { c: [2.5, 1.3, 0.1] }, {}, {}, {}, {});
    expect(cover.hidden.size).toBe(0);
  });

  it('answers from the memo while nothing it reads has changed', () => {
    const positions = {};
    const hidden = {};
    const a = curtainCoverFor([win, cur], 2.8, positions, {}, {}, {}, hidden);
    // same slices by identity, but fresh empties elsewhere would be a different key
    expect(curtainCoverFor([win, cur], 2.8, positions, {}, {}, {}, hidden)).not.toBe(a);
    const parts = [win, cur];
    const rot = {};
    const dims = {};
    const pids = {};
    const b = curtainCoverFor(parts, 2.8, positions, rot, dims, pids, hidden);
    expect(curtainCoverFor(parts, 2.8, positions, rot, dims, pids, hidden)).toBe(b);
  });
});
