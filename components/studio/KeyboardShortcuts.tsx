'use client';

// Studio-wide keyboard input, plus the studio's one live region. Both are mounted
// once by the room layout.
//
// Character-key scoping (WCAG 2.1.4): W / S / R / F / V / Delete are single
// characters and used to be bound to `window` with only a text-field guard — so
// tabbing to any button and typing "s" silently switched the gizmo to Scale.
// They now fire only while the studio *surface* itself holds focus. The surface
// takes focus when you press on the room rather than on a control (see
// `studioSurfaceProps`), so clicking the room arms the keys and clicking chrome
// disarms them. Modifier combos (undo, duplicate, select-all, settings) are
// exempt from 2.1.4 and stay live anywhere in the studio — this component only
// exists on studio routes.
//
// The live region lives here because it is the output half of the same problem:
// the 3D canvas is opaque to assistive tech, so selection, the position a piece
// actually resolved to, the snap mode and any refusal have to be spoken by the
// shell instead.

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { v4 as uuid } from 'uuid';
import { useStudio, useSettings } from '@/lib/store';
import { useScene } from '@/lib/scene-store';
import { currentRiderRelation, currentRoomScene, useRoomScene } from '@/lib/room-scene';
import { dropMoves, orphanDrops, recordDrops, undoDrops, type DropRecord } from '@/lib/orphan-drop';
import { turnInPlace, turnSwingsInto, refusalCause } from '@/lib/drag-resolve';
import { planConvoy, travellingWorld } from '@/lib/drag-convoy';
import { cascadeTransform, snapshotDescendants } from '@/lib/rigid-parent';
import { turnNudge, turnAngleHeld, turnDrop, REFUSAL_HOLD_MS } from '@/lib/refusal';
import { playSound } from '@/lib/sound';
import { useDragLive } from '@/lib/drag-live';
import { useHistory, applySnapshot, startHistoryRecording } from '@/lib/history';
import { type ScenePart } from '@/lib/scene-spec';
import { placeCopies } from '@/lib/duplicate-place';
import { formatDim, formatLength } from '@/lib/units';
import { ANNOUNCE_EVENT, announce } from '@/lib/announce';
import { settingsHref } from '@/lib/settings-return';
import { toast } from '@/components/ui/StorageToast';
import { isHideInterfaceKey, toggleInterface } from '@/lib/hide-interface';
import { isNumpadCameraKey } from '@/lib/numpad-nav';
import { isPickingColor, setPickingColor } from '@/lib/eyedropper';

export const STUDIO_SURFACE_ID = 'danmu-studio-surface';

/** Anything the browser can focus. Pressing on one of these means the user is
 *  operating chrome, so the surface must not steal the focus back. */
const FOCUSABLE =
  'button, a[href], input, select, textarea, [contenteditable="true"], [tabindex]:not([tabindex="-1"])';

function surfaceEl(): HTMLElement | null {
  return typeof document === 'undefined' ? null : document.getElementById(STUDIO_SURFACE_ID);
}

/** The arming condition for bare character keys: focus is on the studio surface
 *  itself, not on any control inside it. */
export function studioSurfaceFocused(): boolean {
  const el = surfaceEl();
  return !!el && document.activeElement === el;
}

/** May a character key drive the room's camera? While the room has focus, or while
 *  nothing does (a fresh load), and never over a field or an open dialog. */
export function roomKeysArmed(target: EventTarget | null): boolean {
  if (isTypingOrDialog(target)) return false;
  const active = document.activeElement;
  return studioSurfaceFocused() || !active || active === document.body;
}

/** Give the keyboard back to the room after a piece arrived from the Library.
 *
 *  A press on a Library row focuses the row — the browser does that for any button,
 *  and a drag starts with that same press — so after a drop or a click-add the new
 *  piece was selected while focus sat on the row. Delete and Backspace are armed only
 *  while the room itself has focus (`studioSurfaceFocused`, WCAG 2.1.4), so the key
 *  did nothing to the piece, and the keypress lit the row's focus ring instead: the
 *  user's "weird highlighting of the row". The new piece is what the user is now
 *  working on, so the room is where the keys belong.
 *
 *  Only for a pointer gesture. A keyboard user who added a piece with Enter is
 *  working down the list, and taking their place in it away would be the worse
 *  failure. */
export function focusStudioSurface(): void {
  surfaceEl()?.focus({ preventScroll: true });
}

/** Spread onto the element that wraps the studio's work surface (rails + canvas).
 *  Makes it programmatically focusable and gives it focus on a press that isn't
 *  on a control, which is what scopes the single-character shortcuts. */
export function studioSurfaceProps() {
  return {
    id: STUDIO_SURFACE_ID,
    tabIndex: -1,
    onPointerDown: (e: ReactPointerEvent) => {
      const t = e.target as Element | null;
      if (t?.closest?.(FOCUSABLE)) return;
      surfaceEl()?.focus({ preventScroll: true });
    },
    // The surface is a focus *scope*, not a control — a ring around the whole
    // work area would read as an error.
    style: { outline: 'none' as const },
  };
}

/** Guard for the capture-phase Escape handlers the floating panels install. They
 *  run before anything else sees the key, so they have to yield to a field being
 *  edited and to any dialog stacked in front of them. */
export function isTypingOrDialog(target: EventTarget | null): boolean {
  const t = target as HTMLElement | null;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return true;
  return typeof document !== 'undefined' && !!document.querySelector('[role="dialog"]');
}

// ─── Announcements ──────────────────────────────────────────────────────────
//
// `announce` itself moved to `lib/announce.ts`. Only the RENDERING is left here,
// which is the half that needs to be a component; the dispatch had to be reachable
// from `lib/`, where a wall move now has a refusal to speak and cannot import a
// component to do it.

export function StudioAnnouncer() {
  // Resolved: what it reads out is where the piece is now, not where it started.
  const parts = useRoomScene();
  const selectedPartId = useStudio((s) => s.selectedPartId);
  const selection = useStudio((s) => s.selection);
  const selectedWall = useStudio((s) => s.selectedWall);
  const snapMode = useStudio((s) => s.snapMode);
  const draggingId = useStudio((s) => s.draggingId);
  const dimUnit = useSettings((s) => s.dimUnit);
  // `seq` forces a text change when the same sentence is announced twice: a live
  // region only speaks when its content differs from last time.
  const [spoken, setSpoken] = useState<{ text: string; seq: number }>({ text: '', seq: 0 });

  useEffect(() => {
    function onMsg(e: Event) {
      const text = (e as CustomEvent<string>).detail ?? '';
      setSpoken((prev) => ({ text, seq: prev.seq + 1 }));
    }
    window.addEventListener(ANNOUNCE_EVENT, onMsg);
    return () => window.removeEventListener(ANNOUNCE_EVENT, onMsg);
  }, []);

  const primary = parts.find((p) => p.id === selectedPartId);
  const pos = primary?.pos ?? null;
  const snapLabel =
    snapMode === 'off' ? 'Snap off' : snapMode === 'fine' ? 'Snap on, fine steps' : 'Snap on, coarse steps';

  // Held back mid-drag: announcing every frame of a drag is noise. The committed
  // position is what matters.
  let state = '';
  if (!draggingId) {
    if (primary && pos) {
      state =
        `${primary.name} selected, ${formatDim(pos[0] * 1000, dimUnit)} across and ` +
        `${formatDim(pos[2] * 1000, dimUnit)} back, in ${dimUnit}. ${snapLabel}.` +
        (selection.length > 1 ? ` ${selection.length} pieces selected.` : '');
    } else if (selectedWall !== null) {
      state = `Wall ${selectedWall + 1} selected. Drag it to resize the room, or paint it in the panel on the right.`;
    }
  }

  return (
    <div className="sr-only">
      <div role="status" aria-live="polite">
        {state}
      </div>
      <div role="status" aria-live="polite">
        {spoken.text}
        {spoken.seq % 2 === 1 ? ' ' : ''}
      </div>
    </div>
  );
}

// ─── Selection-wide actions the accelerators need ───────────────────────────

export function selectedIds(): string[] {
  const s = useStudio.getState();
  if (s.selection.length > 0) return s.selection;
  return s.selectedPartId ? [s.selectedPartId] : [];
}

/** The one way a piece leaves the room, from every surface: the row trash, the
 *  Inspector button, the plan and the Delete key.
 *
 *  No confirmation dialog HERE, and that is a statement about this function
 *  rather than about every delete. Removing a chair is cheap and fully reversible
 *  — history covers structure, and the toast puts the reversal one click away, on
 *  the same screen, without asking permission first. A dialog on a reversible
 *  action only teaches people to dismiss dialogs, which is what makes the
 *  irreversible ones (deleting a saved layout, resetting every transform)
 *  dangerous. Those keep their confirm; this doesn't.
 *
 *  Undo here restores through the store rather than through `applySnapshot`:
 *  history snapshots are debounced 250ms, so a fast click on Undo would
 *  otherwise pop the state *before* the delete. Re-inserting the parts is a
 *  normal edit, and history records it like any other. */
export function removeParts(ids: string[], opts?: { selectAfter?: string | null }) {
  if (ids.length === 0) return;
  const before = useScene.getState().parts;
  const doomed = before.filter((p) => ids.includes(p.id));
  if (doomed.length === 0) return;

  // Gravity is part of the room: whatever was standing on what is leaving comes down.
  // Asked of the scene BEFORE the pieces go, because "resting on" needs the support
  // there to be found — and of the effective transforms, which is what the Inspector's
  // banner asks. See `lib/orphan-drop.ts`.
  const drops = orphanDrops(currentRoomScene(), new Set(doomed.map((p) => p.id)));
  const landed = recordDrops(drops, useStudio.getState().positions, useStudio.getState().parentIds);

  useScene.setState({ parts: before.filter((p) => !ids.includes(p.id)) });
  for (const d of drops) {
    if (dropMoves(d)) useStudio.getState().setPosition(d.id, d.to);
    useStudio.getState().landOn(d.id, d.supportId ?? undefined);
  }

  // Selection survives everything that didn't just leave: deleting one row of a
  // multi-select must not collapse the rest of it. `selectAfter` overrides for
  // the list, which has a specific next row in mind.
  const st = useStudio.getState();
  if (opts && 'selectAfter' in opts) {
    st.setSelected(opts.selectAfter ?? null);
  } else {
    const gone = new Set(ids);
    const kept = st.selection.filter((x) => !gone.has(x));
    const primary =
      st.selectedPartId && !gone.has(st.selectedPartId)
        ? st.selectedPartId
        : kept[kept.length - 1] ?? null;
    st.setSelection(kept, primary);
  }

  // Spoken by the toast, not by `announce`: the toast host is itself a polite
  // live region, so doing both says the removal twice.
  //
  // Title and action only. "Undo brings it straight back" was a second line of
  // prose restating the button sitting next to it, and it doubled the height of a
  // card that floats over the room.
  const many = doomed.length > 1;
  toast({
    title: many ? `${doomed.length} pieces removed` : `“${doomed[0].name}” removed`,
    action: { label: 'Undo', onClick: () => restoreParts(doomed, before, landed) },
    ttl: 8000,
  });
}

/** Put removed parts back where they sat in the list, skipping any that are
 *  already there (a second click, or an undo that beat the toast to it).
 *
 *  `landed` is what the delete dropped, and it goes back with the pieces that were
 *  holding them up — a lamp left on the floor beside its restored desk is half an
 *  undo. Only when the parts actually came back, so an undo that lost the race to
 *  history's does not write a second time. */
function restoreParts(doomed: ScenePart[], before: ScenePart[], landed: DropRecord[] = []) {
  const current = useScene.getState().parts;
  const present = new Set(current.map((p) => p.id));
  const revived = [...current];
  for (const p of doomed) {
    if (present.has(p.id)) continue;
    const at = before.findIndex((b) => b.id === p.id);
    revived.splice(at < 0 || at > revived.length ? revived.length : at, 0, p);
  }
  if (revived.length === current.length) return;
  useScene.setState({ parts: revived });
  if (landed.length > 0) {
    const st = useStudio.getState();
    const undone = undoDrops(landed, st.positions, st.parentIds);
    if (undone.positions !== st.positions) {
      st.loadTransforms({ positions: undone.positions, rotations: st.rotations, dims: st.dims });
    }
    if (undone.parentIds !== st.parentIds) st.setParentIds(undone.parentIds);
  }
  const back = doomed.filter((p) => !present.has(p.id));
  if (back.length === 1) useStudio.getState().setSelected(back[0].id);
  announce(back.length === 1 ? `“${back[0].name}” is back.` : `${back.length} pieces are back.`);
}

/** Delete/Backspace: the selection leaves the room, with the same Undo toast as
 *  every other delete.
 *
 *  It used to be the one delete gesture that asked first, on the argument that a
 *  keypress can be a typing reflex that missed a field. The user asked for the
 *  dialog to go (2026-10-01), and the reflex is already answered where it starts:
 *  the key handler only runs while the studio surface has focus
 *  (`studioSurfaceFocused`), so a Backspace typed into a field never reaches here,
 *  and what does reach here is one click from coming back. */
export function deleteSelection() {
  removeParts(selectedIds());
}

/** @param explicit which pieces to copy, when the gesture names them rather than
 *  meaning "the selection" — Ctrl-clicking one row in the rail says add another of
 *  THAT, whatever happens to be selected. */
export function duplicateSelection(explicit?: string[]) {
  const ids = explicit ?? selectedIds();
  if (ids.length === 0) return;
  const sc = useScene.getState();

  // Duplicating copies the piece as it STANDS, not as it was authored — and puts it
  // beside the original rather than in it (`lib/duplicate-place.ts`, where the
  // reasons are written down).
  const live = currentRoomScene();
  const pairs = ids
    .map((id) => ({ base: sc.parts.find((p) => p.id === id), eff: live.find((p) => p.id === id) }))
    .filter((x): x is { base: ScenePart; eff: ScenePart } => !!x.base && !!x.eff);
  if (pairs.length === 0) return;
  const { spots, clear, beside } = placeCopies(pairs.map((x) => x.eff), live, sc.room.footprint, sc.room.height);

  const created: string[] = [];
  const copyOf = new Map<string, string>();
  pairs.forEach(({ base, eff }, i) => {
    const copy: ScenePart = {
      ...base,
      id: `${base.category}-${uuid().slice(0, 6)}`,
      pos: spots[i].pos,
      rot: spots[i].rot,
      dimMM: eff.dimMM,
      // A copy is its own piece: inheriting the merge group would make it move
      // with a group the user never added it to.
      groupId: undefined,
    };
    useScene.getState().addPart(copy);
    copyOf.set(base.id, copy.id);
    created.push(copy.id);
  });
  // A copy of a rider is a rider — of whatever the COPY landed on, which is not always
  // what its original rides: a lamp off a full nightstand goes onto the other one, and
  // one copied with its desk onto the desk's copy. Linking it to the original's support
  // instead wrote an edge that overrode the right one, so dragging the nightstand it
  // actually stood on left it in the air. Without the relation at all the copy is
  // severed from its support: shrink the desk back and the original returns while the
  // copy stays where it was.
  pairs.forEach(({ base }, i) => {
    const on = spots[i].support;
    if (!on) return;
    const target = on.copy ? copyOf.get(on.id) : on.id;
    if (target) useStudio.getState().setParent(copyOf.get(base.id)!, target);
  });

  useStudio.getState().setSelection(created, created[created.length - 1]);
  if (clear) {
    // "Beside" only when it is: the room search can put a copy metres away.
    const where = beside ? (created.length === 1 ? ' beside it' : ' beside them') : '';
    announce(created.length === 1 ? `Copy added${where} and selected.` : `${created.length} copies added${where} and selected.`);
  } else {
    // Rule 2: when it does not fit, say so. The copy is made — a Duplicate that does
    // nothing reads as broken — and outlined red where it stands.
    paintRefusal(created);
    announce(
      created.length === 1
        ? 'No clear space left in the room, so the copy overlaps something. Move it somewhere clear.'
        : 'No clear space left in the room, so the copies overlap something. Move them somewhere clear.',
    );
  }
}

/** Live handle for the outline timer, so a second turn replaces the first's countdown
 *  rather than letting the earlier one clear the later one's outline early. */
let refusalPaintTimer: ReturnType<typeof setTimeout> | null = null;

/** Outline these pieces red for `REFUSAL_HOLD_MS`, on whichever tab is mounted.
 *
 *  A gesture with no pointer under it has nothing the user could have watched, so the
 *  refusal has to be drawn afterwards or it is not shown at all. `REFUSAL_HOLD_MS` is
 *  `lib/refusal.ts`'s number, not a fresh one — the two drag paths already hold their
 *  outlines for exactly that long and a turn that flashed for a different duration would
 *  read as a different kind of event. */
function paintRefusal(ids: string[]) {
  if (refusalPaintTimer) clearTimeout(refusalPaintTimer);
  refusalPaintTimer = null;
  useDragLive.getState().setRefusedIds(ids);
  if (ids.length === 0) return;
  refusalPaintTimer = setTimeout(() => {
    refusalPaintTimer = null;
    useDragLive.getState().setRefusedIds([]);
  }, REFUSAL_HOLD_MS);
}

/** A quarter turn on every selected piece, about its own centre.
 *
 *  **The angle is taken; that is what "keep and report" means here** (§ B.14,
 *  decided 2026-09-03). Refusing a turn would make a piece in a tight corner
 *  unturnable. What the turn does NOT do is succeed in silence: the resolve says
 *  whether the piece still fits at the new angle, and this says so out loud.
 *  **One exception, 2026-09-30:** a turn that swings a piece into trouble it was
 *  clear of is held (`turnSwingsInto`) — a chair tucked under a desk and turned
 *  sideways put its back through the top. A piece already refused where it stands
 *  still turns, which keeps the corner case above turnable.
 *
 *  It used to do neither. `spinSelection` wrote `setRotation` raw — the fourth turn
 *  gesture in the app and the only one that ran through no pipeline at all, so it
 *  had no containment, no legality answer, and left a piece's rigid children behind
 *  when it turned: a quarter turn on a nightstand spun the nightstand and left the
 *  lamp facing the old way, beside it. Its docblock defended that as rule 2's "never
 *  silently nudge furniture", which reads well and was the wrong half of the rule —
 *  the plan's turn handle, its two keyboard paths and the 3D gizmo all clamp AND
 *  report, and one gesture reached four ways must not be four answers. `turnInPlace`
 *  is where those three decisions live; this is now the fourth caller rather than
 *  the exception. Two documents in this repo had drifted into calling the same
 *  outcome the contract and the defect, which is what a rule with no single owner
 *  does.
 *
 *  Each selected piece is an INDEPENDENT turn about its own centre — a set does not
 *  pivot about one of its members, which is the rule `resolveConvoy` states for
 *  'turn' — so the scene is re-read per piece and the second piece sees where the
 *  first one ended up.
 *
 *  This block sat 22 lines up, above `refusalPaintTimer`, from the commit that
 *  inserted `paintRefusal` between it and its function — so the longest explanation
 *  in this file documented a one-line `let`. `tests/docblock-adjacency.test.ts` saw
 *  only the symptom it can see, two doc comments in a row, and the cheap way to
 *  green it is to demote the neighbour to `//` and leave this one where it was
 *  wrong. Moving it is the fix; the sweep going quiet is a side effect. */
export function spinSelection(quarterTurns = 1) {
  const ids = selectedIds();
  if (ids.length === 0) return;
  const { setRotation, setPosition, setTransformsFor } = useStudio.getState();
  const room = useScene.getState().room;
  const dimUnit = useSettings.getState().dimUnit;

  /** Pieces the room would not take at the new angle, in selection order. The `id` is
   *  for the DRAWING and the `name` for the sentence — the same split `refusal.ts`
   *  makes between `blockedIds` and `blockedBy`, and for the same reason. */
  const refused: Array<{ id: string; name: string; why: string }> = [];
  /** Pieces the containment clamp had to SLIDE to keep the turn inside the room.
   *  Not a refusal — the turn is taken — but not silence either. */
  const nudged: Array<{ name: string; by: number }> = [];
  /** Pieces whose final angle was decided by their WALL rather than by the request. */
  const held: string[] = [];
  /** Turns HELD because they would swing into something (`turnSwingsInto`) — said
   *  as the plan says them, "stays at N degrees", because "does not fit at that
   *  angle" alone reads as though it turned and is now stuck. */
  const stayed: Array<{ id: string; name: string; deg: number; why: string }> = [];
  /** Pieces the turn moved vertically, positive down. A piece that turned off the
   *  table it was standing on falls, and nothing else in the sentence can say so. */
  const dropped: Array<{ name: string; by: number }> = [];
  /** How many actually took the angle they were asked for. */
  let took = 0;

  // A piece that RIDES another piece in the same selection is carried by that piece's
  // cascade, and must not also be turned on its own account — that is two turns, not
  // one. Select a nightstand AND the lamp standing on it (Ctrl+A reaches it in one
  // press): iteration one turns the nightstand and `cascadeTransform` writes the lamp
  // to +90°; iteration two re-reads the scene, sees the override the cascade just
  // wrote, and takes the lamp to +180° — every rigid child in the set ends a quarter
  // turn out of step with the thing it stands on.
  //
  // `lib/drag-convoy.ts` already owns this rule for a drag (`if (!wanted.has(p.id) ||
  // travelling.has(p.id)) continue`) and a turn is the same rule for the same reason.
  // Filtered UP FRONT rather than as the loop goes, so the answer does not depend on
  // whether the rider or its support came first in the selection.
  //
  // And asked of the relation the convoy below carries by, re-checked against the
  // scene the same way, because either half alone turns a lamp wrong. A chain over
  // the raw `parentIds` sees no link under a lamp the room came with, so the cascade
  // would turn it and then it would be turned again on its own account; the union
  // unchecked still names the nightstand for a seeded lamp since set down on the
  // floor, so it would be skipped here while the cascade, which does check, leaves
  // it behind — turned by nobody.
  const restsOn = currentRiderRelation();
  const startScene = currentRoomScene();
  const carried = new Set<string>();
  for (const id of ids) for (const d of snapshotDescendants(id, startScene, restsOn)) carried.add(d.id);
  const turning = ids.filter((id) => !carried.has(id));

  for (const id of turning) {
    const scene = currentRoomScene();
    const part = scene.find((p) => p.id === id);
    if (!part) continue;
    const convoy = planConvoy({
      draggedId: id,
      parts: scene,
      // `[id]`, not the live selection: every selected piece turns on its own axis,
      // so none of the others is company — they stay in the world as obstacles,
      // which is exactly what they are.
      selection: [id],
      restsOn,
      footprint: room.footprint,
      roomHeight: room.height,
    });
    // From where the piece effectively faces — off the AUTHORED `rot` alone, a
    // second quarter turn would start over from the authored heading and undo the
    // first. Named because the REPORT needs it too: what was asked for and what came
    // back are different numbers for every wall rider, and only one of them is in
    // `turned`.
    const wanted = part.rot + (quarterTurns * Math.PI) / 2;
    const ask = {
      part,
      at: part.pos,
      rot: wanted,
      dim: part.dimMM,
      // Delta zero — a turn moves nobody sideways — so this is the world with the
      // piece's own rigid children taken out, which is what the pipeline asks for:
      // a lamp riding a nightstand must not be able to obstruct the nightstand.
      parts: convoy.travelling.size > 1 ? travellingWorld(convoy, scene, 0, 0, convoy.own) : scene,
      footprint: room.footprint,
      roomHeight: room.height,
    };
    const turned = turnInPlace(ask);
    // Clear where it stands and not at the new angle: held, written nowhere, and
    // named as refused — a chair turned under its desk would otherwise put its back
    // through the top (`turnSwingsInto`).
    if (turnSwingsInto(ask, turned, part.rot)) {
      stayed.push({ id, name: part.name, deg: Math.round((part.rot * 180) / Math.PI), why: refusalCause(turned) });
      continue;
    }

    const pos = turned.pos;
    if (pos[0] !== part.pos[0] || pos[1] !== part.pos[1] || pos[2] !== part.pos[2]) setPosition(id, pos);
    setRotation(id, turned.rot);
    // …and everything standing on it turns with it, about the pivot it ACTUALLY
    // ended on: cascading from `part.pos` while the clamp had moved the piece
    // elsewhere would leave the lamp orbiting where the nightstand used to be.
    if (convoy.own.length > 0) setTransformsFor(cascadeTransform(id, pos, turned.rot, convoy.own));

    // Four outcomes, and a piece can be more than one of them. They are collected
    // separately rather than as one "it went wrong" flag because they have different
    // causes and the user can only act on the one that happened.
    if (turnAngleHeld(wanted, turned.rot)) held.push(part.name);
    else took++;
    if (!turned.valid) refused.push({ id, name: part.name, why: refusalCause(turned) });
    else {
      // Only when it FITS. A refused piece already has a sentence about the angle, and
      // two sentences about one piece is worse than one.
      const by = turnNudge(part.pos, pos);
      if (by > 0) nudged.push({ name: part.name, by });
    }
    // The height is reported whether or not the frame was legal, and that is the one
    // place this deliberately differs from the nudge above. A refused turn that also
    // dropped the piece 750 mm onto the floor was announced as "does not fit at that
    // angle" — a sentence about the angle, while the piece had been written to the
    // floor and persisted. The refusal does not cover it, so it needs its own words.
    const fell = turnDrop(part.pos, pos);
    if (fell !== 0) dropped.push({ name: part.name, by: fell });
  }

  // Derived from the argument rather than typed beside it: `spinSelection(2)` used to
  // announce "a quarter turn" for a half one.
  const q = (((quarterTurns % 4) + 4) % 4);
  const turnLabel = q === 0 ? 'a full turn' : q === 2 ? 'a half turn' : q === 3 ? 'three quarters of a turn' : 'a quarter turn';
  // `took`, not `ids.length`. Every wall rider in the catalogue comes back at the angle
  // it started at — `turnInPlace` passes `wallEdge: null`, so the wall re-aims it — and
  // saying "Turned a quarter turn." over a piece that did not move sends the user
  // looking for what they broke. Measured: 11 of 11 `ridesWall` items.
  const said =
    took === 0 ? 'Nothing turned.'
    : took === 1 ? `Turned ${turnLabel}.`
    : `${took} pieces turned ${turnLabel}.`;
  // Named rather than counted: "one of them does not fit" sends the user hunting.
  // The wording matches `PlanView`'s `turnByKey`, which is the same sentence about
  // the same outcome on the other surface.
  const parts: string[] = [said];
  if (held.length > 0) {
    parts.push(
      held.length === 1
        ? `${held[0]} is held square to its wall.`
        : `${held.length} pieces are held square to their walls.`,
    );
  }
  if (stayed.length > 0) {
    // The same sentence as `PlanView`'s `turnByKey` for the same outcome.
    const st = stayed[0];
    parts.push(`${st.name} stays at ${st.deg} degrees. It does not fit at that angle: ${st.why}`);
    const rest = stayed.length - 1;
    if (rest > 0) parts.push(`${rest} more ${rest === 1 ? 'stays' : 'stay'} as ${rest === 1 ? 'it was' : 'they were'}.`);
  }
  if (refused.length > 0) {
    parts.push(`${refused[0].name} does not fit at that angle: ${refused[0].why}`);
    // "1 more do not fit" is what an unconditional plural verb reads like for a set
    // of exactly two, which is the commonest multi-select there is.
    const rest = refused.length - 1;
    if (rest > 0) parts.push(`${rest} more ${rest === 1 ? 'does' : 'do'} not fit either.`);
  }
  if (nudged.length > 0) {
    parts.push(`${nudged[0].name} moved ${formatLength(nudged[0].by * 1000, dimUnit)} to stay in the room.`);
    if (nudged.length > 1) parts.push(`${nudged.length - 1} more moved too.`);
  }
  // …and DRAWN, not only spoken. `refusalAfterGesture` decides what counts as one so
  // this cannot drift from the two drag paths that already paint; the ids ride the one
  // channel both tabs read. Cleared on a timer rather than on the next gesture, because
  // "the next gesture" may never come and a permanently red piece stops meaning refused.
  paintRefusal([...stayed, ...refused].map((r) => r.id));
  if (dropped.length > 0) {
    const d = dropped[0];
    parts.push(
      d.by > 0
        ? `${d.name} dropped ${formatLength(d.by * 1000, dimUnit)}. It is no longer standing on anything.`
        : `${d.name} rose ${formatLength(-d.by * 1000, dimUnit)} onto what is under it.`,
    );
    if (dropped.length > 1) parts.push(`${dropped.length - 1} more changed height.`);
  }
  announce(parts.join(' '));
}

export function selectAllParts() {
  const { parts } = useScene.getState();
  const { hidden } = useStudio.getState();
  const ids = parts.filter((p) => !hidden[p.id]).map((p) => p.id);
  if (ids.length === 0) return;
  useStudio.getState().setSelection(ids, ids[ids.length - 1]);
  announce(`${ids.length} pieces selected.`);
}

// ─── The key bindings ───────────────────────────────────────────────────────

export function KeyboardShortcuts() {
  const router = useRouter();
  const routerRef = useRef(router);
  routerRef.current = router;
  // Which tab is on screen. Read through a ref for the same reason the router is:
  // the key handler is installed once and must not be re-bound per navigation.
  const pathname = usePathname();
  const onPlanTab = useRef(false);
  onPlanTab.current = !!pathname?.endsWith('/plan');
  const pathRef = useRef(pathname);
  pathRef.current = pathname;

  useEffect(() => {
    const unsubHistory = startHistoryRecording();

    function onKey(e: KeyboardEvent) {
      // Hide / show the interface. Ahead of the text-field guard: Ctrl+\ types
      // nothing into a field, so there is nothing to protect, and it is exactly when
      // focus is in a rail's field that the rail is what the user wants gone. Focus
      // goes to the room either way — the field it was in has just left the page,
      // and the room is where the single-key shortcuts are armed.
      if (isHideInterfaceKey(e)) {
        e.preventDefault();
        toggleInterface();
        focusStudioSurface();
        return;
      }
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      const meta = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();

      // Modifier combos — allowed wherever focus is in the studio.
      if (meta) {
        if (key === 'z') {
          e.preventDefault();
          // Not while a gesture is in flight. `lib/history.ts` makes the drag the
          // unit of an undo step by refusing to SNAPSHOT during one, but nothing
          // refused the undo itself: taken mid-drag, `applySnapshot` replaces the
          // whole `positions` map, and the drop then writes the dragged piece from
          // its live object3D and the convoy from the pre-undo `startPos` — putting
          // both back where the drag had them. The gesture-end push that follows
          // clears `future`, so the undo is undone AND its redo is gone. Swallowed
          // rather than queued: the gesture is what the user is doing, and it ends
          // on release a moment later.
          if (useStudio.getState().draggingId) return;
          const snap = e.shiftKey ? useHistory.getState().redo() : useHistory.getState().undo();
          if (snap) {
            applySnapshot(snap);
            // Its own sound, because what an undo restores is silent on purpose —
            // see `lib/sound-cues.ts`.
            playSound(e.shiftKey ? 'redo' : 'undo');
          }
          return;
        }
        if (e.key === ',') {
          e.preventDefault();
          routerRef.current.push(settingsHref(pathRef.current));
          return;
        }
        if (key === 'd') {
          e.preventDefault();
          duplicateSelection();
          return;
        }
        if (key === 'a') {
          e.preventDefault();
          selectAllParts();
          return;
        }
        return; // leave every other browser shortcut alone
      }

      // Esc is the one bare key that stays live everywhere: it is the universal
      // way out, and there is nothing it can silently change.
      if (e.key === 'Escape') {
        // Picking first: Esc puts the eyedropper down and leaves the selection it
        // was going to paint exactly as it was.
        if (isPickingColor()) {
          setPickingColor(false);
          return;
        }
        useStudio.getState().setSelected(null);
        return;
      }

      // Everything below is a single character, so it only fires while the room
      // itself has focus (WCAG 2.1.4).
      if (!studioSurfaceFocused()) return;

      // On the 3D tab the number pad is the camera's (`CameraRig`). Its dot arrives as
      // Delete with Num Lock off, and "fly to the selection" must not remove it.
      if (!onPlanTab.current && isNumpadCameraKey(e)) return;

      const s = useStudio.getState();
      switch (e.key) {
        case 'Delete':
        case 'Backspace':
          e.preventDefault();
          deleteSelection();
          return;
      }
      // The gizmo's three modes only exist on the 3D tab. Armed on the plan they
      // silently changed a setting on the other screen — press R over a floor plan
      // and nothing happens here, while the 3D gizmo quietly becomes Rotate.
      if (!onPlanTab.current) {
        switch (key) {
          case 'w':
            s.setTransformMode('translate');
            return;
          case 's':
            s.setTransformMode('scale');
            return;
          case 'r':
            s.setTransformMode('rotate');
            return;
        }
      }
      switch (key) {
        // Shift+A for Add: opens the Library, and closes it again — also while the
        // interface is hidden. Shift, so a bare A typed at the room by accident does
        // nothing; Ctrl/Cmd+A is handled above and stays select-all; Alt is not ours.
        // Both tabs and the phone sheet: the catalog state is the store's, not a tab's.
        case 'a':
          if (e.altKey || !e.shiftKey) break;
          e.preventDefault();
          s.setCatalogOpen(!s.catalogOpen);
          break;
        case 'f':
          if (s.selectedPartId) s.frameSelected();
          break;
        // I for the eyedropper, as in Figma: the next click on a piece, a wall or the
        // floor picks up its own colour — never its lit one — for the selection. Both
        // tabs; pressing it again puts it down. See lib/eyedropper.ts.
        case 'i':
          if (e.altKey || e.shiftKey) break;
          e.preventDefault();
          setPickingColor(!s.pickingColor);
          break;
        // H, not V. V was the modelling-tool convention (Blender, Maya) and it is
        // the one binding here nobody could guess from the app itself — the word
        // on the menu item, in the layer tree's tooltip and in the help card is
        // "Hide". A mnemonic that matches the label is worth more than a
        // convention borrowed from software this app is not.
        case 'h':
          if (s.selectedPartId) s.toggleHidden(s.selectedPartId);
          break;
      }
    }

    // ── Space: the camera's pan modifier ────────────────────────────────────
    // Held rather than pressed. While it is down, CameraRig swaps the left mouse
    // button from orbit to pan and Draggable/Pickable refuse to grab or select,
    // so the gesture works over furniture as well as over bare floor. Tracked
    // here, not in CameraRig, because the 2D plan pans on the same key and this
    // component is the one thing mounted on both tabs.
    //
    // Armed only while the room itself has focus, or while nothing is focused at
    // all. Space is how a keyboard user activates the button they have tabbed to;
    // swallowing it across the whole studio would cost more than the gesture is
    // worth.
    function onSpaceDown(e: KeyboardEvent) {
      if (e.code !== 'Space') return;
      if (!roomKeysArmed(e.target)) return;
      // Every repeat too, not just the first: Space scrolls the page otherwise.
      e.preventDefault();
      useStudio.getState().setPanKeyHeld(true);
    }
    function onSpaceUp(e: KeyboardEvent) {
      if (e.code === 'Space') useStudio.getState().setPanKeyHeld(false);
    }
    // Alt-tabbing away mid-pan never delivers the keyup, and a modifier stuck on
    // means the left button quietly stops selecting furniture.
    function releasePanKey() {
      useStudio.getState().setPanKeyHeld(false);
    }

    window.addEventListener('keydown', onKey);
    window.addEventListener('keydown', onSpaceDown);
    window.addEventListener('keyup', onSpaceUp);
    window.addEventListener('blur', releasePanKey);
    document.addEventListener('visibilitychange', releasePanKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keydown', onSpaceDown);
      window.removeEventListener('keyup', onSpaceUp);
      window.removeEventListener('blur', releasePanKey);
      document.removeEventListener('visibilitychange', releasePanKey);
      releasePanKey();
      unsubHistory();
    };
  }, []);
  return null;
}
