# Danmu — Design & Architecture

> Last updated: 2026-10-03 · reflects the codebase on `main`.
> Canonical design doc. Point-in-time studies that fed it — the platform audit,
> the engine research, the remediation plan — are kept under `docs/history/`.

### If you are picking this codebase up cold, read two files

**[`CLAUDE.md`](CLAUDE.md) first, then this one.** They do different jobs and
neither substitutes for the other: CLAUDE.md holds the **non-negotiable rules and
the trust boundaries** — no AI image generation, dimensions owned by code and not
by a model, one source of truth per concern, tokens over literals, local-first —
plus the environment hazards that have each cost someone a debugging session
(PowerShell's UTF-8 round-trip, the `[roomId]` brackets, the runtime-loaded ONNX
runtime, the node/jsdom test split). This document explains **what the system is
and why each part is shaped the way it is**. Breaking a CLAUDE.md rule is a defect
even when the code compiles and the tests pass.

The rest are supporting, and two of them are **point-in-time snapshots, not
current state** — do not read them as a description of `main` today:

| File | What it is | Current? |
|---|---|---|
| [`CLAUDE.md`](CLAUDE.md) | Rules, non-negotiables, commands, env gotchas | **Yes — read first** |
| **Design.md** (this file) | Product + architecture, feature by feature | **Yes — canonical** |
| [`README.md`](README.md) | Quickstart, stack, route table | Yes |
| [`PRODUCT.md`](PRODUCT.md) | Who it is for, what counts as success | Yes |
| [`docs/history/Research.md`](docs/history/Research.md) | How the geometry maths works, where it is weakest, what the literature offers | Snapshot, 2026-07-30 |
| [`docs/history/Plan.md`](docs/history/Plan.md) | Remediation plan for Research.md's findings, with per-phase status | Snapshot, 2026-07-30 |
| [`docs/history/AUDIT.md`](docs/history/AUDIT.md) | A closed audit — 49 code findings, all fixed | Historical, 2026-07-29 |

The four live docs are at the root; everything under **`docs/history/`** is a
point-in-time study that fed them and **loses to this file on any disagreement**.
They were moved there because they had started competing: 2,100 lines describing a
past state, sitting alongside the four that describe the present. `DOCUMENTATION.md`
was a twelve-line tombstone pointing here, and is gone.

For *why the maths is the way it is* rather than *what it does*,
`docs/history/Research.md` is the companion to §4 — every proposal in it was already
filtered against CLAUDE.md's non-negotiables, so it is the right place to look before
redesigning part of the engine.

`AUDIT.md` is a summary; its five detail files live beside it in
**[`docs/history/audit/`](docs/history/audit/)**
(`findings-{security,data,performance,ui-code,visual}.md`).

### Directories that are not source, and are not in git

A fresh clone has none of these; they appear as you run things. Do not read a
missing one as breakage, and do not commit one.

| Path | What it is | Ignored by |
|---|---|---|
| `public/ort/` | ONNX Runtime copied out of `node_modules` by `pnpm vendor:ort`, so the browser loads it same-origin. Build artifact of a pinned dependency | `public/ort` |
| `public/models/` | The three detector files — two `.onnx` graphs plus the class-name JSON. Exported by `scripts/export-detector.py` or fetched from the HF mirror | `public/models/*.onnx`, `*.names.json` |
| `weights/` | Fallout from that export, **not an input to the app**: `ultralytics` downloads the CLIP `ViT-B-32.pt` text encoder that YOLO-World needs, and it lands here. ~354 MB, safe to delete once the `.onnx` files exist | `*.pt` |
| `.venv-export` | Throwaway Python env for the same export (torch + ultralytics) | `.venv-export` |
| `.impeccable/` | Machine-local cache for the design-review hook — config, critique transcripts, live-annotation sessions. Tooling, unrelated to the app | `.impeccable` |

Danmu is a **local-first interior decoration simulation**. You pick a footprint
(or capture a real room with photos), Danmu rebuilds it as a scaled 1:1 3D space,
and you redecorate freely — place, move, recolour, restyle, relight, and arrange
furniture. Everything runs in the browser. There is **no backend and no account**.

The 3D studio *is* the product. AI is optional and used **only to detect
furniture from photos** — never to generate images. Dimensions and placement are
owned by a deterministic geometry engine, not by a model.

---

## 1. Product principles

1. **Local-first, no backend.** Room data lives in IndexedDB; settings + the
   optional API key live in localStorage. Nothing leaves the browser except one
   optional, direct call to the Gemini API (BYO key) during photo detection.
2. **AI is optional and detection-only.** There is **no image generation** in the
   product — the old "realize / render / compose / compare / share" photoreal
   pipeline was deleted permanently. Do **not** reintroduce AI rendering, model
   names, costs, or quota language into the user-facing UI. If detection is
   unavailable, the studio still works — pick a footprint and decorate.
3. **Dimensions are trustworthy because they are code, not AI.** Sizes are always
   clamped by `lib/dimension-ranges.ts` (`clampDims`); the AI's size guess is a
   *hint* only. A deterministic geometry engine owns placement, real-world sizing,
   overlap, and clearance. This is the core value: you can plan a real room around
   the result.
4. **Single source of truth for furniture.** Shapes, catalog, geometry params and
   behaviour flags come from `lib/scene-spec.ts` (+ `lib/parts-catalog.ts`). The
   3D scene, 2D plan, inspector tree, catalog and decor all read from it.
5. **No hard-coded design values.** Colours / spacing / type flow through tokens
   in `app/globals.css`, which is their sole source. Tailwind is present for
   Preflight only — `globals.css` imports `tailwindcss/preflight.css` alone, so it
   has no theme and generates no utility class, and
   every `className` resolves to a hand-written class in `globals.css`.
   **Three families were added late, because they had been escaping the rule.**
   *Content measure* (`--measure-page`, `--measure-page-prose`, `--measure-text`,
   `--measure-text-sm`, `--measure-card`) replaced ten distinct
   literals retyped across seventeen sites — no two pages agreed on how wide
   content should get, and nothing said what a number was *for*. *Rail width*
   (`--rail-left`, `--rail-right`) replaced the same two numbers inline in both
   studio tabs, and both are now `clamp(floor, vw, ceiling)` rather than fixed:
   at 260 + 320 flat the two rails cost 580px of chrome on every screen, so a
   1024px viewport — the widest that still gets three columns — left the 3D room
   444px, less than either rail. The vw term hands the squeeze to the panels,
   which are lists and labelled rows and can take it; the floors are where the
   widest control inside each rail stops fitting (the inspector holds a 220px
   colour picker plus its padding), and below a floor it is the stacked layout's
   job, not a thinner rail's. Reach for the token that describes the **content**,
   not the one whose pixel count matches what was there. Two things are
   deliberately not measures and keep their own numbers: `PlanView`'s `<svg>` cap
   (a drawing viewport) and the room-name input (a control).
   The third family is a *rule* rather than a value: `.ds-btn--primary` is the one
   committing action on a page and `.ds-btn--accent` the one that advances an
   onboarding flow — **one of each per screen state**, everything else plain. The
   variants existed with no rule about when, so five files used one, five the
   other, and two pages used both at once. `globals.css` states it where they are
   defined.
   **Then type and motion, the last two families still typed as numbers.** There
   were twenty-two font sizes half a pixel apart and five transition speeds with
   no rule about which. The *type scale* is six interface steps — `--fs-micro`
   10.5 · `--fs-caption` 11.5 · `--fs-small` 12.5 · `--fs-body` 13.5 · `--fs-lead`
   16 · `--fs-title` 22 — and two headline steps, `--fs-display` 30 and the fluid
   `--fs-hero`. *Motion* is three speeds (`--dur-quick` feedback under the pointer,
   `--dur-base` a control changing state, `--dur-slow` something travelling) and
   two curves (`--ease-out`, `--ease-in-out`). `tests/type-scale.test.ts` pins the
   steps and fails on a literal size or duration anywhere in `app/` or
   `components/`; the exemptions are named there (satori's OG image, SVG text in a
   drawing's own units, the brand mark's proportional wordmark). Every size moved
   by at most half a pixel except the old one-offs, which moved to the step they
   were doing the job of.
   On top of the scale sit **named text styles** — a size and an ink that belong
   together, so a hint is always a hint: `.t-title`, `.t-body`, `.t-small`,
   `.t-note` (caption, ink-2), `.t-hint` (caption, ink-3), `.t-meta` (small,
   ink-3), `.t-micro`, and `.truncate` for the one flex child that should
   ellipsise. And **four button sizes** on `.ds-btn` — `--xs` 26 · `--sm` 32 ·
   default 38 · `--lg` 44 — each carrying its own padding, gap and
   type step, so a button's height is never typed beside its label again. The same
   test fails on a classless element spelling out a named pairing inline, and holds
   a ceiling on inline styles that only goes down.
   **Nothing spreads wide because the window did.** A button is as wide as its
   label (Material's buttons hug their content; Apple's "span the screen" advice is
   watchOS'), so full width is reserved for a screen's one primary action on a
   phone — `.ds-btn--block-compact`, below 600px, Material's compact class — and an
   action with its alternative sits beside it, wrapping when the column is narrow
   and stacking on a phone (`.action-row`). A
   line of running text stops at `70ch` (`p, li { max-inline-size }`; Baymard
   measures 50–75 characters as the readable band, WCAG 1.4.8 caps it at 80). Rows
   that are not buttons — a disclosure header, a rename field — span their panel on
   purpose. A tile (a card you press) may too, up to `--measure-page` and no further,
   and a screen's column stops there with it: the capture screen's drop zone was
   1,886px wide at 1920. A photo is drawn no taller than the window. The sweep's
   `stretched` rule measures all of it in the browser at 768px and up.
   **Nothing UI-facing is done until `scripts/fidelity-sweep.mjs` is clean.** It
   walks every screen at seven widths (360 → 1920) against a production build and
   counts the silent failures rule 4 names — text spilling its box, text clipped by
   an `overflow: hidden` ancestor, a label ellipsised to nothing ("D…"), controls
   off-screen or overlapping, the page scrolling sideways — and writes screenshots
   to look at, because the counts do not see an awkward wrap. Its first run found
   the piece catalog cutting names to one letter across the whole 1024–1279px step,
   because three invisible row actions held 96px of a ~160px row; they float over
   the row now (`.row-actions`). Floating over a 206px list they covered all but the
   first ~45px of the name under the pointer, so at the list's narrow step
   (`@container rail (max-width: 240px)`) a pointed-at row shows lock and hide and
   folds Remove (`.row-remove`) to no width. Folded, not `display: none`, so it stays
   a tab stop and Shift+Tab still reaches it; opened by the selection or a KEYBOARD
   focus in the row (`:focus-visible`), never by a mouse press, because a press
   focuses the button it lands on and the Remove it unfolded shoved Hide aside
   before the release, so the click missed both. `scripts/row-hover-probe.mjs`
   hovers every row, clicks Hide, walks Tab both ways, and measures what of each
   name still reads.
6. **Warm & playful visual direction.** "Moss Ink": linen paper, an olive near-black for type, moss (`--accent`) +
   amber (`--accent-2`) accents, Figtree (sans) / Fraunces (display) type, generous
   rounding. Matches the soft procedural 3D models.

---

## 2. User journey

```
/                         rooms list — the first screen; create / open / select & delete / open a file
└─ /onboarding
   ├─ /layout-pick        pick footprint preset + (optionally) its size → starter scene
   ├─ /capture            add up to 4 wall photos (upload or getUserMedia)
   └─ /detect             check furniture on the photos, then the Building screen → studio
/room/[roomId]
   ├─ /model              ★ 3D decoration studio (default landing)
   └─ /plan               2D top-down floor plan
/settings                 detection key, display unit, Downloads (the detector), your rooms, feedback
```

**The rooms page is the first screen.** There used to be a welcome page at `/` in
front of it; its one job was a "Start decorating" button, and the rooms page's
empty state already says that. An old `/workspace` or `/onboarding/welcome` address
forwards to `/` (`next.config.mjs` `redirects()`), the offline worker's cache
version moved so a v1 shell holding both old pages is dropped, and `/` is a real page rather than a redirect
because the offline worker serves it as the fallback for every navigation, and a
cached redirect cannot answer one.

**Settings goes back where it came from.** It is opened from the rooms page, the
studio's View menu, the studio's Cmd/Ctrl+, and the scan screen's *Set up a key*.
The last three pass `?from=` (`lib/settings-return.ts`), and Settings names that
place on its Back control — *Back to "Front room"*, *Back to the scan*. Back sits at
the right end of the heading row, beside the content rather than across the screen
in the bar, and is always there: without a `from` it reads *Back to your rooms*. It goes
back through history when the app routed there, so the room or the scan comes back
as it was left, and by address when the tab was opened ON Settings (a fresh tab, a
bookmark, a link from elsewhere), because `history.length` counts the whole tab and
cannot tell the two apart (`wayBack`, read off the navigation timing entry). The
breadcrumb's *Rooms* stays, because it is a fixed destination and Back is history.
`from` is typed into the address bar as easily as clicked, so only a same-app path
is honoured, and "same-app" is decided the way the router will decide it: resolved
as a URL and compared by origin, since `/<tab>/host` passes any character test and
arrives as `//host`. Settings' key row carries the "Get a key" link and the
"AIza" hint the welcome page used to.

**The rooms page** is a grid of room cards grouped by recency (*Today*, *Earlier this week*, *Earlier this month*, *Older*)
with a name filter (`/` focuses it) and a **Select** mode: it opens a pinned bar with
select-all, a count, *Done* and *Delete*, and a delete is soft (recoverable for 30
days, with an Undo toast). The first tile of the grid is *New room*; **Open a file**
(`ImportSceneButton`) lands a saved room file as a new room, and each card says how
many pieces are in it. A card for a room whose photos were never finished offers to add
the remaining walls or to find the furniture. With no rooms at all the page is a drawing sheet instead
(`.landing`): a numbered list of three ways in — **01 Photograph your room**
(`/onboarding/layout-pick?then=photos`), **02 Pick a footprint**, and **03 Try the starter
room** — beside a plan of that starter room (`components/ui/SheetPlan.tsx`), with a title
block and the local-only line under it. The plan is built from the same preset and
`buildSceneFromRoom` that 03 opens, and its dimensions and one-metre scale bar are derived and
set in the user's unit, so the drawing cannot describe a different room. The bar carries
navigation only.

Two ways in:

1. **Quick start** — pick a footprint, skip capture, land straight in the studio
   with a contextual starter scene (*Start decorating*). Zero credentials. A
   double-click on a shape starts that shape; a single click picks it and shows it
   beside the size fields.
2. **Capture flow** — footprint → photograph room → check furniture → studio. Arriving
   with `?then=photos` the same footprint page leads with *Continue* (the
   other way on becomes *Skip photos*) and every screen on the route
   carries a four-step tracker (`FlowStepper`: Shape · Photos · Furniture · Room). It is
   shown only on this route and its steps are marked done, never linked: the shape page
   MAKES a room, so a link back to it would start a second one.

**On the photo route the shape is asked, never defaulted, and checked before the scan**
(`lib/room-reshape.ts`, `components/studio/ShapeCheck.tsx`). Nothing reads a room's outline
off its photos (rule 2; a square-on wall shot is the degenerate case), so the outline is the
person's answer, and it is the most expensive one they give: every size taken off a photo is
measured from the wall `wallFrame` finds in it. So the picker arrives with nothing chosen and
asks *What shape is your room's floor?*, saying that most bedrooms are plain rectangles; the
photos screen keeps *Your room: L-Shape · Change* under its title; and Continue opens *Does
this look like your room?* — the outline with each photo pinned to the wall it will be
measured as, and the shapes to swap to without leaving. A photo whose view has no wall
straight ahead in the drawn outline (a U's Wall 1) is named there as the likely sign of a
wrong shape. The decorating route still starts on Rectangle, because a wrong outline there
costs a wall drag. The shape changes here only while it is still the picker's answer
(`canReshape`): a room with a dragged wall or a saved arrangement shows its shape and says
why it is not offered, rather than redrawing someone's work under it. A dragged wall is a
stored `footprint` that differs from the preset's own (`isPresetOutline`), not merely a stored
one — the studio writes the outline back on every shell save, so painting a wall stores the
preset's polygon verbatim. A change keeps the photos on their walls, takes the new shape's
typical size only while the size is still a guess (`roughSize`), and renames only a room
still called after its old shape's starter. It **clears** two things keyed on the old
outline: a scan (`detectedObjects`, measured from the old walls — the dialog says it will be
looked for again, and the scan screen does), and wall paint (`wallColors`, keyed by edge
index, which is a different wall in a different outline). While a shape is being written,
Escape waits for it, so a failed write is said where the person is looking.

**Still four photos, whatever the outline.** An L has six walls, and asking for one photo per
wall would make a shortfall visible. It is not done: the four capture slots are the measuring
model (`lib/capture-slots.ts`, `wallFrame`) and a fifth photo has no wall to be measured
against. Recorded in `docs/what-is-still-open.md`.

**The size is asked for on the shape picker, and skipping it is allowed** (D7). Three
boxes under the outlines — width, depth, ceiling, in the user's unit — start at the
selected shape's typical size and follow the shape until someone types, after which
the numbers are theirs and a shape change no longer moves them (`lib/size-entry.ts`).
Each axis is judged against its own range from `roomAxisRange`, the sentence naming a
range reads the same `boundsToUnit` pair the arrows obey, and nothing clamps: 80 m is
refused and said, not saved as 50. What is saved is the size TYPED, never the text a
unit change shows: `4237` mm reads `4.24` once the unit is metres and still saves as
4.237 m (`enteredDims` reads `good`, the last in-range value per axis). A box that is
not a size yet is called out only once focus has left the whole field — its chevrons
are part of it, so pressing one is not leaving. The preview draws the typed room, with its
dimension labels sized in screen pixels so they read the same on a phone as on a desk.

A room built at the typical size, because nothing was typed, is **marked rough**
(`RoomData.roughSize: true`; absent otherwise, so every older room reads as measured).
The mark is a claim about every number beside it, so it is said wherever a size is: a
floating callout beside the studio's size boxes (`RoughSizeCallout`: portalled, measured and `position: fixed`, since a note in the rail would be clipped by it; its ✕ hides it for that room for the session, and on a phone it is a card at the top of the screen), a `≈` on the Room section's collapsed size
and on each capture card's wall length, and the scan screen's subtitle, which says sizes
are rough until the room's size is set — true, since every size read off a wall or the
floor line scales with the assumed wall distance. It clears on exactly the two
answers that mean *this is my room's size*: a size committed in the studio's Room
section (`setRoom`, even one equal to the typical size) and the callout's **These are
right** (`confirmSize`). A wall drag keeps it — shaping by eye is not measuring. Both
studio savers write it from the live room through `markRoughSize`, because each reads
the stored record and spreads it, and would otherwise put back a mark the other had
just cleared.

There are **only two studio tabs**: `3D Model` and `2D Plan` (`StudioTabs.tsx`).

**The 3D canvas is not owned by the 3D tab.** `/model` used to mount `Room` and
leaving destroyed it, so every 2D to 3D switch rebuilt the WebGL context, geometry,
materials, shaders and shadow maps (measured on a production build under software GL:
14-17 s per switch, against 0.03-0.13 s to a visible room now). `RoomHostProvider`
(`components/three/RoomHost.tsx`, mounted by `app/room/[roomId]/layout.tsx`) mounts
`Room` once, after the 3D tab is first opened, into a DOM node owned by
`lib/room-host.ts`. `/model` renders a `RoomSlot` that attaches that node into its
canvas area; leaving parks it off-screen at its last size (`visibility: hidden`,
`inert`, `aria-hidden`) and `Room` gets `paused`, i.e. `frameloop="never"`. Coming
back is a re-attach plus one `invalidate()`. Anything on the canvas that listens on
`window` must check `roomHost.get().attached` (`CameraRig`'s arrow/Q/E/number-pad handler does),
or it answers keys meant for the plan. Landing on the plan first still builds the 3D
view on the first switch (only its chunk is warmed). `tests/room-host.test.ts`.

Capture is **four wall photos**, not six — `CAPTURE_SLOTS` in `lib/capture.ts` is
the four walls in clockwise order; floor and ceiling were dropped. The slots are
labelled relationally ("Wall 1", "Wall 2") while keeping `n`/`e`/`s`/`w` as the
internal ids the geometry and storage depend on — compass bearings asked the user
a question they cannot answer in their own living room, and the engine only needs
four *consecutive* walls.

**Which of the four a photo is, the app works out** (`lib/capture-slots.ts`).
The screen is "add photos", not four labelled bays: drop or pick any number in
any order, and each one is filed by the strongest signal available — its own EXIF
compass bearing measured against an anchor derived from the photos already
placed, its EXIF shutter time, or the order it arrived in, which is still the
right answer for the live camera because the person is standing in the room
turning right as instructed. Every card says which rung answered, because a wrong
wall is a wrong room: the framed wall's distance runs n/s across the depth and e/w
across the width,
so a photo of the long wall filed under a short one is measured from the wrong
distance. A set can only ever be wrong by a whole number of quarter-turns (the cyclic
order is what makes that so), and each card's **Wall** dropdown, which swaps with a
wall already holding a photo, is how the person corrects it. Each card carries the
length its wall ought to be (`wallFrame`'s own two ends — the wall's real length, not a
bounding-box side; `wallSpan` was that side and is deleted, because a span is the one
quantity the two conventions agree on for a RECTANGLE and for nothing else) as the
one check a person can make against their own picture. This is what makes an
arbitrary upload first-class instead of force-fitting it to a ritual — a single
photo is a supported way to use the screen, not a degraded one.

**The photo card** is two halves. The photo carries a dark badge (`Wall 1 · 6.0 m` — the
label and the derived span) and two round buttons on paper, Replace and Remove, named by
wall in their `aria-label`s. Under it, a paper footer holds a status pill (sage "Looks
good", warn for a flag or a clash, "Checking this photo…" while unscored, all from
`flagTone` / `flagLabel` / `flagHelp`), then the **Wall** dropdown (`Select`; a wall that
already holds a photo reads "Wall 3 (swap)" because `movePhoto` swaps). The footer says
nothing about *how* a wall was chosen: the ladder in `lib/capture-slots.ts` still reports its rung
(`PlacedPhoto.by`) to `describePlacement`'s announcement, but no chip shows it. Pointing at or focusing anywhere on a card sets `data-wall-state="hover"` on its wall's `<g>` in
the plan beside the how-to: a moss CSS pulse and marching highlight, `calc(var(--dur-slow) * 4)` a loop
(still and lit under reduced motion). With the card's Wall list open (`Select`'s optional
`onActiveChange`) the picture is two states, not one: the card's own wall is `current` (steady, thick moss) and
the option highlighted is `preview` (the same shimmer in amber, a dashed arrow between the two numbers,
and "Current" beside the card's own option in the list); highlighting the card's own wall previews
nothing. The reverse link: a wall's edge on the plan (given an invisible `.capture-plan__hit` stroke to
hover) sets `data-plan-hover` on that wall's card, which lifts and takes an accent ring; a wall with no
photo does nothing. With no photos the Add tile centres in the space beside the guide
(`.capture-photos--empty`). The filmstrip under the live camera is photo + Remove only.
`tests/capture-card.test.tsx` mounts the page to hold it. The tile that adds more is
**Add photos** while the gallery is empty and **Add another** after.

**Check furniture** (`/detect`) is a review list, one row per piece, following the
wall tab being looked at. A piece the guess in `lib/repeat-sightings.ts` took for the
same one seen twice is folded, and every row can say it by hand with **Seen this
already?** (`lib/sighting-links.ts`): link it to an earlier row and the later row stops
being built, so one bed seen from three walls is one bed, and unticking a piece hands it to
its next sighting. A scanned piece is built at its model's typical size and default colour (rule 2 in
CLAUDE.md), so the screen says "typical size", never "measured". The local detector is
a one-time download of the full finder (about 65 MB, both models), asked about before it starts
and kept afterwards; Settings' **Downloads** section holds its size and a remove. There is no
smaller pack to choose any more. When the review is confirmed, the **Building
your room** screen (`components/ui/BuildingRoom.tsx`) shows the room's real size, floor
area, the pieces kept and the photos used while the list is written and the studio opens.


That works because the slot ids are a **cyclic order, not compass directions**.
Nothing outside `capture-slots`' own arithmetic cares where north is — the room's
own relationship to true north lives separately in `Site.bearingDeg`, which only
turns the sun and which nothing in the studio sets any more — so any error common to every bearing, magnetic
declination included, cancels out of the differences. `bearingRef` is read by the
EXIF parser and deliberately **not** carried into the decision for that reason.

---

## 3. Detection (the only AI, optional)

> Detection is the app's **only** egress. The optional Gemini path sends the
> wall photos to Google; the local ONNX path does not. The UI must say which
> one is happening at the moment it happens — a privacy promise displayed
> during an upload is the one bug class this section exists to prevent.
>

> **The scan screen's review is one linked surface.** Each piece has a colour from
> `--piece-1..8` (`lib/piece-colors.ts`, cycling), used on its box, label and row
> swatch; the page holds ONE hovered state `{index, from}` handed to `PhotoEditor`
> and every `DetectionRow` (now `components/studio/DetectionRow.tsx`), so hovering
> either side raises the other. Only a hover that began on the photo scrolls the
> list (`scrollIntoView({block:'nearest'})`, no focus move). Typing a new name in a
> row's name field lists the Library models the word matches (`suggestFromLabel`, the
> matcher the repair chips use, in the search's order, re-measured where the photo
> allows and at the standard size where it does not); picking one changes the model the
> piece is built as (the row's subtitle names it, `sceneShapeFor`) and keeps the piece
> (`keptAfterPick`), and Enter on the typed text alone is a plain rename. Unticking is
> still the person's. A row that starts unticked says why, in a note under it: a
> doubted size reads "Size doesn’t fit a …. Tick to keep." (and no number),
> a probable repeat asks "Same … as on …?" with *Same* / *Different*.
> The photo column is sized by `--scan-photo-w`, published by the page's
> `ResizeObserver` from the pinned photo's height and aspect, so the rail sits beside
> the photo rather than a screen away. While it runs the card shows
> `components/ui/FindingFurniture.tsx`, decoration only: aria-hidden, a photo count and
> steps the code really takes, static under reduced motion.
> What leaves is **pixels only**. `normalizePhoto` strips EXIF / XMP / IPTC
> before a photo is stored or sent (`lib/jpeg-strip.ts`), because a phone writes
> `GPSLatitude` / `GPSLongitude` into a photo taken at home and the promise above
> is about the room, not the address. The re-encode path drops metadata as a side
> effect; the passthrough path — a JPEG already under the size cap, kept
> unchanged so it does not lose quality for nothing — is the one that needed the
> explicit strip, and is where the coordinates used to survive.

Furniture detection runs through a fallback chain, best-effort:

1. **Local detector** — `lib/local-detect.ts`, via `onnxruntime-web`. No key, no
   quota, no network after the first model download. The models (~65 MB total)
   are **not bundled** and are git-ignored; `resolveFile()` HEAD-probes two
   sources in order:
   `public/models/` (produced by `python scripts/export-detector.py`, needs
   `pip install ultralytics`) then the Hugging Face mirror
   [`DearthAI/danmu-detector`](https://huggingface.co/DearthAI/danmu-detector),
   so a fresh clone works without a Python + torch toolchain. Both are static
   GETs of a public file — no user data leaves the device.

   **The download is asked about, and then kept.** The mirror serves both files
   `no-store`, so the browser kept nothing and every scan in a new page fetched ~65 MB
   again. The verified bytes now go into Cache Storage (`lib/model-cache.ts`, cache
   `danmu-detector-v1`), re-verified against `MODEL_DIGESTS` on every read, and
   `public/sw.js` keeps that cache across deployments. A file served from this origin
   (the local export) owes nothing. When a scan would have to download, the scan screen
   asks first (`detectorStatus`): a card with the size **read off the mirror's HEAD
   response**, a mobile-data hint, **Download** (or **Update**) and **Skip for now**.
   Skipping with no key set arms by-hand boxes and says *Look again* brings the scan
   back on Wi-Fi; with a key, the cloud path runs instead. The count while it runs is
   against the whole download from the first byte (`DetectorStatus.owed`, handed to
   `onDetectorDownload`). The pack is always **Full**, the ensemble below (`packFiles('full')`).
   The picker (`DetectorPackPicker`) and `settings.detectorPack` are deleted; an old saved value
   is dropped when settings load. `packFiles('basic')` (the OIV7 model alone) is still in
   `lib/model-verify.ts` and nothing selects it. A kept copy records the
   digest it was verified against, so one an app update no longer pins reads as an
   *update* and is asked about the same way, never downloaded unasked.
   **Settings → Downloads** shows what is kept with *Download now* / *Update* /
   *Remove from this device*; an unreachable mirror says so rather than reading as
   nothing owed.

   Each photo is run **five times** — whole frame plus 2×2 tiles at 15% overlap
   — and merged with a single NMS in normalized whole-image space. Letterboxing
   a 2000px wall photo to 640 shrinks mid-sized objects below what nano
   resolves; tiling recovers them for zero extra download.

   **Two models run as an ensemble** — `yolov8n-oiv7` (14 MB, 601 fixed Open
   Images classes) and `yolov8s-worldv2-danmu` (50 MB, open-vocabulary with
   Danmu's 44 furniture prompts frozen into the graph by `set_classes()` at
   export). They fail on disjoint classes: OIV7 owns monitors and windows, the
   world model owns fridges / ceiling fans / wardrobes / lamps / curtains. Both
   feed one pool of candidates in normalized space, resolved by a single NMS.
   That NMS also drops a **headboard read as a sofa** (`partOfBed`): a "sofa" box
   inside a kept bed’s box that ends in the bed’s upper half. The finder reads a
   padded headboard with pillows as a sofa back — three photos of the field rooms,
   none of which has a sofa — while a real sofa at the bed's foot ends where the
   bed does. The local path only; the cloud path has not shown it.

   `resolveFile()` resolves each file's source **independently** — a clone that
   ran the pre-ensemble export script has only the OIV7 model locally, and picks
   the world model up from the mirror rather than silently losing half its
   recall. Only when neither source has it does detection fall back to the OIV7
   model alone.

   **Measured on a real 4-photo room** (19 catalogued objects), so don't
   re-litigate this without new numbers:

   | config | size | whole frame | 2×2 tiled |
   |---|---|---|---|
   | yolov8n-oiv7 | 14 MB | 4/19 | 7/19 |
   | yolov8s-oiv7 | 46 MB | 4/19 | 7/19 |
   | yolov8m-oiv7 | 105 MB | 6/19 | 7/19 |
   | yolov8x-oiv7 | 275 MB | 7/19 | 7/19 |
   | yolov8s-worldv2 | 50 MB | 7/19 | 10/19 |
   | **oiv7-n + worldv2-s (shipped)** | **64 MB** | — | **13/19** |
   | rfdetr-base (Apache-2.0, COCO-80) | 108 MB | — | 6/19 |

   Two findings worth keeping:

   - **Scaling OIV7 does nothing.** Every variant converges on 7/19; `x` is 19×
     the bytes of `n` for identical recall. Input resolution binds, not model
     capacity — hence tiling.
   - **The remaining gap was vocabulary, not capacity.** Curtain / ceiling fan /
     fridge / wardrobe class heads peak at 0.002–0.03 on this imagery against
     0.38–0.44 for classes that fire, at *every* OIV7 size. An open-vocabulary
     model prompted with those words in plain language finds them.
   - **RF-DETR is a better detector and a worse fit, and the reason is the same
     one.** Measured 2026-07-30 on the same room and the same 5-crop tiling
     (`onnx-community/rfdetr_base-ONNX`, 560², ImageNet normalisation, sigmoid +
     no NMS). On the classes it *has* it beats the shipped ensemble outright —
     refrigerator 94% against 86%, bed 94%, monitor 92%, laptop 92%, and it is
     the only configuration ever measured here that finds the **keyboard**. But
     COCO-80 has no word for door, window, curtain, wardrobe, ceiling fan, lamp,
     desk, shelf, shoe rack or clothes rail, which is thirteen of this room's
     nineteen objects. It scores **6/19**, and the six are exactly COCO's
     household nouns. Its other detections are real objects Danmu has no use for
     — handbag, backpack, suitcase, book, tie, mouse.

     So **the licence prize is not reachable by substitution.** Apache-2.0 would
     delete the AGPL fence only if RF-DETR replaced *both* current models, and
     the model it cannot replace is `worldv2`, which is where the open-vocabulary
     half of 13/19 comes from. Swapping it for the OIV7 model instead is
     defensible on the merits — better precision, Apache-2.0, and OIV7 already
     earns just one object for double the passes — but the fence stays up as long
     as `worldv2` ships, so that trade buys accuracy, not licence freedom.

   Confidence stays at 0.35: dropping to 0.20 buys one object and adds a
   spurious `sofa(0.29)`. Still missed at 13/19 — doors, wall art, and the
   curtain in one photo. The local pass is a head start, not a replacement for
   Gemini.

   **Verified in a real browser**, not only against a reference implementation:
   Chromium reproduces 13/19 exactly, every box in range. Cost is dominated by
   inference count (5 crops × 2 models = 10 passes/photo):

   **Re-verified 2026-07-30** on the same room, driving the shipped path (capture
   screen → the detect screen's own auto-run) in headless Chromium with no API
   key, so this is the local ensemble alone. 32 raw detections across the four
   walls, and scored two ways:

   - **13/19 correctly categorised** — the table's figure, unchanged.
   - **17/19 localised**: a box lands on the object but carries the wrong label.
     Only the keyboard and the small wall painting get no box at all.

   The gap between those two numbers is the honest description of what this model
   does badly, and it is worth writing down because "missed" and "mislabelled"
   need different fixes. A curtain came back as `Bed (40%)`, the ceiling fan as
   `Lamp (40%)`, the two garment rails as `Wardrobe (72 / 75 / 38%)`, and the
   wooden ledge behind the bed as `Desk (37%)`. Every one of those is a real
   object found in the right place and filed under the wrong word — a vocabulary
   failure, exactly like the recall gap that motivated the open-vocabulary second
   model in the first place. There were also two clean false positives: the
   `Multipurpose Hanger` cardboard box read as a `Picture frame` on both walls it
   appears in, and a bare ceiling hook as a `Ceiling fan (47%)`.

   The benchmark photos are **not in this repo** and should not be added — they
   are photographs of somebody's bedroom, and this repo is public. Point the
   harness at them wherever they live.

   | environment | per photo |
   |---|---|
   | Chrome + WebGPU | ~4.8 s |
   | headless, WASM single-thread | ~12–25 s |

   WASM runs single-threaded because threading needs `SharedArrayBuffer`, which
   needs cross-origin isolation (COOP/COEP) we do not send — and enabling it
   would break the cross-origin ort and model fetches. WebGPU is the fast path;
   WASM is the floor.

   If that cost ever needs cutting, the measured curve is:

   | config | passes | recall |
   |---|---|---|
   | both whole-frame | 2 | 9/19 |
   | world tiled only | 5 | 12/19 |
   | both tiled (current) | 10 | 13/19 |

   The OIV7 model earns exactly one object for double the passes and +14 MB.
   Dropping the OIV7 model is the lever if detection ever feels too slow (note the
   `basic` in `lib/model-verify.ts` is the opposite cut, and is no longer offered).

   **Licence boundary:** the weights are AGPL-3.0 (Ultralytics) and Danmu is
   MIT. AGPL is copyleft, so the two cannot be mixed — the weights therefore
   live in their own AGPL-licensed HF repo and are fetched at runtime, never
   committed or redistributed from here. GitHub Release hosting was tried and
   rejected: release assets redirect to a storage host with no
   `access-control-allow-origin`, so browsers block them (curl does not, which
   makes this easy to mis-verify).
2. **Gemini fallback and second look** — `lib/detection.ts`: one multimodal `@google/genai` call
   over all wall photos at once (so it can reason about object continuity across
   walls). BYO key, and nothing here counts calls against it: Google's own limit
   error is what the user sees (`classifyDetect`). Both this call and the key check
   build their client through `lib/gemini-client.ts`, which pins the API version to
   `v1beta` — SDK 3 moved its default to `v1`, and an SDK bump must not quietly
   change what is sent with the user's key. Key validated by
   `lib/validate-key.ts`. It runs when the on-device pass finds nothing, **and as a
   second look whenever a key is set**: both lists go through `refineDetections`, so
   a piece both passes saw merges to one row (same photo by box overlap; across
   photos by place plus `sameThingKey`, which folds the two local models' words —
   `Couch`/`Sofa`, `Houseplant`/`Potted plant` — onto one). A failed second look
   keeps the on-device list and says so. A dining table stays `desk-standard` in the
   data and is DRAWN as a table: `DynamicPart` asks `roleOf`, which already tells the
   two apart by category and size.

   The prompt itself is `lib/detect-prompt.ts` — extracted so it can be tested
   without the SDK, and **a function of the photos actually attached**. It used to
   open "You will receive 4 photos of a single room, one per wall (NORTH, EAST,
   SOUTH, WEST)" whatever was sent, and then describe all four cameras; since
   continuing with fewer has always been allowed, the ordinary one-wall run
   described three photographs that did not exist and invited the model to furnish
   them. It now counts them, names the walls nobody photographed as missing, lists
   only the cameras it has, and asks for a `slot` among the ones it sent. The
   **coordinate system stays whole** — `position` is reported in room coordinates
   and those are defined by all four wall planes. The reply is read there too
   (`cloudRows`): a row with no box is dropped, and so is one filed under a wall
   that was not photographed — the wall read in the prompt's own words, `n`, `N`,
   `north` or the photo's heading `N WALL` (`slotOf`) — and every box is cut to the
   photo, the same way the on-device boxes are (§4, *A box the edge of the photo
   cut*). With one photo sent there is one wall a row can be on, so its own `slot`
   decides nothing. The prompt and the reader come from one call, `cloudRequest`,
   so the walls the model is told about and the walls its reply is held to are one
   list. A row with no name is named by its category, and the model's `uid` is
   left off, since the app's uid becomes the piece's id. That sentence said
   "constrains the slot it will accept back" while only the prompt asked
   (§ 49.17). A saved row carries its wall as a `__slot:` suffix on its label, and
   `splitSlotSuffix` (`lib/detection-record.ts`) is its one reader: the record,
   the room builder, the photo editor and a saved scene's names all call it, and it
   reads the suffix with `slotOf`, so a room saved before that check, when a wall
   was kept as the model wrote it, shows its true walls on the scan screen and
   clean names everywhere. The room builder places such a row where it always
   stood (`placedSlot`), because a load moves nothing; a rescan is what moves it
   (§ 49.18). A reply that loses only SOME rows says how many: `readCloudReply`
   returns the count beside the rows it kept, and the scan screen names it in a calm
   notice (`lib/set-aside.ts`), so a scan that kept 6 of 9 pieces no longer looks
   like one that found 6 (§ 49.19).
3. **Manual boxes** — `PhotoEditor.tsx`: lock / delete / add-box by hand when no
   detector is available, or when the download was skipped.

**One piece, several walls.** A big piece is in two or three of the four photos.
`lib/repeat-sightings.ts` is the app's *guess* (shared footprint on the floor; boxes in
one photo that do not touch are two things): a probable repeat starts unticked and asks
which row it repeats. `lib/sighting-links.ts` is the person's *answer* — a
**link** icon on any row (it opens a *Same as…* picker in place of the row's note), and the hand-over when the kept row goes — set
out under **The person can link what the guess missed** in §4. A link adds placement
only, never size.

Detection returns labels + boxes only. The **geometry engine derives positions** (and a
rough size reading), and a scanned piece is then **built at an approximate catalogue size**
(§4, *Scanned pieces are approximate*: `approximateDims` starts from the shape's Library
size and lets the estimate nudge the width only) with its model's default colour — photo
colour reuse was deleted, so neither detector path reads or returns a colour. The engine
used to check the label against the size it measured — see §4's
pipeline, which also covers what each source's `conf` is actually worth.

> Note: `@huggingface/inference` and `clsx` were removed in the cleanup — both
> were dead leftovers from the deleted render pipeline.

---

## 4. The geometry engine (deterministic, no AI)

This is what makes Danmu trustworthy. All pure math, all covered by tests.

| File | Role |
|---|---|
| `lib/geometry.ts` | Oriented rectangles (OBB) in the XZ plane; separating-axis overlap, gaps, face clearance, point-in-poly, nearest-edge. Also `Foot` — a footprint that may be **round**, meaning the ellipse inscribed in the OBB (a true circle when W = D, which is how round parts are authored, and the ellipse the renderer draws if an axis is scaled). A circle's bounding square is 27% bigger than the circle and all of it is in the corners, which is where the chairs go; `collidesAt` used to refuse a chair tucked diagonally under a round table for corners the table does not have. Containment is the exact closed form; two true circles use the closed-form lens area, and anything else round uses an inscribed 32-gon (99.4% of the area — inscribed on purpose, so a round piece is never reported as hitting what it does not touch). **One rotation convention, and it is three.js's:** `rot` is what the renderer assigns to `rotation.y`, so a part's front (local +Z) is `(sin rot, cos rot)`. Rotating the other way is invisible at 0°/180° and inverts every directional answer on the side walls — it was reporting "doors can't open" on wardrobes correctly snapped to the east and west walls. `localToWorld` / `worldToLocal` / `frontVector` are the shared helpers, pinned against three's own `Euler` by a test. A `Foot` may also carry **`cells`** — the rectangles a non-rectangular piece actually stands on (`lib/foot-cells.ts`; today only the L-shaped desk, whose open corner is floor). Area, containment, overlap, intersection, point hits, the settle's wall deficits and the clearance raster all read `footCells(f)`, so a desk can wrap a room's inside corner and a chair can tuck into its L; `footCorners` stays the envelope. `footFromPart` takes the part's `shape` for this. Two callers do not pass one and do not need to: `repeat-sightings` builds a circle, and `findSupportDetailed`'s mover is a piece looking for something to stand on, where the envelope is the conservative answer. |
| `lib/photo-geometry.ts` | Pinhole camera at room centre + entered room dims → ray/plane intersection gives real position + W/H from any bbox. `CameraCal` carries the lens (`k`), and optionally the camera's `height` and `tiltRad`; absent values fall back to 1.5 m and level, which is what it always assumed. Tilt matters: 5° of ordinary handheld droop mis-reads distance by ~20%. Three placers, one per surface: `placeFloorObject` intersects the bbox's **bottom** edge with the floor (a vertical thing standing at one distance) — unless the frame cuts that edge off, or a nearer floor piece in the same photo hides it (`markHiddenFeet` in `lib/detect-refine.ts`: a nightstand seen past the mattress from the foot of the bed), when it reads the piece as far back as the room lets it and reports its sizes as bounds — `placeWallObject` uses the wall's known distance, and `placeCeilingObject` intersects the **middle** row with the ceiling plane and returns **no height at all** — a `GeoCeilingPlacement` is an `Omit`, so nothing downstream can read a measurement never taken. The middle row rather than an edge because a ceiling fan is a horizontal PLATE seen obliquely: its image spans a range of distances and the top of the bbox is its nearest rim, which reads a 1.2 m fan as 881 mm — further from the truth than the 1000 mm catalogue default it was meant to improve on. **Except when the top of the frame cuts the disc**, which moves the middle row out toward the far rim (a 1200 mm fan read 1748): then `discUnderTopCut` solves the disc from what the photo did see — the box's bottom row is the far rim exactly, since every image row is one forward distance on the slab, and each side is a tangent or the rim crossing the top row — keeping whichever of the four candidates redraws this box, and falling back on the middle row when none does, when the box is a sliver less than twice the fit's tolerance tall, or when the solved disc fails the middle row's gates or has its far rim past the framed wall (§ 49.13). It also **refuses** an intersection past the far wall instead of clamping to it, unlike the floor: a level 66° camera in a normal room sees no ceiling at all (the vertical half-angle is ~24°, so from 1.5 m a 2.8 m ceiling first enters frame 2.9 m away, past the wall being photographed), so a high pixel there is wall, and clamping it read a picture frame out as an undersized ceiling fan — the width being computed at the clamped distance rather than the real one. Ceilings need an ultrawide, a camera tilted up, or a tall room. **Every plane, bound and clamp in the module comes from `wallFrame(slot, footprint)`**, and the five signatures that used to take a `{width, depth}` now take a `Footprint`, so a bounding box cannot be handed to them. `wallFrame` names a WALL rather than a bound — of the walls facing this slot's camera and reaching the image's centre column, the nearest with nothing in between — so it answers a `t`'s stem at 1.21 m where the box around the room said 2.75, and answers null for the `u`'s north view, where the rig stands the lens on the notch's own wall. Both halves of the old ±half pair (`wallDistance`, `wallSpan`) are deleted. See **The ±half pair, retired** and **…and the box around a room that is not one**. |
| `lib/exif.ts` | Reads the camera fields a photo carries about itself — 35 mm-equivalent focal length (→ `hfovFromFocal35`), orientation, compass bearing, and the shutter time. Pure byte parsing; browsers expose no EXIF API. **Does not read GPS coordinates**, deliberately: nothing needs them, and moving them from the file into IndexedDB would relocate the exposure rather than remove it. The shutter time is the one field read and then dropped: it exists to put a dropped set of photos back into the order they were shot in (`capture-slots`' `time` rung) and is never persisted or sent, which is what keeps it a weaker exposure than the coordinates next to it. Parsed by hand as UTC rather than by `Date.parse` — the EXIF form is not ISO 8601, so what a built-in does with it is implementation-defined, and the no-clock forms (`0000:00:00 00:00:00`, all spaces) and dates `Date.UTC` would silently roll forward are refused rather than sorted first. |
| `lib/capture-slots.ts` | **Which wall a photo is**, as a ladder that reports which rung answered: `bearing` (its own compass tag against an anchor derived from the photos already placed), `time` (EXIF shutter order), `order` (arrival), `manual` (the user, who wins). Anchors are averaged as *directions* — 359° and 1° average arithmetically to 180°, the opposite side of the room — and an anchor whose own photos disagree by more than 30° is refused rather than believed, because a slot flips at 45°. Placement is incremental: an arriving photo never moves one already placed, so nothing shuffles under the user and no correction is downgraded to a suggestion. A bearing pointing at a wall that is already taken is **reported, not honoured** — two photos of one wall, or a magnetometer next to a fridge, look identical from here. **Vanishing points are not a rung**, though the plan proposed them: every shot frames one wall straight-on from the middle of a box, so the wall-parallel direction vanishes at infinity and the view axis at the principal point in *every* photo — an identical pair whichever wall is in front of the lens, with nothing in it labelled by world axis. The only signal that survives is that a long wall subtends a wider angle than a short one, which yields an axis and never a direction; the capture screen's wall-length label puts that on screen as a number instead, read from `wallFrame`'s own two ends. It also owns **moving placed photos around** — `swapSet` / `clearSlot` / `patchIfSame` / `describePlacement` — which lived in the capture screen as hand-written spreads until a read-through found three bugs in them, all the same shape: a fact about ONE photo written against a SLOT. A quality score, which is async, landed on whichever photo occupied that wall by the time it resolved (so moving photos mid-scoring relabelled the scores); a clash flag outlived the photo it named; and the live region said "0 photo added: ." when every wall was already full. **A clash flag's lifetime is stated there**: it survives nothing that moves a photo — a swap, a delete or a replace means the user is doing the assignment themselves, which is what the flag was asking for. |
| `lib/device-tilt.ts` | Lens tilt at the shutter from `deviceorientation`, for the live-camera path only (EXIF has no tilt field). Reports a tilt only for an upright, unrolled phone — a wrong tilt is worse than none, since "none" is the level camera the engine already assumed. |
| `lib/physics.ts` | Gravity/anchor rules — where a part sits (floor / ceiling / wall-mid / …), wall affinity + snap, support-under lookup for tabletop-prone items. Two anchors are worth naming because each was three files disagreeing. **`wall-floor`** is a door: centred on the group origin like the rest of the wall-mounted family, because `apertures.ts` cuts its hole from the mesh centre, but standing ON the floor, because the alternative is a doorway with a step in it. It shipped wrong three ways at once — `room-openings` seeded the centre while `DoorGeo` drew upward from the origin, so a seeded door hung a metre above its own hole; `groundY` said 0, so a *detected* door got a hole half its height; and `'floor'` made `isWallMountedPart` false, so a door from the catalog cut no hole at all. And a **curtain is `wall-high`, not `ceiling`**: that branch hangs a small thing just under the slab, which put a 2.6 m curtain's centre at 2.55 m and most of the cloth through the ceiling. **A wall clamp is measured across the yaw the CALLER will keep**: `snapToWall` holds a piece far enough from the corner for all of it to stay on the wall, and that distance is `dimMM[0] / 2` only because the `rot` it returns turns the piece's local X along the wall. The two callers in `buildSceneFromRoom` that keep the detector's own yaw (`keepsAiYaw`) break that premise, so a TV reported edge-on was held 500 mm further from the corner than it needed to be — inside the room, so a wrong number rather than a wrong room, and therefore silent. The extent is the piece's own OBB projected onto the wall direction (`obbExtentAlong`), exact at any angle and equal to `dimMM[0] / 2` at the wall's own heading, which the four-wall tests check rather than assume. `wallStandoff` is the companion — how far in FRONT of the wall a part hangs, which is non-zero only for a curtain, whose whole job is to be in front of a window; flush, the two are coplanar and z-fight, and the seeder, the detection placement and every drag each used to answer it separately. **A ceiling height is not just a number on the room**, because `groundY` derives half the scene's heights from it — so `heightForNewCeiling` owns where a piece goes when the ceiling MOVES, and the room-dimension editor reaches it through `regradeForNewCeiling` (`lib/transforms.ts`, which is where the two transform layers live). Which pieces follow is read off the anchor's own name: `ceiling` and `wall-high` are measured down from the slab and travel with it, keeping whatever offset below it they had; `wall-mid` / `wall-low` are eye level and skirting level, measured up from the floor, and do not move; `floor` and `wall-floor` never move at all, and a piece that no longer fits keeps its real size and place for `clearance.ts` to report rather than being shuffled to suit. `setRoom` wrote a new height and re-grounded nothing, which left a fan hung under a 1.75 m ceiling stranded at 1.60 m when the room was corrected to 2.80 m — reported as a fan that will not stay up, and reproduced at exactly those numbers. `MOUNT_PAD` is the single clearance those clamps keep — `drag-resolve.ts`'s vertical containment, the Inspector's typed mount height, `heightForNewCeiling`, and `buildSceneFromRoom`'s settle pass in `scene-spec.ts`, which was already spelling it `CEILING_PAD = 0.02` while the constant next door claimed a fourth copy "was about to" happen. Four identical numbers doing one job is invisible until someone changes one of them and a detected fan starts hanging a centimetre away from a dragged one; `tests/scene-build.test.ts` now holds the settle pass and the physics path against **each other** rather than against a literal, which is the only form of that assertion that can fail. **Where a piece would LAND and what it is ON are two questions**, and only the first carries a rule about pairings. `findSupportDetailed` is the drop question, asked by every caller that moves a piece to its answer (drag gravity, `placeNewPart`, the Inspector's model swap, `settleHeights`), and it looks past a partner the piece tucks under, and past anything standing as high as that partner (the lower one, when it is under two): a seat never stands on the surface it tucks under, nor on a tray resting on it. *Tucks under* is `tucksUnder` in `lib/layout-rules.ts` — the roles, and the seat's height where it goes under against the room under the top — so an ottoman at the catalogue's coffee table, whose lower shelf leaves 105 mm, is an ordinary pair and stands on it (§ H.6.4). The tuck bar (`TUCKED_CLASH_SHARE`, 0.85) is above the support bar (`MIN_SUPPORT_SHARE`, 0.5), so without it a chair tucked between the two was a fine arrangement to the solver and the report and stood on the tabletop by the next drag. `highestSurfaceUnder` is the state question, with no rule, and `restingOn` and `ridingParents` ask it, so a chair an older version stood on its table still reads *On Table* and still rides it. The mover's kind is a required argument (`SupportSelf`) because the model swap asks about a kind the list does not hold yet (§ H.6.3). **A scan's settle pass never lifts a seat** — `settleHeights` asks `isSeating`, every role people sit on, and not `isSeatRole`, the ones that tuck: a stool, an armchair or a sofa the detector files as `other` is tabletop-prone by that category and went up onto the coffee table beside it. A scan reads every seat as standing on the floor, and lifted onto a top, an overlap the tidy-up could not clear goes where no report sees it. A seat it refuses is asked again at its own level (`highestSurfaceUnder` with a `maxTop`), so one on a platform stays on the platform rather than falling through it. Both questions read the mover as the outline it has — its turn, its roundness and an L-desk's L — as every support was already read: an L-desk asked as its box stood on a platform under 31% of it. |
| `lib/layout-rules.ts` | **What each piece needs from the room, as geometry** — and the one table both the checker and the solver read. Roles (what a piece is *for*, which the catalog's shapes cannot say: `coffee-table` is used for both a 900 mm side table and an 1800 mm dining table, so height decides), access zones per functional side, functional relations between pairs, the room's own profile, and the route width the room is big enough to be asked for. Every number is derived from the piece it is about — a zone's depth is what the *activity* needs, its width comes from `dimMM`, and it lives in the piece's local frame — so resizing anything recalibrates by construction. `wallDebt` is here for the same reason: what a piece standing off its wall costs is linear in the gap, but only up to `WALK_MIN` for a piece whose back is a finished surface (a sofa, a desk) — past that the gap has stopped being dead space and become a route, and the debt goes **flat**. Flatness is the property that matters, because a term that keeps rising is a gradient and a gradient is an instruction: the open plan's seeder leaves a walkway behind the sofa on purpose so the living and dining groups can pass each other, the wall term charged 12/m for it — 11.53 of that preset's entire 13.08 — and `Suggest` duly pulled the sofa 0.27–0.53 m back in at every seed, leaving a route too tight to walk down and too wide to read as flush. **Which seat goes under which surface is one question with two halves**: `sharesFloor` for the roles, and `tuckProfile` for the heights — how high a seat reaches in the front 85% of its depth, and how much room a surface leaves under its top, both read off the renderers and held to them by `tests/seat-fit.test.tsx`. Every consumer (the report, the solver, the settle pass, the seeder, the fit check, the support probe) asks both through `tucksUnder` / `profilesTuck`, and a shape with no case is taken as solid, which tucks nothing. **Where two pieces actually overlap, a tuck is also front first**: `tuckedAt` adds the seat's facing, because a seat taller than the knee room has a back, and `seatBackShare` (off the same drawings) is the strip of its depth that may not go under the top. Everything that compares two footprints asks `tuckedAt` — the drag, the report, the solver, the settle, the seeder and the fit check; the roles-and-heights form stays for the one question with no overlap in it, the support probe's *look past the table this seat goes under*. **And a tuck stands between the legs, square** (2026-10-01): `tuckedAt` refuses a seat that stands where the surface has a leg or a side panel — `tuckProfile.posts`, from `surfacePostsLocal` in `lib/foot-cells.ts`, the same rectangles `diningTableForm` and `deskForm` (`lib/hard-goods.ts`) draw, so the legs the rule checks are the legs on screen — and a dining chair (by shape: a stool shares its role and has no back to face with) is tucked only within `TUCK_SQUARE_RAD`, 10°, of square to the edge it enters. Before it a chair turned 30° under a table, or slid along its edge into a corner leg, was forgiven by every consumer above and drawn through the wood. The cost is measured and written down in `tests/suggest-tidiness.test.ts`: a dining table squared on its own now swings a leg into the chair at its end, so the tidy leaves more tables a few degrees off (14 → 23 in a 200-solve sweep) until the table and its chairs move as one set. |
| `lib/clearance.ts` | Ergonomics checker over exact geometry: walkways, functional zones (storage fronts, bed sides, a table's seats, a desk's chair), door swings **and the route in from them**, windows kept unblocked, clashes, reachability, over-height. Every threshold comes from `layout-rules`; nothing is written twice — including `belongTogether`, which keeps the walkway rule off a pair the relation table put together: 450 mm between a sofa and its own coffee table is the figure the table asks for, and reporting it made the panel cry wolf about every correct living room (the solver's circulation term skips the same pairs). Reproducible findings, no AI. Each finding carries a `rule: RuleKind` — the kind of thing that is wrong, as a value rather than as a prefix of its `id`, which is what lets the report ask `RULE_HANDLING` whether the solver could clear it. **`outside` is the one rule whose predicate is shared with a gesture rather than with the solver**: `roomContainment` / `partInsideRoom` live in `lib/footprint.ts` and `lib/drag-resolve.ts` reads the strict half, because a drag that refuses a placement the room report calls fine reads as whichever of the two you happen to be looking at being broken. What is deliberately *not* shared is the drag's rug branch — its other two conditions ask what the pointer chose and whether the clamp moved the piece away from it, and neither means anything about a piece standing still, so for a static report a rug is outside only when its CENTRE is out. |
| `lib/apertures.ts` | Turns wall-mounted `window` / `door` parts into rectangles in each wall's own 2D frame, which is all `THREE.Shape` needs to punch a hole (`Shape.holes` + Earcut — no CSG library). Pure, because the wall-local conversion is the part that goes wrong invisibly: get the tangent backwards and every opening mirrors about the middle of its wall. |
| `lib/layout-score.ts` / `lib/layout-solve.ts` | `layout-rules` restated as **costs** rather than checks — collisions, doors and their approach, functional zones, windows, walkways, wall affinity, relations, alignment, balance — plus **inertia**, which charges for movement so a piece only moves if moving it buys something, and **navigability** over the clearance field for the handful of finalists. Then seeded simulated annealing over `(x, z, yaw)` of the unlocked pieces, with proposals that know the room's structure (snap to a wall, park beside the thing you belong to, face the screen, swap two pieces). Deterministic per seed; `mode: 'refit'` turns the inertia up to repair a layout after a resize rather than reinvent it, and `mode: 'shuffle'` removes the anchor entirely — inertia 0, the search starting from `randomizeStart`'s scatter rather than from today's placement, and the "never hand back something worse" invariant skipped, because a shuffle of an already-optimal room costs MORE by definition and that is the answer to what was asked. **That exemption is about COST and not about legality.** `IMPOSSIBLE_TERMS` — `overlap` and `outside`, the two hard terms that describe a room which cannot exist rather than one that is merely bad — is vetoed in every mode: no solve hands back an arrangement more impossible than the one it was given, `bestCandidate` ranks least-impossible before cheapest, and `openRoutes` may not open a route by pushing furniture through a wall. This is the user's ruling of 2026-09-02 (*"nothing physically impossible should be encouraged"*), and it is a veto rather than a weight because both terms are continuous from zero, so no finite ratio can order them — a 20 mm overhang used to be bought by the lightest touch of a door's swing. A blocked door, an unreachable corner and a wardrobe that will not open stay PRICED, because those are rooms the report names and **Try a fix** acts on. The descent is untouched: a cliff there would give the annealer nothing to walk down, so the veto lives only where an arrangement is CHOSEN. A refusal says which refusal it is (`SolveResult.declined`), because "nothing could improve this" and "everything I found was illegal" are different sentences and the UI used to speak only the first. It also says **which of the two conditions** it hit (`SolveResult.declinedTerms`, rendered by `impossibleClause`), because "through a wall" and "inside another one" point at different remedies and the toast used to say both every time — measured over `u`, `l` and `t` at 6 × 4, seeds 1-8, both solver modes: 48 solves, **9** impossible refusals, every one naming `outside` **alone**, and every one of them on the `u` (`l` and `t` never refuse at that size). So the disjunction was never once the true answer. **That figure was published here as 11 and was wrong**; 9 is what `scripts/reconcile-declined.mjs` prints against a `lib/layout-solve.ts` whose hash matches its own commit, and it agrees with the count already recorded at the decline site inside that file. Three documents carried the 11 in agreement, which is exactly why it read as settled. The clause comes off the WINNER's breakdown, and `bestCandidate` ranks on the SUM of the two terms, so a runner-up may have failed the other way: the sentence may say what the closest arrangement did, never what every arrangement did. **The measurement covers both solver modes; the sentence reaches the user on the arrange paths only** — `lib/layout-shuffle.ts` returns `null` when no candidate survives, discarding the `SolveResult` and with it `declinedTerms`, so the ideas gallery's refusal names no condition and has no path to one. That is the right copy there rather than a gap: its gate requires every hard term at zero for every candidate, so the refusal's "every layout it tried" universal is still true. See `docs/what-is-still-open.md` § 31 for the measurements. `lib/layout-shuffle.ts` is the pipeline over it — see its own row below. **Never writes `dimMM`** — it moves and turns, and the type it works in has no field a size could travel in. Restating a table is safe only while the restatements agree, so `tests/layout-conformance.test.ts` pins them to each other — see below. Three properties are worth naming because each one was a bug: a relation is discharged by its **best** anchor and not by all of them (a rug's `['sofa','bed','dining-table']` means *a rug goes under a group*, and read pairwise it charged the rug for every group it was not under — 38.3 of a seeded T's total, and the reason the rug ended up parked between the two); wall affinity is keyed on **role**, since `Category` cannot tell a coffee table from a dining table and gave both `prefers-middle`; the wall gap is measured **along that wall’s normal**, because `nearestEdge` clamps to the segment and hands back a DIAGONAL distance to an endpoint whenever a piece stands off the end of a wall, while `halfDepthToward` returns an AXIAL half-extent — the difference of the two is not a gap, and no `RuleKind` maps to `wall`, so this term has one consumer and no second opinion to contradict it (on the L, whose notch runs x 0.48→3.00 at z 0.38, a sofa centred at x = 0 with its back 24 mm off that plane was charged 0.215, 91% of the preset’s whole wall term, and the solver collected it by sliding the sofa 200 mm PAST a wall that does not reach that far); and facing the wrong way costs `FACING_GAIN ×` what being a few degrees off square does, because `angleCost` tops out at 1 and a completely backwards sofa was therefore cheaper than moving it 2.7 m.The best anchor is also an **argmin**, so it needs a tie-break that is not array order: a relation band costs zero everywhere inside it, so a lamp between two armchairs both within reach is a dead heat, and `parts` order changes whenever a piece is added or deleted. `beatsAnchor` settles it on cost, then the physically nearer anchor, then the anchor id — and `relationParents` exposes those `child → parent` edges, so anything that wants to know what a piece belongs to reads one answer rather than recomputing its own.The solver's **first pass** settles one piece alone — `RoomProfile.anchor`, the bed in a bedroom or the sofa in a living room — before the big-furniture and all-pieces passes run. It buys the tail rather than the median: twelve seeds on a scrambled room, worst run, without → with, `l` 1081 → 136 and `u` 155 → 6.9, because a catastrophic run is one where the biggest piece never found its wall and everything else spent the budget arranging itself around a bed in the middle of the floor. The anchor is picked by ROLE PRIORITY first (bed, then sofa, then dining table, then desk) and footprint area only within a rank, so a large sofa cannot outrank a single bed. Those edges are what the solver’s **group pass** moves: before the piece-level passes, a short anneal of its own proposes whole groups — swap two groups by their centroids, slide one bodily, turn one about its own centre — every one rigid, so a group that was arranged stays arranged. It exists for the one case single-piece moves provably cannot reach: two intact groups standing where the other belongs is a local minimum, because taking any one piece out of a coherent group makes the room worse, and the flat search duly moved 0–1 pieces of eleven at every seed. Groups are read from the ARRANGEMENT — only relation edges currently satisfied, movable members only — so a room nobody has arranged has none and the pass is skipped, which is measurably the right answer there (a merged set is always a group, so a room with one runs the pass). **Except in `shuffle`, where none of that holds:** the arrangement read is `origin`, the real room, while the pass moves the scatter, whose members are strewn across the floor — so a "group" move there is a multi-piece move and nothing arranged is being kept. It went live on 2026-09-30, when the search started accepting steps (next row), and measured as the annealer's own noise against reading groups from the scatter and against skipping the pass; the comment above the pass in `lib/layout-solve.ts` has the figures and says why it was left on. **A merged set is one body to every pass** (`docs/what-is-still-open.md` § H.6.5): `rigidSets` names each set's lead, its largest obstacle, and only the lead is proposed and scattered; the scatter, the anneal, the snap and `openRoutes` carry the rest of the set with it through `carryUnit`, rigid about the piece that moved; the prune, a rug's way home and the rider pass put a set back only whole; the group pass counts a set as part of any group it touches (`intactGroups`); and one locked or wall-mounted member holds the whole set where it is (`movableFor`), which Room check also asks of each row's pieces, with the user's pins, before it offers **Try a fix** (`confineCanMove`). A swap never takes a set member, since it would leave the set's shape behind. **A set is also one the room already stands in** (§ 52): a dining chair square to its table's edge and reaching it, or a nightstand square at a bed's head, is in that piece's set for the length of a press, read from where the pieces stand (`formationSets`, by `standsInSet` in `lib/layout-rules.ts`), so nobody has to merge a dining set for Suggest and Ideas to move it whole. "Square" there is 1° (`SET_SQUARE_RAD`), not a tuck's 10°, because a knocked table with square chairs is a table to square on its own. Such a set turns only in quarter turns (`propose`'s `quarterOnly`), and a confine naming the table brings its chairs, never the other way (`withCompany`). **Three search additions of 2026-10-15** (`docs/what-is-still-open.md` § 57, each kept on a measurement): a piece backed square onto a wall slides along it (`slideAlongWall`); after the pick, `repairHard` nudges a winner still carrying a hard term clear — quarter turns, short steps, slides, wall midpoints, with a floor piece in front of a wall fixture counted as hard because the cost function cannot see one — before anything is refused, and `snapYaws` runs again after it; and `constructiveStart` furnishes a start biggest-first against the walls with a walkway kept, which `shuffleRoom` uses for every other seed. |
| `lib/layout-solve.ts`, after the anneal | Three passes that turn a search result into a **suggestion**. *Snap* squares any yaw within 12° of its wall's own heading, keeping the change only if the room agrees — the free-turn proposal exists so a chair can angle toward a sofa, and it also leaves pieces at 8° that nobody meant to angle. *Prune* offers every moved piece its old place back, cheapest first, spending a bounded slack budget: measured over the five presets at three seeds this reverted **40–63 %** of the moves and left the total cost equal or lower in eight of twelve runs, because the annealer accepts uphill moves and never revisits them. *Explain* names, per piece, the cost term that paid for its move, which is what lets the toast say *"the floor lamp moved beside what it belongs with"* instead of *"moved 8 pieces"*. Before the pick, an arrange solve (Fix) also rates one arrangement the search cannot reach, beside the finalists and never among them: the room as it stands with each piece within 12° of square turned square where it stands, a turn kept only when it clears a fault and raises none (`squareFaults`, § H.6.6 in `docs/what-is-still-open.md`) — a sofa turned through the T's stem wall, which every answer the search found moved across the room. `isWorthOffering` is then the bar for showing a suggestion at all — a material gain, not merely a smaller number. |
| `lib/layout-shuffle.ts` | **"Show me a different arrangement", as distinct from "fix what is wrong"** — the pipeline behind the rail's **Ideas** gallery, next to **Fix** (it was a one-press **Shuffle** button until the gallery replaced it; see the next row). `Fix` is `solveLayout`'s anchored `arrange`: it pays inertia to move anything and refuses an answer that is not a material gain, so on a room with nothing wrong it correctly does nothing — which is exactly why one button doing both read as a shuffle and behaved as a repair. This runs up to `MAX_CANDIDATES` **independent** solves in `mode: 'shuffle'`, each from its own start — `randomizeStart`'s scatter and `constructiveStart`'s built room on alternate seeds (2026-10-15) — then keeps only the ones that survive **two** gates and ranks the survivors with `lib/layout-offer.ts`'s `orderOffers` for cost *and* variety, skipping anything too like the last few offers (`ShuffleOffer` carries the part ids with the placements, because a bare `Placement[]` is index-aligned to one `parts` array and the history outlives every edit to the room — mismatched, `layoutSimilarity` throws, and matched-by-length-only it silently compares one piece against another's old position). One solve is not enough and that is measured, not assumed: over seeds 1000–1019, clean solves run 20/20 on `rect` 6 × 4 but **5/20** on `t` 6 × 5, mostly `navigation` (in 13 of the 15) — a scatter has to rebuild a whole room inside a budget tuned for a search that starts nearly right. More steps barely helps (10× leaves the `l` at 18/20 and takes the `t` from 5/20 to 7/20); more **starting points** does. **Until 2026-09-30 the search behind this row accepted no steps**: `solveLayout` priced a shuffle's starting scatter at the tidy room's cost, so every proposal looked hundreds of units uphill, the pool held the scatter alone, and the gallery showed scatters tidied by the passes after the pick — with the whole suite green, because a legal scatter passes every gate. The comment at `bestCost` in `lib/layout-solve.ts` has the measurement, and `tests/layout-shuffle.test.ts` now asserts that a finalist's `cost` is the cost of its own placements. The single-solve and step figures above are re-measured; the ones they replace (`t` 6/20, 10× buying the `l` five seeds) reproduce on neither search and are older than both. The second gate is `newRoomFindings`, and it was written because the solver and the room report disagreed: `layout-score` exempted a `sharesFloor` pair from `overlap` outright while `clearance.ts` allowed it only to `TUCKED_CLASH_SHARE` (0.85), so a dining chair buried in the dining table cost the search nothing and Room check called it a clash — **8 of 40 offers** before the gate, 0 of 72 after. Aligning the two thresholds was the real repair, and it landed in #68: both modules read `TUCKED_CLASH_SHARE` now. The gate stays because the report still sees what the solver cannot (below). The cost of gating instead was refusals, unevenly — 12/12 offers on `rect`/`l`/`u`, 8/12 on `open`, **5/12 on `t`**, figures from before #68; the header's later row of them reproduces on the search that accepted no steps, and with it running twelve presses offer 12/12 on every preset — and raising the cap buys yield at up to a 6.6 s wait (off the main thread since `layout-offload.ts`, but still a wait), so it does not. The gate has work too: over six presets × seeds 1000–1019 it refuses 10 of the 86 candidates that pass the cheap filter, every one `clash-mounted`, a floor piece in front of a mounted TV or painting that the solver cannot see (§ 17). Refusing is the safe direction and the gallery says so plainly rather than as an error. `ShuffleOutcome.ideas` hands back every showable candidate of one call, not only the winner: clean, unlike anything in `history`, and unlike each other (`showableIdeas`). |
| `lib/layout-ideas.ts` + `components/studio/IdeasPanel.tsx` | **The ideas gallery**: several arrangements of the room at once, a page at a time — **four to a page beside a laptop rail, three on a phone** (decision D6) — each a thumbnail (`MiniPlan` with what it moves in the accent, rugs as a dashed outline so a rug under a sofa does not read as an overlap) and a caption derived from the placements: where the room's anchor ends up, what it faces inside a ±30° cone, and how many pieces move ("Sofa against a wall, facing the TV · 5 pieces move"). Never a score. **Press an idea and the room takes it**, so the 3D view is the preview and the card is the thumbnail; every idea is applied onto the same `base` (`ideaTransforms`), so trying idea 3 after idea 2 puts back what idea 2 moved. **Back to your room** restores the room as it was when the gallery opened. The **heart** saves an idea as a `LayoutVariant` with `favourite: true` (named `Idea N`, made unique by `freeName`), and the Layouts tab marks it. **Kept in place** lists the pinned pieces as chips with a picker to keep another; changing it asks again from the room ON SCREEN, which is Merrell et al.'s keep-and-rearrange, and keeps "Back to your room" meaning the room the person started from. The search is `shuffleOffThread` run while this page and the next are not full (`wantsMore`), up to `MAX_IDEAS` 36, stopping after `DRY_SEARCHES` 3 in a row find nothing new; placeholders breathe (`.ds-skeleton`) while it looks, and a live region says "Finding more…". The session is a module store keyed by room, because `RoomTools` unmounts on a tab switch. **A hand edit, a resize or a new piece makes the session stale**: its thumbnails describe another room, so it says "The room changed" and offers **Find new ideas** rather than applying an idea over the edit — the stamp check the old button did at apply time, done by content (`transformsKey`, `sceneKeyOf`) because the gallery applies long after it searched. On a phone the card is a sheet resting on the bottom bar; beside a rail it is placed by `useBesideRail`, which the room panel shares. |
| Rug zones (`lib/layout-rules.ts` § Where a rug goes) | **A rug goes where its group's rule puts it, and stays out from under what it must not cover.** `rug-group` is an `under` relation: the band is 0.2 m of slack around `rugTarget`'s answer, not a distance between centres, and the rug pays for not being square to the group (`halfTurnCost` — a rug is the same after a half turn). Three rules, by the anchor's role: **seating**, the near edge `RUG_UNDER_SEAT_M` (0.2 m) under the front, so the front legs are on and the back legs off; **a bed**, from a third of the way down (`RUG_BED_START`), so the nightstands at the head stand on bare floor and the rug shows past the sides and the foot; **a dining table**, centred. The long side runs with the group's long side — along a sofa, across a bed, down a table. How far a rug runs past a table or a bed (60 cm, 45–60 cm) is its SIZE, which is the user's and never the solver's to change. `rugKeepsOff` lists what a rug stays out from under — wardrobe/closet, bookshelf, shoe rack, nightstand, fridge and appliances (standing in for a kitchen run and a dresser, which the catalogue has no shape for), and a desk **only when an office chair is in the room** — and `layout-score` also prices a rug over a door's swing; both land in the relation term at `RUG_CLEAR_GAIN`, by the share of the covered piece or swing. The old `near` band (centre within 0.8 m) was satisfied by a rug half under a sofa's BACK and by one under a bed's head with the nightstands on it. Rugs also left the `balance` mass: 5 mm of textile has no visual weight, and 3.8 m² of it pulled a rug 0.42 m off its spot toward the middle of the room. The seeder places the starter living rug with `rugOffset` — the same rule, never a copy. **No rug is a valid answer**: nothing asks for one, and the seeder leaves a group without one rather than force a rug that does not fit. |
| `lib/rescan.ts` | **A scan that ran replaces the arrangement, and keeps the old one as a layout.** `RoomSync` builds from `detectedObjects` only when there is no saved scene, and a scene is saved on the first add/delete/reshape — so a new scan of a touched room used to be saved and never shown. `adoptFreshScan` writes the previous arrangement (saved scene, or the old detections rebuilt with `buildSceneFromRoom`, plus the whole `Transforms`) as a **Before re-scan** layout, then the new detections, then drops the scene and transforms keys (`roomStore.forgetArrangement`) — in that order, since there is no transaction across keys. The detect screen calls it only when a detection run completed in that visit; Continue on the cached list goes through `adoptEditedList` instead, which keeps the arrangement and moves only the pieces whose rows changed (`applyListEdits`): an unticked row takes its piece out, a newly ticked one puts one in, a re-worded kept row is rebuilt in place with the studio's colour and set carried, and a piece the studio deleted stays deleted. Arriving on a scanned room shows the cached list with a **Look again** button (undoable) rather than re-running on arrival. |
| `lib/layout-offload.ts` + `lib/layout.worker.ts` | **The arranging engine runs in a Web Worker.** Fix, Ideas, Re-fit and Try a fix call `solveOffThread` / `shuffleOffThread`, which post the same arguments to one reused module worker and resolve with the same answer — the solver is pure and seeded, so moving it changes *when* the answer arrives and nothing about *what* it is. The request types live in `layout-worker-protocol.ts` and name a clone-safe subset of the options (`SolveOptions.pick` is a function and cannot cross). No worker (node tests, SSR, a browser without module workers) or a worker that fails to load or crashes means the call runs **inline** — a slower path, never a dead button — and an in-flight request is re-answered inline rather than left pending. **Because the window stays live, the room can change under a search**, so every press takes a `lib/solve-stamp.ts` stamp (reference identity of the parts, room, transform maps, parents and locks) and an answer whose stamp no longer matches is **not applied** and says so. The ideas gallery is the exception that proves the rule: it applies an idea long after the search, so it compares the room by content at every render instead, and a room that moved on shows "The room changed" rather than any idea. `checkFit` still runs inline — ~330 ms at worst, behind the same busy yield. |
| `lib/solar.ts` | Sunlight as the two things a room can show you: `sunDirection` (a compass azimuth and an elevation → a unit vector in scene axes, null below the horizon) and `daylightKelvin` (warm at the horizon, neutral overhead, on the same Planckian locus as the lamps). It was a full NOAA / Meeus solar-position calculator accurate to ~0.01°, driven by a latitude, a longitude, a date and a clock; that went, and the file states why in its own header. **Correct is not the same as useful:** nobody arranging furniture can verify a hundredth of a degree. The day it drives now is one typical day in `lib/lighting-moods.ts` — a clock, not a location. |
| `lib/lighting-moods.ts` | `LIGHTING` — what each of the five moods looks like, and for the three sun angles where the light comes from. Read by the 3D scene, by the north dial that draws the sun on its rim, and by its own test. It was inside `Room.tsx` first, which was wrong the moment a second consumer appeared: a table in one renderer becomes a table each consumer copies (rule 3, the `layout-rules.ts` argument). The dial had drawn the sun for as long as the sun existed, and putting the angles behind an R3F import is what silently dropped the marker. Hex rather than tokens because none of it is reachable from CSS — the `lib/scene-palette.ts` reason, and the reason it belongs in `lib/` beside it. It also owns `moodSunDirection` (mood + room bearing → a unit vector toward the light, `null` for a studio look or a sun below the horizon) and `DEFAULT_BEARING_DEG`. Its second consumer is `NorthDial`, which draws the same angle on its rim; a derivation with two callers drifts in a way nothing catches, and the specific failure here is a bearing sign that disagreed between them — the light in the right place and the marker on the dial in the wrong one. `moodKeyDirection` is gone with the shadow gate that was its only caller. |
| `lib/part-rows.ts` | `groupRows` — the flat part list as the rows the layer tree draws. A group is nothing but a shared `groupId` (there is no node, no name, no ordering), so the nesting is **derived at read time** rather than stored, and three rules keep it honest: members cluster under their FIRST member so merging never reshuffles the rest of the list; a group of one is not a group, because deleting members leaves a lone part still carrying a `groupId` and a `Group · 1` header would describe something with no behaviour; and a search hides members but never the fact of the group, so a row still reports `3` against one visible member — “this piece is merged with two you cannot see” is exactly what you need before dragging it. Pure and generic over `{ id, groupId }`, so `tests/part-rows.test.ts` runs it without a scene, a store or React. |
| `lib/shadow-fit.ts` | `shadowFit` — how big the sun's ortho shadow camera has to be for one room, plus the `mapSize`, `near`, `far` and `normalBias` that follow from it. Four expressions inside `KeyLight` until the room became a closed shell; it is geometry with a handedness and a wrong answer is **silent**, because an ortho shadow camera does not complain about what falls outside it — it stops recording it, and a caster that is not in the map casts nothing. The old fit covered how far the tallest piece of furniture could throw a shadow across the floor (`tallest × throwPerMetre`, capped at 6). With the walls casting, every caster and every receiver is inside the room's own box, so that term is gone and the bound is the box: `max(halfDiag, halfDiag·sin(elev) + boxH·cos(elev))`. The height goes on ONE camera axis, not both — three builds the shadow camera's basis from `up × z`, so its x is always horizontal — and getting that wrong is a radius used as a per-axis bound: it asked for 10.5 m where a 12 × 9 m open plan needs 7.5, stepping the map to 2048² for a room that never needed it, and 5.0 m against 3.0 on a small bedroom, which is 2.8× the texel density on the floor someone is looking at. Both forms are azimuth-free, which is what stops the bearing dial reallocating the depth target on every degree of a drag. `tests/shadow-fit.test.ts` does not pin numbers: it projects the room box's corners the way `Object3D.lookAt` does and asserts containment, then asserts tightness against the worst azimuth so that `extent = Infinity` cannot pass. Eleven mutations, each killed by the assertion that owns it — one of which (`max(12, …)` on the light distance) survived, and the constant was **removed** rather than given a test, since the constraint its own comment stated was already satisfied without it. |
| `lib/bearings.ts` | Averaging bearings, which is not averaging numbers — `circularMeanDeg` (359° and 1° average to 0°, not 180°) and `circularSpreadDeg`. Was `lib/compass.ts`, most of which was a device-magnetometer read for the sun mood; the read went with the mood and the maths stayed, because `lib/capture-slots.ts` averages the EXIF bearings of a set of room photos to work out which wall each one is. Renamed with its contents: a module named for the deleted half is the scar rule 1 of CLAUDE.md describes. |
| `lib/clearance-field.ts` | Circulation as a **field** rather than a list of pairs — see below. One 5 cm raster of the floor plus an exact Euclidean distance transform answers walkway width, reachability, turning space and crowding at once, and it also carries WHICH obstacle is nearest so a finding can name the pieces to select. |
| `lib/dimension-ranges.ts` | `clampDims` — per-item sizing tiers (fixed / standard / flexible). **All sizes pass through this**, including every size read out of a scene file (§6a). A band may carry a `typical`, where an ordinary one of that SHAPE sits, for the shapes whose category's typical is a different kind (`bed-double` under a bed category whose typical is a single, `clothes-rack` under a wardrobe category whose typical is 2 m wide): `defaultAxisFor` reads it for an axis the photo could not see, so a double bed or a rail the frame cut is grown to its own typical size rather than to its category's. Also `ROOM_SIDE_M`, the one bound on a room's own side: the dims editor wrote `1` and `50` in a predicate and twice more into the sentences it shows, while `scene-store`'s wall-drag clamp independently held 40 — so a size you could type was a size a drag refused to reach. And a **ceiling is not a side**: `ROOM_HEIGHT_M` is its own bound, reached through `roomAxisRange` / `roomAxisWithin` so that neither consumer decides for itself. Sharing `ROOM_SIDE_M` let a room be one metre tall in two places — the editor gated all three axes with it, and `scene-file.ts` bounded an imported `height` with it — and a 1.65 m ceiling is what stranded the fan above. The check is now per-axis for a second reason: judging all three refused a width edit on account of a ceiling typed before the rule existed, and named the side range while doing it. **A bound crosses into the control in the control's own unit** (`boundsToUnit`, `lib/units.ts` — the pair, since neither end can tell alone whether rounding has left an interval): these ranges are metres, `RoomDimsEditor`'s fields are in the user's `dimUnit`, and handing the stepper a raw metre bound meant a 5 m room read `500.0` cm against a max of `50` — one press of the up chevron clamped it to 50 cm and the commit then refused the room the arrows had just produced, in four of the five units. The conversion rounds *toward the interior*, because 1.8 m is 5.90551 ft and a field at the foot step's one decimal renders that `5.9` — two millimetres below its own floor. The sentence under the fields reads its numbers off the same call, so what the user is told and what the arrows obey cannot come apart. **And an out-of-range ceiling in a FILE is clamped and reported, not fatal** — see §6a. `applyRoomEdits` also takes an optional per-axis **furniture floor** (plain numbers; the rule itself is `lib/room-floor.ts`) and reports WHICH rule refused as a value, `RoomRejection`, rather than leaving the caller to work it out by comparing the number it just sent against the floor it just passed in. The furniture stop is checked first and only while it is the binding one: typing 0.1 into a room holding a 2.4 m sectional is refused either way, and *"Sectional needs 2.4 m"* is an answer the user can act on where *"outside 2.4–50 m"* restates the field's own arrows — but below the hard floor there is no piece to name, so the static range answers instead. `ROOM_SIDE_EPS` lives here too, beside the bound rather than beside either consumer, because a typed number reaches a bound by one conversion while a **dragged wall** reaches it by repeated addition and lands a rounding error short: thirty-two presses of the plan's 50 mm step held a wall at 2.45 under a message saying its sofa needs 2.40. Two readers must agree — `wall-actions.ts` decides what to say and `scene-store.moveWall` decides what to do — and one with a tolerance and one without is a wall that stops for a reason no message can name. |
| `lib/footprint.ts` | Footprint polygon math (preset shapes, containment, `offsetWall` / `wallOutwardNormal` for wall moves). The polygon — not `width`/`depth` — is the source of truth for room shape. **Which side of a wall is outdoors is a property of the polygon's WINDING** (`polygonSignedArea`), not of where its middle happens to be. It used to flip the edge perpendicular by testing it against `polygonCentroid`, which averages the vertices: exact for a convex room, and on a T that average sits in the notch beside the stem while on a U it sits between the arms — outside the floor — so every wall whose midpoint lay on the far side of it came back reversed. Measured: 2 of the T's 8 walls and 3 of the U's. `offsetWall` translates the edge along this vector, so `delta > 0` — documented as "push out / bigger room" — shrank the room on those five walls and `wall-move.ts` carried the furniture inward with it. Invisible on a rectangle, which is where every test for it had been written; `tests/footprint.test.ts` now sweeps every wall of every preset and asserts a step along the normal leaves the polygon and a step against it does not. |
| `lib/wall-move.ts` + `lib/wall-actions.ts` | Moving a wall takes its furniture with it. The first is pure (who is attached, where they land); the second is the single action every wall-mover calls, spanning both stores. It is also where a refused wall move **says so**: it judges the prospective polygon against `lib/room-floor.ts` before asking the store, because `moveWall` returns 0 for every reason without distinguishing them, and it announces once per gesture rather than once per frame. **A room's size is not its shape**: the box bounds let a wall be pushed straight through another — a T's bar wall up through the north wall — because both sides stay in range while the floor folds over itself. `wallTravel` (`lib/footprint.ts`) is the shape half, read by this action for the sentence and by `moveWall` as a hard gate: no two walls that FACE each other closer than `WALL_MIN_M` (0.6 m, a walkable passage), sampled along the move so one big step cannot jump a wall clean through another and land clear. A wall's own length is not bounded (since 2026-11-19): a neighbour may shrink to nothing and come out the other side, which is how an L is dragged square. **Shaping beyond the presets** is three pure functions in the same file: `splitWall` cuts a wall in two (either tab's wall right-click menu, the wall Inspector's *Shape* section); `prepareWallMove` doubles a corner where the moved wall's neighbour runs in line with it, so dragging half a split wall grows a square step instead of slanting the other half; `tidyFootprint` takes out a wall a drag left with no length, at the end of the gesture (`endWallGesture`), never mid-drag, where renumbering would pull the wall out from under the pointer. Each returns a `Reshape` saying where every wall went (`map`) and what each new wall was made from (`from`), so wall colours (`remapWallRecord`) and the selected wall follow their walls. `joinWalls` undoes a split. It stops a move only when it makes a number WORSE, so a room saved before the rule can still be dragged out of trouble — and a room already folded is not judged until it is unfolded, since mending one passes a wall through zero length. That refusal was silent on all four surfaces for as long as this file existed — `moveWallCarrying` returned the applied delta and not one of its four call sites read it — and the plan's arrow-key nudge was worse than silent, announcing *"moved in. Room is now 3.0 by 2.4"* on a press that had moved nothing. |
| `lib/room-floor.ts` | **How small the room may get, given what is standing in it.** `furnitureFloor(parts, axis)` is the largest world-space extent any single piece needs along that axis — rotated, through `footExtentAlong`, so a round table needs its diameter rather than its bounding box (248.5 mm apart on a 1200 mm piece). **Every part counts**, and the filter that looks like it belongs here does not: `floorBlockers` drops rugs, wall-hung items and anything under 250 mm tall because it answers "what gets in a walker's way", while a 3 m rug needs 3 m of floor exactly as a 3 m sofa does. A NECESSARY condition, not a sufficient one — on an L or a T a piece can still fail to fit the bay it stands in, and that remainder is `clearance.ts`'s to report. `roomFloor(stop, current)` then clamps to the room's **current** side, which is the half that is easy to omit and invisible afterwards: a room can already be narrower than something in it, and an unclamped floor sits above the current width, so `NumberField` clamps the value up and one chevron silently grows the room while a wall drag outward is refused for still being under the piece. Two consumers, which is why it is a value: `RoomDimsEditor` → `applyRoomEdits` (a plain number per axis, so `dimension-ranges.ts` never learns about `ScenePart`) and `lib/wall-actions.ts`. `floorRefusal` is the shared sentence, and its `fits` flag is the difference between a true one and a false one — when the room already does not hold the piece the floor is pinned to the current side, so a phrasing built around the bound would announce that a 4 m sectional "needs 3 m". |
| `lib/announce.ts` | The studio's one-sentence live region, as a **channel** rather than a component: `announce()` plus the `ANNOUNCE_EVENT` its listener reads. It was three lines inside `KeyboardShortcuts.tsx` next to the `StudioAnnouncer` that renders it, which was fine while every caller was a component. It stopped being fine when a rule in `lib/` had something to say — nothing in `lib/` imports from `@/components` — and the alternatives were inverting that direction or handing a reason back to four call sites to render four ways, which is the `layout-rules.ts` scar. Dispatch here, rendering still there. |
| `lib/room-openings.ts` | **Where a room is entered, and where its light comes from.** Two rules over the footprint's own edges, and no per-preset constants: the door goes on the shortest **outer** wall that can hold one, set against a corner so the wall keeps one long usable run; the window faces the door, and a room over 18 m² gets a second on the *shorter* side wall, because the longest wall is the room's best furniture wall and glazing it costs the room its focal wall. Until this existed no preset had either, and the consequences were not cosmetic: `roomProfile.apertures` was empty, so `navigabilityCost` returned 0 by its own no-door guard and the solver's reachability pass was inert on every new room; `entranceComponents` returned null, so the report's `reach`, `cut-off`, `door` and `entry` rules never fired; the `desk ← window` relation was unreachable; and — the reason anyone noticed — **with no door, no wall had a reason to be the back wall**, so the seeder chose by arithmetic and the result read as arbitrary. |
| `lib/room-bays.ts` | **Where in the room there is actually room.** The footprint's maximal axis-aligned rectangles of real floor, largest first, plus each bay's sides (which of them are real walls, how deep the bay runs from each) and `splitBay` for putting two groups in one rectangle. Exact for rectilinear rooms — the candidate grid is the polygon's own vertex coordinates — and conservative for anything with a diagonal wall, since a candidate is only returned once it has been proved inside. This exists because arranging furniture against the polygon's *bounding box* furnished the quadrant an L / T / U cuts away: the starter scene put five of the L-shape's nine pieces outside the house. |
| `lib/layout-settle.ts` | The guarantee both scene paths end on: nothing outside the room, nothing inside anything else. Containment pushes a piece in by its own half-extent along the wall it overhangs (clamping the *centre* leaves a 2.2 m sofa half in the garden), then clashing pairs are separated smaller-piece-first using the room report's own clash bar, `tucksUnder` and rug exemptions. Cheap and deterministic on purpose — it runs on every room open, where the annealer has no business. It never resizes, never moves a wall-mounted piece, and when a room is genuinely too full it leaves the piece where it was for `clearance.ts` to report. |
| `lib/scene-spec.ts` — `approximateDims` | **What size a scanned piece is built at.** The shape's Library size, with the photo's width estimate allowed to nudge the width only (±25%, `APPROX_WIDTH_BAND`, or the shape's legal range if tighter); depth and height are the catalogue's, and a window, door or curtain is never narrower than its default. A generic box alone keeps its hint, clamped. The single place `buildSceneFromRoom` sizes a detection — see step 4 below and `CLAUDE.md` rule 2. |
| `lib/sighting-links.ts` | **One piece seen on two walls.** A link is the later row's `sameAs` (a uid, never an index); `handOver` gives a removed piece to its next sighting; `withSeenAt` writes `combinedFloorSpot` — the placement combined from the linked floor sightings — as `seenAt` beside `position`. Placement only, never a size. Described under *A second sighting starts unticked* below. |

### The detection pipeline, in order

The order is the design. `lib/detect-refine.ts` owns it — pure, no React — and it
used to be two lines inside the detect page, where nothing could test the one
decision it makes.

1. **Measure** — `geoRefine` runs the geometry engine over every detection and every
   manual box, replacing the AI's guessed position and size with values computed
   from the calibrated camera. (The *size* is a reading for placement, the judge and
   the merge below; the piece is no longer built at it — see step 4.) What comes back measured depends on the piece's own
   anchor: a floor or wall piece gets position, W and H; a **ceiling** piece gets
   **width only** (a fan seen from below projects as a disc, so its bbox holds a
   foreshortened diameter and no thickness); an uncalibrated slot gets nothing at
   all. Unmeasured means the function returns **its own input object**, so callers
   establish measurability by reference identity rather than by a flag nobody
   maintains. A wall row it refused — a piece seen past the end of the framed wall,
   on the return wall beside it — is then **located** by `geoLocate`: `locateOnWall`
   follows the box's line of sight to the wall it actually meets and gives the row a
   position and a heading, **never a size**, because the size was read against the
   wrong plane. It is a separate function rather than a fourth branch so the identity
   rule above still holds for `label-repair`; `geoPlace` is the two in order, and
   every path that turns a photo into rows calls it.
2. **Judge the word** — `lib/label-repair.ts` reads `clampDims` backwards. Forward,
   everywhere else: the detector said "bed", so clamp the size into a bed's range —
   the size is the suspect. Backwards, here: the camera measured 1400 × 2300 and no
   bed is that shape, so the WORD is the suspect. It only ever judges axes the anchor
   actually observed, because judging the AI's own number against the AI's own word
   proves nothing — they agree by construction. **It rewrites nothing**: it reports,
   and the review screen offers the better words as chips the user presses. Every
   candidate is re-measured under its own anchor first, since the same box that
   measures 480 × 360 as a hung painting measures 480 × 1680 as something standing
   on the floor.
3. **Merge** — `dedupeDetections`, and it runs **after** the measurement, not before.
   Deciding what EXISTS in the room on the model's guessed coordinates is rule 2
   violated one layer above where rule 2 is enforced. Both of its thresholds are now
   relative rather than absolute, each after deleting real furniture: same-photo
   duplicates go by bounding-box **IoU** (a fixed 12% of the image ate two bedside
   tables 0.55 m apart, whose boxes did not touch), and cross-photo duplicates go by
   a **per-category** merge distance (a flat 0.6 m collapsed four dining chairs to
   two). Which sighting of a pair **survives** is the second half of the merge:
   `refineDetections` tells `dedupeDetections` which rows the camera measured, and a
   measured sighting replaces a located one it merges with, in its place in the list.
   First-come was only safe while every row with a position had been measured — a
   located row arriving first ate the measurement, and the piece went into the room
   at its catalogue size.
   **A place the room's walls decided is not a place the photo gave**, and the
   cross-photo rule no longer treats it as one. The floor placer stops a piece at the
   wall it runs past, and a bound stops every piece that runs past it on the same line:
   two chairs one behind the other, read on a lens assumed narrower than it was, came
   out on one spot, and the merge deleted one. So each measured row carries its
   `distanceDoubt` — how far, on the floor, its bounds moved it from where the same
   reading lands with no wall in reach, and no limit for a piece the frame cut at its
   foot, whose near face was never in the picture — and two rows are one piece by place
   only when their distance plus both doubts is inside the tier. What the hard merge no
   longer takes across photos goes to the soft pass below, which starts it unticked with
   a reason: a duplicate the user unticks in one tap beats a real piece that never
   appears. Two rows of one photo it keeps apart stay two ticked rows, since that pass
   never compares them.
4. **Build** — `buildSceneFromRoom` clamps, snaps and settles. **A scanned piece is built
   at an APPROXIMATE size** (rule 2's decision of 2026-10-03): `approximateDims`
   (`lib/scene-spec.ts`) starts from the shape's Library size, lets the photo's width
   estimate nudge the WIDTH only (`APPROX_WIDTH_BAND`, ±25% of that, or the shape's legal
   range if tighter), and takes depth and height from the catalogue; a window, door or
   curtain is never narrower than its default. A generic box has no standard, so it alone
   keeps its hint, clamped. Scanned pieces take their model's default colour — photo
   colour reuse (`color-sample`, `color-reduce`, `Detection.color`) was deleted — and a
   colour the user chose in the studio still wins. The measured placement above is what
   survives: position, wall and yaw. It reads only the two
   axes a photograph can locate: `groundY` owns Y outright, and the placement gate
   used to test Y as well, so a fan the model put 3.2 m up in a 2.8 m room lost its
   perfectly good floor position too.

The AI's remaining contribution is a label, a category, a shape and, at most, a width
nudge — and the label is no longer taken on trust either.

**Whose answer is this, and is it worth ticking?** `lib/detect-confidence.ts`.
`Detection.conf` carries three unrelated scales — a class score off the ONNX head, a
number a language model wrote about its own answer, and a literal `1` meaning the
user drew the box — so `source` says which, and the review screen shows it. Auto-
confirming a row requires **independent corroboration**: the geometry must have
measured it and agreed with its word. A model's opinion of itself is not evidence
about itself.

**`lib/detection-record.ts`** is the one pair of functions converting to and from the
persisted form. One pair because there were two, written by hand at opposite ends of
the detect page, and they had drifted: the write carried the geometry pass and the
read did not, so the next press of the always-enabled Finish button wrote
`undefined` over all of it.

**Only kept pieces go into the room.** The review's tick is persisted as
`detectedObjects[].locked`, and from `ROOM_SCHEMA_VERSION` 2 that field means
**kept**: `buildSceneFromRoom` builds a row only when it is set. Before 2 it meant
"the user confirmed this one" while every row was built regardless, so a room with
two sightings of one bed got two beds whatever the user ticked — the screen asked a
question whose answer nothing read. `migrateRoom` marks every row of a pre-2 record
kept, which is exactly what those rooms rendered, and runs in `loadRoom` and in
`renameRoom` (a rename rewrites the record at the current version, so an unmigrated
rename would silently empty a legacy room). (Version 3 retires a shape — the pendant
became the flush ceiling light; see § Adding a shape, *Retiring a shape*. A write of the
record alone — a rename from the rooms list — stamps at most 2, because 3 also moves the
room's overrides and only opening the room does that.) Three details are
load-bearing and each has a test:

- the per-category counter advances **before** the skip, so a legacy ordinal id
  (`sofa-2`) names the same row whether or not an earlier one is dropped, and a
  user's moves — stored by id — stay on the piece they were made to;
- an all-unkept list opens an **empty** room, never the starter arrangement: the
  starter is for a room with no detections at all, and a user who left everything
  out has said something different from one who never scanned;
- an unkept row is not deleted. It stays on the list, so a wrong guess or a second
  sighting costs one tap to bring back.

The screen's internal names (`confirmed`, `toggleConfirm`, `shouldAutoConfirm`)
predate this and were left alone on purpose; what the user reads says **keep**.

**A second sighting starts unticked, and says whose it is.** The merge in step 3
only takes the pairs it is sure of — same word, centres inside a per-category
distance tuned so four dining chairs survive as four — and one bed photographed from
its foot and from its side fails both: the two estimates disagree by more than that
distance, and the detector may call it "bed" once and "double bed" the next time.
Every wall of a four-photo capture sees a big piece, so a bedroom came back with
five beds, all ticked. `lib/repeat-sightings.ts` is the **soft** half of the same
decision and deletes nothing. It asks what a person looking at the list asks —
*could these two rows be standing in the same spot?* — and answers with the index of
the row a sighting probably repeats. The review leaves that row unticked and asks
*Same bed as on Wall 1?* — **Same** links it (below), **Different** ticks it back — one tap, which is
the asymmetry the merge argues for: a real piece that never appears is worse than a
duplicate, so the duplicate is paid for once on the list rather than in the studio.
The rule is two facts about rooms, not about detectors:

- **two pieces cannot share floor.** Two same-kind footprints that share a quarter
  (`REPEAT_SHARE`) of the **smaller** one are one piece measured twice, however far
  apart their centres came out. Floor pieces are compared as the circle they could
  turn within, because a photo measures where a floor piece stands and never which
  way it faces: the foot view and the side view of one bed come back a quarter-turn
  apart and, as rectangles, share a sixth of their floor. A row the camera could not
  place is compared at `startingSpot` — the spot the room will actually build it —
  because a bed cut off by the bottom of the frame still becomes a bed;
- **within one photo, boxes that do not meet are two things.** The detector drew a
  gap between them, so twin beds against one wall stay twins whatever the
  measurement says. Boxes that DO meet can still be one piece, because every photo is
  read by more than one model and each draws its own box.

Which sighting is THE piece is ranked — the user's own box, then a row that would be
kept on its merits, then one the frame did not cut off, then the bigger box — and
kept-first is the load-bearing rung: rank by framing alone and a bed whose best view
was an unconfident one would end with every sighting unticked. The pass is greedy
with no chaining, so a bed in four photos is one bed and three repeats. `keptAtFirst`
is the one place the seeding decision is made, so the screen and the tests cannot
disagree about it.

**The person can link what the guess missed** (`lib/sighting-links.ts`). The review
list follows the wall tab — one wall's pieces beside that wall's photo, with **All
walls** for the check before Continue — and every row offers a link icon (*Same as…*), a
pick of kept pieces (same kind first, other walls first). A link is the later row's
`sameAs`, the uid of the row it repeats (never an index: a delete re-numbers indices),
kept one level deep so a bed on three walls is one row with two linked to it. A linked
row is unticked, so `buildSceneFromRoom` never builds it; unlinking ticks it back, and
undo covers both because the review history snapshots the rows. Removing the piece's
own row — unticking or deleting it — **hands the piece to its next sighting**
(`handOver`), which is kept in its place; the removed row is left unlinked rather than
pointed at the heir, so removing every sighting in turn takes the piece out instead of
handing it back.
**A linked row wears its piece's tick** (`pieceRow`): its own is always off, which read
as "this bed is not in your room" on every wall but the first, so the row, its tag on
the photo and its line (*"Same bed as on Wall 1 · kept"* / *"· left out"*) all show the
tick of the row it is linked to, and its model line names the model that row is built
as. Pressing that tick from the linked row switches the **piece** on or off, with no
hand-over — unticking the bed from another view of it means "no bed" — and the link
stays, so ticking any of its rows brings the same piece back. Deleting a row whose
piece is already left out hands its links on without ticking the heir.

A link adds **placement and nothing else** — the size stays the catalogue's (rule 2).
At Continue, `withSeenAt` writes each kept floor piece's combined spot as `seenAt`,
beside its own `position` rather than over it, so the readings survive and a second
Continue recombines the same numbers. `combinedFloorSpot` decides from a measurement
over 150 furnished rooms (printed by `tests/sighting-links.test.ts`): when any
sighting rode an **assumed** lens the mean of every sighting wins (1.2 m off → 0.8 m
at an ultrawide read as 66°); on **measured** lenses the first sighting is already
good and averaging in a frame-cut one made it worse (0.318 → 0.382 m at 106°), so
only uncut sightings count and fewer than two means no move. Floor pieces only: a
wall piece's place is read on an assumed plane and nothing measured that averaging
helps. `rescan.ts` includes `seenAt` in a row's `buildsAs`, so an arranged room
rebuilds the piece a new link moved.

**It is for every kind, not beds**, and three things stood between it and the rest of
a room, each measured over 150 generated furnished rooms (`tests/helpers/furnished-rooms.ts`,
held as literals in `tests/repeat-sightings.test.ts`):

- **the lens.** Most photos carry no focal length, so the lens is assumed — and a wrong
  lens moves a floor piece along its OWN photo's line of sight, so two sightings from
  two walls are pushed two different ways, a metre apart at an ultrawide. No tolerance
  absorbs that without merging a room's dining chairs. What the two sightings share is
  the phone, so a cross-photo pair is compared at **every lens a phone could have**
  (`SWEPT_HFOV_DEG`, 30–120° every 2°) and counts as one piece if ANY one lens puts both
  in the same place. A lens EXIF measured is held fixed — `pickLens` reports `measured`
  for EXIF only, never for a lens inferred from vanishing points — because a bound may
  falsify an assumption and never overrule a measurement. Where the detect screen spent
  the wall-floor line on the height (or on the lens, against an assumed 1.5 m), that
  height is one lens's answer, so each swept lens re-asks the line (`atLens`) and a lens
  that would need the camera below 0.8 m or above 2.2 m answers nothing;
- **the return wall**, which step 1's `geoLocate` answers: a wall piece seen past a
  corner used to have no position at all, so it had nothing to be compared with;
- **the side of the frame.** A floor box the side of its photo cut off is not the piece:
  `lateralSpan` reads the frame's edge as a corner, and a fridge in the corner of a 106°
  photo came back −79 mm wide. The placers now grow a cut side to the kind's typical
  width from the edge the photo saw (see *A box the edge of the photo cut*, below), and
  `reachedSolids` still walks the cut side past the frame to every width the kind's
  catalogue range could hold, comparing the pair at each — the growth gives the row a
  typical piece's place, and the walk asks about the longer ones.

Together they take the repeats left ticked, at an ultrawide read as the assumed 66°, from
247 to 5 (106°) and 455 to 21 (120°). The price is 16 real pieces across the table's five
readings started unticked — each with its reason, one tap from back — and none on a lens
EXIF measured. It sees more rows than it did: until the hard merge stopped deciding pairs
on a place a bound gave (step 3, above), it deleted 3.7–4.2% of an ultrawide room's pieces
outright under a wrong lens, nearly all dining chairs, before this pass ever saw them
(§ 46.3), and one of twin beds in a corner (§ 46.1). Those pieces have rows now, and most
start unticked here, so a person gets them back with one tap. Two of the 91 the table
used to lose that way are still gone, and they are one curtain read on two lenses: a narrow
lens presses every offset along a wall toward the middle, and its twin came within a
curtain's merge distance, which no bound had any part in. What it does not reach is filed
in `docs/what-is-still-open.md` § 46: the first of those twin beds still starts unticked
(§ 46.1), and a box cut at the BOTTOM of its photo is not walked, because doing so bought
little and walking both edges is a grid that did not finish (§ 46.2).

### A box the edge of the photo cut

The frame's edge is not an edge of the piece. A detector draws round what it can see, so a
wardrobe running off the left of the picture comes back as the part of a wardrobe that is in
it — and every size taken off that box was the part, read as the whole. Photographed the way
people photograph a room, with the phone tipped up to get the ceiling in, that is most of the
floor pieces in the picture, and it is where *"mostly too small"* came from.

First the box is cut to the photo (`clipToFrame`, `lib/photo-geometry.ts`). A model's box
can run past the frame, since it regresses where the piece is rather than where the picture
ends, and what lies outside the frame was never seen. The on-device detector used to set the
near edge to the frame and keep the size, which moves the FAR edge by the overrun, and the far
edge is the row the placers measure from: a floor piece's foot, a ceiling disc's far rim. The
cloud rows were not cut at all, so a cut box's top row sat outside the picture where the
ceiling solve reads it as the frame's edge. Both sources now go through the one helper
(`detectionBox` in `lib/local-detect.ts`, `cloudRows` in `lib/detect-prompt.ts`), which takes
off each side only what lay outside, so a box the frame did not cut comes back exactly as it
went in, and a sliver is judged on the part that is in the picture (§ 49.15).

So a cut axis is a **lower bound**, and the placers treat it as one (`frameCuts` and
`cutAxes` in `lib/photo-geometry.ts`, a box within 1% of the frame being cut):

- **a cut side** keeps the edge the photo DID see — a real edge of the piece — and grows away
  from it, toward the cut, to at least the kind's typical width (`PieceFootprint.whole`, the
  catalogue's default, set by `geoRefine`). Never past the end of the framed wall: a piece
  can carry on past the photo, not past the corner of the room. Cut on both sides, the photo
  saw neither end, so it grows evenly and slides back inside the wall if that took it past
  one, keeping the span it saw either way. A typical piece SMALLER than what was seen is no
  bound at all, because a bound may falsify a guess and never a measurement;
- **a cut height** grows the same way — a cut top upward, never through the ceiling, and a
  wall piece cut at the bottom downward, never through the floor. The ceiling is the room's
  `height`, which all three placers take beside the polygon now, required rather than
  optional so that no caller can leave it out. A ceiling lower than what the photo saw
  bounds nothing: it stops the growth, and the seen part stays;
- **a floor piece cut at the bottom** has no measured distance at all: the last row of pixels
  is the photo's, not the piece's foot, so the ray through it bounds the near face from
  beyond. The tighter bound is the piece's back on the plaster, so it stands as far back as
  the evidence lets it and is sized there — on the same footing as a wall piece, a plane
  assumed rather than a distance seen.

Two readers follow the placers. Which placer a row went through is one function's answer,
`measuredPlane` (`lib/detect-refine.ts`) — the anchor, except that a curtain on a ceiling
track is still read on its wall — and the refine pass, the judge and the repeat-sighting
matcher all ask it rather than re-deriving it. `judgeLabel` (`lib/label-repair.ts`) no longer judges a word
on a cut axis both ways — grown to a typical size, it would pass every word that asked, the catalogue
judging the catalogue — and reports the axes it skipped as `cut`. It judges one on its HIGH
side alone (§ 49.5): the typical size a cut axis grows to is inside the band, so a reading
past a word's top can only be the part the photo saw, and a piece is at least that big. That
reading accuses the word and is the verdict's `atLeast`. The scan screen no longer
prints it as a size (see below). Not a ceiling piece's width, below, and not on a piece its placer
read at a distance the photo did not show — a floor piece cut at its foot, asked of the
placer's own `ReadBounds` rather than of the box — whose whole axes are judged both ways at
that reading (D8) and whose cut ones not at all, since what the photo saw from an assumed
distance bounds nothing from below. The repairs it offers are held to the same rule each
under its OWN anchor, never the wrong word's: a wall word reads a cut foot at the wall's
distance, and asking a wardrobe to fit that reading ruled the right word out. A ceiling piece is never
grown, but any edge of the frame on it takes its one axis all the same: the placer reads its
distance on the box's centre row, and a cut moves that row off the disc's centre. A cut at the
TOP, the usual one, is now read from the three edges the photo saw instead and comes out right
(§ 49.13), but it falls back on the centre row wherever no disc draws the box, and the verdict
cannot tell which it got, so it is still not judged; a row cut on every axis it
could judge is `unmeasured`, so it starts unticked. A rename still offers the word the person
typed when the photo measured nothing of it — flagged `unmeasured`, ranked last — because refusing it would hide the one word they asked for, while
the judge's own strict repairs never reach it. The scan screen used to say so on the row, with *Runs past the edge of the photo, so its
width is an estimate* and a *Measured about 1.27 × 0.27 m* sentence. Both are gone: a
scanned piece is built at an approximate catalogue size (`approximateDims`, rule 2's
decision of 2026-10-03), so the screen says "typical size" and prints no measurement to
qualify. A row the judge doubts starts unticked with *Size doesn’t fit a …. Tick to keep.*, with no
number in it. It says SIZE rather than "does not look
like" because the field test of four real rooms (88 doubted rows) found about a third were
wrong words and two thirds correctly named pieces read at the wrong size, the photos having
been taken from doorways and low down rather than the room's centre at chest height. The cut and bounded reasoning below still
decides the placement and the verdict. A piece cut only at its FOOT was seen whole across
and to its top, but its distance is the wall's rather than its own: it is read at the far end
of where it could stand, its back on the plaster at its kind's typical depth. **It is judged at
that reading, and that is the user's call (D8, § 49.10).** Its back on the wall is the
assumption the placer makes, and taking it as evidence catches the wrong words a photo cut at
the foot otherwise lets through; the price is a correctly named piece that stands nearer the
room, called the wrong size and left unticked, one tap from kept. Measured in
`tests/label-repair.test.ts`, against judging each axis only on the side its reading could
speak for: on 39 box pieces tipped level or up it catches 439 of 597 wrong words where that
caught 309, and flags 6 of the 39 correct ones, every one 800 mm off its wall; tipped down,
120 of 160 against 84, and 5 of 11 flagged; and round pieces pay most, 324 of 490 against 289
for 12 of 28 flagged, because a round piece's far end is its own diameter off the wall and a
standing fan's typical size sits on its band's edges. The placer still says which way each
axis could be wrong (`GeoPlacement.bounds`, `lib/photo-geometry.ts`, which `geoMeasure`
carries out beside the row), and the verdict names the axes it read at an assumed distance
(`bounded`). A round piece read with the lens tipped
DOWN claims no limit at all. Its solve read each side on the box's top row, and its residual
crossed the bound, by 35 mm at 20°; a limit the truth falls outside is worse than none. Each
side is read at the end where its column is extreme in the photo now, and not one row of that
fixture crosses, but the exception stays until a measurement of its own retires it (§ 49.9).
So it is judged like the rest, and its verdict names the axis it read at an assumed distance
(`bounded`, from `AT_ASSUMED_DISTANCE`). It went without that for a commit, handed the
bounds of a piece seen whole.

**Measured by `tests/scan-tilted-room.test.ts`**, a scan shaped like the one that was
reported — four landscape photos from the middle of a 5.0 × 4.6 m bedroom, tilted up 8–20°,
the floor line out of three of four, the room size skipped — through the real pipeline, with
each unknown put right in turn and the table printed on every green run. With the camera and
room known, the frame edge was the whole of the remaining error: 7 of 14 pieces more than
10% short before this, **0** after, mean width error 19% → 10%. As the app reads that scan
today — room skipped, camera guessed — it is 10 short → 6, and the price is paid in the other
direction: 4 over → 7, mean width error 24% → 32%, because the skipped room's walls end half a
metre past the real ones and a 900 mm garment rack read as a wardrobe grows toward a 2 m one
until they stop it. That is the room-size question and not the frame's, and it is filed as
§ 49 with the rest of what that table found.

**`tests/detect-pipeline.test.ts`** regression-tests the whole chain over one
synthetic room whose contents are known, from analytic ground truth — boxes are
projected through a test-side camera model, so there is no renderer in CI. With a
perfect detector, nine of its ten pieces come back at **0.0000 m** and **0 mm**, so
anything not in its allowance table is a defect rather than noise. It cannot test the
projection itself (both directions share a camera model, and
`tests/photo-geometry.test.ts`'s hand-computed cases own that), and it is not a
detector score — it assumes a perfect detector and asks what our code does with a
perfect answer.

### The checker and the solver are held to each other

`clearance.ts` and `layout-score.ts` both restate `layout-rules.ts` — one as findings
a user reads, one as costs an annealer descends. The docs and the code have said for
a while that they must agree; nothing checked it, and the disagreement had already
shipped once ("Suggest" parked a bed across a doorway and Room check reported the
doorway as blocked). Neither module was wrong on its own terms, which is why no test
of either one could have caught it.

`tests/layout-conformance.test.ts` tests the relation instead. For each rule it holds
a pair of layouts over the same pieces, differing only in placement, and asserts five
things: the checker flags the rule in one, is quiet in the other, the solver's cost
**for the term implementing that same rule** is strictly higher in the flagged one,
that same term is **exactly zero** on the layout the checker is happy with, and the
total prefers the clean one. The per-term half is the point — comparing totals would
pass on a layout that is merely worse for unrelated reasons and would not prove the
two modules agree about *which* rule broke.

The zero half is the direction the first version left out, and it cost 40 units. It
held the solver to the checker — no arrangement the solver finishes with may still be
one the report calls broken — but never the checker to the solver, so the solver was
free to police rules the report does not have. It did: it charged *every* obstacle
pair for a walkway against a route that widens to 900 mm in a large room, while the
report only ever counts **bulky** pairs at a fixed 600 mm. Three dining chairs 400 mm
apart around their own table therefore cost the solver `walkway 40.4` on a room
`analyzeRoom` reported nothing about — so pressing Suggest flung the dining set across
the floor and the toast said it had *"widened the walkways"*. Both halves of the rule
now live in `layout-rules` (`formsRoute`, and `WALK_MIN` as the single bar), and the
fixture that exercises it carries a laid table whose chairs are identical in both
layouts, so the case fails if that sharing is ever undone.

The second half is a drift guard. Every issue family `clearance.ts` can emit is read
out of its source and must appear in one classification table as either priced (with
the cost term) or deliberately unpriced (with the reason). Three are legitimately
unpriced and stay that way: `tall` is a fact about a piece's size and the solver has
no field a dimension could travel in; `crowding` is a property of the whole room that
no rearrangement fixes; `reach` / `cut-off` / `turning` are connectivity, priced by
`navigabilityCost` over the finalists rather than per proposal. **Adding a check with
no cost is allowed. Adding one silently is not** — a new finding fails the test until
someone classifies it, which is what happened to `outside` the moment it was added and
is the gate working rather than an obstacle to it.

**The one place the two disagree on purpose is a rug's overhang**, and the same file
holds it as a decision rather than letting it read as a gap: the report forgives a rug
everything but its centre, because a rug somebody put under a sofa or up to the skirting
is doing its job; the search forgives a rug the overhang it was left with
(`LayoutModel.overhang`) **on the spot it was left, and nowhere else**, because an idea
is a place nobody chose (§ H.6.1). So an answer either leaves a rug exactly where the
user left it or lays it wholly inside the walls. The two agree about every rug the user
placed — Fix all leaves a dragged rug over the skirting where it is, and a pinned one
does not stop Ideas — and differ only about where the search may take one. "Nowhere
else" is the load-bearing half: the allowance is one number, how far and not through
which wall, and forgiven wherever the centre stayed on the plan it was spent — Fix all
took a 5 × 4 m rug from 430 mm over one wall to ~400 mm through the next. A rug whose
centre is off the plan is forgiven nothing, which is what gives **Try a fix** the whole
measure to work with. Because the one spot that costs such a rug nothing is where it
stands, and an anneal ends near that spot rather than on it, the solver sends a rug home
when its answer would leave it through a wall anywhere else (`overhangsOffItsSpot`) —
without that, a rug laid wall to wall, or bigger than the room, turned every Ideas press
into a refusal. Which rugs are forgiven is one predicate, `forgivesOverhang`, read by
the report and the search alike. The set the search keeps inside the walls is `containedBySearch`
(`lib/layout-rules.ts`) — every obstacle and a floor rug — and it is also the set whose
containment finding gets **Try a fix**, so for a piece on the floor a finding is fixable
exactly when the cost term can see it. The rule underneath is *fixable when rearranging
can clear it*, and the two part company at a rider (below): the term sees it, and its
finding is still `outside-immovable`, because it is forgiven on the spot it was left and
nothing the search moves clears a fault that spot already had. It was `isObstacle` on
both sides until then, which is why a rug off the plan was filed `outside-immovable` with
no button, and why Ideas could leave one 788 mm through a wall. A piece standing ON another — a chair on a sofa's backrest, a lamp
on a tray on a desk — is held too, and priced where the carry will put it rather than at
its own placement: `LayoutModel.carry` is one plan, read by the containment pass and by
`carryRiders`, walked from the bottom support of each stack. At the support's own spot
a rider is priced at its own pose exactly, so a chair the user left over the skirting is
forgiven there the way a rug is, and nowhere else. Before the plan, a sofa slid flush to
a wall swung its backrest chair 65–90 mm through the plaster on every Fix all that moved
it, and Room check could only report it afterwards, as *Sticks out of the room* with no
**Try a fix** (§ H.6.2). A link the carry does not move — locked by the user, or held by
the search itself — is a support in its own right: what stands on a locked tray stays on
the tray when the desk under it goes, in the price and in the carry alike. Only `outside`
prices a rider this way; `overlap`, `door` and `navigation` do not see it as an obstacle,
and `access` prices a rider's own zones at the search's guess for it, blocked by its own
support — a known leak, filed open in § H.6.2.

One note for anyone extending it: the table is the *only* place a rule's cost term is
named. An earlier draft let each fixture carry its own copy too, and pointing the door
rule at a taste weight left every assertion green — the same duplication-that-drifts
the file exists to police, reproduced inside it.

### Circulation is a field, not a list of pairs

Comparing furniture two at a time answers "is there a gap between these" and
nothing else. It cannot see a walkway pinched between a sofa and a **wall**,
because a wall is not a part; and it cannot see that every individual gap passes
while the room is still severed in two, because being able to walk somewhere is a
property of the whole floor.

`lib/clearance-field.ts` rasterises the footprint at 5 cm, marks the cells
furniture stands on, and runs Felzenszwalb & Huttenlocher's exact squared
Euclidean distance transform over the rest — O(cells), two 1D lower-envelope
passes, no iteration count to tune. It is extended to carry the **index of the
winning source**, so each free cell knows not only how far away the nearest
obstacle is but which one it is. One raster then answers four questions:

| Question | Read from the field |
|---|---|
| Walkway width, including against a wall | the two cells straddling the medial axis between two owners |
| Can you reach this piece from the door? | is any walkable cell around it in the door's connected component |
| Wheelchair turning space | 2 × the largest value anywhere reachable (1500 mm) |
| Crowding | free-cell share — the old metric, now a by-product |

**Every reading is quantised, and the rules are written knowing it.** A cell
centre is up to half a cell from the surface it measures, so `gapTolerance`
publishes the error bound (1.5 cells, pinned by a test over random rotations) and
a finding is raised only when the *whole* ± band sits on the wrong side of the
threshold. Under-reporting a gap would invent warnings, which is the one failure
mode this panel cannot afford.

Two deliberate silences: gaps against a wall are measured but **not** reported as
tight walkways, because "the sofa is 40 cm off the wall" is usually a description
of the room rather than a fault — a wall gap that matters is one that pinches the
only route, and that surfaces as reachability instead. And reachability says
nothing at all when the room has no door, since which side someone arrives from
is then unknowable.

The 2D plan draws the same raster as outlines (`lib/field-contour.ts`: marching
squares over the cells, simplified, every corner rounded by a fixed radius), so it
stays SVG that reads the design tokens rather than a canvas needing its own palette,
and a diagonal edge of floor reads as a line rather than as 5 cm stair-steps. The
cells are untouched — the outline is a drawing of them, never an input to anything.
Floor cut off from the door is a warm hatch over `--warn-tint`; each piece's own
clearance (`accessZones`) is a rounded halo fading out from the piece. It used to approximate the walkway rule by inflating
each bulky piece by half of 600 mm, with the threshold and category list copied
out of `clearance.ts` and a comment asking that they be kept in step.

### The calibration ladder

`calForPhoto` (`lib/photo-geometry.ts`) resolves one `CameraCal` per photo, from what the
detect screen's `buildCals` read out of it, and `calsForRoom` then reconciles the set
(below). The wall-floor line
ties focal length, camera height and tilt together in **one** equation, so it can
solve for exactly one unknown — which one depends on what the photo already told
us:

| What the photo carries | Floor line solves for | Notes |
|---|---|---|
| EXIF focal length | **camera height** | The lens is known, so the 1.5 m guess (±17% on everything) becomes a measurement. |
| its own perspective | **camera height** | `lib/vanishing-point.ts` reads the lens out of the geometry — see below. |
| nothing | **focal length** | The original path, at the assumed 1.5 m. Still correct, no longer the only one. Its height is never replaced by the room's shared one: the line ties it to the lens it solved. |
| neither, or no floor line | — | A typical phone lens: 66° across the photo's **long** side, so ~52° across an upright 4:3 photo. It is the sensor's field, not the frame's — read upright as 66° across, a wall piece came back a third too big (§ 49.1). |

**A line is spent on a low height only where the floor could be in the picture.**
`findFloorLine` always returns the strongest low edge, and on a 1x lens a level phone
at chest height 2–3 m from a wall does not show the wall's foot — so the edge is a
sofa top or headboard, and the height fitted from it is knee height. `calForPhoto`
refuses a fit below 1.2 m (`STANDING_MIN_HEIGHT`) when the junction would sit below the
frame for a standing camera on that lens and tilt. A fit at or above 1.2 m is kept
either way: there the floor really can be in frame (a 1.2 m camera on an 80° lens sees
it at 0.977), and the geometry cannot tell that photo from furniture, so it is the
HEIGHT that decides. Field test (four real rooms, true heights read off the source
panoramas): four of the five fits the first, height-blind version refused were furniture
at 0.84–1.05 m against 1.4–1.5 m; the fifth was a camera genuinely held low, which costs
the lounge (~0.9 m) its fit — the price of the rule, written down rather than hidden.

**The four photos are one camera — when they agree.** `calsForRoom` runs the ladder per
photo, then looks for the largest group of fitted heights within 20% of each other. Only
if that group has two or more members AND is a majority of the fits does the room have a
height: its median goes to the photos that measured none (instead of the 1.5 m guess) and
replaces a fit outside the group. Otherwise nothing is shared — the seaview suite fitted
1.46 and 1.01 (a sofa top), and the median of the two, 1.24, was a height nobody held.
A height the phone gave is never replaced nor counted, and a lens-less photo that solved
its lens from its own line is left alone. The person stands in one spot and turns; their
hands do not change height between walls.

**The middle rung is for photos that arrive with nothing.** A room is a box: three
families of parallel lines, mutually perpendicular. With the principal point at
the image centre, two vanishing points in perpendicular directions give the focal
length in closed form (`k² = −1/(X₁X₂ + Y₁Y₂)` in the tangent space this module
already uses), and the vertical one gives the tilt. `lib/vanishing-point.ts` finds
the segments with a cut-down LSD — gradient, grow regions of like-oriented pixels,
take each region's principal axis — then chooses the orthogonal PAIR by how well
the whole frame it implies explains the whole image.

That last part is load-bearing and was learned the hard way. Picking the strongest
vanishing point, then the strongest of what remains, is unstable: a hypothesis
straddling two families scores well, consumes segments from both, and a pixel and
a half of noise flipped a synthetic room from 75° to 21°. Scoring the pair by its
own support is no better, because straddling is exactly what earns support.
Scoring by frame coverage — two directions fix the third by cross product, and a
real box has segments along all three — is stable across 0 to 5 px of noise.

**Coverage is also the gate.** At four resolutions every correct answer explained
100% of the segments and the single wrong one explained 47%, so a frame that
leaves half the straight lines in a photograph unaccounted for is refused. The
other bound is resolution: 1600 px recovers 78.0° against a truth of 78°, 1200 px
gives 77.8°, and 800 px is correctly refused because the edge fragments are too
short for their angles to mean anything. `normalizePhoto` caps the long edge at
1600, so real input lands where this was measured.

Tilt is never solved for from the floor line — one equation cannot give two
unknowns. It comes from `lib/device-tilt.ts` at capture time, or from the
vanishing points, or not at all; a measured device tilt outranks an inferred one. Camera height is no
longer asked for: the capture screen has no field for it and `useSettings.camHeightM` is deleted (an
old saved value is dropped on load). The rig assumes `CAM_HEIGHT` (1.5 m); a capture whose stored
`pose.heightM` came from an older version keeps it. Only when a lens is known does the detect screen
fit the real height to the wall-floor line (`calForPhoto`), and a height the photos agree on is
shared with the ones that measured none (`calsForRoom`); with no lens the same line solves the focal
length at the assumed 1.5 m.

**The fourth assumption is the unmeasured one, and it has now been priced.** The rig's
header names four: camera at the room centre, at a known height, level, and **framing one
wall straight-on**. Three of those are asked for or solved; the fourth is assumed and
nothing checks it. `tests/off-square-cost.test.ts` measures what it costs, changing nothing
in `lib/` — it projects the known room through an off-square camera and hands the boxes to
today's placers. Two results, both filed in `docs/what-is-still-open.md` § 42:

- **±4° of differential off-square framing is enough to turn one piece of furniture into
  two.** That is where duplicated detections come from. A *uniform* bias — the same angle
  on every wall — never splits a cross-slot object at any angle to 20°, because it moves
  both sightings the same way and they still agree; only per-shot variation separates them.
  The nightstand pair, which was the case to fear because a merge there deletes a real
  piece silently, keeps its gap to within 6 mm across the whole sweep — both nightstands
  sit in one photo, so an off-square camera carries them together.
- **A larger error was found on the way, it is not about yaw at all, and it is now
  FIXED.** `placeFloorObject` backprojected the bbox bottom edge, which for a real 3D box
  is the corner nearest the lens rather than the centre plane — so a floor piece was
  measured about half its own depth too close, and a square-footprint piece read far too
  wide because its silhouette is its diagonal. At a **perfectly square** camera: the sofa
  was out by 0.4250 m (exactly half its 850 mm depth) and the lamp read 78.7% too wide.
  Invisible to the whole suite because every fixture was a **depthless card**, so the
  placer was exactly right about the thing it was being given.
  See § A floor piece is a solid below for what replaced it.
- **"Wall and ceiling pieces are untouched, which is the other half of the diagnosis" was
  published here and it was a tautology.** `wallCorners` in the fixture took no depth
  parameter, so `realDepth: true` could not move a wall piece at all, and the assertion
  that wall anchors were exact to nine decimals could not fail — the same depthless-fixture
  defect the measurement had just been written to expose, reproduced one anchor over in the
  same commit. The ceiling fan was exempted from the yaw sweep outright, on the stated
  grounds that a yaw about the vertical leaves it alone in the axis that matters; that was
  false too, since `placeCeilingObject` derives the lateral position from `tanX` at the
  box's own horizontal centre.
  Measured once the fixture could express either: **wall pieces are affected but by one to
  two orders less** — TV 21 mm and 3.5%, curtain 23 mm and 3.4%, painting 5 mm and 1.6% —
  because the camera is at the room centre and the piece is off to one side, so its depth
  does show in the silhouette. **The fan moves with yaw and by more than anything else at
  the wide end:** 0.1136 m at 0° (its own disc-tangent allowance), 0.4100 m at 10°,
  0.7940 m at 20°, the last nearly twice the sofa's half-depth error. So the conclusion
  that survives is the ORDERING — floor-standing furniture is where the error worth acting
  on lives — and not the claim that anything is exempt. The position figures for the sweep
  itself were also optimistic on three counts, all fixed: two same-labelled pieces could
  match the same refined row, boxes that had left the frame were counted and then measured
  anyway, and the "median" column was the upper middle.

The first is **closed with evidence** rather than fixed — see § 42.2. The report-only form
(measure how far off-square a shot is, tell the person, offer a retake, with nothing
downstream reading it) does not touch rule 2's boundary at all, so it was built and measured.
The angle comes back exact from ideal segments — six decimals, 0° to 35° — and is unusable
from detected ones: on a wall fixture at three resolutions the same 100° lens reports 23.5°,
97.8° and no answer, with `coverage` 0.96 on the one that is 76° wrong. A square-on wall
capture is the degenerate case for vanishing points, which is a second and independent reason
for the prohibition. Reverted; the measurement is in `tests/vanishing-point.test.ts` and
prints on every green run.

### A piece of furniture is a SOLID, and that is what the placers invert

The second is fixed, and it took the whole model rather than a nudge to the position,
because every other term rode the same wrong distance.

**The one fact it rests on:** a floor point's image row is a function of its forward
distance ALONE. The lens rotates about its own right axis, so `tanX` is untouched by tilt
and two floor points at the same distance share a row to twelve digits. So the lowest row
in a silhouette is the closest ground contact the piece has — its near face — and never its
centre. Three closed forms follow, no iteration:

- **Forward** — `near + depth/2`.
- **Height** — the topmost row is the near top edge when the piece's top is ABOVE the lens
  and the far one when it is below, and the sign of the top ray says which. Reading it
  always at the near face is why a nightstand came back ~130 mm too tall while a wardrobe
  came out right: a height error nobody had measured, because the printed baseline had no
  height column. It has one now.
- **Width and lateral offset** — each silhouette edge is a corner of the box, and which
  corner is decided by the tilt-rotated forward distance `forwardAtHeight`, which depends on
  the corner's HEIGHT as well as its face. That is the term that made a `tests/photo-geometry.test.ts`
  tolerance necessary — 60 mm of position and 90 mm of width on a tilted card, under a
  stated reason ("nothing can recover that from a bbox alone") that was a claim rather than
  a fact. Both are exact now, at four tilts instead of two.

**A ROUND footprint inverts differently, and owes the catalogue nothing.** A cylinder's
silhouette is its pair of tangent lines, not the projection of its bounding square, so a box
inverse infers corners that are not on the object and comes back ~55% NARROW — worse than
the error being fixed. The tangent form solves it in closed form instead, and a circle's
depth IS its width, so the diameter is measured rather than assumed. That is the good half of
the ordering: the two pieces that were worst on width, a floor lamp at +81% and a plant at
+54%, are the two the fix does not have to trust a default for.

**Where the depth comes from, and why it is not the detector's.** `defaultDepthFor(category,
shape)` — code-owned, narrowed to the shape's own range. `depthM` moves the decoded
*position*, so a depth the AI guessed would be an AI-decided placement, which is exactly what
rule 2 exists to prevent. `geoRefine` writes the same number into `dimMM[1]`, so a floor
piece is DRAWN with the depth it was placed by and its near face lands where the photograph
put it; a hint kept for the render beside a default used for the maths would leave the two
disagreeing by half their difference, on the one axis the photo did measure. (A scanned
piece's depth is the catalogue's at build time too, via `approximateDims`, so the two stay
the same number.)

### …and so is a wall piece, which was the same fix one anchor over

`placeWallObject` assumed the piece *lay on* the wall plane, so it put the piece's CENTRE on
the plaster — where its **back** goes. Its body is therefore a little nearer the lens than the
placer thought, every angular measurement was read at the wrong plane, and everything came
back large.

**The three figures previously recorded here understated it by an order of magnitude**, and
for the third time in this thread the reason was the fixture: all three wall pieces in the
truth table are 30–80 mm deep. The catalogue's wall shapes go to 220 mm (`ac-unit`) and
200 mm (`window`, which gets there by the `other` category's 600 mm hitting its shape's
clamp), and at that depth:

| piece | width, before | height, before |
|---|---|---|
| painting, 30 mm | +1.8% level, +4.9% at 12° | +7 mm |
| TV, 60 mm | +4.1% level, +9.1% at 12° | +19 mm |
| curtain, 80 mm | +3.3% level, +15.5% at 12° | +63 mm |
| **air conditioner, 220 mm** | **+21.7% level, +27.8% at 12°** | **+91 mm** |

The last row is more than a sizing error: 280 + 91 = 371 mm against `ac-unit`'s own 250–350
band, so `judgeLabel` marked a correctly identified air conditioner **suspect** and the detect
screen offered to repair the word. A truth-table row for it is what makes the assertion mean
anything, and it went in with the fix.

The model is the floor one with the depth axis pinned differently — the back is on the plaster
at a distance the room already gives, rather than the near face being measured from a bottom
row — so `lateralSpan` is now shared by both placers rather than copied. Same
above-or-below-the-lens test decides which face each row came from.

**One thing to know before reading the position it returns.** The wall-normal coordinate does
not reach the rendered scene: `wallAffinity` is `must-wall` for every wall anchor, and that
branch calls `snapToWall` unconditionally, which recomputes x/z as
`wall + inward normal × (depth/2 + gap)` and discards the placer's answer; `groundY` overwrites
the height on the line before. **So the scene was already putting a wall piece's back on the
plaster, by a downstream correction rather than by the geometry being right.** What this fix
changes for the user is the SIZE. The position is returned honestly anyway, because
`dedupeDetections` and the in-room gate read the raw value, and because a placer whose answer
needs a correction downstream to be right is how the next reader is misled.

**What is left, measured rather than described.** In the known room every piece is now within
a millimetre except the fan and the three whose real depth differs from the default:

| what | how much | why |
|---|---|---|
| the ceiling fan | 0.1136 m | its own documented allowance — a disc spanning a range of distances, read at one row. The LARGEST error at zero yaw |
| the sofa | exactly 0.0500 m | half the gap between its real 850 mm depth and the catalogue's 950 |
| the TV and the painting | 11 mm and 5 mm | the same gap on a wall piece (80 against 60, 40 against 30), plus the small lateral term that rides it. Pinned as a RATIO to half the gap — measured 1.000 to 1.130 — rather than as three figures to re-fit |

Seven of the eleven pieces have no depth gap at all and every one of them is exact — including
both round pieces, which owe the catalogue nothing, and the deep air conditioner. A fourth row
used to read *a round footprint under tilt, +6% of width at 5° and +13% at 12°*: a vertical
side's image column changes with the row, and the solve read both sides on the box's top row.
Each side is read at the end where its column is extreme now, so a round piece the photo shows
whole is exact where it is pinned: 3.6 m out at 5° to 20° up and down on the ultrawide, and
1 to 1.5 m out at 25° to 45° down on the 66°, 106° and 120° lenses. The second grid is the one
the first version failed, iterating the height when it could be solved in one division
(§ 49.9). Those two percentages came from a box running past the frame, which no photo draws
(§ 49.16).

**Two clamps now, against two different walls, and keeping them apart is not tidiness.** The
near face is measured, so it is bounded by the plaster — that is the clamp this function
always had, and it earns its keep on the lens, pulling an assumed-narrow decode back and
re-deriving the width with it. The centre is measurement plus assumption, so it gets its own
bound: the piece's back may reach the wall and no further. Folding the depth into the first
instead is the obvious one-liner and it shrank a MEASURED 2.0 m sofa to 1.925 m — an
assumption corrupting an observation. Caught by measuring, not by reasoning.

**And the fixture had to move first, which is the part worth carrying forward.** A 1e-9
baseline that holds because the fixture cannot express the defect is the same thing as an
assertion that cannot fail. `tests/helpers/project.ts` projects solids now — eight corners
for a box footprint, tangent rim samples for a round one, and a wall piece's body extending
inward from the plaster — and the exactness that remains is a statement about the placer. The
printed table is the record, and it carries a height column too, because height was one of
the three things riding the wrong distance and there was no column for it to appear in.

**The harness also had to learn one convention**, which is worth knowing before reading its
numbers: a wall piece's truth `x`/`z` is its MOUNT, and a placer returns its body CENTRE.
`truthCentre` converts, once, beside the convention it converts — comparing the two directly
reports half the piece's depth as error (110 mm on the air conditioner), which looks exactly
like a regression and invites a fix in the wrong file.

Which term the assumed values hurt is not uniform, and it is worth knowing before
tuning any of this: for a **floor-standing** piece the lens cancels out of the size
(distance scales as 1/k, angular size as k) and only its *position* moves; for a
**wall-mounted** piece the distance is pinned to the wall, so the lens error lands
directly on the measured size — and conversely the camera height cancels out of
its W and H. See `tests/photo-geometry.test.ts`, which pins both.

### …and the plane it is inverted against has to be the RIGHT plane

Both of those placers ASSUME a surface rather than measuring it — the framed wall, or the
slab — and until 2026-09-09 neither checked the answer against the room. The decoded
lateral offset is a test of the assumption: an answer past the framed wall's own ends says
the ray left the room and the plane was the wrong plane, which makes every number taken off
it fabricated rather than slightly off.

**Those ends come from the FOOTPRINT, and the first version read `wallSpan` instead.** This
paragraph asserted that the room's lateral extent from a camera *is* `wallSpan` — true only
of a rectangle centred on the lens. `wallSpan` reads the bounding box, so one wall drag
separates them: pull a 6 × 6 room's east wall out a metre and the north wall runs
x ∈ [−3, +4] while ±half still says ±3.5. Measured, a correctly decoded 700 × 500 print at
x = 3.52 — wholly in the room, wholly in frame — was **refused**, which is worse than the
fabrication the gate exists to catch. It reads `wallFrame` now, and because that returns
`wallDistance` and `±wallSpan/2` bit-for-bit on a centred room the change is a verified
no-op on every fixture here: the `detect-pipeline` baseline table is byte-identical.

That half stayed open for one commit and is now closed. `wallFrame.distance` and the
assumed `wallDistance` disagreed only when the framed wall itself was dragged, and then the
plane was wrong too, so even an honest bound would have refused correct measurements: the
gate **went inert** there rather than refuse on an input it could not check — *a bound may
falsify an assumption only where the assumption's own inputs are trustworthy*. § 44 removed
the untrustworthy input rather than the rule. See **The ±half pair, retired** below; the
gate's condition now compares the frame with itself, so it speaks in every room.

**It is not an exotic case.** On an ultrawide every ordinary room has picture beyond the
ends of the wall being photographed, and what is out there is the return wall. The exposure
condition is `span < 2·tan(hFOV/2) · distance` over `wallFrame`'s two answers, which at
106° is `< 2.654 × distance` — and a square room sits at 2.0, so a square room always is. At the 66°
default the factor is 1.299 and it is not, so this is a hazard of the lens being *known*.

Measured, with both fixtures wholly inside the frame — and **printed by
`tests/photo-geometry.test.ts` on every green run**, which is the correction that matters
here: the figures this section first carried (960 × 711, 769 mm) came from a scratch script
that re-implemented the placer instead of calling it, and were quoted in four more files
before anyone regenerated them. In the 6 × 4 room the tests use: a 700 × 500 print on the
north wall, centre 800 mm from the north-east corner, seen in the east photo, decodes
**764 mm past the east wall's end at 893 × 803 — +28% wide and +61% tall**, the height being
the larger error and the one no version of this paragraph mentioned. And a 300 mm vent high
on the same wall, read as a ceiling piece, **passed the ceiling placer's existing gate** at
2.56 m of a 3.0 m bound while sitting 571 mm outside the room, and came back 386 mm wide.
That gate bounded the wall-normal axis only and its docstring read as though it covered both, which is the failure this document keeps naming: not a missing
check, a check whose prose certifies the hole beside it.

`onFramedSurface` refuses both. **Refused rather than clamped**, because clamping leaves the
piece a metre from the truth *and* keeps a size read off the wrong plane; and refusal is not
deletion — `geoRefine` hands the detection back unchanged, so the piece still reaches the
scene (and `geoLocate` then hangs it on the wall its line of sight really meets, with no size
of its own — step 1 of the pipeline above), and `label-repair` reads that same object identity as "unmeasurable", which WITHDRAWS
a verdict rather than accusing. (For the print that verdict had been `ok`: `painting`'s band
is 150–2400 × 150–1800, so a fabricated 893 × 803 fits it comfortably and was given a false
clean bill. The row that was genuinely accused is the vent, at 386 mm against `fan`'s floor.)

**What size it arrives at** is the catalogue's, give or take a width nudge, on every path now.
This section used to say a refused *cloud* detection was drawn at the AI's clamped `dimMM`
(`buildSceneFromRoom` preferred the hint and reached `cfg.dim` only with no hint at all).
That is gone: `approximateDims` takes depth and height from the catalogue and lets the hint
move the width only, within ±25%, so a refusal no longer leaves a guessed size standing.
The one exception is a generic box, which keeps its clamped hint.

It tests the CENTRE, not the extent: the wholly-off-the-wall variant accepts a 1400 mm
curtain on the return wall as **1815 × 942**.

**`placeFloorObject` is deliberately exempt**, and that is the shape of the rule rather than
an omission: it MEASURES its distance, so its lateral is an observation, and a bound may
falsify an assumption but not overrule a measurement. The exemption is held by a property
rather than an assertion — adding the gate there is a mutant that survives — namely that a
floor lateral is first-order invariant to the assumed lens, distance ∝ 1/k against tangent
∝ k, with a ~2.8% residual from the catalogue depth, which is the one term that does not
scale.

**It is only as good as the lens, and BOTH directions are measured now** — every document
here used to name only the harmless one. A wall piece's decoded offset is *exactly*
proportional to `cal.k`: `placeWallObject` pins its distance to the wall, and `lateralSpan`'s
multipliers are room-derived, so there is none of the cancellation `placeFloorObject` enjoys.
The refusal threshold therefore moves as `1/r`, where `r` is the ratio of the believed `k` to
the true one. Measured (`tests/photo-geometry.test.ts` prints it on every green run — the
largest fraction of the half-span still accepted):

| the shot was | read as | k ratio | last accepted | size already wrong by |
|---|---|---|---|---|
| 100° | 106° | 1.114 | 0.85 of the half-span | +11% |
| 90° | 106° | 1.327 | 0.75 | +32% |
| 80° | 106° | 1.582 | 0.60 | +58% |
| 66° | 106° | 2.043 | 0.45 | +104% |
| 106° | 66° | 0.489 | **1.00** — never refuses | −51% |

So an **under-read** lens never refuses anything: it pulls every offset inward, which hides a
fabrication where nothing can see it (the same print read at 66° instead of 106° lands 2.27 m
out, comfortably inside a 3.0 m half-span) but cannot touch a real piece. That is the safe
half, and the only half this document used to state. An **over-read** lens refuses further in
the wider the error — 66° mistaken for 106° costs the outer half of every wall.

**What makes that defensible is the last column**, and it is an argument the commit could not
make until it looked: the same `r` has already inflated the piece's *size*, because width
comes off the same tangents at the same pinned distance. A piece refused at 0.45 of the wall
would have been decoded 104% too wide. So the over-read case discards a measurement that was
already worthless, and the trade is not "a correct answer for a cautious one" — which is what
a bound overruling a measurement would be, and what the floor exemption above exists to
prevent.

**And what it does NOT do**, because the first draft of its docblock claimed otherwise
before anyone measured: it does not remove a duplicate row. Two sightings of one print go in
and two come out, before and after. The mechanism is fixture-dependent, and the honest
version says so: a detection with no position of its own cannot be compared by
`dedupeDetections`, so it survives — but the cloud prompt asks for `position` as well, and a
refused row that has one *is* compared, so the count can move there. What changes in both
cases is that the second row is unmeasured rather than mis-measured; the row count was never
this gate's to move.

**Corrected 2026-09-28, and the paragraph above is left standing because it was true of the
code it measured.** The gate still moves no count — but the refused row is no longer left
without a position. `geoLocate` puts it where its line of sight meets the north wall, 58 mm
from the measured sighting against `painting`'s 0.35 m, so `dedupeDetections` compares the
pair and they are **one row**, and the measured one survives in either photo order.
`tests/detect-refine.test.ts` holds both orders under *a refused placement*.

---

## 5. The decoration studio

### Selection & transforms — `Pickable.tsx`, `Draggable.tsx`
- Click to select, drag to move, a ring to rotate, dots to stretch. The modes are
  **W** move, **R** rotate, **S** scale, armed on the 3D tab only
  (`KeyboardShortcuts.tsx`); **Q** and **E** orbit the camera (`CameraRig.tsx`) and are
  not gizmo keys. The **number pad** is the camera's too, in Blender's layout
  (`lib/numpad-nav.ts`): 4/6 swing, 8/2 raise and lower, +/− zoom, 1/3/7 front, side and
  top, 9 the opposite side, 0 the corner, dot flies to the selection. It is read by
  `e.code`, so Num Lock changes nothing — in particular the dot, which arrives as
  `Delete` with the lock off, never removes a piece on the 3D tab (`isDeleteKey`, asked by the
  shortcut and by the Catalog's rows). Flights run by the clock and go round the
  room, not through it (`easeOffset`, `lib/camera-orbit.ts`). Naming them here because "Maya-style modes" was all this said, and
  `Draggable.tsx`'s own header filled the gap with "W=move E=rotate R=scale", which is
  wrong and was believed.
  - **Move has no handles: the piece is the handle.** The translate gizmo's arrows and
    planes were clutter over the thing you were trying to see, and a plain drag already
    did everything they did. A piece that hangs on a wall (`followsPointerUp` in
    `lib/physics.ts` — a wall rider whose anchor is not `wall-floor`, so a door is out)
    is dragged across its OWN wall's vertical plane instead of the floor
    (`lib/wall-drag.ts`), and the height the pointer asks for rides into
    `resolvePlacement` as `rawY`, bottom edge on the grid like the Inspector's mount
    height. A set with company is dragged on the floor as before, so it is never pulled
    apart vertically. **It changes walls by pointing**: when the pointer is on another
    wall's inner face, more than `WALL_SWITCH_M` (0.15 m) off the current wall's line,
    the target is laid on THAT wall (`wallDragTarget`), and `resolvePlacement`'s wall
    snap turns the piece to face the room from it. Its own plane could round a corner
    and never reach the wall across the room. The margin is what stops a piece held at
    a corner from flipping walls every frame; the floor and ceiling ask for no switch;
    an outer face never counts, so from the dollhouse view it is the wall you can see —
    and a pointer that passes through the piece's own cut-away wall on the way is
    pointing at that wall, not at the one it reaches next. A lone piece only — a set stays on its wall (`Convoy.leadEdge`).
  - **Rotate is one ring**, drei's `TransformControls` with only the Y axis shown.
  - **Scale is three dots** (`StretchHandles.tsx`, arithmetic in `lib/stretch.ts`),
    one on each face it moves: width, depth, height. Pulling one moves THAT face and
    the opposite face stays where it stands — the old scale gizmo had nine controls on
    the pivot and grew from the centre. Each dot sits on the camera's side of the
    piece, except a wall piece's depth dot (always the front) and a ceiling piece's
    height dot (underneath). Dots are a constant size on screen, larger with a
    coarse pointer (44 px hit target). The stretch resolves with snap off, as a turn
    does, so the fixed face does not step; a pull into a wall rests at the last size
    that fitted rather than being refused.
- **A Library piece dragged over the 3D room shows a ghost** (`DropGhost.tsx`): the real
  geometry, translucent, standing where `planPiece` (`lib/add-piece.ts`, the drop's own
  computation) would put it, and in the refusal colour with the reason beside the pointer
  when the drop would be refused. The camera views are one pill — Corner, Front, Top
  (`ViewGizmo.tsx`) — and the 3D canvas stays mounted across the 2D/3D tabs
  (`RoomHost.tsx`, `lib/room-host.ts`) rather than rebuilding on each switch.
- Snap: `off` / `fine` **1 cm · 15°** / `coarse` **5 cm · 45°** — `snapSteps` in
  `lib/drag-resolve.ts`, which is the only home for those four numbers. This line read
  "2.5°" and "7.5°" for both angles; nothing derives them and nothing checked.
- Wall-mounted parts (TV, mirror, painting, AC, curtain) snap flush to the
  nearest wall on commit. New parts snap to the floor; small tabletop-prone items
  seek a supporting surface.
- **Double-click to open** drawers / doors (nightstand drawers slide, wardrobe
  doors swing per bay).
- **The three mouse buttons are spoken for, and each means one thing**
  (`CameraRig.tsx`, `SceneContextMenu.tsx`). Left selects and drags. **Space +
  left-drag pans** — the gesture every 3D tool shares — which freed the right
  button, and **right-click now opens a menu**: the piece under the cursor gets
  the actions that were otherwise a trip to the Inspector or an undiscovered
  single-key shortcut, empty floor gets the whole-scene ones. One of them is
  **Change the model…**, the Inspector's own button under the Inspector's own name:
  the swap lives in `lib/swap-model.ts` and its picker is mounted once per room tab
  (`SwapModelHost`, opened by `useStudio.swapPartId`), so two triggers share one
  dialog and one set of re-grounding rules. The caller passes the
  piece in rather than the menu finding it, which is why one component serves both
  surfaces without knowing anything about either. This paragraph used to add "both
  surfaces already keep `hoveredPartId` current"; **they did not** — nothing in the
  2D plan ever wrote it, so a right-click there opened the *room's* menu on top of a
  piece, or offered the actions of whatever had last been hovered in 3D. The plan
  writes hover now (geometrically, through `lib/plan-hit`), which is also what gives
  it a hover outline and the shared `HoverCard` it never showed. A right-drag on a
  3D view with no menu behind it reads as broken, so do not hand the button back to
  the camera.
- **A wall has its own menu, in both tabs** — paint it (*Paint this wall…* opens the
  panel holding its colour on every layout — `showDetails` opens the docked rail and
  raises the phone / tablet Details sheet, which never read the rail's flag), put a window or door where it was pressed, push it out
  or pull it in 10 cm, split it there or join it to a neighbour in line. A wall used
  to answer a right-click with the room's menu in 3D, and in the plan a wall piece
  drawn on the line (the TV) took the press. **Which surface a 3D press SEES** is
  `firstSurface` (`lib/pick-through.ts`): the first hit that is a drawn mesh, not a
  helper, not hidden, not colour-less — `hits[0]` is the shadow-only ceiling on
  every dollhouse press. The wall's index comes from the hit POINT through
  `nearestWall` (`lib/footprint.ts`), never the mesh's own number, because
  `wallSegments` skips degenerate edges. **In the plan, plaster vs piece** is
  `wallUnderPress` (`lib/menu-target.ts`): bare floor in the band is the wall's; over a
  wall piece the room side is the piece's and the far side the wall's (the plan draws
  a TV straddling the line, so no width "on the plaster" separates them, and a draft
  that tried handed the TV's body to the wall); a floor or ceiling piece keeps its
  press. A wall piece's own menu offers **The wall behind it…**, so each is one row
  from the other. And **the right button never starts a plan drag** — it did, on
  walls and pieces both, and on a platform that raises `contextmenu` on the press it
  left a wall drag un-ended and hover frozen, so the next right-click on a TV opened
  the wall's menu. Pieces also gained **Keep where it is** (Ideas' lock, under Ideas'
  own words) and the room menu **Change the floor…**.
- **Alt-click chooses between pieces that overlap on screen** — the one question a
  click cannot answer, since only the frontmost handler runs. It selects the
  topmost, and opens a **third** kind of menu listing everything under the pointer
  (`pick` in `SceneContextMenu.tsx`); Alt-clicking the same spot again steps down
  through the stack instead of reopening the list, and Shift-Alt takes the chosen
  piece into the selection rather than replacing it. This is Blender's gesture,
  including the Shift-Alt half. Candidates come from `e.intersections` in 3D
  (mapped back to pieces by `lib/pick-through.ts`, which drops the shell, the wall
  planes, gizmo arcs, guides and light helpers) and from `lib/plan-hit.ts` in the
  plan. Both cycle through the SAME function, so the two views cannot disagree
  about what "next" means. Alt was free for this only because the plan's Alt-drag
  page-rotation was retired in the same pass — stepped rotation on `[` / `]` and
  the toolbar is what a measured drawing wants anyway.
- **The picker has a second door**, because nobody guesses a modifier: the
  right-click menu grows a **"Select what's here (n)"** row whenever the surface
  can say what else is under the cursor. It is also the only route on a touch
  screen, which has no modifier keys at all.
- **What is drawn while you point** — `Highlight.tsx` renders a translucent
  **base** under the piece (`lib/selection-base.ts`): a rounded slab a margin past
  its footprint on the floor, a plate between it and the plaster for a wall piece,
  one against the slab for a ceiling piece — each `BASE_LIFT` (2 mm) off its surface
  and, behind a wall or ceiling piece, never thicker than the piece, so no face of
  it shares a plane with the piece's back or shows through its front (a base ON the
  plaster striped a selected TV seen through its cut-away wall). Frosted paper with an amber rim on hover
  and a moss rim when selected or carried; **light red** (`SCENE.invalid`)
  when the spot it is being carried to will not take it — the one state that tints
  the slab, because `--danger` sits a step from `--accent` and a terracotta slab
  turning red was a change of shade nobody read as "no". Depth-tested, so it never
  draws through a wall. `DragTag.tsx` floats the live size over a carried piece and,
  on a refusal, names the member that will not fit. **The 3D view draws no gap or
  alignment lines** — they read as streaks across the floor once the base was
  there to say what is moving; the 2D plan keeps them, where a line is a
  dimension. Both size themselves from the part's **base `dimMM`** and let the
  group's runtime scale multiply them, exactly as the geometry is scaled (the
  base undoes that scale, so a stretched piece does not stand on a thickened slab).
  Both read `lib/drag-live.ts`, **not** `useStudio`: a per-frame drag position in
  the main store re-renders the entire part tree, so the high-frequency channel is
  deliberately separate and only these few light consumers subscribe. `<Line>`
  keys its geometry on the `points` identity, so those arrays are memoised — an
  inline literal rebuilt and re-uploaded nine LineGeometries every drag tick.

### Walls — `RoomShell.tsx`, `WallHandles.tsx`
- Click a wall (3D or 2D plan) to select it — mutually exclusive with part
  selection (`useStudio.selectedWall`). Shows a Wall panel in the Inspector, which
  carries the walls' finish (one for the room) beside the wall's own colour.
- **The floor is selectable the same way** (3D only): a still click on it sets
  `useStudio.selectedFloor` and the Inspector shows the Floor panel — the same
  `FloorFinishEditor` the rail's Floor section holds. Its finish used to live only in
  that shut section. The four selections (part, multi, wall, floor) are exclusive by
  construction and ride undo together (`lib/history.ts`). A click on the floor or a
  wall must be STILL (`STILL_PX`, 2 px from press to release): R3F hands an object its
  click whenever the press began and ended on it, so without the gate every orbit that
  started and ended on the floor would open its panel. A click on the floor therefore
  no longer deselects a piece into the empty panel — Esc, Done, or a click beyond the
  room does.
- **Paint**: per-wall swatch / hex, or **Apply to all walls**. Stored per
  footprint-edge index in `room.wallColors`.
- **Move / resize**: drag the selected wall's handle (3D) or edge (plan). The 3D
  handle is a knob sitting on the wall's TOP edge, at its middle: halfway up the
  face it stood inside any wardrobe or bookcase against that wall, and a knob you
  cannot see is a wall you cannot move. Only
  the selected wall moves — its edge translates along its outward normal
  (`footprint.offsetWall`), adjacent walls stretch, opposite wall stays. The
  footprint polygon becomes the source of truth; `width`/`depth` are re-derived
  from its bounds. Custom footprints persist on `RoomData.footprint`.
- **What the wall carries**: anything mounted **in** it (window, door, TV, mirror)
  or standing **against** it travels with it, by the same delta along the same
  normal. "Against" means nearer the plaster than a walkway (`WALL_CARRY_REACH`
  = `WALK_MIN` in `layout-rules.ts`): a gap nobody can walk through is the
  piece's breathing room, not floor. It was 120 mm, and the starter rooms stand a
  plant, a floor lamp, an armchair and a sofa 200–345 mm off their walls, so a
  fresh room's wall left them behind. **A claimed piece brings its company** —
  the rest of its group (`groupId`) and whatever rests on it (`parentIds`), the
  same two relations a drag carries — closed to a fixed point; a resting piece is
  never claimed on its own, and a group member riding a PARALLEL wall stays on
  it. Containment is judged per set: one member that cannot follow keeps the whole
  set where it is. `lib/wall-move.ts` decides who is attached and where they
  land; `lib/wall-actions.ts` is the **only**
  entry point — all four movers (3D handle, plan handle, plan arrow keys,
  Inspector nudge) go through `moveWallCarrying`, and the positions it writes are
  `useStudio` overrides, because those are the layer that wins. Attachment is
  resolved **once per gesture**, never per frame. Pieces on the *adjacent* walls
  do not move: those edges stretch, they do not travel. A carried piece that
  would end up outside the room is left where it is and reported by
  `clearance.ts` — never resized, never shoved. Left where it last FITTED, that is,
  and from there it is in the wall's way like anything else: the push treats it as
  parked and the wall stops when it reaches it. It used to be left behind silently
  while the wall walked on through it — a rug 200 mm off the TV wall of an L, which
  pushed furniture stopped and a carried rug did not.
- **What a wall coming in meets, it pushes** (`pushedByWall`, `lib/wall-move.ts`):
  a piece the wall or a carried piece reaches, sharing its height and its stretch of
  wall, is pushed ahead of it, and so is whatever that piece meets — a set whole, with
  what rests on it. A rug is pushed by the wall and slid over by furniture. A piece on
  a side wall slides along its wall; one on any other wall cannot move. A piece from
  your photo is pushed like any other — `ScenePart.locked` means "detected", and the
  user's own Lock guards against the arranger only. Two pieces that already overlap
  along the push, a chair tucked under its table, push each other from where they
  stand rather than one being driven deeper into the other. A piece already through a
  wall may keep what it overhangs and may not add to it. A drag stops the wall where
  the first piece runs out of room, and the refusal names it (`pushRefusal` in
  `lib/wall-actions.ts`); a typed resize cannot stop part-way, so it pushes each set
  as far as that set has room (`partial`) and `clearance.ts` reports the rest. A drag
  resolves the push from pointer-down, so drawing the wall back out in the same
  gesture puts a pushed piece back — and one that never had a position override does
  not keep one. Any other move of the wall ends that gesture.

### Multi-select & grouping — `SelectionHeader.tsx`, `PartTree.tsx`
- Shift-click adds to `selection: string[]`. "Group N" assigns a shared
  `groupId`; clicking any grouped part selects the whole group. **Both a selection
  and a merged group move as one on translate** (rotate/scale-as-one is roadmap),
  through `lib/drag-convoy.ts` — see §"Who travels" below. "Ungroup" clears it.
  **Suggest and Ideas move a merged group as one too** — turned, slid and squared
  whole, never taken apart (§ H.6.5 of `docs/what-is-still-open.md`); a relation
  group, such as a sofa and its coffee table, is still free to be rearranged.

  **The user-facing verb is "Group", the internal concept is still `merged`.** That
  is deliberate, not a half-finished rename. The screen already called the RESULT a
  `Group · N` and its undo `Ungroup`, while the button that made one said "Merge" —
  so the app taught three words for one thing and a user reported it. The strings
  changed (`SelectionHeader`, `SceneContextMenu`, the two `PartTree` row labels and
  its group-header name, `StudioHelp`); `groupId`, `groupParts` and the "merged set"
  vocabulary in `lib/drag-convoy.ts` did not, because those name a relationship the
  convoy code reasons about rather than a word shown to anyone. Renaming them would
  be a large diff through the one module this repo has the most scars in.
- **A merged set is drawn as one in the rail** (`lib/part-rows.ts` → `PartTree`).
  It was invisible there: three merged chairs looked exactly like three loose
  ones, and the only tell was watching them move together — which is what made
  the behaviour so hard to report in the first place. The members now sit under a
  `Group · N` header row that folds (Left/Right, or the chevron), with an indent
  and a ├/└ connector. The header is an `option` like every other row, because a
  listbox may own nothing else, and it is genuinely selectable: pressing it takes
  the whole group — the gesture the 3D canvas performs on any click, and the one
  the rail previously had no way to reach. `aria-expanded` rides the **chevron**
  and not the row, since ARIA 1.2 dropped it from `role="option"`; that is what
  `IconButton`'s `expanded` prop exists for.
- **Selecting one member is what the rail adds**, and it is close to the reason
  the rail exists at all: the canvas expands a click to the whole group before a
  drag ever starts, so the list is the only surface that can reach inside one.
  And the selection is what a drag then carries: `planConvoy` has **no** closure
  over `groupId`, so acting on a single member acts on that member. It used to
  close over the group here, which meant the rail could select one chair and the
  drag would quietly take all three — two gestures, two meanings. Where "merged"
  lives now is `selectionForPick`, so a *click* still takes the whole set and only
  the case the layer tree made reachable behaves differently.
- **A group action means the group in the ROOM, not the members a search is
  showing.** `row.ids` is the visible members — right for drawing the header and
  for a range, wrong for anything that acts on the set — and every group-wide
  action goes through one `groupMemberIds` now. It did not, and the asymmetry was
  written out correctly for *ungroup* one handler above and then not applied to the
  destructive twin: with a search leaving one chair visible, a button labelled
  "Remove these 3 pieces" and titled "Remove the whole group" deleted one and left
  the other two merged to each other. Ctrl-click's duplicate had the same gap, and
  pressing a filtered header selected a single piece and then rendered itself
  unselected, because `groupSelected` is measured against the room.
- **A group is atomic in a range.** Unioning the span's own `ids` was asymmetric
  and visibly so: with rows `sofa, [Group×3, c1, c2, c3, lamp`, sweeping sofa→c1
  took four pieces because the header dragged in the members past the end of the
  range, while sweeping lamp→c3 took two. Same gesture, same two rows swept,
  different arity. Touching a group at either end now takes all of it.
- Navigation, range selection and the roving tabindex all read **rows** rather
  than parts. A range unions each row's `ids`, which is what makes a folded group
  behave like the one row it looks like (its members are not rows, so nothing
  else would pick them up) while an unfolded one contributes nothing extra. The
  tab stop prefers a fully-selected group's header over any one member, measured
  against the room rather than the visible rows — otherwise a search showing one
  of three would leave the header reading unselected directly above a member
  reading selected.
- A **press keeps** a selection that already contains the piece, so the drag has
  something to carry; a **click** (a press that never moved) collapses it to that
  one piece. Both surfaces, both directions. The plan collapsed on the press and
  the 3D tab collapsed on the DOM click that ends every drag, which is why a
  multi-piece drag looked impossible in one tab and self-undoing in the other.

### Recolour — `Inspector.tsx`
- One **Colour** section (thirteen named swatches in two rows of seven, the mixer taking
  the last cell, so a custom colour is the fourteenth; the names are what a screen
  reader announces). A Style theme (`lib/themes.ts`) recolours the room's pieces in one
  tap, and that now includes pieces built from a photo; a colour the user sets on a piece
  still wins. There is no sheen
  control. A Finish row (Auto / Matte / Satin / Polished / Metal) used to sit inside
  it and was removed in review because it changed nothing a person could see. A
  room saved with one still loads; the value is ignored, and a room file does not
  write it out.
- A **Finish** section beside it, and it is NOT that row back. It offers only what the
  piece draws — **Wood** (Natural / Painted / Lacquered) and **Fabric** (Linen / Velvet /
  Bouclé) — and every option changes what the surface LOOKS like: painted wood loses the
  grain's colour and keeps a faint relief, lacquer is a mirror-sharp highlight, velvet
  drops the weave for a crushed pile and a tight edge sheen, bouclé is deep loops.
  `tests/finish-visibility.test.ts` holds each one to ×3 against its default on tone,
  relief, gloss or sheen, prints the table every run, and shows the deleted Satin step
  failing the same bar. Which pieces get which control is `WOOD_SHAPES` /
  `FABRIC_SHAPES` (`lib/part-finish.ts`), derived by walking every renderer and
  asserted equal in both directions (`tests/part-finish.test.tsx`), so a frame, a lamp
  shade or the clothes on a rack count and nothing gets a control that does nothing.
  **A trim is not a finish:** a surface is offered only where it is at least
  `FINISH_MIN_SHARE` (10%) of the piece's outer area at its Library size. A sofa's,
  armchair's and ottoman's wood is their legs — 1–2% — so they offer Fabric only, and
  the legs keep their stock wood (`finishesFor` filters at render time too, so an old
  record's wood finish on a sofa draws nothing). The least-wood piece still offered is
  a picture frame at 24%, and the test holds the line inside that gap and prints the
  measured shares every run.
  Applied through one context (`components/three/part-finish.tsx`) read by `Box`, the
  instanced sets and `FinishMaterial`, so no renderer can be missed. The fields are
  `woodFinish` / `fabricFinish`, never `finish`, so the old row's value stays dead.

### Scanned pieces are approximate — decided 2026-10-03

The product owner overrode the earlier promise that a scanned piece is *measured*.
Photo-derived sizes were often wrong — windows with a protruding depth, curtains
tiny — and a measurement the user cannot trust is worse than an honest typical size.

- **Size** — `approximateDims(category, shape, hint?)` in `lib/scene-spec.ts`, called by
  `buildSceneFromRoom` and nowhere else. Start at the Library's size for the shape
  (`PART_LIBRARY`, else `CATEGORY_DEFAULTS`). The hint (`Detection.dimMM`, whether from
  `geoRefine` or a cloud detector) may move the **width only**, within ±25% of that
  or the shape's legal range (`dimension-ranges.ts`), whichever is tighter. **Depth and
  height are always the catalogue's.** Window, door and curtain widths may only widen,
  never go below the default. A round piece whose default is as deep as wide stays round.
  A generic `box` / `cylinder` / `plane` — what an unrecognised object becomes — has no
  catalogue size, so it keeps its hint clamped into its category's range. Examples: a
  wild 3.5 m sofa estimate builds at the Library sofa's width plus at most a quarter,
  at its 0.85 m depth; a 190 mm-deep window reading builds 60 mm deep; a 350 mm curtain
  builds 1600 × 80 × 2200; no hint builds the Library size.
- **Position** is unchanged: `lib/photo-geometry.ts` / `lib/detect-refine.ts` still place
  pieces, and `geoRefine` still writes a `dimMM` — it now only feeds the width nudge.
- **Colour** — photo colour reuse was **removed**: `lib/color-sample.ts`,
  `lib/color-reduce.ts`, the detect screen's fill, `Detection.color`, the cloud prompt's
  `color` field and `sameButColor`/`acceptCandidate` (which existed only to carry it). A
  scanned piece takes `defaultBodyColor(category, shape)` like one added from the Library.
  The 3D scene does not pass `ScenePart.locked` to the geometry (`Room.tsx`), so the "from
  photo" aubergine tint no longer repaints every scanned piece one colour; the badge and plan
  outline still mark where a piece came from. A saved detection or scene file that still carries a `color` is read and ignored. A
  colour the user sets in the studio lives on the part / override map and wins.
- **Screen** — the detect screen says "typical size" and no longer shows the "Measured X.
  Category range is Y" accusation, the "runs past the edge" size note or `measuredPhrase`
  (deleted); `judgeLabels` still feeds auto-keep and repeat detection.

### Wall colours read out of the photos — removed 2026-10-02

The Room section's **"Use my photos' colours"** button, which sampled each wall's colour
from its capture, was removed at the user's call, with `lib/wall-sample.ts`,
`lib/wall-colors.ts` and `wallColumnsAtHeight`, which nothing else read. Wall colours are
set by hand or by a Style palette. The geometry it used (`wallRowAtHeight`, `wallFrame`)
stays: the scan's own placers read it.

### The ±half pair, retired

`wallDistance` and `wallSpan` were one convention with two halves — `depth/2` / `width/2`
and `width` / `depth` — and **five sites measured from them**: `calibrateFromFloorLine`,
`heightFromFloorLine` and all three placers. That is the ±width/2 pattern `moveWall`
warns each of its consumers against, in the docblock of the function that creates the
off-centre case: *"the room becomes off-centre; width/depth are re-derived from the new
bounding box and every downstream consumer reads footprint bounds (not ±width/2)."*

**It was reachable, and by an ordinary route.** `offsetWall` translates two vertices and
copies the rest, `moveWall` stores that polygon raw, and nothing anywhere recentres a
footprint. `RoomSync` persists it; the Room rail offers **Re-scan** unconditionally, and
`RoomSync` deliberately declines to pin the scene of a reshaped room that still has
photos so that re-scan keeps working. Drag a wall, press Re-scan, and an off-centre
polygon reaches every one of the five.

**What it cost, measured by calling the functions** — a 700 × 500 print on a 6 × 6 room's
north wall dragged out to 4.0 m, where the bounding box says 3.5. Printed by
`tests/photo-geometry.test.ts` on every green run:

| configuration | width | height | pos.x | distance |
|---|---|---|---|---|
| shipped · `k` from bbox, plane from bbox | 699 | 499 | 0.799 | 3.485 |
| half · `k` from bbox, plane from polygon | 800 (+14.3%) | 571 | 0.914 | 3.985 |
| half · `k` from polygon, plane from bbox | 611 (−12.7%) | 437 | 0.700 | 3.485 |
| **§ 44 · both from the polygon** | **700** | **500** | **0.800** | **3.985** |
| EXIF · `k` KNOWN, plane from bbox | 611 (−12.7%) | 437 | 0.700 | 3.485 |
| EXIF + § 44 · `k` known, plane from polygon | 700 | 500 | 0.800 | 3.985 |

Two findings there are worth more than the fix. **The error CANCELLED on the floor-line
path**, because `k` is solved as `∝ 1/d` from the same assumed distance the placers then
multiply back by — so the sizes were already right while the distance was 500 mm out, and
that is why nothing caught this for as long as it existed. A cancellation is a trap and
not a reprieve: **migrating either half alone breaks it**, by +14% one way and −13% the
other, which is why all five moved in one commit. And on the EXIF or vanishing-point path
there was never a cancellation to lose, `k` being known independently, so there every wall
piece was simply 13% wrong — that is the case a user actually had. `heightFromFloorLine`
had no cancellation available either and solved a 1.5 m camera as **1.3125 m**.

**Three roles, three answers to "what if the polygon cannot say".** `wallFrame` refuses a
polygon under three points, one with a non-finite vertex, or one the lens does not stand
inside, and the right response is not one rule:

| role | sites | no frame → |
|---|---|---|
| **premise** — the plane or distance being solved from | both floor-line solvers, `placeWallObject` | `null`. There is no honest substitute for a plane; the bounding box *was* the substitute |
| **gate** — a bound on an assumption located elsewhere | `placeCeilingObject`'s forward gate, `onFramedSurface` | inert. The slab's plane comes from `room.height`, which no footprint can move |
| **clamp** — a bound on a measurement | `placeFloorObject`'s two | inert, while the 0.3 m arithmetic guard stays. *A bound may falsify an assumption and may never overrule a measurement* |

The five signatures take a `Footprint` rather than a room, so a bounding box is
**unpassable** rather than merely unread, and `wallDistance` is deleted — its
deletability being what proves no sixth site was left behind. The `detect-pipeline` and
`off-square-cost` baselines are byte-identical across the change, which is the proof it
was a no-op on every centred room.

### …and the box around a room that is not one

§ 44 left `wallFrame` reading the polygon's **bounds**, which fixed the off-centre
rectangle — a wall drag plus Re-scan — and left an L, T or U measured to the box around
it. That is closed now, and it was bigger than the case before it.

`wallFrame` names a wall rather than a bound: of the walls whose INNER face is turned
toward this slot's camera and which reach the image's centre column, the nearest, provided
nothing stands between it and the lens. Measured at the dimensions the layout picker ships
— reachability is one press, since *"Start with photos"* is offered for
whichever preset is selected — and printed on every green run:

| preset · slot | box said | the wall is | a 700 × 500 print read |
|---|---|---|---|
| `t` 5.5 × 4.7 · e/w | 2.750 m | **1.210 m** (the stem) | **1614 × 1153 mm, +130.6%** |
| `l` 6 × 4.7 · e | 3.000 m | 3.000 m — right, structurally | its ENDS were 1.97 m too generous |
| `l` 6 × 4.7 · s | 2.350 m | 2.350 m | ends 2.52 m too generous |
| `t` 5.5 × 4.7 · s | 2.350 m | 2.350 m | ends 3.08 m too generous |
| `u` 6 × 5 · n | 2.500 m | **no wall at all** | measured against a void |
| `rect`, `open`, and 8 other preset walls | — | unchanged | unchanged |

So **six distinct walls of the presets' twenty were wrong**: two with the wrong DISTANCE
(`t` east and west), one with no wall in front of the lens at all (`u` north), and five
with the wrong ENDS, two of which are those same two. The ends are the surface gate's
input, so those five had it handed 2–3 m of return wall and told it was the framed one —
the same fabrication § 42.3 built that gate to catch, in the rooms it could not see.
(Recounted after the first version of this paragraph said "three of sixteen, and five
more". `open` was in the table and out of the denominator, the no-wall case was folded into
the distance count, and "more" double-counted the overlap.)

**The cancellation trap repeated, and this time improving the calibration made it worse.**
A wall piece's size goes as `k · d`, so a distance 2.27× too far times the 66° default
standing in for a real ultrawide (`k` 0.49× too small) left a 700 mm print reading 790 mm
— +12.9%, indistinguishable from slop. Learn the lens, from EXIF or the vanishing-point
solve, and the same photograph reads +130.6%.

**The `u` is a mis-placed CAMERA, not a mis-measured wall**, and the sentence this section
used to carry about it was wrong: it said the notch puts the wall ahead of a north-facing
lens at `z = 0` against a bounds answer of `depth/2`. The notch's inner face is at
`−depth/2 + 0.5·depth`, exactly zero for **every** `u` room, so the rig stands the lens ON
that wall. There is no wall in front of it, the geometry answers null, and every site takes
its no-frame branch from the table above. Its other three views were never wrong and are
unchanged — a first probe of this claimed they were 130% out, having grazed the notch's
side walls, which the shipped selection rejects because a wall touching the centre column
blocks a point of the image and not the column. **What none of it fixes is the rig:**
standing the camera at the bounding box's centre is what puts it on a wall, and that is
filed as the larger item.

Two more things went with it. `wallSpan` is **deleted** — it outlived `wallDistance` by a
commit, on the measured ground that a span is the one quantity the two conventions agree
on, and that is true of a rectangle and false of every preset that cuts a corner; the
capture screen's wall-length label now reads `wallFrame`'s own two ends, which matters
because it is the one number a person checks their photograph against. **That last clause
was true of the source and false on screen until `scripts/capture-route-probe.mjs` walked
the route in a browser:** the label read the right function through a room narrowed to
`{ width, depth }`, and `roomFootprint`'s then-optional `layoutId` turned that bounding box
into a silent `'rect'`, so a T-Shape's stem wall was still announced as 4.70 m against a
real 2.58. The probe's A/B printed an identical 12 passed / 4 failed on the build before
§ 44b and on `main`, while the geometry one screen later moved 3.64× — so the fix was live
and its user-facing half was not. `layoutId` is a required key of possibly-undefined value
now, which makes the compiler the guard. And the origin test
is honest at last: `left < 0 && right > 0` asked whether the lens was inside the BOX, which
an L whose cut-away quadrant contains the lens passes on all four axes while standing the
camera outdoors. Asking instead whether the room is between the lens and the wall answers
both questions with one predicate, and § 44's second filed residual closed with the first.

**Three claims this section made, and what replaced them**, because each was the
justification for a piece of the design and all three were false:

- *"A wrong lens is forgiving here — it only makes the band slightly the wrong
  height."* It was the reason for skipping the calibration ladder's floor-line
  rung, and it is false on the **normal** path: read a 106° ultrawide as the 66°
  phone-main default and 32.1% of the sampled band is floor and ceiling (level
  camera, 5.6 × 4.2 × 2.5 m room, both junctions measured). Not one of the four
  real phone photos this repo was tested against carried an EXIF focal length, so
  that was the ordinary case rather than an edge one. What replaces it is
  `WIDEST_HFOV_DEG`: the error is **one-sided** — assuming a narrower lens than
  the real one spills the band off both ends of the wall, assuming a wider one
  samples a smaller piece of real wall — so an assumed lens is assumed **wide**.
  A measured lens is used as measured.
- *"A row the frame does not reach comes back null, which means the wall runs past
  this edge and is true rather than a fallback."* True for one row, false for the
  pair: when **both** rows leave by the same edge — a deep room at the tilt
  sensor's own 45° limit, an 1.8 m ceiling at −30° — a caller defaulting the top
  to 0 and the bottom to 1 gets the whole frame and reads the floor as the wall
  colour, reporting success. `wallRowAtHeight` returns the row **unclamped** now,
  because which side it left by is the only thing that separates those two cases,
  and `wallRegion` clamps and then refuses a band too small **on screen**
  (`MIN_BAND_FRAC`) — a separate question from whether the ROOM has clear wall,
  which is what `MIN_WALL_M` asks.
- *"`wallColumns` puts the return walls outside the region."* Only at zero tilt.
  The lens rotates about its right axis, so how far ahead a point on the wall is
  depends on how high up the wall it is, and the wall's ends move inward as the row
  drops. The columns take a height now and the band uses the intersection of its
  two ends; `forwardAtHeight` is monotonic, so those two bound the interior.

### Procedural & parametric furniture — `DynamicPart.tsx`, `scene-spec.ts`
- Furniture is **procedural geometry, not imported models** — zero asset weight.
- **A renderer's geometry is authored at `part.dimMM`, and `FanGeo` was not.** Its
  blade was `size: [r * 1.6]` at `position: [r * 0.6]` — a box of length 1.6r centred
  at 0.6r runs from −0.2r to **1.4r**, so the catalog's 1000 mm ceiling fan swept
  1.40 m and each blade crossed 100 mm out the far side of its own motor. `Draggable`
  scales by `storedDim / part.dimMM`, so a renderer with its own idea of the size
  renders the wrong size at scale 1. It did not even need the 3D tab to see: the plan
  draws a fan as a circle straight off `dimMM`, so the two tabs disagreed by 40% about
  the same piece. The span is `fanBlade` in `scene-spec.ts` now, where a test can
  reach it — **`sweep` is the fan's own radius across the whole clamp range, and `tip`
  is deliberately less than it**, because a blade is a box and the point travelling
  furthest from the axis is a CORNER. Sizing `tip` to the radius swept 506.4 mm for a
  declared 500. Every assertion about this function read `tip`, so the file was green
  about a quantity the fan does not have. The inner end is pinned at the hub too,
  because a tip-only assertion passes for a blade of the right length in the wrong place.
- **Parametric shapes** (`isParametric` — neither listed nor counted here: every prose
  copy of the list went stale at least once, and so did the count, which read fourteen
  for a commit after `plant` made it fifteen)
  rebuild from effective dimensions instead of stretching: sofa tiles seat
  modules from width, bookshelf derives shelves from height, wardrobe derives
  door bays from width, etc. The stretch handles live-stretch the group; commit
  writes the dimension and the geometry redraws cleanly.
  **How MANY modules is `moduleCount` in `scene-spec.ts`, and it used to be five
  copies of `Math.round(span / nominal)` inline in the renderers.** That expression
  minimises the error in the *count* and says nothing about the *module*, which is
  the thing with a real-world size — so a wardrobe at 890 mm drew ONE 890 mm door
  while 900 mm drew two of 450, and dragging the width handle through that band made
  the doors grow to an impossible width and then snap to a different count. Reported
  as "the models aren't modular enough… wardrobe shouldn't be autoscaling", and it
  is the same defect as `FanGeo` above: arithmetic in a TSX renderer that no test can
  reach.
  The count comes off the module's own range now (`MODULE_RANGE`) — a door is
  400–800 mm, a seat cushion 470–950 — and it takes the **pair**, the same argument
  `boundsToUnit` is built on: one end cannot tell you whether an interval survived.
  Two properties are asserted rather than argued. `max >= 2 * min` for every row, or
  spans exist that no integer count can tile inside the range at all — with a
  450–750 door an 890 mm wardrobe has no legal answer. And the count is **monotonic**
  in the span: `Math.round` is not, and non-monotonic is exactly what "autoscaling"
  looks like from outside — drag wider and a bay disappears.
  The nominals are chosen so **every shipped preset keeps the count it already
  draws**. That is deliberate: the defect lives in the bands between the presets, and
  a change that also redrew the presets the catalog ships would make it
  impossible to tell a fix from a restyle. `tests/module-tiling.test.ts` pins both —
  the presets by name, and every legal size by a 1 mm sweep, because choosing
  examples is how the 700–890 mm band was missed and every nominal looks fine against
  the one preset its shape ships with.
  Worth knowing, because it looks like the obvious next thing and is not: the
  *other* numbers in these renderers are already right. A wardrobe's panels, dividers
  and handle inset are absolute metres (0.018, 0.014, 0.05), and the sofa's
  `Math.min(0.18, w * 0.12)` arm is a **cap** rather than an unclamped fraction, so a
  4 m sofa still gets a 180 mm arm. There is no de-fractioning left to do in these two.
- **Model picking is local text search** — `LibraryPicker.tsx` +
  `lib/shape-search.ts` (token + synonym + text-size parser). Every piece is
  procedural: it resolves to a `Shape` this app draws, never to a downloaded mesh.
  A `lib/mesh-cache.ts` used to sit here — an IndexedDB store of GLB blobs keyed by
  a crop hash, with providers named `meshy` and `tripo` — and it was deleted, not
  refactored. Nothing had written to it since the image-to-3D pipeline went (rule 1),
  so `meshHash` could never be set and `CachedMesh` could never render; what was
  left was a dead subsystem wearing the names of a permanently removed feature,
  which reads as a rule-1 violation to whoever finds it next.

### Adding a shape — the contract

Ten places — five you add the shape to and five tables it otherwise inherits from
its category — and knowing which of them the compiler holds is the whole point. It
holds **one**. This list is the answer to "what rules does a new model have to
follow"; the executable half is `tests/shape-contract.test.ts`, whose clauses are
named for the rules below, so a failure says which one was broken. Not every rule
here has a clause yet, and where it does not this says so.

**What the compiler holds, and it is less than you would hope.** Add the id to `SHAPES`
(`lib/scene-spec.ts`) — an `as const` array with `Shape` derived from it, never a union
beside a hand-kept `Set`. Then `CATALOG_SHAPES_ORDERED` if a person may add it;
`PART_LIBRARY` for the row the picker draws; `BY_SHAPE` in `lib/scene-palette.ts`; and a
`case` in `ShapeDispatch`.

Exactly **one** of those five fails to build if you miss it: `scene-palette`'s `BY_SHAPE`
is an exhaustive `Record<Shape, …>`. (So is `SHAPE_GLYPHS` in
`components/ui/shape-glyphs.ts` — the drawing at the start of every row that names a
piece — which makes the build ask for a sixth thing, and one it can actually hold you
to: a drawing, in `currentColor` and its own paint, that is not another shape's.
`tests/shape-icons.test.tsx` holds the half the compiler cannot. A legacy alias may
share its target's drawing, as `closet` shares `wardrobe`'s.) `CATALOG_SHAPES_ORDERED` is a
`readonly Shape[]` and `PART_LIBRARY` a `LibraryItem[]` — both non-exhaustive, so omitting
a shape from either compiles cleanly and simply means nobody can add the thing. And
missing the renderer case is quietest of all: it **builds**, drawing a plain box at the
right size, which reads as deliberately blocky furniture rather than as a missing arm.
Those four are the first clauses of the contract, and they exist because the compiler
does not cover them.

**The five `Partial<Record<Shape, …>>` tables, which is where shapes go wrong.** A partial
table is how a shape inherits behaviour from its category, and inheriting is silent — you
get an answer, just not yours.

| table | file | what a wrong inherited answer looks like |
|---|---|---|
| `BY_SHAPE` | `dimension-ranges.ts` | a 1250 mm chest freezer clamped to an upright fridge's 950 mm — a catalogue default the app itself refuses |
| `ANCHOR_BY_SHAPE` | `physics.ts` | **the scar below** |
| `ROLE_BY_SHAPE` | `layout-rules.ts` | role `other`: no access zone, nothing it belongs beside, and no `RULE_HANDLING` term that can move it |
| `LIGHT_BY_SHAPE` | `scene-spec.ts` | a fixture that looks lit and emits nothing |
| `MODULE_RANGE` | `scene-spec.ts` | a parametric piece tiles at the wrong module count |

The room-layout rules are **not** in that list and it matters: `ACCESS_BY_ROLE` and the
belongs-together relations are keyed on **`Role`**, not on `Shape`. A shape never joins
them directly — it reaches them through `ROLE_BY_SHAPE`, which is why that row is the one
to get right. Only the first four have a contract clause today; `LIGHT_BY_SHAPE` and
`MODULE_RANGE` do not, and that is a gap rather than a decision.

There used to be a sixth, `LIGHT_ANCHORS` — where in a fixture its light comes from — and
it is **deleted** rather than listed, because every row it held was a hand-typed copy of
a bulb the renderer drew somewhere else. The (since retired) pendant's row went stale when its bulb began
deriving from `dimMM` (§ 34); the two lamp rows were pinned by a test under the claim
that those bulbs were drawn "at literals", while `FitToDim` stretched both lamps to their
declared size — a 1500 mm floor lamp lit from 160 mm above its own top. `lightAnchor`
reads the same function the light is drawn from (`ceilingLight`, `lampForm`) and answers
the origin for anything else, so a new light-giving shape that draws a bulb owes it a
branch there, not a row.

**Retiring a shape** is not deleting it from a table. `lamp-pendant` became `lamp-ceiling`
— the round flush-mount disc that is the everyday ceiling light in a Ghanaian home, drawn by
`ceilingLight` in `scene-spec.ts` — and old rooms, layouts and scene files still say the old
id, which the vocabulary check in `scene-file.ts` would drop along with the light. So a
retired id lives in exactly one place, `RETIRED_SHAPES`, as a key a reader maps away:
`migrateRetiredPart` runs inside `normalizeStoredParts` (every stored scene) and in the
scene-file reader, `migrateRoom` maps a detection's shape hint, `migrateLayout` a saved
layout, and `migrateRetiredOverrides` the user's own position and size overrides, which were
measured for the old piece's size. `ROOM_SCHEMA_VERSION` 3 is the evidence for a room with
no saved scene, whose light is rebuilt as the new shape and so cannot say it was a pendant;
`RoomSync` writes the migrated overrides back with the stamp in one transaction. The old id
is in no table the app draws from, which is what keeps it from being dead plumbing.

**The scar.** `fan-standing` shipped with no `ANCHOR_BY_SHAPE` row, so it took its
category's — and `fan` means the *ceiling* one. A 1300 mm pedestal fan hung from the
slab at mesh-centre 2.65 m, spanning 2.00–3.30 m: half a metre through a 2.8 m
ceiling. Nothing said so. `isObstacle` gates on `pos[1] < 0.05`, so the room report
could not see it, the solver never priced it, and every catalogue-wide sweep in the
suite stayed green — because each one asks whether a shape is **present** in some
table, and this shape was present in all of them. Absence was never the defect. So
the contract asks about **behaviour at the catalogue's own default** instead: where
does it end up, can anything move it, can a person find it, can a photograph produce
it.

The fix for that one clause is worth stating too, because it caught a second thing.
Deleting the anchor row no longer overflows the ceiling — `groundY` now hangs a deep
fixture by its own half-height, so the fan comes to rest spanning 1.50–2.80 m,
entirely inside the room with its base floating at chest height. A fix masking the
defect its sibling clause was written for. Hence a second question, which is what
"hung from the ceiling" actually means: **you can walk under it.**

**Sizes.** Pick a tier — `fixed` for a manufactured item, `standard` for real
variety, `flexible` for made-to-measure — and give the shape its own band rather
than letting it borrow its category's. The band must be legal **in every unit the
user can switch to**, which is what `boundsToUnit` is for: a range narrower than one
step of a coarse unit collapses or inverts (a door's 35–60 mm rounds to min 0.2 ft /
max 0.1 ft, and every arrow press then lands on the wrong end).

**Geometry is authored at exactly `part.dimMM`.** `Draggable` scales by
`storedDim / part.dimMM`, so a renderer with its own idea of the size renders the
wrong size at scale 1 — see `fanBlade` above. The widest element **is** `dimMM[0]`:
the standing fan's guard is the full width with a narrower base, and the stool's
legs sit inside its radius at the floor. If a piece is round, the plan needs
`circle`, and that is derived from the shape by `isRoundPart` rather than stated on
the catalogue row — so a round shape is round however it entered the room. Add it to
`ROUND_SHAPES` and every path agrees; state it on a row and you have made a second
answer, which is the defect § 32 records.

**Colour** comes from `BY_SHAPE`, hand-synced to the CSS tokens and guarded by
`tests/color-tokens.test.ts`. Never a literal hex in a renderer for a surface the
user can recolour.

**Grouping is load-bearing for search, not just for the picker.** `hayTokens` scores
against label + group + category + shape, so the group a shape joins widens the
query space: two shapes joining `Appliances` moved a measured substring ceiling from
10 to 12 rows. Adding any shape also moves the wall-rider sweep's three counts,
which are pinned exactly — re-derive them, never widen them.

**Detection is a vocabulary problem, not a geometry one.** The detector never sees
these meshes; it emits a *label and a box*, and `refineShape` maps that to a shape.
A shape no label refines to is one a photograph can never produce, however good it
looks. `refineShape` had no `fan` case, so every fan a photo found became a ceiling
fan — including `electric fan`, which is what the exported vocabulary calls a
pedestal one.

**The on-device vocabulary is frozen and cannot be extended from TypeScript.**
`WORLD_PROMPTS` mirrors `WORLD_VOCAB` in `scripts/export-detector.py`, whose **key
order** `set_classes()` baked into the graph as class channels. Insert a prompt in
the middle and every label after it comes back shifted by one — no crash, just a
detector reporting a sofa as an armchair. Adding one means re-exporting the graph
and re-pinning `MODEL_DIGESTS`. The cloud path has no such limit: its prompt
interpolates `CATALOG_SHAPES_ORDERED`, so a new shape is nameable there at once.

**Building blocks — shapes a photograph never produces.** Seven Library pieces (group
`Blocks`: worktop, screen, drawer unit, open shelf, door cabinet, slat panel, seat pad) are
assembled by a person, not found by a detector. They are the contract's one sanctioned
exemption from the detection half: they are in `BLOCK_SHAPES` (`lib/block-style.ts`) and in
`ADD_PATH_SHAPES`, and **not** in `CATALOG_SHAPES_ORDERED`, which the cloud prompt
interpolates and `refineShape` must land inside. Every add-path clause of
`tests/shape-contract.test.ts` sweeps `ADD_PATH_SHAPES`; the detection clause asserts no
block is nameable. Their geometry is `lib/block-forms.ts` (pure, swept in
`tests/block-forms.test.ts`); six are parametric, four tile off `MODULE_RANGE` (rows
satisfy `max >= 2 * min`, so the brief's round 0.15-0.25 became 0.13-0.27 for drawers).
Options are the one optional `ScenePart.blockStyle` (`BlockStyle`), resolved by
`blockStyleFor` (defaults live there only), carried by the scene file with per-key
validation and a `dropped` report, and edited in the Inspector's **Style** section.
Roles: `worktop` is a `desk`, `open-shelf` a `bookshelf`, drawer unit and door cabinet are
the new `cabinet` (front access, route-forming), screen and slat panel the new `partition`
(an obstacle with no access zone), and the seat pad is `other` on purpose (a cushion, not an
obstacle; the `ottoman` role would drag it to a sofa). Two blocks that JOIN do not clash:
`blocksJoin` (`lib/block-style.ts`) is the one predicate the drag (`collidesAt`, at the
candidate placement), the room report (`clearance.ts` rule 2), the solver's overlap term (at
the search's placement) and a duplicate's landing spot all skip on, so a worktop laid over
drawer units is a build, not an overlap — and a sofa against a worktop still is one. A join
is not a NEST: a block whose body is at least `NESTED_SHARE` inside another's (a drawer unit
dropped into a cabinet, two cabinets on one spot) is a crash like any other. A block's body
is its box, except a worktop's, which is its slab (`blockBody`) — the drawer units under it
stand in the air it leaves. The same fact drives the access zones: a block standing clear
above another's top (`blockClearsAbove`) does not block that one's fronts, in the report or
the solver, so pedestals under a desk open freely (`tests/blocks-join.test.ts`). Known limit:
the tuck rule knows a worktop's slab but not its legs or panels.

**Made pieces — blocks saved as one.** Select two or more floor pieces (or a group) and the
selection header offers **Save as piece**; a made piece offers **Take apart** and **Save**.
A made piece is one `ScenePart` with shape `made` and `made: MadeSpec` — its blocks in its
own frame (`lib/made-piece.ts`: `packMade` / `explodeMade` / `layoutMade`). It moves,
rotates and collides as one; resizing redraws each block at its own size (never a mesh
scale), and a **modular** piece repeats its unit when widened instead of stretching, with
the stored width snapped to whole modules by `fitPartDims` at every write site (Inspector,
drag commit, file read) — rounding down where a whole copy more would pass the `made`
range. Every axis is also bounded by the blocks' own ranges (`fitMadeDims`), so no block
is drawn, or taken apart into, a size `clampDims` would refuse. A made piece stands on the
floor (`seeksSurface` is false for it, though `other` is tabletop-prone), and **Save** on
one saves what the room shows — its colour and size overrides — not the authored spec
(`madeSpecAsShown`). Packing and taking apart are swaps in one store update
(`lib/made-actions.ts`), so Undo is one step; riders follow the piece, and blocks come
back as one group. Saved pieces live under `piece:<id>` in IndexedDB (`piecesStore`),
outside every room, and appear as **My pieces** at the top of the catalog's Library,
filtered by the same search box, click to add (no drag: the click path takes a spec
`readMadeSpec` has already checked). A room file carries a made piece's blocks, read
through `readMadeSpec` like any other hint — which refuses what packing would (a nested
`made`, anything not floor-anchored) and counts it in `dropped`; a piece with no readable
blocks opens as a box clamped to a box's limits. It does not carry the shelf (§ 56).

### Set-dressing & decor — `Dressing.tsx`
- Decor is **off by default** (`useStudio.dressed` starts `false`; a stored `true` from
  before the default changed is rewritten once, `STUDIO_PREFS_VERSION`). **Decor** is a
  toggle in the top bar's View menu, beside the floor grid, sounds and Quality.
- Surface-capable parts carry props (books, vase, plant, bowl, candle),
  auto-suggested via a **seeded** generator (stable per part id) or user-managed
  as a per-part `decor` collection. Decor renders as a **sibling** of the part
  (reads transform from the store) so props keep true size on group-scaled parts,
  and opt out of raycasting so they never block selecting the furniture beneath.
- **What a prop is and where it goes are `lib/decor.ts`**, not the renderer.
  `decorSpec(item)` draws the prop's size from its id (the seeded stream moved there
  unchanged, so existing props draw as before), `decorRadius` bounds it in plan, and
  `arrangeDecor` places the collection in order: each prop keeps its spot, clamped onto
  the top, if that is clear of the props before it and of every blocker; otherwise it
  takes the nearest clear lattice spot; otherwise it is left off and listed in
  `unplaced`, which the Inspector shows as **No room**. The blockers are the pieces
  standing in the band just above the surface (`decorBlockersBySurface`, read through
  `useDecorBlockers`, which only changes when something over that surface moves) and
  the surface's own holes — the L-shaped desk's open corner. **Pieces never stand on
  props**; `docs/what-is-still-open.md` B.20 says why. The tabletop plant is
  `PlantBody`, the floor plant's own geometry at tabletop size.

### Lighting, realism & motion
- **Every surface has a texture, and it is mostly TONE** (`lib/textures.ts`,
  `components/three/materials.ts`). Wood, fabric, brushed metal, the floorboards and
  the plaster of the walls and ceiling each carry three procedural greyscale maps:
  relief (`normalMap`), where the sheen breaks (`roughnessMap`) and a tone layer
  (`map`) multiplied over the material's `color`. The tone layer is the part that
  makes them visible. The first kit shipped relief only, to keep recolours intact, and
  measured on a lit swatch at the studio's viewing scale it changed the picture by
  0.6 grey levels in 255 on wood and fabric and 0.3 on the floor — under soft image
  light a bump only shows where a light rakes across it. Grain reads as grain because
  latewood is darker; a floor reads as boards because no two are the same shade. The
  layer is grey and never above 1, so a recolour keeps its hue and the darkest grain
  line is still ~60% of the chosen colour; `tests/surface-textures.test.ts` pins a
  floor under each surface's tonal spread and relief so the kit cannot fade back to
  invisible without a red test.
  **Scale is metres.** Each set has a `tileM`, and a texture only means "metres" on
  geometry whose UVs do: the floor and walls (`ShapeGeometry` takes UVs from the
  outline), every textured `Box` (rewritten by `lib/surface-uv.ts`, grain up a door
  and along a top) and all cloth, which `lib/soft-goods.ts` now builds with UVs laid
  by arc length. Cloth had **no UVs at all** before, so cushions, duvets and curtains
  carried a fabric texture that three sampled at a single texel — measured, exactly
  zero detail added to the most-looked-at surface in the room. Primitives with 0..1
  UVs per face (cylinder legs, instanced boards) still show the texture at their own
  scale.
  **The ceiling is drawn now, from below only.** A second mesh beside the
  shadow-only one, its back face looking down into the room: it appears when the
  camera is under it — orbiting low, looking in at eye level — and culls the moment
  the camera rises above it, so the dollhouse view is untouched. On `low` quality,
  which has no floor-bounce light, it carries a faint emissive stand-in for that
  bounce, or it read as a brown lid. Generation is deterministic (a seeded RNG, so a
  floor's boards do not reshuffle on reload) and costs ~0.4 s of main-thread time the
  first time a room opens, measured in a software-rendered headless Chromium.
- **The walls are a choice of finish too** (`lib/wall-finish.ts`, the left rail's
  **Walls** section in `components/studio/WallFinishEditor.tsx`): plaster (the default,
  and the ceiling's), smooth paint, limewash, vertical panelling, brick in a running bond
  and bevelled metro tile, with matching or contrast mortar/grout on the last two. ONE
  finish for the room, multiplying each wall's own paint colour — a finish is how a room
  was built, a colour how it was painted — so a pale wall over brick is painted brick.
  `RoomData.walls` is optional for the floor's reason and travels in the scene file.
- **A finish is prepared without freezing the page.** Building brick, tile or stone
  takes a few hundred milliseconds of main-thread work the first time. `useStagedMaps`
  (`RoomShell.tsx`) keeps the old finish on screen, marks the new one pending
  (`lib/finish-loading.ts`), lets a frame paint, then builds; a newer choice cancels
  the older build, and a stale finish cannot clear the newer one's state. The editors
  show "Laying the new floor…" / "Finishing the walls…" with a spinner in an
  always-mounted live region, faded in after `--dur-quick` so a quick build never
  flashes one. The room's first finish is built synchronously, so a room never opens
  on the wrong floor and then changes.
- **The floor is a choice of material** (`lib/floor-finish.ts`, the left rail's
  **Floor** section in `components/studio/FloorFinishEditor.tsx`). Six kinds —
  planks, herringbone, ceramic tile, stone, concrete, carpet — each with the module
  a fitter would name (board width, block width, tile or slab side) from a short
  list rather than a free number, grout (matching or contrast) on tile and stone,
  and its own six swatches plus the mixer. The textures are the same three-map kit
  as every other surface, drawn per choice by `floorFinishFields` and kept in a
  four-entry cache, so switching back is instant; stone is the slowest at ~0.4 s
  the first time. **Grout can only be darker than its tile**, because the tone map
  multiplies the chosen colour — a pale joint on a dark tile is a second colour and
  a different shader, and is not offered. Each repeat holds whole modules (a 900 mm
  tile repeats every 1.8 m, never mid-tile), and tile and stone are drawn at 1024
  texels so a 3 mm joint survives a large tile. **An unchosen floor is the floor the
  app always had** — 200 mm pale planks — so `RoomData.floor` is optional and every
  older room opens unchanged. It travels in the scene file and is read back through
  `readFloorFinish`, which snaps an off-list size to the nearest one and reports
  whatever it dropped. `tests/floor-finish.test.ts` pins the herringbone tiling
  (each point covered exactly once), seamless repeats, visible joints, colour
  preservation and the codec.
- **Fixtures emit real light** (`components/three/PartLight.tsx`, `lib/light-units.ts`).
  A lamp carries `light?: { lumens, kelvin, coneDeg? }` on its `ScenePart`
  (defaults per shape in `scene-spec.ts`), and the Inspector edits it in those
  units. Intensity reaches three as **candela** — point and spot lights have been
  photometric since r155 — so a 400 lm bedside lamp is genuinely half an 800 lm
  floor lamp. Colour comes from the Planckian locus, so 2700 K is a warm bulb
  rather than an orange tint.
  Before this every "light" was an emissive material: the shade glowed and the
  room did not change, so Evening dimmed a room while the lamp standing in it
  contributed nothing.
  **Cost is bounded deliberately.** A shadow-casting point light is a cube map —
  six scene renders per bake — so only shaded downward fixtures (spot lights, one
  map) may cast, only on `high`, and only the two brightest in the room.
  `LIGHT_SCALE` re-bases candela into the scene's artistic exposure; the ratios
  between fixtures survive it, which is the part that matters.
- **The light is a clock** (`lib/lighting-moods.ts`). One hour, 0–24, that the sky,
  the sun and the moon are all derived from, plus **Overcast**, which ignores it —
  so `Lighting` is `'daylight' | 'overcast'` and `useStudio.hour` is the rest. It
  replaced five fixed moods (Sunrise / Day / Sunset / Evening / Cool), and the four
  named times — **Morning 07:36, Midday 12:48, Evening 18:30, Night 22:12**
  (`TIME_STOPS`) — are those pictures kept as stops on the clock (no control lists
  them any more; the strip below is how you reach them), so `legacyLighting` maps every retired
  id onto the stop that looks like it and a stored preference lands where it was.
  - **One typical day, not a place.** Sunrise 06:00, sunset 19:30, the sun on a
    tilted circle from 65° to 295° peaking 60° due south, the moon on the same
    circle through the night peaking at 38°. No latitude, no date, no location:
    the rule that retired the solar calculator — *accuracy the user cannot verify
    is accuracy not worth holding* — still holds, and what a clock adds is
    continuity, not precision.
  - **It opens at the person's own clock** (`hourNow`, to the scrub's five
    minutes) on every room open — `RoomSync` sets it before seeding history, since
    the store outlives a navigation and a tab can sit on the rooms list for hours —
    and the hour is **not remembered**: `hour` left `STUDIO_PREFS`, and a
    stored one is dropped on load, so a room opened in the evening is lit for the
    evening whatever it was scrubbed to yesterday. Local time is not a location —
    7 pm is the same evening of the one typical day everywhere — so this asks for no
    permission and stores nothing. Overcast IS still remembered: it is a choice of
    weather, not a reading of the clock. A server renders `DEFAULT_HOUR` (midday).
  - **The sky is a keyframe table** (`SKY_KEYS`) eased hour to hour: background,
    exposure, hemisphere and fill colours and `envMul`, which scales the
    `<Environment>` lightformers with it. Dimming the lights and leaving the
    environment at full strength is not enough — every material has
    `envMapIntensity: 0.5`, so the environment supplies most of the light, and a
    nominally dark night still rendered as a lit amber room. After dark the key
    light is the moon, cool and faint, so the lamps do the work
    (`components/three/PartLight.tsx`); a room with no lamps is genuinely dim.
    The test walks the day minute by minute, because a seam is invisible in any
    screenshot of one moment.
  - **The key light is derived, not authored**: direction from `sunDirection`
    (scene +X east, +Z south), colour from `daylightKelvin` on the lamps' Planckian
    locus, strength from `sin(elevation)` faded in over the last 8° above the
    horizon, so it never switches on at full strength as the sun clears it. Below
    the horizon there is no sun light at all.
  - **The day strip is the big control** (`components/studio/DayStrip.tsx`): the
    whole clock, midnight to midnight, as a strip painted with the sky it scrubs —
    night at both ends, gold at sunrise and sunset, paper at noon (`skyGradient`,
    `lib/day-strip.ts`, whose horizon stops are placed from `SUNRISE_H` /
    `SUNSET_H` so the gold is exactly where the light turns). A pill rides it with
    the sun or moon **in line with the time**, and the glyph *morphs* rather than
    swaps: the rays draw in, the disc swells and a shadow slides across to carve the
    crescent (`Celestial`, `.celestial` in `globals.css`). It is **four pictures on
    one continuous morph** (`glyphAt`, `lib/day-strip.ts`): night (the moon, exactly
    while `isDaytime` is false), **morning** (sunrise to halfway from the Morning stop
    to Midday — 10:12), day, and **evening** (halfway from Midday to Evening — 15:39 —
    to sunset). The bands are read off `TIME_STOPS`, so moving a stop moves its band.
    In morning and evening the sun stands on a horizon line, and `lift` — its real
    elevation scaled to 1 at the band's far edge — slides the disc up out of the line
    (or down into it), fades the line and the half below it, and mixes the colour from
    `--sun` toward `--sun-rise` (amber) or `--sun-set` (red-orange) through a `--lift`
    custom property; a scrub moves `lift` continuously, so the sun rises in the pill as
    the hour does. Only the moon/sun change at a horizon is a transition, and under
    reduced motion there are none. The value text names the picture
    (`07:00, morning`, `18:30, evening`, `22:00, night`; noon is the clock alone;
    `, overcast` when the cloud glyph stands in). Crossing a horizon plays
    the dawn or dusk phrase (`lib/sound.ts`) through `SoundCues`, from any source.
    It is **screen chrome, not a thing in the room**: the TOOLS slot's second row
    (`CanvasDay` in `CanvasChrome.tsx`), centred between the rails, so it is in the
    same place whatever the camera does. **One track, not two halves:** the rainbow
    it replaced split the clock into the sun's half and the moon's because its
    horizon was invisible and a drag that flipped there could not be learned; the
    strip paints the horizon, so a drag may cross it. At rest it is **folded** to the
    pill alone, centred; reaching for it (pointer near, focus, a first tap) grows the
    strip out of the pill and glides the pill to its hour. The value is read off x
    (`tAtX`), the scrub steps in five minutes (`scrubHour`), and it is a
    `role="slider"` with arrow, Page and Home/End keys.
    **It gives way.** Faint while a piece is selected, gone while one is
    carried, at full strength only when reached (hover, focus, grab); it never
    starts a gesture from a right button or a second pointer, a first press on
    the folded pill only opens it, and Esc mid-drag puts the hour back. Dragging it while overcast
    brings the sun back. `SUN_DRAG_ID` (`lib/store.ts`, beside `WALL_DRAG_ID`)
    is its `draggingId`, which blocks orbiting and makes the whole pull ONE undo
    step. The sky and exposure live in `Daylight` inside
    `Room.tsx`, so scrubbing re-renders the lights and not the furniture.
    **A scrub is cheap by construction, and each piece of that has a scar.** The
    pill is moved by a direct `transform` write in the pointer handler, so it is
    under the hand whatever the scene costs; the hour reaches the store at most
    once per animation frame, and the last one is committed on release before
    `draggingId` clears, so the undo step holds the hour the hand let go at.
    The key light is **always mounted** and goes dark below the horizon rather
    than unmounting — three keys every material's program on the number of
    directional lights, so a key that came and went recompiled the whole room at
    each sunrise and sunset (~1.5 s, twice, on the first crossing). The
    `Environment` is keyed on quality alone and re-bakes into the same cube
    target (an hour in its key remounted it — new target, new PMREM — every half
    hour of a scrub), re-bakes on a two-hour step while scrubbing, and its
    brightness is `scene.environmentIntensity`, a uniform, not a bake.
    `tests/render-churn.test.ts` holds all three.
  - **The strip carries the rest** (there is no rail Light section: `LightingPicker`
    and the Style → Light section are deleted): while it is open, an extras row
    under it holds the **Overcast** toggle and the
    "no window or door, so no sunlight gets in" hint. (The "Plan top faces" turner that
    used to sit there, and `turnedBearing`, are deleted.) The strip's span is the
    canvas's own: it does **not** back off for the Library card, so opening the
    Library never moves it. The sun glyph is `--sun` (golden) by day, warming to `--sun-rise` / `--sun-set`
    at its horizon; the moon stays paper.
  - **`Site.bearingDeg` still turns the whole day** with the room when a loaded room or
    file carries one; a new room uses the default and the studio has no control for it.
    It was the Sun direction dial (`NorthDial.tsx`, deleted), then a "Plan top faces"
    turner on the strip (also deleted). `setSite` is gone from `useScene` with them.
- **Carried pieces sway** (`lib/wobble.ts`, `components/three/Wobble.tsx`). A floor
  piece being dragged lifts 14 mm and leans back against its travel, up to 7°, and
  rocks upright on release — an underdamped spring, ζ ≈ 0.35, two or three rocks
  inside half a second. It tips onto the footprint's **low corner**
  (`pivotOffset`), never about the middle of its foot, which sank a 2.2 m sofa's
  corner 134 mm through the floor; and the lean is capped by how far the far edge
  may RISE (`tiltCap`, 120 mm), so a big piece leans less, which is what weight
  looks like. Rugs do not sway. **Drawn, never stored**: the lean is an inner group the
  transform layers never see, so nothing reaches positions, collision, the plan or
  a saved file. Off under `prefers-reduced-motion`.
- **Sound** (`lib/sound.ts`, `lib/sound-cues.ts`, `components/studio/SoundCues.tsx`).
  Every sound is synthesised with Web Audio — no files to fetch, cache or
  allow-list — short (≤ 0.35 s), quiet, and wood-and-felt: a pop to pick up, a
  knock to set down that is lower for a bigger piece, a tick when a guide locks, a
  low double bump when a piece will not go, a swish for colour, a ratchet click per
  15° of turn, a rising or falling blip for a resize, a run of knocks for a
  rearrange, two notes falling for undo and rising for redo, a swell of air for
  Overcast, three high notes rising at sunrise and falling at sunset, and a detent
  per hour as the clock moves. Under anything being carried — a piece, a wall, the
  sun — runs the one continuous sound, a **glide** of filtered air whose level
  follows speed and which fades by itself when the hand stops; the sun's
  brightens toward noon and goes dark at night.
  **Heard from the state, not from the gesture.** `cueFor(prev, next)` is pure and
  returns at most ONE cue per change (adding a piece also selects it; a theme
  recolours and moves the clock) by `PRIORITY`, so a change reached by the plan,
  an arrow key, a context menu or Suggest sounds the same as one reached by a
  drag. Silent on purpose: opening a room (and the moment after, while it
  settles), whatever an undo restores (the undo has its own sound), and whatever a
  drag writes along the way (the drag is its pick-up, glide and set-down).
  **One action, one sound:** `SoundCues` batches every store write in the same
  task (a microtask) and asks `cueFor` once for the whole batch, so add-and-select
  is a pop and not a pop and a click. **Only what a person did:** a change more
  than 6 s after the last press, key or wheel is not cued, which silences a
  restore, a hydration or anything the app does on its own. A lighting switch
  made BY a drag (overcast → daylight as the sun is grabbed) is part of that drag,
  not a chime. The preference is `useSettings().sound`, on by default and
  switchable in **View**; no `AudioContext` exists until a sound is wanted, which
  is always inside a press, and it is suspended again after 2 s of quiet or the
  moment sound is turned off.
  The key light's shadow frustum is fitted per direction, not per room, and the fit
  is `lib/shadow-fit.ts` rather than four expressions in the renderer. A low sun
  sees the room in **elevation** where a high one sees it in **plan**, so the bound
  is the room's own box and the height lands on one camera axis rather than both;
  the row in the table above has the arithmetic and what the old version cost.

- **The room is closed to the sun.** The walls `castShadow` as well as receive, and
  there is a ceiling — a shadow-only mesh, `colorWrite`/`depthWrite` off, not
  raycastable (`RoomShell.tsx`). So the sun reaches the inside of the room only
  through a window or a door, which is what `lib/apertures.ts` has been cutting all
  along: one polygon, so the light that comes through an opening comes through the
  same hole in the shadow map.
  Before it, the room was a floor and four screens open to the sky, and that had two
  symptoms which read as different bugs. The reported one: **a TV bolted to the
  north wall threw a shadow across the floor with the sun in the south**, because
  the light went through the plaster, hit the back of the TV, and the TV — which
  does cast — put a shadow inside a room the light had never entered. The unreported
  one: the sun's patch of light landed on the *whole* floor at once, because nothing
  above the furniture stopped it.
  There was a per-piece gate for the first (`lib/sun-shadow.ts`): a dot product
  asking whether the sun was on the room side of the wall a piece rode. It worked,
  and it was a workaround at the wrong layer — it patched one symptom of a missing
  ceiling one shape at a time, and had already needed a second fix for doors and
  windows and a third for the studio moods. It never touched the second symptom at
  all. It is deleted; `tests/room-shell.test.ts` holds the shell's four silent
  properties and greps the removed vocabulary so the gate cannot come back as dead
  plumbing.
  Three things about it are load-bearing. **Casting is camera-independent**, so the
  dollhouse is untouched: back-face culling happens in the colour pass against the
  view camera, while the shadow pass renders every caster from the light's point of
  view regardless of orbit — the old claim that a casting wall would "black out the
  room the moment the camera came round" was simply wrong. The ceiling must stay
  `visible`, because three skips an invisible object in the shadow pass too, which
  is why its *material* opts out of drawing instead. And it must not answer a
  raycast, or it would sit between the pointer and every piece of furniture in the
  room.
  Two consequences are stated rather than left to be found. `castShadow` is a
  property of the object, so a wall now casts into every light's map — a lamp
  standing against one throws the wall's shadow as well as its own; per-light
  masking is the real fix and is a change to how the scene is lit. And a sealed room
  is lit by sky, environment and lamps alone, so a **sun mood in a room with no
  opening does nothing** — which is the honest answer and is said out loud in the
  day strip's extras row ("No window or door, so no sunlight gets in"), through the
  same `isAperture` predicate that cuts the holes.

- **What the sun used to be, and why it is not that any more.** This was a single
  `Sun` mood that computed a real solar position: `lib/solar.ts` carried the full
  NOAA / Meeus algorithm — mean longitude, equation of centre, obliquity, equation
  of time, hour angle — accurate to ~0.01°, driven by a latitude, a longitude, a
  day of the year and a clock. `SunControls.tsx` was 759 lines and the studio's
  largest component: a "Where the room is" section with lat/lon fields and a
  `Use my location` button (`lib/geolocate.ts`, coarsening the fix to ~11 km), a
  `Compass` button reading the bearing off the phone's magnetometer
  (`lib/compass.ts`), a drawn solar-elevation arc with sunrise / noon / sunset
  marked, a twelve-month strip, a scrub slider and a `Now` pin with a ticker in
  `Room` following the device clock minute by minute.

  All of it worked. It was deleted anyway, for three reasons worth keeping:

  · **Accuracy the user cannot verify is accuracy not worth holding.** This repo
    already argues the same thing one level down, where it coarsens a geolocation
    fix because "precision the sun cannot use is precision not worth holding".
    Nobody arranging furniture inside a room can tell a correct 4 pm in December
    from a plausible one — and the four presets are the four pictures that
    apparatus existed to produce.
  · **The `Compass` button was measurably dead, not merely doubtful.** Its own
    help text read "On a phone: aim its top edge at the wall at the top of the
    plan and tap Compass", while `NarrowViewportBanner` matches
    `(hover: none) and (pointer: coarse)` and shows phone users a go-away modal.
    The one device that could answer it is the one device the studio refuses.
  · **It cost two device permissions and a stored coordinate pair.** `geolocation`
    is back to `()` in `next.config.mjs`, and `Site` no longer has a `lat` or a
    `lon` — a coordinate for the inside of someone's home, held for a feature that
    is gone, reads as something the app keeps about you. See §3 and rule 5 in
    `CLAUDE.md`.

    **The sensor trio went with it, and that part was wrong** — recorded here
    because this sub-bullet is where the mistake was made. `accelerometer`,
    `gyroscope` and `magnetometer` were all denied along with the compass, on the
    reasoning that the compass was their only consumer. It was not:
    `lib/device-tilt.ts` reads the lens tilt at the shutter off the same
    `deviceorientation` event, and per the W3C Device Orientation and Motion spec
    the relative event is dispatched only when `accelerometer` **and** `gyroscope`
    are granted. So the tilt read was switched off by this change — `tilt` null
    forever on Chrome, every live-camera photo silently back on the assumed-level
    camera, ~20% distance error for an ordinary 5° droop, on every engine that
    enforces the header. All three are `(self)` again — **and the reason it is
    three rather than two is the second half of the same lesson.** The spec says the
    relative `deviceorientation` event needs `accelerometer` + `gyroscope` only, and
    granting just those two is correct about the spec, correct about Blink, and
    would have left the read dead on iOS: WebKit has no
    `ondeviceorientationabsolute` and requires the magnetometer token for plain
    `ondeviceorientation`. A header has to satisfy every engine that will run the
    app, so the grant is the union over engines, not the spec's minimum.
    `tests/permissions-policy.test.ts` now reads the header the config actually
    serves, derives what it should be from the consumers, and fails in both
    directions — which is what the comment claiming to be the guard could not do.
    **And the grant is site-wide on purpose, which is the third lesson.** Scoping
    it to the capture route, its only reader, was built and measured
    (`docs/what-is-still-open.md` § 45): a permissions policy is fixed when the
    document is created, every way into capture keeps the document it started in,
    and in Chromium the capture screen reached from the workspace or the shape
    picker was denied all three. The same test fails if the policy is served from
    anywhere but the catch-all.

  **What survived, and where it went.** `lib/solar.ts` keeps `sunDirection` and
  `daylightKelvin` (68 lines, down from 229) — the axis convention and the colour
  ramp, neither of which was ever a guess. `lib/compass.ts` became
  **`lib/bearings.ts`**: the sensor read went and the circular-mean maths stayed,
  because `lib/capture-slots.ts` needs it to average the EXIF bearings of a set of
  room photos. Renaming was not tidying — a module named for the half that was
  deleted is exactly the scar rule 1 of `CLAUDE.md` describes, and the next reader
  cannot tell a deliberate trim from a half-finished deletion. `lib/geolocate.ts`
  is gone. The bearing moved out of the lighting mood that consumed it and onto
  the room, where `lib/storage.ts` had always said it belonged: "a property of the
  room, not of the device" — first as a dial in the Room section, now as the
  **Plan top faces** turner beside the light, with the light in the room drawing its answer.

  **What holds the shape.** `LIGHTINGS` in `lib/store.ts` is an `as const` array
  with the `Lighting` union derived from it, and `TIME_STOPS` keeps the four stops by id
  (`TimeStopId`) for `legacyLighting` and the test to land on.
  `tests/lighting-moods.test.ts` covers what the compiler cannot see: a seam in the
  sky anywhere in the day (walked minute by minute, midnight included), a sun up
  outside its day or a moon up beside it, a key light pointing below the floor or
  switching on at the horizon, the stops drifting off the pictures they replaced,
  and a retired id — `'sun'` included — mapping to anything but the stop that is
  its picture, or to nothing at all. The persist config's `merge` runs stored
  ids through `legacyLighting` and validates the stored hour, because a browser
  holding a retired mood would otherwise index a row that no longer exists.
- **Windows and doors are holes in the wall**, not panels in front of it
  (`lib/apertures.ts` → `RoomShell`). Each wall is a `THREE.Shape` with one hole per
  opening; `ShapeGeometry` faces +Z exactly as the `planeGeometry` it replaced, so
  the near-wall back-face culling that makes the dollhouse view work is untouched.
  Skirting is not cut with a hole — a doorway spans the whole 100 mm strip, so the
  hole would touch the outline top and bottom and leave two degenerate slivers; it
  is split into the runs between openings instead. Openings are clamped 2 cm inside
  the wall outline, because a door standing on the floor of a wall that starts at
  the floor is the degenerate case for the triangulator. The **part** keeps its real
  size; the hole behind it is what shrinks.
- **Wall pieces leave with their wall.** The dollhouse cut-away is back-face
  culling, which removes the near wall's mesh and nothing fixed to it, so a window,
  its curtains, a painting or a door used to hang in mid-air across the view.
  `CutAway` (in `Draggable`) asks `lib/near-wall.ts` the GPU's own question of each
  wall-anchored piece — is the camera behind the plane through the piece's back? —
  and, when it is, stops the piece's materials writing colour or depth and stops it
  taking clicks. It deliberately does **not** set `visible = false` or move it to a
  layer: both drop it from the shadow pass too (r184 tests layers against the main
  camera there), and the curtains on a cut-away wall still shade the room.
  **Except a held piece** (`cutAwayHides`): one that is selected or being dragged
  stays in view and takes clicks, so a curtain dragged onto the near wall does not
  vanish under the hand. An unselected one stays gone and unpickable, so nothing is
  selected from behind the wall that hides it (the user's rule, 2026-09-30).
- **Quality** High / Fast — gates procedural normal/roughness maps
  (`lib/textures.ts`, zero assets) + soft cast shadows + ambient occlusion
  (N8AO/SMAA mount on `high` only). There is no floor reflection.
  High also adds a **bounce** term (`lib/bounce.ts`): the closed shell lets the key
  light in only through the windows, and a shadow-mapped rasteriser computes no
  interreflection, so an ambient light in the key's colour stands in for it, sized
  by glazing-to-floor area. A windowless room gets none. Fast gets none either — its
  key already passes through the ceiling.
- **Surfaces** are named on `Box` (`surface="wood" | "fabric" | "metal" | …`,
  `components/three/materials.ts`); casework takes the wood grain, upholstery,
  bedding and shades the cloth sheen. Sheen needs `meshPhysicalMaterial`, and three
  drops it silently on a standard one — `tests/sheen-material.test.ts` holds the
  hand-written materials to that. Lamp shades glow with the bulb inside them
  (`shadeGlow` in `lib/light-units.ts`).
- **Woven patterns** on soft goods (`lib/cloth-pattern.ts`, `clothMap` / `rugMap` in
  `lib/textures.ts`) ride on the finishes system's textures: a garment's weave — plain,
  bengal stripe, pinstripe, gingham, twill or herringbone — is a grey modulation over its
  colour, tiled per METRE because soft-goods lays its UVs by arc length, so a stripe is the
  same width on a shirt as on a coat. Every weave carries the yarn's own `heather` (a soft
  mottle and slubs along the weft, `HEATHER_DEPTH`), so even a plain shirt is not a flat
  panel, and a garment's figure goes no darker than `CLOTH_DEPTH` (0.8): shirting is two
  yarns close in tone, and the rug's 0.62 drew every striped shirt as a barcode. A rug's border,
  lattice or kilim bands are drawn on its own 0–1 top, sized to the rug's aspect so the
  border is as wide along the sides as across the ends.
- **Physical-only presets** (`sheen`, `clearcoat`, …) are listed by `PHYSICAL_SURFACES`,
  which is DERIVED from the presets in `materials.ts` rather than kept by hand — the satin
  wood's clearcoat put `woodSatin` on it beside the cloths. `Box`, `InstanceMaterial`
  and `FinishMaterial` all read it, finished or not, so a satin top's round legs keep
  their clearcoat.
- **Curtains** hang from rings on the rod: drawn, a pair of panels once 1 m wide, folds of
  uneven width and depth with a ring where each crosses the rod's line; open (main's
  `curtainOpen`), the cloth and its rings are gathered into a tied-back stack at each end.
  An open curtain covers no window, for the glass and the glow below alike.
- **Garments** hang with volume: 40–95 mm front to back (`clothesRail`), a body lens with
  sleeves as tubes standing proud beside it (`garmentLens`, `sleeveTube`), a soft valley
  where a sleeve meets the body (`SLEEVE_CREASE`), and folds that are shallow at the
  shoulders and open toward the hem, built from three seeded ridges at uneven spacing
  (`garmentFold`). Each kind is built in `DRAPE_VARIANTS` drapes, picked per garment by
  seed, so neighbours on a rail never repeat the same ridges; the rail groups its garments
  by kind, weave and drape in one pass, one instanced batch per group present.
- **Mirrors** reflect the room on High (`components/three/MirrorGlass.tsx`): a pane laid
  `PANE_LIFT_M` in front of the glass (`lib/mirror.ts`, read off the same form that draws
  the glass) using three's `Reflector`, which renders the mirrored view only for a mirror
  three is about to draw — out of view it is culled, seen from behind it returns early —
  and frees its target on unmount. Not drei's `MeshReflectorMaterial`: that renders every
  frame regardless of visibility and never disposes its targets. An oval's pane is the
  circle inscribed in the glass disc's 28-gon (`DISC_SEGMENTS`). On Fast the tinted glass
  is the mirror. The cut-away is asked again from the mirror's own eye: the Reflector
  draws from the camera mirrored through the pane (`mirroredEye`, `lib/mirror.ts`), and
  the plaster needs nothing — back-face culling asks that eye afresh — but the pieces the
  cut-away hides by state (`CutAway.tsx`'s colour/depth switch, the skirting's `visible`)
  register with `lib/cut-away-reveal.ts`, and the pass runs inside `withCutAwaySeenFrom`.
  So a mirror facing the near wall shows its curtain, while in a corner view the SIDE
  wall stays cut in the glass as its plaster does — the eye is mirrored across one axis
  only, and is still outside it. The mirror's OWN wall is exempt — its eye is behind that wall, so asking it would cut a sconce beside the glass that a real mirror shows (`cutInPass`). A stack of passes, so a mirror reflecting a mirror hands
  back the outer pass's eye. Clicks are untouched.
- **Glass** (`components/three/GlassMaterial.tsx`) is real transmission on High — the room
  refracted through the pane, its tint an ABSORPTION (`attenuationColor`), never `color`,
  which would tint the whole garden — and the old translucent sheet on Fast. Transmission
  costs one extra pass of the opaque scene per frame, run at half resolution
  (`transmissionResolutionScale`), and only while a transmissive pane is drawn. **A pane
  wholly behind a closed curtain draws the cheap sheet** (`lib/curtain-cover.ts`,
  `useWindowHidden`), so a fully curtained room pays no transmission pass at all. The test
  is strict on purpose — every sample of the glass covered, the curtain within 0.15 m of
  it, and the sight line past its edges accounted for — because drawing VISIBLE glass as
  the sheet is the worse mistake. Hidden curtains (`useStudio.hidden`) cover nothing. The
  same geometry answers the other way round: a curtain with daylight behind it glows a
  little (`curtainGlow`, `useCurtainBacklit`). Both hooks compute inside the store
  selector against a one-entry memo, so a pane re-renders only when its own answer flips.
- **Sets vary per piece, around their colour** (`lib/vary.ts`): every draw is
  `softHash(id, salt)`, so a room looks the same after a reload and a new draw never shifts
  an old one, and lightness offsets of a few percent keep each palette tone itself.
  Books (`lib/shelf-books.ts`) are boards, a spine and a set-back page block, of varied
  thickness, height and depth, with gilt or black bands, a leaning book or a short stack
  per shelf. Shoes (`shoePose`, `shoeTrim` in `lib/soft-goods.ts`) stand toes-out in
  pairs with a toe spring, a midsole and, on trainers, laces and a tongue held inside the
  box. Clothes take sleeves, a crease and a woven pattern, and a rug a border, lattice or
  bands with a fringe inside its declared length (`lib/cloth-pattern.ts` — grey
  modulations again, tiled by `clothMap` / `rugMap`). Curtains hang in folds from rings on
  the rod (`curtainCloth`, `curtainRings`). Not drawn, deliberately: a curtain lining,
  which nothing in the room can see.
- **Ground shadows** (`GroundShadows` in `Room.tsx`) are a drei `ContactShadows`
  bake, not a per-frame render — the scene is drawn into a depth target and
  blurred, which is far too expensive to repeat at 60fps for a room that is
  usually still. The pass therefore re-opens on a **window**: any committed
  change (parts, transforms, `hidden`, `dressed`, room shape) sets
  `frames={Infinity}` for ~300ms and `invalidate()`s each frame, because
  `frameloop="demand"` would otherwise leave the window open on a canvas that
  never paints. A single `frames={1}` bake is not enough: it is spent on the
  first frame after the re-render, which is not reliably the frame where the
  edit is on screen, and a deleted piece kept its shadow on an empty floor until
  some unrelated re-render happened to reopen the pass.
  **No stroke is in that bake.** drei's `<Edges>` and `<Line>` are a template quad
  that only their own material turns into a line, and the bake swaps every
  material — so each stroke drew as a 2 × 3 m sheet, invisible edge-on at rest and
  a dark streak through the floor once a carried piece leaned (a bed's edged legs
  were the visible case). Every stroke comes from `components/three/strokes.tsx`,
  which puts it on `STROKE_LAYER`: the main camera sees that layer, the bake's
  camera does not. `tests/strokes.test.tsx` fails on a drei stroke imported
  anywhere else.
- **Idle motion** (`Motion.tsx`, arithmetic in `lib/ambient.ts`). The only things that
  move on their own: a fan spins; a plant sways and shivers; a curtain lifts off its window;
  dust hangs in a sunbeam; after dark a candle flickers. Everything the air moves reads one
  shared breeze (`gust`: a slow swell, squared toward long lulls), so a plant and the
  curtain beside it stir together. The ceiling light is flush to the slab and does not swing.
  · **Every one of them keeps the canvas drawing** (`frameloop="demand"` needs a shared
    60 Hz ask, `useMotionTick`), so each is gated as narrowly as it can be. **View → Display
    → Gentle motion** (`useStudio.ambient`, persisted, on by default) stills all of them,
    and prefers-reduced-motion stills them whatever it says — one answer, `useStill`, so the
    switch cannot miss one; stilled, a group goes back to rest and the canvas goes idle. A
    hidden tab asks for no frames.
  · **A curtain** (`Billow`) turns about its rod's line by `curtainLift`, which is ONE-SIDED
    and negative: cloth against a window can lift into the room and can never swing back
    through the glass (turning about +X by a positive angle sends the hem to −Z). It stirs
    only on High and only while backlit — over a window, by day — because curtains are in
    most furnished rooms and an ungated one kept every such room drawing day and night.
  · **Dust** (`components/three/SunMotes.tsx`) is a few dozen additive points per window,
    on High, while the key light is the sun, through every visible, uncurtained window the
    sun shines in through (`beamDirection`). The beam runs from the glass to the floor, the
    room's outline (`exitDistance` against the footprint polygon, so a low sun's dust never
    hangs outside a wall the cutaway hides) or 3 m. A mote wanders and slowly sinks, fading
    out at the bottom and in at the top so the wrap never pops. It does not cast, write
    depth or take clicks.
  · **Not built, deliberately: a slow camera drift.** It fights the orbit controls the
    moment someone reaches for them.

### Studio chrome — where a control lives

**Three slots, defined once in `components/studio/CanvasChrome.tsx`, used by both
tabs.** The studio reached seven floating clusters, was consolidated to four, and
four was still three more than either tool this was measured against — Drafted and
Spline both leave bottom-left, bottom-centre and bottom-right empty (Spline's lone
exception is its axis gizmo). Danmu used all of them, on both tabs, with each tab
choosing differently.

| Slot | Holds | 3D tab | 2D tab |
|---|---|---|---|
| `CanvasTools` top-centre | What you do TO the room | `TransformToolbar` · `CatalogToggle` (a phone's Add is its toolbar's, so no toggle) | Comfort-zones toggle |
| `CanvasDay` under the tools | The one setting you scrub rather than press | `DayStrip`: the day painted as a sky, a sun that morphs into the moon (`lib/day-strip.ts`) | — |
| `CanvasView` top-right | How you look at it, plus undo/redo | `UndoRedo` | `UndoRedo` · zoom / rotate / fit |
| `CanvasAide` bottom-right | At most ONE thing | `ViewGizmo` | `ComfortLegend`, only while shading is on |

`CanvasDay` is a second row of the tools slot, not a fourth slot, and the Library dock
sits below it (`CatalogPanel belowDay`). Bottom-left and bottom-centre are **deliberately empty**. If you are reaching for
a fourth slot, the answer is a rail.

Three things left the canvas to make that true:

- **Help** → the top bar (`StudioHelp.tsx`). A 30px button pressed about once per
  user was holding a corner permanently, with its own `--z-canvas-hint` rung so no
  panel could bury it. The one-time coach marks that used to pop up after the first
  drag and the first wall-selection are **deleted**: the copy pass of PR #158
  (`6d7bf0c`) removed every unsolicited tip, and help opens only when someone asks. Both tabs' shortcut content lives in that one file, because the two
  used to describe the same app differently.
- **The selection bar** → the Inspector's header (`SelectionHeader.tsx`). It was a
  second surface answering the question the Inspector exists to answer. It now
  appears only for a **set or a group** — one selected piece is the Inspector's
  normal state and needs no banner.
- **The room dock** → the left rail. See below.

**The 2D tab's chrome was owned by `PlanView`** — 1,072 lines of drawing code that
also held a help card, a zoom toolbar and a legend — while the 3D tab's lived in
its page. That split in ownership is *why* the tabs drifted: nobody comparing them
was looking at both. `PlanView` now exposes a `PlanViewHandle`
(`zoomIn`/`zoomOut`/`fit`/`frameSelection`) and reports `{ zoom, hasCutOff }` upward (the page
rotation and its `rot` are gone — the plan never turns); the chrome is `PlanChrome.tsx`, rendered by the page. The
drawing still owns its transform, because wheel, pinch and drag all write it.

The help card is the exception, and it took a second round to finish: it went to
`PlanChrome.tsx` in that move and stayed there, so the two halves of ONE card sat in
two files — the paragraph above describing the hazard, in a codebase still shaped by
it. The plan half went a whole release without the group naming Catalog and Library,
because nobody comparing them was looking at both. **Both halves live in
`StudioHelp.tsx` now**, next to each other, and the group that names where the two
lists are is one shared component rather than a paragraph in each.

### The left rail — state first, then sections

`PartTree` is now a **sectioned scroll column with a pinned footer**, which is
Drafted's rail finished rather than a new idea: each section states what it holds
and closes when you are not using it.

- **The room's health is a permanent chip at the top**, not a panel behind a
  button. `analyzeRoom` already recomputed on every scene change; the only thing
  wrong with it was that you had to find a dock in the corner of the canvas and
  open a tab before it would tell you. Sage *"Room checks out"* or a
  severity-coloured count. Its panel (Check / List / Layouts) is **fixed and
  measured off the chip**, not absolutely positioned — a 260px rail with its own
  scroll box clips an absolute card, the same reason and the same fix as
  `ui/Select.tsx`'s portalled listbox. It opens to the *right* of the rail so the
  room a finding flies to stays visible.
- **Sections**: Room (dimensions; **Re-scan** is a refresh icon in the section's header,
  so it survives the section being closed) · Style (themes) · **Catalog** (search +
  the listbox, with the piece count as its meta, and it takes the leftover height).
  Room and Catalog start open, Style closed. Above them, with the health chip, sit
  **Fix** and **Ideas** (`RoomTools.tsx`). `RailSection.tsx` owns the
  header — a real `<button>` controlling a
  region, with the count in `.section-meta`. Open/closed is **local, not
  persisted**: which drawer you left open is not a preference worth carrying
  between rooms, and `partialize` should stay about how the room *looks*.
  **View is behind the top bar's View button now** (`ViewMenu`), described under the top
  bar below. For a while it was the right rail's last section.
  **A rail section's body is inline, never a popover.** `ViewOptions` shipped for
  a while as a "Look" button opening a 300px absolute card inside a 260px rail:
  it was cut off down the left by `PartTree`'s own scroll box, and it was a
  disclosure inside a disclosure. If something in a rail genuinely must float,
  it goes `position: fixed` and measured, like the room report and
  `ui/Select.tsx` — but the first question is whether the section header is
  already the affordance.
- **The left rail no longer carries an Add button.** A `+ Catalog` button used to be
  pinned to its bottom edge; Add is the right rail's now (the footer, or the empty
  Inspector below), so the verb sits beside the piece you are editing instead of
  diagonally across the window. The section says *Catalog*, not *furniture*: it lists
  doors, windows, curtains, appliances and lighting too.
- **Re-scan moved here** from the top bar: it changes what is *in* the room, not
  how the app is framed.

### The right rail — the selection, or the room at a glance

`SelectionHeader` → `Inspector` → the pinned `RailFooter`. It had no heading of its
own for a while, and the paragraph describing it was filed under *The left rail*
above, which is how the only canonical statement of one rail's composition came to
sit under the other's name.

- **With nothing selected, the Inspector is a mark, a line and the room's two verbs**
  (`EmptyInspector.tsx`): a *Details* heading, *"Click a piece to style it"* (*Tap* on a
  touch screen), a hint that Add brings something in from the Library, and then **Add**
  and **Start over** (the latter only once there is something to start over from; on a
  phone Add is the toolbar's, so only Start over can appear).
  It was once the words *"Nothing selected"* over 700px of blank column, then for a
  release a room-at-a-glance card plus two shortcuts into the left rail (Restyle,
  Resize). Those were cut in review because a panel seen before every pick should
  not read as instructions, and the left rail already holds both edits under their
  own names. Add lives here because `RailFooter` renders nothing with no
  selection: a second Add pinned under the same prompt would be the same verb twice.
  With a selection the pinned footer holds Delete (or Done, for a wall), Add and Start over.
- **View left this rail for the top bar's View button.** It was the last section before the
  footer, and it filled the no-selection state by standing in for an empty state the
  rail did not have. Three values set once and never touched again were sitting under
  the panel people actually came to edit. The reason once given for putting it on
  this side is worth keeping as a warning: it was filed as *"about how the SELECTED
  piece renders"*, and `ViewOptions` never reads `selectedPartId`.

**Both rails collapse** (`railLeftOpen` / `railRightOpen`, persisted next to
`showGrid`). Two fixed rails spend 45% of a 1280px laptop on chrome in an app whose
product is the 3D view. A collapsed rail keeps its `<aside>` and its toggle — the
control that reopens it is always where the rail was — and a **stacked** layout
never collapses, because there the rails are content below the room rather than
chrome beside it.

**A collapsed rail is an icon strip, `--rail-closed` (44px) wide, not an empty
band.** VS Code's activity bar, Material 3's navigation rail ("should not be
hidden"), and Figma's and JetBrains' tool-window stripes all make the same choice:
a shut panel keeps one icon per thing it holds, and each icon is a way back in that
lands on what it names. The **left** strip is Room, Style and Catalog (with the
piece count as a badge), then the room-health dot. The dot is the one thing that
must not be hidden with the rail. The **right** strip is the current selection, lit,
when there is one, then **Add**. Pressing Style opens the rail *on Style*: the
request goes through `lib/rail-intent.ts`, and `PartTree` opens that section,
scrolls to it and moves focus to its header, because the strip button that was
pressed has just unmounted. Every icon has an `aria-label` and a **side** tooltip
(`Tooltip placement="left" | "right"`), since a bubble above or below one icon
covers the next one down, the one the pointer is moving to.

### The studio top bar — four controls, no primary

`Rooms / <name>` as a breadcrumb, the tab switcher, then **View** (an eye icon) · `?` ·
room switcher · **Export**. View (`ViewMenu.tsx`) holds how the room is drawn on
this device (floor grid, decor, sounds, and High / Fast quality; decor is off by default and the light is not here, it is the day strip) and links to Settings for units,
detection and storage. Those are app settings, and a second copy of them here would
be a second place to keep in step. View and Help sit together because they are
the same kind of control: one you open, read and close. Every top-bar popover (View,
Help, Export, and the phone's More) shares its dismissal (`usePopoverDismiss`): a
press outside, or Escape, which returns focus to the trigger. So opening one closes
whichever was open, rather than stacking Help's card over View's. It was undo/redo, a room switcher, Rescan, Save file and Snapshot — with
Snapshot styled as the primary action, which downloading a PNG is not. Undo/redo went
to `CanvasView`, Rescan to the rail, and every "take this away with you" action
collapsed into one `ExportMenu.tsx`: the 3D snapshot (3D tab only — it captures that
view), the floor plan as a PNG and as an SVG, and the room itself as a `.danmu.json` (rows *This 3D view*, *Floor plan*, *Floor plan for print (SVG)*, *Room file*). Once a room has had real work put into it (`lib/backup-nudge.ts`), a one-time toast offers *Save a backup file*, because a room lives only in this browser and the file is the one copy that outlives it. Those were three
actions in three places at three visual weights, which is how you end up not knowing
the other two exist. The scene file is last in the menu and labelled as the one you
can open again, since that is what separates it from the pictures.

There is deliberately **no furniture CSV**. It existed, and was retired: a spreadsheet
writer with formula-injection escaping is careful work aimed at the wrong target, and
non-negotiable 6 forbids reinstating the carpenter spec — a parts list minus the
prices is what that was. The Room panel's on-screen list and its plain-text **Copy**
are what serve "communicate a plan", and they stay.

### Phones and tablets — branch, don't scale

Below 1024px the studio is **not the laptop layout made smaller**. Flutter's adaptive
guidance names the mistake exactly: *branch on the window size, don't scale*. Every
choice below is taken from a platform's published guidance rather than invented here,
and `components/studio/shells/SheetShell.tsx` carries the same list at its head.

| Window | Shape | Source |
|---|---|---|
| 1024px and up | `DockedShell`: two rails beside the room | — |
| 600–1023px | **One docked pane** beside the room, with **Room · Details** tabs; selecting a piece turns to Details | Material's *supporting pane* canonical layout, at the medium and expanded window classes |
| under 600px | **The room full-screen**, a one-row app bar, a toolbar under the thumb, and **one nonmodal sheet** that rises from the toolbar | HIG § Sheets, § Toolbars; Material 3 bottom sheets and the Expressive docked toolbar |

The breakpoints are Material's window size classes (compact under 600, medium
600–839, expanded 840+), not numbers picked to fit one phone. `usePhoneStudio()` and
`useStudioLayout()` in `NarrowViewportBanner.tsx` are the only two questions anything
asks about width.

**The phone, piece by piece.**

- **App bar: one row.** Back (which is also the way to another room), the room name,
  the 3D · 2D switch, and **More** (⋯) for help and export. Apple's compact navigation
  bar and Material's small top app bar are both one row. The laptop's bar wrapped to
  three rows. No wordmark on this bar: the HIG says not to title a screen with the
  app's name, and on a phone that name was costing the room's.
- **A toolbar, not a tab bar.** Apple: *use a tab bar to support navigation, not to
  provide actions.* Room, Add and View are things you do to this room, so they are
  toolbar items. Material 3 Expressive retired the bottom app bar for the same docked
  toolbar.
- **View is its own sheet.** The toolbar's View button used to open Details, where
  View's controls sat under an empty Inspector. With those controls behind the
  laptop's View button, the phone gets a View sheet of its own rather than a row in More:
  a sheet is how this layout shows controls, and More is for leaving (help, export).
- **One primary action, and it is Add.** Apple: specify one primary action. Material:
  one FAB, for the primary or most common action.
- **The toolbar changes with the selection.** Tap a sofa and it offers the sofa (its
  name opens Details) and **Done**. Canva and IKEA Kreativ do this on a phone: the
  tools for the thing you touched, under the thumb that touched it.
- **Selecting does not open the sheet.** On a phone, a tap on a piece is also how you
  start dragging it. A sheet that rose on every tap would cover the room exactly when
  the room is in use.
- **The sheet is nonmodal** (HIG: people *affect the parent view without dismissing
  the sheet*), so you can recolour a piece and watch it change. It has two detents, about
  half (`--sheet-half`) and nearly full (`--sheet-top-gap` short of the top, so some
  room always shows). A grabber cycles the two when tapped (HIG), and there is a
  **visible close button** beside it, because NN/g's testing found a grab handle alone
  *easy to ignore*. The sheet rises from the toolbar's top edge, not the screen's, so
  switching Room ↔ Add ↔ View never means closing first. **One sheet at a time**:
  panels replace each other and never stack (NN/g, HIG). Where a released drag
  settles is `lib/sheet-detents.ts`, which reads the same two tokens the stylesheet
  draws. **View is the exception:** four switches and a picker, so its sheet is as tall
  as they are (`.sheet[data-fit]`) with one open height, and its grabber closes it. At
  55% it was a band of empty paper over the room.
- **Targets.** Toolbar items are 56px tall, past Apple's 44pt and Material's 48dp,
  because the bottom edge is where Hoober measured touches landing least accurately.
  They stop at 128px wide, so three items never become three slabs.
- **Gestures replace chrome.** The plan's zoom and fit box is gone on a phone,
  because pinch zooms and a finger pans. The Help card says *tap*, and a tapped
  piece drops into the first clear spot, because there is no cursor to drag from.

**The web half of it**, where the platform guidance stops:

- `viewport-fit=cover` plus `env(safe-area-inset-*)` on `body` and on the toolbar's
  bottom padding (WebKit, *Designing websites for iPhone X*). **Only there:** the sheet
  rests on the toolbar, so an inset inside the sheet too was ~34px of blank paper.
- `100dvh` for the studio's height (web.dev, *viewport units*), minus the top inset.
- **Bars in flow, never `position: fixed`.** The toolbar is a grid row. Fixed bottom
  bars are what iOS Safari's collapsing toolbar is reported to misplace (iOS 26).
  That report is **unverified here** and the workaround costs nothing, so it holds
  until a real phone says otherwise (`docs/visual-check.md`).
- `overscroll-behavior: contain` on the sheet body, so scrolling a panel to its end
  does not scroll the page. `touch-action: none` on the sheet's head, so a drag
  resizes the sheet rather than scrolling it.

Sources: Apple HIG,
[Sheets](https://developer.apple.com/design/human-interface-guidelines/sheets),
[Toolbars](https://developer.apple.com/design/human-interface-guidelines/toolbars) and
[Tab bars](https://developer.apple.com/design/human-interface-guidelines/tab-bars);
Android,
[window size classes](https://developer.android.com/develop/ui/compose/layouts/adaptive/use-window-size-classes)
and [canonical layouts](https://developer.android.com/develop/ui/compose/layouts/adaptive/canonical-layouts);
Material 3 Expressive,
[docked and floating toolbars](https://github.com/material-components/material-components-android/blob/master/docs/components/DockedFloatingToolbars.md);
Flutter, [adaptive and responsive design](https://docs.flutter.dev/ui/adaptive-responsive/general);
NN/g, [Bottom sheets](https://www.nngroup.com/articles/bottom-sheet/);
WebKit, [Designing websites for iPhone X](https://webkit.org/blog/7929/designing-websites-for-iphone-x/);
Baymard, [line length](https://baymard.com/blog/line-length-readability) (the 70ch measure
in *Nothing spreads wide*).

### Glasshouse on a laptop — docked panes on a wash

From 1024px up (`DockedShell`, `.split--glass`) the room and both rails are panes
standing `--pane-gap` apart on `--studio-wash`, a gradient built from paper tokens
only, so nothing sits on a surface darker than `--paper-3`. The rails stay docked:
the room is never under them.

- **Rails are glass by tint, rim and shadow, never by `backdrop-filter`.** A filter
  makes its element the containing block for `position: fixed` descendants, and four
  things in the rails (Select, room report, tooltip, colour-mixer scrim) place
  themselves in viewport coordinates. Nothing moves behind a docked pane anyway.
- **The blur is on the chrome over the room**, where the room moves behind it.
- **Clay** inside the rails: buttons raised (`--clay-raise`), fields and segmented
  controls pressed in (`--clay-well`). `--edge` stays the boundary; clay is a finish.
- `prefers-reduced-transparency` gets solid panes in the same layout.
- A row of number fields is `.fields-row`, sized from its longest value
  (`fieldMinWidth`), so a narrow rail moves a field to the next line rather than
  printing "6.0" for 6.00. The sweep's `cut` rule catches a field's value wider than
  the field, which inputs do not report as text overflow.

### Floating chrome — one pill per group

Everything that floats over the room on either tab is a `.chrome-pill`: undo/redo,
the plan's **Zoom** and **Fit**, the 3D tab's Move / Scale / Rotate (a
segmented pill, `.chrome-seg`), Snap, Add and Comfort zones. The camera switcher (`ViewGizmo`: **Corner / Front / Top** as words in one segmented pill, glyph-only 40px cells on a phone or a canvas under 360px; `free` is not a button, it is what orbiting sets and leaves all three unpressed) and
the comfort legend wear the same rim and lift at card corners. It replaced an
outlined box around outlined buttons, which put two boundaries on every control.

- **The container carries the rim, the controls carry none.** The rim is
  `--hairline-strong`, not `--edge`, because a pill is not pressable: each control
  inside is identified by its own glyph or word (≥ 7:1), and a pressed state is a
  filled capsule — `--ink` for the chosen mode, `--accent-tint` for a toggle that is
  on (Snap, Comfort zones, an open Add). Standalone controls keep `--edge`.
- **Readouts hold a width** (`.chrome-pill__readout--zoom` 9ch, `--deg` 4ch) in
  tabular figures, so − and + do not move under the pointer as the number changes.
- **Pills are handed straight to the canvas cluster, never boxed together.** A box
  around two pills is one flex item, so on a cramped canvas it drops below its
  neighbour whole and then folds again inside itself. A rule between groups is the
  gap now; the one `.chrome-pill__rule` left sits inside a pill, beside Fit, where no
  neighbour can hide and strand it.
- Heights: 30px controls in a 38px pill; 40px in a 48px pill on a phone, where the
  mode strip and undo/redo are the only chrome.
- On a laptop the pills are frosted (`.split--glass`, with a lit top edge); on a
  tablet or phone they are solid paper.

### Other studio tools
- **"Use my own size"** — the fit check, asked from the Library (`lib/fit-check.ts`,
  reached through `addPieceToRoom`'s `ownSize`). The gap between "I like this layout"
  and `PRODUCT.md`'s *confidence to commit* is one question: does the sofa on the shop
  page go in THIS room, with what is already in it? Type the piece and its size into
  the Library search ("sofa 228x95x83cm"), press it, and the geometry engine answers by
  adding it — at the spot where it fits, or not at all with the reason — no backend,
  no scraping, no model.
  **It used to be its own tab, "Will it fit", in the Room panel, and it was retired on
  2026-09-30 by the user's call** that a separate form for it felt like a gimmick. The
  form asked for a kind and three numbers the Library search already reads, then
  answered in words and offered **Put it there** — which is simply adding the piece.
  So the question moved to the one place a piece is added, and the answer became the
  add itself: a piece that fits lands where the check put it (with a toast if it is
  tight), one taller than the ceiling or with nowhere clear to stand is refused with
  the sentence the tab would have said. Floor pieces only; a wall or ceiling piece at
  its own size is placed the ordinary way and meets the space bound below, because
  this is a floor question. The engine itself was kept unchanged.
  It computes almost nothing itself: it asks `solveLayout` to seat the piece with every
  existing piece **locked**, ends on `layout-settle` the way both scene paths do, then
  asks `analyzeRoom` what it thinks and keeps the findings naming the candidate. Two
  properties come free from composing it that way — the spot it suggests is one the room
  report agrees with (which §4's conformance test pins), and a "no" is a no by the same
  rules the rest of the app judges a room by. Locking is the premise, not an
  optimisation: the user is asking whether the piece fits their room, not whether their
  room could be rearranged around it, and **Fix** / **Ideas** are already the other question.
  Four answers: **fits**, **tight** (it goes in, something is tighter than the
  guidelines like), **no room** (and then it says the largest clear rectangle of floor
  the room does have), and **too tall**, which is judged on its own because no
  arrangement of the floor can help with a ceiling.
  Two checks it makes itself rather than reading off the report, both because the two
  have opposite error budgets — a panel must avoid crying wolf, a fit answer must avoid
  a false yes. **Containment** — the report does now have findings for a piece that is
  outside (`outside` / `overhang`, § H.16b), but it asks them through `roomContainment`,
  which forgives `ROOM_FIT_SLACK_MM` — 5 mm a face — so a snapped corner on the boundary
  is not called a defect. This gate is the full `dimMM`; without one at all, a sofa
  parked through the wall of a too-small room came back "fits". And **overlap**, because
  the report's clash rule is a generous share of the smaller footprint so an ordinary
  dining set is not called a collision; without it, a sofa 31% inside a bed came back
  "a bit tight". The overlap gate defers to `tucksUnder`, whose polarity reads
  backwards at a glance: TRUE means the pair MAY share the square metre (a chair tucked
  under its table), so those are the ones to skip.
  **`checkFit` clamps nothing on the way in**, so a size outside the kind's range is
  answered as typed. On the Library path the search row has already brought the size
  into range (`resolveQuerySize`) and SAYS which axes it overruled, beside the number —
  so what is checked is what would be stored, and the user was told first.
  **A curtain is not bounded by the room but by its wall** (`lib/space-bound.ts`), and
  that is a second rule the same day produced: the user's ruling was *"don't allow if
  it's wider than the available space."* A wall piece may be no wider than the wall it
  hangs on; anything else no wider than the room reaches at its angle — the drag's own
  `roomIsWideEnough`, solved for one side, so the size fields and the drag cannot give
  two answers. It REFUSES and says why ("Curtain can be at most 2.95 m wide here. That
  is the whole length of the wall it hangs on."), rounded down so the quoted number is
  itself allowed; it never resizes. Three callers: the Inspector's size fields (the
  arrows stop at the limit, a typed size past it is not written, the sentence sits
  under the fields), and every add — an unaimed wall piece too long for the wall it was
  offered is tried once on the room's longest wall first, an aimed drop is never moved.
  Only a GROWING axis is refused, so a piece already over its space (a file from
  elsewhere, a wall dragged in under it) can still be shrunk and edited. Height is not
  bounded here — `clearance.ts` reports a tall piece, per rule 2.
  Two things worth knowing about the search. The starting POINT matters more than the
  RNG seed, because the inertia term charges for movement so every run from one origin
  explores the same neighbourhood. Starts are spread over `room-bays`' rectangles of
  real floor. Seeded only at the largest bay's centre, a dining chair in a room whose
  table sits in that centre started inside its own anchor and every seed agreed on
  burying it there — "no room" for a chair in a room with a table in it.
  And the cost is bounded deliberately, because this runs on a button press. Eight
  attempts at 400 anneal steps (`solveLayout`'s own 1600 is tuned for rearranging a
  whole room; here one piece moves and the rest are locked), with a room report on the
  four cheapest placements. Measured on a ten-piece room: 42 ms for an obvious yes and
  ~330 ms for one it has to work at, against 1.3 s for the first version — which was
  fourteen full-length solves with a report on every one, i.e. a frozen tab.
  **Cost sorts the candidates; the report decides between them.** Those rankings are
  not interchangeable, and swapping them cost a regression worth recording: for a pair
  `sharesFloor` exempts — a dining chair and its table — the solver's cheapest answer
  was the chair at the table's dead centre, since the relation distance is zero and the
  overlap it exempted cost nothing, while the report called that same placement a clash.
  Ranking on cost alone therefore answered "no room" for a chair in a room with a table
  in it, all over again. **That exemption is a TOLERANCE now, not a blanket pass** —
  `TUCKED_CLASH_SHARE` moved to `lib/layout-rules.ts` beside `sharesFloor` itself and
  the overlap term charges the excess above it, so dead centre is no longer free and
  the report and the solver agree about where tucking ends (`lib/layout-settle.ts`
  is a third reader of `sharesFloor` and deliberately consults neither — its own
  bar is a 2% touch epsilon, not a clash test). The ranking here stays as it is: it
  was the right answer for a second reason (the report prices things a single cost term
  never will), and this was only ever one of the three places the missing bar surfaced —
  the others being Room check flagging a solved room, and a scattered search burying a
  chair in 4 of 120 raw solves (8 of 40 counted over the shuffle offer pipeline —
  two harnesses, both named at the overlap term in `lib/layout-score.ts`).
- **The room report offers, it does not just report** (`RoomTools.tsx` `CheckPanel`).
  An earlier pass fixed how the panel *sounds* — findings badged FIX / TIGHT / NOTE
  in tracked caps became "Worth fixing" / "A bit tight" / "Note", which
  is the same information said the way the rest of the product talks. What it could
  *do* was still nothing: it named a problem, offered to select the pieces, and
  stopped. The only way to act was the whole-room **Fix** in the left rail, which
  is a bigger move than most findings deserve — it rearranges nine pieces to answer a
  question about two.
  So each finding the solver can act on carries **Try a fix**, which runs the same
  solver confined to the pieces that finding names by locking everything else. That
  confinement is the honest part: someone asking about one tight walkway has not
  asked to have their room rearranged. When the confined solve finds nothing it says
  so and names the wider move, rather than being a button that quietly does nothing.
  **Which findings get one is not decided in the component.** `RULE_HANDLING` in
  `lib/layout-score.ts` answers it, because that is already the table saying which
  cost term implements each rule, and it distinguishes two questions that have
  different answers: `reach` has no `scoreLayout` weight (it needs the clearance
  field) yet is still fixable, because `solveLayout` scores it over the finalists
  through `navigabilityCost`. Three findings deliberately get no button — a piece
  taller than the room is a *size* and the solver cannot resize, a crowded room needs
  a piece removed rather than moved, and nothing costs turning space at all.
- **Adding pieces is ONE surface** (`CatalogPanel.tsx`) — a docked, non-blocking
  strip holding the searchable, grouped library: drag a row onto the 3D floor, or
  click to drop it at centre. Two triggers open it and both live in `useStudio`
  (`catalogOpen`): `AddPiecesButton` in the right rail (its footer, or the empty Inspector) and
  `CatalogToggle` in the canvas toolbar. The panel docks on the **right**, the same side as both of
  them — pressing a control on one side to have a list appear on the other is a trip
  across the product.
  **There is no "Describe it" tab, and its worth was kept rather than deleted.**
  A tab beside the library read as a way to reach models the library does not have,
  which non-negotiable 1 forbids and no procedural catalog can do — every piece is a
  `Shape` this app draws and there is no mesh download path. What was real under it
  was `lib/shape-search.ts`, and it is on the ordinary search box now: `rankLibrary`
  scores tokens and folds synonyms, so "couch" finds the sofas and "carpet" the
  rugs, with the old substring match kept underneath as a fallback because a
  half-typed "ward" scores nothing and is still a fine substring of Wardrobe; and
  `sizeFromQuery` reads sizes out of the same words, so "rug 160x200cm" arrives at
  that size, through `clampDims` as always. Each row shows the size IT
  would arrive at, which is not one number for the whole query — a 4 m sofa is legal
  and a 4 m mirror is not. `LibraryPicker` resolves that BEFORE handing the item to
  a host, so the click path, the drag payload, the Shift-marked set and the swap
  modal cannot disagree about what a query meant.
  **A bed was the one shape where a mattress size arrived wrong, and the parser was
  not the culprit.** `parseDims` reads "160x200" as first × second and
  `sizeFromQuery` sends them to `dimMM[0]` and `dimMM[1]`, which is width × depth and
  correct for every shape here — beds included. Five consumers say so: `Inspector`
  labels the three fields `['Width','Depth','Height']`, `BedGeo`'s headboard spans
  `dimMM[0]` with a double's two pillows side by side across it, the bedroom seed
  pushes the bed off the wall by half of `dimMM[1]`, and `dimension-ranges.ts`'s own
  header reads `[W, D, H]`.
  What disagreed were the two DATA tables. The catalog held Single `[1900,1000,600]`
  and Double `[2000,1600,600]` — read under the convention above, a double 2.0 m wide
  and 1.6 m long — and `dimension-ranges.ts` matched them, with `bed-double`'s floor
  at `[1800, 1350, 300]` where the 1350 is a UK double's WIDTH sitting in the depth
  slot. So "queen bed 160x200cm" produced a correct 1600 width that a transposed
  1800 floor then clamped up, and the reported `[1800, 2000, 600]` was a clamp doing
  its job on a table that was wrong.
  Both tables are un-transposed, the ladder is EU standard and every rung 2000 long —
  Single 900, Double 1400, **Queen 1600** (new; it is the size the bug report named),
  King 1800 — and `scene-spec.ts`'s detection default went with them.
  **The comment is the part worth keeping.** It read "a king is WIDER than a double,
  which is `dimMM[1]`'s job", and that sentence is why the transposition survived
  being looked at: the wrong belief was written down beside the numbers it produced,
  so every reader who checked the numbers against the comment found them consistent.
  A 2000×1600 "double" also renders as a plausible but OVERSIZED bed rather than a
  broken one, which is the other half of it — 1600×2000 and 2000×1600 are both
  plausible bed numbers. `tests/shape-search.test.ts` asserts the fixed behaviour on
  a **single** as well, because 900×2000 transposed is 2.0 m wide and 0.9 m long and
  that is not a bed at any glance: the asymmetric fixture is the one that cannot hide
  the defect.
  It was two surfaces until they were merged: a 520px modal from the rail over
  `PART_LIBRARY` + product presets, and a canvas strip over `PART_LIBRARY` alone.
  Same feature, two component trees, **two different item lists** — and only the
  strip could drag onto the floor while only the modal could take a described
  piece. The strip won because a modal covers the room you are placing furniture
  into, which is also the drop target. `LibraryPicker.tsx` now owns the one list and
  takes `columns` / `draggable` / `initialQuery`, so the dock and the swap modal
  cannot drift apart
  again. Both tabs take the drop (`Room.onDrop`, `PlanView.onDrop`, one
  `addPieceToRoom`); `draggable` is off only on touch and in the swap modal.
- **A Library drag over the 3D room shows a ghost where the drop will land**
  (`components/three/DropGhost.tsx`). The browser hides a drag's payload until the
  drop, so the row parks what it carries in `lib/drop-carry.ts` on `dragstart` and
  clears it on `dragend`. The ghost's pose is `planPiece` (`lib/add-piece.ts`) — the
  drop's own computation with the write taken out, so `addPieceToRoom` is literally
  `planPiece` plus the write and a lamp over a desk previews ON the desk, a sofa aimed
  at a taken spot previews at the clear spot it will move to.
  `tests/drop-ghost.test.ts` holds plan and drop to each other over every Library
  piece at five aims. **It wears what a carried piece wears, by the same
  components:** the body at `GHOST_OPACITY` (0.78 — 0.45 read as "too ghostly"),
  standing on `Highlight`'s base under `SizeTag`'s W × D reading (`DragTag.tsx`
  exports both the tag and its lift, so a drag and a ghost cannot hold the tag at two
  heights). A drop that would be refused turns the base red and the tag to
  `blocked`, exactly as a refused drag does, with the reason beside the pointer
  (`DropGhostSay`); the body itself is not tinted. **It moves without React:**
  `dropCarry`'s listener writes the pose onto the group and invalidates, and React
  renders only when what is SHOWN changes (`ghostLook` / `sameLook` — another piece,
  refused or not). The aim is planned through `lib/frame-gate.ts`, a LEADING
  once-a-frame gate: the first `dragover` of a frame plans at once and later ones
  collapse into one run with the newest pointer, where the trailing rAF it replaced
  put every plan a frame late and the draw a frame after that. Not at all while the
  aim stays within a centimetre. The body is the real `PartGeometry` with cloned,
  faded materials (walked once per piece, not per move), no shadows, no lights and no
  raycast. In 3D the browser's own drag picture — a copy of the Library row riding
  the cursor — is blanked (`LibraryPicker`'s `ghostedDrag`, a 1 × 1 transparent
  image), because the ghost IS the picture there; the plan keeps the default, having
  no ghost. **A pointer add hands the keyboard to the room:** after a drop or a
  click-add, focus moves to the studio surface (`focusStudioSurface`), so Delete /
  Backspace act on the new, selected piece instead of landing on the Library row,
  which the single-key gate (`studioSurfaceFocused`) rightly ignores. A keyboard add
  (Enter on a row, `detail === 0`) leaves focus where the user is, and a drag nothing
  took (`dropEffect: 'none'`) moves nothing. `tests/library-keyboard-after-add.test.tsx`
  holds all of it, including Backspace in the Library search still editing the search.
  Mouse only, as the drag is.
- **Changing which model a piece uses is ONE surface** (`RegenerateModal.tsx`),
  reusing the same `LibraryPicker` as the Add flow and seeding its search with the
  piece's own name through `initialQuery`, so opening it on something called "office
  chair" is already showing office chairs — which is what the deleted Describe-it
  tab did with the same string. It was two
  buttons — "Swap model" and "AI refine" — which were the same feature twice, and
  the second advertised an AI that does not exist here: matching is local token
  search (`lib/shape-search.ts`), instant and offline. The modal hands the swap
  back to the caller, because re-grounding the piece for its new dimensions and
  mount type is physics the Inspector owns (`lib/swap-model.ts`). The swap **fits or
  says so**: it checks the contained spot, tries a quarter turn when the new piece
  would go through a wall (toast *"turned to fit"*), and refuses, leaving the old
  piece as it was, when neither turn fits.
- **One-tap themes** (`lib/themes.ts`) — recolour **every** piece (scanned ones too;
  they used to be skipped as locked) and set a matching lighting mood, plus the hour
  where the theme names one. **Four, not five**, and the chip reports the colours
  rather than the mood. Both halves answer one report: "some of the lighting and the
  style override each other". The override was real and mutual — `activeTheme`
  tested `t.lighting === lighting` alongside the colours, so moving the light
  UNTICKED the theme while the room stayed every colour that theme had painted it,
  and the section header stopped naming it. Pressing a swatch moving the light is the
  feature (one tap, whole look) and is the feature; the reverse never was (the light is
  the canvas's day strip now, so the two controls no longer share a drawer). The merge took `Coastal` and `Studio Loft` — two
  of the five offering the same `cool` mood — into `Cool Neutral`, keeping Coastal's
  sage accent and Studio Loft's charcoal case goods.
  **One claim about that merge was wrong and the measurement is in
  `tests/themes.test.ts`.** The reason given was that the two were near-duplicates
  on colour as well as on mood; mean `deltaEOk` over the tones each theme applies
  puts them at 0.304, the third most DISTINCT pair in the original five, while the
  closest pairs are `warm-min`/`coastal` at 0.073 and `heritage`/`afro-mod` at
  0.078. The metric is the wrong instrument rather than the set being wrong — it is
  dominated by lightness, so two pale palettes score as similar even when one is
  beige and the other sage, which is a difference anyone sees instantly because a
  whole-room hue shift is loud at a small per-colour distance. So the merge stands on
  the lighting overlap, which is the half of the report that was about overriding, and
  the test pins the thing that needs no threshold: no two themes may paint the same
  room. A tuned threshold is a record of today's palette wearing a gate's clothes.
  The mood criterion is **not** fully satisfied by the surviving set: `Warm Minimal`
  and `Afro-Modern` both set `day`, at 0.266 — closer than the merged pair — so the
  two themes still set one mood. Left as-is because four swatches is the
  fit ceiling, and recorded because the rule the merge was made on would take that
  pair next.
- **2D plan** (`PlanView.tsx`) synced with the 3D scene; export via
  `lib/plan-export.ts`. It is a peer of the 3D view rather than a lesser copy of
  it: a drag resolves through the same pipeline (see **One resolve, two surfaces**
  below), a left-drag across empty floor is a **marquee**, Shift-click extends the
  selection, Alt-click disambiguates, `Esc` mid-drag puts the piece back, the
  library's rows can be **dropped** onto it at the pointer, and it measures the
  clearance to the nearest wall on each axis while you move something. Its
  controls (rotate handle, focus ring, wall grab bands, labels) are counter-scaled
  by `1 / zoom`, so they stay the size they were drawn at instead of becoming a
  4-unit dot at 0.4x and a 36-unit blob at 4x. Pieces are painted **largest
  footprint first** (`planPaintOrder`), so the rug ends up under the table and
  "what a click selects" stops depending on the order furniture was added in.
  `H` hides a piece from the plan exactly as it hides one from the 3D tree —
  before that it was a no-op here, on a key armed for both tabs. (It was `V`, the
  modelling-tool convention; the word on the menu item, the tree's tooltip and both
  help cards is "Hide", and a mnemonic that matches the label beats one borrowed
  from software this app is not.)
- **Snapshot** (`lib/snapshot.ts`) — PNG of the 3D view, Export → *This 3D view*
  (replaces the deleted photoreal render). Rendered at its own size
  (`snapshotPixelRatio`, a 3200 px long edge) rather than copied off the screen's
  buffer, so a laptop, a throttled GPU or a press mid-orbit does not save a soft
  picture; the renderer is put back in the same frame.
- **Floor-plan exports** (`lib/plan-export.ts`) — one drawing, two surfaces. The
  sheet is drawn once against `SheetContext`: a canvas for the PNG (4x, `sheetScale`
  shrinking it only past what Safari will encode) and `SvgSheet`
  (`lib/svg-sheet.ts`) for the SVG, which takes the same canvas calls and writes
  vectors. A second, hand-written SVG would have drifted from the PNG the first time
  either changed. The SVG is sized in millimetres so it prints at **1:50** at 100%,
  and its sheet says so where the PNG states its pixel scale.
- **The scene file** (`lib/scene-file.ts`, `components/studio/SceneFile.tsx`) —
  Export → *Room file* writes the whole room as readable JSON
  (`front-room.danmu.json`); `Open a file` on the rooms page lands one as a **new**
  room. See §6a — it is the app's only import path, and therefore its only
  untrusted input.
- **Undo/redo** (`lib/history.ts`, `UndoRedo.tsx`) — snapshots cover parts, room
  and transforms. **The unit of an undo step is the gesture, not the debounce
  timer.** Mid-drag the store is deliberately half written: the 3D tab animates the
  piece under the hand as an object3D and writes its override only at the drop,
  while the convoy's members go through the store on every legal frame. A snapshot
  taken in that window records the company moved and the piece under the hand still
  at home — a room that never existed — and one Ctrl+Z afterwards restored it, which
  is what "drag a lamp and a side table, undo, and only the side table comes back"
  was. The 250 ms debounce cannot fix it, because a pause longer than the debounce
  IS the window; a single-piece drag was immune only because `setTransformsFor([])`
  returns `{}` and the subscription never fires. So `scheduleSnapshot` refuses while
  `draggingId` is set and the subscription snapshots on that flag clearing — both,
  because the two tabs order the release differently and each half covers one of
  them.
- **Item-to-item snapping** (`lib/item-snap.ts`), and its **alignment guides draw
  in both tabs**. `resolvePlacement` has always returned the lines that fired and
  the 3D view used to draw them; the plan dropped them, so the tab
  whose whole premise is that the dimensions are real snapped pieces into line with
  nothing on screen to say what they had lined up with. (The 3D view has since
  stopped drawing them — see "What is drawn while you point" — so the plan is now
  the one tab that shows what a piece lined up with.) `PlanView` keeps them on the
  drag ref — written from `moveTo`, which is the only thing that knows which of its
  three candidate moves was accepted — and draws them under the wall measurements.
  The two greens are `--snap-edge` / `--snap-center` (SVG in the document, so it
  reads tokens).

### One resolve, two surfaces — `lib/drag-resolve.ts`
Where a dragged piece ends up: grid snap → containment clamp → wall snap
(wall-mounted) or magnetic item snap → gravity/support → vertical clamp → exact
OBB collision. It
lived inside `Draggable.tsx` and was therefore 3D-only, so the plan ran its own
much shorter version — clamp into the bounding box, then `collidesAt`. The same
gesture on the same sofa behaved differently depending on which tab you were
looking at: the snap setting did nothing to a mouse drag in the plan, edges never
went flush, a merged group did not move as one, whatever was resting on a piece
stayed behind, and dragging a vase off its table left it **floating at table
height** — invisible from directly above, which is the one view where you cannot
see it.

Both surfaces call it now, and `snapSteps` is the single home for the 10 mm / 15°
and 50 mm / 45° increments the gizmo, the drag magnetism and both sets of arrow
keys share. The grid snap is the *first* step and lives inside the resolve, so a
caller passes the pointer position unrounded — it had been left behind in the 3D
component's pointer-move handler when the rest of the pipeline moved out, which
meant the extraction that existed to end "snap works in one tab only" shipped with
snap working in one tab only. It is quantised before the clamp on purpose: rounding
a clamped edge afterwards would push the piece back through the wall the clamp had
just pulled it out of.

**An arrow key is a step that stops on the first line it reaches.** `nudgeFrom` tells
the resolve where the piece stood, and with the snap on `snapAhead` lands it on the
first neighbour edge or centre strictly ahead of it within the step, and never on one
behind it. The drag magnet cannot do this: its 100 mm reach is longer than either step
and has no direction, so a press was pulled back onto whatever line the piece stood on
and could not leave it. Turning the snap off for a press was tried first, and lost the
landing: a Coarse step could not close a 30 mm gap, and a Fine one went 5 mm into a
neighbour (§ H.6.8). Three rules ride with it. A press into a neighbour the piece
already touches does not move: a Fine step is exactly the collision test's 10 mm
touching allowance (`TOUCH_M`), so whether it was kept 10 mm inside was float noise.
Which neighbours count is the collision test's own answer — `canCollideWith`, its pair
rule, overlapping across the line by more than `TOUCH_M` — and only where both
footprints are their boxes (`footIsBox`), since the lines are drawn from the boxes and
a sofa at 45°, a round table or an L-desk reaches its box at a corner or not at all.
A chair going front first under the table it tucks under is not a stop either: the
collision test forgives that pair (`tuckedAt`), so the press slides it in as a drag does.
Grid marks are not stopping points, so a piece off the grid stays off it: a piece flush
with a neighbour is almost never on a mark, and the next one is as likely to be a hair
ahead as a whole step. And the pieces travelling with it are not lines it can reach
(`company`), since they move by the same step — a set 3 mm off lining up came up 3 mm
short on every press. Where the piece stops short of the step, the plan asks again with
its company moved by the distance it actually went, or the set refused itself.

**The legality test has no exemption for wall-mounted pieces any more, and that was
§ H.16.** It used to open `ridesAWall ||`, on the stated grounds that `snapToWall`
had "just placed it exactly on an edge, so the exemption is EARNED by that snap".
`snapToWall` says in its own comment that it does no such thing when the piece is
wider than the wall it landed on: it **centres it and lets both ends hang past the
corners**, deliberately, because shrinking it is what rule 2 forbids. (`snapToWall`
adds "and `clearance.ts` is what says it does not fit", and **that half was false** —
`clearance.ts` emitted door · entry · clash · walk · zone · window · tv · tall ·
crowding · reach · cut-off · turning, none of which was *outside the room*, and
`freeFloorShare` discards the outside portion rather than reporting it, so a sofa half
out of the room read as a room with MORE free floor than it has. The claim was repeated
into two more files before anyone checked it. `outside` exists now — § H.16b — and the
sentence is true for the first time, because the drag and the report **share** the
containment predicate (`roomContainment` in `lib/footprint.ts`) rather than one of them
having been taught to agree.) On a rectangle those ends hang over the next
wall's floor and nobody notices. On an L, a T or a U they hang into the missing
quadrant — outside the room — and the drag committed `valid` with no red and
nothing said. Reported as *"models are still going through walls in 2d plan mode"*,
and it was never the plan: both tabs end here.

It was **deleted rather than repaired**, because it measured as pure hole — an A/B
scored in one run rather than an inference from the escape count. Over every pair in
`PART_LIBRARY` at min/mid/max size, five layout ids, three angles and 35 targets —
66,150 placements — the catalogue accepts **55,528** with the exemption and **54,958**
without: removing it costs **exactly** the 570 that were leaving the room — 311
curtain, 196 window, 45 painting, 18 TV, i.e. *wider than the wall it landed on*
rather than a property of curtains — and not one placement besides. (Figures at the
deletion. A rider now chooses its wall from the pointer rather than from the room clamp
taken at its OLD angle, which had held a 5 m curtain to the middle metre of a 6 m wall
and, past the room's middle, handed it to the cut-away near wall where it vanished —
2026-09-30. That moved the pins by curtain +40, window +19, painting −3, TV −4, every
lost placement a piece wider than the wall the hand is at; the test carries both.) Five of the nine
riders in the catalogue (`door`, `ac/ac-unit`, both mirrors, `tv/soundbar`), the ones
that sit in or on the plaster and are the reason such an exemption gets written, pass
the polygon test on their own merits at all 1,575 samples each; the inset was already
doing that job for everything else — and it is **5 mm per face**, not the "10 mm" four
documents used to say, because it subtracts 10 from a dimension in millimetres and
`obbFromPart` then halves it. A predicate that needs a carve-out per shape is the tell
§3 names, and this one had grown its justification after the fact.

`tests/wall-rider-containment.test.ts` is the sweep, and two things about it are the
finding rather than the plumbing. It **enumerates `PART_LIBRARY`**, because the first
version enumerated `CATEGORIES` with a hand-written shape per category and therefore
could not see `other/window` — 196 of the 570, the second largest escaper — a
wall-riding SHAPE under a category that does not ride, since `anchorFor` reads
`ANCHOR_BY_SHAPE` before `ANCHOR_BY_CATEGORY`. That version reported the cost as 374,
and measured `ac` as a *box*. And its oracle is now a **second implementation** of the
corner maths rather than the repo's: the previous one reduced to `obbInsidePoly` by
function identity, so `valid ⇒ inside` was a theorem, and turning `pointInPoly` into
`return true` left the escape assertion green with zero escapes. It also carries its
positive half — riders are still accepted everywhere they fit — because
`valid = false` for everything would satisfy the negative half alone. What stays in the components is only what is genuinely theirs: the 3D
view reads a live mount height off the object3D it is animating, the plan reads
it off the stored transform, and each decides for itself what to say when a spot
is refused. **A new snap, clearance or gravity rule goes in the lib** — this is
the same "two consumers, one rule, two copies" failure that `layout-rules.ts`
exists to prevent, and `tests/drag-resolve.test.ts` pins the pipeline step by
step so a change that suits one surface fails there first.

### Who travels — `lib/drag-convoy.ts`
`drag-resolve` answers *where the dragged piece lands*; this answers *what comes
with it*. Three kinds of company, and they are not the same rule:

- **rigid children** — what is physically resting on the piece. Carried by
  `cascadeTransform` about the dragged piece's own pivot, so a lamp on a turning
  desk turns too.
- **merged-group siblings** and **the rest of the multi-selection** — one rule:
  translate rigidly by the delta the dragged piece *accepted*, each from where it
  stood at pointer-down.

They were three implementations. The merged-group loop was written out twice, in
`Draggable.commit()` and in `PlanView.moveTo`, and the multi-selection was
implemented in neither — shift-clicking four chairs and dragging one moved that one
chair, in both tabs. The report it produced was **"sometimes only one moves"**,
because a merged set does move as one and looks identical on screen to a selected
one. Two features that render the same must not be two code paths.

`planConvoy` resolves membership once at pointer-down — re-resolving per frame lets
a piece near a tolerance detach mid-gesture, the trap `wallAttachments` documents
for walls. The merged-group closure over the SELECTION was removed, and
`selectionForPick` holds that rule instead, so a click takes the whole merged set
while a drag carries exactly what is selected. Half a merged set is reachable, on
purpose, and only from the layer tree. It does still close the group over pieces the
**rigid** path picks up, and that is not the same rule wearing a hat: "a merged set
is already selected whole by a click" is a statement about the selection and says
nothing about a piece that came along because it was physically resting on the thing
being dragged. Without that closure, dragging a desk with one half of a merged pair
standing on it split the pair — from a gesture that never touched the selection at
all. A rigid child is not a selection, so closing the group over it overrides
nobody's. `resolveConvoy` then puts every member through `resolvePlacement`, which
buys two things and costs one:

- **Gravity is re-asked**, so a member translated off the table it stood on lands
  on the floor rather than hanging at table height — and can equally ride *up* onto
  something it arrives over, exactly as a single dragged piece does. Vertical
  rigidity is not a promise a drag here makes.
- **A member that merely runs out of room SHORTENS the gesture** (§ H.8, decided by
  the user and built 2026-09-05). The set slides to whichever member binds first and
  stays valid: a lone piece meeting a wall stops rather than refusing, and a set
  should not behave differently for having company. `resolveConvoy` returns that
  shorter delta as `ConvoyResult.leadPos`, and **`settleLead` is what a caller must
  use to take it** — it re-resolves the lead at the shorter delta rather than merely
  moving it there, and re-asks the company until the two agree, because a translation
  changes what the piece is standing on. A gesture that will not settle is refused
  rather than committed. Both tabs call the one function; they carried a shorter
  version each, and one of them carried neither.
- **A member that cannot follow AT ALL still makes the whole step invalid**, and names
  itself — a collision with something staying put has no overshoot to subtract, so
  sliding cannot explain it, and a limit that collapses to zero is one of these rather
  than a slide of length nothing. The refusal is reported **at the delta the user
  asked for**, never at some shorter one nobody requested, or the caller draws it
  where the pointer never was.
  The set refuses as a unit instead of deforming or pushing a piece through the
  plaster (rule 2, for position), and the piece that refused is not the piece under
  the hand — so the spoken sentence names the member, and the red outline goes to
  the member AND to the piece being dragged. Only the member is the true answer,
  but it can be hidden by a filter or off the side of the pan, and a refusal with
  nothing visible reads as the drag being broken; the piece under the pointer is
  the one outline that is always on screen. **Both tabs do this**, and until
  recently that sentence was simply false: 3D named the member in the size tag over
  the dragged piece and stopped there — no spoken sentence (there was no
  `announce()` anywhere under `components/three/`) and no outline on the member, so
  the piece actually in trouble could be off-screen with nothing pointing at it.
  Both now ride the live channel: `blockedBy` is the one name for the sentence and
  the tag, `blockedIds` is every refuser for the drawing. They are separate fields
  because they answer different questions — a sentence naming four pieces is a
  sentence nobody finishes, while an outline that names one sends the user to fix
  them one at a time and makes the refusal look like it is wandering round the room.
  Each `Draggable` reads `blockedIds` through a per-part selector, so a frame that
  changes nothing re-renders nothing, which is the promise that keeps this channel
  out of `useStudio`.
- The cost is one resolve per member per frame, which is why the components hold
  the convoy in a ref and both write their result through one `setTransformsFor`.

**The caller declares the gesture; the delta is not asked.** `resolveConvoy` takes
`gesture: 'move' | 'turn'`, and a `'turn'` translates the company by exactly zero
however far the dragged piece ended up from where it started. It used to infer this
from `pos - startPos`, which looks equivalent and is not: the containment clamp
bounds a piece by `extX`/`extZ`, and those are functions of ROTATION as well as
size, so turning a 2 m sofa that stands against a wall pushes it off that wall — a
real, correct positional delta produced by a gesture that translated nothing. The
set copied it, and a chair selected alongside a sofa turned to 45° travelled 575 mm
across the room and was persisted. 3D reads the gesture off the gizmo (a raw pointer
drag is always a move); the plan's piece rotate (the handle, not the page) never enters `resolveConvoy` at all — it
writes the angle and cascades the dragged piece's own rigid children, which it had
not been doing either, so turning a desk up here left the lamp on it behind.

Two traps in there, both silent. `collidesAt` looks the mover up in the list it is
handed and returns **false** when it is absent, so a world with the mover filtered
out reports every position as clear — collision detection off, nothing logged. That
is why every mover's world comes from `travellingWorld(convoy, parts, dx, dz, carried)`
and never a `.filter` at the call site — one function for the dragged piece and the
members both. It SHIFTS the travelling company to its destination instead of deleting
it, and a deleted travelling support is a piece resolved onto the floor and persisted
there. The fifth argument is the opposite operation and is not a contradiction of the
first: `carried` is the mover's OWN rigid children, which ride it, so they must not be
able to obstruct it or — the half that bit — be its floor. Callers pass `convoy.own`;
`resolveConvoy` passes `[]` for the world every member shares. Resolve the dragged piece
at the ATTEMPTED delta, ask the company, then — through `settleLead` — resolve it AGAIN
at whatever shorter delta the company can take, until the two agree; members always
resolve at the delta the lead accepted. (This paragraph used to read "pass the ATTEMPTED
delta when resolving the dragged piece and the ACCEPTED one for members", which is the
exact invariant `leadPos` breaks: the lead's own answer is no longer final until the
company has been asked.) And a member resolves with `snapMode: 'off'`: its own magnetism would
pull it out of formation, and the grid would re-round a delta the dragged piece has
already committed to. `convoyRestore` is the Escape path — it replays the pure
cascade from the start transforms rather than snapshotting a second copy of them.
`tests/drag-convoy.test.ts` holds all of it, including both traps as behaviour
(a collision that must still be seen, a snap that must not fire) rather than as
array shapes.

**The overlaps a set starts with travel with it** (§ H.6.3). A chair tucked under its
table overlaps it, and `collidesAt` has no `sharesFloor` exemption, so each piece of a
dining set blocked the other and the set could not be dragged at all, by its table or
by a chair. `planConvoy` records which travelling pieces each member already overlaps at
pointer-down (`ConvoyMember.inherited`), and `collidesAt` does not count those; the
dragged piece gets the same through `leadInherited`, which both tabs hand to
`resolvePlacement`. It is safe because the rigidity veto holds every member to the
lead's exact delta, so an overlap the set started with cannot grow. Wall riders are left
out on both sides, since their wall discards the wall-normal part of the delta. The
lead's forgiveness lapses once a wheel turn or a resize changes its footprint. Anything
outside the set still counts: a bookcase in a chair's path stops the set and names the
chair. A chair alone has nothing to inherit, and needs nothing: `collidesAt` lets a seat
under the surface it `tucksUnder` up to `TUCKED_CLASH_SHARE`, the room report's own bar
(§ 17, decided 2026-09-30), so a chair nudged by itself slides under and stays on the
floor, and one pushed past the bar is refused.

Two properties of a `ConvoyMove` that read as details and are not:

- **`rot` is optional, and absent is different from equal.** `setTransformsFor`
  writing a rotation *creates* an override in `useStudio.rotations`, and per
  `lib/transforms.ts` an override pins that value against a re-detect and persists
  into IndexedDB and the scene file. A member translates and does not turn, so the
  field is omitted unless the resolve really changed it — which for a member means
  a wall rider `snapToWall` re-aimed, since `snapMode: 'off'` leaves `outRot`
  alone for everything else. `convoyRestore` carries the same asymmetry, or Escape
  would leave behind exactly the override the resolve avoided.
- **`blocked` only counts if the caller says it.** It was computed in both tabs
  and spoken in one: the plan outlined the member and named it, while the 3D tab
  stopped the set dead with a red tint and no explanation. The name travels on
  `DragLiveInfo.blockedBy` now and appears in the size tag `DragTag` already
  draws — set only when the dragged piece itself fits, because if the thing under
  the hand is the problem then `blocked` is the honest word and naming a member
  points at the wrong piece.

### The click a drag ends with — `lib/drag-click.ts`
A 3D drag that moved finishes as a DOM `click`, and `Pickable`'s click handler
means *select just this piece* — so the click ending a multi-piece drag collapsed
the selection the drag had just carried. Invisible for a single selection (already
selected) and for a merged group (whose plain click re-selects the whole group),
which is the other half of why the bug reported as "sometimes only one moves".

**The gate takes no part id, and that absence is the design.** Asking "is this
flag mine?" and clearing it either way let a click that raycast onto a different
piece consume the flag, get `false`, and select itself. It is reachable: the
dragged piece follows the pointer, but a rug dragged under a table ends up behind
it. `Pickable`'s `gestureOwnedByOther` guard cannot cover it either, because
`Draggable` releases the pointer capture and clears `draggingId` before the click
is dispatched. A drag is not a click on anything.

Module state rather than a store field: written and consumed inside one event-loop
turn, nothing renders from it, and a store write would re-run every selector
between the pointerup and the click. Outside the store it is also testable in
plain node — importing `lib/store.ts` pulls in zustand's `persist` and needs
localStorage. `tests/drag-click.test.ts` reads the flag's initial value **at
import**, because a `beforeEach` reset hides a module that started armed, and one
that did would swallow the first click of the session.

### The press the gizmo takes — `lib/gizmo-press.ts`
Reported as *"I selected bed to rotate but the rotate control overlaps the
nightstand and it ended up moving the nightstand."* The gizmo is not doing
anything wrong; the same press is simply **delivered twice**.

**R3F cannot see the gizmo.** It raycasts `internal.interaction` — the objects
that carry event handlers — and drei's `<TransformControls>` is a `<primitive>`
with none, so the rotate ring is transparent to picking (the move arrows and
planes it also covered are gone). A
press aimed at a handle goes straight through to whatever furniture sits behind
it, and that piece starts a direct drag of its own.

`Draggable.onPointerDown` already has three guards that would refuse it —
`gizmoActive`, `_gestureOwner`, `gestureOwnedByOther` — and **every one of them
reads state the gizmo sets in its `mouseDown`, which has not happened yet.** Both
listen on the same element (drei passes R3F's `events.connected` as the controls'
`domElement`), R3F registered it at Canvas mount and the controls when the piece
was selected, so R3F's dispatch is always first. *Ordering, not logic, was what
was missing.*

So the claim is **undone rather than pre-empted**. Nothing the press set up has
moved anything yet, so `claimPressForGizmo()` in the gizmo's own `onMouseDown` —
microseconds later, same DOM dispatch — hands it back and the drag never starts.
Order-independent by construction: were the two ever to swap, `gestureOwnedByOther`
catches it instead.

**Asking the gizmo beats hit-testing for it.** The alternative was a capture-phase
listener re-running the gizmo's hover test at the press point. It would work, and
it is worse: it reads `axis`, `dragging`, `enabled` and `pointerHover`, all
declared `private` by three-stdlib — a cast today and a silent no-op the day one is
renamed. `onMouseDown` is drei's own prop, fires only when `pointerDown` found an
axis, and three-stdlib re-runs `pointerHover` at the press point first, which is
what makes it right for a **finger** too, where there is no previous hover to read.

The click gate is the same shape as `lib/drag-click.ts`'s and takes no part id for
the same reason. It is armed **even when the press held nothing** — a ring over
bare floor, or over the turned piece's own body, still ends in a click, and on the
piece itself that is not harmless: a plain click is `selectionForPick`, which
drills *into* a merged group.

**Where the two gates are NOT the same rule is lifetime, and that is where the
review found most of what was wrong.** `drag-click` arms on pointer-UP, so any
later press is necessarily a new gesture and may clear it unconditionally. This one
arms on pointer-DOWN, so a second pointer landing mid-rotate reaches `Draggable`
while the gate is doing its job — the clear is conditional on no gesture being in
flight. For the same reason the HOLD is given back the moment the press becomes a
gesture (the touch pick-up, and both places `started` is set): the claim is lossless
only because nothing has happened yet, and a hold left standing into a live drag is
a teardown waiting to run on a gesture someone is in the middle of. And the gate has
**three** consumers, because a ring sweeps over three kinds of thing — `Pickable`
for furniture, `RoomShell`'s wall, `Room`'s `onPointerMissed` for bare floor.
Furniture alone left it armed with nothing to take it whenever a rotate finished
over plaster or air, and an armed gate outlives its gesture.

**The 2D plan had the same defect by a different mechanism**, which is why the
handle now draws in a layer of its own after every piece. `planPaintOrder` sorts by
footprint area **descending**, so the smallest piece paints last and sits on top: a
nightstand's filled rect covered the bed's turn handle, and SVG hit-testing gives
the press to whatever is topmost. Inside the parts loop that control could never be
above the furniture, because it was drawn at its own piece's depth.

### Removing a piece — `removeParts` in `KeyboardShortcuts.tsx`
One path for every surface: the row trash, the Inspector button, the Delete key
and the 2D plan all call it.

- **No confirmation dialog.** Removing a chair is cheap and history covers scene
  structure, so the reversal is offered *after* the fact as an **Undo action in
  the toast** rather than as permission asked beforehand. A dialog on a
  reversible action only teaches people to dismiss dialogs, which is what makes
  the irreversible ones dangerous.
- Undo restores through the **store**, not `applySnapshot`. History snapshots are
  debounced 250ms, so an immediate Undo click would otherwise pop the state
  *before* the delete. Parts return at their original list index.
- Selection is **pruned**, not cleared — deleting one row of a multi-select keeps
  the rest; the list passes an explicit next row to focus.
- The toast speaks it; `announce()` does not. The toast host is itself a polite
  live region, so doing both said the removal twice.

**Confirmation is reserved for what undo cannot reach:** deleting a saved layout
(stored with the room, outside edit history), **Start over** (the whole room — walls,
ceiling and every piece — at once; its toast has an Undo, but a press that wipes an
afternoon is worth one question), and deleting a room (which is itself a soft delete
with its own undo — see `lib/storage.ts`). Deleting pieces never asks, from any
surface, Backspace included: the Undo toast is the answer (the user, 2026-10-01).

---

## 6. Architecture

### Stack
- **Next.js 15.5** (App Router) + **React 19.2** + **TypeScript 5.9**. React 19 is
  not a preference here, it is forced: whatever `react` resolves to in
  `node_modules`, Next 15's App Router aliases the client bundle to its own
  vendored React 19, whose internals key is
  `__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE`. The React 18
  key that `react-reconciler@0.27` (and so @react-three/fiber v8) reads is simply
  absent, so the 3D route threw `Cannot read properties of undefined (reading
  'ReactCurrentOwner')` on mount. The peer range Next advertises (`^18.2 || ^19`)
  describes the Pages Router, not this one — trust the runtime, not the range.
- **Three.js 0.184** + **@react-three/fiber 9** + **drei 10** + **postprocessing 3** — declarative 3D.
  This is the line that runs on React 19; fiber 8 + drei 9 cannot. Note fiber 9
  peers `react@>=19 <19.3` — an upper bound, so React is not a free-floating
  caret here; `tests/react-3d-peers.test.ts` fails if one drifts from the other.
  R3F 9 also
  dropped the per-element `*Props` type aliases, so element prop types come off
  the `ThreeElements` map (`components/three/Box.tsx`).
- **Zustand 5** (client state). No data-fetching library — a local-first app
  makes no queries, so TanStack Query was removed.
- **idb-keyval** (rooms) · **localStorage** (settings + key)
- **onnxruntime-web** (local detector) · **@google/genai** (optional Gemini detection)
- **lucide-react** icons, wrapped by `components/ui/Icon.tsx` with a `Circle`
  fallback so no button renders empty
- **No native form controls.** Anything the OS draws its own way is replaced by a
  design-system component, because a platform widget in the middle of a warm,
  rounded, Figtree panel reads as a different product: `ui/Select.tsx` for
  `<select>`, `ui/NumberField.tsx` for the number spinner, `ui/ColorPicker.tsx`
  for `<input type="color">`, `ui/Confirm.tsx` for `window.confirm()`, and
  tokenised scrollbars in `globals.css`. `<input type="file">` stays, kept
  `sr-only` behind a styled trigger.
- Loaded at runtime, not bundled: the ONNX weights, and `onnxruntime-web`
  itself via a `webpackIgnore` dynamic `import()` (bundling ort breaks the Next
  build), so ort is a **devDependency** — installed for its types only. It
  loads from **`public/ort/` only** (`pnpm vendor:ort`, run automatically by `dev` and
  `build`; same-origin, which is what lets the CSP stay tight) — there is no CDN
  fallback, and a missing directory reports the detector unavailable — see §9. Its version is pinned exactly and mirrored by `ORT_VERSION` in
  `lib/local-detect.ts`; move both together or the compiled types drift from the
  executed wasm.

### Routes

| Route | File | What it is |
|---|---|---|
| `/` | `app/page.tsx` | The rooms list, the first screen. `/workspace` and `/onboarding/welcome` redirect here. |
| `/onboarding/layout-pick` | `app/onboarding/layout-pick/page.tsx` | **New room**: the preset shapes (`lib/room-presets.ts`), a size row, and the way on to photographing. |
| `/onboarding/capture` | `app/onboarding/capture/page.tsx` | The wall photos (`FlowStepper` shows the step). |
| `/onboarding/detect` | `app/onboarding/detect/page.tsx` | The review queue: what was found, kept or not, linked (`sameAs`), renamed. |
| `/room/[roomId]` | `app/room/[roomId]/page.tsx` | A server redirect to `/room/[roomId]/model`. |
| `/room/[roomId]/model` · `/plan` | `…/model/page.tsx`, `…/plan/page.tsx` | The two studio tabs, both inside `StudioShell`. |
| `/settings` | `app/settings/page.tsx` | Key, units, detector pack. |

`app/` also holds the file-convention routes `manifest.ts`, `icon.svg`, `apple-icon.tsx`, `opengraph-image.tsx`, `error.tsx`, `global-error.tsx` and `not-found.tsx`.

### State stores
| Store | File | Holds |
|---|---|---|
| `useStudio` | `lib/store.ts` | selection, wall selection, positions/rotations/dims, `parentIds` (rigid parenting), `hidden`, `pinned` (the user's **Lock**), lighting + `hour`, quality, dressed, snap, open state, grid, view preset, transform mode, the two rails' open state and width. **Only the view *preferences* persist** (`STUDIO_PREFS`: `lighting`, `quality`, `dressed`, `snapMode`, `showGrid`, `railLeftOpen`, `railRightOpen`, `railLeftW`, `railRightW` → `danmu-studio-prefs`, via `partialize`; `dressed` — auto set-dressing — is **off by default**, and `STUDIO_PREFS_VERSION` 1 resets the old `true` default once; an `hour` from an earlier visit is dropped on load, the light opens at the clock). Selection / camera / open drawers are ephemeral; transforms, `hidden`, `pinned` and `parentIds` are per-room and owned by `RoomSync`. **Never read the transform maps directly** — see "Two layers, one fallback" below. |
| `useSettings` | `lib/store.ts` | apiKey, dimUnit (the one display unit — a dead `units` metric/imperial flag was removed), key-valid cache (`keyValid`, `keyValidReason`), `appearance` (night mode: `system` / `light` / `dark`, checked against the vocabulary on read — see "Night mode" below). Persisted to localStorage (`danmu-settings`, a key named once in `lib/appearance.ts` because the inline boot script reads it too). |
| `useRoom` | `lib/store.ts` | active room id. Persisted (`danmu-room`). |
| `useScene` | `lib/scene-store.ts` | scene parts CRUD + group/ungroup, the room (`room`: size, footprint, wall colours, `site`), `moveWall`, and `hydratedRoomId` — set only by `RoomSync` once its reads are in, which is what lifts the `CanvasVeil`. |

> There is no `useCompose` — it was deleted with the render pipeline.

### Key library files (beyond §4)
| File | Role |
|---|---|
| `lib/scene-spec.ts` | **Single source of truth** — `Shape` union, `ScenePart`, `PART_LIBRARY` (the one catalog — the old "Real sizes" preset sheet was dissolved into it: duplicates deleted, beds and fridges kept as proper entries in their own groups — and since 2026-10-01 **one** Bed and **one** Fridge, because a size is a field and four bed rows were one piece in four sizes: the Bed is a `bed-double` whose band reaches a single's 800 mm, `sleepsTwo` in `lib/layout-rules.ts` reads a second sleeper (and so a second nightstand) off its width rather than its shape, and the fridge draws French doors from `FRENCH_DOOR_MM`, 800 mm, wide — both counts, pillows and doors, are why `bed-double` and `fridge` are parametric: drawn at the Library size and stretched, they kept the count that size chose), `defaultScene` starters, parametric/decor/support flags, DnD MIME. `defaultScene` is authored against `lib/room-bays.ts`, in each wall's own frame (`u` along it, `v` out from it) rather than in room coordinates: a rectangle reads as it always did, an L furnishes its leg and its wing, and a footprint whose walls the user has dragged is furnished as it now is. Every seeded piece is **gated on fitting** — whole footprint inside the room, clear of what is already there — so a room too small for a sofa gets fewer pieces, never a smaller sofa. What a shallow room gets instead is **different furniture**: `SCREENS` picks the largest real panel (65″ / 55″ / 43″, all three in the catalog) whose own 1.2 × diagonal minimum fits the distance the wall can offer, a bed comes off `BED_LADDER` — Queen 1600 / Double 1400 / Single 900, EU standards and every rung 2000 long, so **width is the only axis that separates them and a bed that will not work in a bay cannot be fixed by shortening it** — and a dining table with no room for 900 mm of pull-back on both sides goes against the wall and seats three — a real arrangement, not a fault (`layout-rules`’ `seats` rule is `atLeast: 3` of four sides), and one the plan search below now avoids needing wherever the room has a wall that seats four. The living group also takes the bay with the **viewing depth** rather than the most floor, and leaves a route behind the sofa where the bay opens onto another group — circulation over screen size, the same order `layout-score`'s weights give it. Gaps come from `layout-rules`' bands, sizes through `clampDims`, heights through `groundY`; all five presets seed with an empty room report. **The openings go in first** (`lib/room-openings.ts`) and everything else is arranged against them: the screen takes neither the door's wall nor a window's, the wardrobe takes a cross wall without a window, a door's swing and the route in from it are floor nothing may be seeded onto, and the living group is placed by searching **along** its wall rather than centring on it — because a seat centred across a 2.42 m alcove seals it, and a door on the *next* wall reaches round the corner far enough to refuse a sofa the app then simply did without. Then it is **dressed** — a picture over the sofa or bed, curtains at every window, a flush ceiling light over the dining table, a lamp on each nightstand — all wall- or ceiling-mounted, so `isObstacle` is false for every one and the dressing costs nothing in floor, routes or access zones. Finally the whole arrangement is **searched, not merely built**: the choices the seeder cannot make well in isolation (which wall a group backs onto, which bay the living group gets) become a `SeedPlan`, `enumeratePlans` returns at most thirty-two of them — one, and no search, for a room with a single usable viewing wall — each is built in full, and `costBreakdown` with the navigation term on picks the winner. A piece that could not be placed is charged what a piece nobody can reach is charged, so a tidy empty room cannot win. Plan zero is always the greedy plan, so the search can only return that room or a better one. A seeded seat is also **turned toward the group it belongs to**, not merely put at the right distance from it: `relationCost` charges a `faces` relation twice — once for the gap, once for the heading — and the seeder answered only the first, which was the entire relation cost of the L. Its armchair sat 2.355 m from the sofa inside a 1.2–2.6 m band, dead centre, and was charged 0.479 for sitting square to its own wall with the sofa 43° off its nose; `Suggest` could then only answer by shoving a chair that was already in the right place, up to 735 mm, at every seed. The turn is derived per candidate spot rather than chosen, so `seats` tests the footprint the chair will actually have, and `place` wraps the composed rotation to (−π, π] — a frame on the −π wall plus a turn away from the room had been producing −188°, the right rotation written wrong. The L's starter cost fell 10.8 → 4.4 and the other four presets did not move.  **Which rung is chosen before which wall, and not on cost.** The plan search scores whole candidate rooms, and `DEFAULT_WEIGHTS` has no opinion about bed size — measured at the U's 8 x 7.5, all three rungs place thirteen pieces with navigation 0.0 and totals of 4.31 / 4.29 / 4.28, so the bed was being decided by 0.7% of a total that says nothing about beds, and 8 x 6.5 gave a Queen where 8 x 7.5 gave a Single off the same ladder. So `SeedPlan.bedRung` is resolved in two stages: **the widest rung whose best plan places the bed and strands nothing** (`navigation === 0` is the definition of stranding nothing, not a tuned threshold), and failing that **the widest rung that places a bed at all**, with `clearance.ts` left to report the route. The second stage is rule 2 of `CLAUDE.md` where nobody had applied it: dropping the piece is the limit case of silently resizing it to fit, and the one form of it the user cannot see — a stranded route is a warning they can act on, a missing bed is absence. Before it, five U sizes seeded no bed at all, because `missing` charges an absent bed the same `STRANDED_PIECE` as an absent nightstand and a bedless 484.06 beat the best bed-bearing 496.95. It is **not** monotonic in room size and that is measured, not hoped: thirteen of eighty-one steps still give a bigger room a narrower bed, because whether a rung strands floor depends on all the other furniture and a deeper bay fits more of it. `tests/bed-ladder.test.ts` ratchets that count and prints the list.|
| `lib/plant-form.ts` | **The plant, drawn at its own size.** Pure: `plantForm(dimMM)` returns the pot, the stems and the leaves, in metres, and `PlantGeo` instances them (one unit leaf, one unit stalk). The box's proportions choose the habit rather than stretching one drawing: tall for its spread is a fig (a bare trunk, broad leaves up the top), squat is an arching bush (stems out of the soil), in between is a blend, a long narrow box is a row of plants in a trough. Every leaf is the same unit leaf scaled evenly, so none is ever squashed, and each is solved to stay inside the w × d ellipse the plan draws. Re-exported from `scene-spec.ts`. |
| `lib/soft-goods.ts` | **The soft things, drawn as cloth.** Pure meshes in metres for everything a room holds that is not hard: cushions (seat, back, scatter, pillow), the duvet and its turned-back sheet, the garments on a clothes rail, the shoes on a rack, a curtain's folds. A unit mesh (a cushion, a garment, a shoe) never leaves the box it is scaled to, so the box that collides and the box the plan draws are the box the cloth is drawn inside; a per-piece mesh (a duvet, a curtain) is authored at the piece's own `dimMM` and memoised by size. `SofaGeo`, `ArmchairGeo`, `BedGeo`, `ShoeRackGeo`, `ClothesRackGeo` and `CurtainGeo` draw them through `SoftInstances` / `SoftMesh` (`components/three/Box.tsx`). Cushions are placed by where their **cloth** reaches (`meshExtent`, the same XYZ turn three applies), never by their box's corners, because a cushion's lowest point is its seam — box-corner placement floated pillows 30 mm over the mattress — and sized against what they must stay below by the cloth's own height (`standingHeight`). A bed's scatter cushion is the one whose LEAN is searched rather than set (`scatterOnPillow`): a sofa's back is tall enough to hold a cushion at `THROW_LEAN`, a flat pillow is not — at that lean the cushion met the pillow below its own centre, balancing on its foot — so it lies back until its centre is `SCATTER_SETTLE` in front of where the pillow holds it. Where two cloths meet is read by cutting their meshes' edges at every 2 mm of height, not off whichever vertices fall in a band, which made the lean jump 9° between beds 10 mm apart. Colours are not here; tones index `DECOR` in `scene-palette.ts`. |
| `lib/hard-goods.ts` | **The hard half: casework, appliances and joinery.** Each of twenty-two shapes (chest freezer, AC unit, soundbar, water dispenser, washing machine, microwave, television, TV console, door, nightstand, stool, side table, radiator, painting, mirror, oval mirror, air purifier, coffee table, desk — a dining table too, by category — L-desk, window, laptop) is a list of named parts — boxes, upright posts, front-facing discs and rings, and struts at any angle (`strutPose` turns a cylinder onto one) — in the piece's own frame, and its renderer in `DynamicPart.tsx` only colours them (`HardParts`, tones resolved against `DETAIL` or a shade of the body). Two rules, both swept in `tests/hard-goods.test.ts` at every corner of each size band: nothing leaves the declared box except a door's lever and hinge knuckles, and the fourteen group-scaled forms are **proportions only** — scaling one axis moves and grows every part along that axis alone — so § 36 holds for a module the renderer regex cannot see. The parametric forms carry real joinery: a TV console's 18 mm doors and its bay count (`consoleBays`, 550 mm a bay, two to five), a door's stiles, rails and 50 mm lever (`LEVER_PROUD`), a nightstand's overhang, reveals and drawer travel (`NIGHTSTAND`, `nightstandSlide`), and a stool's 16 mm splayed legs and stretchers (`STOOL`), whose feet are lifted by exactly the dip of their square-cut ends so they stand on the floor. Two more since: a pedestal side table (`sideTableForm`, NON-parametric and ROUND — authored on a square of its width and stretched to its depth by the renderer, as the stool and lamps are), and a column radiator (`radiatorForm`, PARAMETRIC) of `radiatorFins(width)` sections, each one to four round tubes deep by its depth (`RADIATOR.row`, 45 mm a row), capped round at both ends, joined across the depth and along the width, on two feet, with a valve in a strip at the right-hand end. Its `columns` are drawn as two instanced sets (`RoundInstances`, a unit cylinder and a unit sphere) so a long radiator is two draw calls, not a few hundred; `tests/round-instances.test.tsx` holds every drawn tube and cap to its part's extent. Four wall and floor pieces after that, all group-scaled: a framed print (`paintingForm` — a wood moulding, a gilt fillet, a cream mat and the picture, each a `border` of four rails stepped back behind the one round it, and three colour fields on a ground of the user's colour), a framed mirror (`mirrorForm`, frame, bead and glass, the frame inside the piece's own outline where it used to stand 15 mm past it), an oval mirror (`ovalMirrorForm`, three concentric discs authored on a CIRCLE of the width and stretched to the height by its renderer — the `oval` row flag in the test), and an air purifier (`airPurifierForm`, ROUND: plinth, collar, an intake of `AIR_PURIFIER.ribs` ribs over a dark core, shell, chamfer and a sunk outlet with the dial and status light in it, which retired its `drawn-height` excuse). Round 7 did the tables, the desks, the window and the laptop. A coffee table (`coffeeTableForm`, group-scaled) on four posts in brass ferrules, with aprons, a top ease and a shelf at `COFFEE_SHELF`. A dining table (`diningTableForm`, PARAMETRIC) on `surfacePostsLocal`'s legs with glides, 20 mm aprons set in from the legs' faces and a top ease, the stack `DINING_TOP`. A desk and an L-desk (`deskForm`, both PARAMETRIC — the L-desk was group-scaled with absolute posts and is not any more): a side panel and two legs, a drawer between them with its pull, and a cable tray under the back, `DESK_TOP`. `foot-cells.ts` holds all three stacks because the tuck rule's knee room (`surfaceKneeMM`) reads the same numbers the drawing does. A window (`windowForm`, PARAMETRIC) with casing, a sill that always reaches past its frame, an apron, a frame, `windowPanes` casement sashes with a handle each and mullions between them; its glass comes back on its own, because `HardParts` boxes cast shadows and glass must not. And a laptop (`laptopForm`, group-scaled): a base on four feet with a 12 × 5 keyboard, a space-bar row and a trackpad, a hinge barrel, and a lid in its own frame turned back by `LAPTOP.tilt` about the hinge. The lid's length is solved so its top edge lands on the open height, which retired the laptop's `drawn-height` excuse. |
| `lib/lamp-form.ts` | **The floor and table lamps, and where each one's light comes from.** A floor lamp is a weighted brass disc, a turned collar, a slim pole and a socket carrying a bulb up into a near-upright open drum; a table lamp is a glazed ceramic vessel — foot, belly and neck, each sunk into the next so it reads as one turned piece — under a brass stem. Both are hard-goods parts (posts and the `ball` ellipsoid, which the bulbs and the belly are), NON-parametric and ROUND, so § 36 holds and `tests/hard-goods.test.ts` sweeps them with the rest. The bulb is the half that is not cosmetic: `lightAnchor` reads `lampForm(…).bulb`, the same call the bulb is drawn from, where it used to read hand-typed constants that stayed put while `FitToDim` stretched the lamp — a 1500 mm floor lamp emitted from 160 mm above its own top and a 900 mm table lamp from inside its stem. The bulb's height is a share of the DRUM's height, not of the width, so a squat lamp's shallow shade still holds it; `tests/lamp-form.test.ts` holds the bulb inside the drum, clear of both openings, across 82 sizes of each band. Imports only a type, because `scene-spec.ts` imports it and `hard-goods.ts` imports `scene-spec.ts`. |
| `lib/chair-form.ts` | **The dining chair, the office chair, the armchair and the ottoman.** A dining chair is four legs under a seat frame of rails set in from their faces, a low H-stretcher, an upholstered pad on the frame, and a back of a crest rail and a lower rail between the rear uprights with three slats in both; an office chair is five casters under a star with one spoke straight ahead, a hub, a gas lift in its dust cover, a mechanism and pan, T-arms on brackets and a back cushion on a shell carried by a spine; an armchair is four turned, tapered legs, rolled arms the depth of the chair, a back panel and three cushions; an ottoman (`ottomanForm`, `OTTOMAN`) is four turned legs in brass ferrules, a base piped round its top and a buttoned padded top. All three are hard-goods parts plus soft-goods cushions, NON-parametric (§ 36) and swept by `tests/hard-goods.test.ts` with the rest; the armchair's leaning scatter cushion is the one placement that mixes two axes, as it did before. It replaced `FitToDim`, the per-axis stretch of fixed metres whose last users these three were. **The half that is not cosmetic is `DINING_CHAIR` / `OFFICE_CHAIR`'s `seatTop` / `armTop` and `back`**: `tuckProfile` and `seatBackShare` (`lib/layout-rules.ts`) read them, so how high a chair reaches under a table and how much of its depth its back takes are the drawing's own numbers, not literals beside it — and they are the old drawings' values, so a chair tucks exactly as far as it did. `tests/chair-form.test.ts` holds the drawn seat top and back face to them at 46 sizes, and the joinery (slats in both rails, casters on the floor, a straight-ahead spoke, legs under the arms they carry). |
| `lib/parts-catalog.ts` | Room defaults + catalog data. |
| `lib/scene-store.ts` | Scene parts CRUD + grouping. |
| `lib/storage.ts` | IndexedDB room persistence. One room is a set of keys: `room:{id}:meta` (`RoomData`: name, `layoutId`, size, `roughSize`, `wallColors`, `site`, `footprint`, `detectedObjects`, `version` — `ROOM_SCHEMA_VERSION` is 2, the first non-additive change, where `locked` came to mean *kept*), `:scene` (the parts), `:transforms` (positions, rotations, dims, `hidden`, `pinned`, `parentIds`), `:cap:*` (photos, each with its `pose`), `:layout:*` (saved arrangements), `:touched` and `:wrote:{part}`. A `detectedObjects` row holds `uid`, `label`, `conf`, `source`, `locked`, `box`, `category`, `dimMM`, `position`, `yaw`, `shape` and the two a person's review adds: **`sameAs`** (the uid of an earlier row this one repeats, so it is not built) and **`seenAt`** (the spot combined from every sighting linked to a kept floor piece, written on Continue and preferred by the room builder; both from `lib/sighting-links.ts`, read and written by `lib/detection-record.ts`). Deleting a room is a **soft delete** — keys move under `trash:{ts}:` and `restoreRoom` undoes it; `purgeTrash` expires them after 30 days and `destroyRoom` is the irreversible path. A `room:{id}:touched` key carries the real `updatedAt`. **`meta` is retired first on delete and written last on restore**: there is no transaction across keys, and `listRooms` decides visibility from `meta`, so ordering it this way makes the visible state flip exactly once instead of leaving a room that appears in the workspace and opens empty. `restoreRoom` refuses when a live room already holds the id. Each detection carries a `uid`, which becomes its ScenePart id so a user's transforms survive a re-detect; records written before that fall back to the positional `${category}-${n}`. `reslotCaptures` moves the whole set of wall photos in one operation, for three reasons that each cost something: the WHOLE record travels (the pairwise swap it replaces re-wrote `{ slot, blob, takenAt }` and silently dropped `pose`, so reordering photos threw away the focal length, the tilt and the bearing — `pose` being optional is what let it typecheck); writes precede deletes (a vacated key that outlives its write is a duplicate the user can delete, a deleted key whose write never landed is a photograph that is gone); and a mapping that would land two photos on one wall is refused rather than absorbed. |
| `lib/scene-palette.ts` | Scene-side semantic colours — the one home for values the 3D layer, the canvas exports and the panels that edit them must agree on, since neither Three.js materials nor a 2D canvas can read a CSS custom property. Exports `SCENE` (selection / hover / locked / shell), `PLAN` (the floor-plan PNG's palette) and `defaultBodyColor(category, shape)`. Kept in sync with `globals.css` by hand, guarded by a test. **`defaultBodyColor` takes BOTH arguments**: within one category the shapes do not match (a dining chair is walnut, an office chair charcoal), and the renderer and the Inspector's "Default for this piece" swatch must return the same value. The predecessor took a single loosely-typed `category` and was keyed on material-group names, so 18 of 22 categories fell through to one tan default. It also carries **`DETAIL`** (the outline every `Box` draws, dark walnut legs, near-black hardware) and **`DECOR`** (the book / pot / vase / pillow sets `Dressing` scatters) — not recolourable, so deliberately out of `defaultBodyColor`, but each was a literal repeated across renderers, which is several values pretending to be one. There were literally two book palettes, six spines in `Dressing` and eight in `BookshelfGeo`, so the books on a shelf did not match the books beside it. A test now scans `components/three/*.tsx` and fails on any hex this module owns, shorthand included. |
| `lib/fit-check.ts` | **Will this actually fit?** `checkFit` seats one candidate with everything else locked and reports one of four answers with the room report's own reasons. Pure; asked from the Library's "Use my own size" through `addPieceToRoom`. See §5. |
| `lib/space-bound.ts` | **How wide a piece may be made here.** A wall piece's limit is its own wall (found by heading, not nearest point); anything else's is the room's reach at its angle, the drag's `roomIsWideEnough` solved for one side. Measures only; the Inspector's size fields and `addPieceToRoom` refuse and say `describeSpaceRefusal`'s sentence. Only a growing axis is refused; height never. |
| `lib/transforms.ts` | **Which of the two transform layers wins.** `resolvePart` / `resolveParts` merge the authored transform on `ScenePart` with the user's `useStudio` override, and this is the ONLY place that fallback is written — see below. Pure, no React, so the scene file and the wall mover resolve exactly the way the renderer does. It is no longer the whole answer to *where a piece actually is*: see `lib/rider-height.ts`. |
| `lib/rider-height.ts` | **Where a piece actually is**, which is the merge above plus one thing neither layer holds. A piece standing on a piece the user RESIZED has a stale Y in both — `setDim` settles nothing — so it is derived at read time and never written back (§ 12; a derived Y written into the override map becomes the rider's stored position, and the next read compares it against the AUTHORED support top and concludes the piece rides nothing). `resolveScene` is what any consumer rendering or exporting the room calls, and `tests/room-scene.test.ts` pins the three files still allowed to call the plain merge. The relation is REMEMBERED, not re-derived: `parentIds` unioned with `ridingParents` over the AUTHORED parts, honoured unconditionally when a drag recorded it and gated on the support's top having moved when it is merely inferred — plus `pos[1] <= 0` meaning *on the floor, riding nothing*, which is what makes the Inspector's **Floor** button stick. `riderYs` caches on reference identity because `Room.tsx` mounts a `Draggable` and a `Dressing` per part and both read it: uncached that was `2N + 8` whole-room derivations per store write, 14.3 ms per drag frame at 60 parts. Built and reverted twice before this; `docs/what-is-still-open.md` § 12 carries both defect tables. `ridersOf` walks the same relation the other way — everything standing on a piece, at any depth — for the model swap (`lib/swap-model.ts`, reached from the Inspector and the right-click menu), which must not ask what the new kind stands on with its own riders in the world: a box with a tray on it, swapped for an ottoman, went up onto the tray and wrote the loop *tray on box, box on tray*. The same relation is what every hand gesture plans its company from (`planConvoy`'s `restsOn`, typed `RiderRelation` so the raw `parentIds` will not pass): with the raw map a nightstand dragged or turned left the lamp the room came with floating where it had been, because nothing had linked it yet (`docs/what-is-still-open.md` § H.6.7). The relation's recorded half is written on a landing by BOTH tabs, through the store's `landOn` (`landedLinks`), for the piece under the hand; the plan used to write nothing, so a lamp moved there onto the other nightstand kept following the first. And the height pass takes the other brand, `RecordedLinks`, because it honours a recorded link unconditionally: handed the relation, every inferred link would be too. |
| `lib/room-scene.ts` | The React half of the above: `useRoomScene` (whole scene, memoised), `useRoomPart`, `usePartTransform` (one part, narrow subscription, for `Draggable` and `Dressing`), `useHasOverrides`, and `currentRoomScene()` for pointer handlers. The row here used to say "build a scene from a room / detections", which is `scene-spec`'s job, not this module's. |
| `lib/textures.ts` | Procedural normal/roughness maps (offline, zero assets). |
| `lib/light-units.ts` | Lumens → candela (isotropic and in-cone), and kelvin → sRGB via the Planckian locus. Pure and tested — the interface between how a lamp is described and how three renders it. |
| `lib/themes.ts` | One-tap restyle palettes — four, each a different room. |
| `lib/capture.ts` / `lib/image-quality.ts` | Photo capture + quality (the colour-sampling module is deleted — scanned pieces take default colours). `capture.ts` also owns **photo normalisation**: every photo entering the app is re-encoded to ≤1600 px on its long edge (`normalizePhoto`) and screened against a raster allowlist (`isAcceptedPhoto` — `image/*` also matches SVG, which has no pixels to measure). Nothing downstream wants more resolution, and four untouched 12 MP uploads exceeded the detection endpoint's inline-request ceiling. It also **strips metadata** on the passthrough path via `lib/jpeg-strip.ts` — see §3. `readCaptureFacts` is the one EXIF read, returning two things with two lifetimes: the `pose` persisted onto the `Capture` for as long as the room exists, and the transient facts that decide which wall this is and are then dropped. It MUST run on the original file — the strip destroys exactly what it reads, which is the point of the strip. |
| `lib/jpeg-strip.ts` | Removes EXIF (APP1), IPTC (APP13) and comment segments from a JPEG by byte surgery, so the image data is copied verbatim and the passthrough optimisation survives. Keeps JFIF density and the **ICC colour profile** — neither identifies anyone, and dropping the profile would shift the colours this app exists to get right. Returns the input untouched for anything it cannot parse: a photo that kept its metadata is a smaller problem than a photo we corrupted. **Read anything you need out of EXIF before calling it** — the focal length a future calibration pass wants lives in the segment this deletes. |
| `lib/appearance.ts` | Night mode's vocabulary and plumbing: `APPEARANCES`, the inline `APPEARANCE_BOOT` script that sets `<html data-theme>` before first paint, `applyAppearance` (with the one-frame transition blackout) and `applyThemeColor`. Applied after hydration by `components/AppearanceSync.tsx`. See "Night mode" in §6. |
| `lib/drag-live.ts` | The high-frequency drag channel, deliberately **outside** `useStudio` — see §5. |
| `lib/scene-file.ts` | The `.danmu.json` scene file — build, serialise, and defensively parse. The app's only import path and so its only untrusted input; see §6a. `buildSceneFile` bakes the studio's transform overrides so the file holds one truth per piece, and `parseSceneFile` never throws: it returns a reason, or a file plus the list of what it dropped. Its filename comes from `exports.ts`' `fileSlug`. |
| `lib/exports.ts` | **What to call a file the user is taking away** — `fileSlug` and `snapshotFileName`. The three downloads each named themselves: the scene file slugged the room's name with a length cap, the export menu slugged it without one, the floor plan did not slug at all — it was `floor-plan.png` every time — and the 3D view was the last holdout, a fixed `room-snapshot.png` that was the same for every room, so exporting three rooms left three files the browser silently numbered `(1)` and `(2)`. The cap earns its place too: a 300-character room name produces a filename the OS may refuse to write, which surfaces as a download that did nothing. Two things are deliberately NOT here — the furniture CSV (retired; see §5's top bar) and the transform merge (that is `lib/transforms.ts`, enforced by `tests/room-scene.test.ts`). Tested in `tests/exports.test.ts`. |
| `lib/units.ts` | Unit conversion (persistence always mm). |
| `lib/dates.ts` | Timestamp formatting — the counterpart to `units.ts`. Relative `editedLabel`, absolute `savedLabel`, and the workspace's recency buckets. |
| `lib/use-media-query.ts` | The one `matchMedia` hook. `useMediaQueryState` also returns `ready`, for callers that pick a whole layout and must not paint the wrong one first. |
| `lib/detection-record.ts` · `lib/sighting-links.ts` · `lib/repeat-sightings.ts` · `lib/slot-names.ts` · `lib/review-history.ts` | **Detection records and the review's answers.** `detection-record` is the one codec between a `Detection` and the stored `detectedObjects` row (both directions, so a field cannot be written and not read). `repeat-sightings` is the app's *guess* that two rows are one piece seen twice; `sighting-links` is the person's answer — `sameAs` on the later row — plus the combined floor spot (`seenAt`). `slot-names` holds the words a wall goes by and the one reader of them. `review-history` is undo / redo for the review, which lives in component state until `finish()`. |
| `lib/room-presets.ts` · `lib/room-start.ts` | The room shapes a new room starts from and the one way a room is made from one (the New room page and the empty rooms page's starter share it); `room-start` is the room as it first arrived, which **Start over** puts back. |
| `lib/rigid-parent.ts` · `lib/orphan-drop.ts` · `lib/to-wall.ts` · `lib/duplicate-place.ts` · `lib/press-selection.ts` | Gestures' company and edges: `cascadeTransform` carries what rests on a piece; `orphan-drop` says what happens to pieces standing on something deleted; `to-wall` is the Inspector's **Wall** button as a convoy gesture; `duplicate-place` puts a copy beside its original, never inside it; `press-selection` is what was selected when a press landed. |
| `lib/plan-annotations.ts` · `lib/plan-view-transform.ts` · `lib/plan-export.ts` · `lib/plan-hit.ts` | The 2D plan's arithmetic: where the outside-the-room annotations sit, client pixels to viewBox, the PNG and SVG exports (`lib/svg-sheet.ts` is the SVG surface), and what is under the pointer. |
| `lib/model-cache.ts` · `lib/backup-nudge.ts` · `lib/leave-note.ts` · `lib/page-leave.ts` | Local persistence beyond rooms: the detector's verified weights kept in Cache Storage after the first download (written by the page, not the service worker); the nudge to keep rooms from vanishing with site data; the synchronous leave note; the save-on-leave hooks. |
| `lib/label-suggest.ts` · `lib/photo-drop.ts` · `lib/photo-tag.ts` | The review and capture screens' small decisions: what to offer when a detected piece is renamed; what a drop onto a photo tile means (replace vs reorder); where a piece's name tag sits on the photo. |
| `lib/after-paint.ts` · `lib/brand-mark.ts` · `lib/site-url.ts` | Let a busy state paint before blocking work; the Danmu mark drawn once for the places that cannot share a renderer; the absolute site URL Open Graph tags need. |

### Night mode — `lib/appearance.ts`

**One setting, three answers.** `useSettings.appearance` is `system` (the default),
`light` or `dark`. It has two controls and only two: a **Night mode** segmented row in
Settings → Appearance, and the same row at the foot of the studio's View settings (the
laptop's gear, the phone's View sheet), because it is the one app setting someone
reaches for mid-session when the lights go down. Both read `APPEARANCE_OPTIONS`, so
the two cannot name a choice differently. No new canvas corner.

**How it reaches the page.** A pinned choice is written to `<html data-theme>`;
System writes nothing and lets `@media (prefers-color-scheme: dark)` decide, so a
device that flips at sunset takes the app with it and no script has to notice.
`[data-theme="light"]` is what lets Light win on a dark device.

**No flash.** React runs after first paint, so it cannot set the attribute in time.
`APPEARANCE_BOOT` is a few lines of ES5 inlined in `<head>` by `app/layout.tsx`: it
reads the same `danmu-settings` record the store persists, through the same
vocabulary, and sets the attribute before the stylesheet paints. It never throws
(blocked storage is simply System). The CSP needed nothing: `script-src` already
carries `'unsafe-inline'` for Next's bootstrap — if that ever tightens to a hash, this
string is the thing to hash. `<html>` carries `suppressHydrationWarning` for exactly
that one attribute. After hydration `components/AppearanceSync.tsx` keeps the
attribute in step, re-points the two `theme-color` metas (`viewport.themeColor` emits
one per scheme, which follows the DEVICE, so a pinned choice sets the matching one to
`all`) — and again whenever Next rewrites those tags, which it does on every
client-side navigation (a MutationObserver; found in the browser walk, where a pinned
Dark lost its status-bar colour on the way into the studio) — and re-reads the record
when another tab changes it.

**No transition storm.** Every control with a colour transition would fade on its own
clock. `applyAppearance` sets `data-theme-switching` for the frame the colours change
in, and `globals.css` turns every transition off under it; the attribute comes off two
frames later. A System flip while the app is open gets the same treatment.

**The palette.** `globals.css`' `:root[data-theme="dark"]` restates every COLOUR
token. It is an actual dark: plain neutral greys (#0A0A0A to #242424, no hue), never pure
black, stepping LIGHTER with elevation. Two earlier palettes carried the light paper's warm
hue into the dark (strongly, then as a trace) and both read as a styled effect rather than as
night mode, so the papers are held neutral by test. The ink is a neutral off-white, the
moss is a cleaner sage (`--accent` still a fill, under 4.5:1 on purpose), amber stays warm,
and shadows go black and heavier. Ink surfaces invert with the rest: `--ink` is chalk and `--on-ink` /
`--on-accent` (aliases of `--paper`) are dark, so the primary button and the photo
chips are chalk with dark type, and their warn/success type is brought DOWN to a
shared lightness. CSS cannot OR a media query with an attribute selector, so the
palette is written twice; the second copy, under the media query, is generated by
`node scripts/sync-dark-palette.mjs` (`--check` to verify).

**What does not theme, deliberately:** the 3D room — walls, floor, furniture, and the
lighting mood's sky behind it — is the user's room under its own light, not the app's
paper (`SCENE` and `lib/lighting-moods.ts` stay single-valued); the sky tokens; the
piece halos and `--scrim-photo`, which stand on a photograph; the floor-plan PNG
(`PLAN`), which is a document to print or send and stays on light paper; and the
rasters and `app/global-error.tsx`, which render without the stylesheet. The 2D plan
on screen is drawn with tokens and themes with everything else.

**Held by tests.** `tests/color-tokens.test.ts` reads the light and dark blocks
separately (the dark one layered over the light, as the cascade does), checks every
contrast claim in each against its own palette, asserts the body-type tokens clear
4.5:1 on all four papers and `--edge` 3:1 on the grounds controls stand on, that the
mirror equals the dark block, that every light colour token has a dark value, that the
dark papers are warm and not black, the photo-chip silhouette in both themes, and
that `viewport.themeColor` is the manifest's `PAPER_0` / `PAPER_0_DARK`.
`tests/appearance.test.tsx` runs the boot script itself against stored records,
corrupt ones and a throwing storage, and drives the View menu's switch through to the
attribute.

### Two shells, and what each route stands in

Nine routes used to carry **four unrelated page skeletons**. They shared the
tokens and the components and agreed on nothing structural, so a user crossing
routes re-learned where things live and a developer adding a screen had four
precedents to pick from. There are now two shells and two deliberate exceptions.

| Shell | Owns | Used by |
|---|---|---|
| `components/studio/StudioShell.tsx` | Picks the layout for the window: `DockedShell`'s two rails from 1024px, `SheetShell` below (one docked pane on a tablet, toolbar + sheet on a phone), plus the `ready` paint gate | `/room/[id]/model` · `/room/[id]/plan` |
| `components/ui/DocShell.tsx` | The `.chrome-bar`, the mark (always a link), the breadcrumb, the content measure, and the `hero` wash | `/` (rooms) · `/settings` · `/onboarding/layout-pick` |

**`.chrome-bar` is the app's one bar**, in two sizes — the 56px default and the
studio top bar's `--tight` 48px. It **wraps at any width, not below a
breakpoint**: a breakpoint has to be right about the widest its contents can get,
and the studio bar holds a logo, a breadcrumb, a room name of unknown length, a
save hint, two tabs and three controls — about 900px of nowrap content, which is
why the hand-rolled `height: 48` version simply overflowed sideways under roughly
a 950px window. `min-height` rather than `height`, so a single row still centres
at exactly the old size. Two rules inside it: the group that must stay together
and trailing uses `.chrome-bar__end` (`margin-left: auto`, because a `flex: 1`
spacer stays behind on row one when the bar wraps), and exactly one item is given
`minWidth: 0` so it ellipsises rather than widening the bar — in the studio that
is the room name, never the breadcrumb, which is the way out.

`StudioShell` is pure de-duplication: both room tabs declared **byte-identical**
shell code, differing only in the loading sentence. Two copies of a layout is two
places for it to drift, and these tabs had already drifted everywhere else. What
stays with each page is what goes **on** its work surface — genuinely different
between a 3D room and a 2D drawing. A keyed `Fragment` wraps the caller's
`<main>` so it remains the direct grid item and React does not re-mount a WebGL
canvas every time the viewport crosses the stacking threshold.

`DocShell` replaced three hand-built top bars that agreed on the class and
nothing else: the mark was a plain graphic on the workspace and a labelled link
on settings, so the one affordance every other page trains you to click did
nothing there. It also retires `ds-label` as a page-identity device — a
breadcrumb says what the label said *and* where you came from, in the same width,
which is why Settings no longer needs a separate "Close" button. `back` is a slot
rather than built in, because `router.back()` is history and the breadcrumb is a
fixed destination; only the route knows which of the two it means.

**One pair of routes deliberately opts out, and should stay out.**
`/onboarding/{capture,detect}` are a viewfinder and a review queue; a document
shell has nothing to offer a live camera feed. Forcing them in would be the same
mistake as leaving three bars. (A welcome page at `/` used to be the other
opt-out, as a hero with no breadcrumb. It is gone: the rooms page is the first
screen, and its empty state is the first-run one.)

Those three were then **audited on their own terms**, and the opt-out held: no
literal colour, no literal `z-index`, no `#fff` in either of the big two;
`NOTICE_TONES` already splits fills from `-text` variants correctly; the
`toRecord`/`fromRecord` codec is symmetric (`locked` is restored at the load site
into the `confirmed` set, because it is per-index UI state rather than part of a
`Detection`); and every absolutely-positioned overlay in capture is an annotation
on a photo tile or the viewfinder, not chrome competing for a corner.

What the audit did find was the **same drift, from the same cause, as the two
studio tabs**: capture and detect each hand-built the identical bar lead — Back,
a divider, the mark — and had diverged to 34px vs 32px buttons, `0 8px` vs
`0 10px` padding, 12 vs 12.5px labels, and `aria-hidden` on only one of the two
dividers. That triple is now `FlowBarLead` in `ui/primitives.tsx`.

Its `markHref` is **optional on purpose**, and this is the one place in the app
where the mark is not a link. Capture passes an href because `persistBlob` writes
every shot to IndexedDB as it is taken, so leaving costs nothing. Detect passes
none: its entire review — what is kept, edits, hand-drawn boxes — lives in
component state until `finish()` writes it, and a logo is a low-intent click
target in a way an explicit Back button is not. Do not "fix" detect's to match.

### UI primitives worth knowing (`components/ui/`)
| File | Notes |
|---|---|
| `Select.tsx` | Combobox trigger + listbox. The list is **portalled to `<body>`** and positioned fixed — the units picker lives inside the Inspector's scroll container, where an absolute popup gets clipped — and flips above the trigger when the room below is tight. Focus stays on the trigger (`aria-activedescendant`); Up/Down change the value while closed, plus type-ahead, Home/End, Esc (stopped, or it would also clear the studio selection). An outside scroll closes it, but a scroll *inside* the list does not: opening on a value far down the list scrolls it into view. `short` renders an abbreviation on the closed trigger when the full label will not fit. |
| `NumberField.tsx` | Measurement input with our own two-chevron stepper (the native spinner is suppressed app-wide). Hold-to-repeat reads the clock and pays at most 3 steps per tick — a plain interval drifts badly when every step re-renders an inspector and a 3D scene, and pure clock catch-up turns one starved tick into a huge leap. It calls `onChange` through a ref, since callers rebuild that closure each render over their own local state. Chevrons are `aria-hidden` + `tabIndex -1`: the input is already a spinbutton and Up/Down step it. |
| `StorageToast.tsx` | One live region for the whole app, plus the imperative `toast()`. Lifted clear of the studio's bottom-right control cluster on `/room/` routes — the card takes pointer events, so at the default offset it swallowed their clicks. |
| `DocShell.tsx` | The document-route shell — see above. Takes `trail` (the breadcrumb), `actions`, `back`, `measure` (`page` \| `prose`) and `variant` (`plain` \| `hero`). |
| `FlowStepper.tsx` · `BuildingRoom.tsx` · `FindingFurniture.tsx` · `LoadingOverlay.tsx` | The photo route's furniture: where you are (Shape, Photos, Furniture, Room), the last step's "building" screen, the wait while the finder runs, and a blocking progress overlay. |
| `IsoRoom.tsx` · `ShapeIcon.tsx` | The Building screen's isometric room, and the chip that draws a piece's shape at the start of list rows. |
| `Confirm.tsx` · `ColorPicker.tsx` | Promise-based confirm modal; HSV picker. Both exist to keep an OS widget out of the UI. |

### Waiting: what the app shows while it works

Four patterns, one per kind of wait, so a wait is never a screen that looks finished or a
list that looks empty.

| Wait | What it shows | Where |
|---|---|---|
| **A room opening** | `CanvasVeil`: opaque paper over the canvas and its floating chrome, "Opening your room…" until `RoomSync`'s three reads are in (`useScene.hydratedRoomId`, set only there, reset at the start of every load), then on the 3D tab "Building the 3D view…" until the first frame has been DRAWN — not merely begun — without an uncaught error (`lib/first-frame.ts`, via `Room`'s `onFirstFrame`). Three broken frames in a row, or a loop that stops after one, keep the veil up with "The 3D view could not draw this room" and a **Switch to Smoother and reload** button (`roomHost.failed`), because a render that throws leaves a dark canvas that hover still raycasts into — the n8ao crash looked exactly like that. Before it, the studio drew whatever the store still held: the previous room, or the starter room. The words arrive after a beat (`.veil__say`), so a one-frame load is a frame of paper, not a flash of text. `StudioShell`'s pre-layout "Setting up your studio…" uses the same look. | both room tabs |
| **A press that takes a while** | The button says so (`Fixing…`), and at **full strength**: `.ds-btn[aria-busy="true"]:disabled` undoes the disabled rule's half opacity, which had made the spinner faint and the button read as switched off. After `SAY_WORKING_AFTER_MS` (600 ms) `toastWhile` also puts up a working toast ("Arranging your room…"), taken down when the work settles either way, so the result toast is the only card left. Under 600 ms nothing extra is said, since a card that flashes for a frame is flicker. It needs the arranging worker: on the inline fallback the solve holds the thread and nothing can paint anyway. | Fix, Try a fix, Re-fit |
| **A search** | Placeholders the shape of what is coming (`.ds-skeleton`, breathing) and a live region saying "Finding more…". | the ideas gallery |
| **A list being read** | `.ds-skeleton--row` rows and an `sr-only` status, instead of the empty-state sentence. "No saved layouts yet", "No rooms yet", "No room is open" and a room briefly called "Living Room" were all said during the read, about rooms that had layouts, rooms and names. | Layouts, the room switcher, Settings, the top bar's name, the workspace |

A finished export says so too, naming the file ("Floor plan saved · den-floor-plan.png"),
because a download is easy to miss on a phone. The floor-plan export also used to drop
its own failure: `exportPlanPng`'s promise was not awaited, so an encode error rejected
into nothing. `tests/export-menu-wired.test.tsx` holds both.

### Two layers, one fallback

A part's transform lives in two places, and it is meant to:

| Layer | Holds |
|---|---|
| `useScene.parts` → `ScenePart.pos/rot/dimMM` | The **authored** scene — where `defaultScene` put a piece, or where the geometry engine resolved a detection to. |
| `useStudio.positions/rotations/dims` | The user's **edits**, keyed by part id. These win. |

**Do not collapse them.** The path that needs the separation is easy to miss: dragging
a piece writes *only* the override map, so a detected room whose furniture the user
has only moved carries overrides and **no scene snapshot at all**. Re-scanning then
rebuilds `parts` from the new detections while those moves re-apply by id — which is
what `storage.ts` means by "each detection carries a `uid` … so a user's transforms
survive a re-detect". Folding the maps into `ScenePart` takes that survival with them,
and any way to say "put this piece back where it was found".

What the separation must **not** be is open-coded. `positions[p.id] ?? p.pos` written
by hand is a silent bug the moment one of the three lines is forgotten: the piece
renders, the numbers look plausible, and it is simply in the wrong place.
`lib/room-scene.ts` had already declared itself the one place that merge happens —
and four files used it while **thirteen** wrote the fallback out again, because the
un-memoised version rebuilt the whole array on every render of every consumer and the
hot paths could not afford it.

So: the merge lives in `lib/transforms.ts` (pure) with memoised hooks over it in
`lib/room-scene.ts`, and `tests/room-scene.test.ts` sweeps `app/`, `components/` and
`lib/` for a hand-written fallback and fails on one. It found the thirteenth site
itself — a shadow-camera fit in `Room.tsx` that grep had missed — which is the
argument for the sweep over a comment.

Reading a raw override *without* the fallback is still legitimate and stays allowed,
because sometimes the question really is "has this been overridden": `Draggable` and
`DynamicPart` divide a stored dim by the **authored** `dimMM` to get a scale factor,
and the resolved value cannot express that (it would always be 1).

### Data flow (decoration loop)
`scene-spec` defines a part → `scene-store` holds the instance → `Room` renders
each part via `DynamicPart` (geometry) + `Dressing` (decor sibling) → `Pickable`
selects, `Draggable` transforms/commits back to `useStudio` → `RoomSync`
auto-saves to IndexedDB.

`RoomSync` treats a **saved empty scene as real**: `loadSceneParts` returns
`undefined` when there is no snapshot, so `[]` means the user emptied the room on
purpose. Guarding the load on `length > 0` instead rebuilt the starter scene, and
deleting every piece then reloading brought all the furniture back. Scene parts
also flush on unmount, the way transforms do, so leaving a room inside the 300ms
debounce does not drop the last edit.

Leaving the PAGE unmounts nothing, so every pending save also runs when the page is
hidden or left (`lib/page-leave.ts`). The Room section's size boxes and the Inspector's
Exact size fields commit first, because that commit is what hands `RoomSync` the change;
then whatever `RoomSync`'s three writes still had waiting goes as ONE transaction
(`roomStore.savePending`), so it lands whole or not at all. As separate saves, a closing
page kept whichever one it let finish, and a typed width came back without the outline
and the furniture that went with it. It is the same save the debounces make: whichever
of the three comes due first takes the other two with it, because a wall move saved its
outline on one timer and the furniture it carried on another, and a reload between them
brought back one without the other. The size boxes commit and do not save — their own
save of the three numbers stored a new width against the old outline — and they commit
when they go away, too, rather than 200 ms later into whichever room is open by then.
The transaction asks for its commit as soon as its last put is made, on the one
connection the room's load opened, because a reload does not wait for auto-commit. With
the room in it, that put waits for a read, and a reload does not wait for that either, so
a typed room size was lost on a reload, whole. When the page goes with a room edit waiting,
`RoomSync` also writes that save to localStorage, which a leaving page can finish because it
is synchronous (`lib/leave-note.ts`). The next open replays it through the same transaction,
each part — shell, positions, scene — only if nothing has written that part since, so the note
never overwrites a newer save and a rename or a photo in between does not cancel it. Every
writer of those three parts stamps them with the time its data was taken
(`room:{id}:wrote:{part}`). The replay gets one try, spent only once the room it failed on is on screen. The note is cleared when its save lands,
by the replay, and by the room list for a closed tab's (`roomStore.settleLeaveNotes`). A blind put of the room from memory would have been simpler,
and would put back a rename made in another tab (`docs/what-is-still-open.md` § 47).

---

## 6a. The scene file — `lib/scene-file.ts`

A room lives in one browser's IndexedDB and nowhere else. That is the privacy
promise working correctly, and it is also why two of the four success cases in
`PRODUCT.md` had nothing to stand on: you could not show a layout to a partner or a
landlord, and you could not survive the browser evicting its storage. A file answers
both without a server.

The room grid's first tile is **New room**, in the first recency group, where a new
room would land anyway. Making a room is what this page is for and its only control
sat in the far corner of the bar — a diagonal across the whole viewport from where
the eye starts. Deliberately not a second `--primary`: the bar's `New Room` keeps
that claim, and this is the quiet empty slot beside the rooms that exist. It hides
while the filter is on, because a filtered grid is a set of search results and
"create" is not one of them.

`Save file` (studio top bar, both tabs) → `front-room.danmu.json`. `Open a file`
(the rooms page's chrome bar and its empty state) → a **new** room, never a replacement
for the one you have open, because `roomStore.importScene` mints its own id.

### What travels

The room — name, footprint polygon, wall paint, site, and whether its size is still a
rough one (`roughSize`: a guessed 6 × 5 m should not open on someone else's screen as a
measured room; `false` reads as measured, anything else is reported in `dropped`) — and every piece with its
size, position, rotation, colour, decor and light. Transforms are **baked**:
in the running app a part's position lives in both `ScenePart.pos` and
`useStudio.positions`, reconciled by an unwritten "overrides win", and a file is the
one place that ambiguity can be resolved rather than propagated. What the user is
looking at is what gets written; `sceneFileToRoom` puts it back with empty override
maps.

### What deliberately does not

- **The photographs.** `Capture` blobs stay behind, and this is the decision in the
  format worth defending. A file exists to be sent to someone; the captures are
  pictures of the inside of the user's home. Everything else in a room describes
  furniture — the captures describe a place. Shipping them would mean the first time
  anyone shared a layout they would also, invisibly, share photos of their living
  room. (They are large, too, and the geometry has already been extracted.)
- **`detectedObjects`** and per-part **`fromDetection`** — the photo pipeline's
  intermediate representation, carrying boxes into images the file does not contain.
  The parts *are* their resolved output.
- **`id` / `createdAt`** — they describe a record in somebody's IndexedDB, not a room.

### A file is untrusted input, and is treated exactly like an AI hint

This is the first thing in the app that parses bytes a stranger produced, so the
trust boundary of §4 applies with the same force: **a number from outside the
geometry engine is a hint.** Every imported size goes through `clampDims`; every
shape and category is checked against the runtime vocabularies (`SHAPES`,
`CATEGORIES`, `DECOR_KINDS` in `scene-spec.ts`, `LAYOUT_IDS` in
`storage.ts`); every colour must match `#rrggbb` before it reaches a Three.js
material or a style attribute; and file length, part count, polygon vertices, string
lengths and light units are all bounded, because "the user picked this file" is not a
promise about its contents. `1e400` is the case worth remembering: JSON has no
`Infinity` literal but that expression parses to one, and an infinite coordinate
turns every comparison false and every matrix `NaN` without throwing anywhere.

**Those vocabularies are `as const` arrays with the unions derived from them**, not
unions with a parallel `Set`. A validator that can fall behind the type it validates
would drift silently in the worst direction — quietly refusing a shape the app grew
last week.

The parse is **lossy on purpose and never silent**. An unknown shape drops the piece
rather than guessing at it; an unreadable colour drops the field and keeps the piece;
a broken footprint falls back to the layout preset; **an out-of-range ceiling is
clamped into `ROOM_HEIGHT_M` and named**. Every one of those is reported in
`dropped`, which the import toast shows and makes sticky. Refusing a whole file over
one bad field would make a version skew unrecoverable — and pretending nothing was
lost is the other failure.

The ceiling is worth naming because it was the exception, and the exception cost a
room. It was fatal for the whole file, and this app had *written* rooms that the
1.8 m floor rejects: the dimension editor gated every axis with the side range until
`ROOM_HEIGHT_M` existed, and the ceiling-fan bug that prompted that range was
reported from a 1.65 m room. Saving such a room and opening it again answered "that
room file is missing its room" — a message naming the wrong problem, about a file
this app produced, with no way forward. A ceiling was also the one *dimension* in the
file treated as fatal rather than lossy, while every imported part size next to it
was already being clamped by `clampDims`. Width and depth stay fatal, and the
asymmetry is deliberate rather than left over: a width of 0 is not a room with odd
proportions, it is no floor to stand furniture on. `Infinity` stays fatal too — the
`1e400` case above — because clamping it would quietly turn a corrupt file into a
legal 12 m ceiling, which is the one place where lossy would be dishonest.

A file whose `version` is *newer* than `SCENE_FILE_VERSION` is refused by naming the
skew ("saved by a newer version of Danmu"), because the fix is on this side and the
user cannot infer that from "invalid file". Older files are read: every change so far
is additive, the same contract `RoomData` lives under.

### Write order

`importScene` writes the furniture first and `meta` **last**, mirroring `restoreRoom`
for the same reason — there is no transaction across keys and `listRooms` decides a
room exists by its `meta`, so an interrupted import leaves orphaned payload keys
rather than a room that lists in the workspace and opens empty
(`tests/storage-ordering.test.ts`).

---

## 7. Known limitations
- Group transforms are **move-only** (no rotate/scale-as-one yet).
- A scene file carries no photos, so a captured room round-trips as furniture and
  dimensions only — re-detecting needs the original device. This is deliberate (§6a).
- WebXR / true measurement calibration deferred; 4-wall capture only.
- **All** furniture is procedural, by design rather than by omission: a piece is a
  `Shape` this app draws. There is no mesh download path and no mesh cache.
- BYO key lives in browser memory — Settings warns users to scope / referrer-
  restrict it.

---

## 8. Roadmap
- **Group rotate / scale-as-one** to finish multi-select (translate done).
- More parametric shapes + richer decor kinds.
- Grouping rooms into one project (the rooms page lists rooms; there is no parent above a room).
- Export polish — the scene file and both PNG exports have shipped; what is left is
  a nicer share affordance around them.

> **Explicitly NOT planned:** reintroducing AI image generation (render / compose
> / compare / share) or the carpenter spec / cutlist / build-cost feature. Both
> were removed in the pivot to a local-first decoration simulation.

---

## 9. Build & run

```bash
pnpm install
pnpm dev          # http://localhost:3000
pnpm typecheck    # tsc --noEmit
pnpm test         # vitest run --disableConsoleIntercept — pure logic, plus the files that opt into jsdom
pnpm test:watch   # the same, watching
pnpm build        # next build
pnpm lint         # eslint . --max-warnings 0 — `next lint` is gone in Next 16
                  # flat config, ESLint >= 9; the only lint gate (`next build` no longer lints)
pnpm audit        # dependency advisories; transitive fixes live in pnpm.overrides
pnpm vendor:ort   # copy onnxruntime-web into public/ort/ so it loads same-origin
pnpm hash:models  # print SHA-256 digests of public/models/ for MODEL_DIGESTS
pnpm hash:models --verify   # …and check the mirror serves the same bytes (~62 MB)
pnpm sweep:routes # minutes-long refusal-set sweep behind tests/suggest-tidiness.test.ts — a measurement, not a gate
```

`.github/workflows/ci.yml` runs typecheck, lint, test and build on every push to `main` and every
pull request, plus `pnpm audit` as an advisory step that cannot fail the job. One job, `contents: read`, no secrets — a local-first app with no
backend has nothing to give a build. Node is 22 and pnpm comes from
`packageManager`, so CI does not carry a second copy of either version.

The build step reads its **output** as well as its exit code, because Next 16
reports a `next.config.mjs` key it does not recognise as a warning and builds anyway —
a setting that silently stopped meaning anything. (Up to Next 15 the same grep caught
`next build`'s own ESLint pass linting nothing while exiting 0; Next 16 removed that
pass, so `pnpm lint` is the only lint gate.) `tests/toolchain.test.ts` pins what the
lint config itself must keep: ESLint >= 9, `next/typescript` extended, every bundled
plugin family (React, hooks, jsx-a11y, import, Next) still reporting a defect end to
end, the config not ignoring itself, and the classic React hook rules on while the React Compiler's are
deliberately off.

Next's build cache (`.next/cache`) is carried between runs, keyed on the lockfile
plus the sources a build reads — not `**/*.ts`, which would hash `node_modules`
as well. On the runner that takes the compile step from 17.1 s to 4.0 s; locally,
from 110 s to 14 s.

### Offline

The app was always offline-*tolerant* — pull the network mid-session and the
geometry engine, the solver, the room report and IndexedDB keep working, because
none of them fetch. What failed was a **reload**: the browser had nowhere to get
the document from, so it showed its own error page for an app that needed no
network. `public/sw.js` closes that, and `app/manifest.ts` makes the result
installable (`components/ServiceWorkerRegistrar.tsx` registers the worker, in production only).

| Request | Strategy | Why |
|---|---|---|
| Cross-origin | **not intercepted** | Gemini and the weights (the ORT runtime is same-origin, `/ort/`). A cache is storage; storing those is not the worker's business. |
| `/_next/static/*` | cache-first | Content-hashed, so a URL match is always the right bytes. |
| Navigations | network-first, then this exact URL, then the same page under another query (`/settings?from=…` is one document), then `/` | A reload of `/room/<id>/model` must come back as that room, not the home page. |
| Other same-origin | network-first, cache fallback | The manifest, the icon, RSC payloads for client-side navigation. |

Verified in a real browser rather than reasoned about: after an offline reload of
the studio, the room panel renders **identically** to online — same clear-floor
percentage, same verdict — with no console errors. Non-GET and `Range` requests
are passed through untouched.

The worker precaches only the two routes with fixed URLs, `/` and `/settings` (its cache names carry a version, rotated when a route moves); everything else is cached on first use. Two limits, both deliberate. **The first visit must be online**: there is no
build-time precache manifest, because a hand-written file in `public/` cannot know
Next's content-hashed chunk names, and generating one means writing into `public/`
after a build that the target hosts have already snapshotted — it would work
locally and ship empty. And **no `skipWaiting()`**: a new deployment's chunks do
not match the old document, so the new worker waits for the next load rather than
serving a half-updated app to someone mid-arrangement.

`tests/service-worker.test.ts` runs the worker in a small
`ServiceWorkerGlobalScope` (`tests/helpers/sw-harness.ts`) with a network that can
be told to fail, so the strategy is tested as behaviour. Every assertion was
mutation-checked — which is how a redundant `cache.match` in the navigation
fallback was found to be dead code and removed.

### Third-party bytes, and the headers that bound them

The optional local detector is the only part of the app that executes or parses
anything fetched from outside. Two controls exist because of it:

- **`pnpm vendor:ort`** copies the ONNX Runtime out of `node_modules` into
  `public/ort/` (git-ignored); `dev` and `build` run it first and it skips when the
  version marker matches. A dynamic `import()` cannot carry a subresource-integrity
  hash, so there is **no CDN fallback**: if the directory is missing the detector
  is unavailable, the scan screen says so (`LOCAL_UNAVAILABLE`) and nothing runs
  on-device.
- **Weights** are format-checked on every remote fetch (ONNX protobuf magic plus a
  size window) and digest-checked against `MODEL_DIGESTS` in
  `lib/model-verify.ts` — the boundary is its own module now, because inside
  `local-detect.ts` every path to it went through a dynamic `onnxruntime-web`
  import and it therefore had no test at all. `tests/model-verify.test.ts` is that
  test. All three files are pinned, and each digest was verified
  on both sides — the local export and the bytes the mirror actually serves —
  because a pin taken from the local copy alone would fail closed and silently
  disable the detector for every fresh clone. `pnpm hash:models --verify` does
  both sides and is the command to re-run when re-pinning. The class-name JSON is
  covered too: it is not code, but it decides what every detection is *called*,
  and it used to arrive through a bare `fetch().json()`.
  A mismatch is meant to refuse: the detector reports unavailable and the Gemini /
  manual-box paths carry on.

`next.config.mjs` carries the CSP and the rest of the security headers. Every host
in it is listed with the reason it is allowed; if a feature stops needing a host,
delete it there.

- **Windows / PowerShell** dev environment. The room route dir is literally
  `[roomId]` (brackets) — PowerShell treats brackets as wildcards, so use
  `-LiteralPath` with file cmdlets on those paths.
- **No secrets in the repo.** The AI key is entered at runtime and stored in the
  browser only; `.env*` and `.claude` are git-ignored.
- Licence: **MIT**. (The optional local YOLOv8 weights you export are AGPL-3.0 —
  fine for this open-source project; they are not committed.)
