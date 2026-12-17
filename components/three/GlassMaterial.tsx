'use client';

// Window and partition glass. On "Best looking" it is real transmission: the room behind
// the pane is refracted through it and the studio environment reflects off its face, which
// is what makes glass read as glass rather than as a pale-blue sheet. That costs one extra
// pass of the opaque scene per frame while a pane is on screen, so "Smoother" keeps the
// old translucent sheet.
//
// The tint is ABSORPTION (`attenuationColor` over `attenuationDistance`), not `color`:
// `color` multiplies everything seen through the pane, so the old glass tint used as a
// colour turned the garden blue. Through 6 mm the attenuation leaves a faint cast at
// normal incidence and a stronger one at a glancing angle, as a real pane does.
//
// Its name ends in `Material` on purpose: the geometry walker in `tests/helpers` skips
// such elements, and this one reads the store, which a renderer called as a plain
// function may not.

import { useStudio } from '@/lib/store';
import { DETAIL } from '@/lib/scene-palette';
import { useWindowHidden } from '@/lib/room-scene';

/** `roughness` / `metalness` are the "Smoother" sheet's, which the window and the
 *  partition have always drawn differently. */
export function GlassMaterial({
  frosted = false,
  opacity,
  roughness,
  metalness = 0.1,
  doubleSide = false,
  windowId,
}: {
  frosted?: boolean;
  opacity: number;
  roughness?: number;
  metalness?: number;
  doubleSide?: boolean;
  /** The window this pane belongs to. A window a curtain hides draws the plain sheet even
   *  on "Best looking": nobody can see it, and the transmission pass it would cost is
   *  the most expensive thing in the room. */
  windowId?: string;
}) {
  const best = useStudio((s) => s.quality === 'high');
  const covered = useWindowHidden(windowId);
  const hi = best && !covered;
  const side = doubleSide ? 2 : 0;
  if (!hi) {
    return (
      <meshStandardMaterial
        color={DETAIL.windowGlass}
        transparent
        opacity={opacity}
        roughness={roughness ?? (frosted ? 0.9 : 0.1)}
        metalness={metalness}
        envMapIntensity={1}
        side={side}
      />
    );
  }
  return (
    <meshPhysicalMaterial
      transmission={1}
      ior={1.5}
      thickness={0.006}
      roughness={frosted ? 0.55 : 0.03}
      metalness={0}
      attenuationColor={DETAIL.windowGlass}
      attenuationDistance={0.05}
      envMapIntensity={1}
      side={side}
    />
  );
}
