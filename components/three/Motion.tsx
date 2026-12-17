'use client';

// Subtle idle motion helpers — the fan blades, the plants' sway and leaf flutter, a
// curtain lifting in the breeze, dust in a sunbeam (SunMotes.tsx) and, at night, a
// candle's flame are the ONLY things in this scene that move without the user touching
// anything.
// Each one keeps the canvas drawing while it is mounted and moving, so a new one is a
// cost every room containing it pays: the candle's flicker is mounted only after dark,
// when a candle would be lit, for exactly that reason.
//
// The canvas runs frameloop="demand" (see Room.tsx): a frame is rendered only
// when something asks for one. React-driven changes invalidate automatically,
// but an imperative per-tick mutation like these does not — so something has to
// keep asking, or the animation stops dead after one frame. When these unmount
// nobody asks and the canvas goes quiet, which is the entire point of on-demand
// rendering.
//
// **That ask is CAPPED rather than made from inside the frame.** It used to be
// `invalidate()` at the end of each `useFrame`, which is self-perpetuating: the
// loop then runs at whatever the display can do, so a room with one ceiling fan
// paid a full N8AO + SMAA + shadow pass 144 times a second on a 144 Hz monitor —
// for a fan turning at 23 RPM. That is also why the tab you are LEAVING is hot
// when you switch to the plan, which was reported as the switch being slow.
//
// 60 Hz, and the number is chosen rather than tuned. It is the cadence this
// motion was written and looked at on, so capping there cannot make it look worse
// than it already does on an ordinary 60 Hz machine, while a 144 Hz or 240 Hz
// display stops paying two to four times over for the same animation. A lower cap
// is tempting and was rejected: nothing here aliases (the fan moves 2.3° per
// frame at 60 Hz against the ~45° Nyquist limit for a four-blade wheel, and the
// plants' Sway periods run about 6–8 seconds, from `swayFor`), but a 0.5 m blade tip
// travels ~20 mm per frame at 60 Hz and ~40 mm at 30, and judder on a spinning
// object is a look, not a measurement — so the safe direction is to cap at the
// familiar rate and not to invent a new one.
//
// Both animations are cadence-independent by construction, which is what makes
// the cap safe: `Spin` integrates `dt`, and `Sway` reads absolute elapsed time.
// Neither changes speed or phase when the frame rate does. And when something
// else is already driving the loop — an orbit drag, a piece being moved — frames
// arrive faster than 60 Hz and both stay correct.
//
// The View panel's 'Gentle motion' switch (`useStudio.ambient`) stills all of it the same
// way, and a hidden tab asks for no frames at all.
//
// Under prefers-reduced-motion the children render dead still. That is the
// accessible behaviour AND the reason those users get a genuinely idle canvas:
// no ticks, no invalidate, no repaint. (The CSS block in globals.css cannot
// reach JS-driven motion, so this check has to be explicit.)

import { useEffect, useRef, type ReactNode } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Group, Mesh, MeshStandardMaterial } from 'three';
import { curtainLift, flicker, gust } from '@/lib/ambient';
import { useCurtainBacklit } from '@/lib/room-scene';
import { useStudio } from '@/lib/store';

// Resolved once per session and cached at module scope — a motion preference
// does not change often enough to justify a matchMedia listener inside every
// animated part. Lazy so it is never touched during SSR.
let _reduced: boolean | null = null;
export function reducedMotion(): boolean {
  if (_reduced === null) {
    _reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
  }
  return _reduced;
}

/** Whether idle motion is off: the reader asked for reduced motion, or switched it off in
 *  View. One answer for every animated thing, so the switch cannot miss one. */
export function useStill(): boolean {
  const ambient = useStudio((s) => s.ambient);
  return reducedMotion() || !ambient;
}

// Cap the step so a long idle (or a backgrounded tab, where rAF stops) doesn't
// arrive as one huge delta and snap the fan a quarter turn.
const MAX_STEP = 0.1;

/** The ceiling on how often idle motion asks for a frame. See the note above. */
const MOTION_HZ = 60;

/** One timer per canvas, however many animated parts are mounted.
 *
 *  Keyed on the canvas's own `invalidate`, which is stable for the lifetime of a
 *  root, so every `Spin` and `Sway` in one scene shares a single interval and a
 *  single refcount. Per-instance timers would work — they all call the same
 *  function — but a room with a fan and three plants would then run
 *  five timers to schedule one frame, and the first person to read that would
 *  reasonably assume it was five times the work. */
const tickers = new Map<() => void, { n: number; id: number }>();

export function useMotionTick(invalidate: () => void, active: boolean): void {
  useEffect(() => {
    if (!active) return;
    let entry = tickers.get(invalidate);
    if (!entry) {
      // A hidden tab draws nothing anyone sees, so it asks for nothing: the interval keeps
      // running (throttled by the browser) but stops requesting frames.
      entry = { n: 0, id: window.setInterval(() => { if (!document.hidden) invalidate(); }, 1000 / MOTION_HZ) };
      tickers.set(invalidate, entry);
    }
    entry.n += 1;
    const mine = entry;
    return () => {
      mine.n -= 1;
      if (mine.n <= 0) {
        window.clearInterval(mine.id);
        tickers.delete(invalidate);
      }
    };
  }, [invalidate, active]);
}

/** Continuous spin about Y (ceiling fan blades). */
export function Spin({ speed = 1, children }: { speed?: number; children: ReactNode }) {
  const ref = useRef<Group>(null);
  const invalidate = useThree((s) => s.invalidate);
  const still = useStill();
  useMotionTick(invalidate, !still);
  useFrame((_, dt) => {
    if (still || !ref.current) return;
    // Integrated from `dt`, so the fan turns at `speed` rad/s whatever the frame
    // rate is. Do NOT invalidate here — that is the uncapped loop this cap replaced.
    ref.current.rotation.y += Math.min(dt, MAX_STEP) * speed;
  });
  return <group ref={ref}>{children}</group>;
}

/** Gentle oscillation about an axis (plant sway). Phase is
 *  seeded so multiple instances don't move in lockstep. */
export function Sway({
  amp = 0.04,
  speed = 1.1,
  axis = 'z',
  phase = 0,
  gustSeed,
  children,
}: {
  amp?: number;
  speed?: number;
  axis?: 'x' | 'z';
  phase?: number;
  /** When given, the swing swells and settles with the room's breeze (`gust`) instead of
   *  running at a constant height — a third of its amplitude in a lull, all of it in a gust. */
  gustSeed?: number;
  children: ReactNode;
}) {
  const ref = useRef<Group>(null);
  const invalidate = useThree((s) => s.invalidate);
  const still = useStill();
  useMotionTick(invalidate, !still);
  useRest(ref, still, invalidate, (g) => { g.rotation[axis] = 0; });
  useFrame((s) => {
    if (still || !ref.current) return;
    // Absolute elapsed time, so the phase is a function of the clock and not of
    // how many frames have been drawn.
    const t = s.clock.elapsedTime;
    const k = gustSeed === undefined ? 1 : 0.35 + 0.65 * gust(t, gustSeed);
    ref.current.rotation[axis] = Math.sin(t * speed + phase) * amp * k;
  });
  return <group ref={ref}>{children}</group>;
}

/** A candle flame's flicker: the flame stretches and dims with `flicker(t, seed)`.
 *
 *  It changes the flame's scale and its material's `emissiveIntensity` and nothing else —
 *  no light is added or removed, because a light coming or going changes every material's
 *  program key and recompiles the whole room (Design.md § Lighting). The base intensity is
 *  read once from the material, so the renderer that draws the flame still owns it. */
export function Flicker({ seed = 0, children }: { seed?: number; children: ReactNode }) {
  const ref = useRef<Group>(null);
  const base = useRef<Map<MeshStandardMaterial, number>>(new Map());
  const invalidate = useThree((s) => s.invalidate);
  const still = useStill();
  useMotionTick(invalidate, !still);
  // Switched off mid-flicker, the flame goes back to the shape and brightness it was drawn with.
  useRest(ref, still, invalidate, (g) => {
    g.scale.set(1, 1, 1);
    for (const [m, v] of base.current) m.emissiveIntensity = v;
  });
  useFrame((s) => {
    const g = ref.current;
    if (still || !g) return;
    const f = flicker(s.clock.elapsedTime, seed);
    g.scale.set(1 - 0.08 * f, 0.85 + 0.35 * f, 1 - 0.08 * f);
    g.traverse((o) => {
      const m = (o as Mesh).material;
      if (!(m instanceof MeshStandardMaterial)) return;
      if (!base.current.has(m)) base.current.set(m, m.emissiveIntensity);
      m.emissiveIntensity = base.current.get(m)! * (0.7 + 0.6 * f);
    });
  });
  return <group ref={ref}>{children}</group>;
}

/** A curtain lifting off its window in the breeze: the cloth turns about the rod's line
 *  (this group's origin — put it there) by `curtainLift`, so the hem moves most and the
 *  heading not at all, which is how hanging cloth stirs. Only ever toward the ROOM — the sign
 *  lives in `curtainLift`, where a test holds it.
 *
 *  Gated, because a curtain is in most furnished rooms and an always-on Billow would keep
 *  every one of them drawing 60 times a second, day and night, on either quality. It stirs
 *  only on 'high' and only while it hangs over a window in daylight — `useCurtainBacklit`,
 *  the same answer that makes the cloth glow, so the curtain that moves is the one with air
 *  and light behind it. Like the candle's flicker after dark, which is the same bargain. */
export function Billow({ curtainId, seed = 0, children }: { curtainId: string; seed?: number; children: ReactNode }) {
  const ref = useRef<Group>(null);
  const invalidate = useThree((s) => s.invalidate);
  const backlit = useCurtainBacklit(curtainId);
  const low = useStudio((s) => s.quality === 'low');
  const still = useStill() || low || !backlit;
  useMotionTick(invalidate, !still);
  useRest(ref, still, invalidate, (g) => { g.rotation.x = 0; });
  useFrame((s) => {
    if (still || !ref.current) return;
    ref.current.rotation.x = curtainLift(s.clock.elapsedTime, seed);
  });
  return <group ref={ref}>{children}</group>;
}

/** Put an animated group back at rest when motion is switched off, and ask for the frame
 *  that shows it — under frameloop="demand" nothing else would, and the piece would stay
 *  frozen mid-swing. (A fan is left where it stopped: a stopped fan has no rest angle.) */
function useRest(ref: { current: Group | null }, still: boolean, invalidate: () => void, rest: (g: Group) => void): void {
  const restRef = useRef(rest);
  restRef.current = rest;
  useEffect(() => {
    if (!still || !ref.current) return;
    restRef.current(ref.current);
    invalidate();
  }, [still, ref, invalidate]);
}
