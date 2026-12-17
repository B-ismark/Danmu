import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import {
  cutInPass,
  cutMaterial,
  MIRROR_WALL_BAND_M,
  onMirrorWall,
  registerCutAwayHider,
  withCutAwaySeenFrom,
  type Eye,
  type MirrorView,
} from '@/lib/cut-away-reveal';
import { mirroredEye } from '@/lib/mirror';
import { cutAwayWithWall } from '@/lib/near-wall';

/** A hider that records the eye of every pass it was asked from. */
function hider() {
  const asked: Array<Eye | null> = [];
  const off = registerCutAwayHider({ seenFrom: (v) => asked.push(v ? v.eye : null) });
  return { asked, off };
}
/** A pass from this eye; the pane is beside the point for the stack. */
const at = (eye: Eye): MirrorView => ({ eye, pane: [0, 0, 0], normal: [0, 0, 1] });

describe('a mirror pass asks the cut-away again from its own eye', () => {
  it('applies the eye for the pass and hands back to the main camera after', () => {
    const a = hider();
    const b = hider();
    const eye: Eye = [1, 2, 3];
    const during = withCutAwaySeenFrom(at(eye), () => [a.asked.at(-1), b.asked.at(-1)]);
    expect(during).toEqual([eye, eye]);
    expect(a.asked).toEqual([eye, null]);
    expect(b.asked).toEqual([eye, null]);
    a.off();
    b.off();
  });

  it('returns what the pass returns', () => {
    expect(withCutAwaySeenFrom(at([0, 0, 0]), () => 42)).toBe(42);
  });

  it('a mirror inside a mirror puts back the OUTER eye, not the main camera', () => {
    const a = hider();
    const outer: Eye = [1, 0, 0];
    const inner: Eye = [2, 0, 0];
    withCutAwaySeenFrom(at(outer), () => {
      withCutAwaySeenFrom(at(inner), () => undefined);
      // the rest of the outer pass draws as the outer eye sees it
      expect(a.asked.at(-1)).toEqual(outer);
    });
    expect(a.asked).toEqual([outer, inner, outer, null]);
    a.off();
  });

  it('hands back even when the pass throws, and the next pass starts clean', () => {
    const a = hider();
    expect(() =>
      withCutAwaySeenFrom(at([1, 1, 1]), () => {
        throw new Error('lost context');
      }),
    ).toThrow('lost context');
    expect(a.asked.at(-1)).toBeNull();
    withCutAwaySeenFrom(at([5, 5, 5]), () => undefined);
    expect(a.asked.slice(-2)).toEqual([[5, 5, 5], null]);
    a.off();
  });

  it('a piece that has unmounted is not asked', () => {
    const a = hider();
    a.off();
    withCutAwaySeenFrom(at([0, 0, 0]), () => undefined);
    expect(a.asked).toEqual([]);
  });
});

describe("the mirror's eye is three's Reflector's", () => {
  /** `Reflector.js`'s own steps, on three's own vectors. */
  function reflectorEye(eye: Eye, pane: Eye, n: Eye) {
    const p = new Vector3(...pane);
    const view = new Vector3().subVectors(p, new Vector3(...eye));
    if (view.dot(new Vector3(...n)) > 0) return null;
    return view.reflect(new Vector3(...n)).negate().add(p).toArray();
  }

  it('agrees with it on a sweep of eyes and panes', () => {
    const n: Eye = [Math.SQRT1_2, 0, Math.SQRT1_2];
    for (const eye of [
      [4, 1.2, 1],
      [-1, 3, 6],
      [0.5, 0.5, 0.5],
      [10, -2, -3],
      // behind the pane: the Reflector skips these, and so must we
      [-3, 1, -3],
      [-0.5, 0, -1],
    ] as Eye[]) {
      const ours = mirroredEye(eye, [0, 1, 0], n);
      const theirs = reflectorEye(eye, [0, 1, 0], n);
      if (theirs === null) expect(ours).toBeNull();
      else ours!.forEach((v, i) => expect(v).toBeCloseTo(theirs[i], 9));
    }
  });

  it('puts the eye as far behind the pane as the camera stands in front of it', () => {
    expect(mirroredEye([0, 1.5, 3], [0, 1, -2], [0, 0, 1])).toEqual([0, 1.5, -7]);
  });

  it('none when the pane faces away — the Reflector does not draw then', () => {
    expect(mirroredEye([0, 1, -5], [0, 1, -2], [0, 0, 1])).toBeNull();
  });

  it('an eye in the plane of the glass still gets a pass, as the Reflector gives it one', () => {
    expect(mirroredEye([3, 1, -2], [0, 1, -2], [0, 0, 1])).toEqual([3, 1, -2]);
  });
});

describe('the corner view: pieces agree with the plaster behind them', () => {
  // A 6 × 4 room. Walls as RoomShell lays them: the north wall at z = -2 faces +z (yaw 0),
  // the south at z = +2 faces -z (yaw π), the east at x = +3 faces -x (yaw -π/2).
  const north = { pos: [0, 0, -2] as Eye, yaw: 0 };
  const south = { pos: [0, 0, 2] as Eye, yaw: Math.PI };
  const east = { pos: [3, 0, 0] as Eye, yaw: -Math.PI / 2 };
  const cuts = (eye: Eye, w: { pos: Eye; yaw: number }) => cutAwayWithWall(eye, w.pos, w.yaw, 0);

  // The default dollhouse corner: outside the south AND east walls.
  const camera: Eye = [5, 2.5, 5];
  // A mirror on the north wall, facing into the room.
  const eye = mirroredEye(camera, [0, 1.2, -2], [0, 0, 1])!;

  it('the camera cuts both near walls', () => {
    expect(cuts(camera, south)).toBe(true);
    expect(cuts(camera, east)).toBe(true);
    expect(cuts(camera, north)).toBe(false);
  });

  it('the mirror sees the wall it faces from inside, so its curtain belongs in the glass', () => {
    expect(cuts(eye, south)).toBe(false);
  });

  it('but the side wall from OUTSIDE still — its plaster stays culled, so its pieces stay hidden', () => {
    // The first version revealed every piece for the pass and hung this wall's curtain
    // and skirting in the glass over the outdoors.
    expect(cuts(eye, east)).toBe(true);
  });
});

describe("what a piece is in a mirror's pass", () => {
  // The north-wall mirror of the corner view above: pane at z = -2, facing +z.
  const view: MirrorView = { eye: [5, 2.5, -9], pane: [0, 1.2, -1.98], normal: [0, 0, 1] };
  const always = () => true;
  const never = () => false;

  it("outside every pass it is the main camera's answer, both ways", () => {
    expect(cutInPass(null, true, [3, 1, 0], -Math.PI / 2, never)).toBe(true);
    expect(cutInPass(null, false, [3, 1, 0], -Math.PI / 2, always)).toBe(false);
  });

  it("in a pass it is the mirror's eye's answer, whatever the main camera said", () => {
    const asked: Eye[] = [];
    expect(cutInPass(view, false, [3, 1, 0], -Math.PI / 2, (e) => (asked.push(e), true))).toBe(true);
    expect(cutInPass(view, true, [3, 1, 0], -Math.PI / 2, never)).toBe(false);
    expect(asked).toEqual([view.eye]);
  });

  it("never on the mirror's own wall — the eye is behind it, and a real mirror shows a sconce beside it", () => {
    // A sconce on the north wall beside the glass, 100 mm proud of it.
    const sconce: Eye = [1.2, 1.6, -1.9];
    expect(onMirrorWall(view, sconce, 0)).toBe(true);
    expect(cutInPass(view, false, sconce, 0, always)).toBe(false);
    // and the wall's skirting, laid at the plaster
    expect(cutInPass(view, false, [0, 0, -2], 0, always)).toBe(false);
  });

  it('only that wall: not the opposite one, not a side one, not a piece out in the room', () => {
    expect(onMirrorWall(view, [0, 1, 2], Math.PI)).toBe(false); // south wall, facing back at it
    expect(onMirrorWall(view, [3, 1, -1.9], -Math.PI / 2)).toBe(false); // east wall, by the corner
    expect(onMirrorWall(view, [0, 0.4, -1.98 + MIRROR_WALL_BAND_M + 0.01], 0)).toBe(false); // same way, out in the room
    expect(onMirrorWall(view, [0, 0.4, -1.98 + MIRROR_WALL_BAND_M - 0.01], 0)).toBe(true);
    expect(onMirrorWall(view, [0, 0.4, -1.98 - MIRROR_WALL_BAND_M + 0.01], 0)).toBe(true);
    expect(onMirrorWall(view, [0, 0.4, -1.98 - MIRROR_WALL_BAND_M - 0.01], 0)).toBe(false);
  });
});

describe('a material through the cut-away and back', () => {
  const mat = (colorWrite: boolean, depthWrite: boolean) => ({ colorWrite, depthWrite, userData: {} as { __cutDepthWrite?: boolean } });

  it('stops drawing and comes back as it was', () => {
    for (const depth of [true, false]) {
      const m = mat(true, depth);
      cutMaterial(m, true);
      expect([m.colorWrite, m.depthWrite]).toEqual([false, false]);
      cutMaterial(m, false);
      expect([m.colorWrite, m.depthWrite]).toEqual([true, depth]);
      expect(m.userData.__cutDepthWrite).toBeUndefined();
    }
  });

  it('cutting twice keeps the ORIGINAL depth write, not the cut one', () => {
    const m = mat(true, true);
    cutMaterial(m, true);
    cutMaterial(m, true);
    cutMaterial(m, false);
    expect(m.depthWrite).toBe(true);
  });

  it('a material that never drew colour is never brought back', () => {
    const m = mat(false, false);
    cutMaterial(m, true);
    cutMaterial(m, false);
    expect(m.colorWrite).toBe(false);
  });

  it('restoring one that was never cut changes nothing', () => {
    const m = mat(true, false);
    cutMaterial(m, false);
    expect([m.colorWrite, m.depthWrite]).toEqual([true, false]);
  });
});

describe('the hiders and the mirror are wired', () => {
  const src = (p: string) => readFileSync(p, 'utf8');
  it('both hiders register, and the mirror asks from its eye', () => {
    expect(src('components/three/CutAway.tsx')).toContain('registerCutAwayHider(');
    expect(src('components/three/RoomShell.tsx')).toContain('registerCutAwayHider(');
    expect(src('components/three/MirrorGlass.tsx')).toContain('withCutAwaySeenFrom({ eye, pane, normal }');
  });
  it("both hand the main camera's answer back through cutInPass, not its opposite", () => {
    const s = src('components/three/RoomShell.tsx');
    expect(s).toContain('shown.current = g.visible;');
    expect(s).toContain('g.visible = !cutInPass(view, !shown.current,');
    expect(src('components/three/CutAway.tsx')).toContain('const cut = cutInPass(view, was.current,');
  });
});
