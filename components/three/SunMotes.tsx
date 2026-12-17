'use client';

// Dust hanging in a sunbeam: a few dozen faint points in the shaft of light each sunlit
// window throws into the room, drifting and slowly settling. The arithmetic — which windows
// the sun comes in through, where the beam runs, how a mote wanders — is `lib/ambient.ts`'s,
// so a test can reach it; this file only draws it.
//
// It is the costliest of the idle motions only in that it keeps the canvas ticking while
// the sun is in, so it is gated like the rest (`useStill`: the View switch and
// prefers-reduced-motion), drawn on 'high' only, and not at all through a window its
// curtains cover — a closed curtain is the one thing guaranteed to have no beam behind it.
//
// The points do not cast, do not write depth (so ambient occlusion ignores them) and are
// not pickable: dust is not furniture, and a click on a sofa through a beam is a click on
// the sofa.

import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, DataTexture, LinearFilter, RGBAFormat, type Points } from 'three';
import { beamDirection, beamPoint, moteAt, moteSeeds, type BeamWindow } from '@/lib/ambient';
import { softHash } from '@/lib/soft-goods';
import { useRoomScene, useWindowHidden } from '@/lib/room-scene';
import { roomFootprint, type Footprint } from '@/lib/footprint';
import { useScene } from '@/lib/scene-store';
import { useStudio } from '@/lib/store';
import { useMotionTick, useStill } from './Motion';

/** Motes per window. Enough to read as dust at a glance; few enough that the per-frame
 *  update is a few hundred multiplies. */
const MOTES = 70;
/** A mote's size in world metres (size attenuation on): a few millimetres of lit fluff. */
const MOTE_M = 0.012;
/** How bright the brightest mote is against the sun's colour, at full sun. Additive, so
 *  this is the most a mote adds to what is behind it. */
const MOTE_GAIN = 0.55;

const NOPICK = () => {};

let _dot: DataTexture | null = null;
/** A soft round dot, so a mote is a speck and not a square. Built once. */
function dot(): DataTexture {
  if (_dot) return _dot;
  const N = 16;
  const data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const r = Math.hypot(x + 0.5 - N / 2, y + 0.5 - N / 2) / (N / 2);
      const v = Math.round(255 * Math.max(0, 1 - r) ** 2);
      const i = (y * N + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  _dot = new DataTexture(data, N, N, RGBAFormat);
  _dot.magFilter = LinearFilter;
  _dot.minFilter = LinearFilter;
  _dot.needsUpdate = true;
  return _dot;
}

export function SunMotes({ dir, intensity, color }: { dir: readonly [number, number, number]; intensity: number; color: string }) {
  const parts = useRoomScene();
  const hidden = useStudio((s) => s.hidden);
  const still = useStill();
  // The outline the beam stops at, so dust never hangs outside a wall the cutaway hides.
  const width = useScene((s) => s.room.width);
  const depth = useScene((s) => s.room.depth);
  const layoutId = useScene((s) => s.room.layoutId);
  const outline = useScene((s) => s.room.footprint);
  const room = useMemo(() => roomFootprint({ width, depth, layoutId, footprint: outline }), [width, depth, layoutId, outline]);
  // Held by value: the scene list is new on every drag frame, the windows almost never.
  const key = JSON.stringify(
    parts
      // a hidden window lets no sun in, just as it cuts no hole
      .filter((p) => p.shape === 'window' && p.wallMounted && !hidden[p.id])
      .map((p) => [p.id, p.pos, p.rot, p.dimMM[0] / 1000, p.dimMM[2] / 1000]),
  );
  const windows = useMemo(
    () =>
      (JSON.parse(key) as Array<[string, [number, number, number], number, number, number]>).map(([id, pos, rot, w, h]) => ({
        id,
        win: { pos, rot, w, h } as BeamWindow,
      })),
    [key],
  );
  if (still || intensity <= 0) return null;
  return (
    <>
      {windows.map(({ id, win }) => (
        <WindowMotes key={id} id={id} win={win} room={room} dir={dir} strength={Math.min(1, intensity)} color={color} />
      ))}
    </>
  );
}

function WindowMotes({
  id,
  win,
  room,
  dir,
  strength,
  color,
}: {
  id: string;
  win: BeamWindow;
  room: Footprint;
  dir: readonly [number, number, number];
  strength: number;
  color: string;
}) {
  const covered = useWindowHidden(id);
  const L = useMemo(() => beamDirection(win, dir), [win, dir]);
  if (covered || !L) return null;
  return <Beam id={id} win={win} room={room} L={L} strength={strength} color={color} />;
}

function Beam({ id, win, room, L, strength, color }: { id: string; win: BeamWindow; room: Footprint; L: [number, number, number]; strength: number; color: string }) {
  const ref = useRef<Points>(null);
  const invalidate = useThree((s) => s.invalidate);
  useMotionTick(invalidate, true);
  const motes = useMemo(() => moteSeeds(MOTES, softHash(id, 'motes')), [id]);
  const geometry = useMemo(() => {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(MOTES * 3), 3));
    g.setAttribute('color', new BufferAttribute(new Float32Array(MOTES * 3), 3));
    return g;
  }, []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const tint = useMemo(() => new Color(color), [color]);
  useFrame((s) => {
    const t = s.clock.elapsedTime;
    const pos = geometry.getAttribute('position') as BufferAttribute;
    const col = geometry.getAttribute('color') as BufferAttribute;
    const k = MOTE_GAIN * strength;
    for (let i = 0; i < motes.length; i++) {
      const m = moteAt(motes[i], t);
      const p = beamPoint(win, L, m.a, m.b, m.s, room);
      pos.setXYZ(i, p[0], p[1], p[2]);
      // Dimmer deeper into the room, where the beam has spread and the eye loses it.
      const g = m.glow * k * (1 - 0.6 * m.s);
      col.setXYZ(i, tint.r * g, tint.g * g, tint.b * g);
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
  });
  return (
    // Never frustum-culled: the positions move every frame, so a bounding sphere is always stale.
    <points ref={ref} geometry={geometry} raycast={NOPICK} frustumCulled={false} renderOrder={2}>
      <pointsMaterial
        size={MOTE_M}
        sizeAttenuation
        map={dot()}
        vertexColors
        transparent
        depthWrite={false}
        blending={AdditiveBlending}
        toneMapped={false}
      />
    </points>
  );
}
