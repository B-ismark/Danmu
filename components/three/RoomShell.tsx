'use client';

// Room shell — floor, grid, and four walls rendered as a "dollhouse".
//
// Backface culling for the walls: each wall is a single-sided plane whose front
// face normal points INTO the room. three renders only front faces (the default
// FrontSide), so:
//   • walls on the far side of the room have normals pointing toward the camera
//     → rendered (you see the room's back walls), and
//   • the wall between the camera and the room has its normal pointing away
//     → culled, so it never blocks the view.
// As the user orbits, whichever wall is nearest the camera disappears and the
// others stay — all four exist, none of them occlude. No per-frame work; the GPU
// does the culling for free.
//
// ── The room is closed to the sun ──────────────────────────────────────────────
//
// The walls CAST as well as receive, and there is a ceiling. Before that, the room
// was a floor and four screens open to the sky: the sun poured straight down
// through where the ceiling should be and straight through the plaster from
// whichever side it was on. Two things followed, and neither of them looked like a
// lighting bug.
//
// The first is the one that got reported: a TV bolted to the north wall threw a
// shadow across the floor with the sun in the south. It happened because the sun
// went through the wall, hit the back of the TV, and the TV — which does cast — put
// a shadow inside a room the light had never entered. There was a per-piece gate for
// exactly that (`lib/sun-shadow.ts`, now deleted): it asked whether the sun was on
// the room side of the wall a piece rode, and refused the shadow map if not. It
// worked, and it was a workaround for the wrong thing — it patched one *symptom* of
// a room with no ceiling, one shape at a time, and had already needed a second fix
// for doors and windows and a third for the studio moods. The second symptom it
// never touched at all: the sun's own patch of light landed everywhere on the floor,
// because nothing above the furniture stopped it.
//
// So the gate is gone and the room is a room. Sun reaches the inside only through
// an aperture — which is what `lib/apertures.ts` has been cutting all along — and
// the TV casts nothing because the wall it hangs on is in shadow, which is not a
// rule about TVs.
//
// Three things about how it is built, each of which is a trap avoided:
//
//   · **Casting is camera-independent, so the dollhouse is untouched.** The old
//     comment claimed a wall that cast would "drop the whole room into darkness the
//     moment the camera came round", and that was simply wrong: back-face culling
//     happens in the COLOUR pass against the view camera, while the shadow pass
//     renders every caster from the light's point of view regardless of where the
//     camera is (three's `WebGLShadowMap.renderObject` tests `castShadow` and
//     `visible`, never the view direction). The near wall still vanishes for the
//     eye and still blocks the sun. Nothing about the shadow depends on orbit.
//   · **The ceiling is a shadow caster and nothing else.** It has to be `visible`
//     — three skips an invisible object in the shadow pass too — so it renders with
//     `colorWrite` and `depthWrite` off instead: present to the light, absent to
//     the eye and to the depth buffer. A back-face-culled ceiling would also have
//     worked and would have appeared when the camera dipped below it, which is a
//     look rather than a lighting fact and not this commit's to decide.
//   · **It must not be raycastable.** It spans the whole footprint at head height,
//     so a ceiling that answered a ray would sit between the pointer and every
//     piece of furniture in the room — the wall meshes below claim their own
//     presses for painting, and this one has nothing to claim.
//
// What is NOT fixed by this, stated rather than left to be found: `castShadow` is a
// property of the object, so a wall now casts into every light's shadow map, a spot
// lamp's included. A lamp standing against a wall therefore throws the wall's shadow
// as well as its own. That was already true of the furniture and is the same trade
// `lib/sun-shadow.ts` described; per-light masking (layers, or two passes) is the
// real fix and is a change to how the scene is lit.

import { useEffect, useMemo, useRef, useState } from 'react';
import { BackSide, DoubleSide, FrontSide, Path, Shape, Vector2, type Group } from 'three';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { Line } from './strokes';
import { useScene } from '@/lib/scene-store';
import { useStudio } from '@/lib/store';
import { isPickingColor, setPickHover, usePickHover } from '@/lib/eyedropper';
import { pickColor } from '@/components/studio/Eyedropper';
import { consumeGizmoClick } from '@/lib/gizmo-press';
import { travelledPastClick } from '@/lib/still-click';
import { useRoomScene } from '@/lib/room-scene';
import { SCENE } from '@/lib/scene-palette';
import { wallApertures, skirtingRuns, type Aperture } from '@/lib/apertures';
import { wallSegments, footprintBounds } from '@/lib/footprint';
import { WALL_KEY } from '@/lib/pick-through';
import { cutInPass, registerCutAwayHider } from '@/lib/cut-away-reveal';
import { cutAwayWithWall } from '@/lib/near-wall';
import {
  floorFinishKey,
  floorFinishMaps,
  peekFinishMaps,
  plasterMaps,
  wallFinishKey,
  wallFinishMaps,
  type SurfaceMaps,
} from '@/lib/textures';
import { FLOOR_SPEC, resolveFloor } from '@/lib/floor-finish';
import { WALL_SPEC, resolveWalls } from '@/lib/wall-finish';
import { clearPending, markPending, stagedView, type FinishChannel, type StagedFinish } from '@/lib/finish-loading';

/** Paint over plaster: enough relief to catch a lamp's raking light, not enough to
 *  read as a pattern from across the room. */
const PLASTER_NORMAL_SCALE = new Vector2(0.5, 0.5);
/** The ceiling's stand-in for floor bounce on 'low' quality, which has no bounce light. */
const CEILING_BOUNCE_LOW = 0.22;
/** Skirting height, metres. Shared with the aperture maths, which needs to know
 *  which openings reach down far enough to interrupt it. */
const SKIRTING_H = 0.1;
/** How far the skirting stands proud of the plaster, metres. It used to be a plane
 *  laid ON the wall's own face, and two surfaces in one plane fight over every pixel:
 *  a sawtooth of wall and board along the foot of every wall, the user's first
 *  picture on 2026-10-01. A board has a thickness, so it has one now. Under
 *  `WALL_GAP` (20 mm) on purpose, so a piece snapped flush to a wall still clears it. */
const SKIRTING_PROUD = 0.012;
/** A click on the room's own surfaces, or a gesture that happened to end over one. */
function isStillClick(e: ThreeEvent<MouseEvent>): boolean {
  // First, and unconditionally: a gizmo ring released over the room is not a choice
  // of it, and the gate must be spent by this click whatever else it turns out to be,
  // or it stays armed and eats an ordinary click one gesture later. See
  // lib/gizmo-press.ts.
  if (consumeGizmoClick()) return false;
  // An orbit that started and ended on the surface is not a choice of it
  // (lib/still-click.ts).
  if (travelledPastClick(e)) return false;
  // A pan held on the keyboard ends over bare floor too, and is not a choice of it.
  return !useStudio.getState().panKeyHeld;
}

/** A finish, prepared without freezing the page.
 *
 *  Generating a finish is a few hundred milliseconds of JavaScript the first time (brick,
 *  tile, stone). Done in the render that asked for it, the press that chose it did not
 *  even show as pressed until it was over. So: a finish already made is used at once; a
 *  new one keeps the WHOLE old finish on screen — maps, colour, sheen and relief, never
 *  the new colour over the old boards (`stagedView` in `lib/finish-loading.ts`, where
 *  the rule is tested) — is marked pending so the editor can say "laying the new
 *  floor…", lets a frame paint, and is built after it. A newer choice made meanwhile
 *  cancels the older build rather than queueing behind it.
 *
 *  The room's FIRST finish is built synchronously, on mount: a room must never open on
 *  the wrong floor for a frame and then change, which reads as a glitch, not a load. */
function useStagedFinish<C>(
  channel: FinishChannel,
  key: string,
  choice: C,
  peek: () => SurfaceMaps | null,
  build: () => SurfaceMaps,
): { choice: C; maps: SurfaceMaps } {
  const [shown, setShown] = useState<StagedFinish<C, SurfaceMaps>>(() => ({ key, choice, maps: build() }));
  const { view, ready, adopt } = stagedView(shown, key, choice, peek);
  // A finish reached from the cache becomes what is on screen, during render, against
  // the key last seen (the repo's rule for a prop-driven reset). `adopt` is non-null only
  // while `shown.key` differs from `key`, and storing it closes that gap, so it settles.
  if (adopt) setShown(adopt);
  useEffect(() => {
    if (ready) return;
    markPending(channel, key);
    let timer: ReturnType<typeof setTimeout> | undefined;
    // rAF then a macrotask: the rAF lets the pressed state and the spinner paint; the
    // timeout moves the build past that paint rather than into the same frame.
    const frame = requestAnimationFrame(() => {
      timer = setTimeout(() => {
        setShown({ key, choice, maps: build() });
        clearPending(channel, key);
      }, 0);
    });
    return () => {
      cancelAnimationFrame(frame);
      if (timer !== undefined) clearTimeout(timer);
      clearPending(channel, key);
    };
    // The key names the maps; `peek`, `build` and `choice` are rebuilt each render, and
    // the choice stored with a build is only read while its key is the chosen one — when
    // `stagedView` hands back the live choice instead.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel, key, ready]);
  return view;
}

/** A wall's start corner at floor level: where its outline's (0, 0) sits. The local +X
 *  of a wall turned by `yaw` is (cos yaw, −sin yaw) in world XZ, the same frame
 *  `wallFrames` draws the selection loop in. */
function wallOrigin(wl: { x: number; z: number; len: number; yaw: number }): [number, number, number] {
  const hw = wl.len / 2;
  return [wl.x - hw * Math.cos(wl.yaw), 0, wl.z + hw * Math.sin(wl.yaw)];
}

export function RoomShell() {
  // Field-level subscriptions, not the whole `room` object: a wall drag replaces
  // `room` on every rAF tick, and painting one wall replaces it too. Subscribing
  // to the object re-rendered the entire shell for changes it doesn't read.
  const height = useScene((s) => s.room.height);
  const footprint = useScene((s) => s.room.footprint);
  const wallColors = useScene((s) => s.room.wallColors);
  // The floor's colour is the user's (or its kind's first swatch, which for planks
  // is the board tone the floor always had); its maps depend only on material, size
  // and grout, so a recolour regenerates nothing. See `lib/floor-finish.ts`.
  const floorChoice = useScene((s) => s.room.floor);
  const chosenFloor = useMemo(() => resolveFloor(floorChoice), [floorChoice]);
  const floorKey = floorFinishKey(chosenFloor.kind, chosenFloor.sizeMM, chosenFloor.grout);
  const { choice: floor, maps: floorMaps } = useStagedFinish(
    'floor',
    floorKey,
    chosenFloor,
    () => peekFinishMaps('floor', floorKey),
    () => floorFinishMaps(chosenFloor.kind, chosenFloor.sizeMM, chosenFloor.grout),
  );
  // The walls' finish is one for the room, multiplying each wall's own colour
  // (`lib/wall-finish.ts`). Plaster is the ceiling's maps too, so it is always ready.
  const wallChoice = useScene((s) => s.room.walls);
  const chosenWalls = useMemo(() => resolveWalls(wallChoice), [wallChoice]);
  const wallKey = wallFinishKey(chosenWalls.kind, chosenWalls.grout);
  const { choice: wallFinish, maps: wallMaps } = useStagedFinish(
    'wall',
    wallKey,
    chosenWalls,
    () => (chosenWalls.kind === 'plaster' ? plasterMaps() : peekFinishMaps('wall', wallKey)),
    () => wallFinishMaps(chosenWalls.kind, chosenWalls.grout),
  );
  const wallSpec = WALL_SPEC[wallFinish.kind];
  const wallRelief = useMemo(() => new Vector2(wallSpec.relief, wallSpec.relief), [wallSpec.relief]);
  const floorRelief = useMemo(() => {
    const r = FLOOR_SPEC[floor.kind].relief;
    return new Vector2(r, r);
  }, [floor.kind]);
  const showGrid = useStudio((s) => s.showGrid);
  const quality = useStudio((s) => s.quality);
  const selectedWall = useStudio((s) => s.selectedWall);
  const setSelectedWall = useStudio((s) => s.setSelectedWall);
  const floorSelected = useStudio((s) => s.selectedFloor);
  const setSelectedFloor = useStudio((s) => s.setSelectedFloor);
  const [hoverWall, setHoverWall] = useState<number | null>(null);

  const gridLines = useMemo(() => {
    const lines: Array<[[number, number, number], [number, number, number]]> = [];
    // Span the footprint bounding box — it may be off-centre after wall moves.
    const b = footprintBounds(footprint);
    const div = 14;
    for (let i = 0; i <= div; i++) {
      const u = b.minX + (i / div) * b.width;
      lines.push([
        [u, 0.002, b.minZ],
        [u, 0.002, b.maxZ],
      ]);
    }
    for (let j = 0; j <= 10; j++) {
      const v = b.minZ + (j / 10) * b.depth;
      lines.push([
        [b.minX, 0.002, v],
        [b.maxX, 0.002, v],
      ]);
    }
    return lines;
  }, [footprint]);

  // Floor outline from the polygon footprint. Shape is built in XY; the mesh is
  // laid flat with rot[-90°] about X which maps shape-Y → world -Z, so we feed
  // (x, -z) to keep the floor aligned with the walls (placed in XZ).
  //
  // Only the Shape is memoised — the geometry itself is declared as
  // <shapeGeometry args={…}/> below so R3F owns its lifecycle. It used to be
  // `new ShapeGeometry(shape)` handed over as geometry={…}: R3F auto-disposes
  // only what it creates, so every footprint change orphaned a buffer on the
  // GPU. A wall drag emits one per commit, and VRAM climbed until context loss.
  const floorShape = useMemo(() => {
    const shape = new Shape();
    footprint.forEach((p, i) => (i ? shape.lineTo(p[0], -p[1]) : shape.moveTo(p[0], -p[1])));
    shape.closePath();
    return shape;
  }, [footprint]);
  // The selected floor's edge, a hair above the boards so it never fights them.
  const floorEdge = useMemo(
    () => [...footprint, footprint[0]].map(([x, z]) => [x, 0.004, z] as [number, number, number]),
    [footprint],
  );

  // One inward-facing single-sided wall per polygon edge — the near one culls.
  const walls = useMemo(() => wallSegments(footprint), [footprint]);

  // Windows and doors are HOLES in the wall, not panels in front of it. Built
  // from the effective scene (`useRoomScene`) rather than the stored parts, so an
  // opening follows its window when the user slides it along the wall.
  const parts = useRoomScene();
  const cut = useMemo(
    () => wallApertures(parts, footprint, walls, height),
    [parts, footprint, walls, height],
  );
  // Held by VALUE. `useRoomScene` hands back a new list whenever anything moves, and a
  // drag that carries company writes the store every frame — so keyed on `cut` itself,
  // every wall re-triangulated and re-uploaded its geometry per pointer move to redraw
  // the same holes. Only a window or a door moving changes this string.
  const cutKey = JSON.stringify([...cut]);
  const apertures = useMemo(() => new Map<number, Aperture[]>(JSON.parse(cutKey)), [cutKey]);

  // `THREE.Shape` triangulates an outline with holes through Earcut, so cutting a
  // wall needs no CSG library — and a ShapeGeometry in the XY plane faces +Z just
  // as planeGeometry did, which is what keeps the near-wall back-face culling
  // (the whole dollhouse trick) working unchanged.
  //
  // The outline is drawn from the wall's START CORNER at floor level — (0, 0) to
  // (len, height) — and the mesh is placed at that corner (`wallOrigin`), because a
  // ShapeGeometry's UVs ARE its outline coordinates. Drawn about the wall's centre, a
  // brick course or a tile row was measured from mid-height: the first course did not
  // sit on the floor, and changing the ceiling slid every course by half the change.
  // Apertures stay in their centred frame (`lib/apertures.ts`) and are shifted here.
  const wallShapes = useMemo(
    () =>
      walls.map((wl, i) => {
        const hw = wl.len / 2;
        const hh = height / 2;
        const shape = new Shape();
        shape.moveTo(0, 0);
        shape.lineTo(wl.len, 0);
        shape.lineTo(wl.len, height);
        shape.lineTo(0, height);
        shape.closePath();
        for (const a of apertures.get(i) ?? []) {
          const hole = new Path();
          hole.moveTo(a.x0 + hw, a.y0 + hh);
          hole.lineTo(a.x1 + hw, a.y0 + hh);
          hole.lineTo(a.x1 + hw, a.y1 + hh);
          hole.lineTo(a.x0 + hw, a.y1 + hh);
          hole.closePath();
          shape.holes.push(hole);
        }
        return shape;
      }),
    [walls, height, apertures],
  );

  // Selection / hover frame loops, memoised alongside the walls. drei's <Line>
  // keys its LineGeometry on the `points` identity, so an inline array literal
  // meant a fresh geometry + GPU upload on every render — including every tick
  // of a wall drag, which is exactly when the frame is on screen.
  const wallFrames = useMemo(
    () =>
      walls.map((wl) => {
        const hx = (wl.len / 2) * Math.cos(wl.yaw);
        const hz = (wl.len / 2) * Math.sin(wl.yaw);
        const a: [number, number, number] = [wl.x - hx, 0.02, wl.z + hz];
        const b: [number, number, number] = [wl.x + hx, 0.02, wl.z - hz];
        const c: [number, number, number] = [wl.x + hx, height - 0.02, wl.z - hz];
        const d: [number, number, number] = [wl.x - hx, height - 0.02, wl.z + hz];
        return [a, b, c, d, a];
      }),
    [walls, height],
  );

  return (
    <group>
      {/* Floor — double-sided so it reads from above and below. A still click
          selects it, the way a wall is selected, and the panel shows what it is
          made of: until then its finish lived only in a shut rail section, and a
          surface you cannot click reads as one you cannot change. No hover cue on
          purpose: the floor is under the pointer nearly all the time, and a cursor
          that is always a hand says nothing. */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        receiveShadow
        onClick={(e: ThreeEvent<MouseEvent>) => {
          e.stopPropagation();
          if (!isStillClick(e)) return;
          if (isPickingColor()) return pickColor({ kind: 'floor' });
          setSelectedFloor(true);
        }}
        // The sampler card's preview while picking. A wall in front claims the
        // hover through its own over/out, so the floor only takes it when free.
        onPointerMove={() => {
          if (isPickingColor() && usePickHover.getState().source?.kind !== 'wall') setPickHover({ kind: 'floor' });
        }}
        onPointerOut={() => {
          if (usePickHover.getState().source?.kind === 'floor') setPickHover(null);
        }}
      >
        <shapeGeometry args={[floorShape]} />
        <meshStandardMaterial
          color={floor.color}
          roughness={FLOOR_SPEC[floor.kind].roughness}
          metalness={0}
          side={DoubleSide}
          {...floorMaps}
          normalScale={floorRelief}
        />
      </mesh>
      {floorSelected && (
        <group userData={{ helper: true }}>
          <Line points={floorEdge} color={SCENE.accent} lineWidth={2.5} />
        </group>
      )}

      {/* Ceiling, for the eye. A separate mesh from the shadow caster below because the
          two want opposite things: that one must be drawn in no pass but the light's,
          this one in the colour pass only. Its BACK face is the side that looks down
          into the room (it shares the floor's shape and rotation, whose front looks
          up), so it shows whenever the camera is below it — orbiting low, looking in
          at eye level — and culls the moment the camera rises above it, which keeps
          the dollhouse view from above exactly as it was. No shadows either way: it
          neither needs to cast (its twin does) nor receive (receiving the sun's map
          from the plane that writes it is self-shadowing acne). Not raycastable, for
          the twin's reason.
          A ceiling is lit almost entirely by light thrown back up off the floor. On
          'high' that is `Room.tsx`'s bounce light; 'low' has none, and without it the
          one surface facing straight down read as a muddy brown lid at eye level. So on
          'low' it carries a faint glow of its own colour standing in for the bounce,
          and on 'high' none, so the two are not counted twice. */}
      <mesh name="ceiling-view" position={[0, height, 0]} rotation={[-Math.PI / 2, 0, 0]} raycast={() => null}>
        <shapeGeometry args={[floorShape]} />
        <meshStandardMaterial
          color={SCENE.ceiling}
          roughness={0.95}
          metalness={0}
          side={BackSide}
          {...plasterMaps()}
          normalScale={PLASTER_NORMAL_SCALE}
          emissive={SCENE.ceiling}
          emissiveIntensity={quality === 'high' ? 0 : CEILING_BOUNCE_LOW}
        />
      </mesh>

      {/* Ceiling — for the sun, not for the eye. See the header: `visible` has to
          stay true or three skips it in the shadow pass, so it is `colorWrite` and
          `depthWrite` that are off. It reuses the FLOOR's shape and the floor's
          rotation, lifted to the wall height: the material is double-sided and
          never drawn, so which way its normal points cannot matter, and building a
          second footprint Shape for it would be a second answer to "what polygon is
          this room". */}
      <mesh name="ceiling-shadow" position={[0, height, 0]} rotation={[-Math.PI / 2, 0, 0]} castShadow raycast={() => null}>
        <shapeGeometry args={[floorShape]} />
        <meshBasicMaterial side={DoubleSide} colorWrite={false} depthWrite={false} />
      </mesh>

      {showGrid &&
        gridLines.map((pts, i) => (
          <Line key={i} points={pts} color="#131311" transparent opacity={0.06} lineWidth={0.5} />
        ))}

      {/* Walls — single-sided, normal points inward → near wall back-face-culls.
          They CAST as well as receive, which is what seals the room against the sun
          (see the header). The apertures are already holes in this geometry, so the
          light that comes through a window comes through it in the shadow map too —
          one polygon, one answer, rather than a second description of where the
          openings are.
          Clickable to select + paint; selected/hovered wall gets an accent frame. */}
      {walls.map((wl, i) => {
        const color = wallColors?.[i] ?? SCENE.wall;
        const isSel = selectedWall === i;
        const isHov = hoverWall === i;
        return (
          <group key={`w-${i}`}>
            <mesh
              position={wallOrigin(wl)}
              rotation={[0, wl.yaw, 0]}
              // How the room's right-click knows a press landed on plaster rather
              // than floor or air — see `firstSurface` in lib/pick-through.ts.
              userData={{ [WALL_KEY]: i }}
              receiveShadow
              castShadow
              onClick={(e: ThreeEvent<MouseEvent>) => {
                e.stopPropagation();
                // A rotate whose ring passed over this wall ends in a click here,
                // and a gesture is not a click on the thing it happened to finish
                // over. Without this the wall got selected by a gizmo drag AND the
                // gate stayed armed with nothing to consume it, so it went on to eat
                // an ordinary click one gesture later. See lib/gizmo-press.ts.
                if (!isStillClick(e)) return;
                // The eyedropper reads the wall's PAINT, not its lit pixel — see
                // lib/eyedropper.ts.
                if (isPickingColor()) return pickColor({ kind: 'wall', index: i });
                setSelectedWall(i);
              }}
              onPointerOver={(e: ThreeEvent<PointerEvent>) => {
                e.stopPropagation();
                setHoverWall(i);
                if (isPickingColor()) setPickHover({ kind: 'wall', index: i });
                document.body.style.cursor = 'pointer';
              }}
              onPointerOut={(e: ThreeEvent<PointerEvent>) => {
                e.stopPropagation();
                setHoverWall((h) => (h === i ? null : h));
                const was = usePickHover.getState().source;
                if (was?.kind === 'wall' && was.index === i) setPickHover(null);
                document.body.style.cursor = '';
              }}
            >
              <shapeGeometry args={[wallShapes[i]]} />
              <meshStandardMaterial color={color} roughness={wallSpec.roughness} metalness={0} side={FrontSide} {...wallMaps} normalScale={wallRelief} />
            </mesh>
            {/* Selection / hover frame — drawn just inside the room face so it
                reads on the visible side. Marked as an editor helper so
                SceneCapture strips it out of the exported PNG. */}
            {(isSel || isHov) && (
              <group userData={{ helper: true }}>
                <Line
                  points={wallFrames[i]}
                  color={SCENE.accent}
                  lineWidth={isSel ? 2.5 : 1.2}
                  transparent
                  opacity={isSel ? 1 : 0.5}
                />
              </group>
            )}
          </group>
        );
      })}

      {/* Skirting along the inner base of each wall, in runs BETWEEN any doorway.
          Not cut as a hole like the wall above: a door opening spans the whole
          100 mm strip, so the hole would touch the outline top and bottom and
          leave Earcut two degenerate slivers. */}
      {walls.map((wl, i) => (
        <WallSkirting key={`sk-${i}`} wl={wl} runs={skirtingRuns(wl.len, apertures.get(i) ?? [], SKIRTING_H)} wall={i} />
      ))}
    </group>
  );
}

type WallSeg = ReturnType<typeof wallSegments>[number];

/** One wall's skirting, which goes when its wall goes.
 *
 *  A board with a thickness is a closed box, and a box has a back. The wall above it
 *  is a single-sided plane that the dollhouse cut-away removes by back-face culling;
 *  the board's outer face points the other way, so from outside the room it stayed —
 *  a grey strip floating across the foot of the view in front of everything, with the
 *  furniture behind it showing through its edge in stripes. The user's picture of a
 *  wardrobe, 2026-10-01. So the board asks the wall's own question, through the
 *  plane of the plaster (`cutAwayWithWall` at depth 0), and hides with it.
 *
 *  `visible` is the right switch HERE and is the wrong one in `CutAway.tsx`: the
 *  skirting casts no shadow, so leaving the shadow pass costs nothing it was doing.
 *  It does take the wall's right-click (`WALL_KEY`), and a hidden board drops out of
 *  the raycast with it.
 *
 *  A mirror asks the same question again from its own eye, so a mirror facing this wall
 *  shows the board exactly when it shows the plaster above it: see
 *  `lib/cut-away-reveal.ts`. */
function WallSkirting({ wl, runs, wall }: { wl: WallSeg; runs: Array<[number, number]>; wall: number }) {
  const ref = useRef<Group>(null);
  // What the main camera decided this frame, for a mirror's pass to hand back.
  const shown = useRef(true);
  const wallNow = useRef(wl);
  wallNow.current = wl;
  useEffect(
    () =>
      registerCutAwayHider({
        seenFrom: (view) => {
          const g = ref.current;
          if (!g) return;
          const w = wallNow.current;
          g.visible = !cutInPass(view, !shown.current, [w.x, 0, w.z], w.yaw, (eye) => cutAwayWithWall(eye, [w.x, 0, w.z], w.yaw, 0));
        },
      }),
    [],
  );
  useFrame(({ camera }) => {
    const g = ref.current;
    if (!g) return;
    g.visible = !cutAwayWithWall([camera.position.x, camera.position.y, camera.position.z], [wl.x, 0, wl.z], wl.yaw, 0);
    shown.current = g.visible;
  });
  return (
    <group ref={ref}>
      {runs.map(([a, b], k) => {
        const mid = (a + b) / 2;
        // Runs are off-centre, so each one is offset along the wall's own
        // tangent — (cos yaw, -sin yaw), the same axis the openings are
        // measured on — and half its thickness along the inward normal,
        // (sin yaw, cos yaw), the side the wall's face looks into.
        const out = SKIRTING_PROUD / 2;
        return (
          <mesh
            key={`sk-${wall}-${k}`}
            position={[
              wl.x + mid * Math.cos(wl.yaw) + out * Math.sin(wl.yaw),
              SKIRTING_H / 2,
              wl.z - mid * Math.sin(wl.yaw) + out * Math.cos(wl.yaw),
            ]}
            rotation={[0, wl.yaw, 0]}
            // A right-click on the board is a right-click on its wall: without the
            // tag, `firstSurface` read it as 'other' and the room's menu opened.
            userData={{ [WALL_KEY]: wall }}
          >
            <boxGeometry args={[b - a, SKIRTING_H, SKIRTING_PROUD]} />
            {/* Satin, not flat: skirting is trim paint, and the soft highlight along its
                top edge is most of what separates it from the wall above. */}
            <meshStandardMaterial color="#D8D3C6" roughness={0.55} side={FrontSide} />
          </mesh>
        );
      })}
    </group>
  );
}
