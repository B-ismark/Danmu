'use client';

// What covers the room while it is not the room yet.
//
// Two waits, both of which used to show something wrong rather than nothing. Opening
// a room reads it out of IndexedDB in three parts, and until they are all in, the
// studio drew whatever the scene store still held: the room you were in before, or
// the starter room, which is someone else's furniture for a moment. And the first
// frame of the 3D view waits on shader compilation, a blank grey canvas on a slow
// device. The veil is opaque paper for both, so the wrong room is never on screen,
// and it says which wait it is.
//
// A third wait, on the 3D tab only: the wood and floor textures, built in a worker
// (`lib/textures.ts`). The room is drawn by then, but drawn flat, and taking the veil
// down early would show every surface gain its grain a moment later — a pop that reads as
// a glitch. They are started at mount, alongside shader compilation, so usually they
// are done first and this wait is never seen.
//
// The words come in after a beat (`.veil__say`), so a load that takes a frame is a
// frame of paper and not a flash of text.

import { useSyncExternalStore } from 'react';
import { useParams } from 'next/navigation';
import { subscribeTextures, texturesStatus } from '@/lib/textures';
import { useScene } from '@/lib/scene-store';
import { Spinner } from '@/components/ui/primitives';

/** The server has no textures to wait on, so it reports them ready. */
const readyOnServer = () => 'ready' as const;

export function CanvasVeil({
  building = false,
  materials = false,
}: {
  /** the 3D view has not drawn its first frame */
  building?: boolean;
  /** also wait for the wood and floor textures (the 3D view) */
  materials?: boolean;
}) {
  const { roomId } = useParams<{ roomId: string }>();
  const hydrated = useScene((s) => s.hydratedRoomId === roomId);
  const textures = useSyncExternalStore(subscribeTextures, texturesStatus, readyOnServer);
  const say = !hydrated
    ? 'Opening your room…'
    : building
      ? 'Building the 3D view…'
      : materials && textures !== 'ready'
        ? 'Finishing the wood and floors…'
        : null;
  if (say === null) return null;
  return (
    <div className="veil veil--over" role="status">
      <span className="veil__say">
        <Spinner size={14} /> {say}
      </span>
    </div>
  );
}
