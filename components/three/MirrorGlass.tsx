'use client';

// A mirror that reflects the room — on "Best looking" only, and only while it can be seen.
//
// three's `Reflector` renders the scene again from the mirrored camera in its own
// `onBeforeRender`, which three calls only for an object it is about to DRAW: a mirror
// outside the view is frustum-culled and costs nothing, and one seen from behind (through
// the dollhouse's cut-away wall) returns before rendering. Its render target is freed on
// unmount, so turning quality down and up again leaks nothing.
//
// Not drei's `MeshReflectorMaterial`, which this first used: that renders the reflection in
// a `useFrame` every frame whether or not the mirror is in view, resets its mesh's
// `visible` after each pass (so a visibility gate cannot stop it), and never disposes the
// four render targets it allocates — every remount leaked them.
//
// It also shows what the dollhouse cut-away hides from the camera — the curtain on the wall
// you are looking through. The reflection is seen from the room side of that wall, so the
// pass runs inside `withCutAwayRevealed` (`lib/cut-away-reveal.ts`). The wall itself needs
// nothing: culling asks the mirror's camera afresh, and that camera sees its inner face.
//
// On "Fast" there is no pane at all, and the plain tinted glass `HardParts` draws under it
// is the mirror.

import { useEffect, useMemo } from 'react';
import { CircleGeometry, PlaneGeometry } from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { withCutAwayRevealed } from '@/lib/cut-away-reveal';
import { mirrorPane } from '@/lib/mirror';
import { DETAIL } from '@/lib/scene-palette';
import { useStudio } from '@/lib/store';

/** Reflection texture size: enough to read a sofa in a wall mirror. */
const RESOLUTION = 512;

export function MirrorGlass({ dimMM, oval }: { dimMM: readonly number[]; oval: boolean }) {
  const high = useStudio((s) => s.quality === 'high');
  if (!high) return null;
  return <Pane dimMM={dimMM} oval={oval} />;
}

function Pane({ dimMM, oval }: { dimMM: readonly number[]; oval: boolean }) {
  const pane = mirrorPane(dimMM, oval);
  const key = pane.shape === 'rect' ? `r:${pane.w}:${pane.h}` : `c:${pane.r}:${pane.segments}`;
  const reflector = useMemo(() => {
    const geometry = pane.shape === 'rect' ? new PlaneGeometry(pane.w, pane.h) : new CircleGeometry(pane.r, pane.segments);
    const r = new Reflector(geometry, {
      textureWidth: RESOLUTION,
      textureHeight: RESOLUTION,
      color: DETAIL.mirror,
      clipBias: 0.003,
    });
    const pass = r.onBeforeRender.bind(r);
    r.onBeforeRender = (...args) => withCutAwayRevealed(() => pass(...args));
    return r;
    // `key` names everything the geometry is built from
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(
    () => () => {
      reflector.geometry.dispose();
      reflector.dispose();
    },
    [reflector],
  );
  return <primitive object={reflector} position={[pane.x, pane.y, pane.z]} />;
}
