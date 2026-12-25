'use client';

import { useEffect, useRef, type MutableRefObject } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { MOUSE, Vector3 } from 'three';
import { useStudio } from '@/lib/store';
import { roomHost } from '@/lib/room-host';
import { currentRoomScene } from '@/lib/room-scene';
import { CAMERA_LIMITS, easeOffset, flightProgress, orbitOffset } from '@/lib/camera-orbit';
import { numpadHold, numpadPress, type NumpadHold, type NumpadPress } from '@/lib/numpad-nav';
import { roomKeysArmed } from '@/components/studio/KeyboardShortcuts';

const PRESETS = {
  free: { pos: [4.2, 3.6, 4.8] as const, target: [0, 1.0, 0] as const },
  front: { pos: [0, 1.6, 5.8] as const, target: [0, 1.2, 0] as const },
  // The number pad's 3. No button of its own: the pill stays three words.
  side: { pos: [5.8, 1.6, 0] as const, target: [0, 1.2, 0] as const },
  top: { pos: [0, 8.5, 0.2] as const, target: [0, 0, 0] as const },
  iso: { pos: [5.0, 4.5, 5.5] as const, target: [0, 1.0, 0] as const },
};

/** The camera on its way to `cam`, looking at `look`. `from` is filled in by the first
 *  frame that draws it. */
type Flight = {
  cam: Vector3;
  look: Vector3;
  startedAt: number;
  ms: number;
  from?: { offset: Vector3; look: Vector3 };
};

export function CameraRig() {
  const view = useStudio((s) => s.viewPreset);
  const dragging = useStudio((s) => s.draggingId);
  // Space + left-drag pans — the gesture every 3D tool shares, and the reason the
  // right button is now free for the context menu. Panning used to be RIGHT only,
  // which both hid it behind the least-used button and spent the one press that
  // had no other meaning in the studio. Space is tracked once, in
  // KeyboardShortcuts, so the 2D plan can pan the same way.
  const panKey = useStudio((s) => s.panKeyHeld);
  const frameToken = useStudio((s) => s.frameSelectedToken);
  const ctrlRef = useRef<OrbitControlsImpl>(null);
  const { camera, invalidate } = useThree();
  const flight = useRef<Flight | null>(null);
  /** A pointer or wheel gesture of the user's own is on the controls. */
  const handOn = useRef(false);
  /** The tween is calling `update()` itself, so the change it reports is ours. */
  const tweening = useRef(false);
  // Only the F key (which bumps frameSelectedToken) should frame a part. Track
  // the last handled token so merely *selecting* a different part never moves
  // the camera — previously `selectedId` was an effect dep, so once the token
  // was non-zero, every selection swung the camera to the new part.
  const lastFrameToken = useRef(0);

  useEffect(() => {
    // 'free' means the user's own hand is on the camera (set by `takeCamera` below): there
    // is nothing to fly to, and flying to PRESETS.free would snap away from where they are.
    if (view === 'free') return;
    const p = PRESETS[view];
    flight.current = { cam: new Vector3(...p.pos), look: new Vector3(...p.target), startedAt: performance.now(), ms: 800 };
    invalidate();
  }, [view, invalidate]);

  // Frame the selected part — ONLY when the F key bumps the token (not on select).
  useEffect(() => {
    if (frameToken === lastFrameToken.current) return;
    lastFrameToken.current = frameToken;
    if (frameToken === 0) return;
    // F on the plan bumps the same token. The camera is parked there, so it neither
    // flies nor lets go of the view it is still standing at.
    if (!roomHost.get().attached) return;
    const selectedId = useStudio.getState().selectedPartId;
    if (!selectedId) return;
    // Where the piece IS: the authored position is where it stood before it was dragged.
    const part = currentRoomScene().find((p) => p.id === selectedId);
    if (!part) return;
    const radius = Math.max(part.dimMM[0], part.dimMM[1], part.dimMM[2]) / 1000;
    const dist = Math.max(2.5, radius * 2.5);
    flight.current = {
      cam: new Vector3(part.pos[0] + dist * 0.7, part.pos[1] + dist * 0.6, part.pos[2] + dist * 0.7),
      look: new Vector3(part.pos[0], part.pos[1] + part.dimMM[2] / 2000, part.pos[2]),
      startedAt: performance.now(),
      ms: 700,
    };
    // None of the set views is true any more. Left pressed, asking for that same view
    // next would change nothing in the store, and the camera would stay on the piece.
    useStudio.getState().setView('free');
    invalidate();
  }, [frameToken, invalidate]);

  /** The camera is the user's now: stop flying to a preset and press none of them. */
  const takeCamera = () => {
    flight.current = null;
    if (useStudio.getState().viewPreset !== 'free') useStudio.getState().setView('free');
  };

  /** One press on the number pad, one flight. */
  const onPress = (press: NumpadPress) => {
    const s = useStudio.getState();
    if (press === 'frame') {
      if (s.selectedPartId) s.frameSelected();
      return;
    }
    if (press !== 'opposite') {
      s.setView(press);
      return;
    }
    const ctrl = ctrlRef.current;
    if (!ctrl) return;
    // Mid-flight, the other side of where the camera is GOING: 1 then 9 is the back wall
    // however quickly the two are pressed.
    const look = (flight.current?.look ?? ctrl.target).clone();
    const from = flight.current?.cam ?? camera.position;
    const goal = orbitOffset(new Vector3().subVectors(from, look), Math.PI).add(look);
    takeCamera();
    flight.current = { cam: goal, look, startedAt: performance.now(), ms: 800 };
    invalidate();
  };

  return (
    <>
      <OrbitControls
        ref={ctrlRef}
        enabled={!dragging}
        enablePan
        screenSpacePanning={false}
        // RIGHT is deliberately absent, not MOUSE.PAN: three reads the button
        // through this map, so leaving it out is how the button is handed to the
        // context menu. Middle-drag still dollies.
        mouseButtons={{ LEFT: panKey ? MOUSE.PAN : MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY }}
        enableDamping
        dampingFactor={0.12}
        makeDefault
        minDistance={CAMERA_LIMITS.near}
        maxDistance={CAMERA_LIMITS.far}
        minPolarAngle={CAMERA_LIMITS.minPolar}
        maxPolarAngle={CAMERA_LIMITS.maxPolar}
        target={[0, 1.0, 0]}
        // Orbiting, panning or zooming makes the camera the user's: none of the three
        // view buttons is true any more, so none shows pressed (ViewGizmo). On the first
        // CHANGE of a gesture, not on its start — OrbitControls starts on every press,
        // and a click on the floor to deselect has not moved the camera anywhere. Nor
        // has a click made while a preset is still flying in: that change is the
        // tween's own `update()`, which `tweening` marks, so it is not the user's.
        onStart={() => {
          handOn.current = true;
        }}
        onEnd={() => {
          handOn.current = false;
        }}
        onChange={() => {
          invalidate();
          if (!handOn.current || tweening.current) return;
          takeCamera();
        }}
      />
      <CameraTween
        flight={flight}
        ctrlRef={ctrlRef}
        tweening={tweening}
      />
      <KeyboardNav ctrlRef={ctrlRef} enabled={!dragging} onMove={takeCamera} onPress={onPress} />
    </>
  );
}

function CameraTween({
  flight,
  ctrlRef,
  tweening,
}: {
  flight: MutableRefObject<Flight | null>;
  ctrlRef: MutableRefObject<OrbitControlsImpl | null>;
  tweening: MutableRefObject<boolean>;
}) {
  const { camera, invalidate } = useThree();
  useFrame(() => {
    const f = flight.current;
    const ctrl = ctrlRef.current;
    if (!f || !ctrl) return;
    // Where the clock says the camera should be, not one more step from where it is: the
    // first frame after a pause, a dropped frame and a slow machine all land in the same
    // place, and the last frame is the view itself rather than nearly it.
    f.from ??= { offset: new Vector3().subVectors(camera.position, ctrl.target), look: ctrl.target.clone() };
    const p = flightProgress(performance.now() - f.startedAt, f.ms);
    const goal = new Vector3().subVectors(f.cam, f.look);
    ctrl.target.lerpVectors(f.from.look, f.look, p);
    camera.position.copy(ctrl.target).add(easeOffset(f.from.offset, goal, p));
    if (p >= 1) flight.current = null;
    tweening.current = true;
    try {
      ctrl.update();
    } finally {
      tweening.current = false;
    }
    invalidate();
  });
  return null;
}

// Build-mode keyboard navigation (Paralives-style). Arrow keys pan across the
// floor plane, Q/E orbit, and the number pad does everything (lib/numpad-nav.ts).
// Respects frameloop="demand" by invalidating while keys are held.
//
// WASD is NOT a pan. It was, conditionally — only while nothing was selected,
// because W/S/R are the gizmo modes (see KeyboardShortcuts.tsx) and a selected
// part had to keep them. A binding that means one thing with a selection and
// another without it is a binding nobody can learn: the same key moved the room
// or changed the tool depending on state the keyboard gives no feedback about,
// and pressing W to switch to Move with nothing selected slid the camera
// instead. It was also undocumented — the help card only ever advertised the
// arrows and Q/E — so removing it takes nothing anyone was told they had.
const NAV_KEYS = new Set(['arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'q', 'e']);
const UP = new Vector3(0, 1, 0);
const ORBIT_SPEED = 1.8; // rad/s
const ZOOM_SPEED = 1.1; // e-folds/s: about 3× nearer for each second held
/** The longest step one frame may take. The loop is demand-driven, so the first frame
 *  after a pause reports the whole pause as its delta, and a tap would fling the camera. */
const MAX_STEP_S = 0.05;

function KeyboardNav({
  ctrlRef,
  enabled,
  onMove,
  onPress,
}: {
  ctrlRef: MutableRefObject<OrbitControlsImpl | null>;
  enabled: boolean;
  /** The keys moved the camera: it is the user's, as after an orbit. */
  onMove: () => void;
  onPress: (press: NumpadPress) => void;
}) {
  const { camera, invalidate } = useThree();
  const keys = useRef<Set<string>>(new Set());
  const pad = useRef<Set<NumpadHold>>(new Set());
  // The listeners are bound once; these are what they read.
  const live = useRef({ enabled, onPress });
  useEffect(() => {
    live.current = { enabled, onPress };
  });

  useEffect(() => {
    function isTyping(t: EventTarget | null) {
      const el = t as HTMLElement | null;
      return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
    }
    function down(e: KeyboardEvent) {
      // The canvas outlives the 3D tab (lib/room-host.ts); the arrows belong to the
      // plan while it is parked, and preventDefault here would eat them.
      if (!roomHost.get().attached) return;
      // A Mac sends no keyup for a key let go while Cmd is down, so Cmd lets go of all
      // of them. One still held says so itself, by repeating.
      if (e.key === 'Meta') release();
      if (isTyping(e.target)) return;
      // The pad first, by physical key: with Num Lock off its 8 is also an ArrowUp.
      const hold = numpadHold(e);
      const press = numpadPress(e);
      if (hold || press) {
        // Digits are characters, so like the other single keys they need the room to
        // have the keyboard (WCAG 2.1.4).
        if (!roomKeysArmed(e.target)) return;
        e.preventDefault();
        if (hold) {
          pad.current.add(hold);
          invalidate();
        } else if (press && !e.repeat && live.current.enabled) {
          live.current.onPress(press);
        }
        return;
      }
      // A slider owns its arrows — the sun's handle, the rail's day track. Without
      // this, stepping the clock from the keyboard also slid the camera sideways. So
      // does a list or a menu walked with them (a Select, the scene's context menu):
      // stepping through Units panned the room and let go of the view button.
      if ((e.target as Element | null)?.closest?.('[role="slider"], input[type="range"], [role="combobox"], [role="listbox"], [role="menu"]')) return;
      const k = e.key.toLowerCase();
      if (!NAV_KEYS.has(k)) return;
      e.preventDefault(); // stop arrow-key page scroll
      keys.current.add(k);
      invalidate();
    }
    function up(e: KeyboardEvent) {
      if (e.key === 'Meta') release();
      keys.current.delete(e.key.toLowerCase());
      // By code alone: a modifier picked up mid-hold must not strand the key.
      const hold = numpadHold({ code: e.code, ctrlKey: false, metaKey: false, altKey: false });
      if (hold) pad.current.delete(hold);
    }
    // Switching windows with a key down never delivers its keyup, and the camera would
    // drift until the same key was pressed again.
    function release() {
      keys.current.clear();
      pad.current.clear();
    }
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', release);
    };
  }, [invalidate]);

  useFrame((_, frameDelta) => {
    const delta = Math.min(frameDelta, MAX_STEP_S);
    const ks = keys.current;
    const held = pad.current;
    const ctrl = ctrlRef.current;
    if (!enabled || (ks.size === 0 && held.size === 0) || !ctrl) return;

    const panSpeed = 3.2 * delta;
    const rotSpeed = ORBIT_SPEED * delta;

    // Ground-plane forward (camera→target, flattened) + right vectors.
    const fwd = new Vector3().subVectors(ctrl.target, camera.position);
    fwd.y = 0;
    if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1);
    fwd.normalize();
    const right = new Vector3().crossVectors(fwd, UP).normalize();

    const move = new Vector3();
    if (ks.has('arrowup')) move.add(fwd);
    if (ks.has('arrowdown')) move.sub(fwd);
    if (ks.has('arrowright')) move.add(right);
    if (ks.has('arrowleft')) move.sub(right);
    if (move.lengthSq() > 0) {
      move.normalize().multiplyScalar(panSpeed);
      camera.position.add(move);
      ctrl.target.add(move);
    }

    // Q/E and the pad's 4/6 turn about the target, 8/2 lift and lower, +/− zoom.
    let yaw = 0;
    if (ks.has('q') || held.has('orbit-left')) yaw -= rotSpeed;
    if (ks.has('e') || held.has('orbit-right')) yaw += rotSpeed;
    let rise = 0;
    if (held.has('orbit-up')) rise += rotSpeed;
    if (held.has('orbit-down')) rise -= rotSpeed;
    let zoom = 1;
    if (held.has('zoom-in')) zoom *= Math.exp(-ZOOM_SPEED * delta);
    if (held.has('zoom-out')) zoom *= Math.exp(ZOOM_SPEED * delta);
    const turned = yaw !== 0 || rise !== 0 || zoom !== 1;
    if (turned) {
      const off = new Vector3().subVectors(camera.position, ctrl.target);
      camera.position.copy(ctrl.target).add(orbitOffset(off, yaw, rise, zoom));
    }

    if (move.lengthSq() > 0 || turned) onMove();
    ctrl.update();
    invalidate();
  });
  return null;
}
