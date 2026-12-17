'use client';

// Hides a wall piece's COLOUR when the dollhouse cut-away removes its wall, and
// nothing else. See `lib/near-wall.ts` for the question; this is the answer's
// mechanics, and the mechanics are the part with a trap in them.
//
// **Not `visible = false`, and not a layer.** Both take the piece out of the
// shadow pass as well: three skips an invisible object there, and in r184
// `WebGLShadowMap.renderObject` tests layers against the MAIN camera, not the
// light's. The curtains on the cut-away wall are still hanging in the room the
// sun comes into, so hiding them that way would move the shadows every time the
// camera orbited past a wall. Instead the materials stop writing colour and depth
// (the same opt-out as the shell's shadow-only ceiling) while the shadow pass,
// which draws with its own depth material, keeps casting them.
//
// Every drawable in the group is covered — meshes and line outlines alike.
//
// It also stops the piece taking clicks while it is gone, so a press on the sofa
// behind an invisible window selects the sofa.
//
// A HELD piece — selected, or being dragged — is not hidden (`cutAwayHides`): the
// one you are working on stays in view, and takes clicks, on the wall the camera
// looks through. Let go of the selection and it goes with its wall again.
//
// A MIRROR asks again from its own eye (`lib/cut-away-reveal.ts`): a mirror facing this
// wall sees it from the room side, so the piece draws in that pass and is hidden again
// after it, while a mirror that sees the wall from outside leaves it hidden, as its
// plaster is. Colour and depth only: the clicks stay with the main camera.
//
// Unmounting while cut puts the piece back: a piece moved off its wall stops being a
// wall piece and loses this component, and it must not stay invisible.
//
// Re-applied every frame while cut away, not just on the transition: a recolour
// or a model change remounts the piece's inline materials fresh, and those would
// otherwise draw until the camera next crossed the wall. The work is a traverse
// of one wall piece's handful of meshes, on frames that are being drawn anyway.

import { useFrame } from '@react-three/fiber';
import { useEffect, useRef, type RefObject } from 'react';
import type { Group, Material, Mesh, Raycaster, Intersection } from 'three';
import { cutInPass, cutMaterial, registerCutAwayHider, type CuttableMaterial, type Eye } from '@/lib/cut-away-reveal';
import { cutAwayHides } from '@/lib/near-wall';

const NO_PICK = (_r: Raycaster, _i: Intersection[]) => {};

function apply(g: Group, cut: boolean) {
  paint(g, cut);
  g.traverse((o) => {
    // Anything that DRAWS, not only meshes: drei's <Edges> outlines (an AC unit's
    // louvres, a table leg's edge line) and the selection highlight are line
    // segments, and skipping them left four floating rectangles where an air
    // conditioner had been.
    const mesh = o as Mesh & { __cutRaycast?: Mesh['raycast'] };
    if (!mesh.material) return;
    if (cut && mesh.raycast !== NO_PICK) {
      mesh.__cutRaycast = mesh.raycast;
      mesh.raycast = NO_PICK;
    } else if (!cut && mesh.raycast === NO_PICK) {
      mesh.raycast = mesh.__cutRaycast!;
    }
  });
}

/** The colour-and-depth half of `apply` — all a mirror's pass needs undone. */
function paint(g: Group, cut: boolean) {
  g.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.material) return;
    const mats = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as Material[];
    for (const m of mats) cutMaterial(m as Material & CuttableMaterial, cut);
  });
}

export function CutAway({
  groupRef,
  depthMM,
  held,
}: {
  groupRef: RefObject<Group | null>;
  depthMM: number;
  held: boolean;
}) {
  const was = useRef(false);
  // What the materials are painted as right now, so a pass that agrees with it skips
  // the traverse — every wall piece is asked on every mirror pass.
  const painted = useRef(false);
  // The question, asked of any eye — the main camera's each frame, a mirror's in its pass.
  const hidesFrom = useRef<(eye: Eye, g: Group) => boolean>(() => false);
  hidesFrom.current = (eye, g) =>
    cutAwayHides(eye, [g.position.x, g.position.y, g.position.z], g.rotation.y, (depthMM / 1000) * g.scale.z, held);
  useEffect(() => {
    // CutAway renders inside the group, so the group is mounted by now; held for the
    // cleanup, which may run when this piece stops being a wall piece but stays.
    const mounted = groupRef.current;
    const off = registerCutAwayHider({
      seenFrom: (view) => {
        const g = groupRef.current;
        if (!g) return;
        const cut = cutInPass(view, was.current, [g.position.x, g.position.y, g.position.z], g.rotation.y, (eye) =>
          hidesFrom.current(eye, g),
        );
        if (cut === painted.current) return;
        paint(g, cut);
        painted.current = cut;
      },
    });
    return () => {
      off();
      if ((was.current || painted.current) && mounted) apply(mounted, false);
      was.current = false;
      painted.current = false;
    };
  }, [groupRef]);
  useFrame(({ camera }) => {
    const g = groupRef.current;
    if (!g) return;
    const cut = hidesFrom.current([camera.position.x, camera.position.y, camera.position.z], g);
    if (cut || was.current || painted.current) apply(g, cut);
    was.current = cut;
    painted.current = cut;
  });
  return null;
}
