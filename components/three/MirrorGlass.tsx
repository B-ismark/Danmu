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
// you are looking through. The pass runs inside `withCutAwaySeenFrom` with the Reflector's
// own eye (`mirroredEye`, `lib/cut-away-reveal.ts`), so each piece is hidden or shown as
// that eye would cut it — the same answer culling gives the plaster behind it.
//
// On "Fast" there is no pane at all, and the plain tinted glass `HardParts` draws under it
// is the mirror.

import { useEffect, useMemo } from 'react';
import { CircleGeometry, Matrix4, PlaneGeometry, Vector3, type Camera } from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { withCutAwaySeenFrom } from '@/lib/cut-away-reveal';
import { mirroredEye, mirrorPane } from '@/lib/mirror';
import { DETAIL } from '@/lib/scene-palette';
import { useStudio } from '@/lib/store';

/** Reflection texture size: enough to read a sofa in a wall mirror. */
const RESOLUTION = 512;

const paneAt = new Vector3();
const eyeAt = new Vector3();
const facing = new Vector3();
const turn = new Matrix4();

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
    r.onBeforeRender = (...args) => {
      // The eye the Reflector is about to draw from, worked out as it does.
      const camera: Camera = args[2];
      paneAt.setFromMatrixPosition(r.matrixWorld);
      eyeAt.setFromMatrixPosition(camera.matrixWorld);
      facing.set(0, 0, 1).applyMatrix4(turn.extractRotation(r.matrixWorld));
      const pane = paneAt.toArray();
      const normal = facing.toArray();
      const eye = mirroredEye(eyeAt.toArray(), pane, normal);
      // Facing away, the Reflector returns without drawing: nothing to re-ask.
      if (!eye) return pass(...args);
      withCutAwaySeenFrom({ eye, pane, normal }, () => pass(...args));
    };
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
