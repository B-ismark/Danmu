'use client';

// A curtain's cloth. Over a window in daylight it glows a little in its own colour, as
// cloth does with the sun behind it; at night, or hanging over a bare wall, it is plain
// fabric. The glow follows the sun's height, so it rises through the morning rather than
// switching on.
//
// Its name ends in `Material` for the reason `GlassMaterial` gives: it reads the store,
// and the geometry walker skips such elements rather than calling them.

import { DoubleSide } from 'three';
import { useStudio } from '@/lib/store';
import { sunAt } from '@/lib/lighting-moods';
import { useCurtainBacklit } from '@/lib/room-scene';
import { curtainGlow } from '@/lib/curtain-cover';
import { InstanceMaterial } from './Box';
import { SURFACE } from './materials';

export function CurtainMaterial({ curtainId, color }: { curtainId: string; color: string }) {
  const elevation = useStudio((s) => sunAt(s.hour).elevationDeg);
  const backlit = useCurtainBacklit(curtainId);
  const glow = curtainGlow(backlit, elevation);
  return (
    <InstanceMaterial
      color={color}
      envMapIntensity={0.5}
      side={DoubleSide}
      surface={{ ...SURFACE.fabric, emissive: color, emissiveIntensity: glow }}
    />
  );
}
