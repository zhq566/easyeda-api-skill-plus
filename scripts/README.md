# scripts/

Utilities for driving a live EasyEDA Pro client through the bridge server.

## `bridge-server.mjs`

The WebSocket/HTTP bridge. Start it in the background before anything else:

```bash
node scripts/bridge-server.mjs &
```

It auto-binds the first free port in `49620-49629`.

## `eda-exec.mjs`

Run a JavaScript snippet inside the connected EasyEDA client **without** shell-escaping the code.
This replaces the `curl -d '{"code": "..."}'` pattern in `SKILL.md`, which breaks on Windows
`cmd.exe` / PowerShell (quoting and UTF-8 mangling of non-ASCII property names) and is not
usable for anything longer than a single expression.

```bash
# run a file, print the result JSON
node scripts/eda-exec.mjs my-snippet.js

# write the result to disk (avoids terminal encoding problems with CJK text)
node scripts/eda-exec.mjs my-snippet.js --out out.json --unwrap

# list connected EDA windows / target a specific one
node scripts/eda-exec.mjs --list-windows
node scripts/eda-exec.mjs my-snippet.js --window <windowId>

# read code from stdin, custom timeout (default 120s)
node scripts/eda-exec.mjs - --timeout 300 < my-snippet.js
```

The snippet is wrapped as:

```js
return await (async function (eda) { /* your file */ })(eda);
```

so top-level `await` and `return` both work. `console.log` output is **not** captured — always
`return` a serializable value.

Exit codes: `0` ok · `1` execution/HTTP error · `2` bridge or EDA client not reachable.

## `sch-geometry-audit.mjs`

**Offline geometry auditor** — run with plain `node`, never through the bridge. This is the
strongest connectivity oracle available; use it whenever `sch_ManufactureData.getNetlistFile()`
returns `undefined` (which it does on some pages, for every format).

It rebuilds the electrical graph from raw segment coordinates: union-find over segments (endpoint
equality **or** a vertex lying anywhere on another segment), net names per connected component, pin
resolution, and flag attachment.

```bash
# 1. dump geometry from the live client
node scripts/eda-exec.mjs scripts/snippets/sch-geometry-dump.js --out geom.json --unwrap

# 2. audit it
node scripts/sch-geometry-audit.mjs geom.json
node scripts/sch-geometry-audit.mjs geom.json --baseline golden.json   # regression check
node scripts/sch-geometry-audit.mjs geom.json --json report.json --quiet
```

It reports, and fails (exit 1) on the first three:

| Section | Meaning |
| --- | --- |
| `UNATTACHED NET FLAGS` | **each one is 1 DRC `fatalError`.** Must be 0. |
| `MULTI-NET PINS` | a pin reachable from two different net names — a real short. Must be 0. |
| `COLLINEAR OVERLAPS` | two different nets running along the same line — they get merged. Must be 0. |
| `DIFFERENT-NET CROSSINGS` | perpendicular crossings. Harmless, informational only. |
| `WIRE HYGIENE` | zero-length segments and self-retracing polylines. Cosmetic. |
| `DANGLING PINS` | pins touching no wire. Normal for spare MCU GPIOs / NC pins. |
| `BASELINE DIFF` | `OK / WRONG / UNEXPECTED DANGLING` against `golden.json`. |

Baseline file format — capture it once from a known-good page:

```json
{ "nets": { "GND": ["C1.2", "R5.2"], "3V3": ["U2.1"] },
  "floating": ["U3.8(PA13)", "U3.15(PA8)"] }
```

`floating` entries are `DESIGNATOR.PINNUMBER(PINNAME)`; they are the pins allowed to be dangling,
so a layout change that accidentally disconnects a real pin still shows up as `UNEXPECTED DANGLING`.

**Float drift matters.** Primitive placement can yield `930.0000000000001` where the wire vertex is
`930`. The tool snaps every coordinate to 1e-3 before comparing; without that you get phantom
"unexpected dangling" pins that are physically correct.

## `annot-diff.mjs`

**Offline netlist diff** — run with plain `node`, never through the bridge. Compares two netlist
exports (`sch-netlist-verify.js` output) and answers "did my annotation pass change connectivity?".

```bash
node scripts/annot-diff.mjs nt.json nt2.json nl0.json nl3.json
```

`nt.json` / `nl0.json` are the "before" pair, `nt2.json` / `nl3.json` the "after" pair (the tool
accepts `before-tags before-nets after-tags after-nets`). It prints, per net, the visible-tag delta;
lists any wire still carrying **more than one visible `Name` tag**; asserts the net *set* is
unchanged; and prints per-net pin-membership differences plus the component count.

The two-file form matters: a netlist alone says nothing about *labels*, and a label dump alone says
nothing about *connectivity*. Comparing both is the only way to prove that renaming/hiding tags did
not silently rewrite a rail — which is exactly what happens when a power flag is moved (see Notes).

## `sch-annot-plan.mjs`

**Offline annotation planner** — plain `node`. The single entry point for the four cosmetic
repairs that a generated schematic always needs: net-flag placement, duplicate wire tags, missing
parameter values, and module-frame sizing.

```bash
node scripts/sch-annot-plan.mjs fc.json tw.json a1.json nt.json --out annot-plan.json --emit scripts/snippets/gen
```

Inputs: `fc.json` (frame census), `tw.json` (text dump), `a1.json` (`sch-annot-audit.js`
output), `nt.json` (netlist). It emits four snippets, in this order:

| File | Operation |
| --- | --- |
| `gen/A-frames.js` | `sch_PrimitiveRectangle.modify(id, {topLeftX, topLeftY: -y2, width, height})` |
| `gen/B-flags.js` | stub `setState_Line` first, then flag `setState_X/Y` (and then the rename fix) |
| `gen/C-wires.js` | hide duplicate `Name` tags, move the survivors, rewire broken stubs |
| `gen/D-texts.js` | `setState_Content` + `setState_FontSize` (title shortening) |

Frame sizing rule: `frame = contentBBox ⊕ MARGIN(30)`, snapped up to the grid, rows sharing one
top edge, and `x2` additionally covering `titleEnd + 10`. **`titleEnd` must be measured on the
*new* title text** — measuring the old long heading keeps the frame 200+ units too wide, which is
the bug that kept the fill ratio at 33 %. Content membership tests must check **both** X and Y,
otherwise a flag relocated into row B stretches a row A frame downward.

## `sch-stub-plan.mjs`

**Offline geometry solver** for "naming stubs" — run with plain `node`, never through the bridge.

EasyEDA has **no net-rename API** (`sch_Net` exposes only `getAllNets / getAllNetsName /
getCurrentProjectAllNets / getNet`). The only way to rename an auto-named net (`$1N7`) is to draw a
short named wire that touches one of its pins. That stub is risky: a stub that *crosses* another
wire is electrically fine, but one that *overlaps* a collinear wire **merges the two nets**, and one
that lands on a foreign pin renames *that* net instead. Since the netlist carries no coordinates,
solve the geometry offline first.

```bash
# 1. dump every wire polyline and every pin position from the live client
node scripts/eda-exec.mjs scripts/snippets/sch-graph-dump.js --out graph.json --unwrap

# 2. plan a safe stub (explicit pins)
node scripts/sch-stub-plan.mjs graph.json --pin R1.2=EN_SW --pin U1.7=EN_SW

# 3. or plan one for every remaining auto-named net
node scripts/sch-stub-plan.mjs graph.json netlist.json --auto
node scripts/sch-stub-plan.mjs graph.json netlist.json --auto --only '$1N5,$1N10'
```

Output is `{ plan: [ { net, ref, at:[x,y], stubs:[ {a:[x,y], b:[x,y], dir, len} ] } ] }`;
`stubs` is ordered best-first and every entry is safe to draw. An empty list means all four
directions collided at every tried length — use another pin of that net, or nudge the part.
`--auto` prints an empty `plan` when the schematic has no `$1N*` nets left, which makes it a
convenient "is the renaming work finished?" check.

Note: this file is `.mjs` because the package is `"type": "module"` — a `.js` here cannot use
`require()`.

## `sch-layout-plan.mjs` + `sch-layout-apply.mjs`

**Offline module-grouping layout pipeline.** Two steps, both plain `node`, no bridge:

```bash
# 1. dump geometry (bridge)
node scripts/eda-exec.mjs scripts/snippets/sch-geometry-dump.js --out geom.json --unwrap

# 2. plan: group parts into named module frames, shelf-pack each frame
node scripts/sch-layout-plan.mjs geom.json modules.json --out plan.json

# 3. emit ordered bridge snippets
node scripts/sch-layout-apply.mjs plan.json --out scripts/snippets/gen

# 4. run them one by one (the generator writes RUN.txt with this exact chain)
node scripts/eda-exec.mjs scripts/snippets/gen/M1_INPUT-A-parts.js --out a.json --unwrap
...
```

### modules.json

```json
{
  "frames": {
    "M1_INPUT": { "x": 20,  "y": 20,  "w": 400, "h": 300 },
    "M2_BUCK":  { "x": 440, "y": 20,  "w": 600, "h": 380 }
  },
  "titles":  { "M1_INPUT": "① 电源输入", "M2_BUCK": "② 降压" },
  "designators": {
    "M1_INPUT": ["F1", "D1", "C1"],
    "M2_BUCK":  ["U1", "L1", "D2"]
  },
  "flagNets": { "<flagId>": "GND" },
  "textHome": { "<textId>": "M1_INPUT" }
}
```

A `layout-modules.example.json` for the 点火电路 project ships in `scripts/` as a
copy-paste starting point.

### Why two steps

The planner must not move a part without moving the wires that terminate on it.
It first builds **atoms** — maximal rigid groups of `part + its net flags + its
attached wire polylines`, joined by a union-find over exact pin/flag/wire-vertex
contacts (float-snapped to 1e-3) — then shelf-packs each atom inside its module
frame using a row-major `--gap-x 34 --gap-y 40` rhythm. An atom that touches two
modules, or none, is reported in `checks` and makes the planner exit 1.

### plan.json

```json
{
  "page": { "w": 1655, "h": 1170 },
  "frames":   { "M1_INPUT": { "x1": 20, "y1": 20, "x2": 420, "y2": 320, "w": 400, "h": 300 } },
  "titles":   [ { "m": "M1_INPUT", "x": 32, "y": 50, "txt": "① 电源输入" } ],
  "modules":  { "M1_INPUT": { "parts": [ {"id","des","x","y"} ],
                              "flags": [ {"id","net","x","y"} ],
                              "wires": [ {"id","net","line":[x1,y1,x2,y2,...]} ] } },
  "notes":    [ { "id": "...", "txt": "...", "x": 34, "y": 900 } ],
  "checks":   { "collisions": [], "overflow": [], "unknownDesignators": [],
                "multiModuleAtoms": [], "orphanAtoms": [] }
}
```

`wires[].line` is the **already-translated** absolute polyline — the apply step
does not re-derive anything.

### Generated snippets and their mandatory order

| File | Operation |
| --- | --- |
| `<m>-A-parts.js` | `sch_PrimitiveComponent.modify(id, {x,y})` per symbol |
| `<m>-B-flags.js` | `get(id).toAsync()` → `setState_X/Y` → `done()` (flags reject `modify`) |
| `<m>-C-wires.js` | delete every wire id, then `sch_PrimitiveWire.create(line, net)` |
| `Z-texts.js` | `sch_PrimitiveText.modify(id, {x,y})` |
| `Z-chrome.js` | `Rectangle.create` frames + `Text.create` titles |

Rules encoded in the generator:

1. **Parts and flags before wires.** Wire coordinates are absolute; moving a wire
   before its part leaves the pin dangling.
2. **Wires are deleted then recreated, never modified.** EasyEDA merges same-net
   wires into shared polylines, so `modify(id,{line})` on one member rewrites an
   unrelated neighbour. Rebuilding from the plan is the only way to reach an
   exact target layout.
3. **Zero-length segments are dropped** (`create()` throws on them). A flag that
   sat directly on a pin is re-anchored with a `MIN_STUB = 5` unit stub; without
   an attached wire that flag costs one DRC `fatalError`.
4. **One module per snippet.** The bridge hard-times-out at 30 s and a
   half-executed snippet still mutates the document, so keep each batch small.

After the run, verify with `sch-geometry-dump.js` + `sch-geometry-audit.mjs
--baseline baseline.json` (capture your own baseline first — see the format above), then check
`eda.sch_Drc.check()` is back to warn-only.

## `snippets/`

Ready-made snippets that answer the questions an AI agent usually has to re-derive.
All are runnable as-is with `eda-exec.mjs`.

| Snippet | Purpose |
| --- | --- |
| `sch-review.js` | Full schematic design-review dump: project/doc info, component inventory (value, device, footprint, supplier data, BOM/PCB flags), complete netlist with pin names, net flags, floating pins, DRC result. This is the primary entry point for "review this schematic". |
| `sch-page-layout.js` | Primitive census of the active page (counts by type, wires, wire nets, text objects). Useful for telling net labels apart from net ports / off-page connectors and for spotting wires with no net. |
| `sch-drc.js` | Schematic DRC in both detailed and pass/fail form. |
| `fp-inspect.js` | Inspect the footprint bound to a designator; reports pad numbers so exposed/thermal pads can be checked. Edit `DESIGNATOR` at the top. |
| `sch-netlist-verify.js` | **Electrical verification.** Netlist read-back → full net→pin map, floating pins, single-pin nets, DRC summary. This is the only trustworthy connectivity source. |
| `sch-place-and-wire.js` | **Build pattern.** Place parts by device uuid at absolute coordinates, rename via `modify({designator})`, dump every pin, draw named-net stub wires. Edit `PARTS` / `WIRES` at the top. |
| `sch-wire-region.js` | **Repair pattern.** Enumerate the wire primitives inside an X/Y window (id, net, full polyline) so a stray/merged stub can be deleted by primitive id. |
| `sch-graph-dump.js` | **Geometry dump.** Every wire polyline (id + vertices) and every component pin (number, name, x, y). The input for `../sch-stub-plan.mjs`; read this before adding any stub that is meant to rename a net. |
| `sch-geometry-dump.js` | **Full-page geometry dump** for `../sch-geometry-audit.mjs`: parts, pins, wires, texts, rectangles, DRC, and net flags split out into their own `flags[]` array. This is the dump to use before/after a layout pass. Rectangles are read via `getState_TopLeftX/Y` and carry both the raw stored values and a `render` box (`{x1,y1,x2,y2}`) converted to the space they are actually drawn in — **use `render` for containment**, the raw `y` is mirrored (see the rectangle traps in Notes). |
| `sch-collision-check.js` | **Visual sanity check.** Are symbols overlapping, and is every part inside a module frame? Emits `rects` (with `storedTopLeftY` and `renderY`), `rectOverlaps`, `partOverlaps` (PAD 14, conservative), `partOverlapsStrict` (pad 6, near-true body), `outside`, `frames` (parts contained per frame) and `contentBBox`. Judges real collisions by the *strict* pass, because there is no component bbox API. Converts every rect to render space before comparing to component Y; flags a rect whose render box lands at negative Y into `err`. |
| `sch-frame-verify.js` | **Independent geometric proof.** Wraps `eda.dmt_EditorControl.zoomToAllPrimitives()` — the editor's own render-space bounds — into a verdict (`FRAMES RENDER ON-SHEET` / `FRAMES ARE OFF-SHEET`) and a `coverage` count, plus the per-frame designator list. Use it *instead of* trusting `outsideFrames` from `sch-collision-check.js`, which is computed from the same convention it is meant to test. `deltaTop`/`deltaBottom` ≈ 3 units against the predicted frame extent means the formula and the canvas agree. Its thresholds (`notMirrored`, `reachesPredictedTop/Bottom`, `framesInsideSheet`) are derived from the **predicted** extent with a `slack` of 40 — never hard-code absolute Y values, or the verifier starts failing as soon as the frames are legitimately shrunk. |
| `sch-frame-anchor.js` | **One-shot frame repair.** Holds the intended render boxes (per-module left/height/top/bottom), matches each live rectangle by `[leftX, height]`, and re-anchors it with `modify(id, { topLeftY: -y2 })`. Idempotent — reports `alreadyOk` when nothing needs moving — so it is safe to re-run after any layout regeneration. Its `verify` block compares `renderY1 = -(TopLeftY+h)` against the plan's *top* edge. |
| `sch-label-check.js` | **Text overlap check.** Every visible `Designator` / `Value` / `Name` attribute as a box, plus pairwise overlaps. Handles the `getState_FontSize()` returning `null`/`0.0675` trap and filters hidden labels via `getState_ValueVisible()`. |
| `sch-label-fix.js` | **Repair pattern.** Hides `Name` attributes that resolve to `={Manufacturer Part}` (MPNs belong in the BOM, not on the drawing) and moves the value labels of crowded stacked parts. Edit `HIDE_MPN` / `MOVE_TO`. |
| `sch-netflag-anchor.js` | **Repair pattern.** Add a 5-unit stub wire to every net flag that lost its anchor (each orphaned flag = 1 DRC `fatalError`). Edit `STUBS`. |
| `sch-annot-audit.js` | **Annotation audit.** One pass over the page for the four cosmetic defects: flags sitting on a part (`flagOnPart`), duplicate `Name` tags per wire (`dupFlags`), parts whose `Value` is missing (`missingValue`), and per-frame `fillPct` / margins. Read-only. |
| `sch-flag-net-probe.js` | **Read-only.** For every net flag: `getState_Net()` vs `getState_Name()`, device uuid, position. A flag whose declared net disagrees with its `Name` has been silently reset by a move — see the power-flag trap in Notes. |
| `sch-flag-detail.js` | **Read-only.** Deep dump of each flag: symbol/device, every own attribute (id / key / value / visibility / x / y) and every short stub wire with its span and polyline. The input for building a rename fix. |
| `sch-flag-rename-fix.js` | **Repair pattern.** Rewrites a moved power flag's `Name` + `Global Net Name` attributes back to the intended net, and normalises a stub that the auto-merger turned into a 4-point retrace. Edit `FIX` / `WIRE` at the top. |
| `sch-values-apply.js` | **Repair pattern.** Writes a display `Value` onto parts that carry none (resistors / capacitors showing only a designator). Targets the `Value` attribute, never the `Name` attribute. Edit the designator→value map at the top. |
| `sch-values-formula-restore.js` | **Repair pattern (undo).** Restores the live formulas `={Value}` / `={Manufacturer Part}` after a value write clobbered them. Run this whenever `sch-annot-audit.js` reports `missingValue` on parts that are actually populated — the formula itself *is* the value. |
| `sch-text-audit.js` | **Text overlap audit (measured).** The checker that `sch-collision-check.js` and `sch-label-check.js` both miss: *free* `sch_PrimitiveText` objects (module titles, annotation notes) are not attributes of anything, so no other snippet sees them. Measures every text with `eda.sch_Primitive.getPrimitivesBBox([id])` and tests it against the strict pin hulls of every part and against every other text. Emits `texts` (with `measured` + `alignRaw`), `overlaps` (PAD 14), `overlapsStrict` (PAD 6), `textOverlaps`, `textOverlapsStrict`, `dupTexts`, `counts`. **Demand `textOverPartStrict 0` and `textOverTextStrict 0`.** Falls back to a character model only if the bbox API returns nothing (`0.745` em for ASCII, `1.0` em for CJK) — never prefer the model, it is off by up to a third of a title width. |
| `sch-text-cycle.js` | **Read-only geometry dump.** Every free text with its REAL bbox from `getPrimitivesBBox` plus `dxMin`/`dxMax`/`dyMin`/`dyMax` relative to the anchor. `dxMin ≈ 0` → left-aligned, `dxMax ≈ 0` → right-aligned, symmetric → centred. This is how you prove what alignment a text is *actually drawn* with — `getState_AlignMode()` cannot tell you (see Notes). |
| `sch-text-align-bbox.js` | **Measurement probe (decisive).** Creates `'MMMMM'` at fs 40 once per align value 1..9, reads the true bbox each time, then deletes everything. Established the two facts the whole text pipeline depends on: `create()` honours the enum exactly, and the settled `getState_AlignMode()` getter is *lossy*. Also yields the ink width (`148.86` for 5 chars at fs 40 → **0.744 em/char**). Re-run only if the align semantics ever look wrong again. |
| `sch-text-align-probe.js` | **Measurement probe (write side).** `create()` once, then `modify({alignMode:N})` for N = 1..9 and read back. Documents that `modify` stores `4N+1` (1→5, 2→9, 3→13 = undefined). Superseded by `sch-text-align-bbox.js` for geometry, kept because it isolates the *modify* path from the *create* path. |
| `sch-text-metric-probe.js` | Writes a short string and reports bbox width/height versus font size, so the em-per-char and line-height factors can be re-derived after a font or version change. |
| `sch-text-dump-full.js` | **Read-only.** Raw style dump of every free text (`fontSize`, `textColor`, `fontName`, `bold`, `italic`, `underLine`, `alignMode`, x/y). The merge source for `../sch-text-apply.mjs`, which needs colour/bold/font from here because the audit only carries size. |

### `sch-text-plan.mjs` + `sch-text-apply.mjs`

The pair that relocates free texts without destroying their styling.

```bash
# 1. measure the page
node scripts/eda-exec.mjs scripts/snippets/sch-text-audit.js --out ta.json --unwrap
node scripts/eda-exec.mjs scripts/snippets/sch-text-dump-full.js --out tf.json --unwrap

# 2a. let the planner propose homes (frame assignment, clustering, free slots)
node scripts/sch-text-plan.mjs ta.json --out plan.json

# 2b. emit the snippet, then run it (add --xy-only for a pure respacing pass)
node scripts/sch-text-apply.mjs plan.json ta.json tf.json \
     --out text-fix.js --align 2

# 3. re-measure; both strict counters must read 0
```

`sch-text-apply.mjs` reads the collision boxes from the audit and the styles from the dump, so the
envelope it produces is self-contained. Two modes:

- **default** — `delete(id)` then `create(...)` with the full style argument list. This is the only
  safe way to change *alignment*, because `modify({alignMode:N})` stores `4N+1` **and nulls every
  style field it was not given** (`fontSize`, `textColor`, `fontName`, `bold`, …).
- **`--xy-only`** — emits `sch_PrimitiveText.modify(id, {x, y})` and nothing else. A `{x,y}`-only
  modify is verified non-destructive (styles and alignment both survive), so use it for respacing
  and nudges after a delete+create pass has already fixed the base placement.

`--align 2` is `LEFT_MIDDLE`, the sane default for titles and note blocks: `y` is the vertical centre
of the line box, so a multi-line block grows symmetrically and the anchor never jumps when a line is
added.

The planner is offline and deterministic: it assigns each text to a frame by its anchor, then walks a
graded clearance ladder (`8 → 4 → 2 → 0`) against the measured boxes, titles first and widest first,
requiring `pitch > ink height` between stacked notes.

### Example

```bash
node scripts/eda-exec.mjs scripts/snippets/sch-review.js --out review.json --unwrap
```

`review.json` then contains `components[]`, `nets[]`, `netFlags[]`, `floatingPins[]` and `drc`,
which is everything needed for an electrical review pass.

## Notes

- Schematic coordinate unit is `0.01inch` (10 mil); PCB unit is `1mil`. An A3 schematic page is
  `1655 x 1170` units.
- `sch_ManufactureData.getNetlistFile('net', 'EasyEDA')` returns a `File`; call `await file.text()`
  and parse the JSON to get per-pin nets. It is far more reliable than reading `ISCH_WireInfo`
  (which carries no coordinates) or `sch_PrimitiveWire.getState_Net` (empty for most segments).
- **The netlist export requires exactly ONE schematic page.** With two or more pages
  `getNetlistFile()` returns null. Plan the capture accordingly (or keep one page).
- **Netlist JSON shape:** components are keyed `gge1…ggeN` (the "Unique ID"), and
  `props.Designator` is a **plain string** (`"R1"`), not `{ value: 'R1' }`. Reading
  `props.Designator.value` silently yields `undefined`. EasyEDA also **upper-cases** user net
  names in the export (`adc_iout` → `ADC_IOUT`).
- `sch_Drc.check(strict, ui, true)` may return only a category summary (`[{type, count}]`) rather
  than per-violation messages; open the DRC panel in the client to read the details.
- `lib_Footprint.get()` / `lib_Device.get()` can throw for library items that live in the
  project's built-in library (`PCB_Lib`) even though the symbol/footprint is valid; read the
  footprint from the PCB document (`pcb_PrimitiveComponent.getAllPinsByPrimitiveId`) instead.
- **The bridge aborts every request after 30 000 ms** with
  `HTTP 500 {"success":false,"error":"Request … timed out after 30000ms"}`. A partially-executed
  snippet may still have written to the document — always re-read state afterwards. Keep
  snippets lean: hard-code coordinates instead of looping `getAllPins()` over many parts, and
  create at most a handful of objects per run.
- `sch_PrimitiveComponent.modify(obj, { designator: 'R14' })` — keys must be **lowercase**, and
  the change lands asynchronously (`getState_Designator()` may still return `U?` immediately).
- `sch_PrimitiveComponent.create()` needs the **real** `libraryUuid` of the device. A
  wrong-but-plausible library uuid does not fail fast — it hangs until the 30 s timeout. Always
  read `libraryUuid` from the `lib_Device.search()` record.
- `sch_PrimitiveWire.create(pts, net)` accepts `[x1,y1,x2,y2]` or `[[x1,y1,x2,y2],[x2,y2,x3,y3]]`.
  **Every segment must be purely horizontal or vertical**; a diagonal segment throws
  `create failed!`. Two separate wires with the same net name are merged into one net, which is
  the cheapest way to connect distant pins.
- **EasyEDA auto-merges collinear / overlapping wires into one multi-point polyline**, even with
  back-tracking vertices, e.g. `[1155,840, 1155,870, 1120,870, 1155,870]`. Consequences:
  deleting a wire by exact coordinate match fails; delete by `getState_PrimitiveId()` obtained
  from a region scan (`sch-wire-region.js`). A polyline that merely **passes through** a pin
  coordinate still shorts that pin onto the wire's net — this is how a GND stub running along
  `y=880` shorted a VOUT pin (3V3) to GND. Verify with the netlist, and keep stubs on distinct
  lanes.
- `eda.sch_Primitive.getAll()` does **not** exist — use the type-specific getters such as
  `eda.sch_PrimitiveWire.getAll()` and `eda.sch_PrimitiveComponent.getAll('part')`.
- `eda.sch_PrimitiveNetLabel.create()` (`createNetLabel`) is unreliable in the bridge and returns
  null; use plain named wires plus `sch_PrimitiveNetFlag` / net ports instead.
- **Pin accessors are `p.getState_PinNumber()` and `p.getState_PinName()`.** The plausible-looking
  `getState_Number()` / `getState_Name()` exist but return `undefined`, which produces a pin dump
  full of blanks.
- `lib_Device.search(key, undefined, undefined, undefined, n, 1)` returns a **plain ARRAY** of
  records (`uuid`, `libraryUuid`, `name`, `description`, `otherProperty.Value`, …). It is not
  wrapped in `{result}` / `{list}` / `{data}` — indexing `.result` on it yields `undefined` and
  looks like "no results".
- **Netlist connectivity lives in `components[uid].pinInfoMap[k].net`**, not in `nl.nets[...].pins`.
  `nl.nets` is a different (and near-useless) view; iterate `components` to build a net→pin map.
- **There is no net-rename API.** `sch_Net` only offers `getAllNets / getAllNetsName /
  getCurrentProjectAllNets / getNet`. To rename an auto-named net, draw a short named wire that
  touches one of its pins — and choose that stub geometrically with `scripts/sch-stub-plan.mjs`
  rather than by eye. A stub endpoint landing on an existing wire/pin also renames the previously
  unnamed net it touches (this is how `$1N19` became `VOUT`).
- `sch_Drc.check(strict, ui, true)` returns a **grouped category tree**, e.g.
  `[{"type":"warn","count":18}]` — the array length is the number of *categories*, not the number of
  violations. Per-item messages are simply not exposed by this API; there is no property to walk.
  Expect the count to equal the intentionally-unconnected pins (spare MCU GPIOs, NC pins, an open
  FREQ pin) rather than real errors. `check(strict, ui, false)` returns a bare boolean.
- **`eda.sch_Drc` has exactly ONE method: `check`.** Verified by walking the prototype chain — there
  is no `getViolations`, no per-rule enumeration, no event/log hook. `strict` vs relaxed makes no
  difference to the returned counts, and the counts are stable rather than cumulative (three
  consecutive calls return the same object). They survive `sch_Document.save()` unchanged.
  So DRC can only ever be used as a *counter*, never as a diagnostic — pair it with
  `sch-geometry-audit.mjs` to find out what is actually wrong.
- **A net flag that touches no wire produces exactly ONE `fatalError`** in `sch_Drc.check`. This is
  the single most expensive undocumented behaviour in the schematic API: a wholesale wire rebuild
  (delete all wires, recreate from a plan) silently orphans every flag whose anchor was a
  zero-length line, because `sch_PrimitiveWire.create()` **rejects zero-length lines**. Symptom: 8
  symbols on the page, 8 `fatalError` in DRC, and absolutely nothing in the DRC API to point at
  them. Diagnose with `sch-geometry-audit.mjs` (`UNATTACHED NET FLAGS`), repair with
  `sch-netflag-anchor.js` (a 5-unit stub — point it away from the symbol body, which is the
  shorter-lead side).
- **Net flags are indistinguishable from symbols via `getState_PrimitiveType()`** — it returns
  `"Component"` for both. Identify a flag as a `getAll()` entry with **no designator**
  (`getState_Designator()` falsy) plus a non-empty `getState_Net()`. Any `=== 'netflag'` filter
  silently returns an empty array, which looks like "there are no flags on this page".
- **A net flag's net is immutable in place.** `sch_PrimitiveComponent.modify(id, {net})` throws
  `仅当器件类型为元件时允许使用该函数进行修改`. `toAsync().setState_Net(x) + done()` reports the new
  value on read-back while the canvas keeps the old one. To change a flag's net you must delete it
  and re-create it with `sch_PrimitiveComponent.createNetFlag('Power'|'Ground'|'AnalogGround'|
  'ProtectGround', net, x, y, rotation?, mirror?)`.
- **MOVING A POWER FLAG SILENTLY RENAMES ITS NET.** `sch_PrimitiveComponent.get([id])` →
  `toAsync()` → `setState_X/Y` → `done()` re-materialises the symbol **from its library device**.
  The generic power symbol (`Device 760230cc1e2e793a`, Description `Power-5V`, Symbol
  `e6211911a21ddef8`) comes back with its `Name` attribute **and** its `Global Net Name` reset to
  the device default `+5V`. Relocating a `3V3` flag therefore renames the whole 3.3 V rail to `+5V`
  while the glyph still looks unchanged. No geometry checker can see this — only the netlist shows
  it (`3V3` disappears, `+5V` inherits its exact pin membership). Repair after **every** flag move:

  ```js
  await eda.sch_PrimitiveAttribute.modify(nameAttrId,   { value: net, valueVisible: true });
  await eda.sch_PrimitiveAttribute.modify(globalAttrId, { value: net });
  ```

  Detect with `snippets/sch-flag-net-probe.js` (`getState_Net()` vs `getState_Name()`), list the
  attribute ids with `snippets/sch-flag-detail.js`, repair with `snippets/sch-flag-rename-fix.js`.
  Wire-level `Name` tags had been *masking* the rename on the canvas, which is why this surfaced
  only after the duplicate tags were hidden.
- **`SCH_PrimitiveAttribute` has no delete.** Duplicate `Name` tags are removed with
  `modify(attrId, { valueVisible: false })`; `getState_ValueVisible()` is the only visibility read.
  A hidden attribute keeps its real x/y, so label-overlap checks must filter it.
- **`sch_PrimitiveWire.create()` normalises self-retracing polylines.** Passing
  `[1500,120,1540,120,1500,120]` stores `[1500,120,1540,120]`. Consequence: retracing wires are
  *not* a DRC problem and cannot be authored deliberately; every retrace you see in a dump came from
  the auto-merger combining a stub with the wire it was drawn against. Do not bother "cleaning"
  them — the client already did. (They do inflate naive segment counts, so de-duplicate by net pair
  plus location when reporting crossings.)
- **DRC counts settle asynchronously and can lag one mutation.** Adding several same-net wires in
  one snippet can leave the counter one step behind; the next read (or a save + re-check) is
  correct. Never conclude "my fix did nothing" from a single immediate `check()`.
- **Primitive coordinates can carry float drift** (`930.0000000000001` against a wire vertex at
  `930`). Any geometric comparison that uses exact equality will report phantom disconnections.
  Snap to 1e-3 (the grid is 5 units, so this is safe).
- **`sch_PrimitiveRectangle` has no `getState_X()` / `getState_Y()`.** Reading them returns `null`,
  which makes every rectangle report itself at `0,0` — a containment check then passes trivially
  and a geometry dump silently lies. The origin is `getState_TopLeftX()` / `getState_TopLeftY()`,
  the extent is `getState_Width()` / `getState_Height()`.
- **Rectangle `TopLeftY` is stored MIRRORED and the two mutation paths disagree.** Measured against
  `zoomToAllPrimitives()`:
  - `create(x, Y, w, h)` **draws `[Y-h, Y]`** and **stores `TopLeftY = -Y`**;
  - `modify(id, { topLeftY: V })` stores `V` **verbatim**, so it **draws `[-(V+h), -V]`**;
  - the object returned by `create()` reports `+Y`, the one from `getAll()` reports `-Y`.

  So for any stored rect, **`renderY ∈ [-(TopLeftY+h), -TopLeftY]`** (Y-up: the lower number is the
  visual top). To *draw* `[y1, y2]` with `h = y2-y1`: `create(x, y1+h, w, h)` — pass the **upper**
  edge, never `-y1`; to *repair* an existing rect: `modify(id, { topLeftY: -y2 })` — negate the
  **lower** edge. Both near-miss forms were shipped at some point and both kept the stored numbers
  plausible while enclosing nothing: `create(x, y1, …)` renders one frame-height too high, and
  `create(x, -y1, …)` renders at negative Y, entirely above the page.

  Components and texts are **not** mirrored — their `getState_Y()` already is render space — so
  comparing a raw stored rectangle `TopLeftY` against a component Y is meaningless. This is the
  bug that let `outsideFrames: 0` be reported while the frames rendered off-sheet.
- **Verify geometry against the editor, not against your own formula.**
  `eda.dmt_EditorControl.zoomToAllPrimitives()` returns the real render-space bounds of everything
  drawn and is the only trustworthy oracle available (`getPrimitivesInRegion` returns 0 results for
  every box in this build, and PNG export via `sch_ManufactureData.getExportDocumentFile` blows the
  30 s bridge timeout). `snippets/sch-frame-verify.js` wraps it into a pass/fail verdict plus a
  per-frame designator list.
- **`sch_PrimitiveText.create(x, y, ...)` does NOT negate Y**; it renders at its argument. Only the
  rectangle path is mirrored, which is why module titles land correctly while their frames do not.
- **`eda.sch_Primitive.getPrimitivesBBox([id])` is the only trustworthy text geometry.** It returns
  `Promise<{minX,minY,maxX,maxY}|undefined>` in render space for texts, wires and parts alike. Every
  text-overlap check must use it; a character model (`width ≈ chars × fontSize × k`) is a fallback
  only. Measured ink for `'MMMMM'` at font size 40 is `148.86 × 40`, i.e. **0.744 em per char** for
  ASCII — the widely-guessed `0.55` under-reports a title by a third. CJK is nearer `1.0` em. Ink
  height per line ≈ `fontSize`; the line box is `LH ≈ 1.02 × fontSize` (font size 200 → 204), so
  stacked notes need a pitch **greater** than the ink height or the lines overlap themselves.
- **`getState_AlignMode()` is LOSSY once the text model settles — it is not the enum.** The write
  side accepts `ESCH_PrimitiveTextAlignMode` 1..9 and `create()` renders it exactly
  (1 `LEFT_TOP`, 2 `LEFT_MIDDLE`, 3 `LEFT_BOTTOM`, 4 `CENTER_TOP`, 5 `CENTER`, 6 `CENTER_BOTTOM`,
  7 `RIGHT_TOP`, 8 `RIGHT_MIDDLE`, 9 `RIGHT_BOTTOM`; `column = floor((a-1)/3)`, `row = (a-1)%3`).
  A settled `getAll()` read returns the packed `2 + 2·row + column` instead, so asked → got is
  `1→2, 2→4, 3→6, 4→3, 5→5, 6→7, 7→4, 8→6, 9→8`. Value `4` is produced by **both** `LEFT_MIDDLE`
  and `RIGHT_TOP`, which proves the getter cannot recover the alignment at all. Twice this made a
  correctly-placed page look destroyed. Measure `dxMin`/`dxMax` from the bbox instead
  (`snippets/sch-text-cycle.js`): `dxMin ≈ 0` left, `dxMax ≈ 0` right, symmetric centre.
- **`sch_PrimitiveText.modify(id, { alignMode: N })` destroys the text.** It stores `4N+1`
  (`1→5`, `2→9`, `3→13` = `undefined`) **and nulls every style field not supplied in the same call**
  (`fontSize`, `textColor`, `fontName`, `bold`, `italic`, `underLine`). Changing alignment therefore
  requires `delete(id)` + `create(x, y, text, rotation, color, fontName, fontSize, bold, italic,
  underLine, alignMode)`. But **`modify(id, { x, y })` with no other key is safe** — verified: both
  the styles and a `LEFT_MIDDLE` alignment survive, so small nudges and respacing should use it
  (`../sch-text-apply.mjs --xy-only`).
- **Do not use `zoomToAllPrimitives()` to measure a single object.** The window is margin-inflated
  and reacts to whatever else is on the page, so a probe that inferred ink width from the zoom bounds
  produced a width that *changed with the alignment mode* — physically impossible, and enough to
  derail the whole text fix. It is a good page-level containment oracle and a terrible measuring one.
- **Free text objects are invisible to every other checker.** `sch-collision-check.js` and
  `sch-label-check.js` only look at parts and attributes, and `sch-annot-audit.js` only looks at
  flags/values/frames — module titles and annotation notes (`sch_PrimitiveText`) are not attributes of
  anything, so they are never inspected. Run `snippets/sch-text-audit.js` after any layout pass and
  require `textOverPartStrict: 0` **and** `textOverTextStrict: 0`; the looser `textOverPart` includes
  a 14-unit pad halo and may legitimately stay non-zero.
- **There is no component bounding box.** `getBoundingBox()` does not exist on
  `ISCH_PrimitiveComponent`, and `eda.lib_Symbol.getDocumentSource(uuid, libUuid)` is documented but
  throws `TypeError: ... is not a function` at runtime. Symbol extent can only be approximated by
  the pin bounding box plus a pad, so collision reporting depends on the pad chosen; a checker
  should emit a conservative pass and a near-true pass and judge by the latter.
- **Attribute text geometry is unreliable in two ways.** `getState_FontSize()` returns `null` for
  most attributes and a sub-unit value (~`0.0675`) for others, so an estimate must fall back to
  ~10 or every label box collapses to a point. There is no `getState_Visible()`; visibility is
  split across `getState_ValueVisible()` / `getState_KeyVisible()`, and a hidden label still
  reports real x/y — filter it or it keeps producing phantom overlaps.
- **`Name` attributes hold formulas.** Values read back as the literal `={Value}` or
  `={Manufacturer Part}`, which the canvas resolves at draw time. On a dense page the MPN strings
  are the majority of visible text collisions; `modify(attrId, { valueVisible: false })` hides them
  without touching the symbol or its designator.
- **`cmd.exe` mangles `<` inside inline `node -e` scripts.** `node -e "... i+2<l.length ..."` is
  parsed as an input redirection and produces **silent empty output with exit code 0**, which looks
  like the expression matched nothing. Write a scratch `.mjs` file instead (and delete it after).
  `eda-exec.mjs <file>` exists precisely to avoid this whole class of quoting problem.
- Known-good JLC library part uuids (library `0819f05c4eef4c71ace90d822a990e87`):
  `0603WAF1003T5E` 100 kΩ = `40ff282b3d594c33b798d1707d8406cb`,
  `0603WAF1002T5E` 10 kΩ = `b948db94476e4027ac8953235755ec96`,
  `KF301-2P` screw terminal = `0a1dfdf3196a476cbed21f69aefa324f`.
