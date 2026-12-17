// The finishing that makes a rack of shoes and a rail of clothes read as things someone
// owns: shoes set down toes-out with a trainer's laces and tongue, sleeves creased against
// a shirt's body, cloth woven in stripes or gingham, a rug with a border and a fringe.

import { describe, it, expect } from 'vitest';
import {
  shoePose,
  shoeTrim,
  sleeveCrease,
  SHOE_NUDGE_MAX,
  SHOE_SPLAY_MAX,
  SLEEVES,
  toeSpring,
  TOE_SPRING,
} from '../lib/soft-goods';
import {
  band,
  clothAt,
  CLOTH_PATTERNS,
  garmentPattern,
  PATTERN_DEPTH,
  patternBytes,
  rugAspect,
  rugAt,
  rugFringe,
  rugPattern,
  rugPile,
  RUG_FRINGE_M,
  RUG_PATTERNS,
} from '../lib/cloth-pattern';
import { shoeRow } from '../lib/scene-spec';

const RACKS = ['a', 'rack-1', 'p_7f3c', 'zz-99', 'r', 'q-12'];
const rackShoes = (id: string) => shoeRow({ id, dimMM: [800, 300, 900] });

describe('toeSpring — a sole lifts toward the toe', () => {
  it('is flat under the heel and arch and rises to its full spring at the toe', () => {
    for (const u of [0, 0.3, 0.6, 0.78]) expect(toeSpring(u)).toBe(0);
    expect(toeSpring(1)).toBeCloseTo(TOE_SPRING, 12);
    expect(toeSpring(0.9)).toBeGreaterThan(0);
    expect(toeSpring(0.9)).toBeLessThan(TOE_SPRING);
    let last = 0;
    for (let u = 0.78; u <= 1; u += 0.01) {
      expect(toeSpring(u)).toBeGreaterThanOrEqual(last - 1e-12);
      last = toeSpring(u);
    }
  });
});

describe('shoePose — a pair set down toes-out, never into each other', () => {
  it('each shoe turns toes-out, within the splay, and is nudged within the nudge', () => {
    const yaws = new Set<string>();
    for (const id of RACKS) {
      for (const b of rackShoes(id)) {
        const { yaw, dz } = shoePose(id, b);
        // toes-out: the left shoe (side -1) turns its toe to −x, the right to +x
        expect(Math.sign(yaw)).toBe(b.side);
        expect(Math.abs(yaw)).toBeGreaterThanOrEqual(0.45 * SHOE_SPLAY_MAX - 1e-12);
        expect(Math.abs(yaw)).toBeLessThanOrEqual(SHOE_SPLAY_MAX + 1e-12);
        expect(Math.abs(dz)).toBeLessThanOrEqual(SHOE_NUDGE_MAX + 1e-12);
        yaws.add(yaw.toFixed(5));
      }
    }
    expect(yaws.size).toBeGreaterThan(20);
  });

  it('a sole and its upper are posed alike, and a pair is not posed as a mirror image', () => {
    let differ = 0;
    for (const id of RACKS) {
      const boxes = rackShoes(id);
      const soles = boxes.filter((b) => b.sole);
      const uppers = boxes.filter((b) => !b.sole);
      soles.forEach((s, i) => expect(shoePose(id, uppers[i])).toEqual(shoePose(id, s)));
      for (let i = 0; i + 1 < soles.length; i += 2) {
        const [l, r] = [shoePose(id, soles[i]), shoePose(id, soles[i + 1])];
        if (Math.abs(l.yaw + r.yaw) > 1e-4 || Math.abs(l.dz - r.dz) > 1e-4) differ++;
      }
    }
    expect(differ).toBeGreaterThan(5);
  });

  it('the two shoes of a pair, turned, still do not touch, and every shoe stays on its tier', () => {
    for (const id of RACKS) {
      const soles = rackShoes(id).filter((b) => b.sole);
      // the x extent of a sole turned by yaw about its centre
      const reach = (b: (typeof soles)[number], yaw: number) =>
        (b.size[0] / 2) * Math.cos(yaw) + (b.size[2] / 2) * Math.abs(Math.sin(yaw));
      const zReach = (b: (typeof soles)[number], yaw: number, dz: number) =>
        Math.abs(dz) + (b.size[2] / 2) * Math.cos(yaw) + (b.size[0] / 2) * Math.abs(Math.sin(yaw));
      for (let i = 0; i + 1 < soles.length; i += 2) {
        const [l, r] = [soles[i], soles[i + 1]];
        expect(l.side).toBe(-1);
        expect(r.side).toBe(1);
        const [pl, pr] = [shoePose(id, l), shoePose(id, r)];
        expect(r.pos[0] - reach(r, pr.yaw) - (l.pos[0] + reach(l, pl.yaw))).toBeGreaterThan(0.001);
        // the tier is 300 mm deep: a shoe turned and nudged stays on it
        expect(zReach(l, pl.yaw, pl.dz)).toBeLessThan(0.15);
        expect(zReach(r, pr.yaw, pr.dz)).toBeLessThan(0.15);
      }
    }
  });
});

describe('shoeTrim — a trainer is laced and has a tongue', () => {
  const all = RACKS.flatMap((id) => rackShoes(id).filter((b) => !b.sole).map((b) => ({ id, b })));

  it('only a trainer has laces or a tongue', () => {
    const kinds = new Set<string>();
    for (const { id, b } of all) {
      const t = shoeTrim(b, shoePose(id, b));
      if (b.kind === 'trainer') {
        expect(t.laces).toHaveLength(5);
        expect(t.tongue).toHaveLength(1);
      } else {
        expect(t.laces).toHaveLength(0);
        expect(t.tongue).toHaveLength(0);
      }
      kinds.add(b.kind);
    }
    expect(kinds.has('trainer')).toBe(true);
    expect(kinds.size).toBeGreaterThan(1);
  });

  it('laces cross the vamp in front of the opening, on the upper, within its width', () => {
    for (const { b } of all.filter(({ b }) => b.kind === 'trainer')) {
      const { laces, tongue } = shoeTrim(b, { yaw: 0, dz: 0 });
      const top = b.pos[1] + b.size[1] / 2;
      const zs = laces.map((l) => l.pos[2] - b.pos[2]);
      // heel to toe, ascending, in front of the tongue
      for (let i = 1; i < zs.length; i++) expect(zs[i]).toBeGreaterThan(zs[i - 1]);
      expect(zs[0]).toBeGreaterThan(tongue[0].pos[2] - b.pos[2]);
      for (const l of laces) {
        expect(l.pos[0]).toBeCloseTo(b.pos[0], 12);
        expect(l.pos[1] + l.size[1] / 2).toBeLessThanOrEqual(top + 1e-9);
        expect(l.pos[1]).toBeGreaterThan(b.pos[1]);
        expect(l.size[0]).toBeLessThan(b.size[0]);
      }
      // the tongue rises out of the opening above the laces, and no higher than the shoe
      const t = tongue[0];
      expect(t.pos[1] - t.size[1] / 2).toBeGreaterThan(b.pos[1] - b.size[1] / 2);
      expect(t.pos[1] + t.size[1] / 2).toBeGreaterThan(laces[0].pos[1]);
      expect(t.pos[1] + t.size[1] / 2).toBeLessThanOrEqual(top + 1e-9);
    }
  });

  it('the trim turns and moves with the shoe it is on', () => {
    const { id, b } = all.find(({ b }) => b.kind === 'trainer')!;
    const pose = shoePose(id, b);
    const flat = shoeTrim(b, { yaw: 0, dz: 0 });
    const turned = shoeTrim(b, pose);
    turned.laces.forEach((l, i) => {
      const lz = flat.laces[i].pos[2] - b.pos[2];
      expect(l.rot[1]).toBe(pose.yaw);
      expect(l.pos[0]).toBeCloseTo(b.pos[0] + lz * Math.sin(pose.yaw), 12);
      expect(l.pos[2]).toBeCloseTo(b.pos[2] + pose.dz + lz * Math.cos(pose.yaw), 12);
      expect(l.pos[1]).toBeCloseTo(flat.laces[i].pos[1], 12);
    });
  });
});

describe('sleeveCrease — a sleeve reads as a sleeve', () => {
  it('creases at the seam, only along the sleeve, only on garments with sleeves', () => {
    for (const kind of ['shirt', 'coat'] as const) {
      const sl = SLEEVES[kind]!;
      const mid = (sl.from + sl.to) / 2;
      expect(sleeveCrease(kind, sl.seam, mid)).toBeCloseTo(0.6, 6);
      expect(sleeveCrease(kind, -sl.seam, mid)).toBeCloseTo(0.6, 6);
      // the centre of the body, and the far edge, are untouched
      expect(sleeveCrease(kind, 0, mid)).toBeLessThan(1e-6);
      expect(sleeveCrease(kind, sl.seam - 0.2, mid)).toBeLessThan(0.01);
      // above the shoulder and below the cuff
      expect(sleeveCrease(kind, sl.seam, sl.from - 0.01)).toBe(0);
      expect(sleeveCrease(kind, sl.seam, sl.to + 0.01)).toBe(0);
    }
    for (const kind of ['dress', 'trousers'] as const) {
      for (let s = -1; s <= 1; s += 0.1) expect(sleeveCrease(kind, s, 0.3)).toBe(0);
    }
  });
});

describe('cloth patterns — woven, tiling, a modulation of the cloth\'s own colour', () => {
  it('a band is a band of its duty, ramped across its edges', () => {
    expect(band(0.1, 0.3)).toBe(1);
    expect(band(0.6, 0.3)).toBe(0);
    expect(band(1.1, 0.3)).toBe(1);
    expect(band(0.3, 0.3)).toBeCloseTo(0.5, 12);
    expect(band(0, 0.3)).toBeCloseTo(0.5, 12);
    // the ramp is `soft` wide, centred on the edge
    expect(band(0.31, 0.3)).toBeCloseTo(0.25, 12);
    expect(band(0.32, 0.3)).toBeCloseTo(0, 9);
    expect(band(0.28, 0.3)).toBeCloseTo(1, 9);
    let inside = 0;
    for (let i = 0; i < 1000; i++) inside += band((i + 0.5) / 1000, 0.3);
    expect(inside / 1000).toBeCloseTo(0.3, 2);
  });

  it('plain is the cloth as it is; the others never lighten it, and never go past their depth', () => {
    for (let i = 0; i < 64; i++) for (let j = 0; j < 64; j++) expect(clothAt('plain', i / 64, j / 64)).toBe(1);
    for (const kind of CLOTH_PATTERNS) {
      let lo = 1;
      for (let i = 0; i < 64; i++) {
        for (let j = 0; j < 64; j++) {
          const g = clothAt(kind, i / 64, j / 64);
          expect(g).toBeLessThanOrEqual(1);
          expect(g).toBeGreaterThanOrEqual(PATTERN_DEPTH - 1e-9);
          lo = Math.min(lo, g);
        }
      }
      if (kind === 'stripe' || kind === 'gingham') expect(lo).toBeCloseTo(PATTERN_DEPTH, 2);
      if (kind === 'twill') expect(lo).toBeGreaterThan(0.8);
    }
  });

  it('stripes run one way, gingham crosses, and the crossing is the darkest', () => {
    for (let j = 0; j < 16; j++) expect(clothAt('stripe', 0.1, j / 16)).toBeCloseTo(clothAt('stripe', 0.1, 0), 12);
    expect(clothAt('gingham', 0.05, 0.05)).toBeLessThan(clothAt('gingham', 0.05, 0.18));
    expect(clothAt('gingham', 0.05, 0.18)).toBeLessThan(clothAt('gingham', 0.18, 0.18));
  });

  it('every pattern tiles without a seam', () => {
    const at = (f: (u: number, v: number) => number) => {
      for (let k = 0; k < 32; k++) {
        const t = k / 32;
        expect(f(0, t)).toBeCloseTo(f(1, t), 9);
        expect(f(t, 0)).toBeCloseTo(f(t, 1), 9);
      }
    };
    for (const kind of CLOTH_PATTERNS) at((u, v) => clothAt(kind, u, v));
  });

  it('patternBytes writes grey, opaque, at texel centres', () => {
    const bytes = patternBytes((u, v) => (u < 0.5 ? 0.5 : v), 4);
    expect(bytes).toHaveLength(64);
    for (let i = 0; i < 16; i++) {
      expect(bytes[i * 4]).toBe(bytes[i * 4 + 1]);
      expect(bytes[i * 4]).toBe(bytes[i * 4 + 2]);
      expect(bytes[i * 4 + 3]).toBe(255);
    }
    expect(bytes[0]).toBe(128);
    // row 0, column 3: u = 0.875, v = 0.125
    expect(bytes[3 * 4]).toBe(Math.round(0.125 * 255));
    // row 3, column 3: v = 0.875
    expect(bytes[(3 * 4 + 3) * 4]).toBe(Math.round(0.875 * 255));
    // clamped
    expect(patternBytes(() => 2, 1)[0]).toBe(255);
    expect(patternBytes(() => -1, 1)[0]).toBe(0);
  });

  it('a garment\'s weave: trousers twill, a coat plain, shirts and dresses mostly plain with some stripes and gingham', () => {
    const count = { plain: 0, stripe: 0, gingham: 0, twill: 0 };
    for (let i = 0; i < 400; i++) {
      expect(garmentPattern(`r:${i}`, 'trousers')).toBe('twill');
      expect(garmentPattern(`r:${i}`, 'coat')).toBe('plain');
      count[garmentPattern(`r:${i}`, i % 2 ? 'shirt' : 'dress')]++;
    }
    expect(count.twill).toBe(0);
    expect(count.plain / 400).toBeGreaterThan(0.45);
    expect(count.plain / 400).toBeLessThan(0.65);
    expect(count.stripe / 400).toBeGreaterThan(0.17);
    expect(count.stripe / 400).toBeLessThan(0.33);
    expect(count.gingham / 400).toBeGreaterThan(0.12);
    expect(count.gingham / 400).toBeLessThan(0.28);
    expect(garmentPattern('same', 'shirt')).toBe(garmentPattern('same', 'shirt'));
  });
});

describe('rugs — a pattern of their own, and a fringe at the ends', () => {
  it('every rug pattern is a darkening within its depth, and every kind turns up', () => {
    for (const kind of RUG_PATTERNS) {
      for (let i = 0; i < 40; i++) {
        for (let j = 0; j < 40; j++) {
          const g = rugAt(kind, (i + 0.5) / 40, (j + 0.5) / 40);
          expect(g).toBeLessThanOrEqual(1);
          expect(g).toBeGreaterThanOrEqual(PATTERN_DEPTH - 1e-9);
        }
      }
    }
    const seen = new Set(Array.from({ length: 60 }, (_, i) => rugPattern(`rug-${i}`)));
    expect([...seen].sort()).toEqual([...RUG_PATTERNS].sort());
    expect(rugPattern('rug-x')).toBe(rugPattern('rug-x'));
  });

  it('a bordered rug is darkest at its edge, with a pale line inside the border', () => {
    const edge = rugAt('border', 0.03, 0.5);
    const line = rugAt('border', 0.078, 0.5);
    const field = rugAt('border', 0.5, 0.5);
    expect(edge).toBeLessThan(field);
    expect(line).toBe(1);
    expect(rugAt('lattice', 0.02, 0.5)).toBeLessThan(rugAt('lattice', 0.3, 0.37));
  });

  it('a long rug\'s border is as deep on the ends as on the sides, and its bands run across it', () => {
    const aspect = 1.5;
    // the outer band ends 0.07 of a width in from every edge: on the ends that is 0.07/1.5 of v
    const atSide = (t: number) => rugAt('border', t, 0.5, aspect);
    const atEnd = (t: number) => rugAt('border', 0.5, t / aspect, aspect);
    for (const t of [0.03, 0.06, 0.078, 0.092]) expect(atEnd(t)).toBeCloseTo(atSide(t), 12);
    // kilim bands vary along the length and not across it
    for (let i = 0; i < 10; i++) expect(rugAt('bands', i / 10, 0.37, aspect)).toBe(rugAt('bands', 0, 0.37, aspect));
    let changes = 0;
    for (let i = 1; i < 200; i++) if (Math.abs(rugAt('bands', 0.5, i / 200, aspect) - rugAt('bands', 0.5, (i - 1) / 200, aspect)) > 0.05) changes++;
    expect(changes).toBeGreaterThan(4);
    expect(rugAspect([2400, 1600, 10])).toBe(1.5);
    expect(rugAspect([1600, 2400, 10])).toBe(1.5);
  });

  it('the fringe runs along both short ends, beyond the pile, evenly', () => {
    for (const dim of [[2000, 1400, 10], [1400, 2000, 10], [900, 600, 8], [3000, 2400, 12]]) {
      const f = rugFringe(dim);
      const [w, d] = [dim[0] / 1000, dim[1] / 1000];
      const shortAlongX = w <= d;
      const run = shortAlongX ? w : d;
      const reach = shortAlongX ? d : w;
      expect(f.length % 2).toBe(0);
      expect(f.length / 2).toBe(Math.floor((run - 0.04) / 0.012));
      const across = f.map((t) => (shortAlongX ? t.pos[0] : t.pos[2]));
      const out = f.map((t) => (shortAlongX ? t.pos[2] : t.pos[0]));
      const len = f.map((t) => (shortAlongX ? t.size[2] : t.size[0]));
      for (let i = 0; i < f.length; i++) {
        expect(Math.abs(across[i])).toBeLessThan(run / 2 - 0.015);
        // the tassel runs from the pile's end to the rug's declared edge, and no further
        expect(Math.abs(out[i]) + len[i] / 2).toBeCloseTo(reach / 2, 12);
        expect(len[i]).toBe(RUG_FRINGE_M);
        expect(f[i].pos[1] - f[i].size[1] / 2).toBeCloseTo(0, 12);
      }
      expect(out.filter((o) => o < 0)).toHaveLength(f.length / 2);
      // even spacing along an end
      const first = across.slice(0, f.length / 2);
      const step = first[1] - first[0];
      for (let i = 2; i < first.length; i++) expect(first[i] - first[i - 1]).toBeCloseTo(step, 12);
      expect(step).toBeGreaterThan(0.011);
      expect(step).toBeLessThan(0.0125);
    }
  });

  it('the pile and the fringe together are the rug the plan draws', () => {
    expect(rugPile([2000, 1400, 10])).toEqual([2 - 2 * RUG_FRINGE_M, 1.4]);
    expect(rugPile([1400, 2000, 10])).toEqual([1.4, 2 - 2 * RUG_FRINGE_M]);
    for (const dim of [[2000, 1400, 10], [1400, 2000, 10], [900, 600, 8]]) {
      const [pw, pd] = rugPile(dim);
      const f = rugFringe(dim);
      const maxX = Math.max(pw / 2, ...f.map((t) => Math.abs(t.pos[0]) + t.size[0] / 2));
      const maxZ = Math.max(pd / 2, ...f.map((t) => Math.abs(t.pos[2]) + t.size[2] / 2));
      expect(maxX).toBeCloseTo(dim[0] / 2000, 12);
      expect(maxZ).toBeCloseTo(dim[1] / 2000, 12);
    }
  });
});
