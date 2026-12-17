'use client';

// Renders all parts from useScene. Each becomes a Draggable wrapping a shape-dispatched geometry.
// Replaces the prior hand-coded Sofa/TV/Closet/Chair/etc imports.

import { Canvas, useThree, useFrame } from '@react-three/fiber';
import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { ContactShadows, Environment, Lightformer, AdaptiveDpr, PerformanceMonitor } from '@react-three/drei';
import { EffectComposer, N8AO, SMAA, wrapEffect } from '@react-three/postprocessing';
import type { EffectComposer as Composer } from 'postprocessing';
import { Color, Raycaster, Vector2, Vector3, Plane, type Camera, type DirectionalLight, type Group, type Mesh, type MeshBasicMaterial, type Scene, type WebGLRenderTarget, type WebGLRenderer } from 'three';
import { SUN_DRAG_ID, useStudio, type Quality } from '@/lib/store';
import { consumeGizmoClick } from '@/lib/gizmo-press';
import { useScene } from '@/lib/scene-store';
import { useRoomScene } from '@/lib/room-scene';
import { dropPlaneConstant, DND_MIME, type Category, type Shape } from '@/lib/scene-spec';
import { footprintBounds, nearestWall } from '@/lib/footprint';
import { SunMotes } from './SunMotes';
import { lightingAt, KEY_DIR, DEFAULT_BEARING_DEG, type KeyLightSpec } from '@/lib/lighting-moods';
import { shadowFit } from '@/lib/shadow-fit';
import { bounceIntensity, glazingArea } from '@/lib/bounce';
import { useSnapshot, downloadBlob, snapshotPixelRatio } from '@/lib/snapshot';
import { EXPOSURE_MATCH, TONE } from './tone';
import { snapshotFileName } from '@/lib/exports';
import { addPieceToRoom, planPiece } from '@/lib/add-piece';
import { dropCarry } from '@/lib/drop-carry';
import { frameGate } from '@/lib/frame-gate';
import { firstFrameWatch } from '@/lib/first-frame';
import { sayAdded } from '@/components/studio/say-added';
import { toast } from '@/components/ui/StorageToast';
import { firstSurface, pickIdsFrom } from '@/lib/pick-through';
import { openSceneMenu, openWallMenu } from '@/components/studio/SceneContextMenu';
import { RoomShell } from './RoomShell';
import { WallHandles } from './WallHandles';
import { DragTag } from './DragTag';
import { DropGhost, DropGhostSay } from './DropGhost';
import { Draggable } from './Draggable';
import { GradeEffect } from './grade';
import { PartGeometry } from './DynamicPart';
import { Dressing } from './Dressing';
import { CameraRig } from './CameraRig';
import { SeeStrokes } from './strokes';

/** Drop the hover highlight when the pointer leaves the canvas.
 *
 *  R3F derives hover from pointer MOVES over the canvas: `onPointerOut` fires when
 *  a later move lands somewhere else, and a pointer that leaves the canvas
 *  entirely — onto the inspector, the toolbar, another window — sends no later
 *  move. So the last part under the cursor kept its highlight indefinitely, which
 *  reads as a selection that cannot be dismissed. It reads that way in particular
 *  because the hover box is only 3% larger than the mesh and IS depth-tested
 *  (Highlight.tsx), so all that survives is the fragment of each edge near a
 *  corner — eight little brackets around the piece, exactly the vocabulary every
 *  other tool uses for "selected".
 *
 *  Listeners go on the canvas element rather than the wrapper div: the overlays are
 *  siblings of the canvas inside that div, so a wrapper-level `pointerleave` would
 *  not fire for the most common case of all — moving from a chair to the panel
 *  describing it. */
// Under frameloop="demand" nothing draws until something asks, and edits made while
// the canvas was parked asked a loop that was not running: ask once on return.
function ResumeFrame({ paused }: { paused: boolean }) {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    if (!paused) invalidate();
  }, [paused, invalidate]);
  return null;
}

function HoverReset() {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    const el = gl.domElement;
    const clear = () => {
      if (useStudio.getState().hoveredPartId) useStudio.getState().setHovered(null);
    };
    el.addEventListener('pointerleave', clear);
    // Touch: a tap sets hover and then the finger is gone. Also covers a pointer
    // the browser takes away mid-gesture.
    el.addEventListener('pointercancel', clear);
    // Leaving through the window edge, or switching tab/app mid-hover, fires
    // neither of the above.
    window.addEventListener('blur', clear);
    return () => {
      el.removeEventListener('pointerleave', clear);
      el.removeEventListener('pointercancel', clear);
      window.removeEventListener('blur', clear);
    };
  }, [gl]);
  return null;
}

// Catalog drag-drop payload (set by CatalogPanel's draggable items).
type DropItem = { label: string; category: Category; shape: Shape; dimMM: [number, number, number] };

/** What a DOM handler outside the R3F tree needs to raycast back into it. */
type SceneApi = { camera: Camera; gl: WebGLRenderer; scene: Scene };

const _raycaster = new Raycaster();
const _ndc = new Vector2();
const _hit = new Vector3();
const _up = new Vector3(0, 1, 0);
/** The canvas' CSS size, read once per snapshot. */
const _snapCss = new Vector2();
/** Reused across drops. `Plane` is `normal · x + constant = 0`, so a plane at `y = h`
 *  has constant `-h`; the floor is the `h = 0` case of that rather than a second rule. */
const _dropPlane = new Plane(new Vector3(0, 1, 0), 0);
const Grade = wrapEffect(GradeEffect);

/** The glass pass, settled once per canvas. A transmissive pane (`GlassMaterial` on "Best
 *  looking") makes three re-draw the opaque scene into a texture before drawing the pane.
 *  Three already skips that pass for a frame with no pane in view (it is gated on the
 *  frustum-culled render list), and `frameloop="demand"` skips frames nothing asked for;
 *  what is left is the pass itself, drawn here at half resolution — a quarter of the
 *  pixels. What is seen through a window is sky and a softly refracted room, and at 3%
 *  roughness the difference is not visible; the cost is. */
function MaterialBudget() {
  const gl = useThree((s) => s.gl);
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    gl.transmissionResolutionScale = 0.5;
    invalidate();
  }, [gl, invalidate]);
  return null;
}

/** Calls `onFrame` once the first frame has been DRAWN, and `onFail` if it threw and
 *  the loop stopped (`lib/first-frame.ts`). The canvas veil stays up until one of
 *  them: between the WebGL context arriving and the first frame is shader
 *  compilation, the wait a slow device sees as a blank room. */
function FirstFrame({ onFrame, onFail }: { onFrame?: () => void; onFail?: () => void }) {
  const invalidate = useThree((s) => s.invalidate);
  const [watch] = useState(() =>
    firstFrameWatch({
      drawn: () => onFrame?.(),
      failed: () => onFail?.(),
      nudge: () => invalidate(),
      next: (f) => requestAnimationFrame(f),
      later: (f, ms) => setTimeout(f, ms),
    }),
  );
  useEffect(() => {
    const onError = () => watch.error();
    window.addEventListener('error', onError);
    return () => window.removeEventListener('error', onError);
  }, [watch]);
  useFrame(() => watch.frame());
  return null;
}

export function Room({
  onFirstFrame,
  onFirstFrameFailed,
  paused = false,
}: {
  onFirstFrame?: () => void;
  /** The first frame threw and the render loop stopped. */
  onFirstFrameFailed?: () => void;
  /** The 3D tab is not on screen (see `lib/room-host.ts`): draw nothing, keep everything built. */
  paused?: boolean;
} = {}) {
  const hidden = useStudio((s) => s.hidden);
  const quality = useStudio((s) => s.quality);
  const dressed = useStudio((s) => s.dressed);
  const panKey = useStudio((s) => s.panKeyHeld);
  const hi = quality === 'high';
  /** The composer, when 'high' mounts one — SceneCapture renders through it so a
   *  snapshot is graded and shaded exactly like the view it was taken of. */
  const composer = useRef<Composer | null>(null);
  const parts = useScene((s) => s.parts).filter((p) => !hidden[p.id]);

  // Drop the upper DPR bound when FPS regresses (large scenes / weak GPUs);
  // AdaptiveDpr cuts further while interacting. Keeps AO affordable.
  const [dprMax, setDprMax] = useState(2);
  // True only while frames are flowing continuously — see FrameRateGate.
  const hotLoop = useRef(false);

  // Camera, canvas and scene, stashed by DropConnector so the DOM handlers that
  // sit OUTSIDE the R3F tree can still raycast into it. Two need to: the drop
  // handler, which turns a drop point into a floor position, and the right-click
  // handler, which has to know everything under the cursor and not just the piece
  // that happens to be hovered.
  const dropApi = useRef<SceneApi | null>(null);

  /** Every piece under a viewport point, nearest first. The R3F pointer events
   *  give this away for free (`e.intersections`), but a native contextmenu on the
   *  wrapper element is not one of them, so it is cast by hand. */
  function partsUnder(clientX: number, clientY: number): string[] {
    const api = dropApi.current;
    if (!api) return [];
    const rect = api.gl.domElement.getBoundingClientRect();
    _ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    _raycaster.setFromCamera(_ndc, api.camera);
    return pickIdsFrom(_raycaster.intersectObjects(api.scene.children, true));
  }

  /** The wall a viewport point SEES — the first drawn surface along the ray, if
   *  that is a wall — mapped to the outline's own index and how far along it. */
  function wallUnder(clientX: number, clientY: number): { index: number; t: number } | null {
    const api = dropApi.current;
    if (!api) return null;
    const rect = api.gl.domElement.getBoundingClientRect();
    _ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    _raycaster.setFromCamera(_ndc, api.camera);
    const seen = firstSurface(_raycaster.intersectObjects(api.scene.children, true));
    if (seen?.kind !== 'wall') return null;
    const w = nearestWall(useScene.getState().room.footprint, seen.point.x, seen.point.z);
    return w ? { index: w.index, t: w.t } : null;
  }

  /** The world x/z a pointer at (clientX, clientY) aims `item` at, or null when the
   *  ray misses the plane the piece will live on. Shared by the drop and the ghost
   *  drawn on the way to it, so the two cannot aim differently. */
  function aimAt(clientX: number, clientY: number, item: DropItem): [number, number] | null {
    const api = dropApi.current;
    if (!api) return null;
    const rect = api.gl.domElement.getBoundingClientRect();
    _ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    _raycaster.setFromCamera(_ndc, api.camera);

    // The room, for the drop PLANE only. Which parts the placement sees is
    // `addPieceToRoom`'s own business and deliberately not a thing this handler can
    // get wrong — see `lib/add-piece.ts`.
    const { room: r } = useScene.getState();
    // **Which plane the pointer is resolved against is a function of where the piece
    // will LIVE.** This was the floor for every category, which was harmless only while
    // a ceiling piece discarded its aim. The moment `ceilingSpot` began honouring one, a
    // fan released over the middle of the ceiling was resolved at the ray's y = 0
    // crossing and landed in the FAR CORNER. The error at the point the camera looks at
    // is `|camera x,z| × planeY / (camY − planeY)` — **8.3 m at the default camera for a
    // fan at 2.38 m, in a room 6 m across**, and worse toward the corners. It diverges as
    // the camera drops toward the plane, so orbiting to eye level makes it unbounded.
    // Measured over a 9 × 9 aim grid on all five presets, mean error before was 3.0–4.0 m,
    // because every aim resolved to the same point.
    //
    // The 2D tab never had this: `PlanView.onDrop` maps screen to world directly with
    // `svgToWorldAt`, which is exact at any height. So the two tabs answered the same
    // gesture differently — CLAUDE.md's "two features that render the same must not be
    // two code paths". `tests/drop-aim.test.ts` holds them to EACH OTHER rather than to
    // a coordinate typed here, because an expected constant is also satisfied by a fix
    // that merely moves the error somewhere consistent.
    //
    // `mountedY` rather than `r.height`: a fan rests below the slab, and at that ratio
    // its 120 mm of drop is still 200 mm of floor. It is the same function
    // `placeNewPart` uses to choose the height, so the aim and the placement cannot
    // drift apart — a second copy here would fail as a piece landing NEAR where it was
    // dropped, which is the hardest kind of wrong to notice.
    _dropPlane.set(_up, dropPlaneConstant(item.category, item.shape, item.dimMM, r.height));
    if (!_raycaster.ray.intersectPlane(_dropPlane, _hit)) return null;
    return [_hit.x, _hit.z];
  }

  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    ghostGate.cancel();
    dropCarry.show(null);
    const raw = e.dataTransfer.getData(DND_MIME);
    if (!raw) return;
    let item: DropItem;
    try { item = JSON.parse(raw); } catch { return; }
    const aim = aimAt(e.clientX, e.clientY, item);
    if (!aim) return;

    // The drop point goes in: a wall part takes the wall nearest where it was
    // aimed rather than the wall nearest the room's centre.
    //
    // Everything after the aim is `addPieceToRoom` (`lib/add-piece.ts`), shared with
    // the plan's drop and the Library click. `placeNewPart` was handed the drop point
    // and has already clamped it into the footprint. This used to re-derive x/z from
    // `_hit` with a second, unguarded clamp, and the plan deleted its copy of exactly
    // that in the same change — so the two tabs disagreed about where an oversized
    // piece lands: for a 2 m bed dropped into a 1.5 m-deep room, `intoRoom` centres it
    // while `max(minZ + 1.0, min(maxZ - 1.0, hit))` lets the min beat the max and pins
    // it at +0.25. That is the argument for the extraction as much as for the clamp:
    // this handler was ALSO the copy with no `announce`, so a screen-reader user could
    // not tell a successful 3D drop from the silent `intersectPlane` early return.
    sayAdded(addPieceToRoom(item, aim), item.label);
  }

  // The ghost. `dragover` fires every few milliseconds whether the pointer moved or
  // not, and `planPiece` is the full placement — support search, space bound, nearest
  // clear spot — so it runs at most once a frame, and not at all while the aim has
  // stayed within a centimetre of the last one it answered.
  //
  // At most once a frame, but not a frame LATE. Every event used to wait for the next
  // `requestAnimationFrame`, and the ghost then asked for the frame after that, so it
  // trailed the pointer — the lag the user reported. `frameGate` runs the first event
  // of a frame at once and lets only a second one in the same frame wait, with the
  // newest position. Running it inline is affordable: measured over the whole Library
  // in a furnished ten-piece room, `planPiece` costs ~0.5 ms on average and ~2.5 ms at
  // worst.
  //
  // Made once (a `useState` initialiser, not a memo with dependencies): `aimAt` reads
  // only `dropApi` and the stores, so the first render's copy answers like any later
  // one, and a gate rebuilt per render would forget the frame it is gating.
  const lastAim = useRef<{ x: number; z: number; item: DropItem } | null>(null);
  const [ghostGate] = useState(() =>
    frameGate((clientX: number, clientY: number, box: DOMRect, item: DropItem) => {
      const aim = aimAt(clientX, clientY, item);
      if (!aim) return dropCarry.show(null);
      const at = { x: clientX - box.left, y: clientY - box.top };
      const was = lastAim.current;
      const shown = dropCarry.ghost();
      if (shown && was && was.item === item && Math.hypot(was.x - aim[0], was.z - aim[1]) < 0.01) {
        dropCarry.show({ ...shown, at });
        return;
      }
      lastAim.current = { x: aim[0], z: aim[1], item };
      dropCarry.show({ item, plan: planPiece(item, aim), at });
    }),
  );
  function onDragOver(e: React.DragEvent) {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    const item = dropCarry.carried();
    if (!item) return;
    ghostGate.call(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect(), item);
  }
  function onDragLeave(e: React.DragEvent) {
    // `dragleave` fires on every child boundary; only leaving the room itself counts.
    const to = e.relatedTarget as Node | null;
    if (to && e.currentTarget.contains(to)) return;
    ghostGate.cancel();
    lastAim.current = null;
    dropCarry.show(null);
  }

  return (
    <div
      // The cursor lives on this element rather than on <body> so it beats the
      // 'pointer' that Pickable writes to body while a piece is hovered — Space
      // over a sofa is still a pan, and has to look like one.
      style={{ position: 'absolute', inset: 0, cursor: panKey ? 'grab' : undefined }}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      // Right-click. OrbitControls no longer pans on this button, so it opens the
      // studio's context menu instead — on the piece under the cursor if there is
      // one (hover already knows which), on the room if there is not.
      onContextMenu={(e) => {
        e.preventDefault();
        // The candidates come along so the menu can offer "Select what's here" —
        // the second door to the Alt-click picker, for a window manager that eats
        // Alt, a browser that claims it, and a touch screen that has no modifiers
        // at all.
        // A press that SEES a wall opens the wall's menu. It used to open the room's
        // ("Add from the Library… / Reset the view"), which read as the app not
        // knowing a wall had been pressed. A piece in front of the wall keeps the
        // press — its own menu offers "The wall behind it…".
        const hovered = useStudio.getState().hoveredPartId;
        if (!hovered) {
          const wall = wallUnder(e.clientX, e.clientY);
          if (wall) {
            openWallMenu(e.clientX, e.clientY, wall.index, wall.t);
            return;
          }
        }
        openSceneMenu(e.clientX, e.clientY, hovered, partsUnder(e.clientX, e.clientY));
      }}
    >
    <Canvas
      shadows={hi}
      camera={{ fov: 38, position: [5, 4.5, 5.5], near: 0.05, far: 100 }}
      dpr={[1, dprMax]}
      // Which of these two numbers does what is not what the names suggest, and it
      // is worth stating because the obvious reading is wrong. `react-use-measure`
      // wires its **ResizeObserver** callback through `debounce.scroll` and only
      // the window `resize` **event** listener through `debounce.resize`. R3F
      // defaults to `{ scroll: 50, resize: 0 }`, so:
      //
      //   · an element resize — a rail collapsing, a divider being dragged, the
      //     stacked layout reflowing — was already debounced 50ms, and a trailing
      //     debounce means a continuous drag costs no setSize at all until the
      //     pointer settles. That path was fine.
      //   · dragging the window's own edge was NOT debounced, and each of those
      //     intermediate widths buys a setSize plus a render, which here is SSAO +
      //     SMAA + a shadow pass.
      //
      // So 90 is for the window drag. `scroll` is restated rather than inherited
      // because R3F spreads this object over its defaults — `debounce` is replaced
      // wholesale, not merged, so leaving it out would take the observer's own
      // debounce from 50 to 0 and make the element-resize path worse than it was.
      // Same shape of trap as `gap` / `row-gap` in globals.css.
      resize={{ debounce: { scroll: 50, resize: 90 } }}
      // Tone mapping + sRGB output = the single biggest realism win for zero
      // runtime cost: linear HDR lighting is mapped to a curve so bright surfaces
      // roll off instead of clipping to flat white. Which curve, and why, is
      // ./tone.ts.
      // preserveDrawingBuffer OFF; SceneCapture reads the canvas synchronously.
      gl={{ antialias: true, alpha: true, toneMapping: TONE.mapping }}
      // On-demand rendering: paint only when something actually changed. R3F
      // invalidates itself for every declarative change, drei's Orbit/Transform
      // controls invalidate on move, and the handful of things that mutate the
      // scene imperatively ask for their own frames (Motion's fan/plant/pendant
      // tick, Draggable's live drag, CameraRig's tween + keyboard nav).
      // Previously this was "always", so an untouched room paid a full render +
      // SSAO + SMAA + a 1024² depth pass + two blur passes ~60×/second while
      // sitting still — and every invalidate() in the tree was a no-op.
      frameloop={paused ? 'never' : 'demand'}
      onPointerMissed={() => {
        // A pan that ends over bare floor is not a click on nothing.
        if (useStudio.getState().panKeyHeld) return;
        // Neither is a gizmo gesture whose ring was over bare floor. R3F only calls
        // this when the click moved 2px or less, so a real rotate does not reach
        // here — but a press on a handle that turned nothing does, and it must not
        // deselect the piece the handle belongs to. It also stops the gate being
        // left armed with nothing to consume it. See lib/gizmo-press.ts.
        if (consumeGizmoClick()) return;
        useStudio.getState().setSelected(null);
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* The sky, the sun or moon, the fill and the reflections — everything that
          follows the clock — in their own component, so a sun scrub re-renders
          the lights and not every piece of furniture. See `Daylight`. */}
      <Daylight hi={hi} quality={quality} />

      <HoverReset />
      <ResumeFrame paused={paused} />
      <Suspense fallback={null}>
        <RoomShell />
        <WallHandles />
        {parts.map((part) => (
          <Draggable key={part.id} partId={part.id}>
            {/* `locked` is "came out of your photo" (ScenePart.locked), and it is NOT
                handed to the geometry: a scanned piece takes its model's own
                colour (`defaultBodyColor`), exactly like a preset room's. Passing
                it painted every scanned piece the one "from photo" aubergine tint.
                The From-photo badge and plan outline still say where it came from. */}
            <PartGeometry part={part} locked={false} />
          </Draggable>
        ))}
        {dressed && parts.map((part) => <Dressing key={`dress-${part.id}`} part={part} />)}
        <DragTag />
        <GroundShadows hi={hi} />
      </Suspense>

      {/* Ambient occlusion — the biggest "CG → real" jump for interiors:
          darkens corners + where objects meet the floor. N8AO is the
          performance-oriented SSAO variant; half-res + SMAA keeps it light.
          'Fast' drops the composer entirely. It is by far the most expensive
          thing in the frame, and leaving it on made the quality toggle look
          broken — someone who picks Fast because the room stutters was still
          paying for SSAO. Without the composer the canvas' own MSAA
          (gl.antialias) handles edges, so Fast stays smooth, just flatter. */}
      {/* The grading step is not optional here. The composer switches the
          renderer's own tone mapping OFF (it renders into a linear half-float
          buffer and expects a pass to finish the job), so without <Grade> the
          tone curve and every mood's `exposure` set on `gl` above silently stop
          applying — 'high' showed the room flatter and muddier than 'fast', the
          reverse of what the toggle promises. It is three's own curve (./tone.ts) reading
          `gl.toneMappingExposure`, so the two qualities share one curve and one
          exposure, and it leaves the backdrop alone as 'fast' does (see grade.ts).
          It sits after N8AO (occlusion is a linear-light operation) and before
          SMAA (edge detection wants the display-range image). */}
      {hi && (
        <EffectComposer ref={composer} enableNormalPass={false} multisampling={0}>
          <N8AO aoRadius={0.5} intensity={1.1} distanceFalloff={1} halfRes />
          <Grade />
          <SMAA />
        </EffectComposer>
      )}

      {/* Perf guards: PerformanceMonitor lowers the DPR ceiling on FPS decline;
          AdaptiveDpr drops resolution while the camera is moving.
          The decline is gated on hotLoop: under frameloop="demand" an idle canvas
          legitimately renders a handful of frames per second, and to a monitor
          that only counts rendered frames that is indistinguishable from a GPU on
          its knees — it would quietly halve the resolution of a scene that is
          performing perfectly. */}
      <FrameRateGate hot={hotLoop} />
      <PerformanceMonitor
        onDecline={() => {
          if (hotLoop.current) setDprMax(1);
        }}
        onIncline={() => setDprMax(2)}
      />
      <AdaptiveDpr pixelated />

      <CameraRig />
      <SeeStrokes />
      <SceneCapture composer={hi ? composer : null} />
      <DropConnector apiRef={dropApi} />
      <DropGhost />
      <MaterialBudget />
      <FirstFrame onFrame={onFirstFrame} onFail={onFirstFrameFailed} />
    </Canvas>
    <DropGhostSay />
    </div>
  );
}

/** Everything in the scene that follows the clock. Its own component because the
 *  hour changes many times a second under a sun scrub, and when `Room` read it
 *  every `Draggable` and its geometry re-rendered with each five-minute step.
 *  Exposure is set on the renderer here rather than through `<Canvas gl>`, which
 *  `Room` would otherwise have to re-render to change. */
function Daylight({ hi, quality }: { hi: boolean; quality: Quality }) {
  const lighting = useStudio((s) => s.lighting);
  // The light, all of it, from one derivation: sky colours blended off the
  // clock, and the key light — sun, moon, or overcast's studio key — derived from
  // the hour and the room's bearing. The sun over the canvas (`DayStrip`) reads the
  // same `lightingAt` for its sky, and the same hour, so the control and the light
  // in the room cannot disagree about what time it is. The bearing rotates the whole day's path, so which wall the light comes
  // through is still the user's answer.
  const hour = useStudio((s) => s.hour);
  const bearingDeg = useScene((s) => s.room.site?.bearingDeg) ?? DEFAULT_BEARING_DEG;
  const L = useMemo(() => lightingAt(lighting, hour, bearingDeg), [lighting, hour, bearingDeg]);
  // Gone below the horizon, the key light stays MOUNTED, dark and aimed where it last
  // was. Unmounting it changed the number of directional lights in the scene, and
  // three keys every material's shader program on that number: crossing sunrise or
  // sunset under a scrub recompiled every material in the room — out at 19:30, back
  // in for the moon at 19:35 — measured as ~1.5 s long tasks on the first crossing in
  // a production build under software GL. Intensity 0 is the same picture and the
  // same program; `KeyLight` also stops refreshing its shadow map while it is dark.
  const lastKey = useRef<KeyLightSpec>(L.key ?? { dir: KEY_DIR, color: L.fill.color, intensity: 0, body: 'sun' });
  if (L.key) lastKey.current = L.key;
  const key: KeyLightSpec = L.key ?? { ...lastKey.current, intensity: 0 };
  // The environment is BAKED (frames={1}): six renders of the panels into a cube and
  // then three's PMREM blur of it, inside a layout effect — so inside the commit of
  // whatever changed the hour, which under a scrub is the pointer event itself. Two
  // things keep that off the drag. Its BRIGHTNESS is not baked at all: the panels are
  // baked at unit strength and the scene's `environmentIntensity` carries the hour's
  // `envMul`, a uniform, so the room's ambient follows a scrub continuously without a
  // bake (the cube is linear in the panels' intensity, so the picture is the one the
  // per-step bake drew). Only the panels' COLOURS are baked — on half-hour steps at
  // rest, finer than anyone can tell apart on a reflection, and on two-hour steps
  // while the sun is being dragged, settling to the half hour on release. A scrub
  // across the day used to cross ~36 half-hour lines a second and pay a cube bake, a
  // PMREM and a fresh render target (the bake was keyed, so it REMOUNTED) for each.
  const scrubbing = useStudio((s) => s.draggingId === SUN_DRAG_ID);
  // The panels are coloured at that STEP's hour, not the live one: their colours are
  // what `Environment` re-bakes on, so panels coloured off the live hour re-baked on
  // every tick of a sun scrub and the step decided nothing (found in review).
  const envHour = lighting === 'overcast' ? 0 : scrubbing ? Math.round(hour / 2) * 2 : Math.round(hour * 2) / 2;
  const envL = useMemo(() => lightingAt(lighting, envHour, bearingDeg), [lighting, envHour, bearingDeg]);
  // The light the room throws back, on the quality where the shell is closed —
  // see lib/bounce.ts. Resolved parts, so a window stretched in the Inspector is
  // measured at the size it is drawn.
  const resolved = useRoomScene();
  const footprint = useScene((s) => s.room.footprint);
  // Memoised, and not for tidiness: drei's `Environment` re-bakes its cube — six
  // renders of the whole light rig — in a layout effect keyed on `children`, even at
  // `frames={1}`. Written inline, the panels were new elements on every render of
  // this component, and it renders whenever `useRoomScene` does, which is every frame
  // a drag carries company (a lamp riding its table writes the store each move). The
  // measured cost was ~2 textures and 7 attachments a frame, and the drag drew at a
  // quarter of the rate it did with the lamp left on the floor. The step above
  // (`envHour`) is what decides when it re-bakes, and nothing else may.
  const panels = useMemo(
    () => (
      <>
        <Lightformer intensity={0.7} position={[0, 5, 0]} scale={[8, 8, 1]} rotation={[Math.PI / 2, 0, 0]} color={envL.env[0]} />
        <Lightformer intensity={0.35} position={[5, 2, 3]} scale={[4, 6, 1]} color={envL.env[1]} />
        <Lightformer intensity={0.3} position={[-5, 2, -3]} scale={[4, 6, 1]} color={envL.env[2]} />
      </>
    ),
    [envL],
  );
  const glazing = useMemo(() => glazingArea(resolved), [resolved]);
  const bounce = hi ? bounceIntensity(key.intensity, glazing, footprint) : 0;
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const invalidate = useThree((s) => s.invalidate);
  useLayoutEffect(() => {
    gl.toneMappingExposure = L.exposure * EXPOSURE_MATCH;
    invalidate();
  }, [gl, invalidate, L.exposure]);
  // The environment's strength, live. `Environment` applies the same value on each
  // bake (its prop below); this carries it between bakes. A child's layout effect
  // runs before its parent's, so on a bake this one still has the last word.
  useLayoutEffect(() => {
    scene.environmentIntensity = L.envMul;
    invalidate();
  }, [scene, invalidate, L.envMul]);

  return (
    <>
      {/* Opaque paper background — THE fix for the moving-object "shadow trail":
          with a transparent canvas the EffectComposer (N8AO) blended each frame
          over the last, so contact shadows + gizmos smeared. An explicit scene
          background makes three's WebGLBackground CLEAR the colour buffer at the
          top of every render call.
          Still correct under frameloop="demand": the clear is tied to the render
          CALL, not to the wall clock, so a frame painted on request clears
          exactly as one painted continuously did. Nothing about this fix depended
          on how often we paint.
          (The page's grid-bg sat behind a transparent canvas before; its lines
          are ~invisible at 0.03 alpha, so matching --paper here is no visible
          loss and kills the ghosting outright.) */}
      <color attach="background" args={[L.bg]} />

      {/* Hemisphere (sky → ground gradient) gives soft, directionally-aware
          ambient — far less flat than a single ambientLight. One key light adds
          form; a dim back-fill keeps shadowed faces readable. The key light DOES
          cast a real shadow map on 'high' (see KeyLight); ContactShadows below is
          the soft contact grounding on top of it, not a replacement for it. */}
      <hemisphereLight color={L.hemi[0]} groundColor={L.hemi[1]} intensity={L.hemi[2]} />
      {/* The key light IS the sun by day and the moon by night — and in the gap
          either side of the horizon there is no key light at all, which is the
          honest picture of a room at dusk. It is OUT there, not gone: intensity 0,
          still mounted, for the shader-program reason given at `lastKey` above. */}
      <KeyLight intensity={key.intensity} color={key.color} cast={hi} dir={key.dir} />
      {/* dust hanging in each sunlit window's beam — by day, on 'high' only */}
      {hi && key.body === 'sun' && <SunMotes dir={key.dir} intensity={key.intensity} color={key.color} />}
      <directionalLight position={[-4, 3, -5]} intensity={L.fill.intensity} color={L.fill.color} />
      {/* Interreflection, which a shadow-mapped rasteriser does not compute: soft,
          shadowless, the key's own colour, sized by the glass it came through. (An
          ambient light is summed into one uniform, so this one may come and go.) */}
      {bounce > 0 && <ambientLight intensity={bounce} color={key.color} />}

      {/* Offline studio environment built from emissive panels — gives metals
          something to reflect and adds soft specular gloss to all standard
          materials. Baked once, in a layout effect (frames={1}), so it costs
          nothing per frame and works under frameloop="demand". No CDN/HDR file
          fetched, so it suits the browser-only architecture.
          It is NOT dropped on 'Fast': without an environment every metalness > 0
          surface (chair bases, lamp poles, handles) goes near-black. Halving the
          cube resolution keeps the bake cheap while preserving that. */}
      {/* Keyed on the quality alone, so a new hour re-bakes into the SAME cube
          target (drei re-bakes when `panels` changes) rather than remounting and
          allocating a fresh one per step. */}
      <Environment key={quality} resolution={hi ? 256 : 128} frames={1} environmentIntensity={L.envMul}>
        {panels}
      </Environment>
    </>
  );
}

// The key light, with its shadow frustum fitted to the room.
//
// The frustum used to be hard-coded to ±6m — a 12×12m box — and two separate
// things were wrong with that:
//
//   · **It clipped.** `MAX_ROOM` is 40m. Anything further than ~6m from the room
//     centre fell outside the shadow camera and cast nothing at all, with a hard
//     line across the floor where the frustum ended. The Open Plan preset
//     (7.5×5.6m) already sits on that edge before the user drags a single wall.
//   · **`shadow-bias` alone cannot keep the depth comparison honest.** The floor
//     and the wall planes are lit at a grazing angle, so their own depth rounds
//     across a texel boundary and they shadow THEMSELVES — streaks and smudges
//     with nothing casting them, which is what the bleeding is. `normalBias` is
//     the parameter three exposes for exactly this (it walks the sample along the
//     surface normal in proportion to texel size) and it was never set.
//
// (The comment at the light used to claim this scene had "no shadow maps" at all.
// It has had one since `shadows={hi}` went on the Canvas. Nobody reconciled the
// comment, so nobody tuned the map.)
//
// The fit itself is `lib/shadow-fit.ts` and not four expressions in here, because
// it is geometry with a handedness and a wrong answer is silent — an ortho shadow
// camera does not complain about what falls outside it, it just stops recording it.
// That module is also where the fit changed shape when the room became a closed
// shell: the walls cast now, so every caster and every receiver is inside the
// room's own box, and the frustum no longer has to cover the metres of empty floor
// outside the house that the tallest piece of furniture could theoretically reach.
function KeyLight({
  intensity,
  color,
  cast,
  dir,
}: {
  intensity: number;
  color: string;
  cast: boolean;
  /** Unit vector from the room toward the light. Defaults to the studio key's
   *  fixed three-quarter position; the sun mood passes a real solar direction, and
   *  the frustum re-fits for it — a low sun sees the room in elevation rather than
   *  in plan, so a wall's top corner lands further across the map than its base. */
  dir?: [number, number, number];
}) {
  const ref = useRef<DirectionalLight>(null);
  const footprint = useScene((s) => s.room.footprint);
  const height = useScene((s) => s.room.height);
  const parts = useRoomScene();
  const invalidate = useThree((s) => s.invalidate);

  const d = dir ?? KEY_DIR;
  const b = footprintBounds(footprint);
  // Read off the RESOLVED parts, or a stretched wardrobe would be measured at its
  // original height. It only matters when something is taller than the room, though:
  // `lib/clearance.ts` reports a piece that does not fit and deliberately does not
  // resize it, so a 3m wardrobe in a 2.4m room really does stand through the ceiling
  // and really does have to be in the map. Every other caster is inside the shell.
  const tallest = parts.reduce((m, p) => Math.max(m, p.dimMM[2] / 1000), 0);
  const { extent, mapSize, dist, near, far, normalBias } = shadowFit(
    b.width,
    b.depth,
    height,
    tallest,
    d,
  );

  useEffect(() => {
    const l = ref.current;
    if (!l) return;
    // Aim at the room, not the world origin: an independently-moved wall leaves
    // the footprint off-centre, and a frustum fitted this tightly would then clip
    // its own shadows at the far edge.
    l.target.position.set(b.cx, 0, b.cz);
    l.target.updateMatrixWorld();
    const cam = l.shadow.camera;
    cam.left = -extent;
    cam.right = extent;
    cam.top = extent;
    cam.bottom = -extent;
    // R3F sets the `shadow-camera-*` props for us but never calls this, and an
    // ortho camera ignores its bounds until it does.
    cam.updateProjectionMatrix();
    // Setting `shadow-mapSize` does nothing once the depth target exists — three
    // allocates it on first use and then reuses it at its original size forever.
    // Without this, a room dragged past the 8m step kept its 1024² map while
    // `normalBias` above was already being computed for 2048², which halves the
    // bias and lets the bleeding straight back in at the size that needs it most.
    if (l.shadow.map && l.shadow.map.width !== mapSize) {
      l.shadow.map.dispose();
      l.shadow.map = null;
    }
    l.shadow.needsUpdate = true;
    // frameloop="demand" — nothing else asks for the frame that shows the re-fit.
    invalidate();
  }, [b.cx, b.cz, extent, mapSize, invalidate]);

  return (
    <directionalLight
      ref={ref}
      position={[b.cx + d[0] * dist, d[1] * dist, b.cz + d[2] * dist]}
      intensity={intensity}
      color={color}
      castShadow={cast}
      // Dark (the gap either side of a horizon), its shadow map shades nothing, so
      // it is not re-rendered every frame; `castShadow` itself stays put, because
      // it is part of every material's program key just as the light count is.
      shadow-autoUpdate={intensity > 0}
      shadow-mapSize-width={mapSize}
      shadow-mapSize-height={mapSize}
      // normalBias carries the offset now, so the constant bias only has to cover
      // faces square to the light and can stay small — a large negative bias is
      // what detaches a shadow from its object ("peter-panning").
      shadow-bias={-0.0001}
      shadow-normalBias={normalBias}
      shadow-camera-near={near}
      shadow-camera-far={far}
    />
  );
}

// Soft grounding shadow under the furniture.
//
// drei's ContactShadows defaults to frames={Infinity} — it re-renders the whole
// scene into a 1024² depth target and runs two (or with `smooth`, four) blur
// passes EVERY frame, whether or not anything moved. Its internal frame counter
// resets on every React render, so this wrapper subscribes to everything that
// changes where a shadow should fall and a commit re-opens the pass.
//
// It re-bakes over a short WINDOW rather than for a single frame. `frames={1}`
// spends its one allowed bake on the first frame that runs after the re-render,
// and that frame is not reliably the one where the edit is on screen — deleting
// a piece baked its shadow one last time and then froze, leaving furniture
// shadows on an empty floor until some unrelated re-render (a Decor or Quality
// toggle) happened to open the pass again. Holding it open for ~300ms and
// keeping frames flowing means the last bake in the window is the true one.
//
// A drag is the same problem for a different reason: the mesh moves imperatively,
// outside React, so nothing re-renders and the shadow would stay under the old
// spot. Subscribing to a boolean rather than the drag-live channel keeps that to
// two re-renders per drag instead of one per tick.
//
// And a pass that re-bakes has to start from a clean sheet, which drei's does not
// arrange: it renders the scene into its depth target and trusts the renderer to
// clear it first. That trust holds only while `gl.autoClear` is on, and
// postprocessing's EffectComposer switches it OFF the moment it mounts — and never
// back, so 'Fast' inherits it from the 'High' the page opened on. So the target
// kept every silhouette it had ever held and blurred the lot again each frame: a
// carried sofa left a trail of grey footprints along its whole path, which vanished
// on drop only because the next bake happened to paint over them. `clearStale`
// wipes the target itself, before drei's pass (priority −1 runs ahead of drei's 0),
// on exactly the frames that pass is about to re-bake. Not on a `frames={1}` frame
// after the window closes — that bake is the same scene over itself, and clearing
// there instead of in drei's own render would erase the one shadow on screen.
const CLEAR = new Color(0, 0, 0);
const kept = new Color();
function GroundShadows({ hi }: { hi: boolean }) {
  const footprint = useScene((s) => s.room.footprint);
  const width = useScene((s) => s.room.width);
  const depth = useScene((s) => s.room.depth);
  const height = useScene((s) => s.room.height);
  // Re-bake triggers: a part added/removed/edited, any committed transform, and
  // the two view switches that add or remove casters (hiding a piece, dropping
  // the decor layer).
  const parts = useScene((s) => s.parts);
  const positions = useStudio((s) => s.positions);
  const rotations = useStudio((s) => s.rotations);
  const dims = useStudio((s) => s.dims);
  const hidden = useStudio((s) => s.hidden);
  const dressed = useStudio((s) => s.dressed);
  const dragging = useStudio((s) => s.draggingId !== null);
  const invalidate = useThree((s) => s.invalidate);
  const [baking, setBaking] = useState(true);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- starts a timer: shadows re-bake for 300 ms after a change, then settle
    setBaking(true);
    const t = setTimeout(() => setBaking(false), 300);
    return () => clearTimeout(t);
  }, [parts, positions, rotations, dims, hidden, dressed, footprint, width, depth, height]);
  // frameloop="demand": without this the window would open on a canvas that
  // never paints again, and nothing would re-bake.
  useFrame(() => {
    if (baking) invalidate();
  });
  const shadows = useRef<Group>(null);
  const gl = useThree((s) => s.gl);
  useFrame(() => {
    if (!(dragging || baking)) return;
    // The plane drei draws the shadow on is its group's only mesh, and its map is
    // the depth target's texture — which carries a back-reference to the target.
    const plane = shadows.current?.children[0] as Mesh | undefined;
    const rt = (plane?.material as MeshBasicMaterial | undefined)?.map?.renderTarget;
    if (!rt || !(rt as WebGLRenderTarget).isWebGLRenderTarget) return;
    const target = rt as WebGLRenderTarget;
    gl.getClearColor(kept);
    const alpha = gl.getClearAlpha();
    const prior = gl.getRenderTarget();
    gl.setRenderTarget(target);
    gl.setClearColor(CLEAR, 0);
    gl.clear(true, true, false);
    gl.setRenderTarget(prior);
    gl.setClearColor(kept, alpha);
  }, -1);
  const b = footprintBounds(footprint);
  // Quantised to 0.5m. `scale` feeds drei's internal useMemo, which allocates two
  // WebGLRenderTargets and never disposes the pair it replaces — so a continuous
  // value would orphan a couple of megabytes of VRAM per committed wall move.
  //
  // Fitted to the footprint, per axis. It used to be ONE square span of
  // max(width, depth) × 1.3, which on a 5.6×4.2m room put the plane 1m past the
  // long walls and 1.65m past the short ones. That matters because of what drei
  // actually does in the pass (read its source, not its name): it sets
  // `scene.overrideMaterial` to a MeshDepthMaterial and renders the WHOLE scene
  // through a top-down ortho camera the size of this plane, hiding only its own
  // group. Nothing is filtered by `castShadow`. So the walls are captured too —
  // edge-on strips from above — and every millimetre of plane sticking out past a
  // wall is a surface for that wall's blurred strip to paint on, outside the room.
  const spanX = Math.ceil(b.width * 2) / 2;
  const spanZ = Math.ceil(b.depth * 2) / 2;
  // …and the pair is memoised, because drei keys that same useMemo on the `scale`
  // ARRAY — identity, not value. This component re-renders on every write to
  // `positions` (its re-bake triggers, above), and a drag that carries company writes
  // it every move, so an inline `[spanX, spanZ]` rebuilt both targets, the blur plane
  // and its materials once per frame and orphaned the old ones: the leak the
  // quantising was for, reached through the other door.
  const scale = useMemo<[number, number]>(() => [spanX, spanZ], [spanX, spanZ]);
  return (
    <ContactShadows
      ref={shadows}
      position={[b.cx, 0.004, b.cz]}
      scale={scale}
      // 512 on 'Fast' — a quarter of the texels to fill and blur.
      resolution={hi ? 1024 : 512}
      // A CONTACT shadow, so the depth band is a contact distance — not the whole
      // room. At `far={height}` the pass reached the ceiling, which meant a
      // wall-mounted TV at 1.3m and the full height of every wall registered as
      // occluders and blurred out across the floor. The real cast shadows come
      // from the key light's shadow map (see KeyLight); this pass only has to
      // darken where things MEET the floor.
      far={0.6}
      blur={2.4}
      // The second, softer blur pair is the polish half of the cost.
      smooth={hi}
      frames={dragging || baking ? Infinity : 1}
      opacity={0.45}
      color="#3a342b"
    />
  );
}

// Records whether the render loop is currently running hot (consecutive frames
// milliseconds apart) or merely ticking on demand. PerformanceMonitor cannot
// tell the difference on its own.
function FrameRateGate({ hot }: { hot: MutableRefObject<boolean> }) {
  const last = useRef(0);
  useFrame(() => {
    const now = performance.now();
    hot.current = now - last.current < 40;
    last.current = now;
  });
  return null;
}

// Publishes the live camera + renderer to a ref the DOM drop handler can read.
function DropConnector({ apiRef }: { apiRef: React.MutableRefObject<SceneApi | null> }) {
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  useEffect(() => {
    apiRef.current = { camera, gl, scene };
  }, [apiRef, camera, gl, scene]);
  return null;
}

// On-demand scene snapshot — the Export menu's 3D-view item bumps useSnapshot's
// token; we capture the next frame (helpers hidden) and download it as a PNG.

/** Says so when a capture does not produce a file. Every exit below used to be
 *  silent — two bare `return`s and an empty `catch` — which is indistinguishable
 *  from the button doing nothing, and the menu's own error path cannot see any of
 *  them because it resolved a frame earlier. */
function snapshotFailed(err?: unknown) {
  console.error('[export] the 3D snapshot failed', err);
  toast({
    tone: 'danger',
    title: 'Could not export this 3D view',
    message: 'Try again. If it keeps failing, reload the page.',
  });
}

function SceneCapture({ composer }: { composer: MutableRefObject<Composer | null> | null }) {
  const { gl, scene, camera, invalidate } = useThree();
  const token = useSnapshot((s) => s.token);
  const done = useRef(useSnapshot.getState().token);

  // Under frameloop="demand" a useFrame poll is not enough: on an idle canvas the
  // next frame might never come, and the button would appear to do nothing. Ask
  // for one the moment the token moves.
  useEffect(() => {
    if (token !== done.current) invalidate();
  }, [token, invalidate]);

  useFrame(() => {
    const { token: want, name } = useSnapshot.getState();
    if (want === done.current) return;
    done.current = want;
    // The name is read HERE, with the token, and closed over — not inside the
    // `toBlob` callback below. `request` writes both in one `set`, so they are one
    // fact; reading them at two instants un-pairs them. `toBlob` encodes a
    // `SNAPSHOT_LONG_EDGE` buffer and can take a hundred milliseconds or more, and a rename plus a second press
    // inside that window gave the FIRST capture the SECOND name — the older image
    // downloading under the newer room's filename, and the newer one then numbered
    // `(1)` by the browser.
    // Hide editor-only helpers (selection highlight + transform gizmo) so they
    // don't bake into the image. Restore after the synchronous copy.
    const hidden: Array<{ obj: { visible: boolean } }> = [];
    scene.traverse((o) => {
      const t = (o as { type?: string }).type ?? '';
      const isHelper =
        (o as { userData?: { helper?: boolean } }).userData?.helper === true ||
        t.startsWith('TransformControls') ||
        (o as { isTransformControls?: boolean }).isTransformControls === true;
      if (isHelper && (o as { visible: boolean }).visible) {
        hidden.push({ obj: o as { visible: boolean } });
        (o as { visible: boolean }).visible = false;
      }
    });
    // The picture is rendered at its OWN size (`snapshotPixelRatio`), not copied off
    // the screen's buffer, and the renderer is put back in the same frame — before
    // anything can paint at the borrowed ratio. Only the drawing buffer grows: the
    // CSS size, and so the camera's aspect and the framing, stay exactly as seen.
    // `fx.setSize` is handed the unchanged CSS size and re-reads the drawing buffer
    // from the renderer, so every buffer the composer owns (N8AO's included) follows
    // it there and back.
    const fx = composer?.current;
    const ratioWas = gl.getPixelRatio();
    gl.getSize(_snapCss);
    // The drawing buffer is bounded by the renderbuffer and viewport limits as well
    // as the texture limit, and on some GPUs those are the smaller ones.
    const raw = gl.getContext();
    const viewportMax = raw.getParameter(raw.MAX_VIEWPORT_DIMS) as ArrayLike<number> | null;
    const maxSide = Math.min(
      gl.capabilities.maxTextureSize,
      (raw.getParameter(raw.MAX_RENDERBUFFER_SIZE) as number | null) ?? Infinity,
      viewportMax?.[0] ?? Infinity,
      viewportMax?.[1] ?? Infinity,
    );
    const ratio = snapshotPixelRatio(_snapCss.x, _snapCss.y, ratioWas, maxSide);
    const resize = (r: number) => {
      gl.setPixelRatio(r);
      fx?.setSize(_snapCss.x, _snapCss.y);
    };
    try {
      if (ratio !== ratioWas) {
        resize(ratio);
        // A browser short of memory clamps the drawing buffer below the size asked
        // for, and says nothing. The composer would then render at a size the buffer
        // does not have and the copy would come out cropped — so check, and fall
        // back to the screen's own size: a smaller picture beats a wrong one.
        if (raw.drawingBufferWidth !== gl.domElement.width || raw.drawingBufferHeight !== gl.domElement.height) {
          console.warn('[export] the browser would not allocate a full-size picture; saving at screen size');
          resize(ratioWas);
        }
      }
      // Render from the CURRENT camera to the WebGL buffer, then COPY it into a 2D
      // canvas synchronously (before the un-preserved buffer clears). toBlob runs
      // async off that copy.
      // On 'high' that render goes through the composer. A bare `gl.render` there
      // skipped occlusion AND grading — the composer has turned the renderer's
      // tone mapping off — so the file someone saved to show a partner was a
      // flatter, greyer room than the one on their screen.
      const paint = () => (fx ? fx.render() : gl.render(scene, camera));
      paint();
      // The check above covers the canvas's own buffer only. On 'high' the composer's
      // half-float, N8AO and SMAA targets were resized too, and a GPU that could not
      // allocate one of THOSE says so here, not by shrinking anything — the frame just
      // comes out black. Same answer: back to the screen's size, and paint again.
      if (gl.getPixelRatio() !== ratioWas && (raw.getError() === raw.OUT_OF_MEMORY || raw.isContextLost())) {
        console.warn('[export] the GPU ran out of memory for a full-size picture; saving at screen size');
        resize(ratioWas);
        paint();
      }
      const src = gl.domElement;
      const snap = document.createElement('canvas');
      snap.width = src.width;
      snap.height = src.height;
      const ctx = snap.getContext('2d');
      if (!ctx) return snapshotFailed();
      ctx.drawImage(src, 0, 0);
      snap.toBlob((blob) => {
        if (!blob) return snapshotFailed();
        downloadBlob(blob, snapshotFileName(name));
        // Said, and the file named: a download is easy to miss, on a phone most of all.
        toast({ title: 'Picture saved', message: snapshotFileName(name), ttl: 4000 });
      }, 'image/png');
    } catch (e) {
      // Canvas not ready, context lost, or a surface-size cap. This used to be a bare
      // `skip this snapshot` with no console line: the menu closed, no file arrived,
      // and there was nothing anywhere to read. The Export menu cannot report it —
      // its own promise resolved before this frame was ever rendered — so the report
      // has to live here, at the only place that knows the capture failed.
      snapshotFailed(e);
    } finally {
      hidden.forEach((h) => (h.obj.visible = true));
      if (gl.getPixelRatio() !== ratioWas) {
        resize(ratioWas);
        // The screen's buffer was cleared by the resize; paint it again.
        invalidate();
      }
    }
  });
  return null;
}
